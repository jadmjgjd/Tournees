// Remet d'aplomb une trace déjà enregistrée, avant de s'en servir pour guider.
// Le tracker fait ce tri en direct ; ici on le refait après coup, pour les traces enregistrées
// avant qu'il sache le faire et pour celles qui viennent d'une autre appli.

import { distance, trajetPossible, type Arret, type PointTrace } from './trace';

/** Un saut du GPS dure rarement plus que quelques positions. */
const SAUT_MAX = 6;

/**
 * Rend la trace sans le tremblement des arrêts ni les sauts du GPS.
 * - Pendant un arrêt, tous les points sont ramenés à l'endroit de l'arrêt.
 * - Un point (ou quelques-uns) parti loin de la route à une vitesse impossible, puis revenu de la même façon, est retiré.
 *   Une impasse faite à vitesse normale n'est pas un saut : elle reste.
 */
export function nettoyer(trace: PointTrace[], arrets: Arret[] = []): PointTrace[] {
  // 1. Les arrêts : un seul endroit.
  const tries = arrets.slice().sort((a, b) => a.debut - b.debut);
  let k = 0;
  const poses = trace.map((p) => {
    while (k < tries.length && tries[k].fin < p.t) k += 1;
    const a = tries[k];
    return a && a.debut <= p.t && p.t <= a.fin ? { ...p, lat: a.lat, lon: a.lon } : p;
  });

  // 2. Les sauts : de A on ne peut pas aller en B, de B on ne peut pas revenir en C, mais de A à C tout va bien.
  const possible = (a: PointTrace, b: PointTrace) => trajetPossible(distance(a, b), b.t - a.t, Math.max(a.v ?? 0, b.v ?? 0), a.p + b.p);
  const propre: PointTrace[] = [];
  let i = 0;
  while (i < poses.length) {
    const a = propre[propre.length - 1];
    const b = poses[i];
    if (a && !possible(a, b)) {
      let retour = -1;
      for (let j = i + 1; j < poses.length && j <= i + SAUT_MAX; j++) {
        if (possible(a, poses[j]) && !possible(poses[j - 1], poses[j])) {
          retour = j;
          break;
        }
      }
      if (retour !== -1) {
        i = retour;
        continue;
      }
    }
    propre.push(b);
    i += 1;
  }
  return propre;
}
