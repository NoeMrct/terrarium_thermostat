/* =============================================================================
   controle.h — CŒUR DE RÉGULATION
   -----------------------------------------------------------------------------
   Ce fichier et son .cpp ne dépendent PAS d'Arduino : pas de millis(), pas de
   Serial, pas de GPIO. Tout entre par des paramètres et sort par des accesseurs.

   Conséquence : le même code tourne dans le firmware ET dans le banc de
   simulation sur PC (dossier sim/), où l'on peut rejouer une nuit froide en
   quelques secondes et vérifier le partage entre zones, l'autotune ou le
   comportement en cas de sonde débranchée — sans toucher au terrarium.
   ============================================================================= */
#ifndef CONTROLE_H
#define CONTROLE_H

#include <stdint.h>
#include <stddef.h>
#include <math.h>

#include "regulation.h"

static const uint8_t NB_ZONES = 2;
static const uint8_t NB_TAPIS = 2;

// Quel tapis chauffe quelle zone (défini dans controle.cpp).
// Une zone peut en compter plusieurs : l'ordonnanceur les alterne. Ici un seul
// par zone, c'est ce qui est physiquement câblé.
extern const uint8_t ZONE_DE_TAPIS[NB_TAPIS];

// Fenêtre glissante du taux de charge : 20 seaux de 30 s = 10 min
static const uint8_t NB_SEAUX = 20;
static const uint32_t SEAU_MS = 30000;
// Chauffe découpée en impulsions : à chaque période, chaque zone chauffe la
// part de temps que demande sa régulation. Deux secondes, c'est assez court
// pour que la plaque ne sente qu'une chaleur continue (le tapis met quelques
// secondes à la lui passer, la sonde quarante) ; les anciennes salves de 30 s à
// pleine puissance la faisaient monter de 4 °C d'un coup.
static const uint32_t PERIODE_MS = 2000;
static_assert(PERIODE_MS <= SEAU_MS, "une impulsion doit tenir dans deux seaux de la charge");

// Bornes de sécurité, appliquées d'où que viennent les réglages
static const float CONSIGNE_MIN = 10.0f, CONSIGNE_MAX = 45.0f;
static const float BANDE_MIN = 0.2f, BANDE_MAX = 10.0f;
static const float TEMPMAX_MIN = 20.0f, TEMPMAX_MAX = 55.0f;
static const float OFFSET_ABS = 5.0f;

// Limite de puissance : nombre maximal de zones alimentées en même temps.
// Déduit de l'ampérage déclaré de l'alimentation ; 1 reproduit le comportement
// d'origine (un seul tapis à la fois, ~1,7 A).
static const uint8_t MAX_ZONES_DEFAUT = 1;

// Diagnostics capteur
static const float VALEUR_RESET_DS18B20 = 85.0f;  // registre non initialisé
static const uint8_t MAX_LECTURES_INVALIDES = 3;
static const float TEMP_MIN_PLAUSIBLE = 0.0f;
static const float TEMP_MAX_PLAUSIBLE = 60.0f;
static const uint32_t FIGE_ALERTE_MS = 900000;   // 15 min -> avertissement
static const uint32_t FIGE_DEFAUT_MS = 1800000;  // 30 min -> coupure
// Saut aberrant : une sonde posée sur une plaque ne gagne ni ne perd 4 °C en
// 2 s. Une lecture isolée de ce genre (bit faux sur un long câble) est ignorée ;
// répétée SAUT_CONFIRMATIONS fois, elle devient la nouvelle mesure.
static const float SAUT_MAX = 4.0f;
static const uint8_t SAUT_CONFIRMATIONS = 3;

