# 0015 — Le design « Vivant » : le terrarium en photo, quatre onglets, des feuilles qui ramènent d'où l'on vient

Date : décembre 2026. Statut : adoptée.

## Contexte

Depuis la refonte de novembre 2026 (I12), l'application est blanche et noire.
Le terrarium y est **dessiné** : un SVG de trois quarts, composé dans `app.js`,
dont les zones s'éclairent. L'accueil d'un socle porte tout le reste : quatre
boutons ronds et huit rubriques qui s'ouvrent en feuilles.

Les maquettes de décembre proposaient trois pistes — Épure, Vivant, Nuit. La
piste **Vivant** a été retenue, avec deux remarques qui ont pesé plus que le
reste : le terrarium dessiné « manque cruellement de détails », il faut du
réalisme ; et il en faut **un par type de reptile**. Un dessin vectoriel ne
donne ni l'un ni l'autre sans devenir un programme de dessin à lui seul.

Ce qui ne bouge pas : aucune dépendance dans `app/`, une politique de sécurité
sans style en ligne, tout fonctionne hors connexion, Lighthouse à 90 au moins,
des contrastes de 4,5:1, l'orange et le bleu réservés aux deux zones, et pas
de nouveau firmware pour un changement d'apparence.

## Décision

- **Un langage visuel porté par les jetons.** Fond sauge, cartes blanches très
  arrondies, vert forêt pour l'action ; titres et grands chiffres en Manrope,
  texte en Inter. Les composants ne connaissent toujours aucune couleur : le
  thème sombre redéfinit les mêmes jetons. Le détail est dans `app/style.css`
  et `docs/guidelines/marque.md` §3.
- **Le terrarium est une photo, et c'est la feuille de style qui la choisit.**
  Chaque animal a son rendu 3D — gecko léopard, python royal, pogona, gecko à
  crête, serpent des blés, et un terrarium sans animal pour « autre » —, de
  jour pour le thème clair, de nuit pour le thème sombre, en grand et en
  vignette (`app/terrariums/`, WebP). Le gabarit ne pose que
  `<div class="terrarium" data-espece="…">` ; une règle par espèce donne les
  quatre images à des variables CSS, et le thème prend la bonne. Rien dans
  `app.js` ne connaît une adresse d'image, et la politique de sécurité n'a pas
  eu à s'ouvrir aux styles en ligne.
- **La chauffe est un calque.** La lueur de chaque zone est une image à part
  (`.halo`), posée sur la photo : éteinte, faible quand la zone attend son
  tour, pleine quand elle chauffe. Deux lueurs par thème servent à tous les
  animaux — 28 images en tout, au lieu d'une photo par animal, par thème et par
  état de chauffe.
- **Les photos ne sont pas dans la coque de l'agent de service.** Les six
  animaux pèsent 0,7 Mo ensemble, et un client n'en affiche qu'un ou deux :
  l'installation ne les télécharge pas. L'agent de service garde chaque photo à
  son premier affichage, comme toute autre réponse ; elle est là ensuite sans
  connexion.
- **L'animal est gardé sur l'appareil**, à côté du nom du terrarium
  (`config.socles[i].espece`). Ni le socle ni le serveur ne le connaissent : le
  protocole ne change pas, et le choix marche avec tous les socles déjà en
  service. Sans choix, le terrarium s'affiche sans animal.
- **Des températures proposées, jamais imposées.** Chaque espèce vient avec
  des repères de départ (`ESPECES` dans `app.js`) : point chaud et zone
  fraîche, le jour et la nuit. « Appliquer ces températures » les envoie après
  confirmation ; à l'installation, elles remplissent la grille des réglages de
  départ, qui reste modifiable. Changer d'animal ne change aucun réglage. Le
  pogona est proposé à 36 °C au point chaud, pas davantage : la coupure de
  sécurité est à 40 °C par défaut, et une consigne trop proche la
  déclencherait.
- **Quatre onglets, et des feuilles.** Accueil, Courbes, Horaires et Réglages
  restent en bas de l'écran ; tout le reste s'ouvre en feuille par-dessus : les
  plages et les vacances sous Horaires, les huit rubriques sous Réglages.
  Depuis l'accueil un onglet s'empile dans l'historique, d'un onglet à l'autre
  l'entrée est réécrite : le retour du téléphone ramène à l'accueil, puis à la
  liste.
- **Une feuille ramène d'où elle a été ouverte.** Les vacances ouvertes depuis
  l'accueil y retournent, les températures ouvertes depuis une zone aussi, et
  les réglages de l'application ouverts depuis un terrarium reviennent à ce
  terrarium. Depuis I12, la flèche menait toujours à l'écran parent : avec des
  raccourcis sur l'accueil, elle déposait ailleurs que là où l'on était. Sans
  origine connue — rechargement, lien, notification —, la flèche mène toujours
  au parent. Son libellé dit où elle mène.

## Conséquences

- **Le poids.** Le démarrage passe de 108,6 à 113,5 Ko publiés ; le premier
  chargement de 156,9 à 186,3 Ko, dont 24,5 Ko pour Manrope. S'y ajoute la
  photo de l'accueil : 61 à 68 Ko en clair, 25 à 29 Ko en sombre. Le SVG du
  terrarium et son code ont quitté `app.js`.
- **Toutes les références visuelles changent**, et trois écrans s'y ajoutent
  (Horaires, Réglages, « Nom et animal »). Le banc visuel attend les photos
  avant chaque capture.
- **L'animal ne suit pas le compte.** Choisi sur un téléphone, il est à
  choisir de nouveau sur un autre, et la personne avec qui un socle est
  partagé voit un terrarium sans animal tant qu'elle n'a pas choisi. Le garder
  dans le socle demanderait une version du firmware et du protocole ; sur le
  serveur, il manquerait à ceux qui n'ont pas de compte. À rouvrir si le besoin
  se confirme.
- **Une photo jamais affichée n'est pas disponible hors connexion**, et une
  nouvelle version de l'application retélécharge celle de l'accueil à sa
  première visite. Sans elle, la carte reste vide ; tout le reste fonctionne.
- **Une espèce de plus** : quatre images, une règle
  `.terrarium[data-espece="…"]`, une entrée dans `ESPECES`, son nom en
  français et en anglais. Les rendus viennent d'une scène 3D qui n'est pas
  dans ce dépôt : elle est à y verser, ou à refaire, pour qui voudra en
  ajouter.
- **Les températures proposées engagent la marque** : elles sont à faire
  relire par quelqu'un qui élève ces animaux avant la première vente, et
  l'application les présente comme des repères à ajuster.
- **Ce qui reste des maquettes** : la barre latérale des écrans larges (la
  barre d'onglets y flotte en bas, centrée), l'installation en huit écrans
  (elle garde ses étapes, avec le choix de l'animal dans les réglages de
  départ), la refonte de l'atelier (il prend les couleurs, pas une nouvelle
  mise en page). La page locale du socle garde sa propre feuille.
