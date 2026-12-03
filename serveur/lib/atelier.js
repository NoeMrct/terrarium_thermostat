'use strict';
/* Atelier : le registre du montage des socles, partagé par les postes.
   -----------------------------------------------------------------------------
   La page Atelier (app/atelier.html) suit chaque socle de la console USB à
   l'expédition. Connectée au serveur avec un compte administrateur ou au rôle
   « atelier », elle range ici ce qu'elle sait de chaque socle : tous les postes
   voient le même registre, et le serveur prend le relais pendant le rodage.

   - Registre (donnees/atelier.json, réécrit atomiquement) : une fiche par
     socle, des lots, une révision qui croît à chaque écriture. Un poste ne
     relit que ce qui a changé depuis sa dernière révision ; il écrit une fiche
     en disant de quelle révision il part, et une fiche changée entre-temps par
     un autre poste (ou par le serveur pendant le rodage) lui est rendue au lieu
     d'être écrasée.
   - Aucun secret du socle dans le registre : ni code d'appairage, ni mot de
     passe de la page locale ou du Wi-Fi d'installation. Le poste qui a monté le
     socle les verse au coffre (lib/coffre.js) : chiffrés, relus par l'équipe
     depuis n'importe quel poste, chaque lecture tracée, effacés à l'expédition
     chez un client (sauf un prototype de l'équipe, marqué « garder »).
   - Wi-Fi du banc : saisi une fois pour tout l'atelier, rendu aux postes
     connectés. Son mot de passe est chiffré (AES-256-GCM) par une clé tirée du
     jeton d'administration, qui ne vit pas avec les données : les sauvegardes
     ne le contiennent pas en clair.
   - Rodage : pour un socle relié à ce serveur, le serveur note lui-même
     redémarrages, défauts et coupures, et conclut à la fin, page fermée ou
     non. L'équipe de l'atelier (administrateurs, rôle atelier) est prévenue par
     e-mail et sur ses navigateurs abonnés : fin de rodage, incident, socle
     disparu. Les alertes proches sont groupées en un seul message.
   - Socles en ligne : un socle déjà réglé (monté ici ou ailleurs, réparé, de
     retour) qu'on rebranche sur le 12 V rejoint ce serveur sans repasser par
     l'USB. La page les demande ici pour les reprendre aux essais de chauffe
     ou au rodage : ceux que personne ne possède, et ceux du compte qui
     demande. Les socles des clients n'y sont jamais. */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Coffre } = require('./coffre');

const ID = /^terra[0-9A-Za-z]{6}$/;
const LOT = /^lot-[0-9a-z]{1,24}$/;
const TAILLE_MAX_FICHE = 48 * 1024;
// Champs que le serveur écrit lui-même, et secrets qui ne doivent pas venir.
const CHAMPS_SERVEUR = ['rev', 'par', 'recu'];
const CHAMPS_SECRETS = ['code', 'web', 'ap', 'jeton', 'motDePasse'];
const ETATS = ['actif', 'pret', 'expedie', 'cote'];
// Un socle hors ligne à la fin du rodage : attendu un moment, puis rodage échoué.
const ATTENTE_FIN_MS = 30 * 60000;
// Santé publiée chaque minute : plus vieille que cela, le socle n'est plus là.
const SANTE_FRAICHE_MS = 5 * 60000;
// Un socle publie au moins chaque minute (santé, état des zones) : sans signe
// depuis trois minutes, il n'est plus compté parmi les socles en ligne.
const PRESENCE_MS = 3 * 60000;

const deux = n => String(n).padStart(2, '0');
function duree(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  const hh = Math.floor(m / 60), mm = m % 60;
  return mm ? `${hh} h ${deux(mm)}` : `${hh} h`;
}
// Défaut d'une zone tel que le socle le publie, en mots (ou null).
function defautDe(z) {
  if (!z) return null;
  const d = z.defaut;
  if (d === true || d === 1 || d === '1') return z.defaut_libelle && z.defaut_libelle !== 'OK' ? String(z.defaut_libelle) : 'DÉFAUT';
  if (typeof d === 'string' && d.length > 1 && d.toUpperCase() !== 'OK') return d;
  return null;
}
const texteCourt = (x, n = 200) => String(x === undefined || x === null ? '' : x).replace(/\p{Cc}/gu, ' ').trim().slice(0, n);

class Atelier {
  constructor(dossier, { cleSecrete = null, comptes = null, broker = null, audit = null, notifications = null, courriel = null,
    historique = null, evenements = null,
    journal = () => {}, lien = null, delaiAlertesMs = 120000, delaiHorsLigneMs = 5 * 60000, maintenant = () => Date.now() } = {}) {
    this.chemin = path.join(dossier, 'atelier.json');
    this.comptes = comptes; this.broker = broker; this.audit = audit;
    this.historique = historique; this.evenements = evenements;
    // Le dossier de fabrication de chaque socle, sans plafond : journal, incidents,
    // étapes, tels qu'ils passent (donnees/atelier/dossiers/<id>.ndjson).
    this.dossierFabrication = path.join(dossier, 'atelier', 'dossiers');
    this.archive = new Map();        // id -> lignes déjà au dossier (genre|t|texte)
    this.etatsArchives = new Map();  // id -> dernier { etat, etape } écrit au dossier
    this.journal = journal;
    this.maintenant = maintenant;
    this.cle = Atelier.cleChiffrement(dossier, cleSecrete);
    this.coffre = new Coffre(dossier, { cleSecrete, audit, maintenant });
    this.d = { v: 1, rev: 0, lots: {}, socles: {}, wifi: null };
    this.charger();
    this.alertes = new AlertesAtelier({ comptes, notifications, courriel, journal, lien, delaiMs: delaiAlertesMs });
    this.delaiHorsLigneMs = delaiHorsLigneMs;
    this.absences = new Map();       // id -> minuteur de l'alerte « hors ligne »
  }

