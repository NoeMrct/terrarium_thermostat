#include "controle.h"
#include <math.h>
#include <string.h>
#include <stdio.h>
#include <stdarg.h>

const uint8_t ZONE_DE_TAPIS[NB_TAPIS] = { 0, 1 };
// L'inverse : le tapis de chaque zone (un par zone sur cette carte), celui
// qui s'allume quand la zone obtient un créneau et peut chauffer en continu.
static const int8_t TAPIS_DE_ZONE[NB_ZONES] = { 0, 1 };
static_assert(NB_TAPIS == NB_ZONES, "plusieurs tapis par zone : revoir TAPIS_DE_ZONE pour les repartir");

// NaN ne se compare à rien : sans ce garde-fou, une valeur non finie glissée
// dans un calcul traverserait la borne et empoisonnerait tout ce qui suit
// (demande, crédit d'arbitrage). Trouvé par le fuzzing.
static float borne(float v, float lo, float hi) { return !(v == v) ? lo : (v < lo ? lo : (v > hi ? hi : v)); }
static uint16_t ecartCirculaire(uint16_t de, uint16_t vers) { return (uint16_t)((vers + 1440 - de) % 1440); }

const char *nomDefaut(Defaut d) {
  switch (d) {
    case DEF_SONDE: return "SONDE";
    case DEF_SURCHAUFFE: return "SURCHAUFFE";
    case DEF_FIGE: return "SONDE FIGEE";
    case DEF_INEFFICACE: return "CHAUFFE SANS EFFET";
    default: return "OK";
  }
}

const char *nomNotification(TypeNotif t) {
  switch (t) {
    case NOTIF_DEFAUT: return "DEFAUT";
    case NOTIF_RETABLI: return "RETABLI";
    case NOTIF_DERIVE: return "DERIVE";
    case NOTIF_DERIVE_FIN: return "DERIVE_FIN";
    case NOTIF_SONDE_FIGEE: return "SONDE_FIGEE";
    case NOTIF_AUTOTUNE: return "AUTOTUNE";
    case NOTIF_CHUTE: return "CHUTE";
    case NOTIF_SANS_EFFET: return "SANS_EFFET";
    case NOTIF_INFO: return "INFO";
    case NOTIF_RAPPORT: return "RAPPORT";
    case NOTIF_TROP_CHAUD: return "TROP_CHAUD";
    case NOTIF_MAJ: return "MAJ";
    default: return "INCONNU";
  }
}

// ============================ RÉGLAGES =======================================

void reglagesParDefaut(ReglagesZone &r, uint8_t zone) {
  // memset volontaire, y compris sur les flottants : la structure est écrite
  // telle quelle en mémoire non volatile, et son remplissage doit être
  // déterministe jusque dans les octets de bourrage.
  memset(&r, 0, sizeof r);
  snprintf(r.nom, sizeof r.nom, "Zone %u", (unsigned)(zone + 1));
  r.consigneJour = (zone == 0) ? 32.0f : 28.0f;
  r.consigneNuit = (zone == 0) ? 26.0f : 24.0f;
  r.bande = 2.0f;
  r.ki = 0.0006f;
  r.tempMax = 40.0f;
  r.offset = 0.0f;
  r.debutJour = 8 * 60;
  r.debutNuit = 20 * 60;
  r.rampeMinutes = 45;
  r.inefficaceMinutes = 20;
  r.inefficaceDelta = 0.3f;  // hausse attendue sur la durée ci-dessus
  r.deriveSeuil = 3.0f;
  r.deriveMinutes = 15;  // volontairement plus court que inefficaceMinutes :
                         // on prévient avant de couper.
  r.chuteSeuil = 2.0f;
  r.chuteSecondes = 300;
}

// Un refus, et pourquoi (si l'appelant veut le savoir).
static bool refus(char *erreur, size_t taille, const char *format, ...) __attribute__((format(printf, 3, 4)));
static bool refus(char *erreur, size_t taille, const char *format, ...) {
  if (erreur) {
    va_list va;
    va_start(va, format);
    vsnprintf(erreur, taille, format, va);
    va_end(va);
  }
  return false;
}

bool reglagesValides(const ReglagesZone &r, char *erreur, size_t taille) {
#define ECHEC(msg) return refus(erreur, taille, "%s", msg)
  if (!(r.consigneJour >= CONSIGNE_MIN && r.consigneJour <= CONSIGNE_MAX))
    ECHEC("Consigne de jour hors 10-45 C");
  if (!(r.consigneNuit >= CONSIGNE_MIN && r.consigneNuit <= CONSIGNE_MAX))
    ECHEC("Consigne de nuit hors 10-45 C");
  if (!(r.bande >= BANDE_MIN && r.bande <= BANDE_MAX)) ECHEC("Bande hors 0.2-10 C");
  if (!(r.ki >= 0.0f && r.ki <= 0.01f)) ECHEC("Gain integral hors 0-0.01");
  if (!(r.tempMax >= TEMPMAX_MIN && r.tempMax <= TEMPMAX_MAX)) ECHEC("Seuil max hors 20-55 C");
  if (r.tempMax <= r.consigneJour || r.tempMax <= r.consigneNuit)
    ECHEC("Le seuil max doit rester au-dessus des consignes");
  if (!(fabsf(r.offset) <= OFFSET_ABS)) ECHEC("Offset de calibration hors +/-5 C");
  if (r.debutJour > 1439 || r.debutNuit > 1439) ECHEC("Heure invalide");
  if (r.debutJour == r.debutNuit) ECHEC("Jour et nuit ne peuvent commencer a la meme heure");
  if (r.rampeMinutes > 240) ECHEC("Rampe hors 0-240 min");
  if (r.inefficaceMinutes < 5 || r.inefficaceMinutes > 240) ECHEC("Delai d'inefficacite hors 5-240 min");
  if (!(r.inefficaceDelta >= 0.1f && r.inefficaceDelta <= 5.0f)) ECHEC("Hausse attendue hors 0.1-5 C");
  if (!(r.deriveSeuil >= 0.5f && r.deriveSeuil <= 15.0f)) ECHEC("Seuil de derive hors 0.5-15 C");
  if (r.deriveMinutes < 5 || r.deriveMinutes > 600) ECHEC("Delai de derive hors 5-600 min");
  if (!(r.chuteSeuil >= 0.5f && r.chuteSeuil <= 20.0f)) ECHEC("Seuil de chute hors 0.5-20 C");
  if (r.chuteSecondes < 30 || r.chuteSecondes > 3600) ECHEC("Fenetre de chute hors 30-3600 s");
#undef ECHEC
  return true;
}

// Réparation en place : une NVS corrompue ne doit jamais pouvoir appliquer une
// consigne aberrante. Chaque champ hors bornes revient à sa valeur par défaut.
// Ajoute un mot (et un espace) à une liste bornée ; silencieux quand elle est pleine.
static void ajouterMot(char *liste, size_t taille, const char *mot) {
  const size_t l = strlen(liste);
  snprintf(liste + l, taille - l, "%s ", mot);
}

bool assainirReglages(ReglagesZone &r, uint8_t zone, char *rapport, size_t taille) {
  ReglagesZone d;
  reglagesParDefaut(d, zone);
  bool corrige = false;
  char liste[160] = "";

#define REPARE(champ, cond, nom)          \
  if (!(cond)) {                          \
    r.champ = d.champ;                    \
    corrige = true;                       \
    ajouterMot(liste, sizeof liste, nom); \
  }

  r.nom[sizeof(r.nom) - 1] = '\0';
  bool nomOk = r.nom[0] != '\0';
  for (size_t i = 0; r.nom[i]; i++)
    if ((unsigned char)r.nom[i] < 32) nomOk = false;
  if (!nomOk) {
    memcpy(r.nom, d.nom, sizeof r.nom);
    corrige = true;
  }

  REPARE(consigneJour,
         isfinite(r.consigneJour) && r.consigneJour >= CONSIGNE_MIN && r.consigneJour <= CONSIGNE_MAX, "jour")
  REPARE(consigneNuit,
         isfinite(r.consigneNuit) && r.consigneNuit >= CONSIGNE_MIN && r.consigneNuit <= CONSIGNE_MAX, "nuit")
  REPARE(bande, isfinite(r.bande) && r.bande >= BANDE_MIN && r.bande <= BANDE_MAX, "bande")
  REPARE(ki, isfinite(r.ki) && r.ki >= 0.0f && r.ki <= 0.01f, "ki")
  REPARE(tempMax, isfinite(r.tempMax) && r.tempMax >= TEMPMAX_MIN && r.tempMax <= TEMPMAX_MAX, "max")
  REPARE(offset, isfinite(r.offset) && fabsf(r.offset) <= OFFSET_ABS, "offset")
  REPARE(debutJour, r.debutJour <= 1439, "debutJour")
  REPARE(debutNuit, r.debutNuit <= 1439, "debutNuit")
  REPARE(rampeMinutes, r.rampeMinutes <= 240, "rampe")
  REPARE(inefficaceMinutes, r.inefficaceMinutes >= 5 && r.inefficaceMinutes <= 240, "inefficace")
  REPARE(inefficaceDelta,
         isfinite(r.inefficaceDelta) && r.inefficaceDelta >= 0.1f && r.inefficaceDelta <= 5.0f, "delta")
  REPARE(deriveSeuil, isfinite(r.deriveSeuil) && r.deriveSeuil >= 0.5f && r.deriveSeuil <= 15.0f, "derive")
  REPARE(deriveMinutes, r.deriveMinutes >= 5 && r.deriveMinutes <= 600, "dureeDerive")
  REPARE(chuteSeuil, isfinite(r.chuteSeuil) && r.chuteSeuil >= 0.5f && r.chuteSeuil <= 20.0f, "chute")
  REPARE(chuteSecondes, r.chuteSecondes >= 30 && r.chuteSecondes <= 3600, "fenetreChute")
#undef REPARE

  // Cohérences croisées, vérifiées après coup
  if (r.tempMax <= r.consigneJour || r.tempMax <= r.consigneNuit) {
    r.tempMax = d.tempMax;
    r.consigneJour = d.consigneJour;
    r.consigneNuit = d.consigneNuit;
    corrige = true;
    ajouterMot(liste, sizeof liste, "coherence");
  }
  if (r.debutJour == r.debutNuit) {
    r.debutJour = d.debutJour;
    r.debutNuit = d.debutNuit;
    corrige = true;
    ajouterMot(liste, sizeof liste, "heures");
  }

  if (corrige && rapport) snprintf(rapport, taille, "%s", liste);
  return corrige;
}

