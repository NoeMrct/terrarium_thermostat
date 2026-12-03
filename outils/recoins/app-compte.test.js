'use strict';
/* L'application et son serveur Terrariums : connexion par e-mail (code,
   clé d'accès), erreurs du serveur, session expirée, « Mon compte », session
   rouverte, noms des socles, notifications du serveur, invitations.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, serveurFactice, CONFIG_COMPTE } = require('./harnais');

const PAGE = 'https://app.exemple.fr/';
const SRV = 'https://srv.exemple.fr';
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';

// L'écran de connexion d'un serveur à comptes par e-mail, ouvert.
async function ecranCompte(o = {}) {
  const h = creerApp({ adresse: o.adresse || PAGE, avant: (w, x) => { serveurFactice(x, o.serveur); if (o.avant) o.avant(w, x); }, stockage: o.stockage });
  await h.avancer(10);
  h.$('#b-url').value = SRV;
  await h.App.enregistrerBroker();
  await h.avancer(10);
  return h;
}
const cles = w => {
  w.PublicKeyCredential = function () {};
  const appels = { get: [], create: [] };
  w.navigator.credentials = {
    get: async o => { appels.get.push(o); if (w.refusCle) throw w.refusCle; return { id: 'cle-1', response: { clientDataJSON: new Uint8Array([1]), authenticatorData: new Uint8Array([2]), signature: new Uint8Array([3]), userHandle: w.sansPoignee ? null : new Uint8Array([4]) } }; },
    create: async o => { appels.create.push(o); if (w.refusCle) throw w.refusCle; return { id: 'cle-2', response: { clientDataJSON: new Uint8Array([1]), attestationObject: new Uint8Array([5]) } }; }
  };
  return appels;
};

test('connexion par e-mail : adresse invalide, code envoyé, code mal formé, refusé, accepté', async () => {
  const h = await ecranCompte();
  assert.equal(h.$('[data-etape-compte="email"]').hidden, false);
  h.$('#c-email').value = 'pas une adresse';
  await h.App.compteSoumettre();
  assert.equal(h.texte('#compte-erreur'), 'Adresse e-mail invalide.');
  h.$('#c-email').value = '  Noe@Exemple.fr ';
  await h.App.compteSoumettre();
  assert.deepEqual(h.requetes.at(-1).corps, { email: 'noe@exemple.fr' });
  assert.equal(h.$('[data-etape-compte="code"]').hidden, false);
  assert.match(h.texte('#compte-code-aide'), /noe@exemple\.fr/);
  h.$('#c-code').value = '12 34';
  await h.App.compteSoumettre();
  assert.equal(h.texte('#compte-erreur'), 'Le code a six chiffres.');
  for (const [statut, attendu] of [[401, /incorrect ou expiré/], [429, /Trop de demandes/], [503, /n'/], [500, /panne interne/]]) {
    h.routes['POST /api/compte/verifier'] = () => ({ statut, corps: { erreur: 'panne interne' } });
    h.$('#c-code').value = '123 456';
    await h.App.compteSoumettre();
    assert.match(h.texte('#compte-erreur'), attendu, String(statut));
  }
  // Une erreur sans corps JSON (relais en panne) : son code HTTP.
  h.routes['POST /api/compte/verifier'] = () => ({ statut: 502, corps: 'Bad Gateway' });
  await h.App.compteSoumettre();
  assert.equal(h.texte('#compte-erreur'), 'HTTP 502');
  // Accepté, réponse sans liste de socles : connecté, liste vide.
  h.routes['POST /api/compte/verifier'] = () => ({ corps: { jeton: 'JETON-COMPTE-0002', login: 'noe@exemple.fr' } });
  await h.App.compteSoumettre();
  await h.avancer(100);
  const config = JSON.parse(h.w.localStorage.getItem('terrarium.config.v1'));
  assert.deepEqual([config.broker.url, config.broker.compte, config.serveur.jeton], ['wss://srv.exemple.fr/mqtt', 'email', 'JETON-COMPTE-0002']);
  assert.equal(h.texte('#lien'), 'connecté');
});

test('connexion : serveur sans comptes, introuvable, ou lent (abandon au bout de 6 s)', async () => {
  const sans = await ecranCompte({ serveur: { sansComptes: true } });
  assert.match(sans.messages.at(-1).texte, /n'/);
  assert.equal(sans.$('#b-url').value, 'wss://srv.exemple.fr/mqtt');
  const absent = creerApp({ adresse: PAGE, avant: (w, x) => { x.routeur = async () => ({ statut: 404, corps: 'introuvable' }); } });
  await absent.avancer(10);
  absent.$('#b-url').value = SRV;
  await absent.App.enregistrerBroker();
  assert.ok(absent.aDit('Pas de serveur Terrariums'));
  // Un serveur qui ne répond jamais : la recherche abandonne au bout de 6 s.
  const lent = creerApp({ adresse: PAGE, avant: (w, x) => { x.routeur = () => new Promise(() => {}); } });
  await lent.avancer(10);
  lent.$('#b-url').value = SRV;
  const p = lent.App.enregistrerBroker();
  await lent.avancer(6000);
  await p;
  assert.ok(lent.aDit('Pas de serveur Terrariums'));
});

test('code renvoyé : sans adresse rien, sinon envoyé ; trop de demandes ; autre erreur', async () => {
  const h = await ecranCompte();
  await h.App.compteRenvoyer();                      // pas encore d'adresse
  assert.ok(!h.requetes.some(r => r.chemin === '/api/compte/code'));
  h.$('#c-email').value = 'noe@exemple.fr';
  await h.App.compteSoumettre();
  await h.App.compteRenvoyer();
  assert.ok(h.aDit('Nouveau code envoyé.'));
  h.routes['POST /api/compte/code'] = () => ({ statut: 429, corps: { erreur: 'trop' } });
  await h.App.compteRenvoyer();
  assert.match(h.texte('#compte-erreur'), /Trop de demandes/);
  h.routes['POST /api/compte/code'] = () => new Error('Failed to fetch');
  await h.App.compteRenvoyer();
  assert.equal(h.texte('#compte-erreur'), 'Failed to fetch');
  // Identifiant et mot de passe à la place : l'adresse MQTT du serveur est reprise.
  h.App.compteMotDePasse();
  assert.equal(h.$('#b-url').value, 'wss://srv.exemple.fr/mqtt');
  h.App.compteMotDePasse();                          // plus de compte en cours : rien à reprendre
  await h.App.compteSoumettre();                     // idem : retour à la connexion
  await h.App.compteRenvoyer();
});

test('clé d\'accès : connexion réussie (avec ou sans poignée), annulée, refusée', async () => {
  let appels;
  const h = await ecranCompte({ avant: w => { appels = cles(w); } });
  assert.equal(h.$('#btn-cle-acces').hidden, false);
  h.routes['POST /api/cles/options-connexion'] = () => ({ corps: { challenge: 'AQID', rpId: 'exemple.fr', timeout: 60000, userVerification: 'preferred' } });
  h.routes['POST /api/cles/connexion'] = () => ({ corps: { jeton: 'JETON-CLE-0001', login: 'noe@exemple.fr', socles: [], clesAcces: 1 } });
  h.w.refusCle = Object.assign(new Error('annulé'), { name: 'NotAllowedError' });
  await h.App.cleAcces();
  assert.match(h.texte('#compte-erreur'), /Clé d'/);
  h.w.refusCle = new Error('aucune clé');
  await h.App.cleAcces();
  assert.match(h.texte('#compte-erreur'), /aucune clé/);
  h.w.refusCle = null;
  h.w.sansPoignee = true;
  await h.App.cleAcces();
  assert.equal(appels.get.length, 3);
  assert.equal(h.requetes.find(r => r.chemin === '/api/cles/connexion').corps.userHandle, null);
  await h.avancer(10);
  assert.equal(JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).serveur.jeton, 'JETON-CLE-0001');
  await h.App.cleAcces();                            // plus de compte en cours : rien
  const k = await ecranCompte({ avant: w => { cles(w); } });
  k.routes['POST /api/cles/options-connexion'] = () => ({ corps: { challenge: 'AQID' } });
  k.routes['POST /api/cles/connexion'] = () => ({ corps: { jeton: 'J', login: 'x' } });
  await k.App.cleAcces();
  assert.ok(k.requetes.find(r => r.chemin === '/api/cles/connexion').corps.userHandle);
});

test('après la connexion par code : une clé d\'accès est proposée ; l\'étiquette lue au départ est reprise', async () => {
  const h = await ecranCompte({ adresse: PAGE + `#a/terraABC123/${CODE}`, avant: w => { cles(w); } });
  h.$('#c-email').value = 'noe@exemple.fr';
  await h.App.compteSoumettre();
  h.routes['POST /api/compte/verifier'] = () => ({ corps: { jeton: 'JETON-COMPTE-0003', login: 'noe@exemple.fr', socles: [] } });
  h.$('#c-code').value = '123456';
  await h.App.compteSoumettre();
  await h.avancer(100);
  // L'étiquette passe d'abord : l'ajout du socle est proposé, son identifiant rempli.
  assert.equal(h.$('#a-id').value, 'terraABC123');
  const k = await ecranCompte({ avant: w => { cles(w); } });
  k.$('#c-email').value = 'noe@exemple.fr';
  await k.App.compteSoumettre();
  k.routes['POST /api/compte/verifier'] = () => ({ corps: { jeton: 'JETON-COMPTE-0004', login: 'noe@exemple.fr', socles: [] } });
  k.$('#c-code').value = '123456';
  await k.App.compteSoumettre();
  await k.avancer(100);
  assert.match(k.messages.at(-1).texte, /crée une clé/);
  // Créer la clé depuis la proposition : le nom dit l'appareil.
  k.routes['POST /api/cles/options-creation'] = () => ({ corps: { challenge: 'AQID', user: { id: 'AQ', name: 'noe' }, excludeCredentials: [{ type: 'public-key', id: 'AgM' }] } });
  k.routes['POST /api/cles'] = () => ({ corps: { ok: true } });
  await k.agirSurMessage();
  await k.avancer(10);
  const creation = k.requetes.find(r => r.chemin === '/api/cles');
  assert.match(creation.corps.nom, / — /);
  assert.ok(k.aDit(/Clé d'/));
});

test('nom donné à une clé : d\'après l\'appareil', async () => {
  const noms = [];
  for (const ua of ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', 'Mozilla/5.0 (iPad; CPU OS 17_0)', 'Mozilla/5.0 (Linux; Android 14)',
                    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)', 'Mozilla/5.0 (Windows NT 10.0)', 'Mozilla/5.0 (X11; Linux x86_64)', 'Robot/1.0', '']) {
    const h = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': CONFIG_COMPTE },
      avant: (w, x) => { serveurFactice(x); cles(w); Object.defineProperty(w.navigator, 'userAgent', { get: () => ua }); } });
    await h.avancer(10);
    h.routes['POST /api/cles/options-creation'] = () => ({ corps: { challenge: 'AQID', user: { id: 'AQ', name: 'noe' } } });
    h.routes['POST /api/cles'] = () => ({ corps: { ok: true } });
    await h.App.creerCle();
    noms.push(h.requetes.find(r => r.chemin === '/api/cles').corps.nom.split(' — ')[1]);
  }
  assert.deepEqual(noms.slice(0, 6), ['iPhone', 'iPad', 'Android', 'Mac', 'Windows', 'Linux']);
  assert.equal(noms[6], noms[7]);
  assert.notEqual(noms[6], 'Linux');
});

test('créer une clé : annulée, impossible ; la fenêtre « Mon compte » ouverte est relue', async () => {
  const h = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': CONFIG_COMPTE }, avant: (w, x) => { serveurFactice(x); cles(w); } });
  await h.avancer(10);
  h.routes['POST /api/cles/options-creation'] = () => ({ corps: { challenge: 'AQID', user: { id: 'AQ', name: 'noe' } } });
  h.routes['POST /api/cles'] = () => ({ corps: { ok: true } });
  h.w.refusCle = Object.assign(new Error('non'), { name: 'NotAllowedError' });
  await h.App.creerCle();
  assert.ok(h.messages.at(-1).erreur);
  h.w.refusCle = new Error('authentificateur absent');
  await h.App.creerCle();
  assert.match(h.messages.at(-1).texte, /authentificateur absent/);
  h.w.refusCle = null;
  h.routes['GET /api/cles'] = () => ({ corps: { cles: [{ id: 'k1', nom: 'Clé — iPhone', cree: '2026-11-01T10:00:00Z', vu: '2026-11-19T10:00:00Z' }, { id: 'k2', nom: 'Clé — Mac', cree: '2026-11-02T10:00:00Z' }] } });
  await h.App.monCompte();
  assert.ok(h.$('#dlg-compte').open);
  const lectures = h.requetes.filter(r => r.chemin === '/api/cles' && r.methode === 'GET').length;
  await h.App.creerCle();
  assert.equal(h.requetes.filter(r => r.chemin === '/api/cles' && r.methode === 'GET').length, lectures + 1);
});

test('« Mon compte » : clés listées, retirées ; export ; suppression (recopie fausse, juste) ; déconnexion ; erreurs', async () => {
  const h = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': CONFIG_COMPTE }, avant: (w, x) => { serveurFactice(x); } });
  await h.avancer(10);
  h.routes['GET /api/cles'] = () => ({ corps: {} });              // serveur d'avant : pas de liste
  await h.App.monCompte();
  assert.match(h.texte('#dlg-compte'), /noe@exemple\.fr/);
  h.routes['GET /api/cles'] = () => ({ corps: { cles: [{ id: 'k1', nom: 'Clé — iPhone', cree: '2026-11-01T10:00:00Z', vu: '2026-11-19T10:00:00Z' }] } });
  await h.App.monCompte();
  h.routesMotifs.push([/^DELETE \/api\/cles\//, () => ({ corps: { ok: true } })]);
  await h.cliquer('#dlg-compte [data-compte="retirerCle"]');
  await h.avancer(10);
  assert.ok(h.requetes.some(r => r.methode === 'DELETE' && r.chemin === '/api/cles/k1'));
  h.routes['GET /api/moi/export'] = () => ({ corps: { login: 'noe@exemple.fr' } });
  await h.cliquer('#dlg-compte [data-compte="exporter"]');
  h.$('#compte-confirmation').value = 'quelqu\'un d\'autre';
  await h.cliquer('#dlg-compte [data-compte="supprimer"]');
  assert.match(h.messages.at(-1).texte, /Recopie exactement noe@exemple\.fr/);
  // Une erreur du serveur pendant une action : dite.
  h.routes['DELETE /api/moi'] = () => ({ statut: 500, corps: { erreur: 'suppression impossible' } });
  h.$('#compte-confirmation').value = ' NOE@exemple.fr ';
  await h.cliquer('#dlg-compte [data-compte="supprimer"]');
  assert.equal(h.messages.at(-1).texte, 'suppression impossible');
  h.routes['DELETE /api/moi'] = () => ({ corps: { ok: true } });
  await h.cliquer('#dlg-compte [data-compte="supprimer"]');
  await h.avancer(10);
  assert.ok(h.aDit('Compte supprimé.'));
  assert.equal(JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).broker, null);
  await h.App.monCompte();                            // plus de session : rien
  // Déconnexion, même si le serveur a déjà fermé la session ; fermer ; erreur de lecture.
  const d = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': CONFIG_COMPTE }, avant: (w, x) => { serveurFactice(x); } });
  await d.avancer(10);
  await d.App.monCompte();
  await d.cliquer('#dlg-compte [data-compte="fermer"]');
  assert.equal(d.$('#dlg-compte').open, false);
  await d.App.monCompte();
  d.routes['DELETE /api/session'] = () => new Error('Failed to fetch');
  await d.cliquer('#dlg-compte [data-compte="deconnexion"]');
  await d.avancer(10);
  assert.ok(d.aDit('Déconnecté.'));
  const e = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': CONFIG_COMPTE }, avant: (w, x) => { serveurFactice(x); } });
  await e.avancer(10);
  e.routes['GET /api/moi'] = () => ({ statut: 500, corps: { erreur: 'base indisponible' } });
  await e.App.monCompte();
  assert.equal(e.messages.at(-1).texte, 'base indisponible');
});

test('session expirée : retour à l\'écran du serveur (e-mail repris), ou à la connexion', async () => {
  const h = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': CONFIG_COMPTE }, avant: (w, x) => { serveurFactice(x); } });
  await h.avancer(10);
  h.routes['GET /api/moi'] = () => ({ statut: 401, corps: { erreur: 'session expirée' } });
  h.client.emettre('error', new Error('connexion refusée : non autorisé'));
  await h.avancer(10);
  assert.ok(h.aDit('Ta session a expiré : reconnecte-toi.'));
  assert.equal(h.$('#c-email').value, 'noe@exemple.fr');
  // Serveur sans comptes par e-mail : l'adresse, et l'écran de connexion.
  const k = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': CONFIG_COMPTE }, avant: (w, x) => { serveurFactice(x, { sansComptes: true }); } });
  await k.avancer(10);
  await k.App.sessionExpiree();
  assert.equal(k.$('#b-url').value, SRV);
  await k.App.sessionExpiree();                      // déjà sur l'écran de connexion : rien
  // Un serveur injoignable : pareil.
  const p = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': CONFIG_COMPTE }, avant: (w, x) => { serveurFactice(x); } });
  await p.avancer(10);
  p.routes['GET /api/infos'] = () => new Error('Failed to fetch');
  await p.App.sessionExpiree();
  assert.equal(p.$('#b-url').value, SRV);
  // Une erreur du broker sans rapport avec la session, ou un broker sans compte : rien.
  const b = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': { ...CONFIG_COMPTE, broker: { ...CONFIG_COMPTE.broker, compte: undefined } } }, avant: (w, x) => { serveurFactice(x); } });
  await b.avancer(10);
  b.client.emettre('error', new Error('connexion refusée : non autorisé'));
  b.client.emettre('error', new Error('broker injoignable'));
  await b.App.sessionExpiree();
  assert.ok(!b.aDit('Ta session a expiré'));
  h.client && h.client.emettre('error', new Error('broker injoignable'));
});

test('session rouverte : compte par e-mail (moi), identifiants (session), refus, panne ; 401 puis nouvel essai', async () => {
  // Identifiants d'un compte créé par l'administrateur : POST /api/session au démarrage.
  const conf = { broker: { url: 'wss://srv.exemple.fr/mqtt', user: 'admin', pass: 'secret', prefixe: 'terrarium' }, serveur: { jeton: null }, socles: [{ id: 'terraABC123', jeton: CODE, nom: 'Pythons' }] };
  const h = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': conf }, avant: (w, x) => { serveurFactice(x); } });
  await h.avancer(100);
  assert.ok(h.requetes.some(r => r.chemin === '/api/session'));
  assert.equal(JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).serveur.jeton, 'JETON-SESSION-0001');
  // Le jeton n'est plus bon : 401, la session est rouverte, la requête rejouée.
  let n = 0;
  h.routes['GET /api/cles'] = () => (n++ === 0 ? { statut: 401, corps: { erreur: 'jeton expiré' } } : { corps: { cles: [] } });
  await h.App.monCompte();
  assert.ok(n >= 2);
  // Réponse sans liste de socles, ou session refusée, ou panne.
  for (const route of [() => ({ corps: { jeton: 'J2', login: 'admin' } }), () => ({ statut: 403, corps: { erreur: 'non' } }), () => new Error('Failed to fetch')]) {
    const k = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': conf }, avant: (w, x) => { serveurFactice(x); x.routes['POST /api/session'] = route; } });
    await k.avancer(100);
  }
  // Compte par e-mail : /api/moi vérifie la session ; une erreur la laisse fermée.
  for (const route of [() => ({ statut: 500, corps: {} }), () => new Error('Failed to fetch'), () => ({ corps: { login: 'noe@exemple.fr' } })]) {
    const k = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': { ...CONFIG_COMPTE, serveur: { jeton: null } } }, avant: (w, x) => { serveurFactice(x); x.routes['GET /api/moi'] = route; } });
    await k.avancer(100);
  }
  // … et une session que le serveur ne connaît plus : on le dit, retour à la connexion.
  const expiree = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': { ...CONFIG_COMPTE, serveur: { jeton: null } } },
    avant: (w, x) => { serveurFactice(x); x.routes['GET /api/moi'] = () => ({ statut: 401, corps: { erreur: 'session expirée' } }); } });
  await expiree.avancer(100);
  assert.ok(expiree.aDit('Ta session a expiré : reconnecte-toi.'));
  // Pas d'identifiant : pas de session à ouvrir ; un broker sans serveur (/api/infos absent).
  const anonyme = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': { ...conf, broker: { ...conf.broker, user: '' } } }, avant: (w, x) => { serveurFactice(x); } });
  await anonyme.avancer(100);
  assert.ok(!anonyme.requetes.some(r => r.chemin === '/api/session'));
  const autre = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': conf }, avant: (w, x) => { serveurFactice(x); x.routes['GET /api/infos'] = () => ({ corps: { serveur: 'autre chose' } }); } });
  await autre.avancer(100);
  const panne = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': conf }, avant: (w, x) => { serveurFactice(x); x.routes['GET /api/infos'] = () => new Error('Failed to fetch'); } });
  await panne.avancer(100);
  assert.ok(!panne.requetes.some(r => r.chemin === '/api/session'));
});

test('noms des socles envoyés au serveur : une fois par changement, rien pour un socle non rattaché', async () => {
  const conf = { ...CONFIG_COMPTE, serveur: { ...CONFIG_COMPTE.serveur }, socles: [...CONFIG_COMPTE.socles, { id: 'terraDEF456', jeton: CODE, nom: 'Boas' }, { id: 'terra0A0A0A', jeton: CODE, nom: 'terra0A0A0A' }] };
  const h = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': conf }, avant: (w, x) => { serveurFactice(x); } });
  await h.avancer(100);
  const envois = () => h.requetes.filter(r => r.chemin === '/api/moi/noms');
  h.App.renommerSocle('terraABC123', 'Pythons verts');
  await h.avancer(1600);
  assert.deepEqual(envois().map(r => r.corps.noms), [{ terraABC123: 'Pythons verts' }]);
  // Le même nom redonné : rien ne repart.
  h.App.renommerSocle('terraDEF456', 'Boas');
  h.App.renommerSocle('terraDEF456', 'Boas des sables');      // pas rattaché à ce compte : pas envoyé
  await h.avancer(1600);
  assert.equal(envois().length, 1);
  // Une erreur du serveur : réessayé au changement suivant.
  h.routes['POST /api/moi/noms'] = () => ({ statut: 500, corps: {} });
  h.App.renommerSocle('terraABC123', 'Pythons');
  await h.avancer(1600);
  h.routes['POST /api/moi/noms'] = () => ({ corps: { ok: true } });
  h.App.renommerSocle('terraABC123', 'Pythons !');
  await h.avancer(1600);
  assert.deepEqual(envois().map(r => r.corps.noms.terraABC123), ['Pythons verts', 'Pythons', 'Pythons !']);
  // La session close avant l'envoi : rien ne part.
  h.App.renommerSocle('terraABC123', 'Pythons ?');
  const conf2 = JSON.parse(h.w.localStorage.getItem('terrarium.config.v1'));
  h.App.finCompte('fin');
  await h.avancer(1600);
  assert.equal(envois().length, 3);
  assert.ok(conf2.serveur);
  // Plus aucun nom propre (tous remis à l'identifiant) : rien à envoyer.
  const k = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': { ...CONFIG_COMPTE, serveur: { ...CONFIG_COMPTE.serveur, socles: undefined } } }, avant: (w, x) => { serveurFactice(x); x.routes['GET /api/moi'] = () => ({ statut: 500, corps: {} }); } });
  await k.avancer(100);
  k.App.renommerSocle('terraABC123', 'Nouveau');
  await k.avancer(1600);
  assert.equal(k.requetes.filter(r => r.chemin === '/api/moi/noms').length, 0);
});

test('notifications du serveur : indisponibles (serveur, navigateur), activées (abonnement, essai), essai en échec ; gardées au rechargement', async () => {
  const sw = (w, o = {}) => {
    w.PushManager = function () {};
    w.navigator.serviceWorker = { ready: Promise.resolve({ pushManager: { subscribe: async () => (o.brut ? { endpoint: 'https://push.exemple/1' } : { toJSON: () => ({ endpoint: 'https://push.exemple/1', keys: {} }) }) } }),
      addEventListener() {}, register: async () => ({}), getRegistration: async () => null };
  };
  const conf = { ...CONFIG_COMPTE, serveur: { ...CONFIG_COMPTE.serveur, push: true } };
  const h = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': conf }, avant: (w, x) => { serveurFactice(x); sw(w); } });
  await h.avancer(100);
  await h.App.activerPush();
  await h.avancer(10);
  assert.ok(h.aDit('Notifications du serveur activées sur cet appareil.'));
  assert.deepEqual(h.requetes.find(r => r.chemin === '/api/push/abonnement').corps, { abonnement: { endpoint: 'https://push.exemple/1', keys: {} } });
  assert.equal(JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).serveur.pushActif, true);
  // Rechargée : l'appli sait toujours que les notifications du serveur sont actives.
  const relue = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': h.w.localStorage.getItem('terrarium.config.v1') }, avant: (w, x) => { serveurFactice(x); sw(w); } });
  await relue.avancer(100);
  assert.equal(JSON.parse(relue.w.localStorage.getItem('terrarium.config.v1')).serveur.pushActif, true);
  // Abonnement sans toJSON, essai en échec (noté, pas dit).
  const k = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': conf }, avant: (w, x) => { serveurFactice(x); sw(w, { brut: true }); x.routes['POST /api/push/essai'] = () => ({ statut: 500, corps: {} }); } });
  await k.avancer(100);
  await k.App.activerPush();
  assert.ok(k.aDit('Notifications du serveur activées sur cet appareil.'));
  // Serveur sans push, navigateur sans agent de service ou sans PushManager.
  for (const [c, avant] of [[{ ...conf, serveur: { ...conf.serveur, push: false } }, () => {}], [conf, () => {}], [conf, w => { w.navigator.serviceWorker = { addEventListener() {}, register: async () => ({}) }; }]]) {
    const x = creerApp({ adresse: PAGE, stockage: { 'terrarium.config.v1': c }, avant: (w, y) => { serveurFactice(y, { push: c.serveur.push }); avant(w); } });
    await x.avancer(100);
    await x.App.activerPush();
    assert.ok(x.messages.at(-1).erreur);
  }
});
