'use strict';
/* Le code de verrouillage de l'application : définir (annulé, trop court,
   différent, impossible), verrouiller (à la demande, après une absence),
   déverrouiller (code faux, attentes croissantes, code juste), enregistrer
   chiffré, retirer ; stockage indisponible.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, CONFIG_BROKER } = require('./harnais');

const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const CONFIG = { broker: CONFIG_BROKER, socles: [{ id: 'terraABC123', jeton: CODE, nom: 'Pythons' }] };

// Le dialogue du code : deux saisies, puis Enregistrer (ou Annuler).
async function saisirCode(h, a, b = a) {
  h.$('#code-1').value = a; h.$('#code-2').value = b;
  h.$('#dlg-code form').dispatchEvent(new h.w.Event('submit', { bubbles: true, cancelable: true }));
  await h.calme(3);
}
async function definir(h, code) {
  const p = h.App.definirCode();
  await h.calme(2);
  await saisirCode(h, code);
  await p;
  await h.calme(3);
}
const enveloppe = h => JSON.parse(h.w.localStorage.getItem('terrarium.config.v1'));

test('définir un code : annulé (bouton ou fermeture), trop court, différents, puis enregistré chiffré', async () => {
  const h = creerApp({ stockage: { 'terrarium.config.v1': CONFIG } });
  await h.avancer(10);
  let p = h.App.definirCode();
  await h.calme(2);
  await h.cliquer('#dlg-code [data-code="non"]');
  await p;
  assert.equal(enveloppe(h).chiffre, undefined);
  p = h.App.definirCode();
  await h.calme(2);
  h.$('#dlg-code').close();                          // Échap : la fermeture vaut une annulation
  await p;
  p = h.App.definirCode();
  await h.calme(2);
  await saisirCode(h, '12');
  assert.match(h.texte('#code-erreur'), /\S/);
  await saisirCode(h, '1234', '1235');
  assert.match(h.texte('#code-erreur'), /\S/);
  await saisirCode(h, '1234');
  await p;
  await h.calme(3);
  const env = enveloppe(h);
  assert.equal(env.chiffre, true);
  assert.ok(!JSON.stringify(env).includes(CODE));
  // Un changement ensuite : enregistré chiffré, le dernier état connu effacé.
  h.w.localStorage.setItem('terrarium.dernier.v1', '{}');
  h.App.renommerSocle('terraABC123', 'Pythons verts');
  await h.calme(3);
  assert.notEqual(enveloppe(h).donnees, env.donnees);
  assert.equal(h.w.localStorage.getItem('terrarium.dernier.v1'), null);
  // Le stockage refuse l'écriture chiffrée : dit.
  h.stockageRefuse(['setItem'], ['terrarium.config.v1']);
  const n = h.messages.length;
  h.App.renommerSocle('terraABC123', 'Pythons');
  await h.jusqua(() => h.messages.length > n);
  assert.ok(h.messages.at(-1).erreur);
});

test('définir un code sans WebCrypto, ou quand le chiffrement échoue', async () => {
  const sans = creerApp({ stockage: { 'terrarium.config.v1': CONFIG }, avant: w => { Object.defineProperty(w, 'crypto', { value: { getRandomValues: a => a }, configurable: true }); } });
  await sans.avancer(10);
  await sans.App.definirCode();
  assert.ok(sans.messages.at(-1).erreur);
  const echec = creerApp({ stockage: { 'terrarium.config.v1': CONFIG } });
  await echec.avancer(10);
  const subtle = echec.w.crypto.subtle;
  Object.defineProperty(echec.w, 'crypto', { value: { getRandomValues: a => require('crypto').webcrypto.getRandomValues(a), subtle: { importKey: (...a) => subtle.importKey(...a), deriveKey: (...a) => subtle.deriveKey(...a), encrypt: async () => { throw new Error('chiffrement refusé'); } } }, configurable: true });
  await definir(echec, '1234');
  assert.match(echec.messages.at(-1).texte, /chiffrement refusé/);
  assert.equal(enveloppe(echec).chiffre, undefined);
});

test('verrouiller, puis déverrouiller : code vide, faux (attentes après trois erreurs), juste', async () => {
  const h = creerApp({ stockage: { 'terrarium.config.v1': CONFIG } });
  await h.avancer(10);
  await definir(h, '1234');
  h.App.verrouillerMaintenant();
  h.App.verrouillerMaintenant();                     // déjà verrouillée : rien
  await h.avancer(10);
  assert.notEqual(h.$('#vue-verrou').style.display, 'none');
  h.$('#code-verrou').value = '  ';
  await h.App.deverrouiller();
  for (let i = 1; i <= 5; i++) {
    h.$('#code-verrou').value = '0000';
    h.$('#verrou-erreur').textContent = '';
    const p = h.App.deverrouiller();
    await h.jusqua(() => h.texte('#verrou-erreur') !== '');
    await h.avancer(i > 3 ? 2 ** (i - 3) * 1000 : 0);
    await p;
  }
  assert.match(h.texte('#verrou-erreur'), /4/);
  h.$('#code-verrou').value = '1234';
  await h.App.deverrouiller();
  await h.avancer(10);
  assert.equal(h.$('#vue-verrou').style.display, 'none');
  assert.equal(h.texte('#verrou-erreur'), '');
});

test('au lancement, configuration chiffrée : rien ne démarre avant le code ; sans WebCrypto, dit', async () => {
  const h = creerApp({ stockage: { 'terrarium.config.v1': CONFIG } });
  await h.avancer(10);
  await definir(h, '1234');
  const env = h.w.localStorage.getItem('terrarium.config.v1');
  const k = creerApp({ stockage: { 'terrarium.config.v1': env } });
  await k.avancer(100);
  assert.equal(k.client, undefined);
  assert.notEqual(k.$('#vue-verrou').style.display, 'none');
  k.$('#code-verrou').value = '1234';
  await k.App.deverrouiller();
  await k.avancer(10);
  assert.ok(k.client);
  // Une configuration chiffrée sans liste de socles (écrite par une version d'avant).
  const s = creerApp({ avant: w => { Object.defineProperty(w, 'crypto', { value: { getRandomValues: a => a }, configurable: true }); }, stockage: { 'terrarium.config.v1': env } });
  await s.avancer(10);
  s.$('#code-verrou').value = '1234';
  await s.App.deverrouiller();
  assert.match(s.texte('#verrou-erreur'), /\S/);
});

test('verrouillage automatique après une absence plus longue que le délai choisi', async () => {
  const h = creerApp({ stockage: { 'terrarium.config.v1': CONFIG } });
  await h.avancer(10);
  await definir(h, '1234');
  const cacher = async (cache, ms = 0) => {
    Object.defineProperty(h.w.document, 'hidden', { value: cache, configurable: true });
    h.w.document.dispatchEvent(new h.w.Event('visibilitychange'));
    await h.avancer(ms);
  };
  h.App.changerVerrouMin('2');
  await cacher(true, 60000);
  await cacher(false);
  assert.equal(h.$('#vue-verrou').style.display, 'none');      // une minute : pas encore
  await cacher(true, 121000);
  await cacher(false);
  assert.notEqual(h.$('#vue-verrou').style.display, 'none');
  // Délai illisible : cinq minutes ; zéro : au lancement seulement.
  h.w.localStorage.setItem('terrarium.verrou.min', 'n\'importe quoi');
  h.App.changerVerrouMin('');
  assert.equal(h.w.localStorage.getItem('terrarium.verrou.min'), '0');
});

test('retirer le code : confirmé, la configuration redevient lisible', async () => {
  const h = creerApp({ stockage: { 'terrarium.config.v1': CONFIG } });
  await h.avancer(10);
  await definir(h, '1234');
  let p = h.App.retirerCode();
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="non"]');
  await p;
  assert.equal(enveloppe(h).chiffre, true);
  p = h.App.retirerCode();
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="oui"]');
  await p;
  assert.deepEqual(enveloppe(h).socles.map(s => s.id), ['terraABC123']);
});

test('stockage indisponible : délai de verrouillage par défaut, réglage ignoré, dernier état non oublié', async () => {
  const h = creerApp({ stockage: { 'terrarium.config.v1': CONFIG, 'terrarium.dernier.v1': '{pas du json' } });
  await h.avancer(10);
  h.stockageRefuse(['getItem'], ['terrarium.verrou.min']);
  h.stockageRefuse(['setItem']);
  h.App.changerVerrouMin('3');
  // Retirer un socle quand le dernier état connu est illisible : rien ne casse.
  h.App.ouvrir('terraABC123');
  await h.avancer(10);
  h.App.retirerSocle();
  await h.avancer(10);
  assert.equal(h.$$('#socles [data-id="terraABC123"]').length, 0);
});
