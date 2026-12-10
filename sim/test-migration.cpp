/* Banc d'essai de la migration des réglages persistés : une mémoire NVS écrite
   par un firmware 3.2 (ou 3.3) doit être relue par le firmware courant sans
   rien perdre — WiFi, mots de passe et surtout le jeton d'appairage, dont la
   régénération dépairerait toutes les applications. La règle « on n'ajoute
   qu'en fin de structure » est vérifiée à la compilation (offsets figés) et à
   l'exécution (relecture d'une image 3.2 octet par octet).

     make migration */
#include "../src/reglages.h"
#include "../src/majauto.h"
#include "../src/regulation.h"
#include <cstddef>
#include <cstdio>
#include <cstring>
#include <cmath>

static int g_echecs = 0, g_total = 0;

// Générateur amorcé : sur PC, le hasard n'a pas à être imprévisible, seulement
// à varier d'un tirage à l'autre (esp_random() le remplace sur le socle).
static uint32_t alea() {
  static uint32_t graine = 2463534242u;
  graine ^= graine << 13;
  graine ^= graine >> 17;
  graine ^= graine << 5;
  return graine;
}
#define VERIFIE(cond, nom)                                        \
  do {                                                            \
    g_total++;                                                    \
    if (cond)                                                     \
      printf("   [ OK ] %s\n", nom);                              \
    else {                                                        \
      printf("   [ECHEC] %s (%s:%d)\n", nom, __FILE__, __LINE__); \
      g_echecs++;                                                 \
    }                                                             \
  } while (0)

// ReglagesReseau telle que le firmware 3.2.0 l'écrivait (jusqu'à sondeRom).
// Ne JAMAIS modifier : c'est l'image de référence des socles déjà en service.
struct ReglagesReseau32 {
  char ssid[33];
  char motDePasse[65];
  char webUtilisateur[17];
  char webHachage[65];
  bool verifierTls;
  char otaMotDePasse[33];
  char apMotDePasse[33];
  char urlAlertes[161];
  char urlHeartbeat[161];
  uint16_t heartbeatMinutes;
  char mqttHote[65];
  uint16_t mqttPort;
  char mqttUtilisateur[33];
  char mqttMotDePasse[65];
  char mqttPrefixe[33];
  bool mqttActif;
  bool mqttTls;
  bool decouverteHA;
  char jeton[25];
  char fuseau[48];
  char ntp[49];
  uint8_t sondeRom[NB_ZONES][8];
};

// Dispositions figées. Si l'une de ces lignes casse, un champ a été inséré au
// milieu d'une structure persistée : les socles en service perdraient leurs
// réglages à la mise à jour. Ajouter en fin, et figer la nouvelle taille ici.
static_assert(sizeof(ReglagesReseau32) == 912, "image 3.2 de ReglagesReseau");
static_assert(offsetof(ReglagesReseau, alerteJeton) == 912, "3.3 ajoute alerteJeton en fin de l'image 3.2");
static_assert(offsetof(ReglagesReseau, formatAlertes) == 977, "formatAlertes suit alerteJeton");
static_assert(offsetof(ReglagesReseau, ssid2) == 978, "3.5 ajoute le WiFi de secours en fin de l'image 3.4");
static_assert(sizeof(ReglagesReseau) == 1076, "taille de ReglagesReseau en 3.5");
static_assert(offsetof(ReglagesReseau, jeton) == offsetof(ReglagesReseau32, jeton), "le jeton ne bouge pas");
static_assert(offsetof(ReglagesReseau, sondeRom) == offsetof(ReglagesReseau32, sondeRom),
              "les sondes liées ne bougent pas");
static_assert(offsetof(ReglagesGlobaux, rapportActif) == 36, "3.5 ajoute ses reglages apres l'image 3.4");
static_assert(offsetof(ReglagesGlobaux, majAutoCoupee) == 61,
              "les mises a jour automatiques s'ajoutent apres la zone prioritaire");
