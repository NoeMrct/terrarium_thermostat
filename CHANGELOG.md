# Journal des versions

Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le
numéro de version suit [SemVer](https://semver.org/lang/fr/). Le numéro est
celui du firmware (`FW_VERSION`) ; l'application est publiée en continu et
affiche le commit dont elle est issue.

## [Non publié]

Application, site de marque et firmware (carte chauffage v1.5) ; le protocole ne change pas.

### Ajouté
- **Firmware, carte chauffage v1.5** : le brochage de la carte est celui du firmware (tapis sur
  RX2 et TX2, sondes sur D4, écran sur D21 et D22), documenté dans le `README.md`. Les sorties de
  réserve 3 et 4 (D25, D26) sont tenues à l'arrêt dès le démarrage.
- **Firmware, écran branché avec SDA et SCL croisés** : le socle essaie les deux sens au démarrage,
  affiche quand même, et le note au journal.
- **Site de marque, la page de réservation du socle** (`site/`, décision `0016`) : une page qui
  présente le socle et demande un e-mail pour réserver une place dans la première série, sans
  paiement. Mêmes couleurs et mêmes polices que l'application, aucune ressource tierce, ni
  cookie ni mesure d'audience ; elle se lit sans script. **Elle n'est pas sur exotic-world.fr** :
  tant que le formulaire n'est pas branché, c'est une démonstration qui n'envoie rien, le dit en
  pied de page et porte `noindex`. Un second site Netlify la publie telle quelle à son adresse en
  .netlify.app (`EXOTIC_SITE=demonstration`, posé par `site/netlify.toml`) ;
  `outils/construire-site.js` refuse de construire la vraie production sans adresse de
  réservation ou avec le compteur d'exemple. Référencement : titre et
  description, adresse canonique, aperçu de partage, données structurées (organisation, site,
  page, questions ; le produit quand il aura un prix), `robots.txt` et `sitemap.xml`. `npm test` la vérifie
  (`test-site.js`) ; `test-site-navigateur.js` l'ouvre dans Chromium et y passe axe-core.
- **Application, un terrarium par animal** : dans **Réglages**, la rubrique **Nom et animal**
  demande qui vit dans le terrarium — gecko léopard, python royal, pogona, gecko à crête, serpent
  des blés, ou un autre animal. La photo du terrarium devient celle de son milieu, et
  l'application propose des températures de départ, point chaud puis zone fraîche : 32° et 26°
  le jour, 26° et 22° la nuit pour le gecko léopard ; 32° et 27°, 26° et 23° pour le python
  royal ; 36° et 27°, 22° et 20° pour le pogona ; 26° et 22°, 20° et 18° pour le gecko à crête ;
  29° et 24°, 20° et 18° pour le serpent des blés. « Appliquer ces températures » les envoie au
  socle après confirmation ; à l'installation, choisir l'animal remplit la grille des réglages
  de départ, qui reste modifiable. Ce ne sont que des repères : rien n'est changé sans qu'on le
  demande. L'animal est gardé sur l'appareil, pas dans le socle ni sur le serveur.

### Modifié
- **Application, « Se connecter » sans attente** : l'application contacte le serveur dès
  l'écran d'accueil, au lieu d'attendre l'appui. Sur app.exotic-world.fr, ce premier contact
  avec api.exotic-world.fr prenait 2,5 s (ouverture de la connexion, mesurée le 13 décembre),
  pendant lesquelles le bouton ne montrait rien ; la réponse est ensuite gardée cinq minutes.
  Et tout bouton dont l'action attend le serveur ou le socle (connexion, code reçu par e-mail,
  clé d'accès, enregistrement des réglages, déverrouillage…) affiche un anneau qui tourne dès
  150 ms d'attente : l'appui est vu tout de suite.
- **Application redessinée, design « Vivant »** (d'après les maquettes de décembre, décision
  `0015`) : fond sauge, cartes blanches très arrondies, vert forêt pour les commandes, titres et
  grands chiffres en Manrope (licence OFL, hébergée avec l'application), texte en Inter ; orange
  et bleu toujours réservés aux deux zones, thème sombre automatique conservé. **Le terrarium
  n'est plus dessiné : c'est une photo**, un rendu 3D réaliste par animal, de jour en clair et de
  nuit en sombre, avec une lueur orange ou bleue sous la zone qui chauffe. L'accueil d'un
  terrarium le montre en grand sous une ligne d'état (« Tout va bien · jour jusqu'à 20:00 »),
  puis les deux zones et trois raccourcis : **Entretien** (un tiroir propose 15 minutes, 30
  minutes ou 1 heure ; **Reprendre** relance avant), **Vacances** et **Aide**. Un défaut
  s'affiche en carte en haut de l'accueil, avec son conseil et « Lever les défauts ». La liste
  montre chaque terrarium avec sa vignette et son animal ; « Ajouter un socle » passe sous la
  liste. L'installation, l'atelier, la console et l'aide prennent les mêmes couleurs.
- **Application, quatre onglets en bas de l'écran** : **Accueil**, **Courbes**, **Horaires**
  (l'ancienne rubrique Programmation) et **Réglages**, qui réunit les rubriques Nom et animal,
  Températures, Sécurité, Alertes, Journal, Appareil, Service et Mises à jour. Le nom du
  terrarium, en haut de l'accueil, ramène à la liste. Socle hors ligne, les onglets et rubriques
  qui ont besoin de lui sont grisés et disent pourquoi ; les courbes, les alertes, le service et
  « Nom et animal » restent ouverts.
- **Application, la flèche ramène d'où l'on vient** : une feuille ouverte d'ailleurs que de son
  onglet y retourne (les vacances ouvertes depuis l'accueil reviennent à l'accueil, les
  températures ouvertes depuis une zone à cette zone), et les réglages de l'application ouverts
  depuis un terrarium reviennent à ce terrarium. Avant, la flèche menait toujours à l'écran
  parent. Son libellé dit où elle mène : « Retour aux réglages », « Retour aux horaires », ou
  simplement « Retour ». Après un rechargement ou depuis un lien, elle mène au parent, comme
  avant.
- **Application, poids** : le démarrage passe de 108,6 à 113,5 Ko publiés ; le premier
  chargement de 156,9 à 186,3 Ko, dont 24,5 Ko pour Manrope, téléchargée une fois. Les photos
  (61 à 68 Ko en clair, 25 à 29 Ko en sombre, 5 à 13 Ko la vignette) ne sont téléchargées que
  pour les animaux affichés, puis gardées pour le hors-ligne.

### Corrigé
- **Firmware, écran absent enfin détecté** : le socle le croyait toujours présent, et le test usine
  répondait « mire affichée » sans écran. Il interroge maintenant l'écran : débranché, le test usine
  échoue sur cet organe, et la santé du socle le dit absent.

## [3.6.0] — 2026-12-12

Résumé : température tenue plus précisément, à ±0,5 °C de la consigne ; l'écran reste allumé le jour.

Firmware 3.6.0 (`FW_VERSION`), protocole 4 inchangé : une application ou un
serveur d'avant ignorent ce qu'il ajoute.

### Ajouté
- **Firmware, régulation par modèle de la plaque** (3.6.0) : l'exigence est chiffrée, **95 % du
  temps à ±0,5 °C de la consigne et 1 °C de dépassement au plus**, et vérifiée à chaque commit.
  Un estimateur (filtre de Kalman) suit la température de la plaque en avance sur la sonde et les
  pertes du moment ; la plaque suit une trajectoire d'approche qui ralentit à l'arrivée ; la
  chauffe est dosée par périodes de 2 s, avec une intégrale lente qui ne gonfle jamais quand la
  chauffe ne peut plus suivre, et un garde-fou qui coupe dès 0,4 °C d'avance sur la consigne.
  Chaque impulsion est coupée à l'heure par une minuterie, même boucle retenue. Remplace le
  régulateur PI, ses créneaux de 30 s et l'autotune par relais.
- **Firmware, apprentissage de la plaque** (3.6.0) : à la première montée en température, chaque
  zone mesure la vitesse de chauffe de son tapis et le retard de sa sonde par quelques impulsions
  dosées (~5 min) ; plaque lourde, elle écoute la montée. Le modèle est gardé en mémoire (clé
  `mp<zone>`) ; `apprendre <z>` le refait (`autotune <z>` aussi, même action « autotune » sur le
  canal de commande), `plaque <z> [oublier]` le montre ou l'efface. Sondes inversées détectées
  pendant les impulsions. État publié : `plaque` dans l'état de chaque zone.
- **Banc de précision** (`make precision`, dans `make test`, la couverture et les sanitizers) :
  des centaines de terrariums tirés au hasard (tapis, plaques, substrats, pertes, sondes, pièce),
  démarrage, nuits et matins, échelons, porte ouverte, animal ; échoue si un seul tient moins de
  95 % du temps à ±0,5 °C ou dépasse de plus de 1 °C. Pire cas relevé sur 5 000 zones : 96,7 %,
  +0,75 °C.
- **Serveur, Suivi et Atelier jugés comme le banc** : le bilan du Suivi exige 95 % du temps à
  ±0,5 °C (±1 °C en détail) et 1 °C de dépassement au plus, et compte à part le temps « sous la
  consigne, tapis à fond » (puissance qui manque, ≤ 1 %) ; le rapport de rodage met à part
  montées, descentes, pièce plus chaude et tapis à fond, et échoue sur une zone chauffée sans
  chauffer (tapis alimenté à tort, zone voisine) ou un tapis à fond qui ne tient pas. Seuils du
  rodage par défaut : ±0,5 °C, 95 %, 1 °C (un poste resté sur les anciens défauts y passe).
- **Atelier, rapport de rodage détaillé** (comme le tableau de bord tiré du CSV d'un socle) :
  courbe minute par minute qu'on zoome (molette, glisser, double-clic, 24 h / 6 h / 1 h) et qu'on
  lit au survol ou au clavier (valeurs exactes, état de la minute, événements), bande de
  tolérance, état de chaque minute de chaque zone et part de chauffe ; **points à vérifier
  datés** (grave, à surveiller, pour information), filtrables, qui amènent la courbe à leur
  moment ; **paliers en régime** (tenue, écart moyen, biais, écart-type, extrêmes, chauffe) ;
  **montées et descentes** (arrivée, retard sur la rampe, vitesse, dépassement) ; **plaque
  apprise comparée au lot** (vitesse de chauffe, retard de la sonde, pente à l'essai, chauffe en
  régime) ; exports JSON et CSV. Le serveur refait l'analyse à la demande
  (`GET /api/atelier/socles/<id>/rodage`, `lib/rodage.js`) ; la fiche n'en garde que la synthèse,
  la plaque et le compte des points.
- **Firmware, plaque publiée** (3.6.0) : `plaque_gain` (°C/min à pleine puissance) et
  `plaque_retard` (s) dans l'état MQTT de chaque zone, republiés dès qu'un apprentissage les
  change.
- **Serveur, plusieurs noms** : `installer.sh` accepte `--alias` (autres noms servis comme le
  domaine, en HTTPS et en MQTT 8883, sous un seul certificat), `--origines` (origines autorisées en
  plus de l'application), `--rp-id` (domaine des clés d'accès) et `--expediteur` (adresse
  d'expédition des e-mails) ; tout est retenu dans `/opt/terrarium/parametres`.
  `essai-bout-en-bout.sh` essaie aussi chaque alias.
- `app/.well-known/security.txt` (RFC 9116) : signaler une faille à security@exotic-world.fr.
- **Firmware, mouchard du chien de garde** (3.6.0) : l'étape où en est la boucle (connexion MQTT,
  envoi HTTP, page locale, mise à jour…), la durée de marche, l'heure et la mémoire la plus basse
  sont tenues dans la mémoire RTC, qui survit à un watchdog ou à une panique. Après un
  redémarrage anormal, la santé dit ce que faisait le socle (`avantRedemarrage`), le journal
  aussi, et les **cinq derniers plantages** restent en flash (heure, durée de marche, étape,
  cause, coredump résumé) : action `plantages` (lecture seule), console série `plantages`, fiche
  de la console.
- **Firmware, coupure de courant datée** (3.6.0) : du dernier point d'historique (à la minute
  près) au démarrage, avec sa cause (alimentation coupée, chute de tension), au journal et dans
  la santé pendant 24 h (`coupure`) ; le serveur la place sur la frise et sur la courbe, même
  s'il ne l'apprend qu'au retour du réseau.
- **Firmware, point minute plus riche** (3.6.0) : la part de la minute où chaque tapis était
  alimenté est gardée dans l'historique du socle ; `historique` avec `"colonnes":"toutes"` rend
  demande, défaut et part de chauffe de chaque zone (le serveur s'en sert pour rapatrier) ; le
  CSV de la page locale y gagne les défauts et la part de chauffe (en fin de ligne).
- **Firmware, journal gardé hors ligne** (3.6.0, suivi rapproché) : 48 lignes en attente au lieu
  de 20, publiées au retour du réseau.
- **Serveur, historique complet de chaque socle** : le point minute garde, en plus de la
  température et de la consigne de chaque zone, la demande du régulateur, la **part de la
  minute où le tapis était alimenté**, l'alerte (défaut, trop chaud, dérive), le signal Wi-Fi,
  la mémoire libre et la durée de marche. Les cinq premières colonnes n'ont pas changé. Au-delà
  d'une minute, un point par tranche (moyennes, l'alerte la plus grave). Exports **CSV** (tableur
  français) et **NDJSON** de toute une période, sans plafond ; la réponse JSON dit quand elle
  est tronquée. Les jours passés sont compressés.
- **Serveur et console, chronologie complète d'un socle** : tout ce que le serveur sait de lui,
  sans plafond — ce qu'il a vécu, **chaque commande reçue** (qui, signée ou non, acceptée,
  refusée et pourquoi, ou restée sans réponse), ce qui a sonné chez ses propriétaires, les
  gestes du client, du support et du serveur, les messages et notes des demandes, son dossier
  de fabrication. Filtres par source, recherche dans tout le contenu (sans accents), pages
  « Plus ancien », chaque ligne lisible en JSON, export NDJSON. Remplace la frise (400 lignes)
  dans la fiche du socle ; les repères de la courbe viennent de la chronologie de la période.
- **Serveur et console, alertes de tendance** : ce qui glisse avant de tomber en panne (tapis
  qu'il faut alimenter de plus en plus, consigne de moins en moins tenue, signal qui baisse,
  mémoire qui fuit, hors ligne, défauts, dérives, plantages ou chutes de tension à répétition),
  à « À regarder » et dans la fiche du socle.
- **Console, tableau de bord** : place libre du disque (alerte sous 10 % ou 1 Go), courbes de
  la flotte sur 30 jours (une photo par heure), mises à jour version par version (validées,
  échecs, retours arrière, par socle), et **recherche dans tout l'historique** de tous les
  socles. Filtres, recherches et onglet gardés le temps de l'onglet du navigateur.
- **Console et Atelier reliés** : la fiche d'un socle résume ce que l'atelier sait de lui
  (étape, lot, contrôles, rodage et verdict, contrôle de sortie, dossier) avec un lien vers la
  page Atelier ; la page Atelier ouvre la fiche du socle dans la console
  (`/console/#socle=terra…`).
- **Application, historique complet** (comptes reliés au serveur) : la courbe montre, sous les
  températures, quand chaque tapis était alimenté et les alertes, avec un repère pour chaque
  coupure, redémarrage ou défaut ; « Ce qui s'est passé » les raconte en phrases (commandes
  comprises : par vous, un autre compte ou le support, et ce que le socle a répondu) ;
  **export CSV à la minute** de la période affichée ; **« Envoyer cette période au support »**
  ouvre une demande qui la porte (la console l'affiche d'un geste sur la courbe du socle).
  L'API des propriétaires garde ses cinq colonnes d'avant, les quatorze sur demande
  (`colonnes=toutes`) : une application encore en cache trace toujours juste.
