/* Socle factice pour exercer protocole.cpp sur PC : deux zones aux réglages par
   défaut, des réglages globaux par défaut, et un journal de ce que le canal de
   commande a demandé (réponses publiées, actions déclenchées). Partagé par le
   banc d'essai (test-protocole.cpp) et le fuzzer (fuzz.cpp). */
#ifndef SOCLE_FACTICE_H
#define SOCLE_FACTICE_H

#include "../src/protocole.h"
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

struct SocleFactice : public Protocole::Socle {
  ReglagesZone zones[NB_ZONES];
  ReglagesGlobaux glob;
  Programme prog;
  int programmesSauves = 0;
  std::vector<std::string> reponses;
  std::vector<std::string> actions;
  std::string jetonSecret = "SIMULATIONTESTJETON00001";
  bool heure = true;
  uint32_t maintenant = 1760000000u;
  Protocole::SessionService session{};
  int servicesSauves = 0;
  Suivi::Reglage reglageSuivi{};
  int suivisSauves = 0;
  bool enLigne = true;
  bool autotuneRefuse = false;
  std::string id = "terraA1B2C3";
  bool ecran = true;
  int zonesSauvees = 0, globauxSauves = 0;

  SocleFactice() {
    for (uint8_t z = 0; z < NB_ZONES; z++) reglagesParDefaut(zones[z], z);
    Stockage::reglagesGlobauxParDefaut(glob);
    programmeParDefaut(prog, zones);
  }
  void vider() {
    reponses.clear();
    actions.clear();
  }
  const std::string &derniere() const {
    static const std::string vide;
    return reponses.empty() ? vide : reponses.back();
  }

  const char *jeton() override { return jetonSecret.c_str(); }
  void repondre(const char *json) override { reponses.push_back(json); }
  void corpsVersion(char *out, size_t taille) override {
    snprintf(out, taille, "\"version\":\"9.9.9\",\"compile\":\"banc\",\"proto\":3");
  }
  void corpsEtat(char *out, size_t taille) override {
    snprintf(out, taille,
             "\"zones\":[{\"nom\":\"%s\",\"temp\":30.00},{\"nom\":\"%s\",\"temp\":24.00}],\"uptime\":1,"
             "\"proto\":3",
             zones[0].nom, zones[1].nom);
  }
  void corpsStats(char *out, size_t taille) override { snprintf(out, taille, "\"zones\":[]"); }
  void corpsHistorique(uint32_t heures, uint16_t maxi, uint32_t decalage, bool toutes, char *out,
                       size_t taille) override {
    snprintf(out, taille, "\"heures\":%u,\"n\":%u,\"decalage\":%u,\"toutes\":%s,\"points\":[]",
             (unsigned)heures, (unsigned)maxi, (unsigned)decalage, toutes ? "true" : "false");
  }
  void corpsPlantages(char *out, size_t taille) override {
    snprintf(out, taille, "\"plantages\":[{\"t\":1764547200,\"etape\":\"connexion MQTT\"}]");
  }
  void corpsGlobaux(char *out, size_t taille) override {
    snprintf(out, taille,
             "\"amperes\":%.1f,\"watts\":%.0f,\"volts\":%.1f,\"zonesSimultanees\":%u,\"entretienMin\":%u,"
             "\"majAuto\":%s,\"majPlageDebut\":%u,\"majPlageFin\":%u",
             (double)glob.courantAlimA, (double)glob.puissanceTapisW, (double)glob.tensionV,
             (unsigned)Stockage::zonesSimultanees(glob), (unsigned)glob.maintenanceMin,
             glob.majAutoCoupee ? "false" : "true", (unsigned)glob.majPlageDebut, (unsigned)glob.majPlageFin);
  }
  ReglagesZone &zone(uint8_t z) override { return zones[z]; }
  void sauverZone(uint8_t z) override {
    zonesSauvees++;
    actions.push_back("sauverZone " + std::to_string(z));
  }
  ReglagesGlobaux &globaux() override { return glob; }
  void sauverGlobaux() override {
    globauxSauves++;
    actions.push_back("sauverGlobaux");
  }
  Programme &programme() override { return prog; }
  void sauverProgramme() override {
    programmesSauves++;
    actions.push_back("sauverProgramme");
  }
  bool heureFiable() override { return heure; }
  uint32_t epoch() override { return maintenant; }
  uint8_t limiteZones() override { return Stockage::zonesSimultanees(glob); }
  void leverDefauts() override { actions.push_back("leverDefauts"); }
  void entretien(uint16_t minutes) override { actions.push_back("entretien " + std::to_string(minutes)); }
  bool lancerAutotune(uint8_t z, char *erreur, size_t taille) override {
    if (autotuneRefuse) {
      snprintf(erreur, taille, "sonde en defaut");
      return false;
    }
    actions.push_back("autotune " + std::to_string(z));
    return true;
  }
  void arreterAutotune(uint8_t z) override { actions.push_back("stop-autotune " + std::to_string(z)); }
  void effacerHistorique() override { actions.push_back("effacerHistorique"); }
  void redemarrer() override { actions.push_back("redemarrer"); }
  const char *versionFirmware() override { return "9.9.9"; }
  bool majAcceptable(const char *url, const char *version, bool forcer, char *erreur,
                     size_t taille) override {
    (void)version;
    (void)forcer;
    if (url[0] && strncmp(url, "https://github.com/", 19) != 0) {
      snprintf(erreur, taille, "hote non autorise");
      return false;
    }
    if (!enLigne) {
      snprintf(erreur, taille, "hors ligne");
      return false;
    }
    return true;
  }
  void lancerMaj(const char *cible, bool forcer) override {
    actions.push_back(std::string("maj ") + cible + (forcer ? " forcer" : ""));
  }
  MajAuto::Etat majAuto{};
  int verifications = 0, majAutoSauves = 0;
  void corpsMajAuto(char *out, size_t taille) override {
    snprintf(out, taille, "\"majAuto\":{\"actif\":%s,\"reporteeJusqua\":%lu,\"verifications\":%d}",
             glob.majAutoCoupee ? "false" : "true", (unsigned long)majAuto.reporteeJusqua, verifications);
  }
  void verifierMaj() override {
    verifications++;
    actions.push_back("verifierMaj");
  }
  MajAuto::Etat &etatMajAuto() override { return majAuto; }
  void sauverEtatMajAuto() override { majAutoSauves++; }
  void journal(const char *texte) override { actions.push_back(std::string("journal ") + texte); }

