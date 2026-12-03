'use strict';
/* Rapport de rodage : ce que disent, minute par minute, les mesures qu'un
   socle a envoyées au serveur pendant son rodage à l'atelier.
   -----------------------------------------------------------------------------
   - Chaque minute de chaque zone est classée avec les règles du banc de
     précision (sim/precision.cpp) et du Suivi : en route vers sa consigne
     (mise en température, consigne déplacée), plus chaude sans avoir chauffé,
     en dessous tapis à fond, ou en régime. La tenue de la consigne (±0,5 °C
     95 % du temps, 1 °C de dépassement au plus) se juge sur le régime.
   - Paliers : une consigne tenue dix minutes au moins (jour, nuit, réglage).
     Pour chacun, en régime : la part du temps à la tolérance, l'écart moyen,
     le biais, l'écart-type, les extrêmes, la part de chauffe et la demande.
   - Montées et descentes : la mise en température, puis chaque changement de
     consigne entre deux paliers (rampe du matin ou du soir, réglage) : quand
     la zone arrive, à quelle vitesse, avec quel retard sur la rampe et quel
     dépassement à l'arrivée.
   - Points à vérifier : chaque chose qui mérite un regard, datée (une sortie
     de la tolérance, une zone chaude sans chauffer, un tapis à fond qui ne
     suffit pas, un trou dans les mesures, un redémarrage, une coupure, un
     signal faible, une mémoire qui baisse…), grave, à surveiller ou pour
     information : la page Atelier amène la courbe au moment dit.
   Fonctions pures, sans état : le registre (lib/atelier.js) leur passe les
   points de l'historique, les trous, les événements et la plaque publiée. */

// Règles du banc de précision et du Suivi (mêmes constantes).
const MONTEE_MAX_S = 90 * 60, CONSIGNE_POSEE_S = 300, CHAUFFE_RECENTE_S = 900, A_FOND_S = 300;
const PALIER_MIN_S = 600;           // une consigne tenue dix minutes au moins : un palier
const SUITE_S = 180;                // au-delà, deux mesures ne se suivent plus (épisodes)
const DEPLACEMENT_MIN = 0.25;       // un changement de consigne plus petit n'est ni une montée ni une descente
const RAMPE_MIN_S = 300;            // une consigne qui met cinq minutes au moins à changer : une rampe
const APRES_ARRIVEE_S = 3600;       // le dépassement d'une arrivée se cherche dans l'heure qui suit
const RETARD_ATTENTION_MIN = 30;    // consigne atteinte plus d'une demi-heure après la fin de sa rampe
const WIFI_FAIBLE = -80, WIFI_MIN = 5;                // dBm ; minutes de suite
const MEMOIRE_BAISSE = 16384, MEMOIRE_BASSE = 20480;  // octets
const MAX_POINTS = 150, MAX_EVENEMENTS = 300;
const NIVEAUX = ['grave', 'attention', 'info'];

