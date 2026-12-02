'use strict';
/* Le broker dans ses cas limites : flotte relue d'une ancienne version ou
   abîmée, port MQTT déjà pris, connexion WebSocket sans adresse, erreur de
   liaison sans message, identifiants absents, publications internes,
   abonnements des socles, invité en lecture seule qui envoie n'importe quoi,
   messages illisibles, santé à la durée de marche absurde, auteurs en
   nombre, pont amont, socles jamais vus.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { EventEmitter } = require('events');
const { Broker } = require('../lib/broker');
const { Comptes } = require('../lib/comptes');

const ID = 'terraBR0K3R';
function dossier(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-broker-branches-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const appel = f => new Promise(res => f((err, x) => res({ err, x })));
const paquet = (sujet, texte, retain = false) => ({ topic: `terrarium/${ID}/${sujet}`, payload: Buffer.from(texte), retain });

test('broker : flotte relue (ancienne, abîmée), socles jamais vus', t => {
  const d = dossier(t);
  fs.writeFileSync(path.join(d, 'flotte.json'), JSON.stringify({ socles: {
    'pas-un-socle': { statut: 'en ligne' },
    terraVIDE01: null,
    [ID]: { statut: 42, sante: 'abîmée', vu: 'hier', zones: 'aucune', santeRecue: 'x', demarrage: 'y', texteSante: 3 },
    terraB0N001: { statut: 'en ligne', vu: 1764000000000 }
  } }));
  const b = new Broker(new Comptes(d), { dossier: d });
  assert.deepEqual(Object.keys(b.flotte).sort(), [ID, 'terraB0N001'].sort());
  assert.equal(b.flotte.terraB0N001.statut, 'en ligne');
  assert.deepEqual(b.flotte[ID], { statut: null, sante: null, vu: 0, zones: {}, maj: null, santeRecue: 0, demarrage: null, texteSante: null });
  assert.equal(b.resumeSocle(ID).vu, null, 'jamais vu');
  assert.equal(b.detailSocle(ID).sante, null);
});

test('broker : port MQTT déjà pris, WebSocket sans adresse, erreur de liaison sans message', async t => {
  const d = dossier(t);
  const occupe = net.createServer();
  await new Promise(r => occupe.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => occupe.close(r)));
  const b = new Broker(new Comptes(d), { dossier: d });
  const http = new EventEmitter();
  await assert.rejects(b.demarrer({ portTcp: occupe.address().port, serveurHttp: http }), { code: 'EADDRINUSE' });
  await b.arreter();
  const b2 = new Broker(new Comptes(d), { dossier: d });
  await b2.demarrer({ portTcp: null, serveurHttp: http });
  t.after(() => b2.arreter());
  let detruit = false;
  http.emit('upgrade', {}, { destroy() { detruit = true; } }, Buffer.alloc(0));
  assert.equal(detruit, true, 'sans adresse : la connexion est fermée');
  const liaisons = [];
  b2.on('appareil', (id, quoi, details) => liaisons.push([id, quoi, details]));
  b2.aedes.emit('clientError', { role: 'appareil', socle: ID }, 'coupure');
  assert.deepEqual(liaisons, [[ID, 'erreur de liaison', { message: 'coupure' }]]);
});

test('broker : droits (identifiants absents, interne, socles, invité en lecture seule)', async t => {
  const d = dossier(t);
  const comptes = new Comptes(d);
  comptes.ajouterUtilisateur('noe', 'mot-de-passe-noe');
  comptes.ajouterUtilisateur('lea', 'mot-de-passe-lea');
  comptes.attribuerSocle('noe', ID);
  comptes.accepterInvitation('lea', comptes.creerInvitation('noe', ID, { droit: 'lecture' }).code);
  const b = new Broker(comptes, { dossier: d, adminJeton: 'jeton' });
  assert.ok((await appel(cb => b.authentifier({}, undefined, undefined, cb))).err, 'sans identifiants : refusé');
  assert.equal((await appel(cb => b.autoriserPublication(null, paquet('cmd', '{}'), cb))).err, null, 'publication interne');
  const socle = { role: 'appareil', socle: ID };
  assert.deepEqual((await appel(cb => b.autoriserAbonnement(socle, { topic: `terrarium/${ID}/zone1/consigne/set`, qos: 0 }, cb))).x, { topic: `terrarium/${ID}/zone1/consigne/set`, qos: 0 });
  const invite = { role: 'utilisateur', login: 'lea' };
  assert.equal((await appel(cb => b.autoriserPublication(invite, paquet('cmd', '{"action":"etat"}'), cb))).err, null, 'une lecture non signée');
  assert.match((await appel(cb => b.autoriserPublication(invite, paquet('cmd', 'pas du JSON'), cb))).err.message, /lecture seule/);
});

test('broker : messages illisibles, santé absurde, auteurs en nombre, pont amont', async t => {
  const d = dossier(t);
  const b = new Broker(new Comptes(d), { dossier: d });
  const trafic = [], redemarrages = [];
  b.on('trafic', (id, reste, texte, meta) => trafic.push(meta));
  b.on('redemarrage', (id, sante, info) => redemarrages.push(info));
  b.surPublication(paquet('sante', 'pas du JSON'), { role: 'appareil' });
  assert.deepEqual(trafic[0], { retenu: false, role: 'appareil', login: null });
  b.surPublication(paquet('statut', 'en ligne'), {});
  assert.deepEqual(trafic[1], { retenu: false, role: null, login: null }, 'un client sans rôle (pas encore authentifié)');
  b.surPublication(paquet('zone1/etat', 'pas du JSON'), null);
  b.surPublication(paquet('reponse', 'pas du JSON'), null);
  assert.deepEqual(b.flotte[ID].zones, {});
  // Une durée de marche négative (santé fantaisiste) : un redémarrage, sans date de démarrage inventée.
  b.surPublication(paquet('sante', JSON.stringify({ uptime: 100 })), null);
  b.surPublication(paquet('sante', JSON.stringify({ uptime: -5 })), null);
  assert.deepEqual(redemarrages, [{ demarrage: null }]);
  // 500 auteurs retenus au plus ; une commande part aussi vers le broker amont.
  await b.demarrer({ portTcp: null });
  t.after(() => b.arreter());
  for (let i = 0; i < 500; i++) b.auteurs.set(`req${i}`, 'agent');
  const amont = [];
  b.amont = { publish: (sujet, charge) => amont.push(sujet), end() {} };
  await assert.rejects(b.commander(ID, 'etat', {}, 20, { qui: 'agent' }), /ne répond pas/);
  assert.equal(b.auteurs.size, 500);
  assert.equal(b.auteurs.has('req0'), false, 'le plus ancien est oublié');
  assert.deepEqual(amont, [`terrarium/${ID}/cmd`]);
});
