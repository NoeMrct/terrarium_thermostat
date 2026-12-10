/* Banc d'essai du canal de commande (protocole.cpp), contre le VRAI code du
   firmware et non une maquette : jeton exigé ou non selon l'action, bornes des
   réglages, réponses rejouées sans effet, charges hostiles (JSON tronqué,
   nombres absurdes, chaînes trop longues), action « maj ».

     make protocole */
#include "socle-factice.h"
#include "../src/signature.h"
#include <cmath>
#include <cstdlib>

static int g_echecs = 0, g_total = 0;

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

static bool contient(const std::string &s, const char *m) { return s.find(m) != std::string::npos; }

static void cmd(SocleFactice &s, const char *json) { Protocole::traiterCommande(s, json, strlen(json)); }

// La valeur texte d'un champ d'une réponse (sans échappement : des chiffres hexadécimaux).
static std::string champ(const std::string &json, const char *nom) {
  const std::string m = std::string("\"") + nom + "\":\"";
  const size_t i = json.find(m);
  if (i == std::string::npos) return "";
  const size_t debut = i + m.size();
  return json.substr(debut, json.find('"', debut) - debut);
}

// Le mot de passe de la page locale que masque une réponse « motdepasse-local »,
// relu avec la clé qui a signé la commande : ce que font le serveur et l'application.
static std::string demasquer(const std::string &reponse, const char *cle) {
  const std::string chiffre = champ(reponse, "motDePasseChiffre"),
                    message = "motdepasse-local|" + champ(reponse, "sel");
  uint8_t masque[32];
  Signature::hmacSha256((const uint8_t *)cle, strlen(cle), (const uint8_t *)message.data(), message.size(),
                        masque);
  std::string clair;
  for (size_t i = 0; i + 1 < chiffre.size(); i += 2)
    clair += (char)(strtol(chiffre.substr(i, 2).c_str(), nullptr, 16) ^ masque[i / 2]);
  return clair;
}

// Enveloppe signée du protocole 4, telle que l'application la construit.
static std::string signe(const std::string &commande, const char *cle = "SIMULATIONTESTJETON00001") {
  uint8_t mac[32];
  Signature::hmacSha256((const uint8_t *)cle, strlen(cle), (const uint8_t *)commande.data(), commande.size(),
                        mac);
  char hex[65];
  Signature::hex(mac, hex);
  std::string echappee;
  for (char c : commande) {
    if (c == '"' || c == '\\') echappee += '\\';
    echappee += c;
  }
  return std::string("{\"c\":\"") + echappee + "\",\"sig\":\"" + hex + "\"}";
}
static std::string hexDe(const char *texte) {
  uint8_t e[32];
  Signature::sha256((const uint8_t *)texte, strlen(texte), e);
  char h[65];
  Signature::hex(e, h);
  return h;
}

