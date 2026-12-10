/* =============================================================================
   service.js — l'onglet Service : ce que seule la page locale savait faire,
   à distance (protocole 4, firmware 3.5).
   -----------------------------------------------------------------------------
   Module importé à la demande, la première fois qu'on ouvre l'onglet : qui ne
   s'en sert jamais ne le télécharge pas. Il apporte ses textes (français et
   anglais) et ne touche au DOM que par les outils que l'application lui passe
   (peindre, esc…), donc sous la même politique de sécurité qu'elle.

   Assistance (avec un serveur Terrariums) : écrire au support, lire ses
   réponses, lui ouvrir l'accès au socle pour 24 h — une clé de session tirée
   ici, donnée au socle puis au serveur ; le code d'appairage ne quitte pas le
   téléphone — et le refermer. Suivi rapproché (firmware 3.6) : le propriétaire
   fait partager au socle, pour 7 ou 35 jours, un relevé complet toutes les 5
   secondes (dépannage difficile, bêta-test), et le coupe quand il veut. Sondes (inventaire, liaison, identification),
   essai de chauffe, calibration, rapport du jour, journal, résumés
   journaliers, alertes et surveillance, sauvegarde du socle. Rien de secret ne revient du socle : une adresse
   d'alerte s'écrit, seul son serveur s'affiche ; le Wi-Fi reste sur la page
   locale.
   ============================================================================= */

