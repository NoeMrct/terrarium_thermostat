/* =============================================================================
   simulateur.cpp — BANC D'ESSAI SUR PC
   -----------------------------------------------------------------------------
   Compile le VRAI cœur de régulation (../src/controle.cpp) avec un modèle thermique
   simplifié de terrarium, et rejoue des scénarios en accéléré. Permet de tester
   l'ordonnanceur, le PI, l'autotune et les diagnostics sans toucher au matériel
   ni attendre des heures.

       make && ./simulateur            (tous les scenarios, verdicts)
       ./simulateur --csv 2 > run.csv  (trace detaillee du scenario 2)

   Modèle : dT/dt = (P_chauffe − k·(T − T_ambiante)) / C
   Volontairement grossier — il sert à valider la LOGIQUE de commande, pas à
   prédire une température réelle. Un scénario qui passe ici reste à vérifier
   sur le matériel.
   ============================================================================= */

#include "../src/controle.h"
#include <stdio.h>
#include <string.h>
#include <math.h>
#include <stdlib.h>

// ------------------------- Modèle thermique ---------------------------------
/*  Deux masses thermiques : le tapis avec son substrat, et la sonde couplée à
    lui. Ce retard entre l'apport de chaleur et sa lecture est ce qui fait la
    difficulté réelle de la régulation — un modèle à une seule masse réagirait
    instantanément et donnerait une image trop flatteuse du comportement, en
    plus de rendre l'autotune par relais impossible à identifier.             */
struct Terrarium {
  float Tcoeur = 20.0f;  // tapis + substrat
  float T = 20.0f;       // sonde : ce que lit réellement le DS18B20
  float Tambiante = 20.0f;
  float puissance = 20.0f;       // W du tapis
  float capaciteCoeur = 900.0f;  // J/K
  float capaciteSonde = 120.0f;  // J/K
  float couplage = 0.9f;         // W/K entre le substrat et la sonde
  float pertes = 0.55f;          // W/K vers la pièce
  float rendement = 1.0f;        // 1.0 = tapis sain, 0.0 = tapis mort

  void regle(float t) { T = Tcoeur = t; }

  void pas(bool chauffe, float dtSec) {
    const float entree = chauffe ? puissance * rendement : 0.0f;
    const float versSonde = couplage * (Tcoeur - T);
    Tcoeur += (entree - pertes * (Tcoeur - Tambiante) - versSonde) * dtSec / capaciteCoeur;
    T += versSonde * dtSec / capaciteSonde;
  }
};

// ------------------------- Contexte de simulation ---------------------------
struct Sim {
  Controleur ctrl;
  Terrarium terra[NB_ZONES];
  uint32_t ms = 0;
  bool sondeDebranchee[NB_ZONES] = { false, false };
  bool sondeFigee[NB_ZONES] = { false, false };
  float valeurFigee[NB_ZONES] = { 0, 0 };
  // Quelle sonde physique lit chaque zone : { 1, 0 } = sondes inversées.
  uint8_t sondeDe[NB_ZONES] = { 0, 1 };
  // Deux zones dans le même terrarium : part de la chaleur du tapis 1 qui
  // réchauffe l'air autour de la sonde 2 (0 = terrariums séparés).
  float couplage12 = 0.0f;
  float ambianteBase = 20.0f;
  // Lectures imposées (pic parasite) : valeur et nombre de lectures restantes.
  float valeurImposee[NB_ZONES] = { 0, 0 };
  int lecturesImposees[NB_ZONES] = { 0, 0 };
  int nbTropChaud = 0;
  bool traceCsv = false;

  int nbDefauts = 0, nbDerives = 0, nbAutotunes = 0, nbChutes = 0, nbSansEffet = 0;
  char dernierTexte[200] = "";

  void init(float tDepart, float tAmbiante) {
    for (uint8_t z = 0; z < NB_ZONES; z++) {
      reglagesParDefaut(ctrl.cfg[z], z);
      terra[z].regle(tDepart);
      terra[z].Tambiante = tAmbiante;
    }
    ambianteBase = tAmbiante;
    // Les scénarios ci-dessous éprouvent la régulation et ses diagnostics :
    // l'apprentissage de la plaque a les siens (scénarios 10 et 13).
    ctrl.apprentissageAutomatique(false);
    ctrl.demarrer(0);
    ctrl.horloge(true, 12 * 60);  // plein jour par défaut
  }

  // Bruit de mesure : un DS18B20 reel ne rend jamais deux fois exactement la
  // meme valeur, sa repetabilite a court terme est de l'ordre de +/-0,05 C.
  // Sans ce bruit, un plateau thermique parfaitement plat serait pris pour une
  // sonde bloquee — un artefact du modele, pas du firmware.
  uint32_t alea = 12345;
  float bruit() {
    alea = alea * 1103515245u + 12345u;  // suite reproductible
    return ((float)((alea >> 16) & 0xFFFF) / 65535.0f - 0.5f) * 0.08f;
  }

  float lecture(uint8_t z) {
    if (lecturesImposees[z] > 0) {
      lecturesImposees[z]--;
      return valeurImposee[z];
    }
    if (sondeDebranchee[z]) return -127.0f;                 // DEVICE_DISCONNECTED_C
    if (sondeFigee[z]) return valeurFigee[z];               // vraie sonde bloquee
    return roundf((terra[z].T + bruit()) * 16.0f) / 16.0f;  // quantification 12 bits
  }

  void videNotifs() {
    Notification n;
    while (ctrl.prendreNotification(n)) {
      snprintf(dernierTexte, sizeof dernierTexte, "%s", n.texte);
      if (n.type == NOTIF_DEFAUT) nbDefauts++;
      if (n.type == NOTIF_DERIVE) nbDerives++;
      if (n.type == NOTIF_AUTOTUNE) nbAutotunes++;
      if (n.type == NOTIF_CHUTE) nbChutes++;
      if (n.type == NOTIF_SANS_EFFET) nbSansEffet++;
      if (n.type == NOTIF_TROP_CHAUD) nbTropChaud++;
      if (!traceCsv) printf("      [%7lus] %s\n", (unsigned long)(ms / 1000), n.texte);
    }
  }

  // Avance la simulation de `secondes` : une mesure toutes les 2 s (cadence
  // réelle des sondes), et entre deux mesures la boucle tourne toutes les
  // 50 ms, comme sur la carte : la chauffe est découpée en impulsions de
  // quelques centaines de millisecondes que le modèle doit voir passer.
  void avancer(float secondes) {
    const float dt = 2.0f;
    const uint32_t pasBoucle = 50;
    for (float t = 0; t < secondes; t += dt) {
      for (uint8_t z = 0; z < NB_ZONES; z++) ctrl.mesure(z, lecture(sondeDe[z]), ms, dt);
      for (uint32_t k = 0; k < 2000 / pasBoucle; k++) {
        ctrl.avancer(ms);
        if (couplage12 > 0.0f)
          terra[1].Tambiante = ambianteBase + couplage12 * (terra[0].Tcoeur - ambianteBase);
        for (uint8_t z = 0; z < NB_ZONES; z++) terra[z].pas(ctrl.tapisDeZone(z) >= 0, pasBoucle / 1000.0f);
        ms += pasBoucle;
      }
      videNotifs();
      if (traceCsv && ((uint32_t)t % 60) == 0) {
        printf("%lu", (unsigned long)(ms / 1000));
        for (uint8_t z = 0; z < NB_ZONES; z++)
          printf(",%.3f,%.3f,%.3f,%.1f", ctrl.zone[z].temperature, ctrl.zone[z].consigneEff,
                 ctrl.zone[z].demande, ctrl.duty(z));
        printf(",%d\n", ctrl.tapisActif());
      }
    }
  }
};

