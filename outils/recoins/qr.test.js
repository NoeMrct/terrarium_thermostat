'use strict';
/* L'encodeur QR de l'atelier (app/qr.js) : ce que les étiquettes n'emploient
   pas encore — caractères hors du plan de base (quatre octets en UTF-8),
   taille imposée du dessin, texte trop long — relu par jsQR, un décodeur qui
   ne partage pas une ligne avec lui.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const jsQR = require('jsqr');

const SOURCE = path.join(__dirname, '..', '..', 'app', 'qr.js');
const contexte = vm.createContext({ self: {} });
vm.runInContext(fs.readFileSync(SOURCE, 'utf8'), contexte, { filename: 'file://' + SOURCE });
const QR = contexte.self.QR;

// La matrice en image (4 pixels par module, marge de 4 modules), relue.
function relire(texte) {
  const q = QR.matrice(texte);
  const px = 4, marge = 4, cote = (q.taille + 2 * marge) * px;
  const rgba = new Uint8ClampedArray(cote * cote * 4).fill(255);
  for (let y = 0; y < q.taille; y++) for (let x = 0; x < q.taille; x++) {
    if (!q.sombre(x, y)) continue;
    for (let dy = 0; dy < px; dy++) for (let dx = 0; dx < px; dx++) {
      const i = (((y + marge) * px + dy) * cote + (x + marge) * px + dx) * 4;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = 0;
    }
  }
  const r = jsQR(rgba, cote, cote);
  return r ? new TextDecoder().decode(Uint8Array.from(r.binaryData)) : null;
}

test('caractères sur quatre octets (emoji, idéogrammes rares) : encodés et relus', () => {
  for (const texte of ['🦎 Terrarium des geckos', 'Zone 𝟙 · 🔥 · 30 €', 'https://app.exemple.fr/#a/terraABC123/🐍']) {
    assert.equal(relire(texte), texte);
  }
});

test('du plus court au plus long : chaque version de 1 à 10 se relit', () => {
  const versions = new Set();
  for (let n = 1; n <= 213; n += 7) {
    const texte = 'x'.repeat(n);
    versions.add(QR.matrice(texte).version);
    assert.equal(relire(texte), texte, `${n} octets`);
  }
  assert.deepEqual([...versions].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test('dessin : taille imposée en pixels, ou laissée au conteneur', () => {
  assert.match(QR.svg('terraABC123', { taille: 260 }), /width="260" height="260"/);
  assert.doesNotMatch(QR.svg('terraABC123'), /<svg[^>]* width=/);
  assert.match(QR.svg('terraABC123', { marge: 0 }), /viewBox="0 0 21 21"/);
  // Le tracé seul (atelier : createElementNS), marge par défaut de 4 modules.
  const c = QR.chemin('terraABC123');
  assert.equal(c.cote, 21 + 8);
  assert.match(c.d, /^M4 4h1v1h-1z/);
});

test('chargé par Node (require) : la même interface, sans fenêtre', () => {
  const QRN = require(SOURCE);
  assert.equal(QRN.svg('terraABC123'), QR.svg('terraABC123'));
});

test('texte trop long : refusé avec la limite', () => {
  assert.throws(() => QR.matrice('x'.repeat(214)), /213 octets au plus/);
});
