'use strict';
/* Authentificateur logiciel pour les tests des clés d'accès (WebAuthn) :
   ES256 (téléphones), RS256 (Windows Hello ancien) ou EdDSA (clés
   matérielles). creer(défi) rend une inscription, signer(défi, compteur) une
   connexion, comme navigator.credentials les rendrait (en base64url). */

const crypto = require('crypto');

const b64u = b => Buffer.from(b).toString('base64url');
const sha256 = d => crypto.createHash('sha256').update(d).digest();

// Encodeur CBOR minimal (entiers, octets, textes, tables).
function cbor(v) {
  const tete = (type, n) => {
    if (n < 24) return Buffer.from([(type << 5) | n]);
    if (n < 256) return Buffer.from([(type << 5) | 24, n]);
    const b = Buffer.alloc(3); b[0] = (type << 5) | 25; b.writeUInt16BE(n, 1); return b;
  };
  if (typeof v === 'number') return v >= 0 ? tete(0, v) : tete(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([tete(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([tete(3, b.length), b]); }
  return Buffer.concat([tete(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

function authentificateur(type, { rpId, origine }) {
  const paire = type === 'rsa' ? crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
    : type === 'ed25519' ? crypto.generateKeyPairSync('ed25519') : crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = paire.publicKey.export({ format: 'jwk' });
  const cose = type === 'rsa' ? new Map([[1, 3], [3, -257], [-1, Buffer.from(jwk.n, 'base64url')], [-2, Buffer.from(jwk.e, 'base64url')]])
    : type === 'ed25519' ? new Map([[1, 1], [3, -8], [-1, 6], [-2, Buffer.from(jwk.x, 'base64url')]])
      : new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]);
  const idCle = crypto.randomBytes(16);
  const entier = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  return {
    id: b64u(idCle),
    creer(defi, { fmt = 'none' } = {}) {
      const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: defi, origin: origine }));
      const lg = Buffer.alloc(2); lg.writeUInt16BE(idCle.length);
      const authData = Buffer.concat([sha256(rpId), Buffer.from([0x01 | 0x04 | 0x40]), entier(0), Buffer.alloc(16), lg, idCle, cbor(cose)]);
      const att = new Map([...(fmt === null ? [] : [['fmt', fmt]]), ['attStmt', new Map()], ['authData', authData]]);
      return { defi, clientDataJSON: b64u(clientData), attestationObject: b64u(cbor(att)) };
    },
    signer(defi, compteur) {
      const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: defi, origin: origine }));
      const authData = Buffer.concat([sha256(rpId), Buffer.from([0x01 | 0x04]), entier(compteur)]);
      const donnees = Buffer.concat([authData, sha256(clientData)]);
      const signature = type === 'ed25519' ? crypto.sign(null, donnees, paire.privateKey) : crypto.sign('sha256', donnees, paire.privateKey);
      return { defi, id: b64u(idCle), clientDataJSON: b64u(clientData), authenticatorData: b64u(authData), signature: b64u(signature) };
    }
  };
}

module.exports = { authentificateur, cbor };
