'use strict';
/* L'accueil d'un terrarium et ce qui s'y rattache : la photo de l'espèce et
   ses lueurs, l'espèce en sous-titre dans la liste (inconnue : aucune), la
   ligne d'état (vacances, plage, jour, entretien) ; les quatre onglets (d'un
   onglet à l'autre, onglet déjà ouvert, retour à l'accueil) et les feuilles
   qui ramènent d'où l'on vient (les vacances depuis l'accueil, les réglages
   depuis une zone), à défaut à leur parent ; l'entretien repris ; les
   résumés du menu Réglages ; « Nom et animal » (nom, espèce, températures
   proposées : plages actives, refus, envoi, échec, socle muet ou en lecture
   seule) ; le cadran d'une zone hors ligne ; les liens des courbes et de
   « Appareil » vers les réglages de l'application.
     node --test outils/recoins/*.test.js */

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerApp, socleEnLigne, serveurFactice, zone, CONFIG_BROKER, CONFIG_COMPTE } = require('./harnais');

const ID = 'terraABC123';
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const SOCLE = { id: ID, jeton: CODE, nom: 'Pythons' };

async function appli(o = {}) {
  const h = creerApp({ adresse: o.adresse, langue: o.langue, textesEn: o.langue === 'en', avant: o.avant,
    stockage: { 'terrarium.config.v1': { broker: CONFIG_BROKER, socles: o.socles || [SOCLE] }, ...(o.stockage || {}) } });
  await h.avancer(10);
  return h;
}
const config = h => JSON.parse(h.w.localStorage.getItem('terrarium.config.v1'));
const adresse = h => h.w.location.hash || '#/';      // l'entrée d'arrivée n'a pas de « # » : c'est la liste
const titre = h => h.texte('#titre-feuille');
const accueilVisible = h => !h.$('#detail [data-r="accueil"]').hidden;
// Le retour passe par l'historique, qui répond un instant plus tard.
async function jusquA(h, a) {
  await h.jusqua(() => adresse(h) === a, 3000);
  await h.avancer(20);
}
const fleche = h => h.cliquer('#detail .feuille-tete [data-action="remonter"]');

test('liste et accueil : la photo et le sous-titre suivent l\'espèce (inconnue : terrarium sans animal) ; états dits aux lecteurs d\'écran ; lueurs', async () => {
  const h = await appli({ socles: [{ ...SOCLE, espece: 'python-royal' }, { id: 'terraDEF456', jeton: CODE, nom: 'Boas', espece: 'dragon' }, { id: 'terra0A0A0A', jeton: CODE, nom: 'Vide' }] });
  await socleEnLigne(h, { zones: [zone(0), zone(1, { chauffe: false, demande: 30 })] });
  await socleEnLigne(h, { id: 'terraDEF456', zones: [zone(0, { chauffe: false, demande: 0 })] });
  await h.avancer(20);
  const carte = id => h.$(`#socles .socle[data-id="${id}"]`);
  assert.equal(carte(ID).querySelector('.terrarium.vignette').dataset.espece, 'python-royal');
  assert.equal(carte(ID).querySelector('.socle-sous').textContent, 'Python royal');
  // Une espèce que cette version ne connaît pas (ou aucune) : le terrarium sans animal, sans sous-titre.
  assert.equal(carte('terraDEF456').querySelector('.terrarium').dataset.espece, 'autre');
  assert.equal(carte('terraDEF456').querySelector('.socle-sous').textContent, '');
  assert.equal(carte('terra0A0A0A').querySelector('.terrarium').dataset.espece, 'autre');
  // Chaque zone : sa température à l'œil, son nom et son état pour les lecteurs d'écran.
  assert.match(carte(ID).querySelector('.socle-zones').textContent.replace(/\s+/g, ' '), /Zone 1 : 30,5° · Chauffe · cible 32,0° ?Zone 2 : 26,5° · Attend · cible 26,0°/);
  assert.match(carte('terraDEF456').querySelector('.socle-zones').textContent, /Au repos · cible/);
  // L'accueil : la grande photo de l'espèce, une lueur vive (chauffe) et une atténuée (attend).
  h.App.ouvrir(ID);
  await h.avancer(20);
  const photo = h.$('#detail .vedette .terrarium');
  assert.equal(photo.dataset.espece, 'python-royal');
  assert.deepEqual(Array.from(photo.querySelectorAll('.halo')).map(x => x.className), ['halo chauffe', 'halo attend']);
  assert.match(h.texte('#detail .accueil-tete'), /Pythons · tous les terrariums/);
  // Le nom du terrarium ramène à la liste.
  await h.cliquer('#detail .nom-terrarium');
  await jusquA(h, '#/');
  assert.equal(h.doc.body.dataset.vue, 'liste');
});

