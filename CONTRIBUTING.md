# Contribuer

## Prendre le projet en main

```
make -C sim test                 # bancs C++, sans Arduino, en quelques secondes
cd outils && npm ci && npm test  # démonstration, page embarquée, aide, site de marque, lint, types, poids
npm run hooks                    # hook de pré-commit : rejoue lint, types et générateurs
```

Pour le reste (broker, application dans un navigateur, Lighthouse, fuzzing),
`outils/README.md` décrit chaque script et la CI (`.github/workflows/verification.yml`)
montre l'ordre dans lequel tout s'enchaîne.

## Règles du dépôt

Le résumé de toutes les conventions (et de ce que Claude doit respecter) est dans
`CLAUDE.md` ; le détail par partie, dans `docs/guidelines/`.

- **Un fichier généré se régénère, il ne se retouche pas** : `app/demo.html`
  (`construire-demo.js`), `app/aide.html` et `app/aide.en.html`
  (`construire-aide.js`, depuis `docs/manuel.md` et `docs/manuel.en.md` — les
  deux manuels gardent la même structure de sections), `src/page_web_gz.h`
  (`compresser-page.js`), `app/icones/` (`generer-icones.js`), les icônes PNG et
  l'aperçu de partage de `site/images/` (`generer-images-site.js`). La CI vérifie
  que les premiers sont à jour ; `site/public/` (`construire-site.js`) n'est
  jamais versionné.
- **Les structures persistées ne grandissent que par la fin** (`src/reglages.h` :
  `ReglagesReseau`, `ReglagesGlobaux`…) : une mémoire écrite par l'ancienne
  version doit rester lisible. Les décalages sont figés par `static_assert`, et
  `sim/test-migration.cpp` relit une image de chaque version.
- **Le canal de commandes vit dans `src/protocole.cpp`**, sans Arduino : une action
  nouvelle s'ajoute là, avec son cas dans `sim/test-protocole.cpp` et son entrée
  dans `protocole.schema.json`, puis son implémentation dans `SocleReel`
  (`reseau.cpp`) et dans `outils/socle-simule.js`.
- **Toute écriture de HTML dans l'application passe par `html()`** (Trusted
  Types) ; un `innerHTML` direct est refusé par le navigateur.
- **Un changement d'aspect voulu fait régénérer les références visuelles par la
  CI** : onglet Actions → « Références visuelles » → *Run workflow* sur la
  branche, puis relire le commit qu'il ajoute (les images sont la revue). En
  local, `npm run test:visuel -- --mettre-a-jour` sert à inspecter, jamais à
  produire les références du dépôt : le rendu des polices change d'une machine à
  l'autre.
- **Le protocole est un contrat** : `PROTOCOLE.md` l'explique, `protocole.schema.json`
  le vérifie. Un changement qu'une application plus ancienne ne comprendrait pas
  incrémente `PROTO_VERSION` dans `src/config.h`.
- **Les textes de l'application passent par `t()`** dans `app/app.js` ; le
  français est la référence, l'anglais vient du même dictionnaire.
- **Pas de dépendance nouvelle dans l'application** sans bonne raison : elle doit
  s'ouvrir vite sur un téléphone en 4G. Lighthouse le vérifie en CI (performance
  ≥ 90) ; `outils/budget.js` affiche ce que pèse chaque fichier, pour information.
  Les outils peuvent avoir des dépendances.
- Le firmware vit dans `src/` ; à la racine ne restent que le croquis
  `exotic-world.ino`, `partitions.csv` et `build_opt.h` (décisions 0013 et 0014).
- **Pas d'exception C++ dans le firmware** (`try`, `catch`, `throw`) :
  `build_opt.h` les coupe, l'image y gagne 96 Ko. `outils/poids-firmware.js`
  dit ce que pèse chaque partie de l'image ; la CI l'affiche, pour information.
- Tout le C++ suit `.clang-format`, sauf les en-têtes générés `*_gz.h` : la CI
  (`clang-format --dry-run --Werror`) et le hook de pré-commit le vérifient.
- Chaque changement visible va dans `CHANGELOG.md`, section *Non publié*.

## Publier une version

1. Mettre à jour `FW_VERSION` dans `src/config.h` et déplacer *Non publié* vers une
   section `## [X.Y.Z] — date` du `CHANGELOG.md`.
2. `git tag vX.Y.Z && git push --tags`. Le workflow *Publication* compile
   (reproductible, attesté), signe si la clé est configurée, imprime la
   documentation en PDF, crée la release avec les binaires et redéploie le site.
3. Vérifier que le site propose la nouvelle version (`version.json`, que lit
   l'atelier pour installer le firmware) et la carte « Mise à jour du firmware »
   de l'application.

Détails : `docs/publication.md`.
