'use strict';
/* Routes de la console d'administration : /api/admin/… (et /api/flotte, gardé
   pour les scripts d'avant la console).

   Réservées au jeton d'administration (ADMIN_JETON) et aux comptes marqués
   administrateurs ; l'identité est vérifiée par l'API avant d'arriver ici.
   Le rôle « support » lit la flotte et traite les demandes ; le rôle
   « atelier » ne fait qu'une chose ici : créer le compte d'appareil d'un
   socle qui n'a pas encore de propriétaire (étape 1 de la page Atelier).
   Chaque action qui change quelque chose, et chaque lecture d'un rapport de
   diagnostic (il peut contenir des données personnelles), entre au journal
   d'audit. Les mots de passe tirés ici (compte, appareil) ne sont rendus
   qu'une fois, dans la réponse, et n'entrent jamais au journal.

   Ce que la console voit d'un socle, c'est ce qu'il publie (statut, santé,
   état des zones) : sans son code d'appairage, le serveur ne peut rien lui
   commander — c'est l'accès support, ouvert par le propriétaire, qui le
   permettra. */

const fs = require('fs');
const path = require('path');
const { Comptes } = require('./comptes');
const { refCompte, empreinteCompte } = require('./audit');
const { lireInstant } = require('./suivi');
const { COLONNES, parMinute } = require('./historique');

const NOM_RAPPORT = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z-([A-Za-z0-9_]{1,80})\.txt$/;
const R_SOCLE = /^\/api\/admin\/socles\/(terra[0-9A-Za-z]{6})(\/historique(?:\/rapatrier)?|\/frise|\/chronologie|\/tout|\/plantages|\/proprietaires(?:\/([^/]+))?)?$/;
// Ce qu'un compte « support » peut faire : lire la flotte, les rapports et le
// journal, et tout ce qui touche aux demandes et aux accès ouverts.
const PERMIS_SUPPORT = [
  ['GET', /^\/api\/admin\/(moi|tableau|socles|rapports|audit|recherche|mises-a-jour|flotte\/historique)$/],
  ['GET', /^\/api\/admin\/socles\/terra[0-9A-Za-z]{6}(\/historique|\/frise|\/chronologie|\/tout|\/plantages)?$/],
  // Redemander au socle les minutes que le serveur n'a pas eues : une lecture.
  ['*', /^\/api\/admin\/socles\/terra[0-9A-Za-z]{6}\/historique\/rapatrier$/],
  ['GET', /^\/api\/admin\/rapports\/[^/]+$/],
  ['*', /^\/api\/admin\/support\//],
  // Suivi complet d'un prototype : le lire, le lancer, l'arrêter. Effacer ce
  // qui a été enregistré reste aux administrateurs (vérifié dans suivi.js).
  ['*', /^\/api\/admin\/suivi(\/|$)/]
];
// Ce qu'un compte « atelier » peut faire : le compte d'appareil d'un socle
// qu'il monte (vérifié plus bas : sans propriétaire).
const PERMIS_ATELIER = [['POST', /^\/api\/admin\/appareils$/]];
// Jeton d'API en lecture seule (lib/jetons-api.js) : la flotte, ses mesures et ce que chaque
// socle a vécu, sans donnée personnelle ni secret (docs/api.md). Rien d'autre.
const PERMIS_LECTURE = [
  ['GET', /^\/api\/admin\/(moi|tableau|socles|mises-a-jour|flotte\/historique)$/],
  ['GET', /^\/api\/admin\/socles\/terra[0-9A-Za-z]{6}\/(historique|chronologie)$/],
  ['GET', /^\/api\/admin\/suivi\/terra[0-9A-Za-z]{6}\/(serie|jours|bilan)$/]
];
const R_JETON = /^\/api\/admin\/jetons\/([0-9a-f]{16})$/;
const permis = (liste, methode, chemin) => liste.some(([m, r]) => (m === '*' || m === methode) && r.test(chemin));
const R_APPAREIL = /^\/api\/admin\/appareils\/(terra[0-9A-Za-z]{6})(\/renouveler)?$/;
const R_UTILISATEUR = /^\/api\/admin\/utilisateurs\/([^/]+)(\/admin|\/support|\/atelier|\/sessions\/fermer|\/mot-de-passe|\/export|\/socles(?:\/(terra[0-9A-Za-z]{6}))?|\/cles\/([A-Za-z0-9_-]{16,1400}))?$/;
const R_RAPPORT = /^\/api\/admin\/rapports\/([^/]+)$/;

// La chronologie d'un socle : d'où vient chaque ligne. L'ordre départage deux
// lignes du même instant (une page suivante reprend exactement où l'autre s'arrête).
const SOURCES = ['socle', 'commande', 'serveur', 'client', 'support', 'atelier'];
// Ce qu'un jeton d'API lit de la chronologie : ce que le socle a vécu et ce qu'en a vu le serveur, rien des personnes.
const SOURCES_LECTURE = ['socle', 'serveur'];
const SOURCE_EVENEMENT = { commande: 'commande', notification: 'serveur', rapatriement: 'serveur' };
// Ce que la console affiche pour un type : une recherche « mise à jour » trouve « maj ».
const LIBELLES_CHRONO = { maj: 'mise à jour', 'maj disponible': 'mise à jour disponible', retabli: 'retour à la normale', trop_chaud: 'trop chaud',
  'en ligne': 'revenu en ligne', coupure: 'coupure de courant', notification: 'notification envoyée', rapatriement: 'minutes rapatriées' };
const CURSEUR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)~(\d{1,7})$/;
const pourChercher = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/_/g, ' ');

// Une route reçoit un identifiant venu de l'adresse : décodé une fois, et
// refusé s'il est mal encodé plutôt que de lever une exception.
function decoder(x) { try { return decodeURIComponent(x); } catch (e) { return null; } }
// Deux textes dans l'ordre de leurs octets : un ordre total, le même partout.
const ordreOctets = (x, y) => Buffer.compare(Buffer.from(x), Buffer.from(y));
// Deux instants ISO, du plus récent au plus ancien.
const plusRecentDabord = (x, y) => Date.parse(y) - Date.parse(x);

class Admin {
  constructor(api) { this.api = api; }

  noter(qui, action, cible, details) { this.api.audit.noter({ qui: qui.qui, action, cible, details }); }

  // Les lignes du journal qui parlent d'un compte : sa référence pseudonyme,
  // en cible ou dans le détail (socle rattaché à ce compte…).
  filtreCompte(login) {
    const h = '#' + empreinteCompte(login);
    return e => (e.cible && e.cible.endsWith(h)) || (e.details && typeof e.details.compte === 'string' && e.details.compte.endsWith(h));
  }

