/* =============================================================================
   Exotic World — page de réservation du socle chauffant.
   -----------------------------------------------------------------------------
   La page se lit en entier sans ce script (voir « sans JavaScript » dans
   style.css). Il n'apporte que deux choses :

   1. La réservation. L'e-mail part vers l'adresse donnée par la balise
      <meta name="exotic-reservation">, puis toutes les cartes de la page disent
      « ta place est gardée » et le compteur avance. Balise vide : la page est en
      démonstration, elle répond comme la vraie mais n'envoie rien nulle part.
   2. Le choix de l'animal : des onglets, flèches du clavier comprises.

   Comme dans l'application : aucun gestionnaire d'événement n'est écrit dans le
   HTML, un seul écouteur par type d'événement aiguille d'après data-action et
   data-form ; aucun HTML n'est injecté et aucun style n'est écrit en ligne (la
   page vit sous une politique de sécurité stricte). Les chiffres affichés sont
   lus dans le HTML (cibles data-r) : ils ne sont écrits qu'à un seul endroit.
   ============================================================================= */

// @ts-check
/* global Element, HTMLElement, HTMLFormElement, HTMLInputElement */

(() => {
  'use strict';

  /** @param {string} sel @param {ParentNode} [racine] @returns {HTMLElement | null} */
  const $ = (sel, racine = document) => racine.querySelector(sel);
  /** @param {string} sel @param {ParentNode} [racine] @returns {HTMLElement[]} */
  const $$ = (sel, racine = document) => Array.from(racine.querySelectorAll(sel));

  // Où partent les réservations. Vide : démonstration.
  const ENVOI = (($('meta[name="exotic-reservation"]') || { getAttribute: () => '' }).getAttribute('content') || '').trim();
  const DEMONSTRATION = !ENVOI;

  const TEXTES = {
    melVide: 'Écris ton e-mail pour garder ta place.',
    melFaux: 'Cet e-mail a l’air incomplet. Vérifie-le.',
    echec: 'La réservation n’est pas partie. Réessaie dans un instant, ou écris-nous : contact@exotic-world.fr',
    demonstration: 'Démonstration : rien n’a été envoyé.'
  };

  // L'animal choisi dans les onglets part avec la réservation : on saura pour qui préparer le socle.
  let especeChoisie = '';
  let envoiEnCours = false;

  // ------------------------------------------------------------------ compteur
  /** Le nombre écrit dans la première cible data-r de ce nom. @param {string} nom */
  const lire = nom => Number(($(`[data-r="${nom}"]`) || { textContent: '' }).textContent) || 0;

  /** @param {string} nom @param {number} valeur */
  const ecrire = (nom, valeur) => $$(`[data-r="${nom}"]`).forEach(e => { e.textContent = String(valeur); });

  /** La jauge suit les deux nombres affichés à côté d'elle. */
  const peindreCompteur = () => {
    const serie = Math.max(1, lire('serie'));
    const part = Math.min(lire('reserves'), serie) / serie * 100;
    $$('[data-r="jauge"]').forEach(j => { j.style.width = `${part}%`; });
  };

  // ------------------------------------------------------------------ réservation
  /** Ce qui cloche dans l'e-mail saisi, ou une chaîne vide. @param {HTMLInputElement} champ */
  const defautMel = champ => {
    const mel = champ.value.trim();
    if (!mel) return TEXTES.melVide;
    return champ.validity.valid && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mel) ? '' : TEXTES.melFaux;
  };

  /** @param {HTMLFormElement} form @param {string} texte Vide : efface l'erreur. */
  const direErreur = (form, texte) => {
    const erreur = $('.reservation-erreur', form);
    const champ = $('input[name="email"]', form);
    if (erreur) { erreur.textContent = texte; erreur.hidden = !texte; }
    if (champ) texte ? champ.setAttribute('aria-invalid', 'true') : champ.removeAttribute('aria-invalid');
  };

  /** La place est gardée : toutes les cartes le disent (l'invitation à réserver s'efface), celle qui a servi prend le focus.
      @param {HTMLFormElement} form @param {boolean} compter */
  const confirmer = (form, compter) => {
    $$('[data-reservation]').forEach(carte => {
      $$('.reservation-form, .reservation-note, p.reservation-titre', carte).forEach(e => { e.hidden = true; });
      const fait = $('.reservation-fait', carte);
      if (!fait) return;
      if (DEMONSTRATION && !$('.reservation-demonstration', fait)) {
        const note = document.createElement('span');
        note.className = 'reservation-demonstration';
        note.textContent = ` ${TEXTES.demonstration}`;
        (fait.lastElementChild || fait).append(note);
      }
      fait.hidden = false;
      if (carte.contains(form)) { fait.tabIndex = -1; fait.focus({ preventScroll: true }); }
    });
    if (!compter) return;
    ecrire('reserves', Math.min(lire('reserves') + 1, Math.max(1, lire('serie'))));
    peindreCompteur();
  };

  /** @param {HTMLFormElement} form */
  const reserver = async form => {
    if (envoiEnCours) return;
    const champ = /** @type {HTMLInputElement | null} */ ($('input[name="email"]', form));
    const piege = /** @type {HTMLInputElement | null} */ ($('input[name="site"]', form));
    const bouton = /** @type {HTMLButtonElement | null} */ ($('button[type="submit"]', form));
    if (!champ) return;
    const defaut = defautMel(champ);
    direErreur(form, defaut);
    if (defaut) { champ.focus(); return; }
    // Le champ piège est invisible : s'il est rempli, c'est un robot. On répond comme d'habitude, sans rien envoyer.
    if (piege && piege.value) { confirmer(form, false); return; }
    envoiEnCours = true;
    if (bouton) bouton.disabled = true;
    try {
      if (DEMONSTRATION) await new Promise(suite => setTimeout(suite, 450));
      else {
        const reponse = await fetch(ENVOI, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: champ.value.trim(), espece: especeChoisie || undefined, origine: 'serie-01' })
        });
        if (!reponse.ok) throw new Error(`réponse ${reponse.status}`);
      }
      confirmer(form, true);
    } catch (e) {
      direErreur(form, TEXTES.echec);
    } finally {
      envoiEnCours = false;
      if (bouton) bouton.disabled = false;
    }
  };

  // ------------------------------------------------------------------ choix de l'animal
  /** @param {HTMLElement} onglet @param {boolean} [prendreFocus] */
  const choisirEspece = (onglet, prendreFocus = false) => {
    const liste = onglet.closest('[role="tablist"]');
    if (!liste) return;
    $$('[role="tab"]', liste).forEach(o => {
      const choisi = o === onglet;
      o.setAttribute('aria-selected', String(choisi));
      o.tabIndex = choisi ? 0 : -1;
      const panneau = document.getElementById(o.getAttribute('aria-controls') || '');
      if (panneau) panneau.hidden = !choisi;
    });
    especeChoisie = onglet.dataset.espece || '';
    if (prendreFocus) onglet.focus();
  };

  /** Flèches, Début et Fin passent d'un onglet à l'autre. @param {KeyboardEvent} e */
  const clavierOnglets = e => {
    const onglet = e.target instanceof HTMLElement && e.target.matches('[role="tab"]') ? e.target : null;
    const liste = onglet && onglet.closest('[role="tablist"]');
    if (!onglet || !liste) return;
    const tous = $$('[role="tab"]', liste), i = tous.indexOf(onglet);
    const vers = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tous.length - 1 }[e.key];
    if (vers === undefined) return;
    e.preventDefault();
    choisirEspece(tous[(vers + tous.length) % tous.length], true);
  };

  // ------------------------------------------------------------------ événements
  document.addEventListener('submit', e => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement) || form.dataset.form !== 'reservation') return;
    e.preventDefault();
    reserver(form);
  });

  document.addEventListener('click', e => {
    const cible = e.target instanceof Element ? e.target.closest('[data-action]') : null;
    if (cible instanceof HTMLElement && cible.dataset.action === 'espece') choisirEspece(cible);
  });

  document.addEventListener('keydown', clavierOnglets);

  // Dès qu'on corrige l'e-mail, le message d'erreur s'efface.
  document.addEventListener('input', e => {
    const champ = e.target;
    if (champ instanceof HTMLInputElement && champ.name === 'email' && champ.form) direErreur(champ.form, '');
  });

  peindreCompteur();
  const bandeau = $('[data-r="demonstration"]');
  if (bandeau) bandeau.hidden = !DEMONSTRATION;
})();