// ------------------------- Utilitaires de test ------------------------------
static int echecs = 0;

static void verifier(const char *quoi, bool ok, const char *detail = "") {
  printf("   %s %-58s %s\n", ok ? "[ OK ]" : "[ECHEC]", quoi, detail);
  if (!ok) echecs++;
}

static void titre(const char *t) { printf("\n== %s\n", t); }

// ============================ SCÉNARIOS =====================================

// 1. Montée en température et stabilisation d'une seule zone
static void scenarioStabilisation(bool csv) {
  titre("1. Stabilisation d'une zone (depart 20 C, cible 32 C, plaque apprise seule)");
  Sim s;
  s.traceCsv = csv;
  s.init(20.0f, 20.0f);
  s.ctrl.apprentissageAutomatique(true);
  s.ctrl.cfg[1].consigneJour = 20.0f;  // zone 2 neutralisée
  s.avancer(3.0f * 3600.0f);
  const float T = s.ctrl.zone[0].temperature;
  char d[96];
  snprintf(d, sizeof d, "T=%.2f C, duty=%.0f%%, modele %s", T, s.ctrl.duty(0),
           s.ctrl.zone[0].regul.modele().appris ? "appris" : "par defaut");
  verifier("plaque apprise au demarrage a froid", s.ctrl.zone[0].regul.modele().appris == 1, d);
  verifier("consigne atteinte a +/-0,25 C", fabsf(T - 32.0f) < 0.25f, d);
  verifier("aucun defaut declenche", s.nbDefauts == 0);
}

// 2. Les deux zones réclament en même temps : le multiplexage doit partager
static void scenarioPartage(bool csv) {
  titre("2. Deux zones en demande simultanee (partage des creneaux)");
  Sim s;
  s.traceCsv = csv;
  s.init(20.0f, 18.0f);
  s.avancer(4.0f * 3600.0f);
  const float d0 = s.ctrl.duty(0), d1 = s.ctrl.duty(1);
  char d[96];
  snprintf(d, sizeof d, "duty Z1=%.0f%% Z2=%.0f%% (T=%.1f / %.1f)", d0, d1, s.ctrl.zone[0].temperature,
           s.ctrl.zone[1].temperature);
  verifier("les deux zones recoivent du temps de chauffe", d0 > 5 && d1 > 5, d);
  verifier("jamais plus de 100 % de temps distribue", d0 + d1 <= 101.0f);
  verifier("les deux zones approchent leur consigne", fabsf(s.ctrl.zone[0].temperature - 32.0f) < 1.0f &&
                                                          fabsf(s.ctrl.zone[1].temperature - 28.0f) < 1.0f);
}

// 3. Partage proportionnel : une zone très demandeuse, une peu
static void scenarioProportionnalite(bool csv) {
  titre("3. Partage proportionnel (zone 1 froide, zone 2 deja a temperature)");
  Sim s;
  s.traceCsv = csv;
  s.init(20.0f, 20.0f);
  s.terra[1].regle(27.8f);   // zone 2 quasi a la consigne
  s.avancer(15.0f * 60.0f);  // la zone 1 monte encore (bac lourd : ~1 C/min à fond)
  const float d0 = s.ctrl.duty(0), d1 = s.ctrl.duty(1);
  char d[64];
  snprintf(d, sizeof d, "duty Z1=%.0f%% Z2=%.0f%%", d0, d1);
  verifier("la zone la plus en demande recoit davantage", d0 >= d1, d);
}

// 4. Sonde débranchée -> défaut verrouillé, chauffage coupé
static void scenarioSondeDebranchee(bool csv) {
  titre("4. Sonde debranchee en cours de route");
  Sim s;
  s.traceCsv = csv;
  s.init(28.0f, 20.0f);
  s.avancer(600);
  s.sondeDebranchee[0] = true;
  s.avancer(60);
  verifier("defaut SONDE declenche", s.ctrl.zone[0].defaut == DEF_SONDE);
  s.avancer(600);
  bool jamaisChauffee = true;
  for (int i = 0; i < 200; i++) {
    s.avancer(2);
    if (s.ctrl.tapisDeZone(0) >= 0) jamaisChauffee = false;
  }
  verifier("la zone en defaut ne recoit plus aucun creneau", jamaisChauffee);
  s.sondeDebranchee[0] = false;
  s.avancer(600);
  verifier("le defaut ne se leve pas tout seul", s.ctrl.zone[0].defaut == DEF_SONDE);
  s.ctrl.leverDefauts(s.ms);
  s.avancer(60);
  verifier("il se leve sur commande explicite", s.ctrl.zone[0].defaut == DEF_AUCUN);
}

// 5. Sonde figée -> avertissement puis défaut
static void scenarioSondeFigee(bool csv) {
  titre("5. Sonde figee (valeur identique pendant 30 min)");
  Sim s;
  s.traceCsv = csv;
  s.init(25.0f, 20.0f);
  s.ctrl.cfg[0].consigneJour = 25.5f;  // ecart faible : seul le diagnostic
  s.ctrl.cfg[1].consigneJour = 20.0f;  // "sonde figee" peut se declencher
  s.sondeFigee[0] = true;
  s.valeurFigee[0] = 25.0f;
  s.avancer(16.0f * 60.0f);
  verifier("avertissement emis a 15 min", s.ctrl.zone[0].figeSignale);
  verifier("pas encore de coupure", s.ctrl.zone[0].defaut == DEF_AUCUN);
  s.avancer(16.0f * 60.0f);
  verifier("defaut SONDE FIGEE a 30 min", s.ctrl.zone[0].defaut == DEF_FIGE);
}

// 6. Valeur 85,00 °C isolée : ne doit surtout pas passer pour une surchauffe
static void scenario85(bool csv) {
  titre("6. Valeur de reset 85,00 C du DS18B20");
  Sim s;
  s.traceCsv = csv;
  s.init(28.0f, 20.0f);
  s.avancer(120);
  s.sondeFigee[0] = true;
  s.valeurFigee[0] = 85.0f;
  s.avancer(4);  // 2 lectures parasites
  verifier("une valeur isolee est ignoree", s.ctrl.zone[0].defaut == DEF_AUCUN);
  s.avancer(6);  // ca persiste
  verifier("des repetitions declenchent un defaut SONDE", s.ctrl.zone[0].defaut == DEF_SONDE);
  verifier("jamais interprete comme une surchauffe", s.ctrl.zone[0].defaut != DEF_SURCHAUFFE);
}

// 7. Tapis mort : la chauffe est commandee mais la temperature descend.
static void scenarioTapisMort(bool csv) {
  titre("7. Tapis grille en cours de route (terrarium chaud qui refroidit)");
  Sim s;
  s.traceCsv = csv;
  s.init(32.0f, 20.0f);
  s.ctrl.cfg[1].consigneJour = 20.0f;
  s.avancer(300);
  s.terra[0].rendement = 0.0f;  // le tapis lache
  s.avancer(30.0f * 60.0f);
  verifier("alerte de derive emise avant le defaut", s.nbDerives >= 1);
  s.avancer(45.0f * 60.0f);
  verifier("alerte de chauffe sans effet emise", s.nbSansEffet >= 1);
  verifier("mais le chauffage n'est PAS coupe : ce diagnostic ne tranche pas",
           s.ctrl.zone[0].defaut == DEF_AUCUN);
}