// Apprentissage de la plaque (commande « autotune ») : il faut de la marge sous
// la consigne pour chauffer par impulsions sans la dépasser. Sinon, la zone
// cesse de chauffer le temps de se refroidir d'autant, une heure au plus.
static const float APPRENTISSAGE_MARGE = 2.5f;  // °C sous la consigne
static const uint32_t APPRENTISSAGE_ATTENTE_MS = 3600000UL;
// Pendant les impulsions, la sonde d'une autre zone qui prend autant de
// chaleur trahit des sondes inversées : on arrête tout de suite.
static const float APPRENTISSAGE_HAUSSE_AUTRE = 0.8f;
// L'apprentissage part d'une plaque au repos : pas de chauffe depuis 2 min.
static const uint32_t APPRENTISSAGE_REPOS_MS = 120000UL;
// Contrôle des sondes pendant les impulsions : seule une zone qui ne chauffe
// plus depuis 5 min (sa sonde ne reçoit plus sa propre chaleur) est observée.
static const uint32_t APPRENTISSAGE_CROISE_REPOS_MS = 300000UL;
// Plaque jamais apprise : la zone ne chauffe pas avant de l'avoir apprise (une
// autre zone apprend, ou la plaque doit se refroidir pour avoir de la marge).
// Rien ne presse tant qu'elle est dans la bande ; plus bas, elle attend 45 min
// au plus, puis se chauffe avec le modèle du prototype.
static const float APPRENTISSAGE_BANDE = 0.5f;
static const uint32_t APPRENTISSAGE_ATTENTE_AUTO_MS = 2700000UL;
// Montée écoutée (SUIVI) : marge prise sur le modèle que les impulsions
// laissent deviner (plaque crue plus vive, sonde crue plus lente).
static const float PROVISOIRE_GAIN = 1.2f;
static const float PROVISOIRE_RETARD = 1.25f;

// Contrôle croisé des sondes. Une seule zone chauffe à la fois la plupart du
// temps : la chaleur d'un tapis doit donc arriver sur la sonde de SA zone. Si
// une zone pousse à fond sans que sa sonde bouge, pendant que la sonde d'une
// zone qui ne chauffe pas prend de la chaleur, les sondes sont inversées (ou
// posées sur la mauvaise plaque) : le tapis chaufferait alors sans limite,
// jusqu'au bilame.
static const uint32_t CROISE_CHAUFFE_MS = 360000;  // 6 min de chauffe effective
static const float CROISE_DEMANDE_MIN = 0.2f;      // la zone chauffe franchement (la régulation par
                                                   // modèle ne pousse plus à fond, même froide)
static const float CROISE_ECART_MIN = 0.5f;        // °C sous sa consigne
static const float CROISE_REPONSE = 0.5f;          // sa sonde gagne autant : le tapis agit
static const float CROISE_HAUSSE_AUTRE = 1.5f;     // ce que prend la sonde de l'autre zone

// ---------------------------------------------------------------------------
// DEF_INEFFICACE : la chauffe d'une zone n'agit pas sur sa sonde mais sur celle
// d'une autre (contrôle croisé ci-dessus). Le simple constat « je chauffe et ça
// ne monte pas » reste une alerte (NOTIF_SANS_EFFET) : seul, il ne prouve rien.
enum Defaut : uint8_t { DEF_AUCUN = 0, DEF_SONDE, DEF_SURCHAUFFE, DEF_FIGE, DEF_INEFFICACE };
const char *nomDefaut(Defaut d);

// Apprentissage de la plaque (nom historique : autotune). AT_ATTENTE : la zone
// se refroidit pour avoir de la marge ; AT_OSCILLE : impulsions en cours.
enum EtatAutotune : uint8_t { AT_INACTIF = 0, AT_ATTENTE, AT_OSCILLE, AT_FINI, AT_ECHEC };

// Réglages persistants d'une zone. Copiés tels quels en NVS (putBytes).
struct ReglagesZone {
  char nom[18];
  float consigneJour;
  float consigneNuit;
  float bande;         // inutilisé depuis la régulation par modèle (3.7.0), gardé pour la mémoire
  float ki;            // inutilisé depuis la régulation par modèle (3.7.0), gardé pour la mémoire
  float tempMax;       // coupure absolue
  float offset;        // calibration de la sonde (°C ajoutés)
  uint16_t debutJour;  // minutes depuis minuit
  uint16_t debutNuit;
  uint16_t rampeMinutes;       // transition douce jour <-> nuit
  uint16_t inefficaceMinutes;  // chauffe cumulée sans effet -> défaut
  float inefficaceDelta;       // hausse minimale attendue pendant ce délai (°C)
  float deriveSeuil;           // écart sous consigne considéré comme dérive
  uint16_t deriveMinutes;      // durée avant alerte de dérive
  float chuteSeuil;            // chute brutale (°C) considérée comme anormale
  uint16_t chuteSecondes;      // fenêtre d'observation de la chute
};

