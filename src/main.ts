// L'accueil et l'enregistrement d'une tournée.
// Un enregistrement fait deux choses à la fois :
//  - il garde la trace du trajet (positions, arrêts, demi-tours, rues), pour refaire la tournée plus tard ;
//  - il mesure ce dont tout le reste dépend sur un vrai téléphone : carte hors ligne, GPS continu,
//    écran allumé, voix française.
// Le guidage sur une tournée enregistrée est dans ecran-guidage.ts.

import { registerSW } from 'virtual:pwa-register';
import '@fontsource/nunito/latin-600.css';
import '@fontsource/nunito/latin-700.css';
import '@fontsource/nunito/latin-800.css';
import '@fontsource/nunito/latin-900.css';
import './style.css';
import { chargerCarte, infoServeur, telechargerCarte, type FicheCarte } from './carte/archive';
import { creerCarte, type Carte, type RueTouchee } from './carte/carte';
import { chargerLimites } from './carte/limites-source';
import type { Reseau } from './carte/routes';
import { chargerRoutes } from './carte/routes-source';
import { boucherTrous } from './guidage/trous';
import { nettoyer } from './trace/nettoyage';
import { SuiviRue } from './carte/rue';
import { brancherLimites, majLimite, oublierLimite } from './ecran-limite';
import { guidageEnCours, lancerGuidage, quitterGuidage, type Dependances } from './ecran-guidage';
import { bilan, decrireAppareil, noterPosition, noterReseau, noterVisibilite, nouvelEssai, rapport, terminer, type Contexte, type EtatEssai } from './essai';
import { EcranNavigateur } from './services/ecran';
import { dureeHabituelle, dureeRonde } from './guidage/temps';
import { JOURS, jourDe, joursLisibles, ordreAccueil, tourneeDuJour, valableLeJour } from './trace/jours';
import { marqueDeRue, ruesAjoutees } from './trace/rattachement';
import { PositionNavigateur, type ErreurPosition, type Position } from './services/position';
import { StockageIndexedDB, navigationPrivee } from './services/stockage';
import { VoixNavigateur, type EtatVoix, VoixCoupable } from './services/voix';
import { dureesConnues, JournalTraces, type FicheTrace } from './trace/journal';
import { Enregistreur, distanceLisible, estCollecte, placeDuBac, precisionLisible, texteMarque, tropFloue, type Cote, type TypeMarque, distance, type PointTrace, type Arret } from './trace/trace';
import { choisirMarque, chrono, demander, demanderAvecJours, demanderNomEtJours, deux, dire, el, heure, installee, majInstruments, majPlaque, majVitesse, mo, pluriel, resumeTrace, version, voyant } from './ui';

const NOM_CARTE = 'grenoble';
/** Les limitations de vitesse de la même zone, publiées à côté de la carte. */
const URL_LIMITES = 'carte/limites.json';
/** Le réseau des rues de la même zone : il sert à suivre les vraies rues là où l'enregistrement a un trou. */
const URL_ROUTES = 'carte/routes.json';
const URL_CARTE: string = import.meta.env.VITE_CARTE_URL ?? 'carte/grenoble.pmtiles';
const PHRASE = 'Dans deux cents mètres, tournez à droite, rue Ampère.';
/** La voix se fait entendre à ces minutes-là, puis se tait : assez pour prouver qu'elle marche sans toucher l'écran. */
const ANNONCES_MIN = [5, 10, 20, 30];
/** Si l'appli a été fermée depuis moins longtemps que ça, l'enregistrement reprend dans la même tournée (une pause au dépôt ne la coupe pas en deux). */
const REPRISE_MAX_MS = 2 * 60 * 60 * 1000;
const PAS_ECRITURE_MS = 15000;

const stockage = new StockageIndexedDB();
const position = new PositionNavigateur();
/** La voix du téléphone, et la même derrière l'interrupteur du son : c'est celle-ci qui sert en route. */
const voixDuTelephone = new VoixNavigateur();
const voix = new VoixCoupable(voixDuTelephone);
const ecran = new EcranNavigateur();
const journal = new JournalTraces(stockage);
const suiviRue = new SuiviRue();

let carte: Carte | null = null;
let fiche: FicheCarte | null = null;
let carteVueSansReseau = false;
let etatVoix: EtatVoix = { disponible: false, nom: null, horsLigne: null };

// L'enregistrement en cours.
let essai: EtatEssai | null = null;
let enregistreur: Enregistreur | null = null;
let ficheTrace: FicheTrace | null = null;
/** Vrai si c'est un collègue qui conduit : celui qui tient le téléphone peut alors tout toucher. */
/** Vrai tant que le GPS donne des positions trop floues : le message n'est dit qu'une fois par épisode. */
let flouSignale = false;
/** Combien de fois l'affichage de la carte a eu un raté pendant un enregistrement, sans l'arrêter. */
let pannesCarte = 0;
let ligne: [number, number][] = [];
let horloge: number | null = null;
let annoncesFaites = 0;
let derniereEcriture = 0;
let ecriture: Promise<void> = Promise.resolve();
const enCours = () => essai !== null && essai.fin === null && enregistreur !== null;

// Tous les boutons répondent tout le temps, que le camion roule ou non : le téléphone passe souvent
// aux mains d'un collègue, et l'appli ne peut pas savoir qui le tient (décision du conducteur, 31/12).

// ───────── Réseau ─────────

function majReseau(): void {
  const enLigne = navigator.onLine;
  el.reseau.textContent = enLigne ? 'Réseau' : 'Sans réseau';
  el.reseau.dataset.etat = enLigne ? 'ok' : 'alerte';
  if (essai && essai.fin === null) noterReseau(essai, Date.now(), enLigne);
}
window.addEventListener('online', majReseau);
window.addEventListener('offline', majReseau);

// ───────── Carte ─────────

let minuterieArret: number | undefined;

function brancherCarte(c: Carte): void {
  el.vues.hidden = false;
  c.surSuivi((suit) => {
    // « Recentrer » ne sert que s'il y a un camion à suivre. Il prend alors la place de la plaque de rue.
    el.bRecentrer.hidden = suit || !(enCours() || guidageEnCours());
    if (!suit) el.rue.hidden = true;
  });
  c.surArret((a) => {
    const secondes = Math.round((a.fin - a.debut) / 1000);
    el.ficheArret.textContent = `Arrêt à ${heure(a.debut)}, pendant ${secondes >= 90 ? `${Math.round(secondes / 60)} min` : `${secondes} s`}`;
    el.ficheArret.hidden = false;
    window.clearTimeout(minuterieArret);
    minuterieArret = window.setTimeout(() => {
      el.ficheArret.hidden = true;
    }, 6000);
  });
}

