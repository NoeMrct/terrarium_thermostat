'use strict';
/* Le broker du serveur, dans ses recoins : MQTT sur WebSocket (sous-protocole
   « mqtt » exigé, autre chemin refusé), socle muet au-delà de son keepalive,
   liaison qui envoie n'importe quoi, socle qui publie chez un autre, refus
   par défaut d'un rôle inconnu, pont vers un broker amont injoignable puis
   joignable (tableau de bord), journal par défaut.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const mqtt = require('mqtt');
const mqttPacket = require('mqtt-packet');
const { Aedes } = require('aedes');
const { demarrerServeur } = require('../serveur');
const { Broker } = require('../lib/broker');

const ADMIN = 'jeton-broker';
const ID = 'terraBR0KE1';
const dossierTemp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-broker-'));
function attendreQue(condition, delaiMs = 6000) {
  const appelant = (new Error().stack.split('\n')[2] || '').trim();
  return new Promise((res, rej) => {
    const debut = Date.now();
    const t = setInterval(() => {
      if (condition()) { clearInterval(t); res(); } else if (Date.now() - debut > delaiMs) { clearInterval(t); rej(new Error(`délai dépassé (${appelant})`)); }
    }, 15);
  });
}
async function appel(port, methode, chemin, corps) {
  const r = await fetch(`http://127.0.0.1:${port}${chemin}`, { method: methode, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN}` },
    body: corps === undefined ? undefined : JSON.stringify(corps) });
  return { status: r.status, donnees: await r.json().catch(() => null) };
}

test('broker : WebSocket, silence, liaison brouillée, sujet d\'un autre, refus par défaut', async t => {
  const donnees = dossierTemp();
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: () => {}, pushActif: false });
  const clients = [];
  t.after(async () => { for (const c of clients) c.end(true); await s.arreter(); });
  const app = await appel(s.port, 'POST', '/api/admin/appareils', { id: ID });
  const mdp = app.donnees.motDePasse;
  const liaison = [];
  s.broker.on('appareil', (id, evenement) => liaison.push([id, evenement]));

  // MQTT sur WebSocket : le socle (ou un navigateur) s'y connecte comme en TCP.
  const ws = mqtt.connect(`ws://127.0.0.1:${s.port}/mqtt`, { username: ID, password: mdp, clientId: 'socle-ws', reconnectPeriod: 0 });
  clients.push(ws);
  await new Promise((res, rej) => { ws.on('connect', res); ws.on('error', rej); });
  ws.publish(`terrarium/${ID}/statut`, 'en ligne', { retain: true });
  await attendreQue(() => s.broker.flotte[ID] && s.broker.flotte[ID].statut === 'en ligne');
  await attendreQue(() => liaison.some(([, e]) => e === 'connexion'));
  // Sans le sous-protocole « mqtt », ou sur un autre chemin : refusé.
  const refus = await new Promise(res => {
    const req = http.request({ host: '127.0.0.1', port: s.port, path: '/autre', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' } });
    req.on('upgrade', () => res('accepté'));
    req.on('error', () => res('coupé'));
    req.on('response', r => res(`réponse ${r.statusCode}`));
    req.end();
  });
  assert.equal(refus, 'coupé', 'un autre chemin : la connexion est coupée');
  const sansProtocole = await new Promise(res => {
    const req = http.request({ host: '127.0.0.1', port: s.port, path: '/mqtt', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Protocol': 'autre' } });
    req.on('upgrade', r => { res(r.headers['sec-websocket-protocol'] || 'aucun'); r.socket.destroy(); });
    req.on('error', () => res('coupé'));
    req.on('response', r => res(`réponse ${r.statusCode}`));
    req.end();
  });
  assert.notEqual(sansProtocole, 'autre', 'jamais un autre sous-protocole que « mqtt »');

  // Un socle qui publie chez un autre : refusé (la connexion tombe).
  const intrus = mqtt.connect(`mqtt://127.0.0.1:${s.portMqtt}`, { username: ID, password: mdp, clientId: 'socle-intrus', reconnectPeriod: 0, protocolVersion: 4 });
  clients.push(intrus);
  await new Promise((res, rej) => { intrus.on('connect', res); intrus.on('error', rej); });
  const ferme = new Promise(res => intrus.on('close', res));
  intrus.publish('terrarium/terraAUTRE1/statut', 'en ligne');
  await ferme;
  assert.equal(s.broker.flotte.terraAUTRE1, undefined, 'rien n\'est entré pour l\'autre socle');
  // Home Assistant : la découverte est permise au socle.
  const ha = mqtt.connect(`mqtt://127.0.0.1:${s.portMqtt}`, { username: ID, password: mdp, clientId: 'socle-ha', reconnectPeriod: 0 });
  clients.push(ha);
  await new Promise((res, rej) => { ha.on('connect', res); ha.on('error', rej); });
  await new Promise((res, rej) => ha.publish(`homeassistant/sensor/${ID}/config`, '{}', { qos: 1 }, e => (e ? rej(e) : res())));

  // Un socle muet au-delà de son keepalive (1 s) : « silence » pour le suivi.
  const brut = net.connect(s.portMqtt, '127.0.0.1');
  await new Promise(res => brut.on('connect', res));
  brut.write(mqttPacket.generate({ cmd: 'connect', protocolId: 'MQTT', protocolVersion: 4, clean: true, clientId: 'socle-muet', keepalive: 1, username: ID, password: Buffer.from(mdp) }));
  await attendreQue(() => liaison.some(([, e]) => e === 'silence'), 5000);
  brut.destroy();
  // Une liaison qui envoie n'importe quoi après s'être présentée : « erreur de liaison ».
  const bruit = net.connect(s.portMqtt, '127.0.0.1');
  await new Promise(res => bruit.on('connect', res));
  bruit.write(mqttPacket.generate({ cmd: 'connect', protocolId: 'MQTT', protocolVersion: 4, clean: true, clientId: 'socle-bruit', keepalive: 30, username: ID, password: Buffer.from(mdp) }));
  await new Promise(r => setTimeout(r, 100));
  bruit.write(Buffer.from([0xf0, 0xff, 0xff, 0xff, 0xff, 0x7f]));
  await attendreQue(() => liaison.some(([, e]) => e === 'erreur de liaison'));
  bruit.destroy();

  // Refus par défaut : un client dont le rôle n'est pas connu ne publie ni ne s'abonne.
  const verdict = await new Promise(res => s.broker.autoriserPublication({ role: 'inconnu' }, { topic: `terrarium/${ID}/cmd`, payload: Buffer.from('{}') }, res));
  assert.match(String(verdict && verdict.message), /refusé/);
  const abonnement = await new Promise(res => s.broker.autoriserAbonnement({ role: 'inconnu' }, { topic: `terrarium/${ID}/statut`, qos: 0 }, (e, sub) => res(sub)));
  assert.equal(abonnement, null);
});

test('broker : pont amont injoignable, puis joignable (tableau de bord) ; journal par défaut', async t => {
  // Injoignable : l'erreur est dite au journal, le tableau dit « déconnecté ».
  const journal = [];
  const d1 = dossierTemp();
  const s1 = await demarrerServeur({ port: 0, portMqtt: 0, donnees: d1, adminJeton: ADMIN, journal: m => journal.push(m), pushActif: false,
    amont: { url: 'mqtt://127.0.0.1:9', utilisateur: 'u', motDePasse: 'm' } });
  t.after(() => s1.arreter());
  await attendreQue(() => journal.some(m => /^pont : /.test(m)));
  const tab1 = (await appel(s1.port, 'GET', '/api/admin/tableau')).donnees;
  assert.deepEqual(tab1.serveur.amont, { hote: '127.0.0.1:9', connecte: false });
  // Joignable : « connecté ».
  const amont = await Aedes.createBroker({});
  const serveurAmont = net.createServer(amont.handle);
  await new Promise(r => serveurAmont.listen(0, r));
  const d2 = dossierTemp();
  const s2 = await demarrerServeur({ port: 0, portMqtt: 0, donnees: d2, adminJeton: ADMIN, journal: () => {}, pushActif: false,
    amont: { url: `mqtt://127.0.0.1:${serveurAmont.address().port}` } });
  t.after(async () => { await s2.arreter(); await new Promise(r => amont.close(r)); await new Promise(r => serveurAmont.close(r)); });
  await new Promise(res => s2.broker.once('amontConnecte', res));
  assert.equal((await appel(s2.port, 'GET', '/api/admin/tableau')).donnees.serveur.amont.connecte, true);
  // Une adresse amont illisible : le tableau le dit sans tomber.
  s2.api.o.amont = { url: 'pas une adresse' };
  assert.deepEqual((await appel(s2.port, 'GET', '/api/admin/tableau')).donnees.serveur.amont, { hote: '?', connecte: false });
  // Un broker sans journal donné : le sien, muet.
  const b = new Broker({ utilisateur: () => null }, {});
  assert.doesNotThrow(() => b.journal('rien'));
  assert.equal(b.clientsConnectes(), 0, 'pas démarré : aucun client');
});
