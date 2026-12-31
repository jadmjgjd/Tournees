// Les limitations de vitesse, rue par rue : lire le fichier, puis trouver la limite là où roule le camion.
// Code pur, sans navigateur et sans autre fichier du projet : il sert à l'appli, aux essais automatiques,
// et au contrôle fait sur GitHub quand le fichier est fabriqué (outils/limites.mjs).

/** Le fichier publié à côté de la carte. Les données viennent d'OpenStreetMap. */
export interface FichierLimites {
  format: 'tournees-limites';
  version: 1;
  /** Jour où les données ont été prises (AAAA-MM-JJ). */
  date: string;
  /** La zone couverte : ouest, sud, est, nord. */
  zone: [number, number, number, number];
  /**
   * Une voie par ligne : sa limite en km/h, puis ses points en cent-millièmes de degré.
   * Le premier point est entier (longitude, latitude) ; les suivants sont des écarts au point d'avant.
   */
  voies: number[][];
}

/** Une voie et sa limite. Les points sont en [longitude, latitude]. */
export interface Voie {
  limite: number;
  points: [number, number][];
}

/** Un degré vaut cent mille pas : un pas fait environ un mètre. */
export const PAS_PAR_DEGRE = 100000;

/** Relit le fichier des limitations. Lève une erreur s'il n'a pas la forme attendue. */
export function decoderLimites(brut: unknown): Voie[] {
  const f = brut as Partial<FichierLimites> | null;
  if (!f || f.format !== 'tournees-limites' || f.version !== 1 || !Array.isArray(f.voies)) throw new Error("Ce fichier n'est pas un fichier de limitations.");
  const voies: Voie[] = [];
  for (const ligne of f.voies) {
    // Une limite, puis au moins deux points : cinq nombres au minimum, en nombre impair.
    if (!Array.isArray(ligne) || ligne.length < 5 || ligne.length % 2 === 0) continue;
    const limite = ligne[0];
    if (!Number.isInteger(limite) || limite < 5 || limite > 130) continue;
    const points: [number, number][] = [];
    let x = 0;
    let y = 0;
    let propre = true;
    for (let i = 1; i < ligne.length; i += 2) {
      if (!Number.isFinite(ligne[i]) || !Number.isFinite(ligne[i + 1])) {
        propre = false;
        break;
      }
      x += ligne[i];
      y += ligne[i + 1];
      points.push([x / PAS_PAR_DEGRE, y / PAS_PAR_DEGRE]);
    }
    if (propre) voies.push({ limite, points });
  }
  return voies;
}

const M_PAR_DEG = 111195;
/** Côté d'une case de la grille, en degrés : une centaine de mètres. */
const CASE = 0.001;
/** Chaque morceau de voie est rangé dans les cases qu'il touche, élargies de cette marge (degrés, environ 30 m). */
const MARGE = 0.0003;

export interface LimiteTrouvee {
  limite: number;
  /** Distance du camion à la voie, en mètres. */
  distance: number;
}

/**
 * Toutes les voies, rangées dans une grille pour retrouver vite celles qui passent près d'un point.
 * Une agglomération fait des centaines de milliers de morceaux : on n'en regarde que quelques dizaines à chaque fois.
 */
export class IndexLimites {
  /** Pour chaque morceau de voie : ax, ay, bx, by (longitude et latitude de ses deux bouts). */
  private readonly bouts: Float64Array;
  private readonly limites: Uint8Array;
  private readonly cases = new Map<number, number[]>();
  readonly morceaux: number;

  constructor(voies: Voie[]) {
    let n = 0;
    for (const v of voies) n += Math.max(0, v.points.length - 1);
    this.morceaux = n;
    this.bouts = new Float64Array(n * 4);
    this.limites = new Uint8Array(n);
    let i = 0;
    for (const v of voies) {
      for (let k = 0; k + 1 < v.points.length; k++) {
        const [ax, ay] = v.points[k];
        const [bx, by] = v.points[k + 1];
        this.bouts.set([ax, ay, bx, by], i * 4);
        this.limites[i] = v.limite;
        const x0 = Math.floor((Math.min(ax, bx) - MARGE) / CASE);
        const x1 = Math.floor((Math.max(ax, bx) + MARGE) / CASE);
        const y0 = Math.floor((Math.min(ay, by) - MARGE) / CASE);
        const y1 = Math.floor((Math.max(ay, by) + MARGE) / CASE);
        for (let cx = x0; cx <= x1; cx++) {
          for (let cy = y0; cy <= y1; cy++) {
            const cle = IndexLimites.cle(cx, cy);
            const liste = this.cases.get(cle);
            if (liste) liste.push(i);
            else this.cases.set(cle, [i]);
          }
        }
        i += 1;
      }
    }
  }

