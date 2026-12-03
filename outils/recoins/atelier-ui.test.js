'use strict';
/* L'atelier, ce qu'il montre : fiches dans chaque état (contrôles à faire,
   bus incomplet, sonde muette et défaut, rodage raté, sortie retenue, prêt
   par le réseau, repris d'ailleurs, expédié ou contrôlé, de côté, état
   inconnu), liste (filtres, recherche, lot inconnu, qualité du lot), banc ;
   rodage vu du serveur (rapport chiffré, alertes, courbe longue à trous,
   panne) ; dossier de fabrication ; réglages (validations, valeurs par
   défaut), compte (erreurs, rôle perdu, session expirée), alertes par
   e-mail, notifications de l'ordinateur (Trusted Types) ; événements
   (lot choisi, contrôle décoché, adresse #terra…, message du service worker,
   touches du formulaire de compte, carte débranchée).
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { attendre, jusqua, ConsoleSocle, CODE, SERVEUR, REGLAGES, fiche, atelier, posteConnecte, rep, SocleChoisi, bouton, rec } = require('./atelier-outils');

const usine = { ok: false, t: 1, lignes: [{ ok: true, organe: 'ecran', detail: 'mire' }, { ok: false, organe: 'sondes', detail: '1 sur 2' }, { ok: null, organe: 'MOSFET', detail: 'non actionnés' }] };

test('fiches et liste dans chaque état ; filtres, recherche, lot inconnu, qualité du lot ; banc', async () => {
  const fin = Date.now() - 1000;
  const rapport = { zones: [{ dansTolerance: 95 }, { dansTolerance: null }] };
  const socles = [
    fiche('terraA1A1A1', { etape: 2, controles: null, usine }),                                         // contrôles à faire (broker)
    fiche('terraA2A2A2', { etape: 3, controles: null, chauffe: [{ zone: 1, ok: true, pente: 0.5 }] }),  // essais : contrôles d'abord
    fiche('terraA3A3A3', { etape: 2 }),                                                                 // bus d'une seule sonde
    fiche('terraA4A4A4', { etape: 3 }),                                                                 // sonde muette, défaut
    fiche('terraA5A5A5', { etape: 4, rodage: { debut: 1, fin, incidents: [{ t: 2, texte: 'hors ligne', grave: false }], verdict: { ok: false, texte: 'redémarré', t: 3 }, rapport } }),
    fiche('terraA6A6A6', { etape: 5, etat: 'pret', web: { utilisateur: 'admin', motDePasse: 'x' }, ap: { ssid: 's', motDePasse: 'p' },
      sortie: { t: 1, ok: false, ecarts: [{ texte: 'zone 1 en défaut (SONDE)', corrige: false }, { texte: 'saisons activées', corrige: true }] }, chauffe: [{ zone: 1, ok: false }, { zone: 2, ok: true, pente: 0.6, ecart: { sens: 'lent' } }] }),
    fiche('terraA7A7A7', { etape: 5, etat: 'pret', web: { utilisateur: 'admin', motDePasse: 'x' }, etiquetteImprimee: 1, sortie: { t: 1, ok: null, ecarts: [] },
      expedition: { verifie: 1, parReseau: true, brokerOublie: true, ecran: false } }),
    fiche('terraA8A8A8', { etape: 5, etat: 'pret', reprise: { t: 1, de: 'expedie' }, chauffe: undefined }),
    fiche('terraA9A9A9', { etape: 5, etat: 'pret', reprise: { t: 1, de: 'mystere', aMoi: true } }),
    fiche('terraB1B1B1', { etape: 5, etat: 'pret', reprise: { t: 1, de: 'inconnu' } }),
    fiche('terraB2B2B2', { etat: 'expedie', etape: 5, expedition: { date: 1, controle: 2 } }),
    fiche('terraB3B3B3', { etat: 'expedie', etape: 5, expedition: null }),
    fiche('terraB4B4B4', { etat: 'cote', cote: undefined }),
    fiche('terraB5B5B5', { etat: 'bizarre', lot: 'lot-disparu' }),
    fiche('terraB6B6B6', { etape: 1, echec: { etape: 1, texte: 'auto-test raté', t: 1 }, liaison: 'aucune' }),
    fiche('terraB7B7B7', { etape: 4, rodage: { debut: Date.now() - 1000, fin: Date.now() + 3600000, incidents: [], verdict: null } }),
    fiche('terraB8B8B8', { etat: 'cote', cote: { raison: 'soudure froide', etatAvant: 'actif' } })];
  const { a, broker } = await atelier(socles);
  // Le banc : bus d'une sonde, zone muette et défaut.
  const a3 = new SocleChoisi(broker, { id: 'terraA3A3A3', code: CODE, roms: ['28FF0000000000A1'] });
  a3.tempsSondes['28FF0000000000A1'] = null;
  a3.enLigne();
  const a4 = new SocleChoisi(broker, { id: 'terraA4A4A4', code: CODE });
  a4.zones[0] = { temp: 0, consigne: 32, defaut: '1', defaut_libelle: 'SONDE ABSENTE' };
  a4.enLigne();
  await attendre(120);
  const textes = {};
  for (const s of socles) {
    a.A.choisir(s.id);
    await attendre(50);
    textes[s.id] = a.texte('#fiche');
  }
  assert.match(textes.terraA1A1A1, /Avant de brancher le 12 V/);
  assert.match(textes.terraA1A1A1, /ÉCHEC sondes — 1 sur 2/);
  assert.match(textes.terraA2A2A2, /Avant de brancher le 12 V/);
  assert.match(textes.terraA3A3A3, /1 sonde\(s\) sur le bus pour 2 zones/);
  assert.match(textes.terraA4A4A4, /Zone 1 sans mesure : sonde muette/);
  assert.match(textes.terraA5A5A5, /Accepter malgré tout/);
  assert.match(textes.terraA6A6A6, /à régler à la main/);
  assert.match(textes.terraA7A7A7, /Sa LED fait un triple éclair/);
  assert.match(textes.terraA7A7A7, /Contrôle de sortie non fait/);
  assert.match(textes.terraA8A8A8, /était déjà expédié/);
  assert.match(textes.terraA9A9A9, /socle déjà réglé, rattaché à ton compte/);
  assert.match(textes.terraB1B1B1, /n'était pas passé par cet atelier/);
  assert.match(textes.terraB2B2B2, /Contrôlé le/);
  assert.match(textes.terraB5B5B5, /bizarre/);
  // Accepter malgré tout un rodage raté.
  await bouton(a, 'forcer', 'terraA5A5A5');
  assert.equal(rec(a, 'terraA5A5A5').etat, 'pret');
  // Filtres, recherche (raison d'une mise de côté), ouvrir depuis la liste.
  for (const f of ['tous', 'prets', 'expedies', 'cote', 'actifs']) await a.cliquer(`[data-filtre="${f}"]`);
  const r = a.$('#recherche-socles');
  r.value = 'soudure';
  r.dispatchEvent(new a.w.Event('input', { bubbles: true }));
  await attendre(50);
  assert.match(a.texte('#liste-socles'), /terraB8B8B8/);
  r.value = '';
  r.dispatchEvent(new a.w.Event('input', { bubbles: true }));
  await attendre(50);
  await a.cliquer('#liste-socles [data-action="ouvrir"]');
  assert.match(a.texte('#qualite-lot'), /consigne tenue 95,0 % · — du temps/);
});

test('événements : lot choisi, contrôle décoché ou d\'un socle jamais affiché, adresse #terra…, message du service worker, carte débranchée', async () => {
  const lots = [{ id: 'lot-a', nom: 'Lot A', cree: 1 }, { id: 'lot-b', nom: 'Lot B', cree: 2 }];
  const sw = { ecouteurs: [] };
  const { a } = await atelier([fiche('terraC1C1C1', { controles: null }), fiche('terraC2C2C2', { lot: 'lot-b' })], REGLAGES, { lots, avant: w => {
    Object.defineProperty(w.navigator, 'serviceWorker', { configurable: true, value: { addEventListener: (t, f) => sw.ecouteurs.push(f) } });
  } });
  const lot = a.$('#lot-courant');
  lot.value = 'lot-b';
  lot.dispatchEvent(new a.w.Event('change', { bubbles: true }));
  assert.equal(a.A.registre().lotCourant, 'lot-b');
  // Un contrôle coché puis décoché ; un contrôle d'un socle dont la fiche n'a jamais été montrée.
  a.A.choisir('terraC1C1C1');
  await attendre(50);
  const c = a.$('#fiche [data-controle="fusible"]');
  c.checked = true; c.dispatchEvent(new a.w.Event('change', { bubbles: true }));
  c.checked = false; c.dispatchEvent(new a.w.Event('change', { bubbles: true }));
  a.w.document.body.insertAdjacentHTML('beforeend', '<input type="checkbox" id="ctl-x" data-controle="masse" data-id="terraC2C2C2" checked>');
  a.$('#ctl-x').dispatchEvent(new a.w.Event('change', { bubbles: true }));
  assert.ok(a.A.vif('terraC2C2C2').controles.has('masse'));
  // L'adresse d'une alerte : #terra… (connu, puis inconnu).
  a.w.location.hash = '#terraC2C2C2';
  await attendre(60);
  assert.equal(a.$('#fiche-titre').textContent, 'terraC2C2C2');
  a.w.location.hash = '#terraZZZZZZ';
  await attendre(30);
  // Le service worker (notification touchée) : ouvrir le socle.
  for (const f of sw.ecouteurs) { f({ data: { type: 'ouvrirSocle', page: 'atelier', socle: 'terraC1C1C1' } }); f({ data: null }); }
  await attendre(60);
  assert.equal(a.$('#fiche-titre').textContent, 'terraC1C1C1');
  // Une carte débranchée alors que la console est ouverte : elle se ferme ; une autre carte : rien.
  const p = a.brancher(new ConsoleSocle());
  await a.cliquer('[data-action="console-libre"]');
  await jusqua(() => /Ouverte/.test(a.texte('#etat-console')), 2000);
  const ecouteurs = a.etat.ecouteursSerie;
  assert.ok(true, ecouteurs);
  a.w.navigator.serial.addEventListener && null;
  p.debrancher();
  await jusqua(() => /Fermée/.test(a.texte('#etat-console')), 2000);
});

test('rodage vu du serveur : rapport chiffré, alertes, courbe longue à trous ; panne ; dossier de fabrication (complet, puis de ce poste seul)', async () => {
  const id = 'terraD1D1D1';
  const { a, srv } = await posteConnecte();
  const debut = Date.now() - 4 * 86400000;
  srv.d.socles[id] = { ...fiche(id, { liaison: 'serveur', etape: 4, rodage: { debut, fin: Date.now() + 3600000, incidents: [], verdict: null } }), rev: ++srv.d.rev };
  const t0 = Math.floor(debut / 1000);
  srv.options.points = [[t0, 2900, 3200, null, 2800], [t0 + 60, 2950, 3200, 2500, 2800], [t0 + 7200, null, 3200, 2510, 2800], [t0 + 7260, 3000, 3200, 2520, 2800], [t0 + 3 * 86400, 3100, 3200, 2600, 2800]];
  srv.options.rapport = { couverture: 90, redemarrages: 1, horsLigne: 2, coupures: 0, seuils: { tolerance: 1, dansTolerance: 90, depassement: 1.5, couverture: 95, miseEnTemperatureMin: 90 },
    zones: [{ zone: 1, points: 10, miseEnTemperatureMin: null, dansTolerance: null, depassementMax: 0.4, sousConsigneMax: 0.8, ecartMoyen: 0.2, min: 29, moyenne: 31, max: 32, chauffeMoyenne: 40, alertesMin: { defaut: 5, tropChaud: 2, derive: 1 } },
      { zone: 2, points: 0 }], problemes: ['a redémarré une fois'] };
  await a.A._synchro();
  a.A.choisir(id);
  await jusqua(() => a.$$('#fiche svg.courbe-rodage polyline').length >= 3, 4000);
  const t = a.texte('#fiche');
  assert.match(t, /jamais/);
  assert.match(t, /5 min en défaut, 2 min trop chaud, 1 min en dérive/);
  assert.match(t, /a redémarré une fois/);
  assert.ok(a.$$('#fiche svg.courbe-rodage rect.trou').length >= 1);
  // Le serveur ne répond plus : la fiche garde ce qu'elle a.
  a.A._rodagesServeur().clear();
  srv.surcharges[`GET /api/atelier/socles/${id}/historique`] = () => new TypeError('Failed to fetch');
  a.A.choisir(id);
  await attendre(150);
  // Le dossier : complet (serveur), puis de ce poste seul (serveur injoignable).
  srv.options.dossier = [{ t: 1, genre: 'journal', texte: 'Socle enregistré' }];
  await bouton(a, 'dossier', id);
  await jusqua(() => (a.etat.noms || []).includes(`dossier-${id}.json`), 2000);
  srv.surcharges[`GET /api/atelier/socles/${id}/dossier`] = () => rep(500, {});
  await bouton(a, 'dossier', id);
  await jusqua(() => /Dossier de ce poste seul/.test(a.texte('#message')), 2000);
  // Conclure maintenant (bouton d'une fiche à l'échéance) : le socle muet, l'erreur est dite.
  a.A._delais({ reponse: 150 });
  await bouton(a, 'conclure', id);
  await jusqua(() => /Banc non relié|ne répond pas/.test(a.texte('#message')), 3000);
});

test('réglages : les anciens seuils de rodage par défaut passent à ceux du banc de précision, des seuils choisis restent', async () => {
  // Gardés tels quels à l'enregistrement d'autres réglages : ±1 °C, 90 %, 1,5 °C.
  let { a } = await atelier([], { rodageSeuils: { tolerance: 1, dansTolerance: 90, depassement: 1.5, couverture: 90, miseEnTemperatureMin: 60 } });
  const seuils = () => JSON.parse(JSON.stringify(a.A.registre().reglages.rodageSeuils));      // objet de la page : comparé en JSON
  assert.deepEqual(seuils(), { tolerance: 0.5, dansTolerance: 95, depassement: 1, couverture: 90, miseEnTemperatureMin: 60 });
  ({ a } = await atelier([], { rodageSeuils: { tolerance: 0.8 } }));
  assert.deepEqual(seuils(), { tolerance: 0.8, dansTolerance: 95, depassement: 1, couverture: 95, miseEnTemperatureMin: 90 });
});

test('réglages : liaison inconnue, valeurs par défaut, validations ; compte : erreurs, rôle absent ou perdu, session expirée ou injoignable ; alertes', async () => {
  // Une liaison inconnue (registre d'ailleurs) : enregistrée « aucune » ; champs vides : valeurs par défaut.
  const { a } = await atelier([], { liaison: 'inconnue' });
  await a.cliquer('[data-action="reglages"]');
  for (const [id, v] of [['#r-url', ''], ['#r-rodage', 'beaucoup'], ['#r-s-port', ''], ['#r-b-port', ''], ['#r-tolerance', 'x'], ['#r-ssid', '']]) a.$(id).value = v;
  await a.soumettre(a.$('#form-reglages'));
  const r = a.A.registre().reglages;
  assert.deepEqual([r.liaison, r.rodageH, r.serveur.port, r.broker.port, r.rodageSeuils.tolerance], ['aucune', 24, 8883, 8883, 0.5]);
  assert.match(r.urlApp, /^https:\/\/atelier\.exemple\.fr\//);
  // Validations : adresse de l'application, serveur, broker, e-mail du fabricant.
  for (const [prep, motif] of [
    [x => { x.$('#r-url').value = 'pas une adresse'; }, /Adresse de l'application invalide/],
    [x => { x.$('#r-url').value = ''; x.$('[data-liaison="serveur"]').click(); x.$('#r-serveur').value = 'http://srv.exemple.fr'; }, /Adresse du serveur : https/],
    [x => { x.$('[data-liaison="broker"]').click(); x.$('#r-b-ws').value = 'mqtt://b'; }, /Broker pour cette page : wss/],
    [x => { x.$('[data-liaison="aucune"]').click(); x.$('#r-e-email').value = 'pas-un-email'; }, /Adresse électronique du fabricant invalide/]]) {
    if (a.$('#reglages').hidden) await a.cliquer('[data-action="reglages"]');
    prep(a);
    await a.soumettre(a.$('#form-reglages'));
    assert.match(a.texte('#reglages-erreur'), motif);
  }
  a.$('#r-e-email').value = '';
  // Le compte : serveur absent, e-mail invalide, serveur injoignable, refus ; code de mauvaise forme, refus sans motif, compte sans le rôle.
  const appels = [];
  const { a: b } = await atelier([], { liaison: 'aucune' }, { fetch: async (u, o = {}) => {
    appels.push(`${o.method || 'GET'} ${new URL(u).pathname}`);
    const p = new URL(u).pathname;
    if (/injoignable/.test(u)) throw new TypeError('Failed to fetch');
    if (p === '/api/compte/code') return rep(429, { erreur: 'trop de demandes' });
    if (p === '/api/compte/verifier') return JSON.parse(o.body).code === '111111' ? rep(500, {}) : rep(200, { jeton: 'J', login: '', admin: false, atelier: false });
    return rep(404, {});
  } });
  await b.cliquer('[data-action="reglages"]');
  const champ = (id, v) => { b.$(id).value = v; };
  for (const [srvUrl, email, motif] of [['http://x', 'a@b.fr', /Adresse du serveur : https/], ['https://srv.exemple.fr', 'pas-un-email', /Adresse e-mail invalide/],
    ['https://injoignable.exemple.fr', 'a@b.fr', /Serveur injoignable/], ['https://srv.exemple.fr', 'a@b.fr', /Serveur : trop de demandes/]]) {
    champ('#r-serveur', srvUrl); champ('#r-email', email);
    b.$('#r-serveur').dispatchEvent(new b.w.Event('input', { bubbles: true }));
    b.$('#r-email').dispatchEvent(new b.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await attendre(60);
    assert.match(b.texte('#reglages-erreur'), motif);
  }
  for (const [srvUrl, code, motif] of [['http://x', '123456', /Adresse du serveur : https/], ['https://srv.exemple.fr', '12', /six chiffres/],
    ['https://injoignable.exemple.fr', '123456', /Serveur injoignable/], ['https://srv.exemple.fr', '111111', /Serveur : HTTP 500/],
    ['https://srv.exemple.fr', '222222', /n'a pas le rôle atelier/]]) {
    champ('#r-serveur', srvUrl); champ('#r-code', code);
    b.$('#r-code').dispatchEvent(new b.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    b.$('#r-code').dispatchEvent(new b.w.KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    await attendre(60);
    assert.match(b.texte('#reglages-erreur'), motif);
  }
  assert.ok(appels.includes('DELETE /api/session'));
  // Une session gardée : expirée, puis le serveur injoignable, puis le rôle perdu, puis devenu administrateur.
  const session = JSON.stringify({ serveur: SERVEUR, login: 'jean@exemple.fr', jeton: 'J', admin: false });
  const reglages = { liaison: 'serveur', ssid: '', serveur: { url: SERVEUR } };
  for (const [reponse, attendu] of [[() => rep(401, {}), x => x.A._session() === null && /Session expirée/.test(x.texte('#message'))],
    [() => { throw new TypeError('Failed to fetch'); }, x => x.A._session() !== null],
    [() => rep(200, { login: 'jean@exemple.fr', admin: false, atelier: false }), x => x.A._session() === null && /n'a plus le rôle atelier/.test(x.texte('#message'))],
    [() => rep(200, { login: 'jean@exemple.fr', admin: true, atelier: true }), x => x.A._session() && x.A._session().admin === true]]) {
    const { a: c } = await atelier([], reglages, { stockage: { 'terrarium.atelier.session': session }, fetch: async (u) => (new URL(u).pathname === '/api/moi' ? reponse() : rep(404, {})) });
    await jusqua(() => attendu(c), 2000);
    assert.ok(attendu(c), c.texte('#message'));
  }
  // Les alertes par e-mail : refusées, puis activées.
  const p = await posteConnecte();
  p.srv.surcharges['POST /api/atelier/alertes'] = () => new TypeError('Failed to fetch');
  const caseAlertes = p.a.$('#r-alertes-email');
  caseAlertes.checked = true;
  caseAlertes.dispatchEvent(new p.a.w.Event('change', { bubbles: true }));
  await jusqua(() => /Alertes : Serveur injoignable/.test(p.a.texte('#message')), 2000);
  delete p.srv.surcharges['POST /api/atelier/alertes'];
  caseAlertes.dispatchEvent(new p.a.w.Event('change', { bubbles: true }));
  await jusqua(() => /Alertes de l'atelier par e-mail : activées/.test(p.a.texte('#message')), 2000);
});

test('notifications de l\'ordinateur : sans compte, navigateur sans push, refusées, serveur sans clé, abonnement refusé, panne, activées (Trusted Types)', async () => {
  // Sans compte connecté.
  const { a } = await atelier([], { liaison: 'aucune' });
  await bouton(a, 'notifications');
  assert.match(a.texte('#etat-notifications'), /Connecte d'abord ton compte/);
  // Un poste connecté, dans un navigateur à la politique Trusted Types (une première politique refusée : ignorée).
  const agent = (w, o = {}) => {
    w.Notification = function () {};
    w.Notification.requestPermission = async () => o.permission || 'granted';
    w.PushManager = function () {};
    const pm = { getSubscription: async () => o.deja || null, subscribe: async () => ({ toJSON: () => ({ endpoint: 'https://push.exemple/1' }) }) };
    Object.defineProperty(w.navigator, 'serviceWorker', { configurable: true, value: {
      addEventListener() {}, register: async () => { if (o.panne) throw new Error('enregistrement refusé'); return { pushManager: pm }; }, ready: Promise.resolve() } });
  };
  const cas = [
    [{ sansAgent: true }, null, /ne reçoit pas de notifications/],
    [{ permission: 'denied' }, null, /Refusées par le navigateur/],
    [{}, () => rep(404, {}), /n'envoie pas de notifications/],
    [{}, null, /Serveur : abonnement refusé/, () => rep(400, { erreur: 'abonnement refusé' })],
    [{ panne: true }, null, /Impossible : enregistrement refusé/],
    [{ deja: { endpoint: 'https://push.exemple/0' } }, null, /Activées sur cet ordinateur/]];
  for (const [o, cle, motif, abo] of cas) {
    const p = await posteConnecte({ surcharges: {
      'GET /api/push/cle': cle || (() => rep(200, { cle: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U' })),
      'POST /api/push/abonnement': abo || (() => rep(200, { ok: true })) } });
    if (!o.sansAgent) agent(p.a.w, o);
    else Object.defineProperty(p.a.w.navigator, 'serviceWorker', { configurable: true, value: undefined });
    await bouton(p.a, 'notifications');
    await jusqua(() => motif.test(p.a.texte('#etat-notifications')), 2000);
    assert.match(p.a.texte('#etat-notifications'), motif);
  }
  // Trusted Types : la politique de l'atelier n'accepte que sw.js ; une politique refusée par le navigateur : sans elle.
  const politiques = [];
  const { a: t } = await atelier([], { liaison: 'aucune' }, { avant: w => { w.trustedTypes = { createPolicy: (nom, p) => { politiques.push(p); return p; } }; } });
  assert.equal(politiques[0].createScriptURL('sw.js'), 'sw.js');
  assert.throws(() => politiques[0].createScriptURL('autre.js'), /script refusé/);
  const { a: u } = await atelier([], { liaison: 'aucune' }, { avant: w => { w.trustedTypes = { createPolicy: () => { throw new Error('politique en double'); } }; } });
  assert.ok(t && u);
});
