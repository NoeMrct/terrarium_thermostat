'use strict';
/* Notifications du navigateur et pastille de l'icône : ce que l'application
   dit selon l'appareil (iPhone hors écran d'accueil, page non sécurisée,
   navigateur sans notifications), l'activation (accordée, refusée, en
   erreur), l'envoi (agent de service, constructeur, refus), les transitions
   d'alerte d'une zone, la vibration et la pastille.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, zone, CONFIG_BROKER } = require('./harnais');

const ID = 'terraABC123';
const CONFIG = { 'terrarium.config.v1': { broker: CONFIG_BROKER, socles: [{ id: ID, jeton: 'ABCDEFGHIJKLMNOPQRSTUVWX', nom: 'Pythons' }] } };

async function carteNotifications(o) {
  const h = creerApp({ stockage: CONFIG, ...o });
  await h.avancer(10);
  await socleEnLigne(h);
  h.App.ouvrir(ID);
  h.App.panneau('alertes');
  await h.avancer(100);
  return h;
}
const sansNotification = (ua, autres = {}) => w => {
  delete w.Notification;
  Object.defineProperty(w.navigator, 'userAgent', { get: () => ua });
  for (const [k, v] of Object.entries(autres)) Object.defineProperty(w.navigator, k, { get: () => v, configurable: true });
};

test('ce que dit la carte : iPhone ou iPad hors écran d\'accueil, application installée, page non sécurisée', async () => {
  const iphone = await carteNotifications({ avant: sansNotification('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)') });
  const ipad = await carteNotifications({ avant: sansNotification('Mozilla/5.0 (Macintosh)', { platform: 'MacIntel', maxTouchPoints: 5 }) });
  const installee = await carteNotifications({ avant: sansNotification('Mozilla/5.0 (iPhone)', { standalone: true }) });
  const mac = await carteNotifications({ avant: sansNotification('Mozilla/5.0 (Macintosh)', { platform: 'MacIntel', maxTouchPoints: 0 }) });
  const http = await carteNotifications({ avant: w => { w.isSecureContext = false; } });
  const textes = [iphone, ipad, installee, mac, http].map(h => h.texte('[data-r="notifs"]'));
  assert.equal(textes[0], textes[1]);
  assert.equal(textes[2], textes[3]);
  assert.notEqual(textes[0], textes[2]);
  assert.notEqual(textes[4], textes[0]);
  // Activer depuis ces appareils : la même explication, en erreur.
  await iphone.App.activerNotifications();
  await installee.App.activerNotifications();
  assert.ok(iphone.messages.at(-1).erreur && installee.messages.at(-1).erreur);
  assert.notEqual(iphone.messages.at(-1).texte, installee.messages.at(-1).texte);
});

test('activer les notifications : accordées, refusées, ou erreur du navigateur', async () => {
  for (const [reponse, erreur] of [['granted', false], ['denied', true], [new Error('bloqué par la politique'), true]]) {
    const h = await carteNotifications({ avant: w => { w.Notification.requestPermission = async () => { if (reponse instanceof Error) throw reponse; return reponse; }; } });
    await h.App.activerNotifications();
    assert.equal(h.messages.at(-1).erreur, erreur);
  }
});

test('alertes d\'une zone : trop chaud, dérive, défaut (vibration), rétablie ; par l\'agent de service ou le constructeur', async () => {
  const montees = [];
  const h = creerApp({ stockage: CONFIG, avant: w => {
    w.Notification.permission = 'granted';
    w.navigator.serviceWorker = { getRegistration: async () => ({ showNotification: async (t, o) => montees.push(t) }), addEventListener() {}, register: async () => ({}) };
  } });
  await h.avancer(10);
  await socleEnLigne(h);
  // Chaque état publié dit tout : un champ absent garde sa valeur d'avant.
  const publier = z => h.publier(`terrarium/${ID}/zone1/etat`, zone(0, { tropChaud: false, derive: false, ...z }));
  await publier({ tropChaud: true });
  await publier({ derive: true });
  await publier({ defaut: 'SONDE', nom: '' });
  await publier({});
  await h.avancer(10);
  assert.equal(montees.length, 4);
  assert.deepEqual(h.vibrations.length, 1);
  // Sans enregistrement d'agent, ou si son affichage échoue : le constructeur, qui peut lui-même refuser.
  const k = creerApp({ stockage: CONFIG, avant: w => {
    w.Notification.permission = 'granted';
    let n = 0;
    w.navigator.serviceWorker = { getRegistration: async () => (n++ % 2 ? null : { showNotification: async () => { throw new Error('refus'); } }), addEventListener() {}, register: async () => ({}) };
  } });
  await k.avancer(10);
  await socleEnLigne(k);
  await k.publier(`terrarium/${ID}/zone2/etat`, zone(1, { defaut: 'SONDE' }));
  await k.publier(`terrarium/${ID}/zone2/etat`, zone(1, {}));
  await k.avancer(10);
  assert.equal(k.notifications.length, 2);
  const r = creerApp({ stockage: CONFIG, avant: w => {
    const N = function () { throw new TypeError('Illegal constructor'); };
    N.permission = 'granted'; N.requestPermission = async () => 'granted';
    w.Notification = N;
    w.navigator.vibrate = () => { throw new Error('refusé'); };
  } });
  await r.avancer(10);
  await socleEnLigne(r);
  await r.publier(`terrarium/${ID}/zone1/etat`, zone(0, { defaut: 'SURCHAUFFE' }));
  await r.avancer(10);
  assert.equal(r.notifications.length, 0);
});

test('pastille de l\'icône : le nombre de zones en défaut, effacée à zéro ; refus du système sans conséquence', async () => {
  const badges = [];
  const h = creerApp({ stockage: CONFIG, avant: w => {
    w.navigator.setAppBadge = async n => { badges.push(n); if (n === 2) throw new Error('refusé'); };
    w.navigator.clearAppBadge = async () => { badges.push(0); };
  } });
  await h.avancer(10);
  await socleEnLigne(h);
  await h.publier(`terrarium/${ID}/zone1/etat`, zone(0, { defaut: 'SONDE' }));
  await h.publier(`terrarium/${ID}/zone2/etat`, zone(1, { defaut: 'SONDE' }));
  await h.publier(`terrarium/${ID}/zone1/etat`, zone(0, {}));
  await h.publier(`terrarium/${ID}/zone2/etat`, zone(1, {}));
  await h.avancer(10);
  assert.ok(badges.includes(1) && badges.includes(2) && badges.at(-1) === 0);
  // Un navigateur où l'appel lui-même lève : rien ne casse.
  const k = creerApp({ stockage: CONFIG, avant: w => { w.navigator.setAppBadge = () => { throw new Error('non pris en charge'); }; w.navigator.clearAppBadge = () => { throw new Error('non pris en charge'); }; } });
  await k.avancer(10);
  await socleEnLigne(k);
  await k.publier(`terrarium/${ID}/zone1/etat`, zone(0, { defaut: 'SONDE' }));
  await k.avancer(10);
});
