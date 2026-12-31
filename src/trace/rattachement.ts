// Rattacher au parcours une rue qu'on ajoute à la main : à quel moment de la tournée passe-t-on le plus près d'elle ?
// C'est là qu'il faudra la rappeler. Code pur, sans navigateur : testé automatiquement.

import { distance, type Marque, type PointTrace } from './trace';

/** Mesure la distance (m) d'un point à une rue, dont on donne les sommets en [longitude, latitude]. Infinity si elle est loin. */
function mesureALaRue(sommets: [number, number][]): (p: { lat: number; lon: number }) => number {
  // Le cadre de la rue, élargi de deux kilomètres : tout ce qui est dehors est « loin », sans rien mesurer.
  let sud = Infinity;
  let nord = -Infinity;
  let ouest = Infinity;
  let est = -Infinity;
  for (const [lon, lat] of sommets) {
    sud = Math.min(sud, lat);
    nord = Math.max(nord, lat);
    ouest = Math.min(ouest, lon);
    est = Math.max(est, lon);
  }
  return (p) => {
    if (p.lat < sud - 0.02 || p.lat > nord + 0.02 || p.lon < ouest - 0.03 || p.lon > est + 0.03) return Infinity;
    let mini = Infinity;
    for (const [lon, lat] of sommets) {
      const metres = distance(p, { lat, lon });
      if (metres < mini) mini = metres;
    }
    return mini;
  };
}

/**
 * Le point de la trace où rappeler la rue : là où la tournée passe au plus près d'elle.
 * Quand la tournée la touche à plusieurs endroits (elle la croise deux fois, ou la longe), c'est le passage
 * le plus proche de l'endroit touché du doigt qui est retenu.
 * Rend null si la trace ou la rue sont vides.
 */
export function pointLePlusProche(trace: PointTrace[], sommets: [number, number][], touche?: { lat: number; lon: number }): { point: PointTrace; metres: number } | null {
  const mesure = mesureALaRue(sommets);
  const ecarts = trace.map(mesure);
  // Une boucle, pas Math.min(...ecarts) : une tournée a des dizaines de milliers de points, trop pour un appel.
  let mini = Infinity;
  for (const e of ecarts) if (e < mini) mini = e;
  if (!Number.isFinite(mini)) return null;
  // Tous les passages qui touchent la rue à peu près aussi bien que le meilleur.
  const seuil = Math.max(mini + 15, 30);
  let meilleur: { point: PointTrace; metres: number } | null = null;
  let meilleurScore = Infinity;
  trace.forEach((p, i) => {
    if (ecarts[i] > seuil) return;
    const score = touche ? distance(p, touche) : ecarts[i];
    if (score < meilleurScore) {
      meilleurScore = score;
      meilleur = { point: p, metres: ecarts[i] };
    }
  });
  return meilleur;
}

/** Une rue ajoutée à la main : son nom, et l'endroit où elle a été touchée. */
export interface RueAjoutee {
  nom: string;
  lat: number;
  lon: number;
}

/**
 * Les rues ajoutées à la main à une tournée. L'endroit compte autant que le nom : il y a une « rue Jean Jaurès »
 * dans presque chaque commune, et c'est celle qu'on a touchée qu'il faut surligner, pas les autres.
 */
export function ruesAjoutees(marques: Marque[] | undefined): RueAjoutee[] {
  return (marques ?? []).filter((m) => m.type === 'rue-a-ajouter' && m.note).map((m) => ({ nom: m.note as string, lat: m.lat, lon: m.lon }));
}

/** Un carré de `rayon` mètres autour d'un point, en GeoJSON : la zone où chercher la rue touchée. */
export function carreAutour(p: { lat: number; lon: number }, rayon: number): { type: 'Polygon'; coordinates: [number, number][][] } {
  const dLat = rayon / 111195;
  const dLon = rayon / (111195 * Math.cos((p.lat * Math.PI) / 180));
  const o = p.lon - dLon;
  const e = p.lon + dLon;
  const s = p.lat - dLat;
  const n = p.lat + dLat;
  return {
    type: 'Polygon',
    coordinates: [
      [
        [o, s],
        [e, s],
        [e, n],
        [o, n],
        [o, s],
      ],
    ],
  };
}

/**
 * La marque à poser pour une rue qu'on vient de toucher sur la carte.
 * Elle est datée du moment où la tournée passe au plus près de la rue : c'est là qu'elle sera rappelée.
 * Rend null si la rue est à plus de `loinMax` mètres de toute la tournée (on s'est trompé d'endroit).
 */
export function marqueDeRue(
  trace: PointTrace[],
  rue: { nom: string | null; lat: number; lon: number; sommets: [number, number][] },
  jours: number[] = [],
  loinMax = 1500,
): Marque | null {
  const proche = pointLePlusProche(trace, rue.sommets.length > 0 ? rue.sommets : [[rue.lon, rue.lat]], rue);
  if (!proche || proche.metres > loinMax) return null;
  return {
    t: proche.point.t,
    lat: Math.round(rue.lat * 1e6) / 1e6,
    lon: Math.round(rue.lon * 1e6) / 1e6,
    type: 'rue-a-ajouter',
    ...(rue.nom ? { note: rue.nom.slice(0, 60) } : {}),
    ...(jours.length > 0 ? { jours } : {}),
  };
}
