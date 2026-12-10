/* =============================================================================
   test-suivi.cpp — SUIVI RAPPROCHÉ, SUR PC
   -----------------------------------------------------------------------------
   Compile le vrai ../src/suivi.cpp : réglage et échéance du suivi, compteurs de la
   santé, file des lignes du journal en attente de publication.

       make suivi
   ============================================================================= */

#include "../src/suivi.h"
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
static const uint32_t JOUR = 86400UL;

static void testReglage() {
  printf("\n== Reglage du suivi\n");
  Suivi::Reglage r;
  memset(&r, 0, sizeof r);
  VERIFIE(!Suivi::actif(r), "coupe par defaut");
  VERIFIE(Suivi::regler(r, 5, 35, true, T0) && Suivi::actif(r), "5 s pendant 35 jours : actif");
  VERIFIE(r.periodeS == 5 && r.jours == 35 && r.jusqua == T0 + 35 * JOUR, "fin datee a l'activation");
  VERIFIE(!Suivi::regler(r, -1, 35, true, T0) && r.periodeS == 5, "periode negative refusee, rien ne change");
  VERIFIE(!Suivi::regler(r, 301, 35, true, T0) && r.periodeS == 5, "periode au-dela de 300 s refusee");
  VERIFIE(!Suivi::regler(r, 5, 0, true, T0) && r.jours == 35, "0 jour refuse");
  VERIFIE(!Suivi::regler(r, 5, 401, true, T0) && r.jours == 35, "plus de 400 jours refuse");
  VERIFIE(Suivi::regler(r, 300, 400, true, T0) && r.periodeS == 300 && r.jours == 400,
          "bornes hautes acceptees");
  VERIFIE(Suivi::regler(r, 1, 1, true, T0) && r.periodeS == 1 && r.jusqua == T0 + JOUR,
          "bornes basses acceptees");
  VERIFIE(Suivi::regler(r, 0, 0, true, T0) && !Suivi::actif(r) && r.jusqua == 0 && r.jours == 0,
          "periode 0 : coupe, quels que soient les jours");

  char b[96];
  Suivi::regler(r, 5, 35, true, T0);
  Suivi::corps(r, b, sizeof b);
  VERIFIE(strcmp(b, "\"suivi\":{\"periode\":5,\"jours\":35,\"jusqua\":1767571200}") == 0,
          "corps JSON du reglage");
  Suivi::corps(r, nullptr, 0);  // ne doit rien écrire
  char petit[8] = "xxxxxxx";
  Suivi::corps(r, petit, sizeof petit);
  VERIFIE(petit[sizeof petit - 1] == '\0', "tampon trop petit : tronque et termine");
}

static void testEcheance() {
  printf("\n== Echeance\n");
  Suivi::Reglage r;
  memset(&r, 0, sizeof r);
  VERIFIE(!Suivi::entretenir(r, true, T0), "coupe : rien a entretenir");

  Suivi::regler(r, 5, 35, true, T0);
  VERIFIE(!Suivi::entretenir(r, true, T0 + 34 * JOUR) && Suivi::actif(r),
          "avant l'echeance : rien ne change");
  VERIFIE(!Suivi::entretenir(r, false, T0 + 400 * JOUR) && Suivi::actif(r),
          "sans heure fiable : on ne coupe pas a l'aveugle");
  VERIFIE(Suivi::entretenir(r, true, T0 + 35 * JOUR) && !Suivi::actif(r), "a l'echeance : coupe, et le dit");
  VERIFIE(!Suivi::entretenir(r, true, T0 + 36 * JOUR), "une fois coupe, plus rien");

  // Activé sans heure (premier démarrage sans réseau) : daté dès qu'elle est connue.
  Suivi::regler(r, 10, 30, false, 0);
  VERIFIE(Suivi::actif(r) && r.jusqua == 0, "active sans heure : fin non datee");
  VERIFIE(Suivi::entretenir(r, true, T0) && r.jusqua == T0 + 30 * JOUR, "datee a la premiere heure connue");
  VERIFIE(!Suivi::entretenir(r, true, T0 + JOUR), "puis plus rien jusqu'a l'echeance");
  r.jours = 0;
  r.jusqua = 0;
  VERIFIE(Suivi::entretenir(r, true, T0) && r.jusqua == T0 + Suivi::JOURS_DEFAUT * JOUR,
          "duree absente : celle par defaut");
}

