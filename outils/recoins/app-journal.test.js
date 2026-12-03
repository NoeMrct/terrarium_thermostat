'use strict';
/* Le journal d'un socle, lu en français : chaque sorte de ligne que le
   firmware écrit (étiquetées [DEFAUT z1]… ou en clair), avec et sans leurs
   détails, les lignes d'avant l'heure réseau, les passages en jour des deux
   zones à la même minute (une seule entrée), les filtres, le chargement, la
   panne, et les jours (aujourd'hui, hier, cette semaine, plus loin).
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, zone, CONFIG_BROKER } = require('./harnais');

const ID = 'terraABC123';
const J = '2026-11-20', HIER = '2026-11-19', SEMAINE = '2026-11-16', LOIN = '2026-10-02';
const LIGNES = [
  `${J} 09:00:00 | [PERIODE] Passage en jour, consigne 32.0 C`, `${J} 09:00:00 | [PERIODE] Passage en jour, consigne 27.5 C`,
  `${J} 08:30:00 | [PERIODE] Plage Matin, consigne 30.0 C`, `${J} 08:30:00 | [PERIODE] Plage Matin, consigne 26.0 C`,
  `${J} 08:20:00 | [PERIODE] Autre chose`,
  `${J} 08:10:00 | [DEFAUT z1] DEFAUT : SONDE (zone 1)`, `${J} 08:11:00 | [DEFAUT z2] DEFAUT : INCONNU.`, `${J} 08:12:00 | [DEFAUT] sans précision`,
  `${J} 08:13:00 | [RETABLI z1] Retabli`, `${J} 08:14:00 | [DERIVE z2] Derive (25.0 au lieu de 27.0)`, `${J} 08:15:00 | [DERIVE z2] Derive`,
  `${J} 08:16:00 | [DERIVE_FIN z2] Retour a 27.0 C`, `${J} 08:17:00 | [DERIVE_FIN z2] Retour`,
  `${J} 08:18:00 | [TROP_CHAUD z1] Trop chaud (36.5 C)`, `${J} 08:19:00 | [TROP_CHAUD z1] Trop chaud`,
  `${J} 08:20:00 | [SONDE_FIGEE z1] Sonde figee a 30.1 C`, `${J} 08:21:00 | [SONDE_FIGEE z1] Sonde figee`,
  `${J} 08:22:00 | [CHUTE z2] Chute`, `${J} 08:23:00 | [SANS_EFFET z2] Chauffe sans effet`, `${J} 08:24:00 | [AUTOTUNE z1] Autoreglage : ki 0.0006`,
  `${J} 08:25:00 | [INFO] Maintenance : chauffage coupe pour 30 min`, `${J} 08:26:00 | [INFO] Fin de maintenance`, `${J} 08:27:00 | [INFO] Autre information`,
  `${J} 08:28:00 | [NOUVEAU] Une étiquette inconnue`,
  `${HIER} 23:00:00 | Coupure de courant de 21:00 a 22:30, retour a 22:30`, `${HIER} 22:31:00 | Demarrage — mise sous tension`,
  `${HIER} 22:32:00 | MQTT connecte a broker`, `${HIER} 22:33:00 | MQTT deconnecte de broker`, `${HIER} 22:34:00 | MQTT : echec vers srv:8883 : TLS refusé`,
  `${HIER} 22:35:00 | WiFi perdu`, `${HIER} 22:36:00 | WiFi connecte a Maison, adresse 192.168.1.20`, `${HIER} 22:37:00 | Heure synchronisee par NTP`,
  `${HIER} 22:38:00 | Zone 1 modifiee via le canal de commande`, `${HIER} 22:39:00 | Consigne zone 2 modifiee via MQTT`,
  `${HIER} 22:40:00 | Reglages zone 1 modifies via l'interface web`, `${HIER} 22:41:00 | Reglages globaux modifies via le canal de commande`,
  `${HIER} 22:42:00 | Reglages globaux modifies via l'interface web`, `${HIER} 22:43:00 | Surveillance (alertes, heartbeat) modifiee`,
  `${SEMAINE} 10:00:00 | Jour et nuit cales sur le soleil : jour a 07:45, nuit a 17:20`, `${SEMAINE} 10:01:00 | Jour et nuit : retour aux horaires fixes`,
  `${SEMAINE} 10:02:00 | Plages horaires modifiees via le canal`, `${SEMAINE} 10:03:00 | Plages horaires coupees via le canal`,
  `${SEMAINE} 10:04:00 | Vacances : consignes -2.0 C, alertes`, `${SEMAINE} 10:05:00 | Vacances : consignes +0.0 C`, `${SEMAINE} 10:06:00 | Vacances terminees`,
  `${SEMAINE} 10:07:00 | Defauts leves via le canal de commande`, `${SEMAINE} 10:08:00 | Defauts leves via l'interface web`,
  `${SEMAINE} 10:09:00 | Historique efface`, `${SEMAINE} 10:10:00 | Acces support ouvert pour 24 h`, `${SEMAINE} 10:11:00 | Acces support prolonge`,
  `${SEMAINE} 10:12:00 | Acces support ferme`, `${SEMAINE} 10:13:00 | Support : reglage de la zone 1`, `${SEMAINE} 10:14:00 | Rapport quotidien envoye`,
  `${LOIN} 11:00:00 | Mise a jour validee`, `${LOIN} 11:01:00 | Mise a jour automatique vers 3.6.1`, `${LOIN} 11:02:00 | RETOUR ARRIERE vers 3.6.0`,
  `${LOIN} 11:03:00 | Sonde 28FF0011 disparue du bus`, `${LOIN} 11:04:00 | Zone 2 : sa sonde 28FF0011 ne repond plus`,
  `${LOIN} 11:05:00 | Zone 2 : sa sonde repond de nouveau`, `${LOIN} 11:06:00 | 3 redemarrages anormaux de suite`,
  `${LOIN} 11:07:00 | Commande MQTT refusee : signature invalide`, `${LOIN} 11:08:00 | Interface web : trop de tentatives`,
  `${LOIN} 11:09:00 | Essai de chauffe : zone 1, +0.5 C en 4 min`, `${LOIN} 11:10:00 | Identification lancee`,
  `${LOIN} 11:11:00 | ${'Une ligne que l\'application ne connaît pas, très longue. '.repeat(4)}`,
  '----- --:--:-- | Avant l\'heure réseau', 'ligne illisible'
];

async function journal(o = {}) {
  const h = creerApp({ stockage: { 'terrarium.config.v1': { broker: CONFIG_BROKER, socles: [{ id: ID, jeton: 'ABCDEFGHIJKLMNOPQRSTUVWX', nom: 'Pythons' }] } } });
  await h.avancer(10);
  await socleEnLigne(h, { zones: o.zones || [zone(0, { nom: 'Point chaud' }), zone(1, { nom: '' })] });
  h.repondre((id, c) => (c.action === 'journal' ? (o.repondre ? o.repondre() : { texte: (o.lignes || LIGNES).join('\n') }) : undefined));
  h.App.ouvrir(ID);
  h.App.panneau('journal');
  await h.avancer(100);
  return h;
}
const texte = h => h.texte('#detail [data-r="journal"]');

test('journal : chaque sorte de ligne, les deux zones à la même minute en une entrée, les jours', async () => {
  const h = await journal();
  const t = texte(h);
  for (const motif of [/Aujourd'hui/i, /Hier/i, /Point chaud/, /Zone 2/, /32,0° et 27,5°/, /Matin/, /Autre chose/, /Une étiquette inconnue/,
                       /TLS refusé/, /Maison/, /07:45 – 17:20/, /3\.6\.1/, /signature invalide/, /…/, /Avant l'heure réseau/, /octobre/]) {
    assert.match(t, motif, String(motif));
  }
  assert.equal(t.match(/32,0°/g).length, 1);
});

test('journal : filtres, vide, actualiser, chargement, panne', async () => {
  const h = await journal();
  for (const f of ['alertes', 'reglages', 'socle', 'tout', '']) {
    const b = h.w.document.createElement('button'); b.dataset.action = 'filtreJournal'; if (f) b.dataset.filtre = f; h.w.document.body.appendChild(b);
    await h.cliquer(b); await h.avancer(20);
  }
  await h.cliquer('#detail [data-action="actualiserJournal"]');
  await h.avancer(50);
  const vide = await journal({ lignes: ['2026-11-20 08:00:00 | Rapport quotidien envoye'] });
  const b = vide.w.document.createElement('button'); b.dataset.action = 'filtreJournal'; b.dataset.filtre = 'alertes'; vide.w.document.body.appendChild(b);
  await vide.cliquer(b); await vide.avancer(20);
  assert.match(texte(vide), /\S/);
  const panne = await journal({ repondre: () => ({ ok: false, erreur: 'journal indisponible' }) });
  assert.ok(panne.$('#detail [data-action="actualiserJournal"]'));
  const lent = await journal({ repondre: () => null });
  assert.match(texte(lent), /\S/);
  // Un socle dont on ne connaît pas encore les zones.
  const sans = await journal({ zones: [] });
  assert.match(texte(sans), /Zone 1/);
});
