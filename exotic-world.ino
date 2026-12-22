/* =============================================================================
   THERMOSTAT DE TERRARIUM — ESP32 — v3
   2 zones · 2 tapis · un seul tapis alimenté à la fois
   =============================================================================

   ORGANISATION DU PROJET
     Ce croquis assemble les modules rangés dans src/, le seul sous-dossier
     qu'Arduino compile avec lui ; partitions.csv reste ici, à côté, avec
     build_opt.h (options de compilation : une image plus légère de 107 Ko).
     controle.h/.cpp   cœur de régulation, sans aucune dépendance Arduino
     regulation.h/.cpp modèle de la plaque, son apprentissage et la commande — idem
     anneau.h/.cpp     index du journal circulaire d'historique — idem, testable sur PC
     format.h/.cpp     échappement JSON et horaires, partagés — idem
     stockage.h/.cpp   NVS (réglages, défauts) + LittleFS (historique, journal)
     sondes.h/.cpp     bus 1-Wire, liaison sonde <-> zone
     reseau.h/.cpp     WiFi/AP, web authentifié, OTA, MQTT, alertes, métriques
     affichage.h/.cpp  écran OLED
     console.h/.cpp    commandes série
     courant.h/.cpp    mesure de courant INA219 (facultative, voir config.h)
     qr.h/.cpp         encodeur QR de l'écran d'appairage — sans Arduino, testable sur PC
     page_web.h        interface web embarquée (page_web_gz.h : la même, compressée)
     sim/              bancs d'essai qui tournent sur PC (make test)
     outils/           socle simulé, tests de protocole, d'application et d'interface

   MATÉRIEL
     ESP32 DevKitC · 2x DS18B20 sur GPIO4 · 2x tapis 12V 20W · 2x IRLZ44N
     OLED SSD1306 (GPIO21/22) · 4,7 kΩ pull-up 1-Wire · 2x 10 kΩ pull-down
     grille · 2x 100 Ω en série sur les grilles · 2x bilame KSD9700 70 °C NC
     en série avec chaque tapis · LM2596 réglé à 5 V (12 V -> VIN de la carte)
     alimentation 12 V 3 A pour l'ensemble

   BIBLIOTHÈQUES À INSTALLER
     OneWire · DallasTemperature · Adafruit GFX · Adafruit SSD1306 · PubSubClient
     ArduinoJson (v7, utilisee par le canal de commande MQTT)

   PREMIER DÉMARRAGE
     1) Téléverser. Aucun réseau n'est configuré : l'ESP32 ouvre un point d'accès
        « terrarium-config-XXXXXX », mot de passe affiché sur l'écran (propre
        à ce socle, aussi donné par `etat`). S'y connecter et
        ouvrir http://192.168.4.1 pour saisir le WiFi, ou passer par la console
        série : `wifi <ssid> <mot de passe>` puis `redemarrer`.
     2) Protéger l'accès : `motdepasse web <mdp>` et `motdepasse ota <mdp>`.
     3) `scan` puis `lier <index> <zone>` pour figer quelle sonde régule quoi.
        (Fait automatiquement au premier démarrage si le compte tombe juste.)
     4) Régler les consignes depuis l'interface web ou la console.
     5) Rien à faire pour la régulation : à la première chauffe, le socle
        apprend sa plaque tout seul (quelques impulsions, ~5 min) et le garde.
        `apprendre <zone>` la fait réapprendre (nouveau substrat, autre tapis).

   RAPPEL QUI NE RELÈVE PAS DU CODE
     La sonde va au point chaud, sous le substrat, contre le tapis — jamais dans
     l'air. Vérifier au thermomètre IR avant d'installer un animal.
   ============================================================================= */

// build_opt.h, à côté de ce croquis, coupe les exceptions C++ (que ce firmware
// n'utilise pas) dans tout ce qui se compile avec lui : 96 Ko de moins. Le cœur
// ESP32 le lit de lui-même, sous l'IDE comme avec arduino-cli — à condition
// qu'il soit là. Sans lui, l'image grossirait sans rien dire jusqu'à ne plus
// passer en OTA : autant s'arrêter ici (décision 0014).
#ifdef __cpp_exceptions
#error "build_opt.h n'a pas ete lu : il doit etre dans le dossier du croquis, a cote de exotic-world.ino"
#endif

#include "src/config.h"
#include "src/stockage.h"
#include "src/sondes.h"
#include "src/reseau.h"
#include "src/affichage.h"
#include "src/console.h"
#include "src/courant.h"
#include "src/essai.h"
#include "src/facade.h"
#include "src/taches.h"
#include "src/traces.h"

#include <time.h>
#include <sys/time.h>
#include <stdarg.h>
#include <esp_sntp.h>
#include <esp_ota_ops.h>
#include <esp_timer.h>
#if __has_include(<esp_core_dump.h>)
#include <esp_core_dump.h>
#define AVEC_COREDUMP 1
#endif

Controleur ctrl;
bool otaEnCours = false;

// Prototypes déclarés à la main : l'IDE Arduino en génère automatiquement pour
// tout ce qu'il trouve dans un .ino, ce qui entre en conflit avec des fonctions
// `static` ou placées dans un espace de noms anonyme.
void appliquerSorties(uint8_t masque);
void resynchroniserSorties();
const char *raisonRedemarrage();
void surSynchroNtp(struct timeval *tv);
void restaurerHeure();
void traiterNotifications();
void enregistrerHistorique();
void journaliserEtat();
void tourRegulation(uint32_t maintenant);

