'use strict';
/* Le serveur surveillé lui-même : le bilan de la sauvegarde de la nuit (que
   sauvegarder.sh écrit dans le volume) au tableau de la console, ses alertes
   à « À regarder » (nuit manquée, restauration essayée en échec, copie dans
   le bucket ratée, bilan illisible), et /api/sante pour la surveillance
   extérieure (le nom des problèmes, 503 si l'un est urgent).
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { demarrerServeur } = require('../serveur');

const ADMIN = 'jeton-admin-sante';

async function appel(port, chemin, jeton = ADMIN) {
  const r = await fetch(`http://127.0.0.1:${port}${chemin}`, { headers: jeton ? { Authorization: `Bearer ${jeton}` } : {} });
  return { status: r.status, donnees: await r.json() };
}

test('sauvegarde de la nuit et santé du serveur', async t => {
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-sante-'));
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: () => {}, pushActif: false });
  t.after(async () => { await s.arreter(); fs.rmSync(donnees, { recursive: true, force: true }); });
  const P = s.port, bilan = path.join(donnees, 'etat-sauvegarde.json');
  // Un disque confortable, quel que soit celui de la machine qui fait tourner les tests.
  t.mock.method(fs, 'statfsSync', () => ({ blocks: 1e7, bsize: 4096, bavail: 5e6 }));
  const tableau = async () => (await appel(P, '/api/admin/tableau')).donnees;
  const alertesServeur = t0 => t0.alertes.filter(a => a.socle === null && a.type === 'sauvegarde').map(a => [a.gravite, a.texte]);
  const ilYa = h => new Date(Date.now() - h * 3600000).toISOString().replace(/\.\d+Z$/, 'Z');

  // Pas encore de sauvegarde (développement, première nuit) : rien à dire, la santé est bonne.
  let t0 = await tableau();
  assert.equal(t0.sauvegarde, null);
  assert.deepEqual(await appel(P, '/api/sante', null), { status: 200, donnees: { ok: true, urgent: false, problemes: [] } });

  // Une nuit normale : le bilan complet, l'essai du dimanche réussi, la copie faite.
  fs.writeFileSync(bilan, JSON.stringify({ version: 1, t: ilYa(3), verifiee: true, etat: { archive: 'etat-x.tar.gz', fichiers: 42, octets: 123456 },
    jours: { archive: null, nouveaux: 0, octets: 0, archives: 12, octetsTotal: 9876543 }, essai: { t: ilYa(30), ok: true, raison: null, fichiers: 400, ecarts: 0 },
    bucket: { nom: 'exotic-sauvegardes', copie: true }, libre: 1e10 }));
  t0 = await tableau();
  assert.deepEqual([t0.sauvegarde.ageH >= 2.9 && t0.sauvegarde.ageH <= 3.1, t0.sauvegarde.etat, t0.sauvegarde.jours.archives, t0.sauvegarde.essai.ok, t0.sauvegarde.bucket],
    [true, { octets: 123456, fichiers: 42 }, 12, true, { nom: 'exotic-sauvegardes', copie: true }]);
  assert.deepEqual(alertesServeur(t0), []);

  // Une nuit manquée, une copie ratée, une restauration essayée en échec : « À regarder », et /api/sante en 503.
  fs.writeFileSync(bilan, JSON.stringify({ t: ilYa(40), etat: {}, jours: {}, essai: { t: ilYa(40), ok: false, raison: 'ecarts' }, bucket: { nom: 'exotic-sauvegardes', copie: false } }));
  t0 = await tableau();
  assert.deepEqual(t0.sauvegarde.etat, { octets: 0, fichiers: 0 });
  assert.deepEqual(alertesServeur(t0).map(a => a[0]), ['urgente', 'normale', 'normale']);
  assert.match(alertesServeur(t0)[0][1], /a échoué \(ecarts\)/);
  assert.match(alertesServeur(t0)[1][1], /dernière sauvegarde il y a 40 h/);
  assert.match(alertesServeur(t0)[2][1], /bucket exotic-sauvegardes ratée/);
  assert.deepEqual(await appel(P, '/api/sante', null), { status: 503, donnees: { ok: false, urgent: true, problemes: ['sauvegarde'] } });

  // Un bilan sans détails (ancien format) : des zéros, aucun essai, pas de bucket ; un essai sauté faute de place, sans raison en échec.
  fs.writeFileSync(bilan, JSON.stringify({ t: ilYa(1), essai: { t: ilYa(1), ok: null, raison: 'place' } }));
  t0 = await tableau();
  assert.deepEqual([t0.sauvegarde.jours, t0.sauvegarde.essai.ok, t0.sauvegarde.essai.raison, t0.sauvegarde.bucket], [{ archives: 0, octetsTotal: 0, nouveaux: 0 }, null, 'place', null]);
  assert.deepEqual(alertesServeur(t0), []);
  fs.writeFileSync(bilan, JSON.stringify({ t: ilYa(1), essai: { t: ilYa(1), ok: false, raison: 7 }, bucket: { copie: true } }));
  t0 = await tableau();
  assert.deepEqual([t0.sauvegarde.essai.raison, t0.sauvegarde.bucket], [null, null]);
  assert.match(alertesServeur(t0)[0][1], /raison inconnue/);
  fs.writeFileSync(bilan, JSON.stringify({ t: ilYa(1), essai: { ok: true } }));
  assert.equal((await tableau()).sauvegarde.essai, null, 'un essai sans date ne compte pas');

  // Un bilan illisible, ou sans date : urgent.
  for (const contenu of ['{pas du json', JSON.stringify({ t: 'hier' }), 'null']) {
    fs.writeFileSync(bilan, contenu);
    t0 = await tableau();
    assert.deepEqual(t0.sauvegarde, { illisible: true }, contenu);
    assert.deepEqual(alertesServeur(t0), [['urgente', 'bilan de la sauvegarde illisible (etat-sauvegarde.json)']]);
  }
  // Le disque presque plein s'ajoute (une seule fois au nom des problèmes) ; plus urgent sans la sauvegarde.
  fs.rmSync(bilan);
  t.mock.method(fs, 'statfsSync', () => ({ blocks: 1e7, bsize: 4096, bavail: 1e5 }));
  assert.deepEqual(await appel(P, '/api/sante', null), { status: 200, donnees: { ok: false, urgent: false, problemes: ['disque'] } });
});
