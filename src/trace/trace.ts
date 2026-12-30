// Le tracker : transforme les positions reçues en une trace compacte, et repère au passage
// les arrêts et les demi-tours. Code pur, sans navigateur : testé automatiquement.
//
// Principe : on garde tous les points utiles tels quels. Les arrêts et demi-tours repérés ici
// servent à l'affichage ; une analyse plus fine pourra toujours être refaite plus tard sur les
// points bruts, sans avoir à refaire la tournée.

import type { Position } from '../services/position';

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
  collecte: 'Point de collecte',
  'marche-arriere': 'Marche arrière',
  'demi-tour': 'Demi-tour ici',
  danger: 'Attention, passage difficile',
  vidage: 'Vidage',
  gaz: 'Gaz',
} as const;
export type TypeMarque = keyof typeof TYPES_MARQUE | 'autre';

/** Un endroit marqué à la main : ce que le GPS seul ne peut pas savoir. */
export interface Marque {
  t: number;
  lat: number;
  lon: number;
  type: TypeMarque;
  /** Un mot libre, pour les marques venues d'une autre appli. */
  note?: string;
}

export function texteMarque(m: { type: TypeMarque; note?: string }): string {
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
} as const;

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
  /** Dernière vitesse connue (m/s) : celle du GPS, sinon celle déduite du déplacement. */
  vitesse: number | null = null;

  private brut: Position | null = null;
  /** Dernières positions reçues, pour estimer la vitesse quand le GPS ne la donne pas. */
  private recents: Position[] = [];
  private candidat: { t: number; lat: number; lon: number } | null = null;
  private arret: { debut: number; fin: number; lat: number; lon: number; n: number; ancre: { lat: number; lon: number } } | null = null;
  private caps: { d: number; cap: number }[] = [];
  private dernierDemiTour = -Infinity;

  /** Reprend un enregistrement interrompu (appli fermée) là où il en était. */
  static reprendre(etat: EtatEnregistreur): Enregistreur {
    const e = new Enregistreur();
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

  /** Ajoute une position. Renvoie le point s'il a été gardé dans la trace, sinon null. */
  ajouter(pos: Position): PointTrace | null {
    if (!(pos.precision <= REGLAGES.precisionMax)) {
      this.rejetees += 1;
      return null;
    }
    const t = pos.horodatage;
    const precedent = this.brut;
    if (precedent && t <= precedent.horodatage) return null;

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

    const dernier = this.points[this.points.length - 1];
    let garde = false;
    let pas = 0;
    if (!dernier) garde = true;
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
      lat: Math.round(pos.lat * 1e6) / 1e6,
      lon: Math.round(pos.lon * 1e6) / 1e6,
      p: Math.round(pos.precision),
      v: vitesse === null ? null : Math.round(vitesse * 10) / 10,
      c: cap === null ? null : Math.round(cap),
    };
    this.points.push(point);
    return point;
  }

  /** Marque l'endroit où se trouve le camion. Rend null si aucune position n'est encore connue. */
  marquer(t: number, type: TypeMarque): Marque | null {
    const ici = this.brut;
    if (!ici) return null;
    const marque: Marque = { t, lat: Math.round(ici.lat * 1e6) / 1e6, lon: Math.round(ici.lon * 1e6) / 1e6, type };
    this.marques.push(marque);
    return marque;
  }

  /** Note la rue où se trouve le camion. Seuls les changements sont gardés. */
  noterRue(t: number, nom: string | null): void {
    const derniere = this.rues[this.rues.length - 1];
    if (derniere ? derniere.nom !== nom : nom !== null) this.rues.push({ t, nom });
  }

  /** Clôt l'enregistrement : un arrêt en cours est terminé à l'heure donnée. */
  terminer(t: number): void {
    if (this.arret) {
      this.arret.fin = Math.max(this.arret.fin, t);
      this.fermerArret();
    }
    this.candidat = null;
  }

  private suivreArret(t: number, pos: Position, vitesse: number | null): void {
    const lent = vitesse !== null && vitesse < REGLAGES.vitesseArret;
    if (this.arret) {
      const parti = (vitesse !== null && vitesse >= REGLAGES.vitesseDepart) || distance(this.arret.ancre, pos) > REGLAGES.rayonArret;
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
    if (!this.candidat || distance(this.candidat, pos) > REGLAGES.rayonArret) {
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
