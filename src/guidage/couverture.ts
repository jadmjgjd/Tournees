// Ce qui est fait et ce qui reste à faire d'une tournée, quand on ne la fait pas forcément dans l'ordre.
// Tout se compte en mètres le long du parcours enregistré : un morceau est un intervalle [début, fin].
// Code pur : testé automatiquement.

export type Intervalle = [number, number];

export const REGLAGES_COUVERTURE = {
  /** Un bac est à faire depuis tant de mètres avant lui (on arrive dessus en roulant)… */
  avantBac: 40,
  /** …jusqu'à tant de mètres après. */
  apresBac: 10,
  /** Deux bacs séparés de moins que ça (m) font partie du même morceau de tournée. */
  memeMorceau: 60,
  /** Un reste plus court que ça (m) ne compte pas : c'est le flou du GPS, pas un bout de rue oublié. */
  miettes: 25,
} as const;

/** Ajoute le morceau [a, b] à une liste de morceaux triés et séparés, en recollant ce qui se touche. */
export function ajouter(liste: Intervalle[], a: number, b: number): Intervalle[] {
  if (!(b > a)) return liste;
  const sortie: Intervalle[] = [];
  let debut = a;
  let fin = b;
  let place = false;
  for (const [x, y] of liste) {
    if (y < debut) sortie.push([x, y]);
    else if (x > fin) {
      if (!place) {
        sortie.push([debut, fin]);
        place = true;
      }
      sortie.push([x, y]);
    } else {
      debut = Math.min(debut, x);
      fin = Math.max(fin, y);
    }
  }
  if (!place) sortie.push([debut, fin]);
  return sortie;
}

/** Combien de mètres de [a, b] sont dans la liste. */
export function longueurCouverte(liste: Intervalle[], a: number, b: number): number {
  let total = 0;
  for (const [x, y] of liste) total += Math.max(0, Math.min(y, b) - Math.max(x, a));
  return total;
}

/** Vrai si la distance d est dans un des morceaux. */
export function contient(liste: Intervalle[], d: number): boolean {
  return liste.some(([x, y]) => d >= x && d <= y);
}

/** Ce qui reste à faire : les morceaux de `aFaire` privés de ce qui est dans `faits`. Les miettes sont laissées. */
export function soustraire(aFaire: Intervalle[], faits: Intervalle[], miettes: number = REGLAGES_COUVERTURE.miettes): Intervalle[] {
  const reste: Intervalle[] = [];
  for (const [a, b] of aFaire) {
    let debut = a;
    for (const [x, y] of faits) {
      if (y <= debut) continue;
      if (x >= b) break;
      if (x - debut >= miettes) reste.push([debut, x]);
      debut = Math.max(debut, y);
    }
    if (b - debut >= miettes) reste.push([debut, b]);
  }
  return reste;
}

/**
 * Le travail d'une tournée : les morceaux du parcours où il y a des bacs à collecter. Le reste n'est que du trajet
 * (aller d'un quartier à l'autre, au vidage, au dépôt) : on le suit dans l'ordre, mais personne n'y retourne exprès.
 * Sans bac marqué, on ne sait pas où est le travail : tout le parcours compte.
 */
export function travail(bacs: { d: number }[], longueur: number): Intervalle[] {
  const R = REGLAGES_COUVERTURE;
  if (bacs.length === 0) return longueur > 0 ? [[0, longueur]] : [];
  const tries = bacs.map((b) => b.d).sort((x, y) => x - y);
  const morceaux: Intervalle[] = [];
  for (const d of tries) {
    const a = Math.max(0, d - R.avantBac);
    const b = Math.min(longueur, d + R.apresBac);
    const dernier = morceaux[morceaux.length - 1];
    if (dernier && a - dernier[1] <= R.memeMorceau) dernier[1] = Math.max(dernier[1], b);
    else morceaux.push([a, b]);
  }
  return morceaux;
}
