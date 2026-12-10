# Installation

Trois niveaux, du plus simple au plus complet. Tu peux t'arrêter à celui qui te
suffit.

| Niveau | Ce qu'il faut | Temps | Ce que tu obtiens |
|---|---|---|---|
| **1. Voir l'interface** | un navigateur | 10 secondes | Le rendu, avec des données simulées |
| **2. Développer** | Node.js | 10 minutes | Application + socles simulés + tests |
| **3. Un vrai socle** | le matériel | 2 heures | Un terrarium régulé pour de bon |

---

# Niveau 1 — Voir l'interface tout de suite

Ouvre **`app/demo.html`** d'un double-clic. C'est tout : pas de serveur, pas de
réseau, pas de matériel.

Le fichier contient l'application réelle et un socle simulé qui tourne dans la
page. Les températures évoluent, les boutons fonctionnent, les réglages
aberrants sont refusés avec le message que renverrait un vrai socle.

Ce que tu peux essayer :

- **La liste** montre deux terrariums, dont un avec une sonde en défaut.
- **Ouvre un terrarium** : consignes modifiables, entretien, autotune.
- **Saisis 99 °C** comme consigne de jour : le refus vient du socle lui-même,
  pas d'une vérification recopiée dans l'application.
- **Ajoute-le à ton écran d'accueil** depuis le menu du navigateur, sur mobile.

Ce fichier est **généré** depuis `index.html`, `style.css` et `app.js` : il ne
peut pas diverger de l'application réelle. Pour le régénérer après une
modification :

```
cd outils && node construire-demo.js
```

---

# Niveau 2 — Développer sans matériel

## Ce qu'il faut

