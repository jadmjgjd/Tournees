// Étape 1 : essai technique et tracker.
// Un enregistrement fait deux choses à la fois :
//  - il garde la trace du trajet (positions, arrêts, demi-tours), pour refaire la tournée plus tard ;
//  - il mesure ce dont tout le reste dépend sur un vrai téléphone : carte hors ligne, GPS continu,
//    écran allumé, voix française.

import { registerSW } from 'virtual:pwa-register';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow-semi-condensed/latin-600.css';
import '@fontsource/barlow-semi-condensed/latin-700.css';
import './style.css';
import { chargerCarte, infoServeur, telechargerCarte, type FicheCarte } from './carte/archive';
import { creerCarte, type Carte } from './carte/carte';
import { SuiviRue } from './carte/rue';
import {
  bilan,
  decrireAppareil,
  noterPosition,
  noterReseau,
  noterVisibilite,
  nouvelEssai,
  rapport,
  terminer,
  type Contexte,
  type EtatEssai,
  type Verdict,
} from './essai';
import { EcranNavigateur } from './services/ecran';
import { PositionNavigateur, type ErreurPosition, type Position } from './services/position';
import { StockageIndexedDB } from './services/stockage';
import { VoixNavigateur, type EtatVoix } from './services/voix';
import { JournalTraces, type FicheTrace } from './trace/journal';
import { Enregistreur, distanceLisible, dureeLisible } from './trace/trace';

const NOM_CARTE = 'grenoble';
const URL_CARTE: string = import.meta.env.VITE_CARTE_URL ?? 'carte/grenoble.pmtiles';
const PHRASE = 'Dans deux cents mètres, tournez à droite, rue Ampère.';
/** La voix se fait entendre à ces minutes-là, puis se tait : assez pour prouver qu'elle marche sans toucher l'écran. */
const ANNONCES_MIN = [5, 10, 20, 30];
/** Au-dessus de 5 km/h, celui qui conduit ne peut rien toucher. */
const VITESSE_MAX_BOUTONS = 1.4;
/** Une appli fermée depuis moins de 15 minutes reprend son enregistrement toute seule. */
const REPRISE_MAX_MS = 15 * 60 * 1000;
const PAS_ECRITURE_MS = 15000;

const stockage = new StockageIndexedDB();
const position = new PositionNavigateur();
const voix = new VoixNavigateur();
const ecran = new EcranNavigateur();
const journal = new JournalTraces(stockage);
const suiviRue = new SuiviRue();

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const el = {
  reseau: $('reseau'),
  carte: $('carte'),
  carteVide: $('carte-vide'),
  rue: $('rue'),
  rueDetail: $('rue-detail'),
  rueNom: $('rue-nom'),
  vues: $('vues'),
  vitesse: $('vitesse'),
  vitesseValeur: $('vitesse-valeur'),
  bPlus: $<HTMLButtonElement>('b-plus'),
  bMoins: $<HTMLButtonElement>('b-moins'),
  bTout: $<HTMLButtonElement>('b-tout'),
  bArrets: $<HTMLButtonElement>('b-arrets'),
  bRecentrer: $<HTMLButtonElement>('b-recentrer'),
  ficheArret: $('fiche-arret'),
  installer: $('installer'),
  instruments: $('instruments'),
  iDuree: $('i-duree'),
  iDistance: $('i-distance'),
  iArrets: $('i-arrets'),
  iDemiTours: $('i-demi-tours'),
  bCarte: $<HTMLButtonElement>('b-carte'),
  bEssai: $<HTMLButtonElement>('b-essai'),
  bVoix: $<HTMLButtonElement>('b-voix'),
  bCopier: $<HTMLButtonElement>('b-copier'),
  message: $('message'),
  traces: $('traces'),
  listeTraces: $('liste-traces'),
  rapport: $<HTMLTextAreaElement>('rapport'),
  securite: $('securite'),
  bSecurite: $<HTMLButtonElement>('b-securite'),
  confirmation: $('confirmation'),
  confirmationTitre: $('confirmation-titre'),
  confirmationTexte: $('confirmation-texte'),
  bOui: $<HTMLButtonElement>('b-oui'),
  bNon: $<HTMLButtonElement>('b-non'),
};

