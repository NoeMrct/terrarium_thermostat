'use strict';
/* La console d'administration : le suivi complet d'un socle. La liste (tous
   ses états), la page du socle suivi (tête, conseil, valeurs du moment,
   courbes et survol, aujourd'hui, bilan, fil), le flux en direct (blocs vides
   ou illisibles, entrées de chaque sorte, coupure et reprise), les réponses
   qui arrivent pour un autre socle, et les gestes (pause, relevé rapproché,
   exports, fermeture).
     node --test outils/recoins/console-*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { ReadableStream } = require('node:stream/web');
const { attendre, jusqua, rep, serveur, connectee } = require('./console-outils');

const il = s => new Date(Date.now() - s * 1000).toISOString();
const ms = s => Date.now() - s * 1000;
const sec = s => Math.floor(Date.now() / 1000) - s;
// Le flux du serveur (text/event-stream), tenu par le test : pousser(bloc), fermer().
function fluxTenu() {
  const enc = new TextEncoder();
  let ctrl = null;
  const r = new Response(new ReadableStream({ start(c) { ctrl = c; } }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  return { reponse: r, pousser: t => ctrl.enqueue(enc.encode(t)), fermer: () => ctrl.close() };
}
const bloc = (d, ev) => `${ev ? `event: ${ev}\n` : ''}data: ${JSON.stringify(d)}\n\n`;

const LISTE = [
  { id: 'terraS1S1S1', presence: 'en ligne', vu: il(5), releve: true, periode: 5, depuis: il(86400), source: 'socle', jours: 2, octets: 4096, note: 'prototype n°1' },
  { id: 'terraS2S2S2', presence: 'hors ligne', vu: il(600), releve: false, depuis: il(3600), par: 'chef', jours: 1 },
  { id: 'terraS3S3S3', arrete: true, jours: 0, octets: 0 },
  { id: 'terraS4S4S4', vu: null, depuis: il(60), jours: 0 }
];
const DIRECT = {
  id: 'terraS1S1S1', presence: 'en ligne', vu: ms(5), depuis: il(86400), source: 'socle', note: 'prototype n°1',
  sante: { suivi: { periode: 5, jusqua: sec(-86400) }, rssi: -60, heap: 150000, blocMax: 90000, heapMin: 120000, cpt: { boucleMaxMs: 42, wifiReco: 1, mqttReco: 2, sondes: [0, 3] },
    version: '3.6.0', proto: 4, reset: 'chien de garde', uptime: 7200, plantage: 'tache loopTask PC 0x400d1234 cause 28' },
  releve: { zones: [{ temp: 31.2, consigne: 32, defaut: '', chauffe: 1, demande: 60, charge: 55, brute: 31.25, integrale: 0.5, biais: 0.01 },
    { temp: 25, consigne: 26, defaut: 'SONDE', chauffe: 0, demande: 0, charge: 0, brute: 0, integrale: 0, biais: 0 }], rssi: -58, heap: 151000, blocMax: 91000, boucleMs: 30, courantA: 1.5, tensionV: 12.1, up: 7300 },
  etats: [{ nom: 'Point chaud', temp: 31, consigne: 32, derive: true, trop_chaud: 1, jour: 32, nuit: 26, demande: 60, charge: 55 }],
  aujourdhui: { zones: [{ temp: { n: 10, min: 29.5, max: 32.4, somme: 310 }, bande05Ms: 3600000, bande1Ms: 7000000, stableMs: 7200000, depassementMax: 0.4, manqueMax: 0.6, ambianteMs: 5400000, ambianteMax: 1.2, puissanceMs: 600000, puissanceMax: 0.8,
    chauffeMs: 3600000, dureeMs: 7200000, defauts: [{ t: ms(100) }] }, { temp: { n: 0 }, defauts: [] }],
  enLigneMs: 7000000, horsLigneMs: 200000, deconnexions: 1, redemarrages: [{}], compteurs: { wifiReco: 1, mqttReco: 2, lecturesInvalides: [0, 3] }, boucleMaxMs: 42, heapMin: 120000,
  alertes: [{}], commandes: { total: 4, refusees: 2 }, messages: { zone1: 10, suivi: 5 }, octets: 4096 } };
const pts = (n, pas, f) => Array.from({ length: n }, (_, i) => f(sec((n - i) * pas), i));
const SERIE = { pasS: 5, points: [
  [sec(7200), 30, 32, 100, 50, 25, 26, 0, 0, -60, 150000],             // plus vieux que la fenêtre d'une heure
  ...pts(30, 60, (t, i) => [t, 30 + i / 10, 32, i % 3 ? 100 : 0, 50, i === 5 ? null : 25 + i / 20, 26, i % 2 ? 50 : 0, 0, -60 - (i % 5), 150000 - i * 100]),
  [sec(30), null, null, null, null, null, null, null, null, null, null]] };
const BILAN = { verdict: 'à revoir', jours: 3, de: '2026-11-30', a: '2026-12-02', echecs: 2,
  controles: [{ libelle: 'Tenue', valeur: 96.5, unite: '%', seuil: '≥ 90 %', ok: true, detail: 'bien' }, { libelle: 'Dépassement', valeur: 2.1, seuil: '≤ 1,5', ok: false },
    { libelle: 'Signal', valeur: null, seuil: '—' }, { libelle: 'Couverture', valeur: 10, unite: '%', seuil: '≥ 90 %' }],
  redemarrages: [{ t: ms(3600), raison: 'chien de garde', version: '3.6.0', marcheS: 7200 }, { t: ms(1800), marcheS: 60 }],
  zones: [{ zone: 1, defauts: [{ t: ms(900), libelle: 'SONDE', fin: ms(600) }, { t: ms(300), libelle: 'SONDE' }] }, { zone: 2, defauts: [] }],
  alertes: [{ t: ms(200), texte: 'zone trop chaude', zone: 1 }, { t: ms(100), genre: 'derive' }],
  maj: [{ t: ms(50), etape: 'validée', version: '3.6.0', detail: 'ok' }, { t: ms(40), etape: 'echec' }] };
const JOURS = [{ jour: '2026-12-01', enLigneMs: 80000000, horsLigneMs: 6400000, zones: [{ bande05Ms: 1, stableMs: 2, chauffeMs: 1, dureeMs: 4, defauts: [{}] }, { bande05Ms: 0, stableMs: 0, chauffeMs: 0, dureeMs: 0 }],
  redemarrages: [{}], alertes: [{}], messages: { a: 3 } }, { jour: '2026-12-02', zones: [] }];
const ENTREES = [
  { t: ms(10), type: 'commande', de: 'chef', signee: true, v: { req: 'r1', ts: 1, action: 'zone', z: 0, consigne: 'x'.repeat(200) } },
  { t: ms(11), type: 'commande', de: 'serveur', v: 'pas un objet' },
  { t: ms(12), type: 'serveur', evenement: 'notification', corps: 'Zone en défaut', envois: 0 },
  { t: ms(13), type: 'serveur', evenement: 'notification', envois: 2 },
  { t: ms(14), type: 'serveur', evenement: 'erreur de liaison', message: 'mot de passe refusé' },
  { t: ms(15), type: 'serveur', evenement: 'inconnu' },
  { t: ms(16), type: 'socle', sujet: 'journal', v: { m: 'wifi : reconnecté' } },
  { t: ms(17), type: 'socle', sujet: 'journal', v: 'ligne brute' },
  { t: ms(18), type: 'socle', sujet: 'alerte', v: { type: 'derive' } },
  { t: ms(19), type: 'socle', sujet: 'alerte', v: {} },
  { t: ms(20), type: 'socle', sujet: 'alerte', v: 'alerte brute' },
  { t: ms(21), type: 'socle', sujet: 'statut', v: 'en ligne' },
  { t: ms(22), type: 'socle', sujet: 'reponse', v: { ok: false, message: 'refus' } },
  { t: ms(23), type: 'socle', sujet: 'reponse', v: { ok: false, erreur: 'zone en défaut' } },
  { t: ms(24), type: 'socle', sujet: 'reponse', v: { ok: true } },
  { t: ms(25), type: 'socle', sujet: 'reponse', v: 'brut' },
  { t: ms(26), type: 'socle', sujet: 'sante', v: { rssi: -60, uptime: 60 } },
  { t: ms(27), type: 'socle', sujet: 'sante', v: 'brut' },
  { t: ms(28), type: 'socle', sujet: 'maj', v: { etape: 'téléchargement', pct: 40, detail: '1 Mo' } },
  { t: ms(29), type: 'socle', sujet: 'maj', v: { etat: 'validée' } },
  { t: ms(30), type: 'socle', sujet: 'maj', v: {} },
  { t: ms(31), type: 'socle', sujet: 'maj', v: 'brut' },
  { t: ms(32), type: 'socle', sujet: 'suivi', v: { zones: [{ temp: 30, consigne: 31, demande: 40, chauffe: 1, defaut: 'SONDE' }, { temp: 25, consigne: 26, demande: 0, chauffe: 0 }] } },
  { t: ms(33), type: 'socle', sujet: 'zone1/etat', v: { temp: 30, consigne: 31, chauffe: '1', demande: 40, defaut: '1', defaut_libelle: 'SONDE' } },
  { t: ms(34), type: 'socle', sujet: 'zone2/etat', v: { temp: 25, consigne: 26, chauffe: '0', demande: 0, defaut: '1' } },
  { t: ms(35), type: 'socle', sujet: 'zone2/etat', v: 'brut' },
  { t: ms(36), type: 'socle', sujet: 'rapport', v: 'r'.repeat(300) },
  { t: ms(37), type: 'socle', sujet: 'inconnu', v: 7 },
  { t: ms(86400 * 2), type: 'socle', v: 7 }
];

test('suivi : la liste, la page riche (tête, conseil, valeurs, courbes et survol, aujourd\'hui, bilan, fil de chaque sorte), filtres et périodes, pause, gestes, exports', async () => {
  const srv = await serveur();
  let bilan = BILAN;
  let flux = fluxTenu();
  const flux1 = flux;
  let exportEntetes = { 'Content-Disposition': 'attachment; filename="suivi-terraS1S1S1-tout.json"' };
  const c = await connectee(srv, { avant: w => { const st = w.setTimeout.bind(w); w.setTimeout = (f, d, ...x) => st(f, [2000, 4000, 8000, 16000, 30000].includes(d) ? 30 : d, ...x); },
    surcharges: {
      'GET /api/admin/suivi': () => rep(200, { socles: LISTE }), 'GET /api/admin/suivi/terraS1S1S1': () => rep(200, DIRECT),
      'GET /api/admin/socles/terraS1S1S1': () => rep(200, { id: 'terraS1S1S1', acces: { actif: true }, zones: [], etatsZones: [], proprietaires: [], proprietairesDetail: [], demandes: [] }),
      'GET /api/admin/socles/terraS1S1S1/chronologie': () => rep(200, { elements: [], total: 0, suite: null }),
      'GET /api/admin/suivi/terraS1S1S1/serie': () => rep(200, SERIE), 'GET /api/admin/suivi/terraS1S1S1/bilan': () => rep(200, bilan),
      'GET /api/admin/suivi/terraS1S1S1/jours': () => rep(200, { jours: JOURS }), 'GET /api/admin/suivi/terraS1S1S1/entrees': () => rep(200, { entrees: [...ENTREES] }),
      'GET /api/admin/suivi/terraS1S1S1/flux': () => flux.reponse,
      'GET /api/admin/suivi/terraS1S1S1/export': () => rep(200, '{"entrees":[]}', exportEntetes),
      'POST /api/admin/support/acces/terraS1S1S1/commande': () => rep(200, { ok: true }) } });
  await c.cliquer('[data-onglet="suivi"]', 150);
  const liste = c.texte('#corps-suivi');
  for (const t of ['en ligne', 'hors ligne', 'suivi arrêté', 'pas encore vu', 'toutes les 5 s', 'états seulement', 'par le socle', '· ch…', '4 Ko', '0 o', 'prototype n°1']) assert.ok(liste.includes(t), t);
  await c.cliquer('[data-suivi="terraS1S1S1"]', 300);
  assert.ok(await jusqua(() => !c.$('#suivi-detail').hidden && /Le bilan seul/.test(c.texte('#suivi-detail')), 2000));
  const d = () => c.texte('#suivi-detail');
  assert.ok(await jusqua(() => /direct/.test(c.texte('#sv-tete')), 2000));
  for (const t of ['Le socle envoie un relevé complet toutes les 5 s', 'Lancé le', 'par le socle lui-même', '— prototype n°1', 'Point chaud', 'dérive', 'trop chaud', 'SONDE', '31,20 °C',
    '(−0,80)', 'mesure brute', 'biais appris', 'jour / nuit', '1,50 A · 12,1 V', '30 ms', '3.6.0 · p4', '1 · 2', '0 · 3', 'plantage relevé', 'Tenue de la consigne']) assert.ok(d().includes(t), t);
  // Aujourd'hui, bilan, jours, fil.
  for (const t of ['29,5°', '+0,40°', '−0,60°', '1,5 h (+1,20°)', '10 min (−0,80°)', 'Tapis à fond', 'Zone 1 à ±0,5 °C', '20 Wh', '4 (2 refusées)', 'Verdict : à revoir', '3 jours de données', '2 contrôles hors seuil', 'pour information', 'hors seuil',
    'pas assez de données', 'Redémarrages (2)', 'raison inconnue', 'Défauts de zone (2)', 'en cours', 'Alertes du socle (2)', 'derive', 'Mises à jour (2)', 'Jour par jour (2)']) assert.ok(d().includes(t), t);
  const fil = () => c.texte('#sv-fil');
  for (const t of ['commande de ch… (signée) : zone', '…', 'commande de serveur : ?', 'notification au propriétaire : Zone en défaut (aucun téléphone atteint)', 'notification au propriétaire : ',
    'erreur de liaison : mot de passe refusé', 'inconnu', 'wifi : reconnecté', 'ligne brute', 'derive', 'alerte brute', 'statut : en ligne', 'réponse refusée :  — refus', 'réponse refusée : zone en défaut',
    'réponse : ok', 'mise à jour : téléchargement 40 % — 1 Mo', 'mise à jour : validée', 'mise à jour : ', 'rapport : rrr', 'inconnu']) assert.ok(fil().includes(t), t);
  // Filtres du fil et périodes (courbes, bilan) ; une ligne dépliée le reste.
  for (const f of ['mesures', 'tout', 'journal', 'alertes', 'commandes', 'liaison', 'evenements']) {
    await c.cliquer(`[data-fil-suivi="${f}"]`, 120);
    if (f === 'tout') {
      for (const t of ['santé :  · -60 dBm · 0 Ko libres', 'santé', 'relevé : z1 30,00° pour 31,00° (40 %, chauffe, SONDE) · z2 25,00° pour 26,00° (0 %)', 'zone 1 : 30,0° pour 31,0° · chauffe · demande 40 % · SONDE',
        'zone 2 : 25,0° pour 26,0° · au repos · demande 0 % · défaut', 'zone2/etat : brut']) assert.ok(fil().includes(t), t);
      const det = c.$('#sv-fil details'); det.open = true; await c.cliquer('[data-fil-suivi="tout"]', 120); assert.ok(c.$('#sv-fil details[open]'));
    }
  }
  for (const p of ['24h', '7j', '30j', '15m', '1h']) await c.cliquer(`[data-periode-suivi="${p}"]`, 150);
  for (const b of ['24h', '7j', 'tout', '30j']) await c.cliquer(`[data-bilan-suivi="${b}"]`, 120);
  // Des listes plus longues que ce qui se montre : combien en tout, les 100 plus récents ci-dessous (alertes : le serveur en garde 200).
  const beaucoup = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  bilan = { ...BILAN, redemarrages: beaucoup(150, i => ({ t: ms(9000 - i), marcheS: 60 })), alertes: beaucoup(200, i => ({ t: ms(8000 - i), genre: 'derive' })), alertesTotal: 450 };
  await c.cliquer('[data-bilan-suivi="7j"]', 150);
  assert.ok(await jusqua(() => /Redémarrages \(150 — les 100 plus récents ci-dessous\)/.test(d()) && /Alertes du socle \(450 — les 100 plus récents ci-dessous\)/.test(d()), 2000));
  bilan = BILAN;
  await c.cliquer('[data-bilan-suivi="30j"]', 150);
  // Le survol des courbes, à la souris puis au clavier.
  const zone = c.$('#sv-courbe');
  zone.querySelector('svg').getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 300, right: 960, bottom: 300 });
  zone.dispatchEvent(new c.w.MouseEvent('pointermove', { clientX: 500, clientY: 100, bubbles: true }));
  zone.dispatchEvent(new c.w.MouseEvent('pointerleave', { bubbles: true }));
  for (const k of ['ArrowRight', 'ArrowLeft', 'PageUp', 'Home', 'End', 'a']) zone.dispatchEvent(new c.w.KeyboardEvent('keydown', { key: k, bubbles: true }));
  assert.equal(zone.querySelector('.bulle-graphe').hidden, false);
  zone.dispatchEvent(new c.w.FocusEvent('blur'));
  assert.equal(zone.querySelector('.bulle-graphe').hidden, true);
  zone.dispatchEvent(new c.w.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  zone.dispatchEvent(new c.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  // Le flux : blocs vides ou illisibles, nouveau direct, entrées de chaque sorte ; pause ; fil trop long.
  flux.pousser(': rien\n\n');
  flux.pousser('data: {illisible\n\n');
  flux.pousser(bloc({ ...DIRECT, sante: { ...DIRECT.sante, suivi: { periode: 5 } }, releve: null, etats: undefined }, 'direct'));
  flux.pousser(bloc({ t: Date.now(), type: 'socle', sujet: 'statut', v: 'hors ligne' }));
  // L'en-tête se redessine à son rythme : on attend qu'il le dise avant la suite du flux.
  assert.ok(await jusqua(() => /hors ligne/.test(c.texte('#sv-tete')), 2000), c.texte('#sv-tete'));
  flux.pousser(bloc({ t: Date.now(), type: 'socle', sujet: 'statut', v: 'reconnexion' }));
  flux.pousser(bloc({ t: Date.now(), type: 'socle', sujet: 'sante', v: { rssi: 3, heap: 150000, suivi: { periode: 5 } } }));
  flux.pousser(bloc({ t: Date.now(), type: 'socle', sujet: 'suivi', v: { zones: [{ temp: 30, consigne: 31, chauffe: 1, demande: 40 }], rssi: -55, heap: 150000 } }));
  flux.pousser(bloc({ t: Date.now(), type: 'socle', sujet: 'zone1/etat', v: { temp: 0, consigne: 31, defaut: '1', chauffe: 0 } }));
  flux.pousser(bloc({ t: Date.now(), type: 'socle', sujet: 'zone2/etat', v: { temp: 24, consigne: 26, defaut: '0', chauffe: 1 } }));
  flux.pousser(bloc({ t: Date.now(), type: 'socle', sujet: 'rapport', v: 'texte' }));
  flux.pousser(bloc({ t: Date.now(), type: 'serveur', evenement: 'deconnexion' }));
  flux.pousser(bloc({ t: Date.now(), type: 'serveur', evenement: 'connexion' }));
  flux.pousser(bloc({ t: Date.now(), type: 'serveur', evenement: 'silence' }));
  assert.ok(await jusqua(() => /le socle ne répond plus/.test(fil()), 2000));
  assert.ok(await jusqua(() => !/jusqu'au/.test(c.texte('#sv-conseil')) && /toutes les 5 s\./.test(c.texte('#sv-conseil')), 2000));
  // Deux relevés à moins d'une seconde : la courbe ne se redessine qu'une fois par seconde
  // (le second attend son tour), quel que soit le rythme de la machine qui fait tourner le test.
  const releve = temp => bloc({ t: Date.now(), type: 'socle', sujet: 'suivi', v: { zones: [{ temp, consigne: 31, chauffe: 1, demande: 40 }], rssi: -55, heap: 150000 } });
  flux.pousser(releve(30.1));
  await attendre(60);
  flux.pousser(releve(30.2));
  await attendre(1100);
  await c.bouton('suivi-pause', {}, 60);
  flux.pousser(bloc({ t: Date.now(), type: 'socle', sujet: 'journal', v: { m: 'pendant la pause' } }));
  await attendre(150);
  assert.ok(!/pendant la pause/.test(fil()));
  await c.bouton('suivi-pause', {}, 100);
  c.C.etat.suivi.fil = Array.from({ length: 600 }, (_, i) => ({ t: ms(1000 + i), type: 'socle', sujet: 'journal', v: { m: `ligne ${i}` } }));
  flux.pousser(bloc({ t: Date.now(), type: 'socle', sujet: 'journal', v: { m: 'six cent unième' } }));
  assert.ok(await jusqua(() => c.C.etat.suivi.fil.length === 600 && /six cent unième/.test(fil()), 2000));
  // Une entrée sans direct connu : ignorée.
  const direct = c.C.etat.suivi.direct;
  c.C.etat.suivi.direct = null;
  flux.pousser(bloc({ t: Date.now(), type: 'socle', sujet: 'journal', v: { m: 'sans direct' } }));
  await attendre(100);
  c.C.etat.suivi.direct = direct;
  // Le flux se ferme : « direct coupé », puis il revient de lui-même ; un refus du serveur, puis de nouveau.
  flux = { reponse: rep(503, { erreur: 'occupé' }) };
  const branchements = () => c.requetes.filter(r => r.cle === 'GET /api/admin/suivi/terraS1S1S1/flux').length;
  const avantRefus = branchements();
  flux1.fermer();
  assert.ok(await jusqua(() => /direct coupé/.test(c.texte('#sv-tete')), 2000));
  assert.ok(await jusqua(() => branchements() > avantRefus, 2000), 'le serveur refuse le flux : on réessaie plus tard');
  const flux3 = fluxTenu();
  flux = flux3;
  assert.ok(await jusqua(() => c.C.etat.suivi.branche, 3000));
  // Relevé rapproché (le socle ne l'envoyait plus) : accepté, puis refusé avec ou sans raison.
  c.surcharges['GET /api/admin/suivi/terraS1S1S1'] = () => rep(200, { ...DIRECT, sante: { version: '3.6.0' } });
  await c.bouton('suivi-rapproche', { 'data-id': 'terraS1S1S1' }, 150);
  assert.ok(await jusqua(() => /Relevé toutes les 5 secondes activé/.test(c.texte('#message')), 2000));
  assert.ok(await jusqua(() => /L'activer maintenant/.test(c.texte('#sv-conseil')), 2000));
  c.surcharges['POST /api/admin/support/acces/terraS1S1S1/commande'] = () => rep(200, { ok: false, erreur: 'action inconnue' });
  await c.bouton('suivi-rapproche', { 'data-id': 'terraS1S1S1' }, 150);
  assert.ok(await jusqua(() => /Refusé par le socle : action inconnue/.test(c.texte('#message')), 2000));
  c.surcharges['POST /api/admin/support/acces/terraS1S1S1/commande'] = () => rep(200, { ok: false });
  await c.bouton('suivi-rapproche', { 'data-id': 'terraS1S1S1' }, 150);
  assert.ok(await jusqua(() => /raison inconnue/.test(c.texte('#message')), 2000));
  // Exports : nom donné par le serveur, ou tiré de l'identifiant ; le bilan seul.
  c.$('#sv-ex-format').value = 'ndjson';
  c.$('#sv-ex-leger').checked = true;
  await c.bouton('suivi-exporter', {}, 150);
  assert.ok(await jusqua(() => (c.telechargements.noms || []).includes('suivi-terraS1S1S1-tout.json'), 2000));
  assert.ok(c.requetes.some(r => /export\?de=0&format=ndjson&sauf=suivi/.test(r.url)));
  exportEntetes = {};
  await c.bouton('suivi-exporter', {}, 150);
  assert.ok(await jusqua(() => (c.telechargements.noms || []).includes('suivi-terraS1S1S1.ndjson'), 2000));
  await c.bouton('suivi-bilan-json', {}, 150);
  assert.ok(await jusqua(() => (c.telechargements.noms || []).some(n => /^bilan-terraS1S1S1-/.test(n)), 2000));
  // Le rapport imprimé (ou PDF) : le suivi seul, le temps de l'impression.
  const avant = c.w.impressions || 0;
  await c.bouton('imprimer-suivi');
  assert.equal(c.w.impressions, avant + 1);
  assert.ok(c.w.document.body.classList.contains('impression-suivi'));
  c.w.dispatchEvent(new c.w.Event('afterprint'));
  assert.ok(!c.w.document.body.classList.contains('impression-suivi'));
  // La fiche du socle depuis le suivi ; puis « Ouvrir le suivi » depuis cette fiche ; fermer le suivi.
  await c.bouton('suivi-fiche', { 'data-id': 'terraS1S1S1' }, 200);
  assert.ok(await jusqua(() => c.$('#fiche').open, 2000));
  await c.bouton('suivi-voir', { 'data-id': 'terraS1S1S1' }, 300);
  assert.ok(!c.$('#fiche').open);
  await c.bouton('suivi-fermer', {}, 100);
  assert.equal(c.$('#suivi-detail').hidden, true);
  // Visibilité de la page : cachée, le direct se coupe ; revenue, il reprend.
  await c.cliquer('[data-suivi="terraS1S1S1"]', 300);
  Object.defineProperty(c.w.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  c.w.document.dispatchEvent(new c.w.Event('visibilitychange'));
  assert.equal(c.C.etat.suivi.flux, null);
  Object.defineProperty(c.w.document, 'visibilityState', { configurable: true, get: () => 'visible' });
  flux = fluxTenu();
  c.w.document.dispatchEvent(new c.w.Event('visibilitychange'));
  assert.ok(await jusqua(() => c.C.etat.suivi.flux, 2000));
  flux3.fermer();
});

test('suivi : page presque vide (rien aujourd\'hui, pas de bilan, ni courbe ni zone), suivi arrêté, socle disparu de la liste, réponses arrivées pour un autre socle, formulaire', async () => {
  const srv = await serveur();
  const lent = {};
  const retarde = (cle, reponse) => () => new Promise(r => { lent[cle] = () => r(reponse()); });
  let liste = [{ id: 'terraV1V1V1', presence: 'en ligne' }, { id: 'terraV2V2V2', arrete: true }];
  const c = await connectee(srv, { surcharges: {
    'GET /api/admin/suivi': () => rep(200, { socles: liste }),
    'GET /api/admin/suivi/terraV1V1V1': () => rep(200, { id: 'terraV1V1V1', depuis: il(60), sante: {}, releve: { zones: [] } }),
    'GET /api/admin/socles/terraV1V1V1': () => new TypeError('Failed to fetch'),
    'GET /api/admin/suivi/terraV1V1V1/serie': () => rep(200, { points: [[sec(60), 30, 31, 0, 0, 25, 26, 0, 0, null, null]] }),
    'GET /api/admin/suivi/terraV1V1V1/bilan': () => rep(200, { verdict: 'inconnu', jours: 0, controles: [] }),
    'GET /api/admin/suivi/terraV1V1V1/jours': () => rep(200, { jours: [] }),
    'GET /api/admin/suivi/terraV1V1V1/entrees': () => rep(200, { entrees: [] }),
    'GET /api/admin/suivi/terraV1V1V1/flux': () => new TypeError('Failed to fetch'),
    'GET /api/admin/suivi/terraV2V2V2': () => rep(200, { id: 'terraV2V2V2', arrete: true }),
    'GET /api/admin/socles/terraV2V2V2': () => rep(200, { id: 'terraV2V2V2', acces: null }),
    'GET /api/admin/suivi/terraV2V2V2/serie': () => rep(200, { points: [] }), 'GET /api/admin/suivi/terraV2V2V2/bilan': () => rep(200, null),
    'GET /api/admin/suivi/terraV2V2V2/jours': () => rep(200, { jours: [] }), 'GET /api/admin/suivi/terraV2V2V2/entrees': () => rep(200, { entrees: [] }),
    'GET /api/admin/suivi/terraV2V2V2/flux': () => rep(200, 'event: direct\ndata: {"id":"terraV2V2V2","arrete":true}\n\n') } });
  await c.cliquer('[data-onglet="suivi"]', 150);
  await c.cliquer('[data-suivi="terraV1V1V1"]', 300);
  assert.ok(await jusqua(() => /Rien reçu aujourd'hui/.test(c.texte('#suivi-detail')), 2000));
  for (const t of ['Aucune mesure reçue depuis le démarrage du serveur', 'Pas encore de mesures sur cette période', 'Verdict : inconnu', 'rien sur cette période', 'n\'envoie pas de relevé rapproché', 'Rien dans ce filtre']) assert.ok(c.texte('#suivi-detail').includes(t), t);
  assert.ok(!c.$('#sv-conseil [data-action="suivi-rapproche"]'));
  c.$('#sv-courbe').dispatchEvent(new c.w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  // Le suivi arrêté.
  await c.cliquer('[data-suivi="terraV2V2V2"]', 300);
  assert.ok(await jusqua(() => /Ce suivi est arrêté/.test(c.texte('#sv-conseil')), 2000));
  assert.match(c.texte('#sv-gestion'), /Arrêté\..*Reprendre le suivi/s);
  // Un rafraîchissement : le socle ouvert a disparu de la liste, le suivi se ferme.
  liste = [{ id: 'terraV1V1V1', presence: 'en ligne' }];
  await c.cliquer('[data-onglet="socles"]', 100);
  await c.cliquer('[data-onglet="suivi"]', 200);
  assert.equal(c.$('#suivi-detail').hidden, true);
  // Des réponses qui arrivent quand un autre socle est ouvert : laissées de côté.
  liste = [{ id: 'terraV1V1V1', presence: 'en ligne' }, { id: 'terraV2V2V2', arrete: true }];
  await c.cliquer('[data-onglet="socles"]', 100);
  await c.cliquer('[data-onglet="suivi"]', 200);
  for (const r of ['serie', 'bilan', 'entrees']) c.surcharges[`GET /api/admin/suivi/terraV1V1V1/${r}`] = retarde(r, () => rep(200, r === 'serie' ? { points: [] } : r === 'bilan' ? { verdict: 'bon', jours: 0 } : { entrees: [] }));
  await c.cliquer('[data-suivi="terraV1V1V1"]', 150);
  assert.ok(await jusqua(() => lent.serie && lent.bilan && lent.entrees, 2000));
  await c.cliquer('[data-suivi="terraV2V2V2"]', 200);
  for (const k of ['serie', 'bilan', 'entrees']) lent[k]();
  await attendre(100);
  assert.equal(c.C.etat.suivi.id, 'terraV2V2V2');
  c.surcharges['GET /api/admin/suivi/terraV1V1V1'] = retarde('direct', () => rep(200, { id: 'terraV1V1V1' }));
  const ouverture = c.cliquer('[data-suivi="terraV1V1V1"]', 50);
  await jusqua(() => lent.direct, 2000);
  await ouverture;
  c.C.etat.suivi.id = 'terraV2V2V2';
  lent.direct();
  await attendre(100);
  // Le rafraîchissement d'un socle ouvert depuis plus d'une minute : sur une longue période, la courbe est relue.
  c.C.etat.suivi.id = null;
  delete c.surcharges['GET /api/admin/suivi/terraV1V1V1'];
  c.surcharges['GET /api/admin/suivi/terraV1V1V1'] = () => rep(200, { id: 'terraV1V1V1', depuis: il(60) });
  for (const r of ['serie', 'bilan', 'entrees']) delete c.surcharges[`GET /api/admin/suivi/terraV1V1V1/${r}`];
  c.surcharges['GET /api/admin/suivi/terraV1V1V1/serie'] = () => rep(200, { points: [] });
  c.surcharges['GET /api/admin/suivi/terraV1V1V1/bilan'] = () => rep(200, { verdict: 'bon', jours: 0 });
  c.surcharges['GET /api/admin/suivi/terraV1V1V1/entrees'] = () => rep(200, { entrees: [] });
  await c.cliquer('[data-suivi="terraV1V1V1"]', 300);
  await c.cliquer('[data-periode-suivi="7j"]', 150);
  c.C.etat.suivi.charge = 0;
  const series = () => c.requetes.filter(r => r.cle === 'GET /api/admin/suivi/terraV1V1V1/serie').length;
  const n = series();
  await c.cliquer('[data-onglet="socles"]', 100);
  await c.cliquer('[data-onglet="suivi"]', 300);
  assert.ok(await jusqua(() => series() > n, 1000));
  await c.cliquer('[data-periode-suivi="1h"]', 150);
  c.C.etat.suivi.charge = 0;
  const m = series();
  await c.cliquer('[data-onglet="socles"]', 100);
  await c.cliquer('[data-onglet="suivi"]', 300);
  assert.equal(series(), m);
  // Le formulaire « Suivre un socle » : identifiant invalide, puis valide.
  await c.bouton('suivi-nouveau');
  c.$('#sv-socle').value = 'pas-un-socle';
  await c.soumettre('#form-suivi');
  assert.match(c.texte('#message'), /terra suivi de 6 caractères/);
  c.surcharges['POST /api/admin/suivi/terraV3V3V3'] = () => rep(200, {});
  for (const [r, v] of [['', { id: 'terraV3V3V3' }], ['/serie', { points: [] }], ['/bilan', null], ['/jours', { jours: [] }], ['/entrees', { entrees: [] }]]) c.surcharges[`GET /api/admin/suivi/terraV3V3V3${r}`] = () => rep(200, v);
  c.surcharges['GET /api/admin/suivi/terraV3V3V3/flux'] = () => rep(200, '');
  c.$('#sv-socle').value = 'terraV3V3V3';
  c.$('#sv-note').value = 'bêta-test';
  await c.soumettre('#form-suivi', 300);
  assert.ok(await jusqua(() => /terraV3V3V3 est suivi/.test(c.texte('#message')), 2000));
  assert.ok(c.requetes.some(r => r.cle === 'POST /api/admin/suivi/terraV3V3V3' && /bêta-test/.test(r.corps)));
  assert.equal(c.$('#form-suivi').hidden, true);
});

test('suivi : ouverture ratée puis relue au rafraîchissement ; valeurs du moment tirées des états ; courbes plates, larges ou absentes ; survol partiel ; aujourd\'hui et bilan minces ; rendus en attente quand le suivi se ferme', async () => {
  const srv = await serveur();
  const ID = 'terraW1W1W1';
  // Pas de relevé rapproché : les états des zones (sonde muette, défaut sans libellé), la santé publiée.
  const DIRECT_ETATS = { id: ID, presence: 'en ligne', vu: ms(5), depuis: il(3600), par: 'chef',
    etats: [{ temp: 0, consigne: 30, defaut: '1', defaut_libelle: 'SONDE', demande: 0, charge: 0 }, { temp: 26.5, consigne: 26, defaut: '1', chauffe: '1', demande: 30, charge: 25 }],
    sante: { rssi: -70, heap: 140000, blocMax: 80000, cpt: { boucleMaxMs: 55 } },
    aujourdhui: { zones: [{ temp: { n: 0 } }], horsLigneMs: 60000, compteurs: { wifiReco: 0, mqttReco: 0 }, commandes: { total: 1, refusees: 1 } } };
  let direct = null, serie = null, flux = null;
  const enAttente = [];
  // Toujours 25,5 °C, sans pas annoncé ; le premier point n'a que le signal, le dernier que la mémoire (et il chauffe).
  const PLATE = { points: [[sec(1800), 25.5, 25.5, 0, 0, null, null, null, null, -60, null], [sec(1200), 25.5, 25.5, 0, 0, null, null, null, null, null, null],
    [sec(600), 25.5, 25.5, 100, 40, null, null, null, null, null, 150000]] };
  const LARGE = { pasS: 60, points: [[sec(3000), 10, 25, 0, 0, 40, 26, 0, 0, null, null], [sec(2000), 12, 25, 0, 0, 38, 26, 0, 0, null, null]] };
  const c = await connectee(srv, {
    avant: w => {
      const raf = w.requestAnimationFrame.bind(w);
      w.requestAnimationFrame = f => (w.rafTenu ? enAttente.push(f) : raf(f));
    },
    surcharges: {
      'GET /api/admin/suivi': () => rep(200, { socles: [{ id: ID, presence: 'en ligne', depuis: il(3600) }] }),
      [`GET /api/admin/suivi/${ID}`]: () => (direct ? rep(200, direct) : rep(500, { erreur: 'base occupée' })),
      [`GET /api/admin/socles/${ID}`]: () => rep(200, { id: ID, acces: null, zones: [], etatsZones: [], proprietaires: [], proprietairesDetail: [], demandes: [] }),
      [`GET /api/admin/suivi/${ID}/serie`]: () => (serie ? rep(200, serie) : rep(200)),
      [`GET /api/admin/suivi/${ID}/bilan`]: () => rep(200, { verdict: 'à revoir', jours: 1, de: '2026-12-02', a: '2026-12-02', echecs: 1, controles: [] }),
      [`GET /api/admin/suivi/${ID}/jours`]: () => rep(200, { jours: [{ jour: '2026-12-02', enLigneMs: 1000 }] }),
      [`GET /api/admin/suivi/${ID}/entrees`]: () => rep(200, { entrees: [{ t: ms(30), type: 'socle', sujet: 'zone1/etat', v: { temp: 25, consigne: 26, chauffe: 0, demande: 0, defaut: '0' } }] }),
      [`GET /api/admin/suivi/${ID}/flux`]: () => { flux = fluxTenu(); return flux.reponse; }
    } });
  await c.cliquer('[data-onglet="suivi"]', 150);
  // L'ouverture échoue (le serveur ne rend pas le direct) : message, pas de page.
  await c.cliquer(`[data-suivi="${ID}"]`, 200);
  assert.ok(await jusqua(() => /base occupée/.test(c.texte('#message')), 2000));
  assert.equal(c.$('#sv-tete'), null);
  // Au rafraîchissement suivant, le direct se lit : rien à peindre encore (ni tête, ni valeurs, ni jour, ni courbe, ni bilan, ni fil).
  direct = DIRECT_ETATS;
  await c.cliquer('[data-onglet="socles"]', 100);
  await c.cliquer('[data-onglet="suivi"]', 200);
  assert.ok(await jusqua(() => c.C.etat.suivi.direct && c.C.etat.suivi.bilan, 2000));
  assert.equal(c.$('#sv-tete'), null);
  await c.cliquer('#btn-donnees', 60);
  await c.cliquer('#btn-donnees', 60);
  // Ouvert pour de bon : les valeurs viennent des états, la santé de ce que publie le socle.
  serie = PLATE;
  await c.cliquer(`[data-suivi="${ID}"]`, 300);
  assert.ok(await jusqua(() => /Tenue de la consigne/.test(c.texte('#suivi-detail')) && /direct/.test(c.texte('#sv-tete')), 2000));
  const zones = c.texte('#sv-zones');
  for (const t of ['Zone 1', 'SONDE', '—', 'pour 30,00 °C', 'Zone 2', 'défaut', '26,50 °C', '(+0,50)', '30 %', '25 %']) assert.ok(zones.includes(t), t);
  const systeme = c.texte('#sv-systeme');
  for (const t of ['-70 dBm', '137 Ko', '78 Ko', '55 ms']) assert.ok(systeme.includes(t), t);
  const jour = c.texte('#sv-jour');
  for (const t of ['0 min (0 %)', '1 (1 refusée)', '0 · 0 o']) assert.ok(jour.includes(t), `${t} — ${jour}`);
  assert.match(c.texte('#sv-bilan'), /1 jour de données, du 2026-12-02 au 2026-12-02 · 1 contrôle hors seuil/);
  // La courbe plate (l'axe garde deux degrés), et au survol ce que chaque point a : le signal seul, puis la mémoire seule.
  const courbe = c.$('#sv-courbe');
  assert.match(courbe.querySelector('svg').getAttribute('aria-label'), /de 25,5 à 25,5 °C .+ zone 2 — °C pour —\./);
  assert.ok([...courbe.querySelectorAll('text.axe')].some(t => t.textContent === '27°'));
  assert.ok(courbe.querySelector('rect.h1'));
  courbe.dispatchEvent(new c.w.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  assert.match(c.texte('#sv-courbe .bulle-graphe'), /signal -60 dBm$/);
  courbe.dispatchEvent(new c.w.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  assert.match(c.texte('#sv-courbe .bulle-graphe'), /demande 40 % · chauffe 100 %.*mémoire 146 Ko$/);
  // Le fil, tout compris : un état de zone sans défaut.
  await c.cliquer('[data-fil-suivi="tout"]', 150);
  assert.ok(await jusqua(() => /zone 1 : 25,0° pour 26,0° · au repos · demande 0 %$/.test(c.texte('#sv-fil .quoi')), 2000));
  // Courbe large (graduations de 5 en 5), puis rien du tout.
  serie = LARGE;
  await c.cliquer('[data-periode-suivi="24h"]', 150);
  assert.ok(await jusqua(() => [...c.$$('#sv-courbe text.axe')].some(t => t.textContent === '15°'), 2000));
  serie = null;
  await c.cliquer('[data-periode-suivi="6h"]', 150);
  assert.ok(await jusqua(() => /Pas encore de mesures/.test(c.texte('#sv-courbe')), 2000));
  assert.match(c.texte('#sv-mini'), /Signal Wi-Fi.*Mémoire libre/s);
  // Figé, la page rouverte le dit (« Reprendre ») ; aujourd'hui sans zone.
  direct = { ...DIRECT_ETATS, aujourdhui: { compteurs: { wifiReco: 1, mqttReco: 1 }, commandes: { total: 0 } } };
  await c.bouton('suivi-pause', {}, 60);
  await c.cliquer(`[data-suivi="${ID}"]`, 300);
  assert.ok(await jusqua(() => c.$('[data-action="suivi-pause"]') && /Reprendre/.test(c.texte('[data-action="suivi-pause"]')), 2000));
  assert.ok(await jusqua(() => /— · 0 · 0/.test(c.texte('#sv-jour')) || /0 · 0 o/.test(c.texte('#sv-jour')), 2000));
  await c.bouton('suivi-pause', {}, 60);
  // Des rendus demandés (un relevé sans signal), puis le suivi se ferme avant l'image suivante : rien à peindre.
  serie = PLATE;
  await c.cliquer('[data-periode-suivi="1h"]', 150);
  assert.ok(await jusqua(() => c.C.etat.suivi.branche, 2000));
  c.w.rafTenu = true;
  flux.pousser(bloc({ t: Date.now(), type: 'socle', sujet: 'suivi', v: { zones: [{ temp: 25, consigne: 26, chauffe: 0, demande: 0 }], heap: 150000 } }));
  assert.ok(await jusqua(() => enAttente.length > 0, 2000));
  assert.equal(JSON.stringify(c.C.etat.suivi.serie.points.at(-1).slice(-2)), '[null,150000]');
  await c.bouton('suivi-fermer', {}, 40);
  c.w.rafTenu = false;
  for (const f of enAttente.splice(0)) f(0);
  assert.equal(c.$('#suivi-detail').hidden, true);
  flux.fermer();
  assert.deepEqual(c.erreurs, []);
});
