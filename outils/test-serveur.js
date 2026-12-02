#!/usr/bin/env node
/* =============================================================================
   L'application face au serveur Terrariums (serveur/), de bout en bout.
   -----------------------------------------------------------------------------
   Le serveur réel démarre sur des ports éphémères ; un socle factice s'y
   connecte avec son compte d'appareil ; l'application (dans jsdom, avec son
   propre client MQTT) se connecte avec un compte d'utilisateur, détecte le
   serveur, rattache le socle par son code d'appairage, lit ses états, comble
   ses courbes avec l'historique du serveur, y envoie un rapport. Ce que le
   broker refuse (socle d'autrui) est vérifié aussi.

     node test-serveur.js          # aucun broker externe nécessaire
   ============================================================================= */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { JSDOM } = require('jsdom');
const mqtt = require('mqtt');
const { demarrerServeur } = require('../serveur/serveur');

const DOSSIER = path.join(__dirname, '..', 'app');
const JETON = 'SIMULATIONTESTJETON00001';
let reussites = 0, echecs = 0;
const verifier = (quoi, ok, detail = '') => { console.log(`   ${ok ? '[ OK ]' : '[ECHEC]'} ${quoi.padEnd(58)} ${detail}`); ok ? reussites++ : echecs++; };
const titre = t => console.log(`\n== ${t}`);
const attendre = ms => new Promise(r => setTimeout(r, ms));
async function jusqua(condition, limiteMs = 10000, pas = 150) {
  const fin = Date.now() + limiteMs;
  while (Date.now() < fin) { if (condition()) return true; await attendre(pas); }
  return false;
}

function creerApp(adressePage) {
  const html = fs.readFileSync(path.join(DOSSIER, 'index.html'), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: adressePage, pretendToBeVisual: true });
  const w = dom.window;
  // jsdom ne charge pas les scripts externes en mode « outside-only » : on
  // retire les balises et on injecte les scripts directement.
  for (const s of w.document.querySelectorAll('script[src]')) s.remove();
  w.eval(fs.readFileSync(path.join(DOSSIER, 'mqtt.js'), 'utf8'));
  w.localStorage.setItem('terrarium.langue', 'fr');
  w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (_, p) => (p === 'canvas' ? {} : () => {}) });
  // jsdom n'a pas fetch : celui de Node, en lui passant les URL absolues.
  w.fetch = (u, o) => globalThis.fetch(String(u), o);
  w.isSecureContext = true;
  // L'onglet Service est un module importé à la demande ; jsdom n'importe pas
  // de module : il est fourni d'avance, comme dans la démonstration.
  w.eval('(function () {\n' + fs.readFileSync(path.join(DOSSIER, 'service.js'), 'utf8')
    .replace('export default function service(app) {', 'window.SERVICE = function service(app) {') + '\n})();');
  const App = w.eval(fs.readFileSync(path.join(DOSSIER, 'app.js'), 'utf8') + '\n;App');
  w.dispatchEvent(new w.Event('load'));
  return { w, App, $: s => w.document.querySelector(s), texte: s => (w.document.querySelector(s) || {}).textContent || '' };
}

