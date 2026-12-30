// Étape 1 : essai technique. Cette page vérifie sur un vrai téléphone les quatre choses
// dont tout le reste dépend : carte hors ligne, GPS continu, écran allumé, voix française.

import { registerSW } from 'virtual:pwa-register';
import './style.css';
import { chargerCarte, infoServeur, telechargerCarte, type FicheCarte } from './carte/archive';
import { creerCarte, type Carte } from './carte/carte';
import {
  DUREE_ESSAI_MS,
  bilan,
  decrireAppareil,
  noterPosition,
  noterReseau,
  noterVisibilite,
  nouvelEssai,
  rapport,
  terminer,
  type EtatEssai,
  type Verdict,
} from './essai';
import { EcranNavigateur } from './services/ecran';
import { PositionNavigateur, type ErreurPosition } from './services/position';
import { StockageIndexedDB } from './services/stockage';
import { VoixNavigateur, type EtatVoix } from './services/voix';

const NOM_CARTE = 'grenoble';
const URL_CARTE: string = import.meta.env.VITE_CARTE_URL ?? 'carte/grenoble.pmtiles';
const PHRASE = 'Dans deux cents mètres, tournez à droite, rue Ampère.';

const stockage = new StockageIndexedDB();
const position = new PositionNavigateur();
const voix = new VoixNavigateur();
const ecran = new EcranNavigateur();

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const el = {
  reseau: $('reseau'),
  carte: $('carte'),
  carteVide: $('carte-vide'),
  installer: $('installer'),
  chrono: $('chrono'),
  chronoTemps: $('chrono-temps'),
  bCarte: $<HTMLButtonElement>('b-carte'),
  bEssai: $<HTMLButtonElement>('b-essai'),
  bVoix: $<HTMLButtonElement>('b-voix'),
  bCopier: $<HTMLButtonElement>('b-copier'),
  message: $('message'),
  rapport: $<HTMLTextAreaElement>('rapport'),
  securite: $('securite'),
  bSecurite: $<HTMLButtonElement>('b-securite'),
};

type Etat = Verdict | 'attente';
function voyant(id: string, etat: Etat, detail: string): void {
  const li = $(id);
  li.dataset.etat = etat;
  li.querySelector('.detail')!.textContent = detail;
}
const dire = (texte: string) => {
  el.message.textContent = texte;
};
const mo = (octets: number) => Math.max(1, Math.round(octets / 1e6));
const installee = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

let carte: Carte | null = null;
let fiche: FicheCarte | null = null;
let carteVueSansReseau = false;
let etatVoix: EtatVoix = { disponible: false, nom: null, horsLigne: null };
let essai: EtatEssai | null = null;
let horloge: number | null = null;
let derniereAnnonceMin = 0;
let derniereSauvegarde = 0;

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

