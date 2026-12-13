#!/usr/bin/env node
'use strict';
/* =============================================================================
   Vérifie le site de marque tel qu'il est publié : construit dans un dossier
   temporaire (construire-site.js), puis relu.
   -----------------------------------------------------------------------------
   Sans navigateur (jsdom), donc dans `npm test` :

   1. la construction : seuls la page et ce qu'elle charge sont publiés ; une
      démonstration est marquée « noindex » ; la production est refusée tant
      que la page affirmerait une chose fausse ; la commande de Netlify,
      lancée comme il la lance, donne ce que site/netlify.toml demande ;
   2. la page : tout ce qu'elle charge existe et vient du site, rien n'est en
      ligne (elle vit sous default-src 'self'), ancres, titres, images ;
   3. le référencement : titre, description, adresse canonique, aperçu de
      partage, données structurées égales au texte affiché (et pas de produit
      décrit sans prix), robots.txt et sitemap.xml ;
   4. la charte et le poids : couleurs et polices de l'application, en-têtes ;
   5. le formulaire et les onglets, le script de la page chargé dans jsdom.

   Ce qui demande un vrai navigateur (mise en page, politique de sécurité,
   page sans script, accessibilité) est dans test-site-navigateur.js.

     node test-site.js
   ============================================================================= */

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const { JSDOM } = require('jsdom');
const site = require('./construire-site');

const APP = path.join(__dirname, '..', 'app');
// Les seules adresses de contact qu'une page publique peut montrer.
const CONTACTS = ['contact@exotic-world.fr', 'support@exotic-world.fr', 'security@exotic-world.fr'];
const RESERVATION = 'https://api.exotic-world.fr/api/reservation';

let ok = 0, ko = 0;
const v = (q, c, d = '') => {
  console.log(`   ${c ? '[ OK ]' : '[ECHEC]'} ${q.padEnd(66)} ${d}`);
  c ? ok++ : ko++;
};
const attendre = ms => new Promise(r => setTimeout(r, ms));
const blancs = t => String(t).replace(/[ \t\r\n]+/g, ' ').trim();
const court = (liste, n = 3) => liste.slice(0, n).join(' | ') + (liste.length > n ? ` (+${liste.length - n})` : '');
/** Le message de l'erreur que lève `f`, ou une chaîne vide si elle passe. */
const refus = f => { try { f(); return ''; } catch (e) { return e.message; } };

/** Les variables qu'un netlify.toml donne à un contexte ([context.<nom>.environment]). */
function environnement(toml, contexte) {
  const bloc = String(toml).split(/^\[/m).find(b => b.startsWith(`context.${contexte}.environment]`));
  return bloc ? Object.fromEntries([...bloc.matchAll(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*"([^"]*)"\s*$/gm)].map(m => [m[1], m[2]])) : {};
}

/** Tous les fichiers d'un dossier, chemins relatifs avec des « / ». */
function lister(dossier, prefixe = '') {
  return fs.readdirSync(path.join(dossier, prefixe), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? lister(dossier, prefixe + e.name + '/') : [prefixe + e.name]).sort();
}

/** Largeur et hauteur d'une image PNG, JPEG ou WebP, lues dans son en-tête. */
function dimensions(fichier) {
  const o = fs.readFileSync(fichier);
  if (o.toString('latin1', 1, 4) === 'PNG') return [o.readUInt32BE(16), o.readUInt32BE(20)];
  if (o.toString('latin1', 0, 4) === 'RIFF' && o.toString('latin1', 8, 12) === 'WEBP') {
    const genre = o.toString('latin1', 12, 16);
    if (genre === 'VP8 ') return [o.readUInt16LE(26) & 0x3fff, o.readUInt16LE(28) & 0x3fff];
    if (genre === 'VP8L') { const b = o.readUInt32LE(21); return [(b & 0x3fff) + 1, ((b >> 14) & 0x3fff) + 1]; }
    if (genre === 'VP8X') return [o.readUIntLE(24, 3) + 1, o.readUIntLE(27, 3) + 1];
  }
  if (o[0] === 0xff && o[1] === 0xd8) {
    // JPEG : une suite de segments ; celui qui décrit l'image (SOF) porte ses dimensions.
    for (let i = 2; i + 9 < o.length && o[i] === 0xff;) {
      const code = o[i + 1];
      if (code >= 0xc0 && code <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(code)) return [o.readUInt16BE(i + 7), o.readUInt16BE(i + 5)];
      i += 2 + o.readUInt16BE(i + 2);
    }
  }
  throw new Error(`${path.basename(fichier)} : format d'image non reconnu`);
}

/** Les déclarations « --nom: valeur » du premier bloc :root d'une feuille (le thème clair). */
function jetons(css) {
  const bloc = (/:root\s*\{([^}]*)\}/.exec(css.replace(/\/\*[^]*?\*\//g, '')) || [])[1] || '';
  return new Map([...bloc.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], blancs(m[2])]));
}

/** La page dans jsdom, son script chargé ; `reponse` est ce que le serveur répond à l'envoi. */
function ouvrir(html, script, reponse = { ok: true, status: 201 }) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://exotic-world.fr/', pretendToBeVisual: true });
  const w = dom.window;
  const envois = [];
  w.fetch = async (adresse, options) => { envois.push({ adresse, ...options }); return reponse; };
  w.eval(script);
  const $ = s => w.document.querySelector(s);
  const $$ = s => [...w.document.querySelectorAll(s)];
  return {
    w, $, $$, envois,
    saisir(champ, valeur) { $(champ).value = valeur; $(champ).dispatchEvent(new w.Event('input', { bubbles: true })); },
    envoyer(carte) { $(`${carte} form`).dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })); },
    touche(element, key) { element.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }
  };
}

