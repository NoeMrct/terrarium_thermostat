'use strict';
/* La console d'administration (serveur/console/) dans jsdom, face au serveur
   réel démarré en mémoire (données dans un dossier temporaire, courriels dans
   une boîte) : ce que partagent les tests console-*.test.js. Une route se
   remplace le temps d'un cas : surcharges['METHODE /chemin'] = (corps, url) =>
   réponse (rep(statut, json), une Error : panne réseau ; rien : le serveur). */

const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const { JSDOM, VirtualConsole } = require('jsdom');
const { evaluerFichier } = require('../evaluer');
const { demarrerServeur } = require('../../serveur/serveur');

const RACINE = path.join(__dirname, '..', '..');
const JETON = 'jeton-admin-recoins';
const CLE_SESSION = 'terrarium.console.session';
const attendre = ms => new Promise(r => setTimeout(r, ms));
async function jusqua(condition, limiteMs = 3000, pas = 20) {
  const fin = Date.now() + limiteMs;
  while (Date.now() < fin) { if (condition()) return true; await attendre(pas); }
  return !!condition();
}
const rep = (status, x, entetes = {}) => new Response(x === undefined ? null : typeof x === 'string' ? x : JSON.stringify(x),
  { status, headers: { 'Content-Type': typeof x === 'string' ? 'text/plain' : 'application/json', ...entetes } });

// Serveurs et pages ouverts : arrêtés et refermés à la fin du fichier (minuteries, sockets).
// Avant de refermer une page, plus de requête neuve ni de minuterie : ce qui est en vol
// finit sa suite (sinon elle trouverait un document refermé, et le fichier échouerait sur
// une erreur qui n'est pas celle d'un test).
const serveurs = [], pages = [];
test.after(async () => {
  for (const w of pages) { w.__fermee = true; w.setTimeout = () => 0; w.setInterval = () => 0; }
  await attendre(300);
  for (const w of pages) { try { w.close(); } catch (e) { /* déjà fermée */ } }
  for (const s of serveurs) { try { await s.arreter(); } catch (e) { /* déjà arrêté */ } }
});

async function serveur(o = {}) {
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'console-recoins-'));
  const boite = [];
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: JETON, journal: () => {}, pushActif: false,
    ...(o.sansCourriel ? {} : { courriel: { envoyer: async m => { boite.push(m); } } }), ...(o.options || {}) });
  serveurs.push(s);
  const base = `http://localhost:${s.port}`;
  const api = async (methode, chemin, corps, jeton = JETON) => {
    const r = await fetch(base + chemin, { method: methode, headers: { 'Content-Type': 'application/json', ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}) },
      body: corps === undefined ? undefined : JSON.stringify(corps) });
    return r.json().catch(() => null);
  };
  return { s, base, boite, api, donnees };
}

