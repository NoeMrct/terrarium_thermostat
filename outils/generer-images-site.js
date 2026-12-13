#!/usr/bin/env node
'use strict';
/* =============================================================================
   Génère les images dérivées du site de marque, dans site/images/. Elles sont
   versionnées, comme les icônes de l'application (generer-icones.js) : la
   construction du site n'a ainsi besoin d'aucun navigateur.
   -----------------------------------------------------------------------------
     - icone-192.png : l'icône du site en PNG. Les moteurs de recherche ne
       reprennent pas tous une icône SVG à côté d'un résultat : il leur faut
       une image carrée, d'au moins 48 px ;
     - apple-touch-icon.png : 180 px, fond plein (iOS arrondit lui-même) ;
     - partage.jpg : l'aperçu de 1200 × 630 que montrent les messageries et les
       réseaux quand on y colle l'adresse du site (balise og:image). La photo
       d'accueil, la marque et la promesse.

   Rien n'est écrit deux fois : la promesse est le <h1> de la page, le nom du
   produit le début de son <title>, les couleurs et les polices celles de
   site/style.css. À relancer quand l'un d'eux, l'icône ou la photo d'accueil
   change ; test-site.js vérifie que les trois fichiers existent, à la bonne
   taille.

   Dépend de Playwright (npm install playwright) et d'un Chromium :
     npx playwright install chromium
     node generer-images-site.js
   ============================================================================= */

/* global document */
const fs = require('fs');
const path = require('path');
const { SITE, MARQUE, texte } = require('./construire-site');
let chromium;
try { ({ chromium } = require('playwright')); }
catch (e) {
  console.error('Playwright est nécessaire : npm install --no-save playwright && npx playwright install chromium');
  process.exit(2);
}

const IMAGES = path.join(SITE, 'images');
const PARTAGE = { largeur: 1200, hauteur: 630 };
// La promesse tient sur le mur, à droite du terrarium : entre ces deux tailles, ou pas du tout.
const PROMESSE = { max: 46, min: 32 };

/** Un fichier du site en adresse data: (setContent ne charge rien depuis le disque). */
const enDonnees = (chemin, type) => `data:${type};base64,` + fs.readFileSync(path.join(SITE, chemin)).toString('base64');
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function pageIcone(svg, taille, { plein, echelle }) {
  const fond = (/<rect[^>]*fill="(#[0-9a-f]{3,6})"/i.exec(svg) || [])[1];
  if (!fond) throw new Error('site/images/icone.svg : fond (premier <rect fill="#…">) introuvable');
  const cote = Math.round(taille * echelle);
  return `<!doctype html><style>
    html,body{margin:0;width:${taille}px;height:${taille}px;overflow:hidden;background:${plein ? fond : 'transparent'}}
    img{position:absolute;left:50%;top:50%;width:${cote}px;height:${cote}px;transform:translate(-50%,-50%)}
    </style><img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}">`;
}