// ============================ CYCLE / CONSIGNE ===============================

// --- Plages horaires (F5) ----------------------------------------------------

void programmeParDefaut(Programme &p, const ReglagesZone cfg[NB_ZONES]) {
  // memset : la structure part telle quelle en mémoire non volatile, octets
  // de bourrage compris.
  memset(&p, 0, sizeof p);
  for (uint8_t j = 0; j < NB_JEUX; j++) {
    const bool jourDabord = cfg[0].debutJour < cfg[0].debutNuit;
    Plage &a = p.plages[j][0], &b = p.plages[j][1];
    Plage &jour = jourDabord ? a : b, &nuit = jourDabord ? b : a;
    jour.debut = cfg[0].debutJour;
    nuit.debut = cfg[0].debutNuit;
    snprintf(jour.nom, sizeof jour.nom, "%s", "Jour");
    snprintf(nuit.nom, sizeof nuit.nom, "%s", "Nuit");
    for (uint8_t z = 0; z < NB_ZONES; z++) {
      jour.consigne[z] = cfg[z].consigneJour;
      nuit.consigne[z] = cfg[z].consigneNuit;
    }
    p.nb[j] = 2;
  }
}

bool programmeValide(const Programme &p, const ReglagesZone cfg[NB_ZONES], char *erreur, size_t taille) {
#define ECHEC(...) return refus(erreur, taille, __VA_ARGS__)
  for (uint8_t j = 0; j < NB_JEUX; j++) {
    const uint8_t n = p.nb[j];
    if (n < 1 || n > NB_PLAGES) ECHEC("Plages : de 1 a %u par jour", (unsigned)NB_PLAGES);
    for (uint8_t k = 0; k < n; k++) {
      const Plage &q = p.plages[j][k];
      if (q.debut > 1439) ECHEC("Plage %u : heure invalide", (unsigned)k + 1);
      if (k > 0 && q.debut < p.plages[j][k - 1].debut + ECART_PLAGES_MIN)
        ECHEC("Plages : debuts croissants, %u min d'ecart au moins", (unsigned)ECART_PLAGES_MIN);
      if (k == n - 1 && n > 1 && p.plages[j][0].debut + 1440 < q.debut + ECART_PLAGES_MIN)
        ECHEC("Plages : la derniere doit finir %u min avant la premiere du lendemain",
              (unsigned)ECART_PLAGES_MIN);
      if (memchr(q.nom, '\0', sizeof q.nom) == nullptr) ECHEC("Plage %u : nom trop long", (unsigned)k + 1);
      for (uint8_t z = 0; z < NB_ZONES; z++) {
        const float c = q.consigne[z];
        if (!(c >= CONSIGNE_MIN && c <= CONSIGNE_MAX))
          ECHEC("Plage %u, zone %u : consigne hors 10-45 C", (unsigned)k + 1, (unsigned)z + 1);
        if (!(c < cfg[z].tempMax))
          ECHEC("Plage %u, zone %u : consigne au-dessus de la coupure", (unsigned)k + 1, (unsigned)z + 1);
      }
    }
  }
#undef ECHEC
  return true;
}

bool assainirProgramme(Programme &p, const ReglagesZone cfg[NB_ZONES]) {
  for (uint8_t j = 0; j < NB_JEUX; j++)
    for (uint8_t k = 0; k < NB_PLAGES; k++) p.plages[j][k].nom[sizeof p.plages[j][k].nom - 1] = '\0';
  if (programmeValide(p, cfg, nullptr, 0)) return false;
  programmeParDefaut(p, cfg);  // inactif : retour au jour et à la nuit de chaque zone
  return true;
}

uint8_t Controleur::jeuDu(uint8_t jourSemaine) const {
  return (prog.weekend && (jourSemaine == 0 || jourSemaine == 6)) ? 1 : 0;
}

// La plage la plus fraîche du jeu (somme des consignes des zones) : la nuit.
// Aucune quand il n'y a qu'une plage, ou que toutes se valent.
int8_t Controleur::plageNuit(uint8_t jeu) const {
  const uint8_t n = prog.nb[jeu];
  if (n < 2 || n > NB_PLAGES) return -1;
  int8_t mini = -1;
  float vMini = 0.0f, vMaxi = 0.0f;
  for (uint8_t k = 0; k < n; k++) {
    float v = 0.0f;
    for (uint8_t z = 0; z < NB_ZONES; z++) v += prog.plages[jeu][k].consigne[z];
    if (mini < 0 || v < vMini) {
      mini = (int8_t)k;
      vMini = v;
    }
    if (k == 0 || v > vMaxi) vMaxi = v;
  }
  return vMaxi > vMini ? mini : -1;
}

// Début effectif d'une plage : en hiver, la nuit commence plus tôt et la plage
// qui la suit plus tard, de la moitié du raccourcissement chacune, sans jamais
// s'approcher d'une plage voisine à moins de ECART_PLAGES_MIN.
uint16_t Controleur::debutPlage(uint8_t jeu, uint8_t k) const {
  const uint8_t n = prog.nb[jeu];
  const uint16_t d = prog.plages[jeu][k].debut;
  const int8_t nuit = plageNuit(jeu);  // -1 avec moins de deux plages
  if (m_raccourci == 0 || nuit < 0) return d;
  // Voisines sans modulo : n vaut au moins 2 ici, et nuit < n.
  const uint8_t matin = (uint8_t)(nuit + 1 < n ? nuit + 1 : 0);
  const uint16_t demi = m_raccourci / 2;
  auto marge = [&](uint16_t ecart) -> uint16_t {
    uint16_t m = ecart > ECART_PLAGES_MIN ? (uint16_t)(ecart - ECART_PLAGES_MIN) : 0;
    if (n == 2) m /= 2;  // le matin et la nuit mangent le même intervalle
    return m < demi ? m : demi;
  };
  if (k == (uint8_t)nuit) {
    const uint16_t recul = marge(ecartCirculaire(prog.plages[jeu][k ? k - 1 : n - 1].debut, d));
    return (uint16_t)((d + 1440 - recul) % 1440);
  }
  if (k == matin) {
    const uint16_t avance = marge(ecartCirculaire(d, prog.plages[jeu][k + 1 < n ? k + 1 : 0].debut));
    return (uint16_t)((d + avance) % 1440);
  }
  return d;
}

// Les plages d'un jeu pour une zone, triées par début effectif : le
// raccourcissement d'hiver peut faire passer une nuit avant minuit.
uint8_t Controleur::plagesTriees(uint8_t jeu, uint8_t z, int16_t debuts[NB_PLAGES], float cons[NB_PLAGES],
                                 bool nuits[NB_PLAGES], const char *noms[NB_PLAGES]) const {
  uint8_t n = prog.nb[jeu];
  if (n < 1) n = 1;
  if (n > NB_PLAGES) n = NB_PLAGES;
  const int8_t nuit = plageNuit(jeu);
  for (uint8_t k = 0; k < n; k++) {
    int16_t d = (int16_t)debutPlage(jeu, k);
    float c = prog.plages[jeu][k].consigne[z];
    bool nu = (int8_t)k == nuit;
    const char *nom = prog.plages[jeu][k].nom;
    uint8_t i = k;
    while (i > 0 && debuts[i - 1] > d) {  // insertion : quatre éléments au plus
      debuts[i] = debuts[i - 1];
      cons[i] = cons[i - 1];
      nuits[i] = nuits[i - 1];
      noms[i] = noms[i - 1];
      i--;
    }
    debuts[i] = d;
    cons[i] = c;
    nuits[i] = nu;
    noms[i] = nom;
  }
  return n;
}

