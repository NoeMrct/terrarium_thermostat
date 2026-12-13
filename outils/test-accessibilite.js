#!/usr/bin/env node
/* =============================================================================
   Accessibilité : axe-core sur chaque écran de la démonstration, puis sur les
   pages statiques du site (aide dans les deux langues, pages légales, 404),
   enfin sur l'atelier à chaque étape.
   -----------------------------------------------------------------------------
   Les contrastes, les étiquettes de champs, les rôles et les noms accessibles
   sont vérifiés par un moteur indépendant, en clair et en sombre, sur mobile
   et sur grand écran. Toute violation « serious » ou « critical » fait échouer
   le script ; les autres sont listées pour information.

   Dépend de Playwright et d'axe-core :
     npm install --no-save playwright axe-core && npx playwright install chromium
     node construire-demo.js && node test-accessibilite.js
   ============================================================================= */

/* global App, Atelier, axe, localStorage, document, Event, PointerEvent */
const path = require('path');
const fs = require('fs');
const { servirApp } = require('./servir-app');
let chromium;
try { ({ chromium } = require('playwright')); }
catch (e) { console.error('Playwright est nécessaire : npm install --no-save playwright && npx playwright install chromium'); process.exit(2); }

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const DEMO = 'file://' + path.resolve(__dirname, '..', 'app', 'demo.html');
const ECRANS = [
  ['liste', () => { localStorage.setItem('terrarium.langue', 'fr'); App.montrer('liste'); }],
  ['etat', () => App.ouvrir('terraDEMO002')],
  // L'entretien : le tiroir qui demande pour combien de temps couper le chauffage.
  ['entretien (tiroir)', () => document.querySelector('#detail [data-action="entretien"]').click()],
  ['zone', () => { const d = document.querySelector('#dlg-entretien'); if (d && d.open) d.close(); App.zone(1); }],
  ['onglet réglages', () => App.panneau('menu')],
  ['nom et animal', () => App.panneau('animal')],
  ['reglages', () => App.panneau('reglages')],
  ['programme', () => App.panneau('programme')],
  ['plages et saisons', () => App.panneau('plages')],
  ['une plage', () => { const b = document.querySelector('[data-action="plEditer"][data-k="0"]'); if (b) b.click(); }],
  ['mode vacances', () => { const d = document.querySelector('#dlg-plage'); if (d && d.open) d.close(); App.panneau('vacances'); }],
  ['securite', () => App.panneau('securite')],
  ['courbes', () => App.panneau('courbes')],
  ['journal', () => App.panneau('journal')],
  // Un socle qui ne répondra jamais : carte « hors ligne », rubriques grisées.
  ['hors ligne', () => {
    App.montrer('liste');
    document.querySelector('#a-id').value = 'terraFANTOME';
    document.querySelector('#a-jeton').value = 'FANTOME00000000000000001';
    document.querySelector('#a-nom').value = 'Socle absent';
    App.ajouterSocle();
    App.ouvrir('terraFANTOME');
  }],
  ['réglages de l\'application', () => App.reglagesApp('menu')],
  ['aide', () => App.reglagesApp('aide')],
  ['organiser', () => { App.reglagesApp('organiser'); const c = document.querySelector('#org-compacte'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); }],
  ['liste compacte', () => App.montrer('liste')],
  ['copier des réglages', async () => { App.reglagesApp('transfert'); await new Promise(r => setTimeout(r, 1200)); }],
  ['exports', async () => {
    App.reglagesApp('exports');
    document.querySelector('[data-action="exPdf"]').click();
    for (let i = 0; i < 60 && !document.querySelector('[data-action="exPartager"]'); i++) await new Promise(r => setTimeout(r, 100));
  }],
  ['appareil', () => { App.reglagesApp('organiser'); const c = document.querySelector('#org-compacte'); c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); App.ouvrir('terraDEMO002'); App.panneau('general'); }],
  ['service (client : assistance seule)', () => App.panneau('service')],
  ['service (équipe)', async () => { App._equipe(true); await new Promise(r => setTimeout(r, 1200)); }],
  ['appareil et sécurité (équipe)', async () => { App.panneau('general'); await new Promise(r => setTimeout(r, 600)); App.panneau('securite'); await new Promise(r => setTimeout(r, 600)); App._equipe(null); }],
  ['mises à jour', async () => { App.panneau('maj'); await new Promise(r => setTimeout(r, 1500)); }],
  // L'assistant d'installation : le socle de démonstration neuf arrive en
  // ligne au bout de six secondes.
  ['installation', () => App.nouveauSocle({ id: 'terra3F8A1C', jeton: 'K7QM2XRP9WTDH4BNZ8LC3FVA' })],
  ['installation-wifi', () => App.ajouterSocle()],
  ['installation-reglages', async () => { await new Promise(r => setTimeout(r, 9000)); App.instPas('reglages'); }],
  ['installation-fin', async () => { await App.instReglages(); await new Promise(r => setTimeout(r, 1500)); }],
  ['installation-echec', () => App.instPas('echec')],
  ['verrou', () => { App.instQuitter(); App.montrer('verrou'); }],
  ['broker', () => { localStorage.clear(); App.montrer('broker'); }],
  ['connexion', () => App.accueil('connexion')],
  ['connexion technique', () => App.accueil('technique')],
  ['compte', () => App.ouvrirCompte('https://terrariums.exemple.fr', { serveur: 'terrariums', prefixe: 'terrarium', mqtt: { ws: '/mqtt' }, comptes: { email: true, clesAcces: true } })],
  ['chez-moi', () => App.accueil('chezMoi')]
];

