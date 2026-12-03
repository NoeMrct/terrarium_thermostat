#!/usr/bin/env node
/* =============================================================================
   Socle chauffant simulé.
   -----------------------------------------------------------------------------
   Se connecte à un broker MQTT et se comporte comme un vrai socle : mêmes
   sujets, mêmes messages, mêmes règles de validation, même testament. Permet de
   développer et de démontrer l'application sans matériel, et de tester le
   protocole avant de flasher quoi que ce soit.

   Ce n'est PAS le firmware : c'est une imitation de son interface réseau. Le
   comportement thermique est grossier, volontairement — le vrai banc d'essai
   du régulateur est dans sim/, et il compile le code embarqué lui-même.

     node socle-simule.js --broker mqtt://localhost:1883 --id terraTEST01
     … --suivi 5        démarre en suivi rapproché (un relevé toutes les 5 s)
   ============================================================================= */

const mqtt = require('mqtt');

const arg = (nom, defaut) => {
  const i = process.argv.indexOf('--' + nom);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : defaut;
};

const BROKER  = arg('broker', 'mqtt://localhost:1883');
const ID      = arg('id', 'terraSIM001');
const JETON   = arg('jeton', 'SIMULATIONTESTJETON00001');
const PREFIXE = arg('prefixe', 'terrarium');
// Dernière version publiée par le manifeste simulé (mises à jour automatiques).
const PUBLIEE = arg('publiee', '3.6.0');
const base    = `${PREFIXE}/${ID}`;
// Plages, vacances, préchauffage, hiver : le calcul du firmware (F5 à F9).
const P = require('./programme-simule')();

// ----------------------------------------------------------------- l'appareil
const socle = {
  demarre: Date.now(),
  entretienFin: 0,
  globaux: {
    courantAlimA: 3, puissanceTapisW: 20, tensionV: 12,
    maintenanceMin: 10, ecranVeilleMin: 0,
    saisonActive: false, saisonDelta: 5,
    saisonDescenteJ: 21, saisonPlateauJ: 60, saisonRemonteeJ: 21, saisonDebutEpoch: 0,
    rapportActif: false, rapportMinutes: 1200, prixKwh: 0, ledEteinte: false, ecranNuit: 0,
    soleilActif: false, soleilDecalageMin: 0, latitude: 0, longitude: 0, zonePrioritaire: 0,
    // Mises à jour automatiques (F15) : activées par défaut, la nuit de 03:00 à 05:00.
    majAutoCoupee: false, majPlageDebut: 180, majPlageFin: 300,
    // Vacances, préchauffage et hiver du calendrier (F6, F7, F9).
    ...P.DEFAUTS_GLOBAUX
  },
  // Protocole 4 (F1) : ce que la page locale réglait seule.
  sondes: [
    { rom: '28FF0000000000A1', temp: 24.1 },
    { rom: '28FF0000000000B2', temp: 22.0 }
  ],
  liaisons: ['28FF0000000000A1', '28FF0000000000B2'],
  identification: null, identResultat: '',
  essai: { zone: 0, finMs: 0, resultat: '' },
  reseau: {
    ssid: 'Maison', ssid2: '', urlAlertes: '', urlHeartbeat: '',
    heartbeatMinutes: 5, formatAlertes: 0
  },
  journal: [],
  // Historique en anneau, comme le socle réel : un point par minute, gardé en
  // mémoire ici puisqu'il n'y a pas de flash.
  historique: [],
  zones: [
    { nom: 'Zone 1', consigneJour: 32, consigneNuit: 26, bande: 2, tempMax: 40,
      offset: 0, debutJour: 480, debutNuit: 1200, rampe: 45,
      ki: 0.0006, deriveSeuil: 3, deriveMinutes: 15,
      inefficaceMinutes: 20, inefficaceDelta: 0.3, chuteSeuil: 2, chuteSecondes: 300,
      temp: 24, defaut: null, demande: 0, chauffe: false, autotune: false, plaque: true, plaqueGain: 15.6, plaqueRetard: 40 },
    { nom: 'Zone 2', consigneJour: 28, consigneNuit: 24, bande: 2, tempMax: 40,
      offset: 0, debutJour: 480, debutNuit: 1200, rampe: 45,
      ki: 0.0006, deriveSeuil: 3, deriveMinutes: 15,
      inefficaceMinutes: 20, inefficaceDelta: 0.3, chuteSeuil: 2, chuteSecondes: 300,
      temp: 22, defaut: null, demande: 0, chauffe: false, autotune: false, plaque: true, plaqueGain: 14.9, plaqueRetard: 46 }
  ]
};

// Plages horaires (F5) : celles par défaut reprennent le jour et la nuit des zones.
socle.programme = P.parDefaut(socle.zones);

// L'heure, le jour, l'hiver et les vacances du moment, pour le calcul des consignes.
function momentSocle() {
  const d = new Date(), g = socle.globaux, epoch = Math.floor(Date.now() / 1000);
  const hiver = P.facteurHiver(g, d.getMonth() + 1, d.getDate()), vacances = P.vacancesEnCours(g, epoch);
  return { minutes: d.getHours() * 60 + d.getMinutes(), jourSemaine: d.getDay(), raccourci: Math.round(g.hiverRaccourciMin * hiver),
    decalage: -g.hiverDecalage * hiver + (vacances ? g.vacancesDecalage : 0), prechauffage: g.prechauffage, vitesse: 4, vacances };
}

const zonesSimultanees = () => {
  const parTapis = socle.globaux.puissanceTapisW / socle.globaux.tensionV;
  return Math.max(1, Math.min(2, Math.floor((socle.globaux.courantAlimA * 0.8) / parTapis)));
};

// Mêmes bornes que globauxValides() dans stockage.cpp. Si l'un des deux change,
// le test du protocole doit le faire remarquer.
function validerGlobaux(g) {
  const e = m => { throw new Error(m); };
  const fini = v => typeof v === 'number' && Number.isFinite(v);
  if (!(g.courantAlimA >= 0.5 && g.courantAlimA <= 40))       e("Amperage de l'alimentation hors 0.5-40 A");
  if (!(g.puissanceTapisW >= 1 && g.puissanceTapisW <= 200))  e("Puissance d'un tapis hors 1-200 W");
  if (!(g.tensionV >= 3 && g.tensionV <= 60))                 e('Tension hors 3-60 V');
  if (!(g.maintenanceMin >= 1 && g.maintenanceMin <= 240))    e("Duree d'entretien hors 1-240 min");
  if (!(g.ecranVeilleMin >= 0 && g.ecranVeilleMin <= 1440))   e("Veille de l'ecran hors 0-1440 min");
  if (!(g.saisonDelta >= 0 && g.saisonDelta <= 15))           e('Abaissement saisonnier hors 0-15 C');
  if ([g.saisonDescenteJ, g.saisonPlateauJ, g.saisonRemonteeJ].some(v => v < 0 || v > 365))
    e('Duree de phase saisonniere hors 0-365 jours');
  if (g.saisonActive && g.saisonDescenteJ + g.saisonPlateauJ + g.saisonRemonteeJ === 0)
    e('Un cycle saisonnier doit durer au moins un jour');
  if (!(g.rapportMinutes >= 0 && g.rapportMinutes <= 1439))   e('Heure du rapport invalide');
  if (!(fini(g.prixKwh) && g.prixKwh >= 0 && g.prixKwh <= 5)) e('Prix du kWh hors 0-5 EUR');
  if (!(g.ecranNuit >= 0 && g.ecranNuit <= 2))                e("Mode nuit de l'ecran inconnu");
  if (!(g.soleilDecalageMin >= -180 && g.soleilDecalageMin <= 180)) e('Decalage solaire hors -180..180 min');
  if (!(fini(g.latitude) && g.latitude >= -65 && g.latitude <= 65)) e('Latitude hors -65..65');
  if (!(fini(g.longitude) && g.longitude >= -180 && g.longitude <= 180)) e('Longitude hors -180..180');
  if (g.soleilActif && g.latitude === 0 && g.longitude === 0) e('Position inconnue : renseigner latitude et longitude');
  if (!(g.zonePrioritaire >= 0 && g.zonePrioritaire <= 2))    e('Zone prioritaire inconnue');
  if (!(g.majPlageDebut >= 0 && g.majPlageDebut <= 1439 && g.majPlageFin >= 0 && g.majPlageFin <= 1439))
    e('Plage de mise a jour : heures de 00:00 a 23:59');
  if (g.majPlageDebut === g.majPlageFin && g.majPlageDebut !== 0) e('Plage de mise a jour vide : debut et fin identiques');
  P.validerGlobaux(g);
}

