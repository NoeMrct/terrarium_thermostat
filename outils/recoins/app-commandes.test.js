'use strict';
/* Les commandes de l'application vers un socle : envoyées hors connexion
   (mises en attente, annulables, reparties à la connexion), en double,
   restées sans réponse (Réessayer), refusées par un socle en entretien
   (Quitter l'entretien), signature impossible ; vérification du code d'un
   socle ajouté ; mise à jour du firmware qui redémarre.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, CONFIG_BROKER } = require('./harnais');

const ID = 'terraABC123';
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const config = (socles = [{ id: ID, jeton: CODE, nom: 'Pythons' }]) => ({ 'terrarium.config.v1': { broker: CONFIG_BROKER, socles } });
// Le socle répond à chaque commande ; « etat » rend ses zones.
const repondeurParDefaut = h => h.repondre((id, c) => (c.action === 'etat' ? { zones: [{ temp: 30, consigne: 32 }, { temp: 25, consigne: 26 }], uptime: 10, proto: 4 } : {}));

test('hors connexion : la commande attend, s\'annule, ou part à la connexion', async () => {
  const h = creerApp({ stockage: config(), mqttAuto: false });
  await h.avancer(10);
  h.App.ouvrir(ID);
  await h.avancer(10);
  // Deux envois en attente ; le premier annulé depuis son message.
  h.App.action('entretien', { minutes: 30 });
  await h.calme(2);
  await h.agirSurMessage();
  assert.ok(h.aDit(/annul/i));
  h.App.action('entretien', { minutes: 30 });
  h.App.action('redemarrer', {});
  await h.calme(2);
  repondeurParDefaut(h);
  h.client.connecter();
  await h.avancer(100);
  const actions = h.commandes().map(c => c.action);
  assert.ok(actions.includes('entretien') && actions.includes('redemarrer'));
  assert.equal(actions.filter(a => a === 'entretien').length, 1);
});

test('un formulaire déjà en route n\'envoie pas une seconde fois', async () => {
  const h = creerApp({ stockage: config() });
  await h.avancer(10);
  await socleEnLigne(h);
  h.App.ouvrir(ID);
  await h.avancer(100);
  h.App.zone(0);
  await h.avancer(50);
  h.$('#j0').value = '31';
  const a = h.App.reglerZone(0);
  const b = h.App.reglerZone(0);
  await h.calme(3);
  assert.equal(h.commandes('zone').length, 1);
  await h.avancer(30000);
  await Promise.all([a, b]);
});

test('socle muet : « Réessayer » renvoie la même commande', async () => {
  const h = creerApp({ stockage: config() });
  await h.avancer(10);
  await socleEnLigne(h);
  h.App.ouvrir(ID);
  await h.avancer(10);
  h.App.action('redemarrer', {});
  await h.avancer(16000);
  assert.ok(h.messages.at(-1).erreur);
  assert.ok(h.messages.at(-1).action);
  h.repondre(() => ({}));
  await h.agirSurMessage();
  await h.avancer(10);
  assert.equal(h.commandes('redemarrer').length, 2);
  // Le message et son bouton s'effacent d'eux-mêmes.
  await h.avancer(25000);
});

test('socle en entretien : « Quitter l\'entretien » proposé ; autre refus : le message du socle seul', async () => {
  const h = creerApp({ stockage: config() });
  await h.avancer(10);
  await socleEnLigne(h);
  h.App.ouvrir(ID);
  await h.avancer(10);
  h.repondre((id, c) => (c.action === 'zone' ? { ok: false, erreur: 'Socle en entretien : réglages bloqués' } : (c.action === 'entretien' ? {} : undefined)));
  h.App.zone(0);
  await h.avancer(50);
  h.$('#j0').value = '31';
  await h.App.reglerZone(0);
  await h.calme(2);
  assert.equal(h.messages.at(-1).texte, 'Socle en entretien : réglages bloqués');
  assert.ok(h.messages.at(-1).action);
  await h.agirSurMessage();
  await h.avancer(10);
  assert.deepEqual(h.commandes('entretien').map(c => c.minutes), [0]);
  // L'entretien lui-même refusé : pas de proposition de le quitter.
  h.repondre((id, c) => (c.action === 'entretien' ? { ok: false, erreur: 'maintenance impossible' } : undefined));
  h.App.action('entretien', { minutes: 30 });
  await h.avancer(10);
  assert.equal(h.messages.at(-1).action, null);
  h.repondre((id, c) => (c.action === 'redemarrer' ? { ok: false, erreur: 'refusé' } : undefined));
  h.App.action('redemarrer', {});
  await h.avancer(10);
  assert.deepEqual([h.messages.at(-1).texte, h.messages.at(-1).action], ['refusé', null]);
});

test('signature impossible (code vide d\'un socle partagé) : la commande échoue aussitôt', async () => {
  const h = creerApp({ stockage: config([{ id: ID, jeton: '', nom: 'Pythons', partage: { droit: 'reglage' } }]) });
  await h.avancer(10);
  await socleEnLigne(h);
  h.App.ouvrir(ID);
  await h.avancer(10);
  h.App.action('redemarrer', {});
  await h.jusqua(() => h.messages.length && h.messages.at(-1).erreur);
  assert.equal(h.commandes('redemarrer').length, 0);
});

test('code d\'un socle ajouté : vérifié, accepté malgré un autre refus, non vérifié, ou refusé (formulaire rendu)', async () => {
  const ajouter = async (h, id, nom = '') => {
    h.$('#a-id').value = id; h.$('#a-jeton').value = CODE; h.$('#a-nom').value = nom;
    h.App.ajouterSocle();
    await h.avancer(10);
  };
  const h = creerApp({ stockage: config([]) });
  await h.avancer(10);
  h.repondre((id, c) => {
    if (c.action === 'etat') return { zones: [{ temp: 30 }], uptime: 1 };
    if (id === 'terraAAAAA1') return {};
    if (id === 'terraAAAAA2') return { ok: false, erreur: 'globaux indisponibles' };
    if (id === 'terraAAAAA3') return null;                        // muet
    return { ok: false, erreur: 'jeton invalide' };
  });
  await ajouter(h, 'terraAAAAA1', 'Geckos');
  assert.ok(h.aDit('Socle ajouté, code vérifié.'));
  await ajouter(h, 'terraAAAAA2');
  assert.equal(h.messages.at(-1).texte, 'Socle ajouté, code vérifié.');
  await ajouter(h, 'terraAAAAA3');
  await h.avancer(16000);
  assert.match(h.messages.at(-1).texte, /code non vérifié/);
  // Refusé, socle ouvert entre-temps, sans nom propre : retiré, formulaire rendu, nom vide.
  h.$('#a-id').value = 'terraAAAAA4'; h.$('#a-jeton').value = CODE; h.$('#a-nom').value = '';
  h.App.ajouterSocle();
  h.App.ouvrir('terraAAAAA4');
  await h.avancer(10);
  assert.equal(h.messages.at(-1).texte, 'Code refusé par le socle : recopie-le depuis son écran.');
  assert.deepEqual([h.$('#a-id').value, h.$('#a-nom').value], ['terraAAAAA4', '']);
  assert.ok(!JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).socles.some(s => s.id === 'terraAAAAA4'));
  // Refusé avec un nom : le nom est rendu aussi ; retiré avant la réponse : rien n'est dit.
  await ajouter(h, 'terraAAAAA5', 'Boas');
  assert.equal(h.$('#a-nom').value, 'Boas');
  h.repondre((id, c) => (c.action === 'globaux' ? new Promise(r => setTimeout(() => r({ ok: false, erreur: 'jeton invalide' }), 5)) : undefined));
  await ajouter(h, 'terraAAAAA6');
  h.App.ouvrir('terraAAAAA6');
  h.App.retirerSocle();
  await h.avancer(10);
  await new Promise(r => setTimeout(r, 20));
  await h.avancer(10);
});

test('mise à jour tirée : progression, redémarrage (effacé au bout de 90 s), erreur', async () => {
  const h = creerApp({ stockage: config() });
  await h.avancer(10);
  await socleEnLigne(h);
  await h.publier(`terrarium/${ID}/maj`, { etat: 'telechargement', pct: 40 });
  await h.publier(`terrarium/${ID}/maj`, 'pas du json');
  await h.publier(`terrarium/${ID}/maj`, { etat: 'redemarrage', pct: 100 });
  await h.avancer(10);
  assert.ok(h.messages.length);
  await h.avancer(90000);
  await h.publier(`terrarium/${ID}/maj`, { etat: 'erreur' });
  await h.avancer(10);
  assert.ok(h.messages.at(-1).erreur);
  assert.match(h.messages.at(-1).texte, /\?/);
});