- **Console, comparer et rejouer** : sur la courbe d'un socle, la même durée juste avant, une
  semaine plus tôt ou un autre socle en pointillés (valeurs comparées dans la bulle) ; « Rejouer
  la période » fait avancer le curseur seul, la bulle disant chaque instant.
- **Console, fiche imprimable** : la fiche seule, telle qu'affichée, en PDF ou sur papier.
- **Serveur, plantages archivés** : relus au socle une minute après chaque redémarrage (et à
  chaque lecture depuis la console), chacun entre une fois à la chronologie, daté de son dernier
  signe de vie : rien ne se perd quand le socle en garde de plus récents.
- **Console, « Tout exporter »** : un fichier NDJSON avec la fiche, la santé, toute la
  chronologie, chaque minute de l'historique depuis la première, la fiche, le dossier et le
  rapport de rodage de l'atelier. Aucun secret ; comptes des clients pseudonymisés ; noté au
  journal d'audit.
- **Serveur, rapatriement** : au retour d'un socle (Wi-Fi perdu, box redémarrée, serveur
  arrêté), le serveur lui redemande les minutes qu'il n'a pas reçues — le socle en garde
  quatorze jours — et les range à leur place, sans jamais remplacer un point qu'il avait. Ce
  qui reste vide, c'est que le socle était éteint. À la demande depuis la console.
- **Serveur, flotte relue au redémarrage** : dernière santé, statut et état des zones gardés
  sur le disque ; un socle qui a redémarré pendant l'arrêt du serveur se voit quand même. Le
  redémarrage est daté de l'instant où le socle a démarré ; une coupure de courant datée par le
  socle a sa ligne à la frise.
- **Serveur, coffre des secrets** : mot de passe de la page locale, code d'appairage et Wi-Fi
  d'installation versés par le poste de montage, chiffrés, relus par l'équipe depuis n'importe
  quel poste ou depuis la console (chaque lecture au journal d'audit), effacés à l'expédition
  chez un client sauf pour un prototype de l'équipe marqué « garder ».
- **Console, historique d'un socle** : d'une heure à un an ou entre deux dates ; axes en heures
  et en degrés, consignes en pointillés, rubans de chauffe, alertes, trous laissés vides avec
  leur durée, repères des événements (redémarrage, défaut, hors ligne, mise à jour, coupure) ;
  au survol ou au clavier, l'heure et les valeurs exactes de chaque minute ; signal, mémoire et
  durée de marche au fil du temps ; CSV et NDJSON de la période ; « Rapatrier l'historique du
  socle ». La courbe de l'onglet Suivi se lit aussi au survol et au clavier.
- **Console, dernier plantage en clair** : tâche, adresse, cause (en mots), pile, et la commande
  `addr2line` qui nomme les fonctions en cause.
- **Atelier, rodage jugé sur les mesures** : relié au serveur, le rodage se conclut aussi sur
  ce que le serveur a gardé à la minute — consigne tenue (±1 °C au moins 90 % du temps une fois
  atteinte), dépassement (1,5 °C au plus), montée (90 min au plus), mesures reçues (95 % du
  rodage), seuils réglables. La fiche montre en direct la courbe du rodage et le rapport
  chiffré par zone (montée, tenue, dépassements, températures, chauffe, alertes ; mesures,
  redémarrages, absences, coupures, signal, mémoire), gardé dans la fiche après le verdict. Le
  suivi rapproché (firmware 3.6) court pendant le rodage et se coupe au verdict.
- **Atelier, coffre des secrets** : code d'appairage, mot de passe de la page locale et du Wi-Fi
  d'installation versés au coffre du serveur ; un autre poste reprend le code (vérifié par le
  socle) ou les mots de passe de l'étiquette sans repasser par l'USB ; effacés à l'expédition,
  gardés pour un prototype de l'équipe.
- **Atelier, retrouver n'importe quel socle** : recherche par référence, lot, opérateur ou
  raison, tous lots et états ; filtres comptés ; qualité du lot (étapes, pentes de chauffe,
  tenue au rodage) ; fil du banc sur 24 h.
- **Atelier, dossier de fabrication sans plafond** : le serveur garde chaque ligne du journal,
  chaque incident et chaque changement d'étape de chaque socle (la fiche n'en garde que 200) ;
  « Dossier de fabrication (JSON) » depuis la fiche ; « Registre complet (JSON) » de tout
  l'atelier.
- **Atelier, essai de chauffe « banc » et verdict chiffré** (firmware 3.6.0) : l'atelier lance
  `essai` avec `"banc":true`, qui ne regarde ni l'heure ni la consigne du moment (le soir, la
  consigne de nuit d'une zone fraîche refusait l'essai) et s'arrête par sécurité à +5 °C du
  départ. Le socle rend son verdict en nombres (`bilan` : départ, hausse, durée, pente, réaction
  de l'autre sonde) ; l'atelier les garde dans la fiche, écrit son propre texte, refuse une zone
  sous la **pente minimale** réglée, et signale un socle nettement plus lent ou plus rapide que
  le reste de son lot. Console série : `essai <zone> banc`.
- **Atelier, contrôles avant le 12 V** : fusible, bilames, thermofusibles, masse en étoile,
  5,00 V, borniers, court-circuit, à cocher à l'étape 2 avant que rien ne s'identifie ; l'heure
  et l'opérateur (réglage « Opérateur ») entrent dans la fiche. Un socle repris déjà monté en est
  dispensé.
- **Atelier, « Tout couper »** : dans la fiche et en tête du banc, arrête l'essai et
  l'identification en cours et suspend la chauffe quatre heures ; « Rétablir la chauffe » la
  rend à la régulation.
- **Atelier, contrôle de sortie** avant l'étiquette : aucun défaut, pas de chauffe suspendue,
  consignes et alimentation d'usine, mises à jour automatiques actives, accès support fermé,
  page locale protégée. Un écart retient l'étiquette ; « Remettre d'usine et préparer » corrige
  ce qui se corrige d'ici.
- **Atelier, étiquette du client** : marque et produit, « Scannez pour installer », référence et
  code, **Wi-Fi d'installation en QR** (mot de passe tiré à l'étape 1 et donné au socle : le
  téléphone rejoint le réseau sans rien recopier), page locale, adresse d'aide. Deux exemplaires
  (sous le socle, sur la boîte), chacun sur sa page à la taille du rouleau, ou sur une feuille A4 ;
  plaque signalétique en option (fabricant, alimentation, numéro de série).
- **Atelier, redémarrage vu tout de suite** : un socle en rodage dont la durée de marche est plus
  courte que le rodage a redémarré, que la page l'ait vu passer ou non ; c'est dit à la première
  santé reçue.
- **Atelier, socles déjà en ligne sur le 12 V repris sans USB** : un socle déjà réglé (monté ici
  ou ailleurs, réparé, de retour, resté à l'étape 1 d'un second passage) rejoint le serveur dès
  qu'on rebranche son 12 V. La page le détecte (« 1 socle en ligne sur le 12 V, hors du banc »,
  bouton « Socles en ligne (12 V) ») et « Tester sans USB » le met sur le banc aux essais de
  chauffe, puis au rodage — aux sondes d'abord si une zone n'a pas de mesure ; ses sondes déjà
  liées sont relevées dans le socle. Le code d'appairage, s'il n'est pas sur le poste, se tape
  une fois (étiquette, ou lien du QR) et **le socle le vérifie** (lecture signée, jamais en
  clair, jamais au serveur) ; sans lui, le rodage seul peut partir. À la fin, un socle qui était
  en service repart tel quel (« Contrôle terminé » : rien ne lui est envoyé, il garde son
  Wi-Fi). Un socle en service chez soi s'écarte de la liste, sur ce poste.
- **Atelier, retours en arrière sans USB** : « Refaire les essais de chauffe » depuis le rodage
  ou depuis un socle prêt pas encore préparé pour l'expédition ; « Revoir les sondes (étape 2) »
  depuis les essais.
- **Serveur, `GET /api/atelier/en-ligne`** (administrateurs et rôle atelier) : les socles en
  ligne que l'atelier peut reprendre — ceux que personne ne possède et ceux du compte qui
  demande, jamais ceux des clients ; un socle expédié n'est rendu qu'à un administrateur. La
  reprise d'un socle expédié entre au journal d'audit (`atelier.reprendre`).
- `outils/test-atelier-serveur.js` (CI) : la page Atelier dans un vrai Chromium, servie d'une
  autre origine que le serveur comme en production, face au vrai serveur et à un socle simulé.
- **Suivi complet d'un prototype** (`docs/suivi-prototype.md`) : pour juger un socle au bout d'un
  mois, tout ce qu'il échange avec le serveur est gardé en JSON — relevés, états, santé, journal,
  alertes, commandes reçues, liaison —, lisible en direct, résumé chaque jour, jugé par un bilan.
  - *Firmware 3.6.0*, **suivi rapproché** (action `suivi`, console série `suivi 5 35`) : un relevé
    complet toutes les 1 à 300 secondes sur `<base>/suivi` (températures au centième, mesure
    brute, consigne, demande, charge, intégrale, biais, signal, mémoire, tour de boucle), chaque
    ligne du journal sur `<base>/journal`, chaque alerte sur `<base>/alerte`. Réglage gardé en
    mémoire, échéance de 1 à 400 jours, code d'appairage exigé. La santé gagne `cpt`
    (reconnexions et secondes sans Wi-Fi ni broker, lectures de sonde invalides, plus long tour
    de boucle), `epoch` et `suivi`.
  - *Serveur* (`lib/suivi.js`) : enregistrement d'un socle suivi (une entrée par ligne, un
    fichier par jour, compressé après deux jours ; aucun code, signature ni mot de passe gardé),
    statistiques par jour (tenue de la consigne hors transitions, dépassement, chauffe, présence,
    redémarrages, compteurs), moyennes à la minute, bilan de contrôles chiffrés avec leurs
    seuils, export JSON de la période, flux d'événements. Routes `/api/admin/suivi…`,
    administrateurs et rôle support, chaque geste au journal d'audit. Un socle qui passe en suivi
    rapproché est suivi d'office (`SUIVI_AUTO=0` pour l'empêcher).
  - *Console*, rubrique **Suivi** : valeurs du moment, courbes de 15 minutes à 30 jours (en
    direct jusqu'à une heure) avec les rubans de chauffe, compte du jour, bilan, fil des
    événements, export. Depuis la fiche d'un socle : « Suivre ce socle ».
  - *Atelier*, étape 5 : « Activer le suivi rapproché » (5 secondes, 45 jours) pour un prototype
    encore en ligne sur le banc.
  - *Application*, onglet Service : carte « Suivi rapproché », que le propriétaire active pour 7
    ou 35 jours et coupe quand il veut (dépannage difficile, bêta-test).
- **Atelier, barres de progression partout** : installation du firmware (phase, part écrite,
  octets et temps restant), vérifications de la console (durée habituelle de chacune), arrivée du
  socle sur le banc, identification d'une sonde (ce que la sonde serrée a pris, sur 1 °C), essai
  de chauffe (ce que la zone a gagné, sur la hausse annoncée par le socle), rodage. Une attente
  plus longue que d'habitude le dit, avec la piste à suivre.
- **Atelier, passer le rodage** : un bouton à l'étape 4, et un réglage « Passer le rodage » qui
  envoie chaque socle à l'étiquette après ses essais ; noté au journal et au registre.
- **Atelier, lever les défauts** à l'étape 3 (action `reset`, signée) : un défaut survit au
  redémarrage du socle, il fallait la console USB pour le lever.
- **Serveur, couverture des tests exigée à 100 %** : `npm run couverture` (c8) mesure les lignes,
  les fonctions et les branches de `serveur.js` et de `lib/` ; la vérification continue échoue
  dès qu'une seule n'est pas parcourue par un test.
- **Serveur, `SMTP_CA`** : l'autorité d'un relais SMTP à certificat privé, acceptée en plus de
  celles du système ; **`FICHIER_ENV`** désigne un autre fichier de configuration que
  `serveur/.env`.
- **Mot de passe de la page locale remis à distance** (firmware 3.6.0, action `motdepasse-local`,
  signée) : le socle en tire un nouveau, ferme les sessions ouvertes sur sa page et note au
  journal qui l'a changé. La réponse passe par un sujet que lisent aussi les invités : le mot de
  passe n'y circule que masqué pour la clé qui a signé (HMAC-SHA256 et un sel tiré par le socle,
  décrit dans `PROTOCOLE.md`). Console, accès support ouvert : « Nouveau mot de passe de la page
  locale », montré une fois à l'équipe, et gardé au coffre pour un prototype marqué « garder »
  (jamais pour un socle de client).
