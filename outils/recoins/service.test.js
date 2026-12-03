'use strict';
/* L'onglet Service (app/service.js), seul, face à une application factice :
   chaque carte avec des données complètes, partielles ou absentes (firmware
   d'avant, serveur d'avant), chaque bouton et chaque formulaire, réussis,
   refusés ou annulés, en français et en anglais. L'application réelle s'en
   sert par la même interface (structure, patcher, clic, soumettre, fichier).
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { JSDOM } = require('jsdom');
const { evaluerFichier, serviceEnScript, lire } = require('../evaluer');
const { Horloge, calme } = require('./harnais');

const SOURCE = path.join(__dirname, '..', '..', 'app', 'service.js');
const ID = 'terraABC123';

// Un onglet Service monté dans une page, et tout ce qu'il a demandé à l'application.
function monter(o = {}) {
  const dom = new JSDOM('<!doctype html><main id="racine"></main>', { runScripts: 'outside-only', url: 'https://app.exemple.fr/' });
  const w = dom.window;
  const horloge = new Horloge(Date.parse('2026-11-20T10:00:00Z'));
  horloge.installer(w);
  Object.defineProperty(w, 'crypto', { value: require('crypto').webcrypto, configurable: true });
  evaluerFichier(dom, SOURCE, serviceEnScript);
  const j = { messages: [], commandes: [], appels: [], telecharges: [], confirmations: [], relus: [], peintures: 0, copies: [] };
  const etat = { enLigne: true, proto: 4, zones: [{}, {}], sante: { cpt: 1 }, ...(o.etat || {}) };
  const reglages = { langue: o.langue || 'fr', equipe: o.equipe !== false, ouvert: true, socle: ID, confirmer: o.confirmer !== false };
  const reponses = o.reponses || {};
  const racine = w.document.getElementById('racine');
  const app = {
    langue: () => reglages.langue,
    esc: s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`),
    commander: async (id, action, params = {}) => {
      j.commandes.push({ id, action, ...params });
      const r = typeof reponses[action] === 'function' ? reponses[action](params) : reponses[action];
      if (r instanceof Error) throw r;
      return r === undefined ? { ok: true } : r;
    },
    message: (t, erreur) => j.messages.push((erreur ? '! ' : '') + t),
    socleOuvert: () => reglages.socle,
    ouvert: () => reglages.ouvert,
    racine: () => (o.sansRacine ? null : racine),
    etat: id => (id === ID && !o.etatInconnu ? etat : undefined),
    equipe: () => reglages.equipe,
    peindre: (el, h) => { el.innerHTML = h; j.peintures++; },
    icone: n => `<svg data-icone="${n}"></svg>`,
    confirmer: async x => { j.confirmations.push(x.titre); return reglages.confirmer; },
    telecharger: (nom, contenu, type) => j.telecharges.push({ nom, contenu, type }),
    lireFichier: async f => { if (f.erreur) throw new Error(f.erreur); return f.contenu; }
  };
  if (o.lectureSeule !== undefined) app.lectureSeule = () => o.lectureSeule;
  if (o.generauxRelus) app.generauxRelus = (id, r) => j.relus.push(r);
  if (o.serveur) {
    app.serveur = {
      actif: () => o.serveur.actif !== false,
      appel: async (methode, chemin, corps) => {
        j.appels.push(`${methode} ${chemin}`);
        const r = o.serveur.repondre ? o.serveur.repondre(methode, chemin, corps) : undefined;
        if (r instanceof Error) throw r;
        return r === undefined ? { ok: true } : r;
      }
    };
  }
  w.navigator.clipboard = { writeText: async t => { if (o.pressePapiersRefuse) throw new Error('presse-papiers refusé'); j.copies.push(t); } };
  const sv = w.SERVICE(app);
  const h = {
    w, dom, sv, j, etat, reglages, racine, horloge,
    // L'onglet tel que l'application l'ouvre : l'ossature, puis les cartes.
    ouvrir: async () => { racine.innerHTML = sv.structure({ id: ID }, etat); await calme(1); sv.patcher(); await calme(1); },
    carte: cle => { const c = racine.querySelector(`[data-sv-carte="${cle}"]`); return c ? c.textContent.replace(/\s+/g, ' ').trim() : null; },
    bouton: (sv_, extra = '') => racine.querySelector(`[data-sv="${sv_}"]${extra}`),
    clic: async (nom, el = { dataset: {} }) => { const r = await sv.clic(nom, el); await calme(1); return r; },
    soumettre: async sel => { const r = await sv.soumettre(racine.querySelector(sel)); await calme(1); return r; }
  };
  return h;
}

// Ce que le socle rend à « sondes » : { sondes: SONDES }.
const SONDES = {
  liaisons: [{ rom: '28FF0011AABBCC01', presente: true }, { rom: '28FF0011AABBCC02', presente: false }],
  sondes: [{ rom: '28FF0011AABBCC01', zone: 0, temp: 29.94 }, { rom: '28FF0011AABBCC03', temp: null }, { temp: 21 }],
  parasite: true, resultat: 'zone 1 liée'
};

test('textes : anglais, langue inconnue (français), clé pas encore traduite (français)', async () => {
  const en = monter({ langue: 'en', serveur: { repondre: () => ({ acces: [], demandes: [] }) } });
  await en.ouvrir();
  assert.match(en.carte('sondes'), /^Probes/);
  const de = monter({ langue: 'de' });
  await de.ouvrir();
  assert.match(de.carte('sondes'), /^Sondes/);
  // Une clé absente d'une traduction : le texte français, plutôt que « undefined ».
  const x = monter({ langue: 'en' });
  delete lire(x.dom, 'TEXTES').en.sondes;
  await x.ouvrir();
  assert.match(x.carte('sondes'), /^Sondes/);
});

test('équipe, socle hors ligne ou firmware d\'avant : un message au lieu des outils', async () => {
  const a = monter({ etat: { enLigne: false } });
  await a.ouvrir();
  assert.match(a.racine.textContent, /hors ligne/);
  const b = monter({ etat: { proto: 3 } });
  await b.ouvrir();
  assert.match(b.racine.textContent, /firmware 3\.5/);
  assert.equal(a.j.commandes.length + b.j.commandes.length, 0);
});

test('première ouverture : sondes, essai, réseau, alimentation lus ; les cartes vides attendent', async () => {
  const h = monter({ etat: { zones: undefined }, reponses: { sondes: {}, essai: {}, reseau: undefined, globaux: undefined } });
  h.racine.innerHTML = h.sv.structure({ id: ID }, h.etat);
  h.sv.patcher();
  assert.match(h.carte('surv'), /Chargement/);
  assert.match(h.carte('alim'), /Chargement/);
  await calme(2);
  assert.deepEqual(h.j.commandes.map(c => c.action).sort(), ['essai', 'globaux', 'reseau', 'sondes']);
  // Sondes sans rien (firmware qui ne dit pas tout) : deux zones par défaut, aucune sonde.
  assert.match(h.carte('sondes'), /Zone 1 : aucune sonde liée.*Zone 2 : aucune sonde liée.*Aucune sonde sur le bus/);
  assert.match(h.carte('essai'), /Essai zone 1.*Essai zone 2/);
  // Pas de serveur : l'assistance le dit ; la carte Suivi n'a pas d'objet.
  assert.match(h.carte('support'), /compte Terrariums/);
  assert.equal(h.racine.querySelector('[data-sv-carte="suivi"]').hidden, true);
  // Une seconde ouverture ne relit pas tout ; l'assistance, au plus toutes les 20 s.
  await h.ouvrir();
  assert.equal(h.j.commandes.length, 4);
  await h.horloge.avancer(20001);
  await h.ouvrir();
  assert.equal(h.j.commandes.length, 4);
});

test('équipe avec un serveur : l\'assistance relue au plus toutes les 20 s', async () => {
  const h = monter({ serveur: serveur() });
  await h.ouvrir();
  const lus = h.j.appels.length;
  await h.horloge.avancer(10000);
  await h.ouvrir();
  assert.equal(h.j.appels.length, lus);
  await h.horloge.avancer(10001);
  await h.ouvrir();
  assert.equal(h.j.appels.length, lus + 2);
});

test('sondes : liaisons, sonde absente, sans adresse, sans mesure, alimentation parasite, résultat', async () => {
  const h = monter({ reponses: { sondes: { sondes: SONDES } } });
  await h.ouvrir();
  const t = h.carte('sondes');
  assert.match(t, /Zone 1 : 28FF0011AABBCC01\s*Zone 2 : 28FF0011AABBCC02 absente du bus/);
  assert.match(t, /Lier …BBCC01 à 29\.9 °C.*Lier …BBCC03 à —.*Lier … à 21\.0 °C/);
  assert.match(t, /parasite/);
  assert.match(t, /Dernier résultat : zone 1 liée/);
  assert.equal(h.racine.querySelector('#sv-z0').value, '0');
});

test('sondes : lier (choix fait ou non), relire, identifier puis annuler ; le suivi relit toutes les 3 s', async () => {
  let identification = null;
  const h = monter({ reponses: { sondes: () => ({ sondes: { ...SONDES, identification } }) } });
  await h.ouvrir();
  // Rien de choisi : rien ne part.
  h.racine.querySelector('#sv-z1').value = '';
  assert.equal(await h.clic('lier', { dataset: { i: '1' } }), undefined);
  await h.clic('lier', { dataset: { i: '9' } });
  h.racine.querySelector('#sv-z1').value = '1';
  await h.clic('lier', { dataset: { i: '1' } });
  assert.deepEqual(h.j.commandes.filter(c => c.action === 'lier'), [{ id: ID, action: 'lier', z: 1, rom: '28FF0011AABBCC03' }]);
  await h.clic('relire', { dataset: {} });
  assert.ok(h.j.commandes.some(c => c.action === 'sondes' && c.relire));
  identification = { zone: 2, restantS: 40 };
  await h.clic('identifier', { dataset: { z: '1' } });
  assert.ok(h.j.commandes.some(c => c.action === 'identifier' && c.z === 1));
  assert.match(h.carte('sondes'), /Zone 2 : serre sa sonde dans la main — encore 40 s/);
  // Une identification en cours : relecture toutes les 3 s, un minuteur à la fois.
  const avant = h.j.commandes.length;
  h.sv.patcher(); h.sv.patcher();
  await h.horloge.avancer(3000);
  assert.equal(h.j.commandes.length, avant + 2);           // sondes et essai, une fois
  // Onglet quitté : le suivi s'arrête de lui-même.
  h.reglages.ouvert = false;
  await h.horloge.avancer(3000);
  h.sv.patcher();
  h.reglages.ouvert = true;
  h.reglages.socle = 'terraAUTRE1';
  h.sv.patcher();
  h.reglages.socle = ID;
  identification = null;
  await h.clic('stop-identifier', { dataset: {} });
  assert.ok(h.j.commandes.some(c => c.action === 'stop-identifier'));
  await h.horloge.avancer(10000);
});

test('essai de chauffe : confirmé ou non, en cours, arrêté, résultat ; calibration', async () => {
  let essai = {};
  const h = monter({ etat: { zones: [{}, {}, {}] }, reponses: { essai: p => (p.z === undefined ? { essai } : { ok: true }) } });
  await h.ouvrir();
  assert.match(h.carte('essai'), /Essai zone 3/);
  h.reglages.confirmer = false;
  assert.equal(await h.clic('essai', { dataset: { z: '0' } }), undefined);
  assert.equal(await h.clic('calibrer'), undefined);
  h.reglages.confirmer = true;
  essai = { zone: 1, restantS: 300 };
  await h.clic('essai', { dataset: { z: '0' } });
  assert.match(h.carte('essai'), /Zone 1 en essai — encore 300 s/);
  essai = { zone: 0, resultat: 'zone 1 : +0,5 °C en 4 min' };
  await h.clic('stop-essai');
  assert.match(h.carte('essai'), /Dernier résultat : zone 1 : \+0,5 °C en 4 min/);
  await h.clic('calibrer');
  assert.ok(h.j.commandes.some(c => c.action === 'calibrer'));
});

test('rapport, journal (copié, ou presse-papiers refusé), résumés journaliers', async () => {
  const h = monter({
    reponses: {
      rapport: p => (p.envoyer ? { ok: true, message: 'Rapport envoyé.' } : { texte: 'Zone 1 : 30,1 °C' }),
      journal: { texte: '10:00 redémarrage\n10:01 SONDE' },
      jours: { jours: { prixKwh: 0.25, jours: [
        { date: '2026-11-19', zones: [{ min: 20.04, max: 31, moyenne: 28.2, heures: 6.5, kWh: 0.42, euros: 0.11, defauts: 1 }, { min: null, max: null, moyenne: null, heures: null, kWh: null, euros: null }] },
        { date: '2026-11-18' }
      ] } }
    }
  });
  await h.ouvrir();
  await h.clic('rapport');
  assert.match(h.carte('rapport'), /Zone 1 : 30,1 °C/);
  await h.clic('envoyerRapport');
  assert.ok(h.j.messages.includes('Rapport envoyé.'));
  assert.doesNotMatch(h.carte('journal'), /Copier/);
  await h.clic('journal');
  assert.match(h.carte('journal'), /10:01 SONDE.*Copier/);
  await h.clic('copierJournal');
  assert.deepEqual(h.j.copies, ['10:00 redémarrage\n10:01 SONDE']);
  assert.ok(h.j.messages.includes('Journal copié.'));
  await h.clic('jours');
  const t = h.carte('jours');
  assert.match(t, /€/);
  assert.match(t, /2026-11-19\s*1\s*20\.0\s*31\.0\s*28\.2\s*6\.5 h\s*0\.42\s*0\.11\s*2\s*—\s*—\s*—\s*—\s*—\s*—/);
  assert.ok(h.racine.querySelector('tr.avec-defaut'));
  // Le presse-papiers refusé : dit, sans rien casser.
  const r = monter({ pressePapiersRefuse: true, reponses: { journal: { texte: 'x' } } });
  await r.ouvrir();
  await r.clic('copierJournal');                 // rien encore lu : une chaîne vide
  assert.ok(r.j.messages.includes('! presse-papiers refusé'));
  // Résumés : aucun jour encore, ou une réponse sans liste.
  const v = monter({ reponses: { jours: { jours: {} } } });
  await v.ouvrir();
  await v.clic('jours');
  assert.match(v.carte('jours'), /Aucun résumé/);
  const sansPrix = monter({ reponses: { jours: { jours: { jours: [{ date: '2026-11-19', zones: [{ min: 1, max: 2, moyenne: 1.5, heures: 0, kWh: 0 }] }] } } } });
  await sansPrix.ouvrir();
  await sansPrix.clic('jours');
  assert.doesNotMatch(sansPrix.carte('jours'), /€/);
  // Une action refusée par le socle : son message, en erreur.
  const k = monter({ reponses: { rapport: new Error('rapport désactivé'), journal: new Error('journal indisponible') } });
  await k.ouvrir();
  assert.equal(await k.clic('rapport'), null);
  assert.ok(k.j.messages.includes('! rapport désactivé'));
  assert.equal(await k.clic('journal'), null);
});

test('surveillance : adresses, heartbeat, format, Wi-Fi de secours ; enregistrer, effacer', async () => {
  let reseau = { alertes: 'ntfy.sh', heartbeat: 'hc-ping.com', heartbeatMinutes: 10, formatAlertes: 1, ssid: 'Maison', ssid2: 'Secours' };
  const h = monter({ reponses: { reseau: p => ({ reseau: { ...reseau, ...(p.urlAlertes === '' ? { alertes: '', heartbeat: '' } : {}) } }) } });
  await h.ouvrir();
  const t = h.carte('surv');
  assert.match(t, /Alertes envoyées à ntfy\.sh/);
  assert.match(t, /Heartbeat vers hc-ping\.com, toutes les 10 min/);
  assert.match(t, /Maison.*Secours/);
  assert.equal(h.racine.querySelector('#sv-fa').value, '1');
  h.racine.querySelector('#sv-ua').value = 'https://ntfy.sh/nouveau';
  h.racine.querySelector('#sv-uh').value = 'https://hc-ping.com/abc';
  h.racine.querySelector('#sv-hm').value = '15';
  await h.soumettre('[data-form="sv-surveillance"]');
  const c = h.j.commandes.filter(x => x.action === 'reseau').at(-1);
  assert.deepEqual([c.urlAlertes, c.urlHeartbeat, c.heartbeatMinutes, c.formatAlertes], ['https://ntfy.sh/nouveau', 'https://hc-ping.com/abc', 15, 1]);
  assert.equal(h.racine.querySelector('#sv-ua').value, '');
  h.reglages.confirmer = false;
  assert.equal(await h.clic('couperAlertes'), undefined);
  h.reglages.confirmer = true;
  await h.clic('couperAlertes');
  assert.match(h.carte('surv'), /Aucune adresse d'alerte.*Pas de heartbeat/);
  assert.ok(h.j.messages.includes('Enregistré.') || h.j.messages.some(m => /nregistr/.test(m)));
  // Sans réseau connu, format JSON, sans Wi-Fi de secours.
  reseau = { formatAlertes: 0, heartbeatMinutes: 5 };
  const b = monter({ reponses: { reseau: { reseau } } });
  await b.ouvrir();
  assert.match(b.carte('surv'), /—/);
  assert.equal(b.racine.querySelector('#sv-fa').value, '0');
  // Un enregistrement refusé : l'erreur du socle, pas de « enregistré ».
  const k = monter({ reponses: { reseau: p => (p.heartbeatMinutes || p.urlAlertes === '' ? new Error('adresse refusée') : { reseau }) } });
  await k.ouvrir();
  k.racine.querySelector('#sv-ua').value = 'http://x';
  await k.soumettre('[data-form="sv-surveillance"]');
  assert.deepEqual(k.j.messages, ['! adresse refusée']);
  assert.equal(await k.clic('couperAlertes'), null);
  assert.deepEqual(k.j.messages, ['! adresse refusée', '! adresse refusée']);
});

test('alimentation : valeurs invalides, virgule décimale, confirmation refusée, enregistrée', async () => {
  const h = monter({ generauxRelus: true, reponses: { globaux: p => ({ globaux: { amperes: p.amperes || 5, watts: p.watts || 20, volts: p.volts || 12 } }) } });
  await h.ouvrir();
  assert.equal(h.racine.querySelector('#sv-a').value, '5');
  h.racine.querySelector('#sv-a').value = '';
  await h.soumettre('[data-form="sv-alim"]');
  assert.ok(h.j.messages.at(-1).startsWith('! '));
  h.racine.querySelector('#sv-a').value = '3,5';
  h.reglages.confirmer = false;
  await h.soumettre('[data-form="sv-alim"]');
  assert.ok(!h.j.commandes.some(c => c.action === 'globaux' && c.amperes));
  h.reglages.confirmer = true;
  await h.soumettre('[data-form="sv-alim"]');
  assert.deepEqual(h.j.commandes.filter(c => c.action === 'globaux' && c.amperes).map(c => c.amperes), [3.5]);
  assert.equal(h.j.relus.length, 1);
  // En anglais, le point décimal ; sans generauxRelus, rien d'autre.
  const en = monter({ langue: 'en', reponses: { globaux: { ok: false, globaux: { amperes: 2, watts: 24, volts: 12 } } } });
  await en.ouvrir();
  await en.soumettre('[data-form="sv-alim"]');
  assert.ok(!en.j.messages.some(m => /saved/i.test(m) && !m.startsWith('!')));
  const k = monter({ reponses: { globaux: p => (p.amperes ? new Error('refusé') : { globaux: { amperes: 2, watts: 24, volts: 12 } }) } });
  await k.ouvrir();
  await k.soumettre('[data-form="sv-alim"]');
  assert.ok(k.j.messages.includes('! refusé'));
});

test('sauvegarde : téléchargée ; restauration d\'un fichier valable, invalide, ou annulée', async () => {
  const h = monter({ reponses: { sauvegarde: { sauvegarde: { format: 'terrarium-sauvegarde', zones: [] } } } });
  await h.ouvrir();
  await h.clic('telechargerSauvegarde');
  assert.equal(h.j.telecharges[0].nom, `sauvegarde-${ID}.json`);
  let clics = 0;
  h.racine.querySelector('#sv-fichier').click = () => { clics++; };
  await h.clic('restaurer');
  assert.equal(clics, 1);
  await h.sv.fichier({ name: 'x.json', contenu: '{pas du json' });
  await h.sv.fichier({ name: 'x.json', erreur: 'illisible' });
  await h.sv.fichier({ name: 'x.json', contenu: '{"format":"autre"}' });
  assert.equal(h.j.messages.filter(m => m.startsWith('! ')).length, 3);
  h.reglages.confirmer = false;
  await h.sv.fichier({ name: 's.json', contenu: '{"format":"terrarium-sauvegarde"}' });
  h.reglages.confirmer = true;
  await h.sv.fichier({ name: 's.json', contenu: '{"format":"terrarium-sauvegarde"}' });
  assert.equal(h.j.commandes.filter(c => c.action === 'restaurer').length, 1);
  await h.sv.fichier(null);
  // Une sauvegarde que le socle ne rend pas : rien à télécharger.
  const k = monter({ reponses: { sauvegarde: { ok: true } } });
  await k.ouvrir();
  await k.clic('telechargerSauvegarde');
  assert.equal(k.j.telecharges.length, 0);
  // Pas de champ fichier dans la page : rien.
  const sans = monter({});
  await sans.ouvrir();
  sans.racine.querySelector('#sv-fichier').remove();
  await sans.clic('restaurer');
});

// --- assistance (serveur Terrariums) -----------------------------------------------
const DEMANDES = [
  { n: 3, socle: ID, statut: 'attente client', messages: [{ de: 'client', t: '2026-11-19T08:00:00Z', texte: 'Zone 2 froide' }, { de: 'support', t: '2026-11-19T09:00:00Z', texte: 'Sonde débranchée ?' }] },
  { n: 1, socle: ID, statut: 'archivée', messages: [] },
  { n: 2, socle: 'terraAUTRE1', statut: 'nouvelle', messages: [] }
];
function serveur(o = {}) {
  return {
    repondre: (m, c) => {
      if (o.panne) return new Error('serveur injoignable');
      if (c === '/api/support/acces' && m === 'GET') return o.acces === undefined ? { acces: [{ id: ID, actif: false }] } : o.acces;
      if (c === '/api/support/demandes' && m === 'GET') return o.demandes === undefined ? { demandes: DEMANDES } : o.demandes;
      if (o.refus && o.refus.test(`${m} ${c}`)) return new Error('refusé par le serveur');
      return { ok: true };
    }
  };
}

test('assistance (client) : lecture des demandes, statuts, réponses ; relue après 20 s', async () => {
  const h = monter({ equipe: false, serveur: serveur() });
  await h.ouvrir();
  const t = h.carte('support');
  assert.match(t, /Demande n° ?3.*réponse du support/i);
  assert.match(t, /Sonde débranchée \?/);
  assert.match(t, /archivée/);                             // statut inconnu : tel quel
  assert.doesNotMatch(t, /terraAUTRE1/);
  assert.equal(h.racine.querySelector('details.demande-support').open, true);
  const lus = h.j.appels.length;
  await h.ouvrir();
  assert.equal(h.j.appels.length, lus);
  await h.horloge.avancer(20001);
  await h.ouvrir();
  assert.equal(h.j.appels.length, lus + 2);
  // En anglais : la date courte à l'anglaise.
  const en = monter({ langue: 'en', equipe: false, serveur: serveur() });
  await en.ouvrir();
  assert.match(en.carte('support'), /19\/11\/2026/);
});

test('assistance : réponses du serveur sans listes, serveur en panne, socle inconnu de l\'application', async () => {
  const vide = monter({ equipe: false, serveur: serveur({ acces: {}, demandes: {} }) });
  await vide.ouvrir();
  assert.match(vide.carte('support'), /Demander de l'aide/);
  const panne = monter({ equipe: false, serveur: serveur({ panne: true }) });
  await panne.ouvrir();
  assert.match(panne.carte('support'), /serveur injoignable/);
  // Un serveur connu mais inactif : rien n'est demandé.
  const inactif = monter({ equipe: false, serveur: { actif: false } });
  await inactif.ouvrir();
  assert.equal(inactif.j.appels.length, 0);
  // Hors ligne, ou sans état connu pour ce socle (traité comme hors ligne) : l'accès ne s'ouvre pas.
  const horsLigne = monter({ equipe: false, serveur: serveur() });
  horsLigne.etat.enLigne = false;
  await horsLigne.ouvrir();
  assert.match(horsLigne.carte('support'), /allumé et connecté/);
  const inconnu = monter({ equipe: false, serveur: serveur(), etatInconnu: true });
  await inconnu.ouvrir();
  assert.match(inconnu.carte('support'), /allumé et connecté/);
});

test('assistance : accès ouvert, demandé (socle en ligne ou non), fermé ; autoriser, refuser, fermer', async () => {
  const jusqua = '2026-11-21T10:00:00Z';
  const ouvert = monter({ equipe: false, serveur: serveur({ acces: { acces: [{ id: ID, actif: true, jusqua, prolonge: true }] } }) });
  await ouvert.ouvrir();
  assert.match(ouvert.carte('support'), /prolong/);
  const demande = (enLigne, o = {}) => monter({ equipe: false, etat: { enLigne }, confirmer: o.confirmer, reponses: o.reponses,
    serveur: serveur({ acces: { acces: [{ id: ID, actif: false, demandeAcces: { n: 3 } }] }, demandes: { demandes: [] }, refus: o.refus }) });
  const horsLigne = demande(false);
  await horsLigne.ouvrir();
  assert.ok(!horsLigne.bouton('autoriserSupport'));
  assert.ok(horsLigne.bouton('refuserSupport'));
  const enLigne = demande(true);
  await enLigne.ouvrir();
  assert.ok(enLigne.bouton('autoriserSupport'));
  // Autoriser : la clé va au socle (24 h), puis au serveur.
  await enLigne.clic('autoriserSupport');
  const ouvrir = enLigne.j.commandes.find(c => c.action === 'service' && c.op === 'ouvrir');
  assert.match(ouvrir.cle, /^[0-9a-f]{64}$/);
  assert.equal(ouvrir.heures, 24);
  assert.ok(enLigne.j.appels.includes('POST /api/support/acces'));
  // Le serveur refuse la clé : le socle referme aussitôt, l'erreur est dite.
  const refus = demande(true, { refus: /POST \/api\/support\/acces$/ });
  await refus.ouvrir();
  await refus.clic('autoriserSupport');
  assert.ok(refus.j.commandes.some(c => c.op === 'fermer'));
  assert.ok(refus.j.messages.includes('! refusé par le serveur'));
  // Même la fermeture échoue : l'erreur du serveur reste celle qu'on dit.
  const double = demande(true, { refus: /POST \/api\/support\/acces$/, reponses: { service: p => (p.op === 'fermer' ? new Error('socle muet') : { ok: true }) } });
  await double.ouvrir();
  await double.clic('autoriserSupport');
  assert.ok(double.j.messages.includes('! refusé par le serveur'));
  // Le socle refuse d'ouvrir.
  const socleRefuse = demande(true, { reponses: { service: new Error('signature invalide') } });
  await socleRefuse.ouvrir();
  await socleRefuse.clic('autoriserSupport');
  assert.ok(socleRefuse.j.messages.includes('! signature invalide'));
  // Annulé.
  const annule = demande(true, { confirmer: false });
  await annule.ouvrir();
  assert.equal(await annule.clic('autoriserSupport'), undefined);
  assert.equal(await annule.clic('fermerSupport'), undefined);
  // Refuser : accepté, ou en erreur.
  await enLigne.clic('refuserSupport');
  assert.ok(enLigne.j.appels.includes(`POST /api/support/acces/${ID}/refuser`));
  const refusRefuse = demande(true, { refus: /refuser/ });
  await refusRefuse.ouvrir();
  await refusRefuse.clic('refuserSupport');
  assert.ok(refusRefuse.j.messages.includes('! refusé par le serveur'));
  // Fermer : l'un des deux suffit ; les deux en échec, l'erreur du serveur.
  await ouvert.clic('fermerSupport');
  assert.ok(ouvert.j.appels.includes(`DELETE /api/support/acces/${ID}`));
  const fermeKo = monter({ equipe: false, reponses: { service: new Error('socle muet') },
    serveur: serveur({ refus: /DELETE/, acces: { acces: [{ id: ID, actif: true, jusqua }] } }) });
  await fermeKo.ouvrir();
  await fermeKo.clic('fermerSupport');
  assert.ok(fermeKo.j.messages.includes('! refusé par le serveur'));
  await fermeKo.clic('actualiserSupport');
  // Rafraîchir après un signal du serveur, oublier un socle.
  await fermeKo.sv.rafraichirSupport(ID);
  fermeKo.sv.oublier(ID);
});

test('assistance : écrire une demande, répondre, texte vide, envoi refusé', async () => {
  const h = monter({ equipe: false, serveur: serveur({ acces: { acces: [] }, demandes: { demandes: [DEMANDES[0]] } }) });
  await h.ouvrir();
  // Une demande en cours : écrire une nouvelle demande reste possible, plus bas.
  const formulaires = [...h.racine.querySelectorAll('form')].map(f => f.dataset.form);
  assert.deepEqual(formulaires, ['sv-message', 'sv-nouvelle']);
  await h.soumettre('[data-form="sv-nouvelle"]');                 // vide : rien
  assert.ok(!h.j.appels.includes('POST /api/support/demandes'));
  h.racine.querySelector('#sv-nouvelle').value = '  La zone 1 ne chauffe plus  ';
  await h.soumettre('[data-form="sv-nouvelle"]');
  assert.ok(h.j.appels.includes('POST /api/support/demandes'));
  h.racine.querySelector('#sv-rep-3').value = 'Merci, c\'était ça';
  await h.soumettre('[data-form="sv-message"]');
  assert.ok(h.j.appels.includes('POST /api/support/demandes/3/messages'));
  const k = monter({ equipe: false, serveur: serveur({ refus: /POST/ }) });
  await k.ouvrir();
  k.racine.querySelector('#sv-nouvelle').value = 'Bonjour';
  await k.soumettre('[data-form="sv-nouvelle"]');
  assert.ok(k.j.messages.includes('! refusé par le serveur'));
  // Un formulaire inconnu : ignoré.
  const f = k.w.document.createElement('form'); f.dataset.form = 'autre';
  await k.sv.soumettre(f);
});

test('suivi rapproché : proposé, activé (7 ou 35 jours, date ou non), coupé ; hors ligne ; lecture seule', async () => {
  const suivi = { periode: 0 };
  const h = monter({ equipe: false, serveur: serveur(), reponses: { suivi: p => ({ suivi: p.periode ? { periode: p.periode, jours: p.jours, jusqua: p.jours === 35 ? Date.parse('2026-12-25T10:00:00Z') / 1000 : undefined } : suivi }) } });
  await h.ouvrir();
  assert.match(h.carte('suivi'), /7 jours|7 days/);
  h.reglages.confirmer = false;
  assert.equal(await h.clic('suiviActiver', { dataset: { jours: '35' } }), undefined);
  h.reglages.confirmer = true;
  await h.clic('suiviActiver', { dataset: {} });                       // 7 jours par défaut
  assert.ok(h.j.commandes.some(c => c.action === 'suivi' && c.jours === 7 && c.periode === 5));
  assert.match(h.carte('suivi'), /toutes les 5 s|every 5 s/);
  await h.clic('suiviActiver', { dataset: { jours: '35' } });
  assert.match(h.carte('suivi'), /25\/12\/2026/);
  await h.clic('suiviCouper');
  assert.ok(h.j.commandes.some(c => c.action === 'suivi' && c.periode === 0));
  // La réponse du socle ne vaut que dix secondes : sa santé reprend la main.
  await h.horloge.avancer(10001);
  h.etat.sante = { cpt: 2, suivi: { periode: 5, jours: 7, jusqua: Date.parse('2026-11-27T10:00:00Z') / 1000 } };
  h.etat.enLigne = false;
  await h.ouvrir();
  assert.match(h.carte('suivi'), /hors ligne/);
  h.etat.sante = { cpt: 2 };
  await h.ouvrir();
  assert.match(h.carte('suivi'), /hors ligne/);
  // Une réponse sans suivi (firmware d'avant) : rien ne change.
  const sans = monter({ equipe: false, serveur: serveur(), reponses: { suivi: { ok: true } } });
  await sans.ouvrir();
  await sans.clic('suiviActiver', { dataset: { jours: '7' } });
  await sans.clic('suiviCouper');
  assert.ok(!sans.j.messages.some(m => /activ|coup/i.test(m)));
  // Socle partagé en lecture seule, ou sans compteur de santé : pas de carte.
  const lecture = monter({ equipe: false, lectureSeule: true, serveur: serveur() });
  await lecture.ouvrir();
  assert.equal(lecture.racine.querySelector('[data-sv-carte="suivi"]').hidden, true);
  const nonLecture = monter({ equipe: false, lectureSeule: false, serveur: serveur(), etat: { sante: undefined } });
  await nonLecture.ouvrir();
  assert.equal(nonLecture.racine.querySelector('[data-sv-carte="suivi"]').hidden, true);
});

test('interface : aucun socle ouvert, onglet fermé, page sans racine, carte absente, action inconnue', async () => {
  const h = monter({});
  await h.ouvrir();
  h.reglages.socle = null;
  assert.equal(await h.sv.clic('relire', { dataset: {} }), undefined);
  assert.equal(await h.sv.soumettre(h.racine.querySelector('form')), undefined);
  await h.sv.fichier({ name: 'x', contenu: '{}' });
  h.sv.patcher();
  h.reglages.socle = ID;
  assert.equal(await h.clic('inconnue'), undefined);
  h.racine.querySelector('[data-sv-carte="jours"]').remove();
  h.sv.patcher();
  // Socle d'un autre identifiant (état inconnu), vue de l'équipe : rien n'est peint.
  h.reglages.socle = 'terraAUTRE1';
  const avant = h.j.peintures;
  h.sv.patcher();
  assert.equal(h.j.peintures, avant);
  const sans = monter({ sansRacine: true });
  sans.sv.patcher();
  assert.equal(sans.j.peintures, 0);
});
