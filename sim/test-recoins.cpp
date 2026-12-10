/* =============================================================================
   test-recoins.cpp — LES RECOINS DES MODULES DU FIRMWARE, SUR PC
   -----------------------------------------------------------------------------
   Ce que les bancs de chaque module ne visitent pas : les gardes (pointeur nul,
   taille nulle, tampon trop court), les valeurs hors bornes de chaque réglage,
   les données abîmées (mémoire RTC, bus 1-Wire), chaque raison d'un refus. Avec
   les autres bancs, chaque ligne, chaque fonction et chaque condition (vraie et
   fausse) des modules compilés ici est exécutée (make couverture).

       make recoins
   ============================================================================= */

#include "../src/anneau.h"
#include "../src/controle.h"
#include "../src/format.h"
#include "../src/liaisons.h"
#include "../src/qr.h"
#include "../src/reglages.h"
#include "../src/majauto.h"
#include "../src/signature.h"
#include "../src/soleil.h"
#include "../src/suivi.h"
#include "../src/traces.h"
#include <functional>
#include <math.h>
#include <stdio.h>
#include <string.h>

static int echecs = 0;

#define VERIFIE(cond, quoi)                                 \
  do {                                                      \
    const bool ok_ = (cond);                                \
    printf("   %s %s\n", ok_ ? "[ OK ]" : "[ECHEC]", quoi); \
    if (!ok_) echecs++;                                     \
  } while (0)

// ---------------------------------------------------------------- anneau
// Un anneau de 8 emplacements dont la lecture peut échouer à un emplacement donné.
struct Disque {
  uint32_t seq[8];
  int panne;  // emplacement illisible, -1 : aucun
};
static bool lireDisque(uint32_t e, uint32_t &seq, void *c) {
  Disque *d = static_cast<Disque *>(c);
  if ((int)e == d->panne) return false;
  seq = d->seq[e];
  return true;
}

static void testAnneau() {
  printf("\n== Anneau : gardes et lectures ratées\n");
  Disque d = { { 9, 10, 11, 4, 5, 6, 7, 8 }, -1 };
  VERIFIE(anneauRupture(0, lireDisque, &d) == 0, "capacite nulle : 0");
  VERIFIE(anneauRupture(8, nullptr, &d) == 0, "sans lecteur : 0");
  VERIFIE(anneauRupture(8, lireDisque, &d) == 3, "la rupture est trouvee (11 puis 4)");
  d.panne = 7;
  VERIFIE(anneauRupture(8, lireDisque, &d) == 0, "dernier emplacement illisible : 0");
  d.panne = 3;
  VERIFIE(anneauRupture(8, lireDisque, &d) == 0, "emplacement du milieu illisible : 0");
  d.panne = -1;
  Anneau a;
  anneauReconstruire(a, 8, 20, lireDisque, &d);
  VERIFIE(a.remplis == 8 && a.index == 3 && a.seq == 12,
          "plus d'enregistres que de places : plein, rupture lue");
  anneauReconstruire(a, 8, 3, nullptr, &d);
  VERIFIE(a.remplis == 3 && a.seq == 1, "sans lecteur : la numerotation repart de 1");
  anneauReconstruire(a, 0, 3, lireDisque, &d);
  VERIFIE(anneauEmplacementEcriture(a) == 0, "capacite nulle : on ecrit en 0");
  anneauAvancer(a);
  VERIFIE(a.index == 0 && a.remplis == 0, "capacite nulle : avancer ne fait rien");
}

// ---------------------------------------------------------------- format
static void testFormat() {
  printf("\n== Format : gardes, caractere DEL, minutes a trois chiffres\n");
  char b[16];
  VERIFIE(formatEchapperJson("a", nullptr, 4) == 0, "sans tampon : 0");
  VERIFIE(formatEchapperJson("a", b, 0) == 0, "taille nulle : 0");
  VERIFIE(formatEchapperJson("a\x7f"
                             "b",
                             b, sizeof b) == 3 &&
              strcmp(b, "a b") == 0,
          "DEL devient une espace");
  VERIFIE(!formatHHMM(60, nullptr, 8) && !formatHHMM(60, b, 5), "sans tampon ou trop court : refuse");
  uint16_t m = 0;
  VERIFIE(!formatParseHHMM("08:000", m), "minutes a trois chiffres : refuse");
}

// ---------------------------------------------------------------- QR
static void testQr() {
  printf("\n== QR : texte court (bourrage), second caractere interdit\n");
  static uint8_t modules[QR_MODULES * QR_MODULES];
  VERIFIE(qrEncoder("AB", modules), "deux caracteres : accepte, le reste est bourre");
  VERIFIE(!qrEncoder("Ab", modules), "second caractere d'une paire interdit : refuse");
}

// ---------------------------------------------------------------- soleil, signature
static void testSoleilSignature() {
  printf("\n== Soleil et signature : entrees invalides\n");
  int16_t lever = 0, coucher = 0;
  VERIFIE(!Soleil::horairesUtc(172, NAN, 2.35f, lever, coucher), "latitude inconnue : refuse");
  VERIFIE(!Soleil::horairesUtc(172, 48.85f, NAN, lever, coucher), "longitude inconnue : refuse");
  const char *sig = "0000000000000000000000000000000000000000000000000000000000000000";
  VERIFIE(!Signature::verifier(nullptr, "m", 1, sig), "sans cle : refuse");
  VERIFIE(!Signature::verifier("cle", nullptr, 1, sig), "sans message : refuse");
  VERIFIE(!Signature::verifier("cle", "m", 1, nullptr), "sans signature : refuse");
}

// ---------------------------------------------------------------- suivi
static void testSuivi() {
  printf("\n== Suivi : reglage abime, tampons courts, pertes saturees\n");
  Suivi::Reglage r;
  memset(&r, 0, sizeof r);
  r.jours = 500;
  VERIFIE(Suivi::assainir(r) && r.jours == 0, "trop de jours : coupe");
  memset(&r, 0, sizeof r);
  r.jusqua = 12345;
  VERIFIE(Suivi::assainir(r) && r.jusqua == 0, "coupe mais une echeance : remis a zero");
  char b[24];
  Suivi::corps(r, b, 0);
  Suivi::Compteurs c;
  memset(&c, 0, sizeof c);
  Suivi::corpsCompteurs(c, 0, b, 0);
  Suivi::corpsCompteurs(c, 0, b, 10);
  VERIFIE(strlen(b) == 9, "compteurs dans un tampon trop court : tronques, termines");
  char g[200];
  Suivi::corpsCompteurs(c, 0, g, sizeof g);
  const size_t prefixe = (size_t)(strchr(g, '[') - g) + 1;
  Suivi::corpsCompteurs(c, 0, g, prefixe + 1);
  VERIFIE(strlen(g) == prefixe,
          "place pour l'entete seulement : les sondes s'arretent, la fin ne s'ecrit pas");
  static Suivi::File f;
  memset(&f, 0, sizeof f);
  for (uint32_t i = 0; i < 0xFFFFUL + Suivi::FILE_N + 2; i++) Suivi::fileAjouter(f, "ligne");
  VERIFIE(f.perdues == 0xFFFF && f.n == Suivi::FILE_N, "pertes comptees jusqu'a 65535, pas au-dela");
}

// ---------------------------------------------------------------- liaisons
static void testLiaisons() {
  printf("\n== Liaisons : sonde lue deux fois, sonde nulle, rien d'orphelin, manipulation\n");
  const uint8_t A[8] = { 0x28, 1, 2, 3, 4, 5, 6, 7 }, B[8] = { 0x28, 9, 9, 9, 9, 9, 9, 9 }, NUL[8] = { 0 };
  uint8_t liees[NB_ZONES][8];
  memset(liees, 0, sizeof liees);
  uint8_t presentes[3][8];
  memcpy(presentes[0], A, 8);
  memcpy(presentes[1], A, 8);  // la même sonde lue deux fois sur le bus
  VERIFIE(Liaisons::lierAutomatiquement(liees, presentes, 2) == 1 && Liaisons::romNulle(liees[1]),
          "premier demarrage, la meme sonde deux fois : une seule zone liee");
  memcpy(presentes[0], NUL, 8);
  memcpy(presentes[1], B, 8);
  memset(liees, 0, sizeof liees);
  VERIFIE(Liaisons::lierAutomatiquement(liees, presentes, 2) == 2 && Liaisons::memeRom(liees[1], B),
          "premier demarrage, une lecture nulle : ignoree");
  memset(liees, 0, sizeof liees);
  memcpy(liees[0], A, 8);
  memcpy(presentes[0], NUL, 8);
  memcpy(presentes[1], A, 8);
  memcpy(presentes[2], B, 8);
  VERIFIE(Liaisons::lierAutomatiquement(liees, presentes, 3) == 2 && Liaisons::memeRom(liees[1], B),
          "une zone libre : la lecture nulle ignoree, l'orpheline liee");
  memset(liees, 0, sizeof liees);
  memcpy(liees[0], A, 8);
  VERIFIE(Liaisons::lierAutomatiquement(liees, presentes + 1, 1) == 0,
          "une zone libre, aucune orpheline : rien");
  const float avant[3] = { 25.0f, NAN, 25.0f }, apres[3] = { 30.0f, 27.0f, 25.5f };
  VERIFIE(Liaisons::sondeManipulee(avant, apres, 3) == 0, "la plus rechauffee l'emporte sur la seconde");
  const float nan2[2] = { NAN, NAN };
  VERIFIE(Liaisons::sondeManipulee(nan2, nan2, 2) == -1, "aucune mesure : personne");
  uint8_t rom[8];
  VERIFIE(!Liaisons::romDepuisTexte("28FF64!F8B2C0155", rom), "caractere sous '0' : refuse");
  VERIFIE(!Liaisons::romDepuisTexte("28FF64:F8B2C0155", rom), "caractere entre '9' et 'A' : refuse");
  VERIFIE(!Liaisons::romDepuisTexte("28ff64gf8b2c0155", rom), "caractere apres 'f' : refuse");
}

