'use strict';
/* Les feuilles de style ne gardent que ce qui sert : chaque classe d'un
   sélecteur apparaît, comme mot entier, dans les pages ou les scripts qui
   chargent la feuille. Une classe composée à l'exécution (`etat-${code}`) est
   couverte par son préfixe, déclaré ici avec l'endroit qui la compose.
     node --test outils/recoins/styles.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const RACINE = path.join(__dirname, '..', '..');
const lire = f => fs.readFileSync(path.join(RACINE, f), 'utf8');

// Classes des sélecteurs d'une feuille (commentaires et déclarations ôtés).
function classes(feuille) {
  const css = lire(feuille).replace(/\/\*[\s\S]*?\*\//g, '');
  const r = new Set();
  for (const [, selecteur] of css.matchAll(/([^{}]+)\{/g)) {
    if (selecteur.trim().startsWith('@')) continue;
    for (const [, c] of selecteur.matchAll(/\.([A-Za-z_][\w-]*)/g)) r.add(c);
  }
  return r;
}

const FEUILLES = [
  {
    feuille: 'app/style.css',
    // Application, aide et pages légales (le HTML de l'aide vient de construire-aide.js), atelier,
    // et console du serveur, qui la reçoit aussi (serveur/lib/api.js sert /console/style.css).
    sources: ['app/index.html', 'app/app.js', 'app/service.js', 'app/aide.html', 'app/aide.en.html',
      'app/mentions-legales.html', 'app/mentions-legales.en.html', 'app/confidentialite.html',
      'app/confidentialite.en.html', 'app/404.html', 'app/atelier.html', 'app/atelier.js', 'outils/construire-aide.js',
      'serveur/console/index.html', 'serveur/console/console.js'],
    // Plus aucune classe composée à l'exécution : le terrarium est une photo,
    // choisie par l'attribut data-espece.
    prefixes: []
  },
  {
    feuille: 'app/atelier.css',
    sources: ['app/atelier.html', 'app/atelier.js'],
    // atelier.js, rapport de rodage : etat-${code}, marque-${niveau}, point-${niveau}, repere-${type}.
    prefixes: ['etat-', 'marque-', 'point-', 'repere-']
  },
  {
    feuille: 'serveur/console/console.css',
    sources: ['serveur/console/index.html', 'serveur/console/console.js'],
    // console.js, frise du suivi : alerte-${niveau}, repere-${type}.
    prefixes: ['alerte-', 'repere-']
  }
];

// Un nom de classe devient un motif : tout caractère spécial y est échappé, pas
// seulement le tiret (CodeQL, « Incomplete string escaping »).
const echapperRegex = s => s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');

for (const { feuille, sources, prefixes } of FEUILLES) {
  test(`${feuille} : chaque classe sert`, () => {
    const texte = sources.map(lire).join('\n');
    const toutes = classes(feuille);
    assert.ok(toutes.size > 50, `${toutes.size} classes seulement : l'analyse de ${feuille} a-t-elle échoué ?`);
    const mortes = [...toutes].filter(c => !prefixes.some(p => c.startsWith(p))
      && !new RegExp(`(?<![\\w-])${echapperRegex(c)}(?![\\w-])`).test(texte));
    assert.deepEqual(mortes, [], `classes sans usage dans ${sources.join(', ')}`);
  });
}