void reglagesParDefaut(ReglagesZone &r, uint8_t zone);
// Corrige en place toute valeur aberrante (NVS corrompue, saisie douteuse).
// Renvoie true si quelque chose a dû être corrigé.
bool assainirReglages(ReglagesZone &r, uint8_t zone, char *rapport, size_t taille);
// Validation stricte, pour refuser une saisie utilisateur sans rien modifier.
bool reglagesValides(const ReglagesZone &r, char *erreur, size_t taille);

// ---------------------------------------------------------------------------
// Plages horaires (F5) : jusqu'à quatre par jour, chacune avec une consigne
// par zone, à la place du jour et de la nuit de chaque zone. Le week-end
// (samedi et dimanche) peut avoir les siennes. Une plage court de son début
// jusqu'au début de la suivante ; la dernière de la journée se prolonge
// jusqu'à la première du lendemain. La plus fraîche est « la nuit » : écran
// atténué, raccourcissement d'hiver, passage noté au journal.
static const uint8_t NB_PLAGES = 4;
static const uint8_t NB_JEUX = 2;             // semaine (ou tous les jours), week-end
static const uint16_t ECART_PLAGES_MIN = 15;  // minutes entre deux débuts de plage, au moins

struct Plage {
  uint16_t debut;  // minutes depuis minuit
  float consigne[NB_ZONES];
  char nom[18];  // UTF-8, comme le nom d'une zone
};

struct Programme {
  bool actif;
  bool weekend;                      // samedi et dimanche suivent le second jeu
  uint8_t nb[NB_JEUX];               // plages utilisées dans chaque jeu (1 à NB_PLAGES)
  Plage plages[NB_JEUX][NB_PLAGES];  // triées par début croissant
};

// Deux plages tirées du jour et de la nuit de chaque zone : activer les
// plages sans rien toucher d'autre ne change donc aucune consigne.
void programmeParDefaut(Programme &p, const ReglagesZone cfg[NB_ZONES]);
// Validation stricte d'un programme reçu (consignes sous la coupure de chaque zone).
bool programmeValide(const Programme &p, const ReglagesZone cfg[NB_ZONES], char *erreur, size_t taille);
// Mémoire abîmée : le programme repart de celui par défaut, inactif. true si corrigé.
bool assainirProgramme(Programme &p, const ReglagesZone cfg[NB_ZONES]);

// Préchauffage (F7) : la vitesse de montée de chaque zone se déduit du modèle
// de sa plaque, une fois appris ; une consigne plus haute est alors prise
// assez tôt pour être atteinte à l'heure dite.
static const float MONTEE_DEFAUT = 4.0f;  // °C par heure, avant toute mesure
static const float MONTEE_MIN = 0.5f, MONTEE_MAX = 30.0f;
static const uint16_t AVANCE_MAX_MIN = 180;  // jamais plus de 3 h d'avance

// Vacances (F6) : écart à la consigne qui suffit à prévenir.
static const float DERIVE_VACANCES = 2.0f;

// ---------------------------------------------------------------------------
enum TypeNotif : uint8_t {
  NOTIF_DEFAUT = 0,
  NOTIF_RETABLI,
  NOTIF_DERIVE,
  NOTIF_DERIVE_FIN,
  NOTIF_SONDE_FIGEE,
  NOTIF_AUTOTUNE,
  NOTIF_CHUTE,
  NOTIF_SANS_EFFET,
  NOTIF_INFO,
  NOTIF_RAPPORT,     // rapport quotidien : priorité basse, jamais étouffé par une autre info
  NOTIF_TROP_CHAUD,  // au-dessus de la consigne sans chauffer : la chauffe n'y peut rien
  NOTIF_MAJ          // mise à jour du firmware : annoncée, installée, abandonnée
};

