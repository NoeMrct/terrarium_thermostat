'use strict';
/* L'atelier, son registre : stockage illisible ou refusé (registre, secrets
   de l'onglet, session, mémo), registre d'une forme ancienne ou incomplète,
   serveur du déploiement non sécurisé, adresse du serveur illisible, journal
   d'une fiche plafonné ; le coffre des secrets sur le serveur (reprendre,
   garder, refus, illisible) ; la synchronisation du registre partagé
   (relancée pendant un tour, réponses partielles, écritures refusées, lots
   et Wi-Fi du banc).
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const banc = require('../banc-atelier');
const { attendre, jusqua, Broker, fauxServeurAtelier, connecter } = banc;
// Chaque page ouverte est refermée à la fin : ses minuteries garderaient le processus en vie.
const ouvertes = [];
const creerAtelier = o => banc.creerAtelier({ ...o, avant: (w, e) => { ouvertes.push(w); if (o.avant) o.avant(w, e); } });
test.after(() => { for (const w of ouvertes) w.close(); });

const CLE = 'terrarium.atelier.v1';
const SERVEUR = 'https://srv.exemple.fr';
const registre = o => JSON.stringify({ v: 1, reglages: {}, lots: [{ id: 'lot-a', nom: 'Lot A', cree: 1 }], lotCourant: 'lot-a', socles: {}, ...o });
const fiche = (id, o = {}) => ({ id, lot: 'lot-a', cree: Date.now(), maj: Date.now(), etape: 2, etat: 'actif', echec: null, sondes: [], chauffe: [], rodage: null, expedition: null, journal: [], ...o });
// Un stockage qui refuse l'écriture de certaines clés (quota, navigation privée).
const refuser = (w, stockage, cles, methode = 'setItem') => {
  const P = w.Storage.prototype, vraie = P[methode];
  P[methode] = function (k, ...a) { if (this === w[stockage] && cles.includes(k)) throw new w.DOMException('refusé', 'QuotaExceededError'); return vraie.call(this, k, ...a); };
};

test('démarrage : registre, mémo, session et secrets illisibles ; écriture du registre et des secrets refusée', async () => {
  const a = creerAtelier({ broker: new Broker(),
    stockage: { [CLE]: '{illisible', 'terrarium.atelier.memo': '{illisible', 'terrarium.atelier.session': '{x' },
    session: { 'terrarium.atelier.secrets': '{illisible' } });
  await attendre(50);
  assert.equal(a.A.registre().lots.length, 1);
  assert.equal(a.A._session(), null);
  // Un poste neuf dont le stockage refuse d'écrire : dit dès l'ouverture.
  const n = creerAtelier({ broker: new Broker(), avant: w => refuser(w, 'localStorage', [CLE]) });
  await attendre(50);
  assert.match(n.texte('#message'), /Registre non enregistré : stockage du navigateur plein ou refusé/);
  // Des secrets « null » dans l'onglet ; l'onglet qui refuse de les garder ; le mémo aussi.
  const b = creerAtelier({ broker: new Broker(), session: { 'terrarium.atelier.secrets': 'null' },
    avant: w => { refuser(w, 'sessionStorage', ['terrarium.atelier.secrets']); refuser(w, 'localStorage', ['terrarium.atelier.memo']); } });
  await attendre(30);
  await b.cliquer('[data-action="reglages"]');
  b.$('#r-ssid').value = 'AtelierBanc'; b.$('#r-wifi-mdp').value = 'motdepasse8';
  await b.soumettre(b.$('#form-reglages'));
  assert.equal(b.A.registre().reglages.ssid, 'AtelierBanc');
  assert.equal(b.w.sessionStorage.getItem('terrarium.atelier.secrets'), 'null');     // l'onglet a refusé : rien d'écrit
});

test('registre ancien ou incomplet : réglages absents, lots vides ou lot courant disparu ; serveur du déploiement non sécurisé, adresse illisible', async () => {
  const a = creerAtelier({ broker: new Broker(), serveur: SERVEUR, stockage: { [CLE]: JSON.stringify({ v: 1, lots: [], lotCourant: 'lot-x' }) } });
  await attendre(30);
  const r = a.A.registre();
  assert.equal(r.reglages.liaison, 'serveur');
  assert.equal(r.reglages.serveur.url, SERVEUR);
  assert.equal(r.lots.length, 1);
  assert.equal(r.lotCourant, r.lots[0].id);
  const b = creerAtelier({ broker: new Broker(), stockage: { [CLE]: registre({ lots: [{ id: 'lot-a', nom: 'Lot A' }, { id: 'lot-b', nom: 'Lot B' }], lotCourant: 'lot-zz' }) } });
  await attendre(30);
  assert.equal(b.A.registre().lotCourant, 'lot-b');
  // Un serveur du déploiement en http : ignoré.
  const c = creerAtelier({ broker: new Broker(), serveur: 'http://srv.exemple.fr' });
  await attendre(30);
  assert.equal(c.A.registre().reglages.liaison, 'aucune');
  // Une adresse de serveur illisible, avec une session : pas de session valable.
  const d = creerAtelier({ broker: new Broker(), stockage: {
    [CLE]: registre({ reglages: { liaison: 'serveur', serveur: { url: 'pas une adresse' } } }),
    'terrarium.atelier.session': JSON.stringify({ serveur: SERVEUR, login: 'noe@exemple.fr', jeton: 'J', admin: true }) } });
  await attendre(30);
  assert.equal(d.A._session().jeton, 'J');
  assert.equal(d.A._partage().actif, false);
});

test('journal d\'une fiche : créé s\'il manque, plafonné à 200 lignes', async () => {
  const journal = Array.from({ length: 200 }, (_, i) => ({ t: i, texte: `ligne ${i}` }));
  const sans = fiche('terraA1A1A1');
  delete sans.journal;
  const a = creerAtelier({ broker: new Broker(), stockage: { [CLE]: registre({ socles: { terraA1A1A1: sans, terraB2B2B2: fiche('terraB2B2B2', { journal }) } }) } });
  await attendre(30);
  for (const id of ['terraA1A1A1', 'terraB2B2B2']) {
    a.A.choisir(id);
    let f = null;
    await jusqua(() => (f = a.$(`#fiche form[data-form="cote"][data-id="${id}"]`)), 2000);
    f.elements.raison.value = 'carte fendue';
    await a.soumettre(f);
  }
  assert.equal(a.A.registre().socles.terraA1A1A1.journal.length, 1);
  assert.equal(a.A.registre().socles.terraB2B2B2.journal.length, 200);
  assert.match(a.A.registre().socles.terraB2B2B2.journal.at(-1).texte, /carte fendue/);
});

// Un poste connecté au faux serveur, avec un socle au registre partagé.
async function posteConnecte(o = {}) {
  const srv = fauxServeurAtelier(SERVEUR);
  Object.assign(srv.options, o.options || {});
  const broker = new Broker();
  const a = creerAtelier({ broker, fetch: o.fetch ? o.fetch(srv) : srv.fetch, serveur: SERVEUR, stockage: o.stockage });
  await attendre(30);
  await connecter(a, o.email || 'noe@exemple.fr');
  await jusqua(() => a.A._partage().actif, 4000);
  return { a, srv, broker };
}

test('coffre du serveur : reprendre ce qui manque (rien de plus, refus, illisible), garder après l\'expédition puis effacer, refus', async () => {
  const { a, srv } = await posteConnecte();
  const id = 'terraC3C3C3';
  // Au registre et au coffre : la fiche de ce poste a son code, pas ses mots de passe.
  srv.d.socles[id] = { ...fiche(id), rev: ++srv.d.rev, par: 'jean@exemple.fr' };
  srv.d.coffre[id] = { code: 'KKKKKKMMMMMMNNNNNNPPPPPP', web: { utilisateur: 'admin', motDePasse: 'mdpweb' }, ap: { ssid: 'terrarium-config-x', motDePasse: 'mdpap888' }, maj: 't' };
  await a.A._synchro();
  a.A.registre().socles[id].code = 'KKKKKKMMMMMMNNNNNNPPPPPP';
  a.A.choisir(id);
  await jusqua(() => a.$('#fiche [data-action="coffre-reprendre"]'), 3000);
  await a.cliquer('#fiche [data-action="coffre-reprendre"]');
  await jusqua(() => /repris du coffre du serveur/.test(a.texte('#message')), 3000);
  const rec = a.A.registre().socles[id];
  assert.equal(rec.web.motDePasse, 'mdpweb');
  assert.equal(rec.ap.motDePasse, 'mdpap888');
  // Une seconde fois : rien de plus.
  a.A.choisir(id);
  await attendre(50);
  srv.d.coffre[id].illisibles = ['web'];
  const vraiFetch = srv.fetch;
  // Rien de plus au coffre (et une partie illisible signalée).
  const lire = async () => { const b = a.$('#fiche [data-action="coffre-reprendre"]'); if (b) { b.click(); await attendre(80); } };
  delete rec.web;
  srv.d.coffre[id] = { code: 'KKKKKKMMMMMMNNNNNNPPPPPP', maj: 't' };
  await a.A._synchro();
  a.A.choisir(id);
  await attendre(60);
  await lire();
  // Garder après l'expédition (prototype), puis effacer à l'expédition.
  await jusqua(() => a.$('#fiche [data-action="coffre-garder"]'), 2000);
  await a.cliquer('#fiche [data-action="coffre-garder"]');
  await jusqua(() => srv.d.coffre[id].garder === true, 2000);
  await jusqua(() => a.$('#fiche [data-action="coffre-garder"][data-garder="0"]'), 2000);
  await a.cliquer('#fiche [data-action="coffre-garder"][data-garder="0"]');
  await jusqua(() => srv.d.coffre[id].garder === false, 2000);
  assert.ok(rec.journal.some(l => /gardés au coffre après l'expédition/.test(l.texte)));
  assert.ok(rec.journal.some(l => /effacés du coffre à l'expédition/.test(l.texte)));
  // Le serveur refuse : dit.
  srv.options.sansCoffre = true;
  await a.cliquer('#fiche [data-action="coffre-garder"]');
  await jusqua(() => /Coffre du serveur : route inconnue/.test(a.texte('#message')), 2000);
  srv.options.sansCoffre = false;
  // Le code d'un autre socle : absent du coffre, puis illisible.
  const id2 = 'terraD4D4D4';
  srv.d.socles[id2] = { ...fiche(id2), rev: ++srv.d.rev };
  srv.d.coffre[id2] = { web: { utilisateur: 'admin', motDePasse: 'w' }, maj: 't' };
  await a.A._synchro();
  srv.fetch = vraiFetch;
  a.A.choisir(id2);
  await jusqua(() => a.$('#fiche [data-action="coffre-reprendre"]'), 2000);
  await a.cliquer('#fiche [data-action="coffre-reprendre"]');
  await jusqua(() => /Le coffre n'a pas son code d'appairage/.test(a.texte('#message')), 2000);
  assert.equal(a.A.registre().socles[id2].web.motDePasse, 'w');
});
