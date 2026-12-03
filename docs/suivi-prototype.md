# Suivre un prototype de près

Un prototype part chez un testeur pour un mois. Au retour, il faut pouvoir dire
« tout va bien » avec des chiffres, ou montrer exactement ce qui n'a pas été.
Le **suivi complet** sert à cela : tout ce que le socle échange avec le serveur
est gardé en JSON, lisible en direct dans la console, résumé chaque jour, et
jugé par un bilan de contrôles chiffrés.

Deux étages, qui s'additionnent :

| | Qui le lance | Ce que cela ajoute |
|---|---|---|
| **Suivi complet** (serveur) | l'équipe, dans la console ; ou le socle lui-même, en passant en suivi rapproché | le serveur garde chaque message du socle : états des zones (un par minute au moins), santé, commandes reçues, réponses, liaison |
| **Suivi rapproché** (firmware 3.6) | le propriétaire du socle : application, page Atelier, console série | le socle envoie en plus un relevé complet toutes les 5 secondes, son journal et ses alertes en direct |

Un socle en suivi rapproché entre de lui-même en suivi complet : pour un
prototype, il suffit donc d'activer le suivi rapproché.

## 1. Mettre un prototype en suivi

Le socle doit être en firmware **3.6.0** au moins et relié au serveur
Terrariums.

- **À l'atelier**, étape 5 (étiquette), socle encore en ligne sur le banc :
  « Activer le suivi rapproché ». Un relevé toutes les 5 secondes pendant
  **45 jours** — le compte part de l'atelier, d'où la marge pour le trajet.
- **Depuis l'application** du testeur : son socle, *Service*, carte « Suivi
  rapproché », « Activer pour 35 jours » (ou 7 jours, pour un dépannage). Il
  confirme, et peut couper quand il veut.
- **Sur la console série** (USB) : `suivi 5 35` (période en secondes, durée en
  jours), `suivi` pour lire, `suivi off` pour couper.
- **Depuis la console d'administration**, pendant un accès support ouvert par
  le propriétaire : rubrique *Suivi*, « L'activer maintenant ».

Le réglage est gardé dans la mémoire du socle : il survit à un redémarrage et à
une coupure de courant, et s'éteint seul à son échéance.

Pour suivre un socle **sans** relevé rapproché (firmware plus ancien, ou simple
surveillance) : console, rubrique *Suivi*, « Suivre un socle ». Le serveur
garde alors ce que le socle publie déjà — un état par zone et par minute au
moins — avec les mêmes statistiques, en moins fin.

## 2. Ce qui est gardé

Une ligne JSON par événement, dans un fichier par jour :

```
donnees/suivi/<id>/<AAAA-MM-JJ>.ndjson           chaque entrée (compressé en .gz après deux jours)
donnees/suivi/<id>/<AAAA-MM-JJ>.minutes.ndjson   moyennes à la minute, pour les courbes longues
donnees/suivi/<id>/<AAAA-MM-JJ>.resume.json      statistiques du jour
donnees/suivi/config.json                        quels socles sont suivis
```

| Entrée | Contenu |
|---|---|
| `{"type":"socle","sujet":"suivi",…}` | le relevé rapproché : par zone température corrigée et mesure brute, consigne, demande, charge, chauffe, défaut, intégrale, biais ; signal Wi-Fi, mémoire libre, plus grand bloc, plus long tour de boucle, durée de marche ; courant et tension avec un INA219 |
| `sujet: "zone1/etat"`, `"zone2/etat"` | l'état de la zone tel que l'application le reçoit |
| `sujet: "sante"` | la santé : version, raison du dernier redémarrage, mémoire au plus bas, compteurs (reconnexions et secondes sans Wi-Fi ni broker, lectures de sonde invalides), heure du socle, mises à jour |
| `sujet: "journal"` | chaque ligne du journal du socle, numérotée |
| `sujet: "alerte"` | chaque alerte du socle (défaut, dérive, trop chaud, rétabli, mise à jour) |
| `sujet: "statut"`, `"maj"`, `"rapport"`, `"reponse"` | présence, avancement d'une mise à jour, rapport quotidien, réponses aux commandes |
| `{"type":"commande",…}` | chaque commande reçue : qui (compte, ou « serveur »), signée ou non, quoi |
| `{"type":"serveur",…}` | ce que le serveur a vu : connexion et déconnexion du socle, silence, notification envoyée au propriétaire |

Chaque entrée porte `t`, l'instant de sa réception par le serveur, en
millisecondes.

