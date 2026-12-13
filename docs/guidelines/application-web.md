# Guidelines — application web (`app/`)

L'application est une page installable qui parle directement au broker MQTT
(ou au serveur Exotic World) en WebSocket. Elle n'a **ni framework, ni
bibliothèque, ni étape de compilation** : `index.html`, `app.js`, `style.css`,
servis tels quels (minifiés à la publication). Ce choix est volontaire
(décision `0004`, budget Lighthouse ≥ 90) : on n'introduit pas React, Lit, un
routeur ou un gestionnaire d'état « pour faire propre ».

Ce document décrit les briques qui existent, et la façon de s'en servir. Avant
d'écrire un helper, **chercher s'il existe déjà** dans `app/app.js` (section
`// ---- outils`), `app/atelier.js` (section `outils`) ou le module concerné.

---

## 1. Organisation d'un fichier

- Types en JSDoc (`/** @type {…} */`), vérifiés en CI par `tsc -p jsconfig.json`
  (`checkJs`) sur les fichiers de son `include` : `app.js`, `mqtt.js`, `sw.js`,
  `service.js` et la console. Un fichier nouveau de l'application s'y ajoute.
  Un `any` se justifie par un commentaire.
- Un **bloc d'en-tête** dit à quoi sert le fichier et ses principes.
- Un module = une IIFE (`const App = (() => { 'use strict'; … return api; })()`),
  ou un module ES chargé à la demande (`export default function service(app) {…}`).
  Rien dans l'espace global, à part le point d'entrée (`App`, `SERVICE`, `TEXTES_EN`).
- Sections séparées par une ligne `// ------------------------------------ nom`.
- Constantes en tête, en `MAJUSCULES` (`DELAI_COMMANDE`, `SILENCE_MS`), avec
  leur unité dans le nom ou en commentaire. Clés de stockage :
  `terrarium.<sujet>[.v<n>]` (`CLE_CONFIG = 'terrarium.config.v1'`) ; on change
  la version de la clé quand le format change, et on relit l'ancienne.
- L'état de chaque écran vit dans **un petit objet nommé** près de son code
  (`ex` exports, `tr` transfert, `pa` partage, `vac` vacances), pas dans des
  variables éparses. L'état reçu des socles vit dans des tables par identifiant
  (`etats[id]`, `courbes[id]`, `stats[id]`).

## 2. Helpers de l'application (`app/app.js`)

| Helper | Rôle | Règle |
|---|---|---|
| `$(sel)` | `document.querySelector` | pas de jQuery, pas d'autre alias |
| `t(cle, params)` | texte traduit, `{m}` remplacés | **tout** texte visible ; jamais de chaîne en dur dans un gabarit |
| `esc(s)` / `attr(v)` | échappe pour le HTML / un attribut | toute donnée venant du socle, du serveur, de l'utilisateur ou d'un fichier |
| `icone(nom)` | `<svg><use href="#i-…">` du sprite de `index.html` | une icône nouvelle s'ajoute au sprite, pas en fichier séparé |
| `html(el, h)` | **seul** accès à `innerHTML`, via la politique Trusted Types `terrarium` | ne jamais écrire `el.innerHTML = …` ailleurs : la CSP le refuse |
| `peindre(el, h)` | `html()` seulement si le HTML a changé (mémo par élément) | à préférer à `html()` pour toute région redessinée |
| `texte(el, s)` | `textContent` seulement si différent | pour un libellé isolé |
| `invalider()` | demande un `dessiner()` à la prochaine image | **jamais** appeler `dessiner()` directement depuis un message reçu |
| `message(t, erreur, action, duree)` | message passager, avec bouton facultatif (« Annuler », « Réessayer ») | pas d'`alert()` |
| `confirmer({ titre, texte, ok, danger })` | `<dialog>` stylé, renvoie une promesse | pas de `confirm()` ; le bouton nomme le geste (« Supprimer », pas « OK ») |
| `ouvrirDialogue` / `fermerDialogue` | `<dialog>` natif, avec repli | une feuille = `<dialog class="feuille">` |
| `commander(id, action, params)` | commande MQTT signée, promesse résolue par la réponse du socle | toujours via `envoyer()` côté interface |
| `envoyer(id, action, params, { formulaire, succes })` | retour d'action complet : « Envoi… », formulaire grisé, succès **après** confirmation, « Réessayer » sinon | la seule façon d'envoyer un réglage depuis un formulaire |
| `formulaireDe(nom, z)` | retrouve `form[data-form=nom][data-z=z]` | |
| `nombre`, `champNombre`, `enHHMM`, `depuisHHMM`, `deg` | lecture et affichage de valeurs | virgule décimale française acceptée |
| `telecharger(nom, contenu, type)`, `lireFichier(f)` | export / import de fichiers | |
| `estEquipe()` | l'utilisateur est de l'équipe (atelier, support) | tout ce qui est technique se cache derrière |
| `lectureSeule(s)` | socle partagé sans droit de réglage | les actions de réglage sont bloquées en amont |

