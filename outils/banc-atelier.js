'use strict';
/* Le banc de l'atelier, partagé par test-atelier.js (le parcours complet) et
   les tests « recoins » (outils/recoins/atelier-*.test.js) : console série
   simulée (répond comme console.cpp), port Web Serial, broker en mémoire avec
   un socle qui vérifie la signature de chaque commande, la page de l'atelier
   dans jsdom, un faux serveur Terrariums pour le registre partagé. */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { JSDOM } = require('jsdom');
const { evaluerFichier } = require('./evaluer');

const DOSSIER = path.join(__dirname, '..', 'app');
const attendre = ms => new Promise(r => setTimeout(r, ms));
async function jusqua(condition, limiteMs = 8000, pas = 40) {
  const fin = Date.now() + limiteMs;
  while (Date.now() < fin) { if (condition()) return true; await attendre(pas); }
  return false;
}

// ---------------------------------------------------------------- console USB
// Répond aux lignes comme console.cpp ; « journal » garde ce qui a été reçu.
class ConsoleSocle {
  constructor(o = {}) {
    Object.assign(this, { id: 'terraA1B2C3', code: 'K7M2QXABCDEFGH2345678JKL', firmware: '3.6.0', proto: 4,
      usineOk: true, wifiOk: true, connaitWifiOff: true, vierge: false, improv: true,
      reseaux: [{ ssid: 'AtelierBanc', rssi: -48, securise: true }, { ssid: 'Voisin', rssi: -81, securise: true }] }, o);
    this.recu = [];
    this.scans = 0;
    this.etat = { web: null, wifi: null, mqtt: null, historiqueEfface: false };
    this.sortie = () => {};
    this.sortieOctets = () => {};
  }
  dire(t, apres = 5) { setTimeout(() => this.sortie(t), apres); }
  // Improv série, comme console.cpp : le scan répond un paquet par réseau, puis un vide.
  static paquetImprov(type, donnees) {
    const p = [73, 77, 80, 82, 79, 86, 1, type, donnees.length, ...donnees];
    p.push(p.reduce((x, y) => (x + y) & 255, 0), 10);
    return Uint8Array.from(p);
  }
  improvCommande(type, d) {
    if (this.vierge || !this.improv || type !== 3 || d[0] !== 4) return;
    this.scans++;
    const chaines = c => { const o = []; for (const x of c) { const b = [...Buffer.from(x, 'utf8')]; o.push(b.length, ...b); } return [4, o.length, ...o]; };
    let delai = 30;
    for (const r of this.reseaux) { const pq = ConsoleSocle.paquetImprov(4, chaines([r.ssid, String(r.rssi), r.securise ? 'YES' : 'NO'])); setTimeout(() => this.sortieOctets(pq), delai += 5); }
    setTimeout(() => this.sortieOctets(ConsoleSocle.paquetImprov(4, [4, 0])), delai + 5);
  }
  ligne(l) {
    this.recu.push(l);
    if (this.vierge) return;                       // carte sans firmware : rien ne répond
    const j = l.split(' ').filter(Boolean);
    if (l === 'jeton') return this.dire(`Appareil ${this.id}\nCode d'appairage : ${this.code}\n`);
    if (l === 'version') return this.dire(`Firmware ${this.firmware}, compile le Nov 14 2026 09:12:00, protocole ${this.proto}\n`);
    if (l === 'test usine') {
      const v = (ok, organe, detail) => `  [${ok ? ' OK ' : 'ECHEC'}] ${organe.padEnd(14)} ${detail}\n`;
      this.dire(`\n=== TEST USINE  ${this.id}  firmware ${this.firmware} ===\n` + v(true, 'ecran', 'mire affichee 1,5 s (plein puis damier)')
        + v(this.usineOk, 'sondes', this.usineOk ? '2 detectee(s) sur 2 attendue(s)' : '1 detectee(s) sur 2 attendue(s)'), 20);
      this.dire(v(true, 'memoire NVS', 'ecriture et relecture') + v(true, 'partitions', 'deux emplacements OTA de 1920 Ko')
        + v(true, 'wifi', '6 reseau(x), meilleur signal -48 dBm')
        + '  [ -- ] MOSFET         non actionnes (`test usine oui` pour une impulsion de 300 ms par tapis)\n'
        + `=== TEST USINE : ${this.usineOk ? 'OK (0' : 'ECHEC (1'} echec(s)) ===\n\n`, 80);
      return;
    }
    if (j[0] === 'motdepasse' && j[1] === 'web') { this.etat.web = { mdp: j[2], utilisateur: j[3] }; return this.dire('Enregistre.\n'); }
    // Wi-Fi d'installation (console.cpp) : 8 caractères au moins.
    if (j[0] === 'motdepasse' && j[1] === 'ap') {
      if ((j[2] || '').length < 8) return this.dire('8 caracteres minimum pour le point d\'acces.\n');
      this.etat.ap = j[2];
      return this.dire('Enregistre.\n');
    }
    if (l === 'wifi off') {
      if (this.connaitWifiOff) { this.etat.wifi = null; return this.dire('WiFi oublie : point d\'acces de configuration au prochain demarrage.\n'); }
      this.dire("Connexion a 'off'...\n");
      return this.dire('Echec de connexion : SSID ou mot de passe refuse, rien n\'est enregistre.\n', 150);
    }
    if (j[0] === 'wifi') {
      this.dire(`Connexion a '${j[1]}'...\n`);
      if (this.wifiOk) { this.etat.wifi = { ssid: j[1], mdp: j[2] }; return this.dire('Connecte, adresse 192.168.4.57. WiFi enregistre : `redemarrer` pour passer en mode station.\n', 120); }
      return this.dire('Echec de connexion : SSID ou mot de passe refuse, rien n\'est enregistre.\n', 120);
    }
    if (l === 'mqtt off') { this.etat.mqtt = null; return this.dire('MQTT enregistre. `redemarrer` pour appliquer.\n'); }
    if (j[0] === 'mqtt' && j[1] === 'tls') return this.dire(`MQTT chiffre : oui (port 8883). \`redemarrer\` pour appliquer.\n`);
    if (j[0] === 'mqtt') { this.etat.mqtt = { hote: j[1], port: +j[2], utilisateur: j[3], mdp: j[4], tls: j[5] === 'tls' }; return this.dire('MQTT enregistre. `redemarrer` pour appliquer.\n'); }
    if (l === 'effacer-historique') { this.etat.historiqueEfface = true; return this.dire('Historique efface.\n'); }
    return this.dire('Commande inconnue. `help`.\n');
  }
}

