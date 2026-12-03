'use strict';
/* La console d'administration : ce que montrent le tableau de bord (tuiles,
   alertes, serveur, versions, courbes de la flotte, mises à jour), la
   recherche, les listes (socles, comptes, comptes d'appareil, rapports), le
   support (accès ouverts, demandes, réponses types), et le rendu de chaque
   onglet quand les données personnelles sont montrées.
     node --test outils/recoins/console-*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { attendre, jusqua, rep, serveur, connectee } = require('./console-outils');

const il = s => new Date(Date.now() - s * 1000).toISOString();
const TABLEAU = {
  serveur: { version: '3.6.0', demarre: il(7200), push: true, email: false, rpId: 'exemple.fr', origines: ['https://a.exemple.fr', 'https://b.exemple.fr'],
    amont: { hote: 'broker.amont.fr', connecte: false }, mqtt: { clients: 3, tcp: 0 } },
  socles: { total: 5, enLigne: 2, horsLigne: 2, jamaisVus: 1, enDefaut: 1, sansProprietaire: 1, versions: { '3.6.0': 3, '3.5.0': 1 } },
  comptes: { total: 4, email: 2 }, rapports: { total: 2, semaine: 1 },
  audit: { ok: false, n: 12, rupture: { raison: 'empreinte qui ne suit pas (ligne 7)' } },
  support: { ouvertes: 3, nouvelles: 2, acces: 1, relancesDues: 2 }, suivi: { socles: 2 },
  disque: { total: 5 * 1073741824, libre: 1536 * 1048576, part: 30.2 },
  alertes: [
    { type: 'defaut', gravite: 'urgente', socle: 'terraA1A1A1', texte: 'zone 1 en défaut', depuis: il(5400), demande: 4 },
    { type: 'silence', gravite: 'normale', socle: 'terraB2B2B2', texte: 'silencieux', depuis: il(90), proprietaires: ['noe@exemple.fr'] },
    { type: 'disque', gravite: 'info', texte: 'disque à 70 %', tendance: true },
    { type: 'orphelin', gravite: 'info', socle: 'terraC3C3C3', texte: 'sans propriétaire' }]
};
const SOCLES = [
  { id: 'terraA1A1A1', enLigne: true, vu: il(30), version: '3.6.0', proto: 4, rssi: -58, zones: [{ temp: 30.1, consigne: 31, defaut: 'sonde absente' }, { temp: 25, consigne: 26 }], proprietaires: ['noe@exemple.fr', 'emma@exemple.fr'] },
  { id: 'terraB2B2B2', enLigne: false, vu: il(4000), version: '3.5.0', zones: [{ temp: 20, consigne: 30, defaut: true }], plantage: true, maj: { etape: 'echec' }, proprietaires: [] },
  { id: 'terraC3C3C3', jamaisVu: true, enLigne: false, zones: [], proprietaires: [], maj: { etape: 'validée' } },
  { id: 'terraD4D4D4', enLigne: false, vu: il(90000), proprietaires: ['noe@exemple.fr'], maj: {} }
];
const COMPTES = [
  { login: 'noe@exemple.fr', email: 'noe@exemple.fr', type: 'email', socles: ['terraA1A1A1', 'terraD4D4D4'], cles: 1, sessions: 2, derniereConnexion: il(100) },
  { login: 'chef', type: 'motDePasse', admin: true, socles: [], cles: 0, sessions: 0, derniereConnexion: null },
  { login: 'aide', type: 'motDePasse', support: true, atelier: true, socles: [], cles: 0, sessions: 1, derniereConnexion: il(50000) },
  { login: 'jean', type: 'motDePasse', atelier: true, socles: ['terraB2B2B2'], cles: 0, sessions: 0 }
];

test('tableau de bord : tuiles, alertes (gravités, tendance, demande ou bouton), journal rompu, serveur (amont, push, origines, disque), versions ; courbes et mises à jour', async () => {
  const srv = await serveur();
  const points = [0, 1, 2].map(i => ({ t: il(7200 - i * 3600), socles: 4 + i, enLigne: 2, enDefaut: i, horsLigne: 1 }));
  const majs = [{ version: '3.6.0', actuels: ['terraA1A1A1'], validees: ['terraA1A1A1'], echecs: [{ socle: 'terraB2B2B2', detail: 'signature' }], retours: [{ socle: 'terraD4D4D4' }],
    enCours: [{ socle: 'terraC3C3C3', detail: 'au redémarrage' }], premiere: il(86400), derniere: il(600) },
  { version: '3.5.0', actuels: [], validees: [], echecs: [], retours: [], enCours: [] }];
  const c = await connectee(srv, { surcharges: {
    'GET /api/admin/tableau': () => rep(200, TABLEAU), 'GET /api/admin/socles': () => rep(200, { socles: SOCLES }),
    'GET /api/admin/flotte/historique': () => rep(200, { points }), 'GET /api/admin/mises-a-jour': () => rep(200, { versions: majs }) } });
  assert.ok(await jusqua(() => /relances à faire/.test(c.texte('#tuiles')), 2000));
  const tuiles = c.texte('#tuiles');
  for (const t of ['2 / 5', 'demandes ouvertes (2 nouvelles)', '2socles en suivi complet', 'comptes (2 par e-mail)', 'rupture', 'journal d\'audit']) assert.ok(tuiles.includes(t), t);
  const alertes = c.texte('#a-regarder');
  for (const t of ['Journal d\'audit : empreinte qui ne suit pas', 'demande n°4', 'Ouvrir une demande', 'tendance', 'Serveur — disque à 70 %', 'il y a 1 h', 'il y a 1 min']) assert.ok(alertes.includes(t), t);
  const infos = c.texte('#infos-serveur');
  for (const t of ['désactivé', 'broker.amont.fr — déconnecté', 'actives', 'non configurée (SMTP_URL)', 'https://a.exemple.fr, https://b.exemple.fr', '1,5 Go libres sur 5 Go']) assert.ok(infos.includes(t), t);
  assert.match(c.texte('#versions'), /3\.6\.03 socles.*3\.5\.01 socle/);
  assert.ok(await jusqua(() => /2 retour/.test(c.texte('#mises-a-jour')) || /retour\(s\) arrière/.test(c.texte('#mises-a-jour')), 2000));
  const maj = c.texte('#mises-a-jour');
  for (const t of ['1 échec(s)', '1 retour(s) arrière', '1 en validation', 'Échecs : terraB2B2B2 (signature)', 'En validation : terraC3C3C3 (au redémarrage)', ' · du ']) assert.ok(maj.includes(t), t);
  assert.ok(c.$$('#flotte-courbes svg').length >= 3);

  // Un journal rompu sans raison, un serveur sans amont ni disque, une tuile au singulier ; extras en panne.
  const t2 = { ...TABLEAU, serveur: { ...TABLEAU.serveur, amont: { hote: 'amont', connecte: true }, mqtt: { clients: 0, tcp: 1883 }, push: false, email: true, origines: '*', rpId: null },
    audit: { ok: false, n: 1, rupture: null }, support: undefined, suivi: { socles: 1 }, disque: null, alertes: undefined, socles: { ...TABLEAU.socles, horsLigne: 0, versions: {} } };
  const d = await connectee(srv, { surcharges: { 'GET /api/admin/tableau': () => rep(200, t2), 'GET /api/admin/socles': () => rep(200, { socles: [] }),
    'GET /api/admin/flotte/historique': () => new TypeError('Failed to fetch'), 'GET /api/admin/mises-a-jour': () => rep(500, {}) } });
  assert.ok(await jusqua(() => /Journal d'audit : rupture/.test(d.texte('#a-regarder')), 2000));
  assert.match(d.texte('#tuiles'), /1socle en suivi complet/);
  assert.match(d.texte('#infos-serveur'), /amont — connecté/);
  assert.match(d.texte('#versions'), /Aucun socle n'a encore publié sa santé/);
  assert.ok(await jusqua(() => /Aucune mise à jour vue/.test(d.texte('#mises-a-jour')), 2000));
  assert.match(d.texte('#flotte-courbes'), /deux heures de marche/);
  // Le tableau relu après sa première lecture : les extras ne sont pas redemandés avant cinq minutes.
  const n = d.requetes.filter(r => r.cle === 'GET /api/admin/mises-a-jour').length;
  await d.cliquer('[data-onglet="socles"]');
  await d.cliquer('[data-onglet="tableau"]');
  await attendre(80);
  assert.equal(d.requetes.filter(r => r.cle === 'GET /api/admin/mises-a-jour').length, n);
});

test('recherche dans tout l\'historique : vide, source seule, plus de résultats que montrés, rien trouvé', async () => {
  const srv = await serveur();
  const resultats = [{ t: il(60), source: 'socle', type: 'redemarrage', socle: 'terraA1A1A1', details: { reset: 'chien de garde' } },
    { t: il(120), source: 'serveur', type: 'coupure', socle: 'terraB2B2B2', details: { de: il(3600), a: il(1800), dureeS: 1800 } }];
  let reponse = { total: 5, parSocle: { terraA1A1A1: 3, terraB2B2B2: 2 }, resultats };
  const c = await connectee(srv, { surcharges: { 'GET /api/admin/recherche': () => rep(200, reponse) } });
  await c.soumettre('#form-recherche');
  assert.match(c.texte('#resume-recherche'), /Tape un ou plusieurs mots/);
  c.$('#r-sources').value = c.$('#r-sources').options[1].value;
  await c.soumettre('#form-recherche', 120);
  assert.ok(c.requetes.some(r => r.cle === 'GET /api/admin/recherche' && /sources=/.test(r.url) && !/[?&]q=/.test(r.url)));
  assert.match(c.texte('#resume-recherche'), /5 ligne\(s\) dans 2 socle\(s\) — les 2 plus récentes ci-dessous/);
  assert.match(c.texte('#resultats-recherche'), /terraA1A1A1 \(3\) · terraB2B2B2 \(2\)/);
  assert.ok(!/autre\(s\) socle/.test(c.texte('#resultats-recherche')));
  // Plus de vingt socles : les vingt où l'on trouve le plus, et combien d'autres.
  const parSocle = Object.fromEntries(Array.from({ length: 23 }, (_, i) => [`terra${String(i).padStart(6, '0')}`, 30 - i]));
  reponse = { total: 600, parSocle, resultats };
  await c.soumettre('#form-recherche', 120);
  assert.match(c.texte('#resultats-recherche'), /terra000019 \(11\) · et 3 autre\(s\) socle\(s\)/);
  reponse = { total: 0, parSocle: {}, resultats: [] };
  c.$('#r-q').value = 'introuvable';
  await c.soumettre('#form-recherche', 120);
  assert.match(c.texte('#resume-recherche'), /^Rien trouvé\.$/);
});

test('listes : socles (filtres, badges, zones, versions), comptes (filtres, rôles), comptes d\'appareil, rapports ; données personnelles montrées sur chaque onglet', async () => {
  const srv = await serveur();
  const appareils = [{ id: 'terraA1A1A1', cree: il(86400), renouvele: il(3600), enLigne: true, proprietaires: ['noe@exemple.fr', 'emma@exemple.fr'] },
    { id: 'terraB2B2B2', cree: il(86400), renouvele: null, enLigne: false, vu: il(600), proprietaires: [] }];
  const rapports = [{ nom: 'r1.txt', date: il(600), compte: 'noe@exemple.fr', octets: 2048 }];
  srv.s.comptes.obtenirParEmail('noe@exemple.fr');
  const c = await connectee(srv, { surcharges: {
    'GET /api/admin/socles': () => rep(200, { socles: SOCLES }), 'GET /api/admin/utilisateurs': () => rep(200, { utilisateurs: COMPTES }),
    'GET /api/admin/appareils': () => rep(200, { appareils }), 'GET /api/admin/rapports': () => rep(200, { rapports }) } });
  await c.cliquer('[data-onglet="socles"]', 120);
  const lignes = () => c.$$('#corps-socles tr').length;
  assert.equal(lignes(), 4);
  const corps = c.texte('#corps-socles');
  for (const t of ['sonde absente', 'défaut', 'plantage', 'mise à jour : echec', 'jamais vu', 'hors ligne', '3.6.0 · p4', '-58 dBm', 'aucun']) assert.ok(corps.includes(t), t);
  for (const [f, n] of [['enligne', 1], ['horsligne', 2], ['defaut', 2], ['orphelin', 2], ['tous', 4]]) {
    await c.cliquer(`[data-filtres="socles"] [data-filtre="${f}"]`);
    assert.equal(lignes(), n, f);
  }
  c.C.etat.filtres.socles = 'inconnu';
  c.saisir('#f-socles', 'emma');
  assert.equal(lignes(), 1);
  c.saisir('#f-socles', '');
  // Comptes : filtres, rôles, recherche sur l'e-mail.
  await c.cliquer('[data-onglet="comptes"]', 120);
  assert.equal(c.$$('#corps-comptes tr').length, 4);
  assert.match(c.texte('#corps-comptes'), /e-mail.*administrateur.*supportatelier.*atelier/s);
  for (const [f, n] of [['admins', 1], ['sanssocle', 2], ['tous', 4]]) {
    await c.cliquer(`[data-filtres="comptes"] [data-filtre="${f}"]`);
    assert.equal(c.$$('#corps-comptes tr').length, n, f);
  }
  c.C.etat.filtres.comptes = 'inconnu';
  c.saisir('#f-comptes', 'exemple.fr');
  assert.equal(c.$$('#corps-comptes tr').length, 1);
  // Données personnelles montrées : chaque onglet se repeint.
  await c.cliquer('#btn-donnees');
  assert.match(c.texte('#corps-comptes'), /noe@exemple\.fr/);
  await c.cliquer('#btn-donnees');
  await c.cliquer('[data-onglet="appareils"]', 120);
  assert.match(c.texte('#corps-appareils'), /en ligne.*il y a 10 min/s);
  await c.cliquer('#btn-donnees');
  await c.cliquer('#btn-donnees');
  await c.cliquer('[data-onglet="rapports"]', 120);
  assert.match(c.texte('#corps-rapports'), /2 Ko/);
  await c.cliquer('#btn-donnees');
  assert.match(c.texte('#corps-rapports'), /noe@exemple\.fr/);
  await c.cliquer('#btn-donnees');
  for (const o of ['journal', 'suivi', 'tableau']) {
    await c.cliquer(`[data-onglet="${o}"]`, 150);
    await c.cliquer('#btn-donnees');
    await c.cliquer('#btn-donnees');
  }
  // Une fiche ouverte se repeint aussi.
  await c.ficheCompte('noe@exemple.fr');
  assert.ok(await jusqua(() => c.$('#fiche').open, 1000));
  await c.cliquer('#btn-donnees', 120);
  assert.ok(c.$('#fiche').open);
  await c.cliquer('#btn-donnees');
});

test('support : accès ouverts (avec ou sans demande, prolongé, sans propriétaire), demandes (relances, accès, sans socle ni compte ni responsable), réponses types', async () => {
  const srv = await serveur();
  const acces = [{ id: 'terraA1A1A1', enLigne: true, jusqua: il(-3600), prolonge: true, proprietaires: ['noe@exemple.fr'] },
    { id: 'terraB2B2B2', enLigne: false, jusqua: il(-60), proprietaires: [] }];
  const demandes = [
    { n: 7, gravite: 'urgente', statut: 'nouvelle', socle: 'terraA1A1A1', compte: 'noe@exemple.fr', responsable: 'chef', cree: il(300), demandeAcces: true, acces: { actif: true },
      relance: { due: true, quand: il(60) }, dernier: { de: 'client', extrait: 'toujours froid' } },
    { n: 8, gravite: 'normale', statut: 'en cours', cree: il(9000), relance: { due: false, quand: il(-7200) }, dernier: { de: 'support', extrait: 'je regarde' } },
    { n: 9, gravite: 'info', statut: 'résolue', socle: 'terraB2B2B2', cree: il(100000) }];
  const c = await connectee(srv, { surcharges: { 'GET /api/admin/support/demandes': () => rep(200, { demandes }), 'GET /api/admin/support/acces': () => rep(200, { acces }) } });
  await c.cliquer('[data-onglet="support"]', 150);
  const a = c.texte('#acces-ouverts');
  for (const t of ['Accès ouverts par les propriétaires (2)', '(prolongé)', 'sans propriétaire', 'Demande n°7', 'Ouvrir une demande', 'hors ligne']) assert.ok(a.includes(t), t);
  const d = c.texte('#corps-demandes');
  for (const t of ['accès demandé', 'accès ouvert', 'relance à faire', 'relance ', 'personne', 'client : toujours froid', 'support : je regarde', '—']) assert.ok(d.includes(t), t);
  // Les réponses types : le panneau s'ouvre, une réponse s'édite puis le formulaire se vide.
  await c.bouton('reponses-types');
  assert.ok(await jusqua(() => c.$$('#liste-reponses li').length >= 2, 2000));
  assert.match(c.texte('#rt-variables'), /\{terrarium\}/);
  const id = c.$('#liste-reponses [data-action="reponse-editer"]').dataset.id;
  await c.bouton('reponse-editer', { 'data-id': id });
  assert.ok(c.$('#rt-titre').value.length > 0);
  await c.bouton('reponse-editer', { 'data-id': '999' });
  await c.bouton('reponse-vider');
  assert.equal(c.$('#rt-titre').value, '');
  assert.match(c.texte('#rt-titre-form'), /Nouvelle réponse type/);
  // Aucune réponse type.
  c.surcharges['GET /api/admin/support/reponses'] = () => rep(200, { reponses: [], variables: [] });
  await c.bouton('reponses-types');
  await c.bouton('reponses-types');
  assert.ok(await jusqua(() => /Aucune réponse type/.test(c.texte('#liste-reponses')), 2000));
});