- **Node.js 18 ou plus** — [nodejs.org](https://nodejs.org)
- **Mosquitto**, un broker MQTT :
  - macOS : `brew install mosquitto`
  - Debian/Ubuntu : `sudo apt install mosquitto mosquitto-clients`
  - Windows : [mosquitto.org/download](https://mosquitto.org/download/)

> **Sur Debian et Ubuntu, l'installation démarre un service** qui occupe déjà le
> port 1883, avec une configuration sans WebSocket. Tu croirais parler à ton
> broker alors que tu parles à l'autre, et le port WebSocket resterait
> introuvable. Arrête-le d'abord :
> ```
> sudo systemctl stop mosquitto
> ```

## Les dépendances

```
cd outils
npm ci
```

## Démarrer le broker

Crée `mosquitto.conf` :

```
listener 1883 127.0.0.1
protocol mqtt

listener 9001 127.0.0.1
protocol websockets

allow_anonymous true
```

```
mosquitto -c mosquitto.conf
```

## Démarrer un socle simulé

Dans un autre terminal :

```
cd outils
node socle-simule.js --broker mqtt://localhost:1883 --id terraSIM001
```

Il affiche son code d'appairage. Pour en lancer plusieurs, **change
l'identifiant à chaque fois** : deux clients MQTT partageant le même identifiant
se déconnectent mutuellement en boucle.

## Servir l'application

```
cd app
python3 -m http.server 8080
```

Puis ouvre `http://localhost:8080` et saisis :

- **Broker** : `ws://localhost:9001/mqtt`
- **Utilisateur / mot de passe** : laisse vide
- **Préfixe** : `terrarium`

Ajoute ensuite le socle `terraSIM001` avec le code affiché par le simulateur.

> `ws://` non chiffré n'est accepté que depuis `localhost`. Publiée ailleurs,
> l'application exige `wss://` : sans chiffrement, les codes d'appairage
> circuleraient en clair.

## Lancer les tests

```
cd outils
npm test                 # démonstration, page embarquée, aide, budget, lint, types — sans broker
npm run test:protocole   # face au broker et au socle simulé (conformité au schéma comprise)
npm run test:application # l'application dans jsdom
npm run test:mqtt        # le client MQTT de l'application
npm run test:navigateur  # l'application dans un vrai Chromium (Playwright)
npm run test:accessibilite
npm run test:visuel      # régression visuelle pixel à pixel (références versionnées)
npm run test:charge      # 100 socles, 10 applications sur le broker local
npm run test:serveur     # le serveur Terrariums de bout en bout (comptes, droits, push)
npm run recoins          # chaque recoin de l'application et de l'atelier (jsdom, sans broker)
npm run recoins:console  # chaque recoin de la console d'administration (jsdom, serveur réel)
npm run couverture       # bilan c8 de ce que les bancs ont relevé dans couverture-v8/ : 100 % exigés
npm run hooks            # active le hook de pré-commit (.githooks)
```

Et le banc d'essai du code embarqué compilé pour PC (régulation, anneau,
formatage, QR, protocole, migration des réglages), avec les sanitizers, la
couverture, clang-tidy et le fuzzing en prime si clang est installé :

```
cd sim && make test && make sanitize && make couverture && make tidy && make fuzz DUREE=60
```

Le banc du protocole a besoin d'ArduinoJson : `make` le clone dans `sim/tiers/`
(ignoré par git) à la première exécution.

`outils/README.md` détaille chaque script ; `.github/workflows/verification.yml`
montre tout ce que la CI enchaîne.

---

# Niveau 3 — Un socle réel

## Le matériel

| Élément | Nombre |
|---|---|
| ESP32 DevKitC (WROOM-32, 30 broches) | 1 |
| Sonde DS18B20 étanche | 2 |
| Tapis chauffant silicone 12 V 20 W | 2 |
| MOSFET IRLZ44N | 2 |
| Écran OLED SSD1306 0,96" I²C | 1 (facultatif) |
| Résistance 4,7 kΩ | 1 |
| Résistance 10 kΩ | 2 |
| Résistance 100 Ω | 2 |
| Thermostat bilame KSD9700 70 °C NC | 2 |
| Convertisseur LM2596 | 1 |
| Embase jack DC 5,5 × 2,1 mm à bornier | 1 |
| Alimentation 12 V, 3 A | 1 |

Le câblage détaillé est dans le `README.md`, section 1. Trois points à ne pas
rater :

1. **La résistance de 10 kΩ sur chaque grille n'est pas optionnelle.** Sans
   elle, le tapis peut chauffer tout seul pendant le démarrage de l'ESP32.
2. **Le courant des tapis ne passe pas par la masse de l'ESP32.** Carte
   alimentée par le LM2596 (12 V → 5,00 V sur VIN), tapis sur le 12 V, toutes
   les masses réunies en un seul point côté alimentation. USB uniquement pour
   téléverser, 12 V débranché.
3. **La sonde va au point chaud, sous le substrat, contre le tapis.** Jamais
   dans l'air.

Les fils de commande des deux MOSFET vont sur GPIO16 (zone 1) et GPIO17
(zone 2) : sur la carte et sa carte d'accueil, ce sont les bornes marquées
**RX2** et **TX2** (il n'y a pas de borne « D16 » ni « D17 »). Le firmware ne
commande aucune autre broche : sur D25 et D26, les tapis ne chauffent jamais.

## Flasher sans rien installer

La page **Atelier** du site (`/atelier`, réservée à l'équipe de montage : le
socle se vend monté) écrit le firmware de la dernière release par USB, depuis
Chrome ou Edge sur un ordinateur, sans IDE, puis enchaîne la mise en service
(Wi-Fi du banc, sondes, essais, étiquette) : voir `docs/atelier.md`. Le reste
de cette section sert à compiler soi-même.

## L'environnement de développement

1. Installer l'**IDE Arduino** — [arduino.cc/en/software](https://www.arduino.cc/en/software)
2. **Fichier → Préférences → URL de gestionnaire de cartes**, ajouter :
   ```
   https://espressif.github.io/arduino-esp32/package_esp32_index.json
   ```
3. **Outils → Gestionnaire de cartes** : installer « esp32 » d'Espressif
   (3.3.11 ou plus récent).
4. **Croquis → Gérer les bibliothèques**, installer :
   `OneWire`, `DallasTemperature`, `Adafruit GFX Library`,
   `Adafruit SSD1306`, `PubSubClient`, `ArduinoJson`.
   (Ces six-là et pas une de moins : `ArduinoJson` sert au canal de commande
   MQTT, son absence casse la compilation de `reseau.cpp`.)

## Les réglages de la carte

Ouvrir `exotic-world.ino` : il assemble les modules rangés dans `src/`, que
l'IDE compile avec lui sans les afficher en onglets. Le dossier doit porter le même nom que le croquis (`exotic-world`), sans quoi l'IDE
Arduino propose de déplacer le seul `.ino` : cloner avec
`git clone https://github.com/NoeMrct/terrarium_thermostat exotic-world`.

| Réglage | Valeur |
|---|---|
| Type de carte | ESP32 Dev Module |
| Partition Scheme | **Custom** |
| Flash Size | 4MB |

Le choix « Custom » utilise le `partitions.csv` fourni. Il n'est pas
facultatif : le firmware occupe 1,44 Mo, et le découpage par défaut n'offre que
1,28 Mo — il ne tiendrait pas, et les mises à jour sans fil seraient
impossibles. La table de la 3.4.0 donne 1,69 Mo par emplacement ; un socle
flashé avant garde ses emplacements de 1,5 Mo tant qu'il n'est pas reflashé
par USB avec effacement complet (`docs/decisions/0010-repartitionnement.md`).

## Téléverser et configurer

1. Brancher en USB (12 V débranché), choisir le port, téléverser.
2. Ouvrir le **moniteur série à 115200 bauds**.
3. Au tout premier démarrage, le socle affiche son **code d'appairage** à
   l'écran pendant vingt secondes et sur le port série. **Note-le** — il est
   retrouvable ensuite par la commande `jeton`.
4. Aucun réseau n'est configuré : l'ESP32 ouvre un point d'accès
   `terrarium-config-XXXXXX` (les six derniers caractères de son identifiant),
   avec le mot de passe affiché sur l'écran (propre à chaque socle, tiré à la
   première ouverture ; aussi donné par la commande série `etat`). S'y
   connecter avec un téléphone : une page s'ouvre d'elle-même (portail
   captif ; sinon `http://192.168.4.1`) avec les réseaux que voit le socle ;
   choisir le sien, donner son mot de passe, et le socle l'essaie puis
   redémarre dessus (l'interface complète reste à `/interface`). Ou passer par
   le série, qui essaie le réseau tout de suite et dit s'il répond :
   ```
   wifi MonReseau MonMotDePasse
   ```
5. L'interface locale est alors sur `http://terraXXXXXX.local` (l'identifiant
   complet est affiché à l'écran et par `jeton`), ou sur l'adresse IP affichée.
   Avec un mot de passe web, la page demande à se connecter ; le mot de passe
   ne quitte pas le navigateur (défi/réponse) et la session dure 24 h.

## Sécuriser

L'interface locale n'est jamais ouverte : à la première visite, la page
demande de créer son mot de passe, et rien d'autre (ni réglages, ni code
d'appairage) n'est servi avant. Le même, ou celui des deux autres accès, se
règle aussi au moniteur série :

```
motdepasse web MonMotDePasse
motdepasse ota UnAutreMotDePasse
motdepasse ap EncoreUnAutre
```

Tant qu'aucun mot de passe OTA n'est défini, **la mise à jour sans fil par le
réseau n'est pas démarrée du tout** : c'est délibéré, sans mot de passe
n'importe quel appareil du réseau local pourrait réécrire le firmware. Le
journal le dit au démarrage et l'interface web l'affiche en haut de page. La
commande ci-dessus l'active au redémarrage suivant. Entre-temps, l'onglet
Réseau de l'interface web permet quand même de téléverser un firmware, protégé
par le mot de passe de l'interface.

Vérifie avec `reseau` : la ligne « OTA reseau » doit dire « active et
protegee ». Enfin, `test usine` passe en revue l'écran, les sondes, la mémoire,
les partitions et le Wi-Fi en une fois ; `test usine oui` actionne aussi
chaque MOSFET une fraction de seconde (jamais avec un animal sur le socle).

## Lier les sondes aux zones

```
scan
lier 0 1
lier 1 2
```

Sans cette association figée, l'ordre de découverte des sondes peut s'inverser
après une coupure de courant, et les deux zones chaufferaient chacune à la
consigne de l'autre.

## Régler et calibrer

```
jour 1 32
nuit 1 26
heures 1 08:00 20:00
alim 3
chute 1 2 300
```

Tout cela se règle aussi depuis l'interface web (onglet Réglages, y compris la
carte « Réglages généraux » pour l'alimentation et le cyclage saisonnier) et
depuis l'application, à distance.

Puis laisser tourner **une nuit à vide**, comparer à un thermomètre de
référence, et corriger :

```
offset 1 -0.4
```

Une fois le terrarium en place et stabilisé, lancer la calibration
automatique :

```
autotune 1
```

## Vérifier avant d'installer un animal

Terrarium vide, dans cet ordre :

1. `scan` renvoie deux sondes avec des températures plausibles ; `identifier 1`
   puis `identifier 2` (sonde serrée dans la main) les lient à leur zone.
2. Au multimètre, vérifier qu'un seul MOSFET conduit à la fois, puis `essai 1`
   et `essai 2` : chaque zone chauffe seule, le socle confirme la bonne sonde.
3. Une nuit de relevés comparés à un thermomètre indépendant, puis `offset`.
4. Débrancher volontairement une sonde : défaut en moins de 10 secondes,
   chauffage coupé.
5. Couper l'alimentation quelques minutes : au redémarrage, le défaut est
   toujours là et l'heure est signalée comme approximative.
6. **Vérifier les sécurités physiques** : le bilame KSD9700 de chaque plaque
   est en série avec son tapis et bien plaqué sur l'aluminium. Aucun firmware
   ne survit à un MOSFET qui claque en court-circuit ; c'est lui qui coupe dans
   ce cas. Thermofusible et fusible 12 V restent à ajouter.

---

# Connecter le socle à l'application

Une fois le socle en service, pour le piloter de l'extérieur de chez toi.

## 1. Un broker accessible

**HiveMQ Cloud** ou **EMQX Serverless** offrent une centaine d'appareils sans
frais. Créer un cluster en région européenne, puis **un compte par socle**, avec
des droits limités à `terrarium/<son-id>/#`. Sans ce cloisonnement, un socle
compromis pourrait écouter et commander tous les autres.

Ou le **serveur Terrariums** du dépôt (`serveur/`, un processus Node ou un
conteneur Docker, derrière un reverse proxy TLS) : il fait broker, applique
les droits par socle tout seul, garde l'historique application fermée,
envoie des notifications push sur le téléphone et offre une **console
d'administration** (`https://votre-serveur/console/` : flotte, comptes,
rapports, journal d'audit). `serveur/README.md` pour le démarrer ; la page **Atelier** du site (`docs/atelier.md`) crée le compte d'un socle,
le configure, le rode et imprime son étiquette ; `outils/provisionner.js` fait
l'essentiel en une commande, sans navigateur.

## 2. Configurer le socle

```
mqtt abcdef.s1.eu.hivemq.cloud 8883 socle-salon MOT_DE_PASSE
mqtt tls on
redemarrer
```

Vérifier avec `reseau`.

## 3. Publier l'application

```
npx wrangler pages deploy app --project-name terrariums
```

ou glisser le dossier `app/` sur [Netlify Drop](https://app.netlify.com/drop).
**HTTPS est obligatoire** : sans lui, ni l'installation sur l'écran d'accueil ni
l'accès à la caméra ne fonctionnent.

## 4. Appairer

Ouvrir l'application, saisir l'adresse du broker, puis ajouter le socle avec son
identifiant et son code d'appairage. Pour éviter de recopier 24 caractères,
imprimer une étiquette :

```
cd outils
node qr-appairage.js --id terraA1B2C3 --jeton <code> > etiquette.svg
```

---

# Si ça ne marche pas

| Symptôme | Cause probable |
|---|---|
| `scan` ne trouve aucune sonde | Résistance de 4,7 kΩ absente, ou mauvaise broche |
| Les zones semblent inversées, ou « CHAUFFE SANS EFFET » sur les deux zones | Sondes inversées : `identifier 1`, `identifier 2`, puis `reset` |
| Aucun tapis ne chauffe alors que les zones demandent | Fils de commande ailleurs que sur les bornes RX2 (GPIO16) et TX2 (GPIO17) |
| Un tapis chauffe au démarrage | Résistance de 10 kΩ manquante sur la grille |
| « Chauffe sans effet » et plaque brûlante | Le bilame a ouvert : la sonde n'est plus sur la plaque |
| L'ESP32 redémarre quand un tapis s'allume | Retour des tapis par la masse de la carte : refaire le point d'étoile |
| `terraXXXXXX.local` inaccessible | Le réseau bloque le mDNS : utiliser l'adresse IP affichée à l'écran |
| Écran « AP » | Le Wi-Fi n'a pas répondu : le réseau `terrarium-config-XXXXXX` est rouvert ; `wifi <ssid> <mdp>` au série |
| La page locale redemande le mot de passe sans cesse | Cookies bloqués pour les adresses `http://` locales : les autoriser, ou utiliser l'adresse IP plutôt que `.local` |
| La compilation manque de place | Partition Scheme mal réglé : choisir **Custom** |
| L'application ne voit rien | Port WebSocket du broker, ou le service mosquitto du système qui occupe le port |
| Deux socles se déconnectent en boucle | Ils partagent le même identifiant MQTT |
| La température n'atteint jamais la consigne | Charge à 100 % : alimentation ou tapis sous-dimensionné, relever `alim` |
| L'appareil redémarre seul | La cause du redémarrage est écrite dans le journal |

---

# Où aller ensuite

- **`README.md`** — fonctionnement détaillé, algorithmes expliqués, toutes les
  commandes, mise à jour sans fil.
- **`PROTOCOLE.md`** — pilotage à distance : sujets MQTT, actions, sécurité.
- **`app/README.md`** — l'application : déploiement, choix de conception,
  limites.
- **`outils/README.md`** — socle simulé, tests, étiquettes d'appairage.
- **`docs/manuel.md`** (et `manuel.en.md`) — le manuel d'utilisation ;
  **`docs/depannage.md`** — l'arbre de décision ; **`docs/alertes-telephone.md`**
  — ntfy, healthchecks et le push du serveur ; **`docs/publication.md`** —
  sortir une version ; **`docs/securite.md`** — ce qui protège l'animal et
  l'accès ; **`docs/conformite.md`** — avant de vendre ; **`docs/decisions/`**
  — pourquoi le projet est fait ainsi.
- **`serveur/README.md`** — le serveur auto-hébergé facultatif.