  // La clé du Wi-Fi partagé : tirée du jeton d'administration (hors des
  // données sauvegardées) ; à défaut, d'un secret aléatoire gardé à part.
  static cleChiffrement(dossier, secret) {
    let ikm = secret ? String(secret) : null;
    if (!ikm) {
      const f = path.join(dossier, 'atelier.cle');
      try { ikm = fs.readFileSync(f, 'utf8').trim(); } catch (e) { ikm = ''; }
      if (!ikm) {
        ikm = crypto.randomBytes(32).toString('hex');
        fs.mkdirSync(dossier, { recursive: true });
        fs.writeFileSync(f, ikm + '\n', { mode: 0o600 });
      }
    }
    return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(ikm), Buffer.from('terrariums'), Buffer.from('atelier/wifi'), 32));
  }
  chiffrer(texte) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.cle, iv);
    const ct = Buffer.concat([c.update(String(texte), 'utf8'), c.final()]);
    return { iv: iv.toString('base64'), ct: ct.toString('base64'), tag: c.getAuthTag().toString('base64') };
  }
  dechiffrer(x) {
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', this.cle, Buffer.from(x.iv, 'base64'));
      d.setAuthTag(Buffer.from(x.tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(x.ct, 'base64')), d.final()]).toString('utf8');
    } catch (e) { return null; }      // clé changée (nouveau jeton d'administration) : à ressaisir
  }

  // --- registre ----------------------------------------------------------------------
  charger() {
    try {
      const lu = JSON.parse(fs.readFileSync(this.chemin, 'utf8'));
      if (lu && lu.v === 1) {
        const socles = {}, lots = {};
        for (const [id, s] of Object.entries(lu.socles || {})) if (ID.test(id) && s && typeof s === 'object') socles[id] = s;
        for (const [id, l] of Object.entries(lu.lots || {})) if (LOT.test(id) && l && typeof l === 'object') lots[id] = l;
        this.d = { v: 1, rev: Number(lu.rev) || 0, lots, socles, wifi: lu.wifi && typeof lu.wifi === 'object' ? lu.wifi : null };
      }
    } catch (e) { /* premier démarrage */ }
  }
  sauver() {
    const tmp = `${this.chemin}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.d));
    fs.renameSync(tmp, this.chemin);
  }
  socle(id) { return ID.test(String(id)) ? this.d.socles[id] || null : null; }
  // Un socle « en atelier » : au registre et pas encore expédié. C'est ce que le
  // rôle atelier peut piloter sur le broker.
  enAtelier(id) { const s = this.socle(id); return !!s && s.etat !== 'expedie'; }
  static enRodage(s) {
    return !!s && s.etat === 'actif' && s.etape === 4 && !!s.rodage && typeof s.rodage === 'object' && !s.rodage.verdict
      && Number.isFinite(s.rodage.debut) && Number.isFinite(s.rodage.fin);
  }
  // Le serveur surveille les rodages qu'il voit passer : socles reliés à lui.
  surveille(s) { return Atelier.enRodage(s) && s.liaison === 'serveur'; }

  vueWifi() {
    const w = this.d.wifi;
    if (!w) return null;
    const mdp = w.mdp ? this.dechiffrer(w.mdp) : '';
    return { ssid: w.ssid, motDePasse: mdp === null ? null : mdp, rev: w.rev, par: w.par, maj: w.maj };
  }
  // Ce qu'un poste n'a pas encore vu (tout, depuis 0).
  vue(depuis = 0) {
    const d = Number(depuis) || 0;
    const w = this.d.wifi && this.d.wifi.rev > d ? this.vueWifi() : undefined;
    return {
      rev: this.d.rev,
      socles: Object.values(this.d.socles).filter(s => s.rev > d),
      lots: Object.values(this.d.lots).filter(l => l.rev > d),
      ...(w !== undefined ? { wifi: w } : {}),
      ...(d === 0 && !this.d.wifi ? { wifi: null } : {}),
      // Ce que le coffre garde pour chaque socle (sans les valeurs) : peu de chose, toujours en entier.
      coffre: this.coffre.liste()
    };
  }

  // Une fiche venue d'un poste : ce qui ressemble à un secret est retiré, la
  // taille bornée. Le reste est l'affaire de la page (son format évolue).
  static nettoyer(id, rec) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) throw new Error('fiche attendue');
    const f = JSON.parse(JSON.stringify(rec));
    for (const k of [...CHAMPS_SERVEUR, ...CHAMPS_SECRETS]) delete f[k];
    f.id = id;
    if (f.etat !== undefined && !ETATS.includes(f.etat)) throw new Error('état inconnu');
    if (f.etape !== undefined && !(Number.isInteger(f.etape) && f.etape >= 1 && f.etape <= 5)) throw new Error('étape : 1 à 5');
    if (f.lot !== undefined && f.lot !== null && !LOT.test(String(f.lot))) throw new Error('lot invalide');
    if (JSON.stringify(f).length > TAILLE_MAX_FICHE) throw new Error('fiche trop grande');
    return f;
  }

  // base : la révision de la fiche d'où part le poste (0 : il ne l'a jamais vue).
  ecrireSocle(id, rec, base, qui) {
    if (!ID.test(String(id))) throw new Error('identifiant de socle invalide');
    const f = Atelier.nettoyer(id, rec);
    const cur = this.d.socles[id];
    const b = Number(base) || 0;
    if (cur && b !== cur.rev) {
      // Un registre d'avant le partage, versé pour la première fois : la fiche
      // la plus récente l'emporte. Sinon, l'autre poste a écrit entre-temps.
      if (b !== 0 || !((Number(f.maj) || 0) > (Number(cur.maj) || 0))) return { conflit: true, socle: cur };
    }
    const fiche = { ...f, rev: ++this.d.rev, par: qui, recu: this.maintenant() };
    this.d.socles[id] = fiche;
    this.sauver();
    this.archiver(fiche, cur, qui);
    if (fiche.etat === 'expedie' && (!cur || cur.etat !== 'expedie')) {
      if (this.audit) this.audit.noter({ qui, action: 'atelier.expedier', cible: id, details: fiche.lot ? { lot: fiche.lot } : null });
      // Chez un client, le code d'appairage ne vit plus que sur l'étiquette.
      this.coffre.surExpedition(id, qui);
    }
    // Un socle sorti de l'atelier qui y revient (repris en ligne sans USB, ou
    // repassé par la console) : au journal d'audit, comme sa sortie.
    if (cur && cur.etat === 'expedie' && fiche.etat !== 'expedie' && this.audit) {
      this.audit.noter({ qui, action: 'atelier.reprendre', cible: id, details: { par: fiche.reprise ? 'en ligne, sans USB' : 'console' } });
    }
    // Un socle sorti du rodage n'a plus d'alerte « hors ligne » en attente.
    if (!Atelier.enRodage(fiche)) this.oublierAbsence(id);
    return { socle: fiche };
  }

  ecrireLot(id, lot, qui) {
    if (!LOT.test(String(id))) throw new Error('identifiant de lot invalide');
    const nom = texteCourt(lot && lot.nom, 80);
    if (!nom) throw new Error('nom du lot attendu');
    const cur = this.d.lots[id];
    const cree = Number(lot.cree) || (cur && cur.cree) || this.maintenant();
    const l = { id, nom, cree, rev: ++this.d.rev, par: qui };
    this.d.lots[id] = l;
    this.sauver();
    return l;
  }

  ecrireWifi({ ssid, motDePasse }, qui) {
    const s = String(ssid || ''), m = String(motDePasse || '');
    if (!s || Buffer.byteLength(s) > 32 || /\s/.test(s)) throw new Error('nom du Wi-Fi : 1 à 32 caractères, sans espace');
    if (m.length > 64 || /\s/.test(m) || (m && m.length < 8)) throw new Error('mot de passe du Wi-Fi : 8 à 64 caractères, sans espace (ou aucun)');
    const avant = this.d.wifi;
    this.d.wifi = { ssid: s, mdp: m ? this.chiffrer(m) : null, rev: ++this.d.rev, par: qui, maj: this.maintenant() };
    this.sauver();
    if (this.audit && (!avant || avant.ssid !== s || !!avant.mdp !== !!m || (avant.mdp && this.dechiffrer(avant.mdp) !== m))) {
      this.audit.noter({ qui, action: 'atelier.wifi', cible: s, details: { motDePasse: m ? 'chiffré' : 'aucun' } });
    }
    return { ssid: s, rev: this.d.wifi.rev, par: qui, maj: this.d.wifi.maj };
  }
  oublierWifi(qui) {
    if (!this.d.wifi) return false;
    const ssid = this.d.wifi.ssid;
    // Une révision nouvelle : les postes apprennent l'oubli à leur prochaine lecture.
    this.d.wifi = { ssid: '', mdp: null, rev: ++this.d.rev, par: qui, maj: this.maintenant(), oublie: true };
    this.sauver();
    if (this.audit) this.audit.noter({ qui, action: 'atelier.wifi.oublier', cible: ssid });
    return true;
  }

  // --- surveillance du rodage ----------------------------------------------------------
  brancher(broker) {
    this.broker = broker;
    broker.on('redemarrage', (id, sante) => {
      const s = this.socle(id);
      if (this.surveille(s)) this.incident(s, `redémarrage${sante && sante.reset ? ` (${texteCourt(sante.reset, 60)})` : ''}`, true);
    });
    broker.on('etat', (id, zone, etat, avant) => {
      const s = this.socle(id);
      if (!this.surveille(s) || avant === undefined) return;     // l'état retenu rejoué n'est pas un événement
      const d = defautDe(etat);
      if (d && d !== defautDe(avant)) this.incident(s, `zone ${zone + 1} : ${texteCourt(d, 60)}`, true);
    });
    broker.on('horsLigne', id => {
      const s = this.socle(id);
      if (!this.surveille(s)) return;
      this.incident(s, 'hors ligne', false);
      this.oublierAbsence(id);
      const m = setTimeout(() => {
        this.absences.delete(id);
        const x = this.socle(id);
        if (!this.surveille(x)) return;
        this.alertes.signaler({ socle: id, type: 'horsligne', grave: true,
          texte: `hors ligne depuis ${duree(this.delaiHorsLigneMs)} pendant le rodage : alimentation, Wi-Fi du banc ?` });
      }, this.delaiHorsLigneMs);
      if (m.unref) m.unref();
      this.absences.set(id, m);
    });
    broker.on('enLigne', id => {
      const s = this.socle(id);
      this.oublierAbsence(id);
      if (this.surveille(s)) this.incident(s, 'de retour en ligne', false);
    });
  }
  oublierAbsence(id) {
    const m = this.absences.get(id);
    if (m) { clearTimeout(m); this.absences.delete(id); }
  }
  arreter() {
    for (const m of this.absences.values()) clearTimeout(m);
    this.absences.clear();
    this.alertes.arreter();
  }

  noter(s, texte) {
    s.journal = Array.isArray(s.journal) ? s.journal : [];
    s.journal.push({ t: this.maintenant(), texte, par: 'serveur' });
    if (s.journal.length > 200) s.journal.splice(0, s.journal.length - 200);
    s.maj = this.maintenant();
  }
  publier(s) {
    const avant = { etat: s.etat, etape: s.etape };
    s.rev = ++this.d.rev;
    s.par = 'serveur';
    s.recu = this.maintenant();
    this.sauver();
    this.archiver(s, avant, 'serveur');
  }

  // --- dossier de fabrication -------------------------------------------------------------
  // Ce que la fiche garde a des plafonds (200 lignes de journal, 100 incidents) :
  // le dossier n'en a pas. Chaque ligne du journal et des incidents, et chaque
  // changement d'étape ou d'état, y entre une fois, même arrivée en retard
  // (poste resté hors ligne).
  vusDuDossier(id) {
    if (this.archive.has(id)) return this.archive.get(id);
    const vus = new Set();
    for (const l of this.dossierDe(id)) if (l.genre !== 'etape') vus.add(`${l.genre}|${l.t}|${l.texte}`);
    this.archive.set(id, vus);
    return vus;
  }
  archiver(s, avant, qui) {
    if (!ID.test(String(s && s.id))) return;
    const vus = this.vusDuDossier(s.id);
    const lignes = [];
    const ajouter = (genre, x, extra = {}) => {
      if (!x || !Number.isFinite(Number(x.t))) return;
      const l = { t: Number(x.t), genre, texte: texteCourt(x.texte, 500), ...extra, par: x.par ? texteCourt(x.par, 120) : null };
      const cle = `${genre}|${l.t}|${l.texte}`;
      if (vus.has(cle)) return;
      vus.add(cle);
      lignes.push(l);
    };
    for (const j of Array.isArray(s.journal) ? s.journal : []) ajouter('journal', j);
    for (const i of s.rodage && Array.isArray(s.rodage.incidents) ? s.rodage.incidents : []) ajouter('incident', i, { grave: !!(i && i.grave) });
    const e = { etat: s.etat || null, etape: s.etape || null };
    const prec = this.etatsArchives.get(s.id) || (avant ? { etat: avant.etat || null, etape: avant.etape || null } : null);
    if (!prec || prec.etat !== e.etat || prec.etape !== e.etape) {
      lignes.push({ t: this.maintenant(), genre: 'etape', texte: `${e.etat || '—'}, étape ${e.etape || '—'}`, ...e, par: texteCourt(qui, 120) || null });
    }
    this.etatsArchives.set(s.id, e);
    if (!lignes.length) return;
    lignes.sort((a, b) => a.t - b.t);
    try {
      fs.mkdirSync(this.dossierFabrication, { recursive: true });
      fs.appendFileSync(path.join(this.dossierFabrication, `${s.id}.ndjson`), lignes.map(l => JSON.stringify(l)).join('\n') + '\n');
    } catch (err) { this.journal(`atelier : dossier de ${s.id} non écrit (${err.message})`); }
  }
  // Le dossier complet d'un socle, du plus ancien au plus récent.
  dossierDe(id) {
    if (!ID.test(String(id))) return [];
    try {
      return fs.readFileSync(path.join(this.dossierFabrication, `${id}.ndjson`), 'utf8').split('\n').filter(Boolean)
        .map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
    } catch (e) { return []; }
  }

  // --- rapport de rodage, sur les mesures que le serveur a gardées ------------------------
  // Seuils : ceux que la page a mis dans la fiche au lancement, sinon ceux-ci —
  // l'exigence du banc de précision : 95 % du temps à ±0,5 °C, 1 °C de
  // dépassement au plus.
  static seuilsRodage(s) {
    const x = (s && s.rodage && s.rodage.seuils) || {};
    const n = (v, d, min, max) => (Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max ? Number(v) : d);
    return { tolerance: n(x.tolerance, 0.5, 0.2, 5), dansTolerance: n(x.dansTolerance, 95, 0, 100), depassement: n(x.depassement, 1, 0.2, 10),
      couverture: n(x.couverture, 95, 0, 100), miseEnTemperatureMin: n(x.miseEnTemperatureMin, 90, 5, 600) };
  }
  rapportRodage(s, finMs = null) {
    if (!this.historique || !s || !s.rodage || !Number.isFinite(s.rodage.debut)) return null;
    const debutS = Math.floor(s.rodage.debut / 1000);
    const finS = Math.floor(Math.min(finMs || s.rodage.fin, this.maintenant()) / 1000);
    if (finS <= debutS) return null;
    const seuils = Atelier.seuilsRodage(s);
    const pts = this.historique.lire(s.id, debutS, finS, 60, Infinity);
    const minutes = Math.max(1, Math.round((finS - debutS) / 60));
    const trous = this.historique.trous(s.id, debutS, finS, 300);
    const sansDonneesS = trous.reduce((n, [a, b]) => n + (b - a), 0);
    // Appelées sur des listes non vides seulement (chaque usage le vérifie).
    const arrondi = (v, n = 2) => Math.round(v * 10 ** n) / 10 ** n;
    const moyenne = t => t.reduce((a, b) => a + b, 0) / t.length;
    const zones = [0, 1].map(z => {
      const ti = 1 + 2 * z, ci = 2 + 2 * z;
      const mesures = pts.filter(p => p[ti] !== null && p[ti] !== undefined && p[ci] !== null && p[ci] !== undefined);
      if (!mesures.length) return { zone: z + 1, points: 0 };
      // Mise en température : la première minute à la tolérance près.
      const atteinte = mesures.findIndex(p => Math.abs(p[ti] - p[ci]) / 100 <= seuils.tolerance);
      const { tenue, ambiante, aFond } = tenueConsigne(mesures, z, seuils.tolerance);
      const ecarts = tenue.map(p => (p[ti] - p[ci]) / 100);
      const temps = mesures.map(p => p[ti] / 100);
      const alertes = { defaut: 0, tropChaud: 0, derive: 0 };
      for (const p of pts) { const a = p[9 + z]; if (a === 1) alertes.defaut++; else if (a === 2) alertes.tropChaud++; else if (a === 3) alertes.derive++; }
      const chauffe = pts.map(p => p[7 + z]).filter(v => v !== null && v !== undefined);
      const demande = pts.map(p => p[5 + z]).filter(v => v !== null && v !== undefined);
      return {
        zone: z + 1, points: mesures.length,
        miseEnTemperatureMin: atteinte >= 0 ? Math.round((mesures[atteinte][0] - debutS) / 60) : null,
        dansTolerance: tenue.length ? arrondi(100 * ecarts.filter(e => Math.abs(e) <= seuils.tolerance).length / tenue.length, 1) : null,
        depassementMax: ecarts.length ? arrondi(Math.max(0, ...ecarts)) : null,
        sousConsigneMax: ecarts.length ? arrondi(Math.max(0, ...ecarts.map(e => -e))) : null,
        ecartMoyen: ecarts.length ? arrondi(moyenne(ecarts.map(Math.abs))) : null,
        min: arrondi(Math.min(...temps)), max: arrondi(Math.max(...temps)), moyenne: arrondi(moyenne(temps)),
        chauffeMoyenne: chauffe.length ? arrondi(moyenne(chauffe), 1) : null, demandeMoyenne: demande.length ? arrondi(moyenne(demande), 1) : null,
        // Hors tenue : plus chaude que sa consigne sans avoir chauffé depuis un
        // quart d'heure, ou en dessous tapis à fond depuis cinq minutes.
        sansChauffeMin: ambiante.length, sansChauffeMax: ambiante.length ? arrondi(Math.max(...ambiante.map(p => (p[ti] - p[ci]) / 100))) : null,
        aFondMin: aFond.length, aFondManqueMax: aFond.length ? arrondi(Math.max(...aFond.map(p => (p[ci] - p[ti]) / 100))) : null,
        alertesMin: alertes
      };
    });
    const rssi = pts.map(p => p[11]).filter(v => v !== null && v !== undefined);
    const memoire = pts.map(p => p[12]).filter(v => v !== null && v !== undefined);
    const evts = this.evenements ? this.evenements.lire(s.id, { depuis: new Date(s.rodage.debut).toISOString(), limite: 1000 })
      .filter(e => Date.parse(e.t) <= finS * 1000) : [];
    const compte = type => evts.filter(e => e.type === type).length;
    const r = {
      t: this.maintenant(), debut: s.rodage.debut, fin: finS * 1000, minutes, seuils,
      couverture: arrondi(100 * Math.min(minutes, pts.length) / minutes, 1), sansDonneesMin: Math.round(sansDonneesS / 60),
      trous: trous.slice(0, 50).map(([a, b]) => ({ de: a * 1000, a: b * 1000 })), trousTotal: trous.length,   // les 50 premiers, et combien
      zones, redemarrages: compte('redemarrage'), horsLigne: compte('hors ligne'), coupures: compte('coupure'),
      rssi: rssi.length ? { min: Math.min(...rssi), moyenne: arrondi(moyenne(rssi), 0) } : null,
      memoireMin: memoire.length ? Math.min(...memoire) : null
    };
    // Ce qui ne passe pas, en mots (virgule décimale) : le verdict s'appuie dessus.
    const fr = x => String(x).replace('.', ',');
    const ko = [];
    if (pts.length && r.couverture < seuils.couverture) ko.push(`mesures sur ${fr(r.couverture)} % du rodage seulement (${duree(sansDonneesS * 1000)} sans données)`);
    for (const z of zones) {
      if (!z.points) continue;
      if (z.miseEnTemperatureMin === null) ko.push(`zone ${z.zone} : jamais à sa consigne (à ±${fr(seuils.tolerance)} °C)`);
      else if (z.miseEnTemperatureMin > seuils.miseEnTemperatureMin) ko.push(`zone ${z.zone} : consigne atteinte en ${z.miseEnTemperatureMin} min (plus de ${seuils.miseEnTemperatureMin})`);
      if (z.dansTolerance !== null && z.dansTolerance < seuils.dansTolerance) ko.push(`zone ${z.zone} : à ±${fr(seuils.tolerance)} °C ${fr(z.dansTolerance)} % du temps (moins de ${fr(seuils.dansTolerance)} %)`);
      if (z.depassementMax !== null && z.depassementMax > seuils.depassement) ko.push(`zone ${z.zone} : jusqu'à +${fr(z.depassementMax)} °C au-dessus de sa consigne`);
      // À l'atelier, rien ne chauffe une zone à sa place : un tapis commandé à
      // tort (MOSFET), ou la zone voisine qui la chauffe à travers le socle.
      if (z.sansChauffeMax !== null && z.sansChauffeMax > seuils.depassement) ko.push(`zone ${z.zone} : jusqu'à +${fr(z.sansChauffeMax)} °C au-dessus de sa consigne sans chauffer (${z.sansChauffeMin} min) : tapis alimenté à tort, ou chauffée par la zone voisine ?`);
      // Tapis à fond sans tenir la consigne, hors des montées : il chauffe mal.
      if (z.aFondMin > Math.max(1, minutes / 100)) ko.push(`zone ${z.zone} : sous sa consigne tapis à fond ${z.aFondMin} min (jusqu'à −${fr(z.aFondManqueMax)} °C) : tapis trop faible ou mal posé ?`);
      if (z.alertesMin.defaut) ko.push(`zone ${z.zone} : ${z.alertesMin.defaut} min en défaut`);
    }
    if (r.coupures) ko.push(`${r.coupures} coupure(s) de courant`);
    r.problemes = ko;
    return r;
  }

  incident(s, texte, grave) {
    if (!Array.isArray(s.rodage.incidents)) s.rodage.incidents = [];
    s.rodage.incidents.push({ t: this.maintenant(), texte, grave: !!grave, par: 'serveur' });
    if (s.rodage.incidents.length > 100) s.rodage.incidents.splice(0, s.rodage.incidents.length - 100);
    this.noter(s, `Rodage : ${texte}`);
    this.publier(s);
    if (grave) this.alertes.signaler({ socle: s.id, type: 'incident', grave: true, texte: `${texte} pendant le rodage` });
  }

  // Ce que le serveur sait d'un socle : sa dernière santé et quand elle est venue.
  etatSocle(id) {
    const f = (this.broker && this.broker.flotte[id]) || null;
    if (!f) return { enLigne: false };
    const recue = f.santeRecue || 0;
    const maintenant = this.maintenant();
    return {
      enLigne: f.statut === 'en ligne' && !!f.sante && maintenant - recue < SANTE_FRAICHE_MS,
      uptime: f.sante && typeof f.sante.uptime === 'number' ? f.sante.uptime + (maintenant - recue) / 1000 : null,
      zones: Object.entries(f.zones || {}).sort((a, b) => a[0] - b[0]).map(([, z]) => z),
      vu: f.vu || null
    };
  }

  // Les socles en ligne que l'atelier peut reprendre sans USB : alimentés,
  // reliés à ce serveur, et à personne d'autre — sans propriétaire (jamais
  // rattachés à un client), ou rattachés au compte qui demande. Pour chacun,
  // ce qu'il a publié lui-même (version, durée de marche, mesures, défauts) et
  // où il en est au registre. Les socles des clients ne sont pas du ressort de
  // l'atelier : ils n'y figurent pas, et seul un administrateur apprend
  // combien il y en a (pour ne pas chercher un socle resté sur un compte). Un
  // socle expédié que son acheteur n'a rattaché à aucun compte reste le sien :
  // le rôle atelier ne le voit pas non plus ; un administrateur, qui a déjà
  // toute la flotte dans la console, le voit (socle de retour sur le banc).
  enLigne(qui = {}) {
    const flotte = (this.broker && this.broker.flotte) || {};
    const maintenant = this.maintenant();
    const login = qui.login ? String(qui.login).toLowerCase() : null;
    const nombre = x => (x !== null && x !== undefined && x !== '' && Number.isFinite(Number(x)) ? Number(x) : null);
    const socles = [];
    let clients = 0;
    for (const [id, f] of Object.entries(flotte)) {
      if (!ID.test(id) || f.statut !== 'en ligne' || maintenant - (f.vu || 0) > PRESENCE_MS) continue;
      const proprietaires = this.comptes ? this.comptes.proprietaires(id) : [];
      const aMoi = !!login && proprietaires.some(u => String(u.login).toLowerCase() === login);
      if (proprietaires.length && !aMoi) { clients++; continue; }
      const s = f.sante || {}, fiche = this.d.socles[id];
      if (fiche && fiche.etat === 'expedie' && qui.role !== 'admin' && !aMoi) continue;
      const zones = [];
      for (const [i, z] of Object.entries(f.zones || {})) {
        if (!z || typeof z !== 'object' || !(+i >= 0 && +i < 8)) continue;
        const d = defautDe(z);
        zones[+i] = { temp: nombre(z.temp), consigne: nombre(z.consigne), defaut: d ? texteCourt(d, 60) : null };
      }
      socles.push({
        id, vu: f.vu,                 // vu depuis moins de trois minutes (filtré plus haut)
        version: typeof s.version === 'string' ? texteCourt(s.version, 24) : null,
        proto: nombre(s.proto),
        uptime: typeof s.uptime === 'number' ? Math.max(0, Math.round(s.uptime + (maintenant - (f.santeRecue || maintenant)) / 1000)) : null,
        rssi: nombre(s.rssi),
        zones: Array.from(zones, z => z || null),
        registre: fiche ? { etat: fiche.etat || null, etape: fiche.etape || null } : null,
        ...(aMoi ? { aMoi: true } : {})
      });
    }
    socles.sort((a, b) => Buffer.compare(Buffer.from(a.id), Buffer.from(b.id)));
    return { t: maintenant, socles, ...(qui.role === 'admin' ? { clients } : {}) };
  }

  // Les rodages arrivés à terme : verdict du serveur. Appelé chaque minute.
  tourner() {
    const maintenant = this.maintenant();
    for (const s of Object.values(this.d.socles)) {
      if (!this.surveille(s) || maintenant < s.rodage.fin) continue;
      const e = this.etatSocle(s.id);
      let ok, texte;
      if (!e.enLigne) {
        if (maintenant - s.rodage.fin < ATTENTE_FIN_MS) continue;     // il reviendra peut-être
        ok = false;
        texte = `hors ligne à la fin du rodage${e.vu ? ` (dernier signe il y a ${duree(maintenant - e.vu)})` : ''}`;
      } else {
        const ecouleS = (maintenant - s.rodage.debut) / 1000;
        const redemarre = !(e.uptime >= ecouleS - 90);
        const defauts = e.zones.map((z, i) => (defautDe(z) ? `zone ${i + 1} : ${defautDe(z)}` : '')).filter(Boolean);
        const graves = (s.rodage.incidents || []).filter(i => i && i.grave).map(i => String(i.texte));
        // Le rapport chiffré : tenue des consignes, dépassements, couverture des mesures.
        const rapport = this.rapportRodage(s);
        if (rapport) s.rodage.rapport = rapport;
        const problemes = [...new Set([...(redemarre ? [`a redémarré pendant le rodage (en marche depuis ${duree(e.uptime * 1000)})`] : []), ...defauts, ...graves,
          ...(rapport ? rapport.problemes : [])])];
        ok = !problemes.length;
        texte = ok ? `En marche depuis ${duree(e.uptime * 1000)}, sans redémarrage ni défaut${rapport ? resumeRapport(rapport) : ''}` : problemes.join(' ; ');
      }
      s.rodage.verdict = { ok, texte, t: maintenant, par: 'serveur' };
      this.noter(s, `Rodage : ${ok ? 'réussi' : 'échoué'} — ${texte} (verdict du serveur)`);
      if (ok) { s.etat = 'pret'; s.etape = 5; s.echec = null; } else s.echec = { etape: 4, texte, t: maintenant };
      this.publier(s);
      this.oublierAbsence(s.id);
      this.alertes.signaler({ socle: s.id, type: ok ? 'pret' : 'echec', grave: !ok,
        texte: ok ? 'rodage réussi, prêt pour l\'étiquette' : `rodage échoué — ${texte}` });
    }
  }

  // --- routes /api/atelier/… (administrateurs et rôle atelier) --------------------------
  async traiter(api, req, res, methode, chemin, url, qui) {
    if (methode === 'GET' && chemin === '/api/atelier/registre') {
      const u = qui.login ? this.comptes.utilisateur(qui.login) : null;
      return api.json(res, 200, { ...this.vue(url.searchParams.get('depuis')),
        moi: { login: qui.login, role: qui.role, alertes: u ? this.comptes.alertesAtelier(u) : null } });
    }
    if (methode === 'GET' && chemin === '/api/atelier/en-ligne') return api.json(res, 200, this.enLigne(qui));
    const mS = /^\/api\/atelier\/socles\/(terra[0-9A-Za-z]{6})$/.exec(chemin);
    if (mS && methode === 'PUT') {
      const d = await api.lireJson(req);
      let r;
      try { r = this.ecrireSocle(mS[1], d.socle, d.base, qui.qui); }
      catch (e) { return api.erreur(res, 400, e.message); }
      if (r.conflit) return api.json(res, 409, { erreur: 'fiche changée entre-temps par un autre poste ou par le serveur', socle: r.socle });
      return api.json(res, 200, { socle: r.socle, rev: this.d.rev });
    }
    // Le dossier de fabrication complet, et le rapport du rodage (en cours ou fini).
    const mD = /^\/api\/atelier\/socles\/(terra[0-9A-Za-z]{6})\/(dossier|rodage|historique)$/.exec(chemin);
    if (mD && methode === 'GET') {
      const s = this.socle(mD[1]);
      if (!s) return api.erreur(res, 404, 'socle absent du registre de l\'atelier');
      if (mD[2] === 'dossier') return api.json(res, 200, { id: s.id, fiche: s, dossier: this.dossierDe(s.id) });
      if (mD[2] === 'rodage') {
        const fin = s.rodage && s.rodage.verdict ? s.rodage.fin : this.maintenant();
        return api.json(res, 200, { id: s.id, rapport: this.rapportRodage(s, fin) });
      }
      // L'historique du serveur pour un socle du registre (courbe du rodage dans la fiche).
      return api.repondreHistorique(res, s.id, url);
    }
    // Coffre : les secrets d'un socle, versés par le poste qui l'a monté.
    // Le rôle atelier : les socles du registre, ou sans propriétaire (montage).
    const mC = /^\/api\/atelier\/socles\/(terra[0-9A-Za-z]{6})\/secrets$/.exec(chemin);
    if (mC) {
      const id = mC[1];
      if (qui.role !== 'admin' && !this.socle(id) && this.comptes && this.comptes.proprietaires(id).length) {
        return api.json(res, 403, { erreur: 'socle d\'un client, hors du registre de l\'atelier : réservé aux administrateurs', droits: 'admin' });
      }
      if (methode === 'PUT') {
        const d = await api.lireJson(req);
        try { return api.json(res, 200, { coffre: this.coffre.ecrire(id, d, qui.qui) }); }
        catch (e) { return api.erreur(res, 400, e.message); }
      }
      if (methode === 'GET') {
        const r = this.coffre.lire(id, qui.qui);
        return r ? api.json(res, 200, { secrets: r }) : api.erreur(res, 404, 'rien au coffre pour ce socle');
      }
      if (methode === 'DELETE') return api.json(res, 200, { efface: this.coffre.effacer(id, qui.qui) });
      return api.erreur(res, 405, 'méthode non prise en charge');
    }
    const mL = /^\/api\/atelier\/lots\/([^/]+)$/.exec(chemin);
    if (mL && methode === 'PUT') {
      const d = await api.lireJson(req);
      try { return api.json(res, 200, { lot: this.ecrireLot(mL[1], d, qui.qui), rev: this.d.rev }); }
      catch (e) { return api.erreur(res, 400, e.message); }
    }
    if (chemin === '/api/atelier/wifi') {
      if (methode === 'PUT') {
        const d = await api.lireJson(req);
        try { return api.json(res, 200, { wifi: this.ecrireWifi(d, qui.qui), rev: this.d.rev }); }
        catch (e) { return api.erreur(res, 400, e.message); }
      }
      if (methode === 'DELETE') return api.json(res, 200, { oublie: this.oublierWifi(qui.qui), rev: this.d.rev });
    }
    if (methode === 'POST' && chemin === '/api/atelier/alertes') {
      if (!qui.login) return api.erreur(res, 400, 'alertes : propres à un compte (pas au jeton d\'administration)');
      const d = await api.lireJson(req);
      if (typeof d.email !== 'boolean') return api.erreur(res, 400, 'email : true ou false');
      return api.json(res, 200, { alertes: this.comptes.definirAlertesAtelier(qui.login, d.email) });
    }
    return api.erreur(res, 404, 'route inconnue');
  }
}

