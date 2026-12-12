'use strict';
/* Tests de l'historique complet côté serveur : point minute enrichi (demande,
   part de chauffe, alertes, signal, mémoire, durée de marche), moyennes par
   tranche, exports CSV et NDJSON sans plafond, fusion des minutes rapatriées
   (jamais de point remplacé), compression des jours passés, rapatriement
   auprès du socle (fenêtres, colonnes prises par leur nom, socle muet ou qui
   ne sait pas reculer), flotte relue au redémarrage du serveur (redémarrage
   du socle vu quand même, coupure datée), coffre des secrets (chiffré, lu par
   l'équipe, tracé, effacé à l'expédition sauf prototype gardé).
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const mqtt = require('mqtt');
const { demarrerServeur } = require('../serveur');
const { Historique, ligneCsv, ENTETE_CSV } = require('../lib/historique');
const { Rapatriement, convertisseur } = require('../lib/rapatriement');

const ADMIN = 'jeton-admin-de-test-historique';
const attendre = ms => new Promise(r => setTimeout(r, ms));
const dossierTemp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-hist-'));
const JOUR0 = Date.UTC(2026, 11, 1);            // 1er décembre 2026, minuit UTC
const S0 = JOUR0 / 1000;

async function appel(port, methode, chemin, corps, jeton) {
  const r = await fetch(`http://127.0.0.1:${port}${chemin}`, {
    method: methode,
    headers: { 'Content-Type': 'application/json', ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}) },
    body: corps === undefined ? undefined : JSON.stringify(corps)
  });
  const texte = await r.text();
  let donnees = null;
  try { donnees = JSON.parse(texte); } catch (e) { /* texte brut */ }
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

test('point minute enrichi : chauffe au temps passé, alertes, santé ; moyennes par tranche', () => {
  const dossier = dossierTemp();
  let maintenant = JOUR0 + 10 * 3600000;
  const h = new Historique(dossier, { maintenant: () => maintenant });
  const id = 'terraHIS001';
  h.noterSante(id, { rssi: -58, heap: 151000, uptime: 7200 });
  // Dix minutes : la zone 1 chauffe une minute sur deux (messages toutes les 20 s),
  // la zone 2 est sans mesure (0 °C avec un défaut) puis trop chaude.
  for (let i = 0; i < 30; i++) {
    const minute = Math.floor(i / 3);
    h.noterZone(id, 0, { temp: 26 + i / 30, consigne: 28, demande: 55, chauffe: minute % 2 ? '0' : '1', defaut: '0' });
    h.noterZone(id, 1, i < 15 ? { temp: 0, consigne: 24, demande: 0, chauffe: '0', defaut: '1', defaut_libelle: 'SONDE' }
      : { temp: 31, consigne: 24, demande: 0, chauffe: '0', defaut: '0', trop_chaud: '1' });
    maintenant += 20000;
  }
  const pts = h.lire(id, S0, S0 + 86400);
  assert.equal(pts.length, 10, 'un point par minute');
  assert.equal(pts[0].length, 14);
  assert.equal(pts[2][3], null, 'sans mesure : pas une température de 0 °C');
  assert.equal(pts[2][10], 1, 'défaut');
  assert.equal(pts[8][10], 2, 'trop chaud');
  assert.equal(pts[8][3], 3100);
  assert.deepEqual(pts[4].slice(11), [-58, 151000, 7200], 'santé du moment');
  const chauffes = pts.slice(1).map(p => p[7]);
  assert.ok(chauffes.every(v => v === 0 || v === 100 || (v > 0 && v < 100)), 'part de la minute, en %');
  assert.ok(chauffes.some(v => v >= 90) && chauffes.some(v => v <= 10), `minutes chauffées et minutes de repos : ${chauffes}`);
  // Moyennes sur dix minutes : une tranche alignée, l'alerte la plus grave (défaut avant trop chaud).
  const t = h.lire(id, S0, S0 + 86400, 600);
  assert.equal(t.length, 1);
  assert.equal(t[0][0] % 600, 0, 'tranche alignée sur le pas');
  assert.equal(t[0][10], 1, 'la plus grave des alertes de la tranche');
  assert.equal(t[0][2], 2800);
  assert.ok(t[0][7] > 20 && t[0][7] < 80, `chauffe moyenne ${t[0][7]} %`);
  // Plafond dit, jamais silencieux.
  const info = {};
  assert.equal(h.lire(id, S0, S0 + 86400, 60, 4, info).length, 4);
  assert.equal(info.tronque, true);
  // CSV d'un tableur français.
  const l = ligneCsv(pts[8]).split(';');
  assert.equal(l.length, ENTETE_CSV.length);
  assert.match(l[1], /^\d\d\/12\/2026 \d\d:\d\d:\d\d$/, 'date à l\'heure de Paris');
  assert.equal(l[4], '31,00', 'virgule décimale');
  assert.equal(l[11], 'trop chaud');
  assert.equal(l[10], '', 'rien à signaler : case vide');
});

