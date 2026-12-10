/* =============================================================================
   test-regulation.cpp — LE MODULE DE RÉGULATION SEUL, SUR PC
   -----------------------------------------------------------------------------
   ../src/regulation.cpp sans le Controleur : le filtre et la commande face à une
   plaque qui suit exactement leur modèle, puis à une plaque qui s'en écarte ;
   l'apprentissage par impulsions, l'écoute d'une montée (SUIVI), et chacun de
   leurs garde-fous (sonde qui dérive, réponse noyée dans le bruit, lectures
   parasites, mémoire pleine). Le banc de précision (precision.cpp) éprouve le
   tout dans le vrai Controleur, sur des milliers de plaques.

       make regulation
   ============================================================================= */

#include "../src/regulation.h"

#include <math.h>
#include <stdio.h>
#include <string.h>

static int echecs = 0;

static void verifier(const char *quoi, bool ok, const char *detail = "") {
  printf("   %s %-62s %s\n", ok ? "[ OK ]" : "[ECHEC]", quoi, detail);
  if (!ok) echecs++;
}

static void titre(const char *t) { printf("\n== %s\n", t); }

// Plaque qui suit le modèle du régulateur : chauffe b·u, pertes a·(x - air),
// sonde en retard tau. Lecture quantifiée comme un DS18B20, avec un bruit
// pseudo-aléatoire reproductible.
struct Plaque {
  double x = 20, y = 20, air = 20, b = 0.2, tau = 30, a = 1.0 / 600;
  uint32_t graine = 12345;
  double bruit = 0.0;  // crête à crête
  void regle(double t) { x = y = t; }
  void pas(double u, double dt) {
    const int n = (int)ceil(dt / 0.1);
    const double h = dt / n;
    for (int i = 0; i < n; i++) {
      x += h * (-a * (x - air) + b * u);
      y += h * (x - y) / tau;
    }
  }
  float lecture() {
    graine = graine * 1664525u + 1013904223u;
    const double alea = ((double)(graine >> 8) / 16777216.0 - 0.5) * bruit;
    return (float)(round((y + alea) / 0.0625) * 0.0625);
  }
};

static ModelePlaque modele(float gain, float retard, uint8_t appris = 1) {
  ModelePlaque m;
  modeleParDefaut(m);
  m.gain = gain;
  m.retard = retard;
  m.appris = appris;
  return m;
}

// ----------------------------------------------------------------- le modèle
static void testsModele() {
  titre("Modele de la plaque");
  ModelePlaque m;
  modeleParDefaut(m);
  verifier("valeurs du prototype par defaut",
           m.gain == GAIN_DEFAUT && m.retard == RETARD_DEFAUT && m.appris == 0);
  verifier("le modele par defaut est valide", modeleValide(m));
  verifier("gain trop faible refuse", !modeleValide(modele(GAIN_MIN / 2, 40)));
  verifier("gain trop fort refuse", !modeleValide(modele(GAIN_MAX * 2, 40)));
  verifier("retard trop court refuse", !modeleValide(modele(0.2f, RETARD_MIN / 2)));
  verifier("retard trop long refuse", !modeleValide(modele(0.2f, RETARD_MAX * 2)));
  verifier("drapeau « appris » abime refuse", !modeleValide(modele(0.2f, 40, 7)));
  verifier("gain non fini refuse", !modeleValide(modele(NAN, 40)));

  RegulateurZone r;
  r.modele(modele(5.0f, 40));
  verifier("un modele invalide ne remplace pas l'actuel", r.modele().gain == GAIN_DEFAUT);
  r.modele(modele(0.1f, 60));
  verifier("un modele valide est pris", r.modele().gain == 0.1f && r.modele().retard == 60.0f);
  char d[80];
  snprintf(d, sizeof d, "%.5f", r.partParDegre());
  verifier("un degre de plus coute pertes / gain", fabsf(r.partParDegre() - (1.0f / 600.0f) / 0.1f) < 1e-6f,
           d);
}