  // --- vues ----------------------------------------------------------------------------
  ligneSocle(id) {
    const c = this.api.comptes, b = this.api.broker;
    const r = b.resumeSocle(id) || { id, statut: null, enLigne: false, vu: null, zones: [] };
    const a = c.appareil(id);
    return { ...r, jamaisVu: !b.flotte[id], appareil: a ? { cree: a.cree || null, renouvele: a.renouvele || null } : null,
      proprietaires: c.proprietaires(id).map(u => u.login) };
  }

  socles() {
    const c = this.api.comptes, b = this.api.broker;
    const ids = new Set([...Object.keys(b.flotte), ...c.appareilsDetail().map(a => a.id)]);
    for (const u of c.utilisateursDetail()) for (const id of u.socles) ids.add(id);
    return [...ids].sort().map(id => this.ligneSocle(id));
  }

  rapports() {
    let noms;
    try { noms = fs.readdirSync(this.api.dossierRapports); } catch (e) { return []; }
    return noms.map(nom => {
      const m = NOM_RAPPORT.exec(nom);
      if (!m) return null;
      let octets;
      try { octets = fs.statSync(path.join(this.api.dossierRapports, nom)).size; } catch (e) { return null; }
      return { nom, date: `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`, compte: m[6], octets };
    }).filter(Boolean).sort((x, y) => ordreOctets(y.nom, x.nom));
  }

  tableau() {
    const a = this.api, o = a.o, c = a.comptes, b = a.broker;
    const socles = this.socles(), utilisateurs = c.utilisateursDetail(), rapports = this.rapports();
    const versions = {};
    for (const s of socles) if (s.version) versions[s.version] = (versions[s.version] || 0) + 1;
    const semaine = new Date(Date.now() - 7 * 86400000).toISOString();
    const v = a.audit.verifier();
    let amont = null;
    if (o.amont && o.amont.url) { try { amont = { hote: new URL(o.amont.url).host, connecte: b.amontConnecte() }; } catch (e) { amont = { hote: '?', connecte: false }; } }
    return {
      serveur: { version: o.version, demarre: new Date(a.demarre).toISOString(), push: !!a.notifications, email: !!a.courriel,
        rpId: o.rpId || null, origines: o.origines, amont, mqtt: { clients: b.clientsConnectes(), tcp: o.portMqttEcoute } },
      socles: {
        total: socles.length, enLigne: socles.filter(s => s.enLigne).length,
        horsLigne: socles.filter(s => !s.enLigne && !s.jamaisVu).length, jamaisVus: socles.filter(s => s.jamaisVu).length,
        enDefaut: socles.filter(s => s.zones.some(z => z.defaut)).length, plantages: socles.filter(s => s.plantage).length,
        majEchec: socles.filter(s => s.maj && /echec|retour/.test(s.maj.etape || '')).length,
        sansProprietaire: socles.filter(s => !s.proprietaires.length).length, sansCompteAppareil: socles.filter(s => !s.appareil).length, versions
      },
      comptes: { total: utilisateurs.length, email: utilisateurs.filter(u => u.type === 'email').length, motDePasse: utilisateurs.filter(u => u.type === 'motdepasse').length,
        admins: utilisateurs.filter(u => u.admin).length, atelier: utilisateurs.filter(u => u.atelier && !u.admin).length, sansSocle: utilisateurs.filter(u => !u.socles.length).length,
        clesAcces: utilisateurs.reduce((n, u) => n + u.cles, 0), sessions: utilisateurs.reduce((n, u) => n + u.sessions, 0) },
      rapports: { total: rapports.length, semaine: rapports.filter(r => r.date >= semaine).length },
      audit: { ok: v.ok, n: v.n, tete: v.tete || null, rupture: v.rupture || null },
      support: a.support ? { ouvertes: [...a.support.demandes.values()].filter(d => d.statut !== 'résolue').length,
        nouvelles: [...a.support.demandes.values()].filter(d => d.statut === 'nouvelle').length,
        acces: [...a.support.acces.keys()].filter(id => a.support.accesActif(id)).length,
        relancesDues: [...a.support.demandes.values()].filter(d => d.relance && Date.parse(d.relance.quand) <= a.support.maintenant()).length } : null,
      suivi: a.suivi ? { socles: Object.keys(a.suivi.config.socles).length } : null,
      disque: this.disque(),
      sauvegarde: this.sauvegarde(),
      alertes: this.alertes(socles)
    };
  }

  // Le bilan de la sauvegarde de la nuit, que sauvegarder.sh (sur la machine)
  // écrit dans le volume des données : null s'il n'y en a pas (serveur de
  // développement, première nuit), { illisible: true } s'il ne se relit pas.
  sauvegarde() {
    let b;
    try { b = JSON.parse(fs.readFileSync(path.join(this.api.o.donnees, 'etat-sauvegarde.json'), 'utf8')); }
    catch (e) { return e.code === 'ENOENT' ? null : { illisible: true }; }
    if (!b || typeof b.t !== 'string' || !Number.isFinite(Date.parse(b.t))) return { illisible: true };
    const nb = v => (Number.isFinite(v) ? v : 0);
    const e = b.etat || {}, j = b.jours || {}, es = b.essai;
    return {
      t: b.t, ageH: Math.round((Date.now() - Date.parse(b.t)) / 360000) / 10,
      etat: { octets: nb(e.octets), fichiers: nb(e.fichiers) },
      jours: { archives: nb(j.archives), octetsTotal: nb(j.octetsTotal), nouveaux: nb(j.nouveaux) },
      essai: es && typeof es.t === 'string' ? { t: es.t, ok: typeof es.ok === 'boolean' ? es.ok : null, raison: typeof es.raison === 'string' ? es.raison : null, fichiers: nb(es.fichiers) } : null,
      bucket: b.bucket && typeof b.bucket.nom === 'string' ? { nom: b.bucket.nom, copie: b.bucket.copie === true } : null
    };
  }