test('minutes rapatriées : jamais un point remplacé ; jours passés compressés et toujours lus', async () => {
  const dossier = dossierTemp();
  let maintenant = JOUR0 + 12 * 3600000;
  const h = new Historique(dossier, { maintenant: () => maintenant });
  const id = 'terraHIS002';
  for (let i = 0; i < 5; i++) { h.noterZone(id, 0, { temp: 25, consigne: 26 }); h.noterZone(id, 1, { temp: 24, consigne: 25 }); maintenant += 60000; }
  const serveur = h.lire(id, S0, S0 + 86400);
  // Le socle rend la matinée (5 colonnes) et, en double, les minutes que le serveur a déjà.
  const socle = [];
  for (let m = 0; m < 120; m++) socle.push([S0 + 9 * 3600 + m * 60, 2300, 2600, 2200, 2500]);
  for (const p of serveur) socle.push([p[0], 9999, 9999, 9999, 9999]);
  socle.push([12345, 1, 2, 3, 4]);                                         // sans heure : ignoré
  assert.equal(h.fusionner(id, socle), 120);
  assert.equal(h.fusionner(id, socle), 0, 'deux fois : rien de plus');
  const tous = h.lire(id, S0, S0 + 86400);
  assert.equal(tous.length, 125);
  assert.ok(tous.every((p, i) => !i || p[0] > tous[i - 1][0]), 'dans l\'ordre');
  assert.ok(!tous.some(p => p[1] === 9999), 'les points du serveur restent les siens');
  assert.deepEqual(h.trous(id, S0 + 9 * 3600, S0 + 12 * 3600, 300), [[S0 + 9 * 3600 + 119 * 60, S0 + 12 * 3600]], 'de 10 h 59 à midi : rien');
  // Trois jours plus tard : le jour est compressé, toujours lu, toujours complété.
  maintenant += 3 * 86400000;
  assert.equal(await h.compresser(), 1);
  const dir = path.join(dossier, 'historique', id);
  assert.deepEqual(fs.readdirSync(dir), ['2026-12-01.ndjson.gz']);
  assert.equal(h.lire(id, S0, S0 + 86400).length, 125);
  // Un point arrivé en retard pour ce jour-là : les deux fichiers comptent, puis se rejoignent.
  fs.appendFileSync(path.join(dir, '2026-12-01.ndjson'), JSON.stringify([S0 + 3600, 2000, 2100, 2000, 2100]) + '\n');
  assert.equal(h.lire(id, S0, S0 + 86400).length, 126);
  assert.equal(h.dernierPoint(id)[1], 2500);
  assert.equal(await h.compresser(), 1);
  assert.deepEqual(fs.readdirSync(dir), ['2026-12-01.ndjson.gz']);
  assert.equal(zlib.gunzipSync(fs.readFileSync(path.join(dir, '2026-12-01.ndjson.gz'))).toString().trim().split('\n').length, 126);
  assert.equal(h.fusionner(id, [[S0 + 7200, 1, 1, 1, 1]]), 1, 'un jour compressé se complète aussi');
  assert.deepEqual(fs.readdirSync(dir), ['2026-12-01.ndjson.gz']);
  assert.ok(h.octets(id) > 0);
  assert.equal(h.purger(maintenant + 500 * 86400000), 1, 'la purge prend aussi les jours compressés');
});