// Port Web Serial minimal : lecteur et écrivain sans flux, ce que l'atelier utilise.
function creerPort(console_, Uint8) {
  const port = { file: [], attente: null, ouvert: false, console: console_, branche: true };
  const pousserOctets = octets => {
    const o = Uint8.from(octets);
    if (port.attente) { const r = port.attente; port.attente = null; r({ value: o, done: false }); } else port.file.push(o);
  };
  const pousser = t => pousserOctets(Buffer.from(t, 'utf8'));
  console_.sortie = t => { if (port.ouvert) pousser(t); };
  console_.sortieOctets = o => { if (port.ouvert) pousserOctets(o); };
  port.open = async () => {
    port.ouvert = true;
    port.readable = { getReader: () => ({
      read: () => (port.file.length ? Promise.resolve({ value: port.file.shift(), done: false })
        : !port.ouvert ? Promise.resolve({ done: true }) : new Promise(r => { port.attente = r; })),
      cancel: async () => { port.ouvert = false; if (port.attente) { port.attente({ done: true }); port.attente = null; } },
      releaseLock() {}
    }) };
    let tampon = '';
    const imp = [];
    port.writable = { getWriter: () => ({
      write: async o => {
        const texte = [];
        for (const b of Buffer.from(o)) {
          if (imp.length < 6) {
            if (b === [73, 77, 80, 82, 79, 86][imp.length]) { imp.push(b); continue; }
            texte.push(...imp, b); imp.length = 0; continue;
          }
          imp.push(b);
          if (imp.length >= 9 && imp.length === 9 + imp[8] + 1) {
            const type = imp[7], d = imp.slice(9, imp.length - 1);
            imp.length = 0;
            setTimeout(() => console_.improvCommande(type, d), 3);
          }
        }
        tampon += Buffer.from(texte).toString('utf8');
        let i;
        while ((i = tampon.indexOf('\n')) >= 0) { const l = tampon.slice(0, i).trim(); tampon = tampon.slice(i + 1); setTimeout(() => console_.ligne(l), 3); }
      },
      releaseLock() {}
    }) };
  };
  port.close = async () => { port.ouvert = false; };
  port.debrancher = () => { port.ouvert = false; port.branche = false; if (port.attente) { port.attente({ done: true }); port.attente = null; } };
  return port;
}

