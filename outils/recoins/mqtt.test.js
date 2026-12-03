'use strict';
/* Le client MQTT de l'application (app/mqtt.js), face à un WebSocket factice
   et à une horloge qu'on avance : délai de connexion, keepalive sans réponse,
   désabonnement d'un seul sujet, publications en vol à l'arrêt. Le banc
   test-mqtt.js l'éprouve face à de vrais brokers ; ici, les cas qu'un vrai
   broker ne provoque pas à la demande.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { JSDOM } = require('jsdom');
const { evaluerFichier } = require('../evaluer');
const { Horloge } = require('./harnais');

const SOURCE = path.join(__dirname, '..', '..', 'app', 'mqtt.js');

// o.fetch : le fetch de la page (tunnel HTTPS possible) ; o.refuserWs : le
// constructeur WebSocket lève (adresse que le navigateur refuse).
function client(url, opts, o = {}) {
  const dom = new JSDOM('<!doctype html><title>t</title>', { url: 'http://localhost/', runScripts: 'outside-only' });
  const w = dom.window;
  const horloge = new Horloge(Date.parse('2026-11-20T10:00:00Z'));
  horloge.installer(w);
  if (o.fetch) w.fetch = o.fetch;
  const sockets = [];
  w.WebSocket = class {
    constructor(u) { if (o.refuserWs) throw (o.refuserWs === 'muet' ? new Error('') : new w.DOMException('adresse refusée', 'SyntaxError')); this.url = u; this.readyState = 0; this.envoyes = []; sockets.push(this); }
    send(o) { this.envoyes.push(Array.from(o)); }
    close() { if (this.readyState === 3) return; this.readyState = 3; w.setTimeout(() => this.onclose && this.onclose({ code: 1006 }), 0); }
    ouvrir() { this.readyState = 1; this.onopen(); }
    recevoir(octets) { this.onmessage({ data: Uint8Array.from(octets).buffer }); }
  };
  evaluerFichier(dom, SOURCE);
  const c = w.mqtt.connect(url, opts);
  const evenements = [];
  for (const e of ['connect', 'close', 'offline', 'error', 'reconnect']) c.on(e, x => evenements.push(e === 'error' ? `error:${x.message}` : e));
  return { c, horloge, sockets, evenements, w };
}
const CONNACK = [0x20, 2, 0, 0];

test('délai de connexion : un broker qui n\'ouvre jamais est abandonné, puis réessayé', async () => {
  // Pas de tunnel possible ici (l'adresse ne finit pas par /mqtt) : l'erreur est dite.
  const { horloge, sockets, evenements } = client('ws://broker.exemple:9001/ws', { connectTimeout: 5000, reconnectPeriod: 1000 });
  await horloge.avancer(4999);
  assert.deepEqual(evenements, []);
  await horloge.avancer(1);
  assert.deepEqual(evenements, ['error:délai de connexion dépassé']);
  await horloge.avancer(1000);
  assert.equal(sockets.length, 2);
  assert.ok(evenements.includes('reconnect'));
});

test('keepalive : sans réponse au ping, la liaison est déclarée morte et fermée', async () => {
  const { horloge, sockets, evenements } = client('ws://broker.exemple:9001/ws', { keepalive: 4, reconnectPeriod: 60000 });
  sockets[0].ouvrir();
  sockets[0].recevoir(CONNACK);
  assert.deepEqual(evenements, ['connect']);
  await horloge.avancer(3000);                     // premier ping (aux trois quarts du keepalive)
  assert.deepEqual(sockets[0].envoyes.at(-1), [0xC0, 0]);
  sockets[0].recevoir([0xD0, 0]);                  // PINGRESP : la liaison vit
  await horloge.avancer(3000);
  assert.deepEqual(evenements, ['connect']);
  await horloge.avancer(3000);                     // le second ping est resté sans réponse
  assert.deepEqual(evenements, ['connect', 'error:le broker ne répond plus', 'close', 'offline']);
});

test('désabonnement d\'un seul sujet (chaîne) ou de plusieurs (tableau)', async () => {
  const { c, sockets } = client('ws://broker.exemple:9001/ws');
  sockets[0].ouvrir();
  sockets[0].recevoir(CONNACK);
  c.unsubscribe('terrarium/terraABC123/sante');
  c.unsubscribe(['a', 'b']);
  const [un, deux] = sockets[0].envoyes.slice(-2);
  assert.equal(un[0], 0xA2);
  assert.equal(String.fromCharCode(...un.slice(6)), 'terrarium/terraABC123/sante');
  assert.deepEqual(deux.slice(4), [0, 1, 97, 0, 1, 98]);
});

test('arrêt : chaque publication en vol (QoS 1) apprend qu\'elle ne partira pas', async () => {
  const { c, sockets, evenements } = client('ws://broker.exemple:9001/ws');
  sockets[0].ouvrir();
  sockets[0].recevoir(CONNACK);
  const rappels = [];
  c.publish('terrarium/terraABC123/cmd', '{"action":"etat"}', { qos: 1 }, e => rappels.push(e && e.message));
  c.publish('terrarium/terraABC123/cmd', '{"action":"stats"}', { qos: 1 });      // sans rappel
  c.end();
  assert.deepEqual(rappels, ['connexion terminée']);
  assert.deepEqual(sockets[0].envoyes.at(-1), [0xE0, 0]);                     // DISCONNECT
  assert.deepEqual(evenements, ['connect', 'close']);
});

// Un serveur Terrariums factice pour le tunnel HTTPS : o.ouverture (statut ou
// réponse du POST d'ouverture), o.flux (statut du GET), o.envoi (statut des
// POST de paquets) ; h.pousser(octets) fait arriver des octets par le flux.
function tunnel(o = {}) {
  const t = { appels: [], lectures: [], attente: null, envoyes: [] };
  t.pousser = octets => { const v = { value: Uint8Array.from(octets), done: false }; if (t.attente) { const r = t.attente; t.attente = null; r(v); } else t.lectures.push(v); };
  t.finir = () => { const v = { done: true }; if (t.attente) { const r = t.attente; t.attente = null; r(v); } else t.lectures.push(v); };
  t.fetch = async (url, opts = {}) => {
    const methode = opts.method || 'GET';
    t.appels.push(`${methode} ${url}`);
    if (methode === 'POST' && !/\/tunnel\/./.test(url)) {
      if (o.retenir) await new Promise(r => { t.lacher = r; });
      const s = o.ouverture || 200;
      return typeof s === 'object' ? s : { ok: s < 300, status: s, json: async () => ({ id: o.id || 'abcdefghijklmnop0123' }) };
    }
    if (methode === 'GET') {
      if (o.retenirFlux) await new Promise(r => { t.lacherFlux = r; });
      const s = o.flux || 200;
      return { ok: s < 300, status: s, body: s < 300 ? { getReader: () => ({ read: () => (t.lectures.length ? Promise.resolve(t.lectures.shift()) : new Promise(r => { t.attente = r; })) }) } : null };
    }
    t.envoyes.push(Array.from(opts.body));
    const s = o.envoi || 200;
    return { ok: s < 300, status: s };
  };
  return t;
}
const calme = async horloge => { for (let i = 0; i < 6; i++) { await new Promise(r => setImmediate(r)); await horloge.avancer(0); } };

test('tunnel HTTPS : adresse wss, ouvert, paquets envoyés par lots, flux lu, CONNACK, puis fermé par le serveur', async () => {
  const t = tunnel();
  const { c, horloge, sockets, evenements } = client('wss://srv.exemple.fr/mqtt', { reconnectPeriod: 60000 }, { fetch: t.fetch });
  // Le WebSocket ne s'ouvre pas (bloqué) : le tunnel aussitôt.
  sockets[0].close();
  await horloge.avancer(1);
  await calme(horloge);
  assert.ok(t.appels.includes('POST https://srv.exemple.fr/mqtt/tunnel'));
  assert.ok(t.appels.includes('GET https://srv.exemple.fr/mqtt/tunnel/abcdefghijklmnop0123'));
  await calme(horloge);
  assert.equal(t.envoyes.length, 1);                 // CONNECT
  t.pousser(CONNACK);
  await calme(horloge);
  assert.deepEqual(evenements, ['connect']);
  c.publish('a/b', 'x');
  c.publish('a/c', 'y');
  await calme(horloge);
  t.finir();
  await calme(horloge);
  await horloge.avancer(1);
  assert.deepEqual(evenements.slice(-2), ['close', 'offline']);
});

test('tunnel absent (404, 405, identifiant illisible), flux refusé, envoi refusé, fermé avant le flux, envoi après fermeture', async () => {
  for (const ouverture of [405, 500, { ok: true, status: 200, json: async () => ({ id: 'court' }) }]) {
    const t = tunnel({ ouverture });
    const { horloge, sockets, evenements } = client('ws://localhost:9001/mqtt', { reconnectPeriod: 60000 }, { fetch: t.fetch });
    sockets[0].close();
    await horloge.avancer(1);
    await calme(horloge);
    await horloge.avancer(1);
    assert.ok(evenements.some(e => e.startsWith('error:')), JSON.stringify(ouverture));
  }
  // Le flux refusé.
  const f = tunnel({ flux: 502 });
  const r1 = client('ws://localhost:9001/mqtt', { reconnectPeriod: 60000 }, { fetch: f.fetch });
  r1.sockets[0].close();
  await r1.horloge.avancer(1);
  await calme(r1.horloge);
  await r1.horloge.avancer(1);
  assert.ok(r1.evenements.some(e => e.startsWith('error:')));
  // Un envoi refusé : la liaison se ferme.
  const e = tunnel({ envoi: 500 });
  const r2 = client('ws://localhost:9001/mqtt', { reconnectPeriod: 60000 }, { fetch: e.fetch });
  r2.sockets[0].close();
  await r2.horloge.avancer(1);
  await calme(r2.horloge);
  await r2.horloge.avancer(1);
  assert.ok(r2.evenements.some(x => x.startsWith('error:')));
  // Fermé pendant que le flux s'ouvre : rien ne s'ouvre ; un envoi ensuite est ignoré.
  const g = tunnel({ retenirFlux: true });
  const r3 = client('ws://localhost:9001/mqtt', { reconnectPeriod: 60000 }, { fetch: g.fetch });
  r3.sockets[0].close();
  await r3.horloge.avancer(1);
  await calme(r3.horloge);
  const tun = r3.c._ws;                              // le tunnel, qui se présente comme un WebSocket
  r3.c.end();
  g.lacherFlux();
  await calme(r3.horloge);
  tun.send(Uint8Array.from([1]));                    // fermé : ignoré, comme un WebSocket
  assert.equal(tun.readyState, 3);
  assert.deepEqual(g.envoyes, []);
  assert.deepEqual(r3.evenements, []);
});

test('connexion : WebSocket refusé (tunnel, ou erreur), session non propre, écouteur qui lève, fin pendant la reconnexion, close en double', async () => {
  // Refusé par le navigateur, tunnel possible : le tunnel.
  const t = tunnel();
  const a = client('ws://localhost:9001/mqtt', { reconnectPeriod: 60000 }, { fetch: t.fetch, refuserWs: true });
  await calme(a.horloge);
  assert.ok(t.appels.length > 0);
  // Refusé, sans tunnel possible : l'erreur, puis un nouvel essai plus tard.
  const b = client('ws://broker.exemple:9001/ws', { reconnectPeriod: 1000 }, { refuserWs: true });
  await b.horloge.avancer(1000);                     // la première erreur précède les écouteurs ; la suivante est entendue
  assert.deepEqual(b.evenements, ['reconnect', 'error:adresse refusée']);
  const m = client('ws://broker.exemple:9001/ws', { reconnectPeriod: 1000 }, { refuserWs: 'muet' });
  await m.horloge.avancer(1000);
  assert.deepEqual(m.evenements, ['reconnect', 'error:adresse invalide']);
  // Session non propre : drapeau « clean » absent du CONNECT ; un écouteur qui lève n'arrête rien.
  const c = client('ws://broker.exemple:9001/ws', { clean: false, reconnectPeriod: 1000 });
  const erreurs = [];
  c.w.console.error = x => erreurs.push(String(x));
  c.c.on('connect', () => { throw new Error('écouteur'); });
  c.sockets[0].ouvrir();
  assert.equal(c.sockets[0].envoyes[0][9] & 0x02, 0);
  c.sockets[0].recevoir(CONNACK);
  assert.ok(erreurs.some(x => /écouteur/.test(x)));
  // Fin demandée au moment de se reconnecter : plus rien ne s'ouvre.
  const d = client('ws://broker.exemple:9001/ws', { reconnectPeriod: 1000 });
  d.c.on('reconnect', () => d.c.end());
  d.sockets[0].close();
  await d.horloge.avancer(1);
  await d.horloge.avancer(1000);
  assert.equal(d.sockets.length, 1);
  // Un close qui arrive deux fois : le second ne compte pas.
  const e = client('ws://broker.exemple:9001/ws', { reconnectPeriod: 60000 });
  e.sockets[0].ouvrir();
  e.sockets[0].recevoir(CONNACK);
  e.sockets[0].onclose({ code: 1006 });
  e.sockets[0].onclose({ code: 1006 });
  assert.deepEqual(e.evenements, ['connect', 'close', 'offline']);
});

test('réception : longueur incomplète, paquet malformé, refus au code inconnu, QoS 2 et PUBREL', async () => {
  const a = client('ws://broker.exemple:9001/ws', { reconnectPeriod: 60000 });
  a.sockets[0].ouvrir();
  a.sockets[0].recevoir(CONNACK);
  a.sockets[0].recevoir([0xD0, 0x80]);                                // PINGRESP dont la longueur continue au cadre suivant
  a.sockets[0].recevoir([0x00]);
  // QoS 2 : PUBREC ; PUBREL : PUBCOMP.
  const msgs = [];
  a.c.on('message', (s, p) => msgs.push([s, String(p)]));
  a.sockets[0].recevoir([0x34, 7, 0, 1, 0x61, 0, 9, 0x6F, 0x6B]);
  assert.deepEqual(a.sockets[0].envoyes.at(-1), [0x50, 2, 0, 9]);
  assert.deepEqual(msgs.at(-1), ['a', 'ok']);
  a.sockets[0].recevoir([0x62, 2, 0, 9]);
  assert.deepEqual(a.sockets[0].envoyes.at(-1), [0x70, 2, 0, 9]);
  // Plus de quatre octets de longueur : malformé, la liaison est fermée.
  a.sockets[0].recevoir([0x30, 0x80, 0x80, 0x80, 0x80, 0x01]);
  await a.horloge.avancer(1);
  assert.ok(a.evenements.includes('close'));
  // CONNACK au code inconnu.
  const b = client('ws://broker.exemple:9001/ws', { reconnectPeriod: 60000 });
  b.sockets[0].ouvrir();
  b.sockets[0].recevoir([0x20, 2, 0, 9]);
  assert.deepEqual(b.evenements, ['error:connexion refusée : code 9']);
});

test('publication : retenue, rappel en deuxième argument, charge vide, QoS 0 avec rappel, 64 en vol au plus', async () => {
  const { c, sockets } = client('ws://broker.exemple:9001/ws', { reconnectPeriod: 60000 });
  sockets[0].ouvrir();
  sockets[0].recevoir(CONNACK);
  const rappels = [];
  c.publish('a', 'x', { retain: true });
  assert.equal(sockets[0].envoyes.at(-1)[0], 0x31);
  c.publish('a', null, e => rappels.push(e));
  assert.deepEqual(sockets[0].envoyes.at(-1), [0x30, 3, 0, 1, 0x61]);
  assert.deepEqual(rappels, [null]);
  for (let i = 0; i < 64; i++) c.publish('a', 'x', { qos: 1 });
  c.publish('a', 'x', { qos: 1 }, e => rappels.push(e && e.message));
  assert.deepEqual(rappels, [null, 'trop de messages en attente']);
});
