#!/usr/bin/env node
/* =============================================================================
   Console d'administration du serveur, de bout en bout, dans un vrai Chromium.
   -----------------------------------------------------------------------------
   Le serveur Terrariums tourne avec un socle factice (compte d'appareil, MQTT :
   statut, santé, deux zones dont une en défaut, quelques mesures), deux
   comptes, un rapport de diagnostic. La console est ouverte sous sa vraie
   politique de sécurité (aucune violation tolérée) : connexion par jeton,
   tableau de bord, socles (filtres, fiche, courbe, rattachement), données
   personnelles masquées puis montrées, comptes (création avec mot de passe
   tiré, droits, réinitialisation, export, effacement avec confirmation
   tapée), comptes d'appareil, rapports, journal (chaîne, filtre, export),
   suivi complet d'un socle (direct, courbes, bilan, fil, export JSON sans
   secret, arrêt, effacement), déconnexion ; puis connexion par compte administrateur (mot de passe, code
   par e-mail) et refus d'un compte ordinaire. Enfin axe-core sur chaque écran
   et dialogue, en clair et en sombre, et la largeur d'un téléphone.

     npm install --no-save playwright axe-core && npx playwright install chromium
     node test-console.js
   ============================================================================= */

/* global document, window, sessionStorage, axe */
const fs = require('fs');
const os = require('os');
const path = require('path');
const mqtt = require('mqtt');
const { demarrerServeur } = require('../serveur/serveur');
let chromium, AXE = null;
try { ({ chromium } = require('playwright')); }
catch (e) { console.error('Playwright est nécessaire : npm install --no-save playwright && npx playwright install chromium'); process.exit(2); }
try { AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'); } catch (e) { /* axe absent : l'accessibilité est sautée, signalé plus bas */ }

let reussites = 0, echecs = 0;
const v = (q, c, d = '') => { console.log(`   ${c ? '[ OK ]' : '[ECHEC]'} ${q.padEnd(62)} ${String(d).slice(0, 70)}`); c ? reussites++ : echecs++; };
const titre = t => console.log(`\n== ${t}`);
const attendre = ms => new Promise(r => setTimeout(r, ms));
const JETON = 'admin-console-test';

