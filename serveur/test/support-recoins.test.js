'use strict';
/* Recoins du support : demandes relues depuis le disque et ordre de la file ;
   notification ou commande qui échouent ; routes inconnues ; liste des accès
   ouverts, copie et fermeture par l'équipe ; copie impossible à l'ouverture ;
   transferts de secours (ancien socle muet, ou accès échu dont la copie reste).
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { demarrerServeur } = require('../serveur');
const { Support, RoutesSupport } = require('../lib/support');
const { socleFactice, ouvrirDepuisAppli } = require('./socle-factice');

const ADMIN = 'jeton-admin-support-recoins';

async function appel(port, methode, chemin, corps, jeton) {
  const r = await fetch(`http://127.0.0.1:${port}${chemin}`, {
    method: methode,
    headers: { 'Content-Type': 'application/json', ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}) },
    body: corps === undefined ? undefined : JSON.stringify(corps)
  });
  let donnees = null;
  try { donnees = await r.json(); } catch (e) { /* vide */ }
  return { status: r.status, donnees };
}
function attendreQue(condition, delaiMs = 5000) {
  return new Promise((res, rej) => {
    const debut = Date.now();
    const t = setInterval(() => {
      if (condition()) { clearInterval(t); res(); } else if (Date.now() - debut > delaiMs) { clearInterval(t); rej(new Error('délai dépassé')); }
    }, 20);
  });
}
function dossierTemporaire(t, nom) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), nom));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

test('Support : demandes relues depuis le disque, file dans l\'ordre de traitement', t => {
  const dossier = dossierTemporaire(t, 'terrarium-support-disque-');
  let maintenant = Date.parse('2026-12-01T10:00:00Z');
  const s = new Support(dossier, { maintenant: () => maintenant });
  const a = s.creerDemande({ socle: 'terraA1B2C3', compte: 'a@exemple.fr', texte: 'La zone 1 chauffe peu.', de: 'client' });
  const b = s.creerDemande({ socle: 'terraA1B2C3', compte: 'b@exemple.fr', texte: 'Même instant, même gravité.', de: 'client' });
  maintenant += 60000;
  const c = s.creerDemande({ compte: 'c@exemple.fr', texte: 'Plus récente, mais urgente.', de: 'client', gravite: 'urgente' });
  const d = s.creerDemande({ compte: 'd@exemple.fr', texte: 'Urgente, mais résolue.', de: 'client', gravite: 'urgente' });
  d.statut = 'résolue';
  s.sauverDemandes();

  // Un nouveau processus (redémarrage) relit tout : mêmes demandes, numérotation reprise.
  const relu = new Support(dossier, { maintenant: () => maintenant });
  assert.equal(relu.demandes.size, 4);
  assert.equal(relu.demande(b.n).messages[0].texte, 'Même instant, même gravité.');
  const e = relu.creerDemande({ compte: 'e@exemple.fr', de: 'client', gravite: 'faible' });
  assert.equal(e.n, d.n + 1, 'la numérotation reprend où elle était');
  assert.equal(e.messages.length, 0, 'une demande sans texte n\'a pas de message');
  // Ouvertes d'abord, les plus graves, puis les plus anciennes ; à égalité, l'ordre d'arrivée.
  assert.deepEqual(relu.file().map(x => x.n), [c.n, a.n, b.n, e.n, d.n]);
});

