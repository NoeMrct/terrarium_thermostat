'use strict';
/* L'agent de service (app/sw.js), tout seul : chaque événement qu'il écoute,
   dans chacun de ses cas. Chromium ne dit pas la couverture d'un agent de
   service ; il tourne donc ici dans un contexte Node qui imite le sien
   (caches, clients, registration), sans réseau.
     node --test outils/recoins/ */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = path.join(__dirname, '..', '..', 'app', 'sw.js');
const ORIGINE = 'https://app.exemple.fr';

// Un agent neuf : ses écouteurs, et tout ce qu'il a demandé au navigateur.
function agent({ cache = {}, reseau = async () => new Response('frais', { status: 200 }), fenetres = [] } = {}) {
  const ecouteurs = {};
  const appels = { ajoutes: [], effaces: [], places: [], reclame: 0, attente: 0, notifications: [], ouvertes: [], fetch: [] };
  const caches = {
    open: async nom => ({
      addAll: async liste => { appels.ajoutes.push({ nom, liste }); },
      put: async (req, rep) => { appels.places.push({ nom, url: req.url, corps: await rep.text() }); }
    }),
    keys: async () => Object.keys(cache.noms || {}),
    delete: async nom => { appels.effaces.push(nom); return true; },
    match: async req => {
      const url = typeof req === 'string' ? req : req.url;
      return cache.entrees && cache.entrees[url] ? new Response(cache.entrees[url]) : undefined;
    }
  };
  const self = {
    addEventListener: (type, f) => { ecouteurs[type] = f; },
    clients: {
      claim: async () => { appels.reclame++; },
      matchAll: async () => fenetres,
      openWindow: async url => { appels.ouvertes.push(url); return null; }
    },
    skipWaiting: () => { appels.attente++; },
    registration: { showNotification: async (titre, o) => { appels.notifications.push({ titre, ...o }); } }
  };
  const contexte = vm.createContext({
    self, caches, URL, Response, Promise,
    location: new URL(ORIGINE + '/'),
    fetch: async req => { appels.fetch.push(req.url); return reseau(req); }
  });
  vm.runInContext(fs.readFileSync(SOURCE, 'utf8') + '\n//# sourceURL=file://' + SOURCE, contexte);
  // Un événement : ce qu'il a fait attendre et ce qu'il a répondu.
  const declencher = async (type, e) => {
    const attentes = []; let reponse = null;
    ecouteurs[type]({ ...e, waitUntil: p => attentes.push(p), respondWith: p => { reponse = p; } });
    const r = reponse ? await reponse : null;
    await Promise.all(attentes);
    return { r, attentes: attentes.length, repondu: !!reponse };
  };
  return { declencher, appels };
}

// Les objets nés dans le contexte de l'agent n'ont pas le prototype d'ici.
const brut = x => JSON.parse(JSON.stringify(x));

const requete = (chemin, { methode = 'GET', origine = ORIGINE, entetes = {}, mode = 'cors' } = {}) =>
  ({ url: origine + chemin, method: methode, mode, headers: new Headers(entetes) });

test('installation : la coque entre dans le cache de la version', async () => {
  const a = agent();
  const { attentes } = await a.declencher('install', {});
  assert.equal(attentes, 1);
  assert.equal(a.appels.ajoutes[0].nom, 'terrariums-dev');
  assert.ok(a.appels.ajoutes[0].liste.includes('./app.js'));
});

test('activation : les caches des versions passées sont effacés, les pages reprises', async () => {
  const a = agent({ cache: { noms: { 'terrariums-dev': 1, 'terrariums-1a2b3c': 1, 'terrariums-0f0f0f': 1 } } });
  await a.declencher('activate', {});
  assert.deepEqual(a.appels.effaces.sort(), ['terrariums-0f0f0f', 'terrariums-1a2b3c']);
  assert.equal(a.appels.reclame, 1);
});

test('activation immédiate : seulement demandée par une page de la même origine, avec le bon mot', async () => {
  const a = agent();
  await a.declencher('message', { origin: 'https://ailleurs.exemple', data: 'SKIP_WAITING' });
  await a.declencher('message', { origin: ORIGINE, data: 'AUTRE' });
  assert.equal(a.appels.attente, 0);
  await a.declencher('message', { origin: ORIGINE, data: 'SKIP_WAITING' });
  assert.equal(a.appels.attente, 1);
});

test('requêtes laissées au navigateur : autre méthode, autre origine, API, en-tête d\'autorisation', async () => {
  const a = agent();
  for (const req of [requete('/app.js', { methode: 'POST' }), requete('/app.js', { origine: 'https://cdn.exemple' }),
                     requete('/api/infos'), requete('/console/'), requete('/firmware/x.bin'), requete('/mqtt/tunnel'), requete('/version.json'),
                     requete('/app.js', { entetes: { Authorization: 'Bearer x' } })]) {
    const { repondu } = await a.declencher('fetch', { request: req });
    assert.equal(repondu, false, req.url);
  }
  assert.equal(a.appels.fetch.length, 0);
});

test('fichier en cache : servi depuis le cache, et rafraîchi par le réseau', async () => {
  const a = agent({ cache: { entrees: { [ORIGINE + '/app.js']: 'ancien' } } });
  const { r } = await a.declencher('fetch', { request: requete('/app.js') });
  assert.equal(await r.text(), 'ancien');
  assert.deepEqual(a.appels.places, [{ nom: 'terrariums-dev', url: ORIGINE + '/app.js', corps: 'frais' }]);
});