// 7 bis. Cas limite assume : un tapis deja mort au demarrage, dans un terrarium
// deja a la temperature ambiante, ne fait rien descendre — il n'y a donc rien a
// observer. Seule l'alerte de derive peut le signaler.
static void scenarioTapisMortDepart(bool) {
  titre("7 bis. Tapis mort des le depart, terrarium deja a l'ambiante");
  Sim s;
  s.init(20.0f, 20.0f);
  s.terra[0].rendement = 0.0f;
  s.ctrl.cfg[1].consigneJour = 20.0f;
  s.avancer(40.0f * 60.0f);
  verifier("l'alerte de derive previent quand meme", s.nbDerives >= 1);
  // Le bruit de mesure suffit a ecarter le diagnostic « sonde bloquee », et
  // rien ne descend : aucune coupure n'est justifiee ici.
  verifier("pas de coupure : rien ne prouve la panne ici", s.ctrl.zone[0].defaut == DEF_AUCUN,
           nomDefaut(s.ctrl.zone[0].defaut));
}

// 8. Surchauffe : coupure absolue même si la régulation ne demande rien
static void scenarioSurchauffe(bool csv) {
  titre("8. Surchauffe (source de chaleur externe)");
  Sim s;
  s.traceCsv = csv;
  s.init(30.0f, 20.0f);
  s.avancer(60);
  s.terra[0].Tambiante = 50.0f;  // piece qui devient un four
  s.avancer(3.0f * 3600.0f);
  verifier("defaut SURCHAUFFE declenche", s.ctrl.zone[0].defaut == DEF_SURCHAUFFE);
  verifier("declenche sous le seuil configure", s.ctrl.zone[0].temperature >= s.ctrl.cfg[0].tempMax - 0.5f);
}

// 9. Cycle jour/nuit avec rampe
static void scenarioJourNuit(bool csv) {
  titre("9. Cycle jour/nuit et rampe de transition");
  Sim s;
  s.traceCsv = csv;
  s.init(32.0f, 22.0f);
  s.ctrl.horloge(true, 12 * 60);
  s.avancer(4);
  const float cJour = s.ctrl.zone[0].consigneEff;
  s.ctrl.horloge(true, 20 * 60 + 22);  // ~mi-rampe du soir (45 min)
  s.avancer(4);
  const float cRampe = s.ctrl.zone[0].consigneEff;
  s.ctrl.horloge(true, 23 * 60);
  s.avancer(4);
  const float cNuit = s.ctrl.zone[0].consigneEff;
  char d[80];
  snprintf(d, sizeof d, "jour %.1f -> rampe %.1f -> nuit %.1f", cJour, cRampe, cNuit);
  verifier("consignes jour et nuit distinctes", fabsf(cJour - 32.0f) < 0.01f && fabsf(cNuit - 26.0f) < 0.01f,
           d);
  verifier("la rampe interpole entre les deux", cRampe < cJour && cRampe > cNuit);
  // Le basculement noté au journal : au début de la rampe ; sans heure, rien.
  s.ctrl.horloge(true, 12 * 60);
  const int8_t pMidi = s.ctrl.periodeJour(0);
  s.ctrl.horloge(true, 20 * 60 + 1);
  const int8_t pSoir = s.ctrl.periodeJour(0);
  s.ctrl.horloge(true, 7 * 60 + 59);
  const int8_t pAube = s.ctrl.periodeJour(0);
  s.ctrl.horloge(true, 8 * 60);
  const int8_t pMatin = s.ctrl.periodeJour(0);
  s.ctrl.horloge(false, 0);
  verifier("periode : jour a midi et des 8:00, nuit des le debut de la rampe du soir et a 7:59",
           pMidi == 1 && pSoir == 0 && pAube == 0 && pMatin == 1);
  verifier("periode : inconnue sans heure fiable", s.ctrl.periodeJour(0) == -1);
  s.avancer(4);
  verifier("sans heure fiable, repli sur la consigne de jour",
           fabsf(s.ctrl.zone[0].consigneEff - 32.0f) < 0.01f);
}

// 10. Autotune
static void scenarioAutotune(bool csv) {
  titre("10. Apprentissage de la plaque a la demande (commande autotune)");
  Sim s;
  s.traceCsv = csv;
  s.init(31.0f, 20.0f);
  s.ctrl.cfg[1].consigneJour = 20.0f;
  s.avancer(60);  // premieres mesures valides
  char err[64];
  const bool lance = s.ctrl.lancerAutotune(0, s.ms, err, sizeof err);
  verifier("apprentissage accepte", lance, lance ? "" : err);
  verifier("sans marge, la zone attend de se refroidir", s.ctrl.zone[0].autotune == AT_ATTENTE);
  s.avancer(2.0f * 3600.0f);
  const ModelePlaque &m = s.ctrl.zone[0].regul.modele();
  const float vrai = s.terra[0].puissance / (s.terra[0].capaciteCoeur + s.terra[0].capaciteSonde);
  char d[120];
  snprintf(d, sizeof d, "gain %.4f K/s (plaque %.4f), retard %.0f s", m.gain, vrai, m.retard);
  verifier("apprentissage abouti", s.ctrl.zone[0].autotune == AT_FINI && m.appris == 1, d);
  verifier("gain appris a un facteur 2 pres", m.gain > 0.5f * vrai && m.gain < 2.0f * vrai, d);
  verifier("le modele est signale comme a sauvegarder", s.ctrl.zone[0].modeleModifie);
  if (s.ctrl.zone[0].autotune == AT_FINI) {
    s.avancer(2.0f * 3600.0f);
    char e[64];
    snprintf(e, sizeof e, "T=%.2f C", s.ctrl.zone[0].temperature);
    verifier("regulation stable avec le modele appris", fabsf(s.ctrl.zone[0].temperature - 32.0f) < 0.25f, e);
  }
  s.ctrl.arreterAutotune(0);
  verifier("arreter sans apprentissage en cours ne change rien", s.ctrl.zone[0].autotune == AT_FINI);
}

static void scenarioReglagesCorrompus(bool) {
  titre("11. Reglages corrompus en memoire");
  ReglagesZone r;
  memset(&r, 0xA5, sizeof r);  // NVS illisible
  char rapport[160] = "";
  const bool corrige = assainirReglages(r, 0, rapport, sizeof rapport);
  verifier("corruption detectee", corrige, rapport);
  char err[80];
  verifier("reglages assainis desormais valides", reglagesValides(r, err, sizeof err), err);

  ReglagesZone b;
  reglagesParDefaut(b, 0);
  b.tempMax = 30.0f;
  b.consigneJour = 35.0f;  // consigne au-dessus du seuil
  verifier("consigne au-dessus du seuil max refusee", !reglagesValides(b, err, sizeof err), err);
  assainirReglages(b, 0, rapport, sizeof rapport);
  verifier("puis corrigee automatiquement", reglagesValides(b, err, sizeof err));
}

