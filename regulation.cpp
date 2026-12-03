/* =============================================================================
   regulation.cpp — RÉGULATION PAR MODÈLE DE LA PLAQUE (voir regulation.h)
   -----------------------------------------------------------------------------
   Réglages éprouvés par sim/precision.cpp : 95 % du temps à ±0,5 °C au moins et
   1 °C de dépassement au plus, sur la plaque du prototype et sur des centaines
   de plaques tirées au hasard (légères, lourdes, sondes lentes ou rapides, pièce
   froide, porte ouverte, animal couché sur la zone). Toucher à une valeur, c'est
   relancer `make precision`.
   ============================================================================= */
#include "regulation.h"

#include <string.h>
#ifdef DEBUG_APPRENTISSAGE
#include <stdio.h>
#endif

// ---- modèle ----------------------------------------------------------------
static const float PERTES = 1.0f / 600.0f;  // 1/s : la plaque perd sa chaleur en ~10 min

// ---- commande --------------------------------------------------------------
static const float VIVACITE = 1.0f / 60.0f;     // 1/s : la plaque rejoint la référence en ~1 min
static const float APPROCHE = 90.0f;            // s : approche finale de la consigne
static const float APPROCHE_PRUDENTE = 150.0f;  // s : tant que la plaque n'est pas apprise
static const float MONTEE_MAX = 0.05f;          // K/s : 3 °C par minute au plus
static const float INTEGRALE_TI = 900.0f;       // s : l'intégrale lente efface un biais en ~15 min
static const float PENTE_RAMPE_MAX = 0.01f;     // K/s : au-delà, c'est un saut et non une rampe
static const float COUPURE_AU_DESSUS = 0.4f;  // K : plaque estimée au-dessus de la consigne, plus de chauffe

// ---- filtre de Kalman ------------------------------------------------------
static const float Q_PLAQUE = 2e-4f;       // K²/s : ce que le modèle ne sait pas de la plaque
static const float Q_SONDE = 1e-6f;        // K²/s
static const float Q_PERTURB = 1e-6f;      // (K/s)²/s : vitesse à laquelle l'air ambiant peut changer
static const float R_MESURE = 6e-4f;       // K² : quantification 0,0625 °C et bruit du DS18B20
static const float ECART_ABERRANT = 0.5f;  // K au moins, et 6 écarts types
static const int8_t ABERRANTES_CONFIRMATION = 3;
static const float PAS_MAX = 2.0f;    // s : la prédiction avance par pas de 2 s au plus
static const float TROU_MAX = 30.0f;  // s sans mesure : l'état estimé ne vaut plus rien

static float borne(float v, float lo, float hi) { return !(v == v) ? lo : (v < lo ? lo : (v > hi ? hi : v)); }

void modeleParDefaut(ModelePlaque &m) {
  memset(&m, 0, sizeof m);
  m.gain = GAIN_DEFAUT;
  m.retard = RETARD_DEFAUT;
}

bool modeleValide(const ModelePlaque &m) {
  return m.gain >= GAIN_MIN && m.gain <= GAIN_MAX && m.retard >= RETARD_MIN && m.retard <= RETARD_MAX &&
         m.appris <= 1;
}

// ============================ RÉGULATEUR ======================================

void RegulateurZone::reinitialiser() { m_init = false; }

void RegulateurZone::modele(const ModelePlaque &m) {
  if (!modeleValide(m)) return;
  // L'équilibre se garde d'un modèle à l'autre : la plaque n'a pas changé de
  // température parce qu'on la connaît mieux.
  const float eq = m_init ? equilibre() : m_equilibreDepart;
  m_modele = m;
  if (m_init) m_d = PERTES * m_x - m_modele.gain * eq;
}

float RegulateurZone::pertes() const { return m_init ? PERTES * m_x - m_d : 0.0f; }

float RegulateurZone::partIntegrale() const { return (VIVACITE / INTEGRALE_TI) * m_ie / m_modele.gain; }

float RegulateurZone::vitesseMontee(float uMax) const {
  const float p = pertes();
  float v = 0.6f * (m_modele.gain * borne(uMax, 0.0f, 1.0f) - (p > 0.0f ? p : 0.0f));
  if (v > MONTEE_MAX) v = MONTEE_MAX;
  if (v < 0.002f) v = 0.002f;
  return v;
}

