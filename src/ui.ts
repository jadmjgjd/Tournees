// Ce que les écrans ont en commun : les éléments de la page, les messages, les questions,
// la plaque de rue, le cadran de vitesse et les flèches des consignes.

import type { Carte } from './carte/carte';
import type { SuiviRue } from './carte/rue';
import type { TypeManoeuvre } from './guidage/parcours';
import { JOURS } from './trace/jours';
import { TYPES_MARQUE, aSonBouton, distanceLisible, texteFinTour, type TypeMarque } from './trace/trace';

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export const el = {
  reseau: $('reseau'),
  carte: $('carte'),
  carteVide: $('carte-vide'),
  consigne: $('consigne'),
  consigneFleche: $('consigne-fleche'),
  consigneDistance: $('consigne-distance'),
  consigneRue: $('consigne-rue'),
  consigneSuite: $('consigne-suite'),
  consigneSuiteFleche: $('consigne-suite-fleche'),
  consigneSuiteRue: $('consigne-suite-rue'),
  consigneMarque: $('consigne-marque'),
  consigneLiaison: $('consigne-liaison'),
  consigneBac: $('consigne-bac'),
  collecte: $('collecte'),
  bGauche: $<HTMLButtonElement>('b-gauche'),
  bDroite: $<HTMLButtonElement>('b-droite'),
  bRecul: $<HTMLButtonElement>('b-recul'),
  annonce: $('annonce'),
  alertePrivee: $('alerte-privee'),
  rues: $('rues'),
  bFinRues: $<HTMLButtonElement>('b-fin-rues'),
  duJour: $('du-jour'),
  duJourTitre: $('du-jour-titre'),
  duJourNom: $('du-jour-nom'),
  duJourDuree: $('du-jour-duree'),
  duJourDetail: $('du-jour-detail'),
  bDuJour: $<HTMLButtonElement>('b-du-jour'),
  choixJours: $('choix-jours'),
  version: $('version'),
  bMarquer: $<HTMLButtonElement>('b-marquer'),
  marques: $('marques'),
  choixMarques: $('choix-marques'),
  bMarqueAnnuler: $<HTMLButtonElement>('b-marque-annuler'),
  gpsCourt: $('gps-court'),
  champ: $<HTMLInputElement>('champ'),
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
  bSon: $<HTMLButtonElement>('b-son'),
  limite: $('limite'),
  bRecentrer: $<HTMLButtonElement>('b-recentrer'),
  ficheArret: $('fiche-arret'),
  installer: $('installer'),
  instruments: $('instruments'),
  cases: Array.from(document.querySelectorAll<HTMLElement>('#instruments div')),
  bCarte: $<HTMLButtonElement>('b-carte'),
  bEssai: $<HTMLButtonElement>('b-essai'),
  bVoix: $<HTMLButtonElement>('b-voix'),
  bCopier: $<HTMLButtonElement>('b-copier'),
  message: $('message'),
  traces: $('traces'),
  tracesVide: $('traces-vide'),
  listeTraces: $('liste-traces'),
  fTrace: $<HTMLInputElement>('f-trace'),
  rapport: $<HTMLTextAreaElement>('rapport'),
  securite: $('securite'),
  bSecurite: $<HTMLButtonElement>('b-securite'),
  confirmation: $('confirmation'),
  confirmationTitre: $('confirmation-titre'),
  confirmationTexte: $('confirmation-texte'),
  bOui: $<HTMLButtonElement>('b-oui'),
  bNon: $<HTMLButtonElement>('b-non'),
};

export type Etat = 'ok' | 'ko' | 'alerte' | 'attente';

export function voyant(id: string, etat: Etat, detail: string): void {
  const li = $(id);
  li.dataset.etat = etat;
  li.querySelector('.detail')!.textContent = detail;
}

let minuterieMessage: number | undefined;
/** Affiche un message. Quand la carte prend tout l'écran, il s'efface tout seul pour ne pas l'encombrer. */
export function dire(texte: string): void {
  const enRoute = document.body.classList.contains('en-route');
  window.clearTimeout(minuterieMessage);
  // En route, le message est une bulle posée sur la carte, qui s'efface seule. Sous la carte, il changerait
  // la hauteur de la carte en arrivant et en partant, et les boutons bougeraient sous le doigt.
  el.message.textContent = enRoute ? '' : texte;
  el.annonce.textContent = enRoute ? texte : '';
  el.annonce.hidden = !enRoute || texte === '';
  if (enRoute && texte !== '') {
    minuterieMessage = window.setTimeout(() => {
      el.annonce.hidden = true;
      el.annonce.textContent = '';
    }, 7000);
  }
}

