#!/usr/bin/env bash
# =============================================================================
# Installe ou met à jour le serveur Terrariums sur une machine Ubuntu 24.04,
# derrière Traefik : https://<domaine> (API, console /console/, MQTT sur
# WebSocket /mqtt) et MQTT chiffré pour les socles sur <domaine>:8883.
#
# Première installation, en root, depuis un clone du dépôt dans /opt/terrarium :
#
#   sudo git clone https://github.com/NoeMrct/terrarium_thermostat /opt/terrarium/depot
#   sudo bash /opt/terrarium/depot/serveur/deploiement/machine/installer.sh \
#        --domaine api.exotic-world.fr \
#        --site https://app.exotic-world.fr --email vous@exemple.fr \
#        --nom "Exotic World"
#
# --site est l'origine de l'application (Netlify) : origine autorisée de l'API
# et domaine des clés d'accès. --nom (facultatif, « Terrariums » par défaut) est
# le nom d'expéditeur des e-mails. Relancé sans paramètre, le script reprend ceux
# de /opt/terrarium/parametres (c'est ce que fait mettre-a-jour.sh).
#
# Facultatifs, retenus eux aussi dans /opt/terrarium/parametres :
#   --alias a,b       autres noms du serveur, servis comme --domaine (HTTPS et
#                     MQTT 8883, même certificat) : l'ancien nom, tant que des
#                     socles y sont réglés. --alias '' les retire.
#   --origines x,y    origines https:// autorisées en plus de --site : ancienne
#                     adresse de l'application, console servie sur --domaine
#                     (clés d'accès dans la console).
#   --rp-id domaine   domaine des clés d'accès : l'hôte de --site (par défaut)
#                     ou un domaine parent, par exemple exotic-world.fr pour
#                     les mêmes clés dans l'application et dans la console. Le
#                     changer rend inutilisables les clés déjà créées.
#   --expediteur adr  adresse d'expédition des e-mails, au lieu de --email
#                     (une adresse d'un domaine authentifié chez le fournisseur
#                     SMTP, sinon les e-mails sont refusés).
#
# Il ne touche jamais à un secret existant : ADMIN_JETON est engendré une seule
# fois, SMTP_URL ne s'écrit que par regler-smtp.sh, et rien n'est affiché.
# =============================================================================
set -euo pipefail

DOSSIER=/opt/terrarium
ICI=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" = 0 ] || { echo "À lancer en root (sudo)." >&2; exit 1; }

DOMAINE='' SITE='' EMAIL='' NOM='' ALIAS='' ORIGINES_EN_PLUS='' RP_ID_CLES='' EXPEDITEUR=''
# shellcheck source=/dev/null
[ -f "$DOSSIER/parametres" ] && . "$DOSSIER/parametres"
while [ $# -gt 0 ]; do
  case "$1" in
    --domaine) DOMAINE=${2:-}; shift 2 ;;
    --site) SITE=${2%/}; shift 2 ;;
    --email) EMAIL=${2:-}; shift 2 ;;
    --nom) NOM=${2:-}; shift 2 ;;
    --alias) ALIAS=${2:-}; shift 2 ;;
    --origines) ORIGINES_EN_PLUS=${2:-}; shift 2 ;;
    --rp-id) RP_ID_CLES=${2:-}; shift 2 ;;
    --expediteur) EXPEDITEUR=${2:-}; shift 2 ;;
    *) echo "Paramètre inconnu : $1" >&2; exit 2 ;;
  esac