test('ligne d\'état : en vacances, plage en cours, jour ou nuit ; entretien en cours, repris d\'un appui ; commandes grisées quand le socle se tait', async () => {
  const h = await appli();
  await socleEnLigne(h, { zones: [zone(0, { vacances: true, periode: 'jour', suivanteA: 1200 }), zone(1)] });
  h.App.ouvrir(ID);
  await h.avancer(20);
  const etat = () => h.texte('#detail [data-r="etat"]');
  assert.equal(etat(), 'tout va bien · en vacances');
  await h.publier(`terrarium/${ID}/zone1/etat`, zone(0, { vacances: false, periode: 'jour', suivanteA: 780, plage: 'Sieste' }));
  await h.avancer(20);
  assert.equal(etat(), 'tout va bien · Sieste jusqu\'à 13:00');
  await h.publier(`terrarium/${ID}/zone1/etat`, zone(0, { periode: 'nuit', suivanteA: 480, plage: null }));
  await h.avancer(20);
  assert.equal(etat(), 'tout va bien · nuit jusqu\'à 08:00');
  assert.ok(h.$('#detail [data-r="etat"] use[href="#i-lune"]'));
  // Un entretien en cours : l'état le dit, et la pilule propose de reprendre (durée 0).
  h.repondre((id, c) => (c.action === 'etat' ? { zones: [zone(0), zone(1)], uptime: 5, entretienS: 290 } : c.action === 'entretien' ? {} : undefined));
  h.App.ouvrir(ID);
  await h.avancer(50);
  assert.equal(etat(), 'entretien : 5 min');
  assert.equal(h.texte('#detail .actions-accueil .btn'), 'Reprendre');
  await h.cliquer('#detail [data-action="cmd"][data-cmd="entretien"]');
  await h.avancer(20);
  assert.deepEqual(h.commandes('entretien').map(c => c.minutes), [0]);
  // Socle muet : l'entretien et les vacances sont grisés, l'aide reste ouverte.
  await h.publier(`terrarium/${ID}/statut`, 'hors ligne', { retain: true });
  await h.avancer(20);
  assert.deepEqual(h.$$('#detail .actions-accueil .btn').map(b => b.getAttribute('aria-disabled')), ['true', 'true', null]);
  await h.cliquer('#detail .actions-accueil [data-nom="vacances"]');
  assert.equal(h.messages.at(-1).texte, 'Réglable au retour du socle');
  assert.ok(accueilVisible(h));
  await h.cliquer('#detail .actions-accueil [data-page="aide"]');
  await h.avancer(20);
  assert.equal(h.doc.body.dataset.vue, 'reglages');
});