/** Pose une question à deux réponses, sans fenêtre du navigateur. Rend vrai pour la première réponse. */
export function demander(titre: string, texte: string, oui: string, non = 'Annuler'): Promise<boolean> {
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

/**
 * Remplit la rangée de boutons de jours. `proposes` : les jours offerts au choix (les sept par défaut) ;
 * `allumes` : ceux qui sont choisis au départ. Rend l'ensemble vivant des jours choisis.
 */
function boutonsDeJours(proposes: number[], allumes: number[]): Set<number> {
  const choisis = new Set(allumes.filter((j) => proposes.includes(j)));
  el.choixJours.style.gridTemplateColumns = `repeat(${proposes.length}, 1fr)`;
  el.choixJours.replaceChildren(
    ...proposes.map((j) => {
      const jour = JOURS[j - 1];
      const b = document.createElement('button');
      b.type = 'button';
      // Sept jours : L, M, M, J, V, S, D (le nom entier est donné aux lecteurs d'écran). Moins : le nom en entier.
      b.textContent = proposes.length > 4 ? jour[0].toUpperCase() : jour[0].toUpperCase() + jour.slice(1);
      b.setAttribute('aria-label', jour);
      b.setAttribute('aria-pressed', String(choisis.has(j)));
      b.onclick = () => {
        if (choisis.has(j)) choisis.delete(j);
        else choisis.add(j);
        b.setAttribute('aria-pressed', String(choisis.has(j)));
      };
      return b;
    }),
  );
  el.choixJours.hidden = false;
  return choisis;
}

function rangerLesJours(): void {
  el.choixJours.hidden = true;
  el.choixJours.replaceChildren();
}

const TOUS_LES_JOURS = [1, 2, 3, 4, 5, 6, 7];

/**
 * Demande le nom d'une tournée et les jours de la semaine où elle se fait (1 pour lundi… 7 pour dimanche).
 * Rend null si on remet à plus tard.
 */
export async function demanderNomEtJours(titre: string, nom: string, jours: number[], non = 'Annuler'): Promise<{ nom: string; jours: number[] } | null> {
  const choisis = boutonsDeJours(TOUS_LES_JOURS, jours);
  el.champ.value = nom;
  el.champ.placeholder = 'Nom de la tournée';
  el.champ.hidden = false;
  const accepte = await demander(titre, 'Son nom, et les jours où tu la fais.', 'Enregistrer', non);
  el.champ.hidden = true;
  rangerLesJours();
  return accepte ? { nom: el.champ.value, jours: [...choisis].sort((a, b) => a - b) } : null;
}

/**
 * Pose une question à deux réponses, avec en plus un choix de jours parmi ceux proposés (tous allumés au départ).
 * Rend les jours choisis si la réponse est oui, null sinon.
 */
export async function demanderAvecJours(titre: string, texte: string, proposes: number[], oui: string): Promise<number[] | null> {
  const choisis = boutonsDeJours(proposes, proposes);
  const accepte = await demander(titre, texte, oui);
  rangerLesJours();
  return accepte ? [...choisis].sort((a, b) => a - b) : null;
}

/**
 * Fait choisir, parmi de gros boutons, ce qu'il y a à l'endroit qu'on marque. Rend null si on annule.
 * `tour` est le numéro du tour en cours : le premier bouton propose d'en marquer la fin.
 * `aEnlever` est le texte de la marque qu'on vient de poser ici, s'il y en a une : un bouton propose de l'enlever.
 */
export function choisirMarque(tour: number, aEnlever: string | null): Promise<TypeMarque | 'enlever' | null> {
  el.marques.hidden = false;
  return new Promise((resolve) => {
    const fin = (type: TypeMarque | 'enlever' | null) => {
      el.marques.hidden = true;
      el.choixMarques.replaceChildren();
      el.bMarqueAnnuler.onclick = null;
      resolve(type);
    };
    el.choixMarques.replaceChildren(
      // Les bacs et la marche arrière ont leurs boutons à eux : ils ne sont pas dans cette liste.
      ...(Object.keys(TYPES_MARQUE) as (keyof typeof TYPES_MARQUE)[])
        .filter((type) => !aSonBouton({ type }))
        .map((type) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = type === 'fin-tour' ? texteFinTour(tour) : TYPES_MARQUE[type];
        // La fin du tour est le choix le plus courant ici : un bouton sur toute la largeur, en premier.
        if (type === 'fin-tour') b.className = 'large principal';
        b.onclick = () => fin(type);
        return b;
      }),
    );
    if (aEnlever !== null) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'large arret';
      b.textContent = `Enlever « ${aEnlever} »`;
      b.onclick = () => fin('enlever');
      el.choixMarques.append(b);
    }
    el.bMarqueAnnuler.onclick = () => fin(null);
  });
}

/** « Version du 31/12 à 04:52 » : le moment où l'appli qui tourne a été fabriquée. */
export function version(): string {
  const d = new Date(__FABRIQUEE_LE__);
  return `Version du ${deux(d.getDate())}/${deux(d.getMonth() + 1)} à ${deux(d.getHours())}:${deux(d.getMinutes())}`;
}

