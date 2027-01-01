// Boucher les trous d'une tournée enregistrée. Quand l'appli a été quittée un moment, l'enregistrement saute d'un
// endroit à un autre : un trait droit à travers les immeubles. Avec le réseau des rues, on le remplace par le
// chemin le long des vraies rues. Code pur : testé automatiquement.

import type { Reseau } from '../carte/routes';
import { capVers, distance, type ChangementRue, type PointTrace } from '../trace/trace';

export const REGLAGES_TROUS = {
  /** Deux positions de suite plus éloignées que ça (m) : il manque un bout de trajet. */
  trou: 70,
  /** Le chemin par les rues ne doit pas dépasser tant de fois la ligne droite… */
  detourMax: 2.2,
  /** …plus cette rallonge (m) : contourner un pâté de maisons coûte cher sur un petit trou. */
  rallonge: 250,
  /** Un camion ne va pas plus vite que ça (m/s) : un chemin qu'il n'a pas eu le temps de faire n'est pas le bon. */
  vitesseMax: 30,
  /** Une position enregistrée est à moins de tant de mètres d'une rue ; sinon on ne sait pas d'où partir. */
  rayon: 50,
  /** Sur le chemin rajouté, un point au moins tous les tant de mètres. */
  pas: 15,
} as const;

export interface TraceBouchee {
  trace: PointTrace[];
  /** Les noms de rue de l'enregistrement, complétés par ceux des chemins rajoutés. */
  rues: ChangementRue[];
  /** Combien de trous ont été bouchés, et combien sont restés en trait droit faute de chemin plausible. */
  bouches: number;
  restes: number;
}

/**
 * Rend la trace avec ses trous bouchés le long des rues. Les positions enregistrées ne bougent pas :
 * on ne fait qu'en ajouter entre deux positions trop éloignées. Sans chemin plausible, le trait droit reste.
 */
export function boucherTrous(trace: PointTrace[], rues: ChangementRue[], reseau: Reseau | null): TraceBouchee {
  if (!reseau || trace.length < 2) return { trace, rues, bouches: 0, restes: 0 };
  const R = REGLAGES_TROUS;
  const sortie: PointTrace[] = [trace[0]];
  const ajoutees: ChangementRue[] = [];
  let bouches = 0;
  let restes = 0;
  for (let i = 1; i < trace.length; i++) {
    const a = trace[i - 1];
    const b = trace[i];
    const droit = distance(a, b);
    if (droit > R.trou) {
      // Le sens de marche avant le trou : celui noté par le GPS, sinon celui des deux dernières positions.
      const avant = trace[i - 2];
      const cap = a.c ?? (avant && distance(avant, a) > 3 ? capVers(avant, a) : null);
      const chemin = reseau.chemin(a, b, cap, R.rayon);
      const dt = (b.t - a.t) / 1000;
      const plausible = chemin !== null && chemin.longueur <= Math.max(droit * R.detourMax, droit + R.rallonge) && (dt <= 0 || chemin.longueur / dt <= R.vitesseMax);
      if (chemin && plausible) {
        bouches += 1;
        // Les points du chemin, resserrés pour qu'aucun pas ne dépasse quelques mètres.
        const points: { lon: number; lat: number; d: number }[] = [];
        let d = 0;
        for (let k = 0; k < chemin.points.length; k++) {
          const p = { lon: chemin.points[k][0], lat: chemin.points[k][1] };
          if (k > 0) {
            const q = { lon: chemin.points[k - 1][0], lat: chemin.points[k - 1][1] };
            const pas = distance(q, p);
            const n = Math.ceil(pas / R.pas);
            for (let j = 1; j < n; j++) points.push({ lon: q.lon + ((p.lon - q.lon) * j) / n, lat: q.lat + ((p.lat - q.lat) * j) / n, d: d + (pas * j) / n });
            d += pas;
          }
          points.push({ ...p, d });
        }
        const total = Math.max(1, d);
        const vitesse = dt > 0 ? total / dt : null;
        for (let k = 0; k < points.length; k++) {
          const p = points[k];
          // Les deux bouts du chemin sont les positions enregistrées elles-mêmes, ramenées sur la rue : on ne les double pas.
          if (distance(p, a) < 4 || distance(p, b) < 4) continue;
          const suivant = points[Math.min(k + 1, points.length - 1)];
          sortie.push({
            t: Math.round(a.t + ((b.t - a.t) * p.d) / total),
            lat: p.lat,
            lon: p.lon,
            p: 10,
            v: vitesse,
            c: suivant !== p ? capVers(p, suivant) : null,
          });
        }
        for (const r of chemin.rues) ajoutees.push({ t: Math.round(a.t + ((b.t - a.t) * r.d) / total) + 1, nom: r.nom });
      } else {
        restes += 1;
      }
    }
    sortie.push(b);
  }
  if (bouches === 0) return { trace, rues, bouches, restes };
  return { trace: sortie, rues: [...rues, ...ajoutees].sort((x, y) => x.t - y.t), bouches, restes };
}
