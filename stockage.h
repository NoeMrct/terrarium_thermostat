/* stockage.h — persistance : NVS pour les réglages, LittleFS pour l'historique,
   le journal et la file d'alertes en attente d'envoi. */
#ifndef STOCKAGE_H
#define STOCKAGE_H

#include "config.h"
#include "reglages.h"    // structures de réglages et leurs règles, testables sur PC
#include "regulation.h"  // modèle de la plaque (ModelePlaque)
#include "protocole.h"   // session d'accès support (Protocole::SessionService)
#include "majauto.h"     // état des mises à jour automatiques (MajAuto::Etat)

namespace Stockage {

void demarrer();  // monte LittleFS, ouvre la NVS
bool systemeFichiersPret();
size_t espaceLibreFichiers();  // octets libres du système de fichiers
bool testNvs();                // écriture + relecture (test usine)

// --- réglages de zones ---
void chargerZones(ReglagesZone cfg[NB_ZONES], String &rapportCorrections);
void sauverZone(uint8_t z, const ReglagesZone &r);

// --- plages horaires (F5) : chargées après les zones (leurs coupures les bornent) ---
void chargerProgramme(Programme &p, const ReglagesZone cfg[NB_ZONES]);
void sauverProgramme(const Programme &p);

// --- défauts verrouillés : ils doivent survivre à un redémarrage ---
void chargerDefauts(uint8_t d[NB_ZONES]);
void sauverDefauts(const uint8_t d[NB_ZONES]);

// --- point de fonctionnement appris ---
float lireBiais(uint8_t z);
void sauverBiais(uint8_t z, float b);

// --- modèle de la plaque appris (gain, retard de la sonde) ---
// false si rien d'enregistré ou si l'enregistrement est invalide : la
// régulation garde alors le modèle du prototype et apprendra la plaque.
bool lireModele(uint8_t z, ModelePlaque &m);
void sauverModele(uint8_t z, const ModelePlaque &m);
void oublierModele(uint8_t z);

// --- horloge de secours ---
uint32_t lireEpoch();
void sauverEpoch(uint32_t e);

// Petit compteur persistant (redémarrages anormaux en série).
uint8_t lireCompteur(const char *cle);
void ecrireCompteur(const char *cle, uint8_t valeur);

// Résumés journaliers, un an au plus. `rang` 0 = le plus récent.
static const uint16_t JOURS_MAX = 366;
void joursAjouter(const ResumeJour &j);
uint16_t joursNombre();
bool joursLire(uint16_t rang, ResumeJour &j);

// --- réglages réseau et globaux ---
ReglagesReseau &reseau();
void sauverReseau();
ReglagesGlobaux &globaux();
void sauverGlobaux();
// Génère un jeton s'il n'en existe pas encore. Renvoie true si un nouveau a
// été créé (c'est alors le premier démarrage de cet appareil).
bool assurerJeton();
void regenererJeton();
// Tire le mot de passe du point d'accès s'il manque (ou s'il est resté sur
// l'ancien mot de passe commun) et l'enregistre. Vrai s'il vient d'être tiré.
// À appeler radio allumée : esp_random() n'est vraiment aléatoire qu'avec elle.
bool assurerMotDePasseAp();

// --- dernière mise à jour du firmware (NVS) ---
EtatMaj &etatMaj();
void sauverEtatMaj();

// --- mises à jour automatiques (NVS) : report, annonce, tentatives, refus ---
MajAuto::Etat &etatMajAuto();
void sauverEtatMajAuto();

// --- accès support (NVS) : la session tient à travers un redémarrage ---
Protocole::SessionService &service();
void sauverService();  // une session vide est retirée de la NVS
// Suivi rapproché (3.6) : période, durée, échéance. Coupé, il quitte la NVS.
Suivi::Reglage &suivi();
void sauverSuivi();

// --- statistiques cumulées ---
void chargerStats(StatsZone s[NB_ZONES]);
void sauverStats(const StatsZone s[NB_ZONES]);

// --- historique circulaire ---
void histAjouter(const Echantillon &e);
uint32_t histNombre();
uint32_t histCapacite();
void histEffacer();

// Parcours en gardant le fichier ouvert : indispensable pour l'export, où
// rouvrir le fichier à chaque point coûtait une ouverture LittleFS par
// échantillon (plusieurs milliers pour un export complet).
typedef bool (*VisiteurHist)(const Echantillon &e, void *contexte);
void histParcourir(uint32_t rangDebut, uint32_t pas, VisiteurHist visiteur, void *contexte);

// --- journal d'événements ---
void journalAjouter(const String &ligne);
String journalQueue(size_t maxOctets);  // fin du fichier
void journalEffacer();

// --- plantages (traces.h) : les cinq derniers, une ligne JSON chacun ---
void plantageAjouter(const char *ligneJson);
uint8_t plantagesNombre();
String plantagesJson();  // « [{…},{…}] », du plus ancien au plus récent
void plantagesEffacer();

// --- file d'alertes persistante ---
void alerteEmpiler(const String &texte);
bool alerteTete(String &texte);
void alerteDefiler();
uint16_t alertesEnAttente();

}  // namespace Stockage

#endif  // STOCKAGE_H
