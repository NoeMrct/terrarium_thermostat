'use strict';
/* Rapatriement de l'historique d'un socle.

   Le socle garde quatorze jours de points à la minute, réseau ou pas. Quand il
   revient après un trou (Wi-Fi perdu, box redémarrée, serveur arrêté), le
   serveur lui redemande ce qui lui manque et le range à sa minute dans son
   propre historique : la courbe n'a plus de ligne droite là où seul le réseau
   manquait. Un trou qui reste après le rapatriement, c'est que le socle était
   éteint (ou sans heure).

   La lecture « historique » se passe du code d'appairage (lecture seule).
   Elle se fait par fenêtres d'une heure (60 points, bien sous la taille d'une
   réponse même quand le socle y ajoute la demande et les défauts), de la plus
   récente à la plus ancienne, jusqu'au début du trou. Les colonnes sont prises
   par leur nom (« format » de la réponse) : un socle qui en publie plus ou
   moins est compris. Un point que le serveur avait déjà n'est jamais remplacé. */

const { COLONNES } = require('./historique');

const FENETRE_H = 1;
const MAX_HEURES = 14 * 24;          // ce que garde le socle
const DELAI_MS = 10000;              // une fenêtre sans réponse : le socle est occupé ou parti
const DEMARRAGE_MS = 20000;          // un socle qui revient a d'abord autre chose à faire
const SEUIL_TROU_S = 300;            // un trou de moins de cinq minutes ne vaut pas la peine
const PAUSE_MS = 150;                // entre deux fenêtres : le socle régule, il ne sert pas que nous

// Les colonnes du socle vers celles du serveur. Un défaut du socle (code non
// nul) devient l'alerte « défaut » (1) ; le reste garde son nom.
function convertisseur(format) {
  const noms = Array.isArray(format) && format.length ? format : ['epoch', 't1', 'consigne1', 't2', 'consigne2'];
  const index = nom => noms.indexOf(nom);
  const plan = COLONNES.map((nom, i) => {
    if (i === 0) return p => p[index('epoch') >= 0 ? index('epoch') : 0];
    const j = index(nom);
    if (j >= 0) return p => (p[j] === undefined ? null : p[j]);
    const d = nom === 'alerte1' ? index('defaut1') : nom === 'alerte2' ? index('defaut2') : -1;
    if (d >= 0) return p => (p[d] === null || p[d] === undefined ? null : (p[d] ? 1 : 0));
    return () => null;
  });
  return p => {
    const q = plan.map(f => f(p));
    while (q.length > 5 && q[q.length - 1] === null) q.pop();
    return q;
  };
}

class Rapatriement {
  constructor({ broker, historique, evenements = null, journal = () => {}, maintenant = () => Date.now(),
    maxSimultanes = 2, demarrageMs = DEMARRAGE_MS, pauseMs = PAUSE_MS, delaiMs = DELAI_MS } = {}) {
    Object.assign(this, { broker, historique, evenements, journal, maintenant, maxSimultanes, demarrageMs, pauseMs, delaiMs });
    this.taches = new Map();          // id -> { etat, raison, de, a, fenetres, recus, ajoutes, manquantAvant, manquantApres, debut, fin, erreur }
    this.file = [];
    this.actifs = 0;
    this.minuteurs = new Map();
    this.arrete = false;
  }

  // Ce que la console affiche (dernière tâche du socle).
  etat(id) {
    const t = this.taches.get(id);
    return t ? { ...t, debut: new Date(t.debut).toISOString(), fin: t.fin ? new Date(t.fin).toISOString() : null } : null;
  }

  // Secondes sans point entre deux instants.
  manquant(id, de, a) { return this.historique.trous(id, de, a, SEUIL_TROU_S).reduce((n, [x, y]) => n + (y - x), 0); }

  // Un socle revient (ou se montre pour la première fois depuis le démarrage
  // du serveur) : s'il manque des minutes depuis son dernier point, on les lui
  // redemande, après lui avoir laissé le temps de se remettre.
  surRetour(id) {
    if (this.arrete || this.minuteurs.has(id)) return;
    const m = setTimeout(() => {
      this.minuteurs.delete(id);
      const maintenantS = Math.floor(this.maintenant() / 1000);
      // Le trou qui vient de se fermer (ou qui court encore) : celui qui finit
      // dans le quart d'heure. Les plus anciens sont des coupures déjà vues.
      // Un socle tout neuf : ses quatorze jours d'avant le serveur, s'il en a.
      const trous = this.historique.trous(id, maintenantS - MAX_HEURES * 3600, maintenantS, SEUIL_TROU_S);
      const trou = trous.filter(([, y]) => maintenantS - y < 900).pop();
      if (!trou || !this.historique.dernierPoint(id)) return;
      this.lancer(id, { depuisS: trou[0], raison: 'retour du socle' });
    }, this.demarrageMs);
    if (m.unref) m.unref();
    this.minuteurs.set(id, m);
  }