float RegulateurZone::equilibre() const {
  if (!m_init) return m_equilibreDepart;
  return borne((PERTES * m_x - m_d) / m_modele.gain, 0.0f, 1.0f);
}

float RegulateurZone::equilibreA(float t) const {
  if (!m_init || !(t == t)) return m_equilibreDepart;
  return borne((PERTES * t - m_d) / m_modele.gain, 0.0f, 1.0f);
}

float RegulateurZone::partParDegre() const { return PERTES / m_modele.gain; }

void RegulateurZone::demarrer(float mesure) {
  m_init = true;
  m_x = m_y = m_ref = mesure;
  m_refVit = 0;
  m_consigneConnue = false;
  m_d = PERTES * mesure - m_modele.gain * m_equilibreDepart;
  memset(m_P, 0, sizeof m_P);
  m_P[0][0] = 1.0f;
  m_P[1][1] = 0.01f;
  m_P[2][2] = 1e-4f;
  m_u = 0;
  m_ie = 0;
  m_manque = 0;
  m_ecartes = 0;
}

bool RegulateurZone::filtrer(float mesure, float uApplique, float dt) {
  const float a = PERTES, b = m_modele.gain, tau = m_modele.retard;

  // --- prédiction, par pas de 2 s au plus -----------------------------------
  const int n = (int)ceilf(dt / PAS_MAX);
  const float h = dt / (float)n;
  float P[3][3];
  memcpy(P, m_P, sizeof P);
  for (int k = 0; k < n; k++) {
    const float F[3][3] = { { 1.0f - a * h, 0.0f, h },
                            { h / tau, 1.0f - h / tau, 0.0f },
                            { 0.0f, 0.0f, 1.0f } };
    const float xn = m_x + h * (-a * m_x + m_d + b * uApplique);
    const float yn = m_y + h * (m_x - m_y) / tau;
    m_x = xn;
    m_y = yn;
    float FP[3][3], Pn[3][3];
    for (int i = 0; i < 3; i++)
      for (int j = 0; j < 3; j++) FP[i][j] = F[i][0] * P[0][j] + F[i][1] * P[1][j] + F[i][2] * P[2][j];
    for (int i = 0; i < 3; i++)
      for (int j = 0; j < 3; j++) Pn[i][j] = FP[i][0] * F[j][0] + FP[i][1] * F[j][1] + FP[i][2] * F[j][2];
    Pn[0][0] += Q_PLAQUE * h;
    Pn[1][1] += Q_SONDE * h;
    Pn[2][2] += Q_PERTURB * h;
    memcpy(P, Pn, sizeof P);
  }

  // --- correction par la mesure ---------------------------------------------
  const float S = P[1][1] + R_MESURE;
  const float inn = mesure - m_y;
  // Lecture aberrante (bit faux sur un long câble) : ignorée. Trois de suite
  // dans le même sens, c'est la température qui a vraiment bougé (sonde
  // déplacée, manipulée) : l'état estimé repart de la mesure.
  const float seuil = fmaxf(ECART_ABERRANT, 6.0f * sqrtf(S));
  if (fabsf(inn) > seuil) {
    const int8_t sens = inn > 0 ? 1 : -1;
    if (m_ecartes * sens < 0) m_ecartes = 0;  // changement de sens : nouvel épisode
    m_ecartes += sens;
    memcpy(m_P, P, sizeof m_P);
    if (m_ecartes * sens < ABERRANTES_CONFIRMATION) {
      m_ecarteesTotal++;
      return false;
    }
    m_x += inn;
    m_y = mesure;
    m_P[0][0] += 1.0f;
    m_P[1][1] += 0.01f;
    m_ecartes = 0;
    return false;
  }
  m_ecartes = 0;
  const float K0 = P[0][1] / S, K1 = P[1][1] / S, K2 = P[2][1] / S;
  m_x += K0 * inn;
  m_y += K1 * inn;
  m_d += K2 * inn;
  const float K[3] = { K0, K1, K2 };
  for (int i = 0; i < 3; i++)
    for (int j = 0; j < 3; j++) m_P[i][j] = P[i][j] - K[i] * P[1][j];
  for (int i = 0; i < 3; i++)
    for (int j = i + 1; j < 3; j++) m_P[i][j] = m_P[j][i] = 0.5f * (m_P[i][j] + m_P[j][i]);
  return true;
}

