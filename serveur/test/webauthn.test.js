'use strict';
/* Clés d'accès (WebAuthn), au-delà de l'ES256 des téléphones : une clé RSA
   (Windows Hello ancien) et une clé Ed25519 (clés matérielles) s'inscrivent
   et signent ; un type de clé inconnu est refusé ; le CBOR lit les longueurs
   sur huit octets et refuse un entier trop grand pour JavaScript.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const webauthn = require('../lib/webauthn');
const { authentificateur } = require('./authentificateur');

const RP_ID = 'terrarium.exemple.fr';
const ORIGINE = 'https://terrarium.exemple.fr';
const { b64u } = webauthn;

for (const [type, alg, kty] of [['rsa', -257, 'RSA'], ['ed25519', -8, 'OKP']]) {
  test(`WebAuthn : une clé ${type === 'rsa' ? 'RSA (RS256)' : 'Ed25519 (EdDSA)'} s'inscrit et signe`, () => {
    const a = authentificateur(type, { rpId: RP_ID, origine: ORIGINE });
    const opts = { rpId: RP_ID, origineAcceptee: o => o === ORIGINE };
    const cle = webauthn.verifierInscription(a.creer('defi-inscription'), { defi: 'defi-inscription', ...opts });
    assert.equal(cle.alg, alg);
    assert.equal(cle.jwk.kty, kty);
    assert.deepEqual(webauthn.verifierConnexion(a.signer('defi-connexion', 1), cle, { defi: 'defi-connexion', ...opts }), { compteur: 1, uv: true });
    const signee = a.signer('defi-2', 2);
    const sig = Buffer.from(signee.signature, 'base64url');
    sig[sig.length - 1] ^= 1;
    assert.throws(() => webauthn.verifierConnexion({ ...signee, signature: b64u(sig) }, { ...cle, compteur: 1 }, { defi: 'defi-2', ...opts }), /signature invalide/);
  });
}

test('WebAuthn : une attestation sans format annoncé', () => {
  const a = authentificateur('ed25519', { rpId: RP_ID, origine: ORIGINE });
  const cle = webauthn.verifierInscription(a.creer('d', { fmt: null }), { defi: 'd', rpId: RP_ID, origineAcceptee: () => true });
  assert.equal(cle.format, '');
});

test('WebAuthn : type de clé inconnu refusé ; CBOR à longueurs sur huit octets', () => {
  // ES384 (P-384) : pas parmi les trois pris en charge.
  assert.throws(() => webauthn.coseVersJwk(new Map([[1, 2], [3, -35], [-1, 2], [-2, Buffer.alloc(48)], [-3, Buffer.alloc(48)]])), /type de clé non pris en charge/);
  // Entier sur huit octets (information 27) : lu tant qu'il reste exact en JavaScript…
  assert.equal(webauthn.cbor(Buffer.from([0x1b, 0, 0, 0, 0, 0, 0, 0x01, 0x00])).valeur, 256);
  assert.equal(webauthn.cbor(Buffer.from([0x1b, 0, 0x1f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])).valeur, Number.MAX_SAFE_INTEGER);
  // … refusé au-delà, plutôt qu'arrondi.
  assert.throws(() => webauthn.cbor(Buffer.from([0x1b, 0, 0x20, 0, 0, 0, 0, 0, 0])), /entier trop grand/);
});