uint8_t g_masqueAlimente = 0;  // état réel des broches de puissance
StatsZone g_stats[NB_ZONES];
uint32_t g_secondesBase[NB_ZONES] = { 0, 0 };
bool g_heureFiable = false;  // une heure est disponible
bool g_heureApprox = false;  // ...mais restaurée depuis la flash, pas resynchronisée
uint8_t g_defautsPersistes[NB_ZONES] = { DEF_AUCUN, DEF_AUCUN };
float g_biaisPersistes[NB_ZONES] = { 0.0f, 0.0f };

uint32_t tMesure = 0, tLog = 0, tHist = 0, tEpoch = 0, tAffichage = 0, tBiais = 0, tResync = 0;
bool conversionDemandee = false;
bool g_otaEnAttente = false;  // image neuve, pas encore confirmée auprès du chargeur
char g_plantage[160] = "";    // résumé du dernier coredump, lu au démarrage

// Mouchard : en mémoire RTC, il survit à un watchdog, à une panique ou à un
// redémarrage demandé (pas à une coupure). Au démarrage, on garde une copie de
// ce qu'il disait avant de le remettre à zéro : c'est ce que faisait le socle.
RTC_NOINIT_ATTR Traces::Mouchard g_mouchard;
Traces::Mouchard g_mouchardAvant;
bool g_mouchardAvantValide = false;

void mouchard(uint8_t etape) { Traces::entrer(g_mouchard, etape); }

bool corpsAvantRedemarrage(char *out, size_t taille) {
  if (!g_mouchardAvantValide || !redemarrageAnormal() || !out || !taille) return false;
  const int n = snprintf(
      out, taille,
      "\"avantRedemarrage\":{\"etape\":\"%s\",\"code\":\"%s\",\"marche\":%lu,\"t\":%lu,\"tasMin\":%lu}",
      Traces::nomEtape(g_mouchardAvant.etape), Traces::codeEtape(g_mouchardAvant.etape),
      (unsigned long)g_mouchardAvant.marcheS, (unsigned long)g_mouchardAvant.epoch,
      (unsigned long)(g_mouchardAvant.tasMin == 0xFFFFFFFFUL ? 0 : g_mouchardAvant.tasMin));
  return n > 0 && (size_t)n < taille;
}

// Part de chauffe d'une minute sur 4 bits : 0 veut dire « inconnue » (points
// écrits avant la 3.6.0, dont l'octet était toujours nul).
uint8_t chauffeCodee(uint8_t partPct) { return (uint8_t)(1 + (partPct > 100 ? 100 : partPct) * 14 / 100); }
int16_t chauffeDecodee(uint8_t code) { return code ? (int16_t)(((code & 0x0F) - 1) * 100 / 14) : -1; }

// ---------------------------------------------------------------------------
// Retour arrière automatique après une mise à jour : le cœur ESP32 valide par
// défaut l'image dès le premier démarrage. reseau.cpp lui dit de ne pas le
// faire (verifyRollbackLater), et c'est la boucle ci-dessous qui valide, une
// fois l'appareil resté vivant OTA_VALIDATION_MS. Une image qui démarre puis
// plante n'est donc jamais confirmée : au redémarrage suivant, le chargeur
// relance la version précédente, qui fonctionnait.
bool otaEnAttenteValidation() { return g_otaEnAttente; }

void verifierImageEnAttente() {
  const esp_partition_t *courante = esp_ota_get_running_partition();
  esp_ota_img_states_t etat;
  g_otaEnAttente = courante && esp_ota_get_state_partition(courante, &etat) == ESP_OK &&
                   etat == ESP_OTA_IMG_PENDING_VERIFY;
  EtatMaj &m = Stockage::etatMaj();
  if (g_otaEnAttente) {
    journal("Image fraichement installee : validation dans %u s si tout va bien",
            (unsigned)(OTA_VALIDATION_MS / 1000));
    // Qu'elle vienne d'un telechargement, du navigateur ou du cable, l'image
    // qui demarre est celle-ci : c'est elle qui est en validation.
    m.etape = MAJ_EN_VALIDATION;
    snprintf(m.version, sizeof m.version, "%s", FW_VERSION);
    snprintf(m.detail, sizeof m.detail, "demarree, validation dans %u s",
             (unsigned)(OTA_VALIDATION_MS / 1000));
    Stockage::sauverEtatMaj();
  } else if (m.etape == MAJ_EN_VALIDATION) {
    // On avait note une image en validation, et ce n'est pas elle qui tourne :
    // elle a plante avant d'etre confirmee, le chargeur a relance celle-ci —
    // sauf si le socle s'est arrete pendant le telechargement (coupure de
    // courant, chien de garde) : la nouvelle image n'a alors jamais demarre.
    if (strcmp(m.version, FW_VERSION) != 0 && strncmp(m.detail, "telechargement", 14) == 0) {
      m.etape = MAJ_ECHEC;
      snprintf(m.detail, sizeof m.detail, "telechargement interrompu par un redemarrage");
      journal("Mise a jour vers %s interrompue pendant le telechargement", m.version);
    } else if (strcmp(m.version, FW_VERSION) != 0) {
      m.etape = MAJ_RETOUR_ARRIERE;
      snprintf(m.detail, sizeof m.detail, "%s a plante avant validation, retour en " FW_VERSION, m.version);
      journal("RETOUR ARRIERE : %s", m.detail);
      // Une version qui plante ici ne sera plus installée automatiquement
      // (une installation à la main reste possible).
      if (MajAuto::versionValide(m.version)) {
        MajAuto::noterRetourArriere(Stockage::etatMajAuto(), m.version);
        Stockage::sauverEtatMajAuto();
      }
      Reseau::alerter(
          NOTIF_MAJ, NB_ZONES,
          String("Mise a jour annulee : ") + m.detail + " (elle ne sera plus installee automatiquement)");
    } else {
      m.etape = MAJ_VALIDEE;  // validee, mais la note n'avait pas ete ecrite
      snprintf(m.detail, sizeof m.detail, "validee");
    }
    Stockage::sauverEtatMaj();
  }
}

