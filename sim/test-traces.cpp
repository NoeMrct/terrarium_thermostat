/* =============================================================================
   test-traces.cpp — CE QUI RESTE APRÈS UN ARRÊT, SUR PC
   -----------------------------------------------------------------------------
   Compile le vrai ../src/traces.cpp : mouchard en mémoire RTC (étape, durée de
   marche, heure, mémoire la plus basse, mémoire abîmée reconnue), ligne JSON
   d'un plantage (échappement, place qui manque), coupure de courant datée.

       make traces
   ============================================================================= */

#include "../src/traces.h"
#include <stdio.h>
#include <string.h>

static int echecs = 0;

#define VERIFIE(cond, quoi)                                 \
  do {                                                      \
    const bool ok_ = (cond);                                \
    printf("   %s %s\n", ok_ ? "[ OK ]" : "[ECHEC]", quoi); \
    if (!ok_) echecs++;                                     \
  } while (0)

static const uint32_t T0 = 1764547200UL;  // 2025-12-01 00:00:00 UTC

static void testMouchard() {
  printf("\n== Mouchard (memoire RTC)\n");
  Traces::Mouchard m;
  memset(&m, 0xA5, sizeof m);
  VERIFIE(!Traces::valide(m), "memoire RTC au hasard (apres une coupure) : illisible");
  Traces::initialiser(m);
  VERIFIE(Traces::valide(m) && m.etape == Traces::BOUCLE && m.marcheS == 0,
          "initialise : valide, etape boucle");
  Traces::entrer(m, Traces::MQTT_CONNEXION);
  Traces::noterSeconde(m, 7380, T0, 151000);
  Traces::noterSeconde(m, 7381, T0 + 1, 118000);
  Traces::noterSeconde(m, 7382, T0 + 2, 160000);
  VERIFIE(Traces::valide(m) && m.etape == Traces::MQTT_CONNEXION, "etape gardee, toujours valide");
  VERIFIE(m.marcheS == 7382 && m.epoch == T0 + 2 && m.tasMin == 118000,
          "derniere seconde, plus petite memoire libre");
  Traces::noterSeconde(m, 7383, 5, 160000);
  VERIFIE(m.epoch == 0 && Traces::valide(m), "heure non reglee : notee inconnue");
  Traces::Mouchard abime = m;
  abime.marcheS ^= 1;
  VERIFIE(!Traces::valide(abime), "un bit change : la somme le voit");
  abime = m;
  abime.etape = Traces::NB_ETAPES + 3;
  VERIFIE(!Traces::valide(abime), "etape hors bornes : refusee");
  Traces::entrer(m, 250);
  VERIFIE(m.etape == Traces::BOUCLE && Traces::valide(m), "entrer une etape inconnue : retour a la boucle");
  VERIFIE(!strcmp(Traces::nomEtape(Traces::MQTT_CONNEXION), "connexion MQTT") &&
              !strcmp(Traces::codeEtape(Traces::MQTT_CONNEXION), "mqtt-connexion"),
          "noms lisibles et codes");
  VERIFIE(
      !strcmp(Traces::nomEtape(200), "inconnue") && !strcmp(Traces::codeEtape(Traces::NB_ETAPES), "inconnue"),
      "hors bornes : inconnue");
  bool tous = true;
  for (uint8_t e = 0; e < Traces::NB_ETAPES; e++)
    if (!Traces::nomEtape(e)[0] || !Traces::codeEtape(e)[0] || strchr(Traces::codeEtape(e), ' '))
      tous = false;
  VERIFIE(tous, "chaque etape a un nom, et un code sans espace");
}