  private static cle(cx: number, cy: number): number {
    return cx * 1000003 + cy;
  }

  /**
   * La limite de la voie où roule le camion : la plus proche, avec une préférence nette pour celle qui va dans
   * son sens (au carrefour, la rue qu'on croise est tout aussi proche). Rend null s'il n'y en a pas à moins de
   * `rayon` mètres : on ne sait pas, et on ne devine pas.
   */
  chercher(pos: { lat: number; lon: number }, cap: number | null, rayon = 18): LimiteTrouvee | null {
    const liste = this.cases.get(IndexLimites.cle(Math.floor(pos.lon / CASE), Math.floor(pos.lat / CASE)));
    if (!liste) return null;
    const kx = M_PAR_DEG * Math.cos((pos.lat * Math.PI) / 180);
    let meilleure: LimiteTrouvee | null = null;
    let meilleurScore = Infinity;
    for (const i of liste) {
      const ax = (this.bouts[i * 4] - pos.lon) * kx;
      const ay = (this.bouts[i * 4 + 1] - pos.lat) * M_PAR_DEG;
      const bx = (this.bouts[i * 4 + 2] - pos.lon) * kx;
      const by = (this.bouts[i * 4 + 3] - pos.lat) * M_PAR_DEG;
      const dx = bx - ax;
      const dy = by - ay;
      const longueur2 = dx * dx + dy * dy;
      if (longueur2 === 0) continue;
      const u = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / longueur2));
      const d = Math.hypot(ax + u * dx, ay + u * dy);
      if (d > rayon) continue;
      let score = d;
      if (cap !== null) {
        // L'écart entre le sens de la voie et celui du camion, sans tenir compte du sens de circulation.
        const capVoie = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
        let ecart = Math.abs(capVoie - cap) % 180;
        if (ecart > 90) ecart = 180 - ecart;
        if (ecart > 35) score += 15;
      }
      if (score < meilleurScore) {
        meilleurScore = score;
        meilleure = { limite: this.limites[i], distance: d };
      }
    }
    return meilleure;
  }
}

/**
 * Évite que le panneau saute d'une limite à l'autre à chaque carrefour : une nouvelle limite n'est affichée
 * qu'après avoir été trouvée deux fois de suite, et le panneau ne s'efface qu'après quatre recherches sans rien.
 */
export class SuiviLimite {
  private affichee: number | null = null;
  private candidate: number | null = null;
  private vues = 0;
  private vides = 0;

  maj(trouvee: number | null): number | null {
    if (trouvee === null) {
      this.candidate = null;
      this.vues = 0;
      this.vides += 1;
      if (this.vides >= 4) this.affichee = null;
      return this.affichee;
    }
    this.vides = 0;
    if (trouvee === this.affichee) {
      this.candidate = null;
      this.vues = 0;
      return this.affichee;
    }
    if (trouvee === this.candidate) this.vues += 1;
    else {
      this.candidate = trouvee;
      this.vues = 1;
    }
    // La toute première limite s'affiche tout de suite ; un changement attend d'être confirmé.
    if (this.affichee === null || this.vues >= 2) {
      this.affichee = trouvee;
      this.candidate = null;
      this.vues = 0;
    }
    return this.affichee;
  }

  oublier(): void {
    this.affichee = null;
    this.candidate = null;
    this.vues = 0;
    this.vides = 0;
  }
}

/**
 * Contrôle d'un fichier de limitations par lui-même : on se place au milieu d'un échantillon de voies, dans leur
 * sens, et on regarde si la recherche rend bien leur limite. Sert à la mise en ligne, sur les vraies données.
 */
export function controlerLimites(voies: Voie[], tirages = 500): { tirages: number; retrouvees: number } {
  const index = new IndexLimites(voies);
  const pas = Math.max(1, Math.floor(voies.length / tirages));
  let faits = 0;
  let retrouvees = 0;
  for (let i = 0; i < voies.length; i += pas) {
    const v = voies[i];
    const k = Math.floor((v.points.length - 1) / 2);
    const [ax, ay] = v.points[k];
    const [bx, by] = v.points[k + 1];
    const lat = (ay + by) / 2;
    const cap = ((Math.atan2((bx - ax) * Math.cos((lat * Math.PI) / 180), by - ay) * 180) / Math.PI + 360) % 360;
    faits += 1;
    if (index.chercher({ lat, lon: (ax + bx) / 2 }, cap)?.limite === v.limite) retrouvees += 1;
  }
  return { tirages: faits, retrouvees };
}
