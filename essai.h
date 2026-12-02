/* essai.h — mise en service : essai de chauffe guidé d'une zone, et
   calibration des sondes posées côte à côte. */
#ifndef ESSAI_H
#define ESSAI_H

#include "config.h"

namespace Essai {

// La zone chauffe seule, à pleine puissance, 10 min au plus (sécurités
// actives). Verdict dès que sa sonde gagne ESSAI_HAUSSE °C — ou qu'une autre
// sonde monte à sa place (sondes inversées), ou que rien ne bouge.
static const uint32_t ESSAI_MS = 600000;
static const float ESSAI_HAUSSE = 0.5f;
// Sur le banc de l'atelier (« banc »), l'essai ne regarde pas le programme
// jour et nuit : la consigne de nuit d'une zone fraîche est sous la température
// d'un atelier tiède, et l'essai y était refusé le soir. Il est alors borné par
// sa propre hausse, BANC_HAUSSE_MAX au-dessus du départ. Dans les deux cas,
// il s'arrête à la coupure de la zone moins ESSAI_MARGE_COUPURE.
static const float BANC_HAUSSE_MAX = 5.0f;
static const float ESSAI_MARGE_COUPURE = 3.0f;
bool lancer(uint8_t zone, char *message, size_t taille, bool banc = false);
void annuler();
void suivre(uint32_t maintenant);  // après chaque lecture des sondes
int8_t zoneEnCours();              // -1 : aucun essai
uint16_t restantS();
const char *dernierResultat();

// Le dernier essai conclu, en nombres : l'atelier juge la pente de chauffe et
// compare les socles d'un lot sans relire une phrase.
enum Verdict : uint8_t { V_AUCUN = 0, V_OK, V_ECHEC, V_INVERSEES, V_ARRETE, V_DEFAUT, V_ANNULE };
struct Bilan {
  uint8_t zone;     // 1 à NB_ZONES ; 0 : aucun essai conclu depuis le démarrage
  uint8_t verdict;  // Verdict
  bool banc;
  float depart;       // température de la zone au lancement
  float hausse;       // ce que sa sonde a pris
  float autre;        // plus forte hausse d'une autre sonde
  uint16_t secondes;  // durée jusqu'au verdict
};
const Bilan &bilan();
const char *nomVerdict(
    uint8_t verdict);  // "ok", "echec", "inversees", "arrete", "defaut", "annule" ; "" : aucun
// "bilan":{"zone":1,"verdict":"ok","banc":true,"depart":24.10,"hausse":0.62,"autre":0.05,"secondes":65,"pente":0.57}
// (pente en °C par minute) ; rien tant qu'aucun essai n'a conclu.
void corpsBilan(char *out, size_t taille);

// Sondes côte à côte depuis quelques minutes : les zones 2 et suivantes sont
// alignées sur la zone 1 (décalage de calibration enregistré).
bool calibrer(char *message, size_t taille);

}  // namespace Essai

#endif  // ESSAI_H
