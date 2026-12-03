'use strict';
/* Suivi complet d'un socle (prototype, bêta-test).

   Pour juger un socle au bout d'un mois, il faut pouvoir tout rejouer. Pour un
   socle « suivi », ce module garde TOUT ce qui passe entre lui et le serveur,
   une ligne JSON par événement, dans un fichier par jour (UTC) :

     donnees/suivi/<id>/<AAAA-MM-JJ>.ndjson          (puis .ndjson.gz, compressé)
     donnees/suivi/<id>/<AAAA-MM-JJ>.minutes.ndjson  moyennes à la minute (courbes longues)
     donnees/suivi/<id>/<AAAA-MM-JJ>.resume.json     statistiques du jour
     donnees/suivi/config.json                       quels socles sont suivis

   Une entrée : { "t": <ms>, "type": …, … }
     type "socle"     ce que le socle a publié : "sujet" (statut, sante,
                      zone1/etat, suivi, journal, alerte, reponse, maj…) et "v",
                      la charge (JSON relu quand c'en est, texte sinon) ;
     type "commande"  ce qui lui a été commandé : "de" (compte, ou « serveur »),
                      "signee", et "v", la commande sans sa signature ;
     type "serveur"   ce que le serveur a constaté : "evenement" (connexion,
                      deconnexion, notification, suivi.debut…) et ses détails.

   Rien de secret n'entre dans ces fichiers : signatures, codes, clés et mots
   de passe sont masqués à l'écriture, et une adresse d'alerte est réduite à
   son hôte (voir masquer()).

   Un socle entre en suivi quand l'équipe le demande (console, API), ou de
   lui-même quand il publie sur <base>/suivi : son propriétaire, ou l'atelier,
   y a mis le firmware en suivi rapproché (action « suivi », 3.6).

   À partir de ces entrées, le module tient des statistiques par jour (tenue de
   la consigne, temps de chauffe, présence, redémarrages, mémoire, signal,
   alertes…), sert le direct (flux d'événements), l'export JSON d'une période,
   des séries allégées pour les courbes, et le bilan : une liste de contrôles
   chiffrés, avec leur seuil et leur verdict. */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { pipeline } = require('stream/promises');

const ID = /^terra[0-9A-Za-z]{6}$/;
const FICHIER_JOUR = /^(\d{4}-\d{2}-\d{2})\.ndjson(\.gz)?$/;
const FORMAT = 'terrarium-suivi/1';
const NB_ZONES = 2;
const JOUR_MS = 86400000;
const TROU_MAX_MS = 180000;        // au-delà, le temps entre deux mesures n'est pas compté (socle absent)
const TRANSITION_MAX_MS = 90 * 60000;
const CHAUFFE_RECENTE_MS = 15 * 60000;  // au-delà, une zone au-dessus de sa consigne ne le doit plus à son tapis
const A_FOND_MS = 5 * 60000;       // tapis à fond depuis cinq minutes et toujours sous la consigne : la puissance manque
const CONSIGNE_POSEE_MS = 5 * 60000;   // une consigne qui n'a plus bougé depuis cinq minutes est arrivée au bout de sa rampe
const MASQUE = '«masqué»';
const PUISSANCE_TAPIS_W = 20;      // un tapis : 12 V, 20 W
const COLONNES = ['t', 'temp1', 'consigne1', 'chauffe1', 'demande1', 'temp2', 'consigne2', 'chauffe2', 'demande2', 'rssi', 'heap'];

// Les clés dont la valeur ne doit pas être gardée : tout ce qui se nomme comme
// un secret. « alerteJetonDefini » et ses semblables disent seulement qu'un
// secret existe : gardés.
function cleSecrete(k) {
  if (/defini$/i.test(k)) return false;
  return /pass|motdepasse|mdp|jeton|secret|token/i.test(k) || /^(sig|cle|cles|code|authorization)$/i.test(k);
}
// Une adresse réglée par le propriétaire (alertes, battement) porte un sujet
// privé, qui vaut mot de passe : réduite à son origine. « url » seul est
// l'adresse d'un firmware, publique.
const CLE_ADRESSE = /^(url.+|.+url)$/i;
const CLE_POSITION = /^(latitude|longitude|lat|lon)$/i;

// Copie d'une valeur sans ce qui ne doit pas être gardé : secrets masqués,
// adresses privées réduites à leur origine, position arrondie au dixième de
// degré (une dizaine de kilomètres : assez pour les heures du soleil, pas une
// adresse), réseaux Wi-Fi du voisinage réduits à leur nombre.
function masquer(v, profondeur = 0) {
  if (v === null || typeof v !== 'object') return v;
  if (profondeur > 8) return MASQUE;
  if (Array.isArray(v)) return v.map(x => masquer(x, profondeur + 1));
  const sortie = {};
  for (const [k, x] of Object.entries(v)) {
    if (cleSecrete(k)) sortie[k] = x === '' || x === null || x === undefined || x === false ? x : MASQUE;
    else if (CLE_ADRESSE.test(k) && typeof x === 'string' && x) {
      try { sortie[k] = new URL(x).origin + '/…'; } catch (e) { sortie[k] = MASQUE; }
    } else if (CLE_POSITION.test(k) && typeof x === 'number') sortie[k] = Math.round(x * 10) / 10;
    else if (k === 'reseaux' && Array.isArray(x)) sortie[k] = { nombre: x.length };
    else sortie[k] = masquer(x, profondeur + 1);
  }
  return sortie;
}

// Charge d'un message : le JSON relu, sinon le texte (borné).
function lireCharge(texte) {
  const t = String(texte);
  if (t && (t[0] === '{' || t[0] === '[')) { try { return masquer(JSON.parse(t)); } catch (e) { /* du texte, alors */ } }
  return t.length > 4000 ? t.slice(0, 4000) + '…' : t;
}

// Une commande telle qu'on peut la garder : son contenu, sans sa signature.
function lireCommande(texte) {
  let d;
  try { d = JSON.parse(String(texte)); } catch (e) { return { signee: false, v: { illisible: true } }; }
  if (d && typeof d === 'object' && typeof d.c === 'string') {
    try { return { signee: true, v: masquer(JSON.parse(d.c)) }; } catch (e) { return { signee: true, v: { illisible: true } }; }
  }
  return { signee: false, v: masquer(d) };
}

const jourDe = t => new Date(t).toISOString().slice(0, 10);
const debutDuJour = jour => Date.parse(jour + 'T00:00:00.000Z');
const vrai = v => v === true || v === 1 || v === '1';
const nombre = v => (typeof v === 'number' && isFinite(v) ? v : (typeof v === 'string' && v !== '' && isFinite(+v) ? +v : null));
const arrondi = (v, n = 2) => (v === null || v === undefined || !isFinite(v) ? null : +v.toFixed(n));

// Une borne de temps donnée à l'API : millisecondes, secondes, date ISO, ou
// relatif au présent (« -30m », « -24h », « -7j »).
function lireInstant(texte, defaut, maintenant = Date.now()) {
  if (texte === null || texte === undefined || texte === '') return defaut;
  const s = String(texte).trim();
  const rel = /^-(\d{1,6})(s|m|h|j|d)$/.exec(s);
  if (rel) return maintenant - (+rel[1]) * { s: 1000, m: 60000, h: 3600000, j: JOUR_MS, d: JOUR_MS }[rel[2]];
  if (/^\d{1,16}$/.test(s)) { const n = +s; return n < 1e11 ? n * 1000 : n; }
  const d = Date.parse(s);
  return isFinite(d) ? d : defaut;
}

// --- statistiques ------------------------------------------------------------------
const statVide = () => ({ n: 0, min: null, max: null, somme: 0 });
function statAjouter(s, v) {
  if (v === null || v === undefined || !isFinite(v)) return;
  s.n++; s.somme += v;
  if (s.min === null || v < s.min) s.min = v;
  if (s.max === null || v > s.max) s.max = v;
}
function statFusionner(a, b) {
  if (!b || !b.n) return a;
  a.n += b.n; a.somme += b.somme;
  if (a.min === null || (b.min !== null && b.min < a.min)) a.min = b.min;
  if (a.max === null || (b.max !== null && b.max > a.max)) a.max = b.max;
  return a;
}
const statMoyenne = s => (s && s.n ? s.somme / s.n : null);

// Moyennes d'un pas de temps, pour les courbes : par zone la température, la
// consigne, la part du temps en chauffe et la demande (en %), puis le signal
// et la mémoire. Une ligne : les COLONNES, dans l'ordre.
class Agregat {
  constructor() { this.vider(); }
  vider() {
    this.z = Array.from({ length: NB_ZONES }, () => ({ n: 0, temp: 0, nc: 0, consigne: 0, nh: 0, chauffe: 0, nd: 0, demande: 0 }));
    this.nr = 0; this.rssi = 0; this.nm = 0; this.heap = 0; this.vide = true;
  }
  zone(z, temp, consigne, chauffe, demande) {
    const x = this.z[z];
    if (temp !== null) { x.n++; x.temp += temp; }
    if (consigne !== null) { x.nc++; x.consigne += consigne; }
    if (chauffe !== null) { x.nh++; x.chauffe += chauffe; }
    if (demande !== null) { x.nd++; x.demande += demande; }
    this.vide = false;
  }
  systeme(rssi, heap) {
    if (rssi !== null) { this.nr++; this.rssi += rssi; this.vide = false; }
    if (heap !== null) { this.nm++; this.heap += heap; this.vide = false; }
  }
  // Une ligne déjà moyennée (une minute) versée dans un pas plus large.
  ligneDeja(l) {
    for (let z = 0; z < NB_ZONES; z++) this.zone(z, nombre(l[1 + 4 * z]), nombre(l[2 + 4 * z]), nombre(l[3 + 4 * z]), nombre(l[4 + 4 * z]));
    this.systeme(nombre(l[1 + 4 * NB_ZONES]), nombre(l[2 + 4 * NB_ZONES]));
  }
  ligne(tS) {
    const l = [tS];
    for (const x of this.z) {
      l.push(x.n ? arrondi(x.temp / x.n) : null, x.nc ? arrondi(x.consigne / x.nc) : null,
        x.nh ? Math.round(x.chauffe / x.nh) : null, x.nd ? Math.round(x.demande / x.nd) : null);
    }
    l.push(this.nr ? Math.round(this.rssi / this.nr) : null, this.nm ? Math.round(this.heap / this.nm) : null);
    return l;
  }
}