  // Ce qui ne va pas sur le serveur lui-même (disque, sauvegarde), du plus grave
  // au plus doux : repris à « À regarder », et résumé par /api/sante pour la
  // surveillance extérieure (workflow « Surveillance du serveur »).
  problemesServeur() {
    const p = [], pousser = (type, gravite, texte) => p.push({ type, gravite, texte });
    const d = this.disque();
    if (d && (d.libre < 1073741824 || d.part < 10)) {
      pousser('disque', d.libre < 314572800 ? 'urgente' : 'normale', `disque du serveur : ${Math.round(d.libre / 1048576)} Mo libres sur ${Math.round(d.total / 1073741824)} Go (${d.part} %)`);
    }
    const s = this.sauvegarde();
    if (s && s.illisible) pousser('sauvegarde', 'urgente', 'bilan de la sauvegarde illisible (etat-sauvegarde.json)');
    else if (s) {
      if (s.essai && s.essai.ok === false) pousser('sauvegarde', 'urgente', `la restauration essayée le ${s.essai.t.slice(0, 10)} a échoué (${s.essai.raison || 'raison inconnue'})`);
      if (s.ageH > 36) pousser('sauvegarde', 'normale', `dernière sauvegarde il y a ${Math.round(s.ageH)} h`);
      if (s.bucket && !s.bucket.copie) pousser('sauvegarde', 'normale', `copie de la sauvegarde dans le bucket ${s.bucket.nom} ratée`);
    }
    return p;
  }

  // La place sur le disque des données (et ce que l'historique y prend) : sous
  // 10 % ou 1 Go libres, « À regarder » le dit ; sous 300 Mo, c'est urgent
  // (le suivi complet s'arrête déjà de lui-même).
  disque() {
    const a = this.api;
    let d;
    try { d = fs.statfsSync(a.o.donnees); } catch (e) { return null; }
    const total = d.blocks * d.bsize, libre = d.bavail * d.bsize;
    return { total, libre, part: total ? Math.round((1000 * libre) / total) / 10 : null };
  }

  // Alertes proactives : ce que l'état général dit, sans ouvrir d'accès. Du
  // plus grave au plus doux ; la demande ouverte sur le socle, s'il y en a une.
  alertes(socles) {
    const a = this.api, maintenant = Date.now(), alertes = [];
    const veille = new Date(maintenant - 86400000).toISOString();
    const demandeOuverte = id => {
      if (!a.support) return null;
      const d = [...a.support.demandes.values()].find(x => x.socle === id && x.statut !== 'résolue');
      return d ? d.n : null;
    };
    for (const s of socles) {
      const pousser = (type, gravite, texte, depuis = null) => alertes.push({ socle: s.id, type, gravite, texte, depuis, demande: demandeOuverte(s.id), proprietaires: s.proprietaires.length });
      for (const [i, z] of s.zones.entries()) if (z.defaut) pousser('defaut', 'urgente', `zone ${i + 1} en défaut : ${typeof z.defaut === 'string' ? z.defaut : 'défaut'}`);
      if (s.maj && /echec|retour/.test(s.maj.etape || '')) pousser('maj', 'urgente', `mise à jour ${s.maj.etape} (${s.maj.version || '?'})`);
      if (!s.enLigne && !s.jamaisVu && s.proprietaires.length && s.vu && maintenant - Date.parse(s.vu) > 3600000) pousser('horsligne', 'normale', 'hors ligne depuis plus d\'une heure', s.vu);
      if (a.evenements) {
        // Borné par la veille : 50 lignes ne suffisaient pas quand d'autres événements s'intercalent.
        const reboots = a.evenements.lire(s.id, { depuis: veille, limite: 10000 }).filter(e => e.type === 'redemarrage').length;
        if (reboots >= 3) pousser('redemarrages', 'normale', `${reboots} redémarrages en 24 h`);
      }
      if (s.plantage) pousser('plantage', 'normale', 'un plantage attend d\'être lu (coredump)');
      if (s.enLigne && typeof s.rssi === 'number' && s.rssi && s.rssi < -80) pousser('signal', 'faible', `signal Wi-Fi faible (${s.rssi} dBm)`);
      const sante = (a.broker.flotte[s.id] || {}).sante || {};
      if (s.enLigne && typeof sante.heapMin === 'number' && sante.heapMin < 30000) pousser('memoire', 'faible', `mémoire au plus bas : ${Math.round(sante.heapMin / 1024)} Ko`);
    }
    // Ce qui glisse avant de tomber en panne (lib/tendances.js, recalculé toutes les demi-heures).
    if (a.tendances) {
      for (const s of socles) {
        for (const x of a.tendances.pour(s.id)) {
          alertes.push({ socle: s.id, type: x.type, gravite: x.gravite, texte: x.texte, depuis: null, demande: demandeOuverte(s.id), proprietaires: s.proprietaires.length, tendance: true });
        }
      }
    }
    for (const x of this.problemesServeur()) alertes.push({ socle: null, ...x, depuis: null, demande: null, proprietaires: 0 });
    const ordre = { urgente: 0, normale: 1, faible: 2 };
    return alertes.sort((x, y) => ordre[x.gravite] - ordre[y.gravite]);
  }

  // La chronologie d'un socle : tout ce que le serveur sait de lui, sans
  // plafond, du plus récent au plus ancien. Ce qu'il a vécu (en ligne,
  // redémarrages et ce qu'il faisait, coupures datées, plantages, défauts,
  // mises à jour), les commandes reçues et sa réponse, ce qu'on a fait sonner
  // chez ses propriétaires, les gestes du client, du support et du serveur,
  // les messages et notes des demandes, son dossier de fabrication.
  elementsChrono(id, { audit = null } = {}) {
    const a = this.api, elements = [];
    if (a.evenements) {
      for (const e of a.evenements.lire(id, { limite: Infinity })) {
        const { t, type, ...details } = e;
        elements.push({ t, source: SOURCE_EVENEMENT[type] || 'socle', type, qui: type === 'commande' ? details.qui || null : null, details });
      }
    }
    for (const e of audit || a.audit.lire({ limite: Infinity, filtre: x => x.cible === id })) {
      elements.push({ t: e.t, source: e.qui === 'titulaire' ? 'client' : (e.qui === 'serveur' ? 'serveur' : 'support'), type: e.action, qui: e.qui, details: e.details || null, audit: e.n });
    }
    if (a.support) {
      for (const d of a.support.demandes.values()) {
        if (d.socle !== id) continue;
        for (const m of d.messages) {
          elements.push({ t: m.t, source: m.de === 'client' ? 'client' : 'support', type: 'message', qui: m.qui || null, details: { demande: d.n, extrait: m.texte.slice(0, 200), longueur: m.texte.length } });
        }
        for (const n of d.notes) elements.push({ t: n.t, source: 'support', type: 'note', qui: n.qui || null, details: { demande: d.n, extrait: n.texte.slice(0, 200), longueur: n.texte.length } });
      }
    }
    if (a.atelier) {
      for (const l of a.atelier.dossierDe(id)) {
        const { t, genre, par, ...details } = l;
        if (!Number.isFinite(t)) continue;
        elements.push({ t: new Date(t).toISOString(), source: 'atelier', type: `atelier.${genre}`, qui: par || null, details });
      }
    }
    // Du plus récent au plus ancien ; à instant égal, toujours dans le même ordre.
    for (const e of elements) e.texte = JSON.stringify(e);
    elements.sort((x, y) => plusRecentDabord(x.t, y.t) || SOURCES.indexOf(x.source) - SOURCES.indexOf(y.source) || ordreOctets(x.texte, y.texte));
    return elements;
  }