// ------------------------------------------------------------- le régulateur
static void testsDepart() {
  titre("Regulateur : depart, entrees impossibles, trous");
  RegulateurZone r;
  r.equilibreConnu(0.3f);
  verifier("avant toute mesure : l'equilibre connu", r.equilibre() == 0.3f && r.equilibreA(30.0f) == 0.3f);
  verifier("avant toute mesure : aucune perte estimee", r.pertes() == 0.0f);
  r.equilibreConnu(4.0f);
  const bool trop = r.equilibre() == 0.0f;
  r.equilibreConnu(-0.5f);
  verifier("un equilibre absurde (trop grand, negatif) est ramene a 0", trop && r.equilibre() == 0.0f);
  r.equilibreConnu(0.3f);
  verifier("mesure non finie : rien", r.pas(NAN, 30, 0, 1, 2) == 0.0f && !r.initialise());
  verifier("consigne non finie : rien", r.pas(25, NAN, 0, 1, 2) == 0.0f && !r.initialise());
  const float u0 = r.pas(25.0f, 30.0f, 0.0f, 1.0f, 2.0f);
  verifier("la premiere mesure sert de point de depart", r.initialise() && u0 == 0.0f && r.plaque() == 25.0f);
  char d[80];
  snprintf(d, sizeof d, "%.3f", r.equilibre());
  verifier("l'equilibre connu sert au depart", fabsf(r.equilibre() - 0.3f) < 1e-4f, d);
  verifier("equilibre a une temperature non finie : celui du depart", r.equilibreA(NAN) == 0.3f);
  r.pas(25.0f, 30.0f, 0.0f, 1.0f, 2.0f);
  r.pas(27.0f, 30.0f, 0.0f, 1.0f, 0.0f);
  verifier("temps nul : l'etat repart de la mesure", r.plaque() == 27.0f && r.demande() == 0.0f);
  r.pas(27.0f, 30.0f, 0.0f, 1.0f, 2.0f);
  r.pas(22.0f, 30.0f, 0.0f, 1.0f, 45.0f);
  verifier("45 s sans mesure : l'etat repart de la mesure", r.plaque() == 22.0f);
  r.reinitialiser();
  verifier("reinitialiser oublie l'etat", !r.initialise());
  r.pas(22.0f, 30.0f, NAN, NAN, 2.0f);
  const float u = r.pas(22.0f, 30.0f, NAN, NAN, 2.0f);
  verifier("chauffe et part d'alimentation non finies : bornees", u >= 0.0f && u <= 1.0f);
}

struct Bilan {
  float maxLu = -99, minLu = 99, maxRef = -99, minU = 9, maxU = -9;
  double somme = 0, n = 0;
};

// Boucle fermée sur la plaque p, du temps t0 à t1 (s), consigne c(t).
template <typename Consigne>
static Bilan boucle(RegulateurZone &r, Plaque &p, double t0, double t1, Consigne c, double fin0 = 0,
                    float servi = 1.0f) {
  Bilan b;
  float u = r.demande();
  for (double t = t0; t < t1; t += 2.0) {
    const float uApplique = u * servi;
    p.pas(uApplique, 2.0);
    const float lu = p.lecture();
    u = r.pas(lu, (float)c(t), uApplique, 1.0f, 2.0f);
    if (t >= fin0) {
      b.maxLu = fmaxf(b.maxLu, lu - (float)c(t));
      b.minLu = fminf(b.minLu, lu - (float)c(t));
      b.maxRef = fmaxf(b.maxRef, r.reference() - (float)c(t));
      b.somme += lu - c(t);
      b.n++;
    }
    b.minU = fminf(b.minU, u);
    b.maxU = fmaxf(b.maxU, u);
  }
  return b;
}

