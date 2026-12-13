# Guidelines — site de marque Exotic World

Statut : **cadre du site complet** (une page d'accueil et une page par produit),
pour qu'il naisse avec les mêmes exigences que l'application. Une première page
existe, pas encore en ligne : la page de réservation du socle (`site/`,
décision `docs/decisions/0016-site-de-marque.md`). Elle suit ce cadre pour ses
règles (§5 à §9) ; l'architecture à gabarits et à fiches (§2 à §4) viendra avec
la deuxième page. Les choix marqués *à décider* encore ouverts sont listés à la
fin de cette décision.

## 1. Ce que le site doit faire

1. **Présenter la marque** et donner envie : la page d'accueil (`/`).
2. **Présenter chaque produit** sur sa page (`/produits/<slug>/`) : à quoi il
   sert, ce qu'il garantit, ce qui est dans la boîte, caractéristiques,
   questions fréquentes, comment l'obtenir.
3. **Mener à l'action** : contact, précommande ou achat, et « Ouvrir
   l'application » pour qui a déjà un socle. Tant que le socle n'a ni prix ni
   date, l'action est la réservation par e-mail, sans paiement (décision `0016`).
4. Héberger ce qui est public et durable : mentions légales, confidentialité,
   conditions de vente, `/.well-known/security.txt`.

Ce que le site **ne fait pas** : piloter un socle (c'est `app.exotic-world.fr`),
demander un compte, déposer des traceurs publicitaires.

## 2. Architecture recommandée

Fidèle au reste du dépôt : **pas de framework, pas de CMS, HTML statique
généré**.

```
site/
  gabarits/            accueil.html, produit.html, page.html, morceaux/ (en-tête, pied, carte-produit…)
  produits/<slug>.json une fiche par produit (contenu FR + EN, caractéristiques, images)
  pages/               textes longs en Markdown (légal, à propos)
  style.css            jetons de la marque + composants du site
  images/              sources (les déclinaisons AVIF/WebP sont générées)
  netlify.toml         en-têtes et redirections du site (si Netlify)
outils/construire-site.js   site/ → site/public/ (HTML, sitemap, images, hreflang)
outils/test-site.js         liens, schéma des fiches, HTML, axe-core, poids
```

- **Une fiche JSON par produit** est la seule source : la page produit, la
  carte sur l'accueil, le JSON-LD `Product`, le `sitemap.xml` en sortent. Ajouter
  un produit = ajouter une fiche et ses images, sans toucher au code.
- Gabarits : mêmes principes que l'application. Des **fonctions gabarits**
  dans `construire-site.js` (`carteProduit(fiche)`, `tableauCaracteristiques(fiche)`,
  `faq(questions)`), qui échappent tout ce qui vient d'une fiche (`esc()`).
  Pas de moteur de gabarits externe tant qu'un besoin réel ne l'impose pas.
- **Zéro JavaScript par défaut.** Menu, FAQ (`<details>`), galerie (défilement
  CSS `scroll-snap`) se font en HTML et CSS. Un script éventuel est un fichier
  `site/*.js` servi depuis le site, chargé en `defer`, et la page marche sans lui.
- Fichiers générés (`site/public/`) : jamais retouchés, jamais commités ; la CI
  vérifie que la construction passe.
- Hébergement (*à décider*) : un second site Netlify sur le même dépôt (base
  `site/`, commande `node outils/construire-site.js`) — même chaîne de
  publication que l'application, aperçu de chaque PR — ou l'hébergement
  Hostinger déjà payé avec le domaine. Recommandation : Netlify, pour les
  aperçus et les en-têtes versionnés.
- Domaine : `exotic-world.fr` (racine) pour le site, `www.` en redirection 301
  vers la racine ; `app.` et `api.` inchangés.

## 3. Page d'accueil (`/`)

Ordre des sections, de haut en bas :

1. **Bandeau** : promesse en une phrase, visuel du socle en situation, deux
   boutons (« Découvrir le socle », « Ouvrir l'application »).
2. **Pourquoi** : trois arguments, chacun prouvé par un fait (stabilité
   ±0,5 °C, sécurité à double coupure, tout se règle depuis le téléphone).
3. **Produits** : une carte par fiche (`carteProduit`), même si un seul produit
   existe.
4. **Comment ça marche** : trois étapes côté client (on reçoit le socle monté,
   on scanne l'étiquette, c'est réglé).
5. **L'application** : captures réelles (`npm run captures`), alertes, courbes,
   partage.
6. **Confiance** : monté et testé à l'atelier, rodage, support, mises à jour.
7. **FAQ** courte, puis **contact**.

## 4. Page produit (`/produits/<slug>/`)

Gabarit unique, rempli par la fiche :

| Section | Champ de la fiche |
|---|---|
| Titre, sous-titre, visuels | `nom`, `accroche`, `images[]` (avec `alt`) |
| Bénéfices (3 à 5) | `benefices[]` : `titre`, `texte`, `preuve` |
| Ce qui est dans la boîte | `contenu[]` |
| Caractéristiques | `caracteristiques` : zones, puissance, alimentation, dimensions, connectivité, sécurité |
| Compatibilité | `compatibilite` : types et tailles de terrarium, espèces indicatives |
| Application | lien vers la section commune, captures |
| Prix et disponibilité | `prix`, `disponibilite` (*à décider* : précommande, vente, liste d'attente) |
| FAQ | `faq[]` |
| Documents | manuel PDF de la release, fiche de sécurité |

Une fiche se valide contre `site/produit.schema.json` (comme
`protocole.schema.json`) dans `test-site.js`.

## 5. Règles de contenu

- Voix et noms : `marque.md` (tutoiement, aucun jargon, « socle chauffant »).
- **Toute affirmation chiffrée est vraie et sourcée** dans le dépôt
  (exigence produit, banc `sim/precision.cpp`, fiche de sécurité). Pas de
  « meilleur », « n° 1 », ni de comparaison nommée avec un concurrent.
- Pas de marquage CE, de « ® » ni de mention de conformité avant qu'elle soit
  acquise (`docs/conformite.md`).
- Photos réelles du produit ; un rendu 3D se dit comme tel.
- Français d'abord, anglais ensuite (`/en/…`) avec `hreflang` réciproques ;
  une page sans traduction ne se publie pas dans l'autre langue.

## 6. Visuel

- Mêmes jetons que l'application (`--fond`, `--texte`, `--accent`, `--zone-1`,
  `--zone-2`, `--rayon`…), mêmes polices (Inter auto-hébergée), clair et
  sombre automatiques. Au départ, `site/style.css` recopie les jetons et
  `test-site.js` vérifie qu'ils concordent avec `app/style.css` (même méthode
  que l'atelier pour les seuils du firmware). Si les deux divergent un jour,
  extraire `jetons.css` partagé, dans une décision.
- Mise en page généreuse, grandes photos, peu de texte par écran ; l'orange et
  le bleu des zones restent des accents, jamais des fonds de section.
- Mobile d'abord ; images en AVIF et WebP avec `width`/`height`, `loading="lazy"`
  sauf la première ; `prefers-reduced-motion` respecté.

## 7. Qualité exigée (vérifiée en CI)

- Lighthouse ≥ 95 en performance, accessibilité, bonnes pratiques et SEO, sur
  l'accueil et chaque page produit (`.lighthouserc.json` étendu).
- axe-core sans violation, en clair et en sombre.
- Poids : HTML + CSS + polices < 150 Ko par page hors photos ; première photo
  < 200 Ko.
- Liens internes et ancres vérifiés ; aucune ressource tierce.

## 8. Référencement

- `<title>` et `<meta name="description">` propres à chaque page ;
  `<link rel="canonical">` ; balises Open Graph (image 1200 × 630 par produit).
- JSON-LD : `Organization` sur l'accueil, `Product` (avec `offers` quand le prix
  existe) et `FAQPage` sur chaque page produit, générés depuis la fiche.
- `sitemap.xml` et `robots.txt` générés ; URL en minuscules, sans extension,
  slugs français stables (une URL publiée ne change plus, sinon redirection 301).

## 9. Sécurité et vie privée

- En-têtes comme l'application : CSP `default-src 'self'` sans script inline,
  `frame-ancestors 'none'`, HSTS, `nosniff`, `Referrer-Policy`.
- **Pas de cookie, pas de traceur tiers.** Une mesure d'audience, si elle est
  voulue, est sans cookie et auto-hébergée ou européenne (*à décider*), et
  déclarée dans la page de confidentialité.
- Formulaire de contact : de préférence un simple lien `mailto:` ; un
  formulaire passerait par le serveur Exotic World (route dédiée, anti-abus) et
  serait déclaré dans la confidentialité.

## 10. Plan de mise en place

1. Décision `NNNN-site-de-marque.md` : hébergement, vente ou précommande,
   mesure d'audience, nom de l'application.
2. `site/produit.schema.json` et la première fiche (socle chauffant 2 zones).
3. `outils/construire-site.js` + gabarits accueil et produit, `test-site.js`.
4. Contenus FR, photos, puis EN.
5. Pages légales du site (mentions, confidentialité, CGV si vente).
6. CI : construction, tests, Lighthouse ; mise en ligne sur `exotic-world.fr`.