// L'atelier (atelier.html) : un registre d'exemple, posé avant le chargement,
// avec un socle à chaque étape — prêt (étiquette), en rodage, en échec aux
// sondes, mis de côté.
const maintenant = Date.now();
const socleAtelier = (id, o) => ({ id, lot: 'lot-a', cree: maintenant - 3600000, maj: maintenant, etat: 'actif', echec: null, firmware: '3.6.0', proto: 4,
  liaison: 'broker', sondes: [], chauffe: [], rodage: null, journal: [{ t: maintenant, texte: 'Socle enregistré' }], ...o });
const REGISTRE_ATELIER = JSON.stringify({
  v: 1, lotCourant: 'lot-a', lots: [{ id: 'lot-a', nom: 'Lot du 14/11/2026', cree: maintenant }],
  reglages: { urlApp: 'https://app.exemple.fr/', ssid: 'AtelierBanc', liaison: 'broker', rodageH: 24, serveur: { url: '', hote: '', port: 8883, ws: '' },
    broker: { ws: 'wss://broker.exemple.fr:8884/mqtt', hote: 'broker.exemple.fr', port: 8883, prefixe: 'terrarium', utilisateur: 'atelier', oublier: true } },
  socles: {
    terraA1B2C3: socleAtelier('terraA1B2C3', { etape: 5, etat: 'pret', code: 'K7M2QXABCDEFGH2345678JKL', web: { utilisateur: 'admin', motDePasse: 'k4pz7m2qxr9t' },
      usine: { ok: true, t: maintenant, lignes: [{ ok: true, organe: 'ecran', detail: 'mire affichee' }, { ok: null, organe: 'MOSFET', detail: 'non actionnes' }] },
      sondes: [{ zone: 1, rom: '28FF0000000000A1' }, { zone: 2, rom: '28FF0000000000B2' }], chauffe: [{ zone: 1, ok: true, texte: 'zone 1 OK' }, { zone: 2, ok: true, texte: 'zone 2 OK' }],
      rodage: { debut: maintenant - 26 * 3600000, fin: maintenant - 2 * 3600000, incidents: [{ t: maintenant, texte: 'hors ligne', grave: false }], verdict: { ok: true, texte: 'En marche depuis 26 h', t: maintenant } },
      expedition: { verifie: maintenant, wifiOublie: true, brokerOublie: true } }),
    terraB2C3D4: socleAtelier('terraB2C3D4', { etape: 4, code: 'QQQQQQWWWWWWEEEEEERRRRRR', sondes: [{ zone: 1, rom: '28FF0000000000C3' }, { zone: 2, rom: '28FF0000000000D4' }],
      rodage: { debut: maintenant - 5 * 3600000, fin: maintenant + 19 * 3600000, incidents: [{ t: maintenant, texte: 'zone 2 : SONDE ABSENTE', grave: true }], verdict: null } }),
    terraC3D4E5: socleAtelier('terraC3D4E5', { etape: 2, code: 'AAAAAABBBBBBCCCCCCDDDDDD', sondes: [{ zone: 1, rom: '28FF0000000000E5' }],
      echec: { etape: 2, texte: 'Zone 2 : aucune sonde n\'a pris 1 °C.', t: maintenant } }),
    terraD4E5F6: socleAtelier('terraD4E5F6', { etape: 1, etat: 'cote', cote: { raison: 'sonde 2 HS', t: maintenant, etatAvant: 'actif' }, echec: { etape: 1, texte: 'Auto-test usine : 1 échec(s).' } })
  }
});
const ECRANS_ATELIER = [
  ['accueil', () => {}],
  ['nouveau socle', () => document.querySelector('[data-action="nouveau"]').click()],
  ['rodage', () => Atelier.choisir('terraB2C3D4')],
  // Le rapport de rodage détaillé, tel que le serveur le rend (courbe, points à
  // vérifier, paliers, montées, plaque), puis sa bulle au survol et un point choisi.
  ['rapport de rodage détaillé', () => {
    const t0 = Math.floor(Date.now() / 60000) * 60 - 6 * 3600, ms = x => x * 1000;
    const points = [];
    for (let i = 0; i < 360; i++) points.push([t0 + i * 60, 3200 + Math.round(30 * Math.sin(i / 9)), 3200, 2800 + Math.round(20 * Math.cos(i / 7)), 2800, 35, 25, 35, 25, 0, 0, -61, 170000, i * 60]);
    const zone = (n, c) => ({ zone: n, points: 360, miseEnTemperatureMin: 12, dansTolerance: 99.2, depassementMax: 0.3, sousConsigneMax: 0.3, ecartMoyen: 0.12, biais: 0.02, ecartType: 0.15,
      regimeMin: 340, transitionMin: 20, horsTolerance: { episodes: 1, minutes: 3, plusLongueMin: 3 }, min: c - 0.4, max: c + 0.4, moyenne: c, chauffeMoyenne: 30, demandeMoyenne: 30,
      chauffeRegime: 30, sansChauffeMin: 0, sansChauffeMax: null, aFondMin: 0, aFondManqueMax: null, alertesMin: { defaut: 0, tropChaud: 0, derive: 0 }, plaque: { appris: n === 1, gain: 15.2, retard: 41 },
      etats: [[ms(t0), ms(t0 + 1200), 'T'], [ms(t0 + 1200), ms(t0 + 9000), 'R'], [ms(t0 + 9000), ms(t0 + 9180), 'H'], [ms(t0 + 9180), ms(t0 + 14000), 'R'], [ms(t0 + 14000), ms(t0 + 15000), 'A'], [ms(t0 + 15000), ms(t0 + 21600), 'R']],
      paliers: [{ de: ms(t0), a: ms(t0 + 21600), consigne: c, nom: null, minutes: 360, points: 360, regimeMin: 340, transitionMin: 20, horsTenueMin: 0, dansTolerance: 99.2, ecartMoyen: 0.12,
        biais: 0.02, ecartType: 0.15, min: c - 0.4, max: c + 0.4, depassementMax: 0.3, sousConsigneMax: 0.3, chauffe: 30, demande: 30 }],
      transitions: [{ type: 'demarrage', de: ms(t0), depuis: 22, vers: c, sens: 'montee', rampeMin: 0, atteinte: true, arriveeMin: 12, retardMin: null, arrivee: ms(t0 + 720), vitesse: 0.8,
        depassement: 0.2, suiviMoyen: null, suiviMax: null, nom: null }] });
    const rapport = { t: ms(t0 + 21600), debut: ms(t0), fin: ms(t0 + 21600), minutes: 360, seuils: { tolerance: 0.5, dansTolerance: 95, depassement: 1, couverture: 95, miseEnTemperatureMin: 90 },
      couverture: 100, sansDonneesMin: 0, trous: [], trousTotal: 0, zones: [zone(1, 32), zone(2, 28)], redemarrages: 0, horsLigne: 1, coupures: 0, rssi: { min: -64, moyenne: -61 },
      memoireMin: 168000, pointsResume: { grave: 1, attention: 1, info: 1 }, pointsTotal: 3, problemes: [],
      points: [{ t: ms(t0 + 9000), de: ms(t0 + 9000), a: ms(t0 + 9180), zone: 1, niveau: 'grave', genre: 'tolerance', texte: 'zone 1 : 3 min hors de ±0,5 °C, jusqu\'à +1,2 °C (consigne 32 °C)' },
        { t: ms(t0 + 12000), zone: null, niveau: 'attention', genre: 'evenement', texte: 'hors ligne pendant 4 min' },
        { t: ms(t0 + 15000), zone: null, niveau: 'info', genre: 'evenement', texte: 'mise à jour 3.6.1 : ok' }],
      evenements: [{ t: ms(t0 + 12000), type: 'hors ligne', texte: 'hors ligne' }, { t: ms(t0 + 12240), type: 'en ligne', texte: 'de retour en ligne' }] };
    Atelier._rodagesServeur().set('terraB2C3D4', { rapport, points, pas: 60, debut: t0, fin: t0 + 21600, charge: Date.now(), enCours: false });
    Atelier.choisir('terraB2C3D4');
  }],
  ['rapport de rodage, survol et point choisi', () => {
    const zone = document.querySelector('#fiche .rapport-rodage .zone-graphe'), r = zone.querySelector('svg').getBoundingClientRect();
    document.querySelector('#fiche .points-rodage [data-niveau="grave"] button').click();
    zone.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + r.width * 0.4, bubbles: true }));
  }],
  ['sondes en échec', () => Atelier.choisir('terraC3D4E5')],
  ['étiquette', () => Atelier.choisir('terraA1B2C3')],
  ['réglages', () => document.querySelector('[data-action="reglages"]').click()],
  ['de côté', () => { document.querySelector('[data-filtre="cote"]').click(); Atelier.choisir('terraD4E5F6'); }],
  ['réglages, registre partagé', () => {
    const p = Atelier._partage(); p.actif = true; p.vu = Date.now(); p.moi = { alertes: { email: true } };
    document.querySelector('[data-liaison="serveur"]').click(); Atelier._montrerPartage();
  }],
  ['Wi-Fi du banc', () => { Atelier._choixWifi([{ ssid: 'AtelierBanc', rssi: -48, securise: true }, { ssid: 'Voisin', rssi: -81, securise: false }]); }],
  // Socles déjà en ligne sur le 12 V, listés par le serveur : un jamais vu de
  // l'atelier (une zone sans mesure), un mis de côté, et un expédié, replié.
  ['socles en ligne sur le 12 V', () => {
    document.querySelector('[data-action="wifi-annuler"]').click();
    document.querySelector('[data-action="fermer-reglages"]').click();
    document.querySelector('[data-filtre="actifs"]').click();
    Atelier.registre().reglages.liaison = 'serveur';
    Atelier._enLigne([
      { id: 'terraE5F6A7', version: '3.5.2', proto: 4, uptime: 754, aMoi: true, zones: [{ temp: 24.3, consigne: 32, defaut: null }, { temp: 0, consigne: 28, defaut: 'SONDE' }], registre: null },
      { id: 'terraD4E5F6', version: '3.5.2', proto: 4, uptime: 90, zones: [{ temp: 23.1, consigne: 32, defaut: null }, { temp: 22.8, consigne: 28, defaut: null }], registre: { etat: 'cote', etape: 1 } },
      { id: 'terraF6A7B8', version: '3.5.1', proto: 4, uptime: 86400, zones: [], registre: { etat: 'expedie', etape: 5 } }]);
    document.querySelector('#avis-en-ligne').click();
    document.querySelector('#detectes-autres').open = true;
  }],
  ['socle en ligne, fiche d\'un socle de côté', () => Atelier.choisir('terraD4E5F6')],
  ['socle repris sans USB, code à taper', () => document.querySelector('#detectes-grille [data-action="tester-en-ligne"]').click()]
];