async function afficherCarte(): Promise<boolean> {
  const chargee = await chargerCarte(stockage, NOM_CARTE);
  if (!chargee) return false;
  fiche = chargee.fiche;
  el.carteVide.hidden = true;
  if (!carte) carte = await creerCarte(el.carte, chargee.source);
  await carte.prete();
  if (!navigator.onLine) {
    carteVueSansReseau = true;
    void stockage.ecrire('carte-vue-sans-reseau', true);
  }
  voyant(
    'c-carte',
    'ok',
    carteVueSansReseau
      ? `Affichée sans réseau · ${mo(fiche.taille)} Mo sur le téléphone`
      : `Enregistrée sur le téléphone · ${mo(fiche.taille)} Mo. Coupe le réseau et rouvre l'appli pour vérifier.`,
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
    voyant('c-carte', 'ko', "Pas de carte sur le téléphone et pas de réseau. Reviens avec du réseau.");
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

// ───────── Voix ─────────

async function preparerVoix(): Promise<void> {
  etatVoix = await voix.etat();
  if (!etatVoix.disponible) {
    voyant('c-voix', 'ko', "Aucune voix française sur ce téléphone. L'appli marchera avec l'affichage seul.");
    el.bVoix.disabled = true;
    return;
  }
  const horsLigne = etatVoix.horsLigne === true ? 'marche sans réseau' : etatVoix.horsLigne === false ? 'a besoin du réseau' : 'réseau : inconnu';
  voyant('c-voix', 'attente', `${etatVoix.nom} · ${horsLigne}. Touche « Dire la phrase ».`);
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

el.bVoix.addEventListener('click', async () => {
  el.bVoix.disabled = true;
  const ok = await annoncer(PHRASE);
  voyant('c-voix', ok ? 'ok' : 'ko', ok ? `${etatVoix.nom} · phrase dite.` : "La phrase n'a pas pu être dite.");
  el.bVoix.disabled = false;
});

// ───────── Essai de 30 minutes ─────────

const textesGps: Record<ErreurPosition, string> = {
  refuse: "Position refusée. Autorise la position pour cette appli dans les réglages du téléphone.",
  indisponible: 'Position introuvable pour le moment.',
  delai: 'Le GPS met trop de temps à répondre.',
  absent: "Ce téléphone ne donne pas la position à l'appli.",
};

function chrono(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function contexte() {
  return {
    appareil: decrireAppareil(navigator.userAgent),
    installee: installee(),
    carteOk: carte !== null,
    carteMo: fiche ? mo(fiche.taille) : null,
    carteVueSansReseau,
    voixNom: etatVoix.nom,
    voixHorsLigne: etatVoix.horsLigne,
  };
}

function sauver(): void {
  if (!essai) return;
  derniereSauvegarde = Date.now();
  void stockage.ecrire('essai', { essai, sauveLe: derniereSauvegarde });
}

function majEcran(): void {
  if (!essai) return;
  if (!essai.ecranSupporte) voyant('c-ecran', 'ko', "Ce téléphone ne laisse pas l'appli garder l'écran allumé.");
  else if (!essai.ecranObtenu) voyant('c-ecran', 'ko', "Le téléphone a refusé de garder l'écran allumé.");
  else if (essai.ecranPertes > 0) voyant('c-ecran', 'alerte', `Écran repris par le téléphone ${essai.ecranPertes} fois.`);
  else voyant('c-ecran', 'ok', essai.fin === null ? "L'écran reste allumé." : "L'écran est resté allumé tout l'essai.");
}

function tic(): void {
  if (!essai || essai.fin !== null) return;
  const t = Date.now();
  const ecoule = t - essai.debut;
  el.chronoTemps.textContent = chrono(Math.min(ecoule, DUREE_ESSAI_MS));
  if (essai.dernierePosition !== null) {
    const age = Math.round((t - essai.dernierePosition) / 1000);
    if (age > 15) voyant('c-gps', 'alerte', `Plus de position depuis ${age} s.`);
  }
  const minutes = Math.floor(ecoule / 60000);
  if (minutes >= derniereAnnonceMin + 5 && ecoule < DUREE_ESSAI_MS) {
    derniereAnnonceMin = minutes;
    void annoncer(`Essai en cours depuis ${minutes} minutes.`);
  }
  if (t - derniereSauvegarde > 5000) sauver();
  if (ecoule >= DUREE_ESSAI_MS) void arreterEssai(true);
}

async function demarrerEssai(): Promise<void> {
  const t = Date.now();
  essai = nouvelEssai(t, ecran.supporte(), navigator.onLine);
  derniereAnnonceMin = 0;
  el.rapport.hidden = true;
  el.bCopier.disabled = true;
  el.chrono.hidden = false;
  el.chronoTemps.textContent = '00:00';
  el.bEssai.textContent = "Arrêter l'essai";
  el.bEssai.classList.replace('principal', 'arret');
  dire("Essai en cours. Pose le téléphone sur son support et roule normalement.");

  // La voix doit partir dans le geste du toucher, sinon l'iPhone la refuse.
  void annoncer(PHRASE).then((ok) => {
    voyant('c-voix', ok ? 'ok' : 'ko', ok ? `${etatVoix.nom} · phrase dite.` : "La phrase n'a pas pu être dite.");
  });

  essai.ecranObtenu = await ecran.garderAllume();
  majEcran();

  voyant('c-gps', 'attente', 'Recherche de la position…');
  position.demarrer(
    (p) => {
      if (!essai || essai.fin !== null) return;
      noterPosition(essai, Date.now(), p.precision);
      carte?.montrerPosition(p, true);
      const n = essai.positions;
      voyant('c-gps', 'ok', `Précision ± ${Math.round(p.precision)} m · ${n} position${n > 1 ? 's reçues' : ' reçue'}`);
      if (n === 1) sauver();
    },
    (e) => {
      voyant('c-gps', e === 'delai' || e === 'indisponible' ? 'alerte' : 'ko', textesGps[e]);
    },
  );

  horloge = window.setInterval(tic, 1000);
  sauver();
}

async function arreterEssai(complet: boolean): Promise<void> {
  if (!essai || essai.fin !== null) return;
  const t = Date.now();
  if (horloge !== null) window.clearInterval(horloge);
  horloge = null;
  position.arreter();
  terminer(essai, t);
  await ecran.relacher();
  sauver();
  if (complet) void voix.dire('Essai terminé.').catch(() => undefined);
  montrerResultat(complet ? 'Essai terminé. Copie le résultat et colle-le dans la conversation.' : 'Essai arrêté avant 30 minutes. Tu peux quand même copier le résultat.');
}

function montrerResultat(texte: string): void {
  if (!essai) return;
  const b = bilan(essai, Date.now());
  el.chrono.hidden = false;
  el.chronoTemps.textContent = chrono(Math.min((essai.fin ?? Date.now()) - essai.debut, DUREE_ESSAI_MS));
  el.bEssai.textContent = "Refaire l'essai";
  el.bEssai.classList.replace('arret', 'principal');
  el.bCopier.disabled = false;
  if (essai.positions === 0) voyant('c-gps', 'ko', "Aucune position reçue pendant l'essai.");
  else if (b.gps === 'alerte') voyant('c-gps', 'alerte', `${essai.positions} positions, mais un trou de ${Math.round(essai.trouMaxMs / 1000)} s.`);
  else voyant('c-gps', 'ok', `${essai.positions} positions, sans trou de plus de ${Math.round(essai.trouMaxMs / 1000)} s.`);
  majEcran();
  dire(texte);
}

el.bEssai.addEventListener('click', () => {
  if (essai && essai.fin === null) void arreterEssai(false);
  else void demarrerEssai();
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
    sauver();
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

/** Si l'appli a été fermée en plein essai, on garde ce qui a été mesuré jusque-là. */
async function reprendreEssai(): Promise<void> {
  const garde = await stockage.lire<{ essai: EtatEssai; sauveLe: number }>('essai');
  if (!garde) return;
  essai = garde.essai;
  if (essai.fin === null) {
    terminer(essai, garde.sauveLe);
    sauver();
    montrerResultat("L'appli s'est fermée pendant l'essai. Voici ce qui a été mesuré avant.");
  } else {
    montrerResultat('Résultat du dernier essai.');
  }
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
  await reprendreEssai().catch(() => undefined);
}

void demarrage();