type Etat = Verdict | 'attente';
function voyant(id: string, etat: Etat, detail: string): void {
  const li = $(id);
  li.dataset.etat = etat;
  li.querySelector('.detail')!.textContent = detail;
}
let minuterieMessage: number | undefined;
/** Affiche un message. Pendant un enregistrement il s'efface tout seul, pour ne pas encombrer l'écran. */
const dire = (texte: string) => {
  el.message.textContent = texte;
  window.clearTimeout(minuterieMessage);
  if (document.body.classList.contains('en-route')) {
    minuterieMessage = window.setTimeout(() => {
      if (document.body.classList.contains('en-route')) el.message.textContent = '';
    }, 8000);
  }
};
const mo = (octets: number) => Math.max(1, Math.round(octets / 1e6));
const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const deux = (n: number) => String(n).padStart(2, '0');
const heure = (t: number) => {
  const d = new Date(t);
  return `${deux(d.getHours())}:${deux(d.getMinutes())}`;
};
const installee = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

let carte: Carte | null = null;
let fiche: FicheCarte | null = null;
let carteVueSansReseau = false;
let etatVoix: EtatVoix = { disponible: false, nom: null, horsLigne: null };

// L'enregistrement en cours.
let essai: EtatEssai | null = null;
let enregistreur: Enregistreur | null = null;
let ficheTrace: FicheTrace | null = null;
/** Vrai si c'est un collègue qui conduit : celui qui tient le téléphone peut alors tout toucher. */
let passager = false;
let ecrits = 0;
let ligne: [number, number][] = [];
let derniere: Position | null = null;
let horloge: number | null = null;
let annoncesFaites = 0;
let derniereEcriture = 0;
let ecriture: Promise<void> = Promise.resolve();
const enCours = () => essai !== null && essai.fin === null && enregistreur !== null;

/** Vrai quand le conducteur roule : aucun bouton ne doit répondre. */
function roule(): boolean {
  return enCours() && !passager && derniere !== null && Date.now() - derniere.horodatage < 5000 && (derniere.vitesse ?? 0) > VITESSE_MAX_BOUTONS;
}

/** À mettre au début de chaque bouton : refuse le geste si le conducteur roule. */
function refuseEnRoulant(): boolean {
  if (!roule()) return false;
  dire("À l'arrêt seulement : les boutons ne répondent pas quand le camion roule.");
  return true;
}

// ───────── Questions à deux réponses, sans fenêtre du navigateur ─────────

