'use strict';
/* Client SMTP du serveur, au-delà du relais local en clair : STARTTLS (le
   texte ne part chiffré qu'après la poignée de main), TLS d'emblée (smtps),
   autorité privée du relais, refus du texte en clair vers un relais distant,
   accueil inattendu, commande refusée (sans jamais citer l'AUTH), relais qui
   coupe, relais muet (délai). Certificat fait pour le banc avec openssl.
     npm test  (node --test test/) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const net = require('net');
const tls = require('tls');
const path = require('path');
const { execFileSync } = require('child_process');
const { Courriel } = require('../lib/courriel');

// Un certificat pour « localhost », signé par lui-même (il sert aussi d'autorité).
function certificat() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrarium-smtp-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(d, 'cle.pem'), '-out', path.join(d, 'cert.pem'),
    '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
  return { key: fs.readFileSync(path.join(d, 'cle.pem')), cert: fs.readFileSync(path.join(d, 'cert.pem')) };
}

// Un relais SMTP de banc : `starttls` le propose, `implicite` parle TLS d'emblée,
// `accueil` remplace la bannière, `refuser` refuse une commande, `couper` ferme après l'accueil.
function relais({ cle, starttls = false, implicite = false, accueil = '220 relais de banc', refuser = null, couper = false, muet = false, hote = '127.0.0.1' } = {}) {
  const recus = [];
  const parler = (s, enTls) => {
    let tampon = '', donnees = false;
    const courant = { enTls };
    if (muet) return;
    s.write(accueil + '\r\n');
    if (couper) { setTimeout(() => s.destroy(), 20); return; }
    const surDonnees = d => {
      tampon += d.toString('utf8');
      let fin;
      while ((fin = tampon.indexOf('\r\n')) >= 0) {
        const ligne = tampon.slice(0, fin); tampon = tampon.slice(fin + 2);
        if (donnees) {
          if (ligne === '.') { donnees = false; recus.push(courant); s.write('250 reçu\r\n'); } else courant.message = (courant.message || '') + ligne + '\r\n';
          continue;
        }
        if (refuser && ligne.startsWith(refuser)) { s.write('535 non\r\n'); continue; }
        if (/^EHLO/i.test(ligne)) s.write(`250-relais\r\n${starttls && !enTls ? '250-STARTTLS\r\n' : ''}250 AUTH PLAIN\r\n`);
        else if (ligne === 'STARTTLS') {
          s.write('220 allons-y\r\n');
          s.removeListener('data', surDonnees);
          const t = new tls.TLSSocket(s, { isServer: true, key: cle.key, cert: cle.cert });
          t.on('error', () => {});
          parlerTls(t);
          return;
        } else if (/^AUTH PLAIN /.test(ligne)) s.write('235 ok\r\n');
        else if (/^MAIL FROM:/.test(ligne)) s.write('250 ok\r\n');
        else if (/^RCPT TO:/.test(ligne)) s.write('250 ok\r\n');
        else if (ligne === 'DATA') { donnees = true; s.write('354 vas-y\r\n'); }
        else if (ligne === 'QUIT') { s.write('221 au revoir\r\n'); s.end(); }
        else s.write('500 inconnu\r\n');
      }
    };
    s.on('data', surDonnees);
    s.on('error', () => {});
  };
  // Après STARTTLS : le même dialogue, chiffré, sans nouvelle bannière.
  const parlerTls = t => {
    let tampon = '', donnees = false;
    const courant = { enTls: true };
    t.on('data', d => {
      tampon += d.toString('utf8');
      let fin;
      while ((fin = tampon.indexOf('\r\n')) >= 0) {
        const ligne = tampon.slice(0, fin); tampon = tampon.slice(fin + 2);
        if (donnees) { if (ligne === '.') { donnees = false; recus.push(courant); t.write('250 reçu\r\n'); } continue; }
        if (/^EHLO/i.test(ligne)) t.write('250-relais\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH PLAIN /.test(ligne)) t.write('235 ok\r\n');
        else if (/^(MAIL FROM|RCPT TO):/.test(ligne)) t.write('250 ok\r\n');
        else if (ligne === 'DATA') { donnees = true; t.write('354 vas-y\r\n'); }
        else if (ligne === 'QUIT') { t.write('221 au revoir\r\n'); t.end(); }
      }
    });
  };
  const serveur = implicite ? tls.createServer({ key: cle.key, cert: cle.cert }, s => { s.on('error', () => {}); parler(s, true); })
    : net.createServer(s => parler(s, false));
  serveur.on('tlsClientError', () => {});
  return new Promise(r => serveur.listen(0, hote, () => r({ serveur, recus, port: serveur.address().port })));
}

const message = { a: 'noe@exemple.fr', sujet: 'Essai', texte: 'Bonjour' };

test('SMTP : STARTTLS puis tout chiffré ; TLS d\'emblée ; autorité privée exigée', async () => {
  const cle = certificat();
  const r1 = await relais({ cle, starttls: true });
  try {
    await new Courriel(`smtp://u:m@localhost:${r1.port}`, { ca: cle.cert }).envoyer(message);
    assert.equal(r1.recus.length, 1);
    assert.equal(r1.recus[0].enTls, true, 'le message est parti après la poignée de main TLS');
    // STARTTLS sans l'autorité du relais : refusé à la poignée de main, rien ne part.
    await assert.rejects(new Courriel(`smtp://u:m@localhost:${r1.port}`, { delaiMs: 3000 }).envoyer(message), /SMTP : .*(certificate|certificat)/i);
    assert.equal(r1.recus.length, 1);
  } finally { r1.serveur.close(); }
  const r2 = await relais({ cle, implicite: true });
  try {
    await new Courriel(`smtps://u:m@localhost:${r2.port}`, { ca: cle.cert }).envoyer(message);
    assert.equal(r2.recus.length, 1);
    // Sans l'autorité du relais : le certificat est refusé, rien ne part.
    await assert.rejects(new Courriel(`smtps://u:m@localhost:${r2.port}`, { delaiMs: 3000 }).envoyer(message), /SMTP : .*(certificate|certificat)/i);
    assert.equal(r2.recus.length, 1);
  } finally { r2.serveur.close(); }
});

test('SMTP : refus en clair hors local, accueil inattendu, commande refusée, relais qui coupe ou se tait', async () => {
  const cle = certificat();
  // Un relais joint par une adresse non locale (127.0.0.2) sans STARTTLS : rien en clair.
  const distant = await relais({ cle, hote: '127.0.0.2' });
  try {
    await assert.rejects(new Courriel(`smtp://u:m@127.0.0.2:${distant.port}`).envoyer(message), /ne propose pas STARTTLS/);
    assert.equal(distant.recus.length, 0);
  } finally { distant.serveur.close(); }
  const r = await relais({ cle, accueil: '554 pas de service' });
  try { await assert.rejects(new Courriel(`smtp://127.0.0.1:${r.port}`).envoyer(message), /accueil inattendu/); } finally { r.serveur.close(); }
  const refus = await relais({ cle, refuser: 'AUTH' });
  try {
    const e = await new Courriel(`smtp://u:secret-tres-long@127.0.0.1:${refus.port}`).envoyer(message).catch(x => x);
    assert.match(e.message, /« AUTH » refusé \(535 non\)/);
    assert.equal(e.message.includes('secret'), false, 'jamais le mot de passe dans l\'erreur');
  } finally { refus.serveur.close(); }
  const coupe = await relais({ cle, couper: true });
  try { await assert.rejects(new Courriel(`smtp://127.0.0.1:${coupe.port}`).envoyer(message), /connexion fermée par le serveur/); } finally { coupe.serveur.close(); }
  const muet = await relais({ cle, muet: true });
  try { await assert.rejects(new Courriel(`smtp://127.0.0.1:${muet.port}`, { delaiMs: 150 }).envoyer(message), /délai dépassé/); } finally { muet.serveur.close(); }
  await assert.rejects(new Courriel('smtp://127.0.0.1:9').envoyer(message), /SMTP : .*ECONNREFUSED/);
  assert.throws(() => new Courriel('http://relais.exemple.fr'), /smtp:\/\/ ou smtps:\/\//);
});
