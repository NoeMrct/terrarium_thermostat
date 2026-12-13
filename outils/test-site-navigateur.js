#!/usr/bin/env node
'use strict';
/* =============================================================================
   Le site de marque dans un vrai Chromium, servi comme il le sera : avec les
   en-têtes de site/netlify.toml, politique de sécurité comprise.
   -----------------------------------------------------------------------------
   Ce que jsdom ne voit pas (test-site.js fait le reste) :

   - la politique de sécurité : rien n'est refusé au chargement, données
     structurées comprises, et la réservation part vraiment ;
   - la mise en page : polices et photo d'accueil chargées, rien ne dépasse au
     téléphone, la barre « Réserver » n'apparaît que pendant la lecture ;
   - la page sans script : tout se lit, le formulaire cède la place à l'e-mail ;
   - la page ouverte d'un double-clic (file://), telle qu'elle est dans site/ ;
   - l'accessibilité (axe-core) au téléphone, en tablette et sur grand écran :
     à l'ouverture, formulaire en erreur, puis réservation faite. Toute
     violation fait échouer le banc.

   Dépend de Playwright et d'axe-core :
     npm install --no-save playwright axe-core && npx playwright install chromium
     node test-site-navigateur.js
   ============================================================================= */

/* global document, window, axe */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const site = require('./construire-site');
const { fichierDe, TYPES } = require('./servir-app');
let chromium;
try { ({ chromium } = require('playwright')); }
catch (e) { console.error('Playwright est nécessaire : npm install --no-save playwright && npx playwright install chromium'); process.exit(2); }

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const TETES = site.enTetes(fs.readFileSync(path.join(site.SITE, 'netlify.toml'), 'utf8'));
const ECRANS = [[390, 844], [768, 1024], [1440, 900]];

let ok = 0, ko = 0;
const v = (q, c, d = '') => {
  console.log(`   ${c ? '[ OK ]' : '[ECHEC]'} ${q.padEnd(66)} ${d}`);
  c ? ok++ : ko++;
};

/** Sert un dossier avec les en-têtes du site ; les réservations reçues s'ajoutent à `recues`. */
function servir(racine, recues) {
  return new Promise(pret => {
    const serveur = http.createServer((req, res) => {
      for (const [nom, valeur] of Object.entries(TETES)) res.setHeader(nom, valeur);
      if (req.method === 'POST' && String(req.url).split('?')[0] === '/api/reservation') {
        let corps = '';
        req.on('data', d => { corps += d; });
        req.on('end', () => { recues.push(corps); res.statusCode = 201; res.setHeader('Content-Type', 'application/json'); res.end('{}'); });
        return;
      }
      const f = fichierDe(req.url, racine);
      fs.readFile(f || '', (e, d) => {
        if (e) { res.statusCode = 404; res.end('absent'); return; }
        res.setHeader('Content-Type', TYPES[path.extname(f)] || 'application/octet-stream');
        res.end(d);
      });
    }).listen(0, '127.0.0.1', () => pret(serveur));
  });
}

