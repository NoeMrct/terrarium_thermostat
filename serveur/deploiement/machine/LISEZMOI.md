# Déploiement sur une machine Linux (Google Cloud, offre gratuite)

Le serveur Terrariums tourne dans Docker, derrière Traefik, sur une machine
Ubuntu 24.04. La machine `e2-micro` de l'offre gratuite de Google Cloud suffit
(1 Go de mémoire), mais tout Linux avec Docker convient.

| Adresse | Sert à |
|---|---|
| `https://<domaine>` | API, console (`/console/`), MQTT sur WebSocket de l'application (`/mqtt`) |
| `<domaine>:8883` | MQTT chiffré des socles : `mqtt <domaine> 8883 <compte> <mot de passe>`, puis `mqtt tls on` |

Traefik obtient et renouvelle seul le certificat Let's Encrypt (défi HTTP sur
le port 80, qui redirige aussi vers https). Les ports 8080 et 1883 du serveur
ne sortent pas de la machine.

## La machine chez Google Cloud, à 0 €

L'offre gratuite de Google Cloud n'a pas de date de fin, et Google annonce ses
changements 30 jours à l'avance. Elle demande un compte de facturation
« complet », avec une carte, mais ne coûte rien tant qu'on reste dans ses
limites. Une alerte de budget à 1 € prévient par e-mail au moindre écart.

| Réglage | Gratuit | Facturé |
|---|---|---|
| Région | `us-east1`, `us-central1` ou `us-west1` | toute autre région |
| Gabarit | `e2-micro`, une seule machine à la fois | tout autre gabarit |
| Disque | **standard** (`pd-standard`), 30 Go au plus | « équilibré », proposé par défaut |
| IP externe | **éphémère** | IP réservée |
| Niveau réseau | **Standard** : 200 Go sortants par mois | Premium : 1 Go seulement |
| Sauvegardes | Cloud Storage, 5 Go dans les mêmes régions | au-delà |

Création, dans Cloud Shell, projet `<projet>` (la console fait la même chose) :

```sh
gcloud services enable compute.googleapis.com
gcloud compute firewall-rules create terrarium-entrees \
  --allow tcp:80,tcp:443,tcp:8883 --target-tags terrarium
gcloud iam service-accounts create terrarium-machine --display-name "Machine Terrariums"
gcloud compute instances create terrarium --zone us-east1-b --machine-type e2-micro \
  --image-family ubuntu-2404-lts-amd64 --image-project ubuntu-os-cloud \
  --boot-disk-type pd-standard --boot-disk-size 30GB --network-tier STANDARD \
  --tags terrarium --deletion-protection \
  --service-account terrarium-machine@<projet>.iam.gserviceaccount.com --scopes cloud-platform \
  --metadata ssh-keys="ubuntu:$(cat <clé publique>)"
```

Le compte de service de la machine n'a aucun rôle, sauf celui d'écrire dans
le bucket des sauvegardes (plus bas). Si la machine était compromise, elle ne
donnerait accès à rien d'autre dans le projet.

