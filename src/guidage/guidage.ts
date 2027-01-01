// Le guidage : où en est le camion sur le parcours, quelle est la prochaine consigne,
// est-il sorti du parcours. Code pur, sans navigateur : testé automatiquement.

import { capVers, ecartCap, type Cote } from '../trace/trace';
import { positionA, type Manoeuvre, type Parcours, type PointParcours } from './parcours';

export const REGLAGES_GUIDAGE = {
  /** Jusqu'à cette distance de la ligne (m), le camion est considéré sur le parcours. */
  ecartMax: 35,
  /** Il faut être sorti depuis ce délai pour que l'alerte « hors parcours » s'affiche. */
  delaiHorsMs: 5000,
  /** On cherche le camion entre 30 m derrière et 250 m devant sa dernière place connue. */
  rechercheArriere: 30,
  rechercheAvant: 250,
  /** Pour reprendre le parcours plus loin (passage sauté), il faut être tout près de la ligne. */
  ecartReprise: 20,
  /** Tant que le parcours n'est pas commencé, on ne l'accroche que dans ses 300 premiers mètres. */
  zoneDepart: 300,
  /** La consigne suivante est montrée d'avance si elle vient moins de 200 m après la prochaine. */
  enchainement: 200,
  /** Un endroit marqué à la main est rappelé à partir de 120 m avant, et jusqu'à 15 m après. */
  rappelMarque: 120,
  /** Le prochain point de collecte est annoncé à l'écran à partir de cette distance (m). */
  rappelBac: 80,
  /** À moins de 20 m de la fin, la tournée est terminée. */
  arrivee: 20,
} as const;

export interface Consigne {
  manoeuvre: Manoeuvre;
  /** Mètres jusqu'à la manœuvre (pour la suivante : depuis la prochaine). */
  distance: number;
}

export interface EtatGuidage {
  /** Avancement le long du parcours, en mètres. */
  d: number;
  /** Distance entre le camion et la ligne du parcours, en mètres. */
  ecart: number;
  /** Vrai tant que le camion n'a pas encore rejoint le début du parcours. */
  avantDepart: boolean;
  horsParcours: boolean;
  /** Quand le camion n'est pas sur le parcours : où le rejoindre (cap et distance à vol d'oiseau, et l'endroit lui-même). */
  retour: { cap: number; distance: number; point: { lat: number; lon: number; d: number } } | null;
  /**
   * Quand le camion a quitté le parcours : l'endroit où il l'a quitté. C'est là qu'il faut revenir pour ne rien
   * sauter : sur une tournée de collecte, chaque bout de rue compte.
   */
  reprise: { lat: number; lon: number; d: number } | null;
  prochaine: Consigne | null;
  suivante: Consigne | null;
  /** Mètres restants. */
  reste: number;
  /** Secondes restantes, d'après la durée de l'enregistrement. */
  resteS: number;
  arretsRestants: number;
  /** L'endroit marqué à la main qui approche, s'il y en a un. */
  marque: { texte: string; distance: number; d: number } | null;
  /** Le prochain point de collecte, s'il est proche : de quel côté sont les bacs, et à quelle distance. */
  bac: { cote: Cote | 'deux' | null; distance: number } | null;
  /** Points de collecte qu'il reste à faire. */
  bacsRestants: number;
  /** Mètres de parcours sautés depuis le début (rejoint plus loin sans être passé partout). */
  saute: number;
  termine: boolean;
}

interface Accroche {
  d: number;
  ecart: number;
  score: number;
}

const M_PAR_DEG = 111195;

export class Guidage {
  private d = 0;
  /** Dernier cap connu en roulant : à l'arrêt, le camion regarde toujours dans ce sens. */
  private cap: number | null = null;
  private commence = false;
  private horsDepuis: number | null = null;
  private saute = 0;
  private termine = false;

  constructor(readonly parcours: Parcours) {}