  // Une page de la chronologie, filtrée par source, période et mots cherchés
  // (sans accents ni majuscules, tous les mots). `curseur` (« <instant>~<n> »)
  // reprend après la page précédente.
  chronologie(id, { curseur = null, depuis = null, jusqua = null, limite = 200, sources = null, q = '' } = {}) {
    const mots = pourChercher(q || '').split(/\s+/).filter(Boolean).slice(0, 8);
    const tout = this.elementsChrono(id).filter(e => (!sources || sources.has(e.source)) && (!depuis || e.t >= depuis) && (!jusqua || e.t <= jusqua)
      && (!mots.length || ((s) => mots.every(m => s.includes(m)))(pourChercher(`${e.texte} ${LIBELLES_CHRONO[e.type] || ''}`))));
    let debut = 0;
    const c = curseur ? CURSEUR.exec(curseur) : null;
    if (c) {
      debut = tout.findIndex(e => e.t <= c[1]);
      if (debut < 0) debut = tout.length;
      for (let k = +c[2]; k > 0 && debut < tout.length && tout[debut].t === c[1]; k--) debut++;
    }
    const page = tout.slice(debut, debut + limite);
    let suite = null;
    if (debut + page.length < tout.length && page.length) {
      const der = page[page.length - 1].t;
      let k = 0;
      for (let i = debut + page.length - 1; i >= 0 && tout[i].t === der; i--) k++;
      suite = `${der}~${k}`;
    }
    return { elements: page.map(({ texte, ...e }) => e), total: tout.length, suite };
  }

  // Ce que l'atelier sait du socle, pour la fiche de la console : où il en est,
  // son lot, ses contrôles, son rodage et son verdict, son dossier, et le lien
  // pour l'ouvrir dans la page Atelier.
  resumeAtelier(id) {
    const at = this.api.atelier;
    const s = at ? at.socle(id) : null;
    if (!s) return null;
    const lot = s.lot && at.d.lots[s.lot] ? at.d.lots[s.lot].nom || s.lot : s.lot || null;
    const dossier = at.dossierDe(id);
    const r = s.rodage && typeof s.rodage === 'object' ? s.rodage : null;
    return { etat: s.etat || null, etape: s.etape || null, lot, monte: s.cree || s.debut || null, maj: s.recu || null, par: s.par || null,
      controles: s.controles ? { t: s.controles.t || null, par: s.controles.par || null } : null,
      sortie: s.sortie ? { t: s.sortie.t || null, ok: s.sortie.ok === undefined ? null : s.sortie.ok, ecarts: Array.isArray(s.sortie.ecarts) ? s.sortie.ecarts.length : 0 } : null,
      rodage: r ? { debut: r.debut || null, fin: r.fin || null, verdict: r.verdict || null, incidents: Array.isArray(r.incidents) ? r.incidents.length : 0,
        rapport: r.rapport ? { problemes: r.rapport.problemes || [], couverture: r.rapport.couverture, zones: r.rapport.zones } : null } : null,
      echec: s.echec || null, dossier: dossier.length, derniere: dossier.length ? dossier[dossier.length - 1] : null,
      lien: at.alertes && at.alertes.lien ? `${at.alertes.lien}#${id}` : null };
  }

  // Chercher dans tout l'historique de tous les socles (même filtres que la
  // chronologie) : les lignes les plus récentes d'abord, et combien par socle.
  recherche(o) {
    const a = this.api;
    const auditParCible = new Map();
    for (const e of a.audit.lire({ limite: Infinity, filtre: x => /^terra[0-9A-Za-z]{6}$/.test(String(x.cible || '')) })) {
      if (!auditParCible.has(e.cible)) auditParCible.set(e.cible, []);
      auditParCible.get(e.cible).push(e);
    }
    const ids = new Set([...this.socles().map(s => s.id), ...auditParCible.keys()]);
    const tous = [], parSocle = {};
    const mots = pourChercher(o.q || '').split(/\s+/).filter(Boolean).slice(0, 8);
    for (const id of ids) {
      if (!mots.length && !o.sources) continue;        // rien à chercher : pas de liste de tout
      const idTrouve = mots.length && mots.every(m => pourChercher(id).includes(m));
      for (const e of this.elementsChrono(id, { audit: auditParCible.get(id) || [] })) {
        if ((o.sources && !o.sources.has(e.source)) || (o.depuis && e.t < o.depuis) || (o.jusqua && e.t > o.jusqua)) continue;
        if (mots.length && !idTrouve && !mots.every(m => pourChercher(`${e.texte} ${LIBELLES_CHRONO[e.type] || ''}`).includes(m))) continue;
        const ligne = { socle: id, ...e };
        delete ligne.texte;
        tous.push(ligne);
        parSocle[id] = (parSocle[id] || 0) + 1;
      }
    }
    tous.sort((x, y) => plusRecentDabord(x.t, y.t));
    return { resultats: tous.slice(0, o.limite), total: tous.length, parSocle };
  }

  // Les mises à jour de la flotte, version par version : qui y est, qui l'a
  // validée, qui a échoué ou est revenu en arrière (dernière étape vue pour
  // chaque socle), et quand.
  misesAJour() {
    const a = this.api, versions = new Map();
    const v = n => versions.get(n) || versions.set(n, { version: n, actuels: [], parSocle: new Map(), premiere: null, derniere: null }).get(n);
    for (const s of this.socles()) {
      if (s.version) v(s.version).actuels.push(s.id);
      if (!a.evenements) continue;
      for (const e of a.evenements.lire(s.id, { limite: Infinity }).reverse()) {
        if (e.type !== 'maj' || !e.version || e.version === '?') continue;
        const x = v(String(e.version).slice(0, 20));
        x.parSocle.set(s.id, { socle: s.id, etape: e.etape, t: e.t, detail: e.detail || null });
        if (!x.premiere || e.t < x.premiere) x.premiere = e.t;
        if (!x.derniere || e.t > x.derniere) x.derniere = e.t;
      }
    }
    // Six nombres par version (« 3.6 » vaut « 3.6.0 »), comparés dans l'ordre.
    const nombres = t => { const l = String(t).split(/[.-]/); return Array.from({ length: 6 }, (_, i) => parseInt(l[i], 10) || 0); };
    const comparer = (x, y) => { const p = nombres(x), q = nombres(y); for (let i = 0; i < 6; i++) if (p[i] !== q[i]) return p[i] - q[i]; return 0; };
    return [...versions.values()].sort((x, y) => comparer(y.version, x.version)).map(x => {
      const l = [...x.parSocle.values()];
      return { version: x.version, actuels: x.actuels, premiere: x.premiere, derniere: x.derniere,
        validees: l.filter(e => e.etape === 'validee'), enCours: l.filter(e => e.etape === 'en validation'),
        echecs: l.filter(e => e.etape === 'echec'), retours: l.filter(e => e.etape === 'retour arriere') };
    });
  }

