#!/usr/bin/env node
/* =============================================================================
   L'installation du firmware dans la fiche de l'atelier, dans un vrai Chromium.
   -----------------------------------------------------------------------------
   L'atelier se sert du moteur d'ESP Web Tools (app/installateur/) sans ouvrir
   sa fenêtre : il crée l'élément sans l'insérer, branche son propre suivi sur
   les états de l'installation et lui prête un port qu'il ne rouvre pas après.
   Ce banc charge la vraie copie servie par le site, sous la politique de
   sécurité de la page (Trusted Types compris), avec un port série simulé qui
   ne répond pas, comme une carte qu'on n'arrive pas à réveiller :

     - les états arrivent (connexion, puis erreur « failed_initialize ») ;
     - l'erreur revient à l'atelier au lieu de rester dans une fenêtre ;
     - le port est refermé à la fin (la console de l'atelier pourra le rouvrir) ;
     - rien n'est inséré dans la page, et aucune violation de la politique.

   Puis les recoins : manifeste absent, moteur appelé sans suivi, suivi qui
   lève, la réinitialisation de la fenêtre neutralisée après l'installation,
   un port que le moteur ne referme pas (l'atelier le referme passé le délai),
   et un moteur sans les fonctions dont l'atelier se sert : la fenêtre
   d'ESP Web Tools, en secours, sur le même port.

   Une écriture réelle demande une carte : c'est le rôle de l'atelier lui-même.

     CHROMIUM=/chemin/vers/chrome node test-installation.js
   ============================================================================= */

/* global window, document, ReadableStream, WritableStream, DOMException, Event */
const { servirApp } = require('./servir-app');
let playwright;
try { playwright = require('playwright'); }
catch (e) { console.error('Playwright est nécessaire : npm install --no-save playwright && npx playwright install chromium'); process.exit(2); }

let ok = 0, ko = 0;
const v = (q, c, d = '') => { console.log(`   ${c ? '[ OK ]' : '[ECHEC]'} ${q.padEnd(62)} ${String(d).slice(0, 80)}`); c ? ok++ : ko++; };