void RegulateurZone::rejouer(const Apprentissage &a, bool garderReference) {
  const uint16_t n = a.nbMesures();
  if (n == 0) return;
  const float ref = m_ref, refVit = m_refVit, consignePrec = m_consignePrec, ie = m_ie, u = m_u;
  const bool consigneConnue = m_consigneConnue;
  const uint32_t ecartees = m_ecarteesTotal;
  const bool garder = garderReference && m_init;
  demarrer(a.lecture(0));
  for (uint16_t i = 1; i < n; i++) {
    const float dt = a.instant(i) - a.instant(i - 1);
    if (dt > 0.0f && dt <= TROU_MAX) filtrer(a.lecture(i), borne(a.chauffe(i), 0.0f, 1.0f), dt);
  }
  m_ecarteesTotal = ecartees;  // déjà comptées, ou jugées par l'apprentissage
  m_ecartes = 0;
  if (garder) {
    m_ref = ref;
    m_refVit = refVit;
    m_consignePrec = consignePrec;
    m_consigneConnue = consigneConnue;
    m_ie = ie;
    m_u = u;
  } else {
    m_ref = m_y;
  }
}

float RegulateurZone::pas(float mesure, float consigne, float uApplique, float uMax, float dt) {
  if (!(mesure == mesure) || !(consigne == consigne)) return m_u = 0.0f;
  uApplique = borne(uApplique, 0.0f, 1.0f);
  uMax = borne(uMax, 0.0f, 1.0f);
  if (!m_init || !(dt > 0.0f) || dt > TROU_MAX) {
    demarrer(mesure);
    return m_u;
  }
  // une lecture écartée : la demande précédente tient encore une mesure
  if (!filtrer(mesure, uApplique, dt)) return m_u;
  const float tau = m_modele.retard;

  // --- référence : rejoint la consigne sans la dépasser ---------------------
  // Une rampe (jour/nuit) se suit sans retard, grâce à sa pente ; un saut se
  // rejoint en douceur, jamais plus vite que la plaque ne peut suivre.
  float pente = 0.0f;
  if (m_consigneConnue) {
    const float p = (consigne - m_consignePrec) / dt;
    if (fabsf(p) < PENTE_RAMPE_MAX) pente = p;
  }
  m_consignePrec = consigne;
  m_consigneConnue = true;
  const float approche = m_modele.appris ? APPROCHE : APPROCHE_PRUDENTE;
  const float e = consigne - m_ref;
  float v = pente + e / approche;
  if (v > 0.0f) {
    // assez lent pour que la plaque suive avec de la marge
    const float vHaut = vitesseMontee(uMax);
    if (v > vHaut) v = vHaut;
  } else {
    // la plaque ne refroidit que par ses pertes
    const float p = pertes();
    float vBas = 0.8f * (p > 0.0f ? p : 0.0f);
    if (vBas < 0.002f) vBas = 0.002f;
    if (v < -vBas) v = -vBas;
  }
  float nouvelle = m_ref + v * dt;
  if ((e > 0.0f && nouvelle > consigne) || (e < 0.0f && nouvelle < consigne)) nouvelle = consigne;
  m_refVit = (nouvelle - m_ref) / dt;
  m_ref = nouvelle;

  // --- commande --------------------------------------------------------------
  // La plaque devance la sonde de tau·r' pendant une rampe, sans jamais viser
  // au-delà de la consigne (une sonde lente la ferait sinon dépasser).
  float xr = m_ref + tau * m_refVit;
  if (m_refVit > 0.0f && xr > consigne) xr = consigne;
  if (m_refVit < 0.0f && xr < consigne) xr = consigne;
  const float ecart = xr - m_x;
  const float ki = VIVACITE / INTEGRALE_TI;
  float cmd = (m_refVit + PERTES * m_x - m_d + VIVACITE * ecart + ki * m_ie) / m_modele.gain;
  // L'intégrale n'avance qu'une fois la consigne rejointe (pendant une
  // approche, la plaque est volontairement en retard) et jamais quand la
  // commande bute dans le sens de l'écart.
  // Ni quand l'alimentation, partagée avec d'autres zones, n'a pas servi la
  // demande précédente : elle ne la servirait pas davantage, et la zone
  // prendrait la part des autres.
  m_manque += fminf(dt / 30.0f, 1.0f) * ((m_u - uApplique) - m_manque);
  const bool buteHaut = cmd >= 1.0f || m_manque > 0.05f;  // plus de chauffe ne viendrait pas
  const bool buteBas = cmd <= 0.0f;
  const bool regime = fabsf(consigne - m_ref) < 1e-3f && fabsf(ecart) < 0.5f;
  if (regime && !(ecart > 0.0f ? buteHaut : buteBas)) m_ie += ecart * dt;
  // Filet : une plaque nettement au-dessus de la consigne ne reçoit rien,
  // quoi que croie encore l'estimation de l'air (animal qui quitte la zone,
  // soleil...) : chaque seconde de chauffe s'ajouterait au dépassement.
  if (m_x > consigne + COUPURE_AU_DESSUS) cmd = 0.0f;
  m_u = borne(cmd, 0.0f, 1.0f);
  return m_u;
}