bool Controleur::moment(uint8_t z, Moment &mo) const {
  if (!m_heureConnue || z >= NB_ZONES) return false;
  const uint16_t m = m_minutes % 1440;
  if (!prog.actif) {
    const ReglagesZone &c = cfg[z];
    uint16_t dJ = debutJour(z), dN = debutNuit(z);
    if (m_raccourci) {  // une heure de jour au moins
      const uint16_t jour = ecartCirculaire(dJ, dN);
      const uint16_t possible = jour > 60 ? (uint16_t)(jour - 60) : 0;
      const uint16_t r = m_raccourci < possible ? m_raccourci : possible;
      dJ = (uint16_t)((dJ + r / 2) % 1440);
      dN = (uint16_t)((dN + 1440 - (r - r / 2)) % 1440);
    }
    const uint16_t depuisJour = ecartCirculaire(dJ, m);
    const bool jour = depuisJour < ecartCirculaire(dJ, dN);
    mo.actuelle = jour ? c.consigneJour : c.consigneNuit;
    mo.avant = mo.suivante = jour ? c.consigneNuit : c.consigneJour;
    mo.depuis = jour ? depuisJour : ecartCirculaire(dN, m);
    mo.dans = ecartCirculaire(m, jour ? dN : dJ);
    mo.nuit = !jour;
    mo.nom = nullptr;
    return true;
  }
  // La veille entière (débuts décalés d'un jour), aujourd'hui, et la première
  // plage du lendemain : la période en cours et ses deux voisines y sont toujours.
  int16_t debuts[2 * NB_PLAGES + 1] = {};  // (toujours remplis jusqu'au lendemain ; l'analyseur l'ignore)
  float cons[2 * NB_PLAGES + 1];
  bool nuits[2 * NB_PLAGES + 1];
  const char *noms[2 * NB_PLAGES + 1];
  uint8_t n = 0;
  int16_t d[NB_PLAGES];
  float c[NB_PLAGES];
  bool nu[NB_PLAGES];
  const char *no[NB_PLAGES];
  const uint8_t jours[3] = { (uint8_t)((m_jourSemaine + 6) % 7), (uint8_t)(m_jourSemaine % 7),
                             (uint8_t)((m_jourSemaine + 1) % 7) };
  for (uint8_t i = 0; i < 3; i++) {
    const uint8_t k = plagesTriees(jeuDu(jours[i]), z, d, c, nu, no);
    const uint8_t retenues = i == 2 ? 1 : k;
    for (uint8_t q = 0; q < retenues; q++) {
      debuts[n] = (int16_t)(d[q] + (i - 1) * 1440);
      cons[n] = c[q];
      nuits[n] = nu[q];
      noms[n] = no[q];
      n++;
    }
  }
  uint8_t i = 0;
  while (debuts[i + 1] <= (int16_t)m) i++;  // le premier début du lendemain borne la recherche
  const uint8_t avant = i > 0 ? (uint8_t)(i - 1) : i;
  mo.avant = cons[avant];
  mo.actuelle = cons[i];
  mo.suivante = cons[i + 1];
  mo.depuis = (uint16_t)((int16_t)m - debuts[i]);
  mo.dans = (uint16_t)(debuts[i + 1] - (int16_t)m);
  mo.nuit = nuits[i];
  mo.nom = noms[i];
  return true;
}

uint16_t Controleur::avancePrechauffe(uint8_t z, float hausse) const {
  if (z >= NB_ZONES || !(hausse > 0.0f)) return 0;
  const float v = borne(zone[z].vitesseMontee, MONTEE_MIN, MONTEE_MAX);
  const float minutes = 1.2f * hausse / v * 60.0f;
  return minutes >= AVANCE_MAX_MIN ? AVANCE_MAX_MIN : (uint16_t)lroundf(minutes);
}

float Controleur::consignePour(uint8_t z) const { return consigneCalculee(z, m_prechauffage); }

float Controleur::consigneCalculee(uint8_t z, bool prechauffe) const {
  const ReglagesZone &c = cfg[z];
  // Le décalage saisonnier (et celui des vacances) s'ajoute à la consigne du
  // moment, jour comme nuit. Il est borné par les mêmes limites que les
  // consignes elles-mêmes : un cyclage mal réglé ne doit pas pouvoir
  // descendre la zone n'importe où.
  const float decalage = decalageTotal();
  Moment mo;
  if (!moment(z, mo)) return borne(c.consigneJour + decalage, CONSIGNE_MIN, CONSIGNE_MAX);
  float base = mo.actuelle;
  // Préchauffage : une hausse est déjà atteinte à l'heure dite, la rampe ne
  // sert donc qu'aux baisses.
  const bool hausse = mo.actuelle > mo.avant;
  if (c.rampeMinutes > 0 && mo.depuis < c.rampeMinutes && !(m_prechauffage && hausse))
    base = mo.avant + (mo.actuelle - mo.avant) * ((float)mo.depuis / c.rampeMinutes);
  if (prechauffe && mo.suivante > mo.actuelle && mo.dans <= avancePrechauffe(z, mo.suivante - mo.actuelle))
    base = mo.suivante;
  return borne(base + decalage, CONSIGNE_MIN, CONSIGNE_MAX);
}

int8_t Controleur::periodeJour(uint8_t z) const {
  Moment mo;
  if (z >= NB_ZONES || !moment(z, mo)) return -1;
  return mo.nuit ? 0 : 1;
}

void Controleur::vacances(bool actif, float decalage, bool alertesTot) {
  m_vacances = actif;
  m_vacDecalage = (actif && decalage == decalage) ? borne(decalage, -10.0f, 0.0f) : 0.0f;
  m_vacAlertes = actif && alertesTot;
}

float Controleur::seuilDerive(uint8_t z) const {
  const float s = cfg[z].deriveSeuil;
  return (m_vacAlertes && s > DERIVE_VACANCES) ? DERIVE_VACANCES : s;
}

// Vitesse de montée (préchauffage) : celle que la régulation s'autorise vers
// une consigne plus haute, d'après le modèle de la plaque. Tant que la plaque
// n'est pas apprise, on garde la valeur prudente par défaut.
void Controleur::suivreMontee(uint8_t z, uint32_t nowMs) {
  (void)nowMs;
  ZoneEtat &s = zone[z];
  if (!s.regul.modele().appris) return;  // (la régulation vient de faire son pas)
  s.vitesseMontee = borne(s.regul.vitesseMontee(1.0f) * 3600.0f, MONTEE_MIN, MONTEE_MAX);
}

// ============================ NOTIFICATIONS ==================================

void Controleur::notifier(TypeNotif t, uint8_t z, const char *fmt, ...) {
  if (m_nbNotifs >= 10) return;  // file pleine : on ne bloque jamais
  Notification &n = m_file[m_nbNotifs++];
  n.type = t;
  n.zone = z;
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(n.texte, sizeof n.texte, fmt, ap);
  va_end(ap);
}

bool Controleur::prendreNotification(Notification &n) {
  if (m_nbNotifs == 0) return false;
  n = m_file[0];
  for (uint8_t i = 1; i < m_nbNotifs; i++) m_file[i - 1] = m_file[i];
  m_nbNotifs--;
  return true;
}

// ============================ CYCLE DE VIE ===================================

bool Controleur::tapisAllume(uint8_t tapis) const {
  if (tapis >= NB_TAPIS) return false;
  return m_tapisDeZone[ZONE_DE_TAPIS[tapis]] == (int8_t)tapis;
}

uint32_t Controleur::finImpulsionMs(uint8_t tapis) const {
  if (!tapisAllume(tapis)) return 0;
  return m_finAbs[ZONE_DE_TAPIS[tapis]];
}

uint8_t Controleur::masqueTapis() const {
  uint8_t m = 0;
  for (uint8_t z = 0; z < NB_ZONES; z++)
    if (m_tapisDeZone[z] >= 0) m |= (uint8_t)(1u << m_tapisDeZone[z]);
  return m;
}

int8_t Controleur::tapisActif() const {
  for (uint8_t z = 0; z < NB_ZONES; z++)
    if (m_tapisDeZone[z] >= 0) return m_tapisDeZone[z];
  return -1;
}

void Controleur::limiterZones(uint8_t maxZones) {
  if (maxZones < 1) maxZones = 1;
  if (maxZones > NB_ZONES) maxZones = NB_ZONES;
  m_maxZones = maxZones;
}

void Controleur::maintenance(uint32_t nowMs, uint16_t minutes) {
  if (minutes == 0) {
    m_maintenanceFin = 0;
    notifier(NOTIF_INFO, 0xFF, "Maintenance terminee, regulation reprise.");
    return;
  }
  m_maintenanceFin = nowMs + (uint32_t)minutes * 60000UL;
  if (m_maintenanceFin == 0) m_maintenanceFin = 1;  // 0 signifie « inactif »
  notifier(NOTIF_INFO, 0xFF, "Maintenance : chauffage coupe pour %u min, reprise automatique.",
           (unsigned)minutes);
}

uint32_t Controleur::maintenanceRestanteMs(uint32_t nowMs) const {
  if (m_maintenanceFin == 0) return 0;
  const int32_t reste = (int32_t)(m_maintenanceFin - nowMs);
  return reste > 0 ? (uint32_t)reste : 0;
}

