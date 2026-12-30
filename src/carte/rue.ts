// Sur quelle rue est le camion ? Code pur, sans navigateur : testé automatiquement.
// Sert au bandeau en haut de la carte, pour ne pas confondre deux rues collées ou une rue et celle qui la croise.

import { ecartCap } from '../trace/trace';

/** Un morceau de route tel que la carte le connaît. Les points sont en [longitude, latitude]. */
export interface Troncon {
  nom: string | null;
  genre: string;
  sensUnique: boolean;
  coords: [number, number][];
}

export interface RueTrouvee {
  nom: string | null;
  genre: string;
  sensUnique: boolean;
  /** Distance du camion à la rue, en mètres. */
  distance: number;
}

/** Nom courant du type de route, d'après les deux champs de la carte. */
export function genreDeRoute(kind: unknown, detail: unknown): string {
  if (kind === 'highway') return 'voie rapide';
  if (kind === 'major_road') return 'route principale';
  if (kind === 'path') return 'chemin';
  if (kind === 'minor_road') {
    if (detail === 'service') return 'voie de service';
    if (detail === 'residential' || detail === 'living_street') return 'rue';
    return 'petite route';
  }
  return '';
}

const M_PAR_DEG = 111195;

/**
 * Choisit la rue la plus probable : la plus proche, avec une préférence nette pour celle
 * qui va dans le sens où roule le camion (au carrefour, la rue qu'on croise est tout aussi proche).
 */
export function choisirRue(troncons: Troncon[], pos: { lat: number; lon: number }, cap: number | null, rayon = 25): RueTrouvee | null {
  const kx = M_PAR_DEG * Math.cos((pos.lat * Math.PI) / 180);
  let meilleure: RueTrouvee | null = null;
  let meilleurScore = Infinity;
  for (const t of troncons) {
    for (let i = 0; i + 1 < t.coords.length; i++) {
      const ax = (t.coords[i][0] - pos.lon) * kx;
      const ay = (t.coords[i][1] - pos.lat) * M_PAR_DEG;
      const bx = (t.coords[i + 1][0] - pos.lon) * kx;
      const by = (t.coords[i + 1][1] - pos.lat) * M_PAR_DEG;
      const dx = bx - ax;
      const dy = by - ay;
      const longueur2 = dx * dx + dy * dy;
      if (longueur2 === 0) continue;
      const u = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / longueur2));
      const d = Math.hypot(ax + u * dx, ay + u * dy);
      if (d > rayon) continue;
      let score = d;
      if (cap !== null) {
        const capRue = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
        const ecart = ecartCap(capRue, cap);
        if (Math.min(ecart, 180 - ecart) > 35) score += 15;
      }
      if (score < meilleurScore) {
        meilleurScore = score;
        meilleure = { nom: t.nom, genre: t.genre, sensUnique: t.sensUnique, distance: d };
      }
    }
  }
  return meilleure;
}

/**
 * Évite que le bandeau saute d'un nom à l'autre : une nouvelle rue n'est affichée
 * qu'après avoir été trouvée deux fois de suite.
 */
export class SuiviRue {
  private affichee: RueTrouvee | null = null;
  private candidate: string | null = null;
  private vues = 0;
  private vides = 0;

  private static cle(r: RueTrouvee): string {
    return `${r.nom ?? ''}|${r.genre}`;
  }

  maj(trouvee: RueTrouvee | null): RueTrouvee | null {
    if (!trouvee) {
      this.candidate = null;
      this.vues = 0;
      this.vides += 1;
      if (this.vides >= 4) this.affichee = null;
      return this.affichee;
    }
    this.vides = 0;
    const cle = SuiviRue.cle(trouvee);
    if (this.affichee && SuiviRue.cle(this.affichee) === cle) {
      this.affichee = trouvee;
      this.candidate = null;
      this.vues = 0;
      return this.affichee;
    }
    if (this.candidate === cle) this.vues += 1;
    else {
      this.candidate = cle;
      this.vues = 1;
    }
    if (this.vues >= 2 || !this.affichee) {
      this.affichee = trouvee;
      this.candidate = null;
      this.vues = 0;
    }
    return this.affichee;
  }
}
