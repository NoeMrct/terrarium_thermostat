'use strict';
/* Alertes de tendance : ce qui glisse avant la panne (lib/tendances.js).
   Dix jours de minutes synthétiques : un tapis qu'il faut alimenter de plus
   en plus, une zone qui décroche, un signal qui baisse, une mémoire qui fuit ;
   et une chronologie où le socle tombe hors ligne, plante et manque de
   courant de plus en plus. Un socle stable ne déclenche rien, un socle tout
   juste branché non plus.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Historique } = require('../lib/historique');
const { Evenements } = require('../lib/evenements');
const { Tendances } = require('../lib/tendances');

const JOUR = 86400;
const FIN = Date.parse('2026-12-02T12:00:00Z');
const dossierTemp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-tendances-'));

// Une minute : [epoch, t1, c1, t2, c2, d1, d2, ch1, ch2, al1, al2, rssi, mem, marche]
function minutes(degrade) {
  const pts = [];
  const fin = Math.floor(FIN / 1000);
  for (let s = fin - 10 * JOUR; s < fin; s += 60) {
    const recent = s >= fin - 3 * JOUR;
    const jour = Math.floor((s - (fin - 10 * JOUR)) / JOUR);
    const mal = degrade && recent;
    const t2 = mal ? (s % 600 < 300 ? 2850 : 2950) : 2810;          // la zone 2 décroche : ±1 °C tenu la moitié du temps
    pts.push([s, 3005, 3000, t2, 2800, 40, 30, mal ? 65 : 30, 25, 0, 0, mal ? -80 : -62,
      degrade ? 150000 - jour * 9000 - Math.floor((s % JOUR) / 100) : 150000, 1000]);
  }
  return pts;
}

test('tendances : un socle qui glisse, signalé ; un socle stable ou neuf, rien', () => {
  const d = dossierTemp();
  const historique = new Historique(d, { maintenant: () => FIN });
  const evenements = new Evenements(d, { maintenant: () => FIN });
  historique.fusionner('terraT3ND01', minutes(true));
  historique.fusionner('terraT3ND02', minutes(false));
  historique.fusionner('terraT3ND03', minutes(true).slice(-300));         // branché il y a cinq heures
  // La chronologie du premier : hors ligne de plus en plus, défauts, plantages, chutes de tension.
  let t = FIN - 13 * JOUR * 1000;
  evenements.maintenant = () => t;
  evenements.noter('terraT3ND01', 'hors ligne');
  t = FIN - 6 * JOUR * 1000;
  for (let i = 0; i < 6; i++) { t += 3600000; evenements.noter('terraT3ND01', 'hors ligne'); evenements.noter('terraT3ND01', 'en ligne'); }
  for (let i = 0; i < 3; i++) { t += 3600000; evenements.noter('terraT3ND01', 'defaut', { zone: 2 }); evenements.noter('terraT3ND01', 'retabli', { zone: 2 }); }
  for (const reset of ['WATCHDOG de tache', 'PANIQUE logicielle', 'CHUTE D\'ALIMENTATION', 'CHUTE D\'ALIMENTATION', 'mise sous tension']) {
    t += 3600000;
    evenements.noter('terraT3ND01', 'redemarrage', { reset });
  }
  const tendances = new Tendances({ historique, evenements, maintenant: () => FIN });
  const liste = tendances.calculer('terraT3ND01');
  const types = liste.map(x => x.type).sort();
  assert.deepEqual(types, ['tendance-alimentation', 'tendance-chauffe', 'tendance-defaut', 'tendance-ecart', 'tendance-horsligne', 'tendance-memoire', 'tendance-plantages', 'tendance-signal']);
  const chauffe = liste.find(x => x.type === 'tendance-chauffe');
  assert.equal(chauffe.zone, 1);
  assert.deepEqual([chauffe.avant, chauffe.apres], [30, 65]);
  assert.match(chauffe.texte, /zone 1 : il faut chauffer de plus en plus/);
  const ecart = liste.find(x => x.type === 'tendance-ecart');
  assert.equal(ecart.zone, 2);
  assert.equal(ecart.gravite, 'normale');
  assert.equal(liste.find(x => x.type === 'tendance-plantages').apres, 2, 'la mise sous tension ne compte pas');
  assert.equal(liste.find(x => x.type === 'tendance-alimentation').apres, 2);
  assert.deepEqual(tendances.calculer('terraT3ND02'), [], 'stable : rien');
  assert.deepEqual(tendances.calculer('terraT3ND03'), [], 'trop peu de mesures : rien');
  // Le cache : « pour » rend le dernier calcul ; « toutCalculer » oublie les socles disparus.
  assert.equal(tendances.pour('terraT3ND01').length, 8);
  assert.equal(tendances.toutCalculer(['terraT3ND01']), 1);
  assert.deepEqual(tendances.pour('terraT3ND02'), []);
  assert.equal(tendances.cache.has('terraT3ND02'), false);
});
