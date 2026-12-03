'use strict';
/* =============================================================================
   Un fichier du dépôt évalué dans une fenêtre jsdom, tel quel.
   -----------------------------------------------------------------------------
   Le texte évalué est celui du fichier, à la lettre près, et porte son adresse
   (file://…) : la couverture de V8 que c8 relève dans Node a alors la même
   forme que celle de Chromium (couverture-navigateur.js), et les deux
   s'additionnent. Un « //# sourceURL » ajouté à la fin allongeait le script :
   c8 ne reconnaissait plus les mêmes fonctions et laissait les zéros d'un
   banc effacer ce qu'un autre avait parcouru.

   Une transformation n'est permise que si elle garde la longueur (service.js,
   module ES, devient un script : « export default » → « window.SERVICE= »).
   ============================================================================= */

const fs = require('fs');
const vm = require('vm');

function evaluerFichier(dom, chemin, transformer) {
  const original = fs.readFileSync(chemin, 'utf8');
  const source = transformer ? transformer(original) : original;
  if (source.length !== original.length) throw new Error(`${chemin} : une transformation doit garder la longueur du fichier`);
  return vm.runInContext(source, dom.getInternalVMContext(), { filename: 'file://' + chemin });
}

// L'onglet Service est un module ES importé à la demande ; jsdom n'importe
// pas de module : il devient un script qui le pose sur window.SERVICE.
const serviceEnScript = s => s.replace('export default function service(app) {', 'window.SERVICE=function service(app) {');

// Une valeur globale posée par un script évalué (const App = … au sommet).
const lire = (dom, nom) => vm.runInContext(nom, dom.getInternalVMContext());

module.exports = { evaluerFichier, serviceEnScript, lire };
