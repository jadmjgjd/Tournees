// Le temps d'une tournée : combien elle dure d'habitude, et où on en est pendant qu'on la refait.
// Code pur, sans navigateur : testé automatiquement.

import { positionA, type Parcours } from './parcours';

/** Une fois où la tournée a été faite en entier : quand elle a commencé, et combien de temps elle a pris. */
export interface Passage {
  debut: number;
  dureeS: number;
}

/** Au-delà de cet écart avec les autres fois (un quart en plus ou en moins), une fois est une exception. */
const ECART_MAX = 0.25;

/**
 * La durée habituelle d'une tournée, d'après toutes les fois où elle a été faite (en secondes).
 * Une fois très différente des autres (panne, tournée coupée, renfort) n'entre pas dans la moyenne :
 * on ne garde que celles qui sont à moins d'un quart de la durée du milieu. Avec une ou deux fois seulement,
 * on ne peut pas dire laquelle est l'exception : elles comptent toutes.
 */
export function dureeHabituelle(durees: number[]): { moyenneS: number; retenues: number; ecartees: number } {
  const valides = durees.filter((d) => Number.isFinite(d) && d > 0).sort((a, b) => a - b);
  if (valides.length === 0) return { moyenneS: 0, retenues: 0, ecartees: 0 };
  const milieu = valides.length % 2 === 1 ? valides[(valides.length - 1) / 2] : (valides[valides.length / 2 - 1] + valides[valides.length / 2]) / 2;
  const retenues = valides.length < 3 ? valides : valides.filter((d) => Math.abs(d - milieu) <= ECART_MAX * milieu);
  return { moyenneS: retenues.reduce((s, d) => s + d, 0) / retenues.length, retenues: retenues.length, ecartees: valides.length - retenues.length };
}

/** Où on en est dans le temps : tout est en secondes. */
export interface Temps {
  /** Temps écoulé depuis qu'on a pris le parcours. */
  passeS: number;
  /** Temps qu'il reste d'habitude à partir d'ici. */
  resteS: number;
  /** Retard sur l'habitude (négatif : de l'avance). null tant qu'on n'est pas parti. */
  retardS: number | null;
}

/** Une tournée compte comme faite en entier si on l'a prise dans son premier dixième. */
const DEBUT_MAX = 0.1;

/**
 * Suit le temps pendant qu'on refait une tournée. L'habitude, c'est l'allure de la trace enregistrée,
 * étirée ou resserrée pour durer en tout la durée habituelle de la tournée.
 */
export class SuiviTemps {
  private readonly echelle: number;
  private depart: { t: number; d: number; ref: number } | null = null;
  private arrivee: number | null = null;

  /**
   * @param habituelleS  durée habituelle de la tournée (voir dureeHabituelle)
   * @param acceleration 1 en vrai ; plus pour un essai rejoué en accéléré, afin que les temps restent ceux de la tournée
   */
  constructor(
    private readonly parcours: Parcours,
    habituelleS: number,
    private readonly acceleration = 1,
  ) {
    this.echelle = parcours.dureeS > 0 && habituelleS > 0 ? habituelleS / parcours.dureeS : 1;
  }

  /** L'heure habituelle de passage à cette distance du départ, en secondes depuis le début de la tournée. */
  private ref(d: number): number {
    return positionA(this.parcours.points, d).t * this.echelle;
  }

  maj(t: number, e: { d: number; avantDepart: boolean; termine: boolean }): Temps {
    const total = this.parcours.dureeS * this.echelle;
    if (!this.depart && !e.avantDepart) this.depart = { t, d: e.d, ref: this.ref(e.d) };
    if (!this.depart) return { passeS: 0, resteS: total, retardS: null };
    if (e.termine && this.arrivee === null) this.arrivee = t;
    const passeS = (((this.arrivee ?? t) - this.depart.t) / 1000) * this.acceleration;
    const ici = e.termine ? total : this.ref(e.d);
    return { passeS, resteS: Math.max(0, total - ici), retardS: passeS - (ici - this.depart.ref) };
  }

  /** Ce passage, s'il vaut la peine d'être gardé pour la moyenne : tournée prise au début et menée jusqu'au bout. */
  passage(): Passage | null {
    if (!this.depart || this.arrivee === null || this.acceleration !== 1) return null;
    if (this.depart.d > DEBUT_MAX * this.parcours.longueur) return null;
    return { debut: this.depart.t, dureeS: Math.round((this.arrivee - this.depart.t) / 1000) };
  }
}

/** « 8 min » ou « 1 h 05 », pour un temps en secondes. */
export function tempsLisible(secondes: number): string {
  const minutes = Math.max(0, Math.round(secondes / 60));
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}` : `${minutes} min`;
}

/**
 * Une durée annoncée d'avance, « environ » : arrondie aux cinq minutes dès qu'elle dépasse vingt minutes.
 * Dire « environ 2 h 43 » n'a pas de sens ; « environ 2 h 45 », si.
 */
export function dureeRonde(secondes: number): string {
  const minutes = Math.max(0, secondes / 60);
  return tempsLisible((minutes >= 20 ? Math.round(minutes / 5) * 5 : Math.round(minutes)) * 60);
}

/** Sous ce retard ou cette avance (s), on est à l'heure : inutile d'affoler pour un feu rouge. */
const TOLERANCE_S = 120;

/** Ce qu'on affiche du retard : l'étiquette et la valeur. */
export function retardLisible(retardS: number | null): [string, string] {
  if (retardS === null) return ['Horaire', 'Pas parti'];
  if (Math.abs(retardS) < TOLERANCE_S) return ['Horaire', "À l'heure"];
  return [retardS > 0 ? 'Retard' : 'Avance', tempsLisible(Math.abs(retardS))];
}
