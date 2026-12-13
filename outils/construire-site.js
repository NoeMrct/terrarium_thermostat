#!/usr/bin/env node
'use strict';
/* =============================================================================
   Construit le site de marque : site/ → site/public/ (commande de build du
   second site Netlify, voir site/netlify.toml).
   -----------------------------------------------------------------------------
   Le site n'a pour l'instant qu'une page, écrite à la main : site/index.html,
   qui s'ouvre telle quelle d'un double-clic. La construction n'y écrit que ce
   qui ne peut pas l'être d'avance, ou qui ferait doublon avec le texte :

     1. l'adresse qui reçoit les réservations, que l'hébergeur donne dans la
        variable EXOTIC_RESERVATION (balise <meta name="exotic-reservation">,
        vide dans le dépôt) ;
     2. les données structurées (JSON-LD), tirées du contenu de la page : une
        question n'est écrite qu'une fois, dans son <details> ;
     3. robots.txt et sitemap.xml, tirés de l'adresse canonique de la page.

   Seuls la page et ce qu'elle charge sont publiés : LISEZMOI.md et
   netlify.toml restent dans site/.

   Deux constructions :
   - démonstration (par défaut) : sans EXOTIC_RESERVATION, le formulaire
     n'envoie rien et le compteur est un exemple. La page reçoit « noindex » :
     une démonstration n'a rien à faire dans un moteur de recherche ;
   - production (--production, ou CONTEXT=production que pose Netlify) :
     refusée tant que la page affirmerait une chose fausse — pas d'adresse de
     réservation, ou un compteur encore marqué data-exemple.

   EXOTIC_SITE=demonstration garde la démonstration même quand Netlify pose
   CONTEXT=production. site/netlify.toml la pose tant que le service de
   réservation n'existe pas : la page se montre à l'adresse publique du site,
   sans être indexée ni promettre une place qu'elle ne garde pas.

   Aucune dépendance : l'hébergeur lance ce fichier sans rien installer.

     node construire-site.js [--production] [--sortie dossier]
   ============================================================================= */

const fs = require('fs');
const os = require('os');
const path = require('path');

const SITE = path.join(__dirname, '..', 'site');
const SORTIE = path.join(SITE, 'public');

// Ce qui est publié, et rien d'autre.
const FICHIERS = ['index.html', 'style.css', 'site.js'];
const DOSSIERS = ['images', 'polices'];

const MARQUE = 'Exotic World';
const CONTACT = 'contact@exotic-world.fr';
// Le produit que la page présente. Son nom commercial n'est pas encore fixé
// (docs/guidelines/marque.md §5) : c'est celui de la première mention.
// Tant qu'il n'a pas de prix, il n'est pas décrit comme « Product » dans les
// données structurées : Google tient pour invalide un produit sans prix, sans
// avis et sans note, et le signale au propriétaire du site. Le jour où le prix
// existe, l'écrire dans la page et ici :
//   offre: { prix: '0.00', devise: 'EUR', disponibilite: 'PreOrder' }
// (disponibilite : un nom de https://schema.org/ItemAvailability).
const PRODUIT = {
  nom: 'Socle chauffant connecté',
  categorie: 'Chauffage pour terrarium',
  images: ['images/hero-jour.webp', 'images/socle.webp', 'images/facade.webp'],
  offre: null
};

const BALISE_RESERVATION = /<meta name="exotic-reservation" content="[^"]*">/;
const BALISE_ROBOTS = /<meta name="robots" content="[^"]*">/;
const EMPLACEMENT_DONNEES = /<!-- Données structurées \(JSON-LD\)[^>]*-->/;
const COMPTEUR_EXEMPLE = /\sdata-exemple\b/;

const NOMMEES = { nbsp: '\u00a0', amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };

/** Le texte d'un morceau de HTML sans balise : entités traduites, blancs resserrés.
    Une entité inconnue est une erreur, pas un texte publié de travers. */
function texte(html) {
  return String(html).replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (tout, nom) => {
    if (nom[0] === '#') return String.fromCodePoint(/^#x/i.test(nom) ? parseInt(nom.slice(2), 16) : Number(nom.slice(1)));
    if (!(nom in NOMMEES)) throw new Error(`entité ${tout} inconnue de construire-site.js`);
    return NOMMEES[nom];
  }).replace(/[ \t\r\n]+/g, ' ').trim();
}

