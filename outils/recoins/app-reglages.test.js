'use strict';
/* Les pages des réglages de l'application : aide (recherche dans la notice),
   partage d'un socle (accès, invitations, lien), organiser (ordre, groupes,
   vue compacte, actions et vacances groupées).
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, serveurFactice, CONFIG_BROKER, CONFIG_COMPTE } = require('./harnais');

const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const A = 'terraABC123', B = 'terraDEF456', C = 'terra0A0A0A';
const r = (h, k) => h.texte(`#reglages [data-r="${k}"]`);

// --- aide ----------------------------------------------------------------------------
const INDEX = {
  fr: [{ t: 'Installer le socle', a: 'installer', x: 'Pose le socle sous le terrarium, branche les tapis chauffants puis la sonde de chaque zone.' },
       { t: 'Quand une zone est en défaut', a: 'defaut', x: 'Une sonde débranchée coupe la chauffe de sa zone : rebranche-la. ' + 'Texte long. '.repeat(30) + 'Le mot sonde revient.' }],
  en: [{ t: 'Installing the base', a: 'install', x: 'Put the base under the terrarium.' }]
};
async function pageAide(o = {}) {
  const h = creerApp({ langue: o.langue, textesEn: o.langue === 'en', stockage: o.stockage, adresse: o.adresse,
    avant: (w, x) => { serveurFactice(x); x.routes['GET /aide-index.json'] = o.index === undefined ? () => ({ corps: INDEX }) : o.index; } });
  await h.avancer(10);
  h.App.reglagesApp('aide');
  await h.avancer(50);
  return h;
}
async function chercher(h, q) { await h.saisir('#ai-q', q, 'input'); await h.avancer(20); return r(h, 'ai-resultats'); }

test('aide : moins de deux lettres, titre et texte trouvés (extraits avec …), rien trouvé, sans accents', async () => {
  const h = await pageAide();
  assert.equal(await chercher(h, 's'), '');
  const t = await chercher(h, 'sonde');
  assert.match(t, /Installer le socle.*Quand une zone est en défaut/);
  assert.match(await chercher(h, 'zone défaut'), /^Quand une zone est en défaut/);   // le titre compte plus que le texte
  assert.match(await chercher(h, 'mot revient'), /…/);
  assert.match(await chercher(h, 'défaut'), /zone est en défaut/);
  assert.match(await chercher(h, 'girafe'), /girafe/);
  // En anglais : l'index anglais ; une langue sans index : le français.
  const en = await pageAide({ langue: 'en' });
  assert.match(await chercher(en, 'base'), /Installing the base/);
  const sansEn = await pageAide({ langue: 'en', index: () => ({ corps: { fr: INDEX.fr } }) });
  assert.match(await chercher(sansEn, 'sonde'), /Installer le socle/);
});

test('aide : index absent (404), illisible (réseau), ou pas encore arrivé', async () => {
  const absent = await pageAide({ index: () => ({ statut: 404, corps: 'non' }) });
  const t = await chercher(absent, 'sonde');
  assert.ok(t.length > 0);
  const panne = await pageAide({ index: () => new Error('Failed to fetch') });
  assert.equal(await chercher(panne, 'sonde'), t);
  const lent = await pageAide({ index: () => new Promise(() => {}) });
  assert.notEqual(await chercher(lent, 'sonde'), t);
});

test('aide : « Écrire au support » ouvre l\'onglet Service du premier socle réglable', async () => {
  const conf = { ...CONFIG_COMPTE, socles: [{ id: B, jeton: '', nom: 'Partagé', partage: { droit: 'lecture' } }, { id: A, jeton: CODE, nom: 'Pythons' }] };
  const h = await pageAide({ adresse: 'https://app.exemple.fr/', stockage: { 'terrarium.config.v1': conf } });
  await h.avancer(100);
  assert.equal(h.$('#reglages [data-r="ai-support"]').hidden, false);
  await h.cliquer('#reglages [data-action="aiSupport"]');
  await h.avancer(50);
  assert.match(h.w.location.hash, new RegExp(`${A}/service`));
  // Que des socles en lecture seule : rien à ouvrir.
  const k = await pageAide({ adresse: 'https://app.exemple.fr/', stockage: { 'terrarium.config.v1': { ...conf, socles: [conf.socles[0]] } } });
  await k.avancer(100);
  const b = k.w.document.createElement('button'); b.dataset.action = 'aiSupport'; k.w.document.body.appendChild(b);
  await k.cliquer(b);
});

// --- partage ----------------------------------------------------------------------------
const PARTAGES = { acces: [
  { login: 'noe@exemple.fr', email: 'noe@exemple.fr', droit: 'titulaire', moi: true },
  { login: 'emma.d@exemple.fr', email: 'emma.d@exemple.fr', droit: 'reglage', jusqua: Date.parse('2026-12-04T00:00:00Z') },
  { login: 'lucas', droit: 'lecture' },
  { login: '---', droit: 'lecture' }
], invitations: [{ id: 'inv1', droit: 'reglage', expire: Date.parse('2026-11-22T10:00:00Z') }, { id: 'inv2', droit: 'lecture', expire: Date.parse('2026-11-22T10:00:00Z') }] };
async function pagePartage(o = {}) {
  const conf = o.conf || { ...CONFIG_COMPTE, serveur: { ...CONFIG_COMPTE.serveur, socles: [A, B] }, socles: [{ id: A, jeton: CODE, nom: 'Pythons' }, { id: B, jeton: CODE }, { id: C, jeton: '', nom: 'Chez Lucas', partage: { droit: 'lecture' } }] };
  const h = creerApp({ adresse: 'https://app.exemple.fr/', langue: o.langue, textesEn: o.langue === 'en', stockage: { 'terrarium.config.v1': conf }, avant: (w, x) => {
    serveurFactice(x, { socles: conf.serveur && conf.serveur.socles });
    x.routesMotifs.push([/^GET \/api\/socles\/[^/]+\/partages$/, o.partages || (() => ({ corps: PARTAGES }))]);
    x.routesMotifs.push([/^POST \/api\/socles\/[^/]+\/invitations$/, o.inviter || (() => ({ corps: { code: 'Q1w2E3r4T5y6U7i8O9p0A1s2' } }))]);
    x.routesMotifs.push([/^DELETE \/api\/socles\//, o.supprimer || (() => ({ corps: { ok: true } }))]);
    if (o.avant) o.avant(w, x);
  } });
  await h.avancer(100);
  h.App.reglagesApp('partage');
  await h.avancer(100);
  return h;
}

test('partage : accès listés (titulaire, réglage jusqu\'au…, lecture sans fin, initiales), invitations en attente', async () => {
  const h = await pagePartage();
  const t = r(h, 'pa-liste');
  assert.match(t, /emma\.d@exemple\.fr/);
  assert.match(t, /lucas/);
  assert.equal(h.$$('#reglages .avatar')[1].textContent, 'ED');
  assert.equal(h.$$('#reglages .avatar')[3].textContent, '?');
  assert.equal(h.$$('#reglages [data-action="paAnnuler"]').length, 2);
  // Deux socles à moi : on choisit lequel ; le socle partagé avec moi n'y est pas.
  assert.equal(h.$$('#reglages [data-action="paSocle"]').length, 2);
  await h.cliquer(`#reglages [data-action="paSocle"][data-id="${B}"]`);
  await h.avancer(50);
  assert.match(h.$(`#reglages [data-action="paSocle"][data-id="${B}"]`).getAttribute('aria-pressed'), /true/);
  await h.cliquer(`#reglages [data-action="paSocle"][data-id="${B}"]`);     // déjà choisi : rien
  // En anglais : les dates à l'anglaise.
  const en = await pagePartage({ langue: 'en' });
  assert.match(r(en, 'pa-liste'), /04\/12/);
});

test('partage : lecture en cours, en erreur ; sans serveur ; aucun socle à moi', async () => {
  const lent = await pagePartage({ partages: () => new Promise(() => {}) });
  assert.match(r(lent, 'pa-liste'), /\S/);
  const erreur = await pagePartage({ partages: () => ({ statut: 500, corps: { erreur: 'base indisponible' } }) });
  assert.equal(r(erreur, 'pa-liste'), 'base indisponible');
  const vide = await pagePartage({ partages: () => ({ corps: {} }) });
  assert.equal(r(vide, 'pa-liste'), '');
  const aucun = await pagePartage({ conf: { ...CONFIG_COMPTE, serveur: { ...CONFIG_COMPTE.serveur, socles: [] }, socles: [{ id: A, jeton: CODE, nom: 'Pythons' }] } });
  assert.equal(aucun.$('#reglages [data-r="pa-absent"]').hidden, false);
  const sansServeur = creerApp({ stockage: { 'terrarium.config.v1': { broker: CONFIG_BROKER, socles: [{ id: A, jeton: CODE, nom: 'Pythons' }] } } });
  await sansServeur.avancer(10);
  sansServeur.App.reglagesApp('partage');
  await sansServeur.avancer(50);
  assert.equal(sansServeur.$('#reglages [data-r="pa-absent"]').hidden, false);
  // Un socle à moi sans liste de socles côté serveur (réponse d'avant).
  const ancien = await pagePartage({ conf: { ...CONFIG_COMPTE, serveur: { jeton: 'J', push: true }, socles: [{ id: A, jeton: CODE, nom: 'Pythons' }] } });
  assert.ok(ancien);
});

test('partage : inviter (lecture, réglage avec le code dans le lien), durées, copier, envoyer, erreurs', async () => {
  const copies = [], envois = [];
  const h = await pagePartage({ avant: w => {
    w.navigator.clipboard = { writeText: async t => { if (w.refusCopie) throw new Error('refus'); copies.push(t); } };
    w.navigator.share = async d => { if (w.refusEnvoi) throw w.refusEnvoi; envois.push(d); };
  } });
  await h.cliquer('#reglages [data-action="paDuree"][data-j="0"]');
  await h.avancer(20);
  await h.cliquer('#reglages [data-action="paCreer"]');
  await h.avancer(50);
  const inv = h.requetes.find(x => /invitations$/.test(x.chemin));
  assert.deepEqual(inv.corps, { droit: 'lecture', jours: 0 });
  assert.equal(h.$('.lien-invitation').value, 'https://app.exemple.fr/#i/Q1w2E3r4T5y6U7i8O9p0A1s2');
  await h.cliquer('#reglages [data-action="paCopier"]');
  assert.deepEqual(copies, ['https://app.exemple.fr/#i/Q1w2E3r4T5y6U7i8O9p0A1s2']);
  await h.cliquer('#reglages [data-action="paEnvoyer"]');
  assert.equal(envois.length, 1);
  h.w.refusEnvoi = Object.assign(new Error('annulé'), { name: 'AbortError' });
  await h.cliquer('#reglages [data-action="paEnvoyer"]');
  h.w.refusEnvoi = new Error('pas de cible');
  await h.cliquer('#reglages [data-action="paEnvoyer"]');           // l'envoi échoue : le lien est copié
  assert.equal(copies.length, 2);
  h.w.refusCopie = true;
  await h.cliquer('#reglages [data-action="paCopier"]');
  assert.ok(h.messages.at(-1).erreur);
  // « Peut régler » : le code voyage dans le lien.
  const radio = h.$('input[name="pa-droit"][value="reglage"]');
  radio.checked = true; radio.dispatchEvent(new h.w.Event('change', { bubbles: true }));
  await h.avancer(20);
  await h.cliquer('#reglages [data-action="paCreer"]');
  await h.avancer(50);
  assert.match(h.$('.lien-invitation').value, new RegExp(`/${CODE}$`));
  assert.match(r(h, 'pa-lien'), /\S/);
  // Sans navigator.share : copié directement.
  delete h.w.navigator.share;
  h.w.refusCopie = false;
  await h.cliquer('#reglages [data-action="paEnvoyer"]');
  // Le serveur refuse l'invitation.
  const k = await pagePartage({ inviter: () => ({ statut: 403, corps: { erreur: 'trop d\'invitations' } }) });
  await k.cliquer('#reglages [data-action="paCreer"]');
  await k.avancer(50);
  assert.equal(k.messages.at(-1).texte, 'trop d\'invitations');
  // Un clic sans lien prêt, ou sans socle choisi : rien.
  const x = await pagePartage();
  for (const a of ['paCopier', 'paCreer']) { const b = x.w.document.createElement('button'); b.dataset.action = a; x.w.document.body.appendChild(b); await x.cliquer(b); }
});

test('partage : retirer un accès (confirmé ou non, refusé), annuler une invitation (refusée)', async () => {
  let refus = false;
  const h = await pagePartage({ supprimer: () => (refus ? { statut: 500, corps: { erreur: 'refusé' } } : { corps: { ok: true } }) });
  await h.cliquer('#reglages [data-action="paRetirer"][data-login="lucas"]');
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="non"]');
  await h.cliquer('#reglages [data-action="paRetirer"][data-login="lucas"]');
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="oui"]');
  await h.avancer(50);
  assert.ok(h.requetes.some(x => x.methode === 'DELETE' && /partages\/lucas$/.test(x.chemin)));
  await h.cliquer('#reglages [data-action="paAnnuler"][data-inv="inv1"]');
  await h.avancer(50);
  refus = true;
  await h.cliquer('#reglages [data-action="paRetirer"][data-login="lucas"]');
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="oui"]');
  await h.avancer(50);
  assert.equal(h.messages.at(-1).texte, 'refusé');
  await h.cliquer('#reglages [data-action="paAnnuler"][data-inv="inv2"]');
  await h.avancer(50);
  assert.equal(h.messages.at(-1).texte, 'refusé');
});

// --- organiser ----------------------------------------------------------------------------
async function pageOrganiser(o = {}) {
  const socles = o.socles || [{ id: A, jeton: CODE, nom: 'Pythons' }, { id: B, jeton: CODE, nom: 'Boas', groupe: 'Salon' }, { id: C, jeton: CODE, groupe: 'Salon' }];
  const h = creerApp({ stockage: { 'terrarium.config.v1': { broker: CONFIG_BROKER, socles, groupes: o.groupes || ['Salon'] }, ...(o.stockage || {}) } });
  await h.avancer(10);
  for (const s of socles.slice(0, o.enLigne === undefined ? socles.length : o.enLigne)) await socleEnLigne(h, { id: s.id });
  if (o.repondre) h.repondre(o.repondre);
  h.App.reglagesApp('organiser');
  await h.avancer(100);
  return h;
}
const ordre = h => h.$$('#reglages .champ-nom').map(e => e.dataset.id);

test('organiser : monter, descendre (y compris d\'un groupe à l\'autre), groupes nouveaux, renommés, supprimés', async () => {
  const h = await pageOrganiser();
  assert.deepEqual(ordre(h), [A, B, C]);
  await h.cliquer(`#reglages [data-action="orgDescendre"][data-id="${A}"]`);       // en fin des sans-groupe : en tête de « Salon »
  await h.avancer(50);
  await h.cliquer(`#reglages [data-action="orgMonter"][data-id="${C}"]`);
  await h.avancer(50);
  await h.cliquer(`#reglages [data-action="orgMonter"][data-id="${A}"]`);
  await h.avancer(50);
  await h.cliquer('#reglages [data-action="orgNouveauGroupe"]');
  await h.avancer(50);
  assert.ok(h.$$('#reglages .champ-groupe').length >= 2);
  // En tête d'un groupe, monter : à la fin du groupe d'avant.
  const premierDeSalon = ordre(h).find(id => id === B || id === C);
  await h.cliquer(`#reglages [data-action="orgMonter"][data-id="${premierDeSalon}"]`);
  await h.avancer(50);
  // Renommer un groupe (nom déjà pris, vide, inchangé, nouveau), en supprimer un vide.
  const g = () => h.$('#reglages .champ-groupe');
  for (const nom of [h.$$('#reglages .champ-groupe')[1].value, '   ', g().value, 'Chambre']) {
    await h.saisir(g(), nom, 'change');
    await h.avancer(50);
  }
  assert.equal(g().value, 'Chambre');
  h.App.renommerGroupe('inconnu', 'x');
  h.App.supprimerGroupe('Chambre');                // pas vide : gardé
  const vide = h.$('#reglages [data-action="orgSupprimerGroupe"]');
  if (vide) { await h.cliquer(vide); await h.avancer(50); }
  // Un socle introuvable, ou déjà tout en bas : rien.
  h.App.deplacerSocle('terraINCONNU', 1);
  h.App.deplacerSocle(ordre(h).at(-1), 1);
  // Renommer un socle depuis la liste.
  await h.saisir(`#reglages .champ-nom[data-id="${A}"]`, 'Pythons verts', 'change');
  assert.equal(JSON.parse(h.w.localStorage.getItem('terrarium.config.v1')).socles.find(s => s.id === A).nom, 'Pythons verts');
});

test('organiser : vue compacte (aperçu), actions groupées (rien coché, toutes réussies, en partie), vacances groupées', async () => {
  const h = await pageOrganiser({ enLigne: 2, repondre: (id, c) => (c.action === 'reset' && id === B ? { ok: false, erreur: 'non' } : (c.action === 'globaux' ? { vacancesDebut: c.vacancesDebut } : {})) });
  const compacte = h.$('#org-compacte');
  compacte.checked = true; compacte.dispatchEvent(new h.w.Event('change', { bubbles: true }));
  await h.avancer(50);
  assert.ok(h.$('#reglages .apercu-compact'));
  // Le socle hors ligne n'est pas cochable.
  assert.equal(h.$(`[data-org-case="${C}"]`).disabled, true);
  await h.cliquer('#reglages [data-action="orgGroupe"][data-cmd="entretien"]');
  await h.avancer(50);
  assert.match(r(h, 'resultat'), /2/);
  await h.cliquer('#reglages [data-action="orgGroupe"][data-cmd="reset"]');
  await h.avancer(50);
  assert.match(r(h, 'resultat'), /Boas/);
  // Un seul coché.
  const caseB = h.$(`[data-org-case="${B}"]`);
  caseB.checked = false; caseB.dispatchEvent(new h.w.Event('change', { bubbles: true }));
  await h.cliquer('#reglages [data-action="orgGroupe"][data-cmd="entretien"]');
  await h.avancer(50);
  assert.match(r(h, 'resultat'), /\S/);
  // Vacances : annulées, dates illisibles, retour avant le départ, programmées.
  await h.cliquer('#reglages [data-action="orgVacances"]');
  await h.avancer(40);
  await h.cliquer('#dlg-vacances [data-dv="annuler"]');
  await h.cliquer('#reglages [data-action="orgVacances"]');
  await h.avancer(40);
  const soumettre = async () => { h.$('#dlg-vacances form').dispatchEvent(new h.w.Event('submit', { bubbles: true, cancelable: true })); await h.avancer(50); };
  h.$('#dv-debut').value = '';
  await soumettre();
  assert.match(h.texte('#dv-erreur'), /\S/);
  h.$('#dv-debut').value = '2026-12-20'; h.$('#dv-fin').value = '2026-12-10';
  await soumettre();
  assert.match(h.texte('#dv-erreur'), /\S/);
  h.$('#dv-fin').value = '2026-12-27';
  h.$('input[name="dv-mode"][value="-2"]').checked = true;
  await soumettre();
  assert.equal(h.commandes('globaux').at(-1).vacancesDecalage, -2);
  // Fermé par Échap.
  await h.cliquer('#reglages [data-action="orgVacances"]');
  await h.avancer(40);
  h.$('#dlg-vacances').close();
  // Rien de coché : dit, pour les actions comme pour les vacances.
  const caseA = h.$(`[data-org-case="${A}"]`);
  caseA.checked = false; caseA.dispatchEvent(new h.w.Event('change', { bubbles: true }));
  await h.cliquer('#reglages [data-action="orgGroupe"][data-cmd="entretien"]');
  await h.cliquer('#reglages [data-action="orgVacances"]');
  await h.avancer(50);
  assert.match(r(h, 'resultat'), /\S/);
  // Un firmware qui ignore les vacances : compté comme non pris.
  const vieux = await pageOrganiser({ enLigne: 1, repondre: () => ({}) });
  await vieux.cliquer('#reglages [data-action="orgVacances"]');
  await vieux.avancer(40);
  vieux.$('#dlg-vacances form').dispatchEvent(new vieux.w.Event('submit', { bubbles: true, cancelable: true }));
  await vieux.avancer(50);
  assert.match(r(vieux, 'resultat'), /Pythons/);
});

test('organiser : liste sans groupes, socle sans nom ; saisie en cours non repeinte', async () => {
  const h = await pageOrganiser({ socles: [{ id: A, jeton: CODE }, { id: B, jeton: CODE, nom: 'Boas' }] });
  assert.match(r(h, 'ordre'), /\S/);
  h.$('#reglages .champ-nom').focus();
  h.App.reglagesApp('organiser');
  await h.avancer(50);
  // Le seul groupe en tête, aucun socle sans groupe.
  const g = await pageOrganiser({ socles: [{ id: A, jeton: CODE, nom: 'Pythons', groupe: 'Salon' }], groupes: ['Salon', '', 3] });
  assert.match(r(g, 'ordre'), /Salon/);
});

test('recoins : partage d\'un socle sans nom, invitation sans socle choisi ; vue compacte basculée ailleurs ; groupes successifs', async () => {
  const envois = [];
  const h = await pagePartage({ avant: w => { w.navigator.share = async d => { envois.push(d.text); }; } });
  await h.cliquer(`#reglages [data-action="paSocle"][data-id="${B}"]`);
  await h.avancer(50);
  await h.cliquer('#reglages [data-action="paCreer"]');
  await h.avancer(50);
  assert.match(r(h, 'pa-lien'), new RegExp(B));
  await h.cliquer('#reglages [data-action="paEnvoyer"]');
  assert.match(envois[0], new RegExp(B));
  // Un clic « inviter » avant que la page ait choisi un socle.
  const k = creerApp({ adresse: 'https://app.exemple.fr/', stockage: { 'terrarium.config.v1': CONFIG_COMPTE }, avant: (w, x) => { serveurFactice(x); } });
  await k.avancer(50);
  const b = k.w.document.createElement('button'); b.dataset.action = 'paCreer'; k.w.document.body.appendChild(b);
  await k.cliquer(b);
  // Organiser : la vue compacte changée hors de la case ; un socle qui remonte d'un groupe au précédent.
  const o = await pageOrganiser({ socles: [{ id: A, jeton: CODE, nom: 'Pythons', groupe: 'Salon' }, { id: B, jeton: CODE, groupe: 'Chambre' }, { id: C, jeton: CODE, nom: 'Geckos', groupe: 'Chambre' }],
    groupes: ['Salon', 'Chambre'], repondre: (id, c) => (c.action === 'entretien' && id === B ? { ok: false, erreur: 'non' } : (c.action === 'etat' ? { ok: false, erreur: 'muet' } : (c.action === 'globaux' ? { vacancesDebut: 1 } : {}))) });
  o.App.vueCompacte(true);
  await o.avancer(50);
  assert.equal(o.$('#org-compacte').checked, true);
  await o.cliquer(`#reglages [data-action="orgMonter"][data-id="${B}"]`);
  await o.avancer(50);
  assert.equal(JSON.parse(o.w.localStorage.getItem('terrarium.config.v1')).socles.find(s => s.id === B).groupe, 'Salon');
  // Une action groupée où le socle sans nom échoue, puis des vacances pour trois.
  await o.cliquer('#reglages [data-action="orgGroupe"][data-cmd="entretien"]');
  await o.avancer(50);
  assert.match(r(o, 'resultat'), new RegExp(B));
  await o.cliquer('#reglages [data-action="orgVacances"]');
  await o.avancer(40);
  assert.match(o.texte('#dv-titre'), /3/);
  o.$('#dlg-vacances form').dispatchEvent(new o.w.Event('submit', { bubbles: true, cancelable: true }));
  await o.avancer(50);
});
