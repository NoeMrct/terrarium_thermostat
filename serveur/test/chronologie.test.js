'use strict';
/* Chronologie d'un socle : tout ce que le serveur sait de lui, sans plafond.
   Commandes reçues (qui, signée, réponse du socle, ou rien), alertes notées
   même sans notifications, ce qui a sonné chez les propriétaires, plantages
   relus après un redémarrage et archivés une seule fois, dossier de l'atelier ;
   filtres par source, recherche sans accents, pages qui se suivent sans
   trou ni doublon (instants égaux compris), export NDJSON et « tout
   exporter » sans aucun secret, lus par le rôle support et notés au journal.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mqtt = require('mqtt');
const { demarrerServeur } = require('../serveur');
const { Commandes } = require('../lib/commandes');
const { refCompte } = require('../lib/audit');

const ADMIN = 'jeton-admin-chronologie';
const ID = 'terraC4R0N0';
const dossierTemp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-chrono-'));

async function appel(port, methode, chemin, corps, jeton) {
  const r = await fetch(`http://127.0.0.1:${port}${chemin}`, {
    method: methode,
    headers: { 'Content-Type': 'application/json', ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}) },
    body: corps === undefined ? undefined : JSON.stringify(corps)
  });
  const texte = await r.text();
  let donnees = null;
  try { donnees = JSON.parse(texte); } catch (e) { /* NDJSON ou texte */ }
  return { status: r.status, donnees, texte, entetes: r.headers };
}

function attendreQue(condition, delaiMs = 5000) {
  return new Promise((res, rej) => {
    const debut = Date.now();
    const t = setInterval(() => {
      if (condition()) { clearInterval(t); res(); } else if (Date.now() - debut > delaiMs) { clearInterval(t); rej(new Error('délai dépassé')); }
    }, 25);
  });
}

const connecter = (port, options) => new Promise((res, rej) => {
  const c = mqtt.connect(`mqtt://127.0.0.1:${port}`, options);
  c.on('connect', () => res(c));
  c.on('error', rej);
});

test('commandes : qui, lectures ignorées, réponse, refus, silence, doublon, oubli', async () => {
  const notes = [];
  const evenements = { noter: (id, type, d) => notes.push({ id, type, ...d }) };
  const auteurs = new Map([['srvabc', 'support:#1a2b3c']]);
  const c = new Commandes({ evenements, auteur: req => auteurs.get(req) || null, delaiMs: 60 });
  c.surTrafic(ID, 'cmd', JSON.stringify({ req: 'a1', action: 'consigne', zone: 1, valeur: 28 }), { login: 'lucas@exemple.fr' });
  c.surTrafic(ID, 'cmd', JSON.stringify({ req: 'a1', action: 'consigne', zone: 1, valeur: 28 }), { login: 'lucas@exemple.fr' });
  c.surTrafic(ID, 'cmd', JSON.stringify({ req: 'a2', action: 'etat' }), { login: 'lucas@exemple.fr' });
  c.surTrafic(ID, 'cmd', JSON.stringify({ req: 'a5', action: 'globaux', jeton: 'SECRET' }), { login: 'lucas@exemple.fr' });
  c.surTrafic(ID, 'reponse', JSON.stringify({ req: 'a1', ok: true }));
  assert.equal(notes.length, 1, 'une fois, même republiée ; la lecture n\'est pas notée');
  assert.deepEqual({ ...notes[0], envoyee: undefined }, { id: ID, type: 'commande', action: 'consigne', params: { zone: 1, valeur: 28 }, qui: refCompte('lucas@exemple.fr'),
    signee: false, envoyee: undefined, ok: true });
  // Signée par le support (le serveur l'envoie à son nom), refusée par le socle.
  const charge = JSON.stringify({ req: 'srvabc', action: 'reglages', ts: 1, jeton: 'SECRET', hysteresis: 0.3 });
  c.surTrafic(ID, 'cmd', JSON.stringify({ c: charge, sig: 'ab'.repeat(32) }), {});
  c.surTrafic(ID, 'reponse', JSON.stringify({ req: 'srvabc', ok: false, erreur: 'valeur hors bornes' }));
  assert.equal(notes[1].qui, 'support:#1a2b3c');
  assert.equal(notes[1].signee, true);
  assert.equal(notes[1].ok, false);
  assert.equal(notes[1].erreur, 'valeur hors bornes');
  assert.equal(JSON.stringify(notes).includes('SECRET'), false, 'le code ne se garde jamais');
  // Sans réponse : noté comme tel après le délai ; un socle oublié : rien.
  c.surTrafic(ID, 'cmd', JSON.stringify({ req: 'a3', action: 'essai', z: 0 }), { role: 'admin' });
  c.surTrafic('terraZZZZZZ', 'cmd', JSON.stringify({ req: 'a4', action: 'essai', z: 0 }), { role: 'admin' });
  c.oublier('terraZZZZZZ');
  await new Promise(r => setTimeout(r, 120));
  assert.equal(notes.length, 3);
  assert.equal(notes[2].qui, 'administration');
  assert.equal(notes[2].sansReponse, true);
  c.arreter();
});