struct Notification {
  TypeNotif type;
  uint8_t zone;  // 0xFF = système
  char texte[176];
};

// Étiquette courte d'un type de notification, telle qu'elle part dans les
// alertes sortantes : elle permet à un serveur de trier sans analyser le texte.
const char *nomNotification(TypeNotif t);

// ---------------------------------------------------------------------------
struct ZoneEtat {
  float brute = NAN;        // lecture capteur telle quelle
  float temperature = NAN;  // après offset de calibration
  float consigneEff = NAN;  // consigne courante (rampe incluse)
  float demande = 0.0f;     // 0..1, part de temps de chauffe demandée
  float integrale = 0.0f;   // part de la demande due à l'intégrale lente (0..1)
  float biais = 0.0f;       // part de chauffe qui tient la plaque à température
  float plaque = NAN;       // température estimée de la plaque (en avance sur la sonde)
  float reference = NAN;    // ce que la plaque suit pour rejoindre la consigne
  RegulateurZone regul;
  bool modeleModifie = false;  // la plaque vient d'être apprise : à sauvegarder
  Defaut defaut = DEF_AUCUN;
  bool heureConnue = false;

  // ordonnancement
  uint32_t msChauffeMesure = 0;    // chauffe délivrée depuis le dernier pas de la régulation
  uint32_t msDernierPas = 0;       // heure du dernier pas de la régulation (0 = aucun)
  uint32_t msDerniereChauffe = 0;  // heure de la dernière impulsion (0 = aucune depuis le démarrage)
  uint32_t msAttenteAppr = 0;      // attend, sans chauffer, de pouvoir apprendre sa plaque (depuis)
  uint8_t atTrop = 0;              // lectures de suite à la cible pendant les impulsions
  uint32_t seaux[NB_SEAUX] = { 0 };
  uint32_t indexSeau = 0;

  // diagnostic sonde figée
  float derniereBrute = NAN;
  uint32_t msFigee = 0;
  bool figeSignale = false;

  // diagnostic chauffe sans effet — alerte, jamais coupure (voir controle.cpp)
  bool episodeActif = false;
  float tempRefEpisode = NAN;
  uint32_t msChauffeEpisode = 0;
  bool sansEffetSignale = false;

  // contrôle croisé : fenêtre ouverte quand la zone pousse à fond
  bool croiseOuvert = false;
  float croiseRef[NB_ZONES] = { NAN, NAN };     // températures des zones à l'ouverture
  uint32_t croiseMsChauffe = 0;                 // chauffe de cette zone depuis
  uint32_t croiseMsAutre[NB_ZONES] = { 0, 0 };  // chauffe des autres zones depuis

  // dérive douce
  uint32_t msDerive = 0;
  bool deriveActive = false;

  uint8_t lecturesInvalides = 0;
  uint8_t sautsConsecutifs = 0;  // lectures écartées pour saut aberrant

  // trop chaud sans chauffer (canicule, soleil, lampe) : alerte seulement
  uint32_t msTropChaud = 0;
  bool tropChaudActif = false;

  // montée en température, apprise pendant la chauffe à fond (préchauffage)
  float vitesseMontee = MONTEE_DEFAUT;  // °C par heure

  // détection de chute brutale (porte ouverte, tapis débranché)
  float tempChute = NAN;
  uint32_t msChute = 0;
  bool chuteSignalee = false;

  // compteurs cumulés, pour distinguer un incident isolé d'un problème récurrent
  uint16_t nbDefauts[5] = { 0, 0, 0, 0, 0 };
  uint32_t secondesChauffe = 0;  // cumul, sert au calcul d'énergie
  uint32_t msChauffeReste = 0;   // millisecondes pas encore converties en
                                 // secondes (voir comptabiliser())

