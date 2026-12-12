#include "reseau.h"
#include "stockage.h"
#include "page_web_gz.h"   // page embarquée, compressée par outils/compresser-page.js
#include "page_wifi_gz.h"  // portail captif : choix du Wi-Fi (idem)
#include "sondes.h"
#include "format.h"
#include "courant.h"
#include "protocole.h"
#include "taches.h"
#include "essai.h"
#include "liaisons.h"
#include "sauvegarde.h"
#include "affichage.h"
#include "majauto.h"
#include "suivi.h"
#include "traces.h"

#include <WiFi.h>
#include <esp_mac.h>
#include <WiFiClientSecure.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include <ArduinoOTA.h>
#include <Update.h>
#include <ESPmDNS.h>
#include <DNSServer.h>
#include <PubSubClient.h>
#include <time.h>
#include <mbedtls/sha256.h>
#include <mbedtls/base64.h>
#include <mbedtls/pk.h>
#include <ArduinoJson.h>
#include <esp_partition.h>
#include <esp_task_wdt.h>
#if __has_include(<esp_core_dump.h>)
#include <esp_core_dump.h>
#define AVEC_COREDUMP 1
#endif

// Le cœur ESP32 valide une image fraîchement installée dès son premier
// démarrage. En lui disant ici qu'on s'en charge, c'est le sketch qui valide
// après OTA_VALIDATION_MS de fonctionnement : une mise à jour qui plante n'est
// jamais confirmée, et le chargeur revient de lui-même à la précédente.
// (Fonction C du cœur : liaison C obligatoire, d'où sa place dans un .cpp.)
extern "C" bool verifyRollbackLater() { return true; }

// Magasin d'autorités de certification fourni par le paquet ESP32.
extern const uint8_t rootca_crt_bundle_start[] asm("_binary_x509_crt_bundle_start");
extern const uint8_t rootca_crt_bundle_end[] asm("_binary_x509_crt_bundle_end");

namespace {

// Une attente réseau bloquante (DNS, TCP, TLS, réponse) peut cumuler une
// vingtaine de secondes, au-delà du chien de garde (WDT_SECONDES) : le temps de
// l'appel, il passe à WDT_RESEAU_SECONDES, puis revient. Le mouchard dit
// laquelle était en cours si cela ne suffit pas.
void reglerChienDeGarde(uint32_t secondes) {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  esp_task_wdt_config_t c = { .timeout_ms = secondes * 1000UL, .idle_core_mask = 0, .trigger_panic = true };
  esp_task_wdt_reconfigure(&c);
#else
  esp_task_wdt_init(secondes, true);
#endif
  esp_task_wdt_reset();
}
class AttenteReseau {
public:
  explicit AttenteReseau(uint8_t etape) {
    mouchard(etape);
    reglerChienDeGarde(WDT_RESEAU_SECONDES);
  }
  ~AttenteReseau() {
    reglerChienDeGarde(WDT_SECONDES);
    mouchard(Traces::BOUCLE);
  }
  AttenteReseau(const AttenteReseau &) = delete;
  AttenteReseau &operator=(const AttenteReseau &) = delete;
};

WebServer serveur(80);
DNSServer g_dns;  // portail captif du point d'accès de configuration

// L'OTA réseau de l'IDE Arduino (ArduinoOTA) ne sert que dans une image
// compilée sans clé de signature — un socle de développement : avec une clé,
// lancerServices() ne la démarre jamais. Son instance est donc créée ici, au
// premier appel, et non par la bibliothèque (-DNO_GLOBAL_ARDUINOOTA, dans
// build_opt.h) : un objet global est construit au démarrage, donc lié, même
// dans une image qui ne s'en sert pas. Avec une clé compilée, plus rien
// n'appelle cette fonction et l'éditeur de liens retire la bibliothèque
// entière (11 Ko, décision 0014).
ArduinoOTAClass &otaReseau() {
  static ArduinoOTAClass ota;
  return ota;
}
WiFiClient clientMqttClair;
WiFiClientSecure clientMqttTls;
PubSubClient mqtt(clientMqttClair);

bool g_connecte = false, g_ap = false, g_servicesLances = false, g_haPublie = false;
bool g_otaLancee = false;
uint8_t g_echecsAuth = 0;
uint32_t g_blocageAuth = 0;
uint32_t g_dernierEssai = 0, g_debutConnexion = 0, g_dernierHeartbeat = 0;
bool g_essaiSecours = false;  // dernier essai Wi-Fi fait sur le réseau de secours

// Portail captif : le Wi-Fi choisi sur la page du point d'accès est essayé
// sans bloquer le serveur web, et la page interroge /api/wifi/etat pendant ce
// temps. Le téléphone peut perdre le point d'accès quelques secondes (son
// canal suit celui de la box) : il y revient, et la réponse l'attend.
enum EtatPortail : uint8_t { PORTAIL_LIBRE, PORTAIL_ESSAI, PORTAIL_OK, PORTAIL_ECHEC };
EtatPortail g_portail = PORTAIL_LIBRE;
uint32_t g_portailDebut = 0;
char g_portailSsid[33] = "";
char g_portailMdp[65] = "";
const char *g_portailErreur = "";
// Écrits par l'événement de déconnexion du Wi-Fi : la dernière raison, et le
// nombre de coupures de la tentative en cours.
volatile uint8_t g_portailRaison = 0;
volatile uint8_t g_portailCoupures = 0;
const uint32_t PORTAIL_DELAI_MS = 20000;        // au-delà, la box n'a pas répondu
const uint32_t PORTAIL_REDEMARRAGE_MS = 12000;  // le temps que la page lise le succès
uint32_t g_dernierMqtt = 0, g_dernierEssaiMqtt = 0;
bool g_santeAPublier = false;  // la santé change d'un coup (accès support) : la republier tout de suite
uint32_t g_dernierControleService = 0;
// Délai avant le prochain essai MQTT : 15 s, doublé à chaque refus jusqu'à
// 5 min. Un broker qui refuse un mot de passe n'a pas à être sollicité toutes
// les 15 s pendant des jours (certains finissent par bloquer l'adresse).
uint32_t g_delaiMqtt = 15000;
// Raison du dernier échec de connexion MQTT (vide après un succès) : elle
// n'est journalisée que lorsqu'elle change, pas à chaque essai.
String g_echecMqtt;
bool g_mqttEtaitConnecte = false;
// Suivi rapproché (3.6) : compteurs de la santé depuis le démarrage, file des
// lignes du journal à publier, début des coupures en cours (0 : aucune).
Suivi::Compteurs g_cpt = {};
Suivi::File g_fileJournal = {};
uint32_t g_wifiPerduA = 0, g_mqttPerduA = 0;
uint32_t g_dernierSuivi = 0;
uint16_t g_boucleSuiviMs = 0;  // plus long tour de boucle depuis le relevé précédent
void appliquerSuivi();         // réglage du suivi changé : santé, relevé, file (plus bas)
int g_etatMqtt = 0;            // dernier code PubSubClient d'un échec
bool g_echecTls = false;
String g_id;

// Anti-répétition des alertes : une même nature d'alerte sur une même zone
// n'est renvoyée qu'après ANTISPAM_MS.
// Une case par type : avec un simple « type % 8 », NOTIF_INFO (valeur 8)
// retombait sur la case de NOTIF_DEFAUT — les messages d'entretien étaient
// étouffés pendant 30 min après un défaut, et ils repoussaient au passage
// l'horodatage de ce dernier.
const uint8_t NB_TYPES_NOTIF = (uint8_t)NOTIF_MAJ + 1;
uint32_t g_derniereAlerte[NB_ZONES + 1][NB_TYPES_NOTIF] = { { 0 } };

// Temporisation des envois : sans elle, un serveur d'alertes injoignable était
// réessayé à chaque tour de boucle, avec 4 s de délai d'attente à chaque fois —
// la régulation tombait à un cycle toutes les 4 s tant que la panne durait.
uint8_t g_echecsAlerte = 0;
uint32_t g_prochaineAlerte = 0;
// Drapeau explicite plutôt qu'une comparaison à une date jamais remise à jour :
// après 24,8 jours de fonctionnement sans échec, (int32_t)(millis() - 0) devient
// négatif et la file d'alertes serait restée bloquée pour toujours.
bool g_attenteAlerte = false;
const uint8_t MAX_ECHECS_ALERTE = 8;

String ssidPointAcces();
String echapperJson(const char *s);
String majAutoSante();  // résumé des mises à jour automatiques pour « sante » (plus bas)

bool texteEnRom(const String &s, uint8_t rom[8]) {
  if (s.length() != 16) return false;
  for (uint8_t i = 0; i < 8; i++) {
    char h[3] = { s[i * 2], s[i * 2 + 1], 0 };
    char *fin = nullptr;
    const long v = strtol(h, &fin, 16);
    if (fin != h + 2) return false;
    rom[i] = (uint8_t)v;
  }
  return true;
}

// --------------------------- authentification -------------------------------
// Les requêtes qui modifient quelque chose doivent porter un entête maison. Un
// navigateur ne l'ajoute pas sur une requête déclenchée depuis un autre site
// sans passer par un contrôle préalable, qui échoue ici : cela suffit à écarter
// les requêtes forgées depuis une page tierce. Pour un appel manuel :
//   curl -X POST -H 'X-Terrarium: 1' http://terrarium.local/api/reset
bool origineSure() {
  if (serveur.hasHeader("X-Terrarium")) return true;
  serveur.send(403, "text/plain", "Requete refusee : entete X-Terrarium manquant");
  return false;
}

// Le mot de passe n'est jamais stocké en clair : seule son empreinte SHA-256
// l'est. Quelqu'un qui lirait la mémoire flash n'y trouverait rien de
// réutilisable ailleurs.
String hacher(const String &texte) {
  uint8_t sortie[32];
  mbedtls_sha256_context ctx;
  mbedtls_sha256_init(&ctx);
  mbedtls_sha256_starts(&ctx, 0);
  mbedtls_sha256_update(&ctx, (const unsigned char *)texte.c_str(), texte.length());
  mbedtls_sha256_finish(&ctx, sortie);
  mbedtls_sha256_free(&ctx);
  char hex[65];
  for (int i = 0; i < 32; i++) snprintf(hex + i * 2, 3, "%02x", sortie[i]);
  hex[64] = '\0';
  return String(hex);
}

// Comparaison à durée constante : une comparaison qui s'arrête au premier
// octet différent laisse deviner le secret octet par octet.
bool memeEmpreinte(const char *a, const char *b) {
  if (strlen(a) != 64 || strlen(b) != 64) return false;
  uint8_t diff = 0;
  for (int i = 0; i < 64; i++) diff |= (uint8_t)(a[i] ^ b[i]);
  return diff == 0;
}

enum VerdictAuth : uint8_t { AUTH_OK = 0, AUTH_REFUSE, AUTH_EN_PAUSE, AUTH_A_CREER };

// --- sessions -----------------------------------------------------------
// L'interface locale parle en HTTP clair sur le réseau de la maison : avec
// l'authentification Basic, le mot de passe passait en clair à chaque requête.
// Désormais la page se connecte par défi/réponse — le navigateur prouve qu'il
// connaît SHA-256(utilisateur:mot de passe) sans jamais l'envoyer — et reçoit
// un cookie de session (HttpOnly, SameSite=Strict, 24 h glissantes). Basic
// reste accepté pour curl et les scripts.
struct Session {
  char jeton[33];
  uint32_t expire;
};
struct Defi {
  char valeur[33];
  uint32_t expire;
};
Session g_sessions[4];
Defi g_defis[4];
const uint32_t SESSION_MS = 86400000UL;
const uint32_t DEFI_MS = 120000UL;

void aleatoireHex(char *out, size_t octets) {
  for (size_t i = 0; i < octets; i++) {
    const uint32_t r = esp_random();
    snprintf(out + i * 2, 3, "%02x", (unsigned)(r & 0xFF));
  }
  out[octets * 2] = '\0';
}

bool expiree(uint32_t expire, uint32_t maintenant) { return (int32_t)(maintenant - expire) >= 0; }

// Valeur du cookie « session », ou chaîne vide.
String cookieSession() {
  const String c = serveur.header("Cookie");
  int i = c.indexOf("session=");
  while (i >= 0) {
    if (i == 0 || c[i - 1] == ' ' || c[i - 1] == ';') {
      int fin = c.indexOf(';', i);
      if (fin < 0) fin = c.length();
      return c.substring(i + 8, fin);
    }
    i = c.indexOf("session=", i + 1);
  }
  return "";
}

bool sessionValide(const String &jeton, uint32_t maintenant) {
  if (jeton.length() != 32) return false;
  for (Session &se : g_sessions) {
    if (!se.jeton[0]) continue;
    if (expiree(se.expire, maintenant)) {
      se.jeton[0] = '\0';
      continue;
    }
    if (memeEmpreinte(jeton.c_str(), se.jeton)) {
      se.expire = maintenant + SESSION_MS;
      return true;
    }
  }
  return false;
}

Session &nouvelleSession(uint32_t maintenant) {
  Session *cible = &g_sessions[0];
  for (Session &se : g_sessions) {
    if (!se.jeton[0] || expiree(se.expire, maintenant)) {
      cible = &se;
      break;
    }
    if ((int32_t)(se.expire - cible->expire) < 0) cible = &se;  // la plus ancienne
  }
  aleatoireHex(cible->jeton, 16);
  cible->expire = maintenant + SESSION_MS;
  return *cible;
}

// Vérifie les identifiants SANS rien émettre. Séparé de autorise() parce que le
// téléversement d'une mise à jour doit pouvoir se prononcer dès le premier
// fragment, alors qu'émettre une réponse au milieu d'un envoi en cours
// couperait la connexion avant que le navigateur ait fini de parler.
bool motDePasseWebDefini() {
  const ReglagesReseau &r = Stockage::reseau();
  return r.webUtilisateur[0] != '\0' && r.webHachage[0] != '\0';
}

VerdictAuth verdictAuth() {
  // Plus d'accès libre (S2) : tant qu'aucun mot de passe n'est défini,
  // l'interface ne sert que la page et la création du mot de passe. Sans cela,
  // n'importe quel appareil du réseau local lisait le code d'appairage et
  // réglait le socle. Les socles montés à l'atelier arrivent avec le leur.
  if (!motDePasseWebDefini()) return AUTH_A_CREER;
  const ReglagesReseau &r = Stockage::reseau();

  // Après cinq échecs, une minute de pause : sans cela un mot de passe court
  // se retrouve par force brute en quelques minutes sur un réseau local.
  const uint32_t maintenant = millis();
  if (g_blocageAuth != 0) {
    if ((int32_t)(maintenant - g_blocageAuth) < 0) return AUTH_EN_PAUSE;
    // Remis a zero une fois la pause ecoulee : laisser une date figee aurait
    // rendu la comparaison a nouveau negative apres 24,8 jours de service, et
    // reintroduit des blocages d'une minute sans aucune tentative ratee.
    g_blocageAuth = 0;
  }

  if (sessionValide(cookieSession(), maintenant)) return AUTH_OK;

  const String entete = serveur.header("Authorization");
  if (entete.startsWith("Basic ")) {
    const String b64 = entete.substring(6);
    unsigned char clair[96];
    size_t taille = 0;
    if (mbedtls_base64_decode(clair, sizeof clair - 1, &taille, (const unsigned char *)b64.c_str(),
                              b64.length()) == 0) {
      clair[taille] = '\0';
      if (memeEmpreinte(hacher(String((char *)clair)).c_str(), r.webHachage)) {
        g_echecsAuth = 0;
        return AUTH_OK;
      }
    }
    if (++g_echecsAuth >= 5) {
      g_blocageAuth = maintenant + 60000UL;
      g_echecsAuth = 0;
      journal("Interface web : trop de tentatives d'authentification, pause d'une minute");
    }
  }
  return AUTH_REFUSE;
}

bool autorise() {
  switch (verdictAuth()) {
    case AUTH_OK: return true;
    case AUTH_EN_PAUSE:
      serveur.send(429, "text/plain", "Trop de tentatives, reessayez dans une minute");
      return false;
    case AUTH_A_CREER:
      // 428 : la page montre le formulaire de création au lieu de la connexion.
      serveur.send(428, "text/plain", "Mot de passe de l'interface a creer");
      return false;
    default:
      // La page embarquée s'annonce par X-Terrarium et gère sa propre
      // connexion : lui renvoyer le défi Basic ferait surgir le dialogue du
      // navigateur par-dessus son formulaire. curl et les scripts, eux, l'ont.
      if (!serveur.hasHeader("X-Terrarium"))
        serveur.sendHeader("WWW-Authenticate", "Basic realm=\"Terrarium\"");
      serveur.send(401, "text/plain", "Authentification requise");
      return false;
  }
}

// POST /api/premier-acces : l'utilisateur et l'empreinte SHA-256 de
// « utilisateur:mot de passe », calculée par la page — le mot de passe ne
// voyage pas. Refusé dès qu'un mot de passe existe : il ne se change ensuite
// qu'une fois connecté (onglet Réseau) ou par la console série.
void routePremierAcces() {
  if (!origineSure()) return;
  if (motDePasseWebDefini()) {
    serveur.send(409, "text/plain", "Mot de passe deja defini : connectez-vous");
    return;
  }
  const String u = serveur.arg("utilisateur"), e = serveur.arg("empreinte");
  bool ok = u.length() >= 1 && u.length() <= 16 && u.indexOf(':') < 0 && e.length() == 64;
  for (size_t i = 0; ok && i < e.length(); i++)
    ok = isxdigit((unsigned char)e[i]) && !isupper((unsigned char)e[i]);
  if (!ok) {
    serveur.send(400, "text/plain", "Utilisateur (1 a 16 caracteres, sans :) ou empreinte invalide");
    return;
  }
  ReglagesReseau &r = Stockage::reseau();
  snprintf(r.webUtilisateur, sizeof r.webUtilisateur, "%s", u.c_str());
  snprintf(r.webHachage, sizeof r.webHachage, "%s", e.c_str());
  Stockage::sauverReseau();
  journal("Interface web : mot de passe cree au premier acces (utilisateur %s)", r.webUtilisateur);
  serveur.send(200, "text/plain", "Mot de passe enregistre");
}

// GET /api/defi : un nonce à usage unique, valable deux minutes.
void routeDefi() {
  if (!motDePasseWebDefini()) {
    serveur.send(200, "application/json", "{\"libre\":true,\"creer\":true}");
    return;
  }
  const ReglagesReseau &r = Stockage::reseau();
  const uint32_t maintenant = millis();
  Defi *cible = &g_defis[0];
  for (Defi &d : g_defis) {
    if (!d.valeur[0] || expiree(d.expire, maintenant)) {
      cible = &d;
      break;
    }
    if ((int32_t)(d.expire - cible->expire) < 0) cible = &d;
  }
  aleatoireHex(cible->valeur, 16);
  cible->expire = maintenant + DEFI_MS;
  serveur.send(200, "application/json",
               String("{\"libre\":false,\"defi\":\"") + cible->valeur + "\",\"utilisateur\":\"" +
                   echapperJson(r.webUtilisateur) + "\"}");
}

// POST /api/session : defi=<nonce>&preuve=<SHA-256(nonce:SHA-256(utilisateur:mot de passe))>
void routeSession() {
  const ReglagesReseau &r = Stockage::reseau();
  const uint32_t maintenant = millis();
  if (g_blocageAuth != 0 && (int32_t)(maintenant - g_blocageAuth) < 0) {
    serveur.send(429, "text/plain", "Trop de tentatives, reessayez dans une minute");
    return;
  }
  const String defi = serveur.arg("defi");
  String preuve = serveur.arg("preuve");
  preuve.toLowerCase();
  bool defiConnu = false;
  for (Defi &d : g_defis) {
    if (d.valeur[0] && !expiree(d.expire, maintenant) && defi == d.valeur) {
      defiConnu = true;
      d.valeur[0] = '\0';
      break;
    }
  }
  const bool ok = defiConnu && r.webHachage[0] &&
                  memeEmpreinte(hacher(defi + ":" + r.webHachage).c_str(), preuve.c_str());
  if (!ok) {
    if (++g_echecsAuth >= 5) {
      g_blocageAuth = maintenant + 60000UL;
      g_echecsAuth = 0;
      journal("Interface web : trop de tentatives de connexion, pause d'une minute");
    }
    serveur.send(401, "text/plain",
                 defiConnu ? "Identifiants refuses" : "Defi inconnu ou expire : recommencer");
    return;
  }
  g_echecsAuth = 0;
  const Session &se = nouvelleSession(maintenant);
  serveur.sendHeader("Set-Cookie",
                     String("session=") + se.jeton + "; Path=/; Max-Age=86400; HttpOnly; SameSite=Strict");
  serveur.send(200, "application/json", "{\"ok\":true}");
  journal("Interface web : session ouverte pour %s", r.webUtilisateur);
}

void routeDeconnexion() {
  const String j = cookieSession();
  for (Session &se : g_sessions)
    if (se.jeton[0] && j == se.jeton) se.jeton[0] = '\0';
  serveur.sendHeader("Set-Cookie", "session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict");
  serveur.send(200, "text/plain", "Deconnecte");
}

// Ces trois fonctions ne sont que l'habillage String des primitives testées sur
// PC (format.h) : la logique délicate — échappement JSON, analyse d'horaire —
// vit à un seul endroit, exercée par sim/test-format.cpp.
String hhmm(uint16_t minutes) {
  char b[8];
  formatHHMM(minutes, b, sizeof b);
  return String(b);
}

bool parseHHMM(const String &s, uint16_t &out) { return formatParseHHMM(s.c_str(), out); }

String echapperJson(const char *s) {
  // Le plus long champ échappable est une URL (161 octets) : deux fois cela
  // couvre le pire cas, où chaque octet devrait être préfixé.
  char b[336];
  formatEchapperJson(s, b, sizeof b);
  return String(b);
}

// Santé du socle : ce qui permet, à distance, de comprendre un comportement
// bizarre avant qu'il ne devienne une panne. Même corps pour /api/status, la
// réponse « etat » du canal de commande et le sujet MQTT « sante ».
String corpsSante() {
  String j;
  j.reserve(640);
  j += "\"proto\":" + String(PROTO_VERSION);
  j += ",\"version\":\"" FW_VERSION "\"";
  j += ",\"uptime\":" + String(marcheS());
  j += ",\"rssi\":" + String(WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0);
  j += ",\"heap\":" + String(ESP.getFreeHeap());
  j += ",\"heapMin\":" + String(ESP.getMinFreeHeap());
  j += ",\"blocMax\":" + String(ESP.getMaxAllocHeap());
  j += ",\"reset\":\"" + echapperJson(raisonRedemarrage()) + "\"";
  j += ",\"otaEnAttente\":" + String(otaEnAttenteValidation() ? "true" : "false");
  j += ",\"signatureOta\":" + String(OTA_CLE_PUBLIQUE[0] ? "true" : "false");
  // Où joindre l'interface locale : le nom mDNS est propre à chaque socle, et
  // l'adresse IP sert quand le réseau bloque le mDNS.
  j += ",\"hote\":\"" + g_id + ".local\"";
  j += ",\"ip\":\"" + (g_connecte ? (g_ap ? WiFi.softAPIP() : WiFi.localIP()).toString() : String("")) + "\"";
  // Raison d'un échec MQTT (lisible sur la page locale quand le broker refuse)
  // et page locale sans mot de passe : deux choses à corriger d'un coup d'œil.
  j += ",\"mqtt\":\"" + echapperJson(Reseau::etatMqtt().c_str()) + "\"";
  j += ",\"webProtege\":" + String(Stockage::reseau().webUtilisateur[0] ? "true" : "false");
  // 3.5.1 : écran présent ; socle prêt à expédier (fin d'atelier, jusqu'au débranchement).
  j += ",\"ecran\":" + String(Affichage::present() ? "true" : "false");
  if (Affichage::expeditionEnCours()) j += ",\"expedition\":true";
  const EtatMaj &m = Stockage::etatMaj();
  if (m.etape != MAJ_AUCUNE) {
    j += ",\"maj\":{\"etape\":\"" + String(nomEtapeMaj(m.etape)) + "\",\"version\":\"" +
         echapperJson(m.version) + "\",\"detail\":\"" + echapperJson(m.detail) + "\"}";
  }
  if (resumePlantage()[0]) j += ",\"plantage\":\"" + echapperJson(resumePlantage()) + "\"";
  // 3.6 : ce que faisait le socle avant un redémarrage anormal (mouchard), les
  // plantages gardés (action « plantages »), une coupure de courant datée.
  {
    char trace[200];
    if (corpsAvantRedemarrage(trace, sizeof trace)) {
      j += ",";
      j += trace;
    }
    const uint8_t np = Stockage::plantagesNombre();
    if (np) j += ",\"plantages\":" + String(np);
    if (Taches::corpsCoupure(trace, sizeof trace)) {
      j += ",";
      j += trace;
    }
  }
  // Accès support ouvert par le propriétaire (V11) : jusqu'à quand.
  const Protocole::SessionService &sv = Stockage::service();
  if (sv.cle[0] && ::heureFiable() && (uint32_t)time(nullptr) < sv.jusqua)
    j += ",\"service\":{\"actif\":true,\"jusqua\":" + String(sv.jusqua) + "}";
  j += majAutoSante();
  // 3.6 : compteurs depuis le démarrage, heure du socle (pour mesurer sa
  // dérive), et le suivi rapproché quand il est actif.
  char cpt[200];
  Suivi::corpsCompteurs(g_cpt, g_fileJournal.perdues, cpt, sizeof cpt);
  j += ",";
  j += cpt;
  if (::heureFiable()) {
    j += ",\"epoch\":" + String((uint32_t)time(nullptr));
    if (heureApproximative()) j += ",\"heureApprox\":true";
  }
  if (Suivi::actif(Stockage::suivi())) {
    Suivi::corps(Stockage::suivi(), cpt, sizeof cpt);
    j += ",";
    j += cpt;
  }
  if (Courant::actif()) {
    j += ",\"courantA\":" + String(Courant::amperes(), 2);
    j += ",\"tensionV\":" + String(Courant::volts(), 1);
    j += ",\"energieWh\":" + String(Courant::wattheures(), 1);
    if (Courant::anomalie()[0]) j += ",\"anomalieCourant\":\"" + echapperJson(Courant::anomalie()) + "\"";
  }
  return j;
}

// --------------------------- routes ----------------------------------------
void routeInterface() {
  // La page est stockée compressée : trois fois moins de flash programme, et
  // un envoi d'autant plus court sur le WiFi. Tous les navigateurs décompressent.
  serveur.sendHeader("Content-Encoding", "gzip");
  serveur.send_P(200, "text/html; charset=utf-8", (PGM_P)PAGE_HTML_GZ, PAGE_HTML_GZ_LEN);
}

// En point d'accès, la racine est le portail : la page que le téléphone
// ouvre de lui-même sert à choisir le Wi-Fi. L'interface reste à /interface.
void routeRacine() {
  if (!g_ap) {
    routeInterface();
    return;
  }
  serveur.sendHeader("Content-Encoding", "gzip");
  serveur.sendHeader("Cache-Control", "no-store");
  serveur.send_P(200, "text/html; charset=utf-8", (PGM_P)PAGE_WIFI_GZ, PAGE_WIFI_GZ_LEN);
}

// GET /api/wifi/reseaux : les réseaux vus par le socle, le plus fort d'abord.
// Sans mot de passe en point d'accès (on y est entré avec celui affiché sur
// l'écran du socle) ; derrière l'authentification sinon. La recherche est
// asynchrone : « enCours » tant qu'elle n'est pas finie, la page redemande.
void routeWifiReseaux() {
  if (!g_ap && !autorise()) return;
  int16_t n = WiFi.scanComplete();
  if (serveur.hasArg("nouveau") && n >= 0) {
    WiFi.scanDelete();
    n = WIFI_SCAN_FAILED;
  }
  if (n == WIFI_SCAN_RUNNING || n < 0) {
    if (n != WIFI_SCAN_RUNNING) WiFi.scanNetworks(true);
    serveur.send(200, "application/json", "{\"enCours\":true}");
    return;
  }
  // Un même nom peut venir de plusieurs bornes : la plus forte seule, tri par
  // signal décroissant, vingt au plus. Les réseaux masqués (nom vide) se
  // saisissent à la main.
  int16_t retenus[20];
  uint8_t k = 0;
  for (int16_t i = 0; i < n; i++) {
    if (WiFi.SSID(i).length() == 0) continue;
    int16_t j = -1;
    for (uint8_t x = 0; x < k; x++)
      if (WiFi.SSID(retenus[x]) == WiFi.SSID(i)) j = x;
    if (j >= 0) {
      if (WiFi.RSSI(i) > WiFi.RSSI(retenus[j])) retenus[j] = i;
    } else if (k < 20) {
      retenus[k++] = i;
    }
  }
  for (uint8_t a = 1; a < k; a++)
    for (uint8_t b = a; b > 0 && WiFi.RSSI(retenus[b - 1]) < WiFi.RSSI(retenus[b]); b--) {
      const int16_t t = retenus[b];
      retenus[b] = retenus[b - 1];
      retenus[b - 1] = t;
    }
  String j;
  j.reserve(24 + 64 * k);
  j = "{\"reseaux\":[";
  for (uint8_t x = 0; x < k; x++) {
    const int16_t i = retenus[x];
    if (x) j += ",";
    j += "{\"ssid\":\"" + echapperJson(WiFi.SSID(i).c_str()) + "\",\"rssi\":" + String(WiFi.RSSI(i)) +
         ",\"securise\":" + String(WiFi.encryptionType(i) == WIFI_AUTH_OPEN ? "false" : "true") + "}";
  }
  j += "]}";
  serveur.send(200, "application/json", j);
}

// POST /api/wifi (point d'accès seulement) : lance l'essai du réseau choisi.
// La réponse part tout de suite ; l'issue se lit sur /api/wifi/etat.
void routeWifiPost() {
  if (!g_ap) {
    serveur.send(404, "text/plain", "Page inconnue");
    return;
  }
  if (!origineSure()) return;
  if (g_portail == PORTAIL_ESSAI || g_portail == PORTAIL_OK) {
    serveur.send(409, "application/json", "{\"erreur\":\"Un essai est deja en cours.\"}");
    return;
  }
  const String ssid = serveur.arg("ssid"), mdp = serveur.arg("mdp");
  if (ssid.length() == 0 || ssid.length() > 32 || mdp.length() > 63 ||
      (mdp.length() > 0 && mdp.length() < 8)) {
    serveur.send(400, "application/json",
                 "{\"erreur\":\"Nom de 1 a 32 caracteres ; mot de passe vide ou de 8 a 63 caracteres.\"}");
    return;
  }
  snprintf(g_portailSsid, sizeof g_portailSsid, "%s", ssid.c_str());
  snprintf(g_portailMdp, sizeof g_portailMdp, "%s", mdp.c_str());
  WiFi.scanDelete();
  WiFi.mode(WIFI_AP_STA);
  WiFi.setHostname(g_id.c_str());
  g_portailRaison = 0;
  g_portailCoupures = 0;
  WiFi.begin(g_portailSsid, g_portailMdp);
  g_portail = PORTAIL_ESSAI;
  g_portailDebut = millis();
  g_portailErreur = "";
  journal("Portail : essai du Wi-Fi '%s'", g_portailSsid);
  serveur.send(200, "application/json", "{\"ok\":true}");
}

// GET /api/wifi/etat : où en est l'essai. Jamais le mot de passe.
void routeWifiEtat() {
  if (!g_ap && !autorise()) return;
  static const char *const NOMS[] = { "libre", "essai", "connecte", "echec" };
  String j = "{\"id\":\"" + g_id + "\",\"etat\":\"" + String(NOMS[g_portail]) + "\",\"ssid\":\"" +
             echapperJson(g_portailSsid) + "\"";
  if (g_portail == PORTAIL_OK)
    j += ",\"rssi\":" + String(WiFi.RSSI()) + ",\"ip\":\"" + WiFi.localIP().toString() + "\"";
  if (g_portail == PORTAIL_ECHEC)
    j += ",\"erreur\":\"" + String(g_portailErreur) + "\",\"raison\":" + String(g_portailRaison);
  j += "}";
  serveur.send(200, "application/json", j);
}

void routeStatus() {
  if (!autorise()) return;
  String j;
  j.reserve(1400);  // évite une dizaine de réallocations
  j += "{\"uptime\":" + String(marcheS()) + ",\"tapisActif\":" + String(ctrl.tapisActif()) +
       ",\"alertesEnAttente\":" + String(Stockage::alertesEnAttente()) +
       ",\"histHeures\":" + String(Stockage::histCapacite() / 60) + ",\"version\":\"" FW_VERSION "\"" +
       ",\"sante\":{" + corpsSante() + "}" +
       ",\"otaProtegee\":" + String(Stockage::reseau().otaMotDePasse[0] ? "true" : "false") +
       ",\"maintenanceS\":" + String(ctrl.maintenanceRestanteMs(millis()) / 1000) + ",\"heure\":\"" +
       (heureFiable() ? horodatage() + (heureApproximative() ? " (approx.)" : "")
                      : String("heure inconnue")) +
       "\",\"zones\":[";
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    const ZoneEtat &s = ctrl.zone[z];
    const ReglagesZone &c = ctrl.cfg[z];
    if (z) j += ",";
    j += "{\"nom\":\"" + echapperJson(c.nom) + "\"";
    j += ",\"temp\":" + String(isnan(s.temperature) ? 0.0f : s.temperature, 2);
    j += ",\"consigne\":" + String(isnan(s.consigneEff) ? c.consigneJour : s.consigneEff, 2);
    j += ",\"demande\":" + String((int)lroundf(s.demande * 100));
    j += ",\"duty\":" + String((int)lroundf(ctrl.duty(z)));
    j += ",\"chauffe\":" +
         String((ctrl.tapisActif() >= 0 && ZONE_DE_TAPIS[ctrl.tapisActif()] == z) ? "true" : "false");
    j += ",\"derive\":" + String(s.deriveActive ? "true" : "false");
    j += ",\"tropChaud\":" + String(s.tropChaudActif ? "true" : "false");
    j += ",\"autotune\":" + String((s.autotune == AT_ATTENTE || s.autotune == AT_OSCILLE) ? "true" : "false");
    j += ",\"plaque\":" + String(s.regul.modele().appris ? "true" : "false");  // 3.6 : plaque apprise
    j += ",\"defaut\":" +
         (s.defaut == DEF_AUCUN ? String("null") : "\"" + String(nomDefaut(s.defaut)) + "\"");
    j += ",\"jour\":" + String(c.consigneJour, 1) + ",\"nuit\":" + String(c.consigneNuit, 1);
    j += ",\"bande\":" + String(c.bande, 2) + ",\"ki\":" + String(c.ki, 5);
    j += ",\"max\":" + String(c.tempMax, 1) + ",\"offset\":" + String(c.offset, 2);
    j += ",\"debutJour\":\"" + hhmm(c.debutJour) + "\",\"debutNuit\":\"" + hhmm(c.debutNuit) + "\"";
    j += ",\"rampe\":" + String(c.rampeMinutes);
    j += ",\"inefficaceMin\":" + String(c.inefficaceMinutes) +
         ",\"inefficaceDelta\":" + String(c.inefficaceDelta, 2);
    j += ",\"deriveSeuil\":" + String(c.deriveSeuil, 1) + ",\"deriveMin\":" + String(c.deriveMinutes);
    j += ",\"chuteSeuil\":" + String(c.chuteSeuil, 1) + ",\"chuteSecondes\":" + String(c.chuteSecondes) + "}";
  }
  j += "]}";
  serveur.send(200, "application/json", j);
}

