# API du serveur Terrariums : lecture seule

Pour un tableau de bord (Grafana), une domotique (Home Assistant) ou un script :
l'état de la flotte, les mesures à la minute et ce que chaque socle a vécu, avec
un **jeton d'API en lecture seule**. Il ne voit aucune donnée personnelle (ni
adresse de propriétaire, ni message au support, ni geste d'un client) ni aucun
secret, et il ne peut rien changer. Les autres adresses de l'API (application,
console, atelier) sont décrites dans `serveur/README.md`.

## Le jeton

- **Créer** : console d'administration, onglet « Comptes d'appareil », section
  « Jetons d'API, en lecture seule », « Créer un jeton ». Un nom (à quoi il sert)
  et, si l'on veut, une durée en jours (de 1 à 3650 ; vide : sans fin). Réservé
  aux administrateurs.
- Le jeton (`trl_` suivi de 48 caractères hexadécimaux) n'est **montré qu'une
  fois**. Le serveur n'en garde que l'empreinte (SHA-256) : perdu, il se retire
  et se recrée.
- **Retirer** : même endroit, « Retirer ». Il est refusé aussitôt.
- La console montre le dernier usage et le nombre d'appels de chaque jeton ; la
  création et le retrait entrent au journal d'audit.
- Un jeton inconnu ou retiré compte comme un essai raté : vingt par quart d'heure
  et par adresse IP, puis `429`.

Chaque appel porte l'en-tête :

```
Authorization: Bearer trl_…
```

## Ce qu'il lit

Toutes les adresses sont en `GET`, et rendent du JSON (sauf les exports).

| Adresse | Ce qu'elle rend |
|---|---|
| `/api/admin/moi` | `{ qui, role: "lecture", version }` : pour vérifier le jeton |
| `/api/admin/tableau` | La vue d'ensemble : socles (en ligne, hors ligne, en défaut, versions), alertes « À regarder », disque et sauvegarde du serveur |
| `/api/admin/socles` | Chaque socle : `id`, `statut`, `enLigne`, `vu`, `zones` (température, consigne, défaut), version, et `proprietaires` : leur **nombre** |
| `/api/admin/socles/<id>/historique` | Les points à la minute (voir plus bas) |
| `/api/admin/socles/<id>/chronologie` | Ce que le socle a vécu et ce qu'en a vu le serveur (voir plus bas) |
| `/api/admin/mises-a-jour` | Chaque version du firmware : qui l'a, l'a validée, a échoué ou est revenu en arrière |
| `/api/admin/flotte/historique?depuis=<instant>` | Une photo de la flotte par heure (30 jours par défaut) |
| `/api/admin/suivi/<id>/serie`, `…/jours`, `…/bilan` | Pour un socle en suivi complet : courbes, statistiques par jour, bilan (`de`, `a` : instants ; `pas` en secondes pour la série) |

Toute autre adresse répond `403` avec `{ "droits": "lecture" }`.

### Historique d'un socle

`/api/admin/socles/<id>/historique?depuis=<s>&jusqua=<s>&pas=<s>&format=json|csv|ndjson`

- `depuis`, `jusqua` : secondes depuis 1970 (UTC). Par défaut, les dernières 24 h.
- `pas` : 60 secondes au moins (un point par minute) ; au-delà, un point par
  tranche, moyennes et l'alerte la plus grave.
- `format=json` (par défaut) : au plus 5 000 points, `tronque: true` s'il y en
  avait plus ; `csv` (tableur français) et `ndjson` : toute la période, sans plafond.
- Chaque point est un tableau dont `format` donne les colonnes, et `colonnes`
  leur sens : instant, température et consigne de chaque zone (en centièmes de
  degré), demande du régulateur, part de la minute où chaque tapis était
  alimenté, alertes, signal Wi-Fi, mémoire libre, durée de marche.

### Chronologie d'un socle

`/api/admin/socles/<id>/chronologie?depuis=<ISO>&jusqua=<ISO>&q=<mots>&limite=<n>&avant=<curseur>&format=ndjson`

- Du plus récent au plus ancien, 200 éléments par défaut (2 000 au plus) ;
  `suite` donne le curseur à passer en `avant` pour la page suivante.
- Avec un jeton d'API, seulement les sources `socle` (en ligne, hors ligne,
  redémarrages et leur cause, coupures datées, plantages, défauts, mises à jour)
  et `serveur` (ce que le serveur en a conclu) ; `sources=socle` pour l'une des deux.
- `q` : des mots cherchés partout, sans accents ni casse.
- `format=ndjson` : toute la chronologie (filtres compris), du plus ancien au plus récent.

## Exemples

```sh
J=trl_…   # le jeton, gardé hors de l'historique du shell
curl -fsS -H "Authorization: Bearer $J" https://exotic-world.duckdns.org/api/admin/socles
curl -fsS -H "Authorization: Bearer $J" \
  "https://exotic-world.duckdns.org/api/admin/socles/terraA1B2C3/historique?depuis=$(date -d '-7 days' +%s)&pas=300&format=csv" -o semaine.csv
```

Home Assistant (capteur REST, `configuration.yaml`) : la température de la zone 1
d'un socle, toutes les cinq minutes.

```yaml
rest:
  - resource: https://exotic-world.duckdns.org/api/admin/socles
    headers:
      Authorization: !secret terrariums_jeton   # « Bearer trl_… » dans secrets.yaml
    scan_interval: 300
    sensor:
      - name: Terrarium pythons, zone 1
        unit_of_measurement: "°C"
        value_template: >
          {{ (value_json.socles | selectattr('id', 'eq', 'terraA1B2C3') | first).zones[0].temp }}
```

## Ce qui n'est pas ouvert

Les comptes et leurs adresses, la fiche complète d'un socle (elle nomme ses
propriétaires), le coffre des secrets, le journal d'audit, les demandes au
support, l'atelier, les exports complets et toute écriture. Pour ces usages, un
compte de l'équipe se connecte à la console.