el.bPlus.addEventListener('click', () => carte?.changerVue(-1));
el.bMoins.addEventListener('click', () => carte?.changerVue(1));
el.bTout.addEventListener('click', () => carte?.toutVoir());
el.bRecentrer.addEventListener('click', () => carte?.recentrer());
// Le son : un appui le coupe, un autre le remet. Le choix est gardé d'une fois sur l'autre.
function montrerSon(): void {
  el.bSon.setAttribute('aria-pressed', String(!voix.coupee));
  el.bSon.setAttribute('aria-label', voix.coupee ? 'Remettre le son' : 'Couper le son');
}
el.bSon.addEventListener('click', () => {
  voix.couper(!voix.coupee);
  montrerSon();
  void stockage.ecrire('son-coupe', voix.coupee).catch(() => undefined);
  dire(voix.coupee ? "Son coupé : l'appli ne parle plus." : 'Son remis.');
  // En le remettant, on l'entend tout de suite : c'est la preuve que la voix marche.
  if (!voix.coupee) void voixDuTelephone.dire('Le son est remis.').catch(() => undefined);
});
void stockage
  .lire<boolean>('son-coupe')
  .then((coupe) => {
    voix.couper(coupe === true);
    montrerSon();
  })
  .catch(() => undefined);

el.bArrets.addEventListener('click', () => {
  const visibles = el.bArrets.getAttribute('aria-pressed') !== 'true';
  el.bArrets.setAttribute('aria-pressed', String(visibles));
  carte?.arretsVisibles(visibles);
  dire(visibles ? 'Arrêts affichés.' : 'Arrêts cachés.');
});

async function afficherCarte(): Promise<boolean> {
  const chargee = await chargerCarte(stockage, NOM_CARTE);
  if (!chargee) return false;
  fiche = chargee.fiche;
  el.carteVide.hidden = true;
  if (!carte) {
    carte = await creerCarte(el.carte, chargee.source);
    brancherCarte(carte);
  }
  await carte.prete();
  dessinerTrace();
  if (!navigator.onLine) {
    carteVueSansReseau = true;
    void stockage.ecrire('carte-vue-sans-reseau', true);
  }
  voyant(
    'c-carte',
    'ok',
    carteVueSansReseau
      ? `Affichée sans réseau, depuis le téléphone (${mo(fiche.taille)} Mo).`
      : `Enregistrée sur le téléphone (${mo(fiche.taille)} Mo). Coupe le réseau et rouvre l'appli pour vérifier.`,
  );
  el.bCarte.hidden = true;
  return true;
}

/** Vrai si ce navigateur ne sait pas dessiner la carte (WebGL absent ou coupé) : la retélécharger n'y changerait rien. */
const sansDessin = (e: unknown) => e instanceof Error && /webgl/i.test(e.message);
const echecAffichage = (e: unknown) =>
  sansDessin(e)
    ? "La carte est sur le téléphone, mais ce navigateur ne sait pas la dessiner (WebGL coupé). Ouvre l'appli dans Safari."
    : "La carte enregistrée ne s'ouvre pas. Télécharge-la de nouveau.";

/** Quand l'appli n'arrive pas à garder l'écran allumé : le réglage du téléphone qui le fait à sa place. */
const ECRAN_A_REGLER =
  "L'appli n'arrive pas à garder l'écran allumé. Dans Réglages, Luminosité et affichage, mets Verrouillage automatique sur Jamais.";

async function preparerCarte(): Promise<void> {
  carteVueSansReseau = (await stockage.lire<boolean>('carte-vue-sans-reseau')) ?? false;
  try {
    if (await afficherCarte()) return;
  } catch (e) {
    voyant('c-carte', 'ko', echecAffichage(e));
    if (sansDessin(e)) return;
  }
  if (!navigator.onLine) {
    voyant('c-carte', 'ko', 'Pas de carte sur le téléphone et pas de réseau. Reviens avec du réseau.');
    return;
  }
  const info = await infoServeur(URL_CARTE);
  if (!info) {
    voyant('c-carte', 'ko', "La carte de Grenoble n'est pas encore en ligne.");
    return;
  }
  voyant('c-carte', 'attente', 'Pas encore sur le téléphone.');
  el.bCarte.textContent = info.taille ? `Télécharger la carte (${mo(info.taille)} Mo)` : 'Télécharger la carte';
  el.bCarte.hidden = false;
}

el.bCarte.addEventListener('click', async () => {
  el.bCarte.disabled = true;
  try {
    await stockage.demanderPersistance();
    await telechargerCarte(stockage, NOM_CARTE, URL_CARTE, (recu, total) => {
      voyant('c-carte', 'attente', total ? `Téléchargement : ${mo(recu)} / ${mo(total)} Mo` : `Téléchargement : ${mo(recu)} Mo`);
    });
  } catch (e) {
    voyant('c-carte', 'ko', `Téléchargement raté : ${e instanceof Error ? e.message : 'erreur'}. Réessaie.`);
    el.bCarte.disabled = false;
    return;
  }
  // La carte est arrivée. Si elle ne s'affiche pas, ce n'est plus le téléchargement qui est en cause.
  try {
    await afficherCarte();
    dire('Carte enregistrée sur le téléphone.');
  } catch (e) {
    voyant('c-carte', 'ko', echecAffichage(e));
    if (sansDessin(e)) el.bCarte.hidden = true;
  } finally {
    el.bCarte.disabled = false;
  }
});

function dessinerTrace(): void {
  if (guidageEnCours()) return;
  const source = enregistreur ?? ficheTrace;
  const marques = source?.marques ?? [];
  carte?.montrerTrace(ligne, source?.arrets ?? []);
  // Les bacs sont dessinés du côté où ils ont été marqués ; les autres marques gardent leur fanion et leur étiquette.
  carte?.montrerBacs(marques.filter(estCollecte).map(placeDuBac));
  carte?.montrerRuesAjoutees(ruesAjoutees(marques));
  carte?.montrerMarques(marques.filter((m) => !estCollecte(m)).map((m) => ({ lat: m.lat, lon: m.lon, texte: texteMarque(m) })));
}

