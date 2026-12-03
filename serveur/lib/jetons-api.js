'use strict';
/* Jetons d'API en lecture seule (HE4).

   Pour un tableau de bord, une domotique, un script : l'état de la flotte,
   les mesures et ce que chaque socle a vécu, sans donnée personnelle ni
   secret, et sans rien pouvoir changer (les adresses ouvertes sont dans
   lib/admin.js, PERMIS_LECTURE ; docs/api.md les décrit). Un administrateur
   les crée et les retire depuis la console ; le jeton n'est montré qu'une
   fois, le serveur n'en garde que l'empreinte (SHA-256). Chaque création et
   chaque retrait entrent au journal d'audit ; le dernier usage et le nombre
   d'appels se lisent dans la console.

   donnees/jetons-api.json : { v: 1, jetons: [{ id, nom, empreinte, cree, par, expire, vu, appels }] } */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PREFIXE = 'trl_';
const FORME = /^trl_[0-9a-f]{48}$/;
const empreinteDe = j => crypto.createHash('sha256').update(j).digest('hex');
const ECRITURE_MS = 3600000;   // le dernier usage s'écrit au plus une fois par heure et par jeton

class JetonsApi {
  constructor(dossier, { maintenant = () => Date.now() } = {}) {
    this.fichier = path.join(dossier, 'jetons-api.json');
    this.maintenant = maintenant;
    this.d = { v: 1, jetons: [] };
    try {
      const lu = JSON.parse(fs.readFileSync(this.fichier, 'utf8'));
      if (lu && lu.v === 1 && Array.isArray(lu.jetons)) this.d = lu;
    } catch (e) { /* premier démarrage */ }
    this.ecrit = new Map();   // id → dernière écriture de son usage
  }

  sauver() {
    const tmp = this.fichier + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.d), { mode: 0o600 });
    fs.renameSync(tmp, this.fichier);
  }

  static estJetonApi(j) { return typeof j === 'string' && j.startsWith(PREFIXE); }

  // Un nouveau jeton : rendu une seule fois, avec ce que la console en montre.
  creer({ nom, jours = null, par = null }) {
    const n = typeof nom === 'string' ? nom.replace(/\p{Cc}/gu, ' ').trim().slice(0, 60) : '';
    if (!n) throw new Error('nom : à quoi sert ce jeton');
    if (jours !== null && !(Number.isInteger(jours) && jours >= 1 && jours <= 3650)) throw new Error('jours : de 1 à 3650, ou rien pour un jeton sans fin');
    const jeton = PREFIXE + crypto.randomBytes(24).toString('hex');
    const maintenant = this.maintenant();
    const e = { id: crypto.randomBytes(8).toString('hex'), nom: n, empreinte: empreinteDe(jeton), cree: new Date(maintenant).toISOString(), par,
      expire: jours ? new Date(maintenant + jours * 86400000).toISOString() : null, vu: null, appels: 0 };
    this.d.jetons.push(e);
    this.sauver();
    return { jeton, ...JetonsApi.vue(e) };
  }

  static vue(e) { return { id: e.id, nom: e.nom, cree: e.cree, par: e.par, expire: e.expire, vu: e.vu, appels: e.appels }; }
  lister() { return this.d.jetons.map(JetonsApi.vue); }

  revoquer(id) {
    const i = this.d.jetons.findIndex(e => e.id === id);
    if (i < 0) return null;
    const [e] = this.d.jetons.splice(i, 1);
    this.ecrit.delete(id);
    this.sauver();
    return JetonsApi.vue(e);
  }

  // Le jeton présenté : son entrée s'il existe et vaut encore, sinon null.
  // L'empreinte se compare à durée constante ; l'usage est compté.
  authentifier(jeton) {
    if (!FORME.test(jeton)) return null;
    const emp = Buffer.from(empreinteDe(jeton), 'hex');
    const maintenant = this.maintenant();
    const e = this.d.jetons.find(x => crypto.timingSafeEqual(Buffer.from(x.empreinte, 'hex'), emp));
    if (!e || (e.expire && Date.parse(e.expire) <= maintenant)) return null;
    e.vu = new Date(maintenant).toISOString();
    e.appels++;
    if (maintenant - (this.ecrit.get(e.id) || 0) >= ECRITURE_MS) { this.ecrit.set(e.id, maintenant); this.sauver(); }
    return JetonsApi.vue(e);
  }
}

module.exports = { JetonsApi };