Dans `app/atelier.js` et `serveur/console/console.js`, qui n'ont pas d'`innerHTML` :

| Helper | Rôle |
|---|---|
| `h(tag, attrs, ...enfants)` | crée un élément ; `attrs` **toujours** donné (`{}` si vide) ; `false`/`null` ignorés, `true` = attribut booléen ; les chaînes deviennent du texte (jamais interprétées) |
| `s(tag, attrs, ...enfants)` | idem en SVG |
| `lireJson` / `ecrireJson` | stockage local tolérant aux refus |
| `attendre(ms)`, `sansSuite`, `direErreur` | promesses : une erreur se dit ou s'ignore **explicitement** |
| `dateCourte`, `duree`, `secondes` | formats d'affichage |

## 3. « Composants » : fonctions gabarits, structure et patchers

Il n'y a **pas de classe de composant** (ni `CElement`, ni Web Component maison)
dans l'application. Un composant est **une fonction pure qui renvoie une chaîne
HTML** déjà échappée :

```js
// Une ligne de réglage cliquable : libellé, valeur à droite, chevron.
const ligneRg = (attributs, lib, droite = '') =>
  `<button type="button" class="ligne-reglage" ${attributs}><span class="lib">${lib}</span>${droite}${icone('i-suite')}</button>`;
```

Règles :

1. **Nommer d'après ce que c'est** (`carteHorsLigne`, `zoneAccueil`, `jauge`,
   `badgeProto`), en français, sans suffixe `Component`.
2. **Paramètres = données**, pas d'accès au DOM ni d'effet de bord. Ce qui vient
   de l'extérieur est échappé *dans* le gabarit (`esc(z.nom)`), au plus près de
   l'insertion.
3. **Structure une fois, patch ensuite.** Un écran complexe se construit en deux
   temps :
   - `structureX()` renvoie le squelette (formulaires compris), peint **à
     l'ouverture** du panneau seulement ;
   - `patcherX()` met à jour les petites régions marquées `data-r="nom"` avec
     `peindre()` / `texte()`. Ainsi un champ en cours de saisie n'est jamais
     effacé par un message du socle.

   ```js
   function patcherMenuReglages() {
     const r = k => $(`#reglages [data-r="${k}"]`);
     texte(r('nb'), String(config.socles.length));
   }
   ```
4. Les listes longues gardent leurs nœuds par identifiant (`cartes = new Map()`)
   et ne reconstruisent que la carte qui a changé.
5. Un composant réutilisé dans plusieurs écrans monte dans la section `outils`.
   Un composant spécifique reste à côté de son écran.
6. Accessibilité dans le gabarit : `type="button"` sur chaque bouton, `aria-label`
   sur les boutons-icônes, `aria-hidden="true"` sur les SVG décoratifs,
   `aria-live="polite"` sur les zones qui changent seules, `aria-busy` sur un
   squelette. `axe-core` vérifie chaque écran, clair et sombre.

## 4. Événements : délégation, pas d'écouteurs par élément

Un seul écouteur par type sur `document` (`brancher()`), qui aiguille :

| Attribut | Aiguillé par | Exemple |
|---|---|---|
| `data-action="nom"` (+ `data-id`, `data-z`, `data-page`…) | `click` → `switch (d.action)` | `<button data-action="zone" data-z="1">` |
| `data-form="nom"` (+ `data-z`) | `submit` → `switch (f.dataset.form)` | `<form data-form="zone" data-z="0">` |
| `id` ou `data-…` sur un champ | `change` / `input` | `#langue`, `data-org-case` |
| `data-dlg="oui|non"` | réponse d'un `confirmer()` | |

