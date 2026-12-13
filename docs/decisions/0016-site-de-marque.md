# 0016 — Le site de marque commence par une page de réservation

Date : décembre 2026. Statut : adoptée pour la page et sa construction ; la
mise en ligne attend les choix listés à la fin.

## Contexte

`docs/guidelines/site-marque.md` décrit le site complet — un accueil, une page
par produit, les pages légales —, généré depuis une fiche par produit, et
demande une décision avant la première ligne de code : ce que le site propose
au visiteur, où il est hébergé, s'il mesure son audience.

En décembre 2026, le socle n'est pas en vente : il n'a ni prix ni date. Ce
qu'il faut savoir d'abord, c'est qui en veut un. Trois maquettes puis deux
versions de la page ont mené au même arbitrage : **une page, tournée vers une
seule action, réserver** — pas vers l'application, que le visiteur n'a aucune
raison d'ouvrir tant qu'il n'a pas de socle. Les mêmes retours ont écarté ce
qui ressemble à une page de logiciel : une seule voix typographique, une idée
par section, peu de texte par écran.

## Décision

- **Une page, une action.** `site/index.html` présente le socle et demande un
  e-mail pour réserver une place dans la première série : ni paiement, ni
  compte. Trois formulaires dans la page, le même. Rien n'y mène à
  l'application.
- **Une page écrite à la main, pas encore de générateur.** Elle s'ouvre d'un
  double-clic, formulaire compris. Les gabarits et les fiches produit de la
  guideline (§2 et §4) viendront avec la deuxième page : pour une seule, ils
  feraient plus de code que de contenu.
- **Une construction minuscule, sans dépendance.** `outils/construire-site.js`
  copie la page et ce qu'elle charge vers `site/public/` et n'y écrit que ce
  qui ne peut pas l'être d'avance ou qui ferait doublon avec le texte :
  l'adresse qui reçoit les réservations (variable `EXOTIC_RESERVATION`), les
  données structurées, tirées du contenu de la page, `robots.txt` et
  `sitemap.xml`, tirés de son adresse canonique.
- **Démonstration par défaut ; la production est refusée tant que la page
  affirmerait une chose fausse.** Sans adresse de réservation, le formulaire
  répond comme le vrai mais n'envoie rien, la page le dit en pied et reçoit
  `noindex`. Une construction de production (`--production`, ou
  `CONTEXT=production` chez Netlify) échoue sans adresse, avec une adresse que
  la politique de sécurité ne laisserait pas joindre, ou tant que le compteur
  « 37 réservés sur 100 » est marqué `data-exemple`.
- **Référencement** (guideline §8). Le titre de l'onglet et la description
  portent les mots que les gens tapent — socle chauffant, terrarium, tapis
  chauffant, reptile ; une question répond à « faut-il un thermostat en
  plus ? ». Adresse canonique `https://exotic-world.fr/`, aperçu de partage de
  1200 × 630, icône en PNG, plan du site avec ses images. Données structurées :
  `Organization`, `WebSite`, `WebPage` et `FAQPage` ; `Product` attend le prix.
  Le titre principal reste la promesse (« Chaud ici. Frais là. Et toi,
  tranquille. ») : il s'adresse à quelqu'un qui vient d'arriver, pas à un
  moteur.
- **Mêmes couleurs, mêmes polices, mêmes règles que l'application.** Les
  jetons sont recopiés dans `site/style.css` et `outils/test-site.js` vérifie
  qu'ils concordent avec `app/style.css` ; les polices sont les mêmes fichiers.
  Ni style ni script en ligne : la page tient sous `default-src 'self'`. Un
  seul script, différé, dont la page se passe : sans lui, tout se lit et le
  formulaire cède la place à l'adresse de contact.
- **Ni mesure d'audience, ni cookie, ni ressource tierce** (guideline §9).
- **L'hébergement est préparé pour Netlify, pas encore choisi.**
  `site/netlify.toml` fixe la commande, le dossier publié et les en-têtes d'un
  second site Netlify dont le dossier de base est `site/`. En attendant le
  service de réservation, ce site publie la démonstration à son adresse en
  .netlify.app, pour la montrer : `EXOTIC_SITE=demonstration`, posé par
  `netlify.toml`, la garde non indexée et sans envoi même en production.
  Rien n'est publié sur `exotic-world.fr`.

## Conséquences

- **Ce que le référencement ne donnera pas tout de suite.** Google n'affiche
  plus les questions dépliées sous un résultat depuis mai 2026 : `FAQPage` est
  là parce qu'elle dit vrai et sert aux autres lecteurs, pas pour une promesse
  d'affichage. Et il tient pour invalide un produit décrit sans prix, sans avis
  ni note, ce qu'il signale au propriétaire du site : la guideline (§8)
  prévoyait `Product` d'abord et `offers` « quand le prix existe », la page
  attend le prix pour l'un comme pour l'autre (`PRODUIT.offre` dans
  `outils/construire-site.js`).
- **Thème clair seulement, français seulement.** La guideline (§6) demande le
  sombre automatique et (§5) l'anglais ensuite : à faire avant d'étendre le
  site, pas avant cette page.
- **Pas de pages légales propres au site** : le pied de page renvoie vers
  celles de l'application.
- **Toutes les images sont des rendus 3D**, dits comme tels dans la page. Ils
  montrent le socle tel que `docs/guidelines/marque.md` §5 le dit : une
  proposition, à aligner sur le produit réel.
- **Le signe à deux barres** (orange et bleue) qui accompagne « Exotic World »
  dans la page, son icône et son aperçu de partage n'est pas l'icône de
  l'application. C'est une proposition : à adopter comme signe de la marque,
  ou à remplacer.
- **Trois images dérivées sont versionnées** (`icone-192.png`,
  `apple-touch-icon.png`, `partage.jpg`), comme les icônes de l'application :
  `npm run site:images` les refait quand l'icône, la photo d'accueil ou la
  promesse changent. La construction, elle, n'a besoin d'aucun navigateur.
- **Les essais** : `npm test` lance `test-site.js` (construction, liens,
  référencement, charte, formulaire dans jsdom) ; `test-site-navigateur.js`
  ouvre la page dans Chromium sous sa politique de sécurité et y passe
  axe-core ; `npm run lighthouse:site` exige 95 partout. La CI n'appelle pas
  `npm test` : les étapes à ajouter au workflow sont dans `site/LISEZMOI.md`,
  pour une personne du dépôt (`docs/publication.md`).

## Ce qui reste à décider avant la mise en ligne

1. **Où partent les réservations.** Une route dédiée du serveur Exotic World,
   protégée contre les abus (guideline §9), l'e-mail de confirmation, le
   retrait « d'un clic » que la page promet, et le paragraphe correspondant
   dans la page Confidentialité.
2. **Le compteur** : un vrai nombre, tenu à jour, ou pas de compteur ; et la
   taille de la première série.
3. **L'hébergement** : Netlify, recommandé par la guideline, ou l'hébergement
   déjà payé avec le domaine ; puis le DNS de `exotic-world.fr` et `www.` en
   redirection vers la racine.
4. **Le prix et la date**, que la page ne donne pas.
5. **Ce que la page suppose** et que personne n'a confirmé : la réservation
   sans acompte, les terrariums de 90 × 45 cm, le contenu du carton. La liste
   est dans `site/LISEZMOI.md`.
6. **L'abonnement** : la question attend sa réponse, en commentaire dans la
   page.
7. **Le nom de l'application** (« Terrariums » ou « Exotic World »), que cette
   page ne tranche pas : elle ne la nomme pas.
