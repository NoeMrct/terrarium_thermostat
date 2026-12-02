'use strict';
/* Commandes reçues par chaque socle, et leur résultat.

   Le serveur voit passer tout ce que les applications, la console et le
   support commandent à un socle (<prefixe>/<id>/cmd), et ce que le socle
   répond (<prefixe>/<id>/reponse). Chaque commande qui change quelque chose
   (consigne, réglage, entretien, essai, mise à jour…) entre à la frise du
   socle avec qui l'a envoyée, si elle était signée, et ce que le socle a
   répondu (accepté, refusé et pourquoi, ou rien dans les 20 s).

   Les lectures (état, statistiques, version, historique, plantages) ne sont
   pas notées : elles ne changent rien et reviennent sans cesse. Rien de
   secret : la signature n'est jamais gardée, les champs sensibles sont
   masqués comme au suivi complet (lib/suivi.js), les comptes pseudonymisés
   comme au journal d'audit. */

const { lireCommande } = require('./suivi');
const { refCompte } = require('./audit');

const LECTURES = new Set(['etat', 'stats', 'version', 'historique', 'plantages']);
// Ces actions lisent quand elles n'ont aucun paramètre (PROTOCOLE.md).
const LECTURES_SANS_PARAMETRE = new Set(['globaux', 'programme', 'reseau', 'suivi']);
const DELAI_MS = 20000;            // sans réponse passé ce délai : noté comme tel
const MAX_ATTENTES = 2000;         // une application qui inonderait le broker ne gonfle pas la mémoire
const MAX_CHAMPS = 16;
const MAX_TEXTE = 80;
const MAX_OBJET = 400;             // un programme de plages : gardé s'il reste court

// Ce qu'on garde des paramètres d'une commande (déjà masqués).
function parametres(v) {
  const p = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === 'req' || k === 'action' || k === 'ts' || k === 'c') continue;
    if (Object.keys(p).length >= MAX_CHAMPS) { p['…'] = true; break; }
    if (typeof x === 'string') p[k] = x.length > MAX_TEXTE ? x.slice(0, MAX_TEXTE) + '…' : x;
    else if (x && typeof x === 'object') {
      const j = JSON.stringify(x);
      p[k] = j.length > MAX_OBJET ? '…' : x;
    } else p[k] = x;
  }
  return p;
}

class Commandes {
  constructor({ evenements, auteur = null, maintenant = () => Date.now(), delaiMs = DELAI_MS } = {}) {
    this.evenements = evenements;
    this.auteur = auteur;            // req -> qui, pour ce que le serveur envoie au nom du support (broker.auteurs)
    this.maintenant = maintenant;
    this.delaiMs = delaiMs;
    this.attentes = new Map();       // "<id>:<req>" -> { e, minuteur }
  }

  // Branché sur l'événement « trafic » du broker.
  surTrafic(id, reste, texte, meta = {}) {
    if (reste === 'cmd') this.commande(id, texte, meta);
    else if (reste === 'reponse') this.reponse(id, texte);
  }

  commande(id, texte, meta) {
    const c = lireCommande(texte);
    const v = c.v && typeof c.v === 'object' && !Array.isArray(c.v) ? c.v : {};
    const action = typeof v.action === 'string' ? v.action.slice(0, 40) : null;
    if (!action || LECTURES.has(action)) return;
    const params = parametres(v);
    if (LECTURES_SANS_PARAMETRE.has(action) && !Object.keys(params).some(k => k !== 'jeton')) return;
    const req = typeof v.req === 'string' || typeof v.req === 'number' ? String(v.req).slice(0, 40) : '';
    const qui = meta && meta.login ? refCompte(meta.login) : meta && meta.role === 'admin' ? 'administration'
      : (req && this.auteur && this.auteur(req)) || 'serveur';
    const e = { id, action, params, qui, signee: !!c.signee, t: this.maintenant() };
    if (!req) { this.noter(e, null); return; }
    const cle = `${id}:${req}`;
    if (this.attentes.has(cle)) return;          // la même commande republiée (pont, nouvel envoi) : une fois
    if (this.attentes.size >= MAX_ATTENTES) {
      const [ancienne, a] = this.attentes.entries().next().value;
      clearTimeout(a.minuteur);
      this.attentes.delete(ancienne);
      this.noter(a.e, { sansReponse: true });
    }
    const minuteur = setTimeout(() => {
      this.attentes.delete(cle);
      this.noter(e, { sansReponse: true });
    }, this.delaiMs);
    if (minuteur.unref) minuteur.unref();
    this.attentes.set(cle, { e, minuteur });
  }

  reponse(id, texte) {
    let r;
    try { r = JSON.parse(String(texte)); } catch (e) { return; }
    if (!r || typeof r !== 'object' || (typeof r.req !== 'string' && typeof r.req !== 'number')) return;
    const cle = `${id}:${String(r.req)}`;
    const a = this.attentes.get(cle);
    if (!a) return;
    clearTimeout(a.minuteur);
    this.attentes.delete(cle);
    this.noter(a.e, r.ok === false ? { ok: false, erreur: String(r.erreur || 'refus').slice(0, 160) } : { ok: true });
  }

  noter(e, resultat) {
    if (!this.evenements) return;
    this.evenements.noter(e.id, 'commande', { action: e.action, params: e.params, qui: e.qui, signee: e.signee,
      envoyee: new Date(e.t).toISOString(), ...(resultat || {}) });
  }

  // Un socle dont l'historique s'efface : ses commandes en attente ne seront pas notées.
  oublier(id) {
    for (const [cle, a] of this.attentes) {
      if (cle.startsWith(`${id}:`)) { clearTimeout(a.minuteur); this.attentes.delete(cle); }
    }
  }

  arreter() {
    for (const a of this.attentes.values()) clearTimeout(a.minuteur);
    this.attentes.clear();
  }
}

module.exports = { Commandes, LECTURES };