/** Allume les boutons « Bac à gauche » et « Bac à droite » selon ce qui est déjà noté pour l'endroit où l'on est. */
function majCollecte(): void {
  const cotes = enregistreur?.cotesIci(Date.now()) ?? { gauche: false, droite: false };
  el.bGauche.setAttribute('aria-pressed', String(cotes.gauche));
  el.bDroite.setAttribute('aria-pressed', String(cotes.droite));
  el.bRecul.setAttribute('aria-pressed', String(enregistreur?.reculNote(Date.now()) ?? false));
}

// Un appui : on a fait une marche arrière ici. Un deuxième appui au même endroit l'enlève.
el.bRecul.addEventListener('click', () => {
  if (!enCours() || !enregistreur) return;
  const note = enregistreur.basculerRecul(Date.now());
  if (note === null) {
    dire('Pas encore de position : réessaie dans un instant.');
    return;
  }
  dire(note ? 'Marche arrière notée.' : 'Marche arrière enlevée.');
  majCollecte();
  dessinerTrace();
  void ecrire();
});

/** Un appui, un bac : note la collecte de ce côté à l'endroit où se trouve le camion. Un deuxième appui l'enlève. */
function collecter(cote: Cote): void {
  if (!enCours() || !enregistreur) return;
  const note = enregistreur.basculerCollecte(Date.now(), cote);
  if (note === null) {
    dire('Pas encore de position : réessaie dans un instant.');
    return;
  }
  dire(note ? `Bac à ${cote} noté.` : `Bac à ${cote} enlevé.`);
  majCollecte();
  majStats();
  dessinerTrace();
  void ecrire();
}
el.bGauche.addEventListener('click', () => collecter('gauche'));
el.bDroite.addEventListener('click', () => collecter('droite'));

// Marquer l'endroit où l'on est : ce que le GPS ne peut pas savoir (une marche arrière, un passage difficile…).
el.bMarquer.addEventListener('click', async () => {
  if (!enCours() || !enregistreur) return;
  const recente = enregistreur.marqueIci(Date.now());
  const type = await choisirMarque(enregistreur.prochainTour, recente ? texteMarque(recente) : null);
  if (!type || !enregistreur) return;
  if (type === 'enlever') {
    if (recente) enregistreur.enlever(recente);
    dire(recente ? `Enlevé : ${texteMarque(recente)}.` : '');
    dessinerTrace();
    void ecrire();
    return;
  }
  const marque = enregistreur.marquer(Date.now(), type);
  if (!marque) {
    dire('Pas encore de position : réessaie dans un instant.');
    return;
  }
  dire(`Marqué : ${texteMarque(marque)}.`);
  dessinerTrace();
  void ecrire();
});

// ───────── Voix ─────────

async function preparerVoix(): Promise<void> {
  etatVoix = await voix.etat();
  if (!etatVoix.disponible) {
    voyant('c-voix', 'ko', "Aucune voix française sur ce téléphone. L'appli marchera avec l'affichage seul.");
    el.bVoix.disabled = true;
    return;
  }
  const horsLigne = etatVoix.horsLigne === true ? 'marche sans réseau' : etatVoix.horsLigne === false ? 'a besoin du réseau' : 'besoin du réseau inconnu';
  voyant('c-voix', 'attente', `${etatVoix.nom}, ${horsLigne}. Touche « Dire la phrase ».`);
}

/** Dit une phrase. `expres` : on a demandé à l'entendre (« Dire la phrase »), même si le son est coupé. */
async function annoncer(texte: string, expres = false): Promise<boolean> {
  // Son coupé : on ne dit rien, et ce n'est ni une réussite ni une panne de la voix.
  if (voix.coupee && !expres) return true;
  try {
    await voixDuTelephone.dire(texte);
    if (essai && essai.fin === null) essai.annonces += 1;
    return true;
  } catch {
    if (essai && essai.fin === null) essai.annoncesRatees += 1;
    return false;
  }
}

function majVoix(ok: boolean): void {
  if (!etatVoix.disponible) return;
  voyant('c-voix', ok ? 'ok' : 'ko', ok ? `${etatVoix.nom} : phrase dite.` : "La phrase n'a pas pu être dite.");
}

el.bVoix.addEventListener('click', async () => {
  el.bVoix.disabled = true;
  majVoix(await annoncer(PHRASE, true));
  el.bVoix.disabled = false;
});

// ───────── Enregistrement ─────────

const textesGps: Record<ErreurPosition, string> = {
  refuse: 'Position refusée. Autorise la position pour cette appli dans les réglages du téléphone.',
  indisponible: 'Position introuvable pour le moment.',
  delai: 'Le GPS met trop de temps à répondre.',
  absent: "Ce téléphone ne donne pas la position à l'appli.",
};

function contexte(): Contexte {
  const source = enregistreur ?? ficheTrace;
  return {
    appareil: `${decrireAppareil(navigator.userAgent)} | ${version()} | GPS relancé ${position.relances} fois | sauts du GPS ignorés: ${enregistreur?.sauts ?? 0}, recalages: ${enregistreur?.recalages ?? 0} | ratés d'affichage: ${pannesCarte} | navigation privée: ${privee ? 'oui' : 'non'} | son coupé: ${voix.coupee ? 'oui' : 'non'} | réseau des rues: ${reseau ? `${reseau.troncons} tronçons` : 'non'}`,
    installee: installee(),
    carteOk: carte !== null,
    carteMo: fiche ? mo(fiche.taille) : null,
    carteVueSansReseau,
    voixNom: etatVoix.nom,
    voixHorsLigne: etatVoix.horsLigne,
    trace: source
      ? {
          metres: source.distance,
          points: enregistreur ? enregistreur.points.length : (ficheTrace?.points ?? 0),
          arrets: source.arrets.length,
          demiTours: source.demiTours.length,
          rejetees: source.rejetees,
        }
      : null,
  };
}

/** Écrit sur le téléphone les points pas encore écrits, et l'état des mesures. Une écriture à la fois. */
function ecrire(): Promise<void> {
  const t = Date.now();
  derniereEcriture = t;
  ecriture = ecriture
    .then(async () => {
      if (essai) await stockage.ecrire('essai', { essai, sauveLe: t });
      if (enregistreur && ficheTrace) {
        // La fiche sait combien de points sont déjà rangés : une écriture ratée est donc rejouée la fois suivante.
        await journal.ajouter(ficheTrace, enregistreur.points.slice(ficheTrace.points), enregistreur, t);
      }
    })
    .catch(() => {
      dire("Attention : l'enregistrement n'arrive pas à s'écrire sur le téléphone.");
    });
  return ecriture;
}

