#!/usr/bin/env node
'use strict';
/* =============================================================================
   Serveur Terrariums — auto-hébergeable, un seul processus Node.
   -----------------------------------------------------------------------------
   Ce que l'application ne peut pas faire sans serveur, et que ce serveur fait :
     - broker MQTT (TCP et WebSocket) avec comptes et droits par socle ;
     - pont facultatif vers un broker amont (HiveMQ…) : les socles y restent,
       les applications parlent ici ;
     - historique continu des mesures, même application fermée ;
     - notifications push sur le téléphone (défaut, retour à la normale, socle
       disparu, mise à jour en échec) ;
     - carnet du mois par e-mail, le 1er, pour les comptes qui le demandent ;
     - rattachement d'un socle à un compte par preuve du code d'appairage ;
     - comptes en libre-service : code par e-mail, puis clés d'accès (passkeys),
       export et effacement du compte par son titulaire ;
     - console d'administration sur /console/ : flotte, comptes, comptes
       d'appareil, rapports de diagnostic, journal d'audit chaîné (12 mois) ;
     - back-office support : demandes des clients, accès ouverts par les
       propriétaires (clé de session, le code d'appairage ne quitte pas leur
       téléphone), diagnostics à distance, frise de chaque socle ;
     - atelier : registre du montage partagé par les postes, Wi-Fi du banc
       (chiffré), rodage surveillé par le serveur, alertes à l'équipe ;
     - suivi complet d'un prototype : tout ce qu'un socle suivi échange est
       gardé en JSON, avec ses statistiques par jour, le direct et un bilan
       chiffré (console, onglet Suivi ; docs/suivi-prototype.md).

   Configuration par variables d'environnement (ou serveur/.env chargé ici ;
   FICHIER_ENV=… en désigne un autre) :
     PORT=8080                 HTTP, API et MQTT sur WebSocket (/mqtt)
     PORT_MQTT=1883            MQTT TCP pour les socles (off = désactivé)
     DONNEES=./donnees         comptes, historique, clés, rapports
     PREFIXE=terrarium         racine des sujets
     ADMIN_JETON=…             jeton d'administration (console /console/, API /api/admin, utilisateur MQTT « admin »)
     AMONT_URL=mqtts://…       broker amont, avec AMONT_UTILISATEUR / AMONT_MOT_DE_PASSE
     SERVIR_APP=1              sert aussi l'application (dossier ../app)
     ORIGINES=https://…,…      origines autorisées pour l'API (défaut : toutes)
     CONTACT_VAPID=mailto:…    contact déclaré aux services de push
     RETENTION_JOURS=400       durée de conservation de l'historique
     SUIVI_JOURS=400           durée de conservation du suivi complet d'un socle
     SUIVI_AUTO=0              ne suit pas d'office un socle qui se met en suivi rapproché
     RAPATRIEMENT=0            ne redemande pas au socle qui revient les minutes manquées
     SMTP_URL=smtps://u:m@h    envoi des codes de connexion (smtps:// 465, ou smtp:// avec STARTTLS)
     COURRIEL_DE="Terrariums <ne-pas-repondre@domaine>"   expéditeur des e-mails
     SMTP_CA=/chemin/ca.pem    autorité d'un relais SMTP à certificat privé (en plus de celles du système)
     COURRIEL_JOURNAL=1        sans SMTP, écrit les e-mails dans le journal (développement)
     RP_ID=exemple.fr          domaine des clés d'accès (défaut : celui de la première origine)
     RP_NOM=Terrariums         nom montré par le téléphone à l'inscription d'une clé
     TZ=Europe/Paris           fuseau des jours et des mois (carnet mensuel par e-mail)

   Ligne de commande :
     node serveur.js                         démarre
     node serveur.js utilisateur ajouter <login> <mot de passe> [--admin]
     node serveur.js utilisateur mot-de-passe <login> <nouveau>
     node serveur.js utilisateur admin <login> oui|non     droits sur la console
     node serveur.js utilisateur support <login> oui|non   rôle support (demandes, accès ouverts)
     node serveur.js utilisateur atelier <login> oui|non   rôle atelier (page Atelier : monter des socles)
     node serveur.js audit verifier          vérifie la chaîne du journal d'audit
     node serveur.js appareil ajouter <terraXXXXXX> [mot de passe]
     node serveur.js appareil retirer <terraXXXXXX>
     node serveur.js attribuer <login> <terraXXXXXX>
     node serveur.js comptes                 liste
     node serveur.js cle-vapid               clé publique des notifications
   ============================================================================= */