Pour ajouter un geste : un `data-action` dans le gabarit, **un `case`** dans le
`switch`, qui appelle une fonction de l'`api` (jamais 20 lignes inline). Aucun
`onclick=` dans le HTML (la CSP l'interdit). Exceptions admises : les
`<dialog>` créés à la volée (écouteurs `{ once: true }`), les gestes de
pointeur des courbes.

## 5. Observation et flux de données (le rôle des « Observers »)

Il n'y a pas de classe `Observer` / `EventEmitter` maison. Le flux est explicite :

```
broker MQTT ──► client.on('message') ──► recevoir(sujet, charge)
                                           │  normalise, met à jour etats[id]
                                           │  surveillerAlertes(id), garderDernierEtat(id)
                                           ▼
                                        invalider()  ── une fois par image (requestAnimationFrame)
                                           ▼
                                        dessiner() ──► peindre() / patchers (seulement ce qui a changé)
```

- **Abonnements** : `abonner(s)` / `sujets(id)` ; un sujet nouveau s'ajoute là et
  dans `PROTOCOLE.md`.
- **Commandes** : `attentes[req]` relie une réponse à sa promesse, avec délai.
  C'est le seul « observateur » de réponse : ne pas réinventer de callbacks.
- **Observers du navigateur** : `ResizeObserver` (redessin des courbes),
  `matchMedia('(prefers-color-scheme)')`, `visibilitychange` (relecture au
  retour). Toujours derrière un test de disponibilité
  (`typeof ResizeObserver === 'function'`), car jsdom et les vieux WebKit ne les
  ont pas.
- Si un jour un vrai bus d'événements devient nécessaire (plusieurs modules qui
  réagissent au même état), utiliser `EventTarget` natif plutôt qu'une classe
  maison, et l'écrire dans une décision.

## 6. Navigation

Une seule page ; les vues sont des `<section class="vue">` montrées par
`montrer(vue)`. L'adresse suit l'état (`#/<id>/<panneau>`) via `noterAdresse()`
/ `suivreAdresse()`.

- **Quatre onglets** en bas de l'écran d'un terrarium (`ONGLETS`) : son accueil
  (`etat`), ses courbes, ses horaires (`programme`), ses réglages (`menu`).
  Depuis l'accueil, un onglet s'empile dans l'historique ; d'un onglet à
  l'autre, l'entrée courante est réécrite (`api.panneau(nom, true)`) : le
  retour du téléphone ramène à l'accueil puis à la liste, jamais à l'onglet
  d'avant.
- Tout le reste s'ouvre en **feuille** par-dessus : les plages et les vacances
  sous Horaires (`SOUS_PANNEAUX`), les rubriques sous Réglages (`RUBRIQUES`).
  L'écran d'une zone a l'accueil pour parent.