const STATIQUES = ['aide.html', 'aide.en.html', 'mentions-legales.html', 'mentions-legales.en.html',
  'confidentialite.html', 'confidentialite.en.html', '404.html'];
// Les pages statiques sont servies en HTTP : 404.html référence /style.css en
// absolu (elle peut être servie à n'importe quelle adresse), ce que file:// ne
// résoudrait pas.
const serveur = servirApp();

let violationsGraves = 0, total = 0;
(async () => {
  const navigateur = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const analyser = async (page, nom) => {
    // Un message qui apparaît (fondu en cours) aurait un contraste faussé :
    // on attend la fin de sa transition.
    await page.waitForFunction(() => !(document.getAnimations ? document.getAnimations() : [])
      .some(a => a.playState === 'running' && a.effect && /** @type {any} */ (a.effect).target && /** @type {any} */ (a.effect).target.id === 'message'),
    null, { timeout: 2000 }).catch(() => {});
    const r = await page.evaluate(async () => {
      const res = await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] });
      return res.violations.map(v => ({ id: v.id, impact: v.impact, aide: v.help, nb: v.nodes.length,
        cible: v.nodes[0] && v.nodes[0].target.join(' ') }));
    });
    const graves = r.filter(v => v.impact === 'serious' || v.impact === 'critical');
    violationsGraves += graves.length; total += r.length;
    console.log(`   ${graves.length ? '[ECHEC]' : '[ OK ]'} ${nom.padEnd(40)} ${r.length ? r.map(v => `${v.id} (${v.impact}, ${v.nb}×, ${v.cible})`).join(' ; ') : 'aucune violation'}`);
  };
  for (const [nom, viewport, colorScheme, mobile] of [
    ['mobile-clair', { width: 390, height: 844 }, 'light', true],
    ['desktop-sombre', { width: 1280, height: 900 }, 'dark', false]
  ]) {
    const ctx = await navigateur.newContext({ viewport, colorScheme, isMobile: mobile, hasTouch: mobile, locale: 'fr-FR' });
    const page = await ctx.newPage();
    await page.goto(DEMO);
    await page.waitForTimeout(1500);
    await page.addScriptTag({ content: AXE });
    for (const [ecran, action] of ECRANS) {
      await page.evaluate(action);
      await page.waitForTimeout(['courbes', 'appareil', 'service', 'programme', 'plages et saisons', 'mode vacances', 'securite', 'journal'].includes(ecran) ? 1500 : 500);
      await analyser(page, nom + ' / ' + ecran);
    }
    await ctx.close();
    // Les pages statiques déclarent script-src 'none' : axe ne pourrait pas y
    // être injecté. Un contexte qui ignore la CSP (bypassCSP) sert à les
    // analyser ; la CSP elle-même est vérifiée par test-navigateur.js.
    const ctxStatique = await navigateur.newContext({ viewport, colorScheme, isMobile: mobile, hasTouch: mobile, locale: 'fr-FR', bypassCSP: true });
    const statique = await ctxStatique.newPage();
    for (const fichier of STATIQUES) {
      await statique.goto(`http://localhost:${serveur.address().port}/${fichier}`);
      await statique.waitForTimeout(300);
      await statique.addScriptTag({ content: AXE });
      await analyser(statique, nom + ' / ' + fichier);
    }
    await ctxStatique.close();
    const ctxAtelier = await navigateur.newContext({ viewport, colorScheme, isMobile: mobile, hasTouch: mobile, locale: 'fr-FR', bypassCSP: true });
    await ctxAtelier.addInitScript(r => { localStorage.setItem('terrarium.atelier.v1', r); }, REGISTRE_ATELIER);
    const atelier = await ctxAtelier.newPage();
    await atelier.goto(`http://localhost:${serveur.address().port}/atelier.html`);
    await atelier.waitForTimeout(400);
    await atelier.addScriptTag({ content: AXE });
    for (const [ecran, action] of ECRANS_ATELIER) {
      await atelier.evaluate(action);
      await atelier.waitForTimeout(250);
      await analyser(atelier, nom + ' / atelier, ' + ecran);
    }
    await ctxAtelier.close();
  }
  await navigateur.close();
  serveur.close();
  console.log(`\n=== ${violationsGraves ? 'ACCESSIBILITE : VIOLATIONS GRAVES' : 'ACCESSIBILITE OK'} (${violationsGraves} grave(s), ${total} au total) ===`);
  process.exit(violationsGraves ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
