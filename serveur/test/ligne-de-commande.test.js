'use strict';
/* Ligne de commande du serveur (node serveur.js …) et sa configuration par
   variables d'environnement : chaque commande, ses erreurs, le fichier .env,
   le démarrage et l'arrêt propre (SIGTERM).
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { configuration, demarrerServeur } = require('../serveur');
const { Audit } = require('../lib/audit');

const SERVEUR = path.join(__dirname, '..', 'serveur.js');
const dossierTemp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-cli-'));
// Un environnement sans les variables du poste qui lance les tests.
function envPropre(extra) {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (/^(PORT|PORT_MQTT|DONNEES|PREFIXE|ADMIN_JETON|AMONT_|SERVIR_APP|ORIGINES|SMTP_URL|SMTP_CA|COURRIEL_|RP_|PUSH|FICHIER_ENV|DELAI_HORS_LIGNE_MIN|RETENTION_JOURS|SUIVI_)/.test(k)) delete e[k];
  return { ...e, FICHIER_ENV: path.join(os.tmpdir(), 'aucun-fichier-env'), ...extra };
}

test('ligne de commande : comptes, rôles, appareils, journal, aide, erreurs', () => {
  const d = dossierTemp();
  const cli = (...args) => spawnSync(process.execPath, [SERVEUR, ...args], { env: envPropre({ DONNEES: d }), encoding: 'utf8' });
  let r = cli('utilisateur', 'ajouter', 'noe', 'mot-de-passe-noe', '--admin');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Utilisateur noe créé \(administrateur\)/);
  r = cli('utilisateur', 'ajouter', 'lucas', 'mot-de-passe-lucas');
  assert.match(r.stdout, /Utilisateur lucas créé\.\n/);
  r = cli('utilisateur', 'ajouter', 'lucas', 'autre-mot-de-passe');
  assert.equal(r.status, 1, 'un login déjà pris');
  assert.match(r.stderr, /^Erreur :/);
  assert.equal(cli('utilisateur', 'mot-de-passe', 'lucas', 'nouveau-mot-de-passe').status, 0);
  for (const role of ['admin', 'support', 'atelier']) {
    r = cli('utilisateur', role, 'lucas', 'peut-etre');
    assert.equal(r.status, 2, `${role} : oui ou non`);
    assert.match(r.stderr, new RegExp(`utilisateur ${role} <login> oui\\|non`));
    assert.match(cli('utilisateur', role, 'lucas', 'oui').stdout, /lucas : (administrateur|rôle support|rôle atelier)/);
    assert.match(cli('utilisateur', role, 'lucas', 'non').stdout, /lucas : plus /);
  }
  const audit = new Audit(d);
  assert.equal(audit.lire({ filtre: e => e.qui === 'ligne de commande' }).length, 6, 'chaque rôle donné ou retiré est au journal');
  r = cli('audit', 'verifier');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Journal d'audit intègre : 6 ligne\(s\), du .* au .*\. Tête : [0-9a-f]{64}/);
  r = cli('appareil', 'ajouter', 'terraA1B2C3');
  assert.match(r.stdout, /Appareil terraA1B2C3 créé\.[\s\S]*mqtt <hôte de ce serveur> 1883 terraA1B2C3 \S+/);
  assert.match(cli('attribuer', 'noe', 'terraA1B2C3').stdout, /terraA1B2C3 rattaché à noe/);
  const resume = JSON.parse(cli('comptes').stdout);
  assert.ok(resume.utilisateurs || resume.comptes || Object.keys(resume).length, 'le résumé des comptes, en JSON');
  assert.match(cli('appareil', 'retirer', 'terraA1B2C3').stdout, /Appareil retiré\./);
  assert.match(cli('appareil', 'retirer', 'terraA1B2C3').stdout, /Appareil inconnu\./);
  assert.match(cli('cle-vapid').stdout, /^[A-Za-z0-9_-]{80,}\n$/);
  for (const a of ['aide', '--help', '-h']) assert.match(cli(a).stdout, /Ligne de commande :/);
  r = cli('n-importe-quoi');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Commande inconnue : n-importe-quoi/);
  // Une ligne du journal modifiée : la vérification le dit et échoue.
  const f = path.join(d, 'audit', fs.readdirSync(path.join(d, 'audit'))[0]);
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('"compte.admin"', '"compte.autre"'));
  r = cli('audit', 'verifier');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^RUPTURE : .* \(.*\.ndjson, ligne \d+\)/);
});

test('ligne de commande : sans commande, le serveur démarre (fichier .env lu) et s\'arrête sur SIGTERM', async () => {
  const d = dossierTemp();
  const env = path.join(d, 'essai.env');
  const port = 40000 + Math.floor(Math.random() * 20000);
  fs.writeFileSync(env, `# commentaire\nPORT=${port}\nPORT_MQTT="0"\nDONNEES='${d}'\nPUSH=0\nSUIVI_AUTO=0\nligne sans égal\n`);
  const p = spawn(process.execPath, [SERVEUR], { env: envPropre({ FICHIER_ENV: env, PREFIXE: 'essai' }) });
  let sortie = '';
  p.stdout.on('data', x => { sortie += x; });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`pas démarré : ${sortie}`)), 15000);
    p.stdout.on('data', () => { if (/HTTP \d+/.test(sortie)) { clearTimeout(t); res(); } });
  });
  assert.match(sortie, new RegExp(`HTTP ${port} `), 'le port du fichier .env');
  const infos = await (await fetch(`http://127.0.0.1:${port}/api/infos`)).json();
  assert.equal(infos.serveur, 'terrariums');
  p.kill('SIGTERM');
  const code = await new Promise(res => p.on('exit', res));
  assert.equal(code, 0, 'arrêt propre');
});

test('configuration : chaque variable d\'environnement, et ses valeurs par défaut', () => {
  const avant = { ...process.env };
  const remettre = () => { for (const k of Object.keys(process.env)) if (!(k in avant)) delete process.env[k]; Object.assign(process.env, avant); };
  try {
    for (const k of Object.keys(process.env)) if (/^(PORT|PORT_MQTT|DONNEES|PREFIXE|ADMIN_JETON|AMONT_|SERVIR_APP|ORIGINES|SMTP_URL|SMTP_CA|COURRIEL_|RP_|PUSH|DELAI_HORS_LIGNE_MIN|RETENTION_JOURS|SUIVI_|RAPATRIEMENT|CONTACT_VAPID)/.test(k)) delete process.env[k];
    let o = configuration();
    assert.deepEqual([o.port, o.portMqtt, o.prefixe, o.adminJeton, o.amont, o.app, o.origines, o.retentionJours, o.suiviJours, o.suiviAuto, o.rapatriement, o.pushActif, o.delaiHorsLigneMin, o.rpId, o.rpNom, o.courriel],
      [8080, 1883, 'terrarium', null, null, null, '*', 400, 400, true, true, true, 5, null, 'Terrariums', null]);
    assert.ok(o.donnees.endsWith(path.join('serveur', 'donnees')));
    Object.assign(process.env, { PORT: '9000', PORT_MQTT: 'off', DONNEES: '/tmp/x', PREFIXE: 'p', ADMIN_JETON: 'j', AMONT_URL: 'mqtts://amont.exemple.fr', AMONT_UTILISATEUR: 'u', AMONT_MOT_DE_PASSE: 'm',
      SERVIR_APP: '1', ORIGINES: 'https://appli.exemple.fr, https://autre.exemple.fr,', RETENTION_JOURS: '30', SUIVI_JOURS: '60', SUIVI_AUTO: '0', RAPATRIEMENT: '0', PUSH: '0',
      DELAI_HORS_LIGNE_MIN: '-3', RP_NOM: 'Socles', COURRIEL_JOURNAL: '1', CONTACT_VAPID: 'mailto:noe@exemple.fr' });
    o = configuration({ prefixe: 'surcharge' });
    assert.deepEqual([o.port, o.portMqtt, o.donnees, o.prefixe, o.adminJeton, o.amont, o.origines, o.retentionJours, o.suiviJours, o.suiviAuto, o.rapatriement, o.pushActif, o.delaiHorsLigneMin, o.rpId, o.rpNom, o.courriel, o.contactVapid],
      [9000, null, '/tmp/x', 'surcharge', 'j', { url: 'mqtts://amont.exemple.fr', utilisateur: 'u', motDePasse: 'm' }, ['https://appli.exemple.fr', 'https://autre.exemple.fr'], 30, 60, false, false, false, 0, 'appli.exemple.fr', 'Socles', 'journal', 'mailto:noe@exemple.fr']);
    assert.ok(o.app.endsWith(path.join(path.sep, 'app')));
    const ca = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-ca-')), 'ca.pem');
    fs.writeFileSync(ca, '-----BEGIN CERTIFICATE-----\nessai\n-----END CERTIFICATE-----\n');
    Object.assign(process.env, { PORT_MQTT: '1884', ORIGINES: 'pas une adresse', RP_ID: '', SMTP_URL: 'smtps://u:m@smtp.exemple.fr', COURRIEL_DE: 'Terrariums <x@exemple.fr>', SMTP_CA: ca });
    o = configuration();
    assert.equal(o.portMqtt, 1884);
    assert.equal(o.rpId, null, 'une origine illisible ne donne pas de domaine');
    assert.equal(typeof o.courriel.envoyer, 'function', 'SMTP_URL : un vrai client');
    assert.match(o.courriel.ca, /BEGIN CERTIFICATE/, 'SMTP_CA : l\'autorité du relais lue');
    delete process.env.SMTP_CA;
    assert.equal(configuration().courriel.ca, null);
    process.env.RP_ID = 'exemple.fr';
    assert.equal(configuration().rpId, 'exemple.fr');
    const lignes = [];
    const log = console.log;
    console.log = m => lignes.push(m);
    try { configuration().journal('bonjour'); } finally { console.log = log; }
    assert.match(lignes[0], /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \| bonjour$/);
  } finally { remettre(); }
});

test('développement (COURRIEL_JOURNAL=1) : l\'e-mail part au journal, code de connexion compris', async t => {
  const donnees = dossierTemp();
  const journal = [];
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, journal: m => journal.push(m), pushActif: false, courriel: 'journal' });
  t.after(async () => { await s.arreter(); fs.rmSync(donnees, { recursive: true, force: true }); });
  const r = await fetch(`http://127.0.0.1:${s.port}/api/compte/code`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'noe@exemple.fr' }) });
  assert.equal(r.status, 200);
  assert.ok(journal.some(m => /^e-mail \(COURRIEL_JOURNAL=1\) à noe@exemple\.fr : Votre code de connexion : \d{6}$/.test(m)), journal.join('\n'));
});

test('ligne de commande : sans fichier .env désigné, port MQTT coupé, journal d\'audit vide', () => {
  const d = dossierTemp();
  const env = envPropre({ DONNEES: d, PORT_MQTT: 'off' });
  delete env.FICHIER_ENV;
  // Sans FICHIER_ENV : le .env à côté du serveur (absent ici) ; l'aide s'affiche quand même.
  assert.equal(spawnSync(process.execPath, [SERVEUR, 'aide'], { env, encoding: 'utf8' }).status, 0);
  const cli = (...args) => spawnSync(process.execPath, [SERVEUR, ...args], { env: envPropre({ DONNEES: d, PORT_MQTT: 'off' }), encoding: 'utf8' });
  let r = cli('audit', 'verifier');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^Journal d'audit intègre : 0 ligne\(s\)\. Tête : 0{64}\n$/);
  r = cli('appareil', 'ajouter', 'terraCLI0FF');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /mqtt <hôte de ce serveur> 1883 terraCLI0FF /, 'sans port MQTT réglé : le port habituel');
});
