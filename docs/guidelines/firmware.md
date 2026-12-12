# Guidelines — firmware du socle (`exotic-world.ino` et `src/`)

Le firmware tourne sur un ESP32 DevKitC, compilé par l'IDE Arduino ou par la CI
(binaire reproductible, signé). Il doit pouvoir réguler **seul**, des années,
sans réseau ni application : tout le reste (Wi-Fi, MQTT, écran, page locale) est
secondaire à la régulation et à la sécurité.

## 1. Découpage en modules

| Couche | Modules | Règle |
|---|---|---|
| **Cœur pur** (sans Arduino) | `controle`, `regulation`, `anneau`, `format`, `liaisons`, `traces`, `protocole`, `qr`, `soleil`, `majauto`, `suivi`, `reglages` | `stdint.h` / `stddef.h` / `math.h` seulement ; ni `millis()`, ni `Serial`, ni GPIO, ni fichier. Tout entre par paramètres, tout sort par accesseurs. Testé sur PC dans `sim/`. |
| **Matériel et système** | `sondes`, `stockage`, `courant`, `affichage`, `facade`, `sauvegarde`, `essai`, `taches` | branchent le cœur sur le bus 1-Wire, la NVS/LittleFS, l'écran, le bouton |
| **Réseau** | `reseau` (Wi-Fi, page locale, MQTT, OTA, alertes), `console` (série), `signature` | ne prennent aucune décision de régulation |
| **Point d'entrée** | `exotic-world.ino` | `setup()` / `loop()` : appelle les `demarrer()` puis les `boucle(maintenant)` |

À la racine ne restent que le croquis `exotic-world.ino`, `partitions.csv` et
`build_opt.h` (le cœur ESP32 les cherche à côté du croquis) ; **tous les
modules vivent dans `src/`**, le seul sous-dossier qu'Arduino compile avec le
croquis (décision `0013`). Un module nouveau y va aussi : le croquis l'inclut par
`#include "src/module.h"`, les modules entre eux par `#include "module.h"`.
Un module du cœur pur rejoint en plus les listes de `sim/Makefile` et
l'analyse `cppcheck` de la CI.

