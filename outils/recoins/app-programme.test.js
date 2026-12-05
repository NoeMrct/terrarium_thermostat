'use strict';
/* La Programmation d'un socle : où en est la journée (plages, jour et nuit
   des zones, heure du socle ou du téléphone, week-end, hiver, rampe, hors
   ligne), la feuille Plages et saisons (programme en lecture, illisible,
   réglages pas encore lus, boîte d'une plage, week-end à part, saisons,
   préchauffage, hiver) et la feuille Mode vacances (lecture, firmware
   d'avant, dates, refus, en cours, annulation), en français et en anglais.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, zone, CONFIG_BROKER } = require('./harnais');

const ID = 'terraABC123';
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const CONFIG = { broker: CONFIG_BROKER, socles: [{ id: ID, jeton: CODE, nom: 'Pythons' }] };
const brut = x => JSON.parse(JSON.stringify(x));
const plage = (debut, nom, c0, c1) => ({ debut, nom, consignes: [c0, c1] });
// Le socle tient de 1 à 4 plages par jeu, débuts croissants, 15 min d'écart au moins.
const SEMAINE = [plage(480, 'Matin', 30, 26), plage(720, '', 33, 27), plage(1200, 'Nuit', 25, 22)];
const QUATRE = [plage(420, 'Aube', 28, 25), plage(600, '', 34, 27), plage(960, 'Soir', 30, 26), plage(1230, 'Nuit', 24, 22)];
const GLOBAUX = { vacancesDebut: 0, vacancesFin: 0, vacancesDecalage: 0, vacancesAlertes: true, hiverDebut: 1201, hiverFin: 228,
  hiverDecalage: 2, hiverRaccourciMin: 60, saisonTransitionJ: 14, saisonsActives: false, prechauffage: false, raccourciActuel: 0 };
const JOURNEE = { debutJour: 480, debutNuit: 1200 };
// Dans n jours (secondes), d'après l'horloge factice.
const jours = n => Math.floor(Date.parse('2026-11-20T10:00:00Z') / 1000) + n * 86400;

// Un socle simulé, protocole 3 (en clair : rien n'attend WebCrypto). Il garde
// son programme et ses réglages généraux, applique ce qu'on lui envoie et rend
// le tout ; null le rend muet, { erreur } lui fait refuser la lecture, et
// h.refus[action] lui fait refuser une action. « etat » est refusé sauf avis
// contraire : les relectures qui suivent un envoi échouent sans bruit.
async function socle(o = {}) {
  const h = creerApp({ langue: o.langue, textesEn: o.langue === 'en', service: o.service, stockage: { 'terrarium.config.v1': CONFIG, ...(o.stockage || {}) } });
  await h.avancer(10);
  h.prog = o.programme === undefined ? { actif: true, weekend: false, semaine: brut(SEMAINE), weekEnd: brut(SEMAINE) } : o.programme;
  h.glob = o.globaux === undefined ? { ...GLOBAUX } : o.globaux;
  h.refus = {};
  h.repondre((id, c) => {
    if (h.refus[c.action]) return { ok: false, erreur: h.refus[c.action] };
    if (c.action === 'programme') {
      if (h.prog === null) return null;
      if (h.prog.erreur) return { ok: false, erreur: h.prog.erreur };
      for (const k of ['actif', 'weekend', 'semaine', 'weekEnd']) if (c[k] !== undefined) h.prog[k] = c[k];
      return brut(h.prog);
    }
    if (c.action === 'globaux') {
      if (h.glob === null) return null;
      const params = { ...c };
      for (const k of ['req', 'action', 'jeton']) delete params[k];
      Object.assign(h.glob, params);
      return brut(h.glob);
    }
    if (c.action === 'etat') return o.etat ? o.etat(h) : { ok: false, erreur: 'occupé' };
    return undefined;
  });
  if (o.enLigne !== false) await socleEnLigne(h, { proto: 3, zones: o.zones || [zone(0), zone(1)] });
  h.App.ouvrir(ID);
  await h.avancer(20);
  if (o.panneau) await ouvrir(h, o.panneau);
  return h;
}
async function ouvrir(h, nom) { h.App.panneau(nom); await h.avancer(50); }
const frise = h => { const f = h.$('#detail .frise'); return f ? f.getAttribute('aria-label') : ''; };
const r = (h, nom) => h.texte(`#detail [data-r="${nom}"]`);
const maintenant = h => r(h, 'prog-maintenant');
async function changer(h, sel, oui) { const c = h.$(sel); c.checked = oui; c.dispatchEvent(new h.w.Event('change', { bubbles: true })); await h.avancer(50); }
async function valider(h) { h.$('#dlg-plage form').dispatchEvent(new h.w.Event('submit', { bubbles: true, cancelable: true })); await h.avancer(50); }

test('programmation : plages en hiver, plage sans nom, heure du téléphone, nuit en cours, rampe, vacances à venir', async () => {
  const h = await socle({
    zones: [zone(0, { periode: 'nuit', plage: 'Nuit', suivanteA: 480, rampe: 10 }), zone(1)],
    globaux: { ...GLOBAUX, raccourciActuel: 60, vacancesDebut: jours(3), vacancesFin: jours(10) },
    panneau: 'programme'
  });
  // 60 min de moins : la nuit avancée de 30 min, la plage qui la suit
  // retardée d'autant, celle du milieu à son heure.
  assert.match(frise(h), /^Matin jusqu'à 12:00, +jusqu'à 19:30, Nuit jusqu'à 08:30$/);
  assert.ok(h.$('#detail .frise-instant'));          // l'heure du téléphone, faute de celle du socle
  assert.match(maintenant(h), /Nuit.*jusqu'à 08:00/);
  assert.match(maintenant(h), /Rampe de 10 min/);
  assert.equal(r(h, 'prog-plages'), '3 plages');
  assert.match(r(h, 'prog-vacances'), /^Du \d+ nov\.? au \d+ nov/);
  assert.equal(h.$('#detail [data-r="prog-note"]').hidden, false);
});

test('programmation : le week-end à l\'heure du socle (un samedi), jour sans plage nommée, vacances en cours', async () => {
  const zs = [zone(0, { ...JOURNEE, jour: 32, nuit: 26 }), zone(1, { ...JOURNEE, jour: 27, nuit: 22 })];
  const h = await socle({
    zones: zs,
    programme: { actif: true, weekend: true, semaine: brut(SEMAINE), weekEnd: [plage(540, 'Grasse matinée', 31, 26), plage(1260, 'Nuit', 25, 22)] },
    globaux: { ...GLOBAUX, vacancesDebut: jours(-2), vacancesFin: jours(5), vacancesEnCours: true },
    etat: () => ({ zones: zs, uptime: 10, heure: '2026-11-21 10:00' }),
    panneau: 'programme'
  });
  assert.match(frise(h), /^Grasse matinée jusqu'à 21:00, Nuit jusqu'à 09:00$/);
  assert.equal(h.texte('#detail .frise-instant'), '10:00');
  assert.match(maintenant(h), /Jour.*jusqu'à 20:00/);
  assert.match(r(h, 'prog-vacances'), /^En cours, jusqu'au \d+ nov/);
});

test('programmation : zones sans jour ni nuit, plages coupées, réglages muets, puis hors ligne', async () => {
  const h = await socle({ programme: { actif: false, weekend: false, semaine: brut(SEMAINE), weekEnd: brut(SEMAINE) }, globaux: null, panneau: 'programme' });
  assert.equal(h.$('#detail .frise'), null);         // rien à dessiner de la journée
  assert.match(maintenant(h), /Jour/);
  assert.doesNotMatch(maintenant(h), /jusqu'à|Rampe/);
  assert.equal(r(h, 'prog-plages'), 'Jour et nuit');
  assert.equal(r(h, 'prog-vacances'), '');
  assert.equal(h.$('#detail [data-r="prog-note"]').hidden, true);
  await h.publier(`terrarium/${ID}/statut`, 'hors ligne', { retain: true });
  await h.avancer(50);
  assert.equal(maintenant(h), '');
});

// La période vient du socle (periode, suivanteA) : le titre ne dépend pas de
// l'heure de la machine qui fait tourner les bancs. Sans ce cas, « Nuit » sans
// plage nommée n'était couvert que par les bancs lancés le soir.
test('programmation : nuit en cours sans plage nommée', async () => {
  const h = await socle({ zones: [zone(0, { periode: 'nuit', suivanteA: 480 }), zone(1)], panneau: 'programme' });
  assert.match(maintenant(h), /Nuit.*jusqu'à 08:00/);
  assert.ok(h.$('#detail [data-r="prog-maintenant"] .prog-titre use[href="#i-lune"]'));
  const en = await socle({ langue: 'en', zones: [zone(0, { periode: 'nuit', suivanteA: 480 }), zone(1)], panneau: 'programme' });
  assert.match(maintenant(en), /Night/);
});

test('programmation : jour et nuit des zones (nuit après minuit, zone sans consigne de jour, journée trop courte pour l\'hiver)', async () => {
  const coupees = { actif: false, weekend: false, semaine: brut(SEMAINE), weekEnd: brut(SEMAINE) };
  const h = await socle({ programme: coupees, zones: [zone(0, { debutJour: 480, debutNuit: 60, jour: 30, nuit: 24 }), zone(1)], panneau: 'programme' });
  assert.match(frise(h), /^Nuit jusqu'à 08:00, Jour jusqu'à 01:00$/);
  const court = await socle({ programme: brut(coupees), globaux: { ...GLOBAUX, raccourciActuel: 30 },
    zones: [zone(0, { debutJour: 600, debutNuit: 640, jour: 30, nuit: 24 }), zone(1, { debutJour: 600, debutNuit: 640, jour: 26, nuit: 22 })], panneau: 'programme' });
  assert.match(frise(court), /^Jour jusqu'à 10:40, Nuit jusqu'à 10:00$/);
});

test('programmation en hiver : une seule plage, deux plages égales, la nuit un quart d\'heure après le jour', async () => {
  const hiver = { ...GLOBAUX, raccourciActuel: 60 };
  const avec = semaine => socle({ programme: { actif: true, weekend: false, semaine, weekEnd: semaine }, globaux: hiver, panneau: 'programme' });
  assert.match(frise(await avec([plage(480, 'Toujours', 30, 26)])), /^Toujours jusqu'à 08:00$/);
  assert.match(frise(await avec([plage(480, 'A', 30, 26), plage(1200, 'B', 28, 28)])), /^A jusqu'à 20:00, B jusqu'à 08:00$/);
  assert.match(frise(await avec([plage(600, 'Jour', 30, 26), plage(615, 'Nuit', 25, 22)])), /^Jour jusqu'à 10:15, Nuit jusqu'à 10:00$/);
});

test('plages : avant le programme (squelette), programme illisible, bouton resté d\'un autre écran', async () => {
  const h = await socle({ programme: { erreur: 'mémoire pleine' } });
  h.App.panneau('plages');
  assert.ok(h.$('#detail [data-r="panneau"] .squelette-bloc'));
  await h.avancer(50);
  assert.match(h.texte('#detail [data-r="panneau"]'), /n'a pas pu être lu : mémoire pleine/);
  h.doc.body.insertAdjacentHTML('beforeend', '<button type="button" data-action="plEditer" data-k="0" id="vieux">');
  await h.cliquer('#vieux');
  assert.equal(h.$('#dlg-plage'), null);
});

test('plages : réglages pas encore lus, zones sans nom ; une plage ajoutée (horaire puis consigne illisibles)', async () => {
  const h = await socle({ programme: { actif: true, weekend: false, semaine: [plage(480, '', 30, 26)], weekEnd: [plage(480, '', 30, 26)] },
    globaux: null, zones: [zone(0, { nom: '' }), zone(1, { nom: '' })], panneau: 'plages' });
  // Les réglages d'hiver attendent ceux du socle : les valeurs d'usine en attendant.
  assert.equal(h.$('#pl-hdec').value, '2,0');
  assert.equal(h.$('#pl-hrac').value, '60');
  assert.equal(h.$('#pl-htr').value, '14');
  assert.equal(h.$('#pl-hd-m').value, '12');
  assert.equal(h.$('#pl-hf-j').value, '28');
  assert.equal(r(h, 'pl-titre'), 'Plages de la journée · 1 sur 4');
  assert.match(r(h, 'pl-aide'), /^Zone 1 · Zone 2\./);
  assert.match(r(h, 'pl-liste'), /Plage 1/);
  assert.equal(r(h, 'pl-hiver'), '');                 // rien tant que les réglages manquent
  // Une plage de plus : au milieu du plus grand creux, soit douze heures plus tard.
  await h.cliquer('#detail [data-action="plEditer"][data-k="-1"]');
  assert.equal(h.$('#dlg-plage').open, true);
  assert.equal(h.$('#dp-debut').value, '20:00');
  assert.equal(h.$('#dp-c1').value, '26,0');
  assert.match(h.texte('#dlg-plage'), /Zone 1 \(°C\)/);
  for (const faux of ['midi', '25:99']) {               // pas une heure ; une heure qui n'existe pas
    h.$('#dp-debut').value = faux;
    await valider(h);
    assert.match(h.texte('#dp-erreur'), new RegExp(`« ${faux} »`));
  }
  h.$('#dp-debut').value = '21:00';
  for (const faux of ['tiède', '  ']) {                  // illisible ; vide (qui ne vaut pas zéro)
    h.$('#dp-c1').value = faux;
    await valider(h);
    assert.match(h.texte('#dp-erreur'), /illisible/);
  }
  h.$('#dp-c1').value = '24,5';
  await valider(h);
  assert.deepEqual(brut(h.prog.semaine), [plage(480, '', 30, 26), plage(1260, '', 30, 24.5)]);
  assert.equal(h.$('#dlg-plage').open, false);
  assert.ok(h.aDit('Plages enregistrées.'));
});

// Quatre plages (la plus chaude sans nom), un week-end à part, saisons et
// préchauffage suivis, montée apprise, zones sans nom.
const complet = (o = {}) => socle({
  zones: [zone(0, { nom: '' }), zone(1, { nom: '' })],
  programme: { actif: true, weekend: true, semaine: brut(QUATRE), weekEnd: [plage(540, 'Tout le jour', 31, 26)] },
  globaux: { ...GLOBAUX, hiverDebut: 1115, hiverFin: 215, hiverDecalage: 1.5, hiverRaccourciMin: 120, saisonTransitionJ: 10, saisonsActives: true, prechauffage: true, vitesseMontee: [2.5, 1.2] },
  panneau: 'plages', ...o
});

test('plages : quatre plages, week-end à part, saisons et préchauffage suivis, montée apprise, exemple d\'hiver', async () => {
  const h = await complet();
  assert.equal(h.$('#detail [data-action="plEditer"][data-k="-1"]'), null);   // quatre : plus de place
  assert.match(h.texte('#detail [data-action="plEditer"][data-k="1"]'), /^10:00Plage 2 34,0° · 27,0°/);
  assert.equal(h.$('#detail [data-r="pl-jeux"]').hidden, false);
  assert.equal(h.$('#pl-saisons-actif').checked, true);
  assert.equal(h.$('#pl-pre-actif').checked, true);
  assert.equal(r(h, 'pl-transition'), 'Passage progressif, sur 10 jours');
  assert.equal(r(h, 'pl-hiver'), 'Hiver · du 15 novembre au 15 février');
  assert.equal(r(h, 'pl-hiver-aide'), '1,5° de moins, journées raccourcies de 2 h');
  assert.equal(r(h, 'pl-montee'), 'Montée apprise : Zone 1 2,5°/h · Zone 2 1,2°/h.');
  // Au milieu de l'hiver : la plus chaude, nommée comme dans la liste ; la
  // journée commence une heure plus tard et la nuit une heure plus tôt.
  assert.equal(r(h, 'pl-exemple'), 'Le 31 décembre : « Plage 2 » à 32,5° au lieu de 34,0°, journée de 08:00 à 19:30.');
});

test('plages : la boîte d\'une plage (modifier, fermée deux fois, liste changée dessous), le week-end (refus compris)', async () => {
  const h = await complet();
  // Le week-end : une plage, la place d'en ajouter une, douze heures plus tard.
  await h.cliquer('#detail [data-action="plJeu"][data-jeu="weekEnd"]');
  await h.avancer(20);
  assert.equal(r(h, 'pl-titre'), 'Plages de la journée · 1 sur 4');
  await h.cliquer('#detail [data-action="plJeu"][data-jeu="weekEnd"]');     // déjà choisi
  await h.cliquer('#detail [data-action="plEditer"][data-k="-1"]');
  assert.equal(h.$('#dp-debut').value, '21:00');
  assert.match(h.texte('#dlg-plage'), /Le samedi et le dimanche\./);
  await h.cliquer('#dlg-plage [data-dp="annuler"]');
  // La semaine : la plage sans nom modifiée.
  await h.cliquer('#detail [data-action="plJeu"][data-jeu="semaine"]');
  await h.avancer(20);
  await h.cliquer('#detail [data-action="plEditer"][data-k="1"]');
  assert.match(h.texte('#dp-titre'), /« Plage 2 »/);
  assert.match(h.texte('#dlg-plage'), /Du lundi au vendredi\./);
  h.$('#dp-c0').value = '33';
  await valider(h);
  assert.deepEqual(h.prog.semaine[1], plage(600, '', 33, 27));
  // Fermée par le navigateur, puis « Annuler » : rien de plus.
  await h.cliquer('#detail [data-action="plEditer"][data-k="0"]');
  h.$('#dlg-plage').close();
  await h.cliquer('#dlg-plage [data-dp="annuler"]');
  assert.equal(h.$('#dlg-plage').open, false);
  // La liste change sous la boîte : le focus revient sur la première plage.
  await h.cliquer('#detail [data-action="plEditer"][data-k="3"]');
  await h.cliquer('#detail [data-action="plJeu"][data-jeu="weekEnd"]');
  await h.avancer(20);
  assert.equal(h.$('#detail [data-action="plEditer"][data-k="3"]'), null);
  await h.cliquer('#dlg-plage [data-dp="annuler"]');
  assert.equal(h.doc.activeElement.getAttribute('data-k'), '0');
  // Les mêmes plages tous les jours, puis un week-end à part.
  await h.cliquer('#detail [data-action="plWeekend"][data-w="0"]');
  await h.avancer(50);
  assert.equal(h.prog.weekend, false);
  assert.ok(h.aDit('Les mêmes plages tous les jours.'));
  assert.equal(h.$('#detail [data-r="pl-jeux"]').hidden, true);
  const avant = h.commandes('programme').length;
  await h.cliquer('#detail [data-action="plWeekend"][data-w="0"]');          // déjà le cas
  assert.equal(h.commandes('programme').length, avant);
  // Le week-end jamais réglé (le Jour et Nuit d'origine) part de la semaine.
  h.prog.weekEnd = [plage(480, 'Jour', 30, 26), plage(1200, 'Nuit', 25, 22)];
  await ouvrir(h, 'programme');
  await ouvrir(h, 'plages');                         // relu en revenant sur la feuille
  await h.cliquer('#detail [data-action="plWeekend"][data-w="1"]');
  await h.avancer(50);
  assert.equal(h.prog.weekend, true);
  assert.deepEqual(h.prog.weekEnd, h.prog.semaine);
  assert.ok(h.aDit('Week-end à part : ses plages se règlent séparément.'));
  h.refus.programme = 'occupé';
  await h.cliquer('#detail [data-action="plWeekend"][data-w="0"]');
  await h.avancer(50);
  assert.equal(h.messages.at(-1).texte, 'occupé');
  assert.ok(h.messages.at(-1).erreur);
});

test('plages : coupées (refus compris), saisons et préchauffage (refus compris), hiver enregistré, exemple sans baisse puis à zéro', async () => {
  const h = await socle({ programme: { actif: true, weekend: false, semaine: brut(SEMAINE), weekEnd: brut(SEMAINE) },
    zones: [zone(0, { ...JOURNEE, jour: 32, nuit: 26 }), zone(1, { ...JOURNEE, jour: 27, nuit: 22 })],
    globaux: { ...GLOBAUX, saisonsActives: true, hiverDecalage: 0, hiverRaccourciMin: 45 }, panneau: 'plages' });
  // Sans baisse : seule la journée raccourcit (plages actives : la nuit avance, le matin recule).
  assert.equal(r(h, 'pl-exemple'), 'Le 15 janvier : journée de 08:22 à 19:38.');
  assert.equal(r(h, 'pl-hiver-aide'), '0° de moins, journées raccourcies de 45 min');
  await changer(h, '#pl-actif', false);
  assert.equal(h.prog.actif, false);
  assert.ok(h.aDit('Plages horaires coupées : retour au jour et nuit.'));
  // Plages coupées : l'exemple suit le jour et la nuit des zones.
  assert.equal(r(h, 'pl-exemple'), 'Le 15 janvier : journée de 08:22 à 19:37.');
  h.refus.programme = 'occupé';
  await changer(h, '#pl-actif', true);
  assert.equal(h.prog.actif, false);
  assert.equal(h.messages.at(-1).texte, 'occupé');
  delete h.refus.programme;
  await changer(h, '#pl-saisons-actif', false);
  assert.equal(h.glob.saisonsActives, false);
  assert.ok(h.aDit('Saisons coupées : les consignes restent celles de l\'été.'));
  assert.equal(r(h, 'pl-exemple'), '');
  await changer(h, '#pl-pre-actif', true);
  assert.equal(h.glob.prechauffage, true);
  assert.ok(h.aDit('Préchauffage activé.'));
  // L'hiver réglé à la main, une baisse illisible comptant pour « aucune ».
  const choisir = (sel, v) => { h.$(sel).value = v; };
  choisir('#pl-hd-j', '20'); choisir('#pl-hd-m', '11'); choisir('#pl-hf-j', '1'); choisir('#pl-hf-m', '3');
  choisir('#pl-hdec', '1,5'); choisir('#pl-hrac', '90'); choisir('#pl-htr', '7');
  await h.cliquer('#detail [data-action="plHiver"]');
  await h.avancer(50);
  const c = h.commandes('globaux').at(-1);
  assert.deepEqual([c.hiverDebut, c.hiverFin, c.hiverDecalage, c.hiverRaccourciMin, c.saisonTransitionJ], [1120, 301, 1.5, 90, 7]);
  assert.ok(h.aDit('Hiver enregistré.'));
  // Saisons suivies, plages coupées : le pic est celui du jour des zones.
  await changer(h, '#pl-saisons-actif', true);
  assert.equal(r(h, 'pl-exemple'), 'Le 10 janvier : jour à 30,5° au lieu de 32,0°, journée de 08:45 à 19:15.');
  choisir('#pl-hdec', 'beaucoup');
  await h.cliquer('#detail [data-action="plHiver"]');
  await h.avancer(50);
  assert.equal(h.commandes('globaux').at(-1).hiverDecalage, -1);
  // L'hiver à zéro, saisons suivies : rien ne change.
  choisir('#pl-hdec', '0'); choisir('#pl-hrac', '0');
  await h.cliquer('#detail [data-action="plHiver"]');
  await changer(h, '#pl-saisons-actif', true);
  assert.match(r(h, 'pl-exemple'), /^Le \d+ \S+ : rien ne change, l'hiver est réglé à zéro\.$/);
  // Le socle refuse un réglage : dit, et l'interrupteur reprend sa place.
  h.refus.globaux = 'non';
  await changer(h, '#pl-pre-actif', false);
  assert.equal(h.glob.prechauffage, true);
  assert.equal(h.messages.at(-1).texte, 'non');
  assert.equal(h.$('#pl-pre-actif').checked, true);
});

test('vacances : réglages en cours de lecture, firmware d\'avant', async () => {
  const h = await socle({ globaux: null, panneau: 'vacances' });
  assert.ok(h.$('#detail [data-r="panneau"] .squelette-bloc'));
  const vieux = await socle({ globaux: { saisonsActives: false }, panneau: 'vacances' });
  assert.match(vieux.texte('#detail [data-r="panneau"]'), /ne connaît pas encore le mode vacances/);
});

test('vacances : dates illisibles, retour avant le départ, refus du socle, programmées puis annulées, en cours', async () => {
  const h = await socle({ globaux: { ...GLOBAUX, vacancesDecalage: -2, vacancesAlertes: false }, panneau: 'vacances' });
  assert.equal(h.$('input[name="vac-mode"][value="-2"]').checked, true);
  assert.equal(h.$('#vac-alertes').checked, false);
  const bouton = () => r(h, 'vac-bouton'), erreur = () => r(h, 'vac-erreur');
  const programmer = async () => { await h.cliquer('#detail [data-action="vacProgrammer"]'); await h.avancer(50); };
  assert.match(bouton(), /^Programmer du \d\d\/\d\d au \d\d\/\d\d$/);
  await h.saisir('#vac-fin', '', 'change');
  await h.avancer(20);
  assert.equal(bouton(), 'Programmer les vacances');
  await programmer();
  assert.equal(erreur(), 'Choisis les dates de départ et de retour.');
  await h.saisir('#vac-debut', '2026-12-20', 'change');
  await h.saisir('#vac-fin', '2026-12-10', 'change');
  await programmer();
  assert.equal(erreur(), 'Le retour doit suivre le départ.');
  await h.saisir('#vac-fin', '2026-12-27', 'change');
  await h.avancer(20);
  assert.equal(erreur(), '');                         // une date changée efface l'erreur
  h.refus.globaux = 'mémoire pleine';
  await programmer();
  assert.equal(erreur(), 'Les vacances n\'ont pas été enregistrées : réessaie.');
  delete h.refus.globaux;
  await programmer();
  assert.equal(h.glob.vacancesDebut, Math.floor(new Date(2026, 11, 20).getTime() / 1000));
  assert.equal(h.glob.vacancesFin, Math.floor(new Date(2026, 11, 28).getTime() / 1000));
  assert.deepEqual([h.glob.vacancesDecalage, h.glob.vacancesAlertes], [-2, false]);
  assert.equal(r(h, 'vac-titre'), 'Vacances programmées');
  assert.match(r(h, 'vac-resume'), /Consignes 2° plus bas/);
  assert.ok(h.aDit('Vacances programmées.'));
  await h.cliquer('#detail [data-action="vacAnnuler"]');
  await h.avancer(50);
  assert.deepEqual([h.glob.vacancesDebut, h.glob.vacancesFin], [0, 0]);
  assert.ok(h.aDit('Vacances annulées.'));
  assert.equal(h.$('#detail [data-r="vac-fait"]').hidden, true);
  // Les consignes habituelles cette fois.
  await h.saisir('input[name="vac-mode"][value="0"]', true, 'change');
  await programmer();
  assert.equal(h.glob.vacancesDecalage, 0);
  assert.match(r(h, 'vac-resume'), /Consignes habituelles/);
  // Déjà commencées : le socle le dit, la feuille aussi.
  h.glob.vacancesEnCours = true;
  await ouvrir(h, 'programme');
  await ouvrir(h, 'vacances');
  assert.equal(r(h, 'vac-titre'), 'Vacances en cours');
});

test('en anglais : vacances de la programmation, mois de l\'hiver, dates des vacances', async () => {
  const h = await socle({ langue: 'en', globaux: { ...GLOBAUX, saisonsActives: true, vacancesDebut: jours(3), vacancesFin: jours(10) }, panneau: 'programme' });
  assert.match(r(h, 'prog-vacances'), /\d+ Nov/);
  await ouvrir(h, 'plages');
  assert.match(r(h, 'pl-hiver'), /1 December.*28 February/);
  assert.equal(h.$('#pl-hd-m option[value="12"]').textContent, 'December');
  await ouvrir(h, 'vacances');
  assert.match(r(h, 'vac-resume'), /(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day/);
  await h.cliquer('#detail [data-action="vacAnnuler"]');
  await h.avancer(50);
  assert.match(r(h, 'vac-bouton'), /\d\d\/\d\d/);
});

test('sans socle ouvert : interrupteurs et boutons d\'un écran quitté n\'envoient rien', async () => {
  const h = creerApp({ stockage: { 'terrarium.config.v1': CONFIG } });
  await h.avancer(10);
  h.doc.body.insertAdjacentHTML('beforeend', '<div id="restes"><input type="checkbox" id="pl-actif"><input type="checkbox" id="pl-saisons-actif">'
    + '<button type="button" data-action="plEditer" data-k="0"></button><button type="button" data-action="vacProgrammer"></button>'
    + '<button type="button" data-action="plWeekend" data-w="1"></button></div>');
  for (const c of h.$$('#restes input')) { c.checked = true; c.dispatchEvent(new h.w.Event('change', { bubbles: true })); }
  for (const b of h.$$('#restes button')) await h.cliquer(b);
  await h.avancer(50);
  assert.deepEqual(h.commandes().filter(c => c.action !== 'etat'), []);   // « etat » : la lecture de chaque socle à la connexion
  assert.equal(h.$('#dlg-plage'), null);
  assert.deepEqual(h.erreursConsole, []);
});

test('divers : alertes d\'un socle jamais vu, module Service introuvable, zone vide et zone en défaut gardées, mise à jour sans santé', async () => {
  // Jamais vu (il se tait) : la rubrique Alertes ne lui demande rien.
  const jamais = await socle({ enLigne: false, etat: () => null, panneau: 'alertes' });
  assert.deepEqual(jamais.commandes('reseau'), []);
  // Le module Service ne se charge pas : dit.
  const sans = await socle({ service: false, panneau: 'service' });
  assert.ok(sans.messages.some(m => m.erreur));
  // Le dernier état gardé : la zone 1 vide, la 2 en défaut ; hors ligne, sans santé.
  const garde = await socle({ enLigne: false, stockage: { 'terrarium.dernier.v1': { [ID]: { t: Date.parse('2026-11-20T09:00:00Z'), zones: [null, zone(1, { defaut: 'SONDE' })] } } }, panneau: 'reglages' });
  assert.match(r(garde, 'zr1'), /SONDE/);
  await ouvrir(garde, 'maj');
  assert.ok(garde.$('#detail [data-r="maj"]'));
});