// ---------------------------------------------------------------- traces
static void testTraces() {
  printf("\n== Traces : memoire abimee, champs absents, chaque manque de place\n");
  Traces::Mouchard m;
  Traces::initialiser(m);
  m.etape = 200;
  m.somme = Traces::somme(m);
  VERIFIE(!Traces::valide(m), "etape inconnue (memoire abimee) : invalide");
  Traces::initialiser(m);
  Traces::noterSeconde(m, 10, 1764547200UL, 0);
  VERIFIE(m.tasMin == 0xFFFFFFFFUL, "memoire libre inconnue (0) : le minimum ne bouge pas");
  Traces::Plantage p;
  Traces::initialiser(m);
  Traces::depuisMouchard(p, &m, nullptr, nullptr, nullptr);
  VERIFIE(p.tasMin == 0 && p.reset[0] == 0 && p.resume[0] == 0 && p.version[0] == 0,
          "minimum jamais mesure : 0 ; textes absents : vides");
  char out[400];
  VERIFIE(Traces::ligneJson(p, nullptr, 10) == 0 && Traces::ligneJson(p, out, 0) == 0,
          "sans tampon ou taille nulle : 0");
  snprintf(p.reset, sizeof p.reset, "panique \"x\"");
  snprintf(p.resume, sizeof p.resume, "tache\tloop");
  snprintf(p.version, sizeof p.version, "3.6.0");
  const size_t complet = Traces::ligneJson(p, out, sizeof out);
  bool toutesTronquees = complet > 0;
  for (size_t t = 1; t <= complet; t++)
    toutesTronquees = toutesTronquees && Traces::ligneJson(p, out, t) == 0 && out[0] == 0;
  VERIFIE(toutesTronquees, "chaque place trop courte (de 1 a la longueur) : rien, jamais du JSON coupe");
  VERIFIE(strcmp(Traces::nomCause(9), "inconnue") == 0, "cause inconnue nommee");
  Traces::Coupure c = { 1764547200UL, 1764550800UL, 1 };
  VERIFIE(Traces::corpsCoupure(c, nullptr, 10) == 0 && Traces::corpsCoupure(c, out, 0) == 0,
          "coupure sans tampon : 0");
  VERIFIE(Traces::corpsCoupure(c, out, 12) == 0 && out[0] == 0, "coupure dans un tampon trop court : rien");
}

// ---------------------------------------------------------------- réglages généraux
typedef std::function<void(ReglagesGlobaux &)> Abimer;
struct Abime {
  const char *quoi;
  Abimer f;
};
static const uint32_t JOUR = 86400UL, T_2025 = 1764547200UL;  // 2025-12-01

static void testReglagesGlobaux() {
  printf("\n== Reglages generaux : chaque valeur hors bornes, refusee puis reparee\n");
  const float N = NAN;
  const Abime cas[] = {
    { "amperage inconnu", [=](ReglagesGlobaux &g) { g.courantAlimA = N; } },
    { "amperage trop bas", [](ReglagesGlobaux &g) { g.courantAlimA = 0.4f; } },
    { "amperage trop haut", [](ReglagesGlobaux &g) { g.courantAlimA = 41; } },
    { "puissance inconnue", [=](ReglagesGlobaux &g) { g.puissanceTapisW = N; } },
    { "puissance trop basse", [](ReglagesGlobaux &g) { g.puissanceTapisW = 0.5f; } },
    { "puissance trop haute", [](ReglagesGlobaux &g) { g.puissanceTapisW = 201; } },
    { "tension inconnue", [=](ReglagesGlobaux &g) { g.tensionV = N; } },
    { "tension trop basse", [](ReglagesGlobaux &g) { g.tensionV = 2; } },
    { "tension trop haute", [](ReglagesGlobaux &g) { g.tensionV = 61; } },
    { "entretien nul", [](ReglagesGlobaux &g) { g.maintenanceMin = 0; } },
    { "entretien trop long", [](ReglagesGlobaux &g) { g.maintenanceMin = 241; } },
    { "veille trop longue", [](ReglagesGlobaux &g) { g.ecranVeilleMin = 1441; } },
    { "abaissement inconnu", [=](ReglagesGlobaux &g) { g.saisonDelta = N; } },
    { "abaissement negatif", [](ReglagesGlobaux &g) { g.saisonDelta = -1; } },
    { "abaissement trop fort", [](ReglagesGlobaux &g) { g.saisonDelta = 16; } },
    { "descente trop longue", [](ReglagesGlobaux &g) { g.saisonDescenteJ = 366; } },
    { "plateau trop long", [](ReglagesGlobaux &g) { g.saisonPlateauJ = 366; } },
    { "remontee trop longue", [](ReglagesGlobaux &g) { g.saisonRemonteeJ = 366; } },
    { "cycle saisonnier vide",
      [](ReglagesGlobaux &g) {
        g.saisonActive = true;
        g.saisonDebutEpoch = T_2025;
        g.saisonDescenteJ = g.saisonPlateauJ = g.saisonRemonteeJ = 0;
      } },
    { "heure du rapport", [](ReglagesGlobaux &g) { g.rapportMinutes = 1440; } },
    { "prix inconnu", [=](ReglagesGlobaux &g) { g.prixKwh = N; } },
    { "prix negatif", [](ReglagesGlobaux &g) { g.prixKwh = -0.1f; } },
    { "prix trop haut", [](ReglagesGlobaux &g) { g.prixKwh = 5.1f; } },
    { "mode nuit inconnu", [](ReglagesGlobaux &g) { g.ecranNuit = 9; } },
    { "decalage solaire trop tot", [](ReglagesGlobaux &g) { g.soleilDecalageMin = -181; } },
    { "decalage solaire trop tard", [](ReglagesGlobaux &g) { g.soleilDecalageMin = 181; } },
    { "latitude inconnue", [=](ReglagesGlobaux &g) { g.latitude = N; } },
    { "latitude trop au sud", [](ReglagesGlobaux &g) { g.latitude = -66; } },
    { "latitude trop au nord", [](ReglagesGlobaux &g) { g.latitude = 66; } },
    { "longitude inconnue", [=](ReglagesGlobaux &g) { g.longitude = N; } },
    { "longitude trop a l'ouest", [](ReglagesGlobaux &g) { g.longitude = -181; } },
    { "longitude trop a l'est", [](ReglagesGlobaux &g) { g.longitude = 181; } },
    { "soleil sans position",
      [](ReglagesGlobaux &g) {
        g.soleilActif = true;
        g.latitude = g.longitude = 0;
      } },
    { "zone prioritaire inconnue", [](ReglagesGlobaux &g) { g.zonePrioritaire = NB_ZONES + 1; } },
    { "plage : debut invalide", [](ReglagesGlobaux &g) { g.majPlageDebut = 1440; } },
    { "plage : fin invalide", [](ReglagesGlobaux &g) { g.majPlageFin = 1440; } },
    { "plage vide", [](ReglagesGlobaux &g) { g.majPlageDebut = g.majPlageFin = 100; } },
    { "vacances a l'envers",
      [](ReglagesGlobaux &g) {
        g.vacancesDebut = T_2025;
        g.vacancesFin = T_2025 - JOUR;
      } },
    { "vacances de plus d'un an",
      [](ReglagesGlobaux &g) {
        g.vacancesDebut = T_2025;
        g.vacancesFin = T_2025 + 367 * JOUR;
      } },
    { "vacances : retour seul (avant 1970)",
      [](ReglagesGlobaux &g) {
        g.vacancesDebut = 0;
        g.vacancesFin = 400 * JOUR;
      } },
    { "abaissement de vacances inconnu", [=](ReglagesGlobaux &g) { g.vacancesDecalage = N; } },
    { "vacances : trop basses", [](ReglagesGlobaux &g) { g.vacancesDecalage = -11; } },
    { "vacances : rehaussees", [](ReglagesGlobaux &g) { g.vacancesDecalage = 1; } },
    { "hiver : debut invalide", [](ReglagesGlobaux &g) { g.hiverDebut = 1301; } },
    { "hiver : fin invalide", [](ReglagesGlobaux &g) { g.hiverFin = 231; } },
    { "hiver d'un jour", [](ReglagesGlobaux &g) { g.hiverDebut = g.hiverFin = 1201; } },
    { "abaissement d'hiver inconnu", [=](ReglagesGlobaux &g) { g.hiverDecalage = N; } },
    { "hiver : rehausse", [](ReglagesGlobaux &g) { g.hiverDecalage = -1; } },
    { "hiver : trop bas", [](ReglagesGlobaux &g) { g.hiverDecalage = 11; } },
    { "journee raccourcie de plus de 4 h", [](ReglagesGlobaux &g) { g.hiverRaccourciMin = 241; } },
    { "passage de plus de 60 jours", [](ReglagesGlobaux &g) { g.saisonTransitionJ = 61; } },
  };
  int refuses = 0, repares = 0, valides = 0;
  const int n = (int)(sizeof cas / sizeof cas[0]);
  for (const Abime &c : cas) {
    ReglagesGlobaux g;
    Stockage::reglagesGlobauxParDefaut(g);
    c.f(g);
    char err[96] = "";
    if (!Stockage::globauxValides(g, err, sizeof err) && err[0] && !Stockage::globauxValides(g, nullptr, 0))
      refuses++;
    else
      printf("     non refuse : %s\n", c.quoi);
    if (Stockage::assainirGlobaux(g))
      repares++;
    else
      printf("     non repare : %s\n", c.quoi);
    if (Stockage::globauxValides(g, err, sizeof err))
      valides++;
    else
      printf("     repare mais refuse : %s (%s)\n", c.quoi, err);
  }
  VERIFIE(refuses == n, "chaque valeur hors bornes est refusee, avec ou sans message");
  VERIFIE(repares == n && valides == n, "chaque valeur hors bornes est reparee, et le resultat accepte");
  // Acceptés : soleil avec une seule coordonnée nulle, plage 00:00-00:00 (mémoire d'avant), vacances bien datées.
  ReglagesGlobaux g;
  Stockage::reglagesGlobauxParDefaut(g);
  g.soleilActif = true;
  g.latitude = 0;
  g.longitude = 2.35f;
  g.majPlageDebut = g.majPlageFin = 0;
  g.vacancesDebut = T_2025;
  g.vacancesFin = T_2025 + 7 * JOUR;
  g.saisonActive = true;
  g.saisonDebutEpoch = T_2025;
  VERIFIE(Stockage::globauxValides(g, nullptr, 0) && !Stockage::assainirGlobaux(g),
          "position sur le meridien, plage d'avant, vacances, saison : acceptes tels quels");
  g.latitude = 48.85f;
  VERIFIE(Stockage::globauxValides(g, nullptr, 0), "soleil avec position : accepte");
  // Réparations sans refus : saison indatable, mémoire d'avant les saisons du calendrier.
  g.saisonDebutEpoch = 1000;
  VERIFIE(Stockage::assainirGlobaux(g) && !g.saisonActive, "saison datee avant 2023 : coupee");
  g.hiverDebut = g.hiverFin = 0;
  VERIFIE(!Stockage::assainirGlobaux(g) && g.hiverDebut == 1201 && g.hiverFin == 228,
          "memoire d'avant les saisons : dates par defaut, sans correction");
  g.hiverDebut = 0;
  VERIFIE(Stockage::assainirGlobaux(g) && g.hiverDebut == 1201, "debut d'hiver seul efface : repare");
  // Dates MMJJ, facteur d'hiver (bords de l'anneau de l'année, mois et jours hors bornes).
  VERIFIE(!Stockage::dateMmjjValide(15) && !Stockage::dateMmjjValide(1315) &&
              !Stockage::dateMmjjValide(1200) && !Stockage::dateMmjjValide(1232) &&
              Stockage::dateMmjjValide(229),
          "dates MMJJ : mois 0 ou 13, jour 0 ou 32 refuses ; 29 fevrier accepte");
  Stockage::reglagesGlobauxParDefaut(g);
  VERIFIE(Stockage::facteurHiver(g, 1, 15) == 0.0f, "saisons coupees : pas d'hiver");
  g.saisonsActives = true;
  g.hiverDebut = 1301;
  VERIFIE(Stockage::facteurHiver(g, 1, 15) == 0.0f, "debut d'hiver invalide : pas d'hiver");
  g.hiverDebut = 1201;
  g.hiverFin = 1301;
  VERIFIE(Stockage::facteurHiver(g, 1, 15) == 0.0f, "fin d'hiver invalide : pas d'hiver");
  g.hiverFin = 228;
  VERIFIE(Stockage::facteurHiver(g, 1, 15) == 1.0f && Stockage::facteurHiver(g, 2, 29) == 1.0f,
          "plein hiver, 29 fevrier compris");
  VERIFIE(Stockage::facteurHiver(g, 0, 0) > 0.0f && Stockage::facteurHiver(g, 13, 40) > 0.0f &&
              Stockage::facteurHiver(g, 12, 0) == 1.0f,
          "mois ou jour hors bornes : ramenes aux bords");
  VERIFIE(Stockage::facteurHiver(g, 3, 5) > 0.5f && Stockage::facteurHiver(g, 11, 25) > 0.5f,
          "transitions avant et apres l'hiver");
  g.hiverDebut = 301;
  g.hiverFin = 225;  // l'hiver presque toute l'année : la transition touche les deux bords
  VERIFIE(Stockage::facteurHiver(g, 2, 26) > 0.9f && Stockage::facteurHiver(g, 2, 28) > 0.9f,
          "entre deux hivers rapproches : le bord le plus proche l'emporte");
  g.saisonTransitionJ = 0;
  VERIFIE(Stockage::facteurHiver(g, 2, 27) == 0.0f, "sans transition : hors de l'hiver, rien");
  // Zones simultanées, décalage saisonnier, plage des mises à jour.
  Stockage::reglagesGlobauxParDefaut(g);
  g.tensionV = 0.5f;
  VERIFIE(Stockage::zonesSimultanees(g) == 1, "tension absurde : 1,7 A par tapis");
  g.tensionV = 12;
  g.puissanceTapisW = 0.0001f;
  VERIFIE(Stockage::zonesSimultanees(g) == 1, "tapis sans puissance : une zone");
  g.puissanceTapisW = 20;
  g.courantAlimA = 0.5f;
  VERIFIE(Stockage::zonesSimultanees(g) == 1, "alimentation trop faible : une zone quand meme");
  g.courantAlimA = 40;
  VERIFIE(Stockage::zonesSimultanees(g) == NB_ZONES, "grosse alimentation : toutes les zones");
  g.saisonActive = true;
  g.saisonDebutEpoch = 0;
  VERIFIE(Stockage::decalageSaisonnier(g, T_2025) == 0.0f, "saison sans date : rien");
  g.saisonDebutEpoch = T_2025;
  VERIFIE(Stockage::decalageSaisonnier(g, T_2025 - JOUR) == 0.0f, "avant le debut : rien");
  g.saisonDescenteJ = 0;
  g.saisonPlateauJ = 10;
  g.saisonRemonteeJ = 0;
  VERIFIE(Stockage::decalageSaisonnier(g, T_2025) == -g.saisonDelta &&
              Stockage::decalageSaisonnier(g, T_2025 + 11 * JOUR) == 0.0f,
          "sans descente ni remontee : plateau d'emblee, puis fin");
  uint16_t debut = 0, fin = 0;
  g.majPlageDebut = 60;
  g.majPlageFin = 120;
  Stockage::plageMaj(g, debut, fin);
  VERIFIE(debut == 60 && fin == 120, "plage reglee : gardee");
  // Mot de passe du point d'accès, relecture tolérante, noms des étapes de mise à jour.
  char mdp[4];
  Stockage::genererMotDePasseAp(nullptr, 8, [] { return 7u; });
  Stockage::genererMotDePasseAp(mdp, 0, [] { return 7u; });
  Stockage::genererMotDePasseAp(mdp, sizeof mdp, [] { return 7u; });
  VERIFIE(strlen(mdp) == 3, "mot de passe dans un tampon court : tronque, termine");
  VERIFIE(Stockage::motDePasseApARenouveler(nullptr) && Stockage::motDePasseApARenouveler("court") &&
              Stockage::motDePasseApARenouveler("terrarium1234") &&
              !Stockage::motDePasseApARenouveler("abcdefghjk"),
          "mot de passe a renouveler : absent, court, ou l'ancien commun");
  uint8_t src[8] = { 1, 2, 3, 4, 5, 6, 7, 8 }, dst[4];
  VERIFIE(Stockage::relireTolerant(nullptr, 8, dst, sizeof dst) == 0 &&
              Stockage::relireTolerant(src, 0, dst, sizeof dst) == 0 &&
              Stockage::relireTolerant(src, 2, dst, sizeof dst) == 2 &&
              Stockage::relireTolerant(src, 8, dst, sizeof dst) == 4 && dst[3] == 4,
          "relecture : rien, plus court (ancien), plus long (plus recent : prefixe)");
  VERIFIE(strcmp(nomEtapeMaj(MAJ_EN_VALIDATION), "en validation") == 0 &&
              strcmp(nomEtapeMaj(MAJ_VALIDEE), "validee") == 0 &&
              strcmp(nomEtapeMaj(MAJ_RETOUR_ARRIERE), "retour arriere") == 0 &&
              strcmp(nomEtapeMaj(MAJ_ECHEC), "echec") == 0 && strcmp(nomEtapeMaj(99), "aucune") == 0,
          "chaque etape de mise a jour nommee");
}