function ouvrir(srv, o = {}) {
  const html = fs.readFileSync(path.join(RACINE, 'serveur/console/index.html'), 'utf8');
  const erreurs = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { if (!/Not implemented/.test(e.message)) erreurs.push(e.message); });
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: srv.base + '/console/', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  pages.push(w);
  for (const sc of w.document.querySelectorAll('script[src]')) sc.remove();
  const surcharges = { ...(o.surcharges || {}) };
  const requetes = [], telechargements = [], copies = [];
  w.fetch = async (url, opts = {}) => {
    if (w.__fermee) return new Promise(() => {});  // page qui se referme : la requête reste sans suite
    const u = new URL(String(url), srv.base + '/console/');
    const cle = `${opts.method || 'GET'} ${u.pathname}`;
    requetes.push({ cle, url: u.href, corps: opts.body });
    const f = surcharges[cle];
    if (f) { const r = await f(opts.body ? JSON.parse(opts.body) : undefined, u); if (r instanceof Error) throw r; if (r) return r; }
    // Comme un navigateur : l'origine de la page accompagne ce qui n'est pas une lecture.
    const m = opts.method || 'GET';
    return fetch(u.href, { ...opts, headers: { ...(opts.headers || {}), ...(m !== 'GET' && m !== 'HEAD' ? { Origin: srv.base } : {}) } });
  };
  w.AbortController = AbortController;
  w.TextDecoder = TextDecoder;
  w.TextEncoder = TextEncoder;
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.scrollTo = () => {};
  w.print = () => { w.impressions = (w.impressions || 0) + 1; };
  if (!w.HTMLDialogElement.prototype.showModal) {
    w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    w.HTMLDialogElement.prototype.close = function () { if (!this.open) return; this.open = false; this.dispatchEvent(new w.Event('close')); };
  }
  w.URL.createObjectURL = b => { telechargements.push(b); return 'blob:console'; };
  w.URL.revokeObjectURL = () => {};
  const clicLien = w.HTMLAnchorElement.prototype.click;
  w.HTMLAnchorElement.prototype.click = function () { if (this.hasAttribute('download')) telechargements.noms = [...(telechargements.noms || []), this.getAttribute('download')]; else clicLien.call(this); };
  Object.defineProperty(w.navigator, 'clipboard', { configurable: true, value: { writeText: async t => { if (o.pressePapiersRefuse) throw new Error('refusé'); copies.push(t); } } });
  if (o.session) w.sessionStorage.setItem(CLE_SESSION, typeof o.session === 'string' ? o.session : JSON.stringify(o.session));
  if (o.avant) o.avant(w);
  evaluerFichier(dom, path.join(RACINE, 'serveur/console/console.js'));
  const $ = s => w.document.querySelector(s);
  const $$ = s => [...w.document.querySelectorAll(s)];
  const texte = s => ($(s) || {}).textContent || '';
  const cliquer = async (sel, pause = 40) => {
    let el = null;
    await jusqua(() => (el = typeof sel === 'string' ? $(sel) : sel), 3000);
    if (!el) throw new Error('introuvable : ' + sel);
    el.click();
    await attendre(pause);
  };
  const soumettre = async (f, pause = 40) => {
    const el = typeof f === 'string' ? $(f) : f;
    if (!el) throw new Error('formulaire introuvable : ' + f);
    el.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await attendre(pause);
  };
  const saisir = (sel, valeur) => { const el = $(sel); el.value = valeur; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
  // Un bouton d'action posé dans la page et touché (celui d'un écran d'avant, d'un autre état).
  const bouton = async (action, attrs = {}, pause = 60, classe = '') => {
    const b = w.document.createElement('button');
    b.type = 'button';
    if (classe) b.className = classe;
    if (action) b.dataset.action = action;
    for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
    w.document.body.append(b);
    b.click();
    await attendre(pause);
    b.remove();
  };
  // La fiche d'un socle, d'un compte, d'une demande : comme un lien de la page.
  const ficheSocle = id => bouton(null, { 'data-socle': id }, 120, 'lien');
  const ficheCompte = login => bouton(null, { 'data-compte': login }, 120);
  const ficheDemande = n => bouton(null, { 'data-demande': String(n) }, 120);
  // Le dialogue de confirmation : la référence tapée si demandée, puis oui (ou non).
  const confirmer = async (oui = true) => {
    if (!await jusqua(() => $('#confirmer').open, 2000)) throw new Error('pas de confirmation demandée');
    const lab = $('#confirmer-label');
    if (oui && !lab.hidden) { const m = /«\s*(.+?)\s*»/.exec(lab.textContent); $('#confirmer-saisie').value = m ? m[1] : ''; }
    if (oui) await soumettre('#form-confirmer');
    else $('#confirmer').close();
    await attendre(60);
  };
  return { w, $, $$, texte, cliquer, soumettre, saisir, bouton, ficheSocle, ficheCompte, ficheDemande, confirmer, C: w.ConsoleAdmin, surcharges, requetes, telechargements, copies, erreurs };
}

// Une console déjà connectée (jeton d'administration), sur le tableau de bord.
async function connectee(srv, o = {}) {
  const c = ouvrir(srv, { session: { jeton: JETON, type: 'jeton', qui: 'jeton' }, ...o });
  await jusqua(() => c.C.etat.session && !c.$('#espace').hidden, 4000);
  await jusqua(() => c.C.etat.tableau, 3000);
  return c;
}

module.exports = { RACINE, JETON, CLE_SESSION, attendre, jusqua, rep, serveur, ouvrir, connectee };
