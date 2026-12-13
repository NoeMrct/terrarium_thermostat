# Site de marque — la page de réservation du socle chauffant

Le site d'Exotic World commence par une page : elle présente le socle et
demande un e-mail pour réserver une place dans la première série. Pourquoi une
seule page, écrite à la main : `docs/decisions/0016-site-de-marque.md`. Le cadre
du site complet : `docs/guidelines/site-marque.md`.

**Rien n'est en ligne.** Tant que personne n'a branché le formulaire, la page
est une démonstration, et elle le dit.

| Fichier | Rôle |
|---|---|
| `index.html` | La page. Elle s'ouvre telle quelle d'un double-clic. |
| `style.css` | Sa feuille de style : jetons et polices de l'application, téléphone d'abord. |
| `site.js` | La réservation et le choix de l'animal. La page se lit en entier sans lui. |
| `images/` | Photos (rendus 3D, en WebP), icône, et trois images dérivées : `icone-192.png`, `apple-touch-icon.png`, `partage.jpg` (`npm run site:images` les refait). |
| `polices/` | Manrope et Inter, les mêmes fichiers que `app/polices/` (licence OFL). |
| `netlify.toml` | Commande, dossier publié et en-têtes du site, pour le jour où il sera en ligne. |
| `public/` | Le site construit. Généré, jamais versionné. |

## Voir la page

- Le plus simple : double-cliquer `index.html`. Tout marche ainsi, formulaire
  compris.
- Sur un téléphone du même Wi-Fi : construire le site, servir `public/`
  (`python -m http.server 8080 -d site/public`, depuis la racine du dépôt), puis
  ouvrir `http://<adresse du PC>:8080`.

## Construire

```
cd outils
npm run site        # site/ → site/public/
```

