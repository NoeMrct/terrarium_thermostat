#!/usr/bin/env node
/* =============================================================================
   Ce qui pèse dans l'image du firmware, pour information.
   -----------------------------------------------------------------------------
   Lit la carte de l'éditeur de liens (exotic-world.ino.map, exportée à côté du
   .bin par `arduino-cli compile --export-binaries`) et additionne, pour chaque
   section qui part dans l'image, ce que chaque groupe y a mis : notre code
   (« croquis »), le cœur Arduino, chaque bibliothèque, chaque composant
   précompilé du paquet ESP32. Ce relevé ne fait jamais échouer la CI — le
   garde-fou est verifier-taille-firmware.js ; il sert à savoir d'où vient un
   octet avant de chercher à en retirer (docs/decisions/0014-image-plus-legere.md).

   Les textes entre guillemets de tout le firmware sont fusionnés par l'éditeur
   de liens en un seul bloc, que la carte attribue au premier objet lié : ils
   ont ici leur propre ligne. Chaque entrée de la carte ne compte que jusqu'à
   l'adresse de la suivante, pour ne rien compter deux fois.

     node poids-firmware.js <exotic-world.ino.map> [n]                 les n groupes les plus lourds (25)
     node poids-firmware.js <exotic-world.ino.map> --objets croquis    le détail d'un groupe, objet par objet
   ============================================================================= */
'use strict';

const fs = require('fs');

// Les sections copiées dans le .bin : code et constantes lus depuis la flash,
// code et données recopiés en RAM au démarrage. Ni .bss (mise à zéro), ni les
// sections de débogage, ni .flash.rodata_noload n'y sont.
const SECTIONS = ['.flash.text', '.flash.rodata', '.flash.appdesc', '.eh_frame', '.iram0.vectors', '.iram0.text', '.dram0.data'];
const COLONNES = [['code', ['.flash.text']], ['constantes', ['.flash.rodata', '.flash.appdesc', '.eh_frame']],
  ['code en RAM', ['.iram0.vectors', '.iram0.text']], ['données', ['.dram0.data']]];
const CHAINES = 'textes entre guillemets (tout le firmware)';

// D'où vient une entrée : [groupe, objet].
function origine(fichier) {
  const archive = /^(.*?)\(([^)]+)\)$/.exec(fichier);
  if (/[\\/]sketch[\\/]/.test(fichier)) return ['croquis', fichier.split(/[\\/]sketch[\\/]/)[1]];
  if (archive) {
    const nom = archive[1].split(/[\\/]/).pop();
    return [nom === 'core.a' ? 'cœur Arduino' : nom, archive[2]];
  }
  const bib = /[\\/]libraries[\\/]([^\\/]+)[\\/](.*)$/.exec(fichier);
  if (bib) return [`bibliothèque ${bib[1]}`, bib[2]];
  return ['autre', fichier.split(/[\\/]/).pop()];
}

// Les entrées de la carte, par section de sortie : { adresse, taille, groupe, objet, entree }.
function lireCarte(texte) {
  const sections = {};
  let sortie = null, attente = null, commence = false;
  for (const ligne of texte.split('\n')) {
    if (!commence) { commence = ligne.startsWith('Linker script and memory map'); continue; }
    // Une section de sortie commence en première colonne ; son adresse et sa
    // taille suivent, sur la même ligne ou sur la suivante si le nom est long.
    const tete = /^(\.[\w.]+)(?:\s+0x([0-9a-f]+)\s+0x([0-9a-f]+))?/.exec(ligne);
    if (tete) {
      sortie = SECTIONS.includes(tete[1]) ? (sections[tete[1]] = { debut: null, taille: 0, entrees: [] }) : null;
      if (sortie && tete[3]) { sortie.debut = parseInt(tete[2], 16); sortie.taille = parseInt(tete[3], 16); }
      attente = null;
      continue;
    }
    if (!sortie) continue;
    if (sortie.debut === null) {
      const suite = /^\s+0x([0-9a-f]+)\s+0x([0-9a-f]+)\s*$/.exec(ligne);
      if (suite) { sortie.debut = parseInt(suite[1], 16); sortie.taille = parseInt(suite[2], 16); continue; }
    }
    // « entrée adresse taille fichier », ou l'entrée seule quand son nom est long
    // et le reste à la ligne suivante.
    let m = /^ (\S+)\s+0x([0-9a-f]+)\s+0x([0-9a-f]+)\s+(\S.*)$/.exec(ligne);
    let entree;
    if (m) { entree = m[1]; attente = null; } else if (attente) {
      m = /^()\s+0x([0-9a-f]+)\s+0x([0-9a-f]+)\s+(\S.*)$/.exec(ligne);
      entree = attente; attente = null;
      if (!m) continue;
    } else {
      const seule = /^ (\S+)$/.exec(ligne);
      attente = seule ? seule[1] : null;
      continue;
    }
    const taille = parseInt(m[3], 16);
    if (!taille || entree === '*fill*') continue;
    const [groupe, objet] = origine(m[4].trim());
    sortie.entrees.push({ adresse: parseInt(m[2], 16), taille, groupe, objet, entree });
  }
  return sections;
}

