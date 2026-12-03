'use strict';
/* Copier des réglages d'un socle à l'autre, ou depuis un fichier : aperçu
   (familles cochées, zone en défaut, lignes identiques fusionnées, position
   du soleil suivant le soleil), appliquer et annuler (réussis ou arrêtés),
   exporter chiffré, importer (chiffré, ancien format en clair, sauvegarde de
   la page locale, fichiers invalides, mot de passe faux).
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, zone, CONFIG_BROKER } = require('./harnais');

const A = 'terraABC123', B = 'terraDEF456';
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const ZA = { nom: 'Point chaud', consigneJour: 32, consigneNuit: 26, tempMax: 38, debutJour: 480, debutNuit: 1200, rampeMinutes: 30, deriveSeuil: 3, deriveMinutes: 15, chuteSecondes: 300 };
const ZB = { nom: '', consigneJour: 30, consigneNuit: 25, tempMax: 36, debutJour: 420, debutNuit: 1260, rampeMinutes: 30, deriveSeuil: 2, deriveMinutes: 15, chuteSecondes: 120 };
const SAUV = {
  [A]: { format: 'terrarium-sauvegarde', zones: [ZA, { ...ZA, nom: 'Coin frais', consigneJour: 28 }], globaux: { soleilActif: true, soleilDecalageMin: 15, latitude: 48.3, longitude: 4.1, rapportActif: true, rapportMinutes: 1200 } },
  [B]: { format: 'terrarium-sauvegarde', zones: [ZB, { ...ZB, consigneJour: 27, deriveSeuil: null }], globaux: { soleilActif: false, soleilDecalageMin: -10, rapportActif: false } }
};

async function pageTransfert(o = {}) {
  const socles = o.socles || [{ id: A, jeton: CODE, nom: 'Pythons' }, { id: B, jeton: CODE, nom: 'Boas' }];
  const h = creerApp({ stockage: { 'terrarium.config.v1': { broker: CONFIG_BROKER, socles } }, ...o.app });
  await h.avancer(10);
  for (const s of socles) await socleEnLigne(h, { id: s.id, zones: o.zones && o.zones[s.id] });
  const commandes = [];
  h.repondre((id, c) => {
    commandes.push({ id, ...c });
    if (o.repondre) { const r = o.repondre(id, c); if (r !== undefined) return r; }
    if (c.action === 'sauvegarde') return { sauvegarde: (o.sauv || SAUV)[id] };
    if (c.action === 'etat') return { zones: [] };
    return {};
  });
  h.App.reglagesApp('transfert');
  await h.avancer(100);
  h.commandesTr = commandes;
  return h;
}
const apercu = h => h.texte('#reglages [data-r="apercu"]');
const action = h => h.texte('#reglages [data-r="action"]');
async function choisir(h, sel, valeur) { h.$(sel).value = valeur; h.$(sel).dispatchEvent(new h.w.Event('change', { bubbles: true })); await h.avancer(50); }
async function cocher(h, cat, oui) { const c = h.$(`[data-tr-cat="${cat}"]`); c.checked = oui; c.dispatchEvent(new h.w.Event('change', { bubbles: true })); await h.avancer(50); }

test('aperçu : ce qui change, horaires fusionnés, familles cochées, rien à changer, même socle', async () => {
  const h = await pageTransfert();
  const t = apercu(h);
  assert.match(t, /Zone 1, jour\s*30,0°\s*32,0°/);
  assert.equal(t.match(/Début du jour/g).length, 1);          // une ligne pour les deux zones
  assert.match(t, /Début du jour\s*07:00\s*08:00/);
  assert.doesNotMatch(t, /Rapport/);
  await cocher(h, 'alertes', true);
  const t2 = apercu(h);
  assert.match(t2, /300 s/);
  assert.match(t2, /—/);                                      // seuil de dérive absent de la cible
  assert.match(t2, /Oui|oui/);
  assert.match(t2, /20:00/);
  assert.match(t2, /\+15 min/);
  await cocher(h, 'consignes', false); await cocher(h, 'horaires', false); await cocher(h, 'alertes', false);
  assert.equal(apercu(h), 'Coche au moins une famille de réglages.');
  await cocher(h, 'consignes', true);
  await choisir(h, '#tr-vers', A);
  assert.equal(apercu(h), 'Choisis deux socles différents.');
  // La cible a déjà les réglages de la source.
  const pareil = await pageTransfert({ sauv: { [A]: SAUV[A], [B]: SAUV[A] } });
  assert.match(apercu(pareil), /Rien à changer/);
});

test('aperçu : une zone de la cible en défaut reste telle quelle (et le dit)', async () => {
  const h = await pageTransfert({ zones: { [B]: [zone(0, { defaut: 'SONDE' }), zone(1)] } });
  assert.match(apercu(h), /Inchangée, en défaut/);
  assert.match(apercu(h), /Boas/);
});

test('lecture des réglages : socle muet (pas relancé sans fin, retenté quand on le choisit), réponse invalide', async () => {
  let refus = true;
  const muet = await pageTransfert({ repondre: (id, c) => (c.action === 'sauvegarde' && id === B && refus ? { ok: false, erreur: 'muet' } : undefined) });
  assert.match(apercu(muet), /« Boas » ne répond pas/);
  await muet.avancer(2000);
  assert.equal(muet.commandesTr.filter(c => c.action === 'sauvegarde' && c.id === B).length, 1);
  refus = false;
  await choisir(muet, '#tr-vers', B);
  await muet.avancer(100);
  assert.match(apercu(muet), /jour/);
  // Rouvrir la page retente aussi.
  muet.App.reglagesApp('menu');
  muet.App.reglagesApp('transfert');
  await muet.avancer(100);
  const invalide = await pageTransfert({ repondre: (id, c) => (c.action === 'sauvegarde' && id === B ? { sauvegarde: { zones: 'non' } } : undefined) });
  assert.match(apercu(invalide), /« Boas » ne répond pas/);
  // En cours de lecture.
  const lent = await pageTransfert({ repondre: (id, c) => (c.action === 'sauvegarde' && id === B ? null : undefined) });
  assert.equal(apercu(lent), 'Lecture des réglages…');
  // Un seul socle, ou aucun.
  const seul = await pageTransfert({ socles: [{ id: A, jeton: CODE, nom: 'Pythons' }] });
  assert.equal(apercu(seul), 'Choisis deux socles différents.');
  const aucun = await pageTransfert({ socles: [] });
  assert.equal(apercu(aucun), 'Choisis deux socles différents.');
});

test('appliquer puis annuler ; le soleil emporte la position ; arrêts en cours de route', async () => {
  const h = await pageTransfert();
  await cocher(h, 'alertes', true);
  await h.cliquer('#reglages [data-action="trAppliquer"]');
  await h.avancer(100);
  const envoyes = h.commandesTr.filter(c => c.id === B && (c.action === 'zone' || c.action === 'globaux'));
  assert.deepEqual(envoyes.map(c => c.action), ['zone', 'zone', 'globaux']);
  assert.deepEqual([envoyes[2].latitude, envoyes[2].longitude], [48.3, 4.1]);
  assert.match(action(h), /Appliqué à « Boas »/);
  await h.cliquer('#reglages [data-action="trAnnuler"]');
  await h.avancer(100);
  assert.match(action(h), /Réglages d'avant remis sur « Boas »/);
  // Arrêté à la seconde zone : ce qui est passé peut être annulé, et l'annulation peut échouer.
  let n = 0;
  const k = await pageTransfert({ repondre: (id, c) => (c.action === 'zone' && n++ === 1 ? { ok: false, erreur: 'zone verrouillée' } : undefined) });
  await h.avancer(10);
  await k.cliquer('#reglages [data-action="trAppliquer"]');
  await k.avancer(100);
  assert.match(action(k), /Arrêté : zone verrouillée/);
  k.repondre((id, c) => (c.action === 'zone' ? { ok: false, erreur: 'socle muet' } : undefined));
  await k.cliquer('#reglages [data-action="trAnnuler"]');
  await k.avancer(100);
  assert.match(action(k), /Arrêté : socle muet/);
  // Arrêté dès la première commande : rien à annuler.
  const z = await pageTransfert({ repondre: (id, c) => (c.action === 'zone' ? { ok: false, erreur: 'refusé' } : undefined) });
  await z.cliquer('#reglages [data-action="trAppliquer"]');
  await z.avancer(100);
  assert.ok(!z.$('#reglages [data-action="trAnnuler"]'));
});

// Le dialogue du mot de passe : saisie, puis Valider (ou Annuler).
async function motDePasse(h, a, b = a) {
  await h.avancer(40);
  h.$('#mdp-1').value = a;
  if (h.$('#mdp-2')) h.$('#mdp-2').value = b;
  h.$('#dlg-mdp form').dispatchEvent(new h.w.Event('submit', { bubbles: true, cancelable: true }));
  await h.calme(2);
}

test('exporter : sans WebCrypto, socle muet, mot de passe annulé, trop court, différent, puis fichier chiffré', async () => {
  const fichiers = [];
  const h = await pageTransfert({ socles: [{ id: A, jeton: CODE, nom: '★★★' }, { id: B, jeton: CODE, nom: 'Boas' }],
    app: { avant: w => { w.HTMLAnchorElement.prototype.click = function () { fichiers.push(this.download); }; } } });
  await h.cliquer('#reglages [data-action="trExporter"]');
  await h.avancer(40);
  await h.cliquer('#dlg-mdp [data-mdp="annuler"]');
  await h.cliquer('#reglages [data-action="trExporter"]');
  await motDePasse(h, '123');
  assert.match(h.texte('#mdp-erreur'), /\S/);
  await motDePasse(h, '123456', '654321');
  assert.match(h.texte('#mdp-erreur'), /\S/);
  await motDePasse(h, '123456');
  await h.jusqua(() => fichiers.length === 1);
  assert.match(fichiers[0], new RegExp(`^reglages-${A}-\\d{4}-\\d{2}-\\d{2}\\.json$`));
  assert.ok(h.aDit('Fichier de réglages enregistré.'));
  // Le dialogue fermé par Échap vaut une annulation.
  await h.cliquer('#reglages [data-action="trExporter"]');
  await h.avancer(40);
  h.$('#dlg-mdp').close();
  await h.avancer(10);
  // Sauvegarde pas encore lue, et le socle ne répond pas.
  const muet = await pageTransfert({ repondre: (id, c) => (c.action === 'sauvegarde' ? { ok: false, erreur: 'muet' } : undefined) });
  await muet.cliquer('#reglages [data-action="trExporter"]');
  await muet.avancer(50);
  assert.match(muet.messages.at(-1).texte, /ne répond pas/);
  const sans = await pageTransfert({ app: { avant: w => { Object.defineProperty(w, 'crypto', { value: { getRandomValues: a => a }, configurable: true }); } } });
  await sans.cliquer('#reglages [data-action="trExporter"]');
  assert.equal(sans.messages.at(-1).texte, 'Chiffrement indisponible dans ce navigateur (il faut HTTPS).');
});

// Un fichier choisi dans le champ caché de la page.
async function choisirFichier(h, nom, contenu) {
  const champ = h.$('#fichier-reglages');
  let clics = 0;
  champ.click = () => { clics++; };
  await h.cliquer('#reglages [data-action="trImporter"]');
  assert.equal(clics, 1);
  Object.defineProperty(champ, 'files', { value: [new h.w.File([contenu], nom, { type: 'application/json' })], configurable: true });
  champ.dispatchEvent(new h.w.Event('change', { bubbles: true }));
  await h.calme(3);
  await h.avancer(20);
}

test('importer : fichier chiffré (annulé, mot de passe faux, juste), ancien format, sauvegarde du socle, invalides', async () => {
  // Un fichier chiffré exporté par l'application elle-même.
  let chiffre = null;
  const ex = await pageTransfert({ app: { avant: w => { w.Blob = class extends w.Blob { constructor(p, o) { super(p, o); chiffre = p[0]; } }; } } });
  await ex.cliquer('#reglages [data-action="trExporter"]');
  await motDePasse(ex, 'secret123');
  await ex.jusqua(() => chiffre !== null);
  const h = await pageTransfert();
  await choisirFichier(h, 'pythons.json', chiffre);
  await h.cliquer('#dlg-mdp [data-mdp="annuler"]');
  await choisirFichier(h, 'pythons.json', chiffre);
  await motDePasse(h, 'mauvais1');
  await h.jusqua(() => h.aDit('Mot de passe incorrect, ou fichier abîmé.'));
  await choisirFichier(h, 'pythons.json', chiffre);
  await motDePasse(h, 'secret123');
  await h.jusqua(() => /pythons\.json/.test(h.texte('#tr-de')));
  await h.avancer(50);
  assert.match(apercu(h), /jour\s*30,0°\s*32,0°/);
  // Ancien export en clair (version 1), et sauvegarde de la page locale.
  await choisirFichier(h, 'v1.json', JSON.stringify({ format: 'terrariums-reglages', version: 1, zones: [{ nom: 'Z', jour: 33, nuit: 24 }, null] }));
  await h.avancer(50);
  assert.match(h.texte('#tr-de'), /v1\.json/);
  await choisirFichier(h, 'socle.json', JSON.stringify(SAUV[A]));
  assert.match(h.texte('#tr-de'), /socle\.json/);
  // Invalides : pas du JSON, format inconnu, sans zones.
  for (const contenu of ['{pas du json', '{"format":"autre"}', '{"format":"terrarium-sauvegarde","zones":[]}']) {
    const n = h.messages.length;
    h.$('#message').textContent = '';
    await choisirFichier(h, 'x.json', contenu);
    assert.equal(h.messages.at(-1).texte, 'Fichier non reconnu.');
    assert.ok(h.messages.length > n);
  }
  // Lecture impossible du fichier, ou chiffré sans WebCrypto.
  const r = await pageTransfert({ app: { avant: w => { w.FileReader = class { readAsText() { setTimeout(() => this.onerror(), 0); } }; } } });
  await choisirFichier(r, 'x.json', '{}');
  await r.avancer(10);
  assert.equal(r.messages.at(-1).texte, 'Fichier non reconnu.');
  const sans = await pageTransfert({ app: { avant: w => { Object.defineProperty(w, 'crypto', { value: { getRandomValues: a => a }, configurable: true }); } } });
  await choisirFichier(sans, 'pythons.json', chiffre);
  assert.equal(sans.messages.at(-1).texte, 'Chiffrement indisponible dans ce navigateur (il faut HTTPS).');
});

test('téléchargement impossible dans ce navigateur : dit', async () => {
  const h = await pageTransfert({ app: { avant: w => { delete w.URL.createObjectURL; } } });
  h.w.URL.createObjectURL = undefined;
  await h.cliquer('#reglages [data-action="trExporter"]');
  await motDePasse(h, 'secret123');
  await h.jusqua(() => h.messages.length && h.messages.at(-1).erreur);
  assert.ok(!h.aDit('Fichier de réglages enregistré.'));
});

test('recoins : socle sans nom, cible jamais vue, minutes, sauvegardes sans réglages généraux, clics hors de propos', async () => {
  const sauv = {
    [A]: { zones: [{ ...ZA, rampeMinutes: 45, deriveMinutes: 20 }, null], globaux: { soleilActif: true, longitude: 4.1 } },
    [B]: { zones: [null, { ...ZB }] }
  };
  let lent = false;
  const h = await pageTransfert({ socles: [{ id: A, jeton: CODE }, { id: B, jeton: CODE }], sauv,
    repondre: (id, c) => (lent && (c.action === 'zone' || c.action === 'globaux') ? null : (c.action === 'etat' ? { ok: false, erreur: 'muet' } : undefined)) });
  await cocher(h, 'alertes', true);
  const t = apercu(h);
  assert.match(t, /45 min/);
  assert.match(t, /20 min/);
  assert.match(h.texte('#tr-de'), new RegExp(A));
  // Pendant l'envoi (socle lent) : les boutons sont grisés et le disent.
  lent = true;
  await h.cliquer('#reglages [data-action="trAppliquer"]');
  await h.avancer(50);
  assert.ok(h.$('#reglages [data-action="trAppliquer"][disabled]'));
  await h.cliquer('#reglages [data-action="trAppliquer"]');           // déjà en route : rien
  await h.avancer(16000);
  lent = false;
  // Des clics qui ne correspondent à rien : rien.
  const k = await pageTransfert({ repondre: (id, c) => (c.action === 'sauvegarde' && id === B ? null : undefined) });
  for (const a of ['trAppliquer', 'trAnnuler']) { const b = k.w.document.createElement('button'); b.dataset.action = a; k.w.document.body.appendChild(b); await k.cliquer(b); }
  await choisirFichier(k, 'v1.json', JSON.stringify({ format: 'terrariums-reglages', zones: [{ jour: 33 }] }));
  const b = k.w.document.createElement('button'); b.dataset.action = 'trExporter'; k.w.document.body.appendChild(b);
  await k.cliquer(b);                                               // la source est un fichier : rien à exporter
  // Exporter un socle dont la sauvegarde n'est pas encore lue : elle est demandée.
  let n = 0;
  const x = await pageTransfert({ repondre: (id, c) => (c.action === 'sauvegarde' && id === A && n++ === 0 ? null : undefined) });
  await x.cliquer('#reglages [data-action="trExporter"]');
  await motDePasse(x, 'secret123');
  await x.jusqua(() => x.aDit('Fichier de réglages enregistré.'));
  // Appliquer puis annuler pendant que le socle traîne.
  const y = await pageTransfert();
  await y.cliquer('#reglages [data-action="trAppliquer"]');
  await y.avancer(50);
  y.repondre((id, c) => (c.action === 'zone' ? null : undefined));
  await y.cliquer('#reglages [data-action="trAnnuler"]');
  await y.avancer(50);
  assert.ok(y.$('#reglages [data-action="trAnnuler"][disabled]'));
  await y.cliquer('#reglages [data-action="trAnnuler"]');           // déjà en route
  await y.avancer(16000);
  // Une source sans réglages généraux : les zones seules ; annulé, la relecture de l'état échoue sans bruit.
  const w = await pageTransfert({ sauv: { [A]: { format: 'terrarium-sauvegarde', zones: [ZA, ZA] }, [B]: SAUV[B] } });
  await cocher(w, 'alertes', true);
  assert.doesNotMatch(apercu(w), /Rapport|Soleil/);
  w.repondre((id, c) => (c.action === 'etat' ? { ok: false, erreur: 'muet' } : undefined));
  await w.cliquer('#reglages [data-action="trAppliquer"]');
  await w.avancer(100);
  assert.deepEqual(w.commandesTr.filter(c => c.id === B && c.action === 'globaux'), []);
  await w.cliquer('#reglages [data-action="trAnnuler"]');
  await w.avancer(100);
  assert.match(action(w), /Réglages d'avant remis sur « Boas »/);
});
