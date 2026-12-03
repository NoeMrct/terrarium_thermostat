'use strict';
/* Un IndexedDB en mémoire, juste ce que l'historique local de l'application
   emploie : des bases, un magasin à clé composée (keyPath en tableau), put,
   curseur borné ou non (continue, delete), delete d'un intervalle, fermeture,
   suppression de la base. Les réponses arrivent plus tard (setImmediate),
   comme dans un navigateur. Les pannes se commandent :
     ouverture : 'erreur' | 'bloquee' | 'exception'
     lecture : 'erreur'          transaction : 'exception'
     suppression : 'bloquee' | 'exception' */

const plusTard = f => setImmediate(f);

function comparer(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) { const c = comparer(a[i], b[i]); if (c) return c; }
    return a.length - b.length;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

class Intervalle {
  constructor(bas, haut) { this.lower = bas; this.upper = haut; }
  includes(cle) { return comparer(cle, this.lower) >= 0 && comparer(cle, this.upper) <= 0; }
  static bound(bas, haut) { return new Intervalle(bas, haut); }
}

const requete = () => ({ result: undefined, onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null });
const appeler = (r, quoi) => { if (typeof r[quoi] === 'function') r[quoi](); };

function idbFactice(pannes = {}) {
  const bases = new Map();          // nom -> { magasins: Map(nom -> { chemin, lignes: Map(cléJSON -> { cle, valeur }) }) }
  function magasin(base, nom) {
    const m = base.magasins.get(nom);
    return {
      createIndex() {},
      put(v) { const cle = m.chemin.map(k => v[k]); m.lignes.set(JSON.stringify(cle), { cle, valeur: v }); },
      delete(intervalle) { for (const [k, l] of m.lignes) if (intervalle.includes(l.cle)) m.lignes.delete(k); },
      openCursor(intervalle) {
        const r = requete();
        if (pannes.lecture === 'erreur') { plusTard(() => appeler(r, 'onerror')); return r; }
        const lignes = [...m.lignes.values()].filter(l => !intervalle || intervalle.includes(l.cle)).sort((a, b) => comparer(a.cle, b.cle));
        let i = 0;
        const etape = () => {
          if (i >= lignes.length) { r.result = null; appeler(r, 'onsuccess'); return; }
          const l = lignes[i];
          r.result = { value: l.valeur, continue() { i++; plusTard(etape); }, delete() { m.lignes.delete(JSON.stringify(l.cle)); } };
          appeler(r, 'onsuccess');
        };
        plusTard(etape);
        return r;
      }
    };
  }
  const indexedDB = {
    open(nom) {
      if (pannes.ouverture === 'exception') throw new Error('IndexedDB refusé');
      const r = requete();
      plusTard(() => {
        if (pannes.ouverture === 'erreur') { appeler(r, 'onerror'); return; }
        if (pannes.ouverture === 'bloquee') { appeler(r, 'onblocked'); return; }
        let base = bases.get(nom);
        const neuve = !base;
        if (neuve) { base = { magasins: new Map(), fermee: false }; bases.set(nom, base); }
        base.fermee = false;
        r.result = {
          createObjectStore(n, o) { base.magasins.set(n, { chemin: [].concat(o.keyPath), lignes: new Map() }); return magasin(base, n); },
          transaction() { if (pannes.transaction === 'exception') throw new Error('transaction impossible'); return { objectStore: n => magasin(base, n) }; },
          close() { base.fermee = true; }
        };
        if (neuve) appeler(r, 'onupgradeneeded');
        appeler(r, 'onsuccess');
      });
      return r;
    },
    deleteDatabase(nom) {
      if (pannes.suppression === 'exception') throw new Error('suppression impossible');
      const r = requete();
      plusTard(() => {
        if (pannes.suppression === 'bloquee') { appeler(r, 'onblocked'); return; }
        bases.delete(nom);
        appeler(r, 'onsuccess');
      });
      return r;
    }
  };
  // Les points gardés (base « terrariums », magasin « points »), pour les vérifications.
  const points = () => {
    const b = bases.get('terrariums');
    return b && b.magasins.get('points') ? [...b.magasins.get('points').lignes.values()].map(l => l.valeur) : [];
  };
  // Des points posés d'avance, comme laissés par une visite précédente.
  const semer = lignes => {
    if (!bases.has('terrariums')) bases.set('terrariums', { magasins: new Map([['points', { chemin: ['id', 'e'], lignes: new Map() }]]), fermee: true });
    const m = bases.get('terrariums').magasins.get('points');
    for (const v of lignes) m.lignes.set(JSON.stringify([v.id, v.e]), { cle: [v.id, v.e], valeur: v });
  };
  return { indexedDB, IDBKeyRange: Intervalle, bases, points, semer, pannes };
}

module.exports = { idbFactice };