// Tenue de la consigne d'une zone, minute par minute, avec les règles du banc
// de précision (sim/precision.cpp) et du Suivi : la mise en température et
// chaque déplacement de la consigne (réglage, rampe du matin ou du soir) ne
// comptent pas tant que la zone n'y est pas arrivée — à la tolérance près, ou
// passée de l'autre côté ; une montée qui n'aboutit pas en 90 minutes finit
// par compter, une descente attend (un tapis ne refroidit pas). Mis à part :
// plus chaude que sa consigne sans avoir chauffé depuis un quart d'heure, et
// en dessous tapis à fond depuis cinq minutes. Le reste, c'est la tenue.
const MONTEE_MAX_S = 90 * 60, CONSIGNE_POSEE_S = 300, CHAUFFE_RECENTE_S = 900, A_FOND_S = 300;
function tenueConsigne(mesures, z, tolerance) {
  const ti = 1 + 2 * z, ci = 2 + 2 * z, di = 5 + z, hi = 7 + z;
  const tenue = [], ambiante = [], aFond = [];
  let ref = null, precC = null, bougeA = null, transition = false, sens = 0, depuis = 0, chauffeA = null, aFondDepuis = null;
  for (const p of mesures) {
    const t = p[0], c = p[ci] / 100, e = (p[ti] - p[ci]) / 100;
    if (ref === null) {
      ref = c;
      if (Math.abs(e) > tolerance) { transition = true; sens = e < 0 ? 1 : -1; depuis = t; }
    } else {
      if (Math.abs(c - precC) >= 0.01) bougeA = t;
      if (Math.abs(c - ref) >= 0.5) {
        const s = c > ref ? 1 : -1;
        if (!transition || s !== sens) { transition = true; sens = s; depuis = t; }
        ref = c;
      } else if (!transition && t - bougeA >= CONSIGNE_POSEE_S) ref = c;   // une dérive lente (saison) n'est pas un déplacement
    }
    precC = c;
    if (transition && (bougeA === null || t - bougeA >= CONSIGNE_POSEE_S)
      && (Math.abs(e) <= tolerance || (sens > 0 ? e > 0 : e < 0) || (sens > 0 && t - depuis > MONTEE_MAX_S))) transition = false;
    if (p[hi] > 0) chauffeA = t;
    if (p[di] >= 99.5) aFondDepuis = aFondDepuis === null ? t : aFondDepuis; else aFondDepuis = null;
    if (transition) continue;
    if (e > tolerance && (chauffeA === null || t - chauffeA > CHAUFFE_RECENTE_S)) ambiante.push(p);
    else if (e < -tolerance && aFondDepuis !== null && t - aFondDepuis >= A_FOND_S) aFond.push(p);
    else tenue.push(p);
  }
  return { tenue, ambiante, aFond };
}