const TEXTES = {
  fr: {
    protoAncien: 'Ces outils demandent le firmware 3.5 (protocole 4). Mets le socle à jour depuis la rubrique Mises à jour.',
    horsLigne: 'Le socle est hors ligne : ces outils reviennent avec lui.',
    chargement: 'Chargement…',
    sondes: 'Sondes', aideSondes: 'Chaque zone suit l\'adresse de sa sonde. Après avoir branché une sonde, relis le bus.',
    relire: 'Relire le bus', aucuneSonde: 'Aucune sonde sur le bus.', libre: 'libre', zone: 'Zone {n}',
    lier: 'Lier', lierA: 'Lier {r} à', absente: 'absente du bus', parasite: 'Alimentation parasite détectée : préfère trois fils.',
    sansSonde: 'Zone {n} : aucune sonde liée', lieeA: 'Zone {n} : {r}',
    identifier: 'Identifier la zone {n}',
    identEnCours: 'Zone {z} : serre sa sonde dans la main — encore {s} s. La chauffe est suspendue.',
    annuler: 'Annuler', resultat: 'Dernier résultat : {r}',
    essai: 'Essai de chauffe',
    aideEssai: 'Une zone chauffe seule, à pleine puissance, jusqu\'à ce que sa sonde gagne 0,5 °C (10 min au plus). Reste à côté.',
    essaiZone: 'Essai zone {n}', essaiEnCours: 'Zone {z} en essai — encore {s} s.', arreter: 'Arrêter',
    confirmEssai: 'La zone {n} va chauffer seule à pleine puissance, 10 minutes au plus. Le tapis est-il bien en place ?',
    calibration: 'Calibration',
    aideCalib: 'Pose les deux sondes côte à côte quelques minutes : la zone 2 est alors alignée sur la zone 1.',
    calibrer: 'Aligner la zone 2 sur la zone 1',
    confirmCalib: 'Les deux sondes sont-elles côte à côte, au même endroit, depuis au moins 5 minutes ?',
    alim: 'Alimentation (atelier)',
    aideAlim: 'À régler d\'après l\'étiquette du bloc 12 V et celle des tapis : le socle n\'allume jamais plus de tapis que ce courant ne le permet.',
    courant: 'Courant du bloc (A)', puissance: 'Puissance d\'un tapis (W)', tension: 'Tension (V)',
    confirmAlim: 'Le socle pourra allumer jusqu\'à {n} tapis à la fois avec {a} A. Ces valeurs sont-elles celles des étiquettes du bloc et des tapis ?',
    alimEnregistree: 'Alimentation enregistrée.',
    rapport: 'Rapport du jour', aideRapport: 'Le résumé que le socle envoie chaque jour avec les alertes, si le rapport est activé.',
    lire: 'Lire', envoyer: 'Envoyer maintenant',
    journal: 'Journal', aideJournal: 'Les derniers événements du socle (redémarrages, défauts, réglages modifiés).',
    afficher: 'Afficher', copier: 'Copier', copie: 'Journal copié.',
    jours: 'Résumés journaliers', aideJours: 'Les derniers jours, du plus récent au plus ancien.',
    chargerJours: 'Afficher les derniers jours',
    colJour: 'Jour', colZone: 'Zone', colMin: 'Min', colMax: 'Max', colMoy: 'Moy.', colChauffe: 'Chauffe', colKwh: 'kWh', colEuros: '€',
    aucunJour: 'Aucun résumé pour l\'instant : le premier s\'écrit à minuit.',
    surveillance: 'Alertes et surveillance',
    aideSurv: 'Le socle envoie ses alertes à cette adresse (ntfy, webhook). Elle n\'est jamais relue : seul son serveur s\'affiche ici.',
    alertesVers: 'Alertes envoyées à {h}', aucuneAlerte: 'Aucune adresse d\'alerte : le socle ne prévient personne.',
    heartbeatVers: 'Heartbeat vers {h}, toutes les {m} min', aucunHeartbeat: 'Pas de heartbeat.',
    nouvelleAlerte: 'Nouvelle adresse des alertes', nouveauHeartbeat: 'Nouvelle adresse du heartbeat',
    intervalle: 'Heartbeat toutes les (min)', format: 'Format des alertes',
    formatJson: 'JSON (serveur, Home Assistant)', formatTexte: 'Texte (ntfy)',
    videInchange: 'Vide : inchangée', effacerAdresses: 'Couper les alertes',
    confirmCouper: 'Le socle n\'enverra plus aucune alerte ni heartbeat. Continuer ?',
    wifi: 'Wi-Fi : {s}{s2}. Il se règle sur la page locale du socle, jamais à distance.', secours: ' (secours : {s})',
    enregistrer: 'Enregistrer', enregistre: 'Enregistré.', valeursInvalides: 'Courant, puissance et tension : des nombres positifs.',
    sauvegarde: 'Sauvegarde du socle',
    aideSauv: 'Zones, réglages et sondes, pour remplacer une carte en une minute. Ni mot de passe, ni adresse d\'alerte.',
    telecharger: 'Télécharger', restaurer: 'Restaurer…',
    confirmRestaurer: 'Remplacer les réglages du socle par ceux de « {f} » ? Tout ou rien : un seul réglage refusé et rien ne change.',
    fichierInvalide: 'Ce fichier n\'est pas une sauvegarde de socle.',
    oui: 'Continuer',
    assistance: 'Assistance',
    sansServeur: 'L\'assistance à distance passe par ton compte Terrariums : ce socle n\'y est pas relié.',
    suiviTitre: 'Suivi rapproché',
    suiviAide: 'Pour un dépannage difficile ou un bêta-test : le socle envoie à l\'équipe un relevé complet toutes les 5 secondes (températures au centième, chauffe, signal Wi-Fi, mémoire), son journal et ses alertes. Tout est gardé le temps du suivi, sans ton code ni tes mots de passe. Tu coupes quand tu veux.',
    suiviActiver7: 'Activer pour 7 jours', suiviActiver35: 'Activer pour 35 jours',
    suiviActif: 'Suivi rapproché actif jusqu\'au {d} : un relevé toutes les {p} s part vers l\'équipe.',
    suiviActifSansDate: 'Suivi rapproché actif pour {j} jours : un relevé toutes les {p} s part vers l\'équipe.',
    suiviAideActif: 'Il s\'arrête seul à cette date. Le chauffage n\'y change rien : le socle règle tes zones comme d\'habitude.',
    suiviCouper: 'Couper le suivi', suiviHorsLigne: 'Le socle est hors ligne : le suivi se règle à son retour.',
    confirmSuivi: 'Pendant {j} jours, ce socle enverra à l\'équipe un relevé détaillé toutes les 5 secondes, son journal et ses alertes. D\'accord ?',
    suiviActiveOk: 'Suivi rapproché activé pour {j} jours.', suiviCoupeOk: 'Suivi rapproché coupé.',
    accesFerme: 'Le support n\'a pas accès à ce socle. S\'il te le demande, autorise-le ici : 24 h, refermable à tout moment.',
    accesHorsLigne: 'Le socle doit être allumé et connecté pour ouvrir l\'accès au support.',
    accesDemande: 'Le support demande l\'accès à ce socle (demande n°{n}).',
    accesOuvert: 'Le support a accès à ce socle jusqu\'au {d}{p}.',
    prolonge: ' (prolongé)', accesTitre: 'Accès du support',
    accesAide: 'Il peut vérifier le socle et changer des réglages ; chaque geste est noté, et l\'écran du socle affiche « Support connecté ».',
    autoriser: 'Autoriser le support (24 h)', refuser: 'Refuser', fermerAcces: 'Fermer l\'accès',
    autoriserTitre: 'Ouvrir l\'accès au support ?',
    autoriserTexte: 'Pendant 24 h, le support pourra vérifier et régler ce socle à distance. Tu pourras fermer l\'accès à tout moment.',
    confirmFermer: 'Le support ne pourra plus agir sur ce socle.',
    ouvertOk: 'Accès ouvert pour 24 h.', fermeOk: 'Accès fermé.', refuseOk: 'Demande d\'accès refusée.',
    demandes: 'Tes échanges avec le support', vous: 'Toi', support: 'Support', demandeN: 'Demande n°{n} — {s}',
    repondre: 'Répondre', envoyer2: 'Envoyer', envoye: 'Message envoyé.',
    ecrire: 'Demander de l\'aide', aideEcrire: 'Décris ce que tu constates (depuis quand, quelle zone) : la réponse arrive ici, avec une notification.',
    nouveauMessage: 'Ton message', actualiser: 'Actualiser',
    statuts: { nouvelle: 'reçue', 'en cours': 'en cours', 'attente client': 'réponse du support', 'résolue': 'résolue' }
  },
  en: {
    protoAncien: 'These tools need firmware 3.5 (protocol 4). Update the base from the Updates section.',
    horsLigne: 'The base is offline: these tools come back with it.',
    chargement: 'Loading…',
    sondes: 'Probes', aideSondes: 'Each zone follows its probe\'s address. After plugging a probe in, rescan the bus.',
    relire: 'Rescan the bus', aucuneSonde: 'No probe on the bus.', libre: 'free', zone: 'Zone {n}',
    lier: 'Link', lierA: 'Link {r} to', absente: 'missing from the bus', parasite: 'Parasite power detected: prefer three wires.',
    sansSonde: 'Zone {n}: no probe linked', lieeA: 'Zone {n}: {r}',
    identifier: 'Identify zone {n}',
    identEnCours: 'Zone {z}: hold its probe in your hand — {s} s left. Heating is paused.',
    annuler: 'Cancel', resultat: 'Last result: {r}',
    essai: 'Heating test',
    aideEssai: 'One zone heats alone at full power until its probe gains 0.5 °C (10 min at most). Stay nearby.',
    essaiZone: 'Test zone {n}', essaiEnCours: 'Zone {z} under test — {s} s left.', arreter: 'Stop',
    confirmEssai: 'Zone {n} will heat alone at full power, 10 minutes at most. Is the mat in place?',
    calibration: 'Calibration',
    aideCalib: 'Put both probes side by side for a few minutes: zone 2 is then aligned with zone 1.',
    calibrer: 'Align zone 2 with zone 1',
    confirmCalib: 'Have both probes been side by side, in the same spot, for at least 5 minutes?',
    alim: 'Power supply (workshop)',
    aideAlim: 'Set from the labels of the 12 V block and of the mats: the base never turns on more mats than this current allows.',
    courant: 'Block current (A)', puissance: 'Power of one mat (W)', tension: 'Voltage (V)',
    confirmAlim: 'The base will be able to turn on up to {n} mats at once with {a} A. Are these the values on the labels of the block and the mats?',
    alimEnregistree: 'Power supply saved.',
    rapport: 'Daily report', aideRapport: 'The summary the base sends every day with its alerts, when the report is on.',
    lire: 'Read', envoyer: 'Send now',
    journal: 'Log', aideJournal: 'The base\'s latest events (restarts, faults, changed settings).',
    afficher: 'Show', copier: 'Copy', copie: 'Log copied.',
    jours: 'Daily summaries', aideJours: 'The latest days, most recent first.',
    chargerJours: 'Show the latest days',
    colJour: 'Day', colZone: 'Zone', colMin: 'Min', colMax: 'Max', colMoy: 'Avg', colChauffe: 'Heating', colKwh: 'kWh', colEuros: '€',
    aucunJour: 'No summary yet: the first one is written at midnight.',
    surveillance: 'Alerts and monitoring',
    aideSurv: 'The base sends its alerts to this address (ntfy, webhook). It is never read back: only its server shows here.',
    alertesVers: 'Alerts sent to {h}', aucuneAlerte: 'No alert address: the base warns nobody.',
    heartbeatVers: 'Heartbeat to {h}, every {m} min', aucunHeartbeat: 'No heartbeat.',
    nouvelleAlerte: 'New alert address', nouveauHeartbeat: 'New heartbeat address',
    intervalle: 'Heartbeat every (min)', format: 'Alert format',
    formatJson: 'JSON (server, Home Assistant)', formatTexte: 'Text (ntfy)',
    videInchange: 'Empty: unchanged', effacerAdresses: 'Turn alerts off',
    confirmCouper: 'The base will send no alert and no heartbeat anymore. Continue?',
    wifi: 'Wi-Fi: {s}{s2}. It is set on the base\'s local page, never remotely.', secours: ' (backup: {s})',
    enregistrer: 'Save', enregistre: 'Saved.', valeursInvalides: 'Current, power and voltage: positive numbers.',
    sauvegarde: 'Base backup',
    aideSauv: 'Zones, settings and probes, to replace a board in a minute. No password, no alert address.',
    telecharger: 'Download', restaurer: 'Restore…',
    confirmRestaurer: 'Replace the base\'s settings with those of “{f}”? All or nothing: a single refused setting and nothing changes.',
    fichierInvalide: 'This file is not a base backup.',
    oui: 'Continue',
    assistance: 'Support',
    sansServeur: 'Remote support goes through your Terrariums account: this base is not linked to one.',
    suiviTitre: 'Close monitoring',
    suiviAide: 'For a tricky fault or a beta test: the base sends the team a full reading every 5 seconds (temperatures to the hundredth, heating, Wi-Fi signal, memory), its log and its alerts. Everything is kept for the duration of the monitoring, without your code or your passwords. You can stop it whenever you like.',
    suiviActiver7: 'Turn on for 7 days', suiviActiver35: 'Turn on for 35 days',
    suiviActif: 'Close monitoring is on until {d}: a reading goes to the team every {p} s.',
    suiviActifSansDate: 'Close monitoring is on for {j} days: a reading goes to the team every {p} s.',
    suiviAideActif: 'It stops by itself on that date. Heating is unaffected: the base regulates your zones as usual.',
    suiviCouper: 'Stop monitoring', suiviHorsLigne: 'The base is offline: monitoring can be set when it is back.',
    confirmSuivi: 'For {j} days, this base will send the team a detailed reading every 5 seconds, its log and its alerts. OK?',
    suiviActiveOk: 'Close monitoring turned on for {j} days.', suiviCoupeOk: 'Close monitoring stopped.',
    accesFerme: 'Support has no access to this base. If they ask you, allow it here: 24 h, closable at any time.',
    accesHorsLigne: 'The base must be on and connected to open support access.',
    accesDemande: 'Support asks for access to this base (request #{n}).',
    accesOuvert: 'Support has access to this base until {d}{p}.',
    prolonge: ' (extended)', accesTitre: 'Support access',
    accesAide: 'They can run diagnostics and change settings; every action is written in the base\'s log, and its screen shows “Support connecté”.',
    autoriser: 'Allow support (24 h)', refuser: 'Decline', fermerAcces: 'Close access',
    autoriserTitre: 'Open access to support?',
    autoriserTexte: 'For 24 h, support will be able to diagnose and adjust this base remotely. You can close the access at any time.',
    confirmFermer: 'Support will no longer be able to act on this base.',
    ouvertOk: 'Access open for 24 h.', fermeOk: 'Access closed.', refuseOk: 'Access request declined.',
    demandes: 'Your conversations with support', vous: 'You', support: 'Support', demandeN: 'Request #{n} — {s}',
    repondre: 'Reply', envoyer2: 'Send', envoye: 'Message sent.',
    ecrire: 'Ask for help', aideEcrire: 'Describe what you see (since when, which zone): the answer arrives here, with a notification.',
    nouveauMessage: 'Your message', actualiser: 'Refresh',
    statuts: { nouvelle: 'received', 'en cours': 'in progress', 'attente client': 'support replied', 'résolue': 'solved' }
  }
};

