'use strict';
/* Ce que le serveur fait sonner chez les propriétaires d'un socle, et quand :
   hors ligne au-delà du délai de grâce puis « de nouveau en ligne », mises à
   jour en échec ou annulées, mise à jour disponible (seule la nuit, ou à
   lancer soi-même, de sécurité), alertes de zone (défaut, trop chaud, dérive,
   retour à la normale ; pas pour l'état rejoué au démarrage), abonnement
   retiré ; un envoi qui échoue ne fait rien tomber. Plantages relus après un
   redémarrage : socle muet, ou qui refuse. Service de push simulé.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mqtt = require('mqtt');
const { demarrerServeur } = require('../serveur');
const { Notifications } = require('../lib/notifications');

const ADMIN = 'jeton-notifications';
const ID = 'terraN0T1F5';
function attendreQue(condition, delaiMs = 6000) {
  const appelant = (new Error().stack.split('\n')[2] || '').trim();      // la ligne du banc qui attendait
  return new Promise((res, rej) => {
    const debut = Date.now();
    const t = setInterval(() => {
      if (condition()) { clearInterval(t); res(); } else if (Date.now() - debut > delaiMs) { clearInterval(t); rej(new Error(`délai dépassé (${appelant})`)); }
    }, 15);
  });
}
async function appel(port, methode, chemin, corps, jeton) {
  const r = await fetch(`http://127.0.0.1:${port}${chemin}`, { method: methode, headers: { 'Content-Type': 'application/json', ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}) },
    body: corps === undefined ? undefined : JSON.stringify(corps) });
  const texte = await r.text();
  let donnees = null;
  try { donnees = JSON.parse(texte); } catch (e) { /* texte */ }
  return { status: r.status, donnees };
}

