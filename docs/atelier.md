# Atelier : monter des socles en série

La page **Atelier** du site (`/atelier`, réservée à l'équipe : le socle se vend monté) suit
chaque socle du flashage à l'étiquette, flashage compris : elle installe elle-même le firmware
publié sur une carte vierge ou en retard. Elle remplace la ligne de commande
`outils/provisionner.js` pour la fabrication courante. Le script reste disponible pour un
poste sans Chrome.

Elle s'ouvre dans **Chrome ou Edge, sur un ordinateur** : il faut le port série du navigateur
(Web Serial), qui n'existe qu'en HTTPS ou sur `localhost`.

> Règle d'or : **USB et 12 V ne sont jamais branchés en même temps.** La console USB ne sert
> qu'à l'étape 1 (et à l'étape 5 avant le firmware 3.5.1), 12 V débranché. Les étapes 2 à 4 — et
> 5 depuis la 3.5.1 — se font sur le banc, en 12 V, par le broker.

## Avant la première séance : les réglages

| Réglage | À quoi il sert |
|---|---|
| Adresse de l'application | Le lien imprimé dans le QR de l'étiquette (`https://…/#a/<id>/<code>`) : l'appareil photo du téléphone ouvre l'installation, référence et code déjà remplis. Par défaut, le site qui sert l'atelier. |
| Wi-Fi du banc | Le réseau que le socle rejoint pour les étapes 2 à 4. **Rien à saisir d'avance** : au premier socle, la page affiche les réseaux qu'il capte (du plus fort au plus faible), on touche le bon et on tape son mot de passe une fois. Connecté au serveur, il vaut ensuite pour **tous les postes de l'atelier** (le serveur le garde chiffré). La console du socle coupe aux espaces : ni le nom ni le mot de passe ne doivent en contenir. « Retenir sur cet ordinateur » (coché d'office) le garde aussi sur ce poste. |
| Liaison : **serveur Terrariums** | Chaque socle reçoit son compte d'appareil (`POST /api/admin/appareils`) et le garde chez l'acheteur. Le serveur du déploiement (variable Netlify `TERRARIUM_SERVEUR`) est réglé d'office. On s'y connecte avec un **compte de l'équipe** : administrateur, ou **rôle atelier** (voir plus bas). E-mail, « Recevoir un code », code reçu, « Se connecter ». La session reste ouverte tant que l'atelier sert au moins une fois par mois ; elle partage le registre, crée les comptes d'appareil et suit le banc par MQTT (identifiant : l'e-mail). À défaut de compte, le jeton d'administration (utilisateur MQTT `admin`) reste possible dans « Réglages avancés du serveur ». Le serveur doit accepter l'adresse de l'atelier dans `ORIGINES`. |
| Liaison : **broker de l'atelier** | Le socle se rode sur votre broker (HiveMQ, Mosquitto…). À l'expédition, l'atelier peut lui faire oublier ce broker (`mqtt off`, identifiants compris) : l'acheteur réglera le sien. |
| Liaison : **aucune** | Sans broker : les sondes, l'essai de chauffe et le rodage se font sur la page locale du socle en mode technique (`http://terraXXXXXX.local/#technique`, lien donné par l'atelier), et l'opérateur les valide dans l'atelier. |
| Durée du rodage | 24 h par défaut, de 1 à 168 h. |
| Seuils du rodage | Relié au serveur, le rodage se juge aussi sur les mesures qu'il garde à la minute : consigne tenue à **±0,5 °C au moins 95 %** du temps, **dépassement de 1 °C** au plus (l'exigence du banc de précision ; montées, descentes, plus chaude sans chauffer et tapis à fond mis à part, comme au banc), consigne **atteinte en 90 min** au plus, mesures reçues sur **95 %** du rodage. Gardés dans la fiche au lancement du rodage. Un poste qui gardait les anciens seuils par défaut (±1 °C, 90 %, 1,5 °C) passe à ceux-ci ; des seuils choisis autrement restent. |
| Suivi rapproché pendant le rodage | Coché d'office (firmware 3.6) : un relevé complet toutes les 5 s, que le serveur garde (console, onglet Suivi) ; coupé au verdict. |
| Étiquette | Marque et produit imprimés en tête, adresse d'aide courte, largeur du rouleau (62 mm par défaut) ou feuille A4, nombre d'exemplaires (deux : sous le socle et sur la boîte). La plaque signalétique (fabricant, adresse, alimentation, numéro de série) s'imprime en plus quand le fabricant et son adresse sont remplis. |
| Essais de chauffe : pente minimale | 0 par défaut : le verdict du socle suffit. Au-dessus (en °C par minute), une zone qui chauffe moins vite échoue (firmware 3.6.0 et plus). |
| Opérateur | Ton nom ou tes initiales, sur cet ordinateur : ils signent les contrôles avant le 12 V et le contrôle de sortie. |
| Console USB : « Démarrer seul quand une carte est branchée » | Coché d'office. Une carte branchée sur un port que Chrome connaît déjà lance l'étape qui l'attend : 1 pour une carte neuve ou vierge, 5 pour un socle prêt. La première carte, Chrome demande le port ; ensuite il le reconnaît seul (pour toutes les cartes si leur puce USB porte le même numéro de série, sinon la fenêtre revient à chaque carte). « Nouveau socle » ne demande plus le port quand un seul est autorisé et branché. |
| Alertes (connecté au serveur) | « Par e-mail » (coché d'office) et « Notifications sur cet ordinateur ». Fin de rodage, incident, socle disparu pendant le rodage : l'équipe de l'atelier est prévenue, page fermée ou non ; les alertes proches arrivent ensemble. |

**Connecté au serveur, le registre est partagé** : tous les postes voient les mêmes socles et
les mêmes lots, à quinze secondes près. Sans serveur (broker de l'atelier, aucune liaison), il
reste gardé par **ce navigateur**. Dans les deux cas, ce navigateur garde aussi la session du
compte et, si on le fait retenir, le mot de passe du Wi-Fi du banc (chacun sous sa propre clé,
jamais dans le registre exporté). Le mot de passe du broker de l'atelier et le jeton
d'administration ne sont gardés que jusqu'à la fermeture de l'onglet.

**Le code d'appairage, le mot de passe de la page locale et celui du Wi-Fi d'installation ne
vont jamais au registre.** Connecté au serveur, le poste qui monte le socle les verse au
**coffre du serveur** (chiffrés par une clé tirée du jeton d'administration ; chaque lecture
entre au journal d'audit). Un autre poste qui doit continuer les étapes 2 ou 3 (commandes
signées par le code) clique « **Reprendre le code du coffre du serveur** » : le socle vérifie le
code avant qu'il soit pris. À l'étape 5, les mots de passe reviennent du coffre plutôt que d'en
tirer de nouveaux. Sans serveur, « Reprendre sur ce poste » : 12 V débranché, USB branché une
minute, l'atelier relit le code sur la console et tire un nouveau mot de passe de la page
locale (seule l'étiquette le portera). À l'**expédition**, le coffre efface tout (le code ne vit
plus que sur l'étiquette) ; un **prototype de l'équipe** se marque « Garder après l'expédition »
(ligne « Coffre du serveur » de la fiche) : ses mots de passe restent relisibles, depuis
l'atelier ou la fiche du socle dans la console.

## Les membres de l'atelier : le rôle « atelier »

Pour qu'un membre de l'équipe monte des socles sans accès aux clients :

1. Il ouvre l'application une fois et crée son compte avec son e-mail (code reçu par e-mail).
2. Un administrateur ouvre la console (`/console/`), onglet **Comptes**, sa fiche, puis
   « **Donner le rôle atelier** » (ou, sur le serveur : `node serveur.js utilisateur atelier
   <e-mail> oui`).
3. Il ouvre la page Atelier sur son ordinateur et se connecte avec son e-mail : le registre, le
   Wi-Fi du banc et les lots de l'atelier arrivent seuls.

Le rôle atelier permet : se connecter à la page Atelier, créer le compte d'appareil d'un socle
**sans propriétaire**, piloter sur le broker les socles **en cours de montage** (au registre,
pas encore expédiés, sans propriétaire), et voir les socles **en ligne** qu'il peut reprendre
sans USB : ceux que personne ne possède et qui ne sont pas expédiés, et ceux de son propre
compte. Il ne permet pas : la console, les comptes, les clients, les socles vendus. Un socle
rattaché à un client sort de son ressort, même au registre ; un socle expédié aussi, même si
son acheteur ne l'a rattaché à aucun compte (un administrateur, lui, le voit en ligne).

## Les cinq étapes

### 1. Console (USB, 12 V débranché)

Branchez la carte en USB : l'étape démarre seule si Chrome connaît déjà le port ; sinon,
« Nouveau socle » et choisissez le port. Une carte qui ne répond pas (vierge), ou dont le firmware est plus ancien
que celui de la dernière release publiée, reçoit d'abord ce firmware, dans la fiche même : le
moteur d'ESP Web Tools écrit la carte sur le même port, et une barre suit la connexion,
l'effacement (carte vierge seulement : un socle identifié garde ses réglages et son code
d'appairage), l'écriture (part écrite, temps restant) et le redémarrage ; puis l'atelier reprend
la console seul. Une installation muette trop longtemps s'abandonne d'un bouton ; après un échec,
la fenêtre d'ESP Web Tools (en anglais) reste proposée en secours. L'installation est notée au
journal du socle. Chaque étape a sa barre : vérifications de la console, arrivée du socle sur le
banc, identification des sondes (ce que la sonde serrée a pris), essais de chauffe (ce que la
zone a gagné), rodage.
L'atelier enchaîne alors :

1. `jeton` et `version` : identifiant, code d'appairage, version du firmware et du protocole.
2. Les réseaux Wi-Fi que le socle capte (scan Improv) : celui du banc s'il y est, sinon la page
   demande lequel prendre (premier socle, ou réseau du banc invisible : 5 GHz seulement, ou trop
   loin — « Essayer quand même » reste possible).
3. `test usine` : écran, sondes, mémoire, partitions, Wi-Fi, courant. Un échec arrête tout,
   avec l'organe en cause.
4. `motdepasse web <mdp> admin` : le mot de passe de la page locale est tiré dans le
   navigateur (12 caractères, sans `i l o 0 1`). Il sera imprimé sur l'étiquette.
5. `wifi <ssid> <mdp>` : le socle essaie le Wi-Fi du banc et ne l'enregistre que s'il répond.
6. `mqtt …` : le compte sur le serveur ou le broker de l'atelier.

Débranchez ensuite l'USB et branchez le 12 V : le socle rejoint le banc.

### 2. Sondes

**D'abord, hors tension, les contrôles que le logiciel ne voit pas** : fusible 3 A sur le 12 V,
un bilame 70 °C en série avec chaque tapis, thermofusible collé sur chaque plaque, masse en
étoile, convertisseur à 5,00 V à vide, borniers serrés, pas de court-circuit entre 12 V et masse
à l'ohmmètre. Cochez-les un à un puis « Contrôles faits » : l'heure et l'opérateur entrent dans
la fiche. Rien ne s'identifie avant. Un socle repris déjà monté (12 V rebranché) en est dispensé.

Dès que le socle est en ligne, l'atelier lit le bus (deux sondes attendues). Cliquez
« Identifier la zone 1 » et serrez la sonde de cette zone dans la main. Le socle la reconnaît
dès qu'elle a pris 1 °C (2 min au plus) et la lie à sa zone ; **l'identification de la zone 2
démarre alors d'elle-même** : prenez la seconde sonde. Si aucune sonde ne bouge, l'atelier le
dit : serrez plus longtemps, sinon vérifiez le câblage.

### 3. Chauffe

Posez les sondes sur leurs plaques et branchez les tapis, puis cliquez « Lancer les essais de
chauffe ». Chaque zone chauffe seule à pleine puissance, 10 minutes au plus, jusqu'au verdict
du socle : c'est bien sa sonde qui monte, une autre monte à sa place (sondes inversées), ou rien
ne bouge (12 V, tapis, bilame, MOSFET, ou fils de commande ailleurs que sur les bornes RX2 et
TX2 de la carte). **Ne laissez pas un essai sans surveillance.**

Avec le firmware 3.6.0, l'essai est un essai **d'atelier** : il ne regarde ni l'heure ni la
consigne du moment (le soir, la consigne de nuit d'une zone fraîche, sous la température de
l'atelier, ne le refuse plus) et s'arrête par sécurité à +5 °C du départ. Le socle rend ses
mesures : hausse, durée, pente en °C par minute, ce qu'a fait l'autre sonde. La fiche les garde.
Une zone sous la pente minimale réglée échoue ; un socle nettement plus lent (ou plus rapide) que
le reste de son lot (quatre socles au moins pour comparer) est signalé : tapis faible, sonde mal
plaquée, plaque d'une autre série.

**« Tout couper »**, en haut de la fiche et du banc, arrête l'essai et l'identification en cours
et suspend la chauffe quatre heures (le plus long que le socle accepte) ; « Rétablir la chauffe »
la rend à la régulation. Le geste sûr reste de débrancher le 12 V.

### 4. Rodage

Le socle tourne seul pendant la durée réglée. **Relié au serveur Terrariums, c'est le serveur
qui le surveille, page fermée ou non** : coupures, défauts de zone et redémarrages sont notés en
direct ; à la fin, il compare la durée de marche du socle à celle du rodage (un redémarrage se
voit même sans avoir été vu passer), **juge les mesures qu'il a gardées à la minute** (seuils
des réglages) et conclut. Pendant le rodage, la fiche montre **en direct** la courbe des deux
zones et de leurs consignes, et le **rapport chiffré** : par zone, consigne atteinte en combien
de minutes, part du temps à ±0,5 °C, dépassement et écart maximal sous la consigne, écart moyen,
minutes au-dessus sans chauffer (tapis alimenté à tort, ou chauffée par la zone voisine) et sous la
consigne tapis à fond (tapis faible ou mal posé), qui font échouer au-delà des seuils,
températures, part du temps où le tapis était alimenté, minutes en alerte ; mesures reçues,
redémarrages, absences, coupures, signal et mémoire. Le rapport reste dans la fiche après le
verdict (« Rapport de rodage » de l'étape 4) ; un rodage qui ne tient pas les seuils échoue,
chiffres à l'appui. L'équipe reçoit une alerte (e-mail groupé,
notification) : rodage réussi, échoué, incident, socle disparu plus de cinq minutes. Un socle
hors ligne à la fin est attendu une demi-heure, puis le rodage échoue.

**Le rapport détaillé**, pendant et après le rodage (le serveur le refait à la demande avec les
mesures qu'il garde ; la fiche n'en garde que la synthèse) :

- **La courbe**, minute par minute : températures et consignes des deux zones, la bande de
  tolérance autour de chaque consigne, et dessous, par zone, l'**état de chaque minute** (en
  régime dans la tolérance, hors tolérance, en route vers la consigne, plus chaude sans chauffer,
  tapis à fond) et la **part de chauffe** ; les événements notés par le serveur (redémarrage,
  coupure, absence, mise à jour) et les points à vérifier en repères. **Molette** : zoomer ;
  **glisser** : se déplacer ; **double-clic** : tout le rodage ; boutons 24 h, 6 h, 1 h. Au
  **survol** (ou aux **flèches du clavier**, la courbe ayant le focus : minute par minute ; pages :
  heure par heure ; + et − : zoomer ; 0 : tout ; Échap), une bulle donne l'heure et les valeurs
  exactes : température, consigne et écart, demande, part de chauffe, état de la minute, alerte,
  signal, mémoire, durée de marche, événements et points à vérifier de cet instant.
- **Les points à vérifier**, datés, du plus marquant (« Grave » : ce qui fait ou ferait échouer
  le rodage) au moins marquant (« À surveiller », « Pour information ») : sorties de la tolérance
  en régime (durée, écart maximal), zone plus chaude sans chauffer, tapis à fond qui ne suffit
  pas, alertes du socle, consigne atteinte trop tard (mise en température, ou après une rampe),
  trous dans les mesures, redémarrages, plantages, coupures, absences, mises à jour, signal Wi-Fi
  faible, mémoire libre basse ou en baisse (fuite ?), plaque pas apprise à la fin, et les écarts
  au reste du lot. Filtrables par gravité ; **un clic amène la courbe à leur moment**.
- **Les paliers, en régime** : chaque consigne tenue dix minutes au moins (jour, nuit, réglage),
  avec la part du temps à ±0,5 °C, l'écart moyen, le biais (la zone tient-elle au-dessus ou en
  dessous ?), l'écart-type (oscille-t-elle ?), les températures extrêmes et la part de chauffe
  qu'il lui faut. Un clic sur la période l'amène sur la courbe.
- **Les montées et descentes** : la mise en température, puis chaque changement de consigne
  (rampe du matin ou du soir, réglage) : arrivée à la tolérance (et retard sur la fin de la
  rampe), vitesse, écart pendant la rampe, dépassement à l'arrivée.
- **La plaque apprise, comparée au lot** (firmware 3.6) : vitesse de chauffe à pleine puissance
  et retard de la sonde que la régulation a appris, pente à l'essai de chauffe, chauffe en
  régime et tenue, face à la médiane des autres socles du lot (rapports gardés au verdict, quatre
  socles au moins) ; signalé hors de 60 à 160 % de la médiane, avec la piste (tapis faible ou mal
  plaqué, sonde mal plaquée, pertes…).
- **Rapport détaillé (JSON)** : tout le rapport, les essais, les incidents et la comparaison au
  lot, pour le dossier qualité ; **Mesures du rodage (CSV, à la minute)** : le tableur du serveur
  (point-virgule, virgule décimale, heure de Paris).

Avec le broker de l'atelier, c'est la page qui surveille, tant qu'elle reste ouverte, et qui
conclut à la fin de la même façon. Il en va de même si le serveur n'a pas pu recevoir la fiche
du socle (écriture refusée, réseau) : la page le dit, et suit le rodage elle-même en attendant. Avec un redémarrage ou un défaut, le rodage échoue. On peut
le recommencer, l'accepter malgré tout (c'est noté au journal du socle) ou mettre le socle de
côté.

**Passer le rodage** : un bouton de l'étape 4 l'arrête pour un socle, et le réglage « Passer le
rodage » (Réglages de l'atelier) envoie chaque socle directement à l'étiquette après ses essais
de chauffe. Dans les deux cas, c'est noté au journal du socle et au registre (« rodage passé »).

### 5. Étiquette et expédition

**Contrôle de sortie** : avant l'étiquette, l'atelier relit le socle. Aucun défaut, pas de
chauffe suspendue, consignes et alimentation d'usine, mises à jour automatiques actives, accès
support fermé, page locale protégée. Un écart retient l'étiquette et s'affiche ; « Remettre
d'usine et préparer » corrige ce qui se corrige d'ici (consignes, alimentation, accès support,
chauffe suspendue). Un défaut se lève à la main, sa cause réparée. Injoignable par le banc, le
socle n'est pas contrôlé : c'est dit, et la fiche le note.

**L'étiquette du client** porte la marque, « Scannez pour installer » et le QR du lien
d'installation, la référence et le code (pour une saisie à la main), le **Wi-Fi d'installation
en QR** (mot de passe tiré à l'étape 1 : l'appareil photo du téléphone rejoint le réseau sans rien
recopier), l'identifiant et le mot de passe de la page locale, l'adresse d'aide. Rien qui ne
parle qu'à l'atelier. Chaque exemplaire s'imprime sur sa page, à la taille du rouleau, sans marge.

**Sans USB (firmware 3.5.1 et plus, socle resté sur le banc)** : « Préparer et imprimer, sans
USB ». Par une commande signée (`expedier`), le socle oublie le Wi-Fi du banc (et le broker de
l'atelier si le réglage est coché), vide son historique, puis **affiche « Pret a expedier » et
sa référence** jusqu'à son débranchement ; sa LED fait un triple éclair. L'étiquette part à
l'imprimante aussitôt : collez-la sur le socle qui l'affiche, puis débranchez le 12 V. Rien ne
s'applique avant le prochain démarrage : le socle reste joignable jusque-là. Un firmware plus
ancien ne connaît pas cette commande : l'atelier le dit et l'USB prend le relais.

**Prototype ou bêta-test (firmware 3.6 et plus)** : tant que le socle est en ligne sur le banc,
préparé ou non, « Activer le suivi rapproché » le fait partir avec un relevé complet toutes les
5 secondes pendant 45 jours — le trajet, puis un mois chez le testeur. Le serveur garde alors
tout ce que ce socle échange (console d'administration, rubrique *Suivi* : direct, courbes,
bilan, export JSON) ; le mode d'emploi est dans [`suivi-prototype.md`](suivi-prototype.md).
Pour un testeur prévenu, pas pour un client ; « Couper le suivi rapproché » l'annule, et le
testeur peut le couper lui-même depuis l'application.

**Par l'USB (12 V débranché)** : branchez le socle prêt en USB ; l'étape démarre seule (sinon
« Par la console (USB) » / « Vérifier et préparer »). Elle relit l'identité sur la console.
Ainsi, l'étiquette ne peut pas partir sur un autre socle. L'atelier envoie ensuite :

- `wifi off` : le socle oublie le Wi-Fi du banc et ouvrira son point d'accès de configuration
  dès le premier démarrage chez l'acheteur ;
- `mqtt off`, avec le broker de l'atelier si le réglage est coché ;
- `effacer-historique` : l'acheteur part d'une courbe vierge.

**L'étiquette part à l'imprimante d'elle-même** (« Réimprimer l'étiquette » au besoin), à 62 mm
de large (rouleau d'étiquettes courant ; sur une feuille A4, il suffit de la découper). Elle
porte le QR à lien, la référence, le code d'appairage et le mot de passe de la page locale. Elle
se télécharge aussi en SVG.

Collez l'étiquette sous le socle, puis cliquez « Étiquette collée : marquer comme expédié ».
Le code d'appairage et le mot de passe sont alors **effacés de l'atelier** : ils ne sont plus
que sur l'étiquette. En cas de perte, ils se régénèrent sur la console (`jeton nouveau`,
`motdepasse web …`).

Un firmware antérieur à `wifi off` cherche un réseau nommé « off » et n'efface rien. L'atelier
le signale sans bloquer : chez l'acheteur, ce socle ouvrira son point d'accès au bout de trois
minutes sans réseau.

## Socle déjà en ligne sur le 12 V : le tester sans USB

Un socle déjà réglé n'a pas à repasser par la console : il a gardé son Wi-Fi et sa liaison. Monté
ici ou sur un autre poste, réparé (un fil déplacé, un tapis rebranché), de retour, resté à
l'étape 1 d'un second passage : **rebranchez son 12 V**, il rejoint le serveur (ou le broker de
l'atelier) en une minute au plus.

- La page le **détecte** : « 1 socle en ligne sur le 12 V, hors du banc » en tête de la liste des
  socles, et sa carte dans « Sur le banc », sous « En ligne sur le 12 V, hors du banc » — ses deux
  températures, son firmware, depuis quand il tourne, et d'où il vient (jamais passé par cet
  atelier, resté à l'étape 1, de côté, expédié). « **Socles en ligne (12 V)** » regarde tout de
  suite ; sinon la liste se rafraîchit toutes les quinze secondes.
- « **Tester sans USB** » le met sur le banc **aux essais de chauffe** (aux sondes d'abord si une
  zone n'a pas de mesure), puis au rodage, comme un socle sorti de l'étape 1. Ses sondes déjà
  liées sont relevées dans le socle ; l'essai de chauffe dit si chacune est sur la bonne plaque.
  C'est noté au journal du socle (et l'auto-test usine non refait, s'il venait de l'étape 1).
- **Le code d'appairage** signe toujours les commandes (sondes, essais, lever les défauts). S'il
  est sur ce poste (socle monté ici, pas encore expédié), rien à faire. Sinon la fiche le
  demande : tapez les 24 caractères de l'étiquette (tirets et minuscules acceptés), ou collez le
  lien de son QR ; **le socle le vérifie lui-même**, et un code faux est refusé. Il ne part
  jamais en clair et ne va pas au serveur. « Reprendre sur ce poste (USB) » reste possible.
- **Sans le code**, « Lancer le rodage sans les essais » : le rodage ne fait qu'observer le socle
  (redémarrages, défauts, coupures), il n'a pas besoin du code. C'est noté.
- **Retours en arrière, sans USB** : « Refaire les essais de chauffe » depuis le rodage, ou
  depuis un socle prêt tant qu'il n'est pas préparé pour l'expédition ; « Revoir les sondes
  (étape 2) » depuis les essais, après un verdict « sondes inversées ».
- **À la fin**, un socle qui était en service (déjà expédié, ou rattaché à votre compte) **repart
  tel quel** : « Contrôle terminé ». Rien ne lui est envoyé — il garde son Wi-Fi, ses réglages et
  son historique —, sa fiche sort du banc (« Contrôlé le … ») et le code est effacé de ce poste.
  Le préparer comme un socle neuf (Wi-Fi oublié, étiquette) reste possible, replié. Un socle
  jamais vu de l'atelier offre les deux ; un socle en cours de montage suit l'étape 5 ordinaire.
  « Annuler la reprise » remet aussitôt à sa place un socle expédié repris par erreur.
- **Écarter** : un socle en service chez soi (le sien, sur le même Wi-Fi que le banc) peut être
  écarté de la liste sur ce poste ; il est rangé, replié, avec les socles expédiés encore en
  ligne, d'où il se reprend quand même.

Ce que la page ne peut pas savoir : si le 12 V est là. Une carte restée sur l'USB seul est en
ligne elle aussi ; ses tapis ne chauffent pas, et l'essai de chauffe le dit (« rien ne monte »).
La carte dont la console est ouverte n'est pas proposée.

Relié au serveur, c'est lui qui liste ces socles (`GET /api/atelier/en-ligne`) ; il ne montre
jamais ceux des clients. Avec le broker de l'atelier, la page lit la présence de tous ses socles.

## Lots, mise de côté, registre

- **Lot** : les socles nouvellement enregistrés vont dans le lot en cours. « Nouveau lot » en
  commence un autre.
- **Mettre de côté** (avec une raison) sort un socle de la file. « Reprendre » le remet à son
  étape. Rebrancher un socle déjà connu sur « Nouveau socle » le fait recommencer à l'étape 1
  (retour SAV, réparation).
- **Chercher un socle** : la recherche passe outre le lot et le filtre (référence, nom de lot,
  opérateur, raison de mise de côté, étape) ; un socle prêt ou expédié d'un autre lot se
  retrouve aussi. Chaque filtre affiche le nombre de socles qu'il montre.
- **Qualité du lot** (sous le lot en cours) : socles par état, étapes à reprendre, pente
  médiane des essais de chauffe par zone, tenue moyenne des consignes au rodage.
- **Fil du banc** (sous le banc) : le journal de tous les socles des 24 dernières heures, mêlé.
- **Registre (CSV)** : un socle par ligne avec son lot, son firmware, ses sondes, ses verdicts,
  son rodage et ses dates. Il ne contient aucun secret. Il s'ouvre dans un tableur (séparateur
  `;`). **Registre complet (JSON)** : les lots et les fiches entières (journal, essais,
  rodage et son rapport), sans secret.
- **Dossier de fabrication (JSON)** (bas de la fiche) : la fiche entière, et tout ce que le
  serveur en a gardé **sans plafond** — chaque ligne du journal (la fiche n'en garde que 200),
  chaque incident de rodage, chaque changement d'étape, avec qui et quand. Sans serveur, le
  journal de ce poste seul.
- La **console série** se connecte aussi seule, pour taper des commandes (`help`, `status`,
  `sante`…). Les mots de passe envoyés y sont masqués.

## Dépannage

| Symptôme | Piste |
|---|---|
| Pas de port proposé | Le câble doit transporter les données (pas un câble de charge seul). Sous Windows, le pilote de la puce USB de la carte : CP210x ou CH340. |
| « Le socle ne répond pas à jeton » | Aucun firmware publié à installer (pas encore de release, ou site pas redéployé depuis), ou la carte redémarre en boucle (bouton EN, puis regarder la console). |
| « La carte ne répond pas à son chargeur » | Débrancher et rebrancher l'USB, puis « Reprendre la console » ; si ça recommence, maintenir le bouton BOOT de la carte en cliquant, et le relâcher quand la barre avance. |
| « Après l'installation, le socle ne répond pas » | USB débranché pendant l'écriture (ou fenêtre de secours fermée trop tôt) : « Reprendre la console » recommence l'installation. |
| Les deux sondes à « — » (0 °C), zones en défaut SONDE, dès que les tapis chauffent | La masse : le courant des tapis passe par la masse de la carte ou des sondes. Une seule masse, en étoile, sur le bornier du − de l'alimentation : sources des MOSFET et IN− du LM2596 y arrivent chacun par son fil ; le noir des sondes va au GND de la carte. Puis « Lever les défauts » (étape 3) ou `reset` en USB : le socle garde un défaut même après un redémarrage. |
| Tapis qui ne chauffent pas | Les fils de commande des MOSFET vont sur les bornes RX2 (zone 1) et TX2 (zone 2) de la carte, jamais sur D25 et D26 (ancien schéma) : le firmware ne commande que ces deux-là, et son verdict les appelle « D16 » et « D17 ». Le − du tapis va au drain du MOSFET, la source au bornier ; la masse de la carte doit rejoindre ce bornier (sans elle, la grille n'a pas de référence et le MOSFET ne conduit jamais). Zone en défaut : la lever d'abord. |
| Wi-Fi du banc refusé | Mot de passe, ou réseau en 5 GHz seulement (l'ESP32 n'a que le 2,4 GHz) : la liste des réseaux captés le montre. |
| « Ce compte n'a pas le rôle atelier » | Un administrateur le lui donne : console → Comptes → la fiche → « Donner le rôle atelier ». |
| « Le code de ce socle est resté sur le poste qui l'a monté » | Continuer sur ce poste-là, ou « Reprendre sur ce poste » (USB, 12 V débranché). |
| « Fiche changée entre-temps » | Un autre poste (ou le serveur pendant le rodage) a écrit la fiche juste avant : la sienne est reprise, refaites l'action si besoin. |
| Une carte branchée ne lance rien | « Démarrer seul » décoché, ou Chrome ne connaît pas encore ce port : « Nouveau socle » (une fois). |
| « Serveur injoignable » | Adresse https, ou l'adresse de l'atelier absente de la variable `ORIGINES` du serveur. |
| « Session expirée » | Plus d'un mois sans servir : Réglages, se reconnecter avec le code reçu par e-mail. |
| Le socle n'apparaît pas sur le banc | Le Wi-Fi du banc, puis l'hôte et le port MQTT. `sante` sur la console donne la raison d'un refus du broker. |
| Un socle en ligne n'est pas proposé (« Socles en ligne (12 V) ») | Il met jusqu'à une minute à paraître après le 12 V. Rattaché à un compte client (ou expédié, pour le rôle atelier) : pas du ressort de l'atelier — un administrateur voit combien de socles en ligne sont chez des clients, et détache un socle d'essai dans la console (Comptes). Écarté sur ce poste : « autres en ligne », « Ne plus écarter ». |
| « Ce serveur ne sait pas encore lister les socles en ligne » | Serveur d'avant cette version : `sudo bash /opt/terrarium/mettre-a-jour.sh`. |
| « Code refusé par le socle » | Ce n'est pas le code de ce socle : le relire sur son étiquette (un code n'a ni I, ni O, ni 0, ni 1), ou sur sa page locale. Régénéré depuis (`jeton nouveau`) : l'ancien ne vaut plus. |
| « Registre partagé : le serveur ne prend pas les écritures » | Le serveur refuse ou ne reçoit pas les fiches (serveur d'avant cette version : le navigateur bloquait ses écritures ; ou réseau). La page garde son registre et suit elle-même les rodages, tant qu'elle reste ouverte ; mettre le serveur à jour. |
| « Le serveur n'ouvre pas ce socle à l'atelier » | Rôle atelier : la fiche du socle n'est pas arrivée au registre du serveur (voir la ligne précédente), ou le socle est rattaché à un compte client. |