const http = require('http');
const path = require('path');
const fs = require('fs');
const { Comptes } = require('./lib/comptes');
const { Broker } = require('./lib/broker');
const { Historique } = require('./lib/historique');
const { Notifications } = require('./lib/notifications');
const { Api } = require('./lib/api');
const { Courriel } = require('./lib/courriel');
const { Audit, refCompte } = require('./lib/audit');
const { Support } = require('./lib/support');
const { Evenements } = require('./lib/evenements');
const { Carnets } = require('./lib/carnets');
const { Atelier } = require('./lib/atelier');
const { Tunnels } = require('./lib/tunnel');
const { Suivi } = require('./lib/suivi');
const { Rapatriement } = require('./lib/rapatriement');
const { Commandes } = require('./lib/commandes');
const { Tendances } = require('./lib/tendances');
const { FlotteHistorique } = require('./lib/flotte-historique');

const VERSION = require('./package.json').version;

function chargerEnv(f) {
  if (!fs.existsSync(f)) return;
  for (const l of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*)\s*$/.exec(l);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

// La page Atelier, pour les liens des alertes : sur la première origine de l'application.
function lienAtelier(origines) {
  const o = Array.isArray(origines) ? origines.find(x => /^https:\/\//.test(x)) : null;
  return o ? `${o.replace(/\/+$/, '')}/atelier.html` : null;
}

function configuration(surcharge = {}) {
  const env = process.env;
  const o = {
    port: +env.PORT || 8080,
    portMqtt: env.PORT_MQTT === 'off' ? null : (env.PORT_MQTT !== undefined ? +env.PORT_MQTT : 1883),
    donnees: path.resolve(env.DONNEES || path.join(__dirname, 'donnees')),
    prefixe: env.PREFIXE || 'terrarium',
    adminJeton: env.ADMIN_JETON || null,
    amont: env.AMONT_URL ? { url: env.AMONT_URL, utilisateur: env.AMONT_UTILISATEUR, motDePasse: env.AMONT_MOT_DE_PASSE } : null,
    app: env.SERVIR_APP === '1' ? path.resolve(__dirname, '..', 'app') : null,
    origines: env.ORIGINES ? env.ORIGINES.split(',').map(s => s.trim()).filter(Boolean) : '*',
    contactVapid: env.CONTACT_VAPID || 'mailto:admin@example.invalid',
    retentionJours: +env.RETENTION_JOURS || 400,
    suiviJours: +env.SUIVI_JOURS || 400,
    suiviAuto: env.SUIVI_AUTO !== '0',
    // Au retour d'un socle, lui redemander les minutes que le serveur n'a pas eues.
    rapatriement: env.RAPATRIEMENT !== '0',
    pushActif: env.PUSH !== '0',
    // Un socle qui quitte le broker n'est annoncé qu'après ce délai : un
    // redémarrage ou une box qui se reconnecte ne réveille personne (U34).
    delaiHorsLigneMin: env.DELAI_HORS_LIGNE_MIN !== undefined ? Math.max(0, +env.DELAI_HORS_LIGNE_MIN) : 5,
    // Clés d'accès : le domaine (RP ID) est celui où tourne l'application.
    rpId: env.RP_ID || (env.ORIGINES ? (() => { try { return new URL(env.ORIGINES.split(',')[0].trim()).hostname; } catch (e) { return null; } })() : null),
    rpNom: env.RP_NOM || 'Terrariums',
    courriel: env.SMTP_URL ? new Courriel(env.SMTP_URL, { de: env.COURRIEL_DE, ca: env.SMTP_CA ? fs.readFileSync(env.SMTP_CA, 'utf8') : null })
      : (env.COURRIEL_JOURNAL === '1' ? 'journal' : null),
    journal: msg => console.log(`${new Date().toISOString().slice(0, 19).replace('T', ' ')} | ${msg}`),
    version: VERSION,
    ...surcharge
  };
  return o;
}

// Texte des notifications : court, lisible sur un écran verrouillé.
function nomZone(etat, zone) { return (etat && etat.nom) || `Zone ${zone + 1}`; }
// Les défauts du firmware, en mots (U35) : « Zone fraîche sans mesure ».
const DEFAUTS_LISIBLES = { 'SONDE': 'sans mesure', 'SURCHAUFFE': 'au-dessus de sa coupure', 'SONDE FIGEE': 'sonde figée', 'CHAUFFE SANS EFFET': 'chauffe sans effet' };
function defautLisible(etat) {
  const d = String(etat.defaut_libelle || etat.defaut).trim();      // appelée pour une zone en défaut : l'un des deux est là
  return DEFAUTS_LISIBLES[d.toUpperCase()] || (d && d !== '1' && d !== 'true' ? `en défaut (${d})` : 'en défaut');
}

async function demarrerServeur(surcharge = {}) {
  const o = configuration(surcharge);
  fs.mkdirSync(o.donnees, { recursive: true });
  // Développement sans SMTP : l'e-mail (et son code) va au journal du serveur.
  if (o.courriel === 'journal') o.courriel = { envoyer: async m => o.journal(`e-mail (COURRIEL_JOURNAL=1) à ${m.a} : ${m.sujet}`) };
  const comptes = new Comptes(o.donnees);
  const historique = new Historique(o.donnees, { retentionJours: o.retentionJours, pasMs: o.pasHistoriqueMs });
  const notifications = o.pushActif ? new Notifications(o.donnees, { contact: o.contactVapid, envoyer: o.envoyerPush, antiSpamMs: o.antiSpamMs }) : null;
  const broker = new Broker(comptes, { prefixe: o.prefixe, adminJeton: o.adminJeton, amont: o.amont, journal: o.journal, dossier: o.donnees });
  const audit = new Audit(o.donnees, { retentionMois: o.auditMois || 12 });
  const support = new Support(o.donnees);
  const evenements = new Evenements(o.donnees, { retentionJours: o.retentionJours });
  // Le carnet nomme les zones comme le socle (dernier état reçu).
  const nomZoneCarnet = (id, z) => {
    const e = ((broker.flotte[id] || {}).zones || {})[z];
    return (e && typeof e.nom === 'string' && e.nom.replace(/\p{Cc}/gu, ' ').trim().slice(0, 40)) || `Zone ${z + 1}`;
  };
  const carnets = new Carnets({ comptes, historique, evenements, courriel: o.courriel, journal: o.journal, nomZone: nomZoneCarnet });
  // Atelier : registre partagé, rodage surveillé ici, alertes à l'équipe.
  const delaiHorsLigneMs = o.delaiHorsLigneMs !== undefined ? o.delaiHorsLigneMs : o.delaiHorsLigneMin * 60000;
  const atelier = new Atelier(o.donnees, { cleSecrete: o.adminJeton, comptes, broker, audit, notifications, courriel: o.courriel, historique, evenements,
    journal: o.journal, lien: lienAtelier(o.origines), delaiAlertesMs: o.delaiAlertesAtelierMs !== undefined ? o.delaiAlertesAtelierMs : 120000, delaiHorsLigneMs });
  broker.atelier = atelier;
  atelier.brancher(broker);
  // Suivi complet d'un prototype : tout le trafic d'un socle suivi, en JSON.
  const suivi = new Suivi(o.donnees, { retentionJours: o.suiviJours, journal: o.journal, auto: o.suiviAuto, maintenant: o.maintenantSuivi,
    compresser: o.suiviCompresser !== false });
  const api = new Api({ comptes, broker, historique, notifications, audit, support, evenements, carnets, atelier, suivi, options: o });
  // Les minutes qu'un socle a gardées pendant qu'il ne joignait pas le serveur.
  const rapatriement = new Rapatriement({ broker, historique, evenements, journal: o.journal,
    ...(o.rapatriementDemarrageMs !== undefined ? { demarrageMs: o.rapatriementDemarrageMs } : {}) });
  api.rapatriement = rapatriement;
  // Les tendances (ce qui glisse avant la panne) : chaque socle, toutes les demi-heures.
  const tendances = new Tendances({ historique, evenements });
  api.tendances = tendances;
  const calculerTendances = () => {
    const ids = [...new Set([...Object.keys(broker.flotte), ...comptes.appareilsDetail().map(x => x.id)])];
    try { tendances.toutCalculer(ids); } catch (e) { o.journal(`tendances : ${e.message}`); }
  };
  const premieresTendances = setTimeout(calculerTendances, o.tendancesPremierMs || 120000);
  const tourTendances = setInterval(calculerTendances, 1800000);
  if (premieresTendances.unref) premieresTendances.unref();
  if (tourTendances.unref) tourTendances.unref();

  const serveurHttp = http.createServer((req, res) => api.traiter(req, res));
  // Le même MQTT par HTTPS, pour les navigateurs dont un bloqueur coupe le WebSocket.
  const tunnels = new Tunnels(broker, { max: o.tunnelsMax, parIp: o.tunnelsParIp, delaiLectureMs: o.tunnelDelaiLectureMs, tamponMax: o.tunnelTamponMax });
  api.tunnels = tunnels;
  try {
    await broker.demarrer({ portTcp: o.portMqtt, serveurHttp, cheminWs: '/mqtt' });
    await broker.annoncer({ version: o.version, push: !!notifications });
    await new Promise((res, rej) => {
      serveurHttp.once('error', rej);
      serveurHttp.listen(o.port, () => { serveurHttp.off('error', rej); res(); });
    });
  } catch (e) {
    // Un port déjà pris (HTTP ou MQTT) : l'erreur remonte, et rien ne reste ouvert derrière.
    clearTimeout(premieresTendances); clearInterval(tourTendances);
    atelier.arreter();
    await broker.arreter();
    throw e;
  }
  const port = serveurHttp.address().port;
  const portMqtt = broker.tcp ? broker.tcp.address().port : 0;
  o.portMqttEcoute = broker.tcp ? portMqtt : null;       // le port réellement ouvert (0 = éphémère en test)

  // --- ce que le trafic déclenche ---------------------------------------------------
  broker.on('trafic', (id, reste, texte, meta) => suivi.surTrafic(id, reste, texte, meta));
  // Chaque commande qui change quelque chose, de tous les socles, entre à leur
  // chronologie : qui l'a envoyée, signée ou non, et ce que le socle a répondu.
  const commandes = new Commandes({ evenements, auteur: req => broker.auteurs.get(req) || null, delaiMs: o.delaiCommandesMs || 20000 });
  api.commandes = commandes;
  broker.on('trafic', (id, reste, texte, meta) => commandes.surTrafic(id, reste, texte, meta));
  broker.on('appareil', (id, evenement, details) => suivi.surServeur(id, evenement, details));
  // Ce que le serveur a dit au propriétaire entre au suivi : on saura, au
  // bilan, ce qui a sonné chez lui et quand (« envois » : téléphones atteints).
  // Et à la chronologie de chaque socle, ce qu'on a fait sonner chez ses propriétaires.
  if (notifications) {
    notifications.surNotification = (id, n, envois) => {
      const d = { genre: n.genre || null, urgent: !!n.urgent, corps: String(n.corps || '').slice(0, 200), envois };
      evenements.noter(id, 'notification', d);
      suivi.surServeur(id, 'notification', d);
    };
  }
  // Premier signe d'un socle depuis le démarrage du serveur : s'il avait déjà
  // un historique ici, le trou de l'arrêt (ou de son absence) se rapatrie.
  const vusDepuisDemarrage = new Set();
  broker.on('etat', (id, zone, etat, avant) => {
    if (!vusDepuisDemarrage.has(id)) {
      vusDepuisDemarrage.add(id);
      if (o.rapatriement && historique.dernierPoint(id)) rapatriement.surRetour(id);
    }
    historique.noterZone(id, zone, etat);
    const defaut = x => !!x && x.defaut !== undefined && x.defaut !== '0' && x.defaut !== 0 && x.defaut !== null && x.defaut !== false;
    const drapeau = v => v === '1' || v === 1 || v === true;
    // Du plus grave au plus doux, comme dans l'application : le défaut coupe la
    // chauffe ; « trop chaud » (soleil, canicule, lampe) demande d'agir, la
    // chauffe ne refroidit pas ; la dérive prévient avant le défaut. Les deux
    // derniers drapeaux sont publiés depuis le firmware 3.5.
    const alerte = x => !x ? null : defaut(x) ? 'defaut' : drapeau(x.trop_chaud) ? 'trop_chaud' : drapeau(x.derive) ? 'derive' : null;
    const a = alerte(etat), b = alerte(avant);
    if (a === b) return;
    // Pour la frise : chaque changement vu en direct (pas l'état retenu rejoué).
    if (avant !== undefined) {
      evenements.noter(id, a || 'retabli', { zone: zone + 1, ...(a === 'defaut' ? { libelle: String(etat.defaut_libelle || etat.defaut) } : {}) });
    }
    if (!notifications) return;
    const envoyer = (n, cle) => notifications.notifierProprietaires(comptes, id, { ...n, socle: id }, `${cle}:${id}:${zone}`).catch(() => {});
    // Le titre : le nom du socle chez chaque titulaire ; le corps : une phrase (U35).
    if (a === 'defaut') {
      envoyer({ titre: '{nom}', corps: `${nomZone(etat, zone)} ${defautLisible(etat)} : chauffe coupée par sécurité. Touche pour dépanner.`, urgent: true, genre: 'defaut' }, 'defaut');
    } else if (a && avant === undefined) {
      // Premier état vu depuis le démarrage du serveur (état retenu rejoué) :
      // une dérive en cours depuis des heures n'est pas une nouvelle.
    } else if (a === 'trop_chaud') {
      envoyer({ titre: '{nom}', corps: `${nomZone(etat, zone)} trop chaude, sans chauffer : aère ou ombre le terrarium.`, urgent: true, genre: 'trop chaud' }, 'tropchaud');
    } else if (a === 'derive') {
      envoyer({ titre: '{nom}', corps: `${nomZone(etat, zone)} s'éloigne de sa consigne.`, genre: 'dérive' }, 'derive');
    } else if (!a && avant) {
      envoyer({ titre: '{nom}', corps: `${nomZone(etat, zone)} est revenue à la normale.`, genre: 'rétabli' }, 'retabli');
    }
  });
  // Hors ligne (U34) : annoncé après un délai de grâce, puis le retour en ligne
  // aussi ; un socle revenu avant la fin du délai ne fait rien sonner.
  const absences = new Map();          // id -> { minuteur, annonce, depuis }
  const lecturesPlantages = new Set();
  // Signal, mémoire et durée de marche : dans le point minute de l'historique.
  broker.on('sante', (id, sante) => historique.noterSante(id, sante));
  broker.on('enLigne', id => {
    evenements.noter(id, 'en ligne');
    if (o.rapatriement) rapatriement.surRetour(id);
    const a = absences.get(id);
    if (!a) return;
    clearTimeout(a.minuteur);
    absences.delete(id);
    if (a.annonce && notifications) {
      notifications.notifierProprietaires(comptes, id, { titre: '{nom}', corps: 'De nouveau en ligne. Les valeurs sont à jour.', socle: id, genre: 'en ligne' }).catch(() => {});
    }
  });
  // Un redémarrage, daté de l'instant où le socle a démarré, avec ce qu'il
  // faisait avant (mouchard, firmware 3.6) quand il n'était pas voulu.
  broker.on('redemarrage', (id, sante, info = {}) => {
    const av = sante.avantRedemarrage && typeof sante.avantRedemarrage === 'object' ? sante.avantRedemarrage : null;
    evenements.noter(id, 'redemarrage', { reset: sante.reset || null, version: sante.version || null, demarrage: info.demarrage || null,
      ...(sante.plantage ? { plantage: String(sante.plantage).slice(0, 300) } : {}),
      ...(av ? { pendant: String(av.etape || '').slice(0, 60) || null, marcheAvantS: Number.isFinite(av.marche) ? av.marche : null } : {}) });
    // Un socle qui garde des plantages (firmware 3.6) : relus une minute plus
    // tard (le temps qu'il se remette en route) et archivés à sa chronologie.
    if (Number(sante.plantages) > 0 && o.lirePlantages !== false) {
      const m = setTimeout(() => {
        lecturesPlantages.delete(m);
        broker.commander(id, 'plantages', {}, o.attentePlantagesMs || 10000)
          .then(r => { const n = r && r.ok !== false ? api.admin.archiverPlantages(id, r.plantages) : 0; if (n) o.journal(`${id} : ${n} plantage(s) archivé(s)`); })
          .catch(e => o.journal(`${id} : plantages non relus (${e.message})`));
      }, o.delaiPlantagesMs || 60000);
      if (m.unref) m.unref();
      lecturesPlantages.add(m);
    }
  });
  // Une coupure de courant datée par le socle : du dernier signe de vie au retour.
  broker.on('coupure', (id, c) => {
    evenements.noter(id, 'coupure', { de: new Date(c.de * 1000).toISOString(), a: new Date(c.a * 1000).toISOString(),
      dureeS: c.a - c.de, cause: typeof c.cause === 'string' ? c.cause.slice(0, 40) : null });
  });
  broker.on('horsLigne', id => {
    evenements.noter(id, 'hors ligne');
    if (!notifications || absences.has(id)) return;
    const a = { annonce: false, depuis: Date.now(), minuteur: null };
    a.minuteur = setTimeout(() => {
      a.annonce = true;
      const min = Math.max(1, Math.round((Date.now() - a.depuis) / 60000));
      notifications.notifierProprietaires(comptes, id, { titre: '{nom}', corps: `Hors ligne depuis ${min} min : coupure de réseau ou de courant. Sans réseau, il continue de chauffer selon sa programmation.`, socle: id, urgent: true, genre: 'hors ligne' }, `horsligne:${id}`).catch(() => {});
    }, delaiHorsLigneMs);
    if (a.minuteur.unref) a.minuteur.unref();
    absences.set(id, a);
  });
  broker.on('maj', (id, maj) => {
    if (maj) evenements.noter(id, 'maj', { etape: maj.etape, version: maj.version || null, detail: maj.detail || null });
    if (!notifications || !maj) return;
    if (maj.etape === 'echec' || maj.etape === 'retour arriere') {
      notifications.notifierProprietaires(comptes, id, { titre: '{nom}', corps: `Mise à jour ${maj.version || ''} ${maj.etape === 'echec' ? 'en échec' : 'annulée, retour à la version d\'avant'}${maj.detail ? ` : ${maj.detail}` : ''}.`, socle: id, urgent: true, genre: `mise à jour ${maj.etape}` }, `maj:${id}:${maj.etape}:${maj.version}`).catch(() => {});
    }
  });
  // Mises à jour automatiques (F15) : le propriétaire est prévenu une fois par
  // version, avec ce qui va se passer (la nuit, ou à lancer depuis l'application).
  broker.on('majDisponible', (id, majAuto) => {
    evenements.noter(id, 'maj disponible', { version: majAuto.disponible, attente: majAuto.attente || null });
    if (!notifications) return;
    const auto = majAuto.actif && !['desactivee', 'non-signee', 'echecs', 'refusee'].includes(majAuto.attente);
    notifications.notifierProprietaires(comptes, id, {
      titre: '{nom}',
      corps: `Mise à jour ${majAuto.disponible}${majAuto.securite ? ' (sécurité)' : ''} disponible : ` + (auto ? 'le socle l\'installera seul cette nuit. Reporter ou couper depuis l\'application.'
                  : 'à installer depuis l\'application (rubrique Mises à jour).'),
      socle: id, urgent: !!majAuto.securite, genre: 'mise à jour'
    }, `majdispo:${id}:${majAuto.disponible}`).catch(() => {});
  });
  // Les jours passés de l'historique se compressent sans retenir le serveur :
  // leur nombre arrive plus tard, une panne se dit au journal.
  const compresserHistorique = () => historique.compresser()
    .then(z => { if (z) o.journal(`historique : ${z} jour(s) compressé(s)`); }, e => o.journal(`historique : ${e.message}`));
  const purge = setInterval(() => {
    const n = historique.purger(); if (n) o.journal(`historique : ${n} fichier(s) purgé(s)`);
    compresserHistorique();
    const sv = suivi.purger(); if (sv) o.journal(`suivi : ${sv} fichier(s) de plus de ${o.suiviJours} jours effacé(s)`);
    const m = audit.purger(); if (m) o.journal(`journal d'audit : ${m} mois purgé(s)`);
    evenements.purger();
    flotteHistorique.purger();
    comptes.purgerSessions();
    comptes.purgerInvitations();
    const r = api.purgerRapports(); if (r) o.journal(`rapports de diagnostic : ${r} de plus d'un an effacé(s)`);
  }, o.purgeMs || 6 * 3600000);
  purge.unref();
  // Accès support échus : la clé quitte le disque (le socle, lui, la refuse déjà).
  const echeances = setInterval(() => {
    for (const id of support.purgerAcces()) audit.noter({ qui: 'serveur', action: 'support.acces.echu', cible: id });
    api.routesSupport.traiterRelances();
  }, o.echeancesMs || 60000);
  echeances.unref();
  // Carnet du mois : vérifié toutes les heures, envoyé le 1er à partir de 8 h.
  const tourCarnets = setInterval(() => { carnets.tourner().catch(e => o.journal(`carnets : ${e.message}`)); }, o.carnetsMs || 3600000);
  tourCarnets.unref();
  // Rodages de l'atelier arrivés à terme : verdict du serveur, chaque minute.
  const tourAtelier = setInterval(() => { try { atelier.tourner(); } catch (e) { o.journal(`atelier : ${e.message}`); } }, o.atelierMs || 60000);
  tourAtelier.unref();
  // Suivi : résumés du jour écrits, jours passés compressés, chaque minute.
  const tourSuivi = setInterval(() => { try { suivi.tourner(); } catch (e) { o.journal(`suivi : ${e.message}`); } }, o.suiviMs || 60000);
  tourSuivi.unref();
  // La flotte (dernière santé, statut, zones) sur le disque, chaque minute ;
  // et une photo par heure de toute la flotte (courbes du tableau de bord).
  const flotteHistorique = new FlotteHistorique(o.donnees, { retentionJours: o.retentionJours });
  api.flotteHistorique = flotteHistorique;
  const photoFlotte = () => {
    const socles = api.admin.socles(), versions = {};
    for (const s of socles) if (s.version) versions[s.version] = (versions[s.version] || 0) + 1;
    return { socles: socles.length, enLigne: socles.filter(s => s.enLigne).length, horsLigne: socles.filter(s => !s.enLigne && !s.jamaisVu).length,
      enDefaut: socles.filter(s => s.zones.some(z => z.defaut)).length, versions, comptes: comptes.utilisateursDetail().length,
      suivis: Object.keys(suivi.config.socles).length };
  };
  const tourFlotte = setInterval(() => {
    broker.sauverFlotte();
    if (flotteHistorique.aNoter()) { try { flotteHistorique.noter(photoFlotte()); } catch (e) { o.journal(`flotte : ${e.message}`); } }
  }, o.flotteMs || 60000);
  tourFlotte.unref();
  // Les jours passés de l'historique, compressés peu après le démarrage.
  const compression = setTimeout(compresserHistorique, o.compressionMs || 120000);
  compression.unref();

  o.journal(`Serveur Terrariums ${VERSION} — HTTP ${port} (API /api, console /console/, MQTT /mqtt et /mqtt/tunnel)${portMqtt ? `, MQTT TCP ${portMqtt}` : ''}, données ${o.donnees}${o.amont ? `, pont vers ${o.amont.url}` : ''}${o.app ? ', application servie' : ''}`);
  if (!o.adminJeton) o.journal('ADMIN_JETON absent : console ouverte aux seuls comptes administrateurs (node serveur.js utilisateur admin <login> oui)');
  if (!o.courriel) o.journal('SMTP_URL absent : pas de comptes en libre-service par e-mail (identifiant et mot de passe seulement)');
  if (!o.rpId) o.journal('RP_ID et ORIGINES absents : chaque clé d\'accès se lie au domaine de la page qui la crée');

  return {
    port, portMqtt, comptes, broker, historique, notifications, api, audit, support, evenements, carnets, atelier, tunnels, suivi, rapatriement, commandes, tendances, flotteHistorique,
    async arreter() {
      clearInterval(purge); clearInterval(echeances); clearInterval(tourCarnets); clearInterval(tourAtelier); clearInterval(tourSuivi);
      clearInterval(tourFlotte); clearTimeout(compression); clearTimeout(premieresTendances); clearInterval(tourTendances);
      rapatriement.arreter();
      commandes.arreter();
      broker.sauverFlotte();
      atelier.arreter();
      suivi.fermer();
      for (const a of absences.values()) clearTimeout(a.minuteur);
      for (const m of lecturesPlantages) clearTimeout(m);
      // Les flux du tunnel d'abord : ouverts, ils retiendraient la fermeture du serveur HTTP.
      tunnels.arreter();
      // Les connexions HTTP gardées ouvertes (keep-alive) sont fermées aussi : sans cela, l'arrêt attend qu'elles expirent.
      await broker.arreter();
      await new Promise(r => { serveurHttp.close(r); serveurHttp.closeAllConnections(); });
    }
  };
}

// --- ligne de commande ----------------------------------------------------------------
async function cli(args) {
  chargerEnv(process.env.FICHIER_ENV || path.join(__dirname, '.env'));
  const o = configuration();
  const comptes = new Comptes(o.donnees);
  const [cmd, sous, a, b] = args;
  try {
    if (cmd === 'utilisateur' && sous === 'ajouter') { comptes.ajouterUtilisateur(a, b, { admin: args.includes('--admin') }); console.log(`Utilisateur ${a} créé${args.includes('--admin') ? ' (administrateur)' : ''}.`); return 0; }
    if (cmd === 'utilisateur' && sous === 'mot-de-passe') { comptes.changerMotDePasse(a, b); console.log('Mot de passe changé, sessions fermées.'); return 0; }
    if (cmd === 'utilisateur' && sous === 'admin') {
      if (!['oui', 'non'].includes(b)) { console.error('utilisateur admin <login> oui|non'); return 2; }
      comptes.definirAdmin(a, b === 'oui');
      new Audit(o.donnees).noter({ qui: 'ligne de commande', action: 'compte.admin', cible: refCompte(a), details: { admin: b === 'oui' } });
      console.log(`${a} : ${b === 'oui' ? 'administrateur' : 'plus administrateur'}.`);
      return 0;
    }
    if (cmd === 'utilisateur' && sous === 'support') {
      if (!['oui', 'non'].includes(b)) { console.error('utilisateur support <login> oui|non'); return 2; }
      comptes.definirSupport(a, b === 'oui');
      new Audit(o.donnees).noter({ qui: 'ligne de commande', action: 'compte.support', cible: refCompte(a), details: { support: b === 'oui' } });
      console.log(`${a} : ${b === 'oui' ? 'rôle support' : 'plus de rôle support'}.`);
      return 0;
    }
    if (cmd === 'utilisateur' && sous === 'atelier') {
      if (!['oui', 'non'].includes(b)) { console.error('utilisateur atelier <login> oui|non'); return 2; }
      comptes.definirAtelier(a, b === 'oui');
      new Audit(o.donnees).noter({ qui: 'ligne de commande', action: 'compte.atelier', cible: refCompte(a), details: { atelier: b === 'oui' } });
      console.log(`${a} : ${b === 'oui' ? 'rôle atelier' : 'plus de rôle atelier'}.`);
      return 0;
    }
    if (cmd === 'audit' && sous === 'verifier') {
      const v = new Audit(o.donnees).verifier();
      // Relu à froid, le journal ne peut rompre que sur une ligne précise (fichier et ligne connus).
      console.log(v.ok ? `Journal d'audit intègre : ${v.n} ligne(s)${v.premier ? `, du ${v.premier} au ${v.dernier}` : ''}. Tête : ${v.tete}`
        : `RUPTURE : ${v.rupture.raison} (${v.rupture.fichier}, ligne ${v.rupture.ligne})`);
      return v.ok ? 0 : 1;
    }
    if (cmd === 'appareil' && sous === 'ajouter') {
      const r = comptes.ajouterAppareil(a, b);
      console.log(`Appareil ${r.id} créé. Sur la console série du socle :\n  mqtt <hôte de ce serveur> ${o.portMqtt || 1883} ${r.id} ${r.motDePasse}\n(mot de passe : ${r.motDePasse})`);
      return 0;
    }
    if (cmd === 'appareil' && sous === 'retirer') { console.log(comptes.retirerAppareil(a) ? 'Appareil retiré.' : 'Appareil inconnu.'); return 0; }
    if (cmd === 'attribuer') { comptes.attribuerSocle(sous, a); console.log(`${a} rattaché à ${sous}.`); return 0; }
    if (cmd === 'comptes') { console.log(JSON.stringify(comptes.resume(), null, 1)); return 0; }
    if (cmd === 'cle-vapid') { console.log(new Notifications(o.donnees, { contact: o.contactVapid }).clePublique()); return 0; }
    // L'aide : l'en-tête de ce fichier (configuration et ligne de commande).
    if (cmd === 'aide' || cmd === '--help' || cmd === '-h') {
      const s = fs.readFileSync(__filename, 'utf8');
      console.log(s.slice(s.indexOf('/*') + 2, s.indexOf('*/')).replace(/^\s*=+\n/, '').replace(/\n\s*=+\s*$/, ''));
      return 0;
    }
    if (cmd) { console.error(`Commande inconnue : ${cmd} (node serveur.js aide)`); return 2; }
  } catch (e) { console.error('Erreur :', e.message); return 1; }
  const s = await demarrerServeur();
  const fin = () => s.arreter().then(() => process.exit(0));
  process.on('SIGINT', fin); process.on('SIGTERM', fin);
  return null;
}

if (require.main === module) {
  cli(process.argv.slice(2)).then(code => { if (code !== null) process.exit(code); });
}

module.exports = { demarrerServeur, configuration };