// 12. Exclusion mutuelle : invariant central de tout le projet
static void scenarioExclusion(bool) {
  titre("12. Invariant : jamais deux tapis alimentes a la fois");
  Sim s;
  s.init(15.0f, 12.0f);  // conditions dures, forte demande
  bool ok = true;
  for (int i = 0; i < 5000; i++) {
    s.avancer(2);
    uint8_t n = 0, m = s.ctrl.masqueTapis();
    for (uint8_t b = 0; b < NB_TAPIS; b++)
      if (m & (1u << b)) n++;
    if (n > s.ctrl.limiteZones()) {
      ok = false;
      break;
    }
  }
  verifier("jamais plus de tapis allumes que la limite de puissance", ok);
  verifier("les deux zones ont bien ete servies", s.ctrl.duty(0) > 0 && s.ctrl.duty(1) > 0);
  s.ctrl.suspendre(true);
  s.avancer(120);
  verifier("mode suspendu (OTA) : tout coupe", s.ctrl.tapisActif() == -1);
}

// 13. L'autotune doit rester exploitable meme quand l'autre zone reclame de la
//     chaleur en meme temps : son relais a besoin de la pleine puissance.
static void scenarioAutotuneConcurrence(bool csv) {
  titre("13. Apprentissage pendant que l'autre zone reclame aussi");
  Sim s;
  s.traceCsv = csv;
  s.init(31.0f, 18.0f);
  s.terra[1].regle(20.0f);  // zone 2 tres froide : demande forte
  s.avancer(60);
  char err[64];
  const bool lance = s.ctrl.lancerAutotune(0, s.ms, err, sizeof err);
  verifier("apprentissage accepte", lance, lance ? "" : err);
  verifier("un seul apprentissage a la fois", !s.ctrl.lancerAutotune(1, s.ms, err, sizeof err));
  s.avancer(2.0f * 3600.0f);
  const ModelePlaque &m = s.ctrl.zone[0].regul.modele();
  char d[110];
  snprintf(d, sizeof d, "gain %.4f K/s, retard %.0f s, zone 2 a %.1f C", m.gain, m.retard,
           s.ctrl.zone[1].temperature);
  verifier("apprentissage abouti malgre la concurrence", s.ctrl.zone[0].autotune == AT_FINI, d);
  verifier("modele plausible", modeleValide(m) && m.appris == 1, d);
  verifier("le modele est signale comme a sauvegarder", s.ctrl.zone[0].modeleModifie);
  verifier("la zone 2 a quand meme ete chauffee", s.ctrl.duty(1) > 0.0f);
}

static void scenarioReposApresDefaut(bool) {
  titre("14. Repos du tapis apres une coupure sur defaut");
  Sim s;
  s.init(20.0f, 18.0f);
  s.avancer(300);
  s.sondeDebranchee[0] = true;
  s.avancer(30);
  verifier("zone 1 en defaut", s.ctrl.zone[0].defaut == DEF_SONDE);
  bool exclusif = true;
  for (int i = 0; i < 600; i++) {
    s.avancer(2);
    if (s.ctrl.tapisDeZone(0) >= 0) exclusif = false;
  }
  verifier("plus aucun tapis de la zone en defaut n'est alimente", exclusif);
  verifier("la zone saine continue de reguler", s.ctrl.duty(1) > 0.0f);
}

// 15. Avec une alimentation plus grosse, la limite des ~50 % par zone doit
//     disparaitre : les deux zones peuvent chauffer en meme temps.
static void scenarioLimitePuissance(bool csv) {
  titre("15. Limite de puissance relevee a deux zones simultanees");
  // Piece a 0 C : tenir 32 et 28 C demande environ 88 % et 77 % du temps de
  // chauffe, soit 165 % au total — impossible avec une seule zone a la fois.
  Sim a;
  a.traceCsv = csv;
  a.init(20.0f, 0.0f);
  a.avancer(4.0f * 3600.0f);
  Sim b;
  b.traceCsv = csv;
  b.init(20.0f, 0.0f);
  b.ctrl.limiterZones(2);
  b.avancer(4.0f * 3600.0f);
  char d[120];
  snprintf(d, sizeof d, "1 zone : %.2f/%.2f C — 2 zones : %.2f/%.2f C", a.ctrl.zone[0].temperature,
           a.ctrl.zone[1].temperature, b.ctrl.zone[0].temperature, b.ctrl.zone[1].temperature);
  verifier("les deux zones montent plus haut avec la limite relevee",
           b.ctrl.zone[0].temperature > a.ctrl.zone[0].temperature &&
               b.ctrl.zone[1].temperature > a.ctrl.zone[1].temperature,
           d);
  char e[110];
  snprintf(e, sizeof e, "1 zone : %.0f%%+%.0f%% — 2 zones : %.0f%%+%.0f%%", a.ctrl.duty(0), a.ctrl.duty(1),
           b.ctrl.duty(0), b.ctrl.duty(1));
  verifier("le total depasse 100 %, ce qu'une seule zone ne permet pas",
           a.ctrl.duty(0) + a.ctrl.duty(1) <= 101.0f && b.ctrl.duty(0) + b.ctrl.duty(1) > 120.0f, e);
  verifier("la limite par defaut reste a une seule zone", a.ctrl.limiteZones() == 1);
  verifier("un montage sous-dimensionne n'est jamais verrouille en panne",
           a.ctrl.zone[0].defaut == DEF_AUCUN && a.ctrl.zone[1].defaut == DEF_AUCUN);
  verifier("mais il est signale par une alerte de derive", a.nbDerives >= 1);
}

// 16. Mode maintenance : coupure temporaire avec reprise automatique.
static void scenarioMaintenance(bool) {
  titre("16. Mode maintenance temporise");
  Sim s;
  s.init(20.0f, 15.0f);
  s.avancer(600);
  verifier("le chauffage fonctionne avant", s.ctrl.duty(0) > 0);
  s.ctrl.maintenance(s.ms, 5);
  bool coupe = true;
  for (int i = 0; i < 120; i++) {
    s.avancer(2);
    if (s.ctrl.masqueTapis()) coupe = false;
  }
  verifier("tout est coupe pendant la maintenance", coupe);
  verifier("l'etat de maintenance est visible", s.ctrl.enMaintenance());
  s.avancer(6.0f * 60.0f);
  verifier("reprise automatique a l'echeance", !s.ctrl.enMaintenance());
  s.avancer(300);
  verifier("le chauffage est reparti", s.ctrl.masqueTapis() != 0 || s.ctrl.zone[0].demande > 0);
}

// 17. Chute brutale : terrarium ouvert en cours de regulation.
static void scenarioChuteBrutale(bool) {
  titre("17. Chute brutale de temperature");
  Sim s;
  s.init(32.0f, 22.0f);
  s.avancer(600);
  verifier("aucune alerte de chute au repos", s.nbChutes == 0);
  s.terra[0].pertes = 4.0f;  // porte grande ouverte
  s.avancer(400);
  verifier("chute detectee", s.nbChutes >= 1);
  verifier("aucun defaut declenche pour autant", s.ctrl.zone[0].defaut == DEF_AUCUN);
}

