'use strict';
/* =============================================================================
   Harnais des tests « recoins » du code qui tourne dans le navigateur.
   -----------------------------------------------------------------------------
   L'application (app.js, service.js, mqtt.js) ou la page Atelier (atelier.js,
   qr.js) dans jsdom, sans broker, sans serveur et sans attendre : le client
   MQTT est factice (chaque test publie ce qu'il veut, quand il veut, et répond
   aux commandes à sa façon), fetch est un routeur que le test écrit, et le
   temps est une horloge qu'il avance (délais de commande, rafraîchissements,
   minuteries d'une heure : tout passe en une ligne).

   Le code est évalué tel quel, avec son adresse (outils/evaluer.js) : la
   couverture de V8 (c8) le rend à son fichier, au caractère près, et
   s'additionne à celle des bancs de bout en bout et de Chromium.
   ============================================================================= */

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { evaluerFichier, serviceEnScript, lire } = require('../evaluer');
const { idbFactice } = require('./idb-factice');

const RACINE = path.join(__dirname, '..', '..');
const APP = path.join(RACINE, 'app');

// Les promesses en cours, et ce que WebCrypto fait hors du fil principal.
async function calme(tours = 3) {
  for (let i = 0; i < tours; i++) {
    for (let j = 0; j < 8; j++) await new Promise(r => setImmediate(r));
    await new Promise(r => setTimeout(r, 1));
  }
  await vider();
}
// Les seules promesses (entre deux minuteries d'une même avance), et les
// opérations de WebCrypto en cours (signature HMAC des commandes, PBKDF2) :
// elles se terminent hors du fil principal, en temps réel, plus ou moins vite
// selon la charge de la machine ; sans les attendre, un test devenait instable.
const cryptoEnCours = new Set();
async function vider() {
  for (let tour = 0; tour < 50; tour++) {
    for (let j = 0; j < 6; j++) await new Promise(r => setImmediate(r));
    if (!cryptoEnCours.size) return;
    await Promise.race([...cryptoEnCours].map(p => p.catch(() => {})));
  }
}
// WebCrypto de Node, dont chaque opération est suivie (voir vider()).
function cryptoSuivi() {
  const wc = require('crypto').webcrypto;
  const suivre = p => { cryptoEnCours.add(p); const fin = () => cryptoEnCours.delete(p); p.then(fin, fin); return p; };
  const subtle = new Proxy(wc.subtle, { get: (cible, k) => { const v = cible[k]; return typeof v === 'function' ? (...a) => suivre(v.apply(cible, a)) : v; } });
  return { getRandomValues: a => wc.getRandomValues(a), randomUUID: () => wc.randomUUID(), subtle };
}

// --- horloge ---------------------------------------------------------------------
class Horloge {
  constructor(debut) { this.t = debut; this.n = 0; this.taches = new Map(); this.erreurs = []; }
  programmer(f, ms, args, repete) {
    const id = ++this.n;
    const d = Math.max(0, Number(ms) || 0);
    this.taches.set(id, { f, quand: this.t + d, ms: d, args, repete });
    return id;
  }
  annuler(id) { this.taches.delete(id); }
  prochaine(fin) {
    let p = null;
    for (const [id, x] of this.taches) {
      if (x.quand > fin) continue;
      if (!p || x.quand < p[1].quand || (x.quand === p[1].quand && id < p[0])) p = [id, x];
    }
    return p;
  }
  // Avance de ms millisecondes : chaque minuterie échue part, dans l'ordre,
  // et ce qu'elle a lancé se termine avant la suivante. Au-delà d'une heure,
  // une minuterie qui se répète ne part qu'une fois par heure de temps simulé
  // (le reste de ses tours est sauté : un jour d'avance reste rapide).
  async avancer(ms = 0) {
    const fin = this.t + Math.max(0, ms);
    await calme(1);
    for (let garde = 0; garde < 200000; garde++) {
      const p = this.prochaine(fin);
      if (!p) break;
      const [id, x] = p;
      this.t = Math.max(this.t, x.quand);
      if (x.repete) x.quand = this.t + Math.max(1, x.ms, ms > 3600000 ? Math.min(3600000, fin - this.t) : 0);
      else this.taches.delete(id);
      try { if (typeof x.f === 'function') x.f(...(x.args || [])); }
      catch (e) { this.erreurs.push(e); }
      await vider();
    }
    this.t = fin;
    await calme(1);
    await vider();
  }
  installer(w) {
    const h = this;
    w.setTimeout = (f, ms, ...a) => h.programmer(f, ms, a, false);
    w.clearTimeout = id => h.annuler(id);
    w.setInterval = (f, ms, ...a) => h.programmer(f, ms, a, true);
    w.clearInterval = id => h.annuler(id);
    w.requestAnimationFrame = f => h.programmer(() => f(h.t), 16, [], false);
    w.cancelAnimationFrame = id => h.annuler(id);
    const D = w.Date;
    function FauxDate(...a) {
      if (!new.target) return new D(h.t).toString();
      return a.length ? new D(...a) : new D(h.t);
    }
    FauxDate.prototype = D.prototype;
    FauxDate.now = () => h.t;
    FauxDate.UTC = D.UTC;
    FauxDate.parse = D.parse;
    w.Date = FauxDate;
    w.performance.now = () => h.t;
  }
}