// ---------------------------------------------------------------- mises à jour automatiques
static void testMajAuto() {
  printf(
      "\n== Mises a jour : versions, URL, images, remorques, manifestes de travers ; sans place pour "
      "l'erreur\n");
  using namespace MajAuto;
  VERIFIE(!versionValide("1.2.3456789012345") && !versionValide("0a.0.0") && !versionValide("1a.0.0"),
          "version trop longue, zero suivi d'une lettre, lettre apres un chiffre : refusees");
  char v[16], court[4];
  VERIFIE(!versionDepuisUrl("u", nullptr, 8) && !versionDepuisUrl("u", v, 0) &&
              !versionDepuisUrl(nullptr, v, sizeof v),
          "URL : sans sortie, taille nulle, sans URL");
  VERIFIE(versionDepuisUrl("https://x/download/v3.6.0", v, sizeof v) && strcmp(v, "3.6.0") == 0,
          "URL qui finit sur la version");
  VERIFIE(!versionDepuisUrl("https://x/download/v/a.bin", v, sizeof v) &&
              !versionDepuisUrl("https://x/download/v12345.12345.12345/a", v, sizeof v),
          "URL : version vide ou trop longue");
  VERIFIE(!versionDepuisUrl("https://x/download/v3.6.0/a.bin", court, sizeof court),
          "URL : version trop longue pour la sortie");
  char err[96];
  VERIFIE(cibleAcceptable("https://x/download/v3.7.0/a.bin", nullptr, "3.6.0", false, err, sizeof err),
          "cible sans version : celle de l'URL");
  VERIFIE(!cibleAcceptable(nullptr, "3.5.0", "3.6.0", false, nullptr, 0) &&
              !cibleAcceptable(nullptr, "3.5.0", "3.6.0", false, err, 0) &&
              !cibleAcceptable(nullptr, "3.6.0", "3.6.0", false, nullptr, 0) &&
              !cibleAcceptable(nullptr, "3.6.0", "3.6.0", false, err, 0) &&
              !cibleAcceptable(nullptr, "x", "3.6.0", false, nullptr, 0) &&
              !cibleAcceptable(nullptr, "x", "3.6.0", false, err, 0),
          "cible refusee sans place pour l'erreur (plus ancienne, la meme, illisible)");
  // En-tête d'image ESP32 : sorties absentes, champs sans fin ou non imprimables, sortie courte.
  uint8_t img[TAILLE_ENTETE_IMAGE];
  memset(img, 0, sizeof img);
  img[0] = 0xE9;
  img[0x20] = 0x32;
  img[0x21] = 0x54;
  img[0x22] = 0xCD;
  img[0x23] = 0xAB;
  memset(img + 0x30, 'A', 32);         // version sans zéro final : 32 caractères
  memcpy(img + 0x50, "terra\x80", 6);  // projet non imprimable
  char ver[40], proj[40];
  VERIFIE(lireEnteteImage(img, sizeof img, nullptr, 0, nullptr, 0), "en-tete sans sorties : lu quand meme");
  VERIFIE(lireEnteteImage(img, sizeof img, ver, 0, proj, 0), "en-tete, sorties de taille nulle : lu");
  VERIFIE(lireEnteteImage(img, sizeof img, ver, sizeof ver, proj, sizeof proj) && strlen(ver) == 32 &&
              proj[0] == 0,
          "champ sans fin : 32 caracteres ; non imprimable : vide");
  VERIFIE(lireEnteteImage(img, sizeof img, court, sizeof court, proj, sizeof proj) && strlen(court) == 3,
          "sortie courte : version tronquee");
  VERIFIE(!lireEnteteImage(nullptr, 200, ver, sizeof ver, proj, sizeof proj), "sans image : rien");
  VERIFIE(!imageAcceptable("3.7.0", nullptr, "3.6.0", false, false, nullptr, 0) &&
              !imageAcceptable("3.7.0", "", "3.6.0", false, false, err, sizeof err) &&
              strstr(err, "sans version") != nullptr &&
              !imageAcceptable("3.7.0", "autre", "3.6.0", false, false, err, 0),
          "image sans projet, projet vide (generique), autre firmware sans place pour l'erreur");
  VERIFIE(!imageAcceptable("3.5.0", MAJAUTO_PROJET, "3.6.0", false, false, nullptr, 0) &&
              !imageAcceptable("3.5.0", MAJAUTO_PROJET, "3.6.0", false, false, err, 0) &&
              !imageAcceptable("3.6.0", MAJAUTO_PROJET, "3.6.0", false, false, nullptr, 0) &&
              !imageAcceptable("3.6.0", MAJAUTO_PROJET, "3.6.0", false, false, err, 0),
          "image plus ancienne ou la meme, sans place pour l'erreur");
  // Remorque de signature : sans données ni raison voulue.
  uint8_t rem[30];
  memset(rem, 0, sizeof rem);
  VERIFIE(lireRemorque(nullptr, 30, nullptr) == 0 && lireRemorque(rem, sizeof rem, nullptr) == 0,
          "remorque absente, sans raison demandee");
  memcpy(rem + 22, "TERRASIG", 8);
  rem[20] = 4;
  VERIFIE(lireRemorque(rem, sizeof rem, nullptr) == 0, "remorque malformee, sans raison demandee");
  rem[20] = 16;
  VERIFIE(lireRemorque(rem, sizeof rem, nullptr) == 16, "remorque correcte, sans raison demandee");
  // Manifeste : vide, sans place pour l'erreur ; notes au DEL et aux octets de continuation ; déploiement partiel.
  Manifeste m;
  VERIFIE(!lireManifeste("{}", 0, m, err, sizeof err) && strstr(err, "illisible") != nullptr &&
              !lireManifeste(nullptr, 4, m, err, sizeof err),
          "manifeste de taille nulle ou absent : illisible");
  VERIFIE(!lireManifeste("[1]", 3, m, nullptr, 0) && !lireManifeste("[1]", 3, m, err, 0) &&
              !lireManifeste("{]", 2, m, nullptr, 0),
          "manifeste refuse sans place pour l'erreur");
  char json[600];
  snprintf(json, sizeof json,
           "{\"version\":\"3.7.0\",\"notes\":\"a\\u007fb\",\"securite\":false,\"deploiement\":{\"debut\":1,"
           "\"jours\":-5,\"pause\":true}}");
  VERIFIE(lireManifeste(json, strlen(json), m, err, sizeof err) && strcmp(m.notes, "a b") == 0 &&
              !m.securite && m.jours == 0 && m.pause,
          "notes : DEL en espace ; jours negatifs : 0 ; suspendu");
  char suite[260];
  memset(suite, 0, sizeof suite);
  memset(suite, 0x80, 220);  // que des octets de continuation (UTF-8 abîmé), plus long que les notes
  snprintf(json, sizeof json, "{\"version\":\"3.7.0\",\"notes\":\"%s\",\"deploiement\":{\"debut\":1}}",
           suite);
  VERIFIE(lireManifeste(json, strlen(json), m, err, sizeof err) && m.notes[0] == 0 && m.jours == 0,
          "notes faites d'octets de continuation : coupees a rien ; sans jours");
  // Décision : rang sans identifiant, même essai jamais daté, codes et textes d'une attente inconnue.
  VERIFIE(rang(nullptr) == rang(""), "rang sans identifiant : celui du texte vide");
  Contexte c;
  memset(&c, 0, sizeof c);
  c.courante = "3.6.0";
  c.id = "terraA1B2C3";
  c.actif = c.signee = c.heureFiable = c.enLigne = true;
  c.epoch = T_2025;
  c.plageDebut = 0;
  c.plageFin = 1439;
  c.minutesLocales = 60;
  c.uptimeS = 3600;
  Manifeste ouvert;
  memset(&ouvert, 0, sizeof ouvert);
  snprintf(ouvert.version, sizeof ouvert.version, "3.7.0");
  Etat e;
  memset(&e, 0, sizeof e);
  snprintf(e.versionEssayee, sizeof e.versionEssayee, "3.7.0");
  e.essais = 1;
  VERIFIE(decider(c, ouvert, e) == PRETE, "deja essayee mais jamais datee : prete");
  VERIFIE(strcmp(codeAttente((Attente)99), "inconnue") == 0 && strcmp(texteAttente((Attente)99), "?") == 0,
          "attente inconnue (memoire abimee) : nommee quand meme");
  Manifeste illisible;
  memset(&illisible, 0, sizeof illisible);
  VERIFIE(!aAnnoncer(c, illisible, e), "manifeste sans version : rien a annoncer");
  e.essais = 255;
  noterTentative(e, "3.7.0", T_2025);
  VERIFIE(e.essais == 255, "essais comptes jusqu'a 255, pas au-dela");
  noterRetourArriere(e, "3.8.0");
  VERIFIE(strcmp(e.versionEssayee, "3.7.0") == 0 && strcmp(e.versionRefusee, "3.8.0") == 0,
          "retour arriere d'une autre version : l'essai en cours reste");
}

