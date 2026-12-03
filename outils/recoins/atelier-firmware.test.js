'use strict';
/* L'atelier et l'installation du firmware (moteur remplacé par le banc) :
   chaque échec du moteur expliqué (carte non classique, firmware introuvable,
   écriture interrompue, autre, avec ou sans message), états sans détails,
   écriture sans taille, carte neuve (effacement), fenêtre de secours (son
   moteur ne se charge pas ici), installation qui n'a rien changé, socle muet
   ensuite, carte muette sans firmware publié ; identité illisible à l'étape
   5 ; barre de l'installation (préparation, effacement, temps restant).
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const banc = require('../banc-atelier');
const { attendre, jusqua, ConsoleSocle, Broker } = banc;

const ouvertes = [];
const creerAtelier = o => banc.creerAtelier({ ...o, avant: (w, e) => { ouvertes.push(w); if (o.avant) o.avant(w, e); } });
test.after(() => { for (const w of ouvertes) w.close(); });

const CLE = 'terrarium.atelier.v1';
const manifeste = version => async url => (/firmware\/manifest\.json$/.test(url)
  ? { ok: true, status: 200, json: async () => ({ name: 'Socle chauffant', version, builds: [{ chipFamily: 'ESP32', parts: [] }] }) }
  : { ok: false, status: 404, json: async () => ({}) });
async function poste(version = '3.6.0', o = {}) {
  const a = creerAtelier({ broker: new Broker(), fetch: version ? manifeste(version) : async () => ({ ok: false, status: 404, json: async () => ({}) }),
    stockage: { [CLE]: JSON.stringify({ v: 1, reglages: { liaison: 'aucune', ssid: '' }, lots: [{ id: 'lot-a', nom: 'A' }], lotCourant: 'lot-a', socles: o.socles || {} }) } });
  await attendre(30);
  return a;
}
async function lancer(a, c) {
  a.brancher(c);
  await a.cliquer('[data-action="nouveau"]');
  if (a.$('#fiche [data-action="console"]')) await a.cliquer('#fiche [data-action="console"]');
}
const fini = a => !a.A.procedure() || a.A.procedure().coches.some(x => x.etat === 'echec');

test('échecs du moteur, chacun expliqué ; états sans détails, écriture sans taille', async () => {
  for (const [details, message, motif] of [
    [{ error: 'not_supported', details: 'ESP32-C3' }, '', /n'est pas un ESP32 classique \(ESP32-C3\)/],
    [{ error: 'not_supported' }, 'puce inconnue', /n'est pas un ESP32 classique \(puce inconnue\)/],
    [{ error: 'not_supported' }, '', /n'est pas un ESP32 classique \(\?\)/],
    [{ error: 'failed_firmware_download' }, 'HTTP 404', /Firmware publié introuvable \(HTTP 404\)/],
    [{ error: 'failed_firmware_download' }, '', /téléchargement impossible/],
    [{ error: 'write_failed' }, 'timeout', /Écriture interrompue \(timeout\)/],
    [{ error: 'write_failed' }, '', /Écriture interrompue \(raison inconnue\)/],
    [undefined, 'autre chose', /Installation interrompue : autre chose/],
    [undefined, '', /Installation interrompue : raison inconnue/]]) {
    const a = await poste();
    a.A._installateur(async (port, o) => {
      o.suivre(null);                                                  // un état vide : ignoré
      o.suivre({ state: 'initializing' });                             // sans message ni détails
      o.suivre({ state: 'writing', details: {} });                     // écriture sans taille
      return { state: 'error', message, ...(details ? { details } : {}) };
    });
    await lancer(a, new ConsoleSocle({ id: 'terraF1F1F1', firmware: '3.5.0' }));
    await jusqua(() => motif.test(a.texte('#fiche')), 6000);
    assert.match(a.texte('#fiche'), motif);
  }
});

test('carte neuve : effacement, barre (préparation, effacement, temps restant) ; installation qui n\'a rien changé ; socle muet ensuite', async () => {
  // Une carte muette (vierge) : effacée avant l'écriture ; la barre suit chaque phase.
  const a = await poste();
  const c = new ConsoleSocle({ id: 'terraG1G1G1', vierge: true });
  let relacher;
  const vus = [];
  a.A._installateur(async (port, o) => {
    vus.push(o.effacer);
    o.suivre({ state: 'preparing', message: 'Preparing installation...', details: { done: false } });
    await attendre(80);
    vus.push(a.texte('#fiche .barre'));
    o.suivre({ state: 'erasing', message: 'Erasing...', details: { done: false } });
    await attendre(80);
    vus.push(a.texte('#fiche .barre'));
    o.suivre({ state: 'writing', message: 'Writing', details: { bytesTotal: 1000000, bytesWritten: 10000, percentage: 1 } });
    await attendre(1200);
    o.suivre({ state: 'writing', message: 'Writing', details: { bytesTotal: 1000000, bytesWritten: 60000, percentage: 6 } });
    await attendre(80);
    vus.push(a.texte('#fiche .barre'));
    await new Promise(r => { relacher = r; });
    c.vierge = false;
    return { state: 'finished' };
  });
  await lancer(a, c);
  await jusqua(() => relacher, 8000);
  assert.equal(vus[0], true);
  assert.match(vus[1], /téléchargement/);
  assert.match(vus[2], /effacement de la mémoire/);
  assert.match(vus[3], /encore .* environ/);
  relacher();
  await jusqua(() => (a.A.registre().socles.terraG1G1G1 || {}).etape === 2 || fini(a), 8000);
  // L'installation se dit finie, mais le socle est resté à l'ancienne version.
  const b = await poste();
  b.A._installateur(async () => ({ state: 'finished' }));
  await lancer(b, new ConsoleSocle({ id: 'terraG2G2G2', firmware: '3.5.0' }));
  await jusqua(() => /toujours en 3\.5\.0/.test(b.texte('#fiche')), 8000);
  assert.match(b.texte('#fiche'), /toujours en 3\.5\.0/);
  // Après l'installation, plus rien ne répond.
  const d = await poste();
  const c3 = new ConsoleSocle({ id: 'terraG3G3G3', firmware: '3.5.0' });
  d.A._installateur(async () => { c3.vierge = true; return { state: 'finished' }; });
  d.A._delais({ essaisIdentite: 1, identite: 150 });
  await lancer(d, c3);
  await jusqua(() => /Après l'installation, le socle ne répond pas/.test(d.texte('#fiche')), 8000);
  assert.match(d.texte('#fiche'), /Après l'installation, le socle ne répond pas/);
});

test('fenêtre de secours (son moteur ne se charge pas ici), carte muette sans firmware publié, firmware sans version, identité illisible à l\'étape 5', async () => {
  // Après un échec, la fenêtre d'ESP Web Tools en secours : son moteur ne se charge pas dans ce banc, l'échec est dit.
  const a = await poste();
  a.A._installateur(async () => ({ state: 'error', message: '', details: { error: 'failed_initialize' } }));
  await lancer(a, new ConsoleSocle({ id: 'terraH1H1H1', firmware: '3.5.0' }));
  await jusqua(() => a.$('#fiche [data-action="console-fenetre"]'), 6000);
  await a.cliquer('#fiche [data-action="console-fenetre"]');
  await jusqua(() => /fenêtre d'ESP Web Tools, « Install »/.test(a.texte('#message')), 4000);
  await jusqua(() => fini(a), 6000);
  // Carte muette, aucun firmware publié : rien à installer.
  const b = await poste(null);
  b.A._delais({ essaisIdentite: 1, identite: 150 });
  await lancer(b, new ConsoleSocle({ id: 'terraH2H2H2', vierge: true }));
  await jusqua(() => /aucun firmware publié n'est à installer/.test(b.texte('#fiche')), 6000);
  assert.match(b.texte('#fiche'), /aucun firmware publié n'est à installer/);
  // Un firmware qui ne dit pas sa version : à mettre à jour.
  const d = await poste();
  d.A._installateur(async () => ({ state: 'error', message: 'stop' }));
  const c = new ConsoleSocle({ id: 'terraH3H3H3' });
  c.ligne = function (l) { if (l === 'version') { this.recu.push(l); return; } return ConsoleSocle.prototype.ligne.call(this, l); };
  d.A._delais({});
  await lancer(d, c);
  await jusqua(() => /firmware \?, plus ancien que celui publié|Installation interrompue : stop/.test(d.texte('#fiche')), 12000);
  // L'étape 5 par l'USB, carte muette : l'identité ne se lit pas.
  const socles = { terraH4H4H4: { id: 'terraH4H4H4', lot: 'lot-a', cree: 1, maj: 1, etape: 5, etat: 'pret', liaison: 'aucune', code: 'K7M2QXABCDEFGH2345678JKL', web: { utilisateur: 'admin', motDePasse: 'x' }, ap: { ssid: 's', motDePasse: 'p' }, journal: [], sondes: [], chauffe: [] } };
  const e = await poste('3.6.0', { socles });
  e.A._delais({ essaisIdentite: 1, identite: 150 });
  e.brancher(new ConsoleSocle({ id: 'terraH4H4H4', vierge: true }));
  e.w.document.body.insertAdjacentHTML('beforeend', '<button id="b5" data-action="preparer" data-id="terraH4H4H4">x</button>');
  await e.cliquer('#b5');
  await jusqua(() => /Le socle ne répond pas à « jeton »/.test(e.texte('#message')), 6000);
  assert.match(e.texte('#message'), /Le socle ne répond pas à « jeton »/);
});
