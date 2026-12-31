// Le tracker : transforme les positions reçues en une trace compacte, et repère au passage
// les arrêts et les demi-tours. Code pur, sans navigateur : testé automatiquement.
//
// Principe : on garde tous les points utiles tels quels. Les arrêts et demi-tours repérés ici
// servent à l'affichage ; une analyse plus fine pourra toujours être refaite plus tard sur les
// points bruts, sans avoir à refaire la tournée.

import type { Position } from '../services/position';
import { joursLisibles } from './jours';

/** Un point gardé : heure (ms), latitude, longitude, précision (m), vitesse (m/s), cap (degrés). */
export interface PointTrace {
  t: number;
  lat: number;
  lon: number;
  p: number;
  v: number | null;
  c: number | null;
}

export interface Arret {
  debut: number;
  fin: number;
  lat: number;
  lon: number;
}

export interface DemiTour {
  t: number;
  lat: number;
  lon: number;
}

/** Les sortes d'endroits qu'on peut marquer d'un toucher pendant un enregistrement. */
export const TYPES_MARQUE = {
  'fin-tour': 'Fin du tour',
  'collecte-gauche': 'Bac à gauche',
  'collecte-droite': 'Bac à droite',
  collecte: 'Point de collecte',
  'marche-arriere': 'Marche arrière',
  'demi-tour': 'Demi-tour ici',
  danger: 'Attention, passage difficile',
  'rue-a-ajouter': 'Rue à ajouter ici',
  vidage: 'Vidage',
  gaz: 'Gaz',
} as const;
export type TypeMarque = keyof typeof TYPES_MARQUE | 'autre';

/** De quel côté du camion sont les bacs. */
export type Cote = 'gauche' | 'droite';

/** Le côté d'une marque de collecte ; null pour une collecte sans côté ou pour une autre sorte de marque. */
export function coteMarque(m: { type: TypeMarque }): Cote | null {
  return m.type === 'collecte-gauche' ? 'gauche' : m.type === 'collecte-droite' ? 'droite' : null;
}

/** Vrai pour un point de collecte, avec ou sans côté. */
export const estCollecte = (m: { type: TypeMarque }) => m.type === 'collecte' || coteMarque(m) !== null;

/** Vrai pour ce qui se note d'un seul appui sur son propre bouton : les bacs et la marche arrière. */
export const aSonBouton = (m: { type: TypeMarque }) => estCollecte(m) || m.type === 'marche-arriere';

/** Un endroit marqué à la main : ce que le GPS seul ne peut pas savoir. */
export interface Marque {
  t: number;
  lat: number;
  lon: number;
  type: TypeMarque;
  /** Le cap du camion à cet instant (degrés) : il dit où sont la gauche et la droite. */
  cap?: number;
  /** Pour une fin de tour : laquelle (1 pour le premier tour, 2 pour le deuxième…). */
  numero?: number;
  /**
   * Les jours de la semaine où cette marque compte (1 pour lundi… 7 pour dimanche). Absent : tous les jours.
   * Sert aux rues qu'on ne fait que certains jours : la même tournée, avec une rue de plus le lundi.
   */
  jours?: number[];
  /** Un mot libre, pour les marques venues d'une autre appli. */
  note?: string;
}

/** À quelle distance de la route (m) un bac est dessiné, du côté où il a été marqué. */
const RETRAIT_BAC = 7;

/** Où dessiner le bac d'une marque de collecte : sur le côté de la route, à gauche ou à droite du sens de marche. */
export function placeDuBac(m: Marque): { lat: number; lon: number } {
  const cote = coteMarque(m);
  if (cote === null || m.cap === undefined) return { lat: m.lat, lon: m.lon };
  const vers = rad(m.cap + (cote === 'droite' ? 90 : -90));
  return {
    lat: m.lat + (RETRAIT_BAC * Math.cos(vers)) / 111195,
    lon: m.lon + (RETRAIT_BAC * Math.sin(vers)) / (111195 * Math.cos(rad(m.lat))),
  };
}