// 18. Decalage saisonnier applique aux consignes.
static void scenarioSaison(bool) {
  titre("18. Cyclage saisonnier");
  Sim s;
  s.init(30.0f, 22.0f);
  s.avancer(4);
  const float avant = s.ctrl.zone[0].consigneEff;
  s.ctrl.decalageSaison(-5.0f);
  s.avancer(4);
  const float apres = s.ctrl.zone[0].consigneEff;
  char d[64];
  snprintf(d, sizeof d, "%.1f -> %.1f C", avant, apres);
  verifier("les consignes descendent de 5 C", fabsf((avant - apres) - 5.0f) < 0.01f, d);
  s.ctrl.decalageSaison(-40.0f);  // reglage aberrant
  s.avancer(4);
  verifier("le decalage reste borne par les limites de securite", s.ctrl.zone[0].consigneEff >= CONSIGNE_MIN);
  s.ctrl.decalageSaison(0.0f);
}

// ============================ POINT D'ENTRÉE =================================

// 20. Endurance : une semaine entière, jour et nuit, pièce qui respire, un
// entretien le mardi, une sonde qui décroche dix minutes le jeudi — et le
// compteur millis() qui repasse par zéro au troisième jour, comme sur une carte
// qui tourne depuis 49 jours. Ce que les scénarios courts ne voient pas : une
// dérive lente, un compteur qui déborde, une fenêtre glissante qui se dérègle.
static void scenarioEndurance(bool csv) {
  titre("20. Endurance : 7 jours, cycle jour/nuit, ambiance variable, passage de millis() a zero");
  Sim s;
  s.traceCsv = csv;
  s.init(24.0f, 22.0f);
  s.ms = 0xFFFFFFFFu - 2u * 86400u * 1000u + 1000u;
  s.ctrl.demarrer(s.ms);
  float ecartMax = 0.0f;
  bool dutyValide = true;
  for (int jour = 0; jour < 7; jour++) {
    for (int heure = 0; heure < 24; heure++) {
      s.ctrl.horloge(true, (uint16_t)(heure * 60));
      for (uint8_t z = 0; z < NB_ZONES; z++)
        s.terra[z].Tambiante = 21.0f + 3.0f * sinf((heure - 6) / 24.0f * 6.2832f);
      if (jour == 1 && heure == 10) s.ctrl.maintenance(s.ms, 15);
      if (jour == 3 && heure == 14) { s.sondeDebranchee[0] = true; }
      if (jour == 3 && heure == 15) {
        s.sondeDebranchee[0] = false;
        s.ctrl.leverDefauts(s.ms);
      }
      s.avancer(3600.0f);
      // En régime établi (après la rampe du matin), la consigne doit être tenue.
      if (heure >= 12 && heure <= 18 && !(jour == 3 && heure <= 16))
        for (uint8_t z = 0; z < NB_ZONES; z++) {
          const float e = fabsf(s.ctrl.zone[z].temperature - s.ctrl.zone[z].consigneEff);
          if (e > ecartMax) ecartMax = e;
        }
      for (uint8_t z = 0; z < NB_ZONES; z++) {
        const float d = s.ctrl.duty(z);
        if (!(d >= 0.0f && d <= 100.0f)) dutyValide = false;
      }
    }
  }
  char d[80];
  snprintf(d, sizeof d, "ecart max %.2f C", ecartMax);
  verifier("la consigne est tenue a 0,6 C pres toute la semaine", ecartMax < 0.6f, d);
  // La sonde décrochée du jeudi est le seul défaut attendu.
  snprintf(d, sizeof d, "%d defaut(s)", s.nbDefauts);
  verifier("un seul defaut en 7 jours : la sonde debranchee du jeudi", s.nbDefauts == 1, d);
  verifier("la charge reste dans [0, 100] malgre le passage de millis() a zero", dutyValide);
  const float heures = s.ctrl.zone[0].secondesChauffe / 3600.0f;
  snprintf(d, sizeof d, "%.1f h de chauffe zone 1", heures);
  verifier("le cumul de chauffe est plausible sur une semaine", heures > 5.0f && heures < 120.0f, d);
  verifier(
      "les deux zones regulent encore (demande finie)",
      s.ctrl.zone[0].demande == s.ctrl.zone[0].demande && s.ctrl.zone[1].demande == s.ctrl.zone[1].demande);
}

// 21. Sondes inversées : chaque tapis chauffe la plaque où est posée la sonde
//     de l'autre zone. Sans contrôle croisé, l'une des zones chauffe sans fin
//     (jusqu'au bilame) pendant que l'autre croit avoir trop chaud.
static void scenarioSondesInversees(bool csv) {
  titre("21. Sondes inversees (chaque sonde sur la plaque de l'autre zone)");
  Sim s;
  s.traceCsv = csv;
  s.init(22.0f, 20.0f);
  s.sondeDe[0] = 1;
  s.sondeDe[1] = 0;
  float plaqueMax = 0.0f;
  uint32_t detection = 0;
  for (int i = 0; i < 2 * 3600 / 10 && !detection; i++) {
    s.avancer(10);
    for (uint8_t z = 0; z < NB_ZONES; z++)
      if (s.terra[z].Tcoeur > plaqueMax) plaqueMax = s.terra[z].Tcoeur;
    if (s.ctrl.zone[0].defaut == DEF_INEFFICACE || s.ctrl.zone[1].defaut == DEF_INEFFICACE) detection = s.ms;
  }
  char d[96];
  snprintf(d, sizeof d, "apres %lu min, plaque au plus a %.1f C", (unsigned long)(detection / 60000),
           plaqueMax);
  verifier("inversion detectee en moins d'une heure", detection != 0 && detection < 3600000UL, d);
  verifier("les deux zones sont coupees",
           s.ctrl.zone[0].defaut == DEF_INEFFICACE && s.ctrl.zone[1].defaut == DEF_INEFFICACE);
  verifier("aucune plaque n'a approche le seuil de coupure (40 C)", plaqueMax < 38.0f, d);
  bool chauffe = false;
  for (int i = 0; i < 300; i++) {
    s.avancer(2);
    if (s.ctrl.tapisDeZone(0) >= 0 || s.ctrl.tapisDeZone(1) >= 0) chauffe = true;
  }
  verifier("plus aucun tapis ne chauffe ensuite", !chauffe);
  verifier("le message parle d'inversion", strstr(s.dernierTexte, "inversees") != nullptr, s.dernierTexte);
}

// 22. Deux zones dans le même terrarium : le tapis 1 réchauffe aussi l'air de
//     la zone 2. Ce n'est pas une inversion : la sonde 1, posée sur son tapis,
//     monte bien avant l'autre.
static void scenarioCouplageLegitime(bool csv) {
  titre("22. Zones couplees dans un meme terrarium : pas de faux positif");
  Sim s;
  s.traceCsv = csv;
  s.init(20.0f, 20.0f);
  s.couplage12 = 0.6f;
  s.ctrl.cfg[1].consigneJour = 20.0f;  // la zone 2 ne chauffe jamais : elle subit
  s.avancer(4.0f * 3600.0f);
  char d[96];
  snprintf(d, sizeof d, "T1=%.1f C, T2=%.1f C, %d defaut(s)", s.ctrl.zone[0].temperature,
           s.ctrl.zone[1].temperature, s.nbDefauts);
  verifier("la zone 2 a bien pris de la chaleur sans chauffer", s.ctrl.zone[1].temperature > 21.5f, d);
  verifier("aucun defaut : la sonde 1 repondait a son tapis", s.nbDefauts == 0, d);
}

