#!/usr/bin/env node
/* =============================================================================
   Atelier face au serveur réel, dans un vrai Chromium : un socle déjà en ligne
   sur le 12 V repris sans USB, des essais de chauffe au rodage.
   -----------------------------------------------------------------------------
   La page Atelier est servie d'une origine, le serveur Terrariums écoute sur
   une autre — comme en production (Netlify d'un côté, le serveur de l'autre) :
   le navigateur applique donc ses règles entre origines, ce que jsdom et ses
   faux serveurs (test-atelier.js) ne font pas. C'est ici que se voit une
   écriture du registre que le navigateur bloquerait (PUT absent de la
   pré-vérification CORS : le registre restait vide et aucun rodage n'était
   surveillé).

   Un membre de l'équipe au rôle atelier ouvre la page. Le socle simulé
   (socle-simule.js, mêmes règles que le firmware) est déjà réglé et en ligne,
   sans être au registre : la page le montre, « Tester sans USB » le met sur le
   banc, le code d'appairage tapé est vérifié par le socle (un faux est
   refusé), les essais de chauffe passent, le rodage part et c'est le serveur
   qui le surveille puis le conclut ; « Contrôle terminé » le fait repartir tel
   quel. Politique de sécurité de la page sans violation, axe-core sur les
   nouveaux écrans.

     npm install --no-save playwright axe-core && npx playwright install chromium
     node test-atelier-serveur.js
   ============================================================================= */

