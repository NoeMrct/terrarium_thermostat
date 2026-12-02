'use strict';
/* Le serveur et ce que le trafic déclenche, dans les cas limites : port HTTP
   déjà pris (rien ne reste ouvert), sans MQTT TCP, retour d'un socle sans
   absence annoncée, redémarrage décrit à moitié, coupure sans cause, mise
   à jour sans version, notification sans corps, journal d'audit purgé,
   photo de la flotte avec un socle hors ligne, noms de zone du carnet.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { demarrerServeur } = require('../serveur');

const ID = 'terraSRV0R1';
function dossier(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-serveur-branches-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function attendreQue(condition, delaiMs = 5000) {
  return new Promise((res, rej) => {
    const debut = Date.now();
    const t = setInterval(() => {
      if (condition()) { clearInterval(t); res(); } else if (Date.now() - debut > delaiMs) { clearInterval(t); rej(new Error('délai dépassé')); }
    }, 10);
  });
}

test('serveur : un port HTTP déjà pris fait échouer le démarrage, sans rien laisser ouvert', async t => {
  const occupe = net.createServer();
  await new Promise(r => occupe.listen(0, r));
  t.after(() => new Promise(r => occupe.close(r)));
  await assert.rejects(demarrerServeur({ port: occupe.address().port, portMqtt: 0, donnees: dossier(t), journal: () => {}, pushActif: false }), { code: 'EADDRINUSE' });
});

test('serveur sans MQTT TCP ni push : ce que le trafic déclenche quand même', async t => {
  const donnees = dossier(t);
  fs.mkdirSync(path.join(donnees, 'audit'), { recursive: true });
  fs.writeFileSync(path.join(donnees, 'audit', '2020-01.ndjson'), '');
  const journal = [];
  const s = await demarrerServeur({ port: 0, portMqtt: null, donnees, journal: m => journal.push(m), pushActif: false, purgeMs: 30, flotteMs: 30 });
  t.after(() => s.arreter());
  assert.equal(s.portMqtt, 0);
  assert.equal(s.api.o.portMqttEcoute, null);
  assert.ok(journal.some(m => /^Serveur Terrariums .* — HTTP \d+ \(API \/api, console \/console\/, MQTT \/mqtt et \/mqtt\/tunnel\), données /.test(m)), 'sans « MQTT TCP »');
  await attendreQue(() => journal.includes('journal d\'audit : 1 mois purgé(s)'));
  // Retour en ligne sans absence en cours (pas de push, rien d'annoncé).
  s.broker.emit('enLigne', ID);
  // Redémarrage décrit à moitié : plantage en texte, étape d'avant inconnue, durée illisible.
  s.broker.emit('redemarrage', ID, { plantage: 'loopTask PC 0x400d', avantRedemarrage: { marche: 'longtemps' } }, {});
  s.broker.emit('coupure', ID, { de: 1764000000, a: 1764000060 });
  s.broker.emit('maj', ID, { etape: 'telechargement' });
  s.broker.emit('majDisponible', ID, { disponible: '3.7.0' });
  const e = Object.fromEntries(s.evenements.lire(ID).map(x => [x.type, x]));
  assert.deepEqual([e.redemarrage.reset, e.redemarrage.version, e.redemarrage.demarrage, e.redemarrage.plantage, e.redemarrage.pendant, e.redemarrage.marcheAvantS],
    [null, null, null, 'loopTask PC 0x400d', null, null]);
  assert.equal(e.coupure.cause, null);
  assert.deepEqual([e.maj.version, e.maj.detail], [null, null]);
  assert.equal(e['maj disponible'].attente, null);
  assert.ok(e['en ligne']);
  // La photo de la flotte : un socle hors ligne, vu avant ; le carnet nomme ses zones.
  s.broker.flotte[ID] = { statut: 'hors ligne', vu: Date.now() - 3600000, sante: { version: '3.6.0' }, zones: { 0: { nom: ' Point\u0007chaud ', temp: 30 } } };
  const photos = [];
  s.flotteHistorique.aNoter = () => true;
  s.flotteHistorique.noter = p => { photos.push(p); return true; };
  await attendreQue(() => photos.length > 0);
  assert.deepEqual([photos[0].horsLigne, photos[0].enLigne], [1, 0]);
  assert.equal(s.carnets.nomZone(ID, 0), 'Point chaud');
  assert.equal(s.carnets.nomZone(ID, 1), 'Zone 2');
});

test('serveur avec push : mise à jour ratée sans version, notification sans corps, plantages à relire à l\'arrêt', async t => {
  const donnees = dossier(t);
  const envois = [];
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, journal: () => {}, pushActif: true, antiSpamMs: 1, envoyerPush: async (a, c) => { envois.push(JSON.parse(c)); } });
  s.comptes.ajouterUtilisateur('noe', 'mot-de-passe-noe');
  s.comptes.attribuerSocle('noe', ID);
  s.comptes.ajouterAbonnementPush('noe', { endpoint: 'https://push.exemple.fr/a', keys: {} }, 'téléphone');
  s.broker.emit('maj', ID, { etape: 'echec' });
  await attendreQue(() => envois.length === 1);
  assert.match(envois[0].corps, /^Mise à jour\s+en échec/);
  s.notifications.surNotification(ID, { titre: 'Essai' }, 0);
  const n = s.evenements.lire(ID).find(x => x.type === 'notification' && x.envois === 0);
  assert.deepEqual([n.genre, n.corps], [null, '']);
  // Des plantages à relire dans une minute (délai par défaut) : l'arrêt du serveur les oublie.
  s.broker.emit('redemarrage', ID, { uptime: 1, plantages: 2 }, { demarrage: new Date().toISOString() });
  await s.arreter();
});
