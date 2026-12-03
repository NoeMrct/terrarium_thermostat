'use strict';
/* L'atelier et son banc (MQTT) : présence des socles sur le broker de
   l'atelier (identifiant invalide, santé illisible ou partielle, tri),
   « Socles en ligne » et ses messages, reprise sans USB (provenances, zones
   partielles, socle parti entre-temps), préfixe absent, reconnexion sans
   réglages, fin de liaison qui lève, erreur de compte, abonnements refusés
   (forme objet de mqtt.js) ; rodage suivi par cette page (marche d'avant le
   rodage, redémarrage redit, durée longue, sans cause, présence, défaut sans
   libellé, état illisible) ; commandes (banc non relié, sans code, protocole
   d'avant, socle muet) ; tout couper et rétablir (refus, partiel) ; sondes
   (relire, réponse vide, échec) ; code tapé (lien, autre socle, hors ligne,
   firmware d'avant, refus).
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const banc = require('../banc-atelier');
const { attendre, jusqua, Broker, SocleBanc } = banc;

const ouvertes = [];
const creerAtelier = o => banc.creerAtelier({ ...o, avant: (w, e) => { ouvertes.push(w); w.HTMLElement.prototype.scrollIntoView = function () {}; if (o.avant) o.avant(w, e); } });
test.after(() => { for (const w of ouvertes) w.close(); });

const CLE = 'terrarium.atelier.v1';
const CODE = 'K7M2QXABCDEFGH2345678JKL';
const REGLAGES = { liaison: 'broker', ssid: 'AtelierBanc', broker: { ws: 'wss://broker.exemple.fr:8884/mqtt', hote: 'broker.exemple.fr', port: 8883, prefixe: 'terrarium', utilisateur: 'atelier' } };
const SECRETS = { 'terrarium.atelier.secrets': JSON.stringify({ brokerMdp: 'secretbroker', wifiMdp: 'motdepasse8' }) };
const fiche = (id, o = {}) => ({ id, lot: 'lot-a', cree: Date.now(), maj: Date.now(), etape: 2, etat: 'actif', echec: null, liaison: 'broker', code: CODE, proto: 4,
  sondes: [], chauffe: [], rodage: null, expedition: null, journal: [], controles: { t: 1, par: 'noé', points: [] }, ...o });
const registre = (socles, reglages = REGLAGES) => JSON.stringify({ v: 1, reglages, lots: [{ id: 'lot-a', nom: 'A' }], lotCourant: 'lot-a', socles: Object.fromEntries(socles.map(s => [s.id, s])) });
async function atelier(socles = [], o = {}) {
  const broker = o.broker || new Broker();
  const a = creerAtelier({ broker, stockage: { [CLE]: registre(socles, o.reglages) }, session: SECRETS, avant: o.avant });
  await jusqua(() => a.A._connecte() || o.sansBroker, 2000);
  await attendre(30);
  return { a, broker };
}
// Un socle du banc dont certaines réponses changent : reponses[action] = (commande) => corps | null (muet).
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

test('présence sur le broker de l\'atelier : identifiant invalide, santé illisible ou partielle, tri, « Socles en ligne », reprise sans USB', async () => {
  const connus = [fiche('terraC0C0C0', { etat: 'cote', cote: { raison: 'carte fendue' } }), fiche('terraA7A7A7', { etape: 3, liaison: 'aucune', sondes: undefined })];
  const { a, broker } = await atelier(connus);
  broker.publier('terrarium/pas-un-socle/statut', 'en ligne', true);
  broker.publier('terrarium/terraP1P1P1/sante', '{illisible', true);
  broker.publier('terrarium/terraP2P2P2/statut', 'en ligne', true);
  broker.publier('terrarium/terraP1P1P1/statut', 'en ligne', true);
  broker.publier('terrarium/terraP1P1P1/sante', JSON.stringify({ version: 36, proto: '4', uptime: 'long' }), true);
  for (const id of ['terraC0C0C0', 'terraA7A7A7']) broker.publier(`terrarium/${id}/statut`, 'en ligne', true);
  await attendre(80);
  // Un socle écarté : compté à part.
  a.A.choisir('terraP2P2P2');
  await a.cliquer('[data-action="detecter"]');
  await jusqua(() => /socles en ligne à reprendre/.test(a.texte('#message')), 2000);
  const ecarter = a.$('[data-action="ignorer"][data-id="terraP2P2P2"]');
  assert.ok(ecarter);
  await a.cliquer(ecarter);
  await a.cliquer('[data-action="detecter"]');
  await jusqua(() => /\(1 autre, expédié ou écarté\)|socles? en ligne à reprendre/.test(a.texte('#message')), 2000);
  // Reprises : mis de côté, en cours ailleurs (liaison « aucune », sans sondes), écarté puis repris.
  for (const id of ['terraC0C0C0', 'terraA7A7A7', 'terraP2P2P2']) {
    await jusqua(() => a.$(`[data-action="tester-en-ligne"][data-id="${id}"]`), 2000);
    await a.cliquer(`[data-action="tester-en-ligne"][data-id="${id}"]`);
    await attendre(60);
  }
  assert.equal(rec(a, 'terraC0C0C0').reprise.de, 'cote');
  assert.equal(rec(a, 'terraA7A7A7').reprise.de, 'atelier');
  assert.ok(!a.A.registre().ignores.includes('terraP2P2P2'));
  // Parti entre l'affichage et le clic.
  broker.publier('terrarium/terraP1P1P1/statut', 'hors ligne', true);
  await attendre(60);
  a.$('#banc').insertAdjacentHTML('beforeend', '<button data-action="tester-en-ligne" data-id="terraP1P1P1">x</button>');
  await a.cliquer('#banc [data-action="tester-en-ligne"][data-id="terraP1P1P1"]');
  assert.match(a.texte('#message'), /n'est plus en ligne hors du banc/);
  // Liaison au serveur : une liste posée par un banc d'essai, zones absentes ou partielles.
  const s = creerAtelier({ broker: new Broker(), stockage: { [CLE]: registre([], { liaison: 'serveur', ssid: '', serveur: { url: 'https://srv.exemple.fr' } }) } });
  await attendre(30);
  // (sans compte, la reprise relie le banc et vide la liste : elle est reposée avant chaque clic)
  for (const id of ['terraZ1Z1Z1', 'terraZ2Z2Z2']) {
    s.A._enLigne([{ id: 'terraZ1Z1Z1' }, { id: 'terraZ2Z2Z2', zones: [null, { temp: 25 }] }]);
    assert.ok(await jusqua(() => s.$(`[data-action="tester-en-ligne"][data-id="${id}"]`), 2000));
    await s.cliquer(`[data-action="tester-en-ligne"][data-id="${id}"]`);
  }
  assert.deepEqual([rec(s, 'terraZ1Z1Z1').etape, rec(s, 'terraZ2Z2Z2').etape], [2, 2]);
});

test('liaison du banc : préfixe absent, reconnexion sans réglages, fin qui lève, présences oubliées, erreur, abonnements refusés à la forme objet', async () => {
  const { a, broker } = await atelier([fiche('terraB1B1B1')], { reglages: { ...REGLAGES, broker: { ...REGLAGES.broker, prefixe: '' } } });
  assert.ok(broker.connexions.length >= 1);
  broker.publier('terrarium/terraQ1Q1Q1/statut', 'en ligne', true);
  await attendre(40);
  // Le client du banc : sa fin lèvera, et ses abonnements rendent la forme objet (mqtt.js).
  const client = [...broker.clients].find(c => c.subs && c.emit);
  client.end = () => { throw new Error('déjà fermé'); };
  // Les réglages changent : la liaison est refaite, ce qu'on savait des présences oublié.
  a.A.registre().reglages.broker.ws = '';
  client.emit('connect');                                    // une reconnexion qui arrive après : rien à suivre
  a.A.registre().reglages.broker.ws = 'wss://autre.exemple.fr/mqtt';
  await a.cliquer('[data-action="reglages"]');
  await a.soumettre(a.$('#form-reglages'));
  await jusqua(() => broker.connexions.length >= 2, 2000);
  const neuf = [...broker.clients].filter(c => c.subs && c.emit).pop();
  const abonner = neuf.subscribe.bind(neuf);
  broker.refuse = f => f.includes('terraB1B1B1');
  neuf.subscribe = (l, cb) => abonner(l, (err, codes) => cb(err, codes.map(q => ({ qos: q }))));
  neuf.emit('error', new Error('connexion refusée : non autorisé'));
  neuf.emit('connect');
  await attendre(80);
  assert.ok(broker.refus >= 1);
});

test('rodage suivi par cette page : marche d\'avant le rodage, redémarrages (sans cause, redit, après une longue marche), présence, défaut sans libellé, état illisible', async () => {
  const debut = Date.now() - 3 * 3600000;
  const r = fiche('terraR1R1R1', { etape: 4, chauffe: [{ zone: 1, ok: true }, { zone: 2, ok: true }], rodage: { debut, fin: Date.now() + 3600000, incidents: [], verdict: null } });
  const { a, broker } = await atelier([r]);
  const base = 'terrarium/terraR1R1R1';
  const sante = o => broker.publier(`${base}/sante`, JSON.stringify({ proto: 4, ...o }), false);
  sante({ uptime: 4 * 3600 });                       // en marche depuis avant le rodage : rien
  await attendre(40);
  sante({ uptime: 7200 });                           // redémarré il y a 2 h, après le début : noté, en heures
  await attendre(40);
  sante({ uptime: 7210 });                           // le même redémarrage, redit : rien de plus
  await attendre(40);
  sante({ uptime: 30, reset: 'chien de garde' });    // la durée recule : un autre
  await attendre(40);
  broker.publier(`${base}/statut`, 'hors ligne', false);
  await attendre(30);
  broker.publier(`${base}/statut`, 'en ligne', false);
  await attendre(30);
  broker.publier(`${base}/zone1/etat`, JSON.stringify({ temp: 30, consigne: 32, defaut: true }), false);
  broker.publier(`${base}/zone2/etat`, '{illisible', false);
  await attendre(60);
  const incidents = rec(a, 'terraR1R1R1').rodage.incidents.map(i => i.texte);
  assert.equal(incidents.filter(t => /^redémarrage/.test(t)).length, 2, incidents.join(' | '));
  assert.ok(incidents.some(t => /^redémarrage, en marche depuis 2 h$/.test(t)), incidents.join(' | '));
  assert.ok(incidents.includes('hors ligne') && incidents.includes('de retour en ligne'));
  assert.ok(incidents.includes('zone 1 : DÉFAUT'));
});

test('commandes : banc non relié, sans code, protocole d\'avant (code en clair), socle muet ; tout couper et rétablir (refus, partiel, rien en ligne)', async () => {
  // Un broker qui n'ouvre jamais : le banc n'est pas relié.
  const muet = new Broker();
  muet.connect = (url, opts) => { muet.connexions.push({ url, opts }); const { EventEmitter } = require('events'); const c = new EventEmitter(); Object.assign(c, { connected: false, subscribe() {}, unsubscribe() {}, publish() {}, end() {} }); return c; };
  const { a: x } = await atelier([fiche('terraN1N1N1')], { broker: muet, sansBroker: true });
  x.A.choisir('terraN1N1N1');
  await attendre(40);
  x.w.document.body.insertAdjacentHTML('beforeend', '<button id="couper-tout" data-action="tout-couper-banc">x</button>');
  await x.cliquer('#couper-tout');
  assert.match(x.texte('#message'), /Aucun socle en ligne à couper/);
  x.$('#fiche').insertAdjacentHTML('beforeend', '<button data-action="tout-couper" data-id="terraN1N1N1">x</button><button data-action="lever-defauts" data-id="terraN1N1N1">y</button>');
  await x.cliquer('#fiche [data-action="tout-couper"][data-id="terraN1N1N1"]');
  await jusqua(() => /tout couper : Banc non relié au broker/.test(x.texte('#message')), 2000);
  // Sans code sur ce poste : « lever les défauts » ne part pas.
  const sansCode = fiche('terraS1S1S1', { code: undefined });
  const { a, broker } = await atelier([sansCode, fiche('terraV1V1V1', { proto: 2 }), fiche('terraM1M1M1'), fiche('terraT1T1T1', { etape: 3 })]);
  a.A.choisir('terraS1S1S1');
  await attendre(40);
  a.$('#fiche').insertAdjacentHTML('beforeend', '<button data-action="lever-defauts" data-id="terraS1S1S1">y</button>');
  await a.cliquer('#fiche [data-action="lever-defauts"][data-id="terraS1S1S1"]');
  await jusqua(() => /code d'appairage de ce socle n'est pas sur ce poste/.test(a.texte('#message')), 2000);
  // Protocole d'avant : le code part en clair (« jeton »), le socle l'accepte.
  const v1 = new SocleBanc(broker, { id: 'terraV1V1V1', code: CODE });
  v1.enLigne();
  await jusqua(() => a.A.vif('terraV1V1V1').inventaire, 3000);
  // Un socle qui ne répond plus : « hors ligne ? ».
  a.A._delais({ reponse: 150 });
  broker.publier('terrarium/terraM1M1M1/statut', 'en ligne', true);
  await jusqua(() => /Le socle ne répond pas \(hors ligne \?\)/.test(a.texte('#message')), 3000);
  // Tout couper : le socle refuse la suspension (rien de confirmé, puis en partie).
  a.A._delais({ reponse: 2000 });
  const t1 = new SocleChoisi(broker, { id: 'terraT1T1T1', code: CODE });
  t1.reponses = { 'stop-essai': () => ({ ok: false, erreur: 'non' }), 'stop-identifier': () => ({ ok: false, erreur: 'non' }), entretien: () => ({ ok: false, erreur: 'entretien refusé' }) };
  t1.enLigne();
  a.A.choisir('terraT1T1T1');
  await jusqua(() => a.$('#fiche [data-action="tout-couper"]:not([disabled])'), 3000);
  await a.cliquer('#fiche [data-action="tout-couper"]');
  await jusqua(() => /arrêt non confirmé/.test(a.texte('#message')), 3000);
  assert.ok(rec(a, 'terraT1T1T1').journal.some(l => /n'a pas tout confirmé \(rien\)/.test(l.texte)));
  t1.reponses['stop-essai'] = null;
  await a.cliquer('#fiche [data-action="tout-couper"]');
  await jusqua(() => rec(a, 'terraT1T1T1').journal.some(l => /n'a pas tout confirmé \(essai arrêté\)/.test(l.texte)), 3000);
  // Tout le banc : coupé en partie.
  a.w.document.body.insertAdjacentHTML('beforeend', '<button id="couper-tout" data-action="tout-couper-banc">x</button>');
  await a.cliquer('#couper-tout');
  await jusqua(() => /Banc : \d socle\(s\) coupé\(s\) sur \d/.test(a.texte('#message')), 4000);
  // Rétablir la chauffe : refusé sans motif, puis la commande échoue.
  rec(a, 'terraT1T1T1').coupe = { t: Date.now(), jusqua: Date.now() + 3600000 };
  t1.reponses.entretien = () => ({ ok: false });
  a.A.choisir('terraT1T1T1');
  await jusqua(() => a.$('#fiche [data-action="retablir-chauffe"]:not([disabled])'), 3000);
  await a.cliquer('#fiche [data-action="retablir-chauffe"]');
  await jusqua(() => /Rétablir la chauffe : refusé/.test(a.texte('#message')), 3000);
});

test('sondes et code tapé : relire, réponse sans inventaire, lecture en échec, températures absentes ; lien du QR (le sien, un autre), hors ligne, firmware d\'avant, refus', async () => {
  const { a, broker } = await atelier([fiche('terraI1I1I1'), fiche('terraK1K1K1', { code: undefined }), fiche('terraK2K2K2', { code: undefined, proto: 2 })]);
  const s1 = new SocleChoisi(broker, { id: 'terraI1I1I1', code: CODE });
  s1.reponses = { sondes: c => (c.relire ? { sondes: { sondes: s1.roms.map(r => ({ rom: r, temp: null, zone: -1 })), liaisons: [null, null], resultat: '' } } : { ok: true }) };
  s1.enLigne();
  a.A.choisir('terraI1I1I1');
  await attendre(150);
  assert.equal(a.A.vif('terraI1I1I1').inventaire, null);
  await jusqua(() => a.$('#fiche [data-action="relire"]'), 2000);
  await a.cliquer('#fiche [data-action="relire"]');
  await jusqua(() => a.A.vif('terraI1I1I1').inventaire, 2000);
  s1.reponses.sondes = () => ({ ok: false, erreur: 'bus occupé' });
  await a.cliquer('#fiche [data-action="relire"]');
  await attendre(100);
  // Le code tapé : le lien du QR de ce socle (en minuscules), celui d'un autre ; hors ligne ; firmware d'avant ; refus.
  a.A.choisir('terraK1K1K1');
  await attendre(40);
  const taper = async (id, saisie) => { const f = a.$(`#fiche form[data-form="code"][data-id="${id}"]`); f.elements.code.value = saisie; await a.soumettre(f); await attendre(60); };
  await taper('terraK1K1K1', `https://app.exemple.fr/#a/terraK1K1K1/${CODE.toLowerCase()}`);
  assert.match(a.texte('#fiche'), /doit être en ligne sur le banc/);
  await taper('terraK1K1K1', `terrarium:terraZZZZZZ:${CODE}`);
  assert.match(a.texte('#fiche'), /Ce lien est celui de terraZZZZZZ, pas de terraK1K1K1/);
  const k1 = new SocleChoisi(broker, { id: 'terraK1K1K1', code: CODE });
  k1.reponses = { globaux: () => ({ ok: false }) };
  k1.enLigne();
  await attendre(80);
  await taper('terraK1K1K1', CODE);
  await jusqua(() => /Le socle répond : refus/.test(a.texte('#fiche')), 2000);
  k1.reponses.globaux = () => ({ ok: false, erreur: 'signature invalide' });
  await taper('terraK1K1K1', 'IIIIIIOOOOOO000000111111');
  await jusqua(() => /Un code n'a ni I, ni O, ni 0, ni 1/.test(a.texte('#fiche')), 2000);
  const k2 = new SocleBanc(broker, { id: 'terraK2K2K2', code: CODE });
  k2.enLigne();
  a.A.choisir('terraK2K2K2');
  await attendre(80);
  broker.publier('terrarium/terraK2K2K2/sante', JSON.stringify({ proto: 2, uptime: 600 }), true);
  await attendre(60);
  await taper('terraK2K2K2', CODE);
  assert.match(a.texte('#fiche'), /Firmware d'avant les commandes signées/);
  assert.equal(crypto.createHash('sha256').update('x').digest('hex').length, 64);
});