// Historique diffusé par morceaux : construire la réponse entière en RAM
// saturerait le tas dès quelques heures de données. Le parcours garde le
// fichier ouvert du début à la fin.
struct CtxHist {
  String bloc;
  bool premier;
  bool csv;
};

bool visiteJson(const Echantillon &e, void *ctx) {
  CtxHist *c = (CtxHist *)ctx;
  if (e.epoch == 0)
    return true;  // point enregistré sans horloge : il
                  // casserait l'axe temporel du graphique
  if (!c->premier) c->bloc += ",";
  c->premier = false;
  c->bloc += "{\"e\":" + String(e.epoch);
  c->bloc += ",\"t0\":" + String(e.t[0] == -32768 ? -999.0f : e.t[0] / 100.0f, 2);
  c->bloc += ",\"t1\":" + String(e.t[1] == -32768 ? -999.0f : e.t[1] / 100.0f, 2);
  c->bloc += ",\"c0\":" + String(e.c[0] == -32768 ? -999.0f : e.c[0] / 100.0f, 2);
  c->bloc += ",\"c1\":" + String(e.c[1] == -32768 ? -999.0f : e.c[1] / 100.0f, 2) + "}";
  if (c->bloc.length() > 1200) {
    serveur.sendContent(c->bloc);
    c->bloc = "";
  }
  return true;
}

bool visiteCsv(const Echantillon &e, void *ctx) {
  CtxHist *c = (CtxHist *)ctx;
  char date[24] = "";
  if (e.epoch) {
    const time_t tt = (time_t)e.epoch;
    struct tm tm;
    localtime_r(&tt, &tm);
    strftime(date, sizeof date, "%Y-%m-%d %H:%M:%S", &tm);
  }
  c->bloc += String(e.epoch) + "," + date;
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    c->bloc += ",";
    if (e.t[z] != -32768) c->bloc += String(e.t[z] / 100.0f, 2);
    c->bloc += ",";
    if (e.c[z] != -32768) c->bloc += String(e.c[z] / 100.0f, 2);
    c->bloc += "," + String(e.d[z]);
  }
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    const uint8_t d = (e.defauts >> (z * 4)) & 0x0F;
    c->bloc += ",";
    if (d) c->bloc += nomDefaut((Defaut)d);
  }
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    const int16_t ch = chauffeDecodee((e.chauffe >> (z * 4)) & 0x0F);
    c->bloc += ",";
    if (ch >= 0) c->bloc += String(ch);
  }
  c->bloc += "\n";
  if (c->bloc.length() > 1200) {
    serveur.sendContent(c->bloc);
    c->bloc = "";
  }
  return true;
}

void routeHistory() {
  if (!autorise()) return;
  uint32_t heures = serveur.hasArg("heures") ? (uint32_t)serveur.arg("heures").toInt() : 24;
  if (heures == 0 || heures > 400) heures = 24;
  const uint32_t total = Stockage::histNombre();
  const uint32_t voulus = heures * 60;
  const uint32_t debut = (total > voulus) ? total - voulus : 0;
  const uint32_t dispo = total - debut;
  const uint32_t pas = (dispo > 900) ? (dispo / 900) : 1;  // ~900 points à l'écran

  serveur.setContentLength(CONTENT_LENGTH_UNKNOWN);
  serveur.send(200, "application/json", "");
  serveur.sendContent("{\"points\":[");
  CtxHist c;
  c.premier = true;
  c.csv = false;
  c.bloc.reserve(1500);
  Stockage::histParcourir(debut, pas, visiteJson, &c);
  c.bloc += "]}";
  serveur.sendContent(c.bloc);
  serveur.sendContent("");
}

void routeHistoryCsv() {
  if (!autorise()) return;
  serveur.setContentLength(CONTENT_LENGTH_UNKNOWN);
  serveur.sendHeader("Content-Disposition", "attachment; filename=terrarium.csv");
  serveur.send(200, "text/csv", "");
  // Les colonnes d'avant restent à leur place ; défauts et part de chauffe (3.6) à la fin.
  serveur.sendContent(
      "epoch,date,zone1_temp,zone1_consigne,zone1_demande,zone2_temp,zone2_consigne,zone2_demande,"
      "zone1_defaut,zone2_defaut,zone1_chauffe,zone2_chauffe\n");
  CtxHist c;
  c.premier = true;
  c.csv = true;
  c.bloc.reserve(1500);
  Stockage::histParcourir(0, 1, visiteCsv, &c);
  serveur.sendContent(c.bloc);
  serveur.sendContent("");
}

// Statistiques sur 24 h, calculées à la volée depuis l'historique : min, max,
// moyenne et temps passé hors de la plage visée. C'est ce qui permet de juger
// si un terrarium tient réellement ses valeurs, plutôt qu'un instantané.
// Le même corps sert l'interface web et le canal de commande : une application
// distante doit voir exactement les mêmes chiffres que la page locale, sinon
// c'est un deuxième calcul à maintenir — et à faire diverger.
String corpsStats() {
  Taches::Stats st;
  Taches::statistiques(1440, st);

  const ReglagesGlobaux &g = Stockage::globaux();
  String j;
  j.reserve(900);
  j += "\"version\":\"" FW_VERSION "\",\"compile\":\"" FW_BUILD "\"";
  j += ",\"zonesSimultanees\":" + String(ctrl.limiteZones());
  j += ",\"saison\":" + String(ctrl.decalageSaison(), 2);
  j += ",\"maintenanceRestanteS\":" + String(ctrl.maintenanceRestanteMs(millis()) / 1000);
  j += ",\"zones\":[";
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    if (z) j += ",";
    const uint32_t sec = secondesChauffeTotales(z);
    const float kwh = Taches::kwh(sec);
    j += "{\"nom\":\"" + echapperJson(ctrl.cfg[z].nom) + "\"";
    if (st.n[z]) {
      j += ",\"min\":" + String(st.mini[z], 2) + ",\"max\":" + String(st.maxi[z], 2);
      j += ",\"moyenne\":" + String(st.somme[z] / st.n[z], 2);
      j += ",\"horsPlagePct\":" + String((int)lroundf(100.0f * st.horsPlage[z] / st.n[z]));
      j += ",\"points\":" + String(st.n[z]);
    } else {
      j += ",\"points\":0";
    }
    j += ",\"heuresChauffe\":" + String(sec / 3600.0f, 1);
    j += ",\"kWh\":" + String(kwh, 3);
    if (g.prixKwh > 0.0f) j += ",\"euros\":" + String(Taches::euros(sec), 2);
    j += ",\"defauts\":{\"sonde\":" + String(ctrl.zone[z].nbDefauts[DEF_SONDE]) +
         ",\"surchauffe\":" + String(ctrl.zone[z].nbDefauts[DEF_SURCHAUFFE]) +
         ",\"figee\":" + String(ctrl.zone[z].nbDefauts[DEF_FIGE]) +
         ",\"inefficace\":" + String(ctrl.zone[z].nbDefauts[DEF_INEFFICACE]) + "}}";
  }
  j += "]";
  return j;
}

void routeStats() {
  if (!autorise()) return;
  serveur.send(200, "application/json", "{" + corpsStats() + "}");
}

// Historique compacté pour le canal MQTT : un tableau de tableaux
// [epoch, t1, consigne1, t2, consigne2] en centièmes de degré, `null` pour une
// mesure absente. Une clé par point aurait triplé la taille, et le tampon d'un
// message MQTT n'est pas extensible comme une réponse HTTP diffusée par
// morceaux — c'est pour cela que ce format diffère de /api/history.
struct CtxHistMqtt {
  String bloc;
  uint16_t n;
  uint16_t maxi;
  size_t limite;
  bool toutes;  // + demande, défaut et part de chauffe par zone (rapatriement du serveur)
};

bool visiteHistMqtt(const Echantillon &e, void *ctx) {
  CtxHistMqtt *c = (CtxHistMqtt *)ctx;
  if (e.epoch == 0) return true;  // point sans horloge : inexploitable
  if (c->n >= c->maxi || c->bloc.length() >= c->limite) return false;
  if (c->n) c->bloc += ",";
  c->bloc += "[" + String(e.epoch);
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    c->bloc += ",";
    c->bloc += (e.t[z] == -32768) ? String("null") : String(e.t[z]);
    c->bloc += ",";
    c->bloc += (e.c[z] == -32768) ? String("null") : String(e.c[z]);
  }
  if (c->toutes) {
    for (uint8_t z = 0; z < NB_ZONES; z++) c->bloc += "," + String(e.d[z]);
    for (uint8_t z = 0; z < NB_ZONES; z++) c->bloc += "," + String((e.defauts >> (z * 4)) & 0x0F);
    for (uint8_t z = 0; z < NB_ZONES; z++) {
      const int16_t ch = chauffeDecodee((e.chauffe >> (z * 4)) & 0x0F);
      c->bloc += ch < 0 ? String(",null") : "," + String(ch);
    }
  }
  c->bloc += "]";
  c->n++;
  return true;
}