**Ce qui n'est jamais gardé** : le code d'appairage, les signatures, les clés
de session, les mots de passe (Wi-Fi, page locale, broker) — masqués à
l'enregistrement, « «masqué» » à leur place. Une adresse d'alerte (ntfy,
webhook) est réduite à son serveur, la position du terrarium arrondie au
dixième de degré, et la liste des réseaux Wi-Fi du voisinage à leur nombre.

**Volume** : à 5 secondes, 8 Mo par jour et par socle, 250 Mo par mois en
clair ; une vingtaine de Mo une fois compressés. Garde-fous : 25 socles suivis
à la fois, 64 Mo par socle et par jour, et plus rien n'est gardé s'il reste
moins de 300 Mo sur le disque (les comptes et l'historique des clients passent
avant). Conservation : 400 jours (`SUIVI_JOURS`).

## 3. La console, rubrique *Suivi*

- **En ce moment** : par zone, la température au centième, la consigne,
  l'écart, la demande, la charge, la mesure brute, l'intégrale et le biais ;
  puis le signal, la mémoire, le tour de boucle, la durée de marche, le
  firmware, les reconnexions. Mis à jour à chaque relevé.
- **Courbes** : températures et consignes des deux zones, et sous la courbe un
  ruban par zone là où son tapis était alimenté ; signal et mémoire en petit.
  De 15 minutes à 30 jours ; jusqu'à une heure, la courbe avance en direct.
- **Aujourd'hui** : le compte du jour (de minuit à minuit, temps universel).
- **Bilan** : un verdict et ses contrôles, sur 24 heures, 7 jours, 30 jours ou
  tout ; puis les redémarrages, les défauts, les alertes et le détail jour par
  jour.
- **Fil** : les événements à mesure qu'ils arrivent (journal du socle,
  alertes, commandes, liaison), chacun dépliable en JSON.
- **Tout récupérer en JSON** : l'export de la période, voir plus bas.

## 4. Le bilan

Chaque contrôle donne une valeur mesurée, un seuil et un verdict. Le verdict
d'ensemble est **bon** si aucun n'est hors seuil, **à revoir** sinon,
**incomplet** tant qu'un contrôle manque de données (la tendance de la mémoire
demande trois jours).

| Contrôle | Seuil | Ce qu'il dit |
|---|---|---|
| Jours couverts par des données | tous | un jour sans rien : socle débranché, ou serveur muet |
| Temps en ligne | ≥ 99 % | la liaison Wi-Fi et broker, vue du serveur |
| Redémarrages anormaux | 0 | chien de garde, panique, chute d'alimentation, cause inconnue ; une mise sous tension ou une mise à jour n'en sont pas |
| Plantages relevés | 0 | un coredump signalé par la santé |
| Défauts de zone | 0 | sonde, surchauffe, sonde figée, chauffe sans effet |
| Temps à ±0,5 °C de la consigne, par zone | ≥ 95 % | la tenue, hors transitions (exigence du banc de précision ; ±1 °C en détail) |
| Plus grand dépassement, par zone | ≤ 1 °C | au-dessus de la consigne après avoir chauffé |
| Montées non abouties en 90 min, par zone | 0 | le tapis n'atteint pas la consigne du jour |
| Temps en dérive, par zone | ≤ 1 % | signalé par le socle |
| Au-dessus de la consigne sans chauffer | information | pièce chaude, soleil, lampe : hors de portée d'un tapis |
| Sous la consigne, tapis à fond, par zone | ≤ 1 % | à fond depuis cinq minutes sans tenir : pièce froide ou bac trop grand pour le tapis ; hors de la tenue |
| Mémoire libre minimale | ≥ 30 000 octets | |
| Mémoire : tendance par jour | ≥ −500 octets/jour | une fuite se voit à la moyenne qui descend |
| Signal Wi-Fi moyen | ≥ −75 dBm | |
| Reconnexions par jour (Wi-Fi et MQTT) | ≤ 5 | |
| Lectures de sonde invalides par jour | ≤ 10 | câblage du bus 1-Wire |
| Plus long tour de boucle | ≤ 2 000 ms | une boucle retenue retarde la régulation |
| Écart d'heure avec le serveur | ≤ 5 s | |
| Lignes du journal perdues | 0 | |
| Mises à jour en échec | 0 | |
| Entrées non gardées | 0 | plafond du jour ou disque plein |

Comment la tenue se mesure : le temps entre deux mesures est porté au compte de
la première. Ne comptent pas comme écarts : la mise en route, le temps que met
la zone à rejoindre une consigne qui vient de bouger (rampe du matin, descente
du soir — un tapis ne refroidit pas, il attend), le retour après une absence ou
un défaut, et le temps passé au-dessus de la consigne sans que le tapis ait
chauffé depuis un quart d'heure. Un trou de plus de trois minutes entre deux
mesures n'est porté au compte de rien : c'est la liaison qui le dira.