test('onglets : depuis l\'accueil un onglet s\'empile, d\'un onglet à l\'autre il remplace ; onglet déjà ouvert ; Accueil remonte ; adresse rechargée', async () => {
  const h = await appli({ adresse: 'http://localhost:8080/' });
  await socleEnLigne(h);
  h.App.ouvrir(ID);
  await h.avancer(20);
  const n = h.w.history.length;
  const courant = () => h.$$('#detail .onglet[aria-current="page"]').map(b => b.dataset.nom);
  assert.deepEqual(courant(), ['etat']);
  await h.cliquer('#detail .onglet[data-nom="etat"]');          // déjà là : rien ne bouge
  assert.equal(h.w.history.length, n);
  await h.cliquer('#detail .onglet[data-nom="courbes"]');
  await h.avancer(20);
  assert.equal(adresse(h), `#/${ID}/courbes`);
  assert.equal(h.w.history.length, n + 1);
  assert.equal(titre(h), 'Courbes');
  assert.equal(h.$('#detail .feuille-tete [data-action="remonter"]').hidden, true);   // un onglet n'a pas de flèche de retour
  assert.equal(h.$('#detail .onglets').hidden, false);
  await h.cliquer('#detail .onglet[data-nom="programme"]');
  await h.avancer(20);
  assert.equal(adresse(h), `#/${ID}/programme`);
  assert.equal(titre(h), 'Horaires');
  assert.equal(h.w.history.length, n + 1);                       // d'un onglet à l'autre : rien ne s'empile
  assert.equal(JSON.stringify(h.w.history.state), JSON.stringify({ terrarium: true, avant: '#/' + ID }));
  assert.deepEqual(courant(), ['programme']);
  // Une feuille ouverte depuis un onglet : la barre s'efface, la flèche ramène à l'onglet.
  await h.cliquer('#detail [data-action="panneau"][data-nom="plages"]');
  await h.avancer(20);
  assert.equal(h.$('#detail .onglets').hidden, true);
  assert.equal(h.$('#detail .feuille-tete [data-action="remonter"]').getAttribute('aria-label'), 'Retour aux horaires');
  await fleche(h);
  await jusquA(h, `#/${ID}/programme`);
  assert.equal(titre(h), 'Horaires');
  assert.equal(h.doc.activeElement, h.$('#detail .feuille-panneau [data-action="panneau"][data-nom="plages"]'));
  // L'onglet Accueil remonte : le retour du téléphone aurait fait de même.
  await h.cliquer('#detail .onglet[data-nom="etat"]');
  await jusquA(h, '#/' + ID);
  assert.ok(accueilVisible(h));
  assert.equal(h.w.history.length, n + 2);
  // Un historique qui refuse d'écrire (file:// d'un vieux navigateur), ouvert sur un onglet : l'écran change quand même.
  const r = await appli({ adresse: `http://localhost:8080/#/${ID}/courbes`, avant: w => {
    w.history.pushState = () => { throw new w.DOMException('refusé', 'SecurityError'); };
    w.history.replaceState = () => { throw new w.DOMException('refusé', 'SecurityError'); };
  } });
  await socleEnLigne(r);
  await r.avancer(20);
  assert.equal(titre(r), 'Courbes');
  r.App.onglet('menu');
  await r.avancer(20);
  assert.equal(titre(r), 'Réglages');
  assert.equal(adresse(r), `#/${ID}/courbes`);
  assert.equal(r.w.history.state, null);
  r.App.onglet('menu');                                          // déjà ouvert
  assert.equal(titre(r), 'Réglages');
  // Sans historique, la flèche d'une feuille dit quand même où elle mène : son parent, ou « Retour » quand on vient d'ailleurs.
  const libelle = x => x.$('#detail .feuille-tete [data-action="remonter"]').getAttribute('aria-label');
  await r.cliquer('#detail .rubrique[data-nom="securite"]');
  await r.avancer(20);
  assert.equal(libelle(r), 'Retour aux réglages');
  r.App.onglet('courbes');
  r.App.panneau('vacances');
  await r.avancer(20);
  assert.equal(libelle(r), 'Retour');
});

