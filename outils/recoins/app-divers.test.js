'use strict';
/* L'application, par petits bouts : langue (module anglais absent ou
   fourni), serveur fixé au déploiement (balise meta), journal d'erreurs
   plafonné, vue compacte de la liste, vue de dessus d'une zone, dates
   « hier » et au-delà, retour en arrière, rattachement d'un socle.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, serveurFactice, zone, CONFIG_BROKER, CONFIG_COMPTE } = require('./harnais');

const ID = 'terraABC123';
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const CONFIG = { 'terrarium.config.v1': { broker: CONFIG_BROKER, socles: [{ id: ID, jeton: CODE, nom: 'Pythons' }] } };

test('langue anglaise : module absent (repli français, clé par clé), ou fourni (page et liens traduits)', async () => {
  const sans = creerApp({ langue: 'en' });
  await sans.avancer(10);
  assert.equal(sans.w.document.documentElement.lang, 'en');
  assert.ok(sans.$('#vue-broker').style.display !== 'none');
  const avec = creerApp({ langue: 'en', textesEn: true });
  await avec.avancer(10);
  assert.ok(avec.$$('a[href]').some(a => /\.en\.html/.test(a.getAttribute('href'))));
  // La langue du navigateur, faute de choix enregistré.
  const nav = creerApp({ langue: null, avant: w => { Object.defineProperty(w.navigator, 'language', { get: () => 'en-GB' }); } });
  await nav.avancer(10);
  assert.equal(nav.w.document.documentElement.lang, 'en');
});

test('serveur fixé au déploiement : adresse de la balise (barre finale ôtée), balise sans contenu, adresse sans schéma', async () => {
  const meta = contenu => s => s.replace('<meta name="terrarium-serveur" content="">', contenu === null ? '<meta name="terrarium-serveur">' : `<meta name="terrarium-serveur" content="${contenu}">`);
  const h = creerApp({ adresse: 'https://app.exemple.fr/', html: meta('https://srv.exemple.fr/'), avant: (w, x) => { serveurFactice(x); } });
  await h.avancer(10);
  await h.App.accueil('connexion');
  await h.avancer(10);
  assert.ok(h.requetes.some(r => r.url === 'https://srv.exemple.fr/api/infos'));
  assert.match(h.texte('#compte-serveur'), /srv\.exemple\.fr/);
  // Sans contenu, ou sans balise : le serveur qui sert l'application est cherché à sa propre adresse.
  for (const html of [meta(null), s => s.replace('<meta name="terrarium-serveur" content="">', '')]) {
    const sans = creerApp({ adresse: 'https://app.exemple.fr/', html, avant: (w, x) => { serveurFactice(x); } });
    await sans.avancer(10);
    assert.ok(sans.requetes.some(r => r.url === 'https://app.exemple.fr/api/infos'));
  }
  // Une adresse mal écrite (sans https://) : montrée telle quelle.
  const brute = creerApp({ adresse: 'https://app.exemple.fr/', html: meta('srv.exemple.fr'), avant: (w, x) => { serveurFactice(x); x.routesMotifs.push([/\/api\/infos$/, x.routes['GET /api/infos']]); } });
  await brute.avancer(10);
  await brute.App.accueil('connexion');
  await brute.avancer(10);
  assert.match(brute.texte('#compte-serveur'), /srv\.exemple\.fr/);
});

test('journal d\'erreurs : les trente dernières seulement', async () => {
  const h = creerApp({ stockage: CONFIG });
  await h.avancer(10);
  for (let i = 0; i < 35; i++) h.client.emettre('error', new Error('broker injoignable ' + i));
  await h.avancer(10);
  assert.match(h.texte('#lien'), /34/);
});

test('vue compacte : hors ligne, défaut, silencieux, tout va bien ; socle sans nom', async () => {
  const conf = { broker: CONFIG_BROKER, socles: [{ id: ID, jeton: CODE, nom: 'Pythons' }, { id: 'terraDEF456', jeton: CODE }, { id: 'terra0A0A0A', jeton: CODE, nom: 'Muet' }, { id: 'terra0B0B0B', jeton: CODE, nom: 'Éteint' }] };
  const h = creerApp({ stockage: { 'terrarium.config.v1': conf, 'terrarium.compacte': '1' } });
  await h.avancer(10);
  await socleEnLigne(h);
  await socleEnLigne(h, { id: 'terraDEF456', zones: [zone(0, { defaut: 'SONDE' })] });
  await socleEnLigne(h, { id: 'terra0A0A0A' });
  await h.avancer(160000);                      // terra0A0A0A ne publie plus : silencieux
  await socleEnLigne(h);
  await socleEnLigne(h, { id: 'terraDEF456', zones: [zone(0, { defaut: 'SONDE' })] });
  await h.avancer(100);
  const t = h.texte('#socles');
  assert.match(t, /terraDEF456/);
  assert.match(t, /SONDE/);
  assert.match(t, /\d+ min/);
  assert.match(t, /tout va bien/);
});

test('lueurs du terrarium et cadran d\'une zone : la seconde zone inconnue, une zone qui attend son tour, zone en défaut, socle hors ligne', async () => {
  const h = creerApp({ stockage: CONFIG });
  await h.avancer(10);
  await socleEnLigne(h, { zones: [zone(0, { demande: undefined })] });
  h.App.ouvrir(ID);
  await h.avancer(100);
  // La zone 1 chauffe, la zone 2 n'a encore rien publié : une seule lueur sous le terrarium.
  const lueurs = () => h.$$('#detail .vedette .halo').map(x => x.className);
  assert.deepEqual(lueurs(), ['halo chauffe', 'halo']);
  h.App.zone(1);                                  // son écran attend ses mesures : cadran vide
  await h.avancer(100);
  assert.equal(h.$('#detail .cadran').innerHTML, '');
  // Elle arrive en défaut : aucun arc de mesure, le défaut écrit au centre.
  await h.publier(`terrarium/${ID}/zone2/etat`, zone(1, { defaut: 'SONDE' }));
  await h.avancer(100);
  assert.match(h.texte('#detail .cadran-etat.ko'), /SONDE/);
  assert.match(h.$('#detail .cadran .mesure').getAttribute('d'), /^M60\.8 219\.2A112 112 0 0 1 60\.8 219\.2$/);
  // La zone 1 attend son tour : sa lueur s'atténue ; la zone en défaut reste éteinte.
  await h.publier(`terrarium/${ID}/zone1/etat`, zone(0, { chauffe: false, demande: 40 }));
  h.App.panneau('etat');
  await h.avancer(100);
  assert.deepEqual(lueurs(), ['halo attend', 'halo']);
  // Hors ligne : plus aucune lueur, et le cadran le dit.
  await h.publier(`terrarium/${ID}/statut`, 'hors ligne', { retain: true });
  await h.avancer(100);
  assert.deepEqual(lueurs(), ['halo', 'halo']);
  h.App.zone(0);
  await h.avancer(100);
  assert.equal(h.texte('#detail .cadran-sur'), 'hors ligne');
  assert.match(h.texte('#detail .cadran-etat'), /Relevé à/);
});

test('carte hors ligne : dernière nouvelle d\'hier, d\'avant-hier, en français et en anglais', async () => {
  for (const [langue, textesEn] of [['fr', false], ['en', true]]) {
    const h = creerApp({ stockage: CONFIG, langue, textesEn });
    await h.avancer(10);
    await socleEnLigne(h);
    await h.publier(`terrarium/${ID}/statut`, 'hors ligne');
    h.App.ouvrir(ID);
    await h.avancer(86400000);                    // un jour plus tard
    const hier = h.texte('#detail [data-r="horsligne"]');
    await h.avancer(86400000 * 2);
    const avant = h.texte('#detail [data-r="horsligne"]');
    assert.notEqual(hier, avant, langue);
  }
});

// Le bouton « retour » de l'application (data-action="remonter").
async function remonter(h) {
  const b = h.w.document.createElement('button');
  b.dataset.action = 'remonter';
  h.w.document.body.appendChild(b);
  await h.cliquer(b);
  b.remove();
  await h.avancer(10);
}

test('retour en arrière : depuis la liste rien au-dessus ; history.back qui échoue ; réglages de l\'application', async () => {
  const h = creerApp({ stockage: CONFIG });
  await h.avancer(10);
  await socleEnLigne(h);
  await remonter(h);                                   // déjà en haut : la liste reste
  assert.notEqual(h.$('#vue-liste').style.display, 'none');
  h.App.ouvrir(ID);
  await h.avancer(10);
  h.App.panneau('reglages');
  await h.avancer(10);
  h.w.history.back = () => { throw new Error('SecurityError'); };
  await remonter(h);                                   // l'historique refuse : l'écran remonte quand même
  assert.equal(h.$('#detail [data-r="accueil"]').hidden, false);
  h.App.reglagesApp('organiser');
  await h.avancer(10);
  await remonter(h);
  await remonter(h);
});

test('écran du compte quitté puis rouvert sans compte en cours', async () => {
  const h = creerApp({ adresse: 'https://app.exemple.fr/', avant: (w, x) => { serveurFactice(x); } });
  await h.avancer(10);
  h.$('#b-url').value = 'https://srv.exemple.fr';
  await h.App.enregistrerBroker();
  h.$('#c-email').value = 'noe@exemple.fr';
  await h.App.compteSoumettre();
  h.$('#c-code').value = '123456';
  await h.App.compteSoumettre();
  await h.avancer(100);
  h.App.montrer('broker');                             // l'étape « compte » est restée : rien à dessiner
  await h.avancer(100);
  assert.notEqual(h.$('#vue-broker').style.display, 'none');
});

test('champ numérique illisible : la valeur est laissée telle quelle', async () => {
  const h = creerApp({ stockage: CONFIG });
  await h.avancer(10);
  await socleEnLigne(h);
  h.repondre(() => ({}));
  h.App.ouvrir(ID);
  h.App.zone(0);
  await h.avancer(50);
  h.$('#j0').value = 'trente';
  h.$('#n0').value = '25,5';
  await h.App.reglerZone(0);
  await h.avancer(10);
  const c = h.commandes('zone').at(-1);
  assert.equal(c.jour, undefined);
  assert.equal(c.nuit, 25.5);
});

test('rattachement d\'un socle au compte : réponse du serveur sans liste de socles', async () => {
  const h = creerApp({ adresse: 'https://app.exemple.fr/', stockage: { 'terrarium.config.v1': { ...CONFIG_COMPTE, socles: [] } }, avant: (w, x) => { serveurFactice(x); x.routes['POST /api/socles/revendiquer'] = () => ({ corps: { ok: true } }); } });
  await h.avancer(100);
  h.repondre(() => ({ zones: [] }));
  h.$('#a-id').value = 'terraFED321'; h.$('#a-jeton').value = CODE; h.$('#a-nom').value = '';
  h.App.ajouterSocle();
  await h.avancer(100);
  assert.ok(h.requetes.some(r => r.chemin === '/api/socles/revendiquer'));
  // Session par identifiants : la relecture de /api/moi qui échoue ne casse rien.
  const conf = { broker: { url: 'wss://srv.exemple.fr/mqtt', user: 'admin', pass: 'secret', prefixe: 'terrarium' }, serveur: { jeton: null }, socles: [] };
  const k = creerApp({ adresse: 'https://app.exemple.fr/', stockage: { 'terrarium.config.v1': conf }, avant: (w, x) => { serveurFactice(x); x.routes['GET /api/moi'] = () => ({ statut: 500, corps: {} }); } });
  await k.avancer(100);
  assert.ok(k.requetes.some(r => r.chemin === '/api/moi'));
});

test('connexion par compte alors qu\'un broker était déjà connecté : l\'ancienne liaison est fermée', async () => {
  const h = creerApp({ adresse: 'https://app.exemple.fr/', stockage: CONFIG, avant: (w, x) => { serveurFactice(x); } });
  await h.avancer(10);
  const ancien = h.client;
  h.App.montrer('broker');
  h.$('#b-url').value = 'https://srv.exemple.fr';
  await h.App.enregistrerBroker();
  h.$('#c-email').value = 'noe@exemple.fr';
  await h.App.compteSoumettre();
  h.$('#c-code').value = '123456';
  await h.App.compteSoumettre();
  await h.avancer(100);
  assert.ok(ancien.fini);
  assert.notEqual(h.client, ancien);
});
