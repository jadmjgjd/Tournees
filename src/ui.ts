// Ce que les écrans ont en commun : les éléments de la page, les messages, les questions,
// la plaque de rue, le cadran de vitesse et les flèches des consignes.

import type { Carte } from './carte/carte';
import type { SuiviRue } from './carte/rue';
import type { TypeManoeuvre } from './guidage/parcours';
import { distanceLisible } from './trace/trace';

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
  el.message.textContent = texte;
  window.clearTimeout(minuterieMessage);
  if (document.body.classList.contains('en-route')) {
    minuterieMessage = window.setTimeout(() => {
      if (document.body.classList.contains('en-route')) el.message.textContent = '';
    }, 8000);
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

export function resumeTrace(distance: number, arrets: number, demiTours: number): string {
  return `${distanceLisible(distance)}, ${pluriel(arrets, 'arrêt')}, ${pluriel(demiTours, 'demi-tour')}`;
}

/** Remplit le bandeau de chiffres sous la carte : jusqu'à quatre cases « chiffre + mot ». */
export function majInstruments(cases: [string, string][]): void {
  el.instruments.hidden = false;
  el.cases.forEach((c, i) => {
    const contenu = cases[i];
    c.hidden = !contenu;
    if (!contenu) return;
    c.querySelector('dt')!.textContent = contenu[0];
    c.querySelector('dd')!.textContent = contenu[1];
  });
  el.instruments.style.gridTemplateColumns = `repeat(${cases.length}, 1fr)`;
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
