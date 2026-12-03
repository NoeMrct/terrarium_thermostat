#!/usr/bin/env bash
# =============================================================================
# Sauvegarde des données du serveur (volume terrarium_donnees), chaque nuit,
# dans /opt/terrarium/sauvegardes.
#
# Les jours passés de l'historique et du suivi (fichiers AAAA-MM-JJ.ndjson.gz)
# ne changent plus : chacun entre une seule fois dans une archive « jours-… »,
# gardée 400 jours comme eux (un jour complété après coup, par un
# rapatriement, y entre à nouveau). Le reste — comptes, réglages, coffre,
# atelier, journaux du mois, jours en cours — entre chaque nuit dans une
# archive « etat-… », gardée 14 jours. La sauvegarde ne grossit donc plus avec
# l'historique : chaque nuit ne copie que ce qui a changé.
#
# Chaque archive est relue aussitôt écrite. Le dimanche (ou avec ESSAI=1), une
# restauration complète est essayée à côté (restaurer.sh --dans), puis
# comparée aux données : chaque jour archivé revient, à l'octet près, et les
# fichiers JSON se relisent. Le bilan est écrit dans le volume
# (etat-sauvegarde.json) : la console le montre au tableau, et « À regarder »
# le dit quand une nuit manque ou qu'une vérification échoue.
#
# Si /opt/terrarium/sauvegarde-distante existe (BUCKET=…), les nouvelles
# archives sont aussi copiées dans ce bucket Cloud Storage avec le compte de
# service de la machine Google Cloud : le jeton vient du serveur de
# métadonnées, aucun identifiant n'est stocké sur la machine.
#
# Lancé chaque nuit par terrarium-sauvegarde.timer ; à la main :
#   sudo bash /opt/terrarium/sauvegarder.sh            (ESSAI=1 pour essayer la restauration)
# Restaurer : voir l'en-tête de restaurer.sh.
#
# Variables (pour les essais) : DONNEES (dossier des données au lieu du
# volume), CIBLE (dossier des archives), DOSSIER, ESSAI, GARDE_ETAT_JOURS,
# GARDE_JOURS_JOURS, HORODATAGE (AAAAMMJJTHHMMSSZ, au lieu de l'heure).
# =============================================================================
set -euo pipefail
ICI=$(cd "$(dirname "$0")" && pwd)
DOSSIER=${DOSSIER:-/opt/terrarium}
CIBLE=${CIBLE:-$DOSSIER/sauvegardes}
DONNEES=${DONNEES:-$(docker volume inspect -f '{{ .Mountpoint }}' terrarium_donnees)}
GARDE_ETAT_JOURS=${GARDE_ETAT_JOURS:-14}
GARDE_JOURS_JOURS=${GARDE_JOURS_JOURS:-400}
[ "$(date -u +%u)" = 7 ] && ESSAI_DU_JOUR=1 || ESSAI_DU_JOUR=0
ESSAI=${ESSAI:-$ESSAI_DU_JOUR}
[ -d "$DONNEES" ] || { echo "Données introuvables : $DONNEES" >&2; exit 1; }
install -d -m 700 "$CIBLE"
H=${HORODATAGE:-$(date -u +%Y%m%dT%H%M%SZ)}
MANIFESTE=$CIBLE/jours.manifeste   # chemin, taille, date de modification, archive (séparés par des tabulations)
touch "$MANIFESTE"
chmod 600 "$MANIFESTE"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
TAB=$'\t'

# Une archive à peine écrite : relue en entier (gzip), sa liste lue (tar).
relire() { gzip -t "$1" && tar tzf "$1" > "$2"; }
# tar rend 1 quand un fichier a changé pendant la lecture (le jour en cours) : ce n'est pas un échec.
archiver() { local rc=0; tar czf "$@" || rc=$?; [ "$rc" -le 1 ] || { echo "tar a échoué ($rc)" >&2; exit "$rc"; }; }

# 1. Ce qu'il y a au départ, et les jours qui ne changent plus.
(cd "$DONNEES" && find . -type f ! -name etat-sauvegarde.json -printf '%P\t%s\t%T@\n') | LC_ALL=C sort > "$TMP/tout"
grep -E "^(historique|suivi)/[^/]+/[0-9]{4}-[0-9]{2}-[0-9]{2}\\.ndjson\\.gz$TAB" "$TMP/tout" > "$TMP/fixes" || true