void validerImage() {
  if (!g_otaEnAttente) return;
  EtatMaj &m = Stockage::etatMaj();
  if (esp_ota_mark_app_valid_cancel_rollback() == ESP_OK) {
    journal("Mise a jour validee : retour arriere annule");
    m.etape = MAJ_VALIDEE;
    snprintf(m.version, sizeof m.version, "%s", FW_VERSION);
    snprintf(m.detail, sizeof m.detail, "validee le %s", horodatage().c_str());
    // Installée seule cette nuit : on le dit, une fois (F15).
    if (MajAuto::noterValidation(Stockage::etatMajAuto(), FW_VERSION))
      Reseau::alerter(NOTIF_MAJ, NB_ZONES,
                      "Mise a jour automatique vers " FW_VERSION " installee et validee.");
    Stockage::sauverEtatMajAuto();
  } else {
    journal("Validation de l'image refusee par le chargeur");
    m.etape = MAJ_ECHEC;
    snprintf(m.detail, sizeof m.detail, "validation refusee par le chargeur");
  }
  Stockage::sauverEtatMaj();
  g_otaEnAttente = false;
}

// Pendant qu'une image s'écrit (téléchargement, envoi par le navigateur,
// ArduinoOTA), la boucle principale ne tourne plus jusqu'au redémarrage. Le
// chauffage suit alors l'un de deux régimes :
//  - REGIME_FLUX, tant que les blocs arrivent : chacun fait un tour de
//    régulation (tourPendantMaj). Mesures, sécurités, tapis et courant suivent
//    comme d'habitude ; les terrariums restent chauffés le temps du
//    téléchargement, au lieu d'attendre une minute sans chauffage ;
//  - REGIME_COUPE, pendant les étapes qui bloquent sans rendre la main
//    (connexion au serveur, vérification de l'image entière, redémarrage) :
//    les sorties sont coupées ICI, tout de suite, et non au prochain tour de
//    boucle qui n'arriverait pas.
// À aucun instant un tapis n'est donc alimenté sans régulation derrière. Une
// mise à jour refusée ou interrompue repasse en REGIME_NORMAL et rend la main à
// la boucle, qui reprend où elle en était.
RegimeMaj g_regimeMaj = REGIME_NORMAL;
uint32_t g_toursMaj = 0;  // tours de régulation faits pendant le flux en cours

void regimeMaj(RegimeMaj r) {
  if (r == REGIME_FLUX && g_regimeMaj != REGIME_FLUX) g_toursMaj = 0;
  // Bilan lisible sur la console : c'est ce que vérifie test-materiel.js.
  if (r == REGIME_COUPE && g_regimeMaj == REGIME_FLUX)
    journal("Image recue : %lu tours de regulation pendant le flux, chauffage coupe pour la verification",
            (unsigned long)g_toursMaj);
  g_regimeMaj = r;
  otaEnCours = r != REGIME_NORMAL;
  // L'identification d'une sonde suspend aussi la chauffe : la reprise attend sa fin.
  ctrl.suspendre(r == REGIME_COUPE || Sondes::zoneEnIdentification() >= 0);
  if (r == REGIME_COUPE) appliquerSorties(0);
}

bool chauffageCoupePourMaj() { return g_regimeMaj == REGIME_COUPE; }

// Appelée à chaque bloc d'image reçu, accepté ou non : le serveur web lit tout
// le corps d'un envoi avant de rendre la main, même refusé dès l'en-tête.
void tourPendantMaj() {
  esp_task_wdt_reset();  // écrire un mégaoctet prend plusieurs secondes
  if (g_regimeMaj == REGIME_COUPE) return;
  tourRegulation(millis());
  if (g_regimeMaj == REGIME_FLUX) g_toursMaj++;
}

bool redemarrageAnormal() {
  switch (esp_reset_reason()) {
    case ESP_RST_PANIC:
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT:
    case ESP_RST_BROWNOUT: return true;
    default: return false;
  }
}

const char *resumePlantage() { return g_plantage; }

// Le coredump écrit en flash au moment d'une panique est résumé en une ligne
// (tâche, compteur de programme, cause, haut de la pile) : c'est ce qui part
// dans l'alerte et dans le rapport de diagnostic, sans avoir à brancher un
// câble. Le fichier complet reste téléchargeable sur /api/coredump.
void lirePlantage() {
#if AVEC_COREDUMP
  if (esp_core_dump_image_check() != ESP_OK) return;
  esp_core_dump_summary_t *r = (esp_core_dump_summary_t *)malloc(sizeof(esp_core_dump_summary_t));
  if (!r) return;
  if (esp_core_dump_get_summary(r) == ESP_OK) {
    int n = snprintf(g_plantage, sizeof g_plantage, "tache %.15s PC 0x%08x cause %u pile", r->exc_task,
                     (unsigned)r->exc_pc, (unsigned)r->ex_info.exc_cause);
    const uint32_t profondeur = r->exc_bt_info.depth < 6 ? r->exc_bt_info.depth : 6;
    for (uint32_t i = 0; i < profondeur && n > 0 && (size_t)n < sizeof g_plantage - 12; i++)
      n += snprintf(g_plantage + n, sizeof g_plantage - n, " 0x%08x", (unsigned)r->exc_bt_info.bt[i]);
  }
  free(r);
#endif
}