function majEcran(): void {
  if (!essai) return;
  if (!essai.ecranSupporte || !essai.ecranObtenu) voyant('c-ecran', 'ko', ECRAN_A_REGLER);
  else if (essai.ecranPertes > 0) voyant('c-ecran', 'alerte', `Écran repris par le téléphone ${essai.ecranPertes} fois.`);
  else voyant('c-ecran', 'ok', essai.fin === null ? "L'écran reste allumé." : "L'écran est resté allumé tout du long.");
}

/** Le bandeau de chiffres d'un enregistrement : durée, distance, bacs notés, arrêts. */
function chiffres(dureeMs: number, distance: number, bacs: number, arrets: number): void {
  majInstruments([
    ['Durée', chrono(dureeMs)],
    ['Distance', distanceLisible(distance)],
    ['Bacs', String(bacs)],
    ['Arrêts', String(arrets)],
  ]);
}

const nombreDeBacs = (source: { marques?: { type: TypeMarque }[] } | null) => (source?.marques ?? []).filter(estCollecte).length;

function majStats(): void {
  if (!enregistreur || !essai) return;
  chiffres(Date.now() - essai.debut, enregistreur.distance, nombreDeBacs(enregistreur), enregistreur.arrets.length + (enregistreur.aLArret ? 1 : 0));
}

function surPosition(p: Position): void {
  if (!essai || essai.fin !== null || !enregistreur) return;
  noterPosition(essai, Date.now(), p.precision);
  const garde = enregistreur.ajouter(p);
  // Le trait suit la trace point pour point, même quand le tracker en prend plusieurs d'un coup après un doute.
  const avant = ligne.length;
  for (let i = avant; i < enregistreur.points.length; i++) ligne.push([enregistreur.points[i].lon, enregistreur.points[i].lat]);
  if (ligne.length > avant) {
    // Le trait est redessiné à chaque point : il reste collé au camion.
    try {
      if (ligne.length < 4000 || ligne.length % 3 === 0) dessinerTrace();
    } catch {
      pannesCarte += 1;
    }
  }
  // Au retour dans l'appli, l'iPhone donne d'abord un endroit très approximatif (à deux kilomètres près, vu sur le
  // terrain), le temps de retrouver les satellites. Cette position-là n'est pas enregistrée, et le camion n'y va pas.
  const floue = tropFloue(p);
  if (floue && !flouSignale) dire(`GPS imprécis (${precisionLisible(p.precision)}) : le camion reste à sa dernière bonne position.`);
  flouSignale = floue;
  // Le camion est dessiné là où le tracker le juge vraiment : pas sur un saut du GPS, et sans trembler à l'arrêt.
  // Quand le GPS ne donne ni vitesse ni cap, on prend ceux que le tracker a déduits du déplacement.
  const ou = enregistreur.affichage;
  const dernierPoint = enregistreur.points[enregistreur.points.length - 1];
  const complete: Position = {
    ...p,
    lat: ou?.lat ?? p.lat,
    lon: ou?.lon ?? p.lon,
    vitesse: p.vitesse ?? enregistreur.vitesse,
    cap: ou?.cap ?? p.cap ?? garde?.c ?? dernierPoint?.c ?? null,
  };
  majVitesse(complete.vitesse);
  majLimite(complete);
  majCollecte();
  // Le point est déjà noté. Si la carte a un raté (elle peut perdre son dessin au retour de l'arrière-plan),
  // l'enregistrement continue quand même.
  try {
    // Tant qu'aucune bonne position n'est arrivée, on ne dessine pas le camion au hasard.
    if (carte && (ou || !floue)) {
      carte.montrerPosition(complete);
      // La rue est notée dans la trace : c'est elle qui sera annoncée quand on refera la tournée.
      if (carte.suit()) enregistreur.noterRue(p.horodatage, majPlaque(carte, suiviRue));
    }
  } catch {
    pannesCarte += 1;
  }
  const n = essai.positions;
  // La qualité du signal reste sous les yeux : au-delà de 20 m, les arrêts sont moins bien placés.
  el.gpsCourt.textContent = `GPS ${precisionLisible(p.precision).replace('± ', '±')}`;
  voyant('c-gps', p.precision <= 20 ? 'ok' : 'alerte', `Précision ${precisionLisible(p.precision)}, ${n} position${n > 1 ? 's reçues' : ' reçue'}.`);
  if (n === 1) void ecrire();
}

function tic(): void {
  if (!essai || essai.fin !== null) return;
  const t = Date.now();
  const ecoule = t - essai.debut;
  majStats();
  if (essai.dernierePosition !== null) {
    const age = Math.round((t - essai.dernierePosition) / 1000);
    if (age > 15) voyant('c-gps', 'alerte', `Plus de position depuis ${age} s.`);
  }
  if (Math.floor(ecoule / 1000) % 3 === 0) dessinerTrace();
  const prochaine = ANNONCES_MIN[annoncesFaites];
  if (prochaine !== undefined && ecoule >= prochaine * 60000) {
    annoncesFaites += 1;
    void annoncer(`Enregistrement en cours depuis ${prochaine} minutes.`).then(majVoix);
  }
  if (t - derniereEcriture >= PAS_ECRITURE_MS) void ecrire();
}

async function demarrer(reprise?: { essai: EtatEssai; fiche: FicheTrace }): Promise<void> {
  const t = Date.now();
  if (reprise) {
    essai = { ...reprise.essai, reprises: (reprise.essai.reprises ?? 0) + 1 };
    ficheTrace = reprise.fiche;
    const points = await journal.points(ficheTrace);
    enregistreur = Enregistreur.reprendre({
      points,
      arrets: ficheTrace.arrets,
      demiTours: ficheTrace.demiTours,
      rues: ficheTrace.rues ?? [],
      marques: ficheTrace.marques ?? [],
      distance: ficheTrace.distance,
      rejetees: ficheTrace.rejetees,
    });
    // La fiche compte ce qui est réellement rangé : c'est d'après elle qu'on sait ce qui reste à écrire.
    ficheTrace.points = points.length;
    ligne = points.map((p) => [p.lon, p.lat] as [number, number]);
    annoncesFaites = ANNONCES_MIN.filter((m) => t - reprise.essai.debut >= m * 60000).length;
  } else {
    essai = nouvelEssai(t, ecran.supporte(), navigator.onLine);
    enregistreur = new Enregistreur();
    ligne = [];
    annoncesFaites = 0;
    // La voix doit partir dans le geste du toucher, avant toute attente, sinon l'iPhone la refuse.
    void annoncer(PHRASE).then(majVoix);
    ficheTrace = await journal.creer(t);
  }
  document.body.classList.add('en-route');
  dire('');
  el.rapport.hidden = true;
  el.ficheArret.hidden = true;
  el.bCopier.disabled = true;
  majVitesse(null);
  oublierLimite();
  el.vitesse.hidden = false;
  el.bMarquer.hidden = false;
  el.collecte.hidden = false;
  majCollecte();
  majStats();
  el.bEssai.textContent = "Arrêter l'enregistrement";
  el.bEssai.classList.replace('principal', 'arret');
  dire(reprise ? "L'enregistrement a repris tout seul après la fermeture de l'appli." : 'Laisse cet écran ouvert, téléphone sur son support et branché.');
  dessinerTrace();
  carte?.recentrer();

  essai.ecranObtenu = (await ecran.garderAllume()) || essai.ecranObtenu;
  majEcran();

  voyant('c-gps', 'attente', 'Recherche de la position…');
  position.demarrer(surPosition, (e) => {
    voyant('c-gps', e === 'delai' || e === 'indisponible' ? 'alerte' : 'ko', textesGps[e]);
  });

  if (horloge !== null) window.clearInterval(horloge);
  horloge = window.setInterval(tic, 1000);
  void ecrire();
}

