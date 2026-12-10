/* =============================================================================
   Console d'administration du serveur Terrariums (/console/).
   -----------------------------------------------------------------------------
   Pour l'exploitant : l'état de la flotte (ce que les socles publient), le
   suivi complet d'un prototype (direct, courbes, bilan, export JSON), les
   comptes et leurs droits, les comptes d'appareil (mots de passe MQTT), les
   rapports de diagnostic envoyés par les propriétaires, et le journal d'audit
   chaîné où chaque geste fait ici est noté.

   - Connexion : compte administrateur (mot de passe, code par e-mail ou clé
     d'accès) ou jeton d'administration. Le jeton de session vit dans
     sessionStorage : il disparaît avec l'onglet.
   - Données personnelles masquées par défaut (« no…@exemple.fr ») : un bouton
     les montre le temps d'une recherche, jusqu'au prochain chargement.
   - Gestes lourds (effacer un compte, retirer un compte d'appareil) : la
     référence est à taper. Un mot de passe tiré par le serveur n'est montré
     qu'une fois, puis effacé de la page.
   - Le DOM s'écrit élément par élément (pas d'innerHTML) : la politique de
     sécurité de la page exige les Trusted Types, sans politique permise.
   ============================================================================= */
(function () {
  'use strict';

  const CLE = 'terrarium.console.session';
  const CLE_FILTRES = 'terrarium.console.filtres';   // filtres et recherches, gardés dans l'onglet (pas de données)
  const RAFRAICHIR_MS = 15000;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const Node = window.Node;

  const etat = {
    session: null,            // { jeton, type: 'compte' | 'jeton', qui }
    moi: null,                // réponse de /api/admin/moi
    infos: null,              // /api/infos (public)
    onglet: 'tableau',
    donneesVisibles: false,
    filtres: { socles: 'tous', comptes: 'tous', demandes: 'ouvertes', texteSocles: '', recherche: { q: '', source: '' }, chrono: 'tout' },
    tableau: null, socles: [], comptes: [], appareils: [], jetons: [], rapports: [], journal: null,
    demandes: [], accesOuverts: [], equipe: null, sortie: {},
    reponses: [], variables: {}, // réponses types, et ce que la demande ouverte permet d'y remplir
    // Suivi complet : la liste, puis pour le socle ouvert le direct, la série, le bilan, le fil.
    suivi: { liste: [], id: null, direct: null, socle: null, periode: '1h', serie: null, bilan: null, bilanPeriode: '30j', jours: [], fil: [],
      filtre: 'evenements', pause: false, flux: null, branche: false, charge: 0 },
    fiche: null,              // { type: 'socle' | 'compte', id }
    graphe: /** @type {any} */ (null),   // courbes de la fiche ouverte : période, données, point lu
    chrono: /** @type {any} */ (null),   // chronologie de la fiche ouverte : filtres, pages lues
    extras: { charge: 0, flotte: [], majs: [] },   // tableau de bord : courbes de la flotte, mises à jour
    lecture: null,            // nom du rapport ouvert
    emailEnCours: null,
    minuteur: null
  };

  // ------------------------------------------------------------------ outils
  /** Crée un élément : h('p', { class: 'aide' }, 'texte', autreElement). */
  function h(tag, attrs, ...enfants) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === false || v === null || v === undefined) continue;
      if (k === 'texte') el.textContent = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const e of enfants.flat(Infinity)) if (e !== null && e !== undefined && e !== false) el.append(e instanceof Node ? e : String(e));
    return el;
  }
  function s(tag, attrs, ...enfants) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    for (const e of enfants) if (e !== null && e !== undefined && e !== false) el.append(e instanceof Node ? e : String(e));
    return el;
  }
  const vider = el => { while (el.firstChild) el.firstChild.remove(); return el; };
  const remplir = (el, ...enfants) => { vider(el).append(...enfants.flat(Infinity).filter(e => e !== null && e !== undefined && e !== false)); return el; };

  const nombre = n => Number(n || 0).toLocaleString('fr-FR');
  const degres = c => (c === undefined || c === null || c === '' || !isFinite(Number(c))) ? '—'
    : `${Number(c).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°`;
  const date = iso => iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
  function depuis(iso) {
    if (!iso) return 'jamais';
    const s_ = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (s_ < 60) return 'à l\'instant';
    if (s_ < 3600) return `il y a ${Math.floor(s_ / 60)} min`;
    if (s_ < 86400) return `il y a ${Math.floor(s_ / 3600)} h`;
    if (s_ < 30 * 86400) return `il y a ${Math.floor(s_ / 86400)} j`;
    return date(iso);
  }
  function duree(sec) {
    if (!(sec >= 0)) return '—';
    const j = Math.floor(sec / 86400), hh = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
    return j ? `${j} j ${hh} h` : hh ? `${hh} h ${m} min` : `${m} min`;
  }
  const octets = n => n < 1024 ? `${n} o` : n < 1048576 ? `${(n / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Ko`
    : n < 1073741824 ? `${(n / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo` : `${(n / 1073741824).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Go`;

  // Données personnelles : masquées tant que l'exploitant ne les demande pas.
  function pii(x) {
    if (x === null || x === undefined || x === '') return '—';
    const t = String(x);
    if (etat.donneesVisibles) return t;
    if (t.includes('@')) return t.replace(/^(.{0,2})[^@]*/, '$1…');
    return t.length <= 2 ? t : t.slice(0, 2) + '…';
  }
  // Les références du journal (« no…@exemple.fr #3f9a… ») sont déjà pseudonymes.
  const quiAffiche = q => (['titulaire', 'jeton d\'administration', 'ligne de commande', 'serveur'].includes(q) ? q : pii(q));

  let minuteurMessage = null;
  function message(texte, erreur = false) {
    const m = $('#message');
    remplir(m, texte);
    m.classList.toggle('erreur', !!erreur);
    m.classList.add('visible');
    clearTimeout(minuteurMessage);
    minuteurMessage = setTimeout(() => m.classList.remove('visible'), erreur ? 7000 : 3500);
  }

  function telecharger(nom, contenu, type) {
    const url = URL.createObjectURL(new Blob([contenu], { type }));
    const a = h('a', { href: url, download: nom, hidden: true });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  const versB64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const deB64u = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((t.length + 3) % 4)), c => c.charCodeAt(0));

  // ------------------------------------------------------------------ API
  class ErreurApi extends Error {
    constructor(message, statut, donnees = null) { super(message); this.statut = statut; this.donnees = donnees; }
  }

  /** @param {string} methode @param {string} chemin @param {any} [corps] @param {{ jeton?: string, brut?: boolean }} [options] */
  async function requete(methode, chemin, corps, options = {}) {
    const { jeton, brut } = options;
    /** @type {Record<string, string>} */
    const entetes = {};
    if (corps !== undefined) entetes['Content-Type'] = 'application/json';
    if (jeton) entetes.Authorization = `Bearer ${jeton}`;
    let r;
    try { r = await fetch(chemin, { method: methode, headers: entetes, body: corps === undefined ? undefined : JSON.stringify(corps), cache: 'no-store' }); }
    catch (e) { throw new ErreurApi('serveur injoignable', 0); }
    if (brut && r.ok) return r;
    let d = null;
    try { d = await r.json(); } catch (e) { /* corps vide ou texte */ }
    if (!r.ok) throw new ErreurApi((d && d.erreur) || `erreur ${r.status}`, r.status, d);
    return d;
  }

  // Appel administrateur : une session refusée ramène à la connexion.
  async function admin(methode, chemin, corps, options = {}) {
    if (!etat.session) throw new ErreurApi('session requise', 401);
    try { return await requete(methode, chemin, corps, { ...options, jeton: etat.session.jeton }); }
    catch (e) {
      // Un refus de rôle (« réservé aux administrateurs ») n'est pas une session perdue.
      if (e.statut === 401 || (e.statut === 403 && !(e.donnees && e.donnees.droits))) {
        sortir(e.statut === 403 ? 'Accès refusé : session expirée ou droits retirés.' : 'Session expirée.');
      }
      throw e;
    }
  }
  const echec = e => { if (e && (e.statut !== 401 && (e.statut !== 403 || (e.donnees && e.donnees.droits)))) message(e.message, true); };

  // ------------------------------------------------------------------ connexion
  function mode(m) {
    for (const b of $$('#connexion [data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
    $('#form-compte').hidden = m !== 'compte';
    $('#form-code').hidden = true;
    $('#form-jeton').hidden = m !== 'jeton';
    remplir($('#connexion-erreur'));
    (m === 'jeton' ? $('#c-jeton') : $('#c-login')).focus();
  }
  const erreurConnexion = t => remplir($('#connexion-erreur'), t);

  async function ouvrirAvec(jeton, type) {
    const moi = await requete('GET', '/api/admin/moi', undefined, { jeton });
    etat.session = { jeton, type, qui: moi.qui };
    etat.moi = moi;
    try { sessionStorage.setItem(CLE, JSON.stringify(etat.session)); } catch (e) { /* navigation privée stricte : la session vit le temps de la page */ }
    entrer();
  }

  // Le serveur dit si le compte a accès (administrateur ou support) ; sinon la
  // session ouverte pour l'essai est refermée aussitôt.
  async function sessionCompte(r) {
    try { await ouvrirAvec(r.jeton, 'compte'); }
    catch (e) {
      await requete('DELETE', '/api/session', undefined, { jeton: r.jeton }).catch(() => {});
      if (e.statut === 403) throw new ErreurApi('ce compte n\'a pas accès à la console : ni administrateur, ni support (le rôle atelier n\'ouvre que la page Atelier)', 403);
      throw e;
    }
  }

  async function connexionCompte() {
    const login = $('#c-login').value.trim(), mdp = $('#c-mdp').value;
    if (!login) { erreurConnexion('Indiquer l\'identifiant ou l\'e-mail.'); $('#c-login').focus(); return; }
    erreurConnexion('');
    try {
      if (mdp) {
        const r = await requete('POST', '/api/session', { login, motDePasse: mdp });
        $('#c-mdp').value = '';
        await sessionCompte(r);
        return;
      }
      if (!/@/.test(login)) { erreurConnexion('Mot de passe requis pour un identifiant (le code par e-mail vaut pour une adresse e-mail).'); $('#c-mdp').focus(); return; }
      if (etat.infos && etat.infos.comptes && !etat.infos.comptes.email) { erreurConnexion('Ce serveur n\'envoie pas d\'e-mail (SMTP_URL absent) : se connecter avec un mot de passe ou le jeton.'); return; }
      await requete('POST', '/api/compte/code', { email: login });
      etat.emailEnCours = login.toLowerCase();
      $('#form-compte').hidden = true;
      $('#form-code').hidden = false;
      remplir($('#c-code-aide'), `Un code à six chiffres vient de partir vers ${login}. Il vaut 10 minutes.`);
      $('#c-code').value = '';
      $('#c-code').focus();
    } catch (e) { erreurConnexion(e.message); }
  }

  async function connexionCode() {
    const code = $('#c-code').value.replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) { erreurConnexion('Le code a six chiffres.'); return; }
    try { await sessionCompte(await requete('POST', '/api/compte/verifier', { email: etat.emailEnCours, code })); }
    catch (e) { erreurConnexion(e.statut === 401 ? 'Code incorrect ou expiré.' : e.message); }
  }

  async function connexionCle() {
    erreurConnexion('');
    try {
      const o = await requete('POST', '/api/cles/options-connexion', {});
      const cred = await navigator.credentials.get({ publicKey: { challenge: deB64u(o.challenge), rpId: o.rpId, timeout: o.timeout,
        userVerification: o.userVerification, allowCredentials: [] } });
      const r = /** @type {any} */ (cred).response;
      await sessionCompte(await requete('POST', '/api/cles/connexion', { defi: o.challenge, id: cred.id,
        clientDataJSON: versB64u(r.clientDataJSON), authenticatorData: versB64u(r.authenticatorData),
        signature: versB64u(r.signature), userHandle: r.userHandle ? versB64u(r.userHandle) : null }));
    } catch (e) {
      erreurConnexion(e && e.name === 'NotAllowedError' ? 'Clé d\'accès annulée.' : `Clé d'accès refusée : ${e.message || e}`);
    }
  }

  async function connexionJeton() {
    const jeton = $('#c-jeton').value.trim();
    if (!jeton) { erreurConnexion('Coller le jeton d\'administration.'); return; }
    try { await ouvrirAvec(jeton, 'jeton'); $('#c-jeton').value = ''; }
    catch (e) { erreurConnexion(e.statut === 403 ? 'Jeton refusé.' : e.message); }
  }

  const ONGLETS_ADMIN = ['comptes', 'appareils'];
  const estSupport = () => !!(etat.moi && etat.moi.role === 'support');
  // Filtres, recherches et onglet : gardés le temps de l'onglet, rendus au rechargement.
  function garderFiltres() {
    try { sessionStorage.setItem(CLE_FILTRES, JSON.stringify({ ...etat.filtres, onglet: etat.onglet })); } catch (e) { /* stockage plein ou interdit : tant pis */ }
  }
  function rendreFiltres() {
    let f;
    try { f = JSON.parse(sessionStorage.getItem(CLE_FILTRES) || 'null'); } catch (e) { f = null; }
    if (!f || typeof f !== 'object') return;
    for (const g of ['socles', 'comptes', 'demandes']) {
      if (typeof f[g] !== 'string') continue;
      etat.filtres[g] = f[g];
      for (const b of $$(`[data-filtres="${g}"] [data-filtre]`)) b.setAttribute('aria-pressed', String(b.dataset.filtre === f[g]));
    }
    if (typeof f.texteSocles === 'string') { etat.filtres.texteSocles = f.texteSocles; /** @type {HTMLInputElement} */ ($('#f-socles')).value = f.texteSocles; }
    if (f.recherche && typeof f.recherche.q === 'string') {
      etat.filtres.recherche = { q: f.recherche.q, source: typeof f.recherche.source === 'string' ? f.recherche.source : '' };
      /** @type {HTMLInputElement} */ ($('#r-q')).value = etat.filtres.recherche.q;
      /** @type {HTMLSelectElement} */ ($('#r-sources')).value = etat.filtres.recherche.source;
    }
    if (typeof f.chrono === 'string' && Object.hasOwn(SOURCES_CHRONO, f.chrono)) etat.filtres.chrono = f.chrono;
    if (typeof f.onglet === 'string' && $(`#v-${f.onglet}`)) etat.onglet = f.onglet;
  }

  function entrer() {
    rendreFiltres();
    // Rôle « support » : ni comptes, ni comptes d'appareil.
    document.body.dataset.role = estSupport() ? 'support' : 'admin';
    for (const b of $$('.rubriques-console [data-onglet]')) b.hidden = estSupport() && ONGLETS_ADMIN.includes(b.dataset.onglet);
    if (estSupport() && ONGLETS_ADMIN.includes(etat.onglet)) etat.onglet = 'support';
    $('#connexion').hidden = true;
    $('#espace').hidden = false;
    $('#btn-sortir').hidden = false;
    $('#btn-donnees').hidden = false;
    const e = $('#etat-serveur');
    e.className = 'etat ok';
    remplir(e, etat.session.type === 'jeton' ? 'Jeton d\'administration' : pii(etat.session.qui));
    onglet(etat.onglet, false);
    planifier();
    if (etat.filtres.recherche.q || etat.filtres.recherche.source) chercherPartout().catch(() => {});
    ouvrirDepuisAdresse();
  }
  // « …/console/#socle=terraA1B2C3 » (lien de la page Atelier) : la fiche du socle s'ouvre.
  function ouvrirDepuisAdresse() {
    const m = /^#socle=(terra[0-9A-Za-z]{6})$/.exec(location.hash);
    if (m && etat.session) ficheSocle(m[1]).catch(echec);
  }
  window.addEventListener('hashchange', ouvrirDepuisAdresse);

  // Fin de session (demandée ou subie) : tout ce qui vient du serveur quitte la page.
  function sortir(raison) {
    const s_ = etat.session;
    etat.session = null; etat.moi = null;
    try { sessionStorage.removeItem(CLE); sessionStorage.removeItem(CLE_FILTRES); } catch (e) { /* rien à retirer */ }
    if (s_ && s_.type === 'compte' && !raison) requete('DELETE', '/api/session', undefined, { jeton: s_.jeton }).catch(() => {});
    clearTimeout(etat.minuteur);
    for (const d of $$('dialog[open]')) d.close();
    for (const id of ['#corps-socles', '#corps-comptes', '#corps-appareils', '#corps-jetons', '#corps-rapports', '#liste-journal', '#tuiles', '#a-regarder', '#infos-serveur', '#versions', '#fiche-corps', '#lecture-texte',
      '#flotte-courbes', '#mises-a-jour', '#resultats-recherche', '#resume-recherche']) vider($(id));
    /** @type {HTMLInputElement} */ ($('#r-q')).value = '';
    etat.extras = { charge: 0, flotte: [], majs: [] };
    etat.filtres.recherche = { q: '', source: '' };
    etat.tableau = null; etat.socles = []; etat.comptes = []; etat.appareils = []; etat.jetons = []; etat.rapports = []; etat.journal = null;
    etat.demandes = []; etat.accesOuverts = []; etat.equipe = null; etat.sortie = {};
    fermerSuivi(); etat.suivi.liste = []; vider($('#corps-suivi'));
    vider($('#corps-demandes')); vider($('#acces-ouverts'));
    for (const b of $$('.rubriques-console [data-onglet]')) b.hidden = false;
    delete document.body.dataset.role;
    etat.donneesVisibles = false;
    $('#btn-donnees').setAttribute('aria-pressed', 'false');
    remplir($('#btn-donnees'), 'Afficher les données personnelles');
    $('#espace').hidden = true;
    $('#btn-sortir').hidden = true;
    $('#btn-donnees').hidden = true;
    $('#connexion').hidden = false;
    const e = $('#etat-serveur');
    e.className = 'etat';
    remplir(e, 'Hors connexion');
    mode('compte');
    if (raison) erreurConnexion(raison);
  }

  // ------------------------------------------------------------------ navigation
  function onglet(nom, focus = true) {
    if (etat.onglet === 'suivi' && nom !== 'suivi') debrancherFlux();   // le direct ne tourne que sous les yeux
    const retour = nom === 'suivi' && etat.onglet !== 'suivi';
    etat.onglet = nom;
    garderFiltres();
    for (const b of $$('.rubriques-console [data-onglet]')) {
      if (b.dataset.onglet === nom) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    for (const v of $$('.vue-console')) v.hidden = v.id !== `v-${nom}`;
    charger(nom).then(() => { if (retour && etat.suivi.id && !etat.suivi.flux) brancherFlux(etat.suivi.id); }).catch(echec);
    if (focus) { const t = $(`#v-${nom} h2`); if (t) { t.setAttribute('tabindex', '-1'); t.focus(); } }
  }

  async function charger(nom) {
    if (nom === 'tableau') {
      const [t, sl] = await Promise.all([admin('GET', '/api/admin/tableau'), admin('GET', '/api/admin/socles')]);
      etat.tableau = t; etat.socles = sl.socles;
      vueTableau();
    } else if (nom === 'socles') { etat.socles = (await admin('GET', '/api/admin/socles')).socles; vueSocles(); }
    else if (nom === 'support') { await chargerSupport(); }
    else if (nom === 'comptes') { etat.comptes = (await admin('GET', '/api/admin/utilisateurs')).utilisateurs; vueComptes(); }
    else if (nom === 'appareils') {
      const [ap, je] = await Promise.all([admin('GET', '/api/admin/appareils'), admin('GET', '/api/admin/jetons')]);
      etat.appareils = ap.appareils; etat.jetons = je.jetons;
      vueAppareils();
    }
    else if (nom === 'rapports') { etat.rapports = (await admin('GET', '/api/admin/rapports')).rapports; vueRapports(); }
    else if (nom === 'journal') { await chargerJournal(); }
    else if (nom === 'suivi') { await chargerSuivi(); }
  }

  // Le tableau de bord et la liste des socles suivent la flotte d'eux-mêmes,
  // onglet visible seulement ; une fiche de socle ouverte aussi.
  function planifier() {
    clearTimeout(etat.minuteur);
    etat.minuteur = setTimeout(async () => {
      if (etat.session && document.visibilityState === 'visible') {
        try {
          if (['tableau', 'socles', 'support', 'suivi'].includes(etat.onglet)) await charger(etat.onglet);
          if (etat.fiche && etat.fiche.type === 'socle' && $('#fiche').open && !ficheOccupee()) await ficheSocle(etat.fiche.id, false);
        } catch (e) { /* une coupure passagère : on réessaie au tour suivant */ }
      }
      if (etat.session) planifier();
    }, RAFRAICHIR_MS);
  }

  // Une fiche où l'on écrit ne se repeint pas toute seule : rien de tapé ne se perd.
  function ficheOccupee() {
    const f = $('#fiche');
    const actif = document.activeElement;
    if (actif && f.contains(actif) && /^(INPUT|TEXTAREA|SELECT)$/.test(actif.tagName)) return true;
    if (etat.graphe && etat.graphe.rejeu) return true;
    return [...f.querySelectorAll('input:not(.champ-date):not(.champ-filtre), textarea')].some(x => /** @type {HTMLInputElement} */ (x).value.trim() !== '');
  }

  function rerendre() {
    if (etat.onglet === 'support') vueSupport();
    if (etat.onglet === 'tableau' && etat.tableau) vueTableau();
    else if (etat.onglet === 'socles') vueSocles();
    else if (etat.onglet === 'comptes') vueComptes();
    else if (etat.onglet === 'appareils') vueAppareils();
    else if (etat.onglet === 'rapports') vueRapports();
    else if (etat.onglet === 'journal' && etat.journal) vueJournal();
    else if (etat.onglet === 'suivi') { vueSuivi(); if (etat.suivi.direct) { majTete(); majFil(); } }
    if (etat.fiche && $('#fiche').open) rouvrirFiche().catch(echec);
    if (etat.session) remplir($('#etat-serveur'), etat.session.type === 'jeton' ? 'Jeton d\'administration' : pii(etat.session.qui));
  }
  const rouvrirFiche = () => ({ socle: ficheSocle, compte: ficheCompte, demande: ficheDemande })[etat.fiche.type](etat.fiche.id, false);

  // ------------------------------------------------------------------ vues
  const badge = (texte, ton) => h('span', { class: `badge ${ton}`, texte });
  function badgesSocle(x) {
    const b = [];
    if (x.jamaisVu) b.push(badge('jamais vu', 'neutre'));
    else b.push(x.enLigne ? badge('en ligne', 'ok') : badge('hors ligne', 'warn'));
    if (x.zones && x.zones.some(z => z.defaut)) b.push(badge('défaut', 'ko'));
    if (x.plantage) b.push(badge('plantage', 'warn'));
    if (x.maj && /echec|retour/.test(x.maj.etape || '')) b.push(badge(`mise à jour : ${x.maj.etape}`, 'ko'));
    return h('span', { class: 'badges' }, b);
  }
  const lienSocle = id => h('button', { type: 'button', class: 'lien id-socle', 'data-socle': id, texte: id });
  const lienCompte = login => h('button', { type: 'button', class: 'lien', 'data-compte': login, texte: pii(login) });
  function zonesMini(zones) {
    if (!zones || !zones.length) return h('span', { class: 'discret', texte: '—' });
    return h('span', { class: 'zones-mini' }, zones.map(z => h('span', {},
      h('i', { 'aria-hidden': 'true' }),
      z.defaut ? h('span', { class: 'ko', texte: typeof z.defaut === 'string' ? z.defaut : 'défaut' }) : `${degres(z.temp)} / ${degres(z.consigne)}`)));
  }

  function tuile(valeur, libelle, cible, ton) {
    return h('button', { type: 'button', class: 'tuile', 'data-aller': cible, 'data-ton': ton || null },
      h('b', { texte: valeur }), h('span', { texte: libelle }));
  }

  function vueTableau() {
    const t = etat.tableau;
    const sup = t.support || { ouvertes: 0, nouvelles: 0, acces: 0 };
    remplir($('#tuiles'),
      tuile(`${nombre(t.socles.enLigne)} / ${nombre(t.socles.total)}`, 'socles en ligne', 'socles:enligne'),
      tuile(nombre(t.socles.horsLigne), 'hors ligne', 'socles:horsligne', t.socles.horsLigne ? 'warn' : null),
      tuile(nombre(t.socles.enDefaut), 'en défaut', 'socles:defaut', t.socles.enDefaut ? 'ko' : null),
      tuile(nombre(sup.ouvertes), `demandes ouvertes (${nombre(sup.nouvelles)} nouvelle${sup.nouvelles > 1 ? 's' : ''})`, 'support:ouvertes', sup.nouvelles ? 'warn' : null),
      tuile(nombre(sup.acces), 'accès support ouverts', 'support:ouvertes'),
      sup.relancesDues ? tuile(nombre(sup.relancesDues), `relance${sup.relancesDues > 1 ? 's' : ''} à faire`, 'support:toutes', 'warn') : null,
      tuile(nombre(t.socles.sansProprietaire), 'sans propriétaire', 'socles:orphelin'),
      t.suivi && t.suivi.socles ? tuile(nombre(t.suivi.socles), `socle${t.suivi.socles > 1 ? 's' : ''} en suivi complet`, 'suivi') : null,
      estSupport() ? null : tuile(nombre(t.comptes.total), `comptes (${nombre(t.comptes.email)} par e-mail)`, 'comptes:tous'),
      tuile(nombre(t.rapports.semaine), 'rapports sur 7 jours', 'rapports'),
      tuile(t.audit.ok ? nombre(t.audit.n) : 'rupture', t.audit.ok ? 'lignes au journal, chaîne intègre' : 'journal d\'audit', 'journal', t.audit.ok ? null : 'ko'));

    // À regarder : les alertes proactives du serveur, de la plus grave à la plus douce,
    // chacune avec sa demande au support (ou de quoi en ouvrir une).
    const items = (t.alertes || []).map(a => h('li', { class: 'alerte-proactive', 'data-type': a.type },
      h('span', {}, badge(a.gravite, a.gravite === 'urgente' ? 'ko' : a.gravite === 'normale' ? 'warn' : 'neutre'), ' ',
        a.tendance ? [badge('tendance', 'neutre'), ' '] : null, a.socle ? lienSocle(a.socle) : h('b', { texte: 'Serveur' }), ` — ${a.texte}`),
      h('span', {}, a.depuis ? depuis(a.depuis) + ' ' : '',
        a.demande ? h('button', { type: 'button', class: 'lien', 'data-demande': a.demande, texte: `demande n°${a.demande}` })
          : a.proprietaires ? h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'ouvrir-demande', 'data-socle': a.socle, 'data-gravite': a.gravite, 'data-texte': a.texte, texte: 'Ouvrir une demande' }) : null)));
    if (!t.audit.ok) items.unshift(h('li', {}, h('span', { texte: `Journal d'audit : ${t.audit.rupture ? t.audit.rupture.raison : 'rupture'}` }), h('span', { texte: '' })));
    remplir($('#a-regarder'), items.length ? items : h('li', {}, h('span', { texte: 'Rien à signaler.' })));

    const sv = t.serveur, sauv = t.sauvegarde;
    const ligne = (dt, dd) => [h('dt', { texte: dt }), h('dd', {}, dd)];
    // La sauvegarde de la nuit (sauvegarder.sh, sur la machine) et le dernier essai de restauration (le dimanche).
    const RAISONS = { place: 'place insuffisante', ecarts: 'des fichiers ne sont pas revenus', restauration: 'une archive ne se restaure pas' };
    const essai = e => `${date(e.t)} : ${e.ok ? `revenue entière (${nombre(e.fichiers)} fichiers)` : `${e.ok === false ? 'échec' : 'sautée'} (${RAISONS[e.raison] || e.raison || 'raison inconnue'})`}`;
    remplir($('#infos-serveur'),
      ligne('Version', sv.version),
      ligne('Démarré', `${date(sv.demarre)} (${depuis(sv.demarre)})`),
      ligne('Clients MQTT', nombre(sv.mqtt.clients)),
      ligne('MQTT TCP', sv.mqtt.tcp ? String(sv.mqtt.tcp) : 'désactivé'),
      ligne('Pont amont', sv.amont ? `${sv.amont.hote} — ${sv.amont.connecte ? 'connecté' : 'déconnecté'}` : 'aucun'),
      ligne('Notifications push', sv.push ? 'actives' : 'désactivées'),
      ligne('Connexion par e-mail', sv.email ? 'active' : 'non configurée (SMTP_URL)'),
      ligne('Clés d\'accès (RP ID)', sv.rpId || 'domaine de chaque page'),
      ligne('Origines de l\'API', Array.isArray(sv.origines) ? sv.origines.join(', ') : 'toutes'),
      t.disque ? ligne('Disque des données', `${octets(t.disque.libre)} libres sur ${octets(t.disque.total)} (${dec(t.disque.part, 1)} %)`) : null,
      ligne('Sauvegarde de la nuit', !sauv ? 'aucune vue par le serveur (sauvegarder.sh l\'écrit chaque nuit sur la machine)'
        : sauv.illisible ? 'bilan illisible (etat-sauvegarde.json)'
          : `${date(sauv.t)} (${depuis(sauv.t)}) — état ${octets(sauv.etat.octets)} ; ${nombre(sauv.jours.archives)} archive(s) de jours, ${octets(sauv.jours.octetsTotal)}`
            + (sauv.bucket ? ` ; bucket ${sauv.bucket.nom} : ${sauv.bucket.copie ? 'copiée' : 'copie ratée'}` : '')),
      sauv && !sauv.illisible ? ligne('Restauration essayée', sauv.essai ? essai(sauv.essai) : 'pas encore (chaque dimanche)') : null);
    remplir($('#nom-serveur'), `· serveur ${sv.version}`);

    const versions = Object.entries(t.socles.versions).sort((a, b) => b[1] - a[1]);
    remplir($('#versions'), versions.length ? versions.map(([v, n]) => h('li', {}, h('span', { class: 'id-socle', texte: v }), h('span', { texte: `${nombre(n)} socle${n > 1 ? 's' : ''}` })))
      : h('li', {}, h('span', { texte: 'Aucun socle n\'a encore publié sa santé.' })));
    chargerExtrasTableau().catch(echec);
  }

  // Les courbes de la flotte et les mises à jour par version : relues toutes les cinq minutes.
  async function chargerExtrasTableau(forcer = false) {
    const x = etat.extras;
    if (!forcer && x.charge && Date.now() - x.charge < 300000) { dessinerExtras(); return; }
    const [fl, maj] = await Promise.all([admin('GET', '/api/admin/flotte/historique?depuis=-30j').catch(() => null), admin('GET', '/api/admin/mises-a-jour').catch(() => null)]);
    Object.assign(x, { charge: Date.now(), flotte: fl ? fl.points : [], majs: maj ? maj.versions : [] });
    dessinerExtras();
  }
  function dessinerExtras() {
    const x = etat.extras;
    const pts = x.flotte.map(p => [Math.floor(Date.parse(p.t) / 1000), p.socles, p.enLigne, p.enDefaut, p.horsLigne]);
    const aS = Math.floor(Date.now() / 1000), deS = aS - 30 * 86400;
    remplir($('#flotte-courbes'), pts.length < 2 ? h('p', { class: 'aide', texte: 'Une photo de la flotte par heure : les courbes viennent après deux heures de marche du serveur.' })
      : [miniCourbe({ points: pts }, 2, 'En ligne', v => nombre(v), deS, aS), miniCourbe({ points: pts }, 1, 'Socles connus', v => nombre(v), deS, aS),
        miniCourbe({ points: pts }, 3, 'En défaut', v => nombre(v), deS, aS)]);
    const liste = (titre, l) => (l.length ? h('div', { class: 'discret' }, `${titre} : `, l.map((e, i) => [i ? ', ' : '', lienSocle(e.socle), e.detail ? ` (${e.detail})` : ''])) : null);
    remplir($('#mises-a-jour'), x.majs.length ? x.majs.map(v => h('li', { class: 'ligne-maj' },
      h('div', {}, h('b', { class: 'id-socle', texte: v.version }), ` — ${nombre(v.actuels.length)} socle(s) dessus, ${nombre(v.validees.length)} validée(s)`,
        v.echecs.length ? h('span', { class: 'alerte-texte', texte: `, ${nombre(v.echecs.length)} échec(s)` }) : null,
        v.retours.length ? h('span', { class: 'alerte-texte', texte: `, ${nombre(v.retours.length)} retour(s) arrière` }) : null,
        v.enCours.length ? `, ${nombre(v.enCours.length)} en validation` : '',
        v.premiere ? h('span', { class: 'discret', texte: ` · du ${date(v.premiere)} au ${date(v.derniere)}` }) : null),
      liste('Échecs', v.echecs), liste('Retours arrière', v.retours), liste('En validation', v.enCours)))
      : h('li', {}, h('span', { texte: 'Aucune mise à jour vue par le serveur.' })));
  }

  // Chercher dans tout l'historique de tous les socles.
  async function chercherPartout() {
    const q = /** @type {HTMLInputElement} */ ($('#r-q')).value.trim(), source = /** @type {HTMLSelectElement} */ ($('#r-sources')).value;
    etat.filtres.recherche = { q, source };
    garderFiltres();
    if (!q && !source) { remplir($('#resume-recherche'), 'Tape un ou plusieurs mots, ou choisis une source.'); vider($('#resultats-recherche')); return; }
    const p = new URLSearchParams({ limite: '200' });
    if (q) p.set('q', q);
    if (source) p.set('sources', source);
    const r = await admin('GET', `/api/admin/recherche?${p}`);
    const socles = Object.entries(r.parSocle).sort((a, b) => b[1] - a[1]);
    remplir($('#resume-recherche'), r.total ? `${nombre(r.total)} ligne(s) dans ${nombre(socles.length)} socle(s)${r.total > r.resultats.length ? ` — les ${nombre(r.resultats.length)} plus récentes ci-dessous` : ''}.` : 'Rien trouvé.');
    remplir($('#resultats-recherche'), r.total ? [
      h('p', { class: 'aide' }, socles.slice(0, 20).map(([id, n], i) => [i ? ' · ' : '', lienSocle(id), ` (${nombre(n)})`]),
        socles.length > 20 ? ` · et ${nombre(socles.length - 20)} autre(s) socle(s)` : null),
      frise(r.resultats.map(e => ({ ...e, socleLie: e.socle })), true)] : []);
  }

  function filtrer(liste, champTexte, filtre, recherche) {
    const q = recherche.trim().toLowerCase();
    return liste.filter(x => filtre(x) && (!q || champTexte(x).toLowerCase().includes(q)));
  }

  function vueSocles() {
    const f = etat.filtres.socles;
    const garde = { tous: () => true, enligne: x => x.enLigne, horsligne: x => !x.enLigne && !x.jamaisVu,
      defaut: x => (x.zones || []).some(z => z.defaut), orphelin: x => !x.proprietaires.length }[f] || (() => true);
    const liste = filtrer(etat.socles, x => [x.id, ...x.proprietaires].join(' '), garde, $('#f-socles').value);
    remplir($('#corps-socles'), liste.map(x => h('tr', {},
      h('th', { scope: 'row' }, lienSocle(x.id)),
      h('td', {}, badgesSocle(x)),
      h('td', { class: 'num' }, depuis(x.vu)),
      h('td', { class: 'num' }, x.version ? `${x.version}${x.proto ? ` · p${x.proto}` : ''}` : '—'),
      h('td', { class: 'num' }, x.rssi !== undefined && x.rssi !== null ? `${x.rssi} dBm` : '—'),
      h('td', {}, zonesMini(x.zones)),
      h('td', {}, x.proprietaires.length ? x.proprietaires.map((p, i) => [i ? ', ' : '', lienCompte(p)]) : h('span', { class: 'discret', texte: 'aucun' })))));
    $('#socles-vide').hidden = liste.length > 0;
  }

  function vueComptes() {
    const f = etat.filtres.comptes;
    const garde = { tous: () => true, admins: x => x.admin, sanssocle: x => !x.socles.length }[f] || (() => true);
    const liste = filtrer(etat.comptes, x => [x.login, x.email || ''].join(' '), garde, $('#f-comptes').value);
    remplir($('#corps-comptes'), liste.map(x => h('tr', {},
      h('th', { scope: 'row' }, lienCompte(x.login)),
      h('td', {}, x.type === 'email' ? 'e-mail' : 'mot de passe'),
      h('td', {}, x.admin ? badge('administrateur', 'warn') : x.support || x.atelier ? [x.support ? badge('support', 'warn') : null, x.atelier ? badge('atelier', 'warn') : null] : h('span', { class: 'discret', texte: 'propriétaire' })),
      h('td', { class: 'num' }, x.socles.length ? x.socles.map((id, i) => [i ? ' ' : '', lienSocle(id)]) : '0'),
      h('td', { class: 'num' }, nombre(x.cles)),
      h('td', { class: 'num' }, nombre(x.sessions)),
      h('td', { class: 'num' }, depuis(x.derniereConnexion)))));
    $('#comptes-vide').hidden = liste.length > 0;
  }

  function vueAppareils() {
    remplir($('#corps-appareils'), etat.appareils.map(x => h('tr', {},
      h('th', { scope: 'row' }, lienSocle(x.id)),
      h('td', { class: 'num' }, date(x.cree)),
      h('td', { class: 'num' }, x.renouvele ? date(x.renouvele) : '—'),
      h('td', { class: 'num' }, x.enLigne ? badge('en ligne', 'ok') : depuis(x.vu)),
      h('td', {}, x.proprietaires.length ? x.proprietaires.map((p, i) => [i ? ', ' : '', lienCompte(p)]) : h('span', { class: 'discret', texte: 'aucun' })),
      h('td', {}, h('span', { class: 'badges' },
        h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'renouveler-appareil', 'data-id': x.id, texte: 'Changer le mot de passe' }),
        h('button', { type: 'button', class: 'btn btn-danger btn-petit', 'data-action': 'retirer-appareil', 'data-id': x.id, texte: 'Retirer' }))))));
    $('#appareils-vide').hidden = etat.appareils.length > 0;
    // Les jetons d'API : à quoi ils servent, leur échéance, leur dernier usage.
    remplir($('#corps-jetons'), etat.jetons.map(x => h('tr', {},
      h('th', { scope: 'row', texte: x.nom }),
      h('td', { class: 'num' }, date(x.cree)),
      h('td', { class: 'num' }, x.expire ? date(x.expire) : 'sans fin'),
      h('td', { class: 'num' }, x.vu ? `${depuis(x.vu)} (${nombre(x.appels)} appel${x.appels > 1 ? 's' : ''})` : h('span', { class: 'discret', texte: 'jamais' })),
      h('td', {}, h('button', { type: 'button', class: 'btn btn-danger btn-petit', 'data-action': 'retirer-jeton', 'data-id': x.id, 'data-nom': x.nom, texte: 'Retirer' })))));
    $('#jetons-vide').hidden = etat.jetons.length > 0;
  }

  function vueRapports() {
    remplir($('#corps-rapports'), etat.rapports.map(x => h('tr', {},
      h('th', { scope: 'row', class: 'num' }, date(x.date)),
      h('td', {}, pii(x.compte)),
      h('td', { class: 'num' }, octets(x.octets)),
      h('td', {}, h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'lire-rapport', 'data-nom': x.nom, texte: 'Lire' })))));
    $('#rapports-vide').hidden = etat.rapports.length > 0;
  }

  // ------------------------------------------------------------------ support
  const tonGravite = g => g === 'urgente' ? 'ko' : g === 'normale' ? 'warn' : 'neutre';
  const tonStatut = st => st === 'nouvelle' ? 'warn' : st === 'résolue' ? 'ok' : 'neutre';
  async function chargerSupport() {
    const f = etat.filtres.demandes;
    const [d, acc] = await Promise.all([
      admin('GET', `/api/admin/support/demandes${f === 'toutes' ? '' : `?statut=${encodeURIComponent(f)}`}`),
      admin('GET', '/api/admin/support/acces')]);
    etat.demandes = d.demandes;
    etat.accesOuverts = acc.acces;
    vueSupport();
  }
  async function chargerReponses() {
    const r = await admin('GET', '/api/admin/support/reponses');
    etat.reponses = r.reponses;
    remplir($('#rt-variables'), r.variables.map((v, i) => [i ? ', ' : '', h('code', { texte: `{${v}}` })]));
    remplir($('#liste-reponses'), etat.reponses.length ? [...etat.reponses].sort((x, y) => (y.usages || 0) - (x.usages || 0)).map(x => h('li', {},
      h('span', {}, h('b', { texte: x.titre }), h('span', { class: 'discret', texte: ` · utilisée ${x.usages || 0} fois` }),
        h('span', { class: 'texte-message extrait-reponse', texte: x.texte })),
      h('span', { class: 'boutons' },
        h('button', { type: 'button', class: 'btn btn-fantome btn-petit', 'data-action': 'reponse-editer', 'data-id': x.id, texte: 'Modifier' }),
        h('button', { type: 'button', class: 'btn btn-fantome btn-petit', 'data-action': 'reponse-supprimer', 'data-id': x.id, texte: 'Supprimer' }))))
      : h('li', {}, h('span', { class: 'aide', texte: 'Aucune réponse type.' })));
  }
  function viderFormulaireReponse() {
    /** @type {HTMLInputElement} */ ($('#rt-id')).value = '';
    /** @type {HTMLInputElement} */ ($('#rt-titre')).value = '';
    /** @type {HTMLTextAreaElement} */ ($('#rt-texte')).value = '';
    remplir($('#rt-titre-form'), 'Nouvelle réponse type');
  }

  function vueSupport() {
    remplir($('#acces-ouverts'), etat.accesOuverts.length ? [
      h('h3', { texte: `Accès ouverts par les propriétaires (${etat.accesOuverts.length})` }),
      h('ul', { class: 'liste-actions' }, etat.accesOuverts.map(x => h('li', {},
        h('span', {}, lienSocle(x.id), ' ', x.enLigne ? badge('en ligne', 'ok') : badge('hors ligne', 'warn'),
          h('span', { class: 'discret', texte: `jusqu'au ${date(x.jusqua)}${x.prolonge ? ' (prolongé)' : ''} · ${x.proprietaires.map(pii).join(', ') || 'sans propriétaire'}` })),
        (() => { const dm = etat.demandes.find(y => y.socle === x.id && y.statut !== 'résolue'); return dm
          ? h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-demande': dm.n, texte: `Demande n°${dm.n}` })
          : h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'ouvrir-demande', 'data-socle': x.id, 'data-gravite': 'normale', 'data-texte': '', texte: 'Ouvrir une demande' }); })())))] : []);
    remplir($('#corps-demandes'), etat.demandes.map(d => h('tr', {},
      h('th', { scope: 'row' }, h('button', { type: 'button', class: 'lien', 'data-demande': d.n, texte: `n°${d.n}` })),
      h('td', {}, badge(d.gravite, tonGravite(d.gravite))),
      h('td', {}, badge(d.statut, tonStatut(d.statut)), d.demandeAcces ? [' ', badge('accès demandé', 'neutre')] : null, d.acces && d.acces.actif ? [' ', badge('accès ouvert', 'ok')] : null,
        d.relance ? [' ', d.relance.due ? badge('relance à faire', 'warn') : badge(`relance ${date(d.relance.quand)}`, 'neutre')] : null),
      h('td', {}, d.socle ? lienSocle(d.socle) : '—'),
      h('td', {}, d.compte ? pii(d.compte) : '—'),
      h('td', {}, d.responsable ? pii(d.responsable) : h('span', { class: 'discret', texte: 'personne' })),
      h('td', { class: 'num' }, depuis(d.cree)),
      h('td', { class: 'extrait' }, d.dernier ? [h('span', { class: 'discret', texte: d.dernier.de === 'client' ? 'client : ' : 'support : ' }), d.dernier.extrait] : '—'))));
    $('#demandes-vide').hidden = etat.demandes.length > 0;
  }

  // La frise d'un socle : socle, commandes, client, support, serveur, atelier,
  // du plus récent au plus ancien. `json` : chaque ligne se déplie en JSON.
  const TONS_SOURCE = { socle: 'neutre', commande: 'neutre', client: 'ok', support: 'warn', serveur: 'neutre', atelier: 'neutre' };
  function frise(elements, json = false) {
    if (!elements.length) return h('p', { class: 'aide', texte: 'Rien encore sur la frise de ce socle.' });
    return h('ol', { class: 'journal-console frise' }, elements.map(e => {
      const quoi = EVENEMENTS[e.type] || ACTIONS[e.type] || e.type;
      const detail = detailChrono(e);
      return h('li', { 'data-source': e.source, 'data-type': e.type },
        h('time', { datetime: e.t, texte: date(e.t) }),
        h('span', {}, e.socleLie ? [lienSocle(e.socleLie), ' '] : null, badge(e.source, TONS_SOURCE[e.source] || 'neutre'), ' ', h('span', { class: 'quoi', texte: quoi }),
          e.qui && e.source !== 'client' && e.type !== 'commande' ? h('span', { class: 'discret', texte: ` · ${quiAffiche(e.qui)}` }) : null),
        detail ? h('span', { class: 'detail', texte: detail }) : null,
        json ? h('details', { class: 'json-ligne' }, h('summary', { texte: 'JSON' }),
          // Les comptes restent masqués dans le JSON aussi (données personnelles).
          h('pre', { class: 'bloc-texte', texte: JSON.stringify({ ...e, ...(e.qui ? { qui: quiAffiche(e.qui) } : {}) }, null, 1) })) : null);
    }));
  }
  // Ce qu'une ligne dit, en une phrase.
  function detailChrono(e) {
    const d = e.details || {};
    const t = x => (x ? new Date(x).toLocaleString('fr-FR') : '?');
    switch (e.type) {
      case 'message': case 'note': return `demande n°${d.demande} : ${d.extrait}${d.longueur > 200 ? '…' : ''}`;
      case 'commande': return texteCommande(d);
      case 'coupure': return `du ${t(d.de)} au ${t(d.a)} (${duree(d.dureeS)})${d.cause ? ` — ${d.cause}` : ''}`;
      case 'redemarrage': return [d.reset, d.pendant ? `pendant : ${d.pendant}` : '', Number.isFinite(d.marcheAvantS) ? `après ${duree(d.marcheAvantS)} de marche` : '',
        d.demarrage ? `démarré le ${t(d.demarrage)}` : '', d.version ? `firmware ${d.version}` : '', d.plantage ? `coredump : ${d.plantage}` : ''].filter(Boolean).join(' · ');
      case 'plantage': return [`le ${t(d.quand)}`, d.etape ? `pendant : ${d.etape}` : '', d.reset, Number.isFinite(d.marcheS) ? `après ${duree(d.marcheS)} de marche` : '',
        d.version ? `firmware ${d.version}` : '', d.resume ? `coredump : ${d.resume}` : ''].filter(Boolean).join(' · ');
      case 'notification': return `« ${d.corps || ''} »${d.urgent ? ' (urgente)' : ''} — ${d.envois ? `${d.envois} téléphone(s) atteint(s)` : 'aucun téléphone atteint'}`;
      case 'rapatriement': return texteDetails(d);
      default:
        if (e.source === 'atelier') return [d.texte, d.grave ? 'grave' : ''].filter(Boolean).join(' — ');
        return texteDetails(Object.fromEntries(Object.entries(d).filter(([k]) => !['t', 'type'].includes(k))));
    }
  }
  // ------------------------------------------------------------------ chronologie d'un socle
  // Tout ce que le serveur sait d'un socle, du plus récent au plus ancien, par
  // pages de 200 : ses événements (en ligne, redémarrages et ce qu'il faisait,
  // coupures datées, défauts, mises à jour, minutes rapatriées), les commandes
  // reçues et sa réponse, les gestes du client, du support et du serveur, les
  // messages des demandes d'aide, son dossier de fabrication. Filtre par
  // source, recherche dans tout le contenu, chaque ligne lisible en JSON.
  const SOURCES_CHRONO = { tout: 'Tout', socle: 'Socle', commande: 'Commandes', client: 'Client', support: 'Support', serveur: 'Serveur', atelier: 'Atelier' };
  function etatChrono(id) {
    if (!etat.chrono || etat.chrono.id !== id) etat.chrono = { id, source: etat.filtres.chrono, q: '', elements: null, suite: null, total: 0, charge: 0, plus: false };
    return etat.chrono;
  }
  function parametresChrono(c, avant) {
    const p = new URLSearchParams({ limite: '200' });
    if (c.source !== 'tout') p.set('sources', c.source);
    if (c.q) p.set('q', c.q);
    if (avant) p.set('avant', avant);
    return p;
  }
  async function chargerChrono(c, plus = false) {
    const r = await admin('GET', `/api/admin/socles/${c.id}/chronologie?${parametresChrono(c, plus ? c.suite : null)}`);
    c.elements = plus ? [...c.elements, ...r.elements] : r.elements;
    c.suite = r.suite;
    c.total = r.total;
    c.charge = Date.now();
    c.plus = c.plus || plus;
  }
  function blocChrono(id) {
    const c = etatChrono(id);
    const boite = h('div', { class: 'chrono' },
      h('div', { class: 'barre-graphe' },
        h('div', { class: 'filtres', role: 'group', 'aria-label': 'Sources de la chronologie' },
          Object.entries(SOURCES_CHRONO).map(([k, lib]) => h('button', { type: 'button', 'data-source-chrono': k, 'aria-pressed': String(k === c.source), texte: lib }))),
        h('form', { class: 'dates-graphe', 'data-form': 'chrono-chercher', novalidate: true },
          h('label', { for: 'chrono-q', class: 'sr-only', texte: 'Chercher dans la chronologie' }),
          h('input', { id: 'chrono-q', type: 'search', class: 'champ-filtre', placeholder: 'Chercher : action, cause, compte…', value: c.q || null, autocomplete: 'off' }),
          h('button', { type: 'submit', class: 'btn btn-secondaire btn-petit', texte: 'Chercher' }))),
      h('p', { class: 'discret resume-chrono', role: 'status' }),
      h('div', { class: 'liste-chrono' }, h('p', { class: 'aide', texte: 'Chargement…' })),
      h('div', { class: 'boutons' },
        h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'chrono-plus', hidden: true, texte: 'Plus ancien' }),
        h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'chrono-export', 'data-id': id, texte: 'Exporter la chronologie (NDJSON)' }),
        h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'tout-exporter', 'data-id': id, texte: 'Tout exporter (NDJSON)' })));
    c.boite = boite;
    // Ce qui est déjà lu s'affiche tout de suite (pas de clignotement), puis la
    // première page se relit : un geste fait dans la fiche y apparaît. Des
    // pages plus anciennes ouvertes (« Plus ancien ») restent telles quelles.
    if (c.elements) dessinerChrono(c);
    if (!c.plus) {
      chargerChrono(c).then(() => { if (c.boite === boite) dessinerChrono(c); })
        .catch(() => { if (!c.elements) remplir(boite.querySelector('.liste-chrono'), h('p', { class: 'aide', texte: 'Chronologie indisponible.' })); });
    }
    return boite;
  }
  function dessinerChrono(c) {
    if (!c.boite) return;
    remplir(c.boite.querySelector('.liste-chrono'), c.elements.length ? frise(c.elements, true)
      : h('p', { class: 'aide', texte: c.q ? `Rien ne correspond à « ${c.q} ».` : 'Rien encore pour ce socle.' }));
    remplir(c.boite.querySelector('.resume-chrono'), c.elements.length ? `${nombre(c.elements.length)} ligne(s) sur ${nombre(c.total)}${c.source !== 'tout' ? ` (${SOURCES_CHRONO[c.source].toLowerCase()})` : ''}${c.q ? `, avec « ${c.q} »` : ''}.` : '');
    /** @type {HTMLButtonElement} */ (c.boite.querySelector('[data-action="chrono-plus"]')).hidden = !c.suite;
    for (const b of c.boite.querySelectorAll('[data-source-chrono]')) b.setAttribute('aria-pressed', String(/** @type {HTMLElement} */ (b).dataset.sourceChrono === c.source));
  }
  // Une commande en une phrase : quoi, avec quels paramètres, par qui, et la réponse.
  function texteCommande(d) {
    const params = Object.entries(d.params || {}).map(([k, v]) => `${k} ${v && typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ');
    const reponse = d.sansReponse ? 'sans réponse du socle' : d.ok === false ? `refusée : ${d.erreur || 'refus'}` : 'acceptée';
    return `${d.action}${params ? ` (${params})` : ''} — par ${quiAffiche(d.qui || 'serveur')}${d.signee ? ', signée' : ''} — ${reponse}`;
  }

  // ------------------------------------------------------------------ suivi complet
  // Un prototype (ou un bêta-test) suivi de près : tout ce qu'il échange avec
  // le serveur, en direct et sur la durée — valeurs du moment, courbes,
  // statistiques par jour, bilan chiffré, fil des événements, export JSON.
  const PERIODES_SUIVI = { '15m': ['15 min', 900], '1h': ['1 h', 3600], '6h': ['6 h', 21600], '24h': ['24 h', 86400], '7j': ['7 jours', 604800], '30j': ['30 jours', 2592000] };
  const PERIODES_BILAN = { '24h': '24 h', '7j': '7 jours', '30j': '30 jours', tout: 'Tout' };
  const DIRECT_MAX_S = 3600;        // jusqu'à une heure, la courbe avance avec les relevés reçus
  const FIL_MAX = 300;
  const SUJETS_MESURES = ['suivi', 'zone1/etat', 'zone2/etat', 'sante'];     // périodiques : hors du fil des événements
  const FILTRES_FIL = { evenements: 'Événements', journal: 'Journal', alertes: 'Alertes', commandes: 'Commandes', liaison: 'Liaison', mesures: 'Mesures', tout: 'Tout' };
  const PUISSANCE_TAPIS_W = 20;

  const pourcent = (num, den) => (den > 0 ? `${(100 * (num || 0) / den).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %` : '—');
  const heures = ms => (ms >= 3600000 ? `${(ms / 3600000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} h` : `${Math.round(ms / 60000)} min`);
  const dec = (v, n = 2) => (v === null || v === undefined || !isFinite(Number(v)) ? '—' : Number(v).toLocaleString('fr-FR', { minimumFractionDigits: n, maximumFractionDigits: n }));
  // L'heure d'une entrée du fil ; avec le jour quand elle n'est pas d'aujourd'hui.
  const heure = ms => (new Date(ms).toDateString() === new Date().toDateString()
    ? new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : new Date(ms).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }));
  const vraiDrapeau = v => v === true || v === 1 || v === '1';

  function fermerSuivi() {
    debrancherFlux();
    const sv = etat.suivi;
    sv.id = null; sv.direct = null; sv.serie = null; sv.bilan = null; sv.jours = []; sv.fil = []; sv.socle = null;
    const d = $('#suivi-detail');
    vider(d).hidden = true;
  }

  async function chargerSuivi() {
    const sv = etat.suivi;
    sv.liste = (await admin('GET', '/api/admin/suivi')).socles;
    if (sv.id && !sv.liste.some(x => x.id === sv.id)) fermerSuivi();
    vueSuivi();
    if (sv.id) await chargerDetailSuivi(false);
  }

  function vueSuivi() {
    const sv = etat.suivi;
    remplir($('#corps-suivi'), sv.liste.map(x => h('tr', { 'aria-current': x.id === sv.id ? 'true' : null },
      h('th', { scope: 'row' }, h('button', { type: 'button', class: 'lien id-socle', 'data-suivi': x.id, texte: x.id })),
      h('td', {}, x.arrete ? badge('suivi arrêté', 'neutre') : x.presence === 'en ligne' ? badge('en ligne', 'ok') : x.presence === 'hors ligne' ? badge('hors ligne', 'warn') : badge('pas encore vu', 'neutre')),
      h('td', { class: 'num' }, depuis(x.vu)),
      h('td', {}, x.arrete ? '—' : x.releve ? `toutes les ${x.periode} s` : h('span', { class: 'discret', texte: 'états seulement' })),
      h('td', { class: 'num' }, x.depuis ? [date(x.depuis), h('span', { class: 'discret', texte: x.source === 'socle' ? ' · par le socle' : x.par ? ` · ${quiAffiche(x.par)}` : '' })] : '—'),
      h('td', { class: 'num' }, nombre(x.jours)),
      h('td', { class: 'num' }, octets(x.octets || 0)),
      h('td', {}, x.note || ''))));
    $('#suivi-vide').hidden = sv.liste.length > 0;
  }

  async function ouvrirSuivi(id) {
    const sv = etat.suivi;
    if (sv.id !== id) { fermerSuivi(); sv.id = id; sv.fil = []; sv.charge = 0; }
    vueSuivi();
    await chargerDetailSuivi(true);
    brancherFlux(id);
    const t = $('#sv-titre');
    if (t) { t.setAttribute('tabindex', '-1'); t.focus(); }
  }

  const bornesSerie = () => { const a = Math.floor(Date.now() / 1000); return { de: a - PERIODES_SUIVI[etat.suivi.periode][1], a }; };
  const serieEnDirect = () => PERIODES_SUIVI[etat.suivi.periode][1] <= DIRECT_MAX_S;

  async function chargerSerie() {
    const sv = etat.suivi, id = sv.id;
    const { de, a } = bornesSerie();
    // En direct : au pas du relevé du socle ; sinon le serveur choisit (600 points environ).
    const periode = sv.direct && sv.direct.sante && sv.direct.sante.suivi ? sv.direct.sante.suivi.periode : 0;
    const pas = serieEnDirect() ? `&pas=${Math.max(2, Math.min(60, periode || 5))}` : '';
    const r = await admin('GET', `/api/admin/suivi/${id}/serie?de=${de}&a=${a}${pas}`);
    if (sv.id !== id) return;
    sv.serie = r;
    majCourbe();
  }

  const debutBilan = () => ({ '24h': '-24h', '7j': '-7j', '30j': '-30j', tout: '0' })[etat.suivi.bilanPeriode];

  async function chargerBilan() {
    const sv = etat.suivi, id = sv.id;
    const [b, j] = await Promise.all([admin('GET', `/api/admin/suivi/${id}/bilan?de=${debutBilan()}`), admin('GET', `/api/admin/suivi/${id}/jours?de=${debutBilan()}`)]);
    if (sv.id !== id) return;
    sv.bilan = b; sv.jours = j.jours;
    majBilan();
  }

  async function chargerFil() {
    const sv = etat.suivi, id = sv.id;
    const mesures = sv.filtre === 'mesures' || sv.filtre === 'tout';
    const r = await admin('GET', `/api/admin/suivi/${id}/entrees?${mesures ? 'de=-15m' : `de=-24h&sauf=${encodeURIComponent(SUJETS_MESURES.join(','))}`}&limite=${FIL_MAX}`);
    if (sv.id !== id) return;
    sv.fil = r.entrees.reverse();
    majFil();
  }

  // Tout ce qui se lit du serveur pour le socle ouvert. `complet` : à l'ouverture ;
  // sinon le rafraîchissement périodique (le direct, lui, arrive par le flux).
  async function chargerDetailSuivi(complet) {
    const sv = etat.suivi, id = sv.id;
    const maintenant = Date.now();
    const [direct, socle] = await Promise.all([admin('GET', `/api/admin/suivi/${id}`), complet ? admin('GET', `/api/admin/socles/${id}`).catch(() => null) : sv.socle]);
    if (sv.id !== id) return;
    sv.direct = direct; sv.socle = socle;
    if (complet) squeletteSuivi();
    majTete(); majTuiles(); majJour();
    if (complet || maintenant - sv.charge > 60000) {
      sv.charge = maintenant;
      await Promise.all([complet || !serieEnDirect() ? chargerSerie() : null, chargerBilan(), complet ? chargerFil() : null]);
    }
  }

  // --- le flux : chaque entrée dès que le serveur la garde ---
  function debrancherFlux() {
    const sv = etat.suivi;
    if (sv.flux) sv.flux.abort();
    sv.flux = null; sv.branche = false;
  }

  async function brancherFlux(id) {
    debrancherFlux();
    const sv = etat.suivi, controle = new AbortController();
    sv.flux = controle;
    let essais = 0;
    const actif = () => !!etat.session && sv.id === id && sv.flux === controle && etat.onglet === 'suivi';
    while (actif()) {
      try {
        const r = await fetch(`/api/admin/suivi/${id}/flux`, { headers: { Authorization: `Bearer ${etat.session.jeton}` }, cache: 'no-store', signal: controle.signal });
        if (!r.ok || !r.body) throw new ErreurApi(`flux refusé (${r.status})`, r.status);
        sv.branche = true; essais = 0; majTete();
        const lecteur = r.body.getReader(), decodeur = new TextDecoder();
        let tampon = '';
        for (;;) {
          const { value, done } = await lecteur.read();
          if (done) break;
          tampon += decodeur.decode(value, { stream: true });
          let i = tampon.indexOf('\n\n');
          while (i >= 0) {
            surBlocFlux(tampon.slice(0, i));
            tampon = tampon.slice(i + 2);
            i = tampon.indexOf('\n\n');
          }
        }
      } catch (e) { /* coupure, ou débranché exprès : la boucle tranche */ }
      if (!actif()) return;
      sv.branche = false; majTete();
      essais++;
      await new Promise(res => setTimeout(res, Math.min(30000, 1000 * 2 ** Math.min(essais, 5))));
    }
  }

  function surBlocFlux(bloc) {
    let evenement = 'message', donnees = '';
    for (const l of bloc.split('\n')) {
      if (l.startsWith('event:')) evenement = l.slice(6).trim();
      else if (l.startsWith('data:')) donnees += l.slice(5).trim();
    }
    if (!donnees) return;
    let d;
    try { d = JSON.parse(donnees); } catch (e) { return; }
    if (evenement === 'direct') { etat.suivi.direct = d; demanderRendu('tuiles'); demanderRendu('tete'); return; }
    surEntreeSuivi(d);
  }

  // Une entrée du flux : les valeurs du moment, la courbe en direct, le fil.
  function surEntreeSuivi(e) {
    const sv = etat.suivi, d = sv.direct;
    if (!d) return;
    const v = e.v;
    if (e.type === 'socle') {
      d.vu = e.t;
      if (e.sujet === 'statut') { d.statut = v; if (v === 'en ligne' || v === 'hors ligne') d.presence = v; }
      else {
        d.presence = 'en ligne';
        if (e.sujet === 'sante' && v && typeof v === 'object') d.sante = v;
        else if (e.sujet === 'suivi' && v && typeof v === 'object') d.releve = v;
        else {
          const m = /^zone(\d+)\/etat$/.exec(e.sujet);
          if (m && v && typeof v === 'object') { d.etats = d.etats || []; d.etats[+m[1] - 1] = v; }
        }
      }
      const p = pointDe(e);
      if (p && sv.serie && serieEnDirect()) {
        sv.serie.points.push(p);
        const limite = Math.floor(Date.now() / 1000) - PERIODES_SUIVI[sv.periode][1];
        while (sv.serie.points.length && sv.serie.points[0][0] < limite) sv.serie.points.shift();
        demanderRendu('courbe');
      }
      demanderRendu('tuiles');
    } else if (e.type === 'serveur') {
      if (e.evenement === 'connexion') d.presence = 'en ligne';
      else if (e.evenement === 'deconnexion') d.presence = 'hors ligne';
    }
    demanderRendu('tete');
    if (sv.pause) return;
    sv.fil.unshift(e);
    if (sv.fil.length > FIL_MAX * 2) sv.fil.length = FIL_MAX * 2;
    if (dansFiltre(e)) demanderRendu('fil');
  }

  // Un point de courbe tiré d'une entrée (les colonnes de la série du serveur).
  function pointDe(e) {
    const v = e.v, t = Math.round(e.t / 1000), nul = x => (typeof x === 'number' && isFinite(x) ? x : null);
    if (!v || typeof v !== 'object') return null;
    if (e.sujet === 'suivi' && Array.isArray(v.zones)) {
      const z = i => (v.zones[i] ? [nul(v.zones[i].temp), nul(v.zones[i].consigne), vraiDrapeau(v.zones[i].chauffe) ? 100 : 0, nul(v.zones[i].demande)] : [null, null, null, null]);
      return [t, ...z(0), ...z(1), v.rssi < 0 ? v.rssi : null, nul(v.heap)];
    }
    if (e.sujet === 'sante') return [t, null, null, null, null, null, null, null, null, v.rssi < 0 ? v.rssi : null, nul(v.heap)];
    const m = /^zone([12])\/etat$/.exec(e.sujet);
    if (!m) return null;
    const sansMesure = vraiDrapeau(v.defaut) && Number(v.temp) === 0;
    const z = [sansMesure ? null : nul(Number(v.temp)), nul(Number(v.consigne)), vraiDrapeau(v.chauffe) ? 100 : 0, nul(Number(v.demande))];
    return m[1] === '1' ? [t, ...z, null, null, null, null, null, null] : [t, null, null, null, null, ...z, null, null];
  }

  // Les rendus se regroupent : au plus un par image, la courbe au plus une fois par seconde.
  const aRendre = new Set();
  let renduPrevu = false, derniereCourbe = 0;
  function demanderRendu(quoi) {
    aRendre.add(quoi);
    if (renduPrevu) return;
    renduPrevu = true;
    requestAnimationFrame(() => {
      renduPrevu = false;
      const lot = [...aRendre];
      aRendre.clear();
      for (const q of lot) {
        if (q === 'courbe') {
          if (Date.now() - derniereCourbe < 1000) { setTimeout(() => demanderRendu('courbe'), 1000); continue; }
          derniereCourbe = Date.now();
        }
        ({ tete: majTete, tuiles: majTuiles, courbe: majCourbe, fil: majFil })[q]();
      }
    });
  }

  // Un tableau large défile dans son cadre : le cadre se nomme et se prend au clavier.
  const defilant = (nom, ...contenu) => h('div', { class: 'table-defile', tabindex: '0', role: 'region', 'aria-label': nom }, ...contenu);

  // --- la page du socle suivi ---
  const puces = (attribut, nom, choix, courant) => h('div', { class: 'filtres', role: 'group', 'aria-label': nom },
    Object.entries(choix).map(([k, libelle]) => h('button', { type: 'button', [`data-${attribut}`]: k, 'aria-pressed': String(k === courant), texte: Array.isArray(libelle) ? libelle[0] : libelle })));

  function squeletteSuivi() {
    const sv = etat.suivi, d = $('#suivi-detail');
    remplir(d,
      h('div', { class: 'barre' },
        h('h3', { id: 'sv-titre' }, 'Suivi de ', h('span', { class: 'id-socle', texte: sv.id })),
        h('span', { id: 'sv-tete', class: 'badges', role: 'status' }),
        h('button', { type: 'button', class: 'btn btn-fantome btn-petit', 'data-action': 'suivi-fermer', texte: 'Fermer' })),
      h('p', { id: 'sv-conseil', class: 'aide' }),
      h('section', { class: 'carte', 'aria-labelledby': 'sv-t-direct' },
        h('h4', { id: 'sv-t-direct', texte: 'En ce moment' }),
        h('div', { id: 'sv-zones', class: 'zones-suivi' }),
        h('div', { id: 'sv-systeme', class: 'stat' })),
      h('section', { class: 'carte', 'aria-labelledby': 'sv-t-courbe' },
        h('div', { class: 'barre' }, h('h4', { id: 'sv-t-courbe', texte: 'Courbes' }), puces('periode-suivi', 'Période des courbes', PERIODES_SUIVI, sv.periode)),
        h('div', { id: 'sv-courbe', tabindex: '0', role: 'region', 'aria-label': 'Courbes des températures. Flèches gauche et droite : lire les relevés un à un.' }),
        h('p', { class: 'legende-suivi' },
          h('span', { class: 'l-z1', texte: 'zone 1' }), h('span', { class: 'l-c1', texte: 'sa consigne' }),
          h('span', { class: 'l-z2', texte: 'zone 2' }), h('span', { class: 'l-c2', texte: 'sa consigne' }),
          h('span', { class: 'l-h', texte: 'rubans : tapis alimenté' })),
        h('div', { id: 'sv-mini', class: 'mini-courbes' })),
      h('section', { class: 'carte', 'aria-labelledby': 'sv-t-jour' },
        h('h4', { id: 'sv-t-jour', texte: 'Aujourd\'hui' }),
        h('div', { id: 'sv-jour' })),
      h('section', { class: 'carte', 'aria-labelledby': 'sv-t-bilan' },
        h('div', { class: 'barre' }, h('h4', { id: 'sv-t-bilan', texte: 'Bilan' }), puces('bilan-suivi', 'Période du bilan', PERIODES_BILAN, sv.bilanPeriode)),
        h('div', { id: 'sv-bilan' })),
      h('section', { class: 'carte', 'aria-labelledby': 'sv-t-fil' },
        h('div', { class: 'barre' }, h('h4', { id: 'sv-t-fil', texte: 'Fil' }), puces('fil-suivi', 'Filtrer le fil', FILTRES_FIL, sv.filtre),
          h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'suivi-pause', 'aria-pressed': String(sv.pause), texte: sv.pause ? 'Reprendre' : 'Figer' })),
        h('ol', { id: 'sv-fil', class: 'fil-suivi' }),
        h('p', { id: 'sv-fil-vide', class: 'aide vide', hidden: true, texte: 'Rien dans ce filtre pour l\'instant.' })),
      h('section', { class: 'carte', 'aria-labelledby': 'sv-t-export' },
        h('h4', { id: 'sv-t-export', texte: 'Tout récupérer en JSON' }),
        h('p', { class: 'aide', id: 'sv-export-aide', texte: 'Chaque message gardé, dans l\'ordre, avec les statistiques par jour et le bilan de la période. Sans secret : codes, signatures, mots de passe et adresses d\'alerte sont masqués à l\'enregistrement. Un mois de relevés toutes les 5 secondes pèse environ 200 Mo.' }),
        h('div', { class: 'ligne-export' },
          h('label', { for: 'sv-ex-periode', texte: 'Période' }),
          h('select', { id: 'sv-ex-periode' }, [['0', 'Tout'], ['-30j', '30 jours'], ['-7j', '7 jours'], ['-24h', '24 heures'], ['-1h', '1 heure']].map(([val, t]) => h('option', { value: val, texte: t }))),
          h('label', { for: 'sv-ex-format', texte: 'Format' }),
          h('select', { id: 'sv-ex-format' }, h('option', { value: 'json', texte: 'JSON (un document)' }), h('option', { value: 'ndjson', texte: 'NDJSON (une entrée par ligne)' })),
          h('label', { class: 'case' }, h('input', { type: 'checkbox', id: 'sv-ex-leger' }), ' sans les relevés rapprochés (plus léger)')),
        h('div', { class: 'boutons' },
          h('button', { type: 'button', class: 'btn btn-petit', 'data-action': 'suivi-exporter', texte: 'Télécharger' }),
          h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'suivi-bilan-json', texte: 'Le bilan seul (JSON)' }),
          h('button', { type: 'button', class: 'btn btn-fantome btn-petit', 'data-action': 'imprimer-suivi', texte: 'Imprimer le suivi (ou PDF)' }))),
      h('section', { class: 'carte', 'aria-labelledby': 'sv-t-gestion' },
        h('h4', { id: 'sv-t-gestion', texte: 'Ce suivi' }),
        h('div', { id: 'sv-gestion' })));
    d.hidden = false;
  }

  function majTete() {
    const sv = etat.suivi, d = sv.direct, el = $('#sv-tete');
    if (!el || !d) return;
    remplir(el,
      d.arrete ? badge('suivi arrêté', 'neutre') : d.presence === 'en ligne' ? badge('en ligne', 'ok') : d.presence === 'hors ligne' ? badge('hors ligne', 'warn') : badge('pas encore vu', 'neutre'),
      d.arrete ? null : sv.branche ? badge('direct', 'ok') : badge('direct coupé, reprise…', 'warn'),
      d.vu ? h('span', { class: 'discret', texte: `dernier message ${depuis(new Date(d.vu).toISOString())}` }) : null);
    // Sans relevé rapproché, seuls les états (un par minute au moins) arrivent : le dire, et comment l'obtenir.
    const releve = d.sante && d.sante.suivi && d.sante.suivi.periode;
    const acces = sv.socle && sv.socle.acces && sv.socle.acces.actif;
    const conseil = $('#sv-conseil');
    if (d.arrete) remplir(conseil, 'Ce suivi est arrêté : plus rien n\'est gardé, ce qui l\'a été reste lisible et exportable.');
    else if (releve) {
      remplir(conseil, `Le socle envoie un relevé complet toutes les ${d.sante.suivi.periode} s`,
        d.sante.suivi.jusqua ? `, jusqu'au ${date(new Date(d.sante.suivi.jusqua * 1000).toISOString())}.` : '.');
    } else {
      remplir(conseil, 'Le socle n\'envoie pas de relevé rapproché : seuls ses états (un par minute au moins), sa santé et ses échanges sont gardés. Pour un relevé toutes les 5 secondes et son journal en direct : page Atelier, application du propriétaire (réglages du socle, « Suivi rapproché »), ou ',
        h('code', { texte: 'suivi 5 35' }), ' sur sa console série. ',
        acces ? h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'suivi-rapproche', 'data-id': sv.id, texte: 'L\'activer maintenant (accès support ouvert)' }) : null);
    }
    remplir($('#sv-gestion'),
      h('p', { class: 'aide' }, d.arrete ? 'Arrêté.' : `Lancé le ${date(d.depuis)} ${d.source === 'socle' ? 'par le socle lui-même (suivi rapproché activé)' : d.par ? `par ${quiAffiche(d.par)}` : ''}${d.note ? ` — ${d.note}` : ''}.`),
      h('div', { class: 'boutons' },
        h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'suivi-fiche', 'data-id': sv.id, texte: 'Fiche du socle' }),
        d.arrete ? h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'suivi-reprendre', 'data-id': sv.id, texte: 'Reprendre le suivi' })
          : h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'suivi-arreter', 'data-id': sv.id, texte: 'Arrêter le suivi' }),
        estSupport() ? null : h('button', { type: 'button', class: 'btn btn-danger btn-petit', 'data-action': 'suivi-effacer', 'data-id': sv.id, texte: 'Effacer ce qui a été gardé' })));
  }

  // Les valeurs du moment : le relevé rapproché quand il y en a un, sinon l'état des zones.
  function majTuiles() {
    const sv = etat.suivi, d = sv.direct, zones = $('#sv-zones');
    if (!zones || !d) return;
    const rel = d.releve || null, sa = d.sante || {};
    const zone = i => {
      const r = rel && rel.zones && rel.zones[i], e = (d.etats || [])[i];
      if (!r && !e) return null;
      const temp = r ? r.temp : (vraiDrapeau(e.defaut) && Number(e.temp) === 0 ? null : Number(e.temp));
      const consigne = r ? r.consigne : Number(e.consigne);
      const defaut = r ? r.defaut : (vraiDrapeau(e.defaut) ? (e.defaut_libelle || 'défaut') : '');
      const chauffe = r ? vraiDrapeau(r.chauffe) : vraiDrapeau(e.chauffe);
      const ecart = temp !== null && temp !== undefined && isFinite(consigne) ? temp - consigne : null;
      return h('div', { class: `zone-suivi z${i + 1}` },
        h('h5', {}, (e && e.nom) || `Zone ${i + 1}`, ' ', defaut ? badge(defaut, 'ko') : chauffe ? badge('chauffe', 'warn') : badge('au repos', 'neutre'),
          e && vraiDrapeau(e.derive) ? badge('dérive', 'warn') : null, e && vraiDrapeau(e.trop_chaud) ? badge('trop chaud', 'ko') : null),
        h('p', { class: 'valeur-zone' }, h('b', { texte: temp === null || temp === undefined ? '—' : `${dec(temp)} °C` }),
          h('span', { texte: ` pour ${dec(consigne)} °C` }), ecart === null ? null : h('span', { class: Math.abs(ecart) > 1 ? 'ko' : 'discret', texte: ` (${ecart >= 0 ? '+' : '−'}${dec(Math.abs(ecart))})` })),
        stat([
          ['demande', (r ? r.demande : e.demande) !== undefined ? `${r ? r.demande : e.demande} %` : '—'],
          ['charge (temps alimenté)', (r ? r.charge : e.charge) !== undefined ? `${r ? r.charge : e.charge} %` : '—'],
          r ? ['mesure brute', `${dec(r.brute)} °C`] : null,
          r ? ['intégrale', dec(r.integrale, 3)] : null,
          r ? ['biais appris', dec(r.biais, 3)] : null,
          e && e.jour !== undefined ? ['jour / nuit', `${dec(e.jour, 1)} / ${dec(e.nuit, 1)} °C`] : null
        ]));
    };
    remplir(zones, [0, 1].map(zone).filter(Boolean));
    if (!zones.firstChild) zones.append(h('p', { class: 'aide', texte: 'Aucune mesure reçue depuis le démarrage du serveur.' }));
    const cpt = sa.cpt || {};
    remplir($('#sv-systeme'), [
      ['signal Wi-Fi', (rel && rel.rssi < 0 ? rel.rssi : sa.rssi) !== undefined ? `${rel && rel.rssi < 0 ? rel.rssi : sa.rssi} dBm` : '—'],
      ['mémoire libre', (rel ? rel.heap : sa.heap) ? `${Math.round((rel ? rel.heap : sa.heap) / 1024)} Ko` : '—'],
      ['plus grand bloc', (rel ? rel.blocMax : sa.blocMax) ? `${Math.round((rel ? rel.blocMax : sa.blocMax) / 1024)} Ko` : '—'],
      ['mémoire au plus bas', sa.heapMin ? `${Math.round(sa.heapMin / 1024)} Ko` : '—'],
      ['plus long tour de boucle', rel && rel.boucleMs !== undefined ? `${rel.boucleMs} ms` : cpt.boucleMaxMs !== undefined ? `${cpt.boucleMaxMs} ms` : '—'],
      rel && rel.courantA !== undefined ? ['courant · tension', `${dec(rel.courantA)} A · ${dec(rel.tensionV, 1)} V`] : null,
      ['en marche depuis', duree(rel ? rel.up : sa.uptime)],
      ['firmware', sa.version ? `${sa.version}${sa.proto ? ` · p${sa.proto}` : ''}` : '—'],
      ['dernier redémarrage', sa.reset || '—'],
      ['reconnexions Wi-Fi · MQTT', cpt.wifiReco !== undefined ? `${cpt.wifiReco} · ${cpt.mqttReco}` : '—'],
      ['lectures de sonde invalides', Array.isArray(cpt.sondes) ? cpt.sondes.join(' · ') : '—'],
      sa.plantage ? ['plantage relevé', String(sa.plantage).slice(0, 60)] : null
    ].filter(Boolean).map(([l, val]) => h('div', {}, h('b', { texte: val }), h('span', { texte: l }))));
  }

  const etiquetteTemps = (tS, etendueS) => (etendueS <= 2 * 86400
    ? new Date(tS * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : new Date(tS * 1000).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) + (etendueS <= 8 * 86400 ? ` ${new Date(tS * 1000).getHours()} h` : ''));

  // Températures et consignes des deux zones, et sous la courbe un ruban par
  // zone là où son tapis était alimenté. Une ligne se coupe là où le socle s'est tu.
  function courbeSuivi(serie, deS, aS) {
    const L = 960, H = 300, mg = 40, md = 8, mh = 10, mb = 48;
    const svg = s('svg', { class: 'courbe-suivi', viewBox: `0 0 ${L} ${H}`, role: 'img' });
    const pts = serie ? serie.points : [];
    const valeurs = pts.flatMap(p => [p[1], p[2], p[5], p[6]]).filter(val => val !== null && val !== undefined);
    if (pts.length < 2 || !valeurs.length) {
      svg.setAttribute('aria-label', 'Pas encore de mesures sur cette période');
      svg.append(s('text', { class: 'axe', x: L / 2, y: H / 2, 'text-anchor': 'middle' }, 'Pas encore de mesures sur cette période'));
      return svg;
    }
    const min = Math.floor(Math.min(...valeurs) - 0.5);
    let max = Math.ceil(Math.max(...valeurs) + 0.5);
    if (max - min < 2) max = min + 2;
    const x = t => mg + (L - mg - md) * (t - deS) / Math.max(1, aS - deS);
    const y = val => mh + (H - mh - mb) * (max - val) / (max - min);
    const pasY = max - min <= 6 ? 1 : max - min <= 14 ? 2 : 5;
    for (let val = Math.ceil(min / pasY) * pasY; val <= max; val += pasY) {
      svg.append(s('line', { class: 'grille', x1: mg, x2: L - md, y1: y(val).toFixed(1), y2: y(val).toFixed(1) }),
        s('text', { class: 'axe', x: mg - 6, y: (y(val) + 4).toFixed(1), 'text-anchor': 'end' }, `${val}°`));
    }
    for (let i = 0; i <= 6; i++) {
      const t = deS + (aS - deS) * i / 6;
      svg.append(s('text', { class: 'axe', x: x(t).toFixed(1), y: H - 6, 'text-anchor': i === 0 ? 'start' : i === 6 ? 'end' : 'middle' }, etiquetteTemps(t, aS - deS)));
    }
    const trou = Math.max(180, 3 * (serie.pasS || 60));
    const ligne = (col, cls) => {
      let segment = [], precedent = null;
      const finir = () => { if (segment.length > 1) svg.append(s('polyline', { class: cls, points: segment.join(' ') })); segment = []; };
      for (const p of pts) {
        const val = p[col];
        if (val === null || val === undefined || p[0] < deS) continue;
        if (precedent !== null && p[0] - precedent > trou) finir();
        segment.push(`${x(p[0]).toFixed(1)},${y(val).toFixed(1)}`);
        precedent = p[0];
      }
      finir();
    };
    ligne(2, 'c1'); ligne(6, 'c2'); ligne(1, 'z1'); ligne(5, 'z2');
    // Rubans de chauffe : les points voisins de même valeur font un seul rectangle.
    const ruban = (col, cls, yy) => {
      const mesures = pts.filter(p => p[col] !== null && p[col] !== undefined && p[0] >= deS);
      let i = 0;
      while (i < mesures.length) {
        const val = mesures[i][col];
        let j = i;
        while (j + 1 < mesures.length && mesures[j + 1][col] === val && mesures[j + 1][0] - mesures[j][0] <= trou) j++;
        const fin = j + 1 < mesures.length && mesures[j + 1][0] - mesures[j][0] <= trou ? mesures[j + 1][0] : mesures[j][0] + (serie.pasS || 5);
        if (val > 0) svg.append(s('rect', { class: cls, x: x(mesures[i][0]).toFixed(1), y: yy, width: Math.max(1, x(Math.min(fin, aS)) - x(mesures[i][0])).toFixed(1), height: 6, opacity: (0.3 + 0.7 * val / 100).toFixed(2) }));
        i = j + 1;
      }
    };
    ruban(3, 'h1', H - mb + 8); ruban(7, 'h2', H - mb + 17);
    const derniere = col => { for (let i = pts.length - 1; i >= 0; i--) if (pts[i][col] !== null && pts[i][col] !== undefined) return pts[i][col]; return null; };
    svg.setAttribute('aria-label', `Températures de ${dec(Math.min(...valeurs), 1)} à ${dec(Math.max(...valeurs), 1)} °C sur la période ; dernières mesures : zone 1 ${dec(derniere(1), 1)} °C pour ${dec(derniere(2), 1)}, zone 2 ${dec(derniere(5), 1)} °C pour ${dec(derniere(6), 1)}.`);
    return svg;
  }

  // Une petite courbe d'une seule grandeur (signal, mémoire), avec ses bornes.
  function miniCourbe(serie, col, libelle, format, deS, aS) {
    const L = 460, H = 56, m = 3;
    const pts = (serie ? serie.points : []).filter(p => p[col] !== null && p[col] !== undefined && p[0] >= deS);
    const svg = s('svg', { class: 'mini-courbe', viewBox: `0 0 ${L} ${H}`, preserveAspectRatio: 'none', role: 'img' });
    const bloc = h('div', {}, h('p', { class: 'discret' }, libelle), svg);
    if (pts.length < 2) { svg.setAttribute('aria-label', `${libelle} : pas encore de mesures`); return bloc; }
    const vals = pts.map(p => p[col]);
    let min = Math.min(...vals), max = Math.max(...vals);
    if (max === min) { min -= 1; max += 1; }
    const x = t => m + (L - 2 * m) * (t - deS) / Math.max(1, aS - deS);
    const y = val => m + (H - 2 * m) * (max - val) / (max - min);
    svg.append(s('polyline', { class: 'trait', points: pts.map(p => `${x(p[0]).toFixed(1)},${y(p[col]).toFixed(1)}`).join(' ') }));
    svg.setAttribute('aria-label', `${libelle} : de ${format(Math.min(...vals))} à ${format(Math.max(...vals))}`);
    bloc.firstChild.append(` — de ${format(Math.min(...vals))} à ${format(Math.max(...vals))}, à l'instant ${format(vals[vals.length - 1])}`);
    return bloc;
  }

  function majCourbe() {
    const sv = etat.suivi, el = $('#sv-courbe');
    if (!el) return;
    const { de, a } = bornesSerie();
    remplir(el, courbeSuivi(sv.serie, de, a));
    // Survol : l'heure et les valeurs exactes du relevé le plus proche.
    const L = 960, mg = 40, md = 8, avant = el._survol;
    el._survol = {
      points: ((sv.serie && sv.serie.points) || []).filter(p => p[0] >= de), de, a, L, mg, md, haut: 10, bas: 252,
      x: t => mg + (L - mg - md) * (t - de) / Math.max(1, a - de), cle: avant ? avant.cle : null, clavier: avant ? avant.clavier : false,
      contenu: p => [[1, 1, 2, 4, 3], [2, 5, 6, 8, 7]].map(([n, t, c, d, ch]) => h('div', {}, h('b', { texte: `Zone ${n} ` }),
        `${degres(p[t])} pour ${degres(p[c])}`, definie(p[d]) ? ` · demande ${Math.round(p[d])} %` : '', definie(p[ch]) ? ` · chauffe ${Math.round(p[ch])} %` : ''))
        .concat(definie(p[9]) || definie(p[10]) ? [h('div', { class: 'discret', texte: [definie(p[9]) ? `signal ${Math.round(p[9])} dBm` : '', definie(p[10]) ? `mémoire ${Math.round(p[10] / 1024)} Ko` : ''].filter(Boolean).join(' · ') })] : [])
    };
    brancherSurvol(el);
    majSurvol(el);
    remplir($('#sv-mini'),
      miniCourbe(sv.serie, 9, 'Signal Wi-Fi', val => `${Math.round(val)} dBm`, de, a),
      miniCourbe(sv.serie, 10, 'Mémoire libre', val => `${Math.round(val / 1024)} Ko`, de, a));
  }

  // Le compte du jour (UTC), tel que le serveur le tient.
  function majJour() {
    const sv = etat.suivi, el = $('#sv-jour'), r = sv.direct && sv.direct.aujourdhui;
    if (!el) return;
    if (!r) { remplir(el, h('p', { class: 'aide', texte: 'Rien reçu aujourd\'hui.' })); return; }
    const moyenne = st => st.somme / st.n;
    const messages = Object.values(r.messages || {}).reduce((x, n) => x + n, 0);
    const presence = (r.enLigneMs || 0) + (r.horsLigneMs || 0);
    remplir(el,
      defilant('Tenue de la consigne aujourd\'hui', h('table', { class: 'table-console' },
        h('caption', { class: 'sr-only', texte: 'Tenue de la consigne aujourd\'hui, par zone' }),
        h('thead', {}, h('tr', {}, ['Zone', 'Mini', 'Moyenne', 'Maxi', 'À ±0,5 °C', 'À ±1 °C', 'Dépassement', 'Manque', 'Pièce plus chaude', 'Tapis à fond', 'En chauffe', 'Énergie', 'Défauts'].map(t => h('th', { scope: 'col', texte: t })))),
        h('tbody', {}, (r.zones || []).map((z, i) => h('tr', {},
          h('th', { scope: 'row', texte: `Zone ${i + 1}` }),
          h('td', { class: 'num' }, z.temp && z.temp.n ? `${dec(z.temp.min, 1)}°` : '—'),
          h('td', { class: 'num' }, z.temp && z.temp.n ? `${dec(moyenne(z.temp), 1)}°` : '—'),
          h('td', { class: 'num' }, z.temp && z.temp.n ? `${dec(z.temp.max, 1)}°` : '—'),
          h('td', { class: 'num' }, pourcent(z.bande05Ms, z.stableMs)),
          h('td', { class: 'num' }, pourcent(z.bande1Ms, z.stableMs)),
          h('td', { class: 'num' }, z.depassementMax === null || z.depassementMax === undefined ? '—' : `+${dec(z.depassementMax)}°`),
          h('td', { class: 'num' }, z.manqueMax === null || z.manqueMax === undefined ? '—' : `−${dec(z.manqueMax)}°`),
          h('td', { class: 'num' }, z.ambianteMs ? `${heures(z.ambianteMs)} (+${dec(z.ambianteMax)}°)` : '—'),
          h('td', { class: 'num' }, z.puissanceMs ? `${heures(z.puissanceMs)} (−${dec(z.puissanceMax)}°)` : '—'),
          h('td', { class: 'num' }, `${heures(z.chauffeMs || 0)} (${pourcent(z.chauffeMs, z.dureeMs)})`),
          h('td', { class: 'num' }, `${Math.round((z.chauffeMs || 0) / 3600000 * PUISSANCE_TAPIS_W)} Wh`),
          h('td', { class: 'num' }, (z.defauts || []).length ? badge(String(z.defauts.length), 'ko') : '0')))))),
      stat([
        ['en ligne', presence ? `${heures(r.enLigneMs || 0)} (${pourcent(r.enLigneMs, presence)})` : '—'],
        ['déconnexions', nombre(r.deconnexions)],
        ['redémarrages', nombre((r.redemarrages || []).length)],
        ['reconnexions Wi-Fi · MQTT', `${nombre(r.compteurs.wifiReco)} · ${nombre(r.compteurs.mqttReco)}`],
        ['lectures invalides', (r.compteurs.lecturesInvalides || []).join(' · ')],
        ['plus long tour de boucle', r.boucleMaxMs === null || r.boucleMaxMs === undefined ? '—' : `${r.boucleMaxMs} ms`],
        ['mémoire au plus bas', r.heapMin ? `${Math.round(r.heapMin / 1024)} Ko` : '—'],
        ['alertes du socle', nombre((r.alertes || []).length)],
        ['commandes reçues', `${nombre(r.commandes.total)}${r.commandes.refusees ? ` (${r.commandes.refusees} refusée${r.commandes.refusees > 1 ? 's' : ''})` : ''}`],
        ['messages gardés', `${nombre(messages)} · ${octets(r.octets || 0)}`]
      ]),
      h('p', { class: 'aide', texte: 'Le jour va de minuit à minuit en temps universel. La tenue se mesure hors des transitions (mise en route, changement de consigne, retour après une absence ou un défaut), et hors du temps où la zone est plus chaude que sa consigne sans que son tapis ait chauffé : la pièce, le soleil.' }));
  }

  function majBilan() {
    const sv = etat.suivi, el = $('#sv-bilan'), b = sv.bilan;
    if (!el) return;
    if (!b) { vider(el); return; }
    const ton = { bon: 'ok', 'à revoir': 'ko', incomplet: 'warn', 'aucune donnée': 'neutre' }[b.verdict] || 'neutre';
    const instant = t => date(new Date(t).toISOString());
    // Les 100 plus récents de chaque liste, et combien il y en a en tout (le serveur peut en avoir gardé moins qu'il n'en a vu).
    const liste = (titre_, elements, rendre, total = elements && elements.length) => {
      if (!elements || !elements.length) return null;
      const montres = Math.min(elements.length, 100);
      return h('details', {}, h('summary', { texte: `${titre_} (${nombre(total)}${total > montres ? ` — les ${nombre(montres)} plus récents ci-dessous` : ''})` }),
        h('ul', { class: 'liste-simple' }, elements.slice(-100).reverse().map(x => h('li', {}, rendre(x)))));
    };
    remplir(el,
      h('p', {}, badge(`Verdict : ${b.verdict}`, ton), ' ',
        h('span', { class: 'discret', texte: b.jours ? `${b.jours} jour${b.jours > 1 ? 's' : ''} de données, du ${b.de} au ${b.a}${b.echecs ? ` · ${b.echecs} contrôle${b.echecs > 1 ? 's' : ''} hors seuil` : ''}` : 'rien sur cette période' })),
      b.jours ? defilant('Contrôles du bilan', h('table', { class: 'table-console bilan-suivi' },
        h('caption', { class: 'sr-only', texte: 'Contrôles du bilan' }),
        h('thead', {}, h('tr', {}, ['Contrôle', 'Mesuré', 'Attendu', 'Verdict', 'Détail'].map(t => h('th', { scope: 'col', texte: t })))),
        h('tbody', {}, b.controles.map(c => h('tr', { 'data-verdict': c.ok === true ? 'ok' : c.ok === false ? 'ko' : 'info' },
          h('th', { scope: 'row', texte: c.libelle }),
          h('td', { class: 'num' }, c.valeur === null || c.valeur === undefined ? '—' : `${Number(c.valeur).toLocaleString('fr-FR')}${c.unite ? ` ${c.unite}` : ''}`),
          h('td', { class: 'num' }, c.seuil === '—' ? h('span', { class: 'discret', texte: 'pour information' }) : c.seuil),
          h('td', {}, c.ok === true ? badge('bon', 'ok') : c.ok === false ? badge('hors seuil', 'ko') : c.seuil === '—' ? '' : badge('pas assez de données', 'warn')),
          h('td', { class: 'discret' }, c.detail || '')))))) : null,
      liste('Redémarrages', b.redemarrages, x => [h('span', { texte: `${instant(x.t)} — ${x.raison || 'raison inconnue'}${x.version ? ` · ${x.version}` : ''}` }), h('span', { texte: `après ${duree(x.marcheS)}` })]),
      liste('Défauts de zone', (b.zones || []).flatMap(z => z.defauts.map(dz => ({ ...dz, zone: z.zone }))).sort((x, y) => x.t - y.t),
        x => [h('span', { texte: `${instant(x.t)} — zone ${x.zone} : ${x.libelle}` }), h('span', { texte: x.fin ? `${duree((x.fin - x.t) / 1000)}` : 'en cours' })]),
      liste('Alertes du socle', b.alertes, x => [h('span', { texte: `${instant(x.t)} — ${x.texte || x.genre}` }), h('span', { texte: x.zone ? `zone ${x.zone}` : '' })], b.alertesTotal),
      liste('Mises à jour', b.maj, x => [h('span', { texte: `${instant(x.t)} — ${x.etape}${x.version ? ` · ${x.version}` : ''}` }), h('span', { texte: x.detail || '' })]),
      sv.jours.length ? h('details', { open: sv.jours.length <= 10 }, h('summary', { texte: `Jour par jour (${sv.jours.length})` }),
        defilant('Statistiques par jour', h('table', { class: 'table-console' },
          h('caption', { class: 'sr-only', texte: 'Statistiques par jour' }),
          h('thead', {}, h('tr', {}, ['Jour', 'Zone 1 à ±0,5 °C', 'Zone 2 à ±0,5 °C', 'Chauffe z1', 'Chauffe z2', 'En ligne', 'Redém.', 'Défauts', 'Alertes', 'Messages'].map(t => h('th', { scope: 'col', texte: t })))),
          h('tbody', {}, [...sv.jours].reverse().map(j => {
            const presence = (j.enLigneMs || 0) + (j.horsLigneMs || 0), z = j.zones || [];
            const defauts = z.reduce((n, zz) => n + (zz.defauts || []).length, 0);
            return h('tr', {},
              h('th', { scope: 'row', class: 'num', texte: j.jour }),
              h('td', { class: 'num' }, z[0] ? pourcent(z[0].bande05Ms, z[0].stableMs) : '—'),
              h('td', { class: 'num' }, z[1] ? pourcent(z[1].bande05Ms, z[1].stableMs) : '—'),
              h('td', { class: 'num' }, z[0] ? pourcent(z[0].chauffeMs, z[0].dureeMs) : '—'),
              h('td', { class: 'num' }, z[1] ? pourcent(z[1].chauffeMs, z[1].dureeMs) : '—'),
              h('td', { class: 'num' }, pourcent(j.enLigneMs, presence)),
              h('td', { class: 'num' }, (j.redemarrages || []).length ? badge(String(j.redemarrages.length), 'warn') : '0'),
              h('td', { class: 'num' }, defauts ? badge(String(defauts), 'ko') : '0'),
              h('td', { class: 'num' }, nombre((j.alertes || []).length)),
              h('td', { class: 'num' }, nombre(Object.values(j.messages || {}).reduce((x, n) => x + n, 0))));
          }))))) : null);
  }

  // --- le fil ---
  function genreEntree(e) {
    if (e.type === 'commande') return 'commandes';
    if (e.type === 'serveur') return 'liaison';
    if (e.sujet === 'journal') return 'journal';
    if (e.sujet === 'alerte') return 'alertes';
    if (e.sujet === 'reponse') return 'commandes';
    if (SUJETS_MESURES.includes(e.sujet)) return 'mesures';
    return 'liaison';                // statut, mise à jour, rapport…
  }
  function dansFiltre(e) {
    const f = etat.suivi.filtre, g = genreEntree(e);
    return f === 'tout' || (f === 'evenements' ? g !== 'mesures' : f === g);
  }

  const SERVEUR_LISIBLE = { connexion: 'le socle se connecte au serveur', deconnexion: 'le socle quitte le serveur', silence: 'le socle ne répond plus (délai dépassé)',
    'erreur de liaison': 'erreur de liaison', 'suivi.debut': 'début du suivi', 'suivi.fin': 'fin du suivi', notification: 'notification au propriétaire' };
  function texteEntree(e) {
    const v = e.v;
    if (e.type === 'commande') {
      const { req, ts, action, ...params } = (v && typeof v === 'object' ? v : {});
      void req; void ts;
      const p = Object.keys(params).length ? ` ${JSON.stringify(params)}` : '';
      return `commande de ${quiAffiche(e.de)}${e.signee ? ' (signée)' : ''} : ${action || '?'}${p.length > 160 ? p.slice(0, 160) + '…' : p}`;
    }
    if (e.type === 'serveur') {
      return (SERVEUR_LISIBLE[e.evenement] || e.evenement) + (e.evenement === 'notification' ? ` : ${e.corps || ''}${e.envois ? '' : ' (aucun téléphone atteint)'}` : e.message ? ` : ${e.message}` : '');
    }
    if (e.sujet === 'journal') return v && typeof v === 'object' ? String(v.m) : String(v);
    if (e.sujet === 'alerte') return v && typeof v === 'object' ? String(v.texte || v.type || '') : String(v);
    if (e.sujet === 'statut') return `statut : ${v}`;
    if (e.sujet === 'reponse') return v && typeof v === 'object' ? `réponse${v.ok === false ? ` refusée : ${v.erreur || ''}` : ' : ok'}${v.message ? ` — ${v.message}` : ''}` : 'réponse';
    if (e.sujet === 'sante') return v && typeof v === 'object' ? `santé : ${v.version || ''} · ${v.rssi} dBm · ${Math.round((v.heap || 0) / 1024)} Ko libres · en marche depuis ${duree(v.uptime)}` : 'santé';
    if (e.sujet === 'maj') return v && typeof v === 'object' ? `mise à jour : ${v.etat || v.etape || ''}${v.pct !== undefined ? ` ${v.pct} %` : ''}${v.detail ? ` — ${v.detail}` : ''}` : 'mise à jour';
    if (e.sujet === 'suivi' && v && Array.isArray(v.zones)) {
      return 'relevé : ' + v.zones.map((z, i) => `z${i + 1} ${dec(z.temp)}° pour ${dec(z.consigne)}° (${z.demande} %${vraiDrapeau(z.chauffe) ? ', chauffe' : ''}${z.defaut ? `, ${z.defaut}` : ''})`).join(' · ');
    }
    const m = /^zone(\d+)\/etat$/.exec(e.sujet || '');
    if (m && v && typeof v === 'object') {
      return `zone ${m[1]} : ${degres(v.temp)} pour ${degres(v.consigne)} · ${vraiDrapeau(v.chauffe) ? 'chauffe' : 'au repos'} · demande ${v.demande} %${vraiDrapeau(v.defaut) ? ` · ${v.defaut_libelle || 'défaut'}` : ''}`;
    }
    return typeof v === 'string' ? `${e.sujet} : ${v.slice(0, 200)}` : String(e.sujet);
  }

  function majFil() {
    const sv = etat.suivi, el = $('#sv-fil');
    if (!el) return;
    const lignes = sv.fil.filter(dansFiltre).slice(0, FIL_MAX);
    // Une ligne dépliée le reste : on ne reconstruit que si la tête de liste a changé.
    const cle = e => `${e.t}|${e.type}|${e.sujet || e.evenement || ''}`;
    const ouvertes = new Set([...el.querySelectorAll('details[open]')].map(x => /** @type {HTMLElement} */ (x).dataset.cle));
    remplir(el, lignes.map(e => {
      const g = genreEntree(e), k = cle(e);
      return h('li', { 'data-genre': g, 'data-ton': e.sujet === 'alerte' || (e.sujet === 'reponse' && e.v && e.v.ok === false) ? 'ko' : null },
        h('details', { 'data-cle': k, open: ouvertes.has(k) },
          h('summary', {}, h('time', { datetime: new Date(e.t).toISOString(), texte: heure(e.t) }), h('span', { class: 'genre', texte: FILTRES_FIL[g].toLowerCase() }), h('span', { class: 'quoi', texte: texteEntree(e) })),
          // Le détail suit la règle des données personnelles : le compte qui commande y est masqué aussi.
          h('pre', { class: 'bloc-texte', texte: JSON.stringify(e.type === 'commande' ? { ...e, de: quiAffiche(e.de) } : e, null, 1) })));
    }));
    $('#sv-fil-vide').hidden = lignes.length > 0;
  }

  function telechargerBlob(nom, blob) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: nom, hidden: true });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // ------------------------------------------------------------------ journal
  const ACTIONS = {
    'compte.creer': 'Compte créé', 'compte.ouvrir': 'Compte ouvert par e-mail', 'compte.supprimer': 'Compte effacé',
    'compte.admin': 'Droits d\'administration', 'compte.sessions.fermer': 'Sessions fermées', 'compte.motdepasse': 'Mot de passe réinitialisé',
    'compte.export': 'Données du compte exportées', 'compte.cle.ajouter': 'Clé d\'accès ajoutée', 'compte.cle.retirer': 'Clé d\'accès retirée',
    'socle.rattacher': 'Socle rattaché à un compte', 'socle.detacher': 'Socle détaché d\'un compte',
    'appareil.creer': 'Compte d\'appareil créé', 'appareil.renouveler': 'Mot de passe d\'appareil changé', 'appareil.retirer': 'Compte d\'appareil retiré',
    'rapport.envoyer': 'Rapport de diagnostic envoyé', 'rapport.lire': 'Rapport lu', 'rapport.supprimer': 'Rapport supprimé',
    'audit.export': 'Journal exporté', 'audit.rupture': 'Fin du journal coupée (rupture notée)',
    'compte.support': 'Rôle support', 'compte.atelier': 'Rôle atelier', 'compte.carnet': 'Carnet par e-mail',
    'atelier.expedier': 'Socle expédié par l\'atelier', 'atelier.reprendre': 'Socle expédié repris par l\'atelier', 'atelier.wifi': 'Wi-Fi du banc de l\'atelier', 'atelier.wifi.oublier': 'Wi-Fi du banc oublié',
    'socle.partage.inviter': 'Invitation à partager un socle', 'socle.partage.accepter': 'Partage accepté', 'socle.partage.retirer': 'Partage retiré',
    'support.acces.ouvrir': 'Accès support ouvert par le propriétaire', 'support.acces.prolonger': 'Accès support prolongé',
    'support.acces.fermer': 'Accès support fermé', 'support.acces.echu': 'Accès support échu', 'support.acces.demander': 'Accès demandé au propriétaire',
    'support.acces.refuser': 'Accès refusé par le propriétaire', 'support.commande': 'Commande du support', 'support.copie': 'Copie des réglages',
    'support.remettre': 'Réglages remis comme à l\'ouverture', 'support.transfert': 'Réglages transférés depuis un autre socle',
    'support.demande.creer': 'Demande ouverte', 'support.demande.maj': 'Demande mise à jour', 'support.demande.message': 'Message', 'support.demande.note': 'Note interne',
    'support.reponse.creer': 'Réponse type créée', 'support.reponse.modifier': 'Réponse type modifiée', 'support.reponse.supprimer': 'Réponse type supprimée',
    'support.relance.programmer': 'Relance programmée', 'support.relance.annuler': 'Relance annulée', 'support.relance.envoyee': 'Relance envoyée au client',
    'support.relance.abandonnee': 'Relance abandonnée',
    'suivi.debut': 'Suivi complet lancé', 'suivi.fin': 'Suivi complet arrêté', 'suivi.export': 'Suivi exporté (JSON)', 'suivi.effacement': 'Suivi effacé',
    'coffre.lire': 'Mots de passe du coffre affichés', 'coffre.ecrire': 'Mots de passe mis au coffre', 'coffre.effacer': 'Mots de passe effacés du coffre',
    'historique.rapatrier': 'Historique redemandé au socle', 'socle.chronologie.export': 'Chronologie exportée', 'socle.export': 'Tout exporté (NDJSON)',
    'socle.historique.export': 'Mesures exportées (CSV ou NDJSON)', 'jeton.cree': 'Jeton d\'API créé', 'jeton.revoque': 'Jeton d\'API retiré'
  };
  // Ce que le serveur a vu du socle lui-même (frise).
  const EVENEMENTS = { 'en ligne': 'Revenu en ligne', 'hors ligne': 'Hors ligne', redemarrage: 'Redémarrage', defaut: 'Défaut',
    trop_chaud: 'Trop chaud', derive: 'Dérive', retabli: 'Retour à la normale', maj: 'Mise à jour', 'maj disponible': 'Mise à jour disponible', message: 'Message',
    note: 'Note interne', coupure: 'Coupure de courant', plantage: 'Plantage', commande: 'Commande', notification: 'Notification envoyée',
    rapatriement: 'Minutes rapatriées du socle', 'atelier.journal': 'Atelier', 'atelier.incident': 'Atelier : incident de rodage', 'atelier.etape': 'Atelier : étape' };
  const LIBELLES_DETAILS = { compte: 'compte', admin: 'administrateur', sessions: 'sessions', socles: 'socles', historiquesEffaces: 'historiques effacés',
    motDePasse: 'mot de passe', proprietairesDetaches: 'propriétaires détachés', nom: 'nom', fichier: 'fichier', lignes: 'lignes', raison: 'raison', teteAttendue: 'tête attendue',
    support: 'support', jusqua: 'jusqu\'au', heures: 'heures', action: 'action', valeurs: 'valeurs', ok: 'réussie', erreur: 'erreur', demande: 'demande n°',
    gravite: 'gravité', statut: 'statut', responsable: 'responsable', de: 'de', longueur: 'caractères', copie: 'copie du', par: 'par', proprietaires: 'propriétaires',
    modele: 'réponse type n°', titre: 'titre', quand: 'pour le', message: 'message au client', atelier: 'atelier', lot: 'lot', a: 'jusqu\'au', filtre: 'filtre' };
  const valeurDetail = (k, v) => typeof v === 'boolean' ? (v ? 'oui' : 'non')
    : (v && typeof v === 'object') ? JSON.stringify(v) : (k === 'jusqua' || k === 'copie' || k === 'quand' || k === 'de' || k === 'a') && /^\d{4}-\d{2}-\d{2}T/.test(String(v)) ? date(v) : v;
  function texteDetails(d) {
    return Object.entries(d).map(([k, v]) => `${LIBELLES_DETAILS[k] || k} : ${valeurDetail(k, v)}`).join(' · ');
  }
  function ligneJournal(e) {
    return h('li', { 'data-action': e.action },
      h('time', { datetime: e.t, texte: date(e.t) }),
      h('span', {}, h('span', { class: 'quoi', texte: ACTIONS[e.action] || e.action }),
        e.cible ? [' — ', /^terra[0-9A-Za-z]{6}$/.test(e.cible) ? lienSocle(e.cible) : e.cible] : null,
        h('span', { class: 'discret', texte: ` · par ${quiAffiche(e.qui)}` })),
      e.details ? h('span', { class: 'detail', texte: texteDetails(e.details) }) : null);
  }

  function paramsJournal() {
    const q = $('#f-journal').value.trim();
    if (/^terra[0-9A-Za-z]{6}$/.test(q)) return `cible=${encodeURIComponent(q)}`;
    if (q) return `compte=${encodeURIComponent(q)}`;
    return '';
  }
  async function chargerJournal() {
    const p = paramsJournal();
    etat.journal = await admin('GET', `/api/admin/audit?limite=300${p ? '&' + p : ''}`);
    vueJournal();
  }
  function vueJournal() {
    const j = etat.journal, v = j.verification;
    const b = $('#etat-chaine');
    b.classList.toggle('ko', !v.ok);
    remplir(b, v.ok
      ? `Chaîne intègre : ${nombre(v.n)} ligne${v.n > 1 ? 's' : ''}${v.premier ? `, du ${date(v.premier)} au ${date(v.dernier)}` : ''}. Tête : ${String(v.tete || '').slice(0, 16)}…`
      : `Rupture : ${v.rupture.raison}${v.rupture.fichier ? ` (${v.rupture.fichier}, ligne ${v.rupture.ligne})` : ''}.`);
    remplir($('#liste-journal'), j.entrees.map(ligneJournal));
    $('#journal-vide').hidden = j.entrees.length > 0;
  }

  // ------------------------------------------------------------------ fiches
  const section = (titre, ...contenu) => h('section', {}, h('h3', { texte: titre }), ...contenu);
  const stat = paires => h('div', { class: 'stat' }, paires.filter(Boolean).map(([l, v]) => h('div', {}, h('b', { texte: v }), h('span', { texte: l }))));
  function ouvrirFiche(titre) {
    remplir($('#fiche-titre'), titre);
    const d = $('#fiche');
    if (!d.open) d.showModal();
    return vider($('#fiche-corps'));
  }

  // ------------------------------------------------------------------ survol des courbes
  // Sur une courbe (fiche d'un socle, onglet Suivi) : une ligne verticale suit
  // le pointeur, ou les flèches du clavier quand la courbe a le focus, et une
  // bulle donne l'heure et les valeurs exactes du point le plus proche. La
  // configuration vit sur le conteneur (zone._survol) : la courbe peut être
  // redessinée sans perdre le point lu.
  function pointProche(pts, t) {
    let a = 0, b = pts.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (pts[m][0] < t) a = m; else b = m; }
    return Math.abs(pts[a][0] - t) <= Math.abs(pts[b][0] - t) ? a : b;
  }

  function brancherSurvol(zone) {
    if (zone.dataset.survol) return;
    zone.dataset.survol = '1';
    zone.addEventListener('pointermove', e => {
      const c = zone._survol, svg = zone.querySelector('svg');
      if (!c || !svg || c.points.length < 2) return;
      const r = svg.getBoundingClientRect();
      if (!r.width) return;
      const xv = (e.clientX - r.left) * c.L / r.width;
      c.clavier = false;
      c.cle = c.points[pointProche(c.points, c.de + (xv - c.mg) * (c.a - c.de) / (c.L - c.mg - c.md))][0];
      majSurvol(zone);
    });
    zone.addEventListener('pointerleave', () => { const c = zone._survol; if (c && !c.clavier) { c.cle = null; majSurvol(zone); } });
    zone.addEventListener('blur', () => { const c = zone._survol; if (c && c.clavier) { c.cle = null; c.clavier = false; majSurvol(zone); } });
    zone.addEventListener('keydown', e => {
      const c = zone._survol;
      if (!c || !c.points.length) return;
      const pas = { ArrowLeft: -1, ArrowRight: 1, PageUp: -60, PageDown: 60 }[e.key];
      if (pas === undefined && !['Home', 'End', 'Escape'].includes(e.key)) return;
      e.preventDefault();
      c.clavier = e.key !== 'Escape';
      const n = c.points.length;
      const i = c.cle === null ? n - 1 : pointProche(c.points, c.cle);
      c.cle = e.key === 'Escape' ? null : e.key === 'Home' ? c.points[0][0] : e.key === 'End' ? c.points[n - 1][0]
        : c.points[Math.max(0, Math.min(n - 1, (c.cle === null ? n : i) + pas))][0];
      majSurvol(zone);
    });
  }

  function majSurvol(zone) {
    const c = zone._survol, svg = zone.querySelector('svg');
    let bulle = zone.querySelector('.bulle-graphe');
    if (!bulle) { bulle = h('div', { class: 'bulle-graphe', 'aria-live': 'polite', hidden: true }); zone.append(bulle); }
    let ligne = svg.querySelector('.curseur');
    if (!ligne && c) { ligne = s('line', { class: 'curseur', x1: 0, x2: 0, y1: c.haut, y2: c.bas, visibility: 'hidden' }); svg.append(ligne); }
    if (!c || c.cle === null || c.points.length < 2) {
      if (ligne) ligne.setAttribute('visibility', 'hidden');
      bulle.hidden = true;
      if (c && c.surCle) c.surCle(c.cle);
      return;
    }
    const p = c.points[pointProche(c.points, c.cle)];
    if (p[0] < c.de || p[0] > c.a) { ligne.setAttribute('visibility', 'hidden'); bulle.hidden = true; return; }
    const xs = c.x(p[0]);
    ligne.setAttribute('x1', xs.toFixed(1)); ligne.setAttribute('x2', xs.toFixed(1)); ligne.setAttribute('visibility', 'visible');
    remplir(bulle, h('div', { class: 'quand', texte: new Date(p[0] * 1000).toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', year: c.a - c.de > 300 * 86400 ? 'numeric' : undefined, hour: '2-digit', minute: '2-digit' }) }), c.contenu(p));
    bulle.hidden = false;
    // La bulle reste dans le cadre : à droite du curseur, à sa gauche près du bord droit.
    const rs = svg.getBoundingClientRect(), rz = zone.getBoundingClientRect();
    const px = rs.left - rz.left + zone.scrollLeft + xs / c.L * rs.width;
    const gauche = xs > c.L * 0.6 ? px - 12 - bulle.offsetWidth : px + 12;
    bulle.style.left = `${Math.max(0, Math.round(gauche))}px`;
    if (c.surCle) c.surCle(c.cle);
  }

  // ------------------------------------------------------------------ courbes d'un socle (fiche)
  // L'historique que garde le serveur pour ce socle, une minute par point :
  // températures, consignes (pointillés), demande et part de chauffe, alertes,
  // signal, mémoire, durée de marche. Axes en heures et en degrés, trous laissés
  // vides (bande grise : pas de données, socle éteint ou hors réseau), rubans
  // de chauffe, repères des événements de la frise. Période d'une heure à un an,
  // ou dates libres ; CSV et JSON de la période ; « Rapatrier » redemande au
  // socle les minutes que le serveur n'a pas reçues (quatorze jours au plus).
  const PERIODES_SOCLE = { '1h': ['1 h', 3600], '6h': ['6 h', 21600], '24h': ['24 h', 86400], '7j': ['7 j', 604800], '30j': ['30 j', 2592000], '1an': ['1 an', 31536000] };
  const COL = { t1: 1, c1: 2, t2: 3, c2: 4, d1: 5, d2: 6, ch1: 7, ch2: 8, al1: 9, al2: 10, rssi: 11, mem: 12, up: 13 };
  const ALERTES_POINT = ['', 'défaut', 'trop chaud', 'dérive'];
  // Les événements de la frise marqués sur la courbe.
  const REPERES = { redemarrage: 'redémarrage', defaut: 'défaut', trop_chaud: 'trop chaud', derive: 'dérive', retabli: 'rétabli',
    'hors ligne': 'hors ligne', 'en ligne': 'de retour en ligne', maj: 'mise à jour', coupure: 'coupure de courant', plantage: 'plantage', rapatriement: 'minutes rapatriées' };
  const definie = v => v !== null && v !== undefined;
  const cent = v => (definie(v) ? v / 100 : null);

  function bornesGraphe(g) {
    if (g.periode === 'dates' && g.deChoisi && g.aChoisi) return { de: g.deChoisi, a: g.aChoisi };
    const a = Math.floor(Date.now() / 1000);
    return { de: a - PERIODES_SOCLE[g.periode][1], a };
  }

  // L'état de la courbe survit au rafraîchissement de la fiche (toutes les 15 s).
  function etatGraphe(id) {
    if (!etat.graphe || etat.graphe.id !== id) {
      etat.graphe = { id, periode: '24h', deChoisi: null, aChoisi: null, cle: null, donnees: null, charge: 0, de: 0, a: 0, pas: 60, rapatriement: '',
        comparaison: null, cmpDonnees: null, cmpDecal: 0, rejeu: null };
    }
    return etat.graphe;
  }

  async function chargerGraphe(g, forcer = false) {
    const { de, a } = bornesGraphe(g);
    // Une période courte suit le direct ; une longue se relit au plus toutes les cinq minutes.
    const etendue = a - de;
    const cle = `${g.periode}:${g.periode === 'dates' ? `${de}-${a}` : ''}`;
    if (!forcer && g.donnees && g.cleDonnees === cle && Date.now() - g.charge < (etendue <= 86400 ? 0 : 300000)) return;
    // 1 500 points au plus : au-delà, l'écran n'en montre pas plus.
    const pas = Math.max(60, Math.ceil(etendue / 1500 / 60) * 60);
    // Les repères : la chronologie de la période (une coupure de la veille finit dedans).
    const [d, ch] = await Promise.all([admin('GET', `/api/admin/socles/${g.id}/historique?depuis=${de}&jusqua=${a}&pas=${pas}`).catch(() => null),
      admin('GET', `/api/admin/socles/${g.id}/chronologie?depuis=${de - 86400}&jusqua=${a}&sources=socle,serveur&limite=2000`).catch(() => null)]);
    // Une coupure se place à son début, un redémarrage à l'instant où le socle a démarré, un plantage à son dernier signe de vie.
    const instant = e => { const x = e.details || {}; const v = e.type === 'coupure' ? x.de : e.type === 'redemarrage' ? x.demarrage : e.type === 'plantage' ? x.quand : null; return Math.floor(Date.parse(v || e.t) / 1000); };
    // La comparaison : la même durée juste avant, une semaine plus tôt, ou un autre socle sur la même période.
    let cmp = null, decal = 0;
    if (g.comparaison) {
      decal = g.comparaison.mode === 'avant' ? a - de : g.comparaison.mode === 'semaine' ? 7 * 86400 : 0;
      const cid = g.comparaison.mode === 'socle' ? g.comparaison.id : g.id;
      cmp = await admin('GET', `/api/admin/socles/${cid}/historique?depuis=${de - decal}&jusqua=${a - decal}&pas=${pas}`).catch(() => null);
    }
    Object.assign(g, { cmpDonnees: cmp, cmpDecal: decal });
    Object.assign(g, { donnees: d, charge: Date.now(), cleDonnees: cle, de, a, pas, reperesTronques: !!(ch && ch.suite),
      evenements: (ch ? ch.elements : []).filter(e => REPERES[e.type]).map(e => ({ t: instant(e), type: e.type, details: e.details || {} })) });
  }

  function grapheSocle(id) {
    const g = etatGraphe(id);
    if (!g.evenements) g.evenements = [];
    const champDate = (idc, libelle, valeur) => [h('label', { for: idc, texte: libelle }),
      h('input', { id: idc, type: 'datetime-local', class: 'champ-date', value: valeur ? versDateLocale(valeur) : null })];
    const boite = h('div', { class: 'graphe-socle' },
      h('div', { class: 'barre-graphe' },
        h('div', { class: 'filtres', role: 'group', 'aria-label': 'Période' },
          Object.entries(PERIODES_SOCLE).map(([k, [lib]]) => h('button', { type: 'button', 'data-periode-socle': k, 'aria-pressed': String(k === g.periode), texte: lib }))),
        h('form', { class: 'dates-graphe', 'data-form': 'graphe-dates', novalidate: true },
          champDate('gs-de', 'Du', g.deChoisi), champDate('gs-a', 'au', g.aChoisi),
          h('button', { type: 'submit', class: 'btn btn-secondaire btn-petit', 'aria-pressed': String(g.periode === 'dates'), texte: 'Afficher' })),
        // Comparer : la même durée juste avant, une semaine plus tôt, ou un autre socle.
        h('form', { class: 'comparer-graphe', 'data-form': 'graphe-comparer', novalidate: true },
          h('label', { for: 'gs-cmp', texte: 'Comparer avec' }),
          h('select', { id: 'gs-cmp' }, [['', 'rien'], ['avant', 'la période d\'avant'], ['semaine', 'une semaine plus tôt'], ['socle', 'un autre socle']]
            .map(([v, t]) => h('option', { value: v, selected: (g.comparaison ? g.comparaison.mode : '') === v, texte: t }))),
          h('label', { for: 'gs-cmp-socle', class: 'sr-only', texte: 'Autre socle à comparer' }),
          h('input', { id: 'gs-cmp-socle', class: 'champ-filtre', placeholder: 'terra…', value: g.comparaison && g.comparaison.mode === 'socle' ? g.comparaison.id : null, autocomplete: 'off', spellcheck: 'false' }),
          h('button', { type: 'submit', class: 'btn btn-secondaire btn-petit', texte: 'Comparer' }))),
      h('div', { class: 'zone-graphe', tabindex: '0', role: 'group', 'aria-label': 'Courbes du socle. Flèches gauche et droite : lire les valeurs minute par minute ; début et fin : premier et dernier point.' },
        h('p', { class: 'aide', texte: 'Chargement…' })),
      h('p', { class: 'legende-suivi' },
        h('span', { class: 'l-z1', texte: 'zone 1' }), h('span', { class: 'l-c1', texte: 'consigne 1' }),
        h('span', { class: 'l-z2', texte: 'zone 2' }), h('span', { class: 'l-c2', texte: 'consigne 2' }),
        h('span', { class: 'l-h', texte: 'tapis alimenté (part de la minute)' }), h('span', { class: 'l-trou', texte: 'pas de données' }),
        h('span', { class: 'l-repere', texte: 'événement (survol : lequel)' }),
        g.comparaison ? h('span', { class: 'l-cmp', texte: `${libelleComparaison(g)} (zones 1 et 2)` }) : null),
      h('div', { class: 'mini-courbes graphe-sante' }),
      h('p', { class: 'resume-graphe discret' }),
      h('div', { class: 'boutons' },
        h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'graphe-export', 'data-format': 'csv', 'data-id': id, texte: 'CSV de la période (à la minute)' }),
        h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'graphe-export', 'data-format': 'ndjson', 'data-id': id, texte: 'NDJSON' }),
        h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'graphe-rejouer', 'aria-pressed': String(!!g.rejeu), texte: g.rejeu ? 'Arrêter' : 'Rejouer la période' }),
        estSupport() ? null : h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'graphe-rapatrier', 'data-id': id,
          title: 'Redemande au socle les minutes que le serveur n\'a pas reçues (quatorze jours au plus)', texte: 'Rapatrier l\'historique du socle' }),
        h('span', { class: 'discret etat-rapatriement', role: 'status', texte: g.rapatriement || '' })));
    g.boite = boite;
    chargerGraphe(g).then(() => { if (g.boite === boite) dessinerGraphe(g); }).catch(echec);
    return boite;
  }

  const libelleComparaison = g => g.comparaison.mode === 'avant' ? 'la période d\'avant'
    : g.comparaison.mode === 'semaine' ? 'une semaine plus tôt' : `${g.comparaison.id}, même période`;

  // Rejouer : le curseur avance de lui-même sur la période (une minute pour la
  // traverser), la bulle dit chaque instant ; la fiche ne se repeint pas pendant.
  function arreterRejeu(g) {
    clearInterval(g.rejeu);
    g.rejeu = null;
    const b = g.boite && g.boite.querySelector('[data-action="graphe-rejouer"]');
    if (b) { b.setAttribute('aria-pressed', 'false'); remplir(b, 'Rejouer la période'); }
  }

  // AAAA-MM-JJTHH:MM à l'heure du poste, pour un champ datetime-local.
  function versDateLocale(sec) {
    const d = new Date(sec * 1000), z = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
  }

  function dessinerGraphe(g) {
    const zone = g.boite.querySelector('.zone-graphe');
    const pts = (g.donnees && g.donnees.points) || [];
    const L = 960, H = 320, mg = 44, md = 10, mh = 12, mb = 70;
    const svg = s('svg', { class: 'courbe-suivi courbe-socle', viewBox: `0 0 ${L} ${H}`, role: 'img' });
    const ptsCmp = (g.comparaison && g.cmpDonnees && g.cmpDonnees.points) || [];
    const valeurs = pts.flatMap(p => [p[COL.t1], p[COL.c1], p[COL.t2], p[COL.c2]]).concat(ptsCmp.flatMap(p => [p[COL.t1], p[COL.t2]])).filter(definie).map(v => v / 100);
    const deS = g.de, aS = g.a;
    if (pts.length < 2 || !valeurs.length) {
      svg.setAttribute('aria-label', 'Pas de mesures sur cette période');
      svg.append(s('text', { class: 'axe', x: L / 2, y: H / 2, 'text-anchor': 'middle' }, g.donnees ? 'Pas de mesures sur cette période' : 'Historique indisponible'));
      zone._survol = null;
      remplir(zone, svg);
      remplir(g.boite.querySelector('.graphe-sante'));
      remplir(g.boite.querySelector('.resume-graphe'), g.donnees ? 'Aucun point enregistré par le serveur sur cette période.' : '');
      return;
    }
    const min = Math.floor(Math.min(...valeurs) - 0.5);
    let max = Math.ceil(Math.max(...valeurs) + 0.5);
    if (max - min < 2) max = min + 2;
    const x = t => mg + (L - mg - md) * (t - deS) / Math.max(1, aS - deS);
    const y = v => mh + (H - mh - mb) * (max - v) / (max - min);
    const pasY = max - min <= 6 ? 1 : max - min <= 14 ? 2 : 5;
    for (let v = Math.ceil(min / pasY) * pasY; v <= max; v += pasY) {
      svg.append(s('line', { class: 'grille', x1: mg, x2: L - md, y1: y(v).toFixed(1), y2: y(v).toFixed(1) }),
        s('text', { class: 'axe', x: mg - 6, y: (y(v) + 4).toFixed(1), 'text-anchor': 'end' }, `${v}°`));
    }
    // Axe du temps : sept repères ; au-delà de deux jours, la date (et l'heure jusqu'à huit jours).
    for (let i = 0; i <= 6; i++) {
      const t = deS + (aS - deS) * i / 6;
      svg.append(s('line', { class: 'grille', x1: x(t).toFixed(1), x2: x(t).toFixed(1), y1: mh, y2: H - mb }),
        s('text', { class: 'axe', x: x(t).toFixed(1), y: H - mb + 14, 'text-anchor': i === 0 ? 'start' : i === 6 ? 'end' : 'middle' }, etiquetteTemps(t, aS - deS)));
    }
    // Trous : plus de trois pas (cinq minutes au moins) sans point, avant le premier, après le dernier.
    const ecart = Math.max(300, 3 * g.pas);
    const trous = [];
    let prec = deS;
    for (const p of pts) { if (p[0] - prec > ecart) trous.push([prec, p[0]]); prec = p[0]; }
    if (aS - prec > ecart) trous.push([prec, aS]);
    for (const [d, f] of trous) {
      svg.append(s('rect', { class: 'trou', x: x(d).toFixed(1), y: mh, width: Math.max(1, x(f) - x(d)).toFixed(1), height: H - mh - mb },
        s('title', {}, `Pas de données du ${new Date(d * 1000).toLocaleString('fr-FR')} au ${new Date(f * 1000).toLocaleString('fr-FR')} (${duree(f - d)})`)));
    }
    const ligne = (col, cls) => {
      let seg = [], t0 = null;
      const finir = () => { if (seg.length > 1) svg.append(s('polyline', { class: cls, points: seg.join(' ') })); seg = []; };
      for (const p of pts) {
        if (!definie(p[col])) { finir(); t0 = null; continue; }
        if (t0 !== null && p[0] - t0 > ecart) finir();
        seg.push(`${x(p[0]).toFixed(1)},${y(p[col] / 100).toFixed(1)}`);
        t0 = p[0];
      }
      finir();
    };
    // La comparaison d'abord (dessous), décalée sur la période affichée.
    const ligneCmp = (col, cls) => {
      let seg = [], t0 = null;
      const finir = () => { if (seg.length > 1) svg.append(s('polyline', { class: cls, points: seg.join(' ') })); seg = []; };
      for (const p of ptsCmp) {
        if (!definie(p[col])) { finir(); t0 = null; continue; }
        if (t0 !== null && p[0] - t0 > ecart) finir();
        seg.push(`${x(p[0] + g.cmpDecal).toFixed(1)},${y(p[col] / 100).toFixed(1)}`);
        t0 = p[0];
      }
      finir();
    };
    if (ptsCmp.length) { ligneCmp(COL.t1, 'cmp1'); ligneCmp(COL.t2, 'cmp2'); }
    ligne(COL.c1, 'c1'); ligne(COL.c2, 'c2'); ligne(COL.t1, 'z1'); ligne(COL.t2, 'z2');
    // Sous l'axe : par zone, le ruban de chauffe (opacité : part de la minute) et les alertes.
    const yRuban = [H - mb + 26, H - mb + 40];
    svg.append(s('text', { class: 'axe', x: mg - 6, y: yRuban[0] + 7, 'text-anchor': 'end' }, 'z1'), s('text', { class: 'axe', x: mg - 6, y: yRuban[1] + 7, 'text-anchor': 'end' }, 'z2'));
    [[COL.ch1, 'h1', 0], [COL.ch2, 'h2', 1]].forEach(([col, cls, i]) => {
      for (let k = 0; k < pts.length; k++) {
        const v = pts[k][col];
        if (!(v > 0)) continue;
        const fin = k + 1 < pts.length && pts[k + 1][0] - pts[k][0] <= ecart ? pts[k + 1][0] : pts[k][0] + g.pas;
        svg.append(s('rect', { class: cls, x: x(pts[k][0]).toFixed(1), y: yRuban[i], width: Math.max(0.8, x(Math.min(fin, aS)) - x(pts[k][0])).toFixed(1), height: 8, opacity: (0.2 + 0.8 * v / 100).toFixed(2) }));
      }
    });
    [[COL.al1, 0], [COL.al2, 1]].forEach(([col, i]) => {
      for (const p of pts) {
        if (p[col] > 0) svg.append(s('rect', { class: `alerte alerte-${p[col]}`, x: x(p[0]).toFixed(1), y: yRuban[i] + 9, width: 2.5, height: 4 }, s('title', {}, `${ALERTES_POINT[p[col]]} — ${new Date(p[0] * 1000).toLocaleString('fr-FR')}`)));
      }
    });
    // Repères des événements dans la période.
    const reperes = g.evenements.filter(e => e.t >= deS && e.t <= aS);
    for (const e of reperes) {
      const xe = x(e.t).toFixed(1);
      svg.append(s('g', { class: `repere repere-${e.type.replace(/[^a-z]/g, '-')}` },
        s('line', { x1: xe, x2: xe, y1: mh, y2: H - mb }), s('circle', { cx: xe, cy: mh + 4, r: 4 }),
        s('title', {}, `${REPERES[e.type]}${e.details.reset ? ` (${e.details.reset})` : ''} — ${new Date(e.t * 1000).toLocaleString('fr-FR')}`)));
    }
    const derniere = col => { for (let i = pts.length - 1; i >= 0; i--) if (definie(pts[i][col])) return pts[i][col] / 100; return null; };
    const sansDonnees = trous.reduce((n, [d, f]) => n + (f - d), 0);
    svg.setAttribute('aria-label', `Températures de ${dec(Math.min(...valeurs), 1)} à ${dec(Math.max(...valeurs), 1)} °C du ${new Date(deS * 1000).toLocaleString('fr-FR')} au ${new Date(aS * 1000).toLocaleString('fr-FR')} ;`
      + ` dernières mesures : zone 1 ${dec(derniere(COL.t1), 1)} °C pour ${dec(derniere(COL.c1), 1)}, zone 2 ${dec(derniere(COL.t2), 1)} °C pour ${dec(derniere(COL.c2), 1)} ;`
      + ` ${trous.length ? `${trous.length} période(s) sans données (${duree(sansDonnees)})` : 'aucun trou'} ; ${reperes.length} événement(s)${g.reperesTronques ? ' (les 2 000 plus récents seulement)' : ''}.`);
    remplir(zone, svg);
    zone._survol = {
      points: pts, de: deS, a: aS, L, mg, md, haut: mh, bas: H - mb, x, cle: g.cle, clavier: false,
      contenu: p => {
        const zoneTexte = (n, t, c, d, ch, al) => h('div', {}, h('b', { texte: `Zone ${n} ` }), `${degres(cent(p[t]))} pour ${degres(cent(p[c]))}`,
          definie(p[d]) ? ` · demande ${p[d]} %` : '', definie(p[ch]) ? ` · chauffe ${p[ch]} %` : '',
          p[al] > 0 ? h('span', { class: 'alerte-texte', texte: ` · ${ALERTES_POINT[p[al]]}` }) : null);
        const proches = g.evenements.filter(e => Math.abs(e.t - p[0]) <= Math.max(90, g.pas));
        return [zoneTexte(1, COL.t1, COL.c1, COL.d1, COL.ch1, COL.al1), zoneTexte(2, COL.t2, COL.c2, COL.d2, COL.ch2, COL.al2),
          definie(p[COL.rssi]) || definie(p[COL.mem]) ? h('div', { class: 'discret', texte: [definie(p[COL.rssi]) ? `signal ${p[COL.rssi]} dBm` : '',
            definie(p[COL.mem]) ? `mémoire ${Math.round(p[COL.mem] / 1024)} Ko` : '', definie(p[COL.up]) ? `en marche depuis ${duree(p[COL.up])}` : ''].filter(Boolean).join(' · ') }) : null,
          g.pas > 60 ? h('div', { class: 'discret', texte: `moyenne sur ${duree(g.pas)}` }) : null,
          ptsCmp.length ? (() => {
            const q = ptsCmp[pointProche(ptsCmp, p[0] - g.cmpDecal)];
            return Math.abs(q[0] + g.cmpDecal - p[0]) <= Math.max(120, 2 * g.pas)
              ? h('div', { class: 'discret', texte: `${libelleComparaison(g)} : zone 1 ${degres(cent(q[COL.t1]))}, zone 2 ${degres(cent(q[COL.t2]))}` }) : null;
          })() : null,
          proches.map(e => h('div', { class: 'evenement', texte: `${REPERES[e.type]}${e.details.reset ? ` (${e.details.reset})` : ''} à ${new Date(e.t * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` }))];
      }
    };
    zone._survol.surCle = cle => { g.cle = cle; };
    brancherSurvol(zone);
    majSurvol(zone);
    // Santé au fil du temps : signal, mémoire, durée de marche (les points qui l'ont).
    const serie = { points: pts.map(p => [p[0], definie(p[COL.rssi]) ? p[COL.rssi] : null, definie(p[COL.mem]) ? p[COL.mem] / 1024 : null, definie(p[COL.up]) ? p[COL.up] / 3600 : null]) };
    /** @type {Array<[number, string, (v: number) => string]>} */
    const grandeurs = [[1, 'Signal Wi-Fi', v => `${Math.round(v)} dBm`], [2, 'Mémoire libre', v => `${Math.round(v)} Ko`],
      [3, 'En marche depuis', v => (v >= 48 ? `${dec(v / 24, 1)} j` : `${dec(v, 1)} h`)]];
    const sante = grandeurs.filter(([col]) => serie.points.filter(p => definie(p[col])).length >= 2);
    remplir(g.boite.querySelector('.graphe-sante'), sante.length ? sante.map(([col, lib, f]) => miniCourbe(serie, col, lib, f, deS, aS))
      : h('p', { class: 'discret', texte: 'Signal Wi-Fi, mémoire et durée de marche : pas encore d\'historique sur cette période.' }));
    remplir(g.boite.querySelector('.resume-graphe'),
      `${nombre(pts.length)} point(s)${g.pas > 60 ? `, un par ${duree(g.pas)} (moyennes)` : ', un par minute'}`
      + (trous.length ? ` ; ${trous.length} période(s) sans données, ${duree(sansDonnees)} en tout — « Rapatrier » comble celles où seul le réseau manquait` : ' ; aucun trou')
      + (g.donnees.tronque ? ' ; période trop longue pour ce pas : la fin n\'est pas affichée' : '') + '.');
  }

  // Pourquoi un socle n'installe pas (encore) la dernière version (sante.majAuto.attente).
  const ATTENTES_MAJ = {
    'a-jour': 'à jour', 'a-verifier': 'pas encore vérifié', prete: 'installation en cours', refusee: 'version revenue en arrière ici',
    desactivee: 'installation manuelle', 'non-signee': 'images non signées : installation manuelle', echecs: 'trois échecs',
    heure: 'heure inconnue', reportee: 'reportée par le propriétaire', pause: 'déploiement suspendu', deploiement: 'pas encore son tour',
    tentee: 'tentée cette nuit', plage: 'prévue la nuit', 'hors-ligne': 'hors ligne', demarrage: 'vient de démarrer',
    validation: 'image en validation', defaut: 'zone en défaut', autotune: 'autotune', essai: 'essai', entretien: 'entretien', support: 'accès support ouvert'
  };

  // Schéma du câblage annoté de ce que le socle publie (santé, état des zones) :
  // bloc 12 V, convertisseur 5 V, ESP32, bilames, tapis, MOSFET (grilles sur les
  // bornes RX2 et TX2 de la carte : GPIO16 et GPIO17),
  // sondes sur le bus 1-Wire (D4). Ce qui est en cause passe en rouge ; la
  // liste dessous dit la même chose en texte, pour les lecteurs d'écran.
  // Défaut du firmware → organes à vérifier d'abord (une sonde muette ou figée ;
  // un MOSFET resté passant ou une sonde mal placée ; un bilame ouvert, un
  // tapis coupé ou un MOSFET mort). Libellé inconnu : la sonde et le tapis.
  const CAUSES_DEFAUT = {
    'SONDE': ['sonde'], 'SONDE FIGEE': ['sonde'], 'SURCHAUFFE': ['mosfet', 'sonde'],
    'CHAUFFE SANS EFFET': ['bilame', 'tapis', 'mosfet']
  };
  function schemaCablage(x) {
    const sa = x.sante || {};
    const zones = [0, 1].map(i => x.etatsZones.find(z => z.zone === i + 1) || null);
    const vrai = v => v === true || v === 1 || v === '1';
    const enDefaut = z => !!z && z.defaut !== undefined && z.defaut !== null && z.defaut !== '0' && z.defaut !== 0 && z.defaut !== false;
    const causes = zones.map(z => (enDefaut(z) ? (CAUSES_DEFAUT[String(z.defaut_libelle || '').toUpperCase()] || ['sonde', 'tapis']) : []));
    const anomalieCourant = sa.anomalieCourant ? String(sa.anomalieCourant) : '';
    const horsLigne = !x.enLigne;
    const textes = [];
    const boite = (xx, y, l, ht, titre, sous, etatCss) => s('g', { class: `sch-element ${etatCss || ''}` },
      s('rect', { x: xx, y, width: l, height: ht, rx: 8 }),
      s('text', { x: xx + l / 2, y: y + (sous ? ht / 2 - 3 : ht / 2 + 4), 'text-anchor': 'middle', class: 'sch-titre' }, titre),
      sous ? s('text', { x: xx + l / 2, y: y + ht / 2 + 13, 'text-anchor': 'middle', class: 'sch-valeur' }, sous) : null);
    const fil = (d, css) => s('path', { d, class: `sch-fil ${css || ''}` });
    const g = s('svg', { viewBox: '0 0 680 330', class: `schema-cablage${horsLigne ? ' sch-hors-ligne' : ''}`, 'aria-hidden': 'true', focusable: 'false' });

    // Alimentation, rail 12 V, convertisseur, ESP32.
    const courant = typeof sa.courantA === 'number' ? `${sa.courantA.toFixed(2).replace('.', ',')} A${typeof sa.tensionV === 'number' ? ` · ${sa.tensionV.toFixed(1).replace('.', ',')} V` : ''}` : '';
    g.append(boite(16, 20, 120, 52, 'Bloc 12 V', courant || null, anomalieCourant ? 'sch-ko' : ''),
      fil('M136 46 H585', 'sch-12v'), fil('M76 72 V112'),
      boite(16, 112, 120, 46, 'LM2596', '5 V', ''), fil('M136 135 H176'),
      boite(176, 104, 150, 70, 'ESP32', sa.rssi !== undefined ? `Wi-Fi ${sa.rssi} dBm` : (horsLigne ? 'hors ligne' : null), horsLigne ? 'sch-ko' : ''));
    textes.push(`Alimentation 12 V${courant ? ` : ${courant}` : ''}${anomalieCourant ? `, anomalie : ${anomalieCourant}` : ''}.`);
    textes.push(`ESP32 : ${horsLigne ? `hors ligne${x.vu ? ` depuis ${depuis(x.vu)}` : ''}` : `en ligne${sa.rssi !== undefined ? `, signal ${sa.rssi} dBm` : ''}`}.`);

    // Une branche par tapis : 12 V → bilame → tapis → MOSFET → masse ; grille sur la borne RX2 (zone 1) ou TX2 (zone 2).
    zones.forEach((z, i) => {
      const x0 = 380 + i * 150, nom = (z && z.nom) || `Zone ${i + 1}`, c = causes[i];
      const chauffe = !!z && vrai(z.chauffe);
      const css = el => (c.includes(el) ? 'sch-ko' : '');
      g.append(fil(`M${x0 + 55} 46 V76`, 'sch-12v'),
        boite(x0, 76, 110, 34, 'Bilame 70 °C', null, css('bilame')), fil(`M${x0 + 55} 110 V128`, 'sch-12v'),
        boite(x0, 128, 110, 48, `Tapis ${i + 1}`, chauffe ? 'chauffe' : 'au repos', `${chauffe ? 'sch-chauffe' : ''} ${css('tapis')}`),
        fil(`M${x0 + 55} 176 V196`),
        boite(x0, 196, 110, 40, 'MOSFET', i === 0 ? 'RX2 · GPIO16' : 'TX2 · GPIO17', css('mosfet')), fil(`M${x0 + 55} 236 V252`),
        s('path', { d: `M${x0 + 43} 252 H${x0 + 67} M${x0 + 47} 257 H${x0 + 63} M${x0 + 51} 262 H${x0 + 59}`, class: 'sch-fil' }),
        // Les deux commandes de grille, sans se croiser ni traverser une branche.
        fil(i === 0 ? 'M326 150 H360 V216 H380' : 'M326 164 H350 V270 H515 V216 H530', `sch-commande${chauffe ? ' sch-actif' : ''}`));
      textes.push(`Tapis ${i + 1} (${nom}) : ${chauffe ? 'chauffe' : 'au repos'}${z && z.demande !== undefined ? `, demande ${z.demande} %` : ''}${c.length ? ` — en cause : ${c.join(', ')} (${z.defaut_libelle || 'défaut'})` : ''}.`);
    });

    // Bus 1-Wire (D4) et les deux sondes.
    g.append(fil('M251 174 V292 H560', 'sch-bus'),
      s('text', { x: 258, y: 286, class: 'sch-petit' }, '1-Wire D4 · 4,7 kΩ'));
    zones.forEach((z, i) => {
      const x0 = 330 + i * 130, c = causes[i];
      const temp = z && typeof z.temp === 'number' && z.temp > -100 ? `${degres(z.temp)}` : '—';
      g.append(fil(`M${x0 + 55} 292 V300`, 'sch-bus'),
        boite(x0, 300 - 2, 110, 28, `Sonde ${i + 1} · ${temp}`, null, c.includes('sonde') ? 'sch-ko' : ''));
      textes.push(`Sonde de la zone ${i + 1} : ${temp}${z && typeof z.consigne === 'number' ? ` pour ${degres(z.consigne)}` : ''}${c.includes('sonde') ? ` — en cause (${z.defaut_libelle || 'défaut'})` : ''}.`);
    });
    return h('div', { class: 'schema' }, g, h('ul', { class: 'legende-schema' }, textes.map(t => h('li', { texte: t }))));
  }

  // Le dernier plantage, tel que le socle le résume (« tache loopTask PC 0x… cause 28
  // pile 0x… ») : en clair, avec la commande qui traduit les adresses en fonctions.
  const CAUSES_XTENSA = { 0: 'instruction illégale', 2: 'instruction illisible', 3: 'erreur d\'accès mémoire', 6: 'division entière par zéro',
    9: 'accès mémoire mal aligné', 20: 'saut vers une adresse interdite', 28: 'lecture à une adresse interdite (pointeur nul ?)',
    29: 'écriture à une adresse interdite (pointeur nul ?)' };
  function lirePlantage(texte) {
    const m = /tache (\S+) PC (0x[0-9a-f]+) cause (\d+)(?: pile((?: 0x[0-9a-f]+)*))?/i.exec(String(texte || ''));
    if (!m) return null;
    return { tache: m[1], pc: m[2], cause: +m[3], pile: m[4] ? m[4].trim().split(/\s+/) : [] };
  }
  function blocPlantage(sa) {
    const p = lirePlantage(sa.plantage);
    const av = sa.avantRedemarrage && typeof sa.avantRedemarrage === 'object' ? sa.avantRedemarrage : null;
    const mouchardTexte = av ? h('p', { class: 'aide' }, h('b', { texte: `Pendant : ${av.etape || 'inconnue'}` }),
      ` — en marche depuis ${duree(av.marche)}${av.t ? `, dernier signe le ${new Date(av.t * 1000).toLocaleString('fr-FR')}` : ''}${av.tasMin ? `, mémoire libre ${Math.round(av.tasMin / 1024)} Ko au plus bas` : ''} (mouchard du socle).`) : null;
    if (!p) return h('div', {}, mouchardTexte, sa.plantage ? h('p', { class: 'aide', texte: `Résumé brut : ${String(sa.plantage)}` }) : null);
    const adresses = [p.pc, ...p.pile].join(' ');
    return h('div', {}, mouchardTexte,
      stat([['tâche', p.tache], ['adresse', p.pc], ['cause', `${p.cause} — ${CAUSES_XTENSA[p.cause] || 'voir le code d\'exception Xtensa'}`],
        ['redémarrage', sa.reset || '—'], ['firmware', sa.version || '—']]),
      h('p', { class: 'aide', texte: `Pile : ${p.pile.join(' ') || '—'}. Pour lire les fonctions en cause, avec le fichier .elf de la version ${sa.version || 'du socle'} :` }),
      h('pre', { class: 'bloc-texte', texte: `xtensa-esp32-elf-addr2line -pfiaC -e terrarium_thermostat.ino.elf ${adresses}` }),
      h('p', { class: 'aide', texte: 'Le coredump complet se télécharge sur la page locale du socle (/api/coredump).' }));
  }

  // Ce que l'atelier sait du socle : où il en est, son lot, son rodage, son dossier.
  const ETATS_ATELIER = { actif: 'en montage', pret: 'prêt à expédier', expedie: 'expédié', cote: 'mis de côté' };
  const ETAPES_ATELIER = { 1: 'compte d\'appareil', 2: 'configuration', 3: 'essai de chauffe', 4: 'rodage', 5: 'étiquette et contrôle de sortie' };
  function blocAtelier(at) {
    const ro = at.rodage;
    return h('div', {},
      stat([['état', ETATS_ATELIER[at.etat] || at.etat || '—'], ['étape', at.etape ? `${at.etape} — ${ETAPES_ATELIER[at.etape] || ''}` : '—'], ['lot', at.lot || '—'],
        ['contrôles manuels', at.controles ? `faits le ${date(at.controles.t)}${at.controles.par ? ` par ${at.controles.par}` : ''}` : 'non faits'],
        ['rodage', !ro ? '—' : ro.verdict ? `${ro.verdict.ok ? 'réussi' : 'échoué'} le ${date(ro.verdict.t)}` : ro.debut ? `en cours depuis le ${date(ro.debut)}` : '—'],
        ['contrôle de sortie', !at.sortie ? '—' : at.sortie.ok === true ? 'conforme' : at.sortie.ok === false ? `${at.sortie.ecarts} écart(s)` : 'non fait'],
        ['dossier de fabrication', `${nombre(at.dossier)} ligne(s)`]]),
      ro && ro.verdict ? h('p', { class: 'aide', texte: `Verdict du rodage : ${ro.verdict.texte}` }) : null,
      at.echec ? h('p', { class: 'erreur-code', texte: `Échec à l'étape ${at.echec.etape} : ${at.echec.texte}` }) : null,
      at.derniere ? h('p', { class: 'discret', texte: `Dernière ligne du dossier (${date(at.derniere.t)}) : ${at.derniere.texte}` }) : null,
      h('div', { class: 'boutons' },
        at.lien ? h('a', { class: 'btn btn-secondaire btn-petit', href: at.lien, target: '_blank', rel: 'noopener', texte: 'Ouvrir dans l\'Atelier' }) : null,
        h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-source-chrono': 'atelier', texte: 'Le dossier dans la chronologie' })));
  }

  async function ficheSocle(id, ouvrir = true) {
    const x = await admin('GET', `/api/admin/socles/${id}`);
    etat.fiche = { type: 'socle', id };
    if (!ouvrir && !$('#fiche').open) return;
    const corps = ouvrirFiche(id);
    const sa = x.sante || {};
    corps.append(
      h('p', { class: 'entete-impression', texte: `Socle ${id} — fiche imprimée le ${new Date().toLocaleString('fr-FR')} depuis la console (serveur ${etat.tableau ? etat.tableau.serveur.version : ''})` }),
      h('div', { class: 'boutons sans-impression' }, h('button', { type: 'button', class: 'btn btn-fantome btn-petit', 'data-action': 'imprimer-fiche', texte: 'Imprimer la fiche (ou PDF)' })),
      badgesSocle(x),
      stat([
        ['vu', depuis(x.vu)],
        ['firmware', sa.version || '—'],
        ['protocole', sa.proto ? String(sa.proto) : '—'],
        ['en marche depuis', duree(sa.uptime)],
        ['signal Wi-Fi', sa.rssi !== undefined ? `${sa.rssi} dBm` : '—'],
        ['mémoire libre (mini)', sa.heap ? `${Math.round(sa.heap / 1024)} Ko (${Math.round((sa.heapMin || 0) / 1024)})` : '—'],
        ['dernier redémarrage', sa.reset || '—'],
        ['adresse locale', sa.ip || '—'],
        sa.webProtege !== undefined ? ['page locale', sa.webProtege ? 'protégée' : 'sans mot de passe'] : null,
        sa.signatureOta !== undefined ? ['mises à jour', sa.signatureOta ? 'signées exigées' : 'signature non exigée'] : null,
        sa.majAuto ? ['mises à jour automatiques', `${sa.majAuto.actif ? 'activées' : 'coupées'} · ${ATTENTES_MAJ[sa.majAuto.attente] || sa.majAuto.attente}${sa.majAuto.disponible ? ` · ${sa.majAuto.disponible} disponible` : ''}`] : null
      ]),
      section('Zones', x.etatsZones.length ? h('ul', { class: 'liste-actions' }, x.etatsZones.map(z => h('li', {},
        h('span', {}, h('b', { texte: z.nom || `Zone ${z.zone}` }), ` — ${degres(z.temp)} pour ${degres(z.consigne)}`,
          h('span', { class: 'discret', texte: `demande ${z.demande !== undefined ? z.demande + ' %' : '—'} · ${z.chauffe === '1' || z.chauffe === 1 ? 'chauffe' : 'au repos'}` })),
        z.defaut && z.defaut !== '0' && z.defaut !== 0 ? badge(z.defaut_libelle || 'défaut', 'ko') : badge('normal', 'ok')))) : h('p', { class: 'aide', texte: 'Aucun état de zone reçu depuis le démarrage du serveur.' })),
      section('Câblage, en direct', schemaCablage(x)),
      section('Historique', grapheSocle(id),
        x.historique ? h('p', { class: 'discret', texte: `Gardé par le serveur : ${nombre(x.historique.jours)} jour(s), ${octets(x.historique.octets)} sur le disque.` }) : null),
      x.atelier ? section('Atelier', blocAtelier(x.atelier)) : null,
      x.tendances && x.tendances.length ? section('Tendances (avant la panne)', h('ul', { class: 'liste-actions' }, x.tendances.map(tn => h('li', {},
        h('span', {}, badge(tn.gravite, tn.gravite === 'normale' ? 'warn' : 'neutre'), ' ', tn.texte))))) : null,
      sa.plantage || sa.avantRedemarrage ? section('Dernier plantage', blocPlantage(sa)) : null,
      sa.plantages ? section(`Plantages gardés par le socle (${sa.plantages})`,
        h('div', { class: 'plantages-socle', 'data-id': id }, h('p', { class: 'aide', texte: 'Les cinq derniers : heure, durée de marche, ce que faisait le socle, cause. Lus au socle, sans son code.' }),
          h('div', { class: 'boutons' }, h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'plantages-lire', 'data-id': id, texte: 'Lire les plantages' })))) : null,
      section('Accès support', x.acces && x.acces.actif
        ? h('div', {}, h('p', { class: 'aide', texte: `Ouvert par le propriétaire jusqu'au ${date(x.acces.jusqua)}${x.acces.prolonge ? ' (prolongé)' : ''}.` }),
          h('div', { class: 'boutons' }, x.demandes.find(d => d.statut !== 'résolue')
            ? h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-demande': x.demandes.find(d => d.statut !== 'résolue').n, texte: 'Ouvrir la demande et les diagnostics' })
            : h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'ouvrir-demande', 'data-socle': id, 'data-gravite': 'normale', 'data-texte': '', texte: 'Ouvrir une demande' })))
        : h('p', { class: 'aide', texte: 'Fermé. Diagnostics et réglages à distance demandent l\'accès support, ouvert par le propriétaire depuis son application (« Demander l\'accès » depuis une demande).' }),
        x.demandes.length ? h('p', { class: 'aide' }, 'Demandes : ', x.demandes.map((d, i) => [i ? ', ' : '', h('button', { type: 'button', class: 'lien', 'data-demande': d.n, texte: `n°${d.n} (${d.statut})` })])) : null),
      section('Suivi complet', x.suivi
        ? h('div', {}, h('p', { class: 'aide', texte: `Suivi depuis le ${date(x.suivi.depuis)} : tout ce que ce socle échange avec le serveur est gardé (prototype, bêta-test).` }),
          h('div', { class: 'boutons' }, h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'suivi-voir', 'data-id': id, texte: 'Ouvrir le suivi' })))
        : h('div', {}, h('p', { class: 'aide', texte: 'Pas suivi. Pour un prototype ou un bêta-test : chaque message gardé en JSON, statistiques par jour, bilan chiffré.' }),
          h('div', { class: 'boutons' }, h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'suivi-commencer', 'data-id': id, texte: 'Suivre ce socle' })))),
      section('Propriétaires',
        x.proprietairesDetail.length ? h('ul', { class: 'liste-actions' }, x.proprietairesDetail.map(p => h('li', {},
          h('span', {}, estSupport() ? pii(p.login) : lienCompte(p.login), h('span', { class: 'discret', texte: p.type === 'email' ? 'compte par e-mail' : 'compte à mot de passe' })),
          estSupport() ? null : h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'detacher', 'data-socle': id, 'data-login': p.login, texte: 'Détacher' }))))
          : h('p', { class: 'aide', texte: 'Aucun : le socle n\'est rattaché à aucun compte.' }),
        estSupport() ? null : h('form', { class: 'ligne-ajout', 'data-form': 'rattacher', 'data-socle': id, novalidate: true },
          h('label', { class: 'sr-only', for: 'rattacher-login', texte: 'Compte à rattacher' }),
          h('input', { id: 'rattacher-login', placeholder: 'identifiant ou e-mail du compte', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }),
          h('button', { type: 'submit', class: 'btn btn-secondaire btn-petit', texte: 'Rattacher' }))),
      estSupport() ? null : section('Mots de passe du socle (coffre)', x.coffre
        ? h('div', {}, h('p', { class: 'aide', texte: `Gardés chiffrés depuis le ${date(x.coffre.maj)} : ${[x.coffre.web ? 'page locale' : '', x.coffre.code ? 'code d\'appairage' : '', x.coffre.ap ? 'Wi-Fi d\'installation' : ''].filter(Boolean).join(', ')}`
            + `${x.coffre.garder ? ' — prototype de l\'équipe : gardés après l\'expédition' : ' — effacés à l\'expédition chez un client'}. Chaque lecture entre au journal.` }),
          h('div', { class: 'boutons' },
            h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'coffre-voir', 'data-id': id, texte: 'Afficher' }),
            h('button', { type: 'button', class: 'btn btn-danger btn-petit', 'data-action': 'coffre-effacer', 'data-id': id, texte: 'Effacer du coffre' })))
        : h('p', { class: 'aide', texte: 'Rien au coffre : socle monté avant le coffre, ou expédié chez un client (ses mots de passe ne vivent plus que sur son étiquette).' })),
      estSupport() ? null : section('Compte d\'appareil (MQTT)', x.appareil
        ? h('div', {}, h('p', { class: 'aide', texte: `Créé le ${date(x.appareil.cree)}${x.appareil.renouvele ? `, mot de passe changé le ${date(x.appareil.renouvele)}` : ''}.` }),
          h('div', { class: 'boutons' },
            h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'renouveler-appareil', 'data-id': id, texte: 'Changer le mot de passe' }),
            h('button', { type: 'button', class: 'btn btn-danger btn-petit', 'data-action': 'retirer-appareil', 'data-id': id, texte: 'Retirer' })))
        : h('div', {}, h('p', { class: 'aide', texte: 'Aucun : ce socle se connecte ailleurs (broker amont) ou n\'a pas encore été monté.' }),
          h('div', { class: 'boutons' }, h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'creer-appareil', 'data-id': id, texte: 'Créer le compte d\'appareil' })))),
      x.sante ? h('details', {}, h('summary', { texte: 'Santé publiée par le socle (JSON)' }), h('pre', { class: 'bloc-texte json-sante', texte: JSON.stringify(x.sante, null, 1) })) : null,
      section('Chronologie', blocChrono(id)));
  }

  // ------------------------------------------------------------------ fiche d'une demande
  // Diagnostics proposés pendant un accès ouvert : action, libellé, paramètres,
  // et la question à poser avant (les gestes qui chauffent ou coupent).
  /** @type {Array<Array<any>>} */
  const DIAGNOSTICS = [
    ['sondes', 'Relire le bus', { relire: true }],
    ['etat', 'État complet', {}],
    ['journal', 'Journal du socle', {}],
    ['rapport', 'Rapport du jour', {}],
    ['jours', 'Résumés journaliers', { n: 14 }],
    ['essai', 'Essai de chauffe zone 1', { z: 0 }, 'La zone 1 va chauffer seule à pleine puissance, 10 minutes au plus (la coupure à 40 °C reste active). Le client est-il prévenu ?'],
    ['essai', 'Essai de chauffe zone 2', { z: 1 }, 'La zone 2 va chauffer seule à pleine puissance, 10 minutes au plus (la coupure à 40 °C reste active). Le client est-il prévenu ?'],
    ['reset', 'Lever les défauts', {}, 'Lever les défauts verrouillés ? La chauffe reprend si la cause a disparu.'],
    ['redemarrer', 'Redémarrer le socle', {}, 'Redémarrer le socle ? Il revient en une minute environ, régulation comprise.']
  ];
  function texteSortie(r) {
    if (typeof r.texte === 'string') return r.texte;
    if (r.message) return r.message;
    const reste = { ...r };
    delete reste.req;
    delete reste.ok;
    return JSON.stringify(reste, null, 1);
  }

  async function ficheDemande(n, ouvrir = true) {
    const d = await admin('GET', `/api/admin/support/demandes/${n}`);
    const [acc, fr, eq, rep, vars] = await Promise.all([
      d.socle ? admin('GET', `/api/admin/support/acces/${d.socle}`).catch(() => null) : null,
      d.socle ? admin('GET', `/api/admin/socles/${d.socle}/frise`).catch(() => null) : null,
      etat.equipe ? etat.equipe : admin('GET', '/api/admin/support/equipe').then(r => r.equipe).catch(() => []),
      admin('GET', '/api/admin/support/reponses').catch(() => ({ reponses: [] })),
      admin('GET', `/api/admin/support/demandes/${n}/variables`).catch(() => ({ variables: {} }))]);
    etat.equipe = eq;
    etat.reponses = rep.reponses;
    etat.variables = vars.variables;
    etat.fiche = { type: 'demande', id: d.n };
    if (!ouvrir && !$('#fiche').open) return;
    const corps = ouvrirFiche(`Demande n°${d.n}${d.socle ? ` — ${d.socle}` : ''}`);
    const choix = (id, libelle, valeurs, actuelle, nomChamp) => h('div', {},
      h('label', { for: id, texte: libelle }),
      h('select', { id, 'data-champ': nomChamp, 'data-n': d.n }, valeurs.map(([v, t]) => h('option', { value: v, selected: v === actuelle, texte: t }))));
    const sortie = etat.sortie[d.socle];
    corps.append(
      h('div', { class: 'champs-demande' },
        choix('dm-statut', 'Statut', [['nouvelle', 'nouvelle'], ['en cours', 'en cours'], ['attente client', 'attente client'], ['résolue', 'résolue']], d.statut, 'statut'),
        choix('dm-gravite', 'Gravité', [['urgente', 'urgente'], ['normale', 'normale'], ['faible', 'faible']], d.gravite, 'gravite'),
        choix('dm-responsable', 'Responsable', [['', 'personne']].concat(eq.map(m => [m.login, pii(m.login)])), d.responsable || '', 'responsable')),
      h('p', { class: 'aide' }, `Client : ${d.compte ? pii(d.compte) : '—'} · ouverte ${depuis(d.cree)} (${date(d.cree)})`,
        d.socle ? [' · socle ', lienSocle(d.socle), ' ', d.socleEtat ? badgesSocle({ ...d.socleEtat, jamaisVu: false }) : badge('jamais vu', 'neutre')] : null,
        ' ', h('button', { type: 'button', class: 'btn btn-fantome btn-petit', 'data-action': 'actualiser-fiche', texte: 'Actualiser' })),
      section('Échanges avec le client',
        d.messages.length ? h('ol', { class: 'fil' }, d.messages.map(m => h('li', { 'data-de': m.de },
          h('span', { class: 'discret' }, m.de === 'client' ? 'Client' : `Support${m.qui ? ` (${quiAffiche(m.qui)})` : ''}`, ' · ', h('time', { datetime: m.t, texte: date(m.t) })),
          h('p', { class: 'texte-message', texte: m.texte }),
          // Une période envoyée depuis les courbes de l'application : la courbe du socle, à ces dates.
          m.periode && d.socle ? h('div', { class: 'boutons' }, h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'periode-voir',
            'data-socle': d.socle, 'data-de': String(m.periode.de), 'data-a': String(m.periode.a),
            texte: `Voir la période sur la courbe (du ${new Date(m.periode.de * 1000).toLocaleString('fr-FR')} au ${new Date(m.periode.a * 1000).toLocaleString('fr-FR')})` })) : null))) : h('p', { class: 'aide', texte: 'Aucun message.' }),
        h('form', { class: 'ligne-message', 'data-form': 'repondre', 'data-n': d.n, novalidate: true },
          etat.reponses.length ? h('div', { class: 'ligne-modele' },
            h('label', { for: 'dm-modele', texte: 'Réponse type' }),
            h('select', { id: 'dm-modele' }, h('option', { value: '', texte: 'Insérer une réponse type…' }),
              [...etat.reponses].sort((x, y) => (y.usages || 0) - (x.usages || 0)).map(r => h('option', { value: String(r.id), texte: r.titre })))) : null,
          h('label', { for: 'dm-reponse', texte: 'Répondre au client' }),
          h('textarea', { id: 'dm-reponse', rows: '3', 'aria-describedby': 'dm-reponse-aide' }),
          h('p', { class: 'aide', id: 'dm-reponse-aide', texte: 'Une variable restée entre accolades est inconnue du serveur : à compléter avant l\'envoi.' }),
          h('div', { class: 'boutons' }, h('button', { type: 'submit', class: 'btn btn-petit', texte: 'Envoyer au client' })))),
      section('Notes internes',
        d.notes.length ? h('ul', { class: 'liste-actions' }, d.notes.map(no => h('li', {},
          h('span', {}, h('span', { class: 'texte-message', texte: no.texte }), h('span', { class: 'discret', texte: `${quiAffiche(no.qui)} · ${date(no.t)}` }))))) : null,
        h('form', { class: 'ligne-message', 'data-form': 'note', 'data-n': d.n, novalidate: true },
          h('label', { for: 'dm-note', texte: 'Ajouter une note (jamais montrée au client)' }),
          h('textarea', { id: 'dm-note', rows: '2' }),
          h('div', { class: 'boutons' }, h('button', { type: 'submit', class: 'btn btn-secondaire btn-petit', texte: 'Ajouter la note' })))),
      section('Relance',
        d.relance ? h('div', { class: 'relance-actuelle' },
          h('p', {}, d.relance.due ? badge('à faire', 'warn') : badge('prévue', 'neutre'), ` ${date(d.relance.quand)} — `,
            d.relance.message ? 'message au client s\'il n\'a pas répondu d\'ici là' : 'rappel pour l\'équipe',
            d.relance.repondu ? ` (le client a répondu le ${date(d.relance.repondu)} : rien ne lui sera envoyé)` : '',
            h('span', { class: 'discret', texte: ` · ${quiAffiche(d.relance.qui)}` })),
          d.relance.texte ? h('p', { class: 'texte-message', texte: d.relance.texte }) : null,
          h('div', { class: 'boutons' }, h('button', { type: 'button', class: 'btn btn-fantome btn-petit', 'data-action': 'annuler-relance', 'data-n': d.n, texte: d.relance.due ? 'C\'est fait, retirer' : 'Annuler la relance' }))) : null,
        h('form', { class: 'ligne-message', 'data-form': 'relance', 'data-n': d.n, novalidate: true },
          h('label', { for: 'dm-rel-quand', texte: d.relance ? 'Remplacer par une relance le' : 'Relancer le' }),
          h('div', { class: 'ligne-relance' },
            h('input', { id: 'dm-rel-quand', type: 'datetime-local' }),
            [['Dans 2 h', 'h2'], ['Demain 10:00', 'demain'], ['Dans 48 h', 'h48']].map(([libelle, k]) =>
              h('button', { type: 'button', class: 'btn btn-fantome btn-petit', 'data-action': 'relance-raccourci', 'data-quand': k, texte: libelle }))),
          h('label', { for: 'dm-rel-texte', texte: 'Texte : rappel pour l\'équipe, ou message au client' }),
          h('textarea', { id: 'dm-rel-texte', rows: '2' }),
          h('label', { class: 'case' }, h('input', { type: 'checkbox', id: 'dm-rel-message', disabled: !d.compte }),
            ' Envoyer ce texte au client à l\'échéance, s\'il n\'a pas répondu d\'ici là'),
          h('div', { class: 'boutons' }, h('button', { type: 'submit', class: 'btn btn-secondaire btn-petit', texte: 'Programmer la relance' })))),
      d.socle ? section('Accès au socle', acc && acc.actif
        ? h('div', { class: 'panneau-acces' },
          h('p', { class: 'aide', texte: `Ouvert par le propriétaire jusqu'au ${date(acc.jusqua)}${acc.prolonge ? ' (prolongé)' : ''}. Chaque geste est signé avec la clé de session et noté au journal ; la coupure à 40 °C du socle reste active.` }),
          h('h4', { texte: 'Diagnostics' }),
          h('div', { class: 'boutons' }, DIAGNOSTICS.map(([, libelle], i) => h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'acces-cmd', 'data-socle': d.socle, 'data-i': i, texte: libelle }))),
          h('h4', { texte: 'Réglages' }),
          h('p', { class: 'aide', texte: acc.copie ? `Copie des réglages du ${date(acc.copie)}.` : 'Pas encore de copie des réglages.' }),
          h('div', { class: 'boutons' },
            h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'copie', 'data-socle': d.socle, texte: 'Copier les réglages maintenant' }),
            h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'remettre', 'data-socle': d.socle, disabled: !acc.copie, texte: 'Tout remettre comme à la copie' })),
          h('form', { class: 'ligne-ajout', 'data-form': 'transferer', 'data-socle': d.socle, novalidate: true },
            h('label', { class: 'sr-only', for: 'dm-vers', texte: 'Socle de remplacement' }),
            h('input', { id: 'dm-vers', placeholder: 'socle de remplacement (terra…)', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: '11' }),
            h('button', { type: 'submit', class: 'btn btn-secondaire btn-petit', texte: 'Transférer les réglages' })),
          h('h4', { texte: 'Accès' }),
          h('div', { class: 'boutons' },
            h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'prolonger', 'data-socle': d.socle, texte: 'Prolonger de 24 h' }),
            h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'mdp-local', 'data-socle': d.socle, texte: 'Nouveau mot de passe de la page locale' }),
            h('button', { type: 'button', class: 'btn btn-danger btn-petit', 'data-action': 'fermer-acces', 'data-socle': d.socle, texte: 'Fermer l\'accès' })),
          sortie ? h('div', {}, h('h4', { texte: `Dernier résultat : ${sortie.libelle} (${date(sortie.t)})` }),
            h('pre', { class: 'bloc-texte sortie-support', tabindex: '0', texte: sortie.texte })) : null)
        : h('div', {},
          h('p', { class: 'aide', texte: d.demandeAcces ? `Accès demandé au propriétaire le ${date(d.demandeAcces)} : il l'accorde (24 h) ou le refuse depuis son application.` : 'Fermé. Le propriétaire l\'ouvre depuis son application ; on peut le lui demander (il reçoit une notification).' }),
          h('div', { class: 'boutons' }, h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'demander-acces', 'data-n': d.n, texte: d.demandeAcces ? 'Redemander l\'accès' : 'Demander l\'accès au propriétaire' })))) : null,
      d.socle ? section('Frise du socle', fr ? frise(fr.frise) : h('p', { class: 'aide', texte: 'Frise indisponible.' })) : null);
  }

  async function ficheCompte(login, ouvrir = true) {
    const x = await admin('GET', `/api/admin/utilisateurs/${encodeURIComponent(login)}`);
    etat.fiche = { type: 'compte', id: x.login };
    if (!ouvrir && !$('#fiche').open) return;
    const moiMeme = etat.session && etat.session.type === 'compte' && etat.session.qui.toLowerCase() === x.login.toLowerCase();
    const corps = ouvrirFiche(pii(x.login));
    corps.append(
      h('span', { class: 'badges' }, badge(x.type === 'email' ? 'compte par e-mail' : 'compte à mot de passe', 'neutre'), x.admin ? badge('administrateur', 'warn') : null,
        x.support ? badge('support', 'warn') : null, x.atelier && !x.admin ? badge('atelier', 'warn') : null, moiMeme ? badge('vous', 'ok') : null),
      stat([['créé', date(x.cree)], ['dernière connexion', depuis(x.derniereConnexion)], ['sessions ouvertes', nombre(x.sessions)],
        ['clés d\'accès', nombre(x.cles)], ['téléphones notifiés', nombre(x.notificationsPush.length)], ['référence au journal', x.reference]]),
      section('Socles',
        x.soclesDetail.length ? h('ul', { class: 'liste-actions' }, x.soclesDetail.map(sx => h('li', {},
          h('span', {}, lienSocle(sx.id), ' ', badgesSocle(sx)),
          h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'detacher', 'data-socle': sx.id, 'data-login': x.login, texte: 'Détacher' }))))
          : h('p', { class: 'aide', texte: 'Aucun socle rattaché.' }),
        h('form', { class: 'ligne-ajout', 'data-form': 'rattacher-socle', 'data-login': x.login, novalidate: true },
          h('label', { class: 'sr-only', for: 'rattacher-socle', texte: 'Socle à rattacher' }),
          h('input', { id: 'rattacher-socle', placeholder: 'terraA1B2C3', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: '11' }),
          h('button', { type: 'submit', class: 'btn btn-secondaire btn-petit', texte: 'Rattacher' }))),
      section('Clés d\'accès', x.clesAcces.length ? h('ul', { class: 'liste-actions' }, x.clesAcces.map(c => h('li', {},
        h('span', {}, c.nom, h('span', { class: 'discret', texte: `créée ${depuis(c.cree)} · utilisée ${depuis(c.vu)}${c.synchronisee ? ' · synchronisée' : ''}` })),
        h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'retirer-cle', 'data-login': x.login, 'data-cle': c.id, 'data-nom': c.nom, texte: 'Retirer' }))))
        : h('p', { class: 'aide', texte: 'Aucune clé d\'accès.' })),
      section('Sessions', x.sessionsOuvertes.length ? h('ul', { class: 'liste-actions' }, x.sessionsOuvertes.map(se => h('li', {},
        h('span', {}, se.appareil || 'appareil inconnu', h('span', { class: 'discret', texte: `ouverte ${depuis(se.ouverte)} · expire le ${date(se.expire)}` })))))
        : h('p', { class: 'aide', texte: 'Aucune session ouverte.' }),
      x.sessionsOuvertes.length ? h('div', { class: 'boutons' }, h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'fermer-sessions', 'data-login': x.login, texte: moiMeme ? 'Fermer toutes mes sessions (dont celle-ci)' : 'Déconnecter partout' })) : null),
      section('Actions', h('div', { class: 'boutons' },
        moiMeme && x.admin ? null : h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'basculer-admin', 'data-login': x.login, 'data-admin': x.admin ? '0' : '1',
          texte: x.admin ? 'Retirer les droits d\'administration' : 'Donner les droits d\'administration' }),
        x.admin ? null : h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'basculer-support', 'data-login': x.login, 'data-support': x.support ? '0' : '1',
          texte: x.support ? 'Retirer le rôle support' : 'Donner le rôle support' }),
        x.admin ? null : h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'basculer-atelier', 'data-login': x.login, 'data-atelier': x.atelier ? '0' : '1',
          texte: x.atelier ? 'Retirer le rôle atelier' : 'Donner le rôle atelier' }),
        x.type === 'motdepasse' ? h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'reinitialiser', 'data-login': x.login, texte: 'Réinitialiser le mot de passe' }) : null,
        h('button', { type: 'button', class: 'btn btn-secondaire btn-petit', 'data-action': 'exporter-compte', 'data-login': x.login, texte: 'Exporter ses données (RGPD)' }),
        moiMeme ? null : h('button', { type: 'button', class: 'btn btn-danger btn-petit', 'data-action': 'supprimer-compte', 'data-login': x.login, texte: 'Effacer le compte' }))),
      section('Journal', x.journal.length ? h('ol', { class: 'journal-console' }, x.journal.map(ligneJournal)) : h('p', { class: 'aide', texte: 'Rien au journal pour ce compte.' })));
  }

  // ------------------------------------------------------------------ confirmation, secret
  // Une confirmation, avec ou sans référence à taper.
  function confirmer({ titre, texte, reference = null, bouton }) {
    return new Promise(resoudre => {
      const d = $('#confirmer'), saisie = $('#confirmer-saisie'), ok = $('#confirmer-ok');
      remplir($('#confirmer-titre'), titre);
      remplir($('#confirmer-texte'), texte);
      remplir(ok, bouton);
      saisie.value = '';
      $('#confirmer-label').hidden = saisie.hidden = !reference;
      remplir($('#confirmer-label'), reference ? `Pour confirmer, taper « ${reference} »` : '');
      const juste = () => !reference || saisie.value.trim().toLowerCase() === reference.toLowerCase();
      ok.disabled = !juste();
      const surSaisie = () => { ok.disabled = !juste(); };
      const fin = r => { saisie.removeEventListener('input', surSaisie); d.removeEventListener('close', surFermeture); $('#form-confirmer').onsubmit = null; $('[data-action="annuler-confirmation"]').onclick = null; if (d.open) d.close(); resoudre(r); };
      const surFermeture = () => fin(false);
      saisie.addEventListener('input', surSaisie);
      d.addEventListener('close', surFermeture);
      $('#form-confirmer').onsubmit = e => { e.preventDefault(); if (juste()) fin(true); };
      $('[data-action="annuler-confirmation"]').onclick = () => fin(false);
      d.showModal();
      (reference ? saisie : ok).focus();
    });
  }

  function montrerSecret({ titre, aide, valeur }) {
    return new Promise(resoudre => {
      const d = $('#secret');
      remplir($('#secret-titre'), titre);
      remplir($('#secret-aide'), aide);
      remplir($('#secret-valeur'), valeur);
      const fin = () => { d.removeEventListener('close', fin); vider($('#secret-valeur')); resoudre(undefined); };
      d.addEventListener('close', fin);
      d.showModal();
    });
  }

  // Une partie de la console seule, telle qu'affichée (courbes, chronologie lue,
  // sections ouvertes le temps de l'impression) : le navigateur en fait un PDF.
  function imprimer(classe, racine) {
    document.body.classList.add(classe);
    const details = $$(`${racine} details:not(.json-ligne)`);
    for (const d of details) { d.dataset.avantImpression = String(d.open); d.open = true; }
    const fin = () => {
      document.body.classList.remove(classe);
      for (const d of details) { if (d.dataset.avantImpression === 'false') d.open = false; delete d.dataset.avantImpression; }
      window.removeEventListener('afterprint', fin);
    };
    window.addEventListener('afterprint', fin);
    window.print();
  }

  function commandeAppareil(r) {
    const tcp = (etat.infos && etat.infos.mqtt && etat.infos.mqtt.tcp) || 1883;
    return `mqtt ${location.hostname} ${tcp} ${r.id} ${r.motDePasse}`;
  }

  // ------------------------------------------------------------------ actions
  async function actualiser() {
    await charger(etat.onglet);
    if (etat.fiche && $('#fiche').open) await rouvrirFiche();
  }

  const actions = {
    async 'renouveler-appareil'(el) {
      const id = el.dataset.id;
      if (!await confirmer({ titre: `Changer le mot de passe de ${id} ?`, texte: 'L\'ancien cesse aussitôt de valoir : le socle se déconnecte jusqu\'à ce qu\'il reçoive le nouveau par sa console série (USB).', bouton: 'Changer' })) return;
      const r = await admin('POST', `/api/admin/appareils/${id}/renouveler`);
      await montrerSecret({ titre: `Nouveau mot de passe de ${id}`, aide: 'À donner au socle par sa console série. Il ne sera plus affiché.', valeur: `${r.motDePasse}\n\nSur la console du socle :\n${commandeAppareil(r)}` });
      await actualiser();
    },
    async 'retirer-appareil'(el) {
      const id = el.dataset.id;
      if (!await confirmer({ titre: `Retirer le compte d'appareil de ${id} ?`, texte: 'Le socle ne pourra plus se connecter à ce serveur, et il est détaché de tous ses propriétaires.', reference: id, bouton: 'Retirer' })) return;
      await admin('DELETE', `/api/admin/appareils/${id}`, { confirmation: id });
      message(`Compte d'appareil ${id} retiré.`);
      await actualiser();
    },
    async 'creer-appareil'(el) { await creerAppareil(el.dataset.id); },
    async 'nouveau-jeton'() { basculerFormulaire('#form-nouveau-jeton', '[data-action="nouveau-jeton"]', '#n-jeton'); },
    async 'retirer-jeton'(el) {
      if (!await confirmer({ titre: `Retirer le jeton « ${el.dataset.nom} » ?`, texte: 'L\'outil qui s\'en sert ne pourra plus rien lire.', bouton: 'Retirer' })) return;
      await admin('DELETE', `/api/admin/jetons/${el.dataset.id}`);
      message(`Jeton « ${el.dataset.nom} » retiré.`);
      await actualiser();
    },
    async 'detacher'(el) {
      const id = el.dataset.socle, login = el.dataset.login;
      if (!await confirmer({ titre: `Détacher ${id} ?`, texte: `Le compte ${pii(login)} ne verra plus ce socle.`, bouton: 'Détacher' })) return;
      await admin('DELETE', `/api/admin/socles/${id}/proprietaires/${encodeURIComponent(login)}`);
      message(`${id} détaché.`);
      await actualiser();
    },
    async 'retirer-cle'(el) {
      if (!await confirmer({ titre: 'Retirer cette clé d\'accès ?', texte: `« ${el.dataset.nom} » ne permettra plus de se connecter (téléphone perdu, par exemple).`, bouton: 'Retirer' })) return;
      await admin('DELETE', `/api/admin/utilisateurs/${encodeURIComponent(el.dataset.login)}/cles/${el.dataset.cle}`);
      message('Clé d\'accès retirée.');
      await actualiser();
    },
    async 'fermer-sessions'(el) {
      const login = el.dataset.login;
      if (!await confirmer({ titre: 'Fermer toutes les sessions ?', texte: 'Le compte devra se reconnecter sur chacun de ses appareils.', bouton: 'Fermer les sessions' })) return;
      const r = await admin('POST', `/api/admin/utilisateurs/${encodeURIComponent(login)}/sessions/fermer`);
      message(`${r.fermees} session(s) fermée(s).`);
      if (etat.session && etat.session.type === 'compte' && etat.session.qui.toLowerCase() === login.toLowerCase()) { sortir('Vos sessions ont été fermées.'); return; }
      await actualiser();
    },
    async 'basculer-admin'(el) {
      const donner = el.dataset.admin === '1', login = el.dataset.login;
      if (!await confirmer({ titre: donner ? 'Donner les droits d\'administration ?' : 'Retirer les droits d\'administration ?',
        texte: donner ? `${pii(login)} pourra ouvrir cette console et tout y faire.` : `${pii(login)} n'aura plus accès à cette console.`, bouton: donner ? 'Donner les droits' : 'Retirer les droits' })) return;
      await admin('POST', `/api/admin/utilisateurs/${encodeURIComponent(login)}/admin`, { admin: donner });
      message(donner ? 'Droits donnés.' : 'Droits retirés.');
      await actualiser();
    },
    async 'reinitialiser'(el) {
      const login = el.dataset.login;
      if (!await confirmer({ titre: 'Réinitialiser le mot de passe ?', texte: 'Un nouveau mot de passe est tiré ; l\'ancien et toutes les sessions tombent.', bouton: 'Réinitialiser' })) return;
      const r = await admin('POST', `/api/admin/utilisateurs/${encodeURIComponent(login)}/mot-de-passe`);
      await montrerSecret({ titre: 'Nouveau mot de passe', aide: `Pour ${pii(login)}. À lui transmettre par un canal sûr ; il ne sera plus affiché.`, valeur: r.motDePasse });
      await actualiser();
    },
    async 'exporter-compte'(el) {
      const d = await admin('GET', `/api/admin/utilisateurs/${encodeURIComponent(el.dataset.login)}/export`);
      telecharger('terrariums-compte.json', JSON.stringify(d, null, 2), 'application/json');
      message('Export téléchargé (noté au journal).');
    },
    async 'supprimer-compte'(el) {
      const login = el.dataset.login;
      if (!await confirmer({ titre: 'Effacer ce compte ?', texte: 'Le compte, ses sessions, ses clés d\'accès et ses notifications disparaissent, ainsi que l\'historique des socles qui n\'ont plus aucun propriétaire. C\'est définitif.', reference: login, bouton: 'Effacer définitivement' })) return;
      const r = await admin('DELETE', `/api/admin/utilisateurs/${encodeURIComponent(login)}`, { confirmation: login });
      $('#fiche').close();
      message(`Compte effacé${r.historiquesEffaces ? ` (${r.historiquesEffaces} historique(s) de socle effacé(s))` : ''}.`);
      await charger(etat.onglet);
    },
    async 'lire-rapport'(el) {
      const nom = el.dataset.nom;
      const r = await admin('GET', `/api/admin/rapports/${encodeURIComponent(nom)}`, undefined, { brut: true });
      const texte = await r.text();
      etat.lecture = { nom, texte };
      const x = etat.rapports.find(y => y.nom === nom);
      remplir($('#lecture-titre'), `Rapport du ${x ? date(x.date) : nom}`);
      remplir($('#lecture-texte'), texte);
      $('#lecture').showModal();
    },
    async 'telecharger-lecture'() { if (etat.lecture) telecharger(etat.lecture.nom, etat.lecture.texte, 'text/plain'); },
    async 'supprimer-lecture'() {
      const l = etat.lecture;
      if (!l) return;
      if (!await confirmer({ titre: 'Supprimer ce rapport ?', texte: 'Il disparaît du serveur.', bouton: 'Supprimer' })) return;
      await admin('DELETE', `/api/admin/rapports/${encodeURIComponent(l.nom)}`);
      $('#lecture').close();
      message('Rapport supprimé.');
      await charger('rapports');
    },
    async 'fermer-lecture'() { $('#lecture').close(); },
    async 'fermer-fiche'() { $('#fiche').close(); },
    async 'actualiser-fiche'() { if (etat.fiche) await rouvrirFiche(); },
    async 'exporter-journal'() {
      const p = paramsJournal();
      const r = await admin('GET', `/api/admin/audit/export${p ? '?' + p : ''}`, undefined, { brut: true });
      telecharger('terrariums-audit.ndjson', await r.text(), 'application/x-ndjson');
      message('Journal exporté.');
      await chargerJournal();
    },
    async 'copier-secret'() {
      try { await navigator.clipboard.writeText($('#secret-valeur').textContent.split('\n')[0]); message('Copié.'); }
      catch (e) { message('Copie refusée par le navigateur : sélectionner le texte.', true); }
    },
    async 'fermer-secret'() { $('#secret').close(); },
    async 'nouveau-compte'() { basculerFormulaire('#form-nouveau-compte', '[data-action="nouveau-compte"]', '#n-login'); },
    async 'nouvelle-demande'() { basculerFormulaire('#form-nouvelle-demande', '[data-action="nouvelle-demande"]', '#nd-socle'); },
    // Depuis une alerte : le formulaire de la demande, prérempli, à relire avant l'envoi.
    async 'ouvrir-demande'(el) {
      if ($('#fiche').open) $('#fiche').close();
      onglet('support', false);
      const f = $('#form-nouvelle-demande');
      if (f.hidden) basculerFormulaire('#form-nouvelle-demande', '[data-action="nouvelle-demande"]', '#nd-socle');
      /** @type {HTMLInputElement} */ ($('#nd-socle')).value = el.dataset.socle || '';
      /** @type {HTMLSelectElement} */ ($('#nd-gravite')).value = el.dataset.gravite || 'normale';
      /** @type {HTMLTextAreaElement} */ ($('#nd-texte')).value = el.dataset.texte
        ? `Bonjour,\n\nVotre socle ${el.dataset.socle} nous signale : ${el.dataset.texte}. Nous aimerions vérifier cela avec vous : pouvez-vous nous ouvrir l'accès depuis l'application (rubrique Service, « Autoriser le support ») ?\n\nL'équipe Terrariums`
        : '';
      $('#nd-texte').focus();
    },
    async 'reponses-types'(el) {
      const p = $('#panneau-reponses');
      p.hidden = !p.hidden;
      el.setAttribute('aria-expanded', String(!p.hidden));
      if (!p.hidden) { await chargerReponses(); $('#rt-titre').focus(); }
    },
    'reponse-editer'(el) {
      const r = etat.reponses.find(x => String(x.id) === el.dataset.id);
      if (!r) return;
      /** @type {HTMLInputElement} */ ($('#rt-id')).value = String(r.id);
      /** @type {HTMLInputElement} */ ($('#rt-titre')).value = r.titre;
      /** @type {HTMLTextAreaElement} */ ($('#rt-texte')).value = r.texte;
      remplir($('#rt-titre-form'), `Modifier « ${r.titre} »`);
      $('#rt-titre').focus();
    },
    'reponse-vider'() { viderFormulaireReponse(); },
    async 'reponse-supprimer'(el) {
      const r = etat.reponses.find(x => String(x.id) === el.dataset.id);
      if (!r || !await confirmer({ titre: `Supprimer « ${r.titre} » ?`, texte: 'La réponse type disparaît pour toute l\'équipe.', bouton: 'Supprimer' })) return;
      await admin('DELETE', `/api/admin/support/reponses/${r.id}`);
      message('Réponse type supprimée.');
      await chargerReponses();
    },
    'relance-raccourci'(el) {
      const d = new Date();
      if (el.dataset.quand === 'h2') d.setHours(d.getHours() + 2);
      else if (el.dataset.quand === 'h48') d.setHours(d.getHours() + 48);
      else { d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); }
      const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      /** @type {HTMLInputElement} */ ($('#dm-rel-quand')).value = local;
    },
    async 'annuler-relance'(el) {
      await admin('DELETE', `/api/admin/support/demandes/${el.dataset.n}/relance`);
      message('Relance retirée.');
      await actualiser();
    },
    async 'demander-acces'(el) {
      await admin('POST', `/api/admin/support/demandes/${el.dataset.n}/demander-acces`);
      message('Demande d\'accès envoyée au propriétaire.');
      await actualiser();
    },
    async 'acces-cmd'(el) {
      const [action, libelle, params, question] = /** @type {[string, string, Record<string, any>, string?]} */ (DIAGNOSTICS[+el.dataset.i]);
      const id = el.dataset.socle;
      if (question && !await confirmer({ titre: libelle, texte: question, bouton: 'Lancer' })) return;
      const r = await admin('POST', `/api/admin/support/acces/${id}/commande`, { action, ...params });
      etat.sortie[id] = { libelle, t: new Date().toISOString(), texte: (r.ok ? '' : 'REFUS : ') + (r.ok ? texteSortie(r) : (r.erreur || 'refusé')) };
      message(r.ok ? `${libelle} : fait.` : `${libelle} : ${r.erreur || 'refusé'}`, !r.ok);
      await actualiser();
    },
    async 'copie'(el) {
      const r = await admin('POST', `/api/admin/support/acces/${el.dataset.socle}/copie`);
      message(`Réglages copiés (${date(r.copie)}).`);
      await actualiser();
    },
    async 'remettre'(el) {
      const id = el.dataset.socle;
      if (!await confirmer({ titre: 'Tout remettre comme à la copie ?', texte: 'Les réglages du socle (zones, réglages généraux, sondes) redeviennent ceux de la copie. Tout ou rien.', reference: id, bouton: 'Tout remettre' })) return;
      const r = await admin('POST', `/api/admin/support/acces/${id}/remettre`, { confirmation: id });
      etat.sortie[id] = { libelle: 'Tout remettre', t: new Date().toISOString(), texte: r.message || 'Réglages remis.' };
      message('Réglages remis comme à la copie.');
      await actualiser();
    },
    async 'prolonger'(el) {
      const r = await admin('POST', `/api/admin/support/acces/${el.dataset.socle}/prolonger`, { heures: 24 });
      message(`Accès prolongé jusqu'au ${date(r.jusqua)} ; le propriétaire est prévenu.`);
      await actualiser();
    },
    // Le propriétaire a perdu le mot de passe de sa page locale (HX3) : le socle
    // en tire un nouveau, rendu masqué au serveur, montré ici une fois.
    async 'mdp-local'(el) {
      const id = el.dataset.socle;
      if (!await confirmer({ titre: 'Nouveau mot de passe pour la page locale ?', texte: 'Le socle en tire un nouveau : l\'ancien ne vaut plus, les sessions ouvertes sur la page locale se ferment, et son journal le dit. Il faudra le transmettre au propriétaire. Firmware 3.6 au moins.', bouton: 'Changer le mot de passe' })) return;
      const r = await admin('POST', `/api/admin/support/acces/${id}/commande`, { action: 'motdepasse-local' });
      if (!r.ok) {
        message(`Mot de passe de la page locale : ${r.erreur || 'refusé'}`, true);
        return;
      }
      await montrerSecret({ titre: `Page locale de ${id}`, aide: `${r.coffre ? 'Gardé aussi au coffre (prototype marqué « garder »).' : 'Le serveur ne le garde pas.'} À transmettre au propriétaire par un canal sûr ; il ne sera plus affiché.`,
        valeur: `${r.motDePasse}\n\nUtilisateur de la page locale : ${r.utilisateur}` });
    },
    async 'fermer-acces'(el) {
      if (!await confirmer({ titre: 'Fermer l\'accès au socle ?', texte: 'La clé de session est effacée ; il faudra que le propriétaire rouvre l\'accès pour toute autre intervention.', bouton: 'Fermer l\'accès' })) return;
      await admin('POST', `/api/admin/support/acces/${el.dataset.socle}/fermer`);
      message('Accès fermé ; le propriétaire est prévenu.');
      await actualiser();
    },
    async 'basculer-support'(el) {
      const donner = el.dataset.support === '1', login = el.dataset.login;
      await admin('POST', `/api/admin/utilisateurs/${encodeURIComponent(login)}/support`, { support: donner });
      message(donner ? 'Rôle support donné.' : 'Rôle support retiré.');
      etat.equipe = null;
      await actualiser();
    },
    async 'basculer-atelier'(el) {
      const donner = el.dataset.atelier === '1', login = el.dataset.login;
      if (donner && !await confirmer({ titre: 'Donner le rôle atelier ?', texte: `${pii(login)} pourra se connecter à la page Atelier, créer les comptes d'appareil des socles qu'il monte (jamais ceux des clients) et piloter les socles en cours de montage. Ni la console, ni les comptes, ni les clients.`, bouton: 'Donner le rôle' })) return;
      await admin('POST', `/api/admin/utilisateurs/${encodeURIComponent(login)}/atelier`, { atelier: donner });
      message(donner ? 'Rôle atelier donné.' : 'Rôle atelier retiré.');
      await actualiser();
    },
    async 'nouvel-appareil'() { basculerFormulaire('#form-nouvel-appareil', '[data-action="nouvel-appareil"]', '#n-appareil'); },
    // --- suivi complet ---
    async 'suivi-nouveau'() { basculerFormulaire('#form-suivi', '[data-action="suivi-nouveau"]', '#sv-socle'); },
    async 'suivi-fermer'() { fermerSuivi(); vueSuivi(); const t = $('#t-suivi'); t.setAttribute('tabindex', '-1'); t.focus(); },
    async 'suivi-fiche'(el) { await ficheSocle(el.dataset.id); },
    async 'suivi-voir'(el) { $('#fiche').close(); onglet('suivi', false); await ouvrirSuivi(el.dataset.id); },
    async 'graphe-export'(el) {
      const g = etat.graphe, format = el.dataset.format;
      if (!g) return;
      const { de, a } = bornesGraphe(g);
      const r = await admin('GET', `/api/admin/socles/${g.id}/historique?depuis=${de}&jusqua=${a}&pas=60&format=${format}`, undefined, { brut: true });
      const jour = sec => new Date(sec * 1000).toISOString().slice(0, 10);
      telechargerBlob(`historique-${g.id}-${jour(de)}-${jour(a)}.${format}`, await r.blob());
    },
    async 'graphe-rejouer'(el) {
      const g = etat.graphe;
      if (!g || !g.boite) return;
      if (g.rejeu) { arreterRejeu(g); return; }
      const zone = g.boite.querySelector('.zone-graphe');
      const c = zone && zone._survol;
      if (!c || c.points.length < 2) return;
      let i = c.cle === null || pointProche(c.points, c.cle) >= c.points.length - 1 ? 0 : pointProche(c.points, c.cle);
      const saut = Math.max(1, Math.round(c.points.length / 600));
      g.rejeu = setInterval(() => {
        const cc = zone._survol;
        if (!cc || !zone.isConnected) { arreterRejeu(g); return; }
        i = Math.min(cc.points.length - 1, i + saut);
        cc.cle = cc.points[i][0];
        cc.clavier = true;
        majSurvol(zone);
        if (i >= cc.points.length - 1) arreterRejeu(g);
      }, 100);
      el.setAttribute('aria-pressed', 'true');
      remplir(el, 'Arrêter');
    },
    async 'graphe-rapatrier'(el) {
      const g = etat.graphe;
      if (!g) return;
      const dire = t => { g.rapatriement = t; const e = g.boite && g.boite.querySelector('.etat-rapatriement'); if (e) remplir(e, t); };
      let t = await admin('POST', `/api/admin/socles/${g.id}/historique/rapatrier`, {});
      dire('Demandé au socle…');
      for (let i = 0; i < 400 && t && (t.etat === 'en attente' || t.etat === 'en cours'); i++) {
        await new Promise(r => setTimeout(r, 1500));
        t = await admin('GET', `/api/admin/socles/${g.id}/historique/rapatrier`);
        if (t && t.etat === 'en cours') dire(`Lecture du socle : ${t.fenetres} heure(s) lue(s), ${nombre(t.recus)} point(s) reçu(s)…`);
      }
      if (t && t.etat === 'fini') {
        dire(t.ajoutes ? `${nombre(t.ajoutes)} minute(s) rapatriée(s) du socle.${t.manquantApres > 300 ? ` Reste ${duree(t.manquantApres)} sans données : socle éteint, ou sans heure.` : ''}`
          : `Rien à rapatrier : le serveur avait déjà tout ce que garde le socle.${t.manquantApres > 300 ? ` Les ${duree(t.manquantApres)} sans données : socle éteint, ou sans heure.` : ''}`);
        await chargerGraphe(g, true);
        if (g.boite && g.boite.isConnected) dessinerGraphe(g);
      } else dire(`Rapatriement : ${t ? t.erreur || t.etat : 'sans réponse'}.`);
    },
    async 'imprimer-fiche'() { imprimer('impression', '#fiche'); },
    // Le rapport d'un suivi (HE6) : courbes, bilan et compte du jour tels qu'affichés.
    async 'imprimer-suivi'() { imprimer('impression-suivi', '#suivi-detail'); },
    async 'periode-voir'(el) {
      const g = etatGraphe(el.dataset.socle);
      Object.assign(g, { periode: 'dates', deChoisi: Number(el.dataset.de), aChoisi: Number(el.dataset.a), donnees: null, cle: null });
      await ficheSocle(el.dataset.socle);
      const b = g.boite && g.boite.closest('section');
      if (b) b.scrollIntoView({ block: 'start' });
    },
    async 'chrono-plus'() {
      const c = etat.chrono;
      if (!c || !c.suite) return;
      await chargerChrono(c, true);
      dessinerChrono(c);
    },
    // La chronologie entière, avec les filtres choisis, du plus ancien au plus récent.
    async 'chrono-export'(el) {
      const c = etatChrono(el.dataset.id);
      const p = parametresChrono(c, null);
      p.set('format', 'ndjson');
      p.delete('limite');
      const r = await admin('GET', `/api/admin/socles/${c.id}/chronologie?${p}`, undefined, { brut: true });
      telechargerBlob(`chronologie-${c.id}-${new Date().toISOString().slice(0, 10)}.ndjson`, await r.blob());
    },
    // Tout ce que le serveur sait du socle : fiche, chronologie, minutes, atelier (sans aucun secret).
    async 'tout-exporter'(el) {
      const id = el.dataset.id;
      message(`Export de ${id} en cours : chaque minute gardée par le serveur y est, cela peut prendre un moment.`);
      const r = await admin('GET', `/api/admin/socles/${id}/tout`, undefined, { brut: true });
      telechargerBlob(`socle-${id}-tout-${new Date().toISOString().slice(0, 10)}.ndjson`, await r.blob());
      message(`Export de ${id} prêt.`);
    },
    async 'plantages-lire'(el) {
      const id = el.dataset.id;
      const r = await admin('GET', `/api/admin/socles/${id}/plantages`);
      const boite = el.closest('.plantages-socle');
      if (!boite) return;
      remplir(boite, r.plantages.length ? h('div', { class: 'table-defile', tabindex: '0', role: 'region', 'aria-label': 'Plantages gardés par le socle' },
        h('table', { class: 'table-console' },
          h('thead', {}, h('tr', {}, ['Dernier signe', 'En marche depuis', 'Pendant', 'Cause', 'Coredump', 'Version'].map(t => h('th', { scope: 'col', texte: t })))),
          h('tbody', {}, r.plantages.slice().reverse().map(p => h('tr', {},
            h('td', { texte: p.t ? new Date(p.t * 1000).toLocaleString('fr-FR') : 'heure inconnue' }), h('td', { texte: duree(p.marche) }),
            h('td', { texte: p.etape || '—' }), h('td', { texte: p.reset || '—' }), h('td', { class: 'extrait', texte: p.resume || '—' }), h('td', { texte: p.version || '—' }))))),
          h('p', { class: 'discret', texte: r.archives ? `${r.archives} nouveau(x) plantage(s) archivé(s) à la chronologie du socle.` : 'Tous déjà archivés à la chronologie du socle.' }))
        : h('p', { class: 'aide', texte: 'Le socle ne garde aucun plantage.' }));
    },
    async 'coffre-voir'(el) {
      const id = el.dataset.id;
      if (!await confirmer({ titre: `Afficher les mots de passe de ${id} ?`, texte: 'La lecture entre au journal d\'audit, à ton nom.', bouton: 'Afficher' })) return;
      const r = (await admin('GET', `/api/atelier/socles/${id}/secrets`)).secrets;
      const lignes = [];
      if (r.web) lignes.push(`Page locale : ${r.web.utilisateur} / ${r.web.motDePasse}`);
      if (r.code) lignes.push(`Code d'appairage : ${r.code.match(/.{1,6}/g).join('-')}`);
      if (r.ap) lignes.push(`Wi-Fi d'installation : ${r.ap.ssid} / ${r.ap.motDePasse}`);
      if (r.illisibles.length) lignes.push(`Illisibles (jeton d'administration changé depuis) : ${r.illisibles.join(', ')}`);
      await montrerSecret({ titre: `Mots de passe de ${id}`, aide: 'Tels que le poste de montage les a versés au coffre. Ils ne restent pas affichés.', valeur: lignes.join('\n') });
    },
    async 'coffre-effacer'(el) {
      const id = el.dataset.id;
      if (!await confirmer({ titre: `Effacer du coffre les mots de passe de ${id} ?`, texte: 'Ils ne resteront que sur l\'étiquette du socle et dans le navigateur du poste qui l\'a monté.', reference: id, bouton: 'Effacer' })) return;
      await admin('DELETE', `/api/atelier/socles/${id}/secrets`);
      message(`Mots de passe de ${id} effacés du coffre.`);
      await actualiser();
    },
    async 'suivi-commencer'(el) {
      const id = el.dataset.id;
      await admin('POST', `/api/admin/suivi/${id}`, {});
      message(`${id} est suivi : tout ce qu'il échange est gardé.`);
      $('#fiche').close();
      onglet('suivi', false);
      await chargerSuivi();
      await ouvrirSuivi(id);
    },
    async 'suivi-arreter'(el) {
      const id = el.dataset.id;
      if (!await confirmer({ titre: `Arrêter le suivi de ${id} ?`, texte: 'Plus rien ne sera gardé ; ce qui l\'a été reste lisible et exportable. Un socle en suivi rapproché continue d\'envoyer ses relevés jusqu\'à son échéance (« suivi off » sur sa console série l\'en dispense), mais le serveur ne les garde plus tant que le suivi n\'est pas repris ici.', bouton: 'Arrêter' })) return;
      await admin('DELETE', `/api/admin/suivi/${id}`);
      message(`Suivi de ${id} arrêté.`);
      debrancherFlux();
      await chargerSuivi();
    },
    async 'suivi-reprendre'(el) {
      const id = el.dataset.id;
      await admin('POST', `/api/admin/suivi/${id}`, {});
      message(`Suivi de ${id} repris.`);
      await chargerSuivi();
      await ouvrirSuivi(id);
    },
    async 'suivi-effacer'(el) {
      const id = el.dataset.id;
      if (!await confirmer({ titre: `Effacer le suivi de ${id} ?`, texte: 'Tout ce qui a été gardé pour ce socle est effacé (entrées, statistiques par jour), et le suivi s\'arrête. Sans retour : exporter d\'abord ce qui doit rester.', reference: id, bouton: 'Effacer' })) return;
      await admin('DELETE', `/api/admin/suivi/${id}?donnees=1`);
      message(`Suivi de ${id} effacé.`);
      fermerSuivi();
      await chargerSuivi();
    },
    async 'suivi-rapproche'(el) {
      const id = el.dataset.id;
      const r = await admin('POST', `/api/admin/support/acces/${id}/commande`, { action: 'suivi', periode: 5, jours: 35 });
      message(r.ok ? 'Relevé toutes les 5 secondes activé pour 35 jours.' : `Refusé par le socle : ${r.erreur || 'raison inconnue'}`, !r.ok);
      await chargerDetailSuivi(false);
    },
    async 'suivi-exporter'() {
      const id = etat.suivi.id;
      const de = /** @type {HTMLSelectElement} */ ($('#sv-ex-periode')).value, format = /** @type {HTMLSelectElement} */ ($('#sv-ex-format')).value;
      const leger = /** @type {HTMLInputElement} */ ($('#sv-ex-leger')).checked;
      message('Préparation de l\'export… (un mois complet peut prendre une minute)');
      const r = await admin('GET', `/api/admin/suivi/${id}/export?de=${encodeURIComponent(de)}${format === 'ndjson' ? '&format=ndjson' : ''}${leger ? '&sauf=suivi' : ''}`, undefined, { brut: true });
      const nom = (/filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '') || [])[1] || `suivi-${id}.${format}`;
      const blob = await r.blob();
      telechargerBlob(nom, blob);
      message(`Export téléchargé : ${octets(blob.size)}.`);
    },
    async 'suivi-bilan-json'() {
      const id = etat.suivi.id;
      const b = await admin('GET', `/api/admin/suivi/${id}/bilan?de=${debutBilan()}`);
      telecharger(`bilan-${id}-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(b, null, 1), 'application/json');
    },
    async 'suivi-pause'(el) {
      const sv = etat.suivi;
      sv.pause = !sv.pause;
      el.setAttribute('aria-pressed', String(sv.pause));
      remplir(el, sv.pause ? 'Reprendre' : 'Figer');
      if (!sv.pause) await chargerFil();
    },
    async 'annuler-code'() { $('#form-code').hidden = true; $('#form-compte').hidden = false; erreurConnexion(''); $('#c-login').focus(); }
  };

  function basculerFormulaire(sel, boutons, champ) {
    const f = $(sel);
    f.hidden = !f.hidden;
    for (const b of $$(boutons)) if (b.hasAttribute('aria-expanded')) b.setAttribute('aria-expanded', String(!f.hidden));
    if (!f.hidden) $(champ).focus();
  }

  async function creerJeton(nom, jours) {
    const r = await admin('POST', '/api/admin/jetons', { nom, jours });
    await montrerSecret({ titre: `Jeton d'API « ${r.nom} »`, aide: 'À donner à l\'outil qui lira le serveur (en-tête « Authorization: Bearer … »). Il ne sera plus affiché : le serveur n\'en garde que l\'empreinte.', valeur: r.jeton });
    await actualiser();
  }

  async function creerAppareil(id) {
    const r = await admin('POST', '/api/admin/appareils', { id });
    await montrerSecret({ titre: `Compte d'appareil ${r.id}`, aide: 'Le mot de passe MQTT du socle, à lui donner par sa console série (USB). Il ne sera plus affiché.', valeur: `${r.motDePasse}\n\nSur la console du socle :\n${commandeAppareil(r)}` });
    await actualiser();
  }

  // ------------------------------------------------------------------ événements
  document.addEventListener('click', e => {
    const el = /** @type {HTMLButtonElement} */ (/** @type {HTMLElement} */ (e.target).closest('button, [data-aller]'));
    if (!el) return;
    if (el.dataset.mode) { mode(el.dataset.mode); return; }
    if (el.dataset.onglet) { onglet(el.dataset.onglet); return; }
    if (el.dataset.aller) {
      const [o, f] = el.dataset.aller.split(':');
      const groupe = o === 'support' ? 'demandes' : o;
      if (f) { etat.filtres[groupe] = f; for (const b of $$(`[data-filtres="${groupe}"] [data-filtre]`)) b.setAttribute('aria-pressed', String(b.dataset.filtre === f)); }
      onglet(o);
      return;
    }
    if (el.dataset.filtre) {
      const groupe = /** @type {HTMLElement} */ (el.closest('[data-filtres]')).dataset.filtres;
      etat.filtres[groupe] = el.dataset.filtre;
      garderFiltres();
      for (const b of el.parentElement.querySelectorAll('[data-filtre]')) b.setAttribute('aria-pressed', String(b === el));
      if (groupe === 'demandes') chargerSupport().catch(echec);
      else (groupe === 'socles' ? vueSocles : vueComptes)();
      return;
    }
    if (el.dataset.suivi) { ouvrirSuivi(el.dataset.suivi).catch(echec); return; }
    if (el.dataset.periodeSuivi || el.dataset.bilanSuivi || el.dataset.filSuivi) {
      const sv = etat.suivi;
      for (const b of el.parentElement.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === el));
      if (el.dataset.periodeSuivi) { sv.periode = el.dataset.periodeSuivi; chargerSerie().catch(echec); }
      else if (el.dataset.bilanSuivi) { sv.bilanPeriode = el.dataset.bilanSuivi; chargerBilan().catch(echec); }
      else { sv.filtre = el.dataset.filSuivi; chargerFil().catch(echec); }
      return;
    }
    if (el.dataset.periodeSocle) {
      const g = etat.graphe;
      if (!g) return;
      g.periode = el.dataset.periodeSocle;
      g.cle = null;
      for (const b of el.parentElement.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === el));
      const afficher = g.boite && g.boite.querySelector('.dates-graphe [type="submit"]');
      if (afficher) afficher.setAttribute('aria-pressed', 'false');
      chargerGraphe(g, true).then(() => { if (g.boite && g.boite.isConnected) dessinerGraphe(g); }).catch(echec);
      return;
    }
    if (el.dataset.sourceChrono) {
      const c = etat.chrono;
      if (!c) return;
      c.source = el.dataset.sourceChrono;
      etat.filtres.chrono = c.source;
      garderFiltres();
      c.plus = false;
      const dehors = c.boite && !c.boite.contains(el);
      chargerChrono(c).then(() => { dessinerChrono(c); if (dehors && c.boite) c.boite.scrollIntoView({ block: 'start' }); }).catch(echec);
      return;
    }
    if (el.dataset.demande && !el.dataset.action) { ficheDemande(el.dataset.demande).catch(echec); return; }
    if (el.dataset.socle && el.classList.contains('lien')) { ficheSocle(el.dataset.socle).catch(echec); return; }
    if (el.dataset.compte) { ficheCompte(el.dataset.compte).catch(echec); return; }
    const a = el.dataset.action && actions[el.dataset.action];
    if (a) {
      el.disabled = true;
      Promise.resolve(a(el)).catch(echec).finally(() => { if (el.isConnected) el.disabled = false; });
    }
  });

  document.addEventListener('submit', e => {
    const f = /** @type {HTMLFormElement} */ (e.target);
    if (f.id === 'form-confirmer') return;          // géré par confirmer()
    e.preventDefault();
    if (f.id === 'form-compte') connexionCompte();
    else if (f.id === 'form-code') connexionCode();
    else if (f.id === 'form-jeton') connexionJeton();
    else if (f.id === 'form-nouveau-compte') {
      const login = $('#n-login').value.trim(), mdp = $('#n-mdp').value, adm = $('#n-admin').checked;
      admin('POST', '/api/admin/utilisateurs', { login, motDePasse: mdp || undefined, admin: adm }).then(async r => {
        $('#n-login').value = ''; $('#n-mdp').value = ''; $('#n-admin').checked = false;
        basculerFormulaire('#form-nouveau-compte', '[data-action="nouveau-compte"]', '#n-login');
        if (r.motDePasse) await montrerSecret({ titre: `Compte ${pii(r.login)} créé`, aide: 'Mot de passe tiré au hasard, à transmettre par un canal sûr. Il ne sera plus affiché.', valeur: r.motDePasse });
        else message(`Compte ${pii(r.login)} créé.`);
        await charger('comptes');
      }).catch(echec);
    } else if (f.id === 'form-nouveau-jeton') {
      const nom = /** @type {HTMLInputElement} */ ($('#n-jeton')).value.trim(), jours = /** @type {HTMLInputElement} */ ($('#n-jeton-jours')).value;
      if (!nom) { message('À quoi sert ce jeton ?', true); return; }
      creerJeton(nom, jours ? Number(jours) : null).then(() => {
        /** @type {HTMLInputElement} */ ($('#n-jeton')).value = ''; /** @type {HTMLInputElement} */ ($('#n-jeton-jours')).value = '';
        basculerFormulaire('#form-nouveau-jeton', '[data-action="nouveau-jeton"]', '#n-jeton');
      }).catch(echec);
    } else if (f.id === 'form-nouvel-appareil') {
      const id = $('#n-appareil').value.trim();
      if (!/^terra[0-9A-Za-z]{6}$/.test(id)) { message('Identifiant attendu : terra suivi de 6 caractères (terraA1B2C3).', true); return; }
      creerAppareil(id).then(() => { $('#n-appareil').value = ''; basculerFormulaire('#form-nouvel-appareil', '[data-action="nouvel-appareil"]', '#n-appareil'); }).catch(echec);
    } else if (f.id === 'form-suivi') {
      const id = /** @type {HTMLInputElement} */ ($('#sv-socle')).value.trim(), note = /** @type {HTMLInputElement} */ ($('#sv-note')).value.trim();
      if (!/^terra[0-9A-Za-z]{6}$/.test(id)) { message('Identifiant attendu : terra suivi de 6 caractères (terraA1B2C3).', true); return; }
      admin('POST', `/api/admin/suivi/${id}`, { note }).then(async () => {
        /** @type {HTMLInputElement} */ ($('#sv-socle')).value = ''; /** @type {HTMLInputElement} */ ($('#sv-note')).value = '';
        basculerFormulaire('#form-suivi', '[data-action="suivi-nouveau"]', '#sv-socle');
        message(`${id} est suivi : tout ce qu'il échange est gardé.`);
        await chargerSuivi();
        await ouvrirSuivi(id);
      }).catch(echec);
    } else if (f.id === 'form-recherche') {
      chercherPartout().catch(echec);
    } else if (f.dataset.form === 'chrono-chercher') {
      const c = etat.chrono;
      if (!c) return;
      c.q = /** @type {HTMLInputElement} */ (f.querySelector('input')).value.trim().slice(0, 200);
      c.plus = false;
      chargerChrono(c).then(() => dessinerChrono(c)).catch(echec);
    } else if (f.dataset.form === 'graphe-comparer') {
      const g = etat.graphe;
      if (!g) return;
      const mode = /** @type {HTMLSelectElement} */ (f.querySelector('#gs-cmp')).value;
      const autre = /** @type {HTMLInputElement} */ (f.querySelector('#gs-cmp-socle')).value.trim();
      if (mode === 'socle' && !/^terra[0-9A-Za-z]{6}$/.test(autre)) { message('Autre socle : terra suivi de 6 caractères (terraA1B2C3).', true); return; }
      g.comparaison = mode ? { mode, id: mode === 'socle' ? autre : g.id } : null;
      chargerGraphe(g, true).then(() => { if (g.boite && g.boite.isConnected) { const l = g.boite.querySelector('.legende-suivi'); dessinerGraphe(g);
        const cmp = l && l.querySelector('.l-cmp');
        if (cmp) cmp.remove();
        if (l && g.comparaison) l.append(h('span', { class: 'l-cmp', texte: `${libelleComparaison(g)} (zones 1 et 2)` })); } }).catch(echec);
    } else if (f.dataset.form === 'graphe-dates') {
      const g = etat.graphe;
      const lire = sel => { const v = /** @type {HTMLInputElement} */ (f.querySelector(sel)).value; return v ? Math.floor(new Date(v).getTime() / 1000) : NaN; };
      const de = lire('#gs-de'), a = lire('#gs-a');
      if (!g || !(de > 0) || !(a > de)) { message('Choisis deux dates, la seconde après la première.', true); return; }
      Object.assign(g, { periode: 'dates', deChoisi: de, aChoisi: Math.min(a, Math.floor(Date.now() / 1000)), cle: null });
      for (const b of g.boite.querySelectorAll('[data-periode-socle]')) b.setAttribute('aria-pressed', 'false');
      /** @type {HTMLElement} */ (f.querySelector('[type="submit"]')).setAttribute('aria-pressed', 'true');
      chargerGraphe(g, true).then(() => { if (g.boite && g.boite.isConnected) dessinerGraphe(g); }).catch(echec);
    } else if (f.dataset.form === 'rattacher') {
      const login = f.querySelector('input').value.trim();
      if (!login) return;
      admin('POST', `/api/admin/socles/${f.dataset.socle}/proprietaires`, { login }).then(() => { message('Socle rattaché.'); return actualiser(); }).catch(echec);
    } else if (f.id === 'form-nouvelle-demande') {
      const socle = /** @type {HTMLInputElement} */ ($('#nd-socle')).value.trim();
      const texte = /** @type {HTMLTextAreaElement} */ ($('#nd-texte')).value.trim();
      if (!/^terra[0-9A-Za-z]{6}$/.test(socle)) { message('Identifiant attendu : terraA1B2C3.', true); return; }
      if (!texte) { message('Écrire le message au client.', true); return; }
      admin('POST', '/api/admin/support/demandes', { socle, texte, gravite: /** @type {HTMLSelectElement} */ ($('#nd-gravite')).value }).then(async d => {
        /** @type {HTMLInputElement} */ ($('#nd-socle')).value = ''; /** @type {HTMLTextAreaElement} */ ($('#nd-texte')).value = '';
        basculerFormulaire('#form-nouvelle-demande', '[data-action="nouvelle-demande"]', '#nd-socle');
        message(`Demande n°${d.n} ouverte ; le client est prévenu.`);
        await chargerSupport();
      }).catch(echec);
    } else if (f.dataset.form === 'repondre' || f.dataset.form === 'note') {
      const champ = /** @type {HTMLTextAreaElement} */ (f.querySelector('textarea'));
      const texte = champ.value.trim();
      if (!texte) return;
      const route = f.dataset.form === 'repondre' ? 'messages' : 'notes';
      const modele = route === 'messages' && f.dataset.modele ? +f.dataset.modele : undefined;
      admin('POST', `/api/admin/support/demandes/${f.dataset.n}/${route}`, { texte, modele }).then(async () => {
        champ.value = '';
        delete f.dataset.modele;
        message(route === 'messages' ? 'Réponse envoyée ; le client est prévenu.' : 'Note ajoutée.');
        await actualiser();
      }).catch(echec);
    } else if (f.id === 'form-reponse') {
      const id = /** @type {HTMLInputElement} */ ($('#rt-id')).value;
      const titre = /** @type {HTMLInputElement} */ ($('#rt-titre')).value.trim();
      const texte = /** @type {HTMLTextAreaElement} */ ($('#rt-texte')).value.trim();
      if (!titre || !texte) { message('Un titre et un texte.', true); return; }
      admin('POST', `/api/admin/support/reponses${id ? `/${id}` : ''}`, { titre, texte }).then(async () => {
        message(id ? 'Réponse type modifiée.' : 'Réponse type ajoutée.');
        viderFormulaireReponse();
        await chargerReponses();
      }).catch(echec);
    } else if (f.dataset.form === 'relance') {
      const quand = /** @type {HTMLInputElement} */ ($('#dm-rel-quand')).value;
      const texte = /** @type {HTMLTextAreaElement} */ ($('#dm-rel-texte')).value.trim();
      const auClient = /** @type {HTMLInputElement} */ ($('#dm-rel-message')).checked;
      if (!quand) { message('Choisir la date et l\'heure de la relance.', true); return; }
      if (auClient && !texte) { message('Écrire le message à envoyer au client.', true); return; }
      admin('POST', `/api/admin/support/demandes/${f.dataset.n}/relance`, { quand: new Date(quand).toISOString(), texte, message: auClient }).then(async () => {
        message(auClient ? 'Relance programmée : le message partira à l\'échéance si le client n\'a pas répondu.' : 'Relance programmée.');
        await actualiser();
      }).catch(echec);
    } else if (f.dataset.form === 'transferer') {
      const de = f.dataset.socle, vers = /** @type {HTMLInputElement} */ (f.querySelector('input')).value.trim();
      if (!/^terra[0-9A-Za-z]{6}$/.test(vers) || vers === de) { message('Identifiant du socle de remplacement attendu (terra…).', true); return; }
      confirmer({ titre: `Transférer les réglages de ${de} vers ${vers} ?`, texte: `Les réglages de ${de} remplacent ceux de ${vers}, dont l'accès doit être ouvert ; les propriétaires de ${de} sont rattachés à ${vers}.`, reference: vers, bouton: 'Transférer' })
        .then(ok => ok && admin('POST', '/api/admin/support/transferer', { de, vers, confirmation: vers }).then(async r => {
          /** @type {HTMLInputElement} */ (f.querySelector('input')).value = '';
          etat.sortie[de] = { libelle: `Transfert vers ${vers}`, t: new Date().toISOString(), texte: r.message || 'Réglages transférés.' };
          message(`Réglages transférés vers ${vers}.`);
          await actualiser();
        })).catch(echec);
    } else if (f.dataset.form === 'rattacher-socle') {
      const id = f.querySelector('input').value.trim();
      if (!/^terra[0-9A-Za-z]{6}$/.test(id)) { message('Identifiant attendu : terraA1B2C3.', true); return; }
      admin('POST', `/api/admin/utilisateurs/${encodeURIComponent(f.dataset.login)}/socles`, { id }).then(() => { message('Socle rattaché.'); return actualiser(); }).catch(echec);
    }
  });

  // Statut, gravité, responsable d'une demande : enregistrés dès qu'ils changent.
  document.addEventListener('change', e => {
    const el = /** @type {HTMLSelectElement} */ (e.target);
    if (el.id === 'dm-modele') {
      const r = etat.reponses.find(x => String(x.id) === el.value);
      const f = /** @type {HTMLFormElement} */ (el.form);
      if (!r || !f) return;
      const champ = /** @type {HTMLTextAreaElement} */ (f.querySelector('textarea'));
      const v = etat.variables;
      const rempli = r.texte.replace(/\{([^{}]{1,30})\}/g, (tout, nom) => (v[nom] !== undefined && v[nom] !== '' ? v[nom] : tout));
      champ.value = champ.value.trim() ? `${champ.value.trim()}\n\n${rempli}` : rempli;
      f.dataset.modele = String(r.id);
      el.value = '';
      champ.focus();
      return;
    }
    if (!el.dataset || !el.dataset.champ) return;
    admin('POST', `/api/admin/support/demandes/${el.dataset.n}`, { [el.dataset.champ]: el.value || null })
      .then(() => { message('Demande mise à jour.'); return chargerSupport(); }).catch(err => { echec(err); actualiser().catch(() => {}); });
  });

  let minuteurRecherche = null;
  document.addEventListener('input', e => {
    const id = /** @type {HTMLElement} */ (e.target).id;
    if (id === 'f-socles') { etat.filtres.texteSocles = /** @type {HTMLInputElement} */ ($('#f-socles')).value; garderFiltres(); vueSocles(); }
    else if (id === 'f-comptes') vueComptes();
    else if (id === 'f-journal') { clearTimeout(minuteurRecherche); minuteurRecherche = setTimeout(() => chargerJournal().catch(echec), 300); }
  });

  $('#btn-sortir').addEventListener('click', () => sortir());
  $('#btn-donnees').addEventListener('click', () => {
    etat.donneesVisibles = !etat.donneesVisibles;
    $('#btn-donnees').setAttribute('aria-pressed', String(etat.donneesVisibles));
    remplir($('#btn-donnees'), etat.donneesVisibles ? 'Masquer les données personnelles' : 'Afficher les données personnelles');
    rerendre();
  });
  $('#fiche').addEventListener('close', () => { etat.fiche = null; });
  $('#lecture').addEventListener('close', () => { etat.lecture = null; vider($('#lecture-texte')); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') { debrancherFlux(); return; }      // le direct ne tourne que sous les yeux
    if (!etat.session) return;
    charger(etat.onglet).then(() => { if (etat.onglet === 'suivi' && etat.suivi.id && !etat.suivi.flux) brancherFlux(etat.suivi.id); }).catch(() => {});
  });

  // ------------------------------------------------------------------ démarrage
  (async function demarrer() {
    if (typeof window.PublicKeyCredential === 'function' && navigator.credentials) $('#btn-cle').hidden = false;
    $('#btn-cle').addEventListener('click', connexionCle);
    try { etat.infos = await requete('GET', '/api/infos'); } catch (e) { /* le serveur répondra peut-être à la connexion */ }
    if (etat.infos && etat.infos.comptes && !etat.infos.comptes.email) remplir($('#c-mdp-aide'), 'Ce serveur n\'envoie pas d\'e-mail : identifiant et mot de passe, clé d\'accès ou jeton.');
    let s_;
    try { s_ = JSON.parse(sessionStorage.getItem(CLE) || 'null'); } catch (e) { s_ = null; }
    if (s_ && s_.jeton) {
      try { await ouvrirAvec(s_.jeton, s_.type); return; } catch (e) { try { sessionStorage.removeItem(CLE); } catch (err) { /* rien */ } }
    }
    mode('compte');
  }());

  // Pour les tests de bout en bout.
  /** @type {any} */ (window).ConsoleAdmin = { etat, actualiser, rerendre };
}());