static void testsBoucle() {
  titre("Regulateur : boucle fermee sur une plaque conforme au modele");
  Plaque p;
  p.b = 0.2;
  p.tau = 40;
  p.air = 20;
  p.regle(20);
  p.bruit = 0.04;
  RegulateurZone r;
  r.modele(modele(0.2f, 40));
  r.pas(p.lecture(), 30, 0, 1, 2);
  Bilan b = boucle(r, p, 0, 3600, [](double) { return 30.0; });
  char d[96];
  snprintf(d, sizeof d, "sonde au plus %+.2f C, reference au plus %+.3f C", b.maxLu, b.maxRef);
  verifier("montee de 20 a 30 C : pas de depassement", b.maxLu <= 0.25f, d);
  verifier("la reference ne depasse jamais la consigne", b.maxRef <= 1e-4f, d);
  verifier("demande toujours entre 0 et 1", b.minU >= 0.0f && b.maxU <= 1.0f);
  b = boucle(r, p, 3600, 7200, [](double) { return 30.0; });
  snprintf(d, sizeof d, "de %+.2f a %+.2f C", b.minLu, b.maxLu);
  verifier("puis tenue a +/-0,2 C", b.minLu >= -0.2f && b.maxLu <= 0.2f, d);
  snprintf(d, sizeof d, "%.3f", r.equilibre());
  verifier("equilibre estime : la part qui tient 10 C au-dessus de l'air",
           fabsf(r.equilibre() - 10.0f / 600 / 0.2f) < 0.03f, d);
  verifier("pertes estimees positives", r.pertes() > 0.0f);
  verifier("aucune lecture ecartee sur une sonde saine", r.lecturesEcartees() == 0);

  // Rampe de 30 à 33 °C en 30 min : suivie sans retard grâce à sa pente.
  b = boucle(r, p, 7200, 9000, [](double t) { return 30.0 + 3.0 * (t - 7200) / 1800; }, 7400);
  snprintf(d, sizeof d, "de %+.2f a %+.2f C", b.minLu, b.maxLu);
  verifier("rampe de montee suivie a +/-0,3 C", b.minLu >= -0.3f && b.maxLu <= 0.3f, d);
  b = boucle(r, p, 9000, 10800, [](double) { return 33.0; });
  // Baisse de 33 à 28 °C : la référence descend au rythme du refroidissement.
  b = boucle(r, p, 10800, 10804, [](double) { return 28.0; });
  verifier("plaque bien au-dessus de la consigne : plus aucune chauffe", r.demande() == 0.0f);
  b = boucle(r, p, 10804, 14400, [](double) { return 28.0; });
  verifier("la reference ne passe jamais sous la nouvelle consigne", r.reference() >= 28.0f - 1e-4f);
  b = boucle(r, p, 14400, 18000, [](double) { return 28.0; });
  snprintf(d, sizeof d, "de %+.2f a %+.2f C", b.minLu, b.maxLu);
  verifier("puis tenue a 28 C", b.minLu >= -0.2f && b.maxLu <= 0.2f, d);
  // Rampe de descente lente : sa pente est suivie aussi.
  b = boucle(r, p, 18000, 21600, [](double t) { return 28.0 - 2.0 * (t - 18000) / 3600; }, 18200);
  snprintf(d, sizeof d, "de %+.2f a %+.2f C", b.minLu, b.maxLu);
  verifier("rampe de descente suivie a +/-0,3 C", b.minLu >= -0.3f && b.maxLu <= 0.3f, d);
}

static void testsEcarts() {
  titre("Regulateur : plaque differente du modele, alimentation partagee");
  // Plaque 30 % moins vive que le modèle, air plus froid : l'intégrale lente
  // efface l'écart restant.
  Plaque p;
  p.b = 0.14;
  p.tau = 40;
  p.air = 16;
  p.regle(16);
  p.bruit = 0.04;
  RegulateurZone r;
  r.modele(modele(0.2f, 40));
  r.pas(p.lecture(), 30, 0, 1, 2);
  boucle(r, p, 0, 7200, [](double) { return 30.0; });
  Bilan b = boucle(r, p, 7200, 10800, [](double) { return 30.0; });
  char d[96];
  snprintf(d, sizeof d, "ecart moyen %+.3f C, de %+.2f a %+.2f", b.somme / b.n, b.minLu, b.maxLu);
  verifier("plaque moins vive que son modele : tenue quand meme",
           fabs(b.somme / b.n) < 0.08 && b.maxLu <= 0.3f, d);
  snprintf(d, sizeof d, "%.4f", r.partIntegrale());
  verifier("l'integrale lente porte une part de la demande", fabsf(r.partIntegrale()) < 0.5f, d);

  // L'alimentation ne sert que la moitié de la demande : la plaque reste
  // froide, mais l'intégrale ne gonfle pas pour autant.
  Plaque q;
  q.b = 0.2;
  q.tau = 30;
  q.air = 20;
  q.regle(29.8);
  RegulateurZone s;
  s.modele(modele(0.2f, 30));
  s.pas(q.lecture(), 30, 0, 1, 2);
  boucle(s, q, 0, 600, [](double) { return 30.0; });
  const float ie0 = s.integrale();
  boucle(s, q, 600, 4200, [](double) { return 30.0; }, 0, 0.3f);
  snprintf(d, sizeof d, "integrale %.1f puis %.1f K.s", ie0, s.integrale());
  verifier("demande mal servie : l'integrale ne s'emballe pas", s.integrale() < ie0 + 30.0f, d);

  // Vitesse de montée : bornée en haut (3 °C/min), jamais nulle en bas.
  RegulateurZone v;
  v.modele(modele(0.9f, 20));
  v.pas(25, 30, 0, 1, 2);
  verifier("plaque tres vive : montee bornee a 0,05 C/s", fabsf(v.vitesseMontee(1.0f) - 0.05f) < 1e-6f);
  verifier("sans alimentation : une montee minimale reste", fabsf(v.vitesseMontee(0.0f) - 0.002f) < 1e-6f);
}