// ---------------------------------------------------------------------------
// UNIQUE fonction qui pilote les GPIO de puissance : elle éteint les sorties
// puis n'en rallume au plus qu'une. L'exclusion mutuelle est structurelle et ne
// dépend d'aucun enchaînement de conditions ailleurs.
//
// Les broches ne sont écrites que sur changement d'état. Réécrire à chaque tour
// de boucle faisait retomber la grille du tapis actif pendant deux à trois
// microsecondes des milliers de fois par seconde : avec 100 Ω et les ~3 nF du
// IRLZ44N, le transistor repassait brièvement en zone linéaire à chaque fois,
// ce qui l'échauffe pour rien et génère des parasites.
//
// Chaque impulsion a sa fin prévue (ctrl.finImpulsionMs) : une minuterie la
// coupe à l'heure même si la boucle est retenue (échange réseau, écriture en
// flash). Sans elle, une boucle retenue cinq secondes chaufferait cinq
// secondes de trop : de quoi faire dépasser une plaque légère.
static esp_timer_handle_t g_minuterie[NB_TAPIS] = {};
static uint32_t g_finArmee[NB_TAPIS] = {};
static volatile uint8_t g_coupesParMinuterie = 0;

static void couperParMinuterie(void *arg) {
  const uint8_t i = (uint8_t)(uintptr_t)arg;
  digitalWrite(PIN_TAPIS[i], LOW);  // une écriture de registre : sûre depuis la tâche des minuteries
  __atomic_fetch_or(&g_coupesParMinuterie, (uint8_t)(1u << i), __ATOMIC_RELEASE);
}

static void creerMinuteries() {
  for (uint8_t i = 0; i < NB_TAPIS; i++) {
    esp_timer_create_args_t a = {};
    a.callback = couperParMinuterie;
    a.arg = (void *)(uintptr_t)i;
    a.dispatch_method = ESP_TIMER_TASK;
    a.name = "fin_impulsion";
    if (esp_timer_create(&a, &g_minuterie[i]) != ESP_OK) g_minuterie[i] = nullptr;
  }
}

// Arme (ou réarme) la minuterie des tapis allumés sur la fin prévue de leur
// impulsion, avec 3 ms de marge : d'ordinaire, c'est la boucle qui coupe.
static void armerMinuteries(uint8_t masque) {
  for (uint8_t i = 0; i < NB_TAPIS; i++) {
    const uint32_t fin = (masque & (1u << i)) ? ctrl.finImpulsionMs(i) : 0;
    if (fin == g_finArmee[i] || !g_minuterie[i]) continue;
    esp_timer_stop(g_minuterie[i]);  // sans effet si elle ne tournait pas
    g_finArmee[i] = fin;
    if (fin == 0) continue;
    const int32_t reste = (int32_t)(fin - millis());
    esp_timer_start_once(g_minuterie[i], (uint64_t)(reste > 0 ? reste : 0) * 1000ULL + 3000ULL);
  }
}

void appliquerSorties(uint8_t masque) {
  if (g_regimeMaj == REGIME_COUPE) masque = 0;
  for (uint8_t i = 0; i < NB_TAPIS; i++)  // ceinture et bretelles
    if (ctrl.zone[ZONE_DE_TAPIS[i]].defaut != DEF_AUCUN) masque &= (uint8_t) ~(1u << i);

  // Tapis coupés par leur minuterie depuis le dernier tour : ils sont éteints.
  const uint8_t coupes = __atomic_exchange_n(&g_coupesParMinuterie, (uint8_t)0, __ATOMIC_ACQ_REL);
  g_masqueAlimente &= (uint8_t)~coupes;
  for (uint8_t i = 0; i < NB_TAPIS; i++)
    if (coupes & (1u << i)) g_finArmee[i] = 0;

  if (masque != g_masqueAlimente) {
    // Toujours couper avant d'allumer : à aucun instant on ne dépasse le nombre
    // de tapis que l'alimentation peut tenir.
    for (uint8_t i = 0; i < NB_TAPIS; i++)
      if ((g_masqueAlimente & (1u << i)) && !(masque & (1u << i))) digitalWrite(PIN_TAPIS[i], LOW);
    for (uint8_t i = 0; i < NB_TAPIS; i++)
      if (!(g_masqueAlimente & (1u << i)) && (masque & (1u << i))) digitalWrite(PIN_TAPIS[i], HIGH);
    g_masqueAlimente = masque;
  }
  armerMinuteries(masque);
}

// Réaffirme périodiquement l'état attendu des broches de puissance. N'écrire que sur
// changement laisse la sortie à la merci d'un registre GPIO altéré par un
// parasite ; réécrire une valeur déjà présente ne provoque aucune coupure, donc
// cette vérification ne coûte rien et restaure la garantie perdue.
void resynchroniserSorties() {
  for (uint8_t i = 0; i < NB_TAPIS; i++)
    digitalWrite(PIN_TAPIS[i], (g_masqueAlimente & (1u << i)) ? HIGH : LOW);
}

