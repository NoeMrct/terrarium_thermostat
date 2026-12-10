/* =============================================================================
   precision.cpp — BANC DE PRÉCISION DE LA RÉGULATION
   -----------------------------------------------------------------------------
   Exigence (Noé, 03/12/2026) : au moins 95 % du temps à ±0,5 °C de la consigne,
   et jamais plus de 1 °C au-dessus.

   Le VRAI Controleur (../src/controle.cpp, ../src/regulation.cpp) pilote ici deux
   plaques simulées finement (plante.h : tapis, plaque, reste de la plaque,
   sonde) : boucle toutes les 50 ms comme sur la carte, sonde DS18B20 lue toutes
   les 2 s (conversion de 750 ms, quantification de 0,0625 °C, bruit),
   alimentation qui n'allume qu'un tapis à la fois, minuterie qui coupe chaque
   impulsion à l'heure. Chaque plaque démarre sans modèle appris : le socle
   l'apprend seul, comme chez un client.

   Scénarios : démarrage à froid ; 48 h de jours et de nuits (rampes de 45 min,
   pièce qui varie, lampe du terrarium) ; changements de consigne ; porte
   ouverte ; animal couché sur la zone pendant trois heures.
   Plaques : celle du prototype (calée sur son journal), dix variantes, et des
   plaques tirées au hasard (de la plaque nue au grand bac, sondes de 6 à 120 s).

   Mesures, sur ce que lit la sonde, comme le bilan du Suivi :
   - à ±0,5 °C : part du temps, hors mise en température (après un démarrage
     ou un saut de consigne : 20 min, et jusqu'à entrer dans la bande, 2 h au
     plus), et hors de portée de la chauffe (trop chaud depuis 5 min sans
     chauffer : elle ne refroidit pas ; trop froid depuis 5 min à fond) ;
   - dépassement : le plus haut au-dessus de la consigne, hors refroidissement
     naturel après une baisse de consigne, et hors chaleur venue de l'air seul
     (chauffe coupée depuis 30 min).

       make precision                    porte bloquante de la CI
       ./banc-precision --mc 300         tirages au hasard en plus
       ./banc-precision --scenario porte --variante legere --trace > run.csv
       ./banc-precision --mc 1 --tirage 23 --scenario jour_nuit --trace --pas-trace 2
   ============================================================================= */

#include "../src/controle.h"
#include "plante.h"

#include <algorithm>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <vector>

static const float EXIGENCE_BANDE = 95.0f;       // % du temps à ±0,5 °C, au moins
static const float EXIGENCE_DEPASSEMENT = 1.0f;  // °C au-dessus, au plus
// Plaque du prototype et variantes : marge exigée en plus, pour qu'une
// régression se voie avant d'entamer l'exigence.
static const float VARIANTES_BANDE = 99.0f;
static const float VARIANTES_DEPASSEMENT = 0.7f;

// ------------------------------------------------------------------ plaques
static uint32_t g_graine = 1;
static float tirer(float lo, float hi) {
  g_graine = g_graine * 1103515245u + 12345u;
  return lo + (hi - lo) * (float)((g_graine >> 8) & 0xFFFF) / 65535.0f;
}
static float tirerLog(float lo, float hi) { return expf(tirer(logf(lo), logf(hi))); }

