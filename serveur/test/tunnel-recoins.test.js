'use strict';
/* Tunnel MQTT par HTTPS, dans ses recoins : un client qui envoie avant de lire
   (la réponse du broker l'attend), une attente qui déborde (liaison fermée),
   une méthode inconnue ; puis, avec un broker factice, les flux eux-mêmes :
   le broker qui termine sa liaison termine la réponse du lecteur, un lecteur
   ou un envoi qui tombent en erreur ne font pas tomber le serveur.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const mqttPacket = require('mqtt-packet');
const { demarrerServeur } = require('../serveur');
const { Tunnels } = require('../lib/tunnel');

const ADMIN = 'jeton-admin-tunnel-recoins';
const attendre = ms => new Promise(r => setTimeout(r, ms));
async function jusqua(condition, delaiMs = 4000) {
  const fin = Date.now() + delaiMs;
  while (Date.now() < fin) { if (await condition()) return true; await attendre(20); }
  return false;
}
const connect = clientId => mqttPacket.generate({ cmd: 'connect', protocolId: 'MQTT', protocolVersion: 4, clean: true, clientId, keepalive: 30, username: 'admin', password: Buffer.from(ADMIN) });

test('tunnel : envoyer avant de lire, attente qui déborde, méthode inconnue', async t => {
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-tunnel-recoins-'));
  // Neuf octets d'attente au plus : un CONNACK (4) y tient, pas un CONNACK suivi d'un SUBACK (4 + 5).
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: () => {}, pushActif: false, tunnelTamponMax: 8 });
  t.after(async () => { await s.arreter(); fs.rmSync(donnees, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${s.port}/mqtt/tunnel`;
  const ouvrir = async () => (await (await fetch(base, { method: 'POST' })).json()).id;

  // Le CONNECT part avant le GET : le CONNACK attend son lecteur, puis lui arrive en premier.
  const a = await ouvrir();
  assert.equal((await fetch(`${base}/${a}`, { method: 'PUT' })).status, 405, 'GET, POST ou DELETE');
  assert.equal((await fetch(`${base}/${a}`, { method: 'POST', body: connect('brut-attente') })).status, 204);
  assert.ok(await jusqua(() => s.tunnels.liaisons.get(a).enAttente === 4), 'le CONNACK en attente');
  const flux = await fetch(`${base}/${a}`);
  assert.equal(flux.status, 200);
  const lecteur = flux.body.getReader();
  const { value } = await lecteur.read();
  assert.deepEqual([...value.subarray(0, 4)], [0x20, 0x02, 0x00, 0x00], 'connexion acceptée');
  assert.equal(s.tunnels.liaisons.get(a).enAttente, 0);
  await lecteur.cancel();
  assert.ok(await jusqua(() => !s.tunnels.liaisons.has(a)), 'la fin du GET ferme la liaison');

  // Personne ne lit et le broker écrit plus que l'attente permise : la liaison est fermée.
  const b = await ouvrir();
  await fetch(`${base}/${b}`, { method: 'POST', body: connect('brut-deborde') });
  await fetch(`${base}/${b}`, { method: 'POST', body: mqttPacket.generate({ cmd: 'subscribe', messageId: 1, subscriptions: [{ topic: 'terrarium/serveur', qos: 0 }] }) });
  assert.ok(await jusqua(() => !s.tunnels.liaisons.has(b)), 'liaison fermée');
  const tard = await fetch(`${base}/${b}`);
  assert.equal(tard.status, 404);
  assert.match((await tard.json()).erreur, /liaison inconnue ou fermée/);
});

// Requête et réponse HTTP factices : ce que le tunnel en utilise.
function requete() { return Object.assign(new EventEmitter(), { resume() {}, destroy() {} }); }
function reponse() {
  const r = Object.assign(new EventEmitter(), {
    code: null, corps: [], headersSent: false, writableEnded: false, destroyed: false,
    writeHead(code) { this.code = code; this.headersSent = true; },
    flushHeaders() {},
    write(m) { this.corps.push(Buffer.from(m)); return true; },
    end(m) { if (m) this.corps.push(Buffer.from(m)); this.writableEnded = true; }
  });
  return r;
}

test('tunnel (broker factice) : fin de liaison, lecteur et envoi en erreur', async () => {
  const liaisons = [];
  const tunnels = new Tunnels({ aedes: { handle: l => liaisons.push(l) } }, { delaiLectureMs: 60000 });
  const ouverture = reponse();
  tunnels.traiter(requete(), ouverture, 'POST', '/mqtt/tunnel', '192.0.2.1');
  assert.equal(ouverture.code, 201);
  const { id } = JSON.parse(Buffer.concat(ouverture.corps).toString());
  const l = liaisons[0];

  // Le lecteur arrive ; le broker termine sa liaison (end) : la réponse du lecteur se termine.
  const lecteur = reponse();
  tunnels.traiter(requete(), lecteur, 'GET', `/mqtt/tunnel/${id}`, '192.0.2.1');
  assert.equal(lecteur.code, 200);
  l.write(Buffer.from([0x20, 0x02, 0x00, 0x00]));
  l.end();
  await new Promise(r => l.once('finish', r));
  assert.equal(lecteur.writableEnded, true);
  assert.deepEqual([...Buffer.concat(lecteur.corps)], [0x20, 0x02, 0x00, 0x00]);

  // Un lecteur dont la connexion casse : sans écouteur, l'erreur ferait tomber le serveur.
  assert.doesNotThrow(() => lecteur.emit('error', new Error('EPIPE')));
  const fermee = new Promise(r => l.once('close', r));
  lecteur.emit('close');
  await fermee;
  assert.equal(tunnels.liaisons.has(id), false, 'la fermeture du lecteur ferme la liaison');

  // Un envoi interrompu par le client (connexion coupée en plein POST) : sans suite.
  tunnels.traiter(requete(), reponse(), 'POST', '/mqtt/tunnel', '192.0.2.1');
  const id2 = [...tunnels.liaisons.keys()][0];
  const envoi = requete(), reponseEnvoi = reponse();
  tunnels.traiter(envoi, reponseEnvoi, 'POST', `/mqtt/tunnel/${id2}`, '192.0.2.1');
  envoi.emit('data', Buffer.from([0xc0, 0x00]));
  assert.doesNotThrow(() => envoi.emit('error', new Error('aborted')));
  assert.equal(reponseEnvoi.code, null, 'rien de répondu à qui est parti');
  tunnels.arreter();
  assert.equal(tunnels.liaisons.size, 0);
});