static_assert(offsetof(ReglagesGlobaux, vacancesDebut) == 68,
              "vacances, prechauffage et saisons s'ajoutent apres les mises a jour automatiques");
static_assert(offsetof(ReglagesGlobaux, saisonTransitionJ) == 94,
              "la transition des saisons ferme l'image 3.5");
static_assert(offsetof(ReglagesGlobaux, revision) == 96,
              "3.6 ajoute la revision apres l'image 3.5 (96 octets)");
static_assert(sizeof(ReglagesGlobaux) == 100, "taille de ReglagesGlobaux en 3.6");
// Modèle de la plaque apprise (3.6), écrit tel quel : clé mp<zone>.
static_assert(offsetof(ModelePlaque, retard) == 4 && offsetof(ModelePlaque, appris) == 8,
              "gain, retard, appris : places fixes");
static_assert(sizeof(ModelePlaque) == 12, "taille de ModelePlaque");
static_assert(sizeof(Plage) == 32 && sizeof(Programme) == 260, "taille du programme de plages (F5)");
static_assert(sizeof(MajAuto::Etat) == 60, "taille de l'etat des mises a jour automatiques");
static_assert(sizeof(EtatMaj) == 97, "taille de EtatMaj");
static_assert(sizeof(StatsZone) == 16, "taille de StatsZone");
static_assert(sizeof(ReglagesZone) == 72, "taille de ReglagesZone");