static void testsLectures() {
  titre("Regulateur : lectures parasites et sonde deplacee");
  Plaque p;
  p.regle(30);
  p.air = 20;
  RegulateurZone r;
  r.modele(modele(0.2f, 30));
  r.equilibreConnu(10.0f / 600 / 0.2f);
  r.pas(30, 30, 0, 1, 2);
  boucle(r, p, 0, 1200, [](double) { return 30.0; });
  const float x0 = r.plaque(), u0 = r.demande();
  const float u1 = r.pas(33.0f, 30.0f, u0, 1.0f, 2.0f);
  verifier("lecture parasite isolee : ecartee", r.lecturesEcartees() == 1 && fabsf(r.plaque() - x0) < 0.2f);
  verifier("la demande precedente tient encore une mesure", u1 == u0);
  r.pas(27.0f, 30.0f, u0, 1.0f, 2.0f);
  verifier("parasite dans l'autre sens : nouvel episode", r.lecturesEcartees() == 2);
  r.pas(30.0f, 30.0f, u0, 1.0f, 2.0f);
  r.pas(34.0f, 30.0f, u0, 1.0f, 2.0f);
  r.pas(34.0f, 30.0f, u0, 1.0f, 2.0f);
  r.pas(34.0f, 30.0f, u0, 1.0f, 2.0f);
  char d[64];
  snprintf(d, sizeof d, "plaque estimee %.2f C", r.plaque());
  verifier("trois lectures de suite : la sonde a vraiment bouge", r.plaque() > 33.0f && r.sonde() == 34.0f,
           d);
  verifier("perturbation estimee finie", isfinite(r.perturbation()));
}

static void testsRejouer() {
  titre("Regulateur : etat recalcule sur les mesures d'un apprentissage");
  Apprentissage a;
  RegulateurZone r;
  r.modele(modele(0.2f, 30));
  r.rejouer(a, false);
  verifier("aucune mesure : rien ne change", !r.initialise());
  // Une impulsion de 10 s, puis la sonde qui monte : la plaque est en avance.
  Plaque p;
  p.b = 0.2;
  p.tau = 30;
  p.regle(20);
  p.air = 20;
  float t = 0;
  for (int i = 0; i < 60; i++) {
    const float u = i >= 5 && i < 10 ? 1.0f : 0.0f;
    p.pas(u, 2.0);
    t += 2.0f;
    a.ajouterMesure(t, p.lecture(), u);
  }
  a.ajouterMesure(t, p.lecture(), 0.0f);           // même instant : ignoré
  a.ajouterMesure(t + 100.0f, p.lecture(), 0.0f);  // trou : ignoré
  r.equilibreConnu(0.0f);
  r.rejouer(a, false);
  char d[96];
  snprintf(d, sizeof d, "plaque %.2f (vraie %.2f), reference %.2f", r.plaque(), p.x, r.reference());
  verifier("plaque estimee pres de la vraie", fabsf(r.plaque() - (float)p.x) < 0.25f, d);
  verifier("sans regulation en cours, la reference repart de la sonde",
           fabsf(r.reference() - r.sonde()) < 1e-4f, d);
  // En cours de régulation : la référence est gardée.
  RegulateurZone s;
  s.modele(modele(0.2f, 30));
  s.pas(20.0f, 26.0f, 0, 1, 2);
  for (int i = 0; i < 30; i++) s.pas(20.0f, 26.0f, 0, 1, 2);
  const float ref = s.reference();
  s.rejouer(a, true);
  snprintf(d, sizeof d, "%.3f puis %.3f", ref, s.reference());
  verifier("pendant une montee ecoutee, la reference est gardee", s.reference() == ref, d);
  RegulateurZone neuf;
  neuf.modele(modele(0.2f, 30));
  neuf.rejouer(a, true);
  verifier("reference a garder, mais regulation pas encore partie : la sonde",
           neuf.initialise() && fabsf(neuf.reference() - neuf.sonde()) < 1e-4f);
}