static void testAssainir() {
  printf("\n== Memoire abimee\n");
  Suivi::Reglage r;
  memset(&r, 0, sizeof r);
  VERIFIE(!Suivi::assainir(r), "tout a zero : valide");
  Suivi::regler(r, 5, 35, true, T0);
  VERIFIE(!Suivi::assainir(r) && Suivi::actif(r), "un reglage normal n'est pas touche");
  r.periodeS = 9999;
  VERIFIE(Suivi::assainir(r) && !Suivi::actif(r), "periode aberrante : coupe");
  memset(&r, 0, sizeof r);
  r.jours = 12;
  VERIFIE(Suivi::assainir(r) && r.jours == 0, "coupe mais des jours : remis a zero");
  memset(&r, 0xFF, sizeof r);
  VERIFIE(Suivi::assainir(r) && !Suivi::actif(r) && r.jusqua == 0, "octets a 0xFF : coupe");
}

static void testCompteurs() {
  printf("\n== Compteurs de la sante\n");
  Suivi::Compteurs c;
  memset(&c, 0, sizeof c);
  Suivi::noterTour(c, 12);
  Suivi::noterTour(c, 7);
  VERIFIE(c.boucleMaxMs == 12, "le plus long tour est garde");
  Suivi::noterTour(c, 100000);
  VERIFIE(c.boucleMaxMs == 0xFFFF, "un tour de plus de 65 s sature sans reboucler");

  Suivi::noterLectureInvalide(c, 0);
  Suivi::noterLectureInvalide(c, 0);
  Suivi::noterLectureInvalide(c, NB_ZONES);  // hors bornes : ignoré
  VERIFIE(c.lecturesInvalides[0] == 2 && c.lecturesInvalides[1] == 0, "lectures invalides par zone");
  c.lecturesInvalides[1] = 0xFFFF;
  Suivi::noterLectureInvalide(c, 1);
  VERIFIE(c.lecturesInvalides[1] == 0xFFFF, "le compteur sature");

  Suivi::noterRetour(c.wifiReco, c.wifiCoupeS, 10000, 52000);
  VERIFIE(c.wifiReco == 1 && c.wifiCoupeS == 42, "une coupure Wi-Fi de 42 s");
  Suivi::noterRetour(c.wifiReco, c.wifiCoupeS, 0xFFFFF000UL, 0x00001000UL);  // millis() a rebouclé
  VERIFIE(c.wifiReco == 2 && c.wifiCoupeS == 42 + 8, "la duree reste juste quand millis() reboucle");
  c.mqttReco = 0xFFFF;
  Suivi::noterRetour(c.mqttReco, c.mqttCoupeS, 0, 3000);
  VERIFIE(c.mqttReco == 0xFFFF && c.mqttCoupeS == 3, "les reconnexions saturent, la duree continue");

  char b[200];
  c.boucleMaxMs = 12;
  c.lecturesInvalides[1] = 3;
  c.mqttReco = 4;
  Suivi::corpsCompteurs(c, 5, b, sizeof b);
  VERIFIE(strcmp(b,
                 "\"cpt\":{\"wifiReco\":2,\"mqttReco\":4,\"wifiCoupeS\":50,\"mqttCoupeS\":3,\"sondes\":[2,3],"
                 "\"boucleMaxMs\":12,\"journalPerdu\":5}") == 0,
          "corps JSON des compteurs");
  char petit[24];
  Suivi::corpsCompteurs(c, 0, petit, sizeof petit);
  VERIFIE(strlen(petit) == sizeof petit - 1, "tampon trop petit : tronque sans deborder");
  Suivi::corpsCompteurs(c, 0, nullptr, 0);
}