const char *raisonRedemarrage() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "mise sous tension";
    case ESP_RST_SW: return "redemarrage logiciel";
    case ESP_RST_PANIC: return "PANIQUE logicielle";
    case ESP_RST_INT_WDT: return "WATCHDOG d'interruption";
    case ESP_RST_TASK_WDT: return "WATCHDOG de tache";
    case ESP_RST_WDT: return "WATCHDOG";
    case ESP_RST_BROWNOUT: return "CHUTE D'ALIMENTATION";
    case ESP_RST_DEEPSLEEP: return "sortie de veille";
    case ESP_RST_EXT: return "reset externe";
    default: return "cause inconnue";
  }
}

void surSynchroNtp(struct timeval *tv) {
  (void)tv;
  g_heureFiable = true;
  g_heureApprox = false;
  journal("Heure synchronisee par NTP : %s", horodatage().c_str());
  Taches::heureSynchronisee();  // la boucle en déduira la durée d'une coupure
}

void restaurerHeure() {
  const uint32_t e = Stockage::lireEpoch();
  if (e < 1700000000UL) return;  // rien de crédible en mémoire
  struct timeval tv = { (time_t)e, 0 };
  settimeofday(&tv, nullptr);
  g_heureFiable = true;
  g_heureApprox = true;
  // Volontairement signalé comme approximatif : cette heure est celle de la
  // dernière sauvegarde, donc en retard de toute la durée de la coupure.
  journal("Heure restauree depuis la flash (approximative) : %s", horodatage().c_str());
}

// Passage en jour ou en nuit, noté au journal (une ligne par zone et par
// basculement, jamais au démarrage) : des repères dans le journal de
// l'application. Rien sans heure fiable.
// Avec des plages (F5), le passage d'une plage à l'autre aussi.
void suivrePeriodes() {
  static int8_t vu[NB_ZONES];
  static float consigneVue[NB_ZONES];
  static bool pret = false;
  if (!pret) {
    for (uint8_t z = 0; z < NB_ZONES; z++) vu[z] = -1;
    pret = true;
  }
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    Controleur::Moment mo;
    if (!ctrl.moment(z, mo)) continue;
    const int8_t p = mo.nuit ? 0 : 1;
    if (vu[z] >= 0 && p != vu[z])
      journal("[PERIODE z%u] Passage en %s, consigne %.1f C", (unsigned)z + 1, p ? "jour" : "nuit",
              (double)mo.actuelle);
    else if (vu[z] >= 0 && mo.nom && mo.actuelle != consigneVue[z])
      journal("[PERIODE z%u] Plage %s, consigne %.1f C", (unsigned)z + 1, mo.nom, (double)mo.actuelle);
    vu[z] = p;
    consigneVue[z] = mo.actuelle;
  }
}

void traiterNotifications() {
  Notification n;
  while (ctrl.prendreNotification(n)) {
    // Nature et zone en tête de ligne, entre crochets : l'application range
    // le journal par catégorie sans deviner d'après la phrase.
    if (n.zone < NB_ZONES)
      journal("[%s z%u] %s", nomNotification(n.type), (unsigned)n.zone + 1, n.texte);
    else
      journal("[%s] %s", nomNotification(n.type), n.texte);
    Reseau::alerter(n.type, n.zone, String(n.texte));
  }

  // Un modèle de plaque fraîchement appris est gardé en mémoire : sans cela,
  // chaque redémarrage referait les impulsions de l'apprentissage.
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    if (!ctrl.zone[z].modeleModifie) continue;
    ctrl.zone[z].modeleModifie = false;
    const ModelePlaque &m = ctrl.zone[z].regul.modele();
    Stockage::sauverModele(z, m);
    journal("Plaque de %s enregistree : %.1f C/min a pleine puissance, sonde en retard de %.0f s",
            ctrl.cfg[z].nom, (double)(m.gain * 60.0f), (double)m.retard);
  }

  // Les défauts doivent survivre à un redémarrage : sans cela, un reset
  // watchdog relancerait le chauffage d'une zone dont la cause de coupure est
  // toujours présente.
  bool change = false;
  uint8_t actuels[NB_ZONES];
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    actuels[z] = (uint8_t)ctrl.zone[z].defaut;
    if (actuels[z] != g_defautsPersistes[z]) change = true;
  }
  if (change) {
    memcpy(g_defautsPersistes, actuels, NB_ZONES);
    Stockage::sauverDefauts(g_defautsPersistes);
  }
}

void enregistrerHistorique() {
  // 4 bits de defaut par zone : sur 2 bits, DEF_INEFFICACE (valeur 4) etait
  // enregistre comme « aucun defaut ». La verification casse la compilation si
  // le nombre de zones augmente sans que ce champ soit elargi.
  static_assert(NB_ZONES * 4 <= 8, "Echantillon::defauts trop etroit");
  // Part de la minute où chaque tapis était alimenté (firmware 3.6) : le cumul
  // des secondes de chauffe depuis le point précédent, sur 4 bits par zone.
  static_assert(NB_ZONES * 4 <= 8, "Echantillon::chauffe trop etroit");
  static uint32_t chauffeAvant[NB_ZONES] = { 0, 0 };
  static uint32_t marcheAvant = 0;
  const uint32_t marche = marcheS();
  Echantillon e;
  memset(&e, 0, sizeof e);
  e.epoch = g_heureFiable ? (uint32_t)time(nullptr) : 0;
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    const ZoneEtat &s = ctrl.zone[z];
    e.t[z] = isnan(s.temperature) ? -32768 : (int16_t)lroundf(s.temperature * 100);
    e.c[z] = isnan(s.consigneEff) ? -32768 : (int16_t)lroundf(s.consigneEff * 100);
    e.d[z] = (uint8_t)lroundf(s.demande * 100);
    e.defauts |= (uint8_t)((s.defaut & 0x0F) << (z * 4));
    const uint32_t chauffe = secondesChauffeTotales(z);
    if (marcheAvant && marche > marcheAvant && chauffe >= chauffeAvant[z]) {
      const uint32_t part = (chauffe - chauffeAvant[z]) * 100UL / (marche - marcheAvant);
      e.chauffe |= (uint8_t)(chauffeCodee((uint8_t)(part > 100 ? 100 : part)) << (z * 4));
    }
    chauffeAvant[z] = chauffe;
  }
  marcheAvant = marche;
  Stockage::histAjouter(e);
}