const zoneVide = () => ({
  mesures: 0, temp: statVide(), consigne: statVide(),
  dureeMs: 0,            // temps observé (trous de plus de 3 min exclus)
  chauffeMs: 0,          // dont tapis alimenté
  demandeMs: 0,          // somme de demande (0..1) × durée : demande moyenne = demandeMs / dureeMs
  stableMs: 0,           // hors défaut et hors transition de consigne
  bande05Ms: 0, bande1Ms: 0,   // dont à ±0,5 °C et à ±1 °C de la consigne
  ecartAbsMs: 0,         // somme de |écart| × durée, sur le temps stable
  depassementMax: null,  // plus grand écart au-dessus de la consigne, temps stable
  manqueMax: null,       // plus grand écart au-dessous
  transitionMs: 0, defautMs: 0, deriveMs: 0, tropChaudMs: 0,
  ambianteMs: 0, ambianteMax: null,   // au-dessus de la consigne sans chauffer (pièce chaude, soleil) : durée, plus grand écart
  puissanceMs: 0, puissanceMax: null, // sous la consigne, tapis à fond (pièce froide, bac trop grand) : durée, plus grand manque
  consignes: [],         // déplacements de la consigne : { t, de, a, sens, fin, atteinte } (fin : la zone y est arrivée)
  defauts: []            // { t, libelle, fin }
});

const resumeVide = jour => ({
  format: FORMAT, jour, debut: null, fin: null,
  messages: {}, octets: 0,
  enLigneMs: 0, horsLigneMs: 0, deconnexions: 0,
  redemarrages: [],      // { t, raison, version, marcheS } (durée de marche avant le redémarrage)
  zones: Array.from({ length: NB_ZONES }, zoneVide),
  rssi: statVide(), heap: statVide(), heapMin: null, blocMaxMin: null, boucleMaxMs: null,
  horloge: statVide(),   // heure du socle moins heure du serveur, en secondes
  courant: statVide(), tension: statVide(),   // capteur de courant facultatif (A, V)
  compteurs: { wifiReco: 0, mqttReco: 0, wifiCoupeS: 0, mqttCoupeS: 0, lecturesInvalides: Array(NB_ZONES).fill(0), journalPerdu: 0 },
  plantages: [],         // { t, texte }
  alertes: [],           // { t, genre, zone, texte }
  commandes: { total: 0, parAction: {}, refusees: 0 },
  maj: [],               // { t, etape, version, detail }
  journal: { lignes: 0, trous: 0 },
  notifications: 0,
  ecartees: 0            // entrées non gardées : plafond d'octets du jour atteint
});

// Raisons de redémarrage du firmware (raisonRedemarrage()) : celles qui
// trahissent un problème, à distinguer d'une coupure de courant ou d'une commande.
const RAISON_ANORMALE = /PANIQUE|WATCHDOG|CHUTE D'ALIMENTATION|cause inconnue/i;
const RAISON_COURANT = /mise sous tension/i;

class Suivi {
  constructor(dossier, { retentionJours = 400, maintenant = () => Date.now(), journal = () => {}, auto = true, compresser = true,
    max = 25, maxOctetsJour = 64 * 1024 * 1024, maxFlux = 8, minLibreOctets = 300 * 1024 * 1024, battementMs = 20000 } = {}) {
    this.dossier = path.join(dossier, 'suivi');
    this.max = max;                         // socles suivis à la fois : le disque d'une petite machine n'est pas sans fond
    this.maxOctetsJour = maxOctetsJour;     // par socle et par jour ; au-delà, les entrées sont comptées mais plus gardées
    this.maxFlux = maxFlux;                 // directs ouverts à la fois
    this.battementMs = battementMs;         // un direct muet garde sa connexion (proxys qui coupent les flux silencieux)
    this.minLibreOctets = minLibreOctets;   // place à laisser sur le disque : en dessous, plus rien n'est gardé
    this.disquePlein = false;
    this.fluxOuverts = 0;
    this.refuses = new Set();               // socles refusés faute de place : une ligne au journal, pas mille
    this.retentionJours = retentionJours;
    this.maintenant = maintenant;
    this.journal = journal;
    this.auto = auto;                 // un socle qui publie sur <base>/suivi entre en suivi de lui-même
    this.compresser = compresser;
    this.vivants = new Map();         // id -> état en mémoire (dernières valeurs, résumé du jour, mesures précédentes)
    this.abonnes = new Map();         // id -> Set(fonction(entrée))
    this.compressionEnCours = false;
    fs.mkdirSync(this.dossier, { recursive: true });
    this.config = this.lireConfig();
  }

  // --- quels socles ----------------------------------------------------------------
  lireConfig() {
    try {
      const c = JSON.parse(fs.readFileSync(path.join(this.dossier, 'config.json'), 'utf8'));
      if (c && typeof c.socles === 'object' && c.socles) return { socles: c.socles, arretes: c.arretes && typeof c.arretes === 'object' ? c.arretes : {} };
    } catch (e) { /* premier démarrage */ }
    return { socles: {}, arretes: {} };
  }
  ecrireConfig() {
    const f = path.join(this.dossier, 'config.json');
    fs.writeFileSync(f + '.tmp', JSON.stringify(this.config, null, 1), { mode: 0o600 });
    fs.renameSync(f + '.tmp', f);
  }
  estSuivi(id) { return Object.prototype.hasOwnProperty.call(this.config.socles, id); }

  commencer(id, { par = null, source = 'console', note = '' } = {}) {
    if (!ID.test(id)) throw new Error('identifiant de socle invalide');
    if (this.estSuivi(id)) return this.config.socles[id];
    if (Object.keys(this.config.socles).length >= this.max) {
      const e = new Error(`${this.max} socles sont déjà suivis : en arrêter un d'abord`);
      e.plafond = true;
      throw e;
    }
    this.config.socles[id] = { depuis: new Date(this.maintenant()).toISOString(), source, par, note: String(note || '').slice(0, 200) };
    delete this.config.arretes[id];
    this.ecrireConfig();
    this.noter(id, { type: 'serveur', evenement: 'suivi.debut', source, par });
    this.journal(`suivi : ${id} entre en suivi complet (${source}${par ? `, ${par}` : ''})`);
    return this.config.socles[id];
  }

  // Fin du suivi : plus rien n'est enregistré, ce qui l'a été reste. L'arrêt est
  // une décision de l'équipe : un socle resté en suivi rapproché ne rentre pas
  // de lui-même, il faut le reprendre.
  arreter(id, { par = null } = {}) {
    if (!this.estSuivi(id)) return false;
    this.noter(id, { type: 'serveur', evenement: 'suivi.fin', par });
    if (this.vivants.has(id)) this.ecrireMinute(this.vivants.get(id));
    this.persister(id);
    delete this.config.socles[id];
    this.config.arretes[id] = new Date(this.maintenant()).toISOString();
    this.ecrireConfig();
    this.vivants.delete(id);
    this.journal(`suivi : ${id} n'est plus suivi${par ? ` (${par})` : ''}`);
    return true;
  }

  // Efface ce qui a été enregistré (le suivi s'arrête aussi).
  supprimer(id) {
    if (!ID.test(id)) return false;
    if (this.estSuivi(id) || this.config.arretes[id]) { delete this.config.socles[id]; delete this.config.arretes[id]; this.ecrireConfig(); }
    this.vivants.delete(id);
    fs.rmSync(path.join(this.dossier, id), { recursive: true, force: true });
    return true;
  }

  // --- ce qui entre ---------------------------------------------------------------
  // Un message passé par le broker sous <prefixe>/<id>/<reste>.
  surTrafic(id, reste, charge, meta = {}) {
    if (!ID.test(id)) return;
    if (!this.estSuivi(id)) {
      // Seul le socle publie sous ce sujet (une application n'écrit que « cmd »).
      if (!(this.auto && reste === 'suivi' && meta.role !== 'utilisateur') || this.config.arretes[id]) return;
      try { this.commencer(id, { source: 'socle' }); } catch (e) {
        if (!this.refuses.has(id)) { this.refuses.add(id); this.journal(`suivi : ${id} se met en suivi rapproché, mais ${e.message}`); }
        return;
      }
    }
    const octets = charge ? charge.length : 0;
    if (reste === 'cmd') {
      const c = lireCommande(charge);
      this.noter(id, { type: 'commande', de: meta.login || (meta.role === 'admin' ? 'admin' : 'serveur'), signee: c.signee, v: c.v, octets });
      return;
    }
    if (/\/set$/.test(reste)) {       // sujets simples (Home Assistant) : une commande aussi
      this.noter(id, { type: 'commande', de: meta.login || 'serveur', signee: false, v: { sujet: reste, valeur: lireCharge(charge) }, octets });
      return;
    }
    this.noter(id, { type: 'socle', sujet: reste, v: lireCharge(charge), octets, ...(meta.retenu ? { retenu: true } : {}) });
  }

  // Ce que le serveur constate : connexion du socle au broker, notification envoyée…
  surServeur(id, evenement, details = {}) {
    if (!this.estSuivi(id)) return;
    this.noter(id, { type: 'serveur', evenement, ...masquer(details) });
  }

  noter(id, entree) {
    const t = this.maintenant();
    const e = { t, ...entree };
    const s = this.vivant(id, t);
    try {
      this.integrer(s, e);
    } catch (err) { this.journal(`suivi : ${id}, statistiques : ${err.message}`); }
    const { octets, ...aEcrire } = e;     // le poids sert aux statistiques, pas au fichier
    void octets;
    const d = path.join(this.dossier, id);
    const ligne = JSON.stringify(aEcrire) + '\n', poids = Buffer.byteLength(ligne);
    if (this.disquePlein || s.octetsJour + poids > this.maxOctetsJour) {
      // Un socle qui inonde le broker, un disque presque plein : compté, plus gardé.
      // Les comptes et l'historique des clients passent avant le suivi d'un prototype.
      if (!s.resume.ecartees) {
        this.journal(this.disquePlein ? `suivi : disque presque plein, ${id} n'est plus gardé tant que la place manque`
          : `suivi : ${id} dépasse ${Math.round(this.maxOctetsJour / 1048576)} Mo aujourd'hui, la suite n'est plus gardée`);
      }
      s.resume.ecartees = (s.resume.ecartees || 0) + 1;
    } else {
      try {
        if (!s.dossierCree) { fs.mkdirSync(d, { recursive: true }); s.dossierCree = true; }
        fs.appendFileSync(path.join(d, jourDe(t) + '.ndjson'), ligne);
        s.octetsJour += poids;
      } catch (err) { this.journal(`suivi : ${id}, écriture impossible : ${err.message}`); }
    }
    const abonnes = this.abonnes.get(id);
    if (abonnes) for (const f of abonnes) { try { f(aEcrire); } catch (err) { /* un abonné parti */ } }
    return aEcrire;
  }

