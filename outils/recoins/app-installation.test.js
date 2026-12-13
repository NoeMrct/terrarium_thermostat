'use strict';
/* L'assistant d'installation d'un socle : référence saisie (identifiant
   libre, déjà connu, invalide), Wi-Fi suivi (socle vu sans l'heure, code
   vérifié ou refusé pour une autre raison, sondes en échec, téléphone hors
   ligne, échec après les délais, reprise après relance, avec un compte),
   réglages de départ (noms coupés à 17 octets, consignes illisibles,
   horaires fixes ou au soleil, position manquante, animal choisi), fin
   (terrarium de l'espèce, courbe des premières minutes, alertes, voir le
   socle) ; le scanner d'étiquettes.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, serveurFactice, zone, CONFIG_BROKER, CONFIG_COMPTE } = require('./harnais');

const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const T = Math.floor(Date.parse('2026-11-20T10:00:00Z') / 1000);

// Une application sans socle (ou o.socles), un socle simulé derrière le broker :
// h.socle.etat / globaux / historique : ses réponses (fonction, objet, null : muet).
async function assistant(o = {}) {
  const conf = o.conf || { broker: CONFIG_BROKER, socles: o.socles || [] };
  const h = creerApp({ adresse: o.adresse, stockage: { 'terrarium.config.v1': conf, ...(o.stockage || {}) }, idb: o.idb, avant: (w, x) => {
    if (o.compte) serveurFactice(x, o.serveur || {});
    if (o.avant) o.avant(w, x);
  } });
  await h.avancer(10);
  // Les réglages généraux du socle : il applique ce qu'on lui envoie et rend le tout.
  h.glob = { soleilActif: false, ...(o.glob || {}) };
  h.fusion = c => { const p = { ...c }; for (const k of ['req', 'action', 'jeton']) delete p[k]; return Object.assign(h.glob, p); };
  h.socle = { etat: { zones: [zone(0), zone(1)], uptime: 5 }, globaux: h.fusion, zone: {}, historique: { points: [] }, ...(o.socle || {}) };
  h.repondre((id, c) => {
    const r = h.socle[c.action];
    const v = typeof r === 'function' ? r(c) : r;
    if (v === undefined || v === null || typeof v.then === 'function') return v;     // une promesse : la réponse viendra plus tard
    return JSON.parse(JSON.stringify(v));
  });
  return h;
}
const vue = h => h.doc.body.dataset.vue;
const pas = h => { const el = h.$$('#vue-installation .inst-pas').find(x => !x.hidden); return el && el.dataset.pas; };
async function saisirReference(h, id, code = CODE) {
  h.$('#a-id').value = id; h.$('#a-jeton').value = code;
  h.$('#form-socle').dispatchEvent(new h.w.Event('submit', { bubbles: true, cancelable: true }));
  await h.avancer(20);
}
const suivi = (h, cle) => h.$(`#inst-suivi [data-suivi="${cle}"]`);
async function valider(h) { h.$('#vue-installation form[data-form="instReglages"]').dispatchEvent(new h.w.Event('submit', { bubbles: true, cancelable: true })); await h.avancer(50); }

test('parcours : identifiant libre, socle vu sans l\'heure, code refusé pour une autre raison, réglages (noms longs, soleil), fin, voir le socle', async () => {
  const h = await assistant({ socle: { etat: null, globaux: { ok: false, erreur: 'zone verrouillée' } } });
  h.App.nouveauSocle();
  await h.avancer(20);
  assert.equal(vue(h), 'installation');
  assert.equal(pas(h), 'reference');                  // pas de scanner dans ce navigateur
  for (const [id, code] of [['', CODE], ['socle/salon', CODE], ['socle-salon', 'COURT']]) await saisirReference(h, id, code);
  assert.equal(h.messages.length, 3);
  await saisirReference(h, 'socle-salon');
  assert.equal(pas(h), 'reseau');
  assert.equal(h.texte('#inst-ap'), 'terrarium-config-socle-salon');
  // Le socle ne répond pas encore : la sonde réessaiera.
  h.socle.etat = { ok: false, erreur: 'occupé' };
  await h.avancer(4100);
  assert.ok(suivi(h, 'wifi').classList.contains('en-cours'));
  // Il arrive, sans l'heure : vu, code passé (refus pour une autre raison), l'heure attendue.
  h.socle.etat = { zones: [zone(0, { nom: '' }), zone(1)], uptime: 5 };
  h.bus.publier('terrarium/socle-salon/statut', 'en ligne', { retain: true });
  h.bus.publier('terrarium/socle-salon/zone1/etat', JSON.stringify(zone(0, { nom: '' })));
  await h.avancer(50);
  assert.ok(suivi(h, 'wifi').classList.contains('fait'));
  assert.ok(suivi(h, 'code').classList.contains('fait'));
  assert.equal(h.$('#inst-wifi-suite').hidden, false);
  await h.avancer(4100);                              // vu, vérifié, pas d'heure : l'état encore relu
  await h.avancer(61000);                             // plus d'une minute : on continue sans l'heure
  assert.ok(suivi(h, 'heure').classList.contains('passe'));
  assert.match(h.texte('#inst-suivi'), /pas encore : le socle continue sans/);
  // Réglages de départ (les réglages généraux jamais lus : refusés), la zone 1 sans nom.
  h.bus.publier('terrarium/socle-salon/zone2/etat', JSON.stringify(zone(1)));
  h.App.instPas('reglages');
  await h.avancer(50);
  assert.equal(pas(h), 'reglages');
  assert.equal(h.$('#a-nom').value, '');              // le nom par défaut (l'identifiant) ne se recopie pas
  assert.equal(h.$('#o-z0').value, 'Zone 1');
  assert.match(h.texte('#inst-securite'), /40,0°/);   // sans maximum connu : 40
  assert.match(h.texte('#inst-horaires-resume'), /08:00.*20:00.*45/);
  // Noms trop longs (coupés à 17 octets sans casser un caractère), une consigne illisible, puis juste.
  h.$('#o-z0').value = 'Coin é€ 🦎🦎 très long';       // 1, 2, 3 et 4 octets par caractère
  h.$('#o-z1').value = 'Zone 2';
  h.$('#o-j0').value = 'chaud';
  await valider(h);
  assert.ok(h.aDit('Consigne invalide : « chaud »'));
  h.$('#o-j0').value = '31,5'; h.$('#o-n1').value = '';
  h.$('#a-nom').value = 'Salon';
  // Au soleil : sans position, refusé ; avec, envoyé.
  await h.cliquer('#vue-installation [data-action="instHoraires"][data-mode="soleil"]');
  assert.equal(h.$('#inst-position').hidden, false);
  await valider(h);
  assert.ok(h.aDit('Pour suivre le soleil, donne la latitude et la longitude.'));
  assert.equal(pas(h), 'reglages');
  h.$('#o-lat').value = '48,3'; h.$('#o-lon').value = '4,1';
  h.socle.globaux = h.fusion;
  h.socle.historique = { ok: false, erreur: 'occupé' };
  h.socle.etat = { ok: false, erreur: 'occupé' };
  await valider(h);
  assert.equal(pas(h), 'fin');
  const z0 = h.commandes('zone').find(c => c.z === 0);
  assert.equal(z0.nom, 'Coin é€ 🦎');                 // 15 octets : le lézard suivant n'y tient plus
  assert.equal(z0.jour, 31.5);
  assert.deepEqual(h.commandes('globaux').at(-1).soleilActif, true);
  assert.match(h.texte('#inst-resume'), /soleil|rythme/);
  assert.equal(JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).socles[0].nom, 'Salon');
  // Fin : voir le socle.
  await h.cliquer('#vue-installation [data-action="instVoir"]');
  assert.equal(vue(h), 'socle');
});

test('parcours : horaires fixes (le soleil coupé), courbe des premières minutes, alertes, retours en arrière, plus tard', async () => {
  const h = await assistant({ glob: { soleilActif: true, latitude: 48.25, longitude: 4 }, avant: w => { w.Notification.permission = 'default'; } });
  h.App.nouveauSocle();
  await saisirReference(h, 'terraABC123');
  await socleEnLigne(h, { proto: 3, zones: [zone(0, { debutJour: 450, debutNuit: 1230, rampe: 30, max: 38 })] });
  await h.avancer(50);
  h.socle.etat = { zones: [zone(0, { debutJour: 450, debutNuit: 1230, rampe: 30, max: 38 }), zone(1)], uptime: 5, heure: '2026-11-20 11:00' };
  await h.avancer(4100);
  assert.equal(h.$('#inst-wifi-suite').hidden, false);
  // Les points vus pendant l'attente : la zone 1 seule d'abord.
  for (let i = 0; i < 3; i++) { await h.avancer(11000); await h.publier('terrarium/terraABC123/zone1/etat', zone(0, { temp: 25 + i / 10 })); }
  await h.cliquer('#vue-installation [data-action="instPas"][data-pas="reglages"]');
  await h.avancer(20);
  assert.match(h.texte('#inst-horaires-resume'), /soleil/);           // le socle suit le soleil
  assert.deepEqual([h.$('#o-lat').value, h.$('#o-lon').value], ['48,3', '4']);
  // Horaires fixes : le soleil, actif sur le socle, est coupé.
  await h.cliquer('#vue-installation [data-action="instHoraires"][data-mode="fixe"]');
  assert.match(h.texte('#inst-horaires-resume'), /07:30.*20:30.*30/);
  h.socle.historique = { points: [[T - 1200, 2500, 3000, 2400, 2600], [T - 600, 2500, 3000, 99999, 2600]] };
  await valider(h);
  assert.equal(pas(h), 'fin');
  assert.deepEqual(h.commandes('globaux').at(-1).soleilActif, false);
  assert.ok(h.$('#inst-courbe svg'));
  assert.match(h.texte('#inst-courbe'), /min/);
  assert.match(h.texte('#inst-resume'), /07:30/);
  // Les alertes : la permission du navigateur demandée.
  await h.cliquer('#vue-installation [data-action="instNotifs"]');
  await h.avancer(20);
  assert.match(h.texte('#inst-notifs-btn'), /\S/);
  // Retours en arrière : fin -> réglages -> Wi-Fi -> référence (remplie) -> quitter.
  for (const attendu of ['reglages', 'reseau', 'reference']) { await h.cliquer('#vue-installation [data-action="instRetour"]'); await h.avancer(20); assert.equal(pas(h), attendu); }
  assert.equal(h.$('#a-id').value, 'terraABC123');
  // Le même socle, le code corrigé : retour au Wi-Fi, code à revérifier.
  await saisirReference(h, 'terraABC123', 'ZYXWVUTSRQPONMLKJIHGFEDC');
  assert.equal(pas(h), 'reseau');
  await h.cliquer('#vue-installation [data-action="instPlusTard"]');
  assert.equal(vue(h), 'liste');
  assert.ok(h.aDit('Le socle reste dans ta liste'));
  await h.cliquer('#vue-installation [data-action="instRetour"]');     // plus d'assistant : la liste
  assert.equal(vue(h), 'liste');
});

test('réglages de départ : l\'animal choisi remplit ses températures et reste sur l\'appareil, « autre » ne touche à rien ; fin : le terrarium de l\'espèce, ses zones allumées', async () => {
  const h = await assistant();
  h.App.nouveauSocle();
  await saisirReference(h, 'terraABC123');
  await socleEnLigne(h, { zones: [zone(0, { jour: 30, nuit: 25 }), zone(1, { jour: 27, nuit: 23, chauffe: false, demande: 20 })] });
  await h.avancer(50);
  h.socle.etat = { zones: [zone(0, { jour: 30, nuit: 25 }), zone(1, { jour: 27, nuit: 23, chauffe: false, demande: 20 })], uptime: 5, heure: '2026-11-20 11:00' };
  await h.avancer(4100);
  await h.cliquer('#vue-installation [data-action="instPas"][data-pas="reglages"]');
  await h.avancer(20);
  const grille = () => ['#o-j0', '#o-n0', '#o-j1', '#o-n1'].map(c => h.$(c).value);
  const presse = () => h.$$('#inst-espece .puce[aria-pressed="true"]').map(b => b.dataset.espece);
  // À l'arrivée : aucune puce, les réglages du socle, le terrarium sans animal.
  assert.deepEqual(presse(), []);
  assert.deepEqual(grille(), ['30,0', '25,0', '27,0', '23,0']);
  assert.equal(h.$('#inst-espece .terrarium').dataset.espece, 'autre');
  // Une espèce : sa vignette, ses températures dans la grille (elles restent modifiables).
  await h.cliquer('#inst-espece .puce[data-espece="pogona"]');
  assert.deepEqual(presse(), ['pogona']);
  assert.equal(h.$('#inst-espece .terrarium').dataset.espece, 'pogona');
  assert.match(h.texte('#inst-espece .apercu-espece'), /^Pogona : 36,0° au point chaud/);
  assert.deepEqual(grille(), ['36,0', '22,0', '27,0', '20,0']);
  // « Autre animal » : aucune température proposée, la grille reste comme elle est.
  h.$('#o-j0').value = '35';
  await h.cliquer('#inst-espece .puce[data-espece="autre"]');
  assert.deepEqual(presse(), ['autre']);
  assert.match(h.texte('#inst-espece .apercu-espece'), /Choisis une espèce/);
  assert.deepEqual(grille(), ['35', '22,0', '27,0', '20,0']);
  await h.cliquer('#inst-espece .puce[data-espece="gecko-crete"]');
  await valider(h);
  assert.equal(pas(h), 'fin');
  assert.deepEqual(h.commandes('zone').map(c => [c.z, c.jour, c.nuit]), [[0, 26, 20], [1, 22, 18]]);
  assert.equal(JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).socles[0].espece, 'gecko-crete');
  // Fin : le terrarium de l'espèce, la zone qui chauffe allumée, celle qui attend atténuée.
  assert.equal(h.$('#inst-photo .terrarium').dataset.espece, 'gecko-crete');
  assert.deepEqual(h.$$('#inst-photo .halo').map(x => x.className), ['halo chauffe', 'halo attend']);
  // Sans rien choisir : aucune espèce n'est notée, la fin montre le terrarium sans animal.
  const sans = await assistant();
  sans.App.nouveauSocle();
  await saisirReference(sans, 'terraABC123');
  await socleEnLigne(sans);
  await sans.avancer(50);
  sans.socle.etat = { zones: [zone(0), zone(1)], uptime: 5, heure: '2026-11-20 11:00' };
  await sans.avancer(4100);
  await sans.cliquer('#vue-installation [data-action="instPas"][data-pas="reglages"]');
  await sans.avancer(20);
  await valider(sans);
  assert.equal(pas(sans), 'fin');
  assert.equal(JSON.parse(sans.w.localStorage.getItem('terrarium.config.v1')).socles[0].espece, undefined);
  assert.equal(sans.$('#inst-photo .terrarium').dataset.espece, 'autre');
});

test('Wi-Fi : code refusé (puis après « plus tard »), téléphone hors ligne, échec après les délais, reprise après relance', async () => {
  const h = await assistant({ socle: { globaux: { ok: false, erreur: 'jeton invalide' } } });
  h.App.instPas('reseau');                            // aucun assistant en cours : rien
  assert.equal(vue(h), 'liste');
  h.App.nouveauSocle();
  await saisirReference(h, 'terraABC123');
  await socleEnLigne(h, { proto: 3 });
  await h.avancer(50);
  assert.equal(pas(h), 'reference');
  assert.ok(h.aDit('Code refusé par le socle'));
  assert.equal(h.$('#a-id').value, 'terraABC123');
  assert.deepEqual(JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).socles, []);
  // Le code refusé arrive après « plus tard » : l'assistant revient, rempli.
  let refus;
  h.socle.globaux = () => new Promise(r => { refus = r; });
  await saisirReference(h, 'terraABC123');
  await h.avancer(4100);
  await h.cliquer('#vue-installation [data-action="instPlusTard"]');
  refus({ ok: false, erreur: 'jeton invalide' });
  await h.avancer(50);
  assert.equal(vue(h), 'installation');
  assert.equal(pas(h), 'reference');
  // Téléphone hors ligne : la sonde attend, le bandeau le dit ; puis l'échec après les délais.
  const k = await assistant({ socle: { etat: null } });
  k.App._delaisInstallation(30000, 10000);
  k.App.nouveauSocle();
  await saisirReference(k, 'terraABC123');
  k.App.instPas('reglages');                          // pas encore prêt : on reste au Wi-Fi
  assert.equal(pas(k), 'reseau');
  k.clients.at(-1).couper();
  await k.avancer(4100);
  assert.equal(k.$('#inst-sans-lien').hidden, false);
  k.clients.at(-1).connecter();
  await k.avancer(45000);
  assert.equal(pas(k), 'echec');
  assert.equal(k.$('#inst-p2').dataset.p, '75');
  await k.cliquer('#vue-installation [data-pas="echec"] [data-action="instPas"][data-pas="reseau"]');
  assert.equal(pas(k), 'reseau');
  // Reprise : une installation récente reprend au Wi-Fi ; une vieille, ou d'un socle inconnu, s'oublie.
  const socles = [{ id: 'terraABC123', jeton: CODE, nom: 'terraABC123' }];
  const reprise = await assistant({ socles, stockage: { 'terrarium.installation': { pas: 'echec', id: 'terraABC123', debut: Date.parse('2026-11-20T09:30:00Z') } } });
  assert.equal(pas(reprise), 'reseau');
  for (const r of [{ pas: 'reseau', id: 'terraABC123', debut: Date.parse('2026-11-20T08:00:00Z') }, { pas: 'reseau', id: 'terraINCONNU', debut: Date.parse('2026-11-20T09:30:00Z') }, 'illisible{']) {
    const vieux = await assistant({ socles, stockage: { 'terrarium.installation': typeof r === 'string' ? r : JSON.stringify(r) } });
    assert.equal(vue(vieux), 'liste');
    assert.equal(vieux.w.localStorage.getItem('terrarium.installation'), null);
  }
});

test('avec un compte : rattachement (code vérifié, refusé), réglages sans changement, alertes du compte ; installation non gardée (stockage refusé)', async () => {
  let statut = 200;
  const h = await assistant({ compte: true, adresse: 'https://app.exemple.fr/', conf: { ...CONFIG_COMPTE, socles: [] },
    serveur: { routes: { 'POST /api/socles/revendiquer': () => (statut === 200 ? { corps: { ok: true, socles: ['terraABC123'] } } : { statut, corps: { erreur: 'refusé' } }) } },
    socle: { etat: { ok: false, erreur: 'occupé' } } });
  h.App.nouveauSocle();
  await saisirReference(h, 'terraABC123');
  await h.avancer(50);
  assert.ok(suivi(h, 'code').classList.contains('fait'));
  h.socle.etat = { zones: [zone(0), zone(1)], uptime: 5, heure: '2026-11-20 11:00' };
  await socleEnLigne(h, { proto: 3 });
  await h.avancer(4100);
  h.App.instPas('reglages');
  await h.avancer(20);
  await valider(h);                                   // rien de changé : aucune commande
  assert.equal(pas(h), 'fin');
  assert.deepEqual(h.commandes('zone'), []);
  assert.match(h.texte('#inst-notifs-btn'), /\S/);
  // Le serveur refuse le code (403) : retour à la référence.
  statut = 403;
  const k = await assistant({ compte: true, adresse: 'https://app.exemple.fr/', conf: { ...CONFIG_COMPTE, socles: [] },
    serveur: { routes: { 'POST /api/socles/revendiquer': () => ({ statut: 403, corps: { erreur: 'code refusé' } }) } } });
  k.stockageRefuse(['setItem'], ['terrarium.installation']);
  k.App.nouveauSocle();
  await saisirReference(k, 'terraABC123');
  await k.avancer(50);
  assert.equal(pas(k), 'reference');
  assert.ok(k.aDit('Code refusé par le socle'));
});

test('scanner : étiquette lue dans l\'assistant, hors de l\'assistant, sans broker ; QR étranger, rien en 30 s, caméra refusée, fermé ; socle déjà connu', async () => {
  const camera = w => {
    w.HTMLMediaElement.prototype.play = async function () {};
    w.navigator.mediaDevices = { getUserMedia: async () => { if (w.refusCamera) throw new Error('permission refusée'); return { getTracks: () => [{ stop: () => { w.arrets = (w.arrets || 0) + 1; } }] }; } };
    w.BarcodeDetector = class { detect() { const c = w.codes.shift(); return c instanceof Error ? Promise.reject(c) : Promise.resolve(c || []); } };
    w.codes = [];
  };
  const h = await assistant({ avant: camera });
  h.App.nouveauSocle();
  await h.avancer(20);
  assert.equal(pas(h), 'scan');
  h.w.codes.push(new Error('flou'), [], [{ rawValue: `terrarium:terraABC123:${CODE}` }]);
  await h.cliquer('#vue-installation [data-pas="scan"] [data-action="scanner"]');
  await h.avancer(100);
  assert.ok(h.aDit('Étiquette lue.'));
  assert.equal(pas(h), 'reseau');
  assert.ok(h.w.arrets >= 1);
  // Hors de l'assistant : l'ajout s'ouvre, l'étiquette confirmée.
  const k = await assistant({ avant: camera });
  k.w.codes.push([{ rawValue: `http://localhost:8080/#a/terraDEF456/${CODE}` }]);
  await k.App.scanner();
  await k.avancer(100);
  assert.equal(pas(k), 'reference');
  assert.equal(k.$('#a-id').value, 'terraDEF456');
  // Un QR étranger ; rien pendant 30 s ; la caméra refusée ; fermé à la main ; le dialogue fermé.
  k.w.codes.push([{ rawValue: 'https://exemple.fr/' }]);
  await k.App.scanner();
  await k.avancer(50);
  assert.ok(k.aDit('QR non reconnu.'));
  const p = k.App.scanner();
  await k.avancer(31000);
  await p;
  assert.ok(k.aDit('Aucun QR détecté.'));
  k.w.refusCamera = true;
  await k.App.scanner();
  assert.ok(k.aDit('permission refusée'));
  k.w.refusCamera = false;
  k.App.scanner();
  await k.avancer(20);
  await k.cliquer('#scan [data-action="fermerScan"]');
  await k.avancer(50);                                // la boucle de lecture s'arrête d'elle-même
  assert.equal(k.$('#scan').open, false);
  // Un code sans texte lisible.
  k.w.codes.push([{}]);
  await k.App.scanner();
  await k.avancer(50);
  assert.ok(k.aDit('QR non reconnu.'));
  // Sans broker (l'accueil) : l'étiquette attend la connexion.
  const sans = await assistant({ conf: { broker: null, socles: [] }, avant: camera });
  sans.w.codes.push([{ rawValue: `terrarium:terraABC123:${CODE}` }]);
  await sans.App.scanner();
  await sans.avancer(50);
  assert.equal(vue(sans), 'broker');
  // Un socle déjà dans la liste : ouvert plutôt qu'ajouté.
  const connu = await assistant({ socles: [{ id: 'terraABC123', jeton: CODE, nom: 'Pythons' }] });
  connu.App.nouveauSocle({ id: 'terraABC123', jeton: CODE });
  await connu.avancer(20);
  assert.equal(vue(connu), 'socle');
  // L'écran d'installation montré sans assistant en cours : rien à dessiner ; « voir » mène à la liste.
  connu.App.montrer('installation');
  await connu.avancer(20);
  connu.App.instVoir();
  assert.equal(vue(connu), 'liste');
  assert.deepEqual(connu.erreursConsole, []);
  // Le scanner possible : du scan, « retour » revient au scan ; du scan, il quitte.
  const retour = await assistant({ avant: camera });
  retour.App.nouveauSocle();
  await retour.avancer(20);
  await retour.cliquer('#vue-installation [data-pas="scan"] [data-action="instPas"][data-pas="reference"]');
  assert.equal(pas(retour), 'reference');
  retour.App.instPas('reglages');                     // pas encore de socle : la référence d'abord
  assert.equal(pas(retour), 'reference');
  await retour.cliquer('#vue-installation [data-action="instRetour"]');
  assert.equal(pas(retour), 'scan');
  await retour.cliquer('#vue-installation [data-action="instRetour"]');
  assert.equal(vue(retour), 'liste');
});

test('reprise aux réglages (socle nommé, pas encore revu), zone 2 arrivée après coup, courbe plate ; compte sans socle en ligne jusqu\'à la fin ; réglages non envoyés', async () => {
  const socles = [{ id: 'terraABC123', jeton: CODE, nom: 'Salon' }];
  const h = await assistant({ socles, stockage: { 'terrarium.installation': { pas: 'reglages', id: 'terraABC123', debut: Date.parse('2026-11-20T09:50:00Z') } } });
  assert.equal(pas(h), 'reglages');
  assert.equal(h.$('#a-nom').value, 'Salon');
  assert.ok(h.$('#o-z1'));                            // deux zones par défaut, sans rien de connu
  assert.match(h.texte('#inst-horaires-resume'), /08:00.*20:00.*45/);
  // Le socle revient avec sa zone 1 seulement ; on repeint ; puis sa zone 2 arrive.
  await socleEnLigne(h, { proto: 3, zones: [zone(0, { nom: 'Point chaud', temp: 30, consigne: 30 })] });
  await h.cliquer('#vue-installation [data-action="instRetour"]');
  h.socle.etat = { zones: [zone(0, { nom: 'Point chaud', temp: 30, consigne: 30 })], uptime: 5, heure: '2026-11-20 11:00' };
  await h.avancer(4100);
  h.App.instPas('reglages');
  await h.avancer(20);
  assert.equal(h.$('#o-z1'), null);
  await h.publier('terrarium/terraABC123/zone2/etat', zone(1, { nom: 'Coin frais', temp: 99999 }));      // sonde hors bornes
  await h.avancer(11000);
  await h.publier('terrarium/terraABC123/zone2/etat', zone(1, { nom: 'Coin frais', temp: null }));       // pas encore de mesure
  h.$('#o-j0').value = '31';
  // Une courbe plate (moins de 4° d'écart), la zone 2 sans une mesure.
  h.socle.historique = { points: [[T - 600, 3000, 3000, null, 2600], [T - 300, 3010, 3000, null, 2600]] };
  await valider(h);
  assert.equal(pas(h), 'fin');
  assert.ok(h.$('#inst-courbe svg'));
  assert.match(h.texte('#inst-courbe'), /Point chaud/);
  // La fin quittée avant la réponse de l'historique : rien n'est repeint après coup.
  h.socle.historique = () => new Promise(r => { h.lacher = r; });
  await h.cliquer('#vue-installation [data-action="instRetour"]');
  await valider(h);
  await h.cliquer('#vue-installation [data-action="instRetour"]');
  h.lacher({ points: [] });
  await h.avancer(20);
  assert.equal(pas(h), 'reglages');
  // Le socle refuse un réglage, puis ne répond plus : dit.
  h.socle.zone = { ok: false, erreur: 'consigne trop haute' };
  h.$('#o-j0').value = '33';
  await valider(h);
  assert.equal(h.messages.at(-1).texte, 'consigne trop haute');
  h.socle.zone = null;
  h.$('#o-j0').value = '32';
  await valider(h);
  await h.avancer(16000);
  assert.ok(h.aDit('Le socle ne répond pas : réglages non envoyés'));
  // Avec un compte : rattaché, jamais vu en ligne ; réglages et fin quand même, alertes du compte.
  const k = await assistant({ compte: true, adresse: 'https://app.exemple.fr/', conf: { ...CONFIG_COMPTE, socles: [], serveur: { ...CONFIG_COMPTE.serveur, push: true } },
    socle: { etat: null, historique: null }, avant: w => { w.Notification.permission = 'default'; } });
  k.App.nouveauSocle();
  await saisirReference(k, 'terraABC123');
  await k.avancer(50);
  k.App.instPas('reglages');
  await k.avancer(20);
  await valider(k);
  assert.equal(pas(k), 'fin');
  assert.match(k.texte('#inst-resume'), /08:00.*20:00/);
  await k.avancer(16000);                             // l'historique ne vient pas : la courbe attend
  k.socle.historique = {};
  await k.avancer(20000);                             // relu vingt secondes plus tard : une réponse sans points
  assert.match(k.texte('#inst-courbe'), /\S/);
  await k.cliquer('#vue-installation [data-action="instNotifs"]');
  await k.avancer(50);
  assert.ok(k.requetes.some(q => q.chemin === '/api/push/cle') || k.messages.length);
});