/** Vrai si cette position est trop floue pour qu'on s'y fie : elle n'est ni enregistrée ni dessinée. */
export const tropFloue = (p: { precision: number }) => !(p.precision <= REGLAGES.precisionMax);

/** « ± 30 m », « ± 2 km » : la précision d'une position, en clair. */
export const precisionLisible = (metres: number) => (metres >= 1000 ? `± ${Math.round(metres / 1000)} km` : `± ${Math.round(metres)} m`);

/** « 1er », « 2e », « 3e »… */
export const rang = (n: number) => (n === 1 ? '1er' : `${n}e`);

/** « Fin du 1er tour » : le camion est plein, on part vider. */
export const texteFinTour = (numero: number) => `Fin du ${rang(numero)} tour`;

export function texteMarque(m: { type: TypeMarque; note?: string; numero?: number; jours?: number[] }): string {
  if (m.type === 'fin-tour') return texteFinTour(m.numero ?? 1);
  // Une rue ajoutée en la touchant sur la carte porte son nom, et les jours où on la fait si ce n'est pas tous.
  if (m.type === 'rue-a-ajouter' && m.note) return `Rue à ajouter : ${m.note}${m.jours?.length ? ` (${joursLisibles(m.jours)})` : ''}`;
  return m.type === 'autre' ? m.note || 'Repère' : TYPES_MARQUE[m.type];
}

/** À partir de l'instant t, le camion est dans cette rue (null : rue inconnue). */
export interface ChangementRue {
  t: number;
  nom: string | null;
}

export const REGLAGES = {
  /** Au-delà de cette précision (m), la position est ignorée. */
  precisionMax: 50,
  /** Jusqu'à cette précision (m), une position est bonne. Entre les deux, elle ne sert que faute de mieux. */
  precisionBonne: 20,
  /** Quand le GPS ne donne pas la vitesse, on admet jusqu'à celle-ci (m/s, soit 144 km/h) entre deux positions de suite. */
  vitesseInconnue: 40,
  /** En mouvement, un point est gardé tous les 3 m au moins. */
  pasDistance: 3,
  /** À l'arrêt, un point est gardé toutes les 5 s. */
  pasTempsArret: 5000,
  /** Sous cette vitesse (m/s, soit 3,6 km/h), le camion est peut-être à l'arrêt. */
  vitesseArret: 1,
  /** Au-dessus de cette vitesse (m/s, soit 7,2 km/h), il est reparti. */
  vitesseDepart: 2,
  /** Durée minimale d'un arrêt (ms). */
  dureeArretMin: 4000,
  /** Un arrêt se termine si le camion s'éloigne de plus de 12 m. */
  rayonArret: 12,
  /** Changement de cap (degrés) qui compte comme un demi-tour… */
  angleDemiTour: 150,
  /** …s'il se fait en moins de 80 m parcourus… */
  fenetreDemiTour: 80,
  /** …et sur plus de 10 m (pour ne pas se fier à un cap qui saute). */
  reculDemiTour: 10,
  /** À l'arrêt, un GPS qui dit « vitesse nulle » peut dériver jusque-là (m) sans que le camion soit reparti. */
  deriveArret: 30,
  /** Sous cette vitesse donnée par le GPS (m/s), le camion ne bouge vraiment pas. */
  vitesseNulle: 0.5,
  /** Ce qu'un camion peut gagner en vitesse en une seconde (m/s) : au-delà, c'est le GPS qui saute. */
  accelMax: 3,
  /** Après ce silence du GPS (ms), on ne peut plus juger si une position est un saut : on la prend. */
  silenceMax: 10000,
  /** Nombre de positions de suite au même nouvel endroit pour admettre que le camion y est vraiment. */
  confirmations: 3,
  /** Un deuxième appui sur le même bouton de collecte l'annule, si le camion n'a pas bougé de plus que ça (m)… */
  rayonCollecte: 15,
  /** …et si le premier appui date de moins que ça (ms). */
  dureeCollecte: 180000,
} as const;