// Le verdict en une ligne : ce que disent les mesures.
function resumeRapport(r) {
  const z = r.zones.filter(x => x.points);
  if (!z.length) return '';
  return ` ; ${z.map(x => `zone ${x.zone} à ±${r.seuils.tolerance} °C ${x.dansTolerance === null ? '—' : `${String(x.dansTolerance).replace('.', ',')} %`} du temps`).join(', ')}`
    + ` ; mesures ${String(r.couverture).replace('.', ',')} % du rodage`;
}

// --- alertes de l'atelier -------------------------------------------------------------
// Ce qui arrive en quelques minutes part ensemble : un rodage de dix socles
// lancés ensemble donne un e-mail, pas dix.
class AlertesAtelier {
  constructor({ comptes, notifications, courriel, journal, lien, delaiMs }) {
    Object.assign(this, { comptes, notifications, courriel, journal, lien, delaiMs });
    this.file = [];
    this.minuteur = null;
    this.envoyees = 0;
  }
  signaler(e) {
    this.file.push({ ...e, t: Date.now() });
    if (!this.minuteur) {
      this.minuteur = setTimeout(() => { this.vider().catch(err => this.journal(`atelier : alertes non envoyées (${err.message})`)); }, this.delaiMs);
      if (this.minuteur.unref) this.minuteur.unref();
    }
  }
  arreter() { clearTimeout(this.minuteur); this.minuteur = null; }

