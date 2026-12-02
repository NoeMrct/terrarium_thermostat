'use strict';
/* L'atelier, chaque cas limite : défauts en mots, registre relu, fiches et
   lots refusés, conflits, expéditions et reprises, Wi-Fi du banc (changé,
   oublié), surveillance du rodage (redémarrage sans raison, absence qui se
   prolonge ou se dissipe), dossier de fabrication (relu, abîmé, impossible à
   écrire), rapport de rodage chiffré et ce qui le fait échouer, verdicts,
   socles en ligne au banc, alertes groupées.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { Atelier, AlertesAtelier, defautDe } = require('../lib/atelier');
const { Historique } = require('../lib/historique');
const { Evenements } = require('../lib/evenements');

const ID = 'terraAT3L13';
const attendre = ms => new Promise(r => setTimeout(r, ms));

function dossierTemp(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-atelier-branches-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
// Un atelier à l'horloge réglable, avec un broker factice et ce qui s'écrit.
function banc(t, options = {}) {
  let maintenant = Date.parse('2026-11-20T08:00:00Z');
  const d = options.dossier || dossierTemp(t);
  const journal = [], audit = [];
  const broker = Object.assign(new EventEmitter(), { flotte: {} });
  const a = new Atelier(d, { cleSecrete: 'secret-du-banc', broker, audit: { noter: x => audit.push(x) }, journal: m => journal.push(m),
    maintenant: () => maintenant, delaiAlertesMs: 60000, ...options });
  a.brancher(broker);
  t.after(() => a.arreter());
  return { a, d, broker, journal, audit, avancer: ms => { maintenant += ms; }, t: () => maintenant };
}
const enRodage = (b, extra = {}) => ({ id: ID, etat: 'actif', etape: 4, liaison: 'serveur', rodage: { debut: b.t(), fin: b.t() + 3600000 }, ...extra });

test('atelier : défauts en mots', () => {
  assert.equal(defautDe(null), null);
  assert.equal(defautDe({ defaut: true }), 'DÉFAUT');
  assert.equal(defautDe({ defaut: '1', defaut_libelle: 'OK' }), 'DÉFAUT');
  assert.equal(defautDe({ defaut: 'SONDE MUETTE' }), 'SONDE MUETTE');
  assert.equal(defautDe({ defaut: 'ok' }), null);
  assert.equal(defautDe({ defaut: '0' }), null);
});

test('atelier : registre relu, fiches, lots et Wi-Fi refusés ou acceptés', t => {
  const d = dossierTemp(t);
  fs.writeFileSync(path.join(d, 'atelier.json'), JSON.stringify({ v: 1, socles: {}, lots: {} }));
  const b = banc(t, { dossier: d });
  const { a } = b;
  assert.equal(a.d.rev, 0, 'sans révision notée : 0');
  assert.equal(a.socle('pas-un-socle'), null);
  assert.equal(a.vueWifi(), null);
  assert.throws(() => a.ecrireSocle('pas-un-socle', {}, 0, 'noe'), /identifiant de socle invalide/);
  assert.throws(() => a.ecrireSocle(ID, { lot: 'Lot 1' }, 0, 'noe'), /lot invalide/);
  assert.throws(() => a.ecrireLot('Lot 1', { nom: 'x' }, 'noe'), /identifiant de lot invalide/);
  assert.throws(() => a.ecrireLot('lot-1', {}, 'noe'), /nom du lot attendu/);
  const lot = a.ecrireLot('lot-1', { nom: 'Premier lot' }, 'noe');
  assert.equal(lot.cree, b.t(), 'créé maintenant');
  b.avancer(1000);
  assert.equal(a.ecrireLot('lot-1', { nom: 'Premier lot (renommé)' }, 'noe').cree, lot.cree, 'garde sa date');
  // Conflit : un poste qui n'a jamais vu la fiche, sans date de mise à jour.
  a.ecrireSocle(ID, { etat: 'actif', etape: 1 }, 0, 'noe');
  assert.equal(a.ecrireSocle(ID, { etat: 'actif', etape: 2 }, 0, 'autre').conflit, true);
  // Expédié dans un lot, puis repris par la console.
  const rev = a.socle(ID).rev;
  a.ecrireSocle(ID, { etat: 'expedie', etape: 5, lot: 'lot-1' }, rev, 'noe');
  assert.deepEqual(b.audit.at(-1).details, { lot: 'lot-1' });
  a.ecrireSocle(ID, { etat: 'actif', etape: 3 }, a.socle(ID).rev, 'noe');
  assert.deepEqual([b.audit.at(-1).action, b.audit.at(-1).details], ['atelier.reprendre', { par: 'console' }]);
  // Wi-Fi : refusé, sans mot de passe, avec, mot de passe changé, oublié deux fois.
  assert.throws(() => a.ecrireWifi({}, 'noe'), /nom du Wi-Fi/);
  a.ecrireWifi({ ssid: 'banc' }, 'noe');
  assert.deepEqual([a.d.wifi.mdp, b.audit.at(-1).details], [null, { motDePasse: 'aucun' }]);
  a.ecrireWifi({ ssid: 'banc', motDePasse: 'premier-mdp' }, 'noe');
  assert.deepEqual(b.audit.at(-1).details, { motDePasse: 'chiffré' }, 'un mot de passe apparaît : noté');
  const avant = b.audit.length;
  a.ecrireWifi({ ssid: 'banc', motDePasse: 'premier-mdp' }, 'noe');
  assert.equal(b.audit.length, avant, 'rien de changé : rien de noté');
  a.ecrireWifi({ ssid: 'banc', motDePasse: 'second-mdp' }, 'noe');
  assert.equal(b.audit.length, avant + 1, 'mot de passe changé : noté');
  assert.equal(a.oublierWifi('noe'), true);
  a.d.wifi = null;
  assert.equal(a.oublierWifi('noe'), false);
});

test('atelier : surveillance du rodage (redémarrage, absence prolongée ou dissipée, journal plafonné)', async t => {
  const b = banc(t, { delaiHorsLigneMs: 20 });
  const { a, broker } = b;
  a.d.socles[ID] = enRodage(b, { rodage: { debut: b.t(), fin: b.t() + 3600000, incidents: 'abîmés' } });
  broker.emit('redemarrage', ID, {});
  assert.deepEqual(a.socle(ID).rodage.incidents.map(i => i.texte), ['redémarrage'], 'sans raison connue');
  // Hors ligne puis de retour avant le délai : l'alerte ne part pas.
  broker.emit('horsLigne', ID);
  broker.emit('enLigne', ID);
  assert.equal(a.absences.size, 0);
  assert.equal(a.socle(ID).rodage.incidents.at(-1).texte, 'de retour en ligne');
  // Hors ligne, puis sorti du rodage avant le délai : rien ne part non plus.
  broker.emit('horsLigne', ID);
  a.socle(ID).etape = 5;
  await attendre(60);
  assert.equal(a.alertes.file.length, 1, 'seule l\'alerte du redémarrage attend');
  // Une absence encore en attente à l'arrêt de l'atelier.
  a.socle(ID).etape = 4;
  broker.emit('horsLigne', ID);
  a.arreter();
  assert.equal(a.absences.size, 0);
  // Plus de 100 incidents, plus de 200 lignes de journal : les plus anciens partent.
  for (let i = 0; i < 205; i++) a.incident(a.socle(ID), `incident ${i}`, false);
  assert.deepEqual([a.socle(ID).rodage.incidents.length, a.socle(ID).journal.length], [100, 200]);
});

test('atelier : dossier de fabrication relu, abîmé, impossible à écrire', t => {
  const b = banc(t);
  const { a, d } = b;
  a.d.socles[ID] = { id: ID, journal: [{ t: b.t(), texte: 'monté' }, { t: 'jamais', texte: 'sans date' }] };
  a.publier(a.socle(ID));
  // Relu par un nouvel atelier : les lignes déjà au dossier n'y reviennent pas.
  fs.appendFileSync(path.join(d, 'atelier', 'dossiers', `${ID}.ndjson`), 'pas du JSON\n');
  const b2 = banc(t, { dossier: d });
  b2.a.d.socles[ID] = { id: ID, journal: [{ t: b.t(), texte: 'monté' }] };
  b2.a.archiver(b2.a.socle(ID), { etat: 'actif', etape: 2 }, '');
  const dossier = b2.a.dossierDe(ID);
  assert.equal(dossier.filter(l => l.texte === 'monté').length, 1);
  assert.deepEqual(dossier.at(-1), { t: b2.t(), genre: 'etape', texte: '—, étape —', etat: null, etape: null, par: null });
  assert.deepEqual(b2.a.dossierDe('pas-un-socle'), []);
  b2.a.archiver({ id: 'pas-un-socle' }, null, 'noe');
  // Le dossier ne peut plus s'écrire : dit au journal.
  fs.rmSync(path.join(d, 'atelier', 'dossiers'), { recursive: true });
  fs.writeFileSync(path.join(d, 'atelier', 'dossiers'), 'pas un dossier');
  b2.a.d.socles[ID].journal.push({ t: b2.t() + 1, texte: 'nouvelle ligne' });
  b2.a.publier(b2.a.socle(ID));
  assert.ok(b2.journal.some(m => m.startsWith(`atelier : dossier de ${ID} non écrit`)));
});

test('atelier : rapport de rodage chiffré, ce qui le fait échouer, verdicts', t => {
  const b = banc(t);
  const d = b.d;
  const historique = new Historique(d);
  const evenements = new Evenements(d, { maintenant: () => b.t() });
  const b2 = banc(t, { dossier: d, historique, evenements });
  const { a } = b2;
  const debut = Date.parse('2026-11-20T06:00:00Z');
  // Deux heures, une mesure par minute : zone 1 jamais à sa consigne (et en défaut
  // un temps) ; zone 2 n'y arrive qu'au bout de 100 minutes (trop chaude puis en dérive avant).
  const lignes = [];
  for (let m = 0; m < 120; m++) {
    if (m >= 60 && m < 80) continue;                 // vingt minutes sans mesure
    const ep = debut / 1000 + m * 60;
    lignes.push(JSON.stringify([ep, 2500, 3000, m < 100 ? 2000 : 2600, 2600, 50, 50, 100, 100, m < 10 ? 1 : 0, m < 20 ? 2 : m < 30 ? 3 : 0, -60, 120000, 1000 + m * 60]));
  }
  fs.mkdirSync(path.join(d, 'historique', ID), { recursive: true });
  fs.writeFileSync(path.join(d, 'historique', ID, '2026-11-20.ndjson'), lignes.join('\n') + '\n');
  evenements.noter(ID, 'coupure', { de: debut, a: debut + 60000 });
  const s = { id: ID, rodage: { debut, fin: debut + 7200000 } };
  assert.equal(a.rapportRodage({ id: ID, rodage: { debut, fin: debut } }), null, 'durée nulle');
  const r = a.rapportRodage(s);
  const [z1, z2] = r.zones;
  assert.deepEqual([z1.miseEnTemperatureMin, z1.dansTolerance, z1.depassementMax, z1.sousConsigneMax, z1.ecartMoyen], [null, null, null, null, null]);
  assert.deepEqual(z1.alertesMin, { defaut: 10, tropChaud: 0, derive: 0 });
  assert.deepEqual(z2.alertesMin, { defaut: 0, tropChaud: 20, derive: 10 });
  assert.equal(z2.miseEnTemperatureMin, 100);
  assert.equal(r.couverture, 83.3);
  for (const p of ['mesures sur 83.3 % du rodage seulement (21 min sans données)', 'zone 1 : jamais à sa consigne (à ±1 °C)', 'zone 2 : consigne atteinte en 100 min (plus de 90)', 'zone 1 : 10 min en défaut', '1 coupure(s) de courant']) {
    assert.ok(r.problemes.includes(p), p);
  }
  // Verdicts : hors ligne sans dernier signe ; défaut de zone ; réussi sans historique.
  const b3 = banc(t);
  b3.a.d.socles[ID] = enRodage(b3);
  b3.avancer(3600000 + 31 * 60000);
  b3.a.tourner();
  assert.equal(b3.a.socle(ID).rodage.verdict.texte, 'hors ligne à la fin du rodage');
  const b4 = banc(t);
  b4.a.d.socles[ID] = enRodage(b4);
  b4.a.d.socles.terraVERD02 = { ...enRodage(b4), id: 'terraVERD02' };
  b4.avancer(3600000);
  for (const [id, defaut] of [[ID, '0'], ['terraVERD02', '1']]) {
    b4.broker.flotte[id] = { statut: 'en ligne', sante: { uptime: 3600 }, santeRecue: b4.t(), vu: b4.t(), zones: { 0: { defaut, defaut_libelle: 'SONDE' } } };
  }
  b4.a.tourner();
  assert.match(b4.a.socle(ID).rodage.verdict.texte, /^En marche depuis 1 h, sans redémarrage ni défaut$/);
  assert.equal(b4.a.socle('terraVERD02').rodage.verdict.texte, 'zone 1 : SONDE');
});

test('atelier : socles en ligne au banc (données incomplètes), routes refusées', async t => {
  const b = banc(t, { comptes: { proprietaires: () => [], utilisateur: () => null, alertesAtelier: () => null } });
  const { a, broker } = b;
  broker.flotte.terraBANC02 = { statut: 'en ligne', vu: b.t(), sante: { version: 36, uptime: 'long', rssi: '' }, zones: { 0: null, 9: { temp: 30 }, 1: { temp: 'x', consigne: 26 } } };
  broker.flotte.terraBANC01 = { statut: 'en ligne', vu: b.t(), santeRecue: b.t() - 10000, sante: { version: '3.6.0', uptime: 50 }, zones: {} };
  a.d.socles.terraBANC01 = { id: 'terraBANC01' };
  broker.flotte.terraBANC03 = { statut: 'en ligne', vu: b.t(), sante: { uptime: 42 }, zones: {} };      // santé sans heure de réception
  broker.flotte.terraBANC04 = { statut: 'en ligne', sante: { uptime: 42 }, zones: {} };                 // jamais vu : pas au banc
  const vus = a.enLigne({ role: 'atelier' }).socles;
  assert.deepEqual(vus.map(x => x.id), ['terraBANC01', 'terraBANC02', 'terraBANC03']);
  assert.equal(vus[2].uptime, 42);
  assert.deepEqual([vus[0].uptime, vus[0].registre], [60, { etat: null, etape: null }]);
  assert.deepEqual([vus[1].version, vus[1].uptime, vus[1].rssi, vus[1].zones], [null, null, null, [null, { temp: null, consigne: 26, defaut: null }]]);
  assert.deepEqual(a.etatSocle('terraINCON1'), { enLigne: false });
  broker.flotte.terraNUAG01 = { statut: 'en ligne' };
  assert.deepEqual(a.etatSocle('terraNUAG01'), { enLigne: false, uptime: null, zones: [], vu: null });
  // Routes : lot invalide, alertes sans booléen, rapport d'un rodage en cours.
  const api = { json(res, code, d) { res.code = code; res.corps = d; }, erreur(res, code, m) { res.code = code; res.corps = { erreur: m }; }, lireJson: async () => ({ email: 'oui' }) };
  const appel = async (methode, chemin, qui = { qui: 'noe', login: 'noe', role: 'atelier' }) => {
    const res = {};
    await a.traiter(api, {}, res, methode, chemin, new URL(`http://x${chemin}`), qui);
    return res;
  };
  assert.equal((await appel('PUT', '/api/atelier/lots/Lot 1')).code, 400);
  assert.deepEqual((await appel('POST', '/api/atelier/alertes')).corps, { erreur: 'email : true ou false' });
  a.d.socles[ID] = enRodage(b);
  assert.deepEqual((await appel('GET', `/api/atelier/socles/${ID}/rodage`)).corps, { id: ID, rapport: null });
});

test('atelier : alertes groupées (pluriels, rodage échoué, e-mail en panne, sans comptes)', async () => {
  assert.equal(AlertesAtelier.resume([{ type: 'echec' }, { type: 'echec' }, { type: 'incident' }, { type: 'horsligne' }]), '2 rodages échoués, 2 incidents');
  const journal = [], envoyes = [];
  const comptes = { equipeAtelier: () => [{ login: 'noe', email: 'noe@exemple.fr' }], alertesAtelier: () => ({ email: true }), abonnementsPush: () => [] };
  const al = new AlertesAtelier({ comptes, courriel: { envoyer: async m => { envoyes.push(m); throw new Error('relais injoignable'); } }, journal: m => journal.push(m), delaiMs: 60000 });
  al.signaler({ socle: ID, type: 'echec', texte: 'rodage échoué — zone 1' });
  assert.equal(await al.vider(), 1);
  assert.equal(envoyes[0].sujet, `Atelier : ${ID}, rodage échoué`);
  assert.ok(journal.includes('atelier : e-mail d\'alerte non envoyé (relais injoignable)'));
  const sansComptes = new AlertesAtelier({ comptes: null, journal: () => {}, delaiMs: 60000 });
  sansComptes.signaler({ socle: ID, type: 'pret', texte: 'prêt' });
  assert.equal(await sansComptes.vider(), 0);
});