/** La première capture du motif dans la page, traduite en texte ; erreur si elle manque. */
function lire(html, motif, quoi) {
  const m = motif.exec(html);
  if (!m) throw new Error(`site/index.html : ${quoi} introuvable`);
  return texte(m[1]);
}

/** L'adresse canonique de la page : https://hôte/, la racine d'un domaine. */
function adresseCanonique(html) {
  const brute = lire(html, /<link rel="canonical" href="([^"]*)">/, 'adresse canonique (<link rel="canonical">)');
  let u;
  try { u = new URL(brute); } catch (e) { throw new Error(`adresse canonique « ${brute} » illisible`, { cause: e }); }
  if (u.protocol !== 'https:' || u.pathname !== '/' || u.search || u.hash || u.username || u.password || u.href !== brute)
    throw new Error(`adresse canonique « ${brute} » : https://hôte/ attendu, la racine du domaine`);
  return u.href;
}

/** Les questions de la page : [{ question, reponse }], dans l'ordre. Une réponse
    est du texte simple ; une balise dedans fait échouer la lecture plutôt que
    de publier une réponse tronquée. */
function questions(html) {
  const trouvees = [...html.matchAll(/<details(?: open)?>\s*<summary>([^<]*)<\/summary>\s*<p>([^<]*)<\/p>\s*<\/details>/g)]
    .map(m => ({ question: texte(m[1]), reponse: texte(m[2]) }));
  const attendues = (html.match(/<details\b/g) || []).length;
  if (!attendues) throw new Error('site/index.html : aucune question (<details>)');
  if (trouvees.length !== attendues)
    throw new Error(`site/index.html : ${attendues} questions, ${trouvees.length} lues — une question tient en <details><summary>texte</summary><p>texte</p></details>`);
  return trouvees;
}

/** Les images de la page, dans l'ordre, sans doublon (la plus grande déclinaison : celle de src). */
function images(html) {
  return [...new Set([...html.matchAll(/<img\b[^>]*?\ssrc="([^"]+)"/g)].map(m => m[1]))];
}

/** Les données structurées de la page : organisation, site, page, questions, et
    le produit dès qu'il a une offre. */
function donneesStructurees(html, produit = PRODUIT) {
  const adresse = adresseCanonique(html);
  const id = nom => ({ '@id': `${adresse}#${nom}` });
  const dansLaPage = images(html);
  for (const image of produit.images)
    if (!dansLaPage.includes(image)) throw new Error(`site/index.html ne montre plus ${image}, citée comme image du produit`);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', ...id('organisation'), name: MARQUE, url: adresse, email: CONTACT },
      { '@type': 'WebSite', ...id('site'), name: MARQUE, url: adresse, inLanguage: 'fr', publisher: id('organisation') },
      { '@type': 'WebPage', ...id('page'), url: adresse, name: lire(html, /<title>([^<]*)<\/title>/, 'titre'),
        description: lire(html, /<meta name="description" content="([^"]*)">/, 'description'), inLanguage: 'fr',
        isPartOf: id('site'), ...(produit.offre ? { about: id('socle') } : {}),
        primaryImageOfPage: { '@type': 'ImageObject', url: adresse + produit.images[0] } },
      ...(produit.offre ? [{ '@type': 'Product', ...id('socle'), name: produit.nom, category: produit.categorie,
        description: lire(html, /<p class="chapeau">([^<]*)<\/p>/, 'première phrase de présentation (p.chapeau)'),
        brand: { '@type': 'Brand', name: MARQUE }, manufacturer: id('organisation'),
        image: produit.images.map(image => adresse + image),
        offers: { '@type': 'Offer', url: adresse, price: produit.offre.prix, priceCurrency: produit.offre.devise,
          availability: `https://schema.org/${produit.offre.disponibilite}`, seller: id('organisation') } }] : []),
      { '@type': 'FAQPage', ...id('questions'), inLanguage: 'fr', isPartOf: id('page'),
        mainEntity: questions(html).map(q => ({ '@type': 'Question', name: q.question,
          acceptedAnswer: { '@type': 'Answer', text: q.reponse } })) }
    ]
  };
}

/** Le bloc à écrire dans la page. « < » y est écrit \u003c : rien, dans un
    texte de la page, ne peut refermer le bloc avant sa fin. */
