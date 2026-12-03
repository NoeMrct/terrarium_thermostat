'use strict';
/* La sauvegarde de la machine (deploiement/machine/sauvegarder.sh et
   restaurer.sh), jouée sur un dossier de données factice : les jours passés
   archivés une seule fois (puis à nouveau s'ils changent), l'état chaque nuit,
   chaque archive relue, la restauration essayée et comparée, une archive
   abîmée repérée, la rétention, le bilan lu par la console, une archive
   complète d'avant restaurée seule.
     npm test  (bash, tar et gzip de GNU, python3) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const MACHINE = path.join(__dirname, '..', 'deploiement', 'machine');
const ID = 'terraA1B2C3';

function lancer(script, args, env) {
  const r = spawnSync('bash', [path.join(MACHINE, script), ...args], { env: { ...process.env, ...env }, encoding: 'utf8' });
  return { code: r.status, sortie: r.stdout + r.stderr };
}
function ecrire(racine, chemin, contenu) {
  const f = path.join(racine, chemin);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, contenu);
}
function fichiers(racine) {
  const l = [];
  (function parcourir(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) parcourir(f); else l.push(path.relative(racine, f));
    }
  })(racine);
  return l.sort();
}
const archives = (cible, prefixe) => fs.readdirSync(cible).filter(n => n.startsWith(prefixe) && n.endsWith('.tar.gz')).sort();
const bilan = donnees => JSON.parse(fs.readFileSync(path.join(donnees, 'etat-sauvegarde.json'), 'utf8'));
const manifeste = cible => fs.readFileSync(path.join(cible, 'jours.manifeste'), 'utf8').split('\n').filter(Boolean).map(l => l.split('\t'));

test('sauvegarde : jours archivés une fois, état chaque nuit, restauration essayée, archive abîmée repérée, rétention', () => {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), 'sauvegarde-'));
  const donnees = path.join(racine, 'donnees'), cible = path.join(racine, 'sauvegardes'), dossier = path.join(racine, 'opt');
  fs.mkdirSync(dossier);
  ecrire(donnees, `historique/${ID}/2026-11-01.ndjson.gz`, zlib.gzipSync('{"t":1}\n'));
  ecrire(donnees, `historique/${ID}/2026-12-03.ndjson`, '{"t":2}\n');
  ecrire(donnees, `suivi/${ID}/2026-11-02.ndjson.gz`, zlib.gzipSync('{"s":1}\n'));
  ecrire(donnees, 'comptes.json', '{"utilisateurs":[]}');
  ecrire(donnees, 'coffre.json', '{}');
  ecrire(donnees, 'support/demandes.json', '[]');
  ecrire(donnees, 'audit/2026-12.ndjson', '{"a":1}\n');
  const env = { DONNEES: donnees, CIBLE: cible, DOSSIER: dossier };

  // Première nuit, avec l'essai : deux jours archivés, cinq fichiers d'état, la restauration revient entière.
  let r = lancer('sauvegarder.sh', [], { ...env, ESSAI: '1', HORODATAGE: '20261201T033000Z' });
  assert.equal(r.code, 0, r.sortie);
  assert.deepEqual(archives(cible, 'jours-'), ['jours-20261201T033000Z.tar.gz']);
  assert.deepEqual(archives(cible, 'etat-'), ['etat-20261201T033000Z.tar.gz']);
  assert.equal(manifeste(cible).length, 2);
  let b = bilan(donnees);
  assert.equal(b.t, '2026-12-01T03:30:00Z');
  assert.equal(b.verifiee, true);
  assert.deepEqual([b.etat.fichiers, b.jours.nouveaux, b.jours.archives], [5, 2, 1]);
  assert.deepEqual([b.essai.ok, b.essai.ecarts, b.essai.raison], [true, 0, null]);
  assert.equal(b.bucket, null);
  assert.match(r.sortie, /restauration essayée : true/);

  // Deuxième nuit, sans essai : un jour nouveau, un jour complété après coup (rapatriement), les comptes changés.
  ecrire(donnees, `historique/${ID}/2026-11-30.ndjson.gz`, zlib.gzipSync('{"t":3}\n'));
  ecrire(donnees, `historique/${ID}/2026-11-01.ndjson.gz`, zlib.gzipSync('{"t":1}\n{"t":1.5}\n'));
  fs.utimesSync(path.join(donnees, `historique/${ID}/2026-11-01.ndjson.gz`), new Date(), new Date(Date.now() + 5000));
  ecrire(donnees, 'comptes.json', '{"utilisateurs":[{"login":"noe"}]}');
  r = lancer('sauvegarder.sh', [], { ...env, ESSAI: '0', HORODATAGE: '20261202T033000Z' });
  assert.equal(r.code, 0, r.sortie);
  assert.equal(archives(cible, 'jours-').length, 2);
  assert.equal(manifeste(cible).length, 4);
  b = bilan(donnees);
  assert.equal(b.jours.nouveaux, 2);
  assert.equal(b.essai.t, '2026-12-01T03:30:00Z', 'l\'essai de la veille est gardé');
  // Troisième nuit, rien de neuf dans les jours : pas d'archive « jours ».
  r = lancer('sauvegarder.sh', [], { ...env, ESSAI: '0', HORODATAGE: '20261203T033000Z' });
  assert.equal(r.code, 0, r.sortie);
  assert.equal(bilan(donnees).jours.archive, null);
  assert.equal(archives(cible, 'jours-').length, 2);

  // Restaurer à côté : les mêmes fichiers, le même contenu (le jour complété dans sa dernière version).
  const essai = path.join(racine, 'essai');
  r = lancer('restaurer.sh', ['--dans', essai, '--archives', cible, 'etat-20261203T033000Z.tar.gz'], { DOSSIER: dossier });
  assert.equal(r.code, 0, r.sortie);
  const attendus = fichiers(donnees).filter(f => f !== 'etat-sauvegarde.json');
  assert.deepEqual(fichiers(essai), attendus);
  for (const f of attendus) assert.ok(fs.readFileSync(path.join(essai, f)).equals(fs.readFileSync(path.join(donnees, f))), f);

  // Une archive « jours » abîmée : l'essai du dimanche le voit, la sauvegarde échoue (le service systemd aussi).
  const premiere = path.join(cible, 'jours-20261201T033000Z.tar.gz');
  fs.truncateSync(premiere, 20);
  r = lancer('sauvegarder.sh', [], { ...env, ESSAI: '1', HORODATAGE: '20261204T033000Z' });
  assert.notEqual(r.code, 0);
  b = bilan(donnees);
  assert.deepEqual([b.essai.ok, b.essai.raison], [false, 'restauration']);

  // Rétention : l'état au-delà de 14 jours, les jours au-delà de 400 (et le manifeste avec eux).
  const vieux = (n, jours) => fs.utimesSync(path.join(cible, n), new Date(Date.now() - jours * 86400000), new Date(Date.now() - jours * 86400000));
  vieux('etat-20261201T033000Z.tar.gz', 20);
  vieux('jours-20261201T033000Z.tar.gz', 401);
  r = lancer('sauvegarder.sh', [], { ...env, ESSAI: '0', HORODATAGE: '20261205T033000Z' });
  assert.equal(r.code, 0, r.sortie);
  assert.ok(!archives(cible, 'etat-').includes('etat-20261201T033000Z.tar.gz'));
  assert.deepEqual(archives(cible, 'jours-'), ['jours-20261202T033000Z.tar.gz']);
  assert.ok(manifeste(cible).every(l => l[3] === 'jours-20261202T033000Z.tar.gz'));
});

test('restauration : archive complète d\'avant restaurée seule ; archive inconnue ou absente refusée ; données introuvables', () => {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), 'restauration-'));
  const cible = path.join(racine, 'sauvegardes'), source = path.join(racine, 'source');
  fs.mkdirSync(cible);
  ecrire(source, 'comptes.json', '{}');
  spawnSync('tar', ['czf', path.join(cible, 'donnees-20261101T033000Z.tar.gz'), '-C', source, '.']);
  ecrire(cible, 'jours-20261102T033000Z.tar.gz', 'pas une archive');   // ignorée : une archive complète se restaure seule
  const essai = path.join(racine, 'essai');
  let r = lancer('restaurer.sh', ['--dans', essai, '--archives', cible, 'donnees-20261101T033000Z.tar.gz'], {});
  assert.equal(r.code, 0, r.sortie);
  assert.deepEqual(fichiers(essai), ['comptes.json']);
  r = lancer('restaurer.sh', ['--dans', essai, '--archives', cible, 'autre-chose.tar.gz'], {});
  assert.equal(r.code, 1);
  ecrire(cible, 'autre-chose.tar.gz', '');
  r = lancer('restaurer.sh', ['--dans', essai, '--archives', cible, 'autre-chose.tar.gz'], {});
  assert.equal(r.code, 2);
  r = lancer('restaurer.sh', [], {});
  assert.equal(r.code, 2);
  r = lancer('sauvegarder.sh', [], { DONNEES: path.join(racine, 'absent'), CIBLE: cible, DOSSIER: racine });
  assert.equal(r.code, 1);
  assert.match(r.sortie, /Données introuvables/);
});
