'use strict';
/* L'API dans ses recoins : un serveur réduit au strict nécessaire (ni
   notifications, ni e-mail, ni atelier, ni support, ni chronologie) ;
   origines et défis des clés d'accès ; corps trop grand, JSON illisible, jeton
   vide ; limites d'essais par adresse ; e-mail qui ne part pas ; partage sans
   fin ; carnet non envoyé ; historique aux paramètres illisibles, exporté puis
   abandonné en route ; « ce qui s'est passé » vu par le titulaire.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { EventEmitter } = require('events');
const { demarrerServeur } = require('../serveur');
const { Api } = require('../lib/api');
const { Comptes } = require('../lib/comptes');
const { Historique } = require('../lib/historique');
const { Audit, refCompte } = require('../lib/audit');
const { authentificateur } = require('./authentificateur');

const ADMIN = 'jeton-admin-api-recoins';
const ID = 'terraAP1R3C';

function dossier(t, nom = 'terrarium-api-recoins-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), nom));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
async function appel(port, methode, chemin, corps, { jeton, origine, ip, brut } = {}) {
  const r = await fetch(`http://127.0.0.1:${port}${chemin}`, {
    method: methode,
    headers: { 'Content-Type': 'application/json', ...(jeton ? { Authorization: jeton.startsWith('Bearer') ? jeton : `Bearer ${jeton}` } : {}),
      ...(origine ? { Origin: origine } : {}), ...(ip ? { 'X-Forwarded-For': ip } : {}) },
    body: brut !== undefined ? brut : corps === undefined ? undefined : JSON.stringify(corps)
  });
  const texte = await r.text();
  let donnees = texte;
  try { donnees = JSON.parse(texte); } catch (e) { /* texte */ }
  return { status: r.status, donnees };
}

test('API réduite : sans notifications, e-mail, atelier, support ni chronologie', async t => {
  const d = dossier(t);
  const comptes = new Comptes(d);
  const api = new Api({ comptes, broker: { prefixe: 'terrarium', flotte: {}, resumeSocle: () => null }, historique: new Historique(d), audit: new Audit(d),
    options: { donnees: d, version: 'essai', portMqttEcoute: 1883, journal: () => {}, origines: '*' } });
  assert.deepEqual([api.suivi, api.atelier, api.carnets, api.support, api.evenements, api.courriel], [null, null, null, null, null, null]);
  const serveur = http.createServer((req, res) => api.traiter(req, res));
  await new Promise(r => serveur.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { serveur.close(r); serveur.closeAllConnections(); }));
  const P = serveur.address().port;

  const infos = (await appel(P, 'GET', '/api/infos')).donnees;
  assert.deepEqual([infos.push, infos.comptes, infos.mqtt.tcp], [false, { email: false, clesAcces: true, carnet: false }, 1883]);
  assert.deepEqual(await appel(P, 'GET', '/'), { status: 200, donnees: 'Serveur Terrariums essai — API sur /api/, MQTT sur /mqtt\n' });
  assert.equal((await appel(P, 'POST', '/api/compte/code', { email: 'noe@exemple.fr' })).status, 503);
  assert.match((await appel(P, 'GET', '/api/atelier/registre', undefined, { jeton: 'x' })).donnees.erreur, /atelier indisponible/);

  // Une requête dont la connexion est déjà fermée (ni adresse, ni relais) : traitée quand même.
  const rep = Object.assign(new EventEmitter(), { setHeader() {}, writeHead(c) { this.code = c; }, end(b) { this.corps = b; } });
  await api.traiter({ headers: {}, socket: {}, url: '/api/infos', method: 'GET' }, rep);
  assert.equal(rep.code, 200);

  // Un titulaire (identifiant sans e-mail) et son socle.
  comptes.ajouterUtilisateur('noe', 'mot-de-passe-noe');
  comptes.attribuerSocle('noe', ID);
  const J = (await appel(P, 'POST', '/api/session', { login: 'noe', motDePasse: 'mot-de-passe-noe' })).donnees.jeton;
  assert.match((await appel(P, 'GET', '/api/support/demandes', undefined, { jeton: J })).donnees.erreur, /support indisponible/);
  assert.deepEqual((await appel(P, 'GET', `/api/socles/${ID}/evenements`, undefined, { jeton: J })).donnees, { id: ID, evenements: [] });
  for (const [m, c] of [['GET', '/api/push/cle'], ['POST', '/api/push/abonnement'], ['POST', '/api/push/essai']]) {
    assert.deepEqual(await appel(P, m, c, m === 'GET' ? undefined : {}, { jeton: J }), { status: 404, donnees: { erreur: 'notifications désactivées' } }, c);
  }
  // Clé d'accès : la partie prenante nommée d'office, le compte par son identifiant.
  const o = (await appel(P, 'POST', '/api/cles/options-creation', {}, { jeton: J, origine: 'https://terrarium.exemple.fr' })).donnees;
  assert.deepEqual([o.rp, o.user.name, o.user.displayName], [{ id: 'terrarium.exemple.fr', name: 'Terrariums' }, 'noe', 'noe']);
  // Effacement : sans suivi, support, commandes ni chronologie à nettoyer.
  assert.deepEqual((await appel(P, 'DELETE', '/api/moi', { confirmation: 'NOE' }, { jeton: J })).donnees, { ok: true, historiquesEffaces: 1 });
});