test('notifications des propriétaires : chaque occasion, et les envois qui échouent', async t => {
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-notif-'));
  const envois = [], journal = [];
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: m => journal.push(m), pushActif: true, antiSpamMs: 1,
    envoyerPush: async (abo, charge) => { envois.push(JSON.parse(charge)); }, delaiHorsLigneMs: 80, delaiPlantagesMs: 30, attentePlantagesMs: 150 });
  const clients = [];
  t.after(async () => { for (const c of clients) c.end(true); await s.arreter(); });
  const P = s.port;
  const app = await appel(P, 'POST', '/api/admin/appareils', { id: ID }, ADMIN);
  await appel(P, 'POST', '/api/admin/utilisateurs', { login: 'noe@exemple.fr', motDePasse: 'mot-de-passe-long' }, ADMIN);
  await appel(P, 'POST', `/api/admin/socles/${ID}/proprietaires`, { login: 'noe@exemple.fr' }, ADMIN);
  const jeton = (await appel(P, 'POST', '/api/session', { login: 'noe@exemple.fr', motDePasse: 'mot-de-passe-long' })).donnees.jeton;
  assert.equal((await appel(P, 'POST', '/api/push/abonnement', { abonnement: { endpoint: 'https://push.exemple.fr/a', keys: { p256dh: 'x', auth: 'y' } } }, jeton)).donnees.abonnements, 1);
  const connecter = () => new Promise((res, rej) => {
    const c = mqtt.connect(`mqtt://127.0.0.1:${s.portMqtt}`, { username: ID, password: app.donnees.motDePasse, clientId: `socle-${clients.length}`, reconnectPeriod: 0 });
    clients.push(c);
    c.on('connect', () => res(c)); c.on('error', rej);
  });
  const dernier = () => envois[envois.length - 1] || {};

  // Hors ligne au-delà du délai, puis de retour : les deux sonnent.
  let socle = await connecter();
  socle.publish(`terrarium/${ID}/statut`, 'en ligne', { retain: true });
  await attendreQue(() => s.broker.flotte[ID] && s.broker.flotte[ID].statut === 'en ligne');
  socle.publish(`terrarium/${ID}/statut`, 'hors ligne', { retain: true });
  await attendreQue(() => envois.some(e => e.genre === 'hors ligne'));
  assert.match(dernier().corps, /^Hors ligne depuis 1 min/);
  socle.publish(`terrarium/${ID}/statut`, 'en ligne', { retain: true });
  await attendreQue(() => envois.some(e => e.genre === 'en ligne'));
  assert.match(dernier().corps, /De nouveau en ligne/);
  // Hors ligne puis de retour avant le délai : rien ne sonne.
  const avant = envois.length;
  socle.publish(`terrarium/${ID}/statut`, 'hors ligne', { retain: true });
  socle.publish(`terrarium/${ID}/statut`, 'hors ligne', { retain: true });           // déjà absent : une seule attente
  socle.publish(`terrarium/${ID}/statut`, 'en ligne', { retain: true });
  await new Promise(r => setTimeout(r, 200));
  assert.equal(envois.length, avant, 'revenu dans le délai de grâce : silence');

  // Mises à jour : en échec, annulée ; puis disponible (seule la nuit, à lancer soi-même, de sécurité).
  const sante = extra => socle.publish(`terrarium/${ID}/sante`, JSON.stringify({ proto: 4, version: '3.6.0', uptime: 100 + envois.length, ...extra }), { retain: true });
  sante({ maj: { etape: 'echec', version: '3.6.1', detail: 'signature invalide' } });
  await attendreQue(() => envois.some(e => e.genre === 'mise à jour echec'));
  assert.match(dernier().corps, /Mise à jour 3\.6\.1 en échec : signature invalide\./);
  sante({ maj: { etape: 'retour arriere', version: '3.6.2' } });
  await attendreQue(() => envois.some(e => e.genre === 'mise à jour retour arriere'));
  assert.match(dernier().corps, /annulée, retour à la version d'avant\./);
  sante({ maj: { etape: 'validee', version: '3.6.3' } });
  sante({ majAuto: { actif: true, attente: null, disponible: null } });
  sante({ majAuto: { actif: true, attente: 'nuit', disponible: '3.7.0' } });
  await attendreQue(() => envois.some(e => e.genre === 'mise à jour' && /3\.7\.0/.test(e.corps)));
  assert.match(dernier().corps, /l'installera seul cette nuit/);
  sante({ majAuto: { actif: false, attente: 'desactivee', disponible: '3.7.1', securite: true } });
  await attendreQue(() => envois.some(e => /3\.7\.1 \(sécurité\)/.test(e.corps)));
  assert.match(dernier().corps, /à installer depuis l'application/);
  assert.equal(dernier().urgent, true);

  // Alertes de zone : l'état rejoué au démarrage ne sonne pas ; puis chaque changement.
  const zone = etat => socle.publish(`terrarium/${ID}/zone1/etat`, JSON.stringify({ temp: 30, consigne: 30, nom: 'Chaud', ...etat }));
  zone({ derive: '1' });
  await attendreQue(() => s.broker.flotte[ID].zones[0]);
  zone({ trop_chaud: '1' });
  await attendreQue(() => envois.some(e => e.genre === 'trop chaud'));
  assert.match(dernier().corps, /^Chaud trop chaude, sans chauffer/);
  zone({ derive: '1' });
  await attendreQue(() => envois.some(e => e.genre === 'dérive'));
  zone({ defaut: 'SONDE FIGEE' });
  await attendreQue(() => envois.some(e => e.genre === 'defaut'));
  assert.match(dernier().corps, /^Chaud sonde figée : chauffe coupée par sécurité/);
  zone({ defaut: '0' });
  await attendreQue(() => envois.some(e => e.genre === 'rétabli'));
  zone({ defaut: '1' });
  await attendreQue(() => envois.filter(e => e.genre === 'defaut').length === 2);
  assert.match(dernier().corps, /^Chaud en défaut : chauffe coupée/, 'un défaut sans libellé');
  // Un défaut sonne même sur le premier état vu (c'est urgent) ; sans nom de zone : « Zone 2 ».
  socle.publish(`terrarium/${ID}/zone2/etat`, JSON.stringify({ temp: 30, consigne: 30, defaut: 'colle' }));
  await attendreQue(() => envois.some(e => /^Zone 2 en défaut \(colle\)/.test(e.corps)));

  // Un service de push en panne : rien ne tombe, chaque occasion passe quand même.
  s.notifications.notifierProprietaires = async () => { throw new Error('service de push injoignable'); };
  const retours = s.evenements.lire(ID).filter(e => e.type === 'en ligne').length;
  zone({ trop_chaud: '1' }); zone({ derive: '1' }); zone({}); zone({ defaut: '1' });
  sante({ maj: { etape: 'echec', version: '3.6.9' } });
  sante({ majAuto: { actif: true, attente: 'nuit', disponible: '3.8.0' } });
  socle.publish(`terrarium/${ID}/statut`, 'hors ligne', { retain: true });
  await new Promise(r => setTimeout(r, 200));
  socle.publish(`terrarium/${ID}/statut`, 'en ligne', { retain: true });
  await attendreQue(() => s.evenements.lire(ID).filter(e => e.type === 'en ligne').length > retours);

  // Plantages à relire après un redémarrage : un socle qui se tait, un socle qui refuse.
  socle.end(true);
  socle = await connecter();
  socle.subscribe(`terrarium/${ID}/cmd`);
  let reponse = null;
  socle.on('message', (sujet, m) => { const c = JSON.parse(m.toString()); if (reponse) socle.publish(`terrarium/${ID}/reponse`, JSON.stringify({ req: c.req, ...reponse })); });
  sante({ uptime: 5, reset: 'WATCHDOG', plantages: 1 });
  await attendreQue(() => s.evenements.lire(ID).some(e => e.type === 'redemarrage'));
  await attendreQue(() => journal.includes(`${ID} : plantages non relus (le socle ne répond pas)`));
  reponse = { ok: false, erreur: 'occupé' };
  sante({ uptime: 1, reset: 'WATCHDOG', plantages: 1 });
  await attendreQue(() => s.evenements.lire(ID).filter(e => e.type === 'redemarrage').length === 2);
  await new Promise(r => setTimeout(r, 300));
  assert.equal(s.evenements.lire(ID).filter(e => e.type === 'plantage').length, 0, 'rien à archiver');

  // L'abonnement retiré par son téléphone ; une route inconnue du compte.
  assert.equal((await appel(P, 'DELETE', '/api/push/abonnement', { endpoint: 'https://push.exemple.fr/a' }, jeton)).donnees.ok, true);
  assert.equal(s.comptes.abonnementsPush('noe@exemple.fr').length, 0);
  assert.equal((await appel(P, 'GET', '/api/moi/n-existe-pas', undefined, jeton)).status, 404);
});

test('notifications : sans service simulé, l\'envoi passe par web-push (et un service injoignable compte un échec)', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-push-'));
  const n = new Notifications(d, {});
  const comptes = { abonnementsPush: () => [{ endpoint: 'http://127.0.0.1:9/inexistant', keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } }],
    retirerAbonnementPush: () => { throw new Error('ne doit pas retirer un abonnement sur une simple panne'); } };
  assert.equal(await n.notifier(comptes, 'noe', { titre: 't', corps: 'c' }), 0);
  assert.equal(n.echecs, 1);
});
