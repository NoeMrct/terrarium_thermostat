'use strict';
/* Socle factice aux règles du firmware 3.5 (protocole 4 + accès support),
   partagé par les tests du support : commandes signées par le code
   d'appairage ou, pendant un accès ouvert, par la clé de session ; « service »
   ouvrir (code seulement), prolonger, fermer, état.
   options.refuser : actions auxquelles il répond « non » (ok: false). */

const crypto = require('crypto');
const mqtt = require('mqtt');

async function socleFactice(port, id, motDePasse, code, { refuser = [] } = {}) {
  const s = { id, code, service: null, journal: [], reglages: { zones: [{ nom: 'Chaud', jour: 31 }, { nom: 'Frais', jour: 26 }] }, recues: [] };
  const c = mqtt.connect(`mqtt://127.0.0.1:${port}`, { username: id, password: motDePasse, clientId: 'factice-' + id });
  await new Promise((res, rej) => { c.on('connect', res); c.on('error', rej); });
  const actif = () => !!s.service && Date.now() / 1000 < s.service.jusqua;
  const repondre = (req, ok, corps = {}) => c.publish(`terrarium/${id}/reponse`, JSON.stringify({ req, ok, ...corps }));
  const hmac = (cle, t) => crypto.createHmac('sha256', cle).update(t, 'utf8').digest('hex');
  s.publierSante = () => c.publish(`terrarium/${id}/sante`, JSON.stringify({ proto: 4, version: '3.5.0', uptime: 1000, rssi: -60, heap: 170000, heapMin: 140000,
    ...(actif() ? { service: { actif: true, jusqua: s.service.jusqua } } : {}) }), { retain: true });
  c.subscribe(`terrarium/${id}/cmd`);
  c.publish(`terrarium/${id}/statut`, 'en ligne', { retain: true });
  s.publierSante();
  c.publish(`terrarium/${id}/zone1/etat`, JSON.stringify({ temp: 30.5, consigne: 31, defaut: '0' }));
  c.publish(`terrarium/${id}/zone2/etat`, JSON.stringify({ temp: 25.9, consigne: 26, defaut: '0' }));
  c.on('message', (sujet, charge) => {
    let env;
    try { env = JSON.parse(charge.toString()); } catch (e) { return; }
    if (typeof env.c !== 'string') return repondre(env.req || '', false, { erreur: 'jeton invalide' });
    let d;
    try { d = JSON.parse(env.c); } catch (e) { return repondre('', false, { erreur: 'JSON invalide' }); }
    let parSupport = false;
    if (env.sig !== hmac(s.code, env.c)) {
      if (actif() && env.sig === hmac(s.service.cle, env.c)) parSupport = true;
      else return repondre(d.req, false, { erreur: 'signature invalide' });
    }
    s.recues.push({ action: d.action, parSupport, d });
    if (parSupport && !['etat', 'version'].includes(d.action)) s.journal.push(`Support : ${d.action}`);
    if (refuser.includes(d.action)) return repondre(d.req, false, { erreur: `${d.action} refusée par ce socle` });
    const maintenant = Math.floor(Date.now() / 1000);
    switch (d.action) {
      case 'service': {
        const h = d.heures || 24;
        if (d.op === 'ouvrir') {
          if (parSupport) return repondre(d.req, false, { erreur: "seul le proprietaire ouvre l'acces support" });
          s.service = { cle: d.cle, ouvert: maintenant, jusqua: maintenant + h * 3600 };
        } else if (d.op === 'prolonger') {
          if (!actif()) return repondre(d.req, false, { erreur: 'aucun acces support ouvert' });
          s.service.jusqua = Math.min(Math.max(s.service.jusqua, maintenant + h * 3600), s.service.ouvert + 7 * 86400);
        } else if (d.op === 'fermer') s.service = null;
        s.publierSante();
        const a = actif();
        return repondre(d.req, true, { service: { actif: a, ouvert: a ? s.service.ouvert : 0, jusqua: a ? s.service.jusqua : 0, par: parSupport ? 'support' : 'proprietaire' } });
      }
      case 'globaux': return repondre(d.req, true, { amperes: 3 });
      case 'sauvegarde': return repondre(d.req, true, { sauvegarde: { format: 'terrarium-sauvegarde', appareil: id, date: new Date().toISOString(), zones: JSON.parse(JSON.stringify(s.reglages.zones)) } });
      case 'restaurer':
        if (!d.sauvegarde || d.sauvegarde.format !== 'terrarium-sauvegarde') return repondre(d.req, false, { erreur: 'sauvegarde attendue' });
        s.reglages.zones = JSON.parse(JSON.stringify(d.sauvegarde.zones));
        return repondre(d.req, true, { message: `Configuration de ${d.sauvegarde.appareil} restauree` });
      case 'zone': s.reglages.zones[d.z].jour = d.jour; return repondre(d.req, true);
      case 'sondes': return repondre(d.req, true, { sondes: { sondes: [{ rom: '28FF000011112222', temp: 30.4, zone: 0 }], liaisons: [] } });
      case 'journal': return repondre(d.req, true, { texte: s.journal.join('\n') });
      case 'motdepasse-local': {   // s.mdpLocal : { refuser, illisible, utilisateur }
        // Masqué comme le fait protocole.cpp, pour la clé qui a signé.
        const o = s.mdpLocal || {};
        if (o.refuser) return repondre(d.req, false, { erreur: 'refusé' });
        s.mdpLocaux = (s.mdpLocaux || 0) + 1;
        const sel = crypto.randomBytes(8).toString('hex');
        const masque = crypto.createHmac('sha256', parSupport ? s.service.cle : s.code).update(`motdepasse-local|${sel}`).digest();
        const chiffre = Buffer.from(Buffer.from(`nouveau-mdp-${s.mdpLocaux}`).map((x, i) => x ^ masque[i])).toString('hex');
        return repondre(d.req, true, { ...(o.illisible ? { motDePasseChiffre: 'zz' } : { motDePasseChiffre: chiffre, sel }),
          ...(o.utilisateur ? { utilisateur: o.utilisateur } : {}) });
      }
      default: return repondre(d.req, false, { erreur: 'action inconnue' });
    }
  });
  s.client = c;
  return s;
}

// Ce que fait l'application : tirer une clé, ouvrir sur le socle (commande
// signée avec le code d'appairage) ; la clé est rendue pour la remettre au serveur.
async function ouvrirDepuisAppli(portMqtt, jetonAdmin, socle, heures = 24) {
  const cle = crypto.randomBytes(32).toString('hex');
  const ok = await new Promise(res => {
    const req = 'appli' + Math.random().toString(36).slice(2, 8);
    const cc = JSON.stringify({ req, action: 'service', op: 'ouvrir', cle, heures, ts: Math.floor(Date.now() / 1000) });
    const ecoute = mqtt.connect(`mqtt://127.0.0.1:${portMqtt}`, { username: 'admin', password: jetonAdmin });
    ecoute.on('connect', () => {
      ecoute.subscribe(`terrarium/${socle.id}/reponse`);
      ecoute.publish(`terrarium/${socle.id}/cmd`, JSON.stringify({ c: cc, sig: crypto.createHmac('sha256', socle.code).update(cc).digest('hex') }));
    });
    ecoute.on('message', (_, ch) => { const r = JSON.parse(ch.toString()); if (r.req === req) { ecoute.end(true); res(r.ok); } });
  });
  if (ok !== true) throw new Error(`le socle ${socle.id} n'a pas ouvert la session`);
  return cle;
}

module.exports = { socleFactice, ouvrirDepuisAppli };