/**
 * @param {any} app outils de l'application : langue, esc, peindre, commander,
 *   message, confirmer, telecharger, lireFichier, icone, socleOuvert, etat
 */
export default function service(app) {
  const tx = (cle, p) => {
    const tab = TEXTES[app.langue()] || TEXTES.fr;
    let s = tab[cle] !== undefined ? tab[cle] : TEXTES.fr[cle];
    if (p) for (const [k, v] of Object.entries(p)) s = s.split('{' + k + '}').join(String(v));
    return s;
  };
  const esc = app.esc;
  /** @type {Record<string, any>} */
  const memoire = {};          // par socle : ce que le socle a rendu
  const m = id => memoire[id] || (memoire[id] = {});
  let suivi = null;            // relecture tant qu'une identification ou un essai court

  const dateCourte = iso => new Date(iso).toLocaleString(app.langue() === 'en' ? 'en-GB' : 'fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  const serveur = app.serveur || { actif: () => false };

  // Assistance : l'accès et les échanges, lus auprès du serveur.
  async function chargerSupport(id) {
    if (!serveur.actif()) return;
    m(id).supportLu = Date.now();          // une lecture à la fois, pas plus d'une par 20 s à l'ouverture
    try {
      const [a, d] = await Promise.all([serveur.appel('GET', '/api/support/acces'), serveur.appel('GET', '/api/support/demandes')]);
      m(id).support = { acces: (a.acces || []).find(x => x.id === id) || { actif: false }, demandes: (d.demandes || []).filter(x => x.socle === id) };
    } catch (e) {
      m(id).support = { erreur: e.message };
    }
    peindreTout();
  }

  const btn = (sv, libelle, classe = 'btn btn-secondaire', extra = '') =>
    `<button type="button" class="${classe}" data-action="sv" data-sv="${sv}"${extra}>${libelle}</button>`;
  const romCourte = r => String(r || '').slice(-6);

  // Une action : la réponse est gardée, le message du socle affiché, la carte
  // repeinte. Les erreurs du socle (refus) arrivent en clair.
  async function faire(id, action, params, cle) {
    let r = null;
    try {
      r = await app.commander(id, action, params);
      if (cle) m(id)[cle] = r[cle] !== undefined ? r[cle] : r;
      if (r.message) app.message(r.message);
    } catch (e) {
      app.message(e.message, true);
    }
    peindreTout();
    return r;
  }

  function relireEtat(id) {
    faire(id, 'sondes', {}, 'sondes');
    faire(id, 'essai', {}, 'essai');
  }

  // Tant qu'une identification ou un essai court, on relit toutes les 3 s ;
  // le suivi s'arrête de lui-même dès qu'on quitte l'onglet. Un minuteur à la
  // fois : les repeintures (à chaque message du socle) ne le repoussent pas.
  function suivre(id) {
    const d = m(id);
    const enCours = (d.sondes && d.sondes.identification) || (d.essai && d.essai.zone > 0);
    if (!enCours || app.socleOuvert() !== id || !app.ouvert()) { clearTimeout(suivi); suivi = null; return; }
    if (suivi) return;
    suivi = setTimeout(() => { suivi = null; relireEtat(id); }, 3000);
  }

  // ---------------------------------------------------------------- cartes
  function carteSondes(id, e) {
    const d = m(id).sondes;
    let h = `<h2>${tx('sondes')}</h2><p class="aide">${tx('aideSondes')}</p>`;
    if (!d) return h + `<p class="aide" aria-busy="true">${tx('chargement')}</p>`;
    const nbZones = (e.zones || []).length || 2;
    const liaisons = d.liaisons || [];
    h += '<ul class="liste-sondes">';
    for (let z = 0; z < nbZones; z++) {
      const l = liaisons[z];
      h += `<li><b>${l ? tx('lieeA', { n: z + 1, r: esc(l.rom) }) : tx('sansSonde', { n: z + 1 })}</b>${l && !l.presente ? ` <span class="badge warn">${tx('absente')}</span>` : ''}</li>`;
    }
    h += '</ul>';
    const sondes = d.sondes || [];
    if (!sondes.length) h += `<p class="aide">${tx('aucuneSonde')}</p>`;
    sondes.forEach((s, i) => {
      const options = [`<option value="">${tx('libre')}</option>`]
        .concat(Array.from({ length: nbZones }, (_, z) =>
          `<option value="${z}"${s.zone === z ? ' selected' : ''}>${tx('zone', { n: z + 1 })}</option>`)).join('');
      h += `<div class="rangee sonde">
        <div><label for="sv-z${i}">${tx('lierA', { r: '…' + esc(romCourte(s.rom)) })}
          <small class="discret">${s.temp === null || s.temp === undefined ? '—' : Number(s.temp).toFixed(1) + ' °C'}</small></label>
          <select id="sv-z${i}" data-rom="${esc(s.rom)}">${options}</select></div>
        <div class="bas">${btn('lier', tx('lier'), 'btn btn-secondaire', ` data-i="${i}"`)}</div>
      </div>`;
    });
    if (d.parasite) h += `<p class="aide">${tx('parasite')}</p>`;
    const id_ = d.identification;
    if (id_) {
      h += `<p class="aide" role="status">${tx('identEnCours', { z: id_.zone, s: id_.restantS })}</p>
        <div class="boutons">${btn('stop-identifier', tx('annuler'), 'btn btn-danger')}</div>`;
    } else {
      h += `<div class="boutons">${btn('relire', app.icone('i-reglages') + tx('relire'))}${Array.from({ length: nbZones }, (_, z) =>
        btn('identifier', tx('identifier', { n: z + 1 }), 'btn btn-secondaire', ` data-z="${z}"`)).join('')}</div>`;
    }
    if (d.resultat) h += `<p class="aide">${tx('resultat', { r: esc(d.resultat) })}</p>`;
    return h;
  }

  function carteEssai(id, e) {
    const d = m(id).essai;
    const nbZones = (e.zones || []).length || 2;
    let h = `<h2>${tx('essai')}</h2><p class="aide">${tx('aideEssai')}</p>`;
    if (d && d.zone > 0) {
      h += `<p class="aide" role="status">${tx('essaiEnCours', { z: d.zone, s: d.restantS })}</p>
        <div class="boutons">${btn('stop-essai', tx('arreter'), 'btn btn-danger')}</div>`;
    } else {
      h += `<div class="boutons">${Array.from({ length: nbZones }, (_, z) =>
        btn('essai', tx('essaiZone', { n: z + 1 }), 'btn btn-secondaire', ` data-z="${z}"`)).join('')}</div>`;
    }
    if (d && d.resultat) h += `<p class="aide">${tx('resultat', { r: esc(d.resultat) })}</p>`;
    h += `<h3 class="mt">${tx('calibration')}</h3><p class="aide">${tx('aideCalib')}</p>
      <div class="boutons">${btn('calibrer', tx('calibrer'))}</div>`;
    return h;
  }

  function carteRapport(id) {
    const d = m(id);
    return `<h2>${tx('rapport')}</h2><p class="aide">${tx('aideRapport')}</p>
      ${d.texte ? `<pre class="bloc-texte" tabindex="0">${esc(d.texte)}</pre>` : ''}
      <div class="boutons">${btn('rapport', tx('lire'))}${btn('envoyerRapport', tx('envoyer'))}</div>`;
  }

  function carteJournal(id) {
    const d = m(id);
    return `<h2>${tx('journal')}</h2><p class="aide">${tx('aideJournal')}</p>
      ${d.journal ? `<pre class="bloc-texte journal" tabindex="0">${esc(d.journal)}</pre>` : ''}
      <div class="boutons">${btn('journal', tx('afficher'))}${d.journal ? btn('copierJournal', tx('copier')) : ''}</div>`;
  }

  function carteJours(id) {
    const d = m(id).jours;
    let h = `<h2>${tx('jours')}</h2><p class="aide">${tx('aideJours')}</p>`;
    if (d) {
      const jours = d.jours || [];
      if (!jours.length) h += `<p class="aide">${tx('aucunJour')}</p>`;
      else {
        const n1 = v => (v === null || v === undefined) ? '—' : Number(v).toFixed(1);
        const n2 = v => (v === null || v === undefined) ? '—' : Number(v).toFixed(2);
        h += `<div class="tableau-defile" tabindex="0"><table class="tableau"><thead><tr>
          <th scope="col">${tx('colJour')}</th><th scope="col">${tx('colZone')}</th><th scope="col">${tx('colMin')}</th>
          <th scope="col">${tx('colMax')}</th><th scope="col">${tx('colMoy')}</th><th scope="col">${tx('colChauffe')}</th>
          <th scope="col">${tx('colKwh')}</th>${d.prixKwh ? `<th scope="col">${tx('colEuros')}</th>` : ''}</tr></thead><tbody>`;
        jours.forEach(j => (j.zones || []).forEach((z, i) => {
          h += `<tr${z.defauts ? ' class="avec-defaut"' : ''}>${i === 0 ? `<th scope="row" rowspan="${j.zones.length}">${esc(j.date)}</th>` : ''}
            <td>${i + 1}</td><td>${n1(z.min)}</td><td>${n1(z.max)}</td><td>${n1(z.moyenne)}</td>
            <td>${z.heures === null || z.heures === undefined ? '—' : n1(z.heures) + ' h'}</td><td>${n2(z.kWh)}</td>${d.prixKwh ? `<td>${n2(z.euros)}</td>` : ''}</tr>`;
        }));
        h += '</tbody></table></div>';
      }
    }
    return h + `<div class="boutons">${btn('jours', tx('chargerJours'))}</div>`;
  }

  function carteSurveillance(id) {
    const r = m(id).reseau;
    let h = `<h2>${tx('surveillance')}</h2><p class="aide">${tx('aideSurv')}</p>`;
    if (!r) return h + `<p class="aide" aria-busy="true">${tx('chargement')}</p>`;
    h += `<p><b>${r.alertes ? tx('alertesVers', { h: esc(r.alertes) }) : tx('aucuneAlerte')}</b></p>
      <p class="aide">${r.heartbeat ? tx('heartbeatVers', { h: esc(r.heartbeat), m: r.heartbeatMinutes }) : tx('aucunHeartbeat')}</p>
      <form class="pile" data-form="sv-surveillance">
        <div><label for="sv-ua">${tx('nouvelleAlerte')}</label>
          <input id="sv-ua" type="url" inputmode="url" autocomplete="off" spellcheck="false" maxlength="160" placeholder="${tx('videInchange')}"></div>
        <div><label for="sv-uh">${tx('nouveauHeartbeat')}</label>
          <input id="sv-uh" type="url" inputmode="url" autocomplete="off" spellcheck="false" maxlength="160" placeholder="${tx('videInchange')}"></div>
        <div class="rangee">
          <div><label for="sv-hm">${tx('intervalle')}</label><input id="sv-hm" inputmode="numeric" value="${esc(r.heartbeatMinutes)}"></div>
          <div><label for="sv-fa">${tx('format')}</label><select id="sv-fa">
            <option value="0"${r.formatAlertes === 0 ? ' selected' : ''}>${tx('formatJson')}</option>
            <option value="1"${r.formatAlertes === 1 ? ' selected' : ''}>${tx('formatTexte')}</option></select></div>
        </div>
        <div class="boutons"><button class="btn" type="submit">${tx('enregistrer')}</button>
          ${r.alertes || r.heartbeat ? btn('couperAlertes', tx('effacerAdresses'), 'btn btn-danger') : ''}</div>
      </form>
      <p class="aide">${tx('wifi', { s: esc(r.ssid || '—'), s2: r.ssid2 ? tx('secours', { s: esc(r.ssid2) }) : '' })}</p>`;
    return h;
  }

  // L'alimentation : verrouillée ailleurs dans l'application (U20), elle se
  // déclare ici quand le bloc ou les tapis changent.
  function carteAlim(id) {
    const g = m(id).globaux;
    const h = `<h2>${tx('alim')}</h2><p class="aide">${tx('aideAlim')}</p>`;
    if (!g) return h + `<p class="aide" aria-busy="true">${tx('chargement')}</p>`;
    return h + `<form class="pile" data-form="sv-alim"><div class="rangee">
        <div><label for="sv-a">${tx('courant')}</label><input id="sv-a" inputmode="decimal" value="${esc(g.amperes)}"></div>
        <div><label for="sv-w">${tx('puissance')}</label><input id="sv-w" inputmode="decimal" value="${esc(g.watts)}"></div>
        <div><label for="sv-v">${tx('tension')}</label><input id="sv-v" inputmode="decimal" value="${esc(g.volts)}"></div></div>
        <div class="boutons"><button class="btn" type="submit">${tx('enregistrer')}</button></div></form>`;
  }

  function carteSauvegarde() {
    return `<h2>${tx('sauvegarde')}</h2><p class="aide">${tx('aideSauv')}</p>
      <div class="boutons">${btn('telechargerSauvegarde', tx('telecharger'))}${btn('restaurer', tx('restaurer'))}
        <input type="file" id="sv-fichier" accept="application/json,.json" hidden></div>`;
  }

  function carteSupport(id) {
    let h = `<h2>${tx('assistance')}</h2>`;
    if (!serveur.actif()) return h + `<p class="aide">${tx('sansServeur')}</p>`;
    const sp = m(id).support;
    if (!sp) return h + `<p class="aide" aria-busy="true">${tx('chargement')}</p>`;
    if (sp.erreur) return h + `<p class="aide">${esc(sp.erreur)}</p>`;
    const a = sp.acces;
    const enLigne = !!(app.etat(id) || {}).enLigne;
    const actualiser = btn('actualiserSupport', tx('actualiser'), 'btn btn-fantome');
    const ouvert = sp.demandes.find(d => d.statut !== 'résolue');
    const ecrire = `<h3 class="mt">${tx('ecrire')}</h3><p class="aide">${tx('aideEcrire')}</p>
      <form data-form="sv-nouvelle" novalidate>
        <label for="sv-nouvelle">${tx('nouveauMessage')}</label>
        <textarea id="sv-nouvelle" rows="3"></textarea>
        <div class="boutons"><button type="submit" class="btn">${tx('envoyer2')}</button></div>
      </form>`;
    // Rien en cours : demander de l'aide vient en premier.
    if (!ouvert) h += ecrire;
    if (sp.demandes.length) {
      h += `<h3 class="mt">${tx('demandes')}</h3>`;
      sp.demandes.forEach((d, i) => {
        const statut = tx('statuts')[d.statut] || d.statut;      // un statut que ce module ne connaît pas encore : tel quel
        h += `<details class="demande-support"${i === 0 && d.statut !== 'résolue' ? ' open' : ''}><summary>${tx('demandeN', { n: d.n, s: esc(statut) })}</summary>
          <ol class="fil-support">${d.messages.map(x => `<li data-de="${x.de === 'client' ? 'client' : 'support'}"><span class="discret">${x.de === 'client' ? tx('vous') : tx('support')} · ${dateCourte(x.t)}</span><p>${esc(x.texte)}</p></li>`).join('')}</ol>
          <form data-form="sv-message" data-n="${d.n}" novalidate>
            <label for="sv-rep-${d.n}">${tx('repondre')}</label>
            <textarea id="sv-rep-${d.n}" rows="3"></textarea>
            <div class="boutons"><button type="submit" class="btn btn-secondaire">${tx('envoyer2')}</button></div>
          </form></details>`;
      });
    }
    // L'accès du support : ouvert, demandé ou fermé ; il faut le socle en ligne pour l'ouvrir.
    h += `<h3 class="mt">${tx('accesTitre')}</h3>`;
    if (a.actif) {
      h += `<p class="bandeau-ok" role="status">${tx('accesOuvert', { d: dateCourte(a.jusqua), p: a.prolonge ? tx('prolonge') : '' })}</p>
        <p class="aide">${tx('accesAide')}</p>
        <div class="boutons">${btn('fermerSupport', tx('fermerAcces'), 'btn btn-danger')}${actualiser}</div>`;
    } else if (a.demandeAcces) {
      h += `<p class="aide" role="status"><b>${tx('accesDemande', { n: a.demandeAcces.n })}</b></p>
        ${enLigne ? `<div class="boutons">${btn('autoriserSupport', tx('autoriser'), 'btn')}${btn('refuserSupport', tx('refuser'))}${actualiser}</div>`
          : `<p class="aide">${tx('accesHorsLigne')}</p><div class="boutons">${btn('refuserSupport', tx('refuser'))}${actualiser}</div>`}`;
    } else {
      h += `<p class="aide">${tx(enLigne ? 'accesFerme' : 'accesHorsLigne')}</p><div class="boutons">${enLigne ? btn('autoriserSupport', tx('autoriser')) : ''}${actualiser}</div>`;
    }
    // Une demande en cours : écrire une nouvelle demande reste possible, plus bas.
    if (ouvert) h += ecrire;
    return h;
  }

  // Suivi rapproché (firmware 3.6) : pour un dépannage difficile ou un bêta-test,
  // le socle envoie au serveur un relevé complet toutes les 5 secondes, que
  // l'équipe lit. C'est le propriétaire qui l'active, pour une durée qu'il
  // choisit, et qui le coupe. Sans serveur Terrariums, personne ne le lirait.
  const SUIVI_PERIODE_S = 5;
  function carteSuivi(id, e) {
    const sa = e.sante || {};
    if (!serveur.actif() || sa.cpt === undefined || (app.lectureSeule && app.lectureSeule(id))) return '';
    // La réponse du socle vaut le temps que sa santé suive (une seconde ou deux).
    const frais = m(id).suiviRegle && Date.now() - m(id).suiviRegle.t < 10000 ? m(id).suiviRegle.v : sa.suivi;
    const s = frais && frais.periode ? frais : null;
    const h = `<h2>${tx('suiviTitre')}</h2>`;
    if (s) {
      return h + `<p class="bandeau-ok" role="status">${s.jusqua ? tx('suiviActif', { p: s.periode, d: dateCourte(s.jusqua * 1000) }) : tx('suiviActifSansDate', { p: s.periode, j: s.jours })}</p>
        <p class="aide">${tx('suiviAideActif')}</p>
        ${e.enLigne ? `<div class="boutons">${btn('suiviCouper', tx('suiviCouper'))}</div>` : `<p class="aide">${tx('suiviHorsLigne')}</p>`}`;
    }
    return h + `<p class="aide">${tx('suiviAide')}</p>
      ${e.enLigne ? `<div class="boutons">${btn('suiviActiver', tx('suiviActiver7'), 'btn btn-secondaire', ' data-jours="7"')}${btn('suiviActiver', tx('suiviActiver35'), 'btn btn-secondaire', ' data-jours="35"')}</div>`
        : `<p class="aide">${tx('suiviHorsLigne')}</p>`}`;
  }

  /** @type {Array<[string, (id: string, e: any) => string]>} */
  const CARTES = [['support', carteSupport], ['suivi', carteSuivi], ['sondes', carteSondes], ['essai', carteEssai], ['surv', carteSurveillance],
                  ['alim', carteAlim], ['rapport', carteRapport], ['journal', carteJournal], ['jours', carteJours], ['sauv', carteSauvegarde]];

  // Un client ne voit que l'assistance (demander de l'aide, ouvrir l'accès au
  // support) ; le reste — sondes, essai, surveillance, alimentation, rapport,
  // journal, sauvegarde — est réservé à l'équipe (compte support ou admin).
  const cartes = () => (app.equipe() ? CARTES : CARTES.filter(([cle]) => cle === 'support' || cle === 'suivi'));

  function peindreTout() {
    const id = app.socleOuvert();
    const racine = app.racine();
    if (!id || !racine || !app.ouvert()) return;
    const e = app.etat(id) || {};
    if (app.equipe() && (!(e.proto >= 4) || !e.enLigne)) return;
    cartes().forEach(([cle, f]) => {
      const carte = racine.querySelector(`[data-sv-carte="${cle}"]`), contenu = f(id, e);
      if (!carte) return;
      carte.hidden = contenu === '';          // une carte sans objet (firmware d'avant, pas de serveur) ne laisse pas un cadre vide
      app.peindre(carte, contenu);
    });
    if (app.equipe()) suivre(id);
  }

  return {
    // L'ossature de l'onglet ; les cartes se remplissent ensuite.
    structure(s, e) {
      // Un client demande de l'aide même socle éteint : c'est le serveur qui répond.
      if (!app.equipe()) {
        const d = m(s.id);
        if (!d.supportLu || Date.now() - d.supportLu > 20000) chargerSupport(s.id);
        return '<section class="carte" data-sv-carte="support"></section><section class="carte" data-sv-carte="suivi" hidden></section>';
      }
      if (!e.enLigne) return `<section class="carte"><p class="aide">${tx('horsLigne')}</p></section>`;
      if (!(e.proto >= 4)) return `<section class="carte"><p class="aide">${tx('protoAncien')}</p></section>`;
      const d = m(s.id);
      if (!d.lu) {        // première ouverture : ce qui est léger à lire
        d.lu = true;
        relireEtat(s.id);
        faire(s.id, 'reseau', {}, 'reseau');
        faire(s.id, 'globaux', {}, 'globaux');
        chargerSupport(s.id);
      } else if (!d.supportLu || Date.now() - d.supportLu > 20000) chargerSupport(s.id);
      return CARTES.map(([cle]) => `<section class="carte" data-sv-carte="${cle}"></section>`).join('');
    },

    patcher: peindreTout,

    async clic(nom, el) {
      const id = app.socleOuvert();
      if (!id) return;
      const d = m(id);
      const z = el.dataset.z !== undefined ? +el.dataset.z : undefined;
      switch (nom) {
        case 'relire': return faire(id, 'sondes', { relire: true }, 'sondes');
        case 'lier': {
          const sel = /** @type {any} */ (app.racine().querySelector(`#sv-z${el.dataset.i}`));
          if (!sel || sel.value === '') return undefined;
          await faire(id, 'lier', { z: +sel.value, rom: sel.dataset.rom });
          return faire(id, 'sondes', {}, 'sondes');
        }
        case 'identifier':
          await faire(id, 'identifier', { z });
          return faire(id, 'sondes', {}, 'sondes');
        case 'stop-identifier':
          await faire(id, 'stop-identifier', {});
          return faire(id, 'sondes', {}, 'sondes');
        case 'essai':
          if (!await app.confirmer({ titre: tx('essai'), texte: tx('confirmEssai', { n: z + 1 }), ok: tx('oui') })) return undefined;
          await faire(id, 'essai', { z });
          return faire(id, 'essai', {}, 'essai');
        case 'stop-essai':
          await faire(id, 'stop-essai', {});
          return faire(id, 'essai', {}, 'essai');
        case 'calibrer':
          if (!await app.confirmer({ titre: tx('calibration'), texte: tx('confirmCalib'), ok: tx('calibrer') })) return undefined;
          return faire(id, 'calibrer', {});
        case 'rapport': return faire(id, 'rapport', {}, 'texte');
        case 'envoyerRapport': return faire(id, 'rapport', { envoyer: true });
        case 'journal': {
          const r = await faire(id, 'journal', {});
          if (r) { d.journal = r.texte; peindreTout(); }
          return r;
        }
        case 'copierJournal':
          try { await navigator.clipboard.writeText(d.journal || ''); app.message(tx('copie')); }
          catch (e) { app.message(e.message, true); }
          return undefined;
        case 'jours': return faire(id, 'jours', { n: 31 }, 'jours');
        case 'couperAlertes': {
          if (!await app.confirmer({ titre: tx('surveillance'), texte: tx('confirmCouper'), ok: tx('effacerAdresses'), danger: true })) return undefined;
          const r = await faire(id, 'reseau', { urlAlertes: '', urlHeartbeat: '' }, 'reseau');
          if (r) app.message(tx('enregistre'));
          return r;
        }
        case 'telechargerSauvegarde': {
          const r = await faire(id, 'sauvegarde', {});
          if (r && r.sauvegarde) app.telecharger(`sauvegarde-${id}.json`, JSON.stringify(r.sauvegarde, null, 2) + '\n', 'application/json');
          return r;
        }
        case 'restaurer': {
          const f = /** @type {any} */ (app.racine().querySelector('#sv-fichier'));
          if (f) f.click();
          return undefined;
        }
        // Accès support : une clé de session tirée ici ; le socle l'apprend par
        // une commande signée avec le code, le serveur ensuite (et vérifie qu'elle
        // signe). Si le serveur la refuse, le socle referme aussitôt.
        case 'autoriserSupport': {
          if (!await app.confirmer({ titre: tx('autoriserTitre'), texte: tx('autoriserTexte'), ok: tx('autoriser') })) return undefined;
          const cle = Array.from(crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2, '0')).join('');
          try {
            await app.commander(id, 'service', { op: 'ouvrir', cle, heures: 24 });
            try { await serveur.appel('POST', '/api/support/acces', { socle: id, cle }); }
            catch (e) { await app.commander(id, 'service', { op: 'fermer' }).catch(() => {}); throw e; }
            app.message(tx('ouvertOk'));
          } catch (e) { app.message(e.message, true); }
          return chargerSupport(id);
        }
        case 'fermerSupport': {
          if (!await app.confirmer({ titre: tx('fermerAcces'), texte: tx('confirmFermer'), ok: tx('fermerAcces'), danger: true })) return undefined;
          // Le serveur referme avec la clé ; le socle aussi, avec le code : l'un suffit.
          const r = await Promise.allSettled([serveur.appel('DELETE', `/api/support/acces/${id}`), app.commander(id, 'service', { op: 'fermer' })]);
          if (r.every(x => x.status === 'rejected')) app.message(/** @type {any} */ (r[0]).reason.message, true);
          else app.message(tx('fermeOk'));
          return chargerSupport(id);
        }
        case 'actualiserSupport': return chargerSupport(id);
        case 'suiviActiver': {
          const jours = +el.dataset.jours || 7;
          if (!await app.confirmer({ titre: tx('suiviTitre'), texte: tx('confirmSuivi', { j: jours }), ok: tx(jours > 7 ? 'suiviActiver35' : 'suiviActiver7') })) return undefined;
          const r = await faire(id, 'suivi', { periode: SUIVI_PERIODE_S, jours });
          if (r && r.suivi) { d.suiviRegle = { v: r.suivi, t: Date.now() }; app.message(tx('suiviActiveOk', { j: jours })); peindreTout(); }
          return r;
        }
        case 'suiviCouper': {
          const r = await faire(id, 'suivi', { periode: 0 });
          if (r && r.suivi) { d.suiviRegle = { v: r.suivi, t: Date.now() }; app.message(tx('suiviCoupeOk')); peindreTout(); }
          return r;
        }
        case 'refuserSupport':
          try { await serveur.appel('POST', `/api/support/acces/${id}/refuser`); app.message(tx('refuseOk')); }
          catch (e) { app.message(e.message, true); }
          return chargerSupport(id);
      }
      return undefined;
    },

    async soumettre(form) {
      const id = app.socleOuvert();
      if (!id) return;
      if (form.dataset.form === 'sv-message' || form.dataset.form === 'sv-nouvelle') {
        const champ = /** @type {any} */ (form.querySelector('textarea'));
        const texte = String(champ.value || '').trim();
        if (!texte) return;
        try {
          if (form.dataset.form === 'sv-nouvelle') await serveur.appel('POST', '/api/support/demandes', { socle: id, texte });
          else await serveur.appel('POST', `/api/support/demandes/${form.dataset.n}/messages`, { texte });
          champ.value = '';
          app.message(tx('envoye'));
        } catch (e) { app.message(e.message, true); }
        await chargerSupport(id);
        return;
      }
      if (form.dataset.form === 'sv-alim') {
        const racine = app.racine();
        const nb = sel => parseFloat(String(/** @type {any} */ (racine.querySelector(sel)).value || '').replace(',', '.'));
        const p = { amperes: nb('#sv-a'), watts: nb('#sv-w'), volts: nb('#sv-v') };
        if ([p.amperes, p.watts, p.volts].some(v => !(v > 0))) { app.message(tx('valeursInvalides'), true); return; }
        const n = Math.max(0, Math.min(2, Math.floor((p.amperes * p.volts) / p.watts + 1e-6)));
        if (!await app.confirmer({ titre: tx('alim'), texte: tx('confirmAlim', { n, a: String(p.amperes).replace('.', app.langue() === 'en' ? '.' : ',') }), ok: tx('enregistrer') })) return;
        const r = await faire(id, 'globaux', p, 'globaux');
        if (r && r.ok !== false) { app.message(tx('alimEnregistree')); if (app.generauxRelus) app.generauxRelus(id, r); }
        return;
      }
      if (form.dataset.form !== 'sv-surveillance') return;
      const racine = app.racine();
      const val = sel => String(/** @type {any} */ (racine.querySelector(sel)).value || '').trim();
      /** @type {Record<string, any>} */
      const p = { heartbeatMinutes: parseInt(val('#sv-hm'), 10), formatAlertes: +val('#sv-fa') };
      if (val('#sv-ua')) p.urlAlertes = val('#sv-ua');
      if (val('#sv-uh')) p.urlHeartbeat = val('#sv-uh');
      const r = await faire(id, 'reseau', p, 'reseau');
      if (!r) return;
      // Une adresse enregistrée ne reste pas affichée : elle ne se relit plus.
      ['#sv-ua', '#sv-uh'].forEach(sel => { const el = /** @type {any} */ (racine.querySelector(sel)); if (el) el.value = ''; });
      app.message(tx('enregistre'));
    },

    async fichier(f) {
      const id = app.socleOuvert();
      if (!id || !f) return;
      let sauvegarde;
      try { sauvegarde = JSON.parse(await app.lireFichier(f)); } catch (e) { sauvegarde = null; }
      if (!sauvegarde || sauvegarde.format !== 'terrarium-sauvegarde') { app.message(tx('fichierInvalide'), true); return; }
      if (!await app.confirmer({ titre: tx('sauvegarde'), texte: tx('confirmRestaurer', { f: f.name }), ok: tx('oui'), danger: true })) return;
      await faire(id, 'restaurer', { sauvegarde });
      relireEtat(id);
    },

    // Une demande d'accès vient d'être signalée : relire tout de suite.
    rafraichirSupport(id) { return chargerSupport(id); },

    // Socle oublié ou rechargé : ce qui a été lu ne vaut plus.
    oublier(id) { delete memoire[id]; }
  };
}
