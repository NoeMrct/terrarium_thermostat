/* =============================================================================
   Application de pilotage des socles chauffants.
   -----------------------------------------------------------------------------
   Elle parle directement au broker MQTT en WebSocket : pas de serveur
   intermédiaire, donc rien à héberger ni à payer au démarrage.

   Trois principes structurent le fichier :

   1. Le socle est la source de vérité. L'application n'affiche que ce qu'il
      publie, et ne suppose jamais qu'une commande a abouti tant que la réponse
      n'est pas arrivée.
   2. Un socle hors ligne doit être visible comme tel, immédiatement. Le sujet
      « statut » est persistant et pourvu d'un testament : le broker publie
      lui-même « hors ligne » si le socle disparaît. Un socle en ligne mais
      muet depuis trop longtemps est signalé « silencieux ».
   3. Le rendu ne touche au DOM que ce qui a changé. Chaque région de l'écran
      est repeinte seulement si son contenu diffère du précédent, les
      formulaires ne sont construits qu'à l'ouverture d'un panneau, et les
      messages du socle ne déclenchent qu'une mise à jour par image. Un champ
      en cours de saisie n'est donc jamais effacé.

   Aucun gestionnaire d'événement n'est écrit dans le HTML : un seul écouteur
   par type d'événement, sur le document, aiguille d'après les attributs
   data-action et data-form. Tous les textes passent par t() : le français est
   la langue de référence, l'anglais vient du même dictionnaire.
   ============================================================================= */

// @ts-check

const App = (() => {
  'use strict';

  const CLE_CONFIG = 'terrarium.config.v1';
  const CLE_LANGUE = 'terrarium.langue';
  const PROTO_APP = 4;              // version du protocole que cette application comprend (4 : signées, à distance)
  const CLE_DERNIER = 'terrarium.dernier.v1';    // dernier état connu de chaque socle, daté (U26)
  const CLE_VERROU_MIN = 'terrarium.verrou.min';   // minutes d'inactivité avant verrouillage (0 = au lancement seulement)
  const CLE_THEME = 'terrarium.theme';           // « clair » ou « sombre » ; absent : celui du téléphone
  const CLE_COMPACTE = 'terrarium.compacte';     // « 1 » : la liste en une ligne par socle (U9)
  const PBKDF2_ITERATIONS = 300000; // dérivation du code de verrouillage (≈ 0,3 s sur un téléphone)
  const DELAI_COMMANDE = 8000;      // au-delà, on considère le socle injoignable
  const SILENCE_MS = 150000;        // en ligne mais muet depuis plus longtemps : « silencieux »
  const DUREES = [6, 24, 168, 720]; // heures proposées pour les courbes
  // Les quatre onglets d'un terrarium, en bas de l'écran : son accueil
  // (« etat »), ses courbes, ses horaires, ses réglages (« menu »).
  const ONGLETS = [
    ['etat', 'ongletAccueil', 'i-maison'], ['courbes', 'ongletCourbes', 'i-courbes'],
    ['programme', 'ongletHoraires', 'i-horloge'], ['menu', 'ongletReglages', 'i-reglages']
  ];
  // Rubriques de l'onglet Réglages : chacune s'ouvre en feuille. Les quatre
  // premières règlent le terrarium, les suivantes le socle lui-même.
  const RUBRIQUES = [
    ['animal', 'rubAnimal', 'i-feuille'], ['reglages', 'rubTemperatures', 'i-etat'],
    ['securite', 'rubSecurite', 'i-bouclier'], ['alertes', 'rubAlertes', 'i-cloche'],
    ['journal', 'rubJournal', 'i-journal'], ['general', 'ongletAppareil', 'i-appareil'],
    ['service', 'ongletService', 'i-outil'], ['maj', 'rubMaj', 'i-maj']
  ];
  // Les animaux proposés : chacun a sa photo de terrarium (app/terrariums/) et
  // des températures de départ, point chaud puis zone fraîche, le jour et la
  // nuit. Ce ne sont que des propositions : on reste libre de les changer.
  // « autre » : le terrarium sans animal, et aucune proposition.
  /** @type {Record<string, {nom: string, jour?: number[], nuit?: number[]}>} */
  const ESPECES = {
    'gecko-leopard': { nom: 'espGeckoLeopard', jour: [32, 26], nuit: [26, 22] },
    'python-royal': { nom: 'espPythonRoyal', jour: [32, 27], nuit: [26, 23] },
    'pogona': { nom: 'espPogona', jour: [36, 27], nuit: [22, 20] },
    'gecko-crete': { nom: 'espGeckoCrete', jour: [26, 22], nuit: [20, 18] },
    'serpent-bles': { nom: 'espSerpentBles', jour: [29, 24], nuit: [20, 18] },
    'autre': { nom: 'espAutre' }
  };
  // Le salut de l'accueil : « bonjour » de 5 h à 18 h, « bonsoir » ensuite.
  const SALUTS = ['bonjour', 'bonsoir'];

  // ------------------------------------------------------------------ textes
  // Le français est la référence : les tests lisent ces chaînes exactes. L'anglais
  // est servi quand le navigateur le demande, ou sur choix explicite.
  /** @type {Record<string, any>} */
  const TEXTES = {
    fr: {
      connexion: 'connexion…', connecte: 'connecté', reconnexion: 'reconnexion…', horsLigne: 'hors ligne',
      nonConnecte: 'non connecté', erreurLien: 'erreur : {m}', silencieux: 'silencieux depuis {m} min',
      brokerAffiche: 'Broker : {h}', sauverImpossible: 'Impossible d\'enregistrer la configuration sur cet appareil.',
      pasDeConnexion: 'pas de connexion au serveur', socleInconnu: 'socle inconnu', pasDeReponse: 'le socle n\'a pas répondu',
      refuse: 'refusé par le socle',
      notifDerive: '{nom} — dérive', notifDeriveCorps: '{zone} s\'éloigne de sa consigne.',
      notifDefaut: '{nom} — DÉFAUT', notifDefautCorps: '{zone} : {d}. Chauffage coupé.',
      notifRetabli: '{nom} — rétabli', notifRetabliCorps: '{zone} est revenue à la normale.',
      notifTropChaud: '{nom} — trop chaud', notifTropChaudCorps: '{zone} : trop chaud sans chauffer — aérer, ombrer.',
      attenteDonnees: 'en attente de données…', zoneN: 'Zone {n}', defautLib: 'DÉFAUT : {d}', cible: 'cible {v} °C',
      derive: 'dérive', autotune: 'apprentissage', tropChaud: 'trop chaud',
      conseilSonde: 'Sonde absente ou illisible : vérifie son câble et la résistance de 4,7 kΩ. Le tapis reste coupé.',
      conseilSurchauffe: 'La coupure max a été dépassée : vérifie que la sonde est bien en place, puis lève le défaut.',
      conseilFigee: 'La mesure ne bouge plus du tout : sonde débranchée ou abîmée.',
      conseilInefficace: 'Le tapis chauffe sans faire monter sa sonde : sondes inversées le plus souvent, sinon tapis débranché ou sonde hors de la zone.',
      aucunSocle: 'Aucun socle pour l\'instant', aucunSocleAide: 'Installe ton premier socle : l\'application te guide pas à pas, de l\'étiquette au Wi-Fi.',
      entretienMin: 'entretien : {m} min',
      alertesAttente: '{n} alerte(s) en attente', majAppli: 'mets à jour l\'application', majSocle: 'mise à jour du socle conseillée',
      socleSilencieux: 'Ce socle est annoncé en ligne mais n\'a rien publié depuis {m} min. Vérifie son réseau.',
      ongletAccueil: 'Accueil', ongletCourbes: 'Courbes', ongletHoraires: 'Horaires', ongletReglages: 'Réglages',
      ongletAppareil: 'Appareil', ongletService: 'Service',
      toutVaBien: 'tout va bien', defautDans: 'défaut {d} · {z}', jourJusqua: 'jour jusqu\'à {h}', nuitJusqua: 'nuit jusqu\'à {h}',
      plageJusqua: '{p} jusqu\'à {h}', enVacances: 'en vacances',
      cibleDeg: 'Cible {v}°', chauffePct: 'Chauffe · {p} %', attendPct: 'Attend son tour · {p} %', auRepos: 'Au repos', autotuneEnCours: 'Apprend sa plaque',
      chauffeCible: 'Chauffe · cible {v}°', attendCible: 'Attend · cible {v}°', reposCible: 'Au repos · cible {v}°',
      rubAnimal: 'Nom et animal', rubTemperatures: 'Températures', rubAlertes: 'Alertes', rubSecurite: 'Sécurité', rubMaj: 'Mises à jour',
      rubJournal: 'Journal', sousJournal: 'Ce qui s\'est passé, jour par jour',
      jnlTout: 'Tout', jnlAlertes: 'Alertes', jnlReglages: 'Réglages', jnlSocle: 'Socle', jnlFiltrer: 'Filtrer le journal',
      jnlAujourdhui: 'Aujourd\'hui', jnlHier: 'Hier', jnlSansHeure: 'Avant la mise à l\'heure', jnlVide: 'Rien à afficher pour ce filtre.',
      jnlChargement: 'Lecture du journal du socle…', jnlIndispo: 'Le socle ne répond pas : son journal n\'est pas lisible pour l\'instant.',
      jnlActualiser: 'Actualiser', jnlFin: 'Le socle garde ses derniers événements ; les plus anciens s\'effacent d\'eux-mêmes.',
      jnlJour: 'Passage en jour', jnlNuit: 'Passage en nuit', jnlPlage: 'Plage « {p} »', jnlVers: 'Vers {c}',
      jnlPlagesModifiees: 'Plages horaires modifiées', jnlPlagesCoupees: 'Plages horaires coupées', jnlVacances: 'Début des vacances',
      jnlVacancesBas: 'consignes {d}° plus bas', jnlVacancesAlertes: 'alertes dès 2° d\'écart', jnlVacancesFin: 'Fin des vacances', jnlDefaut: 'Défaut : {z}', jnlDefautDetail: '{d} · chauffe coupée',
      jnlRetabli: 'Défaut levé : {z}', jnlRetabliDetail: 'Régulation reprise', jnlDerive: '{z} sous sa consigne', jnlDeriveDetail: '{t}° au lieu de {c}°',
      jnlNormale: '{z} revenu à la normale', jnlTropChaud: 'Trop chaud : {z}', jnlFigee: 'Sonde figée : {z}', jnlChute: 'Chute brutale : {z}',
      jnlChuteDetail: 'Terrarium ouvert ?', jnlSansEffet: 'Chauffe sans effet : {z}', jnlAutoreglage: 'Autoréglage : {z}',
      jnlEntretien: 'Entretien : chauffage coupé {m} min', jnlEntretienFin: 'Fin de l\'entretien', jnlCoupure: 'Coupure de courant',
      jnlCoupureDetail: 'Entre {a} et {b} ; retour à {h}', jnlDemarrage: 'Démarrage', jnlEnLigne: 'Connecté au serveur', jnlHorsLigne: 'Hors ligne',
      jnlHorsLigneDetail: 'Il continue de chauffer normalement', jnlEchecServeur: 'Serveur injoignable', jnlWifi: 'Wi-Fi connecté',
      jnlWifiPerdu: 'Wi-Fi perdu', jnlHeure: 'Heure réglée', jnlZoneModifiee: 'Réglages modifiés : {z}', jnlDepuisAppli: 'Depuis l\'application',
      jnlDepuisPage: 'Depuis la page locale', jnlGeneraux: 'Réglages généraux modifiés', jnlSurveillance: 'Alertes et surveillance modifiées',
      jnlSoleil: 'Jour et nuit calés sur le soleil', jnlHorairesFixes: 'Retour aux horaires fixes', jnlDefautsLeves: 'Défauts levés',
      jnlHistorique: 'Historique effacé', jnlSupportOuvert: 'Accès du support ouvert', jnlSupportProlonge: 'Accès du support prolongé',
      jnlSupportFerme: 'Accès du support fermé', jnlSupport: 'Le support : {a}', jnlRapport: 'Rapport du jour envoyé',
      jnlMajInstallee: 'Mise à jour validée', jnlMajVers: 'Mise à jour vers {v}', jnlRetourArriere: 'Retour à la version précédente',
      jnlSondeAbsente: 'Sonde débranchée', jnlSondeMuette: 'Sonde muette : {z}', jnlSondeRevenue: 'Sonde revenue : {z}',
      jnlRedemarrages: 'Redémarrages à répétition', jnlCommandeRefusee: 'Commande refusée', jnlTentatives: 'Trop de tentatives sur la page locale',
      jnlEssai: 'Essai de chauffe', jnlIdentification: 'Identification d\'une sonde',
      defSonde: 'Sonde', defSurchauffe: 'Surchauffe', defFigee: 'Sonde figée', defInefficace: 'Chauffe sans effet',
      sousTemperatures: 'Jour {j} · nuit {n}',
      aucuneAlerte: 'Aucune alerte en cours', defautEnCours: 'Un défaut demande ton attention',
      sousSecurite: 'Coupure à {v}°', sousSecuriteAlim: 'Coupure à {v}° · bloc de {a} A', sousAppareil: 'Signal Wi-Fi : {q}',
      sousService: 'Sondes, essai, journal, sauvegarde', sousServiceClient: 'Demander de l\'aide au support', versionX: 'Version {v}', majDispoCourt: 'Version {v} disponible',
      zones: 'Zones', commandesRapides: 'Commandes rapides', retourAccueil: 'Retour à l\'accueil du terrarium', entretienCourt: 'Entretien', reprendreCourt: 'Reprendre',
      // l'accueil d'un terrarium, ses onglets, l'animal qui y vit
      bonjour: 'Bonjour', bonsoir: 'Bonsoir', tousTerrariums: 'tous les terrariums', ilFait: 'Il fait',
      souciTitre: '{z} : chauffage coupé',
      entretienTitre: 'Entretien du terrarium', entretienTexte: 'Le chauffage se coupe le temps de nettoyer ou de manipuler ton animal, puis reprend tout seul.',
      dureeMin: '{m} min',
      menuTerrarium: 'Ce terrarium', menuSocle: 'Le socle', menuAppli: 'Application', sousReglagesApp: 'Compte, langue, thème, exports',
      retourMenu: 'Retour aux réglages', retourCourt: 'Retour', anNom: 'Nom du terrarium',
      espGeckoLeopard: 'Gecko léopard', espPythonRoyal: 'Python royal', espPogona: 'Pogona', espGeckoCrete: 'Gecko à crête',
      espSerpentBles: 'Serpent des blés', espAutre: 'Autre animal', espAChoisir: 'Animal à choisir',
      espQui: 'Qui vit dedans ?', espAide: 'L\'animal choisit la photo du terrarium et des températures de départ. Il n\'est gardé que sur cet appareil.',
      espConseil: '{n} : {a}° au point chaud et {b}° en zone fraîche le jour, {c}° et {d}° la nuit.',
      espSansConseil: 'Choisis une espèce pour voir des températures de départ. Pour un autre animal, règle-les selon ses besoins.',
      espAppliquer: 'Appliquer ces températures', espAppliquerTitre: 'Appliquer ces températures ?', espZone: '{z} : {j}° le jour, {n}° la nuit.',
      espAppliquerTexte: 'Elles remplacent les consignes actuelles ; tu pourras les ajuster ensuite.', espAppliquerOk: 'Appliquer',
      attention1: '1 socle demande ton attention', attentionN: '{n} socles demandent ton attention',
      baisser: 'Baisser la consigne de 0,5 degré', monter: 'Monter la consigne de 0,5 degré', periode: 'Période',
      cibleJour: 'Cible de jour · pas de 0,5°', cibleNuit: 'Cible de nuit · pas de 0,5°', jourDeg: 'Jour · {v}°', nuitDeg: 'Nuit · {v}°',
      ensuiteNuit: 'Ensuite : nuit à {h}, rampe de {r} min vers {v}°', ensuiteJour: 'Ensuite : jour à {h}, rampe de {r} min vers {v}°',
      ensuitePlage: 'Ensuite, à {h} : rampe de {r} min vers {v}°',
      lectureSeuleErreur: 'Socle partagé en lecture seule : son titulaire seul peut le régler.', lectureSeuleCourt: 'Lecture seule',
      lectureSeuleAlertes: 'Socle partagé en lecture seule : ses alertes à lui se règlent chez son titulaire. Active les notifications ci-dessus pour être prévenu.',
      accesRetire: 'Accès retiré', partageReglage: 'Partagé avec toi',
      invitationReglage: 'Socle ajouté : tu peux le suivre et le régler.', invitationLecture: 'Socle ajouté : tu peux le suivre et recevoir ses alertes.',
      invitationRefusee: 'Invitation refusée : {m}', invitationAvantServeur: 'Invitation reçue : connecte-toi à ton compte Terrariums (ou crée-le) pour suivre le socle partagé.',
      paLigne: 'Partager un socle', paTitre: 'Partager', paSansServeur: 'Le partage passe par le serveur Terrariums : connecte-toi à ton compte pour inviter quelqu\'un.',
      paAucunSocle: 'Aucun socle rattaché à ton compte : rattache d\'abord un socle pour le partager.', paQuelSocle: 'Socle à partager',
      paAcces: 'Qui y a accès', paInviter: 'Inviter quelqu\'un', paDroits: 'Droits de la personne invitée',
      paLecture: 'Lecture seule', paLectureAide: 'Voit les températures, reçoit les alertes. Ne change rien. Idéal pour un pet-sitter.',
      paReglage: 'Peut régler', paReglageAide: 'Change consignes et horaires. Ne peut ni partager ni retirer le socle.',
      paJusqua: 'Jusqu\'au', paDuree: 'Durée de l\'accès', paSansFin: 'Sans fin', paSansFinMin: 'sans fin',
      paMesTelephones: 'Ajouter un de mes téléphones', paMesTelephonesAide: 'Connecte-toi avec ton compte, rien à partager',
      paToi: 'Toi', paTitulaire: 'Titulaire', paJusquau: 'jusqu\'au {d}', paRetirer: 'Retirer', paInvitationAttente: 'Invitation en attente', paExpire: 'expire le {d}',
      paLienPret: 'Lien prêt pour « {n} »', paLienAide: 'Utilisable une fois, il expire dans 48 h. La personne crée son compte en l\'ouvrant.',
      paLienCode: 'Ce lien contient le code du socle : envoie-le à cette personne seulement.', paLienLib: 'Lien d\'invitation',
      paCopier: 'Copier', paEnvoyer: 'Envoyer', paCreer: 'Créer un lien d\'invitation', paTitreEnvoi: 'Invitation Terrariums', paTexteEnvoi: 'Je partage « {n} » avec toi :',
      paCopie: 'Lien copié.', paCopieImpossible: 'Copie impossible : sélectionne le lien à la main.',
      paRetirerTitre: 'Retirer l\'accès ?', paRetirerTexte: '{n} ne verra plus ce socle et ne recevra plus ses alertes.', paRetire: 'Accès retiré.',
      ciblePlage: 'Consigne de la plage « {p} »', ciblePlages: 'Consigne des plages horaires', modifierPlages: 'Modifier les plages',
      ciblePlagesMessage: 'Les plages horaires fixent les consignes : modifie-les dans Horaires, Plages et saisons.',
      courbe: 'Courbe', avances: 'Réglages avancés',
      alNtfy: 'Alerte envoyée par le socle', alNtfyAide: 'Sujet ntfy privé : elle arrive même application fermée, même sans serveur',
      alAutresAdresses: 'Autre adresse, heartbeat', alAucune: 'Aucune alerte en cours', alUneEnCours: 'Une alerte en cours', alNEnCours: '{n} alertes en cours',
      alEssai: 'Envoyer une alerte de test', alEssaiEnvoye: 'Alerte de test envoyée : elle arrive en quelques secondes sur les téléphones abonnés.',
      alEssaiParti: 'Alerte de test envoyée à {h}', alNtfyFirmware: 'Ce socle doit être mis à jour (version 3.5 ou plus) pour être réglé d\'ici.',
      alNtfy1: 'Installe l\'application gratuite ntfy sur ce téléphone (ou garde la page ouverte).',
      alNtfy2: 'Abonne-toi au sujet {s} : « Ouvrir dans ntfy » le fait pour toi.',
      alNtfyOuvrir: 'Ouvrir dans ntfy', alNtfyCopier: 'Copier le sujet', alNtfyCopie: 'Sujet copié.',
      alNtfyPrive: 'Qui connaît ce sujet peut lire ces alertes : ne le partage qu\'avec qui doit être prévenu.',
      alNtfyAilleurs: 'Le socle envoie ses alertes à {h} (adresse réglée ailleurs).', alNtfyActiver: 'Remplacer',
      alNtfyRemplacer: 'Le socle envoie déjà ses alertes à {h}. Les envoyer plutôt à un sujet ntfy privé ?',
      alNtfyActif: 'Alertes du socle activées : abonne ce téléphone au sujet.', alNtfyCoupe: 'Le socle n\'envoie plus d\'alertes de lui-même.',
      alertesSocleTitre: 'Alertes envoyées par le socle',
      ecranCout: 'Écran et rapport', ecranNuit: 'Écran la nuit', ecranAttenue: 'Atténué', ecranNormal: 'Normal', ecranEteint: 'Éteint',
      zonePrioritaire: 'Zone prioritaire', aucune: 'Aucune', aideZonePrio: 'Quand l\'alimentation ne suffit pas pour tout, la zone prioritaire chauffe deux fois plus souvent.',
      ledEteinte: 'LED de la carte éteinte', rapportActif: 'Rapport quotidien avec les alertes', heureRapport: 'Heure du rapport',
      soleil: 'Jour et nuit au soleil', aideSoleil: 'Le jour commence au lever du soleil et finit à son coucher, calculés pour ta position (une décimale suffit). Le décalage, en minutes, s\'ajoute aux deux.',
      soleilActif: 'Suivre le soleil', latitude: 'Latitude', longitude: 'Longitude', decalageSoleil: 'Décalage (min)',
      sectionsSocle: 'Sections du socle',
      consigneJour: 'Consigne jour (°C)', consigneNuit: 'Consigne nuit (°C)', inchange: 'inchangé', enregistrer: 'Enregistrer',
      arreterAutotune: 'Arrêter l\'apprentissage', autotuneBtn: 'Réapprendre la plaque',
      plaqueAApprendre: 'Plaque pas encore apprise : elle s\'apprend seule à la prochaine montée en température (quelques impulsions, ~5 min).',
      leverDefauts: 'Lever les défauts',
      nomZone: 'Nom de la zone', debutJour: 'Début du jour', debutNuit: 'Début de la nuit', rampe: 'Rampe (min)',
      coupureMax: 'Coupure max (°C)', calibration: 'Calibration (°C)',
      aideCoupure: 'La coupure max est une sécurité absolue : au-dessus, la zone se verrouille en défaut. Elle doit rester au-dessus des deux consignes. Un champ vide reste inchangé.',
      attenteReglages: 'En attente des réglages du socle…', etatZoneCourt: '{t}° · cible {c}°',
      dureeH: '{h} h', dureeJ: '{j} j', ariaCourbes: 'Courbes de température des deux zones', chargement: 'Chargement…',
      nbPoints: '{n} point(s) · trait plein : température, pointillés : consigne', aucunPoint: 'Aucun point sur cette période.',
      aideHistorique: 'Ces courbes viennent du socle, qui garde son propre historique. Au-delà de 24 h, les points que cette application a enregistrés en passant complètent les siens.',
      aideHistoriqueCourt: 'Ces courbes viennent du socle, qui garde son propre historique.',
      exporterCsv: 'Exporter en CSV', vueEntiere: 'Vue entière', zoomAide: 'Molette ou pincement pour zoomer, glisser pour déplacer, double-clic pour revenir.',
      minMaxJour: 'Min / max par jour', date: 'Date',
      exporterMinute: 'Exporter à la minute (CSV)', envoyerPeriode: 'Envoyer cette période au support',
      envoyerPeriodeTitre: 'Envoyer cette période au support ?', envoyerPeriodeTexte: 'Le support verra les courbes de ton socle du {de} au {a}, à la minute. Tu pourras préciser ce qui t\'inquiète dans la conversation (Aide).',
      periodeEnvoyee: 'Période envoyée au support : la conversation est dans Aide.', periodeTexte: 'Période envoyée depuis les courbes : du {de} au {a}.{z}',
      periodeZone: ' {z} : de {min} à {max} °C.',
      legendeChauffe: 'Bandes sous la courbe : tapis alimentés (plus foncé : plus longtemps). Repères : ce qui s\'est passé.',
      cequiTitre: 'Ce qui s\'est passé', cequiVide: 'Rien de particulier sur cette période.', cequiPlus: '… et {n} de plus, plus anciens.',
      evEnLigne: 'De retour en ligne', evHorsLigne: 'Hors ligne', evRedemarrage: 'Redémarrage ({c})', evCoupure: 'Coupure de courant : {d} sans alimentation',
      evPlantage: 'Redémarrage inattendu{c}', evDefaut: '{z} : défaut{d}', evTropChaud: '{z} : trop chaud, sans chauffer', evDerive: '{z} : s\'éloigne de sa consigne',
      evRetabli: '{z} : revenue à la normale', evMaj: 'Mise à jour {v} : {e}', evMajDispo: 'Mise à jour {v} disponible',
      evNotification: 'Notification : « {c} »', evCommande: '{a}, par {q} : {r}',
      quiToi: 'toi', quiAutre: 'un autre compte', quiSupport: 'le support', quiEquipe: 'l\'équipe', quiServeur: 'le serveur',
      cmdAcceptee: 'acceptée', cmdRefusee: 'refusée ({e})', cmdSilence: 'sans réponse du socle',
      majEtapes: { 'en validation': 'en cours de validation', validee: 'installée', 'retour arriere': 'annulée, retour à la version d\'avant', echec: 'échec' },
      actionsCmd: { consigne: 'Consigne changée', zone: 'Réglages d\'une zone changés', globaux: 'Réglages de l\'appareil changés', programme: 'Programmation changée',
        essai: 'Essai de chauffe', redemarrer: 'Redémarrage demandé', maj: 'Mise à jour demandée', vacances: 'Mode vacances', service: 'Accès du support',
        suivi: 'Suivi rapproché', autotune: 'Apprentissage de la plaque', 'effacer-historique': 'Historique effacé', sondes: 'Sondes relues' },
      chargementReglages: 'Chargement des réglages de l\'appareil…', alimentation: 'Alimentation',
      blocAlim: 'Bloc {v} V · {a} A', atelier: 'Atelier',
      alimEnsemble: 'Deux tapis de {w} W ensemble demandent {i} A : ils peuvent chauffer en même temps.',
      alimTourDeRole: 'Deux tapis de {w} W ensemble demandent {i} A : ils chauffent à tour de rôle.',
      aideAlimAtelier: 'Réglée à l\'atelier d\'après le bloc livré. Un bloc changé se déclare dans Service.',
      zonesSimultanees: '{n} zone(s) peuvent chauffer en même temps.', cyclage: 'Cyclage saisonnier',
      aideCyclage: 'Abaisse progressivement les consignes puis les remonte, pour simuler une saison fraîche.',
      cycleActif: 'Cycle saisonnier actif', abaissement: 'Abaissement (°C)', descente: 'Descente (jours)', plateau: 'Plateau (jours)', remontee: 'Remontée (jours)',
      decalageApplique: 'Décalage appliqué en ce moment : {v} °C.', aucunDecalage: 'Aucun décalage appliqué.',
      entretienAppareil: 'Entretien de l\'appareil',
      aideEntretienAppareil: 'Le Wi-Fi du socle et le mot de passe de sa page locale se règlent sur cette page, depuis ton réseau domestique (son adresse est dans « Santé du socle »).',
      redemarrerSocle: 'Redémarrer le socle', effacerHistorique: 'Effacer l\'historique', retirerSocle: 'Retirer ce socle de l\'application',
      sauvegarde: 'Sauvegarde des réglages', aideSauvegarde: 'Un fichier avec les consignes, horaires et réglages de l\'appareil : pour un socle de rechange, ou avant une expérimentation.',
      sur24h: 'Sur 24 heures', chargementStats: 'Chargement des statistiques…', minC: 'min °C', maxC: 'max °C', moyenneC: 'moyenne °C',
      horsPlage: 'du temps hors plage',
      pasAssezHist: 'Pas encore 24 h d\'historique.',
      cumulService: 'Depuis la mise en service : {h} h de chauffe · {k} kWh',
      defautsCompte: 'Défauts depuis le démarrage : sonde {s} · surchauffe {c} · sonde figée {f}', firmware: 'Version {v}',
      sante: 'Santé du socle', signalWifi: 'Signal Wi-Fi', memoireLibre: 'Mémoire libre', plusGrandBloc: 'plus grand bloc {b} Ko',
      dernierRedemarrage: 'Dernier redémarrage', enService: 'En service depuis', majValidation: 'Mise à jour en cours de validation',
      protocole: 'Protocole', sigExcellent: 'excellent', sigBon: 'bon', sigFaible: 'faible', sigTresFaible: 'très faible', inconnu: 'inconnu',
      santeInconnue: 'Ce socle ne publie pas encore son état de santé : mets son firmware à jour pour voir le signal Wi-Fi, la mémoire et les redémarrages.',
      notifications: 'Notifications',
      notifGranted: 'Activées : chaque alerte fait apparaître une notification, même onglet en arrière-plan. Elles ne partent que pendant que l\'application est ouverte — pour être prévenu appareil éteint, configure l\'URL d\'alerte du socle.',
      notifDenied: 'Refusées pour ce site. C\'est un réglage du navigateur, à rouvrir depuis lui.',
      notifIndispo: 'Indisponibles ici : le navigateur ne les propose qu\'en HTTPS.',
      notifIos: 'Sur iPhone, ajoute d\'abord l\'application à l\'écran d\'accueil (Partager), puis ouvre-la de là.',
      notifDefault: 'Une alerte peut faire apparaître une notification pendant que l\'application est ouverte.',
      activerNotifs: 'Activer les notifications', notifsIndispoPage: 'Notifications indisponibles sur cette page.',
      notifsActivees: 'Notifications activées.', notifsRefusees: 'Notifications refusées.', notifsIndispo2: 'Notifications indisponibles : {m}',
      wssRequis: 'L\'adresse doit commencer par wss:// — sans chiffrement, tes codes d\'appairage circuleraient en clair.',
      serveurIntrouvable: 'Pas de serveur Terrariums à cette adresse. Pour un broker MQTT, son adresse commence par wss://.',
      serveurSansComptes: 'Ce serveur n\'ouvre pas de comptes par e-mail : donne son adresse wss://…/mqtt, ton identifiant et ton mot de passe.',
      compteServeur: 'Serveur {h}', emailInvalide: 'Adresse e-mail invalide.', code6: 'Le code a six chiffres.',
      codeEnvoye: 'Code envoyé à {e}, valable 10 minutes. Pense à regarder dans les indésirables.', nouveauCodeEnvoye: 'Nouveau code envoyé.',
      codeCompteRefuse: 'Code incorrect ou expiré.', tropDeDemandes: 'Trop de demandes : réessaie dans un quart d\'heure.',
      cleAccesRefusee: 'Clé d\'accès refusée : {m}', cleAccesAnnulee: 'Clé d\'accès annulée.',
      proposerCle: 'La prochaine fois, connecte-toi sans code : crée une clé d\'accès sur cet appareil.', creerCle: 'Créer',
      supportDemande: 'Le support demande l\'accès à {s}.', voirDemande: 'Voir',
      cleCreee: 'Clé d\'accès créée : la prochaine connexion se fera d\'un geste.', cleImpossible: 'Clé d\'accès non créée : {m}',
      sessionExpiree: 'Ta session a expiré : reconnecte-toi.', monCompte: 'Mon compte', clesAcces: 'Clés d\'accès',
      aucuneCle: 'Aucune clé d\'accès : la connexion se fait par un code envoyé par e-mail.', ajouterCle: 'Ajouter une clé sur cet appareil',
      cleCreeeLe: 'créée le {d}', cleUtiliseeLe: 'dernière connexion le {d}', retirerCle: 'Retirer', cleRetiree: 'Clé d\'accès retirée.',
      mesDonnees: 'Mes données', exporterDonnees: 'Exporter mes données', aideExportDonnees: 'Tout ce que le serveur garde de ton compte, dans un fichier JSON.',
      supprimerCompte: 'Supprimer mon compte', aideSuppression: 'Efface le compte, ses sessions et ses clés d\'accès. L\'historique d\'un socle qui n\'a plus d\'autre propriétaire est effacé aussi. Les socles continuent de chauffer.',
      recopierEmail: 'Pour confirmer, recopie {e}', compteSupprime: 'Compte supprimé.', confirmationDifferente: 'Recopie exactement {e}.',
      seDeconnecter: 'Se déconnecter', deconnecte: 'Déconnecté.', compteSans: 'Compte {e} · serveur {h}',
      cettAppareil: 'cet appareil', cleAcces1: 'Clé d\'accès',
      testEnCours: 'Test de connexion…', testOk: 'Connexion réussie en {ms} ms.', testKo: 'Connexion impossible : {m}',
      oublierBrokerQ: 'Oublier ce broker ?', oublierBrokerTexte: 'Les socles enregistrés seront conservés.', oublier: 'Oublier',
      idManquant: 'Identifiant manquant.', jeton24: 'Le code d\'appairage fait 24 caractères.', dejaEnregistre: 'Ce socle est déjà enregistré.',
      idInvalide: 'Identifiant invalide (exemple : terraA1B2C3).', codeVerifie: 'Socle ajouté, code vérifié.',
      codeRefuse: 'Code refusé par le socle : recopie-le depuis son écran.', codeNonVerifie: 'Socle ajouté ; code non vérifié ({m}).',
      socleAjoute: 'Socle ajouté.', socleRetire: 'Socle retiré.', annuler: 'Annuler', cancel: 'Annuler',
      redemarrerQ: 'Redémarrer le socle ?', redemarrerTexte: 'La régulation reprend toute seule au démarrage.', redemarrer: 'Redémarrer',
      effacerHistQ: 'Effacer l\'historique de ce socle ?', effacerHistTexte: 'Les courbes repartent de zéro, y compris les points enregistrés par cette application.',
      effacer: 'Effacer', histEfface: 'Historique effacé.', reglagesEnregistres: 'Réglages enregistrés.',
      horaireInvalide: 'Horaire invalide : « {v} », attendu HH:MM.', enregistreZones: 'Enregistré : {n} zone(s) simultanée(s).',
      commandeAcceptee: 'Commande acceptée.',
      hlTitre: 'Le socle ne répond plus', hlTexteMax: 'Il continue de réguler seul : programmation, consignes et coupure de sécurité à {m} restent actives.',
      hlTexte: 'Il continue de réguler seul : programmation, consignes et coupure de sécurité restent actives.', hlDate: 'Ce que tu vois date de {h}.',
      hlEtape1: 'L\'écran du socle est-il allumé ?', hlEtape2: 'Le Wi-Fi de la maison marche-t-il sur ton téléphone ?',
      hlEtape3: 'Débranche le socle 10 secondes, puis rebranche-le.', hlPrevenu: 'On te prévient dès qu\'il revient.',
      hlRecherche: 'Recherche du socle…', hlRechercheBouton: 'Recherche…', hlToujoursRien: 'Toujours rien à {h}. Le socle chauffe quand même ; on te prévient dès qu\'il revient.',
      hlPageLocale: 'Page locale', horsLigneDepuis: 'hors ligne depuis {h}', releveA: 'Relevé à {h}', hierA: 'hier {h}',
      reglableAuRetour: 'Réglable au retour du socle', socleRevenu: '{nom} répond de nouveau.',
      envoiEnCours: 'Envoi au socle…', envoiEnAttente: 'Pas de réseau · envoi en attente', envoiAnnule: 'Envoi annulé.',
      envoiReparti: 'Réseau revenu : envoi de ce qui attendait.', socleMuet: 'Le socle n\'a pas répondu',
      quitterEntretien: 'Quitter l\'entretien',
      qrIndispo: 'Lecture de QR indisponible sur ce navigateur.', viserQr: 'Vise le QR code collé sous le socle, ou celui affiché sur son écran.',
      aucunQr: 'Aucun QR détecté.', qrNonReconnu: 'QR non reconnu.', codeLu: 'Étiquette lue.', cameraIndispo: 'Caméra indisponible : {m}',
      nouvelleVersion: 'Nouvelle version de l\'application disponible.', recharger: 'Recharger',
      installer: 'Installer l\'application', installIos: 'Sur iPhone et iPad : bouton Partager, puis « Sur l\'écran d\'accueil ».', installee: 'Application installée.',
      exporter: 'Exporter', importInvalide: 'Fichier non reconnu.',
      telechargementIndispo: 'Téléchargement indisponible ici.',
      fermer: 'Fermer',
      versionDev: 'version de développement',
      // verrouillage
      verrouillee: 'verrouillée', cryptoIndispo: 'Chiffrement indisponible dans ce navigateur (il faut HTTPS).',
      codeFaux: 'Code incorrect.', codeFauxAttente: 'Code incorrect — nouvel essai dans {s} s.',
      definirCode: 'Code de verrouillage', aideCode: 'Au moins 4 caractères. Il chiffre tes identifiants de connexion et les codes d\'appairage sur cet appareil ; il ne peut pas être retrouvé.',
      nouveauCode: 'Nouveau code', confirmerCode: 'Confirme le code', codeTropCourt: '4 caractères au minimum.', codesDifferents: 'Les deux codes ne sont pas identiques.',
      codeDefini: 'Code défini : la configuration est chiffrée.', codeImpossible: 'Impossible de chiffrer : {m}', codeRetire: 'Code retiré : la configuration est de nouveau en clair.',
      retirerCodeQ: 'Retirer le code de verrouillage ?', retirerCodeTexte: 'Les codes d\'appairage et tes identifiants de connexion seront stockés en clair sur cet appareil.', retirer: 'Retirer',
      effacerToutQ: 'Tout effacer ?', effacerToutTexte: 'La connexion, les socles et l\'historique local disparaissent de cet appareil. Les socles continuent de chauffer ; leurs codes d\'appairage sont sur leur étiquette.', effacerTout: 'Tout effacer',
      // mise à jour du firmware
      majTitre: 'Mise à jour du socle', majInconnue: 'Version {v}. La version publiée n\'est pas connue ici (application hors ligne ou de développement).',
      majAJour: 'Version {v} : à jour.', majDisponible: 'Version {v} disponible (installée : {a}). Le socle la télécharge lui-même, signature vérifiée, et revient en arrière seul si elle plante avant validation.',
      majInstaller: 'Mettre à jour vers {v}', majQ: 'Mettre à jour vers {v} ?', majTexte: 'Le chauffage continue pendant le téléchargement, puis s\'arrête quelques secondes, le temps de vérifier l\'image et de redémarrer. Ne coupe pas l\'alimentation du socle.', majTexteAncien: 'Le chauffage est coupé le temps de l\'écriture (moins d\'une minute), puis le socle redémarre. Ne coupe pas son alimentation.', majOk: 'Mettre à jour',
      majLancee: 'Téléchargement lancé sur le socle.', majRefusee: 'Mise à jour refusée : {m}', majTelechargement: 'Téléchargement en cours : {p} %', majRedemarre: 'Image écrite, le socle redémarre.',
      majErreur: 'Mise à jour en échec : {m}', interfaceLocale: 'interface locale (sur le même réseau)',
      majEtape_en_validation: 'en validation', majEtape_validee: 'validée', majEtape_retour_arriere: 'retour arrière', majEtape_echec: 'échec',
      // mises à jour automatiques (F15)
      majAutoTitre: 'Mises à jour automatiques', majAutoActive: 'Installer seul les nouvelles versions, la nuit',
      majAutoAide: 'Chaque jour, le socle regarde si une version est publiée. Il l\'installe seul dans la plage choisie, jamais pendant un défaut, un apprentissage de la plaque, un essai, un entretien ou un accès support, et seulement si elle est signée. Il prévient avant et revient seul en arrière si elle plante.',
      majPlageDe: 'De (HH:MM)', majPlageA: 'À (HH:MM)', majPlageInvalide: 'Plage : deux heures différentes, au format HH:MM.',
      majAutoDispo: 'Version {v} disponible.', majAutoSecurite: 'Correctif de sécurité.', majAutoPubliee: 'Dernière version publiée : {v}.',
      majAutoReporteeJusqua: 'Reportées jusqu\'au {d}.', majAutoVerifiee: 'Vérifié le {d}.', majAutoErreurVerif: 'Dernière vérification en échec : {m}.',
      majAutoReporter: 'Reporter de 7 jours', majAutoAnnulerReport: 'Annuler le report', majAutoVerifier: 'Vérifier maintenant',
      majAutoEnregistre: 'Mises à jour automatiques enregistrées.', majAutoReporteMsg: 'Mises à jour reportées de 7 jours.',
      majAutoReportAnnule: 'Report annulé.', majAutoVerifMsg: 'Vérification demandée au socle.',
      majAutoAttente_prete: 'Installation en cours.', majAutoAttente_a_jour: 'Socle à jour.',
      majAutoAttente_a_verifier: 'Pas encore vérifié depuis le démarrage du socle.',
      majAutoAttente_refusee: 'Cette version est revenue en arrière sur ce socle : elle ne s\'installera plus seule.',
      majAutoAttente_desactivee: 'Désactivées : l\'installation se lance ici, à la main.',
      majAutoAttente_non_signee: 'Ce socle n\'installe pas ses mises à jour tout seul : lance la mise à jour ici.',
      majAutoAttente_echecs: 'Trois tentatives ratées : la mise à jour se lance ici, à la main.',
      majAutoAttente_heure: 'En attente de l\'heure (réseau).', majAutoAttente_reportee: 'Reportées.',
      majAutoAttente_pause: 'Déploiement suspendu par le fabricant.',
      majAutoAttente_deploiement: 'Déploiement progressif : ce socle n\'est pas encore servi.',
      majAutoAttente_tentee: 'Déjà tentée cette nuit, nouvel essai la nuit prochaine.',
      majAutoAttente_plage: 'Prévue la nuit, entre {de} et {a}.', majAutoAttente_hors_ligne: 'Socle hors ligne.',
      majAutoAttente_demarrage: 'Socle démarré depuis moins de 10 min.', majAutoAttente_validation: 'L\'image actuelle attend encore sa validation.',
      majAutoAttente_defaut: 'En attente : une zone est en défaut.', majAutoAttente_autotune: 'En attente : apprentissage de la plaque en cours.',
      majAutoAttente_essai: 'En attente : essai en cours.', majAutoAttente_entretien: 'En attente : entretien en cours.',
      majAutoAttente_support: 'En attente : accès support ouvert.', majAutoAttente_sans_manifeste: 'Cette version du socle ne cherche pas de mises à jour.',
      // serveur
      serveur: 'Serveur', serveurAbsent: 'aucun serveur Terrariums derrière ce broker', socleRattache: 'Socle rattaché à ton compte sur le serveur.',
      rattachementRefuse: 'Rattachement refusé par le serveur : {m}', reessayer: 'Réessayer',
      pushTexte: 'Le serveur peut prévenir ce téléphone même application fermée : défaut, retour à la normale, socle disparu, mise à jour en échec.',
      activerPush: 'Activer les notifications du serveur', pushActif: 'notifications du serveur actives', pushActifTexte: 'Ce téléphone est prévenu même application fermée.',
      pushActive: 'Notifications du serveur activées sur cet appareil.', pushRefuse: 'Impossible d\'activer : {m}', pushIndispo: 'notifications push indisponibles ici',
      // installation d'un socle
      etapeSur: 'Étape {n} sur 3', instTermine: 'Terminé', installerSocle: 'Installer un socle',
      etiquetteLue: 'Étiquette lue : socle {id}.',
      instRefTitre: 'Recopie l\'étiquette', instRefTexte: 'Elle est sous le socle et sur la boîte, sous le QR. L\'écran du socle affiche aussi sa référence et son code.',
      instRefLueTitre: 'Socle trouvé', instRefLueTexte: 'La référence et le code viennent de l\'étiquette : vérifie que c\'est bien ce socle, puis continue.', etiquetteAvantServeur: 'Étiquette du socle {id} lue : connecte-toi d\'abord à ton serveur, l\'installation suivra.',
      suiviWifi: 'Wi-Fi rejoint', suiviServeur: 'Serveur joint', suiviHeure: 'Heure réglée', suiviCode: 'Code vérifié', suiviCompte: 'Socle relié à ton compte',
      suiviAttente: 'en attente…', suiviHeureSans: 'pas encore : le socle continue sans',
      instJour: 'Jour', instNuit: 'Nuit', instZoneNom: 'Nom de la zone {n}', instJourZone: 'Consigne de jour, {z}', instNuitZone: 'Consigne de nuit, {z}',
      instHorairesFixes: 'Jour {j} · nuit {n} · rampe {r} min', instHorairesSoleil: 'Le jour suit le lever et le coucher du soleil à cette position ; un degré près suffit.',
      instSecurite: 'La nuit reste sous le jour, et tout se coupe à {max}°.', instPositionRequise: 'Pour suivre le soleil, donne la latitude et la longitude.',
      instValeurInvalide: 'Consigne invalide : « {v} ».', instResume: '{id} · jour {j}, nuit {n}', instResumeSoleil: '{id} · au rythme du soleil',
      instCourbe: 'Températures depuis le début de l\'installation : {zones}.', instCourbeVide: 'La courbe se dessine au fil des mesures.',
      ilYaMin: 'il y a {m} min', ilYaS: 'il y a {s} s', maintenant: 'maintenant', instAlertesActives: 'Alertes activées', instActiverAlertes: 'Activer les alertes',
      instPlusTard: 'Le socle reste dans ta liste : il s\'y montrera en ligne dès qu\'il aura rejoint le Wi-Fi.',
      instHorsLigne: 'Le socle ne répond pas : réglages non envoyés. Réessaie quand il est en ligne.',
      // réglages de l'application
      reglagesApp: 'Réglages de l\'application', reglagesTitre: 'Réglages', tonCompte: 'Ton compte',
      rgSocles: 'Socles', rgAffichage: 'Affichage', rgDonnees: 'Données', rgConnexion: 'Connexion', rgSecurite: 'Sécurité', rgAide: 'Aide',
      organiserSocles: 'Organiser mes socles', theme: 'Thème', themeClair: 'Clair', themeSombre: 'Sombre', themeAuto: 'Auto',
      lienTransfert: 'Importer, exporter, copier des réglages', lienExports: 'Carnet PDF et mesures en CSV',
      serveurLib: 'Serveur', changerServeur: 'Changer',
      codeVerrou: 'Code de verrouillage', codeActifLib: 'Actif : il est demandé à l\'ouverture', codeInactifLib: 'Aucun',
      definirCodeLib: 'Définir', retirerCodeLib: 'Retirer', verrouillerApres: 'Verrouiller après', verrouillerMaintenant: 'Verrouiller maintenant',
      aiTitre: 'Aide', aiChercher: 'Rechercher dans l\'aide', aiExemple: 'Une question ? Par ex. « sonde »',
      aiFaq: 'Questions fréquentes', aiNotice: 'Tout le guide', aiSupport: 'Demander de l\'aide',
      aiIndexAbsent: 'La recherche n\'est pas disponible ici : ouvre le guide.', aiRien: 'Rien sur « {q} » dans le guide.',
      aiFaqTour: 'Pourquoi une zone « attend son tour » ?',
      aiFaqTourR: 'Le bloc d\'alimentation ne peut pas alimenter les deux tapis en même temps : le socle les chauffe à tour de rôle, la zone prioritaire d\'abord (rubrique Sécurité).',
      aiFaqInternet: 'Le socle chauffe-t-il sans Internet ?',
      aiFaqInternetR: 'Oui. Il régule et protège tout seul. Sans réseau, seuls l\'application à distance et les alertes s\'arrêtent ; il garde son historique, et ses alertes en attente partent au retour.',
      aiFaqCoupure: 'Et après une coupure de courant ?',
      aiFaqCoupureR: 'Il redémarre seul avec tes réglages, reprend l\'heure sur Internet, et note la coupure dans son journal.',
      aiFaqDefaut: 'Une zone affiche un défaut : que faire ?',
      aiFaqDefautR: 'Le chauffage de cette zone est coupé, l\'autre continue. Vérifie que la sonde est branchée et posée à sa place, puis touche « Lever les défauts ». Si le défaut revient, demande de l\'aide dans Service.',
      aiFaqMuet: 'Mon socle ne répond plus.',
      aiFaqMuetR: 'Vérifie qu\'il est alimenté et que le Wi-Fi de la maison marche. Il continue de chauffer en attendant. Après un changement de box, il rouvre son réseau « terrarium-config-… » au bout de trois minutes : rejoins-le et choisis le nouveau Wi-Fi.',
      aiFaqSupport: 'Que voit le support quand je l\'autorise ?',
      aiFaqSupportR: 'Pendant la durée accordée (24 h), il voit l\'état et les réglages du socle, et peut les régler, le tester ou le mettre à jour. Tu fermes l\'accès quand tu veux, dans Service.',
      aideNotice: 'Aide', installerAppli: 'Installer l\'application', conditionsLib: 'Conditions et confidentialité', mentionsLib: 'Mentions légales',
      toutEffacerTel: 'Tout effacer sur ce téléphone', toutEffacerAide: 'Socles enregistrés, historique local et réglages de l\'appli. Tes socles continuent de chauffer.',
      // organiser (U9)
      orgTitre: 'Organiser', orgOrdreNoms: 'Ordre et noms', orgGroupe: 'Groupe « {g} » · ordre et noms', orgSansGroupe: 'Sans groupe · ordre et noms',
      orgNomSocle: 'Nom de {n}', orgMonter: 'Monter {n}', orgDescendre: 'Descendre {n}', orgNouveauGroupe: 'Nouveau groupe',
      orgNomGroupe: 'Nom du groupe', orgGroupeN: 'Groupe {n}', orgSupprimerGroupe: 'Supprimer le groupe {g}', orgGroupeVide: 'Groupe vide : monte ou descends un socle pour l\'y mettre.',
      orgVueCompacte: 'Vue compacte', orgVueCompacteAide: 'Une ligne par socle, pour les éleveurs', orgApercu: 'Aperçu de la vue compacte',
      orgActions: 'Actions groupées', orgEntretien: 'Entretien 30 min', orgLever: 'Lever les défauts',
      orgCocher: 'Coche au moins un socle en ligne.', orgEnvoi: 'Envoi à {n} socle(s)…',
      orgConfirme1: 'Envoyé au socle, confirmé.', orgConfirmeN: 'Envoyé aux {n} socles, confirmé par les {n}.',
      orgPartiel: 'Confirmé par {k} sur {n}. Sans réponse : {noms}.', orgHorsLigne: '{n} · hors ligne',
      verrouJamais: 'jamais (au lancement)', orgGroupeExiste: 'Un groupe porte déjà ce nom.', langueLib: 'Langue',
      // copier, exporter, importer des réglages (U18, U19)
      trTitre: 'Copier des réglages', trDe: 'De', trVers: 'Vers', trQuoi: 'Ce qui est copié',
      trCat_consignes: 'Consignes', trCat_horaires: 'Horaires et rampe', trCat_alertes: 'Alertes',
      trCeQuiChange: 'Ce qui change sur « {n} »', trReglage: 'Réglage', trAvant: 'Avant', trApres: 'Après',
      trInchangeeDefaut: 'Inchangée, en défaut', trNoteDefaut: '« {n} » garde « {z} » telle quelle tant que sa sonde est en défaut.',
      trAppliquer: 'Appliquer à « {n} »', trApplique: 'Appliqué à « {n} »', trAnnule: 'Réglages d\'avant remis sur « {n} ».',
      trRien: 'Rien à changer : « {n} » a déjà ces réglages.', trMemeSocle: 'Choisis deux socles différents.',
      trChargement: 'Lecture des réglages…', trMuet: '« {n} » ne répond pas : ses réglages ne peuvent pas être lus.',
      trRienCoche: 'Coche au moins une famille de réglages.', trEchec: 'Arrêté : {m}', trEnvoi: 'Envoi à « {n} »…',
      trFichier: 'Fichier de réglages', trExporter: 'Exporter', trExporterAide: 'Les réglages de « {n} », chiffrés par un mot de passe',
      trImporter: 'Importer', trImporterAide: 'Aperçu avant/après, comme ci-dessus', trChoisir: 'Choisir', trFichierDe: 'Fichier « {f} »',
      trExportTitre: 'Protéger le fichier', trExportTexte: 'Choisis un mot de passe : il sera demandé à l\'import. Personne ne peut le retrouver.',
      trImportTitre: 'Fichier protégé', trImportTexte: 'Le mot de passe de « {f} ».', trMdp: 'Mot de passe', trMdpConfirme: 'Confirme-le',
      trMdpCourt: 'Six caractères au moins.', trMdpDifferents: 'Les deux mots de passe diffèrent.', trMdpFaux: 'Mot de passe incorrect, ou fichier abîmé.',
      trValider: 'Valider', trExporte: 'Fichier de réglages enregistré.', trCopierLien: 'Copier, exporter ou importer…',
      trJour: 'jour', trNuit: 'nuit', trCoupure: 'coupure de sécurité', trDebutJour: 'début du jour', trDebutNuit: 'début de la nuit',
      trRampe: 'rampe', trDeriveSeuil: 'alerte de dérive', trDeriveMin: 'dérive tolérée', trInefficaceMin: 'chauffe sans effet après',
      trInefficaceDelta: 'chauffe sans effet, écart', trChuteSeuil: 'chute brutale', trChuteSecondes: 'chute brutale en',
      trSoleil: 'au rythme du soleil', trSoleilDecalage: 'décalage sur le soleil', trRapport: 'rapport quotidien', trRapportHeure: 'heure du rapport',
      trOui: 'oui', trNon: 'non',
      // carnet PDF et mesures CSV (F16, F17)
      exTitre: 'Exports', exCarnet: 'Carnet du mois', exCarnetAide: 'PDF · courbes, alertes, consommation', exMoisCourant: '{m}, en cours',
      exCreerPdf: 'Créer le PDF', exCreation: 'Création du carnet…', exPdfPret: 'Carnet {m} prêt · {n} pages', exPartager: 'Partager', exEnregistrer: 'Enregistrer',
      exMesures: 'Toutes les mesures', exMesuresFines: 'CSV · une ligne toutes les 5 min', exMesuresJour: 'CSV · une ligne par jour (résumés du socle)',
      ex30: '30 jours', exAn: 'Un an', exExporterCsv: 'Exporter le CSV', exLecture: 'Lecture des mesures… {p} %', exCsvPret: '{n} lignes prêtes',
      exSocle: 'Socle', exLienCourbes: 'Carnet PDF et exports', exAucunSocle: 'Aucun socle enregistré.', exErreur: 'Export interrompu : {m}',
      exMuet: '« {n} » ne répond pas : ses mesures ne peuvent pas être lues.', exSansMesure: 'Aucune mesure sur cette période.',
      exMail: 'Carnet par e-mail', exMailAide: 'Le 1er de chaque mois', exMailActif: 'Envoyé à {e}. Prochain carnet : le {d}.',
      exMailActive: 'Carnet par e-mail activé : le premier arrivera le {d}.', exMailEnvoye: 'Carnet {m} envoyé à {e} ; les suivants arriveront le 1er de chaque mois.',
      exMailPasEnvoye: 'Carnet par e-mail activé, mais le premier n\'est pas parti ; le suivant partira à la date prévue.', exMailCoupe: 'Carnet par e-mail arrêté.',
      exMailSansEmail: 'Ce compte n\'a pas d\'adresse e-mail : le carnet ne peut pas lui être envoyé.',
      exMailSansSocle: 'Aucun socle n\'est rattaché à ce compte : le carnet n\'aurait rien à dire.', exMailErreur: 'Carnet par e-mail : {m}',
      // contenu du carnet
      cnTitre: 'Carnet {m}', cnPeriode: '{n} · du 1er au {j} {m}{c}', cnEnCours: ' (en cours)', cnCree: 'Créé le {d}',
      cnTemperatures: 'Températures : min {a} · moyenne {b} · max {c}', cnConsignes: 'Consignes actuelles : jour {j} · nuit {n} · coupure {m}',
      cnChauffe: 'Chauffe : {h} h · {k} kWh', cnDefauts: 'Jours avec un défaut : {n}',
      cnTotal: 'Consommation du mois : {k} kWh', cnJoursReleves: 'Jours résumés : {n} sur {t}',
      cnAucunResume: 'Aucun résumé pour ce mois : le socle les garde un an, à partir de sa mise en service.',
      cnCourbes: 'Températures, jour par jour', cnCourbesAide: 'Bande : du minimum au maximum de la journée ; trait : la moyenne ; pointillés : les consignes actuelles.',
      cnConso: 'Consommation, jour par jour', cnConsoAide: 'Énergie des tapis, en kWh ; la journée en cours est en clair.', cnKwh: 'kWh',
      cnJournal: 'Alertes et événements', cnJournalVide: 'Aucune alerte ce mois-ci dans le journal du socle.',
      cnJournalDepuis: 'Le journal du socle remonte au {d} : ce qui précède n\'y est plus.', cnTableau: 'Jour par jour',
      cnDate: 'Date', cnMin: 'min', cnMoy: 'moy.', cnMax: 'max', cnHeures: 'Chauffe', cnDefautsCourt: 'Défauts', cnPied: 'Terrariums · {n} · {m}', cnPage: 'page {p} / {t}',
      // programmation : maintenant, plages horaires, saisons, préchauffage, vacances
      progMaintenant: 'Maintenant', progJour: 'Jour', progNuit: 'Nuit', progEt: ' et ', progCibles: 'Cibles {c} jusqu\'à {h}',
      progFriseBout: '{p} jusqu\'à {h}', progRampe: 'Rampe de {m} min à chaque changement.',
      progPlagesSaisons: 'Plages et saisons', progVacances: 'Mode vacances', progNPlages: '{n} plages', progJourNuit: 'Jour et nuit',
      progNon: 'Non', progVacancesDu: 'Du {a} au {b}', progVacancesEnCours: 'En cours, jusqu\'au {b}',
      progPlagesDecident: 'Plages horaires actives : ce sont elles qui fixent les heures et les consignes. Les réglages jour et nuit ci-dessous reprendront si tu les coupes.',
      plTitre: 'Plages et saisons', vacTitre: 'Mode vacances', retourProgrammation: 'Retour aux horaires', plApercu: 'Aperçu de la journée',
      plActives: 'Plages horaires', plActivesAide: 'Jusqu\'à 4 moments par jour, au lieu du seul jour et nuit', plDuJour: 'Plages de la journée · {n} sur 4',
      plJeuAria: 'Jours modifiés', plSemaine: 'Semaine', plWeekend: 'Week-end', plDebut: 'Début', plNom: 'Nom',
      plPlageN: 'Plage {n}', plNouvelle: 'Nouvelle plage', plModifier: 'Plage « {p} »', plConsigneZone: '{z} (°C)', plRetirerCourt: 'Retirer',
      plPourSemaine: 'Du lundi au vendredi.', plPourWeekend: 'Le samedi et le dimanche.',
      plAjouter: 'Ajouter une plage', plJours: 'Jours', plTous: 'Tous les jours', plSemaineWeekend: 'Semaine, week-end',
      plAideZones: '{a} · {b}. Chaque plage dure jusqu\'au début de la suivante ; la plus fraîche compte comme la nuit.',
      plAideCoupees: 'Plages coupées : le jour et la nuit des zones s\'appliquent. Prépare tes plages, puis active-les.',
      plWeekendActif: 'Week-end à part : ses plages se règlent séparément.', plTousLesJours: 'Les mêmes plages tous les jours.',
      plEnregistre: 'Plages enregistrées.', plActivees: 'Plages horaires activées.',
      plCoupees: 'Plages horaires coupées : retour au jour et nuit.', plConsigneIllisible: 'Une consigne est illisible : écris un nombre, par exemple 28,5.',
      plIllisible: 'Le programme du socle n\'a pas pu être lu : {m}', plSaisons: 'Saisons', plSuivre: 'Suivre les saisons',
      plSuivreAide: 'Passage progressif, sur {n} jours', plEte: 'Été', plEteAide: 'Les consignes telles que réglées', plHiver: 'Hiver · du {a} au {b}',
      plHiverAide: '{d}° de moins, journées raccourcies de {r}', plUneHeure: '1 h', plHeures: '{n} h', plMinutes: '{n} min',
      plExemple: 'Le {j} : {m}.', plExPic: '{p} à {c}° au lieu de {c0}°', plExJour: 'journée de {a} à {b}',
      plRienEnHiver: 'Le {j} : rien ne change, l\'hiver est réglé à zéro.', plRegler: 'Régler l\'hiver', plHiverDebut: 'Début de l\'hiver',
      plHiverFin: 'Fin de l\'hiver', plJour: 'Jour', plMois: 'Mois', plHiverDecalage: 'Baisse (°C)', plHiverRaccourci: 'Journées plus courtes (min)',
      plTransition: 'Transition (jours)', plHiverEnregistre: 'Hiver enregistré.', plSaisonsSuivies: 'Saisons suivies.',
      plSaisonsCoupees: 'Saisons coupées : les consignes restent celles de l\'été.', plPrechauffage: 'Préchauffage',
      plPreLib: 'Être à température à l\'heure', plPreAide: 'Le socle apprend le temps que chaque zone met à monter, et commence plus tôt',
      plPreActif: 'Préchauffage activé.', plPreCoupe: 'Préchauffage coupé.', plMontee: 'Montée apprise : {a} {va}°/h · {b} {vb}°/h.',
      vacIntro: 'Pendant ton absence, le socle garde ses consignes et te prévient au moindre écart, plus tôt que d\'habitude.',
      vacDepart: 'Départ', vacRetour: 'Retour', vacConsignes: 'Consignes pendant l\'absence', vacHabituelles: 'Consignes habituelles',
      vacHabituellesAide: 'Rien ne change pour l\'animal', vacPlusBas: 'Un peu plus bas, 2° de moins', vacPlusBasAide: 'Pour un animal qui jeûne pendant ce temps',
      vacAlertes: 'Alertes plus tôt', vacAlertesAide: 'Dès 2° d\'écart avec la consigne',
      vacProgrammer: 'Programmer du {a} au {b}', vacProgrammerSeul: 'Programmer les vacances', vacDatesIllisibles: 'Choisis les dates de départ et de retour.',
      vacRetourAvant: 'Le retour doit suivre le départ.', vacRefusees: 'Les vacances n\'ont pas été enregistrées : réessaie.',
      vacProgrammees: 'Vacances programmées', vacEnCours: 'Vacances en cours', vacResume: 'Du {a} au {b}. {c}. L\'accueil du socle affiche un bandeau « Vacances » pendant ce temps.',
      vacResumeHabituelles: 'Consignes habituelles', vacResumeBas: 'Consignes {d}° plus bas',
      vacRevenir: 'Terminé', vacAnnuler: 'Annuler les vacances', vacFaites: 'Vacances programmées.', vacAnnulees: 'Vacances annulées.',
      orgVacances: 'Vacances…', orgVacancesTitre1: 'Vacances pour 1 socle', orgVacancesTitre: 'Vacances pour {n} socles',
      orgVacancesAide: 'Les mêmes dates et les mêmes choix pour chaque socle coché. Un socle trop ancien pour le mode vacances est signalé.',
      vacFirmware: 'Ce socle ne connaît pas encore le mode vacances : installe sa dernière version (Réglages, « Mises à jour »).', vacBadge: 'Vacances'
    }
  };

  // Les autres langues sont des modules à part (textes.en.js), importés au
  // démarrage seulement quand elles servent. La démonstration, un fichier
  // unique ouvert sans serveur, les fournit d'avance (TEXTES_EN).
  const fournis = /** @type {any} */ (window).TEXTES_EN;
  if (fournis) TEXTES.en = fournis;
  /** @param {string} l */
  function chargerTextes(l) {
    // Échec (hors ligne, fichier absent du cache) : le français sert de repli, clé par clé.
    return import('./textes.' + l + '.js').then(m => { TEXTES[l] = m.default; }, () => { TEXTES[l] = { page: {} }; });
  }

  let langue = 'fr';
  function choisirLangue() {
    let choix = null;
    try { choix = localStorage.getItem(CLE_LANGUE); } catch (e) { /* stockage indisponible */ }
    if (choix !== 'fr' && choix !== 'en') {
      const nav = (typeof navigator !== 'undefined' && (navigator.language || '')) || 'fr';
      choix = /^en\b/i.test(nav) ? 'en' : 'fr';
    }
    langue = choix;
    document.documentElement.lang = langue;
  }
  /** @param {string} cle @param {Record<string, string|number>=} p */
  function t(cle, p) {
    const d = TEXTES[langue];                     // chargée avant le démarrage (repli : { page: {} })
    let s = d[cle] !== undefined ? d[cle] : TEXTES.fr[cle];     // toute clé existe en français : outils/recoins/textes.test.js
    if (p) Object.keys(p).forEach(k => { s = s.split('{' + k + '}').join(String(p[k])); });
    return s;
  }
  // Les textes statiques de la page portent data-i18n : on les traduit une fois.
  // Une langue autre que le français a toujours sa table « page » (textes.<l>.js,
  // ou { page: {} } si le module n'a pas pu se charger) ; les éléments sont
  // choisis par leur attribut, qui est donc là.
  function traduirePage() {
    if (langue === 'fr') return;
    const page = TEXTES[langue].page;
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const v = page[el.getAttribute('data-i18n')];
      if (v !== undefined) el.textContent = v;
    });
    document.querySelectorAll('[data-i18n-aria]').forEach(el => {
      const v = page[el.getAttribute('data-i18n-aria')];
      if (v !== undefined) el.setAttribute('aria-label', v);
    });
    document.querySelectorAll('[data-i18n-ph]').forEach(el => {
      const v = page[el.getAttribute('data-i18n-ph')];
      if (v !== undefined) el.setAttribute('placeholder', v);
    });
    // Les pages statiques existent en deux langues : aide.html / aide.en.html,
    // etc. Un hébergeur qui réécrit les liens en « jolies URL » (/aide) est
    // accepté aussi.
    document.querySelectorAll('a[href]').forEach(a => {
      const m = /^\/?(aide|mentions-legales|confidentialite)(?:\.html)?(#.*)?$/.exec(a.getAttribute('href'));
      if (m) a.setAttribute('href', m[1] + '.en.html' + (m[2] || ''));
    });
  }

  let config = { broker: null, socles: [] };
  let client = null;
  let vueCourante = 'broker';
  let demarre = false;              // demarrer() a déjà tout branché
  let pageReglages = 'menu';        // Réglages de l'application : menu, ou une de PAGES_REGLAGES
  // D'où l'on venait, pour y retourner (remonter()) : l'écran du terrarium d'où
  // l'on a ouvert les réglages de l'application (« pour » : la page ouverte), ou
  // une feuille d'ailleurs que de son parent (« pour » : cette feuille).
  /** @typedef {{pour: string, id: any, zone: number|null, panneau: string|null, adresse: string|null}} Origine */
  let origineReglages = /** @type {Origine|null} */ (null);
  let origineFeuille = /** @type {Origine|null} */ (null);
  const PAGES_REGLAGES = ['organiser', 'transfert', 'exports', 'partage', 'aide'];
  let socleOuvert = null;
  let panneauActif = 'etat';        // etat (accueil) ou la feuille ouverte : zone, reglages, programme…
  let etapeAccueil = 'bienvenue';   // écran sans broker : bienvenue, connexion, technique, compte ou chezMoi
  // Serveur Terrariums de l'application : fixé au déploiement (balise
  // <meta name="terrarium-serveur">), sinon celui qui sert l'application
  // (SERVIR_APP=1, reconnu à son /api/infos). Sans lui, « Se connecter »
  // demande l'adresse : c'est le cas avant le choix du domaine.
  let serveurDefaut = '';
  let detectionServeur = /** @type {Promise<void>|null} */ (null);
  function chercherServeurDefaut() {
    const m = doc.querySelector('meta[name="terrarium-serveur"]');
    const v = m ? (m.getAttribute('content') || '').trim().replace(/\/+$/, '') : '';
    if (v) { serveurDefaut = v; infosServeur(v).catch(() => {}); return; }   // connexion ouverte d'avance
    if (serveurDefaut || detectionServeur) return;
    if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol) || typeof fetch !== 'function') return;
    detectionServeur = infosServeur(location.origin).then(i => {
      if (!i || serveurDefaut) return;
      serveurDefaut = location.origin;
      if (vueCourante === 'broker') dessiner();
    }, () => {});
  }
  let installation = null;          // assistant d'installation en cours (voir plus bas)
  let etiquetteLue = null;          // { id, jeton } lus dans l'adresse (étiquette scannée par l'appareil photo)
  let invitationLue = null;         // { code, jeton } : lien de partage d'un socle (F12), accepté une fois connecté
  let minuteurCible = null;
  let routeEnCours = false;         // une adresse est en train d'être appliquée : rien à empiler
  const etats = {};                 // id -> { enLigne, zones, uptime, entretienS, sante, … }
  const attentes = {};              // req -> { resoudre, rejeter, minuteur }
  const courbes = {};               // id -> { heures, points, chargement, erreur }
  const zooms = {};                 // id -> { debut, fin } ou null (vue entière)
  const stats = {};                 // id -> réponse de l'action « stats »
  const generaux = {};              // id -> réponse de l'action « globaux »
  const majAutos = {};              // id -> détail des mises à jour automatiques (action « majauto »)
  const alertesVues = {};           // id -> [libellé|null, …] : dernier défaut notifié
  let versionApp = null;            // contenu de version.json, écrit à la publication
  let evenementInstall = null;      // beforeinstallprompt, gardé pour le bouton Installer

  const doc = document;
  /** @returns {any} */
  const $ = s => doc.querySelector(s);
  /** Client MQTT (app/mqtt.js, ou l'imitation embarquée de la démonstration). @type {any} */
  const mqtt = /** @type {any} */ (window).mqtt;

  // ---------------------------------------------------------------- stockage
  // Le code d'appairage est un secret : il vit dans le stockage local du
  // navigateur, jamais sur un serveur. Quelqu'un ayant accès au téléphone
  // déverrouillé y accède — c'est dit à l'utilisateur plutôt que caché.
  // ---- verrouillage par code -------------------------------------------------
  // Avec un code, la configuration (adresse et mot de passe du broker, codes
  // d'appairage) est chiffrée au repos : AES-GCM, clé dérivée du code par
  // PBKDF2. Sans le code, le stockage du navigateur ne contient rien
  // d'exploitable, et qui prend le téléphone déverrouillé ne peut pas chauffer
  // un animal. Nécessite WebCrypto (toujours là en HTTPS, et en local).
  let enveloppe = null;             // { chiffre: true, sel, iv, donnees } tant que la configuration est verrouillée
  let cleVerrou = null;             // CryptoKey dérivée du code, en mémoire seulement
  let verrouille = false;
  let echecsCode = 0;
  let cacheDepuis = 0;
  const cryptoDispo = () => typeof crypto !== 'undefined' && !!crypto.subtle && typeof TextEncoder !== 'undefined';
  const b64 = o => btoa(String.fromCharCode(...new Uint8Array(o)));
  const deB64 = x => Uint8Array.from(atob(x), c => c.charCodeAt(0));
  const aleatoire = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return a; };

  async function deriverCle(code, sel) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: sel, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
                                   base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function chiffrerConfig() {
    const iv = aleatoire(12);
    const donnees = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cleVerrou, new TextEncoder().encode(JSON.stringify(config)));
    return { chiffre: true, sel: enveloppe.sel, iv: b64(iv), donnees: b64(donnees), iterations: PBKDF2_ITERATIONS };
  }
  async function dechiffrerConfig(cle, env) {
    const clair = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(env.iv) }, cle, deB64(env.donnees));
    return JSON.parse(new TextDecoder().decode(clair));
  }
  const codeVerrouActif = () => !!enveloppe;
  function verrouMinutes() {
    try { const v = parseInt(localStorage.getItem(CLE_VERROU_MIN) || '5', 10); return isNaN(v) ? 5 : v; } catch (e) { return 5; }
  }
  function verrouiller() {
    if (!codeVerrouActif() || verrouille) return;
    verrouille = true;
    cleVerrou = null;                 // la clé repart de zéro : il faudra le code
    montrer('verrou');
  }

  function charger() {
    let brut = null;
    try { brut = localStorage.getItem(CLE_CONFIG); } catch (e) { /* stockage indisponible */ }
    try {
      const lu = brut ? JSON.parse(brut) : null;
      if (lu && lu.chiffre === true && lu.sel && lu.iv && lu.donnees) {
        enveloppe = lu;
        verrouille = true;
        config = { broker: null, socles: [] };
        return;
      }
      if (lu) config = lu;
    } catch (e) {
      console.warn('Configuration illisible, on repart de zéro', e);
    }
    if (!config || typeof config !== 'object') config = { broker: null, socles: [] };
    if (!Array.isArray(config.socles)) config.socles = [];
  }

  function sauver() {
    if (enveloppe) { try { localStorage.removeItem(CLE_DERNIER); } catch (e) { /* stockage indisponible */ } }
    if (enveloppe && cleVerrou) {
      chiffrerConfig().then(env => { enveloppe = env; localStorage.setItem(CLE_CONFIG, JSON.stringify(env)); })
        .catch(() => message(t('sauverImpossible'), true));
      return;
    }
    try { localStorage.setItem(CLE_CONFIG, JSON.stringify(config)); }
    catch (e) { message(t('sauverImpossible'), true); }
    synchroniserNoms();
  }
  // Les noms donnés aux socles partent au serveur Terrariums : ses
  // notifications et son carnet les reprennent (U35). Une fois par changement.
  let nomsEnvoyes = '', minuteurNoms = /** @type {any} */ (null);
  function synchroniserNoms() {
    if (!config.serveur || !config.serveur.jeton) return;
    clearTimeout(minuteurNoms);
    minuteurNoms = setTimeout(() => {
      if (!serveur.actif()) return;
      const rattaches = config.serveur.socles || [];
      const noms = {};
      config.socles.forEach(s => { if (rattaches.includes(s.id) && s.nom && s.nom !== s.id) noms[s.id] = s.nom; });
      const sig = JSON.stringify(noms);
      if (sig === nomsEnvoyes || sig === '{}') return;
      serveur.appel('POST', '/api/moi/noms', { noms }).then(() => { nomsEnvoyes = sig; }, () => {});
    }, 1500);
  }

  const socle = id => config.socles.find(s => s.id === id);

  // --- Dernier état connu (U26) : gardé sur l'appareil et daté, pour montrer
  // un socle hors ligne (ou avant la connexion au broker) tel qu'on l'a vu en
  // dernier. Jamais quand la configuration est chiffrée : rien de lisible ne
  // reste en clair derrière le code.
  const sauvesA = {};               // id -> instant de la dernière écriture
  function garderDernierEtat(id, e) {
    if (codeVerrouActif() || !socle(id) || !e.zones.some(Boolean)) return;
    if (sauvesA[id] && Date.now() - sauvesA[id] < 60000) return;
    sauvesA[id] = Date.now();
    try {
      const tout = JSON.parse(localStorage.getItem(CLE_DERNIER) || '{}');
      tout[id] = { t: e.derniereMaj, zones: e.zones };       // daté juste avant chaque appel
      localStorage.setItem(CLE_DERNIER, JSON.stringify(tout));
    } catch (err) { /* stockage plein ou refusé */ }
  }
  function lireDerniersEtats() {
    if (codeVerrouActif()) return;
    let tout;
    try { tout = JSON.parse(localStorage.getItem(CLE_DERNIER) || '{}'); } catch (e) { return; }
    for (const s of config.socles) {
      const d = tout && tout[s.id];
      if (!d || !Array.isArray(d.zones) || typeof d.t !== 'number' || etats[s.id]) continue;
      etats[s.id] = { enLigne: false, zones: d.zones, derniereMaj: d.t, horsLigneDepuis: d.t };
    }
  }
  function oublierDernierEtat(id) {
    try {
      const tout = JSON.parse(localStorage.getItem(CLE_DERNIER) || '{}');
      if (tout && tout[id]) { delete tout[id]; localStorage.setItem(CLE_DERNIER, JSON.stringify(tout)); }
    } catch (e) { /* stockage indisponible */ }
  }

  // -------------------------------------------------------------------- MQTT
  const base = id => `${config.broker.prefixe}/${id}`;
  const sujets = id => [`${base(id)}/statut`, `${base(id)}/+/etat`, `${base(id)}/reponse`, `${base(id)}/sante`, `${base(id)}/maj`];

  // ------------------------------------------------------------- serveur
  // Facultatif : quand le broker est le serveur Terrariums (serveur/), son API
  // ajoute ce qu'un broker seul ne sait pas faire — rattacher un socle à un
  // compte (preuve par le code d'appairage), garder l'historique application
  // fermée, pousser des notifications sur le téléphone, recevoir un rapport de
  // diagnostic. Détecté par son annonce MQTT retenue (<prefixe>/serveur) : un
  // broker ordinaire n'est jamais sondé en HTTP, ce qui lui vaudrait une
  // erreur CORS à chaque connexion. /api/infos confirme ensuite.
  const serveur = {
    origine() {
      const b = config.broker;
      if (!b || !b.url) return null;
      try { const u = new URL(b.url); if (!/^wss?:$/.test(u.protocol) || u.pathname !== '/mqtt') return null; return (u.protocol === 'wss:' ? 'https://' : 'http://') + u.host; }
      catch (e) { return null; }
    },
    actif() { return !!(config.serveur && config.serveur.jeton && serveur.origine()); },
    async appel(methode, chemin, corps) {
      const o = serveur.origine();
      if (!o || !config.serveur || !config.serveur.jeton) throw new Error(t('serveurAbsent'));
      const r = await fetch(o + chemin, { method: methode, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.serveur.jeton },
                                          body: corps === undefined ? undefined : JSON.stringify(corps) });
      let d = null; try { d = await r.json(); } catch (e) { /* vide */ }
      if (r.status === 401 && await serveur.ouvrirSession()) return serveur.appel(methode, chemin, corps);
      if (!r.ok) throw Object.assign(new Error((d && d.erreur) || ('HTTP ' + r.status)), { statut: r.status });
      return d;
    },
    // Détecte le serveur et ouvre une session avec les identifiants du broker.
    // Une réponse arrivée après un changement de broker (oublié, remplacé) ne
    // vaut plus rien : elle ne doit pas ressusciter le serveur de l'ancien.
    async detecter() {
      const o = serveur.origine(), b = config.broker;
      if (!o || typeof fetch !== 'function') { config.serveur = null; return false; }
      let i = null;
      try { const r = await fetch(o + '/api/infos'); i = r.ok ? await r.json() : null; } catch (e) { /* injoignable : pas de serveur */ }
      if (config.broker !== b) return false;
      if (!i || i.serveur !== 'terrariums') { config.serveur = null; return false; }
      // Ce qui était connu reste (notifications du serveur activées sur ce
      // téléphone, socles, droits) : remplacé tel quel, pushActif se perdait à
      // chaque rechargement, et l'appli proposait de les activer à nouveau.
      config.serveur = Object.assign({}, config.serveur, { push: !!i.push, carnet: !!(i.comptes && i.comptes.carnet), jeton: (config.serveur && config.serveur.jeton) || null });
      return serveur.ouvrirSession();
    },
    // Toujours avec un serveur connu (detecter, ou appel refusé pour session
    // expirée). Il a pu changer pendant la question — broker oublié ou remplacé,
    // serveur redétecté — : la réponse, périmée, est alors laissée de côté.
    async ouvrirSession() {
      const o = serveur.origine(), b = config.broker, sv = config.serveur;
      if (!o || !b || !b.user) return false;
      // Compte ouvert par e-mail : le mot de passe du broker est le jeton de
      // session lui-même ; on vérifie seulement qu'il vaut encore.
      if (b.compte) {
        try {
          const r = await fetch(o + '/api/moi', { headers: { Authorization: 'Bearer ' + b.pass } });
          const d = r.ok ? await r.json() : null;
          if (config.serveur !== sv) return false;
          if (r.status === 401) { api.sessionExpiree(); return false; }
          if (!d) return false;
          Object.assign(sv, { jeton: b.pass, login: d.login, socles: d.socles || [] });
          noterPartages(d);
          sauver();
          traiterInvitation();
          return true;
        } catch (e) { return false; }
      }
      try {
        const r = await fetch(o + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: b.user, motDePasse: b.pass }) });
        const d = r.ok ? await r.json() : null;
        if (!d || config.serveur !== sv) return false;
        Object.assign(sv, { jeton: d.jeton, login: d.login, socles: d.socles || [] });
        sauver();
        serveur.appel('GET', '/api/moi').then(m => { noterPartages(m); sauver(); invalider(); }, () => {});
        traiterInvitation();
        return true;
      } catch (e) { return false; }
    },
    // Rattache un socle au compte : le serveur vérifie le code auprès du socle.
    async revendiquer(id, jeton) {
      const d = await serveur.appel('POST', '/api/socles/revendiquer', { id, jeton });
      if (config.serveur) config.serveur.socles = d.socles || [];
      return d;
    },
    // `toutes` : les quatorze colonnes (demande, chauffe, alertes, signal…) ; sinon les cinq premières.
    async historique(id, depuis, jusqua, pas, toutes = false) {
      const d = await serveur.appel('GET', `/api/socles/${encodeURIComponent(id)}/historique?depuis=${depuis}&jusqua=${jusqua}&pas=${pas}${toutes ? '&colonnes=toutes' : ''}`);
      return (d && d.points) || [];
    },
    // Ce qui s'est passé pour ce socle (coupures, redémarrages, défauts, commandes, notifications).
    async evenements(id, depuis) {
      const d = await serveur.appel('GET', `/api/socles/${encodeURIComponent(id)}/evenements?depuis=${depuis}&limite=500`);
      return (d && d.evenements) || [];
    },
    // Le CSV à la minute, tel que le serveur l'écrit (tableur français : point-virgule, virgule décimale).
    async exporter(id, depuis, jusqua) {
      const o = serveur.origine();
      if (!o || !config.serveur || !config.serveur.jeton) throw new Error(t('serveurAbsent'));
      const r = await fetch(`${o}/api/socles/${encodeURIComponent(id)}/historique?depuis=${depuis}&jusqua=${jusqua}&pas=60&format=csv`,
        { headers: { Authorization: 'Bearer ' + config.serveur.jeton } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    },
    async activerPush() {
      if (!config.serveur || !config.serveur.push) throw new Error(t('pushIndispo'));
      if (!navigator.serviceWorker || !('PushManager' in window)) throw new Error(t('pushIndispo'));
      const reg = await navigator.serviceWorker.ready;
      const cle = (await serveur.appel('GET', '/api/push/cle')).cle;
      const brut = atob(cle.replace(/-/g, '+').replace(/_/g, '/').padEnd(cle.length + (4 - cle.length % 4) % 4, '='));
      const abonnement = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(brut, c => c.charCodeAt(0)) });
      await serveur.appel('POST', '/api/push/abonnement', { abonnement: abonnement.toJSON ? abonnement.toJSON() : abonnement });
      config.serveur.pushActif = true;
      sauver();
      // Une notification d'essai tout de suite : l'utilisateur voit que la
      // chaîne complète (serveur → service de push → téléphone) fonctionne.
      try { await serveur.appel('POST', '/api/push/essai', {}); } catch (e) { /* l'essai seul a échoué : le push, lui, est actif */ }
    }
  };

  // Ce que le serveur dit des socles partagés avec moi (F12) : droits à jour ;
  // un accès retiré par son titulaire se voit.
  // Ce qui est technique (santé du socle, alimentation, diagnostics, alerte de
  // test) ne s'affiche que pour l'équipe : un compte support ou administrateur
  // du serveur, ou une connexion directe au broker (adresse #/technique, jamais
  // proposée aux clients). La démonstration montre ce qu'un client voit.
  let equipeForcee = /** @type {boolean|null} */ (null);   // bancs d'essai : App._equipe(true|false|null)
  function estEquipe() {
    if (equipeForcee !== null) return equipeForcee;
    if (serveur.actif()) return !!(config.serveur && config.serveur.equipe);
    return !!(config.broker && config.broker.url) && config.broker.url !== 'wss://demonstration';
  }

  function noterPartages(d) {
    if (d && config.serveur) config.serveur.equipe = !!d.equipe;
    if (!d || !Array.isArray(d.socles)) return;
    const p = d.partages || {};
    config.socles.forEach(s => {
      if (p[s.id]) s.partage = { droit: p[s.id].droit, jusqua: p[s.id].jusqua || null };
      else if (s.partage && !d.socles.includes(s.id)) s.partage = { droit: 'retire' };
      else if (s.partage && d.socles.includes(s.id)) delete s.partage;
    });
  }
  // Accepte l'invitation lue dans l'adresse : le socle rejoint la liste, avec
  // son code s'il peut être réglé (le code n'est jamais passé par le serveur).
  async function traiterInvitation() {
    const inv = invitationLue;
    if (!inv || !serveur.actif()) return;
    invitationLue = null;
    try {
      const r = await serveur.appel('POST', '/api/invitations/accepter', { code: inv.code });
      config.serveur.socles = r.socles || config.serveur.socles;        // une liste : ouvrirSession l'a posée
      let s = socle(r.socle);
      if (!s) { s = { id: r.socle, nom: r.socle, jeton: '' }; config.socles.push(s); }
      s.partage = { droit: r.droit, jusqua: r.jusqua || null };
      if (r.droit === 'reglage' && inv.jeton) s.jeton = inv.jeton;
      sauver();
      abonner(s);
      commander(s.id, 'etat').catch(() => {});
      message(t(r.droit === 'reglage' ? 'invitationReglage' : 'invitationLecture'));
      api.ouvrir(s.id);
    } catch (e) { message(t('invitationRefusee', { m: e.message }), true); }
  }

  function optionsClient(b) {
    // Un champ vide veut dire « anonyme » : on n'envoie alors pas le drapeau,
    // sinon un broker à liste de comptes refuserait un nom d'utilisateur vide.
    return {
      username: b.user || undefined,
      password: b.pass || undefined,
      clean: true,
      reconnectPeriod: 4000,
      connectTimeout: 8000,
      // Identifiant unique : deux onglets ouverts ne doivent pas se déconnecter
      // mutuellement, ce que fait un broker quand deux clients partagent un id.
      clientId: 'app-' + Math.random().toString(16).slice(2, 10)
    };
  }

  const sujetServeur = () => `${config.broker.prefixe}/serveur`;

  // ------------------------------------------------------------- compte
  // Serveur Terrariums aux comptes en libre-service : un code par e-mail, puis
  // une clé d'accès (passkey). Le jeton de session devient le mot de passe du
  // broker, l'adresse e-mail son identifiant ; rien d'autre à retenir.
  let compteEnCours = null;   // { origine, ws, prefixe, push, carnet, cles, email, etape: 'email' | 'code' }
  const versB64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const deB64u = s_ => Uint8Array.from(atob(String(s_).replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(String(s_).length / 4) * 4, '=')), c => c.charCodeAt(0));
  const clesAccesPossibles = () => typeof window.PublicKeyCredential === 'function' && !!(navigator.credentials && navigator.credentials.get);
  // https://hote, ou wss://hote/mqtt → https://hote (http et ws en local seulement).
  function origineServeur(url) {
    let u;
    try { u = new URL(url); } catch (e) { return null; }
    const local = ['localhost', '127.0.0.1'].includes(u.hostname);
    if (u.protocol === 'https:' || (local && u.protocol === 'http:')) return u.origin;
    if ((u.protocol === 'wss:' || (local && u.protocol === 'ws:')) && u.pathname === '/mqtt') return (u.protocol === 'wss:' ? 'https://' : 'http://') + u.host;
    return null;
  }
  // Réponses de /api/infos gardées cinq minutes par adresse : la première
  // requête vers un serveur ouvre la connexion (DNS, TCP, TLS : 2,5 s mesurées
  // sur api.exotic-world.fr le 13/12/2026, puis 0,1 s). Lancée dès l'accueil
  // (chercherServeurDefaut), elle est faite quand on appuie sur « Se connecter ».
  // Une adresse muette ou qui n'est pas un serveur Terrariums n'est pas gardée.
  const infosEnCache = new Map();
  function infosServeur(origine) {
    const c = infosEnCache.get(origine);
    if (c && Date.now() - c.t < 300000) return c.p;
    const p = lireInfosServeur(origine);
    infosEnCache.set(origine, { p, t: Date.now() });
    const oublier = () => infosEnCache.delete(origine);
    p.then(i => { if (!i) oublier(); }, oublier);
    return p;
  }
  async function lireInfosServeur(origine) {
    // Une adresse qui ne répond pas ne doit pas figer l'écran de connexion.
    const abandon = new AbortController();
    const minuteur = setTimeout(() => abandon.abort(), 6000);
    try {
      const r = await fetch(origine + '/api/infos', { cache: 'no-store', signal: abandon.signal });
      const i = r.ok ? await r.json() : null;
      return i && i.serveur === 'terrariums' ? i : null;
    } finally { clearTimeout(minuteur); }
  }
  async function postServeur(origine, chemin, corps) {
    const r = await fetch(origine + chemin, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) });
    let d = null;
    try { d = await r.json(); } catch (e) { /* vide */ }
    if (!r.ok) throw Object.assign(new Error((d && d.erreur) || ('HTTP ' + r.status)), { statut: r.status });
    return d;
  }
  // Nom donné à une clé d'accès : de quoi la reconnaître dans « Mon compte ».
  function nomAppareil() {
    const ua = navigator.userAgent || '';
    const a = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : t('cettAppareil');
    return `${t('cleAcces1')} — ${a}`;
  }
  function dessinerCompte() {
    const c = compteEnCours;
    if (!c) return;
    let h = c.origine;
    try { h = new URL(c.origine).host; } catch (e) { /* adresse brute */ }
    texte($('#compte-serveur'), t('compteServeur', { h }));
    doc.querySelectorAll('[data-etape-compte]').forEach((/** @type {any} */ el) => { el.hidden = el.dataset.etapeCompte !== c.etape; });
    $('#btn-cle-acces').hidden = !c.cles;
    if (c.etape === 'code') texte($('#compte-code-aide'), t('codeEnvoye', { e: c.email }));
  }
  function connecterCompte(r) {
    const c = compteEnCours;
    config.broker = { url: c.ws, user: r.login, pass: r.jeton, prefixe: c.prefixe, compte: 'email' };
    config.serveur = { push: c.push, carnet: c.carnet, jeton: r.jeton, login: r.login, socles: r.socles || [] };
    sauver();
    compteEnCours = null;
    $('#c-code').value = '';
    texte($('#compte-erreur'), '');
    $('#b-url').value = c.origine;
    $('#b-user').value = '';
    if (client) { client.end(true); client = null; }
    connecter();
    montrer('liste');
    if (etiquetteLue) { const lue = etiquetteLue; etiquetteLue = null; api.nouveauSocle(lue); }
    else if (!r.clesAcces && c.cles) message(t('proposerCle'), false, { libelle: t('creerCle'), faire: () => api.creerCle() }, 20000);
  }
  // Une clé d'accès pour ce compte, sur cet appareil.
  async function creerCleAcces() {
    const o = await serveur.appel('POST', '/api/cles/options-creation', {});
    const cred = await navigator.credentials.create({ publicKey: {
      ...o, challenge: deB64u(o.challenge), user: { ...o.user, id: deB64u(o.user.id) },
      excludeCredentials: (o.excludeCredentials || []).map(x => ({ ...x, id: deB64u(x.id) }))
    } });
    const r = /** @type {any} */ (cred).response;
    return serveur.appel('POST', '/api/cles', { defi: o.challenge, id: cred.id, nom: nomAppareil(),
      clientDataJSON: versB64u(r.clientDataJSON), attestationObject: versB64u(r.attestationObject) });
  }

  // Toujours avec un broker réglé (lancerSession, enregistrerBroker, connecterCompte).
  function connecter() {
    // Serveur déjà connu de cette configuration : session rouverte tout de
    // suite ; sinon, c'est son annonce MQTT qui déclenchera la détection.
    if (config.serveur) serveur.detecter().then(ok => { invalider(); if (ok) verifierDemandesSupport(); });
    if (client) client.end(true);

    lien(t('connexion'), 'attente');
    client = mqtt.connect(config.broker.url, optionsClient(config.broker));

    client.on('connect', () => {
      lien(t('connecte'), 'ok');
      client.subscribe([sujetServeur()]);
      config.socles.forEach(abonner);
      // Un socle déjà en ligne ne republiera son état que plus tard : on le
      // demande tout de suite pour ne pas afficher une page vide.
      config.socles.forEach(s => commander(s.id, 'etat').catch(() => {}));
      viderAttente();
    });
    client.on('reconnect', () => lien(t('reconnexion'), 'attente'));
    client.on('offline',   () => lien(t('horsLigne'), 'ko'));
    client.on('close',     () => lien(t('horsLigne'), 'ko'));
    client.on('error', e => {
      lien(t('erreurLien', { m: e.message }), 'ko');
      // Un compte par e-mail refusé par le broker : sa session a expiré.
      if (config.broker && config.broker.compte && /identifiants incorrects|non autorisé/.test(e.message)) api.sessionExpiree();
    });
    client.on('message', recevoir);
  }

  // Le support demande l'accès à un socle : dit une fois par demande, avec de
  // quoi y répondre (l'onglet Service du socle, carte Assistance).
  const demandesSupportVues = new Set();
  async function verifierDemandesSupport() {
    if (!serveur.actif()) return;
    let r;
    try { r = await serveur.appel('GET', '/api/support/acces'); } catch (e) { return; }
    for (const a of (r && r.acces) || []) {
      if (!a.demandeAcces || demandesSupportVues.has(a.id + a.demandeAcces.t)) continue;
      demandesSupportVues.add(a.id + a.demandeAcces.t);
      const s = socle(a.id);
      message(t('supportDemande', { s: s ? (s.nom || a.id) : a.id }), false,
        { libelle: t('voirDemande'), faire: () => {
          api.ouvrir(a.id); api.panneau('service');
          chargerService().then(() => { if (serviceMod) serviceMod.rafraichirSupport(a.id); });
        } }, 30000);
      return;
    }
  }

  function abonner(s) {
    // Le joker MQTT occupe un niveau entier : « zone+/etat » est un filtre
    // invalide que le broker rejette, et le rejet emporte tout l'abonnement.
    if (client && client.connected) client.subscribe(sujets(s.id));
  }

  // Le socle décrit son état sous deux formes : les sujets « /etat », taillés
  // pour Home Assistant, où « defaut » vaut la chaîne "0" ou "1" ; et la réponse
  // à la commande « etat », où il vaut null ou le libellé du défaut. Sans cette
  // normalisation, une zone saine s'afficherait en panne, puisque la chaîne "0"
  // est vraie en JavaScript. Les deux sources ne portent pas les mêmes champs :
  // on complète l'état précédent plutôt que de le remplacer.
  function normaliser(z, precedent) {
    if (!z) return z;
    const n = { ...(precedent || {}), ...z };
    const d = z.defaut;
    const enPanne = d === true || d === 1 || d === '1' ||
                    (typeof d === 'string' && d !== '' && d !== '0' && d.toUpperCase() !== 'OK');
    if (!enPanne) n.defaut = null;
    else if (z.defaut_libelle && z.defaut_libelle !== 'OK') n.defaut = z.defaut_libelle;
    else if (typeof d === 'string' && d !== '1') n.defaut = d;
    else n.defaut = 'DÉFAUT';
    // Un drapeau absent garde sa valeur : avant la 3.5, le sujet « etat » de
    // chaque zone ne portait ni l'autotune ni la dérive, et les remettre à faux
    // à chaque publication les faisait disparaître de l'écran.
    const vrai = v => v === true || v === 1 || v === '1';
    if (z.chauffe !== undefined) n.chauffe = vrai(z.chauffe);
    if (z.autotune !== undefined) n.autotune = vrai(z.autotune);
    if (z.plaque !== undefined) n.plaque = vrai(z.plaque);     // 3.6 : plaque apprise
    if (z.derive !== undefined) n.derive = vrai(z.derive);
    const tropChaud = z.tropChaud !== undefined ? z.tropChaud : z.trop_chaud;
    if (tropChaud !== undefined) n.tropChaud = vrai(tropChaud);
    // Depuis la 3.5 (drapeau « derive » présent), plage, période et vacances ne
    // sont envoyées que lorsqu'elles existent : absentes, elles ne valent plus.
    if (z.derive !== undefined) {
      n.vacances = vrai(z.vacances);
      if (z.plage === undefined) delete n.plage;
      if (z.periode === undefined) { delete n.periode; delete n.suivante; delete n.suivanteA; }
    }
    return n;
  }

  function recevoir(sujet, charge, paquet) {
    const texte = charge.toString();
    if (sujet === sujetServeur()) {
      let a; try { a = JSON.parse(texte); } catch (err) { return; }
      if (a && a.serveur === 'terrariums' && !config.serveur) serveur.detecter().then(() => invalider());
      return;
    }
    const parts = sujet.split('/');
    const id = parts[1];
    if (!etats[id]) etats[id] = { enLigne: false, zones: [] };
    const e = etats[id];

    if (sujet.endsWith('/statut')) {
      const enDirect = !(paquet && paquet.retain), avant = e.enLigne;
      e.enLigne = (texte === 'en ligne');
      e.statutRecu = true;
      if (!e.enLigne) {
        // Vu en direct : maintenant ; retenu : au mieux, la dernière mesure reçue.
        if (enDirect && avant) { e.horsLigneDepuis = Date.now(); e.departVu = true; }
        else if (!e.horsLigneDepuis) e.horsLigneDepuis = e.derniereMaj || null;
      } else {
        if (e.departVu && enDirect) message(t('socleRevenu', { nom: socle(id).nom || id }));     // départ vu : un socle de la liste
        delete e.horsLigneDepuis; delete e.departVu;
      }
    } else if (sujet.endsWith('/sante')) {
      try { noterSante(e, JSON.parse(texte)); } catch (err) { return; }
    } else if (sujet.endsWith('/maj')) {
      // Progression d'une mise à jour tirée : téléchargement en %, redémarrage, erreur.
      let m; try { m = JSON.parse(texte); } catch (err) { return; }
      e.majEnCours = m;
      if (m.etat === 'redemarrage') { message(t('majRedemarre')); setTimeout(() => { e.majEnCours = null; invalider(); }, 90000); }
      else if (m.etat === 'erreur') { message(t('majErreur', { m: m.detail || '?' }), true); e.majEnCours = null; }
    } else if (sujet.endsWith('/etat')) {
      const n = parseInt(parts[2].replace('zone', ''), 10) - 1;
      if (!(n >= 0)) return;
      try { e.zones[n] = normaliser(JSON.parse(texte), e.zones[n]); } catch (err) { return; }
      // Un état retenu est rejoué par le broker à chaque abonnement, même si le
      // socle s'est éteint il y a des heures : il dit ce que le socle publiait,
      // pas qu'il est là. La présence vient de « statut » (et de son testament) ;
      // seul un état reçu en direct date la dernière nouvelle et entre dans
      // l'historique, sinon une vieille valeur y serait notée à l'heure actuelle.
      if (!(paquet && paquet.retain)) {
        e.enLigne = true;
        e.derniereMaj = Date.now();
        delete e.horsLigneDepuis;
        hist.noter(id, e);
        garderDernierEtat(id, e);
      }
    } else if (sujet.endsWith('/reponse')) {
      let r; try { r = JSON.parse(texte); } catch (err) { return; }
      const a = attentes[r.req];
      if (a) {
        clearTimeout(a.minuteur);
        delete attentes[r.req];
        // Le refus du code d'appairage est distingué : l'ajout d'un socle s'en sert.
        r.ok ? a.resoudre(r) : a.rejeter(Object.assign(new Error(r.erreur || t('refuse')), { refus: true, jeton: r.erreur === 'jeton invalide' || r.erreur === 'signature invalide' }));
      }
      // Une réponse « etat » porte les mêmes données qu'une publication. Celle
      // de « stats » a aussi un tableau « zones », mais de statistiques : prise
      // pour un état, elle effaçait défauts, chauffe et temps de service jusqu'à
      // la publication suivante (ouvrir l'onglet Appareil suffisait).
      const estEtat = a ? a.action === 'etat' : r.uptime !== undefined;
      if (r.ok && r.zones && estEtat) {
        e.zones = r.zones.map((z, i) => normaliser(z, e.zones[i]));
        e.uptime = r.uptime; e.entretienS = r.entretienS; e.enLigne = true;
        e.derniereMaj = Date.now();
        delete e.horsLigneDepuis;
        garderDernierEtat(id, e);
        ['heure', 'zonesSimultanees', 'saison', 'alertesEnAttente']
          .forEach(k => { if (r[k] !== undefined) e[k] = r[k]; });
        if (r.sante) noterSante(e, r.sante);
        else if (r.proto !== undefined) e.proto = r.proto;
        hist.noter(id, e);
      }
    }
    suivreInstallation(id, sujet, paquet);
    surveillerAlertes(id);
    invalider();
  }

  function noterSante(e, s) {
    if (!s || typeof s !== 'object') return;
    e.sante = s;
    if (s.proto !== undefined) e.proto = s.proto;
    if (s.version !== undefined) e.version = s.version;
    if (s.uptime !== undefined) e.uptime = s.uptime;
  }

  // Envoie une commande et attend sa réponse. Le délai n'est pas facultatif :
  // un socle hors ligne ne répond jamais, et l'interface doit le dire plutôt
  // que de rester figée sur un bouton qui tourne. La commande part en QoS 1 :
  // sur une liaison mobile hachée, elle est réémise par le client jusqu'à ce
  // que le broker l'ait acquittée.
  function commander(id, action, params = {}) {
    return new Promise((resoudre, rejeter) => {
      if (!client || !client.connected) { rejeter(new Error(t('pasDeConnexion'))); return; }
      const s = socle(id);
      if (!s) { rejeter(new Error(t('socleInconnu'))); return; }
      // Socle partagé en lecture seule (F12) : seules les lectures partent.
      if (lectureSeule(s) && !LECTURES.includes(action)) { rejeter(new Error(t('lectureSeuleErreur'))); return; }
      const req = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      attentes[req] = {
        action, resoudre, rejeter,
        minuteur: setTimeout(() => {
          delete attentes[req];
          rejeter(Object.assign(new Error(t('pasDeReponse')), { delai: true }));
        }, DELAI_COMMANDE)
      };
      const envoyer = corps => client.publish(base(id) + '/cmd', corps, { qos: 1 });
      /** @type {Record<string, any>} */
      const commande = { req, action, ...params };
      const e = etats[id] || {};
      // Les lectures n'exigent rien : le code n'a pas à voyager pour elles.
      if (LECTURES.includes(action)) envoyer(JSON.stringify(commande));
      // Protocole 4 : signée avec le code (HMAC-SHA256) et horodatée ; le code
      // ne circule plus sur le broker. Un socle plus ancien le reçoit en clair.
      else if (e.proto >= 4 && crypto.subtle) {
        commande.ts = Math.floor(Date.now() / 1000);
        const c = JSON.stringify(commande);
        signer(s.jeton, c).then(sig => envoyer(JSON.stringify({ c, sig })), err => {
          clearTimeout(attentes[req] && attentes[req].minuteur); delete attentes[req]; rejeter(err);
        });
      } else envoyer(JSON.stringify({ ...commande, jeton: s.jeton }));
    });
  }
  const LECTURES = ['etat', 'stats', 'version', 'historique', 'plantages'];
  // Partagé avec moi en lecture seule, ou accès retiré par son titulaire (F12).
  const lectureSeule = s => !!(s && s.partage && s.partage.droit !== 'reglage');
  const accesRetire = s => !!(s && s.partage && s.partage.droit === 'retire');
  const LECTURE_BLOQUE = ['reglages', 'programme', 'securite', 'general', 'maj', 'journal', 'service'];

  // --- Retours d'action (U10, U40, U11) : « Envoi au socle… » tout de suite,
  // le formulaire grisé pendant l'envoi (pas de double envoi), le message de
  // réussite quand le socle a confirmé — pas avant —, et sinon une suite
  // proposée : réessayer (la modification est gardée), quitter l'entretien…
  // Sans broker, la commande attend son retour, annulable.
  const enAttente = [];
  async function envoyer(id, action, params, opts = {}) {
    const f = opts.formulaire || null;
    if (f && f.dataset.envoi) return null;              // déjà en route
    if (!client || !client.connected) {
      const entree = { id, action, params, opts: Object.assign({}, opts, { formulaire: null }) };
      enAttente.push(entree);
      message(t('envoiEnAttente'), false, {
        libelle: t('annuler'),
        faire: () => { const i = enAttente.indexOf(entree); if (i >= 0) enAttente.splice(i, 1); message(t('envoiAnnule')); }
      }, 60000);
      return null;
    }
    const boutons = f ? Array.from(f.querySelectorAll('button')) : [];
    if (f) { f.dataset.envoi = '1'; boutons.forEach(b => { b.disabled = true; }); }
    message(t('envoiEnCours'), false, undefined, DELAI_COMMANDE + 2000, 'envoi');
    try {
      const r = await commander(id, action, params);
      message(opts.succes ? opts.succes(r) : t('reglagesEnregistres'));
      return r;
    } catch (e) {
      if (e.delai) message(t('socleMuet'), true, { libelle: t('reessayer'), faire: () => envoyer(id, action, params, opts) }, 20000);
      else {
        // Le message vient du socle lui-même : il connaît ses propres limites.
        const suite = /entretien|maintenance/i.test(e.message) && action !== 'entretien'
          ? { libelle: t('quitterEntretien'), faire: () => envoyer(id, 'entretien', { minutes: 0 }, { succes: () => t('commandeAcceptee') }) } : undefined;
        message(e.message, true, suite, suite ? 20000 : undefined);
      }
    } finally {
      if (f) { delete f.dataset.envoi; boutons.forEach(b => { b.disabled = false; }); }
    }
    return null;  // après le finally : un échec continue ici (V8 ne compte jamais la suite d'un catch qui rend)
  }
  const formulaireDe = (nom, z) => /** @type {HTMLFormElement|null} */ (doc.querySelector(`form[data-form="${nom}"]${z === undefined ? '' : `[data-z="${z}"]`}`));
  function viderAttente() {
    if (!enAttente.length) return;
    const lot = enAttente.splice(0);
    message(t('envoiReparti'));
    lot.reduce((p, x) => p.then(() => envoyer(x.id, x.action, x.params, x.opts)), Promise.resolve());
  }

  // Clé HMAC dérivée du code d'appairage, importée une fois par socle.
  const clesHmac = {};
  /** @param {string} jeton @param {string} texte */
  function signer(jeton, texte) {
    const enc = new TextEncoder();
    const cle = clesHmac[jeton] || (clesHmac[jeton] = crypto.subtle.importKey('raw', enc.encode(jeton), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']));
    return cle.then(k => crypto.subtle.sign('HMAC', k, enc.encode(texte)))
      .then(b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join(''));
  }

  // Identifiant tel qu'on le tape : « terra » et six chiffres hexadécimaux en
  // majuscules (la fin de l'adresse MAC), mais souvent recopié en minuscules ou
  // depuis le nom du Wi-Fi de configuration (« terrarium-config-A1B2C3 »). Le
  // sujet MQTT, lui, distingue la casse : « terraa1b2c3 » n'aurait jamais rien
  // reçu. Les identifiants d'une autre forme (socle simulé…) restent tels quels.
  function normaliserId(brut) {
    const id = brut.replace(/\s+/g, '');          // toujours une chaîne : un champ, ou l'étiquette décodée
    const m = /^(?:terrarium-config-|terra)?([0-9a-f]{6})$/i.exec(id);
    return m ? 'terra' + m[1].toUpperCase() : id;
  }
  // Pas de « / », « + », « # » : ils casseraient les sujets MQTT du socle.
  const ID_VALIDE = /^[A-Za-z0-9_-]{1,40}$/;

  // Étiquette d'un socle, sous l'une de ses deux formes : « terrarium:<id>:<code> »
  // (écran du socle : QR alphanumérique, le plus compact), ou l'adresse de
  // l'application suivie de « #a/<id>/<code> » (étiquette imprimée : l'appareil
  // photo du téléphone l'ouvre sans application de scan). Le fragment après le
  // « # » n'est envoyé à aucun serveur, pas même à celui qui sert l'application.
  function lireEtiquette(brut) {
    const s_ = String(brut || '').trim();
    const m = /^terrarium:([^:]+):([A-Z0-9]{24})$/i.exec(s_) || /#a\/([^/?#]+)\/([A-Z0-9-]{24,29})$/i.exec(s_);
    if (!m) return null;
    let id;
    try { id = normaliserId(decodeURIComponent(m[1])); } catch (e) { return null; }
    const jeton = m[2].replace(/-/g, '').toUpperCase();
    return ID_VALIDE.test(id) && jeton.length === 24 ? { id, jeton } : null;
  }

  // Retire un socle de l'appareil : abonnements (sans quoi le broker continuait
  // d'envoyer son état, qui réapparaissait dans les notifications), état, configuration.
  function oublierSocle(id) {
    if (client && client.connected) client.unsubscribe(sujets(id));
    // Rien de lui ne reste : réajouté plus tard, il repart de zéro (la copie de
    // réglages comprise, qui ne prend une cible qu'avec son état).
    [etats, courbes, stats, generaux, programmes, reseaux, alertesVues, tr.sauvegardes, tr.erreurs].forEach(o => { delete o[id]; });
    oublierDernierEtat(id);
    if (serviceMod) serviceMod.oublier(id);
    config.socles = config.socles.filter(x => x.id !== id);
    sauver();
  }

  // Sans serveur, rien n'a encore vérifié le code d'appairage. Une lecture des
  // réglages globaux, protégée par le code et sans effet, le fait tout de suite,
  // plutôt qu'au premier réglage refusé, des jours plus tard. Le socle contrôle
  // le code avant tout le reste : toute autre réponse que « jeton invalide »
  // vaut acceptation.
  // L'état d'abord : il dit le protocole du socle, donc s'il faut signer.
  function verifierCode(s, etat) {
    const encoreLa = () => socle(s.id) === s;
    etat.then(() => commander(s.id, 'globaux')).then(() => { if (encoreLa()) message(t('codeVerifie')); }, e => {
      if (!encoreLa()) return;
      if (!e.jeton) { message(e.refus ? t('codeVerifie') : t('codeNonVerifie', { m: e.message }), !e.refus); return; }
      // Refusé : le socle ne serait jamais pilotable avec ce code. On le retire
      // et on rend le formulaire, prêt pour la correction.
      oublierSocle(s.id);
      if (socleOuvert === s.id) { socleOuvert = null; montrer('liste'); }
      $('#a-id').value = s.id;
      $('#a-nom').value = s.nom !== s.id ? s.nom : '';
      dessiner();
      message(t('codeRefuse'), true);
      const champ = $('#a-jeton');
      if (champ) champ.focus();
    });
  }

  // ----------------------------------------------------------- notifications
  // Les notifications du navigateur sont le seul canal disponible sans serveur :
  // elles ne partent que pendant que l'application est ouverte, même en
  // arrière-plan. Le webhook du socle reste le moyen sûr d'être prévenu
  // appareil éteint — c'est dit à l'utilisateur plutôt que promis à tort.
  const notificationsPossibles = () =>
    typeof Notification !== 'undefined' && window.isSecureContext !== false;

  // Sur iPhone et iPad, Safari ne propose les notifications qu'à une
  // application ajoutée à l'écran d'accueil et ouverte depuis son icône : dans
  // un onglet, l'objet Notification n'existe même pas. Le dire, plutôt que
  // d'accuser le HTTPS.
  function surIosHorsEcranAccueil() {
    const nav = /** @type {any} */ (navigator);
    // « standalone » n'existe que sur iOS : vrai quand l'appli est lancée depuis son icône.
    return (/iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)) && !nav.standalone;
  }

  function etatNotifications() {
    if (window.isSecureContext === false) return 'https';
    if (typeof Notification === 'undefined') return surIosHorsEcranAccueil() ? 'ios' : 'indisponible';
    return Notification.permission;             // 'granted' | 'denied' | 'default'
  }

  // Par l'agent de service quand il y en a un : Chrome sur Android refuse
  // « new Notification() » (il lève une exception), et c'est le téléphone où
  // l'alerte compte le plus. Le constructeur reste le recours d'un navigateur
  // de bureau sans agent de service.
  function notifier(titre, corps, id) {
    if (etatNotifications() !== 'granted') return;
    // Le socle voyage avec la notification : un appui l'ouvre (sw.js).
    const o = { body: corps, tag: titre, icon: 'icone.svg', data: { socle: id } };
    const directe = () => { try { new Notification(titre, o); } catch (e) { /* refusée par ce navigateur */ } };
    const sw = /** @type {any} */ (navigator).serviceWorker;
    (sw && sw.getRegistration ? sw.getRegistration() : Promise.resolve())
      .then(reg => (reg && reg.showNotification ? reg.showNotification(titre, o) : directe())).catch(directe);
  }

  // Pastille sur l'icône de l'application : le nombre de zones en défaut.
  function majBadge() {
    const nav = /** @type {any} */ (navigator);
    if (typeof nav.setAppBadge !== 'function') return;
    let n = 0;
    config.socles.forEach(s => { const e = etats[s.id]; if (e) e.zones.forEach(z => { if (z && z.defaut) n++; }); });
    try { (n ? nav.setAppBadge(n) : nav.clearAppBadge()).catch(() => {}); } catch (e) { /* non pris en charge */ }
  }

  // Ne notifie qu'aux transitions : sans cela, chaque publication du socle
  // rejouerait l'alerte.
  function surveillerAlertes(id) {                // appelée par recevoir(), qui a créé l'état
    const e = etats[id];
    const s = socle(id);
    const nom = (s && s.nom) || id;
    if (!alertesVues[id]) alertesVues[id] = [];
    let nouveauDefaut = false;
    e.zones.forEach((z, i) => {
      if (!z) return;
      // Du plus grave au plus doux : le défaut coupe la chauffe ; « trop chaud »
      // (soleil, canicule, lampe) demande d'agir, la chauffe ne refroidit pas ;
      // la dérive prévient avant le défaut.
      const courant = z.defaut || (z.tropChaud ? 'trop_chaud' : null) || (z.derive ? 'derive' : null);
      const precedent = alertesVues[id][i];
      if (courant === precedent) return;
      alertesVues[id][i] = courant;
      if (precedent === undefined) return;      // premier état connu : rien à signaler
      const zone = z.nom || t('zoneN', { n: i + 1 });
      if (courant === 'trop_chaud') notifier(t('notifTropChaud', { nom }), t('notifTropChaudCorps', { zone }), id);
      else if (courant === 'derive') notifier(t('notifDerive', { nom }), t('notifDeriveCorps', { zone }), id);
      else if (courant)            { notifier(t('notifDefaut', { nom }), t('notifDefautCorps', { zone, d: courant }), id); nouveauDefaut = true; }
      else                           notifier(t('notifRetabli', { nom }), t('notifRetabliCorps', { zone }), id);
    });
    // Une vibration brève sur un nouveau défaut : la régulation vient de couper
    // le chauffage d'un animal, ce n'est pas un message comme les autres.
    if (nouveauDefaut && typeof navigator.vibrate === 'function') { try { navigator.vibrate([90, 60, 90]); } catch (e) { /* refusé */ } }
    majBadge();
  }

  // ------------------------------------------------------------------- outils
  const ENTITES = { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', '\'': '&#39;' };
  const esc = s => String(s == null ? '' : s).replace(/[<>&"']/g, c => ENTITES[c]);
  const attr = v => (v === undefined || v === null) ? '' : esc(v);
  const icone = nom => `<svg class="ico" aria-hidden="true"><use href="#${nom}"/></svg>`;

  // Les claviers français écrivent « 33,5 » : une virgule est un point. Toujours
  // la valeur d'un champ (une chaîne) ; vide ne vaut pas zéro.
  function nombre(texte) {
    const t_ = texte.trim().replace(',', '.');
    return t_ === '' ? NaN : Number(t_);
  }
  // Lit un champ numérique ; vide veut dire « inchangé », jamais zéro.
  function champNombre(id) {
    const el = /** @type {HTMLInputElement|null} */ (doc.getElementById(id));
    if (!el || el.value.trim() === '') return undefined;
    const v = nombre(el.value);
    return isNaN(v) ? undefined : v;
  }

  // Minutes depuis minuit <-> HH:MM. Le socle raisonne en minutes, l'utilisateur
  // en heures : la conversion vit ici, comme dans le firmware.
  const enHHMM = m => (m === undefined || m === null || m === '') ? ''
    : String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  function depuisHHMM(t_) {                     // la valeur d'un champ
    const m = /^\s*(\d{1,2})[:hH](\d{1,2})\s*$/.exec(t_);
    if (!m) return null;
    const h = +m[1], mn = +m[2];
    return (h > 23 || mn > 59) ? null : h * 60 + mn;
  }

  // Téléchargement d'un fichier produit dans la page (export CSV, sauvegardes).
  function telecharger(nom, contenu, type) {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof Blob === 'undefined') {
      message(t('telechargementIndispo'), true); return false;
    }
    const url = URL.createObjectURL(new Blob([contenu], { type }));
    const a = doc.createElement('a');
    a.href = url; a.download = nom; a.hidden = true;
    doc.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return true;
  }

  const lireFichier = fichier => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));      // readAsText : toujours une chaîne
    r.onerror = () => rej(new Error('lecture impossible'));
    r.readAsText(fichier);
  });

  // -------------------------------------------------------------------- rendu
  // peindre() ne touche au DOM que si le contenu a changé : c'est ce qui permet
  // de redessiner à chaque message du socle sans rien casser ni rien coûter.
  // Trusted Types : la CSP exige que tout HTML injecté passe par une politique
  // nommée. Il n'y a pas de nettoyeur (tout ce qui vient du socle est échappé
  // par esc()/attr()), mais un seul point d'entrée vers innerHTML : toute autre
  // écriture dans le DOM est refusée par le navigateur, et se voit à la revue.
  const tt = /** @type {any} */ (window).trustedTypes;
  const politiqueHtml = tt && typeof tt.createPolicy === 'function'
    ? (() => { try { return tt.createPolicy('terrarium', { createHTML: x => x, createScriptURL: x => x }); } catch (e) { return null; } })() : null;
  function html(el, h) { el.innerHTML = politiqueHtml ? politiqueHtml.createHTML(h) : h; }
  // Seule URL de script que l'application charge : son agent de service.
  const urlScript = u => (politiqueHtml ? politiqueHtml.createScriptURL(u) : u);
  const memo = new WeakMap();
  function peindre(el, h) {
    if (!el || memo.get(el) === h) return false;
    memo.set(el, h);
    html(el, h);
    return true;
  }
  function texte(el, t_) { if (el && el.textContent !== t_) el.textContent = t_; }

  // Une seule mise à jour par image, quel que soit le nombre de messages reçus.
  let prevu = false;
  const planifier = cb => requestAnimationFrame(cb);
  function invalider() {
    if (prevu) return;
    prevu = true;
    planifier(() => { prevu = false; dessiner(); });
  }

  function lien(t_, classe) {
    const el = $('#lien');
    texte(el, t_);
    el.className = 'etat ' + classe;
  }

  // Un message passager en bas de l'écran. Avec une action (bouton), il reste
  // affiché jusqu'à ce qu'on clique — ou jusqu'à `duree` si elle est donnée,
  // ce qui sert à proposer d'annuler un geste pendant quelques secondes.
  function message(t_, erreur = false, action, duree, classe) {
    const el = $('#message');
    el.textContent = t_;
    el.className = 'visible' + (erreur ? ' erreur' : '') + (classe ? ' ' + classe : '');
    clearTimeout(message.minuteur);
    if (action) {
      const b = doc.createElement('button');
      b.type = 'button'; b.className = 'btn btn-petit'; b.textContent = action.libelle;
      b.addEventListener('click', () => { el.className = ''; action.faire(); });
      el.appendChild(b);
      if (duree) message.minuteur = setTimeout(() => { el.className = ''; }, duree);
      return;
    }
    message.minuteur = setTimeout(() => { el.className = ''; }, duree || (erreur ? 6000 : 4000));
  }
  message.minuteur = /** @type {any} */ (null);

  // ---- dialogues ------------------------------------------------------------
  // Une boîte native <dialog>, stylée comme le reste : plus de confirm() du
  // navigateur, dont l'apparence dépend de l'appareil et qui bloque la page.
  function ouvrirDialogue(dlg) {
    if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); }
    else dlg.setAttribute('open', '');
  }
  function fermerDialogue(dlg) {
    if (typeof dlg.close === 'function' && dlg.open) dlg.close();
    else dlg.removeAttribute('open');
  }

  let resolutionConfirmation = null;
  function confirmer(o) {
    return new Promise(res => {
      let dlg = $('#dlg-confirm');
      if (!dlg) {
        dlg = doc.createElement('dialog');
        dlg.id = 'dlg-confirm'; dlg.className = 'feuille';
        html(dlg, `<h2 id="dlg-titre"></h2><p class="aide" id="dlg-texte"></p>
          <div class="boutons fin"><button type="button" class="btn btn-secondaire" data-dlg="non"></button>
          <button type="button" class="btn" data-dlg="oui"></button></div>`);
        dlg.addEventListener('close', () => { if (resolutionConfirmation) { const r = resolutionConfirmation; resolutionConfirmation = null; r(false); } });
        doc.body.appendChild(dlg);
      }
      texte($('#dlg-titre'), o.titre);
      texte($('#dlg-texte'), o.texte);
      const non = dlg.querySelector('[data-dlg="non"]'), oui = dlg.querySelector('[data-dlg="oui"]');
      texte(non, t('cancel'));
      texte(oui, o.ok);                             // chaque question nomme son geste
      oui.className = 'btn' + (o.danger ? ' btn-danger' : '');
      resolutionConfirmation = res;
      ouvrirDialogue(dlg);
      oui.focus();
    });
  }
  // Saisie d'un nouveau code (deux fois) ; null si annulé.
  function demanderCode() {
    return new Promise(res => {
      let dlg = $('#dlg-code');
      if (!dlg) {
        dlg = doc.createElement('dialog');
        dlg.id = 'dlg-code'; dlg.className = 'feuille';
        html(dlg, `<form method="dialog"><h2>${t('definirCode')}</h2><p class="aide">${t('aideCode')}</p>
          <label for="code-1">${t('nouveauCode')}</label><input id="code-1" type="password" inputmode="numeric" autocomplete="new-password" minlength="4" required>
          <label for="code-2">${t('confirmerCode')}</label><input id="code-2" type="password" inputmode="numeric" autocomplete="new-password" minlength="4" required>
          <p class="aide erreur-code" id="code-erreur"></p>
          <div class="boutons fin"><button type="button" class="btn btn-secondaire" data-code="non">${t('cancel')}</button>
          <button type="submit" class="btn" data-code="oui">${t('enregistrer')}</button></div></form>`);
        doc.body.appendChild(dlg);
        dlg.addEventListener('close', () => { if (dlg._res) { const r = dlg._res; dlg._res = null; r(null); } });
        dlg.querySelector('[data-code="non"]').addEventListener('click', () => { const r = dlg._res; dlg._res = null; fermerDialogue(dlg); if (r) r(null); });
        dlg.querySelector('form').addEventListener('submit', ev => {
          ev.preventDefault();
          const a = $('#code-1').value, b = $('#code-2').value;
          if (a.length < 4) { texte($('#code-erreur'), t('codeTropCourt')); return; }
          if (a !== b) { texte($('#code-erreur'), t('codesDifferents')); return; }
          const r = dlg._res; dlg._res = null;
          $('#code-1').value = ''; $('#code-2').value = '';
          fermerDialogue(dlg);
          if (r) r(a);
        });
      }
      texte($('#code-erreur'), '');
      dlg._res = res;
      ouvrirDialogue(dlg);
      $('#code-1').focus();
    });
  }

  function repondreConfirmation(valeur) {
    const dlg = $('#dlg-confirm');
    const r = resolutionConfirmation;
    resolutionConfirmation = null;
    fermerDialogue(dlg);
    if (r) r(valeur);
  }

  function montrer(vue) {
    if (verrouille) vue = 'verrou';    // rien d'autre ne s'affiche tant que le code n'est pas donné
    vueCourante = vue;
    if (vue !== 'installation') { clearInterval(minuteurSonde); minuteurSonde = null; }
    ['broker', 'liste', 'socle', 'verrou', 'installation', 'reglages'].forEach(v => {
      const el = $('#vue-' + v);
      if (el) el.style.display = (v === vue) ? 'block' : 'none';
    });
    doc.body.dataset.vue = vue;
    doc.documentElement.scrollTop = 0;
    dessiner();
    noterAdresse();
  }

  // --- Adresse de la page : #/<socle>[/<rubrique> | /zone/<n>] -------------
  // Le bouton retour du téléphone ferme la feuille au lieu de quitter
  // l'application, un rechargement rouvre le même écran, une notification
  // ouvre son socle. Aller vers un autre écran empile une entrée ; remonter
  // depuis l'application passe par l'historique quand l'entrée précédente est
  // celle où l'on retourne (remonter()), sinon réécrit l'entrée courante :
  // jamais un écran déjà quitté ne revient au retour suivant.
  // Les onglets (courbes, horaires, réglages) et l'écran d'une zone ont
  // l'accueil du terrarium pour parent. Les feuilles ouvertes depuis un onglet
  // ont cet onglet : les plages et les vacances sous Horaires, les rubriques
  // sous Réglages.
  const SOUS_PANNEAUX = Object.assign({ plages: 'programme', vacances: 'programme' }, Object.fromEntries(RUBRIQUES.map(r => [r[0], 'menu'])));
  const TITRES = Object.assign({ plages: 'plTitre', vacances: 'vacTitre' }, Object.fromEntries(ONGLETS.concat(RUBRIQUES)));
  const RETOURS = { programme: 'retourProgrammation', menu: 'retourMenu' };
  const PANNEAUX = Object.keys(TITRES).filter(k => k !== 'etat');
  // WebKit (Safari, et tout navigateur sur iPhone) : une page rechargée après
  // un retour dans des entrées empilées par pushState peut planter (bug WebKit
  // 300402, Navigation::initializeForNewWindow ; vu en intégration continue).
  // Là, l'adresse suit l'écran sans rien empiler : rechargement, liens et
  // notifications marchent, et l'iPhone n'a pas de bouton retour à intercepter.
  const EMPILER = !/AppleWebKit\/(?!537\.36)/.test(navigator.userAgent || '');
  function adresseCourante() {
    if (vueCourante === 'liste') return '#/';
    if (vueCourante === 'reglages') return pageReglages === 'menu' ? '#/reglages' : '#/reglages/' + pageReglages;
    if (vueCourante !== 'socle' || !socleOuvert) return null;   // verrou, installation, broker : l'adresse ne bouge pas
    const base = '#/' + encodeURIComponent(socleOuvert);
    if (panneauActif === 'zone') return `${base}/zone/${zoneOuverte + 1}`;
    return PANNEAUX.includes(panneauActif) ? `${base}/${panneauActif}` : base;
  }
  const adresseActuelle = () => (location.hash && location.hash !== '#' ? location.hash : '#/');
  const segments = a => a.replace(/^#\/?/, '').split('/').filter(Boolean);
  const profondeur = a => { const p = segments(a); return p[1] === 'zone' ? 2 : p.length; };
  const parentDe = a => {
    const p = segments(a);
    if (p.length === 2 && SOUS_PANNEAUX[p[1]]) return `#/${p[0]}/${SOUS_PANNEAUX[p[1]]}`;
    return profondeur(a) === 2 ? '#/' + p[0] : profondeur(a) === 1 ? '#/' : null;
  };
  // Tous les écrans au-dessus d'une adresse, du parent jusqu'à la liste.
  const ancetres = a => { const r = []; for (let p = parentDe(a); p; p = parentDe(p)) r.push(p); return r; };
  /** @param {boolean} [remplacer] d'un onglet à l'autre : l'entrée courante est réécrite */
  function noterAdresse(remplacer) {
    if (routeEnCours) return;
    const a = adresseCourante(), h = adresseActuelle();
    if (!a || a === h) return;
    try {
      if (!EMPILER) history.replaceState({ terrarium: true, avant: null }, '', a);
      // Remonter (vers le parent, ou plus haut), ou passer d'un onglet à
      // l'autre, réécrit l'entrée courante : celle d'avant ne change pas, son
      // adresse reste celle notée (pas forcément le parent : on peut venir
      // d'ailleurs, des réglages par exemple).
      else if (remplacer || ancetres(h).includes(a)) history.replaceState({ terrarium: true, avant: history.state && history.state.terrarium ? history.state.avant : null }, '', a);
      else history.pushState({ terrarium: true, avant: h }, '', a);
    } catch (e) { /* file:// d'un vieux navigateur : l'écran change, l'adresse non */ }
  }
  // Le retour de l'application (flèche d'une feuille, Échap, le nom du
  // terrarium, l'onglet Accueil). Une feuille ramène d'où l'on venait (les
  // vacances ouvertes depuis l'accueil y retournent, pas aux horaires), les
  // réglages de l'application ouverts depuis un terrarium aussi ; les autres
  // écrans ramènent à leur parent. C'est le retour du téléphone quand l'entrée
  // précédente est justement cet écran — l'écran change à l'arrivée du
  // popstate —, sinon l'écran change tout de suite.
  // D'où vient l'écran affiché : « avant », l'adresse de l'entrée précédente de
  // l'historique quand elle est la nôtre, et « o », l'écran d'où il a été
  // ouvert (une feuille, ou les réglages de l'application depuis un terrarium).
  function provenance() {
    const a = adresseCourante(), etat = history.state;
    const avant = EMPILER && a && a === adresseActuelle() && etat && etat.terrarium ? etat.avant : null;
    const feuille = vueCourante === 'socle' && !ONGLETS.some(g => g[0] === panneauActif);
    const o = feuille ? (origineFeuille && origineFeuille.pour === panneauActif ? origineFeuille : null)
      : vueCourante === 'reglages' && origineReglages && (pageReglages === 'menu' || pageReglages === origineReglages.pour) ? origineReglages : null;
    return { a, avant, feuille, o };
  }
  function remonter() {
    const { a, avant, feuille, o } = provenance();
    if (avant && (feuille || avant === (o ? o.adresse : parentDe(a)))) {
      try { history.back(); return; } catch (e) { /* repli ci-dessous */ }
    }
    if (o) { origineReglages = null; ouvrirEcran(o); origineFeuille = null; }
    else if (vueCourante === 'socle' && SOUS_PANNEAUX[panneauActif]) api.panneau(SOUS_PANNEAUX[panneauActif]);
    else if (vueCourante === 'socle' && panneauActif !== 'etat') api.panneau('etat');
    else if (vueCourante === 'reglages' && pageReglages !== 'menu') api.reglagesApp('menu');
    else montrer('liste');
  }
  // Retour du téléphone, ou arrivée d'un retour lancé par remonter().
  function surRetour() {
    if (!verrouille) suivreAdresse(false);
  }
  function lireAdresse(h) {
    const m = /^#\/([^/]*)(?:\/zone\/([1-9])|\/([a-z]+))?$/.exec(h || '');
    if (!m) return null;
    let id;
    try { id = m[1] ? decodeURIComponent(m[1]) : null; } catch (e) { return null; }
    // #/reglages[/page] : les réglages de l'application (un socle de ce nom, s'il existait, passerait avant).
    if (id === 'reglages' && !m[2] && !socle(id)) return { id: null, reglages: m[3] && PAGES_REGLAGES.includes(m[3]) ? m[3] : 'menu' };
    return { id, zone: m[2] ? Number(m[2]) - 1 : null, panneau: m[3] && PANNEAUX.includes(m[3]) ? m[3] : null };
  }
  // L'écran de terrarium affiché, noté pour y revenir (ouvrirEcran()) depuis
  // « pour » : une feuille, ou une page des réglages de l'application.
  /** @returns {Origine} */
  const ecranCourant = pour => ({ pour, id: socleOuvert, zone: panneauActif === 'zone' ? zoneOuverte : null,
    panneau: PANNEAUX.includes(panneauActif) ? panneauActif : null, adresse: adresseCourante() });
  // L'écran d'un terrarium que désigne une adresse lue (accueil, zone, onglet, feuille).
  function ouvrirEcran(r) {
    if (vueCourante !== 'socle' || socleOuvert !== r.id) api.ouvrir(r.id);
    const nbZones = (etats[r.id] && etats[r.id].zones && etats[r.id].zones.length) || 2;
    if (r.zone !== null && r.zone < nbZones) api.zone(r.zone);
    else if (r.panneau) { if (panneauActif !== r.panneau) api.panneau(r.panneau); }
    else if (panneauActif !== 'etat') api.panneau('etat');
  }
  // Applique l'adresse. Au démarrage, une adresse profonde (rechargement,
  // notification) reçoit ses écrans parents dans l'historique : le retour
  // passe par l'onglet ou l'accueil du terrarium, puis par la liste.
  function suivreAdresse(demarrage) {
    if (vueCourante === 'broker') {          // pas encore connecté : seule l'adresse technique compte
      if (location.hash === '#/technique' && etapeAccueil !== 'technique') api.accueil('technique');
      return;
    }
    const r = lireAdresse(location.hash);
    const ouvrable = !!(r && r.id && socle(r.id));
    routeEnCours = true;
    try {
      if (r && r.reglages) {
        if (vueCourante !== 'reglages' || pageReglages !== r.reglages) api.reglagesApp(r.reglages);
      } else if (!ouvrable) {
        if (vueCourante === 'socle' || vueCourante === 'reglages') montrer('liste');
      } else ouvrirEcran(r);
    } finally { routeEnCours = false; }
    // Une entrée déjà à nous (rechargement) a déjà ses parents dans l'historique.
    if (!EMPILER || !demarrage || !r || !(r.id || r.reglages) || (history.state && history.state.terrarium)) return;
    try {
      const ici = /** @type {string} */ (adresseCourante());     // liste, réglages ou socle : toujours une adresse
      history.replaceState({ terrarium: true, avant: null }, '', '#/');
      // Chaque parent, du socle jusqu'à l'écran ouvert (accueil, feuille, sous-feuille).
      const chaine = [];
      for (let a = ici; a && a !== '#/'; a = parentDe(a)) chaine.unshift(a);
      let avant = '#/';
      for (const a of chaine) { history.pushState({ terrarium: true, avant }, '', a); avant = a; }
    } catch (e) { /* file:// d'un vieux navigateur */ }
  }


  function peindreVerrou() {
    const actif = codeVerrouActif(), dispo = cryptoDispo();
    const d = $('#btn-definir-code'), r = $('#btn-retirer-code'), v = $('#btn-verrouiller'), m = $('#verrou-min');
    if (d) d.hidden = actif || !dispo;
    if (r) r.hidden = !actif;
    if (v) v.hidden = !actif;
    if (m) { m.hidden = !actif; const lab = m.closest('label'); if (lab) lab.hidden = !actif; if (m.value !== String(verrouMinutes())) m.value = String(verrouMinutes()); }
  }

  function dessiner() {
    peindreVerrou();
    if (vueCourante === 'liste') dessinerListe();
    else if (vueCourante === 'socle') dessinerSocle();
    else if (vueCourante === 'installation') dessinerInstallation();
    else if (vueCourante === 'reglages') dessinerReglages();
    else if (vueCourante === 'broker') dessinerAccueil();
    peindreVersion();
  }

  function peindreVersion() {
    if (versionApp && versionApp.firmware) invalider();   // la carte « Mise à jour » dépend de la version publiée
    const el = $('#version-app');
    const v = versionApp ? `v${versionApp.version}` + (versionApp.commit ? ` · ${String(versionApp.commit).slice(0, 7)}` : '') : t('versionDev');
    texte(el, 'Terrariums ' + v);
  }

  // ------------------------------------------------------------ composants
  // Sous un défaut, ce que l'on vérifie d'abord, sans ouvrir la documentation.
  const CONSEILS_DEFAUT = { 'SONDE': 'conseilSonde', 'SURCHAUFFE': 'conseilSurchauffe',
    'SONDE FIGEE': 'conseilFigee', 'CHAUFFE SANS EFFET': 'conseilInefficace' };

  // Températures : une décimale, virgule en français (« 30,6° »).
  const deg = v => (v === undefined || v === null || isNaN(v)) ? '—'
    : Number(v).toLocaleString(langue === 'en' ? 'en-GB' : 'fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const nomZone = (z, i) => esc((z && z.nom) || t('zoneN', { n: i + 1 }));
  const etatZone = z => z.autotune ? t('autotuneEnCours') : z.chauffe ? t('chauffePct', { p: +z.demande || 0 })
    : +z.demande > 0 ? t('attendPct', { p: +z.demande }) : t('auRepos');
  // Jauge de demande : du SVG plutôt qu'un style en ligne, que la CSP refuse.
  const jauge = (p, actif) => `<svg class="jauge${actif ? ' active' : ''}" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="4" rx="2"/><rect width="${Math.max(0, Math.min(100, p))}" height="4" rx="2"/></svg>`;
  const conseil = z => z.defaut && CONSEILS_DEFAUT[z.defaut] ? `<span class="conseil">${t(CONSEILS_DEFAUT[z.defaut])}</span>` : '';

  // Période en cours d'une zone, d'après l'horloge du socle (à défaut, celle du
  // téléphone) : jour ou nuit, et l'heure du prochain basculement.
  function periodeZone(z, e) {
    if (z && (z.periode === 'jour' || z.periode === 'nuit') && z.suivanteA !== undefined)
      return { jour: z.periode === 'jour', fin: +z.suivanteA, plage: z.plage || null };
    if (!z || z.debutJour === undefined || z.debutNuit === undefined) return null;
    const h = /(\d{2}):(\d{2})/.exec(String(e.heure || '').slice(11));
    const d = new Date();
    const m = h ? +h[1] * 60 + +h[2] : d.getHours() * 60 + d.getMinutes();
    const jour = (m - z.debutJour + 1440) % 1440 < (z.debutNuit - z.debutJour + 1440) % 1440;
    return { jour, fin: jour ? z.debutNuit : z.debutJour };
  }

  // La ligne d'état d'un socle : une pastille qui dit l'essentiel, puis, quand
  // tout va bien, la période en cours et son icône (lune ou soleil).
  const PERIODES = [['nuitJusqua', 'i-lune'], ['jourJusqua', 'i-soleil']];
  function ligneEtat(e) {
    const zs = e.zones;
    const k = zs.findIndex(z => z && z.defaut);
    const periode = (ic, lib) => `<span class="sr-only"> · </span><span class="etat-periode">${icone(ic)}<span>${lib}</span></span>`;
    let c = 'ok', txt = t('toutVaBien'), suite = '';
    if (!e.enLigne) { c = 'eteint'; txt = e.horsLigneDepuis ? t('horsLigneDepuis', { h: heureOuJour(e.horsLigneDepuis) }) : t('horsLigne'); }
    else if (silencieux(e)) { c = 'warn'; txt = t('silencieux', { m: minutesSilence(e) }); }
    else if (k >= 0) { c = 'ko'; txt = t('defautDans', { d: esc(zs[k].defaut), z: nomZone(zs[k], k) }); }
    else if (e.entretienS > 0) { c = 'warn'; txt = t('entretienMin', { m: Math.ceil(e.entretienS / 60) }); }
    else {
      const p = periodeZone(zs[0], e);
      if (zs[0] && zs[0].vacances) suite = periode('i-valise', t('enVacances'));
      else if (p && p.plage) suite = periode('i-horloge', t('plageJusqua', { p: esc(p.plage), h: enHHMM(p.fin) }));
      else if (p) suite = periode(PERIODES[+p.jour][1], t(PERIODES[+p.jour][0], { h: enHHMM(p.fin) }));
    }
    return `<p class="ligne-etat ${c}"><span class="etat-court">${txt}</span>${suite}</p>`;
  }

  // Le terrarium : la photo de son espèce (un rendu par thème, que la feuille
  // de style pose en fond) et, sur la grande, un calque de lueur par zone.
  // L'élément n'est posé qu'une fois : seules les lueurs changent ensuite
  // (eclairer()), l'image ne clignote donc pas à chaque mesure.
  const especeDe = s => (Object.keys(ESPECES).includes(s.espece) ? s.espece : 'autre');
  // Le nom de l'espèce d'un terrarium ; rien tant qu'elle n'est pas choisie.
  const nomEspece = s => (Object.keys(ESPECES).includes(s.espece) ? t(ESPECES[s.espece].nom) : '');
  const terrarium = (espece, vignette) => `<div class="terrarium${vignette ? ' vignette' : ''}" data-espece="${espece}" aria-hidden="true">${vignette ? ''
    : '<span class="halo" data-zone="0"></span><span class="halo" data-zone="1"></span>'}</div>`;
  // Lueur d'une zone : 2 quand elle chauffe, 1 quand elle attend son tour, 0
  // sinon (zone inconnue ou en défaut, socle hors ligne).
  function lueur(e, i) {
    const z = e.zones[i];
    if (!z || z.defaut || !e.enLigne) return 0;
    return z.chauffe ? 2 : +(+z.demande > 0);
  }
  function eclairer(photo, e) {
    photo.querySelectorAll('.halo').forEach((h, i) => {
      const f = lueur(e, i);
      h.classList.toggle('chauffe', f === 2);
      h.classList.toggle('attend', f === 1);
    });
  }

  // Une zone sur la carte d'un terrarium (liste) : un point de sa couleur et sa
  // température ; son nom et son état sont dits aux lecteurs d'écran.
  function zoneListe(z, i) {
    if (!z) return `<span class="zl squelette" aria-busy="true"><span class="sr-only">${t('attenteDonnees')}</span><span class="os os-1"></span></span>`;
    const panne = !!z.defaut;
    return `<span class="zl"><i class="point-zone z${i}" aria-hidden="true"></i><span class="sr-only">${nomZone(z, i)} : </span>
      <span class="moyen${panne ? ' panne' : ''}">${panne ? '—' : deg(z.temp) + '°'}</span>
      <span class="sr-only"> · ${panne ? t('defautLib', { d: esc(z.defaut) })
        : t(z.chauffe ? 'chauffeCible' : +z.demande > 0 ? 'attendCible' : 'reposCible', { v: deg(z.consigne) })}</span></span>`;
  }

  // Une zone sur l'accueil du terrarium : son nom et sa pastille (flamme pour
  // le point chaud, flocon pour la zone fraîche, pleine quand elle chauffe),
  // le grand chiffre, la cible, la jauge ; un appui ouvre son écran.
  const ICONES_ZONE = ['i-flamme', 'i-flocon'];
  const grandDeg = z => (z.defaut ? '—' : `${deg(z.temp)}<span class="unite">°</span>`);
  function zoneAccueil(z, i, e) {
    if (!z) return `<div class="zone-accueil squelette" aria-busy="true"><span class="sr-only">${t('attenteDonnees')}</span><span class="os os-1"></span><span class="os os-2"></span><span class="os os-3"></span></div>`;
    const tete = active => `<span class="tuile-tete"><span class="nom">${nomZone(z, i)}</span><span class="pastille-zone${active ? ' active' : ''}">${icone(ICONES_ZONE[i])}</span></span>`;
    if (!e.enLigne) {
      return `<button type="button" class="zone-accueil eteinte" data-action="zone" data-z="${i}">${tete(false)}
        <span class="grand">${grandDeg(z)}</span>
        <span class="sous">${t('cibleDeg', { v: deg(z.consigne) })}</span>
        <span class="etat-zone calme">${e.derniereMaj ? t('releveA', { h: heureOuJour(e.derniereMaj) }) : t('horsLigne')}</span>
      </button>`;
    }
    const panne = !!z.defaut;
    return `<button type="button" class="zone-accueil" data-action="zone" data-z="${i}">${tete(z.chauffe)}
      <span class="grand${panne ? ' panne' : ''}">${grandDeg(z)}</span>
      <span class="sous">${t('cibleDeg', { v: deg(z.consigne) })}</span>
      ${jauge(panne ? 0 : +z.demande || 0, z.chauffe)}
      <span class="etat-zone${panne ? ' ko' : z.chauffe ? '' : ' calme'}">${panne ? t('defautLib', { d: esc(z.defaut) }) : etatZone(z)}</span>
      ${z.derive ? `<span class="badge warn">${t('derive')}</span>` : ''}${z.tropChaud ? `<span class="badge warn">${t('tropChaud')}</span>` : ''}
    </button>`;
  }

  // Un défaut, socle en ligne : la carte dit quelle zone est coupée, ce que
  // l'on vérifie d'abord, et offre de lever le défaut une fois la cause réglée.
  function carteSouci(s, e) {
    const k = e.zones.findIndex(z => z && z.defaut), z = e.zones[k];
    return `<h2>${t('souciTitre', { z: nomZone(z, k) })}</h2><p>${t('defautLib', { d: esc(z.defaut) })}</p><p>${conseil(z)}</p>
      <div class="boutons deux"><button type="button" class="btn" data-action="cmd" data-cmd="reset"${lectureSeule(s) ? ' aria-disabled="true"' : ''}>${icone('i-reprendre')}${t('leverDefauts')}</button>
        <button type="button" class="btn btn-secondaire" data-action="reglagesApp" data-page="aide">${t('aiTitre')}</button></div>`;
  }

  // Les écrans qui ne vivent que de réponses du socle : grisés tant qu'il ne
  // répond pas. Les courbes (historique local), les alertes, le service et
  // « Nom et animal » (gardés sur ce téléphone) restent ouverts.
  const SOCLE_REQUIS = ['reglages', 'programme', 'securite', 'general', 'maj', 'journal'];
  const essaisSocle = {};           // id -> { enCours, dernier } : « Réessayer » de la carte hors ligne
  // 14:12 aujourd'hui, « hier 14:12 » ou la date au-delà.
  function heureOuJour(ms) {
    const d = new Date(ms), maintenant = new Date(), hh = d.toTimeString().slice(0, 5);
    if (d.toDateString() === maintenant.toDateString()) return hh;
    if (d.toDateString() === new Date(maintenant.getTime() - 86400000).toDateString()) return t('hierA', { h: hh });
    return d.toLocaleString(langue === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function carteHorsLigne(s, e) {
    const zs = e.zones.filter(Boolean);
    const max = zs.length && zs.every(z => z.max !== undefined) ? deg(Math.min(...zs.map(z => +z.max))) + '°' : null;
    const essai = essaisSocle[s.id] || {};
    const etat = essai.enCours ? t('hlRecherche')
      : essai.dernier ? t('hlToujoursRien', { h: heureOuJour(essai.dernier) }) : t('hlPrevenu');
    const sante = e.sante || {};
    const hote = String(sante.hote || s.id).toLowerCase().replace(/\.local$/, '');
    const adresse = /^[\d.]+$/.test(String(sante.ip || '')) ? `http://${sante.ip}/` : `http://${hote}.local/`;
    return `<h2>${t('hlTitre')}</h2>
      <p class="aide">${max ? t('hlTexteMax', { m: max }) : t('hlTexte')}${e.derniereMaj ? ' ' + t('hlDate', { h: heureOuJour(e.derniereMaj) }) : ''}</p>
      <ol class="etapes-hl"><li>${t('hlEtape1')}</li><li>${t('hlEtape2')}</li><li>${t('hlEtape3')}</li></ol>
      <p class="aide" role="status" aria-live="polite">${etat}</p>
      <div class="boutons deux"><button type="button" class="btn" data-action="reessayerSocle"${essai.enCours ? ' disabled' : ''}>${essai.enCours ? t('hlRechercheBouton') : t('reessayer')}</button>
        <a class="btn btn-secondaire" href="${esc(adresse)}" target="_blank" rel="noopener noreferrer">${t('hlPageLocale')}</a></div>`;
  }

  // Appelée pour un socle silencieux (silencieux(e) : en ligne, dernière nouvelle datée).
  const minutesSilence = e => Math.floor((Date.now() - e.derniereMaj) / 60000);
  const silencieux = e => !!(e.enLigne && e.derniereMaj && Date.now() - e.derniereMaj > SILENCE_MS);

  // Compatibilité de protocole : un socle plus récent que l'application, ou
  // l'inverse, est signalé sans bloquer ce qui marche encore.
  function badgeProto(e) {
    if (e.proto !== undefined && e.proto > PROTO_APP) return `<span class="badge warn">${t('majAppli')}</span>`;
    if (e.version && e.proto === undefined) return `<span class="badge neutre">${t('majSocle')}</span>`;
    return '';
  }

  // ------------------------------------------------------------------- liste
  const cartes = new Map();         // id -> <article>, pour ne reconstruire que ce qui change

  function dessinerListe() {
    const conteneur = $('#socles');
    texte($('#reglages-resume'), resumeConnexion());
    $('#ajout-socle').hidden = !config.socles.length;     // l'écran vide a son propre bouton

    if (!config.socles.length) {
      cartes.forEach(c => c.remove()); cartes.clear();
      peindre($('#bandeau-liste'), '');
      peindre(conteneur, `<div class="carte etat-vide">${terrarium('autre', true)}
        <h2>${t('aucunSocle')}</h2><p class="aide">${t('aucunSocleAide')}</p>
        <button type="button" class="btn btn-grand mt" data-action="ajoutSocle">${icone('i-plus')}${t('installerSocle')}</button></div>`);
      return;
    }
    if (!cartes.size) { html(conteneur, ''); memo.delete(conteneur); }

    // En tête de liste, ce qui demande l'attention : un défaut, ou un socle
    // dont le broker a annoncé l'absence.
    const n = config.socles.filter(s => {
      const e = etats[s.id];
      return e && ((e.statutRecu && !e.enLigne) || e.zones.some(z => z && z.defaut));
    }).length;
    peindre($('#bandeau-liste'), n ? `<p class="bandeau-attention" role="status">${icone('i-alerte')}${t(n > 1 ? 'attentionN' : 'attention1', { n })}</p>` : '');

    // Vue compacte (une ligne par socle) et groupes (U9) : les titres de
    // groupe sont des éléments de la liste comme les cartes, clés « g:<nom> ».
    const compacte = vueCompacte();
    conteneur.classList.toggle('compacte', compacte);
    const vus = new Set();
    let rang = 0;
    const placer = el => { if (conteneur.children[rang] !== el) conteneur.insertBefore(el, conteneur.children[rang] || null); rang++; };
    ordreAffichage(false).forEach(it => {
      if (it.type === 'groupe') {
        const cle = 'g:' + it.nom;
        vus.add(cle);
        let titre = cartes.get(cle);
        if (!titre) { titre = doc.createElement('h3'); titre.className = 'titre-groupe'; cartes.set(cle, titre); }
        texte(titre, it.nom);
        placer(titre);
        return;
      }
      const s = it.socle;
      vus.add(s.id);
      let carte = cartes.get(s.id);
      if (!carte) {
        carte = doc.createElement('div');
        carte.className = 'carte socle';
        carte.tabIndex = 0;
        carte.setAttribute('role', 'button');
        carte.dataset.action = 'ouvrir';
        carte.dataset.id = s.id;
        cartes.set(s.id, carte);
      }
      const e = etats[s.id] || { enLigne: false, zones: [] };
      const zones = e.zones;
      carte.classList.toggle('alerte', zones.some(z => z && z.defaut));
      carte.classList.toggle('compacte', compacte);
      // La vignette n'est posée qu'une fois par forme de carte (compacte, ou
      // l'espèce de sa photo) : seuls le titre, les mesures et l'état sont repeints.
      const forme = compacte ? 'compacte' : especeDe(s);
      if (carte.dataset.forme !== forme) {
        carte.dataset.forme = forme;
        memo.delete(carte);
        html(carte, compacte ? '' : `<div class="socle-tete"><span class="socle-photo">${terrarium(forme, true)}</span>
          <div class="socle-titre" data-r="titre"></div>${icone('i-suite')}</div><div data-r="etat"></div>`);
      }
      if (compacte) peindre(carte, ligneCompacte(s, e));
      else {
        peindre(carte.querySelector('[data-r="titre"]'), `<h2>${esc(s.nom || s.id)}</h2><p class="socle-sous">${nomEspece(s)}</p>
          <div class="socle-zones">${[0, 1].map(k => zoneListe(zones[k], k)).join('')}</div>`);
        peindre(carte.querySelector('[data-r="etat"]'), ligneEtat(e) + zones.filter(Boolean).map(conseil).join(''));
      }
      placer(carte);
    });
    cartes.forEach((el, cle) => { if (!vus.has(cle)) { el.remove(); cartes.delete(cle); } });
  }

  // --- Groupes et ordre des socles (U9). Les groupes sont des noms
  // (config.groupes, dans l'ordre) ; un socle en porte un ou aucun. À
  // l'affichage, les socles sans groupe viennent d'abord, puis chaque groupe
  // et ses socles, dans l'ordre de config.socles.
  const groupesConfig = () => (Array.isArray(config.groupes) ? config.groupes.filter(g => typeof g === 'string' && g) : []);
  const groupeDe = s => (s.groupe && groupesConfig().includes(s.groupe) ? s.groupe : null);
  /** @param {boolean} avecVides */
  function ordreAffichage(avecVides) {
    /** @type {Array<{type: string, socle?: any, nom?: string}>} */
    const ordre = config.socles.filter(s => !groupeDe(s)).map(s => ({ type: 'socle', socle: s }));
    groupesConfig().forEach(g => {
      const membres = config.socles.filter(s => groupeDe(s) === g);
      if (!membres.length && !avecVides) return;
      ordre.push({ type: 'groupe', nom: g });
      membres.forEach(s => ordre.push({ type: 'socle', socle: s }));
    });
    return ordre;
  }
  function vueCompacte() {
    try { return localStorage.getItem(CLE_COMPACTE) === '1'; } catch (e) { return false; }
  }
  // Une ligne : pastille d'état, nom, et la température de chaque zone (un
  // point de couleur la désigne ; le chiffre reste dans la couleur du texte).
  function ligneCompacte(s, e) {
    const zs = e.zones;                          // un état connu, ou { enLigne: false, zones: [] }
    const k = zs.findIndex(z => z && z.defaut);
    const etat = !e.enLigne ? ['eteint', t('horsLigne')] : k >= 0 ? ['ko', t('defautDans', { d: esc(zs[k].defaut), z: nomZone(zs[k], k) })]
      : silencieux(e) ? ['warn', t('silencieux', { m: minutesSilence(e) })] : ['ok', t('toutVaBien')];
    const temp = (z, i) => `<span class="t-compacte${z && z.defaut ? ' ko' : ''}"><i class="point-zone z${i}" aria-hidden="true"></i>${!z || z.defaut ? '—' : deg(z.temp) + '°'}</span>`;
    return `<span class="pastille-etat ${etat[0]}" aria-hidden="true"></span><span class="nom-compact">${esc(s.nom || s.id)}<span class="sr-only"> · ${etat[1]}</span></span>${temp(zs[0], 0)}${temp(zs[1], 1)}`;
  }
  function resumeConnexion() {
    if (!config.broker) return '';
    let h = config.broker.url;
    try { h = new URL(config.broker.url).host; } catch (e) { /* adresse brute */ }
    return config.broker.compte ? t('compteSans', { e: config.broker.user, h }) : t('brokerAffiche', { h });
  }

  // ------------------------------------------------- réglages de l'application
  // Une page d'entrée (#/reglages) et ses sous-pages (#/reglages/<page>).
  function themeChoisi() {
    try { const v = localStorage.getItem(CLE_THEME); return v === 'clair' || v === 'sombre' ? v : 'auto'; } catch (e) { return 'auto'; }
  }
  // Le thème choisi l'emporte sur celui du téléphone ; la barre du navigateur suit.
  function appliquerTheme() {
    const th = themeChoisi(), racine = doc.documentElement;
    if (th === 'auto') delete racine.dataset.theme; else racine.dataset.theme = th;
    doc.querySelectorAll('meta[name="theme-color"]').forEach(m => {
      const sombre = th === 'auto' ? /dark/.test(String(m.getAttribute('media'))) : th === 'sombre';
      m.setAttribute('content', sombre ? '#0e1210' : '#f2f4ef');
    });
  }
  const pageStatique = nom => nom + (langue === 'en' ? '.en.html' : '.html');
  const ligneRg = (attributs, lib, droite = '') => `<button type="button" class="ligne-reglage" ${attributs}><span class="lib">${lib}</span>${droite}${icone('i-suite')}</button>`;
  const lienRg = (href, lib) => `<a class="ligne-reglage" href="${href}"><span class="lib">${lib}</span>${icone('i-suite')}</a>`;
  const sectionRg = (id, titre, interieur) => `<section class="groupe-reglages" aria-labelledby="${id}"><h3 class="titre-section" id="${id}">${titre}</h3>${interieur}</section>`;

  function structureMenuReglages() {
    const theme = themeChoisi();
    const seg = (v, cle) => `<button type="button" data-action="theme" data-theme="${v}" aria-pressed="${theme === v}">${t(cle)}</button>`;
    const minutes = [[0, t('verrouJamais')], [1, '1 min'], [5, '5 min'], [15, '15 min'], [60, '1 h']]
      .map(([v, lib]) => `<option value="${v}">${lib}</option>`).join('');
    return `<button type="button" class="carte-compte" id="btn-mon-compte" data-action="monCompte" hidden><span class="avatar" data-r="initiales" aria-hidden="true"></span>
        <span class="lib"><strong>${t('tonCompte')}</strong><small data-r="email"></small></span>${icone('i-suite')}</button>
      ${sectionRg('rg-socles', t('rgSocles'), ligneRg('data-action="reglagesApp" data-page="organiser"', t('organiserSocles'), '<span class="valeur" data-r="nb"></span>')
        + ligneRg('id="ligne-partage" data-action="reglagesApp" data-page="partage" hidden', t('paLigne')))}
      ${sectionRg('rg-affichage', t('rgAffichage'), `<label class="ligne-reglage" for="langue-liste"><span class="lib">${t('langueLib')}</span>
          <select id="langue-liste"><option value="fr">Français</option><option value="en">English</option></select></label>
        <div class="ligne-reglage"><span class="lib" id="lib-theme">${t('theme')}</span>
          <div class="segment trois" role="group" aria-labelledby="lib-theme">${seg('clair', 'themeClair')}${seg('sombre', 'themeSombre')}${seg('auto', 'themeAuto')}</div></div>`)}
      ${sectionRg('rg-donnees', t('rgDonnees'), ligneRg('data-action="reglagesApp" data-page="transfert"', t('lienTransfert'))
        + ligneRg('data-action="reglagesApp" data-page="exports"', t('lienExports')))}
      ${estEquipe() ? sectionRg('rg-connexion', t('rgConnexion'), `<div class="ligne-reglage"><span class="lib">${t('serveurLib')}<small id="broker-hote"></small></span>
          <button type="button" class="btn btn-secondaire btn-petit" data-action="oublierBroker">${t('changerServeur')}</button></div>`) : ''}
      ${sectionRg('rg-securite', t('rgSecurite'), `<div class="ligne-reglage"><span class="lib">${t('codeVerrou')}<small data-r="code"></small></span>
          <button type="button" class="btn btn-secondaire btn-petit" id="btn-definir-code" data-action="definirCode" hidden>${t('definirCodeLib')}</button>
          <button type="button" class="btn btn-secondaire btn-petit" id="btn-retirer-code" data-action="retirerCode" hidden>${t('retirerCodeLib')}</button></div>
        <label class="ligne-reglage" for="verrou-min" hidden><span class="lib">${t('verrouillerApres')}</span><select id="verrou-min" hidden>${minutes}</select></label>
        <button type="button" class="ligne-reglage" id="btn-verrouiller" data-action="verrouiller" hidden><span class="lib">${t('verrouillerMaintenant')}</span>${icone('i-cadenas')}</button>`)}
      ${sectionRg('rg-aide', t('rgAide'), ligneRg('data-action="reglagesApp" data-page="aide"', t('aideNotice'))
        + `<button type="button" class="ligne-reglage" data-action="installer"${evenementInstall ? '' : ' hidden'}><span class="lib">${t('installerAppli')}</span>${icone('i-telecharger')}</button>`
        + lienRg(pageStatique('confidentialite'), t('conditionsLib')) + lienRg(pageStatique('mentions-legales'), t('mentionsLib')))}
      <div class="zone-effacer"><button type="button" class="btn btn-fantome btn-danger" data-action="effacerTout">${t('toutEffacerTel')}</button>
        <p class="aide centre">${t('toutEffacerAide')}</p></div>`;
  }
  function patcherMenuReglages() {
    const r = k => $(`#reglages [data-r="${k}"]`);
    texte(r('nb'), String(config.socles.length));
    const bc = $('#btn-mon-compte');
    if (bc) bc.hidden = !serveur.actif();
    const lp = $('#ligne-partage');
    if (lp) lp.hidden = !serveur.actif();
    const qui = (config.broker && config.broker.user) || '';
    texte(r('email'), qui);
    texte(r('initiales'), (qui.replace(/@.*/, '').split(/[^A-Za-zÀ-ÿ0-9]+/).filter(Boolean).slice(0, 2).map(x => x[0]).join('') || '?').toUpperCase());
    texte($('#broker-hote'), resumeConnexion());
    texte(r('code'), codeVerrouActif() ? t('codeActifLib') : t('codeInactifLib'));
    peindreVerrou();
    const l = /** @type {any} */ ($('#langue-liste'));
    if (l && l.value !== langue) l.value = langue;
  }

  // --- Aide dans l'application : recherche dans la notice (index construit
  // avec elle, servi hors ligne), dépannage, questions fréquentes, support.
  const ai = { index: /** @type {any} */ (null), chargement: false, q: '' };
  const FAQ = ['aiFaqDefaut', 'aiFaqMuet', 'aiFaqInternet', 'aiFaqCoupure', 'aiFaqTour', 'aiFaqSupport'];
  function structureAide() {
    if (!ai.index && !ai.chargement && typeof fetch === 'function') {
      ai.chargement = true;
      fetch('aide-index.json').then(r => (r.ok ? r.json() : null)).then(d => { ai.index = d || {}; invalider(); }, () => { ai.index = {}; invalider(); });
    }
    return `<div class="recherche-aide">${icone('i-loupe')}<label for="ai-q" class="sr-only">${t('aiChercher')}</label>
        <input id="ai-q" type="search" autocomplete="off" placeholder="${attr(t('aiExemple'))}" value="${attr(ai.q)}"></div>
      <div aria-live="polite" data-r="ai-resultats"></div>
      <section aria-labelledby="ai-faq"><h3 class="titre-section" id="ai-faq">${t('aiFaq')}</h3>
        <div class="faq">${FAQ.map(k => `<details><summary>${t(k)}</summary><p>${t(k + 'R')}</p></details>`).join('')}</div></section>
      <div class="boutons-pile"><a class="btn btn-secondaire" href="${pageStatique('aide')}">${t('aiNotice')}</a>
        <button type="button" class="btn" data-action="aiSupport" data-r="ai-support" hidden>${t('aiSupport')}</button></div>`;
  }
  function patcherAide() {
    const r = k => $(`#reglages [data-r="${k}"]`);
    const sup = r('ai-support');
    if (sup) sup.hidden = !(serveur.actif() && config.socles.some(s => !lectureSeule(s)));
    const q = ai.q.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (q.length < 2) { peindre(r('ai-resultats'), ''); return; }
    const liste = (ai.index && (ai.index[langue] || ai.index.fr)) || [];
    if (!liste.length) { peindre(r('ai-resultats'), ai.index ? `<p class="aide">${t('aiIndexAbsent')}</p>` : `<p class="aide" aria-busy="true">${t('chargementReglages')}</p>`); return; }
    const sansAccent = x => x.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const mots = q.split(/\s+/).filter(Boolean);
    const trouves = liste.map(s => {
      const titre = sansAccent(s.t), corps = sansAccent(s.x);
      if (!mots.every(m => titre.includes(m) || corps.includes(m))) return null;
      const i = corps.indexOf(mots[0]);
      const debut = Math.max(0, i - 60);
      return { s, score: mots.filter(m => titre.includes(m)).length * 10 + (i >= 0 ? 1 : 0),
        extrait: (debut ? '…' : '') + s.x.slice(debut, debut + 160).trim() + (s.x.length > debut + 160 ? '…' : '') };
    }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 6);
    peindre(r('ai-resultats'), trouves.length
      ? `<div class="groupe-reglages">${trouves.map(x => `<a class="ligne-reglage" href="${attr(pageStatique('aide') + '#' + x.s.a)}"><span class="lib">${esc(x.s.t)}<small>${esc(x.extrait)}</small></span>${icone('i-suite')}</a>`).join('')}</div>`
      : `<p class="aide">${t('aiRien', { q: esc(ai.q.trim()) })}</p>`);
  }

  // --- Partager un socle (F12, U4) : qui y a accès, inviter (lecture seule ou
  // réglages, jusqu'à une date), retirer. Le lien est à usage unique (48 h) ;
  // pour « peut régler », il porte aussi le code du socle, dans la partie de
  // l'adresse qui ne quitte jamais le téléphone (#), jamais vers le serveur.
  const pa = { socle: null, droit: 'lecture', jours: 14, acces: /** @type {Record<string, any>} */ ({}), lien: null, envoi: false };
  const sociesTitulaire = () => config.socles.filter(s => !s.partage && ((config.serveur && config.serveur.socles) || []).includes(s.id));
  function structurePartage() {
    const seg = (j, lib) => `<button type="button" data-action="paDuree" data-j="${j}" aria-pressed="false">${lib}</button>`;
    const dans = j => { const d = new Date(Date.now() + j * 86400000); return d.toLocaleDateString(langue === 'en' ? 'en-GB' : 'fr-FR', { day: '2-digit', month: '2-digit' }); };
    return `<p class="aide" data-r="pa-absent" hidden>${t('paSansServeur')}</p>
      <div class="segment" role="group" aria-label="${attr(t('paQuelSocle'))}" data-r="pa-socles"></div>
      <section aria-labelledby="pa-acces" class="groupe-reglages"><h3 class="titre-section" id="pa-acces">${t('paAcces')}</h3><div data-r="pa-liste"></div></section>
      <section aria-labelledby="pa-inv" class="pa-inviter"><h3 class="titre-section" id="pa-inv">${t('paInviter')}</h3>
        <fieldset class="choix-radio"><legend class="sr-only">${t('paDroits')}</legend>
          <label class="option-radio"><input type="radio" name="pa-droit" value="lecture" checked><span><strong>${t('paLecture')}</strong><small>${t('paLectureAide')}</small></span></label>
          <label class="option-radio"><input type="radio" name="pa-droit" value="reglage"><span><strong>${t('paReglage')}</strong><small>${t('paReglageAide')}</small></span></label></fieldset>
        <div class="ligne-jours"><span>${t('paJusqua')}</span><div class="segment trois" role="group" aria-label="${attr(t('paDuree'))}" data-r="pa-durees">${seg(7, dans(7))}${seg(14, dans(14))}${seg(0, t('paSansFin'))}</div></div>
        <div aria-live="polite" data-r="pa-lien"></div>
      </section>
      <button type="button" class="carte-compte mt" data-action="monCompte">${icone('i-telephone')}<span class="lib"><strong>${t('paMesTelephones')}</strong><small>${t('paMesTelephonesAide')}</small></span>${icone('i-suite')}</button>`;
  }
  function chargerPartage(id) {
    pa.acces[id] = { chargement: true };
    serveur.appel('GET', `/api/socles/${encodeURIComponent(id)}/partages`).then(d => { pa.acces[id] = d; invalider(); },
      e => { pa.acces[id] = { erreur: e.message }; invalider(); });
  }
  function patcherPartage() {
    const r = k => $(`#reglages [data-r="${k}"]`);
    const miens = sociesTitulaire();
    const absent = r('pa-absent');
    if (absent) absent.hidden = serveur.actif() && miens.length > 0;
    if (absent && serveur.actif() && !miens.length) texte(absent, t('paAucunSocle'));
    if (!serveur.actif() || !miens.length) { ['pa-socles', 'pa-liste', 'pa-lien'].forEach(k => peindre(r(k), '')); return; }
    if (!miens.some(s => s.id === pa.socle)) { pa.socle = miens[0].id; pa.lien = null; }
    const seg = r('pa-socles');
    if (seg) { seg.hidden = miens.length < 2; seg.classList.toggle('trois', miens.length > 2); }
    peindre(seg, miens.length < 2 ? '' : miens.map(s => `<button type="button" data-action="paSocle" data-id="${attr(s.id)}" aria-pressed="${s.id === pa.socle}">${esc(s.nom || s.id)}</button>`).join(''));
    const d = pa.acces[pa.socle];
    if (!d) chargerPartage(pa.socle);
    const date = ms => new Date(ms).toLocaleDateString(langue === 'en' ? 'en-GB' : 'fr-FR', { day: '2-digit', month: '2-digit' });
    const initiales = n => (String(n).replace(/@.*/, '').split(/[^A-Za-zÀ-ÿ0-9]+/).filter(Boolean).slice(0, 2).map(x => x[0]).join('') || '?').toUpperCase();
    peindre(r('pa-liste'), !d || d.chargement ? `<p class="aide" aria-busy="true">${t('chargementReglages')}</p>`
      : d.erreur ? `<p class="aide">${esc(d.erreur)}</p>`
      : (d.acces || []).map(a => `<div class="ligne-reglage ligne-acces"><span class="avatar${a.droit === 'titulaire' ? '' : ' invite'}" aria-hidden="true">${esc(initiales(a.email || a.login))}</span>
          <span class="lib">${a.moi ? t('paToi') : esc(a.email || a.login)}<small>${a.droit === 'titulaire' ? t('paTitulaire')
            : t(a.droit === 'reglage' ? 'paReglage' : 'paLecture') + ' · ' + (a.jusqua ? t('paJusquau', { d: date(a.jusqua) }) : t('paSansFinMin'))}</small></span>
          ${a.droit === 'titulaire' ? '' : `<button type="button" class="btn btn-petit btn-danger" data-action="paRetirer" data-login="${attr(a.login)}">${t('paRetirer')}</button>`}</div>`).join('')
        + (d.invitations || []).map(i => `<div class="ligne-reglage ligne-acces"><span class="avatar invite" aria-hidden="true">${icone('i-horloge')}</span>
          <span class="lib">${t('paInvitationAttente')}<small>${t(i.droit === 'reglage' ? 'paReglage' : 'paLecture')} · ${t('paExpire', { d: date(i.expire) })}</small></span>
          <button type="button" class="btn btn-petit btn-secondaire" data-action="paAnnuler" data-inv="${attr(i.id)}">${t('annuler')}</button></div>`).join(''));
    const durees = r('pa-durees');
    if (durees) durees.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(+(/** @type {any} */ (b).dataset.j) === pa.jours)));
    doc.querySelectorAll('input[name="pa-droit"]').forEach((/** @type {any} */ el) => { el.checked = el.value === pa.droit; });
    const s = socle(pa.socle);                   // un de mes socles (miens), choisi plus haut
    peindre(r('pa-lien'), pa.lien ? `<div class="lien-pret"><strong>${t('paLienPret', { n: esc(s.nom || pa.socle) })}</strong>
        <small>${t('paLienAide')}</small>${pa.droit === 'reglage' ? `<small class="attention-texte">${t('paLienCode')}</small>` : ''}
        <input class="lien-invitation" readonly value="${attr(pa.lien)}" aria-label="${attr(t('paLienLib'))}">
        <div class="boutons deux"><button type="button" class="btn btn-secondaire" data-action="paCopier">${t('paCopier')}</button>
          <button type="button" class="btn" data-action="paEnvoyer">${t('paEnvoyer')}</button></div></div>`
      : `<button type="button" class="btn btn-plein" data-action="paCreer"${pa.envoi ? ' disabled' : ''}>${t('paCreer')}</button>`);
  }
  async function creerInvitation() {
    const id = pa.socle, s = socle(id || '');
    if (!id || !s || pa.envoi) return;
    pa.envoi = true; invalider();
    try {
      const r = await serveur.appel('POST', `/api/socles/${encodeURIComponent(id)}/invitations`, { droit: pa.droit, jours: pa.jours });
      const base = location.origin + location.pathname;
      pa.lien = `${base}#i/${r.code}${pa.droit === 'reglage' && s.jeton ? '/' + s.jeton : ''}`;
      chargerPartage(id);
    } catch (e) { message(e.message, true); }
    pa.envoi = false; invalider();
  }
  async function partagerLien(envoyer) {
    if (!pa.lien) return;
    const s = socle(pa.socle);                   // un lien n'existe que pour le socle choisi
    if (envoyer && navigator.share) {
      try { await navigator.share({ title: t('paTitreEnvoi'), text: t('paTexteEnvoi', { n: s.nom || pa.socle }), url: pa.lien }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(pa.lien); message(t('paCopie')); }
    catch (e) { message(t('paCopieImpossible'), true); }
  }

  // --- Organiser (U9) : ordre, noms et groupes ; vue compacte ; actions sur
  // plusieurs socles à la fois.
  const orgSelection = new Set();     // socles cochés pour les actions groupées
  let orgSelectionVue = false;        // la sélection a été initialisée (tous les socles en ligne)
  let orgResultat = '';
  function structureOrganiser() {
    return `<section class="groupe-reglages" data-r="ordre"></section>
      <div class="groupe-reglages nu"><button type="button" class="btn btn-pointille" data-action="orgNouveauGroupe">${icone('i-plus')}${t('orgNouveauGroupe')}</button></div>
      ${sectionRg('org-aff', t('rgAffichage'), `<label class="ligne-reglage interrupteur" for="org-compacte"><span class="lib">${t('orgVueCompacte')}<small>${t('orgVueCompacteAide')}</small></span>
          <input type="checkbox" id="org-compacte" role="switch"></label><div data-r="apercu"></div>`)}
      ${sectionRg('org-grp', t('orgActions'), `<div data-r="cases"></div>
        <div class="boutons deux"><button type="button" class="btn btn-secondaire" data-action="orgGroupe" data-cmd="entretien">${t('orgEntretien')}</button>
          <button type="button" class="btn btn-secondaire" data-action="orgGroupe" data-cmd="reset">${t('orgLever')}</button>
          <button type="button" class="btn btn-secondaire" data-action="orgVacances">${t('orgVacances')}</button></div>
        <p class="aide" role="status" aria-live="polite" data-r="resultat"></p>`)}`;
  }
  function vivantOrdre() {
    const ordre = ordreAffichage(true);
    let h = groupesConfig().length ? (ordre[0] && ordre[0].type === 'socle' ? `<h3 class="titre-section">${t('orgSansGroupe')}</h3>` : '')
      : `<h3 class="titre-section">${t('orgOrdreNoms')}</h3>`;
    let n = 0;
    ordre.forEach((it, k) => {
      if (it.type === 'groupe') {
        const vide = !(ordre[k + 1] && ordre[k + 1].type === 'socle');
        h += `<div class="ligne-groupe"><label class="titre-section" for="grp-${k}">${t('orgGroupe', { g: esc(it.nom) })}</label>
          <div class="ligne-groupe-champ"><input id="grp-${k}" class="champ-groupe" data-groupe="${attr(it.nom)}" value="${attr(it.nom)}" maxlength="40" aria-label="${attr(t('orgNomGroupe'))}">
          ${vide ? `<button type="button" class="rond rond-petit" data-action="orgSupprimerGroupe" data-groupe="${attr(it.nom)}" aria-label="${attr(t('orgSupprimerGroupe', { g: it.nom }))}">${icone('i-corbeille')}</button>` : ''}</div>
          ${vide ? `<p class="aide">${t('orgGroupeVide')}</p>` : ''}</div>`;
        n = 0;
        return;
      }
      const s = it.socle, nom = s.nom || s.id;
      n++;
      h += `<div class="ligne-ordre"><span class="rang" aria-hidden="true">${n}</span>
        <input class="champ-nom" data-id="${attr(s.id)}" value="${attr(nom)}" maxlength="40" aria-label="${attr(t('orgNomSocle', { n: nom }))}">
        <button type="button" class="rond rond-petit" data-action="orgMonter" data-id="${attr(s.id)}" aria-label="${attr(t('orgMonter', { n: nom }))}"${k === 0 ? ' disabled' : ''}>${icone('i-haut')}</button>
        <button type="button" class="rond rond-petit" data-action="orgDescendre" data-id="${attr(s.id)}" aria-label="${attr(t('orgDescendre', { n: nom }))}"${k === ordre.length - 1 ? ' disabled' : ''}>${icone('i-bas')}</button></div>`;
    });
    return h;
  }
  function patcherOrganiser() {
    const r = k => $(`#reglages [data-r="${k}"]`);
    // Pas de repeinture pendant une saisie : le champ garderait sa valeur, mais perdrait le curseur.
    const actif = /** @type {any} */ (doc.activeElement);
    if (!(actif && actif.matches && actif.matches('#reglages .champ-nom, #reglages .champ-groupe'))) peindre(r('ordre'), vivantOrdre());
    const compacte = vueCompacte();
    const c = /** @type {any} */ ($('#org-compacte'));
    if (c && c.checked !== compacte) c.checked = compacte;
    peindre(r('apercu'), compacte && config.socles.length ? `<div class="apercu-compact" role="img" aria-label="${attr(t('orgApercu'))}">${ordreAffichage(false)
      .filter(it => it.type === 'socle').slice(0, 3).map(it => `<div class="ligne-apercu">${ligneCompacte(it.socle, etats[it.socle.id] || { enLigne: false, zones: [] })}</div>`).join('')}</div>` : '');
    if (!orgSelectionVue) { config.socles.forEach(s => { if (etats[s.id] && etats[s.id].enLigne) orgSelection.add(s.id); }); orgSelectionVue = config.socles.some(s => etats[s.id]); }
    peindre(r('cases'), ordreAffichage(false).filter(it => it.type === 'socle').map(it => {
      const s = it.socle, e = etats[s.id], en = !!(e && e.enLigne), nom = esc(s.nom || s.id);
      return `<label class="ligne-case"><input type="checkbox" data-org-case="${attr(s.id)}"${orgSelection.has(s.id) && en ? ' checked' : ''}${en ? '' : ' disabled'}>${en ? nom : t('orgHorsLigne', { n: nom })}</label>`;
    }).join(''));
    texte(r('resultat'), orgResultat);
  }
  function deplacerSocle(id, sens) {
    const ordre = ordreAffichage(true);
    const k = ordre.findIndex(it => it.type === 'socle' && it.socle.id === id);
    const voisin = ordre[k + sens];
    if (k < 0 || !voisin) return;
    const s = ordre[k].socle;
    if (voisin.type === 'socle') {
      const i = config.socles.indexOf(s), j = config.socles.indexOf(voisin.socle);
      config.socles[i] = voisin.socle; config.socles[j] = s;
    } else if (sens < 0) {
      // En tête de son groupe : il passe à la fin du groupe d'avant (ou sans groupe).
      const gs = groupesConfig(), gi = gs.indexOf(voisin.nom);
      placerDansGroupe(s, gi > 0 ? gs[gi - 1] : null, 'fin');
    } else {
      placerDansGroupe(s, voisin.nom, 'debut');    // en fin de groupe : en tête du suivant
    }
    sauver();
  }
  function placerDansGroupe(s, g, ou) {
    config.socles.splice(config.socles.indexOf(s), 1);
    if (g) s.groupe = g; else delete s.groupe;
    const membres = config.socles.filter(x => groupeDe(x) === g);
    const pos = !membres.length ? config.socles.length
      : ou === 'fin' ? config.socles.indexOf(membres[membres.length - 1]) + 1 : config.socles.indexOf(membres[0]);
    config.socles.splice(pos, 0, s);
  }
  const idsCoches = () => config.socles.filter(s => orgSelection.has(s.id) && etats[s.id] && etats[s.id].enLigne).map(s => s.id);
  // accepte(r) : la réponse dit-elle que le réglage a pris ? (un firmware
  // trop ancien ignore les champs qu'il ne connaît pas, sans erreur).
  async function actionGroupee(cmd, parametres, accepte) {
    const ids = idsCoches();
    if (!ids.length) { orgResultat = t('orgCocher'); invalider(); return; }
    orgResultat = t('orgEnvoi', { n: ids.length }); invalider();
    const params = parametres || (cmd === 'entretien' ? { minutes: 30 } : undefined);
    const r = await Promise.all(ids.map(id => commander(id, cmd, params).then(rep_ => {
      if (cmd === 'globaux' && rep_) generaux[id] = rep_;
      return !accepte || accepte(rep_);
    }, () => false)));
    const ko = ids.filter((_, i) => !r[i]).map(id => socle(id).nom || id);
    orgResultat = !ko.length ? (ids.length === 1 ? t('orgConfirme1') : t('orgConfirmeN', { n: ids.length }))
      : t('orgPartiel', { k: ids.length - ko.length, n: ids.length, noms: ko.join(', ') });
    ids.forEach(id => commander(id, 'etat').catch(() => {}));
    invalider();
  }

  // Vacances de plusieurs socles d'un coup : les mêmes dates, les mêmes choix.
  async function vacancesGroupees() {
    const ids = idsCoches();
    if (!ids.length) { orgResultat = t('orgCocher'); invalider(); return; }
    const params = await demanderVacances(ids.length);
    if (params) actionGroupee('globaux', params, rep_ => !!rep_ && rep_.vacancesDebut !== undefined);
  }
  function demanderVacances(n) {
    return new Promise(resoudre => {
      let dlg = /** @type {any} */ ($('#dlg-vacances'));
      if (!dlg) { dlg = doc.createElement('dialog'); dlg.id = 'dlg-vacances'; dlg.className = 'feuille'; dlg.setAttribute('aria-labelledby', 'dv-titre'); doc.body.appendChild(dlg); }
      const auj = new Date(), retour = new Date(auj.getFullYear(), auj.getMonth(), auj.getDate() + 7);
      html(dlg, `<form novalidate><h2 id="dv-titre">${t(n === 1 ? 'orgVacancesTitre1' : 'orgVacancesTitre', { n })}</h2>
        <p class="aide">${t('orgVacancesAide')}</p>
        <div class="deux-dates mt"><label>${t('vacDepart')}<input type="date" id="dv-debut" value="${isoJour(auj)}" min="${isoJour(auj)}"></label>
          <label>${t('vacRetour')}<input type="date" id="dv-fin" value="${isoJour(retour)}" min="${isoJour(auj)}"></label></div>
        <fieldset class="choix-radio mt"><legend class="sr-only">${t('vacConsignes')}</legend>
          <label class="option-radio"><input type="radio" name="dv-mode" value="0" checked><span><strong>${t('vacHabituelles')}</strong><small>${t('vacHabituellesAide')}</small></span></label>
          <label class="option-radio"><input type="radio" name="dv-mode" value="-2"><span><strong>${t('vacPlusBas')}</strong><small>${t('vacPlusBasAide')}</small></span></label></fieldset>
        <label class="ligne-reglage interrupteur mt" for="dv-alertes"><span class="lib">${t('vacAlertes')}<small>${t('vacAlertesAide')}</small></span><input type="checkbox" id="dv-alertes" role="switch" checked></label>
        <p class="erreur-code" id="dv-erreur" role="alert"></p>
        <div class="boutons fin"><button type="button" class="btn btn-secondaire" data-dv="annuler">${t('annuler')}</button><button type="submit" class="btn">${t('vacProgrammerSeul')}</button></div></form>`);
      let fini = false;
      const fin = v => { if (fini) return; fini = true; fermerDialogue(dlg); resoudre(v); };
      dlg.querySelector('[data-dv="annuler"]').addEventListener('click', () => fin(null));
      dlg.addEventListener('close', () => fin(null), { once: true });
      dlg.querySelector('form').addEventListener('submit', ev => {
        ev.preventDefault(); ev.stopPropagation();
        const mode = dlg.querySelector('input[name="dv-mode"]:checked');      // l'un des deux est toujours coché
        const r = paramsVacances(dlg.querySelector('#dv-debut').value, dlg.querySelector('#dv-fin').value, +mode.value, dlg.querySelector('#dv-alertes').checked);
        if (r.erreur) { texte($('#dv-erreur'), r.erreur); return; }
        fin(r.params);
      });
      ouvrirDialogue(dlg);
      setTimeout(() => { dlg.querySelector('#dv-debut').focus(); }, 30);
    });
  }

  // --- Copier des réglages d'un socle à l'autre, ou depuis un fichier (U18,
  // U19). La source et la cible sont lues par « sauvegarde » (la
  // configuration complète, aux clés du firmware) ; l'aperçu avant/après ne
  // garde que les familles cochées et ce qui change. Une zone de la cible en
  // défaut reste telle quelle. « Annuler » remet les valeurs d'avant.
  const CHAMPS_TR = [
    { cat: 'consignes', zone: true, cle: 'consigneJour', cmd: 'jour', lib: 'trJour', f: 'deg' },
    { cat: 'consignes', zone: true, cle: 'consigneNuit', cmd: 'nuit', lib: 'trNuit', f: 'deg' },
    { cat: 'consignes', zone: true, cle: 'tempMax', cmd: 'max', lib: 'trCoupure', f: 'deg' },
    { cat: 'horaires', zone: true, cle: 'debutJour', cmd: 'debutJour', lib: 'trDebutJour', f: 'heure' },
    { cat: 'horaires', zone: true, cle: 'debutNuit', cmd: 'debutNuit', lib: 'trDebutNuit', f: 'heure' },
    { cat: 'horaires', zone: true, cle: 'rampeMinutes', cmd: 'rampe', lib: 'trRampe', f: 'min' },
    { cat: 'horaires', zone: false, cle: 'soleilActif', cmd: 'soleilActif', lib: 'trSoleil', f: 'oui' },
    { cat: 'horaires', zone: false, cle: 'soleilDecalageMin', cmd: 'soleilDecalageMin', lib: 'trSoleilDecalage', f: 'minSigne' },
    { cat: 'alertes', zone: true, cle: 'deriveSeuil', cmd: 'deriveSeuil', lib: 'trDeriveSeuil', f: 'deg' },
    { cat: 'alertes', zone: true, cle: 'deriveMinutes', cmd: 'deriveMin', lib: 'trDeriveMin', f: 'min' },
    { cat: 'alertes', zone: true, cle: 'inefficaceMinutes', cmd: 'inefficaceMin', lib: 'trInefficaceMin', f: 'min' },
    { cat: 'alertes', zone: true, cle: 'inefficaceDelta', cmd: 'inefficaceDelta', lib: 'trInefficaceDelta', f: 'deg' },
    { cat: 'alertes', zone: true, cle: 'chuteSeuil', cmd: 'chuteSeuil', lib: 'trChuteSeuil', f: 'deg' },
    { cat: 'alertes', zone: true, cle: 'chuteSecondes', cmd: 'chuteSecondes', lib: 'trChuteSecondes', f: 's' },
    { cat: 'alertes', zone: false, cle: 'rapportActif', cmd: 'rapportActif', lib: 'trRapport', f: 'oui' },
    { cat: 'alertes', zone: false, cle: 'rapportMinutes', cmd: 'rapportMinutes', lib: 'trRapportHeure', f: 'heure' }
  ];
  const CATS_TR = ['consignes', 'horaires', 'alertes'];
  /** @type {{de: string|null, vers: string|null, cats: Record<string, boolean>, sauvegardes: Record<string, any>, chargement: Record<string, boolean>, erreurs: Record<string, string>, fichier: any, applique: any, envoi: boolean, message: string}} */
  const tr = { de: null, vers: null, cats: { consignes: true, horaires: true, alertes: false }, sauvegardes: {}, chargement: {}, erreurs: {},
    fichier: null, applique: null, envoi: false, message: '' };
  const majuscule = x => x.charAt(0).toUpperCase() + x.slice(1);
  function formatTr(f, v) {
    if (v === undefined || v === null) return '—';
    switch (f) {
      case 'deg': return deg(v) + '°';
      case 'heure': return enHHMM(v);
      case 'min': return v + ' min';
      case 's': return v + ' s';
      case 'oui': return t(v ? 'trOui' : 'trNon');
      default: return (v > 0 ? '+' : '') + v + ' min';      // minSigne : le dernier format de CHAMPS_TR
    }
  }
  const egalTr = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 : a === b);
  // Toujours un socle de la liste, ou « fichier » une fois un fichier lu (patcherTransfert y veille).
  const nomSocleTr = id => (id === 'fichier' ? t('trFichierDe', { f: tr.fichier.nom }) : (socle(id).nom || id));
  const sauvegardeTr = id => (id === 'fichier' ? (tr.fichier && tr.fichier.sauvegarde) : tr.sauvegardes[id]);
  // Une lecture qui a échoué n'est pas relancée d'elle-même (chaque repeinture
  // redemandait sinon la sauvegarde au socle, sans fin) : elle l'est quand on
  // choisit de nouveau ce socle, ou qu'on rouvre la page.
  function chargerSauvegardeTr(id) {
    if (!id || id === 'fichier' || tr.sauvegardes[id] || tr.chargement[id] || tr.erreurs[id]) return;
    tr.chargement[id] = true;
    commander(id, 'sauvegarde')
      .then(r => { if (r && r.sauvegarde && Array.isArray(r.sauvegarde.zones)) tr.sauvegardes[id] = r.sauvegarde; else tr.erreurs[id] = t('importInvalide'); },
            e => { tr.erreurs[id] = e.message; })
      .then(() => { delete tr.chargement[id]; invalider(); });
  }
  // Ce que la copie change : les lignes de l'aperçu, et les commandes (avec
  // de quoi revenir en arrière).
  function calculerTransfert() {
    const src = sauvegardeTr(tr.de), dst = sauvegardeTr(tr.vers);
    if (!src || !dst) return null;
    const ed = etats[tr.vers];
    /** @type {Array<{cle: string, lib: string, libSeul?: string, avant?: string, apres?: string, defaut?: boolean}>} */
    const lignes = [];
    const zones = [], notes = [];
    const nz = Math.min(src.zones.length, dst.zones.length, 2);       // des tableaux : vérifiés à la lecture (socle ou fichier)
    for (let z = 0; z < nz; z++) {
      const a = dst.zones[z] || {}, b = src.zones[z] || {};
      const nomZ = a.nom || t('zoneN', { n: z + 1 });
      const params = {}, avant = {};
      const changements = CHAMPS_TR.filter(c => c.zone && tr.cats[c.cat] && b[c.cle] !== undefined && b[c.cle] !== null && !egalTr(a[c.cle], b[c.cle]));
      if (!changements.length) continue;
      if (ed.zones && ed.zones[z] && ed.zones[z].defaut) {
        lignes.push({ cle: 'defaut' + z, lib: nomZ, defaut: true });
        notes.push(t('trNoteDefaut', { n: nomSocleTr(tr.vers), z: nomZ }));
        continue;
      }
      changements.forEach(c => {
        params[c.cmd] = b[c.cle]; avant[c.cmd] = a[c.cle];
        lignes.push({ cle: c.cle + '|' + formatTr(c.f, a[c.cle]) + '|' + formatTr(c.f, b[c.cle]), lib: `${nomZ}, ${t(c.lib)}`, libSeul: majuscule(t(c.lib)),
          avant: formatTr(c.f, a[c.cle]), apres: formatTr(c.f, b[c.cle]) });
      });
      zones.push({ z, params, avant });
    }
    // Une même modification sur les deux zones (des horaires, souvent) tient en une ligne.
    const fusion = [];
    lignes.forEach(l => {
      const double = lignes.filter(x => x.cle === l.cle).length === 2;
      if (double) { if (!fusion.some(x => x.cle === l.cle)) fusion.push(Object.assign({}, l, { lib: l.libSeul })); }
      else fusion.push(l);
    });
    const gs = src.globaux || {}, gd = dst.globaux || {};
    const params = {}, avant = {};
    CHAMPS_TR.filter(c => !c.zone && tr.cats[c.cat] && gs[c.cle] !== undefined && gs[c.cle] !== null && !egalTr(gd[c.cle], gs[c.cle])).forEach(c => {
      // Le soleil sans position connue de la cible serait refusé : la position suit.
      params[c.cmd] = gs[c.cle]; avant[c.cmd] = gd[c.cle];
      fusion.push({ cle: c.cle, lib: majuscule(t(c.lib)), avant: formatTr(c.f, gd[c.cle]), apres: formatTr(c.f, gs[c.cle]) });
    });
    if (params.soleilActif && !gd.latitude && !gd.longitude && (gs.latitude || gs.longitude)) {
      params.latitude = gs.latitude; params.longitude = gs.longitude; avant.latitude = gd.latitude; avant.longitude = gd.longitude;
    }
    return { lignes: fusion, zones, globaux: Object.keys(params).length ? { params, avant } : null, notes };
  }
  function structureTransfert() {
    return `<section class="groupe-reglages">
        <div class="de-vers">
          <label class="choix-socle" for="tr-de"><span>${t('trDe')}</span><select id="tr-de"></select></label>
          <span class="fleche-de-vers" aria-hidden="true">${icone('i-suite')}</span>
          <label class="choix-socle" for="tr-vers"><span>${t('trVers')}</span><select id="tr-vers"></select></label>
        </div>
        <fieldset class="cases-transfert"><legend class="sr-only">${t('trQuoi')}</legend>
          ${CATS_TR.map(c => `<label class="ligne-case"><input type="checkbox" data-tr-cat="${c}"${tr.cats[c] ? ' checked' : ''}>${t('trCat_' + c)}</label>`).join('')}
        </fieldset>
      </section>
      <section class="groupe-reglages" aria-labelledby="tr-titre-apercu"><h3 class="titre-section" id="tr-titre-apercu" data-r="titre-apercu"></h3>
        <div class="apercu-transfert" data-r="apercu"></div>
        <div class="action-transfert" aria-live="polite" data-r="action"></div>
      </section>
      ${sectionRg('tr-fichier', t('trFichier'), `<div class="ligne-reglage"><span class="lib">${t('trExporter')}<small data-r="exporter-aide"></small></span>
          <button type="button" class="btn btn-secondaire btn-petit" data-action="trExporter">${t('exporter')}</button></div>
        <div class="ligne-reglage"><span class="lib">${t('trImporter')}<small>${t('trImporterAide')}</small></span>
          <button type="button" class="btn btn-secondaire btn-petit" data-action="trImporter">${t('trChoisir')}</button></div>
        <input type="file" id="fichier-reglages" accept="application/json,.json" hidden>`)}`;
  }
  function patcherTransfert() {
    const r = k => $(`#reglages [data-r="${k}"]`);
    const ids = config.socles.map(s => s.id);
    if (!tr.de || (tr.de !== 'fichier' && !ids.includes(tr.de)) || (tr.de === 'fichier' && !tr.fichier)) tr.de = ids[0] || null;
    if (!tr.vers || !ids.includes(tr.vers)) tr.vers = ids.find(id => id !== tr.de) || ids[0] || null;
    const options = (choisi, avecFichier) => (avecFichier && tr.fichier ? `<option value="fichier"${choisi === 'fichier' ? ' selected' : ''}>${esc(nomSocleTr('fichier'))}</option>` : '')
      + config.socles.map(s => `<option value="${attr(s.id)}"${s.id === choisi ? ' selected' : ''}>${esc(s.nom || s.id)}</option>`).join('');
    peindre($('#tr-de'), options(tr.de, true));
    peindre($('#tr-vers'), options(tr.vers, false));
    texte(r('exporter-aide'), tr.de && tr.de !== 'fichier' ? t('trExporterAide', { n: nomSocleTr(tr.de) }) : '');
    texte(r('titre-apercu'), tr.vers ? t('trCeQuiChange', { n: nomSocleTr(tr.vers) }) : '');
    chargerSauvegardeTr(tr.de);
    chargerSauvegardeTr(tr.vers);
    let apercu = '', action = '';
    const muet = [tr.de, tr.vers].find(id => id && tr.erreurs[id]);
    if (!tr.de || !tr.vers || tr.de === tr.vers) apercu = `<p class="aide">${t('trMemeSocle')}</p>`;
    else if (!CATS_TR.some(c => tr.cats[c])) apercu = `<p class="aide">${t('trRienCoche')}</p>`;
    else if (muet) apercu = `<p class="aide">${t('trMuet', { n: esc(nomSocleTr(muet)) })}</p>`;
    else if (!sauvegardeTr(tr.de) || !sauvegardeTr(tr.vers)) apercu = `<p class="aide" aria-busy="true">${t('trChargement')}</p>`;
    else {
      const d = calculerTransfert();
      const applique = tr.applique && tr.applique.vers === tr.vers;
      if (d && d.lignes.length) {
        apercu = `<table class="tableau-transfert"><thead><tr><th scope="col">${t('trReglage')}</th><th scope="col">${t('trAvant')}</th><th scope="col">${t('trApres')}</th></tr></thead><tbody>${d.lignes.map(l => l.defaut
          ? `<tr><th scope="row">${esc(l.lib)}</th><td colspan="2" class="discret-cellule">${t('trInchangeeDefaut')}</td></tr>`
          : `<tr><th scope="row">${esc(l.lib)}</th><td class="avant">${l.avant}</td><td class="apres">${l.apres}</td></tr>`).join('')}</tbody></table>`
          + d.notes.map(n => `<p class="aide">${esc(n)}</p>`).join('');
      } else if (!applique) apercu = `<p class="aide">${t('trRien', { n: esc(nomSocleTr(tr.vers)) })}</p>`;
      const peutAppliquer = !!(d && (d.zones.length || d.globaux));
      if (applique) action = `<div class="bandeau-fait">${icone('i-ok')}<span>${t('trApplique', { n: esc(nomSocleTr(tr.vers)) })}</span>
          <button type="button" class="btn btn-petit" data-action="trAnnuler"${tr.envoi ? ' disabled' : ''}>${t('annuler')}</button></div>`;
      else if (peutAppliquer) action = `<button type="button" class="btn btn-grand btn-plein" data-action="trAppliquer"${tr.envoi ? ' disabled' : ''}>${tr.envoi ? t('trEnvoi', { n: esc(nomSocleTr(tr.vers)) }) : t('trAppliquer', { n: esc(nomSocleTr(tr.vers)) })}</button>`;
    }
    if (tr.message) action += `<p class="aide">${esc(tr.message)}</p>`;
    peindre(r('apercu'), apercu);
    peindre(r('action'), action);
  }
  async function appliquerTransfert() {
    const d = calculerTransfert();
    const vers = tr.vers;
    if (!d || tr.envoi || !vers) return;
    tr.envoi = true; tr.message = ''; invalider();
    const retour = [];
    try {
      for (const zc of d.zones) {
        await commander(vers, 'zone', Object.assign({ z: zc.z }, zc.params));
        retour.push({ action: 'zone', params: Object.assign({ z: zc.z }, zc.avant) });
      }
      if (d.globaux) {
        await commander(vers, 'globaux', d.globaux.params);
        retour.push({ action: 'globaux', params: d.globaux.avant });
      }
      tr.applique = { vers, retour };
    } catch (e) {
      tr.message = t('trEchec', { m: e.message });
      if (retour.length) tr.applique = { vers, retour };
    }
    tr.envoi = false;
    delete tr.sauvegardes[vers];
    commander(vers, 'etat').catch(() => {});
    invalider();
  }
  async function annulerTransfert() {
    const a = tr.applique;
    if (!a || tr.envoi) return;
    tr.envoi = true; invalider();
    try {
      for (const x of a.retour.slice().reverse()) await commander(a.vers, x.action, x.params);
      tr.applique = null;
      tr.message = t('trAnnule', { n: nomSocleTr(a.vers) });
    } catch (e) { tr.message = t('trEchec', { m: e.message }); }
    tr.envoi = false;
    delete tr.sauvegardes[a.vers];
    commander(a.vers, 'etat').catch(() => {});
    invalider();
  }
  // Mot de passe d'un fichier de réglages : deux fois à l'export, une à l'import.
  function demanderMotDePasse(titre, texteAide, double) {
    return new Promise(resoudre => {
      let dlg = /** @type {any} */ ($('#dlg-mdp'));
      if (!dlg) { dlg = doc.createElement('dialog'); dlg.id = 'dlg-mdp'; dlg.className = 'feuille'; dlg.setAttribute('aria-labelledby', 'mdp-titre'); doc.body.appendChild(dlg); }
      html(dlg, `<form novalidate><h2 id="mdp-titre">${esc(titre)}</h2><p class="aide">${esc(texteAide)}</p>
        <label for="mdp-1">${t('trMdp')}</label><input id="mdp-1" type="password" autocomplete="${double ? 'new-password' : 'current-password'}">
        ${double ? `<label for="mdp-2">${t('trMdpConfirme')}</label><input id="mdp-2" type="password" autocomplete="new-password">` : ''}
        <p class="erreur" id="mdp-erreur" role="alert"></p>
        <div class="boutons fin"><button type="button" class="btn btn-secondaire" data-mdp="annuler">${t('annuler')}</button><button type="submit" class="btn">${t('trValider')}</button></div></form>`);
      let fini = false;
      const fin = v => { if (fini) return; fini = true; fermerDialogue(dlg); resoudre(v); };
      dlg.querySelector('[data-mdp="annuler"]').addEventListener('click', () => fin(null));
      dlg.addEventListener('close', () => fin(null), { once: true });
      dlg.querySelector('form').addEventListener('submit', ev => {
        ev.preventDefault(); ev.stopPropagation();
        const a = dlg.querySelector('#mdp-1').value, b = double ? dlg.querySelector('#mdp-2').value : a;
        if (a.length < 6) { texte($('#mdp-erreur'), t('trMdpCourt')); return; }
        if (a !== b) { texte($('#mdp-erreur'), t('trMdpDifferents')); return; }
        fin(a);
      });
      ouvrirDialogue(dlg);
      setTimeout(() => { dlg.querySelector('#mdp-1').focus(); }, 30);
    });
  }
  async function chiffrerTexte(mdp, clair) {
    const sel = aleatoire(16), iv = aleatoire(12);
    const cle = await deriverCle(mdp, sel);
    const donnees = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cle, new TextEncoder().encode(clair));
    return { sel: b64(sel), iv: b64(iv), iterations: PBKDF2_ITERATIONS, donnees: b64(donnees) };
  }
  async function dechiffrerTexte(mdp, env) {
    const cle = await deriverCle(mdp, deB64(env.sel));
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(env.iv) }, cle, deB64(env.donnees)));
  }
  async function exporterReglagesFichier() {
    const id = tr.de;
    if (!id || id === 'fichier') return;
    if (!cryptoDispo()) { message(t('cryptoIndispo'), true); return; }
    let sauv = tr.sauvegardes[id];
    if (!sauv) { try { sauv = (await commander(id, 'sauvegarde')).sauvegarde; } catch (e) { message(t('trMuet', { n: nomSocleTr(id) }), true); return; } }
    const mdp = await demanderMotDePasse(t('trExportTitre'), t('trExportTexte'), true);
    if (!mdp) return;
    const env = await chiffrerTexte(mdp, JSON.stringify(sauv));
    const nom = String(nomSocleTr(id)).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || id;
    if (telecharger(`reglages-${nom}-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(Object.assign({ format: 'terrariums-reglages', version: 2, chiffre: true, socle: id, date: new Date().toISOString() }, env), null, 2) + '\n',
      'application/json')) message(t('trExporte'));
  }
  async function importerReglagesFichier(fichier) {
    let d;
    try { d = JSON.parse(await lireFichier(fichier)); } catch (e) { message(t('importInvalide'), true); return; }
    let sauv = null;
    if (d && d.format === 'terrariums-reglages' && d.chiffre) {
      if (!cryptoDispo()) { message(t('cryptoIndispo'), true); return; }
      const mdp = await demanderMotDePasse(t('trImportTitre'), t('trImportTexte', { f: fichier.name }), false);
      if (!mdp) return;
      try { sauv = JSON.parse(await dechiffrerTexte(mdp, d)); } catch (e) { message(t('trMdpFaux'), true); return; }
    } else if (d && d.format === 'terrariums-reglages' && Array.isArray(d.zones)) {
      // Ancien export en clair (version 1) : clés des commandes.
      sauv = { zones: d.zones.map(z => z && { nom: z.nom, consigneJour: z.jour, consigneNuit: z.nuit, bande: z.bande, tempMax: z.max, offset: z.offset,
        rampeMinutes: z.rampe, debutJour: z.debutJour, debutNuit: z.debutNuit }), globaux: {} };
    } else if (d && d.format === 'terrarium-sauvegarde') sauv = d;     // sauvegarde de la page locale du socle
    if (!sauv || !Array.isArray(sauv.zones) || !sauv.zones.length) { message(t('importInvalide'), true); return; }
    tr.fichier = { nom: fichier.name, sauvegarde: sauv };
    tr.de = 'fichier';
    tr.applique = null; tr.message = '';
    invalider();
  }

  // --- Lecture par pages (firmware 3.5) ------------------------------------
  // Résumés journaliers, du plus récent au plus ancien, jusqu'à la date voulue
  // (AAAA-MM-JJ). Un socle plus ancien ne connaît pas « depuis » : une page.
  async function lireJours(id, jusquAu) {
    const jours = [];
    let depuis = 0, aujourdhui = null;
    for (let page = 0; page < 20; page++) {
      const r = await commander(id, 'jours', { n: 30, depuis });
      const j = r.jours || {};
      if (!page) aujourdhui = j.aujourdhui || null;
      const lot = Array.isArray(j.jours) ? j.jours : [];
      jours.push(...lot.filter(x => x && typeof x.date === 'string'));     // un résumé illisible ne casse pas la suite
      if (!lot.length || j.depuis === undefined) break;
      depuis += lot.length;
      if ((j.total !== undefined && depuis >= j.total) || lot[lot.length - 1].date <= jusquAu) break;
    }
    return { jours, aujourdhui };
  }
  // Mesures fines (un point toutes les 5 min) sur « jours » jours : le serveur
  // Terrariums s'il est là (un an d'historique), sinon le socle (quatorze jours
  // de points à la minute, lus par fenêtres de 15 h) complété par
  // l'historique noté par l'application.
  async function lireMesures(id, jours, progres) {
    const jusqua = Math.floor(Date.now() / 1000), depuis = jusqua - jours * 86400;
    const parCase = new Map();
    const noter = pts => (pts || []).forEach(q => { if (q && q[0] >= depuis) { const k = Math.floor(q[0] / 300); if (!parCase.has(k)) parCase.set(k, q); } });
    if (serveur.actif()) {
      const pas = 300, lot = 5000 * pas;
      for (let debut = depuis; debut < jusqua; debut += lot) {
        noter(await serveur.historique(id, debut, Math.min(jusqua, debut + lot), pas));
        progres((debut + lot - depuis) / (jusqua - depuis));
      }
    } else {
      const heures = Math.min(jours, 14) * 24;
      for (let decalage = 0; decalage < heures; decalage += 15) {
        const r = await commander(id, 'historique', { heures: 15, max: 180, decalage });     // une réponse acceptée : un objet
        noter(r.points);
        progres((decalage + 15) / heures);
        if (r.decalage === undefined || !(r.points || []).length) break;
      }
      if (hist.disponible()) noter(await hist.lire(id, depuis));
    }
    return [...parCase.values()].sort((a, b) => a[0] - b[0]);
  }

  // --- Un écrivain PDF minimal : polices de base (Helvetica, codage WinAnsi),
  // textes, traits et rectangles ; coordonnées en points depuis le haut à
  // gauche d'une page A4 (595 × 842). Aucune bibliothèque.
  const LARGEURS_PDF = ['278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584',
    '278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584']
    .map(x => x.split(' ').map(Number));
  const WINANSI = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, 'Œ': 0x8c, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97,
    '™': 0x99, 'œ': 0x9c, 'Ÿ': 0x9f, '\u202f': 0xa0 };
  const SPECIAUX_PDF = { '°': [400, 400], '€': [556, 556], '«': [556, 556], '»': [556, 556], '’': [222, 278], '‘': [222, 278], '“': [333, 500],
    '”': [333, 500], '…': [1000, 1000], '–': [556, 556], '—': [1000, 1000], '•': [350, 350], '\u00a0': [278, 278], '\u202f': [278, 278],
    '×': [584, 584], '±': [584, 584], 'œ': [944, 944], 'Œ': [1000, 1000], 'æ': [889, 889], 'ß': [611, 611], '·': [278, 278] };
  function largeurPdf(chaine, taille, gras) {
    let l = 0;
    for (const c of String(chaine)) {
      const code = c.charCodeAt(0);
      if (code >= 32 && code <= 126) l += LARGEURS_PDF[gras ? 1 : 0][code - 32];
      else if (SPECIAUX_PDF[c]) l += SPECIAUX_PDF[c][gras ? 1 : 0];
      else { const b = c.normalize('NFD')[0]; const cb = b.charCodeAt(0); l += cb >= 32 && cb <= 126 ? LARGEURS_PDF[gras ? 1 : 0][cb - 32] : 556; }
    }
    return l * taille / 1000;
  }
  function chainePdf(chaine) {
    let r = '';
    for (const c of String(chaine)) {
      const code = c.codePointAt(0);
      const o = code < 128 || (code >= 0xa0 && code <= 0xff) ? code : WINANSI[c];
      if (o === undefined) { r += '?'; continue; }
      const x = String.fromCharCode(o);
      r += x === '(' || x === ')' || x === '\\' ? '\\' + x : (o < 32 ? ' ' : x);
    }
    return r;
  }
  function ecrivainPdf() {
    const pages = [];
    let ops = null;
    const n = v => String(Math.round(v * 100) / 100);
    const y_ = y => 842 - y;
    const rvb = c => c.map(v => n(v / 255)).join(' ');
    return {
      page() { ops = []; pages.push(ops); },
      nombrePages: () => pages.length,
      surPage(i) { ops = pages[i]; },
      // Chaque appel donne sa taille (et ses traits leur couleur) : pas de valeur par défaut.
      texte(x, y, chaine, o) {
        const taille = o.taille, gras = !!o.gras;
        const l = largeurPdf(chaine, taille, gras);
        const xx = o.align === 'droite' ? x - l : o.align === 'centre' ? x - l / 2 : x;
        ops.push(`BT /${gras ? 'F2' : 'F1'} ${n(taille)} Tf ${rvb(o.couleur || [18, 19, 21])} rg ${n(xx)} ${n(y_(y))} Td (${chainePdf(chaine)}) Tj ET`);
      },
      // Un paragraphe coupé aux espaces ; rend la hauteur occupée.
      paragraphe(x, y, chaine, largeur, o) {
        const taille = o.taille, gras = !!o.gras, interligne = taille * 1.35;
        let ligne = '', yy = y;
        String(chaine).split(' ').forEach(mot => {
          const essai = ligne ? ligne + ' ' + mot : mot;
          if (ligne && largeurPdf(essai, taille, gras) > largeur) { this.texte(x, yy, ligne, o); yy += interligne; ligne = mot; } else ligne = essai;
        });
        if (ligne) { this.texte(x, yy, ligne, o); yy += interligne; }
        return yy - y;
      },
      trait(points, o) {
        ops.push(`${n(o.epaisseur || 1)} w ${rvb(o.couleur)} RG ${o.tirets ? `[${o.tirets.join(' ')}] 0 d` : '[] 0 d'} `
          + points.map((p, i) => `${n(p[0])} ${n(y_(p[1]))} ${i ? 'l' : 'm'}`).join(' ') + ' S');
      },
      rect(x, y, l, h, couleur) { ops.push(`${rvb(couleur)} rg ${n(x)} ${n(y_(y + h))} ${n(l)} ${n(h)} re f`); },
      fin(titre) {
        const objets = [null, null, null, null, null];
        const kids = [];
        pages.forEach(o => {
          const flux = '1 J 1 j\n' + o.join('\n');
          objets.push(`<< /Length ${flux.length} >>\nstream\n${flux}\nendstream`);
          objets.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${objets.length} 0 R >>`);
          kids.push(objets.length);
        });
        const d = new Date(), z = v => String(v).padStart(2, '0');
        objets[0] = '<< /Type /Catalog /Pages 2 0 R >>';
        objets[1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
        objets[2] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
        objets[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
        objets[4] = `<< /Title (${chainePdf(titre)}) /Producer (Terrariums) /CreationDate (D:${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}) >>`;
        let sortie = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n';
        const positions = objets.map((o, i) => { const p = sortie.length; sortie += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
        const xref = sortie.length;
        sortie += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n` + positions.map(p => String(p).padStart(10, '0') + ' 00000 n \n').join('')
          + `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
        const octets = new Uint8Array(sortie.length);
        for (let i = 0; i < sortie.length; i++) octets[i] = sortie.charCodeAt(i) & 0xff;
        return octets;
      }
    };
  }

  // --- Le carnet du mois (F16) : résumé, températures jour par jour,
  // consommation, alertes du journal, tableau. Tiré des résumés journaliers
  // du socle (un an), du journal et des réglages du moment.
  const COULEURS_CN = { texte: [18, 19, 21], gris: [95, 99, 104], clair: [230, 230, 227], z: [[224, 102, 28], [47, 111, 219]], zDoux: [[248, 214, 191], [205, 220, 246]] };
  const moisDe = (decalage) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - decalage); return d; };
  const cleMois = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const nomMois = (d, annee) => d.toLocaleDateString(langue === 'en' ? 'en-GB' : 'fr-FR', annee ? { month: 'long', year: 'numeric' } : { month: 'long' });
  // « de novembre 2026 », « d'octobre » ; en anglais, le nom seul.
  function deMois(d, annee) {
    const nom = nomMois(d, annee);
    if (langue === 'en') return nom.charAt(0).toUpperCase() + nom.slice(1);
    return (/^[aeiouyàâéèêîôû]/i.test(nom) ? 'd\u2019' : 'de ') + nom;
  }
  const nombreFr = (v, dec) => (langue === 'en' ? Number(v).toFixed(dec) : Number(v).toFixed(dec).replace('.', ','));
  async function construireCarnet(id, decalageMois) {
    const s = socle(id), e = etats[id] || { zones: [] };      // ex.id : un socle de la liste, peut-être jamais vu en ligne
    const debutMois = moisDe(decalageMois), cle = cleMois(debutMois);
    const enCours = decalageMois === 0;
    const dernierJour = enCours ? new Date().getDate() : new Date(debutMois.getFullYear(), debutMois.getMonth() + 1, 0).getDate();
    const { jours, aujourdhui } = await lireJours(id, cle + '-01');
    const duMois = jours.filter(j => j.date.startsWith(cle)).sort((a, b) => (a.date < b.date ? -1 : 1));
    let journal = [];
    try { journal = lireJournal((await commander(id, 'journal')).texte || '', e.zones); } catch (err) { /* journal illisible : la page le dit */ }
    const zonesNoms = [0, 1].map(k => (e.zones[k] && e.zones[k].nom) || t('zoneN', { n: k + 1 }));
    const pdf = ecrivainPdf(), C = COULEURS_CN, G = 48, D = 547;
    const titreDoc = t('cnTitre', { m: deMois(debutMois, true) });
    const deg1 = v => (v === null || v === undefined || isNaN(v) ? '—' : nombreFr(v, 1) + '°');
    const parJour = {};
    duMois.forEach(j => { parJour[+j.date.slice(8, 10)] = j; });
    const somme = (k, cleV) => duMois.reduce((a, j) => a + ((j.zones[k] && +j.zones[k][cleV]) || 0), 0);
    const auj = enCours && Array.isArray(aujourdhui) ? aujourdhui : null;

    // Page 1 : le résumé.
    pdf.page();
    pdf.texte(G, 72, titreDoc.charAt(0).toUpperCase() + titreDoc.slice(1), { taille: 24, gras: true });
    pdf.texte(G, 98, t('cnPeriode', { n: s.nom || id, j: dernierJour, m: nomMois(debutMois, false), c: enCours ? t('cnEnCours') : '' }), { taille: 12, couleur: C.gris });
    pdf.texte(G, 116, t('cnCree', { d: new Date().toLocaleString(langue === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) }), { taille: 9, couleur: C.gris });
    let y = 156;
    if (!duMois.length) { y += pdf.paragraphe(G, y, t('cnAucunResume'), D - G, { taille: 11, couleur: C.gris }) + 10; }
    let kwhTotal = 0;
    [0, 1].forEach(k => {
      const z = e.zones[k] || {};
      const mins = duMois.map(j => j.zones[k] && j.zones[k].min).filter(v => typeof v === 'number');
      const maxs = duMois.map(j => j.zones[k] && j.zones[k].max).filter(v => typeof v === 'number');
      const moys = duMois.map(j => j.zones[k] && j.zones[k].moyenne).filter(v => typeof v === 'number');
      const h = somme(k, 'heures') + (auj && auj[k] ? +auj[k].heures || 0 : 0);
      const kwh = somme(k, 'kWh') + (auj && auj[k] ? +auj[k].kWh || 0 : 0);
      kwhTotal += kwh;
      pdf.rect(G, y - 9, 8, 8, C.z[k]);
      pdf.texte(G + 16, y, zonesNoms[k], { taille: 14, gras: true });
      y += 22;
      pdf.texte(G + 16, y, t('cnTemperatures', { a: mins.length ? deg1(Math.min(...mins)) : '—', b: moys.length ? deg1(moys.reduce((a, v) => a + v, 0) / moys.length) : '—',
        c: maxs.length ? deg1(Math.max(...maxs)) : '—' }), { taille: 11 });
      y += 17;
      pdf.texte(G + 16, y, t('cnConsignes', { j: deg1(z.jour), n: deg1(z.nuit), m: deg1(z.max) }), { taille: 11 });
      y += 17;
      pdf.texte(G + 16, y, t('cnChauffe', { h: nombreFr(h, 0), k: nombreFr(kwh, 2) }), { taille: 11 });
      y += 17;
      pdf.texte(G + 16, y, t('cnDefauts', { n: duMois.filter(j => j.zones[k] && j.zones[k].defauts > 0).length }), { taille: 11 });
      y += 34;
    });
    pdf.trait([[G, y - 14], [D, y - 14]], { couleur: C.clair });
    pdf.texte(G, y + 4, t('cnTotal', { k: nombreFr(kwhTotal, 2) }), { taille: 12, gras: true });
    pdf.texte(G, y + 24, t('cnJoursReleves', { n: duMois.length, t: enCours ? Math.max(0, dernierJour - 1) : dernierJour }), { taille: 11, couleur: C.gris });

    // Page 2 : les températures, une courbe par zone.
    pdf.page();
    pdf.texte(G, 72, t('cnCourbes'), { taille: 18, gras: true });
    pdf.paragraphe(G, 94, t('cnCourbesAide'), D - G, { taille: 9, couleur: C.gris });
    [0, 1].forEach(k => {
      const haut = 140 + k * 330, bas = haut + 250, gauche = G + 34;
      const z = e.zones[k] || {};
      const valeurs = duMois.flatMap(j => j.zones[k] ? [j.zones[k].min, j.zones[k].max] : []).concat([z.jour, z.nuit]).filter(v => typeof v === 'number');
      let mini = valeurs.length ? Math.floor(Math.min(...valeurs) - 1) : 15, maxi = valeurs.length ? Math.ceil(Math.max(...valeurs) + 1) : 35;
      if (maxi - mini < 4) { maxi += 2; mini -= 2; }
      const yv = v => bas - (v - mini) / (maxi - mini) * (bas - haut);
      const largeurJour = (D - gauche) / dernierJour, xj = j => gauche + (j - 0.5) * largeurJour;
      pdf.rect(G - 2, haut - 24, 8, 8, C.z[k]);
      pdf.texte(G + 12, haut - 16, zonesNoms[k], { taille: 12, gras: true });
      const pasY = maxi - mini > 12 ? 4 : 2;
      for (let v = Math.ceil(mini / pasY) * pasY; v <= maxi; v += pasY) {
        pdf.trait([[gauche, yv(v)], [D, yv(v)]], { couleur: C.clair, epaisseur: 0.5 });
        pdf.texte(gauche - 6, yv(v) + 3, nombreFr(v, 0) + '°', { taille: 8, couleur: C.gris, align: 'droite' });
      }
      for (let j = 1; j <= dernierJour; j++) {
        if (j === 1 || j % 5 === 0) pdf.texte(xj(j), bas + 14, String(j), { taille: 8, couleur: C.gris, align: 'centre' });
        const r = parJour[j] && parJour[j].zones[k];
        if (r && typeof r.min === 'number' && typeof r.max === 'number') pdf.rect(xj(j) - largeurJour * 0.3, yv(r.max), largeurJour * 0.6, Math.max(1, yv(r.min) - yv(r.max)), C.zDoux[k]);
      }
      const moyennes = [];
      for (let j = 1; j <= dernierJour; j++) { const r = parJour[j] && parJour[j].zones[k]; if (r && typeof r.moyenne === 'number') moyennes.push([xj(j), yv(r.moyenne)]); }
      if (moyennes.length > 1) pdf.trait(moyennes, { couleur: C.z[k], epaisseur: 1.6 });
      moyennes.forEach(p => pdf.rect(p[0] - 1.5, p[1] - 1.5, 3, 3, C.z[k]));
      [z.jour, z.nuit].forEach((c, i) => {
        if (typeof c !== 'number') return;
        pdf.trait([[gauche, yv(c)], [D, yv(c)]], { couleur: C.gris, epaisseur: 0.6, tirets: [3, 3] });
        pdf.texte(D, yv(c) - 3, (i ? t('trNuit') : t('trJour')) + ' ' + deg1(c), { taille: 7, couleur: C.gris, align: 'droite' });
      });
      pdf.trait([[gauche, bas], [D, bas]], { couleur: C.gris, epaisseur: 0.6 });
    });

    // Page 3 : la consommation.
    pdf.page();
    pdf.texte(G, 72, t('cnConso'), { taille: 18, gras: true });
    pdf.paragraphe(G, 94, t('cnConsoAide'), D - G, { taille: 9, couleur: C.gris });
    {
      const haut = 140, bas = 470, gauche = G + 34;
      const kwhJour = j => { const r = parJour[j]; return r ? r.zones.map(z => (z && +z.kWh) || 0) : null; };
      const valeurs = [];
      for (let j = 1; j <= dernierJour; j++) { const v = kwhJour(j); if (v) valeurs.push(v[0] + v[1]); }
      const aujK = auj ? auj.map(z => (z && +z.kWh) || 0) : null;
      if (aujK) valeurs.push(aujK[0] + aujK[1]);
      const maxi = Math.max(0.05, ...valeurs) * 1.15;
      const yv = v => bas - v / maxi * (bas - haut);
      const largeurJour = (D - gauche) / dernierJour;
      const pasY = maxi > 2 ? 0.5 : maxi > 0.6 ? 0.2 : 0.05;
      for (let v = 0; v <= maxi; v += pasY) {
        pdf.trait([[gauche, yv(v)], [D, yv(v)]], { couleur: C.clair, epaisseur: 0.5 });
        pdf.texte(gauche - 6, yv(v) + 3, nombreFr(v, pasY < 0.1 ? 2 : 1), { taille: 8, couleur: C.gris, align: 'droite' });
      }
      pdf.texte(gauche - 6, haut - 12, t('cnKwh'), { taille: 8, couleur: C.gris, align: 'droite' });
      for (let j = 1; j <= dernierJour; j++) {
        const v = enCours && j === dernierJour ? aujK : kwhJour(j);
        const x = gauche + (j - 1) * largeurJour + largeurJour * 0.18, l = largeurJour * 0.64;
        if (v) {
          const doux = enCours && j === dernierJour;
          pdf.rect(x, yv(v[0]), l, bas - yv(v[0]), doux ? C.zDoux[0] : C.z[0]);
          pdf.rect(x, yv(v[0] + v[1]), l, yv(v[0]) - yv(v[0] + v[1]), doux ? C.zDoux[1] : C.z[1]);
        }
        if (j === 1 || j % 5 === 0) pdf.texte(gauche + (j - 0.5) * largeurJour, bas + 14, String(j), { taille: 8, couleur: C.gris, align: 'centre' });
      }
      pdf.trait([[gauche, bas], [D, bas]], { couleur: C.gris, epaisseur: 0.6 });
      [0, 1].forEach(k => { pdf.rect(G + k * 180, bas + 36, 8, 8, C.z[k]); pdf.texte(G + 14 + k * 180, bas + 44, zonesNoms[k], { taille: 10 }); });
      pdf.texte(G, bas + 74, t('cnTotal', { k: nombreFr(kwhTotal, 2) }), { taille: 12, gras: true });
    }

    // Page 4 : les alertes du journal, sur une ou plusieurs pages.
    const alertes = journal.filter(x => x.jour && x.jour.startsWith(cle) && (x.cat === 'alertes' || x.ton === 'urgent'));
    const plusAncien = journal.filter(x => x.jour).map(x => x.jour).sort()[0];
    pdf.page();
    pdf.texte(G, 72, t('cnJournal'), { taille: 18, gras: true });
    y = 100;
    if (plusAncien && plusAncien > cle + '-01') {
      const [pa, pm, pj] = plusAncien.split('-').map(Number);
      const quand = new Date(pa, pm - 1, pj).toLocaleDateString(langue === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'long' });
      y += pdf.paragraphe(G, y, t('cnJournalDepuis', { d: quand }), D - G, { taille: 9, couleur: C.gris }) + 6;
    }
    if (!alertes.length) pdf.texte(G, y + 10, t('cnJournalVide'), { taille: 11, couleur: C.gris });
    alertes.slice().reverse().forEach(a => {
      if (y > 780) { pdf.page(); pdf.texte(G, 72, t('cnJournal'), { taille: 18, gras: true }); y = 100; }
      const [aa, mo, jj] = a.jour.split('-').map(Number);
      pdf.texte(G, y + 10, new Date(aa, mo - 1, jj).toLocaleDateString(langue === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'short' }) + ' ' + a.heure, { taille: 9, couleur: C.gris });
      pdf.rect(G + 86, y + 3, 6, 6, a.ton === 'urgent' ? [180, 35, 24] : a.ton === 'bon' ? [30, 127, 79] : [154, 74, 7]);
      pdf.texte(G + 100, y + 10, a.titre, { taille: 10, gras: true });
      y += 16;
      if (a.detail) y += pdf.paragraphe(G + 100, y + 10, a.detail, D - G - 100, { taille: 9, couleur: C.gris });
      y += 8;
    });

    // Dernière page : le tableau jour par jour.
    pdf.page();
    pdf.texte(G, 72, t('cnTableau'), { taille: 18, gras: true });
    {
      const cols = [G, G + 92, G + 132, G + 172, G + 222, G + 262, G + 302, G + 372, G + 432];
      y = 104;
      pdf.texte(cols[1], y - 14, zonesNoms[0], { taille: 8, gras: true, couleur: C.z[0] });
      pdf.texte(cols[4], y - 14, zonesNoms[1], { taille: 8, gras: true, couleur: C.z[1] });
      [t('cnDate'), t('cnMin'), t('cnMoy'), t('cnMax'), t('cnMin'), t('cnMoy'), t('cnMax'), t('cnHeures'), t('cnKwh')].forEach((x, i) => pdf.texte(cols[i], y, x, { taille: 8, gras: true, couleur: C.gris }));
      pdf.texte(D, y, t('cnDefautsCourt'), { taille: 8, gras: true, couleur: C.gris, align: 'droite' });
      y += 8;
      for (let j = 1; j <= dernierJour; j++) {
        y += 20;
        pdf.trait([[G, y - 14], [D, y - 14]], { couleur: C.clair, epaisseur: 0.5 });
        const r = parJour[j];
        pdf.texte(cols[0], y, new Date(debutMois.getFullYear(), debutMois.getMonth(), j).toLocaleDateString(langue === 'en' ? 'en-GB' : 'fr-FR', { weekday: 'short', day: 'numeric' }), { taille: 9 });
        if (!r) { pdf.texte(cols[1], y, '—', { taille: 9, couleur: C.gris }); continue; }
        const z0 = r.zones[0] || {}, z1 = r.zones[1] || {};
        [z0.min, z0.moyenne, z0.max, z1.min, z1.moyenne, z1.max].forEach((v, i) => pdf.texte(cols[i + 1], y, deg1(v), { taille: 9 }));
        const h = (+z0.heures || 0) + (+z1.heures || 0), k = (+z0.kWh || 0) + (+z1.kWh || 0), dfs = (+z0.defauts || 0) + (+z1.defauts || 0);
        pdf.texte(cols[7], y, nombreFr(h, 1) + ' h', { taille: 9 });
        pdf.texte(cols[8], y, nombreFr(k, 2), { taille: 9 });
        pdf.texte(D, y, String(dfs), { taille: 9, align: 'droite', gras: dfs > 0, couleur: dfs > 0 ? [180, 35, 24] : C.texte });
      }
    }

    // Pied de chaque page.
    const total = pdf.nombrePages();
    for (let i = 0; i < total; i++) {
      pdf.surPage(i);
      pdf.trait([[G, 800], [D, 800]], { couleur: C.clair, epaisseur: 0.5 });
      pdf.texte(G, 814, t('cnPied', { n: s.nom || id, m: nomMois(debutMois, true) }), { taille: 8, couleur: C.gris });
      pdf.texte(D, 814, t('cnPage', { p: i + 1, t: total }), { taille: 8, couleur: C.gris, align: 'droite' });
    }
    const nomFichier = `carnet-${String(s.nom || id).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || id}-${cle}.pdf`;
    return { octets: pdf.fin(titreDoc), pages: total, nom: nomFichier, mois: deMois(debutMois, false) };
  }

  // --- La page Exports (F16, F17) ------------------------------------------
  /** @type {{id: string|null, mois: string, periode: number, pdf: any, csv: any, travail: string|null, progres: number, erreur: string, erreurDe: string}} */
  const ex = { id: null, mois: '0', periode: 30, pdf: null, csv: null, travail: null, progres: 0, erreur: '', erreurDe: '' };
  const partagePossible = () => typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && typeof File === 'function';
  function structureExports() {
    const seg = (action, attribut, valeur, lib) => `<button type="button" data-action="${action}" data-${attribut}="${valeur}" aria-pressed="false">${lib}</button>`;
    return `<label class="ligne-reglage choix-export" for="ex-socle"><span class="lib">${t('exSocle')}</span><select id="ex-socle"></select></label>
      <section class="carte carte-export" aria-labelledby="ex-titre-pdf">
        <div class="tete-export"><span class="pastille-export" aria-hidden="true">${icone('i-journal')}</span><span><h3 id="ex-titre-pdf">${t('exCarnet')}</h3><small>${t('exCarnetAide')}</small></span></div>
        <div class="segment" role="group" aria-label="${attr(t('exCarnet'))}">${seg('exMois', 'mois', '0', esc(t('exMoisCourant', { m: majuscule(nomMois(moisDe(0), false)) })))}${seg('exMois', 'mois', '1', esc(majuscule(nomMois(moisDe(1), false))))}</div>
        <div aria-live="polite" data-r="pdf"></div>
      </section>
      <section class="carte carte-export" aria-labelledby="ex-titre-csv">
        <div class="tete-export"><span class="pastille-export" aria-hidden="true">${icone('i-courbes')}</span><span><h3 id="ex-titre-csv">${t('exMesures')}</h3><small data-r="aide-csv"></small></span></div>
        <div class="segment" role="group" aria-label="${attr(t('exMesures'))}">${seg('exPeriode', 'periode', '30', t('ex30'))}${seg('exPeriode', 'periode', '365', t('exAn'))}</div>
        <div aria-live="polite" data-r="csv"></div>
      </section>
      <div class="groupe-reglages" data-r="mail" hidden>
        <label class="ligne-reglage interrupteur" for="ex-mail"><span class="lib">${t('exMail')}<small>${t('exMailAide')}</small></span>
          <input type="checkbox" id="ex-mail" role="switch"></label>
        <p class="aide" role="status" aria-live="polite" data-r="mail-etat"></p>
      </div>`;
  }
  function patcherExports() {
    const r = k => $(`#reglages [data-r="${k}"]`);
    const ids = config.socles.map(x => x.id);
    if (!ex.id || !ids.includes(ex.id)) ex.id = ids[0] || null;
    peindre($('#ex-socle'), config.socles.map(x => `<option value="${attr(x.id)}"${x.id === ex.id ? ' selected' : ''}>${esc(x.nom || x.id)}</option>`).join(''));
    const choix = $('#reglages .choix-export');
    if (choix) choix.hidden = config.socles.length < 2;
    doc.querySelectorAll('#reglages [data-action="exMois"]').forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute('data-mois') === ex.mois)));
    doc.querySelectorAll('#reglages [data-action="exPeriode"]').forEach(b => b.setAttribute('aria-pressed', String(+b.getAttribute('data-periode') === ex.periode)));
    texte(r('aide-csv'), serveur.actif() || ex.periode === 30 ? t('exMesuresFines') : t('exMesuresJour'));
    const pret = (quoi, lib) => `<div class="bandeau-fait"><span>${esc(lib)}</span><button type="button" class="btn btn-petit" data-action="exPartager" data-quoi="${quoi}">${partagePossible() ? t('exPartager') : t('exEnregistrer')}</button></div>`;
    const bouton = (action, lib, principal) => `<button type="button" class="btn btn-plein${principal ? '' : ' btn-secondaire'}" data-action="${action}"${ex.travail || !ex.id ? ' disabled' : ''}>${lib}</button>`;
    // L'erreur s'affiche sous l'export qui l'a eue : celle des mesures restait
    // invisible quand un carnet était prêt.
    const erreur = quoi => (ex.erreur && ex.erreurDe === quoi ? `<p class="aide">${esc(ex.erreur)}</p>` : '');
    peindre(r('pdf'), !ex.id ? `<p class="aide">${t('exAucunSocle')}</p>`
      : ex.pdf ? pret('pdf', t('exPdfPret', { m: ex.pdf.mois, n: ex.pdf.pages }))
      : ex.travail === 'pdf' ? `<button type="button" class="btn btn-plein" disabled>${t('exCreation')}</button>` : bouton('exPdf', t('exCreerPdf'), true) + erreur('pdf'));
    peindre(r('csv'), !ex.id ? ''
      : ex.csv ? pret('csv', t('exCsvPret', { n: ex.csv.lignes.toLocaleString(langue === 'en' ? 'en-GB' : 'fr-FR') }))
      : ex.travail === 'csv' ? `<button type="button" class="btn btn-plein btn-secondaire" disabled>${t('exLecture', { p: Math.round(ex.progres * 100) })}</button>` : bouton('exCsv', t('exExporterCsv'), false) + erreur('csv'));
    patcherCarnetMail(r);
  }

  // --- Carnet par e-mail (F16) : le serveur Terrariums l'envoie le 1er de
  // chaque mois, quand il sait envoyer des e-mails. L'état vient du serveur ;
  // les noms des socles aussi y vont (il ne connaît que leurs identifiants).
  /** @type {{charge: boolean, enCours: boolean, etat: any, erreur: string}} */
  const exMail = { charge: false, enCours: false, etat: null, erreur: '' };
  const carnetMailPossible = () => serveur.actif() && !!config.serveur.carnet;
  const nomsSocles = () => Object.fromEntries(config.socles.filter(x => x.nom).map(x => [x.id, String(x.nom)]));
  const jourMois = iso => {
    if (!iso) return '';
    const d = new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
    return d.getDate() === 1 && langue !== 'en' ? '1er ' + nomMois(d, false) : d.toLocaleDateString(langue === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'long' });
  };
  async function chargerCarnetMail() {
    if (exMail.charge || !carnetMailPossible()) return;
    exMail.charge = true;
    try {
      exMail.etat = await serveur.appel('GET', '/api/moi/carnet');
      exMail.erreur = '';
      // Un socle renommé depuis : le prochain carnet portera le bon nom.
      const noms = nomsSocles(), connus = exMail.etat.noms || {};
      if (exMail.etat.actif && (exMail.etat.socles || []).some(id => (noms[id] || '') !== (connus[id] || ''))) {
        serveur.appel('POST', '/api/moi/carnet', { noms }).then(r => { exMail.etat = r; }, () => { /* réessayé à la prochaine visite */ });
      }
    } catch (e) { exMail.erreur = t('exMailErreur', { m: e.message }); }
    invalider();
  }
  function patcherCarnetMail(r) {
    const bloc = r('mail');                      // la page Exports, qui seule l'appelle, l'a toujours
    bloc.hidden = !carnetMailPossible();
    if (bloc.hidden) return;
    chargerCarnetMail();
    const e = exMail.etat, c = /** @type {any} */ ($('#ex-mail'));
    const sansEmail = !!e && !e.email, sansSocle = !!e && !e.actif && !(e.socles || []).length;
    if (c) {
      c.checked = !!(e && e.actif);
      c.disabled = !e || exMail.enCours || sansEmail || sansSocle;
    }
    texte(r('mail-etat'), exMail.erreur || (!e ? '' : sansEmail ? t('exMailSansEmail') : sansSocle ? t('exMailSansSocle')
      : e.actif ? t('exMailActif', { e: e.email, d: jourMois(e.prochain) }) : ''));
  }
  async function basculerCarnetMail(actif) {
    if (exMail.enCours || !carnetMailPossible()) return;
    exMail.enCours = true; exMail.erreur = ''; invalider();
    try {
      const r = await serveur.appel('POST', '/api/moi/carnet', { actif, noms: nomsSocles() });
      exMail.etat = r;
      const mois = r.envoye ? deMois(new Date(+r.envoye.slice(0, 4), +r.envoye.slice(5, 7) - 1, 1), false) : '';
      message(!actif ? t('exMailCoupe') : r.envoye ? t('exMailEnvoye', { m: mois, e: r.email }) : r.nonEnvoye ? t('exMailPasEnvoye') : t('exMailActive', { d: jourMois(r.prochain) }));
    } catch (e) { exMail.erreur = t('exMailErreur', { m: e.message }); }
    exMail.enCours = false;
    invalider();
  }
  async function creerCarnetPdf() {
    const id = ex.id;
    if (!id || ex.travail) return;
    ex.travail = 'pdf'; ex.erreur = ''; invalider();
    try { ex.pdf = await construireCarnet(id, +ex.mois); }
    catch (e) { ex.erreur = e && e.delai ? t('exMuet', { n: socle(id).nom || id }) : t('exErreur', { m: e.message }); ex.erreurDe = 'pdf'; }
    ex.travail = null;
    invalider();
  }
  async function exporterMesuresCsv() {
    const id = ex.id;
    if (!id || ex.travail) return;
    ex.travail = 'csv'; ex.progres = 0; ex.erreur = ''; invalider();
    const s = socle(id);                                // ex.id : toujours un socle de la liste (patcherExports)
    const nom = String(s.nom || id).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || id;
    try {
      const f = v => (v === null || v === undefined) ? '' : (v / 100).toFixed(2);
      const g = v => (v === null || v === undefined || isNaN(v)) ? '' : String(v);
      const date = q => { const d = new Date(q * 1000), z = v => String(v).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`; };
      let lignes;
      if (ex.periode === 30 || serveur.actif()) {
        const points = await lireMesures(id, ex.periode, p => { ex.progres = Math.min(1, p); invalider(); });
        if (!points.length) throw new Error(t('exSansMesure'));
        lignes = ['epoch,date,zone1_temp,zone1_consigne,zone2_temp,zone2_consigne'].concat(points.map(q => [q[0], date(q[0]), f(q[1]), f(q[2]), f(q[3]), f(q[4])].join(',')));
      } else {
        // Un an sans serveur : les résumés journaliers du socle.
        const depuis = new Date(Date.now() - 365 * 86400000);
        const { jours } = await lireJours(id, depuis.toISOString().slice(0, 10));
        if (!jours.length) throw new Error(t('exSansMesure'));
        lignes = ['date,zone1_min,zone1_moyenne,zone1_max,zone1_heures,zone1_kwh,zone1_defauts,zone2_min,zone2_moyenne,zone2_max,zone2_heures,zone2_kwh,zone2_defauts']
          .concat(jours.slice().sort((a, b) => (a.date < b.date ? -1 : 1)).map(j => {
            const z = k => j.zones[k] || {};
            return [j.date, g(z(0).min), g(z(0).moyenne), g(z(0).max), g(z(0).heures), g(z(0).kWh), g(z(0).defauts),
              g(z(1).min), g(z(1).moyenne), g(z(1).max), g(z(1).heures), g(z(1).kWh), g(z(1).defauts)].join(',');
          }));
      }
      ex.csv = { nom: `mesures-${nom}-${ex.periode === 30 ? '30j' : '1an'}.csv`, octets: new TextEncoder().encode(lignes.join('\n') + '\n'), lignes: lignes.length - 1 };
    } catch (e) { ex.erreur = e && e.delai ? t('exMuet', { n: s.nom || id }) : t('exErreur', { m: e.message }); ex.erreurDe = 'csv'; }
    ex.travail = null;
    invalider();
  }
  // Partager (feuille du téléphone) quand le navigateur sait passer un
  // fichier ; sinon l'enregistrer. Le partage exige un geste : d'où ce bouton.
  async function partagerExport(quoi) {
    const f = quoi === 'pdf' ? ex.pdf : ex.csv;
    if (!f) return;
    const type = quoi === 'pdf' ? 'application/pdf' : 'text/csv';
    if (partagePossible()) {
      const fichier = new File([f.octets], f.nom, { type });
      if (navigator.canShare({ files: [fichier] })) {
        try { await navigator.share({ files: [fichier], title: f.nom }); return; }
        catch (e) { if (e && e.name === 'AbortError') return; }
      }
    }
    telecharger(f.nom, f.octets, type);
  }

  function dessinerReglages() {
    const racine = $('#reglages');
    const cle = pageReglages + '|' + langue;
    if (racine.dataset.page !== cle) {
      racine.dataset.page = cle;
      texte($('#titre-reglages'), t({ organiser: 'orgTitre', transfert: 'trTitre', exports: 'exTitre', partage: 'paTitre', aide: 'aiTitre' }[pageReglages] || 'reglagesTitre'));
      html(racine, pageReglages === 'organiser' ? structureOrganiser() : pageReglages === 'transfert' ? structureTransfert()
        : pageReglages === 'exports' ? structureExports() : pageReglages === 'partage' ? structurePartage()
        : pageReglages === 'aide' ? structureAide() : structureMenuReglages());
    }
    if (pageReglages === 'organiser') patcherOrganiser();
    else if (pageReglages === 'transfert') patcherTransfert();
    else if (pageReglages === 'exports') patcherExports();
    else if (pageReglages === 'partage') patcherPartage();
    else if (pageReglages === 'aide') patcherAide();
    else patcherMenuReglages();
  }

  // ------------------------------------------------------------------ détail
  // L'en-tête de l'accueil : un salut, puis le nom du terrarium, qui ramène à
  // la liste (son chevron pointe vers le bas).
  function enteteSocle(s, e) {
    return `<p class="salut">${t(SALUTS[Math.floor((new Date().getHours() + 19) % 24 / 13)])}</p>
      <h2 tabindex="-1"><button type="button" class="nom-terrarium" data-action="montrer" data-vue="liste">${esc(s.nom || s.id)}${icone('i-suite')}<span class="sr-only"> · ${t('tousTerrariums')}</span></button></h2>
      <div class="separe">${accesRetire(s) ? `<span class="badge warn">${t('accesRetire')}</span>` : lectureSeule(s) ? `<span class="badge neutre">${t('lectureSeuleCourt')}</span>` : s.partage ? `<span class="badge neutre">${t('partageReglage')}</span>` : ''}${e.zones.some(z => z && z.vacances) ? `<span class="badge ok">${t('vacBadge')}</span>` : ''}${e.alertesEnAttente ? `<span class="badge warn">${t('alertesAttente', { n: e.alertesEnAttente })}</span>` : ''}${badgeProto(e)}</div>`;
  }

  // Sous-titre de chaque rubrique : l'essentiel, lisible sans l'ouvrir.
  function sousTitre(k, s, e) {
    const zs = e.zones.filter(Boolean), g = generaux[s.id];
    const deux = cle => zs.map(z => deg(z[cle]) + '°').join(' / ');
    switch (k) {
      case 'animal': return nomEspece(s) || t('espAChoisir');
      case 'reglages': return zs.length && !(programmes[s.id] && programmes[s.id].actif) ? t('sousTemperatures', { j: deux('jour'), n: deux('nuit') }) : '';
      case 'alertes': return e.alertesEnAttente ? t('alertesAttente', { n: e.alertesEnAttente })
        : zs.some(z => z.defaut) ? t('defautEnCours') : t('aucuneAlerte');
      case 'securite': {
        if (!zs.length || zs[0].max === undefined) return '';
        const v = deg(Math.min(...zs.map(z => +z.max)));
        return g ? t('sousSecuriteAlim', { v, a: deg(g.amperes) }) : t('sousSecurite', { v });
      }
      case 'general': return e.sante && typeof e.sante.rssi === 'number'
        ? t('sousAppareil', { q: t(qualiteSignal(e.sante.rssi)) }) : '';
      case 'service': return t(estEquipe() ? 'sousService' : 'sousServiceClient');
      case 'journal': return t('sousJournal');
      default: {
        const dispo = versionApp && versionApp.firmware && versionApp.firmware.version;
        if (!e.version) return '';
        return dispo && compareVersions(dispo, e.version) > 0 ? t('majDispoCourt', { v: dispo }) : t('versionX', { v: e.version });
      }
    }
  }

  // Les gestes du quotidien, en pilules sous les zones : l'entretien (ou la
  // reprise, s'il est en cours), les vacances, l'aide. Socle muet ou partagé en
  // lecture seule : les deux premiers sont grisés, un appui dit pourquoi.
  function vivantCommandes(e) {
    const off = e.enLigne && !lectureSeule(socle(socleOuvert)) ? '' : ' aria-disabled="true"';
    const pilule = (classe, a, ic, lib) => `<button type="button" class="${classe}" ${a}>${icone(ic)}${lib}</button>`;
    return (e.entretienS > 0 ? pilule('btn', `data-action="cmd" data-cmd="entretien" data-params='{"minutes":0}'${off}`, 'i-ok', t('reprendreCourt'))
      : pilule('btn', `data-action="entretien"${off}`, 'i-pause', t('entretienCourt')))
      + pilule('btn btn-secondaire', `data-action="panneau" data-nom="vacances"${off}`, 'i-valise', t('vacBadge'))
      + pilule('btn btn-secondaire', 'data-action="reglagesApp" data-page="aide"', 'i-aide', t('aiTitre'));
  }

  // L'entretien : un tiroir demande pour combien de temps couper le chauffage.
  // Son contenu est reposé à chaque ouverture (la langue a pu changer).
  function demanderEntretien() {
    let dlg = $('#dlg-entretien');
    if (!dlg) {
      dlg = doc.createElement('dialog');
      dlg.id = 'dlg-entretien'; dlg.className = 'feuille tiroir';
      doc.body.appendChild(dlg);
    }
    html(dlg, `<h2>${t('entretienTitre')}</h2><p class="aide">${t('entretienTexte')}</p>
      <div class="choix-duree">${[15, 30, 60].map(m => `<button type="button" class="btn btn-secondaire" data-action="entretienDuree" data-minutes="${m}">${m < 60 ? t('dureeMin', { m }) : t('dureeH', { h: 1 })}</button>`).join('')}</div>
      <button type="button" class="btn btn-fantome btn-plein" data-action="entretienFermer">${t('cancel')}</button>`);
    ouvrirDialogue(dlg);
    dlg.querySelector('button').focus();
  }

  // Une rubrique ou un onglet fermé : 1 quand le socle est partagé en lecture
  // seule, 2 quand il ne répond pas ; 0 sinon.
  const fermee = (k, s, e) => (lectureSeule(s) && LECTURE_BLOQUE.includes(k) ? 1 : !e.enLigne && SOCLE_REQUIS.includes(k) ? 2 : 0);

  function dessinerSocle() {
    const s = socle(socleOuvert);
    if (!s) { montrer('liste'); return; }
    const e = etats[s.id] || { enLigne: false, zones: [] };
    const detail = $('#detail');

    // L'ossature (accueil, feuille, onglets) n'est posée qu'une fois par socle ouvert.
    if (detail.dataset.socle !== s.id) {
      detail.dataset.socle = s.id;
      html(detail, `<div class="accueil" data-r="accueil">
          <header class="accueil-tete" data-r="entete"></header>
          <section class="carte hors-ligne" data-r="horsligne" hidden></section>
          <section class="carte souci" data-r="souci" hidden></section>
          <div class="accueil-corps">
            <section class="carte vedette"><div data-r="etat"></div>${terrarium(especeDe(s))}</section>
            <div class="accueil-cote">
              <section class="zones-accueil" aria-label="${t('zones')}" data-r="zones"></section>
              <nav class="actions-accueil" aria-label="${t('commandesRapides')}" data-r="commandes"></nav>
            </div>
          </div>
        </div>
        <section class="feuille-panneau" data-r="feuille" aria-labelledby="titre-feuille" hidden>
          <header class="feuille-tete"><button type="button" class="rond" data-action="remonter">${icone('i-retour')}</button>
            <div><h2 id="titre-feuille" tabindex="-1" data-r="titre"></h2><small class="discret" data-r="nom"></small></div><span></span></header>
          <div class="pile" data-r="panneau"></div>
        </section>
        <nav class="onglets" aria-label="${t('sectionsSocle')}">${ONGLETS.map(([k, cle, ic]) =>
          `<button type="button" class="onglet" data-action="onglet" data-nom="${k}"><span class="onglet-ico">${icone(ic)}</span>${t(cle)}</button>`).join('')}</nav>`);
    }
    const accueil = panneauActif === 'etat';
    // Les quatre écrans de tête (accueil, courbes, horaires, réglages) gardent
    // la barre d'onglets ; une feuille ouverte depuis l'un d'eux la masque.
    const tete = ONGLETS.some(o => o[0] === panneauActif);
    const feuille = detail.querySelector('[data-r="feuille"]');
    detail.querySelector('[data-r="accueil"]').hidden = !accueil;
    feuille.hidden = accueil;
    detail.classList.toggle('avec-onglets', tete);
    detail.querySelector('.onglets').hidden = !tete;
    detail.querySelectorAll('.onglet').forEach((/** @type {any} */ b) => {
      b.setAttribute('aria-disabled', String(!!fermee(b.dataset.nom, s, e)));
      if (b.dataset.nom === panneauActif) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });

    if (accueil) {
      peindre(detail.querySelector('[data-r="entete"]'), enteteSocle(s, e));
      const hl = detail.querySelector('[data-r="horsligne"]');
      const muet = silencieux(e);
      hl.hidden = !!e.enLigne && !muet;
      peindre(hl, e.enLigne
        ? (muet ? `<div class="aide">${t('socleSilencieux', { m: minutesSilence(e) })}</div>` : '')
        : carteHorsLigne(s, e));
      const souci = detail.querySelector('[data-r="souci"]');
      const enDefaut = !!e.enLigne && e.zones.some(z => z && z.defaut);
      souci.hidden = !enDefaut;
      peindre(souci, enDefaut ? carteSouci(s, e) : '');
      detail.querySelector('[data-r="accueil"]').classList.toggle('eteint', !e.enLigne);
      peindre(detail.querySelector('[data-r="etat"]'), ligneEtat(e));
      const photo = detail.querySelector('.vedette .terrarium');
      photo.dataset.espece = especeDe(s);
      eclairer(photo, e);
      peindre(detail.querySelector('[data-r="zones"]'), [0, 1].map(k => zoneAccueil(e.zones[k], k, e)).join(''));
      peindre(detail.querySelector('[data-r="commandes"]'), vivantCommandes(e));
      return;
    }

    feuille.classList.toggle('racine', tete);
    feuille.dataset.panneau = panneauActif;
    texte(detail.querySelector('[data-r="titre"]'), panneauActif === 'zone'
      ? ((e.zones[zoneOuverte] && e.zones[zoneOuverte].nom) || t('zoneN', { n: zoneOuverte + 1 }))
      : t(TITRES[panneauActif]));
    texte(detail.querySelector('[data-r="nom"]'), s.nom || s.id);
    const retour = detail.querySelector('.feuille-tete [data-action="remonter"]');
    retour.hidden = tete;
    // La flèche dit où elle mène : le parent de la feuille, nommé, ou
    // simplement « Retour » quand on vient d'ailleurs (les vacances ouvertes
    // depuis l'accueil, les réglages depuis une zone).
    const { a, avant, o } = provenance(), parent = parentDe(a);
    retour.setAttribute('aria-label', t((avant || (o ? o.adresse : parent)) === parent ? RETOURS[SOUS_PANNEAUX[panneauActif]] || 'retourAccueil' : 'retourCourt'));
    // Le contenu n'est reconstruit (et ses champs réinitialisés) que si sa
    // structure change : autre feuille, zones qui arrivent, réglages chargés.
    const conteneur = detail.querySelector('[data-r="panneau"]');
    const zonesConnues = e.zones.filter(Boolean).length;
    // estEquipe() : les blocs techniques arrivent quand le serveur confirme le rôle.
    let cle = `${panneauActif}|${zonesConnues}|${generaux[s.id] ? 1 : 0}|${estEquipe() ? 1 : 0}`;
    if (panneauActif === 'general') cle += `|${stats[s.id] ? 1 : 0}`;
    if (panneauActif === 'zone') cle += `|${zoneOuverte}`;
    if (panneauActif === 'plages') cle += `|${programmes[s.id] ? (programmes[s.id].erreur ? 'e' : 1) : 0}|${generaux[s.id] ? 1 : 0}|${langue}`;
    if (panneauActif === 'vacances') cle += `|${generaux[s.id] && generaux[s.id].vacancesDebut !== undefined ? 1 : 0}`;
    if (panneauActif === 'service') cle += `|${serviceMod ? 1 : 0}|${e.enLigne ? 1 : 0}|${e.proto || 0}|${serveur.actif() ? 1 : 0}`;
    if (panneauActif === 'maj') {
      const d = majAutos[s.id];
      cle += `|${e.enLigne ? 1 : 0}|${e.sante && e.sante.majAuto ? 1 : 0}|${d ? [d.actif, d.plageDebut, d.plageFin, d.reporteeJusqua || 0].join(',') : '-'}`;
    }
    if (conteneur.dataset.cle !== cle) {
      conteneur.dataset.cle = cle;
      html(conteneur, construirePanneau(s, e));
    }
    patcherPanneau(s, e, conteneur);
  }

  function construirePanneau(s, e) {
    const zones = e.zones, g = generaux[s.id];
    switch (panneauActif) {
      case 'zone': return structureZone();
      case 'menu': return structureMenu();
      case 'animal': return structureAnimal(s);
      case 'reglages': return structureZones(zones, 'temperatures');
      case 'programme': return structureProgrammation() + structureZones(zones, 'programme') + carteSoleil(g);
      case 'plages': return structurePlages(s);
      case 'vacances': return structureVacances(s);
      case 'securite': return structureZones(zones, 'securite') + carteAlim(g);
      case 'courbes': return structureCourbes(zones);
      case 'alertes': return structureAlertes(s, e);
      case 'service': return structureService(s, e);
      case 'maj': return '<section class="carte" data-r="maj"></section>' + structureMajAuto(s, e);
      case 'journal': return structureJournal();
      default: return structureGeneral(s);
    }
  }

  // --- L'onglet Réglages d'un terrarium : ses rubriques, en deux groupes (le
  // terrarium, puis le socle lui-même), et la porte des réglages de l'application.
  function structureMenu() {
    const lignes = RUBRIQUES.map(([k, cle, ic]) =>
      `<button type="button" class="rubrique" data-action="panneau" data-nom="${k}">${icone(ic)}<span><strong>${t(cle)}</strong><small data-r="s-${k}"></small></span>${icone('i-suite')}</button>`);
    const groupe = (titre, interieur) => `<h3 class="titre-menu">${titre}</h3><nav class="rubriques" aria-label="${titre}">${interieur}</nav>`;
    return groupe(t('menuTerrarium'), lignes.slice(0, 4).join('')) + groupe(t('menuSocle'), lignes.slice(4).join(''))
      + groupe(t('menuAppli'), `<button type="button" class="rubrique" data-action="reglagesApp">${icone('i-compte')}<span><strong>${t('reglagesApp')}</strong><small>${t('sousReglagesApp')}</small></span>${icone('i-suite')}</button>`);
  }
  // Socle muet, ou partagé en lecture seule : les rubriques qui lui parlent
  // sont grisées, et leur sous-titre dit pourquoi.
  function patcherMenu(s, e, c) {
    RUBRIQUES.forEach(([k]) => {
      const f = fermee(k, s, e);
      const b = c.querySelector(`.rubrique[data-nom="${k}"]`);
      b.classList.toggle('inactive', !!f);
      b.setAttribute('aria-disabled', String(!!f));
      texte(c.querySelector(`[data-r="s-${k}"]`), f === 1 ? t('lectureSeuleCourt') : f ? t('reglableAuRetour') : sousTitre(k, s, e));
    });
  }

  // --- Nom et animal : le nom du terrarium et l'espèce qui y vit. L'espèce
  // choisit la photo du terrarium et propose des températures de départ ; elle
  // n'est gardée que sur cet appareil, comme le nom.
  const pucesEspece = action => `<div class="puces repli" role="group" aria-label="${t('espQui')}">${Object.keys(ESPECES).map(k =>
    `<button type="button" class="puce" data-action="${action}" data-espece="${k}" aria-pressed="false">${t(ESPECES[k].nom)}</button>`).join('')}</div>`;
  const marquerEspece = (racine, k) => racine.querySelectorAll('.puce[data-espece]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.espece === k)));
  // La vignette d'une espèce et, en une phrase, les températures proposées
  // pour elle (aucune pour « autre »).
  function apercuEspece(k) {
    const esp = ESPECES[k];
    return `${terrarium(k, true)}<p class="aide">${esp.jour ? t('espConseil', { n: t(esp.nom), a: deg(esp.jour[0]), b: deg(esp.jour[1]), c: deg(esp.nuit[0]), d: deg(esp.nuit[1]) })
      : t('espSansConseil')}</p>`;
  }
  function structureAnimal(s) {
    return `<section class="carte"><label for="an-nom">${t('anNom')}</label>
        <input id="an-nom" class="champ-nom" data-id="${attr(s.id)}" maxlength="40" autocomplete="off"></section>
      <section class="carte"><h2>${t('espQui')}</h2><p class="aide">${t('espAide')}</p>
        ${pucesEspece('espece')}
        <div class="apercu-espece" data-r="apercu"></div>
        <button type="button" class="btn btn-secondaire btn-plein mt" data-action="appliquerEspece">${t('espAppliquer')}</button></section>`;
  }
  function patcherAnimal(s, e, c) {
    const k = especeDe(s);
    // Le nom suit ce qui est enregistré, sauf pendant sa saisie.
    const champ = c.querySelector('#an-nom');
    if (doc.activeElement !== champ) champ.value = s.nom || s.id;
    marquerEspece(c, s.espece);
    peindre(c.querySelector('[data-r="apercu"]'), apercuEspece(k));
    // Les températures proposées ne partent que vers un socle qui répond et que l'on peut régler.
    const bouton = c.querySelector('[data-action="appliquerEspece"]');
    bouton.hidden = !ESPECES[k].jour;
    bouton.setAttribute('aria-disabled', String(!!fermee('reglages', s, e)));
  }
  // --- Alertes : en cours, alerte de test (F18), alertes du socle par ntfy (U31)
  // Le socle prévient lui-même, application fermée, par un sujet ntfy privé que
  // l'application tire au sort et lui donne : le socle ne rend que l'hôte de
  // son adresse, le sujet n'est gardé que sur ce téléphone.
  /** @type {Record<string, any>} */
  const reseaux = {};
  const essaisAlerte = {};          // id -> instant de la dernière alerte de test
  const sujetNtfy = () => 'terra-' + Array.from(crypto.getRandomValues(new Uint8Array(20)), x => 'abcdefghijklmnopqrstuvwxyz234567'[x & 31]).join('');
  function chargerReseau(id) {
    const e = etats[id] || {};
    if (!(e.proto >= 4) || !e.enLigne || lectureSeule(socle(id))) return;
    commander(id, 'reseau').then(r => { reseaux[id] = r; invalider(); }, () => {});
  }
  function structureAlertes(s, e) {
    return `<section class="etat-alertes" data-r="al-etat" aria-live="polite"></section>
      <section class="carte" data-r="notifs"></section>
      <section aria-labelledby="al-socle-titre">
        <h3 class="titre-section" id="al-socle-titre">${t('alertesSocleTitre')}</h3>
        <div class="groupe-reglages"><label class="ligne-reglage interrupteur" for="al-ntfy"><span class="lib">${t('alNtfy')}<small>${t('alNtfyAide')}</small></span>
          <input type="checkbox" id="al-ntfy" role="switch"${e.proto >= 4 && !lectureSeule(s) ? '' : ' disabled'}></label></div>
        <div class="al-ntfy-detail" data-r="al-ntfy"></div>
        <div class="boutons"><button type="button" class="btn btn-secondaire" data-action="panneau" data-nom="service">${icone('i-outil')}${t('alAutresAdresses')}</button></div>
      </section>`;
  }
  function patcherAlertes(s, e, r) {
    const zs = e.zones.filter(Boolean);
    const enCours = zs.filter(z => z.defaut || z.tropChaud || z.derive);
    const res = reseaux[s.id], conf = s;
    const essai = essaisAlerte[s.id];
    peindre(r('al-etat'), `<span class="pastille-ok${enCours.length ? ' ko' : ''}" aria-hidden="true">${icone(enCours.length ? 'i-alerte' : 'i-ok')}</span>
      <h3 class="titre-leger">${enCours.length ? t(enCours.length === 1 ? 'alUneEnCours' : 'alNEnCours', { n: enCours.length }) : t('alAucune')}</h3>
      ${enCours.map(z => `<p>${esc(z.nom || '')} · ${z.defaut ? t('defautLib', { d: esc(z.defaut) }) : z.tropChaud ? t('tropChaud') : t('derive')}</p>`).join('')}
      ${e.alertesEnAttente ? `<p class="aide">${t('alertesAttente', { n: e.alertesEnAttente })}</p>` : ''}
      ${res && res.alertes && estEquipe() ? (essai ? `<span class="bandeau-fait"><span>${t('alEssaiParti', { h: new Date(essai).toTimeString().slice(0, 5) })}</span></span>`
        : `<button type="button" class="btn btn-secondaire" data-action="alEssai">${t('alEssai')}</button>`) : ''}`);
    const box = /** @type {any} */ ($('#al-ntfy'));
    if (box && res) box.checked = !!res.alertes;
    let d = '';
    if (lectureSeule(s)) d = `<p class="aide">${t('lectureSeuleAlertes')}</p>`;
    else if (!(e.proto >= 4)) d = `<p class="aide">${t('alNtfyFirmware')}</p>`;
    else if (!res) d = `<p class="aide" aria-busy="true">${t('chargementReglages')}</p>`;
    else if (res.alertes && conf.ntfy && res.alertes === 'ntfy.sh') {
      const lien = 'https://ntfy.sh/' + conf.ntfy;
      d = `<ol class="etapes-ntfy"><li>${t('alNtfy1')}</li><li>${t('alNtfy2', { s: `<code>${esc(conf.ntfy)}</code>` })}</li></ol>
        <div class="boutons deux"><a class="btn" href="${attr(lien)}" target="_blank" rel="noopener noreferrer">${t('alNtfyOuvrir')}</a>
          <button type="button" class="btn btn-secondaire" data-action="alCopierSujet">${t('alNtfyCopier')}</button></div>
        <p class="aide">${t('alNtfyPrive')}</p>`;
    } else if (res.alertes) d = `<p class="aide">${t('alNtfyAilleurs', { h: esc(res.alertes) })}</p>`;
    peindre(r('al-ntfy'), d);
  }
  async function alertesSocle(id, oui) {
    const s = socle(id);                         // le socle ouvert
    try {
      if (oui) {
        const res = reseaux[id];
        if (res && res.alertes && res.alertes !== 'ntfy.sh' &&
            !await confirmer({ titre: t('alNtfy'), texte: t('alNtfyRemplacer', { h: res.alertes }), ok: t('alNtfyActiver') })) { invalider(); return; }
        if (!s.ntfy) { s.ntfy = sujetNtfy(); sauver(); }
        reseaux[id] = await commander(id, 'reseau', { urlAlertes: 'https://ntfy.sh/' + s.ntfy, formatAlertes: 1 });
        message(t('alNtfyActif'));
      } else {
        reseaux[id] = await commander(id, 'reseau', { urlAlertes: '' });
        delete essaisAlerte[id];
        message(t('alNtfyCoupe'));
      }
    } catch (err) { message(err.message, true); }
    invalider();
  }
  async function alerteEssai(id) {
    try {
      await commander(id, 'reseau', { essai: true });
      // Avec le serveur Terrariums, ses notifications s'essaient du même geste.
      if (serveur.actif() && config.serveur.pushActif) serveur.appel('POST', '/api/push/essai', {}).catch(() => {});
      essaisAlerte[id] = Date.now();
      message(t('alEssaiEnvoye'));
    } catch (err) { message(err.message, true); }
    invalider();
  }

  // --- Plages horaires (F5), vacances (F6), préchauffage (F7), saisons (F9) ---
  // Le programme vient du socle (action « programme ») ; ce que la journée
  // devient (frise, exemple d'hiver) se calcule ici comme le firmware le fait.
  /** @type {Record<string, any>} */
  const programmes = {};
  function chargerProgramme(id, force) {
    if (!force && programmes[id] && !programmes[id].erreur) return Promise.resolve(programmes[id]);
    return commander(id, 'programme').then(r => { programmes[id] = r; invalider(); return r; },
      e => { programmes[id] = { erreur: e && e.message }; invalider(); return null; });
  }
  const ecartMin = (de, vers) => (((vers - de) % 1440) + 1440) % 1440;
  // La plus fraîche des plages : la nuit (-1 si une seule, ou toutes égales).
  function nuitDe(l) {
    if (l.length < 2) return -1;
    const v = l.map(q => q.consignes.reduce((a, b) => a + b, 0)), mini = Math.min(...v);
    return Math.max(...v) > mini ? v.indexOf(mini) : -1;
  }
  // Début d'une plage en hiver : la nuit plus tôt, la plage qui la suit plus tard.
  function debutHiver(l, k, raccourci) {
    const n = l.length, d = l[k].debut, nuit = nuitDe(l);
    if (!raccourci || nuit < 0 || n < 2) return d;
    const demi = Math.floor(raccourci / 2);
    const marge = e => Math.min(demi, Math.floor((e > 15 ? e - 15 : 0) / (n === 2 ? 2 : 1)));
    if (k === nuit) return (d + 1440 - marge(ecartMin(l[(k + n - 1) % n].debut, d))) % 1440;
    if (k === (nuit + 1) % n) return (d + marge(ecartMin(d, l[(k + 1) % n].debut))) % 1440;
    return d;
  }
  // Les périodes d'une journée, triées : plages du jeu, ou jour et nuit des zones.
  function periodesJour(s, e, jeu, raccourci) {
    const p = programmes[s.id], zs = e.zones;
    if (p && p.actif) {
      const l = p[jeu], nuit = nuitDe(l);
      return l.map((q, k) => ({ debut: debutHiver(l, k, raccourci), nom: q.nom, nuit: k === nuit, consignes: q.consignes }))
        .sort((a, b) => a.debut - b.debut);
    }
    const z0 = zs[0];
    if (!z0 || z0.debutJour === undefined) return [];
    let dJ = z0.debutJour, dN = z0.debutNuit;
    if (raccourci) {
      const jour = ecartMin(dJ, dN), r = Math.min(raccourci, jour > 60 ? jour - 60 : 0);
      dJ = (dJ + Math.floor(r / 2)) % 1440; dN = (dN + 1440 - (r - Math.floor(r / 2))) % 1440;
    }
    const jour = { debut: dJ, nom: t('progJour'), nuit: false, consignes: zs.map(z => z && +z.jour) };
    const nuit = { debut: dN, nom: t('progNuit'), nuit: true, consignes: zs.map(z => z && +z.nuit) };
    return dJ < dN ? [jour, nuit] : [nuit, jour];
  }
  // Frise des 24 heures : barres en SVG (la CSP refuse les styles en ligne),
  // repère de l'instant et heures placés après coup (data-pos → style.left,
  // par le CSSOM). « grande » : celle de la Programmation, bornée de 00:00 à 24:00.
  function frise(periodes, maintenant, grande) {
    if (!periodes.length) return '';
    const sommes = periodes.map(q => q.consignes.reduce((a, b) => a + (+b || 0), 0)), maxi = Math.max(...sommes);
    const chaud = periodes.length > 2 && sommes.filter(v => v === maxi).length === 1;
    const classe = (q, i) => (q.nuit ? 'nuit' : chaud && sommes[i] === maxi ? 'chaud' : 'jour');
    const n = periodes.length, pos = m => (m / 14.4).toFixed(2);
    let rects = periodes.map((q, i) => {
      const fin = i + 1 < n ? periodes[i + 1].debut : 1440;
      return `<rect class="${classe(q, i)}" x="${q.debut}" width="${Math.max(0, fin - q.debut)}" y="0" height="44"/>`;
    }).join('');
    if (periodes[0].debut > 0) rects = `<rect class="${classe(periodes[n - 1], n - 1)}" x="0" width="${periodes[0].debut}" y="0" height="44"/>` + rects;
    // Les heures des changements, sans chevauchement : 11 % d'écart au moins.
    // Les bornes 00:00 et 24:00 cèdent la place à un changement trop proche.
    const heures = [];
    let dernier = -100;
    periodes.map(q => q.debut).filter(m => m > 0).sort((x, y) => x - y).forEach(m => {
      const v = m / 14.4;
      if (v - dernier >= 11) { heures.push(m); dernier = v; }
    });
    const debutLibre = grande && (!heures.length || heures[0] / 14.4 >= 16);
    const finLibre = grande && (!heures.length || heures[heures.length - 1] / 14.4 <= 84);
    const resume = periodes.map((q, i) => t('progFriseBout', { p: q.nom || '', h: enHHMM(periodes[(i + 1) % n].debut) })).join(', ');
    const ici = maintenant !== null && maintenant !== undefined;
    return `<div class="frise${grande ? ' grande' : ''}" role="img" aria-label="${attr(resume)}">
      <div class="frise-barre"><svg viewBox="0 0 1440 44" preserveAspectRatio="none" aria-hidden="true">${rects}</svg>${ici
        ? `<span class="frise-maintenant" data-pos="${pos(maintenant)}"></span><span class="frise-instant" data-pos="${pos(maintenant)}" aria-hidden="true">${enHHMM(maintenant)}</span>` : ''}</div>
      <div class="frise-heures" aria-hidden="true">${debutLibre ? '<span class="borne">00:00</span>' : ''}${heures.map(m => `<span data-pos="${pos(m)}">${enHHMM(m)}</span>`).join('')}${finLibre ? '<span class="borne fin">24:00</span>' : ''}</div></div>`;
  }
  function placerHeures(racine) {
    racine.querySelectorAll('.frise [data-pos]').forEach((/** @type {any} */ el) => { el.style.left = el.dataset.pos + '%'; });
  }
  // L'heure du socle (à défaut, celle du téléphone) et son jour de semaine.
  function heureSocle(e) {
    const h = /(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(String(e.heure || ''));
    const d = h ? new Date(+h[1], +h[2] - 1, +h[3], +h[4], +h[5]) : new Date();
    return { minutes: d.getHours() * 60 + d.getMinutes(), jour: d.getDay(), date: d };
  }
  const degCourt = v => (Math.round(+v * 10) % 10 === 0 ? String(Math.round(+v)) : deg(v));
  const jeuDuJour = (p, jour) => (p && p.weekend && (jour === 0 || jour === 6) ? 'weekEnd' : 'semaine');
  const jourCourt = epoch => new Date(epoch * 1000).toLocaleDateString(langue === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'short' });
  const jourLong = epoch => new Date(epoch * 1000).toLocaleDateString(langue === 'en' ? 'en-GB' : 'fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const vacancesProgrammees = g => !!(g && g.vacancesFin && g.vacancesFin > Date.now() / 1000);
  // Les plages décident-elles des consignes ? Le programme lu, ou à défaut la
  // plage que le socle annonce dans son état.
  const plagesActives = id => (programmes[id] && !programmes[id].erreur ? !!programmes[id].actif
    : etats[id].zones.some(z => z && z.plage));

  // En tête de la Programmation : où en est la journée, et ses deux sous-feuilles.
  function structureProgrammation() {
    return `<section class="prog-maintenant" data-r="prog-maintenant"></section>
      <div class="groupe-reglages">
        <button type="button" class="ligne-reglage" data-action="panneau" data-nom="plages"><span class="lib">${t('progPlagesSaisons')}</span><span class="valeur" data-r="prog-plages"></span>${icone('i-suite')}</button>
        <button type="button" class="ligne-reglage" data-action="panneau" data-nom="vacances"><span class="lib">${t('progVacances')}</span><span class="valeur" data-r="prog-vacances"></span>${icone('i-suite')}</button>
      </div>
      <p class="aide" data-r="prog-note" hidden>${t('progPlagesDecident')}</p>`;
  }
  function patcherProgrammation(s, e, r) {
    const g = generaux[s.id], p = programmes[s.id], zs = e.zones, z0 = zs[0];
    const h = heureSocle(e);
    const periodes = periodesJour(s, e, jeuDuJour(p, h.jour), g ? +g.raccourciActuel || 0 : 0);
    let tete = '';
    if (z0 && e.enLigne) {
      const nuit = z0.periode ? z0.periode === 'nuit' : (periodeZone(z0, e) || { jour: true }).jour === false;
      const nom = z0.plage || t(nuit ? 'progNuit' : 'progJour');
      const cibles = zs.filter(Boolean).map(z => deg(z.consigne) + '°').join(t('progEt'));
      const fin = z0.suivanteA !== undefined ? z0.suivanteA : (periodeZone(z0, e) || {}).fin;
      tete = `<span class="prog-sur">${t('progMaintenant')}</span>
        <div class="prog-titre">${icone(nuit ? 'i-lune' : 'i-soleil')}<span>${esc(nom)}</span></div>
        <span class="prog-cibles">${fin !== undefined ? t('progCibles', { c: cibles, h: enHHMM(fin) }) : cibles}</span>`;
    }
    peindre(r('prog-maintenant'), tete + frise(periodes, z0 && e.enLigne ? h.minutes : null, true)
      + (z0 && +z0.rampe ? `<p class="aide">${t('progRampe', { m: +z0.rampe })}</p>` : ''));
    placerHeures(r('prog-maintenant'));
    texte(r('prog-plages'), p && !p.erreur ? (p.actif ? t('progNPlages', { n: p.semaine.length }) : t('progJourNuit')) : '');
    texte(r('prog-vacances'), !g ? '' : vacancesProgrammees(g)
      ? (g.vacancesEnCours ? t('progVacancesEnCours', { b: jourCourt(g.vacancesFin - 1) }) : t('progVacancesDu', { a: jourCourt(g.vacancesDebut), b: jourCourt(g.vacancesFin - 1) }))
      : t('progNon'));
    const note = r('prog-note');
    if (note) note.hidden = !(p && p.actif);
  }

  // --- La feuille Plages et saisons ---------------------------------------
  // La liste se lit comme la journée ; chaque plage s'ouvre dans une boîte de
  // dialogue, et ce qui y est validé part aussitôt au socle (programme entier).
  const vuePlages = { jeu: 'semaine' };
  const squeletteFeuille = () => `<section class="carte"><div class="squelette-bloc" aria-busy="true"><span class="sr-only">${t('chargementReglages')}</span><span class="os os-1"></span><span class="os os-3"></span></div></section>`;
  const MOIS_HIVER = () => Array.from({ length: 12 }, (_, i) => new Date(2001, i, 1).toLocaleDateString(langue === 'en' ? 'en-GB' : 'fr-FR', { month: 'long' }));
  const jourMoisTexte = mmjj => {
    const m = Math.floor(mmjj / 100), j = mmjj % 100;
    return langue === 'en' ? `${j} ${MOIS_HIVER()[m - 1]}` : `${j === 1 ? '1er' : j} ${MOIS_HIVER()[m - 1]}`;
  };
  // La plus fraîche d'une liste de plages, dans l'ordre de la journée.
  const plagesTriees = l => { const n = nuitDe(l); return l.map((q, k) => ({ ...q, nuit: k === n })).sort((x, y) => x.debut - y.debut); };
  function structurePlages(s) {
    const p = programmes[s.id];
    if (!p) return squeletteFeuille();
    if (p.erreur) return `<section class="carte aide">${t('plIllisible', { m: esc(p.erreur) })}</section>`;
    const g = generaux[s.id] || {};
    const seg = (action, attribut, valeur, lib) => `<button type="button" data-action="${action}" data-${attribut}="${valeur}" aria-pressed="false">${lib}</button>`;
    const dateChoix = (id, mmjj) => `<select id="${id}-j" aria-label="${attr(t('plJour'))}">${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}"${i + 1 === mmjj % 100 ? ' selected' : ''}>${i + 1}</option>`).join('')}</select>
        <select id="${id}-m" aria-label="${attr(t('plMois'))}">${MOIS_HIVER().map((m, i) => `<option value="${i + 1}"${i + 1 === Math.floor(mmjj / 100) ? ' selected' : ''}>${m}</option>`).join('')}</select>`;
    return `<section aria-label="${attr(t('plApercu'))}" class="apercu-plages" data-r="pl-apercu"></section>
      <div class="groupe-reglages"><label class="ligne-reglage interrupteur" for="pl-actif"><span class="lib">${t('plActives')}<small>${t('plActivesAide')}</small></span>
        <input type="checkbox" id="pl-actif" role="switch"></label></div>
      <section aria-labelledby="pl-titre">
        <h3 class="titre-section" id="pl-titre" data-r="pl-titre"></h3>
        <div class="segment jeux-plages" role="group" aria-label="${attr(t('plJeuAria'))}" data-r="pl-jeux">${seg('plJeu', 'jeu', 'semaine', t('plSemaine'))}${seg('plJeu', 'jeu', 'weekEnd', t('plWeekend'))}</div>
        <div class="groupe-reglages liste-plages" data-r="pl-liste"></div>
        <p class="aide pl-aide" data-r="pl-aide"></p>
        <div class="ligne-jours"><span>${t('plJours')}</span><div class="segment" role="group" aria-label="${attr(t('plJours'))}" data-r="pl-weekend">${seg('plWeekend', 'w', '0', t('plTous'))}${seg('plWeekend', 'w', '1', t('plSemaineWeekend'))}</div></div>
      </section>
      <section aria-labelledby="pl-saisons">
        <h3 class="titre-section" id="pl-saisons">${t('plSaisons')}</h3>
        <div class="groupe-reglages">
          <label class="ligne-reglage interrupteur" for="pl-saisons-actif"><span class="lib">${t('plSuivre')}<small data-r="pl-transition"></small></span>
            <input type="checkbox" id="pl-saisons-actif" role="switch"></label>
          <div data-r="pl-saisons-detail">
            <div class="ligne-reglage saison-ete">${icone('i-soleil')}<span class="lib">${t('plEte')}<small>${t('plEteAide')}</small></span></div>
            <div class="ligne-reglage saison-hiver">${icone('i-flocon')}<span class="lib"><span data-r="pl-hiver"></span><small data-r="pl-hiver-aide"></small></span></div>
          </div>
        </div>
        <p class="aide pl-exemple" data-r="pl-exemple"></p>
        <details class="reglages-hiver"><summary>${t('plRegler')}</summary>
          <div class="rangee mt"><div><span class="etiquette">${t('plHiverDebut')}</span><div class="choix-date">${dateChoix('pl-hd', g.hiverDebut || 1201)}</div></div>
            <div><span class="etiquette">${t('plHiverFin')}</span><div class="choix-date">${dateChoix('pl-hf', g.hiverFin || 228)}</div></div></div>
          <div class="rangee"><div><label for="pl-hdec">${t('plHiverDecalage')}</label><input id="pl-hdec" inputmode="decimal" value="${attr(deg(g.hiverDecalage !== undefined ? g.hiverDecalage : 2))}"></div>
            <div><label for="pl-hrac">${t('plHiverRaccourci')}</label><input id="pl-hrac" inputmode="numeric" value="${attr(g.hiverRaccourciMin !== undefined ? g.hiverRaccourciMin : 60)}"></div>
            <div><label for="pl-htr">${t('plTransition')}</label><input id="pl-htr" inputmode="numeric" value="${attr(g.saisonTransitionJ !== undefined ? g.saisonTransitionJ : 14)}"></div></div>
          <div class="boutons"><button type="button" class="btn btn-secondaire" data-action="plHiver">${t('enregistrer')}</button></div>
        </details>
      </section>
      <section aria-labelledby="pl-pre">
        <h3 class="titre-section" id="pl-pre">${t('plPrechauffage')}</h3>
        <div class="groupe-reglages"><label class="ligne-reglage interrupteur" for="pl-pre-actif"><span class="lib">${t('plPreLib')}<small>${t('plPreAide')}</small></span>
          <input type="checkbox" id="pl-pre-actif" role="switch"></label></div>
        <p class="aide" data-r="pl-montee"></p>
      </section>`;
  }
  function patcherPlages(s, e, r) {
    const p = programmes[s.id], g = generaux[s.id], zs = e.zones;
    if (!p || p.erreur) return;
    if (!p.weekend) vuePlages.jeu = 'semaine';
    const l = p[vuePlages.jeu];
    const periodes = p.actif ? plagesTriees(l) : periodesJour(s, e, 'semaine', 0);
    peindre(r('pl-apercu'), frise(periodes, null));
    placerHeures(r('pl-apercu'));
    const actif = /** @type {any} */ ($('#pl-actif'));
    if (actif) actif.checked = !!p.actif;
    texte(r('pl-titre'), t('plDuJour', { n: l.length }));
    const jeux = r('pl-jeux');
    if (jeux) {
      jeux.hidden = !p.weekend;
      jeux.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute('data-jeu') === vuePlages.jeu)));
    }
    const we = r('pl-weekend');
    if (we) we.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String((b.getAttribute('data-w') === '1') === !!p.weekend)));
    const tri = l.map((q, k) => ({ q, k })).sort((x, y) => x.q.debut - y.q.debut);
    peindre(r('pl-liste'), tri.map(({ q, k }) => `<button type="button" class="ligne-reglage ligne-plage" data-action="plEditer" data-k="${k}">
        <span class="pl-heure">${enHHMM(q.debut)}</span><span class="lib">${esc(q.nom || t('plPlageN', { n: k + 1 }))}</span>
        <span class="valeur">${q.consignes.map(c => deg(c) + '°').join(' · ')}</span>${icone('i-suite')}</button>`).join('')
      + (l.length < 4 ? `<button type="button" class="btn btn-pointille" data-action="plEditer" data-k="-1">${icone('i-plus')}${t('plAjouter')}</button>` : ''));
    texte(r('pl-aide'), t(p.actif ? 'plAideZones' : 'plAideCoupees', { a: (zs[0] && zs[0].nom) || t('zoneN', { n: 1 }), b: (zs[1] && zs[1].nom) || t('zoneN', { n: 2 }) }));
    if (!g) return;
    const sa = /** @type {any} */ ($('#pl-saisons-actif')), pre = /** @type {any} */ ($('#pl-pre-actif'));
    if (sa) sa.checked = !!g.saisonsActives;
    if (pre) pre.checked = !!g.prechauffage;
    texte(r('pl-transition'), t('plSuivreAide', { n: g.saisonTransitionJ }));
    texte(r('pl-hiver'), t('plHiver', { a: jourMoisTexte(g.hiverDebut), b: jourMoisTexte(g.hiverFin) }));     // lus avec le programme (3.5)
    const rac = +g.hiverRaccourciMin || 0;
    texte(r('pl-hiver-aide'), t('plHiverAide', { d: degCourt(g.hiverDecalage), r: rac % 60 === 0 && rac ? t(rac === 60 ? 'plUneHeure' : 'plHeures', { n: rac / 60 }) : t('plMinutes', { n: rac }) }));
    const detail = r('pl-saisons-detail');
    if (detail) detail.classList.toggle('inactif', !g.saisonsActives);
    texte(r('pl-exemple'), g.saisonsActives ? exempleHiver(s, e, g, p) : '');
    const v = Array.isArray(g.vitesseMontee) ? g.vitesseMontee : null;
    texte(r('pl-montee'), v && g.prechauffage ? t('plMontee', { a: (zs[0] && zs[0].nom) || t('zoneN', { n: 1 }), va: deg(v[0]), b: (zs[1] && zs[1].nom) || t('zoneN', { n: 2 }), vb: deg(v[1]) }) : '');
  }
  // « Le 15 janvier : pic à 32,0° au lieu de 34,0°, journée de 08:30 à 19:30. »
  // Le milieu de l'hiver, en plein effet.
  function exempleHiver(s, e, g, p) {
    const a = new Date(2001, Math.floor(g.hiverDebut / 100) - 1, g.hiverDebut % 100), b = new Date(2001, Math.floor(g.hiverFin / 100) - 1, g.hiverFin % 100);
    if (b < a) b.setFullYear(2002);
    const milieu = new Date(a.getTime() + Math.round((b.getTime() - a.getTime()) / 2 / 86400000) * 86400000);
    const quand = jourMoisTexte((milieu.getMonth() + 1) * 100 + milieu.getDate());
    const d = +g.hiverDecalage || 0, rac = +g.hiverRaccourciMin || 0;
    if (!d && !rac) return t('plRienEnHiver', { j: quand });
    const l = p.actif ? p.semaine : null;
    // Une plage sans nom garde celui de la liste : « Plage 2 » pour la deuxième.
    const periodes = l ? (() => { const n = nuitDe(l); return l.map((q, k) => ({ debut: debutHiver(l, k, rac), nuit: k === n, consignes: q.consignes, nom: q.nom || t('plPlageN', { n: k + 1 }) })).sort((x, y) => x.debut - y.debut); })()
      : periodesJour(s, e, 'semaine', rac);
    const morceaux = [];
    if (d) {
      const pic = periodes.slice().sort((x, y) => y.consignes[0] - x.consignes[0])[0];
      if (pic) morceaux.push(t('plExPic', { p: l ? `« ${pic.nom} »` : t('progJour').toLowerCase(), c: deg(+pic.consignes[0] - d), c0: deg(+pic.consignes[0]) }));
    }
    const iNuit = periodes.findIndex(q => q.nuit);
    if (rac && iNuit >= 0) morceaux.push(t('plExJour', { a: enHHMM(periodes[(iNuit + 1) % periodes.length].debut), b: enHHMM(periodes[iNuit].debut) }));
    return t('plExemple', { j: quand, m: morceaux.join(', ') });
  }
  // Le programme tel que le socle l'attend : chaque jeu trié, consignes au dixième.
  const programmePropre = p => {
    const propre = l => l.slice().sort((a, b) => a.debut - b.debut).map(q => ({ debut: q.debut, nom: q.nom || '', consignes: q.consignes.map(c => Math.round(c * 10) / 10) }));
    return { actif: !!p.actif, weekend: !!p.weekend, semaine: propre(p.semaine), weekEnd: propre(p.weekEnd) };
  };
  async function envoyerProgramme(id, p) {
    const r = await commander(id, 'programme', p);
    programmes[id] = r;
    commander(id, 'etat').catch(() => {});
    invalider();
    return r;
  }
  // La boîte d'une plage : k = -1 pour en ajouter une.
  function editerPlage(k) {
    const id = socleOuvert, p = programmes[id];
    if (!id || !p || p.erreur) return;
    const jeu = vuePlages.jeu, l = p[jeu], zs = etats[id].zones;
    let q = l[k];
    if (!q) {
      // Au milieu du plus grand creux de la journée, arrondi au quart d'heure
      // (le socle tient toujours une plage au moins par jeu).
      const tri = l.slice().sort((x, y) => x.debut - y.debut);
      let ou = 0, creux = -1;
      tri.forEach((x, i) => { const e_ = ecartMin(x.debut, tri[(i + 1) % tri.length].debut) || 1440; if (e_ > creux) { creux = e_; ou = i; } });
      q = { debut: (tri[ou].debut + Math.round(creux / 2 / 15) * 15) % 1440, nom: '', consignes: tri[ou].consignes.slice() };
      k = -1;
    }
    let dlg = /** @type {any} */ ($('#dlg-plage'));
    if (!dlg) { dlg = doc.createElement('dialog'); dlg.id = 'dlg-plage'; dlg.className = 'feuille'; dlg.setAttribute('aria-labelledby', 'dp-titre'); doc.body.appendChild(dlg); }
    const nomZ = i => (zs[i] && zs[i].nom) || t('zoneN', { n: i + 1 });
    html(dlg, `<form novalidate><h2 id="dp-titre">${k < 0 ? t('plNouvelle') : t('plModifier', { p: esc(q.nom || t('plPlageN', { n: k + 1 })) })}</h2>
      ${p.weekend ? `<p class="aide">${t(jeu === 'weekEnd' ? 'plPourWeekend' : 'plPourSemaine')}</p>` : ''}
      <div class="rangee mt"><div><label for="dp-debut">${t('plDebut')}</label><input id="dp-debut" inputmode="numeric" autocomplete="off" value="${attr(enHHMM(q.debut))}"></div>
        <div><label for="dp-nom">${t('plNom')}</label><input id="dp-nom" maxlength="16" autocomplete="off" value="${attr(q.nom || '')}"></div></div>
      <div class="rangee">${[0, 1].map(i => `<div><label for="dp-c${i}">${t('plConsigneZone', { z: esc(nomZ(i)) })}</label><input id="dp-c${i}" inputmode="decimal" autocomplete="off" value="${attr(deg(q.consignes[i]))}"></div>`).join('')}</div>
      <p class="erreur-code" id="dp-erreur" role="alert"></p>
      <div class="boutons fin">${k >= 0 && l.length > 1 ? `<button type="button" class="btn btn-fantome btn-danger" data-dp="retirer">${t('plRetirerCourt')}</button>` : ''}
        <button type="button" class="btn btn-secondaire" data-dp="annuler">${t('annuler')}</button><button type="submit" class="btn">${t('enregistrer')}</button></div></form>`);
    const erreur = m => texte($('#dp-erreur'), m);
    let fini = false;
    const fin = () => { if (fini) return; fini = true; fermerDialogue(dlg); const b = $(`#detail [data-action="plEditer"][data-k="${k}"]`) || $('#detail [data-action="plEditer"]'); if (b) b.focus(); };
    // Le jeu modifié part entier : une plage retirée ou ajoutée change la liste.
    const envoyer = async liste => {
      const n = JSON.parse(JSON.stringify(p));
      n[jeu] = liste;
      try { await envoyerProgramme(id, programmePropre(n)); message(t('plEnregistre')); fin(); }
      catch (err) { erreur(err.message); }
    };
    dlg.querySelector('[data-dp="annuler"]').addEventListener('click', fin);
    const retirer = dlg.querySelector('[data-dp="retirer"]');
    if (retirer) retirer.addEventListener('click', () => envoyer(l.filter((_, i) => i !== k)));
    dlg.addEventListener('close', () => { fini = true; }, { once: true });
    dlg.querySelector('form').addEventListener('submit', ev => {
      ev.preventDefault(); ev.stopPropagation();
      const debut = depuisHHMM(dlg.querySelector('#dp-debut').value);
      if (debut === null) { erreur(t('horaireInvalide', { v: dlg.querySelector('#dp-debut').value })); return; }
      const c = [0, 1].map(i => nombre(dlg.querySelector('#dp-c' + i).value));
      if (c.some(v => isNaN(v))) { erreur(t('plConsigneIllisible')); return; }
      const nouvelle = { debut, nom: dlg.querySelector('#dp-nom').value.trim(), consignes: c };
      envoyer(k < 0 ? l.concat([nouvelle]) : l.map((x, i) => (i === k ? nouvelle : x)));
    });
    ouvrirDialogue(dlg);
    setTimeout(() => { dlg.querySelector('#dp-debut').focus(); }, 30);
  }
  const api2 = {
    plJeu(j) { if (vuePlages.jeu !== j) { vuePlages.jeu = j; invalider(); } },
    async plWeekend(oui) {
      const id = socleOuvert, p = programmes[id];
      if (!id || !p || p.erreur || !!p.weekend === oui) return;
      // Un week-end jamais réglé (le Jour et Nuit d'origine) part des plages de la semaine.
      const dOrigine = l => Array.isArray(l) && l.length === 2 && l.map(q => q.nom).sort().join() === 'Jour,Nuit';
      const params = { weekend: oui };
      if (oui && dOrigine(p.weekEnd) && !dOrigine(p.semaine)) params.weekEnd = programmePropre(p).semaine;
      try {
        await envoyerProgramme(id, params);
        vuePlages.jeu = oui ? 'weekEnd' : 'semaine';
        message(t(oui ? 'plWeekendActif' : 'plTousLesJours'));
      } catch (err) { message(err.message, true); }
      invalider();
    },
    async plActif(oui) {
      const id = socleOuvert;
      if (!id) return;
      try { await envoyerProgramme(id, { actif: oui }); message(t(oui ? 'plActivees' : 'plCoupees')); }
      catch (err) { message(err.message, true); invalider(); }
    },
    async globauxProg(params, ok) {
      const id = socleOuvert;
      if (!id) return false;
      try { generaux[id] = await commander(id, 'globaux', params); if (ok) message(ok); commander(id, 'etat').catch(() => {}); invalider(); return true; }
      catch (err) { message(err.message, true); invalider(); return false; }
    },
    plHiver() {
      const v = idc => /** @type {any} */ ($('#' + idc));
      const mmjj = p => (+v(p + '-m').value) * 100 + (+v(p + '-j').value);
      const dec = nombre(v('pl-hdec').value);
      api2.globauxProg({ hiverDebut: mmjj('pl-hd'), hiverFin: mmjj('pl-hf'), hiverDecalage: isNaN(dec) ? -1 : dec,
        hiverRaccourciMin: parseInt(v('pl-hrac').value, 10), saisonTransitionJ: parseInt(v('pl-htr').value, 10) }, t('plHiverEnregistre'));
    }
  };

  // --- La feuille Mode vacances --------------------------------------------
  const isoJour = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const jourDepuisIso = v => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '')); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
  function structureVacances(s) {
    const g = generaux[s.id];
    if (!g) return `<section class="carte"><div class="squelette-bloc" aria-busy="true"><span class="sr-only">${t('chargementReglages')}</span><span class="os os-1"></span><span class="os os-3"></span></div></section>`;
    if (g.vacancesDebut === undefined) return `<section class="carte aide">${t('vacFirmware')}</section>`;
    const auj = new Date(), retour = new Date(auj.getFullYear(), auj.getMonth(), auj.getDate() + 7);
    return `<div class="vacances" data-r="vac-form">
        <p class="intro">${t('vacIntro')}</p>
        <div class="deux-dates"><label>${t('vacDepart')}<input type="date" id="vac-debut" value="${isoJour(auj)}" min="${isoJour(auj)}"></label>
          <label>${t('vacRetour')}<input type="date" id="vac-fin" value="${isoJour(retour)}" min="${isoJour(auj)}"></label></div>
        <fieldset class="choix-radio"><legend class="sr-only">${t('vacConsignes')}</legend>
          <label class="option-radio"><input type="radio" name="vac-mode" value="0"${+g.vacancesDecalage < 0 ? '' : ' checked'}><span><strong>${t('vacHabituelles')}</strong><small>${t('vacHabituellesAide')}</small></span></label>
          <label class="option-radio"><input type="radio" name="vac-mode" value="-2"${+g.vacancesDecalage < 0 ? ' checked' : ''}><span><strong>${t('vacPlusBas')}</strong><small>${t('vacPlusBasAide')}</small></span></label>
        </fieldset>
        <div class="groupe-reglages"><label class="ligne-reglage interrupteur" for="vac-alertes"><span class="lib">${t('vacAlertes')}<small>${t('vacAlertesAide')}</small></span>
          <input type="checkbox" id="vac-alertes" role="switch"${g.vacancesAlertes === false ? '' : ' checked'}></label></div>
        <p class="aide alerte-texte" role="alert" data-r="vac-erreur"></p>
        <button type="button" class="btn btn-plein" data-action="vacProgrammer" data-r="vac-bouton"></button>
      </div>
      <div class="vacances-faites" data-r="vac-fait" hidden>
        <span class="pastille-ok" aria-hidden="true">${icone('i-ok')}</span>
        <h3 class="titre-leger" data-r="vac-titre"></h3>
        <p data-r="vac-resume"></p>
        <button type="button" class="btn btn-plein" data-action="remonter">${t('vacRevenir')}</button>
        <button type="button" class="btn btn-fantome lien-danger" data-action="vacAnnuler">${t('vacAnnuler')}</button>
      </div>`;
  }
  const vac = { erreur: '' };
  // Du départ à minuit jusqu'au lendemain du retour, minuit : le jour du retour est couvert.
  function paramsVacances(debutIso, finIso, decalage, alertes) {
    const a = jourDepuisIso(debutIso), b = jourDepuisIso(finIso);
    if (!a || !b) return { erreur: t('vacDatesIllisibles') };
    if (b < a) return { erreur: t('vacRetourAvant') };
    const fin = new Date(b.getFullYear(), b.getMonth(), b.getDate() + 1);
    return { params: { vacancesDebut: Math.floor(a.getTime() / 1000), vacancesFin: Math.floor(fin.getTime() / 1000), vacancesDecalage: decalage, vacancesAlertes: !!alertes } };
  }
  function datesVacances() {
    const a = jourDepuisIso(/** @type {any} */ ($('#vac-debut')).value), b = jourDepuisIso(/** @type {any} */ ($('#vac-fin')).value);
    return { a, b };
  }
  function patcherVacances(s, e, r) {
    const g = generaux[s.id];
    if (!g || g.vacancesDebut === undefined) return;
    const prog = vacancesProgrammees(g);
    const f = r('vac-form'), fait = r('vac-fait');
    if (f) f.hidden = prog;
    if (fait) fait.hidden = !prog;
    if (prog) {
      texte(r('vac-titre'), t(g.vacancesEnCours ? 'vacEnCours' : 'vacProgrammees'));
      texte(r('vac-resume'), t('vacResume', { a: jourLong(g.vacancesDebut), b: jourLong(g.vacancesFin - 1),
        c: t(+g.vacancesDecalage < 0 ? 'vacResumeBas' : 'vacResumeHabituelles', { d: degCourt(-g.vacancesDecalage) }) }));
      return;
    }
    const { a, b } = datesVacances();
    const court = d => d.toLocaleDateString(langue === 'en' ? 'en-GB' : 'fr-FR', { day: '2-digit', month: '2-digit' });
    texte(r('vac-bouton'), a && b ? t('vacProgrammer', { a: court(a), b: court(b) }) : t('vacProgrammerSeul'));
    texte(r('vac-erreur'), vac.erreur);
  }
  async function programmerVacances(annuler) {
    const id = socleOuvert;
    if (!id) return;
    let params;
    if (annuler) params = { vacancesDebut: 0, vacancesFin: 0 };
    else {
      const mode = /** @type {any} */ (doc.querySelector('input[name="vac-mode"]:checked'));
      const alertes = /** @type {any} */ ($('#vac-alertes'));
      const r = paramsVacances(/** @type {any} */ ($('#vac-debut')).value, /** @type {any} */ ($('#vac-fin')).value, +mode.value, alertes.checked);
      if (r.erreur) { vac.erreur = r.erreur; invalider(); return; }
      params = r.params;
    }
    vac.erreur = '';
    const ok = await api2.globauxProg(params, t(annuler ? 'vacAnnulees' : 'vacFaites'));
    if (!ok && !annuler) { vac.erreur = t('vacRefusees'); invalider(); }
  }

  // --- Service : module importé à la demande (service.js), la première fois
  // qu'on ouvre l'onglet. La démonstration, ouverte en file://, le fournit
  // d'avance (window.SERVICE).
  let serviceMod = null, serviceCharge = null;
  const outilsService = {
    langue: () => langue, esc, icone, peindre, commander, message, confirmer, telecharger, lireFichier,
    serveur: { actif: () => serveur.actif(), appel: (methode, chemin, corps) => serveur.appel(methode, chemin, corps) },
    equipe: () => estEquipe(), lectureSeule: id => lectureSeule(socle(id)),
    socleOuvert: () => socleOuvert, etat: id => etats[id], racine: () => $('#detail [data-r="panneau"]'),
    generauxRelus: (id, g) => { generaux[id] = g; invalider(); },
    ouvert: () => vueCourante === 'socle' && panneauActif === 'service'
  };
  function chargerService() {
    if (!serviceCharge) {
      const fourni = /** @type {any} */ (window).SERVICE;
      serviceCharge = (fourni ? Promise.resolve({ default: fourni }) : import('./service.js'))
        .then(m => { serviceMod = m.default(outilsService); invalider(); },
              err => { serviceCharge = null; message(err.message, true); });
    }
    return serviceCharge;
  }
  function structureService(s, e) {
    if (serviceMod) return serviceMod.structure(s, e);
    chargerService();
    return `<section class="carte"><div class="squelette-bloc" aria-busy="true"><span class="sr-only">${t('chargementReglages')}</span>
      <span class="os os-1"></span><span class="os os-3"></span></div></section>`;
  }

  function patcherPanneau(s, e, c) {
    const zones = e.zones;
    const r = n => c.querySelector(`[data-r="${n}"]`);
    switch (panneauActif) {
      case 'zone': patcherZone(e); break;
      case 'menu': patcherMenu(s, e, c); break;
      case 'animal': patcherAnimal(s, e, c); break;
      case 'plages': patcherPlages(s, e, r); break;
      case 'vacances': patcherVacances(s, e, r); break;
      case 'reglages': case 'programme': case 'securite':
        if (panneauActif === 'programme') patcherProgrammation(s, e, r);
        zones.forEach((z, i) => {
          if (!z) return;
          texte(r('zr' + i), z.defaut ? t('defautLib', { d: z.defaut }) : t('etatZoneCourt', { t: deg(z.temp), c: deg(z.consigne) }));
          peindre(r('zo' + i), vivantOutils(z, i));
        });
        break;
      case 'courbes': patcherCourbes(s.id); break;
      case 'alertes': peindre(r('notifs'), vivantNotifications()); patcherAlertes(s, e, r); break;
      case 'service': if (serviceMod) serviceMod.patcher(); break;
      case 'maj': peindre(r('maj'), vivantMaj(e) + (e.sante ? etapeMaj(e.sante) : '')); peindre(r('majauto'), vivantMajAuto(e)); break;
      case 'journal':
        c.querySelectorAll('[data-action="filtreJournal"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filtre === filtreJournal)));
        peindre(r('journal'), vivantJournal(s.id));
        break;
      default:
        peindre(r('sante'), vivantSante(e));
        peindre(r('stats'), vivantStats(stats[s.id]));
    }
  }

  // --- Journal du socle (F4) : la fin de son journal (action « journal »),
  // rangée par jour, en phrases. Les alertes de la régulation et les passages
  // en jour ou en nuit arrivent étiquetés ([TROP_CHAUD z1], [PERIODE z2]) ;
  // les autres lignes sont reconnues à leur début. Une ligne inconnue reste
  // telle quelle, rangée dans « Socle ».
  const journaux = {};              // id -> { entrees, chargement, erreur }
  let filtreJournal = 'tout';
  const LIBELLES_DEFAUT = { 'SONDE': 'defSonde', 'SURCHAUFFE': 'defSurchauffe', 'SONDE FIGEE': 'defFigee', 'CHAUFFE SANS EFFET': 'defInefficace' };
  const decimal = x => deg(parseFloat(x));
  const LIGNE_JOURNAL = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):\d\d \| (.*)$/;
  const LIGNE_SANS_HEURE = /^-+ --:--:-- \| (.*)$/;
  function phraseJournal(m, zones) {
    const nz = n => (zones[n - 1] && zones[n - 1].nom) || t('zoneN', { n });
    const e = (cat, ton, titre, detail) => ({ cat, ton, titre, detail: detail || '' });
    const tag = /^\[([A-Z_]+)(?: z(\d))?\] (.*)$/.exec(m);
    if (tag) {
      const n = +tag[2] || 0, x = tag[3], z = n ? nz(n) : '';
      const v = re => re.exec(x) || [];
      switch (tag[1]) {
        case 'PERIODE': {
          // Plages horaires : « Plage Matin, consigne 30.0 C » ; le nom tient lieu de période.
          const pl = /^Plage (.+), consigne ([\d.]+) C$/.exec(x);
          if (pl) return Object.assign(e('socle', 'neutre', t('jnlPlage', { p: pl[1] }), t('jnlVers', { c: decimal(pl[2]) + '°' })),
            { periode: 'plage:' + pl[1], consignes: [decimal(pl[2]) + '°'] });
          const p = /Passage en (jour|nuit), consigne ([\d.]+) C/.exec(x);
          if (!p) return e('socle', 'neutre', x);
          return Object.assign(e('socle', 'neutre', t(p[1] === 'jour' ? 'jnlJour' : 'jnlNuit'), t('jnlVers', { c: decimal(p[2]) + '°' })),
            { periode: p[1], consignes: [decimal(p[2]) + '°'] });
        }
        case 'DEFAUT': {
          const d = v(/DEFAUT : ([A-Z ]+?)(?: \(|\.|$)/)[1];
          return e('alertes', 'urgent', t('jnlDefaut', { z }), t('jnlDefautDetail', { d: LIBELLES_DEFAUT[d] ? t(LIBELLES_DEFAUT[d]) : (d || '?') }));
        }
        case 'RETABLI': return e('alertes', 'bon', t('jnlRetabli', { z }), t('jnlRetabliDetail'));
        case 'DERIVE': {
          const d = v(/\(([\d.]+) au lieu de ([\d.]+)\)/);
          return e('alertes', 'attention', t('jnlDerive', { z }), d[1] ? t('jnlDeriveDetail', { t: decimal(d[1]), c: decimal(d[2]) }) : '');
        }
        case 'DERIVE_FIN': { const d = v(/a ([\d.]+) C/)[1]; return e('alertes', 'bon', t('jnlNormale', { z }), d ? decimal(d) + '°' : ''); }
        case 'TROP_CHAUD': { const d = v(/\(([\d.]+) C\)/)[1]; return e('alertes', 'urgent', t('jnlTropChaud', { z }), d ? decimal(d) + '°' : ''); }
        case 'SONDE_FIGEE': { const d = v(/figee a ([\d.]+) C/)[1]; return e('alertes', 'attention', t('jnlFigee', { z }), d ? decimal(d) + '°' : ''); }
        case 'CHUTE': return e('alertes', 'attention', t('jnlChute', { z }), t('jnlChuteDetail'));
        case 'SANS_EFFET': return e('alertes', 'attention', t('jnlSansEffet', { z }));
        case 'AUTOTUNE': return e('socle', 'neutre', t('jnlAutoreglage', { z }), x.replace(/^[^:]*: /, ''));
        case 'INFO': {
          const d = v(/chauffage coupe pour (\d+) min/)[1];
          if (d) return e('socle', 'neutre', t('jnlEntretien', { m: d }));
          return /maintenance/i.test(x) ? e('socle', 'neutre', t('jnlEntretienFin')) : e('socle', 'neutre', x);
        }
        default: return e('alertes', 'attention', x);
      }
    }
    /** @type {Array<[RegExp, (r: RegExpExecArray) => any]>} */
    const regles = [
      [/^Coupure de courant de (.+?) a (.+?), retour a (\d\d:\d\d)/, r => e('socle', 'attention', t('jnlCoupure'), t('jnlCoupureDetail', { a: r[1], b: r[2], h: r[3] }))],
      [/^Demarrage — (.*)$/, r => e('socle', 'neutre', t('jnlDemarrage'), r[1])],
      [/^MQTT connecte a /, () => e('socle', 'bon', t('jnlEnLigne'))],
      [/^MQTT deconnecte de /, () => e('socle', 'attention', t('jnlHorsLigne'), t('jnlHorsLigneDetail'))],
      [/^MQTT : echec vers [^:]+:\d+ : (.*)$/, r => e('socle', 'attention', t('jnlEchecServeur'), r[1])],
      [/^WiFi perdu/, () => e('socle', 'attention', t('jnlWifiPerdu'), t('jnlHorsLigneDetail'))],
      [/^WiFi connecte a (.+), adresse/, r => e('socle', 'neutre', t('jnlWifi'), r[1])],
      [/^Heure synchronisee par NTP/, () => e('socle', 'neutre', t('jnlHeure'))],
      [/^(?:Zone (\d) modifiee via le canal de commande|Consigne zone (\d) modifiee via MQTT)$/, r => e('reglages', 'reglage', t('jnlZoneModifiee', { z: nz(+(r[1] || r[2])) }), t('jnlDepuisAppli'))],
      [/^Reglages zone (\d) modifies via l'interface web$/, r => e('reglages', 'reglage', t('jnlZoneModifiee', { z: nz(+r[1]) }), t('jnlDepuisPage'))],
      [/^Reglages globaux modifies via (le canal|l'interface)/, r => e('reglages', 'reglage', t('jnlGeneraux'), t(r[1] === 'le canal' ? 'jnlDepuisAppli' : 'jnlDepuisPage'))],
      [/^Surveillance \(alertes, heartbeat\) modifiee/, () => e('reglages', 'reglage', t('jnlSurveillance'))],
      [/^Jour et nuit cales sur le soleil : jour a (\S+), nuit a (\S+)/, r => e('reglages', 'reglage', t('jnlSoleil'), `${r[1]} – ${r[2]}`)],
      [/^Jour et nuit : retour aux horaires fixes/, () => e('reglages', 'reglage', t('jnlHorairesFixes'))],
      [/^Plages horaires modifiees via/, () => e('reglages', 'reglage', t('jnlPlagesModifiees'), t('jnlDepuisAppli'))],
      [/^Plages horaires coupees via/, () => e('reglages', 'reglage', t('jnlPlagesCoupees'), t('jnlDepuisAppli'))],
      [/^Vacances : consignes ([+-][\d.]+) C(, alertes)?/, r => e('reglages', 'reglage', t('jnlVacances'),
        (+r[1] ? t('jnlVacancesBas', { d: decimal(String(Math.abs(+r[1]))) }) : t('vacHabituelles')) + (r[2] ? ' · ' + t('jnlVacancesAlertes') : ''))],
      [/^Vacances terminees/, () => e('reglages', 'reglage', t('jnlVacancesFin'))],
      [/^Defauts leves via (le canal|l'interface)/, r => e('reglages', 'bon', t('jnlDefautsLeves'), t(r[1] === 'le canal' ? 'jnlDepuisAppli' : 'jnlDepuisPage'))],
      [/^Historique efface/, () => e('reglages', 'reglage', t('jnlHistorique'))],
      [/^Acces support ouvert/, () => e('socle', 'neutre', t('jnlSupportOuvert'))],
      [/^Acces support prolonge/, () => e('socle', 'neutre', t('jnlSupportProlonge'))],
      [/^Acces support (?:ferme|echu)/, () => e('socle', 'neutre', t('jnlSupportFerme'))],
      [/^Support : (.*)$/, r => e('reglages', 'reglage', t('jnlSupport', { a: r[1] }))],
      [/^Rapport quotidien/, () => e('socle', 'neutre', t('jnlRapport'))],
      [/^Mise a jour validee/, () => e('socle', 'bon', t('jnlMajInstallee'))],
      [/^Mise a jour automatique vers ([\w.-]+)/, r => e('socle', 'neutre', t('jnlMajVers', { v: r[1] }))],
      [/^RETOUR ARRIERE/, () => e('socle', 'attention', t('jnlRetourArriere'))],
      [/^Sonde \S+ disparue du bus/, () => e('alertes', 'attention', t('jnlSondeAbsente'))],
      [/^Zone (\d) : sa sonde \S+ ne repond/, r => e('alertes', 'urgent', t('jnlSondeMuette', { z: nz(+r[1]) }))],
      [/^Zone (\d) : sa sonde repond de nouveau/, r => e('alertes', 'bon', t('jnlSondeRevenue', { z: nz(+r[1]) }))],
      [/redemarrages anormaux de suite/, () => e('alertes', 'urgent', t('jnlRedemarrages'))],
      [/^Commande MQTT refusee : (.*)$/, r => e('socle', 'attention', t('jnlCommandeRefusee'), r[1])],
      [/^Interface web : trop de tentatives/, () => e('alertes', 'attention', t('jnlTentatives'))],
      [/^Essai de chauffe/, () => e('socle', 'neutre', t('jnlEssai'), m.replace(/^Essai de chauffe\s*:?\s*/, ''))],
      [/^Identification lancee/, () => e('socle', 'neutre', t('jnlIdentification'))]
    ];
    for (const [re, f] of regles) { const r = re.exec(m); if (r) return f(r); }
    return e('socle', 'neutre', m.length > 140 ? m.slice(0, 139) + '…' : m);
  }

  // Le texte du journal -> entrées, de la plus récente à la plus ancienne. Une
  // ligne écrite avant l'heure réseau prend le jour de la ligne datée qui la
  // suit (la mise à l'heure suit le démarrage de près). Les passages en jour
  // ou en nuit des deux zones à la même minute ne font qu'une entrée.
  function lireJournal(texte, zones) {
    const brutes = String(texte || '').split('\n');
    const entrees = [];
    for (const l of brutes) {
      const d = LIGNE_JOURNAL.exec(l), s = d ? null : LIGNE_SANS_HEURE.exec(l);
      if (!d && !s) continue;
      const msg = d ? d[6] : s[1];
      const p = phraseJournal(msg, zones);
      p.jour = d ? `${d[1]}-${d[2]}-${d[3]}` : null;
      p.heure = d ? `${d[4]}:${d[5]}` : '--:--';
      const avant = entrees[entrees.length - 1];
      if (p.periode && avant && avant.periode === p.periode && avant.jour === p.jour && avant.heure === p.heure) {
        avant.consignes.push(...p.consignes);
        avant.detail = t('jnlVers', { c: avant.consignes.join(langue === 'en' ? ' and ' : ' et ') });
        continue;
      }
      entrees.push(p);
    }
    let suivant = null;
    for (let i = entrees.length - 1; i >= 0; i--) {
      if (entrees[i].jour) suivant = entrees[i].jour; else entrees[i].jour = suivant;
    }
    return entrees.reverse();
  }

  function titreJour(jour) {
    if (!jour) return t('jnlSansHeure');
    const auj = new Date(), cle = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (jour === cle(auj)) return t('jnlAujourdhui');
    if (jour === cle(new Date(auj.getTime() - 86400000))) return t('jnlHier');
    const [a, mo, j] = jour.split('-').map(Number), d = new Date(a, mo - 1, j);
    const recent = auj.getTime() - d.getTime() < 6 * 86400000;
    const s = d.toLocaleDateString(langue === 'en' ? 'en-GB' : 'fr-FR', recent ? { weekday: 'long', day: 'numeric' } : { day: 'numeric', month: 'long' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function chargerJournal(id) {
    journaux[id] = Object.assign({}, journaux[id], { chargement: true, erreur: false });
    invalider();
    commander(id, 'journal').then(r => {
      const zones = etats[id].zones;              // la réponse elle-même a créé l'état du socle
      journaux[id] = { entrees: lireJournal(r.texte, zones), chargement: false, erreur: false };
      invalider();
    }).catch(() => { journaux[id] = Object.assign({}, journaux[id], { chargement: false, erreur: true }); invalider(); });
  }

  function structureJournal() {
    const puce = (f, cle) => `<button type="button" class="puce" data-action="filtreJournal" data-filtre="${f}" aria-pressed="${filtreJournal === f}">${t(cle)}</button>`;
    return `<div class="puces" role="group" aria-label="${t('jnlFiltrer')}">${puce('tout', 'jnlTout')}${puce('alertes', 'jnlAlertes')}${puce('reglages', 'jnlReglages')}${puce('socle', 'jnlSocle')}</div>
      <div class="journal" aria-live="polite" data-r="journal"></div>`;
  }

  function vivantJournal(id) {
    const j = journaux[id];
    if (!j || (j.chargement && !j.entrees)) return `<p class="aide centre">${t('jnlChargement')}</p>`;
    if (j.erreur && !j.entrees) return `<p class="aide centre">${t('jnlIndispo')}</p>
      <div class="boutons centre"><button type="button" class="btn btn-secondaire" data-action="actualiserJournal">${t('jnlActualiser')}</button></div>`;
    const visibles = j.entrees.filter(x => filtreJournal === 'tout' || x.cat === filtreJournal);
    if (!visibles.length) return `<p class="aide centre">${t('jnlVide')}</p>`;
    let h = '', jour;
    for (const x of visibles) {
      if (x.jour !== jour || !h) { jour = x.jour; h += `<h3 class="journal-jour">${esc(titreJour(x.jour))}</h3>`; }
      h += `<div class="journal-ligne"><span class="journal-heure">${esc(x.heure)}</span><span class="journal-point ${x.ton}" aria-hidden="true"></span>
        <span class="journal-texte"><span>${esc(x.titre)}</span>${x.detail ? `<small>${esc(x.detail)}</small>` : ''}</span></div>`;
    }
    return h + `<p class="discret journal-fin">${t('jnlFin')}</p>
      <div class="boutons centre"><button type="button" class="btn btn-secondaire" data-action="actualiserJournal"${j.chargement ? ' disabled' : ''}>${t('jnlActualiser')}</button></div>`;
  }

  // --- Une zone : un cadran dit ce qu'il fait (la mesure le long de l'arc, la
  // cible en repère), une carte règle la cible par pas de 0,5 °C ; l'envoi
  // part une seconde après le dernier appui.
  let zoneOuverte = 0, periodeChoisie = null;      // null : la période en cours
  // L'arc du cadran : trois quarts de tour, du bas à gauche au bas à droite,
  // pour la plage des consignes (10 à 45 °C).
  const ARC = { min: 10, max: 45, piste: 'M60.8 219.2A112 112 0 1 1 219.2 219.2' };
  function pointArc(v) {
    const p = Math.max(0, Math.min(1, ((+v || ARC.min) - ARC.min) / (ARC.max - ARC.min)));
    const a = (135 + 270 * p) * Math.PI / 180;
    return { p, x: (140 + 112 * Math.cos(a)).toFixed(1), y: (140 + 112 * Math.sin(a)).toFixed(1) };
  }
  // Du SVG plutôt qu'un style en ligne, que la CSP refuse ; les couleurs
  // viennent de la feuille de style (celle de la zone, par data-z).
  function cadran(z, e, cible) {
    const panne = !!z.defaut;
    const m = pointArc(panne ? 0 : z.temp), c = pointArc(cible);
    return `<svg class="cadran-arc" viewBox="0 0 280 250" aria-hidden="true"><path class="piste" d="${ARC.piste}"/>
        <path class="mesure" d="M60.8 219.2A112 112 0 ${+(m.p > 2 / 3)} 1 ${m.x} ${m.y}"/><circle class="repere" cx="${c.x}" cy="${c.y}" r="7"/></svg>
      <div class="cadran-centre"><span class="cadran-sur">${t(e.enLigne ? 'ilFait' : 'horsLigne')}</span>
        <span class="cadran-temp">${grandDeg(z)}</span>
        <span class="cadran-etat${panne ? ' ko' : ''}">${panne ? t('defautLib', { d: esc(z.defaut) }) : e.enLigne ? etatZone(z)
          : e.derniereMaj ? t('releveA', { h: heureOuJour(e.derniereMaj) }) : ''}</span></div>`;
  }
  function structureZone() {
    const i = zoneOuverte;
    return `<div class="clim" data-z="${i}">
      <div class="cadran" data-r="zvue"></div>
      <div class="carte reglage-cible">
        <button type="button" class="rond grand-rond" data-action="cible" data-pas="-0.5" aria-label="${t('baisser')}">${icone('i-moins')}</button>
        <div><p class="aide sur-cible" data-r="zlib"></p><div class="cible-geante" aria-live="polite" data-r="zcible"></div></div>
        <button type="button" class="rond grand-rond" data-action="cible" data-pas="0.5" aria-label="${t('monter')}">${icone('i-plus')}</button>
      </div>
      <div class="segment" role="group" aria-label="${t('periode')}" data-r="zseg"></div>
      <p class="ensuite" data-r="zensuite"></p>
      <form data-form="zone" data-z="${i}" hidden><input type="hidden" id="j${i}"><input type="hidden" id="n${i}"></form>
      <nav class="commandes trois" data-r="zcmd"></nav>
    </div>`;
  }
  // Période affichée : celle qu'on a choisie, sinon celle en cours.
  function periodeAffichee(z, e) {
    if (periodeChoisie) return periodeChoisie;
    const p = periodeZone(z, e);
    return p && !p.jour ? 'nuit' : 'jour';
  }
  function patcherZone(e) {
    const c = $('#detail .clim');
    const i = zoneOuverte, z = e.zones[i];
    if (!c || !z) return;
    const r = n => c.querySelector(`[data-r="${n}"]`);
    const per = periodeAffichee(z, e), p = periodeZone(z, e);
    const champ = /** @type {any} */ ($('#' + (per === 'jour' ? 'j' : 'n') + i));
    const valeur = champ && champ.value !== '' ? nombre(champ.value) : z[per];
    // Plages horaires actives : ce sont elles qui fixent la consigne ; la zone
    // montre celle du moment et renvoie vers les plages.
    const parPlages = plagesActives(socleOuvert);
    const cible = parPlages ? z.consigne : valeur;
    peindre(r('zvue'), cadran(z, e, cible));
    c.querySelectorAll('[data-action="cible"]').forEach(b => b.setAttribute('aria-disabled', String(parPlages || lectureSeule(socle(socleOuvert)))));
    const seg = r('zseg');
    if (seg) seg.classList.toggle('un', parPlages);
    peindre(r('zcible'), `${deg(cible)}<span>°</span>`);
    if (parPlages) {
      texte(r('zlib'), z.plage ? t('ciblePlage', { p: z.plage }) : t('ciblePlages'));
      peindre(seg, `<button type="button" data-action="panneau" data-nom="plages" aria-pressed="false">${t('modifierPlages')}</button>`);
    } else {
      texte(r('zlib'), t(per === 'jour' ? 'cibleJour' : 'cibleNuit'));
      peindre(seg, ['jour', 'nuit'].map(k => `<button type="button" data-action="periode" data-p="${k}" aria-pressed="${per === k}">${icone(k === 'jour' ? 'i-soleil' : 'i-lune')}${t(k === 'jour' ? 'jourDeg' : 'nuitDeg', { v: deg(z[k]) })}</button>`).join(''));
    }
    const vSuivante = deg(z.suivante !== undefined ? z.suivante : (p && p.jour ? z.nuit : z.jour));
    texte(r('zensuite'), !p ? '' : p.plage ? t('ensuitePlage', { p: p.plage, h: enHHMM(p.fin), r: z.rampe || 0, v: vSuivante })
      : t(p.jour ? 'ensuiteNuit' : 'ensuiteJour', { h: enHHMM(p.fin), r: z.rampe || 0, v: vSuivante }));
    peindre(r('zcmd'), rond(`data-action="cmd" data-cmd="${z.autotune ? 'stop-autotune' : 'autotune'}" data-params='{"z":${i}}'`, 'i-cible', t(z.autotune ? 'arreterAutotune' : 'autotuneBtn'))
      + rond('data-action="panneau" data-nom="courbes"', 'i-courbes', t('courbe'))
      + rond('data-action="panneau" data-nom="reglages"', 'i-reglages', t('avances')));
  }
  const rond = (a, ic, lib) => `<button type="button" class="rond-lib" ${a}><span class="rond">${icone(ic)}</span>${lib}</button>`;
  // Le bouton de l'apprentissage de la plaque (commande « autotune ») change avec
  // l'état de la zone : il vit dans sa propre région, à côté d'Enregistrer, pour
  // ne pas reconstruire le formulaire. Une plaque pas encore apprise (3.6) le dit.
  const vivantOutils = (z, i) => (z.autotune
    ? `<button type="button" class="btn btn-danger" data-action="cmd" data-cmd="stop-autotune" data-params='{"z":${i}}'>${t('arreterAutotune')}</button>`
    : `<button type="button" class="btn btn-secondaire" data-action="cmd" data-cmd="autotune" data-params='{"z":${i}}'>${icone('i-cible')}${t('autotuneBtn')}</button>`)
    + (z.plaque === false && !z.autotune ? ` <span class="aide">${t('plaqueAApprendre')}</span>` : '');

  // --- Réglages d'une zone, répartis en trois feuilles : températures,
  // programmation, sécurité. Le même formulaire « zone-complet » n'envoie que
  // les champs présents.
  const CHAMPS_ZONE = {
    // (Plus de bande proportionnelle depuis la 3.6 : la régulation apprend la plaque.)
    temperatures: [['j', 'consigneJour', 'jour'], ['n', 'consigneNuit', 'nuit'], ['o', 'calibration', 'offset']],
    programme: [['H', 'debutJour', 'debutJour', 1], ['K', 'debutNuit', 'debutNuit', 1], ['R', 'rampe', 'rampe', 2]],
    securite: [['m', 'coupureMax', 'max']]
  };
  function structureZones(zones, quoi) {
    let h = '';
    zones.forEach((z, i) => {
      if (!z) return;
      h += `<form class="carte" data-form="zone-complet" data-z="${i}">
        <div class="carte-tete"><h2 class="titre-zone" data-zone="${i}">${nomZone(z, i)}</h2><span class="discret" data-r="zr${i}"></span></div>
        ${quoi === 'temperatures' ? `<label for="N${i}">${t('nomZone')}</label><input id="N${i}" value="${attr(z.nom)}" maxlength="24">` : ''}
        <div class="rangee mt">${CHAMPS_ZONE[quoi].map(([id, cle, k, mode]) => `<div><label for="${id}${i}">${t(cle)}</label>
          <input id="${id}${i}" inputmode="${mode ? 'numeric' : 'decimal'}" value="${attr(mode === 1 ? enHHMM(z[k]) : z[k])}" placeholder="${t('inchange')}"></div>`).join('')}</div>
        ${quoi === 'securite' ? `<p class="aide">${t('aideCoupure')}</p>` : ''}
        <div class="boutons"><button class="btn" type="submit">${t('enregistrer')}</button>${quoi === 'temperatures' ? `<span data-r="zo${i}"></span>` : ''}</div>
      </form>`;
    });
    return h ? `<div class="deux">${h}</div>` : `<section class="carte aide">${t('attenteReglages')}</section>`;
  }

  // --- Courbes : demandées au socle à l'ouverture, jamais en continu.
  function structureCourbes(zones) {
    return `<section class="carte">
      <div class="durees">${DUREES.map(d =>
        `<button type="button" class="btn btn-secondaire" data-action="courbes" data-heures="${d}">${d < 48 ? t('dureeH', { h: d }) : t('dureeJ', { j: d / 24 })}</button>`).join('')}
        <button type="button" class="btn btn-fantome" data-action="zoomReinit" hidden>${t('vueEntiere')}</button></div>
      <canvas id="courbe" height="260" role="img" aria-label="${t('ariaCourbes')}"></canvas>
      <div class="legende">${[0, 1].map(i =>
        `<span><i data-zone="${i}"></i>${esc((zones[i] && zones[i].nom) || t('zoneN', { n: i + 1 }))}</span>`).join('')}</div>
      <div class="aide" id="legendeCourbe"></div>
      ${serveur.actif() ? `<p class="aide">${t('legendeChauffe')}</p>` : ''}
      <div data-r="cequi"></div>
      <div data-r="minmax"></div>
      <div class="boutons"><button type="button" class="btn btn-secondaire btn-petit" data-action="exporterCsv">${t('exporterCsv')}</button>
        ${serveur.actif() ? `<button type="button" class="btn btn-secondaire btn-petit" data-action="exporterMinute">${t('exporterMinute')}</button>
        <button type="button" class="btn btn-secondaire btn-petit" data-action="envoyerPeriode">${t('envoyerPeriode')}</button>` : ''}
        <button type="button" class="btn btn-secondaire btn-petit" data-action="reglagesApp" data-page="exports" data-socle="${attr(socleOuvert)}">${t('exLienCourbes')}</button></div>
      <p class="aide">${hist.disponible() ? t('aideHistorique') : t('aideHistoriqueCourt')} ${t('zoomAide')}</p>
    </section>`;
  }

  function patcherCourbes(id) {
    const c = courbes[id] || {};
    const heures = c.heures || 24;
    doc.querySelectorAll('#detail .durees [data-heures]').forEach((/** @type {any} */ b) => {
      const actif = +b.dataset.heures === heures;
      b.classList.toggle('btn-secondaire', !actif);
      b.setAttribute('aria-pressed', actif ? 'true' : 'false');
    });
    const reinit = $('#detail [data-action="zoomReinit"]');
    if (reinit) reinit.hidden = !zooms[id];
    texte($('#legendeCourbe'),
      c.chargement ? t('chargement')
      : c.erreur ? c.erreur
      : (c.points && c.points.length) ? t('nbPoints', { n: c.points.length }) : t('aucunPoint'));
    peindre($('#detail [data-r="minmax"]'), (heures >= 168 && c.points && c.points.length) ? tableauMinMax(c.points) : '');
    peindre($('#detail [data-r="cequi"]'), blocCequi(id));
    brancherGestes($('#courbe'), id);
    tracerCourbes(id);
  }

  // Min et max par jour civil, pour les périodes longues : c'est ce qu'on
  // regarde pour juger une semaine, pas le détail minute par minute.
  function tableauMinMax(points) {
    const jours = new Map();
    points.forEach(q => {
      const d = new Date(q[0] * 1000);
      const cle = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      let j = jours.get(cle);
      if (!j) { j = { mini: [Infinity, Infinity], maxi: [-Infinity, -Infinity] }; jours.set(cle, j); }
      [0, 1].forEach(z => {
        const v = q[1 + z * 2];
        if (v === null || v === undefined) return;
        j.mini[z] = Math.min(j.mini[z], v / 100); j.maxi[z] = Math.max(j.maxi[z], v / 100);
      });
    });
    const f = v => isFinite(v) ? v.toFixed(1) : '—';
    const lignes = Array.from(jours.entries()).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 31);
    return `<h3 class="mt">${t('minMaxJour')}</h3><table class="minmax"><thead><tr><th>${t('date')}</th>
      <th class="z1">1 ${t('minC')}</th><th class="z1">1 ${t('maxC')}</th><th class="z2">2 ${t('minC')}</th><th class="z2">2 ${t('maxC')}</th></tr></thead><tbody>${
      lignes.map(([cle, j]) => `<tr><td>${cle.slice(8)}/${cle.slice(5, 7)}</td><td>${f(j.mini[0])}</td><td>${f(j.maxi[0])}</td><td>${f(j.mini[1])}</td><td>${f(j.maxi[1])}</td></tr>`).join('')}</tbody></table>`;
  }

  // --- Réglages généraux, répartis entre Sécurité (alimentation, zone
  // prioritaire), Programmation (soleil) et Appareil (le reste).
  const champG = (id, etiquette, valeur, mode = 'decimal') =>
    `<div><label for="${id}">${etiquette}</label><input id="${id}" inputmode="${mode}" value="${attr(valeur)}"></div>`;
  const bascule = (id, cle, actif) => `<label class="interrupteur mt" for="${id}">${t(cle)}
    <input type="checkbox" id="${id}" role="switch"${actif ? ' checked' : ''}></label>`;
  const optionG = (v, lib, actuel) => `<option value="${v}"${actuel === v ? ' selected' : ''}>${lib}</option>`;
  const formulaireGeneraux = (g, interieur) => g ? `<form class="pile" data-form="generaux">${interieur}</form>`
    : `<section class="carte"><div class="squelette-bloc" aria-busy="true"><span class="sr-only">${t('chargementReglages')}</span>
      <span class="os os-1"></span><span class="os os-3"></span><span class="os os-3"></span></div></section>`;
  const soumettre = () => `<div class="boutons"><button class="btn" type="submit">${t('enregistrer')}</button></div>`;

  // L'alimentation se lit ici ; elle se règle à l'atelier, ou dans Service
  // (U20) : un courant trop haut laisserait deux tapis tirer plus que le bloc.
  function carteAlim(g) {
    if (!g) return formulaireGeneraux(g, '');
    const deux = 2 * (+g.watts || 0) / (+g.volts || 12);
    const ensemble = deux <= (+g.amperes || 0) + 1e-6;
    // Le bloc d'alimentation (réglé à l'atelier) ne regarde que l'équipe.
    return `${estEquipe() ? `<section class="carte carte-alim"><h2>${t('alimentation')}</h2>
      <div class="ligne-alim"><span class="lib"><strong>${t('blocAlim', { v: decimal(g.volts), a: decimal(g.amperes) })}</strong>
        <small>${t(ensemble ? 'alimEnsemble' : 'alimTourDeRole', { i: decimal(Math.round(deux * 10) / 10), w: decimal(g.watts) })}</small></span>
        <span class="verrou-atelier">${icone('i-cadenas')}${t('atelier')}</span></div>
      <p class="aide">${t('aideAlimAtelier')}</p></section>` : ''}
      ${g.zonePrioritaire === undefined ? '' : formulaireGeneraux(g, `<section class="carte"><h2>${t('zonePrioritaire')}</h2>
        <div class="rangee"><div><label for="gZP">${t('zonePrioritaire')}</label><select id="gZP">${optionG(0, t('aucune'), g.zonePrioritaire)}${optionG(1, t('zoneN', { n: 1 }), g.zonePrioritaire)}${optionG(2, t('zoneN', { n: 2 }), g.zonePrioritaire)}</select></div></div>
        <p class="aide">${t('aideZonePrio')}</p>${soumettre()}</section>`)}`;
  }

  function carteSoleil(g) {
    if (g && g.soleilActif === undefined) return '';       // firmware d'avant la 3.5
    return formulaireGeneraux(g, g && `<section class="carte"><h2>${t('soleil')}</h2><p class="aide">${t('aideSoleil')}</p>
      ${bascule('gSO', 'soleilActif', g.soleilActif)}
      <div class="rangee">${champG('gLat', t('latitude'), g.latitude)}${champG('gLon', t('longitude'), g.longitude)}${champG('gSDec', t('decalageSoleil'), g.soleilDecalageMin, 'numeric')}</div>
      ${soumettre()}</section>`);
  }

  function structureGeneral(s) {
    const g = generaux[s.id];
    // La santé du socle (signal, mémoire, redémarrages) ne regarde que l'équipe.
    return (estEquipe() ? `<section class="carte" data-r="sante"></section>` : '') + formulaireGeneraux(g, g && `${g.prixKwh === undefined ? '' : `<section class="carte">
        <h2>${t('ecranCout')}</h2>
        <div class="rangee">
          <div><label for="gEN">${t('ecranNuit')}</label><select id="gEN">${optionG(0, t('ecranAttenue'), g.ecranNuit)}${optionG(1, t('ecranNormal'), g.ecranNuit)}${optionG(2, t('ecranEteint'), g.ecranNuit)}</select></div></div>
        ${bascule('gLE', 'ledEteinte', g.ledEteinte)}${bascule('gRA', 'rapportActif', g.rapportActif)}
        <div class="rangee">${champG('gRH', t('heureRapport'), enHHMM(g.rapportMinutes), 'numeric')}</div>${soumettre()}</section>`}
      <section class="carte">
        <h2>${t('cyclage')}</h2>
        <p class="aide">${t('aideCyclage')}</p>
        ${bascule('gSA', 'cycleActif', g.saisonActive)}
        <div class="rangee">${champG('gSD', t('abaissement'), g.saisonDelta)}${champG('gS1', t('descente'), g.saisonDescenteJ, 'numeric')}
          ${champG('gS2', t('plateau'), g.saisonPlateauJ, 'numeric')}${champG('gS3', t('remontee'), g.saisonRemonteeJ, 'numeric')}</div>
        <p class="aide">${g.saisonActive ? t('decalageApplique', { v: Number(g.decalageActuel).toFixed(2) }) : t('aucunDecalage')}</p>${soumettre()}
      </section>`) + `<section class="carte" data-r="stats"></section>
      <section class="carte">
        <h2>${t('sauvegarde')}</h2>
        <p class="aide">${t('aideSauvegarde')}</p>
        <div class="boutons">
          <button type="button" class="btn btn-secondaire" data-action="reglagesApp" data-page="transfert" data-de="${attr(socleOuvert)}">${t('trCopierLien')}</button>
        </div>
      </section>
      <section class="carte">
        <h2>${t('entretienAppareil')}</h2>
        <p class="aide">${t('aideEntretienAppareil')}</p>
        <div class="boutons">
          <button type="button" class="btn btn-secondaire" data-action="redemarrer">${icone('i-power')}${t('redemarrerSocle')}</button>
          <button type="button" class="btn btn-danger" data-action="effacerHistorique">${icone('i-corbeille')}${t('effacerHistorique')}</button>
        </div>
        <button type="button" class="btn btn-danger btn-plein mt" data-action="retirerSocle">${t('retirerSocle')}</button>
      </section>`;
  }

  const qualiteSignal = dbm => dbm >= -60 ? 'sigExcellent' : dbm >= -70 ? 'sigBon' : dbm >= -80 ? 'sigFaible' : 'sigTresFaible';
  const dureeLisible = s => {
    s = Math.max(0, Math.floor(s || 0));
    const j = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    return j ? `${j} j ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
  };

  function vivantSante(e) {
    const s = e.sante;
    const h = `<h2>${t('sante')}</h2>`;
    if (!s) return h + `<p class="aide">${t('santeInconnue')}</p>`;
    const rssi = typeof s.rssi === 'number' ? s.rssi : null;
    const barres = rssi === null ? 0 : rssi >= -60 ? 4 : rssi >= -70 ? 3 : rssi >= -80 ? 2 : 1;
    return h + `<div class="stat">
      <div><b><span class="signal" aria-hidden="true">${[1, 2, 3, 4].map(n => `<i class="${n <= barres ? 'on' : ''}"></i>`).join('')}</span>${rssi === null ? t('inconnu') : t(qualiteSignal(rssi))}</b><span>${t('signalWifi')}${rssi === null ? '' : ` · ${rssi} dBm`}</span></div>
      <div><b>${s.heap !== undefined ? Math.round(s.heap / 1024) + ' Ko' : '—'}</b><span>${t('memoireLibre')}${s.blocMax ? ' · ' + t('plusGrandBloc', { b: Math.round(s.blocMax / 1024) }) : ''}</span></div>
      <div><b>${dureeLisible(s.uptime !== undefined ? s.uptime : e.uptime)}</b><span>${t('enService')}</span></div>
      <div><b>${esc(s.reset || '—')}</b><span>${t('dernierRedemarrage')}</span></div>
      ${s.version ? `<div><b>${esc(s.version)}</b><span>Firmware · ${t('protocole')} ${s.proto !== undefined ? esc(s.proto) : '?'}</span></div>` : ''}
      ${s.hote ? `<div><b class="mono">${esc(s.hote)}</b><span>${t('interfaceLocale')}${s.ip ? ` · ${esc(s.ip)}` : ''}</span></div>` : ''}
    </div>${etapeMaj(s)}`;
  }
  // Où en est la dernière mise à jour : en attente de validation, validée,
  // revenue en arrière ou en échec.
  const etapeMaj = s => `${s.otaEnAttente ? `<p class="aide mt"><span class="badge warn">${t('majValidation')}</span></p>` : ''}${s.maj && s.maj.etape && s.maj.etape !== 'aucune' ? `<p class="aide mt"><span class="badge ${s.maj.etape === 'validee' ? 'ok' : (s.maj.etape === 'echec' || s.maj.etape === 'retour arriere') ? 'ko' : 'warn'}">${t('majEtape_' + s.maj.etape.replace(/ /g, '_'))}</span> ${esc(s.maj.version || '')} — ${esc(s.maj.detail || '')}</p>` : ''}`;

  // Mise à jour du firmware depuis l'application : la version publiée est celle
  // de la dernière release (version.json, écrit au déploiement) ; le socle la
  // télécharge lui-même, signature vérifiée, et revient en arrière tout seul si
  // elle plante avant validation.
  function vivantMaj(e) {
    const h = `<h2>${icone('i-maj')}${t('majTitre')}</h2>`;
    const dispo = versionApp && versionApp.firmware && versionApp.firmware.version;
    const actuelle = e.version || '';               // copiée de la santé (noterSante)
    const enCours = e.majEnCours && e.majEnCours.etat === 'telechargement';
    if (enCours) {
      return h + `<p class="aide">${t('majTelechargement', { p: e.majEnCours.pct !== undefined ? e.majEnCours.pct : 0 })}</p>
        <progress class="progression" max="100" value="${+e.majEnCours.pct || 0}"></progress>`;
    }
    if (e.majEnCours && e.majEnCours.etat === 'redemarrage') return h + `<p class="aide">${t('majRedemarre')}</p>`;
    if (!dispo) return h + `<p class="aide">${t('majInconnue', { v: esc(actuelle || '?') })}</p>`;
    const plusRecente = compareVersions(dispo, actuelle) > 0;
    if (!plusRecente) return h + `<p class="aide">${t('majAJour', { v: esc(actuelle) })}</p>`;     // connue : une version publiée la dépasse sinon
    const fw = versionApp.firmware;
    return h + `<p class="aide">${t('majDisponible', { v: esc(dispo), a: esc(actuelle || '?') })}</p>
      ${fw.notes ? `<p class="aide">${fw.securite ? `<span class="badge warn">${t('majAutoSecurite')}</span> ` : ''}${esc(fw.notes)}</p>` : ''}
      <button type="button" class="btn mt" data-action="mettreAJour" data-version="${attr(dispo)}" ${e.enLigne ? '' : 'disabled'}>${icone('i-maj')}${t('majInstaller', { v: esc(dispo) })}</button>`;
  }

  // Mises à jour automatiques (F15) : activées par défaut, la nuit, images
  // signées exigées. L'état court vient de « sante » ; le détail (plage,
  // notes, report) de l'action « majauto », lue à l'ouverture de la rubrique.
  // Le formulaire est dans la structure (reconstruite quand le détail change),
  // l'état en direct à côté : une saisie en cours n'est jamais écrasée.
  const dateCourte = s => new Date(s * 1000).toLocaleString(langue === 'en' ? 'en-GB' : 'fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  function structureMajAuto(s, e) {
    const d = majAutos[s.id];
    if (!d && !(e.sante && e.sante.majAuto)) return '';     // firmware d'avant la 3.5
    const h = `<form class="carte" data-form="majauto"><h2>${t('majAutoTitre')}</h2><div data-r="majauto"></div>`;
    if (!d) return h + `<div class="squelette-bloc" aria-busy="true"><span class="os os-3"></span></div></form>`;
    return h + `${bascule('mjA', 'majAutoActive', d.actif)}
      <div class="rangee">${champG('mjD', t('majPlageDe'), enHHMM(d.plageDebut), 'numeric')}${champG('mjF', t('majPlageA'), enHHMM(d.plageFin), 'numeric')}</div>
      <p class="aide">${t('majAutoAide')}</p>
      <div class="boutons"><button class="btn" type="submit">${t('enregistrer')}</button>
        <button type="button" class="btn btn-secondaire" data-action="majAutoOp" data-op="reporter" data-jours="${d.reporteeJusqua ? 0 : 7}" ${e.enLigne ? '' : 'disabled'}>${t(d.reporteeJusqua ? 'majAutoAnnulerReport' : 'majAutoReporter')}</button>
        <button type="button" class="btn btn-secondaire" data-action="majAutoOp" data-op="verifier" ${e.enLigne ? '' : 'disabled'}>${t('majAutoVerifier')}</button></div></form>`;
  }
  function vivantMajAuto(e) {
    const court = e.sante && e.sante.majAuto;
    const d = majAutos[socleOuvert];
    const a = d || court;
    if (!a) return '';
    const de = enHHMM(d ? d.plageDebut : 180), jusqua = enHHMM(d ? d.plageFin : 300);
    let etat = a.disponible ? t('majAutoDispo', { v: esc(a.disponible) }) + (a.securite ? ' ' + t('majAutoSecurite') : '') + ' '
      : (d && d.publiee ? t('majAutoPubliee', { v: esc(d.publiee) }) + ' ' : '');
    etat += t('majAutoAttente_' + String(a.attente).replace(/-/g, '_'), { de, a: jusqua });     // le socle le dit toujours
    if (d && d.reporteeJusqua) etat += ' ' + t('majAutoReporteeJusqua', { d: dateCourte(d.reporteeJusqua) });
    return `<p class="aide">${etat}</p>${d && d.notes ? `<p class="aide">${esc(d.notes)}</p>` : ''}
      ${d && d.verifiee ? `<p class="discret">${t('majAutoVerifiee', { d: dateCourte(d.verifiee) })}${d.erreur ? ' ' + t('majAutoErreurVerif', { m: esc(d.erreur) }) : ''}</p>` : ''}`;
  }
  function compareVersions(a, b) {
    const pa = String(a || '').split('.').map(n => parseInt(n, 10) || 0), pb = String(b || '').split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
    return 0;
  }

  function vivantStats(st) {
    let h = `<h2>${t('sur24h')}</h2>`;
    if (!st) return h + `<div class="squelette-bloc" aria-busy="true"><span class="sr-only">${t('chargementStats')}</span><span class="os os-3"></span><span class="os os-3"></span></div>`;
    // Les tuiles ne montrent que les 24 dernières heures. La chauffe et
    // l'énergie sont des cumuls depuis la mise en service, les défauts un
    // compte depuis le dernier démarrage : mêlés aux tuiles, « 41 h de chauffe »
    // passait pour la journée.
    (st.zones || []).forEach((z, i) => {
      const d = z.defauts || {};
      h += `<h3 class="titre-zone mt" data-zone="${i}">${esc(z.nom)}</h3>
        ${z.points ? `<div class="stat stat-4">
          <div><b>${deg(z.min)}</b><span>${t('minC')}</span></div>
          <div><b>${deg(z.max)}</b><span>${t('maxC')}</span></div>
          <div><b>${deg(z.moyenne)}</b><span>${t('moyenneC')}</span></div>
          <div><b>${z.horsPlagePct} %</b><span>${t('horsPlage')}</span></div>
        </div>` : `<p class="aide">${t('pasAssezHist')}</p>`}
        <p class="aide mt">${t('cumulService', { h: deg(z.heuresChauffe), k: Number(z.kWh).toFixed(2) })}</p>
        <p class="aide">${t('defautsCompte', { s: d.sonde || 0, c: d.surchauffe || 0, f: d.figee || 0 })}</p>`;
    });
    return h + `<p class="discret mt">${t('firmware', { v: esc(st.version) })}</p>`;
  }

  function vivantNotifications() {
    const n = etatNotifications();
    const cle = { granted: 'notifGranted', denied: 'notifDenied', https: 'notifIndispo', ios: 'notifIos', indisponible: 'notifsIndispoPage' }[n] || 'notifDefault';
    let h = `<h2>${t('notifications')}</h2><p class="aide">${t(cle)}</p>
      ${n === 'default' ? `<button type="button" class="btn btn-secondaire mt" data-action="notifications">${icone('i-cloche')}${t('activerNotifs')}</button>` : ''}`;
    if (serveur.actif() && config.serveur.push) {
      h += config.serveur.pushActif
        ? `<p class="aide mt"><span class="badge ok">${t('pushActif')}</span> ${t('pushActifTexte')}</p>`
        : `<p class="aide mt">${t('pushTexte')}</p><button type="button" class="btn btn-secondaire mt" data-action="activerPush">${icone('i-cloche')}${t('activerPush')}</button>`;
    }
    return h;
  }

  // ----------------------------------------------------------------- courbes
  // Les points arrivent en centièmes de degré, dans un tableau compact
  // [epoch, t1, consigne1, t2, consigne2] : une clé par valeur aurait triplé la
  // taille du message MQTT, dont le tampon n'est pas extensible.
  const couleurs = () => {
    const cs = getComputedStyle(doc.documentElement);
    const v = (n, d) => (cs.getPropertyValue(n) || '').trim() || d;
    return { zones: [v('--zone-1', '#d95f0a'), v('--zone-2', '#0b7fb9')],
             ligne: v('--ligne', '#e4e8ed'), texte: v('--texte-3', '#8a94a0'), alerte: v('--danger', '#c62828') };
  };
  let traceCle = '';

  // La fenêtre affichée : le zoom, sinon la durée choisie jusqu'à maintenant.
  function fenetreCourbes(id) {
    const z = zooms[id], c = courbes[id];
    if (z) return { debut: z.debut, fin: z.fin };
    if (!c) return null;
    const fin = Math.floor(Date.now() / 1000);
    return { debut: fin - c.heures * 3600, fin };
  }

  function pointsVisibles(id) {
    const c = courbes[id];
    const points = (c && c.points) || [];
    const z = zooms[id];
    return z ? points.filter(q => q[0] >= z.debut && q[0] <= z.fin) : points;
  }

  function tracerCourbes(id, force) {
    const c = courbes[id];
    const el = /** @type {HTMLCanvasElement} */ ($('#courbe'));      // la feuille Courbes, seule à tracer, l'a toujours
    const points = pointsVisibles(id);
    const largeur = el.clientWidth || 720;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const z = zooms[id];
    const cle = `${id}|${c && c.heures}|${points.length}|${points.length ? points[points.length - 1][0] : 0}|${largeur}|${dpr}|${z ? z.debut + '-' + z.fin : ''}`;
    if (!force && cle === traceCle) return;
    traceCle = cle;

    const hauteur = largeur >= 700 ? 320 : 260;
    el.width = Math.round(largeur * dpr);
    el.height = Math.round(hauteur * dpr);
    const x = el.getContext('2d');
    if (!x) return;
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.clearRect(0, 0, largeur, hauteur);
    if (!points.length) return;

    // L'échelle : températures et consignes seulement (colonnes 1 à 4) ; le
    // serveur en donne d'autres (demande, chauffe, signal, mémoire…).
    let lo = Infinity, hi = -Infinity;
    points.forEach(q => { for (let k = 1; k <= 4 && k < q.length; k++) { const v = q[k]; if (v !== null && v !== undefined) { lo = Math.min(lo, v); hi = Math.max(hi, v); } } });
    if (!isFinite(lo) || !isFinite(hi)) return;
    lo /= 100; hi /= 100;
    // Graduations rondes (1, 2, 5 × 10ⁿ) avec un peu d'air au-dessus et en dessous.
    const brut = Math.max(0.1, (hi - lo) / 4.5);
    const mag = Math.pow(10, Math.floor(Math.log10(brut)));
    const pas = [1, 2, 5, 10].map(m => m * mag).find(p => p >= brut);     // brut < 10 × mag : toujours trouvé
    lo = Math.floor((lo - pas * 0.3) / pas) * pas;
    hi = Math.ceil((hi + pas * 0.3) / pas) * pas;
    const decimales = pas < 1 ? 1 : 0;

    const col = couleurs();
    // Les points du serveur disent aussi quand chaque tapis était alimenté : deux bandes sous la courbe.
    const defini = v => v !== null && v !== undefined;
    const avecChauffe = points.some(q => q.length > 8 && (defini(q[7]) || defini(q[8])));
    const G = { g: 36, d: 10, h: 12, b: avecChauffe ? 42 : 24 };
    const t0 = z ? z.debut : points[0][0], t1 = z ? z.fin : points[points.length - 1][0];
    const X = t_ => G.g + (t_ - t0) / Math.max(1, t1 - t0) * (largeur - G.g - G.d);
    const Y = v => hauteur - G.b - (v - lo) / Math.max(0.1, hi - lo) * (hauteur - G.h - G.b);

    // Grille et axes
    x.font = '11px system-ui, -apple-system, sans-serif';
    x.textBaseline = 'middle';
    x.lineWidth = 1;
    for (let v = lo; v <= hi + pas / 1000; v += pas) {
      const y = Y(v);
      x.strokeStyle = col.ligne; x.beginPath(); x.moveTo(G.g, y); x.lineTo(largeur - G.d, y); x.stroke();
      x.fillStyle = col.texte; x.textAlign = 'right'; x.fillText(v.toFixed(decimales), G.g - 6, y);
    }
    const long = (t1 - t0) > 48 * 3600;
    x.textAlign = 'center';
    for (let k = 0; k <= 4; k++) {
      const t_ = t0 + (t1 - t0) * k / 4, d = new Date(t_ * 1000);
      const lib = long
        ? String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0')
        : String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      x.fillStyle = col.texte;
      x.fillText(lib, Math.min(largeur - 22, Math.max(G.g + 16, X(t_))), hauteur - 10);
    }

    // Une courbe par zone : trait plein pour la mesure, pointillés pour la consigne.
    for (let zz = 0; zz < 2; zz++) {
      [[1 + zz * 2, false], [2 + zz * 2, true]].forEach((/** @type {[number, boolean]} */ [colonne, pointille]) => {
        x.strokeStyle = col.zones[zz];
        x.lineWidth = pointille ? 1.2 : 2.2;
        x.lineJoin = 'round'; x.lineCap = 'round';
        x.setLineDash(pointille ? [4, 5] : []);
        x.beginPath();
        let n = 0, dernier = null;
        points.forEach(q => {
          const v = q[colonne];
          if (v === null || v === undefined) { n = 0; return; }
          const px = X(q[0]), py = Y(v / 100);
          n++ ? x.lineTo(px, py) : x.moveTo(px, py);
          dernier = [px, py];
        });
        x.stroke();
        x.setLineDash([]);
        if (!pointille && dernier) {
          x.fillStyle = col.zones[zz];
          x.beginPath(); x.arc(dernier[0], dernier[1], 3.5, 0, Math.PI * 2); x.fill();
        }
      });
    }
    // Chauffe : une bande par zone, plus foncée quand le tapis a été alimenté plus longtemps ;
    // un trait rouge sous la bande pendant une alerte (défaut, trop chaud, dérive).
    if (avecChauffe) {
      for (let zz = 0; zz < 2; zz++) {
        const yb = hauteur - 38 + zz * 8;
        for (let k = 0; k < points.length; k++) {
          const q = points[k], v = q[7 + zz], al = q[9 + zz];
          const fin = k + 1 < points.length ? Math.min(points[k + 1][0], q[0] + 3600) : q[0] + 60;
          const w = Math.max(1, X(Math.min(fin, t1)) - X(q[0]));
          if (v > 0) { x.globalAlpha = 0.2 + 0.8 * Math.min(100, v) / 100; x.fillStyle = col.zones[zz]; x.fillRect(X(q[0]), yb, w, 5); }
          if (al > 0) { x.globalAlpha = 1; x.fillStyle = col.alerte; x.fillRect(X(q[0]), yb + 5, w, 2); }
        }
      }
      x.globalAlpha = 1;
    }
    // Ce qui s'est passé : un repère par événement marquant (coupure à son début, redémarrage à son instant).
    const evts = reperesCourbe(c && c.evenements, t0, t1);
    for (const e of evts) {
      const px = X(e.t);
      x.strokeStyle = e.grave ? col.alerte : col.texte;
      x.globalAlpha = 0.8;
      x.setLineDash([2, 3]);
      x.lineWidth = 1;
      x.beginPath(); x.moveTo(px, G.h); x.lineTo(px, hauteur - G.b); x.stroke();
      x.setLineDash([]);
      x.fillStyle = e.grave ? col.alerte : col.texte;
      x.beginPath(); x.arc(px, G.h + 3, 3, 0, Math.PI * 2); x.fill();
      x.globalAlpha = 1;
    }
  }

  // Les événements à marquer sur la courbe, à leur instant (secondes).
  const REPERES_COURBE = { coupure: 1, redemarrage: 1, plantage: 1, defaut: 1, trop_chaud: 1, 'hors ligne': 0, 'en ligne': 0, maj: 0 };
  function instantEvenement(e) {
    const v = e.type === 'coupure' ? e.de : e.type === 'redemarrage' ? e.demarrage : e.type === 'plantage' ? e.quand : null;
    return Math.floor(Date.parse(v || e.t) / 1000);
  }
  function reperesCourbe(evenements, t0, t1) {
    return (evenements || []).filter(e => e && REPERES_COURBE[e.type] !== undefined)
      .map(e => ({ t: instantEvenement(e), type: e.type, grave: !!REPERES_COURBE[e.type] && e.type !== 'redemarrage' || (e.type === 'redemarrage' && /PANIQUE|WATCHDOG|CHUTE/i.test(e.reset || '')) }))
      .filter(e => e.t >= t0 && e.t <= t1);
  }

  // Une phrase pour chaque événement (« Ce qui s'est passé »).
  function phraseEvenement(e) {
    // Les noms des zones sont dans l'état du socle (la configuration n'en a pas).
    const zone = n => { const e = etats[socleOuvert]; const z = e && e.zones[n - 1]; return (z && z.nom) || t('zoneN', { n }); };
    switch (e.type) {
      case 'en ligne': return t('evEnLigne');
      case 'hors ligne': return t('evHorsLigne');
      case 'redemarrage': return /PANIQUE|WATCHDOG/i.test(e.reset || '') ? t('evPlantage', { c: e.pendant ? ` — ${e.pendant}` : '' }) : t('evRedemarrage', { c: e.reset || '?' });
      case 'plantage': return t('evPlantage', { c: e.etape ? ` — ${e.etape}` : '' });
      case 'coupure': return t('evCoupure', { d: dureeCourte(e.dureeS) });
      case 'defaut': return t('evDefaut', { z: zone(e.zone), d: e.libelle ? ` (${e.libelle})` : '' });
      case 'trop_chaud': return t('evTropChaud', { z: zone(e.zone) });
      case 'derive': return t('evDerive', { z: zone(e.zone) });
      case 'retabli': return t('evRetabli', { z: zone(e.zone) });
      case 'maj': return t('evMaj', { v: e.version || '?', e: t('majEtapes')[e.etape] || e.etape || '' });
      case 'maj disponible': return t('evMajDispo', { v: e.version || '?' });
      case 'notification': return t('evNotification', { c: e.corps || '' });
      case 'commande': {
        const qui = { vous: 'quiToi', 'autre compte': 'quiAutre', support: 'quiSupport', 'équipe': 'quiEquipe', serveur: 'quiServeur' }[e.qui] || 'quiServeur';
        const r = e.sansReponse ? t('cmdSilence') : e.ok === false ? t('cmdRefusee', { e: e.erreur || '?' }) : t('cmdAcceptee');
        return t('evCommande', { a: t('actionsCmd')[e.action] || e.action, q: t(qui), r });
      }
      default: return e.type;
    }
  }
  const dureeCourte = s => { s = Math.max(0, Math.round(+s || 0)); return s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')}`; };
  function blocCequi(id) {
    const c = courbes[id];
    const z = zooms[id];
    const liste = ((c && c.evenements) || []).filter(e => { const s = instantEvenement(e); return !z || (s >= z.debut && s <= z.fin); });
    if (!serveur.actif() || !c || c.chargement) return '';
    const montrees = liste.slice(0, 40);
    const heure = e => new Date(instantEvenement(e) * 1000).toLocaleString(langue === 'en' ? 'en-GB' : 'fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return `<h3 class="mt">${t('cequiTitre')}</h3>${montrees.length ? `<ul class="cequi">${montrees.map(e => `<li data-type="${attr(e.type)}"><time>${esc(heure(e))}</time> <span>${esc(phraseEvenement(e))}</span></li>`).join('')}</ul>` : `<p class="aide">${t('cequiVide')}</p>`}${liste.length > montrees.length ? `<p class="aide">${t('cequiPlus', { n: liste.length - montrees.length })}</p>` : ''}`;
  }

  // Zoom et déplacement : molette, glisser, pincement à deux doigts, double-clic
  // pour revenir à la vue entière. L'état est une fenêtre temporelle par socle.
  function brancherGestes(el, id) {
    if (!el || el.dataset.gestes === '1' || typeof window.PointerEvent !== 'function') return;
    el.dataset.gestes = '1';
    const G = 36, D = 10;
    const etendue = () => { const p = (courbes[id] && courbes[id].points) || []; return p.length ? [p[0][0], p[p.length - 1][0]] : null; };
    const fenetre = () => zooms[id] || (etendue() ? { debut: etendue()[0], fin: etendue()[1] } : null);
    const epochDe = (f, px) => f.debut + (px - G) / Math.max(1, el.clientWidth - G - D) * (f.fin - f.debut);
    const appliquer = (debut, fin) => {
      const tout = etendue(); if (!tout) return;
      const largeurMin = 600;                                     // dix minutes au plus serré
      if (fin - debut < largeurMin) { const m = (debut + fin) / 2; debut = m - largeurMin / 2; fin = m + largeurMin / 2; }
      debut = Math.max(tout[0], debut); fin = Math.min(tout[1], fin);
      zooms[id] = (debut <= tout[0] && fin >= tout[1]) ? null : { debut: Math.round(debut), fin: Math.round(fin) };
      patcherCourbes(id);
    };
    const zoomer = (facteur, px) => {
      const f = fenetre(); if (!f) return;
      const pivot = epochDe(f, px);
      appliquer(pivot - (pivot - f.debut) * facteur, pivot + (f.fin - pivot) * facteur);
    };
    el.addEventListener('wheel', ev => { ev.preventDefault(); zoomer(ev.deltaY > 0 ? 1.25 : 0.8, ev.offsetX); }, { passive: false });
    el.addEventListener('dblclick', () => { zooms[id] = null; patcherCourbes(id); });
    const doigts = new Map();                                   // pointerId -> abscisse
    const ecartDoigts = () => { const v = [...doigts.values()]; return v.length === 2 ? Math.abs(v[0] - v[1]) : 0; };
    let glisse = null;
    el.addEventListener('pointerdown', ev => {
      doigts.set(ev.pointerId, ev.offsetX);
      if (doigts.size === 1) { glisse = { x: ev.offsetX, f: fenetre() }; try { el.setPointerCapture(ev.pointerId); } catch (e) { /* non supporté */ } }
      else glisse = null;
    });
    el.addEventListener('pointermove', ev => {
      if (!doigts.has(ev.pointerId)) return;
      const avant = ecartDoigts();
      doigts.set(ev.pointerId, ev.offsetX);
      if (doigts.size === 2) {
        const [a, b] = [...doigts.values()];
        const apres = Math.abs(a - b);
        if (avant > 10 && apres > 10) zoomer(avant / apres, (a + b) / 2);
      } else if (glisse && glisse.f) {
        const f = glisse.f;
        const decalage = (glisse.x - ev.offsetX) / Math.max(1, el.clientWidth - G - D) * (f.fin - f.debut);
        if (decalage !== 0) appliquer(f.debut + decalage, f.fin + decalage);
      }
    });
    const lever = ev => { doigts.delete(ev.pointerId); if (!doigts.size) glisse = null; };
    el.addEventListener('pointerup', lever); el.addEventListener('pointercancel', lever);
    el.style.touchAction = 'none';
  }

  // Le tracé suit la largeur réelle du canevas et le thème clair/sombre.
  function suivreRedimensionnement() {
    const redessiner = () => { if (vueCourante === 'socle' && panneauActif === 'courbes') tracerCourbes(socleOuvert, true); };
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(redessiner).observe(doc.body);
    } else {
      window.addEventListener('resize', redessiner);
    }
    if (typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (mq && mq.addEventListener) mq.addEventListener('change', redessiner);
    }
  }

  // ----------------------------------------------------- historique local
  // L'application note, au passage, une mesure par minute et par socle dans
  // IndexedDB : c'est ce qui permet des courbes sur 7 ou 30 jours, au-delà de
  // ce que la mémoire du socle conserve. Rien ne quitte l'appareil.
  const hist = (() => {
    const dispo = typeof indexedDB !== 'undefined';
    let promesse = null;
    let supprimee = false;          // « Tout effacer » : plus rien ne la rouvre avant le rechargement
    const derniers = {};
    function ouvrir() {
      if (!dispo || supprimee) return Promise.resolve(null);
      if (promesse) return promesse;
      promesse = new Promise(res => {
        let r;
        try { r = indexedDB.open('terrariums', 1); } catch (e) { res(null); return; }
        r.onupgradeneeded = () => {
          const st = r.result.createObjectStore('points', { keyPath: ['id', 'e'] });
          st.createIndex('id', 'id');
        };
        r.onsuccess = () => res(r.result);
        r.onerror = () => res(null);
        r.onblocked = () => res(null);
      });
      return promesse;
    }
    const centiemes = v => (v === undefined || v === null || isNaN(v)) ? null : Math.round(Number(v) * 100);
    function noter(id, e) {
      if (!dispo || !e.zones || !e.zones[0] || !e.zones[1]) return;
      const maintenant = Math.floor(Date.now() / 1000);
      if (derniers[id] && maintenant - derniers[id] < 60) return;
      derniers[id] = maintenant;
      const z = e.zones;
      const p = { id, e: maintenant,
        t1: !z[0].defaut ? centiemes(z[0].temp) : null, c1: centiemes(z[0].consigne),      // les deux zones connues (plus haut)
        t2: !z[1].defaut ? centiemes(z[1].temp) : null, c2: centiemes(z[1].consigne) };
      ouvrir().then(db => { if (!db) return; try { db.transaction('points', 'readwrite').objectStore('points').put(p); } catch (err) { /* quota */ } });
    }
    function lire(id, depuis) {
      return ouvrir().then(db => new Promise(res => {
        if (!db) { res([]); return; }
        const sortie = [];
        try {
          const req = db.transaction('points').objectStore('points').openCursor(IDBKeyRange.bound([id, depuis], [id, Infinity]));
          req.onsuccess = () => {
            const cur = req.result;
            if (!cur) { res(sortie); return; }
            const v = cur.value; sortie.push([v.e, v.t1, v.c1, v.t2, v.c2]); cur.continue();
          };
          req.onerror = () => res(sortie);
        } catch (err) { res(sortie); }
      }));
    }
    function effacer(id) {
      return ouvrir().then(db => { if (!db) return; try {
        db.transaction('points', 'readwrite').objectStore('points').delete(IDBKeyRange.bound([id, 0], [id, Infinity]));
      } catch (err) { /* rien */ } });
    }
    function purger() {
      const limite = Math.floor(Date.now() / 1000) - 35 * 86400;
      ouvrir().then(db => { if (!db) return; try {
        const req = db.transaction('points', 'readwrite').objectStore('points').openCursor();
        req.onsuccess = () => { const cur = req.result; if (!cur) return; if (cur.value.e < limite) cur.delete(); cur.continue(); };
      } catch (err) { /* rien */ } });
    }
    // La base entière, pas seulement ses points : « Tout effacer » promet que
    // l'historique local disparaît de l'appareil. La connexion ouverte est
    // fermée d'abord, sans quoi la suppression attendrait le rechargement.
    function toutEffacer() {
      if (!dispo) return Promise.resolve();
      supprimee = true;
      const fermer = promesse ? promesse.then(db => { if (db) db.close(); }) : Promise.resolve();
      promesse = null;
      return fermer.then(() => new Promise(/** @param {(v?: any) => void} res */ res => {
        let r;
        try { r = indexedDB.deleteDatabase('terrariums'); } catch (e) { res(); return; }
        // Un autre onglet ouvert la retient (« blocked ») : la suppression
        // aboutira à sa fermeture, inutile de bloquer celui-ci en attendant.
        r.onsuccess = r.onerror = r.onblocked = () => res();
      }));
    }
    return { disponible: () => dispo, noter, lire, effacer, purger, toutEffacer };
  })();

  // Fusion des points du socle et des points locaux : le socle fait foi quand
  // les deux ont la même minute ; le reste comble les trous.
  function fusionner(socleP, localP, maxi) {
    const parMinute = new Map();
    localP.forEach(q => parMinute.set(Math.round(q[0] / 60), q));
    socleP.forEach(q => parMinute.set(Math.round(q[0] / 60), q));
    const tous = Array.from(parMinute.values()).sort((a, b) => a[0] - b[0]);
    if (tous.length <= maxi) return tous;
    const pas = tous.length / maxi;
    const sortie = [];
    for (let i = 0; i < maxi; i++) sortie.push(tous[Math.floor(i * pas)]);
    sortie[maxi - 1] = tous[tous.length - 1];
    return sortie;
  }

  // -------------------------------------------------------------- événements
  // Un bouton dont l'action attend le serveur ou le socle le montre au-delà de
  // 150 ms : sans ce signe, un appui sur « Se connecter » semblait ignoré.
  // Une erreur éventuelle suit son cours (finally la laisse passer).
  function occupe(el, p) {
    if (!el || !p || typeof p.then !== 'function') return;
    const m = setTimeout(() => { el.classList.add('occupe'); el.setAttribute('aria-busy', 'true'); }, 150);
    const fin = () => { clearTimeout(m); el.classList.remove('occupe'); el.removeAttribute('aria-busy'); };
    p.finally(fin);
  }
  function brancher() {
    window.addEventListener('popstate', surRetour);
    doc.addEventListener('click', ev => {
      const cible = /** @type {any} */ (ev.target);
      const el = cible && cible.closest ? cible.closest('[data-action],[data-dlg]') : null;
      if (!el) return;
      const d = el.dataset;
      if (d.dlg) { repondreConfirmation(d.dlg === 'oui'); return; }
      // Un geste grisé (socle muet, partage en lecture seule) dit pourquoi au lieu d'agir.
      const grise = () => {
        if (el.getAttribute('aria-disabled') !== 'true') return false;
        message(t(lectureSeule(socle(socleOuvert)) ? 'lectureSeuleErreur' : 'reglableAuRetour'));
        return true;
      };
      switch (d.action) {
        case 'ouvrir':            api.ouvrir(d.id); break;
        case 'montrer':           if (d.vue === 'liste' && vueCourante === 'socle' && panneauActif === 'etat') remonter(); else montrer(d.vue); break;
        case 'remonter':          remonter(); break;
        case 'reglagesApp':       if (d.de && socle(d.de)) { tr.de = d.de; tr.vers = null; tr.applique = null; tr.message = ''; }
                                  if (d.socle && socle(d.socle) && ex.id !== d.socle) { ex.id = d.socle; ex.pdf = null; ex.csv = null; ex.erreur = ''; }
                                  api.reglagesApp(d.page || 'menu'); break;
        case 'exMois':            if (ex.mois !== d.mois) { ex.mois = d.mois; ex.pdf = null; ex.erreur = ''; invalider(); } break;
        case 'exPeriode':         if (ex.periode !== +d.periode) { ex.periode = +d.periode; ex.csv = null; ex.erreur = ''; invalider(); } break;
        case 'exPdf':             creerCarnetPdf(); break;
        case 'exCsv':             exporterMesuresCsv(); break;
        case 'exPartager':        partagerExport(d.quoi); break;
        case 'trAppliquer':       appliquerTransfert(); break;
        case 'trAnnuler':         annulerTransfert(); break;
        case 'trExporter':        exporterReglagesFichier(); break;
        case 'trImporter':        { const f = $('#fichier-reglages'); if (f) f.click(); break; }
        case 'theme':             api.theme(d.theme); break;
        case 'orgMonter':         api.deplacerSocle(d.id, -1); break;
        case 'orgDescendre':      api.deplacerSocle(d.id, 1); break;
        case 'orgNouveauGroupe':  api.nouveauGroupe(); break;
        case 'orgSupprimerGroupe': api.supprimerGroupe(d.groupe); break;
        case 'orgGroupe':         actionGroupee(d.cmd); break;
        case 'orgVacances':       vacancesGroupees(); break;
        case 'paSocle':           if (pa.socle !== d.id) { pa.socle = d.id; pa.lien = null; invalider(); } break;
        case 'paDuree':           pa.jours = +d.j; pa.lien = null; invalider(); break;
        case 'paCreer':           creerInvitation(); break;
        case 'aiSupport': {
          // Écrire au support : depuis l'onglet Service d'un socle (le premier qu'on peut régler).
          const s = config.socles.find(x => !lectureSeule(x));
          if (s) { api.ouvrir(s.id); api.panneau('service'); }
          break;
        }
        case 'paCopier':          partagerLien(false); break;
        case 'paEnvoyer':         partagerLien(true); break;
        case 'paRetirer': {
          const id = pa.socle, login = d.login;
          confirmer({ titre: t('paRetirerTitre'), texte: t('paRetirerTexte', { n: login }), ok: t('paRetirer'), danger: true }).then(ok => {
            if (!ok || !id) return;
            serveur.appel('DELETE', `/api/socles/${encodeURIComponent(id)}/partages/${encodeURIComponent(login)}`)
              .then(() => { message(t('paRetire')); chargerPartage(id); }, e => message(e.message, true));
          });
          break;
        }
        case 'paAnnuler':
          if (pa.socle) serveur.appel('DELETE', `/api/socles/${encodeURIComponent(pa.socle)}/invitations/${encodeURIComponent(d.inv)}`)
            .then(() => chargerPartage(/** @type {string} */ (pa.socle)), e => message(e.message, true));
          break;
        case 'panneau':           if (!grise()) api.panneau(d.nom); break;
        case 'onglet':            if (!grise()) api.onglet(d.nom); break;
        case 'espece':            api.espece(d.espece); break;
        case 'appliquerEspece':   if (!grise()) api.appliquerEspece(); break;
        case 'entretien':         if (!grise()) demanderEntretien(); break;
        case 'entretienDuree':    fermerDialogue($('#dlg-entretien')); api.action('entretien', { minutes: +d.minutes }); break;
        case 'entretienFermer':   fermerDialogue($('#dlg-entretien')); break;
        case 'plEditer':          editerPlage(+d.k); break;
        case 'alEssai':           if (socleOuvert) alerteEssai(socleOuvert); break;
        case 'alCopierSujet': {
          const s = socle(socleOuvert);
          if (s && s.ntfy && navigator.clipboard) navigator.clipboard.writeText(s.ntfy).then(() => message(t('alNtfyCopie')), err => message(err.message, true));
          break;
        }
        case 'plJeu':             api2.plJeu(d.jeu); break;
        case 'plWeekend':         api2.plWeekend(d.w === '1'); break;
        case 'plHiver':           api2.plHiver(); break;
        case 'vacProgrammer':     programmerVacances(false); break;
        case 'vacAnnuler':        programmerVacances(true); break;
        case 'reessayerSocle':    occupe(el, api.reessayerSocle()); break;
        case 'filtreJournal':     filtreJournal = d.filtre || 'tout'; invalider(); break;
        case 'actualiserJournal': if (socleOuvert) chargerJournal(socleOuvert); break;
        case 'courbes':           api.courbes(+d.heures); break;
        case 'zoomReinit':        zooms[socleOuvert] = null; patcherCourbes(socleOuvert); break;
        case 'exporterCsv':       api.exporterCsv(); break;
        case 'exporterMinute':    api.exporterMinute().catch(e => message(e.message, true)); break;
        case 'envoyerPeriode':    api.envoyerPeriode().catch(e => message(e.message, true)); break;
        case 'cmd':               if (!grise()) api.action(d.cmd, d.params ? JSON.parse(d.params) : undefined); break;
        case 'mettreAJour':       api.mettreAJour(d.version); break;
        case 'majAutoOp':         api.majAutoOp(d.op, d.jours !== undefined ? +d.jours : undefined); break;
        case 'scanner':           api.scanner(); break;
        case 'fermerScan':        fermerScanner(); break;
        case 'testerBroker':      api.testerBroker(); break;
        case 'cleAcces':          occupe(el, api.cleAcces()); break;
        case 'compteRenvoyer':    occupe(el, api.compteRenvoyer()); break;
        case 'compteMotDePasse':  api.compteMotDePasse(); break;
        case 'monCompte':         occupe(el, api.monCompte()); break;
        case 'oublierBroker':     api.oublierBroker(); break;
        case 'definirCode':       api.definirCode(); break;
        case 'activerPush':       occupe(el, api.activerPush()); break;
        case 'retirerCode':       api.retirerCode(); break;
        case 'verrouiller':       api.verrouillerMaintenant(); break;
        case 'effacerTout':       api.effacerTout(); break;
        case 'retirerSocle':      api.retirerSocle(); break;
        case 'effacerHistorique': api.effacerHistorique(); break;
        case 'notifications':     api.activerNotifications(); break;
        case 'redemarrer':        api.redemarrer(); break;
        case 'installer':         api.installer(); break;
        case 'sv':                if (serviceMod) serviceMod.clic(d.sv, el); break;
        case 'zone':              api.zone(+d.z); break;
        case 'cible':             api.cible(+d.pas); break;
        case 'periode':           api.periode(d.p); break;
        case 'ajoutSocle':        api.montrerAjout(); break;
        case 'accueil':           occupe(el, api.accueil(d.etape)); break;
        case 'instPas':           api.instPas(d.pas); break;
        case 'instRetour':        api.instRetour(); break;
        case 'instQuitter':       api.instQuitter(); break;
        case 'instPlusTard':      api.instPlusTard(); break;
        case 'instHoraires':      horairesInst = d.mode === 'soleil' ? 'soleil' : 'fixe'; peindreHoraires(); break;
        case 'instEspece':        choisirEspeceInstallation(d.espece); break;
        case 'instNotifs':        api.instNotifs(); break;
        case 'instVoir':          api.instVoir(); break;
      }
    });
    // Échap remonte d'un écran ; une boîte de dialogue ouverte se ferme d'abord.
    // (Les cartes de socle sont de vrais boutons : Entrée et Espace vont de soi.)
    doc.addEventListener('keydown', ev => {
      if (ev.key === 'Escape' && ((vueCourante === 'socle' && panneauActif !== 'etat') || vueCourante === 'reglages') && !doc.querySelector('dialog[open]')) remonter();
    });
    doc.addEventListener('submit', ev => {
      const f = /** @type {any} */ (ev.target);
      if (!f || !f.dataset || !f.dataset.form) return;
      ev.preventDefault();
      const bouton = /** @type {any} */ (ev).submitter || f.querySelector('[type="submit"]');
      switch (f.dataset.form) {
        case 'broker':       occupe(bouton, api.enregistrerBroker()); break;
        case 'compte':       occupe(bouton, api.compteSoumettre()); break;
        case 'socle':        occupe(bouton, api.ajouterSocle()); break;
        case 'instReglages': occupe(bouton, api.instReglages()); break;
        case 'zone':         occupe(bouton, api.reglerZone(+f.dataset.z)); break;
        case 'zone-complet': occupe(bouton, api.reglerZoneComplet(+f.dataset.z)); break;
        case 'generaux':     occupe(bouton, api.reglerGeneraux()); break;
        case 'majauto':      occupe(bouton, api.reglerMajAuto()); break;
        case 'verrou':       occupe(bouton, api.deverrouiller()); break;
        case 'sv-surveillance': case 'sv-message': case 'sv-nouvelle': case 'sv-alim': if (serviceMod) serviceMod.soumettre(f); break;
      }
    });
    // Recherche dans l'aide : à chaque frappe.
    doc.addEventListener('input', ev => {
      const el = /** @type {any} */ (ev.target);
      if (el && el.id === 'ai-q') { ai.q = el.value; patcherAide(); }
    });
    doc.addEventListener('change', ev => {
      const el = /** @type {any} */ (ev.target);
      if (el.classList && el.classList.contains('champ-nom')) { api.renommerSocle(el.dataset.id, el.value); return; }
      if (el.classList && el.classList.contains('champ-groupe')) { api.renommerGroupe(el.dataset.groupe, el.value); return; }
      if (el.dataset && el.dataset.orgCase) { if (el.checked) orgSelection.add(el.dataset.orgCase); else orgSelection.delete(el.dataset.orgCase); return; }
      if (el.dataset && el.dataset.trCat) { tr.cats[el.dataset.trCat] = el.checked; tr.message = ''; invalider(); return; }
      if (el.id === 'ex-socle') { ex.id = el.value; ex.pdf = null; ex.csv = null; ex.erreur = ''; invalider(); return; }
      if (el.id === 'tr-de' || el.id === 'tr-vers') {
        if (el.id === 'tr-de') tr.de = el.value; else { tr.vers = el.value; tr.applique = null; }
        delete tr.erreurs[el.value];                 // choisi de nouveau : sa lecture est retentée
        tr.message = ''; invalider(); return;
      }
      if (el.name === 'vac-mode') { invalider(); return; }
      if (el.name === 'pa-droit') { pa.droit = el.value === 'reglage' ? 'reglage' : 'lecture'; pa.lien = null; invalider(); return; }
      if (!el.id) return;
      if (el.id === 'pl-actif') { api2.plActif(el.checked); return; }
      if (el.id === 'al-ntfy') { if (socleOuvert) alertesSocle(socleOuvert, el.checked); return; }
      if (el.id === 'pl-saisons-actif') { api2.globauxProg({ saisonsActives: el.checked }, t(el.checked ? 'plSaisonsSuivies' : 'plSaisonsCoupees')); return; }
      if (el.id === 'pl-pre-actif') { api2.globauxProg({ prechauffage: el.checked }, t(el.checked ? 'plPreActif' : 'plPreCoupe')); return; }
      if (el.id === 'vac-debut' || el.id === 'vac-fin') { vac.erreur = ''; invalider(); return; }
      if (el.id === 'org-compacte') { api.vueCompacte(el.checked); return; }
      if (el.id === 'ex-mail') { basculerCarnetMail(el.checked); return; }
      if (el.id === 'verrou-min') api.changerVerrouMin(el.value);
      if (el.id === 'fichier-reglages' && el.files && el.files[0]) { importerReglagesFichier(el.files[0]); el.value = ''; }
      if (el.id === 'sv-fichier' && el.files && el.files[0] && serviceMod) { serviceMod.fichier(el.files[0]); el.value = ''; }
      if (el.id === 'langue' || el.id === 'langue-liste') api.changerLangue(el.value);
    });
    // Au retour sur l'application, l'état affiché peut dater : on le redemande.
    doc.addEventListener('visibilitychange', () => {
      if (doc.hidden) { cacheDepuis = Date.now(); return; }
      // Verrouillage automatique : l'application est restée cachée plus longtemps
      // que le délai choisi. La liaison au broker reste ouverte : les alertes
      // continuent d'arriver derrière l'écran de code.
      const minutes = verrouMinutes();
      if (codeVerrouActif() && !verrouille && minutes > 0 && cacheDepuis && Date.now() - cacheDepuis > minutes * 60000) verrouiller();
      if (client && client.connected)
        config.socles.forEach(s => commander(s.id, 'etat').catch(() => {}));
    });
    // Installation : le navigateur ne propose la bannière qu'à ses conditions ;
    // on garde l'événement pour l'offrir derrière un bouton, au bon moment.
    window.addEventListener('beforeinstallprompt', ev => {
      ev.preventDefault();
      evenementInstall = ev;
      doc.querySelectorAll('[data-action="installer"]').forEach((/** @type {any} */ b) => { b.hidden = false; });
    });
    window.addEventListener('appinstalled', () => {
      evenementInstall = null;
      doc.querySelectorAll('[data-action="installer"]').forEach((/** @type {any} */ b) => { b.hidden = true; });
      message(t('installee'));
    });
    // Les durées relatives (« silencieux depuis 3 min ») vieillissent sans message.
    setInterval(invalider, 30000);
    setInterval(() => verifierDemandesSupport(), 300000);
  }

  // -------------------------------------------------------- agent de service
  // La coque est servie depuis le cache, donc l'application s'ouvre instantanément ;
  // quand une nouvelle version est prête, on la propose au lieu de l'imposer au
  // milieu d'un réglage. Le rechargement n'a lieu qu'après le clic.
  function enregistrerAgent() {
    if (!navigator.serviceWorker || window.isSecureContext === false) return;
    const proposer = reg => message(t('nouvelleVersion'), false, {
      libelle: t('recharger'),
      faire: () => { if (reg.waiting) reg.waiting.postMessage('SKIP_WAITING'); else location.reload(); }
    });
    navigator.serviceWorker.register(/** @type {any} */ (urlScript('sw.js'))).then(reg => {
      const suivre = w => {
        if (!w) return;
        w.addEventListener('statechange', () => {
          if (w.state === 'installed' && navigator.serviceWorker.controller) proposer(reg);
        });
      };
      if (reg.waiting && navigator.serviceWorker.controller) proposer(reg);
      suivre(reg.installing);
      reg.addEventListener('updatefound', () => suivre(reg.installing));
    }).catch(() => {});
    // Un changement d'agent, c'est une nouvelle version acceptée : on recharge.
    // Pas à la toute première visite, où l'agent prend la main sur une page
    // déjà à jour : le rechargement perdait ce qui venait d'être saisi, et
    // l'étiquette lue dans l'adresse, déjà effacée de celle-ci.
    // Une notification touchée, application déjà ouverte : l'agent de service
    // demande d'ouvrir son socle (sw.js). Verrouillée, l'adresse attend le code.
    navigator.serviceWorker.addEventListener('message', e => {
      const d = e.data;
      if (!d || d.type !== 'ouvrirSocle' || typeof d.socle !== 'string') return;
      if (verrouille) {
        try { history.replaceState(null, '', '#/' + encodeURIComponent(d.socle)); } catch (err) { /* file:// */ }
      } else if (socle(d.socle)) api.ouvrir(d.socle);
    });
    const avaitUnAgent = !!navigator.serviceWorker.controller;
    let recharge = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (avaitUnAgent && !recharge) { recharge = true; location.reload(); }
    });
  }

  function chargerVersion() {
    if (typeof fetch !== 'function' || location.protocol === 'file:') return;
    try {
      fetch('version.json', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(v => { if (v && v.version) { versionApp = v; peindreVersion(); } })
        .catch(() => {});
    } catch (e) { /* file:// ou hors ligne */ }
  }

  // ----------------------------------------------------------------- scanner
  let fluxCamera = null;
  function fermerScanner() {
    if (fluxCamera) { fluxCamera.getTracks().forEach(t_ => t_.stop()); fluxCamera = null; }
    const dlg = $('#scan');
    if (dlg && dlg.open) dlg.close();
  }

  // -------------------------------------------------------------- diagnostic
  // ------------------------------------------------------------ installation
  // L'assistant d'installation d'un socle, en trois étapes : l'étiquette (scan
  // ou saisie), le Wi-Fi, les réglages de départ. Le Wi-Fi se donne au socle
  // sur sa propre page, téléphone branché sur le réseau qu'il crée : une page
  // servie en HTTPS ne peut pas parler à une adresse locale en HTTP, le
  // navigateur l'interdit. L'application, elle, suit l'arrivée du socle sur le
  // broker et coche ce qu'elle voit : Wi-Fi, serveur, heure, code.
  //
  // L'état tient en quelques champs, gardés pour qu'une relance (le téléphone
  // change de Wi-Fi en cours de route, le système recharge la page) reprenne où
  // l'on en était. Le code d'appairage n'y figure pas : il est dans la
  // configuration, avec le socle, dès la fin de la première étape.
  const CLE_INSTALLATION = 'terrarium.installation';
  // Sans nouvelles du socle au-delà (dont une minute avec le téléphone sur
  // Internet) : écran d'échec et pistes. Réglables pour les bancs d'essai.
  const delaisInstallation = { socle: 4 * 60000, lien: 60000 };
  const PAS_ORDRE = { scan: 1, reference: 1, reseau: 2, echec: 2, reglages: 3 };
  let minuteurSonde = null;

  const scanPossible = () => 'BarcodeDetector' in window && !!navigator.mediaDevices;

  function sauverInstallation() {
    try {
      const i = installation;
      if (i && i.id && i.pas !== 'fin') localStorage.setItem(CLE_INSTALLATION, JSON.stringify({ pas: i.pas, id: i.id, debut: i.debut }));
      else localStorage.removeItem(CLE_INSTALLATION);
    } catch (e) { /* stockage indisponible : seule la reprise est perdue */ }
  }

  // Reprise après relance : seulement une installation récente, dont le socle
  // est toujours dans la configuration.
  function reprendreInstallation() {
    let r;
    try { r = JSON.parse(localStorage.getItem(CLE_INSTALLATION) || 'null'); } catch (e) { r = null; }
    if (!r || !r.id || !socle(r.id) || !['reseau', 'echec', 'reglages'].includes(r.pas) || !(Date.now() - r.debut < 3600000)) {
      try { localStorage.removeItem(CLE_INSTALLATION); } catch (e) { /* rien à effacer */ }
      return false;
    }
    installation = { pas: r.pas, id: r.id, debut: r.debut };
    instAller(r.pas === 'echec' ? 'reseau' : r.pas);
    return true;
  }

  function finirInstallation() {
    installation = null;
    clearInterval(minuteurSonde); minuteurSonde = null;
    sauverInstallation();
  }

  function instAller(pas) {
    if (!installation) installation = { pas, id: null, debut: Date.now() };
    const inst = installation;
    if (pas === 'scan' && !scanPossible()) pas = 'reference';
    if ((pas === 'reseau' || pas === 'reglages' || pas === 'fin') && !(inst.id && socle(inst.id))) pas = 'reference';
    inst.pas = pas;
    clearInterval(minuteurSonde); minuteurSonde = null;
    if (pas === 'reseau') {
      inst.attente = Date.now(); inst.lienDepuis = null;
      // Même nom que le firmware : « terrarium-config- » et l'identifiant sans « terra ».
      texte($('#inst-ap'), 'terrarium-config-' + (inst.id.startsWith('terra') ? inst.id.slice(5) : inst.id));
      minuteurSonde = setInterval(() => { sonderInstallation(); invalider(); }, 4000);
      sonderInstallation();
    }
    if (pas === 'reglages') remplirReglages();
    if (pas === 'fin') { courbeFin = ''; chargerCourbeFin(); minuteurSonde = setInterval(chargerCourbeFin, 20000); }
    sauverInstallation();
    if (vueCourante !== 'installation') montrer('installation'); else dessiner();
    const titre = doc.querySelector(`#vue-installation .inst-pas[data-pas="${pas}"] .titre-ecran`);
    if (titre) /** @type {any} */ (titre).focus({ preventScroll: true });
  }

  // Ce que l'application a vu du socle depuis le début de l'attente.
  function etatSuivi() {
    const inst = installation;
    const e = etats[inst.id] || {};
    const rssi = inst.vu && e.sante && e.sante.rssi ? `${String(e.sante.rssi).replace('-', '−')} dBm` : '';
    const heureSans = inst.vu && !e.heure && inst.vuA && Date.now() - inst.vuA > 60000;
    const lignes = [
      ['wifi', t('suiviWifi'), !!inst.vu, rssi],
      ['serveur', t('suiviServeur'), !!inst.vu, ''],
      ['heure', t('suiviHeure'), !!(inst.vu && e.heure), heureSans ? t('suiviHeureSans') : (e.heure ? String(e.heure).slice(11, 16) : '')],
      ['code', serveur.actif() ? t('suiviCompte') : t('suiviCode'), !!inst.verifie, '']
    ];
    const faits = lignes.filter(l => l[2]).length;
    return { lignes, faits, pret: !!(inst.vu && inst.verifie), heureSans };
  }

  function peindreSuivi(suivi) {
    let enCours = false;
    peindre($('#inst-suivi'), suivi.lignes.map(([cle, lib, fait, detail]) => {
      // La première ligne non cochée tourne ; les suivantes attendent leur tour.
      // L'heure qui tarde est passée (le socle continue sans) : elle ne tourne pas.
      const etat = fait ? 'fait' : (cle === 'heure' && suivi.heureSans) ? 'passe' : (!enCours && (enCours = true)) ? 'en-cours' : 'attente';
      const ico = etat === 'fait' ? `<svg class="coche" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M7.5 12.5l3 3 6-6.5"/></svg>`
        : etat === 'en-cours' ? `<svg class="rouet" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M21 12a9 9 0 0 0-9-9"/></svg>`
          : `<svg class="anneau" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/></svg>`;
      return `<li class="${etat}" data-suivi="${cle}">${ico}<span class="lib">${esc(lib)}</span><span class="detail">${esc(detail || (etat === 'en-cours' ? t('suiviAttente') : ''))}</span></li>`;
    }).join(''));
  }

  function dessinerInstallation() {
    const inst = installation;
    if (!inst) return;
    doc.querySelectorAll('#vue-installation .inst-pas').forEach((/** @type {any} */ el) => { el.hidden = el.dataset.pas !== inst.pas; });
    const n = PAS_ORDRE[inst.pas];
    texte($('#inst-etape'), n ? t('etapeSur', { n }) : t('instTermine'));
    const suivi = (inst.pas === 'reseau' && inst.id) ? etatSuivi() : null;
    const p = [n === 1 ? 50 : 100, n === 1 ? 0 : n === 2 ? (suivi ? 25 + 25 * Math.min(3, suivi.faits) : 75) : 100, n === 3 ? 50 : inst.pas === 'fin' ? 100 : 0];
    ['#inst-p1', '#inst-p2', '#inst-p3'].forEach((sel, i) => { const el = $(sel); if (el && el.dataset.p !== String(p[i])) el.dataset.p = String(p[i]); });
    if (suivi) {
      peindreSuivi(suivi);
      const connecte_ = !!(client && client.connected);
      if (connecte_ && !inst.lienDepuis) inst.lienDepuis = Date.now();
      if (!connecte_) inst.lienDepuis = null;
      const sansLien = $('#inst-sans-lien'); if (sansLien) sansLien.hidden = connecte_;
      const suite = $('#inst-wifi-suite'); if (suite) suite.hidden = !suivi.pret;
      // Échec : quatre minutes sans nouvelles, dont une minute au moins avec le
      // téléphone revenu sur Internet (sinon c'est lui qui ne voit rien).
      if (!inst.vu && connecte_ && Date.now() - inst.attente > delaisInstallation.socle && Date.now() - inst.lienDepuis > delaisInstallation.lien) {
        setTimeout(() => { if (installation === inst && inst.pas === 'reseau') instAller('echec'); }, 0);
      }
    }
    if (inst.pas === 'fin') peindreFin();
  }

  // Le code est refusé : le socle repart de la configuration, le formulaire
  // revient rempli, prêt pour la correction.
  function codeRefuseInstallation(s) {
    oublierSocle(s.id);
    if (installation) installation.id = null;
    $('#a-id').value = s.id; $('#a-jeton').value = s.jeton;
    instAller('reference');
    message(t('codeRefuse'), true);
    const champ = $('#a-jeton');
    if (champ) champ.focus();
  }

  // Une sonde à la fois : lecture de l'état (le socle est-il là ? a-t-il
  // l'heure ?), puis lecture protégée des réglages globaux, qui prouve le
  // code. Avec le serveur Terrariums, c'est le rattachement qui fait la
  // preuve : le broker ne laisse rien lire d'un socle avant.
  function sonderInstallation() {
    const inst = installation;
    if (!inst || inst.pas !== 'reseau' || !inst.id || inst.sonde) return;
    const s = socle(inst.id);
    if (!s || !client || !client.connected) return;
    const e = etats[s.id] || {};
    inst.sonde = true;
    const fin = () => { inst.sonde = false; invalider(); };
    const vu = () => { if (!inst.vu) { inst.vu = true; inst.vuA = Date.now(); } };
    if (serveur.actif() && !inst.verifie) {
      serveur.revendiquer(s.id, s.jeton)
        .then(() => { vu(); inst.verifie = true; abonner(s); return commander(s.id, 'etat').catch(() => {}); })
        .catch(err => { if (err && err.statut === 403) codeRefuseInstallation(s); })   // 504 : pas encore là
        .then(fin, fin);
      return;
    }
    const lireEtat = !inst.vu || (!e.heure && Date.now() - inst.vuA < 60000);     // vu : vuA noté avec
    (lireEtat ? commander(s.id, 'etat').then(vu) : Promise.resolve())
      .then(() => (inst.vu && !inst.verifie ? commander(s.id, 'globaux').then(r => { generaux[s.id] = r; inst.verifie = true; }, err => {
        if (err && err.jeton) codeRefuseInstallation(s);
        else if (err && err.refus) inst.verifie = true;   // refus pour une autre raison : le code, lui, est passé
      }) : null))
      .catch(() => { /* pas encore de réponse : la prochaine sonde réessaiera */ })
      .then(fin, fin);
  }

  // Un message du socle en cours d'installation : présence, points de courbe.
  // Les points sont pris toutes les dix secondes au plus : l'historique du socle
  // et celui de l'application n'en gardent qu'un par minute, trop peu pour
  // montrer les premières minutes.
  function suivreInstallation(id, sujet, paquet) {
    const inst = installation;
    if (!inst || inst.id !== id) return;
    const direct = !(paquet && paquet.retain);
    const z = etats[id].zones;                     // recevoir() l'a créé
    const maintenant = Math.floor(Date.now() / 1000);
    if (direct && z[0] && typeof z[0].temp === 'number' && !(inst.points && inst.points.length && maintenant - inst.points[inst.points.length - 1][0] < 10)) {
      const c = v => (typeof v === 'number' && !isNaN(v) ? Math.round(v * 100) : null);
      (inst.points || (inst.points = [])).push([maintenant, z[0].defaut ? null : c(z[0].temp), c(z[0].consigne), z[1] && !z[1].defaut ? c(z[1].temp) : null, z[1] ? c(z[1].consigne) : null]);
      if (inst.points.length > 400) inst.points.shift();
    }
    if (inst.pas !== 'reseau') return;
    // Le socle arrive : une sonde envoyée avant n'aura jamais de réponse (il
    // n'était pas abonné) ; on n'attend pas qu'elle expire pour en lancer une.
    if (sujet.endsWith('/statut') && etats[id] && etats[id].enLigne && direct) { inst.sonde = false; sonderInstallation(); }
    else if (direct && (sujet.endsWith('/etat') || sujet.endsWith('/sante')) && !inst.vu) sonderInstallation();
  }

  // ---- étape 3 : réglages de départ
  let horairesInst = 'fixe';
  const fixe1 = v => (v === undefined || v === null || isNaN(v)) ? '' : deg(v);

  function remplirReglages() {
    const inst = installation;
    const s = socle(inst.id), e = etats[inst.id] || {}, g = generaux[inst.id] || {};
    const zones = (e.zones && e.zones.length ? e.zones : [{}, {}]).slice(0, 4);
    $('#a-nom').value = s && s.nom && s.nom !== s.id ? s.nom : '';
    // L'animal : aucune puce choisie à l'arrivée ; un choix montre son terrarium
    // et remplit les températures proposées, qui restent modifiables.
    html($('#inst-espece'), `<p class="etiquette">${t('espQui')}</p>${pucesEspece('instEspece')}<div class="apercu-espece">${apercuEspece('autre')}</div>`);
    peindre($('#inst-zones'), `<span></span><span class="col-tete">${icone('i-soleil')}${t('instJour')}</span><span class="col-tete">${icone('i-lune')}${t('instNuit')}</span>` +
      zones.map((z, i) => {
        const nom = (z && z.nom) || t('zoneN', { n: i + 1 });
        return `<span class="inst-zone"><span class="pastille z${i + 1}" aria-hidden="true"></span><input id="o-z${i}" class="nom-zone" value="${attr(nom)}" maxlength="17" autocomplete="off" aria-label="${attr(t('instZoneNom', { n: i + 1 }))}"></span>` +
          `<span><input id="o-j${i}" class="pilule" inputmode="decimal" autocomplete="off" value="${attr(fixe1(z && z.jour))}" aria-label="${attr(t('instJourZone', { z: nom }))}"></span>` +
          `<span><input id="o-n${i}" class="pilule" inputmode="decimal" autocomplete="off" value="${attr(fixe1(z && z.nuit))}" aria-label="${attr(t('instNuitZone', { z: nom }))}"></span>`;
      }).join(''));
    memo.delete($('#inst-zones'));   // les champs sont à l'utilisateur jusqu'à la prochaine entrée dans l'étape
    horairesInst = g.soleilActif ? 'soleil' : 'fixe';
    $('#o-lat').value = g.latitude ? fixe1(g.latitude).replace(/,?0+$/, '') : '';
    $('#o-lon').value = g.longitude ? fixe1(g.longitude).replace(/,?0+$/, '') : '';
    peindreHoraires();
    const max = Math.min(...zones.map(z => (z && +z.max) || 40));
    texte($('#inst-securite'), t('instSecurite', { max: deg(max) }));
  }

  // L'espèce choisie à l'installation : sa puce, sa vignette, et ses
  // températures dans la grille (« autre » n'en propose pas : la grille reste).
  function choisirEspeceInstallation(k) {
    const racine = $('#inst-espece'), esp = ESPECES[k];
    marquerEspece(racine, k);
    html(racine.querySelector('.apercu-espece'), apercuEspece(k));
    if (!esp.jour) return;
    [0, 1].forEach(i => doc.querySelectorAll(`#o-j${i}, #o-n${i}`).forEach((/** @type {any} */ el) => { el.value = deg(esp[el.id[2] === 'j' ? 'jour' : 'nuit'][i]); }));
  }

  function peindreHoraires() {
    const inst = installation;
    const z = ((etats[inst.id] || {}).zones || [])[0] || {};
    doc.querySelectorAll('[data-action="instHoraires"]').forEach((/** @type {any} */ b) => b.setAttribute('aria-pressed', String(b.dataset.mode === horairesInst)));
    const pos = $('#inst-position'); if (pos) pos.hidden = horairesInst !== 'soleil';
    texte($('#inst-horaires-resume'), horairesInst === 'soleil' ? t('instHorairesSoleil')
      : t('instHorairesFixes', { j: enHHMM(z.debutJour !== undefined ? z.debutJour : 480), n: enHHMM(z.debutNuit !== undefined ? z.debutNuit : 1200), r: z.rampe !== undefined ? z.rampe : 45 }));
  }

  // Un nom de zone tient en 17 octets dans le socle : coupé sur un caractère
  // entier, jamais au milieu d'un « é ».
  function couperOctets(texte_, n) {
    let r = '', total = 0;
    for (const c of texte_) {
      const p = /** @type {number} */ (c.codePointAt(0));
      total += p < 0x80 ? 1 : p < 0x800 ? 2 : p < 0x10000 ? 3 : 4;
      if (total > n) break;
      r += c;
    }
    return r;
  }

  // L'étape n'existe qu'avec un socle de la configuration (instAller y veille).
  async function enregistrerReglagesInstallation() {
    const inst = installation;
    const s = socle(inst.id);
    const e = etats[s.id] || {}, g = generaux[s.id] || {};
    const commandes = [];
    (e.zones || []).forEach((z, i) => {
      const params = { z: i };
      const nom = couperOctets(String(($('#o-z' + i) || { value: '' }).value).trim(), 17);
      if (nom && nom !== z.nom) params.nom = nom;
      for (const [k, cle] of [['j', 'jour'], ['n', 'nuit']]) {
        const el = $(`#o-${k}${i}`);
        if (!el || el.value.trim() === '') continue;
        const v = nombre(el.value);
        if (isNaN(v)) { message(t('instValeurInvalide', { v: el.value }), true); el.focus(); throw new Error('saisie'); }
        if (v !== z[cle]) params[cle] = v;
      }
      if (Object.keys(params).length > 1) commandes.push(['zone', params]);
    });
    if (horairesInst === 'soleil') {
      const lat = champNombre('o-lat'), lon = champNombre('o-lon');
      if (lat === undefined || lon === undefined) { message(t('instPositionRequise'), true); throw new Error('saisie'); }
      commandes.push(['globaux', { soleilActif: true, latitude: lat, longitude: lon }]);
    } else if (g.soleilActif) commandes.push(['globaux', { soleilActif: false }]);
    for (const [action, params] of commandes) {
      const r = await commander(s.id, action, params);
      if (action === 'globaux') generaux[s.id] = r;
    }
    const nomSocle = String($('#a-nom').value || '').trim();
    if (nomSocle && nomSocle !== s.nom) s.nom = nomSocle;
    // L'animal choisi (sa puce) reste sur cet appareil, comme le nom.
    const puce = /** @type {any} */ ($('#inst-espece .puce[aria-pressed="true"]'));
    if (puce) s.espece = puce.dataset.espece;
    sauver();
    if (commandes.length) commander(s.id, 'etat').catch(() => {});
  }

  // ---- fin : la courbe des premières minutes
  function courbeInstallation(points, zones) {
    const ok = v => typeof v === 'number' && v > -10000 && v < 10000;   // centièmes de degré ; une sonde absente sort de ces bornes
    const pts = points.filter(p => p && typeof p[0] === 'number').sort((a, b) => a[0] - b[0]);
    const series = [1, 3].map(k => pts.filter(p => ok(p[k])).map(p => [p[0], p[k] / 100]));
    const vals = series.flat().map(p => p[1]);
    if (vals.length < 2 || pts.length < 2) return '';
    const bas = Math.floor(Math.min(...vals) - .5);
    let haut = Math.ceil(Math.max(...vals) + .5);
    if (haut - bas < 4) haut = bas + 4;
    if ((haut - bas) % 2) haut++;              // graduation du milieu sur un degré entier
    const t0 = pts[0][0], t1 = pts[pts.length - 1][0], dt = Math.max(1, t1 - t0);
    const X = tt => (34 + (tt - t0) / dt * 268).toFixed(1), Y = v => (96 - (v - bas) / (haut - bas) * 82).toFixed(1);
    const graduations = [haut, (haut + bas) / 2, bas].map(v => `<line x1="34" x2="306" y1="${Y(v)}" y2="${Y(v)}"/><text x="0" y="${(+Y(v) + 4).toFixed(1)}">${Math.round(v)}°</text>`).join('');
    const traces = series.map((serie, i) => serie.length < 2 ? '' : `<path class="trace z${i + 1}" pathLength="1" d="${serie.map((p, j) => `${j ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`).join('')}"/>` +
      `<circle class="point z${i + 1}" r="4.5" cx="${X(serie[serie.length - 1][0])}" cy="${Y(serie[serie.length - 1][1])}"/>`).join('');
    const derniers = series.map((serie, i) => serie.length ? `${(zones[i] && zones[i].nom) || t('zoneN', { n: i + 1 })} ${deg(serie[serie.length - 1][1])}°` : '').filter(Boolean).join(', ');
    return `<svg viewBox="0 0 310 120" role="img" aria-label="${attr(t('instCourbe', { zones: derniers }))}">${graduations}${traces}
      <text x="34" y="116">${esc(dt < 90 ? t('ilYaS', { s: Math.round(dt) }) : t('ilYaMin', { m: Math.round(dt / 60) }))}</text><text x="306" y="116" text-anchor="end">${esc(t('maintenant'))}</text></svg>`;
  }

  // Fin : la légende suit les mesures en direct ; la courbe est redessinée de
  // loin en loin, avec ce que l'application a vu et l'historique du socle.
  let courbeFin = '';
  function peindreFin() {
    const inst = installation;
    const s = socle(inst.id);
    const e = etats[s.id] || {}, g = generaux[s.id] || {};
    const zones = e.zones || [];
    const z = zones[0] || {};
    texte($('#inst-resume'), g.soleilActif ? t('instResumeSoleil', { id: s.id })
      : t('instResume', { id: s.id, j: enHHMM(z.debutJour !== undefined ? z.debutJour : 480), n: enHHMM(z.debutNuit !== undefined ? z.debutNuit : 1200) }));
    // Le terrarium de l'espèce choisie, ses zones allumées comme elles chauffent.
    const photo = $('#inst-photo');
    peindre(photo, terrarium(especeDe(s)));
    eclairer(photo, { enLigne: e.enLigne, zones });
    const legende = zones.map((zz, i) => `<span><span class="pastille z${i + 1}" aria-hidden="true"></span>${nomZone(zz, i)} <strong>${deg(zz.temp)}°</strong></span>`).join('');
    peindre($('#inst-courbe'), `<figcaption>${legende}</figcaption>${courbeFin || `<p class="aide">${t('instCourbeVide')}</p>`}`);
    peindreNotifsInstallation();
  }

  // Appelée à l'étape « fin » seulement (et son minuteur, arrêté en la quittant).
  async function chargerCourbeFin() {
    const inst = installation;
    const s = socle(inst.id);
    const depuis = Math.floor(Date.now() / 1000) - 1800;
    let points = (await hist.lire(s.id, depuis)).concat(inst.points || []);     // lire() n'échoue jamais : [] au pire
    try { const r = await commander(s.id, 'historique', { heures: 1, max: 60 }); points = points.concat((r.points || []).filter(p => p[0] >= depuis)); } catch (err) { /* hors ligne : les points vus suffisent */ }
    if (installation !== inst || inst.pas !== 'fin') return;
    // Trois sources qui se recouvrent : un point par seconde au plus.
    let dernier = -Infinity;
    points = points.sort((a, b) => a[0] - b[0]).filter(p => {
      if (p[0] < depuis || p[0] === dernier) return false;
      dernier = p[0];
      return true;
    });
    courbeFin = courbeInstallation(points, (etats[s.id] || { zones: [] }).zones);     // un compte : rattaché, peut-être jamais vu
    peindreFin();
  }

  function peindreNotifsInstallation() {
    const b = $('#inst-notifs-btn');
    const actif = (config.serveur && config.serveur.pushActif) || (notificationsPossibles() && Notification.permission === 'granted');
    b.setAttribute('aria-pressed', String(!!actif));
    b.classList.toggle('actif', !!actif);
    texte(b, actif ? t('instAlertesActives') : t('instActiverAlertes'));
  }

  // ---- écran sans broker : bienvenue, connexion, « chez moi seulement »
  // « connexion » : identifiant et mot de passe d'un compte du serveur, et son
  // adresse seulement quand l'application n'en connaît aucun. « technique »
  // (adresse #/technique, jamais proposée aux clients) : le formulaire
  // complet, broker MQTT compris, pour le support et le développement.
  function dessinerAccueil() {
    const e = etapeAccueil;
    const b = $('#bienvenue'), c = $('#chez-moi'), f = $('#form-broker'), fc = $('#form-compte');
    if (b) b.hidden = e !== 'bienvenue';
    if (c) c.hidden = e !== 'chezMoi';
    if (f) {
      f.hidden = e !== 'connexion' && e !== 'technique';
      f.querySelectorAll('[data-technique]').forEach(x => { x.hidden = e !== 'technique'; });
      const blocUrl = $('#b-url-bloc');
      if (blocUrl) blocUrl.hidden = e === 'connexion' && !!serveurDefaut;
    }
    if (fc) fc.hidden = e !== 'compte';
    if (e === 'compte') dessinerCompte();
    doc.body.dataset.accueil = e;
    // La bienvenue montre un terrarium habité, ses deux zones allumées.
    const ill = $('#bienvenue-ill');
    if (e === 'bienvenue' && peindre(ill, terrarium('gecko-leopard'))) eclairer(ill, { enLigne: true, zones: [{ chauffe: true }, { chauffe: true }] });
    const lue = $('#bienvenue-etiquette');
    if (lue) {
      lue.hidden = !etiquetteLue && !invitationLue;
      if (etiquetteLue) texte(lue, t('etiquetteAvantServeur', { id: etiquetteLue.id }));
      else if (invitationLue) texte(lue, t('invitationAvantServeur'));
    }
  }

  // ----------------------------------------------------------------- actions
  const api = {
    // Le support demande-t-il l'accès à un socle ? (aussi toutes les 5 min)
    verifierSupport() { return verifierDemandesSupport(); },

    demarrer() {
      if (demarre) return;              // un second « load » (jsdom en envoie deux) ne rebranche rien
      appliquerTheme();
      // Étiquette scannée par l'appareil photo : l'identifiant et le code sont
      // gardés en mémoire et retirés de l'adresse aussitôt (historique, favoris,
      // capture d'écran partagée).
      const lue = lireEtiquette(location.hash);
      if (lue) {
        etiquetteLue = lue;
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* file:// */ }
      }
      // Lien de partage (F12) : gardé en mémoire, retiré de l'adresse, accepté
      // dès qu'une session sur le serveur Terrariums est ouverte.
      const inv = /^#i\/([A-Za-z0-9_-]{24})(?:\/([A-Z0-9]{24}))?$/.exec(location.hash);
      if (inv) {
        invitationLue = { code: inv[1], jeton: inv[2] || null };
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* file:// */ }
      }
      choisirLangue();
      if (!TEXTES[langue]) { chargerTextes(langue).then(() => api.demarrer()); return; }
      demarre = true;
      traduirePage();
      charger();
      brancher();
      suivreRedimensionnement();
      hist.purger();
      doc.querySelectorAll('#langue, #langue-liste').forEach(s => { /** @type {any} */ (s).value = langue; });
      enregistrerAgent();
      chargerVersion();
      if (!('BarcodeDetector' in window)) $('#btn-scan').hidden = true;
      if (verrouille) {
        // Configuration chiffrée : rien ne démarre avant le code.
        lien(t('verrouillee'), 'ko');
        montrer('verrou');
        setTimeout(() => { $('#code-verrou').focus(); }, 50);
        return;
      }
      api.lancerSession();
    },

    // Ce qui suit le chargement (ou le déverrouillage) de la configuration.
    lancerSession() {
      if (config.broker && config.broker.url) {
        // Le formulaire reste pré-rempli pour « Changer de broker ».
        $('#b-url').value = config.broker.compte ? origineServeur(config.broker.url) : config.broker.url;     // un compte : <serveur>/mqtt
        $('#b-user').value = config.broker.compte ? '' : (config.broker.user || '');
        $('#b-prefixe').value = config.broker.prefixe || 'terrarium';
        lireDerniersEtats();
        if (!client) connecter();
        routeEnCours = true;            // l'adresse de la page est lue juste après
        try { montrer('liste'); } finally { routeEnCours = false; }
        if (etiquetteLue) { const lue = etiquetteLue; etiquetteLue = null; api.nouveauSocle(lue); }
        else reprendreInstallation();
        if (vueCourante === 'liste') suivreAdresse(true);
      } else {
        lien(t('nonConnecte'), 'ko');
        chercherServeurDefaut();
        etapeAccueil = location.hash === '#/technique' ? 'technique' : 'bienvenue';
        montrer('broker');
      }
      // Raccourci du manifeste : installer un socle (scanner ouvert).
      const h = location.hash;
      if (h === '#scanner' || h === '#diagnostic') {
        try { history.replaceState(null, '', location.pathname); } catch (e) { /* file:// */ }
        if (h === '#scanner') setTimeout(() => { if (config.broker) { api.nouveauSocle(); api.scanner(); } }, 300);
      }
    },

    montrer,

    // Pour les bancs d'essai : injecte un version.json (version publiée du
    // firmware) sans passer par le réseau.
    _versionPubliee(v) { versionApp = v; peindreVersion(); },
    // Pour les bancs d'essai : vue de l'équipe (true), d'un client (false), ou
    // celle du compte (null).
    _equipe(v) { equipeForcee = v === null || v === undefined ? null : !!v; dessiner(); },
    // Pour les bancs d'essai : délais de l'assistant avant l'écran d'échec.
    _delaisInstallation(socleMs, lienMs) { delaisInstallation.socle = socleMs; delaisInstallation.lien = lienMs; },

    changerLangue(l) {
      if (l !== 'fr' && l !== 'en') return;
      try { localStorage.setItem(CLE_LANGUE, l); } catch (e) { /* stockage indisponible */ }
      location.reload();
    },

    async enregistrerBroker() {
      const url = $('#b-url').value.trim();
      // Adresse web (https://…) : celle d'un serveur Terrariums, dont les comptes
      // en libre-service prennent la main. Un broker (wss://…) n'est jamais
      // sondé en HTTP : il répondrait par une erreur CORS, ou pas du tout.
      const origine = origineServeur(url);
      if (origine && /^https?:\/\//.test(url)) {
        let i;
        try { i = await infosServeur(origine); } catch (e) { i = null; }
        if (i && i.comptes && i.comptes.email) { api.ouvrirCompte(origine, i); return; }
        if (i) $('#b-url').value = origine.replace(/^http/, 'ws') + ((i.mqtt && i.mqtt.ws) || '/mqtt');
        message(t(i ? 'serveurSansComptes' : 'serveurIntrouvable'), true);
        return;
      }
      // ws:// n'est toléré qu'en développement local : sur un vrai réseau, une
      // liaison non chiffrée exposerait les codes d'appairage en clair.
      const local = ['localhost', '127.0.0.1'].includes(location.hostname);
      if (!/^wss:\/\//.test(url) && !(local && /^ws:\/\//.test(url))) {
        message(t('wssRequis'), true);
        return;
      }
      config.broker = {
        url,
        user: $('#b-user').value.trim(),
        pass: $('#b-pass').value,
        prefixe: ($('#b-prefixe').value.trim() || 'terrarium')
      };
      config.serveur = null;          // un autre broker : le serveur est à redétecter
      sauver();
      connecter();
      montrer('liste');
      if (etiquetteLue) { const lue = etiquetteLue; etiquetteLue = null; api.nouveauSocle(lue); }
    },

    // Essai de connexion sans rien enregistrer : on sait tout de suite si
    // l'adresse et les identifiants sont bons, au lieu de le découvrir à la liste.
    testerBroker() {
      const url = $('#b-url').value.trim();
      const local = ['localhost', '127.0.0.1'].includes(location.hostname);
      if (!/^wss:\/\//.test(url) && !(local && /^ws:\/\//.test(url))) { message(t('wssRequis'), true); return; }
      message(t('testEnCours'), false, undefined, 10000);
      const debut = Date.now();
      let fini = false;
      const essai = mqtt.connect(url, optionsClient({ user: $('#b-user').value.trim(), pass: $('#b-pass').value }));
      const terminer = (ok, m) => {
        if (fini) return;
        fini = true;
        essai.end();
        message(ok ? t('testOk', { ms: Date.now() - debut }) : t('testKo', { m }), !ok);
      };
      essai.on('connect', () => terminer(true));
      essai.on('error', e => terminer(false, e.message));
      setTimeout(() => terminer(false, t('pasDeReponse')), 9000);
    },

    // ---- compte sur un serveur Terrariums ------------------------------------
    ouvrirCompte(origine, i, email = '') {
      compteEnCours = { origine, ws: origine.replace(/^http/, 'ws') + ((i.mqtt && i.mqtt.ws) || '/mqtt'), prefixe: i.prefixe || 'terrarium',
        push: !!i.push, carnet: !!(i.comptes && i.comptes.carnet), cles: !!(i.comptes && i.comptes.clesAcces) && clesAccesPossibles(), email, etape: 'email' };
      $('#c-email').value = email;
      texte($('#compte-erreur'), '');
      etapeAccueil = 'compte';
      if (vueCourante !== 'broker') montrer('broker'); else dessiner();
      $('#c-email').focus();
    },

    async compteSoumettre() {
      const c = compteEnCours;
      if (!c) { api.accueil('connexion'); return; }
      const err = $('#compte-erreur');
      texte(err, '');
      const bouton = $(`#form-compte [data-etape-compte="${c.etape}"] [type="submit"]`);
      if (bouton) bouton.disabled = true;
      try {
        if (c.etape === 'email') {
          const email = $('#c-email').value.trim().toLowerCase();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { texte(err, t('emailInvalide')); return; }
          await postServeur(c.origine, '/api/compte/code', { email });
          c.email = email;
          c.etape = 'code';
          dessinerCompte();
          $('#c-code').focus();
        } else {
          const code = $('#c-code').value.replace(/\s/g, '');
          if (!/^\d{6}$/.test(code)) { texte(err, t('code6')); return; }
          connecterCompte(await postServeur(c.origine, '/api/compte/verifier', { email: c.email, code }));
        }
      } catch (e) {
        texte(err, e.statut === 429 ? t('tropDeDemandes') : e.statut === 401 ? t('codeCompteRefuse') : e.statut === 503 ? t('serveurSansComptes') : e.message);
      } finally { if (bouton) bouton.disabled = false; }
    },

    async compteRenvoyer() {
      const c = compteEnCours;
      if (!c || !c.email) return;
      try { await postServeur(c.origine, '/api/compte/code', { email: c.email }); texte($('#compte-erreur'), ''); message(t('nouveauCodeEnvoye')); }
      catch (e) { texte($('#compte-erreur'), e.statut === 429 ? t('tropDeDemandes') : e.message); }
    },

    // Revenir au formulaire du broker : identifiant et mot de passe d'un compte
    // créé par l'administrateur du serveur.
    compteMotDePasse() {
      const c = compteEnCours;
      if (c) $('#b-url').value = c.ws;
      api.accueil('identifiants');
    },

    async cleAcces() {
      const c = compteEnCours;
      if (!c) return;
      texte($('#compte-erreur'), '');
      try {
        const o = await postServeur(c.origine, '/api/cles/options-connexion', {});
        const cred = await navigator.credentials.get({ publicKey: { challenge: deB64u(o.challenge), rpId: o.rpId, timeout: o.timeout,
          userVerification: o.userVerification, allowCredentials: [] } });
        const r = /** @type {any} */ (cred).response;
        connecterCompte(await postServeur(c.origine, '/api/cles/connexion', { defi: o.challenge, id: cred.id,
          clientDataJSON: versB64u(r.clientDataJSON), authenticatorData: versB64u(r.authenticatorData),
          signature: versB64u(r.signature), userHandle: r.userHandle ? versB64u(r.userHandle) : null }));
      } catch (e) {
        texte($('#compte-erreur'), e && e.name === 'NotAllowedError' ? t('cleAccesAnnulee') : t('cleAccesRefusee', { m: e.message }));
      }
    },

    async creerCle() {
      try { await creerCleAcces(); message(t('cleCreee')); if ($('#dlg-compte') && $('#dlg-compte').open) api.monCompte(); }
      catch (e) { message(e && e.name === 'NotAllowedError' ? t('cleAccesAnnulee') : t('cleImpossible', { m: e.message }), true); }
    },

    // La session d'un compte par e-mail a expiré (30 jours sans usage) : on
    // revient à l'écran de connexion de ce serveur, adresse déjà remplie.
    async sessionExpiree() {
      const b = config.broker;
      if (!b || !b.compte || vueCourante === 'broker') return;
      const origine = origineServeur(b.url), email = b.user;
      if (client) { client.end(true); client = null; }
      config.broker = null;
      config.serveur = null;
      sauver();
      lien(t('nonConnecte'), 'ko');
      let i;
      try { i = await infosServeur(origine); } catch (e) { i = null; }
      if (i && i.comptes && i.comptes.email) api.ouvrirCompte(origine, i, email);
      else { $('#b-url').value = origine; api.accueil('connexion'); }      // le broker d'un compte est toujours <serveur>/mqtt
      message(t('sessionExpiree'), true);
    },

    // « Mon compte » : clés d'accès, export des données, suppression, déconnexion.
    async monCompte() {
      if (!serveur.actif()) return;
      let dlg = $('#dlg-compte');
      if (!dlg) {
        dlg = doc.createElement('dialog');
        dlg.id = 'dlg-compte'; dlg.className = 'feuille';
        dlg.setAttribute('aria-labelledby', 'compte-titre-dlg');
        doc.body.appendChild(dlg);
        dlg.addEventListener('click', ev => {
          const b = /** @type {any} */ (ev.target).closest('[data-compte]');
          if (b) api.actionCompte(b.dataset.compte, b.dataset.id);
        });
      }
      let moi, cles;
      try { [moi, cles] = await Promise.all([serveur.appel('GET', '/api/moi'), serveur.appel('GET', '/api/cles').then(d => d.cles || [])]); }
      catch (e) { message(e.message, true); return; }
      const h = new URL(/** @type {string} */ (serveur.origine())).host;     // le serveur, actif ici, a une origine
      const date = d => (d ? new Date(d).toLocaleDateString(langue === 'en' ? 'en-GB' : 'fr-FR') : '');
      html(dlg, `<h2 id="compte-titre-dlg">${t('monCompte')}</h2>
        <p class="aide">${esc(t('compteSans', { e: moi.email || moi.login, h }))}</p>
        <h3 class="mt">${t('clesAcces')}</h3>
        ${cles.length ? `<ul class="liste-cles">${cles.map(c => `<li><span><b>${esc(c.nom)}</b><small class="discret">${esc(t('cleCreeeLe', { d: date(c.cree) }))}${c.vu ? ' · ' + esc(t('cleUtiliseeLe', { d: date(c.vu) })) : ''}</small></span>
          <button type="button" class="btn btn-fantome btn-petit" data-compte="retirerCle" data-id="${attr(c.id)}">${t('retirerCle')}</button></li>`).join('')}</ul>`
          : `<p class="aide">${t('aucuneCle')}</p>`}
        ${clesAccesPossibles() ? `<button type="button" class="btn btn-secondaire btn-petit" data-compte="ajouterCle">${icone('i-cadenas')}${t('ajouterCle')}</button>` : ''}
        <h3 class="mt">${t('mesDonnees')}</h3>
        <p class="aide">${t('aideExportDonnees')}</p>
        <button type="button" class="btn btn-secondaire btn-petit" data-compte="exporter">${icone('i-telecharger')}${t('exporterDonnees')}</button>
        <h3 class="mt">${t('supprimerCompte')}</h3>
        <p class="aide">${t('aideSuppression')}</p>
        <label for="compte-confirmation">${esc(t('recopierEmail', { e: moi.login }))}</label>
        <input id="compte-confirmation" autocomplete="off" autocapitalize="off" spellcheck="false">
        <button type="button" class="btn btn-danger btn-petit mt" data-compte="supprimer">${t('supprimerCompte')}</button>
        <div class="boutons fin"><button type="button" class="btn btn-secondaire" data-compte="deconnexion">${t('seDeconnecter')}</button>
          <button type="button" class="btn" data-compte="fermer">${t('fermer')}</button></div>`);
      dlg._login = moi.login;
      ouvrirDialogue(dlg);
    },

    async actionCompte(quoi, id) {
      const dlg = $('#dlg-compte');
      try {
        if (quoi === 'fermer') fermerDialogue(dlg);
        else if (quoi === 'ajouterCle') await api.creerCle();
        else if (quoi === 'retirerCle') { await serveur.appel('DELETE', '/api/cles/' + encodeURIComponent(id)); message(t('cleRetiree')); api.monCompte(); }
        else if (quoi === 'exporter') {
          const d = await serveur.appel('GET', '/api/moi/export');
          telecharger('terrariums-compte.json', JSON.stringify(d, null, 2), 'application/json');
        } else if (quoi === 'supprimer') {
          const saisi = $('#compte-confirmation').value.trim().toLowerCase();
          if (saisi !== String(dlg._login).toLowerCase()) { message(t('confirmationDifferente', { e: dlg._login }), true); return; }
          await serveur.appel('DELETE', '/api/moi', { confirmation: saisi });
          fermerDialogue(dlg);
          api.finCompte(t('compteSupprime'));
        } else if (quoi === 'deconnexion') {
          try { await serveur.appel('DELETE', '/api/session'); } catch (e) { /* session déjà close */ }
          fermerDialogue(dlg);
          api.finCompte(t('deconnecte'));
        }
      } catch (e) { message(e.message, true); }
    },

    // Après déconnexion ou suppression : retour à l'accueil, socles gardés.
    finCompte(texteMessage) {
      if (client) { client.end(true); client = null; }
      compteEnCours = null;
      chercherServeurDefaut();
      config.broker = null;
      config.serveur = null;
      sauver();
      lien(t('nonConnecte'), 'ko');
      finirInstallation();
      etapeAccueil = 'bienvenue';
      montrer('broker');
      message(texteMessage);
    },

    // ---- code de verrouillage --------------------------------------------------
    async deverrouiller() {
      const champ = $('#code-verrou'), err = $('#verrou-erreur');
      const code = champ.value.trim();
      if (!code) return;
      if (!cryptoDispo()) { texte(err, t('cryptoIndispo')); return; }
      champ.disabled = true;
      try {
        const cle = await deriverCle(code, deB64(enveloppe.sel));
        const cfg = await dechiffrerConfig(cle, enveloppe);
        cleVerrou = cle;
        config = cfg;                               // chiffrée par l'application : socles compris
        verrouille = false;
        echecsCode = 0;
        champ.value = '';
        texte(err, '');
        if (client && client.connected) {
          // L'écran d'où l'on a verrouillé : l'adresse, elle, n'a pas bougé.
          routeEnCours = true;
          try { montrer('liste'); } finally { routeEnCours = false; }
          suivreAdresse(false);
        } else api.lancerSession();
      } catch (e) {
        echecsCode++;
        // Après trois erreurs, chaque essai attend un peu plus : 2, 4, 8… s,
        // plafonné — PBKDF2 ralentit déjà, ceci décourage la force brute.
        const attente = echecsCode > 3 ? Math.min(30, 2 ** (echecsCode - 3)) : 0;
        texte(err, attente ? t('codeFauxAttente', { s: attente }) : t('codeFaux'));
        champ.value = '';
        await new Promise(r => setTimeout(r, attente * 1000));
      }
      champ.disabled = false;
      champ.focus();
    },

    async definirCode() {
      if (!cryptoDispo()) { message(t('cryptoIndispo'), true); return; }
      const code = await demanderCode();
      if (code === null) return;
      try {
        const sel = aleatoire(16);
        cleVerrou = await deriverCle(code, sel);
        enveloppe = { chiffre: true, sel: b64(sel), iv: '', donnees: '', iterations: PBKDF2_ITERATIONS };
        enveloppe = await chiffrerConfig();
        localStorage.setItem(CLE_CONFIG, JSON.stringify(enveloppe));
        message(t('codeDefini'));
      } catch (e) { enveloppe = null; cleVerrou = null; message(t('codeImpossible', { m: e.message }), true); }
      dessiner();
    },

    async retirerCode() {
      if (!await confirmer({ titre: t('retirerCodeQ'), texte: t('retirerCodeTexte'), ok: t('retirer'), danger: true })) return;
      enveloppe = null; cleVerrou = null;
      sauver();
      message(t('codeRetire'));
      dessiner();
    },

    verrouillerMaintenant() { verrouiller(); },

    // ---- réglages de l'application -------------------------------------------
    reglagesApp(page) {
      const p = PAGES_REGLAGES.includes(page) ? page : 'menu';
      const avant = vueCourante === 'reglages' ? pageReglages : null;
      // Ouverts depuis un terrarium (aide, exports, copie des réglages) : le retour y ramènera.
      if (!avant) origineReglages = vueCourante === 'socle' ? ecranCourant(p) : null;
      if (p === 'exports' && avant !== 'exports') { exMail.charge = false; exMail.erreur = ''; }
      if (p === 'partage' && avant !== 'partage') { pa.acces = {}; pa.lien = null; }
      if (p === 'transfert' && avant !== 'transfert') tr.erreurs = {};     // page rouverte : les lectures ratées sont retentées
      pageReglages = p;
      montrer('reglages');
      // Retour au menu : le focus revient sur la ligne d'où l'on venait.
      const ligne = avant && avant !== 'menu' && p === 'menu' ? $(`#reglages [data-page="${avant}"]`) : null;
      const cible = ligne || (avant !== p ? $('#titre-reglages') : null);
      if (cible) cible.focus();
    },
    theme(v) {
      try { if (v === 'clair' || v === 'sombre') localStorage.setItem(CLE_THEME, v); else localStorage.removeItem(CLE_THEME); } catch (e) { /* stockage indisponible */ }
      appliquerTheme();
      doc.querySelectorAll('#reglages [data-action="theme"]').forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute('data-theme') === themeChoisi())));
      dessiner();
    },
    vueCompacte(oui) {
      try { if (oui) localStorage.setItem(CLE_COMPACTE, '1'); else localStorage.removeItem(CLE_COMPACTE); } catch (e) { /* stockage indisponible */ }
      dessiner();
    },
    renommerSocle(id, nom) {                    // le champ du nom d'un socle de la liste
      const s = socle(id);
      const v = nom.trim().slice(0, 40);
      if (v && v !== s.nom) { s.nom = v; sauver(); }
      dessiner();
    },
    deplacerSocle(id, sens) {
      deplacerSocle(id, sens);
      dessiner();
      // Le focus suit le socle déplacé ; au bout de la liste, il passe sur l'autre flèche.
      const b = $(`#reglages [data-action="${sens < 0 ? 'orgMonter' : 'orgDescendre'}"][data-id="${id}"]`);
      const repli = $(`#reglages [data-action="${sens < 0 ? 'orgDescendre' : 'orgMonter'}"][data-id="${id}"]`);
      const cible = b && !b.disabled ? b : repli;
      if (cible) cible.focus();
    },
    nouveauGroupe() {
      const gs = groupesConfig();
      let n = gs.length + 1;
      while (gs.includes(t('orgGroupeN', { n }))) n++;
      config.groupes = [...gs, t('orgGroupeN', { n })];
      sauver();
      dessiner();
      const champs = doc.querySelectorAll('#reglages .champ-groupe');
      const c = /** @type {any} */ (champs[champs.length - 1]);
      if (c) { c.focus(); c.select(); }
    },
    renommerGroupe(ancien, nom) {
      const gs = groupesConfig(), i = gs.indexOf(ancien);
      const v = nom.trim().slice(0, 40);
      if (i < 0 || !v || v === ancien) { dessiner(); return; }
      if (gs.includes(v)) { message(t('orgGroupeExiste'), true); dessiner(); return; }
      gs[i] = v;
      config.groupes = gs;
      config.socles.forEach(s => { if (s.groupe === ancien) s.groupe = v; });
      sauver();
      dessiner();
    },
    supprimerGroupe(g) {
      if (config.socles.some(s => groupeDe(s) === g)) return;
      config.groupes = groupesConfig().filter(x => x !== g);
      sauver();
      dessiner();
    },

    changerVerrouMin(v) {
      try { localStorage.setItem(CLE_VERROU_MIN, String(parseInt(v, 10) || 0)); } catch (e) { /* stockage indisponible */ }
    },

    // Code oublié : il n'existe aucun moyen de le retrouver, c'est le principe.
    // On repart de zéro ; les codes d'appairage sont sur les socles.
    async effacerTout() {
      if (!await confirmer({ titre: t('effacerToutQ'), texte: t('effacerToutTexte'), ok: t('effacerTout'), danger: true })) return;
      try { [CLE_CONFIG, CLE_INSTALLATION, CLE_DERNIER].forEach(k => localStorage.removeItem(k)); } catch (e) { /* stockage indisponible */ }
      await hist.toutEffacer();
      location.reload();
    },

    async activerPush() {
      try { await serveur.activerPush(); message(t('pushActive')); dessiner(); }
      catch (e) { message(t('pushRefuse', { m: e.message }), true); }
    },

    async revendiquer(id) {
      const s = socle(id);
      if (!s || !serveur.actif()) return;
      try { await serveur.revendiquer(id, s.jeton); abonner(s); commander(id, 'etat').catch(() => {}); message(t('socleRattache')); }
      catch (e) { message(t('rattachementRefuse', { m: e.message }), true); }
    },

    async oublierBroker() {
      if (!await confirmer({ titre: t('oublierBrokerQ'), texte: t('oublierBrokerTexte'), ok: t('oublier'), danger: true })) return;
      config.broker = null;
      config.serveur = null;
      sauver();
      if (client) { client.end(true); client = null; }
      lien(t('nonConnecte'), 'ko');
      finirInstallation();
      etapeAccueil = 'connexion';
      montrer('broker');
    },

    ajouterSocle() {
      const id = normaliserId($('#a-id').value);
      const jeton = $('#a-jeton').value.trim().replace(/[\s-]/g, '').toUpperCase();
      const nom = $('#a-nom').value.trim();
      if (!id) { message(t('idManquant'), true); return; }
      if (!ID_VALIDE.test(id)) { message(t('idInvalide'), true); return; }
      if (jeton.length !== 24) { message(t('jeton24'), true); return; }
      const assistant = !!installation && vueCourante === 'installation';
      if (assistant && installation.id === id && socle(id)) {
        // Retour arrière dans l'assistant : le même socle, code peut-être corrigé.
        const deja = socle(id);
        if (deja.jeton !== jeton) { deja.jeton = jeton; sauver(); installation.verifie = false; }
        instAller('reseau');
        return;
      }
      if (socle(id)) { message(t('dejaEnregistre'), true); return; }

      const s = { id, jeton, nom: nom || id };
      config.socles.push(s);
      sauver();
      if (assistant) {
        // L'assistant vérifie lui-même le code, une fois le socle en ligne :
        // un socle neuf n'a pas encore de Wi-Fi, il ne répondrait pas ici.
        Object.assign(installation, { id, vu: false, verifie: false });
        abonner(s);
        instAller('reseau');
        return;
      }
      if (serveur.actif()) {
        // Le broker n'accepte l'abonnement qu'une fois le socle rattaché au compte.
        serveur.revendiquer(id, jeton).then(() => { abonner(s); commander(id, 'etat').catch(() => {}); message(t('socleRattache')); })
          .catch(e => message(t('rattachementRefuse', { m: e.message }), true, { libelle: t('reessayer'), faire: () => api.revendiquer(id) }));
      }
      abonner(s);
      const etat = commander(id, 'etat');
      etat.catch(() => {});
      ['#a-id', '#a-jeton', '#a-nom'].forEach(sel => { $(sel).value = ''; });
      message(t('socleAjoute'));
      // Avec un serveur, c'est le rattachement qui vérifie le code, auprès du socle.
      if (!serveur.actif()) verifierCode(s, etat);
      dessiner();
    },

    // Retrait immédiat, annulable pendant quelques secondes : pas de question
    // préalable, le geste se défait au lieu de se confirmer.
    retirerSocle() {
      const id = socleOuvert;
      const s = socle(id);
      if (!id || !s) return;
      const index = config.socles.indexOf(s);
      const sauvegarde = { etat: etats[id], alertes: alertesVues[id] };
      oublierSocle(id);
      socleOuvert = null;
      montrer('liste');
      majBadge();
      message(t('socleRetire'), false, { libelle: t('annuler'), faire: () => {
        if (socle(id)) return;
        config.socles.splice(Math.min(index, config.socles.length), 0, s);
        sauver();
        if (sauvegarde.etat) etats[id] = sauvegarde.etat;
        if (sauvegarde.alertes) alertesVues[id] = sauvegarde.alertes;
        abonner(s);
        commander(id, 'etat').catch(() => {});
        dessiner();
      } }, 7000);
    },

    ouvrir(id) {
      socleOuvert = id;
      panneauActif = 'etat';
      origineFeuille = null;
      clearTimeout(minuteurCible);
      $('#detail').dataset.socle = '';          // ossature reconstruite à chaque ouverture
      montrer('socle');
      const titre = $('#detail h2');
      if (titre) titre.focus();
      commander(id, 'etat').catch(() => {});
    },

    // Change de panneau et charge ce qui lui manque. Rien n'est demandé au socle
    // avant d'en avoir besoin : chaque requête traverse le broker, et un socle
    // hors ligne ne répondra de toute façon pas.
    /** @param {string} nom @param {boolean} [remplacer] d'un onglet à l'autre : rien ne s'empile */
    panneau(nom, remplacer) {
      if (nom !== 'etat' && nom !== 'zone' && !PANNEAUX.includes(nom)) return;     // une rubrique qui n'existe plus (lien, banc d'essai)
      const avant = panneauActif;
      // Une feuille ouverte d'ailleurs que de son parent (les vacances depuis
      // l'accueil, les réglages d'une zone depuis son écran) : la flèche de
      // retour y ramènera. Pas quand c'est l'adresse qui mène ici (retour du
      // téléphone, rechargement) : son historique dit déjà où retourner.
      origineFeuille = routeEnCours || avant === nom || avant === (SOUS_PANNEAUX[nom] || 'etat') ? null : ecranCourant(nom);
      panneauActif = nom;
      dessiner();
      noterAdresse(remplacer);
      const id = socleOuvert;
      if (!id) return;
      // Retour à l'accueil : le focus revient là d'où l'on venait (la tuile
      // d'une zone, la pilule des vacances), à défaut sur le nom du terrarium.
      if (nom === 'etat') {
        const b = $(avant === 'zone' ? `#detail .zone-accueil[data-z="${zoneOuverte}"]` : `#detail .accueil [data-nom="${avant}"]`) || $('#detail h2');
        if (b) b.focus();
        return;
      }
      doc.documentElement.scrollTop = 0;
      const titre = $('#titre-feuille');
      // Retour d'une sous-feuille : le focus revient sur la ligne qui l'ouvrait.
      const ligne = SOUS_PANNEAUX[avant] === nom ? $(`#detail .feuille-panneau [data-action="panneau"][data-nom="${avant}"]`) : null;
      if (ligne) ligne.focus(); else if (titre) titre.focus();
      if (['programme', 'plages'].includes(nom)) chargerProgramme(id, nom === 'plages' && avant !== nom);
      if (nom === 'courbes' && !courbes[id]) api.courbes(24);
      if (nom === 'alertes') chargerReseau(id);
      if (nom === 'journal') chargerJournal(id);
      if ((['general', 'programme', 'securite'].includes(nom) && !generaux[id]) || (['plages', 'vacances'].includes(nom) && avant !== nom))
        commander(id, 'globaux').then(r => { generaux[id] = r; dessiner(); }).catch(() => {});
      if (nom === 'general' && !stats[id]) commander(id, 'stats').then(r => { stats[id] = r; dessiner(); }).catch(() => {});
      if (nom === 'maj' && !majAutos[id] && etats[id] && etats[id].sante && etats[id].sante.majAuto)
        commander(id, 'majauto').then(r => { majAutos[id] = r.majAuto; dessiner(); }).catch(() => {});
    },

    // Un onglet du terrarium. « Accueil » remonte ; depuis l'accueil, un onglet
    // s'empile (le retour du téléphone ramène à l'accueil) ; d'un onglet à
    // l'autre, il remplace l'entrée courante.
    onglet(nom) {
      if (nom === panneauActif) return;
      if (nom === 'etat') remonter(); else api.panneau(nom, panneauActif !== 'etat');
    },

    // L'animal d'un terrarium : gardé sur cet appareil, il choisit la photo et
    // les températures proposées.
    espece(k) {
      socle(socleOuvert).espece = k;
      sauver();
      dessiner();
    },
    // Les températures proposées pour l'espèce, envoyées à chaque zone connue
    // après confirmation. Avec des plages horaires, ce sont elles qui décident.
    async appliquerEspece() {
      const id = socleOuvert, esp = ESPECES[especeDe(socle(id))], zones = etats[id].zones;
      if (plagesActives(id)) { message(t('ciblePlagesMessage')); return; }
      const connues = [0, 1].filter(i => zones[i]);
      const lignes = connues.map(i => t('espZone', { z: zones[i].nom || t('zoneN', { n: i + 1 }), j: deg(esp.jour[i]), n: deg(esp.nuit[i]) }));
      if (!await confirmer({ titre: t('espAppliquerTitre'), texte: lignes.join(' ') + ' ' + t('espAppliquerTexte'), ok: t('espAppliquerOk') })) return;
      for (const i of connues) {
        if (!await envoyer(id, 'zone', { z: i, jour: esp.jour[i], nuit: esp.nuit[i] })) return;
      }
      commander(id, 'etat').catch(() => {});
    },

    // L'écran d'une zone : un cadran pour ce qu'il fait, une carte pour la cible.
    zone(i) {
      zoneOuverte = i;
      periodeChoisie = null;
      api.panneau('zone');
    },
    periode(p) { periodeChoisie = p; dessiner(); },

    // « Réessayer » de la carte hors ligne : une demande d'état, et la
    // carte dit ce qu'il en est (le socle revenu, elle disparaît d'elle-même).
    async reessayerSocle() {
      const id = socleOuvert;
      if (!id || (essaisSocle[id] && essaisSocle[id].enCours)) return;
      /** @type {{enCours: boolean, dernier?: number}} */
      const essai = essaisSocle[id] = { enCours: true };
      invalider();
      try { await commander(id, 'etat'); } catch (e) { /* toujours muet */ }
      essai.enCours = false; essai.dernier = Date.now();
      invalider();
    },

    // Chevrons ‹ › : 0,5 °C par appui, envoyé une seconde après le dernier.
    cible(pas) {
      const id = socleOuvert, e = etats[id] || {}, i = zoneOuverte, z = (e.zones || [])[i];
      if (!z) return;
      if (lectureSeule(socle(id))) { message(t('lectureSeuleErreur')); return; }
      if (plagesActives(id)) { message(t('ciblePlagesMessage')); return; }
      const per = periodeAffichee(z, e);
      const champ = /** @type {any} */ ($('#' + (per === 'jour' ? 'j' : 'n') + i));
      if (!champ) return;
      const actuel = champ.value !== '' ? nombre(champ.value) : z[per];
      champ.value = String(Math.min(45, Math.max(10, Math.round((actuel + pas) * 2) / 2)));
      if (navigator.vibrate) navigator.vibrate(8);
      dessiner();
      clearTimeout(minuteurCible);
      minuteurCible = setTimeout(() => {
        const j = /** @type {any} */ ($('#j' + i)), n = /** @type {any} */ ($('#n' + i));
        const params = { z: i };
        if (j && j.value !== '') params.jour = nombre(j.value);
        if (n && n.value !== '') params.nuit = nombre(n.value);
        commander(id, 'zone', params).then(() => {
          if (params.jour !== undefined) z.jour = params.jour;
          if (params.nuit !== undefined) z.nuit = params.nuit;
          message(t('reglagesEnregistres'));
          commander(id, 'etat').catch(() => {});
        }, err => message(err.message, true)).finally(() => {
          [j, n].forEach(el => { if (el) el.value = ''; });
          dessiner();
        });
      }, 1000);
    },

    montrerAjout() { api.nouveauSocle(); },

    // Ouvre l'assistant d'installation ; avec une étiquette déjà lue, l'étape
    // de saisie arrive remplie.
    nouveauSocle(lue) {
      if (lue && socle(lue.id)) { message(t('dejaEnregistre')); api.ouvrir(lue.id); return; }
      installation = { pas: 'scan', id: null, debut: Date.now() };
      $('#a-id').value = lue ? lue.id : ''; $('#a-jeton').value = lue ? lue.jeton : ''; $('#a-nom').value = '';
      const bandeau = $('#inst-lue');
      if (bandeau) { bandeau.hidden = !lue; if (lue) texte(bandeau, t('etiquetteLue', { id: lue.id })); }
      // Étiquette déjà lue : rien à recopier, seulement à confirmer.
      texte(doc.querySelector('[data-pas="reference"] .titre-ecran'), t(lue ? 'instRefLueTitre' : 'instRefTitre'));
      texte(doc.querySelector('[data-pas="reference"] .chapeau'), t(lue ? 'instRefLueTexte' : 'instRefTexte'));
      instAller(lue ? 'reference' : 'scan');
    },

    async accueil(etape) {
      // Retour depuis la connexion par e-mail : à l'accueil quand le serveur est
      // celui de l'application, sinon à son adresse.
      if (etape === 'retourCompte') { compteEnCours = null; etape = serveurDefaut ? 'bienvenue' : 'connexion'; }
      // « Se connecter » : avec un serveur connu, droit à son compte (e-mail et
      // code, clé d'accès) ; un serveur sans comptes par e-mail demande
      // l'identifiant et le mot de passe, son adresse déjà remplie.
      // Après une session ouverte au démarrage (rechargement), la détection n'a pas encore eu lieu.
      if (etape === 'connexion') chercherServeurDefaut();
      if (etape === 'connexion' && !serveurDefaut && detectionServeur) await detectionServeur;   // appui avant la fin de la détection
      if (etape === 'connexion' && serveurDefaut) {
        let i;
        try { i = await infosServeur(serveurDefaut); } catch (e) { i = null; }
        if (i && i.comptes && i.comptes.email) { api.ouvrirCompte(serveurDefaut, i); return; }
        $('#b-url').value = i ? serveurDefaut.replace(/^http/, 'ws') + ((i.mqtt && i.mqtt.ws) || '/mqtt') : serveurDefaut;
      }
      // « identifiants » : identifiant et mot de passe d'un compte du serveur, sans repasser par l'e-mail.
      if (etape === 'identifiants') etape = 'connexion';
      etapeAccueil = ['bienvenue', 'connexion', 'technique', 'chezMoi'].includes(etape) || (etape === 'compte' && compteEnCours) ? etape : 'bienvenue';
      if (vueCourante !== 'broker') montrer('broker'); else dessiner();
      const cible = etapeAccueil === 'technique' || (etapeAccueil === 'connexion' && !serveurDefaut) ? $('#b-url')
        : etapeAccueil === 'connexion' ? $('#b-user') : doc.querySelector(etapeAccueil === 'chezMoi' ? '#chez-moi h2' : '#bienvenue h2');
      if (cible) cible.focus();
    },

    instPas(pas) {
      if (!installation) return;
      if (pas === 'reglages' && installation.pas === 'reseau' && !etatSuivi().pret) return;
      instAller(pas);
    },

    instRetour() {
      const inst = installation;
      if (!inst) { montrer('liste'); return; }
      const precedent = { reference: scanPossible() ? 'scan' : null, reseau: 'reference', echec: 'reseau', reglages: 'reseau', fin: 'reglages' }[inst.pas];
      if (!precedent) { api.instQuitter(); return; }
      const s = inst.id && socle(inst.id);
      if (precedent === 'reference' && s) { $('#a-id').value = s.id; $('#a-jeton').value = s.jeton; }
      instAller(precedent);
    },

    instQuitter() { finirInstallation(); montrer('liste'); },

    instPlusTard() { finirInstallation(); montrer('liste'); message(t('instPlusTard')); },

    async instReglages() {
      try { await enregistrerReglagesInstallation(); }
      catch (e) { if (e.message !== 'saisie') message(e.delai ? t('instHorsLigne') : e.message, true); return; }
      instAller('fin');
    },

    async instNotifs() {
      if (serveur.actif() && config.serveur.push && !config.serveur.pushActif) await api.activerPush();
      else await api.activerNotifications();
      peindreNotifsInstallation();
    },

    instVoir() {
      const id = installation && installation.id;
      finirInstallation();
      if (id && socle(id)) api.ouvrir(id); else montrer('liste');
    },

    async courbes(heures) {
      const id = socleOuvert;
      if (!id) return;
      zooms[id] = null;
      courbes[id] = { heures, chargement: true, points: (courbes[id] || {}).points };
      dessiner();
      // Jusqu'à 24 h : le socle seul, précis. Au-delà : ses points plus ceux que
      // l'application a enregistrés, fusionnés par minute.
      const socleSeul = heures <= 24 || !hist.disponible();
      let points = [], erreur = null;
      try {
        const r = await commander(id, 'historique', { heures: Math.min(heures, 400), max: socleSeul ? 120 : 200 });
        points = r.points || [];
      } catch (e) {
        erreur = e.message;
      }
      if (!socleSeul) {
        const locaux = await hist.lire(id, Math.floor(Date.now() / 1000) - heures * 3600);
        points = fusionner(points, locaux, 600);
        if (points.length) erreur = null;
      }
      // Le serveur a tout vu, application fermée comprise : ses points
      // comblent les trous, au pas adapté à la fenêtre, avec la part de chauffe
      // et les alertes de chaque minute ; et ce qui s'est passé (coupures,
      // redémarrages, défauts, commandes, notifications).
      let evenements = [];
      if (serveur.actif()) {
        const maintenant = Math.floor(Date.now() / 1000);
        const [distants, evts] = await Promise.all([
          serveur.historique(id, maintenant - heures * 3600, maintenant, Math.max(60, Math.round(heures * 3600 / 600)), true).catch(() => []),
          serveur.evenements(id, maintenant - heures * 3600).catch(() => [])]);
        if (distants.length) { points = fusionner(distants, points, 600); erreur = null; }
        evenements = evts;
      }
      if (socleOuvert !== id || !courbes[id] || courbes[id].heures !== heures) return;   // l'utilisateur a changé d'avis
      courbes[id] = erreur ? { heures, points: [], erreur, evenements } : { heures, points, evenements };
      dessiner();
    },

    exporterCsv() {
      const id = socleOuvert;
      const points = pointsVisibles(id);
      if (!id || !points.length) return;
      const s = socle(id);                       // le socle ouvert
      const f = v => (v === null || v === undefined) ? '' : (v / 100).toFixed(2);
      const lignes = ['epoch,date,zone1_temp,zone1_consigne,zone2_temp,zone2_consigne'];
      points.forEach(q => {
        const d = new Date(q[0] * 1000);
        const date = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') +
          ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
        lignes.push([q[0], date, f(q[1]), f(q[2]), f(q[3]), f(q[4])].join(','));
      });
      telecharger(`courbes-${String(s.nom || id).replace(/[^\w-]+/g, '_')}-${courbes[id].heures}h.csv`,
                  lignes.join('\n') + '\n', 'text/csv;charset=utf-8');
    },

    // La période affichée (zoom compris), à la minute, telle que le serveur l'a gardée.
    async exporterMinute() {
      const id = socleOuvert;
      const f = fenetreCourbes(id);
      if (!id || !f) return;
      const s = socle(id);                       // le socle ouvert
      const csv = await serveur.exporter(id, f.debut, f.fin);
      const jour = sec => new Date(sec * 1000).toISOString().slice(0, 10);
      telecharger(`historique-${String(s.nom || id).replace(/[^\w-]+/g, '_')}-${jour(f.debut)}-${jour(f.fin)}.csv`, csv, 'text/csv;charset=utf-8');
    },
    // Envoyer la période affichée au support : une demande qui la porte, ouverte d'un geste dans la console.
    async envoyerPeriode() {
      const id = socleOuvert;
      const f = fenetreCourbes(id);
      if (!id || !f) return;
      const quand = sec => new Date(sec * 1000).toLocaleString(langue === 'en' ? 'en-GB' : 'fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      if (!await confirmer({ titre: t('envoyerPeriodeTitre'), texte: t('envoyerPeriodeTexte', { de: quand(f.debut), a: quand(f.fin) }), ok: t('envoyerPeriode') })) return;
      const pts = pointsVisibles(id);
      // Les noms des zones sont dans l'état du socle (la configuration n'en a pas) :
      // la demande disait toujours « Zone 1 », « Zone 2 ».
      const zs = (etats[id] || { zones: [] }).zones;
      const zones = [0, 1].map(z => {
        const v = pts.map(q => q[1 + 2 * z]).filter(x => x !== null && x !== undefined);
        const nom = (zs[z] && zs[z].nom) || t('zoneN', { n: z + 1 });
        return v.length ? t('periodeZone', { z: nom, min: decimal(Math.min(...v) / 100), max: decimal(Math.max(...v) / 100) }) : '';
      }).join('');
      await serveur.appel('POST', '/api/support/demandes', { socle: id, texte: t('periodeTexte', { de: quand(f.debut), a: quand(f.fin), z: zones }), periode: { de: f.debut, a: f.fin } });
      message(t('periodeEnvoyee'));
    },

    async activerNotifications() {
      if (!notificationsPossibles()) { message(t(surIosHorsEcranAccueil() ? 'notifIos' : 'notifsIndispoPage'), true); return; }
      try {
        const r = await Notification.requestPermission();
        message(r === 'granted' ? t('notifsActivees') : t('notifsRefusees'), r !== 'granted');
      } catch (e) { message(t('notifsIndispo2', { m: e.message }), true); }
      dessiner();
    },

    async effacerHistorique() {
      if (!await confirmer({ titre: t('effacerHistQ'), texte: t('effacerHistTexte'), ok: t('effacer'), danger: true })) return;
      try {
        await commander(socleOuvert, 'effacer-historique');
        hist.effacer(socleOuvert);
        delete courbes[socleOuvert];
        zooms[socleOuvert] = null;
        message(t('histEfface'));
        dessiner();
      } catch (e) { message(e.message, true); }
    },

    // Mise à jour tirée par le socle (release GitHub). La réponse arrive tout de
    // suite ; la progression suit sur le sujet « maj », puis le socle redémarre
    // et sa santé dit si l'image a été validée.
    async mettreAJour(version) {
      if (!version) return;
      // C'est le firmware en place qui télécharge : avant la 3.5.0, il coupait
      // le chauffage pendant tout le flux.
      const vu = etats[socleOuvert] || {};
      const actuelle = vu.version || '';
      const texte = t(compareVersions(actuelle, '3.5.0') >= 0 ? 'majTexte' : 'majTexteAncien');
      if (!await confirmer({ titre: t('majQ', { v: version }), texte, ok: t('majOk') })) return;
      const e = etats[socleOuvert] || (etats[socleOuvert] = { enLigne: false, zones: [] });
      try {
        await commander(socleOuvert, 'maj', { version });
        e.majEnCours = { etat: 'telechargement', pct: 0 };
        message(t('majLancee'));
        dessiner();
      } catch (err) { message(t('majRefusee', { m: err.message }), true); }
    },

    // Mises à jour automatiques : activer ou couper, plage, puis l'état relu.
    async reglerMajAuto() {
      const id = socleOuvert;
      const el = n => /** @type {HTMLInputElement|null} */ (doc.getElementById(n));
      // Le formulaire n'a de bouton Enregistrer qu'avec ses champs (le détail lu).
      const debut = depuisHHMM(el('mjD').value), fin = depuisHHMM(el('mjF').value);
      if (debut === null || fin === null || debut === fin) { message(t('majPlageInvalide'), true); return; }
      try {
        const g = await commander(id, 'globaux', { majAuto: el('mjA').checked, majPlageDebut: debut, majPlageFin: fin });
        generaux[id] = g;
        const r = await commander(id, 'majauto');
        majAutos[id] = r.majAuto;
        message(t('majAutoEnregistre'));
        dessiner();
      } catch (e) { message(e.message, true); }
    },
    async majAutoOp(op, jours) {
      const id = socleOuvert;
      try {
        const r = await commander(id, 'majauto', op === 'reporter' ? { op, jours } : { op });
        majAutos[id] = r.majAuto;
        message(t(op === 'verifier' ? 'majAutoVerifMsg' : (jours ? 'majAutoReporteMsg' : 'majAutoReportAnnule')));
        dessiner();
        // La lecture du manifeste se fait au tour de boucle suivant : on relit l'état ensuite.
        if (op === 'verifier') setTimeout(() => commander(id, 'majauto').then(x => { majAutos[id] = x.majAuto; dessiner(); }).catch(() => {}), 8000);
      } catch (e) { message(e.message, true); }
    },

    async redemarrer() {
      if (!await confirmer({ titre: t('redemarrerQ'), texte: t('redemarrerTexte'), ok: t('redemarrer') })) return;
      api.action('redemarrer');
    },

    // Enregistre TOUS les réglages d'une zone d'un coup. Les champs laissés
    // vides ne sont pas envoyés : « vide » veut dire « inchangé », jamais zéro.
    async reglerZoneComplet(i) {
      const params = { z: i };
      const nom = /** @type {HTMLInputElement|null} */ (doc.getElementById('N' + i));
      if (nom && nom.value.trim()) params.nom = nom.value.trim();
      const champs = { j: 'jour', n: 'nuit', R: 'rampe', m: 'max', o: 'offset' };
      for (const [id, cle] of Object.entries(champs)) {
        const v = champNombre(id + i);
        if (v !== undefined) params[cle] = cle === 'rampe' ? Math.round(v) : v;
      }
      for (const [id, cle] of [['H', 'debutJour'], ['K', 'debutNuit']]) {
        const el = /** @type {HTMLInputElement|null} */ (doc.getElementById(id + i));
        if (!el || el.value.trim() === '') continue;
        const m = depuisHHMM(el.value);
        if (m === null) { message(t('horaireInvalide', { v: el.value }), true); return; }
        params[cle] = m;
      }
      const id = socleOuvert;
      if (await envoyer(id, 'zone', params, { formulaire: formulaireDe('zone-complet', i) })) commander(id, 'etat').catch(() => {});
    },

    async reglerGeneraux() {
      const params = {};
      for (const [id, cle] of [['gSD', 'saisonDelta']]) {
        const v = champNombre(id);
        if (v !== undefined) params[cle] = v;
      }
      for (const [id, cle] of [['gS1', 'saisonDescenteJ'], ['gS2', 'saisonPlateauJ'], ['gS3', 'saisonRemonteeJ']]) {
        const v = champNombre(id);
        if (v !== undefined) params[cle] = Math.round(v);
      }
      const sa = /** @type {HTMLInputElement|null} */ (doc.getElementById('gSA'));
      if (sa) params.saisonActive = !!sa.checked;
      // Firmware 3.5 (protocole 4) : chaque champ n'est lu que s'il est affiché.
      const el = id => /** @type {any} */ (doc.getElementById(id));
      for (const [id, cle] of [['gLat', 'latitude'], ['gLon', 'longitude']]) {
        const v = champNombre(id);
        if (v !== undefined) params[cle] = v;
      }
      const dec = champNombre('gSDec');
      if (dec !== undefined) params.soleilDecalageMin = Math.round(dec);
      const heure = el('gRH') ? depuisHHMM(el('gRH').value) : null;
      if (heure !== null) params.rapportMinutes = heure;
      for (const [id, cle] of [['gEN', 'ecranNuit'], ['gZP', 'zonePrioritaire']]) if (el(id)) params[cle] = +el(id).value;
      for (const [id, cle] of [['gLE', 'ledEteinte'], ['gRA', 'rapportActif'], ['gSO', 'soleilActif']]) if (el(id)) params[cle] = !!el(id).checked;
      const id = socleOuvert;
      const r = await envoyer(id, 'globaux', params, { formulaire: formulaireDe('generaux'), succes: x => t('enregistreZones', { n: x.zonesSimultanees }) });
      if (r) { generaux[id] = r; dessiner(); }
    },

    async reglerZone(i) {
      const params = { z: i };
      const jour = champNombre('j' + i), nuit = champNombre('n' + i);
      if (jour !== undefined) params.jour = jour;
      if (nuit !== undefined) params.nuit = nuit;
      await envoyer(socleOuvert, 'zone', params, { formulaire: formulaireDe('zone', i) });
    },

    async action(nom, params) {
      const id = socleOuvert;
      const r = await envoyer(id, nom, params, { succes: x => (x.zonesSimultanees ? t('enregistreZones', { n: x.zonesSimultanees }) : t('commandeAcceptee')) });
      if (r) setTimeout(() => commander(id, 'etat').catch(() => {}), 800);
    },

    // ---- installation de l'application -------------------------------------
    async installer() {
      if (!evenementInstall) { message(t('installIos')); return; }
      try { evenementInstall.prompt(); await evenementInstall.userChoice; } catch (e) { /* refusé */ }
      evenementInstall = null;
      doc.querySelectorAll('[data-action="installer"]').forEach((/** @type {any} */ b) => { b.hidden = true; });
    },

    // Lecture du QR code collé sous le socle (ou affiché sur son écran), quand
    // le navigateur sait le faire.
    async scanner() {
      if (!('BarcodeDetector' in window) || !navigator.mediaDevices) {
        message(t('qrIndispo'), true); return;
      }
      let dlg = $('#scan');
      if (!dlg) {
        dlg = doc.createElement('dialog');
        dlg.id = 'scan'; dlg.className = 'scan';
        html(dlg, `<video playsinline muted autoplay></video>
          <p class="aide mt">${t('viserQr')}</p>
          <button type="button" class="btn btn-secondaire btn-plein mt" data-action="fermerScan">${t('cancel')}</button>`);
        dlg.addEventListener('close', fermerScanner);
        doc.body.appendChild(dlg);
      }
      try {
        fluxCamera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        const video = dlg.querySelector('video');
        video.srcObject = fluxCamera;
        dlg.showModal();
        await video.play();
        const Detecteur = /** @type {any} */ (window).BarcodeDetector;
        const detecteur = new Detecteur({ formats: ['qr_code'] });
        const fin = Date.now() + 30000;
        const boucle = async () => {
          if (!fluxCamera) return;
          if (Date.now() > fin) { fermerScanner(); message(t('aucunQr'), true); return; }
          const codes = await detecteur.detect(video).catch(() => []);
          if (codes.length) {
            fermerScanner();
            // Écran du socle (terrarium:<id>:<code>, en majuscules : QR
            // alphanumérique, plus petit ; l'identifiant retrouve sa casse) ou
            // étiquette imprimée (adresse de l'application, #a/<id>/<code>).
            const lue = lireEtiquette(codes[0].rawValue || '');
            if (!lue) { message(t('qrNonReconnu'), true); return; }
            message(t('codeLu'));
            if (vueCourante === 'installation') { $('#a-id').value = lue.id; $('#a-jeton').value = lue.jeton; api.ajouterSocle(); }
            else if (config.broker) api.nouveauSocle(lue);
            else { etiquetteLue = lue; dessiner(); }
            return;
          }
          requestAnimationFrame(boucle);
        };
        boucle();
      } catch (e) {
        fermerScanner();
        message(t('cameraIndispo', { m: e.message }), true);
      }
    }
  };

  return api;
})();

window.addEventListener('load', () => App.demarrer());