// ---------------------------------------------------------------- régulation : réglages et plages
typedef std::function<void(ReglagesZone &)> AbimerZone;
struct AbimeZone {
  const char *quoi;
  AbimerZone f;
};

static void testReglagesZone() {
  printf(
      "\n== Regulation : chaque reglage de zone hors bornes, refuse puis repare ; noms des notifications\n");
  const float N = NAN;
  const AbimeZone cas[] = {
    { "jour inconnu", [=](ReglagesZone &r) { r.consigneJour = N; } },
    { "jour trop bas", [](ReglagesZone &r) { r.consigneJour = 9; } },
    { "jour trop haut",
      [](ReglagesZone &r) {
        r.consigneJour = 46;
        r.tempMax = 50;
      } },
    { "nuit inconnue", [=](ReglagesZone &r) { r.consigneNuit = N; } },
    { "nuit trop basse", [](ReglagesZone &r) { r.consigneNuit = 9; } },
    { "nuit trop haute",
      [](ReglagesZone &r) {
        r.consigneNuit = 46;
        r.tempMax = 50;
      } },
    { "bande inconnue", [=](ReglagesZone &r) { r.bande = N; } },
    { "bande trop etroite", [](ReglagesZone &r) { r.bande = 0.1f; } },
    { "bande trop large", [](ReglagesZone &r) { r.bande = 11; } },
    { "ki inconnu", [=](ReglagesZone &r) { r.ki = N; } },
    { "ki negatif", [](ReglagesZone &r) { r.ki = -0.001f; } },
    { "ki trop fort", [](ReglagesZone &r) { r.ki = 0.02f; } },
    { "max inconnu", [=](ReglagesZone &r) { r.tempMax = N; } },
    { "max trop bas", [](ReglagesZone &r) { r.tempMax = 19; } },
    { "max trop haut", [](ReglagesZone &r) { r.tempMax = 56; } },
    { "max sous le jour", [](ReglagesZone &r) { r.tempMax = 31; } },
    { "max sous la nuit",
      [](ReglagesZone &r) {
        r.consigneJour = 25;
        r.consigneNuit = 35;
        r.tempMax = 30;
      } },
    { "offset inconnu", [=](ReglagesZone &r) { r.offset = N; } },
    { "offset trop fort", [](ReglagesZone &r) { r.offset = 6; } },
    { "debut du jour invalide", [](ReglagesZone &r) { r.debutJour = 1440; } },
    { "debut de nuit invalide", [](ReglagesZone &r) { r.debutNuit = 1440; } },
    { "jour et nuit a la meme heure", [](ReglagesZone &r) { r.debutNuit = r.debutJour; } },
    { "rampe trop longue", [](ReglagesZone &r) { r.rampeMinutes = 241; } },
    { "inefficacite trop courte", [](ReglagesZone &r) { r.inefficaceMinutes = 4; } },
    { "inefficacite trop longue", [](ReglagesZone &r) { r.inefficaceMinutes = 241; } },
    { "hausse inconnue", [=](ReglagesZone &r) { r.inefficaceDelta = N; } },
    { "hausse trop faible", [](ReglagesZone &r) { r.inefficaceDelta = 0.05f; } },
    { "hausse trop forte", [](ReglagesZone &r) { r.inefficaceDelta = 6; } },
    { "derive inconnue", [=](ReglagesZone &r) { r.deriveSeuil = N; } },
    { "derive trop faible", [](ReglagesZone &r) { r.deriveSeuil = 0.4f; } },
    { "derive trop forte", [](ReglagesZone &r) { r.deriveSeuil = 16; } },
    { "delai de derive trop court", [](ReglagesZone &r) { r.deriveMinutes = 4; } },
    { "delai de derive trop long", [](ReglagesZone &r) { r.deriveMinutes = 601; } },
    { "chute inconnue", [=](ReglagesZone &r) { r.chuteSeuil = N; } },
    { "chute trop faible", [](ReglagesZone &r) { r.chuteSeuil = 0.4f; } },
    { "chute trop forte", [](ReglagesZone &r) { r.chuteSeuil = 21; } },
    { "fenetre de chute trop courte", [](ReglagesZone &r) { r.chuteSecondes = 29; } },
    { "fenetre de chute trop longue", [](ReglagesZone &r) { r.chuteSecondes = 3601; } },
  };
  int refuses = 0, repares = 0, valides = 0;
  const int n = (int)(sizeof cas / sizeof cas[0]);
  for (const AbimeZone &c : cas) {
    ReglagesZone r;
    reglagesParDefaut(r, 0);
    c.f(r);
    char err[96] = "", rapport[160] = "";
    if (!reglagesValides(r, err, sizeof err) && err[0] && !reglagesValides(r, nullptr, 0))
      refuses++;
    else
      printf("     non refuse : %s\n", c.quoi);
    if (assainirReglages(r, 0, rapport, sizeof rapport) && rapport[0])
      repares++;
    else
      printf("     non repare : %s\n", c.quoi);
    if (reglagesValides(r, err, sizeof err))
      valides++;
    else
      printf("     repare mais refuse : %s (%s)\n", c.quoi, err);
  }
  VERIFIE(refuses == n, "chaque reglage de zone hors bornes est refuse, avec ou sans message");
  VERIFIE(repares == n && valides == n,
          "chaque reglage de zone hors bornes est repare (et dit), le resultat accepte");
  ReglagesZone r;
  reglagesParDefaut(r, 1);
  r.nom[0] = 0;
  VERIFIE(assainirReglages(r, 1, nullptr, 0) && strcmp(r.nom, "Zone 2") == 0,
          "nom vide : celui par defaut, sans rapport demande");
  snprintf(r.nom, sizeof r.nom, "Zo\tne");
  VERIFIE(assainirReglages(r, 1, nullptr, 0) && strcmp(r.nom, "Zone 2") == 0,
          "nom avec un caractere de controle : celui par defaut");
  const char *attendus[] = { "DEFAUT", "RETABLI",    "DERIVE", "DERIVE_FIN", "SONDE_FIGEE", "AUTOTUNE",
                             "CHUTE",  "SANS_EFFET", "INFO",   "RAPPORT",    "TROP_CHAUD",  "MAJ" };
  bool noms = strcmp(nomNotification((TypeNotif)99), "INCONNU") == 0;
  for (int t = 0; t < 12; t++) noms = noms && strcmp(nomNotification((TypeNotif)t), attendus[t]) == 0;
  VERIFIE(noms, "chaque notification nommee, une inconnue aussi");
}

