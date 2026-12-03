'use strict';
/* La page Exports : carnet du mois en PDF (mois en cours ou précédent,
   résumés partiels ou absents, journal riche, beaucoup d'alertes, anglais),
   mesures en CSV (30 jours depuis le socle ou le serveur, un an en résumés
   journaliers), partage ou enregistrement, carnet par e-mail du serveur.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, serveurFactice, zone, CONFIG_BROKER, CONFIG_COMPTE } = require('./harnais');

const A = 'terraABC123', B = 'terraDEF456';
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const DEBUT = Date.parse('2026-11-20T10:00:00Z');          // l'horloge du harnais

// Des résumés journaliers du 1er au 19 novembre, plus deux d'octobre ; certains incomplets.
function jours() {
  const l = [];
  for (let j = 19; j >= 1; j--) {
    const d = `2026-11-${String(j).padStart(2, '0')}`;
    if (j === 7) { l.push({ date: d, zones: [null, { min: 20, max: 22, moyenne: 21, heures: 2, kWh: 0.1, defauts: 0 }] }); continue; }
    if (j === 8) { l.push({ date: d, zones: [{ min: 'x' }, {}] }); continue; }
    l.push({ date: d, zones: [{ min: 26 + j % 3, max: 32 + j % 2, moyenne: 29.5, heures: 6 + j % 4, kWh: 0.3 + j / 100, defauts: j === 3 ? 1 : 0 },
                              { min: 22, max: 26, moyenne: 24, heures: 3, kWh: 0.12, defauts: 0 }] });
  }
  l.push({ date: '2026-10-31', zones: [{ min: 25, max: 31, moyenne: 28, heures: 7, kWh: 0.4 }, { min: 21, max: 25, moyenne: 23, heures: 3, kWh: 0.1 }] });
  l.push({ date: '2026-10-30', zones: [] }, null, { date: 5 });
  return l;
}
// Un journal où passe chaque sorte de ligne que le carnet retient.
function journal(n = 0) {
  const lignes = ['2026-11-19 22:00:00 | [DEFAUT z1] DEFAUT : SONDE (zone 1)', '2026-11-19 22:05:00 | [RETABLI z1] Retabli',
    '2026-11-18 14:00:00 | [TROP_CHAUD z2] Trop chaud (35.2 C)', '2026-11-18 15:00:00 | [DERIVE z1] Derive (27.0 au lieu de 32.0)',
    '2026-11-17 08:00:00 | [PERIODE] Passage en jour, consigne 32.0 C', '2026-11-02 09:00:00 | Demarrage — mise sous tension',
    '----- --:--:-- | Heure inconnue', '2026-10-28 10:00:00 | [DEFAUT z2] DEFAUT : SURCHAUFFE.'];
  for (let i = 0; i < n; i++) lignes.unshift(`2026-11-1${i % 9} 1${i % 10}:00:00 | [TROP_CHAUD z${1 + i % 2}] Trop chaud (3${i % 10}.0 C) — ${'détail '.repeat(i % 3)}`);
  return lignes.join('\n');
}

async function pageExports(o = {}) {
  const socles = o.socles || [{ id: A, jeton: CODE, nom: 'Pythons « Royal » (n°1)' }, { id: B, jeton: CODE, nom: '★' }];
  const conf = o.conf || { broker: CONFIG_BROKER, socles };
  const h = creerApp({ adresse: o.adresse, langue: o.langue, textesEn: o.langue === 'en', stockage: { 'terrarium.config.v1': conf },
    avant: (w, x) => { if (o.serveur) serveurFactice(x, o.serveur); if (o.avant) o.avant(w, x); } });
  await h.avancer(10);
  if (o.enLigne !== false) await socleEnLigne(h, { id: (o.conf ? o.conf.socles[0] : socles[0]).id, zones: o.zones || [zone(0, { nom: 'Point chaud', jour: 32, nuit: 26, max: 38 }), zone(1, { jour: 27, nuit: 22 })] });
  h.repondre((id, c) => {
    if (o.repondre) { const r = o.repondre(id, c); if (r !== undefined) return r; }
    if (c.action === 'jours') {
      const tout = (o.jours || jours)();
      const page = tout.slice(c.depuis, c.depuis + c.n);
      return { jours: { jours: page, depuis: o.sansPages ? undefined : c.depuis, total: tout.length, aujourdhui: o.aujourdhui || [{ heures: 2, kWh: 0.2 }, null] } };
    }
    if (c.action === 'journal') return { texte: (o.journal || journal)() };
    if (c.action === 'historique') return o.historique ? o.historique(c) : { points: [[Math.floor(DEBUT / 1000) - 600 - c.decalage * 3600, 2950, 3200, 2400, 2600], null], decalage: c.decalage };
    if (c.action === 'etat') return { zones: [] };
    return {};
  });
  h.App.reglagesApp('exports');
  await h.avancer(50);
  return h;
}
const r = (h, k) => h.texte(`#reglages [data-r="${k}"]`);
async function creerPdf(h) { await h.cliquer('#reglages [data-action="exPdf"]'); await h.avancer(100); await h.jusqua(() => !h.$('#reglages [data-r="pdf"] [disabled]')); }

test('carnet du mois en cours : prêt, partagé (ou enregistré), annulé ; mois précédent ; autre socle', async () => {
  const partages = [], fichiers = [];
  const h = await pageExports({ avant: w => {
    w.File = class extends w.Blob { constructor(p, nom, o) { super(p, o); this.name = nom; } };
    w.navigator.canShare = d => !w.refusPartage && d.files.length === 1;
    w.navigator.share = async d => { if (w.annulePartage) throw w.annulePartage; partages.push(d.title); };
    w.HTMLAnchorElement.prototype.click = function () { fichiers.push(this.download); };
  } });
  await creerPdf(h);
  assert.match(r(h, 'pdf'), /\d/);
  assert.ok(h.$('#reglages [data-action="exPartager"][data-quoi="pdf"]'));
  await h.cliquer('#reglages [data-action="exPartager"][data-quoi="pdf"]');
  assert.equal(partages.length, 1);
  h.w.annulePartage = Object.assign(new Error('annulé'), { name: 'AbortError' });
  await h.cliquer('#reglages [data-action="exPartager"][data-quoi="pdf"]');
  assert.equal(fichiers.length, 0);
  h.w.annulePartage = new Error('cible indisponible');
  await h.cliquer('#reglages [data-action="exPartager"][data-quoi="pdf"]');
  h.w.refusPartage = true;
  await h.cliquer('#reglages [data-action="exPartager"][data-quoi="pdf"]');
  assert.equal(fichiers.length, 2);
  // Le mois d'avant (fini), puis le même bouton deux fois : rien ne change.
  await h.cliquer('#reglages [data-action="exMois"][data-mois="1"]');
  await h.cliquer('#reglages [data-action="exMois"][data-mois="1"]');
  await h.avancer(20);
  await creerPdf(h);
  assert.match(r(h, 'pdf'), /\d/);
  // L'autre socle (jamais vu en ligne, sans résumés ni journal).
  h.repondre((id, c) => (id === B ? (c.action === 'jours' ? { jours: {} } : (c.action === 'journal' ? {} : undefined)) : undefined));
  h.$('#ex-socle').value = B; h.$('#ex-socle').dispatchEvent(new h.w.Event('change', { bubbles: true }));
  await h.avancer(20);
  await creerPdf(h);
  assert.match(r(h, 'pdf'), /\d/);
  // Rien à partager encore : rien.
  const b = h.w.document.createElement('button'); b.dataset.action = 'exPartager'; b.dataset.quoi = 'csv'; h.w.document.body.appendChild(b);
  await h.cliquer(b);
});

test('carnet : beaucoup d\'alertes (plusieurs pages), journal illisible, socle muet, autre erreur ; anglais', async () => {
  const beaucoup = await pageExports({ journal: () => journal(80) });
  await creerPdf(beaucoup);
  assert.match(r(beaucoup, 'pdf'), /\d/);
  const illisible = await pageExports({ repondre: (id, c) => (c.action === 'journal' ? { ok: false, erreur: 'journal indisponible' } : undefined) });
  await creerPdf(illisible);
  assert.match(r(illisible, 'pdf'), /\d/);
  // Un vieux socle : une seule page de résumés.
  const vieux = await pageExports({ sansPages: true });
  await creerPdf(vieux);
  const muet = await pageExports({ repondre: (id, c) => (c.action === 'jours' ? null : undefined) });
  await muet.cliquer('#reglages [data-action="exPdf"]');
  await muet.avancer(16000);
  assert.match(r(muet, 'pdf'), /ne répond pas/);
  const erreur = await pageExports({ repondre: (id, c) => (c.action === 'jours' ? { ok: false, erreur: 'action inconnue' } : undefined) });
  await erreur.cliquer('#reglages [data-action="exPdf"]');
  await erreur.avancer(50);
  assert.match(r(erreur, 'pdf'), /Export interrompu : action inconnue/);
  for (const mois of ['0', '1']) {
    const en = await pageExports({ langue: 'en' });
    await en.cliquer(`#reglages [data-action="exMois"][data-mois="${mois}"]`);
    await en.avancer(20);
    await creerPdf(en);
    assert.match(r(en, 'pdf'), /\d/);
  }
  // Petites valeurs de consommation, températures resserrées, zones sans consignes.
  const petit = await pageExports({ zones: [zone(0, { jour: undefined, nuit: undefined }), zone(1)], jours: () => [{ date: '2026-11-19', zones: [{ min: 30, max: 30.5, moyenne: 30.2, kWh: 0.01 }, { kWh: 0.02 }] }, { date: '2026-11-18', zones: [{ min: 30, max: 31, moyenne: 30.4, kWh: 0.3 }, null] }] });
  await creerPdf(petit);
  const moyen = await pageExports({ jours: () => [{ date: '2026-11-19', zones: [{ kWh: 0.5 }, { kWh: 0.3 }] }] });
  await creerPdf(moyen);
  // Aucun socle.
  const aucun = await pageExports({ socles: [], enLigne: false });
  assert.equal(r(aucun, 'pdf'), 'Aucun socle enregistré.');
});

test('mesures sur 30 jours depuis le socle (et l\'historique noté par l\'application), sur un an en résumés', async () => {
  const fichiers = [];
  const h = await pageExports({ avant: w => { w.HTMLAnchorElement.prototype.click = function () { fichiers.push(this.download); }; } });
  await h.cliquer('#reglages [data-action="exCsv"]');
  await h.avancer(100);
  await h.jusqua(() => !!h.$('#reglages [data-action="exPartager"][data-quoi="csv"]'));
  await h.cliquer('#reglages [data-action="exPartager"][data-quoi="csv"]');
  assert.match(fichiers[0], /^mesures-pythons-royal-n-1-30j\.csv$/);
  await h.cliquer('#reglages [data-action="exPeriode"][data-periode="365"]');
  await h.cliquer('#reglages [data-action="exPeriode"][data-periode="365"]');
  await h.avancer(20);
  await h.cliquer('#reglages [data-action="exCsv"]');
  await h.jusqua(() => !!h.$('#reglages [data-action="exPartager"][data-quoi="csv"]'));
  await h.cliquer('#reglages [data-action="exPartager"][data-quoi="csv"]');
  assert.match(fichiers[1], /-1an\.csv$/);
  // Aucune mesure ; un an sans résumés ; socle muet.
  const vide = await pageExports({ historique: () => ({ points: [] }) });
  await vide.cliquer('#reglages [data-action="exCsv"]');
  await vide.avancer(100);
  assert.match(r(vide, 'csv'), /Aucune mesure/);
  const sansJours = await pageExports({ jours: () => [] });
  await sansJours.cliquer('#reglages [data-action="exPeriode"][data-periode="365"]');
  await sansJours.avancer(20);
  await sansJours.cliquer('#reglages [data-action="exCsv"]');
  await sansJours.avancer(100);
  assert.match(r(sansJours, 'csv'), /Aucune mesure/);
  const muet = await pageExports({ socles: [{ id: A, jeton: CODE, nom: '★' }], historique: () => null });
  await muet.cliquer('#reglages [data-action="exCsv"]');
  const encore = muet.w.document.createElement('button'); encore.dataset.action = 'exCsv'; muet.w.document.body.appendChild(encore);
  await muet.cliquer(encore);                                     // déjà en cours : rien de plus
  assert.equal(muet.commandes('historique').length, 1);
  await muet.avancer(16000);
  assert.match(r(muet, 'csv'), /ne répond pas/);
});

test('mesures depuis le serveur Terrariums (un an d\'historique), réponse sans points ; carnet par e-mail', async () => {
  let carnet = { actif: false, email: 'noe@exemple.fr', socles: [A], noms: {} };
  const serveur = { socles: [A], routes: {
    'GET /api/moi/carnet': () => ({ corps: carnet }),
    'POST /api/moi/carnet': req => {
      if (req.corps.actif === undefined) { carnet = { ...carnet, noms: req.corps.noms }; return { corps: carnet }; }
      carnet = { ...carnet, actif: req.corps.actif, prochain: '2026-12-01', envoye: req.corps.actif ? '2026-11-01' : null };
      return { corps: carnet };
    } } };
  const conf = { ...CONFIG_COMPTE, serveur: { ...CONFIG_COMPTE.serveur, carnet: true } };
  const h = await pageExports({ adresse: 'https://app.exemple.fr/', conf, serveur, avant: (w, x) => {
    x.routesMotifs.push([/^GET \/api\/socles\/[^/]+\/historique$/, req => ({ corps: req.recherche.get('depuis') > 1790000000 ? {} : { points: [[Math.floor(DEBUT / 1000) - 600, 2950, 3200, 2400, 2600]] } })]);
  } });
  await h.avancer(100);
  assert.equal(h.$('#reglages [data-r="mail"]').hidden, false);
  await h.cliquer('#reglages [data-action="exPeriode"][data-periode="365"]');
  await h.avancer(20);
  await h.cliquer('#reglages [data-action="exCsv"]');
  await h.jusqua(() => !!h.$('#reglages [data-action="exPartager"][data-quoi="csv"]'));
  assert.ok(h.requetes.some(q => /historique$/.test(q.chemin) && !/colonnes=toutes/.test(q.recherche)));
  // Activer le carnet par e-mail : le premier part tout de suite ; puis l'arrêter.
  const c = h.$('#ex-mail');
  c.checked = true; c.dispatchEvent(new h.w.Event('change', { bubbles: true }));
  await h.avancer(50);
  assert.match(h.messages.at(-1).texte, /noe@exemple\.fr/);
  assert.match(r(h, 'mail-etat'), /1er décembre/);
  c.checked = false; c.dispatchEvent(new h.w.Event('change', { bubbles: true }));
  await h.avancer(50);
  assert.equal(h.messages.at(-1).texte, 'Carnet par e-mail arrêté.');
  // Activé sans envoi immédiat, ou en attente du 1er ; erreurs du serveur ; en anglais.
  for (const reponse of [{ actif: true, email: 'e', socles: [A], nonEnvoye: true }, { actif: true, email: 'e', socles: [A], prochain: '2026-12-02' }, new Error('Failed to fetch')]) {
    h.routes['POST /api/moi/carnet'] = () => (reponse instanceof Error ? reponse : { corps: reponse });
    c.checked = true; c.dispatchEvent(new h.w.Event('change', { bubbles: true }));
    await h.avancer(50);
  }
  assert.match(r(h, 'mail-etat'), /Failed to fetch/);
});

test('carnet par e-mail : compte sans adresse, sans socle, état illisible, noms à renvoyer', async () => {
  const conf = { ...CONFIG_COMPTE, serveur: { ...CONFIG_COMPTE.serveur, carnet: true } };
  const avec = async (etat, routes = {}) => {
    const h = await pageExports({ adresse: 'https://app.exemple.fr/', conf, serveur: { routes: { 'GET /api/moi/carnet': () => (etat instanceof Error ? etat : { corps: etat }), ...routes } } });
    await h.avancer(100);
    return h;
  };
  assert.match(r(await avec({ actif: false, socles: [A] }), 'mail-etat'), /n'/);
  assert.match(r(await avec({ actif: false, email: 'e', socles: [] }), 'mail-etat'), /n'/);
  assert.match(r(await avec(new Error('Failed to fetch')), 'mail-etat'), /Failed to fetch/);
  // Actif, mais un socle a changé de nom depuis : les noms repartent (la réponse en erreur est ignorée).
  const k = await avec({ actif: true, email: 'e', socles: [A], noms: { [A]: 'Ancien nom' }, prochain: '2026-12-01' }, { 'POST /api/moi/carnet': () => ({ statut: 500, corps: {} }) });
  assert.ok(k.requetes.some(q => q.methode === 'POST' && q.chemin === '/api/moi/carnet'));
  const ok = await avec({ actif: true, email: 'e', socles: [A, B], noms: { [A]: 'Ancien' }, prochain: '2026-12-15' });
  assert.ok(ok.requetes.some(q => q.methode === 'POST' && q.chemin === '/api/moi/carnet'));
  const sansListe = await avec({ actif: true, email: 'e' });             // actif, sans dire pour quels socles : rien à renvoyer
  assert.ok(!sansListe.requetes.some(q => q.methode === 'POST' && q.chemin === '/api/moi/carnet'));
  const pareil = await avec({ actif: true, email: 'e', socles: [A, B], noms: { [A]: 'Pythons' } });
  assert.ok(!pareil.requetes.some(q => q.methode === 'POST' && q.chemin === '/api/moi/carnet'));
  const en = await pageExports({ adresse: 'https://app.exemple.fr/', langue: 'en', conf, serveur: { routes: { 'GET /api/moi/carnet': () => ({ corps: { actif: true, email: 'e', socles: [A], prochain: '2026-12-01' } }) } } });
  await en.avancer(100);
  assert.match(r(en, 'mail-etat'), /December/);
});

test('recoins : socle sans nom, résumés dans le désordre, gros compteurs, aujourd\'hui partiel, mesures vides, anglais', async () => {
  const h = await pageExports({ socles: [{ id: A, jeton: CODE }, { id: B, jeton: CODE, nom: 'Py\tthons' }],
    jours: () => [{ date: '2026-11-18', zones: [{ min: 20, max: 34, moyenne: 27, heures: 20, kWh: 3.4 }, { kWh: 1 }] }, { date: '2026-11-19', zones: [{ min: 21, max: 33, moyenne: 27, kWh: 2.9 }, null] }, { date: '2026-11-17', zones: [{ min: 22, max: 32, moyenne: 27, kWh: 2.5 }, { kWh: 0.5 }] }],
    journal: () => '2026-11-19 10:00:00 | [DEFAUT z1] DEFAUT : CAPTEUR DE TEMPERATURE INJOIGNABLE SUR LE BUS DEPUIS LE DEMARRAGE DU SOCLE APRES UNE LONGUE COUPURE DE COURANT',
    aujourdhui: [{ kWh: 0.2 }, { heures: 1 }],
    historique: c => ({ points: c.decalage ? undefined : [[Math.floor(DEBUT / 1000) - 600, null, 3200, 2400, null]], decalage: c.decalage }),
    repondre: (id, c) => (c.action === 'jours' ? undefined : undefined) });
  await creerPdf(h);
  assert.match(r(h, 'pdf'), /\d/);
  await h.cliquer('#reglages [data-action="exCsv"]');
  await h.jusqua(() => !!h.$('#reglages [data-action="exPartager"][data-quoi="csv"]'));
  await h.cliquer('#reglages [data-action="exPeriode"][data-periode="365"]');
  await h.avancer(20);
  await h.cliquer('#reglages [data-action="exCsv"]');
  await h.cliquer('#reglages [data-action="exCsv"]');               // déjà en cours : rien
  await h.jusqua(() => !!h.$('#reglages [data-action="exPartager"][data-quoi="csv"]'));
  // Le second socle, au nom avec une tabulation, muet pour ses mesures.
  h.$('#ex-socle').value = B; h.$('#ex-socle').dispatchEvent(new h.w.Event('change', { bubbles: true }));
  await h.avancer(20);
  h.repondre((id, c) => (id === B && c.action !== 'jours' && c.action !== 'journal' ? null : undefined));
  h.repondre((id, c) => (id === B && c.action === 'jours' ? {} : undefined));       // une réponse sans résumés
  await creerPdf(h);
  await h.cliquer('#reglages [data-action="exPeriode"][data-periode="30"]');
  await h.avancer(20);
  await h.cliquer('#reglages [data-action="exCsv"]');
  await h.avancer(16000);
  assert.match(r(h, 'csv'), /ne répond pas/);
  // Le socle sans nom, muet : nommé par son identifiant, pour le PDF comme pour les mesures.
  const anonyme = await pageExports({ socles: [{ id: A, jeton: CODE }], repondre: (id, c) => (['jours', 'historique'].includes(c.action) ? null : undefined) });
  await anonyme.cliquer('#reglages [data-action="exPdf"]');
  await anonyme.avancer(16000);
  assert.match(r(anonyme, 'pdf'), new RegExp(A));
  await anonyme.cliquer('#reglages [data-action="exCsv"]');
  await anonyme.avancer(16000);
  assert.match(r(anonyme, 'csv'), new RegExp(A));
  // Un PDF déjà en route : un second clic ne relance rien.
  const k = await pageExports({ repondre: (id, c) => (c.action === 'jours' ? null : undefined) });
  await k.cliquer('#reglages [data-action="exPdf"]');
  const b = k.w.document.createElement('button'); b.dataset.action = 'exPdf'; k.w.document.body.appendChild(b);
  await k.cliquer(b);
  await k.avancer(16000);
  // En anglais : le nombre de lignes à l'anglaise.
  const en = await pageExports({ langue: 'en' });
  await en.cliquer('#reglages [data-action="exCsv"]');
  await en.jusqua(() => !!en.$('#reglages [data-action="exPartager"][data-quoi="csv"]'));
  assert.match(r(en, 'csv'), /\d/);
});

test('carnet par e-mail : bascule pendant un envoi, état sans liste de socles, noms renvoyés avec succès', async () => {
  const conf = { ...CONFIG_COMPTE, serveur: { ...CONFIG_COMPTE.serveur, carnet: true } };
  // Coupé, et le serveur ne dit pas pour quels socles : rien à activer.
  const coupe = await pageExports({ adresse: 'https://app.exemple.fr/', conf, serveur: { routes: { 'GET /api/moi/carnet': () => ({ corps: { actif: false, email: 'e' } }) } } });
  await coupe.avancer(100);
  assert.equal(coupe.$('#ex-mail').disabled, true);
  let attente = null;
  const h = await pageExports({ adresse: 'https://app.exemple.fr/', conf, serveur: { routes: {
    'GET /api/moi/carnet': () => ({ corps: { actif: true, email: 'e', socles: ['terraABC123'], noms: { terraABC123: 'Ancien' } } }),
    'POST /api/moi/carnet': req => (req.corps.actif === undefined ? { corps: { actif: true, email: 'e', socles: ['terraABC123'], noms: req.corps.noms } } : new Promise(r => { attente = r; }))
  } } });
  await h.avancer(100);
  assert.ok(h.requetes.some(q => q.methode === 'POST' && q.chemin === '/api/moi/carnet' && q.corps.noms));   // le nouveau nom est reparti
  const c = h.$('#ex-mail');
  c.checked = false; c.dispatchEvent(new h.w.Event('change', { bubbles: true }));
  await h.avancer(10);
  c.checked = true; c.dispatchEvent(new h.w.Event('change', { bubbles: true }));      // une bascule à la fois
  await h.avancer(10);
  attente({ corps: { actif: false, email: 'e', socles: [] } });
  await h.avancer(50);
  assert.equal(h.messages.at(-1).texte, 'Carnet par e-mail arrêté.');
});