void Controleur::horairesSoleil(bool actif, uint16_t lever, uint16_t coucher) {
  // Un lever après le coucher n'a pas de sens : on garde alors les horaires fixes.
  m_soleilActif = actif && lever < 1440 && coucher < 1440 && lever < coucher;
  if (m_soleilActif) {
    m_lever = lever;
    m_coucher = coucher;
  }
}

bool Controleur::forcerChauffe(uint8_t z, uint32_t nowMs, uint32_t ms) {
  if (z >= NB_ZONES || zone[z].defaut != DEF_AUCUN || m_suspendu || m_maintenanceFin != 0) return false;
  m_forcee = (int8_t)z;
  m_forceFin = nowMs + ms;
  return true;
}

void Controleur::demarrer(uint32_t nowMs) {
  m_dernierAvance = nowMs;
  m_periodeOuverte = false;
  // reprise au point de fonctionnement mémorisé
  for (uint8_t z = 0; z < NB_ZONES; z++) zone[z].regul.equilibreConnu(zone[z].biais);
}

void Controleur::horloge(bool connue, uint16_t minutes, uint8_t jourSemaine) {
  m_heureConnue = connue;
  m_minutes = minutes;
  m_jourSemaine = jourSemaine % 7;
  for (uint8_t z = 0; z < NB_ZONES; z++) zone[z].heureConnue = connue;
}

void Controleur::declencherDefaut(uint8_t z, Defaut d, bool compter, const char *detail) {
  if (zone[z].defaut != DEF_AUCUN) return;
  zone[z].defaut = d;
  zone[z].demande = 0.0f;
  zone[z].integrale = 0.0f;
  zone[z].autotune = AT_INACTIF;
  zone[z].croiseOuvert = false;
  zone[z].regul.equilibreConnu(zone[z].biais);
  zone[z].regul.reinitialiser();
  lacherApprentissage(z);
  m_tapisDeZone[z] = -1;
  m_finAbs[z] = 0;
  if (compter && d <= DEF_INEFFICACE) zone[z].nbDefauts[d]++;
  if (detail && detail[0])
    notifier(NOTIF_DEFAUT, z, "%s en DEFAUT : %s (%.2f C) : %s. Chauffage coupe et verrouille.", cfg[z].nom,
             nomDefaut(d), (double)zone[z].temperature, detail);
  else
    notifier(NOTIF_DEFAUT, z, "%s en DEFAUT : %s (%.2f C). Chauffage coupe et verrouille.", cfg[z].nom,
             nomDefaut(d), (double)zone[z].temperature);
}

void Controleur::leverDefauts(uint32_t nowMs) {
  (void)nowMs;
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    if (zone[z].defaut == DEF_AUCUN) continue;
    zone[z].defaut = DEF_AUCUN;
    zone[z].msFigee = 0;
    zone[z].figeSignale = false;
    zone[z].lecturesInvalides = 0;
    zone[z].episodeActif = false;
    zone[z].msChauffeEpisode = 0;
    zone[z].sansEffetSignale = false;
    zone[z].msDerive = 0;
    zone[z].deriveActive = false;
    zone[z].tempChute = NAN;
    zone[z].msChute = 0;
    zone[z].chuteSignalee = false;
    zone[z].croiseOuvert = false;
    zone[z].regul.equilibreConnu(zone[z].biais);  // reprise au point de fonctionnement appris
    zone[z].regul.reinitialiser();
    notifier(NOTIF_RETABLI, z, "%s : defaut leve, regulation reprise.", cfg[z].nom);
  }
}

void Controleur::oublierMesures() {
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    ZoneEtat &s = zone[z];
    s.croiseOuvert = false;
    s.tempChute = NAN;  // une sonde lâchée après avoir été chauffée « chute »
    s.msChute = 0;
    s.chuteSignalee = false;
    s.derniereBrute = NAN;
    s.msFigee = 0;
    s.episodeActif = false;
    s.msChauffeEpisode = 0;
    // l'état estimé de la plaque suivait une sonde qu'on vient de manipuler
    s.regul.equilibreConnu(s.biais);
    s.regul.reinitialiser();
    if (m_zoneAppr == (int8_t)z) finirApprentissage(z, 0, "sondes manipulees");
  }
}

void Controleur::appliquerDefautsRestaures(const uint8_t d[NB_ZONES]) {
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    if (d[z] == DEF_AUCUN || d[z] > DEF_INEFFICACE) continue;
    zone[z].defaut = (Defaut)d[z];
    notifier(NOTIF_DEFAUT, z, "%s : defaut %s restaure au demarrage — il ne se leve pas tout seul.",
             cfg[z].nom, nomDefaut((Defaut)d[z]));
  }
}

// ============================ APPRENTISSAGE DE LA PLAQUE =====================

// Consigne visée par la période en cours, fin de rampe comprise : la marge pour
// apprendre se juge sur elle, et non sur la consigne de l'instant qui suit
// encore la rampe du matin.
float Controleur::cibleDe(uint8_t z) const {
  float c = consignePour(z);
  Moment mo;
  if (moment(z, mo)) {
    const float finRampe = mo.actuelle + decalageTotal();
    if (finRampe > c) c = finRampe;
  }
  return c;
}

bool Controleur::lancerAutotune(uint8_t z, uint32_t nowMs, char *erreur, size_t taille) {
  if (z >= NB_ZONES) {
    if (erreur) snprintf(erreur, taille, "Zone invalide");
    return false;
  }
  if (zone[z].defaut != DEF_AUCUN) {
    if (erreur) snprintf(erreur, taille, "Zone en defaut");
    return false;
  }
  if (!isfinite(zone[z].temperature)) {
    if (erreur) snprintf(erreur, taille, "Pas de mesure valide");
    return false;
  }
  for (uint8_t k = 0; k < NB_ZONES; k++)
    if (zone[k].autotune == AT_ATTENTE || zone[k].autotune == AT_OSCILLE) {
      if (erreur) snprintf(erreur, taille, "Un apprentissage est deja en cours");
      return false;
    }
  ZoneEtat &s = zone[z];
  s.autotune = AT_ATTENTE;
  s.atDebut = nowMs;
  if (cibleDe(z) - s.temperature >= APPRENTISSAGE_MARGE)
    notifier(NOTIF_AUTOTUNE, z, "%s : apprentissage de la plaque demande (impulsions de chauffe, ~5 min).",
             cfg[z].nom);
  else
    notifier(NOTIF_AUTOTUNE, z,
             "%s : apprentissage de la plaque demande : la zone se refroidit d'abord de %.1f C pour avoir de "
             "la marge.",
             cfg[z].nom, (double)(APPRENTISSAGE_MARGE - (cibleDe(z) - s.temperature)));
  return true;
}

void Controleur::arreterAutotune(uint8_t z) {
  if (zone[z].autotune == AT_ATTENTE || zone[z].autotune == AT_OSCILLE) {
    lacherApprentissage(z);
    zone[z].autotune = AT_INACTIF;
    zone[z].regul.equilibreConnu(zone[z].biais);
    zone[z].regul.reinitialiser();
    notifier(NOTIF_AUTOTUNE, z, "%s : apprentissage interrompu.", cfg[z].nom);
  }
}

void Controleur::oublierPlaque(uint8_t z) {
  ZoneEtat &s = zone[z];
  lacherApprentissage(z);
  ModelePlaque m;
  modeleParDefaut(m);
  s.regul.modele(m);
  s.autotune = AT_INACTIF;
  s.modeleModifie = false;
  s.apprTente = false;  // réapprise dès qu'il y aura de la marge
  s.msAttenteAppr = 0;
  s.regul.equilibreConnu(s.biais);
  s.regul.reinitialiser();
  notifier(NOTIF_AUTOTUNE, z,
           "%s : plaque oubliee ; elle sera reapprise a la prochaine montee en temperature.", cfg[z].nom);
}

// (Les appelants ont vérifié la marge, et qu'aucun autre apprentissage ne
// tourne ni que la chauffe n'est suspendue.)
void Controleur::demarrerApprentissage(uint8_t z, uint32_t nowMs) {
  ZoneEtat &s = zone[z];
  m_appr.demarrer(nowMs, s.temperature, cibleDe(z));
  m_zoneAppr = (int8_t)z;
  s.autotune = AT_OSCILLE;
  s.atTrop = 0;
  for (uint8_t k = 0; k < NB_ZONES; k++) {
    s.atRef[k] = NAN;  // fixées à la première impulsion
    s.atMsAutre[k] = 0;
    s.atCroise[k] = 0;
  }
  s.croiseOuvert = false;
  notifier(NOTIF_AUTOTUNE, z, "%s : apprentissage de la plaque : quelques impulsions de chauffe (~5 min).",
           cfg[z].nom);
}

// La zone attend, sans chauffer, de pouvoir apprendre sa plaque.
bool Controleur::attendApprentissage(uint8_t z) const {
  // (Une zone qui attend un apprentissage demandé ne passe pas par ici.)
  return m_apprAuto && !zone[z].regul.modele().appris && !zone[z].apprTente && !m_suspendu &&
         m_maintenanceFin == 0 && m_forcee < 0 && m_zoneAppr != (int8_t)z;
}

