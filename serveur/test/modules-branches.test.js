'use strict';
/* Les modules du serveur, chacun dans ses cas limites : journal d'audit
   (mois vide, ligne abîmée, journal vidé ou purgé en entier), carnets,
   e-mail (port par défaut, refus), chronologie et photos de la flotte,
   notifications (anti-répétition, abonnement mort), rapatriement (format
   inconnu, socle qui refuse), tendances, coffre de l'atelier, commandes
   reçues, CBOR et WebAuthn mal formés, sessions, tunnel.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { Audit, ZERO } = require('../lib/audit');
const { Carnets } = require('../lib/carnets');
const { Courriel } = require('../lib/courriel');
const { Evenements } = require('../lib/evenements');
const { FlotteHistorique } = require('../lib/flotte-historique');
const { Notifications } = require('../lib/notifications');
const { Rapatriement, convertisseur } = require('../lib/rapatriement');
const { Tendances } = require('../lib/tendances');
const { Coffre } = require('../lib/coffre');
const { Commandes } = require('../lib/commandes');
const { Comptes } = require('../lib/comptes');
const { Tunnels } = require('../lib/tunnel');
const webauthn = require('../lib/webauthn');
const { cbor } = require('./authentificateur');

const ID = 'terraM0DUL1';
function dossier(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-modules-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

test('journal d\'audit : mois vide, ligne abîmée, journal vidé, tout purgé', t => {
  const d = dossier(t);
  let maintenant = Date.parse('2026-12-02T10:00:00Z');
  const a = new Audit(d, { retentionMois: 1, maintenant: () => maintenant });
  a.noter({ qui: 'noe', action: 'essai', cible: null });
  // Des mois plus récents mais vides : la dernière ligne se cherche avant.
  fs.writeFileSync(path.join(d, 'audit', '2027-01.ndjson'), '');
  fs.writeFileSync(path.join(d, 'audit', '2027-02.ndjson'), '');
  assert.equal(new Audit(d).tete, a.tete);
  // Une dernière ligne illisible : pas de tête relue ; la vérification le dit.
  fs.writeFileSync(path.join(d, 'audit', '2027-02.ndjson'), 'pas du JSON\n');
  assert.equal(new Audit(d).tete, ZERO);
  const v = new Audit(d).verifier();
  assert.deepEqual([v.ok, v.rupture.raison, v.rupture.fichier], [false, 'ligne illisible', '2027-02.ndjson']);
  assert.equal(a.lire().length, 1, 'la ligne abîmée est passée à la lecture');
  // Le journal vidé pendant que le serveur tourne : vu.
  for (const f of fs.readdirSync(path.join(d, 'audit'))) fs.unlinkSync(path.join(d, 'audit', f));
  assert.deepEqual(a.verifier().rupture, { fichier: null, ligne: null, raison: 'journal vidé' });
  // Tout purgé (conservation dépassée) : le vide est normal.
  maintenant = Date.parse('2026-12-02T10:00:00Z');
  a.noter({ qui: 'noe', action: 'essai', cible: null });
  maintenant = Date.parse('2027-06-02T10:00:00Z');
  assert.equal(a.purger(), 1);
  assert.equal(a.verifier().ok, true);
});

test('carnets : le 1er du mois, sans consigne, chaque jour, sans e-mail', async t => {
  const d = dossier(t);
  const m = { cle: '2026-11', index: 10, annee: 2026, debut: Date.parse('2026-11-01T00:00:00'), fin: Date.parse('2026-12-01T00:00:00'), jours: 30 };
  // Une mesure chaque jour ; la plus basse le 1er ; sans consigne en zone 2.
  const points = Array.from({ length: 30 }, (_, j) => [Math.floor(m.debut / 1000) + j * 86400 + 43200, j === 0 ? 2500 : 3000, 3000, 2600, null]);
  const historique = { lire: () => points };
  const c = new Carnets({ comptes: {}, historique });
  const r = c.resumeSocle(ID, m);
  assert.equal(r.jours, 30);
  const { texte } = c.rediger({ noms: {} }, m, [r]);
  assert.match(texte, /de 25,0\s°C \(le 1er à \d+\sh\s00\)/);
  assert.match(texte, /Mesures reçues chaque jour du mois\./);
  assert.doesNotMatch(texte.split('\n').find(l => l.startsWith('· Zone 2')), /consigne/);
  await assert.rejects(c.envoyer({ email: 'noe@exemple.fr', socles: [] }, m), /e-mail non configuré/);
  const avecCourriel = new Carnets({ comptes: {}, historique, courriel: { envoyer: async () => {} } });
  await assert.rejects(avecCourriel.envoyer({ socles: [] }, m), /compte sans adresse e-mail/);
  void d;
});

test('e-mail : port par défaut, adresses, domaine absent, destinataire invalide, commande refusée', async t => {
  const c = new Courriel('smtp://relais.exemple.fr', { de: 'Terrariums' });
  assert.equal(c.port, 587);
  assert.equal(Courriel.adresseDe(' noe@exemple.fr '), 'noe@exemple.fr');
  assert.match(c.message({ a: 'noe@exemple.fr', sujet: 's', texte: 't' }), /Message-ID: <[^@]+@terrariums>/);
  await assert.rejects(c.envoyer({}), /destinataire invalide/);
  // Un relais qui refuse l'expéditeur : la commande refusée est citée.
  const serveur = net.createServer(s => {
    s.write('220 relais ESMTP\r\n');
    s.on('data', d => {
      const l = d.toString();
      if (/^EHLO/i.test(l)) s.write('250 relais\r\n');
      else if (/^MAIL FROM/i.test(l)) s.write('550 expéditeur refusé\r\n');
    });
  });
  await new Promise(r => serveur.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => serveur.close(r)));
  const relais = new Courriel(`smtp://127.0.0.1:${serveur.address().port}`, { de: 'Terrariums <noe@exemple.fr>', delaiMs: 2000 });
  await assert.rejects(relais.envoyer({ a: 'lea@exemple.fr', sujet: 's', texte: 't' }), /« MAIL FROM:<noe@exemple\.fr> » refusé \(550 expéditeur refusé\)/);
});

test('chronologie : identifiant invalide, lignes abîmées, période et limite, purge sans dossier', t => {
  const d = dossier(t);
  let maintenant = Date.parse('2026-10-15T10:00:00Z');
  const e = new Evenements(d, { maintenant: () => maintenant });
  assert.equal(e.noter('pas-un-socle', 'x'), null);
  assert.deepEqual(e.lire('pas-un-socle'), []);
  assert.doesNotThrow(() => e.supprimer('pas-un-socle'));
  e.noter(ID, 'ancien');
  maintenant = Date.parse('2026-11-10T10:00:00Z');
  e.noter(ID, 'avant');
  maintenant = Date.parse('2026-11-20T10:00:00Z');
  e.noter(ID, 'apres');
  e.noter(ID, 'dernier');
  fs.appendFileSync(path.join(d, 'evenements', ID, '2026-11.ndjson'), 'pas du JSON\n');
  assert.deepEqual(e.lire(ID, { depuis: '2026-11-15T00:00:00.000Z' }).map(x => x.type), ['dernier', 'apres'], 'plus ancien que « depuis » : arrêt');
  assert.deepEqual(e.lire(ID, { depuis: '2026-11-01T00:00:00.000Z' }).map(x => x.type), ['dernier', 'apres', 'avant'], 'les mois d\'avant ne sont pas ouverts');
  assert.deepEqual(e.lire(ID, { limite: 1 }).map(x => x.type), ['dernier']);
  fs.rmSync(path.join(d, 'evenements'), { recursive: true });
  assert.equal(e.purger(), 0);
});

test('photos de la flotte : une par heure, disque en panne, ligne coupée, purge', t => {
  const d = dossier(t);
  let maintenant = Date.parse('2026-11-20T10:00:00Z');
  const f = new FlotteHistorique(d, { retentionJours: 30, maintenant: () => maintenant });
  assert.equal(f.noter({ socles: 1 }), true);
  assert.equal(f.noter({ socles: 1 }), false, 'la même heure : rien');
  fs.appendFileSync(f.fichier, '{"t":"coupé');
  assert.equal(f.lire().length, 1);
  assert.equal(f.purger(), 0, 'rien de trop vieux');
  maintenant += 60 * 86400000;
  assert.equal(f.purger(), 1);
  assert.equal(fs.readFileSync(f.fichier, 'utf8'), '', 'tout est parti');
  fs.rmSync(f.fichier);
  fs.mkdirSync(f.fichier);
  maintenant += 3600000;
  assert.equal(f.noter({ socles: 1 }), false, 'écriture impossible');
});

test('notifications : anti-répétition, abonnement mort retiré, nom par défaut, suivi en panne', async t => {
  const envois = [];
  const n = new Notifications(dossier(t), { antiSpamMs: 60000, envoyer: async (a, charge) => {
    if (a.endpoint.endsWith('/mort')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
    envois.push(JSON.parse(charge));
  } });
  const retires = [];
  const comptes = { abonnementsPush: () => [{ endpoint: 'https://push.exemple.fr/vivant' }, { endpoint: 'https://push.exemple.fr/mort' }],
    retirerAbonnementPush: (login, e) => retires.push(e), proprietaires: () => [{ login: 'noe' }] };
  assert.equal(await n.notifier(comptes, 'noe', { titre: 't', corps: 'c' }, 'cle'), 1);
  assert.equal(await n.notifier(comptes, 'noe', { titre: 't', corps: 'c' }, 'cle'), 0, 'déjà envoyée il y a moins d\'une minute');
  assert.deepEqual(retires, ['https://push.exemple.fr/mort'], 'le service le dit mort : retiré');
  n.surNotification = () => { throw new Error('suivi en panne'); };
  assert.equal(await n.notifierProprietaires(comptes, ID, { titre: '{nom} !' }), 1);
  assert.deepEqual([envois.at(-1).titre, envois.at(-1).corps], [`${ID} !`, ''], 'sans nom donné : l\'identifiant ; sans corps : vide');
});

test('rapatriement : format sans epoch, colonnes absentes, tâche déjà en cours, socle qui refuse', async () => {
  const conv = convertisseur(['t1', 'consigne1', 'defaut1']);
  assert.deepEqual(conv([2950, 3000, 1]).slice(0, 2), [2950, 2950], 'sans « epoch », la première colonne en tient lieu');
  assert.deepEqual(convertisseur(['epoch', 't1', 'defaut1'])([1764000000]), [1764000000, null, null, null, null]);
  assert.deepEqual(convertisseur(['epoch', 't1', 'defaut1'])([1764000000, 2950, null]).slice(0, 2), [1764000000, 2950]);
  let reponse = null;
  const r = new Rapatriement({ broker: { commander: async () => reponse }, historique: { trous: () => [], fusionner: () => 0 }, pauseMs: 0, delaiMs: 10 });
  const premier = r.lancer(ID);
  assert.equal(r.lancer(ID).debut, premier.debut, 'déjà en route : la même tâche');
  await new Promise(res => setImmediate(res));
  assert.deepEqual([r.etat(ID).etat, r.etat(ID).erreur], ['échec', 'lecture refusée par le socle']);
  reponse = { ok: false, erreur: 'occupé' };
  r.lancer(ID);
  await new Promise(res => setImmediate(res));
  assert.equal(r.etat(ID).erreur, 'occupé');
  // Une panne qui n'est pas une erreur (une simple chaîne) : dite telle quelle.
  const journal = [];
  const r2 = new Rapatriement({ broker: { commander: async () => ({ ok: true, points: [] }) }, historique: { trous: () => [], fusionner: () => Promise.reject('disque plein') }, journal: m => journal.push(m), pauseMs: 0 });
  r2.executer = () => Promise.reject('disque plein');
  r2.lancer(ID);
  await new Promise(res => setImmediate(res));
  assert.deepEqual([r2.etat(ID).erreur, journal.at(-1)], ['disque plein', `historique : ${ID}, rapatriement en échec (disque plein)`]);
});

test('tendances : analyse en panne, dérives et redémarrages sans raison', t => {
  const d = dossier(t);
  const maintenant = Date.now();
  const evenements = new Evenements(d);
  for (let i = 0; i < 3; i++) evenements.noter(ID, 'derive', { zone: 1 });
  for (let i = 0; i < 2; i++) evenements.noter(ID, 'redemarrage', {});
  const tt = new Tendances({ historique: null, evenements, maintenant: () => maintenant });
  assert.ok(tt.calculer(ID).some(x => x.type === 'tendance-derive'));
  const panne = new Tendances({ historique: { lire: () => { throw new Error('illisible'); } }, evenements, maintenant: () => maintenant });
  assert.deepEqual(panne.calculer(ID), []);
});

test('coffre de l\'atelier : clé tirée au hasard, écritures refusées, champs retirés, clé changée', t => {
  const d = dossier(t);
  const c = new Coffre(d);
  assert.ok(fs.existsSync(path.join(d, 'atelier.cle')), 'sans secret : une clé tirée et gardée à part');
  assert.equal(c.dechiffrer('pas un objet'), null);
  assert.throws(() => c.ecrire('pas-un-socle', {}, 'noe'), /identifiant de socle invalide/);
  assert.throws(() => c.ecrire(ID, null, 'noe'), /secrets attendus/);
  assert.throws(() => c.ecrire(ID, {}, 'noe'), /rien à écrire/);
  assert.throws(() => c.ecrire(ID, { web: { utilisateur: 42 } }, 'noe'), /web : utilisateur et mot de passe/);
  assert.throws(() => c.ecrire(ID, { ap: { ssid: 'banc', motDePasse: 'court' } }, 'noe'), /ap : réseau et mot de passe/);
  c.ecrire(ID, { web: { utilisateur: 'admin', motDePasse: 'secret-web' }, ap: { ssid: 'banc', motDePasse: 'secret-ap-1' }, code: 'A'.repeat(24) });
  assert.equal(c.d.socles[ID].par, null, 'sans auteur');
  delete c.d.socles[ID].maj;
  assert.equal(c.resume(ID).maj, null);
  assert.equal(c.lire(ID, 'noe').maj, null);
  // Relu avec une autre clé : rien ne se déchiffre.
  const autre = new Coffre(d, { cleSecrete: 'autre-secret' });
  assert.deepEqual(autre.lire(ID, 'noe').illisibles, ['web', 'code', 'ap']);
  // Tout retiré : le socle quitte le coffre ; plus rien à effacer.
  assert.equal(c.ecrire(ID, { web: null, ap: null, code: null }, 'noe'), null);
  assert.equal(c.effacer(ID, 'noe'), false);
});

test('commandes reçues : paramètres bornés, sans action, sans numéro, réponses mal formées', () => {
  const notees = [];
  const c = new Commandes({ evenements: { noter: (id, type, d) => notees.push(d) }, delaiMs: 60000 });
  const beaucoup = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`p${i}`, i]));
  c.commande(ID, JSON.stringify({ action: 'regler', texte: 'x'.repeat(100), objet: { long: 'y'.repeat(500) }, ...beaucoup }), {});
  const p = notees.at(-1).params;
  assert.deepEqual([p.texte.length, p.objet, p['…']], [81, '…', true], 'sans numéro de requête : notée tout de suite');
  c.commande(ID, JSON.stringify({ action: 42 }), {});
  assert.equal(notees.length, 1, 'sans action lisible : rien');
  c.commande(ID, JSON.stringify({ action: 'zone', req: 7, z: 0 }), { role: 'admin' });
  c.reponse(ID, 'pas du JSON');
  c.reponse(ID, JSON.stringify({ req: { pas: 'un numéro' } }));
  c.reponse(ID, JSON.stringify({ req: 7, ok: false }));
  assert.deepEqual([notees.at(-1).qui, notees.at(-1).ok, notees.at(-1).erreur], ['administration', false, 'refus']);
  c.arreter();
  const sans = new Commandes({ evenements: null });
  assert.doesNotThrow(() => sans.commande(ID, JSON.stringify({ action: 'zone', z: 0 }), {}));
});

test('CBOR et WebAuthn mal formés : chaque refus', () => {
  assert.throws(() => webauthn.deB64u('pas+du/base64url'), /base64url attendu/);
  assert.throws(() => webauthn.cbor(Buffer.concat([Buffer.alloc(17, 0x81), Buffer.from([0x00])])), /trop imbriqué/);
  assert.throws(() => webauthn.cbor(Buffer.from([0x99, 0x03, 0xe9])), /tableau trop long/);
  assert.throws(() => webauthn.cbor(Buffer.from([0xb9, 0x03, 0xe9])), /table trop longue/);
  assert.deepEqual(webauthn.cbor(Buffer.from([0x84, 0xf4, 0xf5, 0xf6, 0xf7])).valeur, [false, true, null, undefined]);
  assert.equal(webauthn.cbor(Buffer.from([0xc1, 0x05])).valeur, 5, 'une étiquette est ignorée');
  assert.throws(() => webauthn.lireAuthData(Buffer.alloc(10)), /trop courtes/);
  const ad = (drapeaux, suite = Buffer.alloc(0)) => Buffer.concat([Buffer.alloc(32), Buffer.from([drapeaux]), Buffer.alloc(4), suite]);
  assert.throws(() => webauthn.lireAuthData(ad(0x41, Buffer.alloc(10))), /données de clé tronquées/);
  const lg = n => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
  assert.throws(() => webauthn.lireAuthData(ad(0x41, Buffer.concat([Buffer.alloc(16), lg(4), Buffer.alloc(4)]))), /identifiant de clé invalide/);
  assert.throws(() => webauthn.lireAuthData(ad(0x41, Buffer.concat([Buffer.alloc(16), lg(16), Buffer.alloc(16), Buffer.from([0x01])]))), /clé COSE invalide/);
  // Cérémonies : texte illisible, mauvais type, cadre tiers, attestation sans données, drapeaux absents.
  const b64 = x => Buffer.from(x).toString('base64url');
  const opts = { defi: 'd', rpId: 'exemple.fr', origineAcceptee: () => true };
  const client = (type, extra = {}) => b64(JSON.stringify({ type, challenge: 'd', origin: 'https://exemple.fr', ...extra }));
  assert.throws(() => webauthn.verifierInscription({ clientDataJSON: b64('pas du JSON'), attestationObject: '' }, opts), /clientDataJSON illisible/);
  assert.throws(() => webauthn.verifierInscription({ clientDataJSON: client('webauthn.get'), attestationObject: '' }, opts), /cérémonie inattendue/);
  assert.throws(() => webauthn.verifierInscription({ clientDataJSON: client('webauthn.create', { crossOrigin: true }), attestationObject: '' }, opts), /cadre tiers/);
  assert.throws(() => webauthn.verifierInscription({ clientDataJSON: client('webauthn.create'), attestationObject: b64(cbor(new Map([['fmt', 'none']]))) }, opts), /attestation illisible/);
  const rp = crypto.createHash('sha256').update('exemple.fr').digest();
  const attestation = drapeaux => b64(cbor(new Map([['attStmt', new Map()], ['authData', Buffer.concat([rp, Buffer.from([drapeaux]), Buffer.alloc(4)])]])));
  assert.throws(() => webauthn.verifierInscription({ clientDataJSON: client('webauthn.create'), attestationObject: attestation(0x00) }, opts), /présence de l'utilisateur/);
  assert.throws(() => webauthn.verifierInscription({ clientDataJSON: client('webauthn.create'), attestationObject: attestation(0x01) }, opts), /aucune clé dans la réponse/);
  const connexion = drapeaux => ({ clientDataJSON: client('webauthn.get'), authenticatorData: b64(Buffer.concat([rp, Buffer.from([drapeaux]), Buffer.alloc(4)])), signature: b64('sig') });
  assert.throws(() => webauthn.verifierConnexion(connexion(0x00), {}, opts), /présence de l'utilisateur/);
  // Une clé dont l'algorithme ne va pas avec elle : la vérification échoue proprement.
  const { publicKey } = crypto.generateKeyPairSync('ed25519');
  assert.throws(() => webauthn.verifierConnexion(connexion(0x01), { jwk: publicKey.export({ format: 'jwk' }), alg: -257, compteur: 0 }, opts), /signature invalide/);
});

test('sessions : la plus récente retenue, une session échue n\'ouvre plus rien', t => {
  const c = new Comptes(dossier(t));
  c.ajouterUtilisateur('noe', 'mot-de-passe-noe');
  const j1 = c.ouvrirSession('noe');
  c.ouvrirSession('noe');
  const [s1, s2] = [...c.donnees.sessions.values()];
  s1.cree = '2026-11-01T10:00:00.000Z';
  s2.cree = '2026-11-02T10:00:00.000Z';
  assert.equal(c.utilisateursDetail()[0].derniereConnexion, '2026-11-02T10:00:00.000Z');
  s1.expire = new Date(Date.now() - 1000).toISOString();
  assert.equal(c.session(j1), null);
});

test('tunnel : lecteur parti, réponse impossible à fermer, liaisons au plafond, envoi sur une liaison fermée', async () => {
  const liaisons = [];
  const tunnels = new Tunnels({ aedes: { handle: l => liaisons.push(l) } }, { max: 1, delaiLectureMs: 60000 });
  const reponse = (extra = {}) => Object.assign(new EventEmitter(), { headersSent: false, writableEnded: false, destroyed: false,
    setHeader() {}, writeHead(c) { this.code = c; this.headersSent = true; }, flushHeaders() {}, write() { return true; }, end() { this.writableEnded = true; } }, extra);
  const req = () => Object.assign(new EventEmitter(), { resume() {}, destroy() {} });
  const r1 = reponse();
  tunnels.traiter(req(), r1, 'POST', '/mqtt/tunnel', '192.0.2.1');
  const id = JSON.parse(r1.corps || '{}').id || [...tunnels.liaisons.keys()][0];
  const plein = reponse();
  tunnels.traiter(req(), plein, 'POST', '/mqtt/tunnel', '192.0.2.2');
  assert.equal(plein.code, 503, 'une liaison au plus');
  const l = liaisons[0];
  // Le lecteur dont la réponse est déjà finie : l'écriture du broker échoue proprement.
  const erreurs = [];
  l.on('error', e => erreurs.push(e.message));
  l.res = reponse({ writableEnded: true });
  l.write(Buffer.from([0xd0, 0x00]));
  await new Promise(res => setImmediate(res));
  assert.deepEqual(erreurs, ['tunnel : lecteur parti']);
  // Une réponse qui ne se ferme pas sans erreur : la fin de liaison passe quand même.
  const tunnels2 = new Tunnels({ aedes: { handle: x => liaisons.push(x) } }, { delaiLectureMs: 60000 });
  tunnels2.traiter(req(), reponse(), 'POST', '/mqtt/tunnel', '192.0.2.1');
  const l2 = liaisons.at(-1);
  l2.res = reponse({ end() { throw new Error('déjà fermée'); } });
  assert.doesNotThrow(() => l2.destroy());
  // Un envoi qui arrive après la fermeture de sa liaison : 404.
  tunnels2.traiter(req(), reponse(), 'POST', '/mqtt/tunnel', '192.0.2.1');
  const id3 = [...tunnels2.liaisons.keys()].at(-1);
  const envoi = req(), r3 = reponse();
  tunnels2.traiter(envoi, r3, 'POST', `/mqtt/tunnel/${id3}`, '192.0.2.1');
  tunnels2.liaisons.get(id3).destroy();
  envoi.emit('end');
  assert.equal(r3.code, 404);
  // Une réponse dont l'en-tête est déjà parti : terminée, sans rien réécrire (et sans erreur si elle l'est déjà).
  const deja = reponse({ headersSent: true, end() { throw new Error('déjà fermée'); } });
  assert.doesNotThrow(() => tunnels2.traiter(req(), deja, 'GET', `/mqtt/tunnel/${'x'.repeat(24)}`, '192.0.2.1'));
  tunnels.arreter();
  tunnels2.arreter();
  void id;
});