struct Variante {
  const char *nom;
  void (*appliquer)(Plante &p);
};
static void prototype(Plante &p) { p = Plante(); }
static void lourde(Plante &p) {
  prototype(p);
  p.Cp *= 4;
  p.Cr *= 5;
  p.kp *= 1.5f;
  p.kr *= 1.5f;
}
static void tresLourde(Plante &p) {
  prototype(p);
  p.Cp *= 8;
  p.Cr *= 10;
  p.Gr *= 2;
  p.kp *= 2;
  p.kr *= 2;
}
static void legere(Plante &p) {
  prototype(p);
  p.Cp *= 0.6f;
  p.Cm *= 0.8f;
}
static void sondeLente(Plante &p) {
  prototype(p);
  p.tauS = 80;
}
static void sondeRapide(Plante &p) {
  prototype(p);
  p.tauS = 10;
}
static void puissante(Plante &p) {
  prototype(p);
  p.P = 26;
}
static void faible(Plante &p) {
  prototype(p);
  p.P = 15;
}
static void pertesFortes(Plante &p) {
  prototype(p);
  p.kp *= 3;
  p.kr *= 3;
  p.Ta = 15;
}
static void isolee(Plante &p) {
  prototype(p);
  p.kp *= 0.5f;
  p.kr *= 0.5f;
}
static void masseLente(Plante &p) {
  prototype(p);
  p.Cr = 150;
  p.Gr = 0.4f;
}
static void auHasard(Plante &p) {
  prototype(p);
  p.P = tirer(14, 28);
  p.Cm = tirerLog(10, 60);
  p.Gm = tirerLog(1.5f, 8);
  p.Cp = tirerLog(25, 500);
  p.Cr = tirer(0, 1) < 0.3f ? 0 : tirerLog(10, 600);
  p.Gr = tirerLog(0.3f, 5);
  p.kp = tirerLog(0.03f, 0.4f);
  p.kr = p.Cr > 0 ? tirerLog(0.01f, 0.4f) : 0;
  p.tauS = tirerLog(6, 120);
  p.Ta = tirer(14, 24);
}

static const Variante VARIANTES[] = {
  { "prototype", prototype }, { "lourde", lourde },          { "tres_lourde", tresLourde },
  { "legere", legere },       { "sonde_lente", sondeLente }, { "sonde_rapide", sondeRapide },
  { "puissante", puissante }, { "faible", faible },          { "pertes_fortes", pertesFortes },
  { "isolee", isolee },       { "masse_lente", masseLente },
};
static const Variante HASARD = { "hasard", auHasard };

// ------------------------------------------------------------------ scénarios
struct Banc;
struct Scenario {
  const char *nom;
  float heures;
  void (*preparer)(Banc &b);
  void (*instant)(Banc &b, float t);  // ambiante, plante, consignes de l'utilisateur
};

struct Resultat {
  double n = 0, dans = 0, somme = 0, somme2 = 0;
  float depassement = -99, creux = 99;
  bool appris = false;
  float gain = 0, retard = 0;
};

struct Options {
  bool trace = false;
  int calages = 0;              // tours de boucle retenus 5 s de temps en temps (réseau)
  float pics = 0;               // probabilité d'une lecture parasite (±1,5 °C) par mesure
  float bruit = 0.06f;          // bruit crête à crête de la sonde (°C)
  uint32_t pasTraceMs = 60000;  // une ligne de trace par minute
  bool detail = false;          // tirages : montrer aussi les plaques non apprises
};

struct Banc {
  Controleur ctrl;
  Plante base[NB_ZONES], pl[NB_ZONES];
  uint32_t ms = 0;
  uint32_t alea = 987654321u;
  float hasard() {
    alea = alea * 1664525u + 1013904223u;
    return (float)(alea >> 8) / 16777216.0f;
  }
};

static void minuteHorloge(Banc &b, float t, float heureDepart) {
  const float h = fmodf(heureDepart + t / 3600.0f, 24.0f);
  const uint16_t minutes = (uint16_t)(h * 60.0f);
  b.ctrl.horloge(true, minutes, 3);
}

static void prepJour(Banc &b) {
  b.ctrl.cfg[0].consigneJour = 32;
  b.ctrl.cfg[1].consigneJour = 28;
  b.ctrl.horloge(true, 12 * 60, 3);
}
static void instDemarrage(Banc &b, float t) {
  for (uint8_t z = 0; z < NB_ZONES; z++) b.pl[z].Ta = b.base[z].Ta + 1.0f * sinf(t / 21600.0f * 6.2832f);
}

