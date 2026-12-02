'use strict';
/* Alertes de tendance : ce qui glisse avant de tomber en panne.

   Calculées sur l'historique à la minute (dix jours) et la chronologie
   (quatorze jours) de chaque socle, toutes les demi-heures, et gardées en
   mémoire pour « À regarder » et la fiche du socle. Chaque tendance compare
   les trois derniers jours aux sept d'avant, avec assez de mesures des deux
   côtés pour ne pas crier au loup sur un socle tout juste branché :

   - chauffe : il faut alimenter le tapis de plus en plus pour tenir la
     consigne (tapis qui faiblit, pièce plus froide, sonde déplacée) ;
   - écart : la zone tient de moins en moins sa consigne à ±1 °C ;
   - signal : le Wi-Fi baisse nettement ;
   - mémoire : le minimum du jour baisse cinq jours de suite (fuite) ;
   - hors ligne de plus en plus souvent ; défaut ou dérive à répétition ;
     redémarrages anormaux (chien de garde, panique) ; chutes de tension
     (alimentation qui flanche).

   Ce sont des pistes à regarder, pas des pannes : la console les montre
   sous les alertes, en gravité « faible » ou « normale ». */

const JOUR = 86400;
const arrondi = v => Math.round(v);
const iso = s => new Date(s * 1000).toISOString();

class Tendances {
  constructor({ historique, evenements = null, maintenant = () => Date.now() } = {}) {
    this.historique = historique;
    this.evenements = evenements;
    this.maintenant = maintenant;
    this.cache = new Map();          // id -> { t, liste }
  }

  // Ce qui est su d'un socle (calculé au plus tard il y a une demi-heure).
  pour(id) { const c = this.cache.get(id); return c ? c.liste : []; }

  // Recalcule si la dernière fois date de plus de `ageMaxMs`.
  aJour(id, ageMaxMs = 1800000) {
    const c = this.cache.get(id);
    if (c && this.maintenant() - c.t < ageMaxMs) return c.liste;
    return this.calculer(id);
  }

  calculer(id) {
    let liste;
    try { liste = this.analyser(id); } catch (e) { liste = []; }
    this.cache.set(id, { t: this.maintenant(), liste });
    return liste;
  }