// ------------------------------------------------------------ broker et banc
function correspond(filtre, sujet) {
  const f = filtre.split('/'), s = sujet.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (f[i] !== '+' && f[i] !== s[i]) return false;
  }
  return f.length === s.length;
}
class Broker {
  constructor() { this.clients = new Set(); this.retenus = new Map(); this.connexions = []; }
  publier(sujet, charge, retain) {
    if (retain) this.retenus.set(sujet, charge);
    for (const c of this.clients) if (c.subs.some(f => correspond(f, sujet))) setTimeout(() => c.recevoir(sujet, charge, false), 1);
  }
  connect(url, opts) { const c = new Client(this, url, opts); this.connexions.push({ url, opts }); return c; }
}
class Client extends EventEmitter {
  constructor(b, url, opts) {
    super(); this.b = b; this.subs = []; this.connected = false;
    setTimeout(() => { this.connected = true; b.clients.add(this); this.emit('connect'); }, 5);
  }
  recevoir(sujet, charge, retain) { if (this.connected) this.emit('message', sujet, { toString: () => charge }, { retain }); }
  // Le verdict de chaque abonnement est rendu comme par mqtt.js (0 accordé,
  // 128 refusé) : le serveur refuse un socle qui n'est pas à son registre.
  subscribe(l, cb) {
    const codes = [];
    for (const f of [].concat(l)) {
      if (this.b.refuse && this.b.refuse(f)) { codes.push(128); this.b.refus = (this.b.refus || 0) + 1; continue; }
      codes.push(0);
      this.subs.push(f);
      for (const [s, c] of this.b.retenus) if (correspond(f, s)) setTimeout(() => this.recevoir(s, c, true), 1);
    }
    if (typeof cb === 'function') setTimeout(() => cb(null, codes), 2);
  }
  unsubscribe(l) { const x = [].concat(l); this.subs = this.subs.filter(f => !x.includes(f)); }
  publish(sujet, charge, opts, cb) { this.b.publier(sujet, String(charge), !!(opts && opts.retain)); if (typeof cb === 'function') cb(); }
  end() { this.connected = false; this.b.clients.delete(this); this.emit('close'); }
}