  // Les paramètres d'une lecture de la chronologie, depuis l'adresse.
  optionsChrono(url) {
    const p = url.searchParams;
    const iso = v => { const ms = lireInstant(v, null); return ms === null ? null : new Date(ms).toISOString(); };
    const sources = new Set(String(p.get('sources') || '').split(',').filter(s => SOURCES.includes(s)));
    return { curseur: p.get('avant') || null, depuis: iso(p.get('depuis')), jusqua: iso(p.get('jusqua')),
      sources: sources.size ? sources : null, q: String(p.get('q') || '').slice(0, 200),
      limite: Math.min(2000, Math.max(1, parseInt(p.get('limite'), 10) || 200)) };
  }

  // La frise d'avant (fiche d'une demande, scripts) : les 400 lignes les plus récentes.
  frise(id) { return this.chronologie(id, { limite: 400 }); }

  // Les plantages lus au socle (cinq au plus) : chacun entre une fois à sa
  // chronologie, daté du dernier signe de vie, pour qu'aucun ne se perde
  // quand le socle en garde de plus récents.
  archiverPlantages(id, liste) {
    const a = this.api;
    if (!a.evenements || !Array.isArray(liste)) return 0;
    const connus = new Set(a.evenements.lire(id, { limite: Infinity }).filter(e => e.type === 'plantage').map(e => `${e.quand}|${e.code}|${e.resume}`));
    let n = 0;
    for (const p of liste) {
      if (!p || typeof p !== 'object' || !Number.isFinite(p.t) || p.t <= 0) continue;
      const d = { quand: new Date(p.t * 1000).toISOString(), marcheS: Number.isFinite(p.marche) ? p.marche : null, tasMin: Number.isFinite(p.tasMin) ? p.tasMin : null,
        etape: typeof p.etape === 'string' ? p.etape.slice(0, 60) : null, code: Number.isFinite(p.code) ? p.code : null,
        reset: typeof p.reset === 'string' ? p.reset.slice(0, 40) : null, resume: typeof p.resume === 'string' ? p.resume.slice(0, 300) : null,
        version: typeof p.version === 'string' ? p.version.slice(0, 20) : null };
      const cle = `${d.quand}|${d.code}|${d.resume}`;
      if (connus.has(cle)) continue;
      connus.add(cle);
      a.evenements.noter(id, 'plantage', d);
      n++;
    }
    return n;
  }