void routeGlobauxGet() {
  if (!autorise()) return;
  const ReglagesGlobaux &g = Stockage::globaux();
  String j = "{";
  j += "\"courantAlimA\":" + String(g.courantAlimA, 1);
  j += ",\"puissanceTapisW\":" + String(g.puissanceTapisW, 0);
  j += ",\"tensionV\":" + String(g.tensionV, 1);
  j += ",\"zonesSimultanees\":" + String(ctrl.limiteZones());
  j += ",\"maintenanceMin\":" + String(g.maintenanceMin);
  j += ",\"ecranVeilleMin\":" + String(g.ecranVeilleMin);
  j += ",\"saisonActive\":" + String(g.saisonActive ? "true" : "false");
  j += ",\"saisonDelta\":" + String(g.saisonDelta, 1);
  j += ",\"saisonDescenteJ\":" + String(g.saisonDescenteJ);
  j += ",\"saisonPlateauJ\":" + String(g.saisonPlateauJ);
  j += ",\"saisonRemonteeJ\":" + String(g.saisonRemonteeJ);
  j += ",\"saisonDebutEpoch\":" + String(g.saisonDebutEpoch);
  j += ",\"decalageActuel\":" + String(ctrl.decalageSaison(), 2);
  j += ",\"rapportActif\":" + String(g.rapportActif ? "true" : "false");
  j += ",\"rapportMinutes\":" + String(g.rapportMinutes);
  j += ",\"prixKwh\":" + String(g.prixKwh, 4);
  j += ",\"ledEteinte\":" + String(g.ledEteinte ? "true" : "false");
  j += ",\"ecranNuit\":" + String(g.ecranNuit);
  j += ",\"soleilActif\":" + String(g.soleilActif ? "true" : "false");
  j += ",\"soleilDecalageMin\":" + String(g.soleilDecalageMin);
  j += ",\"latitude\":" + String(g.latitude, 4);
  j += ",\"longitude\":" + String(g.longitude, 4);
  j += ",\"zonePrioritaire\":" + String(g.zonePrioritaire);
  uint16_t majDebut, majFin;
  Stockage::plageMaj(g, majDebut, majFin);
  j += ",\"majAuto\":" + String(g.majAutoCoupee ? "false" : "true");
  j += ",\"majPlageDebut\":" + String(majDebut) + ",\"majPlageFin\":" + String(majFin);
  if (ctrl.soleilActif())
    j += ",\"soleilJour\":" + String(ctrl.debutJour(0)) + ",\"soleilNuit\":" + String(ctrl.debutNuit(0));
  j += ",\"heureFiable\":" + String(heureFiable() ? "true" : "false") + "}";
  serveur.send(200, "application/json", j);
}

void routeGlobauxPost() {
  if (!autorise()) return;
  if (!origineSure()) return;

  // On travaille sur une copie : un seul champ hors bornes ne doit pas laisser
  // les autres a moitie appliques.
  ReglagesGlobaux n = Stockage::globaux();
  if (serveur.hasArg("courantAlimA")) n.courantAlimA = serveur.arg("courantAlimA").toFloat();
  if (serveur.hasArg("puissanceTapisW")) n.puissanceTapisW = serveur.arg("puissanceTapisW").toFloat();
  if (serveur.hasArg("tensionV")) n.tensionV = serveur.arg("tensionV").toFloat();
  if (serveur.hasArg("maintenanceMin")) n.maintenanceMin = (uint16_t)serveur.arg("maintenanceMin").toInt();
  if (serveur.hasArg("ecranVeilleMin")) n.ecranVeilleMin = (uint16_t)serveur.arg("ecranVeilleMin").toInt();
  if (serveur.hasArg("saisonDelta")) n.saisonDelta = serveur.arg("saisonDelta").toFloat();
  if (serveur.hasArg("saisonDescenteJ")) n.saisonDescenteJ = (uint16_t)serveur.arg("saisonDescenteJ").toInt();
  if (serveur.hasArg("saisonPlateauJ")) n.saisonPlateauJ = (uint16_t)serveur.arg("saisonPlateauJ").toInt();
  if (serveur.hasArg("saisonRemonteeJ")) n.saisonRemonteeJ = (uint16_t)serveur.arg("saisonRemonteeJ").toInt();
  if (serveur.hasArg("rapportActif")) n.rapportActif = serveur.arg("rapportActif").toInt() != 0;
  if (serveur.hasArg("rapportHeure")) {
    uint16_t m = 0;
    if (!parseHHMM(serveur.arg("rapportHeure"), m)) {
      serveur.send(400, "text/plain", "Heure du rapport invalide (HH:MM)");
      return;
    }
    n.rapportMinutes = m;
  }
  if (serveur.hasArg("prixKwh")) n.prixKwh = serveur.arg("prixKwh").toFloat();
  if (serveur.hasArg("ledEteinte")) n.ledEteinte = serveur.arg("ledEteinte").toInt() != 0;
  if (serveur.hasArg("ecranNuit")) n.ecranNuit = (uint8_t)serveur.arg("ecranNuit").toInt();
  if (serveur.hasArg("soleilActif")) n.soleilActif = serveur.arg("soleilActif").toInt() != 0;
  if (serveur.hasArg("soleilDecalageMin"))
    n.soleilDecalageMin = (int16_t)serveur.arg("soleilDecalageMin").toInt();
  if (serveur.hasArg("latitude")) n.latitude = serveur.arg("latitude").toFloat();
  if (serveur.hasArg("longitude")) n.longitude = serveur.arg("longitude").toFloat();
  if (serveur.hasArg("zonePrioritaire")) n.zonePrioritaire = (uint8_t)serveur.arg("zonePrioritaire").toInt();
  if (serveur.hasArg("majAuto")) n.majAutoCoupee = serveur.arg("majAuto").toInt() == 0;
  if (serveur.hasArg("majDebut") || serveur.hasArg("majFin")) {
    uint16_t debut = 0, fin = 0;
    if (!parseHHMM(serveur.arg("majDebut"), debut) || !parseHHMM(serveur.arg("majFin"), fin)) {
      serveur.send(400, "text/plain", "Plage de mise a jour invalide (HH:MM et HH:MM)");
      return;
    }
    if (debut == fin) {
      serveur.send(400, "text/plain", "Plage de mise a jour vide : debut et fin identiques");
      return;
    }
    n.majPlageDebut = debut;
    n.majPlageFin = fin;
  }

  char erreur[100];
  if (!Stockage::globauxValides(n, erreur, sizeof erreur)) {
    serveur.send(400, "text/plain", erreur);
    return;
  }

  // Le cyclage saisonnier a besoin d'une date de depart : sans horloge fiable,
  // il n'y a aucun moyen de savoir ou l'on en est dans le cycle.
  if (serveur.hasArg("saisonActive")) {
    const bool actif = serveur.arg("saisonActive").toInt() != 0;
    if (actif && !heureFiable()) {
      serveur.send(409, "text/plain", "Heure inconnue : impossible de dater le debut du cycle saisonnier");
      return;
    }
    if (actif && !n.saisonActive) n.saisonDebutEpoch = (uint32_t)time(nullptr);
    n.saisonActive = actif;
  }
  if (serveur.hasArg("saisonRedemarrer") && serveur.arg("saisonRedemarrer").toInt() != 0) {
    if (!heureFiable()) {
      serveur.send(409, "text/plain", "Heure inconnue");
      return;
    }
    n.saisonDebutEpoch = (uint32_t)time(nullptr);
  }

  Stockage::globaux() = n;
  Stockage::sauverGlobaux();
  appliquerReglagesGlobaux();
  journal("Reglages globaux modifies via l'interface web : %.1f A -> %u zone(s), saison %s", n.courantAlimA,
          ctrl.limiteZones(), n.saisonActive ? "active" : "inactive");
  serveur.send(200, "text/plain", "Enregistre : " + String(ctrl.limiteZones()) + " zone(s) simultanee(s).");
}

void routeHistoryDelete() {
  if (!autorise()) return;
  if (!origineSure()) return;
  Stockage::histEffacer();
  journal("Historique efface via l'interface web");
  serveur.send(200, "text/plain", "Historique efface");
}

void routeRedemarrer() {
  if (!autorise()) return;
  if (!origineSure()) return;
  journal("Redemarrage demande via l'interface web");
  serveur.send(200, "text/plain", "Redemarrage en cours, la page reviendra dans ~15 s.");
  delay(300);
  ESP.restart();
}

// Mise à jour du firmware par le navigateur : un simple envoi de fichier .bin,
// sans espota ni IDE. Le mot de passe OTA ne s'applique pas ici — c'est
// l'authentification de l'interface web qui protège la route, exactement comme
// /api/reseau, qui permet déjà de changer ce mot de passe et de redémarrer.
char g_majErreur[112] = "";
bool g_majAutorisee = false;

// --- signature des images -------------------------------------------------
// Quand une clé publique est compilée (config.h), /api/maj n'accepte qu'une
// image signée par la clé privée correspondante : <firmware><signature DER>
// <2 octets : longueur de la signature><"TERRASIG">, produite par
// outils/signer-firmware.js. Le flux arrive sans qu'on en connaisse la taille :
// on garde les derniers octets en réserve, on écrit et hache le reste au fil de
// l'eau, et c'est à la fin que la réserve révèle la signature.
const size_t RESERVE_SIG = 96;
static_assert(RESERVE_SIG >= MajAuto::REMORQUE_MAX, "la reserve doit contenir la plus longue remorque");
struct VerifSignature {
  bool active = false;
  mbedtls_sha256_context sha;
  uint8_t reserve[RESERVE_SIG];
  size_t nReserve = 0;
} g_sig;

void signatureDebut() {
  g_sig.active = OTA_CLE_PUBLIQUE[0] != '\0';
  g_sig.nReserve = 0;
  if (!g_sig.active) return;
  mbedtls_sha256_init(&g_sig.sha);
  mbedtls_sha256_starts(&g_sig.sha, 0);
}

bool ecrireEtHacher(const uint8_t *b, size_t n) {
  if (n == 0) return true;
  if (g_sig.active) mbedtls_sha256_update(&g_sig.sha, b, n);
  return Update.write((uint8_t *)b, n) == n;
}

// Écrit tout sauf les RESERVE_SIG derniers octets vus jusqu'ici.
bool signatureEcrire(const uint8_t *b, size_t n) {
  if (!g_sig.active) return Update.write((uint8_t *)b, n) == n;
  const size_t total = g_sig.nReserve + n;
  if (total <= RESERVE_SIG) {
    memcpy(g_sig.reserve + g_sig.nReserve, b, n);
    g_sig.nReserve = total;
    return true;
  }
  size_t aVider = total - RESERVE_SIG;
  const size_t depuisReserve = aVider < g_sig.nReserve ? aVider : g_sig.nReserve;
  if (!ecrireEtHacher(g_sig.reserve, depuisReserve)) return false;
  memmove(g_sig.reserve, g_sig.reserve + depuisReserve, g_sig.nReserve - depuisReserve);
  g_sig.nReserve -= depuisReserve;
  aVider -= depuisReserve;
  if (!ecrireEtHacher(b, aVider)) return false;
  memcpy(g_sig.reserve + g_sig.nReserve, b + aVider, n - aVider);
  g_sig.nReserve += n - aVider;
  return true;
}

// Renvoie nullptr si l'image est acceptée (et écrite), sinon la raison du refus.
const char *signatureFin() {
  if (!g_sig.active) return Update.end(true) ? nullptr : Update.errorString();
  const uint8_t *r = g_sig.reserve;
  const size_t n = g_sig.nReserve;
  const char *raison = nullptr;
  const size_t tailleSig = MajAuto::lireRemorque(r, n, &raison);
  if (!tailleSig) {
    Update.abort();
    return raison;
  }
  const size_t remorque = tailleSig + 10;
  if (!ecrireEtHacher(r, n - remorque)) {
    Update.abort();
    return Update.errorString();
  }
  uint8_t empreinte[32];
  mbedtls_sha256_finish(&g_sig.sha, empreinte);
  mbedtls_sha256_free(&g_sig.sha);
  mbedtls_pk_context cle;
  mbedtls_pk_init(&cle);
  const char *verdict = nullptr;
  if (mbedtls_pk_parse_public_key(&cle, (const unsigned char *)OTA_CLE_PUBLIQUE,
                                  strlen(OTA_CLE_PUBLIQUE) + 1) != 0)
    verdict = "cle publique compilee illisible";
  else if (mbedtls_pk_verify(&cle, MBEDTLS_MD_SHA256, empreinte, sizeof empreinte, r + n - remorque,
                             tailleSig) != 0)
    verdict = "signature invalide : image refusee";
  mbedtls_pk_free(&cle);
  if (verdict) {
    Update.abort();
    return verdict;
  }
  return Update.end(true) ? nullptr : Update.errorString();
}

// --- en-tête de l'image : anti-retour (S4) ------------------------------------
// Les premiers octets d'une image disent sa version et son projet
// (version_image.cpp). Ils sont gardés de côté jusqu'à en avoir assez pour
// décider : une version plus ancienne, la même sans « forcer », une image sans
// version ou d'un autre firmware sont refusées avant que le moindre octet
// n'atteigne la flash. La page locale peut tout admettre (case « autoriser le
// retour », cochée par le propriétaire) ; jamais les chemins distants.
struct VerifEntete {
  bool decide;
  bool meme;    // réinstaller la même version (« forcer »)
  bool retour;  // version plus ancienne ou inconnue admise (page locale)
  size_t n;
  uint8_t tampon[MajAuto::TAILLE_ENTETE_IMAGE];
  char version[16];
  char raison[96];
} g_entete;

void imageDebut(bool meme, bool retour) {
  memset(&g_entete, 0, sizeof g_entete);
  g_entete.meme = meme;
  g_entete.retour = retour;
  signatureDebut();
}

// nullptr si tout va bien, sinon la raison du refus (rien n'est alors écrit).
const char *imageEcrire(const uint8_t *b, size_t n) {
  if (!g_entete.decide) {
    const size_t manque = sizeof g_entete.tampon - g_entete.n;
    const size_t k = n < manque ? n : manque;
    memcpy(g_entete.tampon + g_entete.n, b, k);
    g_entete.n += k;
    b += k;
    n -= k;
    if (g_entete.n < sizeof g_entete.tampon) return nullptr;  // pas encore de quoi décider
    char projet[33];
    const bool image = MajAuto::lireEnteteImage(g_entete.tampon, g_entete.n, g_entete.version,
                                                sizeof g_entete.version, projet, sizeof projet);
    if (!image && !g_entete.retour) return "pas une image de firmware ESP32 : refusee";
    if (!MajAuto::imageAcceptable(g_entete.version, projet, FW_VERSION, g_entete.meme, g_entete.retour,
                                  g_entete.raison, sizeof g_entete.raison))
      return g_entete.raison;
    g_entete.decide = true;
    if (!signatureEcrire(g_entete.tampon, g_entete.n)) return Update.errorString();
  }
  if (n && !signatureEcrire(b, n)) return Update.errorString();
  return nullptr;
}

// Fin du flux : signature (si une clé est compilée), puis validation de l'image.
const char *imageFin() {
  if (!g_entete.decide) {
    Update.abort();
    return "image trop courte";
  }
  return signatureFin();
}

void routeMajFin() {
  if (!g_majAutorisee) {
    serveur.sendHeader("WWW-Authenticate", "Basic realm=\"Terrarium\"");
    serveur.send(401, "text/plain", g_majErreur[0] ? g_majErreur : "Authentification requise");
    return;
  }
  if (Update.hasError() || g_majErreur[0]) {
    regimeMaj(REGIME_NORMAL);
    journal("Mise a jour par le navigateur en echec : %s", g_majErreur[0] ? g_majErreur : "ecriture refusee");
    serveur.send(500, "text/plain",
                 String("Mise a jour refusee : ") + (g_majErreur[0] ? g_majErreur : "ecriture refusee"));
    return;
  }
  journal("Mise a jour par le navigateur ecrite (%s), redemarrage",
          g_entete.version[0] ? g_entete.version : "version inconnue");
  serveur.send(200, "text/plain", "Mise a jour ecrite. Redemarrage, la page reviendra dans ~20 s.");
  delay(400);
  ESP.restart();
}

void routeMajFragment() {
  HTTPUpload &u = serveur.upload();

  if (u.status == UPLOAD_FILE_START) {
    g_majAutorisee = false;
    g_majErreur[0] = '\0';
    const VerdictAuth v = verdictAuth();
    if (v == AUTH_EN_PAUSE) {
      snprintf(g_majErreur, sizeof g_majErreur, "Trop de tentatives");
      return;
    }
    if (v != AUTH_OK) {
      snprintf(g_majErreur, sizeof g_majErreur, "Authentification requise");
      return;
    }
    if (!serveur.hasHeader("X-Terrarium")) {
      snprintf(g_majErreur, sizeof g_majErreur, "Entete X-Terrarium manquant");
      return;
    }
    g_majAutorisee = true;

    // La régulation continue pendant la réception : un tour par bloc reçu
    // (REGIME_FLUX, voir exotic-world.ino).
    regimeMaj(REGIME_FLUX);
    journal("Mise a jour par le navigateur : reception de %s", u.filename.c_str());
    if (!Update.begin(UPDATE_SIZE_UNKNOWN)) {
      snprintf(g_majErreur, sizeof g_majErreur, "%s", Update.errorString());
      regimeMaj(REGIME_NORMAL);
    }
    // ?retour=1 : case « autoriser une version plus ancienne » de la page.
    imageDebut(serveur.arg("forcer") == "1", serveur.arg("retour") == "1");
    return;
  }

  // Le serveur lit tout le corps de la requête avant de rendre la main à la
  // boucle, même refusé dès le premier bloc : chaque bloc fait un tour de
  // régulation et nourrit le chien de garde.
  if (u.status == UPLOAD_FILE_WRITE) tourPendantMaj();
  // Envoi coupé en route, refusé ou non : routeMajFin ne sera pas appelée,
  // tout se rétablit ici (sinon la mise à jour resterait « en cours »).
  if (u.status == UPLOAD_FILE_ABORTED) {
    if (!g_majAutorisee) return;
    Update.abort();
    if (!g_majErreur[0]) snprintf(g_majErreur, sizeof g_majErreur, "Envoi interrompu");
    regimeMaj(REGIME_NORMAL);
    journal("Mise a jour par le navigateur interrompue : %s", g_majErreur);
    return;
  }
  if (!g_majAutorisee || g_majErreur[0]) return;

  if (u.status == UPLOAD_FILE_WRITE) {
    const char *refus = imageEcrire(u.buf, u.currentSize);
    if (refus) {
      snprintf(g_majErreur, sizeof g_majErreur, "%s", refus);
      Update.abort();
    }
  } else if (u.status == UPLOAD_FILE_END) {
    // Vérification de l'image entière, puis redémarrage : rien ne rend plus la
    // main à la boucle, chauffage coupé (rétabli par routeMajFin en cas de refus).
    regimeMaj(REGIME_COUPE);
    const char *refus = imageFin();
    if (refus) snprintf(g_majErreur, sizeof g_majErreur, "%s", refus);
  }
}

// Le coredump complet (format ELF) : à charger dans esp-coredump ou à joindre
// à un rapport de bogue. Lu directement dans la partition, par morceaux.
void routeCoredumpGet() {
  if (!autorise()) return;
#if AVEC_COREDUMP
  size_t adresse = 0, taille = 0;
  if (esp_core_dump_image_check() != ESP_OK || esp_core_dump_image_get(&adresse, &taille) != ESP_OK ||
      taille == 0) {
    serveur.send(404, "text/plain", "Aucun coredump en flash");
    return;
  }
  const esp_partition_t *part = esp_partition_find_first(ESP_PARTITION_TYPE_DATA,
                                                         ESP_PARTITION_SUBTYPE_DATA_COREDUMP, NULL);
  if (!part) {
    serveur.send(500, "text/plain", "Partition coredump absente");
    return;
  }
  serveur.setContentLength(taille);
  serveur.sendHeader("Content-Disposition", "attachment; filename=coredump.elf");
  serveur.send(200, "application/octet-stream", "");
  uint8_t bloc[512];
  for (size_t lu = 0; lu < taille; lu += sizeof bloc) {
    const size_t n = (taille - lu < sizeof bloc) ? taille - lu : sizeof bloc;
    if (esp_partition_read(part, lu, bloc, n) != ESP_OK) break;
    serveur.client().write(bloc, n);
    esp_task_wdt_reset();
  }
#else
  serveur.send(404, "text/plain", "Coredump non disponible sur cette compilation");
#endif
}

void routeCoredumpDelete() {
  if (!autorise()) return;
  if (!origineSure()) return;
#if AVEC_COREDUMP
  esp_core_dump_image_erase();
  journal("Coredump efface via l'interface web");
  serveur.send(200, "text/plain", "Coredump efface");
#else
  serveur.send(404, "text/plain", "Coredump non disponible");
#endif
}

void routeMaintenance() {
  if (!autorise()) return;
  if (!origineSure()) return;
  const uint16_t minutes = serveur.hasArg("minutes") ? (uint16_t)serveur.arg("minutes").toInt()
                                                     : Stockage::globaux().maintenanceMin;
  if (minutes > 240) {
    serveur.send(400, "text/plain", "Duree limitee a 240 min");
    return;
  }
  ctrl.maintenance(millis(), minutes);
  serveur.send(200, "text/plain", minutes ? "Chauffage coupe temporairement" : "Maintenance annulee");
}

void routeConfig() {
  if (!autorise()) return;
  if (!origineSure()) return;
  const int z = serveur.arg("z").toInt();
  if (z < 0 || z >= (int)NB_ZONES) {
    serveur.send(400, "text/plain", "Zone invalide");
    return;
  }

  ReglagesZone n = ctrl.cfg[z];
  if (serveur.hasArg("nom") && serveur.arg("nom").length() > 0)
    snprintf(n.nom, sizeof n.nom, "%s", serveur.arg("nom").c_str());
  if (serveur.hasArg("jour")) n.consigneJour = serveur.arg("jour").toFloat();
  if (serveur.hasArg("nuit")) n.consigneNuit = serveur.arg("nuit").toFloat();
  if (serveur.hasArg("bande")) n.bande = serveur.arg("bande").toFloat();
  if (serveur.hasArg("ki")) n.ki = serveur.arg("ki").toFloat();
  if (serveur.hasArg("max")) n.tempMax = serveur.arg("max").toFloat();
  if (serveur.hasArg("offset")) n.offset = serveur.arg("offset").toFloat();
  if (serveur.hasArg("rampe")) n.rampeMinutes = (uint16_t)serveur.arg("rampe").toInt();
  if (serveur.hasArg("inefficaceMin")) n.inefficaceMinutes = (uint16_t)serveur.arg("inefficaceMin").toInt();
  if (serveur.hasArg("inefficaceDelta")) n.inefficaceDelta = serveur.arg("inefficaceDelta").toFloat();
  if (serveur.hasArg("deriveSeuil")) n.deriveSeuil = serveur.arg("deriveSeuil").toFloat();
  if (serveur.hasArg("deriveMin")) n.deriveMinutes = (uint16_t)serveur.arg("deriveMin").toInt();
  if (serveur.hasArg("chuteSeuil")) n.chuteSeuil = serveur.arg("chuteSeuil").toFloat();
  if (serveur.hasArg("chuteSecondes")) n.chuteSecondes = (uint16_t)serveur.arg("chuteSecondes").toInt();
  if (serveur.hasArg("debutJour") && !parseHHMM(serveur.arg("debutJour"), n.debutJour)) {
    serveur.send(400, "text/plain", "Debut de jour invalide (HH:MM)");
    return;
  }
  if (serveur.hasArg("debutNuit") && !parseHHMM(serveur.arg("debutNuit"), n.debutNuit)) {
    serveur.send(400, "text/plain", "Debut de nuit invalide (HH:MM)");
    return;
  }

  // Mêmes règles que partout ailleurs : la validation vit dans le cœur de
  // régulation, pas dupliquée dans chaque interface.
  char erreur[100];
  if (!reglagesValides(n, erreur, sizeof erreur)) {
    serveur.send(400, "text/plain", erreur);
    return;
  }

  ctrl.cfg[z] = n;
  Stockage::sauverZone((uint8_t)z, n);
  journal("Reglages zone %d modifies via l'interface web", z + 1);
  serveur.send(200, "text/plain", "Reglages enregistres");
}