int main() {
  printf("=== Migration des réglages persistés ===\n");

  // Une mémoire écrite par 3.2, remplie de valeurs reconnaissables.
  ReglagesReseau32 ancienne;
  memset(&ancienne, 0, sizeof ancienne);
  snprintf(ancienne.ssid, sizeof ancienne.ssid, "Maison");
  snprintf(ancienne.motDePasse, sizeof ancienne.motDePasse, "mot-de-passe-wifi");
  snprintf(ancienne.webUtilisateur, sizeof ancienne.webUtilisateur, "admin");
  snprintf(ancienne.mqttHote, sizeof ancienne.mqttHote,
           "203822f8cc7741d596f7897376bcce75.s1.eu.hivemq.cloud");
  ancienne.mqttPort = 8883;
  ancienne.mqttTls = true;
  ancienne.verifierTls = true;
  snprintf(ancienne.mqttPrefixe, sizeof ancienne.mqttPrefixe, "terrarium");
  snprintf(ancienne.jeton, sizeof ancienne.jeton, "ABCDEFGHIJKLMNOPQRSTUVWX");
  snprintf(ancienne.fuseau, sizeof ancienne.fuseau, "CET-1CEST,M3.5.0,M10.5.0/3");
  for (uint8_t z = 0; z < NB_ZONES; z++)
    for (uint8_t i = 0; i < 8; i++) ancienne.sondeRom[z][i] = (uint8_t)(0x28 + z * 16 + i);

  ReglagesReseau courante;
  memset(&courante, 0xA5, sizeof courante);  // sale avant relecture
  const size_t lu = Stockage::relireTolerant((const uint8_t *)&ancienne, sizeof ancienne, &courante,
                                             sizeof courante);
  VERIFIE(lu == sizeof ancienne, "une image 3.2 est relue en entier");
  VERIFIE(strcmp(courante.ssid, "Maison") == 0 && strcmp(courante.motDePasse, "mot-de-passe-wifi") == 0,
          "SSID et mot de passe WiFi conservés");
  VERIFIE(strcmp(courante.jeton, "ABCDEFGHIJKLMNOPQRSTUVWX") == 0,
          "jeton d'appairage conservé (sinon toutes les applications seraient dépairées)");
  VERIFIE(courante.mqttPort == 8883 && courante.mqttTls && courante.verifierTls &&
              strcmp(courante.mqttPrefixe, "terrarium") == 0,
          "broker, port, TLS et préfixe conservés");
  VERIFIE(memcmp(courante.sondeRom, ancienne.sondeRom, sizeof ancienne.sondeRom) == 0,
          "sondes liées conservées");
  VERIFIE(courante.alerteJeton[0] == '\0' && courante.formatAlertes == 0 && courante.ssid2[0] == '\0' &&
              courante.motDePasse2[0] == '\0',
          "champs ajoutés depuis (jeton d'alerte, format, WiFi de secours) : à zéro");

  // Une mémoire écrite par un firmware PLUS récent (retour en arrière) : on ne
  // garde que le préfixe que cette version connaît.
  uint8_t future[sizeof(ReglagesReseau) + 40];
  memset(future, 0, sizeof future);
  memcpy(future, &courante, sizeof courante);
  memset(future + sizeof courante, 0xEE, 40);
  ReglagesReseau relue;
  const size_t lu2 = Stockage::relireTolerant(future, sizeof future, &relue, sizeof relue);
  VERIFIE(lu2 == sizeof relue && memcmp(&relue, &courante, sizeof relue) == 0,
          "image plus récente : le préfixe connu est relu, le reste ignoré");

  // Rien d'exploitable.
  ReglagesReseau vide;
  VERIFIE(Stockage::relireTolerant(nullptr, 0, &vide, sizeof vide) == 0 && vide.ssid[0] == '\0',
          "mémoire absente : structure à zéro, 0 octet");
  VERIFIE(Stockage::relireTolerant(future, 0, &vide, sizeof vide) == 0, "longueur nulle : 0 octet");

  // Réglages globaux : même règle, mêmes effets.
  ReglagesGlobaux g;
  Stockage::reglagesGlobauxParDefaut(g);
  g.courantAlimA = 5.0f;
  g.saisonDebutEpoch = 1700000000u;
  ReglagesGlobaux g2;
  memset(&g2, 0xA5, sizeof g2);
  const size_t lg = Stockage::relireTolerant((const uint8_t *)&g, 36, &g2, sizeof g2);  // image 3.4
  VERIFIE(lg == 36 && g2.courantAlimA == 5.0f && g2.saisonDebutEpoch == 1700000000u,
          "globaux écrits par la 3.4 : relus en entier");
  VERIFIE(!g2.rapportActif && g2.prixKwh == 0.0f && !g2.ledEteinte && g2.ecranNuit == ECRAN_NUIT_ATTENUE &&
              !g2.soleilActif && g2.zonePrioritaire == 0,
          "…les réglages 3.5 valent zéro : pas de rapport, coût inconnu, LED allumée, écran atténué la nuit");
  VERIFIE(!Stockage::assainirGlobaux(g2), "…et jugés sains tels quels");
  {
    uint16_t debut = 0, fin = 0;
    Stockage::plageMaj(g2, debut, fin);
    VERIFIE(!g2.majAutoCoupee && debut == 180 && fin == 300,
            "…mises à jour automatiques actives, plage par défaut 03:00-05:00");
  }
  // Une mémoire 3.5 d'avant F15 (64 octets) : même résultat.
  {
    ReglagesGlobaux g3;
    const size_t l3 = Stockage::relireTolerant((const uint8_t *)&g, 61, &g3, sizeof g3);
    uint16_t debut = 0, fin = 0;
    Stockage::plageMaj(g3, debut, fin);
    VERIFIE(l3 == 61 && g3.courantAlimA == 5.0f && !g3.majAutoCoupee && debut == 180 && fin == 300 &&
                !Stockage::assainirGlobaux(g3),
            "globaux 3.5 d'avant les mises à jour automatiques : actives, plage par défaut");
  }
  // Une mémoire 3.5 d'avant les vacances et les saisons (68 octets).
  {
    ReglagesGlobaux g4;
    const size_t l4 = Stockage::relireTolerant((const uint8_t *)&g, 68, &g4, sizeof g4);
    VERIFIE(
        l4 == 68 && !Stockage::assainirGlobaux(g4) && g4.vacancesDebut == 0 && g4.vacancesFin == 0 &&
            !g4.prechauffage && !g4.saisonsActives,
        "globaux d'avant les vacances : aucunes vacances, ni préchauffage, ni saisons — sans « correction »");
    VERIFIE(g4.hiverDebut == 1201 && g4.hiverFin == 228 && g4.hiverDecalage == 2.0f &&
                g4.hiverRaccourciMin == 60 && g4.saisonTransitionJ == 14 && g4.vacancesAlertes,
            "…l'hiver par défaut est posé : 1er décembre au 28 février, 2 C, une heure, 14 jours");
    char e4[100];
    VERIFIE(Stockage::globauxValides(g4, e4, sizeof e4), "…et le tout est valide");
  }
  // Une mémoire 3.5 complète (96 octets, sans révision), écran en veille au
  // bout de 10 min (l'ancien défaut) : il reste désormais allumé le jour.
  {
    ReglagesGlobaux ancien;
    Stockage::reglagesGlobauxParDefaut(ancien);
    ancien.ecranVeilleMin = 10;
    ancien.revision = 0x5A5A5A5Au;  // hors de l'image : ne doit pas être relu
    ReglagesGlobaux g5;
    const size_t l5 = Stockage::relireTolerant((const uint8_t *)&ancien, offsetof(ReglagesGlobaux, revision),
                                               &g5, sizeof g5);
    const bool relue = l5 == 96 && g5.revision == 0 && g5.ecranVeilleMin == 10;
    VERIFIE(
        relue && !Stockage::assainirGlobaux(g5) && g5.ecranVeilleMin == 0 && g5.revision == REVISION_GLOBAUX,
        "globaux 3.5 complets : la veille de 10 min passe à « jamais », sans « correction »");
    g5.ecranVeilleMin = 5;
    VERIFIE(!Stockage::assainirGlobaux(g5) && g5.ecranVeilleMin == 5 && g5.revision == REVISION_GLOBAUX,
            "…une veille choisie ensuite est gardée");
    g5.revision = REVISION_GLOBAUX + 3;
    VERIFIE(!Stockage::assainirGlobaux(g5) && g5.revision == REVISION_GLOBAUX + 3 && g5.ecranVeilleMin == 5,
            "…une révision plus récente (retour en arrière) est laissée telle quelle");
  }
  VERIFIE(g2.ecranVeilleMin == 0 && g2.revision == REVISION_GLOBAUX,
          "globaux 3.4 : écran allumé le jour, révision à jour");
  g2.courantAlimA = 1e9f;
  VERIFIE(Stockage::assainirGlobaux(g2) && g2.courantAlimA == 3.0f,
          "une valeur aberrante est ramenée à la valeur par défaut");

  // Règles des réglages globaux : puissance disponible et cycle saisonnier.
  ReglagesGlobaux r;
  Stockage::reglagesGlobauxParDefaut(r);
  VERIFIE(Stockage::zonesSimultanees(r) == 1, "3 A, tapis 20 W sous 12 V : une seule zone à la fois");
  r.courantAlimA = 5.0f;
  VERIFIE(Stockage::zonesSimultanees(r) == 2, "5 A : deux zones (marge de 20 % comprise)");
  r.courantAlimA = 40.0f;
  VERIFIE(Stockage::zonesSimultanees(r) == NB_ZONES, "40 A : plafonné au nombre de zones");
  r.tensionV = 0.5f;
  VERIFIE(Stockage::zonesSimultanees(r) >= 1,
          "tension absurde : au moins une zone, pas de division par zéro");
  Stockage::reglagesGlobauxParDefaut(r);
  r.saisonActive = true;
  r.saisonDelta = 4.0f;
  r.saisonDescenteJ = 10;
  r.saisonPlateauJ = 20;
  r.saisonRemonteeJ = 10;
  r.saisonDebutEpoch = 1700000000u;
  const uint32_t J = 86400u;
  VERIFIE(Stockage::decalageSaisonnier(r, r.saisonDebutEpoch - 1) == 0.0f,
          "saison : avant le début, aucun décalage");
  VERIFIE(fabsf(Stockage::decalageSaisonnier(r, r.saisonDebutEpoch + 5 * J) + 2.0f) < 1e-4f,
          "saison : à mi-descente, la moitié de l'abaissement");
  VERIFIE(fabsf(Stockage::decalageSaisonnier(r, r.saisonDebutEpoch + 20 * J) + 4.0f) < 1e-4f,
          "saison : sur le plateau, l'abaissement entier");
  VERIFIE(fabsf(Stockage::decalageSaisonnier(r, r.saisonDebutEpoch + 35 * J) + 2.0f) < 1e-4f,
          "saison : à mi-remontée, la moitié");
  VERIFIE(Stockage::decalageSaisonnier(r, r.saisonDebutEpoch + 41 * J) == 0.0f,
          "saison : cycle terminé, retour à zéro");
  r.saisonActive = false;
  VERIFIE(Stockage::decalageSaisonnier(r, r.saisonDebutEpoch + 20 * J) == 0.0f, "saison inactive : zéro");
  r.saisonActive = true;
  r.saisonDescenteJ = r.saisonPlateauJ = r.saisonRemonteeJ = 0;
  char err[100];
  VERIFIE(!Stockage::globauxValides(r, err, sizeof err) && strstr(err, "au moins un jour"),
          "un cycle de zéro jour est refusé");
  VERIFIE(Stockage::assainirGlobaux(r) && !r.saisonActive, "…et désactivé à l'assainissement");
  r.saisonDescenteJ = 400;
  VERIFIE(!Stockage::globauxValides(r, nullptr, 0), "phase de 400 jours refusée (sans tampon d'erreur)");
  // Réglages 3.5.
  Stockage::reglagesGlobauxParDefaut(r);
  VERIFIE(Stockage::globauxValides(r, err, sizeof err), "réglages par défaut valides");
  r.prixKwh = 0.2516f;
  r.rapportActif = true;
  r.rapportMinutes = 21 * 60;
  VERIFIE(Stockage::globauxValides(r, err, sizeof err), "prix 0,2516 EUR et rapport à 21 h acceptés");
  r.prixKwh = -1.0f;
  VERIFIE(!Stockage::globauxValides(r, err, sizeof err) && strstr(err, "kWh"), "prix négatif refusé");
  VERIFIE(Stockage::assainirGlobaux(r) && r.prixKwh == 0.0f, "…et remis à « inconnu »");
  r.rapportMinutes = 1440;
  VERIFIE(!Stockage::globauxValides(r, err, sizeof err), "heure de rapport 24:00 refusée");
  Stockage::reglagesGlobauxParDefaut(r);
  r.soleilActif = true;
  VERIFIE(!Stockage::globauxValides(r, err, sizeof err) && strstr(err, "Position"),
          "soleil sans position : refusé");
  VERIFIE(Stockage::assainirGlobaux(r) && !r.soleilActif, "…et désactivé à l'assainissement");
  r.soleilActif = true;
  r.latitude = 48.86f;
  r.longitude = 2.35f;  // Paris
  VERIFIE(Stockage::globauxValides(r, err, sizeof err), "soleil avec une position plausible : accepté");
  r.latitude = 78.0f;
  VERIFIE(!Stockage::globauxValides(r, err, sizeof err), "au-delà du cercle polaire : refusé");
  Stockage::reglagesGlobauxParDefaut(r);
  r.zonePrioritaire = NB_ZONES + 1;
  VERIFIE(!Stockage::globauxValides(r, err, sizeof err), "zone prioritaire inexistante refusée");
  r.zonePrioritaire = 1;
  r.ecranNuit = 7;
  VERIFIE(!Stockage::globauxValides(r, err, sizeof err), "mode d'écran inconnu refusé");
  VERIFIE(Stockage::assainirGlobaux(r) && r.ecranNuit == ECRAN_NUIT_ATTENUE && r.zonePrioritaire == 1,
          "…assaini sans toucher au reste");
  Stockage::reglagesGlobauxParDefaut(r);
  VERIFIE(!r.majAutoCoupee && r.majPlageDebut == 180 && r.majPlageFin == 300,
          "mises à jour automatiques activées par défaut, la nuit de 03:00 à 05:00");
  r.majPlageDebut = 22 * 60;
  r.majPlageFin = 2 * 60;
  VERIFIE(Stockage::globauxValides(r, err, sizeof err), "plage 22:00-02:00 (passe minuit) acceptée");
  r.majPlageFin = 22 * 60;
  VERIFIE(!Stockage::globauxValides(r, err, sizeof err) && strstr(err, "vide"), "plage vide refusée");
  r.majPlageFin = 1440;
  VERIFIE(!Stockage::globauxValides(r, err, sizeof err), "fin à 24:00 refusée");
  VERIFIE(Stockage::assainirGlobaux(r) && r.majPlageDebut == 180 && r.majPlageFin == 300,
          "…plage abîmée ramenée à 03:00-05:00");

  // Vacances (F6).
  Stockage::reglagesGlobauxParDefaut(r);
  VERIFIE(!Stockage::vacancesEnCours(r, 1800000000u), "pas de vacances par défaut");
  r.vacancesDebut = 1800000000u;
  r.vacancesFin = r.vacancesDebut + 15 * J;
  r.vacancesDecalage = -2.0f;
  VERIFIE(Stockage::globauxValides(r, err, sizeof err), "quinze jours de vacances, 2 C de moins : acceptés");
  VERIFIE(!Stockage::vacancesEnCours(r, r.vacancesDebut - 1) &&
              Stockage::vacancesEnCours(r, r.vacancesDebut) &&
              Stockage::vacancesEnCours(r, r.vacancesFin - 1) && !Stockage::vacancesEnCours(r, r.vacancesFin),
          "vacances : du départ inclus au retour exclu");
  VERIFIE(!Stockage::vacancesEnCours(r, 0), "…jamais sans heure fiable");
  r.vacancesFin = r.vacancesDebut;
  VERIFIE(!Stockage::globauxValides(r, err, sizeof err) && strstr(err, "retour"),
          "retour avant le départ : refusé");
  VERIFIE(Stockage::assainirGlobaux(r) && r.vacancesDebut == 0 && r.vacancesFin == 0,
          "…dates abîmées : plus de vacances");
  r.vacancesDecalage = 3.0f;
  VERIFIE(!Stockage::globauxValides(r, err, sizeof err),
          "vacances plus chaudes : refusé (abaissement seulement)");
  // Saisons du calendrier (F9).
  Stockage::reglagesGlobauxParDefaut(r);
  VERIFIE(Stockage::facteurHiver(r, 1, 15) == 0.0f, "saisons non suivies : jamais d'hiver");
  r.saisonsActives = true;
  VERIFIE(Stockage::facteurHiver(r, 1, 15) == 1.0f && Stockage::facteurHiver(r, 12, 1) == 1.0f &&
              Stockage::facteurHiver(r, 2, 28) == 1.0f && Stockage::facteurHiver(r, 2, 29) == 1.0f,
          "plein hiver du 1er décembre au 28 février (29 compris), à cheval sur deux années");
  VERIFIE(Stockage::facteurHiver(r, 7, 14) == 0.0f && Stockage::facteurHiver(r, 4, 1) == 0.0f,
          "l'été : rien");
  const float f1 = Stockage::facteurHiver(r, 11, 24), f2 = Stockage::facteurHiver(r, 3, 7);
  VERIFIE(f1 > 0.4f && f1 < 0.6f && f2 > 0.4f && f2 < 0.6f,
          "passage progressif sur deux semaines, de part et d'autre");
  VERIFIE(Stockage::facteurHiver(r, 11, 30) > f1 && Stockage::facteurHiver(r, 3, 15) == 0.0f,
          "…qui croît vers l'hiver et s'éteint après");
  r.saisonTransitionJ = 0;
  VERIFIE(Stockage::facteurHiver(r, 11, 30) == 0.0f && Stockage::facteurHiver(r, 12, 1) == 1.0f,
          "sans transition : bascule nette");
  r.hiverDebut = 1301;
  VERIFIE(!Stockage::globauxValides(r, err, sizeof err) && strstr(err, "MMJJ"), "13e mois refusé");
  VERIFIE(Stockage::assainirGlobaux(r) && r.hiverDebut == 1201 && !r.saisonsActives,
          "…et ramené au défaut, saisons coupées");
  r.hiverDebut = 230;
  VERIFIE(!Stockage::dateMmjjValide(230) && Stockage::dateMmjjValide(229) && !Stockage::dateMmjjValide(0),
          "dates MMJJ : 30 février et 0 refusés, 29 février accepté");
  Stockage::reglagesGlobauxParDefaut(r);
  r.hiverRaccourciMin = 300;
  VERIFIE(!Stockage::globauxValides(r, err, sizeof err), "raccourcir la journée de 5 h : refusé");

  // Mot de passe du point d'accès, propre à chaque socle.
  {
    char mdp[33], autre[33];
    Stockage::genererMotDePasseAp(mdp, sizeof mdp, alea);
    Stockage::genererMotDePasseAp(autre, sizeof autre, alea);
    bool alphabetSur = strlen(mdp) == Stockage::LONGUEUR_MDP_AP;
    for (const char *c = mdp; *c; c++)
      if (!strchr("abcdefghjkmnpqrstuvwxyz23456789", *c)) alphabetSur = false;
    VERIFIE(alphabetSur, "mot de passe du point d'accès : 10 caractères, sans i, l, o, 0 ni 1");
    VERIFIE(strcmp(mdp, autre) != 0, "deux tirages donnent deux mots de passe différents");
    VERIFIE(!Stockage::motDePasseApARenouveler(mdp), "un mot de passe tiré est gardé");
    char court[6];
    Stockage::genererMotDePasseAp(court, sizeof court, alea);
    VERIFIE(strlen(court) == 5, "tampon trop petit : tronqué, toujours terminé");
    VERIFIE(Stockage::motDePasseApARenouveler(""), "absent : à tirer");
    VERIFIE(Stockage::motDePasseApARenouveler("court"), "trop court (moins de 8) : à tirer");
    VERIFIE(Stockage::motDePasseApARenouveler(nullptr), "pointeur nul : à tirer");
    VERIFIE(Stockage::motDePasseApARenouveler("terrarium1234"), "l'ancien mot de passe commun est remplacé");
    VERIFIE(!Stockage::motDePasseApARenouveler("choisi-par-moi"), "un mot de passe choisi est respecté");
  }

  VERIFIE(strcmp(nomEtapeMaj(MAJ_VALIDEE), "validee") == 0 &&
              strcmp(nomEtapeMaj(MAJ_RETOUR_ARRIERE), "retour arriere") == 0 &&
              strcmp(nomEtapeMaj(MAJ_ECHEC), "echec") == 0 &&
              strcmp(nomEtapeMaj(MAJ_EN_VALIDATION), "en validation") == 0 &&
              strcmp(nomEtapeMaj(42), "aucune") == 0,
          "noms des étapes de mise à jour");

  printf("\n=== %s : %d/%d ===\n", g_echecs ? "ECHEC" : "MIGRATION OK", g_total - g_echecs, g_total);
  return g_echecs ? 1 : 0;
}