(async () => {
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-app-serveur-'));
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: 'admin-test', pasHistoriqueMs: 20, journal: () => {}, pushActif: true,
    envoyerPush: async () => {} });
  const appel = (m, c, corps, jeton) => fetch(`http://127.0.0.1:${s.port}${c}`, { method: m, headers: { 'Content-Type': 'application/json', ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}) }, body: corps ? JSON.stringify(corps) : undefined }).then(r => r.json());
  try {
    titre('Mise en place : un utilisateur, deux socles dont un à autrui');
    await appel('POST', '/api/admin/utilisateurs', { login: 'noe', motDePasse: 'mot-de-passe-noe' }, 'admin-test');
    await appel('POST', '/api/admin/utilisateurs', { login: 'autre', motDePasse: 'mot-de-passe-autre' }, 'admin-test');
    const a1 = await appel('POST', '/api/admin/appareils', { id: 'terraA1B2C3' }, 'admin-test');
    const a2 = await appel('POST', '/api/admin/appareils', { id: 'terraD4E5F6' }, 'admin-test');
    await appel('POST', '/api/admin/utilisateurs/autre/socles', { id: 'terraD4E5F6' }, 'admin-test');
    // Les socles factices : réponses conformes au firmware (jeton exigé sur globaux et zone).
    const socles = [['terraA1B2C3', a1.motDePasse], ['terraD4E5F6', a2.motDePasse]].map(([id, mdp]) => {
      const c = mqtt.connect(`mqtt://127.0.0.1:${s.portMqtt}`, { username: id, password: mdp, clientId: 'socle-' + id });
      const etat = () => ({ zones: [{ nom: 'Point chaud', temp: 30.5, consigne: 32, demande: 40, charge: 33, chauffe: true, autotune: false, derive: false, jour: 32, nuit: 26, bande: 2, max: 40, offset: 0, rampe: 45, debutJour: 480, debutNuit: 1200, defaut: null },
        { nom: 'Zone fraîche', temp: 26.2, consigne: 27, demande: 10, charge: 10, chauffe: false, autotune: false, derive: false, jour: 27, nuit: 23, bande: 2, max: 40, offset: 0, rampe: 45, debutJour: 480, debutNuit: 1200, defaut: null }],
        uptime: 100, entretienS: 0, heure: '', zonesSimultanees: 1, saison: 0, alertesEnAttente: 0, proto: 3,
        sante: { proto: 3, version: '3.4.0-test', uptime: 100, rssi: -61, heap: 170000, heapMin: 140000, blocMax: 98000, reset: 'mise sous tension', hote: id + '.local', ip: '' } });
      c.on('connect', () => {
        c.subscribe(`terrarium/${id}/cmd`);
        c.publish(`terrarium/${id}/statut`, 'en ligne', { retain: true });
        c.publish(`terrarium/${id}/zone1/etat`, JSON.stringify({ temp: 30.5, consigne: 32, demande: 40, charge: 33, chauffe: '1', defaut: '0', defaut_libelle: 'aucun', jour: 32, nuit: 26 }), { retain: true });
        c.publish(`terrarium/${id}/zone2/etat`, JSON.stringify({ temp: 26.2, consigne: 27, demande: 10, charge: 10, chauffe: '0', defaut: '0', defaut_libelle: 'aucun', jour: 27, nuit: 23 }), { retain: true });
      });
      c.on('message', (sujet, charge) => {
        const d = JSON.parse(charge.toString());
        const lecture = ['etat', 'stats', 'version', 'historique'].includes(d.action);
        const ok = lecture || d.jeton === JETON;
        const corps = !ok ? { erreur: 'jeton invalide' } : d.action === 'etat' ? etat() : d.action === 'historique' ? { points: [], n: 0 } : d.action === 'globaux' ? { amperes: 3 } : {};
        c.publish(`terrarium/${id}/reponse`, JSON.stringify({ req: d.req, ok, ...corps }));
      });
      return c;
    });
    await attendre(400);
    // Un peu d'historique côté serveur pour le socle 1, « application fermée ».
    for (let i = 0; i < 4; i++) { socles[0].publish('terrarium/terraA1B2C3/zone1/etat', JSON.stringify({ temp: 30 + i / 10, consigne: 32, defaut: '0' })); socles[0].publish('terrarium/terraA1B2C3/zone2/etat', JSON.stringify({ temp: 26, consigne: 27, defaut: '0' })); await attendre(40); }
    verifier('serveur démarré, socles connectés avec leur compte d\'appareil', socles.every(c => c.connected));

    titre('L\'application se connecte au serveur avec un compte utilisateur');
    const { w, App, $, texte } = creerApp('http://localhost:8080/');
    $('#b-url').value = `ws://127.0.0.1:${s.port}/mqtt`;
    $('#b-user').value = 'noe';
    $('#b-pass').value = 'mot-de-passe-noe';
    App.enregistrerBroker();
    verifier('connecté au broker du serveur', await jusqua(() => texte('#lien') === 'connecté'), texte('#lien'));
    verifier('le serveur est détecté et une session ouverte', await jusqua(() => { const c = JSON.parse(w.localStorage.getItem('terrarium.config.v1') || '{}'); return !!(c.serveur && c.serveur.jeton); }));

    titre('Rattachement d\'un socle par son code d\'appairage');
    $('#a-id').value = 'terraA1B2C3'; $('#a-jeton').value = 'MAUVAISMAUVAISMAUVAISXYZ'; $('#a-nom').value = 'Essai';
    App.ajouterSocle();
    verifier('un mauvais code est refusé par le serveur (qui a interrogé le socle)', await jusqua(() => /Rattachement refusé/.test(texte('#message'))), texte('#message').slice(0, 60));
    App.retirerSocle && App.ouvrir('terraA1B2C3');
    App.retirerSocle(); await attendre(200);
    $('#a-id').value = 'terraA1B2C3'; $('#a-jeton').value = JETON; $('#a-nom').value = 'Salon';
    App.ajouterSocle();
    verifier('le bon code rattache le socle', await jusqua(() => /rattaché/.test(texte('#message'))), texte('#message').slice(0, 60));
    verifier('…et ses températures arrivent (abonnement accordé)', await jusqua(() => /30[.,]5/.test($('#socles').innerHTML)));
    const moi = await appel('GET', '/api/moi', undefined, JSON.parse(w.localStorage.getItem('terrarium.config.v1')).serveur.jeton);
    verifier('le serveur a enregistré le rattachement', Array.isArray(moi.socles) && moi.socles.includes('terraA1B2C3'));

    titre('Copropriété : un socle appartient à quiconque prouve son code (le serveur ne tranche pas)');
    $('#a-id').value = 'terraD4E5F6'; $('#a-jeton').value = JETON; $('#a-nom').value = 'Pirate';
    App.ajouterSocle();
    await attendre(1500);
    verifier('un socle déjà rattaché à « autre » l\'est aussi à « noe » avec le bon code', /rattaché/.test(texte('#message')), texte('#message').slice(0, 60));
    App.ouvrir('terraD4E5F6'); App.retirerSocle(); await attendre(300);

    titre('Installation avec le serveur : le rattachement fait la preuve du code');
    App.nouveauSocle();
    $('#a-id').value = 'terraD4E5F6'; $('#a-jeton').value = 'MAUVAISMAUVAISMAUVAISXYZ';
    App.ajouterSocle();
    verifier('un code refusé par le socle, via le serveur, ramène à la saisie',
             await jusqua(() => !$('[data-pas="reference"]').hidden && /Code refusé/.test(texte('#message'))), texte('#message').slice(0, 50));
    $('#a-jeton').value = JETON;
    App.ajouterSocle();
    verifier('le bon code : « Socle relié à ton compte » est coché, la suite proposée',
             await jusqua(() => !$('#inst-wifi-suite').hidden && /relié à ton compte/.test(($('#inst-suivi li.fait[data-suivi="code"]') || {}).textContent || '')),
             Array.from(w.document.querySelectorAll('#inst-suivi li')).map(l => l.className + ':' + l.dataset.suivi).join(' '));
    App.instQuitter();
    App.ouvrir('terraD4E5F6'); App.retirerSocle(); await attendre(300);

    titre('Courbes : comblées par l\'historique du serveur');
    App.ouvrir('terraA1B2C3');
    App.panneau('courbes');
    await attendre(300);
    await App.courbes(168);
    verifier('les points du serveur alimentent la courbe sur 7 jours', await jusqua(() => /point\(s\)/.test(texte('#legendeCourbe')) && !/0 point/.test(texte('#legendeCourbe'))), texte('#legendeCourbe'));
    verifier('« Ce qui s\'est passé » : les événements du socle, en phrases', await jusqua(() => /Ce qui s'est passé/.test(texte('#detail [data-r="cequi"]'))
      && /De retour en ligne|Rien de particulier/.test(texte('#detail [data-r="cequi"]'))), texte('#detail [data-r="cequi"]').replace(/\s+/g, ' ').slice(0, 80));
    let telecharge = null;
    w.URL.createObjectURL = b => { telecharge = b; return 'blob:essai'; };
    w.URL.revokeObjectURL = () => {};
    await App.exporterMinute();
    verifier('« Exporter à la minute » : le CSV du serveur', !!telecharge && telecharge.size > 60, telecharge ? `${telecharge.size} octets` : 'rien');
    const envoi = App.envoyerPeriode();
    await jusqua(() => !!$('#dlg-confirm [data-dlg="oui"]'), 3000);
    $('#dlg-confirm [data-dlg="oui"]').click();
    await envoi;
    const demandes = [...s.support.demandes.values()].filter(d => d.socle === 'terraA1B2C3');
    const m = demandes.length ? demandes[demandes.length - 1].messages[0] : null;
    verifier('« Envoyer cette période au support » : une demande qui la porte', !!(m && m.periode && m.periode.a - m.periode.de === 168 * 3600 && /Période envoyée depuis les courbes/.test(m.texte)),
      m ? m.texte.slice(0, 70) : 'aucune demande');

    titre('Compte sans rôle : la vue d\'un client');
    // Un compte ordinaire du serveur : ni santé du socle, ni outils du Service.
    App.ouvrir('terraA1B2C3');
    App.panneau('general');
    await attendre(300);
    verifier('Appareil sans santé du socle pour un client', !$('#detail [data-r="sante"]'));
    App.panneau('service');
    const assistanceSeule = await jusqua(() => !!$('#detail [data-sv-carte="support"]'), 8000);
    // L'assistance, et le suivi rapproché que lui seul peut activer (firmware 3.6) : aucun outil de l'équipe.
    const cartesClient = [...$('#detail').querySelectorAll('[data-sv-carte]')].map(c => c.dataset.svCarte);
    verifier('Service : l\'assistance seule', assistanceSeule && cartesClient.every(c => c === 'support' || c === 'suivi') && !$('#detail [data-sv-carte="sondes"]'),
      cartesClient.join(', '));

    socles.forEach(c => c.end(true));
  } catch (e) {
    verifier('déroulement du test', false, e.stack || e.message);
  }
  await s.arreter();
  fs.rmSync(donnees, { recursive: true, force: true });
  console.log(`\n=== ${echecs ? 'DES TESTS ONT ECHOUE' : 'APPLICATION + SERVEUR OK'} (${reussites} reussite(s), ${echecs} echec(s)) ===`);
  process.exit(echecs ? 1 : 0);
})();
