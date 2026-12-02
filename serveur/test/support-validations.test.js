'use strict';
/* Le support, chaque refus et chaque cas limite : ce que le serveur relit de
   son disque, les variables des réponses types (socle sans titulaire, zone
   sans nom, défaut d'hier), les demandes sans socle, les périodes jointes,
   les requêtes incomplètes de l'application et de la console, un socle qui
   refuse ou ne répond pas (ouverture, prolongation, remise, transfert).
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { demarrerServeur } = require('../serveur');
const { Support, RoutesSupport } = require('../lib/support');
const { refCompte } = require('../lib/audit');
const { socleFactice, ouvrirDepuisAppli } = require('./socle-factice');

const ADMIN = 'jeton-admin-support-validations';

function dossier(t, nom) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), nom));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
async function appel(port, methode, chemin, corps, jeton) {
  const r = await fetch(`http://127.0.0.1:${port}${chemin}`, {
    method: methode,
    headers: { 'Content-Type': 'application/json', ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}) },
    body: corps === undefined ? undefined : JSON.stringify(corps)
  });
  let donnees = null;
  try { donnees = await r.json(); } catch (e) { /* vide */ }
  return { status: r.status, donnees };
}
function attendreQue(condition, delaiMs = 5000) {
  return new Promise((res, rej) => {
    const debut = Date.now();
    const t = setInterval(() => {
      if (condition()) { clearInterval(t); res(); } else if (Date.now() - debut > delaiMs) { clearInterval(t); rej(new Error('délai dépassé')); }
    }, 20);
  });
}

test('Support : ce qu\'il relit (réponses types, numérotation), demandes minimales, accès inconnu', t => {
  const d = dossier(t, 'terrarium-support-disque-');
  fs.mkdirSync(path.join(d, 'support'), { recursive: true });
  fs.writeFileSync(path.join(d, 'support', 'demandes.json'), JSON.stringify({ demandes: [] }));
  fs.writeFileSync(path.join(d, 'support', 'reponses.json'), JSON.stringify({ suivante: 8, reponses: [{ id: 7, titre: 'Gardée', texte: 'Bonjour', usages: 3 }] }));
  const s = new Support(d);
  assert.equal(s.suivante, 1, 'sans numéro suivant noté : 1');
  assert.deepEqual([s.reponses.map(r => r.titre), s.reponseSuivante], [['Gardée'], 8], 'les réponses types modifiées, pas celles de départ');
  const dm = s.creerDemande({ de: 'client', gravite: 'inconnue' });
  assert.deepEqual([dm.socle, dm.compte, dm.gravite, dm.messages], [null, null, 'normale', []]);
  assert.equal(s.demande(999), null);
  assert.equal(s.fermerAcces('terraINC001'), null);
  // Des réponses types illisibles : celles de départ.
  fs.writeFileSync(path.join(d, 'support', 'reponses.json'), JSON.stringify({ reponses: 'abîmées' }));
  const s2 = new Support(d);
  assert.equal(s2.reponses.length, 6);
  assert.equal(s2.reponseSuivante, 7);
});

