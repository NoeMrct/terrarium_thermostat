# Protocole de pilotage à distance

Ce document décrit comment une application web ou mobile parle au socle
chauffant à travers un broker MQTT, depuis n'importe où.

---

## 1. Le principe

Le socle n'est pas joignable depuis Internet : il est derrière une box, sans
adresse publique. Il ne reçoit donc pas de connexions — **c'est lui qui se
connecte** à un broker MQTT, et il y reste attaché en permanence.

L'application fait de même. Le broker sert de point de rendez-vous entre les
deux, et personne n'a besoin d'ouvrir de port.

```
   socle ───┐                        ┌─── application web
            ├──►  broker MQTT  ◄─────┤
   socle ───┘   (rendez-vous)        └─── application mobile
```

**L'historique reste sur le socle.** Le broker ne transporte que l'état courant,
les événements et les commandes. C'est ce choix qui rend l'ensemble tenable sur
un hébergement gratuit : quelques kilo-octets par appareil et par jour, au lieu
de plusieurs méga-octets si l'on remontait chaque point de mesure.

---

## 2. Le code d'appairage

À son tout premier démarrage, le socle tire au sort un code de 24 caractères
avec le générateur aléatoire matériel de l'ESP32, l'enregistre, et **l'affiche
en grand à l'écran pendant vingt secondes**. Il est aussi écrit sur le port
série.

```
Code d'appairage : K7M2QX-4TBW9H-RPFZ3N-XCVJ8D
```

Ce code est retrouvable à tout moment :

- commande série `jeton` (il se réaffiche aussi à l'écran) ;
- onglet Réseau de l'interface web locale ;
- `jeton nouveau` en génère un autre — les applications déjà appairées devront
  alors être réappairées.

Il vaut **preuve de propriété** : quiconque le possède peut piloter le socle. Il
n'est jamais transmis en clair sur le réseau tant que MQTT est chiffré.

Pour un produit, l'imprimer sous forme de QR code collé sous l'appareil évite à
l'acheteur d'avoir à le recopier.

---

## 3. Configuration du socle

```
mqtt broker.exemple.fr 8883 utilisateur motdepasse
mqtt tls on
redemarrer
```

Vérifier ensuite avec `reseau`. Le socle publie son état dès qu'il change (au
plus toutes les 2 s, au moins toutes les 60 s) et se reconnecte tout seul. Avec
le serveur Terrariums (`serveur/`), `outils/provisionner.js` crée le compte du
socle et passe cette commande à sa place.

Tout cela se règle aussi depuis l'onglet Réseau de l'interface web.

---

## 4. Les sujets MQTT

Avec un préfixe `terrarium` et un identifiant d'appareil `terraA1B2C3` :

