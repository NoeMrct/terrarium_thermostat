'use strict';
/* Broker MQTT avec comptes et droits par socle.
   - Un socle se connecte avec son identifiant (terraXXXXXX) et le mot de passe
     de son compte d'appareil : il publie sous <prefixe>/<id>/# et lit
     <prefixe>/<id>/cmd. Rien d'autre.
   - Une application se connecte avec un identifiant d'utilisateur et son mot
     de passe (ou un jeton de session) : elle lit <prefixe>/<id>/… et écrit
     <prefixe>/<id>/cmd pour les seuls socles rattachés à son compte. Un compte
     au rôle « atelier » pilote en plus les socles en cours de montage : au
     registre de l'atelier, pas encore expédiés, sans propriétaire.
   - Un pont facultatif vers un broker amont (HiveMQ…) fait entrer les socles
     qui y restent connectés : ce qu'ils publient là-bas est republié ici, ce
     que les applications commandent ici repart là-bas.
   Tout ce qui passe alimente l'historique, l'état de la flotte et les
   notifications. */

const fs = require('fs');
const path = require('path');
const net = require('net');
const { Aedes } = require('aedes');
const { WebSocketServer, createWebSocketStream } = require('ws');
const mqtt = require('mqtt');
const EventEmitter = require('events');
const crypto = require('crypto');

const LECTURES = ['etat', 'stats', 'version', 'historique', 'plantages'];
function lectureNonSignee(charge) {
  try {
    const d = JSON.parse(String(charge));
    return !!d && typeof d === 'object' && LECTURES.includes(d.action) && d.c === undefined && d.sig === undefined && d.jeton === undefined;
  } catch (e) { return false; }
}

// Le démarrage d'un socle, en ms : de son heure (firmware 3.6) si elle est
// sûre, sinon de l'heure de réception ; moins sa durée de marche.
function demarrageDe(sante, recuMs) {
  if (!sante || typeof sante.uptime !== 'number' || !(sante.uptime >= 0)) return null;
  if (typeof sante.epoch === 'number' && sante.epoch > 1500000000) return (sante.epoch - sante.uptime) * 1000;
  return recuMs - sante.uptime * 1000;
}

class Broker extends EventEmitter {
  constructor(comptes, options = {}) {
    super();
    this.comptes = comptes;
    this.prefixe = options.prefixe || 'terrarium';
    this.adminJeton = options.adminJeton || null;
    this.flotte = {};                // id -> { statut, sante, vu, zones: {}, maj }
    this.attentes = {};              // req -> { resoudre, minuteur }
    this.auteurs = new Map();        // req -> qui : l'auteur d'une commande que le serveur envoie pour quelqu'un (chronologie)
    this.amont = null;
    this.optionsAmont = options.amont || null;
    this.journal = options.journal || (() => {});
    this.atelier = options.atelier || null;   // registre de l'atelier (lib/atelier.js), branché par le serveur
    // La flotte survit au redémarrage du serveur (donnees/flotte.json) : un
    // socle qui a redémarré pendant que le serveur était arrêté se voit quand même.
    this.fichierFlotte = options.dossier ? path.join(options.dossier, 'flotte.json') : null;
    this.flotteModifiee = false;
    this.chargerFlotte();
  }

  chargerFlotte() {
    if (!this.fichierFlotte) return;
    let lu;
    try { lu = JSON.parse(fs.readFileSync(this.fichierFlotte, 'utf8')); } catch (e) { return; }     // premier démarrage
    for (const [id, f] of Object.entries((lu && lu.socles) || {})) {
      if (!/^terra[0-9A-Za-z]{6}$/.test(id) || !f || typeof f !== 'object') continue;
      this.flotte[id] = { statut: typeof f.statut === 'string' ? f.statut : null, sante: f.sante && typeof f.sante === 'object' ? f.sante : null,
        vu: Number(f.vu) || 0, zones: f.zones && typeof f.zones === 'object' ? f.zones : {}, maj: f.maj || null,
        ...(f.majDispo !== undefined ? { majDispo: f.majDispo } : {}), santeRecue: Number(f.santeRecue) || 0,
        demarrage: Number(f.demarrage) || null, texteSante: typeof f.texteSante === 'string' ? f.texteSante : null,
        ...(typeof f.coupureVue === 'string' ? { coupureVue: f.coupureVue } : {}) };
    }
  }