// Versions X.Y.Z, comme MajAuto::comparerVersions.
const comparerVersions = (a, b) => {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
};

// Hôte d'une URL : seul relu à distance, comme hoteUrl() dans protocole.cpp.
function hoteUrl(u) {
  if (!u) return '';
  try { return new URL(u).hostname || 'definie'; } catch (e) { return 'definie'; }
}

// Le format du firmware : « AAAA-MM-JJ hh:mm:ss | texte », heure locale.
const horodatage = ms => {
  const d = new Date(ms), z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
};
const journal = (t, ms = Date.now()) => {
  socle.journal.push(`${horodatage(ms)} | ${t}`);
  publierLigneJournal(socle.journal[socle.journal.length - 1]);
  if (socle.journal.length > 200) socle.journal.shift();
};
// Quelques jours de vie passée, pour que le journal de l'application ait
// de quoi se remplir : passages jour et nuit, une coupure, une alerte.
{
  const h = (jours, hh, mm) => { const d = new Date(Date.now() - jours * 86400000); d.setHours(hh, mm, 0, 0); return d.getTime(); };
  journal('[PERIODE z1] Passage en nuit, consigne 26.0 C', h(2, 20, 0));
  journal('[PERIODE z2] Passage en nuit, consigne 24.0 C', h(2, 20, 0));
  journal('[PERIODE z1] Passage en jour, consigne 32.0 C', h(1, 8, 0));
  journal('Coupure de courant de 2 min a 4 min, retour a 13:05 : chauffage arrete pendant ce temps.', h(1, 13, 5));
  journal('[TROP_CHAUD z1] Point chaud : 4.4 C AU-DESSUS de la consigne depuis 30 min sans chauffer (36.40 C) — aerer, ombrer.', h(1, 13, 12));
  journal('[DERIVE_FIN z1] Point chaud : temperature redescendue a 32.00 C (consigne 32.00).', h(1, 13, 20));
  journal('[PERIODE z1] Passage en nuit, consigne 26.0 C', h(1, 20, 0));
  journal('Zone 1 modifiee via le canal de commande', h(1, 21, 14));
  if (h(0, 8, 0) < Date.now()) journal('[PERIODE z1] Passage en jour, consigne 32.0 C', h(0, 8, 0));
}
journal('Demarrage — mise sous tension (simulation)');

// Les mêmes bornes que reglagesValides() dans le firmware. Si l'un des deux
// change, le test du protocole doit le faire remarquer.
function valider(z) {
  const e = m => { throw new Error(m); };
  if (!(z.consigneJour >= 10 && z.consigneJour <= 45)) e('Consigne de jour hors 10-45 C');
  if (!(z.ki >= 0 && z.ki <= 0.01))                    e('Gain integral hors 0-0.01');
  if (!(z.chuteSeuil >= 0.5 && z.chuteSeuil <= 20))    e('Seuil de chute hors 0.5-20 C');
  if (!(z.chuteSecondes >= 30 && z.chuteSecondes <= 3600)) e('Fenetre de chute hors 30-3600 s');
  if (!(z.deriveSeuil >= 0.5 && z.deriveSeuil <= 15))  e('Seuil de derive hors 0.5-15 C');
  if (!(z.deriveMinutes >= 5 && z.deriveMinutes <= 600)) e('Delai de derive hors 5-600 min');
  if (!(z.inefficaceMinutes >= 5 && z.inefficaceMinutes <= 240)) e("Delai d'inefficacite hors 5-240 min");
  if (!(z.inefficaceDelta >= 0.1 && z.inefficaceDelta <= 5)) e('Hausse attendue hors 0.1-5 C');
  if (!(z.rampe >= 0 && z.rampe <= 240))               e('Rampe hors 0-240 min');
  if (!(z.consigneNuit >= 10 && z.consigneNuit <= 45)) e('Consigne de nuit hors 10-45 C');
  if (!(z.bande >= 0.2 && z.bande <= 10))              e('Bande hors 0.2-10 C');
  if (!(z.tempMax >= 20 && z.tempMax <= 55))           e('Seuil max hors 20-55 C');
  if (z.tempMax <= z.consigneJour || z.tempMax <= z.consigneNuit)
    e('Le seuil max doit rester au-dessus des consignes');
  if (!(Math.abs(z.offset) <= 5))                      e('Offset de calibration hors +/-5 C');
  if (z.debutJour > 1439 || z.debutNuit > 1439)        e('Heure invalide');
  if (z.debutJour === z.debutNuit)                     e('Jour et nuit ne peuvent commencer a la meme heure');
}

function consigne(z) {
  return P.consigne(socle.programme, socle.zones, socle.zones.indexOf(z), momentSocle());
}

// Modèle thermique volontairement sommaire : il ne sert qu'à faire bouger les
// chiffres pour que l'interface ait quelque chose à afficher.
function pas(dt) {
  const entretien = socle.entretienFin > Date.now();
  const candidates = socle.zones
    .map((z, i) => ({ z, i }))
    .filter(({ z }) => !z.defaut && !entretien && z.demande > 0.01)
    .sort((a, b) => b.z.demande - a.z.demande)
    .slice(0, zonesSimultanees());

  socle.zones.forEach(z => { z.chauffe = false; });
  candidates.forEach(({ z }) => { z.chauffe = true; });

  socle.zones.forEach(z => {
    const c = consigne(z);
    z.demande = z.defaut || entretien ? 0 : Math.max(0, Math.min(1, (c - z.temp) / z.bande));
    const apport = z.chauffe ? 0.022 : 0;
    z.temp += (apport - 0.0006 * (z.temp - 20)) * dt;
    if (z.temp >= z.tempMax) { z.defaut = 'SURCHAUFFE'; z.demande = 0; z.chauffe = false; }
  });
}

// ---------------------------------------------------------------------- MQTT
const client = mqtt.connect(BROKER, {
  clientId: ID,
  username: arg('user', undefined),
  password: arg('pass', undefined),
  will: { topic: `${base}/statut`, payload: 'hors ligne', retain: true, qos: 0 }
});