// Journée type : jour 8 h - 20 h (32/30), nuit (26/24), rampes de 45 min ;
// pièce entre -2,5 et +0,5 °C autour de sa valeur, lampe du terrarium qui
// réchauffe l'air de 2 °C le jour. Départ à 6 h du matin.
static void prepJourNuit(Banc &b) {
  const float jour[2] = { 32, 30 }, nuit[2] = { 26, 24 };
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    b.ctrl.cfg[z].consigneJour = jour[z];
    b.ctrl.cfg[z].consigneNuit = nuit[z];
    b.ctrl.cfg[z].debutJour = 8 * 60;
    b.ctrl.cfg[z].debutNuit = 20 * 60;
    b.ctrl.cfg[z].rampeMinutes = 45;
  }
  minuteHorloge(b, 0, 6.0f);
}
static void instJourNuit(Banc &b, float t) {
  minuteHorloge(b, t, 6.0f);
  const float h = fmodf(t / 3600.0f + 6.0f, 24.0f);
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    const float piece = b.base[z].Ta - 1.0f + 1.5f * sinf((h - 9.0f) / 24.0f * 6.2832f);
    float lampe;
    if (h < 8.0f)
      lampe = 2.0f * expf(-(h + 4.0f) * 3.0f);
    else if (h < 20.0f)
      lampe = 2.0f * (1.0f - expf(-(h - 8.0f) * 3.0f));
    else
      lampe = 2.0f * expf(-(h - 20.0f) * 3.0f);
    b.pl[z].Ta = piece + lampe;
  }
}

static void prepEchelons(Banc &b) {
  b.ctrl.cfg[0].consigneJour = 30;
  b.ctrl.cfg[1].consigneJour = 28;
  b.ctrl.horloge(true, 12 * 60, 3);
}
static void instEchelons(Banc &b, float t) {
  const float h = t / 3600.0f;
  float d = 0;
  if (h >= 1.0f) d = 3;
  if (h >= 3.0f) d = 0;
  if (h >= 5.0f) d = 1;
  if (h >= 6.0f) d = -1;
  b.ctrl.cfg[0].consigneJour = 30 + d;
  b.ctrl.cfg[1].consigneJour = 28 + d;
  for (uint8_t z = 0; z < NB_ZONES; z++) b.pl[z].Ta = b.base[z].Ta;
}

static void instPorte(Banc &b, float t) {
  const float h = t / 3600.0f;
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    float a = b.base[z].Ta;
    if (h >= 2.0f && h < 2.05f) a -= 6;    // porte ouverte 3 min
    if (h >= 4.0f && h < 4.1667f) a -= 4;  // puis 10 min
    b.pl[z].Ta = a;
  }
}

static void instAnimal(Banc &b, float t) {
  const float h = t / 3600.0f;
  const bool dessus = h >= 2.0f && h < 5.0f;  // un serpent de ~300 g couché sur la zone
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    b.pl[z].Ta = b.base[z].Ta;
    b.pl[z].Cp = b.base[z].Cp + (dessus ? 80.0f : 0.0f);
    b.pl[z].kp = b.base[z].kp + (dessus ? 0.12f : 0.0f);
  }
}

static const Scenario SCENARIOS[] = {
  { "demarrage", 6, prepJour, instDemarrage },   { "jour_nuit", 48, prepJourNuit, instJourNuit },
  { "echelons", 7, prepEchelons, instEchelons }, { "porte", 6, prepJour, instPorte },
  { "animal", 7, prepJour, instAnimal },
};