void journaliserEtat() {
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    const ZoneEtat &s = ctrl.zone[z];
    Serial.printf("  %-12s %6.2f C -> %5.2f C  demande %3d%%  charge %3.0f%%  %s\n", ctrl.cfg[z].nom,
                  s.temperature, s.consigneEff, (int)lroundf(s.demande * 100), ctrl.duty(z),
                  nomDefaut(s.defaut));
  }
}

uint32_t secondesChauffeTotales(uint8_t z) { return g_secondesBase[z] + ctrl.zone[z].secondesChauffe; }

// Reporte les réglages globaux sur le contrôleur : puissance disponible,
// zone prioritaire, soleil, et tout ce qui dépend de la date.
void appliquerReglagesGlobaux() {
  const ReglagesGlobaux &g = Stockage::globaux();
  ctrl.limiterZones(Stockage::zonesSimultanees(g));
  ctrl.zonePrioritaire((int8_t)g.zonePrioritaire - 1);
  appliquerCalendrier();
  Taches::appliquerSoleil();
}

// Ce qui dépend de la date : cyclage saisonnier, hiver du calendrier (F9 :
// consignes abaissées, journée raccourcie), vacances (F6), préchauffage (F7).
// Recalculé chaque minute : des vacances commencent et finissent à l'heure dite.
void appliquerCalendrier() {
  const ReglagesGlobaux &g = Stockage::globaux();
  const uint32_t e = g_heureFiable ? (uint32_t)time(nullptr) : 0;
  float hiver = 0.0f;
  if (g_heureFiable) {
    const time_t t = (time_t)e;
    struct tm tm;
    localtime_r(&t, &tm);
    hiver = Stockage::facteurHiver(g, (uint8_t)(tm.tm_mon + 1), (uint8_t)tm.tm_mday);
  }
  ctrl.decalageSaison(g_heureFiable ? Stockage::decalageSaisonnier(g, e) - g.hiverDecalage * hiver : 0.0f);
  ctrl.raccourcirJour((uint16_t)lroundf((float)g.hiverRaccourciMin * hiver));
  const bool vacances = Stockage::vacancesEnCours(g, e);
  if (vacances != ctrl.enVacances()) {
    if (vacances)
      journal("Vacances : consignes %+.1f C%s", (double)g.vacancesDecalage,
              g.vacancesAlertes ? ", alertes des 2 C d'ecart" : "");
    else
      journal("Vacances terminees : consignes et alertes habituelles");
  }
  ctrl.vacances(vacances, g.vacancesDecalage, g.vacancesAlertes);
  ctrl.prechauffage(g.prechauffage);
}

// ============================ SERVICES PARTAGÉS ==============================

String horodatage() {
  if (!g_heureFiable) return String("--------- --:--:--");
  time_t t = time(nullptr);
  struct tm tm;
  localtime_r(&t, &tm);
  char b[24];
  strftime(b, sizeof b, "%Y-%m-%d %H:%M:%S", &tm);
  return String(b);
}

bool heureFiable() { return g_heureFiable; }
bool heureApproximative() { return g_heureApprox; }
uint32_t marcheS() { return (uint32_t)(esp_timer_get_time() / 1000000LL); }

uint16_t minutesDuJour() {
  if (!g_heureFiable) return 0;
  time_t t = time(nullptr);
  struct tm tm;
  localtime_r(&t, &tm);
  return (uint16_t)(tm.tm_hour * 60 + tm.tm_min);
}

uint8_t jourDeSemaine() {
  if (!g_heureFiable) return 1;
  time_t t = time(nullptr);
  struct tm tm;
  localtime_r(&t, &tm);
  return (uint8_t)tm.tm_wday;  // 0 = dimanche
}

void journal(const char *fmt, ...) {
  char texte[220];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(texte, sizeof texte, fmt, ap);
  va_end(ap);
  const String ligne = horodatage() + " | " + texte;
  Serial.println(ligne);
  Stockage::journalAjouter(ligne);
  Reseau::journalAPublier(ligne.c_str());  // suivi rapproché : la ligne part aussi sur <base>/journal
}

// ============================ SETUP ==========================================

