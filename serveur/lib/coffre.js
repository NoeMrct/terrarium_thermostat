'use strict';
/* Coffre des secrets des socles.

   Ce que seul le poste qui a monté un socle connaissait — le mot de passe de
   sa page locale, son code d'appairage, le mot de passe de son Wi-Fi
   d'installation — est gardé ici, chiffré (AES-256-GCM, clé tirée du jeton
   d'administration, qui ne vit pas avec les données : les sauvegardes ne
   contiennent rien de lisible). L'équipe (administrateurs et rôle atelier) le
   relit depuis n'importe quel poste ou depuis la console ; chaque écriture,
   lecture et effacement entre au journal d'audit, sans les valeurs.

   À l'expédition chez un client, tout est effacé (le code d'appairage ne doit
   rester que sur l'étiquette), sauf pour un prototype de l'équipe que l'atelier
   a marqué « garder ».

   donnees/coffre.json : { v: 1, socles: { <id>: { web, code, ap, garder, maj, par } } }
   où chaque valeur secrète est { iv, ct, tag }. */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ID = /^terra[0-9A-Za-z]{6}$/;
const CODE = /^[0-9A-Za-z]{24}$/;
const texteCourt = (v, n = 64) => (typeof v === 'string' ? v.slice(0, n) : '');

class Coffre {
  constructor(dossier, { cleSecrete = null, audit = null, maintenant = () => Date.now() } = {}) {
    this.fichier = path.join(dossier, 'coffre.json');
    this.audit = audit;
    this.maintenant = maintenant;
    this.cle = Coffre.cle(dossier, cleSecrete);
    this.d = { v: 1, socles: {} };
    try {
      const lu = JSON.parse(fs.readFileSync(this.fichier, 'utf8'));
      if (lu && lu.v === 1 && lu.socles && typeof lu.socles === 'object') this.d = lu;
    } catch (e) { /* premier démarrage */ }
  }

