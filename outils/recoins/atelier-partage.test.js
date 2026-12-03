'use strict';
/* L'atelier et le registre partagé du serveur : coffre des secrets (repris,
   rien de plus, illisible, absent, refus muet), synchronisation (deux tours
   à la fois, réponse refusée ou partielle, fiches et lots sans révision ni
   date, écritures refusées par le serveur ou refusées telles quelles, coffre
   d'avant), Wi-Fi du banc (donné au serveur qui ne l'a pas, reçu sans mot
   de passe), serveur injoignable pendant un envoi.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const banc = require('../banc-atelier');
const { attendre, jusqua, Broker, fauxServeurAtelier, connecter } = banc;

const ouvertes = [];
const creerAtelier = o => banc.creerAtelier({ ...o, avant: (w, e) => { ouvertes.push(w); if (o.avant) o.avant(w, e); } });
test.after(() => { for (const w of ouvertes) w.close(); });

const SERVEUR = 'https://srv.exemple.fr';
const CODE = 'KKKKKKMMMMMMNNNNNNPPPPPP';
const fiche = (id, o = {}) => ({ id, lot: 'lot-a', cree: Date.now(), maj: Date.now(), etape: 2, etat: 'actif', echec: null, sondes: [], chauffe: [], rodage: null, expedition: null, journal: [], ...o });
const rep = (status, x) => ({ ok: status < 300, status, json: async () => JSON.parse(JSON.stringify(x)) });

// Un poste connecté au faux serveur. srv.surcharges['METHODE /chemin'] =
// (corps) => réponse remplace une route (une Error : panne réseau).
async function poste(o = {}) {
  const srv = fauxServeurAtelier(SERVEUR);
  Object.assign(srv.options, o.options || {});
  srv.surcharges = {};
  const fetch = async (url, opts = {}) => {
    const u = new URL(url, 'https://atelier.exemple.fr/');
    const f = srv.surcharges[`${opts.method || 'GET'} ${u.pathname}`];
    if (f) { const r = await f(opts.body ? JSON.parse(opts.body) : {}, u); if (r instanceof Error) throw r; if (r) return r; }
    return srv.fetch(url, opts);
  };
  const a = creerAtelier({ broker: new Broker(), fetch, serveur: SERVEUR, stockage: o.stockage, session: o.session });
  await attendre(30);
  await connecter(a, 'noe@exemple.fr');
  await jusqua(() => a.A._partage().actif, 4000);
  return { a, srv };
}
const auServeur = (srv, id, o = {}) => { srv.d.socles[id] = { ...fiche(id), rev: ++srv.d.rev, ...o }; };

test('coffre : secrets illisibles et rien de plus, coffre vidé entre-temps, code absent ou illisible, refus sans motif', async () => {
  const { a, srv } = await poste();
  const id = 'terraC3C3C3';
  auServeur(srv, id);
  srv.d.coffre[id] = { code: CODE, web: { utilisateur: 'admin', motDePasse: 'w' }, maj: 't' };
  await a.A._synchro();
  const rec = () => a.A.registre().socles[id];
  rec().code = CODE;
  // Le résumé dit « page locale », mais elle est illisible (jeton d'administration changé) : rien de plus.
  srv.surcharges[`GET /api/atelier/socles/${id}/secrets`] = () => rep(200, { secrets: { id, code: CODE, illisibles: ['web'] } });
  a.A.choisir(id);
  await jusqua(() => a.$('#fiche [data-action="coffre-reprendre"]'), 3000);
  await a.cliquer('#fiche [data-action="coffre-reprendre"]');
  await jusqua(() => /rien de plus au coffre/.test(a.texte('#message')), 3000);
  // Vidé côté serveur depuis la dernière lecture : le refus est dit.
  srv.surcharges[`GET /api/atelier/socles/${id}/secrets`] = () => rep(404, { erreur: 'rien au coffre pour ce socle' });
  await a.cliquer('#fiche [data-action="coffre-reprendre"]');
  await jusqua(() => /Coffre du serveur : rien au coffre pour ce socle/.test(a.texte('#message')), 3000);
  // Sans le code sur ce poste : le coffre n'a pas de code lisible, ou ne répond pas.
  delete rec().code;
  srv.surcharges[`GET /api/atelier/socles/${id}/secrets`] = () => rep(200, { secrets: { id, illisibles: ['code'] } });
  a.A.choisir(id);
  await jusqua(() => a.$('#fiche [data-action="coffre-reprendre"]'), 3000);
  await a.cliquer('#fiche [data-action="coffre-reprendre"]');
  await jusqua(() => /code illisible/.test(a.texte('#message')), 3000);
  srv.surcharges[`GET /api/atelier/socles/${id}/secrets`] = () => rep(500, {});
  a.A.choisir(id);
  await jusqua(() => a.$('#fiche [data-action="coffre-reprendre"]'), 3000);
  await a.cliquer('#fiche [data-action="coffre-reprendre"]');
  await jusqua(() => /Coffre du serveur : HTTP 500/.test(a.texte('#message')), 3000);
  // Garder au coffre : refus sans motif.
  srv.surcharges[`PUT /api/atelier/socles/${id}/secrets`] = () => rep(500, {});
  a.A.choisir(id);
  await jusqua(() => a.$('#fiche [data-action="coffre-garder"]'), 3000);
  await a.cliquer('#fiche [data-action="coffre-garder"]');
  await jusqua(() => /Coffre du serveur : HTTP 500/.test(a.texte('#message')), 3000);
});

test('synchronisation : deux tours à la fois, registre refusé, réponse minimale, fiches et lots sans révision ni date', async () => {
  const { a, srv } = await poste();
  // Deux tours lancés ensemble : le second attend, puis repart.
  const [x, y] = await Promise.all([a.A._synchro(), a.A._synchro()]);
  assert.deepEqual([x, y], [true, false]);
  await attendre(150);
  // Le registre refusé (panne du serveur) : ce tour ne fait rien.
  srv.surcharges['GET /api/atelier/registre'] = () => rep(500, { erreur: 'panne' });
  assert.equal(await a.A._synchro(), false);
  // Une réponse minimale (serveur qui ne dit que sa révision), puis des fiches et des lots sans révision ni date.
  srv.surcharges['GET /api/atelier/registre'] = () => rep(200, { rev: 3 });
  assert.equal(await a.A._synchro(), true);
  srv.surcharges['GET /api/atelier/registre'] = () => rep(200, { rev: 4, socles: [{ ...fiche('terraE5E5E5') }], lots: [{ id: 'lot-z', nom: 'Lot Z' }, { id: 'lot-y', nom: 'Lot Y' }] });
  assert.equal(await a.A._synchro(), true);
  assert.ok(a.A.registre().socles.terraE5E5E5);
  assert.ok(a.A.registre().lots.some(l => l.id === 'lot-z'));
  delete srv.surcharges['GET /api/atelier/registre'];
});

test('écritures : refusées par le serveur (panne dite, puis rétablie), refusées telles quelles, coffre d\'avant ; envoi perdu en route', async () => {
  const { a, srv } = await poste();
  const id = 'terraF6F6F6';
  auServeur(srv, id);
  await a.A._synchro();
  const rec = a.A.registre().socles[id];
  // Une fiche changée ici, que le serveur refuse (panne) : dit une fois.
  srv.surcharges[`PUT /api/atelier/socles/${id}`] = () => rep(503, {});
  rec.etape = 3; rec.maj = Date.now();
  await a.A._synchro();
  assert.match(a.texte('#message'), /ne prend pas les écritures \(HTTP 503\)/);
  // Refusée telle quelle (400) : pas renvoyée en boucle ; les écritures passent de nouveau.
  srv.surcharges[`PUT /api/atelier/socles/${id}`] = () => rep(400, { erreur: 'fiche illisible' });
  await a.A._synchro();
  assert.match(a.texte('#message'), /les écritures passent de nouveau/);
  const n = srv.requetes.length;
  await a.A._synchro();
  assert.equal(srv.requetes.slice(n).filter(r => r.methode === 'PUT').length, 0);
  delete srv.surcharges[`PUT /api/atelier/socles/${id}`];
  // Les secrets d'une fiche au registre (page locale sans utilisateur) : un coffre d'avant (404), puis refusés tels quels (400).
  rec.web = { motDePasse: 'mdpweb12' };
  srv.surcharges[`PUT /api/atelier/socles/${id}/secrets`] = corps => { srv.dernierCoffre = corps; return rep(404, { erreur: 'route inconnue' }); };
  await a.A._synchro();
  assert.equal(srv.dernierCoffre.web.utilisateur, 'admin');
  srv.surcharges[`PUT /api/atelier/socles/${id}/secrets`] = () => rep(400, { erreur: 'secrets illisibles' });
  await a.A._synchro();
  const m = srv.requetes.length;
  await a.A._synchro();
  assert.equal(srv.requetes.slice(m).filter(r => /secrets/.test(r.chemin)).length, 0);
  // Le serveur injoignable pendant qu'un lot part : la synchro programmée échoue sans bruit.
  srv.surcharges['GET /api/atelier/registre'] = () => new TypeError('Failed to fetch');
  await a.cliquer('[data-action="nouveau-lot"]');
  await attendre(150);
  assert.ok(a.A.registre().lots.length >= 2);
});

test('Wi-Fi du banc : donné au serveur qui ne l\'a pas (sans mot de passe retenu), reçu sans mot de passe', async () => {
  // Un poste qui connaît le Wi-Fi, face à un serveur qui ne l'a pas : il le lui donne.
  const stockage = { 'terrarium.atelier.v1': JSON.stringify({ v: 1, reglages: { ssid: 'AtelierBanc' }, lots: [{ id: 'lot-a', nom: 'A' }], lotCourant: 'lot-a', socles: {} }) };
  const { srv } = await poste({ stockage, session: { 'terrarium.atelier.secrets': JSON.stringify({ wifiMdp: 'motdepasse8' }) } });
  assert.ok(await jusqua(() => srv.d.wifi && srv.d.wifi.ssid === 'AtelierBanc', 3000));
  assert.equal(srv.d.wifi.motDePasse, 'motdepasse8');
  // Un poste neuf reçoit un Wi-Fi dont le serveur n'a pas le mot de passe : le nom seul.
  const p = await poste();
  p.srv.d.wifi = { ssid: 'BancDeux', motDePasse: null, rev: ++p.srv.d.rev };
  await p.a.A._synchro();
  assert.equal(p.a.A.registre().reglages.ssid, 'BancDeux');
  assert.match(p.a.texte('#message'), /Wi-Fi du banc reçu de l'atelier : « BancDeux »/);
  // Sans mot de passe connu ici, envoyé quand même (vide) quand l'opérateur le change.
  await p.a.cliquer('[data-action="reglages"]');
  p.a.$('#r-ssid').value = 'BancTrois'; p.a.$('#r-wifi-mdp').value = '';
  await p.a.soumettre(p.a.$('#form-reglages'));
  await jusqua(() => p.srv.d.wifi.ssid === 'BancTrois', 3000);
  assert.equal(p.srv.d.wifi.motDePasse, '');
});