- La flèche d'un écran, Échap, le nom du terrarium et l'onglet Accueil passent
  par `remonter()`. **Une feuille ramène d'où elle a été ouverte** (les
  vacances ouvertes depuis l'accueil y retournent, pas aux horaires), les
  réglages de l'application ouverts depuis un terrarium aussi. À défaut
  d'origine connue — rechargement, lien, notification —, l'écran remonte à son
  parent (`parentDe()`).
- Le libellé de la flèche dit où elle mène : le parent, nommé (« Retour aux
  réglages »), ou simplement « Retour » quand on vient d'ailleurs
  (`provenance()` sert au geste comme au libellé).
- Un panneau nouveau s'ajoute à `RUBRIQUES` (ou `SOUS_PANNEAUX`), avec son
  titre traduit et son icône ; s'il ne vit que de réponses du socle, à
  `SOCLE_REQUIS` aussi : il est grisé tant que le socle ne répond pas.

## 7. Modules chargés à la demande

`service.js` (rubrique Service) et `textes.en.js` ne sont téléchargés qu'au
premier usage (`import()`). Un module à la demande :

- exporte `default function (app)` et reçoit **les outils de l'application**
  (`t`, `esc`, `peindre`, `commander`, `invalider`…) : il ne réimplémente pas
  d'helper et ne touche pas au DOM autrement ;
- porte ses propres textes FR/EN ;
- s'ajoute à `COQUE` dans `sw.js` s'il doit marcher hors ligne, et à `jsconfig.json`.

## 8. Textes et langue

- `TEXTES.fr` est la référence ; les tests lisent ces chaînes exactes.
  L'anglais va dans `textes.en.js` (même clé). Clés en `camelCase` français
  préfixées par écran (`jnl…` journal, `pa…` partage, `ex…` exports).
- **Pas de texte mort** : une clé que plus rien ne passe à `t()` se retire, en
  français et en anglais ; de même une entrée de la table `page` de l'anglais
  sans attribut `data-i18n` dans `index.html`. `outils/recoins/textes.test.js`
  le vérifie (une clé composée, `'majEtape_' + etape`, compte par son préfixe).
- **Tutoiement**, phrases courtes, aucun jargon côté client (« Le socle ne
  répond pas », pas « timeout MQTT ») : on dit serveur, socle, version, signal
  Wi-Fi, identifiants de connexion, jamais broker, firmware, dBm ou jeton. Le
  message dit quoi faire ensuite. Ces mots restent permis dans ce que seule
  l'équipe voit (`estEquipe()`, adresse `#/technique`).
- L'atelier (`atelier.js`) et la console d'administration sont des outils de
  l'équipe, en français seulement : leurs textes s'écrivent en ligne, sans
  `t()`, au tutoiement aussi. Les e-mails qu'ils préparent pour un client
  vouvoient.
- Unités : `°` collé dans les affichages compacts (« Cible 28° »), espace avant
  `°C` et `%` en prose (« 5 °C », « 40 % »), virgule décimale, heures `08:05`.

## 9. CSS (`app/style.css`)

- Un seul fichier, aucune dépendance. **Jetons sur `:root`** (`--fond`,
  `--carte`, `--creux`, `--texte`, `--texte-2`, `--accent`, `--ok`,
  `--attention`, `--danger`, `--focus`, `--rayon`, `--titres`…), redéfinis en
  sombre par `prefers-color-scheme` et `:root[data-theme="sombre"]`. **Aucune
  couleur en dur dans un composant**, sauf ce qui ne change pas avec le thème :
  les ombres et voiles (noir translucide), le viseur de l'appareil photo,
  l'aperçu de l'étiquette (un papier blanc) et l'impression.
