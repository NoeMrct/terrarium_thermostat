'use strict';
/* L'accueil sans broker et ce qui tourne autour du compte : étapes de
   l'accueil (retour du compte, serveur de l'application injoignable ou sans
   comptes, étape inconnue), broker saisi à la main (serveur sans comptes,
   préfixe vide, essai de connexion réussi, en erreur, sans réponse), compte
   (« Mon compte » en anglais, clé d'accès ajoutée), rattachement refusé puis
   retenté, broker oublié ; socle retiré puis remis (déjà revenu), réessayer
   deux fois, rubriques sans socle ouvert, réglages et stats refusés ;
   groupes, thème, vue compacte et langue avec un stockage qui refuse.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, serveurFactice, zone, CONFIG_BROKER, CONFIG_COMPTE } = require('./harnais');

const ID = 'terraABC123';
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const CONFIG = { broker: CONFIG_BROKER, socles: [{ id: ID, jeton: CODE, nom: 'Pythons' }] };
const META = srv => brut => brut.replace('<meta name="terrarium-serveur" content="">', `<meta name="terrarium-serveur" content="${srv}">`);

async function appli(o = {}) {
  const h = creerApp({ adresse: o.adresse, langue: o.langue, textesEn: o.langue === 'en', html: o.html, mqttAuto: o.mqttAuto,
    stockage: o.config === null ? {} : { 'terrarium.config.v1': o.config || CONFIG, ...(o.stockage || {}) },
    avant: (w, x) => { if (o.serveur) serveurFactice(x, o.serveur); if (o.avant) o.avant(w, x); } });
  await h.avancer(10);
  return h;
}

test('accueil : retour du compte, serveur de l\'application injoignable puis sans comptes, identifiants, étape inconnue, chez moi', async () => {
  // Le serveur de l'application (balise de la page) ne répond pas : son adresse brute.
  const h = await appli({ config: null, html: META('https://srv.exemple.fr'), serveur: { routes: { 'GET /api/infos': () => new Error('Failed to fetch') } } });
  await h.App.accueil('connexion');
  assert.equal(h.$('#b-url').value, 'https://srv.exemple.fr');
  // Il répond, sans comptes par e-mail ni adresse MQTT : celle par défaut.
  h.routes['GET /api/infos'] = () => ({ corps: { serveur: 'terrariums', version: '2.0.0' } });
  await h.App.accueil('connexion');
  assert.equal(h.$('#b-url').value, 'wss://srv.exemple.fr/mqtt');
  await h.App.accueil('identifiants');
  assert.equal(h.doc.activeElement, h.$('#b-user'));
  await h.App.accueil('retourCompte');                 // serveur connu : l'accueil
  await h.App.accueil('compte');                       // aucun compte en cours : l'accueil
  await h.App.accueil('nimporte');
  assert.equal(h.doc.activeElement, h.$('#bienvenue h2'));
  await h.App.accueil('chezMoi');
  assert.equal(h.doc.activeElement, h.$('#chez-moi h2'));
  // Sans serveur connu : le retour du compte mène à l'adresse.
  const sans = await appli({ config: null });
  await sans.App.accueil('retourCompte');
  assert.equal(sans.doc.activeElement, sans.$('#b-url'));
  // Soumettre un compte qu'aucun écran n'a ouvert : l'étape de connexion.
  await sans.App.compteSoumettre();
  assert.equal(sans.doc.activeElement, sans.$('#b-url'));
});

test('broker à la main : serveur sans comptes, compte sans adresse MQTT ni préfixe, wss exigé, préfixe vide ; essai réussi, en erreur, sans réponse', async () => {
  const h = await appli({ config: null, adresse: 'https://app.exemple.fr/', serveur: { routes: { 'GET /api/infos': () => ({ corps: { serveur: 'terrariums', version: '2.0.0' } }) } } });
  h.$('#b-url').value = 'https://srv.exemple.fr';
  await h.App.enregistrerBroker();
  assert.equal(h.$('#b-url').value, 'wss://srv.exemple.fr/mqtt');
  assert.ok(h.aDit('n\'ouvre pas de comptes par e-mail'));
  h.routes['GET /api/infos'] = () => ({ corps: { serveur: 'terrariums', version: '2.0.0', comptes: { email: true } } });
  h.$('#b-url').value = 'https://srv.exemple.fr';
  await h.App.enregistrerBroker();
  assert.equal(h.$('[data-etape-compte="email"]').hidden, false);
  // Un broker sans chiffrement, hors développement : refusé ; l'essai aussi.
  h.$('#b-url').value = 'ws://broker.exemple.fr:9001/mqtt';
  await h.App.enregistrerBroker();
  assert.ok(h.aDit('wss://'));
  const clients = h.clients.length;
  h.App.testerBroker();
  assert.match(h.messages.at(-1).texte, /wss:\/\//);
  assert.equal(h.clients.length, clients);             // aucun essai lancé
  // L'essai : réussi, refusé par le broker, sans réponse.
  h.$('#b-url').value = 'wss://broker.exemple.fr/mqtt';
  h.App.testerBroker();
  await h.avancer(20);
  assert.match(h.messages.at(-1).texte, /Connexion réussie/);
  h.mqttAuto = false;
  h.App.testerBroker();
  h.clients.at(-1).emettre('error', new Error('identifiants incorrects'));
  await h.avancer(20);
  assert.equal(h.messages.at(-1).texte, 'Connexion impossible : identifiants incorrects');
  h.App.testerBroker();
  await h.avancer(9100);
  assert.match(h.messages.at(-1).texte, /^Connexion impossible : /);
  // Enregistré, préfixe laissé vide : « terrarium ».
  h.mqttAuto = true;
  h.$('#b-prefixe').value = '  ';
  await h.App.enregistrerBroker();
  assert.equal(JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).broker.prefixe, 'terrarium');
});

test('compte : « Mon compte » en anglais (clé sans date, compte sans e-mail), clé ajoutée ; rattachement refusé puis retenté ; broker oublié', async () => {
  const w0 = w => {
    w.PublicKeyCredential = function () {};
    w.navigator.credentials = { create: async () => ({ id: 'cle-2', response: { clientDataJSON: new Uint8Array([1]), attestationObject: new Uint8Array([5]) } }) };
  };
  const h = await appli({ langue: 'en', adresse: 'https://app.exemple.fr/', config: CONFIG_COMPTE, avant: w0,
    serveur: { login: 'noe', routes: {
      'GET /api/moi': () => ({ corps: { login: 'noe', socles: [ID] } }),
      'GET /api/cles': () => ({ corps: { cles: [{ id: 'k1', nom: 'Téléphone' }, { id: 'k2', nom: 'Ordinateur', cree: '2026-11-01T10:00:00Z', vu: '2026-11-19T10:00:00Z' }] } }),
      'POST /api/cles/options': () => ({ corps: { options: { challenge: 'AAAA', user: { id: 'AAAA', name: 'noe', displayName: 'noe' }, rp: { name: 'Terrariums' }, pubKeyCredParams: [] } } }),
      'POST /api/cles': () => ({ corps: { ok: true } })
    } } });
  await h.App.monCompte();
  await h.avancer(20);
  const dlg = h.$('#dlg-compte') || h.$('dialog[open]');
  assert.match(dlg.textContent, /noe/);
  assert.match(dlg.textContent, /19\/11\/2026/);
  await h.App.actionCompte('ajouterCle');
  await h.avancer(50);
  assert.ok(h.messages.length);
  // Un socle ajouté hors de l'assistant : le serveur refuse de le rattacher ; « Réessayer », refusé puis accepté.
  let rattache = 0;
  h.routes['POST /api/socles/revendiquer'] = () => (rattache++ < 2 ? { statut: 409, corps: { erreur: 'déjà rattaché ailleurs' } } : { corps: { ok: true, socles: [ID, 'terraDEF456'] } });
  h.$('#a-id').value = 'terraDEF456'; h.$('#a-jeton').value = CODE; h.$('#a-nom').value = '';
  h.App.ajouterSocle();
  await h.avancer(50);
  assert.match(h.messages.at(-1).texte, /déjà rattaché ailleurs/);
  await h.agirSurMessage();
  await h.avancer(20);
  assert.match(h.messages.at(-1).texte, /déjà rattaché ailleurs/);
  h.repondre((id, c) => (c.action === 'etat' ? { ok: false, erreur: 'occupé' } : undefined));     // la relecture qui suit échoue sans bruit
  await h.App.revendiquer('terraDEF456');
  await h.avancer(20);
  assert.equal(h.messages.at(-1).texte, 'Base attached to your account on the server.');      // l'appli est en anglais
  await h.App.revendiquer('terraINCONNU');               // pas dans la liste : rien
  // Oublier le broker : annulé, puis fait.
  let p = h.App.oublierBroker();
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="non"]');
  await p;
  assert.ok(JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).broker);
  p = h.App.oublierBroker();
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="oui"]');
  await p;
  assert.equal(JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).broker, null);
  assert.equal(h.doc.body.dataset.vue, 'broker');
});

test('socles : retiré puis remis (déjà revenu entre-temps, relecture refusée), réessayer deux fois, rubriques sans socle ouvert, réglages et stats refusés', async () => {
  const h = await appli();
  h.repondre((id, c) => (c.action === 'etat' ? { ok: false, erreur: 'occupé' } : (['globaux', 'stats'].includes(c.action) ? { ok: false, erreur: 'non' } : undefined)));
  await socleEnLigne(h);
  h.App.ouvrir(ID);
  h.App.panneau('general');
  await h.avancer(50);
  assert.ok(h.$('#detail .squelette-bloc'));           // réglages refusés : toujours en attente
  h.App.retirerSocle();
  await h.avancer(20);
  const annuler = h.$('#message button');
  await h.agirSurMessage();
  await h.avancer(20);
  assert.equal(JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).socles.length, 1);
  // Retiré encore ; revenu par un autre chemin avant l'annulation : rien en double.
  h.App.ouvrir(ID);
  h.App.retirerSocle();
  await h.avancer(20);
  const annuler2 = h.$('#message button');
  h.$('#a-id').value = ID; h.$('#a-jeton').value = CODE; h.$('#a-nom').value = 'Pythons';
  h.App.ajouterSocle();
  annuler2.click();
  await h.avancer(20);
  assert.equal(JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).socles.length, 1);
  assert.ok(annuler);
  // Hors ligne, muet : « Réessayer » deux fois de suite n'envoie qu'une demande.
  const muet = await appli({ stockage: { 'terrarium.dernier.v1': { [ID]: { t: Date.parse('2026-11-20T09:00:00Z'), zones: [zone(0), zone(1)] } } } });
  muet.App.ouvrir(ID);
  await muet.avancer(20);
  const avant = muet.commandes('etat').length;
  await muet.cliquer('#detail [data-action="reessayerSocle"]');
  await muet.cliquer('#detail [data-action="reessayerSocle"]');
  assert.equal(muet.commandes('etat').length, avant + 1);
  // Le délai passé, toujours muet : la carte rend la main ; un socle qui répond enfin, aussi.
  await muet.avancer(9000);
  const reessayer = muet.$('#detail [data-action="reessayerSocle"]');
  assert.ok(reessayer && !reessayer.disabled);
  muet.repondre((id, cmd) => (cmd && cmd.action === 'etat' ? { zones: [zone(0), zone(1)] } : undefined));
  await muet.cliquer('#detail [data-action="reessayerSocle"]');
  await muet.avancer(100);
  assert.equal(muet.commandes('etat').length, avant + 2);
  // Une rubrique demandée sans socle ouvert ; des courbes demandées de même.
  const vide = await appli();
  vide.App.panneau('general');
  vide.doc.body.insertAdjacentHTML('beforeend', '<button type="button" id="c6" data-action="courbes" data-heures="6"></button>');
  await vide.cliquer('#c6');
  assert.deepEqual(vide.commandes('historique'), []);
});

test('organiser et préférences : nouveau groupe (nom déjà pris), thème, vue compacte et langue avec un stockage qui refuse', async () => {
  const h = await appli({ config: { ...CONFIG, groupes: ['Groupe 2'] } });
  h.App.nouveauGroupe();
  assert.deepEqual(JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).groupes, ['Groupe 2', 'Groupe 3']);
  h.stockageRefuse(['setItem', 'removeItem'], ['terrarium.theme', 'terrarium.compacte', 'terrarium.langue']);
  for (const v of ['sombre', 'auto']) h.App.theme(v);
  for (const v of [true, false]) h.App.vueCompacte(v);
  h.App.changerLangue('en');
  await h.avancer(20);
  assert.deepEqual(h.erreursConsole, []);
});
