# Manuel du socle chauffant

Ce manuel couvre tout le parcours : déballer, flasher, brancher, régler, surveiller, dépanner. Il
s'adresse à quelqu'un qui n'a jamais ouvert un IDE. Les termes techniques sont expliqués au
passage ; les sections « pour aller plus loin » du README du dépôt restent la référence
complète.

## 1. Ce que fait le socle

Le socle régule la température de **deux zones** d'un terrarium, chacune avec sa sonde et son tapis
chauffant 12 V. Il ne chauffe **jamais deux tapis en même temps** avec une petite alimentation : c'est
structurel, pas un réglage. Il coupe le chauffage de lui-même et le dit haut et fort quand quelque
chose cloche : sonde absente ou figée, température qui dépasse la coupure maximale, chute brutale,
chauffe sans effet.

Il fonctionne seul, sans réseau. Le réseau ajoute : l'interface web locale, l'application à
distance, les alertes sur le téléphone, la domotique.

## 2. Ce qu'il faut

- Le socle monté selon le schéma du dépôt (ESP32, deux MOSFET, deux bilames, convertisseur 5 V).
- Une alimentation **12 V, 3 A** pour les tapis. Déclarer plus d'ampères qu'elle n'en a est le seul
  moyen de la surcharger : l'appareil s'y fie.