L'IP externe s'inscrit sur [duckdns.org](https://www.duckdns.org), au nom
choisi (par exemple `exotic-world.duckdns.org`). Elle ne change que si la
machine est arrêtée puis relancée, pas à un simple redémarrage.
`regler-duckdns.sh` la tient à jour tout seul (voir plus bas).

## Avant de commencer

- Une machine Ubuntu 24.04 joignable sur les ports 80, 443 et 8883 (chez
  Google Cloud : la règle de pare-feu `terrarium-entrees` et le tag
  `terrarium`).
- Un nom qui pointe sur son IP publique : chez Exotic World, `api.exotic-world.fr`,
  un CNAME vers le sous-domaine DuckDNS gratuit `exotic-world.duckdns.org`, que
  la machine tient à jour (l'IP change si elle est arrêtée puis relancée).
- L'adresse de l'application (`https://app.exotic-world.fr`) : origine autorisée
  de l'API, et domaine des clés d'accès (`RP_ID`) si `--rp-id` ne dit pas autre
  chose.

## Installer

```sh
sudo git clone https://github.com/NoeMrct/terrarium_thermostat /opt/terrarium/depot
sudo bash /opt/terrarium/depot/serveur/deploiement/machine/installer.sh \
  --domaine api.exotic-world.fr --alias exotic-world.duckdns.org \
  --site https://app.exotic-world.fr \
  --origines https://api.exotic-world.fr,https://soclechauffant.netlify.app \
  --rp-id exotic-world.fr --email vous@exemple.fr \
  --nom "Exotic World" --expediteur support@exotic-world.fr  # expéditeur des e-mails
sudo bash /opt/terrarium/regler-smtp.sh <identifiant SMTP>    # la clé est demandée sans écho
sudo bash /opt/terrarium/regler-duckdns.sh exotic-world        # facultatif, le jeton est demandé sans écho
sudo bash /opt/terrarium/essai-bout-en-bout.sh
```

Depuis Windows, quand la console ne colle pas dans la session SSH (Ctrl+V
envoie alors un caractère de contrôle), la clé peut venir du presse-papiers :

```powershell
Read-Host "Copie la clé, puis Entrée" | Out-Null
(Get-Clipboard).Trim() | ssh <machine> "sudo bash /opt/terrarium/regler-smtp.sh <identifiant SMTP>"
```

- `--alias` : autres noms servis comme `--domaine` (HTTPS et MQTT 8883, un seul
  certificat pour tous). On y garde l'ancien nom tant que des socles y sont
  réglés : le firmware ne sait pas encore changer de serveur à distance.
- `--origines` : origines autorisées en plus de `--site`. La console servie sur
  `--domaine` doit y être pour y créer des clés d'accès.
- `--rp-id` : domaine des clés d'accès, `--site` ou un domaine parent.
  `exotic-world.fr` vaut pour l'application et la console. Le changer rend
  inutilisables les clés déjà créées (on se reconnecte par code, puis on en
  crée une nouvelle).
- `--expediteur` : adresse d'expédition des e-mails, à la place de `--email`.
  Son domaine doit être authentifié chez le fournisseur SMTP (Brevo : Senders,
  Domains), sinon les codes de connexion ne partent plus.

Ces réglages sont gardés dans `/opt/terrarium/parametres` : `mettre-a-jour.sh`
les reprend. Pour en changer un seul, relancer `installer.sh` avec ce seul
paramètre.

`installer.sh` installe Docker, écrit `/opt/terrarium` (fichiers ci-dessous),
engendre le jeton d'administration, construit l'image, démarre le serveur et
Traefik, puis programme la sauvegarde nocturne. Relancé, il met tout à jour
sans toucher aux données ni aux secrets. Sur une `e2-micro`, la première
construction de l'image prend plusieurs minutes : le processeur n'est garanti
qu'au quart d'un cœur.

Enfin, dans Netlify : variable d'environnement `TERRARIUM_SERVEUR` =
`https://<domaine>`, puis un nouveau déploiement. `outils/preparer-publication.js`
écrit alors l'adresse dans la balise `<meta name="terrarium-serveur">` de
l'application publiée : « Se connecter » mène droit au compte.

## Sur la machine

| Chemin | Contenu |
|---|---|
| `/opt/terrarium/depot` | clone du dépôt |
| `/opt/terrarium/compose.yml`, `traefik/` | services et routes |
| `/opt/terrarium/.env` (root, 600) | variables du serveur, dont les secrets `ADMIN_JETON` et `SMTP_URL` |
| `/opt/terrarium/duckdns` (root, 600) | sous-domaine et jeton DuckDNS, si `regler-duckdns.sh` a servi |
| `/opt/terrarium/acme/acme.json` | certificats |
| volume Docker `terrarium_donnees` | données du serveur : comptes, historique, journal d'audit, support |
| `/opt/terrarium/sauvegardes` | archives `etat-…` de chaque nuit (14 jours) et `jours-…` (chaque jour passé de l'historique et du suivi, une fois, 400 jours), manifeste des jours archivés |
| `/opt/terrarium/parametres` | domaine et alias, application et autres origines, domaine des clés, e-mail, expéditeur |

## Au quotidien

- Journaux : `cd /opt/terrarium && sudo docker compose logs -f --tail 100`
- Redémarrer : `cd /opt/terrarium && sudo docker compose restart`
- Mettre à jour depuis `main` : `sudo bash /opt/terrarium/mettre-a-jour.sh`
- Jeton d'administration : `sudo grep '^ADMIN_JETON=' /opt/terrarium/.env`, à ranger dans
  un gestionnaire de mots de passe. La page Atelier n'en a plus besoin : elle se connecte
  avec un compte de l'équipe (code reçu par e-mail). Il chiffre aussi le Wi-Fi du banc de
  l'atelier gardé par le serveur : le changer oblige à ressaisir ce Wi-Fi une fois.
- Un membre de l'atelier : il crée son compte dans l'application, puis la console (Comptes →
  sa fiche → « Donner le rôle atelier »). Pas besoin d'arrêter le serveur pour cela.
- Nommer un administrateur. La ligne de commande écrit le fichier des comptes,
  qu'un serveur en marche réécrirait : on l'arrête le temps de la commande.

  ```sh
  cd /opt/terrarium && sudo docker compose stop terrarium
  sudo docker compose run --rm terrarium node serveur/serveur.js utilisateur admin <e-mail> oui
  sudo docker compose start terrarium
  ```
- Sauvegarder à la main : `sudo bash /opt/terrarium/sauvegarder.sh` (`ESSAI=1` pour
  essayer aussi la restauration, ce qui se fait seul chaque dimanche). Restaurer : voir
  l'en-tête de `restaurer.sh`. La console montre au tableau la sauvegarde de la nuit et le
  dernier essai de restauration ; « À regarder » dit une nuit manquée, une copie ratée ou un
  essai en échec.

## Copie des sauvegardes hors de la machine

Un bucket Cloud Storage privé, dans la région de la machine. La machine
l'écrit avec son compte de service, grâce au jeton que lui donne le serveur de
métadonnées de Google Cloud : aucun identifiant n'est stocké sur la machine.

1. Un bucket `<projet>-sauvegardes` : région `us-east1`, classe Standard,
   accès uniforme, accès public empêché. Deux règles de cycle de vie :
   supprimer les objets dont le nom commence par `etat-` (et `donnees-`, les
   archives complètes d'avant) au bout de 30 jours, et ceux qui commencent par
   `jours-` au bout de 400 jours (chaque jour passé n'y est copié qu'une fois :
   une restauration a besoin de toutes ces archives).
2. Sur ce bucket seulement, le rôle « Créateur des objets Storage »
   (`roles/storage.objectCreator`) pour `terrarium-machine@<projet>.iam.gserviceaccount.com`.
   Ce rôle permet d'ajouter une archive, mais pas d'en lire, d'en remplacer ni
   d'en effacer.
3. Sur la machine :

   ```sh
   echo BUCKET=<projet>-sauvegardes | sudo tee /opt/terrarium/sauvegarde-distante
   sudo bash /opt/terrarium/sauvegarder.sh
   ```

## Surveillance

`.github/workflows/surveillance.yml` vérifie le serveur toutes les 30 minutes
depuis GitHub, sans compte ni coût : l'API répond en HTTPS, le serveur se dit
en bonne santé (`/api/sante` : ni disque presque plein, ni sauvegarde en échec
ou manquée), le MQTT chiffré des socles accepte une connexion TLS vérifiée sur
8883, et le certificat vaut encore 10 jours au moins. Un échec rend le workflow rouge, et GitHub prévient
par e-mail. Le nom du serveur est dans le fichier (`SERVEUR`). GitHub suspend
les plannings d'un dépôt public resté 60 jours sans commit : il suffit alors de
réactiver le workflow dans l'onglet Actions.

## Offre gratuite de Google Cloud : à savoir

- Ne changer ni la région, ni le gabarit, ni le type de disque. Ne pas réserver
  l'IP, et ne pas passer le réseau en Premium : chacun de ces choix est facturé.
- L'`e2-micro` n'a qu'1 Go de mémoire. `installer.sh` ajoute 2 Go d'échange,
  et le serveur, Traefik et Docker tiennent dans cette mémoire.
- Le port 25 sortant est bloqué : les e-mails partent par Brevo, sur le
  port 587 (`regler-smtp.sh`).
- Arrêter la machine change son IP. Il faut alors corriger DuckDNS, sauf si
  `regler-duckdns.sh` a servi.
