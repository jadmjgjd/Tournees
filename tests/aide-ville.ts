// Une petite ville en damier pour les essais du réseau des rues, fabriquée comme le serait la vraie :
// des voies au format d'OpenStreetMap, passées par la même fabrication que sur GitHub.
import { Reseau } from '../src/carte/routes';
// @ts-expect-error : module JavaScript sans types.
import { construireRoutes } from '../outils/routes-osm.mjs';

// Une petite ville en damier : 5 rues d'ouest en est (E0 au sud… E4 au nord) et 5 du sud au nord (N0 à l'ouest… N4),
// espacées de 100 m. Les nœuds des carrefours portent le numéro 100 + 10 × rang de la rue est-ouest + rang de la rue nord-sud.
export const LAT = 45.19;
export const LON = 5.72;
export const M = 1 / 111195;
export const K = Math.cos((LAT * Math.PI) / 180);
export const ou = (x: number, y: number) => ({ lat: LAT + y * M, lon: LON + (x * M) / K });
export const carrefour = (e: number, n: number) => 100 + 10 * e + n;

export interface Voie {
  type: 'way';
  id: number;
  tags: Record<string, string>;
  nodes: number[];
  geometry: ({ lat: number; lon: number } | null)[];
}

export function ville(options: { sensUnique?: boolean; coupee?: boolean; coupees?: number[] } = {}): Voie[] {
  // Les rues nord-sud coupées entre E1 et E2 (travaux, rivière…) : `coupee` coupe la rue N2 seule.
  const coupees = options.coupees ?? (options.coupee ? [2] : []);
  const voies: Voie[] = [];
  let suivant = 1000;
  for (let e = 0; e < 5; e++) {
    // Entre deux carrefours, un point de forme au milieu.
    const nodes: number[] = [];
    const geometry: { lat: number; lon: number }[] = [];
    for (let n = 0; n < 5; n++) {
      nodes.push(carrefour(e, n));
      geometry.push(ou(n * 100, e * 100));
      if (n < 4) {
        nodes.push(suivant++);
        geometry.push(ou(n * 100 + 50, e * 100));
      }
    }
    const tags: Record<string, string> = { highway: e === 2 ? 'primary' : 'residential', name: `Rue E${e}` };
    if (e === 2) tags.maxspeed = '50';
    // La rue E1 ne se prend que d'ouest en est.
    if (options.sensUnique && e === 1) tags.oneway = 'yes';
    voies.push({ type: 'way', id: 10 + e, tags, nodes, geometry });
  }
  for (let n = 0; n < 5; n++) {
    const nodes: number[] = [];
    const geometry: { lat: number; lon: number }[] = [];
    for (let e = 0; e < 5; e++) {
      // La rue N2 est coupée entre E1 et E2 (travaux) : elle s'arrête à E1 et reprend à E2.
      nodes.push(carrefour(e, n));
      geometry.push(ou(n * 100, e * 100));
    }
    if (coupees.includes(n)) {
      voies.push({ type: 'way', id: 20 + n, tags: { highway: 'residential', name: `Rue N${n}` }, nodes: nodes.slice(0, 2), geometry: geometry.slice(0, 2) });
      voies.push({ type: 'way', id: 30 + n, tags: { highway: 'residential', name: `Rue N${n}` }, nodes: nodes.slice(2), geometry: geometry.slice(2) });
    } else {
      voies.push({ type: 'way', id: 20 + n, tags: { highway: 'residential', name: `Rue N${n}` }, nodes, geometry });
    }
  }
  return voies;
}

export const ZONE: [number, number, number, number] = [5.71, 45.18, 5.74, 45.2];
export const reseauDe = (voies: unknown[]) => new Reseau(JSON.parse(JSON.stringify(construireRoutes(voies, ZONE, '2027-01-01').fichier)));

