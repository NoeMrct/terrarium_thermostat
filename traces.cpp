#include "traces.h"
#include <stdio.h>
#include <string.h>

namespace Traces {

namespace {

const char *const NOMS[NB_ETAPES] = { "boucle",
                                      "regulation",
                                      "console serie",
                                      "Wi-Fi",
                                      "page locale",
                                      "connexion MQTT",
                                      "MQTT",
                                      "envoi HTTP",
                                      "verification des mises a jour",
                                      "ecriture d'une mise a jour",
                                      "ecriture en flash",
                                      "ecran",
                                      "taches de fond" };
const char *const CODES[NB_ETAPES] = { "boucle",         "regulation", "console",    "wifi",     "web",
                                       "mqtt-connexion", "mqtt",       "envoi-http", "maj-auto", "maj",
                                       "flash",          "affichage",  "taches" };

// Une heure en dessous de celle-ci n'a jamais été réglée (2023-11-14).
const uint32_t EPOCH_PLAUSIBLE = 1700000000UL;

// Copie bornée, terminée par un zéro.
void copier(char *dst, size_t taille, const char *src) {
  if (!taille) return;
  snprintf(dst, taille, "%s", src ? src : "");
}

// Texte JSON : guillemets, barres obliques inverses et caractères de contrôle
// échappés. Faux si la place manque (la sortie reste terminée).
bool echapper(char *&p, const char *fin, const char *s) {
  for (; s && *s; s++) {
    const unsigned char c = (unsigned char)*s;
    char tmp[8];
    const char *ajout = tmp;
    if (c == '"' || c == '\\') {
      tmp[0] = '\\';
      tmp[1] = (char)c;
      tmp[2] = 0;
    } else if (c < 0x20) {
      snprintf(tmp, sizeof tmp, "\\u%04x", c);
    } else {
      tmp[0] = (char)c;
      tmp[1] = 0;
    }
    const size_t n = strlen(ajout);
    if ((size_t)(fin - p) <= n) return false;
    memcpy(p, ajout, n);
    p += n;
    *p = 0;
  }
  return true;
}

bool ajouter(char *&p, const char *fin, const char *s) {
  const size_t n = strlen(s);
  if ((size_t)(fin - p) <= n) return false;
  memcpy(p, s, n);
  p += n;
  *p = 0;
  return true;
}

}  // namespace

const char *nomEtape(uint8_t etape) { return etape < NB_ETAPES ? NOMS[etape] : "inconnue"; }
const char *codeEtape(uint8_t etape) { return etape < NB_ETAPES ? CODES[etape] : "inconnue"; }

uint32_t somme(const Mouchard &m) {
  // FNV-1a sur tout sauf la magie et la somme elle-même.
  uint32_t h = 2166136261UL;
  const uint32_t mots[4] = { m.marcheS, m.epoch, m.tasMin, (uint32_t)m.etape };
  for (uint32_t v : mots) {
    for (uint8_t i = 0; i < 4; i++) {
      h ^= (v >> (8 * i)) & 0xFF;
      h *= 16777619UL;
    }
  }
  return h;
}

void initialiser(Mouchard &m) {
  memset(&m, 0, sizeof m);
  m.magie = MAGIE;
  m.tasMin = 0xFFFFFFFFUL;
  m.etape = BOUCLE;
  m.somme = somme(m);
}

bool valide(const Mouchard &m) { return m.magie == MAGIE && m.somme == somme(m) && m.etape < NB_ETAPES; }

void entrer(Mouchard &m, uint8_t etape) {
  m.etape = etape < NB_ETAPES ? etape : (uint8_t)BOUCLE;
  m.somme = somme(m);
}

void noterSeconde(Mouchard &m, uint32_t marcheS, uint32_t epoch, uint32_t tasLibre) {
  m.marcheS = marcheS;
  m.epoch = epoch >= EPOCH_PLAUSIBLE ? epoch : 0;
  if (tasLibre && tasLibre < m.tasMin) m.tasMin = tasLibre;
  m.somme = somme(m);
}

void depuisMouchard(Plantage &p, const Mouchard *avant, const char *reset, const char *resume,
                    const char *version) {
  memset(&p, 0, sizeof p);
  if (avant && valide(*avant)) {
    p.epoch = avant->epoch;
    p.marcheS = avant->marcheS;
    p.tasMin = avant->tasMin == 0xFFFFFFFFUL ? 0 : avant->tasMin;
    p.etape = avant->etape;
  } else {
    p.etape = NB_ETAPES;
  }
  copier(p.reset, sizeof p.reset, reset);
  copier(p.resume, sizeof p.resume, resume);
  copier(p.version, sizeof p.version, version);
}

size_t ligneJson(const Plantage &p, char *out, size_t taille) {
  if (!out || !taille) return 0;
  out[0] = 0;
  char *c = out;
  const char *fin = out + taille;
  char nombre[96];
  snprintf(nombre, sizeof nombre, "{\"t\":%lu,\"marche\":%lu,\"tasMin\":%lu,\"etape\":\"",
           (unsigned long)p.epoch, (unsigned long)p.marcheS, (unsigned long)p.tasMin);
  const bool ok = ajouter(c, fin, nombre) && echapper(c, fin, nomEtape(p.etape)) &&
                  ajouter(c, fin, "\",\"code\":\"") && echapper(c, fin, codeEtape(p.etape)) &&
                  ajouter(c, fin, "\",\"reset\":\"") && echapper(c, fin, p.reset) &&
                  ajouter(c, fin, "\",\"resume\":\"") && echapper(c, fin, p.resume) &&
                  ajouter(c, fin, "\",\"version\":\"") && echapper(c, fin, p.version) &&
                  ajouter(c, fin, "\"}");
  if (!ok) {
    out[0] = 0;  // une ligne tronquée ne serait plus du JSON
    return 0;
  }
  return (size_t)(c - out);
}

bool dater(uint32_t dernierSigne, uint32_t demarrage, uint8_t cause, uint32_t minimumS, Coupure &c) {
  if (dernierSigne < EPOCH_PLAUSIBLE || demarrage < EPOCH_PLAUSIBLE) return false;
  if (demarrage <= dernierSigne || demarrage - dernierSigne < minimumS) return false;
  if (cause != COUPURE_ALIMENTATION && cause != COUPURE_CHUTE_TENSION) return false;
  c.de = dernierSigne;
  c.a = demarrage;
  c.cause = cause;
  return true;
}

const char *nomCause(uint8_t cause) {
  return cause == COUPURE_CHUTE_TENSION  ? "chute de tension"
         : cause == COUPURE_ALIMENTATION ? "alimentation"
                                         : "inconnue";
}

size_t corpsCoupure(const Coupure &c, char *out, size_t taille) {
  if (!out || !taille) return 0;
  const int n = snprintf(out, taille, "\"coupure\":{\"de\":%lu,\"a\":%lu,\"dureeS\":%lu,\"cause\":\"%s\"}",
                         (unsigned long)c.de, (unsigned long)c.a, (unsigned long)(c.a - c.de),
                         nomCause(c.cause));
  if (n < 0 || (size_t)n >= taille) {
    out[0] = 0;
    return 0;
  }
  return (size_t)n;
}

}  // namespace Traces
