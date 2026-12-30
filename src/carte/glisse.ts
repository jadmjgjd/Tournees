// Le glissement du camion entre deux positions du GPS. Code pur : testé automatiquement.
// Le GPS donne une position par seconde ; à l'écran, la flèche va de l'une à l'autre sans sauter.
// Elle ne devine pas la suite : elle rejoint la dernière position connue, et ne la dépasse jamais.

const M_PAR_DEG = 111195;

/** Le plus court chemin, en degrés, pour tourner du cap `de` au cap `vers` : entre -180 et 180. */
export function ecartSigne(vers: number, de: number): number {
  return ((((vers - de) % 360) + 540) % 360) - 180;
}

export interface PointGlisse {
  lon: number;
  lat: number;
  cap: number;
  /** Avancement du glissement en cours : 0 au départ, 1 une fois arrivé. */
  u: number;
}

export interface Glisse {
  /**
   * Annonce une nouvelle position.
   * @param t        l'heure, en millisecondes
   * @param depuisMs le temps écoulé depuis la position précédente : c'est le temps que mettra la flèche à la rejoindre
   */
  vers(p: { lon: number; lat: number; cap: number | null }, t: number, depuisMs: number): void;
  /** Où dessiner la flèche à l'heure t. null tant qu'aucune position n'est connue. */
  a(t: number): PointGlisse | null;
  oublier(): void;
}

/** Au-delà de cette distance entre deux positions, la flèche saute au lieu de traverser la carte. */
const SAUT_M = 150;

export function creerGlisse(): Glisse {
  let depart: { lon: number; lat: number; cap: number } | null = null;
  let arrivee = { lon: 0, lat: 0, cap: 0 };
  let debut = 0;
  let duree = 0;

  const a = (t: number): PointGlisse | null => {
    if (!depart) return null;
    const u = duree <= 0 ? 1 : Math.max(0, Math.min(1, (t - debut) / duree));
    return {
      lon: depart.lon + (arrivee.lon - depart.lon) * u,
      lat: depart.lat + (arrivee.lat - depart.lat) * u,
      cap: (depart.cap + ecartSigne(arrivee.cap, depart.cap) * u + 360) % 360,
      u,
    };
  };

  return {
    vers(p, t, depuisMs) {
      const ici = a(t);
      const cible = { lon: p.lon, lat: p.lat, cap: p.cap ?? ici?.cap ?? arrivee.cap };
      const loin =
        ici !== null && Math.hypot((cible.lon - ici.lon) * M_PAR_DEG * Math.cos((cible.lat * Math.PI) / 180), (cible.lat - ici.lat) * M_PAR_DEG) > SAUT_M;
      if (!ici || loin) {
        depart = cible;
        duree = 0;
      } else {
        // Le cap de départ est celui affiché : à l'arrêt (cap inconnu), la flèche garde son orientation.
        depart = { lon: ici.lon, lat: ici.lat, cap: ici.cap };
        duree = Math.max(250, Math.min(1500, depuisMs));
      }
      arrivee = cible;
      debut = t;
    },
    a,
    oublier() {
      depart = null;
    },
  };
}
