'use strict';
/* Des données d'une version d'avant, ou incomplètes : registre de l'atelier,
   flotte, configuration et résumés du suivi, demandes du support relus sans
   les champs d'aujourd'hui ; messages de socle sans zones ni compteurs
   lisibles ; réponses sans liste ; socles jamais vus. Chaque fois, une valeur
   par défaut plutôt qu'une erreur.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { demarrerServeur } = require('../serveur');
const { Atelier } = require('../lib/atelier');
const { Broker } = require('../lib/broker');
const { Comptes } = require('../lib/comptes');
const { Commandes } = require('../lib/commandes');
const { Rapatriement } = require('../lib/rapatriement');
const { Suivi, FORMAT } = require('../lib/suivi');
const { Support } = require('../lib/support');
const { Historique } = require('../lib/historique');

const ID = 'terraANC1EN';
const ADMIN = 'jeton-donnees-incompletes';
function dossier(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-donnees-incompletes-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

test('fichiers relus sans les champs d\'aujourd\'hui : atelier, flotte, suivi, support', t => {
  const d = dossier(t);
  fs.writeFileSync(path.join(d, 'atelier.json'), JSON.stringify({ v: 1, rev: 3 }));
  const a = new Atelier(d, { cleSecrete: 'x' });
  assert.deepEqual([a.d.socles, a.d.lots, a.d.rev], [{}, {}, 3]);
  fs.writeFileSync(path.join(d, 'flotte.json'), JSON.stringify({ version: 1 }));
  assert.deepEqual(new Broker(new Comptes(d), { dossier: d }).flotte, {});
  fs.mkdirSync(path.join(d, 'suivi'), { recursive: true });
  fs.writeFileSync(path.join(d, 'suivi', 'config.json'), JSON.stringify({ socles: { [ID]: { par: 'noe' } } }));
  assert.deepEqual(new Suivi(d, { compresser: false }).config, { socles: { [ID]: { par: 'noe' } }, arretes: {} });
  fs.mkdirSync(path.join(d, 'support'), { recursive: true });
  fs.writeFileSync(path.join(d, 'support', 'demandes.json'), JSON.stringify({ suivante: 4 }));
  const s = new Support(d);
  assert.deepEqual([s.demandes.size, s.suivante], [0, 4]);
  // Un compte sans abonnement push : rien à retirer.
  const comptes = new Comptes(d);
  comptes.retirerAbonnementPush('noe', 'https://push.exemple.fr/a');
  assert.deepEqual(comptes.abonnementsPush('noe'), []);
});

test('suivi : relevé sans zones, compteurs de sondes illisibles, résumé d\'une ancienne version au bilan', t => {
  const d = dossier(t);
  let maintenant = Date.parse('2026-11-20T08:00:00Z');
  const s = new Suivi(d, { maintenant: () => maintenant, compresser: false });
  s.commencer(ID, { par: 'noe' });
  const publier = (sujet, v) => s.surTrafic(ID, sujet, JSON.stringify(v), { role: 'appareil' });
  publier('suivi', { up: 10, zones: 'aucune' });
  publier('sante', { uptime: 20, cpt: { sondes: 'deux' } });
  maintenant += 60000;
  publier('sante', { uptime: 80, cpt: { sondes: 'deux', wifiReco: 1 } });
  assert.deepEqual(s.direct(ID).aujourdhui.compteurs.lecturesInvalides, [0, 0]);
  assert.equal(s.direct(ID).aujourdhui.compteurs.wifiReco, 1);
  // Un jour d'avant : son résumé n'a que son format et sa date.
  fs.writeFileSync(path.join(d, 'suivi', ID, '2026-11-18.resume.json'), JSON.stringify({ format: FORMAT, jour: '2026-11-18' }));
  fs.writeFileSync(path.join(d, 'suivi', ID, '2026-11-19.resume.json'), JSON.stringify({ format: FORMAT, jour: '2026-11-19', zones: [{ mesures: 3 }, {}] }));
  const b = s.bilan(ID, { de: Date.parse('2026-11-18T00:00:00Z'), a: maintenant });
  assert.equal(b.jours, 3);
  assert.equal(b.controles.find(c => c.cle === 'jours').ok, true);
});

test('réponses et messages sans liste : commandes, rapatriement, atelier sans broker ni comptes ni chronologie', async t => {
  const notees = [];
  const c = new Commandes({ evenements: { noter: (id, type, x) => notees.push(x) } });
  c.commande(ID, JSON.stringify(['zone', 0]), {});
  assert.deepEqual(notees, [], 'une liste n\'est pas une commande');
  const r = new Rapatriement({ broker: { commander: async () => ({ ok: true }) }, historique: { trous: () => [], fusionner: () => 0 }, pauseMs: 0 });
  r.lancer(ID);
  await new Promise(res => setImmediate(res));
  assert.deepEqual([r.etat(ID).etat, r.etat(ID).recus], ['fini', 0]);
  // L'atelier sans broker, sans comptes, sans chronologie.
  const d = dossier(t);
  const seul = new Atelier(d, { cleSecrete: 'x' });
  assert.deepEqual(seul.enLigne({}).socles, []);
  const maintenant = Date.now();
  const sansComptes = new Atelier(d, { cleSecrete: 'x', broker: { flotte: { [ID]: { statut: 'en ligne', vu: maintenant } } } });
  assert.deepEqual(sansComptes.enLigne({}).socles.map(x => [x.id, x.version, x.zones]), [[ID, null, []]]);
  const h = new Historique(d);
  fs.mkdirSync(path.join(d, 'historique', ID), { recursive: true });
  const debut = Math.floor(maintenant / 1000) - 3600;
  fs.writeFileSync(path.join(d, 'historique', ID, `${new Date(debut * 1000).toISOString().slice(0, 10)}.ndjson`), JSON.stringify([debut + 60, 3000, 3000, 2600, 2600]) + '\n');
  const avecHistorique = new Atelier(d, { cleSecrete: 'x', historique: h });
  assert.equal(avecHistorique.rapportRodage({ id: ID, rodage: { debut: debut * 1000, fin: maintenant } }).coupures, 0, 'sans chronologie : aucune coupure connue');
});

test('routes : socle jamais vu, plantages sans liste, socle sans invité retiré, accès sur un socle jamais vu', async t => {
  const donnees = dossier(t);
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: () => {}, pushActif: false });
  t.after(() => s.arreter());
  const appel = async (methode, chemin, corps, jeton = ADMIN) => {
    const r = await fetch(`http://127.0.0.1:${s.port}${chemin}`, { method: methode, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jeton}` },
      body: corps === undefined ? undefined : JSON.stringify(corps) });
    return { status: r.status, donnees: await r.json() };
  };
  s.comptes.ajouterAppareil(ID);
  assert.deepEqual((await appel('GET', `/api/admin/socles/${ID}`)).donnees.etatsZones, [], 'jamais vu : aucun état de zone');
  const commander = s.broker.commander;
  s.broker.commander = async () => ({ ok: true });
  assert.deepEqual((await appel('GET', `/api/admin/socles/${ID}/plantages`)).donnees, { id: ID, plantages: [], archives: 0 });
  s.broker.commander = commander;
  s.comptes.ajouterUtilisateur('noe', 'mot-de-passe-noe');
  s.comptes.attribuerSocle('noe', ID);
  const J = (await appel('POST', '/api/session', { login: 'noe', motDePasse: 'mot-de-passe-noe' })).donnees.jeton;
  assert.equal((await appel('DELETE', `/api/socles/${ID}`, undefined, J)).status, 200);
  assert.deepEqual(s.audit.lire({ limite: 1 })[0].details, { compte: s.audit.lire({ limite: 1 })[0].details.compte }, 'aucun invité à retirer : rien d\'autre au journal');
  // Un accès ouvert sur un socle que le broker n'a jamais vu (serveur redémarré depuis).
  s.support.ouvrirAcces('terraJAMA1S', { cle: 'ab'.repeat(32), ouvert: new Date().toISOString(), jusqua: new Date(Date.now() + 3600000).toISOString(), par: 'test' });
  const acces = (await appel('GET', '/api/admin/support/acces')).donnees.acces;
  assert.deepEqual(acces.map(x => [x.id, x.enLigne]), [['terraJAMA1S', false]]);
});
