'use strict';
/* Rapport de rodage détaillé (lib/rodage.js, et sa route dans lib/atelier.js) :
   une journée de rodage simulée minute par minute, avec ses accrocs (pointe
   de la sonde, zone qui cesse de chauffer, zone chaude sans chauffer, tapis
   à fond qui ne suffit pas, alertes, trou, signal faible, mémoire qui baisse,
   redémarrage, coupure, absence, mise à jour, plantage) ; puis chaque cas
   limite des paliers, des montées et descentes et des points à vérifier.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { Atelier } = require('../lib/atelier');
const { Historique } = require('../lib/historique');
const { Evenements } = require('../lib/evenements');
const R = require('../lib/rodage');

const ID = 'terraR0DAG1';
const SEUILS = { tolerance: 0.5, dansTolerance: 95, depassement: 1, couverture: 95, miseEnTemperatureMin: 90 };
const DEBUT = Date.parse('2026-11-20T09:00:00Z');

function dossierTemp(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-rodage-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

// Une journée de rodage : consignes 32/26 °C (zone 1) et 28/24 °C (zone 2),
// jour à 8 h et nuit à 20 h (heure UTC du test), rampes de 45 minutes ; un
// modèle simple de plaque, une régulation proportionnelle, un bruit tiré
// d'une graine fixe. Les accrocs sont posés aux minutes dites.
function journee() {
  let graine = 7;
  const bruit = () => ((graine = (graine * 16807) % 2147483647) / 2147483647 - 0.5);
  const T = [2100, 2100];
  const pts = [];
  for (let m = 0; m < 1440; m++) {
    const t = DEBUT / 1000 + m * 60;
    const h = (t / 3600) % 24;
    const consignes = [[3200, 2600], [2800, 2400]].map(([j, n]) => {
      if (h >= 8 && h < 8.75) return Math.round(n + (j - n) * (h - 8) / 0.75);
      if (h >= 20 && h < 20.75) return Math.round(j + (n - j) * (h - 20) / 0.75);
      return h >= 8 && h < 20 ? j : n;
    });
    const demande = [], al = [0, 0];
    for (let z = 0; z < 2; z++) {
      const e = (consignes[z] - T[z]) / 100;
      let d = Math.max(0, Math.min(1, 0.35 + e * 0.8));
      if (z === 1 && m >= 600 && m < 640) d = 0;                      // zone 2 cesse de chauffer 40 min
      if (z === 1 && m >= 1000 && m < 1040) d = 0;                    // zone 2 chauffée d'ailleurs, la nuit
      if (z === 0 && m >= 1100 && m < 1130) d = 1;                    // zone 1 à fond sans y arriver
      T[z] += 100 * (d * 0.9 - (T[z] / 100 - 21) * 0.028) + bruit() * 12;
      if (z === 1 && m >= 1000 && m < 1040) T[z] = consignes[z] + 120;
      if (z === 0 && m >= 1100 && m < 1130) T[z] = consignes[z] - 100;
      demande.push(Math.round(d * 100));
    }
    const t1 = m >= 300 && m < 303 ? T[0] + 150 : T[0];             // pointe de la sonde 1 : +1,5 °C
    if (m >= 1000 && m < 1005) al[0] = 2;
    if (m >= 1200 && m < 1203) al[1] = 1;
    if (m >= 1300 && m < 1311) al[1] = 3;
    pts.push([t, Math.round(t1), consignes[0], Math.round(T[1]), consignes[1], demande[0], demande[1], demande[0], demande[1], al[0], al[1],
      m >= 900 && m < 912 ? -84 : -61, 180000 - m * 20, m * 60]);
  }
  pts.splice(700, 18);                                              // 18 minutes sans mesures
  return pts;
}

function ecrireHistorique(d, pts) {
  const parJour = new Map();
  for (const p of pts) {
    const j = new Date(p[0] * 1000).toISOString().slice(0, 10);
    if (!parJour.has(j)) parJour.set(j, []);
    parJour.get(j).push(JSON.stringify(p));
  }
  fs.mkdirSync(path.join(d, 'historique', ID), { recursive: true });
  for (const [j, l] of parJour) fs.writeFileSync(path.join(d, 'historique', ID, `${j}.ndjson`), l.join('\n') + '\n');
}
function ecrireEvenements(d, evts) {
  fs.mkdirSync(path.join(d, 'evenements', ID), { recursive: true });
  fs.writeFileSync(path.join(d, 'evenements', ID, '2026-11.ndjson'), evts.map(e => JSON.stringify(e)).join('\n') + '\n');
}
const iso = ms => new Date(ms).toISOString();
const H = 3600000;

function atelier(t) {
  const d = dossierTemp(t);
  let maintenant = DEBUT + 24 * H + 60000;
  const broker = Object.assign(new EventEmitter(), { flotte: {} });
  const a = new Atelier(d, { cleSecrete: 'secret', broker, historique: new Historique(d), evenements: new Evenements(d), journal: () => {},
    maintenant: () => maintenant, delaiAlertesMs: 60000 });
  a.brancher(broker);
  t.after(() => a.arreter());
  return { a, d, broker, avancer: ms => { maintenant += ms; } };
}

test('rodage détaillé : une journée, ses paliers, ses rampes et ses accrocs, datés', async t => {
  const { a, d, broker } = atelier(t);
  ecrireHistorique(d, journee());
  ecrireEvenements(d, [
    { t: iso(DEBUT - H), type: 'redemarrage' },                                             // avant le rodage : écarté
    { t: iso(DEBUT + 5 * H), type: 'redemarrage', reset: 'brownout', demarrage: iso(DEBUT + 5 * H - 30000), pendant: 'chauffe', version: '3.6.0' },
    { t: iso(DEBUT + 7 * H), type: 'hors ligne' }, { t: iso(DEBUT + 7 * H + 600000), type: 'en ligne' },
    { t: iso(DEBUT + 11 * H + 60000), type: 'coupure', de: iso(DEBUT + 11 * H + 40 * 60000), a: iso(DEBUT + 11 * H + 58 * 60000), dureeS: 1080, cause: 'secteur' },
    { t: iso(DEBUT + 12 * H), type: 'maj', etape: 'ok', version: '3.6.1' },
    { t: iso(DEBUT + 13 * H), type: 'plantage', quand: iso(DEBUT + 13 * H - 5000), resume: 'LoadProhibited' },
    { t: iso(DEBUT + 20 * H), type: 'defaut', zone: 2, libelle: 'SONDE' }, { t: iso(DEBUT + 20 * H + 180000), type: 'retabli', zone: 2 },
    { t: iso(DEBUT + 21 * H), type: 'commande', action: 'etat' },                          // pas un repère du rodage
    { t: iso(DEBUT + 22 * H), type: 'hors ligne' }
  ]);
  broker.flotte[ID] = { zones: { 0: { plaque: '1', plaque_gain: 15.6, plaque_retard: 40 }, 1: { plaque: '0', plaque_gain: '14.90', plaque_retard: 'x' } } };
  const s = { id: ID, etat: 'actif', etape: 4, liaison: 'serveur', rodage: { debut: DEBUT, fin: DEBUT + 24 * H, incidents: [] } };
  a.d.socles[ID] = s;
  const r = a.rapportRodage(s, null, { detail: true });
  const [z1, z2] = r.zones;

  // Paliers : jour, nuit, et le début du jour suivant ; chiffres du régime.
  assert.deepEqual(z1.paliers.map(p => [p.nom, p.consigne, new Date(p.de).toISOString().slice(11, 16)]),
    [['jour', 32, '09:00'], ['nuit', 26, '20:58'], ['jour', 32, '08:45']]);
  assert.deepEqual(z2.paliers.map(p => [p.nom, p.consigne]), [['jour', 28], ['nuit', 24], ['jour', 28]]);
  const jour2 = z2.paliers[0];
  assert.ok(jour2.dansTolerance < 95 && jour2.sousConsigneMax > 4, `la zone 2 qui ne chauffe plus pèse sur son palier (${jour2.dansTolerance} %, −${jour2.sousConsigneMax} °C)`);
  assert.ok(z1.paliers[0].chauffe > z1.paliers[1].chauffe, 'il faut plus de chauffe au palier de jour');
  for (const p of z1.paliers) for (const k of ['ecartMoyen', 'biais', 'ecartType', 'min', 'max', 'depassementMax', 'sousConsigneMax', 'chauffe', 'demande']) assert.equal(typeof p[k], 'number', k);
  // Montées et descentes : la mise en température, la rampe du soir, celle du matin.
  assert.deepEqual(z1.transitions.map(x => [x.type, x.sens, x.depuis > 21 && x.depuis < 23 ? 'atelier' : x.depuis, x.vers, x.atteinte]),
    [['demarrage', 'montee', 'atelier', 32, true], ['rampe', 'descente', 32, 26, true], ['rampe', 'montee', 26, 32, true]]);
  const [dem, soir, matin] = z1.transitions;
  assert.equal(dem.arriveeMin, z1.miseEnTemperatureMin, 'la mise en température, comptée comme au verdict');
  assert.ok(dem.vitesse > 0.5 && soir.vitesse < 0 && matin.vitesse > 0);
  assert.ok(soir.rampeMin >= 45 && matin.rampeMin >= 44 && matin.suiviMoyen !== null && matin.suiviMax >= matin.suiviMoyen);
  assert.equal(matin.nom, 'jour');
  // États minute par minute, pour la bande sous la courbe.
  assert.deepEqual([...new Set(z1.etats.map(e => e[2]))].sort(), ['F', 'H', 'R', 'T']);
  assert.ok(z2.etats.some(e => e[2] === 'A'));
  // Le régime en plus de la synthèse.
  assert.ok(z2.ecartType > z1.ecartType && z2.horsTolerance.plusLongueMin >= 30, JSON.stringify(z2.horsTolerance));
  assert.ok(z1.chauffeRegime > z2.chauffeRegime);
  // La plaque publiée par le socle : apprise ou non, gain et retard.
  assert.deepEqual([z1.plaque, z2.plaque], [{ appris: true, gain: 15.6, retard: 40 }, { appris: false, gain: 14.9, retard: null }]);
  // Événements du rodage, datés à leur instant vrai.
  assert.deepEqual(r.evenements.map(e => e.texte), ['redémarrage (brownout), pendant : chauffe', 'hors ligne', 'de retour en ligne', 'coupure de courant de 18 min (secteur)',
    'mise à jour 3.6.1 : ok', 'plantage : LoadProhibited', 'zone 2 en défaut (SONDE)', 'zone 2 : rétabli', 'hors ligne']);
  assert.equal(r.evenements[0].t, DEBUT + 5 * H - 30000);
  assert.deepEqual([r.evenements[3].t, r.evenements[3].a], [DEBUT + 11 * H + 40 * 60000, DEBUT + 11 * H + 58 * 60000]);
  // Points à vérifier : chaque accroc, à sa minute.
  const textes = r.points.map(p => `${p.niveau} ${new Date(p.t).toISOString().slice(11, 16)} ${p.texte}`);
  const attendus = [
    /^grave 14:00 zone 1 : 3 min hors de ±0,5 °C, jusqu'à \+1,\d+ °C \(consigne 32 °C\)$/,
    /^grave \d\d:\d\d zone 2 : \d+ min hors de ±0,5 °C, jusqu'à −[34],\d+ °C \(consigne 28 °C\)$/,
    /^grave \d\d:\d\d zone 2 : \+1,2 °C au-dessus de sa consigne sans chauffer pendant \d+ min : tapis alimenté à tort, ou chauffée par la zone voisine \?$/,
    /^grave \d\d:\d\d zone 1 : sous sa consigne tapis à fond pendant \d+ min \(jusqu'à −1 °C\) : tapis trop faible ou mal posé \?$/,
    /^attention 01:40 zone 1 : alerte « trop chaud » pendant 5 min$/,
    /^grave 05:00 zone 2 : en défaut pendant 3 min$/,
    /^attention 06:40 zone 2 : alerte « dérive » \(consigne pas tenue\) pendant 11 min$/,
    /^attention \d\d:\d\d pas de mesures pendant 1\d min \(socle éteint, hors réseau, ou serveur arrêté\)$/,
    /^grave 13:59 redémarrage \(brownout\), pendant : chauffe$/,
    /^attention 16:00 hors ligne pendant 10 min$/,
    /^grave 20:40 coupure de courant de 18 min \(secteur\)$/,
    /^info 21:00 mise à jour 3\.6\.1 : ok$/,
    /^grave 21:59 plantage : LoadProhibited$/,
    /^attention 07:00 hors ligne$/,
    /^attention 00:00 signal Wi-Fi faible pendant 12 min \(-84 dBm au pire\)$/,
    /^attention \d\d:\d\d mémoire libre en baisse : 175 Ko au début, 148 Ko à la fin \(fuite \?\)$/,
    /^attention 09:00 zone 2 : plaque pas apprise à la fin du rodage/
  ];
  for (const re of attendus) assert.ok(textes.some(x => re.test(x)), `${re} parmi :\n${textes.join('\n')}`);
  assert.deepEqual(r.pointsResume, { grave: r.points.filter(p => p.niveau === 'grave').length, attention: r.points.filter(p => p.niveau === 'attention').length,
    info: r.points.filter(p => p.niveau === 'info').length });
  assert.equal(r.pointsTotal, r.points.length);
  assert.ok(r.points.every((p, i) => !i || r.points[i - 1].t <= p.t), 'dans l\'ordre du temps');
  // Le verdict s'appuie toujours sur la synthèse.
  assert.ok(r.problemes.includes('zone 1 : jusqu\'à +1,5 °C au-dessus de sa consigne') || r.problemes.some(x => /^zone 1 : jusqu'à \+1,\d+ °C au-dessus de sa consigne$/.test(x)), r.problemes.join(' | '));

  // Sans détail (ce que garde la fiche) : la synthèse, la plaque, le compte des points.
  const court = a.rapportRodage(s);
  assert.equal(court.zones[0].paliers, undefined);
  assert.equal(court.points, undefined);
  assert.deepEqual(court.pointsResume, r.pointsResume);
  assert.deepEqual(court.zones[1].plaque, { appris: false, gain: 14.9, retard: null });

  // Le verdict garde la plaque de l'instant : réapprise plus tard, le rapport ne bouge pas.
  broker.flotte[ID].zones[0] = { plaque: '1', plaque_gain: 9, plaque_retard: 80 };
  s.rodage.verdict = { ok: false, texte: 'x', t: DEBUT + 24 * H };
  s.rodage.rapport = court;
  court.zones[0].plaque = { appris: true, gain: 15.6, retard: 40 };
  const res = {};
  const api = { json(x, code, corps) { x.code = code; x.corps = corps; }, erreur(x, code, m) { x.code = code; x.corps = { erreur: m }; } };
  await a.traiter(api, {}, res, 'GET', `/api/atelier/socles/${ID}/rodage`, new URL(`http://x/api/atelier/socles/${ID}/rodage`), { qui: 'noe', role: 'atelier' });
  assert.equal(res.code, 200);
  assert.deepEqual(res.corps.rapport.zones[0].plaque, { appris: true, gain: 15.6, retard: 40 });
  assert.ok(res.corps.rapport.zones[0].paliers.length === 3 && res.corps.rapport.points.length > 10);
  // Un socle sans plaque publiée (firmware d'avant), ou sans état : pas de plaque.
  broker.flotte[ID].zones = { 0: { temp: 30 } };
  delete s.rodage.verdict;
  assert.equal(a.rapportRodage(s).zones[0].plaque, undefined);
  broker.flotte[ID].zones = { 0: { plaque_gain: 12 }, 1: null };
  assert.deepEqual(a.rapportRodage(s).zones.map(z => z.plaque), [{ appris: null, gain: 12, retard: null }, undefined]);
  delete broker.flotte[ID];
  assert.equal(a.rapportRodage(s).zones[0].plaque, undefined);
});

// Des points minute : [t (min), t1, c1, d1, t2, c2, d2, h1, h2, al1, al2, rssi, mémoire] (zone 2 absente
// par défaut ; la part de chauffe suit la demande).
const minutes = (lignes, t0 = DEBUT / 1000) => lignes.map(([m, t1, c1, d1 = 50, t2 = null, c2 = null, d2 = 50, h1 = d1, h2 = d2, al1 = 0, al2 = 0, rssi = null, mem = null]) =>
  [t0 + m * 60, t1, c1, t2, c2, d1, d2, h1, h2, al1, al2, rssi, mem, null]);
const serie = (de, a, f) => { const r = []; for (let m = de; m < a; m++) r.push([m, ...f(m)]); return r; };

test('rodage : paliers et montées dans chaque cas limite', () => {
  // Une seule consigne : un palier sans nom ; aucune mesure en régime (toujours en route) : chiffres vides.
  let pts = minutes(serie(0, 30, m => [2000 + m, 3000]));
  let { zone } = R.analyserZone(pts, 0, SEUILS, DEBUT / 1000);
  assert.deepEqual(zone.paliers.map(p => [p.nom, p.regimeMin, p.dansTolerance, p.biais, p.min, p.chauffe]), [[null, 0, null, null, null, null]]);
  assert.deepEqual([zone.biais, zone.ecartType, zone.chauffeRegime, zone.horsTolerance], [null, null, null, { episodes: 0, minutes: 0, plusLongueMin: 0 }]);
  assert.deepEqual(zone.transitions.map(x => [x.type, x.atteinte, x.arriveeMin, x.vitesse, x.depassement, x.nom]), [['demarrage', false, null, null, null, null]]);
  assert.deepEqual(R.analyserZone(pts, 1, SEUILS, DEBUT / 1000), { zone: { zone: 2, points: 0 }, episodes: null }, 'une zone sans mesure');
  const jamais = R.pointsAVerifier({ zones: [zone], episodes: [R.analyserZone(pts, 0, SEUILS, DEBUT / 1000).episodes], seuils: SEUILS, pts, trous: [], evenements: [],
    debutMs: DEBUT, finMs: DEBUT, minutes: 30 });
  assert.deepEqual(jamais.points.map(p => `${p.niveau} ${p.texte}`), ['grave zone 1 : jamais à sa consigne de 30 °C (à ±0,5 °C)']);
  // Trop chaude au départ, déjà à la consigne la première minute suivante : une descente, sans vitesse.
  pts = minutes([[0, 3100, 3000, 50, 2600, 2600], ...serie(1, 20, () => [3020, 3000, 50, 2600, 2600])]);
  ({ zone } = R.analyserZone(pts, 0, SEUILS, DEBUT / 1000));
  assert.deepEqual(zone.transitions.map(x => [x.type, x.sens, x.arriveeMin, x.vitesse]), [['demarrage', 'descente', 1, -0.8]]);
  assert.deepEqual(R.analyserZone(pts, 1, SEUILS, DEBUT / 1000).zone.transitions, [], 'la zone 2, déjà à sa consigne : pas de mise en température');
  // Mise en température atteinte dès la première minute (hors tolérance à la seconde) : arrivée sans vitesse.
  const sansPalier = minutes([[0, 2400, 3000], [1, 2980, 3000]]);
  ({ zone } = R.analyserZone(sansPalier, 0, SEUILS, DEBUT / 1000 - 60));
  assert.deepEqual([zone.paliers, zone.transitions[0].arriveeMin, zone.transitions[0].vitesse], [[], 2, 5.8]);
  // Trois niveaux (jour, nuit, et un réglage entre les deux), un petit changement (moins de 0,25 °C) qui n'est pas une montée,
  // un saut jamais atteint en montée, une descente jamais atteinte, une rampe suivie, des chauffes inconnues.
  pts = minutes([
    ...serie(0, 40, () => [3000, 3000, 50, null, null, 50, null, null]),      // 30 °C (réglage), chauffe inconnue
    ...serie(40, 80, () => [3010, 3010]),                         // +0,1 °C : pas une montée
    ...serie(80, 120, () => [3000, 3200]),                        // saut vers 32 °C jamais atteint
    ...serie(120, 130, m => [3000 - 30 * (m - 120), 3200 - 60 * (m - 119)]),   // rampe vers 26 °C
    ...serie(130, 180, () => [2800, 2600, 0]),                    // jamais redescendue (atelier chaud)
    ...serie(180, 200, () => [3000, 3000])
  ]);
  ({ zone } = R.analyserZone(pts, 0, SEUILS, DEBUT / 1000));
  assert.deepEqual(zone.paliers.map(p => [p.consigne, p.nom]), [[30, null], [30.1, null], [32, 'jour'], [26, 'nuit'], [30, null]]);
  assert.deepEqual(zone.transitions.map(x => [x.type, x.sens, x.depuis, x.vers, x.atteinte, x.suiviMoyen === null]),
    [['saut', 'montee', 30.1, 32, false, true], ['rampe', 'descente', 32, 26, false, false], ['saut', 'montee', 26, 30, true, true]]);
  assert.equal(zone.transitions[2].retardMin, 0);
  // Les points de ces montées : jamais atteinte (à surveiller), jamais redescendue (pour information).
  const { points } = R.pointsAVerifier({ zones: [zone, { zone: 2, points: 0 }], episodes: [R.analyserZone(pts, 0, SEUILS, DEBUT / 1000).episodes, null],
    seuils: SEUILS, pts, trous: [], evenements: [], debutMs: DEBUT, finMs: DEBUT + 200 * 60000, minutes: 200 });
  const t = points.map(p => `${p.niveau} ${p.texte}`);
  assert.ok(t.includes('attention zone 1 : 32 °C jamais atteints après la montée depuis 30,1 °C'), t.join('\n'));
  assert.ok(t.includes('info zone 1 : jamais redescendue à 26 °C (atelier plus chaud que la consigne ?)'), t.join('\n'));
  assert.ok(t.includes('grave zone 2 : aucune mesure de tout le rodage'), t.join('\n'));
});

test('rodage : arrivées en retard, épisodes à égalité, alertes, mémoire basse, liste plafonnée', () => {
  // Une montée par saut atteinte 40 min après : en retard ; mise en température trop lente.
  let pts = minutes([
    ...serie(0, 100, m => [2000 + 12 * m, 3200, 100]),             // 20 → 32 °C en 100 min (plus de 90 min : grave)
    ...serie(100, 140, () => [3200, 3200, 40]),
    ...serie(140, 200, m => [2600 + 5 * (m - 140), 2600, 0]),     // nuit, la zone suit
    ...serie(200, 260, m => [2600 + 10 * (m - 200), 3200, 100]),  // saut vers 32 : atteint 55 min après
    ...serie(260, 300, () => [3200, 3200, 40])
  ]);
  let a = R.analyserZone(pts, 0, SEUILS, DEBUT / 1000);
  let r = R.pointsAVerifier({ zones: [a.zone], episodes: [a.episodes], seuils: SEUILS, pts, trous: [], evenements: [], debutMs: DEBUT, finMs: DEBUT + 300 * 60000, minutes: 300 });
  let t = r.points.map(p => `${p.niveau} ${p.texte}`);
  assert.ok(t.some(x => /^grave zone 1 : 32 °C atteints en 9\d min \(plus de 90\)$/.test(x)), t.join('\n'));
  assert.ok(t.some(x => /^attention zone 1 : 32 °C atteints 5\d min après la fin du changement de consigne$/.test(x)), t.join('\n'));
  // Une rampe atteinte en retard le dit aussi.
  pts = minutes([
    ...serie(0, 30, () => [2600, 2600, 10]),
    ...serie(30, 40, m => [2600, 2600 + 60 * (m - 29), 100]),
    ...serie(40, 120, m => [2600 + 8 * (m - 40), 3200, 100]),
    ...serie(120, 140, () => [3200, 3200, 40])
  ]);
  a = R.analyserZone(pts, 0, SEUILS, DEBUT / 1000);
  r = R.pointsAVerifier({ zones: [a.zone], episodes: [a.episodes], seuils: SEUILS, pts, trous: [], evenements: [], debutMs: DEBUT, finMs: DEBUT, minutes: 140 });
  assert.ok(r.points.some(p => /^zone 1 : 32 °C atteints \d+ min après la fin de la rampe$/.test(p.texte)), r.points.map(p => p.texte).join('\n'));
  // Épisodes à égalité (même gravité, même durée, même écart) : dans l'ordre du temps ; un épisode
  // court et faible (pour information) ; un épisode coupé par un trou ; alertes « trop chaud » et dérive.
  pts = minutes([
    ...serie(0, 10, () => [3000, 3000, 50]),
    [10, 3060, 3000], [11, 3060, 3000], [12, 3060, 3000], ...serie(13, 20, () => [3000, 3000]),
    [20, 3060, 3000], [21, 3060, 3000], [22, 3060, 3000], ...serie(23, 30, () => [3000, 3000]),
    [30, 3070, 3000], ...serie(31, 40, () => [3000, 3000]),
    [40, 3080, 3000], [45, 3090, 3000], ...serie(46, 60, m => [3000, 3000, 50, null, null, 50, 50, 50, m < 50 ? 2 : m < 52 ? 3 : 0, 0, -50, m < 55 ? 20000 - m : 25000])
  ]);
  a = R.analyserZone(pts, 0, SEUILS, DEBUT / 1000);
  r = R.pointsAVerifier({ zones: [a.zone], episodes: [a.episodes], seuils: SEUILS, pts, trous: [], evenements: [], debutMs: DEBUT, finMs: DEBUT, minutes: 60 });
  t = r.points.map(p => `${p.niveau} ${new Date(p.t).toISOString().slice(11, 16)} ${p.texte}`);
  assert.deepEqual(t.filter(x => / hors de /.test(x)), [
    'attention 09:10 zone 1 : 3 min hors de ±0,5 °C, jusqu\'à +0,6 °C (consigne 30 °C)',
    'attention 09:20 zone 1 : 3 min hors de ±0,5 °C, jusqu\'à +0,6 °C (consigne 30 °C)',
    'info 09:30 zone 1 : 1 min hors de ±0,5 °C, jusqu\'à +0,7 °C (consigne 30 °C)',
    'info 09:40 zone 1 : 1 min hors de ±0,5 °C, jusqu\'à +0,8 °C (consigne 30 °C)',
    'info 09:45 zone 1 : 1 min hors de ±0,5 °C, jusqu\'à +0,9 °C (consigne 30 °C)']);
  assert.ok(t.includes('attention 09:46 zone 1 : alerte « trop chaud » pendant 4 min') && t.includes('attention 09:50 zone 1 : alerte « dérive » (consigne pas tenue) pendant 2 min'), t.join('\n'));
  assert.ok(t.includes('attention 09:54 mémoire libre au plus bas : 19 Ko'), t.join('\n'));
  // Plus de 150 points : les plus graves d'abord, puis dans l'ordre du temps ; deux au même instant, le plus grave d'abord.
  const trous = []; for (let i = 0; i < 400; i++) trous.push([DEBUT / 1000 + i * 600, DEBUT / 1000 + i * 600 + 400]);
  const evenements = []; for (let i = 0; i < 160; i++) evenements.push({ t: DEBUT + i * 600000, type: 'redemarrage', texte: 'redémarrage' });
  evenements.push({ t: DEBUT, type: 'maj', texte: 'mise à jour' }, { t: DEBUT + 1000, type: 'en ligne', texte: 'de retour en ligne' });
  r = R.pointsAVerifier({ zones: [], episodes: [], seuils: SEUILS, pts: [], trous, evenements, debutMs: DEBUT, finMs: DEBUT, minutes: 9000 });
  assert.equal(r.points.length, 150);
  assert.ok(r.points.every(p => p.niveau === 'grave'));
  assert.deepEqual(r.resume, { grave: 160, attention: 10, info: 1 });
  assert.equal(r.total, 171);
  const deux = R.pointsAVerifier({ zones: [], episodes: [], seuils: SEUILS, pts: [], trous: [[DEBUT / 1000, DEBUT / 1000 + 400]], evenements: [{ t: DEBUT, type: 'coupure', texte: 'coupure' }], debutMs: DEBUT, finMs: DEBUT, minutes: 9 });
  assert.deepEqual(deux.points.map(p => p.niveau), ['grave', 'attention']);
});

test('rodage : écarts modestes (à surveiller, pas graves), chauffe et demande inconnues', () => {
  // Plus chaude sans chauffer de +0,8 °C (sous le dépassement permis) ; tapis à fond quelques minutes sur un long rodage.
  const pts = minutes([
    ...serie(0, 20, () => [3000, 3000, 30]),
    ...serie(20, 45, () => [3080, 3000, 0]),
    ...serie(45, 60, () => [3000, 3000, 30]),
    ...serie(60, 70, () => [2920, 3000, 100]),
    ...serie(70, 90, () => [3000, 3000, 30])
  ]);
  const a = R.analyserZone(pts, 0, SEUILS, DEBUT / 1000);
  const r = R.pointsAVerifier({ zones: [a.zone], episodes: [a.episodes], seuils: SEUILS, pts, trous: [], evenements: [], debutMs: DEBUT, finMs: DEBUT, minutes: 100000 });
  const t = r.points.map(p => `${p.niveau} ${p.texte}`);
  assert.ok(t.includes('attention zone 1 : +0,8 °C au-dessus de sa consigne sans chauffer pendant 10 min : tapis alimenté à tort, ou chauffée par la zone voisine ?'), t.join('\n'));
  assert.ok(t.includes('attention zone 1 : sous sa consigne tapis à fond pendant 5 min (jusqu\'à −0,8 °C) : tapis trop faible ou mal posé ?'), t.join('\n'));
  // Ni chauffe ni demande publiées (firmware ancien) : moyennes inconnues.
  const sans = minutes(serie(0, 20, () => [3000, 3000, null, null, null, null]));
  const z = R.analyserZone(sans, 0, SEUILS, DEBUT / 1000).zone;
  assert.deepEqual([z.chauffeMoyenne, z.demandeMoyenne, z.chauffeRegime, z.paliers[0].chauffe, z.paliers[0].demande], [null, null, null, null, null]);
});

test('rodage : événements datés, suites coupées par un trou, médiane', () => {
  const debut = DEBUT, fin = DEBUT + 10 * H;
  const e = R.evenementsDuRodage([
    { t: iso(debut + H), type: 'redemarrage', demarrage: 'pas une date' },
    { t: iso(debut + 2 * H), type: 'coupure', dureeS: 'x', a: 'jamais' },
    { t: iso(debut + 3 * H), type: 'maj', etape: '', detail: 'signature refusée' },
    { t: iso(debut + 4 * H), type: 'plantage' },
    { t: iso(debut + 5 * H), type: 'defaut', zone: 1 },
    { t: iso(debut + 6 * H), type: 'trop_chaud', zone: '2' },
    { t: iso(debut + 6 * H + 1), type: 'derive' },
    { t: iso(fin + 1), type: 'hors ligne' }
  ], debut, fin);
  assert.deepEqual(e.map(x => x.texte), ['redémarrage', 'coupure de courant', 'mise à jour : ? (signature refusée)', 'plantage', 'zone 1 en défaut', 'trop chaud', 'dérive']);
  assert.equal(e[0].t, debut + H, 'un instant de démarrage illisible : l\'heure de la note');
  assert.equal(e[1].a, undefined);
  assert.equal(R.instantEvenement({ t: 'jamais', type: 'hors ligne' }), NaN);
  // Plus de 300 repères : les plus récents.
  const beaucoup = []; for (let i = 0; i < 310; i++) beaucoup.push({ t: iso(debut + i * 1000), type: 'en ligne' });
  const garde = R.evenementsDuRodage(beaucoup, debut, fin);
  assert.deepEqual([garde.length, garde[0].t], [300, debut + 10000]);
  // Une suite coupée par plus de trois minutes sans mesure : deux suites.
  assert.deepEqual(R.suites([[0], [60], [400], [460], [520]], i => i !== 4), [[0, 1], [2, 3]]);
  assert.deepEqual([R.mediane([3, 1, 2]), R.mediane([4, 1, 3, 2])], [2, 2.5]);
  assert.deepEqual([R.duree(59 * 60000), R.duree(H), R.duree(H + 5 * 60000)], ['59 min', '1 h', '1 h 05']);
});
