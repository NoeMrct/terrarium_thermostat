'use strict';
/* Le rapport de rodage détaillé dans la fiche (app/atelier.js), dans jsdom :
   courbe zoomable (molette, glisser, double-clic, périodes, clavier), survol
   et bulle, points à vérifier (liste, filtres, repères sur la courbe),
   paliers, montées et descentes, plaque comparée au lot, exports JSON et CSV ;
   l'élément gardé d'un redessin à l'autre (focus compris) ; puis les cas
   limites : synthèse seule, courbe seule, long rodage, vues sans mesure.
     node --test outils/recoins/atelier-rodage.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../../serveur/lib/rodage');
const { attendre, jusqua, fiche, registre, atelier, posteConnecte, bouton, CLE } = require('./atelier-outils');

const ID = 'terraR0DAG1';
const SEUILS = { tolerance: 0.5, dansTolerance: 95, depassement: 1, couverture: 95, miseEnTemperatureMin: 90 };
const H = 3600000;

// Une journée de rodage simulée (comme le test du serveur) : jour et nuit,
// rampes, pointe de la sonde 1, zone 2 qui cesse de chauffer puis chauffée
// d'ailleurs, zone 1 à fond, alertes, trou de 18 min, signal faible.
function journee(debutS) {
  let graine = 7;
  const bruit = () => ((graine = (graine * 16807) % 2147483647) / 2147483647 - 0.5);
  const T = [2100, 2100], pts = [];
  for (let m = 0; m < 1440; m++) {
    const t = debutS + m * 60, h = Math.floor(m / 60 + 10) % 24 + (m % 60) / 60;
    const cs = [[3200, 2600], [2800, 2400]].map(([j, n]) => {
      if (h >= 8 && h < 8.75) return Math.round(n + (j - n) * (h - 8) / 0.75);
      if (h >= 20 && h < 20.75) return Math.round(j + (n - j) * (h - 20) / 0.75);
      return h >= 8 && h < 20 ? j : n;
    });
    const dm = [], al = [0, 0];
    for (let z = 0; z < 2; z++) {
      let d = Math.max(0, Math.min(1, 0.35 + (cs[z] - T[z]) / 100 * 0.8));
      if (z === 1 && ((m >= 600 && m < 640) || (m >= 1000 && m < 1040))) d = 0;
      if (z === 0 && m >= 1100 && m < 1130) d = 1;
      T[z] += 100 * (d * 0.9 - (T[z] / 100 - 21) * 0.028) + bruit() * 12;
      if (z === 1 && m >= 1000 && m < 1040) T[z] = cs[z] + 120;
      if (z === 0 && m >= 1100 && m < 1130) T[z] = cs[z] - 100;
      dm.push(Math.round(d * 100));
    }
    if (m >= 1000 && m < 1005) al[0] = 2;
    if (m >= 1200 && m < 1203) al[1] = 1;
    pts.push([t, Math.round(m >= 300 && m < 303 ? T[0] + 150 : T[0]), cs[0], Math.round(T[1]), cs[1], dm[0], dm[1], dm[0], dm[1], al[0], al[1],
      m >= 900 && m < 912 ? -84 : -61, 180000 - m * 20, m * 60]);
  }
  pts.splice(700, 18);
  return pts;
}
// Le rapport détaillé que rendrait le serveur pour ces mesures (lib/rodage.js).
function rapportDe(pts, debutS, finS, plaques) {
  const an = [0, 1].map(z => R.analyserZone(pts, z, SEUILS, debutS));
  const zones = an.map(x => x.zone);
  zones.forEach((z, i) => { if (plaques[i]) z.plaque = plaques[i]; });
  const iso = ms => new Date(ms).toISOString();
  const evenements = R.evenementsDuRodage([{ t: iso(debutS * 1000 + 5 * H), type: 'redemarrage', reset: 'brownout', demarrage: iso(debutS * 1000 + 5 * H - 30000) },
    { t: iso(debutS * 1000 + 7 * H), type: 'hors ligne' }, { t: iso(debutS * 1000 + 7 * H + 600000), type: 'en ligne' }], debutS * 1000, finS * 1000);
  const trous = [[pts[699][0], pts[700][0]]];
  const pav = R.pointsAVerifier({ zones, episodes: an.map(x => x.episodes), seuils: SEUILS, pts, trous, evenements, debutMs: debutS * 1000, finMs: finS * 1000, minutes: 1440 });
  return { t: finS * 1000, debut: debutS * 1000, fin: finS * 1000, minutes: 1440, seuils: SEUILS, couverture: 98.8, sansDonneesMin: 18, trous: [], trousTotal: 1, zones,
    redemarrages: 1, horsLigne: 1, coupures: 0, rssi: { min: -84, moyenne: -61 }, memoireMin: 151000,
    pointsResume: pav.resume, points: pav.points, pointsTotal: pav.total + 3, evenements, problemes: ['zone 1 : jusqu\'à +1,49 °C au-dessus de sa consigne'] };
}
// Les autres socles du lot : leurs plaques, leurs essais, leur régime.
const duLot = (n, z1 = {}) => Array.from({ length: n }, (_, k) => fiche(`terraL0T00${k}`, { etape: 5, etat: 'pret', liaison: 'serveur',
  chauffe: [{ zone: 1, ok: true, pente: 0.8 + k * 0.02, texte: 'ok' }, { zone: 2, ok: true, pente: 0.7, texte: 'ok' }],
  rodage: { debut: 1, fin: 2, incidents: [], verdict: { ok: true, texte: 'ok', t: 2 }, rapport: { t: 2, zones: [
    { zone: 1, dansTolerance: 99, chauffeRegime: 25 + k, plaque: { appris: true, gain: 15 + k * 0.2, retard: 38 + k }, ...z1 },
    { zone: 2, dansTolerance: 98.5, chauffeRegime: 17, plaque: { appris: true, gain: 14.5, retard: 44 } }] } } }));

const ev = (a, type, o = {}) => (type === 'wheel' ? new a.w.WheelEvent(type, { bubbles: true, cancelable: true, ...o })
  : type === 'keydown' ? new a.w.KeyboardEvent(type, { bubbles: true, cancelable: true, ...o }) : new a.w.MouseEvent(type, { bubbles: true, cancelable: true, ...o }));
// jsdom ne met rien en page : la courbe a la largeur de son viewBox (un pixel par unité).
const mettreEnPage = a => {
  a.w.SVGElement.prototype.getBoundingClientRect = function () { return { left: 0, top: 0, right: 960, bottom: 318, width: this.classList.contains('courbe-rodage') ? 960 : 0, height: 318 }; };
};
const etiquette = a => a.$('#fiche .rapport-rodage svg').getAttribute('aria-label');
const xDe = (a, t, de, aS) => 46 + 904 * (t - de) / (aS - de);

test('rapport de rodage détaillé : courbe, survol, zoom, clavier, points à vérifier, paliers, montées, plaque et lot, exports', async () => {
  const finS = Math.floor(Date.now() / 60000) * 60 - 60, debutS = finS - 86400;
  const pts = journee(debutS);
  const { a, srv } = await posteConnecte({ stockage: { [CLE]: registre([...duLot(5), fiche(ID, { etape: 4, liaison: 'serveur', chauffe: [{ zone: 1, ok: true, pente: 0.42, texte: 'ok' }, { zone: 2, ok: true, pente: 0.71, texte: 'ok' }],
    rodage: { debut: debutS * 1000, fin: finS * 1000 + 60000, incidents: [], verdict: null, seuils: SEUILS } })]) } });
  srv.d.socles[ID] = { ...a.A.registre().socles[ID], rev: ++srv.d.rev };
  srv.options.points = pts;
  srv.options.rapport = rapportDe(pts, debutS, finS, [{ appris: true, gain: 9.1, retard: 40 }, { appris: false, gain: 15.6, retard: 40 }]);
  await a.A._synchro();
  mettreEnPage(a);
  a.A.choisir(ID);
  assert.ok(await jusqua(() => a.$('#fiche .rapport-rodage .zone-graphe svg'), 4000), a.texte('#fiche').slice(0, 300));
  const t = a.texte('#fiche .rapport-rodage');
  // En tête : la tenue en régime, et le compte des points (ceux du lot compris).
  assert.match(t, /Zone 1 : à ±0,5 °C \d+,\d % du temps en régime \(écart-type 0,\d\d °C, biais [+−]0,\d\d °C\), \+1,49 °C au plus au-dessus\./);
  assert.match(t, /Points à vérifier : \d+ graves, \d+ à surveiller, 1 pour information\./);
  assert.match(t, /Et 3 autre\(s\), moins marquant\(s\)/);
  // La courbe : les périodes plus courtes que le rodage (un jour et deux minutes, jusqu'à maintenant).
  assert.deepEqual(a.$$('#fiche .barre-courbe button').map(b => b.textContent), ['Tout le rodage', '24 h', '6 h', '1 h']);
  assert.ok(a.$$('#fiche .courbe-rodage polygon.bande').length >= 2 && a.$$('#fiche .courbe-rodage rect.etat').length > 5 && a.$$('#fiche .courbe-rodage rect.h1').length > 10);
  assert.ok(a.$$('#fiche .courbe-rodage .repere').length === 3 && a.$$('#fiche .courbe-rodage rect.trou').length >= 1);
  const marques = a.$$('#fiche .courbe-rodage path.marque');
  assert.equal(marques.length, a.$$('#fiche .points-rodage li').length);
  // Paliers, montées et descentes, plaque comparée au lot.
  assert.equal(a.$$('#fiche .table-paliers tbody tr:not(.groupe)').length, 6);
  assert.match(a.texte('#fiche .table-paliers'), /jour, 32,0 °C/);
  assert.match(a.texte('#fiche .table-montees'), /Mise en température.*Descente.*rampe de \d+ min.*Montée/s);
  const plaque = a.texte('#fiche .bloc-plaque');
  assert.match(plaque, /9,1 °C\/min · lot 15,4 \(5\) · nettement plus bas que le lot : tapis faible ou mal plaqué/);
  assert.match(plaque, /pas encore apprise \(valeurs du prototype\)/);
  assert.match(plaque, /0,42 °C\/min · lot 0,84 \(5\) · nettement plus bas que le lot/);
  assert.ok(a.$$('#fiche .points-rodage li').some(li => /zone 1 : vitesse de chauffe de la plaque 9,1 °C\/min, nettement sous la médiane du lot \(15,4, 5 socles\)/.test(li.textContent)));

  // Survol : la bulle donne les valeurs exactes ; à droite, elle passe à gauche du curseur.
  const zone = a.$(`#ro-${ID}-courbe`), bulle = a.$('#fiche .bulle-graphe');
  zone.dispatchEvent(ev(a, 'pointermove', { clientX: 300 }));
  assert.ok(!bulle.hidden && /Zone 1 \d+,\d\d °C pour \d+,\d\d \([+−]\d,\d\d\) · demande \d+ % · tapis \d+ % · /.test(bulle.textContent), bulle.textContent);
  assert.match(bulle.textContent, /signal -61 dBm · mémoire \d+ Ko · en marche depuis/);
  zone.dispatchEvent(ev(a, 'pointermove', { clientX: 900 }));
  assert.ok(a.$('#fiche .courbe-rodage .curseur') && a.$$('#fiche .courbe-rodage .point-curseur').length === 2);
  zone.dispatchEvent(ev(a, 'pointerleave'));
  assert.ok(bulle.hidden && !a.$('#fiche .courbe-rodage .curseur'));

  // Molette : zoom autour du pointeur, puis dézoom ; double-clic : tout le rodage.
  const tout = etiquette(a);
  zone.dispatchEvent(ev(a, 'wheel', { deltaY: -120, clientX: 500 }));
  zone.dispatchEvent(ev(a, 'wheel', { deltaY: -120, clientX: 500 }));
  const zoome = etiquette(a);
  assert.notEqual(zoome, tout);
  zone.dispatchEvent(ev(a, 'wheel', { deltaY: 120, clientX: 500 }));
  assert.notEqual(etiquette(a), zoome);
  zone.dispatchEvent(ev(a, 'dblclick'));
  assert.equal(etiquette(a), tout);
  assert.equal(a.$(`#ro-${ID}-tout`).getAttribute('aria-pressed'), 'true');
  // Périodes : 6 h puis 1 h autour du milieu de la vue (pas de curseur), puis autour du curseur.
  await a.cliquer(`#ro-${ID}-6h`);
  assert.ok(a.$(`#ro-${ID}-6h`).getAttribute('aria-pressed') === 'true' && a.$(`#ro-${ID}-tout`).getAttribute('aria-pressed') === 'false');
  zone.dispatchEvent(ev(a, 'pointermove', { clientX: 200 }));
  await a.cliquer(`#ro-${ID}-1h`);
  assert.equal(a.$(`#ro-${ID}-1h`).getAttribute('aria-pressed'), 'true');
  // Glisser : un petit geste ne bouge rien ; plus loin, la vue suit (vers le passé).
  const avant = etiquette(a);
  zone.dispatchEvent(ev(a, 'pointerdown', { clientX: 500, button: 0 }));
  a.w.dispatchEvent(ev(a, 'pointermove', { clientX: 502 }));
  zone.dispatchEvent(ev(a, 'pointermove', { clientX: 503 }));          // pendant un glisser : pas de survol
  assert.equal(etiquette(a), avant);
  a.w.dispatchEvent(ev(a, 'pointermove', { clientX: 700 }));
  a.w.dispatchEvent(ev(a, 'pointerup', { clientX: 700 }));
  assert.notEqual(etiquette(a), avant);
  zone.dispatchEvent(ev(a, 'pointerdown', { clientX: 500, button: 2 }));   // clic droit : rien
  a.w.dispatchEvent(ev(a, 'pointerup'));
  a.w.dispatchEvent(ev(a, 'pointermove', { clientX: 10 }));              // sans glisser en cours : rien
  // Un clic sur un repère de point à vérifier : ce point ; un clic ailleurs : rien ; un geste annulé : rien.
  zone.dispatchEvent(ev(a, 'dblclick'));
  const repere = a.$('#fiche .courbe-rodage path.marque-grave');
  const i = Number(repere.getAttribute('data-i'));
  repere.dispatchEvent(ev(a, 'pointerdown', { clientX: 300, button: 0 }));
  a.w.dispatchEvent(ev(a, 'pointerup', { clientX: 300 }));
  assert.equal(a.$(`#ro-${ID}-p${i}`).getAttribute('aria-pressed'), 'true');
  assert.ok(a.$('#fiche .courbe-rodage path.marque.choisie') && !a.$('#fiche .bulle-graphe').hidden);
  zone.dispatchEvent(ev(a, 'pointerleave'));
  assert.ok(!a.$('#fiche .bulle-graphe').hidden, 'le point choisi garde son curseur');
  a.$('#fiche .courbe-rodage .grille').dispatchEvent(ev(a, 'pointerdown', { clientX: 300, button: 0 }));
  a.w.dispatchEvent(ev(a, 'pointerup', { clientX: 300 }));
  repere.dispatchEvent(ev(a, 'pointerdown', { clientX: 300, button: 0 }));
  a.w.dispatchEvent(ev(a, 'pointercancel'));
  assert.equal(a.$(`#ro-${ID}-p${i}`).getAttribute('aria-pressed'), 'true');

  // Clavier : flèches, pages, début et fin, zoom, tout le rodage, Échap ; la vue suit le curseur.
  zone.focus();
  const touche = key => zone.dispatchEvent(ev(a, 'keydown', { key }));
  touche('Escape');
  assert.ok(a.$('#fiche .bulle-graphe').hidden);
  touche('ArrowLeft');                                       // sans curseur : la fin de la vue
  touche('ArrowRight');
  touche('PageUp'); touche('PageDown'); touche('Home'); touche('End');
  assert.ok(!a.$('#fiche .bulle-graphe').hidden);
  touche('+'); touche('='); touche('-');
  touche('Escape'); touche('+');                             // sans curseur : autour du milieu
  touche('ArrowRight');                                      // sans curseur : le début de la vue
  touche('x');                                               // rien
  for (let k = 0; k < 40; k++) touche('PageDown');           // la vue suit le curseur jusqu'au bout
  assert.match(etiquette(a), new RegExp(`au ${new Date(finS * 1000).getDate().toString().padStart(2, '0')}/`));
  touche('0');
  assert.equal(etiquette(a), tout);
  // Le focus parti (pas un redessin de la fiche) : plus de curseur.
  touche('End');
  a.$(`#ro-${ID}-tout`).focus();
  await attendre(20);
  assert.ok(a.$('#fiche .bulle-graphe').hidden);
  // Le focus repris aussitôt (redessin) : le curseur reste.
  zone.focus(); touche('Home');
  a.$(`#ro-${ID}-tout`).focus(); zone.focus();
  await attendre(20);
  assert.ok(!a.$('#fiche .bulle-graphe').hidden);

  // La liste : un épisode (sa période), un événement (son instant), les filtres.
  const boutons = a.$$('#fiche .points-rodage button');
  const k = a.A._rodagesServeur().get(ID).rapport.points.length;
  const liste = boutons.map(b => b.textContent);
  const episode = boutons.find(b => /hors de ±0,5 °C/.test(b.textContent)), evenement = boutons.find(b => /redémarrage \(brownout\)/.test(b.textContent));
  await a.cliquer(episode);
  assert.ok(a.$('#fiche .courbe-rodage rect.selection') && episode.getAttribute('aria-pressed') === 'true');
  await a.cliquer(evenement);
  assert.ok(a.$('#fiche .courbe-rodage line.selection-ligne'));
  assert.match(a.texte('#fiche .bulle-graphe'), /redémarrage \(brownout\), à \d\d:\d\d.*Grave : redémarrage \(brownout\)/s);
  await a.cliquer(`#ro-${ID}-f-grave`);
  assert.ok(a.$$('#fiche .points-rodage li').every(li => li.hidden === (li.dataset.niveau !== 'grave')));
  await a.cliquer(`#ro-${ID}-f-tout`);
  assert.ok(a.$$('#fiche .points-rodage li').every(li => !li.hidden) && liste.length > k);
  await bouton(a, 'rodage-point', ID, 'data-i="999"');       // un point qui n'existe plus : rien
  // Les tableaux amènent la courbe à leur ligne ; une montée sans arrivée : trois heures.
  await a.cliquer(`#ro-${ID}-z1-pa1`);
  assert.match(etiquette(a), /Rodage, du/);
  await a.cliquer(`#ro-${ID}-z2-mo2`);
  const r = a.A._rodagesServeur().get(ID).rapport;
  r.zones[1].transitions[2].arrivee = null;
  await a.cliquer(`#ro-${ID}-z2-mo2`);
  await bouton(a, 'rodage-palier', ID, 'data-zone="1" data-i="99"');
  await bouton(a, 'rodage-vue', ID, 'data-vue="24h"');       // plus long que le rodage : tout

  // Le même élément d'un redessin à l'autre, et le focus avec lui.
  const el = a.$('#fiche .rapport-rodage');
  a.$(`#ro-${ID}-p0`).focus();
  a.A.choisir(ID);
  await attendre(80);
  assert.ok(a.$('#fiche .rapport-rodage') === el && a.w.document.activeElement === a.$(`#ro-${ID}-p0`));

  // Exports : le rapport complet (JSON), les mesures minute par minute (CSV) ; serveur en erreur ou injoignable.
  await a.cliquer('#fiche [data-action="rodage-json"]');
  const json = JSON.parse(await a.lireBlob(a.etat.telechargements.at(-1)));
  assert.deepEqual([a.etat.noms.at(-1), json.format, json.socle, json.lot, json.rapport.zones.length, json.comparaisonLot[0].lignes[0].ecart.sens],
    [`rodage-${ID}.json`, 'rapport-de-rodage', ID, 'Lot A', 2, 'bas']);
  await a.cliquer('#fiche [data-action="rodage-csv"]');
  await jusqua(() => a.etat.noms.at(-1) === `rodage-${ID}.csv`, 2000);
  assert.match(await a.lireBlob(a.etat.telechargements.at(-1)), /^\ufeff?epoch;date/);
  srv.options.csv = 'refus';
  await a.cliquer('#fiche [data-action="rodage-csv"]');
  assert.ok(await jusqua(() => /Mesures du rodage non reçues \(erreur 500\)/.test(a.texte('#message')), 2000));
  srv.options.csv = new TypeError('Failed to fetch');
  await a.cliquer('#fiche [data-action="rodage-csv"]');
  assert.ok(await jusqua(() => /Serveur injoignable/.test(a.texte('#message')), 2000));
});

test('rapport de rodage : cas limites (vue sans mesure, écart étroit ou large, long rodage, synthèse seule, lot au-dessus, exports sans rapport)', async () => {
  const t0 = Math.floor(Date.now() / 1000 / 600) * 600 - 86400;
  const rodage = (o = {}) => ({ debut: t0 * 1000, fin: (t0 + 86400) * 1000, incidents: [], verdict: null, ...o });
  const socles = [
    fiche('terraE1E1E1', { etape: 4, liaison: 'serveur', chauffe: undefined, rodage: rodage() }),
    fiche('terraE2E2E2', { etape: 4, liaison: 'serveur', rodage: rodage() }),
    fiche('terraE3E3E3', { etape: 5, etat: 'pret', liaison: 'serveur', chauffe: undefined, rodage: rodage({ verdict: { ok: true, texte: 'ok', t: (t0 + 86400) * 1000 },
      rapport: { t: 5, fin: (t0 + 86400) * 1000, seuils: SEUILS, pointsResume: { grave: 0, attention: 2, info: 1 },
        zones: [{ zone: 1, points: 100, dansTolerance: 99, depassementMax: 0.3, chauffeRegime: 60, plaque: { appris: true, gain: 30, retard: 90 } }, { zone: 2, points: 0 }] } }) }),
    fiche('terraE5E5E5', { lot: 'lot-zz', firmware: '', chauffe: undefined, rodage: rodage({ rapport: { t: 1, zones: [] } }) }),
    fiche('terraE6E6E6', { rodage: null }),
    ...duLot(5)
  ];
  const { a } = await atelier(socles);
  const rs = a.A._rodagesServeur();
  const entree = (points, rapport, o = {}) => ({ points, pas: 600, debut: t0, fin: t0 + 86400, charge: Date.now() + Math.random(), enCours: false, rapport, ...o });

  // E1 : un écart très étroit (25,6 °C partout, tolérance 0,2 °C), consignes absentes au début, zone 2 sans mesure,
  // ni santé ni événements, une alerte ; états partiels (dont un inconnu) ; un seul point grave, rien d'autre à compter.
  const p1 = Array.from({ length: 20 }, (_, i) => (i === 12 ? [t0 + i * 600, 2560, 2560, null, null, 40, null, 40, null, 1, 0] : [t0 + i * 600, 2560, i < 10 ? null : 2560, null, null]));
  const tr = (o) => ({ type: 'saut', de: (t0 + 3000) * 1000, depuis: 24, vers: 25.6, sens: 'montee', rampeMin: 0, atteinte: false, arriveeMin: null, retardMin: null, arrivee: null,
    vitesse: null, depassement: null, suiviMoyen: null, suiviMax: null, ...o });
  const palierVide = { de: (t0 + 6000) * 1000, a: (t0 + 12000) * 1000, consigne: 25.6, nom: null, minutes: 100, points: 10, regimeMin: 0, transitionMin: 10, horsTenueMin: 0,
    dansTolerance: null, ecartMoyen: null, biais: null, ecartType: null, min: null, max: null, depassementMax: null, sousConsigneMax: null, chauffe: null, demande: null };
  rs.set('terraE1E1E1', entree(p1, { t: 1, seuils: { tolerance: 0.2 }, pointsResume: { grave: 1, attention: 0, info: 0 }, pointsTotal: 1,
    points: [{ t: (t0 + 7200) * 1000, zone: 1, niveau: 'grave', genre: 'x', texte: 'un seul point' }],
    zones: [{ zone: 1, points: 20, dansTolerance: 100, depassementMax: null, ecartType: 0.05, biais: null, etats: [[t0 * 1000, (t0 + 3000) * 1000, 'X']],
      paliers: [palierVide], transitions: [tr(), tr({ type: 'rampe', rampeMin: 30, atteinte: true, arriveeMin: 50, retardMin: 6, arrivee: (t0 + 6000) * 1000, suiviMoyen: 0.2, suiviMax: 0.4 })] }] }));
  a.A.choisir('terraE1E1E1');
  assert.ok(await jusqua(() => a.$('#fiche .rapport-rodage svg'), 2000));
  let t = a.texte('#fiche .rapport-rodage');
  assert.match(t, /Zone 1 : à ±0,2 °C 100,0 % du temps en régime \(écart-type 0,05 °C, biais — °C\)\./);
  assert.match(t, /Points à vérifier : 1 grave\./);
  assert.ok(!/autre\(s\), moins marquant/.test(t));
  assert.ok(a.$$('#fiche .courbe-rodage text.axe').some(x => x.textContent === '25,5°'), 'un écart étroit : un demi-degré par ligne');
  assert.match(t, /Zone 1, X : /);
  assert.match(a.texte('#fiche .table-paliers'), /25,6 °C.*—.*—.*—.*—.*—/s);
  assert.match(a.texte('#fiche .table-montees'), /Montée.*24,0 → 25,6 °Cd'un coupjamais—.*rampe de 30 min50 min \(\+6 min\)—0,20/s);
  // Sans mise en page (jsdom brut) : survol, molette et glisser ne font rien ; le clavier place le curseur sans bulle placée.
  const z1 = a.$('#ro-terraE1E1E1-courbe');
  const avant = etiquette(a);
  z1.dispatchEvent(ev(a, 'pointermove', { clientX: 300 }));
  z1.dispatchEvent(ev(a, 'wheel', { deltaY: -100, clientX: 300 }));
  z1.dispatchEvent(ev(a, 'pointerdown', { clientX: 300, button: 0 }));
  a.w.dispatchEvent(ev(a, 'pointerup'));
  assert.ok(a.$('#fiche .bulle-graphe').hidden && etiquette(a) === avant);
  z1.focus();
  z1.dispatchEvent(ev(a, 'keydown', { key: 'ArrowRight' }));
  let b = a.texte('#fiche .bulle-graphe');
  assert.match(b, /Zone 1 25,60 °C · X\s*Zone 2 pas de mesure\s*moyenne sur 10 min/);
  // Mis en page : une consigne absente, une alerte, un instant sans état ; zoom au plus serré, puis au-delà du tout.
  mettreEnPage(a);
  for (let k = 0; k < 12; k++) z1.dispatchEvent(ev(a, 'keydown', { key: 'ArrowRight' }));
  b = a.texte('#fiche .bulle-graphe');
  assert.match(b, /Zone 1 25,60 °C pour 25,60 \(\+0,00\) · demande 40 % · tapis 40 % · en défaut/);
  for (let k = 0; k < 9; k++) z1.dispatchEvent(ev(a, 'keydown', { key: '+' }));      // un quart d'heure au plus serré
  assert.match(etiquette(a), /Rodage, du/);
  z1.dispatchEvent(ev(a, 'keydown', { key: '0' }));
  z1.dispatchEvent(ev(a, 'wheel', { deltaY: 100, clientX: 300 }));
  assert.equal(a.$('#ro-terraE1E1E1-tout').getAttribute('aria-pressed'), 'true');
  await a.cliquer('#ro-terraE1E1E1-1h');
  await a.cliquer('#ro-terraE1E1E1-tout');
  assert.equal(a.$('#ro-terraE1E1E1-tout').getAttribute('aria-pressed'), 'true');
  // Le point de la liste : défilement doux, puis réduit (préférence du poste), puis sans défilement possible.
  await a.cliquer('#ro-terraE1E1E1-p0');
  a.w.matchMedia = () => ({ matches: true });
  await a.cliquer('#ro-terraE1E1E1-p0');
  const defile = a.w.HTMLElement.prototype.scrollIntoView;
  delete a.w.HTMLElement.prototype.scrollIntoView;
  await a.cliquer('#ro-terraE1E1E1-p0');
  await a.cliquer('#ro-terraE1E1E1-z1-pa0');
  a.w.HTMLElement.prototype.scrollIntoView = defile;
  delete a.w.matchMedia;
  // Les données changent : le point choisi n'existe plus, la vue sort des nouvelles bornes (début, puis fin) : tout le rodage.
  await a.cliquer('#ro-terraE1E1E1-6h');
  rs.set('terraE1E1E1', entree(p1, { t: 2, points: [], pointsTotal: 0, pointsResume: { grave: 0, attention: 0, info: 0 } }, { debut: t0 + 3000 }));
  a.A.choisir('terraE1E1E1');
  assert.ok(await jusqua(() => /Aucun point à vérifier\./.test(a.texte('#fiche .rapport-rodage')), 2000));
  assert.match(a.texte('#fiche .rapport-rodage'), /Aucun point à vérifier : rien d'anormal/);
  assert.equal(a.$('#ro-terraE1E1E1-tout').getAttribute('aria-pressed'), 'true');
  await a.cliquer('#ro-terraE1E1E1-1h');
  a.$('#ro-terraE1E1E1-courbe').dispatchEvent(ev(a, 'keydown', { key: 'Home' }));
  rs.set('terraE1E1E1', entree(p1, { t: 3 }, { debut: t0, fin: t0 + 3600 }));
  a.A.choisir('terraE1E1E1');
  await attendre(80);
  assert.equal(a.$('#ro-terraE1E1E1-tout').getAttribute('aria-pressed'), 'true');
  a.$('#ro-terraE1E1E1-courbe').dispatchEvent(ev(a, 'keydown', { key: 'End' }));
  assert.match(a.texte('#fiche .bulle-graphe'), /Zone 1/);
  await bouton(a, 'rodage-palier', 'terraE1E1E1', 'data-zone="1" data-i="0"');     // un rapport sans zones : rien

  // E2 : dix jours (repères tous les deux jours), de 20 à 40 °C (cinq degrés par ligne), une vue au milieu d'un long trou.
  const p2 = [];
  for (let i = 0; i < 100; i++) p2.push([t0 + i * 600, 2000 + (i % 2) * 2000, 3000, 2500, 2800]);
  p2.push([t0 + 100 * 600, null, null, null, null], [t0 + 8 * 86400, null, null, null, null]);
  for (let i = 0; i < 100; i++) p2.push([t0 + 8 * 86400 + 600 + i * 600, 3000, 3000, 2800, 2800]);
  rs.set('terraE2E2E2', entree(p2, { t: 4, zones: [{ zone: 1, points: 200, paliers: [palierVide], transitions: [tr()] }] }, { fin: t0 + 10 * 86400 }));
  a.A.choisir('terraE2E2E2');
  assert.ok(await jusqua(() => a.$('#ro-terraE2E2E2-courbe'), 2000));
  assert.ok(a.$$('#fiche .courbe-rodage text.axe').some(x => x.textContent === '25°'));
  assert.match(a.texte('#fiche .table-paliers'), /À ±— °C/);
  const z2 = a.$('#ro-terraE2E2E2-courbe');
  const milieu = xDe(a, t0 + 4 * 86400, t0, t0 + 10 * 86400);
  for (let k = 0; k < 30; k++) z2.dispatchEvent(ev(a, 'wheel', { deltaY: -100, clientX: milieu }));
  assert.match(etiquette(a), /zone 1 sans mesure, zone 2 sans mesure/);

  // E3 : la synthèse seule (verdict) : un lot nettement au-dessus, la liste sans courbe, l'export de la fiche.
  a.A.choisir('terraE3E3E3');
  assert.ok(await jusqua(() => a.$('#fiche .bloc-plaque'), 2000));
  t = a.texte('#fiche .rapport-rodage');
  assert.match(t, /Points à vérifier : 2 à surveiller, 1 pour information\./);
  assert.match(t, /30,0 °C\/min · lot 15,4 \(5\) · nettement plus haut que le lot : plaque plus légère/);
  assert.match(t, /90 s · lot 40 \(5\) · nettement plus haut que le lot : sonde mal plaquée/);
  assert.match(t, /60 % du temps · lot 27 \(5\) · nettement plus haut que le lot : tapis faible, ou pertes/);
  assert.ok(!/Chaque point amène la courbe/.test(t) && /au-dessus de la médiane du lot/.test(t));
  await a.cliquer('#ro-terraE3E3E3-p0');
  assert.equal(a.$('#ro-terraE3E3E3-p0').getAttribute('aria-pressed'), 'true');
  await a.cliquer('#fiche [data-action="rodage-json"]');
  const json = JSON.parse(await a.lireBlob(a.etat.telechargements.at(-1)));
  assert.deepEqual([json.rapport.t, json.rodage.seuils, json.essais], [5, null, []]);
  // Exports sans rapport, lot inconnu, firmware et verdict absents ; mesures sans serveur.
  const n = a.etat.telechargements.length;
  await bouton(a, 'rodage-json', 'terraE6E6E6');
  assert.equal(a.etat.telechargements.length, n);
  await bouton(a, 'rodage-json', 'terraE5E5E5');
  const j5 = JSON.parse(await a.lireBlob(a.etat.telechargements.at(-1)));
  assert.deepEqual([j5.lot, j5.firmware, j5.rodage.verdict], [null, null, null]);
  await bouton(a, 'rodage-csv', 'terraE5E5E5');
  assert.ok(await jusqua(() => /Connecte ce poste au serveur/.test(a.texte('#message')), 1000));
  await bouton(a, 'rodage-vue', 'terraE6E6E6', 'data-vue="6h"');   // sans courbe : rien
});