test('RoutesSupport : une notification qui échoue reste sans suite ; un socle muet donne 504 et une trace', async t => {
  const support = new Support(dossierTemporaire(t, 'terrarium-support-routes-'));
  const notes = [];
  let envois = 0;
  const routes = new RoutesSupport({
    support,
    comptes: {},
    audit: { noter: n => notes.push(n) },
    notifications: { notifierProprietaires: () => { envois++; return Promise.reject(new Error('service push injoignable')); } },
    broker: { commander: () => Promise.reject(new Error('le socle ne répond pas')) }
  });
  routes.notifier('terraA1B2C3', { titre: 'Message du support', corps: 'test' });
  await new Promise(r => setImmediate(r));
  assert.equal(envois, 1, 'tentée une fois, l\'échec est avalé (pas de rejet non traité)');

  await assert.rejects(routes.commande('terraA1B2C3', 'zone', { z: 0, jour: 30 }, 'agent'), { statut: 409 });
  support.ouvrirAcces('terraA1B2C3', { cle: 'ab'.repeat(32), ouvert: new Date().toISOString(), jusqua: new Date(Date.now() + 3600000).toISOString(), par: 'test' });
  await assert.rejects(routes.commande('terraA1B2C3', 'zone', { z: 0, jour: 30 }, 'agent'), { statut: 504, message: 'le socle ne répond pas' });
  const n = notes[notes.length - 1];
  assert.equal(n.action, 'support.commande');
  assert.equal(n.qui, 'agent');
  assert.deepEqual({ ok: n.details.ok, erreur: n.details.erreur, action: n.details.action }, { ok: false, erreur: 'pas de réponse', action: 'zone' });

  // Sans service de notifications (serveur sans clés VAPID) : rien n'est tenté.
  new RoutesSupport({ support, comptes: {} }).notifier('terraA1B2C3', { titre: 'x' });

  // Mot de passe de la page locale (HX3), serveur sans atelier : démasqué pour
  // l'équipe avec la clé de session, sans coffre où le garder.
  const sel = '0123456789abcdef', clair = 'k7m2p9x4qa';
  const masque = crypto.createHmac('sha256', 'ab'.repeat(32)).update(`motdepasse-local|${sel}`).digest();
  const motDePasseChiffre = Buffer.from(Buffer.from(clair).map((x, i) => x ^ masque[i])).toString('hex');
  const sansAtelier = new RoutesSupport({ support, comptes: {}, audit: { noter: () => {} },
    broker: { commander: async () => ({ ok: true, motDePasseChiffre, sel, utilisateur: 'admin' }) } });
  assert.deepEqual(await sansAtelier.commande('terraA1B2C3', 'motdepasse-local', {}, 'agent'), { ok: true, utilisateur: 'admin', motDePasse: clair });
});

