/* =============================================================================
   traces.h — CE QUI RESTE APRÈS UN ARRÊT
   -----------------------------------------------------------------------------
   Trois traces, pour comprendre un arrêt sans brancher de câble :

     - le MOUCHARD : l'étape où en est la boucle (connexion MQTT, envoi HTTP,
       mise à jour, page web…), la durée de marche, l'heure et la mémoire la
       plus basse, tenus à jour dans la mémoire RTC. Elle survit à un
       watchdog, à une panique ou à un redémarrage demandé, pas à une coupure
       de courant : après un plantage, on sait ce que faisait le socle ;
     - les PLANTAGES : les cinq derniers, gardés en flash, une ligne JSON
       chacun : heure du dernier signe de vie, durée de marche, étape, cause
       du redémarrage, résumé du coredump, version ;
     - la COUPURE DE COURANT : du dernier signe de vie (point d'historique à
       la minute, ou heure sauvegardée) au démarrage, datée dès que l'heure
       revient, avec sa cause (alimentation coupée, chute de tension).

   Rien ici ne dépend d'Arduino : les règles se vérifient sur PC
   (sim/test-traces.cpp). Le firmware y branche esp_reset_reason(), la
   mémoire RTC et LittleFS.
   ============================================================================= */
#ifndef TRACES_H
#define TRACES_H

#include <stdint.h>
#include <stddef.h>

namespace Traces {

// Les étapes de la boucle. On n'en ajoute qu'à la fin : le numéro est gardé
// en mémoire RTC d'un firmware à l'autre (une mise à jour redémarre).
enum Etape : uint8_t {
  BOUCLE = 0,      // entre deux étapes
  REGULATION,      // mesures, consignes, sorties
  CONSOLE,         // console série
  WIFI,            // connexion, reconnexion Wi-Fi
  WEB,             // page locale et son API
  MQTT_CONNEXION,  // DNS, TCP, TLS, réponse du broker
  MQTT,            // réception et publications
  ENVOI_HTTP,      // alertes vers un serveur (ntfy, webhook)
  MAJ_AUTO,        // vérification des mises à jour
  MAJ,             // écriture d'une image
  FLASH,           // historique, réglages, journal
  AFFICHAGE,       // écran
  TACHES,          // rapport, résumé du jour, mémoire
  NB_ETAPES
};

// « connexion MQTT »… ; « inconnue » hors bornes.
const char *nomEtape(uint8_t etape);
// Nom court, sans espace : « mqtt-connexion »…, pour les machines.
const char *codeEtape(uint8_t etape);

const uint32_t MAGIE = 0x7E77A5C1UL;

// En mémoire RTC (RTC_NOINIT_ATTR) : tout changement de cette structure
// change aussi MAGIE, pour ne pas relire l'ancienne comme la nouvelle.
struct Mouchard {
  uint32_t magie;
  uint32_t marcheS;  // durée de marche à la dernière mise à jour
  uint32_t epoch;    // heure à la dernière mise à jour, 0 : inconnue
  uint32_t tasMin;   // plus petite mémoire libre vue depuis le démarrage
  uint32_t somme;    // contrôle de tout le reste
  uint8_t etape;
  uint8_t reserve[3];
};

uint32_t somme(const Mouchard &m);
void initialiser(Mouchard &m);
// Vrai si la mémoire RTC porte un mouchard écrit par ce firmware (magie et
// somme) : après une coupure, elle contient n'importe quoi.
bool valide(const Mouchard &m);
void entrer(Mouchard &m, uint8_t etape);
// Chaque seconde : durée de marche, heure, mémoire libre (le minimum est gardé).
void noterSeconde(Mouchard &m, uint32_t marcheS, uint32_t epoch, uint32_t tasLibre);

// Un plantage tel qu'il est gardé.
struct Plantage {
  uint32_t epoch;    // dernier signe de vie avant le plantage, 0 : inconnu
  uint32_t marcheS;  // durée de marche au plantage, à la seconde près
  uint32_t tasMin;   // mémoire libre la plus basse avant le plantage
  uint8_t etape;     // NB_ETAPES : inconnue (mouchard illisible)
  char reset[32];    // « WATCHDOG de tache »…
  char resume[160];  // résumé du coredump, ou vide
  char version[16];  // version du firmware qui a planté
};

// Remplit un plantage depuis le mouchard d'avant le redémarrage (ou sans lui).
void depuisMouchard(Plantage &p, const Mouchard *avant, const char *reset, const char *resume,
                    const char *version);
// {"t":1764547200,"marche":7380,"tasMin":118000,"etape":"connexion MQTT",
//  "code":"mqtt-connexion","reset":"WATCHDOG de tache","resume":"tache …","version":"3.6.0"}
size_t ligneJson(const Plantage &p, char *out, size_t taille);

const uint8_t PLANTAGES_GARDES = 5;

enum CauseCoupure : uint8_t { COUPURE_ALIMENTATION = 1, COUPURE_CHUTE_TENSION = 2 };

struct Coupure {
  uint32_t de;    // dernier signe de vie
  uint32_t a;     // démarrage
  uint8_t cause;  // CauseCoupure
};

// Le dernier signe de vie (point d'historique ou heure sauvegardée, le plus
// récent des deux) et l'heure du démarrage : une coupure crédible (heures
// plausibles, dans l'ordre, d'au moins minimumS) remplit c. Faux sinon.
bool dater(uint32_t dernierSigne, uint32_t demarrage, uint8_t cause, uint32_t minimumS, Coupure &c);
const char *nomCause(uint8_t cause);
// "coupure":{"de":…,"a":…,"dureeS":…,"cause":"alimentation"}
size_t corpsCoupure(const Coupure &c, char *out, size_t taille);

}  // namespace Traces

#endif  // TRACES_H
