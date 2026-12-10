/* =============================================================================
   regulation.h — RÉGULATION PAR MODÈLE DE LA PLAQUE
   -----------------------------------------------------------------------------
   Pourquoi pas un simple PI : la plaque d'un socle gagne jusqu'à 14 °C par
   minute à pleine puissance, et la sonde ne voit la chaleur qu'avec une
   quarantaine de secondes de retard. Un PI qui chauffe tant que la sonde est
   sous la consigne a déjà mis 5 à 7 °C « en route » quand elle l'atteint : c'est
   le dépassement de +5,5 °C relevé au démarrage le 30/11/2026, et les salves de
   4 °C qui ont suivi.

   Ici, chaque zone garde un modèle de sa plaque :
       x' = -a·x + d + b·u     plaque : chauffe b·u, pertes a·x, reste d
       y' = (x - y) / tau      sonde, en retard sur la plaque
   Un filtre de Kalman estime à chaque mesure la plaque x (en avance sur la
   sonde), la sonde y et la perturbation d (air ambiant, animal couché dessus,
   porte ouverte...). La commande amène la plaque estimée sur une référence qui
   rejoint la consigne en douceur, et compense d directement : rien ne
   s'accumule pendant une montée, il n'y a pas d'intégrale à faire dégonfler.
   Une intégrale lente, active seulement une fois la consigne rejointe, efface
   les petits biais restants.

   b (gain de chauffe) et tau (retard de la sonde) diffèrent d'un socle à
   l'autre : plaque plus ou moins lourde, sonde plus ou moins bien serrée. Ils
   s'apprennent par impulsions (Apprentissage) au premier démarrage à froid, puis
   restent en mémoire. Tant qu'ils ne sont pas appris, la régulation prend des
   valeurs mesurées sur le prototype et rejoint la consigne plus lentement.

   Ce module ne dépend PAS d'Arduino : il tourne tel quel dans les bancs du
   dossier sim/, dont le banc de précision qui l'éprouve sur des milliers de
   plaques simulées.
   ============================================================================= */
#ifndef REGULATION_H
#define REGULATION_H

#include <stdint.h>
#include <stddef.h>
#include <math.h>

// Ce que la régulation sait de la plaque d'une zone. Écrit tel quel en mémoire
// non volatile : n'ajouter des champs qu'à la fin.
struct ModelePlaque {
  float gain;      // K/s gagnés à pleine puissance (b)
  float retard;    // s : constante de temps entre la chauffe et la sonde (tau)
  uint8_t appris;  // 1 = mesuré sur ce socle, 0 = valeurs du prototype
  uint8_t reserve[3];
};

// Prototype du 30/11/2026 : journal ajusté sur le modèle du banc de précision.
static const float GAIN_DEFAUT = 0.26f;
static const float RETARD_DEFAUT = 40.0f;
// Bornes de plausibilité : au-delà, le modèle est faux, pas la plaque.
static const float GAIN_MIN = 0.002f, GAIN_MAX = 1.0f;  // d'un grand bac (0,1 °C/min) à la plaque nue
static const float RETARD_MIN = 5.0f, RETARD_MAX = 190.0f;

void modeleParDefaut(ModelePlaque &m);
bool modeleValide(const ModelePlaque &m);

class Apprentissage;

// ---------------------------------------------------------------------------
class RegulateurZone {
public:
  // Oublie l'état estimé (défaut levé, sonde manipulée, longue coupure) : la
  // prochaine mesure sert de point de départ. Le modèle et l'équilibre restent.
  void reinitialiser();
  void modele(const ModelePlaque &m);
  const ModelePlaque &modele() const { return m_modele; }

  // Part de chauffe qui tient la plaque à température, connue d'avant (point
  // de fonctionnement mémorisé) : sert seulement au premier départ.
  void equilibreConnu(float u) { m_equilibreDepart = (u >= 0.0f && u <= 1.0f) ? u : 0.0f; }

  // Une mesure de la sonde (°C, calibration comprise), la consigne de
  // l'instant (rampes comprises), la part de chauffe réellement délivrée depuis
  // la mesure précédente, la part que l'alimentation peut accorder à la zone,
  // et le temps écoulé (s). Renvoie la demande (0..1) d'ici la mesure suivante.
  float pas(float mesure, float consigne, float uApplique, float uMax, float dt);

  // Un modèle vient d'être appris : l'état estimé est recalculé en rejouant,
  // avec ce modèle, les mesures de l'apprentissage (la plaque, en avance sur
  // la sonde, et l'air autour). garderReference : la régulation chauffait
  // pendant l'apprentissage (SUIVI), sa référence reste ; sinon elle repart de
  // la mesure.
  void rejouer(const Apprentissage &a, bool garderReference);

  bool initialise() const { return m_init; }
  float plaque() const { return m_x; }        // température estimée de la plaque
  float sonde() const { return m_y; }         // ce que la sonde devrait lire
  float perturbation() const { return m_d; }  // K/s
  float reference() const { return m_ref; }   // ce que la plaque doit suivre
  float integrale() const { return m_ie; }    // K·s
  float demande() const { return m_u; }
  // Part de chauffe qui tient la plaque à sa température actuelle (le
  // « biais » des versions précédentes).
  float equilibre() const;
  // Part de chauffe qui la tiendrait à la température t, avec l'air et les
  // pertes estimés en ce moment ; et ce que coûte un degré de plus.
  float equilibreA(float t) const;
  float partParDegre() const;
  // Part de la demande due à l'intégrale lente (0..1, signée).
  float partIntegrale() const;
  // Ce que la plaque perd sans chauffer, en K/s.
  float pertes() const;
  // Vitesse de montée que la régulation s'autorise vers une consigne plus
  // haute, avec la part d'alimentation uMax (K/s).
  float vitesseMontee(float uMax) const;
  // Lectures écartées comme aberrantes depuis le démarrage.
  uint32_t lecturesEcartees() const { return m_ecarteesTotal; }

private:
  void demarrer(float mesure);
  // Prédiction puis correction du filtre ; false si la mesure n'a pas servi
  // (lecture écartée, ou sursaut confirmé qui fait repartir l'état).
  bool filtrer(float mesure, float uApplique, float dt);

