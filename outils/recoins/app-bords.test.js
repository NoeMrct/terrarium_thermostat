'use strict';
/* Les bords qui restaient : réponses du serveur périmées (broker oublié
   pendant la question : rien ne ressuscite), serveur sans broker ou à
   l'adresse illisible, notifications du serveur sans session ; sujets et
   réponses malformés, socle sans nom qui revient ; commande refusée en
   lecture seule, confirmation fermée par Échap ; stockage qui refuse (vue
   compacte, reprise d'installation, configuration chiffrée), thème sombre
   choisi, bouton « Installer l'application », langue remise ; historique
   local (mesures absentes, zone en défaut, tout effacer deux fois, base
   impossible à supprimer) ; les boutons, formulaires et champs encore jamais
   touchés pour de vrai ; la courbe d'installation (zone en défaut, 400 points).
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, serveurFactice, zone, CONFIG_BROKER, CONFIG_COMPTE } = require('./harnais');

const ID = 'terraABC123';
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const CONFIG = { broker: CONFIG_BROKER, socles: [{ id: ID, jeton: CODE, nom: 'Pythons' }] };

async function appli(o = {}) {
  const stockage = { ...(o.config === null ? {} : { 'terrarium.config.v1': o.config || CONFIG }), ...(o.stockage || {}) };
  const h = creerApp({ adresse: o.adresse, stockage, idb: o.idb,
    avant: (w, x) => { if (o.serveur) serveurFactice(x, o.serveur); if (o.avant) o.avant(w, x); } });
  await h.avancer(10);
  return h;
}
const vue = h => h.doc.body.dataset.vue;
const config = h => JSON.parse(h.w.localStorage.getItem('terrarium.config.v1'));
// Une réponse du serveur qui se fait attendre : h.lacher() la libère.
const retenue = (h, corps) => () => new Promise(r => { h.lacher = () => r(corps); });
async function oublierBroker(h) {
  const p = h.App.oublierBroker();
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="oui"]');
  await p;
}
// Un service worker minimal, avec PushManager.
const agent = w => {
  const sw = new w.EventTarget(); sw.controller = null; sw.register = async () => new w.EventTarget();
  sw.ready = Promise.resolve({ pushManager: { subscribe: async () => ({ endpoint: 'https://push.exemple/1' }) } });
  Object.defineProperty(w.navigator, 'serviceWorker', { value: sw, configurable: true });
  w.PushManager = function () {};
};

test('réponses périmées : le broker oublié pendant la détection, la session d\'un compte, la session d\'un broker ; serveur injoignable', async () => {
  // La détection : /api/infos répond après l'oubli.
  const d2 = await appli({ adresse: 'https://app.exemple.fr/', config: CONFIG_COMPTE, avant: (w, x) => {
    serveurFactice(x, { routes: { 'GET /api/infos': retenue(x, { statut: 200, corps: { serveur: 'terrariums', version: '2.0.0', push: true, comptes: { email: true } } }) } });
  } });
  await oublierBroker(d2);
  d2.lacher();
  await d2.avancer(20);
  assert.equal(config(d2).serveur, null);
  assert.ok(!d2.requetes.some(r => r.chemin === '/api/moi'));
  // La session d'un compte : /api/moi répond après l'oubli.
  const c = await appli({ adresse: 'https://app.exemple.fr/', config: CONFIG_COMPTE, avant: (w, x) => {
    serveurFactice(x, { routes: { 'GET /api/moi': retenue(x, { corps: { login: 'noe@exemple.fr', socles: [ID] } }) } });
  } });
  await oublierBroker(c);
  c.lacher();
  await c.avancer(20);
  assert.equal(config(c).serveur, null);
  assert.equal(config(c).broker, null);
  // La session d'un broker à identifiants : /api/session répond après l'oubli.
  const brokerSrv = { url: 'wss://srv.exemple.fr/mqtt', user: 'noe', pass: 'secret', prefixe: 'terrarium' };
  const s = await appli({ adresse: 'https://app.exemple.fr/', config: { ...CONFIG, broker: brokerSrv, serveur: { jeton: null } }, avant: (w, x) => {
    serveurFactice(x, { routes: { 'POST /api/session': retenue(x, { corps: { jeton: 'JS', login: 'noe', socles: [ID] } }) } });
  } });
  await oublierBroker(s);
  s.lacher();
  await s.avancer(20);
  assert.equal(config(s).serveur, null);
  // Le serveur injoignable pendant l'oubli : rien ne bouge non plus ; puis injoignable tout court.
  const p = await appli({ adresse: 'https://app.exemple.fr/', config: CONFIG_COMPTE, avant: (w, x) => {
    serveurFactice(x, { routes: { 'GET /api/infos': retenue(x, new Error('Failed to fetch')) } });
  } });
  await oublierBroker(p);
  p.lacher();
  await p.avancer(20);
  assert.equal(config(p).serveur, null);
  const k = await appli({ adresse: 'https://app.exemple.fr/', config: CONFIG_COMPTE, serveur: { routes: { 'GET /api/infos': () => new Error('Failed to fetch') } } });
  await k.avancer(20);
  assert.ok(!k.requetes.some(r => r.chemin === '/api/moi'));
});

test('serveur : une session connue sans broker, une adresse de broker illisible, les notifications du serveur sans session', async () => {
  // Une session restée sans broker : le support n'a personne à interroger.
  const sans = await appli({ config: { socles: [], serveur: { jeton: 'J' } } });
  await sans.App.verifierSupport();
  assert.ok(!sans.requetes.some(r => r.chemin === '/api/support/acces'));
  // Un broker à l'adresse illisible, avec un serveur connu : pas de détection possible.
  const illisible = await appli({ config: { ...CONFIG, broker: { ...CONFIG_BROKER, url: 'wss://' }, serveur: { jeton: 'J' } } });
  await illisible.avancer(20);
  assert.ok(!illisible.requetes.some(r => r.chemin === '/api/infos'));
  // Un compte dont l'adresse est illisible : le formulaire reste vide.
  const compte = await appli({ config: { ...CONFIG_COMPTE, broker: { ...CONFIG_COMPTE.broker, url: 'wss://' } } });
  assert.equal(compte.$('#b-url').value, '');
  // Les notifications du serveur, sans session (identifiants absents) : « aucun serveur ».
  const push = await appli({ adresse: 'https://app.exemple.fr/', config: { ...CONFIG, broker: { url: 'wss://srv.exemple.fr/mqtt', user: '', pass: '', prefixe: 'terrarium' }, serveur: {} },
    serveur: {}, avant: agent });
  await push.avancer(20);
  await push.App.activerPush();
  assert.match(push.messages.at(-1).texte, /Impossible d'activer : aucun serveur Terrariums/);
});

test('sujets et réponses malformés, socle sans nom qui revient, commande refusée en lecture seule, confirmation fermée par Échap', async () => {
  const conf = { ...CONFIG, socles: [{ id: ID, jeton: CODE, nom: 'Pythons' }, { id: 'terraDEF456', jeton: CODE }, { id: 'terra777777', jeton: '', nom: 'Chez Lucas', partage: { droit: 'lecture' } }] };
  const h = await appli({ config: conf });
  await socleEnLigne(h);
  await socleEnLigne(h, { id: 'terraDEF456' });
  await socleEnLigne(h, { id: 'terra777777' });
  await h.publier(`terrarium/${ID}/zoneabc/etat`, JSON.stringify(zone(0)));
  await h.publier(`terrarium/${ID}/zone0/etat`, JSON.stringify(zone(0)));
  await h.publier(`terrarium/${ID}/reponse`, 'pas du json');
  // Parti puis revenu, vu en direct, sans nom : son identifiant.
  h.bus.publier('terrarium/terraDEF456/statut', 'hors ligne');
  await h.avancer(20);
  h.bus.publier('terrarium/terraDEF456/statut', 'en ligne');
  await h.avancer(20);
  assert.ok(h.aDit('terraDEF456 répond de nouveau.'));
  // Une commande de réglage vers un socle en lecture seule : refusée avant de partir.
  h.App.ouvrir('terra777777');
  await h.avancer(20);
  await h.App.action('reset');
  await h.avancer(20);
  assert.ok(h.aDit(/lecture seule/));
  assert.equal(h.commandes('reset').length, 0);
  // Une confirmation fermée (Échap) : c'est un non.
  const p = h.App.oublierBroker();
  await h.calme(2);
  h.$('#dlg-confirm').close();
  await p;
  assert.ok(config(h).broker);
  assert.deepEqual(h.erreursConsole, []);
});

test('stockage qui refuse : vue compacte, reprise d\'installation ; thème sombre choisi, bouton « Installer l\'application », langue remise, délai de verrou illisible', async () => {
  const h = await appli({ stockage: { 'terrarium.theme': 'sombre', 'terrarium.verrou.min': 'beaucoup' }, avant: w => {
    const P = w.Storage.prototype, vraie = P.removeItem;
    P.removeItem = function (k) { if (k === 'terrarium.installation') throw new w.DOMException('refusé', 'SecurityError'); return vraie.call(this, k); };
  } });
  assert.equal(h.doc.documentElement.dataset.theme, 'sombre');
  assert.ok(h.$$('meta[name="theme-color"]').every(m => m.getAttribute('content') === '#0e1210'));
  h.stockageRefuse(['getItem'], ['terrarium.compacte']);
  await socleEnLigne(h);
  await h.avancer(20);
  assert.ok(h.$('#socles .socle-titre'));              // la vue normale, faute de mieux
  // L'invite d'installation arrive avant la première ouverture des réglages.
  const ev = new h.w.Event('beforeinstallprompt', { cancelable: true });
  ev.prompt = () => {}; ev.userChoice = Promise.resolve({ outcome: 'dismissed' });
  h.w.dispatchEvent(ev);
  h.App.reglagesApp('menu');
  await h.avancer(20);
  assert.equal(h.$('#reglages [data-action="installer"]').hidden, false);
  assert.equal(h.$('#verrou-min').value, '5');
  // La liste des langues touchée sans être validée : remise sur la langue en cours.
  h.$('#langue-liste').value = 'en';
  h.App.reglagesApp('menu');
  await h.avancer(20);
  assert.equal(h.$('#langue-liste').value, 'fr');
});

test('configuration chiffrée : le dernier état connu ne peut pas être effacé', async () => {
  const h = await appli();
  const p = h.App.definirCode();
  await h.calme(2);
  h.$('#code-1').value = '1234'; h.$('#code-2').value = '1234';
  h.$('#dlg-code form').dispatchEvent(new h.w.Event('submit', { bubbles: true, cancelable: true }));
  await p;
  await h.jusqua(() => config(h).chiffre === true);
  h.stockageRefuse(['removeItem'], ['terrarium.dernier.v1']);
  const avant = config(h).donnees;
  h.App.renommerSocle(ID, 'Pythons verts');
  await h.jusqua(() => config(h).donnees !== avant);
  assert.deepEqual(h.erreursConsole, []);
});

test('historique local : mesures absentes, zone 2 en défaut, tout effacer deux fois, base impossible à supprimer', async () => {
  const h = await appli({ idb: true });
  await socleEnLigne(h);
  await h.avancer(61000);
  await h.publier(`terrarium/${ID}/zone1/etat`, JSON.stringify(zone(0, { temp: null, consigne: 'n/a' })));
  await h.publier(`terrarium/${ID}/zone2/etat`, JSON.stringify(zone(1, { defaut: 'SONDE' })));
  await h.avancer(61000);
  await h.publier(`terrarium/${ID}/zone1/etat`, JSON.stringify(zone(0, { temp: null })));
  await h.jusqua(() => h.idb.points().some(p => p.t1 === null && p.t2 === null));
  for (let i = 0; i < 2; i++) {
    const p = h.App.effacerTout();
    await h.calme(2);
    await h.cliquer('#dlg-confirm [data-dlg="oui"]');
    await p;
  }
  assert.equal(h.idb.points().length, 0);
  // La suppression lève : « Tout effacer » aboutit quand même.
  const k = await appli({ idb: { suppression: 'exception' } });
  const p = k.App.effacerTout();
  await k.calme(2);
  await k.cliquer('#dlg-confirm [data-dlg="oui"]');
  await p;
  assert.equal(k.w.localStorage.getItem('terrarium.config.v1'), null);
});

test('boutons, formulaires et champs : rubriques, commandes, notifications du serveur, code, verrou, quitter l\'installation, organiser, copier les réglages, restaurer un fichier', async () => {
  const conf = { ...CONFIG_COMPTE, socles: [{ id: ID, jeton: CODE, nom: 'Pythons' }, { id: 'terraDEF456', jeton: CODE, nom: 'Boas' }] };
  const h = await appli({ adresse: 'https://app.exemple.fr/', config: conf, serveur: { socles: [ID, 'terraDEF456'], equipe: true } });
  await socleEnLigne(h, { zones: [zone(0), zone(1, { defaut: 'SONDE' })] });
  await socleEnLigne(h, { id: 'terraDEF456' });
  h.repondre((id, c) => (c.action === 'reset' ? {} : undefined));
  h.App.ouvrir(ID);
  await h.avancer(20);
  // Un onglet : ouvert au toucher ; une commande sans paramètres (lever le défaut).
  await h.cliquer('#detail .onglet[data-nom="courbes"]');
  assert.equal(h.texte('#titre-feuille'), 'Courbes');
  assert.equal(h.$('#detail .onglet[data-nom="courbes"]').getAttribute('aria-current'), 'page');
  await h.cliquer('#detail .onglet[data-nom="etat"]');
  await h.avancer(20);
  await h.cliquer('#detail [data-action="cmd"][data-cmd="reset"]');
  await h.avancer(20);
  assert.equal(h.commandes('reset').length, 1);
  // Hors ligne : l'onglet et la rubrique qui demandent le socle le disent.
  h.bus.publier(`terrarium/${ID}/statut`, 'hors ligne', { retain: true });
  await h.avancer(20);
  await h.cliquer('#detail .onglet[data-nom="programme"]');
  assert.equal(h.messages.at(-1).texte, 'Réglable au retour du socle');
  await h.cliquer('#detail .onglet[data-nom="menu"]');
  await h.avancer(20);
  assert.equal(h.texte('#titre-feuille'), 'Réglages');
  await h.cliquer('#detail .rubrique[data-nom="reglages"]');
  assert.equal(h.messages.at(-1).texte, 'Réglable au retour du socle');
  // Les notifications du serveur, demandées depuis les alertes (sans service worker : refusées).
  h.App.panneau('alertes');
  await h.avancer(20);
  await h.cliquer('#detail [data-action="activerPush"]');
  await h.avancer(20);
  assert.match(h.messages.at(-1).texte, /Impossible d'activer/);
  // Le formulaire d'une zone (rien de saisi), celui du verrou (code vide).
  h.bus.publier(`terrarium/${ID}/statut`, 'en ligne', { retain: true });
  h.App.ouvrir(ID);
  h.App.zone(0);
  await h.avancer(20);
  const fz = h.$('#detail form[data-form="zone"]');
  assert.ok(fz);
  fz.dispatchEvent(new h.w.Event('submit', { bubbles: true, cancelable: true }));
  await h.avancer(20);
  h.$('form[data-form="verrou"]').dispatchEvent(new h.w.Event('submit', { bubbles: true, cancelable: true }));
  // Les réglages : retirer le code (annulé), verrouiller (sans code : rien).
  h.App.reglagesApp('menu');
  await h.avancer(20);
  await h.cliquer('#btn-retirer-code');
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="non"]');
  await h.cliquer('#btn-verrouiller');
  assert.equal(vue(h), 'reglages');
  // Organiser : un socle coché.
  h.App.reglagesApp('organiser');
  await h.avancer(20);
  const caseOrg = h.$(`#reglages [data-org-case="${ID}"]`);
  await h.saisir(caseOrg, true, 'change');
  assert.equal(caseOrg.checked, true);
  // Copier les réglages : le socle source choisi.
  h.App.reglagesApp('transfert');
  await h.avancer(50);
  const de = h.$('#tr-de');
  de.value = 'terraDEF456';
  de.dispatchEvent(new h.w.Event('change', { bubbles: true }));
  await h.avancer(20);
  assert.equal(h.$('#tr-de').value, 'terraDEF456');
  // Restaurer une sauvegarde : un fichier qui n'en est pas une.
  h.App.ouvrir(ID);
  h.App.panneau('service');
  await h.avancer(100);
  const champ = h.$('#sv-fichier');
  assert.ok(champ);
  Object.defineProperty(champ, 'files', { value: [new h.w.File(['pas du json'], 'sauvegarde.json', { type: 'application/json' })], configurable: true });
  champ.dispatchEvent(new h.w.Event('change', { bubbles: true }));
  await h.jusqua(() => h.aDit(/pas une sauvegarde/));
  // L'installation quittée par sa croix.
  h.App.nouveauSocle();
  await h.avancer(20);
  assert.equal(vue(h), 'installation');
  await h.cliquer('#vue-installation [data-action="instQuitter"]');
  assert.equal(vue(h), 'liste');
});

test('installation : la courbe des premières minutes, zone 1 en défaut, gardée à 400 points', async () => {
  const h = await appli({ config: { broker: CONFIG_BROKER, socles: [] } });
  h.repondre((id, c) => (c.action === 'etat' ? { zones: [zone(0, { defaut: 'SONDE' }), zone(1)], uptime: 5 } : c.action === 'globaux' ? { soleilActif: false } : undefined));
  h.App.nouveauSocle();
  await h.avancer(20);
  h.$('#a-id').value = 'socle-salon'; h.$('#a-jeton').value = CODE;
  h.$('#form-socle').dispatchEvent(new h.w.Event('submit', { bubbles: true, cancelable: true }));
  await h.avancer(20);
  for (let i = 0; i < 402; i++) {
    h.bus.publier('terrarium/socle-salon/zone1/etat', JSON.stringify(zone(0, { defaut: i % 2 ? 'SONDE' : null })));
    await h.avancer(10000);
  }
  assert.deepEqual(h.erreursConsole, []);
});

test('une rubrique qui n\'existe plus (ancien lien, banc d\'essai) : rien ne change', async () => {
  const h = await appli();
  await socleEnLigne(h);
  h.App.ouvrir(ID);
  h.App.panneau('courbes');
  await h.avancer(20);
  h.App.panneau('conso');
  await h.avancer(20);
  assert.equal(h.texte('#titre-feuille'), 'Courbes');
  assert.deepEqual(h.erreursConsole, []);
});
