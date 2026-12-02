'use strict';
/* Historique continu des mesures : un fichier NDJSON par socle et par jour
   (donnees/historique/<id>/<AAAA-MM-JJ>.ndjson, compressé en .ndjson.gz au-delà
   de deux jours), un point par minute et par socle au plus. Pas de base de
   données : des fichiers texte que l'on peut lire, sauvegarder et purger avec
   les outils du système.

   Un point : [epoch, t1, consigne1, t2, consigne2, demande1, demande2,
               chauffe1, chauffe2, alerte1, alerte2, rssi, memoire, marche]
   - températures et consignes en centièmes de degré (format du socle) ;
   - demande : la dernière demande du régulateur, en % ;
   - chauffe : la part de la minute où le tapis était alimenté, en % ;
   - alerte : 0 rien, 1 défaut, 2 trop chaud, 3 dérive ;
   - rssi (dBm), memoire (octets libres), marche (secondes) : la dernière santé.
   Les cinq premières colonnes n'ont pas changé : ce qui les lisait les lit
   encore. Un point rapatrié du socle (HV4) n'a que celles-là. */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const NB_ZONES = 2;
const ID = /^terra[0-9A-Za-z]{6}$/;
const JOUR = /^(\d{4}-\d{2}-\d{2})\.ndjson(\.gz)?$/;
const COLONNES = ['epoch', 't1', 'consigne1', 't2', 'consigne2', 'demande1', 'demande2', 'chauffe1', 'chauffe2',
  'alerte1', 'alerte2', 'rssi', 'memoire', 'marche'];
// Au-delà, deux messages ne se suivent plus : le temps entre eux n'est pas
// compté comme une chauffe (socle tu, serveur redémarré).
const ECART_MAX_MS = 120000;

const vrai = v => v === true || v === 1 || v === '1';
const nombre = v => (v === null || v === undefined || v === '' ? null : (isFinite(Number(v)) ? Number(v) : null));
const centiemes = v => (v === null ? null : Math.round(v * 100));
const jourDe = epoch => new Date(epoch * 1000).toISOString().slice(0, 10);

// L'alerte d'une zone, de la plus grave à la plus douce (comme l'application).
function alerteDe(etat) {
  const d = etat.defaut;
  if (d !== undefined && d !== null && d !== '0' && d !== 0 && d !== false && d !== '') return 1;
  if (vrai(etat.trop_chaud)) return 2;
  if (vrai(etat.derive)) return 3;
  return 0;
}

function lireLignes(fichier) {
  let brut;
  try { brut = fs.readFileSync(fichier); } catch (e) { return []; }
  if (fichier.endsWith('.gz')) {
    try { brut = zlib.gunzipSync(brut); } catch (e) { return []; }
  }
  const points = [];
  for (const l of brut.toString('utf8').split('\n')) {
    if (!l) continue;
    let p;
    try { p = JSON.parse(l); } catch (e) { continue; }       // ligne abîmée (coupure pendant l'écriture) : ignorée
    if (Array.isArray(p) && Number.isFinite(p[0])) points.push(p);
  }
  return points;
}