  // Écrite au plus chaque minute (le serveur l'appelle), et à l'arrêt.
  sauverFlotte() {
    if (!this.fichierFlotte || !this.flotteModifiee) return false;
    this.flotteModifiee = false;
    const tmp = `${this.fichierFlotte}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, t: new Date().toISOString(), socles: this.flotte }));
      fs.renameSync(tmp, this.fichierFlotte);
      return true;
    } catch (e) { this.flotteModifiee = true; this.journal(`flotte : non écrite (${e.message})`); return false; }
  }

  async demarrer({ portTcp = 1883, serveurHttp = null, cheminWs = '/mqtt' } = {}) {
    this.aedes = await Aedes.createBroker({
      id: 'terrarium-serveur',
      authenticate: (client, username, password, cb) => this.authentifier(client, username, password, cb),
      authorizePublish: (client, packet, cb) => this.autoriserPublication(client, packet, cb),
      authorizeSubscribe: (client, sub, cb) => this.autoriserAbonnement(client, sub, cb),
      authorizeForward: (client, packet) => this.autoriserRelais(client, packet)
    });
    this.aedes.on('publish', (packet, client) => this.surPublication(packet, client));
    this.aedes.on('clientDisconnect', client => {
      this.emit('deconnexion', client.id);
      if (client.role === 'appareil') this.emit('appareil', client.socle, 'deconnexion', {});
    });
    // La liaison d'un socle telle que le broker la voit (suivi complet d'un
    // prototype) : connexion, silence au-delà du délai convenu, erreur de liaison.
    this.aedes.on('clientReady', client => {
      if (client.role === 'appareil') this.emit('appareil', client.socle, 'connexion', { client: client.id });
    });
    this.aedes.on('keepaliveTimeout', client => {
      if (client && client.role === 'appareil') this.emit('appareil', client.socle, 'silence', {});
    });
    this.aedes.on('clientError', (client, err) => {
      if (client && client.role === 'appareil') this.emit('appareil', client.socle, 'erreur de liaison', { message: String((err && err.message) || err).slice(0, 120) });
    });
    if (portTcp !== null && portTcp !== undefined && portTcp >= 0) {     // 0 : port éphémère (tests)
      this.tcp = net.createServer(this.aedes.handle);
      await new Promise((res, rej) => {
        this.tcp.once('error', rej);       // port déjà pris : l'erreur remonte au démarrage
        this.tcp.listen(portTcp, () => { this.tcp.off('error', rej); res(); });
      });
    }
    if (serveurHttp) {
      // Le navigateur demande le sous-protocole « mqtt » et ferme sans lui.
      this.wss = new WebSocketServer({ noServer: true, handleProtocols: p => (p.has('mqtt') ? 'mqtt' : false) });
      this.wss.on('connection', ws => this.aedes.handle(createWebSocketStream(ws)));
      serveurHttp.on('upgrade', (req, socket, head) => {
        if ((req.url || '').split('?')[0] !== cheminWs) { socket.destroy(); return; }
        this.wss.handleUpgrade(req, socket, head, ws => this.wss.emit('connection', ws, req));
      });
    }
    if (this.optionsAmont && this.optionsAmont.url) this.connecterAmont();
  }

  // Les clients d'abord (socles, applications) : un serveur TCP n'a fini de
  // fermer qu'une fois toutes ses connexions closes, et un socle connecté
  // retenait l'arrêt du serveur indéfiniment.
  async arreter() {
    if (this.amont) { this.amont.end(true); this.amont = null; }
    if (this.aedes) await new Promise(r => this.aedes.close(r));
    if (this.wss) this.wss.close();
    if (this.tcp) await new Promise(r => this.tcp.close(r));
  }

  // --- authentification et droits ------------------------------------------------
  authentifier(client, username, password, cb) {
    const u = username ? String(username) : '', p = password ? password.toString() : '';
    if (this.adminJeton && u === 'admin' && crypto.timingSafeEqual(crypto.createHash('sha256').update(p).digest(), crypto.createHash('sha256').update(this.adminJeton).digest())) {
      client.role = 'admin';
      return cb(null, true);
    }
    if (/^terra[0-9A-Za-z]{6}$/.test(u)) {
      if (this.comptes.authentifierAppareil(u, p)) { client.role = 'appareil'; client.socle = u; return cb(null, true); }
    } else if (u) {
      const util = this.comptes.authentifierUtilisateur(u, p);
      if (util) { client.role = 'utilisateur'; client.login = util.login; return cb(null, true); }
    }
    const e = new Error('identifiants refusés');
    e.returnCode = 4;                 // bad user name or password
    cb(e, false);
  }

  // Montage (rôle atelier) : les socles du registre de l'atelier pas encore
  // expédiés et sans propriétaire. Un socle rattaché à un client n'est plus du
  // ressort de l'atelier ; ses commandes restent signées par son code.
  accesAtelier(u, id) {
    return !!(u && u.atelier && this.atelier && this.atelier.enAtelier(id) && !this.comptes.proprietaires(id).length);
  }

  // <prefixe>/<id>/<reste> -> { id, reste } ou null
  decomposer(sujet) {
    const parts = String(sujet).split('/');
    if (parts.length < 3 || parts[0] !== this.prefixe || !/^terra[0-9A-Za-z]{6}$/.test(parts[1])) return null;
    return { id: parts[1], reste: parts.slice(2).join('/') };
  }

  autoriserPublication(client, packet, cb) {
    if (!client) return cb(null);                                 // publication interne
    if (client.role === 'admin') return cb(null);
    const s = this.decomposer(packet.topic);
    if (client.role === 'appareil') {
      if ((s && s.id === client.socle) || /^homeassistant\//.test(packet.topic)) return cb(null);
      return cb(new Error('publication hors de son sujet'));
    }
    if (client.role === 'utilisateur') {
      const u = this.comptes.utilisateur(client.login);
      if (s && s.reste === 'cmd' && (this.comptes.peutCommander(u, s.id) || this.accesAtelier(u, s.id))) return cb(null);
      // Un invité en lecture seule (F12) : les lectures non signées seulement
      // (état, statistiques, version, historique), comme le socle les accepte.
      if (s && s.reste === 'cmd' && this.comptes.possede(u, s.id) && lectureNonSignee(packet.payload)) return cb(null);
      return cb(new Error(this.comptes.possede(u, s && s.id) ? 'accès en lecture seule' : 'socle non rattaché à ce compte'));
    }
    cb(new Error('refusé'));
  }

  // Un abonnement interdit est nié (qos 128 dans le SUBACK) plutôt que
  // traité en erreur : l'application voit tout de suite quel socle ne lui est
  // pas rattaché, sans perdre sa connexion.
  autoriserAbonnement(client, sub, cb) {
    if (!client || client.role === 'admin') return cb(null, sub);
    // L'annonce du serveur (<prefixe>/serveur, retenue) est lisible par tout
    // client authentifié : c'est ce qui dit à l'application qu'elle parle à un
    // serveur Terrariums et non à un broker nu — sans sonder une API en HTTP.
    if (sub.topic === `${this.prefixe}/serveur`) return cb(null, sub);
    const s = this.decomposer(sub.topic);
    if (client.role === 'appareil') {
      if (s && s.id === client.socle && (s.reste === 'cmd' || /\/set$/.test(s.reste))) return cb(null, sub);
      return cb(null, null);
    }
    if (client.role === 'utilisateur') {
      const u = this.comptes.utilisateur(client.login);
      if (s && !/[#+]/.test(s.id) && (this.comptes.possede(u, s.id) || this.accesAtelier(u, s.id))) return cb(null, sub);
      return cb(null, null);
    }
    cb(null, null);
  }

  // Le canal de commande ne se relit pas depuis un compte utilisateur : il porte,
  // à l'ouverture d'un accès support, la clé de session en clair (signée par le
  // code, pas chiffrée), et qui la tiendrait démasquerait le mot de passe de la
  // page locale remis par le support (HX3). Un abonnement à « # » reste accordé,
  // sans ces messages ; ni l'application ni l'atelier ne les lisent.
  autoriserRelais(client, packet) {
    const s = client.role === 'utilisateur' && this.decomposer(packet.topic);
    return s && s.reste === 'cmd' ? null : packet;
  }

  // --- ce qui passe ------------------------------------------------------------------
  surPublication(packet, client) {
    const s = this.decomposer(packet.topic);
    if (!s) return;
    const texte = packet.payload.toString();
    // Tout ce qui passe pour un socle, tel quel : le suivi complet d'un
    // prototype l'enregistre (lib/suivi.js), le reste du serveur l'ignore.
    if (this.listenerCount('trafic')) {
      this.emit('trafic', s.id, s.reste, texte, { retenu: !!packet.retain, role: client ? client.role || null : null, login: client ? client.login || null : null });
    }
    const f = this.flotte[s.id] || (this.flotte[s.id] = { statut: null, sante: null, vu: 0, zones: {}, maj: null });
    f.vu = Date.now();
    this.flotteModifiee = true;
    if (s.reste === 'statut') {
      const avant = f.statut;
      f.statut = texte;
      if (avant === 'en ligne' && texte === 'hors ligne') this.emit('horsLigne', s.id);
      // Retour après une absence vue par ce serveur (pas le statut retenu rejoué au démarrage).
      if (avant === 'hors ligne' && texte === 'en ligne') this.emit('enLigne', s.id);
    } else if (s.reste === 'sante') {
      const avant = f.sante, demarrageAvant = f.demarrage;
      // La même santé rejouée (message retenu, pont amont qui se reconnecte) n'apprend rien.
      const rejouee = texte === f.texteSante;
      try { f.sante = JSON.parse(texte); f.santeRecue = Date.now(); f.texteSante = texte; } catch (e) { /* ignoré */ }
      const demarrage = demarrageDe(f.sante, f.santeRecue);
      if (demarrage) f.demarrage = demarrage;
      // Redémarrage : la durée de marche qui recule, ou un démarrage plus récent
      // que celui connu (le serveur était peut-être arrêté entre les deux santés).
      // Sans l'heure du socle, la réception fait foi, à dix minutes près.
      if (f.sante && !rejouee && avant) {
        const recule = typeof avant.uptime === 'number' && typeof f.sante.uptime === 'number' && f.sante.uptime < avant.uptime;
        const tolerance = typeof f.sante.epoch === 'number' ? 120000 : 600000;
        const nouveau = !!(demarrage && demarrageAvant && demarrage - demarrageAvant > tolerance);
        if (recule || nouveau) this.emit('redemarrage', s.id, f.sante, { demarrage: demarrage ? new Date(demarrage).toISOString() : null });
      }
      if (f.sante && !rejouee) this.emit('sante', s.id, f.sante);
      // Une coupure de courant datée par le socle (3.6) : notée une fois, même
      // apprise des heures plus tard (le socle la redit pendant 24 h).
      const c = f.sante && f.sante.coupure;
      if (c && typeof c === 'object' && Number.isFinite(c.de) && Number.isFinite(c.a) && c.a > c.de) {
        const cle = `${c.de}-${c.a}`;
        if (cle !== f.coupureVue) { f.coupureVue = cle; this.emit('coupure', s.id, c); }
      }
      if (f.sante && f.sante.maj && f.sante.maj.etape && f.sante.maj.etape !== (f.maj && f.maj.etape)) {
        f.maj = f.sante.maj;
        this.emit('maj', s.id, f.sante.maj);
      }
      // Mises à jour automatiques (F15) : une version disponible que le socle
      // n'annonçait pas encore. La première santé reçue (message retenu rejoué
      // au démarrage du serveur) sert de référence, sans prévenir à nouveau.
      const dispo = (f.sante && f.sante.majAuto && f.sante.majAuto.disponible) || null;
      if (dispo && f.majDispo !== undefined && dispo !== f.majDispo) this.emit('majDisponible', s.id, f.sante.majAuto);
      f.majDispo = dispo;
    } else if (/^zone\d+\/etat$/.test(s.reste)) {
      const zone = parseInt(s.reste.slice(4), 10) - 1;
      let etat; try { etat = JSON.parse(texte); } catch (e) { return; }
      const avant = f.zones[zone];
      f.zones[zone] = etat;
      this.emit('etat', s.id, zone, etat, avant);
    } else if (s.reste === 'reponse') {
      let r; try { r = JSON.parse(texte); } catch (e) { return; }
      const a = this.attentes[r.req];
      if (a) { clearTimeout(a.minuteur); delete this.attentes[r.req]; a.resoudre(r); }
    } else if (s.reste === 'cmd' && client && this.amont && client.role !== 'admin') {
      // Commande d'une application locale pour un socle qui vit en amont.
      this.amont.publish(packet.topic, packet.payload, { qos: 1 });
    }
  }

  // Annonce retenue du serveur : l'application qui se connecte la reçoit
  // aussitôt et sait alors qu'une API l'attend sur la même origine.
  annoncer(infos) {
    return this.publier(`${this.prefixe}/serveur`, JSON.stringify({ serveur: 'terrariums', ...infos }), true);
  }

  // Publication interne (sans client) : vue par les abonnés locaux, et par les
  // socles en amont s'il s'agit d'une commande.
  publier(sujet, charge, retain = false) {
    return new Promise(res => this.aedes.publish({ topic: sujet, payload: Buffer.from(charge), qos: 0, retain }, res));
  }

  // Commande au nom du serveur, réponse attendue : sert à vérifier un code
  // d'appairage (action protégée par le jeton, sans effet), et à porter les
  // commandes du support pendant un accès ouvert (signées avec la clé de
  // session : options.cle).
  commander(id, action, params = {}, delaiMs = 8000, options = {}) {
    return new Promise((resoudre, rejeter) => {
      const req = 'srv' + Math.random().toString(36).slice(2, 10);
      if (options.qui) {
        this.auteurs.set(req, String(options.qui).slice(0, 80));
        if (this.auteurs.size > 500) this.auteurs.delete(this.auteurs.keys().next().value);
      }
      this.attentes[req] = { resoudre, minuteur: setTimeout(() => { delete this.attentes[req]; rejeter(new Error('le socle ne répond pas')); }, delaiMs) };
      // Un socle au protocole 4 reçoit la commande signée (HMAC-SHA256 du code
      // d'appairage) : le code ne part pas en clair, vers un broker amont non plus.
      const { jeton, ...reste } = params;
      const proto = ((this.flotte[id] || {}).sante || {}).proto;
      let charge;
      if (options.cle) {
        const c = JSON.stringify({ req, action, ts: Math.floor(Date.now() / 1000), ...reste });
        charge = JSON.stringify({ c, sig: crypto.createHmac('sha256', options.cle).update(c, 'utf8').digest('hex') });
      } else if (jeton && proto >= 4) {
        const c = JSON.stringify({ req, action, ts: Math.floor(Date.now() / 1000), ...reste });
        charge = JSON.stringify({ c, sig: crypto.createHmac('sha256', jeton).update(c, 'utf8').digest('hex') });
      } else charge = JSON.stringify({ req, action, ...params });
      const sujet = `${this.prefixe}/${id}/cmd`;
      this.publier(sujet, charge);
      if (this.amont) this.amont.publish(sujet, charge, { qos: 1 });
    });
  }

  // --- pont vers un broker amont ------------------------------------------------------
  connecterAmont() {
    const o = this.optionsAmont;
    this.amont = mqtt.connect(o.url, { username: o.utilisateur || undefined, password: o.motDePasse || undefined,
      clientId: 'terrarium-serveur-' + Math.random().toString(16).slice(2, 8), reconnectPeriod: 5000, keepalive: 30 });
    this.amont.on('connect', () => {
      this.journal(`pont : connecté à ${o.url}`);
      this.amont.subscribe([`${this.prefixe}/+/statut`, `${this.prefixe}/+/+/etat`, `${this.prefixe}/+/sante`, `${this.prefixe}/+/reponse`, `${this.prefixe}/+/maj`,
        // Suivi rapproché d'un prototype (firmware 3.6) : relevés, journal et alertes en direct.
        `${this.prefixe}/+/suivi`, `${this.prefixe}/+/journal`, `${this.prefixe}/+/alerte`], { qos: 0 });
      this.emit('amontConnecte');
    });
    this.amont.on('error', e => this.journal(`pont : ${e.message}`));
    this.amont.on('message', (sujet, charge, paquet) => {
      // Republié localement sans client : les abonnés le reçoivent, et
      // surPublication l'enregistre comme n'importe quel message de socle.
      this.aedes.publish({ topic: sujet, payload: charge, qos: 0, retain: !!paquet.retain }, () => {});
    });
  }

  etatFlotte() {
    return Object.keys(this.flotte).map(id => this.resumeSocle(id));
  }

  // Ce que le socle a publié lui-même (statut, santé, état des zones) : le
  // serveur n'en sait pas plus, et ne peut rien lui commander sans son code.
  resumeSocle(id) {
    const f = this.flotte[id];
    if (!f) return null;
    const s = f.sante || {};
    return {
      id, statut: f.statut, enLigne: f.statut === 'en ligne' && Date.now() - f.vu < 180000, vu: f.vu ? new Date(f.vu).toISOString() : null,
      version: s.version, proto: s.proto, rssi: s.rssi, heap: s.heap, uptime: s.uptime, reset: s.reset, plantage: !!s.plantage, maj: f.maj,
      majAuto: s.majAuto || null,
      zones: Object.entries(f.zones).sort((a, b) => a[0] - b[0]).map(([, z]) => ({ temp: z.temp, consigne: z.consigne, nom: z.nom,
        defaut: z.defaut === '1' || z.defaut === 1 || (z.defaut && z.defaut !== '0') ? (z.defaut_libelle || true) : null }))
    };
  }

  detailSocle(id) {
    const f = this.flotte[id];
    if (!f) return null;
    return { ...this.resumeSocle(id), sante: f.sante || null,
      etatsZones: Object.entries(f.zones).sort((a, b) => a[0] - b[0]).map(([z, e]) => ({ zone: +z + 1, ...e })) };
  }

  clientsConnectes() { return this.aedes ? this.aedes.connectedClients : 0; }
  amontConnecte() { return !!(this.amont && this.amont.connected); }
}

module.exports = { Broker };