static void testProgramme() {
  printf("\n== Plages horaires : chaque refus, et la reparation\n");
  ReglagesZone cfg[NB_ZONES];
  for (uint8_t z = 0; z < NB_ZONES; z++) reglagesParDefaut(cfg[z], z);
  Programme p;
  typedef std::function<void(Programme &)> AbimerProg;
  struct {
    const char *quoi;
    AbimerProg f;
  } cas[] = {
    { "aucune plage", [](Programme &q) { q.nb[0] = 0; } },
    { "cinq plages", [](Programme &q) { q.nb[1] = NB_PLAGES + 1; } },
    { "heure invalide", [](Programme &q) { q.plages[0][0].debut = 1440; } },
    { "debuts pas assez espaces",
      [](Programme &q) { q.plages[0][1].debut = (uint16_t)(q.plages[0][0].debut + 10); } },
    { "derniere trop pres de la premiere du lendemain",
      [](Programme &q) {
        q.plages[0][0].debut = 10;
        q.plages[0][1].debut = 1439;
      } },
    { "nom sans fin", [](Programme &q) { memset(q.plages[0][0].nom, 'x', sizeof q.plages[0][0].nom); } },
    { "consigne trop basse", [](Programme &q) { q.plages[0][0].consigne[1] = 9; } },
    { "consigne trop haute", [](Programme &q) { q.plages[0][0].consigne[0] = 46; } },
    { "consigne au-dessus de la coupure", [](Programme &q) { q.plages[0][1].consigne[0] = 41; } },
  };
  int refuses = 0;
  for (auto &c : cas) {
    programmeParDefaut(p, cfg);
    c.f(p);
    char err[120] = "";
    if (!programmeValide(p, cfg, err, sizeof err) && err[0] && !programmeValide(p, cfg, nullptr, 0))
      refuses++;
    else
      printf("     non refuse : %s\n", c.quoi);
  }
  VERIFIE(refuses == (int)(sizeof cas / sizeof cas[0]),
          "chaque programme abime est refuse, avec ou sans message");
  programmeParDefaut(p, cfg);
  p.nb[0] = 1;
  VERIFIE(programmeValide(p, cfg, nullptr, 0) && !assainirProgramme(p, cfg),
          "une seule plage : acceptee, rien a reparer");
  p.plages[0][0].debut = 2000;
  VERIFIE(assainirProgramme(p, cfg) && p.nb[0] == 2, "plage abimee : retour au jour et a la nuit");
  ReglagesZone nuitDabord[NB_ZONES];
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    reglagesParDefaut(nuitDabord[z], z);
    nuitDabord[z].debutJour = 20 * 60;
    nuitDabord[z].debutNuit = 8 * 60;
  }
  programmeParDefaut(p, nuitDabord);
  VERIFIE(p.plages[0][0].debut == 8 * 60 && strcmp(p.plages[0][0].nom, "Nuit") == 0,
          "une nuit qui commence avant le jour : premiere plage");
}

// ---------------------------------------------------------------- régulation : le contrôleur dans chaque recoin
static void preparer(Controleur &c, uint32_t t0) {
  for (uint8_t z = 0; z < NB_ZONES; z++) reglagesParDefaut(c.cfg[z], z);
  c.apprentissageAutomatique(false);  // les plaques s'apprennent dans leurs propres essais
  c.demarrer(t0);
  c.horloge(true, 12 * 60, 3);  // un mercredi à midi : le jour
}
static int vider(Controleur &c, int type = -1, const char *contient = nullptr) {
  Notification n;
  int trouve = 0;
  while (c.prendreNotification(n))
    if ((type < 0 || n.type == type) && (!contient || strstr(n.texte, contient))) trouve++;
  return trouve;
}
// Une seconde de régulation : chaque zone mesure, puis le contrôleur avance.
static void seconde(Controleur &c, uint32_t &t, float t0, float t1, uint32_t pas = 1000) {
  t += pas;
  c.mesure(0, t0, t, pas / 1000.0f);
  c.mesure(1, t1, t, pas / 1000.0f);
  c.avancer(t);
}

static void testControleurGardes() {
  printf("\n== Controleur : gardes, maintenance, soleil, vacances, forcage, defauts restaures\n");
  static Controleur c;
  uint32_t t = 1000;
  preparer(c, t);
  VERIFIE(!c.tapisAllume(NB_TAPIS), "tapis inexistant : eteint");
  c.limiterZones(0);
  const uint8_t une = c.limiteZones();
  c.limiterZones(9);
  VERIFIE(une == 1 && c.limiteZones() == NB_ZONES, "limite de zones ramenee entre 1 et le nombre de zones");
  c.horairesSoleil(true, 1500, 1000);
  const bool a = c.soleilActif();
  c.horairesSoleil(true, 400, 1500);
  const bool b = c.soleilActif();
  c.horairesSoleil(true, 900, 400);
  const bool d = c.soleilActif();
  c.horairesSoleil(true, 400, 1000);
  VERIFIE(!a && !b && !d && c.soleilActif() && c.debutJour(0) == 400,
          "soleil : lever ou coucher hors de la journee, lever apres le coucher refuses");
  c.horairesSoleil(false, 0, 0);
  c.vacances(true, NAN, true);
  VERIFIE(c.enVacances() && c.decalageTotal() == 0.0f && c.seuilDerive(0) == DERIVE_VACANCES,
          "vacances sans abaissement lisible : rien ; alertes plus tot");
  c.cfg[1].deriveSeuil = 1.0f;
  VERIFIE(c.seuilDerive(1) == 1.0f, "un seuil deja plus bas que celui des vacances reste");
  c.vacances(false, 0, false);
  Controleur::Moment mo;
  VERIFIE(!c.moment(NB_ZONES, mo) && c.periodeJour(NB_ZONES) == -1, "moment d'une zone inexistante : rien");
  c.horloge(false, 0);
  VERIFIE(!c.moment(0, mo) && c.periodeJour(0) == -1, "heure inconnue : pas de moment");
  c.horloge(true, 12 * 60, 3);
  VERIFIE(c.avancePrechauffe(NB_ZONES, 2) == 0 && c.avancePrechauffe(0, 0) == 0 &&
              c.avancePrechauffe(0, NAN) == 0 && c.avancePrechauffe(0, 100) == AVANCE_MAX_MIN,
          "prechauffe : zone inexistante, rien a gagner, ou plafond de 3 h");
  char err[64];
  VERIFIE(!c.lancerAutotune(NB_ZONES, t, err, sizeof err) && strcmp(err, "Zone invalide") == 0 &&
              !c.lancerAutotune(NB_ZONES, t, nullptr, 0),
          "autotune d'une zone inexistante");
  VERIFIE(!c.lancerAutotune(0, t, err, sizeof err) && strcmp(err, "Pas de mesure valide") == 0 &&
              !c.lancerAutotune(0, t, nullptr, 0),
          "autotune sans mesure");
  for (int i = 0; i < 3; i++) seconde(c, t, 31.0f, 27.0f);
  VERIFIE(c.lancerAutotune(1, t, nullptr, 0), "autotune lance sur la zone 2");
  VERIFIE(!c.lancerAutotune(0, t, err, sizeof err) && strstr(err, "deja en cours") &&
              !c.lancerAutotune(0, t, nullptr, 0),
          "un seul autotune a la fois");
  c.arreterAutotune(0);
  c.arreterAutotune(1);
  VERIFIE(c.zone[1].autotune == AT_INACTIF && vider(c, NOTIF_AUTOTUNE, "interrompu") == 1,
          "autotune interrompu, et dit");
  // Défauts restaurés au démarrage (un inconnu ignoré), puis zone en défaut : ni autotune ni forçage.
  const uint8_t restaures[NB_ZONES] = { DEF_FIGE, 9 };
  c.appliquerDefautsRestaures(restaures);
  VERIFIE(c.zone[0].defaut == DEF_FIGE && c.zone[1].defaut == DEF_AUCUN &&
              vider(c, NOTIF_DEFAUT, "restaure") == 1,
          "defaut restaure ; valeur inconnue ignoree");
  VERIFIE(!c.lancerAutotune(0, t, err, sizeof err) && strcmp(err, "Zone en defaut") == 0 &&
              !c.lancerAutotune(0, t, nullptr, 0),
          "autotune d'une zone en defaut");
  VERIFIE(!c.forcerChauffe(NB_ZONES, t, 1000) && !c.forcerChauffe(0, t, 1000),
          "forcage d'une zone inexistante ou en defaut : refuse");
  c.leverDefauts(t);
  c.suspendre(true);
  const bool suspendu = c.forcerChauffe(0, t, 1000);
  c.suspendre(false);
  // Maintenance : millis() qui reboucle pile sur la fin, reste, fin par le temps, fin demandée.
  c.maintenance(0xFFFFFFFFUL - 600000UL + 1, 10);
  const bool fin1 = c.enMaintenance() && c.maintenanceRestanteMs(0xFFFFFFFFUL - 600000UL + 1) > 0;
  VERIFIE(!suspendu && fin1 && !c.forcerChauffe(1, t, 1000),
          "suspendu ou en maintenance : pas de forcage ; une fin a 0 reste une maintenance");
  c.maintenance(t, 0);
  VERIFIE(!c.enMaintenance() && c.maintenanceRestanteMs(t) == 0,
          "maintenance arretee : plus rien a attendre");
  c.maintenance(t, 1);
  VERIFIE(c.maintenanceRestanteMs(t + 120000) == 0, "maintenance depassee : rien ne reste");
  seconde(c, t, 31.0f, 27.0f, 61000);
  VERIFIE(!c.enMaintenance() && vider(c, NOTIF_INFO, "regulation reprise") >= 1,
          "maintenance finie d'elle-meme : la regulation reprend");
  // File des notifications pleine : on ne bloque jamais.
  for (int i = 0; i < 14; i++) c.maintenance(t, (uint16_t)(1 + i));
  VERIFIE(vider(c) == 10, "file de notifications pleine : dix gardees, le reste oublie");
  c.maintenance(t, 0);
  vider(c);
  // Défauts déclenchés à la main : sans compter, valeur inconnue, détail vide.
  c.declencherDefaut(0, DEF_SURCHAUFFE, false);
  const uint32_t avant = c.zone[0].nbDefauts[DEF_SURCHAUFFE];
  c.leverDefauts(t);
  c.declencherDefaut(1, (Defaut)7);
  c.leverDefauts(t);
  c.declencherDefaut(1, DEF_FIGE, true, "");
  VERIFIE(avant == 0 && c.zone[1].defaut == DEF_FIGE,
          "defaut sans compter, inconnu, au detail vide : declenches sans casser les compteurs");
  c.leverDefauts(t);
  c.oublierMesures();
  vider(c);
}