// Arrête l'apprentissage en cours sur la zone z (s'il y en a un) et rend à la
// régulation le modèle qu'elle avait avant l'écoute d'une montée.
void Controleur::lacherApprentissage(uint8_t z) {
  if (m_zoneAppr != (int8_t)z) return;
  m_appr.arreter();
  m_zoneAppr = -1;
  if (m_modelePrudent) {
    zone[z].regul.modele(m_modeleAvant);
    m_modelePrudent = false;
  }
}

void Controleur::finirApprentissage(uint8_t z, uint32_t nowMs, const char *raison) {
  (void)nowMs;
  ZoneEtat &s = zone[z];
  lacherApprentissage(z);
  s.autotune = AT_ECHEC;
  s.regul.equilibreConnu(s.biais);
  s.regul.reinitialiser();
  notifier(NOTIF_AUTOTUNE, z, "%s : apprentissage abandonne (%s) ; la regulation garde son modele.",
           cfg[z].nom, raison);
}

// Une mesure de la zone en apprentissage : impulsions, garde-fous, résultat.
void Controleur::suivreApprentissage(uint8_t z, uint32_t nowMs, float uApplique, float dt) {
  ZoneEtat &s = zone[z];
  // En SUIVI (plaque lourde), la régulation ordinaire chauffe et la demande
  // est déjà la sienne : l'apprentissage ne fait qu'écouter.
  const bool ecoutait = m_appr.ecoute();
  const Apprentissage::Etat avant = m_appr.etat();
  const float u = m_appr.pas(nowMs, s.temperature, uApplique, dt);
  if (avant == Apprentissage::BASE && m_appr.etat() == Apprentissage::IMPULSION) {
    // Première impulsion : les sondes des zones au repos sont observées d'ici.
    for (uint8_t k = 0; k < NB_ZONES; k++) {
      const ZoneEtat &a = zone[k];
      s.atRef[k] = a.temperature;
      s.atMsAutre[k] = 0;
      s.atCroise[k] = 0;
      s.atRepos[k] = a.msDerniereChauffe == 0 || nowMs - a.msDerniereChauffe >= APPRENTISSAGE_CROISE_REPOS_MS;
    }
  }
  if (!ecoutait && m_appr.ecoute()) {
    // Les impulsions n'ont pas suffi : la régulation va chauffer une plaque
    // qu'elle connaît mal. Elle prend ce que les impulsions laissent deviner,
    // en la croyant un peu plus vive et sa sonde un peu plus lente : elle voit
    // ainsi la plaque plus chaude qu'elle n'est, et la montée reste sage.
    // Faute de mieux, elle suppose la sonde la plus lente admise.
    m_modeleAvant = s.regul.modele();
    ModelePlaque p = m_modeleAvant, v;
    if (m_appr.provisoire(v)) {
      p.gain = fminf(v.gain * PROVISOIRE_GAIN, GAIN_MAX);
      p.retard = fminf(v.retard * PROVISOIRE_RETARD, RETARD_MAX);
    } else {
      p.retard = RETARD_MAX;
    }
    p.appris = 0;
    s.regul.modele(p);
    s.regul.equilibreConnu(s.biais);
    s.regul.rejouer(m_appr, false);
    m_modelePrudent = true;
  }
  if (!ecoutait) {
    s.demande = u;
    // (deux lectures de suite : une lecture parasite n'arrête rien)
    const bool trop = s.temperature >= cfg[z].tempMax - 1.0f || s.temperature >= cibleDe(z);
    s.atTrop = trop ? (uint8_t)(s.atTrop + 1) : 0;
    if (s.atTrop >= 2) {
      finirApprentissage(z, nowMs, "temperature trop proche de la consigne");
      s.demande = 0.0f;
      return;
    }
  }
  // La chaleur des impulsions doit arriver sur la sonde de CETTE zone : si la
  // sonde d'une zone qui n'a pas chauffé s'en charge, les sondes sont inversées
  // et les impulsions suivantes chaufferaient une plaque que rien ne surveille.
  // (En SUIVI, la zone chauffe sous la régulation : le contrôle croisé ordinaire
  // s'en charge.)
  // Elle doit monter nettement (trois lectures de suite : une lecture parasite
  // n'accuse personne) quand la sonde de la zone qui chauffe, elle, ne bouge
  // guère.
  for (uint8_t k = 0; k < NB_ZONES && !ecoutait; k++) {
    if (k == z || !s.atRepos[k] || s.atMsAutre[k] > 0) continue;
    const ZoneEtat &a = zone[k];
    // (La zone qui apprend a une mesure ; une autre mesurée à la première
    // impulsion le reste.)
    if (a.defaut != DEF_AUCUN || !isfinite(s.atRef[k])) continue;
    const float hausse = a.temperature - s.atRef[k];
    const float soi = s.temperature - s.atRef[z];
    if (hausse < APPRENTISSAGE_HAUSSE_AUTRE || soi >= 0.5f * hausse) {
      s.atCroise[k] = 0;
      continue;
    }
    if (++s.atCroise[k] < 3) continue;
    char detail[96];
    snprintf(detail, sizeof detail, "ses impulsions chauffent la sonde de %s (+%.1f C) : sondes inversees ?",
             cfg[k].nom, (double)hausse);
    declencherDefaut(z, DEF_INEFFICACE, true, detail);
    snprintf(detail, sizeof detail, "sa sonde chauffe sous le tapis de %s (sondes inversees ?)", cfg[z].nom);
    declencherDefaut(k, DEF_INEFFICACE, true, detail);
    return;
  }
  if (m_appr.enCours()) return;
  m_zoneAppr = -1;
  m_modelePrudent = false;
  if (m_appr.etat() != Apprentissage::FINI) {
    if (ecoutait) {
      s.regul.modele(m_modeleAvant);
    } else {
      // après des impulsions, la régulation repart de la mesure
      s.regul.equilibreConnu(s.biais);
      s.regul.reinitialiser();
    }
    s.autotune = AT_ECHEC;
    notifier(NOTIF_AUTOTUNE, z,
             "%s : apprentissage non concluant (reponse de la sonde trop faible ou irreguliere) ; la "
             "regulation garde "
             "son modele.",
             cfg[z].nom);
    return;
  }
  const ModelePlaque m = m_appr.resultat();
  s.regul.modele(m);
  // L'état estimé suivait l'ancien modèle (ou rien, pendant les impulsions) :
  // on le recalcule sur les mesures de l'apprentissage, avec le nouveau.
  if (!ecoutait) s.regul.equilibreConnu(s.biais);
  s.regul.rejouer(m_appr, ecoutait);
  s.modeleModifie = true;
  s.autotune = AT_FINI;
  notifier(NOTIF_AUTOTUNE, z,
           "%s : plaque apprise : %.1f C/min a pleine puissance, sonde en retard de %.0f s (%u impulsion%s).",
           cfg[z].nom, (double)(m.gain * 60.0f), (double)m.retard, (unsigned)m_appr.impulsions(),
           m_appr.impulsions() > 1 ? "s" : "");
}

// ============================ MESURE ET PI ===================================