  // apprentissage de la plaque (commande « autotune »)
  EtatAutotune autotune = AT_INACTIF;
  uint32_t atDebut = 0;                       // début de l'attente de marge
  float atRef[NB_ZONES] = { NAN, NAN };       // températures des zones à la première impulsion
  uint32_t atMsAutre[NB_ZONES] = { 0, 0 };    // chauffe des autres zones depuis
  bool atRepos[NB_ZONES] = { false, false };  // l'autre zone était alors au repos
  uint8_t atCroise[NB_ZONES] = { 0, 0 };      // lectures de suite qui accusent des sondes inversées
  bool apprTente = false;                     // apprentissage automatique déjà tenté depuis le démarrage
};

// ---------------------------------------------------------------------------
class Controleur {
public:
  ReglagesZone cfg[NB_ZONES];
  ZoneEtat zone[NB_ZONES];

  void demarrer(uint32_t nowMs);

  // Plages horaires : inactives par défaut (jour et nuit de chaque zone).
  Programme prog = {};

  // Horloge murale : sert au cycle jour/nuit et aux plages (le jour de la
  // semaine, 0 = dimanche, choisit celles du week-end). heureConnue=false ->
  // consigne de jour.
  void horloge(bool connue, uint16_t minutes, uint8_t jourSemaine = 1);

  // Une mesure brute de sonde (°C), dtSec = temps depuis la mesure précédente.
  void mesure(uint8_t z, float brute, uint32_t nowMs, float dtSec);

  // À appeler à chaque tour de boucle : comptabilise la chauffe puis ordonnance.
  void avancer(uint32_t nowMs);

  // Un tapis au plus par zone (la puissance vue par la régulation reste
  // constante), et au plus `maxZones` zones simultanément.
  bool tapisAllume(uint8_t tapis) const;
  // Heure (ms) à laquelle l'impulsion en cours de ce tapis doit s'arrêter, 0 s'il
  // est éteint. Le firmware arme une minuterie sur cette heure : la fin d'une
  // impulsion ne dépend pas de la boucle, qu'un échange réseau peut retenir
  // plusieurs secondes.
  uint32_t finImpulsionMs(uint8_t tapis) const;
  uint8_t masqueTapis() const;  // un bit par tapis
  int8_t tapisActif() const;    // premier tapis allumé, ou -1
  int8_t tapisDeZone(uint8_t z) const { return m_tapisDeZone[z]; }
  void limiterZones(uint8_t maxZones);
  uint8_t limiteZones() const { return m_maxZones; }

  // Décalage saisonnier appliqué à toutes les consignes (valeur négative pour
  // une descente progressive). Calculé à l'extérieur, où l'on connaît la date.
  // Borné et fini quoi qu'il arrive : une valeur aberrante venue de la flash ne
  // doit pas pouvoir déplacer les consignes hors de toute raison.
  void decalageSaison(float degres) {
    m_saison = !(degres == degres) ? 0.0f : (degres < -20.0f ? -20.0f : (degres > 20.0f ? 20.0f : degres));
  }
  float decalageSaison() const { return m_saison; }

  // Arrêt temporaire pour intervention : reprise automatique à l'échéance.
  void maintenance(uint32_t nowMs, uint16_t minutes);
  bool enMaintenance() const { return m_maintenanceFin != 0; }
  uint32_t maintenanceRestanteMs(uint32_t nowMs) const;
  float duty(uint8_t z) const;                // % sur fenêtre glissante
  bool prendreNotification(Notification &n);  // file FIFO à vider

  // `compter` = false pour un verrouillage volontaire (commande `off`) : il ne
  // doit pas grossir les compteurs de pannes des statistiques. `detail` complète
  // la notification quand le nom du défaut ne suffit pas à comprendre.
  void declencherDefaut(uint8_t z, Defaut d, bool compter = true, const char *detail = nullptr);
  void leverDefauts(uint32_t nowMs);
  void appliquerDefautsRestaures(const uint8_t d[NB_ZONES]);
  // Les sondes viennent d'être manipulées volontairement (identification,
  // nouvelle liaison) : les diagnostics qui comparent une mesure à une mesure
  // antérieure repartent de zéro, au lieu d'y voir une chute ou une inversion.
  void oublierMesures();
  void suspendre(bool actif) { m_suspendu = actif; }  // OTA, arrêt manuel