test('retour d\'une feuille : d\'où l\'on vient (les vacances depuis l\'accueil, les réglages depuis une zone), à défaut le parent ; historique qui refuse', async () => {
  const h = await appli({ adresse: 'http://localhost:8080/' });
  await socleEnLigne(h);
  h.App.ouvrir(ID);
  await h.avancer(20);
  // Les vacances, ouvertes depuis l'accueil : la flèche y ramène, pas aux horaires, et le focus revient sur la pilule.
  const libelle = () => h.$('#detail .feuille-tete [data-action="remonter"]').getAttribute('aria-label');
  await h.cliquer('#detail .actions-accueil [data-nom="vacances"]');
  await h.avancer(20);
  assert.equal(titre(h), 'Mode vacances');
  assert.equal(libelle(), 'Retour');                              // pas « Retour aux horaires » : ce n'est pas là qu'elle mène
  await fleche(h);
  await jusquA(h, '#/' + ID);
  assert.ok(accueilVisible(h));
  // Les réglages avancés d'une zone : retour à la zone, puis à l'accueil (le focus sur sa tuile).
  await h.cliquer('#detail .zone-accueil[data-z="1"]');
  await h.avancer(20);
  assert.equal(libelle(), 'Retour à l\'accueil du terrarium');
  h.App.panneau('reglages');
  await h.avancer(20);
  assert.equal(titre(h), 'Températures');
  assert.equal(libelle(), 'Retour');
  await fleche(h);
  await jusquA(h, `#/${ID}/zone/2`);
  assert.ok(h.$('#detail .clim[data-z="1"]'));
  await fleche(h);
  await jusquA(h, '#/' + ID);
  assert.equal(h.doc.activeElement, h.$('#detail .zone-accueil[data-z="1"]'));
  // L'historique refuse (file:// d'un vieux navigateur) : mêmes retours, décidés par l'application.
  h.w.history.back = () => { throw new h.w.DOMException('refusé', 'SecurityError'); };
  await h.cliquer('#detail .actions-accueil [data-nom="vacances"]');
  await h.avancer(20);
  await fleche(h);
  await h.avancer(20);
  assert.ok(accueilVisible(h));
  assert.equal(h.doc.activeElement, h.$('#detail .actions-accueil [data-nom="vacances"]'));
  h.App.zone(0);
  h.App.panneau('securite');
  await h.avancer(20);
  await fleche(h);                                               // d'où l'on venait : la zone
  await h.avancer(20);
  assert.ok(h.$('#detail .clim[data-z="0"]'));
  await fleche(h);                                               // la zone n'a que l'accueil au-dessus d'elle
  await h.avancer(20);
  assert.ok(accueilVisible(h));
  // Une feuille ouverte depuis son parent : le parent ; un onglet : l'accueil.
  h.App.onglet('menu');
  await h.cliquer('#detail .rubrique[data-nom="journal"]');
  await h.avancer(20);
  assert.equal(titre(h), 'Journal');
  assert.equal(h.$('#detail .feuille-tete [data-action="remonter"]').getAttribute('aria-label'), 'Retour aux réglages');
  await fleche(h);
  await h.avancer(20);
  assert.equal(titre(h), 'Réglages');
  assert.equal(h.doc.activeElement, h.$('#detail .rubrique[data-nom="journal"]'));
  await h.cliquer('#detail .onglet[data-nom="etat"]');
  await h.avancer(20);
  assert.ok(accueilVisible(h));
  // Les réglages de l'application ouverts depuis le menu d'un terrarium : le retour y ramène.
  h.App.onglet('menu');
  await h.cliquer('#detail .rubrique[data-action="reglagesApp"]');
  await h.avancer(20);
  assert.equal(h.doc.body.dataset.vue, 'reglages');
  await h.cliquer('#vue-reglages [data-action="remonter"]');
  await h.avancer(20);
  assert.equal(h.doc.body.dataset.vue, 'socle');
  assert.equal(titre(h), 'Réglages');
});