  analyser(id) {
    const fin = Math.floor(this.maintenant() / 1000);
    const coupe = fin - 3 * JOUR;
    const liste = [];
    const pousser = (type, gravite, texte, extra = {}) => liste.push({ type, gravite, texte, ...extra });

    const pts = this.historique ? this.historique.lire(id, fin - 10 * JOUR, fin, 60, Infinity) : [];
    const recent = pts.filter(p => p[0] >= coupe), avant = pts.filter(p => p[0] < coupe);
    for (const z of [0, 1]) {
      const ti = 1 + 2 * z, ci = 2 + 2 * z, chi = 7 + z;
      const stats = serie => {
        let n = 0, dans = 0, chauffe = 0, nch = 0;
        for (const p of serie) {
          if (p[ti] === null || p[ti] === undefined || p[ci] === null || p[ci] === undefined || p[ci] <= 0) continue;
          n++;
          if (Math.abs(p[ti] - p[ci]) <= 100) {
            dans++;
            if (p[chi] !== null && p[chi] !== undefined) { chauffe += p[chi]; nch++; }
          }
        }
        return { n, part: n ? (100 * dans) / n : null, chauffe: nch ? chauffe / nch : null, nch };
      };
      const r = stats(recent), a = stats(avant);
      // Au moins 12 h de mesures récentes et 24 h avant.
      if (r.n < 720 || a.n < 1440) continue;
      if (r.chauffe !== null && a.chauffe !== null && r.nch >= 360 && a.nch >= 720 && r.chauffe - a.chauffe >= 15 && r.chauffe >= 1.3 * a.chauffe) {
        pousser('tendance-chauffe', 'faible', `zone ${z + 1} : il faut chauffer de plus en plus pour tenir la consigne (${arrondi(a.chauffe)} % → ${arrondi(r.chauffe)} % du temps) — tapis qui faiblit, pièce plus froide ou sonde déplacée`,
          { zone: z + 1, avant: arrondi(a.chauffe), apres: arrondi(r.chauffe) });
      }
      if (a.part - r.part >= 15) {
        pousser('tendance-ecart', 'normale', `zone ${z + 1} : tient de moins en moins sa consigne à ±1 °C (${arrondi(a.part)} % → ${arrondi(r.part)} % du temps)`,
          { zone: z + 1, avant: arrondi(a.part), apres: arrondi(r.part) });
      }
    }
    const moyenne = (serie, i) => {
      let s = 0, n = 0;
      for (const p of serie) if (p[i] !== null && p[i] !== undefined) { s += p[i]; n++; }
      return n >= 60 ? s / n : null;
    };
    const sr = moyenne(recent, 11), sa = moyenne(avant, 11);
    if (sr !== null && sa !== null && sa - sr >= 8 && sr < -72) {
      pousser('tendance-signal', 'faible', `signal Wi-Fi en baisse (${arrondi(sa)} → ${arrondi(sr)} dBm en moyenne) : box déplacée, obstacle, ou socle à rapprocher`,
        { avant: arrondi(sa), apres: arrondi(sr) });
    }
    // Mémoire : le minimum de chaque tranche de 24 h (comptées depuis
    // maintenant, pour qu'un jour entamé ne fausse rien), cinq de suite en baisse.
    const parJour = new Map();
    for (const p of pts) {
      if (p[12] === null || p[12] === undefined) continue;
      const j = Math.floor((fin - p[0]) / JOUR);
      parJour.set(j, Math.min(parJour.has(j) ? parJour.get(j) : Infinity, p[12]));
    }
    const mins = [...parJour.entries()].sort((x, y) => y[0] - x[0]).map(x => x[1]).slice(-6);
    if (mins.length >= 5 && mins.every((v, i) => i === 0 || v < mins[i - 1]) && mins[mins.length - 1] < 0.85 * mins[0]) {
      pousser('tendance-memoire', 'normale', `mémoire libre en baisse chaque jour (${arrondi(mins[0] / 1024)} → ${arrondi(mins[mins.length - 1] / 1024)} Ko au plus bas) : fuite probable`,
        { avant: mins[0], apres: mins[mins.length - 1] });
    }

    // La chronologie : ce qui se répète.
    if (this.evenements) {
      const ev = this.evenements.lire(id, { depuis: iso(fin - 14 * JOUR), limite: 20000 });
      const semaine = iso(fin - 7 * JOUR);
      const compter = (filtre, de, a = null) => ev.filter(e => filtre(e) && e.t >= de && (!a || e.t < a)).length;
      const hl = compter(e => e.type === 'hors ligne', semaine), hlAvant = compter(e => e.type === 'hors ligne', iso(fin - 14 * JOUR), semaine);
      if (hl >= 5 && hl >= 2 * Math.max(1, hlAvant)) {
        pousser('tendance-horsligne', 'faible', `hors ligne de plus en plus souvent (${hl} fois en 7 jours, ${hlAvant} la semaine d'avant)`, { avant: hlAvant, apres: hl });
      }
      const defauts = compter(e => e.type === 'defaut', semaine);
      if (defauts >= 3) pousser('tendance-defaut', 'normale', `défaut à répétition : ${defauts} fois en 7 jours (sonde ou connecteur qui lâche ?)`, { apres: defauts });
      const derives = compter(e => e.type === 'derive', semaine);
      if (derives >= 3) pousser('tendance-derive', 'faible', `dérive à répétition : ${derives} fois en 7 jours (consigne trop haute pour la pièce, tapis trop faible ?)`, { apres: derives });
      const plantages = compter(e => e.type === 'redemarrage' && /PANIQUE|WATCHDOG/i.test(String(e.reset || '')), semaine);
      if (plantages >= 2) pousser('tendance-plantages', 'normale', `${plantages} redémarrages anormaux en 7 jours (chien de garde, panique) : lire les plantages`, { apres: plantages });
      const chutes = compter(e => e.type === 'redemarrage' && /CHUTE/i.test(String(e.reset || '')), semaine);
      if (chutes >= 2) pousser('tendance-alimentation', 'normale', `${chutes} chutes de tension en 7 jours : alimentation 12 V ou câble qui flanche`, { apres: chutes });
    }
    return liste;
  }

  // Tous les socles, l'un après l'autre (le serveur s'en charge toutes les demi-heures).
  toutCalculer(ids) {
    let n = 0;
    for (const id of ids) { if (this.calculer(id).length) n++; }
    for (const id of this.cache.keys()) if (!ids.includes(id)) this.cache.delete(id);
    return n;
  }
}

module.exports = { Tendances };