async function arreter(): Promise<void> {
  if (!essai || essai.fin !== null || !enregistreur || !ficheTrace) return;
  const t = Date.now();
  if (horloge !== null) window.clearInterval(horloge);
  horloge = null;
  position.arreter();
  terminer(essai, t);
  enregistreur.terminer(t);
  await ecran.relacher();
  await ecrire();
  await journal.clore(ficheTrace, t);
  carte?.cacherCamion();
  document.body.classList.remove('en-route');
  el.rue.hidden = true;
  el.vitesse.hidden = true;
  oublierLimite();
  el.bMarquer.hidden = true;
  el.collecte.hidden = true;
  el.gpsCourt.textContent = 'GPS';
  el.bRecentrer.hidden = true;
  dessinerTrace();
  montrerResultat('Enregistrement terminé. Tu peux refaire cette tournée, ou envoyer la trace.');
  // La tournée est d'office celle du jour où elle a été enregistrée ; on demande son nom et ses autres jours.
  const fiche = ficheTrace;
  await journal.planifier(fiche, [jourDe(fiche.debut)]);
  await afficherTraces();
  // La carte change de taille en quittant l'écran d'enregistrement : on attend qu'elle se soit redessinée.
  window.setTimeout(() => carte?.toutVoir(), 300);
  await nommer(fiche, 'Plus tard');
  await proposerCopie(fiche);
}

function montrerResultat(texte: string): void {
  if (!essai) return;
  const b = bilan(essai, Date.now());
  const resume = enregistreur ?? ficheTrace;
  chiffres((essai.fin ?? Date.now()) - essai.debut, resume?.distance ?? 0, nombreDeBacs(resume), resume?.arrets.length ?? 0);
  el.bEssai.textContent = 'Enregistrer une tournée';
  el.bEssai.classList.replace('arret', 'principal');
  el.bCopier.disabled = false;
  if (essai.positions === 0) voyant('c-gps', 'ko', "Aucune position reçue pendant l'enregistrement.");
  else if (b.gps === 'alerte') voyant('c-gps', 'alerte', `${essai.positions} positions, mais un trou de ${Math.round(essai.trouMaxMs / 1000)} s.`);
  else voyant('c-gps', 'ok', `${essai.positions} positions, sans trou de plus de ${Math.round(essai.trouMaxMs / 1000)} s.`);
  majEcran();
  dire(texte);
}

el.bEssai.addEventListener('click', async () => {
  if (guidageEnCours()) {
    await quitterGuidage();
    return;
  }
  if (!enCours()) {
    if (privee && !(await demander('Safari est en navigation privée', "Dans ce mode, la tournée sera effacée dès que l'onglet se fermera. Ouvre plutôt l'appli dans un onglet normal, ou depuis son icône sur l'écran d'accueil.", 'Enregistrer quand même'))) return;
    el.bEssai.disabled = true;
    await demarrer().catch(() => dire("L'enregistrement n'a pas pu démarrer."));
    el.bEssai.disabled = false;
    return;
  }
  if (await demander("Arrêter l'enregistrement ?", "La tournée sera gardée dans l'appli.", 'Oui, arrêter')) await arreter();
});

ecran.surPerte(() => {
  // En arrière-plan, le téléphone reprend toujours l'écran : ce n'est pas une panne.
  if (document.visibilityState !== 'visible') return;
  if (essai && essai.fin === null) {
    essai.ecranPertes += 1;
    majEcran();
  }
  if (enCours() || guidageEnCours()) void ecran.garderAllume();
});

document.addEventListener('visibilitychange', () => {
  if (essai && essai.fin === null) {
    noterVisibilite(essai, Date.now(), document.visibilityState === 'visible');
    // Le téléphone peut fermer l'appli sans prévenir une fois en arrière-plan : on écrit tout de suite.
    void ecrire();
  }
});

el.bCopier.addEventListener('click', async () => {
  if (!essai) return;
  const texte = rapport(essai, contexte(), Date.now());
  el.rapport.value = texte;
  el.rapport.hidden = false;
  try {
    await navigator.clipboard.writeText(texte);
    dire('Résultat copié. Colle-le dans la conversation avec Claude.');
  } catch {
    el.rapport.focus();
    el.rapport.select();
    dire('Copie impossible automatiquement : sélectionne le texte ci-dessous et copie-le.');
  }
});

// ───────── Liste des traces ─────────

// Les limitations de vitesse : gardées sur le téléphone, reprises sur le site de temps en temps. Un plus, jamais un blocage.
void chargerLimites(stockage, NOM_CARTE, URL_LIMITES, { enLigne: navigator.onLine })
  .then(brancherLimites)
  .catch(() => undefined);

/** Le réseau des rues, quand le téléphone l'a. Sans lui, l'appli ne connaît que les trajets enregistrés. */
let reseau: Reseau | null = null;

/** Le trait d'une tournée déjà enregistrée : avec le réseau des rues, ses trous sont bouchés le long des rues. */
function ligneDe(points: PointTrace[], arrets: Arret[]): [number, number][] {
  const propres = reseau ? boucherTrous(nettoyer(points, arrets), [], reseau).trace : points;
  return propres.map((p) => [p.lon, p.lat] as [number, number]);
}