  static resume(evts) {
    const n = t => evts.filter(e => e.type === t).length;
    const pret = n('pret'), echec = n('echec'), incident = n('incident') + n('horsligne');
    const parts = [];
    if (pret) parts.push(`${pret} rodage${pret > 1 ? 's' : ''} réussi${pret > 1 ? 's' : ''}`);
    if (echec) parts.push(`${echec} rodage${echec > 1 ? 's' : ''} échoué${echec > 1 ? 's' : ''}`);
    if (incident) parts.push(`${incident} incident${incident > 1 ? 's' : ''}`);
    return parts.join(', ');
  }

  async vider() {
    clearTimeout(this.minuteur);
    this.minuteur = null;
    const evts = this.file.splice(0);
    if (!evts.length || !this.comptes) return 0;
    const lignes = evts.map(e => `- ${e.socle} : ${e.texte}`);
    const un = evts.length === 1 ? evts[0] : null;
    const sujet = un ? `Atelier : ${un.socle}, ${un.type === 'pret' ? 'prêt pour l\'étiquette' : un.type === 'echec' ? 'rodage échoué' : 'incident de rodage'}`
      : `Atelier : ${AlertesAtelier.resume(evts)}`;
    const texte = 'Bonjour,\n\nDu nouveau à l\'atelier :\n\n' + lignes.join('\n') + '\n\n'
      + (this.lien ? `Ouvrir l'atelier : ${this.lien}\n\n` : '')
      + 'Ces e-mails se coupent dans les réglages de la page Atelier (Alertes).\n\n— Terrariums\n';
    let n = 0;
    for (const u of this.comptes.equipeAtelier()) {
      if (u.email && this.courriel && this.comptes.alertesAtelier(u).email) {
        try { await this.courriel.envoyer({ a: u.email, sujet, texte }); n++; }
        catch (e) { this.journal(`atelier : e-mail d'alerte non envoyé (${e.message})`); }
      }
      if (this.notifications && this.comptes.abonnementsPush(u.login).length) {
        await this.notifications.notifier(this.comptes, u.login, { titre: 'Atelier',
          corps: un ? `${un.socle} : ${un.texte}` : `${AlertesAtelier.resume(evts)} — ${evts.map(e => e.socle).join(', ')}`,
          tag: 'atelier', page: 'atelier', socle: un ? un.socle : null, urgent: evts.some(e => e.grave), genre: 'atelier' }).catch(() => 0);
      }
    }
    this.envoyees += evts.length;
    this.journal(`atelier : ${evts.length} alerte(s) envoyée(s) à l'équipe (${n} e-mail(s))`);
    return evts.length;
  }
}

module.exports = { Atelier, AlertesAtelier, defautDe, resumeRapport };