function blocDonnees(html) {
  const json = JSON.stringify(donneesStructurees(html)).replace(/</g, '\\u003c');
  return `<script type="application/ld+json">\n${json}\n</script>`;
}

const xml = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** sitemap.xml : la page et ses images. */
function planDuSite(html) {
  const adresse = adresseCanonique(html);
  const lignes = images(html).map(image => `    <image:image><image:loc>${xml(adresse + image)}</image:loc></image:image>`);
  return ['<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">',
    '  <url>', `    <loc>${xml(adresse)}</loc>`, ...lignes, '  </url>', '</urlset>', ''].join('\n');
}

/** robots.txt : tout est ouvert (une démonstration se protège par « noindex », qu'un robot doit pouvoir lire). */
function robots(html) {
  return `User-agent: *\nAllow: /\n\nSitemap: ${adresseCanonique(html)}sitemap.xml\n`;
}

/** Les en-têtes que site/netlify.toml fait envoyer avec chaque fichier (règle « /* »). */
function enTetes(netlify) {
  const regle = String(netlify).split('[[headers]]').slice(1).find(r => /^\s*for\s*=\s*"\/\*"\s*$/m.test(r));
  if (!regle) throw new Error('site/netlify.toml : règle d\'en-têtes pour « /* » introuvable');
  return Object.fromEntries([...regle.matchAll(/^\s*([A-Za-z-]+)\s*=\s*"([^"]*)"\s*$/gm)]
    .filter(m => m[1] !== 'for').map(m => [m[1], m[2]]));
}

/** Les origines que la politique de sécurité du site laisse joindre (connect-src). */
function originesPermises(netlify) {
  const connect = (enTetes(netlify)['Content-Security-Policy'] || '').split(';').map(d => d.trim().split(/\s+/)).find(d => d[0] === 'connect-src');
  return connect ? connect.slice(1) : [];
}

/** L'adresse de réservation, contrôlée ; chaîne vide : démonstration. En
    production, https:// exigé, et une origine que la politique de sécurité
    laisse joindre (sinon le navigateur refuserait l'envoi, en silence pour le
    visiteur). Hors production, http://localhost sert aux bancs. */
function adresseReservation(valeur, { production = false, canonique = '', permises = [] } = {}) {
  const brute = String(valeur == null ? '' : valeur).trim();
  if (!brute) return '';
  let u;
  try { u = new URL(brute); } catch (e) { throw new Error(`EXOTIC_RESERVATION « ${brute} » : adresse illisible (https://hôte/chemin attendu)`, { cause: e }); }
  const local = u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(local && !production)) throw new Error(`EXOTIC_RESERVATION « ${brute} » : https:// exigé`);
  if (u.username || u.password) throw new Error('EXOTIC_RESERVATION : pas d\'identifiants dans l\'adresse');
  if (u.hash) throw new Error(`EXOTIC_RESERVATION « ${brute} » : pas de « # » dans l'adresse`);
  if (production && u.origin !== new URL(canonique).origin && !permises.includes(u.origin))
    throw new Error(`EXOTIC_RESERVATION : ${u.origin} n'est pas permis par connect-src (site/netlify.toml), le navigateur refuserait l'envoi`);
  return u.href;
}

/** La page publiée : balise de réservation, robots, données structurées. */
function page(html, { production = false, reservation = '' } = {}) {
  for (const [motif, quoi] of [[BALISE_RESERVATION, '<meta name="exotic-reservation">'], [BALISE_ROBOTS, '<meta name="robots">'],
                               [EMPLACEMENT_DONNEES, 'l\'emplacement des données structurées']])
    if (!motif.test(html)) throw new Error(`site/index.html : ${quoi} introuvable`);
  if (production && !reservation)
    throw new Error('production refusée : EXOTIC_RESERVATION est vide, le formulaire dirait « ta place est gardée » sans rien envoyer');
  if (production && COMPTEUR_EXEMPLE.test(html))
    throw new Error('production refusée : le compteur est encore un exemple (data-exemple dans site/index.html) — y écrire les vrais nombres et retirer l\'attribut, ou retirer le compteur');
  let publiee = html.replace(BALISE_RESERVATION, () => `<meta name="exotic-reservation" content="${reservation.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`)
    .replace(EMPLACEMENT_DONNEES, () => blocDonnees(html));
  if (!production) publiee = publiee.replace(BALISE_ROBOTS, '<meta name="robots" content="noindex">');
  return publiee;
}