test('API : clés d\'accès, corps, limites, e-mail, partage, carnet, historique, événements', async t => {
  const donnees = dossier(t);
  const journal = [];
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: m => journal.push(m), pushActif: false,
    rpId: 'exemple.fr', origines: '*' });
  t.after(() => s.arreter());
  const P = s.port;
  s.comptes.ajouterUtilisateur('noe@exemple.fr', 'mot-de-passe-noe');
  s.comptes.ajouterUtilisateur('lea@exemple.fr', 'mot-de-passe-lea');
  s.comptes.attribuerSocle('noe@exemple.fr', ID);
  const session = async login => (await appel(P, 'POST', '/api/session', { login, motDePasse: `mot-de-passe-${login.split('@')[0]}` })).donnees.jeton;
  const J = await session('noe@exemple.fr');

  await t.test('clés d\'accès : origines, défis expirés, de mauvais type, clé d\'un autre compte', async () => {
    const options = origine => appel(P, 'POST', '/api/cles/options-connexion', {}, { origine });
    assert.equal((await options()).status, 400, 'sans origine');
    assert.equal((await options('https://pirate.fr')).status, 400, 'hors du domaine de la partie prenante');
    // Un défi expiré part au passage ; au-delà de 5 000 défis en attente, tout est oublié.
    s.api.defis.set('ancien', { type: 'connexion', expire: 0 });
    const bon = await options('https://appli.exemple.fr');
    assert.deepEqual([bon.status, bon.donnees.rpId], [200, 'exemple.fr']);
    assert.equal(s.api.defis.has('ancien'), false);
    for (let i = 0; i < 5001; i++) s.api.defis.set(`plein-${i}`, { type: 'connexion', expire: Date.now() + 60000 });
    await options('https://appli.exemple.fr');
    assert.equal(s.api.defis.size, 1, 'la table pleine est vidée');
    // Connexion : sans défi, un défi d'inscription, sans clé, une clé d'un autre compte.
    const connexion = corps => appel(P, 'POST', '/api/cles/connexion', corps, { ip: '198.51.100.1' });
    assert.deepEqual((await connexion({})).donnees, { erreur: 'défi expiré, recommencer' });
    s.api.defis.set('defi-creation', { type: 'creation', expire: Date.now() + 60000, rpId: 'exemple.fr', origine: 'https://appli.exemple.fr' });
    assert.deepEqual((await connexion({ defi: 'defi-creation' })).donnees, { erreur: 'défi expiré, recommencer' });
    const defi = async () => (await options('https://appli.exemple.fr')).donnees.challenge;
    assert.deepEqual((await connexion({ defi: await defi() })).donnees, { erreur: 'clé d\'accès inconnue de ce serveur' });
    s.comptes.ajouterCle('noe@exemple.fr', { id: 'cle-de-noe-0123456789', jwk: { kty: 'OKP', crv: 'Ed25519', x: 'x' }, alg: -8 });
    assert.deepEqual((await connexion({ defi: await defi(), id: 'cle-de-noe-0123456789', userHandle: 'quelqu-un-d-autre' })).donnees, { erreur: 'clé d\'accès d\'un autre compte' });
    // Origines « * » : seule compte celle de la cérémonie.
    const accepte = s.api.origineAcceptee({ origine: 'https://appli.exemple.fr' });
    assert.deepEqual([accepte('https://appli.exemple.fr'), accepte('https://autre.exemple.fr')], [true, false]);
  });

  await t.test('clé d\'accès : identifiant incohérent refusé, nom par défaut', async () => {
    const a = authentificateur('ed25519', { rpId: 'exemple.fr', origine: 'https://appli.exemple.fr' });
    const defi = async () => (await appel(P, 'POST', '/api/cles/options-creation', {}, { jeton: J, origine: 'https://appli.exemple.fr' })).donnees.challenge;
    assert.deepEqual((await appel(P, 'POST', '/api/cles', { ...a.creer(await defi()), id: 'pas-le-meme-identifiant' }, { jeton: J })).donnees, { erreur: 'identifiant de clé incohérent' });
    const r = await appel(P, 'POST', '/api/cles', a.creer(await defi()), { jeton: J });
    assert.deepEqual([r.status, r.donnees.nom], [201, 'Clé d\'accès']);
  });

  await t.test('corps trop grand, vide ou illisible ; jeton vide', async () => {
    assert.deepEqual(await appel(P, 'POST', '/api/session', undefined, { brut: 'x'.repeat(300 * 1024) }), { status: 413, donnees: { erreur: 'corps trop grand' } },
      'la réponse arrive, le reste de l\'envoi est lu sans être gardé');
    assert.equal((await appel(P, 'POST', '/api/session', undefined, { brut: '', ip: '198.51.100.9' })).status, 401, 'corps vide : aucun identifiant');
    assert.deepEqual(await appel(P, 'POST', '/api/session', undefined, { brut: 'pas du JSON' }), { status: 400, donnees: { erreur: 'JSON invalide' } });
    assert.equal((await appel(P, 'GET', '/api/moi', undefined, { jeton: 'Bearer     ' })).status, 401);
    assert.equal(Api.jetonDe({ headers: { authorization: 'Bearer \u00a0' } }), null, 'un jeton fait d\'espaces n\'en est pas un');
    // Un rapport qu'on ne peut pas effacer (un dossier à sa place) : passé, sans arrêter les autres.
    fs.mkdirSync(path.join(donnees, 'rapports', 'intrus-noe.txt'), { recursive: true });
    fs.writeFileSync(path.join(donnees, 'rapports', 'vrai-noe.txt'), 'rapport');
    assert.equal(s.api.effacerRapports(nom => nom.endsWith('-noe.txt')), 1);
    // L'application servie : un fichier d'un type inconnu part en binaire.
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-app-'));
    fs.writeFileSync(path.join(app, 'donnees.bin'), Buffer.from([1, 2, 3]));
    s.api.o.app = app;
    const bin = await fetch(`http://127.0.0.1:${P}/donnees.bin`);
    assert.deepEqual([bin.status, bin.headers.get('content-type'), bin.headers.get('cache-control')], [200, 'application/octet-stream', 'public, max-age=3600']);
    delete s.api.o.app;
    fs.rmSync(app, { recursive: true, force: true });
    assert.match((await appel(P, 'GET', '/')).donnees, /^Serveur Terrariums .* — API sur \/api\//);
  });

  await t.test('dix essais ratés par adresse : session, code, clé ; vingt jetons inconnus : atelier', async () => {
    const dix = async (chemin, corps, ip) => {
      for (let i = 0; i < 10; i++) assert.equal((await appel(P, 'POST', chemin, corps, { ip })).status, 401);
      return appel(P, 'POST', chemin, corps, { ip });
    };
    assert.equal((await dix('/api/session', { login: 'noe@exemple.fr', motDePasse: 'faux' }, '203.0.113.1')).status, 429);
    assert.equal((await dix('/api/compte/verifier', {}, '203.0.113.2')).status, 429, 'code : adresse et code absents');
    assert.equal((await dix('/api/cles/connexion', {}, '203.0.113.3')).status, 429);
    for (let i = 0; i < 20; i++) await appel(P, 'GET', '/api/admin/flotte', undefined, { jeton: `inconnu-${i}`, ip: '203.0.113.4' });
    assert.equal((await appel(P, 'GET', '/api/atelier/registre', undefined, { jeton: ADMIN, ip: '203.0.113.4' })).status, 429);
  });

  await t.test('code par e-mail : adresse absente, relais en panne', async () => {
    assert.equal((await appel(P, 'POST', '/api/compte/code', { email: 'noe@exemple.fr' })).status, 503, 'sans SMTP');
    s.api.courriel = { envoyer: async () => { throw new Error('relais injoignable'); } };
    assert.equal((await appel(P, 'POST', '/api/compte/code', {})).status, 400);
    assert.deepEqual(await appel(P, 'POST', '/api/compte/code', { email: 'lea@exemple.fr' }), { status: 502, donnees: { erreur: 'e-mail non envoyé, réessayer dans un moment' } });
    assert.ok(journal.some(m => /^e-mail vers l.*@exemple\.fr non envoyé : relais injoignable$/.test(m)));
    assert.equal(s.api.codes.has('lea@exemple.fr'), false, 'le code non envoyé ne vaut rien');
  });

  await t.test('partage sans fin ; carnet qui ne part pas ; effacements', async () => {
    const { code } = s.comptes.creerInvitation('noe@exemple.fr', ID, { droit: 'lecture', jours: 0 });
    const JL = await session('lea@exemple.fr');
    assert.equal((await appel(P, 'POST', '/api/invitations/accepter', { code }, { jeton: JL })).status, 200);
    assert.deepEqual((await appel(P, 'GET', '/api/moi', undefined, { jeton: JL })).donnees.partages, { [ID]: { droit: 'lecture', jusqua: null } });
    assert.deepEqual(await appel(P, 'PUT', `/api/socles/${ID}/partages`, {}, { jeton: J }), { status: 405, donnees: { erreur: 'méthode non prise en charge' } });
    s.carnets.envoyer = async () => { throw new Error('relais injoignable'); };
    const c = await appel(P, 'POST', '/api/moi/carnet', { actif: true }, { jeton: J });
    assert.equal(c.status, 200);
    assert.match(c.donnees.nonEnvoye, /premier carnet non envoyé/);
    assert.ok(journal.some(m => /^carnet \d{4}-\d\d non envoyé à n.*@exemple\.fr : relais injoignable$/.test(m)));
    assert.equal((await appel(P, 'DELETE', '/api/moi', {}, { jeton: JL })).status, 400, 'sans confirmation');
    assert.deepEqual((await appel(P, 'DELETE', '/api/moi', { confirmation: 'lea@exemple.fr' }, { jeton: JL })).donnees, { ok: true, historiquesEffaces: 0 });
    assert.ok(journal.includes('compte effacé à la demande de son titulaire'), 'aucun historique orphelin à citer');
    assert.deepEqual((await appel(P, 'POST', '/api/socles/revendiquer', { id: 'pas-un-socle' }, { jeton: J })).donnees, { erreur: 'identifiant de socle invalide' });
    assert.deepEqual((await appel(P, 'POST', '/api/socles/revendiquer', { id: ID }, { jeton: J })).donnees, { erreur: 'code d\'appairage : 24 caractères' });
  });

  await t.test('historique : paramètres illisibles, export au pas de 5 min', async () => {
    const r = await appel(P, 'GET', `/api/socles/${ID}/historique?jusqua=demain&depuis=hier`, undefined, { jeton: J });
    assert.equal(r.status, 200);
    assert.equal(r.donnees.jusqua - r.donnees.depuis, 86400, 'les dernières 24 h');
    const csv = await appel(P, 'GET', `/api/socles/${ID}/historique?format=csv&pas=300`, undefined, { jeton: J });
    assert.equal(csv.status, 200);
    assert.match(csv.donnees, /^epoch;/, 'le BOM est retiré par la lecture du texte');
  });

  await t.test('ce qui s\'est passé : qui a commandé, types gardés, période et limite', async () => {
    const qui = [refCompte('noe@exemple.fr'), 'lu…@exemple.fr #21adc52d4c', 'serveur', 'administration', 'agent', undefined];
    for (const q of qui) s.evenements.noter(ID, 'commande', { action: 'zone', ...(q === undefined ? {} : { qui: q }), signee: true });
    s.evenements.noter(ID, 'interne', { pour: 'l\'équipe seulement' });
    const lire = async requete => (await appel(P, 'GET', `/api/socles/${ID}/evenements${requete}`, undefined, { jeton: J })).donnees.evenements;
    const tous = await lire('?limite=pas-un-nombre');
    assert.equal(tous.some(e => e.type === 'interne'), false);
    assert.deepEqual(tous.filter(e => e.type === 'commande').map(e => e.qui).sort(), ['autre compte', 'serveur', 'support', 'support', 'vous', 'équipe']);
    assert.ok(tous.every(e => !('signee' in e)));
    assert.equal((await lire(`?depuis=${Math.floor(Date.now() / 1000) - 3600}`)).length, tous.length);
    assert.equal((await lire('?limite=2')).length, 2);
  });
});