// Le socle sur le banc : il répond à « cmd » et refuse une signature fausse.
class SocleBanc {
  constructor(b, o) {
    Object.assign(this, { prefixe: 'terrarium', uptime: 600, roms: ['28FF0000000000A1', '28FF0000000000B2'], echecIdent: new Set(), echecEssai: new Set(),
      version: null, connaitExpedier: true, dureeIdent: 1500, dureeEssai: 200 }, o);
    // Température de chaque sonde du bus, que les bancs font varier.
    this.tempsSondes = Object.fromEntries(this.roms.map(r => [r, 23.5]));
    this.expedition = null;
    this.b = b; this.ident = null; this.identResultat = ''; this.essai = { zone: 0, resultat: '' };
    this.refus = 0; this.liaisons = [null, null]; this.zones = [{ temp: 24.1, consigne: 32, defaut: '0', defaut_libelle: 'OK' }, { temp: 22.0, consigne: 28, defaut: '0', defaut_libelle: 'OK' }];
    // Les réglages d'usine de chaque zone (controle.cpp), relus par le contrôle de sortie.
    this.reglagesZones = [{ jour: 32, nuit: 26, max: 40, bande: 2, rampe: 45, debutJour: 480, debutNuit: 1200 },
      { jour: 28, nuit: 24, max: 40, bande: 2, rampe: 45, debutJour: 480, debutNuit: 1200 }];
    this.base = `${this.prefixe}/${this.id}`;
    this.client = { subs: [`${this.base}/cmd`], recevoir: (s, c) => this.commande(c) };
    b.clients.add(this.client);
  }
  enLigne() {
    this.b.publier(`${this.base}/statut`, 'en ligne', true);
    this.b.publier(`${this.base}/sante`, JSON.stringify({ proto: 4, uptime: this.uptime, reset: 'mise sous tension', ...(this.version ? { version: this.version } : {}) }), true);
    this.zones.forEach((z, i) => this.b.publier(`${this.base}/zone${i + 1}/etat`, JSON.stringify(z), true));
  }
  horsLigne() { this.b.publier(`${this.base}/statut`, 'hors ligne', true); }
  repondre(req, ok, corps) { this.b.publier(`${this.base}/reponse`, JSON.stringify({ req, ok, ...corps }), false); }
  commande(charge) {
    let d = JSON.parse(charge);
    if (d.c) {
      const attendu = crypto.createHmac('sha256', this.code).update(d.c).digest('hex');
      const interieur = JSON.parse(d.c);
      if (attendu !== d.sig) { this.refus++; return this.repondre(interieur.req, false, { erreur: 'signature invalide' }); }
      d = interieur;
    } else if (!['etat', 'stats', 'version', 'historique'].includes(d.action) && d.jeton !== this.code) {
      this.refus++; return this.repondre(d.req, false, { erreur: 'jeton invalide' });
    }
    const z = d.z;
    switch (d.action) {
      case 'etat': return this.repondre(d.req, true, { uptime: this.uptime, entretienS: (this.entretien || 0) * 60,
        sante: { webProtege: true, service: { actif: !!this.serviceActif } },
        zones: this.zones.map((x, i) => ({ temp: x.temp, consigne: x.consigne, defaut: x.defaut === '1' ? x.defaut_libelle : null, ...this.reglagesZones[i] })) });
      // Lecture des réglages généraux : elle exige le code (comme protocole.cpp), sans effet.
      case 'globaux': this.globaux = (this.globaux || 0) + 1; return this.repondre(d.req, true, { amperes: 3, watts: 20, volts: 12 });
      case 'sondes': return this.repondre(d.req, true, { sondes: {
        sondes: this.roms.map(r => ({ rom: r, temp: this.tempsSondes[r], zone: this.liaisons.indexOf(r) })), parasite: false,
        liaisons: this.liaisons.map(r => (r ? { rom: r, presente: true } : null)),
        identification: this.ident !== null ? { zone: this.ident + 1, restantS: 117 } : null, resultat: this.identResultat } });
      case 'identifier':
        this.ident = z;
        setTimeout(() => {
          this.ident = null;
          if (this.echecIdent.has(z)) { this.echecIdent.delete(z); this.identResultat = `Zone ${z + 1} : identification abandonnee, aucune sonde n'a varie d'1 C a elle seule`; return; }
          const rom = this.roms[z];
          this.liaisons[z] = rom;
          this.identResultat = `Zone ${z + 1} : sonde ${rom} identifiee (+1.4 C). Sonde ${rom} liee a la zone ${z + 1}`;
        }, this.dureeIdent);
        return this.repondre(d.req, true, { message: `Zone ${z + 1} : serrez sa sonde dans la main` });
      case 'essai':
        if (z === undefined) return this.repondre(d.req, true, { essai: { zone: this.essai.zone, restantS: this.essai.zone ? 590 : 0, resultat: this.essai.resultat, ...(this.essai.bilan ? { bilan: this.essai.bilan } : {}) } });
        this.essaisLances = [...(this.essaisLances || []), { z, banc: d.banc === true }];
        this.essai = { zone: z + 1, resultat: '' };
        this.minuteurEssai = setTimeout(() => {
          const echec = this.echecEssai.has(z);
          const hausse = echec ? 0.1 : (this.hausses ? this.hausses[z] : 0.62), secondes = echec ? 600 : 65;
          this.essai = { zone: 0, resultat: echec
            ? `zone ${z + 1} : ECHEC, +0.1 C en 10 min. Verifier le 12 V, le tapis, son bilame, le MOSFET (borne ${z ? 'TX2, GPIO17' : 'RX2, GPIO16'}), et que la sonde est bien sur la plaque.`
            : `zone ${z + 1} OK : sa sonde a pris +0.6 C en 1 min 05 s, l'autre rien. Tapis, MOSFET et sonde de cette zone sont bien associes.` };
          // Le bilan chiffré d'essai.cpp (firmware 3.6) : seulement pour un essai « banc ».
          if (d.banc === true) {
            this.essai.bilan = { zone: z + 1, verdict: echec ? 'echec' : 'ok', banc: true, depart: 24.1, hausse, autre: 0.05, secondes,
              pente: Math.round(hausse / (secondes / 60) * 100) / 100 };
          }
        }, this.dureeEssai);
        // Le texte d'essai.cpp : l'atelier y lit la hausse attendue.
        return this.repondre(d.req, true, { message: `Zone ${z + 1} : chauffe seule a pleine puissance, verdict des que sa sonde gagne 0.5 C (10 min au plus). Ne pas laisser sans surveillance.` });
      // Tout couper (AT23) : arrêts et chauffe suspendue, comme protocole.cpp.
      case 'stop-essai':
        clearTimeout(this.minuteurEssai);
        this.arrets = [...(this.arrets || []), 'stop-essai'];
        if (this.essai.zone) this.essai = { zone: 0, resultat: `zone ${this.essai.zone} : essai arrete` };
        return this.repondre(d.req, true, { message: 'essai arrete' });
      case 'stop-identifier':
        this.arrets = [...(this.arrets || []), 'stop-identifier'];
        this.ident = null;
        return this.repondre(d.req, true, { message: 'identification arretee' });
      case 'entretien':
        if (!Number.isInteger(d.minutes) || d.minutes < 0 || d.minutes > 240) return this.repondre(d.req, false, { erreur: 'entretien : minutes 0 a 240' });
        this.entretien = d.minutes;
        this.arrets = [...(this.arrets || []), `entretien ${d.minutes}`];
        return this.repondre(d.req, true, { entretienS: d.minutes * 60 });
      // Contrôle de sortie : remise d'usine d'une zone, du support, de l'alimentation.
      case 'zone':
        this.remises = [...(this.remises || []), { action: 'zone', z: d.z, jour: d.jour, nuit: d.nuit }];
        Object.assign(this.reglagesZones[d.z], { jour: d.jour, nuit: d.nuit, max: d.max, bande: d.bande, rampe: d.rampe, debutJour: d.debutJour, debutNuit: d.debutNuit });
        return this.repondre(d.req, true, {});
      case 'service':
        this.remises = [...(this.remises || []), { action: 'service', op: d.op }];
        this.serviceActif = false;
        return this.repondre(d.req, true, {});
      // Lever les défauts (comme protocole.cpp) : les zones repartent, et le disent.
      case 'reset':
        this.reset = (this.reset || 0) + 1;
        this.zones.forEach((x, i) => { Object.assign(x, { defaut: '0', defaut_libelle: 'OK' }); this.b.publier(`${this.base}/zone${i + 1}/etat`, JSON.stringify(x), false); });
        return this.repondre(d.req, true, {});
      // Firmware 3.5.1 : fin d'atelier par le réseau (comme protocole.cpp).
      case 'expedier':
        if (!this.connaitExpedier) return this.repondre(d.req, false, { erreur: 'action inconnue' });
        if (d.id !== this.id) return this.repondre(d.req, false, { erreur: 'expedier : identifiant de ce socle attendu (id)' });
        this.expedition = { broker: d.broker === false };
        return this.repondre(d.req, true, { expedition: { wifiOublie: true, brokerOublie: d.broker === false, ecran: true } });
      // Firmware 3.6 : suivi rapproché d'un prototype (comme protocole.cpp).
      case 'suivi':
        if (!this.connaitSuivi) return this.repondre(d.req, false, { erreur: 'action inconnue' });
        if (d.periode !== undefined) {
          if (!Number.isInteger(d.periode) || d.periode < 0 || d.periode > 300) return this.repondre(d.req, false, { erreur: 'suivi : periode 0 (couper) a 300 s, jours 1 a 400' });
          this.suivi = d.periode ? { periode: d.periode, jours: d.jours || 35, jusqua: Math.floor(Date.now() / 1000) + (d.jours || 35) * 86400 } : { periode: 0, jours: 0, jusqua: 0 };
          this.suiviRegle = (this.suiviRegle || 0) + 1;
        }
        return this.repondre(d.req, true, { suivi: this.suivi || { periode: 0, jours: 0, jusqua: 0 } });
      default: return this.repondre(d.req, false, { erreur: 'action inconnue' });
    }
  }
}

