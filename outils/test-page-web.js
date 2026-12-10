#!/usr/bin/env node
/* =============================================================================
   Test de l'interface web embarquée (page_web.h).
   -----------------------------------------------------------------------------
   La page servie par l'ESP32 est du JavaScript comme un autre, et rien ne la
   testait : une faute de frappe n'apparaissait qu'une fois le firmware flashé,
   avec pour seul symptôme une page muette. Ce test extrait la page de
   page_web.h, la charge dans un DOM sans navigateur, et lui répond à la place
   du socle. Il vérifie ce qui casse en silence : le rendu, les formulaires,
   les requêtes réellement émises, et le graphique. La page complète est celle
   de l'équipe (#technique) ; la section 15 vérifie ce que voit le propriétaire.

     npm install jsdom
     node test-page-web.js
   ============================================================================= */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM, VirtualConsole } = require('jsdom');

const SOURCE = path.join(__dirname, '..', 'src', 'page_web.h');
let ok = 0, ko = 0;
const v = (q, c, d = '') => {
  console.log(`   ${c ? '[ OK ]' : '[ECHEC]'} ${q.padEnd(58)} ${d}`);
  c ? ok++ : ko++;
};
const titre = t => console.log(`\n== ${t}`);
// Le script d'une page, évalué sous le nom d'un fichier qui le contient à la
// lettre (outils/pages-extraites/, hors dépôt) : la couverture de V8 que c8
// relève lui est rapportée ligne par ligne, comme pour app.js.
const EXTRAITS = path.join(__dirname, 'pages-extraites');
function evaluerScript(dom, nom, js) {
  const fichier = path.join(EXTRAITS, nom);
  fs.mkdirSync(EXTRAITS, { recursive: true });
  if (!fs.existsSync(fichier) || fs.readFileSync(fichier, 'utf8') !== js) fs.writeFileSync(fichier, js);
  return vm.runInContext(js, dom.getInternalVMContext(), { filename: 'file://' + fichier });
}
const attendre = ms => new Promise(r => setTimeout(r, ms));

// --------------------------------------------------------------- faux socle
function creerSocle(options = {}) {
  const maintenant = Math.floor(Date.now() / 1000);
  const zone = (i) => ({
    // Un nom volontairement piégeux : guillemet, antislash, chevrons. C'est le
    // cas qui casse un JSON mal échappé et une page vulnérable à l'injection.
    nom: i === 0 ? 'Point "chaud" <b>\\x' : 'Zone fraîche',
    temp: 30.25 + i, consigne: 32 - i, demande: 40, duty: 33,
    chauffe: i === 0, derive: false, tropChaud: options.tropChaud === i, autotune: options.autotune === i,
    defaut: options.defaut === i ? 'SONDE' : null,
    jour: 32 - i, nuit: 26 - i, bande: 2, ki: 0.0006, max: 40, offset: 0, plaque: options.plaqueAApprendre !== i,
    debutJour: '08:00', debutNuit: '20:00', rampe: 45,
    inefficaceMin: 20, inefficaceDelta: 0.3, deriveSeuil: 3, deriveMin: 15,
    chuteSeuil: 2, chuteSecondes: 300
  });
  return {
    envois: [],
    globaux: {
      courantAlimA: 3, puissanceTapisW: 20, tensionV: 12, zonesSimultanees: 1,
      maintenanceMin: 10, ecranVeilleMin: 0, saisonActive: false, saisonDelta: 5,
      saisonDescenteJ: 21, saisonPlateauJ: 60, saisonRemonteeJ: 21,
      saisonDebutEpoch: 0, decalageActuel: 0, heureFiable: true,
      rapportActif: true, rapportMinutes: 1200, prixKwh: 0.2516, ledEteinte: false, ecranNuit: 0,
      soleilActif: true, soleilDecalageMin: 0, latitude: 48.85, longitude: 2.35, zonePrioritaire: 1,
      soleilJour: 463, soleilNuit: 1052
    },
    status: {
      uptime: 7200, tapisActif: 0, alertesEnAttente: 0, histHeures: options.histHeures || 336,
      version: '3.3.0', otaProtegee: options.otaProtegee !== false, maintenanceS: 0,
      heure: '2026-09-10 19:00:00', zones: [zone(0), zone(1)],
      sante: { proto: 3, version: '3.4.0', uptime: 7200, rssi: -63, heap: 171000, heapMin: 142000,
               blocMax: 98000, reset: 'mise sous tension', otaEnAttente: !!options.otaEnAttente,
               signatureOta: !!options.signatureOta, plantage: options.plantage || undefined,
               hote: 'terraA1B2C3.local', ip: '192.168.1.42', maj: options.maj || undefined,
               mqtt: options.mqtt || 'connecte', webProtege: options.webProtege !== false,
               service: options.service || undefined }
    },
    reseau: {
      ssid: 'maison', ssid2: 'secours', webUtilisateur: 'admin', urlAlertes: 'https://exemple.fr/alerte',
      urlHeartbeat: '', heartbeatMinutes: 5, mqttHote: 'broker.exemple.fr', mqttPort: 8883,
      mqttPrefixe: 'terrarium', mqttUtilisateur: 'socle', decouverteHA: true,
      mqttTls: true, verifierTls: true, jeton: 'K7M2QX4TBW9HRPFZ3NXCVJ8D',
      alerteJetonDefini: false, otaProtegee: options.otaProtegee !== false,
      otaActive: options.otaProtegee !== false,
      fuseau: 'CET-1CEST,M3.5.0,M10.5.0/3', ntp: 'fr.pool.ntp.org',
      formatAlertes: 1, signatureOta: false
    },
    stats: {
      version: '3.3.0', compile: 'Sep 10 2026', zonesSimultanees: 1, saison: 0,
      maintenanceRestanteS: 0,
      zones: [0, 1].map(i => ({
        nom: 'Zone ' + (i + 1), min: 29.1, max: 33.2, moyenne: 31.4, horsPlagePct: 4,
        points: 1440, heuresChauffe: 12.5, kWh: 0.25, euros: 0.06,
        defauts: { sonde: 0, surchauffe: 0, figee: 0, inefficace: 1 }
      }))
    },
    sondes: {
      sondes: [{ rom: '28FF641F8B2C0155', temp: 30.2, zone: 0 },
               { rom: '28FF9A2C7C1A0033', temp: 26.5, zone: 1 }],
      parasite: false,
      liaisons: [{ rom: '28FF641F8B2C0155', presente: true }, { rom: '28FF000000000077', presente: false }],
      identification: null, resultat: ''
    },
    essai: { zone: 0, restantS: 0, resultat: '' },
    majAuto: options.majAuto || {
      actif: true, signee: true, plageDebut: 180, plageFin: 300, attente: 'plage', rang: 42,
      publiee: '3.6.0', disponible: '3.6.0', notes: 'Nuits <b>calmes</b>', securite: true, ouvert: 100,
      verifiee: maintenant - 3600
    },
    jours: { prixKwh: 0.2516, jours: [
      { date: '2026-09-09', zones: [{ min: 29.5, max: 33.1, moyenne: 31.2, heures: 9.5, kWh: 0.19, euros: 0.048, defauts: 0 },
                                    { min: 24.1, max: 27.9, moyenne: 26.0, heures: 6.25, kWh: 0.125, euros: 0.031, defauts: 2 }] },
      { date: '2026-09-08', zones: [{ min: 29.4, max: 33.0, moyenne: 31.1, heures: null, kWh: null, euros: null, defauts: null },
                                    { min: null, max: null, moyenne: null, heures: null, kWh: null, euros: null, defauts: null }] }] },
    points: Array.from({ length: 200 }, (_, i) => ({
      e: maintenant - (200 - i) * 60,
      t0: 30 + Math.sin(i / 9), t1: 26 + Math.cos(i / 7), c0: 32, c1: 28
    }))
  };
}