// ------------------------------------------------------------ l'apprentissage
struct ResultatAppr {
  Apprentissage::Etat etat;
  ModelePlaque m;
  float depassement;
  int impulsions;
  bool ecoute;
};

// Apprentissage complet sur la plaque p, depuis le repos, vers cible. En SUIVI,
// un régulateur chauffe avec le modèle provisoire (comme le Controleur).
static ResultatAppr apprendre(Plaque p, float cible, double pasImpulsions = 2.0, double pasEcoute = 2.0) {
  Apprentissage a;
  ResultatAppr res = {};
  const bool lance = a.demarrer(1000, p.lecture(), cible);
  if (!lance) {
    res.etat = a.etat();
    return res;
  }
  RegulateurZone r;
  float u = 0;
  uint32_t ms = 1000;
  res.depassement = -99;
  for (int i = 0; i < 8000 && a.enCours(); i++) {
    const double pas = a.ecoute() ? pasEcoute : pasImpulsions;
    p.pas(u, pas);
    ms += (uint32_t)(pas * 1000);
    const float lu = p.lecture();
    res.depassement = fmaxf(res.depassement, lu - cible);
    const bool ecoutait = a.ecoute();
    float ua = a.pas(ms, lu, u, (float)pas);
    if (!ecoutait && a.ecoute()) {
      res.ecoute = true;
      ModelePlaque v, pr;
      modeleParDefaut(pr);
      if (a.provisoire(v)) {
        pr.gain = fminf(v.gain * 1.2f, GAIN_MAX);
        pr.retard = fminf(v.retard * 1.25f, RETARD_MAX);
      } else {
        pr.retard = RETARD_MAX;
      }
      r.modele(pr);
      r.rejouer(a, false);
    }
    if (a.ecoute()) ua = r.pas(lu, cible, u, 1.0f, (float)pas);
    u = ua;
  }
  res.etat = a.etat();
  res.m = a.resultat();
  res.impulsions = a.impulsions();
  return res;
}

static void testsApprentissage() {
  titre("Apprentissage par impulsions");
  Apprentissage a;
  verifier("pas assez de marge : refuse", !a.demarrer(0, 29.0f, 30.0f) && a.etat() == Apprentissage::INACTIF);
  verifier("inactif : aucune chauffe", a.pas(1000, 20.0f, 0.0f, 2.0f) == 0.0f && !a.enCours());
  ModelePlaque m;
  verifier("pas d'ecoute : pas de modele provisoire", !a.provisoire(m));
  verifier("rien d'appris : le modele par defaut", a.resultat().appris == 0);

  // Plaque du prototype : gain 0,25 K/s, sonde de 35 s.
  Plaque p;
  p.b = 0.25;
  p.tau = 35;
  p.air = 20;
  p.regle(20);
  p.bruit = 0.05;
  ResultatAppr r = apprendre(p, 30.0f);
  char d[120];
  snprintf(d, sizeof d,
           "gain %.3f K/s (vrai 0,25), retard %.0f s (vrai 35), %d impulsion(s), sonde au plus %+.2f",
           r.m.gain, r.m.retard, r.impulsions, r.depassement);
  verifier("plaque du prototype apprise", r.etat == Apprentissage::FINI && r.m.appris == 1, d);
  verifier("gain a 15 % pres", fabsf(r.m.gain - 0.25f) < 0.15f * 0.25f, d);
  verifier("retard a 30 % pres", fabsf(r.m.retard - 35.0f) < 0.3f * 35.0f, d);
  verifier("aucune impulsion ne fait approcher la cible", r.depassement < -1.0f, d);

  // Grand bac, 4 °C sous la cible : 0,004 K/s, sonde lente. Les impulsions
  // sûres ne font presque rien : on écoute la montée régulée.
  Plaque q;
  q.b = 0.004;
  q.tau = 90;
  q.air = 20;
  q.regle(20);
  q.bruit = 0.05;
  r = apprendre(q, 24.0f);
  snprintf(d, sizeof d, "gain %.4f K/s (vrai 0,004), retard %.0f s (vrai 90), %d impulsion(s), %s", r.m.gain,
           r.m.retard, r.impulsions, r.ecoute ? "montee ecoutee" : "sans ecoute");
  verifier("grand bac : montee ecoutee puis apprise", r.ecoute && r.etat == Apprentissage::FINI, d);
  verifier("gain du grand bac a 30 % pres", fabsf(r.m.gain - 0.004f) < 0.3f * 0.004f, d);
  verifier("jamais au-dessus de la cible", r.depassement <= 0.3f, d);

  // Sonde qui dérive encore (chauffe d'avant) : on attend qu'elle se pose,
  // dix minutes au plus.
  Plaque w;
  w.regle(20);
  w.x = 60;  // la plaque est encore très chaude : la sonde monte longtemps
  w.tau = 400;
  w.air = 20;
  w.a = 1.0 / 20000;
  r = apprendre(w, 40.0f);
  verifier("sonde qui monte encore apres 10 min : abandon",
           r.etat == Apprentissage::ECHEC && r.impulsions == 0);

  // Tapis débranché : aucune réponse, quelles que soient les impulsions.
  Plaque mort;
  mort.b = 0.0;
  mort.regle(20);
  mort.air = 20;
  mort.bruit = 0.06;
  r = apprendre(mort, 30.0f);
  snprintf(d, sizeof d, "%d impulsions, %s", r.impulsions, r.ecoute ? "montee ecoutee" : "sans ecoute");
  verifier("aucune reponse : rien d'appris", r.etat == Apprentissage::ECHEC && r.m.appris == 0, d);
  verifier("plusieurs impulsions tentees avant d'abandonner", r.impulsions >= 2, d);
}