const arrondi = (v, n = 2) => Math.round(v * 10 ** n) / 10 ** n;
const moyenne = t => t.reduce((a, b) => a + b, 0) / t.length;
const definie = v => v !== null && v !== undefined;
const fr = x => String(x).replace('.', ',');
const signe = v => (v < 0 ? `−${fr(-v)}` : `+${fr(v)}`);
const deux = n => String(n).padStart(2, '0');
function duree(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  const hh = Math.floor(m / 60), mm = m % 60;
  return mm ? `${hh} h ${deux(mm)}` : `${hh} h`;
}
function mediane(t) {
  const s = t.slice().sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

// Chaque minute mesurée d'une zone, classée : 'T' en route vers sa consigne
// (la mise en température, et chaque déplacement de la consigne — réglage,
// rampe — tant que la zone n'y est pas arrivée, à la tolérance près ou passée
// de l'autre côté ; une montée qui n'aboutit pas en 90 minutes finit par
// compter, une descente attend : un tapis ne refroidit pas) ; 'A' plus chaude
// que sa consigne sans avoir chauffé depuis un quart d'heure ; 'F' en dessous
// tapis à fond depuis cinq minutes ; 'R' le régime, où la tenue se juge.
function classer(mesures, z, tolerance) {
  const ti = 1 + 2 * z, ci = 2 + 2 * z, di = 5 + z, hi = 7 + z;
  const codes = [];
  let ref = null, precC = null, bougeA = null, transition = false, sens = 0, depuis = 0, chauffeA = null, aFondDepuis = null;
  for (const p of mesures) {
    const t = p[0], c = p[ci] / 100, e = (p[ti] - p[ci]) / 100;
    if (ref === null) {
      ref = c;
      if (Math.abs(e) > tolerance) { transition = true; sens = e < 0 ? 1 : -1; depuis = t; }
    } else {
      if (Math.abs(c - precC) >= 0.01) bougeA = t;
      if (Math.abs(c - ref) >= 0.5) {
        const s = c > ref ? 1 : -1;
        if (!transition || s !== sens) { transition = true; sens = s; depuis = t; }
        ref = c;
      } else if (!transition && t - bougeA >= CONSIGNE_POSEE_S) ref = c;   // une dérive lente (saison) n'est pas un déplacement
    }
    precC = c;
    if (transition && (bougeA === null || t - bougeA >= CONSIGNE_POSEE_S)
      && (Math.abs(e) <= tolerance || (sens > 0 ? e > 0 : e < 0) || (sens > 0 && t - depuis > MONTEE_MAX_S))) transition = false;
    if (p[hi] > 0) chauffeA = t;
    if (p[di] >= 99.5) aFondDepuis = aFondDepuis === null ? t : aFondDepuis; else aFondDepuis = null;
    if (transition) codes.push('T');
    else if (e > tolerance && (chauffeA === null || t - chauffeA > CHAUFFE_RECENTE_S)) codes.push('A');
    else if (e < -tolerance && aFondDepuis !== null && t - aFondDepuis >= A_FOND_S) codes.push('F');
    else codes.push('R');
  }
  return codes;
}

// Les suites de points (indices) où `vrai(i)` tient, sans trou de plus de trois minutes.
function suites(points, vrai) {
  const r = [];
  let i0 = -1;
  for (let i = 0; i <= points.length; i++) {
    const ok = i < points.length && vrai(i);
    if (ok && i0 >= 0 && points[i][0] - points[i - 1][0] > SUITE_S) { r.push([i0, i - 1]); i0 = i; continue; }
    if (ok && i0 < 0) i0 = i;
    if (!ok && i0 >= 0) { r.push([i0, i - 1]); i0 = -1; }
  }
  return r;
}

// Une zone : la synthèse du verdict (inchangée), le régime, les paliers, les
// montées et descentes, les états minute par minute (pour la courbe) et les
// épisodes dont la page fait des points à vérifier.
function analyserZone(pts, z, seuils, debutS) {
  const ti = 1 + 2 * z, ci = 2 + 2 * z, di = 5 + z, hi = 7 + z;
  const tol = seuils.tolerance;
  const mesures = pts.filter(p => definie(p[ti]) && definie(p[ci]));
  if (!mesures.length) return { zone: { zone: z + 1, points: 0 }, episodes: null };
  const codes = classer(mesures, z, tol);
  const ecartDe = i => (mesures[i][ti] - mesures[i][ci]) / 100;
  const regime = [], ambiante = [], aFond = [];
  codes.forEach((c, i) => { if (c === 'R') regime.push(i); else if (c === 'A') ambiante.push(i); else if (c === 'F') aFond.push(i); });
  const ecarts = regime.map(ecartDe);
  const temps = mesures.map(p => p[ti] / 100);
  // Mise en température : la première minute à la tolérance près.
  const atteinte = mesures.findIndex(p => Math.abs(p[ti] - p[ci]) / 100 <= tol);
  const alertes = { defaut: 0, tropChaud: 0, derive: 0 };
  for (const p of pts) { const a = p[9 + z]; if (a === 1) alertes.defaut++; else if (a === 2) alertes.tropChaud++; else if (a === 3) alertes.derive++; }
  const chauffe = pts.map(p => p[hi]).filter(definie);
  const demande = pts.map(p => p[di]).filter(definie);
  const chauffeRegime = regime.map(i => mesures[i][hi]).filter(definie);
  const m = ecarts.length ? moyenne(ecarts) : null;
  const hors = suites(mesures, i => codes[i] === 'R' && Math.abs(ecartDe(i)) > tol);
  const zone = {
    zone: z + 1, points: mesures.length,
    miseEnTemperatureMin: atteinte >= 0 ? Math.round((mesures[atteinte][0] - debutS) / 60) : null,
    dansTolerance: ecarts.length ? arrondi(100 * ecarts.filter(e => Math.abs(e) <= tol).length / ecarts.length, 1) : null,
    depassementMax: ecarts.length ? arrondi(Math.max(0, ...ecarts)) : null,
    sousConsigneMax: ecarts.length ? arrondi(Math.max(0, ...ecarts.map(e => -e))) : null,
    ecartMoyen: ecarts.length ? arrondi(moyenne(ecarts.map(Math.abs))) : null,
    // Le régime en plus : biais (la zone tient-elle au-dessus, en dessous ?),
    // écart-type (oscille-t-elle ?), part de chauffe qu'il lui faut.
    biais: m === null ? null : arrondi(m),
    ecartType: m === null ? null : arrondi(Math.sqrt(moyenne(ecarts.map(e => (e - m) ** 2)))),
    regimeMin: regime.length, transitionMin: codes.filter(c => c === 'T').length,
    horsTolerance: { episodes: hors.length, minutes: hors.reduce((n, [a, b]) => n + b - a + 1, 0), plusLongueMin: hors.length ? Math.max(...hors.map(([a, b]) => b - a + 1)) : 0 },
    min: arrondi(Math.min(...temps)), max: arrondi(Math.max(...temps)), moyenne: arrondi(moyenne(temps)),
    chauffeMoyenne: chauffe.length ? arrondi(moyenne(chauffe), 1) : null, demandeMoyenne: demande.length ? arrondi(moyenne(demande), 1) : null,
    chauffeRegime: chauffeRegime.length ? arrondi(moyenne(chauffeRegime), 1) : null,
    // Hors tenue : plus chaude que sa consigne sans avoir chauffé depuis un
    // quart d'heure, ou en dessous tapis à fond depuis cinq minutes.
    sansChauffeMin: ambiante.length, sansChauffeMax: ambiante.length ? arrondi(Math.max(...ambiante.map(ecartDe))) : null,
    aFondMin: aFond.length, aFondManqueMax: aFond.length ? arrondi(Math.max(...aFond.map(i => -ecartDe(i)))) : null,
    alertesMin: alertes
  };
  const paliers = decouperPaliers(mesures, codes, z, tol);
  zone.paliers = paliers.map(p => p.vue);
  zone.transitions = transitions(mesures, z, tol, paliers, debutS, atteinte);
  // Les états pour la bande sous la courbe : en régime dans la tolérance (R)
  // ou hors (H), en route (T), chaude sans chauffer (A), tapis à fond (F).
  const etat = i => (codes[i] === 'R' && Math.abs(ecartDe(i)) > tol ? 'H' : codes[i]);
  zone.etats = suites(mesures, () => true).flatMap(([a, b]) => {
    const r = [];
    for (let i = a; i <= b; i++) {
      const c = etat(i), dernier = r[r.length - 1];
      if (dernier && dernier[2] === c) dernier[1] = (mesures[i][0] + 60) * 1000;
      else r.push([mesures[i][0] * 1000, (mesures[i][0] + 60) * 1000, c]);
    }
    return r;
  });
  const episode = ([a, b], extreme) => {
    let k = a;
    for (let i = a; i <= b; i++) if (extreme(ecartDe(i)) > extreme(ecartDe(k))) k = i;
    return { de: mesures[a][0] * 1000, a: (mesures[b][0] + 60) * 1000, minutes: b - a + 1, extreme: arrondi(ecartDe(k)), t: mesures[k][0] * 1000,
      consigne: arrondi(mesures[k][ci] / 100) };
  };
  return {
    zone,
    episodes: {
      hors: hors.map(s => episode(s, Math.abs)),
      ambiante: suites(mesures, i => codes[i] === 'A').map(s => episode(s, e => e)),
      aFond: suites(mesures, i => codes[i] === 'F').map(s => episode(s, e => -e)),
      // Les alertes du socle, minute par minute (tous les points, mesure ou non).
      alertes: [1, 2, 3].map(code => suites(pts, i => pts[i][9 + z] === code).map(([a, b]) => ({ de: pts[a][0] * 1000, a: (pts[b][0] + 60) * 1000, minutes: b - a + 1, code })))
    }
  };
}

// Les paliers : une consigne qui ne bouge pas (à 0,05 °C près d'une minute à
// l'autre) pendant dix minutes au moins. Chiffres du régime de chacun.
function decouperPaliers(mesures, codes, z, tol) {
  const ti = 1 + 2 * z, ci = 2 + 2 * z, di = 5 + z, hi = 7 + z;
  const morceaux = [];
  let debut = 0;
  for (let i = 1; i <= mesures.length; i++) {
    if (i === mesures.length || Math.abs(mesures[i][ci] - mesures[i - 1][ci]) >= 5) { morceaux.push([debut, i - 1]); debut = i; }
  }
  const paliers = morceaux.filter(([a, b]) => mesures[b][0] + 60 - mesures[a][0] >= PALIER_MIN_S).map(([a, b]) => {
    const r = [];
    for (let i = a; i <= b; i++) if (codes[i] === 'R') r.push(i);
    const e = r.map(i => (mesures[i][ti] - mesures[i][ci]) / 100);
    const t = r.map(i => mesures[i][ti] / 100);
    const valeurs = (col, liste) => liste.map(i => mesures[i][col]).filter(definie);
    const ch = valeurs(hi, r), dm = valeurs(di, r);
    const m = e.length ? moyenne(e) : null;
    const consigne = arrondi(mediane(mesures.slice(a, b + 1).map(p => p[ci] / 100)));
    let hors = 0, route = 0;
    for (let i = a; i <= b; i++) { if (codes[i] === 'A' || codes[i] === 'F') hors++; else if (codes[i] === 'T') route++; }
    return {
      i0: a, i1: b, consigne,
      vue: {
        de: mesures[a][0] * 1000, a: (mesures[b][0] + 60) * 1000, consigne, nom: null,
        minutes: Math.round((mesures[b][0] + 60 - mesures[a][0]) / 60), points: b - a + 1, regimeMin: r.length, transitionMin: route, horsTenueMin: hors,
        dansTolerance: e.length ? arrondi(100 * e.filter(x => Math.abs(x) <= tol).length / e.length, 1) : null,
        ecartMoyen: e.length ? arrondi(moyenne(e.map(Math.abs))) : null,
        biais: m === null ? null : arrondi(m),
        ecartType: m === null ? null : arrondi(Math.sqrt(moyenne(e.map(x => (x - m) ** 2)))),
        min: t.length ? arrondi(Math.min(...t)) : null, max: t.length ? arrondi(Math.max(...t)) : null,
        depassementMax: e.length ? arrondi(Math.max(0, ...e)) : null, sousConsigneMax: e.length ? arrondi(Math.max(0, ...e.map(x => -x))) : null,
        chauffe: ch.length ? arrondi(moyenne(ch), 1) : null, demande: dm.length ? arrondi(moyenne(dm), 1) : null
      }
    };
  });
  // Jour et nuit : la plus haute et la plus basse des consignes tenues une
  // demi-heure au moins, quand il y en a deux différentes.
  const niveaux = [...new Set(paliers.filter(p => p.vue.minutes >= 30).map(p => p.consigne))];
  if (niveaux.length >= 2) {
    const haut = Math.max(...niveaux), bas = Math.min(...niveaux);
    for (const p of paliers) p.vue.nom = p.consigne === haut ? 'jour' : p.consigne === bas ? 'nuit' : null;
  }
  return paliers;
}

// Montées et descentes : la mise en température (depuis la première mesure),
// puis chaque changement de consigne entre deux paliers.
function transitions(mesures, z, tol, paliers, debutS, atteinte) {
  const ti = 1 + 2 * z, ci = 2 + 2 * z;
  const T = i => mesures[i][ti] / 100;
  const r = [];
  // Ce que la zone a fait une fois arrivée : le dépassement dans l'heure, dans le sens du mouvement.
  const apres = (j, fin, vers, sens) => {
    let d = 0;
    for (let i = j; i <= fin && mesures[i][0] - mesures[j][0] <= APRES_ARRIVEE_S; i++) d = Math.max(d, sens * (T(i) - vers));
    return arrondi(d);
  };
  const vitesse = (i0, j) => (mesures[j][0] > mesures[i0][0] ? arrondi((T(j) - T(i0)) / ((mesures[j][0] - mesures[i0][0]) / 60)) : null);
  // La mise en température : jugée comme au verdict (première minute à la tolérance près).
  const e0 = (mesures[0][ti] - mesures[0][ci]) / 100;
  if (Math.abs(e0) > tol) {
    const vers = arrondi(mesures[0][ci] / 100), sens = e0 < 0 ? 1 : -1;
    const fin = paliers.length ? paliers[0].i1 : mesures.length - 1;
    r.push({ type: 'demarrage', de: debutS * 1000, depuis: arrondi(T(0)), vers, sens: sens > 0 ? 'montee' : 'descente', rampeMin: 0,
      atteinte: atteinte >= 0, arriveeMin: atteinte >= 0 ? Math.round((mesures[atteinte][0] - debutS) / 60) : null, retardMin: null,
      arrivee: atteinte >= 0 ? mesures[atteinte][0] * 1000 : null,
      vitesse: atteinte > 0 ? vitesse(0, atteinte) : null,
      depassement: atteinte >= 0 ? apres(atteinte, Math.max(fin, atteinte), vers, sens) : null, suiviMoyen: null, suiviMax: null,
      nom: paliers.length ? paliers[0].vue.nom : null });
  }
  for (let k = 1; k < paliers.length; k++) {
    const q = paliers[k - 1], p = paliers[k];
    if (Math.abs(p.consigne - q.consigne) < DEPLACEMENT_MIN) continue;
    const sens = p.consigne > q.consigne ? 1 : -1, vers = p.consigne;
    const i0 = q.i1 + 1, de = mesures[i0][0];
    const rampeS = mesures[p.i0][0] - de;
    let j = -1;
    for (let i = i0; i <= p.i1; i++) if (sens > 0 ? T(i) >= vers - tol : T(i) <= vers + tol) { j = i; break; }
    // Pendant la rampe : l'écart à la consigne qui bouge (la zone suit-elle ?).
    const pendant = [];
    for (let i = i0; i < p.i0; i++) pendant.push(Math.abs(T(i) - mesures[i][ci] / 100));
    const rampe = rampeS >= RAMPE_MIN_S;
    r.push({ type: rampe ? 'rampe' : 'saut', de: de * 1000, depuis: q.consigne, vers, sens: sens > 0 ? 'montee' : 'descente', rampeMin: Math.round(rampeS / 60),
      atteinte: j >= 0, arriveeMin: j >= 0 ? Math.round((mesures[j][0] - de) / 60) : null,
      retardMin: j >= 0 ? Math.max(0, Math.round((mesures[j][0] - mesures[p.i0][0]) / 60)) : null,
      arrivee: j >= 0 ? mesures[j][0] * 1000 : null,
      vitesse: j >= 0 ? vitesse(i0, j) : null,
      depassement: j >= 0 ? apres(j, p.i1, vers, sens) : null,
      suiviMoyen: rampe && pendant.length ? arrondi(moyenne(pendant)) : null, suiviMax: rampe && pendant.length ? arrondi(Math.max(...pendant)) : null,
      nom: p.vue.nom });
  }
  return r;
}

// Les événements que le serveur a notés pendant le rodage, datés à leur
// instant vrai : une coupure à son début, un redémarrage à l'instant où le
// socle a démarré, un plantage à son dernier signe de vie.
const LIBELLES = { redemarrage: 'redémarrage', plantage: 'plantage', coupure: 'coupure de courant', 'hors ligne': 'hors ligne', 'en ligne': 'de retour en ligne',
  maj: 'mise à jour', defaut: 'défaut', trop_chaud: 'trop chaud', derive: 'dérive', retabli: 'rétabli', rapatriement: 'minutes rapatriées' };
function instantEvenement(e) {
  const v = e.type === 'coupure' ? e.de : e.type === 'redemarrage' ? e.demarrage : e.type === 'plantage' ? e.quand : null;
  const t = Date.parse(v || e.t);
  return Number.isFinite(t) ? t : Date.parse(e.t);
}
function evenementsDuRodage(evts, debutMs, finMs) {
  return evts.filter(e => LIBELLES[e.type]).map(e => {
    const t = instantEvenement(e);
    const zone = Number.isInteger(e.zone) ? e.zone : null;
    const texte = e.type === 'redemarrage' ? `redémarrage${e.reset ? ` (${e.reset})` : ''}${e.pendant ? `, pendant : ${e.pendant}` : ''}`
      : e.type === 'plantage' ? `plantage${e.resume ? ` : ${e.resume}` : ''}`
        : e.type === 'coupure' ? `coupure de courant${Number.isFinite(e.dureeS) ? ` de ${duree(e.dureeS * 1000)}` : ''}${e.cause ? ` (${e.cause})` : ''}`
          : e.type === 'maj' ? `mise à jour${e.version ? ` ${e.version}` : ''} : ${e.etape || '?'}${e.detail ? ` (${e.detail})` : ''}`
            : e.type === 'defaut' ? `zone ${zone} en défaut${e.libelle ? ` (${e.libelle})` : ''}`
              : zone ? `zone ${zone} : ${LIBELLES[e.type]}` : LIBELLES[e.type];
    return { t, type: e.type, ...(zone ? { zone } : {}), texte, ...(e.type === 'coupure' && Date.parse(e.a) ? { a: Date.parse(e.a) } : {}) };
  }).filter(e => e.t >= debutMs - 60000 && e.t <= finMs).sort((a, b) => a.t - b.t).slice(-MAX_EVENEMENTS);
}

// Les points à vérifier, datés : ce qui mérite un regard sur la courbe.
// `grave` : ce qui fait (ou ferait) échouer le rodage ; `attention` : à
// surveiller ; `info` : pour mémoire. Les plus marquants de chaque sorte.
function pointsAVerifier({ zones, episodes, seuils, pts, trous, evenements, debutMs, finMs, minutes }) {
  const tol = seuils.tolerance;
  const pts0 = [];
  const ajouter = (p, liste, n) => { pts0.push(...liste.slice(0, n).map(p)); };
  const parGravite = (a, b) => NIVEAUX.indexOf(a.niveau) - NIVEAUX.indexOf(b.niveau) || b.minutes - a.minutes || Math.abs(b.extreme) - Math.abs(a.extreme) || a.de - b.de;
  zones.forEach((z, i) => {
    const n = z.zone, ep = episodes[i];
    if (!z.points) { pts0.push({ t: debutMs, zone: n, niveau: 'grave', genre: 'mesures', texte: `zone ${n} : aucune mesure de tout le rodage` }); return; }
    // Hors de la tolérance en régime : grave au-delà du dépassement permis.
    ajouter(x => ({ t: x.t, de: x.de, a: x.a, zone: n, niveau: x.niveau, genre: 'tolerance',
      texte: `zone ${n} : ${x.minutes} min hors de ±${fr(tol)} °C, jusqu'à ${signe(x.extreme)} °C (consigne ${fr(x.consigne)} °C)` }),
    ep.hors.map(x => ({ ...x, niveau: Math.abs(x.extreme) > seuils.depassement ? 'grave' : x.minutes >= 3 ? 'attention' : 'info' })).sort(parGravite), 12);
    // Plus chaude sans chauffer : tapis alimenté à tort, ou la zone voisine qui la chauffe.
    ajouter(x => ({ t: x.t, de: x.de, a: x.a, zone: n, niveau: x.niveau, genre: 'sans-chauffer',
      texte: `zone ${n} : ${signe(x.extreme)} °C au-dessus de sa consigne sans chauffer pendant ${x.minutes} min : tapis alimenté à tort, ou chauffée par la zone voisine ?` }),
    ep.ambiante.map(x => ({ ...x, niveau: x.extreme > seuils.depassement ? 'grave' : 'attention' })).sort(parGravite), 6);
    // Tapis à fond sans tenir la consigne : grave quand le verdict s'en sert.
    const aFondGrave = z.aFondMin > Math.max(1, minutes / 100);
    ajouter(x => ({ t: x.t, de: x.de, a: x.a, zone: n, niveau: x.niveau, genre: 'a-fond',
      texte: `zone ${n} : sous sa consigne tapis à fond pendant ${x.minutes} min (jusqu'à ${signe(x.extreme)} °C) : tapis trop faible ou mal posé ?` }),
    ep.aFond.map(x => ({ ...x, niveau: aFondGrave ? 'grave' : 'attention' })).sort(parGravite), 6);
    // Les alertes du socle : défaut (grave), trop chaud et dérive (à surveiller).
    const NOMS = { 1: 'en défaut', 2: 'alerte « trop chaud »', 3: 'alerte « dérive » (consigne pas tenue)' };
    ep.alertes.forEach(liste => ajouter(x => ({ t: x.de, de: x.de, a: x.a, zone: n, niveau: x.code === 1 ? 'grave' : 'attention', genre: 'alerte',
      texte: `zone ${n} : ${NOMS[x.code]} pendant ${x.minutes} min` }), liste.slice().sort((a, b) => b.minutes - a.minutes), 5));
    // Montées et descentes.
    for (const tr of z.transitions) {
      const vers = `${fr(tr.vers)} °C`;
      if (tr.type === 'demarrage') {
        if (!tr.atteinte) pts0.push({ t: tr.de, zone: n, niveau: 'grave', genre: 'montee', texte: `zone ${n} : jamais à sa consigne de ${vers} (à ±${fr(tol)} °C)` });
        else if (tr.arriveeMin > seuils.miseEnTemperatureMin) pts0.push({ t: tr.arrivee, de: tr.de, a: tr.arrivee, zone: n, niveau: 'grave', genre: 'montee', texte: `zone ${n} : ${vers} atteints en ${tr.arriveeMin} min (plus de ${seuils.miseEnTemperatureMin})` });
      } else if (!tr.atteinte) {
        pts0.push({ t: tr.de, zone: n, niveau: tr.sens === 'montee' ? 'attention' : 'info', genre: tr.sens,
          texte: tr.sens === 'montee' ? `zone ${n} : ${vers} jamais atteints après la montée depuis ${fr(tr.depuis)} °C` : `zone ${n} : jamais redescendue à ${vers} (atelier plus chaud que la consigne ?)` });
      } else if (tr.sens === 'montee' && tr.retardMin > RETARD_ATTENTION_MIN) {
        pts0.push({ t: tr.arrivee, de: tr.de, a: tr.arrivee, zone: n, niveau: 'attention', genre: 'montee',
          texte: `zone ${n} : ${vers} atteints ${tr.retardMin} min après la fin ${tr.type === 'rampe' ? 'de la rampe' : 'du changement de consigne'}` });
      }
    }
    // La plaque n'est pas apprise à la fin du rodage : elle s'apprendra chez le client.
    if (z.plaque && z.plaque.appris === false) pts0.push({ t: finMs, zone: n, niveau: 'attention', genre: 'plaque', texte: `zone ${n} : plaque pas apprise à la fin du rodage (elle s'apprendra chez le client, à la première montée en température)` });
  });
  // Trous dans les mesures, les plus longs.
  ajouter(([a, b]) => ({ t: a * 1000, de: a * 1000, a: b * 1000, zone: null, niveau: 'attention', genre: 'trou', texte: `pas de mesures pendant ${duree((b - a) * 1000)} (socle éteint, hors réseau, ou serveur arrêté)` }),
    trous.slice().sort((x, y) => (y[1] - y[0]) - (x[1] - x[0])), 10);
  // Événements notés par le serveur.
  for (const e of evenements) {
    if (['redemarrage', 'plantage', 'coupure'].includes(e.type)) pts0.push({ t: e.t, ...(e.a ? { de: e.t, a: e.a } : {}), zone: null, niveau: 'grave', genre: 'evenement', texte: e.texte });
    else if (e.type === 'hors ligne') {
      const retour = evenements.find(x => x.type === 'en ligne' && x.t > e.t);
      pts0.push({ t: e.t, ...(retour ? { de: e.t, a: retour.t } : {}), zone: null, niveau: 'attention', genre: 'evenement', texte: `hors ligne${retour ? ` pendant ${duree(retour.t - e.t)}` : ''}` });
    } else if (e.type === 'maj') pts0.push({ t: e.t, zone: null, niveau: 'info', genre: 'evenement', texte: e.texte });
  }
  // Signal Wi-Fi faible cinq minutes de suite ou plus.
  ajouter(([a, b]) => ({ t: pts[a][0] * 1000, de: pts[a][0] * 1000, a: (pts[b][0] + 60) * 1000, zone: null, niveau: 'attention', genre: 'wifi',
    texte: `signal Wi-Fi faible pendant ${b - a + 1} min (${Math.min(...pts.slice(a, b + 1).map(p => p[11]))} dBm au pire)` }),
  suites(pts, i => definie(pts[i][11]) && pts[i][11] <= WIFI_FAIBLE).filter(([a, b]) => b - a + 1 >= WIFI_MIN).sort((x, y) => (y[1] - y[0]) - (x[1] - x[0])), 5);
  // Mémoire libre : au plus bas, et en baisse d'un bout à l'autre (fuite ?).
  const mem = pts.filter(p => definie(p[12]));
  if (mem.length) {
    const bas = mem.reduce((a, p) => (p[12] < a[12] ? p : a));
    if (bas[12] < MEMOIRE_BASSE) pts0.push({ t: bas[0] * 1000, zone: null, niveau: 'attention', genre: 'memoire', texte: `mémoire libre au plus bas : ${Math.round(bas[12] / 1024)} Ko` });
    if (mem.length >= 120) {
      const avant = mediane(mem.slice(0, 60).map(p => p[12])), apres = mediane(mem.slice(-60).map(p => p[12]));
      if (avant - apres >= MEMOIRE_BAISSE && (avant - apres) / avant >= 0.1) {
        pts0.push({ t: bas[0] * 1000, zone: null, niveau: 'attention', genre: 'memoire', texte: `mémoire libre en baisse : ${Math.round(avant / 1024)} Ko au début, ${Math.round(apres / 1024)} Ko à la fin (fuite ?)` });
      }
    }
  }
  // Les plus graves d'abord si la liste déborde, puis dans l'ordre du temps.
  const garde = pts0.slice().sort((a, b) => NIVEAUX.indexOf(a.niveau) - NIVEAUX.indexOf(b.niveau) || a.t - b.t).slice(0, MAX_POINTS);
  return { points: garde.sort((a, b) => a.t - b.t || NIVEAUX.indexOf(a.niveau) - NIVEAUX.indexOf(b.niveau)), total: pts0.length,
    resume: Object.fromEntries(NIVEAUX.map(n => [n, pts0.filter(p => p.niveau === n).length])) };
}

module.exports = { classer, suites, analyserZone, decouperPaliers, transitions, evenementsDuRodage, pointsAVerifier, instantEvenement, mediane, duree };
