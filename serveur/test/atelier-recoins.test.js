'use strict';
/* L'atelier dans ses recoins : dossier, rapport et courbe d'un socle absent du
   registre ; rapport d'un rodage fini (borné à sa fin) avec les événements de
   la fenêtre ; résumé sans mesure ; état d'un socle à deux zones ; coffre
   appelé avec une méthode inconnue ; alertes groupées envoyées d'elles-mêmes
   après leur délai, même si la notification échoue ; journal par défaut.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { demarrerServeur } = require('../serveur');
const { Atelier, AlertesAtelier, resumeRapport } = require('../lib/atelier');

const ADMIN = 'jeton-atelier-recoins';
const ID = 'terraAT3L1E';
function attendreQue(condition, delaiMs = 5000) {
  const appelant = (new Error().stack.split('\n')[2] || '').trim();
  return new Promise((res, rej) => {
    const debut = Date.now();
    const t = setInterval(() => {
      if (condition()) { clearInterval(t); res(); } else if (Date.now() - debut > delaiMs) { clearInterval(t); rej(new Error(`délai dépassé (${appelant})`)); }
    }, 10);
  });
}
async function appel(port, methode, chemin, corps) {
  const r = await fetch(`http://127.0.0.1:${port}${chemin}`, { method: methode, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN}` },
    body: corps === undefined ? undefined : JSON.stringify(corps) });
  const texte = await r.text();
  let donnees = null;
  try { donnees = JSON.parse(texte); } catch (e) { /* texte */ }
  return { status: r.status, donnees, texte };
}

test('atelier : routes d\'un socle absent, rodage fini, coffre, alertes après délai', async t => {
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-atelier-recoins-'));
  const journal = [];
  const s = await demarrerServeur({ port: 0, portMqtt: 0, donnees, adminJeton: ADMIN, journal: m => journal.push(m), pushActif: true,
    envoyerPush: async () => {}, delaiAlertesAtelierMs: 30 });
  t.after(() => s.arreter());
  const P = s.port;
  for (const quoi of ['dossier', 'rodage', 'historique']) {
    const r = await appel(P, 'GET', `/api/atelier/socles/terraABSENT/${quoi}`);
    assert.equal(r.status, 404, quoi);
  }
  // Un rodage fini il y a une heure : son rapport s'arrête à sa fin, et compte les événements de la fenêtre.
  const debut = Date.now() - 3 * 3600000, fin = Date.now() - 3600000;
  const pts = [];
  for (let m = 0; m < 120; m++) pts.push([Math.floor(debut / 1000) + m * 60, 3000, 3000, 2600, 2600, 40, 30, 50, 40, 0, 0, -60, 150000, 600 + m * 60]);
  s.historique.fusionner(ID, pts);
  s.evenements.maintenant = () => debut + 600000;
  s.evenements.noter(ID, 'hors ligne');
  s.evenements.noter(ID, 'en ligne');
  s.evenements.maintenant = () => Date.now();
  s.evenements.noter(ID, 'redemarrage', { reset: 'WATCHDOG' });            // après la fin : pas dans le rapport
  s.atelier.ecrireSocle(ID, { etat: 'actif', etape: 4, rodage: { debut, fin, incidents: [], verdict: { ok: true, texte: 'réussi', t: fin + 1000, par: 'serveur' } } }, 0, 'atelier:noe');
  const rodage = (await appel(P, 'GET', `/api/atelier/socles/${ID}/rodage`)).donnees.rapport;
  assert.equal(rodage.fin, Math.floor(fin / 1000) * 1000, 'borné à la fin du rodage');
  assert.deepEqual([rodage.horsLigne, rodage.redemarrages], [1, 0], 'les événements de la fenêtre seulement');
  const courbe = await appel(P, 'GET', `/api/atelier/socles/${ID}/historique?depuis=${Math.floor(debut / 1000)}&jusqua=${Math.floor(fin / 1000)}`);
  assert.equal(courbe.status, 200);
  assert.ok(courbe.donnees.n >= 100);
  const dossier = (await appel(P, 'GET', `/api/atelier/socles/${ID}/dossier`)).donnees;
  assert.equal(dossier.id, ID);
  assert.ok(Array.isArray(dossier.dossier));
  // Le coffre : une méthode qu'il ne connaît pas.
  assert.equal((await appel(P, 'PATCH', `/api/atelier/socles/${ID}/secrets`, {})).status, 405);
  // L'état vu d'un socle à deux zones : dans l'ordre des zones.
  s.broker.flotte[ID] = { statut: 'en ligne', sante: { uptime: 10 }, santeRecue: Date.now(), zones: { 1: { temp: 26 }, 0: { temp: 30 } }, vu: Date.now() };
  assert.deepEqual(s.atelier.etatSocle(ID).zones.map(z => z.temp), [30, 26]);
  // Alertes : parties seules après leur délai ; une notification en panne ne les arrête pas.
  await appel(P, 'POST', '/api/admin/utilisateurs', { login: 'monteur', motDePasse: 'mot-de-passe-monteur' });
  await appel(P, 'POST', '/api/admin/utilisateurs/monteur/atelier', { atelier: true });
  s.comptes.ajouterAbonnementPush('monteur', { endpoint: 'https://push.exemple.fr/m', keys: { p256dh: 'x', auth: 'y' } }, 'banc');
  s.notifications.notifier = async () => { throw new Error('service de push injoignable'); };
  s.atelier.alertes.signaler({ socle: ID, type: 'pret', texte: 'rodage réussi' });
  await attendreQue(() => journal.some(m => /^atelier : 1 alerte\(s\) envoyée\(s\)/.test(m)));
});

test('atelier : journal par défaut, résumé d\'un rapport sans mesure', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-atelier-seul-'));
  const a = new Atelier(d, {});
  assert.doesNotThrow(() => a.journal('rien'));
  assert.equal(resumeRapport({ zones: [{ zone: 1, points: 0 }], seuils: { tolerance: 1 }, couverture: 0 }), '');
});

test('atelier : le verdict chiffré en une ligne ; des alertes qui ne partent pas le disent au journal', async () => {
  assert.equal(resumeRapport({ zones: [{ zone: 1, points: 120, dansTolerance: 98.5 }, { zone: 2, points: 0 }, { zone: 3, points: 4, dansTolerance: null }],
    seuils: { tolerance: 1 }, couverture: 99.2 }), ' ; zone 1 à ±1 °C 98,5 % du temps, zone 3 à ±1 °C — du temps ; mesures 99,2 % du rodage');
  // Une panne hors des envois eux-mêmes (comptes illisibles) : au journal, pas un rejet non traité qui ferait tomber le serveur.
  const journal = [];
  const alertes = new AlertesAtelier({ comptes: { equipeAtelier: () => { throw new Error('comptes illisibles'); } }, journal: m => journal.push(m), delaiMs: 5 });
  alertes.signaler({ socle: 'terraA1B2C3', type: 'pret', texte: 'rodage réussi' });
  await attendreQue(() => journal.length > 0);
  assert.deepEqual(journal, ['atelier : alertes non envoyées (comptes illisibles)']);
  alertes.arreter();
});