(async () => {
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-console-'));
  const boite = [];
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: JETON, journal: () => {}, pushActif: false,
    courriel: { envoyer: async m => { boite.push(m); } } });
  const base = `http://localhost:${s.port}`;
  const api = async (methode, chemin, corps, jeton = JETON) => {
    const r = await fetch(base + chemin, { method: methode, headers: { 'Content-Type': 'application/json', ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}) }, body: corps === undefined ? undefined : (typeof corps === 'string' ? corps : JSON.stringify(corps)) });
    return r.json().catch(() => null);
  };

  // --- le décor : un socle qui publie, des comptes, un rapport ---
  const app = await api('POST', '/api/admin/appareils', { id: 'terraA1B2C3' });
  await api('POST', '/api/admin/utilisateurs', { login: 'noe@exemple.fr', motDePasse: 'mot-de-passe-noe' });
  await api('POST', '/api/admin/utilisateurs', { login: 'chef', motDePasse: 'mot-de-passe-chef', admin: true });
  await api('POST', '/api/admin/socles/terraA1B2C3/proprietaires', { login: 'noe@exemple.fr' });
  s.comptes.obtenirParEmail('equipe@exemple.fr');
  s.comptes.definirAdmin('equipe@exemple.fr', true);
  // Deux heures d'historique, un point toutes les cinq minutes, écrites comme
  // le serveur les écrit (centièmes de degré) : la fiche doit tracer la courbe.
  const maintenant = Math.floor(Date.now() / 1000);
  fs.mkdirSync(path.join(s.historique.dossier, 'terraA1B2C3'), { recursive: true });
  for (let i = 24; i >= 1; i--) {
    const e = maintenant - i * 300;
    fs.appendFileSync(path.join(s.historique.dossier, 'terraA1B2C3', new Date(e * 1000).toISOString().slice(0, 10) + '.ndjson'),
      JSON.stringify([e, Math.round(3000 + 60 * Math.sin(i / 3)), 3100, Math.round(2500 + 40 * Math.cos(i / 3)), 2600]) + '\n');
  }
  const socle = mqtt.connect(`mqtt://127.0.0.1:${s.portMqtt}`, { username: 'terraA1B2C3', password: app.motDePasse, clientId: 'socle-console' });
  await new Promise((res, rej) => { socle.on('connect', res); socle.on('error', rej); });
  socle.publish('terrarium/terraA1B2C3/statut', 'en ligne', { retain: true });
  socle.publish('terrarium/terraA1B2C3/sante', JSON.stringify({ proto: 4, version: '3.5.0', uptime: 93784, rssi: -61, heap: 171000, heapMin: 142000,
    reset: 'mise sous tension', ip: '192.168.1.42', hote: 'terraA1B2C3.local', webProtege: true, signatureOta: false }), { retain: true });
  for (let i = 0; i < 6; i++) {
    socle.publish('terrarium/terraA1B2C3/zone1/etat', JSON.stringify({ temp: 30 + i / 10, consigne: 31, defaut: '0', defaut_libelle: 'OK', demande: 40, chauffe: '1' }));
    socle.publish('terrarium/terraA1B2C3/zone2/etat', JSON.stringify({ temp: 25 + i / 5, consigne: 26, defaut: i === 5 ? '1' : '0', defaut_libelle: i === 5 ? 'sonde absente' : 'OK', demande: 0, chauffe: '0' }));
    await attendre(80);
  }
  const sessionNoe = await api('POST', '/api/session', { login: 'noe@exemple.fr', motDePasse: 'mot-de-passe-noe' }, null);
  await api('POST', '/api/rapports', 'Rapport de diagnostic\nSocle terraA1B2C3 : sonde de la zone 2 absente\n', sessionNoe.jeton);

  const navigateur = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const ctx = await navigateur.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-FR', acceptDownloads: true });
  await ctx.addInitScript(() => {
    window.__violations = [];
    document.addEventListener('securitypolicyviolation', e => window.__violations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const page = await ctx.newPage();
  const erreurs = [];
  page.on('pageerror', e => erreurs.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) erreurs.push(m.text()); });
  const visible = sel => page.isVisible(sel);
  const texte = sel => page.textContent(sel);
  const attendreTexte = (sel, re, delai = 5000) => page.waitForFunction(([x, src]) => { const el = document.querySelector(x); return el && new RegExp(src).test(el.textContent); }, [sel, re.source], { timeout: delai }).then(() => true, () => false);
  const confirmerDialogue = async (reference) => {
    await page.waitForSelector('#confirmer[open]', { timeout: 3000 });
    if (reference) await page.fill('#confirmer-saisie', reference);
    await page.click('#confirmer-ok');
    await page.waitForSelector('#confirmer:not([open])', { timeout: 3000 }).catch(() => {});
  };
  const lireSecret = async () => {
    await page.waitForSelector('#secret[open]', { timeout: 4000 });
    const t = await texte('#secret-valeur');
    await page.click('[data-action="fermer-secret"]');
    await page.waitForSelector('#secret:not([open])', { timeout: 3000 }).catch(() => {});
    return t;
  };

  try {
    titre('Connexion par jeton');
    await page.goto(base + '/console/');
    v('la page s\'ouvre sur la connexion, mode compte', await visible('#form-compte') && !(await visible('#espace')));
    v('la clé d\'accès est proposée (navigateur compatible)', await visible('#btn-cle'));
    await page.click('[data-mode="jeton"]');
    await page.fill('#c-jeton', 'pas-le-bon');
    await page.click('#form-jeton [type="submit"]');
    v('un jeton faux est refusé', await attendreTexte('#connexion-erreur', /Jeton refusé/));
    await page.fill('#c-jeton', JETON);
    await page.click('#form-jeton [type="submit"]');
    await page.waitForSelector('#espace:not([hidden])', { timeout: 5000 }).catch(() => {});
    v('le bon jeton ouvre la console', await visible('#espace') && !(await visible('#connexion')));
    v('l\'en-tête nomme l\'identité', (await texte('#etat-serveur')).includes('Jeton d\'administration'));
    const stockage = await page.evaluate(() => [sessionStorage.getItem('terrarium.console.session'), window.localStorage.length]);
    v('le jeton vit dans sessionStorage, rien dans localStorage', !!stockage[0] && stockage[0].includes(JETON) && stockage[1] === 0);

    titre('Tableau de bord');
    await attendreTexte('#tuiles', /socles en ligne/);
    const tuiles = await texte('#tuiles');
    v('socles en ligne : 1 / 1', /1 \/ 1\s*socles en ligne/.test(tuiles), tuiles.slice(0, 60));
    v('un socle en défaut, compté', /1\s*en défaut/.test(tuiles));
    v('« À regarder » cite le défaut de la zone 2', /terraA1B2C3.*sonde absente/.test(await texte('#a-regarder')));
    v('le serveur : version, clients MQTT, e-mail', /Version/.test(await texte('#infos-serveur')) && /Connexion par e-mail\s*active/.test(await texte('#infos-serveur')));
    v('le firmware de la flotte', /3\.5\.0\s*1 socle/.test(await texte('#versions')));
    await page.reload();
    await page.waitForSelector('#espace:not([hidden])', { timeout: 5000 }).catch(() => {});
    v('rechargée, la page garde la session (même onglet)', await visible('#espace'));
    v('le disque des données, au tableau', /Disque des données\s*[\d,\s]+ [MG]o libres sur/.test(await texte('#infos-serveur')), (await texte('#infos-serveur')).replace(/\s+/g, ' ').slice(-80));
    v('la flotte au fil du temps : dit quand les courbes viendront', /une photo de la flotte par heure/i.test(await texte('#flotte-courbes')));
    await page.fill('#r-q', 'absente');
    await page.click('#form-recherche [type="submit"]');
    await attendreTexte('#resume-recherche', /ligne\(s\) dans 1 socle/);
    v('chercher dans tout l\'historique : le défaut de la zone 2, avec son socle', /terraA1B2C3/.test(await texte('#resultats-recherche')) && /sonde absente/.test(await texte('#resultats-recherche')),
      await texte('#resume-recherche'));
    await page.reload();
    await page.waitForSelector('#espace:not([hidden])', { timeout: 5000 }).catch(() => {});
    await attendreTexte('#resume-recherche', /ligne\(s\) dans 1 socle/);
    v('rechargée, la recherche est gardée et refaite', await page.inputValue('#r-q') === 'absente' && /terraA1B2C3/.test(await texte('#resultats-recherche')));
    await page.fill('#r-q', '');
    await page.click('#form-recherche [type="submit"]');

    titre('Socles');
    await page.click('[data-onglet="socles"]');
    await page.waitForSelector('#corps-socles tr', { timeout: 5000 }).catch(() => {});
    const ligne = await texte('#corps-socles');
    v('la ligne du socle : en ligne, défaut, firmware, signal', /terraA1B2C3/.test(ligne) && /en ligne/.test(ligne) && /défaut/.test(ligne) && /3\.5\.0 · p4/.test(ligne) && /-61 dBm/.test(ligne));
    v('les zones : température et consigne, défaut en clair', /30,5° \/ 31,0°/.test(ligne) && /sonde absente/.test(ligne), ligne.replace(/\s+/g, ' ').slice(0, 70));
    v('le propriétaire est masqué par défaut', ligne.includes('no…@exemple.fr') && !ligne.includes('noe@exemple.fr'));
    await page.click('#btn-donnees');
    v('« Afficher les données personnelles » : l\'adresse entière', (await texte('#corps-socles')).includes('noe@exemple.fr') && await page.getAttribute('#btn-donnees', 'aria-pressed') === 'true');
    await page.click('#btn-donnees');
    v('et masquées de nouveau', !(await texte('#corps-socles')).includes('noe@exemple.fr'));
    await page.click('[data-filtres="socles"] [data-filtre="orphelin"]');
    v('filtre « Sans propriétaire » : aucun, message', (await page.$$('#corps-socles tr')).length === 0 && await visible('#socles-vide'));
    await page.click('[data-filtres="socles"] [data-filtre="defaut"]');
    v('filtre « En défaut » : le socle', (await page.$$('#corps-socles tr')).length === 1);
    await page.click('[data-filtres="socles"] [data-filtre="tous"]');
    await page.fill('#f-socles', 'noe@');
    v('la recherche trouve aussi par propriétaire', (await page.$$('#corps-socles tr')).length === 1);
    await page.fill('#f-socles', 'zzz');
    v('et ne garde rien d\'étranger', (await page.$$('#corps-socles tr')).length === 0);
    await page.fill('#f-socles', '');

    titre('Fiche d\'un socle');
    await page.click('#corps-socles button[data-socle="terraA1B2C3"]');
    await page.waitForSelector('#fiche[open]', { timeout: 4000 }).catch(() => {});
    await attendreTexte('#fiche-corps', /Propriétaires/);
    const fiche = await texte('#fiche-corps');
    v('la fiche s\'ouvre : santé publiée', /3\.5\.0/.test(fiche) && /1 j 2 h/.test(fiche) && /192\.168\.1\.42/.test(fiche) && /protégée/.test(fiche), fiche.replace(/\s+/g, ' ').slice(0, 70));
    v('les zones, la seconde en défaut', /Zone 1.*30,5° pour 31,0°/.test(fiche) && /sonde absente/.test(fiche));
    await page.waitForSelector('#fiche-corps svg.courbe-socle polyline', { timeout: 5000 }).catch(() => {});
    v('l\'historique est tracé : deux zones, deux consignes, axes, trou d\'avant les mesures', (await page.$$('#fiche-corps svg.courbe-socle polyline')).length === 4
      && (await page.$$('#fiche-corps svg.courbe-socle text.axe')).length >= 10 && (await page.$$('#fiche-corps svg.courbe-socle rect.trou')).length >= 1,
      `${(await page.$$('#fiche-corps svg.courbe-socle polyline')).length} ligne(s)`);
    // Survol au clavier : la courbe prend le focus, les flèches lisent les points.
    await page.focus('#fiche-corps .zone-graphe');
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    const bulle = await texte('#fiche-corps .bulle-graphe');
    if (process.env.CAPTURE_GRAPHE) await page.locator('#fiche-corps .graphe-socle').screenshot({ path: process.env.CAPTURE_GRAPHE });
    v('au clavier : l\'heure et les valeurs exactes du point lu', /Zone 1 \d\d,\d° pour 31,0°/.test(bulle) && /Zone 2/.test(bulle) && /\d\d:\d\d/.test(bulle), bulle.replace(/\s+/g, ' ').slice(0, 80));
    await page.keyboard.press('Escape');
    v('Échap cache la bulle', !(await page.isVisible('#fiche-corps .bulle-graphe')));
    await page.click('#fiche-corps [data-periode-socle="6h"]');
    await page.waitForFunction(() => /6 h/.test(document.querySelector('#fiche-corps [aria-pressed="true"][data-periode-socle]').textContent)
      && document.querySelectorAll('#fiche-corps svg.courbe-socle polyline').length === 4, null, { timeout: 4000 }).catch(() => {});
    v('la période se choisit (6 h)', await page.getAttribute('#fiche-corps [data-periode-socle="6h"]', 'aria-pressed') === 'true'
      && /point\(s\), un par minute/.test(await texte('#fiche-corps .resume-graphe')));
    await page.selectOption('#gs-cmp', 'socle');
    await page.fill('#gs-cmp-socle', 'terraA1B2C3');
    await page.click('#fiche-corps [data-form="graphe-comparer"] [type="submit"]');
    await page.waitForSelector('#fiche-corps svg.courbe-socle polyline.cmp1', { timeout: 5000 }).catch(() => {});
    v('comparer avec un autre socle : ses courbes en pointillés, à la légende', (await page.$$('#fiche-corps svg.courbe-socle polyline.cmp1')).length >= 1
      && /terraA1B2C3, même période/.test(await texte('#fiche-corps .legende-suivi')));
    await page.selectOption('#gs-cmp', '');
    await page.click('#fiche-corps [data-form="graphe-comparer"] [type="submit"]');
    await page.waitForFunction(() => !document.querySelector('#fiche-corps svg.courbe-socle polyline.cmp1'), null, { timeout: 5000 }).catch(() => {});
    v('et sans comparaison', !(await page.$('#fiche-corps svg.courbe-socle polyline.cmp1')) && !(await page.$('#fiche-corps .legende-suivi .l-cmp')));
    await page.click('#fiche-corps [data-action="graphe-rejouer"]');
    await page.waitForSelector('#fiche-corps .bulle-graphe:not([hidden])', { timeout: 4000 }).catch(() => {});
    v('« Rejouer la période » : le curseur avance, la bulle dit l\'instant', await page.isVisible('#fiche-corps .bulle-graphe')
      && await page.getAttribute('#fiche-corps [data-action="graphe-rejouer"]', 'aria-pressed') === 'true');
    await page.click('#fiche-corps [data-action="graphe-rejouer"]');
    v('et s\'arrête', /Rejouer la période/.test(await texte('#fiche-corps [data-action="graphe-rejouer"]')));
    const [csv] = await Promise.all([page.waitForEvent('download', { timeout: 6000 }).catch(() => null), page.click('#fiche-corps [data-action="graphe-export"][data-format="csv"]')]);
    const contenuCsv = csv ? fs.readFileSync(await csv.path(), 'utf8') : '';
    v('CSV de la période à la minute, pour un tableur', /^\ufeffepoch;date \(heure de Paris\);zone 1 \(°C\)/.test(contenuCsv) && contenuCsv.trim().split('\r\n').length >= 20 && /;30,\d\d;31,00;/.test(contenuCsv),
      csv ? csv.suggestedFilename() : 'aucun');
    v('le schéma du câblage : tapis 1 en chauffe, la zone 2 en cause',
      (await page.$$('#fiche-corps svg.schema-cablage .sch-chauffe')).length === 1 && (await page.$$('#fiche-corps svg.schema-cablage .sch-ko')).length === 2
        && /Tapis 1 .*: chauffe, demande 40 %/.test(fiche) && /Sonde de la zone 2 .*en cause \(sonde absente\)/.test(fiche));
    if (process.env.CAPTURE_SCHEMA) await page.locator('#fiche-corps .schema').screenshot({ path: process.env.CAPTURE_SCHEMA });
    v('le compte d\'appareil est décrit', /Créé le/.test(fiche));
    await page.click('#fiche-corps [data-action="detacher"]');
    await confirmerDialogue();
    await attendreTexte('#fiche-corps', /Aucun : le socle n'est rattaché/);
    v('« Détacher » après confirmation', s.comptes.utilisateur('noe@exemple.fr').socles.length === 0);
    await page.fill('#rattacher-login', 'noe@exemple.fr');
    await page.click('[data-form="rattacher"] [type="submit"]');
    await attendreTexte('#fiche-corps', /compte à mot de passe/);
    v('« Rattacher » à un compte', s.comptes.utilisateur('noe@exemple.fr').socles.includes('terraA1B2C3'));
    await attendreTexte('#fiche-corps .chrono', /Socle rattaché[\s\S]*Socle détaché/);
    v('la chronologie du socle montre les deux gestes, le plus récent d\'abord', /Socle rattaché[\s\S]*Socle détaché/.test(await texte('#fiche-corps .chrono')));

    titre('Chronologie du socle');
    await attendreTexte('#fiche-corps .chrono .resume-chrono', /ligne\(s\) sur/);
    const chrono = await texte('#fiche-corps .chrono');
    v('la chronologie : le socle et l\'équipe, du plus récent au plus ancien', /Socle rattaché/.test(chrono) && /Défaut|Revenu en ligne|Redémarrage/.test(chrono), chrono.replace(/\s+/g, ' ').slice(0, 90));
    v('chaque ligne se déplie en JSON', (await page.$$('#fiche-corps .chrono details.json-ligne')).length >= 2);
    if (process.env.CAPTURE_CHRONO) {
      await page.click('#fiche-corps .chrono details.json-ligne summary');
      await page.locator('#fiche-corps .chrono').screenshot({ path: process.env.CAPTURE_CHRONO });
    }
    await page.click('#fiche-corps [data-source-chrono="support"]');
    await page.waitForFunction(() => { const l = [...document.querySelectorAll('#fiche-corps .chrono .frise li')]; return l.length > 0 && l.every(x => x.dataset.source === 'support'); }, null, { timeout: 4000 }).catch(() => {});
    v('filtre « Support » : seulement les gestes de l\'équipe', await page.getAttribute('#fiche-corps [data-source-chrono="support"]', 'aria-pressed') === 'true'
      && (await page.$$eval('#fiche-corps .chrono .frise li', l => l.length > 0 && l.every(x => x.getAttribute('data-source') === 'support'))));
    await page.click('#fiche-corps [data-source-chrono="tout"]');
    await page.fill('#chrono-q', 'détaché');
    await page.click('#fiche-corps [data-form="chrono-chercher"] [type="submit"]');
    await attendreTexte('#fiche-corps .chrono .resume-chrono', /avec « détaché »/);
    v('la recherche, sans accents ni majuscules', /^1 ligne\(s\) sur 1/.test(await texte('#fiche-corps .chrono .resume-chrono')) && /Socle détaché/.test(await texte('#fiche-corps .chrono .frise')),
      await texte('#fiche-corps .chrono .resume-chrono'));
    const [nd] = await Promise.all([page.waitForEvent('download', { timeout: 6000 }).catch(() => null), page.click('#fiche-corps [data-action="chrono-export"]')]);
    const lignesNd = nd ? fs.readFileSync(await nd.path(), 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
    v('export NDJSON de la chronologie, filtre compris', lignesNd.length === 1 && lignesNd[0].type === 'socle.detacher' && /^chronologie-terraA1B2C3-.*\.ndjson$/.test(nd.suggestedFilename()),
      nd ? `${nd.suggestedFilename()} : ${lignesNd.length} ligne(s)` : 'aucun');
    await page.fill('#chrono-q', '');
    await page.click('#fiche-corps [data-form="chrono-chercher"] [type="submit"]');
    const [tout] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), page.click('#fiche-corps [data-action="tout-exporter"]')]);
    const parties = tout ? fs.readFileSync(await tout.path(), 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
    v('« Tout exporter » : fiche, chronologie, minutes, sans secret', parties.length > 3 && parties[0].partie === 'entete' && parties.some(p => p.partie === 'minute')
      && parties.some(p => p.partie === 'chronologie') && !JSON.stringify(parties).includes('noe@exemple.fr'), tout ? `${tout.suggestedFilename()} : ${parties.length} ligne(s)` : 'aucun');
    await page.click('[data-action="fermer-fiche"]');
    v('la fiche se ferme', !(await page.isVisible('#fiche')));

    titre('Fiche : l\'atelier, le lien direct, l\'impression');
    s.atelier.ecrireSocle('terraA1B2C3', { etat: 'actif', etape: 3, journal: [{ t: Date.now() - 60000, texte: 'Sondes posées et collées', par: 'noe' }] }, 0, 'atelier:noe');
    s.atelier.alertes.lien = 'https://appli.exemple.fr/atelier.html';
    await page.evaluate(() => { window.location.hash = '#socle=terraA1B2C3'; });
    await page.waitForSelector('#fiche[open]', { timeout: 4000 }).catch(() => {});
    await attendreTexte('#fiche-corps', /en montage/);
    const ficheAtelier = await texte('#fiche-corps');
    v('« #socle=… » ouvre la fiche ; l\'atelier y est résumé', /3 — essai de chauffe/.test(ficheAtelier) && /Sondes posées et collées/.test(ficheAtelier)
      && await page.getAttribute('#fiche-corps a[href$="atelier.html#terraA1B2C3"]', 'target') === '_blank', ficheAtelier.replace(/\s+/g, ' ').slice(0, 80));
    await page.evaluate(() => document.body.classList.add('impression'));
    await page.emulateMedia({ media: 'print' });
    v('imprimée : la fiche seule, avec son en-tête, sans boutons', !(await page.isVisible('#tuiles')) && await page.isVisible('#fiche-corps .entete-impression')
      && !(await page.isVisible('#fiche-corps [data-action="imprimer-fiche"]')) && await page.isVisible('#fiche-corps .graphe-socle'));
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => { document.body.classList.remove('impression'); window.history.replaceState(null, '', window.location.pathname); });
    await page.click('[data-action="fermer-fiche"]');

    titre('Comptes');
    await page.click('[data-onglet="comptes"]');
    await page.waitForSelector('#corps-comptes tr', { timeout: 5000 }).catch(() => {});
    const comptes = await texte('#corps-comptes');
    v('les comptes, masqués, avec leur type', comptes.includes('no…@exemple.fr') && comptes.includes('ch…') && /mot de passe/.test(comptes) && /e-mail/.test(comptes));
    await page.click('[data-filtres="comptes"] [data-filtre="admins"]');
    v('filtre « Administrateurs » : chef et l\'équipe', (await page.$$('#corps-comptes tr')).length === 2);
    await page.click('[data-filtres="comptes"] [data-filtre="tous"]');
    await page.click('#v-comptes .barre [data-action="nouveau-compte"]');
    v('« Créer un compte » ouvre le formulaire', await visible('#form-nouveau-compte') && await page.getAttribute('#v-comptes .barre [data-action="nouveau-compte"]', 'aria-expanded') === 'true');
    await page.fill('#n-login', 'client@exemple.fr');
    await page.click('#form-nouveau-compte [type="submit"]');
    const mdp = await lireSecret();
    v('mot de passe tiré, montré une fois', /^[A-Za-z0-9]{16}$/.test(mdp.trim()), mdp.trim().length + ' caractères');
    v('puis effacé de la page', (await texte('#secret-valeur')) === '');
    await page.waitForFunction(() => document.querySelector('#corps-comptes').textContent.includes('cl…@exemple.fr'), null, { timeout: 4000 }).catch(() => {});
    v('le compte apparaît', (await texte('#corps-comptes')).includes('cl…@exemple.fr'));
    v('il se connecte avec ce mot de passe', !!(await api('POST', '/api/session', { login: 'client@exemple.fr', motDePasse: mdp.trim() }, null)).jeton);

    await page.click('#corps-comptes button[data-compte="client@exemple.fr"]');
    await page.waitForSelector('#fiche[open]', { timeout: 4000 }).catch(() => {});
    await attendreTexte('#fiche-corps', /Actions/);
    v('la fiche du compte : sessions, référence au journal', /sessions ouvertes/.test(await texte('#fiche-corps')) && /#[0-9a-f]{10}/.test(await texte('#fiche-corps')));
    await page.click('#fiche-corps [data-action="basculer-admin"]');
    await confirmerDialogue();
    await attendreTexte('#fiche-corps', /administrateur/);
    v('« Donner les droits d\'administration »', s.comptes.utilisateur('client@exemple.fr').admin === true);
    await page.click('#fiche-corps [data-action="reinitialiser"]');
    await confirmerDialogue();
    const mdp2 = await lireSecret();
    v('« Réinitialiser le mot de passe » : un nouveau, l\'ancien tombe', /^[A-Za-z0-9]{16}$/.test(mdp2.trim()) && mdp2.trim() !== mdp.trim()
      && !(await api('POST', '/api/session', { login: 'client@exemple.fr', motDePasse: mdp.trim() }, null)).jeton);
    const [telechargement] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('#fiche-corps [data-action="exporter-compte"]')]);
    let exportOk = false;
    if (telechargement) { try { const d = JSON.parse(fs.readFileSync(await telechargement.path(), 'utf8')); exportOk = d.compte.identifiant === 'client@exemple.fr' && Array.isArray(d.journal); } catch (e) { /* faux */ } }
    v('« Exporter ses données » : un fichier JSON', exportOk);
    await page.click('#fiche-corps [data-action="supprimer-compte"]');
    await page.waitForSelector('#confirmer[open]', { timeout: 3000 });
    const desactive1 = await page.isDisabled('#confirmer-ok');
    await page.fill('#confirmer-saisie', 'client');
    const desactive2 = await page.isDisabled('#confirmer-ok');
    await page.fill('#confirmer-saisie', 'client@exemple.fr');
    const active = !(await page.isDisabled('#confirmer-ok'));
    v('effacer : la référence est à taper en entier', desactive1 && desactive2 && active);
    await page.click('#confirmer-ok');
    await page.waitForSelector('#fiche:not([open])', { timeout: 4000 }).catch(() => {});
    await page.waitForFunction(() => !document.querySelector('#corps-comptes').textContent.includes('cl…@exemple.fr'), null, { timeout: 4000 }).catch(() => {});
    v('le compte est effacé, la fiche fermée', s.comptes.utilisateur('client@exemple.fr') === null && !(await page.isVisible('#fiche')));

    titre('Comptes d\'appareil');
    await page.click('[data-onglet="appareils"]');
    await page.waitForSelector('#corps-appareils tr', { timeout: 5000 }).catch(() => {});
    v('le compte d\'appareil du socle', /terraA1B2C3/.test(await texte('#corps-appareils')) && /en ligne/.test(await texte('#corps-appareils')));
    await page.click('#v-appareils .barre [data-action="nouvel-appareil"]');
    await page.fill('#n-appareil', 'pas-un-id');
    await page.click('#form-nouvel-appareil [type="submit"]');
    v('un identifiant mal formé est refusé', await attendreTexte('#message', /terra suivi de 6/));
    await page.fill('#n-appareil', 'terraD4E5F6');
    await page.click('#form-nouvel-appareil [type="submit"]');
    const secretApp = await lireSecret();
    v('le mot de passe et la commande de la console du socle', new RegExp(`mqtt localhost ${s.portMqtt} terraD4E5F6 \\S{8,}`).test(secretApp), secretApp.split('\n').pop());
    await page.waitForSelector('#corps-appareils [data-id="terraD4E5F6"]', { timeout: 4000 }).catch(() => {});
    await page.click('#corps-appareils [data-action="retirer-appareil"][data-id="terraD4E5F6"]');
    await confirmerDialogue('terraD4E5F6');
    await page.waitForFunction(() => !document.querySelector('#corps-appareils').textContent.includes('terraD4E5F6'), null, { timeout: 4000 }).catch(() => {});
    v('« Retirer », référence tapée', s.comptes.appareil('terraD4E5F6') === null);

    titre('Rapports');
    await page.click('[data-onglet="rapports"]');
    await page.waitForSelector('#corps-rapports tr', { timeout: 5000 }).catch(() => {});
    v('le rapport reçu, son compte masqué', (await page.$$('#corps-rapports tr')).length === 1 && (await texte('#corps-rapports')).includes('no…'));
    await page.click('#corps-rapports [data-action="lire-rapport"]');
    await page.waitForSelector('#lecture[open]', { timeout: 4000 }).catch(() => {});
    v('« Lire » : le texte, tel quel', /sonde de la zone 2 absente/.test(await texte('#lecture-texte')));
    await page.click('[data-action="supprimer-lecture"]');
    await confirmerDialogue();
    await page.waitForFunction(() => document.querySelectorAll('#corps-rapports tr').length === 0, null, { timeout: 4000 }).catch(() => {});
    v('« Supprimer »', (await page.$$('#corps-rapports tr')).length === 0 && await visible('#rapports-vide'));

    titre('Journal');
    await page.click('[data-onglet="journal"]');
    await attendreTexte('#etat-chaine', /Chaîne intègre/);
    v('la chaîne est vérifiée', /Chaîne intègre : \d+ lignes/.test(await texte('#etat-chaine')), await texte('#etat-chaine'));
    const journal = await texte('#liste-journal');
    v('chaque geste y est', ['Compte créé', 'Droits d\'administration', 'Mot de passe réinitialisé', 'Données du compte exportées', 'Compte effacé',
      'Compte d\'appareil créé', 'Compte d\'appareil retiré', 'Rapport lu', 'Rapport supprimé', 'Socle détaché'].every(x => journal.includes(x)));
    v('le titulaire et l\'exploitant sont distingués', /par titulaire/.test(journal) && /par jeton d'administration/.test(journal));
    await page.fill('#f-journal', 'terraA1B2C3');
    await page.waitForFunction(() => [...document.querySelectorAll('#liste-journal li')].every(li => li.textContent.includes('terraA1B2C3')), null, { timeout: 4000 }).catch(() => {});
    v('filtré par socle', (await page.$$('#liste-journal li')).length > 0 && (await page.$$eval('#liste-journal li', l => l.every(li => li.textContent.includes('terraA1B2C3')))));
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('[data-action="exporter-journal"]')]);
    let lignesExport = 0;
    if (dl) lignesExport = fs.readFileSync(await dl.path(), 'utf8').trim().split('\n').filter(Boolean).length;
    v('« Exporter » : le journal filtré en NDJSON', lignesExport > 0, `${lignesExport} ligne(s)`);
    await page.fill('#f-journal', '');

    titre('Suivi complet d\'un socle');
    await page.click('[data-onglet="suivi"]');
    await page.waitForSelector('#suivi-vide:not([hidden])', { timeout: 5000 }).catch(() => {});
    v('la rubrique s\'ouvre : aucun socle suivi', /Aucun socle suivi/.test(await texte('#suivi-vide')) && await visible('#suivi-vide') && !(await visible('#suivi-detail')));
    await page.click('#v-suivi .barre [data-action="suivi-nouveau"]');
    await page.fill('#sv-socle', 'pas un socle');
    await page.click('#form-suivi [type="submit"]');
    v('un identifiant mal formé est refusé avant d\'appeler le serveur', await attendreTexte('#message', /Identifiant attendu/));
    await page.click('#form-suivi [data-action="suivi-nouveau"]');
    // Depuis la fiche du socle : « Suivre ce socle ».
    await page.click('[data-onglet="socles"]');
    await page.waitForSelector('#corps-socles button[data-socle="terraA1B2C3"]', { timeout: 5000 }).catch(() => {});
    await page.click('#corps-socles button[data-socle="terraA1B2C3"]');
    await page.waitForSelector('#fiche-corps [data-action="suivi-commencer"]', { timeout: 5000 }).catch(() => {});
    await page.click('#fiche-corps [data-action="suivi-commencer"]');
    await page.waitForSelector('#suivi-detail:not([hidden]) #sv-titre', { timeout: 5000 }).catch(() => {});
    v('« Suivre ce socle », depuis sa fiche, ouvre son suivi', await visible('#suivi-detail') && /terraA1B2C3/.test(await texte('#sv-titre')) && !(await visible('#fiche')));
    v('la liste le montre', /terraA1B2C3/.test(await texte('#corps-suivi')) && !(await visible('#suivi-vide')));
    v('le direct se branche', await attendreTexte('#sv-tete', /direct(?! coupé)/));
    v('sans relevé rapproché, la console dit comment l\'obtenir', /n'envoie pas de relevé rapproché/.test(await texte('#sv-conseil')) && /suivi 5 35/.test(await texte('#sv-conseil')));
    // Le socle passe en suivi rapproché : santé, relevés, journal, alerte.
    const publierSuivi = (reste, charge, retain = false) => new Promise(r => socle.publish(`terrarium/terraA1B2C3/${reste}`, typeof charge === 'string' ? charge : JSON.stringify(charge), { retain, qos: 1 }, r));
    await publierSuivi('sante', { proto: 4, version: '3.6.0', uptime: 93800, rssi: -61, heap: 171000, heapMin: 142000, blocMax: 98000, reset: 'mise sous tension',
      cpt: { wifiReco: 1, mqttReco: 2, wifiCoupeS: 30, mqttCoupeS: 35, sondes: [0, 4], boucleMaxMs: 14, journalPerdu: 0 }, epoch: Math.floor(Date.now() / 1000),
      suivi: { periode: 5, jours: 35, jusqua: Math.floor(Date.now() / 1000) + 35 * 86400 } }, true);
    for (let i = 0; i < 4; i++) {
      await publierSuivi('suivi', { t: Math.floor(Date.now() / 1000), up: 93800 + i, tapis: 0, zones: [
        { temp: 29.81 + i * 0.02, brute: 29.5, consigne: 30, demande: 62, charge: 60, chauffe: 1, defaut: '', integrale: 0.118, biais: 0.31 },
        { temp: 25.9, brute: 25.7, consigne: 26, demande: 0, charge: 0, chauffe: 0, defaut: '', integrale: 0, biais: 0.2 }],
        rssi: -59, heap: 170500, blocMax: 98000, boucleMs: 11 });
      await attendre(1100);
    }
    v('un relevé arrive : les valeurs du moment, au centième', await attendreTexte('#sv-zones', /29,87 °C/), (await texte('#sv-zones')).slice(0, 60));
    v('avec ce que seul le relevé donne : mesure brute, intégrale, biais', /mesure brute/.test(await texte('#sv-zones')) && /0,118/.test(await texte('#sv-zones')));
    v('l\'état du socle : signal, mémoire, boucle, reconnexions', /-59 dBm/.test(await texte('#sv-systeme')) && /11 ms/.test(await texte('#sv-systeme')) && /1 · 2/.test(await texte('#sv-systeme')));
    v('la console sait que le relevé rapproché est actif', await attendreTexte('#sv-conseil', /relevé complet toutes les 5 s/));
    v('la courbe se trace en direct', await page.waitForSelector('#sv-courbe svg polyline.z1', { timeout: 5000 }).then(() => true, () => false)
      && /Températures de/.test(await page.getAttribute('#sv-courbe svg', 'aria-label')));
    await publierSuivi('journal', { n: 1, m: 'Essai du fil en direct' });
    await publierSuivi('alerte', { type: 'defaut', zone: 2, texte: 'Zone 2 : SONDE, chauffe coupee' });
    v('une ligne du journal du socle paraît dans le fil', await attendreTexte('#sv-fil', /Essai du fil en direct/));
    v('une alerte aussi, marquée', await attendreTexte('#sv-fil', /SONDE, chauffe coupee/) && (await page.$$('#sv-fil li[data-ton="ko"]')).length === 1);
    // Une commande du propriétaire, avec un secret dans ses paramètres.
    const appli = mqtt.connect(`mqtt://127.0.0.1:${s.portMqtt}`, { username: 'noe@exemple.fr', password: 'mot-de-passe-noe', reconnectPeriod: 0 });
    await new Promise((res, rej) => { appli.on('connect', res); appli.on('error', rej); });
    const commande = JSON.stringify({ req: 'c1', action: 'reseau', ts: Math.floor(Date.now() / 1000), ssid: 'Maison', wifiPass: 'SECRET-DU-WIFI' });
    await new Promise(r => appli.publish('terrarium/terraA1B2C3/cmd', JSON.stringify({ c: commande, sig: 'SIGNATURE-A-TAIRE' }), { qos: 1 }, r));
    appli.end(true);
    v('une commande paraît : qui (masqué), quoi, sans son secret', await attendreTexte('#sv-fil', /commande de no…@exemple\.fr \(signée\) : reseau/) && !/SECRET-DU-WIFI|SIGNATURE-A-TAIRE/.test(await texte('#sv-fil')),
      (await texte('#sv-fil')).slice(0, 90));
    v('les relevés ne noient pas le fil des événements', !/relevé :/.test(await texte('#sv-fil')));
    await page.click('[data-fil-suivi="mesures"]');
    v('le filtre « Mesures » les montre', await attendreTexte('#sv-fil', /relevé : z1 29,8/));
    await page.click('[data-fil-suivi="evenements"]');
    await page.click('[data-periode-suivi="24h"]');
    v('la période des courbes se choisit', await page.waitForFunction(() => document.querySelector('[data-periode-suivi="24h"]').getAttribute('aria-pressed') === 'true', null, { timeout: 3000 }).then(() => true, () => false));
    await page.click('[data-periode-suivi="1h"]');
    v('le compte du jour : tenue par zone, liaison, messages', /Zone 1/.test(await texte('#sv-jour')) && /messages gardés/.test(await texte('#sv-jour')));
    await page.click('[data-bilan-suivi="24h"]');
    v('le bilan : un verdict et ses contrôles chiffrés', await attendreTexte('#sv-bilan', /Verdict : /) && (await page.$$('#sv-bilan .bilan-suivi tbody tr')).length >= 15,
      `${(await page.$$('#sv-bilan .bilan-suivi tbody tr')).length} contrôles`);
    // Export : tout, en JSON, sans secret.
    const [dlSuivi] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), page.click('[data-action="suivi-exporter"]')]);
    let exportSuivi = null, brutSuivi = '';
    if (dlSuivi) { brutSuivi = fs.readFileSync(await dlSuivi.path(), 'utf8'); try { exportSuivi = JSON.parse(brutSuivi); } catch (e) { /* vérifié dessous */ } }
    v('« Télécharger » : un document JSON, nommé d\'après le socle', !!exportSuivi && /^suivi-terraA1B2C3-.*\.json$/.test(dlSuivi.suggestedFilename()), dlSuivi ? dlSuivi.suggestedFilename() : 'pas de téléchargement');
    v('avec chaque entrée gardée, les statistiques par jour et le bilan', !!exportSuivi && exportSuivi.format === 'terrarium-suivi/1' && exportSuivi.nombre === exportSuivi.entrees.length
      && exportSuivi.entrees.some(e => e.sujet === 'suivi') && exportSuivi.entrees.some(e => e.type === 'commande') && exportSuivi.jours.length === 1 && Array.isArray(exportSuivi.bilan.controles),
      exportSuivi ? `${exportSuivi.nombre} entrées` : '');
    v('et aucun secret', !!brutSuivi && !/SECRET-DU-WIFI|SIGNATURE-A-TAIRE/.test(brutSuivi) && /"wifiPass":"«masqué»"/.test(brutSuivi));
    await page.check('#sv-ex-leger');
    await page.selectOption('#sv-ex-format', 'ndjson');
    const [dlLeger] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), page.click('[data-action="suivi-exporter"]')]);
    const lignesLeger = dlLeger ? fs.readFileSync(await dlLeger.path(), 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
    v('export allégé en NDJSON : sans les relevés rapprochés', lignesLeger.length > 0 && !lignesLeger.some(e => e.sujet === 'suivi') && /\.ndjson$/.test(dlLeger.suggestedFilename()), `${lignesLeger.length} ligne(s)`);
    const [dlBilan] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('[data-action="suivi-bilan-json"]')]);
    v('« Le bilan seul » se télécharge aussi', !!dlBilan && JSON.parse(fs.readFileSync(await dlBilan.path(), 'utf8')).socle === 'terraA1B2C3');
    // Le tableau de bord le compte ; la fiche du socle y renvoie.
    await page.click('[data-onglet="tableau"]');
    v('le tableau de bord compte le socle suivi', await attendreTexte('#tuiles', /1\s*socle en suivi complet/));
    await page.click('#tuiles [data-aller="suivi"]');
    v('et sa tuile ramène au suivi, direct rebranché', await page.waitForSelector('#suivi-detail:not([hidden])', { timeout: 4000 }).then(() => true, () => false) && await attendreTexte('#sv-tete', /direct(?! coupé)/));
    // Arrêter, reprendre, effacer.
    await page.click('#sv-gestion [data-action="suivi-arreter"]');
    await confirmerDialogue();
    v('« Arrêter » : plus rien n\'est gardé, le passé reste lisible', await attendreTexte('#corps-suivi', /suivi arrêté/) && await attendreTexte('#sv-conseil', /Ce suivi est arrêté/));
    await publierSuivi('journal', { n: 2, m: 'Ligne apres arret' });
    await attendre(300);
    v('arrêté, le serveur ne garde plus rien', !/Ligne apres arret/.test(JSON.stringify(await api('GET', '/api/admin/suivi/terraA1B2C3/entrees?de=-5m&sujet=journal'))));
    await page.click('#sv-gestion [data-action="suivi-reprendre"]');
    v('« Reprendre »', await attendreTexte('#corps-suivi', /en ligne|pas encore vu/) && !/suivi arrêté/.test(await texte('#corps-suivi')));
    await page.click('#sv-gestion [data-action="suivi-effacer"]');
    await page.waitForSelector('#confirmer[open]', { timeout: 3000 });
    v('« Effacer » demande de taper l\'identifiant', await page.isDisabled('#confirmer-ok'));
    await confirmerDialogue('terraA1B2C3');
    await page.waitForSelector('#suivi-vide:not([hidden])', { timeout: 5000 }).catch(() => {});
    v('effacé : la liste est vide, la page du socle fermée', await visible('#suivi-vide') && !(await visible('#suivi-detail')));
    v('et rien ne reste sur le disque', !fs.existsSync(path.join(donnees, 'suivi', 'terraA1B2C3')));
    const actionsSuivi = (await api('GET', '/api/admin/audit?limite=40')).entrees.map(e => e.action);
    v('chaque geste est au journal d\'audit', ['suivi.debut', 'suivi.export', 'suivi.fin', 'suivi.effacement'].every(a => actionsSuivi.includes(a)), actionsSuivi.filter(a => /^suivi/.test(a)).join(' '));

    titre('Déconnexion, puis comptes administrateurs');
    await page.click('#btn-sortir');
    v('« Se déconnecter » : retour à la connexion, session oubliée', await visible('#connexion') && !(await visible('#espace'))
      && await page.evaluate(() => sessionStorage.getItem('terrarium.console.session')) === null && (await texte('#corps-socles')) === '');
    await page.fill('#c-login', 'noe@exemple.fr');
    await page.fill('#c-mdp', 'mot-de-passe-noe');
    await page.click('#form-compte [type="submit"]');
    v('un compte ordinaire est refusé', await attendreTexte('#connexion-erreur', /n'a pas accès à la console/));
    await page.fill('#c-login', 'chef');
    await page.fill('#c-mdp', 'mot-de-passe-chef');
    await page.click('#form-compte [type="submit"]');
    await page.waitForSelector('#espace:not([hidden])', { timeout: 5000 }).catch(() => {});
    v('un compte administrateur (mot de passe) entre', await visible('#espace') && (await texte('#etat-serveur')).includes('ch…'));
    await page.click('#btn-sortir');
    await page.fill('#c-login', 'equipe@exemple.fr');
    await page.fill('#c-mdp', '');
    await page.click('#form-compte [type="submit"]');
    await page.waitForSelector('#form-code:not([hidden])', { timeout: 5000 }).catch(() => {});
    const code = (() => { const m = boite.filter(x => x.a === 'equipe@exemple.fr').pop(); return m ? /(\d{6})/.exec(m.sujet)[1] : ''; })();
    v('compte par e-mail : un code part', await visible('#form-code') && /^\d{6}$/.test(code));
    await page.fill('#c-code', code);
    await page.click('#form-code [type="submit"]');
    await page.waitForSelector('#espace:not([hidden])', { timeout: 5000 }).catch(() => {});
    v('et le code ouvre la console', await visible('#espace'));
    await page.click('#btn-sortir');

    titre('Rôle support');
    await api('POST', '/api/admin/utilisateurs', { login: 'agent', motDePasse: 'mot-de-passe-agent' });
    await api('POST', '/api/admin/utilisateurs/agent/support', { support: true });
    await page.fill('#c-login', 'agent');
    await page.fill('#c-mdp', 'mot-de-passe-agent');
    await page.click('#form-compte [type="submit"]');
    await page.waitForSelector('#espace:not([hidden])', { timeout: 5000 }).catch(() => {});
    v('un compte « support » entre', await visible('#espace'));
    v('sans les rubriques Comptes ni Appareils', await visible('[data-onglet="support"]') && !(await visible('[data-onglet="comptes"]')) && !(await visible('[data-onglet="appareils"]')));
    await attendreTexte('#tuiles', /demandes ouvertes/);
    v('ni la tuile des comptes', !/comptes \(/.test(await texte('#tuiles')));
    await page.click('[data-onglet="socles"]');
    await page.waitForSelector('#corps-socles button[data-socle="terraA1B2C3"]', { timeout: 5000 }).catch(() => {});
    await page.click('#corps-socles button[data-socle="terraA1B2C3"]');
    await attendreTexte('#fiche-corps', /Chronologie/);
    const ficheSupport = await texte('#fiche-corps');
    v('la fiche d\'un socle, sans rattacher ni compte d\'appareil', !(await page.$('#fiche-corps [data-form="rattacher"]')) && !/Compte d'appareil \(MQTT\)/.test(ficheSupport) && /Accès support/.test(ficheSupport),
      `${!!(await page.$('#fiche-corps [data-form="rattacher"]'))} ${/Compte d'appareil/.test(ficheSupport)} ${/Accès support/.test(ficheSupport)}`);
    await page.click('[data-action="fermer-fiche"]');
    await api('POST', '/api/admin/suivi/terraA1B2C3', { note: 'prototype' });
    await page.click('[data-onglet="suivi"]');
    await page.waitForSelector('#corps-suivi [data-suivi="terraA1B2C3"]', { timeout: 5000 }).catch(() => {});
    await page.click('#corps-suivi [data-suivi="terraA1B2C3"]');
    await page.waitForSelector('#sv-gestion [data-action="suivi-arreter"]', { timeout: 5000 }).catch(() => {});
    v('le support lit le suivi et peut l\'arrêter, pas l\'effacer', await visible('#sv-gestion [data-action="suivi-arreter"]') && !(await page.$('#sv-gestion [data-action="suivi-effacer"]')));
    const refus = await page.evaluate(async () => (await fetch('/api/admin/utilisateurs', { headers: { Authorization: 'Bearer ' + JSON.parse(sessionStorage.getItem('terrarium.console.session')).jeton } })).status);
    v('l\'API refuse aussi (403), la session reste', refus === 403 && await visible('#espace'));
    await page.click('#btn-sortir');

    titre('Rôle atelier');
    await api('POST', '/api/admin/utilisateurs', { login: 'monteur', motDePasse: 'mot-de-passe-monteur' });
    const ra = await api('POST', '/api/admin/utilisateurs/monteur/atelier', { atelier: true });
    v('le rôle atelier se donne par la console', ra.atelier === true);
    await page.fill('#c-login', 'monteur');
    await page.fill('#c-mdp', 'mot-de-passe-monteur');
    await page.click('#form-compte [type="submit"]');
    v('un compte « atelier » n\'entre pas dans la console, et sait pourquoi', await attendreTexte('#connexion-erreur', /rôle atelier n'ouvre que la page Atelier/) && !(await visible('#espace')));

    const violations = await page.evaluate(() => window.__violations);
    v('aucune violation de la politique de sécurité', violations.length === 0, violations.join(' ; '));
    v('aucune erreur dans la page', erreurs.length === 0, erreurs.join(' | '));

    titre('Accessibilité (axe-core) et petite largeur');
    if (!AXE) v('axe-core installé (npm install --no-save axe-core)', false);
    else {
      for (const [nom, viewport, colorScheme] of [['bureau-clair', { width: 1280, height: 900 }, 'light'], ['telephone-sombre', { width: 390, height: 844 }, 'dark']]) {
        const c2 = await navigateur.newContext({ viewport, colorScheme, locale: 'fr-FR', bypassCSP: true });
        const p2 = await c2.newPage();
        const analyser = async ecran => {
          await p2.addScriptTag({ content: AXE }).catch(() => {});
          const r = await p2.evaluate(async () => {
            const res = await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] });
            return res.violations.map(x => ({ id: x.id, impact: x.impact, nb: x.nodes.length, cible: x.nodes[0] && x.nodes[0].target.join(' ') }));
          });
          const graves = r.filter(x => x.impact === 'serious' || x.impact === 'critical');
          v(`axe ${nom} / ${ecran}`, graves.length === 0, r.length ? r.map(x => `${x.id} (${x.impact}, ${x.nb}×, ${x.cible})`).join(' ; ') : 'aucune violation');
        };
        await p2.goto(base + '/console/');
        await p2.waitForSelector('#form-compte:not([hidden])');
        await analyser('connexion');
        await p2.click('[data-mode="jeton"]');
        await p2.fill('#c-jeton', JETON);
        await p2.click('#form-jeton [type="submit"]');
        await p2.waitForSelector('#espace:not([hidden])');
        await p2.waitForFunction(() => /socles en ligne/.test(document.querySelector('#tuiles').textContent));
        await analyser('tableau de bord');
        if (viewport.width < 500) {
          const debord = await p2.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
          v('390 px : la page ne déborde pas (les tableaux défilent seuls)', debord <= 0, `${debord} px`);
        }
        for (const o of ['socles', 'comptes', 'appareils', 'rapports', 'journal']) {
          await p2.click(`[data-onglet="${o}"]`);
          await p2.waitForTimeout(400);
          await analyser(o);
        }
        await p2.click('[data-onglet="suivi"]');
        await p2.waitForSelector('#corps-suivi [data-suivi="terraA1B2C3"]');
        await p2.click('#corps-suivi [data-suivi="terraA1B2C3"]');
        await p2.waitForSelector('#sv-bilan .bilan-suivi');
        await p2.waitForTimeout(400);
        await analyser('suivi d\'un socle');
        if (viewport.width < 500) {
          const debordSuivi = await p2.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
          v('390 px : le suivi ne déborde pas (courbe et tableaux défilent seuls)', debordSuivi <= 0, `${debordSuivi} px`);
        }
        await p2.click('[data-onglet="socles"]');
        await p2.waitForSelector('#corps-socles button[data-socle]');
        await p2.click('#corps-socles button[data-socle="terraA1B2C3"]');
        await p2.waitForSelector('#fiche[open] .courbe-socle');
        await p2.waitForTimeout(250);
        await analyser('fiche du socle');
        await p2.click('#fiche-corps [data-action="detacher"]');
        await p2.waitForSelector('#confirmer[open]');
        await p2.waitForTimeout(250);
        await analyser('confirmation');
        await p2.click('[data-action="annuler-confirmation"]');
        await p2.click('[data-action="fermer-fiche"]');
        await p2.click('[data-onglet="comptes"]');
        await p2.waitForSelector('#corps-comptes button[data-compte="noe@exemple.fr"]');
        await p2.click('#corps-comptes button[data-compte="noe@exemple.fr"]');
        await p2.waitForSelector('#fiche[open] [data-action="supprimer-compte"]');
        await p2.waitForTimeout(250);
        await analyser('fiche du compte');
        await p2.click('[data-action="fermer-fiche"]');
        await p2.click('[data-onglet="appareils"]');
        await p2.click('#v-appareils .barre [data-action="nouvel-appareil"]');
        await p2.fill('#n-appareil', nom === 'bureau-clair' ? 'terraAAAAA1' : 'terraAAAAA2');
        await p2.click('#form-nouvel-appareil [type="submit"]');
        await p2.waitForSelector('#secret[open]');
        await p2.waitForTimeout(250);
        await analyser('mot de passe montré une fois');
        await p2.click('[data-action="fermer-secret"]');
        await c2.close();
      }
    }
  } catch (e) {
    v('déroulé sans exception', false, e.message);
  } finally {
    socle.end(true);
    await navigateur.close();
    await s.arreter();
  }

  console.log(`\n=== CONSOLE D'ADMINISTRATION ${echecs ? 'EN ÉCHEC' : 'OK'} (${reussites} reussite(s), ${echecs} echec(s)) ===`);
  process.exit(echecs ? 1 : 0);
})();