// --- MQTT factice ------------------------------------------------------------------
function correspond(filtre, sujet) {
  const f = filtre.split('/'), s = sujet.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= s.length) return false;
    if (f[i] !== '+' && f[i] !== s[i]) return false;
  }
  return f.length === s.length;
}

class Bus {
  constructor(h) { this.h = h; this.retenus = new Map(); this.clients = new Set(); this.publies = []; this.repondeurs = []; }
  // Une publication, d'où qu'elle vienne : retenue si demandé, livrée aux abonnés.
  publier(sujet, charge, opts = {}, origine = null) {
    const texte = typeof charge === 'string' ? charge : Buffer.from(charge).toString();
    if (opts.retain) { if (texte === '') this.retenus.delete(sujet); else this.retenus.set(sujet, texte); }
    if (origine) this.publies.push({ sujet, texte, opts });
    for (const c of this.clients) if (c !== origine) c.livrer(sujet, texte, false);
    // Une commande : un répondeur du test, le premier qui la prend.
    if (origine && /\/cmd$/.test(sujet)) {
      const [, id] = sujet.split('/');
      let cmd; try { cmd = JSON.parse(texte); } catch (e) { cmd = null; }
      if (cmd && typeof cmd.c === 'string') { const signee = cmd; cmd = JSON.parse(cmd.c); cmd.__sig = signee.sig; }
      for (const r of this.repondeurs) {
        const rep = r(id, cmd, sujet);
        if (rep === undefined) continue;
        if (rep === null) return;                       // le socle se tait
        Promise.resolve(rep).then(x => {
          if (x === null || x === undefined) return;
          const prefixe = sujet.split('/')[0];
          this.publier(`${prefixe}/${id}/reponse`, JSON.stringify({ req: cmd.req, ok: true, ...x }));
        });
        return;
      }
    }
  }
  commandes(action) { return this.publies.filter(p => /\/cmd$/.test(p.sujet)).map(p => { const c = JSON.parse(p.texte); return typeof c.c === 'string' ? JSON.parse(c.c) : c; }).filter(c => !action || c.action === action); }
}

