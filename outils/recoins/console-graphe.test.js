'use strict';
/* La console d'administration : les courbes de la fiche d'un socle. Périodes
   (une heure à un an, dates libres), trous, rubans de chauffe, alertes, repères
   de la chronologie, survol (clavier, pointeur), santé au fil du temps,
   comparaisons (période d'avant, semaine d'avant, autre socle), rejeu,
   rapatriement ; et les boutons, formulaires d'une fiche qui n'est plus là.
     node --test outils/recoins/console-graphe.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { attendre, jusqua, rep, serveur, connectee } = require('./console-outils');

const ID = 'terraG1G1G1', AUTRE = 'terraG2G2G2';
const iso = sec => new Date(sec * 1000).toISOString();
// Une grille absolue (minutes pleines) : les points restent à leur place d'un chargement à l'autre.
const T0 = Math.floor(Date.now() / 60000) * 60;
const PS = T0 - 79980;                     // le point remarquable : alertes, signal, un redémarrage tout près
const TROU = [T0 - 60000, T0 - 50000];     // pas de données au milieu de la journée
const SOCLE = { id: ID, enLigne: true, vu: iso(T0), zones: [], etatsZones: [], proprietaires: [], proprietairesDetail: [], demandes: [],
  sante: {}, atelier: { etat: 'pret', etape: 5 } };

// [t, t1, c1, t2, c2, d1, d2, ch1, ch2, al1, al2, rssi, mem, up] (températures en centièmes).
const point = (t, o = {}) => [t, o.t1 ?? null, o.c1 ?? null, o.t2 ?? null, o.c2 ?? null, o.d1 ?? null, o.d2 ?? null,
  o.ch1 ?? null, o.ch2 ?? null, o.al1 ?? 0, o.al2 ?? 0, o.rssi ?? null, o.mem ?? null, o.up ?? null];
const grille = (de, a, pas, f) => { const pts = []; for (let t = Math.ceil(de / pas) * pas, i = 0; t <= a; t += pas, i++) { const p = f(t, i); if (p) pts.push(p); } return pts; };

const SCENARIOS = {
  // La journée : un trou au milieu, un autre à la fin ; zone 2 sans sonde ; chauffe, alertes, santé ; période tronquée.
  riche: (de, a, pas) => {
    const pts = grille(de + 60, a - 3600, pas, (t, i) => (t > TROU[0] && t < TROU[1] ? null : point(t, {
      t1: 2400 + (i % 300), c1: 2600, c2: 2500, d1: 50, ch1: i % 5 ? 80 : 0, ch2: i % 3 ? 0 : 40,
      rssi: i % 4 ? -60 - (i % 5) : null, mem: 150000 + i, up: 36000 + i * 150,
      al1: t === PS ? 2 : 0, al2: t === PS ? 3 : 0 })));
    // Le dernier point avant un trou chauffe aussi : son ruban s'arrête au pas.
    pts.forEach((p, k) => { if (k + 1 === pts.length || pts[k + 1][0] - p[0] > 300) p[7] = 80; });
    const ps = pts.find(p => p[0] === PS);
    if (ps) ps[11] = -55;
    return { points: pts, tronque: true };
  },
  // Une heure sans trou, du premier au dernier instant.
  complet: (de, a, pas) => ({ points: grille(de, a, pas, (t, i) => point(t, { t1: 2500 + i, c1: 2550, t2: 2400 + i, c2: 2450, rssi: -58, mem: 160000 })) }),
  // Six heures, de 10 à 40 °C, et un point d'avant le début.
  large: (de, a, pas) => ({ points: [point(de - 600, { t1: 1000 })].concat(grille(de, a, pas, (t, i) => point(t, { t1: i === 5 ? 4000 : 1000 + (i % 100) * 10, c1: 2500 }))) }),
  // Toujours 25,5 °C : l'axe garde deux degrés.
  plat: (de, a, pas) => ({ points: grille(de, a, pas, t => point(t, { t1: 2550, c1: 2550 })) }),
  semaine: (de, a, pas) => ({ points: grille(de, a, pas, (t, i) => point(t, { t1: 2500 + (i % 50), c1: 2600, rssi: -60 })) }),
  annee: (de, a, pas) => ({ points: grille(de, a, pas, (t, i) => point(t, { t1: 2000 + (i % 900), c1: 2600 })) })
};
// La comparaison (une fenêtre passée) : la première moitié seulement, avec un trou dans la seconde moitié de
// celle-ci (loin de l'instant que la bulle compare) : la courbe comparée s'y interrompt.
const passe = (de, a, pas) => {
  const mi = (de + a) / 2, trou = [de + 0.5 * (mi - de), de + 0.8 * (mi - de)];
  return { points: grille(de, mi, pas, t => (t > trou[0] && t < trou[1] ? null : point(t, { t1: 2300, t2: 2200 }))) };
};

// Les repères de la chronologie : redémarrage (avec la raison), coupure, plantage, défaut sans détails ; un message (pas un repère).
const REPERES = { elements: [
  { t: iso(PS + 600), source: 'socle', type: 'redemarrage', details: { reset: 'chien de garde', demarrage: iso(PS + 20) } },
  { t: iso(T0 - 69000), source: 'socle', type: 'coupure', details: { de: iso(T0 - 70000), dureeS: 600 } },
  { t: iso(T0 - 64000), source: 'socle', type: 'plantage', details: { quand: iso(T0 - 65000) } },
  { t: iso(T0 - 40000), source: 'serveur', type: 'defaut' },
  { t: iso(T0 - 30000), source: 'support', type: 'message', details: {} }
], suite: 'plus-ancien' };

const zone = c => c.$('#fiche .zone-graphe');
const etiquette = c => { const s = c.$('#fiche .zone-graphe svg'); return s ? s.getAttribute('aria-label') || '' : ''; };
const resume = c => c.texte('#fiche .resume-graphe');
const bulle = c => c.$('#fiche .bulle-graphe');
async function dessine(c, test_, quoi) {
  assert.ok(await jusqua(() => test_(), 4000), `${quoi} — courbe : « ${etiquette(c)} » ; résumé : « ${resume(c)} »`);
}
const touche = (c, key) => zone(c).dispatchEvent(new c.w.KeyboardEvent('keydown', { key, bubbles: true }));

test('courbes d\'un socle : trous, rubans, alertes, repères, survol, santé, périodes, comparaisons, dates, rejeu, rapatriement', async () => {
  const srv = await serveur();
  let scenario = 'riche';
  let rapatriements = [];
  const c = await connectee(srv, {
    surcharges: {
      [`GET /api/admin/socles/${ID}`]: () => rep(200, SOCLE),
      [`GET /api/admin/socles/${ID}/chronologie`]: (corps, u) => (u.searchParams.get('limite') === '2000' ? rep(200, REPERES) : rep(200, { elements: [], total: 0, suite: null })),
      [`GET /api/admin/socles/${ID}/historique`]: (corps, u) => {
        if (u.searchParams.get('format')) return rep(200, 't;z1\n');
        if (scenario === 'panne') return rep(500, { erreur: 'base indisponible' });
        const de = +u.searchParams.get('depuis'), a = +u.searchParams.get('jusqua'), pas = +u.searchParams.get('pas');
        return rep(200, a < Date.now() / 1000 - 3600 ? passe(de, a, pas) : SCENARIOS[scenario](de, a, pas));
      },
      [`GET /api/admin/socles/${AUTRE}/historique`]: () => rep(500, { erreur: 'socle inconnu' }),
      [`POST /api/admin/socles/${ID}/historique/rapatrier`]: () => rapatriements.shift(),
      [`GET /api/admin/socles/${ID}/historique/rapatrier`]: () => rapatriements.shift()
    },
    // Le rejeu et le rapatriement en accéléré ; pas de rafraîchissement de la fiche pendant le test.
    avant: w => {
      const st = w.setTimeout.bind(w), si = w.setInterval.bind(w);
      w.setTimeout = (f, ms, ...x) => (ms === 15000 ? 0 : st(f, ms === 1500 ? 5 : ms, ...x));
      w.setInterval = (f, ms, ...x) => si(f, ms === 100 ? (w.pasRejeu || 2) : ms, ...x);
    }
  });

  // Avant toute fiche : les boutons et formulaires d'une courbe, d'une chronologie qui ne sont plus là.
  await c.bouton('graphe-export', { 'data-format': 'csv' });
  await c.bouton('graphe-rejouer');
  await c.bouton('graphe-rapatrier');
  await c.bouton(null, { 'data-periode-socle': '24h' });
  await c.bouton(null, { 'data-source-chrono': 'socle' });
  for (const nom of ['graphe-comparer', 'chrono-chercher']) {
    const f = c.w.document.createElement('form');
    f.dataset.form = nom;
    c.w.document.body.append(f);
    await c.soumettre(f);
    f.remove();
  }
  assert.ok(!c.requetes.some(r => /socles\/.+\/(historique|chronologie)/.test(r.cle)), 'rien demandé sans fiche');
  assert.deepEqual(c.erreurs, []);

  // La journée : deux trous (dont la fin), rubans des deux zones, deux alertes, quatre repères (le message n'en est pas un).
  await c.ficheSocle(ID);
  await dessine(c, () => /période trop longue/.test(resume(c)), 'journée dessinée');
  const svg = () => c.$('#fiche .zone-graphe svg');
  assert.equal(svg().querySelectorAll('rect.trou').length, 2);
  assert.ok(svg().querySelectorAll('rect.h1').length > 10 && svg().querySelectorAll('rect.h2').length > 10);
  assert.ok(svg().querySelector('rect.alerte-2') && svg().querySelector('rect.alerte-3'));
  assert.equal(svg().querySelectorAll('g.repere').length, 4);
  assert.match(svg().querySelector('g.repere-redemarrage title').textContent, /redémarrage \(chien de garde\)/);
  assert.match(etiquette(c), /zone 2 — °C pour 25,0 ; 2 période\(s\) sans données \(.+\) ; 4 événement\(s\) \(les 2\s000 plus récents seulement\)\./);
  assert.match(resume(c), /un par minute ; 2 période\(s\) sans données, .+ — « Rapatrier »/);
  // Santé au fil du temps : signal, mémoire, durée de marche (en heures, puis en jours).
  const sante = c.texte('#fiche .graphe-sante');
  for (const t of ['Signal Wi-Fi', 'dBm', 'Mémoire libre', 'Ko', 'En marche depuis', ' h', ' j']) assert.ok(sante.includes(t), t);
  // Le survol au point remarquable : alertes, signal, mémoire, le redémarrage tout près.
  c.C.etat.graphe.cle = PS;
  await c.ficheSocle(ID);
  await dessine(c, () => bulle(c) && !bulle(c).hidden && /trop chaud/.test(bulle(c).textContent), 'bulle du point remarquable');
  for (const t of ['Zone 1', '· demande 50 %', '· trop chaud', '· dérive', 'signal -55 dBm', 'mémoire', 'en marche depuis', 'redémarrage (chien de garde) à']) assert.ok(bulle(c).textContent.includes(t), t);
  // Le pointeur dans jsdom : une courbe sans largeur ne se lit pas.
  zone(c).dispatchEvent(new c.w.MouseEvent('pointermove', { clientX: 10, bubbles: true }));

  // Comparer : la période d'avant (dessous, décalée), au survol ce qu'elle disait au même instant — ou rien là où elle se tait.
  c.$('#gs-cmp').value = 'avant';
  await c.soumettre('#fiche [data-form="graphe-comparer"]', 80);
  await dessine(c, () => /la période d'avant \(zones 1 et 2\)/.test(c.texte('#fiche .legende-suivi')) && svg().querySelectorAll('polyline.cmp1').length === 2, 'comparaison dessinée, coupée à son trou');
  c.C.etat.graphe.cle = PS;
  await c.ficheSocle(ID);
  await dessine(c, () => bulle(c) && /la période d'avant : zone 1 23,0°, zone 2 22,0°/.test(bulle(c).textContent), 'bulle comparée');
  assert.equal(c.$('#gs-cmp').value, 'avant');
  c.C.etat.graphe.cle = T0 - 9960;
  await c.ficheSocle(ID);
  await dessine(c, () => bulle(c) && !bulle(c).hidden && /Zone 1/.test(bulle(c).textContent) && !/période d'avant :/.test(bulle(c).textContent), 'bulle sans comparaison proche');
  c.$('#gs-cmp').value = 'semaine';
  await c.soumettre('#fiche [data-form="graphe-comparer"]', 80);
  await dessine(c, () => /une semaine plus tôt \(zones 1 et 2\)/.test(c.texte('#fiche .legende-suivi')), 'une semaine plus tôt');
  assert.ok(c.requetes.some(r => r.cle.endsWith('/historique') && +new URL(r.url).searchParams.get('jusqua') < Date.now() / 1000 - 6 * 86400));
  // Un autre socle : mal écrit, refusé ; bien écrit mais muet, la courbe seule.
  c.$('#gs-cmp').value = 'socle';
  c.$('#gs-cmp-socle').value = 'pas-un-socle';
  await c.soumettre('#fiche [data-form="graphe-comparer"]', 60);
  assert.match(c.texte('#message'), /Autre socle : terra suivi de 6 caractères/);
  c.$('#gs-cmp-socle').value = AUTRE;
  await c.soumettre('#fiche [data-form="graphe-comparer"]', 80);
  await dessine(c, () => c.texte('#fiche .legende-suivi').includes(`${AUTRE}, même période`) && !svg().querySelector('polyline.cmp1'), 'autre socle muet');
  await c.ficheSocle(ID);
  await dessine(c, () => c.$('#gs-cmp-socle') && c.$('#gs-cmp-socle').value === AUTRE && c.texte('#fiche .legende-suivi').includes('même période'), 'fiche repeinte, comparaison gardée');
  c.$('#gs-cmp').value = '';
  await c.soumettre('#fiche [data-form="graphe-comparer"]', 80);
  await dessine(c, () => !c.$('#fiche .legende-suivi .l-cmp'), 'plus de comparaison');
  assert.equal(c.C.etat.graphe.comparaison, null);

  // Une heure, sans trou ; le rejeu : depuis le début, depuis le point lu, depuis la fin (il repart du début), coupé par la fiche repeinte.
  scenario = 'complet';
  await c.cliquer('#fiche [data-periode-socle="1h"]', 80);
  await dessine(c, () => / ; aucun trou ; 0 événement/.test(etiquette(c)) && / ; aucun trou\./.test(resume(c)), 'une heure sans trou');
  const rejeu = () => c.$('#fiche [data-action="graphe-rejouer"]');
  const finRejeu = async quoi => assert.ok(await jusqua(() => c.C.etat.graphe.rejeu === null && rejeu().getAttribute('aria-pressed') === 'false', 4000), quoi);
  await c.cliquer('#fiche [data-action="graphe-rejouer"]', 10);
  await finRejeu('rejeu jusqu\'au bout');
  const pts = () => zone(c)._survol.points;
  c.C.etat.graphe.cle = pts()[30][0];
  await c.ficheSocle(ID);
  await dessine(c, () => bulle(c) && !bulle(c).hidden, 'point lu');
  await c.cliquer('#fiche [data-action="graphe-rejouer"]', 10);
  await finRejeu('rejeu depuis le point lu');
  c.C.etat.graphe.cle = pts()[pts().length - 1][0];
  await c.ficheSocle(ID);
  await dessine(c, () => bulle(c) && !bulle(c).hidden, 'dernier point lu');
  c.w.pasRejeu = 60;
  await c.cliquer('#fiche [data-action="graphe-rejouer"]', 10);
  assert.equal(rejeu().getAttribute('aria-pressed'), 'true');
  await c.ficheSocle(ID);
  await finRejeu('rejeu coupé : la courbe n\'est plus affichée');
  c.w.pasRejeu = 2;

  // Six heures, de 10 à 40 °C (graduations de 5 en 5) ; « début » mène au point d'avant la période : rien à lire.
  scenario = 'large';
  await c.cliquer('#fiche [data-periode-socle="6h"]', 80);
  await dessine(c, () => /^Températures de 10,0 à 40,0 °C/.test(etiquette(c)), 'six heures');
  assert.ok([...svg().querySelectorAll('text.axe')].some(t => t.textContent === '15°'));
  touche(c, 'End');
  assert.ok(!bulle(c).hidden);
  touche(c, 'Home');
  assert.ok(bulle(c).hidden, 'point hors de la période : pas de bulle');

  // Sept jours (un point par 7 min, des moyennes) ; la fiche repeinte reprend la courbe gardée, sans la redemander.
  scenario = 'semaine';
  await c.cliquer('#fiche [data-periode-socle="7j"]', 80);
  await dessine(c, () => /un par 7 min \(moyennes\)/.test(resume(c)), 'sept jours');
  const avant7j = c.requetes.filter(r => r.cle.endsWith('/historique')).length;
  c.C.etat.graphe.cle = pts()[100][0];
  await c.ficheSocle(ID);
  await dessine(c, () => bulle(c) && /moyenne sur 7 min/.test(bulle(c).textContent), 'bulle des moyennes');
  assert.equal(c.requetes.filter(r => r.cle.endsWith('/historique')).length, avant7j, 'courbe gardée cinq minutes');

  // Trente jours toujours à 25,5 °C : l'axe va de 25 à 27.
  scenario = 'plat';
  await c.cliquer('#fiche [data-periode-socle="30j"]', 80);
  await dessine(c, () => /^Températures de 25,5 à 25,5 °C/.test(etiquette(c)), 'trente jours plats');
  assert.ok([...svg().querySelectorAll('text.axe')].some(t => t.textContent === '27°'));

  // Un an : la bulle dit l'année.
  scenario = 'annee';
  await c.cliquer('#fiche [data-periode-socle="1an"]', 80);
  await dessine(c, () => /un par 5 h 51 min/.test(resume(c)), 'un an');
  c.C.etat.graphe.cle = pts()[10][0];
  await c.ficheSocle(ID);
  await dessine(c, () => bulle(c) && /\d{4}/.test(c.texte('#fiche .bulle-graphe .quand')), 'bulle datée de l\'année');

  // L'historique en panne : la courbe le dit ; ni survol, ni clavier, ni rejeu sur rien.
  scenario = 'panne';
  await c.cliquer('#fiche [data-periode-socle="24h"]', 80);
  await dessine(c, () => svg() && /Historique indisponible/.test(svg().textContent), 'historique indisponible');
  assert.equal(resume(c), '');
  assert.equal(zone(c)._survol, null);
  zone(c).dispatchEvent(new c.w.MouseEvent('pointermove', { clientX: 10, bubbles: true }));
  touche(c, 'ArrowLeft');
  await c.cliquer('#fiche [data-action="graphe-rejouer"]', 40);
  assert.equal(c.C.etat.graphe.rejeu, null);

  // Des dates libres : mal choisies, refusées ; bien choisies, la courbe les suit.
  scenario = 'riche';
  c.$('#gs-de').value = '';
  await c.soumettre('#fiche [data-form="graphe-dates"]', 40);
  assert.match(c.texte('#message'), /Choisis deux dates, la seconde après la première/);
  const local = sec => { const d = new Date(sec * 1000), z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };
  c.$('#gs-de').value = local(T0 - 3 * 86400);
  c.$('#gs-a').value = local(T0 - 2 * 86400);
  await c.soumettre('#fiche [data-form="graphe-dates"]', 80);
  await dessine(c, () => c.C.etat.graphe.periode === 'dates' && /point\(s\)/.test(resume(c)), 'dates libres');
  assert.equal(c.$('#fiche .dates-graphe [type="submit"]').getAttribute('aria-pressed'), 'true');
  assert.ok(c.requetes.some(r => r.cle.endsWith('/historique') && +new URL(r.url).searchParams.get('depuis') === T0 - 3 * 86400));

  // Rapatrier : en attente, en cours, fini (des minutes, il en manque encore) ; puis rien, peu, assez ; une erreur ; un autre état ; pas de réponse.
  await c.cliquer('#fiche [data-periode-socle="24h"]', 80);
  await dessine(c, () => /période trop longue/.test(resume(c)), 'journée de nouveau');
  const etatRap = () => c.texte('#fiche .etat-rapatriement');
  const rapatrier = async (suite, motif) => {
    rapatriements = suite;
    await c.cliquer('#fiche [data-action="graphe-rapatrier"]', 20);
    assert.ok(await jusqua(() => motif.test(etatRap()), 4000), `${motif} — « ${etatRap()} »`);
  };
  const vus = [];
  const obs = new c.w.MutationObserver(() => vus.push(etatRap()));
  obs.observe(c.$('#fiche .graphe-socle'), { subtree: true, childList: true, characterData: true });
  await rapatrier([rep(200, { etat: 'en attente' }), rep(200, { etat: 'en cours', fenetres: 2, recus: 1500 }), rep(200, { etat: 'fini', ajoutes: 1500, manquantApres: 7200 })],
    /^1\s500 minute\(s\) rapatriée\(s\) du socle\. Reste 2 h 0 min sans données/);
  obs.disconnect();
  assert.ok(vus.some(t => /Lecture du socle : 2 heure\(s\) lue\(s\), 1\s500 point\(s\) reçu\(s\)…/.test(t)), 'avancement montré');
  await rapatrier([rep(200, { etat: 'fini', ajoutes: 0, manquantApres: 600 })], /^Rien à rapatrier : .+ Les 10 min sans données : socle éteint, ou sans heure\.$/);
  await rapatrier([rep(200, { etat: 'fini', ajoutes: 5, manquantApres: 0 })], /^5 minute\(s\) rapatriée\(s\) du socle\.$/);
  await rapatrier([rep(200, { etat: 'fini', ajoutes: 0, manquantApres: 120 })], /^Rien à rapatrier : le serveur avait déjà tout ce que garde le socle\.$/);
  await rapatrier([rep(200, { etat: 'erreur', erreur: 'socle hors ligne' })], /^Rapatriement : socle hors ligne\.$/);
  await rapatrier([rep(200, { etat: 'annulé' })], /^Rapatriement : annulé\.$/);
  await rapatrier([rep(200)], /^Rapatriement : sans réponse\.$/);
  // Fiche repeinte : l'état du rapatriement reste dit.
  await c.ficheSocle(ID);
  assert.ok(await jusqua(() => /sans réponse/.test(etatRap()), 2000));

  // Le dossier de l'atelier dans la chronologie : depuis la section Atelier, la chronologie filtrée vient à l'écran.
  await c.cliquer(c.$$('#fiche [data-source-chrono="atelier"]').find(b => /Le dossier dans la chronologie/.test(b.textContent)), 120);
  assert.ok(await jusqua(() => c.requetes.some(r => /chronologie\?.*sources=atelier/.test(r.url)), 2000));
  await attendre(60);
  assert.deepEqual(c.erreurs, []);
});