static void testsApprentissageLimites() {
  titre("Apprentissage : memoire pleine, lectures rares, calcul seul");
  // Sonde lente lue quatre fois par seconde : la mémoire se remplit pendant
  // l'observation.
  Plaque p;
  p.b = 0.25;
  p.tau = 150;
  p.air = 20;
  p.regle(20);
  p.bruit = 0.05;
  ResultatAppr r = apprendre(p, 30.0f, 0.25);
  char d[96];
  snprintf(d, sizeof d, "gain %.3f, retard %.0f", r.m.gain, r.m.retard);
  verifier("memoire pleine pendant l'observation : on conclut", r.etat == Apprentissage::FINI, d);

  // Grand bac écouté avec deux mesures par seconde : la mémoire se remplit
  // pendant l'écoute (une mesure sur deux à la fin).
  Plaque q;
  q.b = 0.004;
  q.tau = 60;
  q.air = 20;
  q.regle(20);
  q.bruit = 0.05;
  r = apprendre(q, 24.0f, 2.0, 0.5);
  snprintf(d, sizeof d, "gain %.4f (vrai 0,004), etat %d", r.m.gain, (int)r.etat);
  verifier("memoire pleine pendant l'ecoute : on conclut", r.ecoute && r.etat == Apprentissage::FINI, d);

  // Bac si lourd que la montée écoutée ne rejoint pas la cible : 20 min au plus.
  Plaque lourd;
  lourd.b = 0.0022;
  lourd.tau = 60;
  lourd.air = 20;
  lourd.regle(20);
  lourd.bruit = 0.05;
  r = apprendre(lourd, 24.0f, 2.0, 4.0);
  snprintf(d, sizeof d, "gain %.4f (vrai 0,0022), etat %d", r.m.gain, (int)r.etat);
  verifier("montee trop lente : ecoute bornee, puis conclusion", r.ecoute && r.etat != Apprentissage::SUIVI,
           d);

  // Sonde très bruitée : le modèle n'explique pas les mesures.
  Plaque bruite;
  bruite.b = 0.25;
  bruite.tau = 35;
  bruite.air = 20;
  bruite.regle(20);
  bruite.bruit = 1.4;
  r = apprendre(bruite, 30.0f);
  snprintf(d, sizeof d, "etat %d, %d impulsion(s)", (int)r.etat, r.impulsions);
  verifier("sonde tres bruitee : rien d'appris", r.etat == Apprentissage::ECHEC, d);

  // Lectures très rapprochées et très bruitées : la mémoire est pleine avant
  // la fin de l'observation, et le calcul échoue.
  bruite.regle(20);
  r = apprendre(bruite, 30.0f, 0.25);
  snprintf(d, sizeof d, "etat %d", (int)r.etat);
  verifier("memoire pleine et mesures incoherentes : echec", r.etat == Apprentissage::ECHEC, d);
  // Tapis débranché, lectures parfaites et très rapprochées : plus de place
  // pour une autre impulsion.
  Plaque muet;
  muet.b = 0.0;
  muet.regle(20);
  muet.air = 20;
  r = apprendre(muet, 30.0f, 0.2);
  snprintf(d, sizeof d, "%d impulsion(s), etat %d", r.impulsions, (int)r.etat);
  verifier("plus de place en memoire : pas d'autre impulsion", r.impulsions == 1 && !r.m.appris, d);

  // Réponse faible et marge presque mangée par une dérive : on conclut sans
  // écouter de montée (lectures dictées).
  Apprentissage f;
  f.demarrer(0, 20.0f, 22.2f);
  uint32_t ms = 0;
  float uf = 0, tImp = -1;
  for (int i = 0; i < 400 && f.enCours(); i++) {
    ms += 2000;
    const float t = ms / 1000.0f;
    if (uf > 0 && tImp < 0) tImp = t;
    const float derive = tImp < 0 ? 0.0f : 0.004f * (t - tImp);
    uf = f.pas(ms, 20.0f + fminf(derive, 0.8f), uf, 2.0f);
  }
  snprintf(d, sizeof d, "etat %d", (int)f.etat());
  verifier("reponse floue et marge trop courte pour ecouter : fin", !f.enCours() && !f.ecoute(), d);

  // La sonde baisse après l'impulsion : aucun gain positif ne colle, rien de
  // net n'a été vu : une autre impulsion, plus longue.
  Apprentissage nb;
  nb.demarrer(0, 20.0f, 30.0f);
  ms = 0;
  float un = 0, tn = -1;
  for (int i = 0; i < 400 && nb.enCours() && nb.impulsions() < 2; i++) {
    ms += 2000;
    const float t = ms / 1000.0f;
    if (un > 0 && tn < 0) tn = t;
    const float baisse = tn < 0 ? 0.0f : 0.6f * (1.0f - expf(-(t - tn) / 30.0f));
    un = nb.pas(ms, 20.0f - baisse, un, 2.0f);
  }
  verifier("la sonde baisse apres l'impulsion : une autre, plus longue", nb.impulsions() == 2);

  // Réponse bien trop vive pour un socle (gain refusé) : une impulsion plus
  // forte serait dosée pour la plaque la plus légère imaginable, donc plus
  // courte que la première : on écoute plutôt la montée.
  Apprentissage vif;
  vif.demarrer(0, 20.0f, 24.0f);
  ms = 0;
  float uv = 0, tv = -1;
  for (int i = 0; i < 2000 && vif.enCours() && !vif.ecoute(); i++) {
    ms += 500;
    const float t = ms / 1000.0f;
    if (uv > 0 && tv < 0) tv = t;
    const float saut = tv < 0 ? 0.0f : 2.3f * (1.0f - expf(-(t - tv) / 8.0f));
    uv = vif.pas(ms, 20.0f + saut, uv, 0.5f);
  }
  verifier("reponse trop vive : pas d'autre impulsion, montee ecoutee",
           vif.impulsions() == 1 && vif.ecoute());

  // Première mesure 40 s après le départ : la ligne de base n'a qu'un point.
  Apprentissage a;
  a.demarrer(0, 20.0f, 30.0f);
  const float u = a.pas(40000, 20.0f, 0.0f, 40.0f);
  verifier("ligne de base d'un seul point : premiere impulsion quand meme", u == 1.0f);

  // Calcul seul, sur une réponse synthétique exacte.
  Apprentissage c;
  verifier("moins de 30 mesures : pas de calcul", !c.calculer());
  for (int i = 0; i < 29; i++) c.ajouterMesure((float)i * 2.0f, 20.0f, 0.0f);
  verifier("29 mesures : toujours pas", !c.calculer());
  Apprentissage plat;
  for (int i = 0; i < 100; i++) plat.ajouterMesure((float)i * 2.0f, 20.0f + 0.001f * i, 0.0f);
  verifier("aucune chauffe : rien a ajuster", !plat.calculer());
  Plaque e;
  e.b = 0.2;
  e.tau = 40;
  e.regle(20);
  e.air = 20;
  Apprentissage x;
  for (int i = 0; i < 150; i++) {
    const float uu = i >= 5 && i < 8 ? 1.0f : 0.0f;
    e.pas(uu, 2.0);
    x.ajouterMesure((float)(i + 1) * 2.0f, (float)e.y, uu);
  }
  const bool ok = x.calculer();
  snprintf(d, sizeof d, "gain %.4f, retard %.0f, residu %.4f", x.gainAjuste(), x.retardAjuste(), x.residu());
  verifier("reponse exacte : calcul juste",
           ok && x.residu() < 0.01f && fabsf(x.gainAjuste() - 0.2f) < 0.01f &&
               fabsf(x.retardAjuste() - 40.0f) < 4.0f,
           d);
  // Quelques lectures aberrantes (moins d'un dixième) : seconde passe sans elles.
  Apprentissage y;
  e.regle(20);
  for (int i = 0; i < 150; i++) {
    const float uu = i >= 5 && i < 8 ? 1.0f : 0.0f;
    e.pas(uu, 2.0);
    const float lu = (float)e.y + (i % 37 == 20 ? 2.0f : 0.0f);
    y.ajouterMesure((float)(i + 1) * 2.0f, lu, uu);
  }
  y.ajouterMesure(300.0f, (float)e.y, 0.0f);  // même instant que la précédente
  y.calculer();
  snprintf(d, sizeof d, "residu %.4f", y.residu());
  verifier("lectures aberrantes ecartees a la seconde passe", y.residu() < 0.05f, d);
  // Trop de lectures aberrantes : le modèle n'explique pas les mesures.
  Apprentissage z;
  e.regle(20);
  for (int i = 0; i < 150; i++) {
    const float uu = i >= 5 && i < 8 ? 1.0f : 0.0f;
    e.pas(uu, 2.0);
    const float lu = (float)e.y + (i % 3 == 0 ? 1.5f : 0.0f);
    z.ajouterMesure((float)(i + 1) * 2.0f, lu, uu);
  }
  verifier("mesures incoherentes : refuse", !z.calculer());
  // Plaque bien trop vive ou bien trop lente pour un socle : gain refusé.
  Plaque vive;
  vive.b = 2.0;
  vive.tau = 15;
  vive.regle(20);
  vive.air = 20;
  Apprentissage tropVive;
  for (int i = 0; i < 100; i++) {
    const float uu = i == 5 ? 1.0f : 0.0f;
    vive.pas(uu, 2.0);
    tropVive.ajouterMesure((float)(i + 1) * 2.0f, (float)vive.y, uu);
  }
  verifier("gain au-dela de 1 C/s : refuse", !tropVive.calculer());
  Plaque lente;
  lente.b = 0.001;
  lente.tau = 30;
  lente.regle(20);
  lente.air = 20;
  Apprentissage tropLente;
  for (int i = 0; i < 600; i++) {
    lente.pas(1.0, 2.0);
    tropLente.ajouterMesure((float)(i + 1) * 2.0f, (float)lente.y, 1.0f);
  }
  verifier("gain sous 0,002 C/s : refuse", !tropLente.calculer());
  Plaque paresseuse;
  paresseuse.b = 0.2;
  paresseuse.tau = 320;
  paresseuse.regle(20);
  paresseuse.air = 20;
  Apprentissage tropLongue;
  for (int i = 0; i < 300; i++) {
    const float uu = i >= 5 && i < 10 ? 1.0f : 0.0f;
    paresseuse.pas(uu, 2.0);
    tropLongue.ajouterMesure((float)(i + 1) * 2.0f, (float)paresseuse.y, uu);
  }
  const bool lenteOk = tropLongue.calculer();
  snprintf(d, sizeof d, "retard %.0f s, residu %.3f", tropLongue.retardAjuste(), tropLongue.residu());
  verifier(
      "sonde plus lente que tout : le retard le plus long admis",
      lenteOk && tropLongue.retardAjuste() <= RETARD_MAX && tropLongue.retardAjuste() > 0.9f * RETARD_MAX, d);
  Apprentissage plein;
  for (uint16_t i = 0; i < Apprentissage::NMAX; i++) plein.ajouterMesure((float)i, 20.0f, 0.0f);
  verifier("au-dela de la memoire : refuse", !plein.ajouterMesure(1e6f, 20.0f, 0.0f));
  verifier("pas en cours, rien a ecouter", !plein.enCours() && !plein.ecoute());
}

int main() {
  printf("=== Module de regulation (filtre, commande, apprentissage) ===\n");
  testsModele();
  testsDepart();
  testsBoucle();
  testsEcarts();
  testsLectures();
  testsRejouer();
  testsApprentissage();
  testsApprentissageLimites();
  printf("\n=== %s (%d echec%s) ===\n", echecs ? "DES TESTS ONT ECHOUE" : "TOUS LES TESTS PASSENT", echecs,
         echecs > 1 ? "s" : "");
  return echecs ? 1 : 0;
}
