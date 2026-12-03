/* =============================================================================
   reglages.h — STRUCTURES DE RÉGLAGES ET LEURS RÈGLES
   -----------------------------------------------------------------------------
   Sans dépendance Arduino, comme controle.h : ce qui est écrit dans la NVS, les
   bornes qui le valident, la relecture tolérante d'une structure écrite par une
   autre version du firmware. Le même code tourne dans le firmware (stockage.cpp
   l'enveloppe de Preferences/LittleFS) et dans les bancs d'essai sur PC
   (sim/test-migration.cpp, sim/test-protocole.cpp).
   ============================================================================= */
#ifndef REGLAGES_H
#define REGLAGES_H

#include <stdint.h>
#include <stddef.h>
#include "controle.h"

// Réglages qui ne concernent pas une zone en particulier.
struct ReglagesGlobaux {
  float courantAlimA;       // ampérage de l'alimentation dédiée aux tapis
  float puissanceTapisW;    // puissance d'un tapis
  float tensionV;           // tension d'alimentation des tapis
  uint16_t maintenanceMin;  // durée par défaut d'une coupure d'entretien
  uint16_t ecranVeilleMin;  // veille sans appui, le jour aussi (0 = jamais, défaut depuis la 3.6)
  // Cyclage saisonnier : descente progressive des consignes, plateau, remontée.
  bool saisonActive;
  float saisonDelta;  // abaissement total, en °C
  uint16_t saisonDescenteJ;
  uint16_t saisonPlateauJ;
  uint16_t saisonRemonteeJ;
  uint32_t saisonDebutEpoch;
  // ------------------------------------------------------------------------
  // 3.5 : TOUT AJOUT SE FAIT ICI, EN FIN DE STRUCTURE. Relue par la 3.5, une
  // mémoire écrite par la 3.4 laisse ces champs à zéro : zéro doit donc
  // toujours être un réglage sensé (d'où ledEteinte plutôt que ledAllumee).
  // ------------------------------------------------------------------------
  bool rapportActif;          // rapport quotidien envoyé avec les alertes
  uint16_t rapportMinutes;    // heure d'envoi, en minutes depuis minuit
  float prixKwh;              // euros par kWh ; 0 = inconnu, aucun coût affiché
  bool ledEteinte;            // LED d'état de la carte éteinte sur demande
  uint8_t ecranNuit;          // EcranNuit : atténué (défaut), normal ou éteint la nuit
  bool soleilActif;           // jour et nuit calés sur le lever et le coucher du soleil
  int16_t soleilDecalageMin;  // minutes ajoutées au lever et au coucher
  float latitude;             // degrés, positive au nord
  float longitude;            // degrés, positive à l'est
  uint8_t zonePrioritaire;    // 0 = aucune, sinon numéro de zone (1..NB_ZONES)
  // Mises à jour automatiques (F15), activées par défaut : zéro les laisse
  // actives, d'où « coupée ». Plage d'installation en minutes depuis minuit ;
  // 0 et 0 (mémoire d'avant ces champs) valent la plage par défaut, 03:00-05:00.
  bool majAutoCoupee;
  uint16_t majPlageDebut;
  uint16_t majPlageFin;
  // Vacances (F6) : de vacancesDebut (inclus) à vacancesFin (exclu), en
  // secondes depuis 1970 ; 0 et 0 = aucunes. Elles s'arrêtent seules.
  uint32_t vacancesDebut;
  uint32_t vacancesFin;
  float vacancesDecalage;  // °C ajoutés aux consignes pendant l'absence (négatif ou nul)
  bool vacancesAlertes;    // alertes de dérive dès DERIVE_VACANCES d'écart
  bool prechauffage;       // F7 : à la consigne à l'heure pile
  // Saisons du calendrier (F9), chaque année : en plein hiver, consignes
  // abaissées de hiverDecalage et journée raccourcie de hiverRaccourciMin ;
  // passage progressif sur saisonTransitionJ jours avant et après. Dates en
  // MMJJ (1201 = 1er décembre, fin incluse). 0 (mémoire d'avant ces champs)
  // vaut les réglages par défaut, posés au chargement.
  bool saisonsActives;
  uint16_t hiverDebut;
  uint16_t hiverFin;
  float hiverDecalage;
  uint16_t hiverRaccourciMin;
  uint8_t saisonTransitionJ;
  // Révision des réglages, pour un défaut qui change d'une version à l'autre.
  // 0 : mémoire d'avant la 3.6, dont la veille de l'écran (10 min) venait de
  // l'ancien défaut : elle passe à « jamais », l'écran reste allumé le jour.
  // Sur 4 octets : la structure grandit, et une mémoire plus ancienne le relit
  // donc à zéro à coup sûr (un octet seul tombait dans le remplissage final).
  uint32_t revision;
};
const uint32_t REVISION_GLOBAUX = 1;

