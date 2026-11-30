#include "suivi.h"
#include <stdio.h>
#include <string.h>

namespace Suivi {

namespace {
const uint32_t JOUR_S = 86400UL;

void couper(Reglage &r) {
  r.periodeS = 0;
  r.jours = 0;
  r.jusqua = 0;
}
}  // namespace

bool regler(Reglage &r, long periodeS, long jours, bool heureFiable, uint32_t epoch) {
  if (periodeS < 0 || periodeS > (long)PERIODE_MAX_S) return false;
  if (periodeS == 0) {
    couper(r);
    return true;
  }
  if (jours < 1 || jours > (long)JOURS_MAX) return false;
  r.periodeS = (uint16_t)periodeS;
  r.jours = (uint16_t)jours;
  // Sans heure, la fin se datera à la première heure connue (voir entretenir).
  r.jusqua = heureFiable ? epoch + (uint32_t)jours * JOUR_S : 0;
  return true;
}

bool entretenir(Reglage &r, bool heureFiable, uint32_t epoch) {
  if (!r.periodeS || !heureFiable) return false;
  if (r.jusqua == 0) {
    r.jusqua = epoch + (uint32_t)(r.jours ? r.jours : JOURS_DEFAUT) * JOUR_S;
    return true;
  }
  if (epoch >= r.jusqua) {
    couper(r);
    return true;
  }
  return false;
}

bool assainir(Reglage &r) {
  if (r.periodeS <= PERIODE_MAX_S && r.jours <= JOURS_MAX &&
      (r.periodeS != 0 || (r.jours == 0 && r.jusqua == 0)))
    return false;
  couper(r);
  return true;
}

void corps(const Reglage &r, char *out, size_t taille) {
  if (!out || !taille) return;
  snprintf(out, taille, "\"suivi\":{\"periode\":%u,\"jours\":%u,\"jusqua\":%lu}", (unsigned)r.periodeS,
           (unsigned)r.jours, (unsigned long)r.jusqua);
}

void noterTour(Compteurs &c, uint32_t ms) {
  if (ms > 0xFFFFUL) ms = 0xFFFFUL;
  if (ms > c.boucleMaxMs) c.boucleMaxMs = (uint16_t)ms;
}

void noterLectureInvalide(Compteurs &c, uint8_t z) {
  if (z < NB_ZONES && c.lecturesInvalides[z] < 0xFFFF) c.lecturesInvalides[z]++;
}

void noterRetour(uint16_t &reconnexions, uint32_t &coupeS, uint32_t debutMs, uint32_t maintenantMs) {
  if (reconnexions < 0xFFFF) reconnexions++;
  coupeS += (maintenantMs - debutMs) / 1000UL;  // millis() qui reboucle : la différence reste juste
}

void corpsCompteurs(const Compteurs &c, uint16_t journalPerdu, char *out, size_t taille) {
  if (!out || !taille) return;
  int n = snprintf(
      out, taille,
      "\"cpt\":{\"wifiReco\":%u,\"mqttReco\":%u,\"wifiCoupeS\":%lu,\"mqttCoupeS\":%lu,\"sondes\":[",
      (unsigned)c.wifiReco, (unsigned)c.mqttReco, (unsigned long)c.wifiCoupeS, (unsigned long)c.mqttCoupeS);
  for (uint8_t z = 0; z < NB_ZONES && n > 0 && (size_t)n < taille; z++)
    n += snprintf(out + n, taille - (size_t)n, "%s%u", z ? "," : "", (unsigned)c.lecturesInvalides[z]);
  if (n > 0 && (size_t)n < taille)
    snprintf(out + n, taille - (size_t)n, "],\"boucleMaxMs\":%u,\"journalPerdu\":%u}",
             (unsigned)c.boucleMaxMs, (unsigned)journalPerdu);
}

void fileVider(File &f) {
  f.tete = 0;
  f.n = 0;
}

void fileAjouter(File &f, const char *ligne) {
  if (!ligne) return;
  if (f.prochain == 0) f.prochain = 1;
  if (f.n > FILE_N) f.n = FILE_N;  // mémoire abîmée : on repart d'une file pleine
  if (f.tete >= FILE_N) f.tete = 0;
  if (f.n == FILE_N) {
    f.tete = (uint8_t)((f.tete + 1) % FILE_N);
    f.n--;
    if (f.perdues < 0xFFFF) f.perdues++;
  }
  const uint8_t i = (uint8_t)((f.tete + f.n) % FILE_N);
  snprintf(f.lignes[i], FILE_L, "%s", ligne);
  f.numeros[i] = f.prochain++;
  f.n++;
}

const char *filePremiere(const File &f, uint32_t *numero) {
  if (!f.n || f.tete >= FILE_N) return nullptr;
  if (numero) *numero = f.numeros[f.tete];
  return f.lignes[f.tete];
}

void fileRetirer(File &f) {
  if (!f.n) return;
  f.tete = (uint8_t)((f.tete + 1) % FILE_N);
  f.n--;
}

}  // namespace Suivi