// Octets par groupe (ou par objet d'un groupe) et par section.
function peser(sections, detail = null) {
  const poids = new Map();          // clé -> { section: octets }
  for (const [nom, s] of Object.entries(sections)) {
    s.entrees.sort((a, b) => a.adresse - b.adresse || b.taille - a.taille);
    s.entrees.forEach((e, i) => {
      const suivante = i + 1 < s.entrees.length ? s.entrees[i + 1].adresse : s.debut + s.taille;
      const compte = Math.max(0, Math.min(e.taille, suivante - e.adresse));
      // Le bloc des chaînes fusionnées : une entrée « .str » bien plus grosse
      // que ce qu'un seul objet y a mis.
      const groupe = /\.str\d+\.\d+$/.test(e.entree) && compte > 16384 ? CHAINES : e.groupe;
      if (detail && groupe !== detail) return;
      const cle = detail ? e.objet : groupe;
      if (!poids.has(cle)) poids.set(cle, {});
      poids.get(cle)[nom] = (poids.get(cle)[nom] || 0) + compte;
    });
  }
  return poids;
}

function principal() {
  const args = process.argv.slice(2);
  const i = args.indexOf('--objets');
  const detail = i >= 0 ? args.splice(i, 2)[1] : null;
  const carte = args.find(a => !/^\d+$/.test(a));
  const n = Number(args.find(a => /^\d+$/.test(a))) || 25;
  if (!carte || !fs.existsSync(carte)) {
    console.error('Usage : node poids-firmware.js <exotic-world.ino.map> [n] [--objets <groupe>]');
    process.exit(2);
  }
  const sections = lireCarte(fs.readFileSync(carte, 'latin1'));
  const total = SECTIONS.reduce((t, s) => t + (sections[s] ? sections[s].taille : 0), 0);
  if (!total) { console.log('Carte sans section reconnue : rien à relever.'); return; }
  const poids = peser(sections, detail);
  const somme = p => Object.values(p).reduce((a, b) => a + b, 0);
  const nombre = v => String(v).padStart(9);
  const bin = carte.replace(/\.map$/, '.bin');
  console.log(`Poids de l'image${detail ? ` — ${detail}` : ''} (octets ; sections de l'image : ${total}${fs.existsSync(bin) ? `, fichier .bin : ${fs.statSync(bin).size}` : ''}) :`);
  console.log(`   ${''.padEnd(44)} ${'total'.padStart(9)} ${COLONNES.map(([c]) => c.padStart(11)).join(' ')}`);
  const lignes = [...poids.entries()].sort((a, b) => somme(b[1]) - somme(a[1]));
  for (const [cle, p] of lignes.slice(0, n)) {
    const colonnes = COLONNES.map(([, noms]) => String(noms.reduce((t, s) => t + (p[s] || 0), 0)).padStart(11));
    console.log(`   ${cle.slice(0, 44).padEnd(44)} ${nombre(somme(p))} ${colonnes.join(' ')}`);
  }
  if (lignes.length > n) console.log(`   ${`… et ${lignes.length - n} autre(s)`.padEnd(44)} ${nombre(lignes.slice(n).reduce((t, [, p]) => t + somme(p), 0))}`);
}

if (require.main === module) principal();
module.exports = { lireCarte, peser, origine, CHAINES };
