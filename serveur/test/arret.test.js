'use strict';
/* L'arrêt du serveur (SIGTERM, fin d'un banc) ne doit rien attendre : ni un
   socle resté connecté en MQTT, ni une application sur WebSocket, ni une
   connexion HTTP gardée ouverte par un navigateur.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const mqtt = require('mqtt');
const { demarrerServeur } = require('../serveur');

test('arrêt : immédiat, même avec un socle connecté et une connexion HTTP gardée ouverte', async () => {
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-arret-'));
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: 'jeton-arret', journal: () => {}, pushActif: false });
  const r = await fetch(`http://127.0.0.1:${s.port}/api/admin/appareils`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer jeton-arret' },
    body: JSON.stringify({ id: 'terraARRE71' }) });
  const { motDePasse } = await r.json();
  const tcp = mqtt.connect(`mqtt://127.0.0.1:${s.portMqtt}`, { username: 'terraARRE71', password: motDePasse, reconnectPeriod: 0 });
  const ws = mqtt.connect(`ws://127.0.0.1:${s.port}/mqtt`, { username: 'terraARRE71', password: motDePasse, reconnectPeriod: 0 });
  await Promise.all([tcp, ws].map(c => new Promise((res, rej) => { c.on('connect', res); c.on('error', rej); })));
  // Une connexion HTTP gardée ouverte, comme celle d'un navigateur.
  const agent = new http.Agent({ keepAlive: true });
  await new Promise(res => http.get({ host: '127.0.0.1', port: s.port, path: '/api/infos', agent }, rep => { rep.resume(); rep.on('end', res); }));
  const debut = Date.now();
  await s.arreter();
  assert.ok(Date.now() - debut < 3000, `arrêté en ${Date.now() - debut} ms`);
  tcp.end(true); ws.end(true); agent.destroy();
});
