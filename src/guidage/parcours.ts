// Transforme une trace enregistrée en un parcours à refaire : la ligne à suivre, les virages
// (« manœuvres ») avec le nom de la rue à prendre, et les arrêts. Code pur : testé automatiquement.

import type { Reseau } from '../carte/routes';
import { nettoyer } from '../trace/nettoyage';
import { capVers, coteMarque, distance, estCollecte, placeDuBac, texteMarque, type Arret, type ChangementRue, type Cote, type Marque, type PointTrace } from '../trace/trace';
import { boucherTrous } from './trous';

export interface PointParcours {
  lat: number;
  lon: number;
  /** Mètres depuis le début du parcours. */
  d: number;
  /** Secondes depuis le début de l'enregistrement, à l'arrivée sur ce point. */
  t: number;
}

export type TypeManoeuvre = 'gauche' | 'droite' | 'leger-gauche' | 'leger-droite' | 'demi-tour';

export interface Manoeuvre {
  /** Mètres depuis le début du parcours. */
  d: number;
  type: TypeManoeuvre;
  /** Changement de cap en degrés : positif vers la droite. */
  angle: number;
  /** La rue dans laquelle on entre, si elle est connue. */
  rue: string | null;
  lat: number;
  lon: number;
}

export interface ArretParcours {
  d: number;
  dureeS: number;
  lat: number;
  lon: number;
}

/** Un endroit marqué à la main pendant l'enregistrement, replacé sur le parcours. */
export interface MarqueParcours {
  d: number;
  texte: string;
  lat: number;
  lon: number;
}

export interface Parcours {
  points: PointParcours[];
  /** Longueur totale en mètres. */
  longueur: number;
  /** Durée de l'enregistrement en secondes. */
  dureeS: number;
  manoeuvres: Manoeuvre[];
  arrets: ArretParcours[];
  marques: MarqueParcours[];
  /** Les points de collecte marqués, dans l'ordre du parcours. */
  bacs: BacParcours[];
  /** Les trous de l'enregistrement bouchés le long des rues, et ceux restés en trait droit. */
  trousBouches: number;
  trousRestes: number;
}

/** Un point de collecte sur le parcours : à quelle distance du départ, et de quel côté sont les bacs. */
export interface BacParcours {
  d: number;
  /** « deux » : des bacs des deux côtés. null : le côté n'a pas été noté. */
  cote: Cote | 'deux' | null;
  /** Où dessiner le ou les bacs sur la carte. */
  places: { lat: number; lon: number }[];
}

export const REGLAGES_PARCOURS = {
  /** Deux marques de collecte à moins de cette distance (m) le long du parcours : un seul point de collecte. */
  memeCollecte: 12,
  /** Les points moins précis que ça sont écartés. */
  precisionMax: 30,
  /** Espacement minimal entre deux points du parcours (m) : gomme le tremblement à l'arrêt. */
  pas: 4,
  /** On compare le cap sur 18 m avant et 18 m après chaque endroit. */
  fenetre: 18,
  /** En dessous de cet angle, ce n'est jamais un virage. */
  angleMin: 28,
  /** Angle à partir duquel on parle de tourner, et plus de « légèrement ». */
  angleFranc: 50,
  /** Angle à partir duquel c'est un demi-tour. */
  angleDemiTour: 140,
  /** Si la rue garde le même nom, il faut au moins cet angle pour annoncer un virage. */
  angleMemeRue: 65,
  /** Sans nom de rue, il faut au moins cet angle. */
  angleSansNom: 45,
  /** Le nom de la rue est lu un peu après le virage : l'enregistrement le note avec un léger retard. */
  reculNom: 35,
} as const;

/** Indice du dernier point dont la distance est inférieure ou égale à d. */
function indiceA(points: PointParcours[], d: number): number {
  let bas = 0;
  let haut = points.length - 1;
  while (bas < haut) {
    const milieu = (bas + haut + 1) >> 1;
    if (points[milieu].d <= d) bas = milieu;
    else haut = milieu - 1;
  }
  return bas;
}