- **Console, suivi imprimable** : « Imprimer le suivi (ou PDF) » sous le bilan d'un socle suivi
  (courbes, compte du jour et bilan tels qu'affichés), comme la fiche d'un socle.
- **Serveur, droits par rôle sur les écrans de l'historique** réunis dans un seul test
  (`test/droits-ecrans.test.js`) : administration, support, atelier, jeton en lecture seule,
  client et anonyme, route par route. Les mesures exportées en CSV ou en NDJSON par l'équipe ou
  par un jeton entrent au journal d'audit (« Mesures exportées »), comme les autres exports.

### Modifié
- **Firmware, image plus légère de 107 Ko** (3.6.0) : 1 503 744 octets au lieu de 1 610 544, soit
  85 % de l'emplacement d'application au lieu de 91 %. Les exceptions C++, que rien n'utilisait, ne
  sont plus compilées (`build_opt.h`, que le cœur ESP32 lit à côté du croquis : 96 Ko), et
  ArduinoOTA n'est plus liée dans une image qui exige des images signées, où elle n'était jamais
  démarrée (11 Ko). Aucun changement de comportement. L'image tient de nouveau dans les
  emplacements de 1,5 Mo des socles flashés avant la 3.4 (95,6 %). `outils/poids-firmware.js` dit
  ce qui pèse dans l'image, la CI l'affiche (décision `0014`).
- **Écran allumé le jour** (3.6.0) : plus de veille au bout de dix minutes ; la nuit, le réglage
  « Écran la nuit » décide (éteint : il se rallume seul au matin). Contre le marquage de la dalle,
  luminosité réduite une minute après le dernier appui et image décalée d'un pixel toutes les
  trois minutes. La veille de jour reste possible (`ecran <min>`) mais vaut « jamais » d'origine ;
  un socle mis à jour la perd (révision des réglages globaux), une sauvegarde d'avant la 3.6 aussi.
- **Bande et gain intégral** (3.6.0) : sans effet, retirés de la page locale et de l'application ;
  encore acceptés par l'action `zone` et la console (qui le dit). « Autotune » devient
  « Réapprendre la plaque » partout.
- **Mises à jour automatiques** : seul un apprentissage en cours les retient (un apprentissage
  fini ou abandonné les bloquait jusqu'au redémarrage suivant).
- **Adresses définitives (exotic-world.fr)** : l'application et l'atelier sur
  https://app.exotic-world.fr (l'ancienne adresse Netlify y renvoie, les étiquettes déjà
  imprimées aussi), le serveur sur https://api.exotic-world.fr. Les socles déjà réglés sur
  exotic-world.duckdns.org y restent servis, sous le même certificat. Les clés d'accès se lient
  à exotic-world.fr, les mêmes dans l'application et la console : celles créées avant ne
  marchent plus, on se reconnecte par code puis on en crée une. Mentions légales et
  confidentialité : nouvelle adresse du serveur et contact@exotic-world.fr ; `SECURITY.md` :
  security@exotic-world.fr. La surveillance vise api.exotic-world.fr et vérifie aussi le MQTT
  de l'ancien nom.
- **Atelier, installation du firmware dans la fiche, en français** : le moteur d'ESP Web Tools
  (copie vérifiée, inchangée) écrit la carte sans ouvrir sa fenêtre en anglais. Une carte vierge
  est effacée d'abord, un socle identifié garde ses réglages et son code d'appairage. Une
  installation muette s'abandonne d'un bouton ; après un échec, la fenêtre reste proposée en
  secours. `verifier-installateur.js` contrôle que ce dont l'atelier se sert existe dans la
  copie, et `test-installation.js` le fait tourner dans un vrai Chromium.
- **Atelier, fiche stable** : la fiche se redessine à chaque mesure ; les volets ouverts (journal,
  auto-test), le focus et le défilement ne bougent plus (la page remontait en haut).
- **Atelier, « — » au lieu de 0 °C** pour une zone sans mesure (le socle publie 0 avec un défaut
  SONDE), et la piste du câblage à l'étape 3.
- **Application, installation d'un socle** : quand le socle n'est pas encore en
  ligne, la dernière piste ne renvoie plus à l'onglet Réseau de sa page locale
  (réservé à l'équipe depuis 3.5.2) : le serveur est réglé à l'atelier, et le
  client est orienté vers l'Aide de l'application.
- Documentation, câblage des grilles : les fils de commande des MOSFET vont sur les bornes RX2
  (GPIO16, zone 1) et TX2 (GPIO17, zone 2) de la carte, qui n'a pas de borne « D16 » ni « D17 ».
  `README.md`, `INSTALLATION.md`, `docs/atelier.md` et `docs/depannage.md` le disent, avec la
  panne « aucun tapis ne chauffe » d'un socle câblé sur D25 et D26 d'après un ancien schéma.
- **Firmware, couverture des bancs à 100 % exigée par la CI** : chaque module compilable sur PC
  (régulation, canal de commande, réglages, mises à jour, suivi, traces, QR, soleil…) à 100 % des
  régions, fonctions, lignes et branches, en-têtes compris (clang et llvm-cov, `make couverture`,
  nouveau banc `make recoins`). La partie qui ne tourne que sur l'ESP32 (réseau, écran, stockage,
  sondes, tâches…) ne se compile pas sur PC : hors mesure.
- **Couverture à 100 % exigée par la CI pour le code qui tourne dans un navigateur**
  (application, atelier, console d'administration, scripts des pages du socle) : lignes,
  fonctions et branches, mesurées dans Node et dans Chromium, là où les bancs tournent (jobs
  `reseau` et `serveur`), additionnées dans le job `couverture`. Les recoins (jsdom) tournent
  désormais en CI (`npm run recoins`, `npm run recoins:console`). Délibérément hors mesure : la
  copie d'ESP Web Tools, la démonstration construite depuis l'application, les outils de test.
- **Serveur, sauvegarde qui ne grossit plus avec l'historique, et restauration essayée** :
  chaque jour passé de l'historique et du suivi n'est archivé qu'une fois (archives `jours-…`,
  400 jours), le reste chaque nuit (archives `etat-…`, 14 jours) ; chaque archive est relue,
  et chaque dimanche une restauration complète est essayée à côté et comparée aux données
  (`restaurer.sh`, le même script qu'une vraie restauration). Le bilan est au tableau de la
  console ; « À regarder » dit une nuit manquée, une copie dans le bucket ratée ou un essai en
  échec. Dans le bucket, deux règles de cycle de vie (`etat-` 30 jours, `jours-` 400 jours).
- **Jetons d'API en lecture seule** (console, onglet « Comptes d'appareil ») : pour un tableau de
  bord, une domotique ou un script, l'état de la flotte, les mesures à la minute et ce que chaque
  socle a vécu, sans donnée personnelle (propriétaires comptés, chronologie du socle et du serveur
  seulement) ni secret, sans rien pouvoir changer. Montrés une fois, gardés en empreinte, avec une
  échéance si l'on veut ; dernier usage et nombre d'appels dans la console ; création et retrait au
  journal d'audit. L'API qu'ils lisent est décrite dans `docs/api.md`, avec un exemple pour Home
  Assistant.
- **Serveur surveillé lui-même** : `GET /api/sante` donne le nom des problèmes du serveur (disque,
  sauvegarde), 503 si l'un est urgent ; le workflow « Surveillance du serveur » le vérifie toutes
  les 30 minutes et prévient par e-mail.
- **Serveur, canal de commande réservé** : le broker ne relaie plus le sujet `cmd` aux comptes
  utilisateurs, même abonnés à `#` (ni l'application ni l'atelier ne le lisaient). Il porte, à
  l'ouverture d'un accès support, la clé de session en clair : un invité en lecture seule pouvait
  la lire (sans pouvoir s'en servir pour commander, le broker refusant ses commandes signées).
- Firmware : le code défensif que la couverture a montré inatteignable est retiré (attente entre
  deux tapis jamais lue, gardes redondantes) ou remplacé par une vérification à la compilation
  (deux zones, un tapis par zone).
- **Application, textes et styles morts retirés** : 62 textes que plus rien n'affichait (ancien
  onglet Consommation, anciens onglets État et Réglages, anciennes actions d'entretien…), en
  français et en anglais, 7 traductions de la page d'accueil sans élément à traduire, et les
  règles CSS qui ne s'appliquaient plus à rien (Consommation, cadre du rodage, compteur des
  rubriques de la console). Les recoins le gardent à zéro : `textes.test.js` refuse un texte que
  rien n'affiche, `styles.test.js` une classe que rien n'emploie.
- **Firmware, accesseurs jamais appelés retirés** : `Reseau::mqttConnecte()`,
  `Reseau::nomHote()`, `Affichage::appairageEnCours()` et
  `Sondes::dernierResultatIdentification()`. Rien ne change à l'exécution.
- **Application, ni jargon ni vouvoiement côté client** : « broker », « firmware » et « dBm »
  ne s'affichent plus à un client (il lit serveur, socle, version, signal Wi-Fi, identifiants
  de connexion) ; l'envoi d'une période au support et le journal (« par toi ») tutoient ;
  l'effacement complet renvoie à l'étiquette du socle plutôt qu'à une commande série. Ce que
  voit l'équipe ne change pas. En anglais de même.
- **Console d'administration, tutoiement partout** : « Tes sessions ont été fermées », badge
  « toi » sur son propre compte, comme le reste de la console.
- **Documentation d'installation des outils** : `npm ci` plutôt que `npm install`, qui pouvait
  prendre des versions plus récentes que celles de `package-lock.json`.
- **Croquis renommé `exotic-world.ino`** (le projet porte le nom de la marque) : le dossier du
  dépôt doit s'appeler pareil, Arduino l'exige
  (`git clone https://github.com/NoeMrct/terrarium_thermostat exotic-world`). Les workflows
  compilent dans `build/exotic-world/`. Ne changent pas : le dépôt GitHub, les adresses des
  mises à jour, les noms des fichiers publiés (`terrarium-X.Y.Z-firmware.bin`) et le nom de
  projet que les socles en service vérifient (`MAJAUTO_PROJET`).
- **Firmware rangé dans `src/`** (décision 0013) : les 52 modules quittent la racine, où ne
  restent que le croquis, `partitions.csv`, la documentation d'entrée et les réglages des outils.
  Le croquis les inclut par `src/…` ; l'IDE Arduino les compile sans les afficher en onglets.
  Les bancs (`sim/`), les outils, le hook et les workflows suivent ; `config.h` devient
  `src/config.h` dans les commandes de publication. Rien ne change pour les socles.

### Corrigé
- **Serveur, plus d'arrêt du broker pendant la compression et les longues lectures de
  l'historique** : la compression des jours passés et les lectures que l'API ne borne pas (une
  courbe d'un an, un export) lisent et décompressent un jour à la fois, hors du fil qui sert les
  socles. Mesuré avec 200 socles : le serveur restait figé 0,6 s pendant la compression et
  0,36 s pour une courbe d'un an ; quelques millisecondes désormais (la courbe d'un an arrive
  en 0,5 s au lieu de 0,36 s). Les réponses sont les mêmes, point pour point. Un point
  rapatrié pendant la compression de son jour n'est pas perdu : l'archive ne remplace le jour
  que s'il n'a pas bougé depuis sa lecture. La compression du démarrage dit aussi au journal
  combien de jours elle a compressés.
- **Serveur, déni de service par les pings WebSocket** : `ws` passe de 8.22.0 à 8.23.1
  (GHSA-37g9-w4hg-h9qr). N'importe qui, sans compte, pouvait ouvrir le WebSocket du broker
  (`/mqtt`), envoyer des pings sans lire les réponses : le serveur empilait les pongs jusqu'à
  manquer de mémoire et s'arrêter. Rien ne change pour l'application ni pour les socles.
