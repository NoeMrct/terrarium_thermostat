'use strict';
/* Jetons d'API en lecture seule (HE4) : créés et retirés par un
   administrateur (pas le support), montrés une fois, gardés en empreinte ;
   ils lisent la flotte, ses mesures et ce que chaque socle a vécu, sans
   donnée personnelle (propriétaires comptés, chronologie du socle et du
   serveur seulement), et rien d'autre ; expirés ou retirés, refusés ; un
   jeton inconnu compte comme un essai raté ; le dernier usage est noté.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { demarrerServeur } = require('../serveur');
const { JetonsApi } = require('../lib/jetons-api');

const ADMIN = 'jeton-admin-jetons';
const ID = 'terraJET0N1';

async function appel(port, methode, chemin, corps, jeton = ADMIN) {
  const r = await fetch(`http://127.0.0.1:${port}${chemin}`, { method: methode,
    headers: { 'Content-Type': 'application/json', ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}) }, body: corps === undefined ? undefined : JSON.stringify(corps) });
  const texte = await r.text();
  let donnees = texte;
  try { donnees = JSON.parse(texte); } catch (e) { /* texte */ }
  return { status: r.status, donnees };
}

test('jetons d\'API en lecture seule', async t => {
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-jetons-'));
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: () => {}, pushActif: false });
  t.after(async () => { await s.arreter(); fs.rmSync(donnees, { recursive: true, force: true }); });
  const P = s.port;
  s.comptes.ajouterUtilisateur('noe@exemple.fr', 'mot-de-passe-noe');
  s.comptes.ajouterUtilisateur('sophie', 'mot-de-passe-sophie');
  s.comptes.definirSupport('sophie', true);
  s.comptes.ajouterAppareil(ID);
  s.comptes.attribuerSocle('noe@exemple.fr', ID);
  s.evenements.noter(ID, 'redemarrage', { raison: 'WATCHDOG' });
  s.audit.noter({ qui: 'titulaire', action: 'socle.renomme', cible: ID });   // un geste du client

  // Le support ne crée pas de jeton ; un nom est exigé, une durée bornée.
  const JS = (await appel(P, 'POST', '/api/session', { login: 'sophie', motDePasse: 'mot-de-passe-sophie' }, null)).donnees.jeton;
  assert.equal((await appel(P, 'POST', '/api/admin/jetons', { nom: 'Grafana' }, JS)).status, 403);
  assert.equal((await appel(P, 'POST', '/api/admin/jetons', { nom: '  ' })).status, 400);
  assert.equal((await appel(P, 'POST', '/api/admin/jetons', { nom: 'Grafana', jours: 0 })).status, 400);
  assert.equal((await appel(P, 'POST', '/api/admin/jetons', { nom: 'Grafana', jours: 'deux' })).status, 400);
  // Un jeton sans fin, un autre pour un jour : montrés une fois, gardés en empreinte, notés au journal.
  const r1 = await appel(P, 'POST', '/api/admin/jetons', { nom: 'Grafana\tdu bureau', jours: '' });
  assert.equal(r1.status, 201);
  assert.match(r1.donnees.jeton, /^trl_[0-9a-f]{48}$/);
  assert.deepEqual([r1.donnees.nom, r1.donnees.expire, r1.donnees.vu, r1.donnees.appels, r1.donnees.par], ['Grafana du bureau', null, null, 0, 'jeton d\'administration']);
  const r2 = (await appel(P, 'POST', '/api/admin/jetons', { nom: 'Domotique', jours: 1 })).donnees;
  assert.ok(Date.parse(r2.expire) > Date.now());
  const fichier = fs.readFileSync(path.join(donnees, 'jetons-api.json'), 'utf8');
  assert.ok(!fichier.includes(r1.donnees.jeton) && fichier.includes('empreinte'));
  const liste = (await appel(P, 'GET', '/api/admin/jetons')).donnees.jetons;
  assert.deepEqual(liste.map(j => j.nom), ['Grafana du bureau', 'Domotique']);
  assert.ok(liste.every(j => !('empreinte' in j) && !('jeton' in j)));
  const journal = s.audit.lire({ limite: 20 }).map(e => e.action);
  assert.ok(journal.includes('jeton.cree'));

  // Ce qu'il lit : la flotte, les mesures, ce que le socle a vécu — sans adresse de propriétaire.
  const J = r1.donnees.jeton;
  assert.equal((await appel(P, 'GET', '/api/admin/moi', undefined, J)).donnees.role, 'lecture');
  assert.equal((await appel(P, 'GET', '/api/admin/tableau', undefined, J)).status, 200);
  const socles = (await appel(P, 'GET', '/api/admin/socles', undefined, J)).donnees.socles;
  assert.equal(socles.find(x => x.id === ID).proprietaires, 1);
  assert.deepEqual((await appel(P, 'GET', '/api/admin/socles', undefined, ADMIN)).donnees.socles.find(x => x.id === ID).proprietaires, ['noe@exemple.fr']);
  for (const c of [`/api/admin/socles/${ID}/historique`, '/api/admin/mises-a-jour', '/api/admin/flotte/historique']) assert.equal((await appel(P, 'GET', c, undefined, J)).status, 200, c);
  const chrono = (await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie`, undefined, J)).donnees.elements;
  assert.ok(chrono.length && chrono.every(e => ['socle', 'serveur'].includes(e.source)), JSON.stringify(chrono));
  assert.ok((await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie`, undefined, ADMIN)).donnees.elements.some(e => e.source === 'client'));
  assert.deepEqual((await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?sources=client`, undefined, J)).donnees.elements, []);
  assert.ok((await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?sources=socle,client`, undefined, J)).donnees.elements.every(e => e.source === 'socle'));
  const bilan = await appel(P, 'GET', `/api/admin/suivi/${ID}/bilan`, undefined, J);   // ouvert ; ce socle n'est simplement pas suivi
  assert.deepEqual([bilan.status, bilan.donnees.droits], [404, undefined]);
  // … et rien d'autre : comptes, fiche (adresses), coffre, journal, écritures, atelier, application.
  for (const [m, c] of [['GET', '/api/admin/utilisateurs'], ['GET', `/api/admin/socles/${ID}`], ['GET', '/api/admin/audit'], ['GET', '/api/admin/jetons'],
    ['GET', `/api/admin/socles/${ID}/tout`], ['POST', `/api/admin/socles/${ID}/historique/rapatrier`], ['DELETE', `/api/admin/jetons/${r2.id}`]]) {
    const r = await appel(P, m, c, undefined, J);
    assert.deepEqual([r.status, r.donnees.droits], [403, 'lecture'], `${m} ${c}`);
  }
  assert.equal((await appel(P, 'GET', '/api/atelier/registre', undefined, J)).status, 403);
  assert.equal((await appel(P, 'GET', '/api/moi', undefined, J)).status, 401);
  // L'usage est noté.
  const vu = (await appel(P, 'GET', '/api/admin/jetons')).donnees.jetons.find(j => j.id === r1.donnees.id);
  assert.ok(vu.vu && vu.appels >= 10);

  // Retiré : refusé, noté ; un identifiant inconnu : 404 ; un jeton inconnu de la bonne forme compte comme un essai raté.
  assert.deepEqual((await appel(P, 'DELETE', `/api/admin/jetons/${r1.donnees.id}`)).donnees, { ok: true });
  assert.equal((await appel(P, 'GET', '/api/admin/tableau', undefined, J)).status, 403);
  assert.equal((await appel(P, 'DELETE', `/api/admin/jetons/${r1.donnees.id}`)).status, 404);
  assert.ok(s.audit.lire({ limite: 20 }).some(e => e.action === 'jeton.revoque'));
  assert.equal((await appel(P, 'GET', '/api/admin/tableau', undefined, 'trl_pas-de-la-bonne-forme')).status, 403);
});