test('RoutesSupport : variables des réponses types, fermeture d\'un socle muet, refus sans message', async t => {
  // Midi à Paris : une heure plus tard, c'est encore aujourd'hui.
  const midi = Date.parse('2026-12-02T11:00:00Z');
  const support = new Support(dossier(t, 'terrarium-support-vars-'), { maintenant: () => midi });
  const notes = [];
  let resume = null, evenements = [], reponse = null;
  const api = {
    support, audit: { noter: n => notes.push(n) },
    comptes: { utilisateur: () => null, proprietaires: () => [], nomSocle: (u, id) => `${u ? u.login : 'personne'} / ${id}` },
    broker: { resumeSocle: () => resume, commander: async () => { if (!reponse) throw new Error('le socle ne répond pas'); return reponse; } },
    evenements: { lire: () => evenements }
  };
  const routes = new RoutesSupport(api);
  assert.deepEqual(routes.variables({ socle: null }), {}, 'une demande sans socle : rien à citer');
  // Socle sans titulaire, zone en défaut sans nom, sans chronologie.
  resume = { version: '3.6.0', rssi: -71, zones: [{ nom: '', defaut: true }, { nom: 'Frais', defaut: false }] };
  const sansChrono = new RoutesSupport({ ...api, evenements: null }).variables({ socle: 'terraVAR001', compte: null });
  assert.deepEqual(sansChrono, { 'référence': 'terraVAR001', terrarium: 'personne / terraVAR001', version: '3.6.0', signal: '-71', zone: 'zone 1' });
  // Défaut d'hier (zone 2 d'après la chronologie), accès ouvert : dates en toutes lettres.
  resume = { zones: [{ nom: '' }, { nom: '' }] };
  const hier = new Date(midi - 86400000).toISOString();
  evenements = [{ type: 'defaut', t: hier, zone: 2 }];
  support.ouvrirAcces('terraVAR001', { cle: 'ab'.repeat(32), ouvert: new Date(midi).toISOString(), jusqua: new Date(midi + 3600000).toISOString(), par: 'test' });
  const v = routes.variables({ socle: 'terraVAR001', compte: 'noe@exemple.fr' });
  assert.equal(v.zone, 'zone 2');
  assert.match(v.heure_défaut, /^\d\d\/\d\d à \d\d:\d\d$/);
  assert.equal(v['fin_accès'], '13:00', 'aujourd\'hui : l\'heure seule');
  // Fermer un accès sur un socle muet : fermé ici, il expirera de lui-même là-bas.
  assert.equal(await routes.fermer('terraVAR001', 'agent'), true);
  assert.deepEqual([notes.at(-1).action, notes.at(-1).details], ['support.acces.fermer', null]);
  assert.equal(await routes.fermer('terraVAR001', 'agent'), false, 'plus rien à fermer');
  // Un refus du socle sans message : noté sans texte ; une sauvegarde refusée sans message : le message par défaut.
  support.ouvrirAcces('terraVAR001', { cle: 'cd'.repeat(32), ouvert: new Date(midi).toISOString(), jusqua: new Date(midi + 3600000).toISOString(), par: 'test' });
  reponse = { ok: false };
  assert.deepEqual(await routes.commande('terraVAR001', 'zone', { nom: 'x'.repeat(200), sauvegarde: 'texte' }, 'agent'), { ok: false });
  assert.deepEqual(notes.at(-1).details, { action: 'zone', valeurs: { nom: 'x'.repeat(120), sauvegarde: '?' }, ok: false, erreur: '' });
  await assert.rejects(routes.copier('terraVAR001', 'agent'), { statut: 502, message: 'sauvegarde refusée par le socle' });
  reponse = { ok: true };
  await routes.commande('terraVAR001', 'restaurer', { sauvegarde: {} }, 'agent');
  assert.deepEqual(notes.at(-1).details.valeurs, { sauvegarde: 'sauvegarde de ? (?)' });
  // Une relance due sur une demande sans socle : la cible est le compte.
  const dm = support.creerDemande({ compte: 'noe@exemple.fr', texte: 'Bonjour', de: 'client' });
  dm.relance = { quand: new Date(midi - 1000).toISOString(), texte: 'Des nouvelles ?', message: true, qui: 'agent' };
  assert.equal(routes.traiterRelances(), 1);
  assert.equal(notes.at(-1).cible, refCompte('noe@exemple.fr'));
  // Résolue entre-temps, sans socle ni client : la relance est abandonnée, sans cible.
  const close = support.creerDemande({ texte: 'Note interne', de: 'support', qui: 'agent' });
  close.statut = 'résolue';
  close.relance = { quand: new Date(midi - 1000).toISOString(), texte: 'x', message: true, qui: 'agent' };
  assert.equal(routes.traiterRelances(), 0);
  assert.deepEqual([notes.at(-1).action, notes.at(-1).cible], ['support.relance.abandonnee', null]);
});