test('fichier absent du cache : la réponse du réseau, copiée ; une erreur du réseau n\'est pas copiée', async () => {
  const a = agent();
  const { r } = await a.declencher('fetch', { request: requete('/style.css') });
  assert.equal(await r.text(), 'frais');
  assert.equal(a.appels.places.length, 1);
  const b = agent({ reseau: async () => new Response('absent', { status: 404 }) });
  const x = await b.declencher('fetch', { request: requete('/rien.css') });
  assert.equal(x.r.status, 404);
  assert.equal(b.appels.places.length, 0);
});

test('hors ligne : une page retombe sur la coque en cache, un fichier sur une erreur', async () => {
  const panne = async () => { throw new TypeError('Failed to fetch'); };
  const a = agent({ reseau: panne, cache: { entrees: { './index.html': 'coque' } } });
  const { r } = await a.declencher('fetch', { request: requete('/#/terraABC123', { mode: 'navigate' }) });
  assert.equal(await r.text(), 'coque');
  const b = agent({ reseau: panne });
  const nav = await b.declencher('fetch', { request: requete('/', { mode: 'navigate' }) });
  assert.equal(nav.r.type, 'error');
  const fichier = await b.declencher('fetch', { request: requete('/icone.svg') });
  assert.equal(fichier.r.type, 'error');
});

test('notification poussée : JSON complet, JSON vide, corps en texte, sans corps', async () => {
  const a = agent();
  const corps = o => ({ json: () => o, text: () => JSON.stringify(o) });
  await a.declencher('push', { data: corps({ titre: 'Alerte', corps: 'Zone 1 trop chaude', tag: 'z1', urgent: true, socle: 'terraABC123', page: 'atelier' }) });
  await a.declencher('push', { data: corps({}) });
  await a.declencher('push', { data: { json: () => { throw new SyntaxError('pas du JSON'); }, text: () => 'texte brut' } });
  await a.declencher('push', { data: null });
  const [n1, n2, n3, n4] = a.appels.notifications;
  assert.deepEqual(brut([n1.titre, n1.body, n1.tag, n1.renotify, n1.requireInteraction, n1.data]), ['Alerte', 'Zone 1 trop chaude', 'z1', true, true, { socle: 'terraABC123', page: 'atelier' }]);
  assert.deepEqual(brut([n2.titre, n2.tag, n2.renotify, n2.data]), ['Terrariums', 'terrariums', false, { socle: null, page: null }]);
  assert.equal(n3.body, 'texte brut');
  assert.deepEqual([n4.titre, n4.body], ['Terrariums', '']);
});

// Une fenêtre ouverte de l'application.
const fenetre = (url, { focus = true } = {}) => {
  const f = { url, messages: [], focuses: 0, postMessage: m => f.messages.push(m) };
  if (focus) f.focus = async () => { f.focuses++; return f; };
  return f;
};
const clic = (data) => {
  let fermee = 0;
  return { e: { notification: { data, close: () => { fermee++; } } }, fermee: () => fermee };
};

test('appui sur une notification : la fenêtre ouverte reçoit le socle, sinon une fenêtre s\'ouvre dessus', async () => {
  const ouverte = fenetre(ORIGINE + '/#/liste');
  const a = agent({ fenetres: [fenetre(ORIGINE + '/', { focus: false }), ouverte] });
  const c = clic({ socle: 'terraABC123' });
  await a.declencher('notificationclick', c.e);
  assert.equal(c.fermee(), 1);
  assert.deepEqual(brut(ouverte.messages), [{ type: 'ouvrirSocle', socle: 'terraABC123' }]);
  assert.equal(ouverte.focuses, 1);
  // Sans socle valable : la fenêtre est seulement mise au premier plan.
  await a.declencher('notificationclick', clic({ socle: '../piege' }).e);
  await a.declencher('notificationclick', clic(null).e);
  assert.equal(ouverte.messages.length, 1);
  assert.equal(ouverte.focuses, 3);
  const b = agent();
  await b.declencher('notificationclick', clic({ socle: 'terraABC123' }).e);
  await b.declencher('notificationclick', clic({ socle: 42 }).e);
  assert.deepEqual(brut(b.appels.ouvertes), ['./#/terraABC123', './']);
});

test('appui sur une alerte de l\'atelier : la page Atelier, ouverte ou à ouvrir', async () => {
  const appli = fenetre(ORIGINE + '/#/terraABC123');
  const atelier = fenetre(ORIGINE + '/atelier.html#terraABC123');
  const a = agent({ fenetres: [appli, fenetre(ORIGINE + '/atelier', { focus: false }), atelier] });
  await a.declencher('notificationclick', clic({ socle: 'terraABC123', page: 'atelier' }).e);
  await a.declencher('notificationclick', clic({ page: 'atelier' }).e);
  assert.deepEqual(brut(atelier.messages), [{ type: 'ouvrirSocle', page: 'atelier', socle: 'terraABC123' }]);
  assert.equal(atelier.focuses, 2);
  assert.equal(appli.focuses, 0);
  const b = agent({ fenetres: [fenetre(ORIGINE + '/atelier')] });
  await b.declencher('notificationclick', clic({ page: 'atelier', socle: 'terraDEF456' }).e);
  const c = agent({ fenetres: [appli] });
  await c.declencher('notificationclick', clic({ page: 'atelier', socle: 'terraDEF456' }).e);
  await c.declencher('notificationclick', clic({ page: 'atelier' }).e);
  assert.deepEqual(brut(c.appels.ouvertes), ['./atelier.html#terraDEF456', './atelier.html']);
});
