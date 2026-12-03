'use strict';
/* La rubrique Alertes d'un socle : alertes en cours (une, plusieurs, en
   attente d'envoi), alerte de test (équipe), alertes du socle par ntfy
   (activées, remplaçant une autre adresse ou non, coupées, refusées), sujet
   copié ; socle partagé en lecture seule, firmware d'avant, réglage en
   cours de lecture, adresse réglée ailleurs.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, serveurFactice, zone, CONFIG_BROKER, CONFIG_COMPTE } = require('./harnais');

const ID = 'terraABC123';
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';

async function alertes(o = {}) {
  const s = { id: ID, jeton: CODE, nom: 'Pythons', ...(o.socle || {}) };
  const conf = o.conf || { broker: CONFIG_BROKER, socles: [s] };
  const h = creerApp({ adresse: o.adresse, stockage: { 'terrarium.config.v1': conf }, avant: (w, x) => { if (o.serveur) serveurFactice(x, o.serveur); if (o.avant) o.avant(w, x); } });
  await h.avancer(10);
  await socleEnLigne(h, { proto: o.proto || 4, zones: o.zones || [zone(0), zone(1)] });
  let reseau = o.reseau === undefined ? { alertes: '' } : o.reseau;
  h.repondre((id, c) => {
    if (o.repondre) { const r = o.repondre(id, c); if (r !== undefined) return r; }
    if (c.action === 'reseau') {
      if (c.urlAlertes !== undefined) reseau = { ...reseau, alertes: c.urlAlertes ? new URL(c.urlAlertes).host : '' };
      return reseau === null ? null : { ...reseau };
    }
    return undefined;
  });
  if (o.equipe !== undefined) h.App._equipe(o.equipe);
  h.App.ouvrir(ID);
  h.App.panneau('alertes');
  await h.avancer(100);
  return h;
}
const etat = h => h.texte('#detail [data-r="al-etat"]');
const ntfy = h => h.texte('#detail [data-r="al-ntfy"]');
async function basculer(h, oui) { const c = h.$('#al-ntfy'); c.checked = oui; c.dispatchEvent(new h.w.Event('change', { bubbles: true })); await h.avancer(50); }

test('alertes en cours : aucune, une, plusieurs (défaut, trop chaud, dérive), en attente d\'envoi', async () => {
  assert.match(etat(await alertes()), /\S/);
  const une = await alertes({ zones: [zone(0, { defaut: 'SONDE', nom: '' }), zone(1)] });
  const plusieurs = await alertes({ zones: [zone(0, { tropChaud: true }), zone(1, { derive: true })] });
  assert.notEqual(etat(une), etat(plusieurs));
  assert.match(etat(plusieurs), /Zone 1/);
  const attente = await alertes();
  await attente.publier(`terrarium/${ID}/reponse`, { req: 'x', ok: true, zones: [zone(0), zone(1)], uptime: 1, alertesEnAttente: 3 });
  await attente.avancer(50);
  assert.match(etat(attente), /3/);
});

test('ntfy : activé (sujet tiré au sort), copié ; coupé ; adresse réglée ailleurs (remplacée ou non) ; refus du socle', async () => {
  const copies = [];
  const h = await alertes({ avant: w => { w.navigator.clipboard = { writeText: async t => { if (w.refus) throw new Error('refusé'); copies.push(t); } }; } });
  await basculer(h, true);
  const sujet = JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).socles[0].ntfy;
  assert.match(sujet, /^terra-[a-z2-7]{20}$/);
  assert.match(ntfy(h), new RegExp(sujet));
  await h.cliquer('#detail [data-action="alCopierSujet"]');
  assert.deepEqual(copies, [sujet]);
  h.w.refus = true;
  await h.cliquer('#detail [data-action="alCopierSujet"]');
  assert.ok(h.messages.at(-1).erreur);
  await basculer(h, false);
  assert.equal(h.commandes('reseau').at(-1).urlAlertes, '');
  // Le socle envoie déjà ailleurs : remplacer demande confirmation.
  const ailleurs = await alertes({ reseau: { alertes: 'hooks.exemple.fr' } });
  assert.match(ntfy(ailleurs), /hooks\.exemple\.fr/);
  const p = basculer(ailleurs, true);
  await ailleurs.calme(2);
  await ailleurs.cliquer('#dlg-confirm [data-dlg="non"]');
  await p;
  assert.equal(ailleurs.$('#al-ntfy').checked, true);       // repeint d'après le socle
  const q = basculer(ailleurs, true);
  await ailleurs.calme(2);
  await ailleurs.cliquer('#dlg-confirm [data-dlg="oui"]');
  await q;
  await ailleurs.avancer(50);
  assert.match(ntfy(ailleurs), /terra-/);
  // Le socle refuse.
  const refus = await alertes({ repondre: (id, c) => (c.action === 'reseau' && c.urlAlertes !== undefined ? { ok: false, erreur: 'adresse refusée' } : undefined) });
  await basculer(refus, true);
  assert.equal(refus.messages.at(-1).texte, 'adresse refusée');
  // Un sujet déjà tiré : gardé.
  const deja = await alertes({ socle: { ntfy: 'terra-abcdefghijklmnopqrst' } });
  await basculer(deja, true);
  assert.match(ntfy(deja), /terra-abcdefghijklmnopqrst/);
});

test('alerte de test (équipe) : envoyée, avec les notifications du serveur ; refusée', async () => {
  const conf = { ...CONFIG_COMPTE, serveur: { ...CONFIG_COMPTE.serveur, pushActif: true } };
  const h = await alertes({ adresse: 'https://app.exemple.fr/', conf, serveur: { routes: { 'POST /api/push/essai': () => ({ statut: 500, corps: {} }) } }, equipe: true, reseau: { alertes: 'ntfy.sh' } });
  await h.cliquer('#detail [data-action="alEssai"]');
  await h.avancer(50);
  assert.ok(h.commandes('reseau').some(c => c.essai));
  assert.ok(h.requetes.some(q => q.chemin === '/api/push/essai'));
  assert.ok(!h.$('#detail [data-action="alEssai"]'));
  const sans = await alertes({ equipe: true, reseau: { alertes: 'ntfy.sh' } });
  await sans.cliquer('#detail [data-action="alEssai"]');
  await sans.avancer(50);
  const refus = await alertes({ equipe: true, reseau: { alertes: 'ntfy.sh' }, repondre: (id, c) => (c.essai ? { ok: false, erreur: 'pas d\'adresse' } : undefined) });
  await refus.cliquer('#detail [data-action="alEssai"]');
  await refus.avancer(50);
  assert.equal(refus.messages.at(-1).texte, 'pas d\'adresse');
});

test('lecture seule, firmware d\'avant, réglage pas encore lu, socle muet', async () => {
  const lecture = await alertes({ socle: { jeton: '', partage: { droit: 'lecture' } } });
  assert.match(ntfy(lecture), /lecture seule/);
  assert.equal(lecture.$('#al-ntfy').disabled, true);
  const ancien = await alertes({ proto: 3 });
  assert.match(ntfy(ancien), /firmware 3\.5/);
  const lent = await alertes({ reseau: null });
  assert.match(ntfy(lent), /\S/);
  const muet = await alertes({ repondre: (id, c) => (c.action === 'reseau' ? { ok: false, erreur: 'muet' } : undefined) });
  assert.match(ntfy(muet), /\S/);
});
