'use strict';
/* La console d'administration : les fiches. Socle (santé, zones, câblage en
   direct, atelier, plantages, accès support, suivi, propriétaires, coffre,
   compte d'appareil, chronologie et ses lignes), demande (champs, échanges,
   notes, relance, accès et diagnostics, frise), compte (rôles, clés, sessions,
   actions) ; et les gestes qu'on y fait.
     node --test outils/recoins/console-*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { jusqua, rep, serveur, connectee } = require('./console-outils');

const il = s => new Date(Date.now() - s * 1000).toISOString();
const ouverte = c => jusqua(() => c.$('#fiche').open, 2000);
const fiche = c => c.texte('#fiche-corps');
// Le badge « toi » marque son propre compte (les badges se suivent sans espace dans le texte).
const badgeToi = c => { const f = c.$('#fiche-corps'); return !!f && [...f.querySelectorAll('.badge')].some(x => x.textContent === 'toi'); };

const SOCLE_RICHE = {
  id: 'terraX1X1X1', enLigne: true, vu: il(20), plantage: true, maj: { etape: 'retour arrière' },
  zones: [{ defaut: 'SONDE' }],
  sante: { version: '3.6.0', proto: 4, uptime: 93784, rssi: -61, heap: 171000, heapMin: 142000, reset: 'chien de garde', ip: '192.168.1.42', webProtege: false, signatureOta: true,
    majAuto: { actif: false, attente: 'cle-inconnue', disponible: '3.7.0' }, plantages: 3, anomalieCourant: 'surintensité', courantA: 2.456, tensionV: 12.08,
    plantage: 'tache loopTask PC 0x400d1234 cause 28 pile 0x400d1111 0x400d2222', avantRedemarrage: { etape: 'mqtt', marche: 3600, t: 1764700000, tasMin: 120000 } },
  etatsZones: [{ zone: 1, nom: 'Point chaud', temp: 31, consigne: 32, demande: 50, chauffe: '1', defaut: '1', defaut_libelle: 'CHAUFFE SANS EFFET' },
    { zone: 2, temp: -127, consigne: 26, chauffe: 0, defaut: '1', defaut_libelle: 'mystère' }],
  historique: { jours: 3, octets: 2048000 },
  atelier: { etat: 'pret', etape: 5, lot: 'Lot A', controles: { t: il(86400), par: 'noé' }, rodage: { verdict: { ok: true, t: il(7200), texte: 'Rodage sans incident.' } },
    sortie: { ok: true }, dossier: 12, echec: { etape: 3, texte: 'essai raté' }, derniere: { t: il(600), texte: 'Étiquette collée' }, lien: 'https://atelier.exemple.fr/#terraX1X1X1' },
  tendances: [{ gravite: 'normale', texte: 'dérive lente zone 1' }, { gravite: 'info', texte: 'chauffe longue' }],
  acces: { actif: true, jusqua: il(-3600), prolonge: true }, demandes: [{ n: 3, statut: 'en cours' }, { n: 2, statut: 'résolue' }],
  suivi: { depuis: il(86400) },
  proprietairesDetail: [{ login: 'noe@exemple.fr', type: 'email' }, { login: 'chef', type: 'motdepasse' }], proprietaires: ['noe@exemple.fr', 'chef'],
  coffre: { maj: il(3600), web: true, code: true, ap: true, garder: true }, appareil: { cree: il(86400 * 30), renouvele: il(86400) }
};
const SOCLE_NU = { id: 'terraX2X2X2', enLigne: false, vu: null, zones: [], etatsZones: [], proprietaires: [], proprietairesDetail: [], demandes: [{ n: 5, statut: 'résolue' }],
  acces: { actif: true, jusqua: il(-60) }, atelier: { etat: 'bizarre', etape: 9, rodage: { debut: il(3600) }, sortie: { ok: false, ecarts: 2 }, dossier: 0 },
  sante: { plantage: 'résumé sans forme connue', avantRedemarrage: { etape: '', marche: 60 } } };
const SOCLE_MOYEN = { id: 'terraX3X3X3', enLigne: false, vu: il(500), zones: [], proprietaires: [], proprietairesDetail: [], demandes: [],
  etatsZones: [{ zone: 2, temp: 22, defaut: 0, chauffe: 1 }], atelier: { etape: 2, rodage: {}, sortie: {}, controles: { t: il(100) } },
  sante: { avantRedemarrage: { etape: 'wifi', marche: 30, t: 1764700000 }, plantage: 'tache IDLE PC 0x400d0000 cause 99', majAuto: { actif: true, attente: 'a-jour' }, rssi: -70 } };
const CHRONO = [
  { t: il(10), source: 'support', type: 'message', qui: 'chef', details: { demande: 3, extrait: 'x'.repeat(200), longueur: 300 } },
  { t: il(20), source: 'support', type: 'note', qui: 'chef', details: { demande: 3, extrait: 'court', longueur: 5 } },
  { t: il(30), source: 'commande', type: 'commande', qui: 'chef', details: { action: 'zone', params: { z: 0, plage: { de: 1, a: 2 } }, qui: 'chef', signee: true, ok: false } },
  { t: il(40), source: 'commande', type: 'commande', details: { action: 'etat', sansReponse: true } },
  { t: il(50), source: 'commande', type: 'commande', details: { action: 'reset', ok: true } },
  { t: il(60), source: 'socle', type: 'coupure', details: { de: il(3600), a: il(1800), dureeS: 1800, cause: 'secteur' } },
  { t: il(70), source: 'socle', type: 'coupure', details: { dureeS: 60 } },
  { t: il(80), source: 'socle', type: 'redemarrage', details: { reset: 'chien de garde', pendant: 'mqtt', marcheAvantS: 7200, demarrage: il(80), version: '3.6.0', plantage: 'tache x' } },
  { t: il(90), source: 'socle', type: 'redemarrage', details: { reset: 'mise sous tension' } },
  { t: il(100), source: 'socle', type: 'plantage', details: { quand: il(100), etape: 'wifi', reset: 'panique', marcheS: 600, version: '3.6.0', resume: 'tache y' } },
  { t: il(110), source: 'socle', type: 'plantage', details: {} },
  { t: il(120), source: 'serveur', type: 'notification', details: { corps: 'Zone en défaut', urgent: true, envois: 2 } },
  { t: il(130), source: 'serveur', type: 'notification', details: { envois: 0 } },
  { t: il(140), source: 'serveur', type: 'rapatriement', details: { minutes: 30 } },
  { t: il(150), source: 'atelier', type: 'atelier.incident', details: { texte: 'redémarrage pendant le rodage', grave: true } },
  { t: il(160), source: 'atelier', type: 'atelier.journal', details: { texte: 'contrôles faits' } },
  { t: il(170), source: 'client', type: 'reglage', qui: 'noe@exemple.fr', details: { t: 1, type: 'x', zone: 1, consigne: 30 } },
  { t: il(180), source: 'inconnue', type: 'tout.nouveau', qui: 'serveur', details: { a: 1 } }
];

test('fiche d\'un socle : tout ce qu\'elle peut montrer (riche, presque vide, entre les deux) ; chronologie (lignes, filtres, recherche, pages, exports)', async () => {
  const srv = await serveur();
  let suite = 'curseur-2';
  const chrono = (corps, u) => {
    if (u.searchParams.get('format') === 'ndjson') return rep(200, '{"a":1}\n');
    if (u.searchParams.get('q') === 'rien') return rep(200, { elements: [], total: 0, suite: null });
    if (u.searchParams.get('avant')) return rep(200, { elements: [{ t: il(9000), source: 'socle', type: 'en ligne', details: {} }], total: 19, suite: null });
    return rep(200, { elements: CHRONO, total: 19, suite });
  };
  const c = await connectee(srv, { surcharges: {
    'GET /api/admin/socles/terraX1X1X1': () => rep(200, SOCLE_RICHE), 'GET /api/admin/socles/terraX2X2X2': () => rep(200, SOCLE_NU),
    'GET /api/admin/socles/terraX3X3X3': () => rep(200, SOCLE_MOYEN), 'GET /api/admin/socles/terraX1X1X1/chronologie': chrono,
    'GET /api/admin/socles/terraX2X2X2/chronologie': () => rep(500, {}), 'GET /api/admin/socles/terraX3X3X3/chronologie': () => rep(200, { elements: [], total: 0, suite: null }),
    'GET /api/admin/socles/terraX1X1X1/tout': () => rep(200, '{"tout":1}\n'),
    'GET /api/admin/socles/terraX1X1X1/plantages': () => rep(200, { plantages: [{ t: 1764700000, marche: 3600, etape: 'mqtt', reset: 'panique', resume: 'tache z', version: '3.6.0' }, { marche: 60 }], archives: 1 }) } });
  await c.ficheSocle('terraX1X1X1');
  assert.ok(await ouverte(c));
  assert.ok(await jusqua(() => /ligne\(s\) sur 19/.test(fiche(c)), 2000));
  const f = fiche(c);
  for (const t of ['retour arrière', 'plantage', 'sans mot de passe', 'signées exigées', 'coupées · cle-inconnue · 3.7.0 disponible', 'Point chaud', 'Zone 2', 'normal',
    '2,46 A · 12,1 V', 'anomalie : surintensité', 'en cause : bilame, tapis, mosfet', 'en cause : sonde, tapis', 'demande 50 %', '3 jour(s)', 'prêt à expédier', '5 — étiquette',
    'faits le', 'par noé', 'réussi le', 'conforme', 'Verdict du rodage : Rodage sans incident.', 'Échec à l\'étape 3 : essai raté', 'Dernière ligne du dossier', 'Ouvrir dans l\'Atelier',
    'Tendances (avant la panne)', 'dérive lente zone 1', 'Pendant : mqtt', 'mémoire libre 117 Ko au plus bas', 'loopTask', 'lecture à une adresse interdite', 'xtensa-esp32-elf-addr2line',
    'Plantages gardés par le socle (3)', '(prolongé)', 'Ouvrir la demande et les diagnostics', 'n°2 (résolue)', 'Ouvrir le suivi', 'compte par e-mail', 'compte à mot de passe',
    'prototype de l\'équipe', 'mot de passe changé le', 'Santé publiée par le socle']) assert.ok(f.includes(t), t);
  // Les lignes de la chronologie, chacune en une phrase.
  const lignes = c.texte('#fiche .liste-chrono');
  for (const t of ['…', 'zone (z 0, plage {"de":1,"a":2}) — par ch…, signée — refusée : refus', 'sans réponse du socle', '— acceptée', '— secteur', 'du ? au ?', 'pendant : mqtt',
    'après 2 h 0 min de marche', 'démarré le', 'firmware 3.6.0', 'coredump : tache x', 'pendant : wifi', 'coredump : tache y', 'le ?', '« Zone en défaut » (urgente) — 2 téléphone(s)',
    '«  » — aucun téléphone atteint', 'redémarrage pendant le rodage — grave', 'tout.nouveau']) assert.ok(lignes.includes(t), t);
  // Filtre par source, recherche sans résultat, page plus ancienne, exports.
  await c.cliquer('#fiche [data-source-chrono="socle"]', 120);
  assert.ok(c.requetes.some(r => /chronologie\?.*sources=socle/.test(r.url)));
  c.$('#chrono-q').value = 'rien';
  await c.soumettre('#fiche [data-form="chrono-chercher"]', 120);
  assert.match(c.texte('#fiche .liste-chrono'), /Rien ne correspond à « rien »/);
  c.$('#chrono-q').value = '';
  await c.soumettre('#fiche [data-form="chrono-chercher"]', 120);
  await c.bouton('chrono-plus');
  assert.ok(await jusqua(() => c.requetes.some(r => /avant=curseur-2/.test(r.url)), 1000));
  suite = null;
  await c.bouton('chrono-plus');
  await c.bouton('chrono-export', { 'data-id': 'terraX1X1X1' });
  await c.bouton('tout-exporter', { 'data-id': 'terraX1X1X1' }, 120);
  assert.ok(await jusqua(() => (c.telechargements.noms || []).some(n => /^socle-terraX1X1X1-tout-/.test(n)), 1000));
  assert.ok((c.telechargements.noms || []).some(n => /^chronologie-terraX1X1X1-/.test(n)));
  // Les plantages lus au socle ; une boîte disparue entre-temps : rien.
  await c.cliquer('#fiche [data-action="plantages-lire"]', 120);
  assert.match(fiche(c), /heure inconnue.*1 nouveau\(x\) plantage\(s\) archivé\(s\)/s);
  await c.bouton('plantages-lire', { 'data-id': 'terraX1X1X1' });
  // Imprimer : les sections repliées s'ouvrent le temps de l'impression, puis se referment.
  const det = c.$('#fiche details:not(.json-ligne)');
  det.open = false;
  await c.cliquer('#fiche [data-action="imprimer-fiche"]');
  assert.equal(c.w.impressions, 1);
  assert.ok(c.w.document.body.classList.contains('impression'));
  c.w.dispatchEvent(new c.w.Event('afterprint'));
  assert.ok(!c.w.document.body.classList.contains('impression'));
  assert.equal(det.open, false);
  // Le socle presque vide, puis l'entre-deux.
  await c.ficheSocle('terraX2X2X2');
  assert.ok(await jusqua(() => /terraX2X2X2/.test(c.texte('#fiche-titre')) && /Chronologie indisponible/.test(fiche(c)), 2000));
  for (const t of ['Aucun état de zone reçu', 'bizarre', '9 — ', 'en cours depuis le', '2 écart(s)', 'non faits', 'Pendant : inconnue', 'Résumé brut : résumé sans forme connue', 'Ouvrir une demande',
    'Pas suivi', 'Aucun : le socle n\'est rattaché', 'Rien au coffre', 'Aucun : ce socle se connecte ailleurs', 'hors ligne']) assert.ok(fiche(c).includes(t), t);
  await c.ficheSocle('terraX3X3X3');
  assert.ok(await jusqua(() => /Rien encore pour ce socle/.test(fiche(c)), 2000));
  for (const t of ['non fait', 'faits le', 'voir le code d\'exception Xtensa', 'Pile : —', 'activées · à jour', 'hors ligne depuis il y a 8 min', 'Wi-Fi -70 dBm']) assert.ok(fiche(c).includes(t), t);
});

test('fiche d\'une demande : riche (échanges, période, notes, relance due, accès et diagnostics, frise), sans socle ni client, socle jamais vu et tout en panne ; ses gestes', async () => {
  const srv = await serveur();
  const D7 = { n: 7, socle: 'terraX1X1X1', statut: 'en cours', gravite: 'urgente', responsable: 'chef', compte: 'noe@exemple.fr', cree: il(7200), socleEtat: { enLigne: true, zones: [] },
    messages: [{ de: 'client', t: il(7000), texte: 'Il fait froid.' }, { de: 'support', qui: 'chef', t: il(6000), texte: 'Je regarde.', periode: { de: 1764600000, a: 1764603600 } },
      { de: 'support', t: il(5000), texte: 'Message du serveur.' }],
    notes: [{ texte: 'sonde à changer', qui: 'chef', t: il(4000) }], relance: { due: true, quand: il(60), message: true, repondu: il(30), qui: 'chef', texte: 'relancer le client' } };
  const D8 = { n: 8, statut: 'nouvelle', gravite: 'faible', cree: il(100), messages: [], notes: [], relance: { due: false, quand: il(-7200), message: false, qui: 'chef' } };
  const D9 = { n: 9, socle: 'terraX2X2X2', statut: 'attente client', gravite: 'normale', cree: il(100), socleEtat: null, demandeAcces: il(600), messages: [], notes: [] };
  let commande = { ok: true, texte: 'bus relu : 2 sondes' };
  const c = await connectee(srv, { surcharges: {
    'GET /api/admin/support/demandes/7': () => rep(200, D7), 'GET /api/admin/support/demandes/8': () => rep(200, D8), 'GET /api/admin/support/demandes/9': () => rep(200, D9),
    'GET /api/admin/support/acces/terraX1X1X1': () => rep(200, { actif: true, jusqua: il(-3600), prolonge: true, copie: il(1800) }),
    'GET /api/admin/support/acces/terraX2X2X2': () => new TypeError('Failed to fetch'),
    'GET /api/admin/socles/terraX1X1X1/frise': () => rep(200, { frise: [{ t: il(100), source: 'client', type: 'reglage', details: {} }] }),
    'GET /api/admin/socles/terraX2X2X2/frise': () => rep(500, {}),
    'GET /api/admin/support/equipe': () => rep(200, { equipe: [{ login: 'chef' }, { login: 'aide' }] }),
    'GET /api/admin/support/demandes/7/variables': () => rep(200, { variables: { terrarium: 'Le vivarium', 'référence': '' } }),
    'POST /api/admin/support/acces/terraX1X1X1/commande': () => rep(200, commande),
    'POST /api/admin/support/acces/terraX1X1X1/copie': () => rep(200, { copie: il(0) }),
    'POST /api/admin/support/acces/terraX1X1X1/remettre': () => rep(200, {}),
    'POST /api/admin/support/acces/terraX1X1X1/prolonger': () => rep(200, { jusqua: il(-86400) }),
    'POST /api/admin/support/acces/terraX1X1X1/fermer': () => rep(200, {}),
    'DELETE /api/admin/support/demandes/7/relance': () => rep(200, {}),
    'POST /api/admin/support/demandes/9/demander-acces': () => rep(200, {}) } });
  await c.ficheDemande(7);
  assert.ok(await ouverte(c));
  assert.ok(await jusqua(() => /Diagnostics/.test(fiche(c)), 2000));
  for (const t of ['Demande n°7 — terraX1X1X1']) assert.ok(c.texte('#fiche-titre').includes(t), t);
  for (const t of ['Client : no…@exemple.fr', 'Support (ch…)', 'Voir la période sur la courbe', 'sonde à changer', 'à faire', 'message au client s\'il n\'a pas répondu', 'le client a répondu le',
    'relancer le client', 'C\'est fait, retirer', '(prolongé)', 'Copie des réglages du', 'Frise du socle']) assert.ok(fiche(c).includes(t), t);
  assert.deepEqual(c.$$('#dm-responsable option').map(o => o.value), ['', 'chef', 'aide']);
  // Une réponse type insérée : variables connues remplies, les autres gardées entre accolades ; ajoutée à un texte déjà tapé.
  const modele = c.$('#dm-modele');
  const choix = [...modele.options].find(o => /Accès ouvert/.test(o.textContent));
  c.$('#dm-reponse').value = 'Bonjour';
  modele.value = choix.value;
  modele.dispatchEvent(new c.w.Event('change', { bubbles: true }));
  assert.match(c.$('#dm-reponse').value, /^Bonjour\n\nMerci, l'accès est bien ouvert jusqu'au \{fin_accès\}\. Je regarde « Le vivarium »/);
  modele.value = '';
  modele.dispatchEvent(new c.w.Event('change', { bubbles: true }));
  // Raccourcis de relance.
  for (const k of ['h2', 'h48', 'demain']) { await c.bouton('relance-raccourci', { 'data-quand': k }); assert.match(c.$('#dm-rel-quand').value, /^\d{4}-\d\d-\d\dT\d\d:\d\d$/); }
  // Diagnostics : sans question, puis avec question refusée, puis acceptée mais refusée par le socle (avec ou sans raison).
  await c.bouton('acces-cmd', { 'data-socle': 'terraX1X1X1', 'data-i': '0' }, 150);
  assert.ok(await jusqua(() => /Dernier résultat : Relire le bus/.test(fiche(c)), 2000));
  assert.match(fiche(c), /bus relu : 2 sondes/);
  const essai = c.bouton('acces-cmd', { 'data-socle': 'terraX1X1X1', 'data-i': '5' }, 0);
  await c.confirmer(false);
  await essai;
  commande = { ok: false, erreur: 'zone en défaut' };
  const essai2 = c.bouton('acces-cmd', { 'data-socle': 'terraX1X1X1', 'data-i': '5' }, 0);
  await c.confirmer(true);
  await essai2;
  assert.ok(await jusqua(() => /Essai de chauffe zone 1 : zone en défaut/.test(c.texte('#message')), 2000));
  commande = { ok: false };
  await c.bouton('acces-cmd', { 'data-socle': 'terraX1X1X1', 'data-i': '1' }, 150);
  assert.ok(await jusqua(() => /État complet : refusé/.test(c.texte('#message')), 2000));
  commande = { ok: true, message: 'redémarrage demandé' };
  const r3 = c.bouton('acces-cmd', { 'data-socle': 'terraX1X1X1', 'data-i': '8' }, 0);
  await c.confirmer(true);
  await r3;
  // Copier, remettre (refusé puis accepté), prolonger, fermer l'accès (refusé puis accepté), retirer la relance.
  await c.bouton('copie', { 'data-socle': 'terraX1X1X1' }, 150);
  assert.ok(await jusqua(() => /Réglages copiés/.test(c.texte('#message')), 2000));
  const rem = c.bouton('remettre', { 'data-socle': 'terraX1X1X1' }, 0);
  await c.confirmer(false);
  await rem;
  const rem2 = c.bouton('remettre', { 'data-socle': 'terraX1X1X1' }, 0);
  await c.confirmer(true);
  await rem2;
  assert.ok(await jusqua(() => /Réglages remis comme à la copie/.test(c.texte('#message')), 2000));
  assert.ok(await jusqua(() => /Dernier résultat : Tout remettre/.test(fiche(c)) && /Réglages remis\./.test(fiche(c)), 2000));
  await c.bouton('prolonger', { 'data-socle': 'terraX1X1X1' }, 150);
  assert.ok(await jusqua(() => /Accès prolongé/.test(c.texte('#message')), 2000));
  // Mot de passe de la page locale : renoncé ; refusé par le socle (avec ou sans raison) ;
  // montré une fois, gardé au coffre ou non.
  const mdp = async (attendu, garde) => {
    const m = c.bouton('mdp-local', { 'data-socle': 'terraX1X1X1' }, 0);
    await c.confirmer(attendu !== null);
    if (garde !== undefined) {
      assert.ok(await jusqua(() => c.$('#secret').open, 2000));
      assert.equal(c.texte('#secret-valeur'), `${attendu}\n\nUtilisateur de la page locale : admin`);
      assert.match(c.texte('#secret-aide'), garde ? /Gardé aussi au coffre/ : /Le serveur ne le garde pas/);
      await c.bouton('fermer-secret');
    }
    await m;
  };
  await mdp(null);
  commande = { ok: false, erreur: 'action inconnue' };
  await mdp('');
  assert.ok(await jusqua(() => /Mot de passe de la page locale : action inconnue/.test(c.texte('#message')), 2000));
  commande = { ok: false };
  await mdp('');
  assert.ok(await jusqua(() => /Mot de passe de la page locale : refusé/.test(c.texte('#message')), 2000));
  commande = { ok: true, motDePasse: 'k7m2p9x4qa', utilisateur: 'admin', coffre: true };
  await mdp('k7m2p9x4qa', true);
  commande = { ok: true, motDePasse: 'h3n8r2w6tb', utilisateur: 'admin' };
  await mdp('h3n8r2w6tb', false);
  const fa = c.bouton('fermer-acces', { 'data-socle': 'terraX1X1X1' }, 0);
  await c.confirmer(false);
  await fa;
  const fa2 = c.bouton('fermer-acces', { 'data-socle': 'terraX1X1X1' }, 0);
  await c.confirmer(true);
  await fa2;
  assert.ok(await jusqua(() => /Accès fermé/.test(c.texte('#message')), 2000));
  await c.bouton('annuler-relance', { 'data-n': '7' }, 150);
  assert.ok(await jusqua(() => /Relance retirée/.test(c.texte('#message')), 2000));
  // La période d'un message : la fiche du socle s'ouvre sur ces dates.
  c.surcharges['GET /api/admin/socles/terraX1X1X1'] = () => rep(200, SOCLE_RICHE);
  c.surcharges['GET /api/admin/socles/terraX1X1X1/chronologie'] = () => rep(200, { elements: [], total: 0, suite: null });
  await c.cliquer('#fiche [data-action="periode-voir"]', 200);
  assert.ok(await jusqua(() => c.texte('#fiche-titre') === 'terraX1X1X1', 2000));
  // Sans socle ni client ; socle jamais vu, accès fermé mais demandé, tout ce qui l'accompagne en panne.
  await c.ficheDemande(8);
  assert.ok(await jusqua(() => c.texte('#fiche-titre') === 'Demande n°8', 2000));
  for (const t of ['Client : —', 'Aucun message.', 'prévue', 'rappel pour l\'équipe', 'Annuler la relance']) assert.ok(fiche(c).includes(t), t);
  assert.ok(!/Accès au socle|Frise du socle/.test(fiche(c)));
  assert.equal(c.$('#dm-rel-message').disabled, true);
  c.C.etat.equipe = null;
  for (const r of ['GET /api/admin/support/equipe', 'GET /api/admin/support/reponses', 'GET /api/admin/support/demandes/9/variables']) c.surcharges[r] = () => new TypeError('Failed to fetch');
  await c.ficheDemande(9);
  assert.ok(await jusqua(() => /Frise indisponible/.test(fiche(c)), 2000));
  for (const t of ['jamais vu', 'Accès demandé au propriétaire le', 'Redemander l\'accès']) assert.ok(fiche(c).includes(t), t);
  assert.ok(!c.$('#dm-modele'));
  await c.bouton('demander-acces', { 'data-n': '9' }, 150);
  assert.ok(await jusqua(() => /Demande d'accès envoyée/.test(c.texte('#message')), 2000));
  // Un changement de champ refusé : l'erreur, et la fiche relue.
  c.surcharges['POST /api/admin/support/demandes/9'] = () => rep(500, { erreur: 'statut inconnu' });
  const st = c.$('#dm-statut');
  st.value = 'résolue';
  st.dispatchEvent(new c.w.Event('change', { bubbles: true }));
  assert.ok(await jusqua(() => /statut inconnu/.test(c.texte('#message')), 2000));
  // « Ouvrir une demande » depuis une fiche ouverte : elle se ferme, le formulaire se remplit (sans texte, ou avec celui de l'alerte).
  await c.bouton('ouvrir-demande', { 'data-socle': 'terraX1X1X1' }, 150);
  assert.equal(c.$('#fiche').open, false);
  assert.equal(c.$('#nd-gravite').value, 'normale');
  assert.equal(c.$('#nd-texte').value, '');
  await c.bouton('ouvrir-demande', { 'data-socle': 'terraX1X1X1', 'data-gravite': 'urgente', 'data-texte': 'zone 1 en défaut' }, 150);
  assert.match(c.$('#nd-texte').value, /Votre socle terraX1X1X1 nous signale : zone 1 en défaut\./);
});

test('fiche d\'un compte : la sienne (administrateur, sessions), un support-atelier, un compte par e-mail sans rien ; gestes sur les comptes, comptes d\'appareil, rapports, secret', async () => {
  const srv = await serveur();
  await srv.api('POST', '/api/admin/utilisateurs', { login: 'chef', motDePasse: 'mot-de-passe-chef', admin: true });
  await srv.api('POST', '/api/admin/utilisateurs', { login: 'aide', motDePasse: 'mot-de-passe-aide' });
  srv.s.comptes.definirSupport('aide', true);
  srv.s.comptes.definirAtelier('aide', true);
  srv.s.comptes.obtenirParEmail('noe@exemple.fr');
  await srv.api('POST', '/api/admin/appareils', { id: 'terraA1B2C3' });
  const s = await srv.api('POST', '/api/session', { login: 'chef', motDePasse: 'mot-de-passe-chef' }, null);
  const c = await connectee(srv, { session: { jeton: s.jeton, type: 'compte', qui: 'chef' } });
  // La sienne : pas de retrait de ses droits, pas d'effacement, « Fermer toutes mes sessions ».
  await c.ficheCompte('chef');
  assert.ok(await ouverte(c));
  assert.ok(await jusqua(() => badgeToi(c), 2000));
  assert.match(fiche(c), /Fermer toutes mes sessions \(dont celle-ci\)/);
  assert.ok(!c.$('#fiche [data-action="basculer-admin"]') && !c.$('#fiche [data-action="supprimer-compte"]'));
  // Un compte support et atelier, avec une clé d'accès (fiche du serveur, complétée) ; sans journal.
  c.surcharges['GET /api/admin/utilisateurs/aide'] = async (corps, u) => {
    const r = await (await fetch(u.href.replace(/^http:\/\/[^/]+/, srv.base), { headers: { Authorization: `Bearer ${s.jeton}` } })).json();
    return rep(200, { ...r, clesAcces: [{ id: 'cle-1', nom: 'Téléphone', cree: il(86400), vu: il(60), synchronisee: true }], journal: [] });
  };
  c.surcharges['DELETE /api/admin/utilisateurs/aide/cles/cle-1'] = () => rep(200, {});
  await c.ficheCompte('aide');
  assert.ok(await jusqua(() => /Retirer le rôle support/.test(fiche(c)), 2000));
  for (const t of ['support', 'atelier', 'Téléphone', 'synchronisée', 'Retirer le rôle atelier', 'Réinitialiser le mot de passe', 'Rien au journal pour ce compte.']) assert.ok(fiche(c).includes(t), t);
  const cle = c.bouton('retirer-cle', { 'data-login': 'aide', 'data-cle': 'cle-1', 'data-nom': 'Téléphone' }, 0);
  await c.confirmer(true);
  await cle;
  assert.ok(await jusqua(() => /Clé d'accès retirée/.test(c.texte('#message')), 2000));
  await c.bouton('basculer-support', { 'data-login': 'aide', 'data-support': '0' }, 150);
  assert.ok(await jusqua(() => /Rôle support retiré/.test(c.texte('#message')), 2000));
  await c.bouton('basculer-support', { 'data-login': 'aide', 'data-support': '1' }, 150);
  assert.ok(await jusqua(() => /Rôle support donné/.test(c.texte('#message')), 2000));
  await c.bouton('basculer-atelier', { 'data-login': 'aide', 'data-atelier': '0' }, 150);
  assert.ok(await jusqua(() => /Rôle atelier retiré/.test(c.texte('#message')), 2000));
  const at = c.bouton('basculer-atelier', { 'data-login': 'aide', 'data-atelier': '1' }, 0);
  await c.confirmer(false);
  await at;
  const at2 = c.bouton('basculer-atelier', { 'data-login': 'aide', 'data-atelier': '1' }, 0);
  await c.confirmer(true);
  await at2;
  assert.ok(await jusqua(() => /Rôle atelier donné/.test(c.texte('#message')), 2000));
  const ad = c.bouton('basculer-admin', { 'data-login': 'aide', 'data-admin': '1' }, 0);
  await c.confirmer(true);
  await ad;
  const ad2 = c.bouton('basculer-admin', { 'data-login': 'aide', 'data-admin': '0' }, 0);
  await c.confirmer(true);
  await ad2;
  assert.ok(await jusqua(() => /Droits retirés/.test(c.texte('#message')), 2000));
  const ri = c.bouton('reinitialiser', { 'data-login': 'aide' }, 0);
  await c.confirmer(false);
  await ri;
  const fs_ = c.bouton('fermer-sessions', { 'data-login': 'aide' }, 0);
  await c.confirmer(false);
  await fs_;
  const fs2 = c.bouton('fermer-sessions', { 'data-login': 'aide' }, 0);
  await c.confirmer(true);
  await fs2;
  assert.ok(await jusqua(() => /session\(s\) fermée\(s\)/.test(c.texte('#message')), 2000));
  // Un compte par e-mail : effacement refusé, puis accepté (historiques effacés comptés).
  await c.ficheCompte('noe@exemple.fr');
  assert.ok(await jusqua(() => /compte par e-mail/.test(fiche(c)), 2000));
  const sup = c.bouton('supprimer-compte', { 'data-login': 'noe@exemple.fr' }, 0);
  await c.confirmer(false);
  await sup;
  c.surcharges['DELETE /api/admin/utilisateurs/noe%40exemple.fr'] = () => rep(200, { historiquesEffaces: 2 });
  const sup2 = c.bouton('supprimer-compte', { 'data-login': 'noe@exemple.fr' }, 0);
  await c.confirmer(true);
  await sup2;
  assert.ok(await jusqua(() => /Compte effacé \(2 historique\(s\) de socle effacé\(s\)\)/.test(c.texte('#message')), 2000));
  // Comptes d'appareil : nouveau mot de passe (refusé puis accepté, montré une fois), retrait refusé, création.
  await c.cliquer('[data-onglet="appareils"]', 150);
  const rn = c.bouton('renouveler-appareil', { 'data-id': 'terraA1B2C3' }, 0);
  await c.confirmer(false);
  await rn;
  const rn2 = c.bouton('renouveler-appareil', { 'data-id': 'terraA1B2C3' }, 0);
  await c.confirmer(true);
  assert.ok(await jusqua(() => c.$('#secret').open, 2000));
  assert.match(c.texte('#secret-valeur'), /Sur la console du socle :\nmqtt localhost \d+ terraA1B2C3 /);
  // Copier le mot de passe : accepté, puis refusé par le navigateur.
  await c.bouton('copier-secret');
  assert.equal(c.copies.length, 1);
  assert.doesNotMatch(c.copies[0], /\n/);
  c.w.navigator.clipboard.writeText = async () => { throw new Error('refusé'); };
  await c.bouton('copier-secret');
  assert.match(c.texte('#message'), /Copie refusée par le navigateur/);
  await c.bouton('fermer-secret');
  await rn2;
  const ra = c.bouton('retirer-appareil', { 'data-id': 'terraA1B2C3' }, 0);
  await c.confirmer(false);
  await ra;
  const cr = c.bouton('creer-appareil', { 'data-id': 'terraB4B4B4' }, 0);
  assert.ok(await jusqua(() => c.$('#secret').open, 2000));
  c.$('#secret').close();
  await cr;
  // Rapports : lecture d'un rapport que la liste ne connaît pas, téléchargement, suppression sans lecture, refusée, fermeture.
  c.surcharges['GET /api/admin/rapports/inconnu.txt'] = () => rep(200, 'Rapport de diagnostic\n');
  await c.bouton('lire-rapport', { 'data-nom': 'inconnu.txt' }, 150);
  assert.ok(await jusqua(() => c.$('#lecture').open, 2000));
  assert.equal(c.texte('#lecture-titre'), 'Rapport du inconnu.txt');
  await c.bouton('telecharger-lecture');
  assert.ok((c.telechargements.noms || []).includes('inconnu.txt'));
  const sl = c.bouton('supprimer-lecture', {}, 0);
  await c.confirmer(false);
  await sl;
  await c.bouton('fermer-lecture');
  assert.equal(c.$('#lecture').open, false);
  await c.bouton('supprimer-lecture');
  await c.bouton('telecharger-lecture');
  // Fermer toutes ses propres sessions : la console se referme.
  await c.ficheCompte('chef');
  assert.ok(await jusqua(() => badgeToi(c), 2000));
  const moi = c.bouton('fermer-sessions', { 'data-login': 'chef' }, 0);
  await c.confirmer(true);
  await moi;
  assert.ok(await jusqua(() => /Tes sessions ont été fermées/.test(c.texte('#connexion-erreur')), 2000));
});