enum EcranNuit : uint8_t { ECRAN_NUIT_ATTENUE = 0, ECRAN_NUIT_NORMAL = 1, ECRAN_NUIT_ETEINT = 2 };

struct StatsZone {
  uint32_t secondesChauffe;  // cumul depuis toujours, pour l'énergie
  uint16_t nbDefauts[5];
};

struct ReglagesReseau {
  char ssid[33];
  char motDePasse[65];
  char webUtilisateur[17];  // vide = interface web sans authentification
  char webHachage[65];      // SHA-256 de "utilisateur:mot de passe"
  bool verifierTls;         // vérifier les certificats des envois HTTPS
  char otaMotDePasse[33];
  char apMotDePasse[33];  // point d'accès de secours
  char urlAlertes[161];
  char urlHeartbeat[161];
  uint16_t heartbeatMinutes;
  char mqttHote[65];
  uint16_t mqttPort;
  char mqttUtilisateur[33];
  char mqttMotDePasse[65];
  char mqttPrefixe[33];
  bool mqttActif;
  bool mqttTls;  // MQTT chiffré (port 8883 par défaut)
  bool decouverteHA;
  // Secret tiré au hasard au premier démarrage. Sert d'identité de l'appareil
  // et de preuve de propriété lors de l'appairage à un compte.
  char jeton[25];
  char fuseau[48];
  char ntp[49];
  uint8_t sondeRom[NB_ZONES][8];  // adresses 1-Wire liées à chaque zone
  // ------------------------------------------------------------------------
  // TOUT AJOUT SE FAIT ICI, EN FIN DE STRUCTURE. La relecture est tolérante
  // (voir lireStructure() dans stockage.cpp) : un champ ajouté après coup
  // revient à zéro sur une mémoire écrite par une version antérieure, au lieu
  // de faire échouer la lecture entière et de tout réinitialiser.
  // ------------------------------------------------------------------------
  char alerteJeton[65];  // envoyé en « Authorization: Bearer … »
  // Forme des alertes envoyées à urlAlertes : 0 = JSON (serveur maison, Home
  // Assistant…), 1 = texte lisible avec en-têtes Title/Priority/Tags, ce que
  // lisent ntfy et les services de notification du même genre.
  uint8_t formatAlertes;
  // 3.5 : réseau Wi-Fi de secours, essayé en alternance quand le premier ne
  // répond pas (box changée, répéteur). Vide = aucun.
  char ssid2[33];
  char motDePasse2[65];
};

enum FormatAlertes : uint8_t { ALERTES_JSON = 0, ALERTES_TEXTE = 1 };