function demander(titre: string, texte: string, oui: string, non = 'Annuler'): Promise<boolean> {
  el.confirmationTitre.textContent = titre;
  el.confirmationTexte.textContent = texte;
  el.bOui.textContent = oui;
  el.bNon.textContent = non;
  el.confirmation.hidden = false;
  return new Promise((resolve) => {
    const fin = (reponse: boolean) => {
      el.confirmation.hidden = true;
      el.bOui.onclick = null;
      el.bNon.onclick = null;
      resolve(reponse);
    };
    el.bOui.onclick = () => fin(true);
    el.bNon.onclick = () => fin(false);
  });
}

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
  el.bArrets.hidden = false;
  c.surSuivi((suit) => {
    // « Recentrer » ne sert que s'il y a un camion à suivre. Il prend alors la place de la plaque de rue.
    el.bRecentrer.hidden = suit || !enCours();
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

el.bPlus.addEventListener('click', () => {
  if (!refuseEnRoulant()) carte?.changerVue(-1);
});
el.bMoins.addEventListener('click', () => {
  if (!refuseEnRoulant()) carte?.changerVue(1);
});
el.bTout.addEventListener('click', () => {
  if (!refuseEnRoulant()) carte?.toutVoir();
});
el.bRecentrer.addEventListener('click', () => {
  if (!refuseEnRoulant()) carte?.recentrer();
});
el.bArrets.addEventListener('click', () => {
  if (refuseEnRoulant()) return;
  const visibles = el.bArrets.getAttribute('aria-pressed') !== 'true';
  el.bArrets.setAttribute('aria-pressed', String(visibles));
  el.bArrets.textContent = visibles ? 'Arrêts affichés' : 'Arrêts cachés';
  carte?.arretsVisibles(visibles);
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

async function preparerCarte(): Promise<void> {
  carteVueSansReseau = (await stockage.lire<boolean>('carte-vue-sans-reseau')) ?? false;
  try {
    if (await afficherCarte()) return;
  } catch {
    voyant('c-carte', 'ko', "La carte enregistrée ne s'ouvre pas. Télécharge-la de nouveau.");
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
    await afficherCarte();
    dire('Carte enregistrée sur le téléphone.');
  } catch (e) {
    voyant('c-carte', 'ko', `Téléchargement raté : ${e instanceof Error ? e.message : 'erreur'}. Réessaie.`);
  } finally {
    el.bCarte.disabled = false;
  }
});

function dessinerTrace(): void {
  carte?.montrerTrace(ligne, (enregistreur ?? ficheTrace)?.arrets ?? []);
}

/** La plaque de rue, sous le camion : le nom de la rue où il se trouve, et son type en petit. */
function majRue(): void {
  if (!carte || !carte.suit()) return;
  const r = suiviRue.maj(carte.rue());
  if (!r || (!r.nom && !r.genre)) {
    el.rue.hidden = true;
    return;
  }
  const majuscule = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  el.rueNom.textContent = r.nom ?? majuscule(r.genre);
  el.rueDetail.textContent = [r.nom ? majuscule(r.genre) : '', r.sensUnique ? 'Sens unique' : ''].filter(Boolean).join(' · ');
  el.rue.hidden = false;
}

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

async function annoncer(texte: string): Promise<boolean> {
  try {
    await voix.dire(texte);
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
  majVoix(await annoncer(PHRASE));
  el.bVoix.disabled = false;
});

// ───────── Enregistrement ─────────

const textesGps: Record<ErreurPosition, string> = {
  refuse: 'Position refusée. Autorise la position pour cette appli dans les réglages du téléphone.',
  indisponible: 'Position introuvable pour le moment.',
  delai: 'Le GPS met trop de temps à répondre.',
  absent: "Ce téléphone ne donne pas la position à l'appli.",
};

function chrono(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  return h > 0 ? `${h}:${deux(Math.floor((s % 3600) / 60))}:${deux(s % 60)}` : `${deux(Math.floor(s / 60))}:${deux(s % 60)}`;
}

function resumeTrace(distance: number, arrets: number, demiTours: number): string {
  return `${distanceLisible(distance)}, ${pluriel(arrets, 'arrêt')}, ${pluriel(demiTours, 'demi-tour')}`;
}

function contexte(): Contexte {
  const source = enregistreur ?? ficheTrace;
  return {
    appareil: decrireAppareil(navigator.userAgent),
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
        const nouveaux = enregistreur.points.slice(ecrits);
        ecrits += nouveaux.length;
        await journal.ajouter(ficheTrace, nouveaux, enregistreur, t);
      }
    })
    .catch(() => {
      dire("Attention : l'enregistrement n'arrive pas à s'écrire sur le téléphone.");
    });
  return ecriture;
}

function majEcran(): void {
  if (!essai) return;
  if (!essai.ecranSupporte) voyant('c-ecran', 'ko', "Ce téléphone ne laisse pas l'appli garder l'écran allumé.");
  else if (!essai.ecranObtenu) voyant('c-ecran', 'ko', "Le téléphone a refusé de garder l'écran allumé.");
  else if (essai.ecranPertes > 0) voyant('c-ecran', 'alerte', `Écran repris par le téléphone ${essai.ecranPertes} fois.`);
  else voyant('c-ecran', 'ok', essai.fin === null ? "L'écran reste allumé." : "L'écran est resté allumé tout du long.");
}

/** Le bandeau de chiffres : durée, distance, arrêts, demi-tours. */
function majInstruments(dureeMs: number, distance: number, arrets: number, demiTours: number): void {
  el.instruments.hidden = false;
  el.iDuree.textContent = chrono(dureeMs);
  el.iDistance.textContent = distanceLisible(distance);
  el.iArrets.textContent = String(arrets);
  el.iDemiTours.textContent = String(demiTours);
}

function majStats(): void {
  if (!enregistreur || !essai) return;
  majInstruments(Date.now() - essai.debut, enregistreur.distance, enregistreur.arrets.length + (enregistreur.aLArret ? 1 : 0), enregistreur.demiTours.length);
}

function surPosition(p: Position): void {
  if (!essai || essai.fin !== null || !enregistreur) return;
  noterPosition(essai, Date.now(), p.precision);
  const garde = enregistreur.ajouter(p);
  if (garde) ligne.push([garde.lon, garde.lat]);
  // Quand le GPS ne donne ni vitesse ni cap, on prend ceux que le tracker a déduits du déplacement.
  const dernierPoint = enregistreur.points[enregistreur.points.length - 1];
  const complete: Position = { ...p, vitesse: p.vitesse ?? enregistreur.vitesse, cap: p.cap ?? garde?.c ?? dernierPoint?.c ?? null };
  derniere = complete;
  // Sous 2 km/h, le GPS tremble plus que le camion ne bouge : on affiche zéro.
  const kmh = complete.vitesse === null ? null : complete.vitesse * 3.6;
  el.vitesseValeur.textContent = kmh === null ? '–' : kmh < 2 ? '0' : String(Math.round(kmh));
  if (carte) {
    carte.verrouiller(roule());
    carte.montrerPosition(complete);
    majRue();
  }
  const n = essai.positions;
  voyant('c-gps', 'ok', `Précision ± ${Math.round(p.precision)} m, ${n} position${n > 1 ? 's reçues' : ' reçue'}.`);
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
    passager = ficheTrace.passager === true;
    const points = await journal.points(ficheTrace);
    enregistreur = Enregistreur.reprendre({
      points,
      arrets: ficheTrace.arrets,
      demiTours: ficheTrace.demiTours,
      distance: ficheTrace.distance,
      rejetees: ficheTrace.rejetees,
    });
    ecrits = points.length;
    ligne = points.map((p) => [p.lon, p.lat] as [number, number]);
    annoncesFaites = ANNONCES_MIN.filter((m) => t - reprise.essai.debut >= m * 60000).length;
  } else {
    essai = nouvelEssai(t, ecran.supporte(), navigator.onLine);
    enregistreur = new Enregistreur();
    ecrits = 0;
    ligne = [];
    annoncesFaites = 0;
    // La voix doit partir dans le geste du toucher, avant toute attente, sinon l'iPhone la refuse.
    void annoncer(PHRASE).then(majVoix);
    ficheTrace = await journal.creer(t, passager);
  }
  derniere = null;
  document.body.classList.add('en-route');
  dire('');
  el.rapport.hidden = true;
  el.ficheArret.hidden = true;
  el.bCopier.disabled = true;
  el.vitesseValeur.textContent = '–';
  el.vitesse.hidden = false;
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
  carte?.verrouiller(false);
  carte?.cacherCamion();
  document.body.classList.remove('en-route');
  el.rue.hidden = true;
  el.vitesse.hidden = true;
  el.bRecentrer.hidden = true;
  dessinerTrace();
  montrerResultat('Enregistrement terminé. Tu peux envoyer la trace et copier le résultat technique.');
  await afficherTraces();
  // La carte change de taille en quittant l'écran d'enregistrement : on attend qu'elle se soit redessinée.
  window.setTimeout(() => carte?.toutVoir(), 300);
}