// 23. Nuit froide, tapis trop faible : la zone pousse à fond et ne monte plus.
//     L'autre zone, à l'équilibre, ne bouge pas : rien ne désigne une inversion.
static void scenarioTapisFaible(bool csv) {
  titre("23. Tapis trop faible pour la piece : alerte, mais pas de coupure");
  Sim s;
  s.traceCsv = csv;
  s.init(24.0f, 12.0f);
  s.terra[0].puissance = 6.0f;  // ne peut pas tenir 32 C dans une piece a 12 C
  s.terra[1].regle(27.9f);
  s.avancer(3.0f * 3600.0f);
  verifier("aucune coupure : ni la zone faible ni l'autre",
           s.ctrl.zone[0].defaut == DEF_AUCUN && s.ctrl.zone[1].defaut == DEF_AUCUN,
           nomDefaut(s.ctrl.zone[0].defaut));
}

// 24. Pic parasite : une lecture isolée à 45 C (au-delà du seuil de 40 C) ne
//     doit pas couper le chauffage ; la même valeur répétée, si.
static void scenarioPicIsole(bool csv) {
  titre("24. Pic de lecture isole (bit faux sur un long cable)");
  Sim s;
  s.traceCsv = csv;
  s.init(31.0f, 20.0f);
  s.avancer(300);
  s.valeurImposee[0] = 45.0f;
  s.lecturesImposees[0] = 1;
  s.avancer(10);
  verifier("une lecture isolee a 45 C est ignoree", s.ctrl.zone[0].defaut == DEF_AUCUN,
           nomDefaut(s.ctrl.zone[0].defaut));
  s.lecturesImposees[0] = 2;
  s.avancer(10);
  verifier("deux lectures de suite aussi", s.ctrl.zone[0].defaut == DEF_AUCUN);
  s.lecturesImposees[0] = 5;
  s.avancer(10);
  verifier("repetee, elle declenche la coupure de surchauffe", s.ctrl.zone[0].defaut == DEF_SURCHAUFFE,
           nomDefaut(s.ctrl.zone[0].defaut));
}

// 25. Canicule : la zone dépasse sa consigne sans chauffer. Alerte « trop
//     chaud » bien avant la coupure de surchauffe.
static void scenarioTropChaud(bool csv) {
  titre("25. Canicule : trop chaud sans chauffer");
  Sim s;
  s.traceCsv = csv;
  s.init(33.0f, 38.0f);
  s.ctrl.cfg[1].consigneJour = 36.0f;  // la zone 2 n'est pas concernee
  s.avancer(60.0f * 60.0f);
  char d[64];
  snprintf(d, sizeof d, "T=%.1f C pour 32 C", s.ctrl.zone[0].temperature);
  verifier("alerte « trop chaud » emise", s.nbTropChaud >= 1, d);
  verifier("aucune coupure : on reste sous le seuil de 40 C", s.ctrl.zone[0].defaut == DEF_AUCUN);
  s.terra[0].Tambiante = 25.0f;
  s.avancer(3.0f * 3600.0f);
  verifier("retour a la normale signale", !s.ctrl.zone[0].tropChaudActif);
}

// 26. Priorité : alimentation pour un seul tapis, deux zones qui réclament
//     tout. La zone prioritaire reçoit environ deux fois plus de créneaux.
static void scenarioPriorite(bool csv) {
  titre("26. Zone prioritaire quand l'alimentation ne suffit pas");
  Sim s;
  s.traceCsv = csv;
  s.init(18.0f, 10.0f);
  for (uint8_t z = 0; z < NB_ZONES; z++) s.terra[z].puissance = 8.0f;  // jamais rassasiees
  s.ctrl.zonePrioritaire(1);
  s.avancer(2.0f * 3600.0f);
  const float d0 = s.ctrl.duty(0), d1 = s.ctrl.duty(1);
  char d[64];
  snprintf(d, sizeof d, "Z1=%.0f%% Z2 (prioritaire)=%.0f%%", d0, d1);
  verifier("la zone prioritaire chauffe nettement plus", d1 > 1.5f * d0, d);
  verifier("l'autre n'est pas affamee", d0 > 15.0f, d);
}

// 27. Essai de chauffe (mise en service) : la zone forcée chauffe seule.
static void scenarioEssaiChauffe(bool csv) {
  titre("27. Essai de chauffe d'une zone");
  Sim s;
  s.traceCsv = csv;
  s.init(22.0f, 20.0f);
  const bool lance = s.ctrl.forcerChauffe(1, s.ms, 300000);
  bool autreChauffe = false, forceeChauffe = true;
  for (int i = 0; i < 140; i++) {
    s.avancer(2);
    if (s.ctrl.tapisDeZone(0) >= 0) autreChauffe = true;
    if (s.ctrl.tapisDeZone(1) < 0) forceeChauffe = false;
  }
  verifier("essai accepte", lance);
  verifier("la zone essayee chauffe en continu", forceeChauffe);
  verifier("l'autre zone, pourtant froide, attend", !autreChauffe);
  s.avancer(400);
  verifier("fin de l'essai a l'echeance", s.ctrl.zoneForcee() < 0);
  s.ctrl.declencherDefaut(0, DEF_SONDE);
  verifier("pas d'essai sur une zone en defaut", !s.ctrl.forcerChauffe(0, s.ms, 60000));
}

// 28. Jour et nuit calés sur le soleil.
static void scenarioSoleil(bool) {
  titre("28. Jour et nuit cales sur le soleil");
  Sim s;
  s.init(30.0f, 20.0f);
  s.ctrl.horairesSoleil(true, 7 * 60 + 10, 18 * 60 + 40);
  s.ctrl.horloge(true, 18 * 60);
  s.avancer(2);
  verifier("18:00 : encore le jour (coucher a 18:40)", fabsf(s.ctrl.zone[0].consigneEff - 32.0f) < 0.01f);
  s.ctrl.horloge(true, 20 * 60);
  s.avancer(2);
  verifier("20:00 : la nuit est la, alors que l'horaire fixe dirait jour",
           fabsf(s.ctrl.zone[0].consigneEff - 26.0f) < 0.01f);
  s.ctrl.horairesSoleil(true, 19 * 60, 7 * 60);
  verifier("lever apres coucher : horaires fixes conserves",
           !s.ctrl.soleilActif() && s.ctrl.debutJour(0) == 8 * 60);
  s.ctrl.horairesSoleil(false, 0, 0);
  verifier("desactive : retour aux horaires de chaque zone", s.ctrl.debutNuit(1) == 20 * 60);
}

// Quatre plages d'un jeu, consignes des deux zones.
static void plages(Programme &p, uint8_t jeu, const uint16_t debuts[4], const float z1[4], const float z2[4],
                   uint8_t n = 4) {
  static const char *noms[4] = { "Matin", "Pic", "Apres-midi", "Nuit" };
  p.nb[jeu] = n;
  for (uint8_t k = 0; k < n; k++) {
    p.plages[jeu][k].debut = debuts[k];
    p.plages[jeu][k].consigne[0] = z1[k];
    p.plages[jeu][k].consigne[1] = z2[k];
    snprintf(p.plages[jeu][k].nom, sizeof p.plages[jeu][k].nom, "%s", noms[k]);
  }
}

// Consigne de la zone 1 à une heure et un jour donnés (0 = dimanche).
static float consigneA(Sim &s, uint16_t minutes, uint8_t jour = 3) {
  s.ctrl.horloge(true, minutes, jour);
  return s.ctrl.consignePour(0);
}

