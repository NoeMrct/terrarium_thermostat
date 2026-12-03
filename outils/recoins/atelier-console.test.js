'use strict';
/* L'atelier, sa console série et l'étape 1 : navigateur sans Web Serial,
   ports déjà autorisés illisibles, console libre (flot énorme, ligne vide,
   écrire console fermée), lecture qui casse, fermeture qui échoue partout ;
   Improv (paquet d'une autre version, d'un autre type, signal illisible) ;
   réglages incomplets avant la console ; étape 1 et ses refus : mauvais
   socle, firmware muet, auto-test sans verdict ou raté sans détail, Wi-Fi
   d'installation refusé, Wi-Fi du banc (ouvert, à choisir, annulé, refusé,
   muet), liaison serveur (session expirée, refus) ou broker (port par
   défaut, sans compte, chiffré, commande trop longue, non confirmée).
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const banc = require('../banc-atelier');
const { attendre, jusqua, ConsoleSocle, Broker, regler, fauxServeurAtelier, connecter } = banc;

const ouvertes = [];
const creerAtelier = o => banc.creerAtelier({ ...o, avant: (w, e) => { ouvertes.push(w); if (o.avant) o.avant(w, e); } });
test.after(() => { for (const w of ouvertes) w.close(); });

const REGLAGES = { url: 'https://app.exemple.fr/', ssid: 'AtelierBanc', wifiMdp: 'motdepasse8', liaison: 'broker',
  ws: 'wss://broker.exemple.fr:8884/mqtt', hote: 'broker.exemple.fr', port: '8883', user: 'atelier', mdp: 'secretbroker', rodage: '1' };

// Une console qui se tait sur certaines commandes (préfixes), ou répond autrement (o.reponses).
class ConsoleChoisie extends ConsoleSocle {
  constructor(o = {}, muets = [], reponses = {}) { super(o); this.muets = muets; this.reponses = reponses; }
  ligne(l) {
    if (this.muets.some(m => l.startsWith(m))) { this.recu.push(l); return; }
    const r = Object.keys(this.reponses).find(k => l.startsWith(k));
    if (r) { this.recu.push(l); return this.dire(this.reponses[r]); }
    return super.ligne(l);
  }
}
async function poste(reglages = REGLAGES, o = {}) {
  const a = creerAtelier({ broker: new Broker(), ...o });
  await attendre(30);
  if (reglages) await regler(a, reglages);
  return a;
}
// L'étape 1 d'un socle neuf, jusqu'à son terme (réussi ou non).
async function etape1(a, c, { attendreFin = true } = {}) {
  const port = a.brancher(c);
  await a.cliquer('[data-action="nouveau"]');
  if (a.$('#fiche [data-action="console"]')) await a.cliquer('#fiche [data-action="console"]');
  if (attendreFin) await jusqua(() => { const r = a.A.registre().socles[c.id] || {}; return r.etape === 2 || !!r.echec; }, 10000);
  return port;
}
const rec = (a, id) => a.A.registre().socles[id] || {};
const CLE = 'terrarium.atelier.v1';
const registre = reglages => JSON.stringify({ v: 1, reglages, lots: [{ id: 'lot-a', nom: 'A' }], lotCourant: 'lot-a', socles: {} });
const echec = (a, id) => (rec(a, id).echec || {}).texte || a.texte('#message');

test('sans Web Serial : le bandeau, et « Nouveau socle » dit pourquoi', async () => {
  const a = await poste(null, { avant: w => Object.defineProperty(w.navigator, 'serial', { value: undefined, configurable: true }) });
  assert.equal(a.$('#sans-serie').hidden, false);
  await a.cliquer('[data-action="nouveau"]');
  await jusqua(() => /ne parle pas au port série/.test(a.texte('#message')), 2000);
  assert.match(a.texte('#message'), /Chrome ou Edge, sur ordinateur, en HTTPS/);
});

test('console libre : ports autorisés illisibles, flot énorme, ligne vide, console fermée ; lecture qui casse ; fermeture qui échoue partout', async () => {
  const a = await poste(null, { avant: w => { w.navigator.serial.getPorts = () => Promise.reject(new Error('permission')); } });
  const c = new ConsoleChoisie({}, [], { gros: 'x'.repeat(70000) + '\n' });
  a.brancher(c);
  await a.cliquer('[data-action="console-libre"]');
  await jusqua(() => /Ouverte/.test(a.texte('#etat-console')), 2000);
  for (let i = 0; i < 2; i++) {
    a.$('#console-ligne').value = 'gros';
    await a.soumettre(a.$('#form-console'));
    await jusqua(() => c.recu.filter(l => l === 'gros').length === i + 1, 2000);
    await attendre(100);
  }
  assert.ok(a.texte('#console-journal').length <= 60000);
  a.$('#console-ligne').value = '   ';
  await a.soumettre(a.$('#form-console'));
  await a.cliquer('[data-action="console-libre"]');              // « Fermer »
  await jusqua(() => /Fermée/.test(a.texte('#etat-console')), 2000);
  a.$('#console-ligne').value = 'help';
  await a.soumettre(a.$('#form-console'));
  await jusqua(() => /Console fermée/.test(a.texte('#message')), 2000);
  // Une lecture qui casse (câble arraché) : la console se ferme d'elle-même.
  const b = await poste(null);
  const p = b.brancher(new ConsoleSocle());
  const ouvrir = p.open;
  p.open = async o => {
    await ouvrir(o);
    const lecteur = p.readable.getReader();
    p.readable = { getReader: () => ({ read: () => Promise.reject(new Error('câble arraché')), cancel: lecteur.cancel, releaseLock() {} }) };
  };
  await b.cliquer('[data-action="console-libre"]');
  await jusqua(() => /console fermée/.test(b.texte('#console-journal')), 2000);
  // Tout ce qui ferme la console échoue : elle se dit fermée quand même.
  const d = await poste(null);
  const q = d.brancher(new ConsoleSocle());
  const ouvrir2 = q.open;
  q.open = async o => {
    await ouvrir2(o);
    const l = q.readable.getReader(), e = q.writable.getWriter();
    q.readable = { getReader: () => ({ read: l.read, cancel: () => Promise.reject(new Error('déjà fini')), releaseLock() { throw new Error('déjà libéré'); } }) };
    q.writable = { getWriter: () => ({ write: e.write, releaseLock() { throw new Error('déjà libéré'); } }) };
    q.close = () => Promise.reject(new Error('déjà fermé'));
  };
  await d.cliquer('[data-action="console-libre"]');
  await jusqua(() => /Ouverte/.test(d.texte('#etat-console')), 2000);
  await d.cliquer('[data-action="console-libre"]');
  await jusqua(() => /Fermée/.test(d.texte('#etat-console')), 2000);
});

test('réglages incomplets avant la console : compte du serveur, hôte du broker, espaces, mot de passe du broker', async () => {
  for (const [reglages, secrets, motif] of [
    [{ liaison: 'serveur', serveur: { url: 'https://srv.exemple.fr' } }, {}, /connecte-toi avec ton compte de l'atelier/],
    [{ liaison: 'broker', broker: { hote: '' } }, {}, /hôte pour les socles à saisir/],
    [{ liaison: 'broker', broker: { hote: 'broker.exemple.fr', utilisateur: 'mon atelier' } }, { brokerMdp: 'x' }, /ni espace dans l'utilisateur/],
    [{ liaison: 'broker', broker: { hote: 'broker.exemple.fr', utilisateur: 'atelier' } }, {}, /Mot de passe du broker à saisir/]]) {
    const a = creerAtelier({ broker: new Broker(), stockage: { [CLE]: registre(reglages) }, session: { 'terrarium.atelier.secrets': JSON.stringify(secrets) } });
    await attendre(30);
    a.brancher(new ConsoleSocle());
    await a.cliquer('[data-action="nouveau"]');
    await jusqua(() => motif.test(a.texte('#message')), 2000);
    assert.match(a.texte('#message'), motif);
    assert.equal(a.$('#reglages').hidden, false);          // les réglages s'ouvrent
  }
});

test('étape 1 : mauvais socle, firmware qui tait sa version, auto-test raté sans détail ou sans verdict, Wi-Fi d\'installation refusé', async () => {
  // La fiche d'un socle, et c'est un autre qui est branché.
  const a = await poste({ ...REGLAGES, liaison: 'aucune', ssid: '' });
  const c = new ConsoleSocle({ id: 'terraAAAAAA' });
  await etape1(a, c);
  assert.equal(rec(a, 'terraAAAAAA').etape, 2);
  a.A.choisir('terraAAAAAA');
  a.brancher(new ConsoleSocle({ id: 'terraBBBBBB' }));
  await a.cliquer('#fiche [data-action="console"]').catch(() => {});
  await jusqua(() => /Ce socle est terraBBBBBB, pas terraAAAAAA/.test(a.texte('#fiche') + a.texte('#message')), 4000);
  // Firmware muet sur « version », auto-test raté sans ligne d'échec, mot de passe du Wi-Fi d'installation refusé.
  const b = await poste({ ...REGLAGES, liaison: 'aucune', ssid: '' });
  const c2 = new ConsoleChoisie({ id: 'terraCCCCCC' }, ['version'], { 'test usine': '=== TEST USINE : ECHEC (1 echec(s)) ===\n' });
  await etape1(b, c2);
  assert.match(echec(b, 'terraCCCCCC'), /Auto-test usine : 1 échec\(s\)\.$/);
  assert.match(b.texte('#fiche'), /firmware \?/);
  // Auto-test sans verdict : la console tombe pendant l'attente.
  const d = await poste({ ...REGLAGES, liaison: 'aucune', ssid: '' });
  const c3 = new ConsoleChoisie({ id: 'terraDDDDDD' }, ['test usine']);
  const p3 = await etape1(d, c3, { attendreFin: false });
  await jusqua(() => c3.recu.includes('test usine'), 4000);
  p3.debrancher();
  await jusqua(() => /pas de verdict en 40 s/.test(echec(d, 'terraDDDDDD')), 4000);
  // Le socle refuse « motdepasse ap » : il gardera le sien.
  const e = await poste({ ...REGLAGES, liaison: 'aucune', ssid: '' });
  const c4 = new ConsoleChoisie({ id: 'terraEEEEEE' }, [], { 'motdepasse ap': 'Commande inconnue. `help`.\n' });
  await etape1(e, c4);
  await jusqua(() => rec(e, 'terraEEEEEE').etape === 2, 4000);
  assert.ok(!rec(e, 'terraEEEEEE').ap);
});

test('étape 1, Wi-Fi du banc : réseau ouvert capté, mot de passe à saisir (refus, annulé), sans Improv, refusé, muet', async () => {
  // Un réseau ouvert, capté : pas de mot de passe à demander, rien à retenir.
  const a = await poste({ ...REGLAGES, liaison: 'aucune', ssid: 'Ouvert', wifiMdp: '' });
  const c = new ConsoleSocle({ id: 'terraF1F1F1', reseaux: [{ ssid: 'Ouvert', rssi: -50, securise: false }] });
  await etape1(a, c);
  assert.equal(rec(a, 'terraF1F1F1').etape, 2, echec(a, 'terraF1F1F1'));
  assert.equal(c.etat.wifi.ssid, 'Ouvert');
  // Le réseau des réglages est capté, son mot de passe inconnu : la fenêtre ; ses refus ; puis annulée.
  const b = await poste({ ...REGLAGES, liaison: 'aucune', ssid: 'AtelierBanc', wifiMdp: '' });
  const c2 = new ConsoleSocle({ id: 'terraF2F2F2', reseaux: [{ ssid: 'AtelierBanc', rssi: -48, securise: true }, { ssid: 'Libre', rssi: -70, securise: false }] });
  await etape1(b, c2, { attendreFin: false });
  await jusqua(() => !b.$('#choix-wifi').hidden, 4000);
  assert.match(b.texte('#choix-wifi-message'), /Mot de passe du Wi-Fi « AtelierBanc » à saisir/);
  assert.match(b.texte('#choix-wifi-liste'), /ouvert/);
  for (const [ssid, mdp, motif] of [['', 'x', /Nom du réseau à choisir/], ['Atelier Banc', 'motdepasse8', /Ni espace/], ['AtelierBanc', '', /Mot de passe du réseau à saisir/], ['AtelierBanc', 'court', /au moins 8 caractères/]]) {
    b.$('#cw-ssid').value = ssid; b.$('#cw-mdp').value = mdp;
    await b.soumettre(b.$('#form-choix-wifi'));
    assert.match(b.texte('#cw-erreur'), motif);
  }
  await b.cliquer('[data-action="wifi-annuler"]');
  await jusqua(() => /Wi-Fi du banc non choisi/.test(echec(b, 'terraF2F2F2')), 4000);
  // Sans Improv ni Wi-Fi réglé : la fenêtre, sans liste ; choisi sans le retenir ; refusé par le socle.
  const d = await poste({ ...REGLAGES, ssid: '', wifiMdp: '' });
  const c3 = new ConsoleSocle({ id: 'terraF3F3F3', improv: false, wifiOk: false });
  d.A._delais({ scan: 100 });
  await etape1(d, c3, { attendreFin: false });
  await jusqua(() => !d.$('#choix-wifi').hidden, 4000);
  assert.equal(d.$('#choix-wifi-liste').hidden, true);
  d.$('#cw-ssid').value = 'Cache'; d.$('#cw-mdp').value = 'motdepasse8'; d.$('#cw-retenir').checked = false;
  await d.soumettre(d.$('#form-choix-wifi'));
  await jusqua(() => /n'a pas rejoint « Cache »/.test(echec(d, 'terraF3F3F3')), 6000);
  assert.ok(!/motdepasse8/.test(d.w.localStorage.getItem('terrarium.atelier.memo') || ''));
  // Muet sur « wifi » : la console tombe pendant l'attente.
  const e = await poste({ ...REGLAGES, liaison: 'aucune' });
  const c4 = new ConsoleChoisie({ id: 'terraF4F4F4' }, ['wifi ']);
  const p4 = await etape1(e, c4, { attendreFin: false });
  await jusqua(() => c4.recu.some(l => l.startsWith('wifi ')), 6000);
  p4.debrancher();
  await jusqua(() => /pas de réponse en 35 s/.test(echec(e, 'terraF4F4F4')), 4000);
});

test('étape 1, liaison : broker sans compte (port par défaut, chiffré), commande trop longue, non confirmée ; serveur (session expirée, refus, port par défaut)', async () => {
  // Broker sans compte, port vide : 1883, en clair.
  const a = await poste({ ...REGLAGES, user: '', mdp: '' });
  a.A.registre().reglages.broker.port = 0;                     // un registre d'avant, sans port
  const c = new ConsoleSocle({ id: 'terraG1G1G1' });
  await etape1(a, c);
  assert.deepEqual([c.etat.mqtt.hote, c.etat.mqtt.port], ['broker.exemple.fr', 1883]);
  // Sans compte, sur 8883 : « mqtt tls on » ensuite ; le socle ne le confirme pas.
  const b = await poste({ ...REGLAGES, user: '', mdp: '' });
  const c2 = new ConsoleChoisie({ id: 'terraG2G2G2' }, ['mqtt tls']);
  const p2 = await etape1(b, c2, { attendreFin: false });
  await jusqua(() => c2.recu.includes('mqtt tls on'), 6000);
  p2.debrancher();
  await jusqua(() => /n'a pas confirmé « mqtt tls on »/.test(echec(b, 'terraG2G2G2')), 4000);
  // Un hôte à rallonge : la ligne dépasse ce que la console du socle accepte.
  const d = await poste({ ...REGLAGES, hote: 'b'.repeat(110) + '.exemple.fr' });
  await etape1(d, new ConsoleSocle({ id: 'terraG3G3G3' }));
  assert.match(echec(d, 'terraG3G3G3'), /Commande trop longue/);
  // La commande mqtt non confirmée (avec compte, puis sans).
  for (const [r, id] of [[REGLAGES, 'terraG4G4G4'], [{ ...REGLAGES, user: '', mdp: '', port: '1883' }, 'terraG5G5G5']]) {
    const e = await poste(r);
    const c3 = new ConsoleChoisie({ id }, ['mqtt ']);
    const p3 = await etape1(e, c3, { attendreFin: false });
    await jusqua(() => c3.recu.some(l => l.startsWith('mqtt ')), 6000);
    p3.debrancher();
    await jusqua(() => /n'a pas confirmé la commande mqtt/.test(echec(e, id)), 4000);
  }
  // Serveur : un compte de l'atelier, port vide (8883) ; puis le serveur refuse ; puis la session a expiré.
  const srv = fauxServeurAtelier('https://srv.exemple.fr');
  const f = creerAtelier({ broker: new Broker(), fetch: srv.fetch, serveur: 'https://srv.exemple.fr' });
  await attendre(30);
  await connecter(f, 'noe@exemple.fr');
  await regler(f, { liaison: 'serveur', ssid: 'AtelierBanc', wifiMdp: 'motdepasse8' });
  f.A.registre().reglages.serveur.port = 0;                    // un registre d'avant, sans port
  const c5 = new ConsoleSocle({ id: 'terraG6G6G6' });
  await etape1(f, c5);
  assert.equal(c5.etat.mqtt.port, 8883);
  const vrai = srv.fetch;
  f.A._delais({});
  const rep = (status, x) => ({ ok: status < 300, status, json: async () => x });
  srv.fetch = vrai;
  f.w.fetch = async (u, o = {}) => (/appareils/.test(String(u)) ? rep(503, {}) : vrai(u, o));
  await etape1(f, new ConsoleSocle({ id: 'terraG7G7G7' }));
  assert.match(echec(f, 'terraG7G7G7'), /Serveur : HTTP 503/);
  f.w.fetch = async (u, o = {}) => (/appareils/.test(String(u)) ? rep(401, { erreur: 'session requise' }) : vrai(u, o));
  await etape1(f, new ConsoleSocle({ id: 'terraG8G8G8' }));
  assert.match(echec(f, 'terraG8G8G8'), /Session expirée/);
  assert.equal(f.A._session(), null);
});

test('Improv : paquet d\'une autre version, d\'un autre type, signal illisible ; scan sans console', async () => {
  class ConsoleImprov extends ConsoleSocle {
    improvCommande(type, d) {
      if (type !== 3 || d[0] !== 4) return;
      const enTete = [73, 77, 80, 82, 79, 86];
      const brut = p => Uint8Array.from([...p, p.reduce((x, y) => (x + y) & 255, 0), 10]);
      setTimeout(() => this.sortieOctets(Uint8Array.from([...enTete, 2, 4, 0, 10])), 5);          // version 2 : du texte
      setTimeout(() => this.sortieOctets(brut([...enTete, 1, 1, 1, 2])), 10);                       // type 1 : l'état, ignoré
      const chaines = ['AtelierBanc', 'fort', 'YES'].flatMap(x => [x.length, ...Buffer.from(x)]);
      setTimeout(() => this.sortieOctets(brut([...enTete, 1, 4, chaines.length + 2, 4, chaines.length, ...chaines])), 15);
      setTimeout(() => this.sortieOctets(brut([...enTete, 1, 4, 2, 4, 0])), 20);
    }
  }
  const a = await poste({ ...REGLAGES, liaison: 'aucune' });
  const c = new ConsoleImprov({ id: 'terraH1H1H1' });
  await etape1(a, c);
  assert.equal(rec(a, 'terraH1H1H1').etape, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(a.A._reseaux())), [{ ssid: 'AtelierBanc', rssi: -100, securise: true }]);
});