- Langage visuel « Vivant » (décision 0015, `marque.md` §3) : fond sauge
  `--fond`, cartes blanches très arrondies, vert forêt `--accent` pour
  l'action. Titres et grands chiffres en **Manrope** (`font-family:
  var(--titres)`), tout le reste en **Inter** ; les deux polices sont
  auto-hébergées dans `app/polices/`, déclarées par la feuille (pas de
  préchargement) et gardées dans la coque de l'agent de service.
- La couleur de la barre du navigateur (`<meta name="theme-color">`, et
  `theme_color` du manifeste) est celle de `--fond` : `#f2f4ef` en clair,
  `#0e1210` en sombre, dans l'application, l'atelier et l'aide. La page locale
  du socle (`src/page_web.h`), qui a sa propre feuille, garde `#ffffff` et
  `#0d0e10`.
- **Le terrarium est une photo**, jamais un dessin dans le code : un rendu 3D
  par espèce, en clair et en sombre, en grand et en vignette
  (`app/terrariums/`, noms dans la feuille). Le gabarit ne pose que
  `<div class="terrarium" data-espece="…">` ; la feuille choisit l'image
  (`--photo-clair`, `--photo-sombre`, `--vignette-…`) selon l'espèce et le
  thème, et `.halo` ajoute la lueur d'une zone qui chauffe. Aucune adresse
  d'image dans `app.js`, aucun style en ligne. Une espèce nouvelle : ses
  quatre images, une règle `.terrarium[data-espece="…"]`, une entrée dans
  `ESPECES` avec ses températures proposées, son nom en français et en
  anglais. Les photos ne sont pas dans la coque : l'agent de service garde
  celles qu'on a affichées.
- `--zone-1` (orange, point chaud) et `--zone-2` (bleu, zone fraîche) sont
  réservés aux deux zones : pastilles, jauges, courbes, jamais le petit texte.
- Contrastes ≥ 4,5:1 vérifiés par axe ; tout changement de jeton se vérifie en
  clair **et** en sombre.
- Classes en français et en kebab-case, nommées par rôle : `.carte`, `.feuille`,
  `.btn`, `.btn-secondaire`, `.btn-danger`, `.btn-petit`, `.ligne-reglage`,
  `.rubrique`, `.onglet`, `.segment`, `.puce`, `.interrupteur`, `.badge`,
  `.aide`, `.discret`.
  Réutiliser avant de créer. **Une classe qui ne sert plus s'en va avec son
  écran** : `outils/recoins/styles.test.js` refuse une règle dont la classe
  n'apparaît nulle part (une classe composée à l'exécution, `etat-${code}`,
  y déclare son préfixe).
- Animations courtes (`.08s` à `.22s`, `ease`/`ease-out`), et respect de
  `prefers-reduced-motion`.
- Mobile d'abord ; largeur de contenu bornée (`max-width: 1040px`).
- Une modification visible fait régénérer les références visuelles par la CI
  (workflow « Références visuelles », lancé à la main sur la branche) ; en
  local, `--mettre-a-jour` sert à inspecter, jamais à produire les références
  du dépôt.

## 10. Sécurité et performance

- CSP stricte (`netlify.toml` et `<meta>` de `index.html`) : pas de script
  inline, pas de style inline, pas de domaine tiers. Une ressource nouvelle est
  servie depuis `app/`.
- Secrets locaux (code d'appairage) chiffrés si un code de verrouillage existe
  (PBKDF2 + AES-GCM) ; ne jamais les journaliser ni les mettre dans une URL autre
  que l'étiquette.
- Un fichier nouveau servi hors ligne s'ajoute à `COQUE` (`sw.js`) ; le nom du
  cache change à chaque publication.
- `outils/budget.js` affiche le poids de chaque fichier : regarder avant/après.

## 11. Tests

- `npm test` (outils) : démo, aide, budget, lint, types.
- `npm run recoins` : chaque branche de `app/*.js` dans jsdom — **100 % de
  couverture exigé** ; une branche nouvelle arrive avec son test dans
  `outils/recoins/`.
- `npm run test:navigateur`, `test:accessibilite`, `test:visuel` pour ce qui se
  voit.
- `app/demo.html` se **reconstruit** (`npm run demo`) : ne jamais l'éditer.