// Accès support : le propriétaire le ferme aussi depuis la page locale, sans
// l'application (la session se rouvre depuis l'application seulement).
void routeServiceFermer() {
  if (!autorise()) return;
  if (!origineSure()) return;
  const bool etait = Stockage::service().cle[0] != '\0';
  memset(&Stockage::service(), 0, sizeof(Protocole::SessionService));
  Stockage::sauverService();
  g_santeAPublier = true;
  if (etait) journal("Acces support ferme depuis l'interface locale");
  serveur.send(200, "text/plain", etait ? "Acces support ferme" : "Aucun acces support ouvert");
}

void routeReset() {
  if (!autorise()) return;
  if (!origineSure()) return;
  ctrl.leverDefauts(millis());
  uint8_t d[NB_ZONES] = { DEF_AUCUN, DEF_AUCUN };
  Stockage::sauverDefauts(d);
  journal("Defauts leves via l'interface web");
  serveur.send(200, "text/plain", "Defauts leves");
}

void routeAutotune() {
  if (!autorise()) return;
  if (!origineSure()) return;
  const int z = serveur.arg("z").toInt();
  char erreur[80] = "";
  if (z < 0 || z >= (int)NB_ZONES) {
    serveur.send(400, "text/plain", "Zone invalide");
    return;
  }
  if (!ctrl.lancerAutotune((uint8_t)z, millis(), erreur, sizeof erreur)) {
    serveur.send(409, "text/plain", erreur);
    return;
  }
  serveur.send(200, "text/plain", "Autotune lance : la zone va osciller volontairement pendant ~1 h.");
}

void routeAutotuneStop() {
  if (!autorise()) return;
  if (!origineSure()) return;
  const int z = serveur.arg("z").toInt();
  if (z < 0 || z >= (int)NB_ZONES) {
    serveur.send(400, "text/plain", "Zone invalide");
    return;
  }
  ctrl.arreterAutotune((uint8_t)z);
  serveur.send(200, "text/plain", "Autotune interrompu, regulation normale reprise.");
}

void routeSondesGet() {
  if (!autorise()) return;
  // « Scanner » relit vraiment le bus : une sonde branchée depuis le démarrage
  // n'apparaissait pas avant un redémarrage.
  if (serveur.hasArg("relire")) Sondes::rescanner();
  serveur.send(200, "application/json", Sondes::inventaireJson());
}

void routeSondesPost() {
  if (!autorise()) return;
  if (!origineSure()) return;
  uint8_t rom[8];
  const int z = serveur.arg("z").toInt();
  if (z < 0 || z >= (int)NB_ZONES || !texteEnRom(serveur.arg("rom"), rom)) {
    serveur.send(400, "text/plain", "Parametres invalides");
    return;
  }
  // Une sonde n'est jamais liée à deux zones, et seulement si elle est là.
  char message[140];
  const bool ok = Sondes::lierRom(rom, (uint8_t)z, message, sizeof message);
  serveur.send(ok ? 200 : 409, "text/plain", message);
}

void routeIdentifierPost() {
  if (!autorise()) return;
  if (!origineSure()) return;
  const int z = serveur.arg("z").toInt();
  char message[140];
  if (z < 0 || z >= (int)NB_ZONES) {
    serveur.send(400, "text/plain", "Zone invalide");
    return;
  }
  const bool ok = Sondes::lancerIdentification((uint8_t)z, message, sizeof message);
  serveur.send(ok ? 200 : 409, "text/plain", message);
}

void routeRapportGet() {
  if (!autorise()) return;
  serveur.send(200, "text/plain; charset=utf-8", Taches::rapport());
}

void routeRapportPost() {
  if (!autorise()) return;
  if (!origineSure()) return;
  Taches::envoyerRapport();
  serveur.send(200, "text/plain", "Rapport envoye vers les alertes (et le sujet MQTT « rapport »)");
}

void routeJoursGet() {
  if (!autorise()) return;
  const uint16_t n = serveur.hasArg("n") ? (uint16_t)serveur.arg("n").toInt() : 31;
  serveur.send(200, "application/json", Taches::joursJson(n > Stockage::JOURS_MAX ? Stockage::JOURS_MAX : n));
}

void routeEssaiPost() {
  if (!autorise()) return;
  if (!origineSure()) return;
  const int z = serveur.arg("z").toInt();
  char message[160];
  if (z < 0 || z >= (int)NB_ZONES) {
    serveur.send(400, "text/plain", "Zone invalide");
    return;
  }
  const bool ok = Essai::lancer((uint8_t)z, message, sizeof message);
  serveur.send(ok ? 200 : 409, "text/plain", message);
}

void routeEssaiGet() {
  if (!autorise()) return;
  String j = "{\"zone\":" + String(Essai::zoneEnCours() + 1) + ",\"restantS\":" + String(Essai::restantS());
  char echappe[400];
  formatEchapperJson(Essai::dernierResultat(), echappe, sizeof echappe);
  j += ",\"resultat\":\"" + String(echappe) + "\"";
  char bilan[180];
  Essai::corpsBilan(bilan, sizeof bilan);
  if (bilan[0]) j += "," + String(bilan);
  j += "}";
  serveur.send(200, "application/json", j);
}

void routeEssaiDelete() {
  if (!autorise()) return;
  if (!origineSure()) return;
  Essai::annuler();
  serveur.send(200, "text/plain", "Essai arrete");
}

void routeCalibrerPost() {
  if (!autorise()) return;
  if (!origineSure()) return;
  char message[160];
  const bool ok = Essai::calibrer(message, sizeof message);
  serveur.send(ok ? 200 : 409, "text/plain", message);
}

void routeSauvegardeGet() {
  if (!autorise()) return;
  serveur.sendHeader("Content-Disposition", "attachment; filename=\"" + g_id + "-sauvegarde.json\"");
  serveur.send(200, "application/json", Sauvegarde::json());
}

void routeSauvegardePost() {
  if (!autorise()) return;
  if (!origineSure()) return;
  const String corps = serveur.arg("plain");
  char message[200];
  const bool ok = Sauvegarde::restaurer(corps.c_str(), corps.length(), message, sizeof message);
  serveur.send(ok ? 200 : 400, "text/plain", message);
}

void routeIdentifierDelete() {
  if (!autorise()) return;
  if (!origineSure()) return;
  Sondes::annulerIdentification();
  serveur.send(200, "text/plain", "Identification annulee");
}

void routeReseauGet() {
  if (!autorise()) return;
  const ReglagesReseau &r = Stockage::reseau();
  String j = "{";
  j += "\"ssid\":\"" + echapperJson(r.ssid) + "\"";
  j += ",\"ssid2\":\"" + echapperJson(r.ssid2) + "\"";
  j += ",\"webUtilisateur\":\"" + echapperJson(r.webUtilisateur) + "\"";
  j += ",\"urlAlertes\":\"" + echapperJson(r.urlAlertes) + "\"";
  j += ",\"urlHeartbeat\":\"" + echapperJson(r.urlHeartbeat) + "\"";
  j += ",\"heartbeatMinutes\":" + String(r.heartbeatMinutes);
  j += ",\"mqttHote\":\"" + echapperJson(r.mqttHote) + "\"";
  j += ",\"mqttPort\":" + String(r.mqttPort);
  j += ",\"mqttPrefixe\":\"" + echapperJson(r.mqttPrefixe) + "\"";
  j += ",\"mqttUtilisateur\":\"" + echapperJson(r.mqttUtilisateur) + "\"";
  j += ",\"decouverteHA\":" + String(r.decouverteHA ? "true" : "false");
  j += ",\"mqttTls\":" + String(r.mqttTls ? "true" : "false");
  j += ",\"verifierTls\":" + String(r.verifierTls ? "true" : "false");
  j += ",\"jeton\":\"" + echapperJson(r.jeton) + "\"";
  j += ",\"appareil\":\"" + g_id + "\"";
  // Le jeton d'alerte est un secret : on ne dit que s'il est renseigné.
  j += ",\"alerteJetonDefini\":" + String(r.alerteJeton[0] ? "true" : "false");
  j += ",\"otaProtegee\":" + String(r.otaMotDePasse[0] ? "true" : "false");
  j += ",\"otaActive\":" + String(g_otaLancee ? "true" : "false");
  j += ",\"fuseau\":\"" + echapperJson(r.fuseau) + "\"";
  j += ",\"ntp\":\"" + echapperJson(r.ntp) + "\"";
  j += ",\"formatAlertes\":" + String(r.formatAlertes);
  j += ",\"signatureOta\":" + String(OTA_CLE_PUBLIQUE[0] ? "true" : "false");
  j += ",\"hote\":\"" + g_id + ".local\"";
  j += ",\"ssidPointAcces\":\"" + ssidPointAcces() + "\"";
  j += ",\"majModele\":" + String(MAJ_URL_MODELE[0] ? "true" : "false") + "}";
  serveur.send(200, "application/json", j);
}

void routeReseauPost() {
  if (!autorise()) return;
  if (!origineSure()) return;
  ReglagesReseau &r = Stockage::reseau();
// Le parametre s'appelle `cle` et non `arg` : `arg` serait aussi substitue
// dans `serveur.arg(...)`, ce qui casse la macro.
#define TXT(cle, champ) \
  if (serveur.hasArg(cle)) snprintf(r.champ, sizeof r.champ, "%s", serveur.arg(cle).c_str())
// Les mots de passe vides signifient « inchangé » : sans cette règle,
// enregistrer le formulaire effacerait des secrets qu'il n'affiche pas.
#define SECRET(cle, champ)                                  \
  if (serveur.hasArg(cle) && serveur.arg(cle).length() > 0) \
  snprintf(r.champ, sizeof r.champ, "%s", serveur.arg(cle).c_str())
  TXT("ssid", ssid);
  SECRET("wifiPass", motDePasse);
  TXT("ssid2", ssid2);
  SECRET("wifiPass2", motDePasse2);
  if (serveur.hasArg("ssid2") && serveur.arg("ssid2").length() == 0) r.motDePasse2[0] = '\0';
  // L'utilisateur ne se vide plus (ce serait rouvrir l'accès libre, S2) et ne
  // change qu'avec un nouveau mot de passe : l'empreinte porte sur les deux.
  const bool nouveauMdp = serveur.hasArg("webPass") && serveur.arg("webPass").length() > 0;
  if (serveur.hasArg("webUser") && serveur.arg("webUser").length() > 0 &&
      (nouveauMdp || serveur.arg("webUser") == r.webUtilisateur))
    snprintf(r.webUtilisateur, sizeof r.webUtilisateur, "%s", serveur.arg("webUser").c_str());
  if (nouveauMdp) {
    const String u = serveur.hasArg("webUser") && serveur.arg("webUser").length() ? serveur.arg("webUser")
                                                                                  : String(r.webUtilisateur);
    snprintf(r.webHachage, sizeof r.webHachage, "%s", hacher(u + ":" + serveur.arg("webPass")).c_str());
  }
  SECRET("otaPass", otaMotDePasse);
  if (serveur.hasArg("apPass") && serveur.arg("apPass").length() >= 8)
    snprintf(r.apMotDePasse, sizeof r.apMotDePasse, "%s", serveur.arg("apPass").c_str());
  TXT("urlAlertes", urlAlertes);
  TXT("urlHeartbeat", urlHeartbeat);
  TXT("mqttHote", mqttHote);
  TXT("mqttPrefixe", mqttPrefixe);
  TXT("mqttUser", mqttUtilisateur);
  SECRET("mqttPass", mqttMotDePasse);
  SECRET("alerteJeton", alerteJeton);
  TXT("fuseau", fuseau);
  TXT("ntp", ntp);
#undef TXT
#undef SECRET
  // Les champs secrets se contentent d'ignorer une saisie vide, sinon le
  // formulaire les effacerait à chaque enregistrement. Il faut donc un geste
  // explicite pour en retirer un.
  if (serveur.hasArg("alerteJetonVide") && serveur.arg("alerteJetonVide").toInt() != 0)
    r.alerteJeton[0] = '\0';
  if (serveur.hasArg("mqttPort")) r.mqttPort = (uint16_t)serveur.arg("mqttPort").toInt();
  if (serveur.hasArg("heartbeatMin")) r.heartbeatMinutes = (uint16_t)serveur.arg("heartbeatMin").toInt();
  if (serveur.hasArg("ha")) r.decouverteHA = serveur.arg("ha").toInt() != 0;
  if (serveur.hasArg("mqttTls")) r.mqttTls = serveur.arg("mqttTls").toInt() != 0;
  if (serveur.hasArg("verifierTls")) r.verifierTls = serveur.arg("verifierTls").toInt() != 0;
  if (serveur.hasArg("formatAlertes"))
    r.formatAlertes = serveur.arg("formatAlertes").toInt() == ALERTES_TEXTE ? ALERTES_TEXTE : ALERTES_JSON;
  if (r.mqttPort == 0) r.mqttPort = 1883;
  if (r.heartbeatMinutes == 0 || r.heartbeatMinutes > 1440) r.heartbeatMinutes = 5;
  r.mqttActif = r.mqttHote[0] != '\0';
  if (r.mqttPrefixe[0] == '\0') snprintf(r.mqttPrefixe, sizeof r.mqttPrefixe, "terrarium");

  Stockage::sauverReseau();
  journal("Reglages reseau modifies, redemarrage demande");
  serveur.send(200, "text/plain", "Enregistre. Redemarrage dans 2 s.");
  delay(300);
  ESP.restart();
}

void routeJournalGet() {
  if (!autorise()) return;
  serveur.send(200, "text/plain; charset=utf-8", Stockage::journalQueue(12000));
}

void routeJournalDelete() {
  if (!autorise()) return;
  if (!origineSure()) return;
  Stockage::journalEffacer();
  journal("Journal efface");
  serveur.send(200, "text/plain", "Journal efface");
}

// Prometheus : exposition brute, volontairement sans authentification pour
// rester scrapable, et sans aucune donnée sensible.
void routeMetrics() {
  String m;
  m.reserve(1100);
  m += "# HELP terrarium_temperature_celsius Temperature mesuree\n# TYPE terrarium_temperature_celsius "
       "gauge\n";
  for (uint8_t z = 0; z < NB_ZONES; z++)
    if (!isnan(ctrl.zone[z].temperature))
      m += "terrarium_temperature_celsius{zone=\"" + String(z + 1) + "\"} " +
           String(ctrl.zone[z].temperature, 2) + "\n";
  m += "# TYPE terrarium_consigne_celsius gauge\n";
  for (uint8_t z = 0; z < NB_ZONES; z++)
    if (!isnan(ctrl.zone[z].consigneEff))
      m += "terrarium_consigne_celsius{zone=\"" + String(z + 1) + "\"} " +
           String(ctrl.zone[z].consigneEff, 2) + "\n";
  m += "# TYPE terrarium_demande_ratio gauge\n";
  for (uint8_t z = 0; z < NB_ZONES; z++)
    m += "terrarium_demande_ratio{zone=\"" + String(z + 1) + "\"} " + String(ctrl.zone[z].demande, 3) + "\n";
  m += "# TYPE terrarium_charge_ratio gauge\n";
  for (uint8_t z = 0; z < NB_ZONES; z++)
    m += "terrarium_charge_ratio{zone=\"" + String(z + 1) + "\"} " + String(ctrl.duty(z) / 100.0f, 3) + "\n";
  m += "# TYPE terrarium_defaut gauge\n";
  for (uint8_t z = 0; z < NB_ZONES; z++)
    m += "terrarium_defaut{zone=\"" + String(z + 1) + "\"} " + String((int)ctrl.zone[z].defaut) + "\n";
  m += "# TYPE terrarium_tapis_actif gauge\nterrarium_tapis_actif " + String(ctrl.tapisActif()) + "\n";
  m += "# TYPE terrarium_energie_kwh counter\n";
  for (uint8_t z = 0; z < NB_ZONES; z++)
    m += "terrarium_energie_kwh{zone=\"" + String(z + 1) + "\"} " +
         String(secondesChauffeTotales(z) / 3600.0f * Stockage::globaux().puissanceTapisW / 1000.0f, 4) +
         "\n";
  m += "# TYPE terrarium_info gauge\nterrarium_info{version=\"" FW_VERSION "\"} 1\n";
  m += "# TYPE terrarium_uptime_seconds counter\nterrarium_uptime_seconds " + String(marcheS()) + "\n";
  m += "# TYPE terrarium_heap_libre_octets gauge\nterrarium_heap_libre_octets " + String(ESP.getFreeHeap()) +
       "\n";
  serveur.send(200, "text/plain; version=0.0.4", m);
}

// --------------------------- MQTT ------------------------------------------
String sujetBase() { return String(Stockage::reseau().mqttPrefixe) + "/" + g_id; }

// --------------------------- mise à jour tirée depuis une URL ----------------
// L'action « maj » du canal de commande (ou la console, ou /api/maj-distante)
// fait télécharger une image par le socle lui-même : HTTPS avec le magasin
// d'autorités du paquet ESP32, redirections de GitHub suivies, signature
// vérifiée si une clé est compilée, puis redémarrage sur la nouvelle image —
// qui ne sera validée qu'après OTA_VALIDATION_MS (retour arrière sinon). C'est
// ce qui permet de mettre à jour un parc entier depuis l'application, socle par
// socle, sans câble ni réseau local.

void publierMaj(const char *etat, int pct, const char *detail) {
  if (!mqtt.connected()) return;
  String j = "{\"etat\":\"" + String(etat) + "\"";
  if (pct >= 0) j += ",\"pct\":" + String(pct);
  if (detail && detail[0]) j += ",\"detail\":\"" + echapperJson(detail) + "\"";
  j += ",\"version\":\"" FW_VERSION "\"}";
  mqtt.publish((sujetBase() + "/maj").c_str(), j.c_str());
  mqtt.loop();
}

// Un jeton d'appairage volé ne doit pas suffire à faire charger un firmware
// hébergé n'importe où : l'URL demandée doit commencer par un préfixe de
// MAJ_ORIGINES_AUTORISEES, et chaque redirection par un de MAJ_HOTES_AUTORISES.
bool hoteAutorise(const String &url, const char *liste) {
  while (*liste) {
    const char *fin = strchr(liste, ',');
    const size_t n = fin ? (size_t)(fin - liste) : strlen(liste);
    if (n && url.length() >= n && strncmp(url.c_str(), liste, n) == 0) return true;
    if (!fin) break;
    liste = fin + 1;
  }
  return false;
}

void noterMaj(uint8_t etape, const char *version, const char *detail) {
  EtatMaj &m = Stockage::etatMaj();
  m.etape = etape;
  snprintf(m.version, sizeof m.version, "%s", version);
  snprintf(m.detail, sizeof m.detail, "%s", detail);
  Stockage::sauverEtatMaj();
}

// Ouvre une URL https des releases du dépôt : magasin d'autorités du paquet
// ESP32 (si la vérification TLS est active), redirections suivies à la main et
// seulement vers MAJ_HOTES_AUTORISES (cinq au plus) — HTTPClient irait
// n'importe où. Chaque saut tient sous le chien de garde (WDT_SECONDES), nourri
// avant lui : connexion 4 s + négociation 5 s + réponse 4 s, comme les alertes.
// true : réponse 200, prête à lire dans `http` ; sinon `erreur` dit pourquoi.
bool ouvrirRelease(HTTPClient &http, WiFiClientSecure &securise, const String &url, char *erreur,
                   size_t taille) {
  if (Stockage::reseau().verifierTls)
    securise.setCACertBundle(rootca_crt_bundle_start,
                             (size_t)(rootca_crt_bundle_end - rootca_crt_bundle_start));
  else
    securise.setInsecure();
  // La négociation attendait jusqu'à 120 s par défaut avec le cœur 3.x.
  securise.setHandshakeTimeout(5);
  http.setConnectTimeout(4000);
  http.setTimeout(4000);
  http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
  const char *entetesSuivis[] = { "Location" };
  http.collectHeaders(entetesSuivis, 1);
  http.setUserAgent("terrarium/" FW_VERSION);
  String courante = url;
  int code = 0;
  for (uint8_t saut = 0;; saut++) {
    if (!http.begin(securise, courante)) {
      snprintf(erreur, taille, "URL illisible");
      return false;
    }
    {
      AttenteReseau attente(Traces::MAJ_AUTO);
      code = http.GET();
    }
    const bool redirection = code == HTTP_CODE_MOVED_PERMANENTLY || code == HTTP_CODE_FOUND ||
                             code == HTTP_CODE_SEE_OTHER || code == HTTP_CODE_TEMPORARY_REDIRECT ||
                             code == HTTP_CODE_PERMANENT_REDIRECT;
    if (!redirection) break;
    const String suivante = http.header("Location");
    http.end();
    if (saut >= 5) {
      snprintf(erreur, taille, "trop de redirections");
      return false;
    }
    if (!suivante.startsWith("https://") || !hoteAutorise(suivante, MAJ_HOTES_AUTORISES)) {
      snprintf(erreur, taille, "redirection hors des hotes autorises");
      return false;
    }
    courante = suivante;
  }
  if (code != HTTP_CODE_OK) {
    http.end();
    snprintf(erreur, taille, "HTTP %d", code);
    return false;
  }
  return true;
}

