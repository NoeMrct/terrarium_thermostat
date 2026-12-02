'use strict';
/* Routes de la console et de l'API, dans leurs recoins : rapports (fichier qui
   disparaît, tri), alertes de tendance et disque presque plein au tableau,
   « tout exporter » qui attend le client lent ou s'interrompt, fiche d'un
   socle avec ses demandes, détacher l'un de deux propriétaires, fiche d'un
   compte et ses socles, routes inconnues ; côté API : export de l'historique
   interrompu, clés d'accès retirées, fichiers de la console illisibles,
   application servie par le serveur (et rien hors de son dossier).
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { demarrerServeur } = require('../serveur');

const ADMIN = 'jeton-console-routes';
const dossierTemp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-routes-'));

async function appel(port, methode, chemin, corps, jeton, entetes = {}) {
  const r = await fetch(`http://127.0.0.1:${port}${chemin}`, {
    method: methode, redirect: 'manual',
    headers: { 'Content-Type': 'application/json', ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}), ...entetes },
    body: corps === undefined ? undefined : JSON.stringify(corps)
  });
  const texte = await r.text();
  let donnees = null;
  try { donnees = JSON.parse(texte); } catch (e) { /* texte brut */ }
  return { status: r.status, donnees, texte, entetes: r.headers };
}

// Une réponse HTTP de banc : ce qui est écrit, et un client lent (drain) ou en panne.
function fausseReponse({ lent = false, panne = false } = {}) {
  const r = new EventEmitter();
  Object.assign(r, { morceaux: [], fin: false, detruite: null, destroyed: false, entete: null });
  r.writeHead = (code, entetes) => { r.entete = { code, entetes }; };
  r.write = x => {
    if (panne) throw new Error('connexion coupée');
    r.morceaux.push(String(x));
    if (lent) { setImmediate(() => r.emit('drain')); return false; }
    return true;
  };
  r.end = () => { r.fin = true; };
  r.destroy = e => { r.detruite = e; r.destroyed = true; };
  return r;
}