test('menu Réglages : les résumés des rubriques (animal à choisir, plages actives, défaut en cours, sans signal ni version, équipe ou client)', async () => {
  const h = await appli();
  await socleEnLigne(h, { version: '', sante: { rssi: undefined }, zones: [zone(0, { jour: 32, nuit: 26, max: 40, defaut: 'SONDE' }), zone(1, { jour: 28, nuit: 24, max: 42 })] });
  h.repondre((id, c) => (c.action === 'programme' ? { actif: true, weekend: false, semaine: [{ debut: 480, nom: 'A', consignes: [30, 26] }], weekEnd: [] } : undefined));
  h.App.ouvrir(ID);
  h.App.panneau('menu');
  await h.avancer(20);
  const sous = k => h.texte(`#detail [data-r="s-${k}"]`);
  assert.equal(sous('animal'), 'Animal à choisir');
  assert.equal(sous('reglages'), 'Jour 32,0° / 28,0° · nuit 26,0° / 24,0°');
  assert.equal(sous('alertes'), 'Un défaut demande ton attention');
  assert.equal(sous('securite'), 'Coupure à 40,0°');
  assert.equal(sous('general'), '');
  assert.equal(sous('maj'), '');
  assert.equal(sous('service'), 'Sondes, essai, journal, sauvegarde');     // broker saisi à la main : l'équipe
  assert.deepEqual(h.$$('#detail .titre-menu').map(x => x.textContent), ['Ce terrarium', 'Le socle', 'Application']);
  // Avec des plages actives, ce sont elles qui décident : plus de consignes en résumé.
  h.App.panneau('programme');
  await h.avancer(50);
  h.App.panneau('menu');
  await h.avancer(20);
  assert.equal(sous('reglages'), '');
  // Avec un compte client : le service, c'est l'assistance.
  const client = creerApp({ adresse: 'https://app.exemple.fr/', stockage: { 'terrarium.config.v1': CONFIG_COMPTE }, avant: (w, x) => { serveurFactice(x, {}); } });
  await client.avancer(10);
  await socleEnLigne(client);
  client.App.ouvrir(ID);
  client.App.panneau('menu');
  await client.avancer(20);
  assert.equal(client.texte('#detail [data-r="s-service"]'), 'Demander de l\'aide au support');
});

