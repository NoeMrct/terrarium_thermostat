#!/usr/bin/env bash
# =============================================================================
# Restaurer les données du serveur depuis /opt/terrarium/sauvegardes : toutes
# les archives « jours-… », de la plus ancienne à la plus récente (un jour
# complété après coup y figure deux fois : la dernière version l'emporte), puis
# l'archive « etat-… » choisie.
#
#   sudo bash /opt/terrarium/restaurer.sh etat-20261203T033012Z.tar.gz
#       remplace le contenu du volume terrarium_donnees, serveur arrêté le temps
#       de l'opération puis relancé ;
#   bash restaurer.sh --dans /tmp/essai [--archives <dossier>] etat-….tar.gz
#       restaure à côté, sans rien toucher (c'est ainsi que sauvegarder.sh
#       essaie la restauration chaque dimanche).
#
# Une archive complète d'avant (« donnees-… ») se restaure seule, de la même façon.
# Une archive du bucket se récupère d'abord dans /opt/terrarium/sauvegardes
# (console Google Cloud, Cloud Storage, ou « gcloud storage cp »), avec toutes
# les archives « jours-… » qui la précèdent.
# =============================================================================
set -euo pipefail
DOSSIER=${DOSSIER:-/opt/terrarium}
ARCHIVES=$DOSSIER/sauvegardes
DANS=''
while [ $# -gt 1 ]; do
  case "$1" in
    --dans) DANS=$2; shift 2 ;;
    --archives) ARCHIVES=$2; shift 2 ;;
    *) break ;;
  esac
done
[ $# -eq 1 ] || { echo "Usage : restaurer.sh [--dans <dossier>] [--archives <dossier>] <etat-….tar.gz | donnees-….tar.gz>" >&2; exit 2; }
CHOISIE=$(basename "$1")
[ -f "$ARCHIVES/$CHOISIE" ] || { echo "Archive introuvable : $ARCHIVES/$CHOISIE" >&2; exit 1; }
case "$CHOISIE" in
  etat-*.tar.gz) mapfile -t SUITE < <(find "$ARCHIVES" -maxdepth 1 -name 'jours-*.tar.gz' -printf '%f\n' | LC_ALL=C sort) ;;
  donnees-*.tar.gz) SUITE=() ;;
  *) echo "Ni « etat-… » ni « donnees-… » : $CHOISIE" >&2; exit 2 ;;
esac
SUITE+=("$CHOISIE")

extraire() { # extraire <dossier vide>
  local a
  for a in "${SUITE[@]}"; do tar xzf "$ARCHIVES/$a" -C "$1"; done
  echo "Restauré : ${#SUITE[@]} archive(s) dans $1"
}

if [ -n "$DANS" ]; then
  mkdir -p "$DANS"
  extraire "$DANS"
  exit 0
fi

# Dans le volume : serveur arrêté, volume vidé, archives extraites, serveur relancé.
VOLUME=$(docker volume inspect -f '{{ .Mountpoint }}' terrarium_donnees)
cd "$DOSSIER"
docker compose stop terrarium
find "$VOLUME" -mindepth 1 -delete
extraire "$VOLUME"
docker compose start terrarium