/**
 * Vrai si un camion a pu parcourir `metres` en `ms` millisecondes, sachant qu'il roulait à `vitesse` m/s
 * et que les deux positions sont connues à `flou` mètres près (la somme de leurs précisions).
 * Après un long silence du GPS, on ne peut plus juger : la réponse est oui.
 */
export function trajetPossible(metres: number, ms: number, vitesse: number, flou: number): boolean {
  if (ms > REGLAGES.silenceMax) return true;
  const dt = ms / 1000;
  return metres <= (vitesse * 1.5 + REGLAGES.accelMax * dt) * dt + flou + 5;
}

/**
 * Vrai si ces deux positions de suite peuvent être celles d'un même camion, d'après les vitesses que le GPS donne
 * avec elles. Sert à savoir si des positions mises de côté se confirment l'une l'autre.
 */
function seSuivent(a: Position, b: Position): boolean {
  const vitesse = Math.max(a.vitesse ?? -1, b.vitesse ?? -1);
  return trajetPossible(distance(a, b), b.horodatage - a.horodatage, vitesse >= 0 ? vitesse : REGLAGES.vitesseInconnue, a.precision + b.precision);
}

/** Vrai si le GPS lui-même annonce une vitesse nulle (et pas seulement une vitesse inconnue). */
const immobile = (pos: Position) => pos.vitesse !== null && pos.vitesse >= 0 && pos.vitesse < REGLAGES.vitesseNulle;

const RAYON_TERRE = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