- Un câble USB **de données** (les câbles de charge n'en sont pas tous) pour le premier flashage.
- Un téléphone ou un ordinateur pour la configuration.
- Pour le pilotage à distance : un broker MQTT en WebSocket sécurisé (HiveMQ Cloud propose une
  offre gratuite suffisante).

> Règle d'or de l'atelier : **USB et 12 V ne sont jamais branchés en même temps.** Le 12 V alimente
> la carte par le convertisseur 5 V ; l'USB aussi. Les deux ensemble se disputent la carte.

## 3. Installer le firmware

Le socle se vend monté : le firmware s'installe à l'atelier. Le plus simple : la page **Atelier**
du site (`/atelier`, réservée à l'équipe), dans Chrome ou Edge, sur un ordinateur. Branche la carte
en USB, « Nouveau socle », choisis le port : une carte vierge ou en retard reçoit le firmware de la
dernière release, suivi dans la fiche avec une barre de progression (deux minutes environ). Une
carte neuve est d'abord effacée ; un socle déjà en service garde ses réglages et son code
d'appairage. L'atelier règle
ensuite le **Wi-Fi du banc** par le câble (protocole Improv) et enchaîne la mise en service
(`docs/atelier.md`).

Sans Chrome : l'IDE Arduino, avec les réglages de carte décrits dans `INSTALLATION.md` du dépôt
(carte « ESP32 Dev Module », schéma de partition « Custom », flash 4 Mo).

## 4. Premier démarrage

1. Débranche l'USB, branche le 12 V. L'écran affiche « Thermostat terrarium » puis l'état.
2. Si le Wi-Fi n'a pas été donné au flashage, le socle ouvre un réseau **terrarium-config-XXXXXX**
   (les six derniers caractères de son identifiant ; son mot de passe, propre à chaque socle, s'affiche
   sur l'écran en alternance avec « AP config »). Connecte ton
   téléphone dessus : une page s'ouvre d'elle-même (sinon `http://192.168.4.1`) avec les réseaux que
   le socle voit. Choisis le tien, donne son mot de passe, **Connecter le socle** : il essaie, dit si la
   box a accepté (ou pourquoi elle refuse : mot de passe, réseau en 5 GHz seulement, signal trop
   faible), puis redémarre dessus. L'application, si tu t'en sers, guide ces gestes pas à pas (§ 6).
3. Le reste se règle sur la **page locale** (lien en bas de cette page, puis
   `http://terraXXXXXX.local`). À la première ouverture, elle demande de créer son mot de passe
   (8 caractères au moins ; un socle monté à l'atelier a déjà le sien, sur son étiquette). Le
   propriétaire n'y voit que l'essentiel : zones, Wi-Fi de la maison, accès à la page, code
   d'appairage, mises à jour automatiques. L'équipe ajoute `#technique` à l'adresse
   (`http://terraXXXXXX.local/#technique`) pour le reste : sondes, essais de chauffe,
   alimentation, onglet **Réseau** complet (mot de passe OTA, serveur MQTT — déjà réglé sur un
   socle monté à l'atelier —, alertes, heure), firmware, sauvegarde, journal.
4. Il est ensuite joignable sur `http://terraXXXXXX.local` (son identifiant, affiché sur l'écran et
   dans l'application) ou sur son adresse IP. L'interface demande l'utilisateur et le mot de passe
   choisis ; le mot de passe ne quitte jamais le navigateur (connexion par défi).

Au tout premier démarrage, l'écran montre le **code d'appairage** pendant vingt secondes, en lettres
et en QR code. Il se retrouve ensuite dans l'onglet Réseau et avec la commande série `jeton`.

## 5. Lier les sondes aux zones

Les sondes DS18B20 ont chacune une adresse unique, et chaque zone suit l'adresse de **sa** sonde :
une sonde n'est jamais liée à deux zones, et une zone sans sonde reste en défaut, chauffe coupée.
Au premier démarrage, les sondes sont liées dans l'ordre du bus ; rien ne dit que cet ordre est
celui des plaques. Pour en être sûr, dans l'interface locale en mode technique
(`http://terraXXXXXX.local/#technique`), onglet **Réglages → Sondes** :

1. **Identifier** à côté d'une zone, puis serre dans la main la sonde de cette zone pendant une
   minute. Le socle la reconnaît (c'est elle qui se réchauffe) et la lie à la zone. Le chauffage
   est suspendu pendant ce temps. En série : `identifier 1`.
2. **Essai de chauffe** (même onglet, ou `essai 1`) : la zone chauffe seule dix minutes au plus et
   le socle dit si c'est bien sa sonde qui monte. À faire à la mise en service de chaque tapis.
3. **Calibrer** (ou `calibrer`) : sondes posées côte à côte quelques minutes, les autres zones
   sont alignées sur la zone 1.

Avec le firmware 3.5, l'application fait tout cela à distance, rubrique **Service** : inventaire
du bus, liaison à une zone, identification, essai de chauffe et calibration.

**Relire le bus** après avoir branché une sonde ; « vers zone 1 » / « vers zone 2 » lie à la main.
Si une seule sonde apparaît, c'est le câblage (voir le dépannage), pas le logiciel. En
fonctionnement, le socle vérifie aussi que la chauffe d'une zone fait monter sa propre sonde : si
c'est celle d'une autre zone qui monte, les deux zones passent en défaut CHAUFFE SANS EFFET.

La sonde va **au point chaud, sous le substrat, contre le tapis** — jamais dans l'air. Vérifie au
thermomètre infrarouge avant d'installer un animal.

## 6. Appairer dans l'application

À la première ouverture, l'application accueille : **Se connecter**, **Essayer la démo**, ou
**Sans Internet, chez moi seulement**, qui explique la page locale du socle.

Ce manuel est la notice technique (support, atelier, montage soi-même) ; l'application sert aux
utilisateurs un guide plus court, `docs/guide.md`. Elle ne leur montre rien de technique : la santé
du socle, le bloc d'alimentation, l'alerte de test et les outils de la rubrique **Service** ne
paraissent que pour un compte de l'équipe (support ou administrateur du serveur) ou une connexion
directe au broker.

Pour se connecter, deux cas :

- **Un serveur Terrariums** : quand l'application connaît son serveur (balise
  `terrarium-serveur` de `index.html`, ou serveur qui la sert), « Se connecter » mène droit au
  compte ; sinon, son adresse `https://…` suffit. Donne ton adresse e-mail, recopie le
  code à six chiffres reçu (valable dix minutes) : le compte s'ouvre, sans mot de passe. L'application
  propose ensuite une **clé d'accès** (passkey) : les fois suivantes, un geste suffit (empreinte,
  visage ou code du téléphone), sans e-mail. **Ton compte** (en tête des **Réglages de l'application**) liste les
  clés, exporte les données du compte et le supprime.
- **Un broker MQTT** (support, développement) : à l'adresse `#/technique` de l'application, son
  adresse `wss://…:8884/mqtt`, l'identifiant et le mot de passe qu'il t'a donnés ; **Tester la
  connexion** dit tout de suite si c'est bon.

**Ajouter un socle**, sous la liste, lance l'**installation d'un socle**, en trois étapes :

1. **L'étiquette** : scanne le QR (sous le socle, sur la boîte, ou sur son écran), ou recopie la
   référence (`terraXXXXXX`) et le code d'appairage. Une étiquette récente porte un lien : l'appareil
   photo du téléphone l'ouvre directement, et l'application démarre avec tout déjà rempli.
2. **Le Wi-Fi** : l'application donne le nom du réseau du socle (`terrarium-config-…`) ; rejoins-le,
   choisis ton Wi-Fi sur la page qui s'ouvre, puis reviens. L'application coche ce qu'elle voit :
   Wi-Fi rejoint (avec la force du signal), serveur joint, heure réglée, code vérifié (ou « socle
   relié à ton compte » avec le serveur Terrariums). Un mauvais code ramène à l'étiquette ; un socle
   qui n'arrive pas au bout de quatre minutes donne les causes habituelles. **Terminer plus tard**
   garde le socle dans la liste.
3. **Les réglages de départ** : le nom du terrarium, l'animal qui y vit (il remplit les consignes
   proposées pour son espèce, voir « Régler »), les consignes de jour et de nuit de chaque zone
   (et leurs noms), horaires fixes ou au rythme du soleil. La coupure de sécurité est rappelée.

**C'est prêt** montre le terrarium de l'espèce choisie et les premières minutes de chauffe, et
propose d'activer les alertes.

L'application peut s'installer comme une vraie application (bouton « Installer l'application », ou
Partager → Sur l'écran d'accueil sur iPhone). Elle fonctionne alors hors ligne pour sa partie
interface, et se met à jour toute seule en proposant « Recharger ».

En haut de la liste, le bouton rond ouvre les **Réglages de l'application** (on y vient aussi par
l'onglet Réglages d'un terrarium) : le compte, la langue, le thème (clair, sombre, ou celui du
téléphone), le code de verrouillage et l'aide. **Organiser mes socles** y range la liste : ordre (flèches), noms, **groupes**
(« Maison », « Élevage »…, un socle descendu en fin de groupe passe dans le suivant), **vue
compacte** (une ligne par socle et ses deux températures, pour qui en a beaucoup) et **actions
groupées** : entretien de 30 minutes ou levée des défauts sur tous les socles cochés, avec le compte
de ceux qui ont confirmé.

**Code de verrouillage** (Réglages de l'application) : avec un code, le mot de passe du broker et
les codes d'appairage sont chiffrés sur le téléphone, et l'application se verrouille après le délai
choisi. Qui prend le téléphone ne peut plus chauffer un animal. Le code ne se retrouve pas : en cas
d'oubli, « Tout effacer » et réappairer (les codes sont sur les socles).

**Avec le serveur Terrariums** (`serveur/` du dépôt, auto-hébergé) à la place d'un broker nu, chaque
socle est rattaché à ton compte par la preuve de son code d'appairage, l'historique est gardé même
application fermée, et le téléphone est prévenu par notification push. L'application le détecte
toute seule à la connexion.

**Partager un socle** (Réglages de l'application, avec le serveur Terrariums) : pour un pet-sitter
ou un proche. Choisis « Lecture seule » (voit les températures et les courbes, reçoit les alertes,
ne change rien) ou « Peut régler » (consignes et horaires, mais ni partager ni retirer le socle),
et jusqu'à quand (une semaine, deux, ou sans fin) ; « Créer un lien d'invitation » donne un lien à
usage unique, valable 48 heures, à copier ou envoyer. La personne l'ouvre, se connecte ou crée son
compte par e-mail, et le socle apparaît chez elle. Le lien « Peut régler » contient le code du
socle (dans la partie de l'adresse qui ne quitte pas le téléphone) : ne l'envoie qu'à elle. La même
page montre qui a accès, les invitations en attente, et retire un accès d'un geste ; à la date
choisie, il s'arrête tout seul. Pour ton propre deuxième téléphone, rien à partager : connecte-toi
avec ton compte.

## 7. Régler

L'accueil d'un terrarium le montre en photo, dans le décor de son espèce : une lueur orange du côté
du point chaud et une bleue du côté de la zone fraîche s'allument quand leur tapis chauffe
(atténuées quand la zone attend son tour). Au-dessus, une ligne d'état (tout va bien, entretien,
vacances ; jour, nuit ou plage en cours, et jusqu'à quand) ; en dessous, les deux zones en grand et
trois raccourcis : **Entretien** (15 minutes, 30 minutes ou 1 heure ; **Reprendre** pendant qu'il
court), **Vacances** et **Aide**. Un défaut fait apparaître une carte en haut de l'accueil, avec
son conseil et **Lever les défauts**. Le nom du terrarium ramène à la liste.

Quatre onglets en bas de l'écran : **Accueil**, **Courbes**, **Horaires** et **Réglages**. Ce
dernier range les rubriques du terrarium (**Nom et animal**, **Températures**, **Sécurité**,
**Alertes**), celles du socle (**Journal**, **Appareil**, **Service**, **Mises à jour**) et la porte
des réglages de l'application. La flèche d'une rubrique ramène à l'écran d'où l'on vient.

Un appui sur une zone ouvre son écran : un cadran pour la mesure, la cible en grand, réglée par
− et + de 0,5 °C en 0,5 °C, pour le jour ou pour la nuit ; elle part au socle une seconde après le
dernier appui. La rubrique **Températures**, l'onglet **Horaires** et la rubrique **Sécurité**
donnent tout le reste.

**Nom et animal** : le nom du terrarium et l'espèce qui y vit. L'espèce choisit la photo du
terrarium (dans la liste, sur l'accueil, à l'installation) et propose des températures de départ,
envoyées au socle par **Appliquer ces températures** après confirmation (pas tant que des plages
horaires sont actives : ce sont elles qui portent les consignes). Elle n'est gardée que sur
l'appareil, comme le nom : un autre téléphone, ou un proche invité, choisit la sienne.

| Espèce | Point chaud, jour / nuit | Zone fraîche, jour / nuit |
|---|---|---|
| Gecko léopard | 32 / 26 °C | 26 / 22 °C |
| Python royal | 32 / 26 °C | 27 / 23 °C |
| Pogona | 36 / 22 °C | 27 / 20 °C |
| Gecko à crête | 26 / 20 °C | 22 / 18 °C |
| Serpent des blés | 29 / 20 °C | 24 / 18 °C |
| Autre animal | aucune proposition | aucune proposition |

Ce sont des repères de départ, sous la coupure de sécurité (40 °C d'origine) : à ajuster à
l'animal, au terrarium et à la mesure d'un thermomètre indépendant.

| Réglage | Ce que c'est | Valeur de départ |
|---|---|---|
| Consigne jour / nuit | Température visée, au point chaud | selon l'espèce |
| Début du jour / de la nuit | Heures de basculement | 08:00 / 20:00 |
| Rampe | Passage progressif d'une consigne à l'autre, en minutes | 45 |
| Coupure max | Au-dessus, la zone se verrouille en défaut. Sécurité absolue. | 40 °C |
| Calibration | Décalage ajouté à la mesure, si la sonde lit faux | 0 |

La régulation **apprend la plaque** toute seule à la première montée en température : quelques
impulsions de chauffe dosées (environ cinq minutes), dont elle tire la vitesse de chauffe du tapis et
le retard de la sonde, gardés en mémoire. Elle tient ensuite la consigne à ±0,5 °C au moins 95 % du
temps, sans dépasser de plus de 1 °C. **Réapprendre la plaque** la refait, après un changement de
tapis ou de substrat. Tant qu'une plaque n'est pas apprise, la zone peut attendre jusqu'à 45 minutes
avant de chauffer, le temps d'avoir assez de marge sous la consigne pour l'apprendre.

Rubrique **Sécurité** : la coupure max de chaque zone, et l'alimentation telle que l'atelier l'a
réglée (le bloc, et si deux tapis peuvent chauffer ensemble ou à tour de rôle) ; elle ne se change
que dans **Service**, quand le bloc ou les tapis changent, après une confirmation. Rubrique **Appareil** : le cyclage saisonnier, les statistiques, la santé du
socle, les sauvegardes de réglages.

Avec le firmware 3.5, l'application règle aussi ce qui suit (le soleil dans Horaires, la zone
prioritaire dans Sécurité, le reste dans Appareil) ; dans
l'interface locale, c'est **Réglages → Réglages généraux** :

- **Jour et nuit calés sur le soleil** : latitude et longitude (deux décimales suffisent), et un
  décalage éventuel ; le lever et le coucher remplacent alors les horaires fixes, au fil des saisons.
- **Zone prioritaire** : quand l'alimentation ne suffit pas aux deux tapis à la fois, elle reçoit la
  plus grande part du temps de chauffe.
- **Prix du kWh** : le coût de la chauffe apparaît dans les statistiques et le rapport.
- **Écran la nuit** (atténué, normal ou éteint) et **LED de la carte**. Le jour, l'écran reste
  allumé ; sa luminosité baisse une minute après le dernier appui et l'image glisse d'un pixel de
  temps en temps, pour que la dalle ne marque pas. Éteint la nuit, il se rallume seul au matin.
- **Rapport quotidien** : un résumé de la journée, envoyé avec les alertes à l'heure choisie.

### Plages horaires, saisons, préchauffage et vacances

L'onglet **Horaires** s'ouvre sur la journée en cours : la période ou la plage du moment, ses cibles
et l'heure du prochain changement, et une frise des 24 heures où un trait marque l'instant présent.
Deux lignes mènent plus loin.

**Plages et saisons** :

- **Plages horaires** : jusqu'à quatre moments par jour (un matin, un pic de chaleur, un
  après-midi, la nuit…) au lieu du seul jour et nuit. Chaque plage a une heure de début, un nom et
  une consigne par zone ; elle dure jusqu'au début de la suivante, et la plus fraîche compte comme
  la nuit (écran atténué). Deux débuts sont séparés de 15 minutes au moins. Un appui sur une plage
  l'ouvre pour la modifier ou la retirer ; « Ajouter une plage » en propose une au milieu du plus
  grand creux de la journée. Les plages se préparent coupées, puis s'activent d'un interrupteur :
  tant qu'elles sont actives, les consignes jour et nuit des zones et le soleil ne servent plus, et
  l'écran d'une zone montre la consigne de la plage en cours.
- **Jours** : les mêmes plages tous les jours, ou un jeu pour la semaine et un autre pour le samedi
  et le dimanche (le week-end part des plages de la semaine).
- **Suivre les saisons** : l'hiver (du 1er décembre au 28 février par défaut), les consignes
  baissent (2 °C par défaut) et la journée raccourcit (une heure par défaut, moitié le matin, moitié
  le soir), avec un passage progressif de deux semaines avant et après. Une phrase dit ce que
  devient la journée au milieu de l'hiver ; « Régler l'hiver » change les dates, la baisse, le
  raccourcissement et la durée du passage. Ce calendrier s'ajoute au cyclage saisonnier de la
  rubrique Appareil.
- **Préchauffage** : le socle apprend combien de degrés chaque zone gagne par heure et commence
  assez tôt pour qu'une consigne plus chaude soit atteinte à l'heure dite (trois heures d'avance au
  plus). Les baisses gardent leur rampe.

**Mode vacances** : la date de départ et celle du retour (le jour du retour est compris), les
consignes habituelles ou 2 °C de moins, et des alertes plus tôt (une dérive annoncée dès 2 °C
d'écart). Le socle bascule seul au départ et revient seul aux consignes habituelles au retour ;
l'accueil du socle porte le bandeau « Vacances » pendant ce temps. Dans **Organiser**,
« Vacances… » programme les mêmes dates pour tous les socles cochés.

Le journal du socle note les changements de plage, les modifications des plages, le début et la fin
des vacances.

## 8. Lire l'état

- **en ligne** : le socle publie. **silencieux** : il est annoncé en ligne mais n'a rien publié
  depuis plus de deux minutes — vérifie son Wi-Fi. **hors ligne** : le broker ne le voit plus. Dans
  tous les cas, le socle continue de réguler tout seul.
- Hors ligne, l'application montre les dernières températures reçues avec leur heure (« relevé à
  14:12 ») et ce qu'il faut vérifier ; « Réessayer » interroge le socle, « Page locale » ouvre sa
  page sur le réseau de la maison. Les réglages attendent son retour ; un message le signale.
- **chauffe** : le tapis de cette zone est alimenté en ce moment. **demande** : ce que la régulation
  réclame, de 0 à 100 %.
- **dérive** : la température s'éloigne de la consigne depuis un moment sans qu'un défaut soit
  déclaré. Souvent : couvercle ouvert, pièce froide, tapis vieillissant.
- **trop chaud** : la zone dépasse sa consigne depuis un moment alors qu'elle ne chauffe pas
  (pièce trop chaude, lampe). Le socle n'y peut rien : il faut refroidir la pièce ou baisser la lampe.
- **DÉFAUT** : le chauffage de la zone est coupé et verrouillé. Le libellé dit pourquoi (SONDE,
  SURCHAUFFE, SONDE FIGEE, CHAUFFE SANS EFFET) et un conseil s'affiche dessous. Une fois la cause
  corrigée, **Lever les défauts**.

Sur le socle lui-même, sans câble ni téléphone :

- **L'écran** affiche en bas l'adresse IP, ou ce qui ne va pas (WIFI --, un code MQTT, AP config,
  ENTRETIEN). Un **appui court sur BOOT** passe aux courbes des 6 dernières heures, puis aux
  pages réseau, sondes et système ; **3 s** affichent le QR d'appairage ; **10 s** ouvrent le
  réseau de configuration (changer de box).
- **La LED bleue** : clignotement rapide, une zone en défaut ; allumée fixe, identification ou essai
  en cours ; clignotement lent, réseau de configuration ouvert ; un éclair par seconde, pas de
  Wi-Fi ; double éclair, MQTT refusé ; un bref éclair toutes les cinq secondes, tout va bien.

## 9. Courbes et statistiques

Les courbes sur 6 h et 24 h viennent du socle, précises à la minute. Sur 7 et 30 jours,
l'application ajoute les points qu'elle a notés en passant : ouvrir l'application de temps en
temps suffit à remplir ces courbes. Molette ou pincement pour zoomer, glisser pour se déplacer,
double-clic pour revenir. **Exporter en CSV** donne le fichier pour un tableur.

Les statistiques sur 24 h (min, max, moyenne, part du temps hors plage, heures de chauffe, kWh)
disent si un terrarium **tient** ses valeurs, pas seulement s'il les atteint.

La rubrique **Journal** raconte ce qui s'est passé, jour par jour : alertes et retours à la
normale, réglages modifiés (depuis l'application ou la page locale), passages en jour et en nuit,
coupures de courant, accès du support, mises à jour. Filtres **Alertes**, **Réglages** et **Socle**.
Le socle garde ses derniers événements ; les plus anciens s'effacent d'eux-mêmes.

## 10. Être prévenu

- **Notifications du navigateur** : un défaut ou une dérive affiche une notification tant que
  l'application est ouverte (même en arrière-plan). Rubrique **Alertes**.
- **Sur le téléphone, application fermée** : le socle appelle lui-même une adresse web à chaque
  alerte. Le plus simple : dans la rubrique **Alertes**, active « Alerte envoyée par le socle » ;
  l'application tire au sort un sujet [ntfy](https://ntfy.sh) privé, le donne au socle, et te
  montre comment y abonner ton téléphone (application ntfy gratuite, sans compte). Le sujet n'est
  gardé que sur ce téléphone : qui le connaît peut lire les alertes. Une autre adresse (webhook,
  ntfy à toi) se règle dans Service, ou dans « URL d'alerte » de l'onglet Réseau de la page locale
  (mode technique) ;
  détails dans `docs/alertes-telephone.md`. Avec le serveur Terrariums : « Activer les
  notifications du serveur » dans la rubrique Alertes, et c'est le serveur qui pousse les alertes,
  titrées du nom que tu donnes au socle ; un socle hors ligne n'est annoncé qu'après cinq minutes,
  et son retour aussi.
- **Alerte de test** : « Envoyer une alerte de test », dans la rubrique Alertes, la fait partir du
  socle par son adresse d'alerte (et, avec le serveur, une notification d'essai) : de quoi vérifier
  toute la chaîne avant d'en avoir besoin.
- **Rapport quotidien** (interface locale, Réglages généraux) : à l'heure choisie, un résumé de la
  journée — températures, heures de chauffe, kWh, coût, défauts — envoyé à l'URL d'alerte (en
  priorité basse sur ntfy) et sur le sujet MQTT `rapport`.
- **Savoir qu'il est vivant** : l'URL de heartbeat appelée toutes les cinq minutes ; avec
  [healthchecks.io](https://healthchecks.io), tu es prévenu quand le socle se tait.
- **Domotique** : la découverte Home Assistant est activable dans l'onglet Réseau ; `/metrics`
  expose les mesures pour Prometheus.

## 11. Entretenir

- **Entretien** (raccourci de l'accueil du terrarium) : coupe le chauffage le temps de nettoyer, puis reprend tout
  seul à l'heure dite.
- **Sauvegarde des réglages** (rubrique Appareil) : un fichier JSON avec consignes, horaires et
  réglages de l'appareil, à réimporter sur un socle de rechange.
- **Sauvegarde de la configuration du socle** (interface locale en mode technique, onglet Appareil) : zones, réglages,
  sondes liées et alertes dans un fichier, à restaurer sur une carte de remplacement. Le Wi-Fi et
  les mots de passe n'y sont pas ; l'URL d'alerte, si.
- **Résumés journaliers** (interface locale, onglet Appareil, ou `jours`) : un an de journées —
  températures, heures de chauffe, kWh et coût. La rubrique **Service** de l'application montre le
  dernier mois, le journal du socle et le rapport du jour.
- **Sauvegarde du socle à distance** (rubrique Service) : la même sauvegarde, téléchargée ou
  restaurée depuis l'application, mais sans les adresses d'alerte et de heartbeat, qui ne quittent
  jamais le socle par Internet (restaurée, elle garde celles du socle).
- **Alertes et surveillance** (rubrique Service) : l'adresse des alertes et celle du heartbeat se
  remplacent depuis l'application ; seul leur serveur s'affiche ensuite (`ntfy.sh`), jamais
  l'adresse entière. Le Wi-Fi, lui, ne se règle que sur l'interface locale.
- **Exports** (Réglages de l'application, ou les Courbes d'un socle) : le **carnet du mois** en PDF —
  le mois en cours ou le précédent : résumé par zone, courbes jour par jour, consommation, alertes
  du journal et tableau — à partager ou garder ; et **toutes les mesures** en CSV pour un tableur :
  30 jours, une ligne toutes les 5 minutes ; un an, à 5 minutes avec le serveur Terrariums, sinon une
  ligne par jour (le socle garde 14 jours de mesures fines et un an de résumés). Avec un serveur
  Terrariums qui envoie des e-mails, **Carnet par e-mail** fait arriver le 1er de chaque mois un
  résumé du mois écoulé (températures de chaque zone, temps près de la consigne, alertes vues par
  le serveur) pour tous les socles du compte ; à l'activation, celui du mois écoulé part tout de
  suite.
- **Copier des réglages** (Réglages de l'application, ou carte Sauvegarde de la rubrique Appareil) :
  d'un socle à l'autre, ou depuis un fichier, par familles — consignes (et coupure), horaires et
  rampe, alertes et rapport. L'aperçu montre l'avant et l'après de ce qui change ; une zone en défaut
  sur la cible n'est pas touchée ; « Annuler » remet tout comme avant. **Exporter** écrit les
  réglages d'un socle dans un fichier chiffré par un mot de passe (introuvable si on l'oublie) ;
  **Importer** relit ce fichier, un ancien export, ou la sauvegarde de la page locale du socle.
- **Redémarrer**, **Effacer l'historique** : rubrique Appareil. L'historique local de l'application est
  effacé en même temps.

## 12. Mettre à jour

- **L'application** se met à jour seule : un message « Nouvelle version disponible — Recharger »
  apparaît. Rien n'est forcé au milieu d'un réglage.
- **Le firmware** : dans l'application, rubrique **Mises à jour**, la carte **Mise à jour du firmware** dit
  si une version plus récente est publiée et un bouton la fait **télécharger et installer par le socle
  lui-même** (signature vérifiée si le socle l'exige). Sinon : l'atelier (USB), onglet
  Réseau de l'interface locale en mode technique (envoi du fichier `.bin`, ou « Mise à jour depuis
  GitHub »), ou OTA
  depuis l'IDE si un mot de passe OTA est défini. Le chauffage continue pendant le téléchargement ou
  l'envoi : il ne s'arrête que quelques secondes, le temps de se connecter, de vérifier l'image et de
  redémarrer (avant le firmware 3.5.0, il était coupé pendant toute l'écriture). Au redémarrage, la
  nouvelle version doit se déclarer saine dans la minute et demie, sinon le socle revient de
  lui-même à la version précédente — et l'application affiche « retour arrière ».
- **Mises à jour automatiques** (activées d'origine) : chaque jour, le socle regarde si une version
  est publiée. Il te prévient (alerte, notification du serveur), puis l'installe **seul la nuit**,
  entre 03:00 et 05:00 par défaut, jamais pendant un défaut, un apprentissage de la plaque, un essai, un entretien ou
  un accès support, et une seule tentative par nuit. Les nouvelles versions arrivent par vagues sur
  quelques jours : la tienne peut venir après celle d'un voisin. Dans la rubrique **Mises à jour**,
  carte **Mises à jour automatiques** : les couper, changer la plage, **reporter de 7 jours** ou
  **vérifier maintenant** (aussi sur l'onglet Réseau de l'interface locale, ou `maj auto non`,
  `maj plage 01:00 02:00`, `maj reporter 7` sur la console). Rien ne s'installe seul sur un socle
  qui n'exige pas d'images signées : la carte le dit, et la mise à jour se lance alors à la main.
- **Jamais en arrière à distance** : une version plus ancienne que celle qui tourne est refusée,
  même signée. Pour revenir en arrière malgré tout, onglet Réseau de l'interface locale en mode
  technique, choisis
  « autorisée cette fois » sous « Version plus ancienne ou inconnue » avant d'envoyer le fichier.

## 13. Sécurité

- Un bilame 70 °C sur chaque plaque, en série avec le tapis, et un fusible sur le 12 V : ce sont les
  protections qui ne dépendent pas du logiciel. Le README (section « Ce qui protège le matériel »)
  détaille le reste.
- Ne laisse pas un animal sur un socle dont les sondes ne sont pas vérifiées au thermomètre
  indépendant.
- Une coupure maximale réglée trop haut n'est pas une sécurité. Garde-la quelques degrés au-dessus
  de la consigne de jour, jamais plus.
- Le socle refuse les réglages hors bornes ; s'il affiche un défaut, c'est qu'il a de bonnes
  raisons. Ne « lève » un défaut qu'après avoir compris sa cause.

## 14. Dépanner

L'arbre de décision complet est dans `docs/depannage.md`. Les trois cas les plus fréquents :

- **Aucune sonde détectée** : résistance de 4,7 kΩ entre data et 3,3 V, masse commune, bornier
  mesuré à l'ohmmètre, sonde sur GPIO4.
- **hors ligne dans l'application** : le socle n'a pas de Wi-Fi ou pas de broker. Son écran affiche
  « AP » s'il n'a pas pu se connecter : il a rouvert le réseau de configuration. Sur place, la
  commande série `wifi <ssid> <mot de passe>` essaie le réseau tout de suite et dit s'il répond.
- **Port USB « accès refusé »** sous Windows : pilote CP210x manquant.

## 15. Diagnostic et aide

**Aide** (Réglages de l'application) cherche dans le guide de l'utilisateur, même hors ligne : tape
un mot (« sonde », « vacances »…), chaque section qui en parle s'ouvre d'un appui. La même page
mène aux questions les plus fréquentes et, avec le serveur Terrariums, à la demande d'aide.

Côté support, ce que montrait le diagnostic de l'application (version, signal, mémoire, dernier
redémarrage de chaque socle) se lit dans la fiche du socle de la console et dans son rapport (onglet
Service, compte de l'équipe).

Sur le socle, la commande série `test usine` vérifie l'écran, les sondes, la mémoire, les
partitions et le Wi-Fi en une fois (`test usine oui` actionne aussi chaque MOSFET une fraction de
seconde : jamais avec un animal dessus).

### Assistance à distance (avec le serveur Terrariums)

Dans la rubrique **Service** d'un socle, la carte **Assistance** sert à écrire au support et à lire
ses réponses (une notification prévient d'une réponse). Si le support a besoin de regarder le
socle, il vous le demande : l'application l'affiche, et vous choisissez **Autoriser le support
(24 h)** ou **Refuser**.

- L'accès dure 24 heures ; le support peut le prolonger pour une recherche poussée (vous en êtes
  prévenu), jamais au-delà de 7 jours. Vous le fermez à tout moment : **Fermer l'accès** dans
  l'application, ou sur la page locale du socle.
- Pendant l'accès, l'écran du socle affiche **Support connecté** ; chaque geste du support est
  noté au journal du socle (rubrique Service, ou page locale).
- Votre code d'appairage ne quitte pas votre téléphone : l'application tire une clé valable le
  temps de l'accès, que le socle accepte et refuse ensuite de lui-même. La coupure de sécurité à
  40 °C reste active quoi qu'il arrive.