// ------------------------------------------------------------------ simulation
static void simuler(const Scenario &sc, const Variante &va, const Options &o, Resultat res[NB_ZONES]) {
  Banc b;
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    va.appliquer(b.base[z]);  // au hasard : une plaque différente par zone
    b.pl[z] = b.base[z];
    b.pl[z].regle(b.base[z].Ta);
    reglagesParDefaut(b.ctrl.cfg[z], z);
  }
  sc.preparer(b);
  b.ctrl.demarrer(0);

  const uint32_t pasMs = 50, fin = (uint32_t)(sc.heures * 3600000.0f);
  uint32_t prochaineMesure = 2000, finConversion = 0, derniereMesure = 0;
  bool conversion = false, pic[NB_ZONES] = {};
  float lu[NB_ZONES] = {};
  float consignePrec[NB_ZONES] = { NAN, NAN };
  float exclure[NB_ZONES] = { 1200, 1200 }, zeroDepuis[NB_ZONES] = {}, pleinDepuis[NB_ZONES] = {};
  float evenement[NB_ZONES] = {};  // démarrage ou dernier saut de consigne
  bool entree[NB_ZONES] = {};      // entrée dans la bande depuis l'événement
  bool refroidit[NB_ZONES] = {};
  uint32_t prochainCalage = 400000, finCalage = 0;
  uint32_t traceMs = 0;

  while (b.ms < fin) {
    const float t = b.ms / 1000.0f;
    sc.instant(b, t);
    // Boucle retenue par le réseau : ni mesure ni nouvelle impulsion, mais la
    // minuterie coupe toujours à l'heure prévue.
    bool retenue = false;
    if (o.calages) {
      if (b.ms >= prochainCalage) {
        finCalage = b.ms + 5000;
        prochainCalage = b.ms + 300000 + (uint32_t)(400000 * b.hasard());
      }
      retenue = b.ms < finCalage;
    }
    if (!retenue) {
      if (!conversion && b.ms >= prochaineMesure) {
        conversion = true;
        finConversion = b.ms + 750;
        for (uint8_t z = 0; z < NB_ZONES; z++) {
          lu[z] = roundf((b.pl[z].Ts + (b.hasard() - 0.5f) * o.bruit) * 16.0f) / 16.0f;
          pic[z] = o.pics > 0 && b.hasard() < o.pics;
          if (pic[z]) lu[z] += b.hasard() < 0.5f ? -1.5f : 1.5f;
        }
      }
      if (conversion && b.ms >= finConversion) {
        conversion = false;
        const float dt = (b.ms - derniereMesure) / 1000.0f;
        derniereMesure = b.ms;
        prochaineMesure = b.ms + 2000 - 750;
        for (uint8_t z = 0; z < NB_ZONES; z++) b.ctrl.mesure(z, lu[z], b.ms, dt);
        Notification n;
        while (b.ctrl.prendreNotification(n)) {
          if (o.trace) fprintf(stderr, "[%6.0f s] %s\n", t, n.texte);
        }
        // statistiques sur la mesure, comme le Suivi
        for (uint8_t z = 0; z < NB_ZONES; z++) {
          const ZoneEtat &s = b.ctrl.zone[z];
          const float c = s.consigneEff;
          if (consignePrec[z] == consignePrec[z]) {
            const float ds = c - consignePrec[z];
            if (fabsf(ds) > 0.2f) {  // saut franc
              exclure[z] = t + 1200;
              evenement[z] = t;
              entree[z] = false;
            }
            if (ds < -1e-6f) refroidit[z] = true;
          }
          consignePrec[z] = c;
          if (pic[z] || !(c == c)) continue;  // lecture parasite injectée : hors statistiques
          const float e = lu[z] - c;
          if (refroidit[z] && e <= 0.1f) refroidit[z] = false;
          if (s.demande > 0.001f) zeroDepuis[z] = t;
          if (s.demande < 0.999f) pleinDepuis[z] = t;
          const bool horsPortee = (e > 0.5f && t - zeroDepuis[z] >= 300) ||
                                  (e < -0.5f && t - pleinDepuis[z] >= 300);
          const bool airSeul = t - zeroDepuis[z] >= 1800;
          if (!refroidit[z] && !airSeul && t > 30 && e > res[z].depassement) res[z].depassement = e;
          if (!entree[z] && fabsf(e) <= 0.5f) entree[z] = true;
          const bool miseEnTemperature = t < exclure[z] || (!entree[z] && t - evenement[z] < 7200);
          if (!miseEnTemperature && !horsPortee) {
            res[z].n++;
            if (fabsf(e) <= 0.5f) res[z].dans++;
            res[z].somme += e;
            res[z].somme2 += e * e;
            if (e < res[z].creux) res[z].creux = e;
          }
        }
        if (o.trace && b.ms - traceMs >= o.pasTraceMs) {
          traceMs = b.ms;
          printf("%.0f", t);
          for (uint8_t z = 0; z < NB_ZONES; z++) {
            const ZoneEtat &s = b.ctrl.zone[z];
            printf(",%.3f,%.3f,%.3f,%.3f,%.3f,%.1f", lu[z], s.consigneEff, s.reference, s.plaque, s.demande,
                   b.ctrl.duty(z));
          }
          printf(",%.2f,%.2f,%.3f,%.3f,%.3f,%.3f\n", b.pl[0].Ta, b.pl[1].Ta, b.pl[0].Tp, b.pl[1].Tp,
                 b.pl[0].Tm, b.pl[1].Tm);
        }
      }
      b.ctrl.avancer(b.ms);
    }
    // Un tapis allumé chauffe jusqu'à la fin prévue de son impulsion au plus
    // (la minuterie), même si la boucle est retenue.
    for (uint8_t z = 0; z < NB_ZONES; z++) {
      float part = 0.0f;
      const int8_t tapis = b.ctrl.tapisDeZone(z);
      if (tapis >= 0) {
        const uint32_t finImp = b.ctrl.finImpulsionMs((uint8_t)tapis);
        const uint32_t jusqua = finImp == 0 ? b.ms + pasMs : std::min(b.ms + pasMs, finImp);
        part = jusqua > b.ms ? (float)(jusqua - b.ms) / (float)pasMs : 0.0f;
      }
      b.pl[z].pas(part, pasMs / 1000.0f);
    }
    b.ms += pasMs;
  }
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    const ModelePlaque &m = b.ctrl.zone[z].regul.modele();
    res[z].appris = m.appris;
    res[z].gain = m.gain;
    res[z].retard = m.retard;
  }
}