// ============================ APPRENTISSAGE ===================================

static const float B_PLUS_LEGERE = 0.8f;        // K/s : la plaque la plus légère imaginable
static const float PART_MARGE = 0.4f;           // part de la marge qu'une impulsion peut consommer
static const float LECTURE_MIN = 0.5f;          // K : sommet lu jugé assez net
static const float LECTURE_AJUSTEE_MIN = 0.3f;  // K : réponse ajustée assez nette (et 8 fois le bruit)
static const float BRUIT_REPONSE = 0.15f;       // K : ce que le bruit peut cacher d'une réponse
static const uint8_t IMPULSIONS_MAX = 4;
static const float IMPULSION_MIN = 2.0f, IMPULSION_MAX = 120.0f;  // s
static const float OBSERVATION_MAX = 300.0f;                      // s
static const float SUIVI_MARGE = 1.5f;         // K encore à monter pour que la montée renseigne
static const float SUIVI_MAX = 1200.0f;        // s : on écoute la montée 20 min au plus
static const float BASE_PENTE_MAX = 0.003f;    // K/s : au-delà, la sonde reçoit encore une chauffe d'avant
static const float BASE_ATTENTE_MAX = 600.0f;  // s
const float Apprentissage::MARGE_MIN = 2.0f;

bool Apprentissage::demarrer(uint32_t nowMs, float mesure, float cible) {
  if (!(cible - mesure >= MARGE_MIN)) {
    m_etat = INACTIF;
    return false;
  }
  m_cible = cible;
  m_etat = BASE;
  m_impulsions = 0;
  m_repMax = 0;
  m_energie = 0;
  m_aProvisoire = false;
  m_debutMs = nowMs;
  m_debutPhase = 0;
  m_n = 0;
  m_gain = m_retard = m_residu = NAN;
  return true;
}

bool Apprentissage::provisoire(ModelePlaque &m) const {
  modeleParDefaut(m);
  if (m_etat != SUIVI || !m_aProvisoire) return false;
  m.gain = m_provGain;
  m.retard = m_provRetard;
  return true;
}

ModelePlaque Apprentissage::resultat() const {
  ModelePlaque m;
  modeleParDefaut(m);
  if (m_etat == FINI) {
    m.gain = m_gain;
    m.retard = m_retard;
    m.appris = 1;
  }
  return m;
}

bool Apprentissage::ajouterMesure(float t, float y, float u) {
  if (m_n >= NMAX) return false;
  m_t[m_n] = t;
  m_y[m_n] = y;
  m_u[m_n] = u;
  m_n++;
  return true;
}

float Apprentissage::reponse(uint16_t i) const { return m_y[i] - (m_baseA + m_baseC * (m_t[i] - m_t[0])); }

float Apprentissage::lancer(float t, float duree) {
  m_duree = borne(duree, IMPULSION_MIN, IMPULSION_MAX);
#ifdef DEBUG_APPRENTISSAGE
  fprintf(stderr, "  [appr] t=%.0f impulsion %u : %.1f s (repMax %.3f, energie %.1f)\n", t, m_impulsions + 1,
          m_duree, m_repMax, m_energie);
#endif
  m_energie = 0;
  m_impulsions++;
  m_etat = IMPULSION;
  m_debutPhase = t;
  return 1.0f;
}