- **Plus de liste coupée sans le dire** : l'export des données d'un compte (droit d'accès)
  s'arrêtait à 5 000 lignes du journal, l'export du journal d'audit à 100 000 : tout part
  désormais. Le bilan du suivi dit combien d'alertes il y a eu (le serveur en rend 200) et
  chaque liste de plus de 100 éléments le dit dans la console ; la recherche dans tout
  l'historique dit combien de socles ne sont pas listés au-delà de vingt ; `/frise` rend
  `suite` quand il y a plus de 400 éléments ; le rapport de rodage compte ses trous au-delà
  des 50 qu'il détaille ; les redémarrages de la veille sont comptés même quand plus de
  50 événements s'intercalent. Les durées de conservation sont réunies dans `serveur/README.md`.
- **Firmware, commande « zone »** : une heure ou une durée énorme était repliée modulo 65536 et
  pouvait passer pour valide (66016 devenait 08:00) ; elle est refusée.
- Serveur : les changements d'alerte d'une zone (défaut, trop chaud, dérive, retour à la
  normale) n'étaient notés à la frise que si les notifications étaient actives.
- **Firmware, redémarrages par le chien de garde pendant une connexion** (3.6.0) : une connexion
  au broker (DNS, TCP, TLS, réponse) ou un envoi HTTPS pouvaient cumuler plus que les 15 s du
  chien de garde quand le réseau traîne (deux WATCHDOG le 30/11 après des coupures du réseau).
  Le temps de l'appel, il passe à 45 s, puis revient ; un vrai blocage fait toujours
  redémarrer, et le mouchard dit lequel.
- **Serveur, registre de l'atelier jamais écrit depuis le site** : la pré-vérification CORS
  n'annonçait pas `PUT`, la méthode des fiches, des lots et du Wi-Fi du banc. Depuis une page
  servie ailleurs que le serveur (l'atelier en ligne), le navigateur bloquait donc chaque
  écriture, en silence : le registre « partagé » restait vide, **aucun rodage n'était surveillé
  ni conclu par le serveur** (la page, qui le croyait, ne le suivait plus elle-même), le Wi-Fi du
  banc n'était pas partagé, et un compte au rôle atelier ne voyait aucun socle sur le broker.
  `PUT` est permis ; à la première ouverture, chaque poste verse son registre au serveur, qui
  conclut alors les rodages arrivés à terme.
- **Atelier** : une écriture du registre qui ne passe pas (serveur d'avant, réseau) se dit, une
  fois, et la page suit elle-même les rodages tant qu'elle dure, au lieu de les croire surveillés
  par le serveur. Un abonnement que le broker du serveur refuse (fiche pas encore arrivée) est
  redemandé ; refusé pour de bon, la fiche le dit au lieu d'attendre le socle.
- **Atelier** : ce que l'opérateur tape dans la fiche (raison d'une mise de côté) ne s'efface
  plus quand une mesure la redessine.
- **Serveur, essai de bout en bout** : lancé dans la foulée de `mettre-a-jour.sh`, il échouait à
  tort (« 502 », deux échecs) tant que le conteneur tout juste recréé n'écoutait pas encore.
  Il attend désormais le serveur, 90 secondes au plus, avant de juger : les deux commandes
  peuvent s'enchaîner.
- **Firmware, durée de marche** : `uptime` (santé, état, écran, métriques) ne repasse plus à zéro
  au bout de 49,7 jours — ce que le serveur et l'atelier prenaient pour un redémarrage.
- **Firmware, verdict d'un essai de chauffe raté** : il nomme la borne telle qu'elle est marquée
  sur la carte (« borne RX2, GPIO16 », « borne TX2, GPIO17 ») au lieu de « D16 » et « D17 » ; le
  schéma du câblage de la console aussi.
- **Console** : les textes discrets des tableaux gardent leur contraste sur une ligne survolée.
- **Atelier** : après une installation du firmware ratée, la fiche restait sans bouton
  (« Identité du socle » restait en cours) ; elle rend la main avec « Reprendre la console ».
- **Serveur, arrêt** (SIGTERM, mise à jour) : un socle resté connecté en MQTT le retenait
  indéfiniment, une connexion HTTP gardée ouverte par un navigateur jusqu'à son expiration. Les
  clients sont fermés d'abord, l'arrêt est immédiat.
- **Serveur, `node serveur.js aide`** n'affichait rien ; il redonne la configuration et la ligne
  de commande.
- **Serveur, codes d'erreur** : une erreur qui porte son code (socle muet 504, refus du socle 502,
  conflit 409…) revenait en 400 au support et à la console.
- **Serveur, corps trop grand** (API, tunnel MQTT) : la connexion était coupée avant la réponse,
  le navigateur voyait une panne réseau au lieu du « 413 ». Le serveur répond, puis ferme.
- **Serveur, suivi d'un socle** : la santé retenue par le broker, rejouée à chaque abonnement,
  était reprise comme neuve ; la raison du dernier redémarrage et les compteurs s'en trouvaient
  faussés. Une santé identique rejouée est ignorée.
- **Serveur, exports** (historique, suivi, sauvegarde complète) : un client parti pendant que le
  serveur attendait de pouvoir écrire laissait l'export bloqué pour toujours ; il s'arrête.
- **Serveur, plantages d'un socle** : une relecture qui échoue (socle muet) passait sous silence ;
  elle est notée au journal.
- **Serveur, port déjà pris** (HTTP ou MQTT) : le démarrage échoue avec une erreur claire au lieu
  d'un plantage, sans rien laisser ouvert derrière lui.
- **Serveur, notifications** : un défaut signalé `true` par le socle se lisait « en défaut
  (true) ».
- **Atelier, console débranchée pendant le choix du Wi-Fi** : l'étape 1 plantait (« null.total »)
  au lieu de dire « Console fermée ».
- **Atelier, « Tout couper » sans broker** : la raison s'affichait puis s'effaçait aussitôt
  (« arrêt non confirmé » à la place) ; elle reste, avec le conseil de débrancher le 12 V.
- **Atelier** : un registre sans socles, une liste du serveur sans zones ou un panneau inconnu ne
  font plus planter la page.
- **Application** : une réponse du serveur arrivée après un changement de broker ne ressuscite
  plus l'ancien serveur ; les notifications du serveur restent actives au rechargement.
- **Application** : une lecture de sauvegarde ratée n'est plus relancée sans fin ; l'erreur de
  l'export des mesures s'affiche sous cet export ; un résumé illisible ne casse plus la suite ; un
  socle retiré puis réajouté repart de zéro.
- **Console** : une journée passée hors ligne s'affichait « en ligne 0 min (NaN %) » (suivi,
  jour par jour) ; elle dit 0 %. Une sonde en défaut sans libellé était « en cause (undefined) »
  sous le schéma du câblage ; elle est « en cause (défaut) ». Une erreur imprévue au dessin
  d'une courbe (fiche d'un socle, courbes de la flotte) laissait « Chargement… » ; elle se dit.
- **Aide et page locale du socle, couleur de la barre du navigateur** : elle reprenait les gris
  de l'ancienne palette (`#f3f5f7`, `#0f1115`) au-dessus d'une page blanche (ou quasi noire en
  sombre) ; c'est désormais le fond de la page, `#ffffff` et `#0d0e10`, comme l'application et
  l'atelier. Aide régénérée, page locale recompressée.
- **Manuel en anglais** : il décrivait encore la rubrique « Energy use » (consommation du mois,
  prix du kWh), retirée de l'application et déjà absente du manuel en français ; les deux
  manuels ont de nouveau la même section 9.
- **Service (équipe), socle trop ancien** : le message renvoyait à l'onglet Appareil pour la
  mise à jour ; elle se fait dans la rubrique Mises à jour.

## [3.5.2] — 2026-11-21

Résumé : page locale du socle simplifiée ; rien ne change dans l'application.

Firmware 3.5.2 (`FW_VERSION`), protocole 4 inchangé : seule la page locale
change. Le socle se vend monté ; son propriétaire n'a pas à voir ce que
l'atelier règle.

### Modifié
- **Page locale du socle** (`http://terraXXXXXX.local`) : le propriétaire n'y
  voit plus que l'essentiel — zones, consignes et horaires, réglages de confort,
  jour et nuit au soleil, priorité, cyclage, Wi-Fi de la maison et accès à la
  page, code d'appairage, mises à jour automatiques, santé (signal, durée de
  service), entretien. Le reste — sondes, essais de chauffe, alimentation,
  seuils de surveillance, MQTT, alertes et heure, mots de passe OTA et du point
  d'accès, firmware par fichier ou depuis GitHub, sauvegarde, journal, détails
  de santé — s'ouvre à `http://terraXXXXXX.local/#technique`, pour l'équipe
  (atelier, service après-vente). Rien n'est perdu à l'enregistrement : les
  champs cachés gardent leurs valeurs. Les avertissements « mise à jour sans
  fil désactivée » et « plantage » ne s'affichent qu'en mode technique.
- **Atelier** : sans liaison, les étapes 2 à 4 donnent le lien direct vers la
  page locale du socle en mode technique.
- **Application** : « Entretien de l'appareil » dit ce qui reste sur la page
  locale (le Wi-Fi et l'accès à la page), sans renvoyer au journal ni au
  firmware.

### Supprimé
- Pages **« Flasher un socle »** (`/installer`) et **« Démarrage rapide »**
  (`/demarrage-rapide.html`, et son PDF dans les releases) : le socle se vend
  monté. Le firmware s'installe à l'atelier, qui ouvre la même fenêtre
  d'installation (ESP Web Tools reste servi pour lui) ; la fiche expliquait le
  câblage et la saisie d'un broker, rien qui concerne un acheteur. Les anciennes
  adresses redirigent vers l'atelier et vers l'aide.

## [3.5.1] — 2026-11-16

Résumé : préparation à l'expédition sans câble, à l'atelier ; rien ne change à l'usage.

Firmware 3.5.1 (`FW_VERSION`), protocole 4 inchangé : une action de plus,
réservée au propriétaire, et deux champs facultatifs dans la santé. Pour les
socles déjà chez leur propriétaire, rien ne change.

### Ajouté
- **Fin d'atelier par le réseau** : action `expedier` (signée par le code
  d'appairage, refusée au support, identifiant du socle redit dans la
  commande). Le socle resté sur le banc oublie le Wi-Fi du banc et le réseau de
  secours, vide son historique, oublie le broker de l'atelier sur demande
  (`"broker":false`), puis affiche « Pret a expedier » et sa référence jusqu'à
  son débranchement ; sa LED fait un triple éclair. Rien ne s'applique avant le
  prochain démarrage : la réponse part, le socle reste joignable le temps de
  coller l'étiquette. L'atelier s'en sert à l'étape 5 (« Préparer et imprimer,
  sans USB ») ; l'USB reste possible, et seul possible avant la 3.5.1.
- **Santé** : `ecran` (un écran est branché) et `expedition` (prêt à
  expédier).