  // Tout ce que le serveur sait d'un socle, en un fichier NDJSON : une ligne
  // par élément, « partie » dit lequel. Fiche, santé, câblage vu, chronologie
  // complète, minutes de l'historique depuis la première, fiche, dossier et
  // rapport de rodage de l'atelier. Aucun secret : ni coffre, ni code, ni
  // mot de passe d'appareil.
  async exporterTout(res, id) {
    const a = this.api, b = a.broker;
    const maintenant = new Date();
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="socle-${id}-tout-${maintenant.toISOString().slice(0, 10)}.ndjson"` });
    let tampon = '';
    const ecrire = async o => {
      tampon += JSON.stringify(o) + '\n';
      if (tampon.length < 65536) return;
      const plein = !res.write(tampon);
      tampon = '';
      // Un client parti ne videra plus rien : sa fermeture finit l'attente aussi.
      if (plein) {
        await new Promise(r => {
          const suite = () => { res.off('drain', suite); res.off('close', suite); r(); };
          res.on('drain', suite);
          res.on('close', suite);
        });
      }
    };
    try {
      const detail = b.detailSocle(id);
      const jours = a.historique.jours(id);
      await ecrire({ partie: 'entete', id, genere: maintenant.toISOString(), serveur: a.o.version || null,
        parties: ['fiche', 'chronologie', 'minute', 'atelier', 'rodage'], colonnes: COLONNES, unite: 'centiemes de degre (températures et consignes), pour cent (demande, chauffe)' });
      await ecrire({ partie: 'fiche', ...this.ligneSocle(id), sante: detail ? detail.sante : null, etatsZones: detail ? detail.etatsZones : [],
        proprietaires: a.comptes.proprietaires(id).map(u => refCompte(u.login)), coffre: a.atelier && a.atelier.coffre ? a.atelier.coffre.resume(id) : null,
        suivi: a.suivi && a.suivi.estSuivi(id) ? a.suivi.config.socles[id] : null, historique: { jours: jours.length, premier: jours.length ? jours[0].jour : null, octets: a.historique.octets(id) } });
      for (const e of this.chronologie(id, { limite: Infinity }).elements.reverse()) await ecrire({ partie: 'chronologie', ...e });
      if (jours.length) {
        const de = Math.floor(Date.parse(jours[0].jour + 'T00:00:00Z') / 1000);
        for (const p of parMinute(a.historique.parcourir(id, de, Math.floor(maintenant.getTime() / 1000)))) {
          await ecrire({ partie: 'minute', p });
          if (res.destroyed) return;
        }
      }
      const fiche = a.atelier ? a.atelier.socle(id) : null;
      if (fiche) {
        // Déjà sans secret à l'écriture (atelier.js) ; retirés encore, au cas où.
        const sansSecrets = Object.fromEntries(Object.entries(fiche).filter(([k]) => !['code', 'web', 'ap', 'jeton', 'motDePasse', 'secrets'].includes(k)));
        await ecrire({ partie: 'atelier', fiche: sansSecrets, dossier: a.atelier.dossierDe(id) });
        const r = a.atelier.rapportRodage(fiche);
        if (r) await ecrire({ partie: 'rodage', ...r });
      }
      if (tampon) res.write(tampon);
      res.end();
    } catch (e) {
      a.o.journal(`export complet de ${id} interrompu (${e.message})`);
      res.destroy(e);
    }
  }

  // --- aiguillage -----------------------------------------------------------------------
  async traiter(req, res, methode, chemin, url, qui) {
    const a = this.api, c = a.comptes, b = a.broker;
    const lecture = qui.role === 'lecture';
    if (lecture && !permis(PERMIS_LECTURE, methode, chemin)) return a.json(res, 403, { erreur: 'jeton en lecture seule : cette adresse ne lui est pas ouverte', droits: 'lecture' });
    const autorise = lecture || qui.role === 'admin' || (qui.support && permis(PERMIS_SUPPORT, methode, chemin)) || (qui.atelier && permis(PERMIS_ATELIER, methode, chemin));
    if (!autorise) return a.json(res, 403, { erreur: 'réservé aux administrateurs', droits: 'admin' });
    if (chemin.startsWith('/api/admin/support/')) return a.routesSupport.equipe(req, res, methode, chemin, url, qui);
    if (chemin === '/api/admin/suivi' || chemin.startsWith('/api/admin/suivi/')) {
      return a.suivi ? a.suivi.traiter(a, req, res, methode, chemin, url, qui) : a.erreur(res, 404, 'suivi indisponible sur ce serveur');
    }

    if (methode === 'GET' && chemin === '/api/flotte') return a.json(res, 200, { socles: b.etatFlotte(), comptes: c.resume() });
    if (methode === 'GET' && chemin === '/api/admin/comptes') return a.json(res, 200, c.resume());
    if (methode === 'GET' && chemin === '/api/admin/moi') return a.json(res, 200, { qui: qui.qui, compte: qui.login, role: qui.role, version: a.o.version, email: !!a.courriel });
    if (methode === 'GET' && chemin === '/api/admin/tableau') return a.json(res, 200, this.tableau());

    // --- jetons d'API en lecture seule (administrateurs) ---
    if (chemin === '/api/admin/jetons') {
      if (methode === 'GET') return a.json(res, 200, { jetons: a.jetonsApi.lister() });
      if (methode === 'POST') {
        const d = await a.lireJson(req);
        const j = a.jetonsApi.creer({ nom: d.nom, jours: d.jours === undefined || d.jours === null || d.jours === '' ? null : Number(d.jours), par: qui.qui });
        this.noter(qui, 'jeton.cree', j.id, { nom: j.nom, expire: j.expire });
        return a.json(res, 201, j);
      }
    }
    const mJ = R_JETON.exec(chemin);
    if (mJ && methode === 'DELETE') {
      const j = a.jetonsApi.revoquer(mJ[1]);
      if (!j) return a.erreur(res, 404, 'jeton inconnu');
      this.noter(qui, 'jeton.revoque', j.id, { nom: j.nom });
      return a.json(res, 200, { ok: true });
    }

    // --- socles ---
    // Pour un jeton d'API : le nombre de propriétaires, pas leur adresse.
    if (methode === 'GET' && chemin === '/api/admin/socles') {
      return a.json(res, 200, { socles: lecture ? this.socles().map(s => ({ ...s, proprietaires: s.proprietaires.length })) : this.socles() });
    }
    if (methode === 'GET' && chemin === '/api/admin/recherche') {
      const o = this.optionsChrono(url);
      if (!o.q.trim() && !o.sources) return a.erreur(res, 400, 'q : les mots à chercher');
      return a.json(res, 200, this.recherche({ ...o, limite: Math.min(o.limite, 500) }));
    }
    if (methode === 'GET' && chemin === '/api/admin/mises-a-jour') return a.json(res, 200, { versions: this.misesAJour() });
    if (methode === 'GET' && chemin === '/api/admin/flotte/historique') {
      const depuis = lireInstant(url.searchParams.get('depuis'), Date.now() - 30 * 86400000);
      return a.json(res, 200, { points: a.flotteHistorique ? a.flotteHistorique.lire(depuis) : [] });
    }
    const mS = R_SOCLE.exec(chemin);
    if (mS) {
      const id = mS[1];
      if (!mS[2] && methode === 'GET') {
        const ligne = this.ligneSocle(id);
        if (ligne.jamaisVu && !ligne.appareil && !ligne.proprietaires.length) return a.erreur(res, 404, 'socle inconnu de ce serveur');
        const detail = b.detailSocle(id);
        return a.json(res, 200, { ...ligne, sante: detail ? detail.sante : null, etatsZones: detail ? detail.etatsZones : [],
          proprietairesDetail: c.proprietaires(id).map(u => ({ login: u.login, type: u.empreinte ? 'motdepasse' : 'email', admin: !!u.admin })),
          dernierPoint: a.historique.dernierPoint(id), journal: a.audit.lire({ limite: 50, filtre: e => e.cible === id }),
          acces: a.support ? a.support.vueAcces(id) : null,
          suivi: a.suivi && a.suivi.estSuivi(id) ? a.suivi.config.socles[id] : null,
          coffre: a.atelier && a.atelier.coffre ? a.atelier.coffre.resume(id) : null,
          rapatriement: a.rapatriement ? a.rapatriement.etat(id) : null,
          tendances: a.tendances ? a.tendances.aJour(id) : [],
          atelier: this.resumeAtelier(id),
          historique: { octets: a.historique.octets(id), jours: a.historique.jours(id).length },
          demandes: a.support ? [...a.support.demandes.values()].filter(d => d.socle === id).map(d => ({ n: d.n, statut: d.statut, gravite: d.gravite, cree: d.cree })) : [] });
      }
      if (mS[2] === '/historique' && methode === 'GET') {
        // Les mesures qui sortent en fichier (CSV, NDJSON) entrent au journal
        // d'audit, comme les autres exports (HX4) ; la courbe affichée, non.
        const format = url.searchParams.get('format');
        if (format === 'csv' || format === 'ndjson') this.noter(qui, 'socle.historique.export', id, { format });
        return a.repondreHistorique(res, id, url);
      }
      // Les plantages que le socle garde (firmware 3.6) : lus à la demande, sans code.
      if (mS[2] === '/plantages' && methode === 'GET') {
        let r;
        try { r = await b.commander(id, 'plantages', {}, 8000); } catch (e) { return a.erreur(res, 504, e.message); }
        if (!r || r.ok === false) return a.erreur(res, 502, (r && r.erreur) || 'le socle refuse');
        const plantages = Array.isArray(r.plantages) ? r.plantages : [];
        return a.json(res, 200, { id, plantages, archives: this.archiverPlantages(id, plantages) });
      }
      if (mS[2] === '/historique/rapatrier') {
        if (!a.rapatriement) return a.erreur(res, 404, 'rapatriement indisponible sur ce serveur');
        if (methode === 'GET') return a.json(res, 200, a.rapatriement.etat(id) || { etat: 'aucun' });
        if (methode === 'POST') {
          const t = a.rapatriement.lancer(id, { raison: 'console' });
          this.noter(qui, 'historique.rapatrier', id, null);
          return a.json(res, 202, t);
        }
      }
      // Les 400 plus récents, et « suite » s'il y en a d'autres (la chronologie les donne tous).
      if (mS[2] === '/frise' && methode === 'GET') { const f = this.frise(id); return a.json(res, 200, { id, frise: f.elements, suite: f.suite, acces: a.support ? a.support.vueAcces(id) : null }); }
      if (mS[2] === '/chronologie' && methode === 'GET') {
        const o = this.optionsChrono(url);
        if (lecture) o.sources = new Set([...(o.sources || SOURCES_LECTURE)].filter(s => SOURCES_LECTURE.includes(s)));
        if (o.curseur && !CURSEUR.test(o.curseur)) return a.erreur(res, 400, 'avant : « <instant ISO>~<n> », tel que rendu dans « suite »');
        if (url.searchParams.get('format') === 'ndjson') {
          // Toute la chronologie (filtres compris), du plus ancien au plus récent.
          const { elements } = this.chronologie(id, { ...o, curseur: null, limite: Infinity });
          this.noter(qui, 'socle.chronologie.export', id, { lignes: elements.length, ...(o.q ? { filtre: o.q } : {}) });
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store',
            'Content-Disposition': `attachment; filename="chronologie-${id}-${new Date().toISOString().slice(0, 10)}.ndjson"` });
          return res.end(elements.reverse().map(e => JSON.stringify(e)).join('\n') + (elements.length ? '\n' : ''));
        }
        return a.json(res, 200, { id, ...this.chronologie(id, o) });
      }
      if (mS[2] === '/tout' && methode === 'GET') {
        const ligne = this.ligneSocle(id);
        if (ligne.jamaisVu && !ligne.appareil && !ligne.proprietaires.length && !a.historique.jours(id).length) return a.erreur(res, 404, 'socle inconnu de ce serveur');
        this.noter(qui, 'socle.export', id, null);
        return this.exporterTout(res, id);
      }
      if (mS[2] && mS[2].startsWith('/proprietaires')) {
        if (methode === 'POST' && !mS[3]) {
          const d = await a.lireJson(req);
          if (!c.utilisateur(d.login)) return a.erreur(res, 404, 'compte inconnu');
          c.attribuerSocle(d.login, id);
          this.noter(qui, 'socle.rattacher', id, { compte: refCompte(d.login) });
          return a.json(res, 200, { ok: true, proprietaires: c.proprietaires(id).map(u => u.login) });
        }
        if (methode === 'DELETE' && mS[3]) {
          const login = decoder(mS[3]);
          if (!login || !c.utilisateur(login)) return a.erreur(res, 404, 'compte inconnu');
          c.retirerSocle(login, id);
          this.noter(qui, 'socle.detacher', id, { compte: refCompte(login) });
          return a.json(res, 200, { ok: true, proprietaires: c.proprietaires(id).map(u => u.login) });
        }
      }
      return a.erreur(res, 404, 'route inconnue');
    }

    // --- comptes d'appareil ---
    if (chemin === '/api/admin/appareils') {
      if (methode === 'GET') {
        return a.json(res, 200, { appareils: c.appareilsDetail().map(x => {
          const r = b.resumeSocle(x.id);
          return { ...x, vu: r ? r.vu : null, enLigne: r ? r.enLigne : false, version: r ? r.version : null, proprietaires: c.proprietaires(x.id).map(u => u.login) };
        }) });
      }
      if (methode === 'POST') {
        const d = await a.lireJson(req);
        // L'atelier crée (ou recrée) le compte d'un socle qu'il monte ; celui
        // d'un socle déjà chez un client ne se renouvelle que par un administrateur.
        if (qui.role !== 'admin' && c.proprietaires(String(d.id || '')).length) {
          return a.json(res, 403, { erreur: 'socle déjà rattaché à un client : son compte d\'appareil ne se renouvelle que par un administrateur', droits: 'admin' });
        }
        const existait = !!c.appareil(d.id);
        const r = c.ajouterAppareil(d.id, d.motDePasse);
        this.noter(qui, existait ? 'appareil.renouveler' : 'appareil.creer', r.id, d.motDePasse ? { motDePasse: 'fourni' } : null);
        return a.json(res, 201, r);
      }
    }
    const mA = R_APPAREIL.exec(chemin);
    if (mA) {
      const id = mA[1];
      if (!c.appareil(id)) return a.erreur(res, 404, 'compte d\'appareil inconnu');
      if (methode === 'POST' && mA[2]) {
        const r = c.renouvelerAppareil(id);
        this.noter(qui, 'appareil.renouveler', id, null);
        return a.json(res, 200, r);
      }
      if (methode === 'DELETE' && !mA[2]) {
        const d = await a.lireJson(req);
        if (String(d.confirmation || '').trim() !== id) return a.erreur(res, 400, `confirmation : taper « ${id} »`);
        const proprietaires = c.proprietaires(id).length;
        c.retirerAppareil(id);
        this.noter(qui, 'appareil.retirer', id, { proprietairesDetaches: proprietaires });
        return a.json(res, 200, { retire: true });
      }
      return a.erreur(res, 404, 'route inconnue');
    }

    // --- comptes utilisateur ---
    if (chemin === '/api/admin/utilisateurs') {
      if (methode === 'GET') return a.json(res, 200, { utilisateurs: c.utilisateursDetail() });
      if (methode === 'POST') {
        const d = await a.lireJson(req);
        const genere = !d.motDePasse;
        const mdp = genere ? Comptes.motDePasseAleatoire() : d.motDePasse;
        const u = c.ajouterUtilisateur(d.login, mdp, { admin: !!d.admin });
        this.noter(qui, 'compte.creer', refCompte(u.login), { admin: !!d.admin, motDePasse: genere ? 'tiré par la console' : 'fourni' });
        return a.json(res, 201, genere ? { login: u.login, motDePasse: mdp } : { login: u.login });
      }
    }
    const mU = R_UTILISATEUR.exec(chemin);
    if (mU) {
      const login = decoder(mU[1]);
      const u = login ? c.utilisateur(login) : null;
      if (!u) return a.erreur(res, 404, 'compte inconnu');
      const ref = refCompte(u.login), moiMeme = !!qui.login && qui.login.toLowerCase() === u.login.toLowerCase();
      const quoi = mU[2] || '';
      if (!quoi && methode === 'GET') {
        return a.json(res, 200, { ...c.detailUtilisateur(u.login), reference: ref,
          soclesDetail: u.socles.map(id => this.ligneSocle(id)), journal: a.audit.lire({ limite: 50, filtre: this.filtreCompte(u.login) }) });
      }
      if (!quoi && methode === 'DELETE') {
        const d = await a.lireJson(req);
        if (moiMeme) return a.erreur(res, 400, 'on n\'efface pas son propre compte depuis la console');
        if (String(d.confirmation || '').trim().toLowerCase() !== u.login.toLowerCase()) return a.erreur(res, 400, `confirmation : taper « ${u.login} »`);
        const nbSocles = u.socles.length;
        const r = c.supprimerUtilisateur(u.login);
        await a.apresEffacement(u.login, r.orphelins);
        this.noter(qui, 'compte.supprimer', ref, { socles: nbSocles, historiquesEffaces: r.orphelins.length });
        return a.json(res, 200, { ok: true, historiquesEffaces: r.orphelins.length });
      }
      if (quoi === '/admin' && methode === 'POST') {
        const d = await a.lireJson(req);
        if (moiMeme && !d.admin) return a.erreur(res, 400, 'on ne retire pas ses propres droits : demander à un autre administrateur');
        c.definirAdmin(u.login, !!d.admin);
        this.noter(qui, 'compte.admin', ref, { admin: !!d.admin });
        return a.json(res, 200, { ok: true, admin: !!d.admin });
      }
      if (quoi === '/support' && methode === 'POST') {
        const d = await a.lireJson(req);
        c.definirSupport(u.login, !!d.support);
        this.noter(qui, 'compte.support', ref, { support: !!d.support });
        return a.json(res, 200, { ok: true, support: !!d.support });
      }
      if (quoi === '/atelier' && methode === 'POST') {
        const d = await a.lireJson(req);
        c.definirAtelier(u.login, !!d.atelier);
        this.noter(qui, 'compte.atelier', ref, { atelier: !!d.atelier });
        return a.json(res, 200, { ok: true, atelier: !!d.atelier });
      }
      if (quoi === '/sessions/fermer' && methode === 'POST') {
        const n = c.fermerSessions(u.login);
        this.noter(qui, 'compte.sessions.fermer', ref, { sessions: n });
        return a.json(res, 200, { ok: true, fermees: n });
      }
      if (quoi === '/mot-de-passe' && methode === 'POST') {
        const mdp = c.reinitialiserMotDePasse(u.login);
        this.noter(qui, 'compte.motdepasse', ref, null);
        return a.json(res, 200, { motDePasse: mdp });
      }
      if (quoi === '/export' && methode === 'GET') {
        // Droit d'accès (RGPD, art. 15) exercé auprès de l'exploitant : le compte,
        // et ce que le journal dit de lui — sans nommer les membres de l'équipe.
        const journal = a.audit.lire({ limite: Infinity, filtre: this.filtreCompte(u.login) })   // tout : c'est un droit d'accès
          .map(e => ({ quand: e.t, par: e.qui === 'titulaire' ? 'titulaire' : 'exploitant', action: e.action, cible: e.cible, details: e.details }));
        this.noter(qui, 'compte.export', ref, null);
        res.setHeader('Content-Disposition', 'attachment; filename="terrariums-compte.json"');
        return a.json(res, 200, { ...a.exportCompte(u.login), journal });
      }
      if (quoi.startsWith('/socles')) {
        if (methode === 'POST' && !mU[3]) {
          const d = await a.lireJson(req);
          c.attribuerSocle(u.login, d.id);
          this.noter(qui, 'socle.rattacher', String(d.id), { compte: ref });
          return a.json(res, 200, { ok: true });
        }
        if (methode === 'DELETE' && mU[3]) {
          c.retirerSocle(u.login, mU[3]);
          this.noter(qui, 'socle.detacher', mU[3], { compte: ref });
          return a.json(res, 200, { ok: true });
        }
      }
      if (quoi.startsWith('/cles/') && methode === 'DELETE') {
        const cle = u.cles.find(x => x.id === mU[4]);
        if (!cle) return a.erreur(res, 404, 'clé d\'accès inconnue');
        c.retirerCle(u.login, cle.id);
        this.noter(qui, 'compte.cle.retirer', ref, { nom: cle.nom });
        return a.json(res, 200, { retiree: true });
      }
      return a.erreur(res, 404, 'route inconnue');
    }

    // --- rapports de diagnostic ---
    if (methode === 'GET' && chemin === '/api/admin/rapports') return a.json(res, 200, { rapports: this.rapports() });
    const mR = R_RAPPORT.exec(chemin);
    if (mR) {
      const nom = decoder(mR[1]);
      if (!nom || !NOM_RAPPORT.test(nom)) return a.erreur(res, 400, 'nom de rapport invalide');
      const fichier = path.join(a.dossierRapports, nom);
      if (!fs.existsSync(fichier)) return a.erreur(res, 404, 'rapport inconnu');
      if (methode === 'GET') {
        const texte = fs.readFileSync(fichier, 'utf8');
        this.noter(qui, 'rapport.lire', nom, null);
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': 'default-src \'none\'; sandbox',
          'Content-Disposition': `inline; filename="${nom}"` });
        return res.end(texte);
      }
      if (methode === 'DELETE') {
        fs.unlinkSync(fichier);
        this.noter(qui, 'rapport.supprimer', nom, null);
        return a.json(res, 200, { supprime: true });
      }
    }

    // --- journal d'audit ---
    if (methode === 'GET' && (chemin === '/api/admin/audit' || chemin === '/api/admin/audit/export')) {
      const cible = url.searchParams.get('cible'), compte = url.searchParams.get('compte');
      const fc = compte ? this.filtreCompte(compte) : null;
      const filtre = cible || fc ? (e => (!cible || e.cible === cible) && (!fc || fc(e))) : null;
      if (chemin === '/api/admin/audit/export') {
        const lignes = a.audit.lire({ limite: Infinity, filtre }).reverse();
        this.noter(qui, 'audit.export', cible || (compte ? refCompte(compte) : null), { lignes: lignes.length });
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store',
          'Content-Disposition': 'attachment; filename="terrariums-audit.ndjson"' });
        return res.end(lignes.map(l => JSON.stringify(l)).join('\n') + (lignes.length ? '\n' : ''));
      }
      const limite = Math.min(1000, Math.max(1, parseInt(url.searchParams.get('limite') || '200', 10) || 200));
      return a.json(res, 200, { entrees: a.audit.lire({ limite, filtre }), verification: a.audit.verifier() });
    }

    return a.erreur(res, 404, 'route inconnue');
  }
}

module.exports = { Admin, NOM_RAPPORT };