/** L'aperçu de partage : la photo d'accueil plein cadre, le texte sur le mur libre à droite. */
function pagePartage() {
  const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(SITE, 'style.css'), 'utf8');
  const lire = (motif, quoi) => {
    const m = motif.exec(html);
    if (!m) throw new Error(`site/index.html : ${quoi} introuvable`);
    return texte(m[1]);
  };
  // Une phrase par ligne : « Chaud ici. » / « Frais là. » / « Et toi, tranquille. »
  const promesse = lire(/<h1[^>]*>([^<]*)<\/h1>/, 'promesse (<h1>)').split(/(?<=[.!?])\s+/);
  const produit = lire(/<title>([^<]*)<\/title>/, 'titre').split(' · ')[0];
  const signe = (/<symbol id="i-signe"([^>]*)>(.*?)<\/symbol>/.exec(html) || []);
  if (!signe[2]) throw new Error('site/index.html : signe de la marque (symbol#i-signe) introuvable');
  const jetons = (/:root\s*\{[^}]*\}/.exec(css) || [])[0];
  const polices = (css.match(/@font-face\s*\{[^}]*\}/g) || []).join('\n')
    .replace(/url\((polices\/[^)]+)\)/g, (tout, chemin) => `url(${enDonnees(chemin, 'font/woff2')})`);
  if (!jetons || !polices) throw new Error('site/style.css : jetons (:root) ou polices (@font-face) introuvables');

  return `<!doctype html><html lang="fr"><style>
    ${polices}
    ${jetons}
    html, body { margin: 0; width: ${PARTAGE.largeur}px; height: ${PARTAGE.hauteur}px; overflow: hidden; background: var(--fond); }
    .photo { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    .texte { position: absolute; left: 792px; top: 76px; width: 368px; color: var(--texte); }
    .marque { display: flex; align-items: center; gap: 13px; font: 800 27px/1 var(--titres); letter-spacing: -.02em; color: var(--accent); }
    .marque svg { width: 42px; height: 14px; }
    .signe-chaud { fill: var(--zone-1); }
    .signe-frais { fill: var(--zone-2); }
    h1 { margin: 44px 0 0; font: 700 ${PROMESSE.max}px/1.1 var(--titres); letter-spacing: -.03em; }
    h1 span { display: block; white-space: nowrap; }
    p { margin: 26px 0 0; font: 400 21px/1.4 var(--courant); color: var(--texte-2); text-wrap: balance; }
    .mention { position: absolute; right: 18px; bottom: 16px; margin: 0; padding: 5px 13px; border-radius: 999px;
               background: rgba(14, 18, 16, .62); color: #fff; font: 400 15px/1.4 var(--courant); }
  </style>
  <img class="photo" src="${enDonnees('images/hero-jour.webp', 'image/webp')}" alt="">
  <div class="texte">
    <div class="marque"><svg${signe[1]}>${signe[2]}</svg>${esc(MARQUE)}</div>
    <h1>${promesse.map(phrase => `<span>${esc(phrase)}</span>`).join('')}</h1>
    <p>${esc(produit)}</p>
  </div>
  <p class="mention">Rendu 3D</p></html>`;
}

(async () => {
  const navigateur = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const page = await navigateur.newPage({ deviceScaleFactor: 1 });
  const ecrire = (nom, donnees, taille) => {
    fs.writeFileSync(path.join(IMAGES, nom), donnees);
    console.log(`${nom.padEnd(22)} ${taille}  ${(donnees.length / 1024).toFixed(1)} Ko`);
  };

  const svg = fs.readFileSync(path.join(IMAGES, 'icone.svg'), 'utf8');
  for (const [nom, taille, opts] of [['icone-192.png', 192, { plein: false, echelle: 1 }],
                                     ['apple-touch-icon.png', 180, { plein: true, echelle: 0.9 }]]) {
    await page.setViewportSize({ width: taille, height: taille });
    await page.setContent(pageIcone(svg, taille, opts));
    await page.waitForTimeout(100);
    ecrire(nom, await page.screenshot({ omitBackground: !opts.plein, type: 'png' }), `${taille}×${taille}`);
  }

  await page.setViewportSize({ width: PARTAGE.largeur, height: PARTAGE.hauteur });
  await page.setContent(pagePartage());
  // La promesse à la plus grande taille qui tient dans la colonne ; si la plus
  // petite déborde encore, le texte de la page a changé plus que l'image ne peut suivre.
  const corps = await page.evaluate(async ({ max, min }) => {
    await document.fonts.ready;
    await document.querySelector('.photo').decode();
    const titre = document.querySelector('h1');
    const tient = () => [...titre.children].every(ligne => ligne.scrollWidth <= titre.clientWidth);
    let corps = max;
    while (corps > min && !tient()) titre.style.fontSize = --corps + 'px';
    return tient() ? corps : 0;
  }, PROMESSE);
  if (!corps) throw new Error(`la promesse ne tient plus dans l'aperçu de partage, même à ${PROMESSE.min} px : revoir la mise en page de pagePartage()`);
  ecrire('partage.jpg', await page.screenshot({ type: 'jpeg', quality: 88 }), `${PARTAGE.largeur}×${PARTAGE.hauteur}`);
  await navigateur.close();
})().catch(e => { console.error(e.message || e); process.exit(1); });