client.on('connect', () => {
  console.log(`Socle ${ID} connecté à ${BROKER}`);
  console.log(`Code d'appairage : ${JETON}`);
  client.publish(`${base}/statut`, 'en ligne', { retain: true });
  client.subscribe(`${base}/cmd`);
  socle.zones.forEach((_, i) => {
    client.subscribe(`${base}/zone${i + 1}/consigne_jour/set`);
    client.subscribe(`${base}/zone${i + 1}/consigne_nuit/set`);
  });
  publier();
  // --suivi <secondes> : le socle démarre en suivi rapproché (prototype simulé).
  const periode = parseInt(arg('suivi', '0'), 10);
  if (periode > 0 && !socle.suivi.periode) { reglerSuivi(Math.min(300, periode), 35); journal('Suivi rapproche active au demarrage (--suivi)'); }
});

client.on('error', e => { console.error('Erreur MQTT :', e.message); process.exit(1); });

// Santé : ce qu'un firmware 3.4 publie sur <id>/sante et joint à « etat ».
const VERSION_SIM = '3.4.0-simule';
const PROTO_SIM = 4;
// Dernière mise à jour tirée (action « maj ») : le vrai socle la garde en NVS.
socle.maj = null;
// Accès support : la session ouverte par le propriétaire (comme la NVS du socle).
socle.service = null;
const serviceActif = () => !!socle.service && Date.now() / 1000 < socle.service.jusqua;
// Mises à jour automatiques : le manifeste simulé publie PUBLIEE ; report en mémoire.
socle.majAuto = { reporteeJusqua: 0, verifiee: Math.floor(Date.now() / 1000) };
const versionCourante = () => VERSION_SIM.replace('-simule', '');
function majAuto() {
  const g = socle.globaux, maintenant = Math.floor(Date.now() / 1000);
  const dispo = comparerVersions(PUBLIEE, versionCourante()) > 0;
  const reportee = socle.majAuto.reporteeJusqua > maintenant;
  const attente = !dispo ? 'a-jour' : g.majAutoCoupee ? 'desactivee' : reportee ? 'reportee' : 'plage';
  return {
    actif: !g.majAutoCoupee, signee: true, plageDebut: g.majPlageDebut, plageFin: g.majPlageFin, attente, rang: 42,
    publiee: PUBLIEE,
    ...(dispo ? { disponible: PUBLIEE, notes: 'Mises à jour automatiques la nuit, images signées exigées.', securite: false, ouvert: 100 } : {}),
    verifiee: socle.majAuto.verifiee,
    ...(reportee ? { reporteeJusqua: socle.majAuto.reporteeJusqua } : {})
  };
}
const sante = () => ({
  proto: PROTO_SIM, version: VERSION_SIM, uptime: Math.floor((Date.now() - socle.demarre) / 1000),
  rssi: -58 - Math.round(Math.random() * 6), heap: 171000, heapMin: 142000, blocMax: 98000,
  reset: 'mise sous tension', otaEnAttente: false, signatureOta: false,
  hote: `${ID}.local`, ip: '192.168.1.42',
  ...(socle.maj ? { maj: socle.maj } : {}),
  ...(serviceActif() ? { service: { actif: true, jusqua: socle.service.jusqua } } : {}),
  majAuto: (({ actif, attente, disponible }) => ({ actif, attente, ...(disponible ? { disponible } : {}) }))(majAuto()),
  ecran: true, ...(socle.expedition ? { expedition: true } : {}),
  // 3.6 : compteurs depuis le démarrage, heure du socle, suivi rapproché en cours.
  cpt: { wifiReco: 0, mqttReco: socle.cpt.mqttReco, wifiCoupeS: 0, mqttCoupeS: socle.cpt.mqttCoupeS, sondes: socle.zones.map(() => 0),
    boucleMaxMs: 9 + Math.round(Math.random() * 6), journalPerdu: 0 },
  epoch: Math.floor(Date.now() / 1000),
  ...(suiviActif() ? { suivi: { ...socle.suivi } } : {})
});

// Suivi rapproché (3.6, action « suivi ») : relevé complet sur <base>/suivi,
// lignes du journal numérotées sur <base>/journal, alertes sur <base>/alerte.
socle.suivi = { periode: 0, jours: 0, jusqua: 0 };
socle.cpt = { mqttReco: 0, mqttCoupeS: 0 };
socle.numeroJournal = 0;
let minuteurSuivi = null;
function suiviActif() {
  const r = socle.suivi;
  if (!r || !r.periode) return false;          // aussi : journal de départ, écrit avant ce réglage
  if (r.jusqua && Date.now() / 1000 >= r.jusqua) { reglerSuivi(0, 0); return false; }
  return true;
}
function reglerSuivi(periode, jours) {
  socle.suivi = periode ? { periode, jours, jusqua: Math.floor(Date.now() / 1000) + jours * 86400 } : { periode: 0, jours: 0, jusqua: 0 };
  clearInterval(minuteurSuivi);
  minuteurSuivi = periode ? setInterval(publierSuivi, periode * 1000) : null;
  if (periode) publierSuivi();
}
function publierSuivi() {
  if (!suiviActif() || !client.connected) return;
  const tapis = socle.zones.findIndex(z => z.chauffe);
  client.publish(`${base}/suivi`, JSON.stringify({
    t: Math.floor(Date.now() / 1000), up: Math.floor((Date.now() - socle.demarre) / 1000), tapis,
    zones: socle.zones.map(z => ({
      temp: +z.temp.toFixed(2), brute: +(z.temp - z.offset).toFixed(2), consigne: +consigne(z).toFixed(2),
      demande: Math.round(z.demande * 100), charge: Math.round(z.demande * 100), chauffe: z.chauffe ? 1 : 0,
      defaut: z.defaut || '', integrale: +(z.demande * 0.2).toFixed(3), biais: 0.31
    })),
    rssi: -58 - Math.round(Math.random() * 6), heap: 171000 - Math.round(Math.random() * 800), blocMax: 98000,
    boucleMs: 9 + Math.round(Math.random() * 6)
  }));
}
function publierLigneJournal(ligne) {
  if (!suiviActif() || !client.connected) return;
  client.publish(`${base}/journal`, JSON.stringify({ n: ++socle.numeroJournal, m: ligne }));
}

function publier() {
  client.publish(`${base}/sante`, JSON.stringify(sante()), { retain: true });
  const mo = momentSocle();
  socle.zones.forEach((z, i) => {
    client.publish(`${base}/zone${i + 1}/etat`, JSON.stringify({
      temp: +z.temp.toFixed(2),
      consigne: +consigne(z).toFixed(2),
      demande: Math.round(z.demande * 100),
      charge: Math.round(z.demande * 100),
      chauffe: z.chauffe ? '1' : '0',
      defaut: z.defaut ? '1' : '0',
      defaut_libelle: z.defaut || 'OK',
      autotune: z.autotune ? '1' : '0', plaque: z.plaque ? '1' : '0',
      plaque_gain: z.plaqueGain, plaque_retard: z.plaqueRetard,     // 3.6 : le modèle de la plaque
      derive: '0',
      trop_chaud: '0',
      jour: z.consigneJour,
      nuit: z.consigneNuit,
      ...P.champsEtat(socle.programme, socle.zones, i, mo, mo.vacances)
    }), { retain: true });
  });
}

function repondre(req, ok, corps) {
  client.publish(`${base}/reponse`, JSON.stringify({ req: req || '', ok, ...corps }));
}