void setup() {
  // Couper toutes les sorties avant absolument tout le reste.
  for (uint8_t i = 0; i < NB_TAPIS; i++) {
    pinMode(PIN_TAPIS[i], OUTPUT);
    digitalWrite(PIN_TAPIS[i], LOW);
  }
  for (const uint8_t broche : PIN_TAPIS_RESERVE) {
    pinMode(broche, OUTPUT);
    digitalWrite(broche, LOW);
  }

  // Ce que disait le mouchard avant ce démarrage (illisible après une coupure).
  {
    const esp_reset_reason_t r = esp_reset_reason();
    g_mouchardAvantValide = r != ESP_RST_POWERON && Traces::valide(g_mouchard);
    if (g_mouchardAvantValide) g_mouchardAvant = g_mouchard;
    Traces::initialiser(g_mouchard);
  }

  Serial.begin(115200);
  delay(300);
  Serial.println(F("\n=== Thermostat terrarium v3 — un seul tapis alimente a la fois ==="));

  Stockage::demarrer();
  // Dernière heure mise en flash avant l'arrêt : sert à mesurer une coupure.
  const uint32_t epochSauvegarde = Stockage::lireEpoch();
  if (!Stockage::systemeFichiersPret())
    Serial.println(F("LittleFS indisponible : ni historique, ni journal, ni file d'alertes."));

  sntp_set_time_sync_notification_cb(surSynchroNtp);
  restaurerHeure();
  journal("Demarrage — %s", raisonRedemarrage());

  String rapport;
  Stockage::chargerZones(ctrl.cfg, rapport);
  if (rapport.length()) journal("Reglages assainis au chargement : %s", rapport.c_str());
  Stockage::chargerProgramme(ctrl.prog, ctrl.cfg);
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    g_biaisPersistes[z] = Stockage::lireBiais(z);
    ctrl.zone[z].biais = g_biaisPersistes[z];
    // Plaque déjà apprise : pas de nouvel apprentissage au démarrage.
    ModelePlaque m;
    if (Stockage::lireModele(z, m)) {
      ctrl.zone[z].regul.modele(m);
      journal("Plaque de %s : %.1f C/min a pleine puissance, sonde en retard de %.0f s", ctrl.cfg[z].nom,
              (double)(m.gain * 60.0f), (double)m.retard);
    }
  }

  creerMinuteries();
  ctrl.demarrer(millis());
  ctrl.horloge(g_heureFiable, minutesDuJour(), jourDeSemaine());

  Stockage::chargerStats(g_stats);
  for (uint8_t z = 0; z < NB_ZONES; z++) g_secondesBase[z] = g_stats[z].secondesChauffe;
  appliquerReglagesGlobaux();
  journal("Firmware %s (%s) — %u zone(s) simultanee(s) pour %.1f A declares", FW_VERSION, FW_BUILD,
          ctrl.limiteZones(), Stockage::globaux().courantAlimA);

  Stockage::chargerDefauts(g_defautsPersistes);
  ctrl.appliquerDefautsRestaures(g_defautsPersistes);

  Sondes::demarrer();
  Affichage::demarrer();
  Courant::demarrer();
  Facade::demarrer();

  // Premier démarrage de cet appareil : on tire son secret et on l'affiche, car
  // c'est la seule preuve de propriété permettant de le rattacher à un compte.
  const bool premierDemarrage = Stockage::assurerJeton();

  Reseau::demarrer();
  Taches::demarrer(epochSauvegarde);

  if (premierDemarrage) {
    journal("Premier demarrage : code d'appairage genere");
    Serial.printf(
        "\n=== CODE D'APPAIRAGE : %s ===\n"
        "A noter maintenant. Retrouvable ensuite par la commande `jeton`.\n\n",
        Stockage::reseau().jeton);
    Affichage::appairage(Reseau::identifiant().c_str(), Stockage::reseau().jeton, 30);
  }

  // Un redémarrage qui n'est ni une mise sous tension ni une demande explicite
  // est une alerte à part entière : le chauffage a été coupé sans qu'on le
  // sache, et la cause mérite d'être lue avant qu'elle ne se reproduise.
  verifierImageEnAttente();
  lirePlantage();
  if (redemarrageAnormal()) {
    // Les cinq derniers plantages restent en flash : heure, durée de marche,
    // étape en cours, cause, coredump (action « plantages », page locale).
    Traces::Plantage p;
    Traces::depuisMouchard(p, g_mouchardAvantValide ? &g_mouchardAvant : nullptr, raisonRedemarrage(),
                           g_plantage, FW_VERSION);
    char ligne[400];
    if (Traces::ligneJson(p, ligne, sizeof ligne)) Stockage::plantageAjouter(ligne);
    String texte = String("Redemarrage anormal : ") + raisonRedemarrage();
    if (g_mouchardAvantValide) {
      char etape[96];
      snprintf(etape, sizeof etape, " pendant : %s, en marche depuis %lu s",
               Traces::nomEtape(g_mouchardAvant.etape), (unsigned long)g_mouchardAvant.marcheS);
      texte += etape;
    }
    if (g_plantage[0]) texte += String(" (") + g_plantage + ")";
    if (g_otaEnAttente) texte += " — image fraichement installee, retour arriere possible";
    journal("%s", texte.c_str());
    Reseau::alerter(NOTIF_INFO, NB_ZONES, texte);
  }

  // Watchdog : si loop() se fige, l'ESP32 redemarre, les GPIO repassent en
  // haute impedance et les pull-down de grille coupent les tapis.
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  esp_task_wdt_config_t wdt = { .timeout_ms = (uint32_t)WDT_SECONDES * 1000,
                                .idle_core_mask = 0,
                                .trigger_panic = true };
  esp_task_wdt_reconfigure(&wdt);
#else
  esp_task_wdt_init(WDT_SECONDES, true);
#endif
  esp_task_wdt_add(NULL);

  const uint32_t now = millis();
  tMesure = tLog = tHist = tEpoch = tAffichage = tBiais = tResync = now;
  traiterNotifications();
  Console::aide();
}

// ============================ LOOP ===========================================