/** Vide le dossier de sortie s'il existe. Hors de site/ et du dossier
    temporaire, un dossier déjà rempli est refusé : on n'efface pas ce qu'on
    n'a pas écrit. */
function preparerSortie(sortie) {
  const dedans = (dossier) => { const r = path.relative(dossier, sortie); return r && !r.startsWith('..') && !path.isAbsolute(r); };
  if (fs.existsSync(sortie) && fs.readdirSync(sortie).length) {
    if (!dedans(SITE) && !dedans(fs.realpathSync(os.tmpdir())) && !dedans(os.tmpdir()))
      throw new Error(`${sortie} n'est pas vide : choisir un dossier vide, ou laisser site/public`);
    fs.rmSync(sortie, { recursive: true });
  }
  fs.mkdirSync(sortie, { recursive: true });
}

/** Production ou démonstration. Production : --production, ou CONTEXT=production que pose Netlify sur
    sa branche de production ; ses aperçus (deploy-preview, branch-deploy) restent des démonstrations.
    EXOTIC_SITE=demonstration l'emporte sur CONTEXT : c'est la démonstration publique (site/netlify.toml).
    Avec --production, la variable se contredit, et toute autre valeur est une faute de frappe : refus,
    plutôt qu'une page publiée dans un mode que personne n'a choisi. */
function enProduction(args = [], env = {}) {
  const voulu = env.EXOTIC_SITE;
  if (voulu !== undefined && voulu !== '' && voulu !== 'demonstration')
    throw new Error(`EXOTIC_SITE « ${voulu} » : seule la valeur « demonstration » est prévue`);
  if (voulu === 'demonstration') {
    if (args.includes('--production')) throw new Error('--production et EXOTIC_SITE=demonstration se contredisent');
    return false;
  }
  return args.includes('--production') || env.CONTEXT === 'production';
}

/** Construit le site dans `sortie`. Renvoie ce qui a été fait, pour le journal et les tests. */
function construire({ sortie = SORTIE, production = false, reservation = process.env.EXOTIC_RESERVATION } = {}) {
  const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  const canonique = adresseCanonique(html);
  const permises = originesPermises(fs.readFileSync(path.join(SITE, 'netlify.toml'), 'utf8'));
  const adresse = adresseReservation(reservation, { production, canonique, permises });
  const publiee = page(html, { production, reservation: adresse });   // avant d'écrire quoi que ce soit : un refus ne laisse rien derrière lui

  preparerSortie(sortie);
  for (const f of FICHIERS) if (f !== 'index.html') fs.copyFileSync(path.join(SITE, f), path.join(sortie, f));
  for (const d of DOSSIERS) fs.cpSync(path.join(SITE, d), path.join(sortie, d), { recursive: true });
  fs.writeFileSync(path.join(sortie, 'index.html'), publiee);
  fs.writeFileSync(path.join(sortie, 'robots.txt'), robots(html));
  fs.writeFileSync(path.join(sortie, 'sitemap.xml'), planDuSite(html));
  return { sortie, production, reservation: adresse, canonique, questions: questions(html).length, images: images(html).length };
}

module.exports = { SITE, SORTIE, FICHIERS, DOSSIERS, MARQUE, PRODUIT, construire, enProduction, page, texte, adresseCanonique, adresseReservation,
                   enTetes, originesPermises, questions, images, donneesStructurees, planDuSite, robots };

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--sortie');
  try {
    const r = construire({
      production: enProduction(args, process.env),
      ...(i >= 0 && args[i + 1] ? { sortie: path.resolve(args[i + 1]) } : {})
    });
    console.log(`Site construit dans ${path.relative(process.cwd(), r.sortie) || '.'} : ${r.canonique}, ${r.questions} questions, ${r.images} images`);
    console.log(r.production ? `Production : les réservations partent vers ${r.reservation}`
      : `DÉMONSTRATION (noindex) : ${r.reservation ? 'réservations vers ' + r.reservation + ', ' : 'le formulaire n\'envoie rien, '}le compteur est un exemple`
        + (process.env.EXOTIC_SITE === 'demonstration' ? ' (EXOTIC_SITE=demonstration : démonstration publique)' : ''));
  } catch (e) {
    console.error(`construire-site : ${e.message}`);
    process.exit(1);
  }
}
