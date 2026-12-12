# 0014 — Une image plus légère : sans exceptions C++, sans ArduinoOTA dans une image signée

Date : décembre 2026. Statut : adoptée.

## Contexte

En 3.6, l'image pèse 1 610 544 octets : 91 % de son emplacement de 1,69 Mo
(décision `0010`). Au-delà de 95 %, le garde-fou de taille bloque la CI ; à
100 %, plus aucune mise à jour sans fil ne passe.

Le relevé de ce qui pèse (`outils/poids-firmware.js`) montre deux mondes. Les
deux tiers de l'image sont **précompilés** dans le paquet ESP32 — Wi-Fi
(365 Ko), TCP/IP (122 Ko), TLS et son magasin d'autorités (209 Ko), bibliothèque
C (80 Ko) : on n'y change rien sans reconstruire le paquet. Le reste se
**compile avec le croquis** : notre code, le cœur Arduino, les bibliothèques.
C'est là que deux choses pesaient sans jamais servir :

- **Les exceptions C++.** Le cœur Arduino compile tout avec `-fexceptions`.
  Chaque fonction reçoit alors ses tables de déroulement de pile, et chaque
  objet temporaire (une `String`, par exemple) son code de nettoyage « au cas
  où ». Or rien, ici, ne lance ni n'attrape d'exception : ni le firmware, ni le
  cœur, ni les bibliothèques (ils compilent avec `-fno-exceptions`, qui refuse
  le moindre `try`). ESP-IDF lui-même se compile sans exceptions par défaut.
- **ArduinoOTA.** Avec une clé de signature compilée — toute image publiée —
  le téléversement depuis l'IDE n'est jamais démarré (il ne vérifie aucune
  signature). La bibliothèque était pourtant liée en entier : son objet global
  est construit au démarrage, qu'on s'en serve ou non.

## Décision

- **`build_opt.h`, à côté du croquis**, porte deux options : `-fno-exceptions`
  et `-DNO_GLOBAL_ARDUINOOTA`. Le cœur ESP32 lit ce fichier de lui-même, sous
  l'IDE comme avec `arduino-cli`, et l'applique à tout ce qu'il compile
  (croquis, cœur, bibliothèques). C'est un fichier d'options de GCC : il
  n'admet aucun commentaire, d'où cette page.
- **ArduinoOTA n'existe que dans une image sans clé** : `reseau.cpp` crée son
  instance à la demande (`otaReseau()`), sur un chemin que la clé compilée rend
  inatteignable dès la compilation. L'éditeur de liens retire alors la
  bibliothèque.
- **Le croquis refuse de compiler avec les exceptions** (`#error` en tête de
  `exotic-world.ino`) : un `build_opt.h` oublié — une copie incomplète du
  dossier, par exemple — se voit tout de suite, au lieu de rendre 96 Ko sans
  rien dire.
- **`outils/poids-firmware.js`** dit d'où vient chaque octet ; la CI l'affiche
  après chaque compilation, pour information.

## Conséquences

- **1 503 744 octets, 85,0 % de l'emplacement** : 106 800 de moins, dont 95 728
  pour les exceptions et 11 072 pour ArduinoOTA. L'image tient de nouveau dans
  l'emplacement de 1,5 Mo des socles flashés avant la 3.4 (95,6 %).
- **Le comportement ne change pas.** Aucune exception n'était attrapée : celle
  qu'une bibliothèque précompilée lancerait (mémoire épuisée dans un `new`)
  finissait, et finit toujours, par un arrêt net, un redémarrage et son rapport
  de plantage. Toutes les fonctions du firmware sont encore dans l'image ; une
  image compilée sans clé garde ArduinoOTA (1 517 040 octets).
- **Ni `try`, ni `catch`, ni `throw` dans le firmware** : ils ne compileraient
  plus. Une bibliothèque qui en aurait besoin ne s'ajoute pas sans revenir sur
  cette page.
- **Un fichier de plus suit le croquis** : la CI, la publication, le banc
  matériel et CodeQL recopient `build_opt.h` avec lui ; le hook de pré-commit
  ne le passe pas à `clang-format` (ce n'est pas du C++).
- **Limite connue** : `arduino-cli` garde le cœur compilé en cache sans regarder
  `build_opt.h`. Sur un poste où il a été compilé avant cette décision, le cœur
  garde ses tables jusqu'à ce que le cache soit vidé : l'image y pèse quelques
  kilo-octets de plus que celle de la CI, et fonctionne pareil. La CI part d'un
  cache vide.
- **Ce qui reste gros, et pourquoi on n'y touche pas** : le magasin d'autorités
  (69 Ko) sert à joindre n'importe quel broker ou service d'alertes en HTTPS,
  et le réduire risquerait de couper les mises à jour le jour où GitHub change
  d'autorité ; l'écran (≈ 12 Ko avec Adafruit GFX et le bus SPI qu'elle tire)
  demanderait un pilote maison qu'aucun banc PC ne sait essayer.