(async () => {
  const sortie = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  const source = fs.readFileSync(path.join(site.SITE, 'index.html'), 'utf8');
  const netlify = fs.readFileSync(path.join(site.SITE, 'netlify.toml'), 'utf8');
  const existe = chemin => fs.existsSync(path.join(sortie, chemin));

  // ------------------------------------------------------------------ construction
  console.log('\n== Construction');
  const bilan = site.construire({ sortie, reservation: '' });
  const publies = lister(sortie);
  const attendus = [...site.FICHIERS, 'robots.txt', 'sitemap.xml',
    ...site.DOSSIERS.flatMap(d => lister(path.join(site.SITE, d)).map(f => `${d}/${f}`))].sort();
  v('seuls la page et ce qu\'elle charge sont publiés', publies.join() === attendus.join(),
    court(publies.filter(f => !attendus.includes(f)).concat(attendus.filter(f => !publies.includes(f)))));
  const html = fs.readFileSync(path.join(sortie, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(sortie, 'style.css'), 'utf8');
  const script = fs.readFileSync(path.join(sortie, 'site.js'), 'utf8');
  const doc = new JSDOM(html).window.document;
  const meta = nom => (doc.querySelector(`meta[name="${nom}"], meta[property="${nom}"]`) || { content: null }).content;
  v('sans adresse de réservation : démonstration, marquée « noindex »', !bilan.production && meta('exotic-reservation') === '' && meta('robots') === 'noindex');
  v('la source, elle, ne porte pas « noindex »', !/noindex/.test(new JSDOM(source).window.document.querySelector('meta[name="robots"]').content));

  const canonique = site.adresseCanonique(source);
  const permises = site.originesPermises(netlify);
  v('production refusée sans adresse de réservation', /EXOTIC_RESERVATION est vide/.test(refus(() => site.page(source, { production: true, reservation: '' }))));
  if (/\sdata-exemple\b/.test(source))
    v('production refusée tant que le compteur est un exemple', /data-exemple/.test(refus(() => site.page(source, { production: true, reservation: RESERVATION }))));
  const ailleurs = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  v('un refus n\'écrit rien', !!refus(() => site.construire({ sortie: ailleurs, production: true, reservation: '' })) && !fs.readdirSync(ailleurs).length);
  fs.rmSync(ailleurs, { recursive: true, force: true });
  const production = new JSDOM(site.page(source.replace(/\sdata-exemple\b/g, ''), { production: true, reservation: RESERVATION })).window.document;
  v('production acceptée une fois l\'adresse et le compteur vrais : indexable',
    production.querySelector('meta[name="exotic-reservation"]').content === RESERVATION
    && !/noindex/.test(production.querySelector('meta[name="robots"]').content));
  const adresse = (valeur, production = true) => refus(() => site.adresseReservation(valeur, { production, canonique, permises }));
  v('adresse de réservation : https exigé, origine permise par connect-src',
    !adresse(RESERVATION) && !adresse(canonique + 'api/reservation') && /https/.test(adresse('http://api.exotic-world.fr/api/reservation'))
    && /connect-src/.test(adresse('https://ailleurs.exemple/api')) && /identifiants/.test(adresse('https://a:b@api.exotic-world.fr/x'))
    && !adresse('http://127.0.0.1:8080/api/reservation', false) && /https/.test(adresse('http://127.0.0.1:8080/api/reservation')));

  const mode = (args, env) => { try { return site.enProduction(args, env); } catch (e) { return e.message; } };
  v('production : --production, ou CONTEXT=production ; les aperçus de Netlify restent en démonstration',
    mode(['--production'], {}) === true && mode([], { CONTEXT: 'production' }) === true
    && mode([], { CONTEXT: 'deploy-preview' }) === false && mode([], { CONTEXT: 'branch-deploy' }) === false && mode([], {}) === false);
  v('EXOTIC_SITE=demonstration garde la démonstration ; contradiction et faute de frappe refusées',
    mode([], { CONTEXT: 'production', EXOTIC_SITE: 'demonstration' }) === false
    && /contredisent/.test(String(mode(['--production'], { EXOTIC_SITE: 'demonstration' })))
    && /seule la valeur/.test(String(mode([], { CONTEXT: 'production', EXOTIC_SITE: 'demo' }))));

  // La commande de Netlify, lancée comme il la lance : depuis site/, avec CONTEXT=production et les
  // variables que site/netlify.toml donne à ce contexte. Rien d'autre de l'environnement ne passe.
  const lancer = env => {
    const ici = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
    const r = spawnSync(process.execPath, [path.join(__dirname, 'construire-site.js'), '--sortie', ici],
      { cwd: site.SITE, encoding: 'utf8', env: { PATH: process.env.PATH || '', ...env } });
    const fichier = path.join(ici, 'index.html');
    const publiee = fs.existsSync(fichier) ? new JSDOM(fs.readFileSync(fichier, 'utf8')).window.document : null;
    fs.rmSync(ici, { recursive: true, force: true });
    return { code: r.status, journal: blancs((r.stdout || '') + ' ' + (r.stderr || '')), publiee };
  };
  const contexteNetlify = environnement(netlify, 'production');
  const branche = lancer({ CONTEXT: 'production', ...contexteNetlify });
  const verdict = (q, c, r) => v(q, c, c ? '' : `code ${r.code} : ${r.journal.slice(0, 120)}`);
  if (contexteNetlify.EXOTIC_SITE === 'demonstration')
    verdict('Netlify, branche de production : la démonstration publique, « noindex »', branche.code === 0 && !!branche.publiee
      && branche.publiee.querySelector('meta[name="robots"]').content === 'noindex'
      && branche.publiee.querySelector('meta[name="exotic-reservation"]').content === '', branche);
  else
    verdict('Netlify, branche de production : refusée sans EXOTIC_RESERVATION', branche.code === 1 && /production refusée/.test(branche.journal), branche);
  const sansVariable = lancer({ CONTEXT: 'production' });
  verdict('sans EXOTIC_SITE, la production reste refusée', sansVariable.code === 1 && /production refusée/.test(sansVariable.journal), sansVariable);

  // ------------------------------------------------------------------ la page
  console.log('\n== La page');
  v('langue déclarée : français', doc.documentElement.lang === 'fr');
  v('un seul titre principal', doc.querySelectorAll('h1').length === 1);
  const niveaux = [...doc.querySelectorAll('h1, h2, h3, h4, h5, h6')].map(t => Number(t.tagName[1]));
  v('titres sans niveau sauté', niveaux[0] === 1 && niveaux.every((n, i) => !i || n <= niveaux[i - 1] + 1), niveaux.join(' '));
  const ids = [...doc.querySelectorAll('[id]')].map(e => e.id);
  v('aucun identifiant en double', new Set(ids).size === ids.length, court(ids.filter((id, i) => ids.indexOf(id) !== i)));
  const renvois = [...doc.querySelectorAll('a[href^="#"], use[href^="#"]')].map(e => e.getAttribute('href').slice(1))
    .concat(...['for', 'aria-controls', 'aria-labelledby', 'aria-describedby'].map(a =>
      [...doc.querySelectorAll(`[${a}]`)].flatMap(e => e.getAttribute(a).split(/\s+/))));
  v(`chaque ancre et chaque renvoi a sa cible (${renvois.length})`, renvois.every(id => ids.includes(id)), court(renvois.filter(id => !ids.includes(id))));

  const jeu = valeur => String(valeur || '').split(',').map(c => c.trim().split(/\s+/)[0]).filter(Boolean);
  const ressources = [
    ...[...doc.querySelectorAll('img, script[src]')].map(e => e.getAttribute('src')),
    ...[...doc.querySelectorAll('img, source')].flatMap(e => jeu(e.getAttribute('srcset'))),
    ...[...doc.querySelectorAll('link[href]:not([rel="canonical"])')].map(e => e.getAttribute('href')),
    ...[...doc.querySelectorAll('link[imagesrcset]')].flatMap(e => jeu(e.getAttribute('imagesrcset'))),
    ...[...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(m => m[1])
  ];
  const tierces = ressources.filter(r => /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(r));
  v('aucune ressource tierce', !tierces.length, court(tierces));
  const absentes = [...new Set(ressources)].filter(r => !tierces.includes(r) && !existe(r.split(/[?#]/)[0]));
  v(`chaque ressource chargée est publiée (${new Set(ressources).size})`, !absentes.length, court(absentes));
  const cites = html + css;
  const orphelins = publies.filter(f => f.startsWith('images/') && !cites.includes(f));
  v('aucune image publiée sans emploi', !orphelins.length, court(orphelins));

  const enLigne = [...doc.querySelectorAll('style, [style], script:not([src]):not([type="application/ld+json"])')].map(e => e.tagName.toLowerCase())
    .concat([...doc.querySelectorAll('*')].flatMap(e => e.getAttributeNames().filter(a => a.startsWith('on'))));
  v('ni style ni script en ligne, aucun gestionnaire dans le HTML', !enLigne.length, court(enLigne));
  const scripts = [...doc.querySelectorAll('script[src]')];
  v('le script est différé : la page s\'affiche sans lui', scripts.length === 1 && scripts[0].defer);

  const photos = [...doc.querySelectorAll('img')];
  const malDites = photos.filter(i => !blancs(i.getAttribute('alt') || '')).map(i => i.getAttribute('src'));
  v(`chaque image a son texte de remplacement (${photos.length})`, !malDites.length, court(malDites));
  const malMesurees = photos.filter(i => {
    const [l, h] = dimensions(path.join(sortie, i.getAttribute('src')));
    return Number(i.getAttribute('width')) !== l || Number(i.getAttribute('height')) !== h;
  }).map(i => i.getAttribute('src'));
  v('largeur et hauteur déclarées : celles du fichier', !malMesurees.length, court(malMesurees));
  v('seule la première image se charge tout de suite', photos[0].getAttribute('fetchpriority') === 'high' && !photos[0].hasAttribute('loading')
    && photos.slice(1).every(i => i.getAttribute('loading') === 'lazy'));

  const liens = [...doc.querySelectorAll('a[href]')].map(a => a.getAttribute('href')).filter(h => !h.startsWith('#'));
  const horsMarque = liens.filter(h => h.startsWith('mailto:') ? !CONTACTS.includes(h.slice(7))
    : !/^https:\/\/([a-z0-9-]+\.)?exotic-world\.fr\//.test(h));
  v('liens sortants : le domaine de la marque, en https, et ses adresses de contact', !horsMarque.length, court(horsMarque));
  const melsEcrits = [...new Set(blancs(doc.body.textContent).match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || [])];
  v('aucune adresse personnelle dans le texte', melsEcrits.every(m => CONTACTS.includes(m) || /@exemple\.fr$/.test(m)), court(melsEcrits));
  v('le compteur d\'exemple se dit comme tel', !doc.querySelector('[data-exemple]') || !!doc.querySelector('[data-r="demonstration"]'));

  // ------------------------------------------------------------------ référencement
  console.log('\n== Référencement');
  const titre = blancs(doc.title), description = blancs(meta('description') || '');
  v('titre de 30 à 60 caractères, marque comprise', titre.length >= 30 && titre.length <= 60 && titre.includes(site.MARQUE), `${titre.length} caractères`);
  v('description de 70 à 160 caractères', description.length >= 70 && description.length <= 160, `${description.length} caractères`);
  v('adresse canonique : la racine du domaine, reprise par og:url', meta('og:url') === canonique && doc.querySelector('link[rel="canonical"]').href === canonique, canonique);
  v('aperçu de partage : type, langue, nom du site, titre, description',
    meta('og:type') === 'website' && meta('og:locale') === 'fr_FR' && meta('og:site_name') === site.MARQUE
    && !!blancs(meta('og:title') || '') && !!blancs(meta('og:description') || '') && meta('twitter:card') === 'summary_large_image');
  const partage = String(meta('og:image') || '');
  const fichierPartage = partage.startsWith(canonique) ? partage.slice(canonique.length) : '';
  const taillePartage = fichierPartage && existe(fichierPartage) ? dimensions(path.join(sortie, fichierPartage)) : [0, 0];
  v('image de partage : adresse entière, 1200 × 630 comme annoncé, décrite',
    taillePartage.join('×') === '1200×630' && meta('og:image:width') === '1200' && meta('og:image:height') === '630' && !!blancs(meta('og:image:alt') || ''),
    `${partage} ${taillePartage.join('×')}`);
  const icone = doc.querySelector('link[rel="icon"][type="image/png"]'), pomme = doc.querySelector('link[rel="apple-touch-icon"]');
  const tailleIcone = icone ? dimensions(path.join(sortie, icone.getAttribute('href'))) : [0, 0];
  v('icône en PNG pour les moteurs de recherche : carrée, 48 px au moins',
    tailleIcone[0] === tailleIcone[1] && tailleIcone[0] >= 48 && icone.getAttribute('sizes') === tailleIcone.join('x'), tailleIcone.join('×'));
  v('icône pour iOS : 180 × 180', !!pomme && dimensions(path.join(sortie, pomme.getAttribute('href'))).join('×') === '180×180');

  const blocs = [...doc.querySelectorAll('script[type="application/ld+json"]')];
  let graphe = [];
  try { graphe = JSON.parse(blocs[0].textContent)['@graph']; } catch (e) { /* dit par le contrôle suivant */ }
  const noeud = type => graphe.find(n => n['@type'] === type) || {};
  v('données structurées : un seul bloc, lisible, sans « < » qui le refermerait', blocs.length === 1 && graphe.length > 0 && !blocs[0].textContent.includes('<'));
  v('organisation, site, page et questions y sont', ['Organization', 'WebSite', 'WebPage', 'FAQPage'].every(t => noeud(t)['@id']),
    graphe.map(n => n['@type']).join(' '));
  const connus = graphe.map(n => n['@id']);
  const cites2 = graphe.flatMap(n => Object.values(n)).filter(x => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).join() === '@id').map(x => x['@id']);
  v('chaque renvoi entre elles a sa cible', cites2.length > 0 && cites2.every(id => connus.includes(id)), court(cites2.filter(id => !connus.includes(id))));
  v('nom du site : celui de la marque, à l\'adresse canonique', noeud('WebSite').name === site.MARQUE && noeud('WebSite').url === canonique && noeud('Organization').name === site.MARQUE);
  v('la page y porte son titre et sa description', noeud('WebPage').name === titre && noeud('WebPage').description === description);
  v('image principale de la page : publiée', existe(String((noeud('WebPage').primaryImageOfPage || {}).url || '').slice(canonique.length) || 'absente'));
  // Un produit sans prix serait signalé comme invalide : il n'est décrit qu'avec son offre.
  v('pas de produit décrit sans prix', site.PRODUIT.offre ? !!noeud('Product').offers : !noeud('Product')['@id'] && !noeud('WebPage').about);
  const avecOffre = site.donneesStructurees(source, { ...site.PRODUIT, offre: { prix: '129.00', devise: 'EUR', disponibilite: 'PreOrder' } })['@graph'];
  const produit = avecOffre.find(n => n['@type'] === 'Product') || {};
  v('le jour où il a un prix : nom, description lue dans la page, images publiées, offre complète',
    produit.name === site.PRODUIT.nom && produit.description === blancs(doc.querySelector('p.chapeau').textContent)
    && (produit.image || []).length > 0 && produit.image.every(i => i.startsWith(canonique) && existe(i.slice(canonique.length)))
    && !!produit.offers && produit.offers.price === '129.00' && produit.offers.priceCurrency === 'EUR'
    && produit.offers.availability === 'https://schema.org/PreOrder' && avecOffre.find(n => n['@type'] === 'WebPage').about['@id'] === produit['@id']);
  const affichees = [...doc.querySelectorAll('details')].map(d => [blancs(d.querySelector('summary').textContent), blancs(d.querySelector('p').textContent)]);
  const declarees = (noeud('FAQPage').mainEntity || []).map(q => [q.name, q.acceptedAnswer.text]);
  v(`les ${affichees.length} questions déclarées sont celles qu'on lit, mot pour mot`, affichees.length > 0 && JSON.stringify(affichees) === JSON.stringify(declarees));

  const robots = fs.readFileSync(path.join(sortie, 'robots.txt'), 'utf8');
  v('robots.txt : rien d\'interdit, le plan du site annoncé', /^User-agent: \*$/m.test(robots) && !/^Disallow: \S/m.test(robots) && robots.includes(`Sitemap: ${canonique}sitemap.xml`));
  const plan = new JSDOM(fs.readFileSync(path.join(sortie, 'sitemap.xml'), 'utf8'), { contentType: 'text/xml' }).window.document;
  const pages = [...plan.getElementsByTagName('loc')].map(l => l.textContent);
  const imagesPlan = [...plan.getElementsByTagName('image:loc')].map(l => l.textContent);
  v('sitemap.xml : la page, à son adresse canonique', pages.length === 1 && pages[0] === canonique, court(pages));
  v(`sitemap.xml : les ${imagesPlan.length} images de la page, toutes publiées`,
    imagesPlan.length === new Set(photos.map(i => i.getAttribute('src'))).size && imagesPlan.every(i => i.startsWith(canonique) && existe(i.slice(canonique.length))));

  // ------------------------------------------------------------------ charte, poids, en-têtes
  console.log('\n== Charte, poids, en-têtes');
  const duSite = jetons(css), deLAppli = jetons(fs.readFileSync(path.join(APP, 'style.css'), 'utf8'));
  const communs = [...duSite.keys()].filter(nom => deLAppli.has(nom));
  const divergents = communs.filter(nom => duSite.get(nom) !== deLAppli.get(nom));
  v(`les ${communs.length} jetons repris de l'application ont sa valeur`, communs.length >= 10 && !divergents.length, court(divergents));
  // Les températures proposées par animal sont celles de l'application (ESPECES dans app/app.js).
  const especes = new Map([...fs.readFileSync(path.join(APP, 'app.js'), 'utf8')
    .matchAll(/'([a-z-]+)': \{ nom: '\w+', jour: \[(\d+), (\d+)\], nuit: \[(\d+), (\d+)\] \}/g)].map(m => [m[1], m.slice(2).join()]));
  const proposees = [...doc.querySelectorAll('.espece')].map(e => [e.id.replace(/^espece-/, ''),
    [...e.querySelectorAll('.temperatures dd'), e.querySelector('.espece-nuit')].flatMap(x => (x ? x.textContent : '').match(/\d+/g) || []).join()]);
  const ecarts = proposees.filter(([nom, temperatures]) => especes.get(nom) !== temperatures).map(([nom, temperatures]) => `${nom} ${temperatures}`);
  v(`températures proposées pour ${proposees.length} animaux : celles de l'application`, proposees.length >= 2 && !ecarts.length, court(ecarts));
  const polices = lister(path.join(sortie, 'polices')).filter(f => f.endsWith('.woff2'));
  v('polices : celles de l\'application, octet pour octet, avec leur licence',
    polices.length === 2 && existe('polices/OFL.txt') && polices.every(f => fs.existsSync(path.join(APP, 'polices', f))
      && fs.readFileSync(path.join(APP, 'polices', f)).equals(fs.readFileSync(path.join(sortie, 'polices', f)))));
  const gzip = f => zlib.gzipSync(fs.readFileSync(path.join(sortie, f)), { level: 9 }).length;
  const poids = site.FICHIERS.reduce((s, f) => s + gzip(f), 0) + polices.reduce((s, f) => s + fs.statSync(path.join(sortie, 'polices', f)).size, 0);
  v('HTML, CSS, script (gzip) et polices : moins de 150 Ko', poids < 150 * 1024, `${(poids / 1024).toFixed(1)} Ko`);
  const premiere = [photos[0].getAttribute('src'), ...jeu(photos[0].getAttribute('srcset'))].map(f => fs.statSync(path.join(sortie, f)).size);
  v('première photo : moins de 200 Ko dans chaque largeur', Math.max(...premiere) < 200 * 1024, `${(Math.max(...premiere) / 1024).toFixed(1)} Ko au plus`);
  const tetes = site.enTetes(netlify);
  const politique = new Map((tetes['Content-Security-Policy'] || '').split(';').map(d => d.trim().split(/\s+/)).map(([nom, ...valeurs]) => [nom, valeurs]));
  v('politique de sécurité : tout vient du site, rien en ligne, pas de cadre',
    (politique.get('default-src') || []).join() === '\'self\'' && !(tetes['Content-Security-Policy'] || '').includes('unsafe')
    && (politique.get('frame-ancestors') || []).join() === '\'none\'' && (politique.get('script-src') || []).join() === '\'self\''
    && (politique.get('style-src') || []).join() === '\'self\'');
  v('en-têtes : nosniff, référent limité, HTTPS imposé', tetes['X-Content-Type-Options'] === 'nosniff' && /origin/.test(tetes['Referrer-Policy'] || '')
    && /max-age=\d{8}/.test(tetes['Strict-Transport-Security'] || ''));
  v('Netlify publie ce que construit construire-site.js', /^\s*publish\s*=\s*"public"\s*$/m.test(netlify) && /^\s*command\s*=\s*"node \.\.\/outils\/construire-site\.js"\s*$/m.test(netlify));

  // ------------------------------------------------------------------ formulaire et onglets
  console.log('\n== Réservation, en démonstration');
  let p = ouvrir(html, script);
  const reserves = () => p.$$('[data-r="reserves"]').map(e => e.textContent).join();
  const depart = Number(p.$('[data-r="reserves"]').textContent), serie = Number(p.$('[data-r="serie"]').textContent);
  v('la page se dit en démonstration', !p.$('[data-r="demonstration"]').hidden);
  v('la jauge suit les deux nombres affichés', p.$('[data-r="jauge"]').style.width === `${depart / serie * 100}%`, p.$('[data-r="jauge"]').style.width);
  p.envoyer('#carte-accueil');
  v('envoi vide : message, champ marqué, curseur dans le champ', p.$('#carte-accueil .reservation-erreur').textContent === 'Écris ton e-mail pour garder ta place.'
    && p.$('#mel-accueil').getAttribute('aria-invalid') === 'true' && p.w.document.activeElement.id === 'mel-accueil');
  p.saisir('#mel-accueil', 'essai@exemple');
  v('dès la correction, le message s\'efface', p.$('#carte-accueil .reservation-erreur').hidden && !p.$('#mel-accueil').hasAttribute('aria-invalid'));
  p.envoyer('#carte-accueil');
  v('e-mail incomplet : dit', p.$('#carte-accueil .reservation-erreur').textContent === 'Cet e-mail a l’air incomplet. Vérifie-le.');
  p.saisir('#mel-accueil', 'essai@exemple.fr');
  p.envoyer('#carte-accueil');
  v('pendant l\'envoi : bouton inactif', p.$('#carte-accueil button[type="submit"]').disabled);
  await attendre(700);
  const cartes = p.$$('[data-reservation]');
  v(`réussite : les ${cartes.length} cartes confirment, les formulaires s'effacent`, cartes.length >= 2
    && cartes.every(c => !c.querySelector('.reservation-fait').hidden && c.querySelector('.reservation-form').hidden));
  v('réussite : le compteur avance partout, la jauge aussi', p.$$('[data-r="reserves"]').every(e => Number(e.textContent) === depart + 1)
    && p.$('[data-r="jauge"]').style.width === `${(depart + 1) / serie * 100}%`, reserves());
  v('réussite : la confirmation prend le focus et dit « démonstration »', p.w.document.activeElement.closest('#carte-accueil') !== null
    && p.w.document.activeElement.classList.contains('reservation-fait') && p.$('#carte-accueil .reservation-fait').textContent.includes('Démonstration : rien n’a été envoyé.'));
  v('démonstration : rien n\'est envoyé', p.envois.length === 0);

  console.log('\n== Réservation, envoyée');
  const reelle = site.page(source, { reservation: RESERVATION });
  p = ouvrir(reelle, script);
  v('pas de mention de démonstration', p.$('[data-r="demonstration"]').hidden);
  p.$('#onglet-python-royal').click();
  p.saisir('#mel-serie', '  essai@exemple.fr ');
  p.envoyer('#carte-serie');
  p.envoyer('#carte-serie');
  await attendre(50);
  const corps = p.envois.length ? JSON.parse(p.envois[0].body) : {};
  v('un seul envoi, même validé deux fois', p.envois.length === 1);
  v('à l\'adresse donnée, en JSON : e-mail nettoyé, animal choisi, série', p.envois.length === 1 && p.envois[0].adresse === RESERVATION && p.envois[0].method === 'POST'
    && p.envois[0].headers['Content-Type'] === 'application/json' && corps.email === 'essai@exemple.fr' && corps.espece === 'python-royal' && corps.origine === 'serie-01',
  JSON.stringify(corps));
  v('confirmation sans mention de démonstration', !p.$('#carte-serie .reservation-fait').hidden && !p.$('#carte-serie .reservation-fait').textContent.includes('Démonstration'));

  p = ouvrir(reelle, script);
  p.$('#carte-accueil input[name="site"]').value = 'robot';
  p.saisir('#mel-accueil', 'robot@exemple.fr');
  p.envoyer('#carte-accueil');
  await attendre(50);
  v('champ piège rempli : confirmation, mais ni envoi ni compteur', !p.$('#carte-accueil .reservation-fait').hidden && p.envois.length === 0
    && Number(p.$('[data-r="reserves"]').textContent) === depart);

  p = ouvrir(reelle, script, { ok: false, status: 500 });
  p.saisir('#mel-fin', 'essai@exemple.fr');
  p.envoyer('.fin');
  await attendre(50);
  v('le serveur refuse : c\'est dit, le formulaire reste, le compteur ne bouge pas', p.envois.length === 1
    && p.$('.fin .reservation-erreur').textContent.startsWith('La réservation n’est pas partie.') && !p.$('.fin .reservation-form').hidden
    && !p.$('.fin button[type="submit"]').disabled && p.$('.fin .reservation-fait').hidden && Number(p.$('[data-r="reserves"]').textContent) === depart);

  console.log('\n== Choix de l\'animal');
  p = ouvrir(html, script);
  const onglets = p.$$('[role="tab"]'), panneaux = p.$$('[role="tabpanel"]');
  const visible = () => panneaux.filter(x => !x.hidden).map(x => x.id).join();
  const choisi = () => onglets.filter(o => o.getAttribute('aria-selected') === 'true').map(o => o.id).join();
  v(`${onglets.length} onglets, autant de panneaux, un seul affiché au départ`, onglets.length >= 2 && panneaux.length === onglets.length
    && onglets.every(o => p.w.document.getElementById(o.getAttribute('aria-controls'))) && choisi() === onglets[0].id);
  onglets[2].click();
  v('clic : l\'onglet est choisi, son panneau seul affiché', choisi() === onglets[2].id && visible() === onglets[2].getAttribute('aria-controls'));
  v('un seul onglet dans l\'ordre de tabulation', onglets.filter(o => o.tabIndex === 0).length === 1 && onglets[2].tabIndex === 0);
  p.touche(onglets[2], 'ArrowRight');
  v('flèche droite : onglet suivant, qui prend le focus', choisi() === onglets[3].id && p.w.document.activeElement === onglets[3]);
  p.touche(onglets[3], 'End');
  p.touche(onglets[onglets.length - 1], 'ArrowRight');
  v('au bout, la flèche droite revient au premier', choisi() === onglets[0].id);
  p.touche(onglets[0], 'ArrowLeft');
  v('au début, la flèche gauche va au dernier', choisi() === onglets[onglets.length - 1].id);
  p.touche(onglets[onglets.length - 1], 'Home');
  v('Début : premier onglet', choisi() === onglets[0].id && visible() === onglets[0].getAttribute('aria-controls'));

  fs.rmSync(sortie, { recursive: true, force: true });
  console.log(`\n=== ${ko ? 'DES TESTS ONT ECHOUE' : 'SITE DE MARQUE CONFORME'} (${ok} reussite(s), ${ko} echec(s)) ===`);
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error('Test interrompu :', e); process.exit(2); });