  // Apprentissage de la plaque (commande historique « autotune ») : impulsions de
  // chauffe dosées, puis ajustement du modèle de la zone. Sans marge sous la
  // consigne, la zone attend d'abord de s'être refroidie.
  bool lancerAutotune(uint8_t z, uint32_t nowMs, char *erreur, size_t taille);
  void arreterAutotune(uint8_t z);
  int8_t zoneEnApprentissage() const { return m_zoneAppr; }
  // Tapis ou substrat changé : la zone reprend le modèle du prototype et
  // réapprendra sa plaque comme un socle neuf (l'appelant efface la copie
  // enregistrée).
  void oublierPlaque(uint8_t z);
  // Apprendre seul la plaque d'une zone qui ne l'a jamais été, dès qu'il y a de
  // la marge (démarrage à froid, début de la montée du matin). Actif par défaut.
  void apprentissageAutomatique(bool actif) { m_apprAuto = actif; }

  float consignePour(uint8_t z) const;  // consigne courante calculée
  // Jour (1) ou nuit (0) pour la zone à l'heure courante, -1 sans heure
  // fiable. Le basculement est pris au début de la rampe, comme consignePour.
  int8_t periodeJour(uint8_t z) const;

  // Où en est le programme d'une zone : consigne de la période en cours (sans
  // saison, vacances ni rampe), celle d'avant, la suivante et dans combien de
  // minutes elle commence. false sans heure fiable.
  struct Moment {
    float avant, actuelle, suivante;
    uint16_t depuis, dans;  // minutes écoulées dans la période, minutes avant la suivante
    bool nuit;
    const char *nom;  // nom de la plage en cours ; nullptr avec le jour et la nuit des zones
  };
  bool moment(uint8_t z, Moment &mo) const;

  // Vacances (F6) : décalage des consignes (négatif ou nul) et alertes de
  // dérive dès DERIVE_VACANCES d'écart. Calculé à l'extérieur, où l'on connaît la date.
  void vacances(bool actif, float decalage, bool alertesTot);
  bool enVacances() const { return m_vacances; }
  // Ce qui s'ajoute à la consigne du programme : saison et vacances.
  float decalageTotal() const { return m_saison + (m_vacances ? m_vacDecalage : 0.0f); }
  // Seuil de dérive en vigueur pour la zone (celui des réglages, ou plus bas en vacances).
  float seuilDerive(uint8_t z) const;

  // Hiver (F9) : journée raccourcie de `minutes` au total, moitié le matin,
  // moitié le soir ; jamais au point de toucher la plage voisine.
  void raccourcirJour(uint16_t minutes) { m_raccourci = minutes > 240 ? 240 : minutes; }
  uint16_t raccourciJour() const { return m_raccourci; }

  // Préchauffage (F7) : minutes d'avance pour gagner `hausse` degrés à la
  // vitesse apprise de la zone (marge de 20 %), bornées à AVANCE_MAX_MIN.
  void prechauffage(bool actif) { m_prechauffage = actif; }
  bool prechauffage() const { return m_prechauffage; }
  uint16_t avancePrechauffe(uint8_t z, float hausse) const;

  // Jour et nuit calés sur le soleil : lever et coucher du jour (minutes
  // locales), qui remplacent les horaires fixes de toutes les zones. Les
  // réglages enregistrés ne sont pas touchés : désactiver rend les horaires fixes.
  void horairesSoleil(bool actif, uint16_t lever, uint16_t coucher);
  bool soleilActif() const { return m_soleilActif; }
  uint16_t debutJour(uint8_t z) const { return m_soleilActif ? m_lever : cfg[z].debutJour; }
  uint16_t debutNuit(uint8_t z) const { return m_soleilActif ? m_coucher : cfg[z].debutNuit; }

