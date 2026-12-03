'use strict';
/* Tests du suivi complet d'un socle (prototype, bêta-test) : rien de secret
   n'entre dans les fichiers, chaque message est gardé, les statistiques du
   jour sont justes (tenue de la consigne, chauffe, présence, redémarrages,
   compteurs du socle), les jours se relisent une fois compressés, le bilan
   rend ses contrôles chiffrés, et les routes de la console servent le direct,
   la période, l'export JSON et le flux d'événements — aux seuls comptes de
   l'équipe. Horloge injectée, ports éphémères, dossier temporaire.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const mqtt = require('mqtt');
const { demarrerServeur } = require('../serveur');
const { Suivi, masquer, lireCommande, lireCharge, lireInstant, FORMAT } = require('../lib/suivi');

const ADMIN = 'jeton-admin-de-test';
const ID = 'terraSUIVI1';
const attendre = ms => new Promise(r => setTimeout(r, ms));
const dossierTemp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-suivi-'));

function attendreQue(condition, delaiMs = 4000) {
  return new Promise((res, rej) => {
    const debut = Date.now();
    const t = setInterval(() => {
      if (condition()) { clearInterval(t); res(); } else if (Date.now() - debut > delaiMs) { clearInterval(t); rej(new Error('délai dépassé')); }
    }, 20);
  });
}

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

test('suivi : rien de secret n\'est gardé', () => {
  const m = masquer({
    action: 'reseau', jeton: 'ABCDEFGHIJKLMNOPQRSTUVWX', wifiPass: 'le-wifi', wifiPass2: '', ssid: 'Maison', mqttMotDePasse: 'x', apMotDePasse: 'y',
    alerteJeton: 'tk_secret', alerteJetonDefini: true, urlAlertes: 'https://ntfy.sh/sujet-prive-123', urlHeartbeat: 'pas une adresse',
    url: 'https://github.com/NoeMrct/terrarium_thermostat/releases/download/v3.6.0/firmware.bin', cle: 'cle-de-session', sig: 'abcd',
    latitude: 48.29751, longitude: 4.07443, reseaux: [{ ssid: 'Voisin', rssi: -80 }, { ssid: 'Autre', rssi: -70 }],
    imbrique: { liste: [{ token: 't', garde: 1 }], code: '1234' }
  });
  const texte = JSON.stringify(m);
  for (const secret of ['ABCDEFGHIJKLMNOPQRSTUVWX', 'le-wifi', 'tk_secret', 'sujet-prive-123', 'cle-de-session', 'abcd', 'Voisin', '48.29751', '4.07443', '1234', '"x"', '"y"']) {
    assert.ok(!texte.includes(secret), `« ${secret} » ne doit pas être gardé`);
  }
  assert.equal(m.ssid, 'Maison', 'le nom du réseau du socle sert au diagnostic');
  assert.equal(m.wifiPass2, '', 'un secret vide reste vide : on voit qu\'il n\'y en avait pas');
  assert.equal(m.alerteJetonDefini, true, 'savoir qu\'un secret existe n\'est pas le secret');
  assert.equal(m.urlAlertes, 'https://ntfy.sh/…', 'adresse d\'alerte : l\'hôte seulement');
  assert.equal(m.url.includes('firmware.bin'), true, 'adresse d\'un firmware : publique, gardée');
  assert.deepEqual([m.latitude, m.longitude], [48.3, 4.1], 'position arrondie au dixième de degré');
  assert.deepEqual(m.reseaux, { nombre: 2 }, 'réseaux du voisinage : leur nombre');
  assert.equal(m.imbrique.liste[0].garde, 1);

  // Une commande signée : son contenu, pas sa signature ; le code en clair d'une
  // ancienne application non plus.
  const c = JSON.stringify({ req: 'a1', action: 'consigne', ts: 1, z: 1, jour: 31 });
  const signee = lireCommande(JSON.stringify({ c, sig: crypto.createHmac('sha256', 'CODE').update(c).digest('hex') }));
  assert.deepEqual(signee, { signee: true, v: { req: 'a1', action: 'consigne', ts: 1, z: 1, jour: 31 } });
  const claire = lireCommande(JSON.stringify({ req: 'a2', action: 'globaux', jeton: 'CODEENCLAIR', amperes: 3 }));
  assert.equal(claire.signee, false);
  assert.ok(!JSON.stringify(claire).includes('CODEENCLAIR'));
  assert.deepEqual(lireCommande('pas du json'), { signee: false, v: { illisible: true } });
  assert.equal(lireCharge('en ligne'), 'en ligne');
  assert.deepEqual(lireCharge('{"temp":28.5}'), { temp: 28.5 });
  assert.equal(lireCharge('{"cassé'), '{"cassé', 'du JSON cassé est gardé comme texte');

  // Bornes de temps de l'API.
  const maintenant = Date.parse('2026-12-10T12:00:00Z');
  assert.equal(lireInstant('-30m', 0, maintenant), maintenant - 30 * 60000);
  assert.equal(lireInstant('-7j', 0, maintenant), maintenant - 7 * 86400000);
  assert.equal(lireInstant('1796904000', 0, maintenant), 1796904000000, 'secondes');
  assert.equal(lireInstant('1796904000000', 0, maintenant), 1796904000000, 'millisecondes');
  assert.equal(lireInstant('2026-12-01T00:00:00Z', 0, maintenant), Date.parse('2026-12-01T00:00:00Z'));
  assert.equal(lireInstant('n\'importe quoi', 42, maintenant), 42);
  assert.equal(lireInstant(null, 7, maintenant), 7);
});

test('suivi : enregistrement, statistiques du jour, relecture, bilan', async () => {
  const d = dossierTemp();
  let t = Date.parse('2026-12-01T10:00:00Z');
  const journal = [];
  const s = new Suivi(d, { maintenant: () => t, journal: m => journal.push(m), compresser: false });
  const etat = (z, temp, consigne, chauffe, plus = {}) => s.surTrafic(ID, `zone${z}/etat`, JSON.stringify(
    { temp, consigne, demande: chauffe ? 60 : 0, chauffe: chauffe ? '1' : '0', defaut: '0', defaut_libelle: '', derive: '0', trop_chaud: '0', ...plus }), { role: 'appareil', retenu: true });
  const sante = (uptime, plus = {}) => s.surTrafic(ID, 'sante', JSON.stringify({ version: '3.6.0', proto: 4, uptime, rssi: -61, heap: 180000, heapMin: 150000, blocMax: 110000,
    reset: 'mise sous tension', epoch: Math.round(t / 1000) + 1, ...plus }), { role: 'appareil', retenu: true });

  // Un socle que personne ne suit : rien n'est gardé.
  etat(1, 28, 30, true);
  assert.deepEqual(s.liste(), []);
  assert.equal(fs.existsSync(path.join(d, 'suivi', ID)), false);

  // L'équipe le met en suivi.
  s.commencer(ID, { par: 'noe', note: 'prototype chez Lucas' });
  assert.throws(() => s.commencer('pas-un-socle'), /invalide/);
  assert.equal(s.estSuivi(ID), true);
  s.surServeur(ID, 'connexion', { client: 'socle-1' });
  s.surTrafic(ID, 'statut', 'en ligne', { role: 'appareil', retenu: true });
  sante(100, { cpt: { wifiReco: 1, mqttReco: 2, wifiCoupeS: 10, mqttCoupeS: 20, sondes: [0, 3], boucleMaxMs: 40, journalPerdu: 0 } });

  // Le socle publie l'état d'une zone à chaque changement, et au moins chaque minute.
  let etats1 = 0;
  const tenir = (z, temp, consigne, chauffe, minutes, plus) => {
    for (let i = 0; i < minutes; i++) { etat(z, temp, consigne, chauffe, plus); if (z === 1) etats1++; t += 60000; }
  };
  const debut = t;
  // Zone 1 : dix minutes à la consigne (±0,5), dix à +0,8, dix à +1,8 en chauffant
  // encore (le dépassement que l'on cherche), une de retour.
  tenir(1, 30.2, 30, true, 10);
  tenir(1, 30.8, 30, false, 10);
  tenir(1, 31.8, 30, true, 10);
  tenir(1, 30.0, 30, true, 1);
  // Saut de consigne (30 → 26) : en transition tant que la zone n'y est pas revenue.
  tenir(1, 28.0, 26, false, 15);
  tenir(1, 26.4, 26, false, 1);                 // revenue à ±0,5 : la transition se clôt
  tenir(1, 26.1, 26, true, 10);
  // Zone 2 : une minute normale, puis vingt en défaut (sonde : 0,00 °C n'est pas une mesure).
  tenir(2, 27.0, 27, false, 1);
  tenir(2, 0, 27, false, 20, { defaut: '1', defaut_libelle: 'SONDE' });
  etat(2, 27.1, 27, true);
  // Deux heures sans réseau : ce temps n'est porté au compte d'aucune zone.
  s.surServeur(ID, 'deconnexion');
  t += 7200000;
  s.surServeur(ID, 'connexion', { client: 'socle-1' });
  tenir(1, 26.0, 26, false, 1);
  // Les compteurs avancent ; puis le socle redémarre (durée de marche qui recule).
  sante(9000, { cpt: { wifiReco: 2, mqttReco: 2, wifiCoupeS: 15, mqttCoupeS: 20, sondes: [0, 5], boucleMaxMs: 950, journalPerdu: 1 } });
  t += 60000;
  sante(12, { reset: 'WATCHDOG (tache bloquee)', plantage: 'PANIQUE a 0x400d1234', cpt: { wifiReco: 0, mqttReco: 1, wifiCoupeS: 0, mqttCoupeS: 4, sondes: [0, 0], boucleMaxMs: 30, journalPerdu: 0 } });
  // Journal en direct avec une ligne manquante, alerte, commande, réponse refusée, relevé rapproché.
  s.surTrafic(ID, 'journal', JSON.stringify({ n: 1, m: 'Demarrage' }), { role: 'appareil' });
  s.surTrafic(ID, 'journal', JSON.stringify({ n: 3, m: 'Wi-Fi connecte' }), { role: 'appareil' });
  s.surTrafic(ID, 'alerte', JSON.stringify({ type: 'defaut', zone: 2, texte: 'Zone 2 : SONDE' }), { role: 'appareil' });
  const c = JSON.stringify({ req: 'r1', action: 'consigne', ts: 5, z: 1, jour: 26 });
  s.surTrafic(ID, 'cmd', JSON.stringify({ c, sig: 'feedface' }), { role: 'utilisateur', login: 'lucas@exemple.fr' });
  s.surTrafic(ID, 'reponse', JSON.stringify({ req: 'r1', ok: false, erreur: 'jeton invalide' }), { role: 'appareil' });
  s.surTrafic(ID, 'suivi', JSON.stringify({ t: Math.round(t / 1000), up: 20, tapis: 0, zones: [
    { temp: 26.05, brute: 26.1, consigne: 26, demande: 35, charge: 30, chauffe: 1, defaut: '', integrale: 0.12, biais: 0.3 },
    { temp: 27.02, brute: 27.0, consigne: 27, demande: 0, charge: 0, chauffe: 0, defaut: '', integrale: 0, biais: 0.2 }],
    rssi: -64, heap: 175000, blocMax: 100000, boucleMs: 22, courantA: 1.62, tensionV: 12.1 }), { role: 'appareil' });
  s.surServeur(ID, 'notification', { genre: 'defaut', urgent: true, corps: 'Zone 2 sans mesure', envois: 1, jeton: 'ne-doit-pas-sortir' });
  s.tourner();

  // --- le résumé du jour ---
  const MIN = 60000;
  const [r] = s.jours(ID);
  assert.equal(r.format, FORMAT);
  assert.equal(r.jour, '2026-12-01');
  const z1 = r.zones[0], z2 = r.zones[1];
  // Zone 1 : 10 + 10 + 10 + 1 min avant le saut, 1 + 9 après la transition, 2 entre
  // le retour du réseau et le relevé rapproché ; le trou de deux heures (plus de
  // trois minutes sans mesure) ne compte pas.
  assert.equal(z1.stableMs, 43 * MIN, 'temps stable : hors transition, trou exclu');
  assert.equal(z1.bande05Ms, 23 * MIN, 'à ±0,5 °C');
  assert.equal(z1.bande1Ms, 33 * MIN, 'à ±1 °C');
  assert.equal(z1.depassementMax, 1.8, 'plus grand dépassement');
  assert.equal(z1.transitionMs, 15 * MIN, 'un saut de consigne : la descente n\'est pas un dépassement');
  assert.deepEqual(z1.consignes.map(x => [x.de, x.a]), [[30, 26]]);
  assert.equal(z1.chauffeMs, 30 * MIN, 'temps de chauffe : les intervalles où le tapis était alimenté');
  assert.equal(z1.ambianteMs, 0, 'rien n\'est mis au compte de la pièce : le tapis venait de chauffer');
  assert.equal(z1.dureeMs, 58 * MIN, 'temps observé');
  assert.equal(z1.temp.min, 26, 'température la plus basse');
  assert.equal(z2.defautMs, 20 * MIN, 'vingt minutes en défaut');
  assert.equal(z2.temp.min, 27, 'la sonde en défaut ne donne pas 0 °C comme minimum');
  assert.deepEqual(z2.defauts.map(x => [x.libelle, x.fin - x.t]), [['SONDE', 20 * MIN]]);
  assert.equal(r.horsLigneMs, 7200000, 'deux heures hors ligne');
  assert.equal(r.deconnexions, 1);
  assert.equal(r.enLigneMs, t - debut - 7200000);
  assert.deepEqual(r.redemarrages.map(x => [x.raison, x.marcheS]), [['WATCHDOG (tache bloquee)', 9000]]);
  assert.equal(r.plantages.length, 1);
  // La première santé sert de référence ; ensuite, ce qui s'est ajouté ; après le
  // redémarrage, les compteurs du socle repartent de zéro et comptent en entier.
  assert.deepEqual(r.compteurs, { wifiReco: 1 + 0, mqttReco: 0 + 1, wifiCoupeS: 5 + 0, mqttCoupeS: 0 + 4, lecturesInvalides: [0, 2], journalPerdu: 1 });
  assert.equal(r.boucleMaxMs, 950);
  assert.deepEqual([r.journal.lignes, r.journal.trous], [2, 1], 'une ligne du journal manquante');
  assert.equal(r.alertes.length, 1);
  assert.deepEqual(r.commandes, { total: 1, parAction: { consigne: 1 }, refusees: 1 });
  assert.equal(r.notifications, 1);
  assert.equal(r.courant.max, 1.62);
  assert.ok(Math.abs(r.horloge.max - 1) < 0.01, 'écart d\'heure avec le serveur : une seconde');
  assert.equal(r.messages['zone1/etat'], etats1);

  // --- les fichiers : une ligne par message, sans secret ---
  const brut = fs.readFileSync(path.join(d, 'suivi', ID, '2026-12-01.ndjson'), 'utf8');
  assert.ok(!brut.includes('feedface') && !brut.includes('ne-doit-pas-sortir'));
  const lignes = brut.trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lignes[0].evenement, 'suivi.debut');
  const commande = lignes.find(l => l.type === 'commande');
  assert.deepEqual([commande.de, commande.signee, commande.v.action], ['lucas@exemple.fr', true, 'consigne']);
  assert.equal(lignes.every(l => typeof l.t === 'number' && l.octets === undefined), true);

  // --- le lendemain : nouveau fichier, nouveau résumé ; la veille se compresse ---
  t = Date.parse('2026-12-02T00:00:30Z');
  tenir(1, 26.2, 26, true, 10);
  etat(1, 26.3, 26, false);
  s.tourner();
  assert.deepEqual(s.jours(ID).map(x => x.jour), ['2026-12-01', '2026-12-02']);
  assert.equal(s.jours(ID)[1].zones[0].bande05Ms, 10 * MIN);
  // La présence a couru jusqu'à minuit sur la veille, puis sur le jour neuf.
  assert.equal(s.jours(ID)[0].enLigneMs + s.jours(ID)[0].horsLigneMs, Date.parse('2026-12-02T00:00:00Z') - debut);
  t = Date.parse('2026-12-03T08:00:00Z');
  etat(1, 26.0, 26, false);
  s.compresser = true;
  assert.equal(await s.compresserAnciens(), 1, 'seul un jour d\'avant la veille est compressé');
  assert.equal(fs.existsSync(path.join(d, 'suivi', ID, '2026-12-01.ndjson.gz')), true);
  assert.equal(fs.existsSync(path.join(d, 'suivi', ID, '2026-12-01.ndjson')), false);
  assert.equal(zlib.gunzipSync(fs.readFileSync(path.join(d, 'suivi', ID, '2026-12-01.ndjson.gz'))).toString(), brut, 'compressé sans perte');

  // --- relecture : la période entière, compressée ou non, filtrée ---
  const tout = [];
  for await (const e of s.lire(ID)) tout.push(e);
  assert.equal(tout.length, lignes.length + 12);
  assert.deepEqual(tout.map(e => e.t), [...tout.map(e => e.t)].sort((a, b) => a - b), 'dans l\'ordre du temps');
  const alertes = [];
  for await (const e of s.lire(ID, { sujets: ['alerte'] })) alertes.push(e);
  assert.equal(alertes.length, 1);
  const deuxieme = [];
  for await (const e of s.lire(ID, { de: Date.parse('2026-12-02T00:00:00Z'), a: Date.parse('2026-12-02T23:59:59Z') })) deuxieme.push(e);
  assert.equal(deuxieme.length, 11);
  assert.equal((await s.dernieres(ID, {}, 2)).length, 2);
  const serie = await s.serie(ID, { de: Date.parse('2026-12-01T00:00:00Z'), a: t, pasS: 3600 });
  assert.deepEqual(serie.colonnes, ['t', 'temp1', 'consigne1', 'chauffe1', 'demande1', 'temp2', 'consigne2', 'chauffe2', 'demande2', 'rssi', 'heap']);
  assert.deepEqual(serie.points[0], [Date.parse('2026-12-01T10:00:00Z') / 1000, 29.22, 28.18, 54, 33, 27, 27, 0, 0, -61, 180000],
    'première heure, lue dans les moyennes à la minute : températures, consignes, part du temps en chauffe, demande, signal, mémoire');
  assert.ok(serie.points.length >= 4);
  assert.ok(fs.existsSync(path.join(d, 'suivi', ID, '2026-12-01.minutes.ndjson')));
  // Plus fine que la minute : lue dans les entrées elles-mêmes.
  const fine = await s.serie(ID, { de: debut, a: debut + 3600000, pasS: 30 });
  assert.equal(fine.pasS, 30);
  assert.deepEqual(fine.points[0], [debut / 1000, 30.2, 30, 100, 60, null, null, null, null, -61, 180000]);
  assert.equal(fine.points.length, 61, 'un état par minute, bornes comprises');
  // Sur plus de 26 heures, pas de courbe fine : à la minute au moins.
  assert.equal((await s.serie(ID, { de: debut, a: t, pasS: 5 })).pasS, 60);

  // --- le bilan : des contrôles chiffrés, avec leur verdict ---
  const b = s.bilan(ID);
  assert.equal(b.jours, 3);
  assert.equal(b.verdict, 'à revoir');
  const controle = cle => b.controles.find(x => x.cle === cle);
  assert.equal(controle('redemarrages').valeur, 1);
  assert.equal(controle('redemarrages').ok, false, 'un redémarrage par le chien de garde');
  assert.equal(controle('plantages').ok, false);
  assert.equal(controle('defauts').valeur, 1);
  assert.equal(controle('depassement1').ok, false, '1,8 °C au-dessus de la consigne');
  assert.equal(controle('depassement2').ok, true);
  assert.equal(controle('disponibilite').ok, false, 'deux heures hors ligne sur moins de deux jours');
  assert.equal(controle('memoire').ok, true);
  assert.equal(controle('signal').ok, true);
  assert.equal(controle('journal').valeur, 2, 'une ligne perdue par le socle, une manquante à la réception');
  assert.equal(controle('regulation1').valeur, +(100 * 33 / 53).toFixed(2), 'zone 1 : 33 minutes sur 53 à ±0,5 °C');
  assert.match(controle('regulation1').detail, /^±1 °C : 81,13 %/, 'à ±1 °C : 43 minutes sur 53, en détail');
  assert.equal(controle('regulation1').ok, false, 'moins de 95 % du temps à ±0,5 °C');
  assert.equal(controle('alertes').ok, null, 'une information, pas un verdict');
  assert.deepEqual([controle('jours').valeur, controle('jours').seuil, controle('jours').ok], [3, '3', true], 'chaque jour de la période a des données');
  assert.equal(controle('derive1').ok, true);
  assert.equal(b.zones[0].energieWh, Math.round((30 + 10) / 60 * 20), 'énergie estimée : quarante minutes de chauffe d\'un tapis de 20 W');
  assert.equal(b.systeme.courantA.max, 1.62);
  assert.deepEqual([b.seuils.bande05, b.seuils.depassement], [95, 1], 'les seuils appliqués (ceux du banc de précision) sont rendus avec le bilan');
  assert.equal(b.alertesTotal, b.alertes.length, 'moins de 200 alertes : toutes rendues');
  assert.equal(b.zones[0].depassementMax, 1.8);
  assert.equal(b.zones[1].defauts.length, 1);
  assert.equal(b.redemarrages.length, 1);
  assert.equal(s.bilan('terraAUCUN1').verdict, 'aucune donnée');

  // --- reprise après un redémarrage du serveur : le résumé du jour continue ---
  s.fermer();
  const s2 = new Suivi(d, { maintenant: () => t, compresser: false });
  assert.equal(s2.estSuivi(ID), true);
  t += 60000;
  s2.surTrafic(ID, 'zone1/etat', JSON.stringify({ temp: 26.1, consigne: 26, demande: 0, chauffe: '0', defaut: '0' }), { role: 'appareil' });
  assert.equal(s2.jours(ID).find(x => x.jour === '2026-12-03').zones[0].mesures, 2, 'le compte du jour reprend où il en était');
  assert.equal(s2.vivants.get(ID).uptime, 20, 'la durée de marche connue du socle est reprise : un redémarrage se verra');
  assert.equal(s2.liste()[0].jours, 3);
  assert.equal(s2.direct(ID).etats[0].temp, 26.1);
  assert.equal((await s2.serie(ID, { de: t - 600000, a: t, pasS: 60 })).points.at(-1)[1], 26.1, 'la minute en cours est dans la courbe');

  // --- conservation, arrêt, effacement ---
  s2.retentionJours = 1;
  t = Date.parse('2026-12-04T12:00:00Z');
  assert.ok(s2.purger() >= 2, 'fichiers et résumés au-delà de la conservation');
  assert.equal(fs.existsSync(path.join(d, 'suivi', ID, '2026-12-01.ndjson.gz')), false);
  assert.equal(s2.arreter(ID, { par: 'noe' }), true);
  assert.equal(s2.arreter(ID), false);
  s2.surTrafic(ID, 'zone1/etat', '{"temp":1}', { role: 'appareil' });
  s2.surTrafic(ID, 'suivi', '{"up":30,"zones":[]}', { role: 'appareil' });
  assert.equal(s2.estSuivi(ID), false, 'arrêté par l\'équipe, un socle resté en suivi rapproché ne rentre pas de lui-même');
  assert.equal(new Suivi(d, { maintenant: () => t, compresser: false }).config.arretes[ID] !== undefined, true, 'et l\'arrêt survit au redémarrage du serveur');
  const apres = [];
  for await (const e of s2.lire(ID, { de: t - 1000 })) apres.push(e);
  assert.deepEqual(apres.map(e => e.evenement), ['suivi.fin'], 'après l\'arrêt, plus rien n\'est enregistré');
  assert.equal(s2.supprimer(ID), true);
  assert.equal(fs.existsSync(path.join(d, 'suivi', ID)), false);
  assert.ok(journal.some(m => /entre en suivi complet/.test(m)));
});

test('suivi : plafonds (socles suivis à la fois, octets par jour) et mise en route', async () => {
  const d = dossierTemp();
  const t = Date.parse('2026-12-01T10:00:00Z');
  const journal = [];
  const s = new Suivi(d, { maintenant: () => t, journal: m => journal.push(m), compresser: false, max: 1, maxOctetsJour: 400 });
  s.commencer(ID);
  assert.throws(() => s.commencer('terraAUTRE1'), e => e.plafond === true && /1 socles sont déjà suivis/.test(e.message));
  // Un second socle se met en suivi rapproché : refusé, une ligne au journal, pas une par relevé.
  for (let i = 0; i < 3; i++) s.surTrafic('terraAUTRE1', 'suivi', '{"up":1,"zones":[]}', { role: 'appareil' });
  assert.equal(s.estSuivi('terraAUTRE1'), false);
  assert.equal(journal.filter(m => /terraAUTRE1 se met en suivi rapproché, mais/.test(m)).length, 1);
  // Une application ne peut pas inscrire un socle en publiant à sa place (le broker le lui interdit déjà).
  const libre = new Suivi(dossierTemp(), { maintenant: () => t, compresser: false });
  libre.surTrafic(ID, 'suivi', '{"up":1,"zones":[]}', { role: 'utilisateur', login: 'x' });
  assert.equal(libre.estSuivi(ID), false);
  const sourd = new Suivi(dossierTemp(), { maintenant: () => t, compresser: false, auto: false });
  sourd.surTrafic(ID, 'suivi', '{"up":1,"zones":[]}', { role: 'appareil' });
  assert.equal(sourd.estSuivi(ID), false, 'SUIVI_AUTO=0 : seul le geste de l\'équipe lance un suivi');

  // Mise en route : la montée vers la consigne est une transition, pas un écart
  // de régulation — 90 minutes au plus ; au-delà, la zone n'y arrive pas, et ça compte.
  const monter = (profil, demande = 100) => {
    let tf = t;
    const f = new Suivi(dossierTemp(), { maintenant: () => tf, compresser: false });
    f.commencer(ID);
    for (const [temp, minutes, d = demande] of profil) {
      for (let i = 0; i < minutes; i++) { f.surTrafic(ID, 'zone1/etat', JSON.stringify({ temp, consigne: 30, demande: d, chauffe: '1', defaut: '0' }), { role: 'appareil' }); tf += 60000; }
    }
    return f.jours(ID)[0].zones[0];
  };
  let z = monter([[22, 30], [29.8, 10], [29.9, 1]]);
  assert.deepEqual([z.transitionMs, z.stableMs, z.bande05Ms, z.manqueMax], [30 * 60000, 10 * 60000, 10 * 60000, 0.2], 'trente minutes de montée, puis la tenue');
  z = monter([[22, 120], [30, 1]], 80);
  assert.deepEqual([z.transitionMs, z.stableMs, z.bande1Ms, z.manqueMax], [91 * 60000, 29 * 60000, 0, 8], 'une montée qui n\'aboutit pas finit par compter comme un écart');
  // Tapis à fond tout du long : c'est la puissance qui manque (pièce froide, bac
  // trop grand), compté à part — la régulation n'y peut rien.
  z = monter([[22, 120], [30, 1]]);
  assert.deepEqual([z.transitionMs, z.stableMs, z.puissanceMs, z.puissanceMax], [91 * 60000, 0, 29 * 60000, 8], 'tapis à fond : au compte de la puissance');
  // À fond depuis moins de cinq minutes : encore un écart de régulation.
  z = monter([[22, 92, 90], [22, 4, 100], [22, 1]], 90);
  assert.deepEqual([z.puissanceMs, z.stableMs], [0, 5 * 60000], 'demande pleine depuis moins de cinq minutes : encore un écart de régulation');

  // Le soir : la consigne descend par rampe (32 → 26 en 45 minutes), la zone refroidit
  // seule, plus lentement. Un tapis ne refroidit pas : ce n'est ni un dépassement ni un écart.
  let ts = t;
  const soir = new Suivi(dossierTemp(), { maintenant: () => ts, compresser: false });
  soir.commencer(ID);
  const point = (temp, consigne, chauffe = false) => { soir.surTrafic(ID, 'zone1/etat', JSON.stringify({ temp, consigne, demande: chauffe ? 100 : 0, chauffe: chauffe ? '1' : '0', defaut: '0' }), { role: 'appareil' }); ts += 60000; };
  for (let i = 0; i < 20; i++) point(32.1, 32);
  for (let i = 1; i <= 150; i++) point(+(32.1 - Math.min(5.7, i * 0.038)).toFixed(2), +(32 - Math.min(6, i * 6 / 45)).toFixed(2));
  for (let i = 0; i < 20; i++) point(26.3, 26);
  // Le matin : montée par rampe, la zone suit avec un peu de retard, puis dépasse de 0,7 °C.
  for (let i = 1; i <= 45; i++) point(+(26.3 + i * 0.11).toFixed(2), +(26 + i * 6 / 45).toFixed(2), true);
  for (let i = 0; i < 15; i++) point(32.7, 32);
  for (let i = 0; i < 20; i++) point(32.1, 32);
  // L'après-midi, le soleil : 33,5 °C pour 32, tapis au repos depuis longtemps. Pas un dépassement.
  for (let i = 0; i < 60; i++) point(33.5, 32);
  point(32.2, 32);
  const zr = soir.jours(ID)[0].zones[0];
  assert.deepEqual(zr.consignes.map(c => [c.de, c.a, c.sens, c.atteinte]), [[32, 26, -1, true], [26, 32, 1, true]], 'une descente et une montée, chacune d\'un seul tenant');
  assert.equal(zr.depassementMax, 0.7, 'le dépassement, c\'est après la montée — pas la descente du soir');
  assert.ok(zr.transitionMs > 150 * 60000 && zr.transitionMs < 210 * 60000, `la descente et la montée sont des transitions (${zr.transitionMs / 60000} min)`);
  assert.equal(zr.bande1Ms, zr.stableMs, 'hors transitions, la zone tient à ±1 °C');
  assert.equal(zr.ambianteMs, 60 * 60000, 'une heure au soleil, au compte de la pièce');
  assert.equal(zr.ambianteMax, 1.5);
  const bs = soir.bilan(ID);
  assert.equal(bs.zones[0].montees, 1);
  assert.equal(bs.zones[0].descentes, 1);
  assert.ok(bs.zones[0].descenteMin > 100, 'la durée de la descente est rendue : le temps que met le terrarium à refroidir');
  assert.equal(bs.controles.find(c => c.cle === 'montee1').ok, true);
  assert.equal(bs.controles.find(c => c.cle === 'depassement1').ok, true);
  assert.equal(bs.controles.find(c => c.cle === 'ambiante1').ok, null, 'la chaleur de la pièce est une information, pas un verdict');
  assert.match(bs.controles.find(c => c.cle === 'ambiante1').detail, /jusqu'à \+1,5 °C/);

  // Plafond d'octets : au-delà, compté mais plus gardé.
  for (let i = 0; i < 10; i++) s.surTrafic(ID, 'journal', JSON.stringify({ n: i + 1, m: 'une ligne du journal assez longue pour peser' }), { role: 'appareil' });
  const gardees = fs.readFileSync(path.join(d, 'suivi', ID, '2026-12-01.ndjson'), 'utf8').trim().split('\n').length;
  const r = s.jours(ID)[0];
  assert.ok(gardees < 11 && gardees >= 2);
  assert.equal(r.ecartees, 11 - gardees, 'ce qui dépasse est compté');
  assert.equal(r.journal.lignes, 10, 'et entre quand même dans les statistiques');
  assert.equal(journal.filter(m => /la suite n'est plus gardée/.test(m)).length, 1);
  assert.equal(s.bilan(ID).controles.find(c => c.cle === 'ecartees').ok, false);
});

test('suivi : un socle qui se met en suivi rapproché est suivi d\'office ; routes de la console', async t => {
  const donnees = dossierTemp();
  const serveur = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, pushActif: false, journal: () => {}, suiviCompresser: false });
  t.after(() => serveur.arreter());
  const { port, portMqtt, comptes } = serveur;
  comptes.ajouterAppareil(ID, 'mdp-du-socle-0001');
  comptes.ajouterUtilisateur('lucas', 'mot-de-passe-long-1');
  comptes.attribuerSocle('lucas', ID);
  comptes.ajouterUtilisateur('aide', 'mot-de-passe-long-2');
  comptes.definirSupport('aide', true);
  comptes.ajouterUtilisateur('monteur', 'mot-de-passe-long-3');
  comptes.definirAtelier('monteur', true);
  const session = async login => (await appel(port, 'POST', '/api/session', { login, motDePasse: { lucas: 'mot-de-passe-long-1', aide: 'mot-de-passe-long-2', monteur: 'mot-de-passe-long-3' }[login] })).donnees.jeton;
  const [jLucas, jAide, jMonteur] = [await session('lucas'), await session('aide'), await session('monteur')];
  assert.ok(jLucas && jAide && jMonteur);

  // Personne n'est suivi : la liste est vide, et le socle est inconnu du suivi.
  assert.deepEqual((await appel(port, 'GET', '/api/admin/suivi', undefined, ADMIN)).donnees, { socles: [] });
  assert.equal((await appel(port, 'GET', `/api/admin/suivi/${ID}`, undefined, ADMIN)).status, 404);

  // Le socle se connecte et publie comme d'habitude : rien n'est gardé.
  const socle = mqtt.connect(`mqtt://127.0.0.1:${portMqtt}`, { username: ID, password: 'mdp-du-socle-0001', clientId: 'socle-' + ID, reconnectPeriod: 0,
    will: { topic: `terrarium/${ID}/statut`, payload: 'hors ligne', retain: true } });
  await new Promise(r => socle.once('connect', r));
  socle.subscribe(`terrarium/${ID}/cmd`);
  const publier = (reste, charge, retain = false) => new Promise(r => socle.publish(`terrarium/${ID}/${reste}`, typeof charge === 'string' ? charge : JSON.stringify(charge), { retain, qos: 1 }, r));
  await publier('statut', 'en ligne', true);
  await publier('zone1/etat', { temp: 29.5, consigne: 30, demande: 50, chauffe: '1', defaut: '0' }, true);
  assert.deepEqual(serveur.suivi.liste(), []);

  // Il se met en suivi rapproché (action « suivi », firmware 3.6) : suivi d'office.
  await publier('suivi', { t: Math.round(Date.now() / 1000), up: 60, tapis: 0, zones: [{ temp: 29.6, consigne: 30, demande: 50, chauffe: 1, defaut: '' }, { temp: 26.9, consigne: 27, demande: 0, chauffe: 0, defaut: '' }], rssi: -58, heap: 190000, blocMax: 120000, boucleMs: 12 });
  await attendreQue(() => serveur.suivi.estSuivi(ID));
  await publier('sante', { version: '3.6.0', proto: 4, uptime: 61, rssi: -58, heap: 190000, heapMin: 170000, reset: 'mise sous tension', suivi: { periode: 5, jours: 35, jusqua: 0 } }, true);
  await publier('journal', { n: 1, m: 'Suivi rapproche active' });

  // Une commande de son propriétaire, signée, avec un secret dans ses paramètres.
  const app = mqtt.connect(`mqtt://127.0.0.1:${portMqtt}`, { username: 'lucas', password: 'mot-de-passe-long-1', reconnectPeriod: 0 });
  await new Promise(r => app.once('connect', r));
  const c = JSON.stringify({ req: 'x1', action: 'reseau', ts: 1, ssid: 'Maison', wifiPass: 'SECRET-WIFI-DE-LUCAS' });
  await new Promise(r => app.publish(`terrarium/${ID}/cmd`, JSON.stringify({ c, sig: 'SIGNATURE-A-NE-PAS-GARDER' }), { qos: 1 }, r));
  await attendreQue(() => (serveur.suivi.direct(ID).aujourdhui.commandes.total === 1));
  app.end(true);

  // --- la liste et le direct ---
  let r = await appel(port, 'GET', '/api/admin/suivi', undefined, ADMIN);
  assert.equal(r.donnees.socles.length, 1);
  assert.deepEqual([r.donnees.socles[0].id, r.donnees.socles[0].source, r.donnees.socles[0].releve, r.donnees.socles[0].periode], [ID, 'socle', true, 5]);
  r = await appel(port, 'GET', `/api/admin/suivi/${ID}`, undefined, jAide);
  assert.equal(r.status, 200, 'le support lit le suivi');
  assert.equal(r.donnees.presence, 'en ligne');
  assert.equal(r.donnees.releve.zones[0].temp, 29.6);
  assert.equal(r.donnees.sante.version, '3.6.0');
  assert.equal(r.donnees.aujourdhui.messages.suivi, 1);

  // --- les entrées, filtrées ; aucune trace du secret ni de la signature ---
  r = await appel(port, 'GET', `/api/admin/suivi/${ID}/entrees?de=-10m`, undefined, ADMIN);
  const types = r.donnees.entrees.map(e => e.type === 'socle' ? e.sujet : e.type === 'commande' ? 'cmd' : e.evenement);
  assert.deepEqual(types, ['suivi.debut', 'suivi', 'sante', 'journal', 'cmd']);
  assert.ok(!r.texte.includes('SECRET-WIFI-DE-LUCAS') && !r.texte.includes('SIGNATURE-A-NE-PAS-GARDER'));
  assert.equal(r.donnees.entrees[4].v.ssid, 'Maison');
  assert.equal(r.donnees.entrees[4].de, 'lucas');
  r = await appel(port, 'GET', `/api/admin/suivi/${ID}/entrees?sujet=journal,sante&limite=1`, undefined, ADMIN);
  assert.deepEqual(r.donnees.entrees.map(e => e.sujet), ['journal'], 'les plus récentes d\'abord retenues');
  r = await appel(port, 'GET', `/api/admin/suivi/${ID}/entrees?type=commande`, undefined, ADMIN);
  assert.equal(r.donnees.entrees.length, 1);

  // --- série, jours, bilan ---
  r = await appel(port, 'GET', `/api/admin/suivi/${ID}/serie?de=-1h&pas=60`, undefined, ADMIN);
  assert.equal(r.donnees.points.length, 1);
  assert.equal(r.donnees.points[0][1], 29.6);
  r = await appel(port, 'GET', `/api/admin/suivi/${ID}/jours`, undefined, ADMIN);
  assert.equal(r.donnees.jours.length, 1);
  r = await appel(port, 'GET', `/api/admin/suivi/${ID}/bilan`, undefined, ADMIN);
  assert.equal(r.donnees.socle, ID);
  assert.ok(r.donnees.controles.length >= 15);

  // --- l'export : un seul document JSON, tout ce qui a été gardé, avec le bilan ---
  r = await appel(port, 'GET', `/api/admin/suivi/${ID}/export`, undefined, ADMIN);
  assert.equal(r.status, 200);
  assert.match(r.entetes.get('content-disposition'), /attachment; filename="suivi-terraSUIVI1-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.json"/);
  assert.equal(r.donnees.format, FORMAT);
  assert.equal(r.donnees.nombre, 5);
  assert.equal(r.donnees.entrees.length, 5);
  assert.equal(r.donnees.bilan.socle, ID);
  assert.ok(!r.texte.includes('SECRET-WIFI-DE-LUCAS'));
  assert.equal(r.donnees.jours.length, 1, 'les statistiques par jour accompagnent les entrées');
  assert.equal(r.donnees.jours[0].reprise, undefined);
  assert.equal(r.entetes.get('content-encoding'), 'gzip', 'compressé en route');
  r = await appel(port, 'GET', `/api/admin/suivi/${ID}/export?format=ndjson&de=-1h`, undefined, ADMIN);
  assert.equal(r.texte.trim().split('\n').length, 5, 'une entrée par ligne');
  assert.equal(JSON.parse(r.texte.split('\n')[1]).sujet, 'suivi');
  // Export allégé : sans les relevés rapprochés (le gros du volume).
  r = await appel(port, 'GET', `/api/admin/suivi/${ID}/export?sauf=suivi`, undefined, ADMIN);
  assert.equal(r.donnees.nombre, 4);
  assert.deepEqual(r.donnees.filtre, { sujets: null, types: null, sauf: ['suivi'] });
  // Sans compression quand le client ne la demande pas.
  const brutR = await fetch(`http://127.0.0.1:${port}/api/admin/suivi/${ID}/export`, { headers: { Authorization: `Bearer ${ADMIN}`, 'Accept-Encoding': 'identity' } });
  assert.equal(brutR.headers.get('content-encoding'), null);
  assert.equal((await brutR.json()).nombre, 5);

  // --- le flux : l'état, puis chaque entrée dès qu'elle est gardée ---
  const flux = await fetch(`http://127.0.0.1:${port}/api/admin/suivi/${ID}/flux`, { headers: { Authorization: `Bearer ${ADMIN}` } });
  assert.match(flux.headers.get('content-type'), /text\/event-stream/);
  const lecteur = flux.body.getReader();
  let recu = '';
  const lireJusqua = async motif => { while (!motif.test(recu)) { const { value, done } = await lecteur.read(); if (done) break; recu += Buffer.from(value).toString(); } };
  await lireJusqua(/event: direct\ndata: .*\n\n/);
  await publier('zone1/etat', { temp: 29.9, consigne: 30, demande: 40, chauffe: '1', defaut: '0' }, true);
  await lireJusqua(/"sujet":"zone1\/etat"/);
  assert.match(recu, /"temp":29\.9/);
  await lecteur.cancel();

  // --- la liaison vue par le broker : connexion et déconnexion du socle ---
  socle.end(true);
  await attendreQue(() => serveur.suivi.direct(ID).presence === 'hors ligne');
  r = await appel(port, 'GET', `/api/admin/suivi/${ID}/entrees?type=serveur`, undefined, ADMIN);
  assert.ok(r.donnees.entrees.some(e => e.evenement === 'deconnexion'));

  // --- droits : l'équipe seulement ; effacer, les administrateurs seulement ---
  assert.equal((await appel(port, 'GET', `/api/admin/suivi/${ID}`, undefined, jLucas)).status, 403, 'un client, même propriétaire, ne lit pas le suivi par la console');
  assert.equal((await appel(port, 'GET', '/api/admin/suivi', undefined, jMonteur)).status, 403, 'le rôle atelier non plus');
  assert.equal((await appel(port, 'GET', '/api/admin/suivi')).status, 403);
  assert.equal((await appel(port, 'GET', '/api/admin/suivi/pas-un-socle', undefined, ADMIN)).status, 404);
  assert.equal((await appel(port, 'DELETE', `/api/admin/suivi/${ID}?donnees=1`, undefined, jAide)).status, 403, 'le support n\'efface pas');
  r = await appel(port, 'DELETE', `/api/admin/suivi/${ID}`, undefined, jAide);
  assert.deepEqual(r.donnees, { ok: true }, 'le support arrête un suivi');
  assert.equal((await appel(port, 'GET', `/api/admin/suivi/${ID}/bilan`, undefined, jAide)).status, 200, 'arrêté, ce qui a été gardé reste lisible');
  r = await appel(port, 'POST', `/api/admin/suivi/${ID}`, { note: 'reprise' }, jAide);
  assert.deepEqual([r.donnees.source, r.donnees.par, r.donnees.note], ['console', 'aide', 'reprise']);
  r = await appel(port, 'DELETE', `/api/admin/suivi/${ID}?donnees=1`, undefined, ADMIN);
  assert.deepEqual(r.donnees, { ok: true, efface: true });
  assert.equal(fs.existsSync(path.join(donnees, 'suivi', ID)), false);

  // Chaque geste de l'équipe est au journal d'audit, sans rien de secret.
  const actions = serveur.audit.lire({ limite: 50 }).map(e => e.action);
  for (const a of ['suivi.export', 'suivi.fin', 'suivi.debut', 'suivi.effacement']) assert.ok(actions.includes(a), `${a} au journal d'audit`);
  await attendre(20);
});
