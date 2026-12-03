'use strict';
/* =============================================================================
   Couverture V8 des bancs, d'un job de la CI à l'autre.
   -----------------------------------------------------------------------------
   Le code qui tourne dans un navigateur est mesuré là où ses bancs tournent :
   l'application, l'atelier et les pages du socle dans le job « reseau », la
   console d'administration dans le job « serveur » (elle a besoin du vrai
   serveur et de ses dépendances). Chaque job garde ce que ses processus Node
   et ses pages Chromium ont fait tourner (NODE_V8_COVERAGE, et
   outils/couverture-navigateur.js pour Chromium) ; le job « couverture »
   additionne le tout et exige 100 % avec c8.

     node outils/couverture-v8.js filtrer <dossier V8> <dossier de sortie> <étiquette>
         Garde des fichiers bruts de V8 les seuls scripts mesurés (MESURES),
         sous un chemin relatif au dépôt : quelques centaines de Ko au lieu de
         centaines de Mo, et indépendant du dossier de travail du job.
     node outils/couverture-v8.js restaurer <dossier>
         Rend à ces scripts leur adresse dans le dépôt local, pour c8.

   Ce qui n'est pas mesuré l'est délibérément, et nommé : app/installateur/
   (copie d'ESP Web Tools), app/demo.html (construite à partir de l'application),
   les outils de test et de construction (outils/*.js) ; le serveur a sa propre
   couverture à 100 % (serveur/package.json).
   ============================================================================= */

const fs = require('fs');
const path = require('path');
const { pathToFileURL, fileURLToPath } = require('url');

const DEPOT = path.resolve(__dirname, '..');
const PREFIXE = 'depot:///';
const MESURES = [/^app\/[^/]+\.js$/, /^serveur\/console\/[^/]+\.js$/, /^outils\/pages-extraites\/[^/]+\.js$/];

// L'adresse d'un script → son chemin dans le dépôt s'il est mesuré, sinon null.
function relatif(url) {
  let f;
  try { f = fileURLToPath(url); } catch (e) { return null; }
  const r = path.relative(DEPOT, f).split(path.sep).join('/');
  return MESURES.some(m => m.test(r)) ? r : null;
}

function filtrer(source, cible, etiquette) {
  fs.mkdirSync(cible, { recursive: true });
  let gardes = 0, scripts = 0;
  const illisibles = [];
  for (const nom of fs.readdirSync(source).sort()) {
    if (!nom.endsWith('.json')) continue;
    let donnees;
    try { donnees = JSON.parse(fs.readFileSync(path.join(source, nom), 'utf8')); }
    catch (e) { illisibles.push(nom); continue; }
    const result = [];
    for (const s of donnees.result || []) {
      const r = relatif(s.url);
      if (r) result.push({ ...s, url: PREFIXE + r });
    }
    if (!result.length) continue;
    fs.writeFileSync(path.join(cible, `${etiquette}-${nom}`), JSON.stringify({ result }));
    gardes++;
    scripts += result.length;
  }
  console.log(`${gardes} relevé(s), ${scripts} script(s) mesuré(s) gardés dans ${cible}`);
  // Un processus tué pendant qu'il écrivait sa couverture : dit, pas tu.
  if (illisibles.length) console.log(`Relevé(s) illisible(s), ignoré(s) : ${illisibles.join(', ')}`);
  return gardes;
}

function restaurer(dossier) {
  let n = 0;
  for (const nom of fs.readdirSync(dossier)) {
    if (!nom.endsWith('.json')) continue;
    const f = path.join(dossier, nom);
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const s of d.result) {
      if (s.url.startsWith(PREFIXE)) s.url = pathToFileURL(path.join(DEPOT, s.url.slice(PREFIXE.length))).href;
    }
    fs.writeFileSync(f, JSON.stringify(d));
    n++;
  }
  console.log(`${n} relevé(s) rendus au dépôt ${DEPOT}`);
  return n;
}

if (require.main === module) {
  const [commande, ...args] = process.argv.slice(2);
  if (commande === 'filtrer' && args.length === 3) {
    if (!filtrer(...args)) { console.error('Aucun script mesuré : la couverture n\'a pas été relevée.'); process.exit(1); }
  } else if (commande === 'restaurer' && args.length === 1) {
    if (!restaurer(args[0])) { console.error('Aucun relevé à rendre.'); process.exit(1); }
  } else {
    console.error('Usage : couverture-v8.js filtrer <dossier V8> <sortie> <étiquette> | restaurer <dossier>');
    process.exit(2);
  }
}

module.exports = { relatif, filtrer, restaurer };