// Le réseau se charge un peu après le reste : il est gros, et rien ne l'attend pour démarrer.
window.setTimeout(() => {
  void chargerRoutes(stockage, NOM_CARTE, URL_ROUTES, { enLigne: navigator.onLine })
    .then(async (r) => {
      reseau = r;
      // Lisible de l'extérieur, pour les essais automatiques.
      document.body.dataset.reseau = String(r?.troncons ?? 0);
      // La tournée affichée à l'accueil est redessinée avec ses trous bouchés.
      if (r && ficheTrace && !enCours() && !guidageEnCours() && !tourneeARues) {
        ligne = ligneDe(await journal.points(ficheTrace), ficheTrace.arrets);
        dessinerTrace();
      }
    })
    .catch(() => undefined);
}, 1200);

/** Vrai si le navigateur est en navigation privée : ce qu'on enregistre disparaîtra avec l'onglet. */
let privee = false;
void navigationPrivee().then((p) => {
  privee = p;
  el.alertePrivee.hidden = !p;
});

/** Fichiers déjà préparés, pour que le partage parte dans le geste du toucher. */
const fichiersPrets = new Map<string, File[]>();

/** Prépare le fichier d'une tournée (toutes ses positions) et le garde sous la main. */
async function preparerFichier(f: FicheTrace): Promise<File[]> {
  let fichiers = fichiersPrets.get(f.id);
  if (!fichiers) {
    const { nom, texte } = await journal.exporter(f);
    fichiers = [new File([texte], `${nom}.json`, { type: 'application/json' }), new File([texte], `${nom}.txt`, { type: 'text/plain' })];
    fichiersPrets.set(f.id, fichiers);
  }
  return fichiers;
}

/** Une copie de la tournée vient de sortir de l'appli : on le retient, et la liste le montre. */
async function copieFaite(f: FicheTrace, message: string): Promise<void> {
  await journal.noterCopie(f, Date.now());
  await afficherTraces();
  dire(message);
}

async function envoyerTrace(f: FicheTrace): Promise<void> {
  const fichiers = await preparerFichier(f);
  for (const fichier of fichiers) {
    if (!navigator.canShare?.({ files: [fichier] })) continue;
    try {
      await navigator.share({ files: [fichier], title: fichier.name });
      await copieFaite(f, 'Copie faite. Garde ce fichier : avec « Ajouter une trace reçue », il remet la tournée dans l\'appli.');
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') dire('Envoi annulé.');
      else dire('Le fichier est prêt : touche « Envoyer » une deuxième fois.');
    }
    return;
  }
  // Pas de partage sur cet appareil : on enregistre le fichier dans les téléchargements.
  const lien = document.createElement('a');
  lien.href = URL.createObjectURL(fichiers[0]);
  lien.download = fichiers[0].name;
  document.body.append(lien);
  lien.click();
  lien.remove();
  window.setTimeout(() => URL.revokeObjectURL(lien.href), 60000);
  await copieFaite(f, `Copie faite : fichier ${fichiers[0].name} enregistré. Garde-le, il remet la tournée dans l'appli.`);
}

/**
 * Juste après un enregistrement : mettre une copie de la tournée hors de l'appli tant qu'on l'a sous la main.
 * Une tournée qui n'existe que dans le navigateur se perd avec lui (onglet privé fermé, données effacées).
 */
async function proposerCopie(f: FicheTrace): Promise<void> {
  // Le fichier est préparé d'avance, pour que le partage parte dans le geste du toucher.
  await preparerFichier(f).catch(() => undefined);
  const oui = await demander(
    'Mets une copie à l\'abri',
    'Pour l\'instant, cette tournée n\'existe qu\'ici, dans l\'appli : si Safari l\'efface, elle est perdue. Fais-en une copie, puis choisis « Enregistrer dans Fichiers ».',
    'Faire une copie',
    'Plus tard',
  );
  if (oui) await envoyerTrace(f);
}

const dependances: Dependances = {
  carte: () => carte,
  reseau: () => reseau,
  voix,
  ecran,
  journal,
  position,
  surFin: async () => {
    // Retour à l'accueil : on remet le dernier enregistrement sur la carte et ses chiffres dessous.
    dessinerTrace();
    if (essai) montrerResultat('');
    await afficherTraces();
    window.setTimeout(() => carte?.toutVoir(), 300);
  },
};

async function guider(f: FicheTrace, essaiSansRouler: boolean): Promise<void> {
  if (enCours()) {
    dire("Arrête d'abord l'enregistrement en cours.");
    return;
  }
  if (!carte) {
    dire("Télécharge d'abord la carte.");
    return;
  }
  window.scrollTo({ top: 0 });
  await lancerGuidage(f, essaiSansRouler, dependances);
}

function bouton(texte: string, classe: string, action: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = texte;
  if (classe) b.className = classe;
  b.addEventListener('click', action);
  return b;
}

const capitale = (texte: string) => (texte ? texte[0].toUpperCase() + texte.slice(1) : '');

// ── Ajouter une rue à une tournée déjà enregistrée, en la touchant sur la carte ──

/** La tournée à laquelle on est en train d'ajouter des rues, avec ses points pour savoir où les rattacher. */
let tourneeARues: { fiche: FicheTrace; points: PointTrace[] } | null = null;

/** Ouvre la carte en grand sur une tournée : chaque rue touchée lui est ajoutée, ou enlevée si elle y est déjà. */
async function ajouterRues(f: FicheTrace): Promise<void> {
  if (enCours() || guidageEnCours()) {
    dire("Arrête d'abord l'enregistrement ou le guidage en cours.");
    return;
  }
  if (!carte) {
    dire("Télécharge d'abord la carte.");
    return;
  }
  const points = await journal.points(f);
  tourneeARues = { fiche: f, points };
  // La carte montre cette tournée-là.
  ficheTrace = f;
  enregistreur = null;
  ligne = ligneDe(points, f.arrets);
  document.body.classList.add('en-route', 'choix-rue');
  el.rues.hidden = false;
  el.ficheArret.hidden = true;
  window.scrollTo({ top: 0 });
  dessinerTrace();
  carte.surRueTouchee((rue) => void surRueTouchee(rue));
  // La carte change de taille en passant en grand : on attend qu'elle se soit redessinée.
  window.setTimeout(() => carte?.toutVoir(), 300);
}

