/* =============================================================================
   Atelier : monter des socles en série, du flashage à l'étiquette.
   -----------------------------------------------------------------------------
   Cinq étapes par socle, suivies dans un registre gardé par ce navigateur :

     1. Console (USB, 12 V débranché) : une carte vierge, ou en retard sur le
        firmware publié, le reçoit d'abord (le moteur d'ESP Web Tools, sur le
        même port, suivi dans la fiche) ; puis identité et code d'appairage (« jeton »), version,
        auto-test usine, mot de passe de la page locale tiré ici et donné au
        socle, Wi-Fi du banc, liaison MQTT (compte d'appareil créé sur le
        serveur Terrariums, ou broker de l'atelier).
     2. Sondes (12 V, sur le banc, par le broker) : chaque sonde serrée dans la
        main est liée à sa zone (« identifier »).
     3. Chauffe : essai de chaque tapis, verdict du socle (« essai »).
     4. Rodage : le socle tourne seul ; l'atelier note redémarrages, défauts et
        coupures, et conclut sur sa durée de fonctionnement sans interruption.
     5. Étiquette : un socle en firmware 3.5.1 resté sur le banc s'y prépare
        par le réseau (action « expedier » : Wi-Fi du banc oublié, historique
        vidé ; il affiche « Pret a expedier » et sa référence jusqu'à son
        débranchement, l'étiquette va sur celui qui l'affiche) ; sinon par
        l'USB, qui relit l'identité. Un prototype (firmware 3.6) peut partir
        en suivi rapproché : un relevé toutes les 5 secondes, que le serveur
        garde. L'étiquette s'imprime ; à l'expédition, le code et le mot de
        passe sont effacés de ce navigateur — ils ne sont plus que sur
        l'étiquette.

   USB et 12 V ne sont jamais branchés ensemble : la console ne sert qu'aux
   étapes 1 et 5, le banc (MQTT) aux étapes 2 à 4 (et 5 depuis la 3.5.1). Sans liaison, les étapes 2
   à 4 se font sur la page locale du socle et l'opérateur les valide ici.

   Le serveur Terrariums est celui du déploiement (balise terrarium-serveur).
   L'atelier s'y connecte avec un compte de l'équipe — administrateur ou rôle
   « atelier » (code reçu par e-mail, session gardée dans ce navigateur) — ou,
   à défaut, le jeton d'administration. Connecté, le registre est partagé :
   tous les postes voient les mêmes socles, le Wi-Fi du banc se saisit une fois
   pour tout l'atelier, et le serveur surveille lui-même les rodages des socles
   qui lui sont reliés (page fermée ou non), puis prévient l'équipe. Le code
   d'appairage et le mot de passe de la page locale ne quittent jamais le poste
   qui a monté le socle (un autre poste les reprend par l'USB).

   Un socle déjà réglé n'a pas à repasser par l'USB : monté ici ou ailleurs,
   réparé, de retour, il rejoint le serveur (ou le broker) dès qu'on rebranche
   son 12 V. L'atelier voit ces socles en ligne qu'il ne suit pas (le serveur
   les lui liste, le broker de l'atelier les lui montre) et les reprend d'un
   bouton aux essais de chauffe, puis au rodage — aux sondes d'abord si une
   zone n'a pas de mesure. Les commandes restent signées par le code
   d'appairage : absent de ce poste, il se tape une fois (étiquette) et le
   socle le vérifie ; sans lui, le rodage seul reste possible, puisqu'il ne
   fait qu'observer. Un socle repris qui était en service repart tel quel à
   la fin du contrôle : rien ne lui fait oublier son Wi-Fi.

   Automatismes : une carte branchée lance l'étape qui l'attend (1, ou 5 pour
   un socle prêt) ; la première fois, le socle propose les réseaux Wi-Fi qu'il
   capte (Improv série) ; la zone 1 reconnue, la zone 2 s'identifie aussitôt ;
   l'étiquette s'imprime dès qu'elle est prête.

   Tout ce qui prend du temps a sa barre de progression : installation du
   firmware (part écrite, temps restant), vérifications de la console (durées
   attendues), arrivée du socle sur le banc, identification des sondes (ce que
   la sonde serrée a pris), essais de chauffe (ce que la sonde a gagné),
   rodage. Une attente plus longue que d'habitude le dit, avec la piste à
   suivre : l'opérateur voit toujours si ça avance.

   Le DOM est écrit élément par élément (pas d'innerHTML) : la politique de
   sécurité du site exige les Trusted Types, et rien de ce qui vient de la
   console ou du broker n'est interprété comme du HTML.
   ============================================================================= */