static float partDans(const Resultat &r) { return r.n ? (float)(100.0 * r.dans / r.n) : 0.0f; }

// ------------------------------------------------------------------ programme
int main(int argc, char **argv) {
  Options o;
  int mc = 40, tirage = -1;
  const char *seulScenario = nullptr, *seuleVariante = nullptr;
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "--mc") && i + 1 < argc)
      mc = atoi(argv[++i]);
    else if (!strcmp(argv[i], "--tirage") && i + 1 < argc)
      tirage = atoi(argv[++i]);
    else if (!strcmp(argv[i], "--scenario") && i + 1 < argc)
      seulScenario = argv[++i];
    else if (!strcmp(argv[i], "--variante") && i + 1 < argc)
      seuleVariante = argv[++i];
    else if (!strcmp(argv[i], "--trace"))
      o.trace = true;
    else if (!strcmp(argv[i], "--detail"))
      o.detail = true;
    else if (!strcmp(argv[i], "--pas-trace") && i + 1 < argc)
      o.pasTraceMs = (uint32_t)(atof(argv[++i]) * 1000.0);
    else if (!strcmp(argv[i], "--calages"))
      o.calages = 1;
    else if (!strcmp(argv[i], "--pics") && i + 1 < argc)
      o.pics = (float)atof(argv[++i]);
    else if (!strcmp(argv[i], "--bruit") && i + 1 < argc)
      o.bruit = (float)atof(argv[++i]);
  }
  if (o.trace)
    printf(
        "t_s,lu1,consigne1,ref1,plaque1,demande1,duty1,lu2,consigne2,ref2,plaque2,demande2,duty2,air1,air2,"
        "vraie_plaque1,vraie_plaque2,tapis1,tapis2\n");

  int echecs = 0;
  float pireBande = 100, pireDep = -99;
  // 1. Plaque du prototype et variantes : toutes, avec de la marge.
  if (tirage < 0) {
    printf("== Plaque du prototype et variantes (exigence avec marge : %.0f %% a +/-0,5 C, %.1f C au plus)\n",
           VARIANTES_BANDE, VARIANTES_DEPASSEMENT);
    for (const Scenario &sc : SCENARIOS) {
      if (seulScenario && strcmp(seulScenario, sc.nom)) continue;
      for (const Variante &va : VARIANTES) {
        if (seuleVariante && strcmp(seuleVariante, va.nom)) continue;
        Resultat r[NB_ZONES];
        simuler(sc, va, o, r);
        if (o.trace) continue;
        for (uint8_t z = 0; z < NB_ZONES; z++) {
          const float p = partDans(r[z]);
          const bool ok = p >= VARIANTES_BANDE && r[z].depassement <= VARIANTES_DEPASSEMENT;
          if (!ok) echecs++;
          pireBande = std::min(pireBande, p);
          pireDep = std::max(pireDep, r[z].depassement);
          const double moy = r[z].n ? r[z].somme / r[z].n : 0;
          printf(
              "   %s %-10s %-13s Z%u  %5.1f %%  depassement %+.2f C  creux %+.2f  ecart moyen %+.3f  "
              "(plaque %s : %.2f C/min, %.0f s)\n",
              ok ? "[ OK ]" : "[ECHEC]", sc.nom, va.nom, z + 1, p, r[z].depassement, r[z].creux, moy,
              r[z].appris ? "apprise" : "NON apprise", r[z].gain * 60.0f, r[z].retard);
        }
      }
    }
  }
  // 2. Plaques tirées au hasard : l'exigence elle-même.
  if (mc > 0 && !seuleVariante) {
    printf("\n== %d plaques tirees au hasard par scenario (exigence : %.0f %% a +/-0,5 C, %.1f C au plus)\n",
           tirage >= 0 ? 1 : mc, EXIGENCE_BANDE, EXIGENCE_DEPASSEMENT);
    std::vector<float> bandes, deps;
    int nonApprises = 0;
    for (const Scenario &sc : SCENARIOS) {
      if (seulScenario && strcmp(seulScenario, sc.nom)) continue;
      for (int k = tirage >= 0 ? tirage : 0; k < (tirage >= 0 ? tirage + 1 : mc); k++) {
        g_graine = 1000u + 7919u * (uint32_t)k;
        Resultat r[NB_ZONES];
        simuler(sc, HASARD, o, r);
        if (o.trace) continue;
        for (uint8_t z = 0; z < NB_ZONES; z++) {
          const float p = partDans(r[z]);
          bandes.push_back(p);
          deps.push_back(r[z].depassement);
          if (!r[z].appris) nonApprises++;
          const bool ok = p >= EXIGENCE_BANDE && r[z].depassement <= EXIGENCE_DEPASSEMENT;
          if (!ok) echecs++;
          if (!ok || tirage >= 0 || (o.detail && !r[z].appris)) {
            g_graine = 1000u + 7919u * (uint32_t)k;
            Plante q[NB_ZONES];
            for (uint8_t i = 0; i < NB_ZONES; i++) auHasard(q[i]);
            const Plante &p2 = q[z];
            printf(
                "   %s %s tirage %d Z%u : %.1f %%, depassement %+.2f C | P %.1f W, C %.0f J/K (tapis %.0f, "
                "plaque "
                "%.0f, reste %.0f), sonde %.0f s, air %.1f C | plaque %s : %.2f C/min, %.0f s\n",
                ok ? "[ OK ]" : "[ECHEC]", sc.nom, k, z + 1, p, r[z].depassement, p2.P, p2.Cm + p2.Cp + p2.Cr,
                p2.Cm, p2.Cp, p2.Cr, p2.tauS, p2.Ta, r[z].appris ? "apprise" : "NON apprise",
                r[z].gain * 60.0f, r[z].retard);
          }
        }
      }
    }
    if (!bandes.empty()) {
      std::sort(bandes.begin(), bandes.end());
      std::sort(deps.begin(), deps.end());
      const size_t n = bandes.size();
      printf(
          "   %zu zones : a +/-0,5 C pire %.1f %%, 1 %% des zones sous %.1f %%, mediane %.1f %% | "
          "depassement "
          "median %+.2f C, 1 %% au-dessus de %+.2f C, pire %+.2f C | %d plaques non apprises\n",
          n, bandes[0], bandes[n / 100], bandes[n / 2], deps[n / 2], deps[n - 1 - n / 100], deps[n - 1],
          nonApprises);
      pireBande = std::min(pireBande, bandes[0]);
      pireDep = std::max(pireDep, deps[n - 1]);
    }
  }
  if (o.trace) return 0;
  printf("\nPire cas : %.1f %% du temps a +/-0,5 C, depassement %+.2f C\n", pireBande, pireDep);
  printf(echecs ? "=== EXIGENCE NON TENUE (%d zones) ===\n" : "=== EXIGENCE TENUE ===\n", echecs);
  return echecs ? 1 : 0;
}
