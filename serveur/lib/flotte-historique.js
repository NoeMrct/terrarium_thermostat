'use strict';
/* La flotte au fil du temps : une photo par heure (socles connus, en ligne,
   hors ligne, en défaut, versions du firmware, comptes, socles suivis), dans
   donnees/flotte-historique.ndjson, gardée aussi longtemps que l'historique
   des socles. La console en tire ses courbes du tableau de bord. */

const fs = require('fs');
const path = require('path');

class FlotteHistorique {
  constructor(dossier, { maintenant = () => Date.now(), retentionJours = 400 } = {}) {
    this.fichier = path.join(dossier, 'flotte-historique.ndjson');
    this.maintenant = maintenant;
    this.retentionJours = retentionJours;
    const d = this.lire(0).pop();
    this.derniereHeure = d ? Math.floor(Date.parse(d.t) / 3600000) : null;
  }

  // Appelée chaque minute : vrai quand l'heure a changé depuis la dernière photo.
  aNoter() { return Math.floor(this.maintenant() / 3600000) !== this.derniereHeure; }

  noter(photo) {
    if (!this.aNoter()) return false;
    const t = this.maintenant();
    this.derniereHeure = Math.floor(t / 3600000);
    try {
      fs.mkdirSync(path.dirname(this.fichier), { recursive: true });
      fs.appendFileSync(this.fichier, JSON.stringify({ t: new Date(t).toISOString(), ...photo }) + '\n');
      return true;
    } catch (e) { return false; }
  }

  // Du plus ancien au plus récent, depuis `depuisMs`.
  lire(depuisMs = 0) {
    let texte;
    try { texte = fs.readFileSync(this.fichier, 'utf8'); } catch (e) { return []; }
    const borne = new Date(depuisMs).toISOString();
    const sortie = [];
    for (const l of texte.split('\n')) {
      if (!l) continue;
      try { const p = JSON.parse(l); if (p.t >= borne) sortie.push(p); } catch (e) { /* ligne coupée : ignorée */ }
    }
    return sortie;
  }

  purger() {
    const borne = this.maintenant() - this.retentionJours * 86400000;
    const tout = this.lire(0);
    const gardees = tout.filter(p => Date.parse(p.t) >= borne);
    if (gardees.length === tout.length) return 0;
    fs.writeFileSync(this.fichier, gardees.map(p => JSON.stringify(p)).join('\n') + (gardees.length ? '\n' : ''));
    return tout.length - gardees.length;
  }
}

module.exports = { FlotteHistorique };