test('jetons d\'API : expiration, relecture après un redémarrage, fichier abîmé, dernier usage écrit au plus une fois par heure', () => {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-jetons-unit-'));
  let maintenant = Date.parse('2026-12-03T10:00:00Z');
  const j = new JetonsApi(dossier, { maintenant: () => maintenant });
  const a = j.creer({ nom: 'Domotique', jours: 2, par: 'admin' });
  const b = j.creer({ nom: 'Grafana' });
  assert.equal(j.authentifier(a.jeton).nom, 'Domotique');
  const ecrit = () => JSON.parse(fs.readFileSync(path.join(dossier, 'jetons-api.json'), 'utf8')).jetons.find(x => x.id === a.id).appels;
  assert.equal(ecrit(), 1);
  maintenant += 60000;
  j.authentifier(a.jeton);
  assert.equal(ecrit(), 1, 'moins d\'une heure : pas réécrit');
  maintenant += 3600000;
  j.authentifier(a.jeton);
  assert.equal(ecrit(), 3);
  // Relu après un redémarrage ; expiré au bout de deux jours ; un autre jeton toujours bon.
  const relu = new JetonsApi(dossier, { maintenant: () => maintenant });
  assert.equal(relu.lister().length, 2);
  maintenant += 2 * 86400000;
  assert.equal(relu.authentifier(a.jeton), null);
  assert.equal(relu.authentifier(b.jeton).nom, 'Grafana');
  assert.equal(relu.authentifier('trl_' + '0'.repeat(48)), null);
  assert.equal(relu.authentifier(42), null);
  assert.equal(relu.revoquer('inconnu'), null);
  assert.equal(JetonsApi.estJetonApi(null), false);
  // Un fichier d'un autre format : on repart de zéro.
  fs.writeFileSync(path.join(dossier, 'jetons-api.json'), JSON.stringify({ v: 2, jetons: 'x' }));
  assert.deepEqual(new JetonsApi(dossier).lister(), []);
  fs.writeFileSync(path.join(dossier, 'jetons-api.json'), 'null');
  assert.deepEqual(new JetonsApi(dossier).lister(), []);
  assert.throws(() => j.creer({ nom: 42 }), /nom/);
});