static void testPlantage() {
  printf("\n== Plantages (une ligne JSON chacun)\n");
  Traces::Mouchard m;
  Traces::initialiser(m);
  Traces::entrer(m, Traces::MQTT_CONNEXION);
  Traces::noterSeconde(m, 7380, T0, 118000);
  Traces::Plantage p;
  Traces::depuisMouchard(p, &m, "WATCHDOG de tache",
                         "tache loopTask PC 0x400d1234 cause 0 pile 0x400d1234 0x400d5678", "3.6.0");
  char ligne[512];
  const size_t n = Traces::ligneJson(p, ligne, sizeof ligne);
  VERIFIE(n > 0 && n == strlen(ligne), "ligne ecrite");
  VERIFIE(!strcmp(ligne,
                  "{\"t\":1764547200,\"marche\":7380,\"tasMin\":118000,\"etape\":\"connexion "
                  "MQTT\",\"code\":\"mqtt-connexion\","
                  "\"reset\":\"WATCHDOG de tache\",\"resume\":\"tache loopTask PC 0x400d1234 cause 0 pile "
                  "0x400d1234 0x400d5678\","
                  "\"version\":\"3.6.0\"}"),
          "contenu exact");
  Traces::depuisMouchard(p, nullptr, "PANIQUE \"logicielle\"\n", "a\\b", "3.6.0");
  Traces::ligneJson(p, ligne, sizeof ligne);
  VERIFIE(strstr(ligne, "\"etape\":\"inconnue\"") && strstr(ligne, "\"t\":0,\"marche\":0"),
          "sans mouchard : etape inconnue, heure inconnue");
  VERIFIE(strstr(ligne, "PANIQUE \\\"logicielle\\\"\\u000a") && strstr(ligne, "\"resume\":\"a\\\\b\""),
          "guillemets, retour a la ligne et barre echappes");
  Traces::Mouchard illisible;
  memset(&illisible, 0x5A, sizeof illisible);
  Traces::depuisMouchard(p, &illisible, "WATCHDOG", "", "3.6.0");
  VERIFIE(p.etape == Traces::NB_ETAPES && p.marcheS == 0, "mouchard illisible : rien n'en est repris");
  char petit[40];
  VERIFIE(Traces::ligneJson(p, petit, sizeof petit) == 0 && petit[0] == 0,
          "place qui manque : rien plutot qu'une ligne tronquee");
  char longue[200];
  memset(longue, 'x', sizeof longue - 1);
  longue[sizeof longue - 1] = 0;
  Traces::depuisMouchard(p, &m, longue, longue, longue);
  VERIFIE(strlen(p.reset) == sizeof p.reset - 1 && strlen(p.resume) == sizeof p.resume - 1 &&
              strlen(p.version) == sizeof p.version - 1,
          "textes trop longs : coupes a leur place");
}

static void testCoupure() {
  printf("\n== Coupure de courant\n");
  Traces::Coupure c;
  VERIFIE(Traces::dater(T0, T0 + 3600, Traces::COUPURE_ALIMENTATION, 60, c) && c.de == T0 && c.a == T0 + 3600,
          "une heure sans courant : datee");
  char corps[160];
  Traces::corpsCoupure(c, corps, sizeof corps);
  VERIFIE(
      !strcmp(corps,
              "\"coupure\":{\"de\":1764547200,\"a\":1764550800,\"dureeS\":3600,\"cause\":\"alimentation\"}"),
      "corps de la sante");
  VERIFIE(Traces::dater(T0, T0 + 90, Traces::COUPURE_CHUTE_TENSION, 60, c) &&
              !strcmp(Traces::nomCause(c.cause), "chute de tension"),
          "chute de tension");
  VERIFIE(!Traces::dater(T0, T0 + 30, Traces::COUPURE_ALIMENTATION, 60, c),
          "trente secondes : un debranchement, pas une coupure");
  VERIFIE(!Traces::dater(T0 + 10, T0, Traces::COUPURE_ALIMENTATION, 0, c),
          "demarrage avant le dernier signe : incoherent");
  VERIFIE(!Traces::dater(0, T0, Traces::COUPURE_ALIMENTATION, 0, c), "dernier signe sans heure : rien");
  VERIFIE(!Traces::dater(T0, 1000, Traces::COUPURE_ALIMENTATION, 0, c), "demarrage sans heure : rien");
  VERIFIE(!Traces::dater(T0, T0 + 600, 7, 0, c), "cause inconnue : rien");
  char petit[20];
  VERIFIE(Traces::corpsCoupure(c, petit, sizeof petit) == 0 && petit[0] == 0, "place qui manque : rien");
}

int main() {
  testMouchard();
  testPlantage();
  testCoupure();
  printf("\n=== TRACES : %s (%d echec(s)) ===\n", echecs ? "ECHEC" : "OK", echecs);
  return echecs ? 1 : 0;
}
