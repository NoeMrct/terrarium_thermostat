'use strict';
/* =============================================================================
   Couverture du code qui tourne dans Chromium, pour c8.
   -----------------------------------------------------------------------------
   Chargé d'avance (NODE_OPTIONS=--require …) dans les jobs de la CI qui relèvent
   la couverture : quand NODE_V8_COVERAGE est défini, chaque page ouverte par un banc
   Playwright compte son JavaScript (couverture V8 précise, au bloc près), et
   ce qui a tourné est versé dans le dossier de c8 au format de V8, chaque
   script rendu au fichier du dépôt qu'il est (app/…, serveur/console/…).
   c8 l'additionne à ce que les bancs jsdom ont fait tourner dans Node.

   Un script servi qui n'est pas, octet pour octet, le fichier du dépôt
   (page de démonstration, version publiée minifiée) n'est pas compté.
   Chromium est lancé sans cache de code V8 : un script que le service worker
   sert depuis son cache (Cache Storage) arrive sinon compilé d'avance, et V8
   n'en compte plus que les appels de fonctions — pas les blocs, si bien que
   ses branches paraîtraient jamais prises.
   Sans NODE_V8_COVERAGE, ce module ne fait rien.
   ============================================================================= */

const fs = require('fs');
const path = require('path');

const DOSSIER = process.env.NODE_V8_COVERAGE || null;
const DEPOT = path.resolve(__dirname, '..');
let numero = 0;

// L'URL d'un script servi → le fichier du dépôt, ou null.
function fichierDe(url) {
  let u;
  try { u = new URL(url); } catch (e) { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const chemin = decodeURIComponent(u.pathname);
  if (!chemin.endsWith('.js')) return null;
  const candidats = chemin.startsWith('/console/') ? [path.join(DEPOT, 'serveur', chemin)] : [path.join(DEPOT, 'app', chemin)];
  for (const f of candidats) {
    const r = path.resolve(f);
    if (r.startsWith(DEPOT + path.sep) && fs.existsSync(r)) return r;
  }
  return null;
}

// Ce qu'une page a fait tourner, versé pour c8.
function verser(entrees) {
  const result = [];
  for (const e of entrees) {
    const f = fichierDe(e.url);
    if (!f) continue;
    if (typeof e.source === 'string' && e.source !== fs.readFileSync(f, 'utf8')) continue;
    result.push({ scriptId: String(e.scriptId), url: 'file://' + f, functions: e.functions });
  }
  if (!result.length) return;
  fs.mkdirSync(DOSSIER, { recursive: true });
  fs.writeFileSync(path.join(DOSSIER, `coverage-navigateur-${process.pid}-${Date.now()}-${numero++}.json`), JSON.stringify({ result }));
}

// Une page suivie : sa couverture commence avant son premier script.
const suivies = new Set();
async function suivre(page) {
  if (suivies.has(page)) return;
  suivies.add(page);
  try { await page.coverage.startJSCoverage({ resetOnNavigation: false, reportAnonymousScripts: false }); }
  catch (e) { suivies.delete(page); return; }
  const fermer = page.close.bind(page);
  page.close = async (...a) => { await relever(page); return fermer(...a); };
}
async function relever(page) {
  if (!suivies.has(page)) return;
  suivies.delete(page);
  try { verser(await page.coverage.stopJSCoverage()); } catch (e) { /* page déjà fermée : rien à verser */ }
}

function instrumenter(navigateur) {
  const toutRelever = async () => { await Promise.all([...suivies].map(relever)); };
  const nouveauContexte = navigateur.newContext.bind(navigateur);
  navigateur.newContext = async (...a) => {
    const ctx = await nouveauContexte(...a);
    ctx.on('page', p => { suivre(p); });
    const nouvellePage = ctx.newPage.bind(ctx);
    ctx.newPage = async (...b) => { const p = await nouvellePage(...b); await suivre(p); return p; };
    const fermerCtx = ctx.close.bind(ctx);
    ctx.close = async (...b) => { await Promise.all(ctx.pages().map(relever)); return fermerCtx(...b); };
    return ctx;
  };
  const nouvellePageNav = navigateur.newPage.bind(navigateur);
  navigateur.newPage = async (...a) => { const p = await nouvellePageNav(...a); await suivre(p); return p; };
  const fermerNav = navigateur.close.bind(navigateur);
  navigateur.close = async (...a) => { await toutRelever(); return fermerNav(...a); };
  return navigateur;
}

if (DOSSIER) {
  // Playwright tel que les bancs le chargent (require('playwright')) : son
  // Chromium est remplacé par un Chromium suivi. Firefox et WebKit ne disent
  // pas leur couverture : ils restent tels quels.
  const Module = require('module');
  const charger = Module._load;
  Module._load = function (requete, parent, ...reste) {
    const m = charger.call(this, requete, parent, ...reste);
    if ((requete === 'playwright' || requete === 'playwright-core' || requete === '@playwright/test') && m && m.chromium && !m.chromium.__suivi) {
      const lancer = m.chromium.launch.bind(m.chromium);
      m.chromium.launch = async (opts = {}, ...a) => instrumenter(await lancer({ ...opts, args: [...(opts.args || []), '--v8-cache-options=none'] }, ...a));
      m.chromium.__suivi = true;
    }
    return m;
  };
}

module.exports = { fichierDe, instrumenter };
