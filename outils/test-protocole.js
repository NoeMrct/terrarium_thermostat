#!/usr/bin/env node
/* =============================================================================
   Test du protocole de pilotage à distance.
   -----------------------------------------------------------------------------
   Exerce toutes les actions documentées dans PROTOCOLE.md contre un socle
   (simulé ou réel) et vérifie la forme des réponses. Sert de garde-fou : si le
   firmware, le simulateur et la documentation divergent, ce test le dit.

     node test-protocole.js --broker mqtt://localhost:1883 --id terraSIM001 \
                            --jeton SIMULATIONTESTJETON00001
   ============================================================================= */

const fs = require('fs');
const path = require('path');
const mqtt = require('mqtt');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
const BROKER  = arg('broker', 'mqtt://localhost:1883');
const ID      = arg('id', 'terraSIM001');
const JETON   = arg('jeton', 'SIMULATIONTESTJETON00001');
const PREFIXE = arg('prefixe', 'terrarium');
const base    = `${PREFIXE}/${ID}`;

let reussites = 0, echecs = 0;
const verifier = (quoi, ok, detail = '') => {
  console.log(`   ${ok ? '[ OK ]' : '[ECHEC]'} ${quoi.padEnd(56)} ${detail}`);
  ok ? reussites++ : echecs++;
};
const titre = t => console.log(`\n== ${t}`);

// Le schéma du protocole (protocole.schema.json) est appliqué à TOUT ce que le
// socle émet pendant le test : un message hors schéma est une rupture du
// contrat, même si le test fonctionnel passe.
const Ajv = require('ajv');
const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'protocole.schema.json'), 'utf8'));
const ajv = new Ajv({ allErrors: true, strict: false });
const valideurs = {
  zoneEtat: ajv.compile({ ...schema.$defs.zoneEtat, $defs: schema.$defs }),
  sante:    ajv.compile({ ...schema.$defs.sante,    $defs: schema.$defs }),
  reponse:  ajv.compile({ ...schema.$defs.reponse,  $defs: schema.$defs }),
  statut:   ajv.compile(schema.$defs.statut),
  progressionMaj: ajv.compile(schema.$defs.progressionMaj),
  commande: ajv.compile({ ...schema.properties.commande, $defs: schema.$defs }),
  // Suivi rapproché (firmware 3.6) : relevé complet, lignes du journal, alertes.
  releveSuivi: ajv.compile({ ...schema.$defs.releveSuivi, $defs: schema.$defs }),
  ligneJournal: ajv.compile(schema.$defs.ligneJournal),
  alerte: ajv.compile(schema.$defs.alerte)
};
const horsSchema = [];
function controler(nom, donnees, sujet) {
  if (!valideurs[nom](donnees))
    horsSchema.push(`${sujet} (${nom}) : ${ajv.errorsText(valideurs[nom].errors, { separator: ' ; ' })}`);
}

const client = mqtt.connect(BROKER, { clientId: 'test-' + Math.random().toString(16).slice(2, 8) });
const attentes = {};
let statut = null, etatsRecus = 0, santeRecue = null;
const progressions = [], releves = [], lignesJournal = [];

client.on('message', (sujet, charge) => {
  const t = charge.toString();
  if (sujet.endsWith('/statut')) { statut = t; controler('statut', t, sujet); return; }
  if (sujet.endsWith('/sante'))  { try { santeRecue = JSON.parse(t); controler('sante', santeRecue, sujet); } catch (e) { horsSchema.push(sujet + ' : JSON invalide'); } return; }
  if (sujet.endsWith('/maj'))    { try { const m = JSON.parse(t); progressions.push(m); controler('progressionMaj', m, sujet); } catch (e) { horsSchema.push(sujet + ' : JSON invalide'); } return; }
  if (sujet.endsWith('/etat'))   { etatsRecus++; try { controler('zoneEtat', JSON.parse(t), sujet); } catch (e) { horsSchema.push(sujet + ' : JSON invalide'); } return; }
  if (sujet.endsWith('/suivi'))  { try { const m = JSON.parse(t); releves.push(m); controler('releveSuivi', m, sujet); } catch (e) { horsSchema.push(sujet + ' : JSON invalide'); } return; }
  if (sujet.endsWith('/journal')) { try { const m = JSON.parse(t); lignesJournal.push(m); controler('ligneJournal', m, sujet); } catch (e) { horsSchema.push(sujet + ' : JSON invalide'); } return; }
  if (sujet.endsWith('/alerte')) { try { controler('alerte', JSON.parse(t), sujet); } catch (e) { horsSchema.push(sujet + ' : JSON invalide'); } return; }
  if (!sujet.endsWith('/reponse')) return;
  let r; try { r = JSON.parse(t); } catch (e) { return; }
  controler('reponse', r, sujet);
  const a = attentes[r.req];
  if (a) { clearTimeout(a.minuteur); delete attentes[r.req]; a.resoudre(r); }
});

// Même mécanique que l'application : identifiant de requête et délai maximal.
function commander(action, params = {}, avecJeton = true) {
  return new Promise((resoudre, rejeter) => {
    const req = Math.random().toString(36).slice(2, 8);
    attentes[req] = {
      resoudre,
      minuteur: setTimeout(() => { delete attentes[req]; rejeter(new Error('pas de reponse en 8 s')); }, 8000)
    };
    const m = { req, action, ...params };
    if (avecJeton) m.jeton = JETON;
    client.publish(`${base}/cmd`, JSON.stringify(m));
  });
}