  abonner(id, f) {
    if (!this.abonnes.has(id)) this.abonnes.set(id, new Set());
    this.abonnes.get(id).add(f);
    return () => { const a = this.abonnes.get(id); if (a) { a.delete(f); if (!a.size) this.abonnes.delete(id); } };
  }

  // --- état en mémoire ------------------------------------------------------------
  vivant(id, t) {
    let s = this.vivants.get(id);
    if (!s) {
      const jour = jourDe(t);
      const resume = this.lireResume(id, jour) || resumeVide(jour);
      // Le serveur a redémarré dans la journée : on reprend les compteurs du
      // socle où on les avait laissés, pour ne compter que ce qui s'est ajouté.
      const reprise = resume.reprise && typeof resume.reprise === 'object' ? resume.reprise : null;
      s = {
        id, jour, resume,
        presence: null, presenceDepuis: t,
        zones: Array.from({ length: NB_ZONES }, () => ({ prec: null, consigneRef: null, saut: null, transitionDepuis: 0, transitionSens: 0, defaut: null, aFondDepuis: 0 })),
        sante: null, texteSante: null, etats: [], suivi: null, statut: null, vu: 0,
        uptime: reprise && typeof reprise.uptime === 'number' ? reprise.uptime : null,
        // undefined : compteurs jamais vus (la première santé sert de référence) ;
        // null : le socle vient de redémarrer (ses compteurs repartent de zéro).
        cpt: reprise && reprise.cpt ? reprise.cpt : undefined,
        numeroJournal: reprise && typeof reprise.numeroJournal === 'number' ? reprise.numeroJournal : null,
        minute: { cle: null, agregat: new Agregat() }, majDirect: null, majSante: null,
        octetsJour: this.octetsDuJour(id, jour), modifie: false, dossierCree: false
      };
      this.vivants.set(id, s);
    }
    return s;
  }

  octetsDuJour(id, jour) {
    try { return fs.statSync(path.join(this.dossier, id, jour + '.ndjson')).size; } catch (e) { return 0; }
  }

  // --- moyennes à la minute (courbes sur des jours ou des semaines) -------------------
  minuteDe(s, t) {
    const cle = Math.floor(t / 60000) * 60000;
    if (s.minute.cle !== null && cle !== s.minute.cle) this.ecrireMinute(s);
    s.minute.cle = cle;
    return s.minute.agregat;
  }
  ecrireMinute(s) {
    const m = s.minute;
    if (m.cle !== null && !m.agregat.vide) {
      try {
        fs.mkdirSync(path.join(this.dossier, s.id), { recursive: true });
        fs.appendFileSync(path.join(this.dossier, s.id, jourDe(m.cle) + '.minutes.ndjson'), JSON.stringify(m.agregat.ligne(Math.round(m.cle / 1000))) + '\n');
      } catch (e) { this.journal(`suivi : ${s.id}, moyennes à la minute : ${e.message}`); }
    }
    m.agregat.vider();
    m.cle = null;
  }

