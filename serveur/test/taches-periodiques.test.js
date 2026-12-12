'use strict';
/* Les tâches que le serveur fait de lui-même, à intervalles : purges (historique,
   suivi, journal d'audit, rapports, événements, flotte), compression des jours
   passés, accès support échus et relances, carnets du mois, rodages de
   l'atelier, suivi, photo de la flotte, tendances. Chacune écrit au journal ce
   qu'elle a fait, et une erreur dans l'une ne fait tomber ni le serveur ni les
   autres. Raccourcies ici à quelques dizaines de millisecondes.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { demarrerServeur } = require('../serveur');

const attendre = ms => new Promise(r => setTimeout(r, ms));
function attendreQue(condition, delaiMs = 5000) {
  return new Promise((res, rej) => {
    const debut = Date.now();
    const t = setInterval(() => {
      if (condition()) { clearInterval(t); res(); } else if (Date.now() - debut > delaiMs) { clearInterval(t); rej(new Error('délai dépassé')); }
    }, 10);
  });
}

test('tâches périodiques : purges et compression écrites au journal, erreurs tenues', async t => {
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-taches-'));
  // De quoi purger : un jour d'historique, un jour de suivi, un mois d'événements,
  // un rapport et une photo de la flotte bien plus vieux que leurs durées.
  const vieux = '2020-01-02';
  fs.mkdirSync(path.join(donnees, 'historique', 'terraA1B2C3'), { recursive: true });
  fs.writeFileSync(path.join(donnees, 'historique', 'terraA1B2C3', `${vieux}.ndjson`), '[1577923200,2000,2500,null,null]\n');
  // Un jour récent non compressé (avant-hier) : la compression le prend.
  const avantHier = new Date(Date.now() - 4 * 86400000).toISOString().slice(0, 10);   // un jour passé (plus de deux jours)
  const t0 = Math.floor(Date.parse(avantHier + 'T12:00:00Z') / 1000);
  fs.writeFileSync(path.join(donnees, 'historique', 'terraA1B2C3', `${avantHier}.ndjson`), `[${t0},2000,2500,null,null]\n`);
  fs.mkdirSync(path.join(donnees, 'suivi', 'terraA1B2C3'), { recursive: true });
  fs.writeFileSync(path.join(donnees, 'suivi', 'terraA1B2C3', `${vieux}.ndjson`), '{"t":1577923200000,"type":"serveur"}\n');
  fs.mkdirSync(path.join(donnees, 'evenements', 'terraA1B2C3'), { recursive: true });
  fs.writeFileSync(path.join(donnees, 'evenements', 'terraA1B2C3', '2020-01.ndjson'), '{"t":"2020-01-02T00:00:00.000Z","type":"en ligne"}\n');
  fs.writeFileSync(path.join(donnees, 'flotte-historique.ndjson'), '{"t":"2020-01-02T00:00:00.000Z","socles":1}\n');
  fs.mkdirSync(path.join(donnees, 'rapports'), { recursive: true });
  const rapport = path.join(donnees, 'rapports', '2020-01-02T00-00-00-000Z-noe.txt');
  fs.writeFileSync(rapport, 'vieux rapport');
  fs.utimesSync(rapport, new Date('2020-01-02'), new Date('2020-01-02'));

  const journal = [];
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: 'jeton-taches', journal: m => journal.push(m), pushActif: false,
    retentionJours: 30, suiviJours: 30, purgeMs: 60, echeancesMs: 40, carnetsMs: 40, atelierMs: 40, suiviMs: 40, flotteMs: 40, compressionMs: 400, tendancesPremierMs: 40 });
  t.after(() => s.arreter());
  await attendreQue(() => journal.some(m => /historique : \d+ fichier\(s\) purgé\(s\)/.test(m)) && journal.some(m => /rapports de diagnostic : 1 de plus d'un an/.test(m))
    && journal.some(m => /suivi : \d+ fichier\(s\) de plus de 30 jours/.test(m)) && journal.some(m => /historique : \d+ jour\(s\) compressé\(s\)/.test(m)));
  assert.equal(fs.existsSync(path.join(donnees, 'historique', 'terraA1B2C3', `${vieux}.ndjson`)), false);
  assert.equal(fs.existsSync(path.join(donnees, 'evenements', 'terraA1B2C3', '2020-01.ndjson')), false, 'les événements trop vieux aussi');
  assert.equal(fs.existsSync(rapport), false);
  assert.ok(fs.existsSync(path.join(donnees, 'historique', 'terraA1B2C3', `${avantHier}.ndjson.gz`)), 'le jour passé, compressé');
  // La photo de la flotte de l'heure : écrite.
  await attendreQue(() => s.flotteHistorique.lire(Date.now() - 3600000).length >= 1);

  // Une tâche qui échoue : dite au journal, les autres continuent. La photo
  // de la flotte, elle, compte un socle en ligne (vu sans défaut, en 3.6.0).
  const panne = () => { throw new Error('panne simulée'); };
  s.comptes.ajouterAppareil('terraA1B2C3');
  s.broker.flotte.terraA1B2C3 = { statut: 'en ligne', sante: { uptime: 100, version: '3.6.0' }, santeRecue: Date.now(), zones: { 0: { temp: 30, consigne: 30, defaut: '0' } }, vu: Date.now() };
  const photos = [];
  s.atelier.tourner = panne;
  s.suivi.tourner = panne;
  s.carnets.tourner = async () => { throw new Error('panne simulée'); };
  s.flotteHistorique.aNoter = () => true;
  s.flotteHistorique.noter = p => { photos.push(p); panne(); };
  await attendreQue(() => ['atelier : panne simulée', 'suivi : panne simulée', 'carnets : panne simulée', 'flotte : panne simulée'].every(x => journal.includes(x)));
  assert.deepEqual({ ...photos[0], comptes: undefined, suivis: undefined }, { socles: 1, enLigne: 1, horsLigne: 0, enDefaut: 0, versions: { '3.6.0': 1 }, comptes: undefined, suivis: undefined });
});

test('tâches périodiques : premières tendances et compression en erreur, dites au journal', async t => {
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-taches-'));
  const journal = [];
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, journal: m => journal.push(m), pushActif: false, compressionMs: 200, tendancesPremierMs: 200 });
  t.after(() => s.arreter());
  // Les tendances portent sur les socles enregistrés, même jamais vus par le broker.
  s.comptes.ajouterAppareil('terraT3ND01');
  const calcules = [];
  s.historique.compresser = async () => { throw new Error('disque en lecture seule'); };
  s.tendances.toutCalculer = ids => { calcules.push(ids); throw new Error('historique illisible'); };
  await attendreQue(() => journal.includes('historique : disque en lecture seule') && journal.includes('tendances : historique illisible'));
  assert.deepEqual(calcules[0], ['terraT3ND01']);
  await attendre(10);
});