// Dernière mise à jour du firmware, telle que le socle s'en souvient d'un
// redémarrage à l'autre : c'est ce que lisent le sujet « sante », le diagnostic
// de l'application et la console. Une image téléchargée passe par
// EN_VALIDATION au premier démarrage, puis VALIDEE ; si elle plante avant, le
// chargeur relance l'ancienne, qui constate le RETOUR_ARRIERE.
enum EtapeMaj : uint8_t {
  MAJ_AUCUNE = 0,
  MAJ_EN_VALIDATION = 1,
  MAJ_VALIDEE = 2,
  MAJ_RETOUR_ARRIERE = 3,
  MAJ_ECHEC = 4
};
struct EtatMaj {
  uint8_t etape;
  char version[16];  // version visée, ou installée
  char detail[80];   // raison d'un échec, date de validation…
};
const char *nomEtapeMaj(uint8_t etape);

namespace Stockage {

void reglagesGlobauxParDefaut(ReglagesGlobaux &g);
// Validation stricte, pour refuser une saisie sans rien modifier — même règle
// que reglagesValides() pour les zones : les contrôles vivent à un seul endroit
// et servent l'interface web, la console et le canal MQTT.
bool globauxValides(const ReglagesGlobaux &g, char *erreur, size_t taille);
// Corrige en place toute valeur aberrante (mémoire abîmée). true si corrigé.
bool assainirGlobaux(ReglagesGlobaux &g);
// Nombre de zones pouvant chauffer en même temps, déduit de l'alimentation.
uint8_t zonesSimultanees(const ReglagesGlobaux &g);
// Décalage de consigne du jour, en °C (négatif). 0 si le cyclage est inactif.
float decalageSaisonnier(const ReglagesGlobaux &g, uint32_t maintenantEpoch);
// Plage des mises à jour automatiques, celle par défaut si elle n'est pas réglée.
void plageMaj(const ReglagesGlobaux &g, uint16_t &debut, uint16_t &fin);
// Vacances en cours à cet instant (heure fiable requise : epoch > 0).
bool vacancesEnCours(const ReglagesGlobaux &g, uint32_t maintenantEpoch);
// Part de l'hiver un jour donné (mois 1-12, jour 1-31) : 0 hors de l'hiver et
// de ses transitions, 1 en plein hiver, entre les deux pendant le passage.
// 0 quand les saisons ne sont pas suivies.
float facteurHiver(const ReglagesGlobaux &g, uint8_t mois, uint8_t jour);
// Une date MMJJ plausible (29 février compris).
bool dateMmjjValide(uint16_t mmjj);

// Mot de passe du point d'accès de secours, propre à chaque socle : avec un
// mot de passe commun, imprimé dans la documentation, n'importe qui à portée
// pouvait rejoindre le réseau de configuration d'un socle neuf et le régler
// avant son propriétaire. Il est tiré une fois, gardé, et affiché sur l'écran
// tant que le point d'accès est ouvert. Alphabet sans caractères ambigus
// (ni i, l, o, 0, 1) : il se recopie sur un téléphone sans hésiter.
const uint8_t LONGUEUR_MDP_AP = 10;
// `alea` fournit des entiers de 32 bits imprévisibles (esp_random sur le socle,
// un générateur amorcé sur PC). Écrit au plus taille - 1 caractères.
void genererMotDePasseAp(char *dest, size_t taille, uint32_t (*alea)());
// Vrai s'il faut en tirer un : absent ou trop court (point d'accès ouvert à
// tous, ou mémoire abîmée), ou resté sur l'ancien mot de passe commun.
bool motDePasseApARenouveler(const char *mdp);

// Relecture tolérante d'une structure persistée. Règle du projet : ces
// structures ne s'agrandissent QUE par la fin. Un firmware plus récent relit
// alors sans peine une mémoire écrite par l'ancien — les champs ajoutés restent
// à zéro, puis reçoivent leur valeur par défaut. Une mémoire écrite par un
// firmware PLUS récent (retour en arrière) n'est lue que sur le préfixe connu.
// `dest` est d'abord mis à zéro. Renvoie le nombre d'octets utiles copiés
// (0 : rien d'exploitable).
size_t relireTolerant(const uint8_t *source, size_t disponible, void *dest, size_t taille);

}  // namespace Stockage

#endif  // REGLAGES_H