static void testControleurScenarios() {
  printf("\n== Controleur : apprentissage qui echoue, mesures abimees, plages, montee, croisement\n");
  static Controleur c;
  uint32_t t = 1000;
  preparer(c, t);
  ReglagesZone sain;
  reglagesParDefaut(sain, 0);
  VERIFIE(!assainirReglages(sain, 0, nullptr, 0), "reglages sains : rien a reparer");
  c.vacances(true, -15.0f, false);
  VERIFIE(c.decalageTotal() == -10.0f, "vacances : abaissement borne a 10 C");
  c.vacances(false, 0, false);
  for (int i = 0; i < 35; i++) seconde(c, t, 25.0f, 27.0f);
  // (des impulsions : on attend l'instant où un tapis est allumé)
  for (int i = 0; i < 40 && c.tapisActif() < 0; i++) {
    t += 50;
    c.avancer(t);
  }
  const int8_t actif = c.tapisActif();
  VERIFIE(actif >= 0 && c.tapisAllume((uint8_t)actif), "un tapis allume se voit");
  seconde(c, t, 25.0f, 27.0f, 90000);
  VERIFIE(c.duty(0) <= 100.0f, "un tour de 90 s pendant la chauffe : la charge reste dans ses bornes");
  // Un défaut restauré pendant la chauffe : le tapis s'éteint au tour suivant ; un second défaut ne remplace pas le premier.
  for (int i = 0; i < 3; i++) seconde(c, t, 25.0f, 27.0f);  // (après le trou de 90 s, la régulation repart)
  for (int i = 0; i < 40 && c.tapisActif() < 0; i++) {
    t += 50;
    c.avancer(t);
  }
  const int8_t encore = c.tapisActif();
  const uint8_t zc = encore >= 0 ? ZONE_DE_TAPIS[encore] : 0;
  uint8_t rest[NB_ZONES] = { DEF_AUCUN, DEF_AUCUN };
  rest[zc] = DEF_FIGE;
  c.appliquerDefautsRestaures(rest);
  t += 10;
  c.avancer(t);  // sans attendre la mesure suivante
  VERIFIE(encore >= 0 && c.tapisDeZone(zc) == -1,
          "defaut restaure en pleine chauffe : tapis eteint au tour suivant");
  c.declencherDefaut(zc, DEF_SONDE);
  VERIFIE(c.zone[zc].defaut == DEF_FIGE, "un second defaut ne remplace pas le premier");
  c.leverDefauts(t);
  // Un essai de chauffe interrompu par un défaut.
  VERIFIE(c.forcerChauffe(1, t, 600000) && (seconde(c, t, 25.0f, 27.0f), c.zoneForcee() == 1),
          "essai de chauffe en cours");
  c.declencherDefaut(1, DEF_FIGE);
  seconde(c, t, 25.0f, 27.0f);
  VERIFIE(c.zoneForcee() == -1, "la zone essayee tombe en defaut : l'essai s'arrete");
  c.leverDefauts(t);
  // Trois lectures inexploitables (pas un nombre, infinie, sous 0 °C) : défaut de sonde.
  const float illisibles[] = { NAN, INFINITY, -5.0f };
  for (float v : illisibles) {
    t += 1000;
    c.mesure(0, v, t, 1.0f);
  }
  VERIFIE(c.zone[0].defaut == DEF_SONDE, "trois lectures inexploitables : defaut de sonde");
  c.leverDefauts(t);
  vider(c);
  // Bien au-dessus de la consigne, la plaque ne reçoit plus rien, quoi que
  // croie encore l'estimation de l'air ; et pas d'alerte de chaleur tant
  // qu'on ne chauffe pas exprès.
  c = Controleur();
  preparer(c, t);
  for (int i = 0; i < 30; i++) seconde(c, t, 32.0f, 28.0f);
  for (int i = 0; i < 3; i++) seconde(c, t, 33.5f, 28.0f);
  VERIFIE(c.zone[0].demande == 0.0f, "plaque nettement au-dessus de la consigne : plus de chauffe");
  // Une vitesse de montée abîmée (pas un nombre) : la préchauffe repart de la vitesse la plus lente.
  c.zone[0].vitesseMontee = NAN;
  const uint16_t avance = c.avancePrechauffe(0, 1.0f);
  c.zone[0].vitesseMontee = MONTEE_MIN;
  VERIFIE(avance == c.avancePrechauffe(0, 1.0f), "vitesse de montee abimee : la plus lente");
  // Le contrôle croisé : l'autre zone jamais mesurée, en défaut, ou mesurée
  // seulement après l'ouverture de la fenêtre.
  for (int cas = 0; cas < 3; cas++) {
    c = Controleur();
    preparer(c, t);
    if (cas == 1) c.declencherDefaut(1, DEF_FIGE);
    for (int i = 0; i < 900; i++) {
      t += 1000;
      c.mesure(0, 25.0f + 0.05f * (i % 2), t, 1.0f);
      if (cas == 2 && i >= 60) c.mesure(1, 28.5f, t, 1.0f);  // au-dessus de sa consigne : elle ne chauffe pas
      c.avancer(t);
    }
    VERIFIE(c.zone[0].defaut == DEF_AUCUN,
            cas == 0   ? "controle croise : l'autre zone sans mesure ne compte pas"
            : cas == 1 ? "controle croise : l'autre zone en defaut ne compte pas"
                       : "controle croise : l'autre zone mesuree trop tard ne compte pas");
  }
  // Apprentissage demandé : la zone se refroidit d'abord ; une heure sans
  // assez de marge, et on abandonne.
  c = Controleur();
  preparer(c, t);
  c.cfg[0].inefficaceMinutes = 240;
  seconde(c, t, 31.0f, 27.0f);
  VERIFIE(c.lancerAutotune(0, t, nullptr, 0) && c.zone[0].autotune == AT_ATTENTE &&
              vider(c, NOTIF_AUTOTUNE, "refroidit") == 1,
          "apprentissage demande a 1 C de la consigne : la zone se refroidit d'abord");
  for (int i = 0; i < 62; i++) seconde(c, t, 31.0f + 0.05f * (i % 2), 27.0f, 60000);
  VERIFIE(c.zone[0].autotune == AT_ECHEC && vider(c, NOTIF_AUTOTUNE, "1 h") == 1,
          "pas assez refroidie en une heure : apprentissage abandonne");
  // Apprentissage lancé, puis la sonde rejoint la consigne pendant les
  // impulsions (deux lectures de suite) : abandon, la régulation reprend.
  c = Controleur();
  preparer(c, t);
  c.cfg[0].inefficaceMinutes = 240;
  seconde(c, t, 28.0f, 27.0f);
  c.lancerAutotune(0, t, nullptr, 0);
  for (int i = 0; i < 40; i++) seconde(c, t, 28.0f, 27.0f);
  const bool enCours = c.zone[0].autotune == AT_OSCILLE && c.zoneEnApprentissage() == 0;
  seconde(c, t, 31.0f, 27.0f);  // (par marches de moins de 4 C : un saut plus franc serait ignoré)
  seconde(c, t, 32.3f, 27.0f);
  const bool uneSeule = c.zone[0].autotune == AT_OSCILLE;
  seconde(c, t, 32.3f, 27.0f);
  VERIFIE(enCours && uneSeule && c.zone[0].autotune == AT_ECHEC && c.zoneEnApprentissage() == -1 &&
              vider(c, NOTIF_AUTOTUNE, "trop proche") == 1,
          "la consigne atteinte pendant les impulsions (deux lectures) : abandon");
  // Une plaque qui ne répond à rien : les impulsions, l'écoute de la montée,
  // puis « non concluant » ; le modèle d'avant reste.
  c = Controleur();
  preparer(c, t);
  c.cfg[0].inefficaceMinutes = 240;
  seconde(c, t, 26.0f, 27.0f);
  c.lancerAutotune(0, t, nullptr, 0);
  for (int i = 0; i < 2400 && (c.zone[0].autotune == AT_ATTENTE || c.zone[0].autotune == AT_OSCILLE); i++)
    seconde(c, t, 26.0f + 0.05f * (i % 2), 27.0f);
  VERIFIE(c.zone[0].autotune == AT_ECHEC && vider(c, NOTIF_AUTOTUNE, "non concluant") == 1 &&
              c.zone[0].regul.modele().appris == 0,
          "plaque muette : apprentissage non concluant, modele d'avant garde");
  // Une autre zone apprend déjà : refusé ; l'arrêter.
  c.zone[1].autotune = AT_OSCILLE;
  VERIFIE(!c.lancerAutotune(0, t, nullptr, 0), "une autre zone apprend : refuse");
  c.arreterAutotune(1);
  VERIFIE(c.zone[1].autotune == AT_INACTIF, "apprentissage arrete");
  // Plages : une seule (avant son début, avec raccourci), aucune ou trop (mémoire abîmée), toutes égales.
  c = Controleur();
  preparer(c, t);
  programmeParDefaut(c.prog, c.cfg);
  c.prog.actif = true;
  c.prog.nb[0] = 1;
  c.horloge(true, 6 * 60, 3);
  Controleur::Moment mo;
  const bool une = c.moment(0, mo) && !mo.nuit;
  c.raccourcirJour(120);
  const bool uneRaccourcie = c.moment(0, mo) && !mo.nuit;
  c.prog.nb[0] = 0;
  const bool aucune = c.moment(0, mo);
  c.prog.nb[0] = 7;
  const bool trop = c.moment(0, mo);
  VERIFIE(une && uneRaccourcie && aucune && trop,
          "une seule plage (raccourcie ou non), aucune, trop (memoire abimee) : un moment quand meme");
  programmeParDefaut(c.prog, c.cfg);
  c.prog.actif = true;
  for (uint8_t k = 0; k < 2; k++)
    for (uint8_t z = 0; z < NB_ZONES; z++) c.prog.plages[0][k].consigne[z] = 30.0f;
  VERIFIE(c.moment(0, mo) && !mo.nuit, "plages toutes egales : pas de nuit, rien a raccourcir");
  // Une nuit juste après minuit, avancée avant minuit par l'hiver ; une nuit à 15 min du jour (rien à prendre).
  c.prog.plages[0][0].debut = 20;
  c.prog.plages[0][0].consigne[0] = 26.0f;
  c.prog.plages[0][1].debut = 8 * 60;
  c.horloge(true, 12 * 60, 3);
  VERIFIE(c.moment(0, mo) && mo.actuelle == 30.0f, "nuit avancee avant minuit : les plages se retrient");
  c.prog.plages[0][0].debut = 8 * 60;
  c.prog.plages[0][0].consigne[0] = 30.0f;
  c.prog.plages[0][1].debut = 8 * 60 + 15;
  c.prog.plages[0][1].consigne[0] = 26.0f;
  VERIFIE(c.moment(0, mo) && mo.nuit, "nuit a 15 min du jour : l'hiver n'y prend rien");
  vider(c);
}