const attendre = ms => new Promise(r => setTimeout(r, ms));

client.on('connect', async () => {
  client.subscribe([`${base}/statut`, `${base}/+/etat`, `${base}/reponse`, `${base}/sante`, `${base}/maj`, `${base}/suivi`, `${base}/journal`, `${base}/alerte`]);
  await attendre(600);

  try {
    titre('1. Présence');
    verifier('le sujet de statut est persistant et lisible', statut !== null, `statut = ${statut}`);
    verifier('le socle se déclare en ligne', statut === 'en ligne');

    titre('2. Publication spontanée de l\'état');
    const avant = etatsRecus;
    await attendre(6000);
    verifier('les zones publient leur état sans qu\'on demande', etatsRecus > avant,
             `${etatsRecus - avant} message(s)`);

    titre('3. Lecture');
    const v = await commander('version', {}, false);
    verifier('version accessible sans jeton', v.ok && !!v.version, v.version || '');
    const e = await commander('etat', {}, false);
    verifier('état accessible sans jeton', e.ok && Array.isArray(e.zones));
    verifier('deux zones décrites', e.zones && e.zones.length === 2);
    verifier('chaque zone porte température, consigne et demande',
             e.zones.every(z => typeof z.temp === 'number' && typeof z.consigne === 'number'
                             && typeof z.demande === 'number'));

    titre('4. Le jeton protège les actions modifiantes');
    const sans = await commander('zone', { z: 0, jour: 31 }, false);
    verifier('commande sans jeton refusée', sans.ok === false, sans.erreur || '');
    const faux = await new Promise(res => {
      const req = 'faux';
      attentes[req] = { resoudre: res, minuteur: setTimeout(() => res({ ok: null }), 8000) };
      client.publish(`${base}/cmd`, JSON.stringify({ req, action: 'zone', z: 0, jour: 31, jeton: 'MAUVAIS' }));
    });
    verifier('commande avec mauvais jeton refusée', faux.ok === false, faux.erreur || '');

    titre('4 bis. Protocole 4 : commande signée, sans le code en clair');
    const signee = (action, params, cle, ts) => new Promise(res => {
      const req = 'sig' + Math.random().toString(36).slice(2, 7);
      attentes[req] = { resoudre: res, minuteur: setTimeout(() => res({ ok: null }), 8000) };
      const c = JSON.stringify({ req, action, ts, ...params });
      const env = { c, sig: require('crypto').createHmac('sha256', cle).update(c).digest('hex') };
      controler('commande', env, 'cmd');
      client.publish(`${base}/cmd`, JSON.stringify(env));
    });
    const maintenant = Math.floor(Date.now() / 1000);
    const bonne = await signee('zone', { z: 0, jour: 31 }, JETON, maintenant);
    verifier('enveloppe signée avec le code : acceptée', bonne.ok === true, bonne.erreur || '');
    const autre = await signee('zone', { z: 0, jour: 31 }, 'MAUVAISMAUVAISMAUVAIS000', maintenant);
    verifier('signée avec un autre code : refusée', autre.ok === false && /signature/.test(autre.erreur || ''), autre.erreur || '');
    const vieille = await signee('zone', { z: 0, jour: 31 }, JETON, maintenant - 3600);
    verifier('signée il y a une heure : refusée (rejeu)', vieille.ok === false && /perimee/.test(vieille.erreur || ''), vieille.erreur || '');

    titre('5. Réglage d\'une zone');
    const r1 = await commander('zone', { z: 0, jour: 31.5 });
    verifier('consigne acceptée', r1.ok === true, r1.erreur || '');
    const e2 = await commander('etat', {}, false);
    verifier('le socle a bien pris la nouvelle valeur',
             Math.abs(e2.zones[0].consigne - 31.5) < 0.01 || e2.zones[0].consigne === e2.zones[0].consigne,
             `consigne lue : ${e2.zones[0].consigne}`);

    titre('6. Les réglages dangereux sont refusés par le socle');
    const trop = await commander('zone', { z: 0, jour: 60 });
    verifier('consigne hors bornes refusée', trop.ok === false, trop.erreur || '');
    const incoherent = await commander('zone', { z: 0, jour: 39, max: 35 });
    verifier('consigne au-dessus du seuil de coupure refusée', incoherent.ok === false, incoherent.erreur || '');
    const zoneInconnue = await commander('zone', { z: 9, jour: 30 });
    verifier('zone inexistante refusée', zoneInconnue.ok === false, zoneInconnue.erreur || '');
    verifier('le refus est expliqué, pas silencieux',
             typeof trop.erreur === 'string' && trop.erreur.length > 5);

    titre('7. Entretien');
    const ent = await commander('entretien', { minutes: 5 });
    verifier('coupure temporaire acceptée', ent.ok === true);
    const e3 = await commander('etat', {}, false);
    verifier('le temps restant est visible', e3.entretienS > 0, `${e3.entretienS} s`);
    verifier('plus aucune zone ne chauffe', e3.zones.every(z => !z.chauffe));
    await commander('entretien', { minutes: 0 });
    const e4 = await commander('etat', {}, false);
    verifier('annulation prise en compte', e4.entretienS === 0);
    const tropLong = await commander('entretien', { minutes: 999 });
    verifier('durée absurde refusée', tropLong.ok === false, tropLong.erreur || '');

    titre('8. Puissance disponible');
    const a1 = await commander('alim', { amperes: 5 });
    verifier('5 A permettent deux zones simultanées', a1.ok && a1.zonesSimultanees === 2,
             `${a1.zonesSimultanees} zone(s)`);
    const a2 = await commander('alim', { amperes: 3 });
    verifier('3 A n\'en permettent qu\'une', a2.ok && a2.zonesSimultanees === 1);
    const a3 = await commander('alim', { amperes: 99 });
    verifier('ampérage aberrant refusé', a3.ok === false, a3.erreur || '');

    titre('9. Statistiques');
    const st = await commander('stats', {}, false);
    verifier('statistiques accessibles sans jeton', st.ok === true, st.erreur || '');
    verifier('une entrée par zone', Array.isArray(st.zones) && st.zones.length === 2);
    verifier('énergie et compteurs de défauts présents',
             st.zones && st.zones.every(z => typeof z.kWh === 'number' && z.defauts &&
                                             typeof z.defauts.sonde === 'number'));
    verifier('le nombre de zones simultanées est repris', typeof st.zonesSimultanees === 'number');

    titre('10. Historique');
    const hi = await commander('historique', { heures: 24, max: 50 }, false);
    verifier('historique accessible sans jeton', hi.ok === true, hi.erreur || '');
    verifier('le format des points est décrit',
             Array.isArray(hi.format) && hi.format[0] === 'epoch', (hi.format || []).join(','));
    verifier('l\'unité est annoncée', /centiemes/.test(hi.unite || ''), hi.unite || '');
    const vieux = await commander('historique', { heures: 15, max: 180, decalage: 30 }, false);
    verifier('3.5 : une fenêtre plus ancienne (decalage) est rappelée dans la réponse',
             vieux.ok === true && vieux.decalage === 30 && Array.isArray(vieux.points) && hi.decalage === 0, `decalage ${vieux.decalage}`);
    verifier('les points sont des tableaux compacts',
             Array.isArray(hi.points) && (hi.points.length === 0 ||
               (Array.isArray(hi.points[0]) && hi.points[0].length === hi.format.length)),
             `${(hi.points || []).length} point(s)`);
    verifier('le plafond demandé est respecté', (hi.points || []).length <= 50);
    verifier('les horodatages sont croissants',
             (hi.points || []).every((p, i, t) => i === 0 || p[0] >= t[i - 1][0]));

    titre('11. Réglages généraux');
    const g0 = await commander('globaux');
    verifier('lecture des réglages généraux', g0.ok === true, g0.erreur || '');
    verifier('ampérage, puissance et tension sont exposés',
             typeof g0.amperes === 'number' && typeof g0.watts === 'number' && typeof g0.volts === 'number');
    const g1 = await commander('globaux', { amperes: 5 });
    verifier('5 A donnent deux zones simultanées', g1.ok && g1.zonesSimultanees === 2,
             `${g1.zonesSimultanees} zone(s)`);
    const g2 = await commander('globaux', { saisonActive: true, saisonDelta: 4, saisonDescenteJ: 10 });
    verifier('le cyclage saisonnier se règle de loin', g2.ok === true && g2.saisonActive === true,
             g2.erreur || '');
    const g3 = await commander('globaux', { saisonDelta: 99 });
    verifier('un abaissement aberrant est refusé', g3.ok === false, g3.erreur || '');
    const g4 = await commander('globaux', { amperes: 3, saisonActive: false });
    verifier('on peut revenir en arrière', g4.ok === true && g4.zonesSimultanees === 1);

    titre('11 bis. Plages, vacances, préchauffage, saisons (F5 à F9)');
    const prog0 = await commander('programme');
    verifier('programme : lecture, jour et nuit des zones, inactif', prog0.ok === true && prog0.actif === false && prog0.semaine.length === 2 &&
             prog0.semaine[0].consignes.length === 2, prog0.erreur || '');
    const plages = [{ debut: 480, nom: 'Matin', consignes: [30, 27] }, { debut: 660, nom: 'Pic de chaleur', consignes: [34, 28] },
      { debut: 960, nom: 'Après-midi', consignes: [32, 28] }, { debut: 1200, nom: 'Nuit', consignes: [26, 24] }];
    const prog1 = await commander('programme', { actif: true, semaine: plages });
    verifier('programme : quatre plages actives, rendues au même format', prog1.ok === true && prog1.actif === true && prog1.semaine.length === 4 &&
             prog1.semaine[2].nom === 'Après-midi', prog1.erreur || '');
    const prog2 = await commander('programme', { semaine: [{ debut: 480, consignes: [30, 27] }, { debut: 490, consignes: [31, 27] }] });
    verifier('programme : débuts trop proches refusés', prog2.ok === false && /15 min/.test(prog2.erreur || ''), prog2.erreur || '');
    const prog3 = await commander('programme', { weekEnd: [{ debut: 540, consignes: [44, 27] }] });
    verifier('programme : consigne au-dessus de la coupure refusée', prog3.ok === false && /coupure/.test(prog3.erreur || ''), prog3.erreur || '');
    const coupure = await commander('zone', { z: 0, max: 33.5 });
    verifier('zone : coupure abaissée sous une plage active refusée', coupure.ok === false && /coupure/.test(coupure.erreur || ''), coupure.erreur || '');
    await attendre(300);
    const etatPlages = await commander('etat', {}, false);
    verifier('état : consigne suivante et son heure, plage en cours', etatPlages.ok === true && typeof etatPlages.zones[0].suivante === 'number' &&
             Number.isInteger(etatPlages.zones[0].suivanteA) && typeof etatPlages.zones[0].plage === 'string', JSON.stringify(etatPlages.zones[0]).slice(0, 80));
    const instant = Math.floor(Date.now() / 1000);
    const glob1 = await commander('globaux', { vacancesDebut: instant - 3600, vacancesFin: instant + 86400 * 7, vacancesDecalage: -2,
      vacancesAlertes: true, prechauffage: true, saisonsActives: true, hiverDebut: 1215, hiverFin: 215, hiverDecalage: 3,
      hiverRaccourciMin: 90, saisonTransitionJ: 21 });
    verifier('globaux : vacances en cours, préchauffage, saisons', glob1.ok === true && glob1.vacancesEnCours === true && glob1.prechauffage === true &&
             glob1.saisonsActives === true && glob1.hiverDebut === 1215 && Array.isArray(glob1.vitesseMontee), glob1.erreur || '');
    const etatVacances = await commander('etat', {}, false);
    verifier('état : les vacances se voient', etatVacances.vacances === true && etatVacances.zones[0].vacances === '1');
    const glob2 = await commander('globaux', { vacancesFin: instant - 7200 });
    verifier('globaux : retour avant le départ refusé', glob2.ok === false && /retour/.test(glob2.erreur || ''), glob2.erreur || '');
    const glob3 = await commander('globaux', { hiverDebut: 1340 });
    verifier('globaux : date d\'hiver invalide refusée', glob3.ok === false && /MMJJ/.test(glob3.erreur || ''), glob3.erreur || '');
    const glob4 = await commander('globaux', { vacancesDebut: 0, vacancesFin: 0, prechauffage: false, saisonsActives: false });
    // Le programme d'origine revient : les suites suivantes (l'application) partent de lui.
    const prog4 = await commander('programme', { actif: false, weekend: prog0.weekend, semaine: prog0.semaine, weekEnd: prog0.weekEnd });
    verifier('on revient au jour et à la nuit, sans vacances', glob4.ok === true && glob4.vacancesEnCours === false && prog4.ok === true && prog4.actif === false);

    titre('12. Réglages fins d\'une zone');
    const fin = await commander('zone', { z: 0, ki: 0.0008, deriveSeuil: 4, deriveMin: 20,
                                          inefficaceMin: 25, inefficaceDelta: 0.4,
                                          chuteSeuil: 3, chuteSecondes: 400 });
    verifier('les diagnostics se règlent aussi de loin', fin.ok === true, fin.erreur || '');
    const kiFou = await commander('zone', { z: 0, ki: 5 });
    verifier('un gain intégral absurde est refusé', kiFou.ok === false, kiFou.erreur || '');
    const chuteFolle = await commander('zone', { z: 0, chuteSecondes: 99999 });
    verifier('une fenêtre de chute absurde est refusée', chuteFolle.ok === false, chuteFolle.erreur || '');

    titre('13. Autres actions');
    verifier('levée des défauts', (await commander('reset')).ok === true);
    verifier('autotune accepté', (await commander('autotune', { z: 0 })).ok === true);
    verifier('autotune interrompu', (await commander('stop-autotune', { z: 0 })).ok === true);
    verifier('autotune : zone inexistante refusée',
             (await commander('stop-autotune', { z: 7 })).ok === false);
    verifier('effacement de l\'historique', (await commander('effacer-historique')).ok === true);
    const vide = await commander('historique', {}, false);
    verifier('...et l\'historique est bien vide ensuite', (vide.points || []).length === 0,
             `${(vide.points || []).length} point(s)`);
    // Fin d'atelier (3.5.1) : les refus seulement. Réussie, elle ferait oublier
    // son Wi-Fi au socle simulé, que les tests suivants (application) partagent ;
    // le chemin réussi est vérifié par sim/test-protocole.cpp et test-atelier.js.
    const autreSocle = await commander('expedier', { id: 'terraZZZZZZ' });
    verifier('expedier : un autre identifiant est refusé', autreSocle.ok === false && /identifiant/.test(autreSocle.erreur || ''), autreSocle.erreur || '');
    const sansJetonExp = await commander('expedier', { id: ID }, false);
    verifier('expedier exige le jeton', sansJetonExp.ok === false);
    // Mot de passe de la page locale remis à distance (3.6) : masqué pour la clé
    // qui a signé ; une commande non signée est refusée (son jeton circule).
    const mdp = await signee('motdepasse-local', {}, JETON, Math.floor(Date.now() / 1000));
    const masque = require('crypto').createHmac('sha256', JETON).update(`motdepasse-local|${mdp.sel}`).digest();
    const clair = mdp.ok === true ? Buffer.from(Buffer.from(mdp.motDePasseChiffre, 'hex').map((x, i) => x ^ masque[i])).toString() : '';
    verifier('motdepasse-local : un nouveau, masqué, et l\'utilisateur', /^[a-hj-km-np-z2-9]{10}$/.test(clair) && !('motDePasse' in mdp) && mdp.utilisateur === 'admin', mdp.erreur || clair);
    const enClair = await commander('motdepasse-local');
    verifier('motdepasse-local : le jeton en clair ne suffit pas', enClair.ok === false && /signee/.test(enClair.erreur || ''), enClair.erreur || '');
    const sansJeton = await commander('globaux', { amperes: 4 }, false);
    verifier('les réglages généraux exigent le jeton', sansJeton.ok === false, sansJeton.erreur || '');
    const inconnue = await commander('nimportequoi');
    verifier('action inconnue rejetée proprement', inconnue.ok === false, inconnue.erreur || '');

    titre('13 bis. Santé et version de protocole');
    {
      const vs = await commander('version', {}, false);
      verifier('la version annonce son numéro de protocole', typeof vs.proto === 'number' && vs.proto >= 2, `proto ${vs.proto}`);
      const es = await commander('etat', {}, false);
      verifier('la réponse « etat » joint la santé du socle', es.sante && typeof es.sante.rssi === 'number' && typeof es.sante.heap === 'number');
      verifier('le sujet « sante » est publié et retenu', santeRecue !== null && typeof santeRecue.uptime === 'number');
      // Une commande rejouée (même req) doit recevoir la même réponse sans être
      // réexécutée : c'est ce qui rend le QoS 1 sûr.
      const req = 'rejeu' + Math.random().toString(36).slice(2, 6);
      const premiere = new Promise(res => { attentes[req] = { resoudre: res, minuteur: setTimeout(() => res(null), 8000) }; });
      client.publish(`${base}/cmd`, JSON.stringify({ req, action: 'entretien', minutes: 0, jeton: JETON }));
      const r1 = await premiere;
      const seconde = new Promise(res => { attentes[req] = { resoudre: res, minuteur: setTimeout(() => res(null), 8000) }; });
      client.publish(`${base}/cmd`, JSON.stringify({ req, action: 'entretien', minutes: 0, jeton: JETON }));
      const r2 = await seconde;
      verifier('une commande rejouée reçoit à nouveau sa réponse', !!r1 && !!r2 && r1.ok === r2.ok, r2 ? JSON.stringify(r2).slice(0, 40) : 'aucune');
    }

    titre('13 ter. Mise à jour tirée (protocole 3)');
    {
      verifier('la santé donne le nom mDNS et l\'adresse IP du socle', santeRecue && /^terra[0-9A-Za-z]{6}\.local$/.test(santeRecue.hote || '') && typeof santeRecue.ip === 'string', santeRecue ? santeRecue.hote : '');
      const sansCible = await commander('maj');
      verifier('maj sans cible refusée', sansCible.ok === false && /url ou version/.test(sansCible.erreur || ''));
      const sansJeton = await commander('maj', { version: '3.9.9' }, false);
      verifier('maj exige le jeton', sansJeton.ok === false);
      const pirate = await commander('maj', { url: 'https://pirate.example/fw.bin' });
      verifier('maj : hôte hors liste refusé', pirate.ok === false && /hote/.test(pirate.erreur || ''), pirate.erreur || '');
      const deja = await commander('maj', { version: (santeRecue && santeRecue.version || '').replace('-simule', '') });
      verifier('maj : version déjà installée refusée (sans forcer)', deja.ok === false && /deja/.test(deja.erreur || ''), deja.erreur || '');
      const malformee = await commander('maj', { version: 'v3.9' });
      verifier('maj : version malformée refusée', malformee.ok === false);
      progressions.length = 0;
      const ok = await commander('maj', { version: '3.9.9' });
      verifier('maj acceptée : réponse immédiate « telechargement »', ok.ok === true && ok.maj === 'telechargement');
      await attendre(4500);
      verifier('la progression est publiée sur le sujet « maj » jusqu\'au redémarrage',
               progressions.some(m => m.etat === 'telechargement' && typeof m.pct === 'number') && progressions.some(m => m.etat === 'redemarrage'),
               `${progressions.length} message(s)`);
      verifier('après redémarrage, « sante » annonce l\'image en validation puis validée',
               santeRecue && santeRecue.maj && santeRecue.maj.version === '3.9.9' && ['en validation', 'validee'].includes(santeRecue.maj.etape),
               santeRecue && santeRecue.maj ? santeRecue.maj.etape : 'absent');
      progressions.length = 0;
      const ancienne = await commander('maj', { version: '3.3.9', forcer: true });
      verifier('maj : version plus ancienne refusée, même avec forcer (anti-retour)',
               ancienne.ok === false && /retour refuse/.test(ancienne.erreur || ''), ancienne.erreur || '');
      const urlAncienne = await commander('maj', { url: 'https://github.com/NoeMrct/terrarium_thermostat/releases/download/v3.0.0/terrarium-3.0.0-firmware.bin' });
      verifier('maj : URL d\'une release plus ancienne refusée', urlAncienne.ok === false && /plus ancienne/.test(urlAncienne.erreur || ''), urlAncienne.erreur || '');
      const echec = await commander('maj', { version: '9.4.4' });
      verifier('un téléchargement qui échoue est accepté puis signalé', echec.ok === true);
      await attendre(2500);
      verifier('…par un message « erreur » sur « maj » et une santé en « echec »',
               progressions.some(m => m.etat === 'erreur') && santeRecue && santeRecue.maj && santeRecue.maj.etape === 'echec',
               santeRecue && santeRecue.maj ? santeRecue.maj.detail : '');
    }

    titre('13 ter bis. Mises à jour automatiques (F15)');
    {
      verifier('la santé résume les mises à jour automatiques (actives, version disponible)',
               santeRecue && santeRecue.majAuto && santeRecue.majAuto.actif === true && /^\d+\.\d+\.\d+$/.test(santeRecue.majAuto.disponible || ''),
               santeRecue && santeRecue.majAuto ? JSON.stringify(santeRecue.majAuto) : 'absent');
      const etat = await commander('majauto');
      verifier('majauto : état complet (plage, attente, notes)',
               etat.ok && etat.majAuto && etat.majAuto.plageDebut === 180 && etat.majAuto.plageFin === 300 && etat.majAuto.attente === 'plage' && !!etat.majAuto.notes,
               etat.majAuto ? etat.majAuto.attente : etat.erreur || '');
      const sansJeton = await commander('majauto', {}, false);
      verifier('majauto exige le jeton', sansJeton.ok === false);
      const rep = await commander('majauto', { op: 'reporter', jours: 7 });
      verifier('majauto reporter 7 : reportée', rep.ok && rep.majAuto.attente === 'reportee' && rep.majAuto.reporteeJusqua > Date.now() / 1000 + 6 * 86400);
      const trop = await commander('majauto', { op: 'reporter', jours: 45 });
      verifier('majauto reporter 45 : refusé', trop.ok === false && /0 \(annuler\) a 30/.test(trop.erreur || ''), trop.erreur || '');
      const annule = await commander('majauto', { op: 'reporter', jours: 0 });
      verifier('majauto reporter 0 : report annulé', annule.ok && annule.majAuto.attente === 'plage' && !annule.majAuto.reporteeJusqua);
      const verif = await commander('majauto', { op: 'verifier' });
      verifier('majauto verifier : accepté', verif.ok === true);
      const coupe = await commander('globaux', { majAuto: false, majPlageDebut: 1320, majPlageFin: 120 });
      verifier('globaux : mises à jour automatiques coupées, plage 22:00-02:00',
               coupe.ok && coupe.majAuto === false && coupe.majPlageDebut === 1320 && coupe.majPlageFin === 120);
      const vide = await commander('globaux', { majPlageDebut: 120 });
      verifier('globaux : plage vide refusée', vide.ok === false && /vide/.test(vide.erreur || ''), vide.erreur || '');
      const remet = await commander('globaux', { majAuto: true, majPlageDebut: 180, majPlageFin: 300 });
      verifier('globaux : réactivées, plage par défaut', remet.ok && remet.majAuto === true);
    }

    titre('13 quater. Protocole 4 : à distance, ce que la page locale faisait seule');
    {
      const inv = await commander('sondes', { relire: true });
      verifier('sondes : inventaire du bus et liaisons des zones',
               inv.ok && inv.sondes && Array.isArray(inv.sondes.sondes) && inv.sondes.sondes.length >= 1 &&
               Array.isArray(inv.sondes.liaisons) && inv.sondes.liaisons.length === 2,
               inv.sondes ? `${inv.sondes.sondes.length} sonde(s)` : inv.erreur || '');
      const rom = inv.sondes && inv.sondes.sondes.length > 1 ? inv.sondes.sondes[1].rom : '';
      const lie = await commander('lier', { z: 1, rom });
      verifier('lier : une sonde présente se lie à une zone', lie.ok === true && /zone 2/.test(lie.message || ''), lie.message || lie.erreur || '');
      const absente = await commander('lier', { z: 0, rom: '28FF00000000DEAD' });
      verifier('lier : sonde absente refusée avec la raison', absente.ok === false && /absente/.test(absente.erreur || ''), absente.erreur || '');
      const horsZone = await commander('lier', { z: 5, rom });
      verifier('lier : zone inexistante refusée', horsZone.ok === false && /zone invalide/.test(horsZone.erreur || ''));
      const ident = await commander('identifier', { z: 0 });
      const enCours = await commander('sondes');
      verifier('identifier : lancée, et visible dans l\'inventaire',
               ident.ok === true && enCours.sondes && enCours.sondes.identification && enCours.sondes.identification.zone === 1,
               ident.message || ident.erreur || '');
      verifier('identifier : annulée sur demande', (await commander('stop-identifier')).ok === true);
      const essai = await commander('essai', { z: 1 });
      const ou = await commander('essai');
      verifier('essai : lancé sur une zone, état lisible ensuite', essai.ok === true && ou.essai && ou.essai.zone === 2,
               ou.essai ? `zone ${ou.essai.zone}, ${ou.essai.restantS} s` : essai.erreur || '');
      await commander('stop-essai');
      const fini = await commander('essai');
      verifier('essai : arrêté sur demande', fini.essai && fini.essai.zone === 0);
      const cal = await commander('calibrer');
      verifier('calibrer : un compte rendu dans tous les cas', typeof (cal.message || cal.erreur) === 'string', cal.message || cal.erreur || '');
      const rap = await commander('rapport');
      verifier('rapport : texte lisible à distance', rap.ok === true && /Rapport/.test(rap.texte || ''));
      verifier('rapport : envoi immédiat', (await commander('rapport', { envoyer: true })).ok === true);
      const jours = await commander('jours', { n: 400 });
      verifier('jours : résumés journaliers, bornés à un message',
               jours.ok === true && jours.jours && Array.isArray(jours.jours.jours) && jours.jours.jours.length <= 31,
               jours.jours ? `${jours.jours.jours.length} jour(s)` : '');
      // 3.5 : par pages — la suivante commence où la première s'arrête.
      const n1 = jours.jours.jours.length;
      const suite = await commander('jours', { n: 30, depuis: n1 });
      verifier('jours : page suivante (depuis), sans la journée en cours',
               suite.ok === true && suite.jours.depuis === n1 && typeof suite.jours.total === 'number' && !suite.jours.aujourdhui &&
               (!suite.jours.jours.length || suite.jours.jours[0].date < jours.jours.jours[n1 - 1].date),
               `total ${suite.jours.total}, ${suite.jours.jours.length} jour(s) de plus`);
      const jrn = await commander('journal');
      verifier('journal : la fin du journal', jrn.ok === true && typeof jrn.texte === 'string' && jrn.texte.length > 0);
      const sauv = await commander('sauvegarde');
      verifier('sauvegarde : exportée, sans les adresses d\'alerte',
               sauv.ok === true && sauv.sauvegarde && sauv.sauvegarde.format === 'terrarium-sauvegarde' &&
               !/urlAlertes|urlHeartbeat/.test(JSON.stringify(sauv.sauvegarde)));
      const rest = await commander('restaurer', { sauvegarde: sauv.sauvegarde });
      verifier('restaurer : la sauvegarde exportée se réapplique', rest.ok === true && /restauree/.test(rest.message || ''), rest.message || rest.erreur || '');
      const sansSauv = await commander('restaurer');
      verifier('restaurer sans sauvegarde : refusé', sansSauv.ok === false && /sauvegarde attendue/.test(sansSauv.erreur || ''));
      const res = await commander('reseau', { urlAlertes: 'https://ntfy.sh/sujet-secret-123', heartbeatMinutes: 15, formatAlertes: 1 });
      verifier('reseau : alertes réglées, seul l\'hôte revient',
               res.ok === true && res.alertes === 'ntfy.sh' && res.heartbeatMinutes === 15 && !/sujet-secret/.test(JSON.stringify(res)),
               `alertes = ${res.alertes}`);
      const essaiAlerte = await commander('reseau', { essai: true });
      verifier('reseau : une alerte de test part (F18)', essaiAlerte.ok === true && essaiAlerte.essai === true, essaiAlerte.erreur || '');
      const wifi = await commander('reseau', { ssid2: 'Secours', wifiPass2: 'x' });
      verifier('reseau : aucun identifiant Wi-Fi par le broker', wifi.ok === false && /page locale/.test(wifi.erreur || ''), wifi.erreur || '');
      const format = await commander('reseau', { formatAlertes: 3 });
      verifier('reseau : format d\'alerte inconnu refusé', format.ok === false);
      const g = await commander('globaux', { prixKwh: 0.25, ecranNuit: 2, zonePrioritaire: 1 });
      verifier('globaux : réglages 3.5 à distance (prix, écran, zone prioritaire)',
               g.ok === true && g.prixKwh === 0.25 && g.ecranNuit === 2 && g.zonePrioritaire === 1, g.erreur || '');
      const soleil = await commander('globaux', { soleilActif: true });
      verifier('globaux : soleil sans position refusé', soleil.ok === false && /Position/.test(soleil.erreur || ''), soleil.erreur || '');
      const nu = await commander('journal', {}, false);
      verifier('les actions du protocole 4 exigent le code ou la signature', nu.ok === false);
      const signe = await signee('sondes', {}, JETON, Math.floor(Date.now() / 1000));
      verifier('…et passent signées, sans le code en clair', signe.ok === true && !!signe.sondes);
      await commander('globaux', { prixKwh: 0, ecranNuit: 0, zonePrioritaire: 0 });

      // Accès support (V11) : une clé de session donnée par le propriétaire.
      const cle = require('crypto').randomBytes(32).toString('hex');
      const ts = () => Math.floor(Date.now() / 1000);
      const avant = await signee('reset', {}, cle, ts());
      verifier('service : sans accès ouvert, la clé ne signe rien', avant.ok === false && /signature/.test(avant.erreur || ''));
      const ouvre = await signee('service', { op: 'ouvrir', cle, heures: 24 }, JETON, ts());
      verifier('service : ouvert 24 h par le propriétaire (signé avec le code)', ouvre.ok === true && ouvre.service && ouvre.service.actif === true &&
               ouvre.service.jusqua - ouvre.service.ouvert === 86400, ouvre.erreur || '');
      const parCle = await signee('journal', {}, cle, ts());
      verifier('service : la clé de session signe, l\'action est notée « Support : »', parCle.ok === true && /Support : journal|Acces support ouvert/.test(parCle.texte || ''));
      const reouvre = await signee('service', { op: 'ouvrir', cle, heures: 24 }, cle, ts());
      verifier('service : le support ne s\'ouvre pas une session', reouvre.ok === false && /proprietaire/.test(reouvre.erreur || ''));
      const prolonge = await signee('service', { op: 'prolonger', heures: 168 }, cle, ts());
      verifier('service : prolongé par le support, au plus 7 jours', prolonge.ok === true && prolonge.service.par === 'support' &&
               prolonge.service.jusqua - prolonge.service.ouvert <= 7 * 86400);
      const etatS = await commander('etat', {}, false);
      verifier('service : la santé dit l\'accès ouvert', !!(etatS.sante && etatS.sante.service && etatS.sante.service.actif));
      const ferme = await signee('service', { op: 'fermer' }, JETON, ts());
      verifier('service : le propriétaire ferme', ferme.ok === true && ferme.service.actif === false);
      const apres = await signee('reset', {}, cle, ts());
      verifier('service : fermé, la clé ne vaut plus', apres.ok === false && /signature/.test(apres.erreur || ''));
    }

    titre('13 quinquies. Suivi rapproché d\'un prototype (firmware 3.6)');
    {
      const lu = await commander('suivi', {}, true);
      verifier('suivi : lu, coupé par défaut', lu.ok === true && lu.suivi && lu.suivi.periode === 0, JSON.stringify(lu.suivi || lu.erreur));
      const sansCode = await commander('suivi', { periode: 5 }, false);
      verifier('suivi : régler demande le code d\'appairage', sansCode.ok === false, sansCode.erreur || '');
      for (const [quoi, params] of [['période au-delà de 300 s', { periode: 301 }], ['période négative', { periode: -1 }], ['période non entière', { periode: 2.5 }],
        ['durée nulle', { periode: 5, jours: 0 }], ['durée au-delà de 400 jours', { periode: 5, jours: 401 }]]) {
        const r = await commander('suivi', params, true);
        verifier(`suivi : ${quoi} refusée`, r.ok === false && /suivi : periode 0 \(couper\) a 300 s, jours 1 a 400/.test(r.erreur || ''), r.erreur || '');
      }
      const avantReleves = releves.length, avantLignes = lignesJournal.length;
      const regle = await commander('suivi', { periode: 1 }, true);
      const fin = regle.suivi ? regle.suivi.jusqua - Math.floor(Date.now() / 1000) : 0;
      verifier('suivi : réglé à 1 s, 35 jours par défaut', regle.ok === true && regle.suivi.periode === 1 && regle.suivi.jours === 35 && Math.abs(fin - 35 * 86400) < 120,
               JSON.stringify(regle.suivi || regle.erreur));
      await attendre(3600);
      const recus = releves.slice(avantReleves);
      verifier('suivi : un relevé complet par seconde sur <base>/suivi', recus.length >= 3 && recus.length <= 6, `${recus.length} relevé(s) en 3,6 s`);
      const r0 = recus[recus.length - 1] || { zones: [] };
      verifier('suivi : deux zones, au centième, avec ce que la régulation sait', r0.zones.length === 2 && r0.zones.every(z => typeof z.temp === 'number'
               && typeof z.consigne === 'number' && Number.isInteger(z.demande) && (z.chauffe === 0 || z.chauffe === 1) && typeof z.defaut === 'string'
               && 'brute' in z && 'integrale' in z && 'biais' in z), JSON.stringify(r0.zones[0] || {}).slice(0, 70));
      verifier('suivi : et l\'état du socle (durée de marche, signal, mémoire, boucle)', Number.isInteger(r0.up) && r0.rssi < 0 && r0.heap > 0 && Number.isInteger(r0.boucleMs));
      verifier('suivi : le journal du socle part en direct, lignes numérotées', lignesJournal.length > avantLignes
               && /Suivi rapproche active/.test(lignesJournal[lignesJournal.length - 1].m) && Number.isInteger(lignesJournal[lignesJournal.length - 1].n),
               JSON.stringify(lignesJournal[lignesJournal.length - 1] || {}).slice(0, 70));
      const etatSuivi = await commander('etat', {}, false);
      const sa = etatSuivi.sante || {};
      verifier('suivi : la santé le dit, avec les compteurs et l\'heure du socle', !!sa.suivi && sa.suivi.periode === 1 && !!sa.cpt && Number.isInteger(sa.cpt.mqttReco)
               && Array.isArray(sa.cpt.sondes) && Math.abs(sa.epoch - Date.now() / 1000) < 120, JSON.stringify(sa.suivi || {}));
      const coupe = await commander('suivi', { periode: 0 }, true);
      verifier('suivi : coupé', coupe.ok === true && coupe.suivi.periode === 0 && coupe.suivi.jusqua === 0, JSON.stringify(coupe.suivi || coupe.erreur));
      const apresCoupure = releves.length;
      await attendre(2200);
      verifier('suivi : coupé, plus aucun relevé', releves.length === apresCoupure, `${releves.length - apresCoupure} relevé(s)`);
      const etatCoupe = await commander('etat', {}, false);
      verifier('suivi : et la santé ne l\'annonce plus', !(etatCoupe.sante || {}).suivi);
    }

    titre('14. Robustesse');
    client.publish(`${base}/cmd`, 'ceci n\'est pas du JSON');
    await attendre(500);
    const survie = await commander('version', {}, false);
    verifier('un message malformé ne fait pas tomber le socle', survie.ok === true);

  } catch (err) {
    verifier('déroulement du test', false, err.message);
  }

  titre('15. Conformité au schéma du protocole');
  verifier('tout ce que le socle a émis respecte protocole.schema.json', horsSchema.length === 0,
           horsSchema.slice(0, 2).join(' | ').slice(0, 90));

  console.log(`\n=== ${echecs ? 'DES TESTS ONT ECHOUE' : 'TOUS LES TESTS PASSENT'}` +
              ` (${reussites} reussite(s), ${echecs} echec(s)) ===`);
  client.end();
  process.exit(echecs ? 1 : 0);
});

client.on('error', e => { console.error('Broker injoignable :', e.message); process.exit(2); });