| Sujet | Sens | Contenu |
|---|---|---|
| `terrarium/terraA1B2C3/statut` | socle → app | `en ligne` / `hors ligne` (persistant) |
| `terrarium/terraA1B2C3/zone1/etat` | socle → app | JSON d'état (persistant), **dès que quelque chose change** — au plus toutes les 2 s — et de toute façon toutes les 60 s ; depuis la 3.5, avec `autotune` (apprentissage de la plaque en cours), `derive` et `trop_chaud` (`"0"`/`"1"`) ; depuis la 3.6, `plaque` (`"1"` : plaque apprise ; `"0"` : elle s'apprendra à la prochaine montée en température), `plaque_gain` et `plaque_retard` (le modèle de la plaque, appris ou du prototype : °C par minute gagnés à pleine puissance, secondes de retard entre la chauffe et la sonde ; le rapport de rodage de l'atelier les compare au reste du lot), et, l'heure connue, `suivante` (consigne de la période suivante, saison et vacances comprises), `suivanteA` (son heure, en minutes depuis minuit), `periode` (`jour` ou `nuit`), `plage` (nom de la plage en cours, plages actives) ; `vacances` (`"1"`) pendant les vacances |
| `terrarium/terraA1B2C3/zone2/etat` | socle → app | idem |
| `terrarium/terraA1B2C3/sante` | socle → app | JSON de santé (persistant), toutes les 60 s : `proto`, `version`, `uptime`, `rssi`, `heap`, `heapMin`, `blocMax`, `reset`, `otaEnAttente`, `signatureOta`, `hote` (`terraA1B2C3.local`), `ip`, `maj` (dernière mise à jour tirée : `etape`, `version`, `detail` — absent si aucune), `plantage` (si un coredump existe), `courantA`/`energieWh` (avec INA219), `mqtt` (état de la connexion au broker, en clair) et `webProtege` (l'interface locale demande un mot de passe), depuis la 3.5, `service` pendant un accès support et `majAuto` (mises à jour automatiques : `actif`, `attente`, `disponible`, `securite` — voir « Mises à jour automatiques ») ; depuis la 3.5.1, `ecran` (un écran est branché) et `expedition` (prêt à expédier, après l'action `expedier`, jusqu'au débranchement) ; depuis la 3.6, `cpt` (compteurs depuis le démarrage : reconnexions et secondes sans Wi-Fi ni broker, lectures de sonde invalides, plus long tour de boucle), `epoch` (heure du socle, avec `heureApprox` tant qu'elle ne vient pas du réseau) et `suivi` pendant un suivi rapproché — voir « Suivi rapproché » ; toujours depuis la 3.6, après un redémarrage anormal, `avantRedemarrage` (ce que faisait le socle juste avant, tenu par un mouchard en mémoire RTC : `etape` lisible, `code`, `marche` en secondes, `t` dernier signe de vie, `tasMin`), `plantages` (nombre de plantages gardés, cinq au plus, à lire par l'action `plantages`) et, pendant les 24 h qui suivent une coupure de courant, `coupure` (`de` : dernier point d'historique avant la coupure, `a` : démarrage, `dureeS`, `cause` : `alimentation` ou `chute de tension`) |
| `terrarium/terraA1B2C3/rapport` | socle → app | rapport quotidien en texte (persistant), à l'heure choisie, si le rapport est activé — depuis la 3.5 |
| `terrarium/terraA1B2C3/maj` | socle → app | progression d'une mise à jour tirée (non persistant) : `etat` (`telechargement`, `redemarrage`, `erreur`), `pct`, `detail`, `version` |
| `terrarium/terraA1B2C3/suivi` | socle → serveur | **suivi rapproché seulement** (3.6) : relevé complet à la cadence choisie, non persistant — voir « Suivi rapproché » |
| `terrarium/terraA1B2C3/journal` | socle → serveur | **suivi rapproché seulement** (3.6) : chaque ligne du journal dès qu'elle est écrite, `{"n":12,"m":"…"}` (non persistant) |
| `terrarium/terraA1B2C3/alerte` | socle → serveur | **suivi rapproché seulement** (3.6) : l'alerte telle qu'elle part vers l'adresse d'alerte (`type`, `zone`, `texte`…), non persistant |
| `terrarium/terraA1B2C3/cmd` | app → socle | requête JSON (l'application l'envoie en QoS 1) |
| `terrarium/terraA1B2C3/reponse` | socle → app | réponse JSON |
| `terrarium/serveur` | serveur → app | **serveur Terrariums seulement** : annonce retenue `{"serveur":"terrariums","version":…,"push":…}`, lisible par tout compte, que lui seul écrit. Un socle n'y touche jamais ; un broker nu n'a pas ce sujet, et l'application n'y attend rien |

Le sujet `statut` utilise le **testament** MQTT : si le socle disparaît
brutalement (coupure de courant, WiFi perdu), le broker publie lui-même
`hors ligne`. L'application le sait en quelques secondes, sans rien interroger.
Un socle `en ligne` qui n'a rien publié depuis plus de deux minutes est montré
**silencieux** par l'application : le testament ne distingue pas un socle vivant
d'un socle coincé.

### Version du protocole

Le socle annonce `proto` (dans `sante`, dans la réponse `etat` et `version`).
Cette page décrit la **version 4** (firmware 3.5 ; le firmware 3.6 y ajoute
le suivi rapproché, sans changer de version : une application qui l'ignore n'y
perd rien) : les commandes modifiantes
voyagent signées, sans le code d'appairage en clair (voir « Commandes
signées » ci-dessous), et l'application fait à distance ce que seule la page
locale savait faire (sondes, essai, calibration, rapport, journal, résumés
journaliers, sauvegarde, surveillance — dernières lignes du tableau des
actions). La version 3 (3.4) a ajouté l'action `maj`, le sujet
`maj` et les champs `hote`, `ip`, `maj` de la santé. La version 2
(3.3) n'avait pas de mise à jour tirée ; la version 1 (3.0 à 3.2) n'avait ni
`sante`, ni `proto`, ni le rejeu des commandes. Un changement que
l'application ne saurait pas interpréter incrémente ce numéro ; l'application
affiche « mets à jour l'application » ou « firmware à mettre à jour » selon le
cas. `protocole.schema.json` (JSON Schema) décrit formellement chaque message,
et `outils/test-protocole.js` vérifie que tout ce que le socle émet s'y conforme.

---

## 5. Le canal de commande

Une seule paire de sujets transporte tout, en JSON. La surface exposée est celle
de l'interface web locale.

### Requête

```json
{ "req": "42", "action": "zone", "jeton": "K7M2QX...", "z": 0, "jour": 32.5 }
```

- `req` : identifiant libre (23 caractères au plus), recopié dans la réponse pour
  l'apparier. **Une requête déjà traitée reçoit à nouveau sa réponse sans être
  rejouée** : le socle garde ses huit dernières réponses courtes. C'est ce qui
  permet d'envoyer les commandes en QoS 1 (livraison garantie, doublons
  possibles) sans qu'un `redemarrer` redémarre deux fois.
- `action` : voir le tableau ci-dessous.
- `jeton` : exigé pour toute action modifiante d'un socle d'avant le protocole
  4. Les actions de lecture s'en passent. Un socle au protocole 4 l'accepte
  encore, mais l'application ne l'envoie plus : elle signe.

### Commandes signées (protocole 4)

Le code d'appairage ne circule plus sur le broker. La commande est sérialisée
telle quelle, horodatée, puis mise dans une enveloppe avec sa signature :

```json
{ "c": "{\"req\":\"42\",\"action\":\"zone\",\"z\":0,\"jour\":32.5,\"ts\":1794600000}",
  "sig": "<HMAC-SHA256 de c, clé = code d'appairage, 64 chiffres hexadécimaux minuscules>" }
```

- La signature porte sur les octets UTF-8 exacts de `c` : rien à
  canonicaliser, le socle vérifie puis relit `c` comme une requête ordinaire.
- `ts` (secondes Unix) : un socle à l'heure refuse une commande signée qui
  s'en écarte de plus de 5 minutes (`commande perimee`) ; c'est ce qui borne le
  rejeu d'une commande captée, avec la mémoire des huit dernières requêtes.