// Un contrôleur neuf, apprentissage automatique compris (comme au premier
// démarrage d'un socle), un mercredi à midi.
static void preparerNeuf(Controleur &c, uint32_t t0) {
  for (uint8_t z = 0; z < NB_ZONES; z++) reglagesParDefaut(c.cfg[z], z);
  c.demarrer(t0);
  c.horloge(true, 12 * 60, 3);
}

// L'apprentissage de la plaque et ce qui l'entoure : la zone qui attend sans
// chauffer, celle qui apprend, les arrêts, les sondes inversées, la chute.
static void testControleurApprentissage() {
  printf("\n== Controleur : apprentissage de la plaque, attente sans chauffer, sondes inversees\n");
  static Controleur c;
  uint32_t t = 1000;

  // Jamais apprise et sans marge : la zone attend sans chauffer ; la montre
  // ne court qu'une fois sous la bande ; 45 min plus tard, elle se chauffe
  // avec le modèle du prototype, et le dit.
  c = Controleur();
  preparerNeuf(c, t);
  for (int i = 0; i < 10; i++) seconde(c, t, 31.0f + 0.05f * (i % 2), 27.9f);
  VERIFIE(c.zone[0].demande == 0.0f && c.zone[0].msAttenteAppr != 0 && c.zone[1].msAttenteAppr == 0,
          "jamais apprise, 1 C sous la consigne : elle attend sans chauffer, la montre court");
  for (int i = 0; i < 46; i++) seconde(c, t, 31.0f + 0.05f * (i % 2), 27.9f, 60000);
  VERIFIE(c.zone[0].apprTente && vider(c, NOTIF_AUTOTUNE, "pas encore apprise") == 1,
          "45 min sans marge : elle se chauffe avec le modele du prototype, et le dit");
  // La montre qui démarre pile quand millis() vaut 0, et une chauffe comptée à cet instant.
  c = Controleur();
  preparerNeuf(c, 0xFFFFFFFFUL - 4999UL);
  c.mesure(0, 31.0f, 0, 1.0f);
  VERIFIE(c.zone[0].msAttenteAppr == 1, "montre de l'attente partie a millis() = 0 : elle ne vaut pas 0");
  c.forcerChauffe(1, 0xFFFFFFFFUL - 999UL, 60000);
  c.avancer(0xFFFFFFFFUL - 999UL);
  c.avancer(0);
  VERIFIE(c.zone[1].msDerniereChauffe == 1, "chauffe comptee a millis() = 0 : son heure ne vaut pas 0");
  c.arreterForcage();

  // Un apprentissage demandé sur une zone attend son refroidissement : la zone
  // jamais apprise patiente aussi ; puis la zone demandée apprend.
  c = Controleur();
  preparerNeuf(c, t);
  seconde(c, t, 31.0f, 27.9f);
  char err[64];
  VERIFIE(c.lancerAutotune(0, t, err, sizeof err) && c.zone[0].autotune == AT_ATTENTE,
          "apprentissage demande");
  seconde(c, t, 31.0f, 24.0f);  // la zone 2 se refroidit : elle aurait de quoi apprendre
  VERIFIE(c.zoneEnApprentissage() == -1 && c.zone[1].demande == 0.0f,
          "une autre zone attend un apprentissage demande : la zone jamais apprise patiente");
  seconde(c, t, 29.0f, 24.0f);
  seconde(c, t, 29.0f, 24.0f);
  VERIFIE(c.zoneEnApprentissage() == 0 && c.zone[0].autotune == AT_OSCILLE,
          "assez refroidie : la zone demandee apprend, l'autre attend son tour");
  vider(c);

  // Chauffée il y a peu : la zone attend deux minutes de repos avant d'apprendre.
  c = Controleur();
  preparer(c, t);
  for (int i = 0; i < 60; i++) seconde(c, t, 25.0f, 27.95f);
  c.apprentissageAutomatique(true);
  seconde(c, t, 25.0f, 27.95f);
  const bool patiente = c.zoneEnApprentissage() == -1 && c.zone[0].demande == 0.0f;
  for (int i = 0; i < 130; i++) seconde(c, t, 25.0f, 27.95f);
  VERIFIE(patiente && c.zoneEnApprentissage() == 0,
          "chauffee il y a peu : deux minutes de repos, puis elle apprend");
  vider(c);

  // Chauffe suspendue, entretien, essai de chauffe : la zone jamais apprise
  // n'attend plus d'apprendre (la chauffe est de toute façon coupée).
  c = Controleur();
  preparerNeuf(c, t);
  seconde(c, t, 31.0f, 27.9f);
  c.suspendre(true);
  seconde(c, t, 31.0f, 27.9f);
  c.suspendre(false);
  c.maintenance(t, 5);
  seconde(c, t, 31.0f, 27.9f);
  c.maintenance(t, 0);
  c.forcerChauffe(1, t, 60000);
  seconde(c, t, 31.0f, 27.9f);
  c.arreterForcage();
  VERIFIE(c.zoneEnApprentissage() == -1 && !c.zone[0].apprTente,
          "suspendue, en entretien, ou une autre zone a l'essai : pas d'apprentissage");
  vider(c);

  // Apprentissage demandé, puis la chauffe suspendue quand la marge arrive :
  // abandon (OTA, entretien, essai de chauffe).
  for (int cas = 0; cas < 3; cas++) {
    c = Controleur();
    preparer(c, t);
    seconde(c, t, 31.0f, 27.9f);
    c.lancerAutotune(0, t, nullptr, 0);
    if (cas == 0) c.suspendre(true);
    if (cas == 1) c.maintenance(t, 10);
    if (cas == 2) c.forcerChauffe(1, t, 600000);
    seconde(c, t, 29.0f, 27.9f);
    VERIFIE(c.zone[0].autotune == AT_ECHEC && vider(c, NOTIF_AUTOTUNE, "suspendue") == 1,
            cas == 0   ? "apprentissage demande, chauffe suspendue : abandon"
            : cas == 1 ? "apprentissage demande, entretien : abandon"
                       : "apprentissage demande, essai de chauffe : abandon");
  }

  // Sondes manipulées pendant un apprentissage : il s'arrête.
  c = Controleur();
  preparer(c, t);
  seconde(c, t, 28.0f, 27.9f);
  c.lancerAutotune(0, t, nullptr, 0);
  seconde(c, t, 28.0f, 27.9f);
  c.oublierMesures();
  VERIFIE(c.zone[0].autotune == AT_ECHEC && vider(c, NOTIF_AUTOTUNE, "sondes manipulees") == 1,
          "sondes manipulees pendant l'apprentissage : arrete");

  // Sans heure, la cible est la consigne de l'instant ; pendant la rampe du
  // matin, c'est la consigne de jour qui donne la marge.
  c = Controleur();
  preparer(c, t);
  c.horloge(false, 0);
  seconde(c, t, 28.0f, 27.9f);
  VERIFIE(c.lancerAutotune(0, t, nullptr, 0) && vider(c, NOTIF_AUTOTUNE, "impulsions") == 1,
          "sans heure : la consigne de l'instant donne la marge");
  c.arreterAutotune(0);
  c.horloge(true, 8 * 60 + 5, 3);
  seconde(c, t, 27.0f, 27.9f);
  VERIFIE(c.lancerAutotune(0, t, nullptr, 0) && vider(c, NOTIF_AUTOTUNE, "impulsions") == 1,
          "pendant la rampe du matin : la consigne de jour donne la marge");
  c.arreterAutotune(0);
  vider(c);

  // Trop près du seuil de coupure pendant les impulsions : abandon.
  c = Controleur();
  preparer(c, t);
  c.cfg[0].tempMax = 33.0f;
  seconde(c, t, 29.0f, 27.9f);
  c.lancerAutotune(0, t, nullptr, 0);
  for (int i = 0; i < 40; i++) seconde(c, t, 29.0f, 27.9f);
  seconde(c, t, 32.1f, 27.9f);
  seconde(c, t, 32.1f, 27.9f);
  VERIFIE(c.zone[0].autotune == AT_ECHEC && c.zone[0].defaut == DEF_AUCUN,
          "a 1 C du seuil de coupure pendant les impulsions : abandon, sans defaut");
  vider(c);

  // Sondes inversées : les impulsions de la zone 1 font monter la sonde de
  // la zone 2, au repos, et pas la sienne (trois lectures de suite).
  // Variantes : l'autre zone chauffe, est en défaut, n'a pas de mesure, ou
  // les deux sondes montent ensemble — aucune n'accuse personne.
  for (int cas = 0; cas < 6; cas++) {
    c = Controleur();
    preparer(c, t);
    if (cas == 2) c.declencherDefaut(1, DEF_FIGE);
    const float autre = cas == 1 ? 20.0f : 28.5f;  // cas 1 : l'autre zone, froide, chauffe ; sinon au repos
    if (cas == 3)
      c.mesure(0, 28.0f, t, 1.0f);
    else
      seconde(c, t, 28.0f, autre);
    c.lancerAutotune(0, t, nullptr, 0);
    for (int i = 0; i < 40; i++) {
      t += 1000;
      c.mesure(0, 28.0f, t, 1.0f);
      if (cas != 3) c.mesure(1, autre, t, 1.0f);
      c.avancer(t);
    }
    for (int i = 0; i < (cas == 5 ? 30 : 6); i++) {
      t += 1000;
      c.mesure(0, cas == 4 ? 28.0f + 0.3f * (i + 1) : 28.0f, t, 1.0f);
      // cas 5 : l'autre zone se refroidit et se met à chauffer pendant l'apprentissage
      c.mesure(1, cas == 5 ? 25.0f : autre + 0.3f * (i + 1), t, 1.0f);
      c.avancer(t);
    }
    const bool accuse = c.zone[0].defaut == DEF_INEFFICACE && c.zone[1].defaut == DEF_INEFFICACE &&
                        vider(c, NOTIF_DEFAUT, "sondes inversees") == 2;
    VERIFIE(cas == 0 ? accuse : !accuse && c.zone[0].defaut == DEF_AUCUN,
            cas == 0   ? "sondes inversees pendant les impulsions : les deux zones coupees"
            : cas == 1 ? "l'autre zone chauffe elle-meme : elle n'accuse rien"
            : cas == 2 ? "l'autre zone en defaut : elle ne compte pas"
            : cas == 3 ? "l'autre zone sans mesure a la premiere impulsion : elle ne compte pas"
            : cas == 4 ? "les deux sondes montent ensemble : rien d'inverse"
                       : "l'autre zone s'est mise a chauffer : elle ne compte plus");
    vider(c);
  }

  // Plaque muette lue toutes les deux secondes : les impulsions ne montrent
  // rien, on écoute la montée avec la sonde supposée la plus lente ; arrêtée
  // en route, puis menée à son terme : le modèle d'avant revient.
  for (int cas = 0; cas < 2; cas++) {
    c = Controleur();
    preparer(c, t);
    seconde(c, t, 26.0f, 27.9f, 2000);
    c.lancerAutotune(0, t, nullptr, 0);
    bool ecoute = false;
    for (int i = 0; i < 1500 && (c.zone[0].autotune == AT_ATTENTE || c.zone[0].autotune == AT_OSCILLE); i++) {
      seconde(c, t, 26.0f + 0.05f * (i % 2), 27.9f, 2000);
      if (c.zone[0].regul.modele().retard == RETARD_MAX) {
        ecoute = true;
        if (cas == 0) c.arreterAutotune(0);
      }
    }
    VERIFIE(
        ecoute && c.zone[0].regul.modele().retard == RETARD_DEFAUT && c.zone[0].regul.modele().appris == 0,
        cas == 0 ? "montee ecoutee arretee en route : le modele d'avant revient"
                 : "montee ecoutee sans rien d'appris : le modele d'avant revient");
    vider(c);
  }

  // Plaque oubliée (tapis ou substrat changé), d'abord en plein apprentissage :
  // l'apprentissage s'arrête, le modèle du prototype revient, et la zone
  // jamais apprise attend à nouveau de quoi apprendre comme un socle neuf.
  c = Controleur();
  preparerNeuf(c, t);
  for (int i = 0; i < 5; i++) seconde(c, t, 24.0f, 27.9f);
  const bool apprenait = c.zoneEnApprentissage() == 0;
  c.oublierPlaque(0);
  VERIFIE(apprenait && c.zoneEnApprentissage() == -1 && c.zone[0].autotune == AT_INACTIF &&
              !c.zone[0].apprTente && !c.zone[0].regul.modele().appris &&
              vider(c, NOTIF_AUTOTUNE, "plaque oubliee") == 1,
          "plaque oubliee en plein apprentissage : arret, modele du prototype, reapprise ensuite");
  {
    ModelePlaque m;
    modeleParDefaut(m);
    m.gain = 0.05f;
    m.retard = 90.0f;
    m.appris = 1;
    c.zone[1].regul.modele(m);
    c.zone[1].modeleModifie = true;
    c.zone[1].apprTente = true;
    c.oublierPlaque(1);
    VERIFIE(c.zone[1].regul.modele().retard == RETARD_DEFAUT && !c.zone[1].modeleModifie &&
                !c.zone[1].apprTente && c.zone[1].msAttenteAppr == 0,
            "plaque apprise oubliee : modele du prototype, rien a enregistrer, apprentissage a refaire");
    for (int i = 0; i < 5; i++) seconde(c, t, 24.0f, 24.0f);
    VERIFIE(c.zoneEnApprentissage() >= 0, "plaque oubliee, de la marge : elle se remet a apprendre");
  }
  vider(c);

  // Deux mesures au même instant : pas de division par zéro.
  c = Controleur();
  preparer(c, t);
  seconde(c, t, 28.0f, 27.9f);
  c.mesure(0, 28.0f, t, 1.0f);
  VERIFIE(isfinite(c.zone[0].demande), "deux mesures au meme instant : demande toujours finie");
  VERIFIE(c.finImpulsionMs(0) == 0 || c.tapisAllume(0), "tapis eteint : pas de fin d'impulsion");
  c.suspendre(true);
  c.avancer(t);
  VERIFIE(c.finImpulsionMs(0) == 0 && c.finImpulsionMs(1) == 0, "chauffe suspendue : aucune fin d'impulsion");
  c.suspendre(false);

  // Une chute qui continue : signalée une fois, pas à chaque fenêtre.
  c = Controleur();
  preparer(c, t);
  for (int i = 0; i < 300; i++) seconde(c, t, 30.0f, 27.9f);
  for (int i = 0; i < 600; i++) seconde(c, t, 30.0f - 0.01f * (i + 1), 27.9f);
  VERIFIE(vider(c, NOTIF_CHUTE) == 1, "chute qui continue : signalee une seule fois");
}

