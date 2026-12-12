'use strict';
/* L'historique dans ses cas limites : valeurs illisibles, fichiers absents,
   abîmés ou en double, export CSV d'un point incomplet, lecture au pas
   large plafonnée, fusion et compression qui tombent sur un dossier à la
   place d'un fichier, place prise sur le disque, effacements refusés.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { Historique, ligneCsv } = require('../lib/historique');

const ID = 'terraH1ST01';
function banc(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-historique-branches-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const dir = path.join(d, 'historique', ID);
  fs.mkdirSync(dir, { recursive: true });
  return { d, dir, h: new Historique(d) };
}
const S0 = Math.floor(Date.parse('2026-11-18T10:00:00Z') / 1000);
const ligne = (e, t1 = 3000) => JSON.stringify([e, t1, 3000, 2600, 2600]);

test('historique : valeurs et fichiers illisibles, jours en double, CSV d\'un point incomplet', t => {
  const { dir, h } = banc(t);
  h.noterSante(ID, { rssi: 'fort', heap: '', uptime: '12' });
  assert.deepEqual(h.courant[ID].sante, { rssi: null, heap: null, up: 12 });
  h.noterSante('pas-un-socle', {});
  h.noterSante(ID, 'pas un objet');
  h.ecrire(ID, S0);
  assert.deepEqual(fs.readdirSync(dir), [], 'santé seule, sans zone : rien d\'écrit');
  // Un même jour compressé et en clair, une minute en double ; une ligne abîmée ; un fichier étranger.
  fs.writeFileSync(path.join(dir, '2026-11-18.ndjson.gz'), zlib.gzipSync(ligne(S0) + '\n' + ligne(S0 + 60) + '\n'));
  fs.writeFileSync(path.join(dir, '2026-11-18.ndjson'), [ligne(S0 + 61, 2900), 'pas du JSON', ligne(S0 + 120)].join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'pas un jour');
  fs.writeFileSync(path.join(dir, '2026-11-17.ndjson.gz'), 'pas une archive');
  assert.deepEqual(h.jours(ID).map(j => [j.jour, j.fichiers.map(f => path.basename(f))]),
    [['2026-11-17', ['2026-11-17.ndjson.gz']], ['2026-11-18', ['2026-11-18.ndjson.gz', '2026-11-18.ndjson']]]);
  assert.deepEqual(h.lire(ID, S0 - 86400, S0 + 3600, 1).map(p => p[0]), [S0, S0 + 60, S0 + 120], 'la minute en double une fois, l\'archive d\'abord');
  assert.deepEqual(h.pointsDuJour([path.join(dir, 'disparu.ndjson'), path.join(dir, 'parti.ndjson')]), []);
  assert.deepEqual(h.jours('pas-un-socle'), []);
  // CSV : températures absentes, code d'alerte inconnu.
  const csv = ligneCsv([S0, 3000, 3000, null, null, 10, 0, 50, 0, 7, 0, -60, 120000, 3600]).split(';');
  assert.deepEqual([csv[4], csv[5], csv[10]], ['', '', '7']);
});

test('historique : la chauffe d\'une zone court jusqu\'au point écrit par l\'autre', t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-historique-chauffe-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  let maintenant = S0 * 1000;
  const h = new Historique(d, { maintenant: () => maintenant });
  h.noterZone(ID, 0, { temp: 29, consigne: 30, chauffe: '1' });
  maintenant += 30000;
  h.noterZone(ID, 1, { temp: 26, consigne: 26, chauffe: '0' });
  maintenant += 31000;
  h.noterZone(ID, 1, { temp: 26, consigne: 26, chauffe: '0' });
  const p = h.lire(ID, S0 - 60, S0 + 120, 1).at(-1);
  assert.deepEqual([p[7], p[8]], [100, 0], 'zone 1 alimentée toute la minute, sans nouveau message d\'elle');
});

test('historique : lecture au pas large plafonnée, fusion et compression contrariées, place, effacement', async t => {
  const { d, dir, h } = banc(t);
  fs.writeFileSync(path.join(dir, '2026-11-18.ndjson'), Array.from({ length: 30 }, (_, i) => ligne(S0 + i * 60)).join('\n') + '\n');
  const info = {};
  assert.equal(h.lire(ID, S0, S0 + 1800, 300, 2, info).length, 2);
  assert.equal(info.tronque, true);
  assert.equal(h.fusionner('pas-un-socle', []), 0);
  assert.equal(h.fusionner(ID, 'pas une liste'), 0);
  // Le jour compressé et, à côté, un « fichier » en clair qui est un dossier : la fusion
  // réécrit l'archive ; le dossier, qu'elle ne peut pas effacer, reste là.
  fs.writeFileSync(path.join(dir, '2026-11-19.ndjson.gz'), zlib.gzipSync(ligne(S0 + 86400) + '\n'));
  fs.mkdirSync(path.join(dir, '2026-11-19.ndjson'));
  assert.equal(h.fusionner(ID, [[S0 + 86460, 3000, 3000, 2600, 2600]]), 1);
  assert.equal(zlib.gunzipSync(fs.readFileSync(path.join(dir, '2026-11-19.ndjson.gz'))).toString().trim().split('\n').length, 2);
  assert.ok(fs.statSync(path.join(dir, '2026-11-19.ndjson')).isDirectory());
  // Compression : un jour déjà compressé passe ; un jour illisible est réessayé plus tard.
  const d2 = banc(t);
  fs.writeFileSync(path.join(d2.dir, '2026-11-10.ndjson.gz'), zlib.gzipSync(ligne(S0 - 8 * 86400) + '\n'));
  fs.mkdirSync(path.join(d2.dir, '2026-11-11.ndjson'));
  assert.equal(await d2.h.compresser(Date.parse('2026-11-20T12:00:00Z')), 0);
  // Place prise : tous les socles ; un fichier disparu ne compte pas.
  fs.symlinkSync(path.join(dir, 'parti.ndjson'), path.join(dir, '2026-11-20.ndjson'));
  assert.ok(h.octets() > 0);
  assert.equal(h.octets(), h.octets(ID));
  assert.deepEqual([h.supprimer(undefined), h.supprimer('terraAUCUN1')], [false, false]);
  fs.rmSync(path.join(d, 'historique'), { recursive: true });
  assert.deepEqual(h.socles(), []);
});