class ClientFactice {
  constructor(bus, url, opts) {
    this.bus = bus; this.url = url; this.options = opts; this.connected = false;
    this.ecouteurs = {}; this.abonnements = new Set(); this.fini = false;
    bus.clients.add(this);
  }
  on(evt, f) { (this.ecouteurs[evt] = this.ecouteurs[evt] || []).push(f); return this; }
  emettre(evt, ...a) { for (const f of this.ecouteurs[evt] || []) f(...a); }
  connecter() { if (this.fini) return; this.connected = true; this.emettre('connect', { sessionPresent: false }); }
  couper() { this.connected = false; this.emettre('offline'); this.emettre('close'); }
  livrer(sujet, texte, retenu) {
    if (this.fini) return;
    for (const f of this.abonnements) {
      if (correspond(f, sujet)) { this.emettre('message', sujet, Buffer.from(texte), { retain: retenu, topic: sujet }); return; }
    }
  }
  subscribe(filtres, opts, cb) {
    const l = Array.isArray(filtres) ? filtres : (typeof filtres === 'object' ? Object.keys(filtres) : [filtres]);
    for (const f of l) {
      if (this.abonnements.has(f)) continue;
      this.abonnements.add(f);
      for (const [s, t] of this.bus.retenus) if (correspond(f, s)) this.emettre('message', s, Buffer.from(t), { retain: true, topic: s });
    }
    const rappel = typeof opts === 'function' ? opts : cb;
    if (rappel) rappel(null, l.map(topic => ({ topic, qos: 0 })));
    return this;
  }
  unsubscribe(filtres) { for (const f of (Array.isArray(filtres) ? filtres : [filtres])) this.abonnements.delete(f); return this; }
  publish(sujet, charge, opts, cb) {
    this.bus.publier(sujet, charge, typeof opts === 'object' && opts ? opts : {}, this);
    const rappel = typeof opts === 'function' ? opts : cb;
    if (rappel) rappel(null);
    return this;
  }
  end() { this.fini = true; this.connected = false; this.bus.clients.delete(this); this.emettre('close'); return this; }
}

// --- fetch factice ----------------------------------------------------------------------
// routeur(methode, chemin, { corps, entetes, url }) → { statut, corps, entetes } | undefined (404) | Error (panne)
function fetchFactice(h) {
  return async (u, o = {}) => {
    const url = new URL(String(u), h.w.location.href);
    const methode = (o.method || 'GET').toUpperCase();
    let corps = o.body;
    if (typeof corps === 'string') { try { corps = JSON.parse(corps); } catch (e) { /* texte */ } }
    const entetes = {};
    if (o.headers) for (const [k, v] of Object.entries(o.headers)) entetes[k.toLowerCase()] = v;
    h.requetes.push({ methode, chemin: url.pathname, recherche: url.search, corps, entetes, url: url.href });
    // Un signal d'abandon (AbortController) interrompt la requête, comme dans un navigateur.
    const abandon = o.signal ? new Promise((_, rej) => {
      const fin = () => rej(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }));
      if (o.signal.aborted) fin(); else o.signal.addEventListener('abort', fin);
    }) : null;
    const reponse = h.routeur(methode, url.pathname, { corps, entetes, url, recherche: url.searchParams });
    let r = await (abandon ? Promise.race([reponse, abandon]) : reponse);
    if (r instanceof Error) throw r;
    if (r === undefined) r = { statut: 404, corps: { erreur: 'introuvable' } };
    const statut = r.statut || 200;
    const brut = typeof r.corps === 'string' || r.corps instanceof Uint8Array ? r.corps : JSON.stringify(r.corps === undefined ? {} : r.corps);
    return new Response(statut === 204 ? null : brut, { status: statut, headers: { 'Content-Type': typeof r.corps === 'string' ? 'text/plain' : 'application/json', ...(r.entetes || {}) } });
  };
}

// --- l'application -----------------------------------------------------------------------
const evaluer = (dom, fichier, transformer) => evaluerFichier(dom, path.join(APP, fichier), transformer);

