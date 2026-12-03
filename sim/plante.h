/* =============================================================================
   plante.h — MODÈLE THERMIQUE FIN D'UNE ZONE, POUR LE BANC DE PRÉCISION
   -----------------------------------------------------------------------------
   Quatre masses : le tapis (silicone et résistance), la plaque sous la sonde,
   le reste de la plaque et ce qui pèse dessus (substrat, verre), et la sonde
   elle-même, serrée contre la plaque. C'est ce retard en cascade qui fait toute
   la difficulté de la régulation : la chaleur d'une impulsion arrive sur la
   sonde une à deux minutes plus tard, quand le tapis est déjà froid.

   Calé le 03/12/2026 sur le journal du prototype (terrarium.csv, du 30/11 au
   02/12) : rejoué avec l'ancien régulateur, ce modèle redonne l'écart moyen
   (+1,6 °C), la dispersion, la période des salves et leur hauteur (+3,3 à
   +4 °C) observés, de jour comme de nuit, sur les deux zones.
   ============================================================================= */
#ifndef PLANTE_H
#define PLANTE_H

#include <math.h>

struct Plante {
  float P = 21.53f;    // W du tapis
  float Cm = 26.9f;    // J/K tapis
  float Gm = 4.39f;    // W/K tapis -> plaque
  float Cp = 43.0f;    // J/K plaque autour de la sonde
  float Cr = 19.7f;    // J/K reste de la plaque, substrat (0 = absent)
  float Gr = 1.47f;    // W/K plaque <-> reste
  float kp = 0.086f;   // W/K plaque -> air
  float kr = 0.072f;   // W/K reste -> air
  float tauS = 37.4f;  // s : sonde serrée contre la plaque
  float Ta = 20.4f;    // °C air vu par la plaque
  float Tm = 20.4f, Tp = 20.4f, Tr = 20.4f, Ts = 20.4f;

  void regle(float t) { Tm = Tp = Tr = Ts = t; }
  // Gain à pleine puissance, une fois la chaleur répartie (K/s).
  float gain() const { return P / (Cm + Cp + Cr); }
  // Température atteinte à pleine puissance, à l'équilibre.
  float plafond() const { return Ta + P / (kp + kr); }

  // part : fraction du pas pendant laquelle le tapis est alimenté
  void pas(float part, float dt) {
    int n = (int)ceilf(dt / 0.25f);
    if (n < 1) n = 1;
    const float h = dt / (float)n;
    for (int i = 0; i < n; i++) {
      const float q = P * part;
      const float qmp = Gm * (Tm - Tp);
      const float qpr = Cr > 0.0f ? Gr * (Tp - Tr) : 0.0f;
      Tm += (q - qmp) * h / Cm;
      Tp += (qmp - qpr - kp * (Tp - Ta)) * h / Cp;
      if (Cr > 0.0f) Tr += (qpr - kr * (Tr - Ta)) * h / Cr;
      Ts += (Tp - Ts) * h / tauS;
    }
  }
};

#endif  // PLANTE_H