(async () => {
  // Deux constructions : la démonstration, et une page qui envoie vers le serveur du banc.
  const demo = fs.mkdtempSync(path.join(os.tmpdir(), 'site-demo-')), envoi = fs.mkdtempSync(path.join(os.tmpdir(), 'site-envoi-'));
  const recues = [];
  const serveurDemo = await servir(demo, recues), serveurEnvoi = await servir(envoi, recues);
  const adresseDemo = `http://127.0.0.1:${serveurDemo.address().port}/`, adresseEnvoi = `http://127.0.0.1:${serveurEnvoi.address().port}/`;
  site.construire({ sortie: demo, reservation: '' });
  site.construire({ sortie: envoi, reservation: adresseEnvoi + 'api/reservation' });

  const navigateur = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const ouvrir = async (adresse, options = {}) => {
    const contexte = await navigateur.newContext({ viewport: { width: 1440, height: 900 }, ...options });
    const page = await contexte.newPage();
    const erreurs = [];
    page.on('console', m => { if (m.type() === 'error') erreurs.push(m.text()); });
    page.on('pageerror', e => erreurs.push('exception : ' + e.message));
    await page.goto(adresse, { waitUntil: 'load' });
    return { page, erreurs, fermer: () => contexte.close() };
  };
  const pret = page => page.evaluate(async () => {
    await document.fonts.ready;
    for (const i of document.images) i.loading = 'eager';
    await Promise.all([...document.images].map(i => i.decode().catch(() => 0)));
  });

  // ------------------------------------------------------------------ servie, politique de sécurité en place
  console.log('\n== Servie avec ses en-têtes');
  let s = await ouvrir(adresseDemo);
  await pret(s.page);
  v('rien n\'est refusé par la politique de sécurité, aucune erreur', s.erreurs.length === 0, s.erreurs.join(' | ').slice(0, 160));
  v('les données structurées sont dans la page, lisibles', await s.page.evaluate(() =>
    JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent)['@graph'].length) >= 4);
  v('polices de la marque chargées', await s.page.evaluate(() => document.fonts.check('700 20px Manrope') && document.fonts.check('400 17px Inter')
    && [...document.fonts].filter(f => f.status === 'loaded').length >= 2));
  const photo = await s.page.evaluate(() => { const i = document.querySelector('.accueil img'); return { chargee: i.complete && i.naturalWidth > 0, fichier: i.currentSrc.split('/').pop() }; });
  v('photo d\'accueil chargée, dans la largeur qui convient à l\'écran', photo.chargee && photo.fichier === 'hero-jour-1920.webp', photo.fichier);
  v('avec le script : le formulaire, pas l\'adresse de repli', await s.page.isVisible('#mel-accueil') && !(await s.page.isVisible('#carte-accueil .sans-script')));
  await s.page.click('#onglet-pogona');
  v('onglets : un seul animal affiché', await s.page.isVisible('#espece-pogona') && !(await s.page.isVisible('#espece-gecko-leopard')));
  await s.page.click('#carte-accueil button[type="submit"]');
  v('envoi vide : le message se voit', await s.page.isVisible('#carte-accueil .reservation-erreur'));
  await s.page.fill('#mel-accueil', 'essai@exemple.fr');
  await s.page.keyboard.press('Enter');
  await s.page.waitForSelector('#carte-accueil .reservation-fait:not([hidden])');
  v('démonstration : confirmation affichée, formulaire effacé, rien d\'envoyé', await s.page.isVisible('#carte-accueil .reservation-fait')
    && !(await s.page.isVisible('#mel-accueil')) && recues.length === 0);
  // Le fil (grand écran) et la barre (téléphone) vivent dans .suite : ils accompagnent la lecture et
  // s'arrêtent avant le dernier appel, qui a son propre formulaire. Fenêtre basse : le dernier appel
  // la remplit, le fil n'a plus de place au-dessus de lui.
  await s.page.setViewportSize({ width: 1440, height: 560 });
  const fil = await s.page.evaluate(() => {
    const haut = sel => document.querySelector(sel).getBoundingClientRect();
    document.querySelector('#questions').scrollIntoView({ behavior: 'instant', block: 'start' });
    const colle = haut('.fil').top === 0;
    document.querySelector('.fin').scrollIntoView({ behavior: 'instant', block: 'start' });
    return { colle, surLaFin: haut('.fil').bottom > haut('.fin').top + 1 };
  });
  v('le fil de la page : collé en haut pendant la lecture, jamais sur le dernier appel', fil.colle && !fil.surLaFin, `${fil.colle} ${fil.surLaFin}`);
  v('toujours aucune erreur', s.erreurs.length === 0, s.erreurs.join(' | ').slice(0, 160));
  await s.fermer();

  s = await ouvrir(adresseEnvoi);
  await s.page.fill('#mel-serie', 'essai@exemple.fr');
  await s.page.click('#carte-serie button[type="submit"]');
  await s.page.waitForSelector('#carte-serie .reservation-fait:not([hidden])');
  let recue = {};
  try { recue = JSON.parse(recues[0]); } catch (e) { /* dit par le contrôle */ }
  v('la réservation part vers le serveur, la politique de sécurité la laisse passer', recues.length === 1 && recue.email === 'essai@exemple.fr' && recue.origine === 'serie-01'
    && s.erreurs.length === 0, (recues[0] || '') + s.erreurs.join(' | ').slice(0, 120));
  await s.fermer();

  // ------------------------------------------------------------------ au téléphone
  console.log('\n== Au téléphone');
  s = await ouvrir(adresseDemo, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await pret(s.page);
  const mesures = await s.page.evaluate(() => ({ page: document.documentElement.scrollWidth, ecran: document.documentElement.clientWidth }));
  v('rien ne dépasse de l\'écran', mesures.page <= mesures.ecran, `${mesures.page} px pour ${mesures.ecran}`);
  const barre = () => s.page.evaluate(() => { const r = document.querySelector('.barre').getBoundingClientRect(); return r.top < window.innerHeight && r.bottom > 0; });
  const aller = async sel => { await s.page.evaluate(q => document.querySelector(q).scrollIntoView({ behavior: 'instant', block: 'start' }), sel); await s.page.waitForTimeout(150); };
  const enHaut = await barre();
  await aller('#socle');
  const enLecture = await barre();
  const surLaFin = await s.page.evaluate(() => {
    const fin = document.querySelector('.fin');
    fin.scrollIntoView({ behavior: 'instant', block: 'end' });
    return document.querySelector('.barre').getBoundingClientRect().bottom > fin.getBoundingClientRect().top + 1;
  });
  v('la barre « Réserver » : absente à l\'accueil, là pendant la lecture, jamais sur le dernier appel', !enHaut && enLecture && !surLaFin,
    `${enHaut} ${enLecture} ${surLaFin}`);
  v('aucune erreur', s.erreurs.length === 0, s.erreurs.join(' | ').slice(0, 160));
  await s.fermer();

  // ------------------------------------------------------------------ sans JavaScript
  console.log('\n== Sans script');
  s = await ouvrir(adresseDemo, { javaScriptEnabled: false });
  const animaux = await s.page.locator('.espece:visible').count();
  v('tous les animaux sont affichés, sous leur nom', animaux === await s.page.locator('.espece').count() && animaux >= 2
    && !(await s.page.locator('.onglets').isVisible()) && await s.page.locator('.espece-nom').first().isVisible(), `${animaux} affichés`);
  v('le formulaire cède la place à l\'adresse de contact', !(await s.page.locator('#mel-accueil').isVisible()) && await s.page.locator('#carte-accueil .sans-script').isVisible());
  await s.fermer();

  // ------------------------------------------------------------------ d'un double-clic
  console.log('\n== Ouverte d\'un double-clic (site/index.html)');
  s = await ouvrir('file://' + path.join(site.SITE, 'index.html'));
  await pret(s.page);
  v('polices et photo d\'accueil chargées', await s.page.evaluate(() => document.fonts.check('700 20px Manrope') && document.fonts.check('400 17px Inter')
    && document.querySelector('.accueil img').naturalWidth > 0));
  await s.page.fill('#mel-accueil', 'essai@exemple.fr');
  await s.page.keyboard.press('Enter');
  await s.page.waitForSelector('#carte-accueil .reservation-fait:not([hidden])');
  v('réservation de démonstration, aucune erreur', await s.page.isVisible('[data-r="demonstration"]') && s.erreurs.length === 0, s.erreurs.join(' | ').slice(0, 160));
  await s.fermer();

  // ------------------------------------------------------------------ accessibilité
  console.log('\n== Accessibilité (axe-core)');
  for (const [largeur, hauteur] of ECRANS) {
    // axe-core est injecté dans la page : ce contexte-là passe outre la politique de sécurité.
    s = await ouvrir(adresseDemo, { viewport: { width: largeur, height: hauteur }, bypassCSP: true });
    await pret(s.page);
    await s.page.evaluate(AXE);
    const passer = async etat => {
      const violations = await s.page.evaluate(async () => (await axe.run(document, { resultTypes: ['violations'] })).violations
        .map(x => `${x.id} (${x.impact}) ${x.nodes.slice(0, 2).map(n => n.target.join(' ')).join(', ')}`));
      v(`${largeur} px, ${etat}`, violations.length === 0, violations.join(' | ').slice(0, 200));
    };
    await passer('à l\'ouverture');
    await s.page.click('#onglet-gecko-crete');
    await s.page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; }));
    await s.page.click('#carte-serie button[type="submit"]');
    await s.page.waitForTimeout(400);   // les transitions de couleur des onglets sont finies
    await passer('autre animal, questions ouvertes, erreur de saisie');
    await s.page.fill('#mel-serie', 'essai@exemple.fr');
    await s.page.click('#carte-serie button[type="submit"]');
    await s.page.waitForSelector('#carte-serie .reservation-fait:not([hidden])');
    await passer('réservation faite');
    await s.fermer();
  }

  await navigateur.close();
  serveurDemo.close();
  serveurEnvoi.close();
  fs.rmSync(demo, { recursive: true, force: true });
  fs.rmSync(envoi, { recursive: true, force: true });
  console.log(`\n=== ${ko ? 'DES TESTS ONT ECHOUE' : 'SITE DE MARQUE : NAVIGATEUR ET ACCESSIBILITE CONFORMES'} (${ok} reussite(s), ${ko} echec(s)) ===`);
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error('Test interrompu :', e); process.exit(2); });