// Télécharge et écrit une image. Bloquant (quelques dizaines de secondes) : la
// boucle principale ne reprend qu'en cas de refus, l'appareil redémarre sinon.
// Le chauffage n'est coupé que pendant la connexion et la vérification finale,
// qui ne rendent pas la main ; pendant le flux, chaque bloc reçu fait un tour
// de régulation (voir regimeMaj). false et `erreur` renseignée en cas de refus.
// `forcer` admet la même version ; jamais une plus ancienne (en-tête lu avant
// toute écriture).
bool majDepuisUrl(const String &url, bool forcer, char *erreur, size_t taille) {
  erreur[0] = '\0';
  if (!g_connecte || g_ap) {
    snprintf(erreur, taille, "hors ligne");
    return false;
  }
  if (otaEnCours) {
    snprintf(erreur, taille, "mise a jour deja en cours");
    return false;
  }
  if (!url.startsWith("https://")) {
    snprintf(erreur, taille, "URL https exigee");
    return false;
  }
  if (!hoteAutorise(url, MAJ_ORIGINES_AUTORISEES)) {
    snprintf(erreur, taille, "hote non autorise (MAJ_ORIGINES_AUTORISEES)");
    return false;
  }

  WiFiClientSecure securise;
  HTTPClient http;
  journal("Mise a jour distante : %s", url.c_str());
  publierMaj("telechargement", 0, nullptr);
  // Négociation TLS et redirections : quelques secondes sans rendre la main.
  regimeMaj(REGIME_COUPE);
  mouchard(Traces::MAJ);
  const bool ouverte = ouvrirRelease(http, securise, url, erreur, taille);
  mouchard(Traces::MAJ);
  if (!ouverte) {
    regimeMaj(REGIME_NORMAL);
    return false;
  }
  const int longueur = http.getSize();  // -1 si le serveur ne la donne pas

  if (!Update.begin(longueur > 0 ? (size_t)longueur : UPDATE_SIZE_UNKNOWN)) {
    snprintf(erreur, taille, "%s", Update.errorString());
    http.end();
    regimeMaj(REGIME_NORMAL);
    return false;
  }
  imageDebut(forcer, false);
  regimeMaj(REGIME_FLUX);

  WiFiClient *flux = http.getStreamPtr();
  uint8_t tampon[2048];
  size_t recu = 0;
  int dernierDizaine = -1;
  uint32_t dernierOctet = millis();
  while (http.connected() && (longueur < 0 || recu < (size_t)longueur)) {
    tourPendantMaj();  // y compris en attendant les octets
    const size_t dispo = flux->available();
    if (!dispo) {
      if (millis() - dernierOctet > 15000) {
        snprintf(erreur, taille, "telechargement interrompu");
        break;
      }
      delay(5);
      continue;
    }
    const size_t n = flux->readBytes(tampon, dispo < sizeof tampon ? dispo : sizeof tampon);
    if (!n) continue;
    dernierOctet = millis();
    const char *refus = imageEcrire(tampon, n);
    if (refus) {
      snprintf(erreur, taille, "%s", refus);
      break;
    }
    recu += n;
    if (longueur > 0) {
      const int dizaine = (int)(recu * 10 / (size_t)longueur);
      if (dizaine != dernierDizaine) {
        dernierDizaine = dizaine;
        publierMaj("telechargement", dizaine * 10, nullptr);
      }
    }
  }
  http.end();

  if (erreur[0]) {
    Update.abort();
    regimeMaj(REGIME_NORMAL);
    return false;
  }
  if (longueur > 0 && recu != (size_t)longueur) {
    Update.abort();
    regimeMaj(REGIME_NORMAL);
    snprintf(erreur, taille, "image incomplete (%u/%d octets)", (unsigned)recu, longueur);
    return false;
  }
  // Vérification de la signature et de l'image entière (une à deux secondes),
  // puis redémarrage chez l'appelant : chauffage coupé dès maintenant.
  regimeMaj(REGIME_COUPE);
  const char *refus = imageFin();
  if (refus) {
    regimeMaj(REGIME_NORMAL);
    snprintf(erreur, taille, "%s", refus);
    return false;
  }
  journal("Mise a jour distante ecrite (%s, %u octets), redemarrage", g_entete.version, (unsigned)recu);
  return true;
}

// Point d'entrée commun aux trois chemins (commande MQTT, console, route HTTP).
// Ne revient que si la mise à jour est refusée : sinon l'appareil redémarre.
void lancerMaj(const String &urlOuVersion, bool forcer, char *erreur, size_t taille) {
  String url = urlOuVersion;
  String version = "";
  if (!url.startsWith("https://")) {
    version = url;
    if (!MajAuto::versionValide(version.c_str())) {
      snprintf(erreur, taille, "url https ou version X.Y.Z attendue");
      return;
    }
    if (!MAJ_URL_MODELE[0]) {
      snprintf(erreur, taille, "aucun modele d'URL compile (MAJ_URL_MODELE)");
      return;
    }
    char b[240];
    // Socle exigeant des images signées : l'asset .signe.bin de la release.
    snprintf(b, sizeof b, OTA_CLE_PUBLIQUE[0] ? MAJ_URL_MODELE_SIGNE : MAJ_URL_MODELE, version.c_str(),
             version.c_str());
    url = b;
  }
  // Anti-retour avant de télécharger quoi que ce soit ; l'en-tête de l'image
  // tranche ensuite, avant toute écriture.
  if (!MajAuto::cibleAcceptable(url.c_str(), version.c_str(), FW_VERSION, forcer, erreur, taille)) {
    journal("Mise a jour refusee : %s", erreur);
    return;
  }
  noterMaj(MAJ_EN_VALIDATION, version.length() ? version.c_str() : "?", "telechargement en cours");
  if (!majDepuisUrl(url, forcer, erreur, taille)) {
    noterMaj(MAJ_ECHEC, version.length() ? version.c_str() : "?", erreur);
    journal("Mise a jour distante refusee : %s", erreur);
    publierMaj("erreur", -1, erreur);
    return;
  }
  noterMaj(MAJ_EN_VALIDATION, version.length() ? version.c_str() : "?", "image ecrite, redemarrage");
  publierMaj("redemarrage", 100, nullptr);
  delay(300);
  ESP.restart();
}

void routeMajDistante() {
  if (!autorise()) return;
  if (!origineSure()) return;
  const String cible = serveur.hasArg("url") ? serveur.arg("url") : serveur.arg("version");
  if (!cible.length()) {
    serveur.send(400, "text/plain", "Parametre url ou version attendu");
    return;
  }
  // La réponse part avant le téléchargement, qui bloque jusqu'au redémarrage ;
  // un refus se lit ensuite dans /api/status (sante.maj).
  serveur.send(200, "text/plain",
               "Telechargement lance. Si tout va bien, la page revient dans ~1 min ; sinon, l'onglet "
               "Appareil dit pourquoi.");
  serveur.client().flush();
  delay(50);
  char erreur[96];
  lancerMaj(cible, serveur.arg("forcer") == "1", erreur, sizeof erreur);
}

// ------------------------ mises à jour automatiques (F15) --------------------
// Chaque jour, le socle lit le manifeste de la dernière release (MAJ_MANIFESTE).
// Quand une version plus récente lui est ouverte (déploiement progressif), il
// l'annonce une fois, puis l'installe seul la nuit, dans la plage réglée, si
// rien ne s'y oppose (MajAuto::decider) : images signées exigées, ni défaut, ni
// autotune, ni essai, ni entretien, ni accès support, une tentative par nuit,
// trois au plus par version. Désactivables, reportables : réglages globaux et
// action « majauto ».
MajAuto::Manifeste g_manifeste = {};  // version vide : rien de lu depuis le démarrage
uint32_t g_majVerifiee = 0;           // epoch de la dernière lecture réussie
char g_majErreurVerif[72] = "";       // raison du dernier échec de lecture
uint32_t g_prochaineVerifMs = 0;
bool g_verifProgrammee = false, g_verifDemandee = false, g_controleMajImmediat = true;
uint32_t g_dernierControleMaj = 0;
MajAuto::Attente g_attenteMaj = MajAuto::A_JOUR;

bool lireManifesteDistant(char *erreur, size_t taille) {
  WiFiClientSecure securise;
  HTTPClient http;
  if (!ouvrirRelease(http, securise, MAJ_MANIFESTE, erreur, taille)) return false;
  // Quelques centaines d'octets : lus d'un bloc, bornés.
  const int longueur = http.getSize();
  if (longueur > 4096) {
    http.end();
    snprintf(erreur, taille, "manifeste trop gros (%d octets)", longueur);
    return false;
  }
  const String corps = http.getString();
  http.end();
  if (corps.length() > 4096) {
    snprintf(erreur, taille, "manifeste trop gros");
    return false;
  }
  MajAuto::Manifeste m;
  if (!MajAuto::lireManifeste(corps.c_str(), corps.length(), m, erreur, taille)) return false;
  g_manifeste = m;
  g_majVerifiee = (uint32_t)time(nullptr);
  return true;
}

MajAuto::Contexte contexteMaj() {
  MajAuto::Contexte c;
  memset(&c, 0, sizeof c);
  const ReglagesGlobaux &g = Stockage::globaux();
  c.courante = FW_VERSION;
  c.id = g_id.c_str();
  c.actif = !g.majAutoCoupee;
  c.signee = OTA_CLE_PUBLIQUE[0] != '\0';
  Stockage::plageMaj(g, c.plageDebut, c.plageFin);
  c.heureFiable = heureFiable();
  const time_t t = time(nullptr);
  c.epoch = (uint32_t)t;
  struct tm local;
  localtime_r(&t, &local);
  c.minutesLocales = (uint16_t)(local.tm_hour * 60 + local.tm_min);
  c.enLigne = g_connecte && !g_ap;
  c.uptimeS = marcheS();
  c.validation = otaEnAttenteValidation();
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    if (ctrl.zone[z].defaut != DEF_AUCUN) c.defaut = true;
    // un apprentissage fini ou abandonné garde son état pour l'affichage :
    // seul celui qui tourne retient la mise à jour
    if (ctrl.zone[z].autotune == AT_ATTENTE || ctrl.zone[z].autotune == AT_OSCILLE) c.autotune = true;
  }
  c.essai = Essai::zoneEnCours() >= 0 || Sondes::zoneEnIdentification() >= 0;
  c.entretien = ctrl.enMaintenance();
  const Protocole::SessionService &sv = Stockage::service();
  c.support = sv.cle[0] && c.heureFiable && c.epoch < sv.jusqua;
  return c;
}

// Annonce d'une version, une fois : résumé et ce qui va se passer.
void annoncerMaj(MajAuto::Attente a) {
  uint16_t debut, fin;
  Stockage::plageMaj(Stockage::globaux(), debut, fin);
  char suite[150];
  if (a == MajAuto::DESACTIVEE || a == MajAuto::NON_SIGNEE || a == MajAuto::ECHECS)
    snprintf(suite, sizeof suite, "A installer depuis l'application (%s).", MajAuto::texteAttente(a));
  else
    snprintf(suite, sizeof suite,
             "Installation automatique la nuit entre %02u:%02u et %02u:%02u%s ; reporter ou couper depuis "
             "l'application.",
             (unsigned)(debut / 60), (unsigned)(debut % 60), (unsigned)(fin / 60), (unsigned)(fin % 60),
             a == MajAuto::REPORTEE ? ", apres le report" : "");
  String t = String("Mise a jour ") + g_manifeste.version +
             (g_manifeste.securite ? " (correctif de securite)" : "") + " disponible. ";
  if (g_manifeste.notes[0]) t += String(g_manifeste.notes) + " ";
  t += suite;
  journal("%s", t.c_str());
  Reseau::alerter(NOTIF_MAJ, NB_ZONES, t);
}

void gererMajAuto(uint32_t maintenant) {
  if (!MAJ_MANIFESTE[0] || !g_connecte || g_ap) return;
  if (!g_verifProgrammee) {  // première lecture 3 min après la connexion
    g_verifProgrammee = true;
    g_prochaineVerifMs = maintenant + 180000UL;
  }
  if (g_verifDemandee || (int32_t)(maintenant - g_prochaineVerifMs) >= 0) {
    // Sans heure, TLS ne sait pas juger un certificat : on attend NTP.
    if (!heureFiable()) {
      g_prochaineVerifMs = maintenant + 300000UL;
      if (g_verifDemandee)
        snprintf(g_majErreurVerif, sizeof g_majErreurVerif, "heure inconnue : lecture reportee");
      g_verifDemandee = false;
      return;
    }
    g_verifDemandee = false;
    char err[72];
    const bool ok = lireManifesteDistant(err, sizeof err);
    // Une fois par jour ; six heures après un échec (pas encore de release,
    // réseau absent) : chaque lecture bloque la boucle quelques secondes.
    g_prochaineVerifMs = millis() + (ok ? 86400000UL : 6UL * 3600000UL);
    if (ok) {
      g_majErreurVerif[0] = '\0';
      journal("Manifeste de mise a jour lu : %s publiee%s", g_manifeste.version,
              g_manifeste.securite ? " (correctif de securite)" : "");
    } else {
      snprintf(g_majErreurVerif, sizeof g_majErreurVerif, "%s", err);
      journal("Lecture du manifeste de mise a jour en echec : %s", err);
    }
    g_controleMajImmediat = true;
    g_santeAPublier = true;
    return;
  }
  if (!g_controleMajImmediat && maintenant - g_dernierControleMaj < 60000UL) return;
  g_controleMajImmediat = false;
  g_dernierControleMaj = maintenant;
  if (!g_manifeste.version[0]) return;
  const MajAuto::Contexte c = contexteMaj();
  MajAuto::Etat &e = Stockage::etatMajAuto();
  const MajAuto::Attente a = MajAuto::decider(c, g_manifeste, e);
  if (MajAuto::aAnnoncer(c, g_manifeste, e)) {
    annoncerMaj(a);
    MajAuto::noterAnnonce(e, g_manifeste);
    Stockage::sauverEtatMajAuto();
  }
  if (a != g_attenteMaj) {
    g_attenteMaj = a;
    g_santeAPublier = true;
  }
  if (a != MajAuto::PRETE) return;
  journal("Mise a jour automatique vers %s (tentative %u/%u)", g_manifeste.version, (unsigned)(e.essais + 1),
          (unsigned)MajAuto::ESSAIS_MAX);
  MajAuto::noterTentative(e, g_manifeste.version, c.epoch);
  Stockage::sauverEtatMajAuto();
  char erreur[96];
  lancerMaj(String(g_manifeste.version), false, erreur, sizeof erreur);  // ne revient qu'en cas d'échec
  journal("Mise a jour automatique en echec (%u/%u) : %s", (unsigned)e.essais, (unsigned)MajAuto::ESSAIS_MAX,
          erreur);
  if (e.essais >= MajAuto::ESSAIS_MAX)
    Reseau::alerter(NOTIF_MAJ, NB_ZONES,
                    String("Mise a jour automatique vers ") + g_manifeste.version +
                        " abandonnee apres trois echecs (" + erreur + "). L'installer depuis l'application.");
  g_attenteMaj = MajAuto::decider(contexteMaj(), g_manifeste, e);
  g_santeAPublier = true;
}

// Résumé pour « sante » (une fois par minute) : de quoi afficher l'état sans
// relire le manifeste ; le détail est dans l'action « majauto ».
String majAutoSante() {
  if (!MAJ_MANIFESTE[0]) return "";
  String j = ",\"majAuto\":{\"actif\":" + String(Stockage::globaux().majAutoCoupee ? "false" : "true");
  j += ",\"attente\":\"" +
       String(g_manifeste.version[0] ? MajAuto::codeAttente(g_attenteMaj) : "a-verifier") + "\"";
  if (g_manifeste.version[0] && MajAuto::comparerVersions(g_manifeste.version, FW_VERSION) > 0) {
    j += ",\"disponible\":\"" + String(g_manifeste.version) + "\"";
    if (g_manifeste.securite) j += ",\"securite\":true";
  }
  return j + "}";
}

// État complet (page locale, console, action « majauto »), en JSON.
String majAutoJson() {
  const ReglagesGlobaux &g = Stockage::globaux();
  const MajAuto::Etat &e = Stockage::etatMajAuto();
  const uint32_t maintenant = heureFiable() ? (uint32_t)time(nullptr) : 0;
  uint16_t debut, fin;
  Stockage::plageMaj(g, debut, fin);
  const char *attente = !MAJ_MANIFESTE[0]
                            ? "sans-manifeste"
                            : (g_manifeste.version[0] ? MajAuto::codeAttente(g_attenteMaj) : "a-verifier");
  String j = "{\"actif\":" + String(g.majAutoCoupee ? "false" : "true");
  j += ",\"signee\":" + String(OTA_CLE_PUBLIQUE[0] ? "true" : "false");
  j += ",\"plageDebut\":" + String(debut) + ",\"plageFin\":" + String(fin);
  j += ",\"attente\":\"" + String(attente) + "\"";
  j += ",\"rang\":" + String(MajAuto::rang(g_id.c_str()));
  if (g_manifeste.version[0]) {
    j += ",\"publiee\":\"" + String(g_manifeste.version) + "\"";
    if (MajAuto::comparerVersions(g_manifeste.version, FW_VERSION) > 0) {
      j += ",\"disponible\":\"" + String(g_manifeste.version) + "\"";
      j += ",\"notes\":\"" + echapperJson(g_manifeste.notes) + "\"";
      j += ",\"securite\":" + String(g_manifeste.securite ? "true" : "false");
      j += ",\"ouvert\":" + String(MajAuto::pourcentageOuvert(g_manifeste, maintenant));
    }
  }
  if (g_majVerifiee) j += ",\"verifiee\":" + String(g_majVerifiee);
  if (g_majErreurVerif[0]) j += ",\"erreur\":\"" + echapperJson(g_majErreurVerif) + "\"";
  if (e.reporteeJusqua && maintenant < e.reporteeJusqua)
    j += ",\"reporteeJusqua\":" + String(e.reporteeJusqua);
  if (e.versionRefusee[0]) j += ",\"refusee\":\"" + String(e.versionRefusee) + "\"";
  if (e.versionEssayee[0]) j += ",\"essais\":" + String(e.essais);
  return j + "}";
}

// Page locale : état des mises à jour automatiques, « vérifier maintenant » et
// report (activer, couper et la plage passent par /api/globaux).
void routeMajAutoGet() {
  if (!autorise()) return;
  serveur.send(200, "application/json", majAutoJson());
}

void routeMajAutoPost() {
  if (!autorise()) return;
  if (!origineSure()) return;
  const String op = serveur.arg("op");
  if (op == "verifier") {
    g_verifDemandee = true;
    serveur.send(200, "text/plain", "Lecture du manifeste demandee : resultat dans quelques secondes.");
    return;
  }
  if (op == "reporter") {
    const long jours = serveur.hasArg("jours") ? serveur.arg("jours").toInt() : -1;
    if (jours != 0 && !heureFiable()) {
      serveur.send(409, "text/plain", "Heure inconnue : report indatable");
      return;
    }
    if (!MajAuto::reporter(Stockage::etatMajAuto(), (uint32_t)time(nullptr), jours)) {
      serveur.send(400, "text/plain", "jours : 0 (annuler) a 30");
      return;
    }
    Stockage::sauverEtatMajAuto();
    g_controleMajImmediat = true;
    g_santeAPublier = true;
    if (jours)
      journal("Mises a jour automatiques reportees de %ld jour(s) via l'interface web", jours);
    else
      journal("Report des mises a jour automatiques annule via l'interface web");
    serveur.send(200, "text/plain", jours ? "Mises a jour reportees." : "Report annule.");
    return;
  }
  serveur.send(400, "text/plain", "op : verifier ou reporter");
}

// Canal de commande générique : une seule paire de sujets transporte du JSON,
// plutôt qu'un sujet par réglage. La surface exposée est celle de l'API web, ce
// qui permet à une application distante de tout piloter sans que le firmware
// ait à connaître cette application.
//
//   requête  -> <prefixe>/<id>/cmd      {"req":"42","action":"...","jeton":"..."}
//   réponse  -> <prefixe>/<id>/reponse  {"req":"42","ok":true,...}
//
// L'analyse, le jeton, les bornes et la mémoire des réponses récentes vivent
// dans protocole.cpp, sans Arduino, testés et fuzzés sur PC. Ce qui suit est
// l'implémentation de ce que le canal demande au reste du firmware.
void copier(char *out, size_t taille, const String &s) { snprintf(out, taille, "%s", s.c_str()); }

// Ce qui vient ensuite dans le programme d'une zone (F5, F7) : la consigne
// suivante et l'heure où elle commence (minutes depuis minuit), la période
// (jour ou nuit) et la plage en cours ; et les vacances (F6). Champs JSON précédés d'une virgule, vides
// sans heure fiable. Des valeurs stables entre deux changements : elles
// entrent dans l'empreinte de publication sans la faire varier chaque minute.
String champsMoment(uint8_t z) {
  String d;
  Controleur::Moment mo;
  if (ctrl.moment(z, mo)) {
    const float s = mo.suivante + ctrl.decalageTotal();  // telle qu'elle sera tenue
    d += ",\"suivante\":" +
         String(s < CONSIGNE_MIN ? CONSIGNE_MIN : (s > CONSIGNE_MAX ? CONSIGNE_MAX : s), 1);
    d += ",\"suivanteA\":" + String((uint16_t)((minutesDuJour() + mo.dans) % 1440));
    d += String(",\"periode\":\"") + (mo.nuit ? "nuit" : "jour") + "\"";
    if (mo.nom) d += ",\"plage\":\"" + echapperJson(mo.nom) + "\"";
  }
  if (ctrl.enVacances()) d += ",\"vacances\":\"1\"";
  return d;
}

class SocleReel : public Protocole::Socle {
public:
  const char *jeton() override { return Stockage::reseau().jeton; }
  void repondre(const char *json) override { mqtt.publish((sujetBase() + "/reponse").c_str(), json); }

  void corpsVersion(char *out, size_t taille) override {
    snprintf(out, taille, "\"version\":\"" FW_VERSION "\",\"compile\":\"" FW_BUILD "\",\"proto\":%d",
             PROTO_VERSION);
  }

  void corpsEtat(char *out, size_t taille) override {
    String d = "\"zones\":[";
    for (uint8_t z = 0; z < NB_ZONES; z++) {
      if (z) d += ",";
      d += "{\"nom\":\"" + echapperJson(ctrl.cfg[z].nom) + "\"";
      d += ",\"temp\":" + String(isnan(ctrl.zone[z].temperature) ? 0.0f : ctrl.zone[z].temperature, 2);
      d += ",\"consigne\":" + String(isnan(ctrl.zone[z].consigneEff) ? 0.0f : ctrl.zone[z].consigneEff, 2);
      d += ",\"demande\":" + String((int)lroundf(ctrl.zone[z].demande * 100));
      d += ",\"charge\":" + String((int)lroundf(ctrl.duty(z)));
      d += ",\"chauffe\":" + String(ctrl.tapisDeZone(z) >= 0 ? "true" : "false");
      d += ",\"autotune\":" +
           String((ctrl.zone[z].autotune == AT_ATTENTE || ctrl.zone[z].autotune == AT_OSCILLE) ? "true"
                                                                                               : "false");
      d += ",\"plaque\":" + String(ctrl.zone[z].regul.modele().appris ? "true" : "false");
      d += ",\"derive\":" + String(ctrl.zone[z].deriveActive ? "true" : "false");
      d += ",\"tropChaud\":" + String(ctrl.zone[z].tropChaudActif ? "true" : "false");
      // Consignes de référence : sans elles, une application distante ne peut
      // que réafficher la consigne du moment (rampe et saison comprises), et
      // l'enregistrer telle quelle écraserait le vrai réglage.
      d += ",\"jour\":" + String(ctrl.cfg[z].consigneJour, 1);
      d += ",\"nuit\":" + String(ctrl.cfg[z].consigneNuit, 1);
      d += ",\"bande\":" + String(ctrl.cfg[z].bande, 2);
      d += ",\"max\":" + String(ctrl.cfg[z].tempMax, 1);
      d += ",\"offset\":" + String(ctrl.cfg[z].offset, 2);
      d += ",\"rampe\":" + String(ctrl.cfg[z].rampeMinutes);
      d += ",\"debutJour\":" + String(ctrl.cfg[z].debutJour);
      d += ",\"debutNuit\":" + String(ctrl.cfg[z].debutNuit);
      d += champsMoment(z);
      d += ",\"defaut\":" +
           (ctrl.zone[z].defaut == DEF_AUCUN ? String("null")
                                             : "\"" + String(nomDefaut(ctrl.zone[z].defaut)) + "\"") +
           "}";
    }
    d += "],\"uptime\":" + String(marcheS());
    d += ",\"entretienS\":" + String(ctrl.maintenanceRestanteMs(millis()) / 1000);
    d += ",\"heure\":\"" + (::heureFiable() ? horodatage() : String("")) + "\"";
    d += ",\"zonesSimultanees\":" + String(ctrl.limiteZones());
    d += ",\"saison\":" + String(ctrl.decalageSaison(), 2);
    d += ",\"vacances\":" + String(ctrl.enVacances() ? "true" : "false");
    d += ",\"alertesEnAttente\":" + String(Stockage::alertesEnAttente());
    d += ",\"proto\":" + String(PROTO_VERSION);
    d += ",\"sante\":{" + corpsSante() + "}";
    copier(out, taille, d);
  }