/** Position et heure à d mètres du début, entre deux points s'il le faut. */
export function positionA(points: PointParcours[], d: number): PointParcours {
  const borne = Math.max(0, Math.min(d, points[points.length - 1].d));
  const i = indiceA(points, borne);
  const a = points[i];
  const b = points[Math.min(i + 1, points.length - 1)];
  const u = b.d > a.d ? (borne - a.d) / (b.d - a.d) : 0;
  return { lat: a.lat + (b.lat - a.lat) * u, lon: a.lon + (b.lon - a.lon) * u, d: borne, t: a.t + (b.t - a.t) * u };
}

/** Nom de la rue où se trouvait le camion à un instant donné (ms), d'après l'enregistrement. */
function rueAuTemps(rues: ChangementRue[], t: number): string | null {
  let nom: string | null = null;
  for (const r of rues) {
    if (r.t > t) break;
    nom = r.nom;
  }
  return nom;
}

/**
 * `reseau` : le réseau des rues, quand le téléphone l'a. Il sert à boucher les trous de l'enregistrement
 * (appli quittée un moment) en suivant les vraies rues au lieu d'un trait droit.
 */
export function construireParcours(brute: PointTrace[], arrets: Arret[] = [], ruesNotees: ChangementRue[] = [], marques: Marque[] = [], reseau: Reseau | null = null): Parcours {
  const R = REGLAGES_PARCOURS;
  // Sans le tremblement des arrêts ni les sauts du GPS : on ne guide pas sur un trait qui zigzague.
  const bouchee = boucherTrous(nettoyer(brute, arrets), ruesNotees, reseau);
  const trace = bouchee.trace;
  const rues = bouchee.rues;
  const points: PointParcours[] = [];
  const t0 = trace[0]?.t ?? 0;
  let d = 0;
  for (const p of trace) {
    if (p.p > R.precisionMax) continue;
    const dernier = points[points.length - 1];
    if (dernier) {
      const pas = distance(dernier, p);
      if (pas < R.pas) continue;
      d += pas;
    }
    points.push({ lat: p.lat, lon: p.lon, d, t: (p.t - t0) / 1000 });
  }
  const longueur = d;
  const dureeS = trace.length > 0 ? (trace[trace.length - 1].t - t0) / 1000 : 0;
  if (points.length < 2) return { points, longueur, dureeS, manoeuvres: [], arrets: [], marques: [], bacs: [], trousBouches: 0, trousRestes: 0 };

  // ── Les virages : là où le cap change nettement sur une courte distance.
  const virage = (s: number): number => {
    const avant = capVers(positionA(points, s - R.fenetre), positionA(points, s));
    const apres = capVers(positionA(points, s), positionA(points, s + R.fenetre));
    return ((apres - avant + 540) % 360) - 180;
  };
  const marge = Math.min(8, longueur / 4);
  const echantillons: { s: number; angle: number }[] = [];
  for (let s = marge; s <= longueur - marge; s += 4) echantillons.push({ s, angle: virage(s) });

  const manoeuvres: Manoeuvre[] = [];
  const ruesTriees = rues.slice().sort((a, b) => a.t - b.t);
  let i = 0;
  while (i < echantillons.length) {
    const e = echantillons[i];
    if (Math.abs(e.angle) < R.angleMin) {
      i += 1;
      continue;
    }
    // Un groupe : des endroits voisins qui tournent tous dans le même sens (ou font demi-tour).
    let pic = e;
    let j = i;
    const memeGroupe = (x: { angle: number }) =>
      Math.abs(x.angle) >= R.angleMin && (Math.sign(x.angle) === Math.sign(e.angle) || Math.abs(x.angle) >= R.angleDemiTour || Math.abs(e.angle) >= R.angleDemiTour);
    while (j < echantillons.length && memeGroupe(echantillons[j])) {
      if (Math.abs(echantillons[j].angle) > Math.abs(pic.angle)) pic = echantillons[j];
      j += 1;
    }
    // Un demi-tour large se fait en arc : aucun endroit ne tourne de 180° à lui seul.
    // On compare donc aussi le cap juste avant le groupe et juste après.
    const debut = echantillons[i].s;
    const fin = echantillons[j - 1].s;
    i = j;
    let a = Math.abs(pic.angle);
    if (debut - R.fenetre >= 0 && fin + R.fenetre <= longueur) {
      const capAvant = capVers(positionA(points, debut - R.fenetre), positionA(points, debut - 2));
      const capApres = capVers(positionA(points, fin + 2), positionA(points, fin + R.fenetre));
      const total = Math.abs(((capApres - capAvant + 540) % 360) - 180);
      if (total >= R.angleDemiTour) a = total;
    }

    const avant = rueAuTemps(ruesTriees, t0 + positionA(points, pic.s - R.fenetre).t * 1000);
    const apres = rueAuTemps(ruesTriees, t0 + positionA(points, pic.s + R.reculNom).t * 1000);
    const seuil = a >= R.angleDemiTour ? 0 : avant && apres ? (avant === apres ? R.angleMemeRue : R.angleMin) : R.angleSansNom;
    if (a < seuil) continue;
    const ou = positionA(points, pic.s);
    const type: TypeManoeuvre =
      a >= R.angleDemiTour ? 'demi-tour' : a >= R.angleFranc ? (pic.angle > 0 ? 'droite' : 'gauche') : pic.angle > 0 ? 'leger-droite' : 'leger-gauche';
    manoeuvres.push({ d: pic.s, type, angle: Math.round(pic.angle), rue: apres, lat: ou.lat, lon: ou.lon });
  }

  // ── Les arrêts et les marques, replacés sur le parcours d'après leur heure.
  const distanceAuTemps = (ms: number): number => {
    const t = (ms - t0) / 1000 + 2;
    let k = 0;
    while (k + 1 < points.length && points[k + 1].t <= t) k += 1;
    return points[k].d;
  };
  const arretsParcours: ArretParcours[] = arrets.map((a) => ({ d: distanceAuTemps(a.debut), dureeS: Math.round((a.fin - a.debut) / 1000), lat: a.lat, lon: a.lon }));
  const marquesParcours: MarqueParcours[] = marques
    .filter((m) => !estCollecte(m))
    .map((m) => ({ d: distanceAuTemps(m.t), texte: texteMarque(m), lat: m.lat, lon: m.lon }))
    .sort((a, b) => a.d - b.d);

  // Les bacs : deux marques au même endroit, une de chaque côté, ne font qu'un point de collecte « des deux côtés ».
  const bacs: BacParcours[] = [];
  const collectes = marques
    .filter(estCollecte)
    .map((m) => ({ d: distanceAuTemps(m.t), cote: coteMarque(m), place: placeDuBac(m) }))
    .sort((a, b) => a.d - b.d);
  for (const c of collectes) {
    const dernier = bacs[bacs.length - 1];
    if (dernier && c.d - dernier.d <= R.memeCollecte) {
      if (c.cote !== null && dernier.cote !== c.cote) dernier.cote = dernier.cote === null ? c.cote : 'deux';
      dernier.places.push(c.place);
    } else {
      bacs.push({ d: c.d, cote: c.cote, places: [c.place] });
    }
  }

  return { points, longueur, dureeS, manoeuvres, arrets: arretsParcours, marques: marquesParcours, bacs, trousBouches: bouchee.bouches, trousRestes: bouchee.restes };
}

/** Distance telle qu'on l'annonce : arrondie, pour ne pas changer à chaque mètre. */
export function distanceAnnoncee(metres: number): string {
  if (metres < 15) return 'Maintenant';
  if (metres < 100) return `${Math.round(metres / 10) * 10} m`;
  if (metres < 1000) return `${Math.round(metres / 50) * 50} m`;
  return `${(metres / 1000).toFixed(1).replace('.', ',')} km`;
}

/** La consigne en toutes lettres, pour la voix. */
export function phraseManoeuvre(type: TypeManoeuvre, rue: string | null): string {
  const geste: Record<TypeManoeuvre, string> = {
    droite: 'tournez à droite',
    gauche: 'tournez à gauche',
    'leger-droite': 'serrez à droite',
    'leger-gauche': 'serrez à gauche',
    'demi-tour': 'faites demi-tour',
  };
  return rue && type !== 'demi-tour' ? `${geste[type]}, ${rue}` : geste[type];
}