// Par défaut, la page complète de l'équipe (#technique) : les sections 1 à 13
// l'exercent tout entière. La section 15 ouvre celle du propriétaire.
// `avant(w)` : ce que la fenêtre doit être avant le script (navigateur ancien, thème sombre, minuteries pressées).
function creerPage(socle, adresse = 'http://terrarium.local/#technique', avant = null) {
  const src = fs.readFileSync(SOURCE, 'utf8');
  const html = src.split('R"HTML(')[1].split(')HTML"')[0];
  // jsdom ne sait pas recharger une page : après une restauration réussie, la
  // page appelle location.reload(), ce qui n'est pas une erreur de la page.
  const console2 = new VirtualConsole();
  console2.sendTo(console, { omitJSDOMErrors: true });
  console2.on('jsdomError', e => { if (!/navigation/.test(e.message)) console.error(e); });
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: adresse, pretendToBeVisual: true, virtualConsole: console2 });
  const w = dom.window;

  w.alert = m => socle.envois.push({ alerte: String(m) });
  w.confirm = () => true;
  w.fetch = (u, opts = {}) => {
    const chemin = String(u).split('?')[0];
    const requete = String(u).split('?')[1] || '';
    socle.envois.push({ url: String(u), chemin, requete, methode: opts.method || 'GET',
                        entetes: opts.headers || {}, corps: opts.body || '' });
    const rendre = (d, status = 200) => Promise.resolve({ ok: status < 400, status,
      json: async () => d, text: async () => (typeof d === 'string' ? d : JSON.stringify(d)) });
    // Une route en panne : « /api/stats » (toute méthode) ou « POST /api/essai ».
    if (socle.pannes && (socle.pannes.has(chemin) || socle.pannes.has(`${opts.method || 'GET'} ${chemin}`))) return rendre('Refuse par le socle', 500);
    // Authentification par défi : tant qu'aucune session n'est ouverte, les
    // API répondent 401 ; /api/session ouvre la session si la preuve est la
    // bonne (calculée ici avec le crypto de Node, pas celui de la page).
    // Premier accès (S2) : sans mot de passe, le socle ne sert que la page, le
    // défi « libre » et la création ; le reste répond 428.
    if (socle.aCreer) {
      if (chemin === '/api/defi') return rendre({ libre: true, creer: true });
      if (chemin === '/api/premier-acces') {
        const q = Object.fromEntries(new URLSearchParams(opts.body || ''));
        if (!/^[0-9a-f]{64}$/.test(q.empreinte || '')) return rendre('Empreinte invalide', 400);
        if (socle.refusCreation) return rendre(socle.refusCreation, 409);
        socle.aCreer = false;
        socle.auth = { utilisateur: q.utilisateur, empreinte: q.empreinte };
        return rendre('Mot de passe enregistre');
      }
      return rendre('Mot de passe de l\'interface a creer', 428);
    }
    if (socle.auth) {
      if (chemin === '/api/defi') { socle.auth.defi = 'd3f1' + Math.random().toString(16).slice(2, 10); return rendre({ libre: false, defi: socle.auth.defi, utilisateur: socle.auth.utilisateur }); }
      if (chemin === '/api/session') {
        const q = Object.fromEntries(new URLSearchParams(opts.body || ''));
        const crypto = require('crypto');
        const h = x => crypto.createHash('sha256').update(x, 'utf8').digest('hex');
        const attendu = h(socle.auth.defi + ':' + (socle.auth.empreinte || h(socle.auth.utilisateur + ':' + socle.auth.motDePasse)));
        socle.auth.tentatives = (socle.auth.tentatives || 0) + 1;
        if (q.defi === socle.auth.defi && q.preuve === attendu) { socle.auth.session = true; return rendre({ ok: true }); }
        return rendre('Identifiants refuses', 401);
      }
      if (!socle.auth.session) return rendre('Authentification requise', 401);
    }
    if (chemin === '/api/status')  return rendre(socle.status);
    if (chemin === '/api/reseau')  return opts.method === 'POST' ? rendre('Enregistre.') : rendre(socle.reseau);
    if (chemin === '/api/globaux') return opts.method === 'POST' ? rendre('Enregistre : 2 zone(s) simultanee(s).') : rendre(socle.globaux);
    if (chemin === '/api/stats')   return rendre(socle.stats);
    if (chemin === '/api/sondes')  return opts.method === 'POST' ? rendre('Sonde liee.') : rendre(socle.sondes);
    if (chemin === '/api/history') return opts.method === 'DELETE' ? rendre('Historique efface') : rendre({ points: socle.points });
    if (chemin === '/api/journal') return rendre('2026-09-10 18:00:00 | Demarrage\n');
    if (chemin === '/api/essai') {
      if (opts.method === 'POST') { socle.essai = { zone: 2, restantS: 540, resultat: '' }; return rendre('Essai lance'); }
      if (opts.method === 'DELETE') { socle.essai = { zone: 0, restantS: 0, resultat: 'Essai arrete' }; return rendre('Essai arrete'); }
      return rendre(socle.essai);
    }
    if (chemin === '/api/identifier') {
      if (opts.method === 'POST') { socle.sondes.identification = { zone: 1, restantS: 118 }; return rendre('Identification lancee'); }
      socle.sondes.identification = null; return rendre('Identification annulee');
    }
    if (chemin === '/api/calibrer') { socle.status.zones[1].offset = -0.31; return rendre('Calibration : zone 2 decalee de -0.31 C'); }
    if (chemin === '/api/jours') return rendre(socle.jours);
    if (chemin === '/api/majauto') return opts.method === 'POST' ? rendre('Mises a jour reportees.') : rendre(socle.majAuto);
    if (chemin === '/api/rapport') return opts.method === 'POST' ? rendre('Rapport envoye') : rendre('Rapport du 10/09 (temperatures sur 24 h)');
    if (chemin === '/api/sauvegarde') return rendre('Configuration de terraA1B2C3 restauree');
    if (chemin === '/api/service' && opts.method === 'DELETE') { socle.status.sante.service = undefined; return rendre('Acces support ferme'); }
    return rendre('OK');
  };
  // jsdom ne dessine pas : un contexte 2D inerte suffit, on teste la logique.
  w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (_, p) => (p === 'canvas' ? {} : () => {}) });
  if (avant) avant(w);

  evaluerScript(dom, 'page_web.js', w.document.querySelector('script:not([src])').textContent);
  // `let PTS = …` au sommet d'un script cree une liaison lexicale que window ne
  // montre pas, mais que lit un autre script du meme contexte : des accesseurs vivants.
  const lire = nom => vm.runInContext(nom, dom.getInternalVMContext());
  const vue = { get PTS() { return lire('PTS'); }, get GX() { return lire('GX'); }, get S() { return lire('S'); } };
  return { w, vue, socle, $: s => w.document.querySelector(s),
           texte: s => (w.document.querySelector(s) || {}).textContent || '',
           html: s => (w.document.querySelector(s) || {}).innerHTML || '' };
}

const dernier = (socle, chemin, methode) =>
  [...socle.envois].reverse().find(e => e.chemin === chemin && (!methode || e.methode === methode));

