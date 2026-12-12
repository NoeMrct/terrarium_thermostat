# Guidelines — serveur Exotic World (`serveur/`)

Un seul processus Node ≥ 20, auto-hébergeable (Docker ou machine), qui ajoute
à l'application ce qu'elle ne peut pas faire seule : broker MQTT avec droits
par socle, comptes, historique continu, notifications push, carnets par
e-mail, console d'administration, support, atelier, suivi des prototypes. Le
socle et l'application **fonctionnent sans lui** (décision `0009`) : rien de ce
qu'on y ajoute ne doit devenir indispensable à la régulation.

Nom : le code et les variables le nomment encore « serveur Terrariums » ;
côté client et dans les textes publics, c'est **le serveur Exotic World**
(voir `marque.md`).

## 1. Organisation

```
serveur.js          lecture de l'environnement, assemblage, ligne de commande
lib/<domaine>.js    une classe par domaine : Comptes, Broker, Historique, Support…
console/            console d'administration (HTML + JS sans framework, h())
test/*.test.js      node --test, un fichier par domaine (+ -branches, -recoins)
deploiement/        scripts de machine (installation, DuckDNS…)
```

- **Une classe par domaine**, exportée par `module.exports = { Classe, helpers… }`.
  Les fonctions pures utiles aux tests (`agreger`, `classer`, `masquer`…) sont
  exportées à côté.
- **Dépendances injectées au constructeur**, en objet nommé, avec des valeurs
  par défaut sûres :

  ```js
  class Commandes {
    constructor({ evenements, auteur = null, maintenant = () => Date.now(), delaiMs = DELAI_MS } = {}) { … }
  }
  ```

  Une classe dont un test doit avancer l'horloge reçoit `maintenant` (`Atelier`,
  `Audit`, `Support`, `Suivi`, `Historique`, `Commandes`) ; une fonction pure le
  prend en paramètre (`tourner(maintenant = Date.now())`). Du code plus ancien
  (comptes, API, broker) lit encore `Date.now()` : toute logique de délai
  nouvelle, ou retouchée, passe par `maintenant`.
  Pas de `require` d'un autre domaine pour « aller chercher » un objet : on le
  reçoit.
- `serveur.js` est le seul endroit qui lit `process.env` et assemble les classes.
  Une variable d'environnement nouvelle est documentée dans son en-tête **et**
  dans `serveur/README.md`.
- `'use strict';` et un bloc d'en-tête qui dit ce que le module garde, où, et
  combien de temps.

## 2. Données

- Fichiers sous `DONNEES` (par défaut `./donnees`), jamais de base externe.
- Séries et événements : **NDJSON, un fichier par socle et par mois**
  (`evenements/<id>/AAAA-MM.ndjson`), purgés selon la rétention
  (`RETENTION_JOURS`, `SUIVI_JOURS`).
- Écriture d'un fichier d'état : fichier temporaire puis `renameSync`
  (atomique), mode `0o600` pour ce qui est personnel.
- **Rien de long d'un trait.** Le broker, l'API et les tâches de fond se
  partagent un seul fil : tant qu'une fonction lit ou compresse, aucun socle
  n'est servi. Une lecture bornée (un jour, la fenêtre d'un rodage) reste
  synchrone, c'est plus simple. Ce qui parcourt une période qu'une requête
  HTTP choisit, ou toute la flotte, travaille un jour à la fois et sans
  bloquer (`fs.promises`, `zlib` asynchrone) : `Historique.lireSansBloquer()`,
  `parcourirParJour()`, `compresser()`. Entre deux attentes, un fichier a pu
  changer : on vérifie avant de remplacer, on relit ce qui a disparu, et un
  test le provoque (`test/historique-recoins.test.js`). Du code plus ancien
  lit encore toute la flotte d'un trait (le calcul des tendances, toutes les
  demi-heures) : ce qui est nouveau, ou retouché, suit cette règle.
- Tout identifiant venant de l'extérieur est validé par une expression
  (`/^terra[0-9A-Za-z]{6}$/`) **avant** de devenir un chemin.
- Données personnelles : le strict nécessaire, adresses masquées dans les
  journaux (`no…@exemple.fr`), export et effacement par le titulaire, journal
  d'audit chaîné. Toute donnée nouvelle se reporte dans
  `app/confidentialite*.html`.

## 3. API HTTP

- Routes dans `lib/api.js` (et `admin.js`, `support.js`, `atelier.js` pour les
  leurs), chemins en français sous `/api/` (`/api/compte/code`, `/api/infos`).
- Corps limité (`LIMITE_CORPS`), JSON uniquement ; réponses par `this.json(res,
  code, donnees)`, erreurs par `this.erreur(res, code, message)` → `{ erreur: '…' }`,
  avec un message lisible par un humain.
- Droits vérifiés au plus près de la route : propriétaire, partage
  (lecture / réglage), rôles `admin`, `support`, `atelier`.
- Une route nouvelle se documente dans `docs/api.md`.

## 4. Journal

`journal(msg)` (injecté) écrit une ligne horodatée ; pas de `console.log`
dispersés dans `lib/`. Jamais de secret, de code d'appairage ni d'adresse
complète dans un journal.

## 5. Tests

```
cd serveur && npm ci && npm test       # node --test, séquentiel
npm run couverture                     # 100 % de lib/** et serveur.js exigé
```

Une branche nouvelle arrive avec son test. Les tests créent leur dossier de
données temporaire et injectent leur horloge ; aucun ne dépend du réseau
extérieur. Bout en bout avec l'application : `outils/test-serveur.js`,
`test-support.js`, `test-atelier-serveur.js`.