// Un tour de régulation : mesures, consignes de l'heure, sécurités, tapis,
// courant. Rien qui passe par le réseau : loop() l'appelle à chaque tour, et
// une mise à jour en cours à chaque bloc reçu (tourPendantMaj), depuis le fond
// de Reseau::boucle() ou de la console. `maintenant` est toujours lu juste
// avant l'appel : une mise à jour refusée rend la main à une boucle dont
// l'heure de début date de plusieurs secondes, et les intervalles ci-dessous
// ne doivent jamais remonter le temps.
void tourRegulation(uint32_t maintenant) {
  // --- mesures, en deux temps pour ne pas bloquer sur la conversion ---
  if (!conversionDemandee && maintenant - tMesure >= PERIODE_MESURE_MS) {
    Sondes::demanderConversion();
    conversionDemandee = true;
  }
  if (conversionDemandee && Sondes::conversionPrete(maintenant)) {
    conversionDemandee = false;
    const float dt = (maintenant - tMesure) / 1000.0f;
    tMesure = maintenant;
    ctrl.horloge(g_heureFiable, minutesDuJour(), jourDeSemaine());
    static uint16_t minuteVue = 0xFFFF;
    if (minutesDuJour() != minuteVue) {  // vacances et hiver : à la minute près
      minuteVue = minutesDuJour();
      appliquerCalendrier();
    }
    suivrePeriodes();
    for (uint8_t z = 0; z < NB_ZONES; z++) {
      const float lue = Sondes::lire(z);
      if (isnan(lue)) Reseau::noterLectureInvalide(z);
      ctrl.mesure(z, lue, maintenant, dt);
    }
    Sondes::suivre(maintenant);  // identification en cours, sonde rebranchée
    Essai::suivre(maintenant);   // essai de chauffe en cours
  }

  // --- puissance ---
  ctrl.avancer(maintenant);
  appliquerSorties(ctrl.masqueTapis());
  Courant::boucle(maintenant, g_masqueAlimente);

  if (maintenant - tResync >= 5000) {
    tResync = maintenant;
    resynchroniserSorties();
  }
}

void loop() {
  esp_task_wdt_reset();
  mouchard(Traces::BOUCLE);
  const uint32_t maintenant = millis();
  // Le mouchard, chaque seconde : durée de marche, heure, mémoire la plus basse.
  static uint32_t tMouchard = 0;
  if (maintenant - tMouchard >= 1000) {
    tMouchard = maintenant;
    Traces::noterSeconde(g_mouchard, marcheS(), g_heureFiable ? (uint32_t)time(nullptr) : 0,
                         ESP.getFreeHeap());
  }
  // Durée du tour précédent : un tour long (réseau lent, flash) retarde la
  // régulation, et la santé en garde le maximum.
  static uint32_t tTour = 0;
  if (tTour) Reseau::noterTour(maintenant - tTour);
  tTour = maintenant ? maintenant : 1;

  mouchard(Traces::CONSOLE);
  Console::boucle();
  Facade::boucle(maintenant);  // bouton BOOT et LED d'état
  Reseau::boucle(maintenant);  // jamais bloquant : la régulation tient sans réseau
  mouchard(Traces::TACHES);
  Taches::boucle(maintenant);  // rapport, résumés du jour, soleil, mémoire

  // Une mise à jour se joue tout entière dans l'un des appels ci-dessus : elle
  // redémarre l'appareil, ou rend la main en REGIME_NORMAL. Un régime resté en
  // place ici serait un oubli, dont le chauffage ne doit pas dépendre.
  if (g_regimeMaj != REGIME_NORMAL) {
    journal("Mise a jour : regime %u laisse en place, regulation retablie", (unsigned)g_regimeMaj);
    regimeMaj(REGIME_NORMAL);
  }
  mouchard(Traces::REGULATION);
  tourRegulation(millis());

  traiterNotifications();
  mouchard(Traces::FLASH);

  // --- validation d'une mise à jour fraîche : vivant depuis assez longtemps ---
  if (g_otaEnAttente && maintenant >= OTA_VALIDATION_MS) validerImage();

  // --- persistances périodiques ---
  if (maintenant - tHist >= PERIODE_HIST_MS) {
    tHist = maintenant;
    enregistrerHistorique();
  }
  if (maintenant - tEpoch >= PERIODE_EPOCH_MS) {
    tEpoch = maintenant;
    if (g_heureFiable) Stockage::sauverEpoch((uint32_t)time(nullptr));
  }
  if (maintenant - tBiais >= 1800000UL) {  // point de fonctionnement appris
    tBiais = maintenant;
    appliquerReglagesGlobaux();  // le décalage saisonnier évolue chaque jour
    for (uint8_t z = 0; z < NB_ZONES; z++) {
      g_stats[z].secondesChauffe = secondesChauffeTotales(z);
      for (uint8_t d = 0; d < 5; d++) g_stats[z].nbDefauts[d] = ctrl.zone[z].nbDefauts[d];
    }
    Stockage::sauverStats(g_stats);
    for (uint8_t z = 0; z < NB_ZONES; z++)
      if (fabsf(ctrl.zone[z].biais - g_biaisPersistes[z]) > 0.02f) {
        g_biaisPersistes[z] = ctrl.zone[z].biais;
        Stockage::sauverBiais(z, g_biaisPersistes[z]);
      }
  }

  if (maintenant - tAffichage >= 1000) {
    tAffichage = maintenant;
    mouchard(Traces::AFFICHAGE);
    Affichage::rafraichir();
  }
  mouchard(Traces::BOUCLE);
  if (maintenant - tLog >= PERIODE_LOG_MS) {
    tLog = maintenant;
    journaliserEtat();
  }
}
