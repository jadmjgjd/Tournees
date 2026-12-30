// Lecture d'un fichier GPX, le format commun des applis d'enregistrement GPS.
// Sert à reprendre une tournée enregistrée avec une autre appli. Code pur : testé automatiquement.
// Le fichier vient de l'extérieur : on n'en garde que des nombres vérifiés.

import type { Position } from '../services/position';
import type { Marque } from './trace';

const balise = (bloc: string, nom: string): number | null => {
  const m = new RegExp(`<(?:[\\w-]+:)?${nom}>\\s*([^<]+?)\\s*</(?:[\\w-]+:)?${nom}>`).exec(bloc);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
};

const attribut = (texte: string, nom: string): number | null => {
  const m = new RegExp(`\\b${nom}\\s*=\\s*["']\\s*(-?[0-9.]+)\\s*["']`).exec(texte);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
};

export function estGpx(texte: string): boolean {
  return /<gpx[\s>]/i.test(texte.slice(0, 2000));
}

/** Les positions d'un fichier GPX, dans l'ordre du temps. Les points sans heure ou hors du globe sont écartés. */
export function lireGpx(texte: string): Position[] {
  const positions: Position[] = [];
  const points = /<trkpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/trkpt>)/g;
  for (let m = points.exec(texte); m !== null && positions.length < 200000; m = points.exec(texte)) {
    const lat = attribut(m[1], 'lat');
    const lon = attribut(m[1], 'lon');
    const interieur = m[2] ?? '';
    const heure = /<time>\s*([^<]+?)\s*<\/time>/.exec(interieur);
    const t = heure ? Date.parse(heure[1]) : NaN;
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180 || !Number.isFinite(t)) continue;
    if (positions.length > 0 && t <= positions[positions.length - 1].horodatage) continue;
    const vitesse = balise(interieur, 'speed');
    const cap = balise(interieur, 'course');
    const hdop = balise(interieur, 'hdop');
    positions.push({
      lat,
      lon,
      // Sans indication, on suppose une précision ordinaire de téléphone.
      precision: hdop !== null && hdop > 0 ? Math.min(100, hdop * 5) : 8,
      vitesse: vitesse !== null && vitesse >= 0 && vitesse < 100 ? vitesse : null,
      cap: cap !== null && cap >= 0 && cap <= 360 ? cap : null,
      horodatage: t,
    });
  }
  return positions;
}

/** Les repères (« waypoints ») d'un fichier GPX. Sans heure, ils prennent celle du début du trajet. */
export function lireReperesGpx(texte: string, debut: number): Marque[] {
  const marques: Marque[] = [];
  const reperes = /<wpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/wpt>)/g;
  for (let m = reperes.exec(texte); m !== null && marques.length < 5000; m = reperes.exec(texte)) {
    const lat = attribut(m[1], 'lat');
    const lon = attribut(m[1], 'lon');
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const interieur = m[2] ?? '';
    const heure = /<time>\s*([^<]+?)\s*<\/time>/.exec(interieur);
    const t = heure ? Date.parse(heure[1]) : NaN;
    const nom = /<name>\s*(?:<!\[CDATA\[)?([^<\]]*)/.exec(interieur);
    const note = nom ? nom[1].trim().slice(0, 60) : '';
    marques.push({ t: Number.isFinite(t) ? t : debut, lat, lon, type: 'autre', ...(note ? { note } : {}) });
  }
  return marques;
}