  ModelePlaque m_modele = { GAIN_DEFAUT, RETARD_DEFAUT, 0, { 0, 0, 0 } };
  bool m_init = false;
  float m_x = 0, m_y = 0, m_d = 0;
  float m_P[3][3] = {};
  float m_ref = 0, m_refVit = 0, m_consignePrec = 0;
  bool m_consigneConnue = false;
  float m_u = 0, m_ie = 0;
  float m_manque = 0;  // part de la demande que l'alimentation n'a pas servie (moyenne ~30 s)
  float m_equilibreDepart = 0;
  int8_t m_ecartes = 0;
  uint32_t m_ecarteesTotal = 0;
};

// ---------------------------------------------------------------------------
// Apprentissage de la plaque par impulsions : le tapis chauffe à fond quelques
// secondes, puis on regarde la sonde réagir. Une réponse trop faible pour être
// bien lue (plaque lourde, sonde lente) appelle une impulsion plus longue,
// dosée d'après ce que la précédente a montré, jamais au point de risquer la
// consigne : chaque impulsion ne peut consommer qu'une part de la marge, même
// avec la plaque la plus légère compatible avec ce qu'on a déjà vu.
// Une plaque si lourde que des impulsions sûres ne la font presque pas réagir
// ne risque pas non plus de dépasser vite : on la laisse alors monter sous la
// régulation ordinaire (SUIVI), et c'est cette montée qu'on enregistre.
// On ajuste ensuite y(t) = y0 + c·t + b·g_tau(t), où g_tau est la réponse du
// modèle à la chauffe réellement délivrée, pour un gain unité et un retard
// tau : pour chaque tau d'une grille, y0, c et b se calculent par moindres
// carrés, en deux passes (la seconde sans les lectures aberrantes).
class Apprentissage {
public:
  static const uint16_t NMAX = 600;  // 20 min de mesures à 2 s
  static const float MARGE_MIN;      // K sous la consigne pour oser
  enum Etat : uint8_t { INACTIF = 0, BASE, IMPULSION, OBSERVATION, SUIVI, FINI, ECHEC };

  // false (et rien ne démarre) s'il n'y a pas assez de marge sous la cible.
  bool demarrer(uint32_t nowMs, float mesure, float cible);
  void arreter() { m_etat = INACTIF; }
  // Une mesure ; uApplique = part de chauffe délivrée depuis la précédente.
  // Renvoie la part de chauffe à appliquer d'ici la suivante (0 ou 1).
  float pas(uint32_t nowMs, float mesure, float uApplique, float dt);

  Etat etat() const { return m_etat; }
  bool enCours() const {
    return m_etat == BASE || m_etat == IMPULSION || m_etat == OBSERVATION || m_etat == SUIVI;
  }
  // En SUIVI, la régulation ordinaire chauffe : l'apprentissage ne fait qu'écouter.
  bool ecoute() const { return m_etat == SUIVI; }
  uint8_t impulsions() const { return m_impulsions; }
  // Résultat, valable quand etat() == FINI.
  ModelePlaque resultat() const;
  float residu() const { return m_residu; }
  // Dernier ajustement calculé (calculer), même hors d'un apprentissage.
  float gainAjuste() const { return m_gain; }
  float retardAjuste() const { return m_retard; }
  // En SUIVI : ce que les impulsions laissaient déjà deviner (false si rien
  // de plausible). La régulation s'en sert, avec prudence, pendant la montée.
  bool provisoire(ModelePlaque &m) const;

  // Mesures enregistrées : instant (s depuis le début), lecture, chauffe
  // délivrée depuis la mesure précédente.
  uint16_t nbMesures() const { return m_n; }
  float instant(uint16_t i) const { return m_t[i]; }
  float lecture(uint16_t i) const { return m_y[i]; }
  float chauffe(uint16_t i) const { return m_u[i]; }

  // Calcul seul, sur des mesures déjà enregistrées (bancs d'essai).
  bool ajouterMesure(float t, float y, float u);
  bool calculer();

private:
  float lancer(float t, float duree);
  float reponse(uint16_t i) const;
  bool ajuster();
  void reponseUnite(float tau);

  Etat m_etat = INACTIF;
  uint8_t m_impulsions = 0;
  uint32_t m_debutMs = 0;
  float m_cible = 0, m_debutPhase = 0, m_duree = 0, m_energie = 0;
  float m_baseA = 0, m_baseC = 0, m_repMax = 0, m_tRepMax = 0;
  float m_t[NMAX] = {}, m_y[NMAX] = {}, m_u[NMAX] = {}, m_g[NMAX] = {};
  bool m_garde[NMAX] = {};
  bool m_saute = false;  // en SUIVI, buffer presque plein : une mesure sur deux
  bool m_aProvisoire = false;
  float m_provGain = 0, m_provRetard = 0;
  uint16_t m_n = 0;
  float m_gain = NAN, m_retard = NAN, m_residu = NAN, m_s0 = 0, m_s1 = 0;
  float m_amplitude = 0;  // K : sommet de la réponse du modèle ajusté
};

#endif  // REGULATION_H
