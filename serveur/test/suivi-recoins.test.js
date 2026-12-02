'use strict';
/* Suivi complet d'un socle, dans ses recoins : commande par sujet simple
   (Home Assistant), étapes d'une mise à jour en direct et dans la santé,
   redémarrage annoncé par le relevé puis par la santé (une seule entrée, la
   raison complétée), résumé de plantage gardé une fois, compteurs de sondes
   repartis de zéro, série fine lue dans les entrées brutes, pente de mémoire
   sur trois jours, socles arrêtés dans la liste, compression en panne dite
   au journal, directs trop nombreux refusés, santé retenue rejouée après un
   redémarrage, battement du direct.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { Suivi } = require('../lib/suivi');
const { demarrerServeur } = require('../serveur');

const ID = 'terraSUIV12';
const dossierTemp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-suivi-recoins-'));

test('suivi : commandes, mises à jour, redémarrages, plantages, compteurs, série fine', async () => {
  const d = dossierTemp();
  let t = Date.parse('2026-12-01T08:00:00Z');
  const journal = [];
  const s = new Suivi(d, { maintenant: () => t, journal: m => journal.push(m), compresser: false });
  s.commencer(ID, { par: 'noe', source: 'banc' });
  const sante = plus => s.surTrafic(ID, 'sante', JSON.stringify({ version: '3.6.0', proto: 4, rssi: -60, heap: 180000, heapMin: 150000, ...plus }), { role: 'appareil' });
  const releve = plus => s.surTrafic(ID, 'suivi', JSON.stringify({ t: Math.round(t / 1000), rssi: -60, heap: 180000, zones: [{ temp: 30, consigne: 30, chauffe: 1, demande: 40 }], ...plus }), { role: 'appareil' });

  // Home Assistant commande par un sujet simple : gardé comme une commande.
  s.surTrafic(ID, 'zone1/consigne/set', '28.5', { login: 'maison' });
  s.surTrafic(ID, 'zone2/consigne/set', '27', {});
  // Une réponse refusée par le socle.
  s.surTrafic(ID, 'reponse', JSON.stringify({ req: 'x', ok: false, erreur: 'jeton invalide' }), { role: 'appareil' });
  // Une mise à jour en direct : une entrée par étape, pas par pour-cent.
  for (const etat of ['telechargement', 'telechargement', 'verification', '']) {
    t += 1000;
    s.surTrafic(ID, 'maj', JSON.stringify({ etat, version: '3.6.1', detail: 'x'.repeat(200) }), { role: 'appareil' });
  }
  // La santé : compteurs, plantage (une fois), mise à jour (au changement seulement).
  t += 1000;
  sante({ uptime: 5000, cpt: { sondes: [3, 1], boucleMaxMs: 40 }, maj: { etape: 'validee', version: '3.6.0' } });
  t += 60000;
  sante({ uptime: 5060, cpt: { sondes: [5, 0], boucleMaxMs: 25 }, plantage: 'loopTask PC 0x400d1234', maj: { etape: 'validee', version: '3.6.0' } });
  t += 60000;
  sante({ uptime: 5120, cpt: { sondes: [6], boucleMaxMs: 60 }, plantage: 'loopTask PC 0x400d1234', maj: { etape: 'echec', version: '3.6.2', detail: 'y'.repeat(200) } });
  t += 60000;
  sante({ uptime: 5180, maj: 'illisible' });
  // Un redémarrage annoncé par le relevé (durée de marche qui recule), puis par la santé.
  t += 60000;
  releve({ up: 30 });
  t += 5000;
  sante({ uptime: 35, reset: 'WATCHDOG', cpt: { sondes: [1, 1] } });
  // Un second, annoncé par la santé d'abord puis par le relevé (une seule entrée).
  t += 120000;
  sante({ uptime: 1, reset: 'PANIQUE', version: '3.6.0' });
  t += 3000;
  releve({ up: 3 });
  t += 60000;
  s.tourner();
  const jour = s.jours(ID).pop();
  assert.equal(jour.commandes.parAction.set, 2, 'les sujets simples comptés comme commandes');
  assert.equal(jour.commandes.refusees, 1);
  assert.deepEqual(jour.maj.filter(m => m.source === 'direct').map(m => m.etape), ['telechargement', 'verification']);
  assert.ok(jour.maj.every(m => !m.detail || m.detail.length <= 120));
  assert.deepEqual(jour.maj.filter(m => m.source === 'sante').map(m => `${m.etape} ${m.version}`), ['echec 3.6.2']);
  assert.equal(jour.plantages.length, 1, 'le même plantage, une fois');
  assert.ok(jour.redemarrages.length >= 2);
  assert.equal(jour.redemarrages.find(r => r.marcheS === 5180).raison, 'WATCHDOG', 'la raison, complétée par la santé qui suit');
  assert.equal(jour.boucleMaxMs, 60);
  // Le bilan : une mise à jour en échec parmi les étapes notées.
  const maj = s.bilan(ID, { de: 0, a: t }).controles.find(c => c.cle === 'maj');
  assert.deepEqual([maj.valeur, maj.ok], [1, false]);
  // La série fine (pas de 5 s) se lit dans les entrées brutes.
  const serie = await s.serie(ID, { de: t - 3600000, a: t, pasS: 5 });
  assert.equal(serie.pasS, 5);
  assert.ok(serie.points.length >= 2);
});

test('suivi : pente de la mémoire sur trois jours, socles arrêtés listés, compression en panne', async () => {
  const d = dossierTemp();
  let t = Date.parse('2026-11-20T12:00:00Z');
  const journal = [];
  const s = new Suivi(d, { maintenant: () => t, journal: m => journal.push(m), compresser: true });
  s.commencer(ID, { par: 'noe' });
  for (let j = 0; j < 4; j++) {
    for (let m = 0; m < 30; m++) {
      s.surTrafic(ID, 'sante', JSON.stringify({ version: '3.6.0', proto: 4, uptime: 100000 + j * 86400 + m * 60, rssi: -60, heap: 200000 - j * 5000, heapMin: 150000 }), { role: 'appareil' });
      t += 60000;
    }
    t += 86400000 - 30 * 60000;
    s.tourner();
  }
  const b = s.bilan(ID, { de: 0, a: t });
  const fuite = b.controles.find(c => c.cle === 'fuite');
  assert.ok(fuite.valeur < -500, `pente ${fuite.valeur} octets/jour`);
  assert.equal(fuite.ok, false, 'une fuite de 5 Ko par jour est signalée');
  // Un socle arrêté dont il reste des jours : dans la liste, marqué arrêté.
  s.commencer('terraAUTRE1', { par: 'noe' });
  s.commencer('terraARRET1', { par: 'noe' });
  s.surTrafic('terraARRET1', 'sante', JSON.stringify({ uptime: 10 }), { role: 'appareil' });
  t += 60000;
  s.tourner();
  s.arreter('terraARRET1', { par: 'noe' });
  const liste = s.liste();
  assert.ok(liste.some(x => x.id === 'terraARRET1' && x.arrete && x.jours > 0));
  assert.ok(liste.some(x => x.id === ID && !x.arrete));
  assert.deepEqual(liste.filter(x => !x.arrete).map(x => x.id), ['terraAUTRE1', ID], 'les suivis par identifiant');
  // La compression des jours passés en panne : dite au journal, le suivi continue.
  s.compresserAnciens = async () => { throw new Error('disque plein'); };
  s.compressionEnCours = false;
  s.tourner();
  await new Promise(r => setImmediate(r));
  assert.ok(journal.includes('suivi : compression : disque plein'));
});

test('suivi : directs trop nombreux refusés', async t => {
  const donnees = dossierTemp();
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: 'jeton-flux', journal: () => {}, pushActif: false });
  t.after(() => s.arreter());
  s.suivi.commencer(ID, { par: 'noe' });
  s.suivi.maxFlux = 1;
  const ctrl = new AbortController();
  const premier = await fetch(`http://127.0.0.1:${s.port}/api/admin/suivi/${ID}/flux`, { headers: { Authorization: 'Bearer jeton-flux' }, signal: ctrl.signal });
  assert.equal(premier.status, 200);
  const second = await fetch(`http://127.0.0.1:${s.port}/api/admin/suivi/${ID}/flux`, { headers: { Authorization: 'Bearer jeton-flux' } });
  assert.equal(second.status, 503);
  assert.equal(second.headers.get('retry-after'), '30');
  assert.match((await second.json()).erreur, /trop de directs/);
  ctrl.abort();
  await premier.body.cancel().catch(() => {});
});

test('suivi : la santé retenue rejouée après un redémarrage ne fausse ni sa raison, ni les compteurs', () => {
  const d = dossierTemp();
  let t = Date.parse('2026-12-01T08:00:00Z');
  const s = new Suivi(d, { maintenant: () => t, compresser: false });
  s.commencer(ID, { par: 'noe' });
  const avant = JSON.stringify({ version: '3.6.0', proto: 4, uptime: 5180, reset: 'POWERON', rssi: -60, heap: 180000, cpt: { wifiReco: 4, sondes: [2, 0] } });
  s.surTrafic(ID, 'sante', avant, { role: 'appareil', retenu: true });
  // Il redémarre : le relevé (toutes les 5 s) l'annonce le premier.
  t += 30000;
  s.surTrafic(ID, 'suivi', JSON.stringify({ t: Math.round(t / 1000), up: 12, rssi: -61, heap: 181000, zones: [] }), { role: 'appareil' });
  // Le pont amont se reconnecte : la santé retenue d'avant le redémarrage, redonnée telle quelle.
  t += 2000;
  s.surTrafic(ID, 'sante', avant, { role: 'appareil', retenu: true });
  // Puis la santé du nouveau démarrage.
  t += 40000;
  s.surTrafic(ID, 'sante', JSON.stringify({ version: '3.6.0', proto: 4, uptime: 54, reset: 'WATCHDOG', rssi: -60, heap: 182000, cpt: { wifiReco: 1, sondes: [0, 0] } }), { role: 'appareil', retenu: true });
  t += 60000;
  s.tourner();
  const jour = s.jours(ID).pop();
  assert.deepEqual(jour.redemarrages.map(x => [x.marcheS, x.raison]), [[5180, 'WATCHDOG']], 'un redémarrage, et sa vraie raison');
  assert.equal(jour.compteurs.wifiReco, 1, 'les reconnexions d\'avant le redémarrage ne sont pas recomptées');
  assert.deepEqual(jour.compteurs.lecturesInvalides, [0, 0]);
});

test('suivi : un direct muet bat toutes les 20 s (réglable), plus rien après sa fermeture', async () => {
  const s = new Suivi(dossierTemp(), { compresser: false, battementMs: 15 });
  s.commencer(ID, { par: 'noe' });
  const ecrit = [];
  const req = new EventEmitter();
  const res = Object.assign(new EventEmitter(), { writableLength: 0, writeHead() {}, write: x => { ecrit.push(x); return true; }, end: () => ecrit.push('fin') });
  s.flux(ID, req, res);
  assert.equal(s.fluxOuverts, 1);
  const battements = () => ecrit.filter(x => x === ': vivant\n\n').length;
  await new Promise(r => setTimeout(r, 80));
  assert.ok(battements() >= 2, `${battements()} battement(s)`);
  req.emit('close');
  assert.equal(ecrit[ecrit.length - 1], 'fin');
  assert.equal(s.fluxOuverts, 0);
  const n = battements();
  await new Promise(r => setTimeout(r, 50));
  assert.equal(battements(), n, 'le battement s\'arrête avec le direct');
  assert.equal(new Suivi(dossierTemp(), { compresser: false }).battementMs, 20000, 'vingt secondes par défaut');
});