test('support : requêtes incomplètes, demandes sans socle, périodes, socles qui refusent ou se taisent', async t => {
  const donnees = dossier(t, 'terrarium-support-validations-');
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: () => {}, envoyerPush: async () => {}, antiSpamMs: 1 });
  const P = s.port;
  const socles = [];
  t.after(async () => { for (const x of socles) x.client.end(true); await s.arreter(); });
  const codes = { terraVAL001: 'CODEDAPPAIRAGEVALIDE0001', terraVAL002: 'CODEDAPPAIRAGEREFUSE0002' };
  for (const [id, code] of Object.entries(codes)) {
    const a = await appel(P, 'POST', '/api/admin/appareils', { id }, ADMIN);
    socles.push(await socleFactice(s.portMqtt, id, a.donnees.motDePasse, code, id === 'terraVAL002' ? { refuser: ['sauvegarde', 'restaurer'] } : {}));
  }
  const [bon, refus] = socles;
  await attendreQue(() => socles.every(x => s.broker.flotte[x.id] && s.broker.flotte[x.id].sante));
  await appel(P, 'POST', '/api/admin/appareils', { id: 'terraORPH01' }, ADMIN);
  await appel(P, 'POST', '/api/admin/utilisateurs', { login: 'noe@exemple.fr', motDePasse: 'mot-de-passe-noe' }, ADMIN);
  await appel(P, 'POST', '/api/admin/utilisateurs', { login: 'chef', motDePasse: 'mot-de-passe-chef' }, ADMIN);
  await appel(P, 'POST', '/api/admin/utilisateurs/chef/admin', { admin: true }, ADMIN);
  for (const x of socles) await appel(P, 'POST', `/api/admin/socles/${x.id}/proprietaires`, { login: 'noe@exemple.fr' }, ADMIN);
  const J = (await appel(P, 'POST', '/api/session', { login: 'noe@exemple.fr', motDePasse: 'mot-de-passe-noe' })).donnees.jeton;
  const commander = s.broker.commander;
  const remplacer = f => { s.broker.commander = function (...a) { return f(...a) || commander.apply(this, a); }; };
  t.after(() => { delete s.broker.commander; });

  await t.test('application : accès et demandes incomplets ou d\'autrui, périodes jointes', async () => {
    assert.equal((await appel(P, 'POST', '/api/support/acces', {}, J)).status, 403, 'sans socle');
    assert.equal((await appel(P, 'POST', '/api/support/acces', { socle: 'terraVAL001' }, J)).status, 400, 'sans clé');
    assert.equal((await appel(P, 'POST', '/api/support/acces', { socle: 'terraVAL001', cle: 'courte' }, J)).status, 400);
    remplacer((id, action) => (action === 'service' ? Promise.reject(new Error('le socle ne répond pas')) : null));
    assert.deepEqual(await appel(P, 'POST', '/api/support/acces', { socle: 'terraVAL001', cle: 'ab'.repeat(32) }, J), { status: 504, donnees: { erreur: 'le socle ne répond pas' } });
    delete s.broker.commander;
    assert.equal((await appel(P, 'DELETE', '/api/support/acces/terraORPH01', undefined, J)).status, 403, 'pas son socle');
    assert.deepEqual((await appel(P, 'DELETE', '/api/support/acces/terraVAL001', undefined, J)).donnees, { ferme: false }, 'rien d\'ouvert');
    // Une demande sans socle, puis des périodes : valide, inversée, trop longue, trop ancienne, illisible.
    const sansSocle = await appel(P, 'POST', '/api/support/demandes', { texte: 'Question sur mon compte' }, J);
    assert.deepEqual([sansSocle.status, sansSocle.donnees.socle], [201, null]);
    await new Promise(r => setTimeout(r, 5));
    const maintenant = Math.floor(Date.now() / 1000);
    const periode = async p => (await appel(P, 'POST', '/api/support/demandes', { socle: 'terraVAL001', texte: 'Regardez cette nuit', periode: p }, J)).donnees.messages[0].periode;
    assert.deepEqual(await periode({ de: maintenant - 3600, a: maintenant }), { de: maintenant - 3600, a: maintenant });
    for (const p of [{ de: maintenant, a: maintenant - 3600 }, { de: maintenant - 500 * 86400, a: maintenant }, { de: 1000, a: 2000 }, { de: 'hier', a: maintenant }, { de: maintenant - 60 }, {}]) {
      assert.equal(await periode(p), undefined, JSON.stringify(p));
    }
    const miennes = (await appel(P, 'GET', '/api/support/demandes', undefined, J)).donnees.demandes;
    assert.ok(miennes.length >= 3);
    assert.ok(miennes.every((d, i) => i === 0 || d.maj <= miennes[i - 1].maj), 'les plus récentes d\'abord');
    // Messages : demande inconnue, vide, demande sans socle.
    assert.equal((await appel(P, 'POST', '/api/support/demandes/9999/messages', { texte: 'x' }, J)).status, 404);
    assert.equal((await appel(P, 'POST', `/api/support/demandes/${sansSocle.donnees.n}/messages`, {}, J)).status, 400);
    assert.equal((await appel(P, 'POST', `/api/support/demandes/${sansSocle.donnees.n}/messages`, { texte: 'Merci' }, J)).status, 200);
    const trace = s.audit.lire({ limite: 5 }).find(e => e.action === 'support.demande.message');
    assert.equal(trace.cible, refCompte('noe@exemple.fr'), 'sans socle, la trace vise le compte');
  });

  await t.test('console : demandes incomplètes, filtres, statuts, relances, équipe', async () => {
    const creer = corps => appel(P, 'POST', '/api/admin/support/demandes', corps, ADMIN);
    assert.equal((await creer({ socle: 'pas-un-socle' })).status, 400);
    assert.match((await creer({ socle: 'terraORPH01', texte: 'x' })).donnees.erreur, /compte du client introuvable/, 'socle sans titulaire');
    const parCompte = await creer({ compte: 'noe@exemple.fr', texte: 'Votre commande est partie.' });
    assert.deepEqual([parCompte.status, parCompte.donnees.socle, parCompte.donnees.acces, parCompte.donnees.responsable], [201, null, null, null], 'le jeton d\'administration n\'a pas d\'identifiant');
    const vide = await creer({ compte: 'noe@exemple.fr' });
    assert.equal(vide.donnees.dernier, null, 'aucun message');
    const n = vide.donnees.n;
    const filtre = async statut => (await appel(P, 'GET', `/api/admin/support/demandes?statut=${encodeURIComponent(statut)}`, undefined, ADMIN)).donnees.demandes;
    assert.ok((await filtre('ouvertes')).some(d => d.n === n));
    assert.equal((await filtre('résolue')).some(d => d.n === n), false);
    assert.equal((await appel(P, 'GET', '/api/admin/support/demandes/9999', undefined, ADMIN)).status, 404);
    const detail = (await appel(P, 'GET', `/api/admin/support/demandes/${n}`, undefined, ADMIN)).donnees;
    assert.deepEqual([detail.socleEtat, detail.proprietaires], [null, []]);
    const maj = corps => appel(P, 'POST', `/api/admin/support/demandes/${n}`, corps, ADMIN);
    assert.equal((await maj({ statut: 'perdue' })).status, 400);
    assert.equal((await maj({ gravite: 'énorme' })).status, 400);
    assert.equal((await maj({ responsable: 'chef' })).donnees.responsable, 'chef');
    assert.equal((await maj({ responsable: null })).donnees.responsable, null);
    assert.equal((await appel(P, 'POST', `/api/admin/support/demandes/${n}/messages`, {}, ADMIN)).status, 400);
    assert.equal((await appel(P, 'POST', `/api/admin/support/demandes/${n}/notes`, {}, ADMIN)).status, 400);
    assert.equal((await appel(P, 'POST', `/api/admin/support/demandes/${n}/demander-acces`, {}, ADMIN)).status, 400, 'demande sans socle');
    // Une note sur une demande sans socle ni client (alerte interne) : tracée sans cible.
    const interne = s.support.creerDemande({ texte: 'À surveiller', de: 'support', qui: 'serveur' });
    assert.equal((await appel(P, 'POST', `/api/admin/support/demandes/${interne.n}/notes`, { texte: 'vu' }, ADMIN)).status, 200);
    assert.equal(s.audit.lire({ limite: 3 }).find(e => e.action === 'support.demande.note').cible, null);
    // Relances : sans date, trop loin, message à une demande sans client.
    const relance = (num, corps) => appel(P, 'POST', `/api/admin/support/demandes/${num}/relance`, corps, ADMIN);
    assert.match((await relance(n, {})).donnees.erreur, /date à venir/);
    assert.match((await relance(n, { quand: new Date(Date.now() + 100 * 86400000).toISOString() })).donnees.erreur, /90 jours au plus/);
    const orpheline = s.support.creerDemande({ socle: 'terraVAL001', texte: 'Alerte proactive', de: 'support', qui: 'serveur' });
    assert.match((await relance(orpheline.n, { quand: new Date(Date.now() + 86400000).toISOString(), message: true, texte: 'Des nouvelles ?' })).donnees.erreur, /sans client/);
    // Réponses types : titre et texte exigés ; l'équipe, administrateurs compris.
    assert.equal((await appel(P, 'POST', '/api/admin/support/reponses/1', {}, ADMIN)).status, 400);
    const equipe = (await appel(P, 'GET', '/api/admin/support/equipe', undefined, ADMIN)).donnees.equipe;
    assert.deepEqual(equipe.find(u => u.login === 'chef'), { login: 'chef', role: 'admin' });
  });

  await t.test('accès ouvert : commande sans action, prolongation, remise et transfert refusés', async () => {
    const ouvrir = async socle => {
      const cle = await ouvrirDepuisAppli(s.portMqtt, ADMIN, socle);
      assert.equal((await appel(P, 'POST', '/api/support/acces', { socle: socle.id, cle }, J)).status, 201);
    };
    await ouvrir(bon);
    await attendreQue(() => s.support.accesActif('terraVAL001') && s.support.accesActif('terraVAL001').copie);
    await ouvrir(refus);
    await attendreQue(() => refus.recues.some(x => x.action === 'sauvegarde'));
    const dm = (await appel(P, 'POST', '/api/admin/support/demandes', { socle: 'terraVAL001', texte: 'On regarde.' }, ADMIN)).donnees;
    assert.equal((await appel(P, 'POST', `/api/admin/support/demandes/${dm.n}/demander-acces`, {}, ADMIN)).status, 409, 'déjà ouvert');
    const base = '/api/admin/support/acces';
    assert.equal((await appel(P, 'DELETE', `${base}/terraVAL001`, undefined, ADMIN)).status, 404);
    assert.equal((await appel(P, 'POST', `${base}/terraVAL001/commande`, {}, ADMIN)).status, 400, 'sans action');
    // Prolonger : socle muet, puis refus sans message.
    remplacer((id, action, p) => (action === 'service' && p.op === 'prolonger' ? Promise.reject(new Error('muet')) : null));
    assert.equal((await appel(P, 'POST', `${base}/terraVAL001/prolonger`, { heures: 2 }, ADMIN)).status, 504);
    remplacer((id, action, p) => (action === 'service' && p.op === 'prolonger' ? Promise.resolve({ ok: false }) : null));
    assert.deepEqual(await appel(P, 'POST', `${base}/terraVAL001/prolonger`, { heures: 2 }, ADMIN), { status: 502, donnees: { erreur: 'prolongation refusée par le socle' } });
    delete s.broker.commander;
    // Remettre : sans confirmation, sans copie, refusé par le socle, accepté sans message.
    assert.equal((await appel(P, 'POST', `${base}/terraVAL001/remettre`, {}, ADMIN)).status, 400);
    assert.equal((await appel(P, 'POST', `${base}/terraVAL002/remettre`, { confirmation: 'terraVAL002' }, ADMIN)).status, 409, 'aucune copie (le socle a refusé la sauvegarde)');
    s.support.accesActif('terraVAL002').copie = { t: new Date().toISOString(), sauvegarde: { format: 'terrarium-sauvegarde', appareil: 'terraVAL002', zones: [] } };
    assert.deepEqual(await appel(P, 'POST', `${base}/terraVAL002/remettre`, { confirmation: 'terraVAL002' }, ADMIN), { status: 502, donnees: { erreur: 'restaurer refusée par ce socle' } });
    remplacer((id, action) => (action === 'restaurer' ? Promise.resolve({ ok: false }) : null));
    assert.deepEqual(await appel(P, 'POST', `${base}/terraVAL001/remettre`, { confirmation: 'terraVAL001' }, ADMIN), { status: 502, donnees: { erreur: 'restauration refusée par le socle' } });
    remplacer((id, action) => (action === 'restaurer' ? Promise.resolve({ ok: true }) : null));
    assert.deepEqual((await appel(P, 'POST', `${base}/terraVAL001/remettre`, { confirmation: 'terraVAL001' }, ADMIN)).donnees, { ok: true, message: null });
    delete s.broker.commander;
    // Transférer : incomplet, vers lui-même, sans confirmation, sans sauvegarde, refusé, accepté sans message.
    const transferer = corps => appel(P, 'POST', '/api/admin/support/transferer', corps, ADMIN);
    assert.equal((await transferer({})).status, 400);
    assert.equal((await transferer({ de: 'terraVAL001', vers: 'terraVAL001', confirmation: 'terraVAL001' })).status, 400);
    assert.equal((await transferer({ de: 'terraVAL001', vers: 'terraVAL002' })).status, 400, 'sans confirmation');
    s.support.accesActif('terraVAL002').copie = null;
    assert.match((await transferer({ de: 'terraVAL002', vers: 'terraVAL001', confirmation: 'terraVAL001' })).donnees.erreur, /aucune sauvegarde de terraVAL002/, 'sauvegarde refusée, pas de copie');
    assert.deepEqual(await transferer({ de: 'terraVAL001', vers: 'terraVAL002', confirmation: 'terraVAL002' }), { status: 502, donnees: { erreur: 'restaurer refusée par ce socle' } });
    remplacer((id, action) => (action === 'restaurer' ? Promise.resolve({ ok: false }) : null));
    assert.deepEqual(await transferer({ de: 'terraVAL001', vers: 'terraVAL002', confirmation: 'terraVAL002' }), { status: 502, donnees: { erreur: 'restauration refusée par le nouveau socle' } });
    remplacer((id, action) => (action === 'restaurer' ? Promise.resolve({ ok: true }) : null));
    assert.deepEqual((await transferer({ de: 'terraVAL001', vers: 'terraVAL002', confirmation: 'terraVAL002' })).donnees, { ok: true, message: null, proprietaires: 1 });
    delete s.broker.commander;
    // Une commande de la console qui donne une valeur texte : gardée telle quelle (bornée) au journal.
    assert.equal((await appel(P, 'POST', `${base}/terraVAL001/commande`, { action: 'sondes', filtre: 'toutes' }, ADMIN)).status, 200);
    assert.deepEqual(s.audit.lire({ limite: 5 }).find(e => e.action === 'support.commande').details.valeurs, { filtre: 'toutes' });
  });
});
