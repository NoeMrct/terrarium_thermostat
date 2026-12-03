'use strict';
/* Les textes de l'application (app.js, textes.en.js) et du module Service
   (service.js). Le français est la référence et t() (tx() dans service.js)
   n'a pas de repli sur la
   clé brute : chaque clé connue d'avance (littérale, ou tirée d'une table
   constante) existe donc en français ; l'anglais a toutes les clés françaises,
   et aucune que le français ignore (sauf sa table « page », pour le HTML).
   Les clés vraiment dynamiques (paramètre d'une fonction, retour d'un appel)
   sont lues à l'exécution par les autres tests.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const espree = require('../node_modules/espree');

const APP = path.join(__dirname, '..', '..', 'app');
const analyser = (fichier, module) => espree.parse(fs.readFileSync(path.join(APP, fichier), 'utf8'),
  { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', loc: true });

function parcourir(n, f) {
  if (!n || typeof n.type !== 'string') return;
  f(n);
  for (const k of Object.keys(n)) {
    const v = n[k];
    if (Array.isArray(v)) v.forEach(x => parcourir(x, f));
    else if (v && typeof v.type === 'string') parcourir(v, f);
  }
}
const nomCle = p => (p.key.type === 'Identifier' ? p.key.name : p.key.value);
const cles = obj => new Set(obj.properties.filter(p => p.type === 'Property').map(nomCle));
function tables(ast) {
  let t = null;
  parcourir(ast, n => { if (n.type === 'VariableDeclarator' && n.id.name === 'TEXTES') t = n.init; });
  const r = {};
  for (const p of t.properties) r[nomCle(p)] = cles(p.value);
  return r;
}

// Les clés que peut recevoir t(…) : littérales, des deux côtés d'un ?: ou d'un
// ||, ou tirées d'une table constante (objet, tableau, tableau de tableaux).
function clesUtilisees(ast, nom) {
  const decl = new Map();
  parcourir(ast, n => { if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init) (decl.get(n.id.name) || decl.set(n.id.name, []).get(n.id.name)).push(n.init); });
  const chaines = n => {
    if (!n) return [];
    if (n.type === 'Literal') return typeof n.value === 'string' ? [n.value] : [];
    if (n.type === 'TemplateLiteral') return n.expressions.length ? [] : [n.quasis[0].value.cooked];
    if (n.type === 'ArrayExpression') return n.elements.flatMap(chaines);
    if (n.type === 'ObjectExpression') return n.properties.filter(p => p.type === 'Property').flatMap(p => chaines(p.value));
    return [];
  };
  const valeur = (n, vus = new Set()) => {
    if (!n) return [];
    switch (n.type) {
      case 'Literal': case 'TemplateLiteral': return chaines(n);
      case 'ConditionalExpression': return [...valeur(n.consequent, vus), ...valeur(n.alternate, vus)];
      case 'LogicalExpression': return [...valeur(n.left, vus), ...valeur(n.right, vus)];
      case 'Identifier': {
        if (vus.has(n.name)) return [];
        const inits = decl.get(n.name) || [];
        return inits.length === 1 ? valeur(inits[0], new Set([...vus, n.name])) : [];
      }
      case 'MemberExpression': {
        if (!n.computed) return [];
        // tableau de tableaux, indice littéral : RUBRIQUES[i][1]
        if (n.property.type === 'Literal' && typeof n.property.value === 'number' && n.object.type === 'MemberExpression') {
          const tab = table(n.object.object);
          return tab && tab.type === 'ArrayExpression' ? tab.elements.flatMap(e => (e && e.type === 'ArrayExpression' ? chaines(e.elements[n.property.value]) : [])) : [];
        }
        const tab = table(n.object);
        return tab ? chaines(tab) : [];
      }
      default: return [];
    }
  };
  const table = n => {
    if (!n) return null;
    if (n.type === 'ObjectExpression' || n.type === 'ArrayExpression') return n;
    if (n.type === 'Identifier') { const inits = decl.get(n.name) || []; return inits.length === 1 ? table(inits[0]) : null; }
    return null;
  };
  const utilisees = [];
  parcourir(ast, n => {
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === nom && n.arguments.length) {
      for (const c of valeur(n.arguments[0])) utilisees.push({ cle: c, ligne: n.loc.start.line });
    }
  });
  return utilisees;
}

test('app.js : chaque clé connue d\'avance passée à t() existe en français', () => {
  const ast = analyser('app.js');
  const { fr } = tables(ast);
  const utilisees = clesUtilisees(ast, 't');
  assert.ok(utilisees.length > 900, `${utilisees.length} clés seulement : l'analyse a-t-elle perdu t() ?`);
  // Les tables dont les clés passent par un paramètre : FAQ (question et réponse), rubriques.
  const valeursDe = nom => { let v = null; parcourir(ast, n => { if (n.type === 'VariableDeclarator' && n.id.name === nom) v = n.init; }); return v; };
  const faq = valeursDe('FAQ').elements.map(e => e.value);
  assert.ok(faq.length);
  for (const k of faq) utilisees.push({ cle: k, ligne: 'FAQ' }, { cle: k + 'R', ligne: 'FAQ' });
  const manquantes = utilisees.filter(u => !fr.has(u.cle)).map(u => `${u.cle} (ligne ${u.ligne})`);
  assert.deepEqual(manquantes, []);
});

test('service.js : chaque clé connue d\'avance passée à tx() existe en français', () => {
  const ast = analyser('service.js', true);
  const { fr } = tables(ast);
  const utilisees = clesUtilisees(ast, 'tx');
  assert.ok(utilisees.length > 80, `${utilisees.length} clés seulement`);
  assert.deepEqual(utilisees.filter(u => !fr.has(u.cle)).map(u => `${u.cle} (ligne ${u.ligne})`), []);
});

test('l\'anglais a toutes les clés françaises, et aucune de plus (hors « page »)', () => {
  const { fr } = tables(analyser('app.js'));
  let en = null;
  parcourir(analyser('textes.en.js', true), n => { if (n.type === 'ExportDefaultDeclaration') en = cles(n.declaration); });
  assert.deepEqual([...fr].filter(k => !en.has(k)), []);
  assert.deepEqual([...en].filter(k => !fr.has(k) && k !== 'page'), []);
  const sv = tables(analyser('service.js', true));
  assert.deepEqual([...sv.fr].filter(k => !sv.en.has(k)), []);
  assert.deepEqual([...sv.en].filter(k => !sv.fr.has(k)), []);
});