void Controleur::mesure(uint8_t z, float brute, uint32_t nowMs, float dtSec) {
  ZoneEtat &s = zone[z];
  const ReglagesZone &c = cfg[z];

  if (s.defaut != DEF_AUCUN) {
    s.demande = 0.0f;
    s.msChauffeMesure = 0;
    s.msDernierPas = 0;
    return;
  }

  // --- 1. Lectures non exploitables --------------------------------------
  // 85,00 °C est la valeur du registre du DS18B20 quand aucune conversion n'a
  // abouti : ce n'est pas une mesure. On l'ignore, et seules des répétitions
  // font conclure à une panne.
  const bool valeurReset = fabsf(brute - VALEUR_RESET_DS18B20) < 0.01f;
  const bool horsPlage = !isfinite(brute) || brute < TEMP_MIN_PLAUSIBLE || brute > TEMP_MAX_PLAUSIBLE;
  if (valeurReset || horsPlage) {
    if (++s.lecturesInvalides >= MAX_LECTURES_INVALIDES) declencherDefaut(z, DEF_SONDE);
    return;
  }
  s.lecturesInvalides = 0;

  // Saut aberrant isolé : ignoré, sans compter comme une panne de sonde.
  if (isfinite(s.brute) && fabsf(brute - s.brute) > SAUT_MAX && s.sautsConsecutifs + 1 < SAUT_CONFIRMATIONS) {
    s.sautsConsecutifs++;
    return;
  }
  s.sautsConsecutifs = 0;

  s.brute = brute;
  s.temperature = brute + c.offset;  // calibration
  s.consigneEff = consignePour(z);

  // --- 2. Coupure absolue, hors de la boucle de régulation ----------------
  if (s.temperature >= c.tempMax) {
    declencherDefaut(z, DEF_SURCHAUFFE);
    return;
  }

  const float erreur = s.consigneEff - s.temperature;

  // --- 3. Sonde figée -----------------------------------------------------
  // Une valeur strictement identique pendant très longtemps trahit un capteur
  // bloqué. C'est dangereux : figée bas, la coupure de surchauffe ne se
  // déclencherait jamais non plus.
  // Le compteur n'avance QUE si le système essaie de faire bouger la
  // température (chauffe demandée, ou écart notable à la consigne). Sans cette
  // condition, une zone parfaitement à l'équilibre — qui ne chauffe pas et ne
  // bouge donc plus d'un LSB — serait déclarée en panne à tort. Contrepartie
  // assumée : une sonde bloquée pile sur une consigne déjà atteinte, sans
  // chauffe, reste indétectable — il n'y a alors aucune information à exploiter.
  if (isfinite(s.derniereBrute) && fabsf(brute - s.derniereBrute) < 0.001f) {
    // (Une zone qui attend exprès sans chauffer — refroidissement avant un
    // apprentissage, plaque pas encore apprise — n'essaie rien.)
    const bool retenue = s.autotune == AT_ATTENTE || attendApprentissage(z);
    const bool onTenteDeBouger = (s.demande > 0.05f) || (fabsf(erreur) > 0.3f && !retenue);
    if (onTenteDeBouger) {
      s.msFigee += (uint32_t)(dtSec * 1000.0f);
      if (s.msFigee >= FIGE_DEFAUT_MS) {
        declencherDefaut(z, DEF_FIGE);
        return;
      }
      if (s.msFigee >= FIGE_ALERTE_MS && !s.figeSignale) {
        s.figeSignale = true;
        notifier(NOTIF_SONDE_FIGEE, z, "%s : sonde figee a %.2f C depuis %lu min — a verifier.", c.nom,
                 (double)brute, (unsigned long)(s.msFigee / 60000));
      }
    }
  } else {
    s.msFigee = 0;
    s.figeSignale = false;
    s.derniereBrute = brute;
  }

  // --- 4. Régulation par modèle, ou apprentissage de la plaque -------------
  // Chauffe réellement délivrée depuis le pas précédent de la régulation (et
  // non depuis la dernière lecture : une lecture écartée ne remet rien à zéro).
  const float dtReg = s.msDernierPas ? (float)(nowMs - s.msDernierPas) / 1000.0f : dtSec;
  const float uApplique = dtReg > 0.0f ? borne((float)s.msChauffeMesure / (dtReg * 1000.0f), 0.0f, 1.0f)
                                       : 0.0f;
  s.msChauffeMesure = 0;
  s.msDernierPas = nowMs ? nowMs : 1;

  if (m_zoneAppr == (int8_t)z && !m_appr.ecoute()) {
    suivreApprentissage(z, nowMs, uApplique, dtReg);
    s.croiseOuvert = false;  // impulsions volontaires : le contrôle croisé est fait à part
    return;
  }
  if (s.autotune == AT_ATTENTE) {
    // Apprentissage demandé : la zone ne chauffe plus le temps d'avoir de la marge.
    s.demande = 0.0f;
    s.croiseOuvert = false;
    if (cibleDe(z) - s.temperature >= APPRENTISSAGE_MARGE) {
      if (m_suspendu || m_maintenanceFin != 0 || m_forcee >= 0)
        finirApprentissage(z, nowMs, "regulation suspendue");
      else
        demarrerApprentissage(z, nowMs);
    } else if (nowMs - s.atDebut > APPRENTISSAGE_ATTENTE_MS) {
      finirApprentissage(z, nowMs, "la zone ne s'est pas assez refroidie en 1 h");
    }
    return;
  }
  // Plaque jamais apprise : on l'apprend seul, une fois par démarrage, depuis
  // une plaque au repos qui a de la marge sous sa consigne (démarrage à froid,
  // montée du matin). D'ici là, la zone ne chauffe pas : sans modèle, une
  // sonde lente la ferait dépasser (voir APPRENTISSAGE_ATTENTE_AUTO_MS).
  if (attendApprentissage(z)) {
    const float marge = cibleDe(z) - s.temperature;
    bool autreEnAttente = false;
    for (uint8_t k = 0; k < NB_ZONES; k++)
      if (zone[k].autotune == AT_ATTENTE) autreEnAttente = true;
    const bool auRepos = s.msDerniereChauffe == 0 || nowMs - s.msDerniereChauffe >= APPRENTISSAGE_REPOS_MS;
    if (marge >= Apprentissage::MARGE_MIN && auRepos && m_zoneAppr < 0 && !autreEnAttente) {
      demarrerApprentissage(z, nowMs);
      s.apprTente = true;
      s.msAttenteAppr = 0;
      s.demande = 0.0f;
      return;
    }
    if (marge > APPRENTISSAGE_BANDE && s.msAttenteAppr == 0) s.msAttenteAppr = nowMs ? nowMs : 1;
    if (s.msAttenteAppr == 0 || nowMs - s.msAttenteAppr < APPRENTISSAGE_ATTENTE_AUTO_MS) {
      s.demande = 0.0f;
      s.croiseOuvert = false;
      return;
    }
    // assez attendu : elle se chauffe avec le modèle du prototype, et
    // apprendra au prochain démarrage
    s.apprTente = true;
    notifier(NOTIF_AUTOTUNE, z,
             "%s : plaque pas encore apprise (pas de marge sous la consigne) ; regulation avec le modele du "
             "prototype.",
             cfg[z].nom);
  }

  // Part de l'alimentation que la zone peut espérer : tout, sauf si un seul
  // tapis peut chauffer à la fois et que les autres zones demandent aussi.
  float uMax = 1.0f;
  if (m_maxZones < NB_ZONES && m_prioritaire != (int8_t)z) {
    float autres = 0.0f;
    for (uint8_t k = 0; k < NB_ZONES; k++)
      if (k != z && zone[k].defaut == DEF_AUCUN) autres += zone[k].demande;
    uMax = borne(1.0f - autres, 0.25f, 1.0f);
  }
  s.demande = s.regul.pas(s.temperature, s.consigneEff, uApplique, uMax, dtReg);
  if (m_zoneAppr == (int8_t)z) {
    // plaque lourde : l'apprentissage écoute la montée sous la régulation
    suivreApprentissage(z, nowMs, uApplique, dtReg);
  }
  s.plaque = s.regul.plaque();
  s.reference = s.regul.reference();
  s.biais = s.regul.equilibre();
  s.integrale = s.regul.partIntegrale();
  suivreMontee(z, nowMs);

  // --- 5. Chauffe sans effet ---------------------------------------------
  // Constat : on demande de la chaleur depuis longtemps et la température ne
  // gagne rien. Les causes possibles sont un tapis grillé, un MOSFET mort, une
  // sonde qui a quitté la source de chaleur — ou tout simplement une puissance
  // insuffisante pour la pièce du jour.
  //
  // Ces causes sont indissociables avec une seule sonde et sans mesure de
  // courant : le tapis met deux minutes à se faire sentir sur la sonde, ce qui
  // interdit de conclure en comparant les périodes de chauffe et de repos.
  //
  // C'est pourquoi ce diagnostic ALERTE mais ne coupe pas. Couper le chauffage
  // d'un terrarium déjà trop froid ne protège de rien : dans l'hypothèse la
  // plus fréquente — une nuit exceptionnellement froide — la coupure aggrave
  // exactement le problème qu'elle prétend traiter. Les coupures restent
  // réservées aux cas où arrêter de chauffer protège vraiment : surchauffe,
  // sonde absente, sonde bloquée.
  if (s.demande > 0.05f && erreur > 1.0f) {
    if (!s.episodeActif) {
      s.episodeActif = true;
      s.tempRefEpisode = s.temperature;
      s.msChauffeEpisode = 0;
      s.sansEffetSignale = false;
    } else if (s.temperature >= s.tempRefEpisode + c.inefficaceDelta) {
      s.tempRefEpisode = s.temperature;  // ça monte : le tapis agit
      s.msChauffeEpisode = 0;
      s.sansEffetSignale = false;
    } else if (!s.sansEffetSignale && s.msChauffeEpisode >= (uint32_t)c.inefficaceMinutes * 60000UL) {
      s.sansEffetSignale = true;
      notifier(NOTIF_SANS_EFFET, z,
               "%s : %u min de chauffe sans gagner %.1f C (%.2f C, consigne %.2f). "
               "Tapis, MOSFET, bilame ouvert, sonde deplacee ou puissance insuffisante.",
               c.nom, (unsigned)c.inefficaceMinutes, (double)c.inefficaceDelta, (double)s.temperature,
               (double)s.consigneEff);
    }
  } else {
    s.episodeActif = false;
    s.msChauffeEpisode = 0;
    s.sansEffetSignale = false;
  }

  // --- 5 bis. Contrôle croisé : la chaleur de ce tapis va-t-elle ailleurs ? --
  verifierCroisement(z);
  if (s.defaut != DEF_AUCUN) return;

  // --- 6. Chute brutale : porte restée ouverte, tapis débranché, courant
  //        d'air. Bien plus rapide que le diagnostic « chauffe sans effet »,
  //        qui met vingt minutes à conclure.
  if (!isfinite(s.tempChute)) {
    s.tempChute = s.temperature;
    s.msChute = 0;
  }
  s.msChute += (uint32_t)(dtSec * 1000.0f);
  if (s.msChute >= (uint32_t)c.chuteSecondes * 1000UL) {
    const float chute = s.tempChute - s.temperature;
    if (chute >= c.chuteSeuil && !s.chuteSignalee) {
      s.chuteSignalee = true;
      notifier(NOTIF_CHUTE, z, "%s : chute de %.1f C en %u s (%.2f -> %.2f) — terrarium ouvert ?", c.nom,
               (double)chute, (unsigned)c.chuteSecondes, (double)s.tempChute, (double)s.temperature);
    } else if (chute < c.chuteSeuil * 0.5f) {
      s.chuteSignalee = false;
    }
    s.tempChute = s.temperature;
    s.msChute = 0;
  }

  // --- 7. Dérive douce : on prévient avant le défaut franc ----------------
  // En vacances, le seuil peut être abaissé : personne n'est là pour voir.
  // Une consigne prise en avance par le préchauffage n'est pas encore due :
  // l'écart se mesure à celle de l'heure.
  const float seuil = seuilDerive(z);
  const float ecart = m_prechauffage ? consigneCalculee(z, false) - s.temperature : erreur;
  if (ecart > seuil) {
    s.msDerive += (uint32_t)(dtSec * 1000.0f);
    if (!s.deriveActive && s.msDerive >= (uint32_t)c.deriveMinutes * 60000UL) {
      s.deriveActive = true;
      notifier(NOTIF_DERIVE, z, "%s : %.1f C sous la consigne depuis %u min (%.2f au lieu de %.2f).", c.nom,
               (double)ecart, (unsigned)c.deriveMinutes, (double)s.temperature,
               (double)(s.temperature + ecart));
    }
  } else {
    if (s.deriveActive && ecart < seuil * 0.5f) {
      s.deriveActive = false;
      notifier(NOTIF_DERIVE_FIN, z, "%s : temperature revenue a %.2f C (consigne %.2f).", c.nom,
               (double)s.temperature, (double)s.consigneEff);
    }
    s.msDerive = 0;
  }

  // --- 8. Trop chaud sans chauffer : canicule, soleil, lampe ---------------
  //        La chauffe ne peut pas refroidir. On prévient bien avant la
  //        coupure de surchauffe, qui n'arrive que lorsqu'il est déjà tard.
  // (Si haut, la régulation ne chauffe plus : la plaque est au-dessus.)
  if (-erreur > seuil) {
    s.msTropChaud += (uint32_t)(dtSec * 1000.0f);
    if (!s.tropChaudActif && s.msTropChaud >= (uint32_t)c.deriveMinutes * 60000UL) {
      s.tropChaudActif = true;
      notifier(NOTIF_TROP_CHAUD, z,
               "%s : %.1f C AU-DESSUS de la consigne depuis %u min sans chauffer (%.2f C) — aerer, ombrer.",
               c.nom, (double)-erreur, (unsigned)c.deriveMinutes, (double)s.temperature);
    }
  } else {
    if (s.tropChaudActif && -erreur < seuil * 0.5f) {
      s.tropChaudActif = false;
      notifier(NOTIF_DERIVE_FIN, z, "%s : temperature redescendue a %.2f C (consigne %.2f).", c.nom,
               (double)s.temperature, (double)s.consigneEff);
    }
    s.msTropChaud = 0;
  }
}