test('export d\'historique : le client parti en route, l\'export s\'arrête sans attendre', async t => {
  const d = dossier(t);
  const h = new Historique(d);
  // Deux jours, un point par minute : bien plus que les 64 Ko d'un envoi.
  const t0 = Math.floor(Date.parse(`${new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10)}T00:00:00Z`) / 1000);
  fs.mkdirSync(path.join(d, 'historique', ID), { recursive: true });
  for (let j = 0; j < 2; j++) {
    const jour = new Date((t0 + j * 86400) * 1000).toISOString().slice(0, 10);
    fs.writeFileSync(path.join(d, 'historique', ID, `${jour}.ndjson`), Array.from({ length: 1440 }, (_, i) => JSON.stringify([t0 + j * 86400 + i * 60, 2950, 3000, 2580, 2600])).join('\n') + '\n');
  }
  const api = new Api({ comptes: new Comptes(d), broker: { prefixe: 'terrarium' }, historique: h, audit: new Audit(d), options: { donnees: d, journal: () => {} } });
  // Un client lent (le tampon refuse plus) qui s'en va.
  const res = Object.assign(new EventEmitter(), { morceaux: 0, fini: false, destroyed: false,
    writeHead() {}, write() { this.morceaux++; return false; }, end() { this.fini = true; } });
  const fin = api.exporterHistorique(res, ID, t0, t0 + 2 * 86400, 60, 'csv');
  // Le premier jour se lit sans bloquer : son morceau part quelques tours de boucle plus tard.
  while (!res.morceaux) await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.equal(res.morceaux, 1, 'un premier morceau, puis l\'attente');
  res.destroyed = true;
  res.emit('close');
  await fin;
  assert.equal(res.fini, false, 'pas de fin d\'export envoyée à personne');
  assert.equal(res.listenerCount('drain') + res.listenerCount('close'), 0, 'aucun écouteur laissé derrière');
});