// 29. Plages horaires (F5) : quatre par jour, le week-end à part.
static void scenarioPlages(bool) {
  titre("29. Plages horaires : quatre par jour, week-end a part");
  Sim s;
  s.init(30.0f, 22.0f);
  Programme &p = s.ctrl.prog;
  programmeParDefaut(p, s.ctrl.cfg);
  char err[100] = "";
  verifier("programme par defaut : jour et nuit de chaque zone, valide",
           p.nb[0] == 2 && p.plages[0][0].debut == 8 * 60 && p.plages[0][1].consigne[1] == 24.0f &&
               programmeValide(p, s.ctrl.cfg, err, sizeof err),
           err);
  p.actif = true;
  verifier("activer les plages par defaut ne change aucune consigne",
           consigneA(s, 12 * 60) == 32.0f && consigneA(s, 23 * 60) == 26.0f);
  const uint16_t d[4] = { 8 * 60, 11 * 60, 16 * 60, 20 * 60 };
  const float z1[4] = { 30.0f, 34.0f, 32.0f, 26.0f }, z2[4] = { 27.0f, 28.0f, 28.0f, 24.0f };
  plages(p, 0, d, z1, z2);
  const uint16_t dw[2] = { 9 * 60, 21 * 60 };
  const float w1[2] = { 31.0f, 25.0f }, w2[2] = { 27.0f, 23.0f };
  plages(p, 1, dw, w1, w2, 2);
  s.ctrl.cfg[0].rampeMinutes = 0;
  verifier("4 plages : 30 le matin, 34 au pic, 32 l'apres-midi, 26 la nuit",
           consigneA(s, 9 * 60) == 30.0f && consigneA(s, 13 * 60) == 34.0f &&
               consigneA(s, 17 * 60) == 32.0f && consigneA(s, 22 * 60) == 26.0f);
  verifier("la nuit se prolonge jusqu'a la premiere plage du lendemain", consigneA(s, 5 * 60) == 26.0f);
  s.ctrl.horloge(true, 13 * 60, 3);
  verifier("la zone 2 suit sa propre consigne de plage", s.ctrl.consignePour(1) == 28.0f);
  verifier("la plus fraiche est la nuit : periode nuit a 22:00, jour a 13:00",
           (s.ctrl.horloge(true, 22 * 60, 3), s.ctrl.periodeJour(0) == 0) &&
               (s.ctrl.horloge(true, 13 * 60, 3), s.ctrl.periodeJour(0) == 1));
  verifier("sans week-end distinct, samedi = semaine", consigneA(s, 13 * 60, 6) == 34.0f);
  p.weekend = true;
  verifier("week-end : ses deux plages samedi et dimanche",
           consigneA(s, 13 * 60, 6) == 31.0f && consigneA(s, 22 * 60, 0) == 25.0f);
  verifier("vendredi 23:00 : nuit de semaine ; samedi 05:00 : la nuit de vendredi continue",
           consigneA(s, 23 * 60, 5) == 26.0f && consigneA(s, 5 * 60, 6) == 26.0f);
  verifier("lundi 05:00 : la nuit du dimanche continue", consigneA(s, 5 * 60, 1) == 25.0f);
  s.ctrl.cfg[0].rampeMinutes = 60;
  const float mi = consigneA(s, 11 * 60 + 30);
  char det[48];
  snprintf(det, sizeof det, "11:30 -> %.2f", mi);
  verifier("rampe d'une plage a l'autre (30 -> 34 en 60 min)", fabsf(mi - 32.0f) < 0.01f, det);
  Controleur::Moment mo;
  s.ctrl.horloge(true, 13 * 60, 3);
  verifier("moment : 34 en cours depuis 120 min, 32 dans 180 min",
           s.ctrl.moment(0, mo) && mo.actuelle == 34.0f && mo.avant == 30.0f && mo.suivante == 32.0f &&
               mo.depuis == 120 && mo.dans == 180 && !mo.nuit);
  s.ctrl.horloge(false, 0);
  verifier("sans heure fiable, repli sur la consigne de jour de la zone", s.ctrl.consignePour(0) == 32.0f);
  Programme q = p;
  q.plages[0][1].debut = 8 * 60 + 5;
  verifier("refuse : deux debuts a moins de 15 min", !programmeValide(q, s.ctrl.cfg, err, sizeof err), err);
  q = p;
  q.plages[0][1].consigne[0] = 41.0f;
  verifier("refuse : consigne au-dessus de la coupure", !programmeValide(q, s.ctrl.cfg, err, sizeof err),
           err);
  q = p;
  q.nb[1] = 0;
  verifier("refuse : jeu sans plage", !programmeValide(q, s.ctrl.cfg, err, sizeof err), err);
  q = p;
  q.plages[0][0].consigne[0] = NAN;
  verifier("memoire abimee : retour au programme par defaut, inactif",
           assainirProgramme(q, s.ctrl.cfg) && !q.actif && q.nb[0] == 2);
}

// 30. Vacances (F6) : consignes plus basses, alertes plus tôt.
static void scenarioVacances(bool csv) {
  titre("30. Vacances : 2 C de moins, alertes des 2 C d'ecart");
  Sim s;
  s.traceCsv = csv;
  s.init(32.0f, 24.0f);
  s.ctrl.cfg[1].consigneJour = 24.0f;
  s.avancer(600);
  s.ctrl.vacances(true, -2.0f, true);
  s.avancer(4);
  verifier("consigne abaissee de 2 C", fabsf(s.ctrl.zone[0].consigneEff - 30.0f) < 0.01f);
  verifier("seuil de derive ramene a 2 C (3 C d'ordinaire)", s.ctrl.seuilDerive(0) == 2.0f);
  s.ctrl.vacances(true, -40.0f, false);
  verifier("decalage borne, alertes ordinaires sans l'option",
           s.ctrl.consignePour(0) >= 22.0f && s.ctrl.seuilDerive(0) == 3.0f);
  s.ctrl.vacances(true, 0.0f, true);
  // Tapis qui faiblit : 2,5 C sous la consigne, ce que le seuil ordinaire tait.
  s.terra[0].rendement = 0.0f;
  int derives = s.nbDerives;
  s.avancer(1800);
  verifier("derive annoncee a 2,5 C d'ecart pendant les vacances", s.nbDerives > derives);
  s.ctrl.vacances(false, 0.0f, false);
  verifier("fin des vacances : consigne et seuil d'origine",
           !s.ctrl.enVacances() && s.ctrl.seuilDerive(0) == 3.0f && s.ctrl.consignePour(0) == 32.0f);
}