Les seuils sont ceux du tableau ; ils sont rendus avec le bilan (`seuils`) et
se changent dans `serveur/lib/suivi.js`.

## 5. L'export JSON

Console, rubrique *Suivi*, « Télécharger » ; ou par l'API, avec le jeton
d'administration ou la session d'un compte de l'équipe :

```sh
curl -H "Authorization: Bearer $ADMIN_JETON" --compressed \
  "https://<serveur>/api/admin/suivi/terraA1B2C3/export?de=-30j" -o suivi.json
```

```json
{
  "format": "terrarium-suivi/1",
  "socle": "terraA1B2C3",
  "de": "2026-12-01T10:00:00.000Z", "a": "2026-12-31T10:00:00.000Z",
  "genere": "2026-12-31T10:00:02.118Z",
  "suivi": { "depuis": "2026-12-01T09:58:41.203Z", "source": "socle", "par": null, "note": "" },
  "entrees": [
    { "t": 1796119200512, "type": "socle", "sujet": "suivi", "v": { "t": 1796119200, "up": 86412, "tapis": 0, "zones": [ … ], "rssi": -61, "heap": 171204 } },
    { "t": 1796119201033, "type": "socle", "sujet": "journal", "v": { "n": 42, "m": "2026-12-01 11:00:01 | Zone 1 : passage au jour" } },
    { "t": 1796119260120, "type": "commande", "de": "lucas@exemple.fr", "signee": true, "v": { "req": "k3", "action": "zone", "ts": 1796119260, "z": 0, "jour": 32 } }
  ],
  "nombre": 541203,
  "jours": [ { "jour": "2026-12-01", "zones": [ … ], "enLigneMs": 50400000, … } ],
  "bilan": { "verdict": "bon", "controles": [ … ], "zones": [ … ], "systeme": { … } }
}
```

| Route (`/api/admin/suivi…`) | |
|---|---|
| `GET /` | les socles suivis, et ceux dont le suivi est arrêté mais dont les données restent |
| `POST /<id>` `{"note":"…"}` · `DELETE /<id>` | lancer, arrêter (les données restent) |
| `DELETE /<id>?donnees=1` | effacer ce qui a été gardé (administrateurs) |
| `GET /<id>` | les valeurs du moment et le compte du jour |
| `GET /<id>/entrees?de=&a=&sujet=&type=&sauf=&limite=` | les dernières entrées de la période |
| `GET /<id>/serie?de=&a=&pas=` | la série des courbes (colonnes dans la réponse) |
| `GET /<id>/jours?de=&a=` | les statistiques par jour |
| `GET /<id>/bilan?de=&a=` | le bilan de la période |
| `GET /<id>/export?de=&a=&format=ndjson&sauf=suivi` | tout, en un document JSON ou une entrée par ligne ; `sauf=suivi` laisse les relevés rapprochés (le gros du volume) |
| `GET /<id>/flux` | le direct (`text/event-stream`) : l'état, puis chaque entrée |

`de` et `a` s'écrivent en millisecondes ou secondes Unix, en date ISO, ou en
relatif (`-30m`, `-24h`, `-7j`). Chaque lancement, arrêt, export et effacement
entre au journal d'audit.

## 6. Données personnelles

Le suivi rapproché n'est pas un mode de la flotte : rien ne l'active sans le
code d'appairage du propriétaire, qui le coupe quand il veut, et il s'éteint
seul. Ce qui est gardé décrit un appareil chez quelqu'un (ses températures,
ses horaires de réglage, les moments où son réseau tombe) : seuls les comptes
de l'équipe (administrateurs, support) le lisent, chaque export est noté au
journal d'audit, et l'effacement du compte du propriétaire efface le suivi du
socle avec son historique. À dire au testeur avant de l'activer — la page de
confidentialité de l'application le dit aussi.

## 7. Au bout du mois

1. Console, *Suivi*, le socle, **Bilan** sur 30 jours : le verdict et les
   contrôles hors seuil.
2. Pour chaque contrôle hors seuil, la liste sous le tableau (redémarrages,
   défauts, alertes) donne l'heure ; le **Fil** et la courbe de ce jour-là
   disent ce qui s'est passé autour.
3. « Télécharger » : l'export complet, à garder avec le dossier du prototype.
4. « Arrêter le suivi », et sur le socle `suivi off` s'il n'est pas arrivé à
   échéance.

Ce que le suivi ne voit pas, et qu'il reste à regarder sur place : la
température de la plaque et du boîtier (à la main, au thermomètre), l'état des
câbles et des borniers, le bruit, l'écran, et ce que l'animal en fait.