done
HOTE='^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$'
ORIGINE='^https://[a-z0-9.-]+(:[0-9]+)?$'
ADRESSE='^[^@[:space:]]+@[^@[:space:]]+\.[a-z]+$'
[[ $DOMAINE =~ $HOTE ]] || { echo "--domaine : nom d'hôte attendu (api.exotic-world.fr)" >&2; exit 2; }
[[ $SITE =~ $ORIGINE ]] || { echo "--site : origine https:// de l'application attendue" >&2; exit 2; }
[[ $EMAIL =~ $ADRESSE ]] || { echo "--email : adresse e-mail attendue" >&2; exit 2; }
NOM=${NOM:-Terrariums}
[[ $NOM =~ ^[A-Za-z0-9][A-Za-z0-9\ ._\'-]{0,39}$ ]] || { echo "--nom : lettres, chiffres, espaces, 40 caractères au plus" >&2; exit 2; }
HOTE_APP=${SITE#https://}; HOTE_APP=${HOTE_APP%%:*}
IFS=, read -ra NOMS_ALIAS <<< "$ALIAS"
for a in "${NOMS_ALIAS[@]}"; do
  [[ $a =~ $HOTE && $a != "$DOMAINE" ]] || { echo "--alias : noms d'hôte séparés par des virgules, sans espace, autres que --domaine ($a)" >&2; exit 2; }
done
IFS=, read -ra LISTE_ORIGINES <<< "$ORIGINES_EN_PLUS"
for o in "${LISTE_ORIGINES[@]}"; do
  [[ $o =~ $ORIGINE ]] || { echo "--origines : origines https:// séparées par des virgules, sans espace ($o)" >&2; exit 2; }
done
RPID=${RP_ID_CLES:-$HOTE_APP}
[[ $RPID =~ $HOTE ]] && { [ "$HOTE_APP" = "$RPID" ] || [[ $HOTE_APP == *".$RPID" ]]; } ||
  { echo "--rp-id : l'hôte de --site ou un de ses domaines parents ($RPID)" >&2; exit 2; }
DE=${EXPEDITEUR:-$EMAIL}
[[ $DE =~ $ADRESSE ]] || { echo "--expediteur : adresse e-mail attendue" >&2; exit 2; }

echo "== Paquets (Docker, Git, mises à jour de sécurité automatiques)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq docker.io docker-compose-v2 docker-buildx git python3 ca-certificates curl openssl unattended-upgrades >/dev/null
systemctl enable --now docker >/dev/null 2>&1
systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true

# Petite machine (1 Go : e2-micro de Google Cloud) : 2 Go d'échange pour la
# construction de l'image.
if [ "$(awk '/MemTotal/ {print $2}' /proc/meminfo)" -lt 1500000 ] && [ -z "$(swapon --show --noheadings)" ]; then
  echo "== Fichier d'échange de 2 Go"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "== Fichiers dans $DOSSIER"
umask 022
install -d -m 755 "$DOSSIER" "$DOSSIER/traefik"
install -d -m 700 "$DOSSIER/acme" "$DOSSIER/sauvegardes"
printf 'DOMAINE=%q\nSITE=%q\nEMAIL=%q\nNOM=%q\nALIAS=%q\nORIGINES_EN_PLUS=%q\nRP_ID_CLES=%q\nEXPEDITEUR=%q\n' \
  "$DOMAINE" "$SITE" "$EMAIL" "$NOM" "$ALIAS" "$ORIGINES_EN_PLUS" "$RP_ID_CLES" "$EXPEDITEUR" > "$DOSSIER/parametres"
install -m 644 "$ICI/compose.yml" "$DOSSIER/compose.yml"
sed "s|__EMAIL__|$EMAIL|g" "$ICI/traefik/traefik.yml.modele" > "$DOSSIER/traefik/traefik.yml"
# Le domaine et ses alias : un Host() par nom, et un seul certificat qui les
# couvre tous (HTTPS, MQTT 8883 et certificat par défaut). Traefik relit le
# fichier de lui-même.
REGLE="Host(\`$DOMAINE\`)" SANS=''
for a in "${NOMS_ALIAS[@]}"; do REGLE+=" || Host(\`$a\`)"; SANS+="${SANS:+, }\"$a\""; done
shopt -u patsub_replacement 2>/dev/null || true
MODELE=$(<"$ICI/traefik/dynamique.yml.modele")
MODELE=${MODELE//__REGLE__/$REGLE}; MODELE=${MODELE//__SANS__/$SANS}; MODELE=${MODELE//__DOMAINE__/$DOMAINE}
printf '%s\n' "$MODELE" > "$DOSSIER/traefik/dynamique.yml"
for s in sauvegarder.sh restaurer.sh regler-smtp.sh regler-duckdns.sh duckdns.sh essai-bout-en-bout.sh mettre-a-jour.sh; do
  install -m 700 "$ICI/$s" "$DOSSIER/$s"
done

echo "== Variables du serveur ($DOSSIER/.env, root, 600)"
umask 077
touch "$DOSSIER/.env"
chmod 600 "$DOSSIER/.env"
regler() { # regler NOM VALEUR : remplace ou ajoute la ligne, sans rien afficher
  local tmp
  tmp=$(mktemp "$DOSSIER/.env.XXXXXX")
  grep -v "^$1=" "$DOSSIER/.env" > "$tmp" || true
  printf '%s=%s\n' "$1" "$2" >> "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$DOSSIER/.env"
}
grep -q '^ADMIN_JETON=' "$DOSSIER/.env" || regler ADMIN_JETON "$(openssl rand -hex 24)"
ORIGINES=$SITE
for o in "${LISTE_ORIGINES[@]}"; do [ "$o" = "$SITE" ] || ORIGINES+=",$o"; done
regler ORIGINES "$ORIGINES"
regler RP_ID "$RPID"
regler CONTACT_VAPID "mailto:$EMAIL"
regler COURRIEL_DE "$NOM <$DE>"
regler TZ "Europe/Paris"
umask 022

echo "== Démarrage (construction de l'image, puis certificats Let's Encrypt)"
cd "$DOSSIER"
docker compose up -d --build --remove-orphans

echo "== Sauvegarde chaque nuit"
cat > /etc/systemd/system/terrarium-sauvegarde.service <<EOF
[Unit]
Description=Sauvegarde des données du serveur Terrariums
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
ExecStart=/bin/bash $DOSSIER/sauvegarder.sh
EOF
cat > /etc/systemd/system/terrarium-sauvegarde.timer <<'EOF'
[Unit]
Description=Sauvegarde nocturne du serveur Terrariums

[Timer]
OnCalendar=*-*-* 03:30:00
RandomizedDelaySec=15m
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now terrarium-sauvegarde.timer >/dev/null 2>&1

grep -q '^SMTP_URL=' "$DOSSIER/.env" && SMTP="réglé" || SMTP="à régler : sudo bash $DOSSIER/regler-smtp.sh <identifiant SMTP>"
[ -f "$DOSSIER/duckdns" ] && IP="suivie par DuckDNS toutes les 5 minutes" || IP="fixée à la main (facultatif : sudo bash $DOSSIER/regler-duckdns.sh <sous-domaine>)"
cat <<EOF

Serveur : https://$DOMAINE        console : https://$DOMAINE/console/
Alias   : ${ALIAS:-aucun}
Socles  : $DOMAINE, port 8883, TLS (« mqtt $DOMAINE 8883 <compte> <mot de passe> » puis « mqtt tls on »)
E-mails : $SMTP
IP      : $IP
Essai   : sudo bash $DOSSIER/essai-bout-en-bout.sh
EOF