float Apprentissage::pas(uint32_t nowMs, float mesure, float uApplique, float dt) {
  if (!enCours()) return 0.0f;
  const float t = (float)(nowMs - m_debutMs) / 1000.0f;
  uApplique = borne(uApplique, 0.0f, 1.0f);
  if (m_etat == SUIVI) {
    // On écoute la montée sous la régulation ordinaire. Quand la mémoire se
    // remplit, une mesure sur deux : la chauffe des deux pas se cumule alors.
    if (m_n > NMAX - 150) {
      m_saute = !m_saute;
      if (m_saute) {
        m_energie += uApplique * dt;
        return 0.0f;
      }
    }
    // (des mesures, il y en a : les impulsions en ont laissé)
    if (m_energie > 0.0f) {
      const float dtPrec = fmaxf(t - m_t[m_n - 1], dt);
      uApplique = borne((uApplique * dt + m_energie) / dtPrec, 0.0f, 1.0f);
      m_energie = 0.0f;
    }
    const bool plein = !ajouterMesure(t, mesure, uApplique);
    if (plein || t - m_debutPhase >= SUIVI_MAX || m_cible - mesure < 0.3f) m_etat = calculer() ? FINI : ECHEC;
    return 0.0f;
  }
  if (!ajouterMesure(t, mesure, uApplique)) {
    m_etat = calculer() ? FINI : ECHEC;
    return 0.0f;
  }
  if (m_etat == IMPULSION || m_etat == OBSERVATION) m_energie += uApplique * dt;
  const float ecoule = t - m_debutPhase;

  if (m_etat == BASE) {
    if (ecoule < 30.0f) return 0.0f;
    // Ligne de base : la plaque dérive peut-être déjà (pièce qui se refroidit).
    float st = 0, sy = 0, stt = 0, sty = 0;
    for (uint16_t i = 0; i < m_n; i++) {
      const float ti = m_t[i] - m_t[0];
      st += ti;
      sy += m_y[i];
      stt += ti * ti;
      sty += ti * m_y[i];
    }
    const float den = m_n * stt - st * st;
    m_baseC = den > 0.0f ? (m_n * sty - st * sy) / den : 0.0f;
    m_baseA = (sy - m_baseC * st) / m_n;
    // Une sonde qui monte encore reçoit la chaleur d'une chauffe d'avant : la
    // prolonger en ligne droite fausserait toutes les réponses. On attend
    // qu'elle se pose (10 min au plus), en repartant d'une mémoire vide.
    if (m_baseC > BASE_PENTE_MAX) {
      if (t >= BASE_ATTENTE_MAX) {
        m_etat = ECHEC;
        return 0.0f;
      }
      m_t[0] = m_t[m_n - 1];
      m_y[0] = m_y[m_n - 1];
      m_u[0] = m_u[m_n - 1];
      m_n = 1;
      m_debutPhase = t;
      return 0.0f;
    }
    // Première impulsion : sans risque même sur la plaque la plus légère.
    return lancer(t, PART_MARGE * (m_cible - mesure) / B_PLUS_LEGERE);
  }

  if (m_etat == IMPULSION) {
    if (ecoule < m_duree) return 1.0f;
    m_etat = OBSERVATION;
    m_debutPhase = t;
    m_repMax = reponse(m_n - 1);
    m_tRepMax = t;
    return 0.0f;
  }

  // OBSERVATION : on attend que la sonde ait culminé. Médiane de trois mesures
  // pour le sommet : une lecture parasite ne fait ni le pic ni sa fin. (Trois
  // mesures au moins : une de la ligne de base, une de l'impulsion, celle-ci.)
  const float r0 = reponse(m_n - 1), r1 = reponse(m_n - 2), r2 = reponse(m_n - 3);
  const float r = fmaxf(fminf(r0, r1), fminf(fmaxf(r0, r1), r2));
  if (r > m_repMax) {
    m_repMax = r;
    m_tRepMax = t;
  }
  // Plus de nouveau sommet depuis 40 s ET une pente nulle ou négative sur les
  // 40 dernières secondes : une sonde lente monte par paliers de quantification,
  // un palier n'est pas un sommet.
  bool plat = false;
  if (m_n >= 20) {
    float st = 0, sr = 0, stt = 0, str = 0;
    const uint16_t m = 20;
    for (uint16_t i = m_n - m; i < m_n; i++) {
      const float ti = m_t[i] - m_t[m_n - m], ri = reponse(i);
      st += ti;
      sr += ri;
      stt += ti * ti;
      str += ti * ri;
    }
    // (20 instants distincts : den > 0 ; sinon 0/0 ne vaut pas « plat »)
    const float den = m * stt - st * st;
    plat = (m * str - st * sr) / den < 0.0015f;
  }
  const bool culmine = (t - m_tRepMax >= 40.0f && ecoule >= 60.0f && plat) || ecoule >= OBSERVATION_MAX;
  if (!culmine) return 0.0f;

  // Ce que la sonde a montré, d'après l'ajustement de toutes les mesures : une
  // ligne de base tirée de 30 s s'extrapole mal sur cinq minutes, et le bruit
  // gonfle un sommet lu directement. La réponse ajustée est nette dès qu'elle
  // dépasse franchement le bruit resté autour du modèle. Aucun gain positif ne
  // colle : rien de net. Un modèle qui n'explique pas les mesures : on s'en
  // tient au sommet lu.
  const bool ajuste = calculer();
  float vue = m_repMax;
  bool nette = vue >= LECTURE_MIN;
  if (!(m_gain == m_gain)) {
    vue = 0.0f;
    nette = false;
  } else if (m_residu < 0.15f) {
    vue = m_amplitude;
    nette = ajuste && vue >= fmaxf(LECTURE_AJUSTEE_MIN, 8.0f * m_residu);
  }
  if (!nette && m_impulsions < IMPULSIONS_MAX && m_n + 200 < NMAX) {
    // Borne haute du gain d'après ce qu'on a vu (la sonde montre au moins 30 %
    // de la chaleur) ; l'impulsion suivante reste sûre avec elle.
    const float energie = fmaxf(m_energie, 0.5f);
    float bSur = (fmaxf(vue, 0.0f) + BRUIT_REPONSE) / (0.3f * energie);
    if (bSur > B_PLUS_LEGERE) bSur = B_PLUS_LEGERE;
    const float d = PART_MARGE * (m_cible - mesure) / bSur;
    if (d >= 1.5f * m_duree) return lancer(t, d < 3.0f * m_duree ? d : 3.0f * m_duree);
  }
#ifdef DEBUG_APPRENTISSAGE
  fprintf(stderr, "  [appr] t=%.0f fin des impulsions : vue %.3f (sommet lu %.3f), energie %.1f s\n", t, vue,
          m_repMax, m_energie);
#endif
  if (!nette && m_cible - mesure >= SUIVI_MARGE) {
    // Plaque trop lourde pour des impulsions sûres : on écoutera sa montée.
    // Ce que les impulsions ont montré donne déjà un modèle provisoire.
    m_aProvisoire = ajuste;
    m_provGain = m_gain;
    m_provRetard = m_retard;
    m_gain = m_retard = m_residu = NAN;
    m_etat = SUIVI;
    m_debutPhase = t;
    m_energie = 0.0f;
    m_saute = false;
    return 0.0f;
  }
  m_etat = ajuste ? FINI : ECHEC;
  return 0.0f;
}