export const mo = (octets: number) => Math.max(1, Math.round(octets / 1e6));
export const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;
export const deux = (n: number) => String(n).padStart(2, '0');
export const heure = (t: number) => {
  const d = new Date(t);
  return `${deux(d.getHours())}:${deux(d.getMinutes())}`;
};
export const installee = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

export function chrono(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  return h > 0 ? `${h}:${deux(Math.floor((s % 3600) / 60))}:${deux(s % 60)}` : `${deux(Math.floor(s / 60))}:${deux(s % 60)}`;
}

export function resumeTrace(distance: number, arrets: number, demiTours: number, bacs = 0): string {
  return [distanceLisible(distance), bacs > 0 ? pluriel(bacs, 'bac') : '', pluriel(arrets, 'arrêt'), pluriel(demiTours, 'demi-tour')].filter(Boolean).join(', ');
}

/** Remplit le bandeau de chiffres sous la carte : jusqu'à quatre cases « chiffre + mot ». */
/** Téléphone couché : l'écran est large mais bas, le panneau passe à droite de la carte. */
export const PAYSAGE = '(orientation: landscape) and (max-height: 540px)';

export function majInstruments(cases: [string, string][]): void {
  el.instruments.hidden = false;
  // Téléphone debout : jusqu'à quatre cases sur une rangée ; au-delà, des rangées de trois.
  // Téléphone couché : le panneau est étroit, deux cases par rangée.
  const colonnes = window.matchMedia(PAYSAGE).matches ? 2 : cases.length > 4 ? 3 : cases.length;
  el.cases.forEach((c, i) => {
    const contenu = cases[i];
    c.hidden = !contenu;
    if (!contenu) return;
    // Un trait à gauche sauf en début de rangée, un trait en haut sauf sur la première rangée.
    c.dataset.bord = `${i % colonnes > 0 ? 'g' : ''}${i >= colonnes ? 'h' : ''}`;
    c.querySelector('dt')!.textContent = contenu[0];
    const valeur = c.querySelector('dd')!;
    valeur.textContent = contenu[1];
    // Une longue valeur (« 5:12:40 », « 38,2 km ») est écrite plus petit pour tenir dans sa case, sans rien pousser.
    // Quatre cases de front : cinq caractères tiennent en grand. Trois cases, plus larges : sept.
    const enGrand = colonnes > 3 ? 5 : 7;
    valeur.dataset.longueur = String(Math.min(8, 5 + Math.max(0, contenu[1].length - enGrand)));
  });
  el.instruments.style.gridTemplateColumns = `repeat(${colonnes}, minmax(0, 1fr))`;
}

/** Le cadran de vitesse. Sous 2 km/h, le GPS tremble plus que le camion ne bouge : on affiche zéro. */
export function majVitesse(metresParSeconde: number | null): void {
  const kmh = metresParSeconde === null ? null : metresParSeconde * 3.6;
  el.vitesseValeur.textContent = kmh === null ? '–' : kmh < 2 ? '0' : String(Math.round(kmh));
}

/** La plaque de rue sous le camion. Rend le nom affiché, pour qui veut le noter. */
export function majPlaque(carte: Carte | null, suivi: SuiviRue): string | null {
  if (!carte || !carte.suit()) return null;
  const r = suivi.maj(carte.rue());
  if (!r || (!r.nom && !r.genre)) {
    el.rue.hidden = true;
    return null;
  }
  const majuscule = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  el.rueNom.textContent = r.nom ?? majuscule(r.genre);
  // Le type de route n'est écrit que s'il apprend quelque chose : « rue » devant « Rue Thiers » ne sert à rien.
  const type = r.nom && r.genre !== 'rue' ? majuscule(r.genre) : '';
  el.rueDetail.textContent = [type, r.sensUnique ? 'Sens unique' : ''].filter(Boolean).join(', ');
  el.rue.hidden = false;
  return r.nom;
}

// ───────── Les flèches des consignes ─────────

const TRAITS: Record<string, string> = {
  droite: '<path d="M22 56V32a10 10 0 0 1 10-10h14"/><path d="M38 10l12 12-12 12"/>',
  'leger-droite': '<path d="M24 56V38l18-18"/><path d="M26 18h18v18"/>',
  'demi-tour': '<path d="M44 56V28a10 10 0 0 0-20 0v14"/><path d="M12 32l12 12 12-12"/>',
  droit: '<path d="M32 56V12"/><path d="M18 26l14-16 14 16"/>',
  fini: '<path d="M12 34l14 14 26-30"/>',
};

export type Fleche = TypeManoeuvre | 'droit' | 'fini';

/** Le dessin d'une flèche de consigne. Les virages à gauche sont le miroir des virages à droite. */
export function fleche(type: Fleche): string {
  const miroir = type === 'gauche' || type === 'leger-gauche';
  const traits = TRAITS[miroir ? type.replace('gauche', 'droite') : type];
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${miroir ? `<g transform="translate(64 0) scale(-1 1)">${traits}</g>` : traits}</svg>`;
}