  // Demande le rapatriement d'une période (par défaut, les quatorze jours).
  lancer(id, { depuisS = null, raison = 'demande' } = {}) {
    const cours = this.taches.get(id);
    if (cours && (cours.etat === 'en attente' || cours.etat === 'en cours')) return this.etat(id);
    const maintenantS = Math.floor(this.maintenant() / 1000);
    const de = Math.max(maintenantS - MAX_HEURES * 3600, depuisS || 0);
    this.taches.set(id, { etat: 'en attente', raison, de, a: maintenantS, fenetres: 0, recus: 0, ajoutes: 0,
      manquantAvant: this.manquant(id, de, maintenantS), manquantApres: null, debut: this.maintenant(), fin: null, erreur: null });
    this.file.push(id);
    this.suivant();
    return this.etat(id);
  }

  suivant() {
    while (!this.arrete && this.actifs < this.maxSimultanes && this.file.length) {
      const id = this.file.shift();
      this.actifs++;
      this.executer(id).catch(e => {
        const t = this.taches.get(id);
        if (t) Object.assign(t, { etat: 'échec', erreur: e.message || String(e), fin: this.maintenant() });
        this.journal(`historique : ${id}, rapatriement en échec (${e.message || e})`);
      }).finally(() => { this.actifs--; this.suivant(); });
    }
  }

  async executer(id) {
    const t = this.taches.get(id);
    t.etat = 'en cours';
    const points = [];
    let echecs = 0, plusAncien = Infinity;
    for (let decalage = 0; decalage < MAX_HEURES && !this.arrete; decalage += FENETRE_H) {
      if (decalage && this.pauseMs) await new Promise(r => setTimeout(r, this.pauseMs));
      let r;
      try {
        // « toutes » : demande, défaut et part de chauffe (firmware 3.6) ; un socle d'avant l'ignore.
        r = await this.broker.commander(id, 'historique', { heures: FENETRE_H, max: FENETRE_H * 60, decalage, colonnes: 'toutes' }, this.delaiMs);
      } catch (e) {
        if (++echecs >= 3) throw new Error(`le socle ne répond plus (fenêtre de ${decalage} h)`, { cause: e });
        decalage -= FENETRE_H;                                // la même fenêtre, une fois de plus
        continue;
      }
      t.fenetres++;
      if (!r || r.ok === false) throw new Error((r && r.erreur) || 'lecture refusée par le socle');
      const convertir = convertisseur(r.format);
      const lot = (Array.isArray(r.points) ? r.points : []).filter(Array.isArray).map(convertir).filter(p => Number.isFinite(p[0]) && p[0] > 0);
      t.recus += lot.length;
      for (const p of lot) if (p[0] >= t.de && p[0] <= t.a) points.push(p);
      if (!lot.length) break;                                  // plus rien de plus ancien
      const ancien = Math.min(...lot.map(p => p[0]));
      // Déjà avant le début du trou, ou un socle qui ne sait pas reculer : fini.
      if (ancien <= t.de || ancien >= plusAncien) break;
      plusAncien = ancien;
    }
    t.ajoutes = this.historique.fusionner(id, points);
    t.manquantApres = this.manquant(id, t.de, t.a);
    Object.assign(t, { etat: 'fini', fin: this.maintenant() });
    this.journal(`historique : ${id}, ${t.ajoutes} minute(s) rapatriée(s) du socle (${t.raison})`);
    if (t.ajoutes && this.evenements) {
      this.evenements.noter(id, 'rapatriement', { minutes: t.ajoutes, de: new Date(t.de * 1000).toISOString(),
        a: new Date(t.a * 1000).toISOString(), raison: t.raison, resteSansDonneesS: t.manquantApres });
    }
    return t;
  }

  arreter() {
    this.arrete = true;
    for (const m of this.minuteurs.values()) clearTimeout(m);
    this.minuteurs.clear();
    this.file = [];
  }
}

module.exports = { Rapatriement, convertisseur, FENETRE_H, MAX_HEURES };