(async () => {
  titre('1. Rendu de la vue');
  const s1 = creerSocle();
  const p = creerPage(s1);
  await attendre(900);

  v('l\'entête affiche l\'heure et la version', p.html('#entete').includes('3.3.0'), p.texte('#entete').slice(0, 46));
  v('les deux zones sont affichées', (p.html('#zones').match(/class="card"/g) || []).length === 2);
  v('la température apparaît, virgule française', p.html('#zones').includes('30,3°') || p.html('#zones').includes('30,2°'), (p.texte('#zones').match(/\d+,\d°/) || [''])[0]);
  v('la zone qui chauffe est signalée', p.html('#zones').includes('CHAUFFE'));
  v('un nom piégeux est échappé, pas injecté',
    !p.html('#zones').includes('<b>') && p.html('#zones').includes('&lt;b&gt;'),
    p.html('#zones').match(/Point[^<]*/)?.[0] || '');

  titre('2. Graphique');
  v('les points sont mémorisés pour le survol', Array.isArray(p.vue.PTS) && p.vue.PTS.length === 200,
    p.vue.PTS ? p.vue.PTS.length + ' point(s)' : 'null');
  const sel = p.$('#duree');
  v('le sélecteur de durée a une valeur valide',
    Array.from(sel.options).map(o => o.value).includes(sel.value), `"${sel.value}"`);
  {
    const c = p.$('#g');
    c.getBoundingClientRect = () => ({ left: 0, width: c.width });
    const cible = s1.points[100];
    c.dispatchEvent(new p.w.MouseEvent('mousemove', { clientX: p.vue.GX(cible.e), bubbles: true }));
    const t = Array.from(c.parentNode.querySelectorAll('div')).map(d => d.textContent).join(' ');
    v('le survol lit la valeur sous le curseur', t.includes(cible.t0.toFixed(2)), t.slice(-46));
  }

  titre('3. Formulaires de zone');
  v('le champ « seuil de chute » existe et est pré-rempli', p.$('#C0') && p.$('#C0').value === '2', p.$('#C0') && p.$('#C0').value);
  v('le champ « fenêtre de chute » aussi', p.$('#F0') && p.$('#F0').value === '300');
  p.$('#C0').value = '3.5'; p.$('#F0').value = '600';
  p.w.eval('envoyer(0)');
  await attendre(300);
  {
    const e = dernier(s1, '/api/config', 'POST');
    v('l\'enregistrement part bien en POST', !!e);
    v('il porte l\'en-tête anti-requête-forgée', e && e.entetes['X-Terrarium'] === '1');
    v('les seuils de chute sont transmis', e && /chuteSeuil=3\.5/.test(e.corps) && /chuteSecondes=600/.test(e.corps),
      e ? (e.corps.match(/chute[^&]*&?[^&]*/) || [''])[0] : '');
    v('tous les réglages de zone sont transmis',
      e && ['nom', 'jour', 'nuit', 'max', 'offset', 'debutJour', 'debutNuit',
            'rampe', 'inefficaceMin', 'inefficaceDelta', 'deriveSeuil', 'deriveMin',
            'chuteSeuil', 'chuteSecondes'].every(c => e.corps.includes(c + '=')));
    v('ni bande ni gain intégral : la régulation apprend la plaque (3.6)', e && !/(^|&)(bande|ki)=/.test(e.corps));
  }

  titre('4. Réglages généraux (jusque-là réservés à la console série)');
  v('l\'alimentation est pré-remplie', p.$('#gA') && p.$('#gA').value === '3', p.$('#gA') && p.$('#gA').value);
  v('le nombre de zones simultanées est expliqué', p.texte('#gZones').includes('1 zone'));
  v('l\'état du cyclage saisonnier est affiché', p.texte('#gEtatSaison').length > 5, p.texte('#gEtatSaison'));
  p.$('#gA').value = '5'; p.$('#gSA').value = '1'; p.$('#gSD').value = '4';
  await p.w.eval('envoyerGlobaux()');
  await attendre(300);
  {
    const e = dernier(s1, '/api/globaux', 'POST');
    v('l\'enregistrement part en POST authentifié', !!e && e.entetes['X-Terrarium'] === '1');
    v('l\'ampérage et la saison sont transmis',
      e && /courantAlimA=5/.test(e.corps) && /saisonActive=1/.test(e.corps) && /saisonDelta=4/.test(e.corps));
    v('« repartir du jour 1 » ne part que si on le demande', e && !e.corps.includes('saisonRedemarrer'));
  }
  await p.w.eval('envoyerGlobaux(1)');
  await attendre(300);
  v('…et il part quand on le demande',
    (dernier(s1, '/api/globaux', 'POST') || {}).corps.includes('saisonRedemarrer=1'));

  titre('5. Actions');
  await p.w.eval('effacerHistorique()'); await attendre(200);
  v('effacer l\'historique envoie un DELETE', !!dernier(s1, '/api/history', 'DELETE'));
  await p.w.eval('redemarrer()'); await attendre(200);
  v('redémarrer envoie un POST', !!dernier(s1, '/api/redemarrer', 'POST'));
  await p.w.eval('effacerJetonAlerte()'); await attendre(200);
  v('retirer le jeton d\'alerte est un geste explicite',
    (dernier(s1, '/api/reseau', 'POST') || {}).corps === 'alerteJetonVide=1');

  titre('6. Apprentissage de la plaque (commande « autotune ») : lancer et arrêter');
  {
    const s2 = creerSocle({ autotune: 0, plaqueAApprendre: 1 });
    const q = creerPage(s2);
    await attendre(900);
    v('une plaque pas encore apprise se dit dans sa carte', (q.html('#zones').match(/plaque à apprendre/g) || []).length === 1);
    v('le bouton « Arrêter » apparaît quand un apprentissage tourne',
      q.$('#sat0') && !q.$('#sat0').hidden && q.$('#at0').hidden && q.html('#zones').includes('APPRENTISSAGE'));
    v('les boutons disent ce qu\'ils font', q.$('#at0').textContent === 'Réapprendre la plaque' && q.$('#sat0').textContent === 'Arrêter l\'apprentissage');
    v('l\'autre zone garde son bouton « Lancer »',
      q.$('#at1') && !q.$('#at1').hidden && q.$('#sat1').hidden);
    // Un autotune démarré ailleurs (console série, application) doit se voir
    // ici sans recharger la page : les formulaires ne sont construits qu'une
    // fois, mais l'état des boutons est rafraîchi à chaque relevé.
    s2.status.zones[0].autotune = false;
    s2.status.zones[1].autotune = true;
    await q.w.eval('maj()');
    await attendre(300);
    v('un autotune démarré ailleurs se reflète sans recharger la page',
      q.$('#at0') && !q.$('#at0').hidden && q.$('#sat1') && !q.$('#sat1').hidden);
    await q.w.eval("supprimer('/api/autotune?z=0')"); await attendre(200);
    const e = dernier(s2, '/api/autotune', 'DELETE');
    v('l\'arrêt part en DELETE', !!e && e.requete === 'z=0');
  }

  titre('7. Avertissement quand l\'OTA n\'est pas protégée');
  {
    const s3 = creerSocle({ otaProtegee: false });
    const q = creerPage(s3);
    await attendre(900);
    v('l\'avertissement est visible', q.html('#avertissements').includes('Mise à jour sans fil désactivée'));
    v('il explique quoi faire', q.html('#avertissements').includes('mot de passe OTA'));
    const s4 = creerSocle();
    const r = creerPage(s4);
    await attendre(900);
    v('rien ne s\'affiche quand elle est protégée', r.html('#avertissements').trim() === '');
  }

  titre('8. Petite partition : le sélecteur de durée reste cohérent');
  {
    const s5 = creerSocle({ histHeures: 12 });
    const q = creerPage(s5);
    await attendre(900);
    const sel2 = q.$('#duree');
    v('la valeur choisie fait partie des options proposées',
      Array.from(sel2.options).map(o => o.value).includes(sel2.value),
      `options ${Array.from(sel2.options).map(o => o.value).join('/')} valeur "${sel2.value}"`);
  }

  titre('9. Statistiques, sondes et journal');
  {
    await p.w.eval("onglet('sta',document.querySelector('.tabs button'))"); await attendre(300);
    v('les statistiques 24 h s\'affichent', p.html('#stxt').includes('moyenne'));
    v('l\'énergie est affichée', p.html('#stxt').includes('kWh'));
    await p.w.eval('scan()'); await attendre(300);
    v('les sondes détectées sont listées', p.html('#sondes').includes('28FF641F8B2C0155'));
    await p.w.eval('charge()'); await attendre(300);
    v('le journal se charge', p.texte('#jtxt').includes('Demarrage'));
  }

  titre('10. Santé, format des alertes, plantage');
  {
    v('la santé du socle est affichée (signal, mémoire, redémarrage)',
      p.html('#sante').includes('bon') && p.html('#sante').includes('-63 dBm') && p.html('#sante').includes('mise sous tension'));
    v('le format des alertes est relu depuis le socle', p.$('#fa') && p.$('#fa').value === '1');
    p.$('#fa').value = '0';
    await p.w.eval('envoyerRes()'); await attendre(300);
    const e = dernier(s1, '/api/reseau', 'POST');
    v('le format des alertes est transmis à l\'enregistrement', e && /formatAlertes=0/.test(e.corps));
    const s6 = creerSocle({ plantage: 'tache loopTask PC 0x400d1234 cause 28', otaEnAttente: true });
    const q = creerPage(s6);
    await attendre(900);
    v('un plantage récent est signalé en avertissement', q.html('#avertissements').includes('plantage'));
    await q.w.eval("onglet('sta',document.querySelector('.tabs button'))"); await attendre(300);
    v('le résumé du plantage et le lien du coredump sont là',
      q.html('#sante').includes('0x400d1234') && q.html('#sante').includes('/api/coredump'));
    v('une mise à jour en attente de validation est dite', q.html('#sante').includes('validation'));
    // Accès support ouvert depuis l'application (V11) : dit en tête et en avertissement, refermable ici.
    const s6b = creerSocle({ service: { actif: true, jusqua: 1789000000 } });
    const qs = creerPage(s6b);
    await attendre(900);
    v('accès support ouvert : dit dans l\'entête', qs.html('#entete').includes('support connecté'));
    v('et en avertissement, avec son échéance', qs.html('#avertissements').includes('Accès support ouvert') && /jusqu'au \d\d\/\d\d\/\d{4}/.test(qs.texte('#avertissements')));
    await qs.w.eval('fermerSupport()'); await attendre(400);
    v('« Fermer l\'accès » : un DELETE, puis plus rien', !!dernier(s6b, '/api/service', 'DELETE') && !qs.html('#avertissements').includes('Accès support'));
  }

  titre('11. Connexion par défi/réponse, nom d\'hôte, mise à jour tirée');
  {
    const s7 = creerSocle({ maj: { etape: 'validee', version: '3.4.0', detail: 'validee le 2026-10-13 22:00:00' } });
    s7.auth = { utilisateur: 'admin', motDePasse: 'très secret ✓' };
    const q = creerPage(s7);
    await attendre(900);
    v('sans session, le formulaire de connexion est affiché', !q.$('#connexion').hidden);
    v('…et la page ne s\'est pas remplie', q.html('#zones') === '');
    v('aucune requête ne porte Authorization (pas de Basic)', !s7.envois.some(e => e.entetes.Authorization));
    v('chaque requête de la page porte X-Terrarium', s7.envois.every(e => e.entetes['X-Terrarium'] === '1'));
    q.$('#cu').value = 'admin'; q.$('#cm').value = 'mauvais';
    await q.w.eval("connecter({preventDefault(){}})"); await attendre(300);
    v('mauvais mot de passe : refusé, formulaire toujours là', !s7.auth.session && !q.$('#connexion').hidden && q.texte('#cerr').includes('refus'));
    q.$('#cm').value = 'très secret ✓';
    await q.w.eval("connecter({preventDefault(){}})"); await attendre(900);
    v('bon mot de passe : la preuve SHA-256 calculée par la page est acceptée', s7.auth.session === true);
    v('le formulaire disparaît et la page se remplit', q.$('#connexion').hidden && q.html('#zones').includes('Point'));
    v('le mot de passe n\'a jamais quitté le navigateur', !s7.envois.some(e => /secret/.test(e.corps) || /secret/.test(e.url)));
    v('le champ mot de passe est vidé après connexion', q.$('#cm').value === '');
    await q.w.eval("onglet('sta',document.querySelector('.tabs button'))"); await attendre(300);
    v('le nom mDNS et l\'adresse IP du socle sont affichés', q.html('#sante').includes('terraA1B2C3.local') && q.html('#sante').includes('192.168.1.42'));
    v('l\'état de la dernière mise à jour est affiché', q.html('#sante').includes('validee') && q.html('#sante').includes('3.4.0'));
    await q.w.eval("onglet('res',document.querySelector('.tabs button'))"); await attendre(300);
    q.$('#majCible').value = '3.4.1';
    await q.w.eval('majDistante()'); await attendre(300);
    const m = dernier(s7, '/api/maj-distante', 'POST');
    v('« Télécharger et installer » envoie la version demandée au socle', m && /version=3\.4\.1/.test(m.corps));
    q.$('#majCible').value = 'https://github.com/NoeMrct/terrarium_thermostat/releases/download/v3.4.1/terrarium-3.4.1-firmware.bin';
    await q.w.eval('majDistante()'); await attendre(300);
    const m2 = dernier(s7, '/api/maj-distante', 'POST');
    v('…ou l\'URL complète', m2 && /^url=https%3A%2F%2Fgithub\.com/.test(m2.corps));
    // Mises à jour automatiques (F15).
    v('mises à jour automatiques : version disponible, correctif, prévue la nuit',
      q.html('#majAutoEtat').includes('3.6.0') && q.html('#majAutoEtat').includes('sécurité') &&
      q.html('#majAutoEtat').includes('prévue la nuit'));
    v('…les notes de version sont échappées', q.html('#majAutoEtat').includes('&lt;b&gt;calmes') && !q.html('#majAutoEtat').includes('<b>calmes'));
    v('…réglages lus : activée, 03:00 → 05:00',
      q.$('#majAuto').value === '1' && q.$('#majDebut').value === '03:00' && q.$('#majFin').value === '05:00');
    q.$('#majAuto').value = '0'; q.$('#majDebut').value = '22:30'; q.$('#majFin').value = '01:00';
    await q.w.eval('enregMajAuto()'); await attendre(300);
    const g = dernier(s7, '/api/globaux', 'POST') || { corps: '' };
    v('« Enregistrer » : coupées, plage 22:30-01:00 vers /api/globaux',
      g.corps === 'majAuto=0&majDebut=22%3A30&majFin=01%3A00', g.corps);
    await q.w.eval("majAutoOp('reporter',7)"); await attendre(300);
    v('« Reporter de 7 jours »', (dernier(s7, '/api/majauto', 'POST') || {}).corps === 'op=reporter&jours=7');
    await q.w.eval("majAutoOp('verifier')"); await attendre(300);
    v('« Vérifier maintenant »', (dernier(s7, '/api/majauto', 'POST') || {}).corps === 'op=verifier');
  }
  {
    const sSig = creerSocle({ otaProtegee: false, signatureOta: true });
    const q = creerPage(sSig);
    await attendre(900);
    v('images signées exigées : pas d\'avertissement « OTA sans mot de passe »', !q.html('#avertissements').includes('sans fil désactivée'));
  }
  {
    const sNs = creerSocle({ majAuto: { actif: true, signee: false, plageDebut: 180, plageFin: 300, attente: 'non-signee', rang: 3,
                                        publiee: '3.6.0', disponible: '3.6.0', ouvert: 100 } });
    const q = creerPage(sNs);
    await attendre(900);
    v('sans clé compilée : installation manuelle annoncée', q.html('#majAutoEtat').includes('non signées') &&
      q.html('#majAutoEtat').includes('rien ne s\'installe seul'));
  }

  titre('12. Firmware 3.5 : sondes, essai, rapport, soleil, sauvegarde');
  {
    const s8 = creerSocle({ tropChaud: 1, webProtege: false, mqtt: 'NON CONNECTE : acces refuse par le broker' });
    const q = creerPage(s8);
    await attendre(900);
    v('une zone trop chaude est signalée', q.html('#zones').includes('trop chaud'));
    v('l\'interface sans mot de passe est signalée', q.html('#avertissements').includes('sans mot de passe'));
    await q.w.eval("onglet('reg',document.querySelector('.tabs button'))"); await attendre(300);
    v('la liaison de chaque zone est affichée', q.html('#sondes').includes('28FF641F8B2C0155') && q.html('#sondes').includes('28FF000000000077'));
    v('une sonde liée mais absente du bus est signalée', q.html('#sondes').includes('absente du bus'));
    await q.w.eval('scan(1)'); await attendre(300);
    v('« Relire le bus » relit vraiment le bus', (dernier(s8, '/api/sondes', 'GET') || {}).requete === 'relire=1');
    await q.w.eval('identifier(0)'); await attendre(300);
    v('« Identifier » lance l\'identification de la zone', (dernier(s8, '/api/identifier', 'POST') || {}).requete === 'z=0');
    v('la marche à suivre est affichée pendant l\'identification', q.html('#sondes').includes('serre la sonde'));
    await q.w.eval('annulerIdent()'); await attendre(300);
    v('l\'identification s\'annule', !!dernier(s8, '/api/identifier', 'DELETE') && !q.html('#sondes').includes('serre la sonde'));
    await q.w.eval('calibrer()'); await attendre(400);
    v('après calibration, le champ de calibration montre la nouvelle valeur', q.$('#o1') && q.$('#o1').value === '-0.31', q.$('#o1') && q.$('#o1').value);
    await q.w.eval('essai(1)'); await attendre(300);
    v('l\'essai de chauffe part pour la bonne zone', (dernier(s8, '/api/essai', 'POST') || {}).requete === 'z=1');
    v('l\'essai en cours est affiché', q.html('#essai').includes('Essai en cours') && q.html('#essai').includes('9 min'));
    await q.w.eval('arreterEssai()'); await attendre(300);
    v('l\'essai s\'arrête', !!dernier(s8, '/api/essai', 'DELETE') && q.html('#essai').includes('Essai arrete'));
    v('l\'heure du rapport est pré-remplie en HH:MM', q.$('#gRH') && q.$('#gRH').value === '20:00', q.$('#gRH') && q.$('#gRH').value);
    v('le prix du kWh est pré-rempli', q.$('#gP') && q.$('#gP').value === '0.2516');
    v('les horaires du soleil du jour sont affichés', q.texte('#gEtatSoleil').includes('07:43') && q.texte('#gEtatSoleil').includes('17:32'), q.texte('#gEtatSoleil'));
    v('la zone prioritaire est pré-sélectionnée', q.$('#gZP') && q.$('#gZP').value === '1');
    q.$('#gP').value = '0,30'; q.$('#gRH').value = '21:15'; q.$('#gLa').value = '45,76';
    await q.w.eval('envoyerGlobaux()'); await attendre(300);
    {
      const e = dernier(s8, '/api/globaux', 'POST') || { corps: '' };
      v('rapport, prix, soleil, priorité, LED et écran sont transmis',
        ['rapportActif=1', 'rapportHeure=21%3A15', 'soleilActif=1', 'zonePrioritaire=1', 'ledEteinte=0', 'ecranNuit=0', 'soleilDecalageMin=0']
          .every(c => e.corps.includes(c)));
      v('la virgule décimale est acceptée', e.corps.includes('prixKwh=0.30') && e.corps.includes('latitude=45.76'));
    }
    await q.w.eval('voirRapport()'); await attendre(300);
    v('« Voir le rapport » l\'affiche', !q.$('#rapport').hidden && q.texte('#rapport').includes('Rapport du'));
    await q.w.eval("onglet('res',document.querySelector('.tabs button'))"); await attendre(300);
    v('le réseau Wi-Fi de secours est pré-rempli', q.$('#ssid2') && q.$('#ssid2').value === 'secours');
    await q.w.eval('envoyerRes()'); await attendre(300);
    v('…et transmis à l\'enregistrement', /ssid2=secours&wifiPass2=/.test((dernier(s8, '/api/reseau', 'POST') || {}).corps || ''));
    await q.w.eval("onglet('sta',document.querySelector('.tabs button'))"); await attendre(400);
    v('le coût en euros est affiché', q.html('#stxt').includes('0.06 €'));
    v('le défaut « sans effet » est compté', q.html('#stxt').includes('sans effet 1'));
    v('l\'état MQTT est affiché', q.html('#sante').includes('acces refuse'));
    v('les résumés journaliers forment un tableau', q.html('#jours').includes('<table>') && q.html('#jours').includes('2026-09-09'));
    v('un jour sans comparaison possible affiche des tirets', q.html('#jours').includes('—'));
    v('les défauts du jour sont signalés', q.html('#jours').includes('2 défaut(s)'));
    const f = q.$('#fSauv');
    Object.defineProperty(f, 'files', { value: [{ name: 'terraA1B2C3-sauvegarde.json', text: async () => '{"format":"terrarium-sauvegarde"}' }] });
    await q.w.eval('restaurer()'); await attendre(300);
    {
      const e = dernier(s8, '/api/sauvegarde', 'POST');
      v('la restauration envoie le fichier en JSON, avec X-Terrarium',
        e && e.corps.includes('terrarium-sauvegarde') && e.entetes['Content-Type'] === 'application/json' && e.entetes['X-Terrarium'] === '1');
    }
  }

  titre('13. Premier accès : mot de passe obligatoire (S2)');
  {
    const s9 = creerSocle();
    s9.aCreer = true;
    const q = creerPage(s9);
    await attendre(900);
    v('sans mot de passe, la page demande d\'en créer un', !q.$('#creation').hidden && q.$('#connexion').hidden);
    v('…et ne montre rien du socle (ni zones ni code d\'appairage)', q.html('#zones') === '' && !q.texte('#jet').match(/[A-Z0-9]{24}/));
    q.$('#nm').value = 'court'; q.$('#nm2').value = 'court';
    await q.w.eval("creer({preventDefault(){}})"); await attendre(200);
    v('un mot de passe de moins de 8 caractères est refusé', /8 caractères/.test(q.texte('#nerr')) && s9.aCreer);
    q.$('#nm').value = 'un mot de passe sûr'; q.$('#nm2').value = 'un autre';
    await q.w.eval("creer({preventDefault(){}})"); await attendre(200);
    v('deux saisies différentes sont refusées', /diffèrent/.test(q.texte('#nerr')) && s9.aCreer);
    q.$('#nm2').value = 'un mot de passe sûr';
    await q.w.eval("creer({preventDefault(){}})"); await attendre(1200);
    const crea = dernier(s9, '/api/premier-acces', 'POST');
    v('la création n\'envoie que l\'empreinte, avec X-Terrarium', crea && /empreinte=[0-9a-f]{64}/.test(crea.corps) && crea.entetes['X-Terrarium'] === '1');
    v('le mot de passe n\'a jamais quitté le navigateur', !s9.envois.some(e => /sûr|s%C3%BBr/.test(e.corps) || /sûr/.test(e.url)));
    v('la page se connecte d\'elle-même et se remplit', s9.auth && s9.auth.session === true && q.$('#creation').hidden && q.html('#zones').includes('Point'));
  }

  titre('14. Portail captif (page_wifi.h) : choisir le Wi-Fi de la maison');
  {
    // Faux socle en point d'accès : recherche asynchrone, essai, issue.
    const p = { envois: [], etat: { id: 'terraA1B2C3', etat: 'libre', ssid: '' }, recherches: 0, issue: null };
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'page_wifi.h'), 'utf8');
    const html = src.split('R"HTML(')[1].split(')HTML"')[0];
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://192.168.4.1/', pretendToBeVisual: true });
    const w = dom.window;
    w.fetch = (u, opts = {}) => {
      const chemin = String(u).split('?')[0];
      p.envois.push({ chemin, methode: opts.method || 'GET', entetes: opts.headers || {}, corps: String(opts.body || '') });
      const rendre = (d, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => d });
      if (chemin === '/api/wifi/reseaux') {
        // Un nom de réseau vient du voisinage : celui-ci essaie d'injecter du HTML.
        return rendre(++p.recherches < 2 ? { enCours: true } : { reseaux: [
          { ssid: 'Maison', rssi: -55, securise: true }, { ssid: '<img src=x onerror="window.pirate=1">', rssi: -82, securise: false }] });
      }
      if (chemin === '/api/wifi' && opts.method === 'POST') {
        p.etat = { id: 'terraA1B2C3', etat: 'essai', ssid: new URLSearchParams(String(opts.body)).get('ssid') };
        setTimeout(() => { p.etat = Object.assign({}, p.etat, p.issue); }, 300);
        return rendre({ ok: true });
      }
      if (chemin === '/api/wifi/etat') return rendre(p.etat);
      return rendre('Page inconnue', 404);
    };
    evaluerScript(dom, 'page_wifi.js', w.document.querySelector('script').textContent);
    const $ = sel => w.document.querySelector(sel);
    await attendre(2200);
    v('la page nomme le socle', $('#id').textContent === 'terraA1B2C3');
    const boutons = Array.from(w.document.querySelectorAll('#liste button'));
    v('les réseaux arrivent après la recherche, le plus fort d\'abord', boutons.length === 2 && boutons[0].dataset.ssid === 'Maison', boutons.map(b => b.dataset.ssid).join(' | ').slice(0, 40));
    v('un nom de réseau hostile reste du texte', !$('#liste img') && !w.pirate && boutons[1].textContent.includes('<img'));
    boutons[0].click();
    v('choisir un réseau remplit son nom', $('#ssid').value === 'Maison' && boutons[0].getAttribute('aria-pressed') === 'true');
    $('#mdp').value = 'court';
    $('#f').onsubmit({ preventDefault() {} });
    v('un mot de passe de moins de 8 caractères est refusé sur place', /8 caractères/.test($('#msg').textContent) && !p.envois.some(e => e.chemin === '/api/wifi'));
    p.issue = { etat: 'echec', erreur: 'mdp' };
    $('#mdp').value = 'mauvais mot de passe';
    await $('#f').onsubmit({ preventDefault() {} });
    const envoi = p.envois.find(e => e.chemin === '/api/wifi');
    v('l\'essai part avec X-Terrarium, en formulaire', envoi && envoi.entetes['X-Terrarium'] === '1' && /ssid=Maison&mdp=mauvais/.test(envoi.corps));
    await attendre(2000);
    v('un refus de la box est expliqué', /refusé le mot de passe de « Maison »/.test($('#msg').textContent) && !$('#go').disabled, $('#msg').textContent.slice(0, 50));
    p.issue = { etat: 'connecte', rssi: -58, ip: '192.168.1.41' };
    $('#mdp').value = 'le bon mot de passe';
    await $('#f').onsubmit({ preventDefault() {} });
    await attendre(2000);
    v('réussite : le socle a rejoint « Maison », retour à l\'application', /rejoint « Maison » \(−58 dBm\)/.test($('#msg').textContent) && $('#f').hidden, $('#msg').textContent.slice(0, 50));
    v('le mot de passe ne repasse jamais par la page', !JSON.stringify(p.etat).includes('mot de passe'));
  }

  titre('15. Propriétaire et équipe : l\'essentiel d\'abord, le reste à #technique');
  {
    // jsdom applique mal « !important » : la règle est vérifiée telle quelle,
    // puis son effet calculé ici comme un navigateur le ferait.
    const src = fs.readFileSync(SOURCE, 'utf8');
    v('la feuille de style cache « t » hors du mode technique, et « c » dedans',
      src.includes('body:not(.tech) .t{display:none!important}body.tech .c{display:none!important}'));
    const cache = (page, el) => !el || !!(el.closest('.t') && !page.w.document.body.classList.contains('tech'))
      || !!(el.closest('.c') && page.w.document.body.classList.contains('tech'));
    const sP = creerSocle({ otaProtegee: false, plantage: 'abort() dans tache_mqtt' });
    sP.reseau = Object.assign({}, sP.reseau, { mqttHote: 'exotic-world.duckdns.org' });
    const q = creerPage(sP, 'http://terrarium.local/');
    await attendre(900);
    const techniques = ['#op', '#ap', '#ua', '#aj', '#uh', '#mh', '#mu', '#mt', '#tz', '#ntp', '#binaire', '#majCible', '#gA', '#gW', '#gV',
      '#sondes', '#essai', '#fSauv', '#I0', '#D0', '#d0', '#E0', '#C0', '#F0', '#I1', '#F1'];
    const essentiels = ['#nom0', '#j0', '#n0', '#H0', '#N0', '#R0', '#m0', '#o0', '#at0', '#j1', '#ssid', '#wpass', '#ssid2', '#wu', '#wp',
      '#jet', '#app', '#majAuto', '#majDebut', '#gE', '#gS', '#gP', '#gRA', '#gSo', '#gZP', '#gSA', '#jours'];
    const montres = techniques.filter(id => !cache(q, q.$(id)));
    v('propriétaire : sondes, essais, alimentation, MQTT, alertes, heure, firmware, sauvegarde cachés', !montres.length, montres.join(' ') || techniques.length + ' champs');
    const caches = essentiels.filter(id => !q.$(id) || cache(q, q.$(id)));
    v('…consignes, horaires, Wi-Fi, accès, code d\'appairage, mises à jour automatiques visibles', !caches.length, caches.join(' ') || essentiels.length + ' champs');
    const journal = [...q.w.document.querySelectorAll('.tabs button')].find(b => /Journal/.test(b.textContent));
    v('…l\'onglet Journal est caché', cache(q, journal));
    v('…pas d\'avertissement OTA ni de plantage, pas de « mode technique »',
      !/OTA|plantage/.test(q.texte('#avertissements')) && !/mode technique/.test(q.texte('#entete')), q.texte('#avertissements').slice(0, 50));
    await q.w.eval("onglet('sta',document.querySelector('.tabs button'))"); await attendre(400);
    const sante = q.$('#sante');
    const memoire = [...sante.querySelectorAll('.stat > div')].find(d => /mémoire/.test(d.textContent));
    const signal = [...sante.querySelectorAll('.stat > div')].find(d => /signal Wi-Fi/.test(d.textContent));
    v('…santé : le signal Wi-Fi reste, la mémoire et le plantage sont pour l\'équipe',
      signal && !cache(q, signal) && cache(q, memoire) && [...sante.querySelectorAll('.avert')].every(a => cache(q, a)));
    // Enregistrer depuis la vue du propriétaire n'efface rien de ce qu'il ne voit pas.
    q.$('#j0').value = '31.5';
    await q.w.eval('envoyer(0)'); await attendre(200);
    const cfg = dernier(sP, '/api/config', 'POST');
    v('…enregistrer une zone garde les seuils de l\'atelier', cfg && /jour=31\.5/.test(cfg.corps) && /inefficaceMin=20/.test(cfg.corps) && /chuteSeuil=/.test(cfg.corps), cfg && cfg.corps.slice(0, 60));
    q.$('#ssid').value = 'Maison 2';
    await q.w.eval('envoyerRes()'); await attendre(200);
    const res = dernier(sP, '/api/reseau', 'POST');
    v('…changer de Wi-Fi garde le serveur MQTT réglé à l\'atelier', res && /ssid=Maison%202/.test(res.corps) && /mqttHote=exotic-world\.duckdns\.org/.test(res.corps), res && res.corps.slice(0, 60));

    const t = creerPage(creerSocle({ otaProtegee: false }), 'http://terrarium.local/#technique');
    await attendre(900);
    v('#technique : tout est là, le mode se voit dans l\'entête', t.w.document.body.classList.contains('tech')
      && techniques.every(id => !cache(t, t.$(id))) && /mode technique/.test(t.texte('#entete')));
    v('#technique : l\'avertissement OTA revient', /OTA/.test(t.texte('#avertissements')));
  }

  titre('16. Recoins de la page : ce qu\'elle dit dans chaque cas');
  {
    const ev = (q, code) => q.w.eval(code);
    const maintenant = Math.floor(Date.now() / 1000);
    // Un socle qui répond mal : ni état, ni statistiques, ni réglages, ni essai ; un navigateur sans
    // couleurs de thème (variables CSS absentes) ; aucune mesure sous le pointeur.
    const sM = creerSocle();
    sM.pannes = new Set(['/api/status', '/api/stats', '/api/globaux', '/api/reseau', '/api/majauto', '/api/essai', '/api/history', '/api/jours', '/api/sondes']);
    const m = creerPage(sM, 'http://terrarium.local/#technique', w => { w.getComputedStyle = () => ({ getPropertyValue: () => '' }); });
    await attendre(500);
    m.$('#g').dispatchEvent(new m.w.MouseEvent('mousemove', { clientX: 10, bubbles: true }));
    for (const f of ['stats()', 'chargeGlobaux()', 'chargeRes()', 'chargeMajAuto()', 'etatEssai()', 'jours()', 'scan()', 'sante()']) await ev(m, f);
    await attendre(100);
    v('socle muet : rien ne casse, la santé le dit', /Santé indisponible/.test(m.texte('#sante')) && m.html('#zones') === '', m.texte('#sante'));
    sM.pannes.delete('/api/sondes');
    sM.sondes = { sondes: [{ rom: '28FF000000000001', temp: 21.5, zone: 0 }], liaisons: [{ rom: '28FF000000000001', presente: true }] };
    m.$('#sondes') || m.w.document.body.insertAdjacentHTML('beforeend', '<div id="sondes"></div>');
    await ev(m, 'scan()'); await attendre(100);
    v('…sans état du socle, les zones gardent leurs noms par défaut', /Zone 1.*vers Zone 2/s.test(m.texte('#sondes')), m.texte('#sondes').slice(0, 60));
    // Changer l'adresse : quitter #technique recharge la page (jsdom ne recharge pas : rien ne casse).
    m.w.location.hash = '#ailleurs';
    await attendre(50);

    // Un socle dans tous ses bords : aucun tapis, entretien, alertes, version inconnue, partition vide ;
    // zone 1 en défaut, zone 2 qui dérive ; santé au signal excellent, courant mesuré en anomalie,
    // mise à jour en échec, MQTT désactivé, images signées ; thème sombre ; minuteries pressées.
    const sV = creerSocle({ defaut: 0, plantage: 'abort() dans tache_mqtt' });
    Object.assign(sV.status, { tapisActif: -1, maintenanceS: 600, alertesEnAttente: 2, version: undefined, histHeures: 0 });
    sV.status.zones[1].derive = true;
    Object.assign(sV.status.sante, { rssi: -55, courantA: 1.5, energieWh: 1234, anomalieCourant: 'surintensité', maj: { etape: 'echec', version: '3.6.0', detail: 'image refusée' },
      mqtt: 'desactive', signatureOta: true, hote: undefined, ip: undefined });
    Object.assign(sV.stats, { saison: 2.5, maintenanceRestanteS: 300 });
    sV.stats.zones[1] = { nom: 'Zone 2', points: 0, heuresChauffe: 0, kWh: 0, defauts: { sonde: 0, surchauffe: 0, figee: 0 } };
    Object.assign(sV.globaux, { prixKwh: 0, ledEteinte: true, rapportActif: false, soleilActif: false, latitude: 0, longitude: 0, saisonActive: true, decalageActuel: 1.5, soleilJour: undefined });
    Object.assign(sV.reseau, { ssid2: undefined, decouverteHA: false, mqttTls: false, verifierTls: false, formatAlertes: 0, signatureOta: true, jeton: undefined });
    sV.majAuto = { actif: false, signee: false, plageDebut: 180, plageFin: 300, attente: 'inconnue', publiee: '3.6.0', reporteeJusqua: maintenant + 86400, erreur: 'DNS introuvable' };
    sV.sondes = { sondes: [{ rom: '28FF000000000001', temp: null, zone: -1 }], liaisons: [null, { rom: '28FF000000000001', presente: true }], identification: null, resultat: 'Sonde liée à la zone 2.' };
    sV.jours = { prixKwh: 0, jours: [] };
    // Vingt points sur l'heure ; la zone 1 sans mesure au 6e, la zone 2 au 12e.
    sV.points = Array.from({ length: 20 }, (_, i) => ({ e: maintenant - (20 - i) * 180, t0: i === 5 ? -327 : 30 + i / 10, c0: i === 5 ? -327 : 32,
      t1: i === 11 ? -327 : 26, c1: i === 11 ? -327 : 28 }));
    class FauxXHR { constructor() { FauxXHR.dernier = this; this.upload = {}; this.entetes = {}; } open(mt, u) { this.methode = mt; this.url = u; } setRequestHeader(k, val) { this.entetes[k] = val; } send(d) { this.corps = d; } }
    const q = creerPage(sV, 'http://terrarium.local/#technique', w => {
      w.matchMedia = () => ({ matches: true });
      w.XMLHttpRequest = FauxXHR;
      const st = w.setTimeout.bind(w), si = w.setInterval.bind(w);
      w.setTimeout = (f, ms, ...x) => st(f, ms === 20000 || ms === 60000 ? 10 : ms, ...x);
      w.setInterval = (f, ms, ...x) => si(f, ms === 60000 ? 40 : ms, ...x);
    });
    await attendre(900);
    const ent = q.texte('#entete');
    v('entête : aucun tapis, entretien, alertes en attente, version inconnue', /aucun tapis/.test(ent) && /entretien : 10 min/.test(ent) && /2 alerte\(s\) en attente/.test(ent) && /v\?/.test(ent), ent.slice(0, 60));
    v('zone en défaut : « — » et « Lever » ; zone qui dérive', /DÉFAUT : SONDE/.test(q.texte('#zones')) && /—/.test(q.texte('#zones')) && /dérive/.test(q.texte('#zones')));
    v('partition vide : les durées vont jusqu\'à 24 h', [...q.$('#duree').options].map(o => o.value).join(',') === '6,24' && q.$('#duree').value === '24');
    await ev(q, "onglet('sta',document.querySelector('.tabs button'))"); await attendre(300);
    const st16 = q.texte('#stxt');
    v('statistiques : décalage saisonnier, entretien, zone sans historique, sans prix ni « sans effet »',
      /décalage saisonnier 2\.5 °C/.test(st16) && /entretien : 5 min restantes/.test(st16) && /Pas encore assez d'historique/.test(st16) && /sans effet 0/.test(st16), st16.slice(0, 50));
    const sa = () => q.texte('#sante');
    v('santé : signal excellent, courant et son anomalie, mise à jour en échec, signature exigée',
      /excellent · -55 dBm/.test(sa()) && /1\.50 A/.test(sa()) && /surintensité/.test(sa()) && q.$('#sante .pill.bad') && /exigées/.test(sa()) && /http:\/\/\//.test(sa()) && !/ ou /.test(sa()), sa().slice(0, 60));
    v('…MQTT désactivé : pastille neutre', /MQTT : desactive/.test(sa()) && q.$('#sante .pill:not(.ok):not(.warn):not(.bad)'));
    v('…le dernier jour : « le premier résumé s\'écrit à minuit »', /premier résumé s'écrit à minuit/.test(q.texte('#jours')));
    const signal = async (rssi, attendu) => { sV.status.sante.rssi = rssi; await ev(q, 'maj()'); await attendre(50); ev(q, 'sante()'); return attendu.test(sa()); };
    v('signal faible, très faible, inconnu', await signal(-75, /faible · -75 dBm/) && await signal(-85, /très faible · -85 dBm/) && await signal(0, /—signal Wi-Fi/));
    sV.status.sante.maj = { etape: 'telechargement', version: '3.6.1', detail: '40 %' };
    await ev(q, 'maj()'); await attendre(50); ev(q, 'sante()');
    v('…une mise à jour en cours : pastille d\'attente', q.$('#sante .pill.warn') && /telechargement/.test(sa()));
    sV.status.sante.anomalieCourant = undefined;
    await ev(q, 'maj()'); await attendre(50); ev(q, 'sante()');
    v('…un courant sans anomalie : la mesure seule', /1\.50 A/.test(sa()) && !/surintensité/.test(sa()));
    // Réglages généraux, réseau, mises à jour automatiques : chaque valeur absente ou fausse.
    const val = id => q.$('#' + id).value;
    v('réglages : prix vide, LED éteinte, rapport et soleil coupés, sans position, saison en cours',
      val('gP') === '' && val('gL') === '1' && val('gRA') === '0' && val('gSo') === '0' && val('gLa') === '' && val('gLo') === '' && val('gSA') === '1');
    v('…horaires fixes, cycle en cours', /Horaires fixes/.test(q.texte('#gEtatSoleil')) && /Cycle en cours · décalage appliqué : 1\.50 °C/.test(q.texte('#gEtatSaison')));
    Object.assign(sV.globaux, { soleilActif: true, latitude: 0, longitude: 2.35, saisonActive: false, heureFiable: false });
    await ev(q, 'chargeGlobaux()'); await attendre(50);
    v('…soleil sans heure, longitude seule, cycle impossible sans heure', /dès que l'heure sera connue/.test(q.texte('#gEtatSoleil')) && val('gLa') === '0' && val('gLo') === '2.35'
      && /l'heure est inconnue/.test(q.texte('#gEtatSaison')));
    v('réseau : pas de second Wi-Fi, ni découverte, ni TLS, alertes en texte, images signées, jeton absent',
      val('ssid2') === '' && val('ha') === '0' && val('mt') === '0' && val('vt') === '0' && val('fa') === '0' && /images signées/.test(q.texte('#sig')) && q.texte('#vact') === '?' && q.texte('#jet') === '—');
    const ma = () => q.texte('#majAutoEtat');
    v('mises à jour : coupées, dernière publiée, attente inconnue, reportée, vérification en échec, sans clé',
      val('majAuto') === '0' && /Dernière version publiée : 3\.6\.0\. inconnue jusqu'au /.test(ma()) && /en échec : DNS introuvable/.test(ma()) && /Sans clé de signature/.test(ma()), ma().slice(0, 70));
    sV.majAuto = { actif: true, signee: true, plageDebut: 180, plageFin: 300, attente: 'a-jour' };
    await ev(q, 'chargeMajAuto()'); await attendre(50);
    v('…à jour, rien de publié', ma() === 'à jour.');
    // Sondes : une zone sans liaison, une sonde muette et libre, un résultat ; puis aucune sonde ; lier.
    const so = () => q.texte('#sondes');
    v('sondes : zone sans sonde liée, mesure absente, sonde libre, dernier résultat', /aucune sonde liée/.test(so()) && /-- \(libre\)/.test(so()) && /Sonde liée à la zone 2/.test(so()));
    sV.sondes = { sondes: [], resultat: '' };
    await ev(q, 'scan()'); await attendre(50);
    v('…aucune sonde sur le bus', /Aucune sonde détectée/.test(so()));
    await ev(q, "lier('28FF000000000001',1)"); await attendre(100);
    v('…lier une sonde à une zone', !!dernier(sV, '/api/sondes', 'POST') && /rom=28FF000000000001&z=1/.test(dernier(sV, '/api/sondes', 'POST').url));
    // Graphique sombre, mesures manquantes ; survol d'un point sans zone 1, puis sans zone 2 ; sélection (trop courte, d'un seul point, large) ; double-clic.
    const g = q.$('#g');
    g.getBoundingClientRect = () => ({ left: 0, width: g.width });
    const info = () => [...g.parentNode.querySelectorAll('div')].map(d => d.textContent).join(' ');
    const souris = (type, x) => g.dispatchEvent(new q.w.MouseEvent(type, { clientX: x, bubbles: true }));
    const X = i => q.vue.GX(sV.points[i].e);
    souris('mousemove', X(5));
    v('survol : la zone 1 sans mesure se lit « — »', /Z1 —/.test(info()), info().slice(-40));
    souris('mousemove', X(11));
    v('…la zone 2 aussi', /Z2 —/.test(info()));
    souris('mouseleave', 0);
    v('…le pointeur parti, plus rien', !/Z1/.test(info()));
    souris('mouseup', X(3));
    souris('mousedown', X(3)); souris('mouseup', X(3) + 4);
    v('sélection trop courte : rien ne change', q.vue.PTS.length === 20);
    souris('mousedown', X(3) + 0.5); souris('mouseup', X(4) + 0.6);
    v('…d\'un seul point : rien ne change', q.vue.PTS.length === 20);
    souris('mousedown', X(2)); souris('mouseup', X(9));
    v('…large : le graphique zoome', q.vue.PTS.length === 8, q.vue.PTS.length + ' point(s)');
    await attendre(120);
    v('…et la relecture minute ne l\'efface pas', q.vue.PTS.length === 8);
    g.dispatchEvent(new q.w.MouseEvent('dblclick', { bubbles: true }));
    await attendre(120);
    v('double-clic : toute la période revient', q.vue.PTS.length === 20);
    // Historiques étranges : vide, sans aucune mesure, un seul point sans heure.
    for (const [pts, quoi] of [[[], 'vide'], [[{ e: maintenant, t0: -327, t1: -327, c0: -327, c1: -327 }], 'sans mesure'], [[{ e: 0, t0: 25, t1: 24, c0: 26, c1: 25 }], 'sans heure']]) {
      sV.points = pts; await ev(q, 'trace()'); await attendre(30);
      v(`historique ${quoi} : rien ne casse`, true);
    }
    // Les gestes refusés à la confirmation : rien ne part.
    q.w.confirm = () => false;
    const avantRefus = sV.envois.length;
    q.$('#majCible').value = 'https://exemple.fr/fw.bin';
    for (const f of ['effacerHistorique()', 'redemarrer()', 'effacerJetonAlerte()', 'identifier(0)', 'calibrer()', 'essai(0)', 'envoyerRes()', 'majDistante()', 'effacerCoredump()']) await ev(q, f);
    const fichier = (id, nom) => Object.defineProperty(q.$('#' + id), 'files', { configurable: true, value: [new q.w.File(['{}'], nom)] });
    fichier('fSauv', 'sauvegarde.json'); await ev(q, 'restaurer()');
    fichier('binaire', 'firmware.bin'); ev(q, 'envoyerMaj()');
    await attendre(80);
    v('gestes refusés : rien n\'est envoyé', !sV.envois.slice(avantRefus).some(e => e.methode !== 'GET'), sV.envois.slice(avantRefus).filter(e => e.methode !== 'GET').map(e => e.chemin).join(' '));
    q.w.confirm = () => true;
    // Sans fichier ni version : la page le dit.
    for (const id of ['fSauv', 'binaire']) Object.defineProperty(q.$('#' + id), 'files', { configurable: true, value: [] });
    q.$('#majCible').value = '';
    const alertes = sV.envois.length;
    await ev(q, 'restaurer()'); ev(q, 'envoyerMaj()'); await ev(q, 'majDistante()');
    v('sans fichier ni version : trois explications', sV.envois.slice(alertes).filter(e => e.alerte).length === 3);
    // Gestes que le socle refuse : l'identification, l'essai, le rapport.
    sV.pannes = new Set(['POST /api/identifier', 'POST /api/essai', '/api/rapport']);
    await ev(q, 'identifier(0)'); await ev(q, 'essai(1)'); await ev(q, 'voirRapport()'); await attendre(100);
    v('refus du socle : identification et essai le disent, le rapport aussi',
      sV.envois.filter(e => e.alerte === 'Refuse par le socle').length >= 2 && q.texte('#rapport') === 'Rapport indisponible.');
    sV.pannes = null;
    // Effacer le coredump, une mise à jour tirée par URL, un téléversement (avec retour arrière) : progression, fin, coupure.
    await ev(q, 'effacerCoredump()'); await attendre(50);
    v('effacer le coredump : un DELETE', !!dernier(sV, '/api/coredump', 'DELETE'));
    q.$('#majCible').value = 'https://exemple.fr/fw.bin';
    await ev(q, 'majDistante()'); await attendre(60);
    v('mise à jour par URL : envoyée comme url=…, la page se recharge ensuite', /url=https%3A%2F%2Fexemple\.fr%2Ffw\.bin/.test((dernier(sV, '/api/maj-distante', 'POST') || {}).corps || ''));
    fichier('binaire', 'firmware.bin');
    q.$('#retourMaj').value = '1';
    ev(q, 'envoyerMaj()');
    const x = FauxXHR.dernier;
    x.upload.onprogress({ lengthComputable: true, loaded: 50, total: 100 });
    const pendant = q.texte('#etatMaj');
    x.upload.onprogress({ lengthComputable: false });
    x.status = 200; x.responseText = 'Image reçue, redémarrage'; x.onload();
    await attendre(40);
    v('téléversement : retour arrière demandé, progression, fin', x.url === '/api/maj?retour=1' && x.entetes['X-Terrarium'] === '1' && pendant === 'Envoi : 50 %' && q.texte('#etatMaj') === 'Image reçue, redémarrage');
    q.$('#retourMaj').value = '0';
    ev(q, 'envoyerMaj()');
    FauxXHR.dernier.onerror();
    v('…sans retour arrière, coupé en route : la page le dit', FauxXHR.dernier.url === '/api/maj' && /Envoi interrompu/.test(q.texte('#etatMaj')) && q.$('#progMaj').hidden);
    // Le journal ; se déconnecter (la page se recharge).
    await ev(q, "onglet('log',[...document.querySelectorAll('.tabs button')].pop())"); await attendre(100);
    v('onglet Journal : le journal est lu', /Demarrage/.test(q.texte('#jtxt')));
    await ev(q, 'deconnecter()');
    v('se déconnecter : un POST', !!dernier(sV, '/api/deconnexion', 'POST'));

    // Connexion et premier accès, de travers : défi libre (mot de passe à créer), identifiant laissé vide,
    // utilisateur invalide, création refusée par le socle.
    const sC = creerSocle();
    sC.aCreer = true;
    const c = creerPage(sC);
    await attendre(400);
    await ev(c, 'connecter({preventDefault(){}})'); await attendre(50);
    v('connexion alors qu\'aucun mot de passe n\'existe : le formulaire de création', !c.$('#creation').hidden && c.$('#connexion').hidden);
    c.$('#nu').value = 'a:b'; c.$('#nm').value = 'mot de passe long'; c.$('#nm2').value = 'mot de passe long';
    await ev(c, 'creer({preventDefault(){}})');
    v('création : utilisateur invalide refusé', /1 à 16 caractères/.test(c.texte('#nerr')));
    sC.refusCreation = 'Mot de passe deja defini';
    c.$('#nu').value = 'admin';
    await ev(c, 'creer({preventDefault(){}})'); await attendre(50);
    v('…refusée par le socle : sa raison', c.texte('#nerr') === 'Mot de passe deja defini');
    const sA = creerSocle();
    sA.auth = { utilisateur: 'admin', motDePasse: 'le bon mot de passe', session: false };
    const a = creerPage(sA);
    await attendre(400);
    a.$('#cu').value = ''; a.$('#cm').value = 'pas le bon';
    await ev(a, 'connecter({preventDefault(){}})'); await attendre(50);
    v('connexion sans identifiant : celui du socle, et le refus dit', /Identifiants refuses/.test(a.texte('#cerr')) && sA.auth.tentatives === 1);
  }

  titre('17. Portail captif : les recoins');
  {
    // Un faux socle en point d'accès, réglable ; les attentes de la page (1,5 s, 3 s) pressées.
    const portail = (o = {}) => {
      const p = { envois: [], etat: o.etat || { id: 'terraA1B2C3', etat: 'libre', ssid: '' }, issue: null, pannes: new Set(o.pannes || []), reseaux: o.reseaux || [], refus: null };
      const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'page_wifi.h'), 'utf8');
      const dom = new JSDOM(src.split('R"HTML(')[1].split(')HTML"')[0], { runScripts: 'outside-only', url: 'http://192.168.4.1/', pretendToBeVisual: true });
      const w = dom.window;
      const st = w.setTimeout.bind(w);
      w.setTimeout = (f, ms, ...x) => st(f, ms >= 1500 ? 15 : ms, ...x);
      w.fetch = (u, opts = {}) => {
        const chemin = String(u).split('?')[0], mt = opts.method || 'GET';
        p.envois.push({ url: String(u), chemin, methode: mt, corps: String(opts.body || '') });
        if (p.pannes.has(`${mt} ${chemin}`)) return Promise.reject(new TypeError('Failed to fetch'));
        const rendre = (d, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => { if (d === undefined) throw new SyntaxError('corps vide'); return d; } });
        if (chemin === '/api/wifi/reseaux') return rendre({ reseaux: p.reseaux });
        if (chemin === '/api/wifi' && mt === 'POST') {
          if (p.refus) return rendre(p.refus.corps, p.refus.statut);
          p.etat = Object.assign({}, p.etat, { etat: 'essai', ssid: new URLSearchParams(String(opts.body)).get('ssid') });
          st(() => { p.etat = Object.assign({}, p.etat, p.issue); }, 20);
          return rendre({ ok: true });
        }
        if (chemin === '/api/wifi/etat') return rendre(p.etat);
        return rendre(undefined, 404);
      };
      evaluerScript(dom, 'page_wifi.js', w.document.querySelector('script').textContent);
      return { p, w, $: s => w.document.querySelector(s), soumettre: () => w.document.querySelector('#f').onsubmit({ preventDefault() {} }) };
    };
    // État et recherche en panne au chargement : pas de nom de socle, la liste réessaie ; puis personne alentour.
    const a = portail({ pannes: ['GET /api/wifi/etat', 'GET /api/wifi/reseaux'] });
    await attendre(60);
    a.p.pannes.clear();
    await attendre(80);
    v('état illisible : pas de nom ; recherche ratée : elle reprend seule, personne alentour', a.$('#id').textContent === '…' && /Aucun réseau trouvé/.test(a.$('#liste').textContent)
      && a.p.envois.filter(e => e.chemin === '/api/wifi/reseaux').length >= 2);
    // Des réseaux à trois et deux barres ; « Actualiser » relance une recherche neuve ; voir le mot de passe.
    a.p.reseaux = [{ ssid: 'Voisin', rssi: -65, securise: true }, { ssid: 'Loin', rssi: -75, securise: true }];
    a.$('#actualiser').onclick();
    await attendre(60);
    const barres = [...a.w.document.querySelectorAll('#liste .b')].map(b => b.getAttribute('aria-label'));
    v('actualiser : une recherche neuve ; signal bon, moyen', a.p.envois.some(e => e.url === '/api/wifi/reseaux?nouveau=1') && /bon, −65/.test(barres[0]) && /moyen, −75/.test(barres[1]), barres.join(' | '));
    const voir = a.$('#voir');
    voir.checked = true; voir.onchange({ target: voir });
    const montre = a.$('#mdp').type;
    voir.checked = false; voir.onchange({ target: voir });
    v('voir le mot de passe, puis le cacher', montre === 'text' && a.$('#mdp').type === 'password');
    // Sans réseau choisi ; refusé par le socle (avec sa raison, sans) ; réponse perdue, suivi en panne ; issues.
    a.$('#ssid').value = '  ';
    await a.soumettre();
    v('sans réseau : la page le demande', /Choisis un réseau/.test(a.$('#msg').textContent));
    a.$('#ssid').value = 'Voisin'; a.$('#mdp').value = 'mot de passe wifi';
    a.p.refus = { statut: 400, corps: { erreur: 'Nom de réseau trop long' } };
    await a.soumettre();
    const raison = a.$('#msg').textContent;
    a.p.refus = { statut: 500, corps: undefined };
    await a.soumettre();
    v('refus du socle : sa raison, ou « Refusé par le socle »', raison === 'Nom de réseau trop long' && a.$('#msg').textContent === 'Refusé par le socle.' && !a.$('#go').disabled);
    a.p.refus = null;
    const issue = async (erreur, motif) => {
      a.p.issue = { etat: 'echec', erreur };
      await a.soumettre();
      return jusquA(() => motif.test(a.$('#msg').textContent));
    };
    const jusquA = async (cond, ms = 1500) => { const fin = Date.now() + ms; while (Date.now() < fin) { if (cond()) return true; await attendre(10); } return cond(); };
    const issues = [await issue('introuvable', /2,4 GHz/), await issue('delai', /ne répond pas/), await issue('autre', /n’a pas pu rejoindre « Voisin »/)];
    v('box introuvable (2,4 GHz), qui ne répond pas, ou autre raison', issues.every(Boolean), issues.join(' ') + ' — ' + a.$('#msg').textContent.slice(0, 50));
    a.p.pannes.add('POST /api/wifi');
    a.p.pannes.add('GET /api/wifi/etat');
    a.p.etat = Object.assign({}, a.p.etat, { etat: 'essai' });
    await a.soumettre();
    await attendre(60);
    a.p.pannes.clear();
    a.p.etat = Object.assign({}, a.p.etat, { etat: 'connecte', ssid: 'Voisin', rssi: -61 });
    v('réponse perdue, état un instant illisible : le suivi continue jusqu\'au bout', await jusquA(() => /C’est fait/.test(a.$('#msg').textContent)));
    a.w.close();
    // Rouverte pendant un essai (le téléphone a perdu le point d'accès) : le suivi reprend tout de suite, sans nom de socle.
    const b = portail({ etat: { etat: 'essai', ssid: 'Maison' } });
    await attendre(60);
    b.p.etat = { etat: 'connecte', ssid: 'Maison', rssi: -58 };
    v('rouverte pendant un essai : le suivi reprend', await jusquA(() => /C’est fait : le socle a rejoint « Maison »/.test(b.$('#msg').textContent)) && b.$('#id').textContent === '');
    b.w.close();
  }

  console.log(`\n=== ${ko ? 'DES TESTS ONT ECHOUE' : 'INTERFACE WEB EMBARQUEE OK'}` +
              ` (${ok} reussite(s), ${ko} echec(s)) ===`);
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error('Test interrompu :', e); process.exit(2); });