// 31. Hiver (F9) : la journée raccourcie, moitié le matin, moitié le soir.
static void scenarioRaccourci(bool) {
  titre("31. Hiver : journee raccourcie d'une heure");
  Sim s;
  s.init(30.0f, 22.0f);
  s.ctrl.cfg[0].rampeMinutes = 0;
  s.ctrl.raccourcirJour(60);
  verifier("jour et nuit : jour de 08:30 a 19:30",
           consigneA(s, 8 * 60 + 20) == 26.0f && consigneA(s, 8 * 60 + 30) == 32.0f &&
               consigneA(s, 19 * 60 + 29) == 32.0f && consigneA(s, 19 * 60 + 30) == 26.0f);
  s.ctrl.cfg[0].debutJour = 10 * 60;
  s.ctrl.cfg[0].debutNuit = 11 * 60;
  s.ctrl.raccourcirJour(240);
  verifier("une heure de jour gardee quoi qu'il arrive", consigneA(s, 10 * 60 + 30) == 32.0f);
  s.ctrl.cfg[0].debutJour = 8 * 60;
  s.ctrl.cfg[0].debutNuit = 20 * 60;
  Programme &p = s.ctrl.prog;
  programmeParDefaut(p, s.ctrl.cfg);
  const uint16_t d[4] = { 8 * 60, 11 * 60, 16 * 60, 20 * 60 };
  const float z1[4] = { 30.0f, 34.0f, 32.0f, 26.0f }, z2[4] = { 27.0f, 28.0f, 28.0f, 24.0f };
  plages(p, 0, d, z1, z2);
  p.actif = true;
  s.ctrl.raccourcirJour(60);
  verifier("plages : le matin commence a 08:30, la nuit a 19:30, le pic ne bouge pas",
           consigneA(s, 8 * 60 + 29) == 26.0f && consigneA(s, 8 * 60 + 30) == 30.0f &&
               consigneA(s, 11 * 60) == 34.0f && consigneA(s, 19 * 60 + 30) == 26.0f);
  const uint16_t d2[2] = { 8 * 60, 8 * 60 + 40 };
  plages(p, 0, d2, z1, z2, 2);
  p.plages[0][1].consigne[0] = 26.0f;
  p.plages[0][1].consigne[1] = 24.0f;
  s.ctrl.raccourcirJour(240);
  Controleur::Moment mo;
  s.ctrl.horloge(true, 8 * 60 + 20, 3);
  verifier("deux plages proches : jamais a moins de 15 min l'une de l'autre",
           s.ctrl.moment(0, mo) && mo.actuelle == 30.0f && mo.depuis + mo.dans >= ECART_PLAGES_MIN);
  s.ctrl.raccourcirJour(0);
}

// 32. Préchauffage (F7) : la vitesse de montée s'apprend, la hausse commence
//     assez tôt pour que la consigne soit atteinte à l'heure dite.
static void scenarioPrechauffage(bool csv) {
  titre("32. Prechauffage : a la consigne a l'heure pile");
  Sim s;
  s.traceCsv = csv;
  s.init(22.0f, 20.0f);
  s.terra[0].capaciteCoeur = 6000.0f;  // un vrai bac : quelques degrés par heure
  s.ctrl.cfg[1].consigneJour = 20.0f;
  s.ctrl.cfg[1].consigneNuit = 20.0f;
  s.ctrl.cfg[0].rampeMinutes = 0;
  s.ctrl.horloge(true, 12 * 60, 3);
  s.ctrl.apprentissageAutomatique(true);
  s.avancer(3600);  // montée de 22 vers 32 : la plaque s'apprend, la vitesse s'en déduit
  char d[96];
  snprintf(d, sizeof d, "%.1f C/h (modele %s)", s.ctrl.zone[0].vitesseMontee,
           s.ctrl.zone[0].regul.modele().appris ? "appris" : "par defaut");
  verifier("vitesse de montee tiree du modele de la plaque apprise",
           s.ctrl.zone[0].regul.modele().appris && s.ctrl.zone[0].vitesseMontee != MONTEE_DEFAUT, d);
  const uint16_t avance = s.ctrl.avancePrechauffe(0, 6.0f);
  snprintf(d, sizeof d, "%u min pour 6 C", (unsigned)avance);
  verifier("avance proportionnelle a la hausse, bornee a 3 h",
           avance > 0 && avance <= AVANCE_MAX_MIN && s.ctrl.avancePrechauffe(0, 0.0f) == 0, d);
  // La nuit, puis le matin : sans préchauffage, 32 C à 08:00 seulement.
  s.ctrl.horloge(true, 7 * 60 + 50, 3);
  verifier("sans prechauffage : 26 C jusqu'a 08:00", s.ctrl.consignePour(0) == 26.0f);
  s.ctrl.prechauffage(true);
  const uint16_t a = s.ctrl.avancePrechauffe(0, 6.0f);
  uint16_t m = (uint16_t)(8 * 60 - a - 5);
  s.ctrl.horloge(true, m, 3);
  s.terra[0].regle(26.0f);
  s.avancer(600);  // la zone se pose sur la nuit
  verifier("avant la fenetre : encore la nuit", s.ctrl.consignePour(0) == 26.0f);
  m += 10;
  const int derives = s.nbDerives;
  while (m < 8 * 60) {  // une minute de simulation par minute d'horloge
    s.ctrl.horloge(true, ++m, 3);
    s.avancer(60);
  }
  snprintf(d, sizeof d, "%.2f C a 08:00 (avance %u min)", s.ctrl.zone[0].temperature, (unsigned)a);
  verifier("a 08:00, la zone est deja a sa consigne de jour, a 0,8 C pres",
           fabsf(s.ctrl.zone[0].temperature - 32.0f) < 0.8f, d);
  verifier("aucune derive annoncee pendant la montee anticipee", s.nbDerives == derives);
  s.ctrl.horloge(true, 20 * 60 + 10, 3);
  s.ctrl.cfg[0].rampeMinutes = 45;
  verifier("les baisses gardent leur rampe",
           s.ctrl.consignePour(0) > 26.0f && s.ctrl.consignePour(0) < 32.0f);
  s.ctrl.horloge(true, 8 * 60 + 10, 3);
  verifier("une hausse prechauffee ne repasse pas par la rampe", s.ctrl.consignePour(0) == 32.0f);
  s.ctrl.prechauffage(false);
}

int main(int argc, char **argv) {
  bool csv = false;
  int seul = 0;
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "--csv") && i + 1 < argc) {
      csv = true;
      seul = atoi(argv[++i]);
    }
  }

  void (*scenarios[])(bool) = { scenarioStabilisation,    scenarioPartage,
                                scenarioProportionnalite, scenarioSondeDebranchee,
                                scenarioSondeFigee,       scenario85,
                                scenarioTapisMort,        scenarioTapisMortDepart,
                                scenarioSurchauffe,       scenarioJourNuit,
                                scenarioAutotune,         scenarioReglagesCorrompus,
                                scenarioExclusion,        scenarioAutotuneConcurrence,
                                scenarioReposApresDefaut, scenarioLimitePuissance,
                                scenarioMaintenance,      scenarioChuteBrutale,
                                scenarioSaison,           scenarioEndurance,
                                scenarioSondesInversees,  scenarioCouplageLegitime,
                                scenarioTapisFaible,      scenarioPicIsole,
                                scenarioTropChaud,        scenarioPriorite,
                                scenarioEssaiChauffe,     scenarioSoleil,
                                scenarioPlages,           scenarioVacances,
                                scenarioRaccourci,        scenarioPrechauffage };
  const int n = sizeof(scenarios) / sizeof(scenarios[0]);

  if (csv) {
    if (seul < 1 || seul > n) {
      fprintf(stderr, "Scenario 1..%d\n", n);
      return 2;
    }
    printf("t_s,T1,cible1,demande1,duty1,T2,cible2,demande2,duty2,tapis\n");
    scenarios[seul - 1](true);
    return 0;
  }

  printf("=== Banc d'essai du thermostat de terrarium ===\n");
  for (int i = 0; i < n; i++) scenarios[i](false);

  printf("\n=== %s (%d echec%s) ===\n", echecs ? "DES TESTS ONT ECHOUE" : "TOUS LES TESTS PASSENT", echecs,
         echecs > 1 ? "s" : "");
  return echecs ? 1 : 0;
}
