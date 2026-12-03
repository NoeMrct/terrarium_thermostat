'use strict';
/* Suivi complet, chaque cas limite : valeurs masquées en profondeur, textes
   bornés, commandes illisibles ; messages incomplets ou inattendus d'un socle ;
   disque qui refuse d'écrire, résumé d'une ancienne version, fichiers abîmés ;
   séries et listes ; un prototype sans reproche sur trois jours (« bon ») ;
   routes de la console, export et direct abandonnés par le client.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { EventEmitter } = require('events');
const { Suivi, masquer, lireCharge, lireCommande } = require('../lib/suivi');

const ID = 'terraBR4NC1';
const JOUR = 86400000;

function dossierTemp(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-suivi-branches-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
// Un suivi à l'horloge réglable, et ce qu'il écrit au journal.
function banc(t, options = {}, debut = Date.parse('2026-11-20T08:00:00Z')) {
  let maintenant = debut;
  const journal = [];
  const d = options.dossier || dossierTemp(t);
  const s = new Suivi(d, { maintenant: () => maintenant, journal: m => journal.push(m), compresser: false, ...options });
  return { s, d, journal, avancer: ms => { maintenant += ms; }, t: () => maintenant };
}
const publier = (b, sujet, v, id = ID) => b.s.surTrafic(id, sujet, typeof v === 'string' ? v : JSON.stringify(v), { role: 'appareil' });
// Une API factice pour les routes : réponse rangée dans l'objet réponse.
const apiFactice = (corps = {}) => ({
  json(res, code, d) { res.code = code; res.corps = d; },
  erreur(res, code, m) { res.code = code; res.corps = { erreur: m }; },
  lireJson: async () => corps,
  audit: { noter() {} }
});
function reponse() {
  return Object.assign(new EventEmitter(), { morceaux: [], writableLength: 0, fini: false,
    writeHead(code, entetes) { this.code = code; this.entetes = entetes; },
    write(m) { this.morceaux.push(String(m)); return true; },
    end(m) { if (m) this.morceaux.push(String(m)); this.fini = true; } });
}

test('suivi : masquage en profondeur, textes bornés, commandes illisibles', () => {
  let profond = { feuille: 'secret ?' };
  for (let i = 0; i < 12; i++) profond = { niveau: profond };
  let x = masquer(profond);
  for (let i = 0; i < 9; i++) x = x.niveau;
  assert.equal(typeof x, 'string', 'au-delà de huit niveaux : masqué, pas recopié');
  const long = lireCharge('x'.repeat(5000));
  assert.equal(long.length, 4001);
  assert.ok(long.endsWith('…'));
  assert.deepEqual(lireCommande(JSON.stringify({ c: 'pas du JSON', sig: 'abc' })), { signee: true, v: { illisible: true } });
});

test('suivi : messages incomplets, inattendus ou en double, et ce qu\'il en garde', async t => {
  const b = banc(t);
  const { s } = b;
  s.commencer(ID, { par: 'noe' });
  assert.equal(s.commencer(ID, { par: 'autre' }).par, 'noe', 'déjà suivi : rien ne change');
  s.surTrafic('pas-un-socle', 'statut', 'en ligne', {});
  publier(b, 'statut', { etat: 'inattendu' });
  assert.equal(s.direct(ID).statut, null, 'un statut qui n\'est pas du texte');
  publier(b, 'statut', 'en ligne');
  // Commandes : sans action (d'un administrateur), signée mais illisible, vide.
  s.surTrafic(ID, 'cmd', '{"x":1}', { role: 'admin' });
  s.surTrafic(ID, 'cmd', JSON.stringify({ c: 'illisible', sig: 'x' }), {});
  s.surTrafic(ID, 'cmd', '', {});
  // Zones : nombres en texte, demande vide ; dérive et « trop chaud » ; défaut sans libellé à 0 °C.
  b.avancer(1000);
  publier(b, 'zone1/etat', { temp: '30.5', consigne: '30', chauffe: '1', demande: '' });
  b.avancer(60000);
  publier(b, 'zone1/etat', { temp: 30.4, consigne: 30, derive: '1', trop_chaud: '1' });
  b.avancer(60000);
  publier(b, 'zone1/etat', { temp: 0, consigne: 30, defaut: '1' });
  // Zone 2 : plus chaude que sa consigne au départ (elle redescend), puis sans mesure.
  publier(b, 'zone2/etat', { temp: 28, consigne: 26 });
  b.avancer(60000);
  publier(b, 'zone2/etat', { consigne: 26 });
  // Relevé : une zone absente, l'autre en défaut, sans signal ni mémoire.
  publier(b, 'suivi', { t: Math.round(b.t() / 1000), up: 100, zones: [null, { temp: 25, consigne: 26, defaut: 'SONDE' }] });
  // Journal en texte, alertes vides ou en texte, étape de mise à jour sans version.
  publier(b, 'journal', 'une ligne de texte');
  publier(b, 'alerte', {});
  publier(b, 'alerte', 'texte brut');
  publier(b, 'maj', { etat: 'telechargement' });
  // Santé : sans raison ni version au redémarrage, ni pour compléter celui que le relevé annonce.
  publier(b, 'sante', { uptime: 5000, rssi: -60, heap: 150000 });
  b.avancer(60000);
  publier(b, 'sante', { uptime: 1, rssi: -60, maj: { version: '3.6.1' } });
  b.avancer(60000);
  publier(b, 'sante', { uptime: 61, rssi: -61, maj: { etape: 'echec' } });
  b.avancer(5000);
  publier(b, 'suivi', { t: Math.round(b.t() / 1000), up: 2, zones: [] });
  b.avancer(5000);
  publier(b, 'sante', { uptime: 7, rssi: -61 });
  const r = s.direct(ID).aujourdhui;
  assert.deepEqual(r.commandes.parAction, { '?': 3 });
  assert.deepEqual((await s.dernieres(ID, { types: ['commande'] })).map(e => e.de), ['admin', 'serveur', 'serveur']);
  assert.ok(r.zones[0].deriveMs >= 60000 && r.zones[0].tropChaudMs >= 60000);
  assert.deepEqual(r.zones[0].defauts.map(x => x.libelle), ['défaut']);
  assert.deepEqual(r.zones[1].defauts.map(x => x.libelle), ['SONDE']);
  assert.equal(r.zones[0].temp.min, 30.4, 'le 0 °C d\'un défaut n\'est pas une température');
  assert.deepEqual([r.journal.lignes, r.journal.trous], [1, 0]);
  assert.deepEqual(r.alertes.map(a => [a.genre, a.texte]), [['', ''], ['', 'texte brut']]);
  assert.deepEqual(r.maj.map(m => [m.source, m.etape, m.version, m.detail]), [['direct', 'telechargement', null, null], ['sante', 'echec', null, null]]);
  assert.deepEqual(r.redemarrages.map(x => [x.raison, x.version]), [['', null], ['', null]]);

  // Ce qui casse autour : statistiques, abonné parti, disque plein.
  s.integrer = () => { throw new Error('panne de calcul'); };
  publier(b, 'statut', 'en ligne');
  delete s.integrer;
  assert.ok(b.journal.includes(`suivi : ${ID}, statistiques : panne de calcul`));
  const fin = s.abonner(ID, () => { throw new Error('parti'); });
  assert.doesNotThrow(() => publier(b, 'statut', 'en ligne'));
  fin();
  s.disquePlein = true;
  publier(b, 'statut', 'en ligne');
  publier(b, 'statut', 'en ligne');
  s.disquePlein = false;
  assert.equal(b.journal.filter(m => m === `suivi : disque presque plein, ${ID} n'est plus gardé tant que la place manque`).length, 1, 'dit une fois');
  assert.equal(s.direct(ID).aujourdhui.ecartees, 2);
  // Arrêt sans auteur, effacement d'un identifiant invalide.
  assert.equal(s.arreter(ID), true);
  assert.ok(b.journal.includes(`suivi : ${ID} n'est plus suivi`));
  assert.equal(s.supprimer('pas-un-socle'), false);
});

test('suivi : disque qui refuse, ancien résumé repris, fichiers abîmés ou en double', async t => {
  const b = banc(t);
  const { s, d } = b;
  // Le dossier du socle est un fichier : rien ne s'écrit, tout se dit au journal.
  const ID2 = 'terraBL0QU2';
  fs.mkdirSync(path.join(d, 'suivi'), { recursive: true });
  fs.writeFileSync(path.join(d, 'suivi', ID2), 'pas un dossier');
  s.commencer(ID2, { par: 'noe' });
  publier(b, 'suivi', { up: 10, rssi: -60, heap: 100000, zones: [] }, ID2);
  b.avancer(60000);
  publier(b, 'suivi', { up: 70, rssi: -60, heap: 100000, zones: [] }, ID2);
  s.tourner();
  for (const debut of [`suivi : ${ID2}, écriture impossible`, `suivi : ${ID2}, moyennes à la minute`, `suivi : ${ID2}, résumé du jour`]) {
    assert.ok(b.journal.some(m => m.startsWith(debut)), debut);
  }

  // Un résumé du jour écrit par une version d'avant le capteur de courant : repris, complété.
  const ID3 = 'terraANC1EN';
  s.commencer(ID3, { par: 'noe' });
  publier(b, 'statut', 'en ligne', ID3);
  s.tourner();
  const jour = new Date(b.t()).toISOString().slice(0, 10);
  const fResume = path.join(d, 'suivi', ID3, `${jour}.resume.json`);
  const ancien = JSON.parse(fs.readFileSync(fResume, 'utf8'));
  delete ancien.courant; delete ancien.tension;
  fs.writeFileSync(fResume, JSON.stringify(ancien));
  const b2 = banc(t, { dossier: d }, b.t());
  publier(b2, 'suivi', { up: 100, courantA: 1.2, tensionV: 12, zones: [] }, ID3);
  assert.deepEqual(b2.s.direct(ID3).aujourdhui.courant.n, 1);
  // Un résumé d'un autre format, ou d'un autre jour, n'est pas lu.
  fs.writeFileSync(path.join(d, 'suivi', ID3, '2026-11-01.resume.json'), JSON.stringify({ ...ancien, format: 'ancien', jour: '2026-11-01' }));
  fs.writeFileSync(path.join(d, 'suivi', ID3, '2026-11-02.resume.json'), JSON.stringify({ ...ancien, jour: '2026-10-31' }));
  assert.deepEqual(b2.s.jours(ID3).map(j => j.jour), [jour]);
  assert.deepEqual(b2.s.jours(ID3, { de: Date.parse('2026-11-01'), a: Date.parse('2026-11-02T23:00:00Z') }), [], 'hors période');

  // Fichiers : un jour en double (compressé et non), lignes vides ou illisibles, archive abîmée.
  const ID4 = 'terraF1CH4R';
  const dir = path.join(d, 'suivi', ID4);
  fs.mkdirSync(dir, { recursive: true });
  const e = (tt, v) => JSON.stringify({ t: tt, type: 'socle', sujet: 'statut', v });
  const t18 = Date.parse('2026-11-18T10:00:00Z'), t19 = Date.parse('2026-11-19T10:00:00Z');
  fs.writeFileSync(path.join(dir, '2026-11-18.ndjson.gz'), zlib.gzipSync(e(t18, 'a') + '\n'));
  fs.writeFileSync(path.join(dir, '2026-11-18.ndjson'), '\n' + 'pas du JSON\n' + e(t18 + 1000, 'b') + '\n');
  fs.writeFileSync(path.join(dir, '2026-11-19.ndjson'), e(t19, 'c') + '\n');
  fs.writeFileSync(path.join(dir, '2026-11-17.ndjson.gz'), 'pas une archive');
  assert.deepEqual(s.fichiers(ID4).map(f => path.basename(f.chemin)), ['2026-11-17.ndjson.gz', '2026-11-18.ndjson.gz', '2026-11-18.ndjson', '2026-11-19.ndjson']);
  const lues = [];
  for await (const x of s.lire(ID4)) lues.push(x.v);
  assert.deepEqual(lues, ['a', 'b', 'c']);
  assert.ok(b.journal.some(m => m.startsWith(`suivi : ${ID4}, lecture de 2026-11-17.ndjson.gz`)));
  const rien = [];
  for await (const x of s.lire('pas-un-socle')) rien.push(x);
  assert.deepEqual(rien, []);
});

test('suivi : séries (bornes par défaut, pas illisible, fichiers abîmés, plafond de points)', async t => {
  const b = banc(t, {}, Date.parse('2026-11-20T12:00:00Z'));
  const { s, d } = b;
  assert.deepEqual(await s.serie('pas-un-socle', {}), { pasS: 60, colonnes: (await s.serie('pas-un-socle', {})).colonnes, points: [] });
  // Sans dossier : aucune moyenne à la minute ; bornes et pas par défaut.
  const vide = await s.serie(ID, { pasS: 0 });
  assert.deepEqual([vide.pasS, vide.points], [60, []]);
  // Moyennes à la minute : un dossier au nom d'un fichier, des lignes illisibles ou hors période.
  const dir = path.join(d, 'suivi', ID);
  fs.mkdirSync(path.join(dir, '2026-11-19.minutes.ndjson'), { recursive: true });
  const m0 = Math.floor(Date.parse('2026-11-20T11:30:00Z') / 1000);
  fs.writeFileSync(path.join(dir, '2026-11-20.minutes.ndjson'), ['pas du JSON', '{"pas":"un tableau"}', JSON.stringify([m0 + 7200, 3000, 3000, null, null, 50, 50, null, null, -60, 100000]),
    JSON.stringify([m0, 3000, 3000, null, null, 50, 50, null, null, -60, 100000]), ''].join('\n'));
  const parMinute = await s.serie(ID, { de: Date.parse('2026-11-19T12:00:00Z'), a: b.t(), pasS: 60 });
  assert.equal(parMinute.points.length, 1, 'une seule minute dans la période');
  // Série fine, lue dans les entrées : sans signal, sans chauffe ; une santé sans signal.
  s.commencer(ID, { par: 'noe' });
  publier(b, 'suivi', { zones: [{ temp: 30, consigne: 30, chauffe: 0 }] });
  publier(b, 'sante', { uptime: 10 });
  const fine = await s.serie(ID, { de: b.t() - 60000, a: b.t(), pasS: 5 });
  assert.equal(fine.pasS, 5);
  assert.equal(fine.points.length, 1);
  // Plafond : 20 000 points au plus.
  const ID5 = 'terraPL4F0N';
  fs.mkdirSync(path.join(d, 'suivi', ID5), { recursive: true });
  const debut = Date.parse('2026-11-20T05:00:00Z');
  fs.writeFileSync(path.join(d, 'suivi', ID5, '2026-11-20.ndjson'),
    Array.from({ length: 20005 }, (_, i) => JSON.stringify({ t: debut + i * 1000, type: 'socle', sujet: 'suivi', v: { zones: [{ temp: 30, consigne: 30 }] } })).join('\n') + '\n');
  const pleine = await s.serie(ID5, { de: debut, a: debut + 20004 * 1000, pasS: 1 });
  assert.equal(pleine.points.length, 20001, '20 000 tranches complètes, puis celle en cours ; le reste n\'est pas lu');
});

test('suivi : liste et direct (fichier disparu, socle sans données, dossier effacé), disque, entretien', async t => {
  const premier = banc(t);
  for (const id of ['terraMMMMM1', 'terraZZZZZ1', 'terraAAAAA1']) premier.s.commencer(id, { par: 'noe' });
  // Le serveur redémarre : les socles suivis, sans rien en mémoire.
  const b = banc(t, { dossier: premier.d }, premier.t());
  const { s, d } = b;
  const dir = path.join(d, 'suivi', 'terraMMMMM1');
  fs.symlinkSync(path.join(dir, 'parti.ndjson'), path.join(dir, '2026-11-19.ndjson'));
  fs.rmSync(path.join(d, 'suivi', 'terraZZZZZ1'), { recursive: true });
  const liste = s.liste();
  assert.deepEqual(liste.map(x => x.id), ['terraAAAAA1', 'terraMMMMM1', 'terraZZZZZ1']);
  const aujourdhui = path.join(dir, `${new Date(b.t()).toISOString().slice(0, 10)}.ndjson`);
  assert.deepEqual(liste.find(x => x.id === 'terraMMMMM1').octets, fs.statSync(aujourdhui).size, 'un fichier parti entre-temps ne compte pas');
  const neuf = liste.find(x => x.id === 'terraZZZZZ1');
  assert.deepEqual([neuf.premierJour, neuf.vu, neuf.presence], [null, null, null]);
  assert.equal(s.direct('terraINCON1'), null);
  const direct = s.direct('terraZZZZZ1');
  assert.deepEqual([direct.presence, direct.statut, direct.vu, direct.sante, direct.etats, direct.releve, direct.aujourdhui], [null, null, null, null, [], null, null]);
  // La place sur le disque : plus assez, puis revenue.
  s.minLibreOctets = Infinity;
  s.verifierDisque();
  s.minLibreOctets = 0;
  s.verifierDisque();
  assert.ok(b.journal.some(m => /^suivi : il reste \d+ Mo sur le disque, l'enregistrement s'arrête$/.test(m)));
  assert.ok(b.journal.includes('suivi : la place est revenue, l\'enregistrement reprend'));
  // Le dossier du suivi effacé sous ses pieds : ni liste, ni disque, ni entretien ne tombent.
  fs.rmSync(path.join(d, 'suivi'), { recursive: true, force: true });
  assert.deepEqual(s.liste().map(x => x.id), ['terraAAAAA1', 'terraMMMMM1', 'terraZZZZZ1']);
  assert.doesNotThrow(() => s.verifierDisque());
  assert.equal(await s.compresserAnciens(), 0);
  assert.equal(s.purger(), 0);
});

test('suivi : un prototype sans reproche trois jours durant — verdict « bon »', t => {
  const b = banc(t, {}, Date.parse('2026-11-20T08:00:00Z'));
  const { s } = b;
  s.commencer(ID, { par: 'noe' });
  for (let j = 0; j < 3; j++) {
    publier(b, 'statut', 'en ligne');
    for (let m = 0; m < 120; m++) {
      const ecart = j === 2 ? -0.3 : -0.2;                          // un manque plus grand le troisième jour
      publier(b, 'sante', { uptime: 100000 + j * 86400 + m * 60, rssi: -60, heap: 120000, heapMin: 110000, epoch: Math.round(b.t() / 1000),
        cpt: { wifiReco: 0, mqttReco: 0, sondes: [0, 0], boucleMaxMs: 40 + j * 10 } });
      // Les deuxième et troisième jours, six minutes tapis à fond sans tenir la
      // consigne (la dernière compte à part : la puissance manque), moins le troisième.
      const aFond = j > 0 && m >= 80 && m < 86;
      publier(b, 'suivi', { up: 100000 + j * 86400 + m * 60, rssi: -60, heap: 120000, blocMax: 90000 - j * 1000, boucleMs: 30 + j * 10,
        zones: [aFond ? { temp: j === 1 ? 28.7 : 28.8, consigne: 30, chauffe: 1, demande: 100 } : { temp: 30 + ecart, consigne: 30, chauffe: 1, demande: 40 },
          { temp: 26, consigne: 26, chauffe: 0, demande: 0 }] });
      // La zone 2 un peu chaude, sans chauffer (le soleil), un peu plus chaque jour.
      if (m === 60) publier(b, 'zone2/etat', { temp: 26.6 + j * 0.2, consigne: 26, chauffe: '0' });
      // Le deuxième jour, un redémarrage que seul le relevé annonce, sans raison connue.
      if (j === 1 && m === 30) publier(b, 'suivi', { up: 5, zones: [] });
      if (m === 61) publier(b, 'zone2/etat', { temp: 26, consigne: 26, chauffe: '0' });
      b.avancer(60000);
    }
    s.tourner();
    if (j < 2) b.avancer(JOUR - 120 * 60000);
  }
  // Le redémarrage sans raison : ni anormal, ni mise sous tension.
  const r = s.bilan(ID, { de: 0, a: b.t() });
  assert.match(r.controles.find(c => c.cle === 'redemarrages').detail, /^1 redémarrage\(s\) en tout, dont 0 mise\(s\) sous tension$/);
  assert.equal(r.jours, 3);
  assert.deepEqual(r.controles.filter(c => c.ok === false).map(c => c.cle), []);
  assert.equal(r.verdict, 'bon');
  const z2 = s.jours(ID).map(x => x.zones[1].ambianteMax);
  assert.ok(z2[2] > z2[0], `soleil plus fort le troisième jour (${z2})`);
  assert.deepEqual(s.jours(ID).map(x => x.zones[0].puissanceMax), [null, 1.3, 1.2], 'tapis à fond : le manque de chaque jour');
  assert.equal(r.zones[0].puissanceMax, 1.3);
  assert.match(r.controles.find(c => c.cle === 'puissance1').detail, /^jusqu'à −1,3 °C : pièce froide/);
});

test('suivi : routes de la console (méthode, socle arrêté, pas par défaut, erreur inattendue)', async t => {
  const b = banc(t);
  const { s } = b;
  const api = apiFactice({ note: 'banc' });
  const appel = async (methode, chemin, requete = '') => {
    const res = reponse();
    await s.traiter(api, { headers: {}, on() {} }, res, methode, chemin, new URL(`http://x${chemin}${requete}`), { qui: 'noe', role: 'admin' });
    return res;
  };
  s.commencer(ID, { par: 'noe' });
  publier(b, 'statut', 'en ligne');
  assert.equal((await appel('PUT', `/api/admin/suivi/${ID}`)).code, 405);
  const serie = await appel('GET', `/api/admin/suivi/${ID}/serie`, '?de=-2h');
  assert.equal(serie.corps.pasS, 12, 'deux heures en 600 points : 12 s');
  s.arreter(ID, { par: 'noe' });
  assert.deepEqual((await appel('GET', `/api/admin/suivi/${ID}`)).corps, { id: ID, arrete: true });
  // Une erreur qui n'est pas le plafond : remontée telle quelle.
  // Plafond atteint : 409.
  s.max = 0;
  assert.equal((await appel('POST', '/api/admin/suivi/terraPL4F0N')).code, 409);
  s.commencer = () => { throw new Error('configuration illisible'); };
  await assert.rejects(appel('POST', '/api/admin/suivi/terraAUTRE9'), /configuration illisible/);
});

test('suivi : export (sans compression, période donnée, socle arrêté ou sans données) et direct, abandonnés en route', async t => {
  const b = banc(t);
  const { s } = b;
  s.commencer(ID, { par: 'noe' });
  publier(b, 'statut', 'en ligne');
  // Sans Accept-Encoding, depuis une date : en clair, la date dans l'en-tête.
  const res = reponse();
  await s.exporter(ID, { de: b.t() - 3600000, a: b.t() }, { headers: {} }, res);
  assert.equal(res.entetes['Content-Encoding'], undefined);
  const doc = JSON.parse(res.morceaux.join(''));
  assert.equal(doc.de, new Date(b.t() - 3600000).toISOString());
  assert.ok(doc.nombre >= 1 && doc.nombre === doc.entrees.length);
  // Un socle suivi sans rien d'enregistré, depuis toujours : le nom du fichier part d'aujourd'hui.
  s.commencer('terraV1DE00', { par: 'noe' });
  const vide = reponse();
  await s.exporter('terraV1DE00', { de: 0, a: b.t() }, { headers: {} }, vide);
  const jour = new Date(b.t()).toISOString().slice(0, 10);
  assert.match(vide.entetes['Content-Disposition'], new RegExp(`suivi-terraV1DE00-${jour}_${jour}\\.json`));
  // Rien d'enregistré du tout, depuis toujours : la période part d'aujourd'hui.
  const rien = reponse();
  await s.exporter('terraR1EN00', { de: 0, a: b.t() }, { headers: {} }, rien);
  assert.match(rien.entetes['Content-Disposition'], new RegExp(`suivi-terraR1EN00-${jour}_${jour}`));
  // Arrêté : « suivi » vaut null.
  s.arreter(ID, { par: 'noe' });
  const arrete = reponse();
  await s.exporter(ID, { de: 0, a: b.t() }, { headers: {} }, arrete);
  assert.equal(JSON.parse(arrete.morceaux.join('')).suivi, null);

  // Un client lent qui s'en va pendant l'export : l'export s'arrête, sans écouteur laissé.
  for (let i = 0; i < 5; i++) publier(b, 'statut', 'en ligne', 'terraV1DE00');
  const lent = Object.assign(reponse(), { write(m) { this.morceaux.push(String(m)); return false; } });
  const fin = s.exporter('terraV1DE00', { de: 0, a: b.t() }, { headers: {} }, lent);
  await new Promise(r => setImmediate(r));
  lent.emit('close');
  await fin;
  assert.equal(lent.morceaux.length, 1, 'l\'en-tête seulement');
  assert.equal(lent.listenerCount('drain') + lent.listenerCount('close'), 1, 'seul l\'écouteur de fermeture de l\'export reste');

  // Direct d'un socle arrêté ; fermeture vue deux fois ; lecteur trop lent décroché.
  const req = new EventEmitter();
  const direct = reponse();
  s.flux(ID, req, direct);
  assert.deepEqual(JSON.parse(direct.morceaux[0].split('data: ')[1]), { id: ID, arrete: true });
  req.emit('close');
  direct.emit('error', new Error('déjà fermé'));
  assert.equal(s.fluxOuverts, 0);
  const lentDirect = reponse();
  s.flux('terraV1DE00', new EventEmitter(), lentDirect);
  lentDirect.writableLength = 2 * 1048576;
  publier(b, 'statut', 'en ligne', 'terraV1DE00');
  assert.equal(lentDirect.fini, true, 'décroché plutôt que gardé en mémoire');
  publier(b, 'statut', 'en ligne', 'terraV1DE00');
  assert.equal(s.fluxOuverts, 0);
});
