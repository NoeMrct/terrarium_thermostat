# Décisions d'architecture

Une page par décision qui a façonné le projet : le contexte, ce qui a été
choisi, ce que ça coûte. Le format est celui des *architecture decision
records* : court, daté, jamais réécrit — une décision changée donne une nouvelle
page qui remplace l'ancienne.

| N° | Décision |
|---|---|
| [0001](0001-broker.md) | Le client ne possède pas le broker : local sans compte, distance en option |
| [0002](0002-appairage.md) | Appairage par un code secret du socle, jamais par un compte |
| [0003](0003-un-tapis-a-la-fois.md) | Un seul tapis alimenté à la fois, par construction |
| [0004](0004-client-mqtt-maison.md) | Un client MQTT écrit pour l'application plutôt que MQTT.js |
| [0005](0005-partitions.md) | Table de partitions sur mesure : 1,5 Mo par image, 896 Ko de fichiers |
| [0006](0006-publication-sur-changement.md) | Publication MQTT sur changement, et protocole versionné |
| [0007](0007-retour-arriere-ota.md) | Mises à jour validées après coup, retour arrière automatique |
| [0008](0008-mise-a-jour-tiree.md) | Mise à jour tirée par le socle depuis les releases GitHub |
| [0009](0009-serveur-optionnel.md) | Un serveur auto-hébergé en option, jamais obligatoire |
| [0010](0010-repartitionnement.md) | Repartitionnement : 1,69 Mo par image, 512 Ko de fichiers (remplace 0005) |
| [0011](0011-mises-a-jour-automatiques.md) | Mises à jour automatiques signées, la nuit, en déploiement progressif (remplace en partie 0008) |
| [0012](0012-regulation-par-modele.md) | Régulation par modèle de la plaque : 95 % du temps à ±0,5 °C, 1 °C de dépassement au plus, vérifiés par un banc |
| [0013](0013-firmware-dans-src.md) | Le firmware rangé dans `src/` : seuls le croquis et `partitions.csv` restent à la racine |
| [0014](0014-image-plus-legere.md) | Une image plus légère de 107 Ko : sans exceptions C++ (`build_opt.h`), sans ArduinoOTA dans une image signée |
| [0015](0015-design-vivant.md) | Le design « Vivant » : le terrarium en photo par animal, quatre onglets, des feuilles qui ramènent d'où l'on vient |
| [0016](0016-site-de-marque.md) | Le site de marque commence par une page de réservation : une action, une page écrite à la main, démonstration tant que le formulaire n'est pas branché |
