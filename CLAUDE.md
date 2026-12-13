# CLAUDE.md — Exotic World, socle chauffant connecté

Ce fichier est lu par Claude (et par tout nouveau contributeur) avant de toucher
au dépôt. Il résume ce qui ne se devine pas en lisant le code ; le détail est
dans `docs/guidelines/`. En cas de doute, **le code existant fait foi** : on
imite ce qui est déjà là plutôt que d'introduire un style nouveau.

## Le produit en une minute

**Exotic World** vend un socle chauffant pour terrarium, **monté et testé à
l'atelier** : un ESP32 régule deux zones (un tapis 12 V par zone, **un seul
tapis alimenté à la fois**), se pilote depuis une application web installable,
et peut rejoindre un serveur pour l'accès à distance. Le client n'a rien à
câbler ni à régler de technique : il installe l'application, y ajoute son
socle, c'est fini.

| Dossier | Quoi | Langage |
|---|---|---|
| `exotic-world.ino` (racine) et `src/` | firmware du socle : le croquis, `partitions.csv` et `build_opt.h` (options de compilation, décision `0014`) à la racine, tous les modules dans `src/` (seul sous-dossier qu'Arduino compile) ; le dossier du dépôt se nomme `exotic-world`, comme le croquis (exigence d'Arduino) | C++ Arduino (ESP32) |
| `sim/` | bancs d'essai du firmware sur PC (`make -C sim test`) | C++ |
| `app/` | application (`index.html`, `app.js`), atelier (`atelier.*`), pages légales, aide | JS sans framework, CSS |
| `site/` | site de marque : la page de réservation du socle, écrite à la main, construite vers `site/public/` par `outils/construire-site.js` (décision `0016`) | HTML, CSS, JS sans framework |
| `serveur/` | serveur « Terrariums » : broker MQTT, comptes, historique, push, console, support, atelier | Node ≥ 20 |
| `outils/` | générateurs, socle simulé, tests de bout en bout, publication | Node |
| `docs/` | manuels, sécurité, conformité, **décisions** (`docs/decisions/`), **guidelines** | Markdown |

Adresses : `app.exotic-world.fr` (application et atelier), `api.exotic-world.fr`
(serveur). Le site de marque (`exotic-world.fr`, pas encore en ligne) : `site/LISEZMOI.md`
et `docs/guidelines/site-marque.md`.

## Commandes

```
make -C sim test                    # firmware : bancs C++ (secondes)
cd outils && npm ci && npm test     # démo, page embarquée, aide, budget, site de marque, lint, types
cd serveur && npm ci && npm test    # serveur (node --test)
cd outils && npm run hooks          # hook de pré-commit (lint, types, générateurs)
```

Les autres bancs (navigateur, accessibilité, visuel, charge, support, atelier)
sont décrits dans `outils/README.md` ; la CI (`.github/workflows/verification.yml`)
montre leur enchaînement. **Couverture exigée : 100 %** des lignes, fonctions et
branches de `app/*.js`, `serveur/console/console.js` et `serveur/lib/**`.

## Règles d'or (non négociables)

1. **Le socle est la source de vérité.** L'application n'affiche que ce qu'il
   publie et ne suppose jamais qu'une commande a abouti avant sa réponse.
2. **Sécurité thermique d'abord.** Une sonde absente, figée ou mal liée coupe la
   chauffe. Ne jamais affaiblir `liaisons.*`, les défauts de `controle.*` ni les
   seuils de `docs/securite.md` sans décision écrite.
3. **Le cœur ne dépend pas d'Arduino.** `controle`, `regulation`, `anneau`,
   `format`, `liaisons`, `traces`, `protocole`, `reglages`, `majauto`, `suivi`,
   `qr`, `soleil` tournent sur PC.
   Une règle nouvelle s'écrit là, avec son banc dans `sim/`.
4. **Le protocole est un contrat.** Une action nouvelle : `protocole.cpp` +
   `sim/test-protocole.cpp` + `protocole.schema.json` + `SocleReel` (`reseau.cpp`)
   + `outils/socle-simule.js` + `PROTOCOLE.md`. Incompatible avec une application
   plus ancienne : incrémenter `PROTO_VERSION` (`config.h`).
5. **Les structures persistées ne grandissent que par la fin** (`reglages.h`) :
   leurs décalages sont figés par `static_assert` dans `sim/test-migration.cpp`,
   qui relit aussi une image de chaque version ; `stockage.cpp` relit une image
   plus courte champ par champ (`offsetof`).
6. **Un fichier généré se régénère, il ne se retouche pas** : `app/demo.html`,
   `app/aide*.html`, `src/page_web_gz.h`, `app/icones/` ; pour le site,
   `site/public/` (jamais versionné) et les images dérivées de `site/images/`
   (`npm run site:images`).
7. **Tout HTML passe par `html()` / `peindre()`** (Trusted Types, CSP stricte) ;
   tout ce qui vient du socle, du serveur ou de l'utilisateur passe par `esc()` /
   `attr()`. Dans l'atelier et la console : `h()` / `s()`, jamais `innerHTML`.
8. **Tout texte visible de l'application passe par `t()`** ; le français est la
   référence, l'anglais vient du même dictionnaire (`app/textes.en.js`, ou les
   `TEXTES` du module). L'atelier et la console, outils de l'équipe en français
   seulement, écrivent leurs textes en ligne.