test('console et API : les chemins de traverse', async t => {
  const donnees = dossierTemp();
  const journal = [];
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: m => journal.push(m), pushActif: false, app: path.join(__dirname, '..', '..', 'app') });
  const P = s.port;
  t.after(() => s.arreter());
  const ID = 'terraR0U7E5';

  await t.test('rapports : triés du plus récent au plus ancien, un fichier disparu ignoré', async () => {
    const d = path.join(donnees, 'rapports');
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, '2026-11-01T10-00-00-000Z-noe.txt'), 'un');
    fs.writeFileSync(path.join(d, '2026-11-02T10-00-00-000Z-noe.txt'), 'deux');
    fs.symlinkSync(path.join(d, 'absent.txt'), path.join(d, '2026-11-03T10-00-00-000Z-lien_casse.txt'));
    const r = (await appel(P, 'GET', '/api/admin/rapports', undefined, ADMIN)).donnees.rapports;
    assert.deepEqual(r.map(x => x.nom), ['2026-11-02T10-00-00-000Z-noe.txt', '2026-11-01T10-00-00-000Z-noe.txt']);
    const tab = (await appel(P, 'GET', '/api/admin/tableau', undefined, ADMIN)).donnees;
    assert.equal(tab.rapports.total, 2);
    assert.equal(tab.rapports.semaine, 0, 'de novembre : plus de sept jours');
  });

  await t.test('tableau : une tendance et le disque presque plein à « À regarder »', async () => {
    s.comptes.ajouterAppareil(ID);
    s.tendances.cache.set(ID, { t: Date.now(), liste: [{ type: 'tendance-signal', gravite: 'faible', texte: 'signal Wi-Fi en baisse' }] });
    const statfs = fs.statfsSync;
    try {
      fs.statfsSync = () => ({ blocks: 1000, bsize: 1048576, bavail: 500 });          // 500 Mo libres sur 1 000
      let al = (await appel(P, 'GET', '/api/admin/tableau', undefined, ADMIN)).donnees.alertes;
      assert.ok(al.some(a => a.socle === ID && a.tendance && a.texte === 'signal Wi-Fi en baisse'));
      assert.equal(al.find(a => a.type === 'disque').gravite, 'normale');
      fs.statfsSync = () => ({ blocks: 1000, bsize: 1048576, bavail: 100 });          // 100 Mo : urgent
      al = (await appel(P, 'GET', '/api/admin/tableau', undefined, ADMIN)).donnees.alertes;
      assert.equal(al.find(a => a.type === 'disque').gravite, 'urgente');
      assert.match(al.find(a => a.type === 'disque').texte, /100 Mo libres sur 1 Go \(10 %\)/);
      fs.statfsSync = () => { throw new Error('statfs indisponible'); };
      const tab = (await appel(P, 'GET', '/api/admin/tableau', undefined, ADMIN)).donnees;
      assert.equal(tab.disque, null, 'sans statfs : rien d\'inventé');
      assert.equal(tab.alertes.some(a => a.type === 'disque'), false);
    } finally { fs.statfsSync = statfs; }
  });

  await t.test('tout exporter : un client lent attendu, une coupure dite au journal', async () => {
    // Assez de minutes pour dépasser 64 Ko par écriture.
    const debut = Math.floor(Date.now() / 1000) - 3 * 86400;
    const pts = [];
    for (let i = 0; i < 2000; i++) pts.push([debut + i * 60, 2500, 2600, 2400, 2500, 10, 20, 5, 0, 0, 0, -60, 150000, 1000 + i]);
    s.historique.fusionner(ID, pts);
    const lent = fausseReponse({ lent: true });
    await s.api.admin.exporterTout(lent, ID);
    assert.equal(lent.fin, true);
    assert.ok(lent.morceaux.length >= 2, 'écrit par morceaux');
    assert.equal(lent.morceaux.join('').split('\n').filter(l => l.includes('"partie":"minute"')).length, 2000);
    const coupee = fausseReponse({ panne: true });
    await s.api.admin.exporterTout(coupee, ID);
    assert.match(coupee.detruite.message, /connexion coupée/);
    assert.ok(journal.some(m => m === `export complet de ${ID} interrompu (connexion coupée)`));
    // L'export de l'historique (API) : le même client lent, la même coupure.
    const lent2 = fausseReponse({ lent: true });
    await s.api.exporterHistorique(lent2, ID, debut, debut + 2000 * 60, 60, 'ndjson');
    assert.equal(lent2.fin, true);
    const coupee2 = fausseReponse({ panne: true });
    await s.api.exporterHistorique(coupee2, ID, debut, debut + 2000 * 60, 60, 'csv');
    assert.ok(coupee2.detruite);
    assert.ok(journal.some(m => m === `historique : export de ${ID} interrompu (connexion coupée)`));
  });

  await t.test('fiche d\'un socle avec ses demandes ; détacher l\'un de deux propriétaires', async () => {
    for (const login of ['noe@exemple.fr', 'emma@exemple.fr']) {
      await appel(P, 'POST', '/api/admin/utilisateurs', { login, motDePasse: 'mot-de-passe-long' }, ADMIN);
      await appel(P, 'POST', `/api/admin/socles/${ID}/proprietaires`, { login }, ADMIN);
    }
    const dm = s.support.creerDemande({ socle: ID, compte: 'noe@exemple.fr', texte: 'La zone 2 ne chauffe plus', de: 'client' });
    const fiche = (await appel(P, 'GET', `/api/admin/socles/${ID}`, undefined, ADMIN)).donnees;
    assert.deepEqual(fiche.demandes.map(d => d.n), [dm.n]);
    const det = await appel(P, 'DELETE', `/api/admin/socles/${ID}/proprietaires/${encodeURIComponent('emma@exemple.fr')}`, undefined, ADMIN);
    assert.deepEqual(det.donnees.proprietaires, ['noe@exemple.fr'], 'le propriétaire qui reste');
  });

  await t.test('fiche d\'un compte avec ses socles ; détacher un socle d\'un compte ; routes inconnues', async () => {
    const u = (await appel(P, 'GET', `/api/admin/utilisateurs/${encodeURIComponent('noe@exemple.fr')}`, undefined, ADMIN)).donnees;
    assert.deepEqual(u.soclesDetail.map(x => x.id), [ID]);
    assert.equal((await appel(P, 'DELETE', `/api/admin/utilisateurs/${encodeURIComponent('noe@exemple.fr')}/socles/${ID}`, undefined, ADMIN)).donnees.ok, true);
    assert.deepEqual(s.comptes.utilisateur('noe@exemple.fr').socles, []);
    assert.ok(s.audit.lire({ filtre: e => e.action === 'socle.detacher' && e.cible === ID }).length >= 2);
    assert.equal((await appel(P, 'PUT', `/api/admin/utilisateurs/${encodeURIComponent('noe@exemple.fr')}/cles/abcdefghijklmnop`, {}, ADMIN)).status, 404);
    const r = await appel(P, 'GET', '/api/admin/n-existe-pas', undefined, ADMIN);
    assert.equal(r.status, 404);
    assert.equal(r.donnees.erreur, 'route inconnue');
  });

  await t.test('clés d\'accès : la liste en tient compte à l\'inscription, une clé se retire', async () => {
    const sess = (await appel(P, 'POST', '/api/session', { login: 'emma@exemple.fr', motDePasse: 'mot-de-passe-long' })).donnees.jeton;
    s.comptes.ajouterCle('emma@exemple.fr', { id: 'CLEdEssai_0123456789', jwk: { kty: 'EC' }, alg: -7, nom: 'Téléphone d\'Emma' });
    const opt = (await appel(P, 'POST', '/api/cles/options-creation', {}, sess, { Origin: 'http://localhost' })).donnees;
    assert.deepEqual(opt.excludeCredentials, [{ type: 'public-key', id: 'CLEdEssai_0123456789' }], 'la clé déjà là n\'est pas réinscrite');
    let r = await appel(P, 'DELETE', '/api/cles/CLEdEssai_0123456789', undefined, sess);
    assert.equal(r.donnees.retiree, true);
    assert.ok(s.audit.lire({ filtre: e => e.action === 'compte.cle.retirer' }).some(e => e.details.nom === 'Téléphone d\'Emma'));
    r = await appel(P, 'DELETE', '/api/cles/CLEdEssai_0123456789', undefined, sess);
    assert.equal(r.donnees.retiree, false, 'déjà retirée');
  });

  await t.test('fichiers de la console : illisible sur le disque, 404', async () => {
    const lire = fs.readFile;
    try {
      fs.readFile = (f, cb) => cb(new Error('EACCES'));
      const r = await appel(P, 'GET', '/console/console.js');
      assert.equal(r.status, 404);
    } finally { fs.readFile = lire; }
    assert.equal((await appel(P, 'GET', '/console/inconnu.js')).status, 404);
  });

  await t.test('l\'application servie par le serveur (SERVIR_APP=1), rien hors de son dossier', async () => {
    let r = await appel(P, 'GET', '/');
    assert.equal(r.status, 200);
    assert.match(r.entetes.get('content-type'), /text\/html/);
    assert.equal(r.entetes.get('cache-control'), 'no-cache', 'la page : toujours revérifiée');
    r = await appel(P, 'GET', '/sw.js');
    assert.equal(r.entetes.get('cache-control'), 'no-cache', 'l\'agent de service aussi');
    r = await appel(P, 'GET', '/app.js');
    assert.equal(r.entetes.get('cache-control'), 'public, max-age=3600');
    assert.match(r.entetes.get('content-type'), /javascript/);
    r = await appel(P, 'GET', '/icones/n-existe-pas.png');
    assert.equal(r.status, 404);
    r = await appel(P, 'GET', '/..%2f..%2fserveur%2fserveur.js');
    assert.equal(r.status, 403, 'pas de sortie du dossier de l\'application');
    r = await appel(P, 'GET', '/console');
    assert.equal(r.status, 301);
  });
});