// ------------------------------------------------------------------- l'atelier
// « avant(w, etat) » : ce qui doit précéder le chargement (API du navigateur
// absentes ou en panne) ; « session » : le sessionStorage de l'onglet.
function creerAtelier({ broker, stockage = null, session = null, fetch = null, serveur = '', avant = null } = {}) {
  // « serveur » : l'adresse que le déploiement écrit dans la balise de la page.
  const html = fs.readFileSync(path.join(DOSSIER, 'atelier.html'), 'utf8')
    .replace('<meta name="terrarium-serveur" content="">', `<meta name="terrarium-serveur" content="${serveur}">`);
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://atelier.exemple.fr/atelier.html', pretendToBeVisual: true });
  const w = dom.window;
  for (const s of w.document.querySelectorAll('script[src]')) s.remove();
  if (stockage) for (const [k, v] of Object.entries(stockage)) w.localStorage.setItem(k, v);
  if (session) for (const [k, v] of Object.entries(session)) w.sessionStorage.setItem(k, v);
  Object.defineProperty(w, 'crypto', { value: crypto.webcrypto, configurable: true });
  w.TextEncoder = TextEncoder;
  w.TextDecoder = TextDecoder;
  w.isSecureContext = true;
  const etat = { port: null, ports: [], autorises: [], impressions: 0, telechargements: [], choixPort: 0 };
  const ecouteurs = {};
  Object.defineProperty(w.navigator, 'serial', { configurable: true, value: {
    requestPort: async () => {
      if (!etat.port) { const e = new Error('aucun port'); e.name = 'NotFoundError'; throw e; }
      etat.choixPort++;
      etat.ports.push(etat.port);
      if (!etat.autorises.includes(etat.port)) etat.autorises.push(etat.port);
      return etat.port;
    },
    // Chrome retient un port choisi : il le redonne tant qu'il est branché.
    getPorts: async () => etat.autorises.filter(p => p.branche),
    addEventListener(type, f) { (ecouteurs[type] = ecouteurs[type] || []).push(f); }
  } });
  w.print = () => { etat.impressions++; };
  w.URL.createObjectURL = blob => { etat.telechargements.push(blob); return 'blob:essai'; };
  // jsdom ne télécharge pas : le clic sur le lien « download » est noté, sans navigation.
  const clicLien = w.HTMLAnchorElement.prototype.click;
  w.HTMLAnchorElement.prototype.click = function () { if (this.hasAttribute('download')) etat.noms = [...(etat.noms || []), this.getAttribute('download')]; else clicLien.call(this); };
  w.URL.revokeObjectURL = () => {};
  if (fetch) w.fetch = fetch;
  w.mqtt = { connect: (url, opts) => broker.connect(url, opts) };
  if (avant) avant(w, etat);
  evaluerFichier(dom, path.join(DOSSIER, 'qr.js'));
  evaluerFichier(dom, path.join(DOSSIER, 'atelier.js'));
  const $ = s => w.document.querySelector(s);
  const $$ = s => [...w.document.querySelectorAll(s)];
  const A = w.Atelier;
  A._delais({ reponse: 3000, sondage: 60, essai: 60, identite: 300, essaisIdentite: 3, scan: 600, enchainement: 50, branchement: 30, envoi: 30, sortie: 300 });
  // Le rendu suit chaque action après un court délai : on attend l'élément,
  // on clique, puis on laisse le rendu se faire.
  const cliquer = async sel => {
    let el = null;
    await jusqua(() => (el = typeof sel === 'string' ? $(sel) : sel), 3000);
    if (!el) throw new Error('introuvable : ' + sel);
    el.click();
    await attendre(50);
  };
  const soumettre = async f => { f.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })); await attendre(50); };
  const texte = sel => ($(sel) || {}).textContent || '';
  // Une carte branchée remplace la précédente (débranchée) ; « autorise » : Chrome
  // la reconnaît sans fenêtre de choix, et l'annonce par l'événement « connect ».
  const brancher = (c, { autorise = false } = {}) => {
    if (etat.port) etat.port.branche = false;
    etat.port = creerPort(c, w.Uint8Array);
    if (autorise) {
      etat.autorises.push(etat.port);
      for (const f of ecouteurs.connect || []) f({ target: etat.port });
    }
    return etat.port;
  };
  const lireBlob = b => new Promise(r => { const f = new w.FileReader(); f.onload = () => r(f.result); f.readAsText(b); });
  // Chrome annonce la carte débranchée par l'événement « disconnect » de navigator.serial.
  const annoncerDebranchement = () => { for (const f of ecouteurs.disconnect || []) f({ target: etat.port }); };
  return { w, $, $$, A, etat, cliquer, soumettre, texte, brancher, lireBlob, annoncerDebranchement };
}

