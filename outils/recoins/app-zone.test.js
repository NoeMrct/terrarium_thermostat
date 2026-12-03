'use strict';
/* L'écran d'une zone, façon climatisation : la période du moment (heure du
   socle), la suivante et sa rampe, la cible réglée par pas de 0,5 °C (jour,
   nuit, appuis rapprochés, envoi refusé), les plages horaires qui décident
   (nommées ou non), le socle partagé en lecture seule, les chevrons d'un
   écran quitté ; le bouton d'autotune des réglages ; le journal en anglais
   et pendant son actualisation.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, zone, CONFIG_BROKER } = require('./harnais');

const ID = 'terraABC123';
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const JOURNEE = { debutJour: 480, debutNuit: 1200, jour: 32, nuit: 26 };

// Un socle simulé (protocole 3), l'heure du socle donnée par sa réponse « etat ».
async function ecran(o = {}) {
  const s = { id: ID, jeton: o.partage ? '' : CODE, nom: 'Pythons', ...(o.partage ? { partage: o.partage } : {}) };
  const h = creerApp({ langue: o.langue, textesEn: o.langue === 'en', stockage: { 'terrarium.config.v1': { broker: CONFIG_BROKER, socles: [s] } } });
  await h.avancer(10);
  const zs = o.zones || [zone(0, JOURNEE), zone(1, JOURNEE)];
  h.refus = {};
  h.repondre((id, c) => {
    if (h.refus[c.action]) return { ok: false, erreur: h.refus[c.action] };
    if (c.action === 'etat') return h.etatRefuse ? { ok: false, erreur: 'occupé' } : { zones: zs, uptime: 10, heure: o.heure || '2026-11-20 10:00' };
    if (c.action === 'programme') return o.programme || { ok: false, erreur: 'action inconnue' };
    if (c.action === 'journal') return o.journal ? o.journal() : undefined;
    return {};
  });
  await socleEnLigne(h, { proto: 3, zones: zs });
  h.App.ouvrir(ID);
  await h.avancer(20);
  if (o.programme) { h.App.panneau('programme'); await h.avancer(50); }
  if (o.zone !== false) { h.App.zone(0); await h.avancer(50); }
  return h;
}
const r = (h, nom) => h.texte(`#detail [data-r="${nom}"]`);
const chevron = (h, pas) => h.cliquer(`#detail [data-action="cible"][data-pas="${pas}"]`);

test('zone : le jour en cours (heure du socle), la nuit ensuite sans rampe ; cible du jour puis de la nuit, appuis rapprochés, envoi refusé', async () => {
  const h = await ecran();
  assert.equal(r(h, 'zlib'), 'Cible de jour · pas de 0,5°');
  assert.equal(r(h, 'zensuite'), 'Ensuite : nuit à 20:00, rampe de 0 min vers 26,0°');
  // Deux appuis : 32,5 puis 33 ; une seule commande, une seconde après le dernier.
  await chevron(h, '0.5');
  await chevron(h, '0.5');
  assert.equal(r(h, 'zcible'), '33,0°');
  h.etatRefuse = true;                                // la relecture qui suit échoue sans bruit
  await h.avancer(1100);
  assert.deepEqual(h.commandes('zone').map(c => [c.z, c.jour, c.nuit]), [[0, 33, undefined]]);
  assert.ok(h.aDit('Réglages enregistrés.'));
  // La nuit, choisie au segment ; le socle refuse.
  await h.cliquer('#detail [data-action="periode"][data-p="nuit"]');
  assert.equal(r(h, 'zlib'), 'Cible de nuit · pas de 0,5°');
  h.refus.zone = 'zone verrouillée';
  await chevron(h, '-0.5');
  await h.avancer(1100);
  assert.deepEqual(h.commandes('zone').at(-1).nuit, 25.5);
  assert.equal(h.messages.at(-1).texte, 'zone verrouillée');
  assert.equal(r(h, 'zcible'), '26,0°');              // la cible revient à celle du socle
});

// La nuit selon l'heure du socle, pas celle de la machine qui fait tourner le test :
// le jour en cours n'est pas seul couvert le matin, ni la nuit seule le soir.
test('zone : la nuit en cours (heure du socle), le jour ensuite ; la cible de la nuit enregistrée', async () => {
  const h = await ecran({ heure: '2026-11-20 22:00' });
  assert.equal(r(h, 'zlib'), 'Cible de nuit · pas de 0,5°');
  assert.equal(r(h, 'zensuite'), 'Ensuite : jour à 08:00, rampe de 0 min vers 32,0°');
  await chevron(h, '-0.5');
  h.etatRefuse = true;
  await h.avancer(1100);
  assert.deepEqual(h.commandes('zone').map(c => [c.z, c.jour, c.nuit]), [[0, undefined, 25.5]]);
  assert.ok(h.aDit('Réglages enregistrés.'));
  assert.equal(r(h, 'zcible'), '25,5°');
});

test('zone : les plages horaires décident (sans nom, puis « Matin » jusqu\'à midi), les chevrons le disent', async () => {
  const h = await ecran({ programme: { actif: true, weekend: false, semaine: [{ debut: 480, nom: 'Matin', consignes: [30, 26] }, { debut: 1200, nom: 'Nuit', consignes: [25, 22] }], weekEnd: [{ debut: 480, nom: 'Matin', consignes: [30, 26] }] } });
  assert.equal(r(h, 'zlib'), 'Consigne des plages horaires');
  assert.ok(h.$('#detail [data-r="zseg"] [data-action="panneau"][data-nom="plages"]'));
  await chevron(h, '0.5');
  assert.ok(h.aDit('Les plages horaires fixent les consignes'));
  assert.deepEqual(h.commandes('zone'), []);
  await h.publier(`terrarium/${ID}/zone1/etat`, zone(0, { ...JOURNEE, consigne: 30, plage: 'Matin', periode: 'jour', suivanteA: 720, suivante: 33 }));
  await h.avancer(50);
  assert.equal(r(h, 'zlib'), 'Consigne de la plage « Matin »');
  assert.equal(r(h, 'zensuite'), 'Ensuite, à 12:00 : rampe de 0 min vers 33,0°');
});

test('zone : socle partagé en lecture seule ; chevrons d\'un écran quitté (aucun socle ouvert, ou son accueil)', async () => {
  const lecture = await ecran({ partage: { droit: 'lecture' } });
  assert.equal(lecture.$('#detail [data-action="cible"]').getAttribute('aria-disabled'), 'true');
  await chevron(lecture, '0.5');
  assert.ok(lecture.aDit('lecture seule'));
  const vieux = '<button type="button" id="vieux" data-action="cible" data-pas="0.5"></button>';
  const h = await ecran({ zone: false });
  h.doc.body.insertAdjacentHTML('beforeend', vieux);
  await h.cliquer('#vieux');                          // l'accueil du socle : pas de champ de cible
  const k = creerApp({ stockage: { 'terrarium.config.v1': { broker: CONFIG_BROKER, socles: [{ id: ID, jeton: CODE }] } } });
  await k.avancer(10);
  k.doc.body.insertAdjacentHTML('beforeend', vieux);
  await k.cliquer('#vieux');                          // aucun socle ouvert
  for (const x of [h, k]) {
    await x.avancer(1100);
    assert.deepEqual(x.commandes('zone'), []);
    assert.deepEqual(x.erreursConsole, []);
  }
});

test('réglages : l\'autotune en cours se montre et s\'arrête ; journal en anglais (deux zones à la même minute, jours plus anciens), actualisé', async () => {
  const h = await ecran({ zones: [zone(0, { ...JOURNEE, autotune: true, plaque: false }), zone(1, { ...JOURNEE, plaque: false })], zone: false });
  h.App.panneau('reglages');
  await h.avancer(50);
  assert.ok(h.$('#detail [data-r="zo0"] [data-cmd="stop-autotune"]'));
  assert.ok(h.$('#detail [data-r="zo1"] [data-cmd="autotune"]'));
  // Plaque pas encore apprise (3.6) : dit à côté du bouton, sauf pendant l'apprentissage.
  assert.ok(!/pas encore apprise/.test(h.$('#detail [data-r="zo0"]').textContent), 'en cours d\'apprentissage : rien à ajouter');
  assert.match(h.$('#detail [data-r="zo1"]').textContent, /Réapprendre la plaque Plaque pas encore apprise : elle s'apprend seule/);
  let lent = false;
  const lignes = ['2026-11-20 09:00:00 | [PERIODE] Passage en jour, consigne 32.0 C', '2026-11-20 09:00:00 | [PERIODE] Passage en jour, consigne 27.5 C',
    '2026-10-02 11:00:00 | Mise a jour validee'];
  const en = await ecran({ langue: 'en', zone: false, journal: () => (lent ? null : { texte: lignes.join('\n') }) });
  en.App.panneau('journal');
  await en.avancer(100);
  assert.match(r(en, 'journal'), /32\.0° and 27\.5°/);
  assert.match(r(en, 'journal'), /2 October/);
  // Actualisé, le socle tardant : le bouton attend la réponse.
  lent = true;
  await en.cliquer('#detail [data-action="actualiserJournal"]');
  await en.avancer(20);
  assert.ok(en.$('#detail [data-action="actualiserJournal"][disabled]'));
});
