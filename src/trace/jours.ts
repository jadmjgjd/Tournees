// Les jours de la semaine d'une tournée : celle du lundi et du jeudi n'est pas celle du mardi.
// Code pur, sans navigateur : testé automatiquement.

/** Les jours, du lundi (1) au dimanche (7). */
export const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'] as const;

/** Le jour de la semaine d'un instant : 1 pour lundi… 7 pour dimanche. */
export function jourDe(t: number): number {
  return ((new Date(t).getDay() + 6) % 7) + 1;
}

/** Remet une liste de jours en ordre : des entiers de 1 à 7, sans doublon, du lundi au dimanche. */
export function joursPropres(jours: unknown): number[] {
  if (!Array.isArray(jours)) return [];
  return [...new Set(jours.filter((j): j is number => Number.isInteger(j) && j >= 1 && j <= 7))].sort((a, b) => a - b);
}

/** « lundi et jeudi », « mardi, mercredi et vendredi », « tous les jours ». Vide si aucun jour. */
export function joursLisibles(jours: number[]): string {
  const noms = joursPropres(jours).map((j) => JOURS[j - 1]);
  if (noms.length === 7) return 'tous les jours';
  if (noms.length <= 1) return noms.join('');
  return `${noms.slice(0, -1).join(', ')} et ${noms[noms.length - 1]}`;
}

/** Vrai si une chose qui ne vaut que certains jours vaut à cet instant. Sans jours donnés, elle vaut toujours. */
export function valableLeJour(element: { jours?: number[] }, t: number): boolean {
  return !element.jours || element.jours.length === 0 || element.jours.includes(jourDe(t));
}

/**
 * La tournée à faire un jour donné : celle qui est prévue ce jour de la semaine.
 * S'il y en a plusieurs (elle a été réenregistrée), la plus récente.
 */
export function tourneeDuJour<T extends { debut: number; jours?: number[] }>(tournees: T[], t: number): T | null {
  const jour = jourDe(t);
  return tournees.filter((f) => f.jours?.includes(jour)).sort((a, b) => b.debut - a.debut)[0] ?? null;
}

/** Range les tournées pour l'accueil : celles du jour d'abord, puis de la plus récente à la plus ancienne. */
export function ordreAccueil<T extends { debut: number; jours?: number[] }>(tournees: T[], t: number): T[] {
  const jour = jourDe(t);
  const duJour = (f: T) => (f.jours?.includes(jour) ? 1 : 0);
  return tournees.slice().sort((a, b) => duJour(b) - duJour(a) || b.debut - a.debut);
}