- **Rôle « atelier »** pour les membres de l'équipe qui montent des socles :
  connexion à la page Atelier, création du compte d'appareil d'un socle sans
  propriétaire (jamais celui d'un client), pilotage sur le broker des seuls
  socles en cours de montage (au registre, pas encore expédiés, sans
  propriétaire). Ni la console, ni les comptes, ni les clients. Donné dans la
  console (fiche du compte → « Donner le rôle atelier ») ou en ligne de
  commande (`node serveur.js utilisateur atelier <login> oui`).
- **Registre de l'atelier partagé** par le serveur (`donnees/atelier.json`) :
  tous les postes voient les mêmes socles et les mêmes lots ; chaque fiche
  porte une révision, une fiche changée entre-temps ailleurs est reprise au
  lieu d'être écrasée ; un registre local d'avant le partage est versé au
  premier contact. Aucun secret du socle ne quitte le poste qui l'a monté
  (code d'appairage, mot de passe de la page locale) ; un autre poste les
  reprend par l'USB (« Reprendre sur ce poste »).
- **Rodage surveillé par le serveur** pour les socles qui lui sont reliés,
  page fermée ou non : redémarrages, défauts, coupures notés en direct,
  verdict à la fin (durée de marche, défauts, incidents), et **alertes à
  l'équipe** de l'atelier (administrateurs et rôle atelier) : e-mail groupé et
  notification sur les navigateurs abonnés (« Notifications sur cet
  ordinateur »), coupables dans les réglages de l'atelier.
- **Wi-Fi du banc** saisi une fois pour tout l'atelier : gardé par le serveur,
  chiffré (AES-256-GCM, clé tirée du jeton d'administration, absente des
  sauvegardes), donné aux postes connectés ; proposé par le socle lui-même au
  premier socle (liste des réseaux captés, par Improv série), avec une alerte
  quand le réseau du banc n'est pas capté (5 GHz seulement, ou trop loin).
- **Carte branchée, étape lancée** : sur un port déjà autorisé par Chrome,
  brancher une carte démarre l'étape qui l'attend (1 pour une carte neuve ou
  vierge, 5 pour un socle prêt), sans bouton ni fenêtre de choix du port ;
  désactivable dans les réglages.

### Modifié
- **Atelier : sondes enchaînées** (la zone 1 reconnue, l'identification de la
  zone 2 démarre d'elle-même) et **étiquette imprimée d'office** dès que
  l'étape 5 l'a préparée (« Réimprimer » au besoin).
- **Atelier : moins d'étapes.**
  - Le serveur du déploiement est réglé d'office. L'atelier s'y connecte avec
    un compte administrateur (code reçu par e-mail, session gardée tant qu'il
    sert au moins une fois par mois) : plus de jeton d'administration à
    copier, qui reste possible dans les réglages avancés.
  - Le mot de passe du Wi-Fi du banc peut être retenu sur l'ordinateur.
  - Le firmware s'installe dans l'atelier : une carte vierge, ou en retard sur
    la version publiée, ouvre la fenêtre d'installation d'ESP Web Tools sur le
    port de la console, puis l'étape 1 continue seule.
  - « Nouveau socle » ouvre la console tout de suite ; « Étiquette collée :
    marquer comme expédié » remplace la case et le bouton.

### Corrigé
- **Application et atelier derrière un bloqueur de publicité** : la liste
  EasyPrivacy (appliquée d'office par uBlock Origin, Brave et AdGuard) coupe
  tout WebSocket tiers vers `duckdns.org`. L'application restait alors sur
  « connexion… » et le banc de l'atelier ne se reliait pas, alors que l'API
  répondait. Le serveur offre désormais le même MQTT par HTTPS ordinaire
  (`/mqtt/tunnel` : un flux descendant, un POST par envoi) ; le client de
  l'application y passe de lui-même quand le WebSocket ne s'ouvre pas, sans
  message d'erreur, et le garde pour les reconnexions. Identifiants, droits par
  sujet et messages retenus sont ceux du broker, inchangés.

## [3.5.0] — 2026-11-16

Résumé : première version publiée et signée ; les mises à jour s'installent seules, la nuit.

Firmware 3.5.0 (`FW_VERSION`). Le binaire ne tient plus dans les emplacements
de 1,5 Mo des socles flashés avant la 3.4.0 : ceux-là se reflashent une fois
par câble (la mise à jour à distance refuse le binaire sans rien casser). Les
réglages persistés s'enrichissent par la fin : rien n'est perdu à la mise à
jour. Les images sont signées : la clé publique de l'éditeur est compilée
(`OTA_CLE_PUBLIQUE`). Le socle n'accepte donc plus que des images signées par
elle, coupe ArduinoOTA et installe seul ses mises à jour, la nuit.

### Ajouté
- **Mise en ligne du serveur sur une machine gratuite** (`serveur/deploiement/machine/`) :
  `installer.sh` installe Docker sur un Ubuntu 24.04 (la machine `e2-micro` de
  l'offre gratuite de Google Cloud), puis lance le serveur derrière Traefik,
  avec le certificat Let's Encrypt, l'API et la console en https, et le MQTT
  chiffré des socles sur le port 8883. Il programme aussi une sauvegarde
  nocturne, avec copie possible dans Cloud Storage sans identifiant sur la
  machine. `regler-smtp.sh` règle l'envoi des e-mails sans que la clé
  s'affiche. `regler-duckdns.sh` garde le nom DuckDNS sur l'IP de la machine,
  et `essai-bout-en-bout.sh` vérifie HTTPS, MQTT et WebSocket avec un compte
  d'appareil d'essai.
- **Surveillance du serveur en ligne** (`surveillance.yml`), toutes les 30
  minutes depuis GitHub : API en HTTPS, MQTT chiffré des socles sur 8883 et
  certificat valable encore 10 jours. Un échec prévient par e-mail, sans compte
  ni coût.
- **Adresse du serveur fixée au déploiement** : la variable `TERRARIUM_SERVEUR`
  de Netlify remplit la balise `<meta name="terrarium-serveur">` de
  l'application publiée. « Se connecter » mène droit au compte. La balise reste
  vide dans le dépôt, et la CI le vérifie, pour que les tests locaux ne visent
  jamais la production.
- **Chaque écran a son adresse** (U8, B10) : `#/<socle>`, `#/<socle>/<rubrique>`
  ou `#/<socle>/zone/<n>`. Le retour du téléphone ferme la feuille ouverte au
  lieu de quitter l'application, un rechargement rouvre le même écran, et une
  notification touchée ouvre son socle (application ouverte ou non ;
  verrouillée, l'écran attend le code). Remonter avec le bouton de
  l'application revient dans l'historique au lieu d'y empiler un écran.
- **Réglages de l'application** (`#/reglages`), sous la liste des socles : le
  compte, la langue, le **thème** (clair, sombre ou celui du téléphone), la
  configuration de l'appli, la connexion, le code de verrouillage, l'aide, le
  diagnostic et « Tout effacer ». Le pied de la liste, où tout s'empilait,
  disparaît.
- **Organiser mes socles** (U9) : ordre (flèches, le focus suit le socle),
  noms modifiables sur place, **groupes** nommés (un socle monté ou descendu
  au bord d'un groupe passe dans le voisin ; un groupe vide se supprime),
  **vue compacte** de la liste (une ligne par socle : état, nom, deux
  températures) et **actions groupées** (entretien 30 min, lever les défauts)
  sur les socles cochés, avec le compte de ceux qui ont confirmé.
- **Exports** (F16, F17, `#/reglages/exports`, aussi depuis les Courbes) :
  le **carnet du mois** en PDF (en cours ou le précédent) — résumé par zone
  (températures, consignes, chauffe, coût, jours en défaut), courbes jour par
  jour (min-max, moyenne, consignes), consommation, alertes du journal et
  tableau jour par jour —, écrit dans la page par un générateur PDF sans
  bibliothèque ; et **toutes les mesures** en CSV : 30 jours à 5 minutes, ou
  un an (à 5 minutes avec le serveur Terrariums, sinon un résumé par jour).
  Partage par la feuille du téléphone quand le navigateur sait passer un
  fichier, sinon enregistrement.
- **Carnet par e-mail** (F16, serveur Terrariums avec SMTP) : le 1er de chaque
  mois à partir de 8 h (fuseau `TZ`), un résumé du mois écoulé pour tous les
  socles du compte — moyenne et extrêmes datés de chaque zone, temps à ±1 °C
  de la consigne, jours avec des mesures, alertes vues par le serveur. Du
  texte seul, sans lien de suivi. L'interrupteur est dans Exports ; à
  l'activation, le carnet du mois écoulé part tout de suite. Un envoi refusé
  est retenté trois fois dans le mois ; un serveur arrêté le 1er envoie à son
  redémarrage. Routes `GET|POST /api/moi/carnet`, préférence dans l'export du
  compte et au journal d'audit.
- **Plages horaires** (F5) : jusqu'à quatre plages par jour (début, nom, une
  consigne par zone) à la place du jour et de la nuit, les mêmes tous les
  jours ou un jeu pour le week-end ; la plus fraîche compte comme la nuit
  (écran atténué, journal, hiver). Nouvelle action `programme` (lecture ou
  écriture du programme entier, validé : débuts à 15 min d'écart, consignes
  sous la coupure), gardé en mémoire non volatile ; l'état de chaque zone dit
  la consigne suivante, son heure, la période et la plage en cours
  (`suivante`, `suivanteA`, `periode`, `plage`). Dans l'application,
  **Programmation** s'ouvre sur la journée en cours et sa frise des 24 h, et
  la feuille **Plages et saisons** (`#/<socle>/plages`) liste les plages,
  chacune modifiable dans sa boîte ; l'écran d'une zone montre la consigne de
  la plage en cours et renvoie vers les plages.
- **Mode vacances** (F6) : dates de départ et de retour, consignes habituelles
  ou abaissées, dérive annoncée dès 2 °C d'écart ; le socle bascule seul et
  revient seul (`globaux` : `vacancesDebut`, `vacancesFin`,
  `vacancesDecalage`, `vacancesAlertes`). Feuille **Mode vacances**
  (`#/<socle>/vacances`), bandeau sur l'accueil du socle, et « Vacances… »
  dans Organiser pour plusieurs socles à la fois.
- **Préchauffage** (F7) : chaque zone apprend sa vitesse de montée ; une
  consigne plus haute est prise assez tôt pour être atteinte à l'heure dite
  (3 h d'avance au plus), la dérive restant mesurée à la consigne de l'heure.
- **Saisons du calendrier** (F9) : de `hiverDebut` à `hiverFin`, consignes
  abaissées et journée raccourcie (moitié le matin, moitié le soir), avec un
  passage progressif ; un exemple dans l'application dit ce que devient la
  journée au milieu de l'hiver. S'ajoute au cyclage saisonnier existant.
- Journal : changements de plage, plages modifiées, début et fin des
  vacances, lus en phrases par l'application.
- **Notifications lisibles** (U35) : le titre d'une notification du serveur
  est le nom que chacun donne au socle dans son application (envoyé au
  serveur par l'application, `POST /api/moi/noms`), le corps une phrase :
  « Zone fraîche sans mesure : chauffe coupée par sécurité. Touche pour
  dépanner. » Le carnet par e-mail reprend ces noms.
- **Délai de grâce hors ligne** (U34) : un socle qui quitte le broker n'est
  notifié qu'au bout de 5 minutes (`DELAI_HORS_LIGNE_MIN`) ; revenu avant,
  rien ne part ; notifié, son retour en ligne l'est aussi.
- **Aide dans l'application** : « Aide et notice » cherche dans la notice,
  même hors ligne (index `app/aide-index.json` construit avec elle, mis en
  cache), et mène au diagnostic, au dépannage, aux questions fréquentes et,
  avec le serveur, au support.
- **Partager un socle** (F12, U4, serveur Terrariums) : dans les réglages de
  l'application, un lien d'invitation à usage unique (48 h), en « Lecture
  seule » (voir, être prévenu) ou « Peut régler » (consignes et horaires, le
  code du socle voyageant dans la partie `#` du lien, jamais vers le
  serveur), jusqu'à une date ou sans fin ; qui a accès, invitations en
  attente, retrait d'un geste. L'invité ouvre le lien, se connecte ou crée
  son compte, et le socle apparaît chez lui ; en lecture seule, les
  rubriques de réglage sont grisées et le broker ne laisse passer que des
  lectures. Le dernier titulaire parti, les invités perdent l'accès.
- **Alertes du socle en un geste** (U31) et **alerte de test** (F18) : dans
  la rubrique Alertes, « Alerte envoyée par le socle » tire au sort un sujet
  ntfy privé, le donne au socle (format texte) et montre comment y abonner
  le téléphone ; le sujet n'est gardé que sur ce téléphone. « Envoyer une
  alerte de test » la fait partir du socle par son adresse d'alerte
  (`reseau` `essai`, nouvelle alerte de type `ESSAI`), et une notification
  d'essai du serveur s'il y en a un. La rubrique dit aussi les alertes en
  cours.
- **Alimentation verrouillée** (U20) : la rubrique Sécurité montre le bloc
  (« Bloc 12 V · 3 A ») et dit si deux tapis peuvent chauffer ensemble ou à
  tour de rôle ; elle ne se modifie plus que dans Service, après
  confirmation de ce que cela permet.
- Firmware : `jours` se lit par pages (`depuis`, la réponse donne `total`) et
  `historique` par fenêtres plus anciennes (`decalage`, en heures) : un mois
  de résumés ou quatorze jours de mesures fines passent le broker message par
  message.
- **Copier des réglages** (U18, U19, `#/reglages/transfert`) : d'un socle à
  l'autre, ou depuis un fichier, par familles (consignes et coupure,
  horaires et rampe, alertes et rapport). Un aperçu avant/après ne montre que
  ce qui change (une même modification des deux zones en une ligne) ; une
  zone de la cible en défaut reste telle quelle ; « Annuler » remet les
  valeurs d'avant. L'**export** est un fichier chiffré par un mot de passe
  (AES-GCM, clé dérivée par PBKDF2) ; l'**import** accepte aussi les anciens
  exports en clair et la sauvegarde de la page locale du socle. La carte
  Sauvegarde de la rubrique Appareil y mène, ce socle en source.
- **Socle hors ligne, sans écran vide** (U26) : l'application garde sur
  l'appareil le dernier état connu de chaque socle, daté (« relevé à 14:12 »,
  « hors ligne depuis hier 22:05 ») ; il s'affiche dès l'ouverture, avant même
  la connexion au broker. Jamais quand la configuration est verrouillée par un
  code. L'accueil d'un socle muet le dit en clair : il continue de réguler seul
  (coupure de sécurité comprise), trois vérifications à faire, « Réessayer »
  qui dit ce qu'il en est, la page locale du socle ; ses rubriques et
  commandes qui exigent une réponse sont grisées (« Réglable au retour du
  socle ») et un message signale son retour.
- **Retours d'envoi** (U10, U40, U11) : « Envoi au socle… » dès l'appui,
  formulaire grisé pendant l'envoi (pas de double envoi), confirmation quand
  le socle a répondu — pas avant. Sans réponse : « Réessayer », la saisie est
  gardée ; refusé pour cause d'entretien : « Quitter l'entretien ». Sans
  réseau, l'envoi attend le retour de la connexion, annulable.
- **Journal du socle** (F4), nouvelle rubrique : ce qui s'est passé, jour par
  jour, en phrases — alertes et retours à la normale, réglages modifiés
  (depuis l'application ou la page locale), passages en jour et en nuit (les
  deux zones à la même minute en une entrée), coupures de courant, accès du
  support, mises à jour ; filtres Alertes, Réglages, Socle. Le firmware
  étiquette désormais ses lignes d'alerte (`[TROP_CHAUD z1] …`) et note les
  passages en jour et en nuit (`[PERIODE z1] Passage en nuit, consigne 26.0
  C`) ; une ligne non reconnue s'affiche telle quelle.
- **Consommation et coût** (F3, F2), nouvelle rubrique : dépense depuis le 1er
  du mois en euros et en kWh, projection sur le mois et l'année, barres par
  jour (aujourd'hui en cours), moyenne par tapis, le socle lui-même (estimation
  fixe de 0,5 W), rapport d'hier tiré du dernier résumé, prix du kWh réglable
  sur place. L'action `jours` donne en plus la journée en cours
  (`aujourdhui`, zone par zone depuis minuit).
- **Sondes sûres.** Chaque zone suit l'adresse de sa sonde et une sonde n'est
  jamais liée à deux zones. Plus de repli sur « la n-ième sonde du bus » : une
  zone sans sonde liée reste en défaut SONDE, chauffe coupée. La liaison
  automatique n'a lieu que sans ambiguïté (premier démarrage, ou une seule zone
  libre, une seule sonde orpheline et toutes les autres présentes). `scan` et
  « Relire le bus » relisent vraiment le bus, et il est relu de lui-même toutes
  les 5 min tant qu'une zone n'a pas de mesure.
- **Assistant d'identification** (`identifier <z>`, bouton « Identifier ») :
  le chauffage est suspendu, on serre la sonde voulue dans la main et le socle
  la lie à la zone (2 min au plus).
- **Contrôle croisé « sondes inversées »** : après 6 min de chauffe effective,
  si la sonde de la zone ne bouge pas alors que celle d'une autre zone monte,
  les deux zones passent en défaut CHAUFFE SANS EFFET, avec la raison dans le
  journal et l'alerte. Une chauffe qui ne fait rien monter du tout reste une
  simple alerte.
- **Essai de chauffe guidé** (`essai <z>`, page locale) : la zone chauffe seule
  10 min au plus, sécurités actives, avec un verdict (sa sonde a pris 0,5 °C,
  une autre a monté à sa place, ou rien n'a bougé).
- **Calibration côte à côte** (`calibrer`) : sondes posées ensemble, les
  décalages des autres zones sont alignés sur la zone 1.
- **Valeurs aberrantes filtrées** : un saut de plus de 4 °C entre deux lectures
  n'est retenu qu'après trois confirmations.
- **Alerte « trop chaud »** : une zone au-dessus de sa consigne, au-delà du seuil
  de dérive et pendant sa durée, alors qu'elle ne chauffe pas (canicule, lampe)
  est signalée : alerte urgente, marqueur à l'écran, champ `tropChaud` dans
  l'état.
- **Diagnostic sans câble.** Bouton BOOT : appui court, page suivante de
  l'écran (zones, courbes des 6 dernières heures, réseau, sondes, système) ;
  3 s, QR d'appairage ; 10 s, point
  d'accès de configuration. LED bleue, de la plus importante à la plus banale :
  défaut, identification ou essai, point d'accès, Wi-Fi absent, MQTT refusé,
  tout va bien (`led off` l'éteint). Ligne d'état en bas de l'écran.
- **Écran** : flèches de tendance, atténué la nuit (`ecran nuit
  <attenue|normal|eteint>`), messages temporaires.
- **Rapport quotidien** (`rapport <HH:MM>`, page locale) : températures sur
  24 h, heures de chauffe, kWh, coût et défauts, vers l'URL d'alerte (priorité
  basse pour ntfy) et le sujet MQTT `rapport`.
- **Coût en euros** (`prix <€/kWh>`) dans `stats`, la page locale et le rapport.
- **Résumés journaliers sur un an** (`jours [n]`, `/api/jours`, tableau de
  l'onglet Appareil).
- **Jour et nuit calés sur le soleil** (`soleil <lat> <lon> [décalage]`) : lever
  et coucher recalculés chaque jour à la place des horaires fixes.
- **Zone prioritaire** (`priorite <z>`) : quand l'alimentation ne suffit pas aux
  deux tapis, elle reçoit la plus grande part du temps de chauffe.
- **Wi-Fi de secours** (`wifi2 <ssid> [mdp]`, onglet Réseau), essayé en
  alternance quand le premier ne répond pas.
- **Sauvegarde et restauration de la configuration** (`/api/sauvegarde`,
  onglet Appareil) : zones, réglages, sondes liées, alertes ; tout ou rien ;
  jamais de mot de passe dans le fichier.
- **Alertes de démarrage** : durée d'une coupure de courant (en fourchette) au
  retour de l'heure, trois redémarrages anormaux de suite, mémoire fragmentée.
- Santé : `mqtt` (état de la connexion au broker) et `webProtege` ; la page
  locale avertit quand elle n'a pas de mot de passe.
- Application : un conseil sous chaque défaut, marqueur « trop chaud ».
- **Installation guidée d'un socle** dans l'application, en trois étapes :
  l'étiquette (scan, ou saisie de la référence et du code), le Wi-Fi (nom du
  réseau du socle, puis suivi en direct : Wi-Fi rejoint avec son signal,
  serveur joint, heure réglée, code vérifié ou socle relié au compte), les
  réglages de départ (nom, consignes jour et nuit et noms des zones, horaires
  fixes ou soleil). « C'est prêt » montre les premières minutes et propose les
  alertes. Un mauvais code ramène à l'étiquette, un socle qui n'arrive pas
  donne les causes habituelles, une relance de l'application reprend l'étape
  en cours (sans jamais garder le code ailleurs que dans la configuration).
- **Écran d'accueil** de l'application au premier lancement : se connecter à
  son serveur, essayer la démo, ou « chez moi seulement » (la page locale).
- **Étiquette à lien** (`qr-appairage.js --url`, `provisionner.js --url`) :
  le QR porte `https://<application>/#a/<id>/<code>`, que l'appareil photo de
  n'importe quel téléphone ouvre ; l'installation démarre remplie, et le
  fragment (jamais envoyé à un serveur) est effacé de l'adresse aussitôt. Le
  scanner de l'application lit les deux formats.
- **Portail captif du socle** : en point d'accès, la page qui s'ouvre seule
  liste les réseaux que voit le socle ; il essaie celui choisi sans bloquer,
  dit pourquoi la box refuse (mot de passe, réseau introuvable ou en 5 GHz,
  pas de réponse) et redémarre dessus. L'interface complète passe à
  `/interface` (et reste `/` hors point d'accès).
- **Page locale aux couleurs de l'application** (I7) : fond blanc, cartes sans
  ombre, commandes noires, onglets segmentés, zones en orange et bleu,
  températures en grands chiffres fins à la française (« 30,6° »), bandeau
  « PAGE LOCALE · sans Internet ». Sombre automatique, comme l'application.
- **Atelier** (`atelier.html`, `docs/atelier.md`) : montage en série dans le
  navigateur, par lots. Console série (USB) : identité, `test usine`, mot de
  passe de la page locale tiré dans le navigateur, Wi-Fi du banc, compte
  d'appareil sur le serveur Terrariums ou broker de l'atelier. Banc (MQTT,
  commandes signées) : sondes identifiées à la main, essai de chauffe de
  chaque zone, rodage qui note coupures, défauts et redémarrages et conclut sur
  la durée de marche du socle. Étiquette : identité relue avant impression,
  Wi-Fi du banc oublié, historique vidé, QR à lien encodé dans le navigateur
  (`qr.js`), impression à 62 mm ; à l'expédition, code et mot de passe
  effacés de l'atelier. Mise de côté avec raison, registre CSV sans secret.
- **Comptes en libre-service** sur le serveur Terrariums (V2, V3) : un code à
  six chiffres par e-mail ouvre le compte (SMTP au choix : `SMTP_URL`), puis
  des **clés d'accès** (passkeys, WebAuthn vérifié par le serveur sans
  dépendance) ; plus de mot de passe à retenir. Export du compte en JSON sans
  secret (RGPD, art. 20) et effacement par son titulaire, historique des socles
  orphelins compris (art. 17). Sessions glissantes (30 jours sans usage), et
  plus aucun jeton de session en clair sur le disque (empreintes SHA-256,
  anciennes sessions migrées). Limites : trois codes par adresse et dix par IP
  et par quart d'heure, cinq essais par code.
- Application : **connexion par e-mail et clé d'accès**. L'adresse `https://`
  d'un serveur Terrariums suffit : e-mail, code à six chiffres, puis clé
  d'accès proposée ; « Mon compte » liste les clés, exporte les données et
  supprime le compte ; une session expirée ramène à l'écran de connexion,
  adresse remplie. Le jeton de session est le mot de passe du broker. Testé de
  bout en bout dans Chromium avec un authentificateur virtuel
  (`test-compte`).
- **Console d'administration** du serveur (V6), sur `/console/` : tableau de
  bord de la flotte (en ligne, en défaut, mises à jour en échec, plantages,
  versions), fiche de chaque socle (santé publiée, zones, courbe des 24 heures,
  propriétaires, compte d'appareil), comptes (création, droits, « déconnecter
  partout », mot de passe réinitialisé et montré une fois, retrait d'une clé
  d'accès, export RGPD, effacement), comptes d'appareil, rapports de
  diagnostic, journal. Connexion par compte administrateur (mot de passe, code
  par e-mail, clé d'accès) ou `ADMIN_JETON` ; données personnelles masquées par
  défaut ; référence à taper pour les gestes lourds ; politique de sécurité
  stricte (Trusted Types, même origine). `node serveur.js utilisateur admin
  <login> oui|non`.
- **Assistance à distance (V11)**. Firmware : action `service` (protocole 4) —
  le propriétaire ouvre au support une session de 24 h par une clé tirée dans
  l'application (le code d'appairage ne quitte pas le téléphone) ; tant
  qu'elle vaut, les commandes signées avec elle sont acceptées, notées
  « Support : … » au journal du socle, l'écran affiche « Support connecté » ;
  prolongation bornée à 7 jours, fermeture par le propriétaire (application ou
  page locale, `DELETE /api/service`) ou le support, retrait à l'échéance ;
  rien sans heure fiable. Serveur : demandes (messages, notes internes,
  statut, gravité, responsable), accès prouvé puis gardé le temps voulu,
  diagnostics signés par la clé et audités avec leurs valeurs, copie des
  réglages et « tout remettre », transfert vers un socle de remplacement, rôle
  `support`, frise de chaque socle (événements vus par le serveur, gestes,
  messages), alertes proactives. Console : onglet **Support**. Application :
  carte **Assistance** de l'onglet Service (écrire, lire les réponses,
  autoriser, refuser, fermer), notification d'une demande d'accès. Testé par
  `test-protocole.cpp` (98), `test/support.test.js` et `test-support.js`
  (application, console et socle simulé ensemble, axe-core).
- **Mises à jour automatiques (F15)**, activées d'origine : chaque jour le socle
  lit le manifeste de la dernière release (`terrarium-version.json`), annonce
  une fois la nouvelle version (alerte `MAJ`, notification du serveur), puis
  l'installe seul la nuit (03:00-05:00 par défaut, réglable), jamais pendant
  un défaut, un autotune, un essai, un entretien ou un accès support ; une
  tentative par nuit, trois au plus ; une version revenue en arrière n'est plus
  jamais installée seule ; installation réussie annoncée après sa validation.
  Seulement avec des images signées (clé compilée). Coupables, reportables
  (1 à 30 jours), vérifiables à la demande : réglages `majAuto`,
  `majPlageDebut`, `majPlageFin` de `globaux`, action `majauto` (protocole 4),
  carte de l'application, onglet Réseau de la page locale (`/api/majauto`),
  console `maj auto|plage|reporter|verifier`, résumé `majAuto` dans `sante`,
  fiche de la console d'administration.
- **Déploiement progressif (V9)** : chaque socle tire un rang stable de son
  identifiant ; le jour *d*, une version est ouverte à (*d* + 1) / (jours + 1)
  des socles (7 jours, 2 pour un correctif de sécurité). Workflow
  « Déploiement du firmware » : `pause`, `reprendre`, `tous`, `etaler`.
  `outils/manifeste-version.js` écrit le manifeste à la publication.
- **Anti-retour de version (S4)** : une version plus ancienne est refusée par
  les chemins distants, même avec `forcer` (qui ne sert plus qu'à réinstaller
  la même) — version visée ou étiquette de l'URL, puis en-tête de l'image lu
  avant le moindre octet écrit. Chaque image porte désormais sa version et son
  projet dans son descripteur d'application (`version_image.cpp`), lisibles
  aussi par esptool. La page locale admet un retour arrière sur une case
  cochée par le propriétaire.
- **Signature exigée, côté outillage (S5)** : `signer-firmware.js
  --generer-cles … --config config.h` écrit la clé publique dans `config.h`
  (format clang-format), refuse d'écrire la clé privée dans le dépôt et
  n'écrase jamais une clé ; `--etat` dit si une clé est compilée ; le
  workflow de publication s'arrête si la clé est compilée sans le secret et
  vérifie l'image signée contre `config.h`. Avec une clé compilée, ArduinoOTA
  (qui ne vérifie aucune signature) reste coupée. La paire reste à créer par
  le mainteneur (docs/publication.md).
- **Journal d'audit chaîné** du serveur (`donnees/audit/`, 12 mois) : gestes de
  l'administration et des titulaires, comptes sous référence pseudonyme, jamais
  un secret ; ligne modifiée, retirée ou insérée détectée, fin coupée notée
  (`node serveur.js audit verifier`). Testé par `test-console` (contrôles
  dans Chromium, axe-core en clair et en sombre) et `test/admin.test.js`.
- Console : `wifi off` oublie le réseau enregistré (point d'accès de
  configuration au démarrage suivant), pour qu'un socle rodé à l'atelier ne
  cherche pas le Wi-Fi du banc chez l'acheteur.
- Tests : `test-atelier` (console et banc simulés, signatures vérifiées, du
  nouveau socle à l'expédition, échecs compris), l'atelier dans `axe` à chaque
  étape ; le socle simulé termine désormais identification et essai de chauffe
  avec les textes du firmware.
- Tests : banc `test-majauto` (versions, en-tête d'image, remorque de
  signature, manifeste, déploiement, décision condition par condition, trois
  nuits minute par minute), fuzzing du manifeste et des en-têtes, migration
  des réglages (`ReglagesGlobaux` passe à 68 octets), protocole (PC et socle
  simulé), page locale, application et serveur.
- Tests : bancs `test-liaisons` et `test-soleil`, scénarios 21 à 28 du
  simulateur (sondes inversées, couplage légitime, pic isolé, canicule,
  priorité, essai de chauffe, soleil), fuzzing des liaisons et du soleil, tests
  de la page locale pour chaque nouveauté.
- **Console support — réponses types** : textes partagés par l'équipe, classés
  par usage, insérés depuis la fiche d'une demande avec leurs variables
  remplies (nom du terrarium, référence, zone et défaut, heure du défaut tirée
  de la frise, fin de l'accès, version, signal) ; une variable inconnue reste
  à compléter. Six réponses de départ, modifiables depuis l'onglet Support.
- **Console support — relances programmées** : un rappel pour l'équipe (« à
  faire » dans la fiche, la file et le tableau de bord), ou un message qui
  part au client à l'échéance s'il n'a pas répondu entre-temps. Journal
  d'audit pour chaque geste ; tests serveur et de bout en bout
  (`test-support.js`).
- **Console — schéma du câblage en direct** (fiche d'un socle) : bloc 12 V et
  courant mesuré (INA219), convertisseur, ESP32 et son signal, bilames, tapis
  qui chauffent, MOSFET D16/D17 et leurs commandes, sondes du bus D4 avec leur
  température. Selon le défaut publié, les organes à vérifier d'abord passent
  en rouge (sonde muette ou figée ; MOSFET resté passant ou sonde mal placée ;
  bilame ouvert, tapis coupé ou MOSFET mort) ; la même chose en texte dessous,
  pour les lecteurs d'écran. Rafraîchi avec la fiche.

### Modifié
- **Politique de confidentialité et mentions légales** (français et anglais) :
  elles décrivent le serveur Exotic World que l'éditeur exploite désormais :
  données des comptes et des socles, raisons, durées de conservation,
  sauvegardes, hébergement chez Google Cloud aux États-Unis, e-mails par
  Brevo, notifications, droits et export. Restent à compléter l'identité de
  l'éditeur et l'adresse de contact.
- **Serveur : rapports de diagnostic** effacés avec le compte de leur auteur,
  et au bout d'un an.
- **Application : plus rien de technique pour un client.**
  - Accueil : « Se connecter » mène droit au compte (e-mail et code, clé
    d'accès) sur le serveur de l'application — fixé au déploiement par la
    balise `<meta name="terrarium-serveur">`, ou celui qui sert l'application
    (`SERVIR_APP=1`) ; sans lui, son adresse, l'identifiant et le mot de
    passe. Le formulaire du broker (adresse `wss://`, préfixe, « Tester la
    connexion ») n'existe plus qu'à l'adresse `#/technique`, pour le support
    et le développement. « Diagnostic » et « Flasher un socle » quittent
    l'accueil et l'aide.
  - Retirés : export et import de la configuration de l'application ;
    diagnostic de l'application (dialogue, envoi du rapport, raccourci du
    manifeste) ; section « Connexion » des réglages (gardée pour l'équipe) ;
    rubrique Consommation, prix du kWh dans Appareil, montants en euros du
    carnet PDF et du CSV (un prix fixe n'a pas de sens avec un contrat
    dynamique ; l'énergie en kWh reste).
  - Réservés à l'équipe (compte support ou administrateur du serveur, ou
    connexion directe au broker) : alerte de test, bloc Alimentation de la
    rubrique Sécurité, santé du socle dans Appareil, outils de l'onglet
    Service (sondes, essai, surveillance, alimentation, rapport, journal,
    résumés, sauvegarde). Un client n'y trouve que la demande d'aide — même
    socle hors ligne — et l'accès du support. Le serveur donne le rôle
    (`equipe` dans `/api/moi` et les réponses de session) ; la démonstration
    montre la vue d'un client.
  - Aide : un guide en dix sections pour les utilisateurs (`docs/guide.md`,
    en anglais `docs/guide.en.md`) remplace la notice technique dans
    l'application (8 Ko au lieu de 34) ; nouvelles questions fréquentes
    (« une zone affiche un défaut », « mon socle ne répond plus »). La notice
    (`docs/manuel.md`) reste dans le dépôt pour le support et l'atelier.
- **Le chauffage continue pendant une mise à jour** (W2). La boucle principale
  ne tourne plus pendant qu'une image s'écrit : chaque bloc reçu
  (téléchargement depuis les releases, envoi par l'interface locale,
  ArduinoOTA) fait désormais un tour de régulation — mesures, sécurités,
  tapis, courant —, au lieu de couper le chauffage pendant tout le flux (une
  minute environ, la nuit pour les mises à jour automatiques). Seules les
  étapes qui ne rendent pas la main le coupent encore : connexion au serveur,
  vérification de l'image entière, redémarrage — quelques secondes. Les textes
  de l'application, de l'interface locale et de la notice suivent ;
  l'application garde l'ancien avertissement pour un socle d'avant la 3.5.0.
- Console : `mqtt off` oublie aussi l'utilisateur, le mot de passe et le
  chiffrement du broker (ils restaient en mémoire).
- Application : l'anglais vit dans `textes.en.js`, importé au démarrage
  seulement quand il sert (et gardé hors ligne par l'agent de service). Tout le
  monde télécharge 4 Ko de moins : `app.js` passe de 30,0 à 26,0 Ko compressés.
  Le budget de poids sépare désormais le démarrage des modules à la demande.
- **Application redessinée** (I12, d'après les maquettes) : fond blanc, grands
  chiffres fins (police Inter, licence OFL, hébergée avec l'application),
  noir pour les commandes, orange et bleu réservés aux deux zones ; thème
  sombre automatique conservé. Chaque socle a un **accueil** : le terrarium
  dessiné de trois quarts, dont les zones s'éclairent quand elles chauffent
  (et se cerclent de rouge en défaut), une ligne d'état (« Tout va bien · jour
  jusqu'à 20:00 »), les deux zones en grand, quatre boutons ronds (Entretien,
  Lever les défauts, Alertes, Mises à jour) et huit **rubriques** qui
  s'ouvrent en feuilles : Températures, Programmation, Courbes, Alertes,
  Sécurité, Appareil, Service, Mises à jour. Un appui sur une zone ouvre son
  **écran façon climatisation** : la cible en grand, réglée par chevrons de
  0,5 °C et envoyée une seconde après le dernier appui, le choix jour ou nuit,
  le prochain basculement. La liste montre une vignette du terrarium par
  socle et un bandeau quand l'un d'eux demande l'attention ; l'ajout d'un
  socle passe derrière un bouton « + ». Échap referme une feuille, et le
  focus revient d'où l'on venait. Températures à la française (« 30,6° »).
- Le budget de poids de l'application ne fait plus échouer la CI :
  `outils/budget.js` affiche les tailles pour information, et Lighthouse
  (performance ≥ 90) reste le garde-fou du chargement.
- **Onglet Service dans l'application** (firmware 3.5) : sondes (inventaire,
  liaison, identification suivie en direct), essai de chauffe et calibration
  avec confirmation, rapport du jour, journal, résumés journaliers en tableau,
  alertes et surveillance (seul le serveur des adresses s'affiche ; une adresse
  enregistrée quitte aussitôt le champ), sauvegarde du socle à télécharger ou
  restaurer. C'est un module à part (`service.js`, 6 Ko compressés), importé à
  la première ouverture de l'onglet et gardé hors ligne par l'agent de
  service : le démarrage n'en paie rien. La démonstration le montre, avec un
  socle simulé en protocole 4.
- **Réglages 3.5 dans l'onglet Appareil** : prix du kWh, écran la nuit, zone
  prioritaire, LED, rapport quotidien et son heure, jour et nuit au soleil
  (position, décalage) ; affichés seulement si le socle les rend.
- **À distance (protocole 4).** L'application peut faire ce que seule la page
  locale savait faire : inventaire et liaison des sondes, assistant
  d'identification, essai de chauffe, calibration, rapport du jour (lu ou
  envoyé), journal, résumés journaliers, sauvegarde et restauration,
  surveillance (adresses d'alerte et de heartbeat), et les réglages 3.5 de
  `globaux` (prix du kWh, écran la nuit, LED, soleil, zone prioritaire,
  rapport). Rien de secret ne revient par le broker : le Wi-Fi reste réglable
  sur la page locale seulement, une adresse d'alerte s'écrit mais seul son
  hôte se relit, et la sauvegarde envoyée par le broker omet ces adresses
  (restaurée, elle garde celles du socle). Les résumés s'arrêtent à ce que
  tient un message. Le simulateur, le schéma et `test-protocole.js` suivent.
- Application : `PROTO_APP` passe à 4. Restée à 3 avec les commandes
  signées, elle affichait « mets à jour l'application » face à un socle 3.5.
- **Commandes signées (protocole 4).** Le code d'appairage ne circule plus sur
  le broker : l'application (et le serveur, pour la preuve de propriété)
  envoie `{"c": "<commande>", "sig": HMAC-SHA256(code, c)}`, horodatée ; le
  socle vérifie la signature et refuse une commande à plus de 5 min de son
  heure (rejeu). Les lectures ne portent plus aucun secret. Un socle d'avant le
  protocole 4 reçoit toujours le code en clair ; le firmware 3.5 l'accepte
  encore pour les applications pas encore à jour. SHA-256 et HMAC autonomes
  (`signature.cpp`), testés sur PC avec les vecteurs de la RFC 4231.
- **Interface locale : mot de passe obligatoire.** Plus d'accès libre par
  défaut : sans mot de passe, le socle ne sert que la page, qui demande d'en
  créer un (8 caractères au moins, empreinte calculée dans le navigateur,
  `POST /api/premier-acces`) ; toute autre requête reçoit 428, réglages et
  code d'appairage compris. Le formulaire Réseau ne vide plus l'utilisateur et
  ne le change qu'avec un nouveau mot de passe. `provisionner.js` tire le mot
  de passe à l'atelier, le donne au socle et l'imprime sur l'étiquette.
- **Point d'accès de secours : un mot de passe propre à chaque socle.** Fini le
  mot de passe commun `terrarium1234`, imprimé dans la documentation : le socle
  tire le sien (10 caractères, sans i, l, o, 0 ni 1) à la première ouverture du
  point d'accès, radio allumée, et le garde. Un socle mis à jour depuis le mot
  de passe commun en reçoit un nouveau à la prochaine ouverture. Il s'affiche
  sur l'écran (page Réseau, et en alternance avec « AP config » en bas de la
  page principale) et dans la commande série `etat`.
- Application : les statistiques séparent les 24 dernières heures (minimum,
  maximum, moyenne, temps hors plage) des cumuls depuis la mise en service
  (heures de chauffe, kWh) ; les défauts sont comptés depuis le dernier
  démarrage, et le disent.
- Application : à l'ajout d'un socle, l'identifiant est remis dans sa forme
  (`terraa1b2c3` ou `terrarium-config-A1B2C3` deviennent `terraA1B2C3`) et le
  code d'appairage est vérifié auprès du socle tout de suite : un code refusé
  rend le formulaire au lieu d'enregistrer un socle impilotable.
- Notifications « trop chaud » et « dérive » dans l'application et dans les
  notifications push du serveur, comme le défaut (le retour à la normale aussi).
- Réessais MQTT espacés : 15 s, puis doublés jusqu'à 5 min, au lieu d'un essai
  toutes les 5 s contre un broker qui refuse.
- Négociation TLS des alertes et de la mise à jour tirée bornée à 5-6 s.
- Le garde-fou de taille ne contrôle plus l'ancienne table de partitions
  (`--anciens-socles` le rétablit).
- `npm run lint` et `npm run types` fonctionnent aussi sous Windows.
- L'avertissement d'export de l'application mentionne le mot de passe du broker,
  que le fichier contient.
- Dependabot passe une fois par trimestre, en une seule proposition par
  écosystème (outils, serveur, actions GitHub) et sans rebasage automatique ;
  la vérification ne tourne plus deux fois sur une branche qui a une
  proposition de fusion ouverte.

### Corrigé

- Application : le bouton « Installer un socle » de la liste vide (compte sans
  socle) était démesuré. La taille de l'illustration (150 × 100) s'appliquait
  aussi à l'icône « + » du bouton ; elle ne vise plus que l'illustration.
- Firmware : un envoi d'image par l'interface locale, refusé (version, format,
  signature) puis coupé par le navigateur avant la fin, laissait le chauffage
  coupé jusqu'au redémarrage suivant ; la mise à jour se rétablit désormais
  dès l'interruption. La connexion d'une mise à jour téléchargée (TLS,
  redirections) ne laisse plus non plus un tapis alimenté sans régulation le
  temps qu'elle s'établisse ; et ArduinoOTA, qui suspendait la régulation sans
  couper les sorties pendant tout le transfert, suit les mêmes régimes.
- Application : remonter par la flèche après être arrivé d'une autre branche
  (des réglages depuis un socle, par exemple) pouvait ramener à l'écran
  quitté au lieu du parent ; l'entrée réécrite garde désormais la vraie
  entrée précédente.
- Application : déverrouillée après « Verrouiller », elle revient sur l'écran
  d'où l'on avait verrouillé (rubrique ou réglages), plus seulement sur la
  liste ou l'accueil du socle.
- Application : sous WebKit (Safari, et tout navigateur sur iPhone), recharger
  la page après être remonté d'un écran pouvait la faire planter (bug WebKit
  300402 sur l'historique empilé). Là, l'adresse suit désormais l'écran sans
  empiler d'entrée : rechargement, liens et notifications ouvrent toujours le
  bon écran ; le bouton retour du téléphone (Android) garde son comportement.
- Application : l'agent de service ne mettait rien en cache après son
  installation. Il copiait chaque réponse trop tard, quand la page l'avait
  déjà lue, et l'erreur passait inaperçue : la coque n'était jamais
  rafraîchie en arrière-plan et aucune autre page n'était gardée hors ligne.
  La copie est prise aussitôt ; la démonstration, la page de flashage ou
  l'atelier restent maintenant ouverts sans réseau. Ne passent jamais par le
  cache : `version.json`, l'API et la console du serveur Terrariums quand il
  sert aussi l'application, le firmware de la page de flashage, et toute
  requête authentifiée.
- Site : la démonstration ouverte à l'adresse `/demo` (sans `.html`)
  s'affichait brute, sans mise en forme ni script. Netlify sert chaque page
  aussi sans son extension, mais choisit les en-têtes d'après l'adresse
  demandée : à `/demo`, seule la politique générale s'appliquait, et elle
  refuse le script et le style en ligne dont la démonstration est faite. Même
  défaut pour la page de flashage à `/installer`. Les règles propres à ces
  pages valent maintenant pour leurs deux adresses, et
  `outils/verifier-netlify.js` (CI, crochet de commit) le contrôle.
- Application : à la toute première visite, l'agent de service rechargeait la
  page en prenant la main ; ce qui venait d'être saisi était perdu. Il ne
  recharge plus qu'à l'arrivée d'une nouvelle version acceptée.
- Application : Firefox signalait la police préchargée comme inutilisée ; elle
  n'est plus préchargée (la feuille de style la découvre aussitôt).
- Application : un socle éteint passait pour « en ligne » à l'ouverture. Le
  broker rejoue l'état retenu à l'abonnement, et cet état suffisait à déclarer
  le socle présent. La présence ne vient plus que du sujet `statut` (et de son
  testament) ; un état rejoué n'entre pas non plus dans l'historique local.
- Application : sur Android, les notifications n'apparaissaient jamais —
  Chrome refuse `new Notification()` hors agent de service. Elles passent
  désormais par l'agent de service. Sur iPhone, l'application explique
  qu'elles demandent l'installation sur l'écran d'accueil au lieu d'accuser le
  HTTPS.
- Application : « Tout effacer » laissait l'historique local (IndexedDB) sur
  l'appareil ; la base est maintenant supprimée.
- Application : sur un téléphone étroit (320 à 390 px), la tuile du nom d'hôte
  débordait de l'écran dans la santé du socle.
- Application : ouvrir l'onglet Appareil effaçait de l'écran un défaut, la
  chauffe et le temps de service jusqu'à la publication suivante du socle
  (jusqu'à 60 s) : la réponse « stats », qui a aussi un tableau `zones`, était
  prise pour un état. Seule la réponse « etat » met désormais l'état à jour.
- Application : l'autotune et la dérive disparaissaient à chaque publication
  d'une zone. Un drapeau absent garde sa valeur, et le sujet `etat` de chaque
  zone porte désormais `autotune`, `derive` et `trop_chaud`. Ces deux défauts
  rendaient aussi la régression visuelle de la CI instable.
- L'identifiant du socle (`terraXXXXXX` : sujets MQTT, nom mDNS, point
  d'accès, appairage) était lu avant le démarrage du Wi-Fi. Avec le cœur
  ESP32 3.x, `WiFi.macAddress()` ne renvoie alors rien : l'identifiant venait
  de mémoire non initialisée et changeait d'une compilation à l'autre, si
  bien que l'application perdait le socle après une mise à jour. Il est
  désormais lu dans l'eFuse (`esp_read_mac`) : les trois derniers octets de
  l'adresse MAC Wi-Fi.
- Un échec de connexion MQTT n'apparaissait nulle part : le socle restait
  « hors ligne » dans l'application sans dire pourquoi. Le journal donne
  désormais la raison (identifiant ou mot de passe refusé, droits, erreur
  TLS, adresse introuvable), une fois par changement, ainsi que les
  coupures ; la commande `reseau` affiche l'état de la connexion.
- Avec le cœur ESP32 3.x, `setTimeout()` ne bornait plus la connexion MQTT
  chiffrée : un broker muet pouvait bloquer la boucle jusqu'à 120 s, bien
  au-delà du watchdog. Connexion et négociation TLS sont de nouveau
  limitées à 5 s chacune.

## [3.4.0] — 2026-10-14

Un socle en 3.3 passe en 3.4 par `/api/maj` ou depuis l'application ; il garde
alors son ancienne table de partitions (emplacements de 1,5 Mo), ce que le
garde-fou de taille continue de vérifier. Un reflashage par USB (page « Flasher
un socle », effacement complet accepté) installe la nouvelle table.

### Ajouté
- **Mise à jour tirée par le socle** (action MQTT `maj`, commande série `maj`,
  `/api/maj-distante`) : le socle télécharge lui-même le binaire d'une release
  GitHub en HTTPS (magasin de certificats du cœur, hôtes limités à
  `MAJ_HOTES_AUTORISES`), vérifie la signature si elle est exigée, coupe le
  chauffage le temps d'écrire, et publie sa progression sur le sujet `maj`.
  L'application affiche la carte **Mise à jour du firmware** (dernière version
  publiée lue dans `version.json`) avec un bouton pour lancer l'installation.
- **État de mise à jour persistant** (`EtatMaj`, NVS) : en validation, validée,
  retour arrière, échec — visible dans la santé (`maj`), l'interface locale et
  l'application, avec alerte en cas de retour arrière.
- **Nom d'hôte et réseau de configuration par socle** : `terraXXXXXX.local`
  (mDNS avec enregistrement TXT) et point d'accès `terrarium-config-XXXXXX`
  avec **portail captif** (DNS) : la page de configuration s'ouvre d'elle-même.
- **Improv Wi-Fi** sur la console série : la page « Flasher un socle » configure
  le Wi-Fi juste après le flashage, sans point d'accès ni saisie à l'écran.
  Commande série `wifi` qui essaie le réseau immédiatement (`Reseau::essayerWifi`).
- **Connexion par session** sur l'interface locale : défi/réponse SHA-256 (le
  mot de passe ne quitte pas le navigateur), cookie `HttpOnly` `SameSite=Strict`
  de 24 h, cinq échecs → pause d'une minute ; Basic conservé pour `curl` et les
  outils. La page est servie sans authentification, les API restent protégées.
- **Auto-test usine** (`test usine [oui]`) : écran, sondes, NVS, LittleFS,
  partitions, coredump, scan Wi-Fi, heure, INA219 et, sur demande, chaque
  MOSFET une fraction de seconde. Utilisé par `outils/provisionner.js` et le
  banc matériel.
- **Protocole 3** : action `maj`, sujet `maj`, champs `hote`, `ip` et `maj`
  dans la santé ; schéma JSON et simulateur à jour.
- **Serveur Terrariums** (`serveur/`, Node, Docker) : broker MQTT intégré avec
  comptes et droits par socle, rattachement d'un socle par la preuve de son code
  d'appairage, historique conservé application fermée, notifications **Web
  Push**, dépôt de rapports de diagnostic, pont vers un broker amont, API et
  outil d'administration. L'application le détecte à la connexion.
- Application : **code de verrouillage** (PBKDF2 300 000 tours → AES-GCM-256 sur
  le mot de passe du broker et les codes d'appairage, verrouillage automatique),
  **Trusted Types** (toute écriture HTML passe par une seule politique),
  minification à la publication avec cartes de sources, aide, mentions légales
  et confidentialité **en anglais**, fiche de **démarrage rapide imprimable**
  (`demarrage-rapide.html`, PDF joints à chaque release avec les deux manuels).
- Compilation **reproductible** (`SOURCE_DATE_EPOCH`, commit dans le binaire,
  `FW_BUILD` affiché) et **attestation de provenance** des binaires de release
  (`gh attestation verify`).
- Bancs sur PC : canal de commandes extrait dans `protocole.cpp` et testé sans
  Arduino (47 cas, fuzzé), **migration des réglages** testée (décalages figés
  par `static_assert`, relecture tolérante entre versions), couverture gcov par
  module (seuil 80 %), clang-tidy, sanitizers ; application : régression
  visuelle pixel à pixel, test de charge (100 socles, 10 applications),
  couverture c8, matrice WebKit/Firefox, CodeQL C++, banc matériel par port
  série (`test-materiel.js`, exécuteur auto-hébergé), hook de pré-commit.
- Documentation : `NOTICE.md` (licences embarquées), `docs/conformite.md`
  (CE, RED, CRA, DEEE, RGPD), `docs/produit.md`, `docs/securisation-serie.md`,
  décisions 0008 à 0010, `SECURITY.md` avec versions prises en charge.

### Modifié
- **Table de partitions** révisée : 2 × 1,69 Mo d'application (le binaire
  passe de 91 % à 81 % d'occupation) et 512 Ko de fichiers (≈ 11 jours
  d'historique). Les socles non reflashés par câble gardent l'ancienne table.
- Structures de réglages déplacées dans `reglages.h`, règle « ajout en fin de
  structure seulement » pour rester compatible d'une version à l'autre.
- Action `alim` validée par les mêmes bornes que les réglages globaux.
- Workflow de publication : bibliothèques épinglées, binaires reproductibles,
  PDF de documentation, notes de version mentionnant la mise à jour tirée.
- Outils de développement : ESLint 10 (avec `@eslint/js` et ses nouvelles
  règles), TypeScript 7, c8 12, mqtt.js 5.16 ; jsdom reste en 24 (la 30 casse
  le client WebSocket des bancs). Dependabot ne propose plus de montée de
  version majeure : chacune se fait à la main, suites de test à l'appui.

### Corrigé
- `strcat` sans borne dans la composition des libellés de défaut remplacé par un
  ajout borné (relevé par clang-tidy).
- Expression régulière de la démonstration qui laissait passer un identifiant
  mal formé (`\d` dans un gabarit de chaîne).
- Le schéma JSON et les tests n'admettaient que des identifiants hexadécimaux ;
  ils acceptent `terra` suivi de six caractères alphanumériques (celui du
  simulateur compris).

## [3.3.0] — 2026-10-13

### Ajouté
- **Retour arrière automatique** après une mise à jour : une image qui plante
  dans la minute et demie n'est jamais validée, le chargeur relance la précédente.
- **Rapport de plantage** : au redémarrage après une panique, résumé du coredump
  (tâche, compteur de programme, pile) dans le journal, les alertes et
  l'interface ; fichier complet sur `/api/coredump`.
- **Santé du socle** publiée (sujet MQTT `sante`, réponse `etat`, `/api/status`) :
  signal Wi-Fi, mémoire libre et plus grand bloc, uptime, cause du dernier
  redémarrage, mise à jour en attente de validation.
- **Alertes au format texte** (`formatAlertes`) avec titre et priorité : ntfy et
  consorts affichent directement une notification sur le téléphone.
- **Images de mise à jour signées** (ECDSA P-256) exigées par `/api/maj` quand
  `OTA_CLE_PUBLIQUE` est renseignée ; `outils/signer-firmware.js`.
- **QR code d'appairage sur l'écran** OLED, à côté du code en toutes lettres
  (encodeur `qr.cpp`, testé sur PC et relu par un décodeur indépendant).
- **Mesure de courant** facultative (INA219, `INA219_ACTIF`) : tapis coupé,
  MOSFET passant, kWh réels.
- **Commandes rejouées sans effet** : une requête déjà traitée reçoit à nouveau
  sa réponse, ce qui rend le QoS 1 sûr.
- Commandes série `sante`, `coredump [effacer]`, `appairage`.
- Application : français/anglais, dialogues de confirmation de la page et
  retrait de socle annulable, bouton d'installation, pastille sur l'icône,
  vibration sur un défaut, écrans d'attente, « tester la connexion »,
  diagnostic avec rapport copiable, export/import de la configuration et des
  réglages d'un socle, historique local sur 7 et 30 jours, zoom et export CSV
  des courbes, pages d'aide, de flashage, mentions légales et confidentialité.
- Outils : installateur web (ESP Web Tools), publication automatisée
  (`preparer-publication.js`, release par étiquette), ESLint, `tsc --checkJs`,
  Lighthouse CI, axe-core, test en Chromium réel, fuzzing libFuzzer, schéma
  JSON du protocole, garde-fou de taille du firmware, scénario d'endurance de
  7 jours avec passage de `millis()` à zéro.

### Modifié
- Publication MQTT **sur changement** (au plus toutes les 2 s, au moins toutes
  les 60 s) au lieu d'une cadence fixe de 20 s.
- Version de protocole **2** (`PROTO_VERSION`) : l'application signale un socle
  ou une application à mettre à jour.
- Interface web embarquée au même langage visuel que l'application, clair et sombre.
- Client MQTT de l'application : publication en QoS 1 avec réémission.

### Corrigé
- Charge (`duty`) qui pouvait dépasser 100 % d'une fraction de tour de boucle
  (trouvé par le fuzzing).
- Une valeur non finie glissée dans la régulation traversait les bornes.

## [3.2.0] — 2026-09

- Deux tapis, un seul alimenté à la fois ; partition sur mesure ; identifiant de
  l'appareil exposé ; page embarquée compressée ; application réécrite (clair
  façon PETKIT, sombre automatique) avec son propre client MQTT.