async function surRueTouchee(rue: RueTouchee | null | 'approche'): Promise<void> {
  const t = tourneeARues;
  if (!t) return;
  if (rue === 'approche') {
    dire('Voilà de plus près. Touche maintenant la rue à ajouter.');
    return;
  }
  if (!rue) {
    dire('Pas de rue sous ton doigt. Touche la rue elle-même.');
    return;
  }
  const nom = rue.nom ?? 'cette voie sans nom';
  // Déjà ajoutée ? La même rue par son nom ; une voie sans nom, si on retouche au même endroit.
  const deja = (t.fiche.marques ?? []).find((m) => m.type === 'rue-a-ajouter' && (rue.nom ? m.note === rue.nom : !m.note && distance(m, rue) < 40));
  if (deja) {
    if (!(await demander(`Enlever ${rue.nom ? `« ${rue.nom} »` : nom} ?`, 'Elle ne sera plus rappelée dans cette tournée.', 'Oui, enlever'))) return;
    await journal.enleverMarque(t.fiche, deja);
    dire(`${capitale(nom)} : enlevée.`);
  } else {
    if (!marqueDeRue(t.points, rue)) {
      dire('Cette rue est trop loin de la tournée pour y être ajoutée.');
      return;
    }
    const titre = `Ajouter ${rue.nom ? `« ${rue.nom} »` : nom} ?`;
    // Une tournée faite plusieurs jours peut avoir une rue de plus certains jours seulement : on demande lesquels.
    const joursTournee = t.fiche.jours ?? [];
    let jours: number[] = [];
    if (joursTournee.length > 1) {
      const choisis = await demanderAvecJours(titre, 'Elle sera rappelée quand tu passeras à côté. Éteins les jours où vous ne la faites pas.', joursTournee, 'Oui, ajouter');
      if (!choisis) return;
      if (choisis.length === 0) {
        dire('Aucun jour choisi : la rue n\'est pas ajoutée.');
        return;
      }
      // Tous les jours de la tournée : inutile de les noter, elle vaut toujours.
      jours = choisis.length === joursTournee.length ? [] : choisis;
    } else if (!(await demander(titre, 'Elle sera surlignée et rappelée quand tu passeras à côté en refaisant la tournée.', 'Oui, ajouter'))) {
      return;
    }
    const marque = marqueDeRue(t.points, rue, jours);
    if (!marque) return;
    await journal.ajouterMarque(t.fiche, marque);
    dire(`${capitale(nom)} : ajoutée${jours.length > 0 ? ` pour le ${joursLisibles(jours)}` : ''}.`);
  }
  fichiersPrets.delete(t.fiche.id);
  dessinerTrace();
}

el.bFinRues.addEventListener('click', async () => {
  carte?.surRueTouchee(null);
  tourneeARues = null;
  document.body.classList.remove('en-route', 'choix-rue');
  el.rues.hidden = true;
  dire('');
  await afficherTraces();
  window.setTimeout(() => carte?.toutVoir(), 300);
});

/** Demande le nom et les jours d'une tournée, puis les range. */
async function nommer(f: FicheTrace, non: string): Promise<void> {
  const reponse = await demanderNomEtJours('Cette tournée', f.nom ?? '', f.jours ?? [], non);
  if (!reponse) return;
  await journal.renommer(f, reponse.nom);
  await journal.planifier(f, reponse.jours);
  fichiersPrets.delete(f.id);
  await afficherTraces();
}

/** En haut de l'accueil : la tournée prévue aujourd'hui, prête à être refaite. */
/** Le temps qu'une tournée prend d'habitude, dit d'avance : la moyenne de toutes les fois où elle a été faite. */
const dureeAnnoncee = (f: FicheTrace) => `Environ ${dureeRonde(dureeHabituelle(dureesConnues(f)).moyenneS)}`;

/** Ce qu'il y a dans une tournée, en quelques mots. `t` : le moment où on la regarde, pour les rues de certains jours. */
function detailsTournee(f: FicheTrace, t: number, avecDate: boolean): string {
  const d = new Date(f.debut);
  const bacs = nombreDeBacs(f);
  const rues = (f.marques ?? []).filter((m) => m.type === 'rue-a-ajouter');
  const ruesDuJour = rues.filter((m) => valableLeJour(m, t)).length;
  const marques = (f.marques?.length ?? 0) - bacs - rues.length;
  const fois = (f.passages?.length ?? 0) + 1;
  return [
    // Les jours d'abord : c'est par eux qu'on reconnaît une tournée.
    capitale(joursLisibles(f.jours ?? [])),
    avecDate && f.nom ? `enregistrée le ${deux(d.getDate())}/${deux(d.getMonth() + 1)} à ${heure(f.debut)}` : '',
    fois > 1 ? `faite ${fois} fois` : '',
    resumeTrace(f.distance, f.arrets.length, f.demiTours.length, bacs),
    // En liste : toutes les rues ajoutées. Pour la tournée du jour : celles qu'on fait aujourd'hui.
    avecDate ? (rues.length > 1 ? `${rues.length} rues ajoutées` : rues.length === 1 ? '1 rue ajoutée' : '') : ruesDuJour > 1 ? `${ruesDuJour} rues en plus aujourd'hui` : ruesDuJour === 1 ? "1 rue en plus aujourd'hui" : '',
    marques > 0 ? pluriel(marques, 'marque') : '',
  ]
    .filter(Boolean)
    .join(', ');
}

function afficherDuJour(fiches: FicheTrace[]): void {
  const maintenant = Date.now();
  const jour = JOURS[jourDe(maintenant) - 1];
  const f = tourneeDuJour(fiches, maintenant);
  // Tant qu'aucune tournée n'a de jour, on ne montre rien : il n'y a pas encore de routine.
  el.duJour.hidden = !fiches.some((x) => (x.jours?.length ?? 0) > 0);
  el.duJourTitre.textContent = `Aujourd'hui, ${jour}`;
  el.bDuJour.hidden = !f;
  if (!f) {
    el.duJourNom.textContent = 'Pas encore de tournée pour ce jour';
    el.duJourDuree.textContent = '';
    el.duJourDetail.textContent = `Enregistre-la une fois, puis donne-lui le ${jour}.`;
    el.bDuJour.onclick = null;
    return;
  }
  const d = new Date(f.debut);
  el.duJourNom.textContent = f.nom ?? `Tournée du ${deux(d.getDate())}/${deux(d.getMonth() + 1)}`;
  el.duJourDuree.textContent = dureeAnnoncee(f);
  el.duJourDetail.textContent = detailsTournee(f, maintenant, false);
  el.bDuJour.onclick = () => void guider(f, false);
}