// ============================ COMPTABILITÉ ET ORDONNANCEMENT =================

float Controleur::duty(uint8_t z) const {
  uint32_t total = 0;
  for (uint8_t i = 0; i < NB_SEAUX; i++) total += zone[z].seaux[i];
  return 100.0f * (float)total / (float)(NB_SEAUX * SEAU_MS);  // chaque seau compte sa durée au plus
}

void Controleur::comptabiliser(uint32_t nowMs, uint32_t delta) {
  const uint32_t seauCourant = nowMs / SEAU_MS;
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    ZoneEtat &s = zone[z];
    if (s.indexSeau == 0) s.indexSeau = seauCourant;
    // Fenêtre réellement glissante : on efface les seaux traversés depuis la
    // dernière visite, au lieu de tout remettre à zéro périodiquement.
    uint32_t saut = seauCourant - s.indexSeau;
    if (saut > NB_SEAUX) saut = NB_SEAUX;
    for (uint32_t k = 1; k <= saut; k++) s.seaux[(s.indexSeau + k) % NB_SEAUX] = 0;
    s.indexSeau = seauCourant;
  }
  // Chauffe réelle de chaque zone depuis le tour précédent : son tapis était
  // allumé, mais la minuterie l'a éteint à la fin prévue de l'impulsion même si
  // la boucle a été retenue plus longtemps (échange réseau).
  uint32_t chauffe[NB_ZONES] = {};
  const uint32_t avant = nowMs - delta;
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    if (m_tapisDeZone[z] < 0) continue;
    // (Allumé au tour précédent, donc avant la fin prévue de sa fenêtre.)
    const uint32_t reste = m_finAbs[z] - avant;
    const uint32_t on = reste < delta ? reste : delta;
    chauffe[z] = on;
    ZoneEtat &s = zone[z];
    s.msDerniereChauffe = nowMs ? nowMs : 1;
    // Une chauffe qui chevauche la frontière de deux seaux est répartie entre
    // eux : tout mettre dans le seau courant faisait dépasser 100 % de charge
    // d'une fraction de tour (trouvé par le fuzzing).
    const uint32_t fin = avant + on;
    const uint32_t seauFin = fin / SEAU_MS;
    const uint32_t dansSeau = fin - seauFin * SEAU_MS;
    if (on > dansSeau) {  // (une impulsion dure moins qu'un seau)
      s.seaux[(seauFin + NB_SEAUX - 1) % NB_SEAUX] += on - dansSeau;
      s.seaux[seauFin % NB_SEAUX] += dansSeau;
    } else {
      s.seaux[seauFin % NB_SEAUX] += on;
    }
    // Cumul pour le calcul d'énergie, au reste près d'une visite à l'autre :
    // une impulsion peut ne durer que quelques millisecondes.
    s.msChauffeReste += on;
    s.secondesChauffe += s.msChauffeReste / 1000;
    s.msChauffeReste %= 1000;
    s.msChauffeMesure += on;
    if (s.episodeActif) s.msChauffeEpisode += on;
  }
  // Contrôle croisé (et apprentissage) : qui a chauffé pendant la fenêtre.
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    ZoneEtat &s = zone[z];
    for (uint8_t k = 0; k < NB_ZONES; k++) {
      if (chauffe[k] == 0) continue;
      if (m_zoneAppr == (int8_t)z && k != z) s.atMsAutre[k] += chauffe[k];
      if (!s.croiseOuvert) continue;
      if (k == z)
        s.croiseMsChauffe += chauffe[k];
      else
        s.croiseMsAutre[k] += chauffe[k];
    }
  }
}

// ============================ CONTRÔLE CROISÉ ================================

void Controleur::ouvrirCroisement(uint8_t z) {
  ZoneEtat &s = zone[z];
  s.croiseOuvert = true;
  s.croiseMsChauffe = 0;
  for (uint8_t k = 0; k < NB_ZONES; k++) {
    s.croiseRef[k] = zone[k].temperature;
    s.croiseMsAutre[k] = 0;
  }
}

/*  Signature d'une inversion : la zone z pousse à fond depuis CROISE_CHAUFFE_MS
    de chauffe effective et sa sonde n'a rien gagné, pendant qu'une zone k qui
    n'a pas chauffé une seconde voit la sienne prendre CROISE_HAUSSE_AUTRE.
    Chacune de ces conditions écarte un cas légitime :
    - zone à l'équilibre, qui maintient sans pousser : pas « à fond » ;
    - terrarium froid, tapis faible : la sonde de k ne bouge pas non plus ;
    - deux zones dans le même terrarium : la sonde de z, posée sur son propre
      tapis, monte bien avant celle de k ;
    - k qui chauffe elle-même : sa hausse ne prouve rien, la fenêtre l'ignore.
    Alors les deux zones sont coupées : celle qui chauffe n'agit pas sur sa
    sonde, et celle dont la sonde monte reçoit une chaleur qu'elle ne commande
    pas — si elle se mettait à chauffer, ce serait l'autre plaque qui monterait. */