// Résout un système 3x3 par élimination de Gauss avec pivot partiel.
static bool resoudre3(float A[3][3], float v[3], float s[3]) {
  for (int c = 0; c < 3; c++) {
    int pmax = c;
    for (int r = c + 1; r < 3; r++)
      if (fabsf(A[r][c]) > fabsf(A[pmax][c])) pmax = r;
    if (fabsf(A[pmax][c]) < 1e-9f) return false;
    if (pmax != c) {
      for (int k = 0; k < 3; k++) {
        const float tmp = A[c][k];
        A[c][k] = A[pmax][k];
        A[pmax][k] = tmp;
      }
      const float tmp = v[c];
      v[c] = v[pmax];
      v[pmax] = tmp;
    }
    for (int r = c + 1; r < 3; r++) {
      const float f = A[r][c] / A[c][c];
      for (int k = c; k < 3; k++) A[r][k] -= f * A[c][k];
      v[r] -= f * v[c];
    }
  }
  for (int r = 2; r >= 0; r--) {
    float acc = v[r];
    for (int k = r + 1; k < 3; k++) acc -= A[r][k] * s[k];
    s[r] = acc / A[r][r];
  }
  return true;
}

// Réponse du modèle (gain unité, retard tau) à la chauffe enregistrée, depuis
// l'équilibre ; résultat dans m_g.
void Apprentissage::reponseUnite(float tau) {
  float gx = 0, gy = 0;
  m_g[0] = 0;
  for (uint16_t i = 1; i < m_n; i++) {
    const float dt = m_t[i] - m_t[i - 1];
    const float pas = fmaxf(1.0f, ceilf(dt / 0.5f));  // deux mesures au même instant : h = 0
    const int m = (int)pas;
    const float h = dt / pas;
    for (int k = 0; k < m; k++) {
      gx += h * (-PERTES * gx + m_u[i]);
      gy += h * (gx - gy) / tau;
    }
    m_g[i] = gy;
  }
}