function montrerResultat(texte: string): void {
  if (!essai) return;
  const b = bilan(essai, Date.now());
  const resume = enregistreur ?? ficheTrace;
  majInstruments((essai.fin ?? Date.now()) - essai.debut, resume?.distance ?? 0, resume?.arrets.length ?? 0, resume?.demiTours.length ?? 0);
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
  if (!enCours()) {
    passager = await demander('Qui conduit ?', "Si c'est toi, les boutons ne répondront qu'à l'arrêt.", 'Un collègue', 'Moi');
    el.bEssai.disabled = true;
    await demarrer().catch(() => dire("L'enregistrement n'a pas pu démarrer."));
    el.bEssai.disabled = false;
    return;
  }
  if (refuseEnRoulant()) return;
  if (await demander("Arrêter l'enregistrement ?", 'La trace sera gardée sur le téléphone.', 'Oui, arrêter')) await arreter();
});

ecran.surPerte(() => {
  // En arrière-plan, le téléphone reprend toujours l'écran : ce n'est pas une panne.
  if (essai && essai.fin === null && document.visibilityState === 'visible') {
    essai.ecranPertes += 1;
    majEcran();
    void ecran.garderAllume();
  }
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

/** Fichiers déjà préparés, pour que le partage parte dans le geste du toucher. */
const fichiersPrets = new Map<string, File[]>();

async function envoyerTrace(f: FicheTrace): Promise<void> {
  let fichiers = fichiersPrets.get(f.id);
  if (!fichiers) {
    const { nom, texte } = await journal.exporter(f);
    fichiers = [new File([texte], `${nom}.json`, { type: 'application/json' }), new File([texte], `${nom}.txt`, { type: 'text/plain' })];
    fichiersPrets.set(f.id, fichiers);
  }
  for (const fichier of fichiers) {
    if (!navigator.canShare?.({ files: [fichier] })) continue;
    try {
      await navigator.share({ files: [fichier], title: fichier.name });
      dire('Trace envoyée. Dans la conversation avec Claude, joins ce fichier à ton message.');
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
  dire(`Fichier ${fichiers[0].name} enregistré. Joins-le à ton message dans la conversation avec Claude.`);
}

async function afficherTraces(): Promise<void> {
  const fiches = (await journal.lister()).filter((f) => f.fin !== null);
  el.traces.hidden = fiches.length === 0;
  el.listeTraces.replaceChildren(
    ...fiches.map((f) => {
      const li = document.createElement('li');
      const texte = document.createElement('div');
      const titre = document.createElement('strong');
      const d = new Date(f.debut);
      titre.textContent = `${deux(d.getDate())}/${deux(d.getMonth() + 1)} à ${heure(f.debut)}`;
      const detail = document.createElement('span');
      detail.className = 'detail';
      detail.textContent = `${dureeLisible((f.fin ?? f.majLe) - f.debut)}, ${resumeTrace(f.distance, f.arrets.length, f.demiTours.length)}`;
      texte.append(titre, detail);
      const boutons = document.createElement('div');
      boutons.className = 'paire';
      const envoyer = document.createElement('button');
      envoyer.type = 'button';
      envoyer.textContent = 'Envoyer';
      envoyer.addEventListener('click', () => void envoyerTrace(f));
      const supprimer = document.createElement('button');
      supprimer.type = 'button';
      supprimer.className = 'arret';
      supprimer.textContent = 'Supprimer';
      supprimer.addEventListener('click', async () => {
        if (!(await demander('Supprimer cette trace ?', 'Elle sera effacée du téléphone pour de bon.', 'Oui, supprimer'))) return;
        await journal.supprimer(f);
        fichiersPrets.delete(f.id);
        if (ficheTrace?.id === f.id) {
          ficheTrace = null;
          enregistreur = null;
          ligne = [];
          dessinerTrace();
        }
        await afficherTraces();
        dire('Trace supprimée.');
      });
      boutons.append(envoyer, supprimer);
      li.append(texte, boutons);
      return li;
    }),
  );
}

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
    ligne = (await journal.points(ficheTrace)).map((p) => [p.lon, p.lat] as [number, number]);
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
      montrerResultat('Résultat du dernier enregistrement.');
    }
  }
  await afficherTraces();
}

// ───────── Démarrage ─────────

async function demarrage(): Promise<void> {
  majReseau();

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
      ? "Pour un vrai essai, installe l'appli : touche le bouton Partager de Safari, puis « Sur l'écran d'accueil ». Ouvre-la ensuite depuis son icône."
      : "Pour un vrai essai, installe l'appli sur l'écran d'accueil depuis le menu du navigateur.";
    el.installer.hidden = false;
  }

  if (!ecran.supporte()) voyant('c-ecran', 'ko', "Ce téléphone ne laisse pas l'appli garder l'écran allumé.");
  if (!position.disponible()) voyant('c-gps', 'ko', textesGps.absent);

  await Promise.all([preparerCarte(), preparerVoix()]);
  await reprendre().catch(() => undefined);
}

void demarrage();
