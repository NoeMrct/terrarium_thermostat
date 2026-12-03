'use strict';
/* Les courbes d'un socle : tracé (trous, valeurs égales, toutes absentes,
   canevas indisponible, longue période, min et max par jour), CSV, réponses
   tardives ; gestes (molette, glisser, pincer, double-clic) ; avec le serveur
   Terrariums : chauffe et alertes, « ce qui s'est passé » (chaque sorte
   d'événement), export à la minute, période envoyée au support ; historique
   local dans IndexedDB (noté, relu, fusionné, effacé, purgé, pannes).
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, serveurFactice, zone, CONFIG_BROKER, CONFIG_COMPTE } = require('./harnais');

const ID = 'terraABC123';
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const T = Math.floor(Date.parse('2026-11-20T10:00:00Z') / 1000);           // l'horloge du harnais, en secondes
const iso = s => new Date((T + s) * 1000).toISOString();
// n points du socle, toutes les « pas » secondes jusqu'à maintenant : [epoch, t1, c1, t2, c2] en centièmes.
const serie = (n, pas = 600, f) => Array.from({ length: n }, (_, i) => { const e = T - (n - 1 - i) * pas; return f ? f(i, e) : [e, 2900 + (i % 7) * 10, 3200, 2400 + (i % 5) * 10, 2600]; });

// Un socle en ligne (protocole 3), sans ou avec compte (serveur Terrariums factice).
async function courbes(o = {}) {
  const conf = o.compte ? { ...CONFIG_COMPTE, socles: [{ id: ID, jeton: CODE, ...(o.sansNom ? {} : { nom: 'Pythons' }) }] } : { broker: CONFIG_BROKER, socles: [{ id: ID, jeton: CODE, ...(o.sansNom ? {} : { nom: 'Pythons' }) }] };
  const h = creerApp({ adresse: o.compte ? 'https://app.exemple.fr/' : undefined, langue: o.langue, textesEn: o.langue === 'en', idb: o.idb,
    stockage: { 'terrarium.config.v1': conf },
    avant: (w, x) => {
      if (o.compte) serveurFactice(x, { ...(o.serveur || {}), routes: { 'POST /api/support/demandes': () => ({ corps: { ok: true } }), ...((o.serveur || {}).routes || {}) } });
      w.PointerEvent = function PointerEvent() {};
      w.HTMLAnchorElement.prototype.click = function () { x.telecharges = (x.telecharges || []).concat(this.download); };
      if (o.avant) o.avant(w, x);
    } });
  await h.avancer(10);
  h.historique = o.historique || (() => ({ points: serie(144) }));
  h.repondre((id, c) => {
    if (c.action === 'historique') return h.historique(c);
    if (c.action === 'etat') return o.etat !== undefined ? o.etat : { ok: false, erreur: 'occupé' };
    if (c.action === 'effacer-historique') return {};
    return undefined;
  });
  if (o.enLigne !== false) await socleEnLigne(h, { proto: 3, zones: o.zones || [zone(0, { nom: 'Point chaud' }), zone(1, { nom: '' })] });
  h.App.ouvrir(ID);
  await h.avancer(20);
  h.App.panneau('courbes');
  await h.avancer(100);
  return h;
}
const legende = h => h.texte('#legendeCourbe');
const duree = async (h, n) => { await h.cliquer(`#detail [data-action="courbes"][data-heures="${n}"]`); await h.avancer(100); };
const souris = (h, type, x, init = {}) => {
  const ev = type === 'wheel' ? new h.w.WheelEvent('wheel', { bubbles: true, cancelable: true, ...init }) : new h.w.MouseEvent(type, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'offsetX', { value: x });
  if (init.pointerId !== undefined) Object.defineProperty(ev, 'pointerId', { value: init.pointerId });
  h.$('#courbe').dispatchEvent(ev);
};
const zoomActif = h => !h.$('#detail [data-action="zoomReinit"]').hidden;

test('tracé : trous, CSV du socle sans nom, valeurs égales sans densité de pixels, 7 jours (dates, min/max par jour), réponse sans points, réponse arrivée trop tard', async () => {
  const h = await courbes({ sansNom: true, historique: () => ({ points: serie(144, 600, (i, e) => [e, i % 9 ? 2900 : null, 3200, i % 4 ? 2400 : null, i % 4 ? 2600 : null]) }),
    avant: w => { w.devicePixelRatio = 0; } });
  assert.match(legende(h), /^144 point/);
  await h.cliquer('#detail [data-action="exporterCsv"]');
  assert.deepEqual(h.telecharges, [`courbes-${ID}-24h.csv`]);
  // Sept jours : les dates sous l'axe, un tableau des min et max (une zone sans mesure certains jours).
  h.historique = () => ({ points: serie(7 * 24, 3600, (i, e) => [e, 2800 + i, 3000, i < 30 ? null : 2300, 2500]) });
  await duree(h, 168);
  assert.match(h.texte('#detail [data-r="minmax"]'), /Min \/ max par jour/);
  assert.match(h.texte('#detail [data-r="minmax"]'), /—/);
  // Des valeurs toutes égales : l'échelle au dixième.
  h.historique = () => ({ points: serie(10, 600, (i, e) => [e, 2900, 2900, 2900, 2900]) });
  await duree(h, 6);
  assert.match(legende(h), /^10 point/);
  // Une réponse sans points.
  h.historique = () => ({});
  await duree(h, 24);
  assert.equal(legende(h), 'Aucun point sur cette période.');
  // La réponse pour 6 h arrive après qu'on a choisi 24 h : ignorée.
  let lacher;
  h.historique = () => new Promise(r => { lacher = r; });
  await h.cliquer('#detail [data-action="courbes"][data-heures="6"]');
  h.historique = () => ({ points: serie(3) });
  await duree(h, 24);
  lacher({ points: serie(50) });
  await h.avancer(50);
  assert.match(legende(h), /^3 point/);
  // La fenêtre redimensionnée : retracé.
  h.w.dispatchEvent(new h.w.Event('resize'));
  await h.avancer(20);
});

test('tracé : toutes les valeurs absentes, canevas indisponible ; export à la minute sans serveur (bouton d\'un autre écran)', async () => {
  const vide = await courbes({ historique: () => ({ points: serie(5, 600, (i, e) => [e, null, null, null, null]) }) });
  assert.match(legende(vide), /^5 point/);
  const sans = await courbes({ avant: w => { w.HTMLCanvasElement.prototype.getContext = () => null; } });
  assert.match(legende(sans), /^144 point/);
  sans.doc.body.insertAdjacentHTML('beforeend', '<button type="button" id="minute" data-action="exporterMinute"></button>');
  await sans.cliquer('#minute');
  await sans.avancer(20);
  assert.ok(sans.messages.at(-1).erreur);
});

test('gestes : molette (zoom puis tout), glisser, doigt inconnu, pincer, double-clic, vue entière ; points disparus pendant un glisser ; sans points', async () => {
  const h = await courbes();
  Object.defineProperty(h.$('#courbe'), 'clientWidth', { value: 766 });
  souris(h, 'wheel', 400, { deltaY: -100 });
  await h.avancer(20);
  assert.ok(zoomActif(h));
  souris(h, 'wheel', 400, { deltaY: 100 });
  souris(h, 'wheel', 400, { deltaY: 100 });
  souris(h, 'wheel', 400, { deltaY: 100 });
  await h.avancer(20);
  assert.ok(!zoomActif(h));                          // revenu à toute la période
  // Glisser d'un doigt : la fenêtre suit ; immobile, rien ne change.
  souris(h, 'pointerdown', 400, { pointerId: 1 });
  souris(h, 'pointermove', 300, { pointerId: 1 });
  souris(h, 'pointermove', 300, { pointerId: 1 });
  souris(h, 'pointermove', 100, { pointerId: 7 });  // un doigt qui ne s'est pas posé ici
  await h.avancer(20);
  assert.ok(zoomActif(h));
  // Un second doigt : pincer pour zoomer.
  souris(h, 'pointerdown', 600, { pointerId: 2 });
  souris(h, 'pointermove', 700, { pointerId: 2 });
  souris(h, 'pointerup', 700, { pointerId: 2 });
  souris(h, 'pointercancel', 300, { pointerId: 1 });
  souris(h, 'dblclick', 0);
  await h.avancer(20);
  assert.ok(!zoomActif(h));
  souris(h, 'wheel', 400, { deltaY: -100 });
  await h.cliquer('#detail [data-action="zoomReinit"]');
  assert.ok(!zoomActif(h));
  // Au plus serré : dix minutes.
  for (let i = 0; i < 30; i++) souris(h, 'wheel', 400, { deltaY: -100 });
  await h.avancer(20);
  assert.ok(zoomActif(h));
  souris(h, 'dblclick', 0);
  // Le doigt posé, les points rechargés entre-temps (aucun) : le glisser ne fait rien.
  souris(h, 'pointerdown', 400, { pointerId: 3 });
  h.historique = () => ({ points: [] });
  await duree(h, 6);
  souris(h, 'pointermove', 200, { pointerId: 3 });
  souris(h, 'wheel', 400, { deltaY: -100 });
  await h.avancer(20);
  assert.ok(!zoomActif(h));
  assert.deepEqual(h.erreursConsole, []);
  // Le premier chargement en cours (le socle tarde) : la molette n'a rien à zoomer.
  const lent = await courbes({ historique: () => null });
  souris(lent, 'wheel', 400, { deltaY: -100 });
  await lent.avancer(20);
  assert.ok(!zoomActif(lent));
  // Le CSV sans aucun point : rien.
  const rien = await courbes({ historique: () => ({ points: [] }) });
  await rien.cliquer('#detail [data-action="exporterCsv"]');
  assert.equal(rien.telecharges, undefined);
  // Exporter ou envoyer sans courbes chargées (boutons d'un autre écran) : rien.
  const sansCourbes = creerApp({ stockage: { 'terrarium.config.v1': { broker: CONFIG_BROKER, socles: [{ id: ID, jeton: CODE }] } } });
  await sansCourbes.avancer(10);
  sansCourbes.App.ouvrir(ID);
  sansCourbes.doc.body.insertAdjacentHTML('beforeend', '<button type="button" id="minute" data-action="exporterMinute"></button><button type="button" id="periode" data-action="envoyerPeriode"></button>');
  await sansCourbes.cliquer('#minute');
  await sansCourbes.cliquer('#periode');
  await sansCourbes.avancer(20);
  assert.equal(sansCourbes.$('#dlg-confirm'), null);
});

// Une de chaque sorte d'événement, de la plus récente à la plus ancienne.
const EVENEMENTS = [
  { type: 'en ligne', t: iso(-600) }, { type: 'hors ligne', t: iso(-700) },
  { type: 'redemarrage', t: iso(-800), demarrage: iso(-800), reset: 'PANIQUE', pendant: 'écriture du journal' },
  { type: 'redemarrage', t: iso(-900), reset: 'WATCHDOG' }, { type: 'redemarrage', t: iso(-1000), demarrage: iso(-1000), reset: 'poweron' },
  { type: 'redemarrage', t: iso(-1100) }, { type: 'plantage', t: iso(-1200), quand: iso(-1200), etape: 'mqtt' }, { type: 'plantage', t: iso(-1300) },
  { type: 'coupure', t: iso(-1400), de: iso(-2000), dureeS: 600 }, { type: 'coupure', t: iso(-9000), de: iso(-16000), dureeS: 7000 }, { type: 'coupure', t: iso(-9500) },
  { type: 'defaut', t: iso(-10000), zone: 1, libelle: 'SONDE' }, { type: 'defaut', t: iso(-10100), zone: 2 },
  { type: 'trop_chaud', t: iso(-11000), zone: 1 }, { type: 'derive', t: iso(-12000), zone: 2 }, { type: 'retabli', t: iso(-13000), zone: 1 },
  { type: 'maj', t: iso(-14000), version: '3.6.1', etape: 'validee' }, { type: 'maj', t: iso(-14100), etape: 'inconnue' }, { type: 'maj', t: iso(-14200) },
  { type: 'maj disponible', t: iso(-15000), version: '3.7.0' }, { type: 'maj disponible', t: iso(-15100) },
  { type: 'notification', t: iso(-16000), corps: 'Zone 1 : trop chaud' }, { type: 'notification', t: iso(-16100) },
  { type: 'commande', t: iso(-17000), action: 'consigne', qui: 'vous' }, { type: 'commande', t: iso(-17100), action: 'zone', qui: 'support', ok: false, erreur: 'refusé' },
  { type: 'commande', t: iso(-17200), action: 'inconnue', qui: 'un voisin', sansReponse: true }, { type: 'commande', t: iso(-17300), action: 'globaux', qui: 'équipe', ok: false },
  { type: 'nouveau', t: iso(-18000) }
];
const POINTS_SERVEUR = serie(60, 600, (i, e) => [e, 2900, 3200, 2400, 2600, 40, 10, i % 3 ? 30 : null, i % 2 ? 120 : 0, i === 5 ? 1 : 0, 0]);

test('avec le serveur : chauffe et alertes, ce qui s\'est passé (chaque sorte, zones nommées), zoomé, plus de 40, vide, pannes du serveur', async () => {
  const h = await courbes({ compte: true, serveur: { routes: {} }, avant: (w, x) => {
    x.routesMotifs.push([/^GET \/api\/socles\/[^/]+\/historique$/, () => ({ corps: { points: POINTS_SERVEUR } })]);
    x.routesMotifs.push([/^GET \/api\/socles\/[^/]+\/evenements$/, () => (x.evts instanceof Error ? x.evts : { corps: x.evts === undefined ? { evenements: EVENEMENTS } : x.evts })]);
  } });
  const cequi = () => h.texte('#detail [data-r="cequi"]');
  for (const motif of [/De retour en ligne/, /Hors ligne/, /Redémarrage inattendu — écriture du journal/, /Redémarrage inattendu/, /Redémarrage \(poweron\)/, /Redémarrage \(\?\)/,
    /— mqtt/, /10 min sans alimentation/, /1 h 57 sans alimentation/, /1 min sans alimentation/, /Point chaud : défaut \(SONDE\)/, /Zone 2 : défaut/, /Point chaud : trop chaud/,
    /Zone 2 : s'éloigne/, /3\.6\.1/, /3\.7\.0/, /Zone 1 : trop chaud/, /refusé/, /nouveau/]) assert.match(cequi(), motif, String(motif));
  assert.ok(h.$('#detail .durees') && /chauffe/i.test(h.texte('#detail [data-r="panneau"]')));
  // Zoomé sur la fin : seuls les événements de la fenêtre.
  Object.defineProperty(h.$('#courbe'), 'clientWidth', { value: 766 });
  for (let i = 0; i < 12; i++) souris(h, 'wheel', 760, { deltaY: -100 });
  await h.avancer(20);
  assert.doesNotMatch(cequi(), /nouveau/);
  // Plus de 40 : les plus récents, et le compte du reste ; aucun ; réponse sans liste ; serveur en panne.
  h.evts = { evenements: Array.from({ length: 45 }, (_, i) => ({ type: 'en ligne', t: iso(-60 * (i + 1)) })) };
  await duree(h, 6);
  assert.match(cequi(), /… et 5 de plus/);
  h.evts = { evenements: [] };
  await duree(h, 24);
  assert.match(cequi(), /Rien de particulier/);
  h.evts = {};
  await duree(h, 6);
  assert.match(cequi(), /Rien de particulier/);
  h.evts = new Error('Failed to fetch');
  h.routesMotifs[0][1] = () => new Error('Failed to fetch');
  await duree(h, 24);
  assert.match(legende(h), /^144 point/);           // le socle seul, faute du serveur
});

test('avec le serveur : export à la minute (réussi, refusé), période envoyée (annulée, envoyée ; socle jamais vu, en anglais)', async () => {
  let refus = false;
  const routes = (x, points) => {
    x.routesMotifs.push([/^GET \/api\/socles\/[^/]+\/historique$/, req => (req.recherche.get('format') === 'csv'
      ? (refus ? { statut: 500, corps: 'panne' } : { corps: 'epoch;date\n1;2026-11-20 10:00\n' }) : { corps: { points } })]);
    x.routesMotifs.push([/^GET \/api\/socles\/[^/]+\/evenements$/, () => ({ corps: { evenements: x.langueEn ? [{ type: 'en ligne', t: iso(-600) }] : [] } })]);
  };
  const h = await courbes({ compte: true, avant: (w, x) => routes(x, POINTS_SERVEUR) });
  await h.cliquer('#detail [data-action="exporterMinute"]');
  await h.avancer(20);
  assert.match(h.telecharges[0], /^historique-Pythons-2026-11-1\d-2026-11-20\.csv$/);
  // Zoomé sur la fin : la fenêtre du zoom.
  Object.defineProperty(h.$('#courbe'), 'clientWidth', { value: 766 });
  for (let i = 0; i < 12; i++) souris(h, 'wheel', 760, { deltaY: -100 });
  await h.cliquer('#detail [data-action="exporterMinute"]');
  await h.avancer(20);
  assert.match(h.telecharges[1], /-2026-11-20-2026-11-20\.csv$/);
  souris(h, 'dblclick', 0);
  refus = true;
  await h.cliquer('#detail [data-action="exporterMinute"]');
  await h.avancer(20);
  assert.equal(h.messages.at(-1).texte, 'HTTP 500');
  await h.cliquer('#detail [data-action="envoyerPeriode"]');
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="non"]');
  await h.avancer(20);
  assert.ok(!h.requetes.some(q => q.chemin === '/api/support/demandes'));
  await h.cliquer('#detail [data-action="envoyerPeriode"]');
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="oui"]');
  await h.avancer(20);
  const demande = h.requetes.find(q => q.chemin === '/api/support/demandes');
  assert.match(demande.corps.texte, /Point chaud/);
  assert.ok(h.aDit('Période envoyée au support'));
  // Jamais vu en ligne (les points du serveur seuls, la zone 2 sans mesure), en anglais.
  const en = await courbes({ compte: true, langue: 'en', enLigne: false, historique: () => null, etat: null, sansNom: true,
    avant: (w, x) => { x.langueEn = true; routes(x, serie(20, 600, (i, e) => [e, 2900, 3200, null, 2600])); } });
  await en.avancer(16000);                            // le socle ne répond pas : les points du serveur
  await en.cliquer('#detail [data-action="envoyerPeriode"]');
  await en.calme(2);
  await en.cliquer('#dlg-confirm [data-dlg="oui"]');
  await en.avancer(20);
  const d = en.requetes.find(q => q.chemin === '/api/support/demandes');
  assert.match(d.corps.texte, /Zone 1/);
  assert.doesNotMatch(d.corps.texte, /Zone 2/);
  assert.match(en.texte('#detail [data-r="cequi"]'), /\d\d\/\d\d, \d\d:\d\d/);
  refus = false;
  await en.cliquer('#detail [data-action="exporterMinute"]');      // socle sans nom : son identifiant
  await en.avancer(20);
  assert.match(en.telecharges.at(-1), new RegExp(`^historique-${ID}-`));
  // Le serveur refuse la demande : dit.
  en.routes['POST /api/support/demandes'] = () => ({ statut: 500, corps: { erreur: 'base indisponible' } });
  await en.cliquer('#detail [data-action="envoyerPeriode"]');
  await en.calme(2);
  await en.cliquer('#dlg-confirm [data-dlg="oui"]');
  await en.avancer(20);
  assert.ok(en.messages.at(-1).erreur);
});

test('historique local (IndexedDB) : noté une fois par minute, purgé au démarrage, relu et fusionné sur 7 jours, effacé, tout effacé', async () => {
  const vieux = [{ id: ID, e: T - 40 * 86400, t1: 2900, c1: 3200, t2: 2400, c2: 2600 }];
  const locaux = serie(700, 600, (i, e) => ({ id: ID, e: e - 3600, t1: 2800, c1: 3100, t2: 2300, c2: 2500 }));
  const h = await courbes({ idb: { semer: vieux.concat(locaux) } });
  assert.ok(!h.idb.points().some(p => p.e === vieux[0].e));       // plus de 35 jours : purgé
  const avant = h.idb.points().length;                           // dont la mesure notée à l'arrivée du socle
  await h.publier(`terrarium/${ID}/zone1/etat`, zone(0, { defaut: 'SONDE' }));
  await h.publier(`terrarium/${ID}/zone2/etat`, zone(1));
  await h.avancer(20);
  assert.equal(h.idb.points().length, avant);                     // une mesure par minute, pas davantage
  await h.avancer(61000);
  await h.publier(`terrarium/${ID}/zone2/etat`, zone(1));
  await h.avancer(20);
  assert.equal(h.idb.points().length, avant + 1);
  assert.equal(h.idb.points().sort((a, b) => b.e - a.e)[0].t1, null);   // la zone en défaut : pas de mesure
  // Sept jours : 200 points demandés au socle, fusionnés avec ceux d'ici, ramenés à 600.
  h.historique = () => ({ points: serie(120, 3600) });
  await duree(h, 168);
  assert.equal(h.commandes('historique').at(-1).max, 200);
  // La base locale se relit à son rythme (une réponse d'IndexedDB par tour) : on l'attend.
  await h.jusqua(() => /^600 point/.test(legende(h)));
  // Effacer l'historique du socle efface aussi le sien ici.
  h.App.panneau('general');
  await h.avancer(20);
  await h.cliquer('#detail [data-action="effacerHistorique"]');
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="oui"]');
  await h.avancer(50);
  assert.deepEqual(h.idb.points().filter(p => p.id === ID), []);
  // Tout effacer : la base disparaît (le rechargement qui suit, jsdom ne le fait pas).
  const p = h.App.effacerTout();
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="oui"]');
  await p;
  await h.avancer(20);
  assert.equal(h.idb.bases.has('terrariums'), false);
});

test('historique local : base en erreur, bloquée, refusée ; lecture en erreur ; transaction impossible ; mesures de 30 jours relues ici', async () => {
  for (const ouverture of ['erreur', 'bloquee', 'exception']) {
    const h = await courbes({ idb: { ouverture } });
    await duree(h, 168);
    assert.match(legende(h), /^144 point/);
  }
  const lecture = await courbes({ idb: { lecture: 'erreur', semer: [{ id: ID, e: T - 7200, t1: 1, c1: 1, t2: 1, c2: 1 }] } });
  await duree(lecture, 168);
  assert.match(legende(lecture), /^144 point/);
  const tx = await courbes({ idb: { transaction: 'exception', suppression: 'bloquee' } });
  await duree(tx, 168);
  await tx.publier(`terrarium/${ID}/zone1/etat`, zone(0));
  await tx.avancer(20);
  tx.App.panneau('general');
  await tx.avancer(20);
  await tx.cliquer('#detail [data-action="effacerHistorique"]');
  await tx.calme(2);
  await tx.cliquer('#dlg-confirm [data-dlg="oui"]');
  await tx.avancer(50);
  assert.ok(tx.aDit('Historique effacé.'));
  // Les mesures de 30 jours (page Exports) reprennent aussi l'historique noté ici.
  const ex = await courbes({ idb: { semer: [{ id: ID, e: T - 7200, t1: 2700, c1: 3000, t2: 2200, c2: 2400 }] } });
  ex.App.reglagesApp('exports');
  await ex.avancer(50);
  await ex.cliquer('#reglages [data-action="exCsv"]');
  await ex.jusqua(() => !!ex.$('#reglages [data-action="exPartager"][data-quoi="csv"]'));
  assert.match(ex.texte('#reglages [data-r="csv"]'), /\d/);
});