test('rapatriement : fenêtres d\'une heure, colonnes par leur nom, socle muet, socle qui ne sait pas reculer', async () => {
  const dossier = dossierTemp();
  const maintenantMs = JOUR0 + 20 * 3600000;
  const h = new Historique(dossier, { maintenant: () => maintenantMs });
  const id = 'terraHIS003';
  // Le serveur a la journée jusqu'à 12 h, puis plus rien (box coupée) ; le socle a tout.
  for (let m = 0; m < 12 * 60; m += 1) h.fusionner(id, [[S0 + m * 60, 2500, 2600, 2400, 2500]]);
  const historiqueSocle = [];
  for (let m = 0; m < 20 * 60; m++) historiqueSocle.push([S0 + m * 60, 2550, 2600, 2450, 2500, 61, 0, m % 7 === 0 ? 3 : 0, 0]);
  const demandes = [];
  const broker = {
    async commander(sid, action, p) {
      demandes.push(p);
      assert.equal(action, 'historique');
      // Comme le firmware : « decalage » heures de points depuis le plus récent.
      const fin = historiqueSocle.length - p.decalage * 60, debut = Math.max(0, fin - p.heures * 60);
      return { ok: true, format: ['epoch', 't1', 'consigne1', 't2', 'consigne2', 'demande1', 'demande2', 'defaut1', 'defaut2'],
        points: fin > 0 ? historiqueSocle.slice(debut, fin) : [] };
    }
  };
  const evts = [];
  const r = new Rapatriement({ broker, historique: h, evenements: { noter: (sid, type, d) => evts.push({ type, ...d }) }, maintenant: () => maintenantMs, pauseMs: 0 });
  const t0 = r.lancer(id, { depuisS: S0 + 12 * 3600 - 60, raison: 'essai' });
  assert.ok(['en attente', 'en cours'].includes(t0.etat), t0.etat);
  assert.ok(t0.manquantAvant >= 8 * 3600 - 120, 'le trou mesuré avant');
  await attendreQue(() => r.etat(id).etat === 'fini');
  const t = r.etat(id);
  assert.equal(t.ajoutes, 8 * 60, 'les huit heures manquantes');
  assert.ok(t.fenetres >= 8 && t.fenetres <= 10, `${t.fenetres} fenêtre(s) d'une heure, arrêtées au début du trou`);
  assert.ok(demandes.every(p => p.heures === 1 && p.max === 60), 'fenêtres d\'une heure');
  assert.equal(t.manquantApres, 0);
  const p = h.lire(id, S0 + 13 * 3600, S0 + 13 * 3600 + 60)[0];
  assert.deepEqual(p.slice(0, 7), [S0 + 13 * 3600, 2550, 2600, 2450, 2500, 61, 0], 'colonnes prises par leur nom');
  assert.equal(h.lire(id, S0 + 777 * 60, S0 + 777 * 60 + 30)[0][9], 1, 'un défaut du socle devient l\'alerte « défaut »');
  assert.equal(h.lire(id, S0, S0 + 600)[0][1], 2500, 'les minutes du serveur restent les siennes');
  assert.equal(evts[0].type, 'rapatriement');
  assert.equal(evts[0].minutes, 480);
  // Un socle muet : trois essais, puis l'échec est dit.
  const muet = new Rapatriement({ broker: { commander: async () => { throw new Error('le socle ne répond pas'); } }, historique: h, maintenant: () => maintenantMs, pauseMs: 0 });
  muet.lancer(id, {});
  await attendreQue(() => muet.etat(id).etat === 'échec');
  assert.match(muet.etat(id).erreur, /ne répond plus/);
  // Un firmware qui ignore « decalage » : la même fenêtre revient, on s'arrête.
  let n = 0;
  const fige = new Rapatriement({ broker: { commander: async () => { n++; return { ok: true, points: historiqueSocle.slice(-60) }; } }, historique: h, maintenant: () => maintenantMs, pauseMs: 0 });
  fige.lancer(id, {});
  await attendreQue(() => fige.etat(id).etat === 'fini');
  assert.equal(n, 2, 'deux lectures, pas trois cent trente-six');
  // Colonnes d'un socle d'avant : les cinq premières seulement.
  assert.deepEqual(convertisseur(['epoch', 't1', 'consigne1', 't2', 'consigne2'])([1, 2, 3, 4, 5]), [1, 2, 3, 4, 5]);
  assert.deepEqual(convertisseur(undefined)([1, null, 3, 4, 5]), [1, null, 3, 4, 5]);
});