test('chronologie d\'un socle : sources, recherche, pages, exports, plantages, atelier', async t => {
  const donnees = dossierTemp();
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: () => {}, pushActif: false,
    courriel: { envoyer: async () => {} }, delaiPlantagesMs: 50, delaiCommandesMs: 300 });
  const P = s.port;
  // Les clients MQTT d'abord, sinon le broker attend qu'ils partent.
  const clients = [];
  t.after(async () => { for (const c of clients) c.end(true); await s.arreter(); });

  // Le socle : il répond à tout, refuse « refuse », se tait sur « muet », garde deux plantages.
  const app = await appel(P, 'POST', '/api/admin/appareils', { id: ID }, ADMIN);
  const motDePasseAppareil = app.donnees.motDePasse;
  const socle = await connecter(s.portMqtt, { username: ID, password: motDePasseAppareil, clientId: 'socle-chrono' });
  clients.push(socle);
  const plantages = [
    { t: 1764600000, marche: 5400, tasMin: 61000, etape: 'envoi MQTT', code: 7, reset: 'chien de garde', resume: 'loopTask PC 0x400d1234', version: '3.6.0' },
    { t: 1764700000, marche: 120, tasMin: 90000, etape: 'lecture des sondes', code: 3, reset: 'panique', resume: 'IDLE PC 0x400d5678', version: '3.6.0' }];
  await new Promise(r => socle.subscribe(`terrarium/${ID}/cmd`, r));
  socle.on('message', (sujet, m) => {
    const d = JSON.parse(m.toString());
    const c = typeof d.c === 'string' ? JSON.parse(d.c) : d;
    if (c.action === 'muet') return;
    const r = c.action === 'refuse' ? { ok: false, erreur: 'valeur hors bornes' } : c.action === 'plantages' ? { ok: true, plantages } : { ok: true };
    socle.publish(`terrarium/${ID}/reponse`, JSON.stringify({ req: c.req, ...r }));
  });
  socle.publish(`terrarium/${ID}/statut`, 'en ligne', { retain: true });
  socle.publish(`terrarium/${ID}/sante`, JSON.stringify({ proto: 4, version: '3.6.0', uptime: 7200, rssi: -60, heap: 150000, heapMin: 120000, reset: 'mise sous tension' }), { retain: true });
  await attendreQue(() => s.broker.flotte[ID] && s.broker.flotte[ID].sante);
  // Une zone qui passe en défaut : notée même sans notifications.
  socle.publish(`terrarium/${ID}/zone1/etat`, JSON.stringify({ temp: 30, consigne: 30, defaut: '0', demande: 20, chauffe: '1' }));
  await attendreQue(() => s.broker.flotte[ID].zones[0]);
  socle.publish(`terrarium/${ID}/zone1/etat`, JSON.stringify({ temp: 85, consigne: 30, defaut: '1', defaut_libelle: 'sonde absente', demande: 0, chauffe: '0' }));
  await attendreQue(() => s.evenements.lire(ID).some(e => e.type === 'defaut'));

  // Le propriétaire commande depuis son application (MQTT, son compte).
  await appel(P, 'POST', '/api/admin/utilisateurs', { login: 'lucas@exemple.fr', motDePasse: 'mot-de-passe-lucas' }, ADMIN);
  await appel(P, 'POST', `/api/admin/socles/${ID}/proprietaires`, { login: 'lucas@exemple.fr' }, ADMIN);
  const appli = await connecter(s.portMqtt, { username: 'lucas@exemple.fr', password: 'mot-de-passe-lucas', clientId: 'appli-lucas' });
  clients.push(appli);
  appli.publish(`terrarium/${ID}/cmd`, JSON.stringify({ req: 'app1', action: 'consigne', zone: 1, valeur: 28 }));
  appli.publish(`terrarium/${ID}/cmd`, JSON.stringify({ req: 'app2', action: 'etat' }));
  appli.publish(`terrarium/${ID}/cmd`, JSON.stringify({ req: 'app3', action: 'refuse', valeur: 99 }));
  appli.publish(`terrarium/${ID}/cmd`, JSON.stringify({ req: 'app4', action: 'muet' }));
  await attendreQue(() => s.evenements.lire(ID).filter(e => e.type === 'commande').length === 3);
  const cmds = s.evenements.lire(ID).filter(e => e.type === 'commande');
  const parAction = Object.fromEntries(cmds.map(e => [e.action, e]));
  assert.equal(parAction.consigne.ok, true);
  assert.equal(parAction.consigne.qui, refCompte('lucas@exemple.fr'), 'le compte, pseudonymisé');
  assert.equal(parAction.refuse.erreur, 'valeur hors bornes');
  assert.equal(parAction.muet.sansReponse, true);
  assert.equal(parAction.etat, undefined, 'les lectures ne sont pas notées');
  // Le propriétaire, dans son application : ses commandes à lui, « vous ».
  const jetonLucas = (await appel(P, 'POST', '/api/session', { login: 'lucas@exemple.fr', motDePasse: 'mot-de-passe-lucas' })).donnees.jeton;
  const vu = (await appel(P, 'GET', `/api/socles/${ID}/evenements`, undefined, jetonLucas)).donnees.evenements;
  assert.ok(vu.filter(e => e.type === 'commande').every(e => e.qui === 'vous' && e.signee === undefined));
  assert.ok(vu.some(e => e.type === 'defaut'));
  assert.equal(JSON.stringify(vu).includes('lucas@'), false, 'ni son adresse, ni celle d\'un autre');

  // Redémarrage d'un socle qui garde des plantages : relus et archivés, une fois.
  socle.publish(`terrarium/${ID}/sante`, JSON.stringify({ proto: 4, version: '3.6.0', uptime: 30, rssi: -60, heap: 150000, heapMin: 140000, reset: 'chien de garde', plantages: 2,
    avantRedemarrage: { etape: 'envoi MQTT', code: 7, marche: 5400, t: 1764700000, tasMin: 61000 } }), { retain: true });
  await attendreQue(() => s.evenements.lire(ID).filter(e => e.type === 'plantage').length === 2);
  const relu = await appel(P, 'GET', `/api/admin/socles/${ID}/plantages`, undefined, ADMIN);
  assert.equal(relu.donnees.plantages.length, 2);
  assert.equal(relu.donnees.archives, 0, 'déjà archivés');
  assert.equal(s.evenements.lire(ID).filter(e => e.type === 'plantage').length, 2);
  const pl = s.evenements.lire(ID).find(e => e.type === 'plantage' && e.code === 7);
  assert.equal(pl.quand, new Date(1764600000 * 1000).toISOString());
  assert.equal(pl.etape, 'envoi MQTT');

  // L'atelier : son dossier entre aussi.
  s.atelier.ecrireSocle(ID, { etat: 'actif', etape: 4, journal: [{ t: Date.now() - 1000, texte: 'Sondes posées et collées', par: 'noe' }] }, 0, 'atelier:noe');

  // Trois lignes au même instant : les pages se suivent sans trou ni doublon.
  const fige = Date.now() + 5;
  const avant = s.evenements.maintenant;
  s.evenements.maintenant = () => fige;
  for (const n of [1, 2, 3]) s.evenements.noter(ID, 'maj', { etape: 'telechargement', version: `3.6.${n}` });
  s.evenements.maintenant = avant;

  const tout = (await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?limite=2000`, undefined, ADMIN)).donnees;
  assert.equal(tout.suite, null);
  assert.equal(tout.elements.length, tout.total);
  const sources = new Set(tout.elements.map(e => e.source));
  for (const x of ['socle', 'commande', 'support', 'atelier']) assert.ok(sources.has(x), `source ${x} présente`);
  for (let i = 1; i < tout.elements.length; i++) assert.ok(tout.elements[i - 1].t >= tout.elements[i].t, 'du plus récent au plus ancien');
  assert.ok(tout.elements.some(e => e.type === 'atelier.journal' && e.details.texte === 'Sondes posées et collées' && e.qui === 'noe'));
  assert.ok(tout.elements.some(e => e.type === 'socle.rattacher' && e.source === 'support' && Number.isInteger(e.audit)));
  assert.ok(tout.elements.some(e => e.type === 'redemarrage' && e.details.pendant === 'envoi MQTT'));
  let pages = [], curseur = null, tours = 0;
  do {
    const r = (await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?limite=2${curseur ? `&avant=${encodeURIComponent(curseur)}` : ''}`, undefined, ADMIN)).donnees;
    pages = pages.concat(r.elements);
    curseur = r.suite;
  } while (curseur && ++tours < 200);
  assert.deepEqual(pages, tout.elements, 'page à page : la même chronologie');
  assert.equal((await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?avant=n-importe-quoi`, undefined, ADMIN)).status, 400);

  // Filtres : sources, recherche sans accents (tous les mots), période.
  const seulesCommandes = (await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?sources=commande`, undefined, ADMIN)).donnees;
  assert.equal(seulesCommandes.total, 3);
  assert.ok(seulesCommandes.elements.every(e => e.source === 'commande'));
  const hors = (await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?q=${encodeURIComponent('HORS bornes')}`, undefined, ADMIN)).donnees;
  assert.equal(hors.total, 1);
  assert.equal(hors.elements[0].details.action, 'refuse');
  const redem = (await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?q=${encodeURIComponent('redémarrage envoi')}`, undefined, ADMIN)).donnees;
  assert.ok(redem.total >= 1 && redem.elements.every(e => /redemarrage|plantage/.test(e.type)));
  const majs = (await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?q=${encodeURIComponent('mise à jour')}`, undefined, ADMIN)).donnees;
  assert.equal(majs.total, 3, 'le libellé se cherche aussi');
  const futur = (await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?depuis=${Math.floor(Date.now() / 1000) + 3600}`, undefined, ADMIN)).donnees;
  assert.equal(futur.total, 0);

  // Export NDJSON : tout, du plus ancien au plus récent, noté au journal.
  const nd = await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?format=ndjson`, undefined, ADMIN);
  assert.match(nd.entetes.get('content-disposition'), /chronologie-terraC4R0N0-.*\.ndjson/);
  const lignes = nd.texte.trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lignes.length, tout.total);
  assert.deepEqual(lignes, tout.elements.slice().reverse());
  assert.ok(s.audit.lire({ filtre: e => e.action === 'socle.chronologie.export' && e.cible === ID }).length === 1);

  // Le rôle support lit la chronologie et exporte tout ; aucun secret dans l'export.
  await appel(P, 'POST', '/api/admin/utilisateurs', { login: 'aide@exemple.fr', motDePasse: 'mot-de-passe-aide' }, ADMIN);
  await appel(P, 'POST', `/api/admin/utilisateurs/${encodeURIComponent('aide@exemple.fr')}/support`, { support: true }, ADMIN);
  const jetonSupport = (await appel(P, 'POST', '/api/session', { login: 'aide@exemple.fr', motDePasse: 'mot-de-passe-aide' })).donnees.jeton;
  assert.equal((await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie`, undefined, jetonSupport)).status, 200);
  const exp = await appel(P, 'GET', `/api/admin/socles/${ID}/tout`, undefined, jetonSupport);
  assert.equal(exp.status, 200);
  const parties = exp.texte.trim().split('\n').map(l => JSON.parse(l));
  assert.equal(parties[0].partie, 'entete');
  assert.deepEqual(parties[0].colonnes.slice(0, 3), ['epoch', 't1', 'consigne1']);
  const compte = p => parties.filter(x => x.partie === p).length;
  assert.equal(compte('fiche'), 1);
  const apres = (await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?limite=1`, undefined, ADMIN)).donnees.total;
  assert.equal(compte('chronologie'), apres, 'la chronologie entière (exports compris, notés au journal)');
  assert.ok(compte('minute') >= 1, 'les minutes de l\'historique');
  assert.equal(compte('atelier'), 1);
  assert.equal(exp.texte.includes(motDePasseAppareil), false, 'pas le mot de passe de l\'appareil');
  assert.equal(exp.texte.includes('mot-de-passe-lucas'), false);
  assert.equal(exp.texte.includes('lucas@exemple.fr'), false, 'les comptes pseudonymisés');
  assert.ok(s.audit.lire({ filtre: e => e.action === 'socle.export' && e.cible === ID }).length === 1, 'la lecture est notée');
  assert.equal((await appel(P, 'GET', '/api/admin/socles/terraZZZZZZ/tout', undefined, ADMIN)).status, 404);
  // Chercher dans tout l'historique, tous socles : la même recherche, le socle en plus.
  const r = (await appel(P, 'GET', `/api/admin/recherche?q=${encodeURIComponent('hors bornes')}`, undefined, jetonSupport)).donnees;
  assert.equal(r.total, 1);
  assert.equal(r.resultats[0].socle, ID);
  assert.deepEqual(r.parSocle, { [ID]: 1 });
  assert.equal(r.resultats[0].texte, undefined, 'sans le texte interne');
  assert.equal((await appel(P, 'GET', '/api/admin/recherche', undefined, ADMIN)).status, 400, 'rien à chercher');
  const parId = (await appel(P, 'GET', `/api/admin/recherche?q=${ID.toLowerCase()}`, undefined, ADMIN)).donnees;
  assert.equal(parId.total, apres + 0, 'l\'identifiant d\'un socle rend toute sa chronologie');

  // Les mises à jour, version par version (la dernière étape vue pour chaque socle).
  socle.publish(`terrarium/${ID}/sante`, JSON.stringify({ proto: 4, version: '3.6.0', uptime: 90, rssi: -60, heap: 150000, heapMin: 140000, reset: 'redemarrage logiciel',
    maj: { etape: 'echec', version: '3.6.4', detail: 'signature invalide' } }), { retain: true });
  await attendreQue(() => s.evenements.lire(ID).some(e => e.type === 'maj' && e.version === '3.6.4'));
  const versions = (await appel(P, 'GET', '/api/admin/mises-a-jour', undefined, ADMIN)).donnees.versions;
  assert.deepEqual(versions.map(v => v.version).slice(0, 2), ['3.6.4', '3.6.3'], 'de la plus récente à la plus ancienne');
  assert.equal(versions[0].echecs[0].socle, ID);
  assert.equal(versions[0].echecs[0].detail, 'signature invalide');
  assert.deepEqual(versions.find(v => v.version === '3.6.0').actuels, [ID]);

  // La flotte au fil du temps : une photo par heure.
  assert.equal(s.flotteHistorique.noter({ socles: 1, enLigne: 1, horsLigne: 0, enDefaut: 1, versions: { '3.6.0': 1 } }) || !s.flotteHistorique.aNoter(), true);
  const fl = (await appel(P, 'GET', '/api/admin/flotte/historique?depuis=-1h', undefined, jetonSupport)).donnees;
  assert.ok(fl.points.length >= 1 && fl.points[fl.points.length - 1].socles === 1);

  // La frise d'avant : toujours là (fiche d'une demande).
  const fr = (await appel(P, 'GET', `/api/admin/socles/${ID}/frise`, undefined, ADMIN)).donnees;
  assert.ok(fr.frise.length >= 10);
  assert.equal(fr.suite, null, 'moins de 400 éléments : rien de coupé');
});

test('chronologie : ce qui a sonné chez les propriétaires', async t => {
  const donnees = dossierTemp();
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: () => {}, pushActif: true,
    envoyerPush: async () => ({ statusCode: 201 }), courriel: { envoyer: async () => {} } });
  const clients = [];
  t.after(async () => { for (const c of clients) c.end(true); await s.arreter(); });
  const app = await appel(s.port, 'POST', '/api/admin/appareils', { id: ID }, ADMIN);
  await appel(s.port, 'POST', '/api/admin/utilisateurs', { login: 'emma@exemple.fr', motDePasse: 'mot-de-passe-emma' }, ADMIN);
  await appel(s.port, 'POST', `/api/admin/socles/${ID}/proprietaires`, { login: 'emma@exemple.fr' }, ADMIN);
  const socle = await connecter(s.portMqtt, { username: ID, password: app.donnees.motDePasse, clientId: 'socle-notif' });
  clients.push(socle);
  socle.publish(`terrarium/${ID}/zone1/etat`, JSON.stringify({ temp: 30, consigne: 30, defaut: '0' }));
  await attendreQue(() => s.broker.flotte[ID] && s.broker.flotte[ID].zones[0]);
  socle.publish(`terrarium/${ID}/zone1/etat`, JSON.stringify({ temp: 85, consigne: 30, defaut: '1', defaut_libelle: 'sonde absente' }));
  await attendreQue(() => s.evenements.lire(ID).some(e => e.type === 'notification'));
  const n = s.evenements.lire(ID).find(e => e.type === 'notification');
  assert.equal(n.genre, 'defaut');
  assert.equal(n.urgent, true);
  assert.equal(n.envois, 0, 'aucun téléphone abonné : dit tel quel');
  assert.match(n.corps, /chauffe coupée/);
  const ch = (await appel(s.port, 'GET', `/api/admin/socles/${ID}/chronologie?sources=serveur`, undefined, ADMIN)).donnees;
  assert.ok(ch.elements.some(e => e.type === 'notification'));
});