  // Même graine que la clé du Wi-Fi du banc, autre usage : une clé distincte.
  static cle(dossier, secret) {
    let ikm = secret ? String(secret) : null;
    if (!ikm) {
      const f = path.join(dossier, 'atelier.cle');
      try { ikm = fs.readFileSync(f, 'utf8').trim(); } catch (e) { ikm = ''; }
      if (!ikm) {
        ikm = crypto.randomBytes(32).toString('hex');
        fs.mkdirSync(dossier, { recursive: true });
        fs.writeFileSync(f, ikm + '\n', { mode: 0o600 });
      }
    }
    return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(ikm), Buffer.from('terrariums'), Buffer.from('atelier/coffre'), 32));
  }

  chiffrer(texte) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.cle, iv);
    const ct = Buffer.concat([c.update(String(texte), 'utf8'), c.final()]);
    return { iv: iv.toString('base64'), ct: ct.toString('base64'), tag: c.getAuthTag().toString('base64') };
  }
  dechiffrer(x) {
    if (!x || typeof x !== 'object') return null;
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', this.cle, Buffer.from(x.iv, 'base64'));
      d.setAuthTag(Buffer.from(x.tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(x.ct, 'base64')), d.final()]).toString('utf8');
    } catch (e) { return null; }      // clé changée (nouveau jeton d'administration) : illisible
  }

  sauver() {
    fs.mkdirSync(path.dirname(this.fichier), { recursive: true });
    const tmp = this.fichier + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.d), { mode: 0o600 });
    fs.renameSync(tmp, this.fichier);
  }

  // Ce que le coffre sait de chaque socle, sans rien déchiffrer.
  liste() {
    const r = {};
    for (const id of Object.keys(this.d.socles)) r[id] = this.resume(id);
    return r;
  }

  // Ce que le coffre sait d'un socle, sans rien déchiffrer.
  resume(id) {
    const s = this.d.socles[id];
    if (!s) return null;
    return { web: !!s.web, code: !!s.code, ap: !!s.ap, garder: !!s.garder, maj: s.maj || null };
  }

  // Écrit ce qui est fourni ; ce qui manque reste tel quel.
  ecrire(id, d, qui) {
    if (!ID.test(id)) throw new Error('identifiant de socle invalide');
    if (!d || typeof d !== 'object') throw new Error('secrets attendus');
    const s = this.d.socles[id] || {};
    const champs = [];
    if (d.web !== undefined) {
      if (d.web === null) delete s.web;
      else {
        const u = texteCourt(d.web.utilisateur, 32), m = texteCourt(d.web.motDePasse, 64);
        if (!u || !m) throw new Error('web : utilisateur et mot de passe attendus');
        s.web = { utilisateur: u, motDePasse: this.chiffrer(m) };
      }
      champs.push('web');
    }
    if (d.code !== undefined) {
      if (d.code === null) delete s.code;
      else {
        if (!CODE.test(String(d.code))) throw new Error('code d\'appairage : 24 caractères attendus');
        s.code = this.chiffrer(String(d.code));
      }
      champs.push('code');
    }
    if (d.ap !== undefined) {
      if (d.ap === null) delete s.ap;
      else {
        const ssid = texteCourt(d.ap.ssid, 32), m = texteCourt(d.ap.motDePasse, 64);
        if (!ssid || m.length < 8) throw new Error('ap : réseau et mot de passe (8 caractères au moins) attendus');
        s.ap = { ssid, motDePasse: this.chiffrer(m) };
      }
      champs.push('ap');
    }
    if (typeof d.garder === 'boolean') { s.garder = d.garder; champs.push('garder'); }
    if (!champs.length) throw new Error('rien à écrire');
    s.maj = new Date(this.maintenant()).toISOString();
    s.par = qui || null;
    if (!s.web && !s.code && !s.ap && !s.garder) delete this.d.socles[id];
    else this.d.socles[id] = s;
    this.sauver();
    if (this.audit) this.audit.noter({ qui, action: 'coffre.ecrire', cible: id, details: { champs } });
    return this.resume(id);
  }

  // Les secrets en clair, pour l'équipe : chaque lecture est tracée.
  lire(id, qui) {
    const s = this.d.socles[id];
    if (!s) return null;
    const r = { id, garder: !!s.garder, maj: s.maj || null, illisibles: [] };
    if (s.web) {
      const m = this.dechiffrer(s.web.motDePasse);
      if (m === null) r.illisibles.push('web'); else r.web = { utilisateur: s.web.utilisateur, motDePasse: m };
    }
    if (s.code) {
      const c = this.dechiffrer(s.code);
      if (c === null) r.illisibles.push('code'); else r.code = c;
    }
    if (s.ap) {
      const m = this.dechiffrer(s.ap.motDePasse);
      if (m === null) r.illisibles.push('ap'); else r.ap = { ssid: s.ap.ssid, motDePasse: m };
    }
    if (this.audit) this.audit.noter({ qui, action: 'coffre.lire', cible: id, details: { champs: ['web', 'code', 'ap'].filter(k => r[k]) } });
    return r;
  }

  // Le code d'appairage seul, pour une vérification du serveur (sans trace : rien ne sort).
  code(id) {
    const s = this.d.socles[id];
    return s && s.code ? this.dechiffrer(s.code) : null;
  }

  // Expédié chez un client : tout s'efface, sauf un prototype gardé.
  surExpedition(id, qui) {
    const s = this.d.socles[id];
    if (!s || s.garder) return false;
    return this.effacer(id, qui, 'expédition');
  }

  effacer(id, qui, raison = 'demande') {
    if (!this.d.socles[id]) return false;
    delete this.d.socles[id];
    this.sauver();
    if (this.audit) this.audit.noter({ qui, action: 'coffre.effacer', cible: id, details: { raison } });
    return true;
  }
}

module.exports = { Coffre };