static void testFile() {
  printf("\n== File du journal\n");
  static Suivi::File f;
  memset(&f, 0, sizeof f);
  uint32_t n = 0;
  VERIFIE(Suivi::filePremiere(f, &n) == nullptr, "vide au depart");
  Suivi::fileRetirer(f);  // sans effet sur une file vide
  Suivi::fileAjouter(f, nullptr);
  VERIFIE(f.n == 0, "une ligne absente n'entre pas");

  Suivi::fileAjouter(f, "premiere");
  Suivi::fileAjouter(f, "deuxieme");
  const char *l = Suivi::filePremiere(f, &n);
  VERIFIE(l && strcmp(l, "premiere") == 0 && n == 1, "premiere entree, premiere sortie, numerotee depuis 1");
  Suivi::fileRetirer(f);
  l = Suivi::filePremiere(f, &n);
  VERIFIE(l && strcmp(l, "deuxieme") == 0 && n == 2, "puis la suivante");
  VERIFIE(Suivi::filePremiere(f, nullptr) != nullptr, "le numero est facultatif");
  Suivi::fileRetirer(f);
  VERIFIE(Suivi::filePremiere(f, &n) == nullptr && f.perdues == 0, "vide a nouveau, rien de perdu");

  // Débordement : MQTT coupé longtemps, la file garde les plus récentes.
  char ligne[32];
  for (unsigned i = 0; i < Suivi::FILE_N + 5u; i++) {
    snprintf(ligne, sizeof ligne, "ligne %u", i);
    Suivi::fileAjouter(f, ligne);
  }
  l = Suivi::filePremiere(f, &n);
  VERIFIE(f.n == Suivi::FILE_N && f.perdues == 5, "pleine : les cinq plus anciennes sont comptees perdues");
  VERIFIE(l && strcmp(l, "ligne 5") == 0 && n == 3 + 5,
          "la tete est la plus ancienne gardee, son numero suit");
  unsigned sorties = 0;
  uint32_t dernier = 0;
  bool croissant = true;
  while ((l = Suivi::filePremiere(f, &n)) != nullptr) {
    if (n <= dernier) croissant = false;
    dernier = n;
    sorties++;
    Suivi::fileRetirer(f);
  }
  VERIFIE(sorties == Suivi::FILE_N && croissant && dernier == 2 + Suivi::FILE_N + 5,
          "numeros croissants, sans trou");

  // Ligne trop longue : coupée à la taille d'une case, toujours terminée.
  char longue[400];
  memset(longue, 'x', sizeof longue - 1);
  longue[sizeof longue - 1] = '\0';
  Suivi::fileAjouter(f, longue);
  l = Suivi::filePremiere(f, &n);
  VERIFIE(l && strlen(l) == Suivi::FILE_L - 1, "ligne trop longue : tronquee");

  Suivi::fileVider(f);
  VERIFIE(Suivi::filePremiere(f, &n) == nullptr && f.perdues == 5 && f.prochain == dernier + 2,
          "vider garde la numerotation et le compte des pertes");

  // Mémoire abîmée : indices hors bornes, la file se remet d'aplomb.
  f.tete = 200;
  f.n = 250;
  f.prochain = 0;
  VERIFIE(Suivi::filePremiere(f, &n) == nullptr, "tete hors bornes : rien a lire");
  Suivi::fileAjouter(f, "apres");
  VERIFIE(f.n == Suivi::FILE_N && f.tete < Suivi::FILE_N && f.prochain == 2,
          "indices hors bornes : remis d'aplomb");
}

int main() {
  printf("=== Suivi rapproche ===\n");
  testReglage();
  testEcheance();
  testAssainir();
  testCompteurs();
  testFile();
  printf("\n=== %s (%d echec%s) ===\n", echecs ? "DES TESTS ONT ECHOUE" : "TOUS LES TESTS PASSENT", echecs,
         echecs > 1 ? "s" : "");
  return echecs ? 1 : 0;
}
