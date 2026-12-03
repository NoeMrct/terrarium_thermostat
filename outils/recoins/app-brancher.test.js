'use strict';
/* Ce que l'application écoute du navigateur : l'agent de service (nouvelle
   version proposée, en attente ou installée ensuite, enregistrement refusé,
   notification touchée, changement d'agent), l'installation (bannière gardée
   pour le bouton, refusée, faite), Échap, le changement de langue, les
   raccourcis du manifeste (#scanner, #diagnostic), l'invitation au push.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, serveurFactice, CONFIG_BROKER, CONFIG_COMPTE } = require('./harnais');

const ID = 'terraABC123';
const CONFIG = { broker: CONFIG_BROKER, socles: [{ id: ID, jeton: 'ABCDEFGHIJKLMNOPQRSTUVWX', nom: 'Pythons' }] };

// Un agent de service factice : o.controleur (une page déjà servie par un
// agent), o.attente (une version en attente), o.refus (enregistrement refusé).
function agent(w, o = {}) {
  const cible = () => new w.EventTarget();
  const sw = cible();
  const reg = cible();
  reg.waiting = o.attente ? { postMessage: m => { sw.messagesAgent = (sw.messagesAgent || []).concat(m); } } : null;
  reg.installing = o.installation ? Object.assign(cible(), { state: 'installing' }) : null;
  sw.controller = o.controleur ? {} : null;
  sw.register = () => (o.refus ? Promise.reject(new Error('refusé')) : Promise.resolve(reg));
  sw.ready = Promise.resolve(reg);
  Object.defineProperty(w.navigator, 'serviceWorker', { value: sw, configurable: true });
  sw.reg = reg;
  return sw;
}
async function appli(o = {}) {
  let sw = null;
  const h = creerApp({ adresse: o.adresse, stockage: { 'terrarium.config.v1': o.config || CONFIG }, avant: (w, x) => {
    if (o.agent) sw = agent(w, o.agent);
    if (o.compte) serveurFactice(x, o.serveur || {});
    if (o.avant) o.avant(w, x);
  } });
  h.sw = sw;
  await h.avancer(10);
  return h;
}

test('agent de service : version en attente proposée (puis activée), version installée ensuite (rechargée), enregistrement refusé', async () => {
  const h = await appli({ agent: { attente: true, controleur: true } });
  assert.ok(h.aDit(/nouvelle version/i));
  await h.agirSurMessage();
  assert.deepEqual(h.sw.messagesAgent, ['SKIP_WAITING']);
  // Une version qui s'installe après le chargement : proposée une fois installée, la page servie par un agent.
  const k = await appli({ agent: { installation: true, controleur: true } });
  const w1 = k.sw.reg.installing;
  w1.state = 'activating'; w1.dispatchEvent(new k.w.Event('statechange'));
  assert.ok(!k.aDit(/nouvelle version/i));
  w1.state = 'installed'; w1.dispatchEvent(new k.w.Event('statechange'));
  await k.calme(1);
  assert.ok(k.aDit(/nouvelle version/i));
  await k.agirSurMessage();                           // rien en attente : la page se recharge (jsdom ne le fait pas)
  // Une mise à jour trouvée plus tard, sans agent installé ; puis une sans rien à suivre.
  const w2 = Object.assign(new k.w.EventTarget(), { state: 'installed' });
  k.sw.reg.installing = w2;
  k.sw.reg.dispatchEvent(new k.w.Event('updatefound'));
  k.sw.controller = null;
  w2.dispatchEvent(new k.w.Event('statechange'));
  k.sw.reg.installing = null;
  k.sw.reg.dispatchEvent(new k.w.Event('updatefound'));
  const refus = await appli({ agent: { refus: true } });
  assert.deepEqual(refus.erreursConsole, []);
  // Hors contexte sûr : pas d'agent du tout.
  const nu = await appli({ agent: {}, avant: w => { w.isSecureContext = false; } });
  assert.ok(!nu.aDit(/nouvelle version/i));
});

test('agent de service : notification touchée (socle connu, inconnu, message étranger ; application verrouillée), changement d\'agent', async () => {
  const h = await appli({ agent: { controleur: true } });
  await socleEnLigne(h);
  const message = d => { h.sw.dispatchEvent(new h.w.MessageEvent('message', { data: d })); return h.avancer(20); };
  await message(null);
  await message({ type: 'autre' });
  await message({ type: 'ouvrirSocle', socle: 42 });
  await message({ type: 'ouvrirSocle', socle: 'terraINCONNU' });
  assert.equal(h.doc.body.dataset.vue, 'liste');
  await message({ type: 'ouvrirSocle', socle: ID });
  assert.equal(h.doc.body.dataset.vue, 'socle');
  // Un nouvel agent prend la main : rechargé une fois, pas deux.
  h.sw.dispatchEvent(new h.w.Event('controllerchange'));
  h.sw.dispatchEvent(new h.w.Event('controllerchange'));
  // Première visite (aucun agent avant) : pas de rechargement.
  const neuf = await appli({ agent: {} });
  neuf.sw.dispatchEvent(new neuf.w.Event('controllerchange'));
  // Verrouillée : l'adresse attend le code (et file:// refuse de la réécrire).
  const env = { chiffre: true, sel: 'c2Vs', iv: 'aXY=', donnees: 'ZG9ubsOpZXM=' };
  const verrou = await appli({ agent: {}, config: env });
  verrou.sw.dispatchEvent(new verrou.w.MessageEvent('message', { data: { type: 'ouvrirSocle', socle: ID } }));
  assert.equal(verrou.w.location.hash, `#/${ID}`);
  verrou.w.history.replaceState = () => { throw new verrou.w.DOMException('refusé', 'SecurityError'); };
  verrou.sw.dispatchEvent(new verrou.w.MessageEvent('message', { data: { type: 'ouvrirSocle', socle: 'terraDEF456' } }));
  assert.equal(verrou.w.location.hash, `#/${ID}`);
});

test('installation de l\'application : sans bannière (iPhone), bannière gardée puis acceptée, refusée, installée', async () => {
  const h = await appli();
  await h.cliquer('[data-action="installer"]');
  assert.ok(h.aDit('Safari') || h.messages.length > 0);
  const banniere = (refus) => {
    const ev = new h.w.Event('beforeinstallprompt', { cancelable: true });
    ev.prompt = () => { if (refus) throw new Error('refusé'); h.invite = true; };
    ev.userChoice = Promise.resolve({ outcome: 'accepted' });
    h.w.dispatchEvent(ev);
    return ev;
  };
  const ev = banniere(false);
  assert.equal(ev.defaultPrevented, true);
  assert.equal(h.$('[data-action="installer"]').hidden, false);
  await h.cliquer('[data-action="installer"]');
  assert.equal(h.invite, true);
  assert.equal(h.$('[data-action="installer"]').hidden, true);
  banniere(true);
  await h.cliquer('[data-action="installer"]');
  assert.equal(h.$('[data-action="installer"]').hidden, true);
  banniere(false);
  h.w.dispatchEvent(new h.w.Event('appinstalled'));
  await h.calme(1);
  assert.equal(h.$('[data-action="installer"]').hidden, true);
  assert.ok(h.messages.at(-1).texte);
});

test('clavier, langue, raccourcis du manifeste, invitation au push', async () => {
  const h = await appli();
  h.App.reglagesApp('aide');
  await h.avancer(20);
  const touche = k => { h.doc.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: k, bubbles: true })); return h.avancer(20); };
  await touche('a');
  assert.equal(h.doc.body.dataset.vue, 'reglages');
  await touche('Escape');                             // la page d'aide -> le menu des réglages
  await touche('Escape');                             // le menu -> la liste
  assert.equal(h.doc.body.dataset.vue, 'liste');
  // Dans un socle : de l'accueil, rien ; d'une rubrique, retour à l'accueil.
  h.App.ouvrir(ID);
  await touche('Escape');
  assert.equal(h.doc.body.dataset.vue, 'socle');
  h.App.panneau('general');
  await touche('Escape');
  assert.equal(h.$('#detail [data-r="accueil"]').hidden, false);
  // La langue : une valeur inconnue ne change rien ; l'anglais est gardé (puis la page rechargée).
  h.App.reglagesApp('menu');
  await h.avancer(20);
  const choix = h.$('#langue, #langue-liste');
  h.App.changerLangue('de');
  assert.equal(h.w.localStorage.getItem('terrarium.langue'), 'fr');
  if (choix) { choix.value = 'en'; choix.dispatchEvent(new h.w.Event('change', { bubbles: true })); } else h.App.changerLangue('en');
  assert.equal(h.w.localStorage.getItem('terrarium.langue'), 'en');
  // #scanner : l'ajout d'un socle s'ouvre, le scanner dit qu'il ne peut pas lire ici ; #diagnostic : effacé.
  const scan = await appli({ adresse: 'http://localhost:8080/#scanner' });
  await scan.avancer(400);
  assert.ok(scan.aDit('QR'));
  assert.equal(scan.w.location.hash, '');
  const diag = await appli({ adresse: 'http://localhost:8080/#diagnostic' });
  assert.equal(diag.w.location.hash, '');
  // Le push proposé dans les alertes d'un compte qui le permet, pas encore activé.
  const push = await appli({ compte: true, adresse: 'https://app.exemple.fr/', config: CONFIG_COMPTE });
  await socleEnLigne(push);
  push.App.ouvrir(ID);
  push.App.panneau('alertes');
  await push.avancer(50);
  assert.ok(push.$('#detail [data-action="activerPush"]'));
});
