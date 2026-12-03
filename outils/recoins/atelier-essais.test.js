'use strict';
/* L'atelier, étapes 3 et 4 : essais de chauffe (chaque verdict chiffré du
   socle, bilan à part ou incomplet, réponses sans message ni état, essai
   refusé sans motif, sans verdict, socle d'un lot plus rapide ou dans la
   norme, déjà en cours, sans rodage par réglage) ; retours en arrière
   impossibles ; rodage (durée par défaut, verdict « incident » de
   l'opérateur, état sans zones, suivi rapproché coupé à la fin, socle hors
   ligne à l'échéance, banc non relié).
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const banc = require('../banc-atelier');
const { attendre, jusqua, Broker, SocleBanc } = banc;

const ouvertes = [];
const creerAtelier = o => banc.creerAtelier({ ...o, avant: (w, e) => { ouvertes.push(w); if (o.avant) o.avant(w, e); } });
test.after(() => { for (const w of ouvertes) w.close(); });

const CLE = 'terrarium.atelier.v1';
const CODE = 'K7M2QXABCDEFGH2345678JKL';
const REGLAGES = { liaison: 'broker', ssid: 'AtelierBanc', rodageH: 1, broker: { ws: 'wss://broker.exemple.fr:8884/mqtt', hote: 'broker.exemple.fr', port: 8883, prefixe: 'terrarium', utilisateur: 'atelier' } };
const SECRETS = { 'terrarium.atelier.secrets': JSON.stringify({ brokerMdp: 'secretbroker', wifiMdp: 'motdepasse8' }) };
const fiche = (id, o = {}) => ({ id, lot: 'lot-a', cree: Date.now(), maj: Date.now(), etape: 3, etat: 'actif', echec: null, liaison: 'broker', code: CODE, proto: 4, firmware: '3.6.0',
  sondes: [{ zone: 1, rom: '28FF0000000000A1' }, { zone: 2, rom: '28FF0000000000B2' }], chauffe: [], rodage: null, expedition: null, journal: [], controles: { t: 1, par: 'noé', points: [] }, ...o });
const registre = (socles, reglages = REGLAGES) => JSON.stringify({ v: 1, reglages, lots: [{ id: 'lot-a', nom: 'A' }], lotCourant: 'lot-a', socles: Object.fromEntries(socles.map(s => [s.id, s])) });
async function atelier(socles, reglages) {
  const broker = new Broker();
  const a = creerAtelier({ broker, stockage: { [CLE]: registre(socles, reglages) }, session: SECRETS });
  await jusqua(() => a.A._connecte(), 2000);
  a.A._delais({ essai: 20, reponse: 1500 });
  await attendre(30);
  return { a, broker };
}
class SocleChoisi extends SocleBanc {
  commande(charge) {
    const d = JSON.parse(charge);
    const c = d.c ? JSON.parse(d.c) : d;
    const f = this.reponses && this.reponses[c.action];
    if (!f) return super.commande(charge);
    const r = f(c);
    if (r) this.repondre(c.req, r.ok !== false, r);
  }
}
const rec = (a, id) => a.A.registre().socles[id];
// Un essai dont le socle rend tout de suite ce qu'on veut : lancement (lance), puis
// l'état de l'essai (etat, une fonction de l'essai demandé).
function essaiChoisi(s, { lance = () => ({ message: 'Zone : chauffe seule, verdict des que sa sonde gagne 0.5 C' }), etat }) {
  let zone = 0;
  s.reponses = { ...(s.reponses || {}), essai: c => {
    if (c.z !== undefined) { zone = c.z + 1; return lance(c); }
    return etat(zone);
  } };
}
async function essais(a, id) {
  a.A.choisir(id);
  const sel = `#fiche [data-action="essais"][data-id="${id}"]`;
  await jusqua(() => a.$(sel), 3000);
  await a.cliquer(sel);
  await jusqua(() => !a.A.vif(id).tache, 6000);
  await attendre(30);
}

test('essais : chaque verdict chiffré du socle, bilan à part ou incomplet, réponses sans message ni état, refusé sans motif, sans verdict', async () => {
  const verdicts = [
    ['ok', { hausse: 0.6, secondes: 65, pente: 0.55, autre: 0.3 }, /l'autre sonde \+0[.,]3 °C \(plaques voisines \?\)/],
    ['echec', { hausse: 0.1, secondes: 600, pente: 0.01 }, /la plaque ne chauffe pas.*borne RX2 \(GPIO16\)/],
    ['inversees', { hausse: 0, secondes: 120, autre: 0.8 }, /c'est l'autre sonde qui a pris \+0[.,]8 °C : sondes ou tapis croisés\. Refais/],
    ['arrete', { depart: 30, hausse: 9.5, secondes: 300 }, /arrêté par sécurité à 39,5 °C|arrêté par sécurité à 39\.5 °C/],
    ['defaut', {}, /interrompu : la zone est passée en défaut/],
    ['annule', { hausse: 0.2, secondes: 30 }, /arrêté à la demande/],
    ['bizarre', {}, /pas de verdict/]];
  const socles = verdicts.map((_, i) => fiche(`terraE${i}E${i}E${i}`));
  const { a, broker } = await atelier(socles);
  for (let i = 0; i < verdicts.length; i++) {
    const [verdict, nombres, motif] = verdicts[i];
    const s = new SocleChoisi(broker, { id: socles[i].id, code: CODE, version: '3.6.0' });
    // Le premier rend son bilan à côté de l'état de l'essai (forme d'un firmware intermédiaire).
    essaiChoisi(s, { etat: z => (i === 0 ? { essai: { zone: 0, resultat: '' }, bilan: { zone: z, verdict, ...nombres } } : { essai: { zone: 0, resultat: '', bilan: { zone: z, verdict, ...nombres } } }) });
    s.enLigne();
    await essais(a, s.id);
    const c = rec(a, s.id).chauffe;
    assert.ok(c.length, `${verdict} : ${JSON.stringify(rec(a, s.id).echec)} ${a.texte('#message')}`);
    assert.match(c[0].texte, motif, `${verdict} : ${c[0].texte}`);
  }
  // Refus sans motif, réponses sans message ni état, zone en cours sans durée, verdict muet.
  const r2 = [fiche('terraF1F1F1'), fiche('terraF2F2F2')];
  const p = await atelier(r2);
  const s1 = new SocleChoisi(p.broker, { id: 'terraF1F1F1', code: CODE, version: '3.6.0' });
  essaiChoisi(s1, { lance: () => ({ ok: false }), etat: () => ({}) });
  s1.enLigne();
  await essais(p.a, 'terraF1F1F1');
  assert.match(rec(p.a, 'terraF1F1F1').echec.texte, /Zone 1 : essai refusé/);
  const s2 = new SocleChoisi(p.broker, { id: 'terraF2F2F2', code: CODE, version: '3.6.0' });
  let tours = 0;
  essaiChoisi(s2, { lance: () => ({}), etat: z => (++tours === 1 ? {} : tours === 2 ? { essai: { zone: z } } : { essai: { zone: 0 } }) });
  s2.enLigne();
  await essais(p.a, 'terraF2F2F2');
  assert.match(rec(p.a, 'terraF2F2F2').echec.texte, /Zone 1 : pas de verdict en 11 min\./);
  assert.ok(rec(p.a, 'terraF2F2F2').journal.some(l => /Essai de chauffe zone 1 : pas de verdict$/.test(l.texte)));
});

test('essais : bilan incomplet, lot plus rapide ou dans la norme, déjà en cours, sans rodage par réglage', async () => {
  const lot = n => Array.from({ length: n }, (_, i) => fiche(`terraL${i}L${i}L${i}`, { etape: 5, etat: 'pret', chauffe: [{ zone: 1, ok: true, pente: 0.5 }, { zone: 2, ok: true, pente: 0.5 }] }));
  const sans = fiche('terraL9L9L9', { etape: 5, etat: 'pret', chauffe: undefined });
  const cibles = [fiche('terraR1R1R1'), fiche('terraN1N1N1'), fiche('terraI1I1I1')];
  const { a, broker } = await atelier([...lot(4), sans, ...cibles], { ...REGLAGES, sansRodage: true });
  // Bien plus rapide que le lot : signalé ; dans la norme : rien.
  for (const [id, pente, motif] of [['terraR1R1R1', 1.5, /nettement plus rapide que le lot/], ['terraN1N1N1', 0.55, /^\+0[.,]6 °C en 1 min 05 s, soit 0\.55 °C\/min$/]]) {
    const s = new SocleChoisi(broker, { id, code: CODE, version: '3.6.0' });
    essaiChoisi(s, { etat: z => ({ essai: { zone: 0, bilan: { zone: z, verdict: 'ok', hausse: 0.6, secondes: 65, pente } } }) });
    s.enLigne();
    await essais(a, id);
    assert.match(rec(a, id).chauffe[0].texte, motif);
    assert.equal(rec(a, id).etat, 'pret');                         // sans rodage : directement à l'étiquette
  }
  // Un bilan sans nombres : zéros ; un second clic pendant l'essai ne relance rien.
  const s = new SocleChoisi(broker, { id: 'terraI1I1I1', code: CODE, version: '3.6.0' });
  essaiChoisi(s, { etat: z => ({ essai: { zone: 0, bilan: { zone: z, verdict: 'ok' } } }) });
  s.enLigne();
  a.A.choisir('terraI1I1I1');
  await jusqua(() => a.$('#fiche [data-action="essais"][data-id="terraI1I1I1"]'), 3000);
  const b = a.$('#fiche [data-action="essais"][data-id="terraI1I1I1"]');
  b.click(); b.click();
  await jusqua(() => !a.A.vif('terraI1I1I1').tache, 6000);
  assert.deepEqual([rec(a, 'terraI1I1I1').chauffe[0].hausse, rec(a, 'terraI1I1I1').chauffe[0].secondes, rec(a, 'terraI1I1I1').chauffe[0].pente], [0, 0, 0]);
});

test('retours en arrière impossibles, rodage seul hors ligne ; rodage : durée par défaut, verdict « incident », état sans zones, suivi coupé, hors ligne ou banc non relié à l\'échéance', async () => {
  const fin = Date.now() - 1000;
  const socles = [
    fiche('terraP1P1P1', { etat: 'pret', etape: 5, expedition: { verifie: true } }),
    fiche('terraP2P2P2', { etape: 2 }),
    fiche('terraP3P3P3', { etape: 2, code: undefined }),
    fiche('terraD1D1D1', { etape: 4, rodage: { debut: Date.now() - 7200000, fin, incidents: [], verdict: null } }),
    fiche('terraD2D2D2', { etape: 4, rodage: { debut: Date.now() - 7200000, fin, incidents: [], verdict: null, suivi: true } }),
    fiche('terraD3D3D3', { etape: 4, rodage: { debut: Date.now() - 7200000, fin, incidents: [], verdict: null } })];
  const { a, broker } = await atelier(socles, { ...REGLAGES, rodageH: 0 });
  // Des boutons d'une fiche d'avant : le socle n'est plus dans l'état voulu, rien ne se passe.
  for (const [action, id] of [['refaire-essais', 'terraP1P1P1'], ['revoir-sondes', 'terraP2P2P2'], ['rodage-seul', 'terraP3P3P3']]) {
    a.A.choisir(id);
    await attendre(30);
    a.$('#fiche').insertAdjacentHTML('beforeend', `<button data-action="${action}" data-id="${id}">x</button>`);
    await a.cliquer(`#fiche [data-action="${action}"][data-id="${id}"]`);
  }
  assert.equal(rec(a, 'terraP1P1P1').etat, 'pret');
  assert.equal(rec(a, 'terraP2P2P2').etape, 2);
  assert.equal(rec(a, 'terraP3P3P3').etape, 2);
  // Verdict « incident » de l'opérateur.
  a.A.choisir('terraD1D1D1');
  await attendre(30);
  a.$('#fiche').insertAdjacentHTML('beforeend', '<button data-action="manuel-rodage-ko" data-id="terraD1D1D1">x</button>');
  await a.cliquer('#fiche [data-action="manuel-rodage-ko"][data-id="terraD1D1D1"]');
  assert.equal(rec(a, 'terraD1D1D1').rodage.verdict.texte, 'Incident constaté par l\'opérateur');
  // À l'échéance : un état sans zones, le suivi rapproché du rodage coupé (3.6) ; un socle muet.
  const d2 = new SocleChoisi(broker, { id: 'terraD2D2D2', code: CODE, version: '3.6.0', connaitSuivi: true, uptime: 9000 });
  d2.reponses = { etat: c => ({ uptime: 9000 }) };
  d2.suivi = { periode: 5, jours: 45, jusqua: Math.floor(Date.now() / 1000) + 86400 };
  d2.enLigne();
  broker.publier('terrarium/terraD2D2D2/sante', JSON.stringify({ proto: 4, uptime: 9000, version: '3.6.0', suivi: d2.suivi }), true);
  broker.publier('terrarium/terraD3D3D3/statut', 'en ligne', true);
  await attendre(80);
  a.A._delais({ reponse: 150 });
  await a.A._surveiller();
  await jusqua(() => rec(a, 'terraD2D2D2').rodage.verdict, 3000);
  assert.equal(rec(a, 'terraD2D2D2').rodage.verdict.ok, true);
  await jusqua(() => d2.suiviRegle >= 1, 3000);
  await a.A._surveiller();                                         // verdict posé, suivi encore actif : coupé
  assert.equal(rec(a, 'terraD3D3D3').rodage.verdict, null);       // muet : on réessaiera
  // Démarrer un rodage avec une durée nulle dans les réglages : 24 h.
  a.A.choisir('terraD3D3D3');
  await attendre(30);
  a.$('#fiche').insertAdjacentHTML('beforeend', '<button data-action="recommencer" data-id="terraD3D3D3">x</button>');
  await a.cliquer('#fiche [data-action="recommencer"][data-id="terraD3D3D3"]');
  const ro = rec(a, 'terraD3D3D3').rodage;
  assert.equal(ro.fin - ro.debut, 24 * 3600000);
});

test('rodage à l\'échéance, banc non relié : rien n\'est conclu', async () => {
  const muet = new Broker();
  const { EventEmitter } = require('events');
  muet.connect = () => { const c = new EventEmitter(); Object.assign(c, { connected: false, subscribe() {}, unsubscribe() {}, publish() {}, end() {} }); return c; };
  const r = fiche('terraU1U1U1', { etape: 4, rodage: { debut: Date.now() - 7200000, fin: Date.now() - 1, incidents: [], verdict: null } });
  const a = creerAtelier({ broker: muet, stockage: { [CLE]: registre([r]) }, session: SECRETS });
  await attendre(40);
  await a.A._surveiller();
  assert.equal(rec(a, 'terraU1U1U1').rodage.verdict, null);
});
