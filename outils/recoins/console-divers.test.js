'use strict';
/* La console d'administration : ce que les autres fichiers ne disent pas.
   Démarrage sans /api/infos (port MQTT par défaut), page cachée puis revenue
   (hors connexion, serveur muet), tuiles qui mènent à une liste filtrée, rôle
   support ; journal (entrées minces, recherche par compte, ruptures, export) ;
   fiches de socle, de demande et de compte dans leurs variantes, et refermées
   pendant leur relecture ; formulaires du support ; gestes refusés.
     node --test outils/recoins/console-divers.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { JETON, attendre, jusqua, rep, serveur, ouvrir, connectee } = require('./console-outils');

const il = s => new Date(Date.now() - s * 1000).toISOString();
const ouverte = c => jusqua(() => c.$('#fiche').open, 2000);
const fiche = c => c.texte('#fiche-corps');
const message = c => c.texte('#message');
// Une route qui retient sa réponse tant qu'on ne la relâche pas.
function frein() {
  let lacher = null;
  const f = {
    serre: false, retenue: false,
    sur: g => async (...x) => { if (f.serre) { f.retenue = true; await new Promise(r => { lacher = r; }); } return g(...x); },
    relacher() { f.serre = false; if (lacher) lacher(); lacher = null; }
  };
  return f;
}
// Tout se repeint (données personnelles montrées) : la fiche ouverte se relit ; on la referme avant la réponse.
async function refermeePendantRelecture(c, fr) {
  fr.serre = true; fr.retenue = false;
  await c.cliquer('#btn-donnees', 30);
  assert.ok(await jusqua(() => fr.retenue, 1000), 'la fiche se relit');
  c.$('#fiche').close();
  fr.relacher();
  await attendre(80);
  assert.equal(c.$('#fiche').open, false);
  await c.cliquer('#btn-donnees', 30);
}
// Un geste qui demande confirmation, refusé.
async function refuse(c, action, attrs) {
  const g = c.bouton(action, attrs, 0);
  await c.confirmer(false);
  await g;
}

test('démarrage sans /api/infos (port MQTT par défaut) ; page revenue au premier plan hors connexion ou serveur muet ; une relance due (tuile vers le support filtré) ; rôle support sans tuile des comptes', async () => {
  const srv = await serveur();
  const sansInfos = { 'GET /api/infos': () => new TypeError('Failed to fetch') };
  // Hors connexion : la page revenue au premier plan ne demande rien.
  const c0 = ouvrir(srv, { surcharges: sansInfos });
  assert.ok(await jusqua(() => !c0.$('#connexion').hidden, 2000));
  c0.w.document.dispatchEvent(new c0.w.Event('visibilitychange'));
  await attendre(60);
  assert.ok(!c0.requetes.some(r => r.cle.startsWith('GET /api/admin/')));
  // Une seule relance due : la tuile le dit au singulier et mène aux demandes, toutes.
  const tableau = async () => {
    const t = await (await fetch(`${srv.base}/api/admin/tableau`, { headers: { Authorization: `Bearer ${JETON}` } })).json();
    return rep(200, { ...t, support: { ...(t.support || {}), relancesDues: 1 } });
  };
  const majs = { versions: [{ version: '3.6.0', actuels: [], validees: [], echecs: [{ socle: 'terraM1M1M1', detail: 'signature refusée' }, { socle: 'terraM2M2M2' }], retours: [], enCours: [] }] };
  const c = await connectee(srv, { surcharges: { ...sansInfos, 'GET /api/admin/tableau': tableau, 'GET /api/admin/mises-a-jour': () => rep(200, majs) } });
  assert.ok(await jusqua(() => /1relance à faire/.test(c.texte('#tuiles')), 2000));
  assert.ok(await jusqua(() => /Échecs : terraM1M1M1 \(signature refusée\), terraM2M2M2/.test(c.texte('#mises-a-jour')), 2000));
  await c.cliquer('#tuiles [data-aller="support:toutes"]', 150);
  assert.equal(c.C.etat.onglet, 'support');
  assert.equal(c.C.etat.filtres.demandes, 'toutes');
  assert.equal(c.$('[data-filtres="demandes"] [data-filtre="toutes"]').getAttribute('aria-pressed'), 'true');
  // Un compte d'appareil : sans /api/infos, la commande pour le socle donne le port MQTT par défaut.
  await c.cliquer('[data-onglet="appareils"]', 150);
  await c.bouton('nouvel-appareil');
  c.$('#n-appareil').value = 'terraD1D1D1';
  await c.soumettre('#form-nouvel-appareil', 200);
  assert.ok(await jusqua(() => c.$('#secret').open, 2000));
  assert.match(c.texte('#secret-valeur'), /mqtt localhost 1883 terraD1D1D1 /);
  await c.bouton('fermer-secret');
  // Le serveur muet quand la page revient au premier plan : rien ne s'affiche (la prochaine relecture dira).
  const f0 = c.w.fetch;
  let essais = 0;
  c.w.fetch = async () => { essais++; throw new TypeError('Failed to fetch'); };
  c.w.document.dispatchEvent(new c.w.Event('visibilitychange'));
  await attendre(80);
  c.w.fetch = f0;
  assert.ok(essais > 0);
  // Rôle support : ni tuile des comptes.
  const cs = await connectee(srv, { surcharges: { 'GET /api/admin/moi': () => rep(200, { qui: 'aide', role: 'support' }) } });
  assert.ok(await jusqua(() => /accès support ouverts/.test(cs.texte('#tuiles')), 2000));
  assert.doesNotMatch(cs.texte('#tuiles'), /comptes \(/);
  assert.deepEqual([...c0.erreurs, ...c.erreurs, ...cs.erreurs], []);
});

test('journal : action inconnue, sans cible, sans auteur ou au nom court ; recherche par compte ; chaîne sans tête ; ruptures avec ou sans fichier ; export sans filtre', async () => {
  const srv = await serveur();
  let audit = { verification: { ok: true, n: 2, premier: il(3600), dernier: il(60) },
    entrees: [{ t: il(60), action: 'action.toute.neuve' }, { t: il(120), action: 'socle.export', qui: 'ab', details: { lignes: 3 } }] };
  const c = await connectee(srv, { surcharges: {
    'GET /api/admin/audit': () => rep(200, audit),
    'GET /api/admin/audit/export': () => rep(200, '{"action":"x"}\n') } });
  await c.cliquer('[data-onglet="journal"]', 150);
  assert.ok(await jusqua(() => /action\.toute\.neuve/.test(c.texte('#liste-journal')), 2000));
  const j = c.texte('#liste-journal');
  for (const t of ['action.toute.neuve · par —', 'Tout exporté (NDJSON) · par ab', 'lignes : 3']) assert.ok(j.includes(t), t);
  assert.match(c.texte('#etat-chaine'), /^Chaîne intègre : 2 lignes, du .+ au .+\. Tête : …$/);
  // Chercher un compte : la recherche le dit au serveur ; la chaîne rompue, dans un fichier puis sans.
  audit = { verification: { ok: false, rupture: { raison: 'empreinte fausse', fichier: 'audit-2026-12.ndjson', ligne: 42 } }, entrees: [] };
  c.saisir('#f-journal', 'noe@exemple.fr');
  assert.ok(await jusqua(() => c.requetes.some(r => /audit\?limite=300&compte=noe%40exemple\.fr/.test(r.url)), 2000));
  assert.ok(await jusqua(() => c.texte('#etat-chaine') === 'Rupture : empreinte fausse (audit-2026-12.ndjson, ligne 42).', 2000));
  assert.equal(c.$('#journal-vide').hidden, false);
  audit = { verification: { ok: false, rupture: { raison: 'tête absente' } }, entrees: [] };
  c.saisir('#f-journal', '');
  assert.ok(await jusqua(() => c.texte('#etat-chaine') === 'Rupture : tête absente.', 2000));
  // Exporter sans filtre : tout le journal.
  await c.bouton('exporter-journal', {}, 150);
  assert.ok(c.requetes.some(r => r.cle === 'GET /api/admin/audit/export' && !new URL(r.url).search));
  assert.ok(await jusqua(() => (c.telechargements.noms || []).includes('terrariums-audit.ndjson'), 2000));
  assert.deepEqual(c.erreurs, []);
});

test('fiche d\'un socle : câblage (défaut sans libellé, courant sans tension), plantage sans mouchard ou mouchard seul, atelier sans étape au rodage échoué, coffre (vide ou plein, lu, effacé), plantages lus ; rattacher sans compte ; refermée pendant sa relecture ; chronologie d\'un export venu d\'ailleurs', async () => {
  const srv = await serveur();
  const V = 'terraV1V1V1', W = 'terraW1W1W1';
  const SOCLE_V = { id: V, enLigne: true, vu: il(30), demandes: [], proprietaires: [], proprietairesDetail: [],
    zones: [{ defaut: 'défaut' }], etatsZones: [{ zone: 1, temp: 20, consigne: 25, defaut: '1', chauffe: 0 }],
    sante: { courantA: 1.234, heap: 150000, plantage: 'tache loopTask PC 0x400d1234 cause 28', plantages: 2, rssi: -61 },
    atelier: { etat: 'actif', etape: 0, rodage: { verdict: { ok: false, t: il(600), texte: 'chauffe trop lente' } }, sortie: {}, dossier: 3 },
    coffre: { maj: il(3600), web: false, code: false, ap: false, garder: false } };
  const SOCLE_W = { id: W, enLigne: false, vu: il(600), demandes: [], proprietaires: [], proprietairesDetail: [], zones: [], etatsZones: [],
    sante: { avantRedemarrage: { etape: 'mqtt', marche: 60 } } };
  let plantages = { plantages: [{ t: 1764700000, marche: 60, etape: 'wifi' }], archives: 0 };
  let secrets = { web: { utilisateur: 'admin', motDePasse: 'page-essai' }, code: '123456789012', ap: { ssid: 'Terrarium-V1', motDePasse: 'wifi-essai' }, illisibles: ['ancien'] };
  const fr = frein();
  const vide = () => rep(200, { elements: [], total: 0, suite: null });
  const c = await connectee(srv, { surcharges: {
    [`GET /api/admin/socles/${V}`]: fr.sur(() => rep(200, SOCLE_V)), [`GET /api/admin/socles/${W}`]: () => rep(200, SOCLE_W),
    [`GET /api/admin/socles/${V}/chronologie`]: vide,
    [`GET /api/admin/socles/${W}/chronologie`]: (corps, u) => (u.searchParams.get('format') ? rep(200, '{}\n') : vide()),
    [`GET /api/admin/socles/${V}/historique`]: () => rep(200, { points: [] }), [`GET /api/admin/socles/${W}/historique`]: () => rep(200, { points: [] }),
    [`GET /api/admin/socles/${V}/plantages`]: () => rep(200, plantages),
    [`GET /api/atelier/socles/${V}/secrets`]: () => rep(200, { secrets }),
    [`DELETE /api/atelier/socles/${V}/secrets`]: () => rep(200, {}) } });
  await c.ficheSocle(V);
  assert.ok(await ouverte(c));
  assert.ok(await jusqua(() => /Rien encore pour ce socle/.test(fiche(c)), 2000));
  const f = fiche(c);
  for (const t of ['1,23 A', 'Tapis 1 (Zone 1) : au repos — en cause : sonde, tapis (défaut).', 'Sonde de la zone 1 : 20,0° pour 25,0° — en cause (défaut).',
    '146 Ko (0)', 'Zone 1 — 20,0° pour 25,0°', 'en montage', 'échoué le', 'Verdict du rodage : chauffe trop lente', 'loopTask', 'lecture à une adresse interdite',
    'Gardés chiffrés depuis le', ' — effacés à l\'expédition chez un client']) assert.ok(f.includes(t), t);
  assert.doesNotMatch(f, /undefined|Pendant :|Résumé brut/);
  assert.match(c.texte('#fiche .schema'), /Alimentation 12 V : 1,23 A\./);
  assert.match(f, /étape—/);
  // Les plantages lus au socle : déjà tous archivés ; puis (fiche rouverte) aucun.
  await c.cliquer('#fiche [data-action="plantages-lire"]', 120);
  assert.ok(await jusqua(() => /Tous déjà archivés à la chronologie du socle/.test(fiche(c)), 2000));
  plantages = { plantages: [], archives: 0 };
  await c.ficheSocle(V);
  await c.cliquer('#fiche [data-action="plantages-lire"]', 120);
  assert.ok(await jusqua(() => /Le socle ne garde aucun plantage/.test(fiche(c)), 2000));
  // Le coffre : lecture refusée, puis lue (pleine, puis vide) ; effacement refusé, puis fait.
  await refuse(c, 'coffre-voir', { 'data-id': V });
  const voir = c.bouton('coffre-voir', { 'data-id': V }, 0);
  await c.confirmer(true);
  await voir;
  assert.ok(await jusqua(() => c.$('#secret').open, 2000));
  const sec = c.texte('#secret-valeur');
  for (const t of ['Page locale : admin / page-essai', 'Code d\'appairage : 123456-789012', 'Wi-Fi d\'installation : Terrarium-V1 / wifi-essai', 'Illisibles (jeton d\'administration changé depuis) : ancien']) assert.ok(sec.includes(t), t);
  await c.bouton('fermer-secret');
  secrets = { illisibles: [] };
  const voir2 = c.bouton('coffre-voir', { 'data-id': V }, 0);
  await c.confirmer(true);
  await voir2;
  assert.ok(await jusqua(() => c.$('#secret').open, 2000));
  assert.equal(c.texte('#secret-valeur'), '');
  await c.bouton('fermer-secret');
  await refuse(c, 'coffre-effacer', { 'data-id': V });
  const eff = c.bouton('coffre-effacer', { 'data-id': V }, 0);
  await c.confirmer(true);
  await eff;
  assert.ok(await jusqua(() => message(c) === `Mots de passe de ${V} effacés du coffre.`, 2000));
  // Rattacher sans compte : rien ne part.
  const avant = c.requetes.length;
  await c.ficheSocle(V);
  await c.soumettre('#fiche [data-form="rattacher"]', 40);
  assert.ok(!c.requetes.slice(avant).some(r => r.cle.startsWith('POST')));
  // Refermée pendant sa relecture : elle reste fermée.
  await refermeePendantRelecture(c, fr);
  // Le mouchard seul, sans plantage lisible.
  await c.ficheSocle(W);
  assert.ok(await jusqua(() => /Pendant : mqtt/.test(fiche(c)), 2000));
  assert.doesNotMatch(fiche(c), /Résumé brut|tâche/);
  // L'export de la chronologie d'un autre socle (un bouton d'une fiche d'avant) : ses filtres ne dessinent rien ici.
  await c.bouton('chrono-export', { 'data-id': V }, 150);
  assert.ok(await jusqua(() => (c.telechargements.noms || []).some(n => n.startsWith(`chronologie-${V}-`)), 2000));
  assert.equal(c.C.etat.chrono.boite, undefined);
  await c.bouton(null, { 'data-source-chrono': 'socle' }, 150);
  assert.ok(await jusqua(() => c.requetes.some(r => r.url.includes(`/socles/${V}/chronologie?limite=200&sources=socle`)), 2000));
  assert.match(fiche(c), /Rien encore pour ce socle/);
  assert.deepEqual(c.erreurs, []);
});

test('fiche d\'une demande : accès sans copie, frise vide ; réponse vide ou avec modèle, relance (sans date, sans texte, au client), transfert (mal écrit, refusé, accepté), champ vidé, panne totale pendant un changement ; refermée pendant sa relecture ; nouvelle demande et réponses types', async () => {
  const srv = await serveur();
  const Y = 'terraY1Y1Y1';
  const D10 = { n: 10, socle: Y, statut: 'en cours', gravite: 'normale', responsable: 'chef', compte: 'noe@exemple.fr', cree: il(3600), socleEtat: { enLigne: true, zones: [] },
    messages: [], notes: [] };
  const corps = {};
  const garde = (cle, reponse) => b => { corps[cle] = b; return typeof reponse === 'function' ? reponse(b) : rep(200, reponse); };
  let transfert = { message: 'Réglages copiés, propriétaires rattachés.' };
  let reponses = [{ id: 3, titre: 'Bonjour', texte: 'Bonjour, merci pour « {terrarium} ».' }];
  const fr = frein();
  const c = await connectee(srv, { surcharges: {
    'GET /api/admin/support/demandes/10': fr.sur(() => rep(200, D10)),
    [`GET /api/admin/support/acces/${Y}`]: () => rep(200, { actif: true, jusqua: il(-3600) }),
    [`GET /api/admin/socles/${Y}/frise`]: () => rep(200, { frise: [] }),
    'GET /api/admin/support/equipe': () => rep(200, { equipe: [{ login: 'chef' }] }),
    'GET /api/admin/support/reponses': () => rep(200, { reponses, variables: [] }),
    'GET /api/admin/support/demandes/10/variables': () => rep(200, { variables: { terrarium: 'Le vivarium' } }),
    'POST /api/admin/support/demandes/10/messages': garde('message', {}),
    'POST /api/admin/support/demandes/10/relance': garde('relance', {}),
    'POST /api/admin/support/demandes/10': garde('champ', {}),
    'POST /api/admin/support/transferer': garde('transfert', () => rep(200, transfert)),
    'POST /api/admin/support/demandes': garde('nouvelle', { n: 11 }),
    'POST /api/admin/support/reponses': garde('ajout', {}),
    'POST /api/admin/support/reponses/3': garde('modif', {}),
    'DELETE /api/admin/support/reponses/3': () => { reponses = []; return rep(200, {}); } } });
  await c.ficheDemande(10);
  assert.ok(await ouverte(c));
  assert.ok(await jusqua(() => /Diagnostics/.test(fiche(c)), 2000));
  for (const t of ['Pas encore de copie des réglages.', 'Rien encore sur la frise de ce socle.']) assert.ok(fiche(c).includes(t), t);
  // Répondre : un texte vide ne part pas ; une réponse type insérée part avec son numéro.
  const repondre = '#fiche [data-form="repondre"]';
  await c.soumettre(repondre, 40);
  assert.equal(corps.message, undefined);
  const modele = c.$('#dm-modele');
  modele.value = '3';
  modele.dispatchEvent(new c.w.Event('change', { bubbles: true }));
  assert.equal(c.$('#dm-reponse').value, 'Bonjour, merci pour « Le vivarium ».');
  await c.soumettre(repondre, 150);
  assert.ok(await jusqua(() => corps.message && corps.message.modele === 3, 2000));
  assert.ok(await jusqua(() => /Réponse envoyée/.test(message(c)), 2000));
  // La relance : sans date, puis au client sans texte, refusées ; puis programmée avec le message.
  const relance = '#fiche [data-form="relance"]';
  c.$('#dm-rel-quand').value = '';
  await c.soumettre(relance, 40);
  assert.match(message(c), /Choisir la date et l'heure de la relance/);
  c.$('#dm-rel-quand').value = '2030-01-02T09:30';
  c.$('#dm-rel-message').checked = true;
  c.$('#dm-rel-texte').value = '  ';
  await c.soumettre(relance, 40);
  assert.match(message(c), /Écrire le message à envoyer au client/);
  c.$('#dm-rel-texte').value = 'Avez-vous pu regarder ?';
  await c.soumettre(relance, 150);
  assert.ok(await jusqua(() => /Relance programmée : le message partira à l'échéance/.test(message(c)), 2000));
  assert.equal(corps.relance.message, true);
  // Le transfert des réglages : mal écrit, vers lui-même, refusé, puis accepté (message du serveur, puis le nôtre).
  const transferer = '#fiche [data-form="transferer"]';
  for (const v of ['pas-un-socle', Y]) {
    c.$('#dm-vers').value = v;
    await c.soumettre(transferer, 40);
    assert.match(message(c), /Identifiant du socle de remplacement attendu/);
  }
  c.$('#dm-vers').value = 'terraY2Y2Y2';
  await c.soumettre(transferer, 0);
  await c.confirmer(false);
  assert.equal(corps.transfert, undefined);
  await c.soumettre(transferer, 0);
  await c.confirmer(true);
  assert.ok(await jusqua(() => /Réglages transférés vers terraY2Y2Y2/.test(message(c)), 2000));
  assert.ok(await jusqua(() => /Réglages copiés, propriétaires rattachés/.test(fiche(c)), 2000));
  transfert = {};
  c.$('#dm-vers').value = 'terraY2Y2Y2';
  await c.soumettre(transferer, 0);
  await c.confirmer(true);
  assert.ok(await jusqua(() => /Transfert vers terraY2Y2Y2.*Réglages transférés\./s.test(fiche(c)), 2000));
  // Un champ vidé (personne n'en est responsable) : null au serveur.
  const resp = c.$('#dm-responsable');
  resp.value = '';
  resp.dispatchEvent(new c.w.Event('change', { bubbles: true }));
  assert.ok(await jusqua(() => corps.champ && corps.champ.responsable === null, 2000));
  // Le serveur tombe pendant un changement : l'erreur se dit, la relecture qui suit échoue sans bruit.
  const f0 = c.w.fetch;
  c.w.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const grav = c.$('#dm-gravite');
  grav.value = 'urgente';
  grav.dispatchEvent(new c.w.Event('change', { bubbles: true }));
  assert.ok(await jusqua(() => /serveur injoignable/.test(message(c)), 2000));
  await attendre(60);
  c.w.fetch = f0;
  // Refermée pendant sa relecture : elle reste fermée.
  await c.ficheDemande(10);
  assert.ok(await ouverte(c));
  await refermeePendantRelecture(c, fr);
  // Ouvrir une demande sans socle désigné : le champ reste vide.
  await c.bouton('ouvrir-demande', {}, 150);
  assert.equal(c.$('#nd-socle').value, '');
  // La nouvelle demande : socle mal écrit, message vide, puis ouverte.
  c.$('#nd-socle').value = 'terra';
  await c.soumettre('#form-nouvelle-demande', 40);
  assert.match(message(c), /Identifiant attendu : terraA1B2C3\./);
  c.$('#nd-socle').value = Y;
  c.$('#nd-texte').value = '';
  await c.soumettre('#form-nouvelle-demande', 40);
  assert.match(message(c), /Écrire le message au client/);
  c.$('#nd-texte').value = 'Bonjour, votre socle signale une sonde muette.';
  await c.soumettre('#form-nouvelle-demande', 150);
  assert.ok(await jusqua(() => /Demande n°11 ouverte ; le client est prévenu/.test(message(c)), 2000));
  assert.equal(corps.nouvelle.socle, Y);
  assert.equal(c.$('#nd-socle').value, '');
  // Les réponses types : sans titre, refusée ; ajoutée ; modifiée ; suppression d'une disparue, refusée, faite.
  await c.bouton('reponses-types', {}, 150);
  c.$('#rt-titre').value = '';
  c.$('#rt-texte').value = 'Texte seul';
  await c.soumettre('#form-reponse', 40);
  assert.match(message(c), /Un titre et un texte/);
  c.$('#rt-titre').value = 'Relance';
  await c.soumettre('#form-reponse', 150);
  assert.ok(await jusqua(() => /Réponse type ajoutée/.test(message(c)), 2000));
  assert.deepEqual(corps.ajout, { titre: 'Relance', texte: 'Texte seul' });
  await c.bouton('reponse-editer', { 'data-id': '3' });
  assert.equal(c.$('#rt-id').value, '3');
  c.$('#rt-texte').value = 'Bonjour, merci !';
  await c.soumettre('#form-reponse', 150);
  assert.ok(await jusqua(() => /Réponse type modifiée/.test(message(c)), 2000));
  await c.bouton('reponse-supprimer', { 'data-id': '99' });
  await refuse(c, 'reponse-supprimer', { 'data-id': '3' });
  const sup = c.bouton('reponse-supprimer', { 'data-id': '3' }, 0);
  await c.confirmer(true);
  await sup;
  assert.ok(await jusqua(() => /Réponse type supprimée/.test(message(c)), 2000));
  assert.deepEqual(c.erreurs, []);
});

test('fiche d\'un compte : clé d\'accès non synchronisée et ancienne, retraits refusés ; refermée pendant sa relecture ; compte créé avec son mot de passe ; suivi arrêté ou effacé, refusé', async () => {
  const srv = await serveur();
  await srv.api('POST', '/api/admin/utilisateurs', { login: 'aide', motDePasse: 'mot-de-passe-aide' });
  const fr = frein();
  const c = await connectee(srv, { surcharges: {
    'GET /api/admin/utilisateurs/aide': fr.sur(async (corps, u) => {
      const r = await (await fetch(u.href.replace(/^http:\/\/[^/]+/, srv.base), { headers: { Authorization: `Bearer ${JETON}` } })).json();
      return rep(200, { ...r, clesAcces: [{ id: 'cle-2', nom: 'Ordinateur', cree: il(40 * 86400), vu: il(3600) }] });
    }) } });
  await c.ficheCompte('aide');
  assert.ok(await ouverte(c));
  assert.ok(await jusqua(() => /Ordinateur/.test(fiche(c)), 2000));
  assert.match(fiche(c), /Ordinateurcréée \d\d\/\d\d\/\d{4} \d\d:\d\d · utilisée il y a 1 h/);
  assert.doesNotMatch(fiche(c), /synchronisée/);
  await refuse(c, 'retirer-cle', { 'data-login': 'aide', 'data-cle': 'cle-2', 'data-nom': 'Ordinateur' });
  await refuse(c, 'basculer-admin', { 'data-login': 'aide', 'data-admin': '1' });
  assert.ok(!c.requetes.some(r => /cles\/cle-2|\/admin$/.test(r.cle) && !r.cle.startsWith('GET')));
  const rattacher = '#fiche [data-form="rattacher-socle"]';
  c.$(`${rattacher} input`).value = 'terra-mal';
  await c.soumettre(rattacher, 40);
  assert.match(message(c), /Identifiant attendu : terraA1B2C3\./);
  c.surcharges['POST /api/admin/utilisateurs/aide/socles'] = b => rep(200, { id: b.id });
  c.$(`${rattacher} input`).value = 'terraR1R1R1';
  await c.soumettre(rattacher, 150);
  assert.ok(await jusqua(() => message(c) === 'Socle rattaché.', 2000));
  await c.ficheCompte('aide');
  assert.ok(await jusqua(() => /Ordinateur/.test(fiche(c)), 2000));
  await refermeePendantRelecture(c, fr);
  // Un compte créé avec le mot de passe choisi : rien à montrer, un message.
  await c.cliquer('[data-onglet="comptes"]', 150);
  await c.bouton('nouveau-compte');
  c.$('#n-login').value = 'invite';
  c.$('#n-mdp').value = 'mot-de-passe-invite';
  await c.soumettre('#form-nouveau-compte', 200);
  assert.ok(await jusqua(() => /Compte in… créé\./.test(message(c)), 2000));
  assert.equal(c.$('#secret').open, false);
  // Arrêter ou effacer un suivi : refusé, rien ne part.
  await refuse(c, 'suivi-arreter', { 'data-id': 'terraZ1Z1Z1' });
  await refuse(c, 'suivi-effacer', { 'data-id': 'terraZ1Z1Z1' });
  assert.ok(!c.requetes.some(r => r.cle.startsWith('DELETE /api/admin/suivi/')));
  assert.deepEqual(c.erreurs, []);
});

test('tableau : la sauvegarde de la nuit (aucune, illisible, complète, copie ratée, essai réussi, en échec ou sauté, raison connue ou non)', async () => {
  const srv = await serveur();
  let sauvegarde = null;
  const tableau = async () => {
    const t = await (await fetch(`${srv.base}/api/admin/tableau`, { headers: { Authorization: `Bearer ${JETON}` } })).json();
    return rep(200, { ...t, sauvegarde });
  };
  const c = await connectee(srv, { surcharges: { 'GET /api/admin/tableau': tableau } });
  const infos = () => c.texte('#infos-serveur');
  assert.ok(await jusqua(() => /Sauvegarde de la nuitaucune vue par le serveur/.test(infos()), 2000));
  assert.ok(!/Restauration essayée/.test(infos()));
  const voir = async (s, attendu) => {
    sauvegarde = s;
    await c.C.actualiser();
    assert.ok(await jusqua(() => attendu.every(m => m.test(infos())), 2000), `${JSON.stringify(s)} — « ${infos()} »`);
  };
  await voir({ illisible: true }, [/bilan illisible \(etat-sauvegarde\.json\)/]);
  assert.ok(!/Restauration essayée/.test(infos()));
  const base = { t: new Date(Date.now() - 3 * 3600000).toISOString(), etat: { octets: 2048, fichiers: 12 }, jours: { archives: 3, octetsTotal: 1048576 } };
  const quand = new Date(Date.now() - 30 * 3600000).toISOString();
  await voir({ ...base, bucket: { nom: 'exotic-sauvegardes', copie: true }, essai: { t: quand, ok: true, fichiers: 400 } },
    [/état 2 Ko ; 3 archive\(s\) de jours, 1 Mo ; bucket exotic-sauvegardes : copiée/, /Restauration essayée.* : revenue entière \(400 fichiers\)/]);
  await voir({ ...base, bucket: { nom: 'exotic-sauvegardes', copie: false }, essai: { t: quand, ok: false, raison: 'ecarts' } },
    [/copie ratée/, /: échec \(des fichiers ne sont pas revenus\)/]);
  await voir({ ...base, bucket: null, essai: null }, [/Restauration essayéepas encore \(chaque dimanche\)/]);
  assert.ok(!/bucket/.test(infos()));
  await voir({ ...base, essai: { t: quand, ok: null, raison: 'place' } }, [/: sautée \(place insuffisante\)/]);
  await voir({ ...base, essai: { t: quand, ok: false, raison: 'disque arraché' } }, [/: échec \(disque arraché\)/]);
  await voir({ ...base, essai: { t: quand, ok: null, raison: null } }, [/: sautée \(raison inconnue\)/]);
});

test('jetons d\'API : aucun, nom manquant, créé sans fin ou pour 30 jours (montré une fois), usages comptés, durée refusée, retrait annulé puis fait', async () => {
  const srv = await serveur();
  const c = await connectee(srv);
  await c.cliquer('[data-onglet="appareils"]', 200);
  assert.ok(await jusqua(() => !c.$('#jetons-vide').hidden, 2000));
  await c.bouton('nouveau-jeton');
  assert.ok(!c.$('#form-nouveau-jeton').hidden);
  await c.soumettre('#form-nouveau-jeton');
  assert.match(c.texte('#message'), /À quoi sert ce jeton/);
  c.$('#n-jeton').value = 'Grafana';
  await c.soumettre('#form-nouveau-jeton', 200);
  assert.ok(await jusqua(() => c.$('#secret').open, 2000));
  const jeton = c.texte('#secret-valeur');
  assert.match(jeton, /^trl_[0-9a-f]{48}$/);
  assert.match(c.texte('#secret-titre'), /Jeton d'API « Grafana »/);
  await c.bouton('fermer-secret', {}, 200);
  assert.ok(await jusqua(() => /Grafana.*sans fin.*jamais/.test(c.texte('#corps-jetons')), 2000));
  assert.ok(c.$('#form-nouveau-jeton').hidden && c.$('#n-jeton').value === '');
  await c.bouton('nouveau-jeton');
  c.$('#n-jeton').value = 'Domotique';
  c.$('#n-jeton-jours').value = '30';
  await c.soumettre('#form-nouveau-jeton', 200);
  assert.ok(await jusqua(() => c.$('#secret').open, 2000));
  const jeton2 = c.texte('#secret-valeur');
  await c.bouton('fermer-secret', {}, 200);
  // Deux lectures avec le premier, une avec le second : le dernier usage et le nombre d'appels.
  const lire = j => fetch(`${srv.base}/api/admin/tableau`, { headers: { Authorization: `Bearer ${j}` } });
  await lire(jeton); await lire(jeton); await lire(jeton2);
  await c.cliquer('[data-onglet="tableau"]', 100);
  await c.cliquer('[data-onglet="appareils"]', 200);
  assert.ok(await jusqua(() => /\(2 appels\)/.test(c.texte('#corps-jetons')) && /\(1 appel\)/.test(c.texte('#corps-jetons')), 2000), c.texte('#corps-jetons'));
  assert.ok(c.$('#jetons-vide').hidden);
  // Une durée que le serveur refuse : l'erreur se dit.
  await c.bouton('nouveau-jeton');
  c.$('#n-jeton').value = 'Trop long';
  c.$('#n-jeton-jours').value = '5000';
  await c.soumettre('#form-nouveau-jeton', 200);
  assert.ok(await jusqua(() => /jours : de 1 à 3650/.test(c.texte('#message')), 2000));
  // Retirer : annulé, puis fait.
  await c.cliquer('#corps-jetons [data-action="retirer-jeton"][data-nom="Grafana"]', 60);
  await c.confirmer(false);
  assert.match(c.texte('#corps-jetons'), /Grafana/);
  await c.cliquer('#corps-jetons [data-action="retirer-jeton"][data-nom="Grafana"]', 60);
  await c.confirmer(true);
  assert.ok(await jusqua(() => /Jeton « Grafana » retiré/.test(c.texte('#message')) && !/Grafana/.test(c.texte('#corps-jetons')), 2000));
  assert.equal((await lire(jeton)).status, 403);
});
