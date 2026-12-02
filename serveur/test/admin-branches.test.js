'use strict';
/* La console d'administration, chaque cas limite : adresses mal encodées,
   comptes et socles inconnus, rapports abîmés, tableau et alertes (défaut
   sans libellé, mise à jour en échec, hors ligne, redémarrages, disque),
   journal d'audit modifié, chronologie et recherche filtrées, fiche
   d'atelier incomplète, versions à comparer, plantages mal formés, export
   complet abandonné en route, serveur sans support, suivi, atelier,
   rapatriement ni chronologie.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { demarrerServeur } = require('../serveur');
const { refCompte } = require('../lib/audit');

const ADMIN = 'jeton-admin-branches';
const ID = 'terraADM1N1';

async function appel(port, methode, chemin, corps, jeton = ADMIN) {
  const r = await fetch(`http://127.0.0.1:${port}${chemin}`, {
    method: methode,
    headers: { 'Content-Type': 'application/json', ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}) },
    body: corps === undefined ? undefined : JSON.stringify(corps)
  });
  const texte = await r.text();
  let donnees = texte;
  try { donnees = JSON.parse(texte); } catch (e) { /* texte */ }
  return { status: r.status, donnees };
}

test('console d\'administration : chaque cas limite', async t => {
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-admin-branches-'));
  const journal = [];
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: m => journal.push(m), pushActif: false });
  t.after(async () => { await s.arreter(); fs.rmSync(donnees, { recursive: true, force: true }); });
  const P = s.port;
  const sans = async (noms, f) => {
    const avant = Object.fromEntries(noms.map(n => [n, s.api[n]]));
    for (const n of noms) s.api[n] = null;
    try { return await f(); } finally { Object.assign(s.api, avant); }
  };
  s.comptes.ajouterUtilisateur('noe@exemple.fr', 'mot-de-passe-noe');
  s.comptes.ajouterUtilisateur('monteur', 'mot-de-passe-monteur');
  s.comptes.definirAtelier('monteur', true);
  s.comptes.ajouterAppareil(ID);
  s.comptes.attribuerSocle('noe@exemple.fr', ID);

  await t.test('adresses mal encodées, comptes, clés, rapports et routes inconnus', async () => {
    assert.deepEqual((await appel(P, 'DELETE', `/api/admin/socles/${ID}/proprietaires/%E0%A4%A`)).donnees, { erreur: 'compte inconnu' });
    assert.deepEqual((await appel(P, 'GET', '/api/admin/utilisateurs/%E0%A4%A')).donnees, { erreur: 'compte inconnu' });
    assert.equal((await appel(P, 'PUT', `/api/admin/socles/${ID}/frise`)).status, 404);
    assert.equal((await appel(P, 'PUT', `/api/admin/appareils/${ID}`)).status, 404);
    assert.equal((await appel(P, 'DELETE', '/api/admin/utilisateurs/noe@exemple.fr')).status, 400, 'sans confirmation');
    assert.equal((await appel(P, 'DELETE', '/api/admin/utilisateurs/noe@exemple.fr/cles/cle-inconnue-0123456789')).status, 404);
    assert.equal((await appel(P, 'GET', '/api/admin/rapports/2026-01-01T00-00-00-000Z-personne.txt')).status, 404);
    assert.equal((await appel(P, 'GET', '/api/admin/comptes')).status, 200);
    // Un compte d'appareil d'une ancienne version (sans date de création), jamais vu.
    delete s.comptes.appareil(ID).cree;
    const app = (await appel(P, 'GET', '/api/admin/appareils')).donnees.appareils.find(x => x.id === ID);
    assert.deepEqual([app.vu, app.enLigne, app.version], [null, false, null]);
    assert.deepEqual((await appel(P, 'GET', `/api/admin/socles/${ID}`)).donnees.appareil, { cree: null, renouvele: null });
    // L'atelier ne recrée pas le compte d'un socle déjà chez un client ; un identifiant absent n'est à personne.
    const JM = (await appel(P, 'POST', '/api/session', { login: 'monteur', motDePasse: 'mot-de-passe-monteur' }, null)).donnees.jeton;
    assert.equal((await appel(P, 'POST', '/api/admin/appareils', {}, JM)).status, 400);
  });

  await t.test('rapports : noms étrangers ou disparus ignorés, les plus récents d\'abord', async () => {
    const dir = path.join(donnees, 'rapports');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'pas un rapport');
    fs.writeFileSync(path.join(dir, '2026-11-01T10-00-00-000Z-noe.txt'), 'ancien');
    fs.writeFileSync(path.join(dir, '2026-11-02T10-00-00-000Z-noe.txt'), 'récent');
    fs.symlinkSync(path.join(dir, 'parti.txt'), path.join(dir, '2026-11-03T10-00-00-000Z-noe.txt'));
    assert.deepEqual((await appel(P, 'GET', '/api/admin/rapports')).donnees.rapports.map(r => r.nom), ['2026-11-02T10-00-00-000Z-noe.txt', '2026-11-01T10-00-00-000Z-noe.txt']);
  });

  await t.test('tableau et alertes : défaut sans libellé, mise à jour ratée, absence, redémarrages, disque', async t2 => {
    const ilYaDeuxHeures = Date.now() - 2 * 3600000;
    s.broker.flotte[ID] = { statut: 'hors ligne', sante: { uptime: 10, version: '3.6.0' }, santeRecue: ilYaDeuxHeures, vu: ilYaDeuxHeures,
      zones: { 0: { temp: 30, consigne: 30, defaut: true } }, maj: { etape: 'echec' } };
    s.broker.flotte.terraSANSET = { statut: 'en ligne', sante: { uptime: 10 }, santeRecue: Date.now(), vu: Date.now(), zones: {}, maj: { version: '3.6.1' } };
    for (let i = 0; i < 3; i++) s.evenements.noter(ID, 'redemarrage', { raison: 'WATCHDOG' });
    const tableau = (await appel(P, 'GET', '/api/admin/tableau')).donnees;
    assert.equal(tableau.socles.majEchec, 1);
    assert.equal(tableau.comptes.atelier, 1);
    const alertes = tableau.alertes.filter(a => a.socle === ID).map(a => a.texte);
    for (const x of ['zone 1 en défaut : défaut', 'mise à jour echec (?)', 'hors ligne depuis plus d\'une heure', '3 redémarrages en 24 h']) assert.ok(alertes.includes(x), x);
    // Un disque dont la taille est inconnue : pas de part, mais la place libre suffit à alerter.
    t2.mock.method(fs, 'statfsSync', () => ({ blocks: 0, bsize: 4096, bavail: 1000 }));
    const t2b = (await appel(P, 'GET', '/api/admin/tableau')).donnees;
    assert.deepEqual([t2b.disque.part, t2b.alertes.find(a => a.type === 'disque').gravite], [null, 'urgente']);
    t2.mock.restoreAll();
    // Sans support ni suivi : ni compte de demandes, ni demande ouverte à citer.
    await sans(['support', 'suivi'], async () => {
      const t3 = (await appel(P, 'GET', '/api/admin/tableau')).donnees;
      assert.deepEqual([t3.support, t3.suivi], [null, null]);
      assert.ok(t3.alertes.every(a => a.demande === null));
    });
  });

  await t.test('journal d\'audit modifié : le tableau le dit, sans tête', async () => {
    s.audit.noter({ qui: 'noe', action: 'essai', cible: null });
    s.audit.noter({ qui: 'noe', action: 'essai', cible: null });
    const dir = path.join(donnees, 'audit');
    const f = fs.readdirSync(dir).find(n => n.endsWith('.ndjson'));
    const lignes = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
    const e = JSON.parse(lignes[0]); e.qui = 'falsifié'; lignes[0] = JSON.stringify(e);
    fs.writeFileSync(path.join(dir, f), lignes.join('\n'));
    const audit = (await appel(P, 'GET', '/api/admin/tableau')).donnees.audit;
    assert.deepEqual([audit.ok, audit.tete, audit.rupture.raison], [false, null, 'ligne modifiée']);
  });

  await t.test('chronologie : commandes sans auteur, notes, dossier d\'atelier, période, curseur au-delà', async () => {
    s.evenements.noter(ID, 'commande', { action: 'zone' });
    const dm = s.support.creerDemande({ socle: ID, compte: 'noe@exemple.fr', texte: 'Bonjour', de: 'client' });
    dm.notes.push({ t: new Date().toISOString(), texte: 'note sans auteur' });
    s.support.creerDemande({ socle: 'terraAUTRE1', compte: 'noe@exemple.fr', texte: 'Autre socle', de: 'client' });
    const dossier = path.join(donnees, 'atelier', 'dossiers');
    fs.mkdirSync(dossier, { recursive: true });
    fs.writeFileSync(path.join(dossier, `${ID}.ndjson`), [JSON.stringify({ t: Date.now(), genre: 'note', texte: 'monté' }), JSON.stringify({ t: 'hier', genre: 'note' })].join('\n') + '\n');
    const chrono = (await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?jusqua=${encodeURIComponent(new Date(Date.now() + 60000).toISOString())}`)).donnees;
    const commande = chrono.elements.find(e => e.type === 'commande');
    assert.equal(commande.qui, null);
    assert.equal(chrono.elements.find(e => e.type === 'note').qui, null);
    const atelier = chrono.elements.filter(e => e.source === 'atelier');
    assert.deepEqual(atelier.map(e => [e.type, e.qui]), [['atelier.note', null]], 'la ligne sans date est écartée');
    assert.ok(chrono.elements.every(e => e.type !== 'message' || e.details.extrait !== 'Autre socle'));
    const loin = await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?avant=2000-01-01T00:00:00.000Z~0`);
    assert.deepEqual([loin.donnees.elements, loin.donnees.suite], [[], null]);
    // Export filtré (avec les mots cherchés), puis rien de trouvé : un fichier vide.
    const nd = await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?format=ndjson&q=monte`);
    assert.equal(nd.status, 200);
    assert.deepEqual(s.audit.lire({ limite: 1 })[0].details, { lignes: 1, filtre: 'monte' });
    assert.equal((await appel(P, 'GET', `/api/admin/socles/${ID}/chronologie?format=ndjson&q=introuvable`)).donnees, '');
  });

  await t.test('recherche : sans mots ni sources, filtres de source et de période, journal sans cible', async () => {
    s.audit.noter({ qui: 'serveur', action: 'serveur.demarrage', cible: null });
    assert.deepEqual(s.api.admin.recherche({ limite: 10 }), { resultats: [], total: 0, parSocle: {} });
    const r = (await appel(P, 'GET', `/api/admin/recherche?sources=atelier&depuis=-1h&jusqua=${encodeURIComponent(new Date(Date.now() + 60000).toISOString())}`)).donnees;
    assert.ok(r.total >= 1 && r.resultats.every(e => e.source === 'atelier'));
    assert.equal((await appel(P, 'GET', '/api/admin/recherche?sources=client&jusqua=2000-01-01')).donnees.total, 0);
  });

  await t.test('fiche d\'atelier : lot, contrôles, sortie, rodage, dossier, lien — même incomplets', async () => {
    s.atelier.d.lots.L1 = { id: 'L1', nom: '' };
    s.atelier.d.socles[ID] = { id: ID, lot: 'L1', controles: {}, sortie: { ecarts: 'aucun' }, rodage: { incidents: 'aucun', rapport: {} } };
    s.atelier.alertes.lien = 'https://exemple.fr/atelier';
    let fiche = s.api.admin.resumeAtelier(ID);
    assert.deepEqual([fiche.lot, fiche.etat, fiche.monte, fiche.controles, fiche.sortie, fiche.rodage.incidents, fiche.rodage.rapport.problemes, fiche.lien],
      ['L1', null, null, { t: null, par: null }, { t: null, ok: null, ecarts: 0 }, 0, [], `https://exemple.fr/atelier#${ID}`]);
    assert.deepEqual([fiche.dossier, fiche.derniere.t], [2, 'hier'], 'tout le dossier, tel quel');
    s.atelier.d.socles[ID] = { id: ID, rodage: { incidents: [{ texte: 'hors ligne' }] } };
    fiche = s.api.admin.resumeAtelier(ID);
    assert.deepEqual([fiche.rodage.incidents, fiche.rodage.rapport], [1, null]);
    s.atelier.d.socles[ID] = { id: ID, lot: 'L9', debut: 123, rodage: 'abîmé', sortie: { ok: false, ecarts: [1, 2] } };
    s.atelier.alertes.lien = null;
    fiche = s.api.admin.resumeAtelier(ID);
    assert.deepEqual([fiche.lot, fiche.monte, fiche.rodage, fiche.sortie, fiche.lien], ['L9', 123, null, { t: null, ok: false, ecarts: 2 }, null]);
    s.atelier.d.socles[ID] = { id: ID };
    assert.equal(s.api.admin.resumeAtelier(ID).lot, null);
    fs.renameSync(path.join(donnees, 'atelier', 'dossiers', `${ID}.ndjson`), path.join(donnees, 'atelier', 'dossiers', 'mis-de-cote.ndjson'));
    assert.deepEqual([s.api.admin.resumeAtelier(ID).dossier, s.api.admin.resumeAtelier(ID).derniere], [0, null], 'sans dossier');
    fs.renameSync(path.join(donnees, 'atelier', 'dossiers', 'mis-de-cote.ndjson'), path.join(donnees, 'atelier', 'dossiers', `${ID}.ndjson`));
    await sans(['atelier'], async () => assert.equal(s.api.admin.resumeAtelier(ID), null));
  });

  await t.test('mises à jour : versions de longueurs différentes, étapes datées', async () => {
    s.broker.flotte.terraMAJ001 = { statut: 'en ligne', sante: { version: '3.6' }, vu: Date.now(), zones: {} };
    s.broker.flotte.terraMAJ002 = { statut: 'en ligne', sante: { version: '3.6.0' }, vu: Date.now(), zones: {} };
    s.broker.flotte.terraMAJ003 = { statut: 'en ligne', sante: { version: '3.6.1' }, vu: Date.now(), zones: {} };
    s.evenements.noter('terraMAJ001', 'maj', { etape: 'en validation', version: '3.6.1' });
    s.evenements.noter('terraMAJ001', 'maj', { etape: 'validee', version: '3.6.1' });
    s.evenements.noter('terraMAJ002', 'maj', { etape: 'echec', version: '3.6.1', detail: 'signature' });
    const v = (await appel(P, 'GET', '/api/admin/mises-a-jour')).donnees.versions;
    assert.equal(v[0].version, '3.6.1');
    assert.deepEqual(v.slice(1, 3).map(x => x.version).sort(), ['3.6', '3.6.0'], '3.6 et 3.6.0 se valent');
    const v361 = v.find(x => x.version === '3.6.1');
    assert.ok(v361.premiere <= v361.derniere);
    assert.deepEqual([v361.validees.length, v361.echecs.length], [1, 1]);
    await sans(['evenements'], async () => assert.deepEqual(s.api.admin.misesAJour().find(x => x.version === '3.6.1').validees, []));
  });

  await t.test('plantages : liste absente, lignes mal formées, socle muet ou qui refuse', async () => {
    assert.equal(s.api.admin.archiverPlantages(ID, 'pas une liste'), 0);
    await sans(['evenements'], async () => assert.equal(s.api.admin.archiverPlantages(ID, []), 0));
    assert.equal(s.api.admin.archiverPlantages(ID, [null, 'texte', { t: 'hier' }, { t: 0 }, { t: 1764000000, marche: 'x', tasMin: 'x', etape: 3, code: 'x', reset: 4, resume: 5, version: 6 }]), 1);
    const p = s.evenements.lire(ID).find(e => e.type === 'plantage');
    assert.deepEqual([p.marcheS, p.tasMin, p.etape, p.code, p.reset, p.resume, p.version], [null, null, null, null, null, null, null]);
    const commander = s.broker.commander;
    t.after(() => { s.broker.commander = commander; });
    for (const [reponse, attendu] of [[() => Promise.reject(new Error('le socle ne répond pas')), [504, 'le socle ne répond pas']], [() => Promise.resolve(null), [502, 'le socle refuse']],
      [() => Promise.resolve({ ok: false, erreur: 'occupé' }), [502, 'occupé']]]) {
      s.broker.commander = reponse;
      const r = await appel(P, 'GET', `/api/admin/socles/${ID}/plantages`);
      assert.deepEqual([r.status, r.donnees.erreur], attendu);
    }
    s.broker.commander = commander;
  });

  await t.test('sans support, suivi, atelier, coffre, rapatriement ni chronologie', async () => {
    s.comptes.ajouterUtilisateur('client@exemple.fr', 'x'.repeat(12));
    delete s.comptes.utilisateur('client@exemple.fr').empreinte;
    s.comptes.attribuerSocle('client@exemple.fr', ID);
    s.suivi.commencer(ID, { par: 'noe' });
    const fiche = (await appel(P, 'GET', `/api/admin/socles/${ID}`)).donnees;
    assert.deepEqual(fiche.suivi.par, 'noe');
    assert.deepEqual(fiche.proprietairesDetail.find(u => u.login === 'client@exemple.fr').type, 'email');
    assert.equal((await appel(P, 'GET', `/api/admin/socles/${ID}/historique/rapatrier`)).donnees.etat, 'aucun');
    await sans(['support', 'suivi', 'atelier', 'rapatriement', 'evenements', 'tendances', 'flotteHistorique'], async () => {
      const f = (await appel(P, 'GET', `/api/admin/socles/${ID}`)).donnees;
      assert.deepEqual([f.acces, f.suivi, f.coffre, f.rapatriement, f.atelier, f.demandes, f.tendances], [null, null, null, null, null, [], []]);
      assert.deepEqual((await appel(P, 'GET', '/api/admin/flotte/historique')).donnees, { points: [] });
      assert.deepEqual((await appel(P, 'GET', `/api/admin/socles/${ID}/frise`)).donnees.acces, null);
      assert.equal((await appel(P, 'GET', '/api/admin/suivi')).status, 404);
      assert.equal((await appel(P, 'GET', `/api/admin/socles/${ID}/historique/rapatrier`)).status, 404);
      assert.deepEqual(s.api.admin.alertes(s.api.admin.socles()).filter(a => a.type === 'redemarrages'), []);
    });
    // Sans coffre à l'atelier.
    const coffre = s.atelier.coffre;
    s.atelier.coffre = null;
    assert.equal((await appel(P, 'GET', `/api/admin/socles/${ID}`)).donnees.coffre, null);
    s.atelier.coffre = coffre;
  });

  await t.test('export complet : version inconnue, rodage mesuré ; abandonné en route', async () => {
    // Deux jours de minutes, de quoi dépasser 64 Ko ; une fiche d'atelier au rodage mesuré.
    const debut = Math.floor(Date.parse(`${new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10)}T00:00:00Z`) / 1000);
    fs.mkdirSync(path.join(donnees, 'historique', ID), { recursive: true });
    for (let j = 0; j < 2; j++) {
      const jour = new Date((debut + j * 86400) * 1000).toISOString().slice(0, 10);
      fs.writeFileSync(path.join(donnees, 'historique', ID, `${jour}.ndjson`), Array.from({ length: 1440 }, (_, i) => JSON.stringify([debut + j * 86400 + i * 60, 3000, 3000, 2600, 2600])).join('\n') + '\n');
    }
    s.atelier.d.socles[ID] = { id: ID, rodage: { debut: (debut + 3600) * 1000, fin: (debut + 7200) * 1000 } };
    const version = s.api.o.version;
    s.api.o.version = undefined;
    const lignes = (await appel(P, 'GET', `/api/admin/socles/${ID}/tout`)).donnees.trim().split('\n').map(l => JSON.parse(l));
    s.api.o.version = version;
    assert.equal(lignes[0].serveur, null);
    assert.ok(lignes.some(l => l.partie === 'rodage'));
    assert.equal(lignes.find(l => l.partie === 'fiche').suivi.par, 'noe');
    // Le client lent qui s'en va : l'export s'arrête là, sans écouteur laissé.
    const res = Object.assign(new EventEmitter(), { morceaux: 0, destroyed: false, writeHead() {}, write() { this.morceaux++; return false; }, end() { this.fini = true; } });
    const fin = s.api.admin.exporterTout(res, ID);
    await new Promise(r => setImmediate(r));
    res.destroyed = true;
    res.emit('close');
    await fin;
    assert.deepEqual([res.morceaux, res.fini, res.listenerCount('drain') + res.listenerCount('close')], [1, undefined, 0]);
    // Un socle sans aucun historique : ni premier jour, ni minutes.
    const vide = (await appel(P, 'GET', '/api/admin/socles/terraSANSET/tout')).donnees.trim().split('\n').map(x => JSON.parse(x));
    assert.deepEqual(vide.find(x => x.partie === 'fiche').historique, { jours: 0, premier: null, octets: 0 });
    assert.equal(vide.some(x => x.partie === 'minute'), false);
    // Sans atelier ni suivi : la fiche dit null, et rien de l'atelier ne suit.
    await sans(['atelier', 'suivi'], async () => {
      const l = (await appel(P, 'GET', `/api/admin/socles/${ID}/tout`)).donnees.trim().split('\n').map(x => JSON.parse(x));
      const f = l.find(x => x.partie === 'fiche');
      assert.deepEqual([f.coffre, f.suivi, l.some(x => x.partie === 'atelier')], [null, null, false]);
    });
  });

  await t.test('comptes : export où le titulaire a agi, journal d\'audit filtré et exporté', async () => {
    s.audit.noter({ qui: 'titulaire', action: 'compte.cle.ajouter', cible: refCompte('noe@exemple.fr') });
    const ex = (await appel(P, 'GET', '/api/admin/utilisateurs/noe@exemple.fr/export')).donnees;
    assert.ok(ex.journal.some(e => e.par === 'titulaire'));
    const parCompte = await appel(P, 'GET', '/api/admin/audit/export?compte=noe@exemple.fr');
    assert.equal(parCompte.status, 200);
    assert.equal(s.audit.lire({ limite: 1 })[0].cible, refCompte('noe@exemple.fr'));
    assert.equal((await appel(P, 'GET', '/api/admin/audit/export?cible=terraPERSO1')).donnees, '', 'rien : un fichier vide');
    assert.equal(s.audit.lire({ limite: 1 })[0].cible, 'terraPERSO1');
    await appel(P, 'GET', '/api/admin/audit/export');
    assert.equal(s.audit.lire({ limite: 1 })[0].cible, null);
    assert.equal((await appel(P, 'GET', '/api/admin/audit?limite=beaucoup')).status, 200);
  });
});