// Les contrôles avant le 12 V (AT5) : tous cochés, puis validés.
async function validerControles(a) {
  if (!await jusqua(() => a.$('#fiche [data-action="controles-valider"]'), 2000)) return false;
  for (let i = 0; i < 8; i++) {
    const c = a.$('#fiche [data-controle]:not(:checked)');
    if (!c) break;
    c.click();
    await attendre(40);
  }
  await a.cliquer('#fiche [data-action="controles-valider"]');
  return true;
}

async function regler(a, r) {
  await a.cliquer('[data-action="reglages"]');
  const champ = (id, v) => { if (v !== undefined) a.$(id).value = v; };
  champ('#r-url', r.url); champ('#r-ssid', r.ssid); champ('#r-wifi-mdp', r.wifiMdp);
  await a.cliquer(`[data-liaison="${r.liaison}"]`);
  champ('#r-serveur', r.serveur); champ('#r-admin', r.admin); champ('#r-s-hote', r.sHote); champ('#r-s-port', r.sPort);
  champ('#r-b-ws', r.ws); champ('#r-b-hote', r.hote); champ('#r-b-port', r.port); champ('#r-b-user', r.user); champ('#r-b-mdp', r.mdp);
  champ('#r-rodage', r.rodage);
  await a.soumettre(a.$('#form-reglages'));
}