(function () {
  'use strict';

  const CLE = 'terrarium.atelier.v1';
  const CLE_SECRETS = 'terrarium.atelier.secrets';     // sessionStorage : jusqu'à la fermeture de l'onglet
  const CLE_SESSION = 'terrarium.atelier.session';     // localStorage : compte administrateur connecté (session de 30 jours glissants)
  const CLE_MEMO = 'terrarium.atelier.memo';           // localStorage : ce que l'opérateur fait retenir (mot de passe du Wi-Fi du banc)
  // Fenêtre d'installation d'ESP Web Tools, copie servie par le site
  // (app/installateur/) : outils/verifier-installateur.js contrôle que ce
  // fichier existe.
  const DIALOGUE_INSTALLATION = './installateur/install-dialog-im156JnI.js';
  const MANIFESTE_FIRMWARE = 'firmware/manifest.json';
  const ALPHABET_MDP = 'abcdefghjkmnpqrstuvwxyz23456789';  // ni i, l, o, 0, 1 : lisible sur une étiquette
  const NB_ZONES = 2;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const LIGNE_MAX = 118;                               // tampon de la console du socle : 120 caractères
  const delais = { reponse: 10000, sondage: 2000, essai: 3000, rodageVerif: 30000, identite: 2500, essaisIdentite: 5,
    synchro: 15000, envoi: 400, enchainement: 1500, scan: 10000, branchement: 800, finInstallation: 5000, routeAbsente: 300000, sortie: 20000 };
  // Durée habituelle de chaque vérification des procédures USB (ms) : la barre
  // d'une procédure les additionne, et le temps écoulé fait avancer celle en
  // cours sans jamais passer 95 % avant la réponse réelle.
  const DUREES = { identite: 6000, firmware: 120000, reseau: 10000, usine: 32000, web: 3000, wifi: 15000, liaison: 4000,
    broker: 3000, historique: 3000, expedier: 8000, sortie: 4000 };
  // Ce qui, sans nouvelle, devient suspect (ms) : au-delà, la barre le dit.
  const SILENCES = { connexion: 30000, preparation: 30000, effacement: 60000, ecriture: 20000, redemarrage: 15000 };
  // Seuils du firmware, pour mesurer l'avancement : IDENT_ECART (liaisons.h),
  // ESSAI_HAUSSE (essai.h), IDENTIFICATION_S (sondes.h) et ESSAI_MS (essai.h).
  // test-atelier.js vérifie qu'ils concordent avec le firmware.
  const IDENT_ECART = 1.0, ESSAI_HAUSSE = 0.5, IDENTIFICATION_MS = 120000, ESSAI_MAX_MS = 600000;
  const ATTENTE_BANC_MS = 60000;                       // le socle rejoint le banc en une minute au plus
  const ID_SOCLE = /^terra[0-9A-Za-z]{6}$/;
  const PROTO_SIGNE = 4;                               // commandes signées : le code d'appairage ne circule pas
  // Essai « banc » (sans regarder l'heure) et verdict en nombres : essai.cpp, à partir de ce firmware.
  const VERSION_BANC = '3.6.0';
  // Dispersion d'un lot : il faut au moins LOT_MIN autres socles pour comparer ;
  // une pente hors de [60 %, 160 %] de leur médiane se signale.
  const LOT_MIN = 4, LOT_BAS = 0.6, LOT_HAUT = 1.6;
  const BORNES = ['RX2 (GPIO16)', 'TX2 (GPIO17)'];      // la borne de commande du tapis de chaque zone
  const ENTRETIEN_MAX_MIN = 240;                       // la plus longue suspension de chauffe que le socle accepte
  // Réglages d'usine du firmware (controle.cpp, reglages.cpp) : ce que le
  // contrôle de sortie attend d'un socle qui part.
  const USINE = { zones: [{ jour: 32, nuit: 26 }, { jour: 28, nuit: 24 }], bande: 2, max: 40, rampe: 45, debutJour: 480, debutNuit: 1200,
    amperes: 3, watts: 20, volts: 12 };
  // Ce que le logiciel ne voit pas (docs/securite.md) : l'opérateur le coche
  // avant que le 12 V n'arrive sur le socle.
  const CONTROLES = [
    ['fusible', 'Fusible 3 A rapide sur le 12 V'],
    ['bilames', 'Un bilame 70 °C en série avec chaque tapis'],
    ['thermofusibles', 'Thermofusible collé sur chaque plaque, en série avec le 12 V'],
    ['masse', 'Masse en étoile : toutes les masses au même bornier'],
    ['cinqvolts', 'Convertisseur mesuré à 5,00 V à vide'],
    ['borniers', 'Borniers serrés, chaque fil tiré à la main'],
    ['courtcircuit', 'Pas de court-circuit entre 12 V et masse (ohmmètre, hors tension)']
  ];
  const $ = s => document.querySelector(s);
  const lireJson = (stockage, cle) => { try { return JSON.parse(stockage.getItem(cle) || 'null'); } catch (e) { return null; } };
  const ecrireJson = (stockage, cle, v) => { try { if (v) stockage.setItem(cle, JSON.stringify(v)); else stockage.removeItem(cle); } catch (e) { /* stockage refusé */ } };
  // Serveur Terrariums fixé au déploiement (balise vide dans le dépôt).
  const serveurDeploye = (() => {
    const m = document.querySelector('meta[name="terrarium-serveur"]');
    try { const u = new URL((m && m.getAttribute('content') || '').trim()); return u.protocol === 'https:' ? u.origin : ''; }
    catch (e) { return ''; }
  })();

  // ------------------------------------------------------------------ outils
  /** Crée un élément : h('p', { class: 'aide' }, 'texte', autreElement) — attributs toujours donnés. */
  function h(tag, attrs, ...enfants) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === false || v === null || v === undefined) continue;
      el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const e of enfants.flat(Infinity)) if (e !== null && e !== undefined && e !== false) el.append(e instanceof Node ? e : String(e));
    return el;
  }
  const Node = window.Node;
  function s(tag, attrs, ...enfants) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    for (const e of enfants) if (e !== null && e !== undefined && e !== false) el.append(e instanceof Node ? e : String(e));
    return el;
  }
  const attendre = ms => new Promise(r => setTimeout(r, ms));
  // Une promesse dont l'échec est déjà dit ailleurs, ou sans conséquence (un
  // tour de synchronisation qui recommencera) ; et celle dont l'échec se dit.
  const sansSuite = () => {};
  const direErreur = err => message(err.message || String(err), true);
  const deux = n => String(n).padStart(2, '0');
  function dateCourte(t) {
    if (!t) return '';
    const d = new Date(t);
    return `${deux(d.getDate())}/${deux(d.getMonth() + 1)} ${deux(d.getHours())}:${deux(d.getMinutes())}`;
  }
  function duree(ms) {
    const m = Math.max(0, Math.round(ms / 60000));
    if (m < 60) return `${m} min`;
    const hh = Math.floor(m / 60), mm = m % 60;
    return mm ? `${hh} h ${deux(mm)}` : `${hh} h`;
  }
  function secondes(n) { n = Math.max(0, Math.round(n)); return n >= 60 ? `${Math.floor(n / 60)} min ${deux(n % 60)} s` : `${n} s`; }

  let minuteurMessage = 0;
  function message(texte, erreur = false) {
    const m = $('#message');
    m.textContent = texte;
    m.classList.toggle('erreur', !!erreur);
    m.hidden = false;
    requestAnimationFrame(() => m.classList.add('visible'));
    clearTimeout(minuteurMessage);
    minuteurMessage = setTimeout(() => { m.classList.remove('visible'); setTimeout(() => { m.hidden = true; }, 250); }, erreur ? 7000 : 3500);
  }

  // Mot de passe de la page locale : 12 caractères tirés par le générateur
  // cryptographique, sans biais (un octet ≥ 248 est retiré : 248 = 8 × 31).
  function motDePasse() {
    let r = '';
    while (r.length < 12) {
      const o = crypto.getRandomValues(new Uint8Array(24));
      for (const b of o) if (b < 248 && r.length < 12) r += ALPHABET_MDP[b % 31];
    }
    return r;
  }

  // ---------------------------------------------------------------- registre
  function reglagesParDefaut() {
    return {
      urlApp: new URL('./', location.href).href,
      ssid: '',
      liaison: serveurDeploye ? 'serveur' : 'aucune',
      serveur: { url: serveurDeploye, hote: '', port: 8883, ws: '' },
      broker: { ws: '', hote: '', port: 8883, prefixe: 'terrarium', utilisateur: '', oublier: true },
      rodageH: 24,
      sansRodage: false,         // après les essais, directement à l'étiquette
      auto: true,                // une carte branchée lance l'étape qui l'attend
      penteMin: 0,               // essai de chauffe : °C par minute au moins ; 0 : le verdict du socle suffit
      // Rodage jugé sur les mesures que garde le serveur : consigne tenue à
      // ±tolérance tant de % du temps, dépassement, mesures reçues, montée.
      // Par défaut, l'exigence du banc de précision : 95 % du temps à
      // ±0,5 °C, 1 °C de dépassement au plus.
      rodageSeuils: { tolerance: 0.5, dansTolerance: 95, depassement: 1, couverture: 95, miseEnTemperatureMin: 90 },
      rodageSuivi: true,         // suivi rapproché (firmware 3.6) pendant le rodage : le serveur garde tout
      // Étiquette : rouleau de 62 mm (ou feuille A4 à découper), deux exemplaires
      // (sous le socle et sur la boîte). Plaque signalétique : imprimée quand
      // le fabricant et son adresse sont renseignés.
      etiquette: { largeurMm: 62, a4: false, exemplaires: 2, marque: 'Exotic World', produit: 'Socle chauffant', aide: '',
        plaque: false, fabricant: '', adresse: '', email: '', modele: 'Socle chauffant 2 zones' }
    };
  }
  function nouveauLot() {
    const d = new Date();
    return { id: 'lot-' + Date.now().toString(36), nom: `Lot du ${deux(d.getDate())}/${deux(d.getMonth() + 1)}/${d.getFullYear()}`, cree: Date.now() };
  }
  function charger() {
    let r = null;
    try { r = JSON.parse(localStorage.getItem(CLE) || 'null'); } catch (e) { r = null; }
    if (!r || r.v !== 1) r = { v: 1 };
    // Un registre incomplet (écrit par une version d'avant, ou à la main) est
    // complété : sans liste de socles, la page ne s'affichait plus du tout.
    if (!Array.isArray(r.lots)) r.lots = [];
    if (!r.socles || typeof r.socles !== 'object') r.socles = {};
    const d = reglagesParDefaut(), lu = r.reglages || {};
    // Les anciens seuils par défaut (±1 °C 90 % du temps, 1,5 °C de dépassement),
    // gardés tels quels en enregistrant d'autres réglages : remplacés par ceux
    // du banc de précision. Des seuils choisis autrement restent ceux de l'atelier.
    const anciens = lu.rodageSeuils && lu.rodageSeuils.tolerance === 1 && lu.rodageSeuils.dansTolerance === 90 && lu.rodageSeuils.depassement === 1.5;
    const seuilsLus = anciens ? { ...lu.rodageSeuils, tolerance: d.rodageSeuils.tolerance, dansTolerance: d.rodageSeuils.dansTolerance, depassement: d.rodageSeuils.depassement } : lu.rodageSeuils;
    r.reglages = { ...d, ...lu, serveur: { ...d.serveur, ...lu.serveur }, broker: { ...d.broker, ...lu.broker },
      etiquette: { ...d.etiquette, ...lu.etiquette }, rodageSeuils: { ...d.rodageSeuils, ...seuilsLus } };
    // Un atelier ouvert avant que le déploiement fixe le serveur, et encore
    // jamais servi : il prend le serveur du déploiement.
    if (serveurDeploye && !r.reglages.serveur.url) {
      r.reglages.serveur.url = serveurDeploye;
      if (r.reglages.liaison === 'aucune' && !Object.keys(r.socles).length && !r.reglages.ssid) r.reglages.liaison = 'serveur';
    }
    if (!r.lots.length) { const lot = nouveauLot(); r.lots.push(lot); r.lotCourant = lot.id; }
    if (!r.lots.some(l => l.id === r.lotCourant)) r.lotCourant = r.lots[r.lots.length - 1].id;
    // Socles en ligne que ce poste ne veut plus voir proposés (un socle en service chez soi).
    r.ignores = Array.isArray(r.ignores) ? r.ignores.filter(x => ID_SOCLE.test(x)) : [];
    return r;
  }
  const reg = charger();
  function ecrireLocal() {
    try { localStorage.setItem(CLE, JSON.stringify(reg)); }
    catch (e) { message('Registre non enregistré : stockage du navigateur plein ou refusé.', true); }
  }
  // Chaque changement est gardé ici, puis envoyé au registre partagé.
  function sauver() { ecrireLocal(); planifierSynchro(); }
  let secrets = {};
  try { secrets = JSON.parse(sessionStorage.getItem(CLE_SECRETS) || '{}') || {}; } catch (e) { secrets = {}; }
  function sauverSecrets() { try { sessionStorage.setItem(CLE_SECRETS, JSON.stringify(secrets)); } catch (e) { /* onglet sans stockage */ } }
  // Ce que l'opérateur a fait retenir sur cet ordinateur.
  const memo = lireJson(localStorage, CLE_MEMO) || {};
  if (!secrets.wifiMdp && memo.wifiMdp) secrets.wifiMdp = memo.wifiMdp;
  // Compte de l'atelier connecté : { serveur (origine), login, jeton, admin }.
  // Son jeton de session ouvre le registre partagé, la création des comptes
  // d'appareil et le broker du serveur (identifiant : l'adresse e-mail), comme
  // le jeton d'administration.
  let session = lireJson(localStorage, CLE_SESSION);
  const origineDe = url => { try { return new URL(url).origin; } catch (e) { return ''; } };
  function sessionValide() {
    const r = reg.reglages;
    return session && session.jeton && r.liaison === 'serveur' && session.serveur === origineDe(r.serveur.url) ? session : null;
  }
  // Ce qui authentifie l'atelier auprès du serveur : le compte, sinon le jeton.
  function authServeur() { const s = sessionValide(); return s ? s.jeton : (secrets.adminJeton || ''); }
  function oublierSession(texte) {
    session = null;
    ecrireJson(localStorage, CLE_SESSION, null);
    relierBanc();
    if (texte) message(texte, true);
  }

  function socle(id) { return reg.socles[id] || null; }
  function noter(rec, texte) {
    rec.journal = rec.journal || [];
    rec.journal.push({ t: Date.now(), texte });
    if (rec.journal.length > 200) rec.journal.splice(0, rec.journal.length - 200);
    rec.maj = Date.now();
  }
  function obtenirSocle(id) {
    let rec = socle(id);
    if (!rec) {
      rec = reg.socles[id] = { id, lot: reg.lotCourant, cree: Date.now(), maj: Date.now(), etape: 1, etat: 'actif', echec: null,
        sondes: [], chauffe: [], rodage: null, expedition: null, journal: [] };
      noter(rec, 'Socle enregistré');
    }
    return rec;
  }
  function echouer(rec, etape, texte) {
    rec.echec = { etape, texte, t: Date.now() };
    noter(rec, `Étape ${etape} : ${texte}`);
    sauver();
    invalider();
  }

  // ------------------------------------------------------- registre partagé
  // Connecté au serveur avec un compte de l'atelier (ou le jeton), le registre
  // vit aussi sur le serveur : on relit ce qui a changé depuis la dernière
  // révision vue, on envoie les fiches changées ici en disant de quelle
  // révision elles partent. Une fiche changée entre-temps ailleurs (autre
  // poste, ou le serveur pendant un rodage) est reprise telle qu'il l'a.
  // Ne partent jamais : le code d'appairage et le mot de passe de la page
  // locale (ils restent sur ce poste), ni ce que ce poste note pour lui.
  // panne : pourquoi la dernière écriture n'est pas passée ('' quand tout va).
  const partage = { actif: false, rev: 0, enCours: false, relancer: false, minuteur: 0, wifi: undefined, moi: null, vu: 0, panne: '', coffre: {} };
  const CHAMPS_LOCAUX = ['code', 'web', 'ap', 'rev', 'par', 'recu', '_sync', '_coffre'];
  function publique(rec) {
    const p = {};
    for (const [k, v] of Object.entries(rec)) if (!CHAMPS_LOCAUX.includes(k)) p[k] = v;
    return p;
  }
  // Empreinte d'une fiche (cyrb53) : dit si elle a changé depuis son dernier envoi.
  function empreinte(texte) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < texte.length; i++) {
      const c = texte.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  const signature = rec => empreinte(JSON.stringify(publique(rec)));
  const changeIci = rec => rec._sync !== signature(rec);
  // La fiche du serveur remplace la nôtre ; nos secrets restent.
  function adopter(f) {
    const local = reg.socles[f.id];
    const rec = { ...f };
    if (local && local.code) rec.code = local.code;
    if (local && local.web) rec.web = local.web;
    if (local && local.ap) rec.ap = local.ap;
    rec._sync = signature(rec);
    reg.socles[f.id] = rec;
    return rec;
  }
  const serveurRegistre = () => (reg.reglages.liaison === 'serveur' && reg.reglages.serveur.url ? origineDe(reg.reglages.serveur.url) : '');
  // Ce que ce poste sait des secrets d'un socle, au format du coffre.
  function secretsDe(rec) {
    const s = {};
    if (rec.code) s.code = String(rec.code).replace(/[^0-9A-Za-z]/g, '');
    if (rec.web && rec.web.motDePasse) s.web = { utilisateur: rec.web.utilisateur || 'admin', motDePasse: rec.web.motDePasse };
    if (rec.ap && rec.ap.motDePasse) s.ap = { ssid: rec.ap.ssid, motDePasse: rec.ap.motDePasse };
    return Object.keys(s).length ? s : null;
  }
  const auCoffre = id => partage.actif && partage.coffre && partage.coffre[id] ? partage.coffre[id] : null;
  // Monté sur un autre poste : ses secrets reviennent du coffre (lecture tracée).
  async function reprendreDuCoffre(rec) {
    const r = await appelServeur(serveurRegistre(), `/api/atelier/socles/${rec.id}/secrets`, { jeton: authServeur() });
    if (!r.ok || !r.d.secrets) throw new Error(`Coffre du serveur : ${r.d.erreur || `HTTP ${r.status}`}.`);
    const s = r.d.secrets, repris = [];                  // le code, ce poste l'a déjà (relu, ou vérifié par le socle)
    if (s.web && !rec.web) { rec.web = s.web; repris.push('page locale'); }
    if (s.ap && !rec.ap) { rec.ap = s.ap; repris.push('Wi-Fi d\'installation'); }
    if (s.illisibles && s.illisibles.length) message(`${rec.id} : au coffre mais illisible (${s.illisibles.join(', ')}) : jeton d'administration changé depuis.`, true);
    if (!repris.length) return false;
    rec._coffre = empreinte(JSON.stringify(secretsDe(rec)));
    noter(rec, `Repris du coffre du serveur : ${repris.join(', ')}`);
    sauver();
    return true;
  }
  // Le code repris du coffre est d'abord vérifié par le socle, comme un code tapé.
  async function reprendreCodeDuCoffre(rec) {
    if (rec.code) {
      if (!await reprendreDuCoffre(rec)) message(`${rec.id} : rien de plus au coffre.`);
      else message(`${rec.id} : repris du coffre du serveur.`);
      invalider();
      return;
    }
    const r = await appelServeur(serveurRegistre(), `/api/atelier/socles/${rec.id}/secrets`, { jeton: authServeur() });
    if (!r.ok || !r.d.secrets) throw new Error(`Coffre du serveur : ${r.d.erreur || `HTTP ${r.status}`}.`);
    const s = r.d.secrets;
    if (s.web && !rec.web) rec.web = s.web;
    if (s.ap && !rec.ap) rec.ap = s.ap;
    if (!s.code) { sauver(); invalider(); throw new Error(s.illisibles && s.illisibles.includes('code') ? 'Coffre : code illisible (jeton d\'administration changé depuis).' : 'Le coffre n\'a pas son code d\'appairage.'); }
    noter(rec, 'Code d\'appairage repris du coffre du serveur');
    await validerCode(rec, s.code);
  }
  async function garderAuCoffre(rec, garder) {
    const r = await appelServeur(serveurRegistre(), `/api/atelier/socles/${rec.id}/secrets`, { methode: 'PUT', corps: { garder }, jeton: authServeur() });
    if (!r.ok) throw new Error(`Coffre du serveur : ${r.d.erreur || `HTTP ${r.status}`}.`);
    partage.coffre[rec.id] = r.d.coffre;
    noter(rec, garder ? 'Prototype de l\'équipe : mots de passe gardés au coffre après l\'expédition' : 'Mots de passe effacés du coffre à l\'expédition');
    sauver();
    invalider();
  }
  // Le serveur surveille lui-même le rodage des socles qui lui sont reliés —
  // de ceux dont il a reçu la fiche. Tant que les écritures ne passent pas
  // (serveur d'avant, réseau), c'est cette page qui note et qui conclut : un
  // rodage que personne ne suit ne finirait jamais.
  const surveilleParServeur = rec => partage.actif && rec.liaison === 'serveur' && !!rec.rev && !partage.panne;
  // Une écriture refusée ou perdue : dite une fois, et quand elle revient.
  function etatEcritures(panne) {
    const avant = partage.panne;
    partage.panne = panne || '';
    if (partage.panne && !avant) message(`Registre partagé : le serveur ne prend pas les écritures (${partage.panne}). Cette page suit les rodages elle-même : garde-la ouverte.`, true);
    else if (!partage.panne && avant) message('Registre partagé : les écritures passent de nouveau.');
    if (!!partage.panne !== !!avant) { invalider(); montrerPartage(); }
  }
  function planifierSynchro(delai = delais.envoi) {
    if (!serveurRegistre() || !authServeur()) return;
    clearTimeout(partage.minuteur);
    partage.minuteur = setTimeout(() => { synchroniser().catch(sansSuite); }, delai);
  }
  async function synchroniser() {
    const base = serveurRegistre(), jeton = authServeur();
    if (!base || !jeton) { partage.actif = false; return false; }
    if (partage.enCours) { partage.relancer = true; return false; }
    partage.enCours = true;
    let change = false;
    try {
      // 1. Ce qui a changé ailleurs.
      const r = await appelServeur(base, `/api/atelier/registre?depuis=${partage.actif ? partage.rev : 0}`, { jeton });
      if (r.status === 404 || r.status === 401 || r.status === 403) {
        // Serveur d'avant le registre partagé, ou compte sans les droits : registre de ce poste seul.
        partage.actif = false;
        if (r.status !== 404 && sessionValide()) verifierSession();
        return false;
      }
      if (!r.ok) return false;
      const dejaActif = partage.actif;
      partage.actif = true;
      partage.vu = Date.now();
      for (const f of r.d.socles || []) {
        const l = reg.socles[f.id];
        if (!l || (!changeIci(l) && (f.rev || 0) > (l.rev || 0))) { adopter(f); change = true; }
      }
      for (const l of r.d.lots || []) {
        const x = reg.lots.find(y => y.id === l.id);
        if (x) { x.nom = l.nom; x.rev = l.rev; } else { reg.lots.push({ id: l.id, nom: l.nom, cree: l.cree, rev: l.rev }); change = true; }
      }
      reg.lots.sort((x, y) => (x.cree || 0) - (y.cree || 0));
      // Premier contact d'un poste neuf : le lot qu'il s'était créé tout seul,
      // jamais servi, s'efface devant ceux de l'atelier.
      if (!dejaActif && (r.d.lots || []).length) {
        const servis = new Set(Object.values(reg.socles).map(x => x.lot));
        reg.lots = reg.lots.filter(l => l.rev || servis.has(l.id));
        if (!reg.lots.some(l => l.id === reg.lotCourant) && reg.lots.length) reg.lotCourant = reg.lots[reg.lots.length - 1].id;
        change = true;
      }
      if (r.d.moi) partage.moi = r.d.moi;
      if (r.d.coffre && typeof r.d.coffre === 'object') { if (JSON.stringify(r.d.coffre) !== JSON.stringify(partage.coffre)) change = true; partage.coffre = r.d.coffre; }
      partage.rev = Math.max(partage.rev, r.d.rev || 0);
      if ('wifi' in r.d && await recevoirWifi(r.d.wifi, base, jeton)) change = true;
      // 2. Ce qui a changé ici. Une écriture qui ne passe pas (serveur qui la
      // refuse, réseau) n'annule pas ce qui vient d'être lu : elle est dite,
      // et retentée au prochain tour.
      let nouveaux = false, panne = '';
      const refus = p => { if (!p.ok && (p.status === 401 || p.status === 403 || p.status >= 500)) panne = p.d.erreur || `HTTP ${p.status}`; };
      try {
        for (const l of reg.lots.filter(x => !x.rev)) {
          const p = await appelServeur(base, `/api/atelier/lots/${encodeURIComponent(l.id)}`, { methode: 'PUT', corps: { nom: l.nom, cree: l.cree }, jeton });
          if (p.ok && p.d.lot) l.rev = p.d.lot.rev;
          refus(p);
        }
        for (const rec of Object.values(reg.socles)) {
          if (!changeIci(rec)) continue;
          const corps = publique(rec), envoye = empreinte(JSON.stringify(corps));
          const p = await appelServeur(base, `/api/atelier/socles/${rec.id}`, { methode: 'PUT', corps: { socle: corps, base: rec.rev || 0 }, jeton });
          const cur = reg.socles[rec.id];
          if (p.ok && p.d.socle) {
            // Au registre du serveur pour la première fois : le broker l'ouvre
            // désormais au compte de l'atelier, l'abonnement est à refaire.
            if (!cur.rev) nouveaux = true;
            Object.assign(cur, { rev: p.d.socle.rev, par: p.d.socle.par, recu: p.d.socle.recu, _sync: envoye });
          }
          else if (p.status === 409 && p.d.socle) {
            adopter(p.d.socle);
            change = true;
            message(`${rec.id} : fiche changée entre-temps (autre poste, ou serveur pendant le rodage). La version de l'atelier est reprise.`, true);
          } else if (p.status === 400) cur._sync = envoye;      // refusée telle quelle : ne pas la renvoyer en boucle
          refus(p);
          if (p.d && p.d.rev) partage.rev = Math.max(partage.rev, p.d.rev);
        }
        // Les secrets du montage vont au coffre du serveur (chiffrés, relus par
        // l'équipe depuis n'importe quel poste) : une fois au registre, tant
        // que le socle n'est pas expédié.
        for (const rec of Object.values(reg.socles)) {
          if (!rec.rev || rec.etat === 'expedie') continue;
          const s = secretsDe(rec);
          if (!s) continue;
          const sig = empreinte(JSON.stringify(s));
          if (rec._coffre === sig) continue;
          const p = await appelServeur(base, `/api/atelier/socles/${rec.id}/secrets`, { methode: 'PUT', corps: s, jeton });
          if (p.status === 404 || p.status === 405) break;               // serveur d'avant le coffre
          if (p.ok || p.status === 400) rec._coffre = sig;                // refusé tel quel : pas en boucle
          if (p.ok && p.d.coffre) { partage.coffre[rec.id] = p.d.coffre; change = true; }
          refus(p);
        }
      } catch (e) { panne = 'écriture bloquée : serveur à mettre à jour, ou réseau'; }
      etatEcritures(panne);
      if (nouveaux) abonnes.clear();
      ecrireLocal();
    } finally {
      partage.enCours = false;
      if (partage.relancer) { partage.relancer = false; planifierSynchro(50); }
    }
    if (change) { invalider(); invaliderBanc(); if (!selection && !nouveau) ouvrirDepuisAdresse(); }
    abonner();
    montrerPartage();
    return true;
  }

  // Le Wi-Fi du banc, saisi une fois pour tout l'atelier. Le serveur le garde
  // chiffré ; un poste qui le connaît le donne au serveur qui ne l'a pas.
  async function recevoirWifi(w, base, jeton) {
    const r = reg.reglages;
    partage.wifi = w;
    if ((!w || w.motDePasse === null) && r.ssid && secrets.wifiMdp) {
      await envoyerWifi(base, jeton);
      return false;
    }
    if (!w || !w.ssid) return false;
    const mdp = typeof w.motDePasse === 'string' ? w.motDePasse : null;
    if (w.ssid === r.ssid && (mdp === null || mdp === (secrets.wifiMdp || ''))) return false;
    r.ssid = w.ssid;
    if (mdp !== null) {
      secrets.wifiMdp = mdp;
      sauverSecrets();
      if (memo.retenirWifi !== false) { memo.wifiMdp = mdp; ecrireJson(localStorage, CLE_MEMO, memo); }
    }
    message(`Wi-Fi du banc reçu de l'atelier : « ${w.ssid} ».`);
    return true;
  }
  // Toujours avec un Wi-Fi saisi et le registre partagé ouvert (base, jeton).
  async function envoyerWifi(base = serveurRegistre(), jeton = authServeur()) {
    const r = reg.reglages;
    const p = await appelServeur(base, '/api/atelier/wifi', { methode: 'PUT', corps: { ssid: r.ssid, motDePasse: secrets.wifiMdp || '' }, jeton });
    if (p.ok) partage.wifi = { ssid: r.ssid, motDePasse: secrets.wifiMdp || '', rev: p.d.wifi && p.d.wifi.rev };
    return p.ok;
  }

  // -------------------------------------------------------- console série
  // Une seule console à la fois (un câble). Le tampon garde la fin de ce qui
  // est arrivé ; « total » compte tout depuis l'ouverture, pour que les
  // commandes ne cherchent leur réponse que dans ce qui suit leur envoi.
  let serie = null;
  const serieDisponible = () => !!(navigator.serial && window.isSecureContext !== false);

  // Le port : celui qu'on connaît (carte branchée, fenêtre d'installation),
  // sinon le seul déjà autorisé et branché, sinon le choix de l'opérateur.
  async function ouvrirConsole(portConnu) {
    if (serie && serie.ouvert) return serie;
    if (!serieDisponible()) throw new Error('Ce navigateur ne parle pas au port série : Chrome ou Edge, sur ordinateur, en HTTPS.');
    let port = portConnu;
    if (!port && navigator.serial.getPorts) {
      const deja = await navigator.serial.getPorts().catch(() => []);
      if (deja.length === 1) port = deja[0];
    }
    if (!port) port = await navigator.serial.requestPort();
    await port.open({ baudRate: 115200 });
    serie = { port, ouvert: true, tampon: '', total: 0, improv: [], lecteur: port.readable.getReader(), ecrivain: port.writable.getWriter() };
    etatConsole();
    lireEnBoucle(serie);
    return serie;
  }
  async function lireEnBoucle(c) {
    const dec = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await c.lecteur.read();
        if (done) break;
        const texte = dec.decode(improvTrier(c, value), { stream: true });
        c.tampon += texte; c.total += texte.length;
        if (c.tampon.length > 120000) c.tampon = c.tampon.slice(-60000);
        journalConsole(texte);
      }
    } catch (e) { /* câble débranché, port fermé */ }
    fermerConsole(c);
  }
  async function fermerConsole(c = serie) {
    if (!c || !c.ouvert) return;
    c.ouvert = false;
    try { await c.lecteur.cancel(); } catch (e) { /* déjà fini */ }
    try { c.lecteur.releaseLock(); } catch (e) { /* déjà libéré */ }
    try { c.ecrivain.releaseLock(); } catch (e) { /* déjà libéré */ }
    try { await c.port.close(); } catch (e) { /* déjà fermé */ }
    if (serie === c) serie = null;
    journalConsole('\n— console fermée —\n');
    etatConsole();
  }
  // Ce qui part vers le socle s'affiche, mots de passe masqués.
  function masquer(ligne) {
    const m = ligne.split(' ');
    if (m[0] === 'motdepasse' && m.length >= 3) m[2] = '••••••';
    else if (m[0] === 'wifi' && m.length >= 3) m[2] = '••••••';
    else if (m[0] === 'mqtt' && m.length >= 5) m[4] = '••••••';
    return m.join(' ');
  }
  async function ecrire(ligne) {
    if (!serie || !serie.ouvert) throw new Error('Console fermée : branche l\'USB et « Connecter la console ».');
    journalConsole(`> ${masquer(ligne)}\n`);
    await serie.ecrivain.write(new TextEncoder().encode(ligne + '\n'));
  }
  async function attendreMotif(motif, delaiMs, depuis) {
    const fin = Date.now() + delaiMs;
    for (;;) {
      if (!serie) return null;
      const debut = serie.total - serie.tampon.length;
      const m = motif.exec(serie.tampon.slice(Math.max(0, depuis - debut)));
      if (m) return m;
      if (Date.now() >= fin || !serie.ouvert) return null;
      await attendre(80);
    }
  }
  async function commande(ligne, motif, delaiMs = 8000) {
    if (ligne.length > LIGNE_MAX) throw new Error('Commande trop longue pour la console du socle (120 caractères) : raccourcir l\'hôte ou les identifiants.');
    const depuis = serie ? serie.total : 0;
    await ecrire(ligne);
    return attendreMotif(motif, delaiMs, depuis);
  }
  function journalConsole(texte) {
    const pre = $('#console-journal');
    const bas = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 8;
    pre.textContent = (pre.textContent + texte).slice(-60000);
    if (bas) pre.scrollTop = pre.scrollHeight;
  }
  function etatConsole() {
    const ouvert = !!(serie && serie.ouvert);
    const e = $('#etat-console');
    e.textContent = ouvert ? 'Ouverte' : 'Fermée';
    e.className = 'etat' + (ouvert ? ' ok' : '');
    $('#console-ligne').disabled = !ouvert;
    $('#form-console button').disabled = !ouvert;
    const b = $('[data-action="console-libre"]');
    b.textContent = ouvert ? 'Fermer' : 'Connecter';
    b.disabled = !serieDisponible();
    // Une carte sur l'USB n'est pas proposée parmi les socles en ligne : la liste suit la console.
    invaliderBanc();
  }

  // ------------------------------------------------------ Improv Wi-Fi (série)
  // Le firmware parle Improv sur sa console (ESP Web Tools s'en sert après le
  // flashage) : des paquets « IMPROV » binaires mêlés au texte. On les retire
  // du texte, et on s'en sert pour demander au socle les réseaux qu'il capte.
  const ENTETE_IMPROV = [73, 77, 80, 82, 79, 86];                 // « IMPROV »
  let attenteScan = null;                                          // { reseaux, resoudre, minuteur }
  function improvTrier(c, octets) {
    const texte = [];
    for (const o of octets) {
      const p = c.improv;
      if (p.length < 6) {
        if (o === ENTETE_IMPROV[p.length]) { p.push(o); continue; }
        texte.push(...p, o);                                       // fausse alerte : c'était du texte
        p.length = 0;
        continue;
      }
      p.push(o);
      // Version 1, type 1 à 4 : sinon c'était du texte qui commençait par « IMPROV ».
      if ((p.length === 7 && p[6] !== 1) || (p.length === 8 && (p[7] < 1 || p[7] > 4))) { texte.push(...p); p.length = 0; continue; }
      if (p.length < 9) continue;                                  // version, type, longueur
      const total = 9 + p[8] + 1;
      if (p.length < total) continue;
      const somme = p.slice(0, total - 1).reduce((x, y) => (x + y) & 255, 0);
      if (somme === p[total - 1] && p[6] === 1) improvRecu(p[7], p.slice(9, total - 1));
      p.length = 0;
    }
    return Uint8Array.from(texte);
  }
  // Résultat d'un scan : un paquet par réseau (nom, signal, chiffré), puis un vide.
  function improvRecu(type, d) {
    if (type !== 4 || d[0] !== 4 || !attenteScan) return;
    const chaines = [];
    const dec = new TextDecoder();
    for (let k = 2; k < 2 + d[1] && k < d.length;) {
      const l = d[k++];
      chaines.push(dec.decode(Uint8Array.from(d.slice(k, k + l))));
      k += l;
    }
    if (!chaines.length) { const a = attenteScan; attenteScan = null; clearTimeout(a.minuteur); a.resoudre(a.reseaux); return; }
    if (chaines[0]) attenteScan.reseaux.push({ ssid: chaines[0], rssi: parseInt(chaines[1], 10) || -100, securise: chaines[2] !== 'NO' });
  }
  let reseauxCaptes = [];
  async function scannerWifi() {
    if (!serie || !serie.ouvert) return null;
    const donnees = [4, 0];                                        // commande « scan », sans argument
    const paquet = [...ENTETE_IMPROV, 1, 3, donnees.length, ...donnees];
    paquet.push(paquet.reduce((x, y) => (x + y) & 255, 0));
    const fini = new Promise(resoudre => {
      attenteScan = { reseaux: [], resoudre, minuteur: setTimeout(() => { attenteScan = null; resoudre(null); }, delais.scan) };
    });
    await serie.ecrivain.write(Uint8Array.from(paquet));
    const liste = await fini;
    if (!liste) return null;                                       // pas de réponse : firmware sans Improv
    // Le plus fort d'abord, un nom une fois (plusieurs bornes, même réseau).
    const parNom = new Map();
    for (const x of liste.sort((a, b) => b.rssi - a.rssi)) if (!parNom.has(x.ssid)) parNom.set(x.ssid, x);
    reseauxCaptes = [...parNom.values()];
    return reseauxCaptes;
  }

  // ------------------------------------------------------------ le banc (MQTT)
  let client = null, configActive = '';
  const abonnes = new Set();
  const attentes = {};
  const vif = {};          // état vivant par socle : présence, zones, santé, tâche en cours
  const vivant = id => (vif[id] = vif[id] || { enLigne: false, zones: [], sante: null, tache: null, inventaire: null, absentDepuis: 0 });
  // La température de chaque sonde du bus ({ rom: °C }), ou null sans mesure.
  function tempsSondes(inv) {
    if (!inv || !Array.isArray(inv.sondes)) return null;
    const t = {};
    for (const x of inv.sondes) if (x && x.temp !== null && Number.isFinite(Number(x.temp))) t[x.rom] = Number(x.temp);
    return Object.keys(t).length ? t : null;
  }
  // La température d'une zone (1 ou 2) publiée par le socle, ou null. Sans
  // mesure (sonde muette), le firmware publie 0 °C avec un défaut SONDE : ce
  // n'est pas une température, l'atelier affiche « — ».
  function tempZone(v, z) {
    const x = v.zones[z - 1];
    if (!x || x.temp === null || x.temp === undefined || !Number.isFinite(Number(x.temp))) return null;
    const d = defautDe(x);
    return d && /SONDE/i.test(d) ? null : Number(x.temp);
  }
  const texteTemp = (v, z) => { const t = tempZone(v, z); return t === null ? '—' : `${t.toFixed(1)} °C`; };

  function configBanc() {
    const r = reg.reglages;
    if (r.liaison === 'serveur') {
      let url = r.serveur.ws;
      if (!url && r.serveur.url) { try { url = 'wss://' + new URL(r.serveur.url).host + '/mqtt'; } catch (e) { url = ''; } }
      const s = sessionValide();
      if (url && s) return { url, user: s.login, pass: s.jeton, prefixe: 'terrarium' };
      return url && secrets.adminJeton ? { url, user: 'admin', pass: secrets.adminJeton, prefixe: 'terrarium' } : null;
    }
    // Un utilisateur sans son mot de passe (onglet rouvert) : rien à tenter.
    if (r.liaison === 'broker' && r.broker.ws && !(r.broker.utilisateur && !secrets.brokerMdp))
      return { url: r.broker.ws, user: r.broker.utilisateur || '', pass: secrets.brokerMdp || '', prefixe: r.broker.prefixe || 'terrarium' };
    return null;
  }
  const prefixe = () => (configBanc() || { prefixe: 'terrarium' }).prefixe;
  function surLeBanc(rec) {
    return rec.liaison && rec.liaison !== 'aucune' && ((rec.etat === 'actif' && rec.etape >= 2 && rec.etape <= 4) || rec.etat === 'pret');
  }
  function relierBanc() {
    const c = configBanc();
    const cle = c ? JSON.stringify(c) : '';
    if (cle === configActive && client) { abonner(); return; }
    if (client) { try { client.end(); } catch (e) { /* déjà fermé */ } client = null; }
    abonnes.clear();
    configActive = cle;
    // Autre banc, autre compte : ce que l'on savait des socles en ligne ne vaut plus.
    for (const id of Object.keys(presents)) delete presents[id];
    Object.assign(detection, { socles: [], clients: 0, dispo: null, raison: '', pause: 0 });
    if (!c || !self.mqtt) { etatBanc(); detecter().catch(sansSuite); return; }
    client = self.mqtt.connect(c.url, {
      username: c.user || undefined, password: c.pass || undefined,
      clientId: 'atelier-' + Math.random().toString(16).slice(2, 10),
      keepalive: 30, reconnectPeriod: 5000, connectTimeout: 10000
    });
    client.on('connect', () => { abonnes.clear(); abonner(); etatBanc(); detecter().catch(sansSuite); });
    client.on('close', () => { etatBanc(); invaliderBanc(); });
    client.on('offline', etatBanc);
    client.on('error', err => {
      etatBanc();
      // Un compte refusé par le broker : sa session a peut-être expiré.
      if (sessionValide() && /refus/i.test(err && err.message || '')) verifierSession();
    });
    client.on('message', recevoir);
    etatBanc();
  }
  function abonner() {
    if (!client || !client.connected) return;
    const p = prefixe();
    const voulus = new Set(Object.values(reg.socles).filter(surLeBanc).map(r => `${p}/${r.id}/#`));
    // Broker de l'atelier : présence et santé de tous ses socles, pour voir
    // ceux qui sont en ligne sans être suivis (le serveur, lui, les liste).
    if (reg.reglages.liaison === 'broker') { voulus.add(`${p}/+/statut`); voulus.add(`${p}/+/sante`); }
    const nouveaux = [...voulus].filter(x => !abonnes.has(x));
    const anciens = [...abonnes].filter(x => !voulus.has(x));
    // Un abonnement que le serveur refuse (socle pas encore à son registre : sa
    // fiche part juste après) n'est pas retenu, il sera redemandé ; tout de
    // suite si la fiche attend encore d'être envoyée. Refusé alors que la
    // fiche est partie, ou ne peut pas partir : le serveur n'ouvre pas ce
    // socle à l'atelier, et la fiche le dit au lieu de le croire en ligne.
    if (nouveaux.length) {
      client.subscribe(nouveaux, (err, accordes) => {
        let refuse = false;
        nouveaux.forEach((x, i) => {
          const a = accordes && accordes[i];
          const rec = socle(x.split('/')[1]);
          if (err || a === 128 || (a && a.qos === 128)) {
            abonnes.delete(x);
            refuse = true;
            if (rec && (partage.panne || !changeIci(rec))) Object.assign(vivant(rec.id), { enLigne: false, refuse: true });
          } else if (rec) vivant(rec.id).refuse = false;
        });
        if (refuse) { invalider(); invaliderBanc(); }
        if (refuse && !partage.panne && Object.values(reg.socles).some(r => surLeBanc(r) && changeIci(r))) planifierSynchro();
      });
    }
    if (anciens.length) client.unsubscribe(anciens);
    nouveaux.forEach(x => abonnes.add(x));
    anciens.forEach(x => abonnes.delete(x));
  }
  function etatBanc() {
    const e = $('#etat-banc');
    const c = configBanc();
    let texte = 'Banc non relié', classe = '';
    if (reg.reglages.liaison === 'aucune') texte = 'Sans liaison';
    else if (!c) { texte = reg.reglages.liaison === 'serveur' ? 'Banc : compte à connecter' : 'Banc : identifiants à saisir'; classe = ' attente'; }
    else if (client && client.connected) { texte = 'Banc relié'; classe = ' ok'; }
    else if (client) { texte = 'Banc : connexion…'; classe = ' attente'; }
    e.textContent = texte;
    e.className = 'etat' + classe;
  }

  function defautDe(z) {
    if (!z) return null;
    const d = z.defaut;
    if (d === true || d === 1 || d === '1') return z.defaut_libelle && z.defaut_libelle !== 'OK' ? z.defaut_libelle : 'DÉFAUT';
    if (typeof d === 'string' && d.length > 1 && d.toUpperCase() !== 'OK') return d;
    return null;
  }
  function enRodage(rec) { return rec.etat === 'actif' && rec.etape === 4 && rec.rodage && !rec.rodage.verdict; }
  // Cette page note le rodage des socles que le serveur ne voit pas (broker de l'atelier).
  const rodageIci = rec => enRodage(rec) && !surveilleParServeur(rec);
  function incident(rec, texte, grave) {
    rec.rodage.incidents.push({ t: Date.now(), texte, grave: !!grave });
    noter(rec, `Rodage : ${texte}`);
    sauver();
    if (grave) message(`${rec.id}, rodage : ${texte}.`, true);
  }
  // Un socle en rodage est en marche depuis avant le rodage. Sinon il a
  // redémarré, que cette page l'ait vu ou non (fermée, banc coupé) : c'est dit
  // à la première santé reçue, pas à l'échéance. Un redémarrage n'est noté
  // qu'une fois (demarre : l'instant de son dernier démarrage connu).
  function verifierMarche(rec, sante, avant) {
    const ro = rec.rodage;
    const demarre = Date.now() - sante.uptime * 1000;
    const recule = !!avant && typeof avant.uptime === 'number' && sante.uptime + 5 < avant.uptime;
    if (!recule && demarre <= ro.debut + 90000) return;
    if (ro.demarre && Math.abs(demarre - ro.demarre) < 120000) return;
    ro.demarre = demarre;
    incident(rec, `redémarrage${sante.reset ? ' (' + sante.reset + ')' : ''}, en marche depuis ${sante.uptime < 3600 ? secondes(sante.uptime) : duree(sante.uptime * 1000)}`, true);
  }

  function recevoir(sujet, charge, paquet) {
    const parts = sujet.split('/');
    const id = parts[1], fin = parts.slice(2).join('/');
    const texte = charge.toString();
    if ((fin === 'statut' || fin === 'sante') && reg.reglages.liaison === 'broker') noterPresence(id, fin, texte);
    const rec = socle(id);
    if (!rec || !surLeBanc(rec)) return;
    const v = vivant(id);
    const direct = !(paquet && paquet.retain);
    let j = null;
    if (fin !== 'statut') { try { j = JSON.parse(texte); } catch (e) { return; } }
    if (fin === 'statut') {
      const enLigne = texte === 'en ligne';
      if (direct && rodageIci(rec) && enLigne !== v.enLigne) incident(rec, enLigne ? 'de retour en ligne' : 'hors ligne', false);
      v.enLigne = enLigne;
      // En ligne : l'atelier lit le bus (étape 2 ; étape 3 d'un socle repris
      // en ligne, dont les sondes sont déjà liées mais pas encore à sa fiche).
      if (enLigne && rec.etat === 'actif' && rec.code && !v.inventaire && !v.lecture && !v.tache
        && (rec.etape === 2 || (rec.etape === 3 && rec.reprise && (rec.sondes || []).length < NB_ZONES))) lireSondes(rec);
    } else if (fin === 'sante') {
      // Une durée de marche qui recule, ou plus courte que le rodage : le socle a redémarré.
      if (direct && rodageIci(rec) && typeof j.uptime === 'number') verifierMarche(rec, j, v.sante);
      v.sante = j;
      if (direct) v.enLigne = true;
      // Un socle repris sans USB : son firmware et son protocole viennent de lui.
      if (rec.reprise && j && Number.isFinite(j.proto) && (rec.proto !== j.proto || (j.version && rec.firmware !== j.version))) {
        rec.proto = j.proto;
        if (j.version) rec.firmware = String(j.version).slice(0, 24);
        sauver();
      }
    } else if (/^zone\d+\/etat$/.test(fin)) {
      const n = parseInt(fin.slice(4), 10) - 1;
      const avant = defautDe(v.zones[n]), apres = defautDe(j);
      if (direct && rodageIci(rec) && apres && apres !== avant) incident(rec, `zone ${n + 1} : ${apres}`, true);
      v.zones[n] = j;
      if (direct) v.enLigne = true;
    } else if (fin === 'reponse') {
      const a = attentes[j.req];
      if (a) { clearTimeout(a.minuteur); delete attentes[j.req]; a.resoudre(j); }
      return;
    } else return;
    if (v.enLigne) v.absentDepuis = 0;
    invaliderBanc();
    if (selection === id) invalider();
  }

  // Commande au socle par le broker, signée avec le code d'appairage
  // (protocole 4), en clair avant. Les lectures ne demandent rien.
  const LECTURES = ['etat', 'stats', 'version', 'historique', 'plantages'];
  async function signer(code, texte) {
    const enc = new TextEncoder();
    const cle = await crypto.subtle.importKey('raw', enc.encode(code), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const b = await crypto.subtle.sign('HMAC', cle, enc.encode(texte));
    return Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
  }
  // code : celui de la fiche, ou celui que l'opérateur vient de taper et que
  // le socle va vérifier (jamais envoyé en clair : validerCode exige le
  // protocole signé).
  async function commander(rec, action, params = {}, { code = rec.code } = {}) {
    if (!client || !client.connected) throw new Error('Banc non relié au broker : voir les réglages.');
    if (!LECTURES.includes(action) && !code) {
      throw new Error('Le code d\'appairage de ce socle n\'est pas sur ce poste : tape-le dans sa fiche (étiquette), ou « Reprendre sur ce poste » (USB, une minute).');
    }
    const req = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const cmd = { req, action, ...params };
    let corps;
    if (LECTURES.includes(action)) corps = JSON.stringify(cmd);
    else if ((rec.proto || 0) >= PROTO_SIGNE && crypto.subtle) {
      cmd.ts = Math.floor(Date.now() / 1000);
      const c = JSON.stringify(cmd);
      corps = JSON.stringify({ c, sig: await signer(code, c) });
    } else corps = JSON.stringify({ ...cmd, jeton: code });
    return new Promise((resoudre, rejeter) => {
      attentes[req] = { resoudre, minuteur: setTimeout(() => { delete attentes[req]; rejeter(new Error('Le socle ne répond pas (hors ligne ?).')); }, delais.reponse) };
      client.publish(`${prefixe()}/${rec.id}/cmd`, corps, { qos: 1 });
    });
  }

  // ------------------------------------------- socles en ligne, hors du banc
  // Un socle déjà réglé qu'on rebranche sur le 12 V rejoint le serveur (ou le
  // broker de l'atelier) sans passer par l'USB : monté ici ou ailleurs, réparé,
  // de retour, ou resté à l'étape 1 d'un second passage. L'atelier les voit
  // et les propose à part de ceux qu'il suit déjà : le serveur lui liste ceux
  // que personne ne possède et ceux du compte connecté (jamais ceux des
  // clients) ; sur son propre broker, il lit la présence et la santé de tous.
  // Rien ne dit que le 12 V est là : un socle resté sur l'USB seul est en ligne
  // lui aussi, et c'est l'essai de chauffe qui le dira (rien ne monte).
  const detection = { socles: [], clients: 0, dispo: null, raison: '', vu: 0, enCours: false, ouverte: false, pause: 0 };
  const presents = {};       // broker de l'atelier : id -> { enLigne, vu, sante }
  function noterPresence(id, fin, texte) {
    if (!ID_SOCLE.test(id)) return;
    const p = presents[id] = presents[id] || { enLigne: false, vu: 0, sante: null };
    const avant = p.enLigne;
    if (fin === 'statut') p.enLigne = texte === 'en ligne';
    else { try { p.sante = JSON.parse(texte); } catch (e) { return; } }
    p.vu = Date.now();
    invaliderBanc();
    // La fiche ouverte propose « Tester sans USB » dès que son socle paraît, et
    // cesse de le proposer dès qu'il s'en va.
    if (selection === id && p.enLigne !== avant) invalider();
  }
  // Ce que l'on sait de chaque socle en ligne, sous une seule forme :
  // { id, version, proto, uptime, zones, registre, aMoi }.
  function soclesEnLigne() {
    if (reg.reglages.liaison === 'broker') {
      if (!client || !client.connected) return [];
      return Object.entries(presents).filter(([, p]) => p.enLigne).map(([id, p]) => {
        const sa = p.sante || {};
        return { id, version: typeof sa.version === 'string' ? sa.version.slice(0, 24) : null, proto: Number.isFinite(sa.proto) ? sa.proto : null,
          uptime: typeof sa.uptime === 'number' ? sa.uptime : null, zones: [] };
      }).sort((a, b) => (a.id < b.id ? -1 : 1));
    }
    return reg.reglages.liaison === 'serveur' ? detection.socles : [];
  }
  // Ceux que l'atelier ne suit pas : ni sur le banc, ni en cours sur la console
  // (carte branchée en USB : elle est en ligne sans son 12 V).
  function detectes() {
    return soclesEnLigne().filter(x => {
      const rec = socle(x.id);
      return !(rec && surLeBanc(rec)) && !(procedure && procedure.id === x.id && serie && serie.ouvert);
    });
  }
  // Expédié, ou écarté sur ce poste : rangé à part, replié.
  const aLEcart = x => { const rec = socle(x.id); return reg.ignores.includes(x.id) || (rec ? rec.etat === 'expedie' : !!(x.registre && x.registre.etat === 'expedie')); };
  const enLigneHorsBanc = id => detectes().some(x => x.id === id);

  // Le serveur dit qui est en ligne (au rythme du registre, ou à la demande).
  // Un serveur d'avant cette route répond 404 : on ne le redemande que de loin
  // en loin, ou quand l'opérateur clique.
  async function detecter({ aLaMain = false } = {}) {
    const r = reg.reglages, d = detection;
    if (d.figee) { invaliderBanc(); return d; }            // liste posée par un banc d'essai (Atelier._enLigne)
    if (r.liaison !== 'serveur') {
      d.dispo = r.liaison === 'broker' && !!client && client.connected;
      d.raison = r.liaison === 'aucune' ? 'liaison' : d.dispo ? '' : 'banc';
    } else {
      const base = serveurRegistre(), jeton = authServeur();
      if (!base || !jeton) { d.dispo = false; d.raison = 'compte'; d.socles = []; }
      else if (!d.enCours && (aLaMain || Date.now() >= d.pause)) {
        d.enCours = true;
        try {
          const rep = await appelServeur(base, '/api/atelier/en-ligne', { jeton });
          if (rep.ok && Array.isArray(rep.d.socles)) {
            Object.assign(d, { dispo: true, raison: '', vu: Date.now(), clients: +rep.d.clients || 0,
              socles: rep.d.socles.filter(x => x && ID_SOCLE.test(x.id)).map(x => ({ ...x, zones: Array.isArray(x.zones) ? x.zones : [] })) });
          } else if (rep.status === 404) { Object.assign(d, { dispo: false, raison: 'ancien', socles: [], pause: Date.now() + delais.routeAbsente }); }
          else if (rep.status === 401 || rep.status === 403) { Object.assign(d, { dispo: false, raison: 'compte', socles: [] }); }
          else d.raison = rep.d.erreur || `HTTP ${rep.status}`;
        } catch (e) { d.raison = e.message; }                     // appelServeur dit toujours pourquoi
        d.enCours = false;
      }
    }
    invaliderBanc();
    if (selection && !surLeBanc(socle(selection) || {})) invalider();
    return d;
  }
  // « Socles en ligne (12 V) » : on regarde tout de suite, et on dit ce qu'il en est.
  const RAISONS = {
    liaison: 'Sans liaison (Réglages), l\'atelier ne voit pas les socles en ligne.',
    banc: 'Banc non relié au broker : voir les réglages.',
    compte: 'Connecte ton compte de l\'atelier (Réglages) : c\'est le serveur qui dit quels socles sont en ligne.',
    ancien: 'Ce serveur ne sait pas encore lister les socles en ligne : il est à mettre à jour (mettre-a-jour.sh).'
  };
  async function chercherEnLigne() {
    detection.ouverte = true;
    const d = await detecter({ aLaMain: true });
    const n = detectes().filter(x => !aLEcart(x)).length, autres = detectes().length - n;
    if (d.dispo === false || (d.raison && !d.dispo)) message(RAISONS[d.raison] || `Socles en ligne : ${d.raison}.`, true);
    else if (d.raison) message(`Socles en ligne : ${d.raison} (dernière liste gardée).`, true);
    else if (n) message(`${n} socle${n > 1 ? 's' : ''} en ligne à reprendre : « Tester sans USB ».`);
    else message(`Aucun socle en ligne hors du banc${autres ? ` (${autres} autre${autres > 1 ? 's' : ''}, expédié${autres > 1 ? 's' : ''} ou écarté${autres > 1 ? 's' : ''})` : ''}. Après le branchement du 12 V, un socle met jusqu'à une minute à paraître.`);
    dessinerBanc();
    const b = $('#banc');
    if (!b.hidden) { b.focus({ preventScroll: true }); if (b.scrollIntoView) b.scrollIntoView({ block: 'nearest' }); }
  }

  // D'où vient un socle repris en ligne, en mots (journal, fiche).
  const PROVENANCES = { inconnu: 'jamais passé par cet atelier', console: 'resté à l\'étape 1', cote: 'mis de côté', expedie: 'déjà expédié', atelier: 'en cours de montage' };
  const mesure = z => !!z && z.temp !== null && z.temp !== undefined && Number.isFinite(Number(z.temp)) && !/SONDE/i.test(defautDe(z) || '');
  // Reprendre sans USB un socle vu en ligne : il a gardé son Wi-Fi et sa
  // liaison, on le met sur le banc aux essais de chauffe — aux sondes d'abord
  // si une zone n'a pas de mesure et que la fiche ne connaît pas ses sondes.
  // Ce qui valait avant (chauffe, rodage) ne vaut plus ; d'où il vient reste
  // noté : un socle qui était en service repartira tel quel.
  function reprendreEnLigne(id) {
    const vu = detectes().find(x => x.id === id);      // sans liaison, la liste est vide
    if (!vu) { message(`${id} n'est plus en ligne hors du banc.`, true); invaliderBanc(); return; }
    const connu = socle(id);
    const de = !connu ? 'inconnu' : connu.etat === 'expedie' ? 'expedie' : connu.etat === 'cote' ? 'cote' : connu.etape <= 1 ? 'console' : 'atelier';
    const rec = obtenirSocle(id);
    rec.reprise = { t: Date.now(), de, ...(vu.aMoi ? { aMoi: true } : {}), ...(de === 'expedie' && rec.expedition ? { expedition: rec.expedition } : {}) };
    if (vu.version) rec.firmware = vu.version;
    if (vu.proto) rec.proto = vu.proto;
    const sondesConnues = (rec.sondes || []).length >= NB_ZONES;
    const zones = vu.zones || [];                      // une liste posée par un banc d'essai peut ne pas en avoir
    Object.assign(rec, { etat: 'actif', echec: null, liaison: reg.reglages.liaison, chauffe: [], rodage: null, expedition: null,
      etape: sondesConnues || [0, 1].every(i => mesure(zones[i])) ? 3 : 2 });
    delete rec.cote;
    delete vif[id];
    // Une étape 1 restée en échec pour ce socle n'a plus cours : il continue sans la console
    // (fermée : console ouverte, il ne serait pas proposé ici).
    if (procedure && procedure.id === id) procedure = null;
    // Ce que l'on vient de voir de lui tient lieu d'état, la seconde que ses messages mettent à arriver.
    Object.assign(vivant(id), { enLigne: true, zones: zones.map(z => z || undefined) });
    reg.ignores = reg.ignores.filter(x => x !== id);
    noter(rec, `Repris en ligne sur le 12 V, sans USB (${PROVENANCES[de]}${de === 'console' ? ' : auto-test usine non refait' : ''}) : ${rec.etape === 3 ? 'essais de chauffe' : 'sondes à lier d\'abord'}`);
    sauver();
    relierBanc();
    choisir(id);
    invaliderBanc();
    $('#fiche').focus({ preventScroll: true });
    message(rec.code ? `${id} repris sans USB : ${rec.etape === 3 ? 'essais de chauffe' : 'sondes'}.`
      : `${id} repris sans USB. Son code d'appairage n'est pas sur ce poste : tape-le (étiquette) pour les essais de chauffe.`);
  }
  // Un socle en service (le sien, par exemple) que ce poste ne veut plus voir proposé.
  function ignorer(id, oui) {
    reg.ignores = reg.ignores.filter(x => x !== id);
    if (oui) reg.ignores.push(id);
    ecrireLocal();
    invaliderBanc();
  }

  // ------------------------------------------------------- étape 1 : console
  // La procédure de console en cours (étape 1 ou 5), affichée dans la fiche.
  // plan : les vérifications prévues (clés de DUREES), pour la barre.
  let procedure = null;    // { id|null, etape, plan: [cle], coches: [{ cle, texte, etat, detail, debut }] }
  function coche(cle, texte, etat = 'encours', detail = '') {
    // Une vérification ne revient jamais « en cours » : son début reste celui de sa première coche.
    const c = procedure.coches.find(x => x.cle === cle);
    if (c) Object.assign(c, { texte, etat, detail });
    else procedure.coches.push({ cle, texte, etat, detail, debut: Date.now() });
    if (!procedure.plan.includes(cle)) procedure.plan.push(cle);
    invalider();
  }
  // Un échec va à la vérification en cours la plus récente ; une autre encore
  // en cours ne l'est plus : la fiche rend la main (« Reprendre la console »).
  function cocheEchouee(texte) {
    if (!procedure) return;
    const enCours = procedure.coches.filter(x => x.etat === 'encours');
    enCours.forEach((c, i) => { c.etat = 'echec'; if (i === enCours.length - 1) c.detail = texte; });
  }
  // Les vérifications de l'étape 1, selon les réglages : le Wi-Fi du banc et
  // la liaison n'ont lieu que s'il y en a.
  function planConsole() {
    const r = reg.reglages;
    return ['identite', ...(r.liaison !== 'aucune' || r.ssid ? ['reseau', 'wifi'] : []), 'usine', 'web',
      ...(r.liaison === 'serveur' || r.liaison === 'broker' ? ['liaison'] : [])];
  }

  async function lireIdentite({ silencieux = false } = {}) {
    let m = null;
    // Le socle peut redémarrer à l'ouverture du port : quelques essais.
    for (let i = 0; i < delais.essaisIdentite && !m; i++) m = await commande('jeton', /Appareil (terra[0-9A-Za-z]{6})\s*\r?\nCode d'appairage : ([A-Z0-9]{24})/, delais.identite);
    if (!m) {
      if (silencieux) return null;
      throw new Error('Le socle ne répond pas à « jeton » : câble de données ? firmware flashé ? (bouton EN pour redémarrer la carte)');
    }
    const v = await commande('version', /Firmware (\S+), compile le [^\n]*?, protocole (\d+)/, 3000);
    return { id: m[1], code: m[2], firmware: v ? v[1].replace(/,$/, '') : '', proto: v ? parseInt(v[2], 10) : 0 };
  }

  // ------------------------------------------------ installation du firmware
  // Le firmware publié : celui de la dernière release (manifeste écrit à la
  // publication du site), ou null. Lu une fois.
  let manifeste = null;
  function versionPubliee() {
    if (!manifeste) {
      manifeste = Promise.resolve().then(() => fetch(MANIFESTE_FIRMWARE, { cache: 'no-store' }))
        .then(r => (r && r.ok ? r.json() : null))
        .then(m => (m && m.version && Array.isArray(m.builds) && m.builds.length ? String(m.version) : null))
        .catch(() => null);
    }
    return manifeste;
  }
  // Versions X.Y.Z : négatif si a est plus ancienne que b.
  function comparerVersions(a, b) {
    const n = v => String(v || '').split(/[.+-]/).slice(0, 3).map(x => parseInt(x, 10) || 0);
    const x = n(a), y = n(b);
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  }
  // L'installation en cours, suivie dans la fiche (null hors installation) :
  // { version, effacer, phase, debut, debutPhase, maj, ecrit, octets, total, puce }.
  // phase : connexion, preparation, effacement, ecriture, redemarrage.
  let installation = null;
  // La prochaine installation passe par la fenêtre d'ESP Web Tools (en
  // anglais) : le secours proposé après un échec dans la fiche.
  let installationParFenetre = false;

  // Le moteur d'ESP Web Tools (la copie vérifiée de app/installateur/) écrit
  // la carte, mais sa fenêtre en anglais ne s'ouvre pas : l'élément n'est
  // jamais inséré dans la page, on ne se sert que de son installation, dont
  // chaque état (connexion, préparation, effacement, écriture, fin, erreur)
  // arrive à `suivre`. outils/verifier-installateur.js contrôle que ce dont on
  // se sert existe dans cette copie. Rend l'état final ({ state: 'finished' }
  // ou { state: 'error', … }). Les bancs d'essai remplacent cette fonction
  // (Atelier._installateur, et Atelier._installateurFenetre pour le secours).
  async function installateurPage(port, { effacer = false, suivre = () => {} } = {}) {
    await import(DIALOGUE_INSTALLATION);
    const rep = await fetch(MANIFESTE_FIRMWARE, { cache: 'no-store' });
    if (!rep.ok) return { state: 'error', message: `manifeste : HTTP ${rep.status}`, details: { error: 'failed_firmware_download' } };
    const manifeste = await rep.json();
    const d = /** @type {any} */ (document.createElement('ewt-install-dialog'));
    if (typeof d._confirmInstall !== 'function' || typeof d._initialize !== 'function') return installateurFenetre(port);
    // Le port tel que le moteur le voit : après la fin (ou une erreur), la
    // fenêtre le rouvrirait pour relire la carte ; la console de l'atelier
    // s'en charge.
    let fini = false;
    const vu = {
      getInfo: () => port.getInfo(),
      setSignals: s => port.setSignals(s),
      open: o => (fini ? Promise.resolve() : port.open(o)),
      close: () => (port.readable || port.writable ? port.close() : Promise.resolve()),
      get readable() { return port.readable; },
      get writable() { return port.writable; }
    };
    let etat;
    const final = new Promise(resoudre => {
      Object.defineProperty(d, '_installState', {
        configurable: true,
        get: () => etat,
        set: v => {
          etat = v;
          if (!v) return;
          if (v.state === 'finished' || v.state === 'error') { fini = true; resoudre(v); }
          try { suivre(v); } catch (e) { /* l'affichage ne doit pas casser l'installation */ }
        }
      });
    });
    d._initialize = async () => { d._client = null; };
    Object.assign(d, { port: vu, manifestPath: MANIFESTE_FIRMWARE, _manifest: manifeste, _installErase: !!effacer });
    await d._confirmInstall();
    const v = await final;
    // Le moteur ferme le port de lui-même (juste après le signalement d'une erreur) : on l'attend.
    const limite = Date.now() + delais.finInstallation;
    while ((port.readable || port.writable) && Date.now() < limite) await attendre(50);
    if (port.readable || port.writable) { try { await port.close(); } catch (e) { /* déjà fermé */ } }
    return v;
  }
  // Le secours : la fenêtre d'installation d'ESP Web Tools, en anglais, sur
  // le port de la console (« Install », puis la fermer à la fin).
  async function installateurFenetre(port) {
    await import(DIALOGUE_INSTALLATION);
    await port.open({ baudRate: 115200, bufferSize: 8192 });
    await new Promise(resoudre => {
      const d = /** @type {any} */ (document.createElement('ewt-install-dialog'));
      d.port = port;
      d.manifestPath = MANIFESTE_FIRMWARE;
      d.addEventListener('closed', resoudre, { once: true });
      document.body.appendChild(d);
    });
    try { await port.close(); } catch (e) { /* déjà fermé */ }
    return null;
  }
  let installateur = installateurPage, installateurSecours = installateurFenetre;

  // Chaque état du moteur fait avancer la barre ; un changement de phase
  // redessine la fiche, une simple avancée ne touche que la barre.
  const PHASES = { initializing: 'connexion', preparing: 'preparation', erasing: 'effacement', writing: 'ecriture', finished: 'redemarrage' };
  function suivreInstallation(v) {
    const i = installation;
    if (!i || !v) return;
    const maintenant = Date.now();
    i.maj = maintenant;
    const phase = PHASES[v.state];
    const change = !!phase && phase !== i.phase;
    if (change) { i.phase = phase; i.debutPhase = maintenant; }
    const d = v.details || {};
    if (v.state === 'writing') {
      if (d.bytesTotal) i.total = d.bytesTotal;
      if (typeof d.bytesWritten === 'number') i.octets = d.bytesWritten;
      if (typeof d.percentage === 'number') i.ecrit = Math.max(0, Math.min(1, d.percentage / 100));
    }
    const puce = v.state === 'initializing' && /Found (\S+)/.exec(v.message || '');
    if (puce) i.puce = puce[1];
    if (change) invalider(); else majBarres();
  }
  // Ce qu'un échec du moteur veut dire, et quoi faire.
  function erreurInstallation(v) {
    const d = v.details || {}, brut = String(v.message || '').trim();
    switch (d.error) {
      case 'failed_initialize':
        return 'La carte ne répond pas à son chargeur : débranche et rebranche l\'USB, puis « Reprendre la console ». Si ça recommence, maintiens le bouton BOOT de la carte en cliquant, et relâche-le quand la barre avance.';
      case 'not_supported':
        return `Cette carte n'est pas un ESP32 classique (${d.details || brut || '?'}) : le firmware publié ne s'y installe pas.`;
      case 'failed_firmware_download':
        return `Firmware publié introuvable (${brut || 'téléchargement impossible'}) : connexion Internet ? Puis « Reprendre la console ».`;
      case 'write_failed':
        return `Écriture interrompue (${brut || 'raison inconnue'}) : câble USB débranché ou fatigué ? Rebranche-le, puis « Reprendre la console ».`;
      default:
        return `Installation interrompue : ${brut || 'raison inconnue'}. « Reprendre la console » pour recommencer.`;
    }
  }
  async function installerFirmware(version, { effacer = false } = {}) {
    const port = serie.port;
    await fermerConsole(serie);
    const fenetre = installationParFenetre;
    installationParFenetre = false;
    const t = Date.now();
    const i = installation = { version, effacer, fenetre, phase: fenetre ? 'fenetre' : 'connexion', debut: t, debutPhase: t, maj: t, ecrit: 0, octets: 0, total: 0, puce: '', abandonner: null };
    // Une installation muette trop longtemps s'abandonne d'un bouton : l'atelier
    // rend la main, le moteur s'arrêtera de lui-même au débranchement de l'USB.
    const abandon = new Promise((_, rejeter) => { i.abandonner = () => rejeter(new Error('Installation abandonnée : débranche l\'USB, rebranche-le, puis « Reprendre la console ».')); });
    invalider();
    if (fenetre) message(`Firmware ${version} : dans la fenêtre d'ESP Web Tools, « Install », puis ferme-la à la fin.`);
    let erreur = null, abandonnee = false;
    try {
      const fin = await Promise.race([fenetre ? installateurSecours(port) : installateur(port, { effacer, suivre: e => { if (installation === i) suivreInstallation(e); } }), abandon]);
      if (fin && fin.state === 'error') throw new Error(erreurInstallation(fin));
      if (installation === i) Object.assign(i, { phase: 'redemarrage', debutPhase: Date.now(), maj: Date.now(), ecrit: 1, abandonner: null });
      invalider();
    } catch (e) { erreur = e; abandonnee = /abandonnée/.test(e.message || ''); }
    i.abandonner = null;
    // Après un abandon, le moteur tient peut-être encore le port : la console attendra le rebranchement.
    if (!abandonnee) { try { await ouvrirConsole(port); } catch (e) { if (!erreur) erreur = e; } }
    if (erreur) throw erreur;
  }
  // L'identité du socle ; une carte vierge, ou un firmware plus ancien que
  // celui publié, passe d'abord par l'installation. Une carte qui ne répond
  // pas est effacée avant l'écriture ; un socle identifié garde ses réglages
  // et son code d'appairage.
  async function identiteAJour(dejaLue) {
    let ident = dejaLue !== undefined ? dejaLue : await lireIdentite({ silencieux: true });
    const publiee = await versionPubliee();
    if (ident && (!publiee || !ident.firmware || comparerVersions(ident.firmware, publiee) >= 0)) return ident;
    if (!publiee) throw new Error('Le socle ne répond pas à « jeton », et aucun firmware publié n\'est à installer : câble de données ? (bouton EN pour redémarrer la carte)');
    coche('identite', ident ? `${ident.id} · firmware ${ident.firmware}, plus ancien que celui publié` : 'Carte sans firmware (vierge, ou qui ne répond pas)', 'fait');
    coche('firmware', ident ? `Mise à jour du firmware ${ident.firmware} vers ${publiee}` : `Installation du firmware ${publiee}`);
    try {
      await installerFirmware(publiee, { effacer: !ident });
      ident = await lireIdentite({ silencieux: true });
    } finally {
      installation = null;
    }
    if (!ident) throw new Error('Après l\'installation, le socle ne répond pas : USB débranché pendant l\'écriture, ou fenêtre fermée trop tôt ? « Reprendre la console » pour recommencer.');
    if (comparerVersions(ident.firmware, publiee) < 0) throw new Error(`Le socle est toujours en ${ident.firmware} : installation annulée ? « Reprendre la console » pour recommencer.`);
    coche('firmware', `Firmware ${ident.firmware} installé`, 'fait');
    return { ...ident, installe: true };
  }

  // Ce qui manque avant d'ouvrir la console. Le Wi-Fi du banc, lui, se choisit
  // pendant l'étape 1, parmi les réseaux que le socle capte.
  function verifierReglagesConsole() {
    const r = reg.reglages;
    const espace = x => /\s/.test(x || '');
    if (r.liaison === 'serveur' && (!r.serveur.url || !authServeur())) return 'Serveur Terrariums : connecte-toi avec ton compte de l\'atelier (Réglages).';
    if (r.liaison === 'broker') {
      if (!r.broker.hote) return 'Broker de l\'atelier : hôte pour les socles à saisir (Réglages).';
      if (espace(r.broker.utilisateur) || espace(secrets.brokerMdp)) return 'Broker : ni espace dans l\'utilisateur ni dans le mot de passe.';
      if (r.broker.utilisateur && !secrets.brokerMdp) return 'Mot de passe du broker à saisir (Réglages).';
    }
    return '';
  }

  // Le Wi-Fi du banc : celui des réglages s'il est capté par le socle, sinon
  // l'opérateur le choisit parmi ce que le socle capte (la première fois, ou
  // un réseau en 5 GHz seulement, que l'ESP32 ne voit pas).
  async function wifiDuBanc() {
    const r = reg.reglages;
    coche('reseau', 'Réseaux Wi-Fi captés par le socle');
    const reseaux = await scannerWifi();
    const vu = reseaux && r.ssid ? reseaux.find(x => x.ssid === r.ssid) : null;
    const mdpConnu = !!secrets.wifiMdp || (vu && !vu.securise);
    if (r.ssid && mdpConnu && (vu || reseaux === null)) {
      coche('reseau', vu ? `Wi-Fi du banc « ${r.ssid} » capté (signal ${vu.rssi} dBm)` : `Wi-Fi du banc « ${r.ssid} »`, 'fait');
      return;
    }
    const texte = !r.ssid ? 'Choisis le Wi-Fi du banc : le socle le rejoindra pour le rodage, puis l\'oubliera avant l\'expédition.'
      : reseaux && !vu ? `« ${r.ssid} » n'est pas capté par le socle : réseau en 5 GHz seulement (l'ESP32 n'a que le 2,4 GHz), ou trop loin. Choisis un réseau de la liste.`
        : `Mot de passe du Wi-Fi « ${r.ssid} » à saisir.`;
    coche('reseau', 'Wi-Fi du banc à choisir', 'attention', texte);
    const choix = await demanderWifi({ reseaux: reseaux || [], texte, forcer: !!(r.ssid && secrets.wifiMdp && reseaux && !vu) });
    if (!choix) throw new Error('Wi-Fi du banc non choisi : « Reprendre la console » pour recommencer.');
    if (choix !== 'forcer') {
      r.ssid = choix.ssid;
      secrets.wifiMdp = choix.mdp;
      sauverSecrets();
      memo.retenirWifi = choix.retenir;
      if (choix.retenir && choix.mdp) memo.wifiMdp = choix.mdp; else delete memo.wifiMdp;
      ecrireJson(localStorage, CLE_MEMO, memo);
      sauver();
      if (partage.actif) envoyerWifi().catch(sansSuite);
    }
    const v = reseaux ? reseaux.find(x => x.ssid === r.ssid) : null;
    coche('reseau', `Wi-Fi du banc « ${r.ssid} »${v ? ` (signal ${v.rssi} dBm)` : ''}`, 'fait');
  }
  // La fenêtre du choix : une carte au-dessus des socles, remplie une fois
  // (la fiche se redessine souvent, un champ en cours de saisie y serait perdu).
  let choixWifi = null;            // { resoudre }
  function demanderWifi({ reseaux, texte, forcer }) {
    return new Promise(resoudre => {
      choixWifi = { resoudre };
      const r = reg.reglages;
      $('#choix-wifi-message').textContent = texte;
      $('#choix-wifi-liste').replaceChildren(...reseaux.map(x => h('button', { type: 'button', class: 'reseau', 'data-action': 'wifi-reseau', 'data-ssid': x.ssid,
        'aria-pressed': String(x.ssid === r.ssid) }, h('b', {}, x.ssid), h('span', {}, `${x.rssi} dBm${x.securise ? '' : ' · ouvert'}`))));
      $('#choix-wifi-liste').hidden = !reseaux.length;
      $('#cw-ssid').value = r.ssid || (reseaux[0] ? reseaux[0].ssid : '');
      $('#cw-mdp').value = secrets.wifiMdp || '';
      $('#cw-retenir').checked = memo.retenirWifi !== false;
      $('#cw-partage').hidden = !partage.actif;
      $('#cw-erreur').hidden = true;
      const b = $('[data-action="wifi-forcer"]');
      b.hidden = !forcer;
      b.textContent = `Essayer « ${r.ssid} » quand même`;
      $('#choix-wifi').hidden = false;
      ($('#cw-ssid').value ? $('#cw-mdp') : $('#cw-ssid')).focus();
    });
  }
  function finirChoixWifi(valeur) {
    $('#choix-wifi').hidden = true;
    const c = choixWifi;
    choixWifi = null;
    if (c) c.resoudre(valeur);
  }
  function validerChoixWifi() {
    const ssid = $('#cw-ssid').value.trim(), mdp = $('#cw-mdp').value;
    const erreur = t => { const e = $('#cw-erreur'); e.textContent = t; e.hidden = false; };
    if (!ssid) return erreur('Nom du réseau à choisir.');
    if (/\s/.test(ssid) || /\s/.test(mdp)) return erreur('Ni espace dans le nom ni dans le mot de passe : la console du socle coupe aux espaces. Choisis un autre réseau, ou renomme celui du banc.');
    const vu = reseauxCaptes.find(x => x.ssid === ssid);
    if (!mdp && !(vu && !vu.securise)) return erreur('Mot de passe du réseau à saisir.');
    if (mdp && mdp.length < 8) return erreur('Un mot de passe Wi-Fi fait au moins 8 caractères.');
    finirChoixWifi({ ssid, mdp, retenir: $('#cw-retenir').checked });
  }

  // port : la carte qu'on vient de brancher ; ident : son identité déjà lue
  // (null : carte muette, sans doute vierge).
  async function etapeConsole(idAttendu, { port = null, ident: identLue } = {}) {
    const pb = verifierReglagesConsole();
    if (pb) { message(pb, true); ouvrirReglages(); return; }
    try { await ouvrirConsole(port); }
    catch (e) { if (e && e.name !== 'NotFoundError') message(e.message || String(e), true); return; }
    procedure = { id: idAttendu || null, etape: 1, plan: planConsole(), coches: [] };
    let rec = idAttendu ? socle(idAttendu) : null;
    try {
      coche('identite', 'Identité du socle');
      const ident = await identiteAJour(identLue);
      if (idAttendu && ident.id !== idAttendu) throw new Error(`Ce socle est ${ident.id}, pas ${idAttendu}.`);
      rec = obtenirSocle(ident.id);
      // Un socle déjà connu (remis en état, retour SAV) recommence tout : les
      // résultats d'après l'étape 1 ne valent plus.
      if (rec.etape > 1 || rec.etat !== 'actif') noter(rec, 'Reprise à l\'étape 1');
      if (ident.installe) noter(rec, `Firmware ${ident.firmware} installé par l'atelier`);
      Object.assign(rec, { code: ident.code, firmware: ident.firmware, proto: ident.proto, etape: 1, etat: 'actif', echec: null,
        sondes: [], chauffe: [], rodage: null, expedition: null, controles: null, sortie: null, coupe: null });
      delete rec.cote;
      delete rec.reprise;
      delete vif[rec.id];
      procedure.id = rec.id;
      choisir(rec.id);
      coche('identite', `${rec.id} · firmware ${rec.firmware || '?'} · protocole ${rec.proto || '?'}`, 'fait');
      sauver();

      const r = reg.reglages;
      if (r.liaison !== 'aucune' || r.ssid) await wifiDuBanc();

      coche('usine', 'Auto-test usine (30 s)');
      const depuis = serie ? serie.total : 0;                     // console débranchée pendant le Wi-Fi : « Console fermée »
      const u = await commande('test usine', /=== TEST USINE : (OK|ECHEC) \((\d+) echec\(s\)\) ===/, 40000);
      const brut = serie ? serie.tampon.slice(Math.max(0, depuis - (serie.total - serie.tampon.length))) : '';
      const lignes = [...brut.matchAll(/\[( OK |ECHEC| -- )\]\s+(\S+(?: \S+)?)\s{2,}(.*)/g)]
        .map(m => ({ ok: m[1] === ' OK ' ? true : m[1] === 'ECHEC' ? false : null, organe: m[2].trim(), detail: m[3].trim() }));
      rec.usine = { ok: !!u && u[1] === 'OK', lignes, t: Date.now() };
      if (!u) throw new Error('Auto-test usine : pas de verdict en 40 s.');
      if (u[1] !== 'OK') {
        const ko = lignes.filter(l => l.ok === false).map(l => `${l.organe} (${l.detail})`).join(', ');
        throw new Error(`Auto-test usine : ${u[2]} échec(s)${ko ? ' — ' + ko : ''}.`);
      }
      coche('usine', `Auto-test usine : ${lignes.filter(l => l.ok).length} vérifications OK`, 'fait');

      coche('web', 'Mots de passe de la page locale et du Wi-Fi d\'installation');
      await motDePasseWeb(rec);
      const ap = await motDePasseAp(rec);
      coche('web', `Page locale protégée (${rec.web.utilisateur}, mot de passe tiré ici, imprimé sur l'étiquette)`, ap ? 'fait' : 'attention',
        ap ? `Wi-Fi d'installation ${rec.ap.ssid} : mot de passe tiré ici, imprimé en QR sur l'étiquette.`
          : 'Wi-Fi d\'installation : le socle garde le mot de passe qu\'il tire lui-même (affiché sur son écran).');

      if (r.ssid) {
        coche('wifi', `Wi-Fi du banc (${r.ssid})`);
        const w = await commande(`wifi ${r.ssid} ${secrets.wifiMdp || ''}`.trim(), /(Connecte, adresse (\d+\.\d+\.\d+\.\d+))|(Echec de connexion)/, 35000);
        if (!w || !w[1]) throw new Error(w ? `Le socle n'a pas rejoint « ${r.ssid} » : mot de passe, ou réseau en 5 GHz seulement.` : 'Wi-Fi du banc : pas de réponse en 35 s.');
        rec.wifiBanc = w[2];
        coche('wifi', `Wi-Fi du banc rejoint (${w[2]})`, 'fait');
      }

      rec.liaison = r.liaison;
      if (r.liaison === 'serveur') {
        coche('liaison', 'Compte d\'appareil sur le serveur');
        const base = r.serveur.url.replace(/\/+$/, '');
        const rep = await appelServeur(base, '/api/admin/appareils', { methode: 'POST', corps: { id: rec.id }, jeton: authServeur() });
        if (rep.status === 401 && sessionValide()) {
          oublierSession();
          throw new Error('Session expirée : reconnecte-toi dans les réglages, puis « Reprendre la console ».');
        }
        if (!rep.ok) throw new Error(`Serveur : ${rep.d.erreur || 'HTTP ' + rep.status}.`);
        const d = rep.d;
        let hote = r.serveur.hote;
        if (!hote) hote = new URL(base).hostname;
        const port = +r.serveur.port || 8883;
        if (!await commande(`mqtt ${hote} ${port} ${rec.id} ${d.motDePasse}${port === 8883 ? ' tls' : ''}`, /MQTT enregistre/, 5000)) throw new Error('Le socle n\'a pas confirmé la commande mqtt.');
        coche('liaison', `Compte créé sur ${new URL(base).host} ; socle réglé pour ${hote}:${port}`, 'fait');
      } else if (r.liaison === 'broker') {
        coche('liaison', 'Broker de l\'atelier');
        const b = r.broker, port = +b.port || 1883, tls = port === 8883;
        const ligne = b.utilisateur ? `mqtt ${b.hote} ${port} ${b.utilisateur} ${secrets.brokerMdp}${tls ? ' tls' : ''}` : `mqtt ${b.hote} ${port}`;
        if (!await commande(ligne, /MQTT enregistre/, 5000)) throw new Error('Le socle n\'a pas confirmé la commande mqtt.');
        if (!b.utilisateur && tls && !await commande('mqtt tls on', /MQTT chiffre/, 5000)) throw new Error('Le socle n\'a pas confirmé « mqtt tls on ».');
        coche('liaison', `Socle réglé pour ${b.hote}:${port}`, 'fait');
      }

      rec.etape = 2; rec.echec = null;
      noter(rec, 'Étape 1 terminée : console, auto-test, mot de passe, liaison');
      sauver();
      procedure = null;
      await fermerConsole();
      message(`${rec.id} prêt pour le banc : débranche l'USB, fais les contrôles hors tension, puis branche le 12 V.`);
      relierBanc();
    } catch (e) {
      const texte = e && e.message ? e.message : String(e);
      cocheEchouee(texte);
      if (rec) echouer(rec, 1, texte); else invalider();
      message(texte, true);
    }
    invalider();
  }

  // ---------------------------------------------- contrôles manuels (12 V)
  // Fusible, bilames, thermofusibles, masse, 5,00 V, borniers, court-circuit :
  // rien de cela ne se lit par le réseau. L'opérateur les coche avant de
  // brancher le 12 V ; son nom et l'heure restent dans la fiche.
  const operateur = () => (memo.operateur || (session && session.login ? session.login.split('@')[0] : '') || '').trim();
  function validerControles(rec) {
    const v = vivant(rec.id);
    const coches_ = v.controles || new Set();
    const manque = CONTROLES.filter(([cle]) => !coches_.has(cle));
    if (manque.length) { message(`Contrôles manuels : il reste « ${manque[0][1]} »${manque.length > 1 ? ` et ${manque.length - 1} autre(s)` : ''}.`, true); return; }
    rec.controles = { t: Date.now(), par: operateur(), points: CONTROLES.map(([cle]) => cle) };
    delete v.controles;
    noter(rec, `Contrôles manuels faits${rec.controles.par ? ' par ' + rec.controles.par : ''} : ${CONTROLES.map(([, texte]) => texte.split(/ [:(]/)[0].toLowerCase()).join(' ; ')}`);
    sauver();
    invalider();
  }
  function blocControles(rec) {
    const v = vivant(rec.id);
    const faits = v.controles || (v.controles = new Set());
    return h('div', { class: 'controles-manuels' },
      h('p', { class: 'aide' }, h('b', {}, 'Avant de brancher le 12 V'), ' : ce que le logiciel ne voit pas. USB débranché, alimentation débranchée.'),
      h('ul', { class: 'liste-controles' }, CONTROLES.map(([cle, texte]) => {
        const id = `ctl-${rec.id}-${cle}`;
        return h('li', {}, h('input', { type: 'checkbox', id, 'data-controle': cle, 'data-id': rec.id, checked: faits.has(cle) }), h('label', { for: id }, texte));
      })),
      h('div', { class: 'boutons' }, bouton(faits.size === CONTROLES.length ? 'Contrôles faits : passer à la suite' : `Contrôles faits (${faits.size} sur ${CONTROLES.length})`,
        'controles-valider', { 'data-id': rec.id, 'aria-disabled': faits.size === CONTROLES.length ? null : 'true' }, 'btn')),
      operateur() ? null : h('p', { class: 'discret' }, 'Ton nom ou tes initiales, dans les réglages, signeront ces contrôles.'));
  }
  // Un socle repris déjà monté (12 V rebranché, en service) a passé ses
  // contrôles à son premier montage : on ne les redemande pas.
  const controlesAFaire = rec => !rec.controles && !rec.reprise;
  const resumeControles = rec => (rec.controles ? `contrôles manuels faits${rec.controles.par ? ' par ' + rec.controles.par : ''} le ${dateCourte(rec.controles.t)}` : '');

  // ------------------------------------------------------- arrêt d'urgence
  // « Tout couper » : l'essai et l'identification en cours s'arrêtent, et la
  // chauffe est suspendue quatre heures (le plus long que le socle accepte) :
  // plus aucun tapis n'est alimenté par le socle. Le geste sûr reste de
  // débrancher le 12 V. « Rétablir la chauffe » rend la main à la régulation.
  async function toutCouper(rec, { silencieux = false } = {}) {
    const fait = [];
    let erreur = '';
    for (const [action, params, texte] of [['stop-essai', {}, 'essai arrêté'], ['stop-identifier', {}, 'identification arrêtée'],
      ['entretien', { minutes: ENTRETIEN_MAX_MIN }, 'chauffe suspendue 4 h']]) {
      try { const r = await commander(rec, action, params); if (r.ok) fait.push(texte); }
      catch (e) { erreur = e.message; break; }
    }
    const coupe = fait.includes('chauffe suspendue 4 h');
    if (coupe) rec.coupe = { t: Date.now(), jusqua: Date.now() + ENTRETIEN_MAX_MIN * 60000 };
    noter(rec, coupe ? `Tout coupé par l'opérateur : ${fait.join(', ')}` : `Tout couper : le socle n'a pas tout confirmé (${fait.join(', ') || 'rien'})`);
    sauver();
    invalider(); invaliderBanc();
    // La raison d'un arrêt qui n'a pas pu partir reste à l'écran (elle n'est pas remplacée par « non confirmé »).
    if (!silencieux) {
      message(coupe ? `${rec.id} : tout est coupé (chauffe suspendue 4 h). « Rétablir la chauffe » pour reprendre.`
        : erreur ? `${rec.id}, tout couper : ${erreur} Débranche le 12 V.` : `${rec.id} : arrêt non confirmé. Débranche le 12 V.`, !coupe);
    }
    return coupe;
  }
  async function toutCouperBanc() {
    const liste = Object.values(reg.socles).filter(r => surLeBanc(r) && r.code && vivant(r.id).enLigne);
    if (!liste.length) { message('Aucun socle en ligne à couper d\'ici : débranche le 12 V du banc.', true); return; }
    const faits = await Promise.all(liste.map(r => toutCouper(r, { silencieux: true })));
    const ok = faits.filter(Boolean).length;
    message(ok === liste.length ? `Banc coupé : ${ok} socle(s), chauffe suspendue 4 h.` : `Banc : ${ok} socle(s) coupé(s) sur ${liste.length}. Débranche le 12 V des autres.`, ok !== liste.length);
  }
  async function retablirChauffe(rec) {
    try {
      const r = await commander(rec, 'entretien', { minutes: 0 });
      if (!r.ok) throw new Error(r.erreur || 'refusé');
      rec.coupe = null;
      noter(rec, 'Chauffe rétablie par l\'opérateur');
      sauver();
      message(`${rec.id} : chauffe rétablie.`);
    } catch (e) { message(`Rétablir la chauffe : ${e.message}`, true); }
    invalider(); invaliderBanc();
  }
  const coupeEnCours = rec => !!(rec.coupe && rec.coupe.jusqua > Date.now());
  // Dans la fiche et sur chaque carte du banc : toujours là tant que le socle
  // peut chauffer sur le banc.
  function boutonsArret(rec, petit = false) {
    if (!surLeBanc(rec)) return null;
    const v = vivant(rec.id);
    if (!rec.code) return petit ? null : h('p', { class: 'discret' }, 'Arrêt d\'urgence : le code de ce socle est sur un autre poste. Débranche le 12 V.');
    const classe = 'btn btn-petit' + (petit ? '' : ' btn-arret');
    return h('div', { class: 'boutons arret' },
      bouton('Tout couper', 'tout-couper', { 'data-id': rec.id, disabled: !v.enLigne, title: 'Arrête l\'essai et l\'identification, suspend la chauffe 4 h' }, classe + ' btn-danger'),
      coupeEnCours(rec) ? bouton('Rétablir la chauffe', 'retablir-chauffe', { 'data-id': rec.id, disabled: !v.enLigne }, 'btn btn-secondaire btn-petit') : null,
      coupeEnCours(rec) && !petit ? h('span', { class: 'discret' }, `Chauffe suspendue jusqu'à ${dateCourte(rec.coupe.jusqua)}.`) : null);
  }

  // ------------------------------------------------------- étape 2 : sondes
  async function lireSondes(rec, relire = false) {
    const v = vivant(rec.id);
    if (v.lecture || !rec.code) return;         // sans le code, la fiche le demande : pas d'erreur à chaque retour en ligne
    v.lecture = true;
    try {
      const r = await commander(rec, 'sondes', relire ? { relire: true } : {});
      v.inventaire = r.sondes || null;
      noterLiaisons(rec, v.inventaire);
    } catch (e) { v.inventaire = null; message(e.message, true); }
    v.lecture = false;
    invalider();
  }
  // Un socle repris en ligne a déjà ses sondes liées, d'un passage précédent :
  // ce que dit son bus vaut pour la fiche. Si chaque sonde est bien sur la
  // plaque de sa zone, c'est l'essai de chauffe qui le dira.
  function noterLiaisons(rec, inv) {
    if (!rec.reprise || rec.reprise.liaisons || rec.etat !== 'actif' || rec.etape > 3 || (rec.sondes || []).length >= NB_ZONES || !inv || !Array.isArray(inv.sondes)) return;
    rec.reprise.liaisons = true;               // une fois : un retour aux sondes se fait ensuite à la main
    const liees = inv.sondes.filter(x => x && Number.isInteger(x.zone) && x.zone >= 0 && x.zone < NB_ZONES && /^[0-9A-F]{16}$/.test(x.rom || ''))
      .map(x => ({ zone: x.zone + 1, rom: x.rom, t: Date.now() })).sort((a, b) => a.zone - b.zone);
    if (new Set(liees.map(x => x.zone)).size < NB_ZONES) {
      if (rec.etape === 3) { rec.etape = 2; noter(rec, 'Sondes à lier : toutes les zones n\'ont pas la leur'); }
      sauver();
      return;
    }
    rec.sondes = liees;
    if (rec.etape === 2) rec.etape = 3;
    noter(rec, `Sondes déjà liées dans le socle : ${liees.map(x => `zone ${x.zone} ${x.rom}`).join(', ')}`);
    sauver();
  }

  // Le code d'appairage tapé par l'opérateur (étiquette : quatre groupes de
  // six ; page locale du socle), ou le lien de son QR. Rendu en majuscules,
  // sans tirets ni espaces.
  function lireCode(saisie, id) {
    const t = String(saisie || '').trim();
    const lien = /(?:#a\/|terrarium:)(terra[0-9A-Za-z]{6})[/:]([A-Za-z0-9]{24})$/.exec(t);
    if (lien) {
      if (lien[1] !== id) throw new Error(`Ce lien est celui de ${lien[1]}, pas de ${id}.`);
      return lien[2].toUpperCase();
    }
    const c = t.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (c.length !== 24) throw new Error(`Un code d'appairage fait 24 caractères (${c.length} ici) : quatre groupes de six, sur l'étiquette du socle.`);
    return c;
  }
  // Le socle lui-même dit si le code est le sien : une lecture qui l'exige
  // (« globaux », sans effet), signée avec lui. Il ne part jamais en clair :
  // un firmware d'avant les commandes signées passe par l'USB.
  async function validerCode(rec, saisie) {
    const v = vivant(rec.id);
    if (v.tache) return;
    const refus = texte => { v.erreurCode = texte; invalider(); };
    let code;
    try { code = lireCode(saisie, rec.id); } catch (e) { return refus(e.message); }
    if (!client || !client.connected || !v.enLigne) return refus('Le socle doit être en ligne sur le banc pour vérifier son code.');
    const proto = (v.sante && v.sante.proto) || rec.proto || 0;
    if (proto < PROTO_SIGNE || !crypto.subtle) return refus('Firmware d\'avant les commandes signées : son code partirait en clair sur le réseau. « Reprendre sur ce poste (USB) ».');
    v.tache = { type: 'code' };
    v.erreurCode = '';
    invalider();
    try {
      const r = await commander({ id: rec.id, proto }, 'globaux', {}, { code });
      if (!r.ok) {
        throw new Error(/signature|jeton/.test(r.erreur || '')
          ? `Code refusé par le socle : ce n'est pas le sien.${/[IO01]/.test(code) ? ' Un code n\'a ni I, ni O, ni 0, ni 1.' : ' Relis-le sur son étiquette.'}`
          : `Le socle répond : ${r.erreur || 'refus'}.`);
      }
      rec.code = code;
      rec.proto = proto;
      noter(rec, 'Code d\'appairage tapé sur ce poste, vérifié par le socle');
      sauver();
      message(`${rec.id} : code accepté par le socle.`);
    } catch (e) { v.erreurCode = e.message; }
    v.tache = null;
    invalider();
    if (rec.code) lireSondes(rec);
  }

  async function identifier(rec, z) {
    const v = vivant(rec.id);
    if (v.tache) return;
    let suivante = null;
    // depart : la température de chaque sonde au lancement, pour montrer ce
    // que prend celle qu'on serre (le firmware compare de même).
    v.tache = { type: 'identifier', zone: z, fin: Date.now() + IDENTIFICATION_MS, depart: tempsSondes(v.inventaire) };
    rec.echec = null;
    invalider();
    try {
      const r = await commander(rec, 'identifier', { z: z - 1 });
      if (!r.ok) throw new Error(r.erreur || r.message || 'refusé');
      const limite = Date.now() + IDENTIFICATION_MS + 15000;
      let resultat = '';
      await attendre(1000);
      while (Date.now() < limite) {
        const s_ = await commander(rec, 'sondes');
        const inv = s_.sondes || {};
        v.inventaire = inv;
        if (v.tache && !v.tache.depart) v.tache.depart = tempsSondes(inv);
        if (inv.identification && inv.identification.zone === z) {
          v.tache.fin = Date.now() + inv.identification.restantS * 1000;
          invalider();
          await attendre(delais.sondage);
          continue;
        }
        resultat = inv.resultat || '';
        break;
      }
      const ok = new RegExp(`^Zone ${z} : sonde ([0-9A-F]{16}) identifiee`).exec(resultat);
      if (!ok) {
        throw new Error(new RegExp(`^Zone ${z} : identification abandonnee`).test(resultat)
          ? `Zone ${z} : aucune sonde n'a pris 1 °C. La serrer plus longtemps dans la main ; sinon, son câblage.`
          : `Zone ${z} : identification interrompue${resultat ? ' (' + resultat + ')' : ''}.`);
      }
      rec.sondes = (rec.sondes || []).filter(x => x.zone !== z && x.rom !== ok[1]);
      rec.sondes.push({ zone: z, rom: ok[1], t: Date.now() });
      rec.sondes.sort((a, b) => a.zone - b.zone);
      noter(rec, `Sonde ${ok[1]} liée à la zone ${z}`);
      if (rec.sondes.length >= NB_ZONES) {
        rec.etape = 3;
        noter(rec, 'Étape 2 terminée : sondes liées');
        message(`${rec.id} : sondes liées. Place-les sur leurs plaques, tapis branchés, pour l'essai de chauffe.`);
      } else suivante = [1, 2].find(n => !rec.sondes.some(x => x.zone === n));
      sauver();
    } catch (e) {
      echouer(rec, 2, e.message);
      message(e.message, true);
    }
    v.tache = null;
    invalider();
    // Zone reconnue : l'identification de la suivante part d'elle-même.
    if (suivante) {
      message(`Zone ${z} reconnue. Prends la sonde de la zone ${suivante} dans ta main.`);
      setTimeout(() => {
        if (rec.etat === 'actif' && rec.etape === 2 && !vivant(rec.id).tache && !rec.sondes.some(x => x.zone === suivante)) identifier(rec, suivante);
      }, delais.enchainement);
    }
  }

  // ------------------------------------------------------ étape 3 : chauffe
  // Lever les défauts (action « reset », signée) : le socle les garde même
  // après un redémarrage, pour ne jamais rechauffer seul une zone en panne.
  async function leverDefauts(rec) {
    try {
      const r = await commander(rec, 'reset');
      if (!r.ok) throw new Error(r.erreur || r.message || 'refusé');
      noter(rec, 'Défauts levés depuis l\'atelier');
      sauver();
      message(`${rec.id} : défauts levés. S'ils reviennent, la cause est toujours là (câblage des sondes, masse).`);
    } catch (e) {
      message(`Lever les défauts : ${e.message}`, true);
    }
    invalider();
  }

  // Le verdict d'un essai, écrit ici à partir des nombres du socle (firmware
  // 3.6 : « bilan »). Un firmware plus ancien ne donne qu'une phrase, gardée
  // telle quelle.
  function texteEssai(z, b) {
    const hausse = degres(b.hausse), temps = secondes(b.secondes);
    switch (b.verdict) {
      case 'ok': return `${hausse} en ${temps}, soit ${b.pente.toFixed(2)} °C/min${b.autre >= 0.2 ? ` ; l'autre sonde ${degres(b.autre)} (plaques voisines ?)` : ''}`;
      case 'echec': return `${hausse} en ${temps} : la plaque ne chauffe pas. 12 V, tapis, bilame, MOSFET (borne ${BORNES[z - 1]}), sonde bien plaquée ?`;
      case 'inversees': return `c'est l'autre sonde qui a pris ${degres(b.autre)} : sondes ou tapis croisés. Refais l'étape 2 (sondes), ou inverse les tapis`;
      case 'arrete': return `arrêté par sécurité à ${(b.depart + b.hausse).toFixed(1)} °C (${hausse} en ${temps}) : trop près de la coupure de la zone`;
      case 'defaut': return 'interrompu : la zone est passée en défaut';
      case 'annule': return `arrêté à la demande (${hausse} en ${temps})`;
      default: return 'pas de verdict';
    }
  }
  // Les pentes déjà mesurées pour cette zone sur les autres socles du lot.
  function pentesDuLot(rec, z) {
    return Object.values(reg.socles).filter(x => x.id !== rec.id && x.lot === rec.lot)
      .map(x => (x.chauffe || []).find(c => c.zone === z && c.ok && c.pente > 0)).filter(Boolean).map(c => c.pente).sort((a, b) => a - b);
  }
  const mediane = t => (t.length % 2 ? t[(t.length - 1) / 2] : (t[t.length / 2 - 1] + t[t.length / 2]) / 2);
  // Un socle qui chauffe nettement moins (ou plus) vite que le reste du lot :
  // tapis faible, sonde mal plaquée, plaque d'une autre série. Signalé, pas refusé.
  function ecartDuLot(rec, z, pente) {
    const e = horsDuLot(pente, pentesDuLot(rec, z));
    return e && { mediane: e.mediane, n: e.n, sens: e.sens === 'bas' ? 'lent' : 'rapide' };
  }

  async function essais(rec) {
    const v = vivant(rec.id);
    if (v.tache) return;
    rec.echec = null;
    rec.chauffe = [];
    // Sur le banc, l'heure ne compte pas (firmware 3.6) : sans cela, la consigne
    // de nuit d'une zone fraîche, sous la température de l'atelier, fait refuser l'essai le soir.
    const banc = comparerVersions(versionDuSocle(rec), VERSION_BANC) >= 0;
    const penteMin = +reg.reglages.penteMin || 0;
    try {
      for (let z = 1; z <= NB_ZONES; z++) {
        // depart : la température de la zone au lancement ; hausse : ce que sa
        // sonde doit gagner pour le verdict (le socle le dit en lançant l'essai).
        v.tache = { type: 'essai', zone: z, debut: Date.now(), fin: Date.now() + ESSAI_MAX_MS, depart: tempZone(v, z), hausse: ESSAI_HAUSSE };
        invalider();
        const r = await commander(rec, 'essai', { z: z - 1, ...(banc ? { banc: true } : {}) });
        if (!r.ok) throw new Error(`Zone ${z} : ${r.erreur || r.message || 'essai refusé'}`);
        const gagne = /gagne (\d+(?:\.\d+)?) C/.exec(r.message || '');
        if (gagne && v.tache) v.tache.hausse = parseFloat(gagne[1]);
        const limite = Date.now() + 11 * 60000;
        let resultat = '', bilan = null;
        while (Date.now() < limite) {
          await attendre(delais.essai);
          const rep = await commander(rec, 'essai');
          const e = rep.essai || {};
          if (e.zone === z) { v.tache.fin = Date.now() + (e.restantS || 0) * 1000; invalider(); continue; }
          if (e.zone === 0) {
            resultat = e.resultat || '';
            const b = e.bilan || rep.bilan;
            if (b && b.zone === z && typeof b.verdict === 'string' && b.verdict) bilan = b;
            break;
          }
        }
        // Le verdict : les nombres du socle s'il les donne, sa phrase sinon.
        let ok, texte, fiche = {};
        if (bilan) {
          const pente = Number(bilan.pente) || 0;
          fiche = { verdict: bilan.verdict, hausse: Number(bilan.hausse) || 0, secondes: Number(bilan.secondes) || 0, pente,
            depart: Number(bilan.depart) || 0, autre: Number(bilan.autre) || 0, banc: !!bilan.banc };
          ok = bilan.verdict === 'ok';
          texte = texteEssai(z, fiche);
          if (ok && penteMin > 0 && pente < penteMin) {
            ok = false;
            texte += ` : sous le minimum de l'atelier (${penteMin.toFixed(2)} °C/min). Tapis faible, sonde mal plaquée ?`;
          }
          const ecart = ok ? ecartDuLot(rec, z, pente) : null;
          if (ecart) { fiche.ecart = ecart; texte += ` — ${ecart.sens === 'lent' ? 'nettement plus lent' : 'nettement plus rapide'} que le lot (médiane ${ecart.mediane.toFixed(2)} °C/min sur ${ecart.n} socles) : à regarder`; }
        } else {
          ok = new RegExp(`^zone ${z} OK`, 'i').test(resultat);
          texte = resultat || 'pas de verdict en 11 min';
        }
        rec.chauffe.push({ zone: z, ok, texte, t: Date.now(), ...fiche });
        noter(rec, bilan ? `Essai de chauffe zone ${z} : ${ok ? 'OK' : 'ÉCHEC'} — ${texte}` : `Essai de chauffe zone ${z} : ${resultat || 'pas de verdict'}`);
        sauver();
        if (!ok) {
          throw new Error(bilan ? `Essai de chauffe, zone ${z} : ${texte}${/[.?]$/.test(texte) ? '' : '.'}`
            : resultat ? `Essai de chauffe : ${resultat}` : `Zone ${z} : pas de verdict en 11 min.`);
        }
      }
      if (reg.reglages.sansRodage) {
        passerRodage(rec, 'sans rodage (réglage de l\'atelier)');
        message(`${rec.id} : essais réussis ; sans rodage, place à l'étiquette.`);
      } else {
        demarrerRodage(rec);
        message(`${rec.id} : essais réussis, rodage de ${reg.reglages.rodageH} h lancé.`);
      }
    } catch (e) {
      echouer(rec, 3, e.message);
      message(e.message, true);
    }
    v.tache = null;
    invalider();
  }

  // Revenir en arrière sans repasser par l'USB : aux sondes depuis les essais
  // (verdict « sondes inversées »), aux essais depuis le rodage ou depuis un
  // socle prêt resté sur le banc (après une réparation : fil déplacé, tapis
  // rebranché). Une fois préparé pour l'expédition, le socle a oublié le Wi-Fi
  // du banc : il ne revient que par la console.
  const retourPossible = rec => rec.liaison && rec.liaison !== 'aucune'
    && ((rec.etat === 'actif' && rec.etape === 4) || (rec.etat === 'pret' && !(rec.expedition && rec.expedition.verifie)));
  function revenirAuxEssais(rec) {
    if (!retourPossible(rec) || vivant(rec.id).tache) return;
    noter(rec, rec.etape === 4 ? 'Retour aux essais de chauffe (rodage arrêté)' : 'Retour aux essais de chauffe');
    Object.assign(rec, { etat: 'actif', etape: 3, echec: null, chauffe: [], rodage: null, expedition: null });
    sauver();
    relierBanc();
    invalider();
    invaliderBanc();
  }
  function revenirAuxSondes(rec) {
    if (rec.etat !== 'actif' || rec.etape !== 3 || vivant(rec.id).tache) return;
    noter(rec, 'Retour aux sondes : à identifier de nouveau');
    Object.assign(rec, { etape: 2, echec: null, sondes: [], chauffe: [] });
    vivant(rec.id).inventaire = null;
    sauver();
    invalider();
    lireSondes(rec);
  }
  // Sans le code d'appairage, pas d'essai de chauffe (commande signée) ; le
  // rodage, lui, ne fait qu'observer le socle : il peut partir, c'est noté.
  function rodageSeul(rec) {
    if (rec.etat !== 'actif' || rec.etape < 2 || rec.etape > 3 || !vivant(rec.id).enLigne) return;
    noter(rec, 'Essais de chauffe non faits (code d\'appairage absent de ce poste)');
    rec.chauffe = [];
    demarrerRodage(rec);
    message(`${rec.id} : rodage de ${reg.reglages.rodageH} h lancé, sans essai de chauffe.`);
    invalider();
    invaliderBanc();
  }
  // Fin du contrôle d'un socle repris en ligne : il repart tel quel. Rien ne
  // lui est envoyé (il garde son Wi-Fi, ses réglages, son historique) ; la
  // fiche quitte le banc, et le code d'appairage ce poste.
  function finirControle(rec, annule = false) {
    const avant = (rec.reprise && rec.reprise.expedition) || null;
    rec.etat = 'expedie';
    rec.etape = 5;
    rec.echec = null;
    rec.expedition = { ...(avant || {}), date: (avant && avant.date) || Date.now(), ...(annule ? {} : { controle: Date.now() }) };
    delete rec.code;
    delete rec.web;
    delete rec.ap;
    delete rec.reprise;
    noter(rec, annule ? 'Reprise annulée : le socle retrouve sa place, rien ne lui a été envoyé'
      : 'Contrôle terminé : le socle repart tel quel (Wi-Fi, réglages et historique gardés) ; code d\'appairage effacé de l\'atelier');
    sauver();
    abonner();
    message(annule ? `${rec.id} : reprise annulée.` : `${rec.id} : contrôle terminé, il repart tel quel.`);
    invalider();
    invaliderBanc();
  }

  // ------------------------------------------------------- étape 4 : rodage
  function demarrerRodage(rec) {
    const debut = Date.now();
    rec.etape = 4; rec.echec = null;
    rec.rodage = { debut, fin: debut + (+reg.reglages.rodageH || 24) * 3600000, incidents: [], verdict: null, seuils: { ...reg.reglages.rodageSeuils } };
    noter(rec, `Rodage lancé (${reg.reglages.rodageH} h)`);
    sauver();
    // Un relevé toutes les 5 s pendant le rodage : le serveur garde tout (prototype ou série).
    if (reg.reglages.rodageSuivi !== false && suiviPossible(rec) && !suiviDe(rec)) {
      rec.rodage.suivi = true;
      reglerSuivi(rec, true);
    }
  }

  // Passer le rodage (bouton de l'étape 4, ou réglage « sans rodage ») : c'est
  // noté au journal du socle et au registre, et le socle va à l'étiquette.
  function passerRodage(rec, texte) {
    const t = Date.now();
    if (!rec.rodage) rec.rodage = { debut: t, fin: t, incidents: [], verdict: null };
    rec.rodage.verdict = { ok: true, texte, t, passe: true };
    noter(rec, `Rodage passé : ${texte}`);
    Object.assign(rec, { etat: 'pret', etape: 5, echec: null });
    sauver();
    invalider();
  }

  async function conclureRodage(rec, force = '') {
    const ro = rec.rodage;
    let ok, texte;
    if (force) {
      ok = force === 'ok';
      texte = ok ? 'Validé par l\'opérateur' : 'Incident constaté par l\'opérateur';
    } else {
      const r = await commander(rec, 'etat');
      const ecouleS = (Date.now() - ro.debut) / 1000;
      const redemarre = !(r.uptime >= ecouleS - 90);
      const defauts = (r.zones || []).map((z, i) => (defautDe(z) ? `zone ${i + 1} : ${defautDe(z)}` : '')).filter(Boolean);
      const graves = ro.incidents.filter(i => i.grave).map(i => i.texte);
      const problemes = [...new Set([...(redemarre ? [`a redémarré pendant le rodage (en marche depuis ${duree(r.uptime * 1000)})`] : []), ...defauts, ...graves])];
      ok = !problemes.length;
      texte = ok ? `En marche depuis ${duree(r.uptime * 1000)}, sans redémarrage ni défaut` : problemes.join(' ; ');
    }
    ro.verdict = { ok, texte, t: Date.now(), force: force || undefined };
    noter(rec, `Rodage : ${ok ? 'réussi' : 'échoué'} — ${texte}`);
    if (ro.suivi && suiviPossible(rec) && suiviDe(rec)) reglerSuivi(rec, false);
    if (ok) { rec.etat = 'pret'; rec.etape = 5; rec.echec = null; }
    else rec.echec = { etape: 4, texte, t: Date.now() };
    sauver();
    invalider();
  }
  // Vérifie les rodages arrivés à terme (socle en ligne requis) ; ceux des
  // socles reliés au serveur, c'est le serveur qui les conclut.
  async function surveillerRodages() {
    // Le suivi rapproché lancé pour le rodage se coupe quand le verdict est là (posé ici ou par le serveur).
    for (const rec of Object.values(reg.socles)) {
      const ro = rec.rodage;
      if (ro && ro.verdict && ro.suivi && suiviPossible(rec) && suiviDe(rec) && !vivant(rec.id).tache) { ro.suivi = false; await reglerSuivi(rec, false); }
    }
    for (const rec of Object.values(reg.socles)) {
      if (!rodageIci(rec) || rec.liaison === 'aucune' || Date.now() < rec.rodage.fin) continue;
      const v = vivant(rec.id);
      if (v.conclusion || !client || !client.connected) continue;
      v.conclusion = true;
      try { await conclureRodage(rec); } catch (e) { /* hors ligne : on réessaiera */ }
      v.conclusion = false;
    }
  }
  function recommencerRodage(rec) {
    noter(rec, 'Rodage recommencé');
    demarrerRodage(rec);
    invalider();
  }

  // ----------------------------------------------------- étape 5 : étiquette
  function lienEtiquette(rec) {
    let u;
    try { u = new URL(reg.reglages.urlApp || './', location.href); } catch (e) { u = null; }
    const local = u && u.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
    if (!u || (u.protocol !== 'https:' && !local)) return `terrarium:${rec.id}:${rec.code}`;
    return `${u.origin}${u.pathname.replace(/[^/]*$/, '')}#a/${rec.id}/${rec.code}`;
  }
  // L'adresse d'aide imprimée : celle des réglages, sinon l'aide de l'application.
  function adresseAide() {
    const e = reg.reglages.etiquette;
    if (e.aide) return e.aide.replace(/^https?:\/\//, '');
    try {
      const u = new URL(reg.reglages.urlApp || './', location.href);
      return /^https?:$/.test(u.protocol) ? `${u.host}${u.pathname.replace(/[^/]*$/, '')}aide.html` : '';
    } catch (err) { return ''; }
  }
  // Les dessins font 300 unités de large : la largeur imprimée moins 2 mm de chaque côté.
  const LARGEUR_DESSIN = 300;
  function outilsDessin() {
    const L = LARGEUR_DESSIN;
    const t = (x, y, contenu, attrs = {}) => s('text', { x, y, 'font-family': 'sans-serif', 'font-size': 10, ...attrs }, contenu);
    // Centré (taille toujours donnée) ; une ligne trop longue pour la largeur est resserrée plutôt que coupée.
    const c = (y, contenu, attrs) => {
      const taille = attrs['font-size'];
      const large = String(contenu).length * taille * (attrs['font-family'] === 'monospace' ? 0.61 : 0.52);
      return t(L / 2, y, contenu, { 'text-anchor': 'middle', ...attrs, ...(large > L - 16 ? { textLength: L - 16, lengthAdjust: 'spacingAndGlyphs' } : {}) });
    };
    const qr = (texte, x, y, cote) => {
      const q = self.QR.chemin(texte, { marge: 1 });
      return s('g', { transform: `translate(${x} ${y}) scale(${cote / q.cote})` },
        s('rect', { width: q.cote, height: q.cote, fill: '#fff' }),
        s('path', { d: q.d, fill: '#000', 'shape-rendering': 'crispEdges' }));
    };
    const cadre = (haut, nom, noeuds) => s('svg', { xmlns: SVG_NS, width: L, height: haut, viewBox: `0 0 ${L} ${haut}`, role: 'img', 'aria-label': nom },
      s('rect', { width: L, height: haut, fill: '#fff' }), ...noeuds);
    return { L, t, c, qr, cadre };
  }
  // L'étiquette du client, sous le socle et sur la boîte : la marque et le
  // produit, « Scannez pour installer » et le QR du lien d'installation, la
  // référence et le code en clair (pour une saisie à la main), le Wi-Fi
  // d'installation en QR (l'appareil photo le rejoint sans rien recopier), la
  // page locale et l'adresse d'aide. Rien qui ne parle qu'à l'atelier.
  function etiquetteSvg(rec) {
    const e = reg.reglages.etiquette;
    const { L, t, c, qr, cadre } = outilsDessin();
    const mono = { 'font-family': 'monospace' }, gris = { fill: '#333' };
    const n = [];
    let y = 24;
    n.push(c(y, e.marque || e.produit || 'Socle chauffant', { 'font-size': 16, 'font-weight': 700 }));
    if (e.marque && e.produit) { y += 15; n.push(c(y, e.produit, { 'font-size': 11 })); }
    y += 21; n.push(c(y, 'Scannez pour installer', { 'font-size': 13, 'font-weight': 700 }));
    y += 7; n.push(qr(lienEtiquette(rec), (L - 232) / 2, y, 232)); y += 232;
    y += 19; n.push(c(y, rec.id, { ...mono, 'font-size': 15, 'font-weight': 700 }));
    y += 18; n.push(c(y, rec.code.match(/.{1,6}/g).join('-'), { ...mono, 'font-size': 12.5 }));
    y += 13; n.push(c(y, 'Référence et code d\'appairage : gardez-les pour vous', { 'font-size': 9, ...gris }));
    y += 9; n.push(s('line', { x1: 14, x2: L - 14, y1: y, y2: y, stroke: '#000', 'stroke-width': 0.6 }));
    if (rec.ap) {
      y += 8; n.push(qr(`WIFI:T:WPA;S:${rec.ap.ssid};P:${rec.ap.motDePasse};;`, 14, y, 100));
      n.push(t(124, y + 13, 'Wi-Fi d\'installation', { 'font-size': 11, 'font-weight': 700 }),
        t(124, y + 29, rec.ap.ssid, { ...mono, 'font-size': 9.5 }),
        t(124, y + 49, 'Mot de passe', { 'font-size': 9, ...gris }),
        t(124, y + 64, rec.ap.motDePasse, { ...mono, 'font-size': 13, 'font-weight': 700 }),
        t(124, y + 84, 'ou visez ce QR avec', { 'font-size': 9, ...gris }),
        t(124, y + 95, 'l\'appareil photo', { 'font-size': 9, ...gris }));
      y += 100;
    } else {
      y += 15; n.push(c(y, 'Wi-Fi d\'installation : mot de passe sur l\'écran du socle', { 'font-size': 9.5 }));
    }
    if (rec.web) { y += 16; n.push(c(y, `Page locale : ${rec.web.utilisateur} / ${rec.web.motDePasse}`, { ...mono, 'font-size': 9.5 })); }
    const aide = adresseAide();
    if (aide) { y += 15; n.push(c(y, `Aide : ${aide}`, { 'font-size': 9.5 })); }
    return cadre(y + 10, `Étiquette de ${rec.id}`, n);
  }
  // La plaque signalétique, fixe sur le socle : qui l'a fabriqué (nom, adresse
  // postale et électronique), quel produit, quel exemplaire, quelle
  // alimentation. Les marquages réglementaires (CE, poubelle barrée, Triman)
  // ont des dessins officiels : ils s'ajoutent une fois la conformité établie,
  // sur la place laissée libre en bas — pas avant, et pas dessinés à la main.
  const plaqueActive = () => { const e = reg.reglages.etiquette; return !!(e.plaque && e.fabricant.trim() && e.adresse.trim()); };
  function plaqueSvg(rec) {
    const e = reg.reglages.etiquette;
    const { L, t, c, cadre } = outilsDessin();
    const mono = { 'font-family': 'monospace' };
    const lot = (reg.lots.find(l => l.id === rec.lot) || { nom: '' }).nom;
    const n = [];
    let y = 22;
    n.push(c(y, e.marque || e.fabricant, { 'font-size': 14, 'font-weight': 700 }));
    y += 15; n.push(c(y, e.modele || e.produit || 'Socle chauffant', { 'font-size': 11 }));
    y += 9; n.push(s('line', { x1: 14, x2: L - 14, y1: y, y2: y, stroke: '#000', 'stroke-width': 0.6 }));
    y += 16; n.push(t(14, y, `N° de série : ${rec.id}`, { ...mono, 'font-size': 11, 'font-weight': 700 }));
    if (lot) { y += 13; n.push(t(14, y, lot, { 'font-size': 9.5 })); }
    // « 12 V ⎓ 3 A » : le symbole du courant continu est dessiné (un trait plein
    // sur un trait interrompu), aucune police n'est à trouver à l'impression.
    y += 17;
    const entree = `Entrée : ${USINE.volts} V`, large = entree.length * 11 * 0.6;
    n.push(t(14, y, entree, { ...mono, 'font-size': 11 }),
      s('path', { d: `M${20 + large} ${y - 7}h13M${20 + large} ${y - 3}h3m2 0h3m2 0h3`, stroke: '#000', 'stroke-width': 1.1, fill: 'none' }),
      t(39 + large, y, `${USINE.amperes} A`, { ...mono, 'font-size': 11 }));
    y += 13; n.push(t(14, y, 'Bloc secteur certifié, 3 A au moins. Usage intérieur.', { 'font-size': 9 }));
    y += 9; n.push(s('line', { x1: 14, x2: L - 14, y1: y, y2: y, stroke: '#000', 'stroke-width': 0.6 }));
    y += 14; n.push(t(14, y, `Fabricant : ${e.fabricant.trim()}`, { 'font-size': 9.5, 'font-weight': 700 }));
    for (const ligne of e.adresse.split(/\n|, ?/).map(x => x.trim()).filter(Boolean).slice(0, 4)) { y += 12; n.push(t(14, y, ligne, { 'font-size': 9.5 })); }
    if (e.email.trim()) { y += 12; n.push(t(14, y, e.email.trim(), { 'font-size': 9.5 })); }
    // Place des marquages (14 mm) : vide tant que la conformité n'est pas établie.
    return cadre(y + 12 + 72, `Plaque signalétique de ${rec.id}`, n);
  }

  // ------------------------------------------------- contrôle de sortie
  // Avant l'étiquette, ce que le socle dit de lui-même : aucun défaut, pas de
  // chauffe suspendue, consignes et alimentation d'usine, mises à jour
  // automatiques actives, accès support fermé, page locale protégée. Un écart
  // retient l'étiquette. « Remettre d'usine » corrige ce qui se corrige d'ici ;
  // un défaut ne se lève qu'à la main, sa cause réparée. Un champ que le
  // firmware ne donne pas n'est pas jugé.
  function ecartsDeSortie(etat, globaux) {
    const e = [];
    const differe = (v, attendu, tolerance = 0.05) => v !== undefined && v !== null && !(Math.abs(Number(v) - attendu) <= tolerance);
    (etat.zones || []).forEach((z, i) => {
      const u = USINE.zones[i] || USINE.zones[0];
      const d = defautDe(z);
      if (d) e.push({ cle: 'defaut', texte: `zone ${i + 1} en défaut (${d})`, corrige: false });
      if (z.autotune === true) e.push({ cle: 'autotune', zone: i, texte: `zone ${i + 1} : réglage automatique en cours`, corrige: true });
      const ecarts = [];
      if (differe(z.jour, u.jour)) ecarts.push(`jour à ${Number(z.jour).toFixed(1)} °C (usine : ${u.jour})`);
      if (differe(z.nuit, u.nuit)) ecarts.push(`nuit à ${Number(z.nuit).toFixed(1)} °C (usine : ${u.nuit})`);
      if (differe(z.max, USINE.max)) ecarts.push(`coupure à ${Number(z.max).toFixed(1)} °C (usine : ${USINE.max})`);
      if (differe(z.bande, USINE.bande)) ecarts.push(`bande de ${Number(z.bande).toFixed(1)} °C (usine : ${USINE.bande})`);
      if (differe(z.rampe, USINE.rampe, 0)) ecarts.push(`rampe de ${z.rampe} min (usine : ${USINE.rampe})`);
      if (differe(z.debutJour, USINE.debutJour, 0) || differe(z.debutNuit, USINE.debutNuit, 0)) ecarts.push('heures du jour et de la nuit changées');
      if (ecarts.length) e.push({ cle: 'zone', zone: i, texte: `zone ${i + 1} : ${ecarts.join(', ')}`, corrige: true });
    });
    if (Number(etat.entretienS) > 0) e.push({ cle: 'entretien', texte: `chauffe suspendue (encore ${secondes(etat.entretienS)})`, corrige: true });
    const sante = etat.sante || {};
    if (sante.service && sante.service.actif) e.push({ cle: 'support', texte: 'accès support ouvert', corrige: true });
    if (sante.webProtege === false) e.push({ cle: 'web', texte: 'page locale sans mot de passe (reprendre à l\'étape 1)', corrige: false });
    if (globaux) {
      const alim = [];
      if (differe(globaux.amperes, USINE.amperes)) alim.push(`${globaux.amperes} A (usine : ${USINE.amperes})`);
      if (differe(globaux.watts, USINE.watts, 0.5)) alim.push(`${globaux.watts} W par tapis (usine : ${USINE.watts})`);
      if (differe(globaux.volts, USINE.volts)) alim.push(`${globaux.volts} V (usine : ${USINE.volts})`);
      if (alim.length) e.push({ cle: 'alim', texte: `alimentation déclarée : ${alim.join(', ')}`, corrige: true });
      if (globaux.majAuto === false) e.push({ cle: 'maj', texte: 'mises à jour automatiques coupées', corrige: true });
      if (globaux.saisonActive === true || globaux.saisonsActives === true) e.push({ cle: 'saison', texte: 'saisons activées', corrige: true });
      if (Number(globaux.vacancesDebut) || Number(globaux.vacancesFin) || etat.vacances === true) e.push({ cle: 'vacances', texte: 'vacances programmées', corrige: true });
    }
    return e;
  }
  async function corrigerSortie(rec, ecarts) {
    for (const x of ecarts.filter(y => y.corrige)) {
      const u = USINE.zones[x.zone] || USINE.zones[0];
      const [action, params] = {
        zone: ['zone', { z: x.zone, jour: u.jour, nuit: u.nuit, max: USINE.max, bande: USINE.bande, rampe: USINE.rampe, debutJour: USINE.debutJour, debutNuit: USINE.debutNuit }],
        autotune: ['stop-autotune', { z: x.zone }],
        entretien: ['entretien', { minutes: 0 }],
        support: ['service', { op: 'fermer' }],
        alim: ['globaux', { amperes: USINE.amperes, watts: USINE.watts, volts: USINE.volts }],
        maj: ['globaux', { majAuto: true }],
        saison: ['globaux', { saisonActive: false, saisonsActives: false }],
        vacances: ['globaux', { vacancesDebut: 0, vacancesFin: 0 }]
      }[x.cle];
      const r = await commander(rec, action, params);
      if (!r.ok) throw new Error(`Contrôle de sortie, ${x.texte} : ${r.erreur || 'refusé par le socle'}.`);
    }
  }
  async function controleSortie(rec, { corriger = false } = {}) {
    const lire = async () => {
      const etat = await commander(rec, 'etat');
      if (!etat.ok) throw new Error(`Contrôle de sortie : ${etat.erreur || 'le socle ne donne pas son état'}.`);
      // Les réglages globaux sont protégés : commande signée. Un firmware qui ne les donne pas n'est jugé que sur son état.
      const globaux = await commander(rec, 'globaux').then(g => (g.ok ? g : null), () => null);
      return ecartsDeSortie(etat, globaux);
    };
    let ecarts = await lire(), corriges = [];
    if (corriger && ecarts.some(x => x.corrige)) {
      corriges = ecarts.filter(x => x.corrige).map(x => x.texte);
      await corrigerSortie(rec, ecarts);
      ecarts = await lire();
    }
    rec.sortie = { t: Date.now(), ok: !ecarts.length, ecarts: ecarts.map(x => ({ texte: x.texte, corrige: x.corrige })), corriges, par: operateur() };
    if (corriges.length) { rec.coupe = null; noter(rec, `Contrôle de sortie : remis d'usine (${corriges.join(' ; ')})`); }
    noter(rec, ecarts.length ? `Contrôle de sortie : ${ecarts.map(x => x.texte).join(' ; ')}` : 'Contrôle de sortie : rien à signaler');
    sauver();
    return rec.sortie;
  }
  // Dans une procédure de l'étape 5 : le contrôle, avec sa coche. Un écart arrête la procédure.
  async function etapeSortie(rec, corriger) {
    coche('sortie', 'Contrôle de sortie : défauts, réglages d\'usine, mises à jour, accès support');
    const so = await controleSortie(rec, { corriger });
    if (!so.ok) throw new Error(`Contrôle de sortie : ${so.ecarts.map(x => x.texte).join(' ; ')}.`);
    coche('sortie', so.corriges.length ? `Contrôle de sortie : remis d'usine (${so.corriges.join(' ; ')})`
      : 'Contrôle de sortie : aucun défaut, réglages d\'usine, mises à jour automatiques actives, accès support fermé', 'fait');
  }

  async function preparerExpedition(rec, { port = null, ident: identLue = null, corriger = false } = {}) {
    try { await ouvrirConsole(port); }
    catch (e) { if (e && e.name !== 'NotFoundError') message(e.message || String(e), true); return; }
    procedure = { id: rec.id, etape: 5, coches: [],
      plan: ['identite', ...(rec.web ? [] : ['web']), 'sortie', 'wifi', ...(rec.liaison === 'broker' && reg.reglages.broker.oublier ? ['broker'] : []), 'historique'] };
    try {
      coche('identite', 'Identité du socle');
      const ident = identLue || await lireIdentite();
      if (ident.id !== rec.id) throw new Error(`Ce socle est ${ident.id}, pas ${rec.id} : branche le bon socle avant d'imprimer son étiquette.`);
      if (rec.code && ident.code !== rec.code) noter(rec, 'Code d\'appairage changé depuis l\'étape 1 : l\'étiquette porte le nouveau');
      rec.code = ident.code;
      coche('identite', `${rec.id} : c'est bien lui`, 'fait');
      // Monté sur un autre poste : les mots de passe de la page locale et du
      // Wi-Fi d'installation reviennent du coffre du serveur ; à défaut, de
      // nouveaux, que seule l'étiquette portera.
      if ((!rec.web || !rec.ap) && auCoffre(rec.id)) await reprendreDuCoffre(rec).catch(e => noter(rec, e.message));
      if (!rec.web) {
        coche('web', 'Nouveaux mots de passe (monté sur un autre poste)');
        await motDePasseWeb(rec);
        await motDePasseAp(rec);
        coche('web', 'Mots de passe de la page locale et du Wi-Fi d\'installation tirés ici, imprimés sur l\'étiquette', 'fait');
      } else if (!rec.ap) await motDePasseAp(rec);
      // Le contrôle de sortie passe par le banc : le socle, alimenté par l'USB,
      // y revient en une minute. Injoignable (sans liaison, banc coupé), il
      // n'est pas fait, et c'est dit.
      const v = vivant(rec.id);
      const joignable = rec.liaison !== 'aucune' && client && client.connected;
      if (joignable && !v.enLigne) {
        coche('sortie', 'Contrôle de sortie : le socle rejoint le banc');
        const fin = Date.now() + delais.sortie;
        while (!v.enLigne && Date.now() < fin) await attendre(250);
      }
      let fait = false;
      if (joignable && v.enLigne) {
        try { await etapeSortie(rec, corriger); fait = true; }
        catch (e) { if (!/ne répond pas/.test(e.message)) throw e; }
      }
      if (!fait) {
        rec.sortie = { t: Date.now(), ok: null, ecarts: [], corriges: [], par: operateur() };
        noter(rec, 'Contrôle de sortie non fait : socle injoignable par le banc');
        coche('sortie', 'Contrôle de sortie non fait : le socle n\'est pas joignable par le banc', 'attention',
          'À vérifier sur sa page locale : aucun défaut, consignes d\'usine, alimentation 3 A.');
      }

      const exp = rec.expedition = { verifie: Date.now(), wifiOublie: false, brokerOublie: false };
      coche('wifi', 'Oubli du Wi-Fi du banc');
      const w = await commande('wifi off', /(WiFi oublie)|(Echec de connexion)/, 35000);
      if (!w) throw new Error('Le socle n\'a pas répondu à « wifi off ».');
      exp.wifiOublie = !!w[1];
      // Un firmware d'avant « wifi off » cherche un réseau nommé « off » : rien
      // n'est effacé, il ouvrira son point d'accès après trois minutes chez l'acheteur.
      coche('wifi', w[1] ? 'Wi-Fi du banc oublié : point d\'accès de configuration au démarrage' : 'Firmware trop ancien pour oublier le Wi-Fi : point d\'accès au bout de 3 min chez l\'acheteur', w[1] ? 'fait' : 'attention');

      if (rec.liaison === 'broker' && reg.reglages.broker.oublier) {
        coche('broker', 'Oubli du broker de l\'atelier');
        if (!await commande('mqtt off', /MQTT enregistre/, 5000)) throw new Error('Le socle n\'a pas confirmé « mqtt off ».');
        exp.brokerOublie = true;
        coche('broker', 'Broker de l\'atelier oublié', 'fait');
      }
      coche('historique', 'Historique du rodage');
      if (!await commande('effacer-historique', /Historique efface/, 5000)) throw new Error('Le socle n\'a pas confirmé « effacer-historique ».');
      coche('historique', 'Historique vidé : l\'acheteur part d\'une courbe vierge', 'fait');
      rec.echec = null;
      noter(rec, exp.wifiOublie ? 'Prêt à expédier : identité vérifiée, Wi-Fi du banc oublié'
        : 'Prêt à expédier : identité vérifiée ; firmware trop ancien pour oublier le Wi-Fi du banc (point d\'accès au bout de 3 min)');
      sauver();
      await fermerConsole();
      procedure = null;
      // L'étiquette part à l'imprimante d'elle-même ; « Réimprimer » au besoin.
      message(`${rec.id} : étiquette à l'impression. Colle-la, puis « Étiquette collée ».`);
      imprimerEtiquette(rec);
    } catch (e) {
      cocheEchouee(e.message);
      echouer(rec, 5, e.message);
      message(e.message, true);
    }
    invalider();
  }

  // Étape 5 sans USB (firmware 3.5.1) : le socle, resté sur le banc, oublie
  // le Wi-Fi du banc et vide son historique sur commande signée, puis affiche
  // « Pret a expedier » et sa référence jusqu'à son débranchement (et sa LED
  // fait un triple éclair) : l'étiquette va sur celui qui l'affiche.
  const VERSION_EXPEDIER = '3.5.1';
  function versionDuSocle(rec) { const v = vivant(rec.id); return (v.sante && v.sante.version) || rec.firmware || ''; }
  function expedierParReseau(rec) {
    const v = vivant(rec.id);
    return rec.etat === 'pret' && !!rec.code && !!rec.web && rec.liaison !== 'aucune' && v.enLigne && !!client && client.connected
      && comparerVersions(versionDuSocle(rec), VERSION_EXPEDIER) >= 0;
  }
  async function preparerParReseau(rec, { corriger = false } = {}) {
    const v = vivant(rec.id);
    if (v.tache || procedure) return;
    v.tache = { type: 'expedier' };
    procedure = { id: rec.id, etape: 5, plan: ['sortie', 'expedier'], coches: [] };
    try {
      await etapeSortie(rec, corriger);
      coche('expedier', 'Oubli du Wi-Fi du banc et de l\'historique, par le réseau');
      const broker = rec.liaison === 'broker' && reg.reglages.broker.oublier;
      const r = await commander(rec, 'expedier', { id: rec.id, ...(broker ? { broker: false } : {}) });
      if (!r.ok) {
        throw new Error(/action inconnue/.test(r.erreur || '') ? 'Firmware sans « expedier » (avant la 3.5.1) : « Par la console (USB) ».'
          : `Le socle refuse : ${r.erreur || 'raison inconnue'}.`);
      }
      const e = r.expedition || {};
      rec.expedition = { verifie: Date.now(), parReseau: true, wifiOublie: e.wifiOublie !== false, brokerOublie: !!e.brokerOublie, ecran: !!e.ecran };
      coche('expedier', `Wi-Fi du banc oublié${rec.expedition.brokerOublie ? ', broker de l\'atelier oublié' : ''}, historique vidé`, 'fait');
      rec.echec = null;
      noter(rec, `Prêt à expédier, par le réseau : Wi-Fi du banc oublié${rec.expedition.brokerOublie ? ', broker de l\'atelier oublié' : ''}, historique vidé`);
      sauver();
      procedure = null;
      message(rec.expedition.ecran ? `${rec.id} : son écran affiche « Pret a expedier » et sa référence (LED en triple éclair). Colle l'étiquette sur celui-là, puis débranche le 12 V.`
        : `${rec.id} : sa LED fait un triple éclair. Colle l'étiquette sur celui-là, puis débranche le 12 V.`);
      imprimerEtiquette(rec);
    } catch (e) {
      // L'échec s'affiche en tête de la fiche ; les deux chemins restent offerts.
      procedure = null;
      echouer(rec, 5, e.message);
      message(e.message, true);
    }
    v.tache = null;
    invalider();
  }

  // Prototype ou bêta-test (firmware 3.6) : le socle part en suivi rapproché —
  // un relevé complet toutes les 5 secondes, son journal et ses alertes, que le
  // serveur garde (console d'administration, onglet Suivi). Le compte des jours
  // part de l'atelier : 45, pour un mois chez le testeur après le trajet.
  const VERSION_SUIVI = '3.6.0', SUIVI_PERIODE_S = 5, SUIVI_JOURS = 45;
  function suiviPossible(rec) {
    const v = vivant(rec.id);
    return !!rec.code && rec.liaison !== 'aucune' && v.enLigne && !!client && client.connected && comparerVersions(versionDuSocle(rec), VERSION_SUIVI) >= 0;
  }
  // Ce que le socle annonce (santé) fait foi ; à défaut, ce que la fiche a noté.
  function suiviDe(rec) {
    const sa = vivant(rec.id).sante;
    if (sa && sa.version && comparerVersions(sa.version, VERSION_SUIVI) >= 0) return sa.suivi && sa.suivi.periode ? sa.suivi : null;
    return rec.suivi || null;
  }
  async function reglerSuivi(rec, activer) {
    const v = vivant(rec.id);
    if (v.tache) return;
    v.tache = { type: 'suivi' };
    try {
      const r = await commander(rec, 'suivi', activer ? { periode: SUIVI_PERIODE_S, jours: SUIVI_JOURS } : { periode: 0 });
      if (!r.ok) throw new Error(/action inconnue/.test(r.erreur || '') ? 'Firmware sans suivi rapproché (avant la 3.6).' : `Le socle refuse : ${r.erreur || 'raison inconnue'}.`);
      const s = r.suivi && r.suivi.periode ? { periode: r.suivi.periode, jours: r.suivi.jours, jusqua: r.suivi.jusqua || 0 } : null;
      rec.suivi = s;
      if (v.sante) v.sante = { ...v.sante, suivi: s || undefined };
      noter(rec, s ? `Suivi rapproché activé : un relevé toutes les ${s.periode} s pendant ${s.jours} jours` : 'Suivi rapproché coupé');
      sauver();
      message(s ? `${rec.id} part en suivi rapproché : le serveur garde tout (console, onglet Suivi).` : `${rec.id} : suivi rapproché coupé.`);
    } catch (e) { message(e.message, true); }
    v.tache = null;
    invalider();
  }
  function blocSuivi(rec) {
    const s = suiviDe(rec), possible = suiviPossible(rec);
    if (!s && !possible) return null;
    const fin = s && s.jusqua ? ` jusqu'au ${new Date(s.jusqua * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : s ? ` pendant ${s.jours} jours` : '';
    return h('div', { class: 'suivi-prototype' },
      h('h4', {}, 'Prototype ou bêta-test'),
      s ? h('p', { class: 'aide' }, `Suivi rapproché actif : un relevé complet toutes les ${s.periode} s${fin}. Le serveur garde tout ce que ce socle échange (console d'administration, onglet Suivi).`)
        : h('p', { class: 'aide' }, `En suivi rapproché, ce socle envoie au serveur un relevé complet toutes les ${SUIVI_PERIODE_S} secondes, son journal et ses alertes pendant ${SUIVI_JOURS} jours ; le serveur garde tout, pour juger le prototype au bout d'un mois (console d'administration, onglet Suivi). Pour un testeur prévenu, pas pour un client.`),
      possible ? h('div', { class: 'boutons' }, s ? bouton('Couper le suivi rapproché', 'suivi-couper', { 'data-id': rec.id }, 'btn btn-secondaire btn-petit')
        : bouton('Activer le suivi rapproché', 'suivi-activer', { 'data-id': rec.id }, 'btn btn-secondaire btn-petit')) : null);
  }

  async function motDePasseWeb(rec) {
    if (!rec.web) rec.web = { utilisateur: 'admin', motDePasse: motDePasse() };
    sauver();
    if (!await commande(`motdepasse web ${rec.web.motDePasse} ${rec.web.utilisateur}`, /Enregistre/, 5000)) throw new Error('Le socle n\'a pas confirmé « motdepasse web ».');
  }
  // Le Wi-Fi d'installation du socle (« terrarium-config-… ») : sans cela, le
  // socle tire son mot de passe au premier démarrage et ne l'affiche que sur
  // son petit écran, à recopier. Tiré ici, il s'imprime en QR sur l'étiquette :
  // l'appareil photo du téléphone rejoint le réseau sans saisie. Un firmware
  // qui ne confirme pas garde le sien : l'étiquette renvoie alors à l'écran.
  async function motDePasseAp(rec) {
    const ap = rec.ap || { ssid: `terrarium-config-${rec.id.slice(5)}`, motDePasse: motDePasse().slice(0, 10) };
    if (!await commande(`motdepasse ap ${ap.motDePasse}`, /Enregistre/, 5000)) { delete rec.ap; sauver(); return false; }
    rec.ap = ap;
    sauver();
    return true;
  }

  // Un socle monté sur un autre poste : son code d'appairage est resté là-bas.
  // L'USB le redonne (12 V débranché), avec un nouveau mot de passe de la page
  // locale que seule l'étiquette portera.
  async function reprendreIci(rec, { port = null, ident: identLue = null } = {}) {
    try { await ouvrirConsole(port); }
    catch (e) { if (e && e.name !== 'NotFoundError') message(e.message || String(e), true); return; }
    procedure = { id: rec.id, etape: 'reprise', plan: ['identite', ...(rec.web ? [] : ['web'])], coches: [] };
    try {
      coche('identite', 'Identité du socle');
      const ident = identLue || await lireIdentite();
      if (ident.id !== rec.id) throw new Error(`Ce socle est ${ident.id}, pas ${rec.id}.`);
      rec.code = ident.code;
      coche('identite', `${rec.id} : code d'appairage repris`, 'fait');
      if (!rec.web) {
        coche('web', 'Nouveau mot de passe de la page locale');
        await motDePasseWeb(rec);
        coche('web', 'Mot de passe de la page locale tiré ici', 'fait');
      }
      noter(rec, 'Repris sur ce poste (USB) : code d\'appairage relu');
      sauver();
      await fermerConsole();
      procedure = null;
      message(`${rec.id} repris sur ce poste : débranche l'USB, rebranche le 12 V.`);
    } catch (e) {
      cocheEchouee(e.message);
      message(e.message, true);
    }
    invalider();
  }

  // Une carte branchée sur un port déjà autorisé : l'étape qui l'attend
  // démarre, sans bouton ni choix du port. Carte inconnue ou muette (vierge) :
  // étape 1 ; socle prêt : étape 5 ; monté ailleurs : reprise du code.
  async function auBranchement(port) {
    if (reg.reglages.auto === false || procedure || choixWifi || (serie && serie.ouvert)) return;
    await attendre(delais.branchement);              // le temps que la carte démarre
    if (procedure || choixWifi || (serie && serie.ouvert)) return;
    let ident;
    try { await ouvrirConsole(port); ident = await lireIdentite({ silencieux: true }); }
    catch (e) { message(e.message || String(e), true); return; }
    const rec = ident ? socle(ident.id) : null;
    if (rec && rec.etat === 'pret') { choisir(rec.id); return preparerExpedition(rec, { port, ident }); }
    if (rec && rec.etat === 'actif' && rec.etape >= 2 && rec.etape <= 3 && !rec.code) { choisir(rec.id); return reprendreIci(rec, { port, ident }); }
    if (rec && (rec.etat !== 'actif' || rec.etape >= 2)) {
      await fermerConsole();
      choisir(rec.id);
      message(`${rec.id} branché en USB : ${resumeSocle(rec).toLowerCase()}. Rien n'est lancé (« Nouveau socle » pour reprendre à l'étape 1).`);
      return;
    }
    if (rec) choisir(rec.id); else { selection = null; nouveau = true; invalider(); }
    return etapeConsole(rec ? rec.id : null, { port, ident });
  }

  // Chaque exemplaire sur sa page, à la taille de l'étiquette : un rouleau de
  // 62 mm imprime 62 mm, sans marge ajoutée (le dessin garde 2 mm de chaque
  // côté). Hauteur : celle de la plus haute page, ou celle des étiquettes
  // prédécoupées. Feuille A4 : les étiquettes à leur taille, à découper.
  function reglerImpression(zone) {
    const e = reg.reglages.etiquette;
    const largeur = Math.min(110, Math.max(30, +e.largeurMm || 62)), dessin = largeur - 4;
    const hauts = [...zone.querySelectorAll('svg')].map(x => Number(x.getAttribute('height')) / LARGEUR_DESSIN * dessin);
    const hauteur = +e.hauteurMm > 0 ? +e.hauteurMm : Math.ceil(Math.max(...hauts) + 4);
    let style = $('#style-etiquette');
    if (!style) { style = h('style', { id: 'style-etiquette' }); document.head.append(style); }
    style.textContent = e.a4
      ? `@media print { @page { size: A4; margin: 10mm; } .etiquette-impression svg { width: ${dessin}mm; } .etiquette-page { margin: 0 0 8mm; break-inside: avoid; } }`
      : `@media print { @page { size: ${largeur}mm ${hauteur}mm; margin: 0; } .etiquette-impression svg { width: ${dessin}mm; max-height: ${hauteur - 2}mm; } `
        + `.etiquette-page { width: ${largeur}mm; height: ${hauteur}mm; break-after: page; } .etiquette-page:last-child { break-after: auto; } }`;
    return { largeur, hauteur, dessin };
  }
  const nbExemplaires = () => Math.min(4, Math.max(1, Math.round(+reg.reglages.etiquette.exemplaires) || 2));
  function texteExemplaires() {
    const n = nbExemplaires(), e = reg.reglages.etiquette;
    return `${n > 1 ? `${n} exemplaires (sous le socle et sur la boîte)` : 'Un exemplaire'}${plaqueActive() ? ', et la plaque signalétique' : ''}, sur ${e.a4 ? 'une feuille A4 à découper' : `un rouleau de ${+e.largeurMm || 62} mm`}.`;
  }
  function imprimerEtiquette(rec) {
    const zone = $('#etiquette-impression');
    const exemplaires = nbExemplaires();
    const pages = [];
    for (let i = 0; i < exemplaires; i++) pages.push(h('div', { class: 'etiquette-page' }, etiquetteSvg(rec)));
    if (plaqueActive()) pages.push(h('div', { class: 'etiquette-page' }, plaqueSvg(rec)));
    zone.replaceChildren(...pages);
    reglerImpression(zone);
    noter(rec, `Étiquette imprimée (${exemplaires} exemplaire${exemplaires > 1 ? 's' : ''}${plaqueActive() ? ', plaque signalétique' : ''})`);
    rec.etiquetteImprimee = Date.now();
    sauver();
    invalider();
    if (typeof window.print === 'function') window.print();
  }
  function telecharger(nom, type, contenu) {
    const url = URL.createObjectURL(new Blob([contenu], { type }));
    const a = h('a', { href: url, download: nom });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function telechargerEtiquette(rec) {
    telecharger(`${rec.id}-etiquette.svg`, 'image/svg+xml', new window.XMLSerializer().serializeToString(etiquetteSvg(rec)) + '\n');
  }
  function expedier(rec) {
    rec.etat = 'expedie';
    rec.expedition = { ...(rec.expedition || {}), date: Date.now() };
    delete rec.code;
    delete rec.web;
    delete rec.reprise;
    delete rec.ap;
    noter(rec, 'Expédié : code d\'appairage et mots de passe effacés de l\'atelier');
    sauver();
    abonner();
    message(`${rec.id} expédié.`);
    invalider();
    invaliderBanc();
  }

  // ------------------------------------------------- mise de côté, reprise
  function mettreDeCote(rec, raison) {
    rec.cote = { raison: raison || 'sans raison notée', t: Date.now(), etatAvant: rec.etat };
    rec.etat = 'cote';
    noter(rec, `Mis de côté : ${rec.cote.raison}`);
    sauver();
    abonner();
    invalider();
    invaliderBanc();
  }
  function reprendre(rec) {
    rec.etat = rec.cote && rec.cote.etatAvant === 'pret' ? 'pret' : 'actif';
    noter(rec, 'Repris');
    delete rec.cote;
    sauver();
    relierBanc();
    invalider();
  }

  // ---------------------------------------------------------- registre CSV
  function exporterCsv() {
    const lot = id => (reg.lots.find(l => l.id === id) || { nom: '' }).nom;
    const etats = { actif: 'en cours', pret: 'prêt', expedie: 'expédié', cote: 'de côté' };
    const lignes = [['socle', 'lot', 'enregistré', 'état', 'étape', 'firmware', 'protocole', 'auto-test', 'sonde zone 1', 'sonde zone 2',
      'chauffe zone 1', 'chauffe zone 2', 'début rodage', 'rodage', 'expédié', 'mis de côté']];
    for (const r of Object.values(reg.socles).sort((a, b) => a.cree - b.cree)) {
      const sonde = z => ((r.sondes || []).find(x => x.zone === z) || {}).rom || '';
      const ch = z => { const c = (r.chauffe || []).find(x => x.zone === z); return c ? (c.ok ? 'OK' : 'ÉCHEC') : ''; };
      lignes.push([r.id, lot(r.lot), dateCourte(r.cree), etats[r.etat] || r.etat, r.etape, r.firmware || '', r.proto || '',
        r.usine ? (r.usine.ok ? 'OK' : 'ÉCHEC') : '', sonde(1), sonde(2), ch(1), ch(2),
        r.rodage ? dateCourte(r.rodage.debut) : '', r.rodage && r.rodage.verdict ? (r.rodage.verdict.ok ? 'OK' : 'ÉCHEC') + ' — ' + r.rodage.verdict.texte : '',
        r.expedition && r.expedition.date ? dateCourte(r.expedition.date) : '', r.cote ? r.cote.raison : '']);
    }
    const csv = '\uFEFF' + lignes.map(l => l.map(c => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n') + '\r\n';
    const d = new Date();
    telecharger(`registre-atelier-${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}.csv`, 'text/csv;charset=utf-8', csv);
  }

  // ---------------------------------------------------------------- rendu
  let selection = null, nouveau = false, filtre = 'actifs', minuteurRendu = 0, minuteurBanc = 0, recherche = '';
  const intro = $('#fiche').cloneNode(true).childNodes;
  const TEXTE_LISTE_VIDE = $('#liste-vide').textContent;
  const introNoeuds = [...intro].map(n => n.cloneNode(true));

  function invalider() { clearTimeout(minuteurRendu); minuteurRendu = setTimeout(dessiner, 30); }
  function invaliderBanc() { clearTimeout(minuteurBanc); minuteurBanc = setTimeout(dessinerBanc, 250); }
  function choisir(id) { selection = id; nouveau = false; invalider(); }

  function etatPas(rec, n) {
    if (rec.etat === 'expedie') return 'fait';
    if (n < rec.etape) return 'fait';
    if (n > rec.etape) return 'avenir';
    return (rec.echec && rec.echec.etape === n) || rec.etat === 'cote' ? 'echec' : 'encours';
  }
  function pastilles(rec) {
    return h('span', { class: 'pastilles-etapes', 'aria-label': `étape ${Math.min(rec.etape, 5)} sur 5` },
      [1, 2, 3, 4, 5].map(n => h('i', { 'data-etat': etatPas(rec, n) })));
  }
  function resumeSocle(rec) {
    if (rec.etat === 'expedie') return texteSortie(rec);
    if (rec.etat === 'cote') return `De côté : ${rec.cote ? rec.cote.raison : ''}`;
    if (rec.etat === 'pret') return 'Prêt : étiquette et expédition';
    if (rec.echec) return `Étape ${rec.echec.etape} à reprendre`;
    if (rec.etape === 4 && rec.rodage) return `Rodage : encore ${duree(rec.rodage.fin - Date.now())}`;
    return ['', 'Console', 'Sondes', 'Chauffe', 'Rodage', 'Étiquette'][rec.etape] || '';
  }
  // Sorti de l'atelier : expédié, ou reparti tel quel après un contrôle.
  function texteSortie(rec) {
    const e = rec.expedition || {};
    return e.controle ? `Contrôlé le ${dateCourte(e.controle)}, reparti tel quel` : `Expédié le ${dateCourte(e.date)}`;
  }
  function filtrerPar(rec, f) {
    if (f === 'tous') return true;
    if (f === 'actifs') return rec.etat === 'actif';
    if (f === 'prets') return rec.etat === 'pret';
    if (f === 'expedies') return rec.etat === 'expedie';
    return rec.etat === 'cote';
  }
  // La qualité du lot en cours : où en sont ses socles, comment ils chauffent,
  // comment ils ont tenu leurs consignes au rodage.
  function dessinerQualiteLot() {
    const el = $('#qualite-lot');
    const s = Object.values(reg.socles).filter(r => r.lot === reg.lotCourant);
    const nb = e => s.filter(r => r.etat === e).length;
    const pentes = z => s.map(r => (r.chauffe || []).find(c => c.zone === z && c.ok && c.pente > 0)).filter(Boolean).map(c => c.pente).sort((a, b) => a - b);
    const tenue = z => s.map(r => r.rodage && r.rodage.rapport && (r.rodage.rapport.zones || [])[z - 1]).filter(x => x && x.dansTolerance !== null && x.dansTolerance !== undefined).map(x => x.dansTolerance);
    const echecs = s.filter(r => r.echec).length;
    const morceaux = [`${s.length} socle${s.length > 1 ? 's' : ''} : ${nb('actif')} en cours, ${nb('pret')} prêt(s), ${nb('expedie')} sorti(s), ${nb('cote')} de côté${echecs ? `, ${echecs} étape(s) à reprendre` : ''}`];
    const p1 = pentes(1), p2 = pentes(2);
    if (p1.length || p2.length) morceaux.push(`chauffe médiane ${p1.length ? mediane(p1).toFixed(2) : '—'} · ${p2.length ? mediane(p2).toFixed(2) : '—'} °C/min (zones 1 · 2)`);
    const t1 = tenue(1), t2 = tenue(2);
    const moy = t => (t.length ? `${(t.reduce((a, b) => a + b, 0) / t.length).toFixed(1).replace('.', ',')} %` : '—');
    if (t1.length || t2.length) morceaux.push(`rodage : consigne tenue ${moy(t1)} · ${moy(t2)} du temps en moyenne`);
    const texte = s.length ? morceaux.join(' ; ') + '.' : '';
    el.hidden = !texte;
    if (el.textContent !== texte) el.textContent = texte;
  }


  function dessinerListe() {
    const sel = $('#lot-courant');
    if (sel.options.length !== reg.lots.length || [...sel.options].some((o, i) => o.value !== reg.lots[i].id || o.textContent !== reg.lots[i].nom)) {
      sel.replaceChildren(...reg.lots.map(l => h('option', { value: l.id }, l.nom)));
    }
    sel.value = reg.lotCourant;
    // Une recherche passe outre le lot et le filtre : tout socle se retrouve.
    const nomLot = id => (reg.lots.find(l => l.id === id) || { nom: '' }).nom;
    const correspond = r => [r.id, nomLot(r.lot), r.par, r.cote && r.cote.raison, resumeSocle(r), r.firmware]
      .some(x => x && String(x).toLowerCase().includes(recherche));
    const visible = (r, f) => (f === 'tous' || r.lot === reg.lotCourant || r.etat !== 'expedie') && filtrerPar(r, f);
    const liste = Object.values(reg.socles).filter(r => (recherche ? correspond(r) : visible(r, filtre)))
      .sort((a, b) => b.maj - a.maj);
    document.querySelectorAll('[data-filtre] .nb').forEach(n => {
      const f = /** @type {HTMLElement} */ (n.parentElement).dataset.filtre;
      const k = Object.values(reg.socles).filter(r => visible(r, f)).length;
      const t = k ? `(${k})` : '';
      if (n.textContent !== t) n.textContent = t;
    });
    dessinerQualiteLot();
    $('#liste-socles').replaceChildren(...liste.map(r => h('li', {},
      h('button', { type: 'button', 'data-action': 'ouvrir', 'data-id': r.id, 'aria-current': r.id === selection ? 'true' : 'false' },
        h('span', { class: 'id' }, r.id), pastilles(r),
        h('span', { class: 'sous' }, resumeSocle(r))))));
    $('#liste-vide').hidden = liste.length > 0;
    const vide = recherche ? `Aucun socle ne correspond à « ${recherche} », dans aucun lot ni aucun état.` : TEXTE_LISTE_VIDE;
    if ($('#liste-vide').textContent !== vide) $('#liste-vide').textContent = vide;
    document.querySelectorAll('[data-filtre]').forEach(b => b.setAttribute('aria-pressed', String(!recherche && b.dataset.filtre === filtre)));
    dessinerAvis();
  }
  // En tête de la liste : des socles sont en ligne sans être suivis.
  function dessinerAvis() {
    const n = detectes().filter(x => !aLEcart(x)).length;
    const a = $('#avis-en-ligne');
    a.hidden = !n;
    const texte = n > 1 ? `${n} socles en ligne sur le 12 V, hors du banc` : '1 socle en ligne sur le 12 V, hors du banc';
    if (n && a.textContent !== texte) a.textContent = texte;
  }

  function coches(liste) {
    return h('ul', { class: 'coches' }, liste.map(c => h('li', { 'data-etat': c.etat }, h('span', {}, c.texte, c.detail ? h('span', { class: 'detail' }, c.detail) : null))));
  }

  // ------------------------------------------------- barres de progression
  // Une barre se recalcule chaque seconde sans redessiner la fiche. Sa
  // fonction rend { libelle, part (0 à 1, ou null : indéterminée), valeur,
  // detail, alerte } : ce qui se passe, où l'on en est, ce qui reste ou ce
  // qu'il faut vérifier.
  let barres = [];
  function barre(calcul) {
    const el = h('div', { class: 'barre' },
      h('div', { class: 'barre-tete' }, h('span', { class: 'barre-libelle' }), h('span', { class: 'barre-valeur' })),
      h('progress', { max: 100 }),
      h('p', { class: 'barre-detail' }),
      h('div', { class: 'boutons', hidden: true }, bouton('', '', {}, 'btn btn-secondaire btn-petit')));
    const b = { el, calcul };
    appliquerBarre(b);
    barres.push(b);
    return el;
  }
  function appliquerBarre(b) {
    let v;
    try { v = b.calcul(); } catch (e) { return; }
    const [tete, prog, detail, actions] = /** @type {HTMLElement[]} */ ([...b.el.children]);
    const [lib, val] = /** @type {HTMLElement[]} */ ([...tete.children]);
    const p = /** @type {HTMLProgressElement} */ (prog);
    if (lib.textContent !== v.libelle) lib.textContent = v.libelle;
    const valeur = v.valeur || '';
    if (val.textContent !== valeur) val.textContent = valeur;
    p.value = Math.round(Math.max(0, Math.min(1, v.part)) * 1000) / 10;
    p.setAttribute('aria-label', v.libelle);
    if (valeur) p.setAttribute('aria-valuetext', valeur); else p.removeAttribute('aria-valuetext');
    const d = v.detail || '';
    if (detail.textContent !== d) detail.textContent = d;
    detail.hidden = !d;
    b.el.dataset.alerte = v.alerte ? 'oui' : 'non';
    // Un bouton seulement quand il sert (abandonner une installation muette).
    const btn = /** @type {HTMLButtonElement} */ (actions.firstElementChild);
    actions.hidden = !v.bouton;
    if (v.bouton) { if (btn.textContent !== v.bouton.texte) btn.textContent = v.bouton.texte; btn.dataset.action = v.bouton.action; }
  }
  function majBarres() {
    barres = barres.filter(b => b.el.isConnected);
    barres.forEach(appliquerBarre);
  }
  const pourcent = p => `${Math.floor(Math.max(0, Math.min(1, p)) * 100)} %`;
  const taille = n => (n >= 1048576 ? `${(n / 1048576).toFixed(2).replace('.', ',')} Mo` : `${Math.round(n / 1024)} Ko`);
  const degres = x => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)} °C`;

  // Où en est une procédure USB : la part faite (durées habituelles de ses
  // vérifications, toutes dans DUREES), celle en cours, ou l'attente d'un
  // choix de l'opérateur. Chaque procédure part avec son plan.
  function avancement(proc) {
    const plan = proc.plan;
    const poids = k => DUREES[k];
    const total = plan.reduce((s, k) => s + poids(k), 0);
    const derniere = proc.coches[proc.coches.length - 1];
    const attente = choixWifi && derniere && derniere.etat === 'attention' ? derniere : null;
    let fait = 0, courante = null;
    for (const c of proc.coches) {
      if (!plan.includes(c.cle) || c === attente || c.etat === 'echec') continue;
      if (c.etat === 'encours') { courante = c; fait += poids(c.cle) * partCoche(c); }
      else fait += poids(c.cle);                    // faite, ou signalée sans bloquer
    }
    return { part: Math.min(1, fait / total), courante, attente };
  }
  function partCoche(c) {
    if (c.cle === 'firmware' && installation) return partInstallation(installation);
    return Math.min(0.95, (Date.now() - c.debut) / DUREES[c.cle]);
  }
  // Une installation, de 0 à 1 : connexion et téléchargement comptent pour
  // peu, l'effacement (carte vierge) un peu plus, l'écriture pour l'essentiel,
  // suivie octet par octet.
  function partInstallation(i) {
    if (i.phase === 'fenetre') return 0;
    const bornes = i.effacer
      ? { connexion: [0, 0.06], preparation: [0.06, 0.1], effacement: [0.1, 0.25], ecriture: [0.25, 0.97], redemarrage: [0.97, 1] }
      : { connexion: [0, 0.06], preparation: [0.06, 0.1], ecriture: [0.1, 0.97], redemarrage: [0.97, 1] };
    const attendus = { connexion: 8000, preparation: 3000, effacement: 20000, redemarrage: 10000 };
    const [a, b] = bornes[i.phase] || [0, 0];
    const dans = i.phase === 'ecriture' ? i.ecrit || 0 : Math.min(0.9, (Date.now() - i.debutPhase) / attendus[i.phase]);
    return a + (b - a) * dans;
  }
  // Ce que dit la barre pendant l'installation du firmware.
  function etatInstallation(i) {
    const maintenant = Date.now(), dansPhase = maintenant - i.debutPhase, v = i.version;
    let libelle, detail;
    if (i.phase === 'fenetre') {
      return { libelle: `Firmware ${v} : fenêtre d'ESP Web Tools`,
        detail: 'Dans la fenêtre (en anglais) : « Install », puis ferme-la quand elle affiche « Installation complete! ».' };
    }
    switch (i.phase) {
      case 'connexion':
        libelle = `Firmware ${v} : connexion à la carte`;
        detail = `Le chargeur de l'ESP32 répond d'habitude en quelques secondes (${secondes(dansPhase / 1000)}).`;
        break;
      case 'preparation':
        libelle = `Firmware ${v} : téléchargement`;
        detail = `${i.puce ? `Carte ${i.puce} reconnue. ` : ''}Le firmware publié arrive.`;
        break;
      case 'effacement':
        libelle = `Firmware ${v} : effacement de la mémoire`;
        detail = `Carte neuve : sa mémoire est vidée avant l'écriture, une trentaine de secondes au plus (${secondes(dansPhase / 1000)}).`;
        break;
      case 'ecriture': {
        libelle = `Firmware ${v} : écriture ${Math.floor((i.ecrit || 0) * 100)} %`;
        const debit = i.octets / Math.max(1, dansPhase);
        const reste = debit > 0 && i.total && i.octets > i.total * 0.03 ? (i.total - i.octets) / debit : null;
        detail = `${taille(i.octets)} sur ${taille(i.total)}${reste !== null && reste >= 1000 ? ` · encore ${secondes(reste / 1000)} environ` : ''} · ne débranche pas la carte.`;
        break;
      }
      default:
        libelle = `Firmware ${v} écrit : la carte redémarre`;
        detail = 'L\'atelier reprend la console et relit son identité.';
    }
    const silence = maintenant - i.maj;
    const alerte = silence > SILENCES[i.phase];
    if (alerte) detail = `Rien de neuf depuis ${secondes(silence / 1000)} : câble USB bien branché ? S'il a bougé, abandonne, rebranche-le, puis « Reprendre la console ».`;
    return { libelle, detail, alerte, bouton: alerte && i.abandonner ? { texte: 'Abandonner l\'installation', action: 'abandonner-installation' } : null };
  }
  // La piste à suivre quand une vérification traîne.
  const PISTES = {
    identite: 'carte qui redémarre en boucle (bouton EN), ou câble de charge sans données ?',
    reseau: 'le socle passe en revue les réseaux Wi-Fi qu\'il capte.',
    usine: 'l\'auto-test s\'arrête de lui-même au bout de 40 s.',
    wifi: 'réseau du banc à portée ? mot de passe ? (35 s au plus)',
    liaison: 'serveur ou broker joignable ?',
    expedier: 'le socle est-il toujours en ligne sur le banc ?',
    sortie: 'le socle est-il toujours en ligne sur le banc ?'
  };
  // La barre d'une procédure USB (étapes 1 et 5, reprise d'un socle).
  function barreProcedure(proc) {
    return barre(() => {
      const { part, courante, attente } = avancement(proc);
      const valeur = pourcent(part);
      if (attente) return { libelle: 'À toi : choisis le Wi-Fi du banc', part, valeur, detail: 'La suite attend ce choix.' };
      if (!courante) return { libelle: proc.coches.some(c => c.etat === 'echec') ? 'Interrompu' : 'Terminé', part, valeur };
      if (courante.cle === 'firmware' && installation) return { ...etatInstallation(installation), part, valeur };
      const ecoule = Date.now() - courante.debut, d = DUREES[courante.cle];
      const long = ecoule > d * 1.3 + 3000;
      return { libelle: courante.texte, part, valeur, alerte: long,
        detail: `${secondes(ecoule / 1000)}${d >= 8000 ? `, d'habitude ${secondes(d / 1000)} environ` : ''}`
          + (long ? ` — plus long que d'habitude${PISTES[courante.cle] ? ' : ' + PISTES[courante.cle] : '.'}` : '') };
    });
  }
  // Le socle n'est pas (encore) sur le banc : il le rejoint en une minute.
  function barreAttenteBanc(rec, v) {
    if (!v.absentDepuis) v.absentDepuis = Date.now();
    const depuis = v.absentDepuis, lien = rec.liaison === 'serveur' ? 'serveur' : 'broker';
    return barre(() => {
      // Le serveur a refusé de nous montrer ce socle : attendre n'y changera rien.
      if (v.refuse) {
        return { libelle: 'Le serveur n\'ouvre pas ce socle à l\'atelier', part: 0, alerte: true,
          detail: partage.panne ? 'Sa fiche n\'a pas pu être écrite au registre du serveur (voir le message sur le registre partagé) : sans elle, pas de suivi.'
            : 'Il est rattaché à un compte client, ou sa fiche n\'est pas arrivée au registre du serveur : hors du ressort de l\'atelier.' };
      }
      const ecoule = Date.now() - depuis;
      const long = ecoule > ATTENTE_BANC_MS * 1.5;
      return { libelle: 'En attente du socle sur le banc', part: Math.min(0.95, ecoule / ATTENTE_BANC_MS), valeur: secondes(ecoule / 1000), alerte: long,
        detail: long ? `Toujours absent : USB débranché et 12 V branché ? Wi-Fi du banc à portée ? ${lien === 'serveur' ? 'Serveur' : 'Broker'} joignable ?`
          : `USB débranché, 12 V branché : il rejoint le Wi-Fi du banc puis le ${lien}, en une minute au plus.` };
    });
  }
  // L'écart le plus grand pris par une sonde du bus depuis le lancement de
  // l'identification (le firmware compare de même), ou null sans mesure.
  function ecartSondes(v, t) {
    const now = tempsSondes(v.inventaire);
    if (!t.depart || !now) return null;
    let max = null;
    for (const [rom, d] of Object.entries(t.depart)) if (rom in now) max = Math.max(max || 0, Math.abs(now[rom] - d));
    return max;
  }
  function barreIdentification(v, t) {
    return barre(() => {
      const reste = Math.max(0, t.fin - Date.now());
      const ecart = ecartSondes(v, t);
      const part = ecart === null ? Math.min(0.95, 1 - reste / IDENTIFICATION_MS) : Math.min(1, ecart / IDENT_ECART);
      return { libelle: `Serre la sonde de la zone ${t.zone} dans ta main`, part,
        valeur: ecart === null ? `reste ${secondes(reste / 1000)}` : `${ecart.toFixed(1)} °C sur ${IDENT_ECART.toFixed(1)} °C`,
        detail: `Sans lâcher : le socle la reconnaît dès qu'elle a varié de ${IDENT_ECART.toFixed(1)} °C. Reste ${secondes(reste / 1000)} ; chauffe suspendue pendant ce temps.` };
    });
  }
  // Les deux zones : température (« — » sans mesure), consigne, défaut.
  function mesuresZones(v, ...avant) {
    return h('div', { class: 'mesures' }, avant, [1, 2].map(z => {
      const x = v.zones[z - 1], d = defautDe(x);
      return h('div', {}, h('b', {}, texteTemp(v, z)), h('span', {}, `zone ${z}${x ? ' → ' + Number(x.consigne).toFixed(1) + ' °C' : ''}${d ? ' · ' + d : ''}`));
    }));
  }
  function barreEssai(v, t) {
    return barre(() => {
      const temp = tempZone(v, t.zone);
      const montee = temp !== null && t.depart !== null ? temp - t.depart : null;
      const reste = Math.max(0, t.fin - Date.now()), ecoule = Date.now() - t.debut;
      const part = montee === null ? Math.min(0.95, ecoule / ESSAI_MAX_MS) : Math.max(0, Math.min(1, montee / t.hausse));
      return { libelle: `Essai ${t.zone} sur ${NB_ZONES} : zone ${t.zone} à pleine puissance`, part,
        valeur: montee === null ? secondes(ecoule / 1000) : `${degres(montee)} sur +${t.hausse.toFixed(1)} °C`,
        detail: `Verdict dès que sa sonde gagne ${t.hausse.toFixed(1)} °C, ${secondes(reste / 1000)} au plus${temp !== null ? ` (zone à ${temp.toFixed(1)} °C)` : ''}. Ne pas laisser sans surveillance.` };
    });
  }
  function pasCarte(n, titre, etat, resume, corps) {
    return h('section', { class: 'pas-atelier', 'data-etat': etat, 'aria-label': `Étape ${n} : ${titre}` },
      h('h3', {}, h('span', { class: 'num', 'aria-hidden': 'true' }, etat === 'fait' ? '✓' : String(n)), titre),
      resume ? h('p', { class: 'resume' }, resume) : null,
      corps ? h('div', { class: 'pas-corps' }, corps) : null);
  }
  const bouton = (texte, action, attrs = {}, classe = 'btn btn-petit') => h('button', { type: 'button', class: classe, 'data-action': action, ...attrs }, texte);

  function corpsConsole(rec, etape) {
    const enCours = procedure && procedure.etape === etape && (procedure.id === (rec ? rec.id : null) || (!rec && !procedure.id));
    const liste = enCours ? procedure.coches : [];
    const actif = enCours && (liste.some(c => c.etat === 'encours') || !!choixWifi);
    const parReseau = liste.some(c => c.cle === 'expedier');
    // Une installation ratée dans la fiche : la fenêtre d'ESP Web Tools reste
    // possible, en secours.
    const secours = etape === 1 && !actif && liste.some(c => c.cle === 'firmware' && c.etat === 'echec');
    return [
      etape === 1
        ? h('p', { class: 'aide' }, '12 V débranché, carte en USB. Carte vierge ou firmware en retard : l\'atelier installe d\'abord le firmware publié (deux minutes environ, suivies ci-dessous ; ne débranche pas la carte), puis enchaîne.')
        : parReseau
          ? h('p', { class: 'aide' }, 'Par le réseau : le socle oublie le Wi-Fi du banc et vide son historique, puis affiche « Pret a expedier ».')
          : h('p', { class: 'aide' }, 'Débranche le 12 V, branche l\'USB : l\'atelier vérifie que c\'est bien ce socle, lui fait oublier le Wi-Fi du banc, vide l\'historique du rodage, et l\'étiquette s\'imprime d\'elle-même.'),
      actif ? barreProcedure(procedure) : null,
      liste.length ? coches(liste) : null,
      enCours && liste.some(c => c.etat === 'encours') ? null
        : h('div', { class: 'boutons' }, bouton(etape === 1 ? (liste.length || (rec && rec.echec) ? 'Reprendre la console' : 'Connecter la console') : 'Vérifier et préparer',
          etape === 1 ? 'console' : 'preparer', rec ? { 'data-id': rec.id } : {}, 'btn'),
        secours ? bouton('Installer avec la fenêtre d\'ESP Web Tools (en anglais)', 'console-fenetre', rec ? { 'data-id': rec.id } : {}, 'btn btn-secondaire') : null)
    ];
  }

  // Monté sur un autre poste : le code d'appairage, que les commandes signées
  // demandent, est resté là-bas. Une minute d'USB le redonne ici.
  // Le code se tape ici sans débrancher le 12 V (le socle le vérifie), ou se
  // relit par l'USB ; sans lui, le rodage seul peut partir.
  function corpsReprise(rec) {
    const v = vivant(rec.id);
    const enCours = procedure && procedure.etape === 'reprise' && procedure.id === rec.id;
    const actif = enCours && procedure.coches.some(c => c.etat === 'encours');
    const verification = !!(v.tache && v.tache.type === 'code');
    const pourquoi = rec.reprise ? 'Ce socle a été repris en ligne, sans USB : son code d\'appairage n\'est pas sur ce poste.'
      : `Ce socle a été monté sur un autre poste${rec.par ? ` (${rec.par})` : ''} : son code d'appairage y est resté.`;
    if (actif) return [h('p', { class: 'aide' }, pourquoi), barreProcedure(procedure), coches(procedure.coches)];
    const coffre = auCoffre(rec.id);
    return [
      h('p', { class: 'aide' }, `${pourquoi} Les sondes et les essais de chauffe se commandent avec lui. Sans débrancher le 12 V : ${coffre && coffre.code ? 'reprends-le du coffre du serveur, ou ' : ''}tape le code de son étiquette (quatre groupes de six), le socle le vérifie.`),
      coffre && coffre.code ? h('div', { class: 'boutons' }, bouton('Reprendre le code du coffre du serveur', 'coffre-reprendre', { 'data-id': rec.id, disabled: verification }, 'btn btn-petit')) : null,
      v.enLigne ? null : barreAttenteBanc(rec, v),
      h('form', { class: 'saisie-code', 'data-form': 'code', 'data-id': rec.id, novalidate: true },
        h('div', {}, h('label', { for: 'code-' + rec.id }, 'Code d\'appairage'),
          h('input', { id: 'code-' + rec.id, name: 'code', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: 200,
            placeholder: 'XXXXXX-XXXXXX-XXXXXX-XXXXXX', 'aria-describedby': v.erreurCode ? 'code-erreur-' + rec.id : null })),
        h('button', { type: 'submit', class: 'btn btn-petit', disabled: verification }, verification ? 'Vérification…' : 'Vérifier le code')),
      v.erreurCode ? h('p', { class: 'erreur-code', role: 'alert', id: 'code-erreur-' + rec.id }, v.erreurCode) : null,
      enCours ? coches(procedure.coches) : null,
      h('div', { class: 'boutons' },
        bouton('Reprendre sur ce poste (USB, 12 V débranché)', 'reprendre-ici', { 'data-id': rec.id }, 'btn btn-secondaire btn-petit'),
        v.enLigne ? bouton('Lancer le rodage sans les essais', 'rodage-seul', { 'data-id': rec.id }, 'btn btn-secondaire btn-petit') : null),
      v.enLigne ? h('p', { class: 'discret' }, 'Le rodage ne fait qu\'observer le socle : il n\'a pas besoin du code. C\'est noté au journal.') : null
    ];
  }

  // La page locale du socle, en mode technique : le propriétaire n'en voit que
  // l'essentiel ; sondes, essais, alimentation et le reste s'ouvrent à #technique.
  function lienPageLocale(rec) {
    const adresse = `http://${rec.id.toLowerCase()}.local/#technique`;
    return h('a', { href: adresse, target: '_blank', rel: 'noopener' }, adresse.replace(/^http:\/\//, ''));
  }

  function corpsSondes(rec) {
    const v = vivant(rec.id);
    if (rec.liaison !== 'aucune' && !rec.code) return corpsReprise(rec);
    if (rec.liaison === 'aucune') {
      if (controlesAFaire(rec)) return [blocControles(rec)];
      return [h('p', { class: 'aide' }, 'Page locale du socle en mode technique, ', lienPageLocale(rec), ', Réglages → Sondes : « Identifier » à côté de chaque zone, sonde serrée dans la main. Puis valider ici.'),
        h('div', { class: 'boutons' }, bouton('Sondes liées (page locale)', 'manuel-sondes', { 'data-id': rec.id }, 'btn'))];
    }
    const corps = [];
    // Les contrôles hors tension d'abord : rien ne s'identifie avant.
    if (controlesAFaire(rec)) return [blocControles(rec)];
    if (!v.enLigne) {
      corps.push(barreAttenteBanc(rec, v));
      return corps;
    }
    const inv = v.inventaire;
    if (inv && Array.isArray(inv.sondes)) {
      corps.push(h('div', { class: 'mesures' }, inv.sondes.map((x, i) => h('div', {}, h('b', {}, x.temp === null ? '—' : `${Number(x.temp).toFixed(1)} °C`),
        h('span', {}, `sonde ${i + 1} · ${x.rom.slice(-4)}${x.zone >= 0 ? ' · zone ' + (x.zone + 1) : ''}`)))));
      if (inv.sondes.length < NB_ZONES) corps.push(h('p', { class: 'erreur-code' }, `${inv.sondes.length} sonde(s) sur le bus pour ${NB_ZONES} zones : câblage (résistance de 4,7 kΩ, soudures).`));
    }
    const lies = new Map((rec.sondes || []).map(x => [x.zone, x.rom]));
    const t = v.tache && v.tache.type === 'identifier' ? v.tache : null;
    if (t) {
      corps.unshift(barreIdentification(v, t));
    } else {
      corps.push(h('ul', { class: 'coches' }, [1, 2].map(z => h('li', { 'data-etat': lies.has(z) ? 'fait' : '' },
        h('span', {}, lies.has(z) ? `Zone ${z} : sonde ${lies.get(z)}` : `Zone ${z} : à identifier`)))));
      corps.push(h('div', { class: 'boutons' },
        [1, 2].map(z => bouton(lies.has(z) ? `Refaire la zone ${z}` : `Identifier la zone ${z}`, 'identifier', { 'data-id': rec.id, 'data-zone': z }, lies.has(z) ? 'btn btn-secondaire btn-petit' : 'btn btn-petit')),
        bouton('Relire le bus', 'relire', { 'data-id': rec.id }, 'btn btn-fantome btn-petit')));
    }
    return corps;
  }

  function corpsChauffe(rec) {
    const v = vivant(rec.id);
    if (rec.liaison !== 'aucune' && !rec.code) return corpsReprise(rec);
    // Un socle arrivé ici sans ses contrôles hors tension (sondes validées à la main) : d'abord eux.
    if (controlesAFaire(rec)) return [blocControles(rec)];
    if (rec.liaison === 'aucune') {
      return [h('p', { class: 'aide' }, 'Page locale en mode technique, ', lienPageLocale(rec), ', Réglages → Essai de chauffe : un essai pour chaque zone, tapis branchés et sondes sur leurs plaques. Le socle donne son verdict.'),
        h('div', { class: 'boutons' }, bouton('Essais réussis (page locale)', 'manuel-chauffe', { 'data-id': rec.id }, 'btn'))];
    }
    const t = v.tache && v.tache.type === 'essai' ? v.tache : null;
    const faits = (rec.chauffe || []).map(c => ({ etat: c.ok ? (c.ecart ? 'attention' : 'fait') : 'echec', texte: `Zone ${c.zone} : ${c.ok ? 'OK' : 'ÉCHEC'}`, detail: c.texte }));
    // Une zone sans mesure (sonde muette) : l'essai serait refusé ; la piste, tout de suite.
    const muettes = v.enLigne ? [1, 2].filter(z => v.zones[z - 1] && tempZone(v, z) === null) : [];
    return [
      h('p', { class: 'aide' }, 'Tapis branchés, chaque sonde sur sa plaque. Chaque zone chauffe seule à pleine puissance, dix minutes au plus, jusqu\'au verdict du socle. Ne pas laisser sans surveillance : « Tout couper », en haut de la fiche, arrête l\'essai.'),
      coupeEnCours(rec) && !t ? h('p', { class: 'erreur-code' }, 'Chauffe suspendue (« Tout couper ») : « Rétablir la chauffe », en haut de la fiche, avant un essai.') : null,
      t ? barreEssai(v, t) : null,
      v.enLigne ? mesuresZones(v) : null,
      muettes.length ? h('p', { class: 'erreur-code' }, `${muettes.map(z => 'Zone ' + z).join(' et ')} sans mesure : sonde muette. 12 V débranché, vérifie les fils communs des sondes (jaune broche 4, rouge 3V3, noir GND), la résistance de 4,7 kΩ et la masse en étoile (le courant des tapis ne passe ni par la masse de la carte ni par celle des sondes) ; en USB, « scan » sur la console doit lister deux sondes. Puis « Lever les défauts » : le socle les garde même après un redémarrage.`) : null,
      // Un défaut se garde, redémarrage compris : on le lève d'ici une fois la cause réparée.
      v.enLigne && !t && [1, 2].some(z => defautDe(v.zones[z - 1]))
        ? h('div', { class: 'boutons' }, bouton('Cause réparée : lever les défauts', 'lever-defauts', { 'data-id': rec.id }, 'btn btn-secondaire')) : null,
      faits.length ? coches(faits) : null,
      t || !v.enLigne ? (v.enLigne ? null : barreAttenteBanc(rec, v))
        : h('div', { class: 'boutons' }, bouton(faits.length ? 'Refaire les essais' : 'Lancer les essais de chauffe', 'essais', { 'data-id': rec.id }, 'btn'),
          // Verdict « sondes inversées », sondes changées : on les identifie de nouveau.
          bouton('Revoir les sondes (étape 2)', 'revoir-sondes', { 'data-id': rec.id }, 'btn btn-fantome btn-petit'))
    ];
  }

  // Le rodage vu du serveur : son rapport (en cours, ou final) et les mesures
  // qu'il a gardées, minute par minute. Le rapport détaillé — paliers,
  // montées et descentes, points à vérifier datés, plaque apprise — vient de
  // la route du rodage ; la fiche n'en garde que la synthèse (verdict). Relu
  // chaque minute pour la fiche ouverte, tant que le rodage court.
  const rodagesServeur = new Map();        // id -> { rapport, points, pas, debut, fin, charge, enCours }
  function besoinRodageServeur(rec) {
    if (!partage.actif || !rec.rodage || (rec.rodage.verdict && rec.rodage.verdict.passe) || rec.liaison === 'aucune') return false;
    const c = rodagesServeur.get(rec.id);
    if (c && c.enCours) return false;
    if (!c) return true;
    return !rec.rodage.verdict && Date.now() - c.charge > 60000;
  }
  // Les bornes du rodage (secondes) : jusqu'au verdict, ou jusqu'à maintenant.
  function bornesRodage(rec) {
    return [Math.floor(rec.rodage.debut / 1000),
      Math.floor((rec.rodage.verdict ? Math.min(rec.rodage.fin, rec.rodage.verdict.t || rec.rodage.fin) : Date.now()) / 1000)];
  }
  async function chargerRodageServeur(rec) {
    const base = serveurRegistre(), jeton = authServeur();
    if (!base || !jeton) return;
    const avant = rodagesServeur.get(rec.id);
    rodagesServeur.set(rec.id, { ...(avant || { rapport: null, points: [], pas: 60 }), enCours: true, charge: Date.now() });
    try {
      const [debut, fin] = bornesRodage(rec);
      // 4 800 points au plus : une mesure par minute jusqu'à trois jours de rodage.
      const pas = Math.max(60, Math.ceil((fin - debut) / 4800 / 60) * 60);
      const [r, hist] = await Promise.all([appelServeur(base, `/api/atelier/socles/${rec.id}/rodage`, { jeton }),
        appelServeur(base, `/api/atelier/socles/${rec.id}/historique?depuis=${debut}&jusqua=${fin}&pas=${pas}`, { jeton })]);
      rodagesServeur.set(rec.id, { rapport: r.ok ? r.d.rapport || null : null, points: hist.ok && Array.isArray(hist.d.points) ? hist.d.points : [],
        pas, debut, fin, charge: Date.now(), enCours: false });
    } catch (e) {
      rodagesServeur.set(rec.id, { ...(avant || { rapport: null, points: [], pas: 60 }), charge: Date.now(), enCours: false });
    }
    invalider();
  }
  const virgule = (v, n = 1) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(n).replace('.', ','));
  const signeDe = (v, n = 2) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '—' : `${v < 0 ? '−' : '+'}${virgule(Math.abs(v), n)}`);
  const definie = v => v !== null && v !== undefined;
  const heureDe = ms => { const d = new Date(ms); return `${deux(d.getHours())}:${deux(d.getMinutes())}`; };
  // La fin d'une période : l'heure seule le même jour, la date sinon.
  const finDe = (de, a) => (new Date(de).toDateString() === new Date(a).toDateString() ? heureDe(a) : dateCourte(a));
  const mouvementReduit = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // ------------------------------------------------- rapport de rodage détaillé
  // Comme le tableau de bord tiré du CSV d'un socle : la courbe des deux zones
  // (températures, consignes, bande de tolérance, états minute par minute,
  // part de chauffe, événements), qu'on zoome et qu'on lit au survol ou au
  // clavier ; les points à vérifier, datés — un clic amène la courbe à leur
  // moment ; les chiffres en régime de chaque palier ; les montées et les
  // descentes ; la plaque apprise, comparée au reste du lot.
  const ETATS_RODAGE = { R: 'en régime, dans la tolérance', H: 'en régime, hors de la tolérance', T: 'en route vers sa consigne', A: 'plus chaude sans chauffer', F: 'en dessous, tapis à fond' };
  const nomEtat = code => ETATS_RODAGE[code] || code;
  const NIVEAUX_RODAGE = { grave: 'Grave', attention: 'À surveiller', info: 'Pour information' };
  const PERIODES_RODAGE = [['24h', '24 h', 86400], ['6h', '6 h', 21600], ['1h', '1 h', 3600]];
  const ALERTES_RODAGE = ['', 'en défaut', 'trop chaud', 'dérive'];
  const COURBE = { L: 960, H: 318, mg: 46, md: 10, mh: 16, yb: 252 };      // cadre de la courbe, en unités du viewBox
  const ZOOM_MIN_S = 900;                                                   // un quart d'heure au plus serré
  // La vue du rapport (fenêtre de la courbe, curseur, point choisi, filtre)
  // survit aux redessins de la fiche, à chaque mesure : l'élément aussi, tant
  // que les données ne changent pas.
  const vuesRodage = new Map();
  function vueRodage(id) {
    let v = vuesRodage.get(id);
    if (!v) { v = { el: null, cle: '', fenetre: null, curseur: null, clavier: false, epingle: false, choisi: -1, filtre: 'tout', liste: [], donnees: null }; vuesRodage.set(id, v); }
    return v;
  }
  function pointProche(pts, t) {
    let a = 0, b = pts.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (pts[m][0] < t) a = m; else b = m; }
    return Math.abs(pts[a][0] - t) <= Math.abs(pts[b][0] - t) ? a : b;
  }
  // Les morceaux continus d'une colonne (sans trou ni valeur absente), deux points au moins.
  function morceaux(pts, col, ecart) {
    const r = [];
    let m = [], t0 = null;
    for (const p of pts) {
      if (!definie(p[col]) || (t0 !== null && p[0] - t0 > ecart)) { if (m.length > 1) r.push(m); m = []; }
      if (definie(p[col])) { m.push(p); t0 = p[0]; } else t0 = null;
    }
    if (m.length > 1) r.push(m);
    return r;
  }

  // Ce que le reste du lot a mesuré pour une zone (rapports gardés au verdict).
  function valeursDuLot(rec, z, f) {
    return Object.values(reg.socles).filter(x => x.id !== rec.id && x.lot === rec.lot && x.rodage && x.rodage.rapport && Array.isArray(x.rodage.rapport.zones))
      .map(x => f(x.rodage.rapport.zones[z - 1] || {})).filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  }
  // Une valeur nettement hors du lot (LOT_MIN autres socles au moins) : signalée, pas refusée.
  function horsDuLot(v, t) {
    if (t.length < LOT_MIN || !(v > 0)) return null;
    const m = mediane(t);
    if (v >= m * LOT_BAS && v <= m * LOT_HAUT) return null;
    return { mediane: Math.round(m * 100) / 100, n: t.length, sens: v < m ? 'bas' : 'haut' };
  }
  // La plaque apprise et le régime de ce socle, comparés au reste du lot.
  function comparaisonLot(rec, r) {
    const tol = virgule((r.seuils || {}).tolerance);
    return [1, 2].map(z => {
      const zr = (r.zones || [])[z - 1] || {}, pl = zr.plaque || null;
      const apprise = x => !!x.plaque && x.plaque.appris !== false;
      const essai = (rec.chauffe || []).find(c => c.zone === z && c.ok && c.pente > 0);
      const nombre = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
      const lignes = [
        { cle: 'gain', nom: 'Vitesse de chauffe de la plaque', unite: '°C/min', dec: 1, valeur: pl && apprise(zr) ? nombre(pl.gain) : null,
          lot: valeursDuLot(rec, z, x => (apprise(x) ? x.plaque.gain : null)), conseil: { bas: 'tapis faible ou mal plaqué, plaque d\'une autre série ?', haut: 'plaque plus légère, ou sonde trop près du tapis ?' } },
        { cle: 'retard', nom: 'Retard de la sonde', unite: 's', dec: 0, valeur: pl && apprise(zr) ? nombre(pl.retard) : null,
          lot: valeursDuLot(rec, z, x => (apprise(x) ? x.plaque.retard : null)), conseil: { bas: 'sonde tout contre le tapis ?', haut: 'sonde mal plaquée, ou loin du tapis ?' } },
        { cle: 'pente', nom: 'Pente à l\'essai de chauffe', unite: '°C/min', dec: 2, valeur: essai ? essai.pente : null, lot: pentesDuLot(rec, z),
          conseil: { bas: 'tapis faible, sonde mal plaquée ?', haut: 'plaque d\'une autre série ?' } },
        { cle: 'chauffe', nom: 'Chauffe en régime', unite: '% du temps', dec: 0, valeur: nombre(zr.chauffeRegime), lot: valeursDuLot(rec, z, x => x.chauffeRegime),
          conseil: { bas: 'zone chauffée d\'ailleurs ?', haut: 'tapis faible, ou pertes (isolation, courant d\'air) ?' } },
        { cle: 'tenue', nom: `Tenue à ±${tol} °C`, unite: '%', dec: 1, valeur: nombre(zr.dansTolerance), lot: valeursDuLot(rec, z, x => x.dansTolerance), conseil: null }
      ];
      for (const l of lignes) l.ecart = l.conseil ? horsDuLot(l.valeur, l.lot) : null;
      return { zone: z, appris: pl ? pl.appris : null, lignes };
    });
  }
  // Les écarts au lot, comme des points à vérifier (à la fin du rodage).
  function pointsDuLot(rec, r) {
    const fin = r.fin || Date.now();
    return comparaisonLot(rec, r).flatMap(c => c.lignes.filter(l => l.ecart).map(l => ({ t: fin, zone: c.zone, niveau: 'attention', genre: 'lot',
      texte: `zone ${c.zone} : ${l.nom.toLowerCase()} ${virgule(l.valeur, l.dec)} ${l.unite}, nettement ${l.ecart.sens === 'bas' ? 'sous' : 'au-dessus de'} la médiane du lot (${virgule(l.ecart.mediane, l.dec)}, ${l.ecart.n} socles) : ${l.conseil[l.ecart.sens]}` })));
  }
  // Les points du serveur et ceux du lot, dans l'ordre du temps.
  function pointsRodage(rec, r) {
    if (!r) return [];
    return [...(Array.isArray(r.points) ? r.points : []), ...pointsDuLot(rec, r)].sort((a, b) => a.t - b.t);
  }
  // Ce qui, ailleurs que dans les données du rodage, change le rapport : le lot, les essais.
  const signatureLot = rec => Object.values(reg.socles).filter(x => x.lot === rec.lot && x.id !== rec.id && x.rodage && x.rodage.rapport)
    .map(x => `${x.id}:${x.rodage.rapport.t}`).join(',') + '|' + (rec.chauffe || []).map(c => c.pente).join(',');

  function blocRodageServeur(rec) {
    if (besoinRodageServeur(rec)) chargerRodageServeur(rec);
    const c = rodagesServeur.get(rec.id);
    // Le rapport détaillé du serveur, sinon la synthèse gardée dans la fiche.
    const rapport = (c && c.rapport) || (rec.rodage && rec.rodage.rapport) || null;
    // Une courbe s'il y a au moins deux minutes, et une température quelque part.
    const courbe = !!(c && c.points && c.points.length > 1 && c.points.some(p => definie(p[1]) || definie(p[3])));
    if (!rapport && !courbe) return null;
    const v = vueRodage(rec.id);
    const cle = [c ? c.charge : 0, rapport ? rapport.t : 0, rec.rodage.verdict ? 1 : 0, signatureLot(rec)].join('|');
    if (v.el && v.cle === cle) return v.el;
    // Une fiche à la fois : les rapports des autres socles ne gardent que leur vue (fenêtre, point, filtre).
    for (const [id, x] of vuesRodage) if (id !== rec.id) Object.assign(x, { el: null, cle: '', zone: null, svg: null, bulle: null, barre: null, listeEl: null, filtresEl: null, donnees: null });
    v.cle = cle;
    return construireRapport(rec, courbe ? c : null, rapport, v);
  }

  function construireRapport(rec, c, rapport, v) {
    v.liste = pointsRodage(rec, rapport);
    if (v.choisi >= v.liste.length) v.choisi = -1;
    v.donnees = c ? { rec, pts: c.points, pas: c.pas, de0: c.debut, a0: Math.max(c.fin, c.debut + 60), rapport: rapport || {}, liste: v.liste } : null;
    if (v.donnees && v.fenetre && (v.fenetre.de < v.donnees.de0 || v.fenetre.a > v.donnees.a0)) v.fenetre = null;
    v.listeEl = v.filtresEl = v.zone = v.svg = null;
    const detaille = !!(rapport && Array.isArray(rapport.points));
    v.el = h('div', { class: 'rapport-rodage' },
      h('h4', {}, rec.rodage && rec.rodage.verdict ? 'Rapport de rodage' : 'Rodage en direct (mesures gardées par le serveur)'),
      rapport ? resumeRodage(rapport, v.liste) : null,
      c ? blocCourbe(rec, v) : null,
      detaille || v.liste.length ? blocPoints(rec, v, rapport) : null,
      rapport ? tablePaliers(rec, rapport) : null,
      rapport ? tableMontees(rec, rapport) : null,
      rapport ? tablePlaque(rec, rapport) : null,
      rapport ? h('h5', {}, 'Synthèse') : null,
      rapport ? tableRapport(rapport) : null,
      h('div', { class: 'boutons' },
        rapport ? bouton('Rapport détaillé (JSON)', 'rodage-json', { 'data-id': rec.id }, 'btn btn-fantome btn-petit') : null,
        c ? bouton('Mesures du rodage (CSV, à la minute)', 'rodage-csv', { 'data-id': rec.id }, 'btn btn-fantome btn-petit') : null));
    if (c) { dessinerCourbe(v); brancherCourbe(v); }
    majListe(v);
    return v.el;
  }

  // En tête : la tenue de chaque zone en régime et le compte des points à vérifier.
  function resumeRodage(r, liste) {
    const tol = virgule((r.seuils || {}).tolerance);
    const zones = (r.zones || []).filter(z => z && z.points).map(z => `Zone ${z.zone} : à ±${tol} °C ${z.dansTolerance === null ? '—' : `${virgule(z.dansTolerance)} %`} du temps en régime`
      + (definie(z.ecartType) ? ` (écart-type ${virgule(z.ecartType, 2)} °C, biais ${signeDe(z.biais)} °C)` : '')
      + (z.depassementMax === null ? '' : `, ${signeDe(z.depassementMax)} °C au plus au-dessus`) + '.');
    const n = { grave: 0, attention: 0, info: 0, ...(r.pointsResume || {}) };
    if (Array.isArray(r.points)) for (const p of liste) if (p.genre === 'lot') n.attention++;
    const compte = [n.grave ? `${n.grave} grave${n.grave > 1 ? 's' : ''}` : '', n.attention ? `${n.attention} à surveiller` : '', n.info ? `${n.info} pour information` : ''].filter(Boolean);
    return h('div', { class: 'resume-rodage' }, zones.map(t => h('p', {}, t)),
      r.pointsResume ? h('p', { class: compte.length && n.grave ? 'erreur-code' : 'discret' }, compte.length ? `Points à vérifier : ${compte.join(', ')}.` : 'Aucun point à vérifier.') : null);
  }

  function blocCourbe(rec, v) {
    const d = v.donnees, total = d.a0 - d.de0;
    v.barre = h('div', { class: 'filtres barre-courbe', role: 'group', 'aria-label': 'Période affichée' },
      bouton('Tout le rodage', 'rodage-vue', { 'data-id': rec.id, 'data-vue': 'tout', id: `ro-${rec.id}-tout`, 'aria-pressed': 'true' }, ''),
      PERIODES_RODAGE.filter(([, , duree]) => duree < total).map(([k, lib]) => bouton(lib, 'rodage-vue', { 'data-id': rec.id, 'data-vue': k, id: `ro-${rec.id}-${k}`, 'aria-pressed': 'false' }, '')));
    v.zone = h('div', { class: 'zone-graphe', id: `ro-${rec.id}-courbe`, tabindex: '0', role: 'group',
      'aria-label': 'Courbe du rodage. Flèches gauche et droite : minute par minute ; page précédente et suivante : heure par heure ; début et fin : bords de la vue ; plus et moins : zoomer ; zéro : tout le rodage ; Échap : sans curseur.' });
    v.bulle = h('div', { class: 'bulle-graphe', 'aria-live': 'polite', hidden: true });
    v.zone.append(v.bulle);
    return h('div', { class: 'courbe-bloc' }, v.barre,
      h('p', { class: 'discret aide-courbe' }, 'Molette : zoomer ; glisser : se déplacer ; double-clic : tout le rodage. Survol ou flèches du clavier : les valeurs exactes, minute par minute.'),
      v.zone, h('p', { class: 'legende-rodage' },
        h('span', { class: 'l-z1' }, 'zone 1'), h('span', { class: 'l-z2' }, 'zone 2'), h('span', { class: 'l-c' }, 'consignes (pointillés)'),
        h('span', { class: 'l-bande' }, `tolérance (±${virgule((d.rapport.seuils || {}).tolerance || 0.5)} °C)`),
        h('span', { class: 'l-etat-R' }, 'en régime'), h('span', { class: 'l-etat-H' }, 'hors tolérance'), h('span', { class: 'l-etat-T' }, 'en route'),
        h('span', { class: 'l-etat-A' }, 'chaude sans chauffer'), h('span', { class: 'l-etat-F' }, 'tapis à fond'),
        h('span', { class: 'l-h' }, 'tapis alimenté (part du temps)'), h('span', { class: 'l-repere' }, 'événement'), h('span', { class: 'l-marque' }, 'point à vérifier'),
        h('span', { class: 'l-trou' }, 'sans mesures')));
  }
  const fenetreRodage = v => (v.fenetre ? [v.fenetre.de, v.fenetre.a] : [v.donnees.de0, v.donnees.a0]);

  // La courbe de la fenêtre : redessinée à chaque zoom ou déplacement, sans toucher au reste de la fiche.
  function dessinerCourbe(v) {
    const d = v.donnees, { L, H, mg, md, mh, yb } = COURBE, id = d.rec.id;
    const [de, a] = fenetreRodage(v);
    const pts = d.pts;
    let i0 = pointProche(pts, de), i1 = pointProche(pts, a);
    if (pts[i0][0] > de && i0 > 0) i0--;
    if (pts[i1][0] < a && i1 < pts.length - 1) i1++;
    const vis = pts.slice(i0, i1 + 1);
    const tol = Number((d.rapport.seuils || {}).tolerance) || 0.5;
    const vals = [];
    for (const p of vis) for (const k of [1, 2, 3, 4]) if (definie(p[k])) vals.push(p[k] / 100);
    const min = Math.floor((vals.length ? Math.min(...vals) : 20) - tol - 0.2);
    let max = Math.ceil((vals.length ? Math.max(...vals) : 30) + tol + 0.2);
    if (max - min < 2) max = min + 2;
    const x = t => mg + (L - mg - md) * (t - de) / (a - de);
    const y = val => mh + (yb - mh) * (max - val) / (max - min);
    const svg = s('svg', { viewBox: `0 0 ${L} ${H}`, class: 'courbe-rodage', role: 'img' });
    const clip = `ro-clip-${id}`;
    svg.append(s('defs', {}, s('clipPath', { id: clip }, s('rect', { x: mg, y: 0, width: L - mg - md, height: H }))));
    // Grille, degrés et heures.
    const pasY = max - min <= 3 ? 0.5 : max - min <= 6 ? 1 : max - min <= 14 ? 2 : 5;
    for (let val = Math.ceil(min / pasY) * pasY; val <= max; val += pasY) {
      svg.append(s('line', { class: 'grille', x1: mg, x2: L - md, y1: y(val).toFixed(1), y2: y(val).toFixed(1) }),
        s('text', { class: 'axe', x: mg - 6, y: (y(val) + 3.5).toFixed(1), 'text-anchor': 'end' }, `${virgule(val, pasY < 1 ? 1 : 0)}°`));
    }
    const decal = -new Date(de * 1000).getTimezoneOffset() * 60;
    const pasT = [300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200].find(p => (a - de) / p <= 8) || 86400 * Math.ceil((a - de) / 86400 / 8);
    for (let t = Math.ceil((de + decal) / pasT) * pasT - decal; t <= a; t += pasT) {
      const dt = new Date(t * 1000), minuit = (t + decal) % 86400 === 0;
      svg.append(s('line', { class: 'grille', x1: x(t).toFixed(1), x2: x(t).toFixed(1), y1: mh, y2: yb }),
        s('text', { class: 'axe', x: x(t).toFixed(1), y: yb + 13, 'text-anchor': 'middle' },
          minuit || pasT >= 43200 ? `${deux(dt.getDate())}/${deux(dt.getMonth() + 1)}${minuit ? '' : ` ${heureDe(t * 1000)}`}` : heureDe(t * 1000)));
    }
    const plot = s('g', { 'clip-path': `url(#${clip})` });
    svg.append(plot);
    // Sans mesures : plus de trois pas (cinq minutes au moins) sans point.
    const ecart = Math.max(300, 3 * d.pas);
    const trou = (t0, t1) => plot.append(s('rect', { class: 'trou', x: x(t0).toFixed(1), y: mh, width: Math.max(1, x(t1) - x(t0)).toFixed(1), height: yb - mh },
      s('title', {}, `Pas de mesures du ${dateCourte(t0 * 1000)} au ${dateCourte(t1 * 1000)} (${duree((t1 - t0) * 1000)})`)));
    let prec = Math.max(de, d.de0);
    for (const p of vis) { if (p[0] - prec > ecart) trou(prec, p[0]); prec = Math.max(prec, p[0]); }
    if (Math.min(a, d.a0) - prec > ecart) trou(prec, Math.min(a, d.a0));
    // Le point choisi dans la liste : sa période, ou son instant.
    const choisi = v.choisi >= 0 ? v.liste[v.choisi] : null;
    if (choisi) {
      const t0 = (choisi.de || choisi.t) / 1000, t1 = (choisi.a || choisi.t) / 1000;
      if (t1 > t0) plot.append(s('rect', { class: 'selection', x: x(Math.max(de, t0)).toFixed(1), y: mh, width: Math.max(1, x(Math.min(a, t1)) - x(Math.max(de, t0))).toFixed(1), height: yb - mh }));
      else plot.append(s('line', { class: 'selection-ligne', x1: x(t0).toFixed(1), x2: x(t0).toFixed(1), y1: mh, y2: yb }));
    }
    // Bande de tolérance autour de chaque consigne, consignes, températures.
    for (const [ci, cls] of [[2, 'b1'], [4, 'b2']]) {
      for (const m of morceaux(vis, ci, ecart)) {
        const haut = m.map(p => `${x(p[0]).toFixed(1)},${y(p[ci] / 100 + tol).toFixed(1)}`);
        const bas = m.slice().reverse().map(p => `${x(p[0]).toFixed(1)},${y(p[ci] / 100 - tol).toFixed(1)}`);
        plot.append(s('polygon', { class: `bande ${cls}`, points: haut.concat(bas).join(' ') }));
      }
    }
    for (const [col, cls] of [[2, 'c1'], [4, 'c2'], [1, 'z1'], [3, 'z2']]) {
      for (const m of morceaux(vis, col, ecart)) plot.append(s('polyline', { class: cls, points: m.map(p => `${x(p[0]).toFixed(1)},${y(p[col] / 100).toFixed(1)}`).join(' ') }));
    }
    // Événements notés par le serveur.
    for (const e of d.rapport.evenements || []) {
      const t = e.t / 1000;
      if (t < de || t > a) continue;
      const xe = x(t).toFixed(1);
      plot.append(s('g', { class: `repere repere-${String(e.type).replace(/[^a-z]/g, '-')}` }, s('line', { x1: xe, x2: xe, y1: mh, y2: yb }),
        s('circle', { cx: xe, cy: mh + 4, r: 3.5 }), s('title', {}, `${e.texte} — ${dateCourte(e.t)}`)));
    }
    // Sous la courbe, par zone : son état minute par minute, puis la part de chauffe.
    const rangs = [[yb + 22, yb + 30], [yb + 44, yb + 52]];
    const largeur = Math.max(2, (L - mg - md) * d.pas / (a - de));
    const nb = Math.ceil((L - mg - md) / largeur);
    [0, 1].forEach(z => {
      svg.append(s('text', { class: 'axe', x: mg - 6, y: rangs[z][0] + 11, 'text-anchor': 'end' }, `z${z + 1}`));
      const zr = (d.rapport.zones || [])[z];
      for (const [e0, e1, code] of zr && Array.isArray(zr.etats) ? zr.etats : []) {
        const t0 = Math.max(de, e0 / 1000), t1 = Math.min(a, e1 / 1000);
        if (t1 <= t0) continue;
        svg.append(s('rect', { class: `etat etat-${code}`, x: x(t0).toFixed(1), y: rangs[z][0], width: Math.max(0.6, x(t1) - x(t0)).toFixed(1), height: 6 },
          s('title', {}, `Zone ${z + 1}, ${nomEtat(code)} : ${dateCourte(t0 * 1000)} → ${finDe(t0 * 1000, t1 * 1000)}`)));
      }
      const somme = new Array(nb).fill(0), compte = new Array(nb).fill(0);
      for (const p of vis) {
        if (!definie(p[7 + z]) || p[0] < de || p[0] >= a) continue;
        const k = Math.min(nb - 1, Math.floor((x(p[0]) - mg) / largeur));
        somme[k] += p[7 + z]; compte[k]++;
      }
      for (let k = 0; k < nb; k++) {
        if (somme[k] > 0) svg.append(s('rect', { class: `h${z + 1}`, x: (mg + k * largeur).toFixed(1), y: rangs[z][1], width: largeur.toFixed(1), height: 6, opacity: (0.2 + 0.8 * somme[k] / compte[k] / 100).toFixed(2) }));
      }
    });
    // Les points à vérifier, en repères au-dessus de la courbe (un clic : ce point).
    v.liste.forEach((p, i) => {
      const t = p.t / 1000;
      if (t < de || t > a) return;
      const xp = x(t);
      svg.append(s('path', { class: `marque marque-${p.niveau}${i === v.choisi ? ' choisie' : ''}`, 'data-i': i, d: `M${(xp - 5).toFixed(1)},2 L${(xp + 5).toFixed(1)},2 L${xp.toFixed(1)},${mh - 3} Z` },
        s('title', {}, `${NIVEAUX_RODAGE[p.niveau]} — ${dateCourte(p.t)} : ${p.texte}`)));
    });
    const dansVue = vis.filter(p => p[0] >= de && p[0] <= a);
    const bornes = col => { const t = dansVue.map(p => p[col]).filter(definie); return t.length ? `de ${virgule(Math.min(...t) / 100)} à ${virgule(Math.max(...t) / 100)} °C` : 'sans mesure'; };
    svg.setAttribute('aria-label', `Rodage, du ${dateCourte(de * 1000)} au ${dateCourte(a * 1000)} : zone 1 ${bornes(1)}, zone 2 ${bornes(3)} ;`
      + ` ${v.liste.filter(p => p.t / 1000 >= de && p.t / 1000 <= a).length} point(s) à vérifier dans cette vue.`);
    if (v.svg) v.svg.replaceWith(svg); else v.zone.insertBefore(svg, v.bulle);
    v.svg = svg;
    v.geo = { de, a, x, y };
    majCurseur(v);
    // La période choisie, pressée.
    for (const b of v.barre.querySelectorAll('button')) {
      const p = PERIODES_RODAGE.find(([k]) => k === b.dataset.vue);
      b.setAttribute('aria-pressed', String(p ? !!v.fenetre && Math.abs(a - de - p[2]) < 60 : !v.fenetre));
    }
  }

  // L'état d'une zone à un instant : celui que le serveur a classé.
  function etatRodage(r, z, t) {
    const e = (r.zones || [])[z] && r.zones[z].etats;
    if (!Array.isArray(e)) return null;
    const ms = t * 1000;
    const x = e.find(([e0, e1]) => ms >= e0 && ms < e1);
    return x ? x[2] : null;
  }
  // Le curseur et sa bulle : l'heure, les valeurs exactes des deux zones, leur état,
  // la santé du socle, les événements et les points à vérifier de cet instant.
  function majCurseur(v) {
    const d = v.donnees, g = v.geo, svg = v.svg;
    svg.querySelectorAll('.curseur, .point-curseur').forEach(x => x.remove());
    if (v.curseur === null || v.curseur < g.de || v.curseur > g.a) { v.bulle.hidden = true; return; }
    const p = d.pts[pointProche(d.pts, v.curseur)];
    const xs = g.x(p[0]);
    svg.append(s('line', { class: 'curseur', x1: xs.toFixed(1), x2: xs.toFixed(1), y1: COURBE.mh, y2: COURBE.yb + 58 }));
    for (const z of [0, 1]) if (definie(p[1 + 2 * z])) svg.append(s('circle', { class: `point-curseur p${z + 1}`, cx: xs.toFixed(1), cy: g.y(p[1 + 2 * z] / 100).toFixed(1), r: 3.5 }));
    const zoneTexte = z => {
      const ti = 1 + 2 * z, ci = 2 + 2 * z;
      if (!definie(p[ti])) return h('div', {}, h('b', {}, `Zone ${z + 1} `), 'pas de mesure');
      const etat = etatRodage(d.rapport, z, p[0]);
      return h('div', {}, h('b', {}, `Zone ${z + 1} `), `${virgule(p[ti] / 100, 2)} °C`,
        definie(p[ci]) ? ` pour ${virgule(p[ci] / 100, 2)} (${signeDe((p[ti] - p[ci]) / 100)})` : '',
        definie(p[5 + z]) ? ` · demande ${p[5 + z]} %` : '', definie(p[7 + z]) ? ` · tapis ${p[7 + z]} %` : '',
        etat ? ` · ${nomEtat(etat)}` : '', p[9 + z] > 0 ? h('span', { class: 'alerte-texte' }, ` · ${ALERTES_RODAGE[p[9 + z]]}`) : null);
    };
    const sante = [definie(p[11]) ? `signal ${p[11]} dBm` : '', definie(p[12]) ? `mémoire ${Math.round(p[12] / 1024)} Ko` : '',
      definie(p[13]) ? `en marche depuis ${duree(p[13] * 1000)}` : ''].filter(Boolean).join(' · ');
    const pres = Math.max(90, d.pas);
    const evts = (d.rapport.evenements || []).filter(e => Math.abs(e.t / 1000 - p[0]) <= pres);
    const marques = v.liste.filter(q => (q.de && q.a ? q.de / 1000 - 30 <= p[0] && q.a / 1000 + 30 >= p[0] : Math.abs(q.t / 1000 - p[0]) <= pres));
    v.bulle.replaceChildren(...[h('div', { class: 'quand' }, new Date(p[0] * 1000).toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })),
      zoneTexte(0), zoneTexte(1), sante ? h('div', { class: 'discret' }, sante) : null, d.pas > 60 ? h('div', { class: 'discret' }, `moyenne sur ${duree(d.pas * 1000)}`) : null,
      ...evts.map(e => h('div', { class: 'evenement' }, `${e.texte}, à ${heureDe(e.t)}`)),
      ...marques.slice(0, 4).map(q => h('div', { class: `point point-${q.niveau}` }, `${NIVEAUX_RODAGE[q.niveau]} : ${q.texte}`))].filter(Boolean));
    v.bulle.hidden = false;
    // La bulle reste dans le cadre : à droite du curseur, à sa gauche près du bord droit.
    const rs = svg.getBoundingClientRect(), rz = v.zone.getBoundingClientRect();
    if (!rs.width) return;
    const px = rs.left - rz.left + v.zone.scrollLeft + xs / COURBE.L * rs.width;
    v.bulle.style.left = `${Math.max(0, Math.round(xs > COURBE.L * 0.6 ? px - 12 - v.bulle.offsetWidth : px + 12))}px`;
  }

  // Zoom et déplacement : la fenêtre reste dans le rodage, un quart d'heure au plus serré.
  function appliquerFenetre(v, de, a) {
    const d = v.donnees, total = d.a0 - d.de0;
    if (de === null) v.fenetre = null;
    else {
      const min = Math.min(ZOOM_MIN_S, total);
      if (a - de < min) { const m = (de + a) / 2; de = m - min / 2; a = m + min / 2; }
      if (a - de >= total) v.fenetre = null;
      else {
        if (de < d.de0) { a += d.de0 - de; de = d.de0; }
        if (a > d.a0) { de -= a - d.a0; a = d.a0; }
        v.fenetre = { de: Math.round(de), a: Math.round(a) };
      }
    }
    dessinerCourbe(v);
  }
  function zoomerRodage(v, facteur, pivot) {
    const [de, a] = fenetreRodage(v);
    appliquerFenetre(v, pivot - (pivot - de) * facteur, pivot + (a - pivot) * facteur);
  }
  // Une période (24 h, 6 h, 1 h) autour du curseur, sinon du milieu de la vue.
  function periodeRodage(v, k) {
    const p = PERIODES_RODAGE.find(([x]) => x === k);
    if (!p) { appliquerFenetre(v, null); return; }
    const [de, a] = fenetreRodage(v), c = v.curseur === null ? (de + a) / 2 : v.curseur;
    appliquerFenetre(v, c - p[2] / 2, c + p[2] / 2);
  }
  // Un point de la liste : la courbe à son moment (sa période, et un peu autour), le curseur dessus.
  function choisirPoint(v, i) {
    const p = v.liste[i];
    if (!p) return;
    v.choisi = i;
    majListe(v);
    if (!v.donnees) return;
    const de = (p.de || p.t) / 1000, a = (p.a || p.t) / 1000;
    const marge = Math.max(1800, (a - de) * 0.4);
    v.curseur = p.t / 1000;
    v.epingle = true;
    appliquerFenetre(v, de - marge, a + marge);
    amenerCourbe(v);
  }
  // La courbe amenée sous les yeux (sans glisser si le poste préfère moins de mouvement).
  function amenerCourbe(v) {
    if (v.zone.scrollIntoView) v.zone.scrollIntoView({ block: 'nearest', behavior: mouvementReduit() ? 'auto' : 'smooth' });
  }
  // Un palier ou une montée des tableaux : sa période sur la courbe.
  function voirPeriode(v, de, a) {
    const marge = Math.max(600, (a - de) * 0.05);
    appliquerFenetre(v, de - marge, a + marge);
    amenerCourbe(v);
  }
  // La ligne d'un tableau (palier, ou montée jusqu'à son arrivée — trois heures sans arrivée).
  function voirLigneRodage(v, palier, zone, i) {
    const z = v.donnees && (v.donnees.rapport.zones || [])[zone - 1];
    const x = z && (palier ? z.paliers : z.transitions)[i];
    if (x) voirPeriode(v, x.de / 1000, (palier ? x.a : x.arrivee || x.de + 3 * 3600000) / 1000);
  }
  function majListe(v) {
    if (!v.listeEl) return;
    v.filtresEl.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.niveau === v.filtre)));
    [...v.listeEl.children].forEach((li, i) => {
      li.hidden = v.filtre !== 'tout' && li.dataset.niveau !== v.filtre;
      li.firstElementChild.setAttribute('aria-pressed', String(i === v.choisi));
    });
  }

  // Souris (survol, molette, glisser, double-clic) et clavier sur la courbe.
  let glisseRodage = null;                  // { v, x, f, largeur, bouge, cible } pendant un glisser
  function brancherCourbe(v) {
    const z = v.zone;
    const tempsDe = clientX => {
      const r = v.svg.getBoundingClientRect();
      if (!r.width) return null;
      const g = v.geo;
      return g.de + ((clientX - r.left) * COURBE.L / r.width - COURBE.mg) * (g.a - g.de) / (COURBE.L - COURBE.mg - COURBE.md);
    };
    z.addEventListener('pointermove', ev => {
      if (glisseRodage) return;
      const t = tempsDe(ev.clientX);
      if (t === null) return;
      v.clavier = false; v.epingle = false; v.curseur = t;
      majCurseur(v);
    });
    z.addEventListener('pointerleave', () => { if (!v.clavier && !v.epingle && !glisseRodage) { v.curseur = null; majCurseur(v); } });
    z.addEventListener('wheel', ev => {
      const t = tempsDe(ev.clientX);
      if (t === null) return;
      ev.preventDefault();
      zoomerRodage(v, ev.deltaY > 0 ? 1.25 : 0.8, t);
    }, { passive: false });
    z.addEventListener('dblclick', () => appliquerFenetre(v, null));
    z.addEventListener('pointerdown', ev => {
      if (ev.button) return;
      const r = v.svg.getBoundingClientRect();
      if (!r.width) return;
      glisseRodage = { v, x: ev.clientX, f: fenetreRodage(v), largeur: r.width, bouge: false, cible: ev.target };
    });
    z.addEventListener('keydown', ev => clavierCourbe(v, ev));
    // Le focus perdu pour de bon (pas un simple redessin de la fiche) : plus de curseur au clavier.
    z.addEventListener('focusout', () => setTimeout(() => {
      if (v.clavier && document.activeElement !== v.zone) { v.clavier = false; v.curseur = null; majCurseur(v); }
    }, 0));
  }
  window.addEventListener('pointermove', ev => {
    const g = glisseRodage;
    if (!g) return;
    const dx = ev.clientX - g.x;
    if (!g.bouge && Math.abs(dx) < 4) return;
    g.bouge = true;
    const [de, a] = g.f;
    const decalage = -dx * COURBE.L / g.largeur / (COURBE.L - COURBE.mg - COURBE.md) * (a - de);
    appliquerFenetre(g.v, de + decalage, a + decalage);
  });
  const finGlisse = ev => {
    const g = glisseRodage;
    glisseRodage = null;
    if (!g || g.bouge || ev.type === 'pointercancel') return;
    // Un clic sans glisser, sur le repère d'un point à vérifier : ce point.
    const m = g.cible.closest('[data-i]');
    if (m) choisirPoint(g.v, Number(m.getAttribute('data-i')));
  };
  window.addEventListener('pointerup', finGlisse);
  window.addEventListener('pointercancel', finGlisse);
  function clavierCourbe(v, ev) {
    const d = v.donnees, k = ev.key;
    const [de, a] = fenetreRodage(v);
    if (k === '+' || k === '=' || k === '-') { ev.preventDefault(); zoomerRodage(v, k === '-' ? 2 : 0.5, v.curseur === null ? (de + a) / 2 : v.curseur); return; }
    if (k === '0') { ev.preventDefault(); appliquerFenetre(v, null); return; }
    if (k === 'Escape') { ev.preventDefault(); v.clavier = false; v.epingle = false; v.curseur = null; majCurseur(v); return; }
    const pas = { ArrowLeft: -1, ArrowRight: 1, PageUp: -60, PageDown: 60 }[k];
    if (pas === undefined && k !== 'Home' && k !== 'End') return;
    ev.preventDefault();
    const n = d.pts.length;
    const i = k === 'Home' ? pointProche(d.pts, de) : k === 'End' ? pointProche(d.pts, a)
      : v.curseur === null ? pointProche(d.pts, pas > 0 ? de : a) : Math.max(0, Math.min(n - 1, pointProche(d.pts, v.curseur) + pas));
    v.clavier = true;
    v.curseur = d.pts[i][0];
    // Le curseur sort de la vue : elle le suit.
    if (v.curseur < de || v.curseur > a) appliquerFenetre(v, v.curseur - (a - de) / 2, v.curseur + (a - de) / 2);
    else majCurseur(v);
  }

  // La liste des points à vérifier, filtrable par gravité.
  function blocPoints(rec, v, r) {
    const liste = v.liste;
    const nb = n => liste.filter(p => p.niveau === n).length;
    v.filtresEl = h('div', { class: 'filtres', role: 'group', 'aria-label': 'Points à vérifier, par gravité' },
      [['tout', `Tous (${liste.length})`], ['grave', `Graves (${nb('grave')})`], ['attention', `À surveiller (${nb('attention')})`], ['info', `Pour information (${nb('info')})`]]
        .map(([k, lib]) => bouton(lib, 'rodage-filtre', { 'data-id': rec.id, 'data-niveau': k, id: `ro-${rec.id}-f-${k}`, 'aria-pressed': 'false' }, '')));
    v.listeEl = h('ol', { class: 'points-rodage' }, liste.map((p, i) => h('li', { 'data-niveau': p.niveau },
      bouton([h('span', { class: 'quand' }, dateCourte(p.t)), h('span', { class: 'niveau' }, NIVEAUX_RODAGE[p.niveau]), h('span', { class: 'texte' }, p.texte)],
        'rodage-point', { 'data-id': rec.id, 'data-i': i, id: `ro-${rec.id}-p${i}`, 'aria-pressed': 'false' }, 'point-rodage'))));
    const autres = Array.isArray(r.points) && r.pointsTotal > r.points.length ? r.pointsTotal - r.points.length : 0;
    return h('div', { class: 'bloc-points' }, h('h5', {}, 'Points à vérifier'),
      liste.length ? [v.filtresEl, v.donnees ? h('p', { class: 'discret' }, 'Chaque point amène la courbe à son moment.') : null, v.listeEl]
        : h('p', { class: 'aide' }, 'Aucun point à vérifier : rien d\'anormal dans les mesures du rodage.'),
      autres > 0 ? h('p', { class: 'discret' }, `Et ${autres} autre(s), moins marquant(s) : la bande d'état sous la courbe les montre.`) : null);
  }

  // Les paliers : une consigne tenue dix minutes au moins, et ses chiffres en régime.
  // Une ligne de titre par zone ; les nombres ne se coupent pas.
  const ampleur = (v, signe) => (v > 0 ? `${signe}${virgule(v, 2)}` : virgule(v, 2));
  const titreZone = (z, n) => h('tr', { class: 'groupe' }, h('th', { scope: 'colgroup', colspan: String(n) }, h('span', { class: `pastille p${z}`, 'aria-hidden': 'true' }), `Zone ${z}`));
  function tablePaliers(rec, r) {
    const corps = [];
    for (const z of r.zones || []) {
      const liste = z && Array.isArray(z.paliers) ? z.paliers : [];
      if (liste.length) corps.push(titreZone(z.zone, 7));
      liste.forEach((p, i) => corps.push(h('tr', {},
        h('th', { scope: 'row' }, `${p.nom ? `${p.nom}, ` : ''}${virgule(p.consigne)} °C`),
        h('td', {}, bouton(`${dateCourte(p.de)} → ${finDe(p.de, p.a)}`, 'rodage-palier',
          { 'data-id': rec.id, 'data-zone': z.zone, 'data-i': i, id: `ro-${rec.id}-z${z.zone}-pa${i}`, title: 'Voir ce palier sur la courbe' }, 'lien'),
        h('span', { class: 'sous' }, duree(p.a - p.de))),
        h('td', {}, p.dansTolerance === null ? '—' : `${virgule(p.dansTolerance)} %`, h('span', { class: 'sous' }, `${p.regimeMin} min en régime`)),
        h('td', {}, p.ecartMoyen === null ? '—' : `${virgule(p.ecartMoyen, 2)} · ${signeDe(p.biais)} · ${virgule(p.ecartType, 2)}`),
        h('td', {}, p.min === null ? '—' : `${virgule(p.min)} – ${virgule(p.max)}`),
        h('td', {}, p.min === null ? '—' : `${ampleur(p.depassementMax, '+')} / ${ampleur(p.sousConsigneMax, '−')}`),
        h('td', {}, p.chauffe === null ? '—' : `${virgule(p.chauffe, 0)} %`))));
    }
    if (!corps.length) return null;
    return h('div', { class: 'bloc-paliers' }, h('h5', {}, 'Paliers, en régime'),
      h('p', { class: 'discret' }, 'Une consigne tenue dix minutes au moins (jour, nuit, réglage). Chiffres du régime : sans la mise en température ni la consigne en mouvement, sans les minutes chaudes sans chauffer ni tapis à fond.'),
      h('div', { class: 'table-defile' }, h('table', { class: 'table-rapport table-paliers' },
        h('thead', {}, h('tr', {}, ['Palier', 'Période', `À ±${virgule((r.seuils || {}).tolerance)} °C`, 'Écart moyen · biais · écart-type (°C)', 'Températures (°C)', 'Au-dessus / en dessous (°C)', 'Tapis']
          .map(t => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, corps))));
  }
  // Montées et descentes : la mise en température, puis chaque changement de consigne.
  function tableMontees(rec, r) {
    const corps = [];
    for (const z of r.zones || []) {
      const liste = z && Array.isArray(z.transitions) ? z.transitions : [];
      if (liste.length) corps.push(titreZone(z.zone, 7));
      liste.forEach((tr, i) => corps.push(h('tr', {},
        h('th', { scope: 'row' }, tr.type === 'demarrage' ? 'Mise en température' : tr.sens === 'montee' ? 'Montée' : 'Descente'),
        h('td', {}, bouton(dateCourte(tr.de), 'rodage-montee', { 'data-id': rec.id, 'data-zone': z.zone, 'data-i': i, id: `ro-${rec.id}-z${z.zone}-mo${i}`, title: 'Voir sur la courbe' }, 'lien')),
        h('td', {}, `${virgule(tr.depuis)} → ${virgule(tr.vers)} °C`,
          tr.type === 'demarrage' ? null : h('span', { class: 'sous' }, tr.type === 'rampe' ? `rampe de ${tr.rampeMin} min` : 'd\'un coup')),
        h('td', {}, tr.atteinte ? `${duree(tr.arriveeMin * 60000)}${tr.retardMin ? ` (+${duree(tr.retardMin * 60000)})` : ''}` : 'jamais'),
        h('td', {}, tr.vitesse === null ? '—' : `${signeDe(tr.vitesse)} °C/min`),
        h('td', {}, tr.suiviMoyen === null ? '—' : virgule(tr.suiviMoyen, 2), tr.suiviMoyen === null ? null : h('span', { class: 'sous' }, `${virgule(tr.suiviMax, 2)} au plus`)),
        h('td', {}, tr.depassement === null ? '—' : `${virgule(tr.depassement, 2)} °C`))));
    }
    if (!corps.length) return null;
    return h('div', { class: 'bloc-montees' }, h('h5', {}, 'Montées et descentes'),
      h('p', { class: 'discret' }, `Arrivée : à ±${virgule((r.seuils || {}).tolerance)} °C de la nouvelle consigne, ou passée de l'autre côté (entre parenthèses : après la fin de la rampe). Dépassement : au-delà de la consigne, dans le sens du mouvement, dans l'heure qui suit l'arrivée.`),
      h('div', { class: 'table-defile' }, h('table', { class: 'table-rapport table-montees' },
        h('thead', {}, h('tr', {}, ['Mouvement', 'Début', 'De → à', 'Arrivée', 'Vitesse', 'Écart pendant la rampe (°C)', 'Dépassement'].map(t => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, corps))));
  }
  // La plaque apprise et le régime, zone par zone, face à la médiane du lot.
  function tablePlaque(rec, r) {
    const comp = comparaisonLot(rec, r);
    const garde = comp[0].lignes.map((l, k) => k).filter(k => comp.some(c => c.lignes[k].valeur !== null));
    if (!garde.length && comp.every(c => c.appris === null)) return null;
    const cellule = l => (l.valeur === null ? '—' : [`${virgule(l.valeur, l.dec)} ${l.unite}`,
      l.lot.length ? h('span', { class: 'discret' }, ` · lot ${virgule(mediane(l.lot), l.dec)} (${l.lot.length})`) : null,
      l.ecart ? h('strong', { class: 'hors-lot' }, ` · nettement ${l.ecart.sens === 'bas' ? 'plus bas' : 'plus haut'} que le lot : ${l.conseil[l.ecart.sens]}`) : null]);
    return h('div', { class: 'bloc-plaque' }, h('h5', {}, 'Plaque apprise, comparée au lot'),
      h('p', { class: 'discret' }, `Lot : médiane des autres socles du lot (combien entre parenthèses) ; signalé hors de ${Math.round(LOT_BAS * 100)} à ${Math.round(LOT_HAUT * 100)} % de la médiane, ${LOT_MIN} socles au moins.`),
      h('table', { class: 'table-rapport' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Mesure')), h('th', { scope: 'col' }, 'Zone 1'), h('th', { scope: 'col' }, 'Zone 2'))),
        h('tbody', {},
          h('tr', {}, h('th', { scope: 'row' }, 'Plaque'), ...comp.map(c => h('td', {}, c.appris === true ? 'apprise' : c.appris === false ? 'pas encore apprise (valeurs du prototype)' : '—'))),
          garde.map(k => h('tr', {}, h('th', { scope: 'row' }, comp[0].lignes[k].nom), ...comp.map(c => h('td', {}, cellule(c.lignes[k]))))))));
  }
  // Le rapport complet, pour le dossier qualité : rapport du serveur, essais, incidents, comparaison au lot.
  function telechargerRapportRodage(rec) {
    const c = rodagesServeur.get(rec.id);
    const rapport = (c && c.rapport) || (rec.rodage && rec.rodage.rapport) || null;
    if (!rapport) return;
    const ro = rec.rodage;
    const d = { format: 'rapport-de-rodage', version: 1, genere: new Date().toISOString(), socle: rec.id, lot: (reg.lots.find(l => l.id === rec.lot) || { nom: null }).nom,
      firmware: rec.firmware || null, rodage: { debut: ro.debut, fin: ro.fin, seuils: ro.seuils || null, verdict: ro.verdict || null, incidents: ro.incidents },
      essais: rec.chauffe || [], rapport, pointsAVerifier: pointsRodage(rec, rapport), comparaisonLot: comparaisonLot(rec, rapport) };
    telecharger(`rodage-${rec.id}.json`, 'application/json', JSON.stringify(d, null, 1) + '\n');
  }
  // Les mesures du rodage, minute par minute, au format CSV du serveur (tableur français).
  async function telechargerMesuresRodage(rec) {
    const base = serveurRegistre(), jeton = authServeur();
    if (!base || !jeton) throw new Error('Connecte ce poste au serveur (réglages) : les mesures du rodage y sont gardées.');
    const [debut, fin] = bornesRodage(rec);
    let rep;
    try {
      rep = await fetch(`${base.replace(/\/+$/, '')}/api/atelier/socles/${rec.id}/historique?depuis=${debut}&jusqua=${fin}&pas=60&format=csv`, { headers: { Authorization: `Bearer ${jeton}` } });
    } catch (e) { throw new Error(`Serveur injoignable (${base}).`, { cause: e }); }
    if (!rep.ok) throw new Error(`Mesures du rodage non reçues (erreur ${rep.status}).`);
    telecharger(`rodage-${rec.id}.csv`, 'text/csv;charset=utf-8', await rep.text());
  }

  // Le rapport chiffré : par zone, montée, tenue de la consigne, dépassements,
  // températures, chauffe ; et ce qui a manqué (mesures, redémarrages, coupures).
  function tableRapport(r) {
    const z = r.zones || [], se = r.seuils || {};
    const ligne = (titre, f) => h('tr', {}, h('th', { scope: 'row' }, titre), ...[0, 1].map(i => h('td', {}, z[i] && z[i].points ? f(z[i]) : '—')));
    const alertes = x => { const a = x.alertesMin || {}; const t = [a.defaut ? `${a.defaut} min en défaut` : '', a.tropChaud ? `${a.tropChaud} min trop chaud` : '', a.derive ? `${a.derive} min en dérive` : ''].filter(Boolean); return t.length ? t.join(', ') : 'aucune'; };
    return h('div', { class: 'rapport-chiffre' },
      h('p', { class: 'discret' }, `Mesures sur ${virgule(r.couverture)} % du rodage${r.sansDonneesMin ? ` (${r.sansDonneesMin} min sans données)` : ''} · ${r.redemarrages} redémarrage(s) · ${r.horsLigne} absence(s) du réseau · ${r.coupures} coupure(s) de courant`
        + `${r.rssi ? ` · signal ${r.rssi.min} dBm au pire (${r.rssi.moyenne} en moyenne)` : ''}${r.memoireMin ? ` · mémoire libre ${Math.round(r.memoireMin / 1024)} Ko au plus bas` : ''}.`),
      h('table', { class: 'table-rapport' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Mesure')), h('th', { scope: 'col' }, 'Zone 1'), h('th', { scope: 'col' }, 'Zone 2'))),
        h('tbody', {},
          ligne('Consigne atteinte en', x => (x.miseEnTemperatureMin === null ? 'jamais' : `${x.miseEnTemperatureMin} min`)),
          ligne(`À ±${virgule(se.tolerance)} °C de la consigne`, x => (x.dansTolerance === null ? '—' : `${virgule(x.dansTolerance)} % du temps`)),
          ligne('Au-dessus de la consigne (max)', x => `+${virgule(x.depassementMax, 2)} °C`),
          // Mis à part de la tenue (règles du banc de précision) : plus chaude
          // sans chauffer, ou en dessous tapis à fond.
          ligne('Au-dessus sans chauffer', x => (x.sansChauffeMin ? `${x.sansChauffeMin} min, +${virgule(x.sansChauffeMax, 2)} °C au plus` : 'jamais')),
          ligne('En dessous, tapis à fond', x => (x.aFondMin ? `${x.aFondMin} min, −${virgule(x.aFondManqueMax, 2)} °C au plus` : 'jamais')),
          ligne('Sous la consigne (max)', x => `−${virgule(x.sousConsigneMax, 2)} °C`),
          ligne('Écart moyen', x => `${virgule(x.ecartMoyen, 2)} °C`),
          ligne('Températures (min · moy · max)', x => `${virgule(x.min)} · ${virgule(x.moyenne)} · ${virgule(x.max)} °C`),
          ligne('Tapis alimenté (moyenne)', x => `${virgule(x.chauffeMoyenne)} % du temps`),
          ligne('Alertes', alertes))),
      h('p', { class: 'discret' }, `Seuils : consigne tenue à ±${virgule(se.tolerance)} °C au moins ${se.dansTolerance} % du temps, dépassement ${virgule(se.depassement)} °C au plus, consigne atteinte en ${se.miseEnTemperatureMin} min, mesures sur ${se.couverture} % du rodage (réglages de l'atelier).`),
      r.problemes && r.problemes.length ? h('ul', { class: 'incidents' }, r.problemes.map(p => h('li', { 'data-grave': 'true' }, p))) : null);
  }
  function corpsRodage(rec) {
    const ro = rec.rodage;
    if (!ro) return null;
    const v = vivant(rec.id);
    const corps = [];
    if (!ro.verdict) {
      corps.push(barre(() => {
        const total = Math.max(1, ro.fin - ro.debut), ecoule = Math.min(total, Date.now() - ro.debut);
        return { libelle: Date.now() >= ro.fin ? 'Rodage : durée atteinte' : 'Rodage en cours', part: ecoule / total, valeur: pourcent(ecoule / total),
          detail: `Depuis le ${dateCourte(ro.debut)} — fin prévue le ${dateCourte(ro.fin)}${Date.now() < ro.fin ? ` (encore ${duree(ro.fin - Date.now())})` : ''}.` };
      }));
      if (rec.liaison !== 'aucune') {
        corps.push(mesuresZones(v, h('div', {}, h('b', {}, v.enLigne ? 'en ligne' : 'hors ligne'), h('span', {}, v.sante ? `en marche depuis ${duree(v.sante.uptime * 1000)}` : 'présence'))));
        corps.push(h('p', { class: 'aide' }, surveilleParServeur(rec)
          ? 'Le serveur surveille ce rodage, page fermée ou non : redémarrages, défauts et coupures sont notés, et l\'équipe est prévenue à la fin (e-mail, notification).'
          : 'Cette page note les redémarrages, défauts et coupures tant qu\'elle reste ouverte ; à la fin, le socle doit être en marche depuis le début du rodage.'));
        corps.push(h('div', { class: 'boutons' },
          Date.now() >= ro.fin ? bouton('Conclure maintenant', 'conclure', { 'data-id': rec.id }, 'btn') : null,
          bouton('Passer le rodage', 'passer-rodage', { 'data-id': rec.id }, 'btn btn-secondaire'),
          retourPossible(rec) ? bouton('Refaire les essais de chauffe', 'refaire-essais', { 'data-id': rec.id }, 'btn btn-fantome') : null));
      } else {
        corps.push(h('div', { class: 'boutons' },
          bouton('Rodage sans incident', 'manuel-rodage-ok', { 'data-id': rec.id, disabled: Date.now() < ro.fin }, 'btn'),
          bouton('Incident constaté', 'manuel-rodage-ko', { 'data-id': rec.id }, 'btn btn-danger'),
          bouton('Passer le rodage', 'passer-rodage', { 'data-id': rec.id }, 'btn btn-secondaire')));
      }
    } else if (rec.etape === 4) {
      corps.push(h('p', { class: ro.verdict.ok ? 'aide' : 'erreur-code' }, ro.verdict.texte));
      if (!ro.verdict.ok && rec.etat === 'actif') corps.push(h('div', { class: 'boutons' },
        bouton('Recommencer le rodage', 'recommencer', { 'data-id': rec.id }, 'btn'),
        bouton('Accepter malgré tout', 'forcer', { 'data-id': rec.id }, 'btn btn-secondaire'),
        retourPossible(rec) ? bouton('Refaire les essais de chauffe', 'refaire-essais', { 'data-id': rec.id }, 'btn btn-fantome') : null));
    }
    if (ro.incidents.length) corps.push(h('ul', { class: 'incidents' }, ro.incidents.map(i => h('li', { 'data-grave': i.grave ? 'true' : 'false' }, `${dateCourte(i.t)} — ${i.texte}`))));
    return corps;
  }

  function corpsPas4(rec) {
    const corps = rec.etape === 4 || (rec.rodage && rec.rodage.incidents.length && rec.etat !== 'expedie') ? corpsRodage(rec) || [] : [];
    const rapport = rec.rodage && rec.etape >= 4 ? blocRodageServeur(rec) : null;
    if (rapport) corps.push(rec.etape === 4 ? rapport : h('details', {}, h('summary', {}, 'Rapport de rodage'), rapport));
    return corps.length ? corps : null;
  }
  // Ce que le coffre du serveur garde de ce socle, et de quoi le reprendre.
  function ligneCoffre(rec) {
    if (!partage.actif) return null;
    const c = auCoffre(rec.id), local = secretsDe(rec);
    if (!c && !local) return null;
    const quoi = c ? [c.code ? 'code d\'appairage' : '', c.web ? 'page locale' : '', c.ap ? 'Wi-Fi d\'installation' : ''].filter(Boolean).join(', ') : '';
    const texte = c ? `Coffre du serveur : ${quoi || 'rien'}${c.garder ? ' — prototype : gardés après l\'expédition' : ' — effacés à l\'expédition'}.`
      : rec.etat === 'expedie' ? 'Coffre du serveur : effacé à l\'expédition.' : 'Coffre du serveur : envoi en attente.';
    const manque = c && ((c.code && !rec.code) || (c.web && !rec.web) || (c.ap && !rec.ap));
    return h('div', { class: 'ligne-coffre' }, h('p', { class: 'discret' }, texte),
      manque && rec.etat !== 'expedie' ? bouton('Reprendre du coffre', 'coffre-reprendre', { 'data-id': rec.id }, 'btn btn-fantome btn-petit') : null,
      c ? bouton(c.garder ? 'Effacer à l\'expédition' : 'Garder après l\'expédition (prototype)', 'coffre-garder', { 'data-id': rec.id, 'data-garder': c.garder ? '0' : '1' }, 'btn btn-fantome btn-petit') : null);
  }
  // Le dossier de fabrication : la fiche (sans secret), et tout ce que le
  // serveur en a gardé, sans plafond (journal, incidents, étapes).
  async function exporterDossier(rec) {
    let dossier = null;
    if (partage.actif) {
      const r = await appelServeur(serveurRegistre(), `/api/atelier/socles/${rec.id}/dossier`, { jeton: authServeur() });
      if (r.ok) dossier = r.d.dossier;
    }
    const d = { format: 'dossier-de-fabrication', version: 1, genere: new Date().toISOString(), socle: rec.id,
      lot: (reg.lots.find(l => l.id === rec.lot) || { nom: null }).nom, complet: !!dossier, fiche: publique(rec),
      dossier: dossier || (rec.journal || []).map(j => ({ t: j.t, genre: 'journal', texte: j.texte })) };
    telecharger(`dossier-${rec.id}.json`, 'application/json', JSON.stringify(d, null, 1) + '\n');
    if (!dossier) message('Dossier de ce poste seul (200 dernières lignes) : le serveur n\'est pas joignable.', true);
  }
  function exporterJson() {
    const d = new Date();
    const contenu = { format: 'registre-atelier', version: 1, genere: d.toISOString(), lots: reg.lots,
      socles: Object.values(reg.socles).sort((a, b) => a.cree - b.cree).map(publique) };
    telecharger(`registre-atelier-${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}.json`, 'application/json', JSON.stringify(contenu, null, 1) + '\n');
  }

  function corpsEtiquette(rec) {               // un socle prêt
    const pret = rec.expedition && rec.expedition.verifie && !(rec.echec && rec.echec.etape === 5) && !(procedure && procedure.id === rec.id);
    const corps = [...corpsConsole(rec, 5)];
    // Resté sur le banc, en 3.5.1 : tout se fait par le réseau, l'USB reste possible.
    const enCours = procedure && procedure.id === rec.id && procedure.etape === 5;
    // Le contrôle de sortie a retenu l'étiquette : ce qu'il a trouvé, et de quoi le corriger.
    const retenu = !pret && !enCours && rec.sortie && rec.sortie.ok === false ? rec.sortie : null;
    const blocSortie = retenu ? h('div', { class: 'sortie-retenue' },
      h('p', { class: 'aide' }, h('b', {}, 'Contrôle de sortie'), ` du ${dateCourte(retenu.t)} : ce socle ne part pas comme cela.`),
      h('ul', { class: 'incidents' }, retenu.ecarts.map(x => h('li', { 'data-grave': 'true' }, x.texte + (x.corrige ? '' : ' — à régler à la main')))),
      h('div', { class: 'boutons' },
        retenu.ecarts.some(x => x.corrige) && expedierParReseau(rec) ? bouton('Remettre d\'usine et préparer', 'sortie-corriger', { 'data-id': rec.id }, 'btn') : null,
        retenu.ecarts.some(x => /en défaut/.test(x.texte)) && vivant(rec.id).enLigne ? bouton('Cause réparée : lever les défauts', 'lever-defauts', { 'data-id': rec.id }, 'btn btn-secondaire') : null)) : null;
    if (!pret && !enCours && expedierParReseau(rec)) {
      corps.splice(0, corps.length,
        h('p', { class: 'aide' }, 'Le socle est en ligne sur le banc : il oublie le Wi-Fi du banc et vide son historique par le réseau, puis affiche « Pret a expedier » et sa référence (LED en triple éclair) jusqu\'à son débranchement. L\'étiquette s\'imprime aussitôt : colle-la sur celui qui l\'affiche.'),
        h('div', { class: 'boutons' }, bouton('Préparer et imprimer, sans USB', 'preparer-reseau', { 'data-id': rec.id }, 'btn'),
          bouton('Par la console (USB)', 'preparer', { 'data-id': rec.id }, 'btn btn-secondaire')));
    }
    // Un socle repris en ligne : s'il était en service (déjà expédié, ou
    // rattaché au compte de l'opérateur), le contrôle fini il repart tel quel,
    // et le préparer comme un socle neuf (Wi-Fi oublié, étiquette) passe au
    // second plan, replié. Jamais vu de l'atelier : les deux se valent.
    const repris = !pret && !enCours && rec.reprise ? rec.reprise : null;
    const garde = !!repris && (repris.de === 'expedie' || !!repris.aMoi);
    const retour = !pret && !enCours && retourPossible(rec)
      ? h('div', { class: 'boutons' }, bouton('Refaire les essais de chauffe', 'refaire-essais', { 'data-id': rec.id }, 'btn btn-fantome btn-petit')) : null;
    if (repris && (garde || repris.de === 'inconnu')) {
      const sortie = [
        h('p', { class: 'aide' }, (repris.de === 'expedie' ? 'Ce socle était déjà expédié : le contrôle fini, il repart tel quel.'
          : repris.aMoi ? 'Ce socle est rattaché à ton compte : le contrôle fini, il repart tel quel.'
            : 'Ce socle n\'était pas passé par cet atelier. S\'il est déjà en service, il peut repartir tel quel ; sinon, prépare-le comme un socle neuf.')
          + ' Rien ne lui est envoyé : il garde son Wi-Fi, ses réglages et son historique.'),
        h('div', { class: 'boutons' }, bouton('Contrôle terminé : il repart tel quel', 'fin-controle', { 'data-id': rec.id }, garde ? 'btn' : 'btn btn-secondaire'))];
      if (garde) return [...sortie, h('details', {}, h('summary', {}, 'Le préparer comme un socle neuf (il oubliera son Wi-Fi)'), h('div', { class: 'pas-corps' }, corps)), retour];
      corps.push(...sortie);
    }
    if (retour) corps.push(retour);
    if (pret && rec.code) {
      const comment = rec.expedition.parReseau
        ? `Préparé par le réseau : Wi-Fi du banc oublié${rec.expedition.brokerOublie ? ', broker de l\'atelier oublié' : ''}. ${rec.expedition.ecran ? 'Son écran affiche « Pret a expedier » et sa référence' : 'Sa LED fait un triple éclair'} jusqu'au débranchement.`
        : `Identité vérifiée sur la console${rec.expedition.wifiOublie ? ', Wi-Fi du banc oublié' : ' (Wi-Fi du banc gardé : firmware trop ancien)'}.`;
      corps.splice(0, corps.length,
        h('div', { class: 'etiquette-apercu' }, h('div', { class: 'apercus' }, etiquetteSvg(rec), plaqueActive() ? plaqueSvg(rec) : null),
          h('div', {}, h('p', { class: 'aide' }, `${comment} L'étiquette porte le lien d'installation (le téléphone l'ouvre sans application), la référence et le code, le Wi-Fi d'installation${rec.ap ? ' en QR' : ' (mot de passe sur l\'écran du socle)'} et le mot de passe de la page locale. ${texteExemplaires()}`),
            rec.sortie && rec.sortie.ok === null ? h('p', { class: 'erreur-code' }, 'Contrôle de sortie non fait (socle injoignable par le banc) : vérifie sur sa page locale qu\'il n\'a aucun défaut et ses consignes d\'usine.') : null,
            h('div', { class: 'boutons' }, bouton(rec.etiquetteImprimee ? 'Réimprimer l\'étiquette' : 'Imprimer l\'étiquette', 'imprimer', { 'data-id': rec.id }, rec.etiquetteImprimee ? 'btn btn-secondaire' : 'btn'),
              bouton('SVG', 'svg', { 'data-id': rec.id }, 'btn btn-secondaire btn-petit')),
            h('div', { class: 'boutons' }, bouton('Étiquette collée : marquer comme expédié', 'expedier', { 'data-id': rec.id }, 'btn')),
            h('p', { class: 'discret' }, 'À l\'expédition, le code d\'appairage et le mot de passe sont effacés de cet ordinateur.'))));
    }
    if (blocSortie) corps.unshift(blocSortie);
    // Tant que le socle est en ligne sur le banc (préparé ou non : il reste
    // joignable jusqu'à son débranchement), il peut partir en suivi rapproché.
    const suivi = enCours ? null : blocSuivi(rec);
    if (suivi) corps.push(suivi);
    return corps;
  }

  // Ce qui désigne un élément d'un redessin à l'autre : action, socle, zone,
  // identifiant, et le texte d'un volet (journal, auto-test).
  const cleElement = el => [el.tagName, el.dataset.action, el.dataset.id, el.dataset.zone, el.id, el.tagName === 'SUMMARY' ? el.textContent : ''].join('|');
  function dessinerFiche() {
    const f = $('#fiche');
    // La fiche se redessine à chaque mesure : rien ne doit bouger sous les
    // yeux de l'opérateur. Le focus (même action, même socle, même zone), les
    // volets ouverts et le défilement de la page survivent au redessin.
    const actif = document.activeElement && document.activeElement !== f && f.contains(document.activeElement) ? document.activeElement : null;
    const cleFocus = actif ? cleElement(actif) : '';
    const ouverts = new Set([...f.querySelectorAll('details[open] > summary')].map(x => x.textContent));
    // Ce que l'opérateur est en train de taper (code d'appairage, raison de la
    // mise de côté) survit lui aussi, avec la place du curseur.
    const saisies = new Map([...f.querySelectorAll('input[id]')].map(x => {
      const i = /** @type {HTMLInputElement} */ (x);
      return [i.id, { valeur: i.value, debut: i === actif ? i.selectionStart : null, fin: i === actif ? i.selectionEnd : null }];
    }));
    const defilement = window.scrollY;
    barres = barres.filter(b => !f.contains(b.el));
    if (nouveau) {
      f.replaceChildren(h('h2', { id: 'fiche-titre' }, 'Nouveau socle'), pasCarte(1, 'Console', procedure && procedure.coches.some(c => c.etat === 'echec') ? 'echec' : 'encours', '', corpsConsole(null, 1)));
    } else if (!selection || !socle(selection)) {
      f.replaceChildren(...introNoeuds.map(n => n.cloneNode(true)));
    } else {
      const rec = socle(selection);
      const lot = (reg.lots.find(l => l.id === rec.lot) || { nom: '' }).nom;
      const badge = { actif: ['', 'en cours'], pret: [' ok', 'prêt'], expedie: [' ok', 'expédié'], cote: [' danger', 'de côté'] }[rec.etat] || ['', rec.etat];
      const usine = rec.usine ? rec.usine.lignes.map(l => h('li', { 'data-ok': String(l.ok !== false) }, `${l.ok === false ? 'ÉCHEC' : l.ok ? 'OK   ' : '--   '} ${l.organe} — ${l.detail}`)) : [];
      const resume1 = rec.etape > 1 || rec.etat !== 'actif'
        ? `Firmware ${rec.firmware || '?'} · auto-test ${rec.usine && rec.usine.ok ? 'OK' : '—'} · ${rec.liaison === 'serveur' ? 'serveur Terrariums' : rec.liaison === 'broker' ? 'broker de l\'atelier' : 'sans liaison'}${rec.wifiBanc ? ' · banc ' + rec.wifiBanc : ''}${rec.reprise ? ' · repris en ligne, sans USB' : ''}`
        : '';
      // Repris en ligne : d'où il vient ; déjà expédié, la reprise s'annule tant qu'il n'est pas prêt.
      const repris = rec.reprise && rec.etat !== 'expedie'
        ? h('div', { class: 'reprise-note' },
          h('p', { class: 'discret' }, `Repris en ligne le ${dateCourte(rec.reprise.t)}, sans USB — ${PROVENANCES[rec.reprise.de] || 'socle déjà réglé'}${rec.reprise.aMoi ? ', rattaché à ton compte' : ''}.`),
          rec.reprise.de === 'expedie' && rec.etat === 'actif' && !vivant(rec.id).tache ? bouton('Annuler la reprise', 'annuler-reprise', { 'data-id': rec.id }, 'btn btn-fantome btn-petit') : null)
        : null;
      // En ligne sur le 12 V sans être suivi : on peut le reprendre d'ici.
      const aReprendre = enLigneHorsBanc(rec.id) && reg.reglages.liaison !== 'aucune'
        ? h('div', { class: 'reprise-proposee' },
          h('p', {}, rec.etat === 'actif' && rec.etape <= 1
            ? 'Ce socle est en ligne : il a gardé son Wi-Fi et sa liaison d\'un passage précédent. Les essais peuvent reprendre sans repasser par la console (l\'auto-test usine ne sera pas refait).'
            : 'Ce socle est en ligne sur le 12 V : ses essais de chauffe et son rodage peuvent se refaire sans le débrancher.'),
          bouton('Tester sans USB', 'tester-en-ligne', { 'data-id': rec.id }, 'btn'))
        : null;
      const pas = [
        pasCarte(1, 'Console', etatPas(rec, 1), resume1, rec.etape === 1 && rec.etat === 'actif' ? corpsConsole(rec, 1) : (usine.length ? [h('details', {}, h('summary', {}, 'Auto-test usine'), h('ul', { class: 'verdicts' }, usine))] : null)),
        pasCarte(2, 'Sondes', etatPas(rec, 2), [resumeControles(rec), ...(rec.sondes || []).map(x => `zone ${x.zone} : ${x.rom}`)].filter(Boolean).join(' · '), rec.etape === 2 && rec.etat === 'actif' ? corpsSondes(rec) : null),
        pasCarte(3, 'Chauffe', etatPas(rec, 3), rec.etape > 3 ? (rec.chauffe || []).map(c => `zone ${c.zone} ${c.ok ? 'OK' : 'ÉCHEC'}${c.pente ? ` (${c.pente.toFixed(2)} °C/min)` : ''}${c.ecart ? ' — hors du lot' : ''}`).join(' · ') : '', rec.etape === 3 && rec.etat === 'actif' ? corpsChauffe(rec) : null),
        pasCarte(4, 'Rodage', etatPas(rec, 4), rec.rodage && rec.rodage.verdict && rec.etape > 4 ? rec.rodage.verdict.texte : '', corpsPas4(rec)),
        pasCarte(5, 'Étiquette et expédition', etatPas(rec, 5), rec.etat === 'expedie' ? texteSortie(rec) : '', rec.etat === 'pret' ? corpsEtiquette(rec) : null)
      ];
      const echec = rec.echec && rec.etat !== 'expedie' ? h('p', { class: 'erreur-code', role: 'alert' }, rec.echec.texte) : null;
      const cote = rec.etat === 'cote'
        ? h('div', { class: 'boutons' }, bouton('Reprendre', 'reprendre', { 'data-id': rec.id }, 'btn btn-secondaire btn-petit'))
        : rec.etat !== 'expedie'
          ? h('form', { class: 'mise-de-cote mt', 'data-form': 'cote', 'data-id': rec.id },
            h('div', {}, h('label', { for: 'raison-' + rec.id }, 'Mettre de côté'), h('input', { id: 'raison-' + rec.id, name: 'raison', placeholder: 'Raison (sonde HS, soudure…)', autocomplete: 'off' })),
            h('button', { type: 'submit', class: 'btn btn-danger btn-petit' }, 'Mettre de côté'))
          : null;
      f.replaceChildren(...[
        h('div', { class: 'fiche-tete' }, h('h2', { id: 'fiche-titre' }, rec.id), h('span', { class: 'badge' + badge[0] }, badge[1])),
        h('p', { class: 'discret' }, `${lot} · enregistré le ${dateCourte(rec.cree)}`),
        ligneCoffre(rec),
        boutonsArret(rec),
        repris, aReprendre, echec, ...pas, cote,
        h('details', { class: 'mt' }, h('summary', {}, 'Journal du socle'), h('ul', { class: 'incidents' }, (rec.journal || []).slice().reverse().map(j => h('li', {}, `${dateCourte(j.t)} — ${j.texte}`)))),
        h('div', { class: 'boutons' }, bouton('Dossier de fabrication (JSON)', 'dossier', { 'data-id': rec.id }, 'btn btn-fantome btn-petit'),
          // La fiche du socle côté serveur (administrateurs et support) : chronologie, courbes, tout exporter.
          serveurRegistre() ? h('a', { class: 'btn btn-fantome btn-petit', href: `${serveurRegistre()}/console/#socle=${rec.id}`, target: '_blank', rel: 'noopener',
            title: 'Console d\'administration (administrateurs et support)' }, 'Ouvrir dans la console') : null)
      ].filter(Boolean));
    }
    if (ouverts.size) f.querySelectorAll('details > summary').forEach(x => { if (ouverts.has(x.textContent)) /** @type {HTMLDetailsElement} */ (x.parentElement).open = true; });
    if (saisies.size) f.querySelectorAll('input[id]').forEach(x => { const g = saisies.get(x.id); if (g && g.valeur) /** @type {HTMLInputElement} */ (x).value = g.valeur; });
    if (cleFocus) {
      const cible = /** @type {HTMLElement|undefined} */ ([...f.querySelectorAll('button, input, a, summary, [tabindex="0"]')].find(el => cleElement(/** @type {HTMLElement} */ (el)) === cleFocus));
      if (cible) {
        cible.focus({ preventScroll: true });
        const g = saisies.get(cible.id);
        if (g && g.debut !== null) { try { /** @type {HTMLInputElement} */ (cible).setSelectionRange(g.debut, g.fin); } catch (e) { /* champ sans sélection */ } }
      }
    }
    if (window.scrollY !== defilement) window.scrollTo(0, defilement);
  }

  // Un socle en ligne que l'atelier ne suit pas : ce qu'il publie, d'où il
  // vient, et de quoi le reprendre.
  function carteDetecte(x) {
    const rec = socle(x.id);
    const etat = (rec && rec.etat) || (x.registre && x.registre.etat) || '';
    const etape = (rec && rec.etape) || (x.registre && x.registre.etape) || 0;
    const origine = !etat ? 'jamais passé par cet atelier'
      : etat === 'expedie' ? (rec ? texteSortie(rec).toLowerCase() : 'déjà expédié')
        : etat === 'cote' ? `de côté${rec && rec.cote ? ' : ' + rec.cote.raison : ''}`
          : etape <= 1 ? 'resté à l\'étape 1 (console)' : 'en cours de montage';
    const zones = { zones: x.zones || [] };
    const ignore = reg.ignores.includes(x.id);
    return h('div', { class: 'banc-carte', 'data-detecte': x.id },
      h('div', { class: 'carte-tete' }, h('span', { class: 'id' }, x.id), h('span', { class: 'etat ok' }, 'en ligne')),
      (x.zones || []).length ? h('div', { class: 'temps' }, [0, 1].map(i => h('span', { title: defautDe(x.zones[i]) || null }, texteTemp(zones, i + 1)))) : null,
      h('span', { class: 'discret' }, [origine, x.aMoi ? 'rattaché à ton compte' : '', x.version ? `firmware ${x.version}` : '',
        typeof x.uptime === 'number' ? `en marche depuis ${duree(x.uptime * 1000)}` : ''].filter(Boolean).join(' · ')),
      h('div', { class: 'boutons' },
        bouton(etat === 'expedie' ? 'Contrôler sans USB' : 'Tester sans USB', 'tester-en-ligne', { 'data-id': x.id }, 'btn btn-petit'),
        rec ? bouton('Fiche', 'ouvrir', { 'data-id': x.id }, 'btn btn-secondaire btn-petit') : null,
        etat === 'expedie' && !ignore ? null : bouton(ignore ? 'Ne plus écarter' : 'Écarter', ignore ? 'ne-plus-ignorer' : 'ignorer', { 'data-id': x.id, 'aria-label': `${ignore ? 'Ne plus écarter' : 'Écarter'} ${x.id}` }, 'btn btn-fantome btn-petit')));
  }
  function dessinerBanc() {
    const liste = Object.values(reg.socles).filter(surLeBanc);
    const vus = detectes(), aReprendre = vus.filter(x => !aLEcart(x)), autres = vus.filter(aLEcart);
    const d = detection;
    $('#banc').hidden = !liste.length && !vus.length && !d.ouverte;
    $('#banc-suivis').hidden = !liste.length;
    // Ce qui est en ligne sans être suivi : à reprendre, puis, repliés, ceux
    // qui sont déjà sortis de l'atelier ou écartés sur ce poste.
    $('#detectes').hidden = !vus.length && !d.ouverte;
    $('#detectes-grille').replaceChildren(...aReprendre.map(carteDetecte));
    const vide = $('#detectes-vide');
    vide.hidden = aReprendre.length > 0;
    const texteVide = d.dispo === false ? RAISONS[d.raison]          // indisponible : toujours pour une raison connue
      : 'Aucun socle en ligne à reprendre. Après le branchement du 12 V, un socle met jusqu\'à une minute à paraître.';
    if (vide.textContent !== texteVide) vide.textContent = texteVide;
    const a = /** @type {HTMLDetailsElement} */ ($('#detectes-autres'));
    a.hidden = !autres.length;
    const resume = `${autres.length} autre${autres.length > 1 ? 's' : ''} en ligne : expédié${autres.length > 1 ? 's' : ''} ou écarté${autres.length > 1 ? 's' : ''}`;
    if (a.firstElementChild.textContent !== resume) a.firstElementChild.textContent = resume;
    $('#detectes-autres-grille').replaceChildren(...autres.map(carteDetecte));
    const note = $('#detectes-note');
    const texteNote = d.clients ? `${d.clients} socle${d.clients > 1 ? 's' : ''} en ligne ${d.clients > 1 ? 'sont rattachés' : 'est rattaché'} à un compte client : hors de l'atelier (console d'administration).` : '';
    note.hidden = !texteNote;
    if (note.textContent !== texteNote) note.textContent = texteNote;
    dessinerAvis();
    dessinerFilBanc();
    const arret = $('#banc-arret');
    arret.disabled = !liste.some(r => r.code && vivant(r.id).enLigne);
    $('#banc-grille').replaceChildren(...liste.map(r => {
      const v = vivant(r.id);
      const etat = r.etat === 'pret' ? 'prêt — à débrancher' : ['', '', 'sondes', 'chauffe', 'rodage'][r.etape];
      return h('div', { class: 'banc-carte' },
        h('div', { class: 'carte-tete' }, h('span', { class: 'id' }, r.id), h('span', { class: 'etat' + (v.enLigne ? ' ok' : '') }, v.enLigne ? 'en ligne' : 'absent')),
        h('div', { class: 'temps' }, [0, 1].map(i => h('span', { title: defautDe(v.zones[i]) || null }, texteTemp(v, i + 1)))),
        h('span', { class: 'discret' }, etat + (r.etape === 4 && r.rodage && !r.rodage.verdict ? ` · encore ${duree(r.rodage.fin - Date.now())}` : '')
          + (r.rodage && r.rodage.incidents.length ? ` · ${r.rodage.incidents.length} incident(s)` : '')
          + (coupeEnCours(r) ? ' · chauffe suspendue' : '')),
        h('div', { class: 'boutons' }, bouton('Ouvrir', 'ouvrir', { 'data-id': r.id }, 'btn btn-secondaire btn-petit'), boutonsArret(r, true)));
    }));
  }

  // Ce qui s'est passé sur le banc depuis hier : le journal de tous les socles, mêlé.
  function dessinerFilBanc() {
    const fil = $('#fil-banc');
    const depuis = Date.now() - 86400000;
    const lignes = [];
    for (const r of Object.values(reg.socles)) for (const j of r.journal || []) if (j.t >= depuis) lignes.push({ t: j.t, id: r.id, texte: j.texte });
    lignes.sort((a, b) => b.t - a.t);
    fil.hidden = !lignes.length;
    const cle = lignes.length ? `${lignes.length}:${lignes[0].t}` : '';
    if (fil.dataset.cle === cle) return;
    fil.dataset.cle = cle;
    $('#fil-banc-liste').replaceChildren(...lignes.slice(0, 150).map(l => h('li', {},
      h('time', { datetime: new Date(l.t).toISOString() }, new Date(l.t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })), ' ',
      h('button', { type: 'button', class: 'lien', 'data-action': 'ouvrir', 'data-id': l.id }, l.id), ` — ${l.texte}`)));
  }

  function dessiner() { dessinerListe(); dessinerFiche(); }

  // Barres de progression : leurs valeurs changent chaque seconde, l'arbre ne bouge pas.
  setInterval(majBarres, 1000);
  setInterval(() => { surveillerRodages(); invaliderBanc(); }, delais.rodageVerif);

  // ------------------------------------------------- serveur et compte
  async function appelServeur(base, chemin, { methode = 'GET', corps, jeton } = {}) {
    let rep;
    try {
      rep = await fetch(base.replace(/\/+$/, '') + chemin, {
        method: methode,
        headers: { ...(corps ? { 'Content-Type': 'application/json' } : {}), ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}) },
        body: corps ? JSON.stringify(corps) : undefined
      });
    } catch (e) { throw new Error(`Serveur injoignable (${base}) : adresse, ou cette page absente de ses ORIGINES.`, { cause: e }); }
    const d = await rep.json().catch(() => ({}));
    return { ok: rep.ok, status: rep.status, d: d || {} };
  }
  // Une session refusée (expirée, ou compte qui n'est plus administrateur) est
  // oubliée ; hors ligne, elle est gardée.
  async function verifierSession() {
    const s = sessionValide();
    if (!s) return;
    let r;
    try { r = await appelServeur(s.serveur, '/api/moi', { jeton: s.jeton }); } catch (e) { return; }
    if (session !== s) return;
    if (r.status === 401) oublierSession('Session expirée : reconnecte-toi dans les réglages de l\'atelier.');
    else if (r.ok && !r.d.admin && !r.d.atelier) oublierSession('Ce compte n\'a plus le rôle atelier : reconnecte-toi avec un compte de l\'atelier.');
    else if (r.ok && s.admin !== !!r.d.admin) { s.admin = !!r.d.admin; ecrireJson(localStorage, CLE_SESSION, s); }
  }
  const serveurSaisi = () => { const v = $('#r-serveur').value.trim(); return /^https:\/\//.test(v) ? origineDe(v) : ''; };
  function erreurReglages(texte) {
    const e = $('#reglages-erreur');
    e.textContent = texte;
    e.hidden = !texte;
  }
  function montrerCompte() {
    const s = session && session.serveur === (serveurSaisi() || origineDe(reg.reglages.serveur.url)) ? session : null;
    $('#compte-connecte').hidden = !s;
    $('#compte-connexion').hidden = !!s;
    $('#compte-login').textContent = s ? s.login : '';
  }
  async function demanderCode() {
    const base = serveurSaisi();
    if (!base) return erreurReglages('Adresse du serveur : https://…');
    const email = $('#r-email').value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return erreurReglages('Adresse e-mail invalide.');
    erreurReglages('');
    let r;
    try { r = await appelServeur(base, '/api/compte/code', { methode: 'POST', corps: { email } }); }
    catch (e) { return erreurReglages(e.message); }
    if (!r.ok) return erreurReglages(`Serveur : ${r.d.erreur || 'HTTP ' + r.status}.`);
    memo.email = email;
    ecrireJson(localStorage, CLE_MEMO, memo);
    $('#bloc-code').hidden = false;
    $('#r-code').focus();
    message(`Code envoyé à ${email} : il vaut 10 minutes.`);
  }
  async function connecterCompte() {
    const base = serveurSaisi();
    if (!base) return erreurReglages('Adresse du serveur : https://…');
    const email = $('#r-email').value.trim().toLowerCase();
    const code = $('#r-code').value.replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) return erreurReglages('Le code reçu par e-mail fait six chiffres.');
    erreurReglages('');
    let r;
    try { r = await appelServeur(base, '/api/compte/verifier', { methode: 'POST', corps: { email, code } }); }
    catch (e) { return erreurReglages(e.message); }
    if (!r.ok || !r.d.jeton) return erreurReglages(`Serveur : ${r.d.erreur || 'HTTP ' + r.status}.`);
    if (!r.d.admin && !r.d.atelier) {
      appelServeur(base, '/api/session', { methode: 'DELETE', jeton: r.d.jeton }).catch(sansSuite);
      return erreurReglages('Ce compte n\'a pas le rôle atelier : un administrateur le lui donne dans la console (Comptes → le compte → « Donner le rôle atelier »).');
    }
    session = { serveur: base, login: r.d.login || email, jeton: r.d.jeton, admin: !!r.d.admin };
    ecrireJson(localStorage, CLE_SESSION, session);
    // La liaison suit le compte : le serveur, à cette adresse.
    reg.reglages.liaison = 'serveur';
    reg.reglages.serveur.url = base;
    sauver();
    montrerLiaison('serveur');
    $('#r-code').value = '';
    $('#bloc-code').hidden = true;
    montrerCompte();
    relierBanc();
    message(`Connecté : ${session.login}.`);
    synchroniser().catch(sansSuite);
  }
  function deconnecterCompte() {
    const s = session;
    oublierSession();
    partage.actif = false;
    montrerCompte();
    montrerPartage();
    if (s) appelServeur(s.serveur, '/api/session', { methode: 'DELETE', jeton: s.jeton }).catch(sansSuite);
    message('Compte déconnecté de l\'atelier.');
  }

  // ------------------------------------------------ partage et alertes (réglages)
  function montrerPartage() {
    const actif = partage.actif;
    const e = $('#etat-partage');
    e.hidden = !actif;
    e.textContent = !actif ? '' : partage.panne ? `Registre lu sur le serveur, mais pas écrit (${partage.panne}) : ce poste garde le sien, et suit lui-même les rodages.`
      : `Registre partagé avec les autres postes de l'atelier (à jour à ${dateCourte(partage.vu).slice(-5)}).`;
    $('#wifi-partage').hidden = !actif;
    const alertes = partage.moi && partage.moi.alertes;
    $('#alertes-atelier').hidden = !(actif && alertes);
    if (alertes) $('#r-alertes-email').checked = alertes.email !== false;
  }
  async function reglerAlertesEmail(oui) {
    const s = sessionValide();
    if (!s) return;
    const r = await appelServeur(s.serveur, '/api/atelier/alertes', { methode: 'POST', corps: { email: oui }, jeton: s.jeton }).catch(e => ({ ok: false, d: { erreur: e.message } }));
    if (!r.ok) { message(`Alertes : ${r.d.erreur || 'serveur injoignable'}.`, true); return; }
    if (partage.moi) partage.moi.alertes = r.d.alertes;
    message(oui ? 'Alertes de l\'atelier par e-mail : activées.' : 'Alertes de l\'atelier par e-mail : coupées.');
  }
  // Notifications sur cet ordinateur : l'agent de service de l'application
  // (même origine), abonné auprès du service de push du navigateur ; le
  // serveur y envoie les alertes de l'atelier (fin de rodage, incident).
  const tt = /** @type {any} */ (window).trustedTypes;
  const politique = tt && typeof tt.createPolicy === 'function'
    ? (() => { try { return tt.createPolicy('atelier', { createScriptURL: u => { if (u !== 'sw.js') throw new Error('script refusé'); return u; } }); } catch (e) { return null; } })() : null;
  async function activerNotifications() {
    const s = sessionValide();
    const etat = t => { $('#etat-notifications').textContent = t; };
    if (!s) return etat('Connecte d\'abord ton compte.');
    if (!navigator.serviceWorker || !('PushManager' in window) || typeof window.Notification !== 'function') return etat('Ce navigateur ne reçoit pas de notifications.');
    const permis = await window.Notification.requestPermission();
    if (permis !== 'granted') return etat('Refusées par le navigateur : autorise-les dans les réglages du site (cadenas de la barre d\'adresse).');
    try {
      const k = await appelServeur(s.serveur, '/api/push/cle');
      if (!k.ok || !k.d.cle) return etat('Le serveur n\'envoie pas de notifications.');
      const reg = await navigator.serviceWorker.register(/** @type {any} */ (politique ? politique.createScriptURL('sw.js') : 'sw.js'));
      await navigator.serviceWorker.ready;
      const cle = k.d.cle;
      const brut = atob(cle.replace(/-/g, '+').replace(/_/g, '/').padEnd(cle.length + (4 - cle.length % 4) % 4, '='));
      const abo = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(brut, c => c.charCodeAt(0)) });
      const r = await appelServeur(s.serveur, '/api/push/abonnement', { methode: 'POST', corps: { abonnement: abo.toJSON ? abo.toJSON() : abo }, jeton: s.jeton });
      if (!r.ok) return etat(`Serveur : ${r.d.erreur || 'HTTP ' + r.status}.`);
      memo.notifications = true;
      ecrireJson(localStorage, CLE_MEMO, memo);
      etat('Activées sur cet ordinateur.');
    } catch (e) { etat(`Impossible : ${e.message || e}`); }
  }

  // ------------------------------------------------------------ réglages
  function ouvrirReglages() {
    const r = reg.reglages;
    const v = (id, x) => { $(id).value = x === undefined || x === null ? '' : x; };
    v('#r-url', r.urlApp); v('#r-ssid', r.ssid); v('#r-wifi-mdp', secrets.wifiMdp);
    // Retenir le Wi-Fi : coché d'office, sauf si l'opérateur l'a décoché.
    $('#r-wifi-retenir').checked = memo.retenirWifi !== false && (!!memo.wifiMdp || !secrets.wifiMdp);
    v('#r-serveur', r.serveur.url || serveurDeploye); v('#r-admin', secrets.adminJeton); v('#r-s-hote', r.serveur.hote); v('#r-s-port', r.serveur.port); v('#r-s-ws', r.serveur.ws);
    v('#r-email', (session && session.login) || memo.email); v('#r-code', '');
    $('#bloc-code').hidden = true;
    montrerCompte();
    v('#r-b-ws', r.broker.ws); v('#r-b-hote', r.broker.hote); v('#r-b-port', r.broker.port); v('#r-b-prefixe', r.broker.prefixe);
    v('#r-b-user', r.broker.utilisateur); v('#r-b-mdp', secrets.brokerMdp);
    $('#r-b-oublier').checked = r.broker.oublier !== false;
    v('#r-rodage', r.rodageH);
    $('#r-sans-rodage').checked = !!r.sansRodage;
    const se = r.rodageSeuils;
    v('#r-tolerance', se.tolerance); v('#r-dans-tolerance', se.dansTolerance); v('#r-depassement', se.depassement);
    v('#r-montee', se.miseEnTemperatureMin); v('#r-couverture', se.couverture);
    $('#r-rodage-suivi').checked = r.rodageSuivi !== false;
    $('#r-auto').checked = r.auto !== false;
    const e = r.etiquette;
    v('#r-e-marque', e.marque); v('#r-e-produit', e.produit); v('#r-e-aide', e.aide);
    v('#r-e-largeur', e.largeurMm); v('#r-e-hauteur', e.hauteurMm || ''); v('#r-e-exemplaires', e.exemplaires);
    $('#r-e-a4').checked = !!e.a4; $('#r-e-plaque').checked = !!e.plaque;
    v('#r-e-fabricant', e.fabricant); v('#r-e-modele', e.modele); v('#r-e-adresse', e.adresse); v('#r-e-email', e.email);
    v('#r-pente-min', r.penteMin || '');
    v('#r-operateur', memo.operateur || '');
    $('#reseaux-captes').replaceChildren(...reseauxCaptes.map(x => h('option', { value: x.ssid }, `${x.rssi} dBm`)));
    montrerPartage();
    montrerLiaison(r.liaison);
    $('#reglages-erreur').hidden = true;
    $('#reglages').hidden = false;
    $('[data-action="reglages"]').setAttribute('aria-expanded', 'true');
    $('#r-url').focus();
  }
  function fermerReglages() {
    $('#reglages').hidden = true;
    $('[data-action="reglages"]').setAttribute('aria-expanded', 'false');
  }
  function montrerLiaison(l) {
    document.querySelectorAll('[data-liaison]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.liaison === l)));
    document.querySelectorAll('[data-pour]').forEach(d => { d.hidden = d.dataset.pour !== l; });
  }
  function enregistrerReglages() {
    const val = id => $(id).value.trim();
    const liaison = (document.querySelector('[data-liaison][aria-pressed="true"]') || { dataset: { liaison: 'aucune' } }).dataset.liaison;
    const erreur = t => { const e = $('#reglages-erreur'); e.textContent = t; e.hidden = false; return false; };
    const url = val('#r-url');
    if (url) { try { new URL(url); } catch (e) { return erreur('Adresse de l\'application invalide.'); } }
    const ssid = val('#r-ssid'), wifiMdp = $('#r-wifi-mdp').value;
    if (/\s/.test(ssid) || /\s/.test(wifiMdp)) return erreur('Wi-Fi du banc : ni espace dans le nom ni dans le mot de passe.');
    if (liaison === 'serveur' && !/^https:\/\//.test(val('#r-serveur'))) return erreur('Adresse du serveur : https://…');
    if (liaison === 'broker' && !/^wss?:\/\//.test(val('#r-b-ws'))) return erreur('Broker pour cette page : wss://…');
    const rodageH = Math.min(168, Math.max(1, parseInt(val('#r-rodage'), 10) || 24));
    const email = val('#r-e-email');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return erreur('Adresse électronique du fabricant invalide.');
    const penteMin = Math.min(5, Math.max(0, parseFloat(val('#r-pente-min').replace(',', '.')) || 0));
    const reel = (id, min, max, defaut) => { const n = parseFloat(val(id).replace(',', '.')); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : defaut; };
    const rodageSeuils = { tolerance: reel('#r-tolerance', 0.2, 5, 0.5), dansTolerance: reel('#r-dans-tolerance', 0, 100, 95), depassement: reel('#r-depassement', 0.2, 10, 1),
      miseEnTemperatureMin: reel('#r-montee', 5, 600, 90), couverture: reel('#r-couverture', 0, 100, 95) };
    const entier = (id, min, max, defaut) => { const n = parseInt(val(id), 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : defaut; };
    const etiquette = { marque: val('#r-e-marque'), produit: val('#r-e-produit'), aide: val('#r-e-aide'),
      largeurMm: entier('#r-e-largeur', 30, 110, 62), hauteurMm: entier('#r-e-hauteur', 20, 300, 0), exemplaires: entier('#r-e-exemplaires', 1, 4, 2),
      a4: $('#r-e-a4').checked, plaque: $('#r-e-plaque').checked, fabricant: val('#r-e-fabricant'), modele: val('#r-e-modele'),
      adresse: $('#r-e-adresse').value.trim(), email };
    const wifiAvant = `${reg.reglages.ssid}\n${secrets.wifiMdp || ''}`;
    reg.reglages = {
      urlApp: url || new URL('./', location.href).href, ssid, liaison,
      serveur: { url: val('#r-serveur'), hote: val('#r-s-hote'), port: parseInt(val('#r-s-port'), 10) || 8883, ws: val('#r-s-ws') },
      broker: { ws: val('#r-b-ws'), hote: val('#r-b-hote'), port: parseInt(val('#r-b-port'), 10) || 8883, prefixe: val('#r-b-prefixe') || 'terrarium', utilisateur: val('#r-b-user'), oublier: $('#r-b-oublier').checked },
      rodageH, sansRodage: $('#r-sans-rodage').checked, auto: $('#r-auto').checked, penteMin, etiquette,
      rodageSeuils, rodageSuivi: $('#r-rodage-suivi').checked
    };
    memo.operateur = val('#r-operateur');
    secrets = { wifiMdp, adminJeton: $('#r-admin').value.trim(), brokerMdp: $('#r-b-mdp').value };
    memo.retenirWifi = $('#r-wifi-retenir').checked;
    if (memo.retenirWifi && wifiMdp) memo.wifiMdp = wifiMdp; else delete memo.wifiMdp;
    ecrireJson(localStorage, CLE_MEMO, memo);
    sauver(); sauverSecrets();
    // Le Wi-Fi du banc, saisi ici, vaut pour tout l'atelier.
    if (partage.actif && ssid && `${ssid}\n${wifiMdp}` !== wifiAvant) envoyerWifi().catch(sansSuite);
    relierBanc();
    fermerReglages();
    message('Réglages enregistrés.');
    return true;
  }

  // ----------------------------------------------------------- événements
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-action], [data-liaison], [data-filtre]');
    if (!b || b.disabled) return;
    if (b.dataset.liaison) { montrerLiaison(b.dataset.liaison); return; }
    if (b.dataset.filtre) { filtre = b.dataset.filtre; invalider(); return; }
    const rec = b.dataset.id ? socle(b.dataset.id) : null;
    switch (b.dataset.action) {
      case 'reglages': $('#reglages').hidden ? ouvrirReglages() : fermerReglages(); break;
      case 'fermer-reglages': fermerReglages(); break;
      // Nouveau socle : la console s'ouvre tout de suite (la carte est déjà
      // branchée) ; sans port choisi, la fiche propose de la connecter.
      case 'nouveau':
        selection = null; nouveau = true;
        if (procedure && !procedure.id) procedure = null;
        invalider(); $('#fiche').focus();
        if (!procedure) etapeConsole(null);
        break;
      case 'code': demanderCode(); break;
      case 'connecter': connecterCompte(); break;
      case 'deconnecter': deconnecterCompte(); break;
      case 'nouveau-lot': { const l = nouveauLot(); if (reg.lots.some(x => x.nom === l.nom)) l.nom += ` (${reg.lots.length + 1})`; reg.lots.push(l); reg.lotCourant = l.id; sauver(); invalider(); message(`${l.nom} créé.`); break; }
      case 'ouvrir': choisir(b.dataset.id); $('#fiche').focus(); break;
      case 'console': etapeConsole(rec ? rec.id : null); break;
      // Après un échec de l'installation dans la fiche : la fenêtre d'ESP Web Tools, en secours.
      case 'console-fenetre': installationParFenetre = true; etapeConsole(rec ? rec.id : null); break;
      case 'abandonner-installation': if (installation && installation.abandonner) installation.abandonner(); break;
      case 'lever-defauts': if (rec) leverDefauts(rec); break;
      // Socles en ligne sur le 12 V : chercher, reprendre sans USB, écarter.
      case 'detecter': chercherEnLigne().catch(direErreur); break;
      case 'voir-en-ligne': detection.ouverte = true; dessinerBanc(); $('#banc').focus({ preventScroll: true }); if ($('#banc').scrollIntoView) $('#banc').scrollIntoView({ block: 'nearest' }); break;
      case 'tester-en-ligne': reprendreEnLigne(b.dataset.id); break;
      case 'ignorer': ignorer(b.dataset.id, true); break;
      case 'ne-plus-ignorer': ignorer(b.dataset.id, false); break;
      case 'rodage-seul': if (rec) rodageSeul(rec); break;
      case 'revoir-sondes': if (rec) revenirAuxSondes(rec); break;
      case 'refaire-essais': if (rec) revenirAuxEssais(rec); break;
      case 'fin-controle': if (rec && rec.etat === 'pret' && rec.reprise) finirControle(rec); break;
      case 'annuler-reprise': if (rec && rec.etat === 'actif' && rec.reprise && rec.reprise.de === 'expedie') finirControle(rec, true); break;
      case 'controles-valider': if (rec) validerControles(rec); break;
      case 'tout-couper': if (rec) toutCouper(rec); break;
      case 'tout-couper-banc': toutCouperBanc(); break;
      case 'retablir-chauffe': if (rec) retablirChauffe(rec); break;
      case 'sortie-corriger': if (rec) preparerParReseau(rec, { corriger: true }); break;
      case 'passer-rodage': if (rec && rec.etape === 4 && rec.etat === 'actif') passerRodage(rec, 'passé par l\'opérateur'); break;
      // Console seule, pour taper des commandes (dépannage, SAV) : sans procédure.
      case 'console-libre':
        if (serie && serie.ouvert) fermerConsole();
        else ouvrirConsole().then(() => $('#console-ligne').focus(), err => { if (err && err.name !== 'NotFoundError') message(err.message || String(err), true); });
        break;
      case 'identifier': if (rec) identifier(rec, parseInt(b.dataset.zone, 10)); break;
      case 'relire': if (rec) lireSondes(rec, true); break;
      case 'essais': if (rec) essais(rec); break;
      case 'conclure': if (rec) conclureRodage(rec).catch(direErreur); break;
      case 'recommencer': if (rec) recommencerRodage(rec); break;
      case 'forcer': if (rec) conclureRodage(rec, 'ok'); break;
      case 'manuel-sondes': if (rec) { rec.etape = 3; rec.echec = null; noter(rec, 'Sondes liées sur la page locale (validé par l\'opérateur)'); sauver(); invalider(); } break;
      case 'manuel-chauffe': if (rec) { rec.chauffe = [1, 2].map(z => ({ zone: z, ok: true, texte: 'validé sur la page locale', t: Date.now() })); demarrerRodage(rec); invalider(); } break;
      case 'manuel-rodage-ok': if (rec) conclureRodage(rec, 'ok'); break;
      case 'manuel-rodage-ko': if (rec) conclureRodage(rec, 'ko'); break;
      case 'preparer': if (rec) preparerExpedition(rec); break;
      case 'preparer-reseau': if (rec) preparerParReseau(rec); break;
      case 'suivi-activer': if (rec) reglerSuivi(rec, true); break;
      case 'coffre-reprendre': if (rec) reprendreCodeDuCoffre(rec).catch(direErreur); break;
      case 'coffre-garder': if (rec) garderAuCoffre(rec, b.dataset.garder === '1').catch(direErreur); break;
      case 'dossier': if (rec) exporterDossier(rec).catch(direErreur); break;
      // Le rapport de rodage détaillé : période de la courbe, point, filtre, palier, montée, exports.
      case 'rodage-vue': if (rec && vueRodage(rec.id).donnees) periodeRodage(vueRodage(rec.id), b.dataset.vue); break;
      case 'rodage-point': if (rec) choisirPoint(vueRodage(rec.id), Number(b.dataset.i)); break;
      case 'rodage-filtre': if (rec) { const v = vueRodage(rec.id); v.filtre = b.dataset.niveau; majListe(v); } break;
      case 'rodage-palier': case 'rodage-montee': if (rec) voirLigneRodage(vueRodage(rec.id), b.dataset.action === 'rodage-palier', Number(b.dataset.zone), Number(b.dataset.i)); break;
      case 'rodage-json': if (rec) telechargerRapportRodage(rec); break;
      case 'rodage-csv': if (rec) telechargerMesuresRodage(rec).catch(direErreur); break;
      case 'exporter-json': exporterJson(); break;
      case 'suivi-couper': if (rec) reglerSuivi(rec, false); break;
      case 'reprendre-ici': if (rec) reprendreIci(rec); break;
      case 'wifi-reseau':
        $('#cw-ssid').value = b.dataset.ssid;
        document.querySelectorAll('[data-action="wifi-reseau"]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        $('#cw-mdp').focus();
        break;
      case 'wifi-forcer': finirChoixWifi('forcer'); break;
      case 'wifi-annuler': finirChoixWifi(null); break;
      case 'notifications': activerNotifications(); break;
      case 'imprimer': if (rec) imprimerEtiquette(rec); break;
      case 'svg': if (rec) telechargerEtiquette(rec); break;
      case 'expedier': if (rec) expedier(rec); break;
      case 'reprendre': if (rec) reprendre(rec); break;
      case 'exporter': exporterCsv(); break;
    }
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'lot-courant') { reg.lotCourant = e.target.value; ecrireLocal(); invalider(); }
    // Un contrôle manuel coché : gardé le temps de la fiche, écrit à la validation.
    if (e.target.dataset && e.target.dataset.controle) {
      const faits = vivant(e.target.dataset.id).controles || (vivant(e.target.dataset.id).controles = new Set());
      if (e.target.checked) faits.add(e.target.dataset.controle); else faits.delete(e.target.dataset.controle);
      invalider();
    }
    if (e.target.id === 'r-alertes-email') reglerAlertesEmail(e.target.checked);
  });
  document.addEventListener('input', e => {
    if (e.target.id === 'r-serveur') montrerCompte();
    if (e.target.id === 'recherche-socles') { recherche = String(e.target.value || '').trim().toLowerCase(); dessinerListe(); }
  });
  // Entrée dans le champ du code : se connecter (et non enregistrer tout le formulaire).
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    if (e.target.id === 'r-code') { e.preventDefault(); connecterCompte(); }
    else if (e.target.id === 'r-email') { e.preventDefault(); demanderCode(); }
  });
  document.addEventListener('submit', e => {
    const f = e.target;
    e.preventDefault();
    if (f.id === 'form-reglages') enregistrerReglages();
    else if (f.id === 'form-choix-wifi') validerChoixWifi();
    else if (f.id === 'form-console') {
      const ligne = $('#console-ligne').value.trim();
      if (!ligne) return;
      ecrire(ligne).then(() => { $('#console-ligne').value = ''; }, err => message(err.message, true));
    } else if (f.dataset.form === 'cote') {
      const rec = socle(f.dataset.id);
      if (rec) mettreDeCote(rec, f.elements.raison.value.trim());
    } else if (f.dataset.form === 'code') {
      const rec = socle(f.dataset.id);
      if (rec) validerCode(rec, f.elements.code.value);
    }
  });
  if (navigator.serial && navigator.serial.addEventListener) {
    navigator.serial.addEventListener('disconnect', ev => { if (serie && ev.target === serie.port) fermerConsole(serie); });
    // Une carte branchée sur un port déjà autorisé : l'étape qui l'attend démarre.
    navigator.serial.addEventListener('connect', ev => { auBranchement(ev.target).catch(direErreur); });
  }

  // ------------------------------------------------------------ démarrage
  $('#sans-serie').hidden = serieDisponible();
  etatConsole();
  dessiner();
  dessinerBanc();
  // mqtt.js est chargé avant (defer, dans l'ordre) ; relier le banc s'il est réglé.
  relierBanc();
  verifierSession();
  if (!localStorage.getItem(CLE)) ecrireLocal();
  // Une alerte touchée (notification) ouvre l'atelier sur son socle.
  function ouvrirDepuisAdresse() { const m = /^#(terra[0-9A-Za-z]{6})$/.exec(location.hash); if (m && socle(m[1])) choisir(m[1]); }
  ouvrirDepuisAdresse();
  window.addEventListener('hashchange', ouvrirDepuisAdresse);
  if (navigator.serviceWorker && navigator.serviceWorker.addEventListener) {
    navigator.serviceWorker.addEventListener('message', e => {
      const d = e.data || {};
      if (d.type === 'ouvrirSocle' && d.page === 'atelier' && socle(d.socle)) choisir(d.socle);
    });
  }
  // Le registre partagé : relu tout de suite, puis toutes les quinze secondes ;
  // les socles en ligne hors du banc, au même rythme tant que la page se voit.
  synchroniser().catch(sansSuite).then(() => detecter()).catch(sansSuite);
  setInterval(() => {
    if (!document.hidden || Date.now() - partage.vu > 60000) synchroniser().catch(sansSuite);
    if (!document.hidden) detecter().catch(sansSuite);
  }, delais.synchro);

  // Pour les bancs d'essai (outils/test-atelier.js).
  window.Atelier = {
    registre: () => reg,
    vif: id => vivant(id),
    procedure: () => procedure,
    choisir,
    lienEtiquette: id => lienEtiquette(socle(id)),
    etiquette: id => new window.XMLSerializer().serializeToString(etiquetteSvg(socle(id))),
    _delais: d => Object.assign(delais, d),
    _surveiller: surveillerRodages,
    _connecte: () => !!(client && client.connected),
    _installateur: f => { installateur = f; },
    _installateurFenetre: f => { installateurSecours = f; },
    _installerPage: (port, o) => installateurPage(port, o),
    _silences: o => Object.assign(SILENCES, o),
    _session: () => session,
    _synchro: synchroniser,
    _partage: () => partage,
    _rodagesServeur: () => rodagesServeur,
    _branchement: auBranchement,
    _reseaux: () => reseauxCaptes,
    _choixWifi: reseaux => { reseauxCaptes = reseaux; return demanderWifi({ reseaux, texte: 'Choisis le Wi-Fi du banc.', forcer: true }); },
    _montrerPartage: montrerPartage,
    _detecter: (aLaMain = true) => detecter({ aLaMain }),
    _detection: () => detection,
    _enLigne: liste => { Object.assign(detection, { dispo: true, raison: '', socles: liste, vu: Date.now(), figee: true }); dessinerBanc(); dessiner(); }
  };
})();