`construire-site.js` n'a aucune dépendance. Il copie la page et ce qu'elle
charge, et n'écrit que trois choses : l'adresse qui reçoit les réservations,
les données structurées (tirées du texte de la page), `robots.txt` et
`sitemap.xml` (tirés de l'adresse canonique).

| Construction | Quand | Ce qu'elle donne |
|---|---|---|
| Démonstration | par défaut, et pour les aperçus de Netlify | Le formulaire répond « ta place est gardée » sans rien envoyer, le pied de page le dit, la page porte `noindex`. |
| Production | `--production`, ou `CONTEXT=production` (Netlify) | La page indexable. **Refusée** sans `EXOTIC_RESERVATION`, avec une adresse que `connect-src` ne permet pas, ou tant que le compteur porte `data-exemple`. |
| Démonstration publique | `EXOTIC_SITE=demonstration`, qui l'emporte sur `CONTEXT=production` ; `netlify.toml` la pose en attendant le service de réservation | La démonstration, servie à l'adresse en .netlify.app du site Netlify. Avec `--production`, la variable est refusée, comme toute autre valeur. |

`EXOTIC_RESERVATION` est l'adresse d'un service qui accepte

```
POST   Content-Type: application/json
{ "email": "…", "espece": "gecko-leopard", "origine": "serie-01" }
```

et répond par un code 2xx (`espece` n'est là que si la personne a choisi un
animal). Toute autre réponse affiche « La réservation n'est pas partie ». Le
champ caché `site` est un piège à robots : rempli, la page fait comme si tout
allait bien et n'envoie rien. Ce service doit être celui d'Exotic World
(guideline §9), et son origine citée dans `connect-src` (`netlify.toml`).

## Référencement

| Quoi | Où |
|---|---|
| Titre de l'onglet, description | `<title>` et `<meta name="description">` : socle chauffant, terrarium, tapis chauffant, reptile. De 30 à 60 et de 70 à 160 caractères. |
| Adresse canonique | `<link rel="canonical">` : la seule adresse écrite en entier. Le reste en est tiré. |
| Aperçu de partage | Balises `og:` et `twitter:card`, image `images/partage.jpg` (1200 × 630). |
| Données structurées | Écrites à la construction : organisation, site, page, questions. Une question n'est écrite qu'une fois, dans son `<details>`. Le produit s'y ajoute avec son prix. |
| `robots.txt`, `sitemap.xml` | Écrits à la construction. Le plan du site cite les images de la page. |
| Icône | `images/icone-192.png` pour les moteurs de recherche, `icone.svg` pour les navigateurs. |

Ce qu'il ne faut pas en attendre : Google n'affiche plus les questions
dépliées sous un résultat depuis mai 2026, et tient pour invalide un produit
décrit sans prix, sans avis ni note. Le produit n'est donc pas encore décrit.
Quand le prix existe, l'écrire dans la carte de réservation (un commentaire
marque l'endroit) et dans `PRODUIT.offre` (`outils/construire-site.js`) : la
description du produit et son offre apparaissent ensemble.

Une fois le site en ligne : déclarer le domaine dans l'outil pour webmasters
de chaque moteur et y donner l'adresse du plan du site ; vérifier l'aperçu en
collant l'adresse dans une messagerie.

## Vérifier

```
cd outils
npm run test:site               # construction, liens, référencement, charte, formulaire (jsdom) ; aussi dans npm test
npm run test:site:navigateur    # Chromium : politique de sécurité, téléphone, sans script, axe-core (Playwright)
npm run lighthouse:site         # 95 au moins partout (@lhci/cli)
```

La CI lance le lint et les types, qui couvrent `site.js`, mais pas ces trois
commandes : elles sont à ajouter au job `reseau` de
`.github/workflows/verification.yml`, par une personne du dépôt
(`docs/publication.md`) :

```yaml
      - name: Site de marque (construction, liens, référencement, formulaire dans jsdom)
        working-directory: outils
        run: node test-site.js

      - name: Site de marque dans un vrai Chromium (politique de sécurité, sans script, axe-core)
        working-directory: outils
        run: node test-site-navigateur.js

      - name: Site de marque, Lighthouse
        run: node outils/construire-site.js && outils/node_modules/.bin/lhci autorun --config=.lighthouserc.site.json
```

`.lighthouserc.site.json` mesure la démonstration : l'audit « page
indexable » y est écarté, puisqu'elle porte `noindex` exprès.

## Ce que la page affirme

| Dans la page | D'où ça vient |
|---|---|
| 100 socles dans la première série, 37 réservés | **Exemple.** Les deux nombres sont écrits dans `index.html` (`data-r="serie"` et `data-r="reserves"`, deux fois chacun) ; la jauge les suit. L'attribut `data-exemple` bloque la production tant qu'ils ne sont pas vrais. |
| Réservation gratuite, sans acompte, confirmée à l'ouverture des commandes | **Hypothèse à confirmer.** |
| Série prévue pour les terrariums de 90 × 45 cm | **Hypothèse à confirmer** (question « Est-ce qu'il va sous mon terrarium ? »). |
| Dans le carton : socle, deux sondes, alimentation 12 V, guide de pose | **Hypothèse à confirmer.** |
| ±0,5 °C de la température demandée, 95 % du temps | Exigence du produit (décision `0012`, banc `sim/precision.cpp`). |
| La zone s'arrête à 40 °C | Valeur de départ du firmware (`tempMax`), réglable par zone. |
| Un thermostat mécanique en dernier recours | Le bilame de chaque plaque (`docs/securite.md`). |
| Pas de thermostat à acheter en plus | Le socle régule lui-même chaque zone : c'est sa fonction. |
| 24 h de marche avant l'emballage | Durée par défaut du rodage (`docs/atelier.md`). |
| Températures proposées par animal | Celles de l'application (`ESPECES` dans `app/app.js`). |
| 14 jours pour changer d'avis après l'achat | Délai légal de rétractation de la vente à distance. |

Ni prix ni date dans la page. La question « Y a-t-il un abonnement ? » attend
sa réponse, en commentaire dans les questions. Toutes les images sont des
rendus 3D, et la page le dit.

## Avant la mise en ligne

La liste est dans la décision `0016` : brancher le formulaire sur le serveur,
un vrai compteur, l'hébergement et le DNS, le paragraphe de confidentialité
sur la liste d'attente, les hypothèses ci-dessus.

Chez Netlify, c'est un second site sur ce dépôt, de dossier de base `site`,
qui publie pour l'instant la démonstration à son adresse en .netlify.app. Le
jour de la vraie mise en ligne : retirer de `netlify.toml` le bloc
`[context.production.environment]`, poser `EXOTIC_RESERVATION` dans les
réglages du site, puis brancher le domaine. `test-site.js` lance la commande
de Netlify comme il la lance et suit ce que `netlify.toml` demande.