- Signature fausse : `{"ok":false,"erreur":"signature invalide"}` (avec le
  `req` de la commande), journalisé comme un code refusé.
- En JavaScript : `crypto.subtle.importKey('raw', code, {name: 'HMAC', hash:
  'SHA-256'}, …)` puis `sign('HMAC', clé, c)` ; en Node : `crypto.createHmac`.

### Accès support (firmware 3.5)

Le propriétaire peut ouvrir au support un accès limité dans le temps, sans
jamais lui donner son code d'appairage :

1. l'application tire une **clé de session** (32 octets aléatoires, 64
   chiffres hexadécimaux minuscules) et l'envoie au socle dans
   `{"action":"service","op":"ouvrir","cle":"…","heures":24}`, signée avec le
   code ;
2. elle remet cette clé au serveur Terrariums, qui la garde le temps de l'accès ;
3. tant que l'accès vaut, une commande **signée avec la clé de session** est
   acceptée comme celle du propriétaire. Le socle note chaque action du support
   au journal (`Support : <action>`, les lectures exceptées) et affiche
   « Support connecté » sur son écran ; `sante` porte
   `"service":{"actif":true,"jusqua":<epoch>}`.

| `op` | Signé par | Effet |
|---|---|---|
| `ouvrir` | le code seulement | Nouvelle session : `cle`, `heures` (1-168, défaut 24). Refusé sans heure fiable |
| `prolonger` | le code ou la clé | Repousse la fin à `heures` d'ici, **jamais plus de 7 jours après l'ouverture** |
| `fermer` | le code ou la clé | La session disparaît ; la clé ne signe plus rien |
| `etat` (défaut) | le code ou la clé | Lecture |

Réponse : `"service":{"actif","ouvert","jusqua","par"}` (`par` :
`proprietaire` ou `support`). Sans heure fiable (NTP), aucune commande du
support n'est acceptée. La session survit à un redémarrage (NVS) ; échue, elle
est retirée d'elle-même. Le propriétaire la ferme aussi depuis la page locale
(`DELETE /api/service`, protégé par son mot de passe).

La clé de session part en clair dans une commande signée (signée n'est pas
chiffrée) : le serveur Terrariums ne relaie donc jamais le sujet `cmd` aux
comptes utilisateurs, même abonnés à `#` (voir « Sécurité »).

### Mot de passe de la page locale (firmware 3.6)

`{"action":"motdepasse-local"}`, **signée** : le socle tire un nouveau mot de
passe pour sa page locale (10 caractères, sans caractères ambigus), n'en garde
que l'empreinte, ferme les sessions ouvertes sur la page et note au journal qui
l'a changé (`… renouvele a distance` ou `… renouvele par le support`). L'ancien
ne vaut plus.