// Un faux serveur Terrariums pour le registre partagé : comptes (Noé
// administrateur, Jean au rôle atelier), registre à révisions comme
// serveur/lib/atelier.js (conflits, secrets retirés), Wi-Fi commun, alertes.
function fauxServeurAtelier(SERVEUR) {
  const comptes = { 'noe@exemple.fr': { admin: true, atelier: false }, 'jean@exemple.fr': { admin: false, atelier: true }, 'client@exemple.fr': { admin: false, atelier: false } };
  const sessions = new Map(), d = { rev: 0, socles: {}, lots: {}, wifi: null, coffre: {} }, requetes = [];
  // Le coffre des secrets (lib/coffre.js) : ce qu'il garde, sans les valeurs.
  const resumeCoffre = id => { const x = d.coffre[id]; return x ? { code: !!x.code, web: !!x.web, ap: !!x.ap, garder: !!x.garder, maj: x.maj } : null; };
  // enLigne : ce que /api/atelier/en-ligne rend (null : serveur d'avant cette
  // route). ecritureBloquee : les PUT échouent comme sous un refus CORS.
  const options = { enLigne: [], clients: undefined, ecritureBloquee: false };
  let code = null;
  const fetch = async (url, o = {}) => {
    const u = new URL(url, 'https://atelier.exemple.fr/');
    const corps = o.body ? JSON.parse(o.body) : {};
    const jeton = ((o.headers || {}).Authorization || '').replace(/^Bearer /, '');
    const methode = o.method || 'GET';
    requetes.push({ chemin: u.pathname, methode, jeton, corps });
    const rep = (status, x) => ({ ok: status < 300, status, json: async () => JSON.parse(JSON.stringify(x)) });
    if (u.pathname === '/firmware/manifest.json') return rep(404, null);
    if (u.origin !== SERVEUR) return rep(404, {});
    if (u.pathname === '/api/compte/code') { code = { email: corps.email, code: '424242' }; return rep(200, { ok: true }); }
    if (u.pathname === '/api/compte/verifier') {
      if (!code || corps.code !== code.code || corps.email !== code.email) return rep(401, { erreur: 'code invalide ou expiré' });
      const j = `session-${corps.email}-${sessions.size}`;
      sessions.set(j, corps.email);
      const c = comptes[corps.email];
      return rep(200, { jeton: j, login: corps.email, admin: c.admin, atelier: c.admin || c.atelier });
    }
    if (u.pathname === '/api/session' && methode === 'DELETE') { sessions.delete(jeton); return rep(200, { ok: true }); }
    const qui = sessions.get(jeton);
    if (!qui) return rep(401, { erreur: 'session requise' });
    const c = comptes[qui];
    if (u.pathname === '/api/moi') return rep(200, { login: qui, admin: c.admin, atelier: c.admin || c.atelier });
    if (!(c.admin || c.atelier)) return rep(403, { erreur: 'réservé à l\'atelier' });
    if (methode === 'PUT' && options.ecritureBloquee) throw new TypeError('Failed to fetch');
    if (u.pathname === '/api/atelier/en-ligne') {
      if (!options.enLigne) return rep(404, { erreur: 'route inconnue' });
      return rep(200, { t: Date.now(), socles: options.enLigne.map(x => ({ ...x, registre: d.socles[x.id] ? { etat: d.socles[x.id].etat, etape: d.socles[x.id].etape } : null })),
        ...(c.admin && options.clients !== undefined ? { clients: options.clients } : {}) });
    }
    if (u.pathname === '/api/admin/appareils') return rep(201, { id: corps.id, motDePasse: 'mdpAppareil88' });
    if (u.pathname === '/api/atelier/registre') {
      const depuis = +u.searchParams.get('depuis') || 0;
      return rep(200, { rev: d.rev, socles: Object.values(d.socles).filter(x => x.rev > depuis), lots: Object.values(d.lots).filter(x => x.rev > depuis),
        ...(d.wifi && d.wifi.rev > depuis ? { wifi: d.wifi } : depuis === 0 && !d.wifi ? { wifi: null } : {}),
        ...(options.sansCoffre ? {} : { coffre: Object.fromEntries(Object.keys(d.coffre).map(id => [id, resumeCoffre(id)])) }),
        moi: { login: qui, role: c.admin ? 'admin' : 'atelier', alertes: { email: c.email !== false } } });
    }
    let m = /^\/api\/atelier\/socles\/(terra\w{6})$/.exec(u.pathname);
    if (m && methode === 'PUT') {
      const cur = d.socles[m[1]], f = { ...corps.socle };
      delete f.code; delete f.web;
      if (cur && (corps.base || 0) !== cur.rev && !(!corps.base && (f.maj || 0) > (cur.maj || 0))) return rep(409, { erreur: 'fiche changée', socle: cur });
      d.socles[m[1]] = { ...f, id: m[1], rev: ++d.rev, par: qui };
      if (f.etat === 'expedie' && d.coffre[m[1]] && !d.coffre[m[1]].garder) delete d.coffre[m[1]];
      return rep(200, { socle: d.socles[m[1]], rev: d.rev });
    }
    m = /^\/api\/atelier\/socles\/(terra\w{6})\/(rodage|historique|dossier)$/.exec(u.pathname);
    if (m && methode === 'GET') {
      const s = d.socles[m[1]];
      if (!s) return rep(404, { erreur: 'socle absent du registre de l\'atelier' });
      if (m[2] === 'rodage') return rep(200, { id: m[1], rapport: options.rapport || null });
      if (m[2] === 'historique' && u.searchParams.get('format') === 'csv') {
        // Les mesures en CSV (tableur français), comme le serveur : texte, pas JSON.
        if (options.csv instanceof Error) throw options.csv;
        const n = options.csv === 'refus' ? 500 : 200;
        return { ok: n < 300, status: n, text: async () => `\ufeffepoch;date (heure de Paris)\r\n${(options.points || []).map(p => `${p[0]};${new Date(p[0] * 1000).toISOString()}`).join('\r\n')}\r\n` };
      }
      if (m[2] === 'historique') return rep(200, { format: ['epoch', 't1', 'consigne1', 't2', 'consigne2'], points: options.points || [] });
      return rep(200, { id: m[1], fiche: s, dossier: options.dossier || [] });
    }
    m = /^\/api\/atelier\/socles\/(terra\w{6})\/secrets$/.exec(u.pathname);
    if (m) {
      if (options.sansCoffre) return rep(404, { erreur: 'route inconnue' });
      const id = m[1];
      if (methode === 'PUT') {
        const cur = d.coffre[id] || {};
        for (const k of ['code', 'web', 'ap', 'garder']) if (corps[k] !== undefined) cur[k] = corps[k];
        cur.maj = new Date().toISOString();
        d.coffre[id] = cur;
        return rep(200, { coffre: resumeCoffre(id) });
      }
      if (methode === 'GET') return d.coffre[id] ? rep(200, { secrets: { id, ...d.coffre[id], illisibles: [] } }) : rep(404, { erreur: 'rien au coffre pour ce socle' });
      if (methode === 'DELETE') { const e = !!d.coffre[id]; delete d.coffre[id]; return rep(200, { efface: e }); }
    }
    m = /^\/api\/atelier\/lots\/(lot-[0-9a-z]+)$/.exec(u.pathname);
    if (m && methode === 'PUT') { d.lots[m[1]] = { id: m[1], nom: corps.nom, cree: corps.cree, rev: ++d.rev }; return rep(200, { lot: d.lots[m[1]], rev: d.rev }); }
    if (u.pathname === '/api/atelier/wifi' && methode === 'PUT') { d.wifi = { ssid: corps.ssid, motDePasse: corps.motDePasse, rev: ++d.rev, par: qui }; return rep(200, { wifi: { ssid: corps.ssid, rev: d.wifi.rev }, rev: d.rev }); }
    if (u.pathname === '/api/atelier/alertes') { c.email = corps.email; return rep(200, { alertes: { email: corps.email } }); }
    return rep(404, { erreur: 'route inconnue' });
  };
  // Le serveur écrit lui-même une fiche (rodage conclu) : révision nouvelle.
  const ecrire = (id, f) => { d.socles[id] = { ...d.socles[id], ...f, rev: ++d.rev, par: 'serveur' }; };
  return { fetch, d, requetes, sessions, comptes, ecrire, options };
}
// Connexion d'un poste par le code reçu « par e-mail ».
async function connecter(a, email) {
  if (a.$('#reglages').hidden) await a.cliquer('[data-action="reglages"]');
  a.$('#r-email').value = email;
  await a.cliquer('[data-action="code"]');
  await jusqua(() => !a.$('#bloc-code').hidden);
  a.$('#r-code').value = '424242';
  await a.cliquer('[data-action="connecter"]');
  await jusqua(() => !!a.A._session());
}

module.exports = { attendre, jusqua, ConsoleSocle, creerPort, correspond, Broker, Client, SocleBanc, creerAtelier, validerControles, regler, fauxServeurAtelier, connecter };