  lireResume(id, jour) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(this.dossier, id, jour + '.resume.json'), 'utf8'));
      return r && r.format === FORMAT && r.jour === jour ? r : null;
    } catch (e) { return null; }
  }

  persister(id) {
    const s = this.vivants.get(id);
    if (!s || !s.modifie) return;
    const f = path.join(this.dossier, id, s.jour + '.resume.json');
    try {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f + '.tmp', JSON.stringify(s.resume));
      fs.renameSync(f + '.tmp', f);
      s.modifie = false;
    } catch (e) { this.journal(`suivi : ${id}, résumé du jour : ${e.message}`); }
  }

  // Le temps de présence court jusqu'à `t` ; un changement de jour clôt le
  // résumé de la veille à minuit et en ouvre un neuf.
  avancer(s, t) {
    while (jourDe(t) !== s.jour) {
      const minuit = debutDuJour(s.jour) + JOUR_MS;
      this.compterPresence(s, minuit);
      s.modifie = true;
      this.persister(s.id);
      s.jour = jourDe(minuit);
      s.resume = this.lireResume(s.id, s.jour) || resumeVide(s.jour);
      s.octetsJour = this.octetsDuJour(s.id, s.jour);
    }
    this.compterPresence(s, t);
  }
  compterPresence(s, t) {
    const dt = t - s.presenceDepuis;
    if (dt > 0 && s.presence) {
      if (s.presence === 'en ligne') s.resume.enLigneMs += dt; else s.resume.horsLigneMs += dt;
      s.modifie = true;
    }
    if (dt > 0) s.presenceDepuis = t;
  }
  presence(s, etat, t) {
    this.avancer(s, t);
    if (s.presence === 'en ligne' && etat === 'hors ligne') s.resume.deconnexions++;
    s.presence = etat;
  }

  integrer(s, e) {
    this.avancer(s, e.t);
    const r = s.resume;
    s.modifie = true;
    if (r.debut === null) r.debut = e.t;
    r.fin = e.t;
    const cle = e.type === 'socle' ? e.sujet : e.type === 'commande' ? 'cmd' : `serveur:${e.evenement}`;
    r.messages[cle] = (r.messages[cle] || 0) + 1;
    r.octets += e.octets || 0;

    if (e.type === 'commande') {
      r.commandes.total++;
      const action = e.v && typeof e.v.action === 'string' ? e.v.action.slice(0, 30) : (e.v && e.v.sujet ? 'set' : '?');
      r.commandes.parAction[action] = (r.commandes.parAction[action] || 0) + 1;
      return;
    }
    if (e.type === 'serveur') {
      if (e.evenement === 'connexion') this.presence(s, 'en ligne', e.t);
      else if (e.evenement === 'deconnexion') this.presence(s, 'hors ligne', e.t);
      else if (e.evenement === 'notification' && e.envois > 0) r.notifications++;
      return;
    }

    // --- ce que le socle a publié ---
    s.vu = e.t;
    const v = e.v;
    try { this.integrerSocle(s, r, e, v); } finally {
      r.reprise = { uptime: s.uptime, cpt: s.cpt || null, numeroJournal: s.numeroJournal };
    }
  }

  integrerSocle(s, r, e, v) {
    if (e.sujet === 'statut') {
      s.statut = typeof v === 'string' ? v : null;
      if (v === 'en ligne' || v === 'hors ligne') this.presence(s, v, e.t);
      return;
    }
    if (s.presence !== 'en ligne') this.presence(s, 'en ligne', e.t);     // il parle : il est là
    if (e.sujet === 'sante' && v && typeof v === 'object') return this.integrerSante(s, r, v, e.t);
    const mz = /^zone(\d+)\/etat$/.exec(e.sujet);
    if (mz && v && typeof v === 'object') {
      const z = +mz[1] - 1;
      if (z >= 0 && z < NB_ZONES) {
        s.etats[z] = v;
        const enDefaut = vrai(v.defaut);
        // Sans mesure, l'état de zone porte 0,00 °C : ce n'est pas une température.
        const temp = enDefaut && nombre(v.temp) === 0 ? null : nombre(v.temp);
        this.mesure(s, r, z, e.t, { temp, consigne: nombre(v.consigne), chauffe: vrai(v.chauffe), demande: nombre(v.demande),
          defaut: enDefaut ? String(v.defaut_libelle || 'défaut') : null, derive: vrai(v.derive), tropChaud: vrai(v.trop_chaud) });
      }
      return;
    }
    if (e.sujet === 'suivi' && v && typeof v === 'object') {
      s.suivi = v;
      if (typeof v.up === 'number') this.marche(s, r, v.up, e.t, null);
      statAjouter(r.rssi, v.rssi < 0 ? nombre(v.rssi) : null);
      statAjouter(r.heap, nombre(v.heap));
      this.minuteDe(s, e.t).systeme(v.rssi < 0 ? nombre(v.rssi) : null, nombre(v.heap));
      if (nombre(v.blocMax) !== null && (r.blocMaxMin === null || v.blocMax < r.blocMaxMin)) r.blocMaxMin = v.blocMax;
      if (nombre(v.boucleMs) !== null && (r.boucleMaxMs === null || v.boucleMs > r.boucleMaxMs)) r.boucleMaxMs = v.boucleMs;
      if (!r.courant) { r.courant = statVide(); r.tension = statVide(); }
      statAjouter(r.courant, nombre(v.courantA));
      statAjouter(r.tension, nombre(v.tensionV));
      (Array.isArray(v.zones) ? v.zones : []).slice(0, NB_ZONES).forEach((z, i) => {
        if (!z || typeof z !== 'object') return;
        const avant = s.zones[i].prec;
        this.mesure(s, r, i, e.t, { temp: nombre(z.temp), consigne: nombre(z.consigne), chauffe: vrai(z.chauffe), demande: nombre(z.demande),
          defaut: z.defaut ? String(z.defaut) : null,
          // Le relevé ne porte pas ces deux drapeaux : ceux du dernier état valent encore.
          derive: avant ? avant.derive : false, tropChaud: avant ? avant.tropChaud : false });
      });
      return;
    }
    if (e.sujet === 'journal') {
      r.journal.lignes++;
      const n = v && typeof v === 'object' ? nombre(v.n) : null;
      if (n !== null) {
        if (s.numeroJournal !== null && n > s.numeroJournal + 1) r.journal.trous += n - s.numeroJournal - 1;
        s.numeroJournal = n;
      }
      return;
    }
    if (e.sujet === 'alerte') {
      if (r.alertes.length < 500) {
        r.alertes.push(v && typeof v === 'object'
          ? { t: e.t, genre: String(v.type || '').slice(0, 40), zone: nombre(v.zone), texte: String(v.texte || '').slice(0, 300) }
          : { t: e.t, genre: '', zone: null, texte: String(v).slice(0, 300) });
      }
      return;
    }
    if (e.sujet === 'reponse' && v && typeof v === 'object' && v.ok === false) { r.commandes.refusees++; return; }
    if (e.sujet === 'maj' && v && typeof v === 'object') {
      // L'avancement d'une mise à jour, en direct : une entrée par étape (pas par pour-cent).
      const etape = String(v.etat || v.etape || '').slice(0, 30);
      if (etape && etape !== s.majDirect && r.maj.length < 200) {
        r.maj.push({ t: e.t, source: 'direct', etape, version: v.version || null, detail: v.detail ? String(v.detail).slice(0, 120) : null });
      }
      s.majDirect = etape;
    }
  }

  // Durée de marche annoncée par le socle : si elle recule, il a redémarré.
  // La santé et le relevé annoncent le même redémarrage : le premier arrivé le
  // note (une entrée), la santé qui suit un relevé en donne la raison.
  marche(s, r, uptime, t, sante) {
    if (s.uptime !== null && uptime + 5 < s.uptime) {
      if (r.redemarrages.length < 500) {
        r.redemarrages.push({ t, raison: sante ? String(sante.reset || '').slice(0, 60) : '', version: sante ? sante.version || null : null, marcheS: s.uptime });
      }
      s.cpt = null;                 // les compteurs du socle repartent de zéro
      s.numeroJournal = null;
      s.redemarrageARenseigner = !sante;
    } else if (sante && s.redemarrageARenseigner) {
      const derniere = r.redemarrages[r.redemarrages.length - 1];
      if (derniere && !derniere.raison) { derniere.raison = String(sante.reset || '').slice(0, 60); derniere.version = sante.version || null; }
      s.redemarrageARenseigner = false;
    }
    s.uptime = uptime;
  }

  integrerSante(s, r, v, t) {
    // La même santé redonnée (message retenu qu'un pont amont rejoue en se
    // reconnectant, parfois juste après un redémarrage) n'apprend rien : sa
    // durée de marche, ses compteurs et sa raison de démarrage sont d'avant.
    const texte = JSON.stringify(v);
    if (texte === s.texteSante) return;
    s.texteSante = texte;
    s.sante = v;
    if (typeof v.uptime === 'number') this.marche(s, r, v.uptime, t, v);
    statAjouter(r.rssi, v.rssi < 0 ? nombre(v.rssi) : null);
    statAjouter(r.heap, nombre(v.heap));
    this.minuteDe(s, t).systeme(v.rssi < 0 ? nombre(v.rssi) : null, nombre(v.heap));
    if (nombre(v.heapMin) !== null && (r.heapMin === null || v.heapMin < r.heapMin)) r.heapMin = v.heapMin;
    if (nombre(v.blocMax) !== null && (r.blocMaxMin === null || v.blocMax < r.blocMaxMin)) r.blocMaxMin = v.blocMax;
    // L'heure du socle contre celle du serveur — pas celle qu'il a seulement
    // relue de sa mémoire au démarrage, en attendant le réseau.
    if (nombre(v.epoch) !== null && !v.heureApprox) statAjouter(r.horloge, v.epoch - t / 1000);
    if (v.plantage && r.plantages.length < 50) {
      const texte = String(v.plantage).slice(0, 200);
      if (!r.plantages.some(p => p.texte === texte)) r.plantages.push({ t, texte });
    }
    const c = v.cpt;
    if (c && typeof c === 'object' && s.cpt === undefined) {
      // Première santé vue : ce que le socle a compté avant le suivi n'est pas à ce jour.
      s.cpt = { ...c };
    } else if (c && typeof c === 'object') {
      const a = s.cpt;            // compteurs précédents du même démarrage ; rien après un redémarrage
      const delta = (cle, prec) => { const n = nombre(c[cle]); return n === null ? 0 : Math.max(0, n - (prec === null || prec === undefined || prec > n ? 0 : prec)); };
      r.compteurs.wifiReco += delta('wifiReco', a && a.wifiReco);
      r.compteurs.mqttReco += delta('mqttReco', a && a.mqttReco);
      r.compteurs.wifiCoupeS += delta('wifiCoupeS', a && a.wifiCoupeS);
      r.compteurs.mqttCoupeS += delta('mqttCoupeS', a && a.mqttCoupeS);
      r.compteurs.journalPerdu += delta('journalPerdu', a && a.journalPerdu);
      (Array.isArray(c.sondes) ? c.sondes : []).slice(0, NB_ZONES).forEach((n, i) => {
        const avant = a && Array.isArray(a.sondes) ? a.sondes[i] : null;
        if (nombre(n) !== null) r.compteurs.lecturesInvalides[i] += Math.max(0, n - (avant === null || avant === undefined || avant > n ? 0 : avant));
      });
      if (nombre(c.boucleMaxMs) !== null && (r.boucleMaxMs === null || c.boucleMaxMs > r.boucleMaxMs)) r.boucleMaxMs = c.boucleMaxMs;
      s.cpt = { ...c };
    }
    if (v.maj && typeof v.maj === 'object') {
      // Le résultat de la dernière mise à jour, tel que la santé le garde.
      const etape = String(v.maj.etape || '').slice(0, 30), cle = `${etape}|${v.maj.version || ''}`;
      if (etape && s.majSante !== null && cle !== s.majSante && r.maj.length < 200) {
        r.maj.push({ t, source: 'sante', etape, version: v.maj.version || null, detail: v.maj.detail ? String(v.maj.detail).slice(0, 120) : null });
      }
      s.majSante = cle;
    } else if (s.majSante === null) s.majSante = '';
  }

  // Une mesure d'une zone. Le temps écoulé depuis la précédente est porté au
  // compte de l'état précédent : c'est lui qui a duré.
  mesure(s, r, z, t, m) {
    const zs = s.zones[z], zr = r.zones[z];
    const p = zs.prec;
    if (p && t > p.t) {
      const dt = Math.min(t - p.t, TROU_MAX_MS);
      if (t - p.t <= TROU_MAX_MS) {
        zr.dureeMs += dt;
        if (p.chauffe) zr.chauffeMs += dt;
        if (p.demande !== null) zr.demandeMs += dt * Math.max(0, Math.min(100, p.demande)) / 100;
        if (p.derive) zr.deriveMs += dt;
        if (p.tropChaud) zr.tropChaudMs += dt;
        if (p.defaut) zr.defautMs += dt;
        else if (zs.transitionDepuis) zr.transitionMs += dt;
        else if (p.temp !== null && p.consigne !== null && p.temp - p.consigne > 0.5 && !(p.chauffe || (zs.chauffeA && p.t - zs.chauffeA <= CHAUFFE_RECENTE_MS))) {
          // Plus chaude que sa consigne sans avoir chauffé depuis un quart d'heure :
          // la pièce, le soleil, une lampe. La régulation n'y peut rien ; compté à part.
          zr.ambianteMs = (zr.ambianteMs || 0) + dt;
          const ecart = arrondi(p.temp - p.consigne);
          if (zr.ambianteMax === null || zr.ambianteMax === undefined || ecart > zr.ambianteMax) zr.ambianteMax = ecart;
        } else if (p.temp !== null && p.consigne !== null && p.consigne - p.temp > 0.5 && zs.aFondDepuis && p.t - zs.aFondDepuis >= A_FOND_MS) {
          // Sous sa consigne, tapis à fond depuis cinq minutes : la puissance manque
          // (pièce froide, bac trop grand pour le tapis). La régulation n'y peut rien
          // non plus ; compté à part, avec son propre contrôle.
          zr.puissanceMs = (zr.puissanceMs || 0) + dt;
          const manque = arrondi(p.consigne - p.temp);
          if (zr.puissanceMax === null || zr.puissanceMax === undefined || manque > zr.puissanceMax) zr.puissanceMax = manque;
        } else if (p.temp !== null && p.consigne !== null) {
          const ecart = p.temp - p.consigne;
          zr.stableMs += dt;
          zr.ecartAbsMs += dt * Math.abs(ecart);
          if (Math.abs(ecart) <= 0.5) zr.bande05Ms += dt;
          if (Math.abs(ecart) <= 1) zr.bande1Ms += dt;
          if (ecart > 0 && (zr.depassementMax === null || ecart > zr.depassementMax)) zr.depassementMax = arrondi(ecart);
          if (ecart < 0 && (zr.manqueMax === null || -ecart > zr.manqueMax)) zr.manqueMax = arrondi(-ecart);
        }
      }
    }
    zr.mesures++;
    statAjouter(zr.temp, m.temp);
    statAjouter(zr.consigne, m.consigne);
    this.minuteDe(s, t).zone(z, m.temp, m.consigne, m.chauffe ? 100 : 0, m.demande === null ? null : Math.max(0, Math.min(100, m.demande)));
    // Transitions : le temps où la zone rejoint une consigne qui vient de bouger
    // n'est pas un écart de régulation. La consigne bouge d'un coup (réglage) ou
    // par rampe (matin, soir) : la transition s'arme, ou se prolonge, chaque fois
    // qu'elle s'est déplacée d'un demi-degré, et ne se clôt qu'une fois la
    // consigne posée depuis cinq minutes.
    const mesuree = m.temp !== null && m.consigne !== null;
    if (p && p.consigne !== null && m.consigne !== null && Math.abs(m.consigne - p.consigne) >= 0.01) zs.consigneBougeA = t;
    const posee = !zs.consigneBougeA || t - zs.consigneBougeA >= CONSIGNE_POSEE_MS;
    if (m.consigne !== null) {
      if (zs.consigneRef === null || zs.consigneRef === undefined) zs.consigneRef = m.consigne;
      else if (Math.abs(m.consigne - zs.consigneRef) >= 0.5) {
        const sens = m.consigne > zs.consigneRef ? 1 : -1;
        if (zs.saut && !zs.saut.fin && zs.saut.sens === sens) zs.saut.a = m.consigne;      // la rampe continue
        else {
          zs.saut = { t, de: zs.consigneRef, a: m.consigne, sens, fin: null };
          if (zr.consignes.length < 300) zr.consignes.push(zs.saut);
        }
        zs.consigneRef = m.consigne;
        zs.transitionDepuis = t;
        zs.transitionSens = sens;
      } else if (posee && !zs.transitionDepuis) zs.consigneRef = m.consigne;      // une dérive lente (saison) ne fait pas un saut
    }
    // Mise en route, retour après une absence ou un défaut (chauffe coupée) : la
    // zone rejoint sa consigne, ce n'est pas un écart de régulation non plus.
    const reprise = !p || t - p.t > TROU_MAX_MS || (p.defaut && !m.defaut);
    if (reprise && !zs.transitionDepuis && mesuree && Math.abs(m.temp - m.consigne) > 0.5) {
      zs.transitionDepuis = t;
      zs.transitionSens = m.temp < m.consigne ? 1 : -1;
    }
    if (zs.transitionDepuis && posee) {
      const ecart = mesuree ? m.temp - m.consigne : null;
      // Arrivée : dans la bande, ou de l'autre côté de la consigne. Une montée qui
      // n'aboutit pas en 90 minutes finit par compter (le tapis n'y arrive pas) ;
      // une descente n'a pas de délai : un tapis ne refroidit pas, il attend.
      const arrivee = ecart !== null && (Math.abs(ecart) <= 0.5 || (zs.transitionSens > 0 ? ecart > 0 : ecart < 0));
      if (arrivee || (zs.transitionSens > 0 && t - zs.transitionDepuis > TRANSITION_MAX_MS)) {
        if (zs.saut && !zs.saut.fin) {
          zs.saut.fin = t; zs.saut.atteinte = !!arrivee;
          if (m.consigne !== null) zs.saut.a = m.consigne;
        }
        if (m.consigne !== null) zs.consigneRef = m.consigne;
        zs.transitionDepuis = 0;
      }
    }
    // Défauts : un épisode par passage en défaut, clos au retour.
    if (m.defaut && !zs.defaut) {
      zs.defaut = { t, libelle: m.defaut, fin: null };
      if (zr.defauts.length < 200) zr.defauts.push(zs.defaut);
    } else if (!m.defaut && zs.defaut) {
      zs.defaut.fin = t;
      zs.defaut = null;
    }
    if (m.chauffe) zs.chauffeA = t;
    // Tapis à fond (demande pleine) : depuis quand, sans interruption.
    if (m.demande !== null && m.demande >= 99.5) zs.aFondDepuis = zs.aFondDepuis || t;
    else zs.aFondDepuis = 0;
    zs.prec = { t, ...m };
  }

  // --- lecture ---------------------------------------------------------------------
  fichiers(id) {
    try {
      return fs.readdirSync(path.join(this.dossier, id)).map(f => ({ f, m: FICHIER_JOUR.exec(f) })).filter(x => x.m)
        .map(x => ({ jour: x.m[1], gz: !!x.m[2], chemin: path.join(this.dossier, id, x.f) }))
        // Par jour ; d'un même jour, l'archive (plus ancienne) avant le fichier en cours.
        .sort((a, b) => `${a.jour}${a.gz ? 0 : 1}`.localeCompare(`${b.jour}${b.gz ? 0 : 1}`));
    } catch (e) { return []; }
  }

  // Les entrées d'une période, dans l'ordre, une à une.
  async *lire(id, { de = 0, a = Infinity, sujets = null, types = null, sauf = null } = {}) {
    if (!ID.test(id)) return;
    const premier = jourDe(Math.max(0, de)), dernier = a === Infinity ? '9999-12-31' : jourDe(a);
    for (const fichier of this.fichiers(id)) {
      if (fichier.jour < premier || fichier.jour > dernier) continue;
      let flux = fs.createReadStream(fichier.chemin);
      if (fichier.gz) flux = flux.pipe(zlib.createGunzip());
      const lignes = readline.createInterface({ input: flux, crlfDelay: Infinity });
      try {
        for await (const ligne of lignes) {
          if (!ligne) continue;
          let e;
          try { e = JSON.parse(ligne); } catch (err) { continue; }
          if (typeof e.t !== 'number' || e.t < de || e.t > a) continue;
          if (types && !types.includes(e.type)) continue;
          if (sujets && !(e.type === 'socle' && sujets.includes(e.sujet))) continue;
          if (sauf && e.type === 'socle' && sauf.includes(e.sujet)) continue;
          yield e;
        }
      } catch (err) { this.journal(`suivi : ${id}, lecture de ${path.basename(fichier.chemin)} : ${err.message}`); }
      finally { lignes.close(); flux.destroy(); }
    }
  }

  // Les `limite` dernières entrées de la période (les plus récentes), dans l'ordre.
  async dernieres(id, options = {}, limite = 500) {
    const tampon = [];
    for await (const e of this.lire(id, options)) {
      tampon.push(e);
      if (tampon.length > limite * 2) tampon.splice(0, tampon.length - limite);
    }
    return tampon.slice(-limite);
  }

  // Série pour les courbes : une ligne par pas de temps (les COLONNES). À la
  // minute ou plus large, elle se lit dans les moyennes à la minute — un mois
  // tient en quelques centaines de kilo-octets ; plus fine (la dernière heure
  // au relevé près), dans les entrées elles-mêmes.
  async serie(id, { de, a, pasS = 60 } = {}) {
    if (!ID.test(id)) return { pasS, colonnes: COLONNES, points: [] };
    const maintenant = this.maintenant();
    if (!(a <= maintenant)) a = maintenant;
    if (!(de >= 0)) de = a - 3600000;
    // Lire les entrées d'une longue période pour en tirer une courbe fine n'a pas
    // de sens : au-delà de 26 heures, la série est à la minute au moins.
    let pas = Math.max(1, Math.min(86400, Math.round(pasS) || 60));
    if (a - de > 26 * 3600000 && pas < 60) pas = 60;
    const pasMs = pas * 1000, points = [], agregat = new Agregat();
    let cle = null;
    const passer = t => {
      const k = Math.floor(t / pasMs) * pasMs;
      if (cle !== null && k !== cle && !agregat.vide) { points.push(agregat.ligne(Math.round(cle / 1000))); agregat.vider(); }
      cle = k;
    };
    if (pas >= 60) {
      const premier = jourDe(de), dernier = jourDe(a);
      let noms = [];
      try { noms = fs.readdirSync(path.join(this.dossier, id)).filter(f => /^\d{4}-\d{2}-\d{2}\.minutes\.ndjson$/.test(f)).sort(); } catch (e) { /* aucun */ }
      for (const f of noms) {
        if (f.slice(0, 10) < premier || f.slice(0, 10) > dernier) continue;
        let texte;
        try { texte = fs.readFileSync(path.join(this.dossier, id, f), 'utf8'); } catch (e) { continue; }
        for (const l of texte.split('\n')) {
          if (!l) continue;
          let m; try { m = JSON.parse(l); } catch (e) { continue; }
          if (!Array.isArray(m) || m[0] * 1000 < de || m[0] * 1000 > a) continue;
          passer(m[0] * 1000);
          agregat.ligneDeja(m);
        }
      }
      // La minute en cours n'est pas encore au fichier.
      const vivant = this.vivants.get(id);
      if (vivant && vivant.minute.cle !== null && !vivant.minute.agregat.vide && vivant.minute.cle >= de && vivant.minute.cle <= a) {
        passer(vivant.minute.cle);
        agregat.ligneDeja(vivant.minute.agregat.ligne(Math.round(vivant.minute.cle / 1000)));
      }
    } else {
      for await (const e of this.lire(id, { de, a, types: ['socle'] })) {
        const v = e.v;
        if (!v || typeof v !== 'object') continue;
        if (e.sujet === 'suivi' && Array.isArray(v.zones)) {
          passer(e.t);
          v.zones.slice(0, NB_ZONES).forEach((z, i) => { if (z) agregat.zone(i, nombre(z.temp), nombre(z.consigne), vrai(z.chauffe) ? 100 : 0, nombre(z.demande)); });
          agregat.systeme(v.rssi < 0 ? nombre(v.rssi) : null, nombre(v.heap));
        } else if (e.sujet === 'sante') {
          passer(e.t);
          agregat.systeme(v.rssi < 0 ? nombre(v.rssi) : null, nombre(v.heap));
        } else {
          const m = /^zone(\d+)\/etat$/.exec(e.sujet);
          if (!m || !(+m[1] >= 1 && +m[1] <= NB_ZONES)) continue;
          passer(e.t);
          const sansMesure = vrai(v.defaut) && nombre(v.temp) === 0;
          agregat.zone(+m[1] - 1, sansMesure ? null : nombre(v.temp), nombre(v.consigne), vrai(v.chauffe) ? 100 : 0, nombre(v.demande));
        }
        if (points.length >= 20000) break;
      }
    }
    if (cle !== null && !agregat.vide) points.push(agregat.ligne(Math.round(cle / 1000)));
    return { pasS: pas, colonnes: COLONNES, points };
  }

  // Les résumés journaliers d'une période (celui du jour, tel qu'il est en mémoire).
  jours(id, { de = 0, a = Infinity } = {}) {
    const premier = jourDe(Math.max(0, de)), dernier = a === Infinity ? '9999-12-31' : jourDe(a);
    const s = this.vivants.get(id);
    if (s) this.avancer(s, this.maintenant());
    const vus = new Set(), sortie = [];
    let noms = [];
    try { noms = fs.readdirSync(path.join(this.dossier, id)).filter(f => /^\d{4}-\d{2}-\d{2}\.resume\.json$/.test(f)).sort(); } catch (e) { /* aucun */ }
    for (const f of noms) {
      const jour = f.slice(0, 10);
      if (jour < premier || jour > dernier) continue;
      const r = s && s.jour === jour ? s.resume : this.lireResume(id, jour);
      if (r) { sortie.push(r); vus.add(jour); }
    }
    if (s && !vus.has(s.jour) && s.jour >= premier && s.jour <= dernier) sortie.push(s.resume);
    return sortie.sort((x, y) => x.jour.localeCompare(y.jour));
  }

  // --- bilan -----------------------------------------------------------------------
  // Les contrôles chiffrés d'une période, à partir des résumés journaliers.
  bilan(id, { de = 0, a = Infinity, seuils = {} } = {}) {
    // Tenue de la consigne : l'exigence du banc de précision (sim/precision.cpp),
    // 95 % du temps à ±0,5 °C, 1 °C de dépassement au plus, avec les mêmes
    // exclusions (montées, descentes, pièce trop chaude, tapis à fond).
    const S = { disponibilite: 99, bande05: 95, depassement: 1, derivePct: 1, puissancePct: 1, heapMin: 30000, rssi: -75, reconnexionsParJour: 5, lecturesInvalidesParJour: 10,
      boucleMaxMs: 2000, horlogeS: 5, ...seuils };
    const jours = this.jours(id, { de, a });
    const total = resumeVide(null);
    total.rssiMin = null;
    const heapParJour = [];
    for (const r of jours) {
      for (const [k, n] of Object.entries(r.messages || {})) total.messages[k] = (total.messages[k] || 0) + n;
      total.octets += r.octets || 0;
      total.enLigneMs += r.enLigneMs || 0; total.horsLigneMs += r.horsLigneMs || 0; total.deconnexions += r.deconnexions || 0;
      total.redemarrages.push(...(r.redemarrages || []));
      total.plantages.push(...(r.plantages || []));
      total.alertes.push(...(r.alertes || []));
      total.maj.push(...(r.maj || []));
      total.notifications += r.notifications || 0;
      statFusionner(total.rssi, r.rssi); statFusionner(total.heap, r.heap); statFusionner(total.horloge, r.horloge);
      if (r.heapMin !== null && r.heapMin !== undefined && (total.heapMin === null || r.heapMin < total.heapMin)) total.heapMin = r.heapMin;
      if (r.blocMaxMin !== null && r.blocMaxMin !== undefined && (total.blocMaxMin === null || r.blocMaxMin < total.blocMaxMin)) total.blocMaxMin = r.blocMaxMin;
      if (r.boucleMaxMs !== null && r.boucleMaxMs !== undefined && (total.boucleMaxMs === null || r.boucleMaxMs > total.boucleMaxMs)) total.boucleMaxMs = r.boucleMaxMs;
      if (r.heap && r.heap.n) heapParJour.push({ jour: r.jour, min: r.heap.min, moyenne: Math.round(statMoyenne(r.heap)) });
      const c = r.compteurs || {};
      for (const k of ['wifiReco', 'mqttReco', 'wifiCoupeS', 'mqttCoupeS', 'journalPerdu']) total.compteurs[k] += c[k] || 0;
      (c.lecturesInvalides || []).forEach((n, i) => { if (i < NB_ZONES) total.compteurs.lecturesInvalides[i] += n || 0; });
      total.commandes.total += (r.commandes && r.commandes.total) || 0;
      total.commandes.refusees += (r.commandes && r.commandes.refusees) || 0;
      for (const [k, n] of Object.entries((r.commandes && r.commandes.parAction) || {})) total.commandes.parAction[k] = (total.commandes.parAction[k] || 0) + n;
      total.journal.lignes += (r.journal && r.journal.lignes) || 0; total.journal.trous += (r.journal && r.journal.trous) || 0;
      total.ecartees += r.ecartees || 0;
      if (r.courant) { statFusionner(total.courant, r.courant); statFusionner(total.tension, r.tension); }
      (r.zones || []).slice(0, NB_ZONES).forEach((z, i) => {
        const t = total.zones[i];
        t.mesures += z.mesures || 0;
        statFusionner(t.temp, z.temp); statFusionner(t.consigne, z.consigne);
        for (const k of ['dureeMs', 'chauffeMs', 'demandeMs', 'stableMs', 'bande05Ms', 'bande1Ms', 'ecartAbsMs', 'transitionMs', 'defautMs', 'deriveMs', 'tropChaudMs', 'ambianteMs', 'puissanceMs']) t[k] += z[k] || 0;
        if (z.ambianteMax !== null && z.ambianteMax !== undefined && (t.ambianteMax === null || z.ambianteMax > t.ambianteMax)) t.ambianteMax = z.ambianteMax;
        if (z.puissanceMax !== null && z.puissanceMax !== undefined && (t.puissanceMax === null || z.puissanceMax > t.puissanceMax)) t.puissanceMax = z.puissanceMax;
        if (z.depassementMax !== null && z.depassementMax !== undefined && (t.depassementMax === null || z.depassementMax > t.depassementMax)) t.depassementMax = z.depassementMax;
        if (z.manqueMax !== null && z.manqueMax !== undefined && (t.manqueMax === null || z.manqueMax > t.manqueMax)) t.manqueMax = z.manqueMax;
        t.consignes.push(...(z.consignes || [])); t.defauts.push(...(z.defauts || []));
      });
    }
    const nJours = Math.max(1, jours.length);
    const pct = (num, den) => (den > 0 ? arrondi(100 * num / den, 2) : null);
    const controles = [];
    // « seuil » et « detail » sont des textes à lire (virgule décimale, vrai signe
    // moins) ; qui calcule prend « valeur » et, plus bas, « seuils ».
    const lisible = t => String(t).replace(/(\d)\.(\d)/g, '$1,$2').replace(/(^|[\s(])-(\d)/g, '$1−$2');
    const controle = (cle, libelle, valeur, unite, seuil, ok, detail = '') => controles.push({ cle, libelle, valeur, unite, seuil: lisible(seuil), ok, ...(detail ? { detail: lisible(detail) } : {}) });

    // Jours couverts : du premier au dernier jour de la période, chacun a-t-il des données ?
    const attendus = jours.length ? Math.round((debutDuJour(jours[jours.length - 1].jour) - debutDuJour(jours[0].jour)) / JOUR_MS) + 1 : 0;
    controle('jours', 'Jours couverts par des données', jours.length, 'j', `${attendus}`, jours.length ? jours.length === attendus : null,
      jours.length ? `du ${jours[0].jour} au ${jours[jours.length - 1].jour}` : '');
    const presenceMs = total.enLigneMs + total.horsLigneMs;
    const dispo = pct(total.enLigneMs, presenceMs);
    controle('disponibilite', 'Temps en ligne', dispo, '%', `≥ ${S.disponibilite}`, dispo === null ? null : dispo >= S.disponibilite,
      `${total.deconnexions} déconnexion(s), ${Math.round(total.horsLigneMs / 60000)} min hors ligne`);
    const anormaux = total.redemarrages.filter(x => RAISON_ANORMALE.test(x.raison || ''));
    const courant = total.redemarrages.filter(x => RAISON_COURANT.test(x.raison || ''));
    controle('redemarrages', 'Redémarrages anormaux', anormaux.length, '', '0', anormaux.length === 0,
      `${total.redemarrages.length} redémarrage(s) en tout, dont ${courant.length} mise(s) sous tension`);
    controle('plantages', 'Plantages relevés', total.plantages.length, '', '0', total.plantages.length === 0);
    const nDefauts = total.zones.reduce((n, z) => n + z.defauts.length, 0);
    controle('defauts', 'Défauts de zone', nDefauts, '', '0', nDefauts === 0, total.zones.map((z, i) => `zone ${i + 1} : ${z.defauts.length}`).join(', '));
    total.zones.forEach((z, i) => {
      const b05 = pct(z.bande05Ms, z.stableMs);
      controle(`regulation${i + 1}`, `Zone ${i + 1} : temps à ±0,5 °C de la consigne`, b05, '%', `≥ ${S.bande05}`, b05 === null ? null : b05 >= S.bande05,
        `±1 °C : ${pct(z.bande1Ms, z.stableMs) ?? '—'} % ; écart moyen ${z.stableMs ? arrondi(z.ecartAbsMs / z.stableMs) : '—'} °C ; chauffe ${pct(z.chauffeMs, z.dureeMs) ?? '—'} % du temps`);
      controle(`depassement${i + 1}`, `Zone ${i + 1} : plus grand dépassement`, z.depassementMax, '°C', `≤ ${S.depassement}`,
        z.depassementMax === null ? (z.stableMs ? true : null) : z.depassementMax <= S.depassement,
        `température de ${z.temp.min ?? '—'} à ${z.temp.max ?? '—'} °C ; plus grand manque ${z.manqueMax ?? '—'} °C`);
    });
    const moyenneMin = l => (l.length ? Math.round(l.reduce((x, c) => x + (c.fin - c.t), 0) / l.length / 60000) : null);
    const mouvements = total.zones.map(z => {
      const finis = z.consignes.filter(c => c.fin);
      const montees = finis.filter(c => c.sens > 0), descentes = finis.filter(c => c.sens < 0);
      return { montees: montees.length, monteeMin: moyenneMin(montees.filter(c => c.atteinte)), manquees: montees.filter(c => !c.atteinte).length,
        descentes: descentes.length, descenteMin: moyenneMin(descentes) };
    });
    mouvements.forEach((m, i) => {
      controle(`montee${i + 1}`, `Zone ${i + 1} : montées non abouties en 90 min`, m.manquees, '', '0', m.manquees === 0,
        `${m.montees} montée(s)${m.monteeMin === null ? '' : `, ${m.monteeMin} min en moyenne`} ; ${m.descentes} descente(s)${m.descenteMin === null ? '' : `, ${m.descenteMin} min en moyenne`}`);
    });
    total.zones.forEach((z, i) => {
      // Dérive (la zone s'éloigne de sa consigne) et « trop chaud » (plus chaude que
      // sa consigne sans chauffer : soleil, pièce chaude) : le firmware les signale.
      const derive = pct(z.deriveMs, z.dureeMs), chaud = pct(z.tropChaudMs, z.dureeMs);
      controle(`derive${i + 1}`, `Zone ${i + 1} : temps en dérive`, derive, '%', `≤ ${S.derivePct}`, derive === null ? null : derive <= S.derivePct,
        `signalée « trop chaude » par le socle : ${chaud ?? '—'} % du temps`);
      controle(`ambiante${i + 1}`, `Zone ${i + 1} : au-dessus de sa consigne sans chauffer`, pct(z.ambianteMs, z.dureeMs), '%', '—', null,
        z.ambianteMs ? `jusqu'à +${z.ambianteMax} °C : pièce chaude, soleil, lampe — hors de portée du tapis` : '');
      const aFond = pct(z.puissanceMs, z.dureeMs);
      controle(`puissance${i + 1}`, `Zone ${i + 1} : sous sa consigne, tapis à fond`, aFond, '%', `≤ ${S.puissancePct}`, aFond === null ? null : aFond <= S.puissancePct,
        z.puissanceMs ? `jusqu'à −${z.puissanceMax} °C : pièce froide, ou bac trop grand pour le tapis — hors de portée de la régulation` : '');
    });
    controle('memoire', 'Mémoire libre minimale', total.heapMin, 'octets', `≥ ${S.heapMin}`, total.heapMin === null ? null : total.heapMin >= S.heapMin,
      `plus grand bloc au plus bas : ${total.blocMaxMin ?? '—'} octets`);
    // Fuite de mémoire : la moyenne quotidienne qui descend de jour en jour.
    let pente = null;
    if (heapParJour.length >= 3) {
      const n = heapParJour.length, mx = (n - 1) / 2, my = heapParJour.reduce((x, h) => x + h.moyenne, 0) / n;
      let num = 0, den = 0;
      heapParJour.forEach((h, i) => { num += (i - mx) * (h.moyenne - my); den += (i - mx) * (i - mx); });
      pente = Math.round(num / den);         // trois jours au moins : den > 0
    }
    controle('fuite', 'Mémoire : tendance par jour', pente, 'octets/jour', '≥ -500', pente === null ? null : pente >= -500);
    const rssiMoyen = arrondi(statMoyenne(total.rssi), 1);
    controle('signal', 'Signal Wi-Fi moyen', rssiMoyen, 'dBm', `≥ ${S.rssi}`, rssiMoyen === null ? null : rssiMoyen >= S.rssi, `au plus bas : ${total.rssi.min ?? '—'} dBm`);
    const reco = total.compteurs.wifiReco + total.compteurs.mqttReco;
    controle('reconnexions', 'Reconnexions par jour (Wi-Fi et MQTT)', arrondi(reco / nJours, 1), '', `≤ ${S.reconnexionsParJour}`, reco / nJours <= S.reconnexionsParJour,
      `Wi-Fi ${total.compteurs.wifiReco} (${total.compteurs.wifiCoupeS} s), MQTT ${total.compteurs.mqttReco} (${total.compteurs.mqttCoupeS} s)`);
    const invalides = total.compteurs.lecturesInvalides.reduce((x, y) => x + y, 0);
    controle('sondes', 'Lectures de sonde invalides par jour', arrondi(invalides / nJours, 1), '', `≤ ${S.lecturesInvalidesParJour}`, invalides / nJours <= S.lecturesInvalidesParJour,
      total.compteurs.lecturesInvalides.map((n, i) => `zone ${i + 1} : ${n}`).join(', '));
    controle('boucle', 'Plus long tour de boucle', total.boucleMaxMs, 'ms', `≤ ${S.boucleMaxMs}`, total.boucleMaxMs === null ? null : total.boucleMaxMs <= S.boucleMaxMs);
    const derive = total.horloge.n ? arrondi(Math.max(Math.abs(total.horloge.min), Math.abs(total.horloge.max)), 1) : null;
    controle('horloge', 'Écart d\'heure avec le serveur', derive, 's', `≤ ${S.horlogeS}`, derive === null ? null : derive <= S.horlogeS);
    controle('journal', 'Lignes du journal perdues', total.compteurs.journalPerdu + total.journal.trous, '', '0', total.compteurs.journalPerdu + total.journal.trous === 0,
      `${total.journal.lignes} ligne(s) reçue(s)`);
    const majRatees = total.maj.filter(m => /echec|erreur|retour/i.test(m.etape));
    controle('maj', 'Mises à jour en échec', majRatees.length, '', '0', majRatees.length === 0, `${total.maj.length} étape(s) notée(s)`);
    controle('ecartees', 'Entrées non gardées (plafond du jour)', total.ecartees, '', '0', total.ecartees === 0);
    controle('refus', 'Commandes refusées par le socle', total.commandes.refusees, '', '—', null, `${total.commandes.total} commande(s) reçue(s)`);
    controle('alertes', 'Alertes émises par le socle', total.alertes.length, '', '—', null);

    const echecs = controles.filter(c => c.ok === false).length, inconnus = controles.filter(c => c.ok === null && c.seuil !== '—').length;
    return {
      format: FORMAT, socle: id, de: jours.length ? jours[0].jour : null, a: jours.length ? jours[jours.length - 1].jour : null, jours: jours.length,
      verdict: !jours.length ? 'aucune donnée' : echecs ? 'à revoir' : inconnus ? 'incomplet' : 'bon',
      echecs, controles,
      zones: total.zones.map((z, i) => ({
        zone: i + 1, mesures: z.mesures, tempMin: z.temp.min, tempMax: z.temp.max, tempMoyenne: arrondi(statMoyenne(z.temp)),
        heuresObservees: arrondi(z.dureeMs / 3600000, 1), heuresChauffe: arrondi(z.chauffeMs / 3600000, 1), chauffePct: pct(z.chauffeMs, z.dureeMs),
        // Estimation : un tapis de 20 W, le temps où il a été alimenté.
        energieWh: Math.round(z.chauffeMs / 3600000 * PUISSANCE_TAPIS_W),
        demandeMoyennePct: pct(z.demandeMs, z.dureeMs), bande05Pct: pct(z.bande05Ms, z.stableMs), bande1Pct: pct(z.bande1Ms, z.stableMs),
        ecartMoyen: z.stableMs ? arrondi(z.ecartAbsMs / z.stableMs) : null, depassementMax: z.depassementMax, manqueMax: z.manqueMax,
        transitionH: arrondi(z.transitionMs / 3600000, 1), defautH: arrondi(z.defautMs / 3600000, 2), deriveH: arrondi(z.deriveMs / 3600000, 2),
        tropChaudH: arrondi(z.tropChaudMs / 3600000, 2), ambianteH: arrondi(z.ambianteMs / 3600000, 2), ambianteMax: z.ambianteMax,
        puissanceH: arrondi(z.puissanceMs / 3600000, 2), puissanceMax: z.puissanceMax, sautsDeConsigne: z.consignes.length, ...mouvements[i], defauts: z.defauts
      })),
      systeme: {
        enLigneH: arrondi(total.enLigneMs / 3600000, 1), horsLigneMin: Math.round(total.horsLigneMs / 60000), deconnexions: total.deconnexions,
        rssi: { min: total.rssi.min, max: total.rssi.max, moyenne: rssiMoyen }, heap: { min: total.heap.min, max: total.heap.max, moyenne: total.heap.n ? Math.round(statMoyenne(total.heap)) : null },
        heapMin: total.heapMin, blocMaxMin: total.blocMaxMin, boucleMaxMs: total.boucleMaxMs, heapParJour, compteurs: total.compteurs,
        horloge: { min: arrondi(total.horloge.min, 1), max: arrondi(total.horloge.max, 1) },
        ...(total.courant.n ? { courantA: { min: total.courant.min, max: total.courant.max, moyenne: arrondi(statMoyenne(total.courant)) },
          tensionV: { min: total.tension.min, max: total.tension.max, moyenne: arrondi(statMoyenne(total.tension), 1) } } : {})
      },
      // Les 200 dernières alertes, et combien il y en a eu : la console dit quand la liste est coupée.
      redemarrages: total.redemarrages, plantages: total.plantages, alertes: total.alertes.slice(-200), alertesTotal: total.alertes.length, maj: total.maj,
      commandes: total.commandes, journal: total.journal, notifications: total.notifications, messages: total.messages, octets: total.octets,
      seuils: S
    };
  }

  // --- vues pour la console -----------------------------------------------------------
  // Les socles suivis, puis ceux dont le suivi est arrêté mais dont les données restent.
  liste() {
    const volume = id => {
      const fichiers = this.fichiers(id);
      let octets = 0;
      for (const f of fichiers) { try { octets += fs.statSync(f.chemin).size; } catch (e) { /* parti */ } }
      return { jours: new Set(fichiers.map(f => f.jour)).size, premierJour: fichiers.length ? fichiers[0].jour : null, octets };
    };
    const suivis = Object.entries(this.config.socles).map(([id, c]) => {
      const s = this.vivants.get(id);
      return { id, ...c, vu: s && s.vu ? new Date(s.vu).toISOString() : null, presence: s ? s.presence : null, ...volume(id),
        releve: !!(s && s.sante && s.sante.suivi && s.sante.suivi.periode), periode: s && s.sante && s.sante.suivi ? s.sante.suivi.periode : null };
    }).sort((x, y) => (x.id < y.id ? -1 : 1));
    let dossiers;
    try { dossiers = fs.readdirSync(this.dossier).filter(x => ID.test(x) && !this.estSuivi(x)).sort(); } catch (e) { dossiers = []; }
    const arretes = dossiers.map(id => ({ id, arrete: true, depuis: null, vu: null, presence: null, ...volume(id), releve: false, periode: null })).filter(x => x.jours > 0);
    return [...suivis, ...arretes];
  }

  // Tout ce qu'on sait à cet instant : dernières valeurs et compte du jour.
  direct(id) {
    if (!this.estSuivi(id)) return null;
    const s = this.vivants.get(id);
    if (s) this.avancer(s, this.maintenant());
    return {
      id, ...this.config.socles[id], maintenant: this.maintenant(),
      presence: s ? s.presence : null, statut: s ? s.statut : null, vu: s ? s.vu || null : null,
      sante: s ? s.sante : null, etats: s ? s.etats : [], releve: s ? s.suivi : null,
      aujourdhui: s ? s.resume : null
    };
  }

  // --- entretien ---------------------------------------------------------------------
  // À appeler chaque minute : résumés du jour écrits, jours anciens compressés,
  // fichiers au-delà de la conservation effacés.
  tourner() {
    const t = this.maintenant();
    this.verifierDisque();
    for (const [id, s] of this.vivants) {
      this.avancer(s, t);
      if (s.minute.cle !== null && t - s.minute.cle >= 60000) this.ecrireMinute(s);
      this.persister(id);
    }
    if (this.compresser && !this.compressionEnCours) this.compresserAnciens().catch(e => this.journal(`suivi : compression : ${e.message}`));
  }

  // La place qui reste sur le disque des données, regardée chaque minute.
  verifierDisque() {
    let libre;
    try { const d = fs.statfsSync(this.dossier); libre = d.bavail * d.bsize; } catch (e) { return; }      // système sans statfs : pas de garde
    const plein = libre < this.minLibreOctets;
    if (plein !== this.disquePlein) this.journal(plein ? `suivi : il reste ${Math.round(libre / 1048576)} Mo sur le disque, l'enregistrement s'arrête` : 'suivi : la place est revenue, l\'enregistrement reprend');
    this.disquePlein = plein;
  }

  async compresserAnciens() {
    this.compressionEnCours = true;
    try {
      const borne = jourDe(this.maintenant() - JOUR_MS);      // la veille reste lisible telle quelle
      let socles = [];
      try { socles = fs.readdirSync(this.dossier).filter(x => ID.test(x)); } catch (e) { return 0; }
      let n = 0;
      for (const id of socles) {
        for (const f of this.fichiers(id)) {
          if (f.gz || f.jour >= borne) continue;
          await pipeline(fs.createReadStream(f.chemin), zlib.createGzip({ level: 6 }), fs.createWriteStream(f.chemin + '.gz.tmp'));
          fs.renameSync(f.chemin + '.gz.tmp', f.chemin + '.gz');
          fs.unlinkSync(f.chemin);
          n++;
        }
      }
      return n;
    } finally { this.compressionEnCours = false; }
  }

  purger() {
    const borne = jourDe(this.maintenant() - this.retentionJours * JOUR_MS);
    let n = 0, socles;
    try { socles = fs.readdirSync(this.dossier).filter(x => ID.test(x)); } catch (e) { return 0; }
    for (const id of socles) {
      for (const f of fs.readdirSync(path.join(this.dossier, id))) {
        if (/^\d{4}-\d{2}-\d{2}\./.test(f) && f.slice(0, 10) < borne) { fs.unlinkSync(path.join(this.dossier, id, f)); n++; }
      }
    }
    return n;
  }

  fermer() {
    for (const id of this.vivants.keys()) {
      const s = this.vivants.get(id);
      this.avancer(s, this.maintenant());
      this.ecrireMinute(s);
      this.persister(id);
    }
  }

  // --- routes : /api/admin/suivi… (équipe : administrateurs et support) ---------------
  async traiter(api, req, res, methode, chemin, url, qui) {
    const maintenant = this.maintenant();
    if (methode === 'GET' && chemin === '/api/admin/suivi') return api.json(res, 200, { socles: this.liste() });
    const m = /^\/api\/admin\/suivi\/(terra[0-9A-Za-z]{6})(?:\/(entrees|export|jours|bilan|serie|flux))?$/.exec(chemin);
    if (!m) return api.erreur(res, 404, 'route inconnue');
    const id = m[1], quoi = m[2] || '';
    const periode = (defautDe) => ({ de: lireInstant(url.searchParams.get('de'), defautDe, maintenant), a: lireInstant(url.searchParams.get('a'), maintenant, maintenant) });

    if (!quoi && methode === 'POST') {
      const d = await api.lireJson(req);
      const deja = this.estSuivi(id);
      let c;
      try { c = this.commencer(id, { par: qui.qui, source: 'console', note: d.note }); }
      catch (e) { if (e.plafond) return api.erreur(res, 409, e.message); throw e; }
      if (!deja) api.audit.noter({ qui: qui.qui, action: 'suivi.debut', cible: id });
      return api.json(res, 200, { id, ...c });
    }
    if (!quoi && methode === 'DELETE') {
      if (url.searchParams.get('donnees') === '1') {
        if (qui.role !== 'admin') return api.json(res, 403, { erreur: 'réservé aux administrateurs', droits: 'admin' });
        this.supprimer(id);
        api.audit.noter({ qui: qui.qui, action: 'suivi.effacement', cible: id });
        return api.json(res, 200, { ok: true, efface: true });
      }
      const ok = this.arreter(id, { par: qui.qui });
      if (ok) api.audit.noter({ qui: qui.qui, action: 'suivi.fin', cible: id });
      return api.json(res, 200, { ok });
    }
    if (methode !== 'GET') return api.erreur(res, 405, 'méthode non admise');
    // Ce qui a été enregistré reste lisible une fois le suivi arrêté.
    const connu = this.estSuivi(id) || this.fichiers(id).length > 0;
    if (!connu) return api.erreur(res, 404, 'ce socle n\'est pas suivi');

    if (!quoi) return api.json(res, 200, this.direct(id) || { id, arrete: true });
    if (quoi === 'jours') return api.json(res, 200, { jours: this.jours(id, periode(maintenant - 35 * JOUR_MS)).map(({ reprise, ...jour }) => jour) });
    if (quoi === 'bilan') return api.json(res, 200, this.bilan(id, periode(maintenant - 35 * JOUR_MS)));
    if (quoi === 'serie') {
      const p = periode(maintenant - 3600000);
      const pasS = +url.searchParams.get('pas') || Math.max(5, Math.round((p.a - p.de) / 1000 / 600));
      return api.json(res, 200, await this.serie(id, { ...p, pasS }));
    }
    const liste = v => (v ? String(v).split(',').map(x => x.trim()).filter(Boolean).slice(0, 20) : null);
    if (quoi === 'entrees') {
      const p = periode(maintenant - 3600000);
      const limite = Math.max(1, Math.min(5000, +url.searchParams.get('limite') || 500));
      const entrees = await this.dernieres(id, { ...p, sujets: liste(url.searchParams.get('sujet')), types: liste(url.searchParams.get('type')),
        sauf: liste(url.searchParams.get('sauf')) }, limite);
      return api.json(res, 200, { entrees });
    }
    if (quoi === 'export') {
      const p = periode(0);
      const filtre = { sujets: liste(url.searchParams.get('sujet')), types: liste(url.searchParams.get('type')), sauf: liste(url.searchParams.get('sauf')) };
      api.audit.noter({ qui: qui.qui, action: 'suivi.export', cible: id, details: { de: p.de > 0 ? new Date(p.de).toISOString() : null, a: new Date(p.a).toISOString(),
        ...(filtre.sujets || filtre.types || filtre.sauf ? { filtre } : {}) } });
      return this.exporter(id, { ...p, ...filtre }, req, res, url.searchParams.get('format') === 'ndjson');
    }
    return this.flux(id, req, res);                     // le dernier sujet que la route admet
  }

  // Tout ce qui a été enregistré sur la période, en un seul document JSON (ou
  // une entrée par ligne). Écrit au fil de la lecture — un mois ne tient pas en
  // mémoire — et compressé en route quand le navigateur l'accepte.
  async exporter(id, { de, a, sujets = null, types = null, sauf = null }, req, res, ndjson = false) {
    const nom = `suivi-${id}-${jourDe(de > 0 ? de : this.premierInstant(id))}_${jourDe(a)}.${ndjson ? 'ndjson' : 'json'}`;
    const gzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    res.writeHead(200, { 'Content-Type': ndjson ? 'application/x-ndjson; charset=utf-8' : 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${nom}"`, 'Cache-Control': 'no-store', Vary: 'Accept-Encoding', ...(gzip ? { 'Content-Encoding': 'gzip' } : {}) });
    let sortie = res, ferme = false;
    if (gzip) { sortie = zlib.createGzip({ level: 6 }); sortie.pipe(res); }
    res.on('close', () => { ferme = true; });
    // Un client parti ne videra plus rien : sa fermeture finit l'attente aussi.
    const ecrire = texte => new Promise(resoudre => {
      if (ferme || sortie.write(texte)) return resoudre();
      const suite = () => { sortie.off('drain', suite); res.off('close', suite); resoudre(); };
      sortie.on('drain', suite);
      res.on('close', suite);
    });
    let premier = true, n = 0;
    if (!ndjson) {
      await ecrire(`{"format":"${FORMAT}","socle":"${id}","de":${JSON.stringify(de > 0 ? new Date(de).toISOString() : null)},"a":${JSON.stringify(new Date(a).toISOString())},` +
        `"genere":${JSON.stringify(new Date(this.maintenant()).toISOString())},"suivi":${JSON.stringify(this.config.socles[id] || null)},` +
        `"filtre":${JSON.stringify({ sujets, types, sauf })},"entrees":[\n`);
    }
    for await (const e of this.lire(id, { de, a, sujets, types, sauf })) {
      if (ferme) break;
      await ecrire((ndjson || premier ? '' : ',\n') + JSON.stringify(e) + (ndjson ? '\n' : ''));
      premier = false; n++;
    }
    if (!ndjson && !ferme) {
      await ecrire(`\n],"nombre":${n},"jours":${JSON.stringify(this.jours(id, { de, a }).map(({ reprise, ...jour }) => jour))},"bilan":${JSON.stringify(this.bilan(id, { de, a }))}}\n`);
    }
    sortie.end();
  }

  premierInstant(id) {
    const f = this.fichiers(id);
    return f.length ? debutDuJour(f[0].jour) : this.maintenant();
  }

  // Le direct : l'état à l'ouverture, puis chaque entrée dès qu'elle est gardée
  // (text/event-stream). Un lecteur trop lent est décroché plutôt que de
  // laisser la mémoire du serveur gonfler.
  flux(id, req, res) {
    if (this.fluxOuverts >= this.maxFlux) {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '30' });
      return res.end(JSON.stringify({ erreur: 'trop de directs ouverts à la fois : en fermer un' }));
    }
    this.fluxOuverts++;
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
    res.write(`event: direct\ndata: ${JSON.stringify(this.direct(id) || { id, arrete: true })}\n\n`);
    let fini = false;
    const fin = () => {
      if (fini) return;
      fini = true;
      this.fluxOuverts--;
      clearInterval(battement);
      desabonner();
      res.end();
    };
    // Fermé, il n'est plus abonné ni appelé par le battement : pas de garde à refaire ici.
    const envoyer = texte => { if (res.writableLength > 1048576) return fin(); res.write(texte); };
    const desabonner = this.abonner(id, e => envoyer(`data: ${JSON.stringify(e)}\n\n`));
    const battement = setInterval(() => envoyer(': vivant\n\n'), this.battementMs);
    if (battement.unref) battement.unref();
    req.on('close', fin);
    res.on('error', fin);
  }
}

module.exports = { Suivi, masquer, lireCommande, lireCharge, lireInstant, FORMAT };