bool Apprentissage::ajuster() {
  float meilleur = INFINITY;
  // La grille s'arrête au plus lent admis : sur une montée écoutée, retard et
  // gain se compensent, et une grille plus longue irait chercher des retards
  // et des gains trop grands tous les deux. Une sonde plus lente encore prend
  // le retard le plus long, le plus prudent.
  for (int k = 0;; k++) {
    const float ta = RETARD_MIN * powf(1.08f, (float)k);
    if (ta > RETARD_MAX) break;
    reponseUnite(ta);
    float A[3][3] = {}, v[3] = {};
    uint16_t gardees = 0;
    for (uint16_t i = 0; i < m_n; i++) {
      if (!m_garde[i]) continue;
      gardees++;
      const float f[3] = { 1.0f, m_t[i] - m_t[0], m_g[i] };
      for (int r = 0; r < 3; r++) {
        for (int c = 0; c < 3; c++) A[r][c] += f[r] * f[c];
        v[r] += f[r] * m_y[i];
      }
    }
    float s[3];
    if (!resoudre3(A, v, s) || s[2] <= 0.0f) continue;
    float r2 = 0;
    for (uint16_t i = 0; i < m_n; i++) {
      if (!m_garde[i]) continue;
      const float e = m_y[i] - (s[0] + s[1] * (m_t[i] - m_t[0]) + s[2] * m_g[i]);
      r2 += e * e;
    }
    r2 /= (float)gardees;
    if (r2 < meilleur) {
      meilleur = r2;
      m_gain = s[2];
      m_retard = ta;
      m_s0 = s[0];
      m_s1 = s[1];
    }
  }
  m_residu = sqrtf(meilleur);
  return m_gain == m_gain;
}

bool Apprentissage::calculer() {
  m_gain = m_retard = m_residu = NAN;
  m_amplitude = 0.0f;
  if (m_n < 30) return false;
  for (uint16_t i = 0; i < m_n; i++) m_garde[i] = true;
  if (!ajuster()) return false;
  // Seconde passe sans les lectures aberrantes.
  uint16_t ecartees = 0;
  const float limite = fmaxf(0.3f, 4.0f * m_residu);
  reponseUnite(m_retard);
  for (uint16_t i = 0; i < m_n; i++) {
    const float e = m_y[i] - (m_s0 + m_s1 * (m_t[i] - m_t[0]) + m_gain * m_g[i]);
    if (fabsf(e) > limite) {
      m_garde[i] = false;
      ecartees++;
    }
  }
  // (Un écart de 4 sigmas au moins ne peut toucher qu'un seizième des mesures.)
  if (ecartees > 0) ajuster();
  // Sommet de la réponse du modèle à la chauffe enregistrée.
  reponseUnite(m_retard);
  float gMax = 0.0f;
  for (uint16_t i = 0; i < m_n; i++) gMax = fmaxf(gMax, m_g[i]);
  m_amplitude = m_gain * gMax;
#ifdef DEBUG_APPRENTISSAGE
  fprintf(stderr, "  [appr] calcul : n %u, gain %.4f, retard %.0f, residu %.3f, amplitude %.3f\n", m_n,
          m_gain, m_retard, m_residu, m_amplitude);
#endif
  // Un résultat douteux ne remplace pas le modèle en place. La réponse du
  // modèle doit aussi se voir nettement au-dessus du bruit : sinon
  // l'ajustement a tout mis sur la ligne de base, et le gain ne vaut rien.
  // (La grille des retards reste entre RETARD_MIN et RETARD_MAX.)
  return m_gain >= GAIN_MIN && m_gain <= GAIN_MAX && m_residu < 0.15f &&
         m_amplitude >= fmaxf(0.15f, 4.0f * m_residu);
}
