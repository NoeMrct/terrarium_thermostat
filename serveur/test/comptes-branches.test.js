'use strict';
/* Les comptes, chaque refus et chaque donnée incomplète : identifiants,
   mots de passe, comptes inconnus, sessions (anciennes, expirées, plusieurs),
   clés d'accès (doublon, plafond), appareils, socles, partages et
   invitations (plafond, expirées, chez soi), noms, abonnements push, carnet,
   export d'un compte aux données d'une ancienne version.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Comptes } = require('../lib/comptes');

const ID = 'terraC0MPT1';
function comptes(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-comptes-branches-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return new Comptes(d);
}

test('comptes : identifiants, mots de passe et comptes inconnus refusés', t => {
  const c = comptes(t);
  assert.equal(Comptes.loginValide(undefined), false);
  assert.throws(() => c.ajouterUtilisateur('noe', undefined), /8 caractères/);
  assert.throws(() => c.obtenirParEmail(undefined), /adresse e-mail invalide/);
  for (const f of [() => c.changerMotDePasse('personne', 'mot-de-passe'), () => c.reinitialiserMotDePasse('personne'), () => c.definirAdmin('personne', true),
    () => c.definirSupport('personne', true), () => c.definirAtelier('personne', true), () => c.definirAlertesAtelier('personne', true),
    () => c.ouvrirSession('personne'), () => c.ajouterCle('personne', { id: 'x' }), () => c.attribuerSocle('personne', ID),
    () => c.accepterInvitation('personne', 'code'), () => c.definirNoms('personne', {}), () => c.definirCarnet('personne', {})]) {
    assert.throws(f, /utilisateur inconnu/);
  }
  assert.deepEqual([c.supprimerUtilisateur('personne'), c.exporter('personne'), c.detailUtilisateur('personne'), c.retirerCle('personne', 'x')], [null, null, null, false]);
  assert.doesNotThrow(() => { c.retirerSocle('personne', ID); c.noterCarnetEnvoye('personne', '2026-11'); c.noterUsageCle('cle-inconnue', 3); });
  c.ajouterUtilisateur('noe', 'mot-de-passe-noe');
  assert.throws(() => c.changerMotDePasse('noe', undefined), /8 caractères/);
  assert.throws(() => c.attribuerSocle('noe', 'pas-un-socle'), /identifiant de socle invalide/);
  assert.doesNotThrow(() => c.noterCarnetEnvoye('noe', '2026-11'), 'sans carnet : rien à noter');
  // Appareils : mot de passe trop court, inconnu, identifiant absent.
  assert.throws(() => c.ajouterAppareil(ID, 'court'), /8 caractères/);
  assert.throws(() => c.renouvelerAppareil(ID), /compte d'appareil inconnu/);
  assert.equal(c.retirerAppareil(undefined), false);
  c.ajouterAppareil(ID, 'mot-de-passe-appareil');
  assert.equal(c.authentifierAppareil(ID, undefined), null);
});

test('comptes : sessions anciennes, expirées, plusieurs ; changement de mot de passe', t => {
  const c = comptes(t);
  c.ajouterUtilisateur('noe', 'mot-de-passe-noe');
  const j1 = c.ouvrirSession('noe');
  const j2 = c.ouvrirSession('noe', { agent: 'téléphone' });
  // Une session d'une ancienne version (sans date d'ouverture ni appareil), une autre expirée.
  const [k1, k2] = [...c.donnees.sessions.keys()];
  delete c.donnees.sessions.get(k1).cree;
  delete c.donnees.sessions.get(k1).agent;
  c.donnees.sessions.get(k2).cree = new Date(Date.now() + 1000).toISOString();
  c.donnees.sessions.set('perimee', { login: 'noe', cree: new Date(0).toISOString(), expire: new Date(1000).toISOString() });
  assert.deepEqual(c.sessionsDe('noe').map(s => [s.ouverte, s.appareil]), [[null, ''], [c.donnees.sessions.get(k2).cree, 'téléphone']]);
  assert.deepEqual(c.sessionsDe(undefined), []);
  const ligne = c.utilisateursDetail()[0];
  assert.deepEqual([ligne.sessions, ligne.derniereConnexion], [2, c.donnees.sessions.get(k2).cree]);
  assert.equal(c.session('perimee'), null);
  assert.deepEqual(c.exporter('noe').sessions.map(s => s.appareil).sort(), ['', '', 'téléphone']);
  assert.equal(c.utilisateurDeSession(undefined), null);
  assert.doesNotThrow(() => c.fermerSession(undefined));
  assert.equal(c.fermerSessions(undefined), 0);
  // Une nouvelle session purge les expirées ; changer le mot de passe ferme toutes les sessions.
  c.ouvrirSession('noe');
  assert.equal(c.donnees.sessions.has('perimee'), false);
  c.changerMotDePasse('noe', 'nouveau-mot-de-passe');
  assert.deepEqual([c.session(j1), c.session(j2), c.sessionsDe('noe').length], [null, null, 0]);
});

test('comptes : clés d\'accès (doublon, plafond), rôles, export d\'un compte ancien', t => {
  const c = comptes(t);
  c.ajouterUtilisateur('noe', 'mot-de-passe-noe');
  for (let i = 0; i < 10; i++) c.ajouterCle('noe', { id: `cle-${i}`, jwk: {}, alg: -7 });
  assert.throws(() => c.ajouterCle('noe', { id: 'cle-0', jwk: {}, alg: -7 }), /clé déjà enregistrée/);
  assert.throws(() => c.ajouterCle('noe', { id: 'cle-10', jwk: {}, alg: -7 }), /dix clés/);
  c.definirSupport('noe', true);
  c.definirAtelier('noe', true);
  c.definirAlertesAtelier('noe', false);
  assert.deepEqual(c.definirAlertesAtelier('noe', true), { email: true });
  const u = c.utilisateur('noe');
  delete u.cree;
  u.partages = { [ID]: { droit: 'lecture' } };
  u.carnet = { actif: false };
  const ex = c.exporter('noe');
  assert.deepEqual([ex.compte.email, ex.compte.roleSupport, ex.compte.roleAtelier], [null, true, true]);
  assert.equal(ex.clesAcces[0].derniereUtilisation, null);
  assert.deepEqual(ex.partagesRecus, { [ID]: { droit: 'lecture', jusqua: null, depuis: null } });
  assert.deepEqual(ex.carnetMensuel, { actif: false, depuis: null, dernierMoisCouvert: null, nomsDesSocles: {} });
  assert.equal(c.utilisateursDetail()[0].cree, null);
});

test('comptes : socles, noms, partages, invitations (plafond, expirées, chez soi), abonnements', t => {
  const c = comptes(t);
  c.ajouterUtilisateur('noe', 'mot-de-passe-noe');
  c.ajouterUtilisateur('lea', 'mot-de-passe-lea');
  c.attribuerSocle('noe', ID);
  assert.throws(() => c.creerInvitation('lea', ID, { droit: 'lecture' }), /seul le titulaire/);
  for (let i = 0; i < 10; i++) c.creerInvitation('noe', ID, { droit: 'lecture' });
  assert.throws(() => c.creerInvitation('noe', ID, { droit: 'lecture' }), /trop d'invitations/);
  // Les invitations expirées partent à la purge ; une expirée présentée est refusée et oubliée.
  for (const i of c.donnees.invitations.values()) i.expire = Date.now() - 1;
  assert.equal(c.purgerInvitations(), 10);
  const { code } = c.creerInvitation('noe', ID, { droit: 'reglage' });
  assert.throws(() => c.accepterInvitation('noe', code), /déjà rattaché à ton compte/);
  const vieux = c.creerInvitation('noe', ID, { droit: 'lecture' });
  [...c.donnees.invitations.values()].at(-1).expire = Date.now() - 1;
  assert.throws(() => c.accepterInvitation('lea', vieux.code), /invitation inconnue/);
  assert.equal(c.donnees.invitations.size, 1);
  assert.throws(() => c.accepterInvitation('lea', undefined), /invitation inconnue/);
  c.accepterInvitation('lea', code);
  assert.deepEqual(c.accesDe(ID).map(a => a.droit), ['titulaire', 'reglage']);
  assert.equal(c.sansTitulaire(ID), 0, 'un titulaire reste');
  // Noms : un nom qui n'est pas du texte retire le nom ; le carnet en garde un autre.
  c.definirNoms('lea', { [ID]: 'Le grand' });
  assert.deepEqual(c.definirNoms('lea', { [ID]: 42 }), {});
  c.definirCarnet('noe', { noms: { [ID]: 'Terrarium du salon' } });
  assert.equal(c.nomSocle(c.utilisateur('noe'), ID), 'Terrarium du salon');
  c.definirNoms('lea', { [ID]: 'Le grand' });
  assert.equal(c.retirerPartage(ID, 'lea'), true);
  assert.deepEqual(c.utilisateur('lea').noms, {});
  // Retirer un socle : son nom, son nom au carnet et son partage partent avec lui.
  c.accepterInvitation('lea', c.creerInvitation('noe', ID, { droit: 'lecture' }).code);
  c.definirNoms('lea', { [ID]: 'Le grand' });
  c.utilisateur('lea').carnet = { noms: { [ID]: 'x' } };
  c.retirerSocle('lea', ID);
  const lea = c.utilisateur('lea');
  assert.deepEqual([lea.socles, lea.noms, lea.partages, lea.carnet.noms], [[], {}, {}, {}]);
  // Abonnements push : sans appareil nommé ; au-delà de dix, le plus ancien part.
  for (let i = 0; i < 11; i++) c.ajouterAbonnementPush('noe', { endpoint: `https://push.exemple.fr/${i}`, keys: {} });
  const abos = c.abonnementsPush('noe');
  assert.deepEqual([abos.length, abos[0].endpoint, abos[0].agent], [10, 'https://push.exemple.fr/1', '']);
});