test('serveur : exports, rapatriement depuis la console, flotte relue, redémarrage et coupure datés, coffre', async t => {
  const donnees = dossierTemp();
  const options = { port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: () => {}, pushActif: false, pasHistoriqueMs: 20, rapatriementDemarrageMs: 50 };
  let s = await demarrerServeur(options);
  t.after(async () => { if (s) await s.arreter(); fs.rmSync(donnees, { recursive: true, force: true }); });
  const id = 'terraHIS004';
  const mdp = s.comptes.ajouterAppareil(id).motDePasse;
  s.comptes.ajouterUtilisateur('lucas', 'mot-de-passe-lucas');
  s.comptes.attribuerSocle('lucas', id);
  const jeton = (await appel(s.port, 'POST', '/api/session', { login: 'lucas', motDePasse: 'mot-de-passe-lucas' })).donnees.jeton;

  // Un socle simulé : il publie, et rend son historique quand on le lui demande.
  const historiqueSocle = [];
  const debutSocle = Math.floor(Date.now() / 1000) - 6 * 3600;
  for (let m = 0; m < 6 * 60; m++) historiqueSocle.push([debutSocle + m * 60, 2400 + m, 2600, 2300, 2500]);
  const commandes = [];
  const connecterSocle = () => new Promise((res, rej) => {
    const c = mqtt.connect(`mqtt://127.0.0.1:${s.portMqtt}`, { username: id, password: mdp, clientId: `socle-${Math.random()}` });
    c.on('connect', () => c.subscribe(`terrarium/${id}/cmd`, () => res(c)));
    c.on('error', rej);
    c.on('message', (su, ch) => {
      const d = JSON.parse(ch.toString());
      commandes.push(d);
      if (d.action !== 'historique') return;
      const fin = historiqueSocle.length - d.decalage * 60, debut = Math.max(0, fin - d.heures * 60);
      c.publish(`terrarium/${id}/reponse`, JSON.stringify({ req: d.req, ok: true, format: ['epoch', 't1', 'consigne1', 't2', 'consigne2'], points: fin > 0 ? historiqueSocle.slice(debut, fin) : [] }));
    });
  });
  let socle = await connecterSocle();
  const publierEtats = async (n, sante) => {
    if (sante) { socle.publish(`terrarium/${id}/sante`, JSON.stringify(sante), { retain: true }); await attendreQue(() => s.broker.flotte[id] && s.broker.flotte[id].sante && s.broker.flotte[id].sante.uptime === sante.uptime); }
    for (let i = 0; i < n; i++) {
      socle.publish(`terrarium/${id}/zone1/etat`, JSON.stringify({ temp: 27.5, consigne: 28, demande: 30, chauffe: '1', defaut: '0' }));
      socle.publish(`terrarium/${id}/zone2/etat`, JSON.stringify({ temp: 23.25, consigne: 24, demande: 0, chauffe: '0', defaut: '0' }));
      await attendre(40);
    }
  };
  await publierEtats(3, { proto: 4, version: '3.6.0', uptime: 600, rssi: -64, heap: 160000, reset: 'mise sous tension' });

  await t.test('exports : CSV d\'un tableur, NDJSON, sans plafond ; JSON qui dit son format', async () => {
    const a = Math.floor(Date.now() / 1000) + 5;
    // L'application d'un propriétaire demande les quatorze colonnes ; sans cela, les cinq d'avant.
    assert.equal((await appel(s.port, 'GET', `/api/socles/${id}/historique?depuis=${a - 3600}&jusqua=${a}`, undefined, jeton)).donnees.format.length, 5);
    const j = await appel(s.port, 'GET', `/api/socles/${id}/historique?depuis=${a - 3600}&jusqua=${a}&colonnes=toutes`, undefined, jeton);
    assert.equal(j.status, 200);
    assert.equal(j.donnees.format.length, 14);
    assert.equal(typeof j.donnees.colonnes.chauffe1, 'string', 'chaque colonne décrite');
    assert.ok(j.donnees.n >= 1, 'un point par minute du calendrier');
    assert.deepEqual(j.donnees.points[j.donnees.n - 1].slice(11), [-64, 160000, 600]);
    const csv = await appel(s.port, 'GET', `/api/socles/${id}/historique?depuis=${a - 3600}&jusqua=${a}&format=csv`, undefined, jeton);
    assert.equal(csv.status, 200);
    assert.match(csv.entetes.get('content-type'), /text\/csv/);
    assert.match(csv.entetes.get('content-disposition'), new RegExp(`attachment; filename="historique-${id}-\\d{4}-\\d\\d-\\d\\d-\\d{4}-\\d\\d-\\d\\d\\.csv"`));
    const lignes = csv.texte.replace(/^\ufeff/, '').trim().split('\r\n');
    assert.equal(lignes[0].split(';')[2], 'zone 1 (°C)');
    assert.equal(lignes.length, j.donnees.n + 1, 'une ligne par point, plus les titres');
    assert.equal(lignes[1].split(';')[2], '27,50');
    assert.equal(lignes[1].split(';')[4], '23,25');
    const nd = await appel(s.port, 'GET', `/api/admin/socles/${id}/historique?depuis=${a - 3600}&jusqua=${a}&format=ndjson`, undefined, ADMIN);
    const l = nd.texte.trim().split('\n').map(x => JSON.parse(x));
    assert.equal(l[0].format.length, 14, 'la première ligne : les colonnes');
    assert.equal(l.length, j.donnees.n + 1);
    assert.equal((await appel(s.port, 'GET', `/api/socles/${id}/historique?format=xml`, undefined, jeton)).status, 400);
    assert.equal((await appel(s.port, 'GET', '/api/socles/terraAUTRE1/historique?format=csv', undefined, jeton)).status, 403, 'socle d\'autrui');
  });

  await t.test('rapatriement : demandé par la console, les six heures du socle rangées à leur minute', async () => {
    assert.equal((await appel(s.port, 'POST', `/api/admin/socles/${id}/historique/rapatrier`, {}, jeton)).status, 403, 'pas pour un client');
    const r = await appel(s.port, 'POST', `/api/admin/socles/${id}/historique/rapatrier`, {}, ADMIN);
    assert.equal(r.status, 202);
    await attendreQue(async () => false, 10).catch(() => {});
    let etat;
    await attendreQue(() => { etat = s.rapatriement.etat(id); return etat && etat.etat === 'fini'; }, 15000);
    assert.equal(etat.ajoutes, 6 * 60, '360 minutes que le serveur n\'avait pas');
    assert.ok(commandes.filter(c => c.action === 'historique').every(c => !c.sig && !c.c), 'lecture sans code d\'appairage');
    const g = await appel(s.port, 'GET', `/api/admin/socles/${id}/historique/rapatrier`, undefined, ADMIN);
    assert.equal(g.donnees.etat, 'fini');
    const fiche = await appel(s.port, 'GET', `/api/admin/socles/${id}`, undefined, ADMIN);
    assert.equal(fiche.donnees.rapatriement.ajoutes, 360);
    assert.ok(fiche.donnees.historique.octets > 0);
    const frise = await appel(s.port, 'GET', `/api/admin/socles/${id}/frise`, undefined, ADMIN);
    assert.ok(frise.donnees.frise.some(e => e.type === 'rapatriement' && e.details.minutes === 360), 'à la frise');
    assert.ok(frise.donnees.frise.some(e => e.type === 'historique.rapatrier'), 'au journal d\'audit');
  });

  await t.test('flotte relue au redémarrage du serveur : le redémarrage du socle pendant l\'arrêt se voit, daté', async () => {
    socle.end(true);
    await s.arreter();
    const f = JSON.parse(fs.readFileSync(path.join(donnees, 'flotte.json'), 'utf8'));
    assert.equal(f.socles[id].sante.uptime, 600, 'la dernière santé gardée');
    // Le serveur est resté arrêté trois heures ; le socle a redémarré pendant ce temps.
    f.socles[id].demarrage -= 3 * 3600000;
    fs.writeFileSync(path.join(donnees, 'flotte.json'), JSON.stringify(f));
    s = await demarrerServeur(options);
    assert.equal(s.broker.flotte[id].sante.version, '3.6.0', 'santé connue avant tout message');
    socle = await connecterSocle();
    const maintenant = Math.floor(Date.now() / 1000);
    await publierEtats(1, { proto: 4, version: '3.6.0', uptime: 900, epoch: maintenant, rssi: -60, heap: 158000, reset: 'WATCHDOG de tache',
      avantRedemarrage: { etape: 'connexion MQTT', code: 'mqtt-connexion', marche: 7380, t: maintenant - 950, tasMin: 118000 },
      coupure: { de: maintenant - 1500, a: maintenant - 900, cause: 'alimentation' } });
    await attendreQue(() => s.evenements.lire(id, { limite: 20 }).some(e => e.type === 'coupure'));
    const ev = s.evenements.lire(id, { limite: 20 });
    const red = ev.find(e => e.type === 'redemarrage');
    assert.ok(red, 'redémarrage noté bien que la durée de marche ait grandi');
    assert.equal(Date.parse(red.demarrage) / 1000, maintenant - 900, 'daté du démarrage du socle (son heure moins sa durée de marche)');
    assert.equal(red.pendant, 'connexion MQTT', 'ce que faisait le socle avant (mouchard)');
    assert.equal(red.marcheAvantS, 7380);
    const c = ev.find(e => e.type === 'coupure');
    assert.equal(c.dureeS, 600);
    assert.equal(c.cause, 'alimentation');
    // Le socle redit sa coupure pendant 24 h : notée une seule fois.
    await publierEtats(1, { proto: 4, version: '3.6.0', uptime: 960, epoch: maintenant + 60, rssi: -60, heap: 158000, reset: 'WATCHDOG de tache',
      coupure: { de: maintenant - 1500, a: maintenant - 900, cause: 'alimentation' } });
    assert.equal(s.evenements.lire(id, { limite: 20 }).filter(e => e.type === 'coupure').length, 1, 'une coupure, une ligne');
    // La même santé rejouée (message retenu) : rien de plus.
    const n = ev.filter(e => e.type === 'redemarrage').length;
    s.broker.surPublication({ topic: `terrarium/${id}/sante`, payload: Buffer.from(s.broker.flotte[id].texteSante), retain: true }, null);
    await attendre(50);
    assert.equal(s.evenements.lire(id, { limite: 20 }).filter(e => e.type === 'redemarrage').length, n);
  });

  await t.test('coffre : chiffré, lu par l\'équipe, tracé, effacé à l\'expédition sauf prototype gardé', async () => {
    const autre = 'terraHIS005';
    const secrets = { web: { utilisateur: 'admin', motDePasse: 'Pf7-kq2-Zx9' }, code: 'ABCDEFGHJKLMNPQRSTUVWXYZ', ap: { ssid: 'terrarium-config-HIS005', motDePasse: 'wifi-instal-42' } };
    assert.equal((await appel(s.port, 'PUT', `/api/atelier/socles/${autre}/secrets`, secrets, jeton)).status, 403, 'pas pour un client');
    const e = await appel(s.port, 'PUT', `/api/atelier/socles/${autre}/secrets`, secrets, ADMIN);
    assert.equal(e.status, 200);
    assert.deepEqual([e.donnees.coffre.web, e.donnees.coffre.code, e.donnees.coffre.ap], [true, true, true]);
    assert.equal((await appel(s.port, 'PUT', `/api/atelier/socles/${autre}/secrets`, { code: 'trop-court' }, ADMIN)).status, 400);
    const brut = fs.readFileSync(path.join(donnees, 'coffre.json'), 'utf8');
    assert.ok(!brut.includes('Pf7-kq2-Zx9') && !brut.includes('ABCDEFGHJKLMNPQRSTUVWXYZ') && !brut.includes('wifi-instal-42'), 'rien en clair sur le disque');
    assert.equal((fs.statSync(path.join(donnees, 'coffre.json')).mode & 0o777).toString(8), '600');
    const reg = await appel(s.port, 'GET', '/api/atelier/registre', undefined, ADMIN);
    assert.equal(reg.donnees.coffre[autre].code, true, 'le registre dit ce que garde le coffre, sans les valeurs');
    assert.ok(!JSON.stringify(reg.donnees).includes('Pf7-kq2-Zx9'));
    const l = await appel(s.port, 'GET', `/api/atelier/socles/${autre}/secrets`, undefined, ADMIN);
    assert.equal(l.donnees.secrets.code, secrets.code);
    assert.equal(l.donnees.secrets.web.motDePasse, 'Pf7-kq2-Zx9');
    const journal = s.audit.lire({ limite: 20, filtre: x => x.cible === autre });
    assert.deepEqual(journal.map(x => x.action).slice(0, 2), ['coffre.lire', 'coffre.ecrire'], 'chaque lecture et écriture au journal');
    assert.ok(!JSON.stringify(journal).includes('Pf7-kq2-Zx9'), 'sans les valeurs');
    // Un socle d'un client, hors du registre : le rôle atelier n'y touche pas.
    s.comptes.ajouterUtilisateur('jean', 'mot-de-passe-jean');
    s.comptes.definirAtelier('jean', true);
    const ja = (await appel(s.port, 'POST', '/api/session', { login: 'jean', motDePasse: 'mot-de-passe-jean' })).donnees.jeton;
    assert.equal((await appel(s.port, 'GET', `/api/atelier/socles/${id}/secrets`, undefined, ja)).status, 403, 'socle d\'un client');
    assert.equal((await appel(s.port, 'GET', `/api/atelier/socles/${autre}/secrets`, undefined, ja)).status, 200, 'socle en montage : oui');
    // Expédié : effacé. Un prototype gardé : conservé.
    s.atelier.ecrireSocle(autre, { etat: 'actif', etape: 5 }, 0, 'jean');
    s.atelier.ecrireSocle(autre, { etat: 'expedie', etape: 5 }, s.atelier.socle(autre).rev, 'jean');
    assert.equal(s.atelier.coffre.resume(autre), null, 'effacé à l\'expédition');
    assert.equal((await appel(s.port, 'GET', `/api/atelier/socles/${autre}/secrets`, undefined, ADMIN)).status, 404);
    const proto = 'terraHIS006';
    await appel(s.port, 'PUT', `/api/atelier/socles/${proto}/secrets`, { ...secrets, garder: true }, ADMIN);
    s.atelier.ecrireSocle(proto, { etat: 'expedie', etape: 5 }, 0, 'jean');
    assert.equal(s.atelier.coffre.resume(proto).garder, true, 'prototype de l\'équipe : gardé');
    assert.equal((await appel(s.port, 'DELETE', `/api/atelier/socles/${proto}/secrets`, undefined, ADMIN)).donnees.efface, true);
    // Une clé qui change (nouveau jeton d'administration) : illisible, dit comme tel.
    await appel(s.port, 'PUT', `/api/atelier/socles/${proto}/secrets`, { code: secrets.code }, ADMIN);
    socle.end(true);
    await s.arreter();
    s = await demarrerServeur({ ...options, adminJeton: `${ADMIN}-change` });
    const ill = await appel(s.port, 'GET', `/api/atelier/socles/${proto}/secrets`, undefined, `${ADMIN}-change`);
    assert.deepEqual(ill.donnees.secrets.illisibles, ['code']);
  });
});