test('Nom et animal : le nom, l\'espèce et sa photo ; températures proposées (plages actives, refus, envoi aux zones connues, échec) ; socle muet, lecture seule', async () => {
  const h = await appli({ socles: [SOCLE, { id: 'terraDEF456', jeton: '', nom: 'Chez Lucas', espece: 'pogona', partage: { droit: 'lecture' } }] });
  await socleEnLigne(h);
  await socleEnLigne(h, { id: 'terraDEF456' });
  const refus = [];
  h.repondre((id, c) => (c.action === 'zone' ? (refus.includes(c.z) ? { ok: false, erreur: 'Consigne de jour hors 10-45 C' } : {}) : undefined));
  h.App.ouvrir(ID);
  h.App.onglet('menu');
  await h.cliquer('#detail .rubrique[data-nom="animal"]');
  await h.avancer(20);
  assert.equal(titre(h), 'Nom et animal');
  const bouton = () => h.$('#detail [data-action="appliquerEspece"]');
  const presse = () => h.$$('#detail .puce[aria-pressed="true"]').map(b => b.dataset.espece);
  // Aucune espèce encore : aucune puce pressée, le terrarium sans animal, pas de températures à appliquer.
  assert.equal(h.$('#an-nom').value, 'Pythons');
  assert.deepEqual(presse(), []);
  assert.equal(h.$('#detail .apercu-espece .terrarium').dataset.espece, 'autre');
  assert.match(h.texte('#detail .apercu-espece'), /Choisis une espèce/);
  assert.equal(bouton().hidden, true);
  // Le nom : enregistré à la validation du champ ; pendant la saisie, une mesure qui arrive ne l'écrase pas.
  h.$('#an-nom').focus();
  h.$('#an-nom').value = 'Pyth';
  await h.publier(`terrarium/${ID}/zone1/etat`, zone(0, { temp: 31 }));
  await h.avancer(20);
  assert.equal(h.$('#an-nom').value, 'Pyth');
  await h.saisir('#an-nom', 'Le salon', 'change');
  assert.equal(config(h).socles[0].nom, 'Le salon');
  h.$('#an-nom').blur();
  // L'espèce : gardée sur l'appareil, elle change la photo et propose ses températures.
  await h.cliquer('#detail .puce[data-espece="gecko-leopard"]');
  assert.equal(config(h).socles[0].espece, 'gecko-leopard');
  assert.deepEqual(presse(), ['gecko-leopard']);
  assert.equal(h.$('#detail .apercu-espece .terrarium').dataset.espece, 'gecko-leopard');
  assert.equal(h.texte('#detail .apercu-espece'), 'Gecko léopard : 32,0° au point chaud et 26,0° en zone fraîche le jour, 26,0° et 22,0° la nuit.');
  assert.equal(bouton().hidden, false);
  assert.equal(bouton().getAttribute('aria-disabled'), 'false');
  // Refusées dans la confirmation : rien ne part.
  await h.cliquer(bouton());
  await h.calme(2);
  assert.match(h.texte('#dlg-texte'), /^Zone 1 : 32,0° le jour, 26,0° la nuit\. Zone 2 : 26,0° le jour, 22,0° la nuit\. Elles remplacent/);
  await h.cliquer('#dlg-confirm [data-dlg="non"]');
  await h.avancer(20);
  assert.equal(h.commandes('zone').length, 0);
  // Acceptées : une commande par zone, puis l'état relu.
  const etatsLus = h.commandes('etat').length;
  await h.cliquer(bouton());
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="oui"]');
  await h.avancer(50);
  assert.deepEqual(h.commandes('zone').map(c => [c.z, c.jour, c.nuit]), [[0, 32, 26], [1, 26, 22]]);
  assert.equal(h.commandes('etat').length, etatsLus + 1);
  // Le socle refuse la première : l'erreur est dite, la seconde ne part pas.
  refus.push(0);
  await h.cliquer('#detail .puce[data-espece="pogona"]');
  await h.cliquer(bouton());
  await h.calme(2);
  await h.cliquer('#dlg-confirm [data-dlg="oui"]');
  await h.avancer(50);
  assert.ok(h.aDit(/hors 10-45/));
  assert.deepEqual(h.commandes('zone').slice(2).map(c => [c.z, c.jour]), [[0, 36]]);
  // « Autre animal » : pas de températures proposées.
  await h.cliquer('#detail .puce[data-espece="autre"]');
  assert.equal(bouton().hidden, true);
  assert.equal(config(h).socles[0].espece, 'autre');
  // Des plages horaires actives : ce sont elles qui portent les consignes.
  await h.cliquer('#detail .puce[data-espece="serpent-bles"]');
  await h.publier(`terrarium/${ID}/zone1/etat`, zone(0, { periode: 'jour', suivanteA: 780, plage: 'Sieste' }));
  await h.cliquer(bouton());
  await h.avancer(20);
  assert.match(h.messages.at(-1).texte, /plages horaires/);
  assert.equal(h.commandes('zone').length, 3);
  // Socle muet : le bouton est grisé et dit pourquoi.
  await h.publier(`terrarium/${ID}/statut`, 'hors ligne', { retain: true });
  await h.avancer(20);
  assert.equal(bouton().getAttribute('aria-disabled'), 'true');
  await h.cliquer(bouton());
  assert.equal(h.messages.at(-1).texte, 'Réglable au retour du socle');
  // Partagé en lecture seule : l'espèce se choisit (elle reste sur l'appareil), les températures non.
  h.App.ouvrir('terraDEF456');
  h.App.panneau('animal');
  await h.avancer(20);
  assert.deepEqual(presse(), ['pogona']);
  await h.cliquer(bouton());
  assert.match(h.messages.at(-1).texte, /lecture seule/);
  await h.cliquer('#detail .puce[data-espece="gecko-crete"]');
  assert.equal(config(h).socles[1].espece, 'gecko-crete');
  // Une seule zone connue : une seule ligne proposée, une seule commande.
  const une = await appli({ socles: [{ ...SOCLE, espece: 'python-royal' }] });
  await socleEnLigne(une, { zones: [zone(0, { nom: '' })] });
  une.repondre((id, c) => (c.action === 'zone' ? {} : undefined));
  une.App.ouvrir(ID);
  une.App.panneau('animal');
  await une.avancer(20);
  await une.cliquer('#detail [data-action="appliquerEspece"]');
  await une.calme(2);
  assert.equal(une.texte('#dlg-texte'), 'Zone 1 : 32,0° le jour, 26,0° la nuit. Elles remplacent les consignes actuelles ; tu pourras les ajuster ensuite.');
  await une.cliquer('#dlg-confirm [data-dlg="oui"]');
  await une.avancer(50);
  assert.deepEqual(une.commandes('zone').map(c => c.z), [0]);
  // Un terrarium qui n'a pas encore de nom : le champ propose son identifiant, comme partout ailleurs.
  const anonyme = await appli({ socles: [{ id: ID, jeton: CODE }] });
  await socleEnLigne(anonyme);
  anonyme.App.ouvrir(ID);
  anonyme.App.panneau('animal');
  await anonyme.avancer(20);
  assert.equal(anonyme.$('#an-nom').value, ID);
});