9. **Pas de dépendance nouvelle dans `app/`** : l'application doit s'ouvrir vite
   en 4G (Lighthouse ≥ 90 en CI). Les outils et le serveur peuvent en avoir,
   versions figées par `package-lock.json` (on installe avec `npm ci`).
10. **Rien de technique côté client.** Diagnostic, santé, broker, export de
    configuration : réservés à l'équipe (`estEquipe()`) et au support. Les mots
    aussi : un client lit serveur, socle, version, jamais broker, firmware, dBm.
11. **Aucun secret dans le dépôt** : jetons, mots de passe, clés de signature
    passent par l'environnement (`serveur/.env`, secrets CI).
12. Chaque changement visible va dans `CHANGELOG.md`, section *Non publié*.

## Comment le code est construit (résumé)

- **Application** (`app/app.js`) : un module unique `App = (() => { … })()`,
  `// @ts-check`, JSDoc. Pas de framework, pas de classes de composants :
  - *helpers* : `$`, `t`, `esc`, `attr`, `icone`, `html`, `peindre`, `texte`,
    `invalider`, `message`, `confirmer`, `ouvrirDialogue`… (liste et usage :
    `docs/guidelines/application-web.md`) ;
  - *composants* = **fonctions gabarits** qui renvoient une chaîne HTML échappée
    (`ligneRg`, `zoneAccueil`, `carteHorsLigne`, `jauge`…), puis **structure**
    construite une fois + **patchers** qui mettent à jour des cibles `data-r` ;
  - *événements* : **délégation** — un seul écouteur par type sur `document`,
    aiguillé par `data-action` / `data-form` ; aucun `onclick` dans le HTML ;
  - *observation* : pas d'Observer générique. Le flux est
    `MQTT → recevoir() → etats[id] → invalider() → dessiner()` (une peinture par
    image via `requestAnimationFrame`), plus `ResizeObserver` pour les courbes ;
  - *modules à la demande* (`service.js`, `textes.en.js`) : `import()` à la
    première utilisation, outils de l'application **injectés** en paramètre.
- **Atelier / console** : DOM construit élément par élément avec `h(tag, attrs,
  …enfants)` et `s()` pour le SVG.
- **Serveur** : une classe par domaine dans `serveur/lib/` (`Comptes`,
  `Historique`, `Support`…), dépendances **injectées au constructeur** (dont
  `maintenant = () => Date.now()` pour les tests), `module.exports = { … }`,
  fichiers NDJSON par socle et par mois.
- **Firmware** : un module par paire `src/module.h` / `.cpp` (les noms de
  fichiers du firmware cités ici sont dans `src/`), un `namespace` par module
  (`Facade`, `Taches`, `Liaisons`…), `demarrer()` / `boucle(maintenant)` non
  bloquantes (l'heure est passée en paramètre), watchdog nourri pendant les
  opérations longues, tampons fixes et `snprintf` dans les chemins fréquents ;
  **tout** le C++ suit `.clang-format` (vérifié en CI et par le hook de
  pré-commit).

## Langue et nommage

- **Tout est en français** : identifiants, commentaires, messages de commit,
  documentation (`reglages`, `consigne`, `peindre`, `socle`…). Pas de mélange
  franglais dans un même nom. Les noms techniques standard restent tels quels
  (`fetch`, `ResizeObserver`, `MQTT`).
- Un fichier commence par un **bloc d'en-tête** qui dit *pourquoi* il existe et
  ses principes (voir `app/app.js`, `controle.h`) ; les commentaires expliquent
  le pourquoi, pas le quoi.
- Ton des textes : **tutoiement** dans l'application, l'aide, l'atelier et la
  console (« Installe ton premier socle ») ; **vouvoiement** dans les pages
  légales, la conformité, l'étiquette imprimée et les e-mails officiels.
  Marque et voix : `docs/guidelines/marque.md`.

## Avant de proposer une PR

- [ ] `make -C sim test` et `npm test` (outils) passent ; `npm test` (serveur) si touché
- [ ] fichiers générés régénérés ; aspect changé : workflow « Références visuelles » lancé
- [ ] `CHANGELOG.md` *Non publié* ; `FW_VERSION` / `PROTO_VERSION` si contrat changé
- [ ] décision structurante → nouveau fichier `docs/decisions/NNNN-titre.md`
- [ ] gabarit `.github/PULL_REQUEST_TEMPLATE.md` rempli

## Pour aller plus loin

| Sujet | Document |
|---|---|
| Application web : helpers, composants, rendu, événements, CSS | `docs/guidelines/application-web.md` |
| Firmware : modules, mémoire, protocole, tests | `docs/guidelines/firmware.md` |
| Serveur : classes, données, API, tests | `docs/guidelines/serveur.md` |
| Marque Exotic World : nom, voix, visuel | `docs/guidelines/marque.md` |
| Site de marque (landing + pages produit) | `docs/guidelines/site-marque.md`, `site/LISEZMOI.md` |
| Contribuer, publier | `CONTRIBUTING.md`, `docs/publication.md` |
| Protocole | `PROTOCOLE.md`, `protocole.schema.json` |
| Sécurité, conformité | `SECURITY.md`, `docs/securite.md`, `docs/conformite.md` |
| Pourquoi c'est fait ainsi | `docs/decisions/` |
