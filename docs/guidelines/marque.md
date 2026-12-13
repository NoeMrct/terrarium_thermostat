# Guidelines — marque Exotic World

Ce document fixe comment la marque apparaît dans le produit, l'application, les
e-mails, la documentation publique et le futur site. Il ne remplace pas le dépôt
de marque (INPI, classes 9, 11 et 42 prévues) : tant qu'il n'est pas fait, pas de
« ® » ; « ™ » n'est pas utilisé non plus.

## 1. Les noms

| Nom | S'emploie pour | Ne s'emploie pas pour |
|---|---|---|
| **Exotic World** | la marque, l'entreprise, le site, le serveur côté public (« le serveur Exotic World »), les e-mails, les étiquettes | — |
| **le socle chauffant** / **le socle** | le produit (« socle chauffant connecté » à la première mention) | « thermostat », « boîtier », « device » côté client |
| **l'application** | l'application de pilotage | « la PWA », « le front » côté client |
| **Terrariums** | nom historique de l'application installée (`manifest.json`, `<title>`) et du serveur dans le code | les textes publics nouveaux : à arbitrer, voir §5 |

Graphie : **Exotic World**, deux mots, capitales initiales, jamais « ExoticWorld »,
« EXOTIC WORLD » (sauf logotype) ni « Exotic-World ». Le domaine s'écrit en
minuscules : `exotic-world.fr`.

Adresses officielles : `contact@exotic-world.fr`, `support@exotic-world.fr`,
`security@exotic-world.fr` (alias d'une seule boîte). Aucune adresse personnelle
dans le dépôt, les pages ou les e-mails.

Sous-domaines : `app.` (application et atelier), `api.` (serveur). Le site de
marque prendra la racine (voir `site-marque.md`).

## 2. La voix

- **Simple, chaleureuse, précise.** On parle à quelqu'un qui aime ses animaux,
  pas à un électronicien. Le produit « s'occupe de tout » ; on le prouve par des
  faits (« ±0,5 °C 95 % du temps ») plutôt que par des superlatifs.
- **Tutoiement** dans l'application, l'aide, les notifications et le site
  (cohérence avec l'application). **Vouvoiement** dans les mentions légales, la
  politique de confidentialité, les conditions de vente, la conformité et les
  échanges officiels (fournisseurs, administration). L'étiquette imprimée sur
  le socle vouvoie aussi (« Scannez pour installer »), comme les mentions
  réglementaires qu'elle porte ; l'atelier et la console, réservés à l'équipe,
  tutoient.
- Phrases courtes, verbe d'action en tête sur les boutons (« Installer un
  socle », « Demander de l'aide »), et un bouton nomme toujours son geste.
- Ce qui rassure avant ce qui impressionne : sécurité (coupure automatique,
  double protection matérielle), puis confort (application, alertes), puis
  technique — et la technique seulement si on la demande.
- Jamais de jargon côté client : pas de MQTT, broker, firmware, GPIO, OTA dans
  un texte client. On dit « mise à jour », « connexion », « le socle ne répond
  pas ».
- Anglais : même ton, *you* ; le français reste la référence.

## 3. Le visuel

Le langage visuel est celui de l'application (`app/style.css`), à réutiliser
tel quel. Il s'appelle « Vivant » (décision 0015) : on voit l'animal chez lui
avant de voir des chiffres.

- fond sauge très clair `#f2f4ef` et cartes blanches en clair, vert presque
  noir `#0e1210` en sombre ; texte `#18211c` ; bouton principal vert forêt
  `#1e3b2f` (vert pâle `#cfe8d6` en sombre) ;
- **Manrope** pour les titres et les grands chiffres, **Inter** pour le texte
  (variables, auto-hébergées dans `app/polices/`) ;
- **le terrarium en photo** : un rendu 3D réaliste par espèce (gecko léopard,
  python royal, pogona, gecko à crête, serpent des blés, et un terrarium sans
  animal), de jour en clair, de nuit en sombre, posé sur le socle, avec une
  lueur sous la zone qui chauffe. Pas d'illustration à plat, pas de photo de
  banque d'images : les rendus viennent tous de la même scène
  (`app/terrariums/`) ;
- deux couleurs signatures, **réservées aux zones** : orange `--zone-1`
  (#e0661c, point chaud) et bleu `--zone-2` (#2f6fdb, zone fraîche) ;
- rayons généreux (`--rayon: 26px`), flou sur les barres, animations courtes ;
- thème clair par défaut, sombre automatique.

L'icône est `app/icone.svg` ; ses déclinaisons PNG se régénèrent
(`npm run icones`). Un logotype Exotic World, quand il existera, vivra dans
`marque/` (SVG source + déclinaisons générées) et sera référencé ici.

## 4. Mentions obligatoires

Sur l'étiquette signalétique et les pages légales : marque, nom et adresse du
fabricant, modèle, numéro de série, 12 V continu 3 A, marquages de conformité
une fois établis (`docs/conformite.md`). Pas de marquage CE affiché avant que
le dossier soit complet.

## 5. Questions ouvertes

- Renommer l'application installée « Terrariums » en « Exotic World » (ou
  « Exotic World — Terrariums ») : `manifest.json`, `<title>`, textes `t()`,
  références visuelles, captures, manuel. À décider avant la première vente ;
  l'identifiant technique (`terrarium.*`, sujets `terrarium/…`) ne change pas.
- Nom commercial du produit (« Socle chauffant connecté », gamme, modèles) :
  à fixer avant les pages produit du site.
- Signe de la marque : la page de réservation (`site/`) accompagne « Exotic
  World » de deux barres, orange et bleue, qui font aussi son icône et son
  aperçu de partage. C'est une proposition : à adopter (il rejoindrait alors
  `marque/`) ou à remplacer par l'icône de l'application.
- Aspect du socle dans les rendus du terrarium (vert foncé, écran en façade,
  deux barres lumineuses) : c'est une proposition, à aligner sur le produit
  réel avant de réutiliser ces images sur le site ou un emballage.