void Controleur::verifierCroisement(uint8_t z) {
  ZoneEtat &s = zone[z];
  const bool pousse = s.demande >= CROISE_DEMANDE_MIN && (s.consigneEff - s.temperature) > CROISE_ECART_MIN;
  if (!pousse) {
    s.croiseOuvert = false;
    return;
  }
  if (!s.croiseOuvert) {
    ouvrirCroisement(z);
    return;
  }
  if (s.temperature >= s.croiseRef[z] + CROISE_REPONSE) {  // sa sonde réagit : le tapis agit
    ouvrirCroisement(z);
    return;
  }
  if (s.croiseMsChauffe < CROISE_CHAUFFE_MS) return;

  for (uint8_t k = 0; k < NB_ZONES; k++) {
    if (k == z || s.croiseMsAutre[k] > 0) continue;
    const ZoneEtat &a = zone[k];
    if (a.defaut != DEF_AUCUN || !isfinite(a.temperature) || !isfinite(s.croiseRef[k])) continue;
    const float hausse = a.temperature - s.croiseRef[k];
    if (hausse < CROISE_HAUSSE_AUTRE) continue;

    char detail[96];
    snprintf(detail, sizeof detail, "sa sonde ne bouge pas, celle de %s a pris %.1f C (sondes inversees ?)",
             cfg[k].nom, (double)hausse);
    declencherDefaut(z, DEF_INEFFICACE, true, detail);
    snprintf(detail, sizeof detail, "sa sonde chauffe sous le tapis de %s (sondes inversees ?)", cfg[z].nom);
    declencherDefaut(k, DEF_INEFFICACE, true, detail);
    return;
  }
  ouvrirCroisement(z);  // rien de probant : nouvelle fenêtre
}

/*  Impulsions : à chaque période de PERIODE_MS, chaque zone reçoit une fenêtre
    de chauffe proportionnelle à sa demande. Quand un seul tapis peut chauffer
    à la fois, les fenêtres se suivent (l'ordre alterne d'une période à l'autre)
    et, si les demandes dépassent la période, elles sont réduites : la zone en
    apprentissage passe d'abord (une impulsion doit être entière), puis la zone
    prioritaire compte double.                                                  */
void Controleur::planifier(uint32_t nowMs) {
  m_debutPeriode = nowMs;
  m_periodeOuverte = true;
  float part[NB_ZONES];
  for (uint8_t z = 0; z < NB_ZONES; z++)
    part[z] = zone[z].defaut != DEF_AUCUN ? 0.0f : borne(zone[z].demande, 0.0f, 1.0f);
  if (m_forcee >= 0)
    for (uint8_t z = 0; z < NB_ZONES; z++) part[z] = ((int8_t)z == m_forcee) ? 1.0f : 0.0f;

  if (m_maxZones >= NB_ZONES) {
    for (uint8_t z = 0; z < NB_ZONES; z++) {
      m_fenDebut[z] = 0;
      m_fenFin[z] = (uint16_t)lroundf(part[z] * (float)PERIODE_MS);
    }
    return;
  }

  float somme = 0.0f;
  for (uint8_t z = 0; z < NB_ZONES; z++) somme += part[z];
  if (somme > 1.0f) {
    // L'alimentation ne suffit pas à tout le monde. Dans l'ordre :
    //  1. la zone qui apprend sa plaque (ses impulsions sont des mesures) ;
    //  2. ce qui tient chaque plaque à sa consigne (son besoin). Si même les
    //     besoins dépassent ce qui reste, chacune en reçoit de quoi rester au
    //     même écart sous sa consigne — la zone prioritaire à un écart moitié
    //     moindre : aucune ne porte seule tout le manque, aucune n'est affamée ;
    //  3. le reste au prorata de ce qui manque encore à chacune, la zone
    //     prioritaire comptant double.
    float accorde[NB_ZONES] = {};
    bool fixe[NB_ZONES] = {};
    float reste = 1.0f;
    if (m_zoneAppr >= 0) {  // (elle demande : sans elle, la somme tiendrait)
      accorde[m_zoneAppr] = part[m_zoneAppr];
      fixe[m_zoneAppr] = true;
      reste -= accorde[m_zoneAppr];
    }
    float besoin[NB_ZONES] = {}, coutEcart[NB_ZONES] = {};
    for (uint8_t z = 0; z < NB_ZONES; z++) {
      if (fixe[z]) continue;
      besoin[z] = fminf(part[z], zone[z].regul.equilibreA(zone[z].consigneEff));
      // part de chauffe rendue par degré d'écart accepté (deux fois moins
      // d'écart pour la zone prioritaire)
      coutEcart[z] = zone[z].regul.partParDegre() / ((int8_t)z == m_prioritaire ? 2.0f : 1.0f);
    }
    float sb = 0.0f;
    for (uint8_t z = 0; z < NB_ZONES; z++) sb += besoin[z];
    if (sb > reste) {
      // Écart commun e : besoin - e x coût, la somme faisant ce qui reste ;
      // une zone dont la part tomberait sous 0 n'en reçoit pas.
      // (Chaque passe retire une zone, ou s'arrête.)
      for (;;) {
        float s = 0.0f, cd = 0.0f;
        for (uint8_t z = 0; z < NB_ZONES; z++) {
          if (coutEcart[z] <= 0.0f) continue;
          s += besoin[z];
          cd += coutEcart[z];
        }
        const float e = cd > 0.0f ? (s - reste) / cd : 0.0f;
        bool retire = false;
        for (uint8_t z = 0; z < NB_ZONES; z++) {
          if (coutEcart[z] <= 0.0f || besoin[z] - e * coutEcart[z] >= 0.0f) continue;
          besoin[z] = 0.0f;
          coutEcart[z] = 0.0f;
          retire = true;
        }
        if (!retire) {
          for (uint8_t z = 0; z < NB_ZONES; z++)
            if (coutEcart[z] > 0.0f) besoin[z] -= e * coutEcart[z];
          break;
        }
      }
    }
    for (uint8_t z = 0; z < NB_ZONES; z++) {
      const float pris = fminf(besoin[z], reste);
      accorde[z] += pris;
      reste -= pris;
    }
    // (Les demandes dépassent la période : il manque toujours quelque chose à
    // quelqu'un, et la zone qui apprend a déjà tout ce qu'elle demande.)
    if (reste > 1e-4f) {
      float pondere = 0.0f;
      for (uint8_t z = 0; z < NB_ZONES; z++)
        pondere += ((int8_t)z == m_prioritaire ? 2.0f : 1.0f) * (part[z] - accorde[z]);
      float distribue = 0.0f;
      for (uint8_t z = 0; z < NB_ZONES; z++) {
        const float manque = part[z] - accorde[z];
        const float w = ((int8_t)z == m_prioritaire ? 2.0f : 1.0f) * manque;
        const float pris = fminf(manque, reste * w / pondere);
        accorde[z] += pris;
        distribue += pris;
      }
      // ce qu'une zone n'a pas pu prendre revient aux autres
      float surplus = reste - distribue;
      for (uint8_t z = 0; z < NB_ZONES; z++) {
        const float pris = fminf(fmaxf(part[z] - accorde[z], 0.0f), surplus);
        accorde[z] += pris;
        surplus -= pris;
      }
    }
    for (uint8_t z = 0; z < NB_ZONES; z++) part[z] = accorde[z];
  }
  uint16_t t = 0;
  for (uint8_t i = 0; i < NB_ZONES; i++) {
    const uint8_t z = (uint8_t)((m_premiere + i) % NB_ZONES);
    m_fenDebut[z] = t;
    const long fin = lroundf((float)t + part[z] * (float)PERIODE_MS);
    t = (uint16_t)(fin > (long)PERIODE_MS ? PERIODE_MS : fin);
    m_fenFin[z] = t;
  }
  m_premiere = (uint8_t)((m_premiere + 1) % NB_ZONES);
}

void Controleur::ordonnancer(uint32_t nowMs) {
  // Maintenance : coupure temporaire avec reprise automatique à l'échéance.
  if (m_maintenanceFin != 0 && (int32_t)(nowMs - m_maintenanceFin) >= 0) {
    m_maintenanceFin = 0;
    notifier(NOTIF_INFO, 0xFF, "Fin de maintenance, regulation reprise.");
  }

  if (m_suspendu || m_maintenanceFin != 0) {
    m_periodeOuverte = false;
    for (uint8_t z = 0; z < NB_ZONES; z++) {
      // Sondes manipulées pendant un arrêt (entretien, identification) : les
      // références du contrôle croisé ne valent plus rien.
      zone[z].croiseOuvert = false;
      m_tapisDeZone[z] = -1;
      m_finAbs[z] = 0;
    }
    return;
  }

  // Essai de chauffe : la zone forcée chauffe seule, les autres attendent.
  if (m_forcee >= 0 && ((int32_t)(nowMs - m_forceFin) >= 0 || zone[m_forcee].defaut != DEF_AUCUN)) {
    m_forcee = -1;
    m_periodeOuverte = false;  // reprise de la régulation sans attendre la fin de période
  }

  if (!m_periodeOuverte || nowMs - m_debutPeriode >= PERIODE_MS) planifier(nowMs);

  const uint32_t dans = nowMs - m_debutPeriode;
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    const bool allume = zone[z].defaut == DEF_AUCUN && dans >= m_fenDebut[z] && dans < m_fenFin[z];
    m_tapisDeZone[z] = allume ? TAPIS_DE_ZONE[z] : (int8_t)-1;
    m_finAbs[z] = allume ? m_debutPeriode + m_fenFin[z] : 0;
  }
}

void Controleur::avancer(uint32_t nowMs) {
  const uint32_t delta = nowMs - m_dernierAvance;
  m_dernierAvance = nowMs;
  comptabiliser(nowMs, delta);
  ordonnancer(nowMs);
}