  /** Cherche l'endroit du parcours le plus plausible pour cette position, entre deux distances. */
  private chercher(pos: { lat: number; lon: number }, cap: number | null, dMin: number, dMax: number): Accroche | null {
    const pts = this.parcours.points;
    const kx = M_PAR_DEG * Math.cos((pos.lat * Math.PI) / 180);
    let meilleure: Accroche | null = null;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a: PointParcours = pts[i];
      const b: PointParcours = pts[i + 1];
      if (b.d < dMin) continue;
      if (a.d > dMax) break;
      const ax = (a.lon - pos.lon) * kx;
      const ay = (a.lat - pos.lat) * M_PAR_DEG;
      const dx = (b.lon - a.lon) * kx;
      const dy = (b.lat - a.lat) * M_PAR_DEG;
      const longueur2 = dx * dx + dy * dy;
      if (longueur2 === 0) continue;
      const u = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / longueur2));
      const ecart = Math.hypot(ax + u * dx, ay + u * dy);
      const d = a.d + u * (b.d - a.d);
      let score = ecart;
      // Dans une rue faite dans les deux sens, les deux passages sont au même endroit :
      // c'est le sens de marche qui dit lequel est le bon.
      if (cap !== null && ecartCap(capVers(a, b), cap) > 100) score += 40;
      // À égalité, on préfère avancer que reculer, et rester près de là où l'on était que sauter loin devant.
      if (d < this.d) score += (this.d - d) * 0.5;
      else score += (d - this.d) * 0.05;
      if (!meilleure || score < meilleure.score) meilleure = { d, ecart, score };
    }
    return meilleure;
  }

  /** À appeler à chaque position. t est l'heure en millisecondes. */
  maj(pos: { lat: number; lon: number; cap: number | null; vitesse: number | null }, t: number): EtatGuidage {
    const R = REGLAGES_GUIDAGE;
    const P = this.parcours;
    if (pos.vitesse !== null && pos.vitesse >= 2 && pos.cap !== null) this.cap = pos.cap;
    const cap = this.cap;
    let ecart = Infinity;
    let retour: EtatGuidage['retour'] = null;
    let sur = false;

    if (P.points.length >= 2 && !this.termine) {
      const proche = this.commence
        ? this.chercher(pos, cap, this.d - R.rechercheArriere, this.d + R.rechercheAvant)
        : this.chercher(pos, cap, 0, R.zoneDepart);
      if (proche && proche.ecart <= R.ecartMax) {
        sur = true;
        ecart = proche.ecart;
        this.d = proche.d;
        this.commence = true;
      } else if (this.commence) {
        // Peut-être a-t-il coupé et rejoint le parcours plus loin.
        const loin = this.chercher(pos, cap, this.d + R.rechercheAvant, P.longueur);
        // Il faut être sur la ligne et dans le bon sens : passer près d'une rue à faire plus tard ne compte pas.
        if (loin && loin.ecart <= R.ecartReprise && loin.score - (loin.d - this.d) * 0.05 <= R.ecartReprise) {
          sur = true;
          ecart = loin.ecart;
          this.saute += loin.d - this.d;
          this.d = loin.d;
        }
      }
      if (!sur) {
        // Où revenir : au départ si le parcours n'est pas commencé, sinon au plus près de ce qui reste.
        const cible = this.commence ? this.chercher(pos, null, this.d - R.rechercheArriere, P.longueur) : null;
        const point = cible ? positionA(P.points, cible.d) : P.points[0];
        const kx = M_PAR_DEG * Math.cos((pos.lat * Math.PI) / 180);
        const distance = Math.hypot((point.lon - pos.lon) * kx, (point.lat - pos.lat) * M_PAR_DEG);
        ecart = cible ? cible.ecart : distance;
        retour = { cap: capVers(pos, point), distance, point: { lat: point.lat, lon: point.lon, d: point.d } };
      }
    }

    if (sur) this.horsDepuis = null;
    else if (this.horsDepuis === null) this.horsDepuis = t;
    if (this.commence && P.longueur - this.d <= R.arrivee) this.termine = true;

    const horsParcours = this.commence && !sur && !this.termine && t - (this.horsDepuis ?? t) >= R.delaiHorsMs;
    const aVenir = P.manoeuvres.filter((m) => m.d > this.d + 5);
    const prochaine = aVenir[0] ? { manoeuvre: aVenir[0], distance: aVenir[0].d - this.d } : null;
    const suivante = aVenir[1] && aVenir[1].d - aVenir[0].d <= R.enchainement ? { manoeuvre: aVenir[1], distance: aVenir[1].d - aVenir[0].d } : null;

    return {
      d: this.d,
      ecart,
      avantDepart: !this.commence,
      horsParcours,
      retour: this.termine ? null : retour,
      reprise: (() => {
        if (sur || this.termine || !this.commence) return null;
        const q = positionA(P.points, this.d);
        return { lat: q.lat, lon: q.lon, d: q.d };
      })(),
      prochaine: this.termine ? null : prochaine,
      suivante: this.termine ? null : suivante,
      reste: Math.max(0, P.longueur - this.d),
      resteS: Math.max(0, P.dureeS - positionA(P.points, this.d).t),
      arretsRestants: P.arrets.filter((a) => a.d > this.d + 5).length,
      marque: (() => {
        if (!sur || this.termine) return null;
        const m = P.marques.find((x) => x.d > this.d - 15 && x.d - this.d <= R.rappelMarque);
        return m ? { texte: m.texte, distance: Math.max(0, m.d - this.d), d: m.d } : null;
      })(),
      bac: (() => {
        if (!sur || this.termine) return null;
        const b = P.bacs.find((x) => x.d > this.d - 8 && x.d - this.d <= R.rappelBac);
        return b ? { cote: b.cote, distance: Math.max(0, b.d - this.d) } : null;
      })(),
      bacsRestants: P.bacs.filter((b) => b.d > this.d + 5).length,
      saute: Math.round(this.saute),
      termine: this.termine,
    };
  }
}