# 2. Les jours pas encore archivés, ou changés depuis : une archive « jours-… ».
cut -f1-3 "$MANIFESTE" | LC_ALL=C sort > "$TMP/deja"
LC_ALL=C comm -23 "$TMP/fixes" "$TMP/deja" > "$TMP/nouveaux"
NOMJ='' NJ=0 OJ=0
if [ -s "$TMP/nouveaux" ]; then
  NOMJ=jours-$H.tar.gz
  cut -f1 "$TMP/nouveaux" > "$TMP/liste-jours"
  archiver "$CIBLE/$NOMJ" -C "$DONNEES" --no-recursion --ignore-failed-read -T "$TMP/liste-jours"
  chmod 600 "$CIBLE/$NOMJ"
  relire "$CIBLE/$NOMJ" "$TMP/dans-jours"
  # Seuls les jours vraiment entrés dans l'archive sont notés (un jour effacé entre-temps par la rétention n'y est pas).
  awk -F'\t' -v a="$NOMJ" 'NR == FNR { dans[$0] = 1; next } ($1 in dans) { print $0 "\t" a }' "$TMP/dans-jours" "$TMP/nouveaux" >> "$MANIFESTE"
  NJ=$(wc -l < "$TMP/dans-jours")
  OJ=$(stat -c %s "$CIBLE/$NOMJ")
fi

# 3. Tout le reste : une archive « etat-… ».
cut -f1 "$TMP/fixes" > "$TMP/chemins-fixes"
cut -f1 "$TMP/tout" | LC_ALL=C comm -23 - "$TMP/chemins-fixes" > "$TMP/liste-etat"
NOME=etat-$H.tar.gz
archiver "$CIBLE/$NOME" -C "$DONNEES" --no-recursion --ignore-failed-read -T "$TMP/liste-etat"
chmod 600 "$CIBLE/$NOME"
relire "$CIBLE/$NOME" "$TMP/dans-etat"
NE=$(wc -l < "$TMP/dans-etat")
OE=$(stat -c %s "$CIBLE/$NOME")

# 4. Restauration essayée à côté : chaque jour archivé revient à l'octet près, les JSON se relisent.
ESSAI_OK='' ESSAI_RAISON='' ESSAI_FICHIERS=0 ESSAI_ECARTS=0
if [ "$ESSAI" = 1 ]; then
  BESOIN=$(du -sb "$DONNEES" | cut -f1)
  LIBRE=$(df -B1 --output=avail "$CIBLE" | tail -1 | tr -d ' ')
  if [ "$LIBRE" -lt $((2 * BESOIN + 268435456)) ]; then
    ESSAI_RAISON=place
  else
    R=$(mktemp -d "$CIBLE/.essai-XXXXXX")
    if bash "$ICI/restaurer.sh" --dans "$R" --archives "$CIBLE" "$NOME" > "$TMP/essai.log" 2>&1; then
      (cd "$R" && find . -type f -printf '%P\t%s\n') | LC_ALL=C sort > "$TMP/restaure"
      ESSAI_FICHIERS=$(wc -l < "$TMP/restaure")
      # Les jours connus du manifeste qui existent encore : présents, même taille.
      cut -f1,2 "$TMP/fixes" | LC_ALL=C comm -23 - "$TMP/restaure" > "$TMP/ecarts"
      # L'état : chaque fichier de l'archive est revenu.
      LC_ALL=C sort "$TMP/dans-etat" | sed 's|^\./||' > "$TMP/attendus-etat"
      cut -f1 "$TMP/restaure" | LC_ALL=C comm -23 "$TMP/attendus-etat" - >> "$TMP/ecarts"
      # Les fichiers JSON de l'état se relisent.
      (cd "$R" && find . -maxdepth 2 -name '*.json' -print0 | xargs -0 -r -n1 python3 -c 'import json, sys; json.load(open(sys.argv[1]))' 2>/dev/null) \
        || echo "JSON illisible" >> "$TMP/ecarts"
      ESSAI_ECARTS=$(wc -l < "$TMP/ecarts")
      [ "$ESSAI_ECARTS" -eq 0 ] && ESSAI_OK=true || { ESSAI_OK=false; ESSAI_RAISON=ecarts; }
    else
      ESSAI_OK=false
      ESSAI_RAISON=restauration
      tail -5 "$TMP/essai.log" >&2
    fi
    rm -rf "$R"
  fi
fi

# 5. Rétention : l'état 14 jours, les jours 400 (et le manifeste avec eux), les archives complètes d'avant 14 jours.
find "$CIBLE" -maxdepth 1 -name 'etat-*.tar.gz' -mtime +"$GARDE_ETAT_JOURS" -delete
find "$CIBLE" -maxdepth 1 -name 'donnees-*.tar.gz' -mtime +14 -delete
find "$CIBLE" -maxdepth 1 -name 'jours-*.tar.gz' -mtime +"$GARDE_JOURS_JOURS" -printf '%f\n' > "$TMP/perimees"
if [ -s "$TMP/perimees" ]; then
  awk -F'\t' 'NR == FNR { p[$0] = 1; next } !($4 in p)' "$TMP/perimees" "$MANIFESTE" > "$TMP/manifeste"
  cat "$TMP/manifeste" > "$MANIFESTE"
  while read -r a; do rm -f "$CIBLE/$a"; done < "$TMP/perimees"