test('support : routes inconnues, accès ouverts, copie, fermeture, transferts de secours', async t => {
  const donnees = dossierTemporaire(t, 'terrarium-support-recoins-');
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: () => {}, envoyerPush: async () => {}, antiSpamMs: 1 });
  const P = s.port;
  const socles = [];
  t.after(async () => { for (const x of socles) x.client.end(true); await s.arreter(); });

  // Le décor : un propriétaire et trois socles — l'ancien, son remplaçant, et
  // un socle qui refuse toute sauvegarde.
  const codes = { terraANC001: 'CODEDAPPAIRAGEANCIEN0001', terraNEU002: 'CODEDAPPAIRAGENEUF000002', terraREF003: 'CODEDAPPAIRAGEREFUS00003' };
  for (const [id, code] of Object.entries(codes)) {
    const a = await appel(P, 'POST', '/api/admin/appareils', { id }, ADMIN);
    socles.push(await socleFactice(s.portMqtt, id, a.donnees.motDePasse, code, id === 'terraREF003' ? { refuser: ['sauvegarde'] } : {}));
  }
  const [ancien, neuf, refus] = socles;
  await attendreQue(() => socles.every(x => s.broker.flotte[x.id] && s.broker.flotte[x.id].sante));
  await appel(P, 'POST', '/api/admin/utilisateurs', { login: 'noe@exemple.fr', motDePasse: 'mot-de-passe-noe' }, ADMIN);
  for (const x of socles) await appel(P, 'POST', `/api/admin/socles/${x.id}/proprietaires`, { login: 'noe@exemple.fr' }, ADMIN);
  const J = (await appel(P, 'POST', '/api/session', { login: 'noe@exemple.fr', motDePasse: 'mot-de-passe-noe' })).donnees.jeton;
  const ouvrir = async socle => {
    const cle = await ouvrirDepuisAppli(s.portMqtt, ADMIN, socle);
    const r = await appel(P, 'POST', '/api/support/acces', { socle: socle.id, cle }, J);
    assert.equal(r.status, 201, `accès ouvert sur ${socle.id}`);
  };

  await t.test('routes inconnues : côté client et côté équipe', async () => {
    assert.deepEqual(await appel(P, 'GET', '/api/support/inconnue', undefined, J), { status: 404, donnees: { erreur: 'route inconnue' } });
    const dm = await appel(P, 'POST', '/api/support/demandes', { socle: 'terraANC001', texte: 'Le socle clignote.' }, J);
    assert.equal(dm.status, 201);
    assert.deepEqual(await appel(P, 'GET', `/api/admin/support/demandes/${dm.donnees.n}/messages`, undefined, ADMIN), { status: 404, donnees: { erreur: 'route inconnue' } },
      'les messages s\'ajoutent (POST), ils se lisent avec la demande');
    assert.deepEqual(await appel(P, 'GET', '/api/admin/support/inconnue', undefined, ADMIN), { status: 404, donnees: { erreur: 'route inconnue' } });
  });

  await t.test('copie impossible à l\'ouverture : l\'accès reste ouvert, sans copie ; l\'équipe voit le refus (502)', async () => {
    await ouvrir(refus);
    await attendreQue(() => refus.recues.some(x => x.action === 'sauvegarde'));
    const v = await appel(P, 'GET', '/api/admin/support/acces/terraREF003', undefined, ADMIN);
    assert.equal(v.donnees.actif, true);
    assert.equal(v.donnees.copie, null);
    assert.deepEqual(await appel(P, 'POST', '/api/admin/support/acces/terraREF003/copie', {}, ADMIN), { status: 502, donnees: { erreur: 'sauvegarde refusée par ce socle' } });
  });

  await t.test('accès ouverts : la liste de l\'équipe (sans les clés), puis une copie à la demande', async () => {
    await ouvrir(ancien);
    await attendreQue(() => s.support.accesActif('terraANC001') && s.support.accesActif('terraANC001').copie);
    const liste = (await appel(P, 'GET', '/api/admin/support/acces', undefined, ADMIN)).donnees.acces;
    assert.deepEqual(liste.map(x => x.id).sort(), ['terraANC001', 'terraREF003']);
    const l = liste.find(x => x.id === 'terraANC001');
    assert.equal(l.actif, true);
    assert.deepEqual(l.proprietaires, ['noe@exemple.fr']);
    assert.equal(l.enLigne, true);
    assert.equal(JSON.stringify(liste).includes(s.support.accesActif('terraANC001').cle), false, 'jamais la clé de session');
    const avant = s.support.accesActif('terraANC001').copie.t;
    const copie = await appel(P, 'POST', '/api/admin/support/acces/terraANC001/copie', {}, ADMIN);
    assert.equal(copie.status, 200);
    assert.equal(copie.donnees.id, 'terraANC001');
    assert.ok(Date.parse(copie.donnees.copie) >= Date.parse(avant), 'une copie fraîche');
  });

  await t.test('transfert : l\'ancien socle ne répond plus, la copie faite à l\'ouverture sert', async () => {
    await ouvrir(neuf);
    await attendreQue(() => s.support.accesActif('terraNEU002') && s.support.accesActif('terraNEU002').copie);
    ancien.reglages.zones[0].jour = 33;     // changé après la copie : ne partira pas
    neuf.reglages.zones[0].jour = 20;
    // L'ancien ne répond plus à la sauvegarde (débranché) : la commande échoue comme après son délai.
    s.broker.commander = function (id, action, ...reste) {
      if (id === 'terraANC001' && action === 'sauvegarde') return Promise.reject(new Error('le socle ne répond pas'));
      return Object.getPrototypeOf(this).commander.call(this, id, action, ...reste);
    };
    try {
      const r = await appel(P, 'POST', '/api/admin/support/transferer', { de: 'terraANC001', vers: 'terraNEU002', confirmation: 'terraNEU002' }, ADMIN);
      assert.equal(r.status, 200);
      assert.equal(r.donnees.ok, true);
      assert.equal(r.donnees.proprietaires, 1);
    } finally { delete s.broker.commander; }
    assert.equal(neuf.reglages.zones[0].jour, 31, 'les réglages de la copie, pas ceux de l\'instant');
  });

  await t.test('transfert : l\'accès à l\'ancien a expiré, la copie restée sur le disque sert encore', async () => {
    // Échu mais pas encore purgé (le tour des échéances passe chaque minute).
    s.support.acces.get('terraANC001').jusqua = new Date(Date.now() - 1000).toISOString();
    assert.equal(s.support.accesActif('terraANC001'), null);
    neuf.reglages.zones[1].jour = 20;
    const r = await appel(P, 'POST', '/api/admin/support/transferer', { de: 'terraANC001', vers: 'terraNEU002', confirmation: 'terraNEU002' }, ADMIN);
    assert.equal(r.status, 200);
    assert.equal(neuf.reglages.zones[1].jour, 26);
    // Sans copie, plus rien à transférer.
    s.support.acces.get('terraANC001').copie = null;
    const sans = await appel(P, 'POST', '/api/admin/support/transferer', { de: 'terraANC001', vers: 'terraNEU002', confirmation: 'terraNEU002' }, ADMIN);
    assert.equal(sans.status, 409);
    assert.match(sans.donnees.erreur, /aucune sauvegarde de terraANC001/);
  });

  await t.test('l\'équipe ferme l\'accès : le socle le ferme aussi, la liste l\'oublie', async () => {
    const r = await appel(P, 'POST', '/api/admin/support/acces/terraNEU002/fermer', {}, ADMIN);
    assert.deepEqual(r, { status: 200, donnees: { id: 'terraNEU002', actif: false } });
    assert.equal(neuf.service, null, 'fermé sur le socle (commande signée par la clé de session)');
    assert.equal(s.support.accesActif('terraNEU002'), null);
    assert.equal((await appel(P, 'GET', '/api/admin/support/acces', undefined, ADMIN)).donnees.acces.some(x => x.id === 'terraNEU002'), false);
    const trace = s.audit.lire({ limite: 50 }).find(x => x.action === 'support.acces.fermer' && x.cible === 'terraNEU002');
    assert.deepEqual(trace && trace.details, { raison: 'fermé par le support' });
  });

  await t.test('mot de passe de la page locale (HX3) : démasqué pour l\'équipe, gardé au coffre pour un prototype « garder » seulement', async () => {
    const id = 'terraREF003', coffre = s.atelier.coffre;
    const remettre = () => appel(P, 'POST', `/api/admin/support/acces/${id}/commande`, { action: 'motdepasse-local' }, ADMIN);
    // Rien au coffre (un socle de client) : rendu à l'équipe, rien de gardé.
    let r = await remettre();
    assert.deepEqual(r, { status: 200, donnees: { req: r.donnees.req, ok: true, motDePasse: 'nouveau-mdp-1', utilisateur: 'admin' } });
    assert.equal(coffre.resume(id), null);
    // Au coffre, mais pas marqué « garder » : toujours rien.
    coffre.ecrire(id, { code: refus.code }, 'test');
    r = await remettre();
    assert.equal(r.donnees.motDePasse, 'nouveau-mdp-2');
    assert.equal(r.donnees.coffre, undefined);
    assert.equal(coffre.resume(id).web, false);
    // Un prototype gardé : le nouveau remplace l'ancien au coffre ; l'utilisateur
    // vient du socle (« admin » s'il n'en dit rien).
    coffre.ecrire(id, { garder: true, web: { utilisateur: 'admin', motDePasse: 'ancien-mdp' } }, 'test');
    r = await remettre();
    assert.equal(r.donnees.coffre, true);
    assert.deepEqual(coffre.lire(id, 'test').web, { utilisateur: 'admin', motDePasse: 'nouveau-mdp-3' });
    refus.mdpLocal = { utilisateur: 'atelier' };
    r = await remettre();
    assert.equal(r.donnees.utilisateur, 'atelier');
    assert.deepEqual(coffre.lire(id, 'test').web, { utilisateur: 'atelier', motDePasse: 'nouveau-mdp-4' });
    // Le coffre refuse d'écrire (disque plein) : le mot de passe revient quand même.
    const ecrire = coffre.ecrire;
    coffre.ecrire = () => { throw new Error('disque plein'); };
    try { r = await remettre(); } finally { coffre.ecrire = ecrire; }
    assert.equal(r.donnees.motDePasse, 'nouveau-mdp-5');
    assert.equal(r.donnees.coffre, false);
    // Refus du socle, réponse illisible : rien au coffre ne bouge.
    refus.mdpLocal = { refuser: true };
    r = await remettre();
    assert.deepEqual([r.donnees.ok, r.donnees.motDePasse, r.donnees.coffre], [false, undefined, undefined]);
    refus.mdpLocal = { illisible: true };
    r = await remettre();
    assert.equal(r.donnees.ok, false);
    assert.match(r.donnees.erreur, /illisible/);
    assert.equal(coffre.lire(id, 'test').web.motDePasse, 'nouveau-mdp-4');
    // Une autre commande ne touche jamais au coffre ; aucun mot de passe au journal d'audit.
    r = await appel(P, 'POST', `/api/admin/support/acces/${id}/commande`, { action: 'journal' }, ADMIN);
    assert.deepEqual([r.donnees.ok, r.donnees.coffre], [true, undefined]);
    assert.equal(JSON.stringify(s.audit.lire({ limite: 500 })).includes('nouveau-mdp'), false);
    refus.mdpLocal = null;
    coffre.effacer(id, 'test');
  });
});