client.on('message', (sujet, charge) => {
  const texte = charge.toString();

  if (sujet !== `${base}/cmd`) {                 // sujets simples Home Assistant
    const m = /zone(\d)\/consigne_(jour|nuit)\/set$/.exec(sujet);
    if (!m) return;
    const z = socle.zones[+m[1] - 1];
    const copie = { ...z };
    copie[m[2] === 'jour' ? 'consigneJour' : 'consigneNuit'] = parseFloat(texte);
    try { valider(copie); Object.assign(z, copie); publier(); }
    catch (e) { console.log('Refusé :', e.message); }
    return;
  }

  let d;
  try { d = JSON.parse(texte); }
  catch (e) { repondre('', false, { erreur: 'JSON invalide' }); return; }

  // Protocole 4 : enveloppe {"c": "<commande>", "sig": HMAC-SHA256(code, c)},
  // horodatée ; même règle que protocole.cpp (5 min d'écart au plus). Pendant
  // un accès support ouvert, la clé de session signe aussi (commande du support).
  let signee = false, parSupport = false;
  if (typeof d.c === 'string') {
    const hmac = cle => require('crypto').createHmac('sha256', cle).update(d.c, 'utf8').digest('hex');
    const egal = (a, b) => typeof a === 'string' && a.length === 64 && require('crypto').timingSafeEqual(Buffer.from(a), Buffer.from(b));
    let interieur = {};
    try { interieur = JSON.parse(d.c); } catch (e) { /* refusée plus bas */ }
    let valide = egal(d.sig, hmac(JETON));
    if (!valide && serviceActif() && egal(d.sig, hmac(socle.service.cle))) { valide = true; parSupport = true; }
    if (!valide) {
      repondre(interieur.req, false, { erreur: 'signature invalide' });
      console.log('Commande refusée (signature)');
      return;
    }
    if (Math.abs((interieur.ts || 0) - Date.now() / 1000) > 300) {
      repondre(interieur.req, false, { erreur: 'commande perimee (heure du telephone ?)' });
      return;
    }
    d = interieur;
    signee = true;
  }

  const lecture = ['etat', 'stats', 'version', 'historique', 'plantages'].includes(d.action);
  if (!lecture && !signee && d.jeton !== JETON) {
    repondre(d.req, false, { erreur: 'jeton invalide' });
    console.log(`Commande refusée (jeton) : ${d.action}`);
    return;
  }

  if (parSupport && !lecture) journal(`Support : ${String(d.action).slice(0, 40)}`);

  switch (d.action) {
    case 'service': {
      // Accès support (V11) : mêmes règles que protocole.cpp.
      const sv = socle.service, maintenant = Math.floor(Date.now() / 1000);
      const heures = d.heures === undefined ? 24 : d.heures;
      const op = d.op || 'etat';
      if (op === 'ouvrir') {
        if (parSupport) return repondre(d.req, false, { erreur: "seul le proprietaire ouvre l'acces support" });
        if (!/^[0-9a-f]{64}$/.test(d.cle || '')) return repondre(d.req, false, { erreur: 'cle : 64 caracteres hexadecimaux' });
        if (!(heures >= 1 && heures <= 168)) return repondre(d.req, false, { erreur: 'duree : 1 a 168 h' });
        socle.service = { cle: d.cle, ouvert: maintenant, jusqua: maintenant + heures * 3600 };
        journal('Acces support ouvert par le proprietaire');
      } else if (op === 'prolonger') {
        if (!serviceActif()) return repondre(d.req, false, { erreur: 'aucun acces support ouvert' });
        if (!(heures >= 1 && heures <= 168)) return repondre(d.req, false, { erreur: 'duree : 1 a 168 h' });
        sv.jusqua = Math.min(Math.max(sv.jusqua, maintenant + heures * 3600), sv.ouvert + 7 * 86400);
        journal(parSupport ? 'Acces support prolonge par le support' : 'Acces support prolonge par le proprietaire');
      } else if (op === 'fermer') {
        if (sv) journal(parSupport ? 'Acces support ferme par le support' : 'Acces support ferme par le proprietaire');
        socle.service = null;
      } else if (op !== 'etat') return repondre(d.req, false, { erreur: 'op : ouvrir, prolonger, fermer ou etat' });
      client.publish(`${base}/sante`, JSON.stringify(sante()), { retain: true });
      const actif = serviceActif();
      return repondre(d.req, true, { service: { actif, ouvert: actif ? socle.service.ouvert : 0, jusqua: actif ? socle.service.jusqua : 0, par: parSupport ? 'support' : 'proprietaire' } });
    }

    case 'version':
      return repondre(d.req, true, { version: VERSION_SIM, compile: new Date().toISOString(), proto: PROTO_SIM });

    case 'etat': {
      const mo = momentSocle();
      return repondre(d.req, true, {
        zones: socle.zones.map((z, i) => ({
          nom: z.nom, temp: +z.temp.toFixed(2), consigne: +consigne(z).toFixed(2),
          demande: Math.round(z.demande * 100), charge: Math.round(z.demande * 100),
          chauffe: z.chauffe, autotune: z.autotune, plaque: z.plaque, derive: false, defaut: z.defaut,
          jour: z.consigneJour, nuit: z.consigneNuit, bande: z.bande, max: z.tempMax,
          offset: z.offset, rampe: z.rampe, debutJour: z.debutJour, debutNuit: z.debutNuit,
          ...P.champsEtat(socle.programme, socle.zones, i, mo, mo.vacances)
        })),
        uptime: Math.floor((Date.now() - socle.demarre) / 1000),
        entretienS: Math.max(0, Math.floor((socle.entretienFin - Date.now()) / 1000)),
        heure: new Date().toISOString().slice(0, 19).replace('T', ' '),
        zonesSimultanees: zonesSimultanees(), saison: +mo.decalage.toFixed(2), vacances: mo.vacances, alertesEnAttente: 0,
        proto: PROTO_SIM, sante: sante()
      });
    }

    case 'zone': {
      const i = d.z;
      if (!(i >= 0 && i < socle.zones.length)) return repondre(d.req, false, { erreur: 'zone invalide' });
      const copie = { ...socle.zones[i] };
      const champs = { nom: 'nom', jour: 'consigneJour', nuit: 'consigneNuit', bande: 'bande',
                       ki: 'ki', max: 'tempMax', offset: 'offset', rampe: 'rampe',
                       debutJour: 'debutJour', debutNuit: 'debutNuit',
                       deriveSeuil: 'deriveSeuil', deriveMin: 'deriveMinutes',
                       inefficaceMin: 'inefficaceMinutes', inefficaceDelta: 'inefficaceDelta',
                       chuteSeuil: 'chuteSeuil', chuteSecondes: 'chuteSecondes' };
      for (const [k, v] of Object.entries(champs)) if (d[k] !== undefined) copie[v] = d[k];
      try {
        valider(copie);
        // Une coupure abaissée sous une plage active : refusée, comme le firmware.
        if (socle.programme.actif) P.valider(socle.programme, socle.zones.map((z, k) => (k === i ? copie : z)));
      } catch (e) { return repondre(d.req, false, { erreur: e.message }); }
      Object.assign(socle.zones[i], copie);
      publier();
      return repondre(d.req, true, {});
    }

    case 'stats': {
      const t = socle.zones.map(z => z.temp);
      return repondre(d.req, true, {
        version: '3.3.0-simule', compile: new Date().toISOString(),
        zonesSimultanees: zonesSimultanees(), saison: 0, maintenanceRestanteS: 0,
        zones: socle.zones.map((z, i) => ({
          nom: z.nom, min: +(t[i] - 0.5).toFixed(2), max: +(t[i] + 0.5).toFixed(2),
          moyenne: +t[i].toFixed(2), horsPlagePct: 3, points: socle.historique.length,
          heuresChauffe: 12.5, kWh: 0.25,
          defauts: { sonde: 0, surchauffe: z.defaut === 'SURCHAUFFE' ? 1 : 0, figee: 0 }
        }))
      });
    }

    case 'historique': {
      const heures = (d.heures >= 1 && d.heures <= 400) ? d.heures : 24;
      const maxi   = (d.max >= 1 && d.max <= 200) ? d.max : 120;
      const decalage = (d.decalage >= 0 && d.decalage <= 400) ? Math.floor(d.decalage) : 0;   // 3.5 : fenêtre plus ancienne
      const fin    = Math.floor(Date.now() / 1000) - decalage * 3600;
      const depuis = fin - heures * 3600;
      const dans   = socle.historique.filter(p => p[0] >= depuis && p[0] < fin);
      const pasEch = dans.length > maxi ? Math.ceil(dans.length / maxi) : 1;
      // 3.6 : "colonnes":"toutes" ajoute demande, défaut et part de chauffe de chaque zone.
      const toutes = d.colonnes === 'toutes';
      const points = dans.filter((_, i) => i % pasEch === 0).slice(0, maxi).map(p => (toutes ? p : p.slice(0, 5)));
      return repondre(d.req, true, {
        format: toutes ? ['epoch', 't1', 'consigne1', 't2', 'consigne2', 'demande1', 'demande2', 'defaut1', 'defaut2', 'chauffe1', 'chauffe2']
          : ['epoch', 't1', 'consigne1', 't2', 'consigne2'],
        unite: 'centiemes de degre', pas: pasEch, heures, decalage, n: points.length, points
      });
    }

    // 3.6 : les plantages gardés (aucun ici, sauf réglage du banc d'essai).
    case 'plantages': {
      return repondre(d.req, true, { plantages: socle.plantages || [] });
    }

    case 'globaux': {
      const g = { ...socle.globaux };
      const champs = { amperes: 'courantAlimA', watts: 'puissanceTapisW', volts: 'tensionV',
                       entretienMin: 'maintenanceMin', ecranVeilleMin: 'ecranVeilleMin',
                       saisonDelta: 'saisonDelta', saisonDescenteJ: 'saisonDescenteJ',
                       saisonPlateauJ: 'saisonPlateauJ', saisonRemonteeJ: 'saisonRemonteeJ',
                       rapportActif: 'rapportActif', rapportMinutes: 'rapportMinutes', prixKwh: 'prixKwh',
                       ledEteinte: 'ledEteinte', ecranNuit: 'ecranNuit', soleilActif: 'soleilActif',
                       soleilDecalageMin: 'soleilDecalageMin', latitude: 'latitude', longitude: 'longitude',
                       zonePrioritaire: 'zonePrioritaire', majPlageDebut: 'majPlageDebut', majPlageFin: 'majPlageFin',
                       vacancesDebut: 'vacancesDebut', vacancesFin: 'vacancesFin', vacancesDecalage: 'vacancesDecalage',
                       vacancesAlertes: 'vacancesAlertes', prechauffage: 'prechauffage', saisonsActives: 'saisonsActives',
                       hiverDebut: 'hiverDebut', hiverFin: 'hiverFin', hiverDecalage: 'hiverDecalage',
                       hiverRaccourciMin: 'hiverRaccourciMin', saisonTransitionJ: 'saisonTransitionJ' };
      let ecriture = false;
      for (const [k, v] of Object.entries(champs))
        if (d[k] !== undefined) { g[v] = d[k]; ecriture = true; }
      if (typeof d.majAuto === 'boolean') { g.majAutoCoupee = !d.majAuto; ecriture = true; }
      if (d.saisonActive !== undefined) {
        if (d.saisonActive && !g.saisonActive) g.saisonDebutEpoch = Math.floor(Date.now() / 1000);
        g.saisonActive = !!d.saisonActive;
        ecriture = true;
      }
      if (ecriture) {
        try { validerGlobaux(g); } catch (e) { return repondre(d.req, false, { erreur: e.message }); }
        Object.assign(socle.globaux, g);
        publier();  // vacances : le bandeau de l'application suit
      }
      const c = socle.globaux, mo = momentSocle();
      return repondre(d.req, true, {
        amperes: c.courantAlimA, watts: c.puissanceTapisW, volts: c.tensionV,
        zonesSimultanees: zonesSimultanees(), entretienMin: c.maintenanceMin,
        ecranVeilleMin: c.ecranVeilleMin, saisonActive: c.saisonActive,
        saisonDelta: c.saisonDelta, saisonDescenteJ: c.saisonDescenteJ,
        saisonPlateauJ: c.saisonPlateauJ, saisonRemonteeJ: c.saisonRemonteeJ,
        decalageActuel: c.saisonActive ? -c.saisonDelta : 0,
        prixKwh: c.prixKwh, rapportActif: c.rapportActif, rapportMinutes: c.rapportMinutes,
        ledEteinte: c.ledEteinte, ecranNuit: c.ecranNuit, soleilActif: c.soleilActif,
        soleilDecalageMin: c.soleilDecalageMin, latitude: c.latitude, longitude: c.longitude,
        zonePrioritaire: c.zonePrioritaire,
        majAuto: !c.majAutoCoupee, majPlageDebut: c.majPlageDebut, majPlageFin: c.majPlageFin,
        vacancesDebut: c.vacancesDebut, vacancesFin: c.vacancesFin, vacancesDecalage: c.vacancesDecalage,
        vacancesAlertes: c.vacancesAlertes, vacancesEnCours: mo.vacances, prechauffage: c.prechauffage, vitesseMontee: [4, 4],
        saisonsActives: c.saisonsActives, hiverDebut: c.hiverDebut, hiverFin: c.hiverFin, hiverDecalage: c.hiverDecalage,
        hiverRaccourciMin: c.hiverRaccourciMin, saisonTransitionJ: c.saisonTransitionJ, raccourciActuel: mo.raccourci
      });
    }

    // Plages horaires (F5) : lecture, ou jeux remplacés en entier, validés
    // contre la coupure de chaque zone.
    case 'programme': {
      let r;
      try {
        r = P.remplir(socle.programme, d);
        if (r.ecriture) P.valider(r.programme, socle.zones);
      } catch (e) { return repondre(d.req, false, { erreur: e.message }); }
      if (r.ecriture) {
        socle.programme = r.programme;
        journal(r.programme.actif ? 'Plages horaires modifiees via le canal de commande'
          : 'Plages horaires coupees via le canal de commande (jour et nuit de chaque zone)');
        publier();
      }
      return repondre(d.req, true, JSON.parse(JSON.stringify(socle.programme)));
    }

    // Mises à jour automatiques (F15) : état, « vérifier maintenant », report.
    case 'majauto': {
      const op = d.op || 'etat';
      if (op === 'verifier') {
        socle.majAuto.verifiee = Math.floor(Date.now() / 1000);
        journal('Manifeste de mise a jour lu (simulation)');
      } else if (op === 'reporter') {
        const jours = Number.isInteger(d.jours) ? d.jours : -1;
        if (jours !== 0 && (jours < 1 || jours > 30)) return repondre(d.req, false, { erreur: 'jours : 0 (annuler) a 30' });
        socle.majAuto.reporteeJusqua = jours ? Math.floor(Date.now() / 1000) + jours * 86400 : 0;
        journal(jours ? 'Mises a jour automatiques reportees via le canal de commande'
                      : 'Report des mises a jour automatiques annule via le canal de commande');
      } else if (op !== 'etat') {
        return repondre(d.req, false, { erreur: 'op : etat, verifier ou reporter' });
      }
      repondre(d.req, true, { majAuto: majAuto() });
      client.publish(`${base}/sante`, JSON.stringify(sante()), { retain: true });
      return;
    }

    case 'stop-autotune': {
      const i = d.z;
      if (!(i >= 0 && i < socle.zones.length)) return repondre(d.req, false, { erreur: 'zone invalide' });
      socle.zones[i].autotune = false;
      return repondre(d.req, true, {});
    }

    case 'effacer-historique':
      socle.historique.length = 0;
      return repondre(d.req, true, {});

    // Mot de passe de la page locale remis à distance (3.6), masqué comme le fait
    // protocole.cpp : HMAC-SHA256(clé qui a signé, "motdepasse-local|<sel>").
    case 'motdepasse-local': {
      if (!signee) return repondre(d.req, false, { erreur: 'motdepasse-local : commande signee exigee' });
      const crypto = require('crypto');
      const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
      const motDePasse = Array.from(crypto.randomBytes(10), x => alphabet[x % alphabet.length]).join('');
      const sel = crypto.randomBytes(8).toString('hex');
      const masque = crypto.createHmac('sha256', parSupport ? socle.service.cle : JETON).update(`motdepasse-local|${sel}`).digest();
      journal(parSupport ? 'Mot de passe de la page locale renouvele par le support' : 'Mot de passe de la page locale renouvele a distance');
      return repondre(d.req, true, { motDePasseChiffre: Buffer.from(Buffer.from(motDePasse).map((x, i) => x ^ masque[i])).toString('hex'), sel, utilisateur: 'admin' });
    }

    // Fin d'atelier (3.5.1) : Wi-Fi du banc oublié, historique vidé, broker
    // de l'atelier oublié avec "broker":false ; refusé au support.
    case 'expedier': {
      if (parSupport) return repondre(d.req, false, { erreur: 'expedier : reserve au proprietaire' });
      if (d.id !== ID) return repondre(d.req, false, { erreur: 'expedier : identifiant de ce socle attendu (id)' });
      const broker = d.broker === false;
      socle.reseau = { ...socle.reseau, ssid: '', ssid2: '' };
      socle.historique.length = 0;
      socle.expedition = true;
      journal(broker ? 'Pret a expedier : Wi-Fi du banc et broker de l\'atelier oublies, historique vide' : 'Pret a expedier : Wi-Fi du banc oublie, historique vide');
      client.publish(`${base}/sante`, JSON.stringify(sante()), { retain: true });
      return repondre(d.req, true, { expedition: { wifiOublie: true, brokerOublie: broker, ecran: true } });
    }

    case 'reset':
      socle.zones.forEach(z => { z.defaut = null; });
      publier();
      return repondre(d.req, true, {});

    case 'entretien': {
      const min = d.minutes === undefined ? 10 : d.minutes;
      if (min < 0 || min > 240) return repondre(d.req, false, { erreur: 'duree hors 0-240 min' });
      socle.entretienFin = min ? Date.now() + min * 60000 : 0;
      // Le firmware coupe dès la commande, sans attendre le créneau suivant :
      // le simulateur doit faire de même, sinon il masque un écart réel.
      if (socle.entretienFin) socle.zones.forEach(z => { z.chauffe = false; z.demande = 0; });
      publier();
      return repondre(d.req, true, {});
    }

    case 'autotune': {
      const i = d.z;
      if (!(i >= 0 && i < socle.zones.length)) return repondre(d.req, false, { erreur: 'zone invalide' });
      if (socle.zones[i].defaut) return repondre(d.req, false, { erreur: 'Zone en defaut' });
      socle.zones[i].autotune = true;
      setTimeout(() => { socle.zones[i].autotune = false; socle.zones[i].plaque = true; }, 30000);   // plaque apprise
      return repondre(d.req, true, {});
    }

    case 'alim': {
      const a = d.amperes;
      if (!(a >= 0.5 && a <= 40)) return repondre(d.req, false, { erreur: 'amperage hors 0.5-40 A' });
      socle.globaux.courantAlimA = a;
      if (d.watts !== undefined) socle.globaux.puissanceTapisW = d.watts;
      return repondre(d.req, true, { zonesSimultanees: zonesSimultanees() });
    }

    case 'redemarrer':
      repondre(d.req, true, {});
      setTimeout(() => { socle.demarre = Date.now(); console.log('Redémarrage simulé'); }, 200);
      return;

    // Mise à jour tirée : mêmes refus que le firmware (version déjà installée,
    // hôte hors liste, cible absente, version plus ancienne), puis une
    // progression sur <id>/maj, un « redémarrage » et une santé qui raconte la
    // validation. Une version « 9.4.4 » simule un téléchargement qui échoue.
    case 'maj': {
      const url = d.url || '', version = d.version || '';
      if (!url && !version) return repondre(d.req, false, { erreur: 'url ou version attendue' });
      if (version && !/^\d+\.\d+\.\d+$/.test(version)) return repondre(d.req, false, { erreur: 'version X.Y.Z attendue' });
      // Anti-retour (S4), comme MajAuto::cibleAcceptable : jamais plus ancienne,
      // la même seulement avec « forcer ».
      const visee = version || (url.match(/\/download\/v(\d+\.\d+\.\d+)\//) || [])[1] || '';
      if (visee && comparerVersions(visee, versionCourante()) < 0)
        return repondre(d.req, false, { erreur: `${visee} plus ancienne que ${versionCourante()} : retour refuse` });
      if (visee && comparerVersions(visee, versionCourante()) === 0 && !d.forcer)
        return repondre(d.req, false, { erreur: `deja en ${versionCourante()}` });
      if (url && !/^https:\/\/(github\.com\/NoeMrct\/|objects\.githubusercontent\.com\/|release-assets\.githubusercontent\.com\/)/.test(url))
        return repondre(d.req, false, { erreur: 'hote non autorise' });
      repondre(d.req, true, { maj: 'telechargement' });
      const cible = version || (url.match(/v(\d+\.\d+\.\d+)/) || [])[1] || '?';
      socle.maj = { etape: 'en validation', version: cible, detail: 'telechargement en cours' };
      let pct = 0;
      const tic = setInterval(() => {
        pct += 25;
        if (version === '9.4.4' && pct >= 50) {
          clearInterval(tic);
          socle.maj = { etape: 'echec', version: cible, detail: 'HTTP 404' };
          client.publish(`${base}/maj`, JSON.stringify({ etat: 'erreur', detail: 'HTTP 404', version: VERSION_SIM }));
          publier();
          return;
        }
        if (pct < 100) { client.publish(`${base}/maj`, JSON.stringify({ etat: 'telechargement', pct, version: VERSION_SIM })); return; }
        clearInterval(tic);
        client.publish(`${base}/maj`, JSON.stringify({ etat: 'redemarrage', pct: 100, version: VERSION_SIM }));
        socle.demarre = Date.now();
        socle.maj = { etape: 'en validation', version: cible, detail: 'demarree, validation dans 90 s' };
        publier();
        setTimeout(() => { socle.maj = { etape: 'validee', version: cible, detail: 'validee' }; publier(); }, 3000);
        console.log(`Mise à jour simulée vers ${cible}`);
      }, 150);
      return;
    }


    // ---- Protocole 4 (F1) : mêmes noms, mêmes refus que protocole.cpp ----
    case 'sondes': {
      if (d.relire) journal('Bus 1-Wire relu');
      const id = socle.identification;
      const restantS = id ? Math.max(0, 120 - Math.round((Date.now() - id.debut) / 1000)) : 0;
      // Même forme que Sondes::inventaireJson() : zone 0-based (-1 : libre),
      // identification 1-based.
      return repondre(d.req, true, {
        sondes: {
          sondes: socle.sondes.map(x => ({ rom: x.rom, temp: x.temp, zone: socle.liaisons.indexOf(x.rom) })),
          parasite: false,
          liaisons: socle.liaisons.map(r => (r ? { rom: r, presente: socle.sondes.some(x => x.rom === r) } : null)),
          identification: id && restantS ? { zone: id.zone + 1, restantS } : null,
          resultat: socle.identResultat
        }
      });
    }
    case 'lier': case 'identifier': case 'essai': {
      if (d.action === 'essai' && d.z === undefined) {
        const restantS = Math.max(0, Math.round((socle.essai.finMs - Date.now()) / 1000));
        return repondre(d.req, true, { essai: { zone: restantS ? socle.essai.zone + 1 : 0, restantS, resultat: socle.essai.resultat,
          ...(socle.bilanEssai ? { bilan: socle.bilanEssai } : {}) } });
      }
      const z = d.z;
      if (!(z >= 0 && z < socle.zones.length)) return repondre(d.req, false, { erreur: 'zone invalide' });
      if (d.action === 'lier') {
        const rom = String(d.rom || '').toUpperCase();
        if (!/^[0-9A-F]{16}$/.test(rom)) return repondre(d.req, false, { erreur: 'Adresse de sonde invalide (16 chiffres hexadecimaux)' });
        if (!socle.sondes.some(x => x.rom === rom)) return repondre(d.req, false, { erreur: 'Sonde absente du bus (`scan` pour relire le bus)' });
        socle.liaisons = socle.liaisons.map(r => (r === rom ? '' : r));  // une sonde ne vaut que pour une zone
        socle.liaisons[z] = rom;
        journal(`Sonde ${rom} liee a la zone ${z + 1}`);
        return repondre(d.req, true, { message: `Sonde ${rom} liee a la zone ${z + 1}` });
      }
      if (d.action === 'identifier') {
        const ident = { zone: z, debut: Date.now() };
        socle.identification = ident;
        // Une main serre la sonde de la zone : elle gagne plus d'1 C en quelques
        // secondes, le socle la lie à la zone (mêmes textes que sondes.cpp).
        setTimeout(() => {
          if (socle.identification !== ident) return;
          const rom = socle.sondes[z % socle.sondes.length].rom;
          socle.liaisons = socle.liaisons.map(r => (r === rom ? '' : r));
          socle.liaisons[z] = rom;
          socle.identResultat = `Zone ${z + 1} : sonde ${rom} identifiee (+1.4 C). Sonde ${rom} liee a la zone ${z + 1}`;
          socle.identification = null;
          journal(socle.identResultat);
        }, 4000);
        return repondre(d.req, true, { message: `Zone ${z + 1} : serrez sa sonde dans la main (ou refroidissez-la) ; chauffe suspendue, 120 s maximum` });
      }
      if (socle.essai.finMs > Date.now()) return repondre(d.req, false, { erreur: `Essai deja en cours (zone ${socle.essai.zone + 1})` });
      const banc = d.action === 'essai' && d.banc === true;
      socle.essai = { zone: z, finMs: Date.now() + 600000, resultat: '', banc };
      // Verdict au bout de quelques secondes, rédigé comme essai.cpp : l'essai
      // se termine dès que la sonde de la zone a pris 0,5 C. Firmware 3.6 :
      // le bilan chiffré, gardé jusqu'au prochain essai.
      setTimeout(() => {
        if (socle.essai.zone !== z || !socle.essai.finMs) return;
        socle.essai.resultat = `zone ${z + 1} OK : sa sonde a pris +0.6 C en 0 min 05 s, l'autre rien. Tapis, MOSFET et sonde de cette zone sont bien associes.`;
        socle.essai.finMs = 0;
        socle.bilanEssai = { zone: z + 1, verdict: 'ok', banc, depart: Number(socle.zones[z].temp.toFixed(2)), hausse: 0.62, autre: 0.04, secondes: 5, pente: 7.44 };
        journal('Essai de chauffe : ' + socle.essai.resultat + (banc ? ', mode banc' : ''));
      }, 5000);
      journal(`Essai de chauffe lance sur la zone ${z + 1}${banc ? ' (mode banc)' : ''}`);
      return repondre(d.req, true, { message: `Zone ${z + 1} : chauffe seule a pleine puissance, verdict des que sa sonde gagne 0.5 C (10 min au plus). Ne pas laisser sans surveillance.` });
    }
    case 'stop-identifier':
      socle.identification = null;
      return repondre(d.req, true, { message: 'Identification annulee' });
    case 'stop-essai':
      socle.essai.finMs = 0;
      return repondre(d.req, true, { message: 'Essai arrete' });
    case 'calibrer': {
      const t = socle.zones.map(z => z.temp);
      if (Math.abs(t[0] - t[1]) > 3) return repondre(d.req, false, { erreur: 'Sondes trop ecartees (> 3 C) : les placer cote a cote' });
      return repondre(d.req, true, { message: `Zone 2 decalee de ${(t[0] - t[1]).toFixed(2)} C sur la zone 1` });
    }
    case 'rapport':
      if (d.envoyer) {
        journal('Rapport envoye');
        return repondre(d.req, true, { message: 'Rapport envoye vers les alertes' });
      }
      return repondre(d.req, true, {
        texte: `Rapport du ${new Date().toISOString().slice(0, 10)}\n` +
          socle.zones.map(z => `${z.nom} : ${z.temp.toFixed(1)} C, consigne ${consigne(z).toFixed(1)} C`).join('\n')
      });
    case 'jours': {
      const n = Math.max(1, Math.min(400, Number.isInteger(d.n) ? d.n : 7));
      const depuis = Math.max(0, Math.min(400, Number.isInteger(d.depuis) ? d.depuis : 0));   // 3.5 : par pages
      const TOTAL = 75;                       // deux mois et demi de résumés
      const jours = [];
      // Un message en tient une trentaine, comme sur le socle.
      for (let i = depuis; i < Math.min(depuis + Math.min(n, 30), TOTAL); i++) {
        const date = new Date(Date.now() - (i + 1) * 86400000).toISOString().slice(0, 10);
        const v = ((i * 37) % 11) / 10;       // un peu de relief, reproductible
        jours.push({ date, zones: socle.zones.map((z, k) => ({ min: +(z.consigneNuit - 1.2 - v).toFixed(2), max: +(z.consigneJour + 0.4 + v / 2).toFixed(2),
          moyenne: +((z.consigneJour + z.consigneNuit) / 2 + v / 3).toFixed(2), heures: +(5.2 + v - k).toFixed(2), kWh: +(0.104 + v / 50).toFixed(3),
          euros: +((0.104 + v / 50) * (socle.globaux.prixKwh || 0)).toFixed(3), defauts: i === 9 && k === 1 ? 1 : 0 })) });
      }
      // La journée en cours, depuis minuit, comme le firmware.
      const fraction = (Date.now() - new Date().setHours(0, 0, 0, 0)) / 86400000;
      const aujourdhui = socle.zones.map(() => ({ heures: +(5.2 * fraction).toFixed(2), kWh: +(0.104 * fraction).toFixed(3), euros: +(0.026 * fraction).toFixed(3) }));
      return repondre(d.req, true, { jours: Object.assign({ prixKwh: socle.globaux.prixKwh, total: TOTAL, depuis, jours }, depuis ? {} : { aujourdhui }) });
    }
    case 'journal':
      return repondre(d.req, true, { texte: socle.journal.join('\n').slice(-5000) });
    case 'suivi': {
      if (d.periode !== undefined && d.periode !== null) {
        const jours = d.jours === undefined || d.jours === null ? 35 : d.jours;
        if (!Number.isInteger(d.periode) || d.periode < 0 || d.periode > 300 ||
            (d.periode > 0 && (!Number.isInteger(jours) || jours < 1 || jours > 400))) {
          return repondre(d.req, false, { erreur: 'suivi : periode 0 (couper) a 300 s, jours 1 a 400' });
        }
        reglerSuivi(d.periode, d.periode ? jours : 0);
        journal(d.periode ? 'Suivi rapproche active via le canal de commande' : 'Suivi rapproche coupe via le canal de commande');
        client.publish(`${base}/sante`, JSON.stringify(sante()), { retain: true });
      }
      return repondre(d.req, true, { suivi: { ...socle.suivi } });
    }
    case 'sauvegarde':
      return repondre(d.req, true, {
        sauvegarde: {
          format: 'terrarium-sauvegarde', version: VERSION_SIM, appareil: ID, date: new Date().toISOString(),
          // Mêmes clés que le firmware (sauvegarde.cpp).
          zones: socle.zones.map(z => ({ nom: z.nom, consigneJour: z.consigneJour, consigneNuit: z.consigneNuit, bande: z.bande, ki: z.ki,
            tempMax: z.tempMax, offset: z.offset, debutJour: z.debutJour, debutNuit: z.debutNuit, rampeMinutes: z.rampe,
            inefficaceMinutes: z.inefficaceMinutes, inefficaceDelta: z.inefficaceDelta, deriveSeuil: z.deriveSeuil,
            deriveMinutes: z.deriveMinutes, chuteSeuil: z.chuteSeuil, chuteSecondes: z.chuteSecondes })),
          globaux: (({ vacancesDebut, vacancesFin, ...g }) => g)(socle.globaux), sondes: [...socle.liaisons],
          programme: JSON.parse(JSON.stringify(socle.programme)),
          reseau: { formatAlertes: socle.reseau.formatAlertes, heartbeatMinutes: socle.reseau.heartbeatMinutes }
        }
      });
    case 'restaurer': {
      const v = d.sauvegarde;
      if (!v || typeof v !== 'object' || Array.isArray(v)) return repondre(d.req, false, { erreur: 'sauvegarde attendue' });
      if (v.format !== 'terrarium-sauvegarde') return repondre(d.req, false, { erreur: "Ce n'est pas une sauvegarde de socle" });
      let programme = socle.programme;
      if (v.programme) {
        try { programme = P.remplir(socle.programme, v.programme).programme; P.valider(programme, socle.zones); }
        catch (e) { return repondre(d.req, false, { erreur: `Plages refusees : ${e.message}. Rien n'a ete applique` }); }
      }
      if (v.globaux) {
        const g = { ...socle.globaux, ...v.globaux };
        try { validerGlobaux(g); } catch (e) { return repondre(d.req, false, { erreur: `Reglages generaux refuses : ${e.message}. Rien n'a ete applique` }); }
        Object.assign(socle.globaux, g);
      }
      socle.programme = programme;
      (v.zones || []).forEach((z, i) => { if (socle.zones[i] && z && typeof z.nom === 'string') socle.zones[i].nom = z.nom; });
      if (Array.isArray(v.sondes)) socle.liaisons = socle.zones.map((_, i) => v.sondes[i] || '');
      journal(`Configuration de ${v.appareil || '?'} restauree`);
      publier();
      return repondre(d.req, true, { message: `Configuration de ${v.appareil || '?'} restauree (zones, reglages, sondes, alertes).` });
    }
    // Réseau : la surveillance seulement ; aucun identifiant Wi-Fi par le broker,
    // et les URL ne reviennent que par leur hôte.
    case 'reseau': {
      if (['ssid', 'ssid2', 'wifiPass', 'wifiPass2'].some(k => d[k] !== undefined))
        return repondre(d.req, false, { erreur: 'Wi-Fi : a regler sur la page locale du socle' });
      const n = { ...socle.reseau };
      let ok = true, ecriture = false;
      for (const k of ['urlAlertes', 'urlHeartbeat']) {
        if (typeof d[k] !== 'string') continue;
        ecriture = true;
        if ((d[k] && !/^https?:\/\//.test(d[k])) || d[k].length > 160) ok = false; else n[k] = d[k];
      }
      if (d.heartbeatMinutes !== undefined) {
        ecriture = true;
        if (Number.isInteger(d.heartbeatMinutes) && d.heartbeatMinutes >= 1 && d.heartbeatMinutes <= 1440) n.heartbeatMinutes = d.heartbeatMinutes; else ok = false;
      }
      if (d.formatAlertes !== undefined) {
        ecriture = true;
        if (d.formatAlertes === 0 || d.formatAlertes === 1) n.formatAlertes = d.formatAlertes; else ok = false;
      }
      if (!ok) return repondre(d.req, false, { erreur: 'reseau : valeur invalide (URL http(s)://, 1-1440 min, format 0 ou 1)' });
      if (ecriture) { socle.reseau = n; journal('Surveillance (alertes, heartbeat) modifiee via le canal de commande'); }
      const r = socle.reseau;
      // Alerte de test (F18) : le socle simulé la note au journal, sans réseau.
      const essai = d.essai === true;
      if (essai && !r.urlAlertes) return repondre(d.req, false, { erreur: 'aucune adresse d\'alerte : rien a essayer' });
      if (essai) { socle.essaisAlerte = (socle.essaisAlerte || 0) + 1; journal('Alerte de test demandee depuis l\'application'); }
      return repondre(d.req, true, {
        ssid: r.ssid, ssid2: r.ssid2, alertes: hoteUrl(r.urlAlertes), heartbeat: hoteUrl(r.urlHeartbeat),
        heartbeatMinutes: r.heartbeatMinutes, formatAlertes: r.formatAlertes, ...(essai ? { essai: true } : {})
      });
    }

    default:
      return repondre(d.req, false, { erreur: 'action inconnue' });
  }
});

// Un point d'historique toutes les 10 s au lieu d'une minute : la démonstration
// et les tests n'attendent pas une heure pour avoir une courbe à afficher.
function enregistrerPoint() {
  socle.historique.push([
    Math.floor(Date.now() / 1000),
    ...socle.zones.flatMap(z => [Math.round(z.temp * 100), Math.round(consigne(z) * 100)]),
    // 3.6 : demande, défaut (code), part de chauffe, rendus avec "colonnes":"toutes".
    ...socle.zones.map(z => Math.round((z.demande || 0) * 100)),
    ...socle.zones.map(z => (z.defaut ? 1 : 0)),
    ...socle.zones.map(z => (z.chauffe ? 100 : 0))
  ]);
  if (socle.historique.length > 20160) socle.historique.shift();
}

setInterval(() => pas(2), 2000);        // évolution thermique
setInterval(publier, 5000);             // le vrai socle publie toutes les 20 s
setInterval(enregistrerPoint, 10000);
enregistrerPoint();

process.on('SIGINT', () => {
  client.publish(`${base}/statut`, 'hors ligne', { retain: true }, () => {
    client.end(); process.exit(0);
  });
});
