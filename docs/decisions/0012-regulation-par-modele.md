# 0012 — Régulation par modèle de la plaque, exigence chiffrée et vérifiée

Date : décembre 2026. Statut : adoptée. Remplace le régulateur PI, ses créneaux
de 30 s et l'autotune par relais (Åström-Hägglund).

## Contexte

L'exigence est posée en chiffres : **95 % du temps à ±0,5 °C de la consigne, et
jamais plus de 1 °C au-dessus**. Le régulateur PI ne la tenait pas : la sonde,
sous le substrat, voit la chaleur du tapis avec trente secondes à trois minutes
de retard, si bien qu'un régulateur qui ne regarde que la sonde chauffe encore
quand la plaque est déjà assez chaude, et dépasse ; ses créneaux de 30 s
faisaient des vagues de plusieurs dixièmes de degré sur une plaque légère ; et
l'autotune par relais faisait osciller la zone une heure pour des réglages qui
dépendaient du bruit de la sonde.

## Décision

- **Un modèle de la plaque par zone** : à pleine puissance, la plaque gagne
  tant de degrés par seconde (le gain) ; la sonde la suit avec une constante de
  temps (le retard) ; la plaque perd vers la pièce. `regulation.cpp`, sans
  dépendance Arduino, testé à 100 % sur PC.
- **Un estimateur** (filtre de Kalman) tient la température de la plaque en
  avance sur la sonde et une perturbation (pièce, porte, animal) ; une lecture
  aberrante est écartée, un trou de mesures repart de la sonde.
- **Une trajectoire d'approche** vers la consigne, aussi rapide que le tapis le
  permet et qui ralentit à l'arrivée ; la commande tient la plaque dessus,
  pertes estimées comprises ; l'intégrale lente ne travaille qu'arrivée, et
  s'arrête quand la chauffe ne peut plus suivre (tapis à fond, alimentation
  partagée) ; un garde-fou coupe dès que la plaque estimée a 0,4 °C d'avance.
- **Une période de 2 s**, une impulsion par zone et par période, coupée à son
  heure par une minuterie (`esp_timer`) même si la boucle est retenue.
- **L'apprentissage de la plaque** remplace l'autotune : depuis une plaque au
  repos avec 2 °C de marge, quelques impulsions dosées, jamais assez pour
  dépasser, puis un ajustement de la réponse (gain, retard), gardé seulement
  si l'amplitude vue dépasse nettement le bruit ; plaque lourde, la montée
  régulée est écoutée. Une fois par socle neuf, tout seul ; le résultat est
  gardé en NVS. L'action « autotune » du canal de commande le lance toujours.
- **Le partage de l'alimentation** quand un seul tapis peut chauffer : d'abord
  ce qui tient chaque zone à sa consigne, puis le reste pour que les deux
  manquent du même nombre de degrés (la zone prioritaire compte double).
- **L'exigence est un test** : `sim/precision.cpp` tire des terrariums au
  hasard (`sim/plante.h` : tapis, plaque, substrat, sonde, pièce) et échoue si
  un seul passe sous 95 % ou dépasse de plus de 1 °C. Il tourne dans
  `make test`, sous les sanitizers et dans la couverture. Le bilan du Suivi et
  le rodage de l'Atelier jugent les vrais socles avec les mêmes règles : les
  montées et les descentes de consigne, la pièce qui chauffe à la place du
  tapis et le tapis à fond qui n'y suffit pas sont mis à part.

## Conséquences

- Mesuré sur 5 000 zones tirées au hasard : pire cas 96,7 % du temps à
  ±0,5 °C, médiane 100 % ; dépassement médian +0,12 °C, pire +0,75 °C. Sous
  bruit, lectures parasites et boucle retenue (3 000 zones) : 96,6 %, +0,69 °C.
- Un socle neuf peut attendre jusqu'à 45 minutes sans chauffer, le temps
  d'avoir de la marge pour apprendre sa plaque ; ensuite il chauffe avec le
  modèle du prototype et apprendra au démarrage suivant.
- La bande proportionnelle et le gain intégral n'ont plus d'effet : encore
  acceptés (protocole, sauvegardes) pour les applications d'avant, retirés des
  interfaces.
- Le modèle est un modèle : un tapis ou un substrat changé le rend faux. La
  régulation reste stable (le filtre et l'intégrale absorbent un écart de
  gain), mais moins précise jusqu'à « Réapprendre la plaque ».
- `ModelePlaque` (12 octets par zone) s'ajoute à la NVS ; `ReglagesGlobaux`
  passe de 96 à 100 octets (révision des réglages, qui coupe aussi la veille
  de jour de l'écran sur les socles mis à jour).