// Une application neuve. Options :
//   adresse   : l'adresse de la page (défaut http://localhost:8080/)
//   langue    : 'fr' (défaut), 'en', ou null (celle du navigateur)
//   stockage  : { clé: valeur } posé dans localStorage avant le chargement
//   debut     : l'heure de départ de l'horloge (ms)
//   avant(w, h) : ce qui doit précéder le chargement (API du navigateur…)
//   charger   : false pour ne pas envoyer « load »
//   mqttReel  : true pour garder le vrai client (app/mqtt.js) au lieu du factice
//   idb       : IndexedDB en mémoire (true, ou ses pannes ; voir idb-factice.js)
function creerApp(o = {}) {
  const h = {
    requetes: [], erreursConsole: [], notifications: [], vibrations: [], ouvertures: [],
    routeur: async () => undefined
  };
  h.horloge = new Horloge(o.debut || Date.parse('2026-11-20T10:00:00Z'));
  h.bus = new Bus(h);
  h.clients = [];
  h.mqttAuto = o.mqttAuto !== false;
  const brut = fs.readFileSync(path.join(APP, o.page || 'index.html'), 'utf8');
  const html = o.html ? o.html(brut) : brut;
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { if (!/navigation|Not implemented/.test(e.message)) h.erreursConsole.push(e.message); });
  vc.on('error', (...a) => h.erreursConsole.push(a.map(String).join(' ')));
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: o.adresse || 'http://localhost:8080/', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  h.dom = dom; h.w = w; h.doc = w.document;
  for (const s of w.document.querySelectorAll('script[src]')) s.remove();
  h.horloge.installer(w);
  // Ce que jsdom n'a pas, ou pas comme un navigateur.
  w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (_, p) => (p === 'canvas' ? {} : (p === 'measureText' ? () => ({ width: 10 }) : () => {})) });
  Object.defineProperty(w, 'crypto', { value: cryptoSuivi(), configurable: true });
  w.TextEncoder = TextEncoder; w.TextDecoder = TextDecoder;
  w.isSecureContext = true;
  w.fetch = fetchFactice(h);
  w.Response = Response; w.Headers = Headers; w.Request = Request;
  w.Notification = function (titre, opts) { h.notifications.push({ titre, corps: (opts || {}).body, data: (opts || {}).data }); };
  w.Notification.permission = 'default';
  w.Notification.requestPermission = async () => 'granted';
  w.navigator.vibrate = m => { h.vibrations.push(m); return true; };
  w.open = (u, cible) => { h.ouvertures.push({ url: String(u), cible }); return null; };
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = function () {};
  if (!w.HTMLDialogElement.prototype.showModal) {
    w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    w.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new w.Event('close')); };
  }
  w.URL.createObjectURL = () => 'blob:factice';
  w.URL.revokeObjectURL = () => {};
  w.matchMedia = q => ({ matches: !!(o.medias && o.medias[q]), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  // IndexedDB en mémoire (idb-factice.js) : o.idb = true, ou ses pannes, et
  // o.idb.semer = des points laissés par une visite précédente.
  if (o.idb) {
    h.idb = idbFactice(o.idb === true ? {} : o.idb);
    if (o.idb.semer) h.idb.semer(o.idb.semer);
    w.indexedDB = h.idb.indexedDB; w.IDBKeyRange = h.idb.IDBKeyRange;
  }
  if (o.langue !== null) w.localStorage.setItem('terrarium.langue', o.langue || 'fr');
  for (const [k, v] of Object.entries(o.stockage || {})) w.localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
  // MQTT : le vrai client (mqtt.js) est évalué pour sa couverture, puis
  // remplacé par le factice si demandé.
  evaluer(dom, 'mqtt.js');
  if (!o.mqttReel) {
    w.mqtt = {
      connect: (url, opts) => {
        const c = new ClientFactice(h.bus, url, opts);
        h.clients.push(c); h.client = c;
        if (h.mqttAuto) w.setTimeout(() => c.connecter(), 0);
        return c;
      }
    };
  }
  if (o.avant) o.avant(w, h);
  // Les textes anglais, module ES : posés d'avance comme dans la démonstration
  // (TEXTES_EN), « export default » devenant « self.TEXTES_EN= » (même longueur).
  if (o.textesEn) evaluer(dom, 'textes.en.js', s => s.replace('export default ', 'self.TEXTES_EN='));
  if (o.service !== false) evaluer(dom, 'service.js', serviceEnScript);
  evaluer(dom, o.script || 'app.js');
  if (!o.script) h.App = lire(dom, 'App');
  // Chaque message affiché (texte, erreur, bouton d'action), dans l'ordre.
  h.messages = [];
  const zoneMessage = w.document.getElementById('message');
  if (zoneMessage) {
    // Le même texte redit compte encore, si la zone a été vidée entre-temps.
    let videe = true;
    new w.MutationObserver(() => {
      const b = zoneMessage.querySelector('button');
      const d = { texte: zoneMessage.firstChild ? zoneMessage.firstChild.textContent : '', erreur: zoneMessage.classList.contains('erreur'), action: b ? b.textContent : null };
      if (!d.texte) { videe = true; return; }
      const der = h.messages[h.messages.length - 1];
      if (videe || !der || der.texte !== d.texte || der.action !== d.action) h.messages.push(d);
      videe = false;
    }).observe(zoneMessage, { childList: true, characterData: true, subtree: true });
  }
  h.aDit = motif => h.messages.some(m => (motif instanceof RegExp ? motif.test(m.texte) : m.texte.includes(motif)));
  // Le bouton d'action du dernier message (Réessayer, Annuler…).
  h.agirSurMessage = async () => { const b = zoneMessage && zoneMessage.querySelector('button'); if (!b) throw new Error('aucune action proposée'); b.click(); await calme(2); };
  if (o.charger !== false) w.dispatchEvent(new w.Event('load'));
  // Raccourcis.
  h.$ = s => w.document.querySelector(s);
  h.$$ = s => Array.from(w.document.querySelectorAll(s));
  h.texte = s => { const e = w.document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; };
  h.avancer = ms => h.horloge.avancer(ms);
  h.publier = (sujet, charge, opts = {}) => { h.bus.publier(sujet, typeof charge === 'string' ? charge : JSON.stringify(charge), opts); return calme(1); };
  h.repondre = f => { h.bus.repondeurs.unshift(f); };
  h.commandes = a => h.bus.commandes(a);
  h.cliquer = async (cible) => {
    const e = typeof cible === 'string' ? h.$(cible) : cible;
    if (!e) throw new Error(`rien à cliquer : ${cible}`);
    e.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
    await calme(1);
  };
  h.saisir = async (sel, valeur, evenement = 'input') => {
    const e = typeof sel === 'string' ? h.$(sel) : sel;
    if (!e) throw new Error(`rien à saisir : ${sel}`);
    if (e.type === 'checkbox' || e.type === 'radio') e.checked = !!valeur; else e.value = valeur;
    e.dispatchEvent(new w.Event(evenement, { bubbles: true }));
    if (evenement === 'input') e.dispatchEvent(new w.Event('change', { bubbles: true }));
    await calme(1);
  };
  h.message = () => h.texte('#message');
  h.calme = calme;
  // Attend (en temps réel) qu'une condition devienne vraie : WebCrypto (PBKDF2)
  // travaille hors du fil principal, l'horloge factice n'y peut rien.
  // Le temps simulé avance un peu à chaque tour (16 ms : une image), pour que
  // les repeintures programmées par requestAnimationFrame aient lieu.
  h.jusqua = async (condition, limiteMs = 15000) => {
    const fin = Date.now() + limiteMs;
    while (!condition()) {
      if (Date.now() > fin) throw new Error('condition jamais remplie');
      await new Promise(r => setTimeout(r, 5));
      await h.horloge.avancer(16);
    }
  };
  // Le stockage du navigateur qui refuse (navigation privée, quota) : par le
  // prototype, une affectation sur localStorage créerait une entrée.
  h.stockageRefuse = (methodes = ['setItem'], cles = null) => {
    const P = w.Storage.prototype;
    for (const m of methodes) {
      const vraie = P[m];
      P[m] = function (k, ...a) { if (!cles || cles.includes(k)) throw new w.DOMException('refusé', 'QuotaExceededError'); return vraie.call(this, k, ...a); };
    }
  };
  return h;
}

// --- serveur Terrariums factice ----------------------------------------------------------
// Les routes de l'API dont l'application se sert, avec des réponses plausibles.
// Un test remplace celle qu'il veut : h.routes['GET /api/moi'] = () => ({ corps: … }),
// ou une expression régulière : h.routes.push([/^GET \/api\/socles\/[^/]+\/historique$/, f]).
// Une route qui rend une Error fait échouer fetch (panne réseau).
function serveurFactice(h, o = {}) {
  const ok = { corps: { ok: true } };
  const moi = { login: o.login || 'noe@exemple.fr', email: o.login || 'noe@exemple.fr', socles: o.socles || ['terraABC123'], partages: o.partages || {}, equipe: !!o.equipe };
  const routes = {
    'GET /api/infos': () => ({ corps: { serveur: 'terrariums', version: '2.0.0', push: o.push !== false, prefixe: 'terrarium', mqtt: { ws: '/mqtt' },
      comptes: o.sansComptes ? {} : { email: true, carnet: true, clesAcces: true } } }),
    'POST /api/compte/code': () => ok,
    'POST /api/compte/verifier': () => ({ corps: { jeton: 'JETON-COMPTE-0001', login: moi.login, socles: moi.socles, clesAcces: 1 } }),
    'POST /api/session': () => ({ corps: { jeton: 'JETON-SESSION-0001', login: moi.login, socles: moi.socles } }),
    'GET /api/moi': () => ({ corps: moi }),
    'POST /api/moi/noms': () => ok,
    'GET /api/cles': () => ({ corps: { cles: [] } }),
    'GET /api/support/acces': () => ({ corps: { acces: [] } }),
    'GET /api/support/demandes': () => ({ corps: { demandes: [] } }),
    'GET /api/push/cle': () => ({ corps: { cle: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U' } }),
    'POST /api/push/abonnement': () => ok,
    'POST /api/push/essai': () => ok,
    'POST /api/socles/revendiquer': () => ({ corps: { ok: true, socles: moi.socles } })
  };
  h.routes = Object.assign(routes, o.routes || {});
  h.routesMotifs = [];
  h.moi = moi;
  h.routeur = async (methode, chemin, req) => {
    const cle = `${methode} ${chemin}`;
    let f = h.routes[cle];
    if (!f) { const m = h.routesMotifs.find(([re]) => re.test(cle)); if (m) f = m[1]; }
    if (!f) return undefined;
    return f(req, cle);
  };
  return h;
}
const CONFIG_COMPTE = {
  broker: { url: 'wss://srv.exemple.fr/mqtt', user: 'noe@exemple.fr', pass: 'JETON-COMPTE-0001', prefixe: 'terrarium', compte: 'email' },
  serveur: { jeton: 'JETON-COMPTE-0001', login: 'noe@exemple.fr', socles: ['terraABC123'], push: true, carnet: true },
  socles: [{ id: 'terraABC123', jeton: 'ABCDEFGHIJKLMNOPQRSTUVWX', nom: 'Pythons' }]
};

// Un socle connu de l'application et en ligne : configuration posée, client
// connecté, statut, santé et états publiés.
const CONFIG_BROKER = { url: 'ws://localhost:9001/mqtt', user: '', pass: '', prefixe: 'terrarium' };
function zone(i, o = {}) {
  return { temp: 30.5 - i * 4, consigne: 32 - i * 6, chauffe: i === 0, duty: 40 - i * 10, nom: `Zone ${i + 1}`, defaut: null, mode: 'auto', ...o };
}
async function socleEnLigne(h, { id = 'terraABC123', proto = 4, version = '3.6.0', zones = [zone(0), zone(1)], sante = {}, prefixe = 'terrarium' } = {}) {
  h.bus.publier(`${prefixe}/${id}/statut`, 'en ligne', { retain: true });
  h.bus.publier(`${prefixe}/${id}/sante`, JSON.stringify({ proto, version, uptime: 3600, rssi: -60, heap: 150000, heapMin: 120000, ...sante }), { retain: true });
  zones.forEach((z, i) => h.bus.publier(`${prefixe}/${id}/zone${i + 1}/etat`, JSON.stringify(z)));
  await h.avancer(0);
}

module.exports = { creerApp, socleEnLigne, serveurFactice, zone, calme, correspond, Horloge, CONFIG_BROKER, CONFIG_COMPTE, RACINE, APP };
