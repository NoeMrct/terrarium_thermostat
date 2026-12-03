'use strict';
/* L'atelier, étape 5 : lien et adresse d'aide de l'étiquette (adresse de
   l'application vide, illisible, locale, non sécurisée, autre protocole ;
   aide réglée), dessin (marque ou produit absents, ligne trop longue),
   impression (un exemplaire, A4, hauteur fixée, rouleau par défaut, plaque
   signalétique complète, lot inconnu), téléchargement, registre CSV (fiches
   incomplètes, échecs), mise de côté sans raison et reprise d'un socle prêt ;
   contrôle de sortie (chaque écart, remise d'usine refusée, état refusé,
   globaux muets ou refusés, zone en trop, état sans zones), expédition par
   le réseau (refus, réponse vide, sans écran) ; étape 5 par l'USB (code
   changé, mots de passe du coffre ou nouveaux, Wi-Fi d'installation seul,
   contrôle qui échoue, commandes sans réponse) ; reprise par l'USB et
   carte branchée (socle prêt, monté ailleurs, déjà au banc).
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const banc = require('../banc-atelier');
const { attendre, jusqua, ConsoleSocle, Broker, SocleBanc } = banc;

const ouvertes = [];
const creerAtelier = o => banc.creerAtelier({ ...o, avant: (w, e) => { ouvertes.push(w); if (o.avant) o.avant(w, e); } });
test.after(() => { for (const w of ouvertes) w.close(); });

const CLE = 'terrarium.atelier.v1';
const CODE = 'K7M2QXABCDEFGH2345678JKL';
const BROKER = { ws: 'wss://broker.exemple.fr:8884/mqtt', hote: 'broker.exemple.fr', port: 8883, prefixe: 'terrarium', utilisateur: 'atelier', oublier: true };
const REGLAGES = { liaison: 'broker', ssid: 'AtelierBanc', broker: BROKER };
const SECRETS = { 'terrarium.atelier.secrets': JSON.stringify({ brokerMdp: 'secretbroker', wifiMdp: 'motdepasse8' }) };
const fiche = (id, o = {}) => ({ id, lot: 'lot-a', cree: Date.now(), maj: Date.now(), etape: 5, etat: 'pret', echec: null, liaison: 'broker', code: CODE, proto: 4, firmware: '3.6.0',
  web: { utilisateur: 'admin', motDePasse: 'mdpweb123456' }, ap: { ssid: `terrarium-config-${id.slice(5)}`, motDePasse: 'mdpap12345' },
  sondes: [{ zone: 1, rom: '28FF0000000000A1' }, { zone: 2, rom: '28FF0000000000B2' }], chauffe: [{ zone: 1, ok: true }, { zone: 2, ok: true }],
  rodage: { debut: 1, fin: 2, incidents: [], verdict: { ok: true, texte: 'ok' } }, expedition: null, journal: [], controles: { t: 1, par: 'noé', points: [] }, ...o });
const registre = (socles, reglages = REGLAGES, lots = [{ id: 'lot-a', nom: 'A' }]) => JSON.stringify({ v: 1, reglages, lots, lotCourant: lots[0].id, socles: Object.fromEntries(socles.map(s => [s.id, s])) });
async function atelier(socles = [], reglages = REGLAGES, o = {}) {
  const broker = new Broker();
  const a = creerAtelier({ broker, stockage: { [CLE]: registre(socles, reglages, o.lots) }, session: o.session || SECRETS });
  if (reglages.liaison === 'broker') await jusqua(() => a.A._connecte(), 2000);
  await attendre(30);
  return { a, broker };
}
const rec = (a, id) => a.A.registre().socles[id];
const bouton = async (a, action, id) => {
  a.w.document.body.insertAdjacentHTML('beforeend', `<button class="essai-bouton" data-action="${action}" data-id="${id}">x</button>`);
  await a.cliquer(`body > .essai-bouton[data-action="${action}"][data-id="${id}"]`);
  a.w.document.querySelectorAll('body > .essai-bouton').forEach(b => b.remove());
};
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
class ConsoleChoisie extends ConsoleSocle {
  constructor(o = {}, muets = [], reponses = {}) { super(o); this.muets = muets; this.reponses = reponses; }
  ligne(l) {
    if (this.muets.some(m => l.startsWith(m))) { this.recu.push(l); return; }
    const r = Object.keys(this.reponses).find(k => l.startsWith(k));
    if (r) { this.recu.push(l); return this.dire(this.reponses[r]); }
    return super.ligne(l);
  }
}

test('étiquette : lien d\'installation et adresse d\'aide selon l\'adresse de l\'application ; dessin sans marque ni produit, ligne trop longue', async () => {
  const id = 'terraA1A1A1';
  for (const [urlApp, aide, lien, aideAttendue] of [
    ['', '', /^https:\/\/atelier\.exemple\.fr\/#a\/terraA1A1A1\//, /Aide : atelier\.exemple\.fr\/aide\.html/],
    ['http://[illisible', '', /^terrarium:terraA1A1A1:/, null],
    ['http://localhost:8080/app/', '', /^http:\/\/localhost:8080\/app\/#a\//, /localhost:8080\/app\/aide\.html/],
    ['http://app.exemple.fr/', 'https://aide.exemple.fr/socle', /^terrarium:terraA1A1A1:/, /Aide : aide\.exemple\.fr\/socle/],
    ['ftp://fichiers.exemple.fr/', '', /^terrarium:/, null]]) {
    const { a } = await atelier([fiche(id)], { liaison: 'aucune', urlApp, etiquette: { aide, marque: '', produit: '' } });
    assert.match(a.A.lienEtiquette(id), lien, urlApp);
    const svg = a.A.etiquette(id);
    if (aideAttendue) assert.match(svg, aideAttendue, urlApp); else assert.ok(!/Aide :/.test(svg), urlApp);
    assert.match(svg, /Socle chauffant/);
  }
  const { a } = await atelier([fiche(id)], { liaison: 'aucune', etiquette: { marque: '', produit: 'Produit au nom démesurément long pour une étiquette de 62 mm' } });
  assert.match(a.A.etiquette(id), /textLength/);
});

test('impression : un exemplaire, A4, hauteur fixée, rouleau par défaut, plaque complète d\'un lot inconnu ; téléchargement ; CSV de fiches incomplètes', async () => {
  const id = 'terraB1B1B1';
  const plaque = { plaque: true, fabricant: 'Exotic World', adresse: '1 rue des Pythons, 10000 Troyes', email: 'contact@exemple.fr', modele: '', produit: '', marque: '' };
  const { a } = await atelier([fiche(id, { lot: 'lot-disparu' })], { liaison: 'aucune', etiquette: { ...plaque, exemplaires: 1, a4: true } });
  await bouton(a, 'imprimer', id);
  assert.equal(a.etat.impressions, 1);
  assert.match(a.texte('#etiquette-impression'), /Fabricant : Exotic World/);
  assert.match(a.w.document.querySelector('#style-etiquette').textContent, /size: A4/);
  assert.ok(rec(a, id).journal.some(l => /1 exemplaire, plaque signalétique/.test(l.texte)));
  const { a: b } = await atelier([fiche(id)], { liaison: 'aucune', etiquette: { largeurMm: 0, hauteurMm: 40, exemplaires: 0 } });
  await bouton(b, 'imprimer', id);
  assert.match(b.w.document.querySelector('#style-etiquette').textContent, /size: 62mm 40mm/);
  await bouton(b, 'svg', id);
  assert.deepEqual(b.etat.noms, [`${id}-etiquette.svg`]);
  // Le registre en CSV : fiches incomplètes, échecs, état inconnu, mise de côté.
  const socles = [
    fiche('terraC1C1C1', { lot: 'ailleurs', sondes: undefined, chauffe: undefined, firmware: '', proto: 0, usine: { ok: false } }),
    fiche('terraC2C2C2', { etat: 'bizarre', chauffe: [{ zone: 1, ok: false }], usine: undefined, rodage: { debut: 1, verdict: { ok: false, texte: 'redémarré' } } }),
    fiche('terraC3C3C3', { etat: 'cote', cote: { raison: 'carte fendue' } })];
  const { a: c } = await atelier(socles, { liaison: 'aucune' });
  await c.cliquer('[data-action="exporter"]');
  const csv = await c.lireBlob(c.etat.telechargements.at(-1));
  assert.match(csv, /"terraC1C1C1";"";/);
  assert.match(csv, /"ÉCHEC — redémarré"/);
  assert.match(csv, /"bizarre"/);
  assert.match(csv, /"carte fendue"/);
});

test('mise de côté sans raison, reprise d\'un socle prêt, expédition sans contrôle', async () => {
  const id = 'terraD1D1D1';
  const { a } = await atelier([fiche(id)], { liaison: 'aucune' });
  a.A.choisir(id);
  let f = null;
  await jusqua(() => (f = a.$(`#fiche form[data-form="cote"][data-id="${id}"]`)), 2000);
  f.elements.raison.value = '';
  await a.soumettre(f);
  assert.equal(rec(a, id).cote.raison, 'sans raison notée');
  await bouton(a, 'reprendre', id);
  assert.equal(rec(a, id).etat, 'pret');
  await bouton(a, 'expedier', id);
  assert.equal(rec(a, id).etat, 'expedie');
  assert.ok(!rec(a, id).code);
});

test('contrôle de sortie par le réseau : chaque écart, remise d\'usine refusée, état refusé, globaux muets ou refusés ; expédition refusée, réponse vide, sans écran', async () => {
  const ids = ['terraS1S1S1', 'terraS2S2S2', 'terraS3S3S3', 'terraS4S4S4', 'terraS5S5S5'];
  const { a, broker } = await atelier(ids.map(id => fiche(id)));
  const socle = (id, reponses) => { const s = new SocleChoisi(broker, { id, code: CODE, version: '3.6.0' }); s.reponses = reponses; s.enLigne(); return s; };
  // Tous les écarts à la fois, et une zone en trop.
  const zoneEcart = { temp: 25, consigne: 30, defaut: '1', defaut_libelle: 'SONDE', autotune: true, jour: 32, nuit: 20, max: 45, bande: 3, rampe: 10, debutJour: 400, debutNuit: 1200 };
  socle(ids[0], {
    etat: () => ({ uptime: 900, entretienS: 600, sante: { webProtege: false, service: { actif: true } }, zones: [zoneEcart, { temp: 22, consigne: 28, jour: 28, nuit: 24, max: 40, bande: 2, rampe: 45, debutJour: 480, debutNuit: 1200 }, { temp: 20, jour: 32, nuit: 26 }] }),
    globaux: () => ({ amperes: 5, watts: 30, volts: 24, majAuto: false, saisonActive: true, vacancesDebut: 10 }),
    zone: () => ({ ok: false, erreur: 'zone verrouillée' }) });
  a.A.choisir(ids[0]);
  await attendre(60);
  await bouton(a, 'preparer-reseau', ids[0]);
  await jusqua(() => rec(a, ids[0]).echec, 4000);
  const ecarts = rec(a, ids[0]).sortie.ecarts.map(x => x.texte).join(' | ');
  for (const motif of [/zone 1 en défaut \(SONDE\)/, /réglage automatique en cours/, /nuit à 20\.0 °C/, /coupure à 45\.0 °C/, /bande de 3\.0 °C/, /rampe de 10 min/, /heures du jour et de la nuit changées/,
    /chauffe suspendue/, /accès support ouvert/, /page locale sans mot de passe/, /5 A/, /30 W par tapis/, /24 V/, /mises à jour automatiques coupées/, /saisons activées/, /vacances programmées/]) assert.match(ecarts, motif);
  await bouton(a, 'sortie-corriger', ids[0]);
  await jusqua(() => /Contrôle de sortie, zone 1 : .*zone verrouillée/.test(rec(a, ids[0]).echec.texte), 4000);
  // L'état refusé ; des globaux refusés puis une commande qui échoue : jugé sur l'état seul ; puis l'expédition refusée.
  socle(ids[1], { etat: () => ({ ok: false }) });
  await bouton(a, 'preparer-reseau', ids[1]);
  await jusqua(() => /le socle ne donne pas son état/.test((rec(a, ids[1]).echec || {}).texte || ''), 4000);
  socle(ids[2], { etat: () => ({ uptime: 9, zones: undefined }), globaux: () => ({ ok: false, erreur: 'non' }), expedier: () => ({ ok: false }) });
  await bouton(a, 'preparer-reseau', ids[2]);
  await jusqua(() => /Le socle refuse : raison inconnue/.test((rec(a, ids[2]).echec || {}).texte || ''), 4000);
  // Expédition : réponse sans détail (rien d'oublié du broker, pas d'écran).
  a.A.registre().reglages.broker.oublier = false;
  socle(ids[3], { etat: () => ({ uptime: 9, zones: [] }), expedier: () => ({}) });
  await bouton(a, 'preparer-reseau', ids[3]);
  await jusqua(() => /sa LED fait un triple éclair/.test(a.texte('#message')), 4000);
  assert.equal(rec(a, ids[3]).expedition.ecran, false);
  // Globaux muets (le socle ne répond pas à cette commande) : jugé sur l'état.
  a.A._delais({ reponse: 200 });
  socle(ids[4], { etat: () => ({ uptime: 9, zones: [] }), globaux: () => null, expedier: () => ({ expedition: { wifiOublie: true, brokerOublie: true, ecran: true } }) });
  await bouton(a, 'preparer-reseau', ids[4]);
  await jusqua(() => rec(a, ids[4]).expedition && rec(a, ids[4]).expedition.parReseau, 4000);
});

test('étape 5 par l\'USB : code changé, mots de passe repris du coffre ou nouveaux, Wi-Fi d\'installation seul, contrôle qui échoue, commandes sans réponse', async () => {
  // Liaison « aucune » : pas de contrôle par le banc ; le socle a un nouveau code ; sa page locale à refaire.
  const { a } = await atelier([fiche('terraU1U1U1', { code: 'AAAAAABBBBBBCCCCCCDDDDDD', web: undefined, ap: undefined }), fiche('terraU2U2U2', { ap: undefined })], { liaison: 'aucune' });
  for (const id of ['terraU1U1U1', 'terraU2U2U2']) {
    a.brancher(new ConsoleSocle({ id, code: CODE }));
    await bouton(a, 'preparer', id);
    await jusqua(() => rec(a, id).journal.some(l => /Prêt à expédier/.test(l.texte)) || rec(a, id).echec, 6000);
    assert.ok(!rec(a, id).echec, JSON.stringify(rec(a, id).echec));
    await jusqua(() => !a.A.procedure() && /Fermée/.test(a.texte('#etat-console')), 4000);
  }
  assert.ok(rec(a, 'terraU1U1U1').journal.some(l => /Code d'appairage changé depuis l'étape 1/.test(l.texte)));
  assert.ok(rec(a, 'terraU1U1U1').web && rec(a, 'terraU2U2U2').ap);
  // Les commandes de fin sans réponse : la console tombe pendant l'attente.
  for (const [muet, motif, reglages] of [['wifi off', /n'a pas répondu à « wifi off »/, { liaison: 'aucune' }],
    ['mqtt off', /n'a pas confirmé « mqtt off »/, REGLAGES], ['effacer-historique', /n'a pas confirmé « effacer-historique »/, { liaison: 'aucune' }]]) {
    const id = 'terraW1W1W1';
    const { a: b } = await atelier([fiche(id)], reglages);
    b.A._delais({ sortie: 50 });
    const c = new ConsoleChoisie({ id, code: CODE }, [muet]);
    const p = b.brancher(c);
    await bouton(b, 'preparer', id);
    await jusqua(() => c.recu.includes(muet), 6000);
    p.debrancher();
    await jusqua(() => motif.test((rec(b, id).echec || {}).texte || ''), 4000);
    assert.match(rec(b, id).echec.texte, motif);
  }
  // Le contrôle de sortie par le banc échoue (le socle refuse son état) : l'étape s'arrête.
  const { a: d, broker } = await atelier([fiche('terraX1X1X1')]);
  const s = new SocleChoisi(broker, { id: 'terraX1X1X1', code: CODE, version: '3.6.0' });
  s.reponses = { etat: () => ({ ok: false, erreur: 'occupé' }) };
  s.enLigne();
  await attendre(60);
  d.brancher(new ConsoleSocle({ id: 'terraX1X1X1', code: CODE }));
  await bouton(d, 'preparer', 'terraX1X1X1');
  await jusqua(() => /Contrôle de sortie : occupé/.test((rec(d, 'terraX1X1X1').echec || {}).texte || ''), 6000);
});

test('reprise par l\'USB (autre socle, sans mot de passe), carte branchée : socle prêt, monté ailleurs, déjà au banc, inconnu ; ouverture refusée', async () => {
  const socles = [fiche('terraY1Y1Y1', { etat: 'actif', etape: 2, code: undefined, web: undefined }), fiche('terraY2Y2Y2', { etat: 'actif', etape: 3 }), fiche('terraY3Y3Y3')];
  const { a } = await atelier(socles, { liaison: 'aucune', auto: true });
  a.A._delais({ branchement: 10 });
  // Carte branchée : monté ailleurs (sans code) → reprise ; déjà au banc → rien de lancé ; prêt → étape 5 ; inconnue → étape 1.
  for (const [c, attendu] of [[new ConsoleSocle({ id: 'terraY1Y1Y1', code: CODE }), () => rec(a, 'terraY1Y1Y1').code === CODE && !!rec(a, 'terraY1Y1Y1').web],
    [new ConsoleSocle({ id: 'terraY2Y2Y2', code: CODE }), () => /branché en USB/.test(a.texte('#message'))],
    [new ConsoleSocle({ id: 'terraY3Y3Y3', code: CODE }), () => rec(a, 'terraY3Y3Y3').expedition && rec(a, 'terraY3Y3Y3').expedition.verifie],
    [new ConsoleSocle({ id: 'terraY4Y4Y4' }), () => rec(a, 'terraY4Y4Y4') && rec(a, 'terraY4Y4Y4').etape === 2]]) {
    await jusqua(() => !a.A.procedure() && /Fermée/.test(a.texte('#etat-console')), 6000);
    a.brancher(c, { autorise: true });
    await jusqua(attendu, 8000);
    assert.ok(attendu(), c.id + ' ' + a.texte('#message'));
  }
  // « Reprendre sur ce poste » avec un autre socle branché.
  const { a: m } = await atelier([fiche('terraY6Y6Y6', { etat: 'actif', etape: 2, code: undefined, web: undefined })], { liaison: 'aucune' });
  m.brancher(new ConsoleSocle({ id: 'terraZZZZZZ' }));
  await bouton(m, 'reprendre-ici', 'terraY6Y6Y6');
  await jusqua(() => /Ce socle est terraZZZZZZ, pas terraY6Y6Y6/.test(m.texte('#message')), 4000);
  assert.match(m.texte('#message'), /Ce socle est terraZZZZZZ, pas terraY6Y6Y6/);
  // Le port refuse de s'ouvrir (autre que « aucun port choisi ») : dit.
  const { a: b } = await atelier([fiche('terraY5Y5Y5', { etat: 'actif', etape: 2, code: undefined })], { liaison: 'aucune' });
  const p = b.brancher(new ConsoleSocle({ id: 'terraY5Y5Y5' }));
  p.open = async () => { throw new Error('port occupé par une autre fenêtre'); };
  await bouton(b, 'reprendre-ici', 'terraY5Y5Y5');
  await jusqua(() => /port occupé/.test(b.texte('#message')), 2000);
  await bouton(b, 'preparer', 'terraY5Y5Y5');
  await jusqua(() => /port occupé/.test(b.texte('#message')), 2000);
});