  void corpsStats(char *out, size_t taille) override { copier(out, taille, ::corpsStats()); }

  void corpsPlantages(char *out, size_t taille) override {
    copier(out, taille, "\"plantages\":" + Stockage::plantagesJson());
  }

  void corpsHistorique(uint32_t heures, uint16_t maxi, uint32_t decalage, bool toutes, char *out,
                       size_t taille) override {
    // Un point par minute : la fenêtre [fin - heures, fin[, fin reculée de
    // « decalage » heures depuis le plus récent.
    const uint32_t total = Stockage::histNombre();
    const uint32_t recul = decalage * 60;
    const uint32_t fin = (total > recul) ? total - recul : 0;
    const uint32_t voulus = heures * 60;
    const uint32_t debut = (fin > voulus) ? fin - voulus : 0;
    const uint32_t dispo = fin - debut;
    const uint32_t pas = (dispo > maxi) ? (dispo / maxi) : 1;
    CtxHistMqtt c;
    c.n = 0;
    // Jamais au-delà de la fenêtre : au plus dispo / pas points depuis son début.
    const uint32_t dansFenetre = (dispo + pas - 1) / pas;
    c.maxi = (uint16_t)(dansFenetre < maxi ? dansFenetre : maxi);
    // Marge sous la taille du tampon MQTT pour l'enveloppe de la réponse.
    c.limite = 6500;
    c.toutes = toutes;
    c.bloc.reserve(1600);
    Stockage::histParcourir(debut, pas, visiteHistMqtt, &c);
    String d = toutes ? "\"format\":[\"epoch\",\"t1\",\"consigne1\",\"t2\",\"consigne2\",\"demande1\","
                        "\"demande2\",\"defaut1\",\"defaut2\",\"chauffe1\",\"chauffe2\"]"
                      : "\"format\":[\"epoch\",\"t1\",\"consigne1\",\"t2\",\"consigne2\"]";
    d += ",\"unite\":\"centiemes de degre\"";
    d += ",\"pas\":" + String(pas) + ",\"heures\":" + String(heures) + ",\"decalage\":" + String(decalage);
    d += ",\"n\":" + String(c.n);
    d += ",\"points\":[" + c.bloc + "]";
    copier(out, taille, d);
  }

  void corpsGlobaux(char *out, size_t taille) override {
    const ReglagesGlobaux &g = Stockage::globaux();
    String d = "\"amperes\":" + String(g.courantAlimA, 1);
    d += ",\"watts\":" + String(g.puissanceTapisW, 0);
    d += ",\"volts\":" + String(g.tensionV, 1);
    d += ",\"zonesSimultanees\":" + String(ctrl.limiteZones());
    d += ",\"entretienMin\":" + String(g.maintenanceMin);
    d += ",\"ecranVeilleMin\":" + String(g.ecranVeilleMin);
    d += ",\"saisonActive\":" + String(g.saisonActive ? "true" : "false");
    d += ",\"saisonDelta\":" + String(g.saisonDelta, 1);
    d += ",\"saisonDescenteJ\":" + String(g.saisonDescenteJ);
    d += ",\"saisonPlateauJ\":" + String(g.saisonPlateauJ);
    d += ",\"saisonRemonteeJ\":" + String(g.saisonRemonteeJ);
    d += ",\"decalageActuel\":" + String(ctrl.decalageSaison(), 2);
    // 3.5 (lus et réglés à distance depuis le protocole 4)
    d += ",\"prixKwh\":" + String(g.prixKwh, 4);
    d += ",\"rapportActif\":" + String(g.rapportActif ? "true" : "false");
    d += ",\"rapportMinutes\":" + String(g.rapportMinutes);
    d += ",\"ledEteinte\":" + String(g.ledEteinte ? "true" : "false");
    d += ",\"ecranNuit\":" + String(g.ecranNuit);
    d += ",\"soleilActif\":" + String(g.soleilActif ? "true" : "false");
    d += ",\"soleilDecalageMin\":" + String(g.soleilDecalageMin);
    d += ",\"latitude\":" + String(g.latitude, 4) + ",\"longitude\":" + String(g.longitude, 4);
    uint16_t majDebut, majFin;
    Stockage::plageMaj(g, majDebut, majFin);
    d += ",\"majAuto\":" + String(g.majAutoCoupee ? "false" : "true");
    d += ",\"majPlageDebut\":" + String(majDebut) + ",\"majPlageFin\":" + String(majFin);
    d += ",\"zonePrioritaire\":" + String(g.zonePrioritaire);
    // Vacances (F6), préchauffage (F7), saisons du calendrier (F9).
    d += ",\"vacancesDebut\":" + String(g.vacancesDebut) + ",\"vacancesFin\":" + String(g.vacancesFin);
    d += ",\"vacancesDecalage\":" + String(g.vacancesDecalage, 1);
    d += ",\"vacancesAlertes\":" + String(g.vacancesAlertes ? "true" : "false");
    d += ",\"vacancesEnCours\":" + String(ctrl.enVacances() ? "true" : "false");
    d += ",\"prechauffage\":" + String(g.prechauffage ? "true" : "false");
    d += ",\"vitesseMontee\":[";
    for (uint8_t z = 0; z < NB_ZONES; z++) d += String(z ? "," : "") + String(ctrl.zone[z].vitesseMontee, 1);
    d += "],\"saisonsActives\":" + String(g.saisonsActives ? "true" : "false");
    d += ",\"hiverDebut\":" + String(g.hiverDebut) + ",\"hiverFin\":" + String(g.hiverFin);
    d += ",\"hiverDecalage\":" + String(g.hiverDecalage, 1);
    d += ",\"hiverRaccourciMin\":" + String(g.hiverRaccourciMin);
    d += ",\"saisonTransitionJ\":" + String(g.saisonTransitionJ);
    d += ",\"raccourciActuel\":" + String(ctrl.raccourciJour());
    copier(out, taille, d);
  }

  ReglagesZone &zone(uint8_t z) override { return ctrl.cfg[z]; }
  void sauverZone(uint8_t z) override {
    Stockage::sauverZone(z, ctrl.cfg[z]);
    ::journal("Zone %d modifiee via le canal de commande", z + 1);
    Reseau::publierMqtt(true);
  }
  ReglagesGlobaux &globaux() override { return Stockage::globaux(); }
  void sauverGlobaux() override {
    Stockage::sauverGlobaux();
    appliquerReglagesGlobaux();
    Reseau::publierMqtt(true);  // vacances : le bandeau de l'application suit
  }
  Programme &programme() override { return ctrl.prog; }
  void sauverProgramme() override {
    Stockage::sauverProgramme(ctrl.prog);
    Reseau::publierMqtt(true);
  }
  bool heureFiable() override { return ::heureFiable(); }
  uint32_t epoch() override { return (uint32_t)time(nullptr); }
  uint8_t limiteZones() override { return ctrl.limiteZones(); }

  void leverDefauts() override {
    ctrl.leverDefauts(millis());
    uint8_t d[NB_ZONES] = { DEF_AUCUN, DEF_AUCUN };
    Stockage::sauverDefauts(d);
  }
  void entretien(uint16_t minutes) override { ctrl.maintenance(millis(), minutes); }
  bool lancerAutotune(uint8_t z, char *erreur, size_t taille) override {
    return ctrl.lancerAutotune(z, millis(), erreur, taille);
  }
  void arreterAutotune(uint8_t z) override { ctrl.arreterAutotune(z); }
  // L'historique et les plantages gardés : un socle qui part chez un client
  // (action « expedier ») ne garde rien des essais de l'atelier.
  void effacerHistorique() override {
    Stockage::histEffacer();
    Stockage::plantagesEffacer();
  }
  void redemarrer() override {
    mqtt.loop();
    delay(200);
    ESP.restart();
  }

  // La version visée est déjà contrôlée par le canal (anti-retour) : reste ce
  // que seul le socle sait.
  const char *versionFirmware() override { return FW_VERSION; }
  bool majAcceptable(const char *url, const char *version, bool forcer, char *erreur,
                     size_t taille) override {
    (void)version;
    (void)forcer;
    if (url[0] && !hoteAutorise(url, MAJ_ORIGINES_AUTORISEES)) {
      snprintf(erreur, taille, "hote non autorise");
      return false;
    }
    if (!g_connecte || g_ap) {
      snprintf(erreur, taille, "hors ligne");
      return false;
    }
    return true;
  }
  void lancerMaj(const char *cible, bool forcer) override {
    mqtt.loop();
    char erreur[96];
    ::lancerMaj(String(cible), forcer, erreur, sizeof erreur);  // ne revient qu'en cas de refus
  }
  void corpsMajAuto(char *out, size_t taille) override {
    copier(out, taille, "\"majAuto\":" + majAutoJson());
  }
  void verifierMaj() override { g_verifDemandee = true; }
  MajAuto::Etat &etatMajAuto() override { return Stockage::etatMajAuto(); }
  void sauverEtatMajAuto() override {
    Stockage::sauverEtatMajAuto();
    g_controleMajImmediat = true;  // la décision change (report) : la refaire tout de suite
    g_santeAPublier = true;
  }
  void journal(const char *texte) override { ::journal("%s", texte); }

  // Protocole 4 (F1) : les mêmes fonctions que les routes de la page locale.
  // Un corps texte (rapport, journal) est échappé dans une chaîne JSON.
  void texte(const char *cle, const String &t, char *out, size_t taille) {
    const int n = snprintf(out, taille, "\"%s\":\"", cle);
    if (n < 0 || (size_t)n + 2 >= taille) return;
    const size_t e = formatEchapperJson(t.c_str(), out + n, taille - n - 1);
    snprintf(out + n + e, taille - n - e, "\"");
  }
  void corpsSondes(bool relire, char *out, size_t taille) override {
    if (relire) Sondes::rescanner();
    copier(out, taille, "\"sondes\":" + Sondes::inventaireJson());
  }
  bool lierSonde(uint8_t z, const char *rom, char *message, size_t taille) override {
    uint8_t r[8];
    if (!texteEnRom(String(rom), r)) {
      snprintf(message, taille, "Adresse de sonde invalide (16 chiffres hexadecimaux)");
      return false;
    }
    return Sondes::lierRom(r, z, message, taille);
  }
  bool identifierSonde(uint8_t z, char *message, size_t taille) override {
    return Sondes::lancerIdentification(z, message, taille);
  }
  void annulerIdentification() override { Sondes::annulerIdentification(); }
  bool lancerEssai(uint8_t z, bool banc, char *message, size_t taille) override {
    return Essai::lancer(z, message, taille, banc);
  }
  void annulerEssai() override { Essai::annuler(); }
  void corpsEssai(char *out, size_t taille) override {
    char esc[400], bilan[180];
    formatEchapperJson(Essai::dernierResultat(), esc, sizeof esc);
    Essai::corpsBilan(bilan, sizeof bilan);
    snprintf(out, taille, "\"essai\":{\"zone\":%d,\"restantS\":%u,\"resultat\":\"%s\"%s%s}",
             Essai::zoneEnCours() + 1, (unsigned)Essai::restantS(), esc, bilan[0] ? "," : "", bilan);
  }
  bool calibrer(char *message, size_t taille) override { return Essai::calibrer(message, taille); }
  void corpsRapport(char *out, size_t taille) override { texte("texte", Taches::rapport(), out, taille); }
  void envoyerRapport() override { Taches::envoyerRapport(); }
  void corpsJours(uint16_t n, uint16_t depuis, char *out, size_t taille) override {
    const size_t cle = 9;  // "jours":
    copier(out, taille,
           "\"jours\":" + Taches::joursJson(n > Stockage::JOURS_MAX ? Stockage::JOURS_MAX : n,
                                            taille - cle - 1, depuis));
  }
  // La fin du journal seulement : la réponse doit tenir dans un message MQTT.
  void corpsJournal(char *out, size_t taille) override {
    texte("texte", Stockage::journalQueue(5000), out, taille);
  }
  void corpsSauvegarde(char *out, size_t taille) override {
    copier(out, taille, "\"sauvegarde\":" + Sauvegarde::json(true));
  }
  bool restaurer(const char *json, size_t n, char *message, size_t taille) override {
    return Sauvegarde::restaurer(json, n, message, taille);
  }
  ReglagesReseau &reseau() override { return Stockage::reseau(); }
  void sauverReseau() override { Stockage::sauverReseau(); }
  void alerteEssai() override { Reseau::alerteEssai(); }
  Protocole::SessionService &service() override { return Stockage::service(); }
  void sauverService() override {
    Stockage::sauverService();
    g_santeAPublier = true;
    Affichage::reveiller();
  }
  Suivi::Reglage &suivi() override { return Stockage::suivi(); }
  void sauverSuivi() override {
    Stockage::sauverSuivi();
    appliquerSuivi();
  }
  const char *identifiant() override { return g_id.c_str(); }
  bool montrerExpedition() override {
    Affichage::expedition(g_id.c_str());
    g_santeAPublier = true;  // « expedition » dans la santé, tout de suite
    return Affichage::present();
  }
  void renouvelerMotDePasseLocal(char *mdp, size_t taille, char *utilisateur, size_t tailleU) override {
    ReglagesReseau &r = Stockage::reseau();
    if (!r.webUtilisateur[0]) snprintf(r.webUtilisateur, sizeof r.webUtilisateur, "admin");
    Stockage::genererMotDePasseAp(mdp, taille, esp_random);
    snprintf(r.webHachage, sizeof r.webHachage, "%s", hacher(String(r.webUtilisateur) + ":" + mdp).c_str());
    Stockage::sauverReseau();
    for (Session &se : g_sessions) se.jeton[0] = '\0';  // l'ancien mot de passe ne laisse rien d'ouvert
    snprintf(utilisateur, tailleU, "%s", r.webUtilisateur);
  }
  void aleatoire(uint8_t *sortie, size_t taille) override { esp_fill_random(sortie, taille); }
};
SocleReel g_socle;

void rappelMqtt(char *sujet, uint8_t *charge, unsigned int taille) {
  const String s(sujet);
  String v;
  v.reserve(taille + 1);
  for (unsigned int i = 0; i < taille; i++) v += (char)charge[i];

  if (s == sujetBase() + "/cmd") {
    Protocole::traiterCommande(g_socle, (const char *)charge, taille);
    return;
  }

  // Sujets simples conservés pour la découverte Home Assistant.
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    const String prefixe = sujetBase() + "/zone" + String(z + 1);
    ReglagesZone n = ctrl.cfg[z];
    bool touche = false;
    if (s == prefixe + "/consigne_jour/set") {
      n.consigneJour = v.toFloat();
      touche = true;
    }
    if (s == prefixe + "/consigne_nuit/set") {
      n.consigneNuit = v.toFloat();
      touche = true;
    }
    if (!touche) continue;
    char err[100];
    if (!reglagesValides(n, err, sizeof err)) {
      journal("MQTT refuse pour zone %u : %s", z + 1, err);
      return;
    }
    ctrl.cfg[z] = n;
    Stockage::sauverZone(z, n);
    journal("Consigne zone %u modifiee via MQTT", z + 1);
    Reseau::publierMqtt(true);
  }
}

void publierDecouverteHA() {
  const ReglagesReseau &r = Stockage::reseau();
  if (!r.decouverteHA) return;
  const String base = sujetBase();
  const String dev = "\"device\":{\"identifiers\":[\"" + g_id +
                     "\"],\"name\":\"Terrarium\","
                     "\"manufacturer\":\"DIY\",\"model\":\"ESP32 thermostat\"},"
                     "\"availability_topic\":\"" +
                     base + "/statut\"";
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    const String zt = base + "/zone" + String(z + 1);
    const String uid = g_id + "_z" + String(z + 1);
    String cfg;

    cfg = "{\"name\":\"Temperature zone " + String(z + 1) + "\",\"unique_id\":\"" + uid +
          "_temp\","
          "\"state_topic\":\"" +
          zt +
          "/etat\",\"value_template\":\"{{ value_json.temp }}\","
          "\"unit_of_measurement\":\"°C\",\"device_class\":\"temperature\"," +
          dev + "}";
    mqtt.publish(("homeassistant/sensor/" + uid + "_temp/config").c_str(), cfg.c_str(), true);

    cfg = "{\"name\":\"Consigne zone " + String(z + 1) + "\",\"unique_id\":\"" + uid +
          "_cons\","
          "\"state_topic\":\"" +
          zt +
          "/etat\",\"value_template\":\"{{ value_json.consigne }}\","
          "\"unit_of_measurement\":\"°C\",\"device_class\":\"temperature\"," +
          dev + "}";
    mqtt.publish(("homeassistant/sensor/" + uid + "_cons/config").c_str(), cfg.c_str(), true);

    cfg = "{\"name\":\"Chauffage zone " + String(z + 1) + "\",\"unique_id\":\"" + uid +
          "_heat\","
          "\"state_topic\":\"" +
          zt +
          "/etat\",\"value_template\":\"{{ value_json.chauffe }}\","
          "\"payload_on\":\"1\",\"payload_off\":\"0\",\"device_class\":\"heat\"," +
          dev + "}";
    mqtt.publish(("homeassistant/binary_sensor/" + uid + "_heat/config").c_str(), cfg.c_str(), true);

    cfg = "{\"name\":\"Defaut zone " + String(z + 1) + "\",\"unique_id\":\"" + uid +
          "_pb\","
          "\"state_topic\":\"" +
          zt +
          "/etat\",\"value_template\":\"{{ value_json.defaut }}\","
          "\"payload_on\":\"1\",\"payload_off\":\"0\",\"device_class\":\"problem\"," +
          dev + "}";
    mqtt.publish(("homeassistant/binary_sensor/" + uid + "_pb/config").c_str(), cfg.c_str(), true);

    cfg = "{\"name\":\"Consigne jour zone " + String(z + 1) + "\",\"unique_id\":\"" + uid +
          "_setj\","
          "\"state_topic\":\"" +
          zt +
          "/etat\",\"value_template\":\"{{ value_json.jour }}\","
          "\"command_topic\":\"" +
          zt +
          "/consigne_jour/set\",\"min\":10,\"max\":45,\"step\":0.5,"
          "\"unit_of_measurement\":\"°C\",\"mode\":\"box\"," +
          dev + "}";
    mqtt.publish(("homeassistant/number/" + uid + "_setj/config").c_str(), cfg.c_str(), true);

    mqtt.subscribe((zt + "/consigne_jour/set").c_str());
    mqtt.subscribe((zt + "/consigne_nuit/set").c_str());
  }
  g_haPublie = true;
}

// Raison d'un échec de connexion MQTT, en clair. Sans elle, un mot de passe
// refusé ou un certificat rejeté ne se voyait nulle part : l'application
// montrait seulement le socle « hors ligne ».
String raisonMqtt(int etat, bool tls) {
  switch (etat) {
    case MQTT_CONNECT_BAD_PROTOCOL: return "version de protocole refusee par le broker";
    case MQTT_CONNECT_BAD_CLIENT_ID: return "identifiant client refuse par le broker";
    case MQTT_CONNECT_UNAVAILABLE: return "broker indisponible";
    case MQTT_CONNECT_BAD_CREDENTIALS: return "identifiant ou mot de passe refuse par le broker";
    case MQTT_CONNECT_UNAUTHORIZED: return "acces refuse par le broker (identifiant, mot de passe ou droits)";
    case MQTT_CONNECTION_TIMEOUT: return "le broker ne repond pas";
    case MQTT_CONNECTION_LOST: return "connexion perdue";
    case MQTT_CONNECT_FAILED: break;
    default: return "etat " + String(etat);
  }
  // La connexion elle-même a échoué : négociation TLS (certificat…) ou,
  // avant elle, l'adresse, le port ou le réseau (code -1 : socket).
  if (tls) {
    char texte[100] = "";
    const int e = clientMqttTls.lastError(texte, sizeof texte);
    if (e < -1) return "echec TLS -0x" + String(-e, HEX) + " (" + texte + ")";
  }
  return "connexion impossible (adresse introuvable, port ferme ou reseau)";
}

// --------------------------- suivi rapproché ---------------------------------
// Réglage changé (canal de commande, console, échéance) : la santé le dit tout
// de suite, le prochain relevé part sans attendre ; coupé, la file se vide.
void appliquerSuivi() {
  g_santeAPublier = true;
  g_dernierSuivi = 0;
  if (!Suivi::actif(Stockage::suivi())) Suivi::fileVider(g_fileJournal);
}

String nombreOuNul(float v, uint8_t decimales) {
  return isnan(v) ? String("null") : String(v, (unsigned int)decimales);
}

// Les lignes du journal en attente, trois au plus par tour pour ne pas retenir
// la boucle. Une publication refusée (tampon plein, lien coupé) sera retentée :
// la ligne ne quitte la file qu'une fois partie.
void publierJournalEnAttente() {
  if (!Suivi::actif(Stockage::suivi())) return;
  for (uint8_t i = 0; i < 3; i++) {
    uint32_t numero = 0;
    const char *ligne = Suivi::filePremiere(g_fileJournal, &numero);
    if (!ligne) return;
    const String j = "{\"n\":" + String(numero) + ",\"m\":\"" + echapperJson(ligne) + "\"}";
    if (!mqtt.publish((sujetBase() + "/journal").c_str(), j.c_str())) return;
    Suivi::fileRetirer(g_fileJournal);
  }
}