  // Zone servie en priorité quand l'alimentation n'alimente pas tout le monde :
  // elle gagne ses créneaux deux fois plus vite. -1 = aucune.
  void zonePrioritaire(int8_t z) { m_prioritaire = (z >= 0 && z < (int8_t)NB_ZONES) ? z : -1; }
  int8_t zonePrioritaire() const { return m_prioritaire; }

  // Essai de chauffe (mise en service) : la zone chauffe seule, à pleine
  // puissance, pendant `ms` au plus. Les coupures de sécurité restent actives.
  bool forcerChauffe(uint8_t z, uint32_t nowMs, uint32_t ms);
  void arreterForcage() { m_forcee = -1; }
  int8_t zoneForcee() const { return m_forcee; }

private:
  void notifier(TypeNotif t, uint8_t z, const char *fmt, ...);
  void comptabiliser(uint32_t nowMs, uint32_t delta);
  void ordonnancer(uint32_t nowMs);
  void planifier(uint32_t nowMs);
  void demarrerApprentissage(uint8_t z, uint32_t nowMs);
  void suivreApprentissage(uint8_t z, uint32_t nowMs, float uApplique, float dt);
  void lacherApprentissage(uint8_t z);
  bool attendApprentissage(uint8_t z) const;
  void finirApprentissage(uint8_t z, uint32_t nowMs, const char *raison);
  float cibleDe(uint8_t z) const;
  void ouvrirCroisement(uint8_t z);
  void verifierCroisement(uint8_t z);
  void suivreMontee(uint8_t z, uint32_t nowMs);
  float consigneCalculee(uint8_t z, bool prechauffe) const;
  uint8_t jeuDu(uint8_t jourSemaine) const;
  int8_t plageNuit(uint8_t jeu) const;
  uint16_t debutPlage(uint8_t jeu, uint8_t k) const;
  uint8_t plagesTriees(uint8_t jeu, uint8_t z, int16_t debuts[NB_PLAGES], float cons[NB_PLAGES],
                       bool nuits[NB_PLAGES], const char *noms[NB_PLAGES]) const;

  int8_t m_tapisDeZone[NB_ZONES] = { -1, -1 };
  uint8_t m_maxZones = MAX_ZONES_DEFAUT;
  float m_saison = 0.0f;
  uint32_t m_maintenanceFin = 0;
  // impulsions de la période en cours : fenêtre [debut, fin[ de chaque zone, en
  // ms depuis le début de la période ; fin absolue de l'impulsion allumée
  uint32_t m_debutPeriode = 0;
  bool m_periodeOuverte = false;
  uint16_t m_fenDebut[NB_ZONES] = { 0, 0 }, m_fenFin[NB_ZONES] = { 0, 0 };
  uint32_t m_finAbs[NB_ZONES] = { 0, 0 };
  uint8_t m_premiere = 0;  // zone servie en tête de période (alternée)
  Apprentissage m_appr;
  int8_t m_zoneAppr = -1;
  bool m_apprAuto = true;
  // Pendant l'écoute d'une montée (SUIVI), la régulation chauffe avec un modèle
  // prudent (sonde supposée la plus lente) ; celui d'avant revient si rien
  // n'est appris.
  ModelePlaque m_modeleAvant = {};
  bool m_modelePrudent = false;
  bool m_soleilActif = false;
  uint16_t m_lever = 8 * 60, m_coucher = 20 * 60;
  int8_t m_prioritaire = -1;
  int8_t m_forcee = -1;
  uint32_t m_forceFin = 0;
  uint32_t m_dernierAvance = 0;
  bool m_suspendu = false;
  bool m_heureConnue = false;
  uint16_t m_minutes = 0;
  uint8_t m_jourSemaine = 1;
  bool m_vacances = false, m_vacAlertes = false;
  float m_vacDecalage = 0.0f;
  uint16_t m_raccourci = 0;
  bool m_prechauffage = false;

  Notification m_file[10] = {};
  uint8_t m_nbNotifs = 0;
};

#endif  // CONTROLE_H
