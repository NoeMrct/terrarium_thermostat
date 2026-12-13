'use strict';
/* Le démarrage et ce qui l'entoure : stockage qui refuse tout, langue du
   navigateur absente, configuration illisible ou incomplète, réglages
   illisibles, Trusted Types ; adresses (réglages, zone, socle inconnu,
   adresse illisible, historique déjà à nous, historique qui refuse,
   étiquette et invitation dans l'adresse, #/technique) ; serveur (broker
   ailleurs qu'en /mqtt, adresse illisible, /api/infos absent, réponses sans
   JSON ni socles, partages, invitations, demandes d'accès du support) ;
   messages du broker malformés ; boutons et champs du reste de l'appli.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, serveurFactice, zone, CONFIG_BROKER, CONFIG_COMPTE } = require('./harnais');

const ID = 'terraABC123';
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const CONFIG = { broker: CONFIG_BROKER, socles: [{ id: ID, jeton: CODE, nom: 'Pythons' }] };

async function appli(o = {}) {
  const stockage = o.brut !== undefined ? { 'terrarium.config.v1': o.brut, ...(o.stockage || {}) } : (o.config === null ? (o.stockage || {}) : { 'terrarium.config.v1': o.config || CONFIG, ...(o.stockage || {}) });
  const h = creerApp({ adresse: o.adresse, langue: o.langue, textesEn: o.langue === 'en', stockage,
    avant: (w, x) => { if (o.serveur) serveurFactice(x, o.serveur); if (o.avant) o.avant(w, x); } });
  await h.avancer(10);
  return h;
}
const vue = h => h.doc.body.dataset.vue;
const config = h => JSON.parse(h.w.localStorage.getItem('terrarium.config.v1'));

test('démarrage : stockage qui refuse tout, langue du navigateur absente, configuration illisible, sans socles, réglages de verrou illisibles', async () => {
  const refus = await appli({ langue: null, avant: w => {
    w.Storage.prototype.getItem = () => { throw new w.DOMException('refusé', 'SecurityError'); };
    Object.defineProperty(w.navigator, 'language', { value: undefined, configurable: true });
  } });
  assert.equal(refus.doc.documentElement.lang, 'fr');
  assert.equal(vue(refus), 'broker');                  // pas de configuration lisible : l'accueil
  refus.App.reglagesApp('menu');                        // vue compacte, thème : leurs valeurs par défaut
  await refus.avancer(20);
  for (const brut of ['{pas du json', '42', JSON.stringify({ broker: CONFIG_BROKER })]) {
    const h = await appli({ brut });
    assert.ok(['broker', 'liste'].includes(vue(h)), brut);
  }
  const sansSocles = await appli({ brut: JSON.stringify({ broker: CONFIG_BROKER }) });
  assert.equal(vue(sansSocles), 'liste');
  const verrou = await appli({ stockage: { 'terrarium.verrou.min': 'beaucoup' } });
  assert.deepEqual(verrou.erreursConsole, []);
});

test('démarrage : Trusted Types (politique refusée, ou acceptée), dernier état non gardé, version.json injoignable', async () => {
  const refusee = await appli({ avant: w => { w.trustedTypes = { createPolicy: () => { throw new Error('politique en double'); } }; } });
  assert.equal(vue(refusee), 'liste');
  const politiques = [];
  const acceptee = await appli({ avant: w => {
    w.trustedTypes = { createPolicy: (nom, p) => { politiques.push(nom); return { createHTML: p.createHTML, createScriptURL: p.createScriptURL }; } };
    const sw = new w.EventTarget(); sw.controller = null; sw.register = async () => new w.EventTarget(); sw.ready = new Promise(() => {});
    Object.defineProperty(w.navigator, 'serviceWorker', { value: sw, configurable: true });
  } });
  assert.deepEqual(politiques, ['terrarium']);
  assert.equal(vue(acceptee), 'liste');
  // Le dernier état ne peut pas être gardé (stockage plein) : rien ne casse.
  acceptee.stockageRefuse(['setItem'], ['terrarium.dernier.v1']);
  await socleEnLigne(acceptee);
  await acceptee.avancer(20);
  assert.equal(acceptee.w.localStorage.getItem('terrarium.dernier.v1'), null);
  // version.json : fetch qui lève tout de suite.
  const sansFetch = await appli({ avant: w => { const f = w.fetch; w.fetch = (u, o) => { if (String(u).includes('version.json')) throw new TypeError('bloqué'); return f(u, o); }; } });
  assert.equal(vue(sansFetch), 'liste');
});

test('adresses : réglages (page connue ou non), zone, socle inconnu, adresse illisible, historique déjà à nous, historique qui refuse', async () => {
  const exports = await appli({ adresse: 'http://localhost:8080/#/reglages/exports' });
  assert.equal(vue(exports), 'reglages');
  assert.ok(exports.$('#reglages [data-action="exCsv"]'));
  const inconnue = await appli({ adresse: 'http://localhost:8080/#/reglages/nimporte' });
  assert.equal(inconnue.w.location.hash, '#/reglages');
  const zone2 = await appli({ adresse: `http://localhost:8080/#/${ID}/zone/2` });
  await socleEnLigne(zone2);
  zone2.w.dispatchEvent(new zone2.w.PopStateEvent('popstate'));
  await zone2.avancer(20);
  assert.ok(zone2.$('#detail .clim[data-z="1"]'));
  const illisible = await appli({ adresse: 'http://localhost:8080/#/%E0%A4%A' });
  assert.equal(vue(illisible), 'liste');
  // Rechargée sur une entrée déjà à nous : ses parents sont déjà dans l'historique.
  const recharge = await appli({ adresse: `http://localhost:8080/#/${ID}/courbes`, avant: w => { w.history.replaceState({ terrarium: true, avant: '#/' }, '', w.location.href); } });
  assert.equal(recharge.w.history.length, 1);
  // Un historique qui refuse d'écrire (file:// d'un vieux navigateur) : l'écran change quand même.
  const refus = await appli({ adresse: `http://localhost:8080/#/${ID}`, avant: w => {
    w.history.pushState = () => { throw new w.DOMException('refusé', 'SecurityError'); };
    w.history.replaceState = () => { throw new w.DOMException('refusé', 'SecurityError'); };
  } });
  assert.equal(vue(refus), 'socle');
  refus.App.panneau('general');
  await refus.avancer(20);
  assert.equal(refus.$('#detail [data-r="accueil"]').hidden, true);
  // Un socle inconnu demandé : la liste, et la commande refusée sans bruit.
  const inc = await appli();
  inc.App.ouvrir('terraINCONNU');
  await inc.avancer(20);
  assert.equal(vue(inc), 'liste');
  // Le bouton « Tous les socles » d'une rubrique : la liste directement.
  inc.App.ouvrir(ID);
  inc.App.panneau('general');
  await inc.cliquer('#vue-socle [data-action="montrer"][data-vue="liste"]');
  assert.equal(vue(inc), 'liste');
});

test('adresses au démarrage : étiquette (lisible ou non), invitation sans code de réglage, #scanner, #/technique sans broker, préfixe absent', async () => {
  const etiquette = await appli({ adresse: `http://localhost:8080/#a/terraDEF456/${CODE}`, avant: w => { w.history.replaceState = () => { throw new Error('file://'); }; } });
  assert.equal(vue(etiquette), 'installation');
  assert.equal(etiquette.$('#a-id').value, 'terraDEF456');
  for (const faux of [`#a/%E0%A4%A/${CODE}`, `#a/ab+c/${CODE}`]) {
    const h = await appli({ adresse: 'http://localhost:8080/' + faux });
    assert.equal(vue(h), 'liste', faux);
  }
  const inv = await appli({ adresse: 'http://localhost:8080/#i/INVITATION-0001-ABCDEFGH', avant: w => { w.history.replaceState = () => { throw new Error('file://'); }; } });
  assert.equal(vue(inv), 'liste');
  // Sans broker : l'invitation attend la connexion, l'accueil le dit.
  const invSans = await appli({ config: null, adresse: 'http://localhost:8080/#i/INVITATION-0001-ABCDEFGH' });
  assert.equal(invSans.$('#bienvenue-etiquette').hidden, false);
  const scan = await appli({ adresse: 'http://localhost:8080/#scanner', avant: w => { w.history.replaceState = () => { throw new Error('file://'); }; } });
  await scan.avancer(400);
  const technique = await appli({ config: null, adresse: 'http://localhost:8080/#/technique' });
  assert.equal(technique.doc.body.dataset.accueil, 'technique');
  // L'adresse technique tapée après coup : le formulaire du broker, le curseur dans l'adresse.
  const tard = await appli({ config: null });
  assert.equal(tard.doc.body.dataset.accueil, 'bienvenue');
  const retour = () => tard.w.dispatchEvent(new tard.w.PopStateEvent('popstate'));
  retour();                                              // autre adresse : rien
  tard.w.history.pushState(null, '', '#/technique');
  retour();
  await tard.avancer(20);
  assert.equal(tard.doc.body.dataset.accueil, 'technique');
  assert.equal(tard.doc.activeElement, tard.$('#b-url'));
  retour();                                              // déjà là : rien de plus
  assert.equal(tard.doc.body.dataset.accueil, 'technique');
  const sansPrefixe = await appli({ config: { broker: { url: 'ws://localhost:9001/mqtt' }, socles: [] } });
  assert.equal(sansPrefixe.$('#b-prefixe').value, 'terrarium');
});

test('serveur : broker ailleurs qu\'en /mqtt, adresse illisible, aucun broker, /api/infos absent, réponse sans JSON, sessions sans socles', async () => {
  const ailleurs = await appli({ config: { ...CONFIG, broker: { ...CONFIG_BROKER, url: 'wss://broker.exemple.fr/ws' }, serveur: { jeton: 'J' } } });
  await ailleurs.avancer(20);
  assert.ok(!ailleurs.requetes.some(r => r.chemin === '/api/infos'));   // pas un serveur Terrariums : jamais sondé
  const illisible = await appli({ config: { ...CONFIG, broker: { ...CONFIG_BROKER, url: 'wss://' } } });
  illisible.App.reglagesApp('menu');
  await illisible.avancer(20);
  assert.match(illisible.texte('#reglages'), /wss:\/\//);
  // /api/infos absent : pas de serveur ; puis un serveur dont la session n'a pas de socles.
  const k = await appli({ adresse: 'https://app.exemple.fr/', config: { ...CONFIG, broker: { url: 'wss://srv.exemple.fr/mqtt', user: 'noe', pass: 'secret', prefixe: 'terrarium' }, serveur: { jeton: null } },
    serveur: { routes: { 'GET /api/infos': () => ({ statut: 404, corps: {} }) } } });
  await k.avancer(20);
  assert.ok(!k.requetes.some(r => r.chemin === '/api/session'));
  const s = await appli({ adresse: 'https://app.exemple.fr/', config: { ...CONFIG, broker: { url: 'wss://srv.exemple.fr/mqtt', user: 'noe', pass: 'secret', prefixe: 'terrarium' }, serveur: { jeton: null } },
    serveur: { routes: { 'POST /api/session': () => ({ corps: { jeton: 'JS', login: 'noe' } }), 'GET /api/moi': () => new Error('Failed to fetch') } } });
  await s.avancer(50);
  assert.deepEqual(config(s).serveur.socles, []);
  // Compte par e-mail dont /api/moi ne liste pas de socles ; une réponse qui n'est pas du JSON.
  const c = await appli({ adresse: 'https://app.exemple.fr/', config: CONFIG_COMPTE, serveur: { routes: {
    'GET /api/moi': () => ({ corps: { login: 'noe@exemple.fr' } }), 'GET /api/cles': () => ({ statut: 200, corps: 'pas du json' }) } } });
  await c.avancer(50);
  assert.deepEqual(config(c).serveur.socles, []);
  await c.App.monCompte();
  await c.avancer(20);
  assert.ok(c.messages.length);
});

test('serveur : partages (donné, retiré, rendu), invitations (lecture, réglage, refusée), demandes du support (panne, liste absente, socle sans nom ou inconnu)', async () => {
  const conf = { ...CONFIG_COMPTE, socles: [{ id: ID, jeton: CODE, nom: 'Pythons' }, { id: 'terraDEF456', jeton: '', nom: 'Chez Lucas', partage: { droit: 'lecture' } }, { id: 'terra777777', jeton: '', partage: { droit: 'lecture' } }] };
  let moi = { login: 'noe@exemple.fr', socles: [ID, 'terra777777'], partages: { [ID]: { droit: 'reglage' } } };
  const h = await appli({ adresse: `https://app.exemple.fr/#i/INVITATION-0001-ABCDEFGH/${CODE}`, config: conf, serveur: { routes: {
    'GET /api/moi': () => ({ corps: moi }),
    'POST /api/invitations/accepter': () => ({ corps: { socle: 'terra999999', droit: 'reglage' } }),
    'GET /api/support/acces': () => ({ corps: { acces: [{ id: 'terra777777', demandeAcces: { t: 1 } }, { id: 'terraINCONNU', demandeAcces: { t: 2 } }, { id: ID }] } })
  } } });
  await h.avancer(50);
  const socles = config(h).socles;
  assert.deepEqual(socles.find(s => s.id === ID).partage, { droit: 'reglage', jusqua: null });
  assert.deepEqual(socles.find(s => s.id === 'terraDEF456').partage, { droit: 'retire' });
  assert.equal(socles.find(s => s.id === 'terra777777').partage, undefined);
  assert.ok(socles.find(s => s.id === 'terra999999'));          // l'invitation acceptée
  await h.App.verifierSupport();
  await h.avancer(20);
  assert.match(h.messages.at(-1).texte, /terraINCONNU|terra777777/);
  // Le support : serveur en panne, puis une réponse sans liste.
  h.routes['GET /api/support/acces'] = () => new Error('Failed to fetch');
  await h.App.verifierSupport();
  h.routes['GET /api/support/acces'] = () => ({ corps: {} });
  await h.App.verifierSupport();
  // Une invitation en lecture, existante ; une refusée.
  moi = { login: 'noe@exemple.fr', socles: [ID] };
  const l = await appli({ adresse: 'https://app.exemple.fr/#i/INVITATION-0002-ABCDEFGH', config: CONFIG_COMPTE, serveur: { routes: {
    'POST /api/invitations/accepter': () => ({ corps: { socle: ID, droit: 'lecture', jusqua: '2026-12-31', socles: [ID] } }) } } });
  await l.avancer(50);
  assert.ok(l.aDit(/recevoir ses alertes/));
  const r = await appli({ adresse: 'https://app.exemple.fr/#i/INVITATION-0003-ABCDEFGH', config: CONFIG_COMPTE, serveur: { routes: {
    'POST /api/invitations/accepter': () => ({ statut: 410, corps: { erreur: 'invitation expirée' } }) } } });
  await r.avancer(50);
  assert.match(r.messages.at(-1).texte, /invitation expirée/);
  // Un autre broker enregistré pendant la connexion : l'ancienne liaison est fermée.
  const b = await appli();
  const avant = b.clients.at(-1);
  b.$('#b-url').value = 'ws://localhost:9001/mqtt';
  await b.App.enregistrerBroker();
  assert.equal(avant.fini, true);
});

test('messages du broker malformés ou partiels : serveur, zones, défauts, santé, mise à jour, réponses, retour d\'un socle', async () => {
  const h = await appli();
  await socleEnLigne(h, { zones: [zone(0), zone(1)] });
  const pub = (s, c) => h.publier(`terrarium/${ID}/${s}`, c);
  await h.publier('terrarium/serveur', 'pas du json');
  await pub('zone1/etat', 'null');
  await pub('zone1/etat', '{illisible');
  await pub('zone2/etat', JSON.stringify(zone(1, { defaut: true, defaut_libelle: 'SONDE' })));
  await h.avancer(20);
  await pub('zone2/etat', JSON.stringify(zone(1, { defaut: 1, defaut_libelle: 'OK' })));
  await pub('sante', '{illisible');
  await pub('sante', 'null');
  await pub('maj', '{illisible');
  // Une réponse refusée sans motif : « refusé ».
  h.repondre((id, c) => (c.action === 'reset' ? { ok: false } : undefined));
  h.App.ouvrir(ID);
  await h.App.action('reset');
  await h.avancer(20);
  assert.ok(h.messages.at(-1).erreur);
  // Parti en direct, revenu en direct : dit.
  h.bus.publier(`terrarium/${ID}/statut`, 'hors ligne', { retain: true });
  await h.avancer(20);
  h.bus.publier(`terrarium/${ID}/statut`, 'en ligne', { retain: true });
  await h.avancer(20);
  assert.ok(h.aDit('Pythons'));
  assert.deepEqual(h.erreursConsole, []);
});

test('liste et accueil : socle muet, hors ligne avec son adresse IP, protocole plus récent, deux socles en alerte, accès retiré, résumés des rubriques', async () => {
  const conf = { ...CONFIG, socles: [{ id: ID, jeton: CODE, nom: 'Pythons' }, { id: 'terraDEF456', jeton: CODE, nom: 'Boas' }, { id: 'terra777777', jeton: '', nom: 'Retiré', partage: { droit: 'retire' } }] };
  const h = await appli({ config: conf });
  await socleEnLigne(h, { zones: [zone(0, { defaut: 'SONDE' }), zone(1)], sante: { ip: '192.168.1.20' } });
  await socleEnLigne(h, { id: 'terraDEF456', proto: 9, zones: [zone(0, { defaut: 'SONDE' }), zone(1)] });
  await h.avancer(20);
  assert.match(h.texte('#bandeau-liste'), /2 socles/);
  // Un protocole plus récent que l'application : le dire sur sa fiche.
  h.App.ouvrir('terraDEF456');
  await h.avancer(20);
  assert.match(h.texte('#detail [data-r="entete"]'), /mets à jour l'application/);
  // Muet depuis plus de deux minutes et demie : « silencieux », dans la liste et sur sa fiche.
  h.App.ouvrir(ID);
  await h.avancer(160000);
  assert.match(h.texte('#detail [data-r="horsligne"]'), /n'a rien publié/);
  h.App.montrer('liste');
  await h.avancer(20);
  assert.match(h.texte('#socles'), /silencieux|rien publié|min/i);
  // Hors ligne : la carte donne l'adresse IP de sa page locale.
  h.App.ouvrir(ID);
  h.bus.publier(`terrarium/${ID}/statut`, 'hors ligne', { retain: true });
  await h.avancer(20);
  assert.equal(h.$('#detail [data-r="horsligne"] a').getAttribute('href'), 'http://192.168.1.20/');
  // Un socle dont l'accès a été retiré : « accès retiré ».
  h.App.ouvrir('terra777777');
  await h.avancer(20);
  assert.ok(h.$('#detail [data-r="entete"] .badge.warn'));
  // Alertes en attente et plages actives : l'en-tête de l'accueil et les résumés des rubriques le disent.
  h.repondre((id, c) => (c.action === 'programme' ? { actif: true, weekend: false, semaine: [{ debut: 480, nom: 'A', consignes: [30, 26] }], weekEnd: [{ debut: 480, nom: 'A', consignes: [30, 26] }] } : undefined));
  h.App.ouvrir('terraDEF456');
  await h.publier('terrarium/terraDEF456/reponse', { req: 'x', ok: true, zones: [zone(0), zone(1)], uptime: 1, alertesEnAttente: 2 });
  await h.avancer(20);
  assert.match(h.texte('#detail [data-r="entete"] .badge.warn'), /2 alerte/);
  h.App.panneau('programme');
  await h.avancer(50);
  assert.match(h.texte('#detail [data-r="prog-plages"]'), /1 plages/);
  h.App.panneau('menu');
  await h.avancer(20);
  assert.match(h.texte('#detail [data-r="s-alertes"]'), /2 alerte/);
  // La vue compacte : un socle muet y est dit muet.
  const c = await appli({ stockage: { 'terrarium.compacte': '1' } });
  await socleEnLigne(c);
  await c.avancer(160000);
  assert.match(c.texte('#socles'), /min/);
});

test('boutons et champs : commandes (acceptée, grisée hors ligne, en lecture seule), rubrique en lecture seule, clic hors de tout, réglages de l\'écran de connexion et du verrou', async () => {
  const conf = { ...CONFIG, socles: [{ id: ID, jeton: CODE, nom: 'Pythons' }, { id: 'terraDEF456', jeton: '', nom: 'Chez Lucas', partage: { droit: 'lecture' } }] };
  const h = await appli({ config: conf, avant: w => { w.Notification.permission = 'default'; } });
  await socleEnLigne(h);
  h.repondre((id, c) => (c.action === 'entretien' ? { zonesSimultanees: 0 } : undefined));
  h.App.ouvrir(ID);
  await h.avancer(20);
  // L'entretien : le tiroir demande la durée, puis la commande part.
  await h.cliquer('#detail [data-action="entretien"]');
  assert.ok(h.$('#dlg-entretien').open);
  await h.cliquer('#dlg-entretien [data-action="entretienFermer"]');
  assert.ok(!h.$('#dlg-entretien').open);
  assert.equal(h.commandes('entretien').length, 0);
  await h.cliquer('#detail [data-action="entretien"]');
  await h.cliquer('#dlg-entretien [data-action="entretienDuree"][data-minutes="30"]');
  await h.avancer(20);
  assert.deepEqual(h.commandes('entretien').map(c => c.minutes), [30]);
  // Hors ligne : la commande est grisée, un appui dit pourquoi.
  h.bus.publier(`terrarium/${ID}/statut`, 'hors ligne', { retain: true });
  await h.avancer(20);
  await h.cliquer('#detail [data-action="entretien"]');
  assert.equal(h.messages.at(-1).texte, 'Réglable au retour du socle');
  assert.ok(!h.$('#dlg-entretien').open);
  // En lecture seule : lever un défaut, ouvrir une rubrique qui règle le socle.
  h.App.ouvrir('terraDEF456');
  await socleEnLigne(h, { id: 'terraDEF456', zones: [zone(0, { defaut: 'SONDE' }), zone(1)] });
  await h.avancer(20);
  await h.cliquer('#detail [data-action="cmd"][data-cmd="reset"]');
  assert.match(h.messages.at(-1).texte, /lecture seule/);
  assert.equal(h.commandes('reset').length, 0);
  await h.cliquer('#detail .onglet[data-nom="menu"]');
  await h.avancer(20);
  await h.cliquer('#detail .rubrique[data-nom="general"]');
  assert.match(h.messages.at(-1).texte, /lecture seule/);
  assert.equal(h.texte('#titre-feuille'), 'Réglages');
  // Un clic sur le document lui-même, un changement sur un champ sans identifiant.
  h.doc.dispatchEvent(new h.w.MouseEvent('click', { bubbles: true }));
  h.doc.body.insertAdjacentHTML('beforeend', '<select id="" class="libre"><option>a</option></select>');
  h.$('select.libre').dispatchEvent(new h.w.Event('change', { bubbles: true }));
  // Les notifications du navigateur demandées depuis les alertes.
  h.App.ouvrir(ID);
  h.App.panneau('alertes');
  await h.avancer(20);
  await h.cliquer('#detail [data-action="notifications"]');
  await h.avancer(20);
  // Les réglages de l'appli : oublier le broker (annulé), verrou (délai), tout effacer (annulé).
  h.App.reglagesApp('menu');
  await h.avancer(20);
  await h.cliquer('#reglages [data-action="oublierBroker"]');
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="non"]');
  await h.cliquer('#reglages [data-action="effacerTout"]');
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="non"]');
  assert.ok(config(h).broker);
  const delai = h.$('#verrou-min');
  delai.value = '15'; delai.dispatchEvent(new h.w.Event('change', { bubbles: true }));
  assert.equal(h.w.localStorage.getItem('terrarium.verrou.min'), '15');
  // Retirer un socle sans socle ouvert : rien.
  const k = await appli();
  k.App.retirerSocle();
  assert.equal(config(k).socles.length, 1);
  // Tout effacer : stockage qui refuse, sans IndexedDB.
  k.stockageRefuse(['removeItem']);
  const p = k.App.effacerTout();
  await k.calme(2);
  await k.cliquer('#dlg-confirm [data-dlg="oui"]');
  await p;
  // L'écran de connexion : renvoyer le code, passer au mot de passe, fermer l'assistant.
  const c = await appli({ config: null, adresse: 'https://app.exemple.fr/', serveur: { routes: { 'GET /api/infos': () => ({ corps: { serveur: 'terrariums', version: '2.0.0', comptes: { email: true } } }) } } });
  c.$('#b-url').value = 'https://app.exemple.fr';
  await c.App.enregistrerBroker();
  c.$('#c-email').value = 'noe@exemple.fr';
  await c.App.compteSoumettre();
  await c.cliquer('[data-action="compteRenvoyer"]');
  await c.cliquer('[data-action="compteMotDePasse"]');
  assert.equal(vue(c), 'broker');
});