/** Distance en mètres entre deux points. */
export function distance(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * RAYON_TERRE * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Cap en degrés (0 = nord, 90 = est) pour aller de a vers b. */
export function capVers(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Écart entre deux caps, de 0 à 180 degrés. */
export function ecartCap(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export interface EtatEnregistreur {
  points: PointTrace[];
  arrets: Arret[];
  demiTours: DemiTour[];
  /** Les rues traversées, dans l'ordre. Absent des traces enregistrées avant cette fonction. */
  rues?: ChangementRue[];
  /** Les endroits marqués à la main. */
  marques?: Marque[];
  distance: number;
  rejetees: number;
}

export class Enregistreur implements EtatEnregistreur {
  points: PointTrace[] = [];
  arrets: Arret[] = [];
  demiTours: DemiTour[] = [];
  rues: ChangementRue[] = [];
  marques: Marque[] = [];
  /** Distance parcourue en mètres. */
  distance = 0;
  /** Positions ignorées parce que trop imprécises. */
  rejetees = 0;
  /** Positions ignorées parce que le GPS avait sauté à un endroit impossible, puis en est revenu. */
  sauts = 0;
  /** Nombre de fois où le camion a été replacé d'un coup, après des positions concordantes ailleurs. */
  recalages = 0;
  /** Dernière vitesse connue (m/s) : celle du GPS, sinon celle déduite du déplacement. */
  vitesse: number | null = null;
  /**
   * Où dessiner le camion : la dernière position jugée bonne. À l'arrêt il reste en place même si le GPS tremble,
   * et son cap ne tourne pas sur lui-même.
   */
  affichage: { lat: number; lon: number; cap: number | null } | null = null;

  private brut: Position | null = null;
  /** L'heure de la dernière position reçue, bonne ou mauvaise : elle sert à repérer les silences du GPS. */
  private recu: number | null = null;
  /** L'heure à laquelle le GPS a (re)commencé à parler, après un silence ou au tout début. */
  private reprise = 0;
  /** L'heure de la dernière position précise (20 m ou mieux). */
  private derniereBonne: number | null = null;
  /** Positions mises de côté : trop loin pour être vraies, sauf si les suivantes les confirment. */
  private doute: Position[] = [];
  /** Vrai si elles attendent seulement parce que le GPS reprend (silence ou tout début), pas parce qu'elles sautent. */
  private douteDeReprise = false;
  /** Le dernier cap pris en roulant franchement : c'est celui qu'on garde à l'arrêt. */
  private capStable: number | null = null;
  /** Dernières positions reçues, pour estimer la vitesse quand le GPS ne la donne pas. */
  private recents: Position[] = [];
  private candidat: { t: number; lat: number; lon: number } | null = null;
  private arret: { debut: number; fin: number; lat: number; lon: number; n: number; ancre: { lat: number; lon: number } } | null = null;
  private caps: { d: number; cap: number }[] = [];
  private dernierDemiTour = -Infinity;

  /** Reprend un enregistrement interrompu (appli fermée) là où il en était. */
  static reprendre(etat: EtatEnregistreur): Enregistreur {
    const e = new Enregistreur();
    // Le camion est redessiné là où la trace s'arrête, en attendant que le GPS confirme où il est vraiment.
    const dernier = etat.points[etat.points.length - 1];
    if (dernier) e.affichage = { lat: dernier.lat, lon: dernier.lon, cap: dernier.c };
    e.points = etat.points;
    e.arrets = etat.arrets;
    e.demiTours = etat.demiTours;
    e.rues = etat.rues ?? [];
    e.marques = etat.marques ?? [];
    e.distance = etat.distance;
    e.rejetees = etat.rejetees;
    return e;
  }

  /** Vrai si le camion est à l'arrêt en ce moment. */
  get aLArret(): boolean {
    return this.arret !== null;
  }

  /**
   * Ajoute une position. Renvoie le dernier point gardé dans la trace à cette occasion, sinon null.
   *
   * Tout ce que donne un GPS n'est pas bon à prendre :
   * - une position très floue (plus de 50 m) n'est jamais prise ;
   * - une position moyenne (20 à 50 m) n'est prise que si le GPS n'a rien de mieux depuis dix secondes ;
   * - une position trop loin de la précédente pour un camion est mise de côté : si la suivante revient sur la
   *   route, le saut est oublié ; si trois de suite se tiennent là-bas, le camion y est vraiment ;
   * - après un silence (l'appli quittée puis rouverte, un tunnel), les premières positions sont souvent fausses :
   *   on attend que trois de suite soient d'accord avant de reprendre le trait. Pareil au tout début.
   */
  ajouter(pos: Position): PointTrace | null {
    const t = pos.horodatage;
    if (this.recu !== null && t <= this.recu) return null;
    const silence = this.recu !== null && t - this.recu > REGLAGES.silenceMax;
    if (this.recu === null || silence) this.reprise = t;
    this.recu = t;
    if (silence) this.apresSilence();

    if (tropFloue(pos)) {
      this.rejetees += 1;
      return null;
    }
    if (pos.precision > REGLAGES.precisionBonne) {
      const mieuxIlYAPeu = this.derniereBonne !== null && t - this.derniereBonne <= REGLAGES.silenceMax;
      if (mieuxIlYAPeu || t - this.reprise < REGLAGES.silenceMax) {
        this.rejetees += 1;
        return null;
      }
    } else {
      this.derniereBonne = t;
    }

    const precedent = this.brut;
    // Peut-on juger cette position d'après la précédente ? Pas au tout début, ni après un silence.
    const jugeable = precedent !== null && t - precedent.horodatage <= REGLAGES.silenceMax;
    if (jugeable && this.plausible(precedent, pos)) {
      // Elle est sur la route : celles mises de côté n'étaient qu'un saut.
      this.sauts += this.doute.length;
      this.doute = [];
      return this.prendre(pos);
    }
    // À confirmer. Si elle ne prolonge pas celles déjà mises de côté, c'est une autre histoire qui commence.
    const enAttente = this.doute[this.doute.length - 1];
    if (enAttente !== undefined && !seSuivent(enAttente, pos)) {
      this.sauts += this.doute.length;
      this.doute = [];
    }
    if (this.doute.length === 0) this.douteDeReprise = !jugeable;
    this.doute.push(pos);
    if (this.doute.length < REGLAGES.confirmations) return null;
    const confirmees = this.doute;
    this.doute = [];
    if (jugeable) this.recalages += 1;
    let dernier: PointTrace | null = null;
    for (const p of confirmees) dernier = this.prendre(p) ?? dernier;
    return dernier;
  }

  /** Le GPS revient après un silence : on ne sait pas ce que le camion a fait entre-temps. */
  private apresSilence(): void {
    // Un arrêt en cours s'arrête là où on l'a vu pour la dernière fois ; rien ne dit que le camion y est encore.
    this.fermerArret();
    this.candidat = null;
    this.recents = [];
    this.vitesse = null;
    this.sauts += this.doute.length;
    this.doute = [];
  }

  /** Vrai si un camion a pu aller de l'une à l'autre de ces deux positions dans le temps qui les sépare. */
  private plausible(de: Position, vers: Position): boolean {
    const vitesse = Math.max(this.vitesse ?? 0, vers.vitesse !== null && vers.vitesse > 0 ? vers.vitesse : 0);
    return trajetPossible(distance(de, vers), vers.horodatage - de.horodatage, vitesse, de.precision + vers.precision);
  }

  /** Fait entrer dans la trace une position jugée bonne. */
  private prendre(pos: Position): PointTrace | null {
    const t = pos.horodatage;
    const precedent = this.brut;

    // Vitesse et cap : ceux du GPS quand il les donne, sinon déduits du déplacement.
    let vitesse = pos.vitesse !== null && pos.vitesse >= 0 ? pos.vitesse : null;
    let cap = pos.cap;
    if (precedent) {
      if (vitesse === null) {
        // Sur trois ou quatre secondes plutôt que d'une position à la suivante :
        // le tremblement du GPS à l'arrêt ne doit pas passer pour du mouvement.
        this.recents = this.recents.filter((r) => t - r.horodatage <= 4000);
        const ancien = this.recents[0] ?? precedent;
        const dt = (t - ancien.horodatage) / 1000;
        if (dt > 0 && dt <= 10) vitesse = distance(ancien, pos) / dt;
      }
      if (cap === null && distance(precedent, pos) >= REGLAGES.pasDistance) cap = capVers(precedent, pos);
    }
    this.vitesse = vitesse;
    this.brut = pos;
    this.recents.push(pos);
    if (this.recents.length > 8) this.recents.shift();

    this.suivreArret(t, pos, vitesse);
    if (cap !== null && vitesse !== null && vitesse >= REGLAGES.vitesseDepart) this.capStable = cap;

    // À l'arrêt, le GPS tremble mais le camion ne bouge pas : il reste dessiné au même endroit,
    // et la trace ne garde qu'un point toutes les 5 s, posé là, sans distance en plus.
    // Dès que le GPS dit « vitesse nulle », avant même que l'arrêt soit confirmé, le dessin ne bouge plus.
    const fige = this.arret !== null || (this.candidat !== null && immobile(pos));
    const pose = this.arret ? { lat: this.arret.lat / this.arret.n, lon: this.arret.lon / this.arret.n } : fige && this.candidat ? this.candidat : pos;
    this.affichage = { lat: pose.lat, lon: pose.lon, cap: this.capStable ?? cap };

    const dernier = this.points[this.points.length - 1];
    let garde = false;
    let pas = 0;
    if (!dernier) garde = true;
    else if (fige) garde = t - dernier.t >= REGLAGES.pasTempsArret;
    else {
      pas = distance(dernier, pos);
      garde = pas >= REGLAGES.pasDistance || t - dernier.t >= REGLAGES.pasTempsArret;
    }
    if (!garde) return null;

    if (pas >= REGLAGES.pasDistance) {
      this.distance += pas;
      if (vitesse !== null && vitesse >= REGLAGES.vitesseDepart && cap !== null) this.suivreDemiTour(t, pos, cap);
    }
    const point: PointTrace = {
      t,
      lat: Math.round(pose.lat * 1e6) / 1e6,
      lon: Math.round(pose.lon * 1e6) / 1e6,
      p: Math.round(pos.precision),
      v: vitesse === null ? null : Math.round(vitesse * 10) / 10,
      c: cap === null ? null : Math.round(cap),
    };
    this.points.push(point);
    return point;
  }

  /** Marque l'endroit où se trouve le camion. Rend null si aucune position n'est encore connue. */
  marquer(t: number, type: TypeMarque): Marque | null {
    const ici = this.affichage;
    if (!ici) return null;
    const marque: Marque = { t, lat: Math.round(ici.lat * 1e6) / 1e6, lon: Math.round(ici.lon * 1e6) / 1e6, type };
    if (ici.cap !== null) marque.cap = Math.round(ici.cap);
    if (type === 'fin-tour') marque.numero = this.prochainTour;
    this.marques.push(marque);
    return marque;
  }

  /** Le numéro du tour en cours : 1 tant qu'aucune fin de tour n'est marquée, puis 2, 3… */
  get prochainTour(): number {
    return this.marques.filter((m) => m.type === 'fin-tour').length + 1;
  }

  /** La dernière marque (hors bacs et marches arrière, qui ont leurs boutons) posée ici même il y a peu : celle qu'on peut encore enlever si on s'est trompé. */
  marqueIci(t: number): Marque | undefined {
    const ici = this.affichage;
    const m = this.marques.filter((x) => !aSonBouton(x)).at(-1);
    if (!ici || !m) return undefined;
    return t - m.t <= REGLAGES.dureeCollecte && distance(m, ici) <= REGLAGES.rayonCollecte ? m : undefined;
  }

  /** Enlève une marque posée par erreur. */
  enlever(marque: Marque): void {
    const i = this.marques.indexOf(marque);
    if (i !== -1) this.marques.splice(i, 1);
  }

  /** La marque de collecte de ce côté posée ici même il y a peu, s'il y en a une. */
  private collecteIci(t: number, cote: Cote): Marque | undefined {
    const ici = this.affichage;
    if (!ici) return undefined;
    return this.marques.find(
      (m) => coteMarque(m) === cote && t - m.t <= REGLAGES.dureeCollecte && distance(m, ici) <= REGLAGES.rayonCollecte,
    );
  }

  /** La marche arrière notée ici même il y a peu, s'il y en a une. */
  private reculIci(t: number): Marque | undefined {
    const ici = this.affichage;
    if (!ici) return undefined;
    return this.marques.find((m) => m.type === 'marche-arriere' && t - m.t <= REGLAGES.dureeCollecte && distance(m, ici) <= REGLAGES.rayonCollecte);
  }

  /** Vrai si une marche arrière est déjà notée pour l'endroit où se trouve le camion : c'est ce qui allume son bouton. */
  reculNote(t: number): boolean {
    return this.reculIci(t) !== undefined;
  }

  /**
   * Un appui sur « Marche arrière » : note qu'on a reculé ici. Un deuxième appui au même endroit l'enlève.
   * Rend vrai si elle est notée, faux si elle vient d'être enlevée, null sans position.
   */
  basculerRecul(t: number): boolean | null {
    if (!this.affichage) return null;
    const deja = this.reculIci(t);
    if (deja) {
      this.enlever(deja);
      return false;
    }
    this.marquer(t, 'marche-arriere');
    return true;
  }

  /** Les côtés déjà marqués pour l'endroit où se trouve le camion : c'est ce qui allume les deux boutons. */
  cotesIci(t: number): Record<Cote, boolean> {
    return { gauche: this.collecteIci(t, 'gauche') !== undefined, droite: this.collecteIci(t, 'droite') !== undefined };
  }

  /**
   * Un appui sur « Bac à gauche » ou « Bac à droite » : note la collecte de ce côté, ici.
   * Un deuxième appui au même endroit l'enlève (on s'est trompé de bouton).
   * Rend vrai si la collecte est notée, faux si elle vient d'être enlevée, null sans position.
   */
  basculerCollecte(t: number, cote: Cote): boolean | null {
    if (!this.affichage) return null;
    const deja = this.collecteIci(t, cote);
    if (deja) {
      this.marques.splice(this.marques.indexOf(deja), 1);
      return false;
    }
    this.marquer(t, cote === 'gauche' ? 'collecte-gauche' : 'collecte-droite');
    return true;
  }

  /** Note la rue où se trouve le camion. Seuls les changements sont gardés. */
  noterRue(t: number, nom: string | null): void {
    const derniere = this.rues[this.rues.length - 1];
    if (derniere ? derniere.nom !== nom : nom !== null) this.rues.push({ t, nom });
  }

  /** Clôt l'enregistrement : un arrêt en cours est terminé à l'heure donnée. */
  terminer(t: number): void {
    // Des positions attendaient d'être confirmées après un silence ou au tout début : il n'en viendra plus d'autres.
    // Elles se tiennent entre elles, on les prend. (Un saut en cours, lui, reste dehors.)
    if (this.douteDeReprise) for (const p of this.doute) this.prendre(p);
    this.doute = [];
    if (this.arret) {
      this.arret.fin = Math.max(this.arret.fin, t);
      this.fermerArret();
    }
    this.candidat = null;
  }

  private suivreArret(t: number, pos: Position, vitesse: number | null): void {
    const lent = vitesse !== null && vitesse < REGLAGES.vitesseArret;
    // Si le GPS lui-même dit que le camion ne bouge pas, une position qui s'éloigne est une dérive, pas un départ.
    const loin = (ancre: { lat: number; lon: number }) => {
      const ecart = distance(ancre, pos);
      return (ecart > REGLAGES.rayonArret && !immobile(pos)) || ecart > REGLAGES.deriveArret;
    };
    if (this.arret) {
      const parti = (vitesse !== null && vitesse >= REGLAGES.vitesseDepart) || loin(this.arret.ancre);
      if (parti) {
        this.fermerArret();
      } else {
        if (lent) this.arret.fin = t;
        this.arret.lat += pos.lat;
        this.arret.lon += pos.lon;
        this.arret.n += 1;
      }
      return;
    }
    if (!lent) {
      this.candidat = null;
      return;
    }
    if (!this.candidat || loin(this.candidat)) {
      this.candidat = { t, lat: pos.lat, lon: pos.lon };
      return;
    }
    if (t - this.candidat.t >= REGLAGES.dureeArretMin) {
      this.arret = { debut: this.candidat.t, fin: t, lat: pos.lat, lon: pos.lon, n: 1, ancre: { lat: this.candidat.lat, lon: this.candidat.lon } };
      this.candidat = null;
    }
  }

  private fermerArret(): void {
    const a = this.arret;
    if (!a) return;
    this.arrets.push({
      debut: a.debut,
      fin: a.fin,
      lat: Math.round((a.lat / a.n) * 1e6) / 1e6,
      lon: Math.round((a.lon / a.n) * 1e6) / 1e6,
    });
    this.arret = null;
  }

  private suivreDemiTour(t: number, pos: Position, cap: number): void {
    const d = this.distance;
    this.caps = this.caps.filter((c) => c.d >= d - REGLAGES.fenetreDemiTour);
    const retourne = this.caps.some((c) => c.d <= d - REGLAGES.reculDemiTour && ecartCap(c.cap, cap) >= REGLAGES.angleDemiTour);
    if (retourne && d - this.dernierDemiTour >= REGLAGES.fenetreDemiTour) {
      this.demiTours.push({ t, lat: Math.round(pos.lat * 1e6) / 1e6, lon: Math.round(pos.lon * 1e6) / 1e6 });
      this.dernierDemiTour = d;
      this.caps = [];
    }
    this.caps.push({ d, cap });
  }
}

const deux = (n: number) => String(n).padStart(2, '0');

/** Nom de fichier d'une trace, d'après son heure de début. */
export function nomFichier(debut: number): string {
  const d = new Date(debut);
  return `trace-${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}-${deux(d.getHours())}${deux(d.getMinutes())}`;
}

/** « 2 h 41 » ou « 12 min ». */
export function dureeLisible(ms: number): string {
  const minutes = Math.round(ms / 60000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${deux(minutes % 60)}` : `${minutes} min`;
}

/** « 38,2 km » ou « 640 m ». */
export function distanceLisible(metres: number): string {
  return metres >= 1000 ? `${(metres / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(metres)} m`;
}