// Le relevé complet, à la cadence demandée : tout ce que la régulation sait à
// cet instant, sans arrondi d'affichage. Non retenu : c'est une série, pas un état.
void publierSuivi(uint32_t maintenant) {
  const Suivi::Reglage &r = Stockage::suivi();
  if (!Suivi::actif(r)) return;
  if (g_dernierSuivi != 0 && maintenant - g_dernierSuivi < (uint32_t)r.periodeS * 1000UL) return;
  g_dernierSuivi = maintenant ? maintenant : 1;
  String j;
  j.reserve(480);
  j += "{\"t\":" + String(::heureFiable() ? (uint32_t)time(nullptr) : 0);
  j += ",\"up\":" + String(marcheS());
  j += ",\"tapis\":" + String(ctrl.tapisActif());
  j += ",\"zones\":[";
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    const ZoneEtat &s = ctrl.zone[z];
    const bool chauffe = ctrl.tapisActif() >= 0 && ZONE_DE_TAPIS[ctrl.tapisActif()] == z;
    if (z) j += ",";
    j += "{\"temp\":" + nombreOuNul(s.temperature, 2);
    j += ",\"brute\":" + nombreOuNul(s.brute, 2);
    j += ",\"consigne\":" + nombreOuNul(s.consigneEff, 2);
    j += ",\"demande\":" + String((int)lroundf(s.demande * 100));
    j += ",\"charge\":" + String((int)lroundf(ctrl.duty(z)));
    j += ",\"chauffe\":" + String(chauffe ? 1 : 0);
    j += ",\"defaut\":\"" + String(s.defaut != DEF_AUCUN ? nomDefaut(s.defaut) : "") + "\"";
    j += ",\"integrale\":" + nombreOuNul(s.integrale, 3);
    j += ",\"biais\":" + nombreOuNul(s.biais, 3);
    j += "}";
  }
  j += "],\"rssi\":" + String(WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0);
  j += ",\"heap\":" + String(ESP.getFreeHeap());
  j += ",\"blocMax\":" + String(ESP.getMaxAllocHeap());
  j += ",\"boucleMs\":" + String(g_boucleSuiviMs);
  if (Courant::actif()) {
    j += ",\"courantA\":" + String(Courant::amperes(), 2);
    j += ",\"tensionV\":" + String(Courant::volts(), 1);
  }
  j += "}";
  if (mqtt.publish((sujetBase() + "/suivi").c_str(), j.c_str())) g_boucleSuiviMs = 0;
}

void gererMqtt(uint32_t maintenant) {
  ReglagesReseau &r = Stockage::reseau();
  if (!r.mqttActif || r.mqttHote[0] == '\0' || !g_connecte || g_ap) return;
  mouchard(Traces::MQTT);

  if (!mqtt.connected()) {
    if (g_mqttEtaitConnecte) {
      g_mqttEtaitConnecte = false;
      if (!g_mqttPerduA) g_mqttPerduA = maintenant ? maintenant : 1;
      g_echecMqtt = raisonMqtt(mqtt.state(), r.mqttTls);
      journal("MQTT deconnecte de %s : %s", r.mqttHote, g_echecMqtt.c_str());
    }
    if (maintenant - g_dernierEssaiMqtt < g_delaiMqtt) return;
    g_dernierEssaiMqtt = maintenant;
    // Vers un serveur distant, le trafic MQTT doit être chiffré : il transporte
    // les identifiants de l'appareil et permet de le piloter.
    if (r.mqttTls) {
      if (r.verifierTls)
        clientMqttTls.setCACertBundle(rootca_crt_bundle_start,
                                      (size_t)(rootca_crt_bundle_end - rootca_crt_bundle_start));
      else
        clientMqttTls.setInsecure();
      // Sous le watchdog (WDT_SECONDES). Avec le cœur ESP32 3.x, setTimeout()
      // ne règle plus que les lectures de Stream, en millisecondes : la
      // connexion TCP (30 s) et la négociation TLS (120 s) gardaient leurs
      // délais par défaut.
      clientMqttTls.setConnectionTimeout(5000);
      clientMqttTls.setHandshakeTimeout(5);
      mqtt.setClient(clientMqttTls);
    } else {
      mqtt.setClient(clientMqttClair);
    }
    mqtt.setServer(r.mqttHote, r.mqttPort);
    // L'historique compacté est le plus gros message que le socle émette :
    // 120 points de cinq nombres, plus l'enveloppe. 4 Ko n'y suffisaient pas.
    mqtt.setBufferSize(8192);
    // Par défaut PubSubClient attend 15 s sur la socket, soit exactement la
    // durée du watchdog : un broker injoignable faisait redémarrer l'appareil.
    mqtt.setSocketTimeout(4);
    mqtt.setKeepAlive(30);
    mqtt.setCallback(rappelMqtt);
    const String statut = sujetBase() + "/statut";
    bool ok;
    {
      // DNS, TCP (5 s), TLS (5 s), réponse du broker (4 s) : sous un chien de garde élargi.
      AttenteReseau attente(Traces::MQTT_CONNEXION);
      ok = r.mqttUtilisateur[0] ? mqtt.connect(g_id.c_str(), r.mqttUtilisateur, r.mqttMotDePasse,
                                               statut.c_str(), 0, true, "hors ligne")
                                : mqtt.connect(g_id.c_str(), statut.c_str(), 0, true, "hors ligne");
    }
    if (!ok) {
      // Un essai toutes les 15 s : la même raison n'est écrite qu'une fois.
      const String raison = raisonMqtt(mqtt.state(), r.mqttTls);
      g_etatMqtt = mqtt.state();
      g_echecTls = raison.startsWith("echec TLS");
      if (raison != g_echecMqtt)
        journal("MQTT : echec vers %s:%u : %s", r.mqttHote, (unsigned)r.mqttPort, raison.c_str());
      g_echecMqtt = raison;
      g_delaiMqtt = g_delaiMqtt >= 150000UL ? 300000UL : g_delaiMqtt * 2;
      return;
    }
    mqtt.publish(statut.c_str(), "en ligne", true);
    mqtt.subscribe((sujetBase() + "/cmd").c_str());
    g_haPublie = false;
    g_echecMqtt = "";
    g_delaiMqtt = 15000;
    g_mqttEtaitConnecte = true;
    if (g_mqttPerduA) {
      Suivi::noterRetour(g_cpt.mqttReco, g_cpt.mqttCoupeS, g_mqttPerduA, maintenant);
      g_mqttPerduA = 0;
    }
    journal("MQTT connecte a %s", r.mqttHote);
  }
  mqtt.loop();
  if (!g_haPublie) publierDecouverteHA();
  Reseau::publierMqtt();  // ne publie que ce qui a changé
  if (g_santeAPublier || maintenant - g_dernierMqtt >= PERIODE_SANTE_MS) {
    g_santeAPublier = false;
    g_dernierMqtt = maintenant;
    if (mqtt.publish((sujetBase() + "/sante").c_str(), ("{" + corpsSante() + "}").c_str(), true))
      g_cpt.boucleMaxMs = 0;  // le plus long tour se mesure d'une santé publiée à la suivante
  }
  publierJournalEnAttente();
  publierSuivi(maintenant);
}

// --------------------------- envois HTTP ------------------------------------
// Extrait un champ texte « "cle":"valeur" » d'une alerte JSON écrite par alerter().
String champAlerte(const String &json, const char *cle) {
  const String motif = String("\"") + cle + "\":\"";
  const int debut = json.indexOf(motif);
  if (debut < 0) return "";
  const int apres = debut + motif.length();
  String v;
  for (unsigned i = apres; i < json.length(); i++) {
    const char c = json[i];
    if (c == '\\' && i + 1 < json.length()) {
      v += json[++i];
      continue;
    }
    if (c == '"') break;
    v += c;
  }
  return v;
}

// Gère http et https : sans client TLS explicite, toute URL https échouerait
// silencieusement — c'est-à-dire précisément les webhooks les plus courants.
bool envoyerHttp(const char *url, const String &corps, bool post,
                 const char *typeContenu = "text/plain; charset=utf-8", const char *titre = nullptr,
                 const char *priorite = nullptr) {
  if (!g_connecte || g_ap || url == nullptr || url[0] == '\0') return false;
  HTTPClient http;
  http.setConnectTimeout(4000);
  http.setTimeout(4000);
  http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  bool ouvert = false;
  WiFiClientSecure securise;
  WiFiClient clair;
  if (strncmp(url, "https://", 8) == 0) {
    // Le magasin d'autorités de certification embarqué dans le paquet ESP32
    // permet de vérifier l'interlocuteur. Désactivable si l'on vise un serveur
    // local à certificat auto-signé.
    if (Stockage::reseau().verifierTls)
      securise.setCACertBundle(rootca_crt_bundle_start,
                               (size_t)(rootca_crt_bundle_end - rootca_crt_bundle_start));
    else
      securise.setInsecure();
    // La connexion est bornée par HTTPClient (setConnectTimeout) ; la
    // négociation TLS, elle, attendait jusqu'à 120 s par défaut — bien au-delà
    // du watchdog, si le serveur d'alertes se met à traîner.
    securise.setHandshakeTimeout(5);
    ouvert = http.begin(securise, url);
  } else {
    ouvert = http.begin(clair, url);
  }
  if (!ouvert) return false;
  if (post) http.addHeader("Content-Type", typeContenu);
  // Jeton partagé, facultatif : sans lui, l'URL d'alerte est le seul secret, et
  // n'importe qui la connaissant peut inonder le serveur de fausses alertes.
  const char *jeton = Stockage::reseau().alerteJeton;
  if (jeton[0]) http.addHeader("Authorization", String("Bearer ") + jeton);
  http.addHeader("X-Terrarium-Appareil", g_id);
  // En-têtes compris par ntfy et consorts : titre, priorité, étiquette. Les
  // serveurs qui ne les connaissent pas les ignorent.
  if (titre) http.addHeader("Title", titre);
  if (priorite) {
    http.addHeader("Priority", priorite);
    http.addHeader("Tags", strcmp(priorite, "high") == 0 ? "warning" : "information_source");
  }
  int code;
  {
    AttenteReseau attente(Traces::ENVOI_HTTP);
    code = post ? http.POST(corps) : http.GET();
  }
  http.end();
  return code > 0 && code < 400;
}

void gererEnvois(uint32_t maintenant) {
  if (!g_connecte || g_ap) return;

  String alerte;
  const bool aEnvoyer = Stockage::alerteTete(alerte);
  const bool tempoEcoulee = !g_attenteAlerte || (int32_t)(maintenant - g_prochaineAlerte) >= 0;
  if (tempoEcoulee) g_attenteAlerte = false;

  if (aEnvoyer && tempoEcoulee) {
    bool envoye;
    if (Stockage::reseau().urlAlertes[0] == '\0') {
      Stockage::alerteDefiler();  // alertes désactivées : on purge
      return;
    } else if (Stockage::reseau().formatAlertes == ALERTES_TEXTE) {
      // Lisible tel quel sur un téléphone : « [Point chaud] Sonde absente… »
      const String type = champAlerte(alerte, "type"), zone = champAlerte(alerte, "nomZone");
      const bool urgent = (type == "DEFAUT" || type == "CHUTE" || type == "SANS_EFFET" ||
                           type == "SONDE_FIGEE" || type == "TROP_CHAUD");
      const bool discret = (type == "RAPPORT");  // pas de sonnerie pour le rapport du soir
      String corps = (zone.length() ? "[" + zone + "] " : String("")) + champAlerte(alerte, "texte");
      const String titre = String("Terrarium ") + g_id + (urgent ? " — alerte" : "");
      envoye = envoyerHttp(Stockage::reseau().urlAlertes, corps, true, "text/plain; charset=utf-8",
                           titre.c_str(), urgent ? "high" : (discret ? "low" : "default"));
    } else {
      envoye = envoyerHttp(Stockage::reseau().urlAlertes, alerte, true, "application/json; charset=utf-8");
    }
    if (envoye) {
      Stockage::alerteDefiler();
      g_echecsAlerte = 0;
    } else if (++g_echecsAlerte >= MAX_ECHECS_ALERTE) {
      // On abandonne cette alerte plutôt que de bloquer indéfiniment la file
      // derrière elle. L'abandon est tracé : il ne disparaît pas en silence.
      Stockage::alerteDefiler();
      g_echecsAlerte = 0;
      journal("Alerte abandonnee apres %u tentatives : %s", (unsigned)MAX_ECHECS_ALERTE, alerte.c_str());
    } else {
      // 5 s, 10 s, 20 s… plafonné à 5 min
      uint32_t attente = 5000UL << (g_echecsAlerte - 1);
      if (attente > 300000UL) attente = 300000UL;
      g_prochaineAlerte = maintenant + attente;
      g_attenteAlerte = true;
    }
    return;
  }

  // Le heartbeat continue même quand la file d'alertes patiente : c'est lui qui
  // signale que l'appareil est vivant, il ne doit pas dépendre du webhook.
  const uint32_t periode = (uint32_t)Stockage::reseau().heartbeatMinutes * 60000UL;
  if (maintenant - g_dernierHeartbeat >= periode) {
    g_dernierHeartbeat = maintenant;
    const char *url = Stockage::reseau().urlHeartbeat;
    if (url[0] == '\0') return;
    // Un GET nu ne disait pas quel socle battait : avec plusieurs appareils, le
    // serveur ne pouvait pas savoir lequel s'était tu. On joint l'identité et
    // l'essentiel de l'état, en paramètres d'URL pour rester lisible par
    // n'importe quel service de surveillance.
    String q = String(url);
    q += (q.indexOf('?') >= 0) ? "&" : "?";
    q += "id=" + g_id + "&v=" FW_VERSION "&uptime=" + String(marcheS());
    uint8_t enDefaut = 0;
    for (uint8_t z = 0; z < NB_ZONES; z++) {
      if (ctrl.zone[z].defaut != DEF_AUCUN) enDefaut++;
      q += "&t" + String(z + 1) + "=" +
           (isnan(ctrl.zone[z].temperature) ? String("") : String(ctrl.zone[z].temperature, 2));
    }
    q += "&defauts=" + String(enDefaut);
    q += "&alertes=" + String(Stockage::alertesEnAttente());
    envoyerHttp(q.c_str(), "", false);
  }
}

// --------------------------- point d'accès de configuration -----------------
// Un SSID par socle : deux appareils neufs allumés côte à côte doivent rester
// distinguables. Le suffixe est celui de l'identifiant (terraA1B2C3 → A1B2C3).
String ssidPointAcces() { return "terrarium-config-" + g_id.substring(5); }

void ouvrirPointAcces() {
  WiFi.mode(WIFI_AP);
  // Radio allumée : esp_random() tire maintenant du vrai hasard. Premier
  // passage, ou socle mis à jour depuis un firmware au mot de passe commun.
  if (Stockage::assurerMotDePasseAp())
    journal("Mot de passe du point d'acces tire pour ce socle (affiche sur l'ecran)");
  WiFi.softAP(ssidPointAcces().c_str(), Stockage::reseau().apMotDePasse);
  // Toute résolution de nom renvoie vers le socle : c'est ce qui fait apparaître
  // la page de configuration toute seule sur le téléphone (portail captif).
  g_dns.setErrorReplyCode(DNSReplyCode::NoError);
  g_dns.start(53, "*", WiFi.softAPIP());
  g_ap = true;
  g_connecte = true;
  // La raison d'une déconnexion dit au portail pourquoi un essai échoue.
  static bool suiviPose = false;
  if (!suiviPose) {
    suiviPose = true;
    WiFi.onEvent(
        [](WiFiEvent_t, WiFiEventInfo_t info) {
          if (g_portail != PORTAIL_ESSAI) return;
          g_portailRaison = info.wifi_sta_disconnected.reason;
          if (g_portailCoupures < 255) g_portailCoupures = (uint8_t)(g_portailCoupures + 1);
        },
        ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  }
  // Liste des réseaux prête quand le téléphone ouvre la page.
  WiFi.scanNetworks(true);
}

// L'essai lancé par le portail, suivi sans bloquer. Réussi : les identifiants
// sont enregistrés, la page a quelques secondes pour le lire, puis le socle
// redémarre en mode station (services, heure, MQTT repartent proprement).
// Raté : la raison est classée pour que la page dise quoi corriger.
void suivrePortail(uint32_t maintenant) {
  if (g_portail == PORTAIL_OK && maintenant - g_portailDebut > PORTAIL_REDEMARRAGE_MS) {
    journal("Portail : redemarrage en mode station");
    delay(200);
    ESP.restart();
  }
  if (g_portail != PORTAIL_ESSAI) return;
  if (WiFi.status() == WL_CONNECTED) {
    ReglagesReseau &r = Stockage::reseau();
    snprintf(r.ssid, sizeof r.ssid, "%s", g_portailSsid);
    snprintf(r.motDePasse, sizeof r.motDePasse, "%s", g_portailMdp);
    Stockage::sauverReseau();
    memset(g_portailMdp, 0, sizeof g_portailMdp);
    g_portail = PORTAIL_OK;
    g_portailDebut = maintenant;
    journal("Portail : Wi-Fi '%s' rejoint (%d dBm, %s)", g_portailSsid, (int)WiFi.RSSI(),
            WiFi.localIP().toString().c_str());
    return;
  }
  // Raisons ESP-IDF : 2, 14, 15, 202, 204 = authentification ; 201, 210, 211 =
  // réseau introuvable (absent, ou en 5 GHz seulement). Trois coupures de la
  // même tentative, ou vingt secondes sans réponse, et l'on s'arrête.
  const uint8_t raison = g_portailRaison;
  const bool mdp = raison == 2 || raison == 14 || raison == 15 || raison == 202 || raison == 204;
  const bool introuvable = raison == 201 || raison == 210 || raison == 211;
  if (g_portailCoupures < 3 && maintenant - g_portailDebut < PORTAIL_DELAI_MS) return;
  g_portailErreur = mdp ? "mdp" : introuvable ? "introuvable" : "delai";
  g_portail = PORTAIL_ECHEC;
  memset(g_portailMdp, 0, sizeof g_portailMdp);
  WiFi.disconnect(false, false);
  WiFi.mode(WIFI_AP);
  journal("Portail : echec vers '%s' (%s, raison %u)", g_portailSsid, g_portailErreur, (unsigned)raison);
}

// --------------------------- démarrage des services -------------------------
void lancerServices() {
  const ReglagesReseau &r = Stockage::reseau();

  // Un nom par socle (terraA1B2C3.local) : avec « terrarium.local » pour tous,
  // deux socles sur le même réseau se masquaient l'un l'autre.
  MDNS.begin(g_id.c_str());
  MDNS.addService("http", "tcp", 80);
  MDNS.addServiceTxt("http", "tcp", "modele", "socle-chauffant");
  MDNS.addServiceTxt("http", "tcp", "version", FW_VERSION);

  serveur.on("/", HTTP_GET, routeRacine);
  serveur.on("/interface", HTTP_GET, routeInterface);
  serveur.on("/api/wifi/reseaux", HTTP_GET, routeWifiReseaux);
  serveur.on("/api/wifi/etat", HTTP_GET, routeWifiEtat);
  serveur.on("/api/wifi", HTTP_POST, routeWifiPost);
  serveur.on("/api/defi", HTTP_GET, routeDefi);
  serveur.on("/api/premier-acces", HTTP_POST, routePremierAcces);
  serveur.on("/api/session", HTTP_POST, routeSession);
  serveur.on("/api/deconnexion", HTTP_POST, routeDeconnexion);
  serveur.on("/api/status", HTTP_GET, routeStatus);
  serveur.on("/api/history", HTTP_GET, routeHistory);
  serveur.on("/api/history.csv", HTTP_GET, routeHistoryCsv);
  serveur.on("/api/history", HTTP_DELETE, routeHistoryDelete);
  serveur.on("/api/config", HTTP_POST, routeConfig);
  serveur.on("/api/reset", HTTP_POST, routeReset);
  serveur.on("/api/service", HTTP_DELETE, routeServiceFermer);
  serveur.on("/api/autotune", HTTP_POST, routeAutotune);
  serveur.on("/api/autotune", HTTP_DELETE, routeAutotuneStop);
  serveur.on("/api/globaux", HTTP_GET, routeGlobauxGet);
  serveur.on("/api/globaux", HTTP_POST, routeGlobauxPost);
  serveur.on("/api/redemarrer", HTTP_POST, routeRedemarrer);
  serveur.on("/api/maj", HTTP_POST, routeMajFin, routeMajFragment);
  serveur.on("/api/maj-distante", HTTP_POST, routeMajDistante);
  serveur.on("/api/majauto", HTTP_GET, routeMajAutoGet);
  serveur.on("/api/majauto", HTTP_POST, routeMajAutoPost);
  serveur.on("/api/sondes", HTTP_GET, routeSondesGet);
  serveur.on("/api/sondes", HTTP_POST, routeSondesPost);
  serveur.on("/api/identifier", HTTP_POST, routeIdentifierPost);
  serveur.on("/api/identifier", HTTP_DELETE, routeIdentifierDelete);
  serveur.on("/api/rapport", HTTP_GET, routeRapportGet);
  serveur.on("/api/rapport", HTTP_POST, routeRapportPost);
  serveur.on("/api/jours", HTTP_GET, routeJoursGet);
  serveur.on("/api/essai", HTTP_GET, routeEssaiGet);
  serveur.on("/api/essai", HTTP_POST, routeEssaiPost);
  serveur.on("/api/essai", HTTP_DELETE, routeEssaiDelete);
  serveur.on("/api/calibrer", HTTP_POST, routeCalibrerPost);
  serveur.on("/api/sauvegarde", HTTP_GET, routeSauvegardeGet);
  serveur.on("/api/sauvegarde", HTTP_POST, routeSauvegardePost);
  serveur.on("/api/reseau", HTTP_GET, routeReseauGet);
  serveur.on("/api/reseau", HTTP_POST, routeReseauPost);
  serveur.on("/api/journal", HTTP_GET, routeJournalGet);
  serveur.on("/api/journal", HTTP_DELETE, routeJournalDelete);
  serveur.on("/api/stats", HTTP_GET, routeStats);
  serveur.on("/api/maintenance", HTTP_POST, routeMaintenance);
  serveur.on("/api/coredump", HTTP_GET, routeCoredumpGet);
  serveur.on("/api/coredump", HTTP_DELETE, routeCoredumpDelete);
  serveur.on("/metrics", HTTP_GET, routeMetrics);
  // Application installable : manifeste et agent de service minimal.
  serveur.on("/manifest.json", HTTP_GET, []() {
    serveur.send(200, "application/manifest+json",
                 "{\"name\":\"Thermostat terrarium\",\"short_name\":\"Terrarium\","
                 "\"start_url\":\"/\",\"display\":\"standalone\",\"background_color\":\"#f3f5f7\","
                 "\"theme_color\":\"#f3f5f7\",\"icons\":[{\"src\":\"/icone.svg\",\"sizes\":\"any\","
                 "\"type\":\"image/svg+xml\",\"purpose\":\"any\"}]}");
  });
  serveur.on("/icone.svg", HTTP_GET, []() {
    serveur.send(200, "image/svg+xml",
                 "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512'>"
                 "<rect width='512' height='512' rx='112' fill='#15803d'/>"
                 "<rect x='206' y='60' width='100' height='280' rx='50' fill='#fff' fill-opacity='.94'/>"
                 "<circle cx='256' cy='376' r='94' fill='#fff' fill-opacity='.94'/>"
                 "<rect x='237' y='128' width='38' height='224' fill='#f59e0b'/>"
                 "<circle cx='256' cy='376' r='54' fill='#f59e0b'/></svg>");
  });
  serveur.on("/sw.js", HTTP_GET, []() {
    serveur.send(200, "application/javascript", "self.addEventListener('fetch',function(e){});");
  });
  serveur.onNotFound([]() {
    // Portail captif : en mode point d'accès, les sondes de connectivité du
    // téléphone (/generate_204, /hotspot-detect.html, /connecttest.txt…)
    // tombent ici et sont renvoyées vers la page de configuration, que le
    // système ouvre alors de lui-même.
    if (g_ap) {
      serveur.sendHeader("Location", "http://" + WiFi.softAPIP().toString() + "/", true);
      serveur.send(302, "text/plain", "");
      return;
    }
    serveur.send(404, "text/plain", "Page inconnue");
  });
  const char *entetes[] = { "X-Terrarium", "Authorization", "Cookie" };
  serveur.collectHeaders(entetes, 3);
  serveur.begin();

  // L'OTA réseau n'est démarrée QUE si elle est protégée. Sans mot de passe,
  // n'importe qui sur le réseau local peut réécrire le firmware d'un appareil
  // dont dépend un animal vivant — un simple invité du WiFi, une caméra
  // compromise. Il reste toujours un chemin pour la remettre en service sans
  // câble : /api/maj téléverse un firmware depuis le navigateur, protégé par
  // l'authentification de l'interface web.
  // Avec une clé de signature compilée, ArduinoOTA reste éteinte quel que soit
  // le mot de passe : elle écrit l'image telle quelle, sans vérifier de
  // signature, et contournerait donc l'exigence. Restent /api/maj et la mise à
  // jour tirée, qui vérifient la signature et la version.
  g_otaLancee = false;
  if (OTA_CLE_PUBLIQUE[0]) {
    if (r.otaMotDePasse[0])
      journal("OTA reseau (ArduinoOTA) coupee : images signees exigees, elle ne verifie pas les signatures");
  } else if (r.otaMotDePasse[0]) {
    ArduinoOTAClass &ota = otaReseau();
    ota.setHostname(g_id.c_str());
    ota.setPassword(r.otaMotDePasse);
    // Même régimes que les autres chemins : régulation à chaque bloc reçu,
    // chauffage coupé pour la vérification finale (Update.end, juste après le
    // dernier bloc) et le redémarrage qui suit onEnd.
    ota.onStart([]() {
      regimeMaj(REGIME_FLUX);
      journal("OTA demarree");
    });
    ota.onEnd([]() { journal("OTA terminee"); });
    ota.onError([](ota_error_t e) {
      regimeMaj(REGIME_NORMAL);
      journal("OTA en echec (code %d)", (int)e);
    });
    ota.onProgress([](unsigned int recu, unsigned int total) {
      if (total && recu >= total) regimeMaj(REGIME_COUPE);
      tourPendantMaj();
    });
    ota.begin();
    g_otaLancee = true;
  } else {
    journal(
        "OTA reseau desactivee : aucun mot de passe. `motdepasse ota <mdp>` ou "
        "onglet Reseau pour l'activer. La mise a jour par le navigateur reste disponible.");
  }

  if (!g_ap) configTzTime(r.fuseau, r.ntp, "pool.ntp.org");
  g_servicesLances = true;
}

}  // namespace