// Les réglages que le reste du firmware pose sur le contrôleur (controle.h), bornés à l'entrée.
static void testControleurAccesseurs() {
  printf("\n== Controleur : bornes des reglages poses de l'exterieur, et leurs lectures\n");
  static Controleur c;
  c = Controleur();
  preparer(c, 1000);
  c.decalageSaison(NAN);
  const bool pasUnNombre = c.decalageSaison() == 0.0f;
  c.decalageSaison(25.0f);
  const bool haut = c.decalageSaison() == 20.0f;
  c.decalageSaison(-25.0f);
  VERIFIE(pasUnNombre && haut && c.decalageSaison() == -20.0f,
          "decalage saisonnier : pas un nombre vaut 0, borne a +/-20 C");
  c.raccourcirJour(300);
  VERIFIE(c.raccourciJour() == 240, "journee d'hiver raccourcie de 4 h au plus");
  c.prechauffage(true);
  VERIFIE(c.prechauffage(), "prechauffage : se relit comme il a ete pose");
  c.zonePrioritaire(-1);
  const bool aucune = c.zonePrioritaire() == -1;
  c.zonePrioritaire((int8_t)NB_ZONES);
  VERIFIE(aucune && c.zonePrioritaire() == -1, "zone prioritaire negative ou inexistante : aucune");
  c.zonePrioritaire(1);
  VERIFIE(c.zonePrioritaire() == 1, "zone prioritaire valide : gardee");
  VERIFIE(c.forcerChauffe(0, 2000, 60000) && c.zoneForcee() == 0, "essai de chauffe lance");
  c.arreterForcage();
  VERIFIE(c.zoneForcee() == -1, "essai de chauffe arrete a la demande");
}

int main() {
  testAnneau();
  testFormat();
  testQr();
  testSoleilSignature();
  testSuivi();
  testLiaisons();
  testTraces();
  testReglagesGlobaux();
  testMajAuto();
  testReglagesZone();
  testProgramme();
  testControleurGardes();
  testControleurScenarios();
  testControleurApprentissage();
  testControleurAccesseurs();
  printf("\n=== %s (%d echec(s)) ===\n", echecs ? "DES RECOINS ONT ECHOUE" : "RECOINS DU FIRMWARE OK",
         echecs);
  return echecs ? 1 : 0;
}
