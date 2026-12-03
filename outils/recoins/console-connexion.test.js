'use strict';
/* La console d'administration : connexion (mot de passe, code par e-mail,
   clé d'accès, jeton), session gardée ou perdue, stockage de l'onglet
   indisponible, filtres rendus au rechargement, rôle support, sortie.
     node --test outils/recoins/console-*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { JETON, CLE_SESSION, attendre, jusqua, rep, serveur, ouvrir, connectee } = require('./console-outils');

const erreur = c => c.texte('#connexion-erreur');
// La page a fini de démarrer (informations du serveur lues, formulaire du compte proposé).
const pret = async c => { await jusqua(() => c.C.etat.infos, 2000); await attendre(30); };

test('connexion par compte : champs manquants, serveur injoignable ou muet, sans e-mail, code (court, refusé, panne), compte sans accès, session qui ne se referme pas', async () => {
  const srv = await serveur();
  await srv.api('POST', '/api/admin/utilisateurs', { login: 'chef', motDePasse: 'mot-de-passe-chef', admin: true });
  await srv.api('POST', '/api/admin/utilisateurs', { login: 'simple', motDePasse: 'mot-de-passe-simple' });
  const c = ouvrir(srv);
  await pret(c);
  // Sans identifiant ; un identifiant sans mot de passe (le code ne vaut que pour une adresse).
  await c.soumettre('#form-compte');
  assert.match(erreur(c), /Indiquer l'identifiant/);
  c.$('#c-login').value = 'chef';
  await c.soumettre('#form-compte');
  assert.match(erreur(c), /Mot de passe requis pour un identifiant/);
  // Le serveur injoignable ; une réponse qui n'est pas du JSON, sans détail.
  c.surcharges['POST /api/session'] = () => new TypeError('Failed to fetch');
  c.$('#c-mdp').value = 'mot-de-passe-chef';
  await c.soumettre('#form-compte');
  assert.ok(await jusqua(() => /serveur injoignable/.test(erreur(c)), 1000));
  c.surcharges['POST /api/session'] = () => rep(502, '<html>Bad Gateway</html>');
  c.$('#c-mdp').value = 'mot-de-passe-chef';
  await c.soumettre('#form-compte');
  assert.ok(await jusqua(() => /erreur 502/.test(erreur(c)), 1000));
  delete c.surcharges['POST /api/session'];
  // Un compte sans accès à la console : refusé, et sa session refermée (même si la fermeture échoue).
  c.surcharges['DELETE /api/session'] = () => new TypeError('Failed to fetch');
  c.$('#c-login').value = 'simple';
  c.$('#c-mdp').value = 'mot-de-passe-simple';
  await c.soumettre('#form-compte');
  assert.ok(await jusqua(() => /n'a pas accès à la console/.test(erreur(c)), 1000));
  // Le serveur se trompe en lisant le compte (500) : l'erreur telle quelle.
  c.surcharges['GET /api/admin/moi'] = () => rep(500, { erreur: 'base indisponible' });
  c.$('#c-login').value = 'chef';
  c.$('#c-mdp').value = 'mot-de-passe-chef';
  await c.soumettre('#form-compte');
  assert.ok(await jusqua(() => /base indisponible/.test(erreur(c)), 1000));
  delete c.surcharges['GET /api/admin/moi'];
  delete c.surcharges['DELETE /api/session'];
  // Le code par e-mail : envoyé ; code trop court ; refusé ; panne du serveur.
  c.$('#c-login').value = 'Chef@Exemple.fr';
  c.$('#c-mdp').value = '';
  await c.soumettre('#form-compte');
  assert.ok(await jusqua(() => !c.$('#form-code').hidden, 1000));
  c.$('#c-code').value = '12 34';
  await c.soumettre('#form-code');
  assert.match(erreur(c), /Le code a six chiffres/);
  c.$('#c-code').value = '000000';
  await c.soumettre('#form-code');
  assert.ok(await jusqua(() => /Code incorrect ou expiré/.test(erreur(c)), 1000));
  c.surcharges['POST /api/compte/verifier'] = () => rep(503, { erreur: 'trop de demandes' });
  await c.soumettre('#form-code');
  assert.ok(await jusqua(() => /trop de demandes/.test(erreur(c)), 1000));
  await c.bouton('annuler-code');
  assert.equal(c.$('#form-compte').hidden, false);

  // Un serveur sans e-mail : le code n'est pas proposé.
  const sans = await serveur({ sansCourriel: true });
  const d = ouvrir(sans);
  await jusqua(() => /n'envoie pas d'e-mail/.test(d.texte('#c-mdp-aide')), 2000);
  d.$('#c-login').value = 'noe@exemple.fr';
  await d.soumettre('#form-compte');
  assert.ok(await jusqua(() => /SMTP_URL absent/.test(erreur(d)), 1000));
});

test('connexion par jeton : vide, refusé, serveur injoignable ; par clé d\'accès : annulée, refusée, acceptée (avec ou sans identifiant de compte)', async () => {
  const srv = await serveur();
  await srv.api('POST', '/api/admin/utilisateurs', { login: 'chef', motDePasse: 'mot-de-passe-chef', admin: true });
  let cles = null;
  const c = ouvrir(srv, { avant: w => {
    w.PublicKeyCredential = function () {};
    Object.defineProperty(w.navigator, 'credentials', { configurable: true, value: { get: async o => cles(o) } });
  } });
  await pret(c);
  assert.equal(c.$('#btn-cle').hidden, false);
  await c.cliquer('[data-mode="jeton"]');
  await c.soumettre('#form-jeton');
  assert.match(erreur(c), /Coller le jeton/);
  c.$('#c-jeton').value = 'pas-le-bon';
  await c.soumettre('#form-jeton');
  assert.ok(await jusqua(() => /Jeton refusé/.test(erreur(c)), 1000), erreur(c));
  c.surcharges['GET /api/admin/moi'] = () => new TypeError('Failed to fetch');
  c.$('#c-jeton').value = JETON;
  await c.soumettre('#form-jeton');
  assert.ok(await jusqua(() => /serveur injoignable/.test(erreur(c)), 1000));
  delete c.surcharges['GET /api/admin/moi'];
  // Clé d'accès : annulée par l'utilisateur ; refusée par le serveur ; une panne qui n'est pas une Error.
  cles = async () => { throw Object.assign(new Error('annulée'), { name: 'NotAllowedError' }); };
  await c.cliquer('#btn-cle');
  assert.ok(await jusqua(() => /Clé d'accès annulée/.test(erreur(c)), 1000));
  const assertion = (handle) => async o => {
    assert.ok(o.publicKey.challenge.length >= 16);
    const b = n => new Uint8Array([n, n + 1, n + 2]).buffer;
    return { id: 'cle-1', response: { clientDataJSON: b(1), authenticatorData: b(4), signature: b(7), userHandle: handle ? b(10) : null } };
  };
  cles = assertion(true);
  await c.cliquer('#btn-cle');
  assert.ok(await jusqua(() => /Clé d'accès refusée/.test(erreur(c)), 1000));
  cles = async () => { throw 'lecteur absent'; };
  await c.cliquer('#btn-cle');
  assert.ok(await jusqua(() => /Clé d'accès refusée : lecteur absent/.test(erreur(c)), 1000));
  // Acceptée (le serveur reconnaît la clé) : la session du compte s'ouvre.
  const session = await srv.api('POST', '/api/session', { login: 'chef', motDePasse: 'mot-de-passe-chef' }, null);
  let envoye = null;
  c.surcharges['POST /api/cles/connexion'] = corps => { envoye = corps; return rep(200, { jeton: session.jeton, login: 'chef' }); };
  cles = assertion(false);
  await c.cliquer('#btn-cle');
  assert.ok(await jusqua(() => c.C.etat.session && c.C.etat.session.type === 'compte', 2000), erreur(c));
  assert.equal(envoye.userHandle, null);
  assert.equal(envoye.clientDataJSON, 'AQID');
});

test('session gardée dans l\'onglet : illisible, refusée, stockage interdit ; filtres rendus (valeurs étranges comprises) ; recherche gardée qui échoue', async () => {
  const srv = await serveur();
  // Session illisible : la connexion est proposée.
  const a = ouvrir(srv, { session: '{pas du json' });
  assert.ok(await jusqua(() => !a.$('#form-compte').hidden, 2000));
  // Session refusée, et un stockage qui refuse aussi qu'on l'efface : la connexion est proposée.
  const stockageCasse = (w, o = {}) => {
    const donnees = new Map(Object.entries(o.valeurs || {}));
    Object.defineProperty(w, 'sessionStorage', { configurable: true, value: {
      getItem: k => (donnees.has(k) ? donnees.get(k) : null),
      setItem: () => { throw new Error('QuotaExceededError'); },
      removeItem: () => { throw new Error('SecurityError'); } } });
  };
  const b = ouvrir(srv, { avant: w => stockageCasse(w, { valeurs: { [CLE_SESSION]: JSON.stringify({ jeton: 'perime', type: 'jeton' }) } }) });
  assert.ok(await jusqua(() => !b.$('#form-compte').hidden, 2000));
  // Stockage interdit en écriture : la session vit le temps de la page ; les filtres illisibles sont ignorés.
  const filtresIllisibles = { [CLE_SESSION]: JSON.stringify({ jeton: JETON, type: 'jeton', qui: 'jeton' }), 'terrarium.console.filtres': '{illisible' };
  const c = ouvrir(srv, { avant: w => stockageCasse(w, { valeurs: filtresIllisibles }) });
  assert.ok(await jusqua(() => c.C.etat.session && !c.$('#espace').hidden, 2000));
  await c.cliquer('[data-onglet="comptes"]');
  assert.equal(c.C.etat.onglet, 'comptes');
  await c.cliquer('#btn-sortir');
  assert.ok(await jusqua(() => !c.$('#connexion').hidden, 1000));
  // Filtres rendus au rechargement : groupe non textuel ignoré, source de recherche absente, recherche qui échoue.
  const filtres = { socles: 5, comptes: 'admins', demandes: 'toutes', texteSocles: 'terra', recherche: { q: 'sonde', source: 7 }, chrono: 'inconnu', onglet: 'rapports' };
  const d = ouvrir(srv, { session: { jeton: JETON, type: 'jeton', qui: 'jeton' }, surcharges: { 'GET /api/admin/recherche': () => new TypeError('Failed to fetch') },
    avant: w => w.sessionStorage.setItem('terrarium.console.filtres', JSON.stringify(filtres)) });
  assert.ok(await jusqua(() => d.C.etat.session && !d.$('#espace').hidden, 2000));
  assert.equal(d.C.etat.onglet, 'rapports');
  assert.equal(d.C.etat.filtres.socles, 'tous');
  assert.equal(d.C.etat.filtres.comptes, 'admins');
  assert.deepEqual(JSON.parse(JSON.stringify(d.C.etat.filtres.recherche)), { q: 'sonde', source: '' });
  assert.equal(d.$('#f-socles').value, 'terra');
});

test('rôle support : l\'onglet des comptes gardé devient le support ; session du compte (nom masqué), sortie qui ferme ses dialogues et sa session', async () => {
  const srv = await serveur();
  await srv.api('POST', '/api/admin/utilisateurs', { login: 'aide', motDePasse: 'mot-de-passe-aide' });
  srv.s.comptes.definirSupport('aide', true);
  const s = await srv.api('POST', '/api/session', { login: 'aide', motDePasse: 'mot-de-passe-aide' }, null);
  const c = ouvrir(srv, { session: { jeton: s.jeton, type: 'compte', qui: 'aide' },
    avant: w => w.sessionStorage.setItem('terrarium.console.filtres', JSON.stringify({ onglet: 'comptes' })) });
  assert.ok(await jusqua(() => c.C.etat.session && !c.$('#espace').hidden, 2000));
  assert.equal(c.C.etat.onglet, 'support');
  assert.equal(c.w.document.body.dataset.role, 'support');
  assert.equal(c.texte('#etat-serveur'), 'ai…');
  // Les données personnelles montrées, puis remasquées : le nom du compte suit.
  await c.cliquer('#btn-donnees');
  assert.equal(c.texte('#etat-serveur'), 'aide');
  await c.cliquer('#btn-donnees');
  // Un dialogue ouvert à la sortie : refermé ; la session du compte est refermée sur le serveur (même si l'appel échoue).
  c.surcharges['DELETE /api/session'] = () => new TypeError('Failed to fetch');
  c.$('#lecture').showModal();
  await c.cliquer('#btn-sortir');
  assert.ok(await jusqua(() => !c.$('#connexion').hidden, 1000));
  assert.equal(c.$('#lecture').open, false);
  assert.ok(c.requetes.some(r => r.cle === 'DELETE /api/session'));
});

test('session perdue en cours de route : 401, 403 sans droits (sortie avec la raison), 403 de droits (on reste), appel après la sortie', async () => {
  const srv = await serveur();
  const c = await connectee(srv);
  // 403 « droits » : un geste réservé, la session reste.
  c.surcharges['GET /api/admin/utilisateurs'] = () => rep(403, { erreur: 'réservé aux administrateurs', droits: true });
  await c.cliquer('[data-onglet="comptes"]');
  assert.ok(await jusqua(() => /réservé aux administrateurs/.test(c.texte('#message')), 1000));
  assert.ok(c.C.etat.session);
  // 403 sans droits : sortie, la raison sous le formulaire.
  c.surcharges['GET /api/admin/utilisateurs'] = () => rep(403, { erreur: 'interdit' });
  await c.cliquer('[data-onglet="rapports"]');
  await c.cliquer('[data-onglet="comptes"]');
  assert.ok(await jusqua(() => !c.C.etat.session, 1000));
  assert.match(erreur(c), /Accès refusé : session expirée ou droits retirés/);
  // Un appel après la sortie : « session requise ».
  await assert.rejects(c.C.actualiser(), /session requise/);
  // 401 : « Session expirée ».
  const d = await connectee(srv, { surcharges: { 'GET /api/admin/rapports': () => rep(401, { erreur: 'session expirée' }) } });
  await d.cliquer('[data-onglet="rapports"]');
  assert.ok(await jusqua(() => /Session expirée/.test(erreur(d)), 1000));
});

test('tableau et socles relus d\'eux-mêmes (minuterie accélérée) : fiche ouverte relue, fiche où l\'on écrit laissée, coupure passagère', async () => {
  const srv = await serveur();
  const app = await srv.api('POST', '/api/admin/appareils', { id: 'terraA1B2C3' });
  assert.ok(app.motDePasse);
  const c = await connectee(srv, { avant: w => { const st = w.setTimeout.bind(w); w.setTimeout = (f, ms, ...x) => st(f, ms === 15000 ? 60 : ms, ...x); } });
  const tableaux = () => c.requetes.filter(r => r.cle === 'GET /api/admin/tableau').length;
  const n = tableaux();
  assert.ok(await jusqua(() => tableaux() > n + 1, 2000));
  // Une fiche de socle ouverte : relue au même rythme ; quand on y écrit, laissée telle quelle.
  await c.cliquer('[data-onglet="socles"]');
  await c.ficheSocle('terraA1B2C3');
  assert.ok(await jusqua(() => c.$('#fiche').open, 2000));
  const fiches = () => c.requetes.filter(r => r.cle === 'GET /api/admin/socles/terraA1B2C3').length;
  const f = fiches();
  assert.ok(await jusqua(() => fiches() > f + 1, 2000));
  // Une courbe qui se rejoue, un champ qui a le focus, un champ rempli : la fiche n'est pas repeinte.
  const stable = async () => { await attendre(150); const g = fiches(); await attendre(300); return fiches() - g; };
  c.C.etat.graphe.rejeu = true;
  assert.ok(await stable() <= 1);
  const champ = c.$('#fiche input:not(.champ-date):not(.champ-filtre)');
  champ.focus();
  c.C.etat.graphe.rejeu = false;
  assert.equal(await stable(), 0);
  champ.blur();
  champ.value = 'note en cours';
  assert.equal(await stable(), 0);
  champ.value = '';
  const h = fiches();
  assert.ok(await jusqua(() => fiches() > h, 1000));
  // Coupure passagère : la minuterie continue.
  c.surcharges['GET /api/admin/socles'] = () => new TypeError('Failed to fetch');
  await attendre(200);
  delete c.surcharges['GET /api/admin/socles'];
  const s2 = c.requetes.filter(r => r.cle === 'GET /api/admin/socles').length;
  assert.ok(await jusqua(() => c.requetes.filter(r => r.cle === 'GET /api/admin/socles').length > s2, 2000));
});
