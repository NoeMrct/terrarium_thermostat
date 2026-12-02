/* =============================================================================
   suivi.h — SUIVI RAPPROCHÉ (prototypes, bêta-test)
   -----------------------------------------------------------------------------
   Pour juger un socle sur un mois, il faut tout voir. Quand on le lui demande
   (action « suivi » du canal de commande, commande `suivi` de la console), le
   socle publie en plus de son trafic habituel :
     - un relevé complet toutes les N secondes sur <base>/suivi : mesure brute
       et corrigée, consigne, demande, charge, tapis alimenté, intégrale, point
       de fonctionnement, mémoire, signal, plus long tour de boucle ;
     - chaque ligne du journal, numérotée, sur <base>/journal — gardée en file
       tant que MQTT est coupé, pour que rien ne manque à la reconnexion ;
     - chaque alerte, telle qu'elle part, sur <base>/alerte.
   Suivi ou non, « sante » porte des compteurs depuis le démarrage : reconnexions
   Wi-Fi et MQTT, secondes passées sans réseau, lectures de sonde invalides,
   plus long tour de boucle.

   Le suivi se coupe seul à son échéance : il n'a pas vocation à rester en
   service chez un client. Rien ici ne dépend d'Arduino : les règles se
   vérifient sur PC (sim/test-suivi.cpp).
   ============================================================================= */
#ifndef SUIVI_H
#define SUIVI_H

#include <stdint.h>
#include <stddef.h>
#include "controle.h"  // NB_ZONES

namespace Suivi {

const uint16_t PERIODE_MAX_S = 300;
const uint16_t JOURS_MAX = 400;
const uint16_t JOURS_DEFAUT = 35;  // un mois d'essai, et quelques jours de marge

// Persisté tel quel (NVS, clé « suivi ») : tout ajout se fait en fin de structure.
struct Reglage {
  uint16_t periodeS;  // secondes entre deux relevés ; 0 : suivi coupé
  uint16_t jours;     // durée demandée
  uint32_t jusqua;    // epoch de fin ; 0 tant que l'heure n'était pas connue
};

inline bool actif(const Reglage &r) { return r.periodeS != 0; }

// Applique une demande : periodeS de 1 à PERIODE_MAX_S avec jours de 1 à
// JOURS_MAX, ou periodeS = 0 pour couper. Faux hors bornes, sans rien changer.
bool regler(Reglage &r, long periodeS, long jours, bool heureFiable, uint32_t epoch);

// À appeler de temps en temps : date la fin d'un suivi lancé sans heure, coupe
// un suivi échu. Vrai si `r` a changé (à persister). Sans heure fiable, rien
// ne bouge : on ne sait pas si l'échéance est passée.
bool entretenir(Reglage &r, bool heureFiable, uint32_t epoch);

// Remet à zéro un réglage relu d'une mémoire abîmée. Vrai si corrigé.
bool assainir(Reglage &r);

// "suivi":{"periode":5,"jours":35,"jusqua":1764547200}
void corps(const Reglage &r, char *out, size_t taille);

// Compteurs depuis le démarrage.
struct Compteurs {
  uint16_t wifiReco;    // reconnexions Wi-Fi (la première connexion ne compte pas)
  uint16_t mqttReco;    // reconnexions MQTT
  uint32_t wifiCoupeS;  // secondes passées sans Wi-Fi, coupures terminées
  uint32_t mqttCoupeS;  // secondes passées sans MQTT, coupures terminées
  uint16_t lecturesInvalides[NB_ZONES];
  uint16_t boucleMaxMs;  // plus long tour de boucle depuis la dernière santé publiée
};

void noterTour(Compteurs &c, uint32_t ms);
void noterLectureInvalide(Compteurs &c, uint8_t z);
// Fin d'une coupure commencée à debutMs : une reconnexion de plus, et sa durée.
void noterRetour(uint16_t &reconnexions, uint32_t &coupeS, uint32_t debutMs, uint32_t maintenantMs);

// "cpt":{"wifiReco":1,"mqttReco":2,"wifiCoupeS":40,"mqttCoupeS":55,"sondes":[0,0],"boucleMaxMs":12,"journalPerdu":0}
void corpsCompteurs(const Compteurs &c, uint16_t journalPerdu, char *out, size_t taille);

// File des lignes du journal à publier. Pleine, elle sacrifie la plus ancienne
// et le compte : le serveur voit le trou dans les numéros, et « journalPerdu »
// dans la santé dit combien de lignes ne sont restées que dans la flash.
// 48 lignes (9 Ko) : plusieurs heures de journal ordinaire sans réseau.
const uint8_t FILE_N = 48;
const size_t FILE_L = 192;
struct File {
  char lignes[FILE_N][FILE_L];
  uint32_t numeros[FILE_N];
  uint8_t tete;
  uint8_t n;
  uint32_t prochain;  // numéro de la prochaine ligne, depuis le démarrage (commence à 1)
  uint16_t perdues;
};

void fileVider(File &f);  // garde la numérotation et le compte des pertes
void fileAjouter(File &f, const char *ligne);
const char *filePremiere(const File &f, uint32_t *numero);  // nullptr : file vide
void fileRetirer(File &f);

}  // namespace Suivi

#endif  // SUIVI_H
