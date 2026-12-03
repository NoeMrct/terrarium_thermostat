'use strict';
/* La rubrique Appareil d'un socle et ce qui s'y rattache : santé (équipe :
   signal selon sa qualité, mémoire, temps de service, hôte, étape de la
   dernière mise à jour ; rien de publié), statistiques (zone sans 24 h
   d'historique, sans défauts), alimentation, soleil ; mise à jour du
   firmware (en cours, redémarrage, à jour, disponible, hors ligne, lancée,
   annulée, refusée), mises à jour automatiques (détail, plage, report,
   vérification, erreurs) ; effacer l'historique, redémarrer, enregistrer
   une zone ou les réglages généraux.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, zone, CONFIG_BROKER } = require('./harnais');

const ID = 'terraABC123';
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const brut = x => JSON.parse(JSON.stringify(x));

// Un socle simulé (protocole 3). h.rep[action] : sa réponse (null : muet ;
// { ok: false } : refus) ; « etat » refusé sauf avis contraire.
async function appareil(o = {}) {
  const h = creerApp({ langue: o.langue, textesEn: o.langue === 'en', stockage: { 'terrarium.config.v1': { broker: CONFIG_BROKER, socles: [{ id: ID, jeton: CODE, nom: 'Pythons' }] }, ...(o.stockage || {}) } });
  await h.avancer(10);
  h.rep = { etat: { ok: false, erreur: 'occupé' }, globaux: { zonesSimultanees: 2 }, stats: null, ...(o.rep || {}) };
  h.repondre((id, c) => {
    const r = h.rep[c.action];
    if (typeof r === 'function') return r(c);
    return r === undefined ? {} : (r === null ? null : brut(r));
  });
  if (o.enLigne !== false) await socleEnLigne(h, { proto: 3, zones: o.zones, sante: o.sante || {} });
  if (o.equipe) h.App._equipe(true);
  h.App.ouvrir(ID);
  await h.avancer(20);
  if (o.panneau) { h.App.panneau(o.panneau); await h.avancer(50); }
  return h;
}
const r = (h, nom) => h.texte(`#detail [data-r="${nom}"]`);
const sante = (h, s) => h.publier(`terrarium/${ID}/sante`, s, { retain: true }).then(() => h.avancer(20));
async function confirmer(h, oui) { await h.calme(2); await h.cliquer(`#dlg-confirm [data-dlg="${oui ? 'oui' : 'non'}"]`); await h.avancer(50); }

test('santé (équipe) : signal faible ou très faible, mémoire, service, hôte ; signal illisible, mise à jour en attente ou en échec', async () => {
  const h = await appareil({ equipe: true, panneau: 'general', sante: { rssi: -75, uptime: 90061, heap: 150000, blocMax: 61440, reset: 'poweron', hote: 'terra-abc', ip: '192.168.1.20' } });
  const s = r(h, 'sante');
  assert.match(s, /faible/);
  assert.match(s, /-75 dBm/);
  assert.match(s, /146 Ko/);
  assert.match(s, /plus grand bloc|60/);
  assert.match(s, /1 j 1 h/);
  assert.match(s, /poweron/);
  assert.match(s, /terra-abc.*· 192\.168\.1\.20/);
  await sante(h, { rssi: -85, uptime: 3700, otaEnAttente: true, maj: { etape: 'echec' } });
  assert.match(r(h, 'sante'), /très faible/);
  assert.match(r(h, 'sante'), /1 h 1 min/);
  assert.doesNotMatch(r(h, 'sante'), /Ko|Firmware|192/);
  assert.ok(h.$('#detail [data-r="sante"] .badge.warn'));
  assert.ok(h.$('#detail [data-r="sante"] .badge.ko'));
  await sante(h, { rssi: 'fort', maj: { etape: 'retour arriere', version: '3.6.1', detail: 'plantage au démarrage' } });
  assert.match(r(h, 'sante'), /inconnu/);
  assert.match(r(h, 'sante'), /3\.6\.1 — plantage au démarrage/);
  // Jamais de temps de service connu, protocole inconnu.
  const neuf = await appareil({ equipe: true, panneau: 'general', sante: { uptime: undefined, proto: undefined, version: '3.6.0' } });
  assert.match(r(neuf, 'sante'), /0 min/);
  assert.match(r(neuf, 'sante'), /3\.6\.0.*\?/);
  // Rien de publié : dit (le dernier état gardé, hors ligne).
  const muet = await appareil({ equipe: true, enLigne: false, rep: { etat: null }, panneau: 'general',
    stockage: { 'terrarium.dernier.v1': { [ID]: { t: Date.parse('2026-11-20T09:00:00Z'), zones: [zone(0), zone(1)] } } } });
  assert.match(r(muet, 'sante'), /ne publie pas encore son état de santé/);
});

test('statistiques, alimentation, soleil : zone sans 24 h d\'historique ni défauts ; bloc d\'alimentation inconnu ; position enregistrée', async () => {
  const stats = { zones: [{ nom: 'Point chaud', points: 0, heuresChauffe: 12.5, kWh: 0.8 },
    { nom: 'Coin frais', points: 120, min: 22, max: 27, moyenne: 24, horsPlagePct: 3, heuresChauffe: 4, kWh: 0.2, defauts: { sonde: 1 } }], version: '3.6.0' };
  const h = await appareil({ equipe: true, rep: { stats, globaux: { saisonActive: true, decalageActuel: 1.25, soleilActif: false, latitude: 48.3, longitude: 4.1, soleilDecalageMin: 0, zonesSimultanees: 2 } }, panneau: 'general' });
  assert.match(r(h, 'stats'), /Pas encore 24 h d'historique\./);
  assert.match(r(h, 'stats'), /22,0/);
  assert.match(h.texte('#detail [data-r="panneau"]'), /1\.25/);
  h.App.panneau('securite');
  await h.avancer(50);
  assert.match(h.texte('#detail .carte-alim'), /\S/);            // bloc sans volts ni ampères : lu quand même
  h.App._equipe(false);                                            // un client : pas de bloc d'alimentation
  await h.avancer(20);
  assert.equal(h.$('#detail .carte-alim'), null);
  h.App._equipe(null);                                             // sans compte, son propre broker : l'équipe
  await h.avancer(20);
  assert.ok(h.$('#detail .carte-alim'));
  // La position du soleil, enregistrée depuis la Programmation.
  h.App.panneau('programme');
  await h.avancer(50);
  h.$('#gLat').value = '45,5'; h.$('#gLon').value = '5,25';
  h.$('#detail form[data-form="generaux"]').dispatchEvent(new h.w.Event('submit', { bubbles: true, cancelable: true }));
  await h.avancer(50);
  const g = h.commandes('globaux').at(-1);
  assert.deepEqual([g.latitude, g.longitude], [45.5, 5.25]);
  assert.ok(h.aDit('Enregistré : 2 zone(s) simultanée(s).'));
});

test('mise à jour du firmware : en cours (sans pourcentage), redémarrage, inconnue, à jour, disponible (notes, sécurité), hors ligne', async () => {
  const h = await appareil({ panneau: 'maj', sante: { version: '3.6.0' } });
  h.App._versionPubliee({ version: '2.0.0', firmware: { version: '3.7.0', notes: 'Corrige la sonde figée.', securite: true } });
  await h.avancer(20);
  assert.match(r(h, 'maj'), /3\.7\.0/);
  assert.match(r(h, 'maj'), /Corrige la sonde figée\./);
  assert.ok(h.$('#detail [data-r="maj"] .badge.warn'));
  assert.equal(h.$('#detail [data-action="mettreAJour"]').disabled, false);
  h.App._versionPubliee({ version: '2.0.0', firmware: { version: '3.6.2', notes: 'Petites corrections.' } });
  await h.avancer(20);
  assert.match(r(h, 'maj'), /Petites corrections\./);
  assert.equal(h.$('#detail [data-r="maj"] .badge'), null);        // pas une mise à jour de sécurité
  h.App._versionPubliee({ version: '2.0.0', firmware: { version: '3.6.0' } });
  await h.avancer(20);
  assert.match(r(h, 'maj'), /3\.6\.0/);
  assert.equal(h.$('#detail [data-action="mettreAJour"]'), null);
  h.App._versionPubliee(null);
  await h.avancer(20);
  assert.equal(h.$('#detail [data-action="mettreAJour"]'), null);
  await h.publier(`terrarium/${ID}/maj`, { etat: 'telechargement' });
  await h.avancer(20);
  assert.equal(h.$('#detail [data-r="maj"] progress').getAttribute('value'), '0');
  await h.publier(`terrarium/${ID}/maj`, { etat: 'redemarrage' });
  await h.avancer(20);
  assert.ok(h.aDit('Image écrite, le socle redémarre.'));
  // Version du socle inconnue, hors ligne : proposée, mais pas lançable.
  const loin = await appareil({ enLigne: false, rep: { etat: null }, panneau: 'maj' });
  loin.App._versionPubliee({ version: '2.0.0', firmware: { version: '3.7' } });
  await loin.avancer(20);
  assert.equal(loin.$('#detail [data-action="mettreAJour"]').disabled, true);
});

test('mise à jour lancée : annulée, confirmée ; socle d\'avant la 3.5 (jamais vu) qui ne répond pas ; bouton sans version', async () => {
  const h = await appareil({ panneau: 'maj', sante: { version: '3.6.0' } });
  h.App._versionPubliee({ version: '2.0.0', firmware: { version: '3.7.0' } });
  await h.avancer(20);
  await h.cliquer('#detail [data-action="mettreAJour"]');
  await confirmer(h, false);
  assert.deepEqual(h.commandes('maj'), []);
  await h.cliquer('#detail [data-action="mettreAJour"]');
  await confirmer(h, true);
  assert.equal(h.commandes('maj')[0].version, '3.7.0');
  assert.ok(h.aDit('Téléchargement lancé sur le socle.'));
  h.doc.body.insertAdjacentHTML('beforeend', '<button type="button" id="sans" data-action="mettreAJour"></button>');
  await h.cliquer('#sans');
  assert.equal(h.$('#dlg-confirm').open, false);
  // Jamais vu en ligne : la mise à jour se lance quand même, et le silence se dit.
  const vieux = await appareil({ enLigne: false, rep: { etat: null, maj: null } });
  vieux.doc.body.insertAdjacentHTML('beforeend', '<button type="button" id="maj" data-action="mettreAJour" data-version="3.7.0"></button>');
  await vieux.cliquer('#maj');
  await vieux.calme(2);
  assert.match(vieux.texte('#dlg-confirm'), /\S/);
  await confirmer(vieux, true);
  await vieux.avancer(16000);
  assert.match(vieux.messages.at(-1).texte, /^Mise à jour refusée :/);
});

test('mises à jour automatiques : détail (publiée, reportée, notes, vérifiée en erreur), plage invalide, enregistrées, report, vérification, refus', async () => {
  const detail = { actif: true, plageDebut: 180, plageFin: 300, publiee: '3.6.1', attente: 'reportee', reporteeJusqua: 1795000000, notes: 'Notes de version', verifiee: 1794000000, erreur: 'manifeste illisible' };
  const majAuto = detail;
  const h = await appareil({ sante: { version: '3.6.0', majAuto: { disponible: '3.6.1', securite: true, attente: 'plage' } },
    rep: { majauto: c => ({ majAuto: c.op === 'verifier' ? { ...majAuto, verifiee: 1794500000, erreur: undefined } : majAuto }), globaux: { majAuto: true } } });
  // Avant le détail : l'état court de la santé.
  h.App.panneau('maj');
  assert.match(r(h, 'majauto'), /3\.6\.1/);
  await h.avancer(50);
  const t = r(h, 'majauto');
  assert.match(t, /3\.6\.1/);
  assert.match(t, /Notes de version/);
  assert.match(t, /manifeste illisible/);
  h.$('#mjD').value = '03:00'; h.$('#mjF').value = '3h00';
  const enregistrer = async () => { h.$('#detail form[data-form="majauto"]').dispatchEvent(new h.w.Event('submit', { bubbles: true, cancelable: true })); await h.avancer(50); };
  await enregistrer();
  assert.ok(h.aDit('Plage : deux heures différentes, au format HH:MM.'));
  h.$('#mjF').value = '05:30'; h.$('#mjA').checked = false;
  await enregistrer();
  assert.deepEqual(h.commandes('globaux').at(-1).majPlageFin, 330);
  assert.equal(h.commandes('globaux').at(-1).majAuto, false);
  assert.ok(h.aDit('Mises à jour automatiques enregistrées.'));
  // Report annulé (déjà reporté), puis vérification demandée et relue 8 s plus tard.
  await h.cliquer('#detail [data-action="majAutoOp"][data-op="reporter"]');
  await h.avancer(50);
  assert.ok(h.aDit('Report annulé.'));
  await h.cliquer('#detail [data-action="majAutoOp"][data-op="verifier"]');
  await h.avancer(50);
  assert.ok(h.aDit('Vérification demandée au socle.'));
  assert.deepEqual(h.commandes('majauto').at(-1), { req: h.commandes('majauto').at(-1).req, action: 'majauto', op: 'verifier', jeton: CODE });
  const avant = h.commandes('majauto').length;
  await h.avancer(8100);
  assert.equal(h.commandes('majauto').length, avant + 1);
  // Une autre vérification, dont la relecture est refusée : sans bruit.
  await h.cliquer('#detail [data-action="majAutoOp"][data-op="verifier"]');
  await h.avancer(50);
  h.rep.majauto = { ok: false, erreur: 'occupé' };
  const messages = h.messages.length;
  await h.avancer(8100);
  assert.equal(h.messages.length, messages);
  h.rep.majauto = c => ({ majAuto: majAuto });
  // Le socle refuse : dit, pour l'opération comme pour l'enregistrement.
  h.rep.majauto = { ok: false, erreur: 'occupé' };
  await h.cliquer('#detail [data-action="majAutoOp"][data-op="verifier"]');
  await h.avancer(50);
  assert.equal(h.messages.at(-1).texte, 'occupé');
  h.rep.globaux = { ok: false, erreur: 'plage refusée' };
  await enregistrer();
  assert.equal(h.messages.at(-1).texte, 'plage refusée');
  // Hors ligne : report et vérification grisés ; en anglais, les dates à l'anglaise.
  await h.publier(`terrarium/${ID}/statut`, 'hors ligne', { retain: true });
  h.rep.majauto = { majAuto: { ...detail, reporteeJusqua: 0 } };
  h.App.panneau('general'); h.App.panneau('maj');
  await h.avancer(50);
  assert.ok(h.$('#detail [data-action="majAutoOp"][data-op="verifier"][disabled]'));
  const en = await appareil({ langue: 'en', sante: { version: '3.6.0', majAuto: { attente: 'plage' } }, rep: { majauto: { majAuto: detail } }, panneau: 'maj' });
  assert.match(r(en, 'majauto'), /\d{2}\/\d{2}\/\d{4}/);
  // Le détail refusé à l'ouverture : l'état court reste.
  const court = await appareil({ sante: { version: '3.6.0', majAuto: { attente: 'plage' } }, rep: { majauto: { ok: false, erreur: 'occupé' } }, panneau: 'maj' });
  assert.match(r(court, 'majauto'), /\S/);
});

test('entretien : effacer l\'historique (annulé, fait, refusé), redémarrer (annulé, fait), zone enregistrée sous un nouveau nom, réponse qui compte les zones', async () => {
  const h = await appareil({ panneau: 'general' });
  await h.cliquer('#detail [data-action="effacerHistorique"]');
  await confirmer(h, false);
  assert.deepEqual(h.commandes('effacer-historique'), []);
  await h.cliquer('#detail [data-action="effacerHistorique"]');
  await confirmer(h, true);
  assert.ok(h.aDit('Historique effacé.'));
  h.rep['effacer-historique'] = { ok: false, erreur: 'mémoire protégée' };
  await h.cliquer('#detail [data-action="effacerHistorique"]');
  await confirmer(h, true);
  assert.equal(h.messages.at(-1).texte, 'mémoire protégée');
  await h.cliquer('#detail [data-action="redemarrer"]');
  await confirmer(h, false);
  assert.deepEqual(h.commandes('redemarrer'), []);
  await h.cliquer('#detail [data-action="redemarrer"]');
  await confirmer(h, true);
  assert.equal(h.commandes('redemarrer').length, 1);
  await h.avancer(900);                               // l'état relu ensuite (refusé : sans bruit)
  // Une zone renommée depuis ses réglages.
  h.App.panneau('reglages');
  await h.avancer(50);
  h.$('#N0').value = '  Point chaud  ';
  h.$('#detail form[data-form="zone-complet"][data-z="0"]').dispatchEvent(new h.w.Event('submit', { bubbles: true, cancelable: true }));
  await h.avancer(50);
  assert.equal(h.commandes('zone').at(-1).nom, 'Point chaud');
  // Une commande dont la réponse compte les zones simultanées.
  h.rep.simultanees = { zonesSimultanees: 1 };
  await h.App.action('simultanees', { n: 1 });
  await h.avancer(900);
  assert.ok(h.aDit('Enregistré : 1 zone(s) simultanée(s).'));
});