// ============================================================================
namespace Reseau {

String identifiant() { return g_id; }

void demarrer() {
  // Lue dans l'eFuse : avec le cœur ESP32 3.x, WiFi.macAddress() ne renvoie
  // rien tant que l'interface Wi-Fi n'est pas démarrée, et le tableau restait
  // non initialisé — l'identifiant changeait d'une compilation à l'autre.
  uint8_t mac[6] = { 0 };
  esp_read_mac(mac, ESP_MAC_WIFI_STA);
  char b[16];
  snprintf(b, sizeof b, "terra%02X%02X%02X", mac[3], mac[4], mac[5]);
  g_id = String(b);

  ReglagesReseau &r = Stockage::reseau();
  r.mqttActif = r.mqttHote[0] != '\0';

  if (r.ssid[0] == '\0') {
    // Aucun réseau configuré : on ouvre un point d'accès pour permettre la
    // configuration depuis un téléphone, sans câble ni recompilation.
    ouvrirPointAcces();
    journal("Point d'acces de configuration ouvert (SSID %s)", ssidPointAcces().c_str());
    lancerServices();
    return;
  }

  WiFi.mode(WIFI_STA);
  WiFi.setHostname(g_id.c_str());
  WiFi.setAutoReconnect(true);
  WiFi.begin(r.ssid, r.motDePasse);
  g_debutConnexion = millis();
}

void boucle(uint32_t maintenant) {
  mouchard(Traces::WIFI);
  if (!g_ap) {
    const bool ok = WiFi.status() == WL_CONNECTED;
    if (ok && !g_connecte) {
      g_connecte = true;
      if (g_wifiPerduA) {
        Suivi::noterRetour(g_cpt.wifiReco, g_cpt.wifiCoupeS, g_wifiPerduA, maintenant);
        g_wifiPerduA = 0;
      }
      journal("WiFi connecte a %s, adresse %s", WiFi.SSID().c_str(), WiFi.localIP().toString().c_str());
      if (!g_servicesLances) lancerServices();
    } else if (!ok && g_connecte) {
      g_connecte = false;
      g_wifiPerduA = maintenant ? maintenant : 1;
      // Sans Wi-Fi, MQTT est coupé aussi : sa coupure commence ici, pas au
      // moment où le Wi-Fi revenu permettra de la constater.
      if (g_mqttEtaitConnecte && !g_mqttPerduA) g_mqttPerduA = g_wifiPerduA;
      journal("WiFi perdu — la regulation continue en autonome");
    }
    if (!ok && maintenant - g_dernierEssai > 20000) {
      g_dernierEssai = maintenant;
      WiFi.disconnect();
      // Réseau de secours enregistré : un essai sur deux. Une box changée, un
      // répéteur éteint, et le socle retrouve quand même un chemin.
      const ReglagesReseau &rr = Stockage::reseau();
      g_essaiSecours = rr.ssid2[0] ? !g_essaiSecours : false;
      if (g_essaiSecours)
        WiFi.begin(rr.ssid2, rr.motDePasse2);
      else
        WiFi.begin(rr.ssid, rr.motDePasse);
    }
    // Jamais connecté après 3 min : le SSID est probablement faux, on ouvre le
    // point d'accès de secours plutôt que de rester inaccessible.
    if (!g_servicesLances && !ok && maintenant - g_debutConnexion > 180000) {
      ouvrirPointAcces();
      journal("Connexion impossible : point d'acces de secours ouvert (SSID %s)", ssidPointAcces().c_str());
      lancerServices();
    }
  }

  if (g_ap) suivrePortail(maintenant);
  if (g_servicesLances) {
    mouchard(Traces::WEB);
    if (g_ap) g_dns.processNextRequest();
    serveur.handleClient();
    // La clé compilée rend ce test faux dès la compilation : c'est ce qui laisse
    // l'éditeur de liens retirer ArduinoOTA (voir otaReseau()).
    if (!OTA_CLE_PUBLIQUE[0] && g_otaLancee) otaReseau().handle();
  }
  gererMqtt(maintenant);
  mouchard(Traces::ENVOI_HTTP);
  gererEnvois(maintenant);
  mouchard(Traces::MAJ_AUTO);
  gererMajAuto(maintenant);
  mouchard(Traces::BOUCLE);
  // Accès support échu : la session est retirée (écran, NVS, santé).
  if (maintenant - g_dernierControleService >= 10000) {
    g_dernierControleService = maintenant;
    Protocole::SessionService &sv = Stockage::service();
    if (sv.cle[0] && ::heureFiable() && (uint32_t)time(nullptr) >= sv.jusqua) {
      memset(&sv, 0, sizeof sv);
      Stockage::sauverService();
      g_santeAPublier = true;
      journal("Acces support echu : ferme");
    }
    // Suivi rapproché : fin datée dès que l'heure est connue, coupé à l'échéance.
    if (Suivi::entretenir(Stockage::suivi(), ::heureFiable(), (uint32_t)time(nullptr))) {
      const bool actif = Suivi::actif(Stockage::suivi());
      if (!actif) journal("Suivi rapproche echu : coupe");
      Stockage::sauverSuivi();
      appliquerSuivi();
    }
  }
}

// --- suivi rapproché : ce que le reste du firmware y verse ------------------------
void noterTour(uint32_t ms) {
  Suivi::noterTour(g_cpt, ms);
  if (ms > g_boucleSuiviMs) g_boucleSuiviMs = (uint16_t)(ms > 0xFFFFUL ? 0xFFFFUL : ms);
}

void noterLectureInvalide(uint8_t z) { Suivi::noterLectureInvalide(g_cpt, z); }

void santeAPublier() { g_santeAPublier = true; }

void journalAPublier(const char *ligne) {
  if (Suivi::actif(Stockage::suivi())) Suivi::fileAjouter(g_fileJournal, ligne);
}

bool reglerSuivi(long periodeS, long jours) {
  if (!Suivi::regler(Stockage::suivi(), periodeS, jours, ::heureFiable(), (uint32_t)time(nullptr)))
    return false;
  Stockage::sauverSuivi();
  appliquerSuivi();
  if (periodeS)
    journal("Suivi rapproche active (console) : un releve toutes les %ld s pendant %ld jours", periodeS,
            jours);
  else
    journal("Suivi rapproche coupe (console)");
  return true;
}

String etatSuivi() {
  const Suivi::Reglage &r = Stockage::suivi();
  if (!Suivi::actif(r)) return String(F("Suivi rapproche : coupe"));
  String s = "Suivi rapproche : un releve toutes les " + String(r.periodeS) +
             " s sur <base>/suivi, journal et alertes publies";
  if (r.jusqua)
    s += ", jusqu'a l'epoch " + String(r.jusqua);
  else
    s += ", " + String(r.jours) + " jours a compter de la premiere heure connue";
  return s;
}

bool connecte() { return g_connecte && !g_ap; }

// État MQTT en quelques lettres, pour la dernière ligne de l'écran. Vide quand
// tout va bien (ou que MQTT n'est pas utilisé).
const char *etatCourtMqtt() {
  const ReglagesReseau &r = Stockage::reseau();
  if (!r.mqttActif || r.mqttHote[0] == '\0' || mqtt.connected() || !g_connecte || g_ap) return "";
  if (!g_echecMqtt.length()) return "MQTT ...";
  switch (g_etatMqtt) {
    case MQTT_CONNECT_BAD_CREDENTIALS:
    case MQTT_CONNECT_UNAUTHORIZED: return "MQTT MDP?";
    case MQTT_CONNECTION_TIMEOUT: return "MQTT MUET";
    case MQTT_CONNECT_FAILED: return g_echecTls ? "MQTT TLS" : "MQTT RES.";
    default: return "MQTT ERR";
  }
}

void publierRapport(const String &texte) {
  if (!mqtt.connected()) return;
  mqtt.publish((sujetBase() + "/rapport").c_str(), texte.c_str(), true);
}

// Bouton BOOT tenu 10 s : point d'accès de configuration, pour changer de box
// sans câble USB. Un redémarrage revient au fonctionnement normal.
void modeConfiguration() {
  if (g_ap) return;
  journal("Point d'acces de configuration ouvert a la demande (bouton) : %s", ssidPointAcces().c_str());
  WiFi.disconnect();
  if (mqtt.connected()) mqtt.disconnect();
  ouvrirPointAcces();
  if (!g_servicesLances) lancerServices();
}

String ssidConnecte() { return g_connecte && !g_ap ? WiFi.SSID() : String(""); }
int rssi() { return WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0; }

String etatMqtt() {
  const ReglagesReseau &r = Stockage::reseau();
  if (!r.mqttActif || r.mqttHote[0] == '\0') return "desactive";
  if (mqtt.connected()) return "connecte";
  if (g_echecMqtt.length()) return String("NON CONNECTE : ") + g_echecMqtt;
  return "pas encore connecte";
}
bool modePointAcces() { return g_ap; }
bool otaActive() { return g_otaLancee; }

String adresse() {
  if (g_ap) return WiFi.softAPIP().toString();
  return g_connecte ? WiFi.localIP().toString() : String("hors ligne");
}

String ssidConfiguration() { return ssidPointAcces(); }

void mettreAJour(const String &cible, bool forcer, char *erreur, size_t taille) {
  lancerMaj(cible, forcer, erreur, taille);
}

void verifierMaj() { g_verifDemandee = true; }
String etatMajAuto() { return majAutoJson(); }

// Improv Wi-Fi et commande « wifi » : on tente la connexion tout de suite, en
// gardant le point d'accès ouvert s'il l'était (AP+STA), pour pouvoir dire si
// les identifiants sont bons avant de les enregistrer.
bool essayerWifi(const char *ssid, const char *motDePasse, uint32_t delaiMs) {
  if (!ssid || !ssid[0]) return false;
  WiFi.mode(g_ap ? WIFI_AP_STA : WIFI_STA);
  WiFi.setHostname(g_id.c_str());
  WiFi.begin(ssid, motDePasse);
  const uint32_t debut = millis();
  while (millis() - debut < delaiMs) {
    esp_task_wdt_reset();
    const wl_status_t etat = WiFi.status();
    if (etat == WL_CONNECTED) {
      ReglagesReseau &r = Stockage::reseau();
      snprintf(r.ssid, sizeof r.ssid, "%s", ssid);
      snprintf(r.motDePasse, sizeof r.motDePasse, "%s", motDePasse ? motDePasse : "");
      Stockage::sauverReseau();
      journal("WiFi '%s' verifie et enregistre (adresse %s)", ssid, WiFi.localIP().toString().c_str());
      return true;
    }
    if (etat == WL_CONNECT_FAILED || etat == WL_NO_SSID_AVAIL) break;
    delay(100);
  }
  WiFi.disconnect(false, false);
  if (g_ap)
    WiFi.mode(WIFI_AP);
  else if (Stockage::reseau().ssid[0])
    WiFi.begin(Stockage::reseau().ssid, Stockage::reseau().motDePasse);
  return false;
}

// Suivi rapproché : l'alerte telle qu'elle part, aussi sur <base>/alerte. Au
// mieux : MQTT coupé, elle reste dans la file des envois et au journal.
void publierAlerteSuivie(const String &json) {
  if (Suivi::actif(Stockage::suivi()) && mqtt.connected())
    mqtt.publish((sujetBase() + "/alerte").c_str(), json.c_str());
}

void alerter(TypeNotif type, uint8_t zone, const String &texte) {
  const uint8_t iz = (zone < NB_ZONES) ? zone : NB_ZONES;
  const uint8_t it = (type < NB_TYPES_NOTIF) ? (uint8_t)type : (uint8_t)NOTIF_INFO;
  const uint32_t maintenant = millis();
  // Un défaut ou un rétablissement passe toujours : ce sont les seuls messages
  // qu'on ne peut pas se permettre de perdre. Une mise à jour aussi : annoncée,
  // installée ou abandonnée une fois par version, sa cadence est déjà bornée.
  // Le reste est limité en cadence.
  const bool prioritaire = (type == NOTIF_DEFAUT || type == NOTIF_RETABLI || type == NOTIF_MAJ);
  if (!prioritaire && g_derniereAlerte[iz][it] != 0 && maintenant - g_derniereAlerte[iz][it] < ANTISPAM_MS)
    return;
  g_derniereAlerte[iz][it] = maintenant;

  // Charge JSON plutôt qu'une ligne de texte : un serveur peut trier par
  // appareil, par zone et par nature sans avoir à analyser une phrase, et
  // plusieurs socles deviennent distinguables. Le texte lisible reste dedans.
  String j = "{\"appareil\":\"" + g_id + "\"";
  j += ",\"version\":\"" FW_VERSION "\"";
  j += ",\"horodatage\":\"" + (heureFiable() ? horodatage() : String("")) + "\"";
  j += ",\"heureFiable\":" + String(heureFiable() ? "true" : "false");
  j += ",\"type\":\"" + String(nomNotification(type)) + "\"";
  j += ",\"zone\":" + (zone < NB_ZONES ? String(zone + 1) : String("null"));
  if (zone < NB_ZONES) j += ",\"nomZone\":\"" + echapperJson(ctrl.cfg[zone].nom) + "\"";
  j += ",\"texte\":\"" + echapperJson(texte.c_str()) + "\"}";
  Stockage::alerteEmpiler(j);
  publierAlerteSuivie(j);
}

// Alerte de test (F18) : même file, même adresse, même format que les vraies ;
// sans anti-répétition (c'est une demande explicite), et notée au journal.
void alerteEssai() {
  String j = "{\"appareil\":\"" + g_id + "\"";
  j += ",\"version\":\"" FW_VERSION "\"";
  j += ",\"horodatage\":\"" + (heureFiable() ? horodatage() : String("")) + "\"";
  j += ",\"heureFiable\":" + String(heureFiable() ? "true" : "false");
  j += ",\"type\":\"ESSAI\",\"zone\":null";
  j += ",\"texte\":\"Alerte de test : ce socle sait te prevenir.\"}";
  Stockage::alerteEmpiler(j);
  publierAlerteSuivie(j);
  journal("Alerte de test demandee depuis l'application");
}

String empreinte(const String &texte) { return hacher(texte); }

String sante() { return corpsSante(); }

bool effacerCoredump() {
#if AVEC_COREDUMP
  if (esp_core_dump_image_check() != ESP_OK) return false;
  return esp_core_dump_image_erase() == ESP_OK;
#else
  return false;
#endif
}

// Publication « sur changement » : chaque zone est republiée dès que ce qu'on
// affiche a bougé (température au vingtième de degré, consigne, demande, tapis,
// défaut…), au plus toutes les PERIODE_MQTT_MIN_MS ; et de toute façon toutes
// les PERIODE_MQTT_MAX_MS, pour que l'application sache que le socle vit. Sur
// un broker facturé au trafic, c'est cinq à dix fois moins de messages qu'une
// cadence fixe, et l'application réagit en deux secondes au lieu de vingt.
void publierMqtt(bool forcer) {
  if (!mqtt.connected()) return;
  static uint32_t empreintes[NB_ZONES] = { 0 };
  static uint32_t dernieres[NB_ZONES] = { 0 };
  const uint32_t maintenant = millis();
  const String base = sujetBase();
  for (uint8_t z = 0; z < NB_ZONES; z++) {
    const ZoneEtat &s = ctrl.zone[z];
    const bool chauffe = ctrl.tapisActif() >= 0 && ZONE_DE_TAPIS[ctrl.tapisActif()] == z;
    // Empreinte de ce qui est publié, arrondi comme à l'affichage.
    uint32_t e = 2166136261u;
    auto melanger = [&](uint32_t v) { e = (e ^ v) * 16777619u; };
    melanger((uint32_t)(int32_t)lroundf((isnan(s.temperature) ? -1000.0f : s.temperature) * 20));
    melanger((uint32_t)(int32_t)lroundf((isnan(s.consigneEff) ? -1000.0f : s.consigneEff) * 10));
    melanger((uint32_t)lroundf(s.demande * 50));
    melanger((uint32_t)lroundf(ctrl.duty(z) / 5));
    melanger((uint32_t)(chauffe ? 1 : 0) | ((uint32_t)s.defaut << 1) | ((uint32_t)s.autotune << 5) |
             ((uint32_t)(s.deriveActive ? 1 : 0) << 8) | ((uint32_t)(s.tropChaudActif ? 1 : 0) << 9) |
             ((uint32_t)s.regul.modele().appris << 10));
    // La plaque apprise (vitesse de chauffe, retard de la sonde) : republiée
    // dès qu'un apprentissage la change, pour le rapport de rodage de l'atelier.
    const ModelePlaque &plaque = s.regul.modele();
    melanger((uint32_t)lroundf(plaque.gain * 6000.0f) ^ ((uint32_t)lroundf(plaque.retard) << 20));
    melanger((uint32_t)lroundf(ctrl.cfg[z].consigneJour * 10) ^
             ((uint32_t)lroundf(ctrl.cfg[z].consigneNuit * 10) << 16));
    const String moment = champsMoment(z);  // consigne suivante et son heure, plage, vacances
    for (size_t i = 0; i < moment.length(); i++) melanger((uint8_t)moment[i]);
    const bool change = e != empreintes[z];
    const uint32_t depuis = maintenant - dernieres[z];
    if (!forcer && !(change && depuis >= PERIODE_MQTT_MIN_MS) && depuis < PERIODE_MQTT_MAX_MS &&
        dernieres[z] != 0)
      continue;
    empreintes[z] = e;
    dernieres[z] = maintenant ? maintenant : 1;
    String j = "{\"temp\":" + String(isnan(s.temperature) ? 0.0f : s.temperature, 2);
    j += ",\"consigne\":" + String(isnan(s.consigneEff) ? ctrl.cfg[z].consigneJour : s.consigneEff, 2);
    j += ",\"demande\":" + String((int)lroundf(s.demande * 100));
    j += ",\"charge\":" + String((int)lroundf(ctrl.duty(z)));
    j += ",\"chauffe\":\"" + String(chauffe ? "1" : "0") + "\"";
    j += ",\"defaut\":\"" + String(s.defaut != DEF_AUCUN ? "1" : "0") + "\"";
    j += ",\"defaut_libelle\":\"" + String(nomDefaut(s.defaut)) + "\"";
    // Sans ces trois drapeaux, l'application ne les apprenait que par la
    // réponse « etat » et les perdait à la publication suivante.
    j += ",\"autotune\":\"" + String((s.autotune == AT_ATTENTE || s.autotune == AT_OSCILLE) ? "1" : "0") +
         "\"";
    j += ",\"plaque\":\"" + String(plaque.appris ? "1" : "0") + "\"";  // 3.6 : plaque apprise
    // 3.6 : le modèle de la plaque, appris ou du prototype : °C/min gagnés à
    // pleine puissance, et secondes de retard entre la chauffe et la sonde.
    j += ",\"plaque_gain\":" + String(plaque.gain * 60.0f, 2);
    j += ",\"plaque_retard\":" + String((int)lroundf(plaque.retard));
    j += ",\"derive\":\"" + String(s.deriveActive ? "1" : "0") + "\"";
    j += ",\"trop_chaud\":\"" + String(s.tropChaudActif ? "1" : "0") + "\"";
    j += ",\"jour\":" + String(ctrl.cfg[z].consigneJour, 1);
    j += ",\"nuit\":" + String(ctrl.cfg[z].consigneNuit, 1);
    j += moment + "}";
    mqtt.publish((base + "/zone" + String(z + 1) + "/etat").c_str(), j.c_str(), true);
  }
}

}  // namespace Reseau