  // Protocole 4 (F1)
  ReglagesReseau res{};
  bool sondeAbsente = false;
  void corpsSondes(bool relire, char *out, size_t taille) override {
    if (relire) actions.push_back("relire");
    snprintf(out, taille, "\"sondes\":{\"sondes\":[{\"rom\":\"28FF0000000000A1\",\"zone\":0}]}");
  }
  bool lierSonde(uint8_t z, const char *rom, char *message, size_t taille) override {
    if (sondeAbsente || strlen(rom) != 16) {
      snprintf(message, taille, "Sonde %s absente du bus", rom);
      return false;
    }
    actions.push_back("lier " + std::to_string(z) + " " + rom);
    snprintf(message, taille, "Sonde liee a la zone %u", (unsigned)z + 1);
    return true;
  }
  bool identifierSonde(uint8_t z, char *message, size_t taille) override {
    actions.push_back("identifier " + std::to_string(z));
    snprintf(message, taille, "Serrez la sonde de la zone %u", (unsigned)z + 1);
    return true;
  }
  void annulerIdentification() override { actions.push_back("stop-identifier"); }
  bool lancerEssai(uint8_t z, bool banc, char *message, size_t taille) override {
    actions.push_back("essai " + std::to_string(z) + (banc ? " banc" : ""));
    snprintf(message, taille, "Essai lance sur la zone %u", (unsigned)z + 1);
    return true;
  }
  void annulerEssai() override { actions.push_back("stop-essai"); }
  void corpsEssai(char *out, size_t taille) override {
    snprintf(out, taille,
             "\"essai\":{\"zone\":0,\"restantS\":0,\"resultat\":\"\",\"bilan\":{\"zone\":2,\"verdict\":"
             "\"ok\",\"banc\":true,"
             "\"depart\":24.10,\"hausse\":0.62,\"autre\":0.05,\"secondes\":65,\"pente\":0.57}}");
  }
  bool calibrer(char *message, size_t taille) override {
    snprintf(message, taille, "Calibration : zone 2 decalee de -0.31 C");
    return true;
  }
  void corpsRapport(char *out, size_t taille) override {
    snprintf(out, taille, "\"texte\":\"Rapport \\\"du jour\\\"\"");
  }
  void envoyerRapport() override { actions.push_back("envoyerRapport"); }
  void corpsJours(uint16_t n, uint16_t depuis, char *out, size_t taille) override {
    snprintf(out, taille, "\"jours\":{\"n\":%u,\"depuis\":%u,\"jours\":[]}", (unsigned)n, (unsigned)depuis);
  }
  void corpsJournal(char *out, size_t taille) override {
    snprintf(out, taille, "\"texte\":\"Demarrage\\n\"");
  }
  void corpsSauvegarde(char *out, size_t taille) override {
    snprintf(out, taille, "\"sauvegarde\":{\"format\":\"terrarium-sauvegarde\"}");
  }
  bool restaurer(const char *json, size_t n, char *message, size_t taille) override {
    actions.push_back(std::string("restaurer ") + std::string(json, n));
    snprintf(message, taille, "Configuration restauree");
    return true;
  }
  ReglagesReseau &reseau() override { return res; }
  void sauverReseau() override { actions.push_back("sauverReseau"); }
  void alerteEssai() override { actions.push_back("alerteEssai"); }
  Protocole::SessionService &service() override { return session; }
  void sauverService() override {
    servicesSauves++;
    actions.push_back(session.cle[0] ? "sauverService ouverte" : "sauverService fermee");
  }
  Suivi::Reglage &suivi() override { return reglageSuivi; }
  void sauverSuivi() override {
    suivisSauves++;
    actions.push_back(Suivi::actif(reglageSuivi) ? "sauverSuivi actif" : "sauverSuivi coupe");
  }
  const char *identifiant() override { return id.c_str(); }
  bool montrerExpedition() override {
    actions.push_back("montrerExpedition");
    return ecran;
  }
  std::string webUtilisateur;
  int motsDePasseLocaux = 0;
  void renouvelerMotDePasseLocal(char *mdp, size_t taille, char *utilisateur, size_t tailleU) override {
    if (webUtilisateur.empty()) webUtilisateur = "admin";
    snprintf(mdp, taille, "nouveau%d\"pas", ++motsDePasseLocaux);  // un guillemet : la réponse l'échappe
    snprintf(utilisateur, tailleU, "%s", webUtilisateur.c_str());
    actions.push_back("motDePasseLocal");
  }
  uint8_t prochainAlea = 0xa0;  // des octets prévisibles : le banc refait le masque
  void aleatoire(uint8_t *sortie, size_t taille) override {
    for (size_t i = 0; i < taille; i++) sortie[i] = prochainAlea++;
  }
};

#endif