Une règle de décision nouvelle (seuil, transition, validation d'une saisie)
s'écrit **dans le cœur pur**, avec son banc `sim/test-*.cpp`, puis le module
matériel l'appelle. On ne met pas de logique dans `reseau.cpp` qu'un test PC ne
pourrait pas exercer.

## 2. Forme d'un module

```cpp
/* facade.h — ce qui se voit et se touche sans câble : le bouton BOOT de la
   carte et sa LED bleue.
   … (le pourquoi, le comportement, les cas limites) */
#ifndef FACADE_H
#define FACADE_H

#include "config.h"   // toujours en premier pour un module matériel

namespace Facade {

void demarrer();
void boucle(uint32_t maintenant);

}  // namespace Facade

#endif  // FACADE_H
```

- Un `namespace` en `PascalCase` français par module ; fonctions et variables en
  `camelCase` français (`heureSynchronisee`, `corpsCoupure`) ; constantes en
  `MAJUSCULES` (`NB_ZONES`, `ESSAI_HAUSSE`) avec l'unité dans le nom (`_MS`, `_S`).
- **L'heure entre en paramètre** (`boucle(uint32_t maintenant)`) : c'est ce qui
  rend le module testable et rejouable.
- Fonctions non bloquantes : pas de `delay()` dans la boucle. Une opération
  longue (écriture flash, téléchargement) nourrit le watchdog
  (`esp_task_wdt_reset()`) et le dit en commentaire.
- Chemins fréquents : tampons `char` de taille fixe, `snprintf`, troncature
  propre (`formatEchapperJson`). `String` reste toléré pour les textes rares
  (rapport du jour, page de diagnostic).
- `static_assert` pour figer une hypothèse (`NB_TAPIS == NB_ZONES`,
  taille de `FW_VERSION`) plutôt qu'un commentaire.
- **Pas d'exception C++** : ni `try`, ni `catch`, ni `throw`. `build_opt.h`
  les coupe pour tout ce qui se compile avec le croquis (96 Ko de moins,
  décision `0014`) ; une erreur se rend par une valeur de retour et un message
  dans un tampon (`char *erreur, size_t taille`), comme partout dans `src/`.
- **Tout** le C++ suit `.clang-format` (2 espaces, 110 colonnes, accolades
  attachées), sauf les en-têtes générés `*_gz.h` : la CI le vérifie
  (`clang-format --dry-run --Werror`), le hook de pré-commit aussi.

## 3. Sécurité thermique (à lire avant de toucher à la régulation)

- Un seul tapis alimenté à la fois (décision `0003`) : l'ordonnanceur de
  `controle.cpp` le garantit ; ne jamais commander un GPIO de tapis ailleurs.
- Défauts qui coupent la chauffe (`enum Defaut`, `controle.h`) : `DEF_SONDE`,
  `DEF_SURCHAUFFE`, `DEF_FIGE`, `DEF_INEFFICACE`. Ils se lèvent par une action explicite, jamais seuls.
- `liaisons` : une sonde n'est jamais liée à deux zones ; une zone sans sonde ne
  chauffe pas ; une liaison automatique n'est faite que sans aucun doute.
- Exigences produit : régulation tenue ≥ 95 % du temps à ±0,5 °C de la consigne,
  dépassement ≤ 1 °C (`sim/precision.cpp` et `sim/simulateur.cpp` les mesurent).
- Le bilame 70 °C et le thermofusible restent la dernière barrière matérielle :
  le logiciel ne compte jamais dessus.

## 4. Mémoire persistante

- `reglages.h` : les structures écrites en NVS **ne grandissent que par la fin**.
  Leurs décalages et leurs tailles sont figés par `static_assert` dans
  `sim/test-migration.cpp`, qui relit aussi une image de chaque version publiée ;
  `stockage.cpp` relit une image plus courte champ par champ (`offsetof`). Un
  champ ajouté fait évoluer ces assertions, jamais l'inverse.
- `Traces` : on n'ajoute une étape du mouchard qu'à la fin (le numéro est gardé
  en mémoire RTC à travers un redémarrage).
- Journal et historique : anneaux de taille fixe (`anneau.*`), jamais de
  fichier qui grossit sans borne.

## 5. Protocole et versions

- Le canal de commandes vit dans `protocole.cpp` ; une action nouvelle suit la
  liste de `CONTRIBUTING.md` (cas de test, schéma JSON, `SocleReel`, socle
  simulé, `PROTOCOLE.md`).
- `FW_VERSION` (`config.h`) change à chaque publication ; `PROTO_VERSION` change
  quand une application plus ancienne ne comprendrait plus.
- Le croquis s'appelle `exotic-world.ino`, et son dossier `exotic-world` : Arduino
  exige le même nom pour les deux (la CI recopie le croquis, `src/` et
  `partitions.csv` dans `build/exotic-world/`). Le dépôt GitHub garde son nom, `terrarium_thermostat`,
  comme les adresses des mises à jour et les fichiers publiés
  (`terrarium-X.Y.Z-firmware.bin`).
- Le nom de projet écrit dans chaque image (`MAJAUTO_PROJET`, `majauto.h`,
  repris par `version_image.cpp`) **ne change jamais**, même si le croquis ou le
  dépôt sont renommés : un socle en service refuse une image qui porte un autre
  nom, et ne recevrait plus aucune mise à jour.
- Commandes de réglage signées (HMAC-SHA256 du code d'appairage, horodatées) :
  le code ne circule jamais en clair sur le broker.
- Publication sur changement (décision `0006`) : une zone est republiée dès que
  ce qui s'affiche change (au plus toutes les 2 s), et au moins toutes les 60 s ;
  les commandes portent un identifiant et sont rejouées sans effet.

## 6. Textes du socle

L'écran OLED et la console série n'ont pas d'accents fiables : textes courts,
en ASCII (« Pret a expedier »). La page locale embarquée (`src/page_web.h`) suit
les règles de l'application ; `src/page_web_gz.h` se **régénère**
(`npm run page:gz`).

## 7. Tests

```
make -C sim test          # tous les bancs (régulation, protocole, liaisons, migration…)
make -C sim fuzz          # libFuzzer (clang) : format, anneau, QR, protocole, régulation, majauto…
```

Un correctif de bug arrive avec le cas qui le reproduit dans `sim/`. Une
release est essayée sur une vraie carte (`outils/test-materiel.js`, workflow
`materiel.yml`).

## 8. Poids de l'image

L'image doit rester sous 95 % de son emplacement (`outils/verifier-taille-firmware.js`,
en CI et à la publication) : au-delà, la mise à jour sans fil ne passe plus.
Avant de chercher des octets, regarder d'où ils viennent :

```
node outils/poids-firmware.js build/exotic-world/build/esp32.esp32.esp32/exotic-world.ino.map
node outils/poids-firmware.js <la même carte> --objets croquis     # notre code, module par module
```

Les deux tiers de l'image sont précompilés dans le paquet ESP32 (Wi-Fi, TCP/IP,
TLS, bibliothèque C) : ce qui se gagne se gagne dans ce qui se compile avec le
croquis. Une bibliothèque dont l'objet global est construit au démarrage est
liée en entier, même sans servir : voir `otaReseau()` dans `reseau.cpp` et la
décision `0014`.