int main() {
  printf("=== Canal de commande ===\n");
  SocleFactice s;

  // --- lecture sans jeton -------------------------------------------------
  cmd(s, "{\"req\":\"1\",\"action\":\"version\"}");
  VERIFIE(contient(s.derniere(), "\"ok\":true") && contient(s.derniere(), "\"proto\":3"),
          "version se lit sans jeton");
  cmd(s, "{\"req\":\"2\",\"action\":\"etat\"}");
  VERIFIE(contient(s.derniere(), "\"zones\":[") && contient(s.derniere(), "\"req\":\"2\""),
          "etat se lit sans jeton");
  cmd(s, "{\"req\":\"3\",\"action\":\"stats\"}");
  VERIFIE(contient(s.derniere(), "\"ok\":true"), "stats se lit sans jeton");
  cmd(s, "{\"req\":\"4\",\"action\":\"historique\",\"heures\":48,\"max\":50}");
  VERIFIE(contient(s.derniere(), "\"heures\":48") && contient(s.derniere(), "\"n\":50"),
          "historique transmet heures et max");
  cmd(s, "{\"req\":\"5\",\"action\":\"historique\",\"heures\":-3,\"max\":100000}");
  VERIFIE(contient(s.derniere(), "\"heures\":24") && contient(s.derniere(), "\"n\":120") &&
              contient(s.derniere(), "\"decalage\":0"),
          "historique : bornes absurdes ramenées aux valeurs par défaut");
  cmd(s, "{\"req\":\"5b\",\"action\":\"historique\",\"heures\":15,\"max\":180,\"decalage\":30}");
  VERIFIE(contient(s.derniere(), "\"decalage\":30"), "historique : fenêtre plus ancienne (decalage)");
  cmd(s, "{\"req\":\"5c\",\"action\":\"historique\",\"decalage\":9999}");
  VERIFIE(contient(s.derniere(), "\"decalage\":0"), "historique : decalage absurde ramené à 0");
  VERIFIE(contient(s.derniere(), "\"toutes\":false"), "historique : cinq colonnes par défaut");
  cmd(s, "{\"req\":\"5d\",\"action\":\"historique\",\"heures\":1,\"max\":60,\"colonnes\":\"toutes\"}");
  VERIFIE(contient(s.derniere(), "\"toutes\":true") && contient(s.derniere(), "\"ok\":true"),
          "historique : \"colonnes\":\"toutes\" (demande, défaut, chauffe), sans code");
  cmd(s, "{\"req\":\"5e\",\"action\":\"plantages\"}");
  VERIFIE(contient(s.derniere(), "\"ok\":true") && contient(s.derniere(), "\"plantages\":[{"),
          "plantages : lecture seule, sans code");

  // --- jeton --------------------------------------------------------------
  s.vider();
  cmd(s, "{\"req\":\"10\",\"action\":\"reset\"}");
  VERIFIE(
      contient(s.derniere(), "jeton invalide") && s.actions.size() == 1 && contient(s.actions[0], "journal"),
      "action modifiante sans jeton : refusée et journalisée");
  cmd(s, "{\"req\":\"11\",\"action\":\"reset\",\"jeton\":\"SIMULATIONTESTJETON0000X\"}");
  VERIFIE(contient(s.derniere(), "jeton invalide"), "jeton d'un caractère faux : refusé");
  cmd(s, "{\"req\":\"12\",\"action\":\"reset\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "\"ok\":true") &&
              s.actions.back() == "journal Defauts leves via le canal de commande",
          "bon jeton : défauts levés");

  // --- protocole 4 : commandes signées -------------------------------------
  {
    VERIFIE(hexDe("abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            "SHA-256(« abc ») : vecteur de la FIPS 180-2");
    uint8_t mac[32];
    char h[65];
    Signature::hmacSha256((const uint8_t *)"Jefe", 4, (const uint8_t *)"what do ya want for nothing?", 28,
                          mac);
    Signature::hex(mac, h);
    VERIFIE(std::string(h) == "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
            "HMAC-SHA256 : cas 2 de la RFC 4231");
    uint8_t longue[131];
    memset(longue, 0xaa, sizeof longue);
    const char *m6 = "Test Using Larger Than Block-Size Key - Hash Key First";
    Signature::hmacSha256(longue, sizeof longue, (const uint8_t *)m6, strlen(m6), mac);
    Signature::hex(mac, h);
    VERIFIE(std::string(h) == "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54",
            "HMAC-SHA256 : clé plus longue qu'un bloc (cas 6 de la RFC 4231)");

    s.vider();
    s.heure = true;
    std::string e = signe("{\"req\":\"s1\",\"action\":\"reset\",\"ts\":1760000030}");
    cmd(s, e.c_str());
    VERIFIE(contient(s.derniere(), "\"ok\":true") && contient(s.derniere(), "\"req\":\"s1\"") &&
                s.actions.back() == "journal Defauts leves via le canal de commande",
            "commande signée, sans le code en clair : acceptée");
    e = signe("{\"req\":\"s2\",\"action\":\"reset\",\"ts\":1760000030}", "SIMULATIONTESTJETON0000X");
    cmd(s, e.c_str());
    VERIFIE(contient(s.derniere(), "signature invalide") && contient(s.derniere(), "\"req\":\"s2\"") &&
                contient(s.actions.back(), "signature invalide"),
            "signée avec un autre code : refusée, journalisée, avec son req");
    e = signe("{\"req\":\"s3\",\"action\":\"reset\",\"ts\":1760000030}");
    e[e.size() - 3] = e[e.size() - 3] == 'a' ? 'b' : 'a';
    cmd(s, e.c_str());
    VERIFIE(contient(s.derniere(), "signature invalide"), "signature altérée d'un chiffre : refusée");
    e = signe("{\"req\":\"s4\",\"action\":\"reset\",\"ts\":1759990000}");
    cmd(s, e.c_str());
    VERIFIE(contient(s.derniere(), "perimee"), "signée mais vieille de 3 h : refusée (rejeu)");
    e = signe("{\"req\":\"s5\",\"action\":\"reset\"}");
    cmd(s, e.c_str());
    VERIFIE(contient(s.derniere(), "perimee"),
            "signée sans heure alors que le socle est à l'heure : refusée");
    s.heure = false;
    e = signe("{\"req\":\"s6\",\"action\":\"reset\",\"ts\":1759990000}");
    cmd(s, e.c_str());
    VERIFIE(contient(s.derniere(), "\"ok\":true"), "socle sans heure fiable : l'heure n'est pas exigée");
    s.heure = true;
    cmd(s, "{\"c\":\"{\\\"req\\\":\\\"s7\\\"\",\"sig\":\"00\"}");
    VERIFIE(contient(s.derniere(), "signature invalide"), "enveloppe mal formée : refusée sans planter");
    e = signe("{\"req\":\"s8\",\"action\":\"version\",\"ts\":1760000000}");
    cmd(s, e.c_str());
    VERIFIE(contient(s.derniere(), "\"proto\":"), "une lecture signée passe aussi");
  }

  // --- rejouée sans effet --------------------------------------------------
  s.vider();
  cmd(s, "{\"req\":\"20\",\"action\":\"redemarrer\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  cmd(s, "{\"req\":\"20\",\"action\":\"redemarrer\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  int redemarrages = 0;
  for (const auto &a : s.actions)
    if (a == "redemarrer") redemarrages++;
  VERIFIE(redemarrages == 1 && s.reponses.size() == 2 && s.reponses[0] == s.reponses[1],
          "même req livrée deux fois : une seule exécution, même réponse");
  cmd(s, "{\"action\":\"version\"}");
  cmd(s, "{\"action\":\"version\"}");
  VERIFIE(s.reponses.size() == 4, "sans req : jamais considérée comme un doublon");
  Protocole::oublierReponses();
  s.vider();
  for (int i = 0; i < 9; i++) {
    char j[80];
    snprintf(j, sizeof j, "{\"req\":\"r%d\",\"action\":\"version\"}", i);
    cmd(s, j);
  }
  s.vider();
  cmd(s, "{\"req\":\"r0\",\"action\":\"etat\"}");
  VERIFIE(contient(s.derniere(), "\"zones\""),
          "la mémoire des réponses ne garde que les 8 dernières (r0 oubliée, donc rejouée)");

  // --- zone ----------------------------------------------------------------
  s.vider();
  cmd(s,
      "{\"req\":\"30\",\"action\":\"zone\",\"z\":0,\"jour\":31.5,\"nuit\":26,\"nom\":\"Point "
      "chaud\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "\"ok\":true") && fabsf(s.zones[0].consigneJour - 31.5f) < 1e-4f &&
              strcmp(s.zones[0].nom, "Point chaud") == 0 && s.zonesSauvees == 1,
          "zone : consignes et nom écrits puis sauvés");
  cmd(s, "{\"req\":\"31\",\"action\":\"zone\",\"z\":0,\"jour\":80,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "\"ok\":false") && fabsf(s.zones[0].consigneJour - 31.5f) < 1e-4f,
          "zone : consigne hors bornes refusée, rien n'est modifié");
  cmd(s, "{\"req\":\"32\",\"action\":\"zone\",\"z\":7,\"jour\":30,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "zone invalide"), "zone : index hors de la carte refusé");
  cmd(s,
      "{\"req\":\"33\",\"action\":\"zone\",\"z\":1,\"nom\":\"Nom beaucoup trop long pour tenir dans le champ "
      "prevu a cet effet\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(strlen(s.zones[1].nom) < sizeof s.zones[1].nom, "zone : nom trop long tronqué sans débordement");
  cmd(s, "{\"req\":\"34\",\"action\":\"zone\",\"z\":1,\"rampe\":-5,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(s.zones[1].rampeMinutes == 0 || contient(s.derniere(), "\"ok\":false"),
          "zone : rampe négative ne déborde pas en 65531");
  cmd(s,
      "{\"req\":\"35\",\"action\":\"zone\",\"z\":0,\"jour\":\"trente\",\"jeton\":"
      "\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "\"ok\":true") && fabsf(s.zones[0].consigneJour - 31.5f) < 1e-4f,
          "zone : champ du mauvais type ignoré");

  // --- globaux et alim -----------------------------------------------------
  s.vider();
  cmd(s, "{\"req\":\"40\",\"action\":\"globaux\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "\"amperes\":3.0") && s.globauxSauves == 0,
          "globaux sans champ : lecture seule");
  cmd(s,
      "{\"req\":\"41\",\"action\":\"globaux\",\"amperes\":5,\"entretienMin\":30,\"jeton\":"
      "\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "\"amperes\":5.0") && contient(s.derniere(), "\"zonesSimultanees\":2") &&
              s.globauxSauves == 1,
          "globaux : 5 A → deux zones simultanées");
  cmd(s, "{\"req\":\"42\",\"action\":\"globaux\",\"amperes\":500,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "\"ok\":false") && fabsf(s.glob.courantAlimA - 5.0f) < 1e-4f,
          "globaux : ampérage absurde refusé");
  cmd(s,
      "{\"req\":\"43\",\"action\":\"globaux\",\"entretienMin\":-1,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "\"ok\":false"),
          "globaux : entretien négatif refusé (pas de débordement silencieux)");
  s.heure = false;
  cmd(s,
      "{\"req\":\"44\",\"action\":\"globaux\",\"saisonActive\":true,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "heure inconnue"), "globaux : cycle saisonnier refusé sans heure");
  s.heure = true;
  cmd(s,
      "{\"req\":\"45\",\"action\":\"globaux\",\"saisonActive\":true,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(s.glob.saisonActive && s.glob.saisonDebutEpoch == 1760000000u,
          "globaux : cycle saisonnier daté au moment de l'activation");
  cmd(s,
      "{\"req\":\"46\",\"action\":\"alim\",\"amperes\":3,\"watts\":20,\"jeton\":"
      "\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "\"zonesSimultanees\":1"), "alim : 3 A → une zone");
  cmd(s, "{\"req\":\"47\",\"action\":\"alim\",\"amperes\":0.1,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "amperage hors"), "alim : 0,1 A refusé");

  // --- actions simples -------------------------------------------------------
  s.vider();
  cmd(s, "{\"req\":\"50\",\"action\":\"entretien\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(s.actions.back() == "entretien 30", "entretien sans durée : durée par défaut des réglages globaux");
  cmd(s, "{\"req\":\"51\",\"action\":\"entretien\",\"minutes\":999,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "hors 0-240"), "entretien : 999 min refusées");
  cmd(s, "{\"req\":\"52\",\"action\":\"autotune\",\"z\":1,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(s.actions.back() == "autotune 1", "autotune lancé sur la zone 2");
  s.autotuneRefuse = true;
  cmd(s, "{\"req\":\"53\",\"action\":\"autotune\",\"z\":1,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "sonde en defaut"),
          "autotune : le refus du cœur de régulation est transmis tel quel");
  cmd(s, "{\"req\":\"54\",\"action\":\"stop-autotune\",\"z\":0,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(s.actions.back() == "stop-autotune 0", "stop-autotune");
  cmd(s, "{\"req\":\"55\",\"action\":\"effacer-historique\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(s.actions[s.actions.size() - 2] == "effacerHistorique", "effacer-historique");
  cmd(s, "{\"req\":\"56\",\"action\":\"nimporte\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "action inconnue"), "action inconnue");

  // --- maj -------------------------------------------------------------------
  s.vider();
  cmd(s, "{\"req\":\"60\",\"action\":\"maj\",\"version\":\"9.9.9\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "deja en 9.9.9") && s.actions.empty(),
          "maj : version déjà installée refusée");
  cmd(s,
      "{\"req\":\"61\",\"action\":\"maj\",\"version\":\"9.9.9\",\"forcer\":true,\"jeton\":"
      "\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "\"maj\":\"telechargement\"") && s.actions.back() == "maj 9.9.9 forcer",
          "maj : forcer réinstalle la même version");
  s.vider();
  cmd(s,
      "{\"req\":\"66\",\"action\":\"maj\",\"version\":\"9.9.8\",\"forcer\":true,\"jeton\":"
      "\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "plus ancienne que 9.9.9 : retour refuse") && s.actions.empty(),
          "maj : version plus ancienne refusée, même avec forcer (anti-retour)");
  cmd(s, "{\"req\":\"67\",\"action\":\"maj\",\"version\":\"9.9\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "version X.Y.Z attendue") && s.actions.empty(),
          "maj : version malformée refusée");
  cmd(s,
      "{\"req\":\"68\",\"action\":\"maj\",\"url\":\"https://github.com/NoeMrct/terrarium_thermostat/releases/"
      "download/v3.4.1/"
      "terrarium-3.4.1-firmware.bin\",\"forcer\":true,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "3.4.1 plus ancienne") && s.actions.empty(),
          "maj : URL d'une release plus ancienne refusée (étiquette lue)");
  cmd(s,
      "{\"req\":\"62\",\"action\":\"maj\",\"url\":\"https://pirate.example/"
      "fw.bin\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "hote non autorise"), "maj : URL hors des hôtes autorisés refusée");
  cmd(s,
      "{\"req\":\"63\",\"action\":\"maj\",\"url\":\"https://github.com/NoeMrct/terrarium_thermostat/releases/"
      "download/v10.0.0/terrarium-10.0.0-firmware.bin\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(!s.actions.empty() && contient(s.actions.back(), "maj https://github.com/"),
          "maj : URL GitHub d'une release plus récente acceptée");
  cmd(s, "{\"req\":\"64\",\"action\":\"maj\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "url ou version attendue"), "maj : sans cible");
  cmd(s, "{\"req\":\"65\",\"action\":\"maj\",\"version\":\"3.5.0\"}");
  VERIFIE(contient(s.derniere(), "jeton invalide"), "maj : exige le jeton");

  // --- mises à jour automatiques (F15) ---------------------------------------
  s.vider();
  cmd(s, "{\"req\":\"90\",\"action\":\"majauto\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "\"majAuto\":{\"actif\":true") && s.actions.empty(),
          "majauto : état, actives par défaut");
  cmd(s, "{\"req\":\"91\",\"action\":\"majauto\"}");
  VERIFIE(contient(s.derniere(), "jeton invalide"), "majauto : exige le jeton");
  cmd(s,
      "{\"req\":\"92\",\"action\":\"majauto\",\"op\":\"verifier\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(s.verifications == 1 && contient(s.derniere(), "\"verifications\":1"),
          "majauto verifier : lecture du manifeste demandée");
  cmd(s,
      "{\"req\":\"93\",\"action\":\"majauto\",\"op\":\"reporter\",\"jours\":7,\"jeton\":"
      "\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(s.majAuto.reporteeJusqua == s.maintenant + 7 * 86400u && s.majAutoSauves == 1 &&
              contient(s.derniere(), "\"ok\":true"),
          "majauto reporter 7 : report enregistré");
  cmd(s,
      "{\"req\":\"94\",\"action\":\"majauto\",\"op\":\"reporter\",\"jours\":31,\"jeton\":"
      "\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "0 (annuler) a 30") && s.majAuto.reporteeJusqua == s.maintenant + 7 * 86400u,
          "majauto reporter 31 : refusé, report inchangé");
  cmd(s,
      "{\"req\":\"95\",\"action\":\"majauto\",\"op\":\"reporter\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "0 (annuler) a 30"), "majauto reporter sans durée : refusé");
  cmd(s,
      "{\"req\":\"96\",\"action\":\"majauto\",\"op\":\"reporter\",\"jours\":0,\"jeton\":"
      "\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(s.majAuto.reporteeJusqua == 0, "majauto reporter 0 : report annulé");
  s.heure = false;
  cmd(s,
      "{\"req\":\"97\",\"action\":\"majauto\",\"op\":\"reporter\",\"jours\":3,\"jeton\":"
      "\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "heure inconnue") && s.majAuto.reporteeJusqua == 0,
          "majauto reporter sans heure fiable : refusé");
  s.heure = true;
  cmd(s,
      "{\"req\":\"98\",\"action\":\"majauto\",\"op\":\"installer\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "op : etat, verifier ou reporter"), "majauto : op inconnue refusée");
  cmd(s,
      "{\"req\":\"99\",\"action\":\"globaux\",\"majAuto\":false,\"majPlageDebut\":1320,\"majPlageFin\":120,"
      "\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(s.glob.majAutoCoupee && s.glob.majPlageDebut == 1320 && s.glob.majPlageFin == 120 &&
              contient(s.derniere(), "\"majAuto\":false"),
          "globaux : mises à jour automatiques coupées, plage 22:00-02:00");
  cmd(s,
      "{\"req\":\"100\",\"action\":\"globaux\",\"majPlageDebut\":120,\"jeton\":"
      "\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "Plage de mise a jour vide") && s.glob.majPlageDebut == 1320,
          "globaux : plage vide refusée, rien de changé");
  cmd(s, "{\"req\":\"101\",\"action\":\"globaux\",\"majAuto\":true,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(!s.glob.majAutoCoupee, "globaux : mises à jour automatiques réactivées");

  // --- charges hostiles --------------------------------------------------------
  s.vider();
  cmd(s, "{\"req\":\"70\",\"action\":\"etat\"");
  VERIFIE(contient(s.derniere(), "JSON invalide") && contient(s.derniere(), "\"req\":\"\""),
          "JSON tronqué : réponse d'erreur sans req");
  cmd(s, "[1,2,3]");
  VERIFIE(contient(s.derniere(), "JSON invalide"), "tableau à la place d'un objet");
  cmd(s, "");
  VERIFIE(contient(s.derniere(), "JSON invalide"), "charge vide");
  Protocole::traiterCommande(s, nullptr, 0);
  VERIFIE(contient(s.derniere(), "JSON invalide"), "pointeur nul");
  std::string longue = "{\"req\":\"";
  longue.append(500, 'x');
  longue += "\",\"action\":\"version\"}";
  cmd(s, longue.c_str());
  VERIFIE(contient(s.derniere(), "\"ok\":true") && s.derniere().size() < Protocole::TAILLE_REPONSE,
          "req de 500 caractères : réponse tronquée proprement, pas de débordement");
  cmd(s, "{\"req\":\"a\\\"b\",\"action\":\"version\"}");
  VERIFIE(contient(s.derniere(), "\"req\":\"a\\\"b\""), "req avec guillemet : échappée dans la réponse");
  cmd(s,
      "{\"req\":\"71\",\"action\":\"zone\",\"z\":1e30,\"jour\":30,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "\"ok\":false"), "zone : index 1e30 refusé");
  cmd(s,
      "{\"req\":\"72\",\"action\":\"zone\",\"z\":0,\"jour\":1e308,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "\"ok\":false"), "zone : consigne 1e308 refusée");
  cmd(s, "{\"req\":\"73\",\"action\":\"zone\",\"z\":0,\"jour\":null,\"jeton\":\"SIMULATIONTESTJETON00001\"}");
  VERIFIE(contient(s.derniere(), "\"ok\":true"), "zone : null ignoré");

  // --- protocole 4 : à distance, ce que la page locale savait faire (F1) ---
  {
    auto c = [&](const std::string &corps) {
      const std::string j = "{" + corps + ",\"jeton\":\"SIMULATIONTESTJETON00001\"}";
      cmd(s, j.c_str());
    };
    s.vider();
    c("\"req\":\"f1\",\"action\":\"sondes\",\"relire\":true");
    VERIFIE(contient(s.derniere(), "28FF0000000000A1") && s.actions.back() == "relire",
            "sondes : inventaire, bus relu sur demande");
    c("\"req\":\"f2\",\"action\":\"lier\",\"z\":1,\"rom\":\"28FF0000000000A1\"");
    VERIFIE(contient(s.derniere(), "\"ok\":true") && contient(s.derniere(), "liee a la zone 2"),
            "lier : une sonde présente se lie, message rendu");
    c("\"req\":\"f3\",\"action\":\"lier\",\"z\":5,\"rom\":\"28FF0000000000A1\"");
    VERIFIE(contient(s.derniere(), "zone invalide"), "lier : zone inexistante refusée");
    s.sondeAbsente = true;
    c("\"req\":\"f4\",\"action\":\"lier\",\"z\":0,\"rom\":\"28FF0000000000B2\"");
    VERIFIE(contient(s.derniere(), "\"ok\":false") && contient(s.derniere(), "absente"),
            "lier : sonde absente refusée avec la raison");
    s.sondeAbsente = false;
    c("\"req\":\"f5\",\"action\":\"identifier\",\"z\":0");
    c("\"req\":\"f6\",\"action\":\"stop-identifier\"");
    VERIFIE(s.actions.back() == "stop-identifier" && contient(s.reponses[s.reponses.size() - 2], "Serrez"),
            "identifier puis annuler");
    c("\"req\":\"f7\",\"action\":\"essai\",\"z\":1");
    VERIFIE(contient(s.derniere(), "Essai lance"), "essai : lancé sur une zone");
    VERIFIE(s.actions.back() == "essai 1", "essai : sans « banc », l'essai regarde la consigne du moment");
    c("\"req\":\"f7b\",\"action\":\"essai\",\"z\":0,\"banc\":true");
    VERIFIE(s.actions.back() == "essai 0 banc", "essai : « banc » passe au socle (atelier, sans l'heure)");
    c("\"req\":\"f7c\",\"action\":\"essai\",\"z\":0,\"banc\":\"oui\"");
    VERIFIE(s.actions.back() == "essai 0", "essai : « banc » doit être un booléen");
    c("\"req\":\"f8\",\"action\":\"essai\"");
    VERIFIE(contient(s.derniere(), "\"essai\":{"), "essai sans zone : où il en est");
    VERIFIE(contient(s.derniere(), "\"bilan\":{\"zone\":2,\"verdict\":\"ok\"") &&
                contient(s.derniere(), "\"pente\":0.57"),
            "essai : le dernier verdict en nombres (hausse, durée, pente)");
    c("\"req\":\"f9\",\"action\":\"stop-essai\"");
    VERIFIE(s.actions.back() == "stop-essai", "essai arrêté");
    c("\"req\":\"f10\",\"action\":\"calibrer\"");
    VERIFIE(contient(s.derniere(), "decalee"), "calibrer");
    c("\"req\":\"f11\",\"action\":\"rapport\"");
    VERIFIE(contient(s.derniere(), "\"texte\":\"Rapport"), "rapport : texte lisible à distance");
    c("\"req\":\"f12\",\"action\":\"rapport\",\"envoyer\":true");
    VERIFIE(s.actions.back() == "envoyerRapport", "rapport : envoi immédiat");
    c("\"req\":\"f13\",\"action\":\"jours\",\"n\":5000");
    VERIFIE(contient(s.derniere(), "\"n\":400") && contient(s.derniere(), "\"depuis\":0"),
            "jours : nombre borné");
    c("\"req\":\"f13b\",\"action\":\"jours\",\"n\":30,\"depuis\":30");
    VERIFIE(contient(s.derniere(), "\"depuis\":30"), "jours : page suivante (depuis)");
    c("\"req\":\"f14\",\"action\":\"journal\"");
    VERIFIE(contient(s.derniere(), "Demarrage"), "journal : la fin du journal");
    c("\"req\":\"f15\",\"action\":\"sauvegarde\"");
    VERIFIE(contient(s.derniere(), "terrarium-sauvegarde"), "sauvegarde : export");
    c("\"req\":\"f16\",\"action\":\"restaurer\",\"sauvegarde\":{\"format\":\"terrarium-sauvegarde\","
      "\"zones\":[]}");
    VERIFIE(contient(s.derniere(), "restauree") &&
                contient(s.actions.back(), "\"format\":\"terrarium-sauvegarde\""),
            "restaurer : la sauvegarde passe telle quelle");
    c("\"req\":\"f17\",\"action\":\"restaurer\"");
    VERIFIE(contient(s.derniere(), "sauvegarde attendue"), "restaurer sans sauvegarde : refusé");
    c("\"req\":\"f18\",\"action\":\"reseau\",\"urlAlertes\":\"https://moi:cle@ntfy.sh:443/sujet-secret\","
      "\"heartbeatMinutes\":10,\"formatAlertes\":1");
    VERIFIE(contient(s.derniere(), "\"alertes\":\"ntfy.sh\"") && !contient(s.derniere(), "sujet-secret") &&
                !contient(s.derniere(), "cle") &&
                strcmp(s.res.urlAlertes, "https://moi:cle@ntfy.sh:443/sujet-secret") == 0 &&
                s.res.formatAlertes == 1 && s.res.heartbeatMinutes == 10,
            "reseau : alertes réglées, seul l'hôte de l'URL revient");
    c("\"req\":\"f18e\",\"action\":\"reseau\",\"essai\":true");
    VERIFIE(contient(s.derniere(), "\"essai\":true") && s.actions.back() == "alerteEssai",
            "reseau : une alerte de test part par l'adresse enregistrée (F18)");
    c("\"req\":\"f18b\",\"action\":\"reseau\",\"urlHeartbeat\":\"http://[2001:db8::1]:8080/ping/abc\"");
    VERIFIE(contient(s.derniere(), "\"heartbeat\":\"[2001:db8::1]\"") && !contient(s.derniere(), "abc"),
            "reseau : hôte IPv6 rendu sans le chemin");
    c("\"req\":\"f19\",\"action\":\"reseau\",\"urlAlertes\":\"ftp://x\"");
    VERIFIE(contient(s.derniere(), "valeur invalide") &&
                strcmp(s.res.urlAlertes, "https://moi:cle@ntfy.sh:443/sujet-secret") == 0,
            "reseau : URL non http(s) refusée sans rien changer");
    {
      char garde[sizeof s.res.urlAlertes];
      snprintf(garde, sizeof garde, "%s", s.res.urlAlertes);
      s.res.urlAlertes[0] = '\0';
      const size_t avant = s.actions.size();
      c("\"req\":\"f18f\",\"action\":\"reseau\",\"essai\":true");
      VERIFIE(contient(s.derniere(), "aucune adresse") && s.actions.size() == avant,
              "reseau : sans adresse d'alerte, l'essai est refusé");
      snprintf(s.res.urlAlertes, sizeof s.res.urlAlertes, "%s", garde);
    }
    c("\"req\":\"f20\",\"action\":\"reseau\",\"ssid2\":\"Secours\",\"wifiPass2\":\"motdepasse2\"");
    VERIFIE(contient(s.derniere(), "page locale") && s.res.ssid2[0] == '\0' && s.res.motDePasse2[0] == '\0',
            "reseau : aucun identifiant Wi-Fi ne passe par le broker");
    c("\"req\":\"f21\",\"action\":\"globaux\",\"prixKwh\":0.2516,\"ecranNuit\":2,\"zonePrioritaire\":1,"
      "\"soleilDecalageMin\":-30,\"ledEteinte\":true");
    VERIFIE(contient(s.derniere(), "\"ok\":true") && s.glob.ecranNuit == 2 && s.glob.zonePrioritaire == 1 &&
                s.glob.soleilDecalageMin == -30 && s.glob.ledEteinte,
            "globaux : réglages 3.5 à distance");
    c("\"req\":\"f22\",\"action\":\"globaux\",\"ecranNuit\":9");
    VERIFIE(contient(s.derniere(), "\"ok\":false") && s.glob.ecranNuit == 2,
            "globaux : mode d'écran inconnu refusé");
    cmd(s, "{\"req\":\"f23\",\"action\":\"journal\"}");
    VERIFIE(contient(s.derniere(), "jeton invalide"),
            "les actions du protocole 4 exigent le code (ou la signature)");

    // Plages horaires (F5).
    c("\"req\":\"p1\",\"action\":\"programme\"");
    VERIFIE(contient(s.derniere(),
                     "\"actif\":false,\"weekend\":false,\"semaine\":[{\"debut\":480,\"nom\":\"Jour\","
                     "\"consignes\":[32.0,28.0]},{\"debut\":1200,\"nom\":\"Nuit\"") &&
                s.programmesSauves == 0,
            "programme : lecture, jour et nuit des zones par défaut");
    c("\"req\":\"p2\",\"action\":\"programme\",\"actif\":true,\"semaine\":["
      "{\"debut\":480,\"nom\":\"Matin\",\"consignes\":[30,27]},{\"debut\":660,\"nom\":\"Pic de chaleur\","
      "\"consignes\":[34,28]},{\"debut\":960,\"nom\":\"Apr\u00e8s-midi\",\"consignes\":[32,28]},"
      "{\"debut\":1200,\"nom\":\"Nuit\",\"consignes\":[26,24]}]");
    VERIFIE(contient(s.derniere(), "\"ok\":true") && s.prog.actif && s.prog.nb[0] == 4 &&
                s.prog.plages[0][1].consigne[0] == 34.0f &&
                strcmp(s.prog.plages[0][2].nom, "Après-midi") == 0 && s.programmesSauves == 1 &&
                s.prog.nb[1] == 2,
            "programme : quatre plages en semaine, le week-end inchangé");
    c("\"req\":\"p3\",\"action\":\"programme\",\"semaine\":[{\"debut\":480,\"consignes\":[30,27]},"
      "{\"debut\":485,\"consignes\":[34,28]}]");
    VERIFIE(contient(s.derniere(), "15 min") && s.prog.nb[0] == 4 && s.programmesSauves == 1,
            "programme : débuts trop proches refusés, rien de changé");
    c("\"req\":\"p4\",\"action\":\"programme\",\"weekEnd\":[{\"debut\":540,\"consignes\":[41,27]}]");
    VERIFIE(contient(s.derniere(), "coupure") && s.programmesSauves == 1,
            "programme : consigne au-dessus de la coupure refusée");
    c("\"req\":\"p5\",\"action\":\"programme\",\"weekEnd\":[{\"debut\":540,\"consignes\":[31]}]");
    VERIFIE(contient(s.derniere(), "une consigne par zone"), "programme : une consigne par zone exigée");
    c("\"req\":\"p6\",\"action\":\"programme\",\"semaine\":[1,2,3,4,5]");
    VERIFIE(contient(s.derniere(), "de 1 a 4"), "programme : cinq plages refusées");
    c("\"req\":\"p7\",\"action\":\"programme\",\"weekend\":true,\"weekEnd\":[{\"debut\":540,"
      "\"nom\":\"Un nom bien trop long pour "
      "tenir\",\"consignes\":[31,27]},{\"debut\":1260,\"consignes\":[25,23]}]");
    VERIFIE(contient(s.derniere(), "\"ok\":true") && s.prog.weekend && s.prog.nb[1] == 2 &&
                strlen(s.prog.plages[1][0].nom) == sizeof s.prog.plages[1][0].nom - 1 &&
                contient(s.derniere(), "\"weekEnd\":[{\"debut\":540"),
            "programme : week-end distinct, nom trop long coupé");
    c("\"req\":\"p7b\",\"action\":\"programme\",\"semaine\":[{\"debut\":480,\"nom\":"
      "\"\u00e9\u00e9\u00e9\u00e9\u00e9"
      "\u00e9\u00e9\u00e9\u00e9\u00e9\",\"consignes\":[30,27]}]");
    VERIFIE(contient(s.derniere(), "\"ok\":true") && strlen(s.prog.plages[0][0].nom) == 16,
            "programme : un nom coupé ne coupe jamais un caractère en deux");
    c("\"req\":\"p8a\",\"action\":\"programme\",\"semaine\":[{\"debut\":480,\"consignes\":[36,27]}]");
    c("\"req\":\"p8\",\"action\":\"zone\",\"z\":0,\"max\":35");
    VERIFIE(contient(s.derniere(), "au-dessus de la coupure") && s.zones[0].tempMax == 40.0f,
            "zone : coupure abaissée sous une plage refusée");
    {
      Programme lu;
      programmeParDefaut(lu, s.zones);
      char e[100] = "", corps[1200];
      Protocole::corpsProgramme(s.prog, corps, sizeof corps);
      const std::string json = "{" + std::string(corps) + "}";
      VERIFIE(Protocole::lireProgramme(json.c_str(), json.size(), lu, e, sizeof e) && lu.actif &&
                  lu.weekend && lu.nb[0] == 1 && lu.nb[1] == 2 && lu.plages[1][1].debut == 1260 &&
                  programmeValide(lu, s.zones, e, sizeof e),
              "programme : relu tel qu'écrit (sauvegarde)");
      VERIFIE(!Protocole::lireProgramme("[", 1, lu, e, sizeof e) && contient(e, "illisible"),
              "programme : JSON illisible refusé");
      char petit[40];
      Protocole::corpsProgramme(s.prog, petit, sizeof petit);
      VERIFIE(strlen(petit) == sizeof petit - 1, "programme : sortie tronquée sans débordement");
    }
    c("\"req\":\"p9\",\"action\":\"programme\",\"actif\":false");
    VERIFIE(!s.prog.actif && contient(s.actions.back(), "coupees"), "programme : plages coupées");

    // Vacances, préchauffage, saisons (F6, F7, F9).
    c("\"req\":\"g1\",\"action\":\"globaux\",\"vacancesDebut\":1766102400,\"vacancesFin\":1767484800,"
      "\"vacancesDecalage\":-2,\"vacancesAlertes\":true,\"prechauffage\":true,\"saisonsActives\":true,"
      "\"hiverDebut\":1215,\"hiverFin\":215,\"hiverDecalage\":3,\"hiverRaccourciMin\":90,"
      "\"saisonTransitionJ\":21");
    VERIFIE(contient(s.derniere(), "\"ok\":true") && s.glob.vacancesDebut == 1766102400u &&
                s.glob.vacancesFin == 1767484800u && s.glob.vacancesDecalage == -2.0f &&
                s.glob.prechauffage && s.glob.saisonsActives && s.glob.hiverDebut == 1215 &&
                s.glob.hiverFin == 215 && s.glob.hiverDecalage == 3.0f && s.glob.hiverRaccourciMin == 90 &&
                s.glob.saisonTransitionJ == 21,
            "globaux : vacances, préchauffage et saisons à distance");
    c("\"req\":\"g2\",\"action\":\"globaux\",\"vacancesFin\":1766000000");
    VERIFIE(contient(s.derniere(), "retour") && s.glob.vacancesFin == 1767484800u,
            "globaux : retour avant le départ refusé");
    c("\"req\":\"g3\",\"action\":\"globaux\",\"vacancesDebut\":0,\"vacancesFin\":0");
    VERIFIE(contient(s.derniere(), "\"ok\":true") && s.glob.vacancesDebut == 0 && s.glob.vacancesFin == 0,
            "globaux : vacances annulées");
    c("\"req\":\"g4\",\"action\":\"globaux\",\"hiverDebut\":1340");
    VERIFIE(contient(s.derniere(), "MMJJ") && s.glob.hiverDebut == 1215,
            "globaux : date d'hiver invalide refusée");
  }

  // --- Accès support (V11) : une clé de session, donnée par le propriétaire.
  {
    Protocole::oublierReponses();
    SocleFactice s;
    const char *CLE = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const std::string ouvrir = std::string(
                                   "{\"req\":\"v1\",\"action\":\"service\",\"op\":\"ouvrir\",\"cle\":\"") +
                               CLE + "\",\"heures\":24,\"ts\":1760000000}";
    // Avant toute session, la clé ne signe rien.
    std::string e = signe("{\"req\":\"v0\",\"action\":\"reset\",\"ts\":1760000000}", CLE);
    cmd(s, e.c_str());
    VERIFIE(contient(s.derniere(), "signature invalide") && !Protocole::serviceActif(s),
            "service : sans session ouverte, la clé du support ne signe rien");
    cmd(s, signe(ouvrir).c_str());
    VERIFIE(contient(s.derniere(), "\"ok\":true") && contient(s.derniere(), "\"actif\":true") &&
                contient(s.derniere(), "\"jusqua\":1760086400") && strcmp(s.session.cle, CLE) == 0 &&
                s.servicesSauves == 1 && Protocole::serviceActif(s),
            "service : le propriétaire ouvre 24 h (signé avec le code), la session est gardée");
    e = signe("{\"req\":\"v2\",\"action\":\"reset\",\"ts\":1760000000}", CLE);
    s.vider();
    cmd(s, e.c_str());
    bool journalSupport = false, reset = false;
    for (const std::string &a : s.actions) {
      if (a == "journal Support : reset") journalSupport = true;
      if (a == "leverDefauts") reset = true;
    }
    VERIFIE(contient(s.derniere(), "\"ok\":true") && reset && journalSupport,
            "service : la clé signe une action, notée « Support : » au journal du socle");
    s.vider();
    cmd(s, signe("{\"req\":\"v2b\",\"action\":\"etat\",\"ts\":1760000000}", CLE).c_str());
    bool rienAuJournal = true;
    for (const std::string &a : s.actions)
      if (a.rfind("journal", 0) == 0) rienAuJournal = false;
    VERIFIE(contient(s.derniere(), "\"ok\":true") && rienAuJournal,
            "service : une lecture du support n'entre pas au journal");
    const std::string autre =
        std::string("{\"req\":\"v3\",\"action\":\"service\",\"op\":\"ouvrir\",\"cle\":\"") +
        "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210" + "\",\"ts\":1760000000}";
    cmd(s, signe(autre, CLE).c_str());
    VERIFIE(contient(s.derniere(), "seul le proprietaire") && strcmp(s.session.cle, CLE) == 0,
            "service : le support ne s'ouvre pas une autre session");
    cmd(s,
        signe("{\"req\":\"v4\",\"action\":\"service\",\"op\":\"prolonger\",\"heures\":72,\"ts\":1760000000}",
              CLE)
            .c_str());
    VERIFIE(contient(s.derniere(), "\"ok\":true") && s.session.jusqua == 1760000000u + 72u * 3600u &&
                contient(s.derniere(), "\"par\":\"support\""),
            "service : le support prolonge (72 h)");
    cmd(s,
        signe("{\"req\":\"v5\",\"action\":\"service\",\"op\":\"prolonger\",\"heures\":168,\"ts\":1760000000}",
              CLE)
            .c_str());
    s.maintenant = 1760000000u + 6u * 86400u;
    cmd(s,
        signe("{\"req\":\"v6\",\"action\":\"service\",\"op\":\"prolonger\",\"heures\":168,\"ts\":1760518400}",
              CLE)
            .c_str());
    VERIFIE(
        contient(s.derniere(), "\"ok\":true") && s.session.jusqua == 1760000000u + Protocole::SERVICE_MAX_S,
        "service : jamais plus de 7 jours après l'ouverture");
    s.maintenant = 1760000000u + Protocole::SERVICE_MAX_S;
    cmd(s, signe("{\"req\":\"v7\",\"action\":\"reset\",\"ts\":1760604800}", CLE).c_str());
    VERIFIE(contient(s.derniere(), "signature invalide") && !Protocole::serviceActif(s),
            "service : à l'échéance, la clé ne signe plus rien");
    s.maintenant = 1760000000u;
    cmd(s, signe(ouvrir).c_str());
    s.heure = false;
    cmd(s, signe("{\"req\":\"v8\",\"action\":\"reset\",\"ts\":1760000000}", CLE).c_str());
    VERIFIE(contient(s.derniere(), "signature invalide"),
            "service : sans heure fiable, rien du support n'est accepté");
    cmd(s, signe("{\"req\":\"v9\",\"action\":\"service\",\"op\":\"ouvrir\",\"cle\":"
                 "\"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\",\"ts\":1760000000}")
               .c_str());
    VERIFIE(contient(s.derniere(), "heure inconnue"), "service : pas d'ouverture sans heure fiable");
    s.heure = true;
    cmd(s,
        signe("{\"req\":\"v10\",\"action\":\"service\",\"op\":\"ouvrir\",\"cle\":\"ABC\",\"ts\":1760000000}")
            .c_str());
    VERIFIE(contient(s.derniere(), "64 caracteres"), "service : clé mal formée refusée");
    cmd(s, signe("{\"req\":\"v11\",\"action\":\"service\",\"op\":\"ouvrir\",\"cle\":"
                 "\"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\",\"heures\":500,\"ts\":"
                 "1760000000}")
               .c_str());
    VERIFIE(contient(s.derniere(), "1 a 168 h"), "service : durée bornée à 168 h");
    s.vider();
    cmd(s,
        signe("{\"req\":\"v12\",\"action\":\"service\",\"op\":\"fermer\",\"ts\":1760000000}", CLE).c_str());
    bool fermeParSupport = false;
    for (const std::string &a : s.actions)
      if (a == "journal Acces support ferme par le support") fermeParSupport = true;
    VERIFIE(contient(s.derniere(), "\"actif\":false") && s.session.cle[0] == '\0' && fermeParSupport,
            "service : le support ferme, le journal le dit");
    cmd(s, signe("{\"req\":\"v13\",\"action\":\"reset\",\"ts\":1760000000}", CLE).c_str());
    VERIFIE(contient(s.derniere(), "signature invalide"), "service : fermée, la clé ne vaut plus");
    cmd(s, signe(ouvrir).c_str());
    cmd(s, signe("{\"req\":\"v14\",\"action\":\"service\",\"op\":\"fermer\",\"ts\":1760000000}").c_str());
    VERIFIE(contient(s.derniere(), "\"par\":\"proprietaire\"") && !Protocole::serviceActif(s),
            "service : le propriétaire ferme à tout moment");
    cmd(s, "{\"req\":\"v15\",\"action\":\"service\"}");
    VERIFIE(contient(s.derniere(), "jeton invalide"), "service : l'état lui-même exige une signature");
    cmd(s, signe("{\"req\":\"v16\",\"action\":\"service\",\"op\":\"pirater\",\"ts\":1760000000}").c_str());
    VERIFIE(contient(s.derniere(), "op :"), "service : opération inconnue refusée");
  }

  // --- Fin d'atelier (3.5.1) : « expedier », sans rebrancher l'USB.
  {
    Protocole::oublierReponses();
    SocleFactice s;
    snprintf(s.res.ssid, sizeof s.res.ssid, "AtelierBanc");
    snprintf(s.res.motDePasse, sizeof s.res.motDePasse, "motdepasse8");
    snprintf(s.res.ssid2, sizeof s.res.ssid2, "Secours");
    snprintf(s.res.motDePasse2, sizeof s.res.motDePasse2, "secours99");
    snprintf(s.res.mqttHote, sizeof s.res.mqttHote, "exotic.exemple.fr");
    snprintf(s.res.mqttUtilisateur, sizeof s.res.mqttUtilisateur, "terraA1B2C3");
    s.res.mqttActif = true;
    s.res.mqttPort = 8883;
    s.res.mqttTls = true;
    cmd(s, "{\"req\":\"x1\",\"action\":\"expedier\",\"id\":\"terraA1B2C3\"}");
    VERIFIE(contient(s.derniere(), "jeton invalide") && s.res.ssid[0], "expedier : sans signature, refusé");
    cmd(s,
        signe("{\"req\":\"x2\",\"action\":\"expedier\",\"id\":\"terraFFFFFF\",\"ts\":1760000000}").c_str());
    VERIFIE(contient(s.derniere(), "identifiant de ce socle") && s.res.ssid[0],
            "expedier : partie vers un autre socle, ne fait rien");
    cmd(s, signe("{\"req\":\"x3\",\"action\":\"expedier\",\"ts\":1760000000}").c_str());
    VERIFIE(contient(s.derniere(), "identifiant de ce socle") && s.res.ssid[0],
            "expedier : l'identifiant est exigé");
    s.vider();
    cmd(s,
        signe("{\"req\":\"x4\",\"action\":\"expedier\",\"id\":\"terraA1B2C3\",\"ts\":1760000000}").c_str());
    bool hist = false, montre = false, sauve = false;
    for (const std::string &a : s.actions) {
      if (a == "effacerHistorique") hist = true;
      if (a == "montrerExpedition") montre = true;
      if (a == "sauverReseau") sauve = true;
    }
    VERIFIE(contient(s.derniere(), "\"ok\":true") && contient(s.derniere(), "\"wifiOublie\":true") &&
                contient(s.derniere(), "\"brokerOublie\":false") && contient(s.derniere(), "\"ecran\":true"),
            "expedier : réponse (Wi-Fi oublié, broker gardé, écran)");
    VERIFIE(!s.res.ssid[0] && !s.res.motDePasse[0] && !s.res.ssid2[0] && !s.res.motDePasse2[0] && sauve,
            "expedier : Wi-Fi du banc et réseau de secours oubliés, en mémoire");
    VERIFIE(strcmp(s.res.mqttHote, "exotic.exemple.fr") == 0 && s.res.mqttActif && s.res.mqttTls,
            "expedier : le serveur reste (le socle le garde chez l'acheteur)");
    VERIFIE(hist && montre, "expedier : historique vidé, socle prêt montré (écran, LED)");
    s.ecran = false;
    cmd(s, signe("{\"req\":\"x5\",\"action\":\"expedier\",\"id\":\"terraA1B2C3\",\"broker\":false,\"ts\":"
                 "1760000000}")
               .c_str());
    VERIFIE(contient(s.derniere(), "\"brokerOublie\":true") && contient(s.derniere(), "\"ecran\":false") &&
                !s.res.mqttHote[0] && !s.res.mqttUtilisateur[0] && !s.res.mqttActif &&
                s.res.mqttPort == 1883 && !s.res.mqttTls,
            "expedier : broker de l'atelier oublié sur demande, identifiants compris");
    // Le support, même avec un accès ouvert, ne la demande pas.
    const char *CLE = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
    cmd(s, signe(std::string("{\"req\":\"x6\",\"action\":\"service\",\"op\":\"ouvrir\",\"cle\":\"") + CLE +
                 "\",\"heures\":24,\"ts\":1760000000}")
               .c_str());
    snprintf(s.res.ssid, sizeof s.res.ssid, "BoxClient");
    cmd(s, signe("{\"req\":\"x7\",\"action\":\"expedier\",\"id\":\"terraA1B2C3\",\"ts\":1760000000}", CLE)
               .c_str());
    VERIFIE(contient(s.derniere(), "reserve au proprietaire") && strcmp(s.res.ssid, "BoxClient") == 0,
            "expedier : refusé au support, rien n'est oublié");
  }

  // --- suivi rapproché (3.6) : relevé complet, journal et alertes publiés --------
  {
    printf("\n== Suivi rapproche\n");
    SocleFactice s;
    Protocole::oublierReponses();
    cmd(s, "{\"req\":\"s1\",\"action\":\"suivi\"}");
    VERIFIE(contient(s.derniere(), "jeton invalide"), "suivi : exige le code d'appairage, même pour lire");
    cmd(s, signe("{\"req\":\"s2\",\"action\":\"suivi\",\"ts\":1760000000}").c_str());
    VERIFIE(
        contient(s.derniere(), "\"suivi\":{\"periode\":0,\"jours\":0,\"jusqua\":0}") && s.suivisSauves == 0,
        "suivi : coupé d'origine, la lecture n'écrit rien");
    cmd(s, signe("{\"req\":\"s3\",\"action\":\"suivi\",\"periode\":5,\"ts\":1760000000}").c_str());
    VERIFIE(contient(s.derniere(), "\"ok\":true") &&
                contient(s.derniere(), "\"suivi\":{\"periode\":5,\"jours\":35,\"jusqua\":1763024000}") &&
                s.suivisSauves == 1,
            "suivi : 5 s, 35 jours par défaut, fin datée et réglage persisté");
    bool journalise = false;
    for (const std::string &a : s.actions)
      if (contient(a, "Suivi rapproche active")) journalise = true;
    VERIFIE(journalise, "suivi : activation notée au journal");
    cmd(s, signe("{\"req\":\"s4\",\"action\":\"suivi\",\"periode\":301,\"ts\":1760000000}").c_str());
    VERIFIE(contient(s.derniere(), "\"ok\":false") && contient(s.derniere(), "periode 0 (couper) a 300 s") &&
                s.reglageSuivi.periodeS == 5 && s.suivisSauves == 1,
            "suivi : période hors bornes refusée, rien ne change");
    cmd(s,
        signe("{\"req\":\"s5\",\"action\":\"suivi\",\"periode\":5,\"jours\":\"un mois\",\"ts\":1760000000}")
            .c_str());
    VERIFIE(contient(s.derniere(), "\"ok\":false") && s.reglageSuivi.jours == 35 && s.suivisSauves == 1,
            "suivi : durée qui n'est pas un nombre refusée");
    cmd(s, signe("{\"req\":\"s6\",\"action\":\"suivi\",\"periode\":\"vite\",\"ts\":1760000000}").c_str());
    VERIFIE(contient(s.derniere(), "\"ok\":false") && s.reglageSuivi.periodeS == 5,
            "suivi : période qui n'est pas un nombre refusée");
    cmd(s, signe("{\"req\":\"s7\",\"action\":\"suivi\",\"periode\":300,\"jours\":400,\"ts\":1760000000}")
               .c_str());
    VERIFIE(
        contient(s.derniere(), "\"periode\":300,\"jours\":400,\"jusqua\":1794560000") && s.suivisSauves == 2,
        "suivi : bornes hautes acceptées");
    cmd(s, signe("{\"req\":\"s8\",\"action\":\"suivi\",\"periode\":0,\"ts\":1760000000}").c_str());
    VERIFIE(contient(s.derniere(), "\"suivi\":{\"periode\":0,\"jours\":0,\"jusqua\":0}") &&
                s.suivisSauves == 3 && s.actions.back() != "" && !Suivi::actif(s.reglageSuivi),
            "suivi : période 0 le coupe");
    // Sans heure (socle jamais mis en réseau) : accepté par le code en clair
    // d'un outil local, la fin se datera à la première heure connue.
    s.heure = false;
    cmd(s,
        "{\"req\":\"s9\",\"action\":\"suivi\",\"periode\":10,\"jours\":30,\"jeton\":"
        "\"SIMULATIONTESTJETON00001\"}");
    VERIFIE(contient(s.derniere(), "\"suivi\":{\"periode\":10,\"jours\":30,\"jusqua\":0}"),
            "suivi : activé sans heure, fin non datée");
  }

  // --- Mot de passe de la page locale remis à distance (HX3) --------------------
  {
    printf("\n== Mot de passe de la page locale\n");
    SocleFactice s;
    Protocole::oublierReponses();
    cmd(s, "{\"req\":\"m1\",\"action\":\"motdepasse-local\"}");
    VERIFIE(contient(s.derniere(), "jeton invalide") && s.motsDePasseLocaux == 0,
            "motdepasse-local : exige le code d'appairage");
    cmd(s, "{\"req\":\"m1b\",\"action\":\"motdepasse-local\",\"jeton\":\"SIMULATIONTESTJETON00001\"}");
    VERIFIE(
        contient(s.derniere(), "commande signee exigee") && s.motsDePasseLocaux == 0,
        "motdepasse-local : le code en clair ne suffit pas (qui lit la commande démasquerait la réponse)");
    cmd(s, signe("{\"req\":\"m2\",\"action\":\"motdepasse-local\",\"ts\":1760000000}").c_str());
    const std::string r2 = s.derniere();
    VERIFIE(contient(r2, "\"ok\":true") && contient(r2, "\"sel\":\"a0a1a2a3a4a5a6a7\"") &&
                contient(r2, "\"utilisateur\":\"admin\"") &&
                champ(r2, "motDePasseChiffre").size() == 2 * strlen("nouveau1\"pas") &&
                !contient(r2, "nouveau") && s.motsDePasseLocaux == 1,
            "motdepasse-local : un nouveau, masqué, avec son sel et l'utilisateur");
    VERIFIE(demasquer(r2, "SIMULATIONTESTJETON00001") == "nouveau1\"pas",
            "motdepasse-local : le code d'appairage le démasque");
    VERIFIE(demasquer(r2, "AUTRECODEAUTRECODEAUTRE0") != "nouveau1\"pas",
            "motdepasse-local : une autre clé, non");
    VERIFIE(s.actions.back() == "journal Mot de passe de la page locale renouvele a distance",
            "motdepasse-local : noté au journal du socle");
    const char *CLE = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
    cmd(s, signe(std::string("{\"req\":\"m3\",\"action\":\"service\",\"op\":\"ouvrir\",\"cle\":\"") + CLE +
                 "\",\"ts\":1760000000}")
               .c_str());
    s.webUtilisateur = "lucas";
    cmd(s, signe("{\"req\":\"m4\",\"action\":\"motdepasse-local\",\"ts\":1760000000}", CLE).c_str());
    const std::string r4 = s.derniere();
    VERIFIE(demasquer(r4, CLE) == "nouveau2\"pas" &&
                demasquer(r4, "SIMULATIONTESTJETON00001") != "nouveau2\"pas" &&
                contient(r4, "\"sel\":\"a8a9aaabacadaeaf\"") && contient(r4, "\"utilisateur\":\"lucas\"") &&
                s.actions.back() == "journal Mot de passe de la page locale renouvele par le support",
            "motdepasse-local : par le support, masqué pour la clé de session, dit au journal");
    cmd(s, signe("{\"req\":\"m4\",\"action\":\"motdepasse-local\",\"ts\":1760000000}", CLE).c_str());
    VERIFIE(s.motsDePasseLocaux == 2 && s.derniere() == r4,
            "motdepasse-local : un doublon du broker reçoit la même réponse, sans nouveau tirage");
  }

  // --- Recoins : chaque refus, chaque borne, chaque repli ----------------------
  {
    printf("\n== Recoins du canal de commande\n");
    SocleFactice s;
    Protocole::oublierReponses();
    int num = 0;
    // Commande au code en clair, avec un req neuf à chaque fois.
    auto c = [&](const std::string &corps) {
      const std::string j = "{\"req\":\"r" + std::to_string(++num) + "\"," + corps +
                            ",\"jeton\":\"SIMULATIONTESTJETON00001\"}";
      cmd(s, j.c_str());
      return s.derniere();
    };
    cmd(s, "{\"req\":\"r0\",\"action\":\"reset\",\"jeton\":\"SIMULATIONTESTJETON00001X\"}");
    VERIFIE(contient(s.derniere(), "jeton invalide"), "jeton plus long que le bon : refuse");

    // Enveloppes signées : commande trop longue, illisible, ou qui n'est pas un objet.
    const std::string longue = "{\"req\":\"rl\",\"action\":\"reset\",\"ts\":1760000000,\"x\":\"" +
                               std::string(4100, 'a') + "\"}";
    cmd(s, signe(longue).c_str());
    VERIFIE(contient(s.derniere(), "signature invalide") && contient(s.derniere(), "\"req\":\"\""),
            "commande signee de plus de 4 Ko : refusee sans etre relue");
    cmd(s, signe("pas du json").c_str());
    const bool illisible = contient(s.derniere(), "JSON invalide");
    cmd(s, signe("[1,2]").c_str());
    VERIFIE(illisible && contient(s.derniere(), "JSON invalide"),
            "commande signee illisible, ou qui n'est pas un objet : JSON invalide");

    // Accès support : une troisième clé, prolonger, fermer, l'état, les clés abîmées.
    const char *CLE = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    cmd(s, signe(std::string("{\"req\":\"rs1\",\"action\":\"service\",\"op\":\"ouvrir\",\"cle\":\"") + CLE +
                 "\",\"heures\":48,\"ts\":1760000000}")
               .c_str());
    cmd(s, signe("{\"req\":\"rs2\",\"action\":\"reset\",\"ts\":1760000000}", "UNEAUTRECLEQUEPERSONNE00")
               .c_str());
    VERIFIE(Protocole::serviceActif(s) && contient(s.derniere(), "signature invalide"),
            "acces support ouvert : une troisieme cle reste refusee");
    const uint32_t jusqua = s.session.jusqua;
    cmd(s,
        signe("{\"req\":\"rs3\",\"action\":\"service\",\"op\":\"prolonger\",\"heures\":1,\"ts\":1760000000}")
            .c_str());
    VERIFIE(s.session.jusqua == jusqua &&
                s.actions.back() == "journal Acces support prolonge par le proprietaire",
            "prolonger d'une heure quand il en reste 48 : rien ne raccourcit");
    cmd(s,
        signe("{\"req\":\"rs4\",\"action\":\"service\",\"op\":\"prolonger\",\"heures\":0,\"ts\":1760000000}")
            .c_str());
    const bool zeroHeure = contient(s.derniere(), "1 a 168 h");
    cmd(s,
        signe(
            "{\"req\":\"rs5\",\"action\":\"service\",\"op\":\"prolonger\",\"heures\":169,\"ts\":1760000000}")
            .c_str());
    VERIFIE(zeroHeure && contient(s.derniere(), "1 a 168 h"), "prolonger de 0 ou de 169 h : refuse");
    cmd(s, signe("{\"req\":\"rs6\",\"action\":\"service\",\"ts\":1760000000}").c_str());
    VERIFIE(contient(s.derniere(), "\"actif\":true"), "service sans op : l'etat");
    cmd(s, signe("{\"req\":\"rs7\",\"action\":\"service\",\"op\":\"fermer\",\"ts\":1760000000}").c_str());
    s.vider();
    cmd(s, signe("{\"req\":\"rs8\",\"action\":\"service\",\"op\":\"fermer\",\"ts\":1760000000}").c_str());
    bool rienAuJournal = true;
    for (const std::string &a : s.actions)
      if (contient(a, "journal")) rienAuJournal = false;
    VERIFIE(rienAuJournal && contient(s.derniere(), "\"actif\":false"),
            "fermer un acces deja ferme : rien au journal");
    cmd(s,
        signe("{\"req\":\"rs9\",\"action\":\"service\",\"op\":\"prolonger\",\"heures\":24,\"ts\":1760000000}")
            .c_str());
    VERIFIE(contient(s.derniere(), "aucun acces support ouvert"), "prolonger sans acces ouvert : refuse");
    cmd(s, signe(std::string("{\"req\":\"rs10\",\"action\":\"service\",\"op\":\"ouvrir\",\"cle\":\"") + CLE +
                 "\",\"heures\":0,\"ts\":1760000000}")
               .c_str());
    VERIFIE(contient(s.derniere(), "1 a 168 h"), "ouvrir pour 0 h : refuse");
    const char remplacants[] = { ' ', 'A', 'g' };  // avant '0', entre '9' et 'a', après 'f'
    int clesRefusees = 0;
    for (size_t i = 0; i < sizeof remplacants; i++) {
      std::string cle(CLE);
      cle[10] = remplacants[i];
      cmd(s, signe("{\"req\":\"rsk" + std::to_string(i) +
                   "\",\"action\":\"service\",\"op\":\"ouvrir\",\"cle\":\"" + cle +
                   "\",\"heures\":24,\"ts\":1760000000}")
                 .c_str());
      if (contient(s.derniere(), "64 caracteres hexadecimaux")) clesRefusees++;
    }
    VERIFIE(clesRefusees == 3, "cle avec une espace, une majuscule ou un g : refusee");

    // Réseau : chaque identifiant Wi-Fi refusé, chaque valeur hors bornes refusée, l'hôte seul relu.
    const char *wifi[] = { "\"ssid\":\"Box\"", "\"wifiPass\":\"secret\"", "\"wifiPass2\":\"secret\"" };
    int wifiRefuses = 0;
    for (const char *w : wifi)
      if (contient(c(std::string("\"action\":\"reseau\",") + w), "page locale")) wifiRefuses++;
    VERIFIE(wifiRefuses == 3, "reseau : ssid, mot de passe, mot de passe de secours refuses a distance");
    const std::string tropLongue = "https://exemple.fr/" + std::string(150, 'x');
    const std::string horsBornes[] = {
      "\"urlAlertes\":\"" + tropLongue + "\"",
      "\"urlHeartbeat\":\"ftp://x\"",
      "\"urlHeartbeat\":\"" + tropLongue + "\"",
      "\"heartbeatMinutes\":0",
      "\"heartbeatMinutes\":1441",
      "\"formatAlertes\":2",
    };
    int reseauRefuse = 0;
    for (const std::string &r : horsBornes)
      if (contient(c("\"action\":\"reseau\"," + r), "valeur invalide")) reseauRefuse++;
    VERIFIE(reseauRefuse == 6 && !s.res.urlAlertes[0] && !s.res.urlHeartbeat[0],
            "reseau : URL trop longue ou pas http(s), minutes 0 ou 1441, format 2 : refuses");
    c("\"action\":\"reseau\",\"urlAlertes\":\"http://:8080/secret\",\"formatAlertes\":0,\"essai\":false");
    VERIFIE(contient(s.derniere(), "\"alertes\":\"definie\"") && s.res.formatAlertes == 0 &&
                s.actions.back() != "alerteEssai",
            "reseau : http accepte, hote vide dit « definie », format 0, essai a faux : rien d'envoye");
    c("\"action\":\"reseau\",\"urlAlertes\":\"https://[fe80::1/chemin\"");
    VERIFIE(contient(s.derniere(), "\"alertes\":\"[fe80::1\""),
            "reseau : IPv6 sans crochet fermant, l'hote s'arrete au chemin");
    c("\"action\":\"reseau\",\"urlAlertes\":\"https://" + std::string(80, 'a') + ".fr/x\"");
    VERIFIE(contient(s.derniere(), ("\"alertes\":\"" + std::string(69, 'a') + "\"").c_str()),
            "reseau : hote tres long, coupe a ce que la reponse tient");
    snprintf(s.res.urlAlertes, sizeof s.res.urlAlertes, "%s",
             "ntfy.sh/sujet-secret");  // page locale, sans schéma
    c("\"action\":\"reseau\"");
    VERIFIE(contient(s.derniere(), "\"alertes\":\"ntfy.sh\""),
            "reseau : URL enregistree sans schema, son hote seul");
    c("\"action\":\"reseau\",\"urlAlertes\":\"\"");
    VERIFIE(contient(s.derniere(), "\"alertes\":\"\"") && !s.res.urlAlertes[0],
            "reseau : URL vide acceptee, l'adresse est effacee");

    // Groupe distant : bornes des résumés, essai, restauration trop grande, expédition qui garde le broker.
    c("\"action\":\"jours\",\"n\":0,\"depuis\":-1");
    const bool joursBas = contient(s.derniere(), "\"n\":1,\"depuis\":0");
    c("\"action\":\"jours\",\"depuis\":500");
    VERIFIE(joursBas && contient(s.derniere(), "\"n\":7,\"depuis\":0"),
            "jours : 0 ramene a 1, depuis negatif ou au-dela de 400 ramene a 0");
    c("\"action\":\"essai\",\"z\":1,\"banc\":false");
    VERIFIE(s.actions.back() == "essai 1", "essai : banc a faux, l'essai regarde la consigne");
    c("\"action\":\"restaurer\",\"sauvegarde\":{\"x\":\"" + std::string(5000, 'a') + "\"}");
    VERIFIE(contient(s.derniere(), "sauvegarde trop grande"),
            "restaurer : sauvegarde de plus de 4 Ko refusee");
    c("\"action\":\"expedier\",\"id\":\"terraA1B2C3\",\"broker\":true");
    VERIFIE(contient(s.derniere(), "\"brokerOublie\":false"), "expedier : broker a vrai, il est garde");

    // Globaux : dates négatives, décalage du soleil, cycle saisonnier daté une seule fois.
    s.glob.vacancesDebut = 1760000000u;
    s.glob.vacancesFin = 1760086400u;
    c("\"action\":\"globaux\",\"vacancesDebut\":-5,\"vacancesFin\":-5");
    VERIFIE(contient(s.derniere(), "\"ok\":true") && s.glob.vacancesDebut == 0 && s.glob.vacancesFin == 0,
            "globaux : dates negatives ramenees a 0 (aucunes vacances)");
    // Borné avant la validation (+/-180 min) : 65596 ne se replie pas en 60 accepté.
    const bool soleilBas = contient(c("\"action\":\"globaux\",\"soleilDecalageMin\":-800"), "-180..180");
    VERIFIE(soleilBas && contient(c("\"action\":\"globaux\",\"soleilDecalageMin\":65596"), "-180..180") &&
                s.glob.soleilDecalageMin == 0,
            "globaux : decalage du soleil absurde refuse, jamais replie dans les bornes");
    c("\"action\":\"globaux\",\"saisonActive\":true");
    const uint32_t debutSaison = s.glob.saisonDebutEpoch;
    s.maintenant += 86400;
    c("\"action\":\"globaux\",\"saisonActive\":true");
    const bool saisonGardee = s.glob.saisonActive && debutSaison == 1760000000u &&
                              s.glob.saisonDebutEpoch == debutSaison;
    c("\"action\":\"globaux\",\"saisonActive\":false");
    VERIFIE(saisonGardee && !s.glob.saisonActive,
            "globaux : cycle saisonnier date a l'activation, garde s'il l'etait deja, puis coupe");
    s.maintenant -= 86400;
    c("\"action\":\"globaux\",\"watts\":25,\"volts\":12,\"saisonDelta\":4,\"latitude\":45.5,\"longitude\":5."
      "5,"
      "\"rapportActif\":true,\"soleilActif\":true,\"ecranVeilleMin\":10,\"saisonDescenteJ\":14,"
      "\"saisonPlateauJ\":30,\"saisonRemonteeJ\":14,\"rapportMinutes\":1200");
    const ReglagesGlobaux &g = s.glob;
    VERIFIE(contient(s.derniere(), "\"ok\":true") && g.puissanceTapisW == 25.0f && g.tensionV == 12.0f &&
                g.saisonDelta == 4.0f && g.latitude == 45.5f && g.longitude == 5.5f && g.rapportActif &&
                g.soleilActif && g.ecranVeilleMin == 10 && g.saisonDescenteJ == 14 &&
                g.saisonPlateauJ == 30 && g.saisonRemonteeJ == 14 && g.rapportMinutes == 1200,
            "globaux : chaque reglage ecrit de loin");
    const bool octetNegatif = contient(c("\"action\":\"globaux\",\"ecranNuit\":-1"), "inconnu");
    VERIFIE(octetNegatif && contient(c("\"action\":\"globaux\",\"ecranNuit\":256"), "inconnu") &&
                s.glob.ecranNuit != 255,
            "globaux : octet negatif ou au-dela de 255 refuse, jamais replie dans les bornes");

    // Zone : chaque réglage écrit de loin, entiers bornés sans repli, plages actives compatibles.
    c("\"action\":\"zone\",\"z\":1,\"bande\":3,\"ki\":0.001,\"offset\":-0.5,\"debutJour\":420,\"debutNuit\":"
      "1260,"
      "\"deriveSeuil\":4,\"deriveMin\":20,\"inefficaceMin\":30,\"inefficaceDelta\":0.5,\"chuteSeuil\":3,"
      "\"chuteSecondes\":600,\"rampe\":30");
    const ReglagesZone &z1 = s.zones[1];
    VERIFIE(contient(s.derniere(), "\"ok\":true") && z1.bande == 3.0f && fabsf(z1.ki - 0.001f) < 1e-7f &&
                z1.offset == -0.5f && z1.debutJour == 420 && z1.debutNuit == 1260 && z1.deriveSeuil == 4.0f &&
                z1.deriveMinutes == 20 && z1.inefficaceMinutes == 30 && z1.inefficaceDelta == 0.5f &&
                z1.chuteSeuil == 3.0f && z1.chuteSecondes == 600 && z1.rampeMinutes == 30,
            "zone : chaque reglage, diagnostics compris, ecrit de loin");
    c("\"action\":\"zone\",\"z\":1,\"debutJour\":-5");
    VERIFIE(contient(s.derniere(), "\"ok\":true") && s.zones[1].debutJour == 0,
            "zone : heure negative ramenee a minuit");
    c("\"action\":\"zone\",\"z\":1,\"debutJour\":66016");
    VERIFIE(contient(s.derniere(), "Heure invalide") && s.zones[1].debutJour == 0,
            "zone : 66016 n'est pas 08:00 (pas de repli modulo 65536)");
    const char *delais[] = { "deriveMin", "inefficaceMin", "chuteSecondes" };
    int delaisRefuses = 0;
    for (const char *k : delais)
      if (contient(c(std::string("\"action\":\"zone\",\"z\":1,\"") + k + "\":-5"), "\"ok\":false"))
        delaisRefuses++;
    VERIFIE(delaisRefuses == 3, "zone : delais negatifs ramenes a 0, donc refuses");
    s.prog.actif = true;
    c("\"action\":\"zone\",\"z\":0,\"nom\":\"Grand terrarium\"");
    VERIFIE(contient(s.derniere(), "\"ok\":true") && strcmp(s.zones[0].nom, "Grand terrarium") == 0,
            "zone : plages actives, un reglage compatible passe");
    s.prog.actif = false;

    // Autres actions : bornes de l'historique, zones invalides, entretien, alimentation.
    c("\"action\":\"historique\",\"heures\":500,\"max\":0,\"decalage\":-1");
    VERIFIE(contient(s.derniere(), "\"heures\":24,\"n\":120,\"decalage\":0"),
            "historique : 500 h, 0 point, decalage negatif : valeurs par defaut");
    VERIFIE(contient(c("\"action\":\"stop-autotune\",\"z\":9"), "zone invalide"),
            "stop-autotune : zone invalide");
    VERIFIE(contient(c("\"action\":\"autotune\",\"z\":9"), "zone invalide"), "autotune : zone invalide");
    VERIFIE(contient(c("\"action\":\"entretien\",\"minutes\":-1"), "0-240"),
            "entretien : duree negative refusee");
    VERIFIE(contient(c("\"action\":\"alim\",\"amperes\":41"), "0.5-40 A"), "alim : plus de 40 A refuse");
    VERIFIE(contient(c("\"action\":\"alim\",\"amperes\":5"), "\"zonesSimultanees\":") &&
                s.glob.courantAlimA == 5.0f,
            "alim : sans puissance de tapis, l'amperage seul");
    VERIFIE(contient(c("\"action\":\"alim\",\"amperes\":5,\"watts\":500"), "1-200 W"),
            "alim : puissance absurde refusee par la validation commune");

    // Plages : liste absente ou vide, plage sans début, début hors du jour, consigne qui n'est pas un nombre.
    struct {
      const char *corps, *attendu;
    } plages[] = {
      { "\"semaine\":\"tous les jours\"", "de 1 a 4" },
      { "\"semaine\":[]", "de 1 a 4" },
      { "\"semaine\":[{\"consignes\":[30,26]}]", "debut attendu" },
      { "\"semaine\":[5]", "debut attendu" },
      { "\"semaine\":[{\"debut\":-1,\"consignes\":[30,26]}]", "heure invalide" },
      { "\"semaine\":[{\"debut\":2000,\"consignes\":[30,26]}]", "heure invalide" },
      { "\"semaine\":[{\"debut\":480,\"consignes\":[\"chaud\",26]}]", "\"ok\":false" },
    };
    int plagesRefusees = 0;
    for (const auto &p : plages)
      if (contient(c(std::string("\"action\":\"programme\",") + p.corps), p.attendu)) plagesRefusees++;
    VERIFIE(plagesRefusees == 7 && s.programmesSauves == 0,
            "programme : chaque plage abimee refusee, rien d'ecrit");

    // corpsProgramme et lireProgramme, appelés aussi par la page locale et la mémoire.
    char tampon[8] = "intact";
    Protocole::corpsProgramme(s.prog, nullptr, 0);
    Protocole::corpsProgramme(s.prog, tampon, 0);
    VERIFIE(strcmp(tampon, "intact") == 0, "corpsProgramme : sans tampon ou de taille 0, rien n'est ecrit");
    Programme abime = s.prog;
    abime.nb[0] = 9;  // mémoire abîmée
    static char corps[2048];
    Protocole::corpsProgramme(abime, corps, sizeof corps);
    const std::string sc(corps);
    const size_t debutJeu = sc.find("\"semaine\":["), finJeu = sc.find("\"weekEnd\":[");
    unsigned nbPlages = 0;
    for (size_t p = sc.find("{\"debut\"", debutJeu); p < finJeu; p = sc.find("{\"debut\"", p + 1)) nbPlages++;
    VERIFIE(nbPlages == NB_PLAGES, "corpsProgramme : un nombre de plages abime est borne");
    abime.plages[0][0].consigne[1] = NAN;
    Protocole::corpsProgramme(abime, corps, sizeof corps);
    VERIFIE(contient(corps, ",0.0]"), "corpsProgramme : consigne abimee (pas un nombre) relue 0.0");
    char petit[12];
    Protocole::corpsProgramme(s.prog, petit, sizeof petit);
    VERIFIE(strlen(petit) == sizeof petit - 1 && strncmp(petit, "\"actif\":", 8) == 0,
            "corpsProgramme : tampon trop petit, sortie coupee et terminee");
    Programme lu = s.prog;
    char err[100] = "";
    const bool rien = Protocole::lireProgramme(nullptr, 0, lu, err, sizeof err);
    const bool tableau = Protocole::lireProgramme("[1]", 3, lu, err, sizeof err);
    VERIFIE(!rien && !tableau && contient(err, "JSON illisible"),
            "lireProgramme : rien, ou un tableau : illisible");
    const std::string nomAbime = "{\"semaine\":[{\"debut\":480,\"consignes\":[30,26],\"nom\":\"" +
                                 std::string(40, '\x80') + "\"}]}";
    VERIFIE(Protocole::lireProgramme(nomAbime.c_str(), nomAbime.size(), lu, err, sizeof err) &&
                lu.plages[0][0].nom[0] == '\0',
            "plage au nom fait d'octets de continuation : nom vide, jamais un caractere coupe");
  }

  printf("\n=== %s : %d/%d ===\n", g_echecs ? "ECHEC" : "CANAL DE COMMANDE OK", g_total - g_echecs, g_total);
  return g_echecs ? 1 : 0;
}