La réponse passe par `reponse`, que lisent aussi les invités en lecture seule :
le mot de passe n'y circule que **masqué** pour la clé qui a signé la commande
(le code d'appairage, ou la clé de session du support) :

```
sel     = 8 octets tirés par le socle, en 16 chiffres hexadécimaux minuscules
masque  = HMAC-SHA256(clé, "motdepasse-local|" + sel)          (32 octets)
chiffre = octet i du mot de passe XOR octet i du masque, en hexadécimal
```

`{"req":"…","ok":true,"motDePasseChiffre":"<2 à 64 chiffres>","sel":"<16>","utilisateur":"admin"}`
(`utilisateur` : celui de la page, `admin` s'il n'y en avait pas). Qui détient
la clé refait le masque et retrouve le mot de passe ; les autres ne voient que du
bruit. Une commande non signée (jeton en clair des applications d'avant le
protocole 4) est refusée, `commande signee exigee` : son jeton circule, il
démasquerait la réponse.

Le serveur démasque pour l'équipe la réponse d'un accès support (console :
« Nouveau mot de passe de la page locale », montré une fois) et le garde au
coffre pour un prototype que l'atelier a marqué « garder » ; pour un socle de
client, il ne le garde pas.

### Réponse

```json
{ "req": "42", "ok": true }
{ "req": "42", "ok": false, "erreur": "Consigne de jour hors 10-45 C" }
```

### Actions disponibles

| Action | Jeton | Paramètres | Effet |
|---|---|---|---|
| `etat` | non | — | Températures, consignes du moment **et de référence**, demande, charge, défauts, apprentissage en cours (`autotune`), plaque apprise (`plaque`, 3.6), dérive, horaires, temps de fonctionnement, `proto` et `sante` |
| `version` | non | — | Version du firmware, date de compilation, `proto` |
| `stats` | non | — | Min / max / moyenne sur 24 h, temps hors plage, énergie, compteurs de défauts |
| `historique` | non | `heures` (1-400, défaut 24), `max` (1-200, défaut 120), `decalage` (0-400 heures sautées au plus récent, défaut 0 ; depuis la 3.5), `colonnes` (`toutes`, depuis la 3.6) | Points de courbe, échantillonnés, de la fenêtre `[maintenant - decalage - heures, maintenant - decalage[` ; la réponse rappelle `decalage`. Quatorze jours de points à la minute se lisent ainsi par pages (par exemple `heures` 15, `max` 180, soit un point toutes les 5 min). Avec `"colonnes":"toutes"`, chaque point ajoute `demande1`, `demande2`, `defaut1`, `defaut2` (code du défaut, 0 aucun) et `chauffe1`, `chauffe2` (part de la minute où le tapis était alimenté, en %, `null` pour un point d'avant la 3.6) : `format` les nomme. Le serveur s'en sert pour rapatrier les minutes qu'il n'a pas reçues |
| `plantages` | non | — | Depuis la 3.6 : les cinq derniers plantages gardés en flash, du plus ancien au plus récent : `t` (dernier signe de vie, epoch), `marche` (s), `tasMin`, `etape` (ce que faisait le socle), `code`, `reset` (cause du redémarrage), `resume` (coredump résumé), `version`. Vidés avec l'historique (`effacer-historique`, `expedier`) |
| `zone` | **oui** | `z`, et `nom`, `jour`, `nuit`, `bande`, `ki`, `max`, `offset`, `rampe`, `debutJour`, `debutNuit`, `deriveSeuil`, `deriveMin`, `inefficaceMin`, `inefficaceDelta`, `chuteSeuil`, `chuteSecondes` | Modifie une zone. Depuis la 3.6, `bande` et `ki` sont encore acceptés (mêmes bornes) mais sans effet : la régulation apprend la plaque |
| `globaux` | **oui** | aucun (lecture), ou `amperes`, `watts`, `volts`, `entretienMin`, `ecranVeilleMin` (veille de l'écran sans appui, le jour aussi ; 0 = jamais, d'origine depuis la 3.6), `saisonActive`, `saisonDelta`, `saisonDescenteJ`, `saisonPlateauJ`, `saisonRemonteeJ` ; depuis le protocole 4 : `prixKwh` (0-5 €), `rapportActif`, `rapportMinutes` (heure d'envoi, 0-1439), `ledEteinte`, `ecranNuit` (0 atténué, 1 normal, 2 éteint), `soleilActif`, `soleilDecalageMin` (-180-180), `latitude` (-65-65), `longitude`, `zonePrioritaire` (0 aucune, 1 ou 2), `majAuto` (mises à jour automatiques, `true` par défaut), `majPlageDebut` et `majPlageFin` (plage d'installation en minutes depuis minuit, 180 et 300 par défaut ; fin avant début : elle passe minuit ; début = fin refusé) ; depuis la 3.5 : `vacancesDebut` et `vacancesFin` (secondes depuis 1970, départ inclus, retour exclu ; 0 et 0 : aucunes), `vacancesDecalage` (-10-0 °C), `vacancesAlertes` (dérive annoncée dès 2 °C d'écart), `prechauffage`, `saisonsActives`, `hiverDebut` et `hiverFin` (MMJJ, 1201 et 228 par défaut), `hiverDecalage` (0-10 °C, 2 par défaut), `hiverRaccourciMin` (0-240, 60 par défaut), `saisonTransitionJ` (0-60, 14 par défaut). La réponse ajoute `vacancesEnCours`, `vitesseMontee` (°C/h apprises par zone) et `raccourciActuel` (minutes) | Lit ou modifie les réglages de l'appareil |
| `programme` | **oui** | aucun (lecture), ou `actif`, `weekend`, `semaine` et `weekEnd` (listes de 1 à 4 plages `{"debut":480,"nom":"Matin","consignes":[30,27]}`, chacune remplacée en entier ; débuts croissants, 15 min d'écart au moins ; consignes sous la coupure de chaque zone) — depuis la 3.5 | Plages horaires : la réponse rend le programme entier, au même format |
| `reset` | **oui** | — | Lève les défauts verrouillés |
| `entretien` | **oui** | `minutes` (0-240, 0 annule) | Coupe le chauffage temporairement, reprise automatique |
| `autotune` | **oui** | `z` | Lance l'apprentissage de la plaque (3.6 : impulsions de chauffe, ~5 min, après un refroidissement si la zone est trop près de sa consigne) ; refusé si un autre apprentissage tourne |
| `stop-autotune` | **oui** | `z` | L'interrompt ; la zone garde le modèle qu'elle avait |
| `effacer-historique` | **oui** | — | Vide les courbes |
| `alim` | **oui** | `amperes`, `watts` | Raccourci historique de `globaux` |
| `redemarrer` | **oui** | — | Redémarre le socle |
| `maj` | **oui** | `version` (`X.Y.Z`, release GitHub) ou `url` (`https://`, releases du dépôt seulement), `forcer` | Le socle télécharge et installe l'image, publie sa progression sur `maj`, redémarre ; la réponse `{"ok":true,"maj":"telechargement"}` part avant le téléchargement. Refus : `X.Y.Z plus ancienne que … : retour refuse` (même avec `forcer` : anti-retour, version lue dans `version` ou dans l'étiquette de l'URL, puis dans l'en-tête de l'image avant toute écriture), `deja en X.Y.Z` (sans `forcer`), `version X.Y.Z attendue`, `hote non autorise`, `hors ligne` |
| `majauto` | **oui** | `op` (`etat` par défaut, `verifier`, `reporter`), `jours` (0-30, 0 annule le report) | Mises à jour automatiques : voir ci-dessous. Réponse `"majAuto":{…}` |
| `sondes` | **oui** | `relire` (relit le bus 1-Wire d'abord) | `"sondes":{…}` : les sondes du bus (`rom`, `temp`, `zone` comptée depuis 0, -1 si libre), `liaisons` de chaque zone (`rom`, `presente`), `identification` en cours, `resultat` de la dernière |
| `lier` | **oui** | `z`, `rom` (16 chiffres hexadécimaux) | Lie une sonde présente à une zone (et la retire d'une autre) ; `message` |
| `identifier` / `stop-identifier` | **oui** | `z` / — | Lance l'assistant (chauffe suspendue, 2 min au plus : la sonde qu'on serre dans la main se lie à la zone) ou l'annule ; l'avancement se lit avec `sondes` |
| `essai` / `stop-essai` | **oui** | `z`, `banc` (3.6) / — | Essai de chauffe d'une zone seule ; sans `z`, `"essai":{"zone","restantS","resultat"}` (`zone` comptée depuis 1, 0 : aucun essai). Depuis la 3.6, `"banc":true` (atelier) ne regarde ni l'heure ni la consigne du moment, et s'arrête par sécurité à +5 °C du départ ; la lecture porte alors `"bilan":{"zone","verdict","banc","depart","hausse","autre","secondes","pente"}` (verdict `ok`, `echec`, `inversees`, `arrete`, `defaut`, `annule` ; pente en °C par minute) |
| `calibrer` | **oui** | — | Aligne la zone 2 sur la zone 1 (sondes côte à côte) ; `message` ou `erreur` |
| `rapport` | **oui** | `envoyer` | Le rapport du jour (`texte`), ou son envoi immédiat vers l'adresse des alertes |
| `jours` | **oui** | `n` (1-400, défaut 7), `depuis` (0-400, défaut 0 ; depuis la 3.5) | `"jours":{"prixKwh","total","depuis","jours":[…],"aujourdhui":[…]}` : résumés journaliers du plus récent au plus ancien, les `depuis` plus récents sautés, autant qu'un message en tient (une trentaine) : la page suivante commence à `depuis` + le nombre reçu, jusqu'à `total` ; la page locale les donne tous. `aujourdhui` : la journée en cours, zone par zone (`heures`, `kWh`, `euros` depuis minuit, `null` si le cumul a été remis à zéro), sur la première page seulement, absent tant qu'aucun résumé n'existe |
| `journal` | **oui** | — | La fin du journal (`texte`, 5000 caractères au plus). Une ligne par événement, `AAAA-MM-JJ hh:mm:ss \| texte` (`--------- --:--:--` avant l'heure réseau) ; les alertes de la régulation commencent par leur nature et leur zone entre crochets (`[TROP_CHAUD z1] …`, `[INFO] …`), les passages en jour et en nuit par `[PERIODE z<n>] Passage en jour\|nuit, consigne <c> C` |
| `sauvegarde` | **oui** | — | `"sauvegarde":{…}` : la configuration (zones, réglages, sondes, réseau non secret), **sans les adresses d'alerte et de heartbeat** |
| `restaurer` | **oui** | `sauvegarde` (objet) | Réapplique une sauvegarde, tout ou rien ; les adresses absentes gardent celles du socle ; `message` |
| `reseau` | **oui** | aucun (lecture), ou `urlAlertes`, `urlHeartbeat` (`http(s)://`, 160 car.), `heartbeatMinutes` (1-1440), `formatAlertes` (0 JSON, 1 texte) ; depuis la 3.5, `essai` (`true` : une alerte de test, de type `ESSAI`, part par l'adresse enregistrée ; refusé sans adresse) | La surveillance seulement. Réponse : `ssid`, `ssid2`, `alertes` et `heartbeat` (**l'hôte seul** des adresses, vide si aucune), `heartbeatMinutes`, `formatAlertes`, et `essai: true` quand une alerte de test est partie. Tout identifiant Wi-Fi (`ssid`, `ssid2`, `wifiPass`, `wifiPass2`) est refusé : le Wi-Fi se règle sur la page locale |
| `service` | **oui** | `op` (`ouvrir`, `prolonger`, `fermer`, `etat`), `cle`, `heures` | Accès support : voir « Accès support » ci-dessus |
| `motdepasse-local` | **signée** (code d'appairage, ou clé de session pendant un accès support) | — (depuis la 3.6) | Mot de passe de la page locale remis à distance : voir « Mot de passe de la page locale » ci-dessous. Réponse `"motDePasseChiffre":"…","sel":"…","utilisateur":"…"` ; refus d'une commande non signée : `commande signee exigee` |
| `expedier` | **oui** (propriétaire seulement, jamais le support) | `id` (l'identifiant du socle, redit), `broker` (`false` : oublier aussi le broker) — depuis la 3.5.1 | Fin d'atelier sans USB : le socle oublie le Wi-Fi du banc et le réseau de secours, vide son historique et, avec `broker: false`, oublie le broker (identifiants compris) ; puis il le montre jusqu'à son débranchement (écran « Pret a expedier » et sa référence, LED en triple éclair, `expedition: true` dans `sante`). Rien ne s'applique avant le prochain démarrage : le socle reste joignable le temps de coller l'étiquette. Réponse `"expedition":{"wifiOublie":true,"brokerOublie":…,"ecran":…}` ; refus : `identifiant de ce socle attendu (id)`, `reserve au proprietaire` |
| `suivi` | **oui** | aucun (lecture), ou `periode` (1-300 s ; 0 coupe), `jours` (1-400, défaut 35) — depuis la 3.6 | Suivi rapproché d'un prototype ou d'un bêta-test : `"suivi":{"periode","jours","jusqua"}`. Voir « Suivi rapproché » ci-dessous |

Les horaires (`debutJour`, `debutNuit`) sont en minutes depuis minuit :
`8:00` s'écrit `480`.

### Mises à jour automatiques (firmware 3.5)

Chaque jour (trois minutes après la connexion, puis toutes les 24 h, six
heures après un échec), le socle lit le **manifeste** de la dernière release,
`https://github.com/NoeMrct/terrarium_thermostat/releases/latest/download/terrarium-version.json`
(`MAJ_MANIFESTE` dans `src/config.h`), joint par le workflow de publication :

```json
{"version":"3.6.0","date":"2026-11-20","notes":"…","securite":false,
 "image":{"taille":1558928,"sha256":"…"},"signee":{"taille":1559010,"sha256":"…"},
 "deploiement":{"debut":1763596800,"jours":7,"pause":false}}
```

**Déploiement progressif** : chaque socle tire de son identifiant un rang
stable de 0 à 99 (FNV-1a) ; le jour *d* de la montée en charge, la version est
ouverte aux rangs inférieurs à 100 × (*d* + 1) / (`jours` + 1). `pause`
suspend tout ; le workflow « Déploiement du firmware » pilote ces champs.

Quand une version plus récente lui est ouverte, le socle l'**annonce une fois**
(alerte de type `MAJ` vers l'adresse des alertes ; le serveur Terrariums
prévient aussi les propriétaires), puis l'**installe seul la nuit**, dans la
plage réglée, si tout est réuni — sinon `attente` dit pourquoi :

| `attente` | Signification |
|---|---|
| `plage` | Prévue la nuit, à la prochaine plage |
| `prete` | Installation en cours |
| `a-jour` | Rien de plus récent |
| `a-verifier` | Manifeste pas encore lu depuis le démarrage |
| `desactivee` | Coupées par le propriétaire (`globaux` `majAuto:false`) : installation manuelle |
| `non-signee` | Aucune clé compilée (`OTA_CLE_PUBLIQUE` vide) : rien ne s'installe seul |
| `refusee` | Cette version est revenue en arrière sur ce socle : plus jamais installée seule |
| `echecs` | Trois tentatives ratées pour cette version |
| `reportee` | Report en cours (`majauto` `reporter`) |
| `pause` / `deploiement` | Déploiement suspendu / pas encore le tour de ce socle |
| `tentee` | Déjà tentée cette nuit (une tentative par nuit) |
| `heure`, `hors-ligne`, `demarrage`, `validation` | Heure inconnue, hors ligne, démarré depuis moins de 10 min, image courante pas encore validée |
| `defaut`, `autotune`, `essai`, `entretien`, `support` | Jamais pendant un défaut, un apprentissage de la plaque, un essai ou une identification, un entretien, un accès support |

Réponse de `majauto` : `"majAuto":{"actif","signee","plageDebut","plageFin",
"attente","rang","publiee","disponible","notes","securite","ouvert",
"verifiee","erreur","reporteeJusqua","refusee","essais"}` (les champs sans
objet sont absents). `sante` en porte un résumé : `actif`, `attente`,
`disponible`, `securite`. L'image installée seule suit le chemin de `maj` :
signature vérifiée, anti-retour, régulation maintenue pendant le
téléchargement (chauffage coupé seulement pour la connexion, la vérification
finale et le redémarrage), validation après 90 s ou retour arrière (et la version est alors refusée pour
l'installation automatique). Une installation réussie est annoncée après sa
validation.

### Suivi rapproché (firmware 3.6)

Pour juger un prototype au bout d'un mois, l'état des zones une fois par minute
ne suffit pas. En **suivi rapproché**, le socle publie en plus, sur
`<base>/suivi`, un relevé complet à la cadence demandée — tout ce que la
régulation sait à cet instant, sans arrondi d'affichage :

```json
{"t":1796065922,"up":86412,"tapis":0,
 "zones":[{"temp":31.87,"brute":31.56,"consigne":32.00,"demande":41,"charge":38,"chauffe":1,"defaut":"","integrale":0.118,"biais":0.310},
          {"temp":26.02,"brute":25.80,"consigne":26.00,"demande":0,"charge":4,"chauffe":0,"defaut":"","integrale":0.000,"biais":0.200}],
 "rssi":-61,"heap":171204,"blocMax":98304,"boucleMs":12}
```

`t` est l'heure du socle (0 s'il ne l'a pas), `up` sa durée de marche en
secondes, `tapis` le tapis alimenté (-1 : aucun), `temp` la température corrigée
et `brute` la mesure de la sonde, `charge` la part du temps où le tapis est
alimenté, `boucleMs` le plus long tour de boucle depuis le relevé précédent ;
`courantA` et `tensionV` s'y ajoutent avec un INA219. Une zone sans mesure donne
`"temp":null`. Pendant le suivi, chaque ligne du journal part aussi sur
`<base>/journal` dès qu'elle est écrite (numérotée : un trou dit une ligne
perdue ; vingt lignes attendent en file si le broker est absent), et chaque
alerte sur `<base>/alerte`.

```json
{"req":"s1","action":"suivi","periode":5,"jours":35}
```

règle un relevé toutes les 5 secondes pendant 35 jours ; `{"periode":0}` coupe ;
sans paramètre, la commande lit le réglage. Elle demande le code d'appairage
(ou la clé d'un accès support ouvert). Le réglage est gardé en mémoire : il
survit à un redémarrage et à une coupure de courant, et s'éteint seul à son
échéance (`jusqua`, posée à la première heure fiable). La santé l'annonce
(`"suivi":{…}`) tant qu'il vaut. Sur la console série : `suivi`, `suivi 5 35`,
`suivi off`.

Un relevé pèse environ 350 octets : à 5 secondes, 6 Mo par jour. Le serveur
Terrariums enregistre tout ce qu'un socle en suivi rapproché échange (voir
`docs/suivi-prototype.md`) ; un broker nu se contente de relayer. Ce n'est pas
un mode pour la flotte : rien ne l'active sans le code du propriétaire.

### Plages, vacances, préchauffage et saisons (firmware 3.5)

- **Plages** (`programme`) : jusqu'à quatre par jour, chacune avec une
  consigne par zone, à la place du jour et de la nuit de chaque zone ; le
  week-end (samedi et dimanche) peut avoir les siennes (`weekend`). Une plage
  court de son début jusqu'au début de la suivante, la dernière jusqu'à la
  première du lendemain (celle du week-end, un vendredi soir). La rampe de la
  zone s'applique à chaque changement. La plus fraîche est « la nuit » : écran
  atténué, journal (`[PERIODE z1] Passage en nuit`), hiver. Sans heure
  fiable, la consigne de jour de la zone. Le programme par défaut reprend le
  jour et la nuit des zones : activer les plages ne change rien tant qu'on ne
  les modifie pas. Une coupure (`zone` `max`) abaissée sous une plage active
  est refusée.
- **Vacances** : du départ au retour, les consignes baissent de
  `vacancesDecalage` et, avec `vacancesAlertes`, la dérive (sous ou
  au-dessus de la consigne) est annoncée dès 2 °C d'écart. Elles finissent
  seules ; `vacancesDebut` et `vacancesFin` à 0 les annulent.
- **Préchauffage** : chaque zone apprend sa vitesse de montée pendant la
  chauffe à fond (fenêtres de 10 min) ; une consigne plus haute est prise
  assez tôt pour être atteinte à l'heure dite (marge de 20 %, 3 h au plus),
  sans rampe. La dérive se mesure à la consigne de l'heure, pas à celle prise
  en avance. Les baisses gardent leur rampe.
- **Saisons du calendrier** : chaque année, de `hiverDebut` à `hiverFin`
  (inclus), les consignes baissent de `hiverDecalage` et la journée raccourcit
  de `hiverRaccourciMin` — moitié le matin, moitié le soir, une heure de jour
  gardée, jamais à moins de 15 min d'une plage voisine ; passage progressif sur
  `saisonTransitionJ` jours avant et après. S'ajoute au cyclage saisonnier
  (`saisonActive`) et aux vacances, dans les bornes des consignes.

### Format de l'historique

Un message MQTT n'a pas de tampon extensible, contrairement à une réponse HTTP
diffusée par morceaux. Les points sont donc renvoyés **compactés**, sous forme de
tableaux plutôt que d'objets — une clé par valeur aurait triplé la taille :

```json
{
  "req": "42", "ok": true,
  "format": ["epoch", "t1", "consigne1", "t2", "consigne2"],
  "unite": "centiemes de degre",
  "pas": 12, "heures": 24, "n": 120,
  "points": [[1757520000, 3205, 3200, 2790, 2800], [1757520720, null, 3200, 2788, 2800]]
}
```

`null` marque une mesure absente. `pas` dit combien de points d'origine sépare
deux points renvoyés. **L'historique complet reste sur le socle** : ce canal n'en
transporte qu'un échantillonnage, à la demande.

### Validation

Les réglages passent **exactement les mêmes contrôles** que par l'interface
web ou la console série : la validation vit dans le cœur de régulation, elle
n'est pas réécrite pour chaque interface. Une application ne peut donc pas
placer le socle dans un état que l'interface locale refuserait.

---

## 6. Exemple d'application

```js
import mqtt from 'mqtt';

const ID = 'terraA1B2C3';
const JETON = 'K7M2QX...';
const base = `terrarium/${ID}`;

const client = mqtt.connect('wss://broker.exemple.fr:8884/mqtt', {
  username: 'app', password: '…'
});

client.on('connect', () => {
  // Attention : le joker occupe un niveau entier, « zone+/etat » est invalide.
  client.subscribe([`${base}/statut`, `${base}/+/etat`, `${base}/reponse`]);
});

client.on('message', (sujet, charge) => {
  if (sujet.endsWith('/statut')) {
    majPresence(charge.toString() === 'en ligne');
  } else if (sujet.endsWith('/etat')) {
    majZone(sujet, JSON.parse(charge));
  } else if (sujet.endsWith('/reponse')) {
    const r = JSON.parse(charge);
    (attentes[r.req] || (() => {}))(r);
    delete attentes[r.req];
  }
});

const attentes = {};
// Protocole 4 : la commande part signée, le code ne quitte pas l'application.
async function signer(c) {
  const enc = new TextEncoder();
  const cle = await crypto.subtle.importKey('raw', enc.encode(JETON), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', cle, enc.encode(c)));
  return Array.from(mac, x => x.toString(16).padStart(2, '0')).join('');
}

function commander(action, params = {}) {
  return new Promise(async (resoudre, rejeter) => {
    const req = String(Date.now());
    attentes[req] = r => (r.ok ? resoudre(r) : rejeter(new Error(r.erreur)));
    const c = JSON.stringify({ req, action, ts: Math.floor(Date.now() / 1000), ...params });
    client.publish(`${base}/cmd`, JSON.stringify({ c, sig: await signer(c) }));
    setTimeout(() => {
      if (attentes[req]) { delete attentes[req]; rejeter(new Error('pas de reponse')); }
    }, 8000);
  });
}

// Passer la zone 1 à 32,5 °C le jour
await commander('zone', { z: 0, jour: 32.5 });

// Douze heures de courbe, 60 points au plus
const h = await commander('historique', { heures: 12, max: 60 });
const releves = h.points.map(([t, t1, c1]) => ({
  date: new Date(t * 1000),
  temperature: t1 === null ? null : t1 / 100,
  consigne:    c1 === null ? null : c1 / 100
}));

// Déclarer une alimentation plus grosse
const g = await commander('globaux', { amperes: 5 });
console.log(`${g.zonesSimultanees} zone(s) peuvent chauffer en même temps`);
```

**Le délai d'attente n'est pas facultatif** : un socle hors ligne ne répond pas,
et l'application doit le présenter comme tel plutôt que de rester bloquée.

---

## 7. Sécurité

| Mécanisme | Ce qu'il protège |
|---|---|
| MQTT chiffré (TLS) | Personne ne lit ni ne modifie le trafic en chemin |
| Certificats vérifiés (activé d'usine) | Personne ne se fait passer pour ton broker |
| Identifiants par appareil sur le broker | Un socle compromis ne donne pas accès aux autres |
| Jeton exigé pour les actions modifiantes | Un broker mal cloisonné ne suffit pas à piloter un socle |
| Commandes signées et horodatées (protocole 4) | Qui lit le broker ne vole pas le code d'appairage ; il ne peut ni forger une commande ni en rejouer une ancienne |
| Aucun secret relu par le broker (protocole 4) | Ni mot de passe Wi-Fi (refusé dans `reseau`), ni adresse d'alerte ou de heartbeat (seul l'hôte revient, la sauvegarde les omet) : lire le broker ne donne pas de quoi entrer sur le réseau ni écrire dans tes notifications. Le mot de passe de la page locale remis à distance revient masqué pour la clé qui a signé (3.6) |
| Canal de commande réservé (serveur Terrariums) | Le sujet `cmd` n'est relayé qu'au socle et au serveur, jamais à un compte utilisateur : un invité abonné à `#` ne lit pas la clé de session d'un accès support à son ouverture |
| Validation dans le cœur de régulation | Aucune commande ne peut créer un réglage dangereux |
| OTA réseau désactivée sans mot de passe | Personne sur le réseau local ne réécrit le firmware |
| Images signées (ECDSA P-256) exigées par `/api/maj`, la mise à jour tirée et l'installation automatique quand une clé publique est compilée ; ArduinoOTA coupée dans ce cas | Même avec le mot de passe de l'interface, le jeton ou un accès au réseau local, pas de firmware étranger |
| Anti-retour de version : jamais plus ancienne par les chemins distants (version visée, puis en-tête de l'image lu avant toute écriture) ; la page locale l'admet sur une case cochée par le propriétaire | Une image ancienne, même signée et vulnérable, ne se réinstalle pas à distance |
| Mises à jour automatiques signées, la nuit, en déploiement progressif suspendable | Les correctifs arrivent sans attendre le propriétaire, et une version qui pose problème s'arrête avant d'atteindre tout le parc |
| Mise à jour tirée limitée aux releases du dépôt (HTTPS, certificat vérifié, redirections bornées aux serveurs de GitHub) | Un jeton volé ne fait pas charger un binaire hébergé ailleurs |
| Interface locale : connexion par défi/réponse, session `HttpOnly` 24 h, pause après cinq échecs | Le mot de passe ne circule pas, et ne se devine pas en boucle |
| Retour arrière automatique après une mise à jour | Une image qui plante ne prive pas le terrarium de régulation |
| Commandes rejouées sans effet | Un doublon livré par le broker (QoS 1) n'agit pas deux fois |
| Accès support par clé de session (firmware 3.5) | Le support agit sans jamais connaître le code ; l'accès est borné (7 jours au plus), fermable à tout moment par le propriétaire, et chaque geste reste au journal du socle |

**À faire côté broker** : un compte par appareil, avec des droits limités à ses
propres sujets. Sans ce cloisonnement, un appareil compromis pourrait écouter et
commander tous les autres — le jeton limite les dégâts, mais ne remplace pas un
cloisonnement correct.

**Ce que le jeton ne protège pas** : les actions de lecture (`etat`, `version`,
`stats`, `historique`) s'en passent délibérément, pour qu'un tableau de bord de
supervision puisse afficher l'état sans détenir de quoi modifier quoi que ce
soit. Quiconque peut s'abonner aux sujets du socle voit donc ses températures.
Si cela pose problème, c'est au cloisonnement du broker de le régler.

---

## 8. Ce que le socle continue de faire sans réseau

C'est le point le plus important pour un produit dont dépend un animal vivant.

Broker injoignable, WiFi coupé, serveur éteint : **la régulation continue à
l'identique**. Les consignes, le cycle jour/nuit, les diagnostics, les coupures
de sécurité et l'historique fonctionnent en local. L'écran affiche tout, la
console série pilote tout, et l'interface web reste accessible sur le réseau
local.

Le réseau n'ajoute que la commodité : accès de loin, alertes, courbes sur le
téléphone. Il ne conditionne jamais la sécurité de l'animal, et aucune évolution
future ne doit changer cela.