test('cadran d\'une zone hors ligne : l\'heure du dernier relevé quand elle est connue, rien sinon', async () => {
  const dernier = { [ID]: { t: Date.parse('2026-11-20T09:00:00Z'), zones: [zone(0), zone(1)] } };
  const h = await appli({ stockage: { 'terrarium.dernier.v1': dernier } });
  h.App.ouvrir(ID);
  h.App.zone(0);
  await h.avancer(20);
  assert.equal(h.texte('#detail .cadran-sur'), 'hors ligne');
  assert.match(h.texte('#detail .cadran-etat'), /^Relevé /);
  // Vu en ligne puis muet avant toute mesure datée : le cadran ne dit que « hors ligne ».
  // Jamais vu en direct (le broker ne rejoue que des messages retenus) : la mesure n'a pas de date, le cadran ne dit que « hors ligne ».
  const k = await appli({ avant: (w, x) => {
    x.bus.publier(`terrarium/${ID}/zone1/etat`, JSON.stringify(zone(0)), { retain: true });
    x.bus.publier(`terrarium/${ID}/statut`, 'hors ligne', { retain: true });
  } });
  await k.avancer(50);
  k.App.ouvrir(ID);
  k.App.zone(0);
  await k.avancer(20);
  assert.equal(k.texte('#detail .cadran-sur'), 'hors ligne');
  assert.equal(k.texte('#detail .cadran-etat'), '');
});

test('liens vers les réglages de l\'application : les exports depuis les courbes et la copie des réglages depuis « Appareil » s\'ouvrent sur ce terrarium', async () => {
  const h = await appli({ socles: [SOCLE, { id: 'terraDEF456', jeton: CODE, nom: 'Boas' }] });
  await socleEnLigne(h);
  await socleEnLigne(h, { id: 'terraDEF456' });
  h.App.ouvrir('terraDEF456');
  h.App.onglet('courbes');
  await h.avancer(50);
  await h.cliquer('#detail [data-action="reglagesApp"][data-page="exports"]');
  await h.avancer(20);
  assert.equal(h.doc.body.dataset.vue, 'reglages');
  assert.equal(h.$('#ex-socle').value, 'terraDEF456');
  // Le retour ramène aux courbes de ce terrarium.
  await h.cliquer('#vue-reglages [data-action="remonter"]');
  await h.avancer(20);
  assert.equal(h.doc.body.dataset.vue, 'socle');
  assert.equal(titre(h), 'Courbes');
  h.App.panneau('general');
  await h.avancer(50);
  await h.cliquer('#detail [data-action="reglagesApp"][data-page="transfert"]');
  await h.avancer(20);
  assert.equal(h.$('#tr-de').value, 'terraDEF456');
  assert.equal(h.$('#tr-vers').value, ID);
});