(async () => {
  const serveur = servirApp({ port: 0 });
  const port = serveur.address().port;
  const nav = await playwright.chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const page = await nav.newPage();
  const erreurs = [];
  // Le moteur journalise lui-même l'échec attendu (« Failed to connect with the device ») : tout le reste compte.
  page.on('console', m => { if (m.type() === 'error' && !/Failed to connect with the device/.test(m.text())) erreurs.push(m.text()); });
  page.on('pageerror', e => erreurs.push(String(e)));
  // Le manifeste qu'écrit la publication : une partie, jamais téléchargée ici (la carte ne répond pas avant).
  await page.route('**/firmware/manifest.json', r => r.fulfill({ contentType: 'application/json',
    body: JSON.stringify({ name: 'Socle chauffant', version: '9.9.9', new_install_prompt_erase: true, builds: [{ chipFamily: 'ESP32', parts: [{ path: 'terrarium.bin', offset: 0 }] }] }) }));
  await page.goto(`http://localhost:${port}/atelier.html`);
  await page.evaluate(() => {
    window.violations = [];
    document.addEventListener('securitypolicyviolation', e => window.violations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });

  const r = await page.evaluate(async () => {
    // Un port série qui s'ouvre et se ferme, mais où la carte ne répond jamais.
    class PortMuet {
      constructor() { this.readable = null; this.writable = null; this.ouvertures = 0; this.fermetures = 0; this.signaux = 0; this.ecrits = 0; }
      getInfo() { return { usbVendorId: 0x10c4, usbProductId: 0xea60 }; }
      async open() {
        if (this.readable) throw new DOMException('The port is already open.', 'InvalidStateError');
        this.ouvertures++;
        this.readable = new ReadableStream({ start() {} });
        this.writable = new WritableStream({ write: () => { this.ecrits++; } });
      }
      async close() {
        if (!this.readable) throw new DOMException('The port is already closed.', 'InvalidStateError');
        this.fermetures++;
        this.readable = null; this.writable = null;
      }
      async setSignals() { this.signaux++; }
    }
    const p = new PortMuet();
    const etats = [];
    const debut = Date.now();
    let fin, erreur = '';
    try { fin = await window.Atelier._installerPage(p, { effacer: false, suivre: e => etats.push(e.state) }); }
    catch (e) { erreur = String(e && e.message || e); }
    return { etats, fin: fin ? { state: fin.state, erreur: fin.details && fin.details.error } : null, erreur, duree: Date.now() - debut,
      ouvert: !!p.readable, ouvertures: p.ouvertures, fermetures: p.fermetures, signaux: p.signaux, ecrits: p.ecrits,
      dialogue: !!document.querySelector('ewt-install-dialog'), defini: !!window.customElements.get('ewt-install-dialog') };
  });
  v('le moteur d\'ESP Web Tools est chargé (élément défini)', r.defini);
  v('l\'installation passe par la connexion à la carte', r.etats[0] === 'initializing', r.etats.join(' → '));
  v('carte muette : erreur « failed_initialize » rendue à l\'atelier', r.fin && r.fin.state === 'error' && r.fin.erreur === 'failed_initialize', JSON.stringify(r.fin) + ' ' + r.erreur);
  v('le moteur a parlé à la carte (signaux de réinitialisation, octets)', r.signaux > 0 && r.ecrits > 0, `${r.signaux} signaux, ${r.ecrits} écritures`);
  v('le port est refermé à la fin (la console pourra le rouvrir)', !r.ouvert && r.ouvertures === r.fermetures && r.ouvertures >= 1, `${r.ouvertures} ouverture(s), ${r.fermetures} fermeture(s)`);
  v('aucune fenêtre : rien n\'est inséré dans la page', !r.dialogue);
  const violations = await page.evaluate(() => window.violations);
  v('aucune violation de la politique de sécurité (Trusted Types compris)', violations.length === 0, violations.join(' | '));
  v('aucune erreur dans la console', erreurs.length === 0, erreurs.join(' | '));
  console.log(`   (abandon de la carte muette en ${(r.duree / 1000).toFixed(1)} s)`);

  // Les recoins (après le décompte des erreurs : le moteur journalise ses propres échecs).
  const r2 = await page.evaluate(async () => {
    const A = window.Atelier;
    class PortMuet {
      constructor() { this.readable = null; this.writable = null; this.ouvertures = 0; this.fermetures = 0; }
      getInfo() { return { usbVendorId: 0x10c4, usbProductId: 0xea60 }; }
      async open() {
        if (this.readable) throw new DOMException('The port is already open.', 'InvalidStateError');
        this.ouvertures++;
        this.readable = new ReadableStream({ start() {} });
        this.writable = new WritableStream({ write() {} });
      }
      async close() {
        if (!this.readable) throw new DOMException('The port is already closed.', 'InvalidStateError');
        this.fermetures++;
        this.readable = null; this.writable = null;
      }
      async setSignals() {}
    }
    // Le dialogue créé par l'atelier, pour voir ce que le moteur en lit.
    const creer = document.createElement.bind(document);
    let dernier = null;
    document.createElement = (n, ...x) => { const e = creer(n, ...x); if (String(n).toLowerCase() === 'ewt-install-dialog') dernier = e; return e; };
    const res = {};
    // Manifeste introuvable : l'erreur, sans toucher au port.
    const f = window.fetch;
    window.fetch = async (u, o) => (String(u).includes('manifest.json') ? new Response('', { status: 404 }) : f(u, o));
    const p0 = new PortMuet();
    res.manifeste = await A._installerPage(p0);
    res.manifestePort = p0.ouvertures;
    window.fetch = f;
    // Sans suivi : l'erreur revient quand même.
    res.sansSuivi = (await A._installerPage(new PortMuet())).state;
    // Un suivi qui lève : l'installation va à son terme ; le moteur relit l'état qu'il a posé.
    let appels = 0, relu = null;
    res.suivreLeve = (await A._installerPage(new PortMuet(), { suivre: () => { appels++; relu = dernier._installState; throw new Error('affichage cassé'); } })).state;
    res.appels = appels;
    res.relu = relu && relu.state;
    // La relecture de la carte par la fenêtre, après l'installation, est neutralisée.
    dernier._client = 'client';
    await dernier._initialize();
    res.initialise = dernier._client;
    // Un port que le moteur ne referme pas : l'atelier le referme passé le délai ;
    // et s'il ne se laisse pas fermer (flux encore verrouillé), l'installation rend quand même son état.
    class PortCollant extends PortMuet {
      async close() {
        if (Date.now() < (this.tenir || 0)) return;
        this.essais = (this.essais || 0) + 1;
        if (this.verrou) throw new TypeError('Failed to execute \'close\' on \'SerialPort\': Cannot cancel a locked stream');
        return super.close();
      }
    }
    A._delais({ finInstallation: 400 });
    const p4 = new PortCollant();
    res.collant = (await A._installerPage(p4, { suivre: e => { if (e.state === 'error') p4.tenir = Date.now() + 250; } })).state;
    res.collantOuvert = !!p4.readable;
    res.collantFermetures = p4.fermetures;
    const p4b = new PortCollant();
    p4b.verrou = true;
    res.verrou = (await A._installerPage(p4b, { suivre: e => { if (e.state === 'error') p4b.tenir = Date.now() + 250; } })).state;
    res.verrouEssais = p4b.essais;
    document.createElement = creer;
    // Un moteur sans les fonctions dont l'atelier se sert : la fenêtre, en secours, sur le même port.
    const C = window.customElements.get('ewt-install-dialog');
    const garde = C.prototype._confirmInstall;
    C.prototype._confirmInstall = undefined;
    const p5 = new PortMuet();
    const promesse = A._installerPage(p5, { suivre() {} });
    for (let i = 0; i < 100 && !document.querySelector('ewt-install-dialog'); i++) await new Promise(r => setTimeout(r, 50));
    const d = document.querySelector('ewt-install-dialog');
    res.fenetre = !!d;
    res.fenetrePort = p5.ouvertures;
    await p5.close();                          // la fenêtre a refermé le port elle-même : l'atelier n'a plus à le faire
    if (d) d.dispatchEvent(new Event('closed'));
    res.fenetreFin = await promesse;
    res.fenetreOuvert = !!p5.readable;
    if (d) d.remove();
    // La fenêtre refermée sans refermer le port : l'atelier le referme.
    const p6 = new PortMuet();
    const promesse6 = A._installerPage(p6, { suivre() {} });
    for (let i = 0; i < 100 && !document.querySelector('ewt-install-dialog'); i++) await new Promise(r => setTimeout(r, 50));
    const d6 = document.querySelector('ewt-install-dialog');
    res.fenetre2 = !!d6;
    if (d6) d6.dispatchEvent(new Event('closed'));
    res.fenetre2Fin = await promesse6;
    res.fenetre2Ouvert = !!p6.readable;
    if (d6) d6.remove();
    C.prototype._confirmInstall = garde;
    return res;
  });
  v('manifeste introuvable : erreur rendue, port jamais ouvert', r2.manifeste && r2.manifeste.state === 'error' && /HTTP 404/.test(r2.manifeste.message) && r2.manifestePort === 0, JSON.stringify(r2.manifeste));
  v('moteur appelé sans suivi : l\'erreur revient quand même', r2.sansSuivi === 'error', r2.sansSuivi);
  v('un suivi qui lève n\'arrête pas l\'installation ; le moteur relit son état', r2.suivreLeve === 'error' && r2.appels >= 2 && !!r2.relu, `${r2.appels} appel(s), relu ${r2.relu}`);
  v('après l\'installation, la fenêtre ne relit pas la carte', r2.initialise === null, String(r2.initialise));
  v('port que le moteur ne referme pas : refermé par l\'atelier', r2.collant === 'error' && !r2.collantOuvert && r2.collantFermetures >= 1, `${r2.collantFermetures} fermeture(s)`);
  v('port qui ne se laisse pas fermer : l\'état revient quand même', r2.verrou === 'error' && r2.verrouEssais >= 1, `${r2.verrouEssais} essai(s)`);
  v('moteur incomplet : la fenêtre d\'ESP Web Tools, sur le même port (déjà refermé par elle)', r2.fenetre && r2.fenetrePort >= 1 && r2.fenetreFin === null && !r2.fenetreOuvert,
    `${r2.fenetrePort} ouverture(s)`);
  v('moteur incomplet, fenêtre refermée sans le port : l\'atelier le referme', r2.fenetre2 && r2.fenetre2Fin === null && !r2.fenetre2Ouvert);

  await nav.close();
  serveur.close();
  console.log(`\n=== INSTALLATION (${ok} reussite(s), ${ko} echec(s)) ===`);
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
