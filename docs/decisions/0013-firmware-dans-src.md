# 0013 — Le firmware rangé dans src/

Date : décembre 2026. Statut : adoptée.

## Contexte

Arduino ne compile que les fichiers posés à côté du croquis, plus ceux d'un
sous-dossier `src/`, parcouru en entier. Les 52 fichiers du firmware étaient à
la racine, mêlés à la documentation et aux réglages des outils : 70 fichiers au
premier niveau du dépôt, où l'on cherchait longtemps le bon.

## Décision

Tous les modules (`.cpp`, `.h`, pages embarquées comprises) vivent dans `src/`.
À la racine restent le croquis `exotic-world.ino`, qui les inclut par
`#include "src/module.h"`, et `partitions.csv`, que le cœur ESP32 ne cherche
qu'à côté du croquis (décision `0005`). Les modules s'incluent entre eux sans
chemin, puisqu'ils partagent le même dossier.

## Conséquences

- L'IDE Arduino n'affiche plus les modules en onglets : on les ouvre dans un
  éditeur (VS Code). Compiler et téléverser depuis l'IDE ne change pas.
- La CI recopie le croquis, `src/` et `partitions.csv` dans
  `build/exotic-world/` ; les bancs de `sim/` compilent `../src/` (variable `FW`
  du `Makefile`), et l'analyse CodeQL rattache chaque résultat à `src/…`.
- Rien ne change pour les socles : même nom de projet dans l'image
  (`MAJAUTO_PROJET`), mêmes fichiers publiés, mêmes réglages en mémoire.
