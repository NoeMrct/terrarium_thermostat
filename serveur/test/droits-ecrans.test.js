'use strict';
/* Droits par rôle sur les écrans de l'historique complet (HX4), d'un seul
   tableau : qui lit quoi, entre l'administration, le support, l'atelier, un
   jeton d'API en lecture seule, un client et personne. Et les données qui
   sortent en fichier entrent au journal d'audit, à qui les a prises.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { demarrerServeur } = require('../serveur');

const ADMIN = 'jeton-admin-droits-ecrans';
const ID = 'terraDRO001';

async function appel(port, methode, chemin, corps, jeton) {
  const r = await fetch(`http://127.0.0.1:${port}${chemin}`, {
    method: methode,
    headers: { 'Content-Type': 'application/json', ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}) },
    body: corps === undefined ? undefined : JSON.stringify(corps)
  });
  let donnees = null;
  try { donnees = await r.json(); } catch (e) { /* vide, ou un fichier */ }
  return { status: r.status, donnees };
}

// [méthode, chemin, rôles admis] — les autres reçoivent 403. Une route admise
// peut répondre 404 ou 409 (rien à lire) : c'est le droit qu'on regarde ici.
const A = 'admin', S = 'support', T = 'atelier', L = 'lecture';
const ROUTES = [
  ['GET', '/api/admin/tableau', [A, S, L]],
  ['GET', '/api/admin/socles', [A, S, L]],
  ['GET', `/api/admin/socles/${ID}/historique`, [A, S, L]],
  ['GET', `/api/admin/socles/${ID}/historique?format=csv`, [A, S, L]],
  ['GET', `/api/admin/socles/${ID}/chronologie`, [A, S, L]],
  ['GET', `/api/admin/socles/${ID}/frise`, [A, S]],
  ['GET', `/api/admin/socles/${ID}/tout`, [A, S]],
  ['GET', `/api/admin/socles/${ID}/plantages`, [A, S]],
  ['GET', '/api/admin/recherche?q=terra', [A, S]],
  ['GET', '/api/admin/flotte/historique', [A, S, L]],
  ['GET', '/api/admin/audit', [A, S]],
  ['GET', '/api/admin/suivi', [A, S]],
  ['GET', `/api/admin/suivi/${ID}/serie`, [A, S, L]],
  ['GET', `/api/admin/suivi/${ID}/bilan`, [A, S, L]],
  ['GET', `/api/admin/suivi/${ID}/entrees`, [A, S]],
  ['GET', `/api/admin/suivi/${ID}/export`, [A, S]],
  ['GET', '/api/admin/jetons', [A]],
  ['GET', '/api/admin/utilisateurs/noe', [A]],
  // Le coffre d'un socle de client : ni le support, ni l'atelier (son socle est parti).
  ['GET', `/api/atelier/socles/${ID}/secrets`, [A]]
];
// Des gestes qui agiraient pour de bon : on ne regarde que les refus.
const REFUS = [
  ['POST', `/api/admin/socles/${ID}/historique/rapatrier`, [T, L]],
  ['POST', `/api/admin/suivi/${ID}`, [T, L]],
  ['DELETE', `/api/admin/suivi/${ID}?donnees=1`, [S, T, L]],
  ['POST', '/api/admin/jetons', [S, T, L]]
];

test('droits par rôle sur les écrans de l\'historique complet ; les exports au journal d\'audit', async t => {
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-droits-'));
  t.after(() => fs.rmSync(donnees, { recursive: true, force: true }));
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: () => {}, envoyerPush: async () => {} });
  t.after(() => s.arreter());
  const P = s.port;

  // Le décor : un socle de client (Noé), suivi ; Sam au support, Alix à l'atelier ; un jeton de tableau de bord.
  assert.equal((await appel(P, 'POST', '/api/admin/appareils', { id: ID }, ADMIN)).status, 201);
  const jetons = { [A]: ADMIN };
  for (const [login, role] of [['noe', null], ['sam', 'support'], ['alix', 'atelier']]) {
    await appel(P, 'POST', '/api/admin/utilisateurs', { login, motDePasse: `mot-de-passe-${login}` }, ADMIN);
    if (role) assert.equal((await appel(P, 'POST', `/api/admin/utilisateurs/${login}/${role}`, { [role]: true }, ADMIN)).status, 200);
    jetons[role || 'client'] = (await appel(P, 'POST', '/api/session', { login, motDePasse: `mot-de-passe-${login}` })).donnees.jeton;
  }
  await appel(P, 'POST', `/api/admin/socles/${ID}/proprietaires`, { login: 'noe' }, ADMIN);
  jetons[L] = (await appel(P, 'POST', '/api/admin/jetons', { nom: 'tdb' }, ADMIN)).donnees.jeton;
  assert.equal((await appel(P, 'POST', `/api/admin/suivi/${ID}`, { note: 'droits' }, ADMIN)).status, 200);

  const ecarts = [];
  for (const [methode, chemin, admis] of ROUTES) {
    for (const role of [A, S, T, L, 'client', 'personne']) {
      const r = await appel(P, methode, chemin, undefined, jetons[role]);
      const ok = admis.includes(role) ? r.status !== 403 && r.status !== 401 : r.status === 403;
      if (!ok) ecarts.push(`${role} ${methode} ${chemin} → ${r.status}`);
    }
  }
  for (const [methode, chemin, refuses] of REFUS) {
    for (const role of refuses) {
      const r = await appel(P, methode, chemin, methode === 'GET' ? undefined : {}, jetons[role]);
      if (r.status !== 403) ecarts.push(`${role} ${methode} ${chemin} → ${r.status} (refus attendu)`);
    }
  }
  assert.deepEqual(ecarts, [], 'chaque rôle lit ce qui lui revient, et rien d\'autre');

  // Les mesures exportées en fichier (CSV, NDJSON) : au journal d'audit, à qui les a prises ;
  // la courbe affichée (JSON), non.
  const exports = s.audit.lire({ limite: 1000 }).filter(x => x.action === 'socle.historique.export' && x.cible === ID);
  assert.deepEqual(exports.map(x => x.qui).sort(), ['jeton d\'API « tdb »', 'jeton d\'administration', 'sam']);
  assert.ok(exports.every(x => x.details.format === 'csv'));
  await appel(P, 'GET', `/api/admin/socles/${ID}/historique?format=ndjson`, undefined, jetons[S]);
  await appel(P, 'GET', `/api/admin/socles/${ID}/historique`, undefined, jetons[S]);
  const parSam = s.audit.lire({ limite: 1000 }).filter(x => x.action === 'socle.historique.export' && x.qui === 'sam');
  assert.deepEqual(parSam.map(x => x.details.format).sort(), ['csv', 'ndjson']);
});