fi

# 6. Copie dans le bucket : les archives de cette nuit (le compte de la machine ajoute, sans pouvoir effacer).
BUCKET=''
COPIE=''
if [ -f "$DOSSIER/sauvegarde-distante" ]; then
  # shellcheck source=/dev/null
  . "$DOSSIER/sauvegarde-distante"
  [[ $BUCKET =~ ^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$ ]] || { echo "BUCKET invalide dans $DOSSIER/sauvegarde-distante" >&2; exit 1; }
  JETON=$(curl -fsS -m 10 -H 'Metadata-Flavor: Google' \
    http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token |
    python3 -c 'import sys, json; sys.stdout.write(json.load(sys.stdin)["access_token"])')
  COPIE=true
  for a in $NOMJ $NOME; do
    # Le jeton passe à curl par son entrée standard : ni argument, ni journal.
    printf 'header = "Authorization: Bearer %s"\n' "$JETON" |
      curl -fsS -m 600 -K - -X POST -H 'Content-Type: application/gzip' --data-binary "@$CIBLE/$a" \
        "https://storage.googleapis.com/upload/storage/v1/b/$BUCKET/o?uploadType=media&name=$a" >/dev/null || COPIE=false
  done
  JETON=''
fi

# 7. Le bilan, dans le volume : le serveur le lit pour la console. L'essai d'avant est gardé les autres nuits.
ARCHIVES_JOURS=$(find "$CIBLE" -maxdepth 1 -name 'jours-*.tar.gz' | wc -l)
OCTETS_JOURS=$( (find "$CIBLE" -maxdepth 1 -name 'jours-*.tar.gz' -printf '%s\n'; echo 0) | awk '{ s += $1 } END { print s }')
LIBRE_CIBLE=$(df -B1 --output=avail "$CIBLE" | tail -1 | tr -d ' ')
export H NOME NE OE NOMJ NJ OJ ARCHIVES_JOURS OCTETS_JOURS ESSAI ESSAI_OK ESSAI_RAISON ESSAI_FICHIERS ESSAI_ECARTS BUCKET COPIE LIBRE_CIBLE
python3 - "$DONNEES/etat-sauvegarde.json" <<'PY'
import json, os, sys, datetime
e = os.environ
quand = datetime.datetime.strptime(e['H'], '%Y%m%dT%H%M%SZ').strftime('%Y-%m-%dT%H:%M:%SZ')
avant = {}
try:
    with open(sys.argv[1]) as f: avant = json.load(f)
except Exception: pass
essai = avant.get('essai')
if e['ESSAI'] == '1':
    essai = {'t': quand, 'ok': {'true': True, 'false': False}.get(e['ESSAI_OK']), 'raison': e['ESSAI_RAISON'] or None,
             'fichiers': int(e['ESSAI_FICHIERS']), 'ecarts': int(e['ESSAI_ECARTS'])}
bilan = {
    'version': 1, 't': quand, 'verifiee': True,
    'etat': {'archive': e['NOME'], 'fichiers': int(e['NE']), 'octets': int(e['OE'])},
    'jours': {'archive': e['NOMJ'] or None, 'nouveaux': int(e['NJ']), 'octets': int(e['OJ']),
              'archives': int(e['ARCHIVES_JOURS']), 'octetsTotal': int(e['OCTETS_JOURS'])},
    'essai': essai,
    'bucket': {'nom': e['BUCKET'], 'copie': e['COPIE'] == 'true'} if e['BUCKET'] else None,
    'libre': int(e['LIBRE_CIBLE']),
}
tmp = sys.argv[1] + '.tmp'
with open(tmp, 'w') as f: json.dump(bilan, f)
os.chmod(tmp, 0o644)
os.replace(tmp, sys.argv[1])
PY

echo "Sauvegarde : $NOME ($NE fichiers, $OE octets)${NOMJ:+, $NOMJ ($NJ jours, $OJ octets)}${BUCKET:+, copie dans le bucket $BUCKET : $COPIE}${ESSAI_OK:+, restauration essayée : $ESSAI_OK}${ESSAI_RAISON:+ ($ESSAI_RAISON)}"
[ "$COPIE" != false ] && [ "$ESSAI_OK" != false ]
