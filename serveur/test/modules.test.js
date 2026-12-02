'use strict';
/* Les petits modules du serveur, pris seuls, dans ce que les bancs de bout en
   bout ne font pas passer : valeurs par défaut (journal, horloge, nom des
   zones), code d'appairage relu au coffre sans trace, file des commandes en
   attente pleine, comptes (sauvegarde différée, fiche avec clés et
   abonnements, invitations, export avec partages reçus), points d'avant
   l'enrichissement agrégés, socle qui revient après un trou.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Carnets } = require('../lib/carnets');
const { Coffre } = require('../lib/coffre');
const { Commandes } = require('../lib/commandes');
const { Comptes } = require('../lib/comptes');
const { agreger, Historique } = require('../lib/historique');
const { Rapatriement } = require('../lib/rapatriement');

const dossierTemp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-modules-'));
const CLE = 'jeton-d-administration-de-test-assez-long';

test('carnets et coffre : leurs valeurs par défaut', () => {
  const c = new Carnets({ comptes: null, historique: null });
  assert.doesNotThrow(() => c.journal('rien'));
  assert.equal(c.nomZone('terraA1B2C3', 1), 'Zone 2');
  const d = dossierTemp();
  const coffre = new Coffre(d, { cleSecrete: CLE });
  coffre.ecrire('terraA1B2C3', { code: 'ABCDEF0123456789ABCDEF01', web: { utilisateur: 'admin', motDePasse: 'mot-de-passe-web' } }, 'atelier:noe');
  assert.equal(coffre.code('terraA1B2C3'), 'ABCDEF0123456789ABCDEF01', 'relu pour une vérification du serveur');
  assert.equal(coffre.code('terraZZZZZZ'), null);
  assert.match(coffre.resume('terraA1B2C3').maj, /^\d{4}-\d\d-\d\dT/, 'daté par l\'horloge par défaut');
});

test('commandes : la file des réponses attendues ne déborde pas', () => {
  const notes = [];
  const c = new Commandes({ evenements: { noter: (id, type, d) => notes.push(d) }, delaiMs: 60000 });
  for (let i = 0; i <= 2000; i++) c.surTrafic('terraA1B2C3', 'cmd', JSON.stringify({ req: `r${i}`, action: 'consigne', zone: 1, valeur: 28 }), {});
  assert.equal(notes.length, 1, 'la plus ancienne sort, notée sans réponse');
  assert.equal(notes[0].sansReponse, true);
  assert.equal(c.attentes.size, 2000);
  c.arreter();
});

test('comptes : sauvegarde différée, fiche complète, invitations, export avec partages', async () => {
  const d = dossierTemp();
  const c = new Comptes(d);
  c.ajouterUtilisateur('noe@exemple.fr', 'mot-de-passe-long');
  c.ajouterUtilisateur('emma@exemple.fr', 'mot-de-passe-long');
  c.attribuerSocle('noe@exemple.fr', 'terraA1B2C3');
  // Deux abonnements, le second remplace le premier au même endpoint.
  c.ajouterAbonnementPush('noe@exemple.fr', { endpoint: 'https://push.exemple.fr/1', keys: {} }, 'téléphone');
  c.ajouterAbonnementPush('noe@exemple.fr', { endpoint: 'https://push.exemple.fr/1', keys: {} }, 'téléphone, réinstallé');
  c.ajouterCle('noe@exemple.fr', { id: 'CLEdEssai_0123456789', jwk: { kty: 'EC' }, alg: -7, nom: 'Téléphone' });
  const fiche = c.detailUtilisateur('noe@exemple.fr');
  assert.deepEqual(fiche.clesAcces.map(x => x.nom), ['Téléphone']);
  assert.deepEqual(fiche.notificationsPush.map(x => x.appareil), ['téléphone, réinstallé']);
  // Deux invitations pour le même socle ; une annulée, une introuvable.
  const i1 = c.creerInvitation('noe@exemple.fr', 'terraA1B2C3', { droit: 'lecture', jours: 7 });
  c.creerInvitation('noe@exemple.fr', 'terraA1B2C3', { droit: 'reglage' });
  assert.equal(c.annulerInvitation('terraA1B2C3', 'introuvable12'), false);
  assert.equal(c.accepterInvitation('emma@exemple.fr', i1.code).socle, 'terraA1B2C3');
  const exp = c.exporter('emma@exemple.fr');
  assert.equal(exp.partagesRecus.terraA1B2C3.droit, 'lecture');
  assert.match(exp.partagesRecus.terraA1B2C3.jusqua, /^\d{4}-/);
  // Sauvegarde différée : écrite d'elle-même deux secondes plus tard.
  const f = path.join(d, 'comptes.json');
  const avant = fs.statSync(f).mtimeMs;
  c.utilisateur('noe@exemple.fr').noms = { terraA1B2C3: 'Salon' };
  c.sauverBientot();
  c.sauverBientot();                          // déjà prévue : une seule écriture
  await new Promise(r => setTimeout(r, 2200));
  assert.ok(fs.statSync(f).mtimeMs > avant);
  assert.equal(new Comptes(d).utilisateur('noe@exemple.fr').noms.terraA1B2C3, 'Salon');
});

test('historique : des points d\'avant l\'enrichissement agrégés restent à cinq colonnes', () => {
  const lot = [[1700000000, 2500, 2600, null, null], [1700000060, 2510, 2600, null, null]];
  assert.deepEqual(agreger(1700000000, lot), [1700000000, 2505, 2600, null, null]);
  assert.equal(Historique.COLONNES, undefined, 'plus de copie des colonnes sur la classe');
});

test('rapatriement : un socle qui revient après un trou, ses minutes redemandées', async () => {
  const d = dossierTemp();
  const h = new Historique(d);
  const maintenant = Date.now();
  const debut = Math.floor(maintenant / 1000) - 3 * 3600;
  const pts = [];
  for (let i = 0; i < 60; i++) pts.push([debut + i * 60, 2500, 2600, null, null]);
  h.fusionner('terraA1B2C3', pts);
  const demandes = [];
  const broker = { commander: async (id, action, params) => { demandes.push(params); return { ok: true, points: [], decalage: params.decalage }; } };
  const r = new Rapatriement({ broker, historique: h, demarrageMs: 5, pauseMs: 0 });
  r.surRetour('terraA1B2C3');
  r.surRetour('terraA1B2C3');                  // déjà prévu : une fois
  await new Promise(res => setTimeout(res, 300));
  assert.ok(demandes.length >= 1, 'le socle est interrogé');
  assert.equal(r.etat('terraA1B2C3').raison, 'retour du socle');
  r.arreter();
});
