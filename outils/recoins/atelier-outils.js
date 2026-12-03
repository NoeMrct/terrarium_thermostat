'use strict';
/* Ce que partagent les tests « recoins » de l'atelier (atelier-*.test.js) :
   la page dans jsdom (refermée à la fin du fichier), un registre posé
   d'avance, un poste connecté au faux serveur (routes remplaçables), un
   socle du banc et une console série aux réponses choisies. */

const test = require('node:test');
const banc = require('../banc-atelier');
const { attendre, jusqua, ConsoleSocle, Broker, SocleBanc, fauxServeurAtelier, connecter } = banc;

const CLE = 'terrarium.atelier.v1';
const CODE = 'K7M2QXABCDEFGH2345678JKL';
const SERVEUR = 'https://srv.exemple.fr';
const BROKER = { ws: 'wss://broker.exemple.fr:8884/mqtt', hote: 'broker.exemple.fr', port: 8883, prefixe: 'terrarium', utilisateur: 'atelier', oublier: true };
const REGLAGES = { liaison: 'broker', ssid: 'AtelierBanc', broker: BROKER };
const SECRETS = { 'terrarium.atelier.secrets': JSON.stringify({ brokerMdp: 'secretbroker', wifiMdp: 'motdepasse8' }) };

// Chaque page ouverte est refermée à la fin du fichier : ses minuteries garderaient le processus en vie.
const ouvertes = [];
test.after(() => { for (const w of ouvertes) w.close(); });
const creerAtelier = (o = {}) => banc.creerAtelier({ ...o, avant: (w, e) => {
  ouvertes.push(w);
  w.HTMLElement.prototype.scrollIntoView = function () {};
  if (o.avant) o.avant(w, e);
} });

const fiche = (id, o = {}) => ({ id, lot: 'lot-a', cree: Date.now(), maj: Date.now(), etape: 2, etat: 'actif', echec: null, liaison: 'broker', code: CODE, proto: 4, firmware: '3.6.0',
  sondes: [], chauffe: [], rodage: null, expedition: null, journal: [], controles: { t: 1, par: 'noé', points: [] }, ...o });
const registre = (socles = [], reglages = REGLAGES, lots = [{ id: 'lot-a', nom: 'Lot A', cree: 1 }]) =>
  JSON.stringify({ v: 1, reglages, lots, lotCourant: lots[0].id, socles: Object.fromEntries(socles.map(s => [s.id, s])) });

// Un atelier au registre posé d'avance ; relié au broker de l'atelier si les réglages le disent.
async function atelier(socles = [], reglages = REGLAGES, o = {}) {
  const broker = o.broker || new Broker();
  const a = creerAtelier({ broker, stockage: { [CLE]: registre(socles, reglages, o.lots), ...(o.stockage || {}) }, session: o.session || SECRETS, fetch: o.fetch, serveur: o.serveur, avant: o.avant });
  if (reglages.liaison === 'broker' && !o.sansBroker) await jusqua(() => a.A._connecte(), 2000);
  await attendre(30);
  return { a, broker };
}

// Un poste connecté au faux serveur : srv.surcharges['METHODE /chemin'] = (corps, url, srv) => réponse
// (une Error : panne réseau ; rien : la route d'origine).
async function posteConnecte(o = {}) {
  const srv = fauxServeurAtelier(SERVEUR);
  Object.assign(srv.options, o.options || {});
  srv.surcharges = { ...(o.surcharges || {}) };
  const fetch = async (url, opts = {}) => {
    const u = new URL(url, 'https://atelier.exemple.fr/');
    const f = srv.surcharges[`${opts.method || 'GET'} ${u.pathname}`];
    if (f) { const r = await f(opts.body ? JSON.parse(opts.body) : {}, u, srv); if (r instanceof Error) throw r; if (r) return r; }
    return srv.fetch(url, opts);
  };
  const broker = o.broker || new Broker();
  const a = creerAtelier({ broker, fetch, serveur: SERVEUR, stockage: o.stockage, session: o.session, avant: o.avant });
  await attendre(30);
  await connecter(a, o.email || 'noe@exemple.fr');
  await jusqua(() => a.A._partage().actif, 4000);
  return { a, srv, broker };
}
const rep = (status, x) => ({ ok: status < 300, status, json: async () => JSON.parse(JSON.stringify(x)) });

// Un socle du banc dont certaines réponses changent : reponses[action] = (commande) => corps (null : muet).
class SocleChoisi extends SocleBanc {
  commande(charge) {
    const d = JSON.parse(charge);
    const c = d.c ? JSON.parse(d.c) : d;
    const f = this.reponses && this.reponses[c.action];
    if (!f) return super.commande(charge);
    const r = f(c);
    if (r) this.repondre(c.req, r.ok !== false, r);
  }
}
// Une console qui se tait sur certaines commandes (préfixes), ou répond autrement.
class ConsoleChoisie extends ConsoleSocle {
  constructor(o = {}, muets = [], reponses = {}) { super(o); this.muets = muets; this.reponses = reponses; }
  ligne(l) {
    if (this.muets.some(m => l.startsWith(m))) { this.recu.push(l); return; }
    const r = Object.keys(this.reponses).find(k => l.startsWith(k));
    if (r) { this.recu.push(l); return this.dire(this.reponses[r]); }
    return super.ligne(l);
  }
}
// Un bouton d'action posé dans la page (celui d'une fiche d'avant, d'un autre état) et touché.
async function bouton(a, action, id, attrs = '') {
  a.w.document.body.insertAdjacentHTML('beforeend', `<button class="essai-bouton" data-action="${action}"${id ? ` data-id="${id}"` : ''} ${attrs}>x</button>`);
  await a.cliquer(`body > .essai-bouton[data-action="${action}"]`);
  a.w.document.querySelectorAll('body > .essai-bouton').forEach(b => b.remove());
}
const rec = (a, id) => a.A.registre().socles[id];

module.exports = { ...banc, CLE, CODE, SERVEUR, BROKER, REGLAGES, SECRETS, creerAtelier, fiche, registre, atelier, posteConnecte, rep, SocleChoisi, ConsoleChoisie, bouton, rec };