// Écrit un fichier en entier sans jamais laisser un fichier à moitié écrit.
function ecrireAtomique(fichier, contenu) {
  const tmp = `${fichier}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, contenu);
  fs.renameSync(tmp, fichier);
}

// Un point par minute du calendrier : le dernier reçu dans la minute.
function * parMinute(points) {
  let attente = null;
  for (const p of points) {
    if (attente && Math.floor(p[0] / 60) !== Math.floor(attente[0] / 60)) yield attente;
    attente = p;
  }
  if (attente) yield attente;
}

// Un point par tranche : moyenne des mesures, l'alerte la plus grave (défaut,
// puis trop chaud, puis dérive), la dernière santé connue.
const GRAVITE = [0, 3, 2, 1];          // rang de gravité de 0, 1 (défaut), 2 (trop chaud), 3 (dérive)
function agreger(epoch, lot) {
  const p = [epoch];
  for (let i = 1; i < COLONNES.length; i++) {
    const vals = lot.map(x => x[i]).filter(v => v !== null && v !== undefined && Number.isFinite(v));
    if (!vals.length) { p.push(null); continue; }
    if (i === 9 || i === 10) p.push(vals.reduce((a, b) => (GRAVITE[b] > GRAVITE[a] ? b : a), 0));
    else if (i >= 11) p.push(vals[vals.length - 1]);
    else p.push(Math.round(vals.reduce((a, b) => a + b, 0) / vals.length));
  }
  // Les points d'avant l'enrichissement n'ont que cinq colonnes : la réponse aussi.
  while (p.length > 5 && p[p.length - 1] === null && lot.every(x => x.length < p.length)) p.pop();
  return p;
}

// Le CSV d'un tableur français : point-virgule, virgule décimale, date lisible.
const ALERTES = ['', 'défaut', 'trop chaud', 'dérive'];
const ENTETE_CSV = ['epoch', 'date (heure de Paris)', 'zone 1 (°C)', 'consigne 1 (°C)', 'zone 2 (°C)', 'consigne 2 (°C)',
  'demande 1 (%)', 'demande 2 (%)', 'chauffe 1 (%)', 'chauffe 2 (%)', 'alerte 1', 'alerte 2',
  'signal Wi-Fi (dBm)', 'mémoire libre (octets)', 'en marche depuis (s)'];
let formatParis = null;
function dateParis(epoch) {
  try {
    formatParis = formatParis || new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return formatParis.format(new Date(epoch * 1000)).replace(',', '');
  } catch (e) { return new Date(epoch * 1000).toISOString(); }
}
const degreCsv = v => (v === null || v === undefined ? '' : (v / 100).toFixed(2).replace('.', ','));
const brutCsv = v => (v === null || v === undefined ? '' : String(v));
const alerteCsv = v => (v === null || v === undefined ? '' : ALERTES[v] !== undefined ? ALERTES[v] : String(v));
function ligneCsv(p) {
  return [p[0], dateParis(p[0]), degreCsv(p[1]), degreCsv(p[2]), degreCsv(p[3]), degreCsv(p[4]),
    brutCsv(p[5]), brutCsv(p[6]), brutCsv(p[7]), brutCsv(p[8]),
    alerteCsv(p[9]), alerteCsv(p[10]),
    brutCsv(p[11]), brutCsv(p[12]), brutCsv(p[13])].join(';');
}

class Historique {
  constructor(dossier, options = {}) {
    this.dossier = path.join(dossier, 'historique');
    this.pasMs = options.pasMs || 60000;
    this.retentionJours = options.retentionJours || 400;
    this.maintenant = options.maintenant || (() => Date.now());
    this.courant = {};          // id -> { zones: [ {t, c, d, al, chauffe, chauffeMs, vu} ], sante, debut }
    this.derniere = {};         // id -> instant (ms) du dernier point écrit
  }

  static get COLONNES() { return COLONNES.slice(); }

  courantDe(id) {
    return this.courant[id] || (this.courant[id] = { zones: [], sante: null, debut: this.maintenant() });
  }

  // Un état de zone reçu : agrégé, puis écrit quand le pas est écoulé.
  noterZone(id, zone, etat) {
    if (!ID.test(id) || !(zone >= 0 && zone < NB_ZONES) || !etat || typeof etat !== 'object') return;
    const maintenant = this.maintenant();
    const c = this.courantDe(id);
    const z = c.zones[zone] || (c.zones[zone] = { t: null, c: null, d: null, al: 0, chauffe: false, chauffeMs: 0, vu: 0 });
    // La chauffe se compte en temps : depuis le message précédent, si le tapis était alimenté.
    if (z.chauffe && z.vu && maintenant > z.vu) z.chauffeMs += Math.min(maintenant - z.vu, ECART_MAX_MS);
    const t = nombre(etat.temp);
    const al = alerteDe(etat);
    // Sans mesure, le socle publie 0 avec un défaut : ce n'est pas une température.
    z.t = al === 1 && t === 0 ? null : t;
    z.c = nombre(etat.consigne);
    z.d = nombre(etat.demande);
    z.al = al;
    z.chauffe = vrai(etat.chauffe);
    z.vu = maintenant;
    if (maintenant - (this.derniere[id] || 0) >= this.pasMs) this.ecrire(id, Math.floor(maintenant / 1000));
  }

  // La santé (une par minute) : signal, mémoire et durée de marche du prochain point.
  noterSante(id, sante) {
    if (!ID.test(id) || !sante || typeof sante !== 'object') return;
    const c = this.courantDe(id);
    c.sante = { rssi: nombre(sante.rssi), heap: nombre(sante.heap), up: nombre(sante.uptime) };
  }

  ecrire(id, epoch) {
    const c = this.courant[id];
    if (!c || !c.zones.some(z => z)) return;
    const maintenant = this.maintenant();
    const duree = Math.max(1, Math.min(maintenant - c.debut, 2 * this.pasMs));
    const point = [epoch];
    for (let z = 0; z < NB_ZONES; z++) point.push(c.zones[z] ? centiemes(c.zones[z].t) : null, c.zones[z] ? centiemes(c.zones[z].c) : null);
    for (let z = 0; z < NB_ZONES; z++) point.push(c.zones[z] && c.zones[z].d !== null ? Math.round(c.zones[z].d) : null);
    for (let z = 0; z < NB_ZONES; z++) {
      const x = c.zones[z];
      if (!x) { point.push(null); continue; }
      let ms = x.chauffeMs;
      if (x.chauffe && x.vu && maintenant > x.vu) ms += Math.min(maintenant - x.vu, ECART_MAX_MS);
      point.push(Math.max(0, Math.min(100, Math.round(100 * ms / duree))));
      x.chauffeMs = 0;
      if (x.chauffe) x.vu = maintenant;          // la suite de la chauffe compte pour la minute suivante
    }
    for (let z = 0; z < NB_ZONES; z++) point.push(c.zones[z] ? c.zones[z].al : null);
    const sa = c.sante || {};
    point.push(sa.rssi === undefined ? null : sa.rssi, sa.heap === undefined ? null : sa.heap, sa.up === undefined ? null : sa.up);
    c.debut = maintenant;
    const d = path.join(this.dossier, id);
    fs.mkdirSync(d, { recursive: true });
    fs.appendFileSync(path.join(d, jourDe(epoch) + '.ndjson'), JSON.stringify(point) + '\n');
    this.derniere[id] = epoch * 1000;
  }

  // Les fichiers d'un socle, par jour : { jour, fichiers }, du plus ancien au
  // plus récent. Un jour peut avoir son fichier compressé et un fichier en
  // clair à la fois (compression interrompue, point arrivé en retard) : les
  // deux comptent, le compressé d'abord.
  jours(id) {
    if (!ID.test(id)) return [];
    const d = path.join(this.dossier, id);
    let noms;
    try { noms = fs.readdirSync(d); } catch (e) { return []; }
    const parJour = new Map();
    for (const f of noms) {
      const m = JOUR.exec(f);
      if (!m) continue;
      if (!parJour.has(m[1])) parJour.set(m[1], []);
      parJour.get(m[1]).push(path.join(d, f));
    }
    return [...parJour.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([jour, fichiers]) => ({ jour, fichiers: fichiers.sort((a, b) => (a.endsWith('.gz') === b.endsWith('.gz') ? 0 : a.endsWith('.gz') ? -1 : 1)) }));
  }

  // Les points d'un jour, dans l'ordre, une minute ne comptant qu'une fois.
  pointsDuJour(fichiers) {
    if (fichiers.length === 1) return lireLignes(fichiers[0]);
    const tous = fichiers.flatMap(f => lireLignes(f)).sort((a, b) => a[0] - b[0]);
    const vus = new Set();
    return tous.filter(p => { const m = Math.floor(p[0] / 60); if (vus.has(m)) return false; vus.add(m); return true; });
  }

  // Les fichiers d'un socle, un par entrée (pour la place prise, la purge).
  fichiers(id) {
    return this.jours(id).flatMap(j => j.fichiers.map(fichier => ({ jour: j.jour, fichier })));
  }

  // Les points bruts entre deux instants (secondes), jour par jour.
  * parcourir(id, depuis, jusqua) {
    const premier = jourDe(depuis), dernier = jourDe(jusqua);
    for (const { jour, fichiers } of this.jours(id)) {
      if (jour < premier || jour > dernier) continue;
      for (const p of this.pointsDuJour(fichiers)) if (p[0] >= depuis && p[0] <= jusqua) yield p;
    }
  }

  // Points entre deux instants (secondes), au pas demandé, au plus `maxi`.
  // Au pas d'une minute, un point par minute du calendrier, le dernier qu'elle
  // a reçu (sous la minute : tous les points, pour les essais) ; au-delà, un point par
  // tranche du pas (alignée sur le pas) : moyenne des températures, consignes,
  // demandes et parts de chauffe ; l'alerte la plus grave ; la dernière santé.
  // `info` (facultatif) reçoit { tronque } : jamais de plafond silencieux.
  lire(id, depuis, jusqua, pas = 60, maxi = 5000, info = null) {
    const points = [];
    const sortie = p => {
      if (points.length >= maxi) { if (info) info.tronque = true; return false; }
      points.push(p);
      return true;
    };
    if (!(pas > 60)) {
      const source = pas >= 60 ? parMinute(this.parcourir(id, depuis, jusqua)) : this.parcourir(id, depuis, jusqua);
      for (const p of source) if (!sortie(p)) break;
      return points;
    }
    let tranche = null, lot = [];
    const fermer = () => { if (lot.length && !sortie(agreger(tranche, lot))) return false; lot = []; return true; };
    for (const p of this.parcourir(id, depuis, jusqua)) {
      const t = Math.floor(p[0] / pas) * pas;
      if (t !== tranche) { if (!fermer()) return points; tranche = t; }
      lot.push(p);
    }
    fermer();
    return points;
  }

  // Dernier point connu d'un socle (pour l'état de la flotte).
  dernierPoint(id) {
    const j = this.jours(id);
    for (let i = j.length - 1; i >= 0; i--) {
      const pts = this.pointsDuJour(j[i].fichiers);
      if (pts.length) return pts[pts.length - 1];
    }
    return null;
  }

  // Les trous de plus de `seuilS` secondes entre deux points, sur une période :
  // [[de, a], …] en secondes. Un trou au début (avant le premier point) compte.
  trous(id, depuis, jusqua, seuilS = 300) {
    const t = [];
    let prec = depuis;
    for (const p of this.parcourir(id, depuis, jusqua)) {
      if (p[0] - prec > seuilS) t.push([prec, p[0]]);
      prec = p[0];
    }
    if (jusqua - prec > seuilS) t.push([prec, jusqua]);
    return t;
  }

  // Points venus d'ailleurs (rapatriés du socle) : rangés à leur minute, sans
  // jamais remplacer un point que le serveur avait déjà. Renvoie le nombre ajouté.
  fusionner(id, points) {
    if (!ID.test(id) || !Array.isArray(points)) return 0;
    const parJour = new Map();
    for (const p of points) {
      if (!Array.isArray(p) || !Number.isFinite(p[0]) || p[0] < 1500000000) continue;     // point sans horloge
      const j = jourDe(p[0]);
      if (!parJour.has(j)) parJour.set(j, []);
      parJour.get(j).push(p.slice(0, COLONNES.length));
    }
    if (!parJour.size) return 0;
    const d = path.join(this.dossier, id);
    fs.mkdirSync(d, { recursive: true });
    const existants = new Map(this.jours(id).map(j => [j.jour, j.fichiers]));
    let ajoutes = 0;
    for (const [jour, nouveaux] of parJour) {
      const fichiers = existants.get(jour) || [];
      const avant = fichiers.length ? this.pointsDuJour(fichiers) : [];
      const minutes = new Set(avant.map(p => Math.floor(p[0] / 60)));
      const tous = avant.slice();
      for (const p of nouveaux) {
        const m = Math.floor(p[0] / 60);
        if (minutes.has(m)) continue;
        minutes.add(m);
        tous.push(p);
        ajoutes++;
      }
      if (tous.length === avant.length) continue;
      tous.sort((a, b) => a[0] - b[0]);
      const texte = tous.map(p => JSON.stringify(p)).join('\n') + '\n';
      // Le jour réécrit en un seul fichier, compressé s'il l'était.
      const gz = fichiers.some(f => f.endsWith('.gz'));
      const cible = path.join(d, jour + (gz ? '.ndjson.gz' : '.ndjson'));
      ecrireAtomique(cible, gz ? zlib.gzipSync(texte) : texte);
      for (const f of fichiers) if (f !== cible) { try { fs.unlinkSync(f); } catch (e) { /* déjà parti */ } }
    }
    return ajoutes;
  }

  // Les jours d'avant-hier et plus anciens, compressés (un dixième de la place).
  compresser(maintenant = this.maintenant()) {
    const limite = new Date(maintenant - 2 * 86400000).toISOString().slice(0, 10);
    let n = 0;
    for (const id of this.socles()) {
      for (const { jour, fichiers } of this.jours(id)) {
        if (jour >= limite || fichiers.every(f => f.endsWith('.gz'))) continue;
        try {
          const cible = path.join(this.dossier, id, jour + '.ndjson.gz');
          const texte = fichiers.length === 1 ? fs.readFileSync(fichiers[0])
            : Buffer.from(this.pointsDuJour(fichiers).map(p => JSON.stringify(p)).join('\n') + '\n');
          ecrireAtomique(cible, zlib.gzipSync(texte));
          for (const f of fichiers) if (f !== cible) fs.unlinkSync(f);
          n++;
        } catch (e) { /* réessayé au prochain tour */ }
      }
    }
    return n;
  }

  socles() {
    if (!fs.existsSync(this.dossier)) return [];
    return fs.readdirSync(this.dossier).filter(f => ID.test(f));
  }

  // Place prise sur le disque, en octets (tous les socles, ou un seul).
  octets(id = null) {
    let n = 0;
    for (const s of id ? [id] : this.socles()) {
      for (const { fichier } of this.fichiers(s)) { try { n += fs.statSync(fichier).size; } catch (e) { /* disparu */ } }
    }
    return n;
  }

  // Tout l'historique d'un socle (compte effacé, plus aucun propriétaire).
  supprimer(id) {
    if (!ID.test(String(id || ''))) return false;
    delete this.courant[id];
    delete this.derniere[id];
    const d = path.join(this.dossier, id);
    if (!fs.existsSync(d)) return false;
    fs.rmSync(d, { recursive: true, force: true });
    return true;
  }

  // Supprime les fichiers plus vieux que la rétention. Renvoie le nombre effacé.
  purger(maintenant = this.maintenant()) {
    let n = 0;
    const limite = new Date(maintenant - this.retentionJours * 86400000).toISOString().slice(0, 10);
    for (const id of this.socles()) {
      const d = path.join(this.dossier, id);
      for (const f of fs.readdirSync(d)) {
        const m = JOUR.exec(f);
        if (m && m[1] < limite) { fs.unlinkSync(path.join(d, f)); n++; }
      }
    }
    return n;
  }
}

module.exports = { Historique, COLONNES, alerteDe, agreger, parMinute, ENTETE_CSV, ligneCsv };
