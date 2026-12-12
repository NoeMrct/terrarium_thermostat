'use strict';
/* L'historique lu et compressé sans bloquer le serveur : les mêmes points que
   la lecture d'un trait, à tous les pas et jusqu'au plafond ; la boucle
   d'événements tourne entre deux jours ; un jour réuni dans un seul fichier
   pendant qu'on le lisait est relu en entier ; une seule compression à la
   fois ; un point rapatrié pendant la compression de son jour n'est pas
   perdu ; un socle effacé en route n'est pas recréé.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { Historique } = require('../lib/historique');

const ID = 'terraH1ST02';
const JOUR_S = 86400;
const S0 = Date.UTC(2026, 10, 2) / 1000;            // 2 novembre 2026, minuit UTC
const jour = n => new Date((S0 + n * JOUR_S) * 1000).toISOString().slice(0, 10);
const point = (e, t1 = 3000) => [e, t1, 3000, 2600, 2600, 40, 0, 35, 0, 0, 0, -61, 151000, e - S0];
const texte = points => points.map(p => JSON.stringify(p)).join('\n') + '\n';
// Le même texte, une ligne abîmée glissée après le premier point.
const texteAbime = points => texte(points.slice(0, 1)) + 'pas du JSON\n' + texte(points.slice(1));
// Deux heures d'un jour, deux points par minute : la minute n'en garde qu'un.
const matinee = (n, t1) => Array.from({ length: 240 }, (_, i) => point(S0 + n * JOUR_S + i * 30, t1));

function banc(t, options = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-historique-recoins-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const dir = path.join(d, 'historique', ID);
  fs.mkdirSync(dir, { recursive: true });
  return { d, dir, h: new Historique(d, options) };
}

// Les tours de la boucle d'événements pendant un travail : zéro, le serveur
// n'a rien pu faire d'autre ; un par jour au moins, il a servi entre deux.
async function toursPendant(travail) {
  let tours = 0, fini = false;
  const tour = () => { if (!fini) { tours++; setImmediate(tour); } };
  setImmediate(tour);
  try { return { resultat: await travail(), tours }; } finally { fini = true; }
}

test('lecture sans bloquer : les points de la lecture d\'un trait, à tous les pas, plafond compris', async t => {
  const { dir, h } = banc(t);
  // Six jours de toutes les sortes : compressé, en clair, les deux à la fois
  // (une minute en double), archive abîmée, dossier à la place d'un fichier,
  // ligne abîmée ; et un fichier étranger.
  fs.writeFileSync(path.join(dir, `${jour(0)}.ndjson.gz`), zlib.gzipSync(texte(matinee(0, 2900))));
  fs.writeFileSync(path.join(dir, `${jour(1)}.ndjson`), texte(matinee(1, 2950)));
  fs.writeFileSync(path.join(dir, `${jour(2)}.ndjson.gz`), zlib.gzipSync(texte(matinee(2, 3000).slice(0, 100))));
  fs.writeFileSync(path.join(dir, `${jour(2)}.ndjson`), texte(matinee(2, 3050).slice(99)));
  fs.writeFileSync(path.join(dir, `${jour(3)}.ndjson.gz`), 'pas une archive');
  fs.mkdirSync(path.join(dir, `${jour(4)}.ndjson`));
  fs.writeFileSync(path.join(dir, `${jour(5)}.ndjson`), texteAbime(matinee(5, 3100)));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'pas un jour');

  const periodes = [
    [S0 - JOUR_S, S0 + 7 * JOUR_S],                 // tout
    [S0 + 600, S0 + 5 * JOUR_S + 3000],             // du milieu d'un jour au milieu d'un autre
    [S0 + JOUR_S + 1800, S0 + JOUR_S + 2400],       // dix minutes d'un seul jour
    [S0 + 10 * JOUR_S, S0 + 11 * JOUR_S]            // rien
  ];
  for (const [de, a] of periodes) {
    // Brut, à la minute, par cinq minutes, par semaine (une tranche à cheval sur plusieurs jours).
    for (const pas of [1, 60, 300, 7 * JOUR_S]) {
      for (const maxi of [5000, 7, 1]) {
        const dUnTrait = {}, sansBloquer = {};
        const attendu = h.lire(ID, de, a, pas, maxi, dUnTrait);
        assert.deepEqual(await h.lireSansBloquer(ID, de, a, pas, maxi, sansBloquer), attendu, `de ${de} à ${a}, pas ${pas}, plafond ${maxi}`);
        assert.deepEqual(sansBloquer, dUnTrait, 'tronqué pareil');
      }
    }
    const parJour = [];
    for await (const points of h.parcourirParJour(ID, de, a)) parJour.push(points);
    assert.deepEqual(parJour.flat(), [...h.parcourir(ID, de, a)]);
  }
  // Ce que ces lectures ont vu : quatre jours lisibles (celui qui a deux
  // fichiers, une minute n'y comptant qu'une fois, rend un point par minute),
  // les lignes et les fichiers abîmés passés.
  const [de, a] = periodes[0];
  assert.equal((await h.lireSansBloquer(ID, de, a, 1)).length, 3 * 240 + 120);
  assert.equal((await h.lireSansBloquer(ID, de, a, 60)).length, 4 * 120);
  assert.equal((await h.lireSansBloquer(ID, de, a, 300)).length, 4 * 24);
  assert.equal((await h.lireSansBloquer(ID, de, a)).length, 4 * 120, 'à la minute par défaut');
  const semaines = await h.lireSansBloquer(ID, de, a, 7 * JOUR_S);
  assert.deepEqual(semaines.map(p => p[0]), [Math.floor(S0 / (7 * JOUR_S)) * 7 * JOUR_S, Math.floor(S0 / (7 * JOUR_S)) * 7 * JOUR_S + 7 * JOUR_S]);
  const plafond = {};
  assert.equal((await h.lireSansBloquer(ID, de, a, 60, 100, plafond)).length, 100);
  assert.equal(plafond.tronque, true);
  assert.equal((await h.lireSansBloquer(ID, de, a, 60, 100)).length, 100, 'sans `info` : plafonné quand même');
  // Un identifiant qui n'en est pas un, un socle sans dossier : rien, sans erreur.
  assert.deepEqual(await h.lireSansBloquer('../ailleurs', de, a), []);
  assert.deepEqual(await h.lireSansBloquer('terraAUCUN1', de, a), []);
});

test('lecture sans bloquer : la boucle d\'événements tourne entre deux jours', async t => {
  const { dir, h } = banc(t);
  for (let n = 0; n < 6; n++) fs.writeFileSync(path.join(dir, `${jour(n)}.ndjson.gz`), zlib.gzipSync(texte(matinee(n))));
  const dUnTrait = await toursPendant(() => h.lire(ID, S0, S0 + 6 * JOUR_S, 300));
  assert.equal(dUnTrait.tours, 0, 'd\'un trait : rien d\'autre ne se fait pendant la lecture');
  const sansBloquer = await toursPendant(() => h.lireSansBloquer(ID, S0, S0 + 6 * JOUR_S, 300));
  assert.ok(sansBloquer.tours >= 6, `six jours, ${sansBloquer.tours} tours de boucle`);
  assert.deepEqual(sansBloquer.resultat, dUnTrait.resultat);
  assert.equal(sansBloquer.resultat.length, 6 * 24);
});

test('lecture sans bloquer : un jour réuni dans un seul fichier pendant la lecture est relu en entier', async t => {
  const { d, dir, h } = banc(t);
  // Jour 0 : en clair. Jour 1 : son archive et un fichier en clair (un point arrivé en retard).
  fs.writeFileSync(path.join(dir, `${jour(0)}.ndjson`), texte([point(S0), point(S0 + 60)]));
  fs.writeFileSync(path.join(dir, `${jour(1)}.ndjson.gz`), zlib.gzipSync(texte([point(S0 + JOUR_S), point(S0 + JOUR_S + 60)])));
  fs.writeFileSync(path.join(dir, `${jour(1)}.ndjson`), texte([point(S0 + JOUR_S + 120)]));
  const attendu = h.lire(ID, S0, S0 + 2 * JOUR_S, 1);
  assert.equal(attendu.length, 5);
  // La liste des jours est prise ; avant leur lecture, la compression passe
  // (un autre objet sur le même dossier) : les fichiers listés n'existent plus.
  const lister = h.joursSansBloquer.bind(h);
  h.joursSansBloquer = async id => {
    const jours = await lister(id);
    assert.equal(await new Historique(d).compresser((S0 + 9 * JOUR_S) * 1000), 2);
    return jours;
  };
  assert.deepEqual(await h.lireSansBloquer(ID, S0, S0 + 2 * JOUR_S, 1), attendu);
  assert.deepEqual(fs.readdirSync(dir), [`${jour(0)}.ndjson.gz`, `${jour(1)}.ndjson.gz`]);
});

test('compression sans bloquer : sans perte, jours récents laissés, une seule à la fois', async t => {
  const maintenant = (S0 + 6 * JOUR_S + 43200) * 1000;        // le 8 novembre à midi : jusqu'au 5 compris
  const { d, dir, h } = banc(t, { maintenant: () => maintenant });
  const abime = texteAbime(matinee(0));
  fs.writeFileSync(path.join(dir, `${jour(0)}.ndjson`), abime);
  fs.writeFileSync(path.join(dir, `${jour(1)}.ndjson.gz`), zlib.gzipSync(texte(matinee(1).slice(0, 100))));
  fs.writeFileSync(path.join(dir, `${jour(1)}.ndjson`), texte(matinee(1).slice(99)));
  const dejaFait = zlib.gzipSync(texte(matinee(2)));
  fs.writeFileSync(path.join(dir, `${jour(2)}.ndjson.gz`), dejaFait);
  for (const n of [3, 4, 5, 6]) fs.writeFileSync(path.join(dir, `${jour(n)}.ndjson`), texte(matinee(n)));
  // Un second socle, pour que la compression passe d'un dossier à l'autre.
  const autre = path.join(d, 'historique', 'terraH1ST03');
  fs.mkdirSync(autre);
  fs.writeFileSync(path.join(autre, `${jour(0)}.ndjson`), texte(matinee(0)));
  const avant = h.lire(ID, S0, S0 + 7 * JOUR_S, 1);

  // Deux appels de suite : le second ne regarde même pas le disque, le premier compte tout.
  const socles = h.socles.bind(h);
  let regards = 0;
  h.socles = () => { regards++; return socles(); };
  const premiere = toursPendant(() => h.compresser()), seconde = h.compresser();
  assert.equal(await seconde, 0, 'déjà en cours : rien pour cet appel-là');
  const { resultat, tours } = await premiere;
  assert.equal(regards, 1);
  assert.equal(resultat, 4, 'trois jours de ce socle (le 2, le 3 et le 5 novembre) et un de l\'autre');
  assert.ok(tours >= 4, `quatre jours compressés, ${tours} tours de boucle`);
  assert.deepEqual(fs.readdirSync(dir), [0, 1, 2, 3].map(n => `${jour(n)}.ndjson.gz`).concat([4, 5, 6].map(n => `${jour(n)}.ndjson`)),
    'avant-hier (le 6), hier et aujourd\'hui restent en clair');
  assert.deepEqual(fs.readdirSync(autre), [`${jour(0)}.ndjson.gz`]);
  assert.equal(zlib.gunzipSync(fs.readFileSync(path.join(dir, `${jour(0)}.ndjson.gz`))).toString(), abime, 'un fichier seul : octet pour octet, ligne abîmée comprise');
  assert.equal(zlib.gunzipSync(fs.readFileSync(path.join(dir, `${jour(1)}.ndjson.gz`))).toString(), texte(matinee(1).filter((p, i) => i % 2 === 0)),
    'deux fichiers : réunis, une minute n\'y compte qu\'une fois');
  assert.ok(fs.readFileSync(path.join(dir, `${jour(2)}.ndjson.gz`)).equals(dejaFait), 'une archive seule n\'est pas retouchée');
  assert.deepEqual(h.lire(ID, S0, S0 + 7 * JOUR_S, 1), avant, 'les mêmes points qu\'avant');
  assert.deepEqual(await h.lireSansBloquer(ID, S0, S0 + 7 * JOUR_S, 1), avant);
  assert.equal(await h.compresser(), 0, 'plus rien à compresser');
  // Une panne (dossier illisible) : dite à l'appelant, et la compression suivante peut partir.
  h.socles = () => { throw new Error('disque illisible'); };
  await assert.rejects(h.compresser(), /disque illisible/);
  h.socles = socles;
  assert.equal(await h.compresser(maintenant + JOUR_S * 1000), 1, 'le lendemain : un jour de plus');
});

test('compression sans bloquer : un point rapatrié pendant la compression de son jour n\'est pas perdu', async t => {
  const maintenant = (S0 + 5 * JOUR_S) * 1000;
  const { dir, h } = banc(t, { maintenant: () => maintenant });
  fs.writeFileSync(path.join(dir, `${jour(0)}.ndjson`), texte([point(S0), point(S0 + 60)]));
  // Le rapatriement tombe juste après la lecture du jour par la compression.
  const lire = fs.promises.readFile;
  t.after(() => { fs.promises.readFile = lire; });
  fs.promises.readFile = async (...a) => {
    const brut = await lire(...a);
    fs.promises.readFile = lire;
    assert.equal(h.fusionner(ID, [point(S0 + 120, 2900)]), 1);
    return brut;
  };
  assert.equal(await h.compresser(), 0, 'le jour a bougé pendant sa compression : il attend le tour suivant');
  assert.deepEqual(fs.readdirSync(dir), [`${jour(0)}.ndjson`], 'ni archive, ni fichier temporaire');
  assert.deepEqual(h.lire(ID, S0, S0 + JOUR_S, 1).map(p => p[0]), [S0, S0 + 60, S0 + 120]);
  assert.equal(await h.compresser(), 1);
  assert.deepEqual(fs.readdirSync(dir), [`${jour(0)}.ndjson.gz`]);
  assert.deepEqual(h.lire(ID, S0, S0 + JOUR_S, 1).map(p => p[1]), [3000, 3000, 2900], 'le point rapatrié est dans l\'archive');
});

test('compression sans bloquer : un jour réuni par un rapatriement juste avant sa lecture garde son archive', async t => {
  const maintenant = (S0 + 5 * JOUR_S) * 1000;
  const { dir, h } = banc(t, { maintenant: () => maintenant });
  // Une archive et un point arrivé en retard, en clair : deux fichiers à réunir.
  fs.writeFileSync(path.join(dir, `${jour(0)}.ndjson.gz`), zlib.gzipSync(texte([point(S0), point(S0 + 60)])));
  fs.writeFileSync(path.join(dir, `${jour(0)}.ndjson`), texte([point(S0 + 120)]));
  // Entre la liste des jours et leur lecture, un rapatriement les réunit déjà dans l'archive.
  const lister = h.joursSansBloquer.bind(h);
  h.joursSansBloquer = async id => {
    const jours = await lister(id);
    h.joursSansBloquer = lister;
    assert.equal(h.fusionner(ID, [point(S0 + 180, 2900)]), 1);
    return jours;
  };
  assert.equal(await h.compresser(), 0, 'plus rien à compresser : l\'archive n\'est pas compressée une seconde fois');
  assert.deepEqual(fs.readdirSync(dir), [`${jour(0)}.ndjson.gz`]);
  assert.deepEqual(h.lire(ID, S0, S0 + JOUR_S, 1).map(p => p[0]), [S0, S0 + 60, S0 + 120, S0 + 180]);
  assert.equal(await h.compresser(), 0);
});

test('compression sans bloquer : un socle effacé en route n\'est pas recréé', async t => {
  const maintenant = (S0 + 5 * JOUR_S) * 1000;
  const { dir, h } = banc(t, { maintenant: () => maintenant });
  fs.writeFileSync(path.join(dir, `${jour(0)}.ndjson`), texte([point(S0)]));
  // Le compte est effacé (et l'historique du socle avec lui) entre la liste des jours et leur lecture.
  const lister = h.joursSansBloquer.bind(h);
  h.joursSansBloquer = async id => { const jours = await lister(id); h.supprimer(id); return jours; };
  assert.equal(await h.compresser(), 0);
  assert.equal(fs.existsSync(dir), false);
});
