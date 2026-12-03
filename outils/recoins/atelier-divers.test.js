'use strict';
/* L'atelier, ce qui restait : démarrage sur le serveur du déploiement ;
   compte (réponses illisibles, session changée en route, code et connexion
   sans détail, déconnexion, alertes, notifications) ; banc (tout couper sans
   broker, socles écartés, reprise d'un socle listé par le serveur, étape 1
   abandonnée par une reprise sans USB) ; carte branchée (console ouverte
   entre-temps, port qui refuse, débranchement annoncé, « Nouveau socle »
   deux fois) ; étape 1 (broker en clair, erreur sans message, vérification
   qui traîne, Wi-Fi choisi partagé, étape interrompue) ; firmware installé
   par l'atelier (progression, échecs) ; identification et essais ;
   expédition ; reprise par l'USB ; ce que la fiche affiche dans les cas
   rares (barres, rodage, coffre, dossier, étiquette).
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { attendre, jusqua, ConsoleSocle, Broker, SocleBanc, CLE, CODE, SERVEUR, BROKER, REGLAGES, creerAtelier, fiche, registre, atelier, posteConnecte, rep, regler,
  SocleChoisi, ConsoleChoisie, bouton, rec } = require('./atelier-outils');

const SANS_MDP_WIFI = { 'terrarium.atelier.secrets': JSON.stringify({ brokerMdp: 'secretbroker' }) };
const MANIFESTE = async url => (String(url).endsWith('firmware/manifest.json')
  ? rep(200, { version: '3.6.0', builds: [{ chipFamily: 'ESP32', parts: [{ path: 'firmware.bin', offset: 0 }] }] }) : rep(404, {}));
const CLE_PUSH = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
const changer = (a, sel, valeur) => { const c = a.$(sel); c.checked = valeur; c.dispatchEvent(new a.w.Event('change', { bubbles: true })); };
// Une console dont l'identité arrive lentement : la procédure se voit en cours.
class ConsoleLente extends ConsoleSocle {
  ligne(l) {
    if (l !== 'version') return super.ligne(l);
    this.recu.push(l);
    return this.dire(`Firmware ${this.firmware}, compile le Nov 14 2026 09:12:00, protocole ${this.proto}\n`, 400);
  }
}
// Un port dont l'écriture lâche (sans Error) sur une commande donnée.
function ecritureQuiLache(p, debut, quoi) {
  const ouvrir = p.open;
  p.open = async (...x) => {
    await ouvrir(...x);
    const prendre = p.writable.getWriter;
    p.writable.getWriter = () => {
      const w = prendre();
      const ecrire = w.write;
      w.write = async o => { if (Buffer.from(o).toString().startsWith(debut)) throw quoi; return ecrire(o); };
      return w;
    };
  };
}

test('démarrage et compte : serveur du déploiement, réponses illisibles, broker qui refuse, session changée en route, déconnexion, alertes, code et connexion sans détail, notifications, coffre', async () => {
  // Un atelier neuf, ouvert avant que le déploiement fixe le serveur : il prend ce serveur, et la liaison avec.
  const neuf = creerAtelier({ broker: new Broker(), serveur: SERVEUR, stockage: { [CLE]: registre([], { liaison: 'aucune', ssid: '', serveur: { url: '' } }) } });
  await attendre(30);
  assert.equal(neuf.A.registre().reglages.liaison, 'serveur');
  assert.match(neuf.A.registre().reglages.serveur.url, /^https:\/\/srv\.exemple\.fr/);

  const { a, srv, broker } = await posteConnecte();
  // Une page d'erreur au lieu de JSON, ou « null » : le statut seul.
  srv.surcharges['GET /api/atelier/en-ligne'] = () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('<html>'); } });
  await a.cliquer('[data-action="detecter"]');
  assert.ok(await jusqua(() => /Socles en ligne : HTTP 502/.test(a.texte('#message')), 2000));
  srv.surcharges['GET /api/atelier/en-ligne'] = () => ({ ok: false, status: 503, json: async () => null });
  await a.cliquer('[data-action="detecter"]');
  assert.ok(await jusqua(() => /Socles en ligne : HTTP 503/.test(a.texte('#message')), 2000));
  // Le broker refuse sans dire pourquoi : rien à revérifier.
  const client = [...broker.clients].find(c => c.emit);
  assert.ok(client);
  const moi = () => srv.requetes.filter(x => x.chemin === '/api/moi').length;
  const n = moi();
  client.emit('error', {});
  await attendre(40);
  assert.equal(moi(), n);
  // « refusé » : la session est revérifiée, et change en route (déconnexion pendant l'appel) : la réponse ne compte plus.
  let liberer = null;
  srv.surcharges['GET /api/moi'] = () => new Promise(r => { liberer = () => r(rep(401, { erreur: 'session expirée' })); });
  client.emit('error', new Error('Connection refused: Not authorized'));
  assert.ok(await jusqua(() => liberer, 1000));
  await a.cliquer('[data-action="deconnecter"]');
  liberer();
  await attendre(40);
  assert.ok(srv.requetes.some(x => x.chemin === '/api/session' && x.methode === 'DELETE'));
  assert.match(a.texte('#message'), /Compte déconnecté de l'atelier/);
  // Sans compte, la case des alertes n'envoie rien.
  changer(a, '#r-alertes-email', false);
  await attendre(30);
  assert.ok(!srv.requetes.some(x => x.chemin === '/api/atelier/alertes'));

  // Alertes refusées sans détail ; demande de code refusée sans détail ; connexion sans login dans la réponse.
  const p = await posteConnecte({ email: 'jean@exemple.fr', surcharges: {
    'POST /api/atelier/alertes': () => rep(500, {}),
    'POST /api/compte/verifier': async (corps, u, s) => { const r = await s.fetch(u.href, { method: 'POST', body: JSON.stringify(corps) }); const d = await r.json(); delete d.login; return rep(r.status, d); } } });
  assert.equal(p.a.A._session().login, 'jean@exemple.fr');
  changer(p.a, '#r-alertes-email', false);
  assert.ok(await jusqua(() => /Alertes : serveur injoignable/.test(p.a.texte('#message')), 2000));
  p.srv.surcharges['POST /api/compte/code'] = () => rep(500, {});
  if (p.a.$('#reglages').hidden) await p.a.cliquer('[data-action="reglages"]');
  p.a.$('#r-email').value = 'jean@exemple.fr';
  await p.a.cliquer('[data-action="code"]');
  assert.ok(await jusqua(() => /Serveur : HTTP 500/.test(p.a.texte('#reglages-erreur')), 2000));
  // Adresse saisie effacée : le compte affiché est celui de l'adresse enregistrée.
  p.a.$('#r-serveur').value = '';
  p.a.$('#r-serveur').dispatchEvent(new p.a.w.Event('input', { bubbles: true }));
  assert.equal(p.a.texte('#compte-login'), 'jean@exemple.fr');

  // Notifications, avec la politique Trusted Types : abonnement refusé sans détail ; panne qui n'est pas une Error.
  const agent = (w, o) => {
    w.Notification = function () {};
    w.Notification.requestPermission = async () => 'granted';
    w.PushManager = function () {};
    const pm = { getSubscription: async () => null, subscribe: async () => ({ endpoint: 'https://push.exemple/2' }) };
    Object.defineProperty(w.navigator, 'serviceWorker', { configurable: true, value: {
      addEventListener() {}, register: async url => { o.url = url; if (o.panne) throw o.panne; return { pushManager: pm }; }, ready: Promise.resolve() } });
  };
  for (const [o, abo, motif] of [[{}, () => rep(500, {}), /Serveur : HTTP 500/], [{ panne: 'quota dépassé' }, null, /Impossible : quota dépassé/]]) {
    const q = await posteConnecte({ avant: w => { w.trustedTypes = { createPolicy: (nom, x) => x }; },
      surcharges: { 'GET /api/push/cle': () => rep(200, { cle: CLE_PUSH }), 'POST /api/push/abonnement': abo || (() => rep(200, { ok: true })) } });
    agent(q.a.w, o);
    await bouton(q.a, 'notifications');
    assert.ok(await jusqua(() => motif.test(q.a.texte('#etat-notifications')), 2000), q.a.texte('#etat-notifications'));
    assert.equal(o.url, 'sw.js');
  }

  // Le coffre ne rend rien, sans dire pourquoi, pour un socle dont ce poste a le code.
  const id = 'terraR1R1R1';
  const c = await posteConnecte({ stockage: { [CLE]: registre([fiche(id)]) } });
  c.srv.surcharges[`GET /api/atelier/socles/${id}/secrets`] = () => rep(500, {});
  await bouton(c.a, 'coffre-reprendre', id);
  assert.ok(await jusqua(() => /Coffre du serveur : HTTP 500\./.test(c.a.texte('#message')), 2000));
});

test('banc : tout couper sans broker, deux socles écartés, reprise d\'un socle listé par le serveur (essais), étape 1 abandonnée par une reprise sans USB', async () => {
  // Sans liaison : « Tout couper » le dit, et renvoie au 12 V.
  const { a: l } = await atelier([fiche('terraT1T1T1', { etape: 3 })], { liaison: 'aucune' });
  await bouton(l, 'tout-couper', 'terraT1T1T1');
  assert.ok(await jusqua(() => /tout couper/.test(l.texte('#message')), 2000));
  assert.match(l.texte('#message'), /^terraT1T1T1, tout couper : Banc non relié au broker : voir les réglages\. Débranche le 12 V\.$/);

  // Deux socles en ligne, écartés tous les deux : comptés à part, au pluriel.
  const { a, broker } = await atelier([]);
  for (const id of ['terraG1G1G1', 'terraG2G2G2']) new SocleBanc(broker, { id, code: CODE }).enLigne();
  await attendre(80);
  for (const id of ['terraG1G1G1', 'terraG2G2G2']) await bouton(a, 'ignorer', id);
  await a.cliquer('[data-action="detecter"]');
  assert.ok(await jusqua(() => /2 autres, expédiés ou écartés/.test(a.texte('#message')), 2000));

  // Un socle listé par le serveur avec ses deux mesures, et dont ce poste a le code : droit aux essais de chauffe.
  const s = creerAtelier({ broker: new Broker(), stockage: { [CLE]: registre([fiche('terraW1W1W1', { etape: 1, liaison: 'serveur' })], { liaison: 'serveur', ssid: '', serveur: { url: SERVEUR } }) } });
  await attendre(30);
  s.A._enLigne([{ id: 'terraW1W1W1', zones: [{ temp: 25.5, consigne: 30 }, { temp: 24.5, consigne: 28 }] }]);
  assert.ok(await jusqua(() => s.$('[data-action="tester-en-ligne"][data-id="terraW1W1W1"]'), 2000));
  await s.cliquer('[data-action="tester-en-ligne"][data-id="terraW1W1W1"]');
  assert.equal(rec(s, 'terraW1W1W1').etape, 3);
  assert.match(s.texte('#message'), /repris sans USB : essais de chauffe/);

  // Étape 1 en attente du Wi-Fi du banc ; l'USB lâche, le socle paraît sur le 12 V et il est repris
  // sans USB : la procédure n'a plus cours, son abandon ne coche plus rien.
  const { a: e, broker: b2 } = await atelier([], REGLAGES, { session: SANS_MDP_WIFI });
  const p = e.brancher(new ConsoleSocle({ id: 'terraQ5Q5Q5' }));
  await e.cliquer('[data-action="nouveau"]');
  assert.ok(await jusqua(() => !e.$('#choix-wifi').hidden, 6000));
  p.debrancher();
  assert.ok(await jusqua(() => /Fermée/.test(e.texte('#etat-console')), 2000));
  new SocleBanc(b2, { id: 'terraQ5Q5Q5', code: CODE }).enLigne();
  await attendre(80);
  await bouton(e, 'tester-en-ligne', 'terraQ5Q5Q5');
  assert.equal(e.A.procedure(), null);
  assert.equal(rec(e, 'terraQ5Q5Q5').reprise.de, 'console');
  await e.cliquer('[data-action="wifi-annuler"]');
  assert.ok(await jusqua(() => /Wi-Fi du banc non choisi/.test(e.texte('#message')), 2000));
  assert.equal(e.A.procedure(), null);
});

test('carte branchée : console ouverte entre-temps, port qui refuse, console libre qui ne s\'ouvre pas, débranchement annoncé, « Nouveau socle » deux fois, fenêtre d\'ESP Web Tools', async () => {
  const { a } = await atelier([fiche('terraF1F1F1', { etape: 1, liaison: 'aucune' })], { liaison: 'aucune' });
  a.A._delais({ branchement: 200 });
  const p = a.brancher(new ConsoleSocle({ id: 'terraF2F2F2' }));
  const attente = a.A._branchement(p);
  await a.cliquer('[data-action="console-libre"]');
  assert.ok(await jusqua(() => /Ouverte/.test(a.texte('#etat-console')), 2000));
  await attente;
  assert.equal(a.A.procedure(), null);               // la console est à l'opérateur : rien n'est lancé
  // Chrome annonce la carte débranchée : la console se ferme.
  a.annoncerDebranchement();
  assert.ok(await jusqua(() => /Fermée/.test(a.texte('#etat-console')), 2000));
  // Le port refuse de s'ouvrir : à l'arrivée de la carte, puis pour la console libre, puis pour la fenêtre d'ESP Web Tools.
  p.open = async () => { throw new Error('Port occupé par une autre application'); };
  await a.A._branchement(p);
  assert.match(a.texte('#message'), /Port occupé par une autre application/);
  p.open = async () => { throw 'Accès au port refusé'; };
  await a.cliquer('[data-action="console-libre"]');
  assert.ok(await jusqua(() => a.texte('#message') === 'Accès au port refusé', 1000));
  p.open = async () => { throw 'Port perdu'; };
  await bouton(a, 'console-fenetre', 'terraF1F1F1');
  assert.ok(await jusqua(() => a.texte('#message') === 'Port perdu', 1000));

  // Une carte muette, sans firmware publié : la procédure reste sans socle ; « Nouveau socle » la remplace.
  const { a: n } = await atelier([], { liaison: 'aucune' });
  const c = new ConsoleSocle({ vierge: true });
  n.brancher(c);
  await n.cliquer('[data-action="nouveau"]');
  assert.ok(await jusqua(() => /aucun firmware publié/.test(n.texte('#message')), 4000));
  const premiere = n.A.procedure();
  assert.equal(premiere.id, null);
  await n.cliquer('[data-action="nouveau"]');
  assert.ok(await jusqua(() => n.A.procedure() && n.A.procedure() !== premiere, 1000));
  assert.ok(await jusqua(() => n.A.procedure().coches.some(x => x.etat === 'echec'), 4000));
});

test('étape 1 : broker en clair, erreur qui n\'est pas une Error, vérification qui traîne (avec ou sans piste), étape interrompue, Wi-Fi choisi partagé avec l\'atelier', async () => {
  // Broker de l'atelier sur 1883, avec un compte : sans « tls ».
  const { a } = await atelier([], { ...REGLAGES, broker: { ...BROKER, port: 1883 } });
  const c = new ConsoleSocle({ id: 'terraB5B5B5' });
  a.brancher(c);
  await a.cliquer('[data-action="nouveau"]');
  assert.ok(await jusqua(() => (rec(a, 'terraB5B5B5') || {}).etape === 2, 10000));
  assert.deepEqual([c.etat.mqtt.port, c.etat.mqtt.tls, c.etat.mqtt.utilisateur], [1883, false, 'atelier']);

  // L'écriture lâche sans Error : l'échec le dit tel quel.
  const { a: e } = await atelier([], { liaison: 'aucune' });
  ecritureQuiLache(e.brancher(new ConsoleSocle({ id: 'terraB6B6B6' })), 'test usine', 'port série perdu');
  await e.cliquer('[data-action="nouveau"]');
  assert.ok(await jusqua(() => (rec(e, 'terraB6B6B6') || {}).echec, 6000));
  assert.equal(rec(e, 'terraB6B6B6').echec.texte, 'port série perdu');

  // L'auto-test qui traîne : la barre le dit, avec sa piste ; USB débranché : étape interrompue.
  const { a: u } = await atelier([], { liaison: 'aucune' });
  const pu = u.brancher(new ConsoleChoisie({ id: 'terraB8B8B8' }, ['test usine']));
  await u.cliquer('[data-action="nouveau"]');
  assert.ok(await jusqua(() => u.A.procedure() && u.A.procedure().coches.some(x => x.cle === 'usine'), 6000));
  u.A.procedure().coches.find(x => x.cle === 'usine').debut -= 600000;
  u.A.choisir('terraB8B8B8');
  assert.ok(await jusqua(() => /plus long que d'habitude : l'auto-test/.test(u.texte('#fiche')), 1000));
  pu.debrancher();
  assert.ok(await jusqua(() => (rec(u, 'terraB8B8B8').echec || {}).texte, 3000));
  // Un choix du Wi-Fi demandé ensuite : la barre de la procédure finie dit « Interrompu ».
  const choix = u.A._choixWifi([]);
  u.A.choisir('terraB8B8B8');
  assert.ok(await jusqua(() => /Interrompu/.test(u.texte('#fiche')), 1000));
  await u.cliquer('[data-action="wifi-annuler"]');
  assert.equal(await choix, null);

  // « motdepasse web » sans réponse : la barre dit que c'est long, sans piste ; puis l'échec.
  const { a: w } = await atelier([], { liaison: 'aucune' });
  w.brancher(new ConsoleChoisie({ id: 'terraB7B7B7' }, ['motdepasse web']));
  await w.cliquer('[data-action="nouveau"]');
  assert.ok(await jusqua(() => w.A.procedure() && w.A.procedure().coches.some(x => x.cle === 'web' && x.etat === 'encours'), 6000));
  w.A.procedure().coches.find(x => x.cle === 'web').debut -= 600000;
  w.A.choisir('terraB7B7B7');
  assert.ok(await jusqua(() => /plus long que d'habitude\./.test(w.texte('#fiche')), 1000));
  assert.ok(await jusqua(() => (rec(w, 'terraB7B7B7').echec || {}).texte, 7000));
  assert.match(rec(w, 'terraB7B7B7').echec.texte, /pas confirmé « motdepasse web »/);

  // Registre partagé : le Wi-Fi choisi pendant l'étape 1 part aussi au serveur.
  const { a: s, srv } = await posteConnecte();
  s.brancher(new ConsoleSocle({ id: 'terraB9B9B9' }));
  await s.cliquer('[data-action="nouveau"]');
  assert.ok(await jusqua(() => !s.$('#choix-wifi').hidden, 6000));
  s.$('#cw-ssid').value = 'AtelierBanc';
  s.$('#cw-mdp').value = 'motdepasse8';
  await s.soumettre(s.$('#form-choix-wifi'));
  assert.ok(await jusqua(() => srv.requetes.some(x => x.chemin === '/api/atelier/wifi' && x.methode === 'PUT'), 2000));
  assert.ok(await jusqua(() => (rec(s, 'terraB9B9B9') || {}).etape === 2 || (rec(s, 'terraB9B9B9') || {}).echec, 10000));
});

test('firmware installé par l\'atelier : progression (puce, effacement non demandé, écriture en Mo), moteur qui échoue sans Error, console qui ne se rouvre pas, secours pour un socle connu', async () => {
  const { a } = await atelier([], { liaison: 'aucune' }, { fetch: MANIFESTE });
  const c = new ConsoleSocle({ id: 'terraU1U1U1', firmware: '3.0.0' });
  a.brancher(c);
  const vus = [];
  a.A._installateur(async (port, { effacer, suivre }) => {
    assert.equal(effacer, false);
    const etape = async e => { suivre(e); await attendre(120); vus.push(a.texte('#fiche')); };
    await etape({ state: 'initializing', message: 'Found ESP32-D0WD-V3' });
    await etape({ state: 'preparing' });
    await etape({ state: 'erasing' });
    await etape({ state: 'writing', details: { bytesTotal: 1600000 } });
    await etape({ state: 'writing', details: { bytesTotal: 1600000, bytesWritten: 1200000, percentage: 75 } });
    c.firmware = '3.6.0';
    return { state: 'finished' };
  });
  await a.cliquer('[data-action="nouveau"]');
  assert.ok(await jusqua(() => (rec(a, 'terraU1U1U1') || {}).etape === 2, 10000));
  assert.ok(vus.some(t => /Carte ESP32-D0WD-V3 reconnue/.test(t)));
  assert.ok(vus.some(t => /effacement de la mémoire/.test(t)));
  assert.ok(vus.some(t => /écriture 0 %/.test(t)));
  assert.ok(vus.some(t => /1,14 Mo sur 1,53 Mo/.test(t)));
  assert.ok(rec(a, 'terraU1U1U1').journal.some(l => /Firmware 3\.6\.0 installé par l'atelier/.test(l.texte)));

  // Le moteur lâche sans Error, pour un socle connu : l'échec le dit, et le secours de la fenêtre est proposé pour lui.
  const { a: b } = await atelier([fiche('terraU2U2U2', { etape: 1, liaison: 'aucune', firmware: '3.0.0' })], { liaison: 'aucune' }, { fetch: MANIFESTE });
  b.brancher(new ConsoleSocle({ id: 'terraU2U2U2', firmware: '3.0.0' }));
  b.A._installateur(async () => { throw 'moteur indisponible'; });
  b.A.choisir('terraU2U2U2');
  await bouton(b, 'console', 'terraU2U2U2');
  assert.ok(await jusqua(() => (rec(b, 'terraU2U2U2').echec || {}).texte, 6000));
  assert.equal(rec(b, 'terraU2U2U2').echec.texte, 'moteur indisponible');
  assert.ok(await jusqua(() => b.$('#fiche [data-action="console-fenetre"][data-id="terraU2U2U2"]'), 1000));

  // Le secours (fenêtre d'ESP Web Tools) : la barre attend la fenêtre, sans part à montrer.
  const { a: f } = await atelier([fiche('terraU4U4U4', { etape: 1, liaison: 'aucune', firmware: '3.0.0' })], { liaison: 'aucune' }, { fetch: MANIFESTE });
  const c4 = new ConsoleSocle({ id: 'terraU4U4U4', firmware: '3.0.0' });
  f.brancher(c4);
  let vuFenetre = '';
  f.A._installateurFenetre(async () => { await attendre(150); vuFenetre = f.texte('#fiche'); c4.firmware = '3.6.0'; return null; });
  f.A.choisir('terraU4U4U4');
  await bouton(f, 'console-fenetre', 'terraU4U4U4');
  assert.ok(await jusqua(() => rec(f, 'terraU4U4U4').etape === 2, 8000));
  assert.match(vuFenetre, /Firmware 3\.6\.0 : fenêtre d'ESP Web Tools/);

  // Installation finie, mais la carte ne se laisse pas rouvrir : c'est ce qui est dit.
  const { a: d } = await atelier([], { liaison: 'aucune' }, { fetch: MANIFESTE });
  d.brancher(new ConsoleSocle({ id: 'terraU3U3U3', firmware: '3.0.0' }));
  d.A._installateur(async port => { port.open = async () => { throw new Error('Port USB introuvable après le redémarrage'); }; return { state: 'finished' }; });
  await d.cliquer('[data-action="nouveau"]');
  assert.ok(await jusqua(() => /Port USB introuvable après le redémarrage/.test(d.texte('#message')), 6000));
});

test('identification et essais : sondes sans température, réponses vides, bus relu sans code, défauts non levés, essai d\'un firmware d\'avant le bilan', async () => {
  const lies = [{ zone: 1, rom: '28FF0000000000A1', t: 1 }, { zone: 2, rom: '28FF0000000000B2', t: 1 }];
  const { a, broker } = await atelier([fiche('terraJ1J1J1'), fiche('terraJ2J2J2'), fiche('terraJ3J3J3', { etape: 3, firmware: '3.5.0', sondes: lies }), fiche('terraJ4J4J4', { code: undefined })]);
  a.A._delais({ sondage: 20 });
  const identifier = async id => {
    a.A.choisir(id);
    assert.ok(await jusqua(() => a.$(`#fiche [data-action="identifier"][data-zone="1"][data-id="${id}"]`), 2000));
    await a.cliquer(`#fiche [data-action="identifier"][data-zone="1"][data-id="${id}"]`);
  };
  // Des sondes sans température : l'identification part sans températures de départ, et aboutit.
  const s1 = new SocleChoisi(broker, { id: 'terraJ1J1J1', code: CODE, dureeIdent: 150 });
  for (const r of s1.roms) s1.tempsSondes[r] = null;
  s1.enLigne();
  assert.ok(await jusqua(() => a.A.vif('terraJ1J1J1').inventaire, 3000));
  await identifier('terraJ1J1J1');
  assert.equal(a.A.vif('terraJ1J1J1').tache.depart, null);
  assert.ok(await jusqua(() => (rec(a, 'terraJ1J1J1').sondes || []).length >= 1, 5000));
  // Des réponses sans inventaire ni résultat : identification interrompue, sans détail.
  const s2 = new SocleChoisi(broker, { id: 'terraJ2J2J2', code: CODE });
  s2.enLigne();
  assert.ok(await jusqua(() => a.A.vif('terraJ2J2J2').inventaire, 3000));
  s2.reponses = { sondes: () => ({}) };
  await identifier('terraJ2J2J2');
  assert.ok(await jusqua(() => (rec(a, 'terraJ2J2J2').echec || {}).texte, 4000));
  assert.equal(rec(a, 'terraJ2J2J2').echec.texte, 'Zone 1 : identification interrompue.');
  // Sans le code, « Relire le bus » ne demande rien.
  const s4 = new SocleChoisi(broker, { id: 'terraJ4J4J4', code: CODE });
  s4.reponses = { sondes: () => { throw new Error('ne doit pas être demandé'); } };
  s4.enLigne();
  await attendre(60);
  await bouton(a, 'relire', 'terraJ4J4J4');
  assert.equal(a.A.vif('terraJ4J4J4').inventaire, null);
  // Défauts que le socle refuse de lever : sa raison, son message, ou « refusé ».
  const s3 = new SocleChoisi(broker, { id: 'terraJ3J3J3', code: CODE, version: '3.5.0', echecEssai: new Set([0]), dureeEssai: 60 });
  s3.enLigne();
  await attendre(80);
  for (const [r, motif] of [[{ ok: false, erreur: 'zone en défaut' }, /Lever les défauts : zone en défaut/], [{ ok: false, message: 'cause toujours là' }, /Lever les défauts : cause toujours là/],
    [{ ok: false }, /Lever les défauts : refusé/]]) {
    s3.reponses = { reset: () => r };
    await bouton(a, 'lever-defauts', 'terraJ3J3J3');
    assert.ok(await jusqua(() => motif.test(a.texte('#message')), 2000), a.texte('#message'));
  }
  // Un firmware d'avant le bilan chiffré qui échoue l'essai : sa phrase.
  s3.reponses = {};
  await bouton(a, 'essais', 'terraJ3J3J3');
  assert.ok(await jusqua(() => (rec(a, 'terraJ3J3J3').echec || {}).texte, 5000));
  assert.match(rec(a, 'terraJ3J3J3').echec.texte, /^Essai de chauffe : zone 1 : ECHEC/);
});

test('expédition : contrôle de sortie refusé sans motif, deux clics, par le réseau (commande qui traîne), par la console (port qui refuse, coffre en panne) ; reprise par l\'USB', async () => {
  const web = { utilisateur: 'admin', motDePasse: 'w' };
  const pret = (id, o = {}) => fiche(id, { etape: 5, etat: 'pret', web, ...o });
  const { a, broker } = await atelier([pret('terraX1X1X1'), pret('terraX2X2X2'), pret('terraX3X3X3')]);
  a.A._delais({ reponse: 600 });
  // Une zone qui n'est plus au réglage d'usine, et le socle refuse la remise, sans dire pourquoi.
  const s1 = new SocleChoisi(broker, { id: 'terraX1X1X1', code: CODE, version: '3.6.0' });
  s1.reglagesZones[0].jour = 35;
  s1.reponses = { zone: () => ({ ok: false }) };
  s1.enLigne();
  await attendre(80);
  await bouton(a, 'sortie-corriger', 'terraX1X1X1');
  assert.ok(await jusqua(() => /refusé par le socle/.test(a.texte('#message')), 4000));
  assert.equal(a.A.procedure(), null);
  // Par le réseau, deux clics : un seul départ ; l'oubli du Wi-Fi traîne : la fiche dit ce qui se passe.
  const s2 = new SocleChoisi(broker, { id: 'terraX2X2X2', code: CODE, version: '3.6.0' });
  s2.reponses = { expedier: () => null };
  s2.enLigne();
  await attendre(80);
  a.A.choisir('terraX2X2X2');
  a.w.document.body.insertAdjacentHTML('beforeend', '<button id="deux-clics" data-action="preparer-reseau" data-id="terraX2X2X2">x</button>');
  const b = a.$('#deux-clics');
  b.click(); b.click(); b.remove();
  assert.ok(await jusqua(() => /Par le réseau : le socle oublie le Wi-Fi du banc/.test(a.texte('#fiche')), 3000));
  assert.ok(await jusqua(() => (rec(a, 'terraX2X2X2').echec || {}).etape === 5, 3000));
  assert.equal(s2.globaux, 1);                       // un seul contrôle de sortie : le second clic n'a rien lancé
  // Par la console : le port refuse, sans Error.
  const p = a.brancher(new ConsoleSocle({ id: 'terraX3X3X3' }));
  p.open = async () => { throw 'port verrouillé'; };
  await bouton(a, 'preparer', 'terraX3X3X3');
  assert.match(a.texte('#message'), /port verrouillé/);

  // Monté ailleurs : les mots de passe devraient revenir du coffre, qui est en panne ; c'est noté, et la préparation suit.
  const id = 'terraX4X4X4';
  const { a: pc, srv } = await posteConnecte({ stockage: { [CLE]: registre([fiche(id, { etape: 5, etat: 'pret' })]) } });
  srv.d.coffre[id] = { web, maj: 't' };
  await pc.A._synchro();
  assert.ok(await jusqua(() => pc.A._partage().coffre && pc.A._partage().coffre[id], 3000));
  srv.surcharges[`GET /api/atelier/socles/${id}/secrets`] = () => rep(500, { erreur: 'coffre verrouillé' });
  pc.brancher(new ConsoleSocle({ id }));
  await bouton(pc, 'preparer', id);
  assert.ok(await jusqua(() => (rec(pc, id).journal || []).some(l => /Coffre du serveur : coffre verrouillé/.test(l.texte)), 6000));

  // Reprise par l'USB d'un socle monté ailleurs : port qui refuse (sans Error), puis identité lente
  // (la fiche montre la procédure), mot de passe de la page locale déjà connu.
  const { a: r } = await atelier([fiche('terraX5X5X5', { code: undefined, web }), fiche('terraX6X6X6', { code: undefined })]);
  const cr = new ConsoleLente({ id: 'terraX5X5X5' });
  const pr = r.brancher(cr);
  const ouvrir = pr.open;
  pr.open = async () => { throw 'câble débranché'; };
  await bouton(r, 'reprendre-ici', 'terraX5X5X5');
  assert.match(r.texte('#message'), /câble débranché/);
  pr.open = ouvrir;
  r.A.choisir('terraX5X5X5');
  await bouton(r, 'reprendre-ici', 'terraX5X5X5');
  assert.ok(await jusqua(() => r.A.procedure() && r.A.procedure().etape === 'reprise', 1000));
  assert.ok(await jusqua(() => /Identité du socle/.test(r.texte('#fiche')), 1000));
  // Un autre socle sans son code, affiché pendant ce temps : sa fiche n'est pas celle de la procédure.
  r.A.choisir('terraX6X6X6');
  await attendre(60);
  assert.ok(!/Identité du socle/.test(r.texte('#fiche')));
  r.A.choisir('terraX5X5X5');
  assert.ok(await jusqua(() => rec(r, 'terraX5X5X5').code === CODE, 4000));
  assert.ok(!cr.recu.some(l => l.startsWith('motdepasse web')));
  // Reprise ratée (un autre socle sur le câble) : ses coches restent dans la fiche.
  r.brancher(new ConsoleSocle({ id: 'terraX7X7X7' }));
  await bouton(r, 'reprendre-ici', 'terraX6X6X6');
  assert.ok(await jusqua(() => /Ce socle est terraX7X7X7, pas terraX6X6X6/.test(r.texte('#message')), 4000));
  r.A.choisir('terraX6X6X6');
  assert.ok(await jusqua(() => /Ce socle est terraX7X7X7/.test(r.texte('#fiche')), 1000));
  // Pendant qu'une étape 1 attend ailleurs, la fiche d'un socle sans code reste la sienne.
  r.brancher(new ConsoleChoisie({ id: 'terraX8X8X8' }, ['test usine']));
  await bouton(r, 'console');
  assert.ok(await jusqua(() => r.A.procedure() && r.A.procedure().etape === 1, 4000));
  r.A.choisir('terraX6X6X6');
  assert.ok(await jusqua(() => /Reprendre sur ce poste/.test(r.texte('#fiche')), 1000));
});

test('ce que la fiche affiche dans les cas rares : version inconnue, étape hors liste, qualité du lot, barres (essai, absence), rodage (courbes, rapport incomplet, verdicts), expédition par le réseau, dossier, sélection', async () => {
  const t = Date.now();
  const rodage = (o = {}) => ({ debut: t - 7200000, fin: t - 3600000, incidents: [], verdict: null, ...o });
  const socles = [
    fiche('terraH1H1H1', { etape: 5, etat: 'pret', web: { utilisateur: 'admin', motDePasse: 'w' }, firmware: '' }),
    fiche('terraH2H2H2', { etape: 0 }),
    fiche('terraH3H3H3', { etape: 3, chauffe: undefined, sondes: [{ zone: 1, rom: 'A' }, { zone: 2, rom: 'B' }] }),
    fiche('terraH4H4H4', { etape: 2 }),
    fiche('terraH5H5H5', { etape: 2, liaison: 'serveur' }),
    fiche('terraH6H6H6', { etape: 5, etat: 'pret', chauffe: [{ zone: 2, ok: true, pente: 0.4, texte: 'ok' }], rodage: rodage({ verdict: { ok: true, texte: 'ok', t }, rapport: { couverture: 90 } }) }),
    fiche('terraH7H7H7', { etape: 4, rodage: null }),
    fiche('terraH8H8H8', { etape: 4, etat: 'cote', rodage: rodage({ incidents: [{ t, texte: 'coupure de courant', grave: false }] }) }),
    fiche('terraH9H9H9', { etape: 4, rodage: rodage({ verdict: { ok: true, texte: 'Rodage sans incident.', t } }) }),
    fiche('terraHAHAHA', { etape: 4, liaison: 'aucune', rodage: rodage({ verdict: { ok: false, texte: 'Rodage raté : 3 redémarrages.', t } }) }),
    fiche('terraHBHBHB', { etape: 5, etat: 'pret', web: { utilisateur: 'admin', motDePasse: 'w' }, expedition: { verifie: t, parReseau: true, wifiOublie: true, brokerOublie: false, ecran: true } }),
    fiche('terraHCHCHC', { journal: undefined }),
    fiche('terraHGHGHG', { journal: [{ t: t - 1000, texte: 'Étape 1 terminée' }] }),
    fiche('terraHDHDHD', { etape: 4, rodage: rodage({ verdict: { ok: true, texte: 'ok', t }, rapport: { couverture: 80, redemarrages: 0, horsLigne: 0, coupures: 0 } }) }),
    fiche('terraHEHEHE', { etape: 4, rodage: rodage({ verdict: { ok: true, texte: 'ok', t },
      rapport: { couverture: 99, redemarrages: 0, horsLigne: 0, coupures: 0, seuils: { tolerance: 1, dansTolerance: 90, depassement: 1.5, miseEnTemperatureMin: 60, couverture: 90 },
        zones: [{ points: 50, miseEnTemperatureMin: 12, dansTolerance: 96, depassementMax: 0.4, sousConsigneMax: 0.6, ecartMoyen: 0.2, min: 24, moyenne: 31.8, max: 32.4, chauffeMoyenne: 40 }] } }) })
  ];
  const { a, broker } = await atelier(socles);
  const voir = async (id, motif) => { a.A.choisir(id); assert.ok(await jusqua(() => motif.test(a.texte('#fiche')), 1000), `${id} : ${a.texte('#fiche').slice(0, 300)}`); };
  // Prêt, en ligne, firmware inconnu (ni santé, ni fiche) : pas d'expédition par le réseau.
  new SocleBanc(broker, { id: 'terraH1H1H1', code: CODE }).enLigne();
  await attendre(60);
  await voir('terraH1H1H1', /Vérifier et préparer/);
  assert.ok(!a.$('#fiche [data-action="preparer-reseau"]'));
  // Une étape hors liste : la liste n'écrit rien pour elle.
  assert.ok(a.$('[data-id="terraH2H2H2"]'));
  // La qualité du lot : rodage sans zones au rapport, chauffe connue pour la zone 2 seulement.
  assert.match(a.texte('#qualite-lot'), /chauffe médiane — · 0\.40 °C\/min/);
  // Essai en cours : zone sans mesure ; zone qui refroidit ; essai sans hausse attendue (la barre reste vide).
  const v3 = a.A.vif('terraH3H3H3');
  Object.assign(v3, { enLigne: true, zones: [], tache: { type: 'essai', zone: 1, debut: t - 5000, fin: t + 60000, depart: null, hausse: 0.5 } });
  await voir('terraH3H3H3', /Essai 1 sur 2/);
  assert.ok(!/zone à/.test(a.texte('#fiche')));
  Object.assign(v3, { zones: [{ temp: 23.5, consigne: 30 }, { temp: 22, consigne: 28 }], tache: { type: 'essai', zone: 1, debut: t - 5000, fin: t + 60000, depart: 24, hausse: 0.5 } });
  await voir('terraH3H3H3', /−0\.5 °C sur \+0\.5 °C/);
  v3.tache = { type: 'essai', zone: 1, debut: t - 5000, fin: t + 60000, depart: 24 };
  a.A.choisir('terraH3H3H3');
  await attendre(80);
  v3.tache = null;
  // Absent du banc : refusé par le serveur ; absent depuis longtemps (broker, puis serveur).
  Object.assign(a.A.vif('terraH4H4H4'), { refuse: true });
  await voir('terraH4H4H4', /rattaché à un compte client, ou sa fiche n'est pas arrivée/);
  Object.assign(a.A.vif('terraH4H4H4'), { refuse: false, absentDepuis: t - 200000 });
  await voir('terraH4H4H4', /Toujours absent .* Broker joignable \?/);
  Object.assign(a.A.vif('terraH5H5H5'), { absentDepuis: t - 200000 });
  await voir('terraH5H5H5', /Toujours absent .* Serveur joignable \?/);
  // Rodage : étape 4 sans rodage ; de côté pendant le rodage (pas de retour aux essais) ; réussi ; raté sans liaison.
  a.A.choisir('terraH7H7H7');
  await attendre(60);
  await voir('terraH8H8H8', /coupure de courant/);
  assert.ok(!a.$('#fiche [data-action="refaire-essais"]'));
  await voir('terraH9H9H9', /Rodage sans incident\./);
  await voir('terraHAHAHA', /Rodage raté : 3 redémarrages\./);
  assert.ok(a.$('#fiche [data-action="recommencer"]') && !a.$('#fiche [data-action="refaire-essais"]'));
  // Les courbes gardées par le serveur : valeurs absentes (rien), écart étroit, écart large, sans rapport.
  const rs = a.A._rodagesServeur();
  const pts = (...v) => v.map((x, i) => [Math.floor(t / 1000) - 3600 + i * 600, x, x === null ? null : x + 100, x === null ? null : x - 50, x === null ? null : x + 50]);
  const courbe = (points) => ({ points, pas: 60, debut: Math.floor(t / 1000) - 3600, fin: Math.floor(t / 1000), charge: t, enCours: false, rapport: null });
  rs.set('terraHAHAHA', courbe(pts(null, null)));
  a.A.choisir('terraHAHAHA');
  await attendre(80);
  assert.ok(!a.$('#fiche .courbe-rodage'));
  rs.set('terraH9H9H9', courbe(pts(2600, 2650, 2700)));
  await voir('terraH9H9H9', /Rapport de rodage/);
  assert.ok(a.$('#fiche .courbe-rodage') && !a.$('#fiche .table-rapport'));
  rs.set('terraH9H9H9', courbe(pts(2000, 3000, 4000)));
  a.A.choisir('terraHAHAHA');
  await attendre(80);
  await voir('terraH9H9H9', /Rapport de rodage/);
  assert.ok([...a.w.document.querySelectorAll('#fiche .courbe-rodage text.axe')].some(x => x.textContent === '25°'));
  // Rapport sans zones ni seuils ; zone sans alertes notées.
  await voir('terraHDHDHD', /Mesures sur 80,0 % du rodage/);
  await voir('terraHEHEHE', /96,0 % du temps/);
  assert.ok([...a.w.document.querySelectorAll('#fiche .table-rapport td')].some(x => x.textContent === 'aucune'));
  // Prêt par le réseau, broker gardé : l'aperçu le dit sans broker.
  await voir('terraHBHBHB', /Préparé par le réseau : Wi-Fi du banc oublié\. Son écran affiche/);
  // Dossier de ce poste seul, avec ou sans journal ; un téléchargement qui lâche sans Error.
  await bouton(a, 'dossier', 'terraHCHCHC');
  const dossier = JSON.parse(await a.lireBlob(a.etat.telechargements.at(-1)));
  assert.deepEqual(dossier.dossier, []);
  await bouton(a, 'dossier', 'terraHGHGHG');
  assert.equal(JSON.parse(await a.lireBlob(a.etat.telechargements.at(-1))).dossier[0].texte, 'Étape 1 terminée');
  const creer = a.w.URL.createObjectURL;
  a.w.URL.createObjectURL = () => { throw 'quota du navigateur dépassé'; };
  await bouton(a, 'dossier', 'terraH9H9H9');
  assert.ok(await jusqua(() => /quota du navigateur dépassé/.test(a.texte('#message')), 1000));
  a.w.URL.createObjectURL = creer;
  // Un champ dont la sélection ne se rend pas après le rendu : sans erreur.
  const { a: s } = await atelier([fiche('terraHFHFHF', { code: undefined })]);
  s.A.choisir('terraHFHFHF');
  assert.ok(await jusqua(() => s.$('#code-terraHFHFHF'), 1000));
  const champ = s.$('#code-terraHFHFHF');
  champ.focus();
  champ.value = 'K7M2QX';
  champ.setSelectionRange(2, 4);
  s.w.HTMLInputElement.prototype.setSelectionRange = () => { throw new s.w.DOMException('sélection impossible', 'InvalidStateError'); };
  s.A.choisir('terraHFHFHF');
  await attendre(80);
  assert.equal(s.$('#code-terraHFHFHF').value, 'K7M2QX');
});

test('ce que montre un poste connecté : coffre vide, coffre effacé à l\'expédition, un socle rattaché à un client, rodage du serveur (chargement en cours, verdict sans heure, session partie) ; socle de côté en ligne ; minuterie page cachée', async () => {
  const t = Date.now();
  const ids = ['terraK1K1K1', 'terraK2K2K2', 'terraK3K3K3', 'terraK4K4K4', 'terraK5K5K5'];
  const rodage = (o = {}) => ({ debut: t - 7200000, fin: t + 3600000, incidents: [], verdict: null, ...o });
  const { a, srv, broker } = await posteConnecte({ stockage: { [CLE]: registre([
    fiche(ids[0]), fiche(ids[1], { etat: 'expedie', etape: 5 }),
    fiche(ids[2], { etape: 4, rodage: rodage() }), fiche(ids[3], { etape: 5, etat: 'pret', rodage: rodage({ fin: t - 60000, verdict: { ok: true, texte: 'ok' } }) }),
    fiche(ids[4], { etape: 4, rodage: rodage() })]) } });
  srv.d.coffre[ids[0]] = { maj: 't' };
  await a.A._synchro();
  assert.ok(await jusqua(() => a.A._partage().coffre && a.A._partage().coffre[ids[0]], 3000));
  a.A.choisir(ids[0]);
  assert.ok(await jusqua(() => /Coffre du serveur : rien/.test(a.texte('#fiche')), 1000));
  a.A.choisir(ids[1]);
  assert.ok(await jusqua(() => /Coffre du serveur : effacé à l'expédition\./.test(a.texte('#fiche')), 1000));
  // Un socle en ligne rattaché à un client : au singulier.
  srv.options.clients = 1;
  await a.cliquer('[data-action="detecter"]');
  assert.ok(await jusqua(() => /1 socle en ligne est rattaché à un compte client/.test(a.texte('#detectes-note')), 2000));
  // Rodage relu sur le serveur : un second rendu pendant le chargement ne le relance pas.
  let liberer = null, appels = 0;
  srv.surcharges[`GET /api/atelier/socles/${ids[2]}/rodage`] = () => { appels++; return new Promise(r => { liberer = () => r(rep(200, { id: ids[2], rapport: null })); }); };
  a.A.choisir(ids[2]);
  assert.ok(await jusqua(() => liberer, 1000));
  a.A.choisir(ids[2]);
  await attendre(80);
  assert.equal(appels, 1);
  liberer();
  // Verdict sans heure : la courbe va jusqu'à la fin prévue.
  a.A.choisir(ids[3]);
  assert.ok(await jusqua(() => srv.requetes.some(x => x.chemin === `/api/atelier/socles/${ids[3]}/historique`), 1000));
  // Session oubliée (refusée en revérification), registre encore ouvert : rien n'est relu.
  srv.surcharges['GET /api/moi'] = () => rep(401, { erreur: 'session expirée' });
  const client = [...broker.clients].find(c => c.emit);
  client.emit('error', new Error('Connection refused: Not authorized'));
  assert.ok(await jusqua(() => !a.A._session(), 1000));
  assert.equal(a.A._partage().actif, true);
  a.A.choisir(ids[4]);
  await attendre(80);
  assert.ok(!srv.requetes.some(x => x.chemin === `/api/atelier/socles/${ids[4]}/rodage`));

  // Un socle de côté, sans raison notée, en ligne hors du banc.
  const { a: b, broker: bb } = await atelier([fiche('terraK6K6K6', { etat: 'cote' })]);
  new SocleBanc(bb, { id: 'terraK6K6K6', code: CODE }).enLigne();
  assert.ok(await jusqua(() => /de côté/.test(b.texte('#detectes')), 2000));
  assert.ok(b.A._detection());
  // La minuterie du registre, page cachée.
  let tic = null;
  const { a: c } = await atelier([], { liaison: 'aucune' }, { avant: w => {
    const si = w.setInterval.bind(w);
    w.setInterval = (f, ms, ...x) => { if (String(f).includes('partage.vu')) tic = f; return si(f, ms, ...x); };
  } });
  assert.ok(tic);
  Object.defineProperty(c.w.document, 'hidden', { configurable: true, get: () => true });
  tic();
});

test('registre partagé : premier contact sans lots, fiche sans révision adoptée puis redite', async () => {
  const { a, srv } = await posteConnecte({ surcharges: { 'GET /api/atelier/registre': () => rep(200, { rev: 1 }) } });
  assert.equal(a.A._partage().actif, true);
  srv.surcharges['GET /api/atelier/registre'] = () => rep(200, { rev: 2, socles: [fiche('terraR0R0R0')] });
  await a.A._synchro();
  assert.ok(rec(a, 'terraR0R0R0'));
  const avant = JSON.stringify(rec(a, 'terraR0R0R0'));
  await a.A._synchro();
  assert.equal(JSON.stringify(rec(a, 'terraR0R0R0')), avant);
});

test('identification : inventaire illisible au départ, double clic, fiche sans sondes ; refus (raison, message, rien) ; résultat d\'une autre zone', async () => {
  const { a, broker } = await atelier([fiche('terraI1I1I1', { sondes: undefined }), fiche('terraI2I2I2'), fiche('terraI3I3I3')]);
  a.A._delais({ sondage: 20 });
  // L'inventaire n'a pas pu être lu au retour en ligne : l'identification part sans températures de départ et les prend en route.
  const s1 = new SocleChoisi(broker, { id: 'terraI1I1I1', code: CODE, dureeIdent: 200 });
  s1.reponses = { sondes: () => ({ ok: false, erreur: 'bus occupé' }) };
  s1.enLigne();
  await attendre(150);
  assert.equal(a.A.vif('terraI1I1I1').inventaire, null);
  s1.reponses = {};
  a.A.choisir('terraI1I1I1');
  assert.ok(await jusqua(() => a.$('#fiche [data-action="identifier"][data-zone="1"][data-id="terraI1I1I1"]'), 2000));
  const b = a.$('#fiche [data-action="identifier"][data-zone="1"][data-id="terraI1I1I1"]');
  b.click(); b.click();
  assert.equal(a.A.vif('terraI1I1I1').tache.depart, null);
  assert.ok(await jusqua(() => a.A.vif('terraI1I1I1').tache && a.A.vif('terraI1I1I1').tache.depart, 3000));
  assert.ok(await jusqua(() => (rec(a, 'terraI1I1I1').sondes || []).length >= 1, 5000));
  // Refus : sa raison, son message, ou « refusé ».
  const s2 = new SocleChoisi(broker, { id: 'terraI2I2I2', code: CODE });
  s2.enLigne();
  await attendre(80);
  for (const [r, attendu] of [[{ ok: false, erreur: 'zone occupée' }, 'zone occupée'], [{ ok: false, message: 'serre plus fort' }, 'serre plus fort'], [{ ok: false }, 'refusé']]) {
    s2.reponses = { identifier: () => r };
    await bouton(a, 'identifier', 'terraI2I2I2', 'data-zone="1"');
    assert.ok(await jusqua(() => (rec(a, 'terraI2I2I2').echec || {}).texte === attendu, 2000), JSON.stringify(rec(a, 'terraI2I2I2').echec));
  }
  // Le résultat est celui d'une autre zone : interrompue, le résultat entre parenthèses.
  const s3 = new SocleChoisi(broker, { id: 'terraI3I3I3', code: CODE });
  s3.enLigne();
  await attendre(80);
  s3.reponses = { sondes: () => ({ sondes: { sondes: [], resultat: 'Zone 2 : sonde 28FF0000000000B2 identifiee (+1.2 C)' } }) };
  await bouton(a, 'identifier', 'terraI3I3I3', 'data-zone="1"');
  assert.ok(await jusqua(() => (rec(a, 'terraI3I3I3').echec || {}).texte, 4000));
  assert.equal(rec(a, 'terraI3I3I3').echec.texte, 'Zone 1 : identification interrompue (Zone 2 : sonde 28FF0000000000B2 identifiee (+1.2 C)).');
});

test('reprise en ligne : sondes en partie liées (retour aux sondes), santé qui change de version, commandes en clair d\'un socle sans protocole noté', async () => {
  const lies = [{ zone: 1, rom: '28FF0000000000A1', t: 1 }, { zone: 2, rom: '28FF0000000000B2', t: 1 }];
  const { a, broker } = await atelier([fiche('terraP1P1P1', { etape: 3, sondes: undefined, reprise: { t: 1, de: 'inconnu' }, firmware: '3.5.0' }),
    fiche('terraP2P2P2', { etape: 3, proto: undefined, sondes: lies })]);
  const s = new SocleChoisi(broker, { id: 'terraP1P1P1', code: CODE });
  s.reponses = { sondes: () => ({ sondes: { sondes: [{ rom: '28FF0000000000A1', temp: 24, zone: 0 }, { temp: 23, zone: 1 }], liaisons: [], resultat: '' } }) };
  s.enLigne();
  broker.publier('terrarium/terraP1P1P1/sante', JSON.stringify({ proto: 4, version: '3.6.0', uptime: 60 }), true);
  assert.ok(await jusqua(() => rec(a, 'terraP1P1P1').etape === 2, 3000));
  assert.ok(await jusqua(() => rec(a, 'terraP1P1P1').firmware === '3.6.0', 2000));
  assert.ok(rec(a, 'terraP1P1P1').journal.some(l => /toutes les zones n'ont pas la leur/.test(l.texte)));
  // Sans protocole noté, les commandes partent avec le code en clair (le socle les accepte) : tout est coupé.
  const s2 = new SocleBanc(broker, { id: 'terraP2P2P2', code: CODE });
  s2.enLigne();
  await attendre(80);
  await bouton(a, 'tout-couper', 'terraP2P2P2');
  assert.ok(await jusqua(() => /tout est coupé/.test(a.texte('#message')), 3000));
  assert.equal(s2.refus, 0);
});

test('socles en ligne listés par le serveur : première liste en échec, un socle sans zones, panne, un autre écarté', async () => {
  const { a, srv } = await posteConnecte({ surcharges: { 'GET /api/atelier/en-ligne': () => rep(500, { erreur: 'base occupée' }) } });
  await a.cliquer('[data-action="detecter"]');
  assert.ok(await jusqua(() => a.texte('#message') === 'Socles en ligne : base occupée.', 2000), a.texte('#message'));
  srv.surcharges['GET /api/atelier/en-ligne'] = () => rep(200, { socles: [{ id: 'terraL1L1L1' }] });
  await a.cliquer('[data-action="detecter"]');
  assert.ok(await jusqua(() => /^1 socle en ligne à reprendre/.test(a.texte('#message')), 2000));
  srv.surcharges['GET /api/atelier/en-ligne'] = () => new TypeError('Failed to fetch');
  await a.cliquer('[data-action="detecter"]');
  assert.ok(await jusqua(() => /Serveur injoignable .*\(dernière liste gardée\)/.test(a.texte('#message')), 2000));
  await bouton(a, 'ignorer', 'terraL1L1L1');
  srv.surcharges['GET /api/atelier/en-ligne'] = () => rep(200, { socles: [{ id: 'terraL1L1L1', zones: [] }] });
  await a.cliquer('[data-action="detecter"]');
  assert.ok(await jusqua(() => /\(1 autre, expédié ou écarté\)/.test(a.texte('#message')), 2000));
});

test('étape 1 : console débranchée juste après l\'identité, autre socle sur le câble, port qui refuse sans Error, liaison serveur en clair puis non confirmée', async () => {
  const { a } = await atelier([], REGLAGES);
  const c = new ConsoleSocle({ id: 'terraE1E1E1' });
  const p = a.brancher(c);
  const ligne = c.ligne.bind(c);
  c.ligne = l => { ligne(l); if (l === 'version') setTimeout(() => p.debrancher(), 8); };
  await a.cliquer('[data-action="nouveau"]');
  assert.ok(await jusqua(() => (rec(a, 'terraE1E1E1') || {}).echec, 6000));
  assert.match(rec(a, 'terraE1E1E1').echec.texte, /^Console fermée/);
  // L'étape 1 d'un socle, et c'est un autre qui est sur le câble.
  const { a: d } = await atelier([fiche('terraE2E2E2', { etape: 1, liaison: 'aucune', echec: { etape: 1, texte: 'auto-test', t: 1 } })], { liaison: 'aucune' });
  d.brancher(new ConsoleSocle({ id: 'terraE3E3E3' }));
  await bouton(d, 'console', 'terraE2E2E2');
  assert.ok(await jusqua(() => /Ce socle est terraE3E3E3, pas terraE2E2E2\./.test(d.texte('#message')), 4000));
  // Le port refuse, sans Error.
  const { a: b } = await atelier([], { liaison: 'aucune' });
  b.brancher(new ConsoleSocle()).open = async () => { throw 'port réservé'; };
  await b.cliquer('[data-action="nouveau"]');
  assert.ok(await jusqua(() => b.texte('#message') === 'port réservé', 2000));
  // Liaison au serveur sur 1883 : sans « tls » ; puis un socle qui ne confirme pas « mqtt ».
  const { a: s } = await posteConnecte();
  await regler(s, { liaison: 'serveur', ssid: 'AtelierBanc', wifiMdp: 'motdepasse8', sPort: '1883' });
  const c1 = new ConsoleSocle({ id: 'terraS1S1S1' });
  s.brancher(c1);
  await s.cliquer('[data-action="nouveau"]');
  assert.ok(await jusqua(() => (rec(s, 'terraS1S1S1') || {}).etape === 2, 8000));
  assert.deepEqual([c1.etat.mqtt.port, c1.etat.mqtt.tls], [1883, false]);
  assert.ok(await jusqua(() => !s.A.procedure() && /Fermée/.test(s.texte('#etat-console')), 4000));
  const c2 = new ConsoleChoisie({ id: 'terraS2S2S2' }, ['mqtt ']);
  const p2 = s.brancher(c2);
  await s.cliquer('[data-action="nouveau"]');
  assert.ok(await jusqua(() => c2.recu.some(l => l.startsWith('mqtt ')), 8000));
  p2.debrancher();
  assert.ok(await jusqua(() => /n'a pas confirmé la commande mqtt/.test(((rec(s, 'terraS2S2S2') || {}).echec || {}).texte || ''), 4000));
});

test('contrôles (un seul manquant, socle jamais affiché), code tapé (vide, firmware sans protocole, vérification en cours, deux fois), suivi rapproché (coupé par la page, refus, sans échéance, socle hors ligne)', async () => {
  const { a, broker } = await atelier([fiche('terraK1K1K1', { controles: null }), fiche('terraK2K2K2', { code: undefined, proto: undefined }), fiche('terraK3K3K3', { code: undefined }),
    fiche('terraV1V1V1', { etape: 4, rodage: { debut: 1, fin: 2, incidents: [], verdict: { ok: true, texte: 'ok', t: 3 }, suivi: true } }), fiche('terraV2V2V2', { etape: 5, etat: 'pret' })]);
  // Tous les contrôles sauf un : le dernier est nommé seul.
  a.A.choisir('terraK1K1K1');
  assert.ok(await jusqua(() => a.$$('#fiche [data-controle]').length === 7, 2000));
  for (const c of a.$$('#fiche [data-controle]').slice(0, -1)) { c.checked = true; c.dispatchEvent(new a.w.Event('change', { bubbles: true })); }
  await a.cliquer('#fiche [data-action="controles-valider"]');
  assert.match(a.texte('#message'), /il reste « [^»]+ »\.$/);
  // Une fiche jamais affichée : aucun contrôle coché.
  await bouton(a, 'controles-valider', 'terraK2K2K2');
  assert.match(a.texte('#message'), /et 6 autre\(s\)\.$/);
  // Le code : vide ; puis firmware sans protocole connu (ni santé, ni fiche).
  new SocleBanc(broker, { id: 'terraK2K2K2', code: CODE }).enLigne();
  broker.publier('terrarium/terraK2K2K2/sante', JSON.stringify({ uptime: 9 }), true);
  await attendre(80);
  a.A.choisir('terraK2K2K2');
  assert.ok(await jusqua(() => a.$('#fiche form[data-form="code"][data-id="terraK2K2K2"]'), 1000));
  a.$('#fiche form[data-form="code"]').elements.code.value = '';
  await a.soumettre(a.$('#fiche form[data-form="code"]'));
  assert.ok(await jusqua(() => /24 caractères \(0 ici\)/.test(a.texte('#fiche')), 1000));
  a.$('#fiche form[data-form="code"]').elements.code.value = CODE;
  await a.soumettre(a.$('#fiche form[data-form="code"]'));
  assert.ok(await jusqua(() => /Firmware d'avant les commandes signées/.test(a.texte('#fiche')), 1000));
  // Le socle tarde à répondre : la vérification se voit ; un second envoi ne relance rien.
  const k3 = new SocleChoisi(broker, { id: 'terraK3K3K3', code: CODE });
  k3.reponses = { globaux: () => null };
  k3.enLigne();
  await attendre(80);
  a.A._delais({ reponse: 800 });
  a.A.choisir('terraK3K3K3');
  assert.ok(await jusqua(() => a.$('#fiche form[data-form="code"][data-id="terraK3K3K3"]'), 1000));
  const g = a.$('#fiche form[data-form="code"][data-id="terraK3K3K3"]');
  g.elements.code.value = CODE;
  g.dispatchEvent(new a.w.Event('submit', { bubbles: true, cancelable: true }));
  g.dispatchEvent(new a.w.Event('submit', { bubbles: true, cancelable: true }));
  assert.ok(await jusqua(() => /Vérification…/.test(a.texte('#fiche')), 1000));
  assert.ok(await jusqua(() => !a.A.vif('terraK3K3K3').tache, 3000));
  assert.ok(await jusqua(() => /ne répond pas/.test(a.A.vif('terraK3K3K3').erreurCode || ''), 1000));
  // Le suivi rapproché : verdict posé, le socle l'annonce encore : la page le coupe.
  a.A._delais({ reponse: 1500 });
  const v1 = new SocleChoisi(broker, { id: 'terraV1V1V1', code: CODE, version: '3.6.0', connaitSuivi: true });
  v1.enLigne();
  broker.publier('terrarium/terraV1V1V1/sante', JSON.stringify({ proto: 4, uptime: 9, version: '3.6.0', suivi: { periode: 5, jours: 45 } }), true);
  await attendre(80);
  await a.A._surveiller();
  assert.ok(await jusqua(() => v1.suiviRegle >= 1, 3000));
  assert.equal(v1.suivi.periode, 0);
  // Refus (sa raison, ou aucune), puis accepté sans échéance.
  const v2 = new SocleChoisi(broker, { id: 'terraV2V2V2', code: CODE, version: '3.6.0', connaitSuivi: true });
  v2.enLigne();
  await attendre(80);
  for (const [r, motif] of [[() => ({ ok: false, erreur: 'periode refusée' }), /Le socle refuse : periode refusée\./], [() => ({ ok: false }), /Le socle refuse : raison inconnue\./]]) {
    v2.reponses = { suivi: r };
    await bouton(a, 'suivi-activer', 'terraV2V2V2');
    assert.ok(await jusqua(() => motif.test(a.texte('#message')), 3000));
  }
  v2.reponses = { suivi: () => ({ suivi: { periode: 5, jours: 45 } }) };
  await bouton(a, 'suivi-activer', 'terraV2V2V2');
  assert.ok(await jusqua(() => rec(a, 'terraV2V2V2').suivi && rec(a, 'terraV2V2V2').suivi.jusqua === 0, 3000));
  // Le suivi noté, socle hors ligne (et d'avant la 3.6 à sa santé) : la fiche le dit, sans bouton.
  broker.publier('terrarium/terraV2V2V2/statut', 'hors ligne', true);
  broker.publier('terrarium/terraV2V2V2/sante', JSON.stringify({ proto: 4, uptime: 9, version: '3.5.0' }), true);
  await attendre(60);
  a.A.choisir('terraV2V2V2');
  assert.ok(await jusqua(() => /pendant 45 jours/.test(a.texte('#fiche')), 2000));
  assert.ok(!a.$('#fiche [data-action="suivi-couper"]'));
});

test('carte branchée : automatisme coupé, console déjà ouverte, carte muette, port qui refuse sans Error, socle resté à l\'étape 1 ; étiquette d\'un exemplaire, rouleau par défaut', async () => {
  const { a } = await atelier([], { liaison: 'aucune', auto: false });
  a.brancher(new ConsoleSocle({ id: 'terraM1M1M1' }), { autorise: true });
  await attendre(100);
  assert.ok(!rec(a, 'terraM1M1M1'));
  assert.equal(a.A.procedure(), null);
  // Console déjà ouverte : rien.
  const socles = [fiche('terraM2M2M2', { etape: 1, liaison: 'aucune' })];
  const { a: b } = await atelier(socles, { liaison: 'aucune' });
  b.brancher(new ConsoleSocle({ id: 'terraM9M9M9' }));
  await b.cliquer('[data-action="console-libre"]');
  assert.ok(await jusqua(() => /Ouverte/.test(b.texte('#etat-console')), 2000));
  await b.A._branchement(b.etat.port);
  assert.equal(b.A.procedure(), null);
  await b.cliquer('[data-action="console-libre"]');
  assert.ok(await jusqua(() => /Fermée/.test(b.texte('#etat-console')), 2000));
  // Carte muette (vierge), sans firmware publié : l'étape 1 le dit.
  b.A._delais({ branchement: 10, essaisIdentite: 1, identite: 150 });
  b.brancher(new ConsoleSocle({ vierge: true }), { autorise: true });
  assert.ok(await jusqua(() => /aucun firmware publié/.test(b.texte('#message')), 6000));
  // Le port refuse, sans Error, à l'arrivée de la carte.
  const { a: c } = await atelier([], { liaison: 'aucune' });
  const pc = c.brancher(new ConsoleSocle({ id: 'terraMAMAMA' }));
  pc.open = async () => { throw 'port réservé par un autre onglet'; };
  await c.A._branchement(pc);
  assert.equal(c.texte('#message'), 'port réservé par un autre onglet');
  // Un socle connu resté à l'étape 1 : choisi, et son étape 1 repart.
  const { a: d } = await atelier(socles, { liaison: 'aucune' });
  d.A._delais({ branchement: 10 });
  d.brancher(new ConsoleSocle({ id: 'terraM2M2M2' }), { autorise: true });
  assert.ok(await jusqua(() => rec(d, 'terraM2M2M2').etape === 2, 8000));
  // L'étiquette : un exemplaire, rouleau de largeur non réglée.
  const pret = fiche('terraM4M4M4', { etape: 5, etat: 'pret', web: { utilisateur: 'admin', motDePasse: 'x' }, expedition: { verifie: 1, wifiOublie: true } });
  const { a: e } = await atelier([pret], { liaison: 'aucune', etiquette: { exemplaires: 1, largeurMm: 0 } });
  e.A.choisir('terraM4M4M4');
  assert.ok(await jusqua(() => /Un exemplaire, sur un rouleau de 62 mm/.test(e.texte('#fiche')), 1000));
  assert.match(e.texte('#fiche'), /mot de passe sur l'écran du socle/);
});