async function afficherTraces(): Promise<void> {
  // Les tournées prévues aujourd'hui viennent en premier.
  const fiches = ordreAccueil((await journal.lister()).filter((f) => f.fin !== null), Date.now());
  el.tracesVide.hidden = fiches.length > 0;
  // Dans un navigateur, les tournées sont rangées par navigateur (et par onglet en navigation privée) : on le dit,
  // pour qu'une liste vide ne fasse pas croire qu'elles sont perdues. Installée, l'appli n'a qu'une mémoire.
  if (!installee()) el.tracesVide.textContent = "Aucune ici pour l'instant. Si tu en as déjà enregistré une, elle est restée là où tu l'as faite : dans l'appli installée sur l'écran d'accueil, ou dans un autre navigateur.";
  afficherDuJour(fiches);
  el.listeTraces.replaceChildren(
    ...fiches.map((f) => {
      const li = document.createElement('li');
      const texte = document.createElement('div');
      const entete = document.createElement('div');
      entete.className = 'entete';
      const titre = document.createElement('strong');
      const d = new Date(f.debut);
      titre.textContent = f.nom ?? `${deux(d.getDate())}/${deux(d.getMonth() + 1)} à ${heure(f.debut)}`;
      // En face du nom : le temps qu'elle prend d'habitude.
      const duree = document.createElement('span');
      duree.className = 'duree';
      duree.textContent = dureeAnnoncee(f);
      entete.append(titre, duree);
      const detail = document.createElement('span');
      detail.className = 'detail';
      detail.textContent = detailsTournee(f, Date.now(), true);
      // Où en est la copie de secours : tant qu'il n'y en a pas, la tournée ne tient qu'au navigateur.
      const copie = document.createElement('span');
      const c = f.copieLe ? new Date(f.copieLe) : null;
      copie.className = c ? 'detail' : 'detail sans-copie';
      copie.textContent = c ? `Copie mise à l'abri le ${deux(c.getDate())}/${deux(c.getMonth() + 1)}.` : "Pas encore de copie hors de l'appli : touche « Envoyer », puis « Enregistrer dans Fichiers ».";
      texte.append(entete, detail, copie);

      const refaire = bouton('Refaire cette tournée', 'principal', () => void guider(f, false));
      const petits = document.createElement('div');
      petits.className = 'grille';
      petits.append(
        bouton('Essayer', '', () => void guider(f, true)),
        bouton('Envoyer', '', () => void envoyerTrace(f)),
        bouton('Nom et jours', '', () => void nommer(f, 'Annuler')),
        bouton('Ajouter une rue', '', () => void ajouterRues(f)),
        bouton('Supprimer', 'arret large', async () => {
          if (!(await demander('Supprimer cette tournée ?', 'Elle sera effacée du téléphone pour de bon.', 'Oui, supprimer'))) return;
          await journal.supprimer(f);
          fichiersPrets.delete(f.id);
          if (ficheTrace?.id === f.id) {
            ficheTrace = null;
            enregistreur = null;
            ligne = [];
            dessinerTrace();
          }
          await afficherTraces();
          dire('Tournée supprimée.');
        }),
      );
      li.append(texte, refaire, petits);
      return li;
    }),
  );
}

el.fTrace.addEventListener('change', async () => {
  const fichier = el.fTrace.files?.[0];
  el.fTrace.value = '';
  if (!fichier) return;
  try {
    if (fichier.size > 30e6) throw new Error('Ce fichier est trop gros pour être une trace.');
    const recue = await journal.importer(await fichier.text());
    await journal.noterCopie(recue, Date.now());
    await afficherTraces();
    dire('Trace ajoutée. Tu peux la refaire, ou l\'essayer sans rouler.');
  } catch (e) {
    dire(e instanceof Error ? e.message : "Ce fichier n'a pas pu être lu.");
  }
});

/** Au lancement : reprend un enregistrement interrompu depuis peu, sinon le clôt proprement. */
async function reprendre(): Promise<void> {
  const garde = await stockage.lire<{ essai: EtatEssai; sauveLe: number }>('essai');
  const fiches = await journal.lister();
  const ouverte = fiches.find((f) => f.fin === null);
  if (garde && garde.essai.fin === null && ouverte && Date.now() - garde.sauveLe <= REPRISE_MAX_MS) {
    await demarrer({ essai: garde.essai, fiche: ouverte });
    await afficherTraces();
    return;
  }
  for (const f of fiches) if (f.fin === null) await journal.clore(f, f.majLe);
  ficheTrace = fiches[0] ?? null;
  if (ficheTrace) {
    // La dernière trace est remise sur la carte.
    ligne = ligneDe(await journal.points(ficheTrace), ficheTrace.arrets);
    dessinerTrace();
    if (ligne.length > 1) carte?.toutVoir();
  }
  if (garde) {
    essai = { ...garde.essai, reprises: garde.essai.reprises ?? 0 };
    if (essai.fin === null) {
      terminer(essai, garde.sauveLe);
      await stockage.ecrire('essai', { essai, sauveLe: garde.sauveLe });
      montrerResultat("L'appli s'est fermée pendant l'enregistrement. Ce qui a été mesuré avant est gardé.");
    } else {
      montrerResultat('');
    }
  }
  await afficherTraces();
}

// ───────── Démarrage ─────────

async function demarrage(): Promise<void> {
  majReseau();
  el.version.textContent = version();

  registerSW({
    immediate: true,
    onOfflineReady: () => dire("L'appli est prête, même sans réseau."),
  });

  if (!(await stockage.lire<boolean>('securite-vue').catch(() => true))) el.securite.hidden = false;
  el.bSecurite.addEventListener('click', () => {
    el.securite.hidden = true;
    void stockage.ecrire('securite-vue', true);
  });

  if (!installee()) {
    const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent);
    el.installer.textContent = iphone
      ? "Pour ne rien perdre, installe l'appli : touche le bouton Partager de Safari, puis « Sur l'écran d'accueil », et ouvre-la toujours depuis son icône. Elle garde alors ses tournées à part, sans onglet à retrouver."
      : "Pour ne rien perdre, installe l'appli sur l'écran d'accueil depuis le menu du navigateur, et ouvre-la depuis son icône.";
    el.installer.hidden = false;
  }

  if (!ecran.supporte()) voyant('c-ecran', 'ko', ECRAN_A_REGLER);
  if (!position.disponible()) voyant('c-gps', 'ko', textesGps.absent);

  await Promise.all([preparerCarte(), preparerVoix()]);
  await reprendre().catch(() => undefined);
}

void demarrage();