/* global document, window, axe, Atelier */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { demarrerServeur } = require('../serveur/serveur');
const { servirApp } = require('./servir-app');
let chromium, AXE = null;
try { ({ chromium } = require('playwright')); }
catch (e) { console.error('Playwright est nécessaire : npm install --no-save playwright && npx playwright install chromium'); process.exit(2); }
try { AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'); } catch (e) { /* signalé plus bas */ }

let reussites = 0, echecs = 0;
const v = (q, c, d = '') => { console.log(`   ${c ? '[ OK ]' : '[ECHEC]'} ${q.padEnd(72)} ${String(d).slice(0, 90)}`); c ? reussites++ : echecs++; };
const titre = t => console.log(`\n== ${t}`);
const attendre = ms => new Promise(r => setTimeout(r, ms));
async function jusqua(condition, delaiMs = 8000) {
  const fin = Date.now() + delaiMs;
  while (Date.now() < fin) { if (await condition()) return true; await attendre(50); }
  return false;
}
const ID = 'terraATE001', CODE = 'SIMULATIONTESTJETON00001';

(async () => {
  // L'application d'un côté, le serveur de l'autre : deux origines.
  const app = servirApp();
  await new Promise(r => app.once('listening', r));
  const origineApp = `http://localhost:${app.address().port}`;
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-atelier-serveur-'));
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: 'admin-atelier-test', journal: () => {}, pushActif: false,
    origines: [origineApp], courriel: { envoyer: async () => {} } });
  const base = `http://localhost:${s.port}`;
  // Jean, rôle atelier (ni administrateur, ni support).
  s.comptes.obtenirParEmail('jean@exemple.fr');
  s.comptes.definirAtelier('jean@exemple.fr', true);
  const session = s.comptes.ouvrirSession('jean@exemple.fr');
  // Le socle : déjà réglé (compte d'appareil, sondes liées), rebranché sur le 12 V.
  const appareil = s.comptes.ajouterAppareil(ID);
  const simule = spawn(process.execPath, [path.join(__dirname, 'socle-simule.js'), '--broker', `mqtt://127.0.0.1:${s.portMqtt}`, '--id', ID, '--jeton', CODE,
    '--user', ID, '--pass', appareil.motDePasse], { stdio: 'ignore' });
  await jusqua(() => !!(s.broker.flotte[ID] && s.broker.flotte[ID].sante && Object.keys(s.broker.flotte[ID].zones).length === 2), 10000);

  const navigateur = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const erreurs = [];
  const ctx = await navigateur.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-FR' });
  // Le poste : relié au serveur (http et ws en local, comme la politique de la page le permet), compte connecté.
  await ctx.addInitScript(([registre, compte]) => {
    window.__violations = [];
    document.addEventListener('securitypolicyviolation', e => window.__violations.push(`${e.violatedDirective} ${e.blockedURI}`));
    if (!window.localStorage.getItem('terrarium.atelier.v1')) {
      window.localStorage.setItem('terrarium.atelier.v1', registre);
      window.localStorage.setItem('terrarium.atelier.session', compte);
    }
  }, [JSON.stringify({ v: 1, lotCourant: 'lot-e2e', lots: [{ id: 'lot-e2e', nom: 'Lot du banc d\'essai', cree: Date.now() }], socles: {},
    reglages: { urlApp: origineApp + '/', ssid: 'AtelierBanc', liaison: 'serveur', rodageH: 1, sansRodage: false, auto: true,
      serveur: { url: base, hote: '', port: 8883, ws: `ws://localhost:${s.port}/mqtt` },
      broker: { ws: '', hote: '', port: 8883, prefixe: 'terrarium', utilisateur: '', oublier: true } } }),
  JSON.stringify({ serveur: base, login: 'jean@exemple.fr', jeton: session, admin: false })]);
  // axe-core entre par un script d'initialisation : la politique de la page
  // (Trusted Types) refuserait une balise de script ajoutée après coup, et
  // reste ainsi en vigueur pendant tout le scénario.
  if (AXE) await ctx.addInitScript({ content: AXE });
  const page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(`page : ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) erreurs.push(`console : ${m.text()}`); });
  const texteDe = sel => page.textContent(sel).then(t => t || '', () => '');
  const attendreTexte = (sel, re, delai = 8000) => page.waitForFunction(([x, src]) => { const el = document.querySelector(x); return !!el && new RegExp(src).test(el.textContent); },
    [sel, re.source], { timeout: delai }).then(() => true, () => false);
  const fiche = () => s.atelier.socle(ID);
  const graves = async nom => {
    if (!AXE) return;
    await attendre(450);                       // le message qui apparaît finit son fondu
    const r = await page.evaluate(async () => {
      // Ce qu'axe lui-même tenterait contre la politique de la page n'est pas le fait de l'atelier.
      const n = window.__violations.length;
      const res = await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] });
      window.__violations.length = n;
      return res.violations.filter(x => x.impact === 'serious' || x.impact === 'critical').map(x => `${x.id} (${x.nodes[0] && x.nodes[0].target.join(' ')})`);
    }).catch(e => [`axe n'a pas pu tourner : ${e.message}`]);
    v(`axe-core, ${nom} : aucune violation grave`, r.length === 0, r.join(' ; '));
  };

  try {
    titre('Le registre partagé s\'écrit depuis une autre origine que le serveur');
    await page.goto(origineApp + '/atelier.html');
    await page.waitForFunction(() => /Banc relié/.test(document.querySelector('#etat-banc').textContent), null, { timeout: 10000 }).catch(() => {});
    v('le banc se relie au broker du serveur avec le compte', /Banc relié/.test(await texteDe('#etat-banc')));
    v('le lot du poste arrive au serveur : le navigateur laisse passer l\'écriture (PUT)', await jusqua(() => !!s.atelier.d.lots['lot-e2e'], 8000),
      JSON.stringify(Object.keys(s.atelier.d.lots)));
    v('la page ne signale aucune écriture en panne', await page.evaluate(() => Atelier._partage().actif && !Atelier._partage().panne));

    titre('Un socle déjà en ligne sur le 12 V, jamais passé par l\'atelier');
    await page.waitForFunction(() => !document.querySelector('#avis-en-ligne').hidden, null, { timeout: 20000 }).catch(() => {});
    v('il est annoncé en tête de la liste des socles', /^1 socle en ligne sur le 12 V, hors du banc$/.test(await texteDe('#avis-en-ligne')), await texteDe('#avis-en-ligne'));
    const carte = await texteDe('#detectes-grille');
    v('sa carte : identifiant, mesures des deux zones, provenance, firmware', carte.includes(ID) && (carte.match(/\d\d\.\d °C/g) || []).length === 2
      && /jamais passé par cet atelier/.test(carte) && /firmware 3\./.test(carte) && /Tester sans USB/.test(carte), carte);
    v('rien au registre tant qu\'il n\'est pas repris ; le broker ne l\'ouvre pas encore à l\'atelier', !fiche() && !s.atelier.enAtelier(ID));
    await page.click('#avis-en-ligne');
    await graves('socle en ligne à reprendre');

    titre('« Tester sans USB » : sur le banc, code d\'appairage vérifié par le socle');
    await page.click('#detectes-grille [data-action="tester-en-ligne"]');
    v('la fiche arrive au serveur, sans secret, avec d\'où vient le socle', await jusqua(() => !!fiche(), 8000) && fiche().etape === 3 && fiche().reprise.de === 'inconnu'
      && fiche().liaison === 'serveur' && fiche().par === 'jean@exemple.fr' && !('code' in fiche()), fiche() && JSON.stringify(fiche().reprise));
    v('le broker ouvre le socle à l\'atelier : ses mesures arrivent en direct', await attendreTexte('#banc-grille', /en ligne/) && /\d\d\.\d °C/.test(await texteDe('#banc-grille')));
    v('sans le code sur ce poste : la fiche le demande, et propose le rodage seul', await page.isVisible(`#code-${ID}`) && await page.isVisible('#fiche [data-action="rodage-seul"]')
      && !(await page.$('#fiche [data-action="essais"]')));
    await graves('code d\'appairage à taper');
    await page.fill(`#code-${ID}`, 'AAAAAA-BBBBBB-CCCCCC-DDDDDD');
    await page.click('#fiche form[data-form="code"] [type="submit"]');
    v('un code qui n\'est pas le sien : refusé par le socle', await attendreTexte('#fiche', /Code refusé par le socle/) && await page.inputValue(`#code-${ID}`) === 'AAAAAA-BBBBBB-CCCCCC-DDDDDD');
    await page.fill(`#code-${ID}`, 'simula-tionte-stjeto-n00001');
    await page.click('#fiche form[data-form="code"] [type="submit"]');
    v('le bon code : accepté, essais de chauffe offerts, sondes relevées dans le socle', await page.waitForSelector('#fiche [data-action="essais"]', { timeout: 8000 }).then(() => true, () => false)
      && await jusqua(() => fiche() && (fiche().sondes || []).length === 2, 6000), fiche() && JSON.stringify(fiche().sondes));
    v('le code d\'appairage : jamais au registre, au coffre du serveur chiffré', !fs.readFileSync(path.join(donnees, 'atelier.json'), 'utf8').includes(CODE)
      && await page.evaluate(code => window.localStorage.getItem('terrarium.atelier.v1').includes(code), CODE)
      && await jusqua(() => { const c = s.atelier.coffre.resume(ID); return !!(c && c.code); }, 8000)
      && !fs.readFileSync(path.join(donnees, 'coffre.json'), 'utf8').includes(CODE) && s.atelier.coffre.code(ID) === CODE);

    titre('Essais de chauffe, puis rodage surveillé par le serveur');
    await page.click('#fiche [data-action="essais"]');
    v('un essai par zone, suivi à la barre', await attendreTexte('#fiche .barre', /Essai 1 sur 2/, 5000));
    v('les deux essais réussis : rodage lancé', await attendreTexte('#fiche', /Rodage en cours/, 40000) && await jusqua(() => fiche().etape === 4 && !!fiche().rodage, 8000),
      fiche() && JSON.stringify((fiche().chauffe || []).map(c => c.ok)));
    v('verdicts du socle gardés à la fiche, chiffrés (hausse, durée, pente)', (fiche().chauffe || []).length === 2
      && fiche().chauffe.every(c => c.ok && c.verdict === 'ok' && c.pente > 0 && c.hausse > 0 && /°C\/min/.test(c.texte)), fiche() && JSON.stringify(fiche().chauffe));
    v('le serveur a la fiche : c\'est lui qui surveille le rodage, la page le dit', s.atelier.surveille(fiche()) && await attendreTexte('#fiche', /Le serveur surveille ce rodage/));
    await graves('rodage');
    // Le rapport détaillé du rodage en cours : la plaque apprise que publie le
    // socle (firmware 3.6), relayée par le serveur jusqu'à la fiche.
    await page.evaluate(() => { Atelier._rodagesServeur().clear(); Atelier._synchro(); });
    v('rapport détaillé en direct : la plaque apprise du socle, vue par le serveur', await attendreTexte('#fiche', /Plaque apprise, comparée au lot/, 8000)
      && /Vitesse de chauffe de la plaque\s*15,6 °C\/min\s*14,9 °C\/min/.test(await texteDe('#fiche .bloc-plaque')) && /Retard de la sonde\s*40 s\s*46 s/.test(await texteDe('#fiche .bloc-plaque')),
      (await texteDe('#fiche .bloc-plaque')).slice(0, 200));
    // Fin du rodage : le serveur conclut (le socle simulé tourne depuis le début).
    const f = fiche();
    s.atelier.d.socles[ID] = { ...f, rodage: { ...f.rodage, debut: Date.now() - 4000, fin: Date.now() - 1000 } };
    s.atelier.tourner();
    v('verdict du serveur : rodage réussi, socle prêt', !!fiche().rodage.verdict && fiche().rodage.verdict.ok && fiche().etat === 'pret', fiche().rodage.verdict && fiche().rodage.verdict.texte);
    await page.evaluate(() => Atelier._synchro());
    v('la page reprend le verdict ; le socle peut repartir tel quel', await page.waitForSelector('#fiche [data-action="fin-controle"]', { timeout: 8000 }).then(() => true, () => false)
      && /Rien ne lui est envoyé/.test(await texteDe('#fiche')));
    await graves('contrôle terminé ou étiquette');

    titre('« Contrôle terminé » : il repart tel quel');
    const avant = s.broker.flotte[ID].vu;
    await page.click('#fiche [data-action="fin-controle"]');
    v('la fiche sort de l\'atelier au serveur, la reprise n\'y est plus', await jusqua(() => fiche().etat === 'expedie' && !fiche().reprise && !!fiche().expedition.controle, 8000));
    v('le code est effacé de ce poste', await page.evaluate(code => !window.localStorage.getItem('terrarium.atelier.v1').includes(code), CODE));
    v('le broker referme le socle au rôle atelier', !s.atelier.enAtelier(ID));
    v('le socle est toujours en ligne, intact', await jusqua(() => s.broker.flotte[ID].statut === 'en ligne' && s.broker.flotte[ID].vu > avant, 12000));
    await page.evaluate(() => Atelier._detecter());
    v('sorti de l\'atelier : il n\'est plus proposé au rôle atelier', await page.evaluate(() => document.querySelector('#avis-en-ligne').hidden && document.querySelector('#detectes-grille').textContent === ''));
    const audit = s.audit.lire({ limite: 20 }).map(e => e.action);
    v('sortie au journal d\'audit', audit.includes('atelier.expedier'), audit.join(','));

    titre('Sécurité de la page');
    v('aucune violation de la politique de sécurité', (await page.evaluate(() => window.__violations)).length === 0, (await page.evaluate(() => window.__violations)).join(' ; '));
    v('aucune erreur dans la console du navigateur', erreurs.length === 0, erreurs.slice(0, 3).join(' ; '));
    if (!AXE) v('axe-core installé (npm install --no-save axe-core)', false);
  } catch (e) {
    v('scénario mené jusqu\'au bout', false, e.message);
  }

  await navigateur.close();
  simule.kill();
  app.close();
  await s.arreter();
  console.log(`\n=== ATELIER FACE AU SERVEUR (${reussites} reussite(s), ${echecs} echec(s)) ===`);
  process.exit(echecs ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
