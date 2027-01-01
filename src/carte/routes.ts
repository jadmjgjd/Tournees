// Le réseau des rues : lire le fichier, accrocher une position à la rue la plus proche, et trouver le chemin
// le plus rapide entre deux endroits en respectant les sens uniques.
// Code pur, sans navigateur et sans autre fichier du projet : il sert à l'appli, aux essais automatiques,
// et au contrôle fait sur GitHub quand le fichier est fabriqué (outils/routes.mjs).

/** Le fichier publié à côté de la carte. Les données viennent d'OpenStreetMap. */
export interface FichierRoutes {
  format: 'tournees-routes';
  version: 1;
  /** Jour où les données ont été prises (AAAA-MM-JJ). */
  date: string;
  /** La zone couverte : ouest, sud, est, nord. */
  zone: [number, number, number, number];
  /** Les noms de rue. Le premier est vide : « pas de nom ». */
  noms: string[];
  /** Les carrefours et bouts de rue, en cent-millièmes de degré : x0, y0, puis les écarts au nœud d'avant. */
  noeuds: number[];
  /**
   * Les tronçons, d'un nœud à un autre, à la file. Pour chacun : l'écart de son nœud de départ avec celui du
   * tronçon d'avant, l'écart du nœud d'arrivée avec le nœud de départ, le sens (0 deux sens, 1 aller seulement,
   * 2 retour seulement), la vitesse en km/h, le numéro du nom, le nombre k de points entre les deux nœuds,
   * puis k fois (dx, dy) : l'écart de chaque point avec celui d'avant (le premier avec le nœud de départ).
   */
  troncons: number[];
}

const PAS_PAR_DEGRE = 100000;
const M_PAR_DEG = 111195;
/** Côté d'une case de la grille, en degrés : environ 200 m. */
const CASE = 0.002;
/** Un demi-tour sur place coûte ce temps (s) : un camion ne repart pas en arrière sans raison. */
const DEMI_TOUR_S = 45;
/** Aucune route n'est plus rapide que ça (m/s) : sert à estimer le temps qui reste au mieux. */
const V_MAX = 37;

export const DEUX_SENS = 0;
export const ALLER_SEUL = 1;
export const RETOUR_SEUL = 2;

/** Une position accrochée au réseau : sur quel tronçon, et où. */
export interface Accroche {
  troncon: number;
  /** Mètres depuis le nœud de départ du tronçon, le long de celui-ci. */
  s: number;
  lon: number;
  lat: number;
  /** Distance entre la position donnée et la rue, en mètres. */
  distance: number;
  /** Le sens de la rue à cet endroit, dans le sens « aller » du tronçon (degrés). */
  cap: number;
}

export interface Itineraire {
  /** La ligne à suivre, en [longitude, latitude]. */
  points: [number, number][];
  /** Longueur en mètres. */
  longueur: number;
  /** Durée estimée en secondes, aux vitesses des rues. */
  dureeS: number;
  /** Les rues traversées : à partir de quelle distance (m) on est dans laquelle. */
  rues: { d: number; nom: string | null }[];
}

function metres(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const kx = M_PAR_DEG * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  return Math.hypot((lon2 - lon1) * kx, (lat2 - lat1) * M_PAR_DEG);
}

/** Écart entre deux caps, de 0 à 180 degrés. */
function ecart(a: number, b: number): number {
  const e = Math.abs(a - b) % 360;
  return e > 180 ? 360 - e : e;
}

/** Un tas : rend toujours le nœud dont le coût estimé est le plus petit. */
class Tas {
  private readonly noeuds: number[] = [];
  private readonly couts: number[] = [];

  get vide(): boolean {
    return this.noeuds.length === 0;
  }

  get premierCout(): number {
    return this.couts[0];
  }

  ajouter(noeud: number, cout: number): void {
    let i = this.noeuds.length;
    this.noeuds.push(noeud);
    this.couts.push(cout);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.couts[parent] <= cout) break;
      this.noeuds[i] = this.noeuds[parent];
      this.couts[i] = this.couts[parent];
      i = parent;
    }
    this.noeuds[i] = noeud;
    this.couts[i] = cout;
  }

  retirer(): number {
    const premier = this.noeuds[0];
    const noeud = this.noeuds.pop() as number;
    const cout = this.couts.pop() as number;
    const n = this.noeuds.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let enfant = 2 * i + 1;
        if (enfant >= n) break;
        if (enfant + 1 < n && this.couts[enfant + 1] < this.couts[enfant]) enfant += 1;
        if (this.couts[enfant] >= cout) break;
        this.noeuds[i] = this.noeuds[enfant];
        this.couts[i] = this.couts[enfant];
        i = enfant;
      }
      this.noeuds[i] = noeud;
      this.couts[i] = cout;
    }
    return premier;
  }
}

/**
 * Le réseau des rues d'une agglomération, prêt à servir : des nœuds (carrefours, bouts de rue) reliés par des
 * tronçons. Lève une erreur si le fichier n'a pas la forme attendue.
 */
export class Reseau {
  readonly noms: string[];
  readonly date: string;
  /** Longitude et latitude de chaque nœud. */
  readonly nx: Float64Array;
  readonly ny: Float64Array;
  /** Pour chaque tronçon : ses deux nœuds, son sens, sa vitesse (km/h), son nom, sa longueur (m). */
  readonly de: Int32Array;
  readonly vers: Int32Array;
  readonly sens: Uint8Array;
  readonly vitesse: Uint8Array;
  readonly nom: Int32Array;
  readonly longueur: Float32Array;
  /** Les points entre les deux nœuds du tronçon i sont ceux de rang debut[i] à debut[i + 1] - 1. */
  private readonly debut: Int32Array;
  private readonly gx: Float64Array;
  private readonly gy: Float64Array;
  /** Les départs possibles de chaque nœud : tronçon × 2, plus 1 quand on le prend à rebours. */
  private readonly debutArcs: Int32Array;
  private readonly arcs: Int32Array;
  private readonly cases = new Map<number, number[]>();
  // De quoi chercher un chemin sans tout réallouer à chaque fois.
  private readonly cout: Float64Array;
  private readonly venuPar: Int32Array;
  private readonly marque: Int32Array;
  private tour = 0;
  /** Nombre de nœuds visités par la dernière recherche : sert à mesurer l'effort. */
  visites = 0;

  constructor(brut: unknown) {
    const f = brut as Partial<FichierRoutes> | null;
    if (!f || f.format !== 'tournees-routes' || f.version !== 1 || !Array.isArray(f.noeuds) || !Array.isArray(f.troncons) || !Array.isArray(f.noms)) {
      throw new Error("Ce fichier n'est pas un réseau de rues.");
    }
    this.noms = f.noms.map((n) => String(n));
    this.date = String(f.date ?? '');
    const nNoeuds = f.noeuds.length >> 1;
    this.nx = new Float64Array(nNoeuds);
    this.ny = new Float64Array(nNoeuds);
    let x = 0;
    let y = 0;
    for (let i = 0; i < nNoeuds; i++) {
      x += f.noeuds[2 * i];
      y += f.noeuds[2 * i + 1];
      this.nx[i] = x / PAS_PAR_DEGRE;
      this.ny[i] = y / PAS_PAR_DEGRE;
    }

    // Premier passage : compter les tronçons et leurs points, en vérifiant que le fichier tient debout.
    const t = f.troncons;
    let nTroncons = 0;
    let nPoints = 0;
    for (let i = 0; i < t.length; ) {
      const k = t[i + 5];
      if (!Number.isInteger(k) || k < 0 || i + 6 + 2 * k > t.length) throw new Error('Réseau de rues abîmé.');
      nTroncons += 1;
      nPoints += k;
      i += 6 + 2 * k;
    }
    this.de = new Int32Array(nTroncons);
    this.vers = new Int32Array(nTroncons);
    this.sens = new Uint8Array(nTroncons);
    this.vitesse = new Uint8Array(nTroncons);
    this.nom = new Int32Array(nTroncons);
    this.longueur = new Float32Array(nTroncons);
    this.debut = new Int32Array(nTroncons + 1);
    this.gx = new Float64Array(nPoints);
    this.gy = new Float64Array(nPoints);

    let i = 0;
    let g = 0;
    let de = 0;
    const sorties = new Int32Array(nNoeuds + 1);
    for (let n = 0; n < nTroncons; n++) {
      de += t[i];
      const vers = de + t[i + 1];
      if (de < 0 || de >= nNoeuds || vers < 0 || vers >= nNoeuds) throw new Error('Réseau de rues abîmé.');
      this.de[n] = de;
      this.vers[n] = vers;
      this.sens[n] = t[i + 2] === ALLER_SEUL || t[i + 2] === RETOUR_SEUL ? t[i + 2] : DEUX_SENS;
      this.vitesse[n] = Math.max(3, Math.min(130, t[i + 3] | 0));
      this.nom[n] = t[i + 4] >= 0 && t[i + 4] < this.noms.length ? t[i + 4] : 0;
      const k = t[i + 5];
      this.debut[n] = g;
      let px = Math.round(this.nx[de] * PAS_PAR_DEGRE);
      let py = Math.round(this.ny[de] * PAS_PAR_DEGRE);
      let lonAvant = this.nx[de];
      let latAvant = this.ny[de];
      let longueur = 0;
      for (let j = 0; j < k; j++) {
        px += t[i + 6 + 2 * j];
        py += t[i + 7 + 2 * j];
        this.gx[g] = px / PAS_PAR_DEGRE;
        this.gy[g] = py / PAS_PAR_DEGRE;
        longueur += metres(lonAvant, latAvant, this.gx[g], this.gy[g]);
        lonAvant = this.gx[g];
        latAvant = this.gy[g];
        g += 1;
      }
      longueur += metres(lonAvant, latAvant, this.nx[vers], this.ny[vers]);
      this.longueur[n] = Math.max(0.5, longueur);
      if (this.sens[n] !== RETOUR_SEUL) sorties[de] += 1;
      if (this.sens[n] !== ALLER_SEUL) sorties[vers] += 1;
      i += 6 + 2 * k;
    }
    this.debut[nTroncons] = g;

    // Les départs de chaque nœud, rangés à la file.
    this.debutArcs = new Int32Array(nNoeuds + 1);
    for (let n = 0; n < nNoeuds; n++) this.debutArcs[n + 1] = this.debutArcs[n] + sorties[n];
    this.arcs = new Int32Array(this.debutArcs[nNoeuds]);
    const place = this.debutArcs.slice(0, nNoeuds);
    for (let n = 0; n < nTroncons; n++) {
      if (this.sens[n] !== RETOUR_SEUL) this.arcs[place[this.de[n]]++] = n * 2;
      if (this.sens[n] !== ALLER_SEUL) this.arcs[place[this.vers[n]]++] = n * 2 + 1;
    }

    // La grille : chaque tronçon est rangé dans toutes les cases que touche son cadre.
    for (let n = 0; n < nTroncons; n++) {
      let ouest = Math.min(this.nx[this.de[n]], this.nx[this.vers[n]]);
      let est = Math.max(this.nx[this.de[n]], this.nx[this.vers[n]]);
      let sud = Math.min(this.ny[this.de[n]], this.ny[this.vers[n]]);
      let nord = Math.max(this.ny[this.de[n]], this.ny[this.vers[n]]);
      for (let j = this.debut[n]; j < this.debut[n + 1]; j++) {
        ouest = Math.min(ouest, this.gx[j]);
        est = Math.max(est, this.gx[j]);
        sud = Math.min(sud, this.gy[j]);
        nord = Math.max(nord, this.gy[j]);
      }
      for (let cx = Math.floor(ouest / CASE); cx <= Math.floor(est / CASE); cx++) {
        for (let cy = Math.floor(sud / CASE); cy <= Math.floor(nord / CASE); cy++) {
          const cle = cx * 1000003 + cy;
          const liste = this.cases.get(cle);
          if (liste) liste.push(n);
          else this.cases.set(cle, [n]);
        }
      }
    }

    this.cout = new Float64Array(nNoeuds);
    this.venuPar = new Int32Array(nNoeuds);
    this.marque = new Int32Array(nNoeuds);
  }

  get noeuds(): number {
    return this.nx.length;
  }

  get troncons(): number {
    return this.de.length;
  }

  /** Le nom de la rue d'un tronçon, ou null s'il n'en a pas. */
  nomDe(troncon: number): string | null {
    return this.noms[this.nom[troncon]] || null;
  }

  /** Tous les points d'un tronçon, du nœud de départ au nœud d'arrivée, en [longitude, latitude]. */
  ligne(troncon: number): [number, number][] {
    const points: [number, number][] = [[this.nx[this.de[troncon]], this.ny[this.de[troncon]]]];
    for (let j = this.debut[troncon]; j < this.debut[troncon + 1]; j++) points.push([this.gx[j], this.gy[j]]);
    points.push([this.nx[this.vers[troncon]], this.ny[this.vers[troncon]]]);
    return points;
  }

  /**
   * La rue la plus proche d'une position, à `rayon` mètres près. Quand on connaît le sens de marche, une rue qui
   * va dans ce sens passe devant une rue qu'on croise. Rend null s'il n'y a pas de rue assez près.
   */
  accrocher(pos: { lat: number; lon: number }, cap: number | null = null, rayon = 40): Accroche | null {
    const kx = M_PAR_DEG * Math.cos((pos.lat * Math.PI) / 180);
    const margeX = Math.ceil(rayon / kx / CASE);
    const margeY = Math.ceil(rayon / M_PAR_DEG / CASE);
    const cx0 = Math.floor(pos.lon / CASE);
    const cy0 = Math.floor(pos.lat / CASE);
    let meilleure: Accroche | null = null;
    let meilleurScore = Infinity;
    const vus = new Set<number>();
    for (let cx = cx0 - margeX; cx <= cx0 + margeX; cx++) {
      for (let cy = cy0 - margeY; cy <= cy0 + margeY; cy++) {
        const liste = this.cases.get(cx * 1000003 + cy);
        if (!liste) continue;
        for (const n of liste) {
          if (vus.has(n)) continue;
          vus.add(n);
          const ligne = this.ligne(n);
          let parcouru = 0;
          for (let j = 0; j + 1 < ligne.length; j++) {
            const ax = (ligne[j][0] - pos.lon) * kx;
            const ay = (ligne[j][1] - pos.lat) * M_PAR_DEG;
            const dx = (ligne[j + 1][0] - ligne[j][0]) * kx;
            const dy = (ligne[j + 1][1] - ligne[j][1]) * M_PAR_DEG;
            const l2 = dx * dx + dy * dy;
            const l = Math.sqrt(l2);
            if (l2 > 0) {
              const u = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2));
              const d = Math.hypot(ax + u * dx, ay + u * dy);
              if (d <= rayon) {
                const capSegment = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
                let score = d;
                if (cap !== null) {
                  const e = ecart(capSegment, cap);
                  // Une rue en travers : c'est sans doute celle qu'on croise.
                  if (Math.min(e, 180 - e) > 45) score += 20;
                  // Une rue à sens unique prise à l'envers : peu probable.
                  else if ((this.sens[n] === ALLER_SEUL && e > 90) || (this.sens[n] === RETOUR_SEUL && e <= 90)) score += 12;
                }
                if (score < meilleurScore) {
                  meilleurScore = score;
                  meilleure = {
                    troncon: n,
                    s: Math.min(this.longueur[n], parcouru + u * l),
                    lon: ligne[j][0] + u * (ligne[j + 1][0] - ligne[j][0]),
                    lat: ligne[j][1] + u * (ligne[j + 1][1] - ligne[j][1]),
                    distance: d,
                    cap: capSegment,
                  };
                }
              }
            }
            parcouru += l;
          }
        }
      }
    }
    return meilleure;
  }

  /** Les points d'un tronçon entre deux distances depuis son nœud de départ ; à rebours si s0 > s1. */
  private morceau(troncon: number, s0: number, s1: number): [number, number][] {
    const ligne = this.ligne(troncon);
    const a = Math.min(s0, s1);
    const b = Math.max(s0, s1);
    const points: [number, number][] = [];
    let parcouru = 0;
    for (let j = 0; j + 1 < ligne.length; j++) {
      const l = metres(ligne[j][0], ligne[j][1], ligne[j + 1][0], ligne[j + 1][1]);
      const fin = parcouru + l;
      if (fin >= a && parcouru <= b && l > 0) {
        const u0 = Math.max(0, (a - parcouru) / l);
        const u1 = Math.min(1, (b - parcouru) / l);
        if (points.length === 0) points.push([ligne[j][0] + u0 * (ligne[j + 1][0] - ligne[j][0]), ligne[j][1] + u0 * (ligne[j + 1][1] - ligne[j][1])]);
        points.push([ligne[j][0] + u1 * (ligne[j + 1][0] - ligne[j][0]), ligne[j][1] + u1 * (ligne[j + 1][1] - ligne[j][1])]);
      }
      parcouru = fin;
    }
    if (points.length === 0) points.push(ligne[0], ligne[0]);
    return s0 <= s1 ? points : points.reverse();
  }

  /** Temps (s) pour parcourir `m` mètres d'un tronçon. */
  private temps(troncon: number, m: number): number {
    return (m * 3.6) / this.vitesse[troncon];
  }

  /**
   * Le chemin le plus rapide d'une position accrochée à une autre, en respectant les sens uniques.
   * `cap` : le sens de marche au départ, s'il est connu ; repartir dans l'autre sens coûte un demi-tour.
   * Rend null s'il n'y a pas de chemin.
   */
  itineraire(depart: Accroche, arrivee: Accroche, cap: number | null = null, visitesMax = 400000): Itineraire | null {
    const A = depart.troncon;
    const B = arrivee.troncon;
    const LA = this.longueur[A];
    const LB = this.longueur[B];
    const allerA = this.sens[A] !== RETOUR_SEUL;
    const retourA = this.sens[A] !== ALLER_SEUL;
    const allerB = this.sens[B] !== RETOUR_SEUL;
    const retourB = this.sens[B] !== ALLER_SEUL;
    // Repartir à l'opposé de son sens de marche, c'est faire demi-tour.
    const versAvant = cap === null ? null : ecart(cap, depart.cap) <= 90;
    const penaliteAller = versAvant === false ? DEMI_TOUR_S : 0;
    const penaliteRetour = versAvant === true ? DEMI_TOUR_S : 0;

    // Le meilleur chemin connu : son temps, et la façon d'arriver (direct, ou par quel bout du tronçon d'arrivée).
    let meilleur = Infinity;
    let fin: 'direct' | 'par-de' | 'par-vers' | null = null;
    if (A === B) {
      if (arrivee.s >= depart.s && allerA) {
        const t = this.temps(A, arrivee.s - depart.s) + penaliteAller;
        if (t < meilleur) {
          meilleur = t;
          fin = 'direct';
        }
      }
      if (arrivee.s <= depart.s && retourA) {
        const t = this.temps(A, depart.s - arrivee.s) + penaliteRetour;
        if (t < meilleur) {
          meilleur = t;
          fin = 'direct';
        }
      }
    }

    this.tour += 1;
    const tour = this.tour;
    const tas = new Tas();
    const estime = (n: number) => metres(this.nx[n], this.ny[n], arrivee.lon, arrivee.lat) / V_MAX;
    const proposer = (n: number, cout: number, par: number) => {
      if (this.marque[n] === tour && this.cout[n] <= cout) return;
      this.marque[n] = tour;
      this.cout[n] = cout;
      this.venuPar[n] = par;
      tas.ajouter(n, cout + estime(n));
    };
    // -1 et -2 : on arrive au nœud depuis le point de départ lui-même, en avançant ou en reculant sur son tronçon.
    if (allerA) proposer(this.vers[A], this.temps(A, LA - depart.s) + penaliteAller, -1);
    if (retourA) proposer(this.de[A], this.temps(A, depart.s) + penaliteRetour, -2);

    const deB = this.de[B];
    const versB = this.vers[B];
    this.visites = 0;
    while (!tas.vide && tas.premierCout < meilleur) {
      const estimeTotal = tas.premierCout;
      const n = tas.retirer();
      const c = this.cout[n];
      // Une vieille entrée du tas, dépassée depuis par un meilleur chemin vers ce nœud.
      if (estimeTotal > c + estime(n) + 1e-9) continue;
      this.visites += 1;
      if (this.visites > visitesMax) break;
      if (n === deB && allerB && c + this.temps(B, arrivee.s) < meilleur) {
        meilleur = c + this.temps(B, arrivee.s);
        fin = 'par-de';
      }
      if (n === versB && retourB && c + this.temps(B, LB - arrivee.s) < meilleur) {
        meilleur = c + this.temps(B, LB - arrivee.s);
        fin = 'par-vers';
      }
      // Par quel tronçon, et dans quel sens, on est arrivé à ce nœud : repartir par le même à rebours, c'est faire
      // demi-tour au carrefour, ce qu'un camion ne fait pas pour rien.
      const par = this.venuPar[n];
      const arrivee2 = par === -1 ? A * 2 : par === -2 ? A * 2 + 1 : par;
      for (let k = this.debutArcs[n]; k < this.debutArcs[n + 1]; k++) {
        const arc = this.arcs[k];
        const troncon = arc >> 1;
        const suivant = arc & 1 ? this.de[troncon] : this.vers[troncon];
        const demiTour = (arc ^ 1) === arrivee2 ? DEMI_TOUR_S : 0;
        proposer(suivant, c + this.temps(troncon, this.longueur[troncon]) + demiTour, arc);
      }
    }
    if (fin === null) return null;

    // On remonte le chemin depuis l'arrivée, puis on le déroule dans l'ordre.
    const morceaux: { troncon: number; points: [number, number][] }[] = [];
    if (fin === 'direct') {
      morceaux.push({ troncon: A, points: this.morceau(A, depart.s, arrivee.s) });
    } else {
      const fins: { troncon: number; points: [number, number][] }[] = [];
      fins.push({ troncon: B, points: fin === 'par-de' ? this.morceau(B, 0, arrivee.s) : this.morceau(B, LB, arrivee.s) });
      let n = fin === 'par-de' ? deB : versB;
      let garde = this.noeuds + 2;
      for (;;) {
        const par = this.venuPar[n];
        if (par === -1) {
          fins.push({ troncon: A, points: this.morceau(A, depart.s, LA) });
          break;
        }
        if (par === -2) {
          fins.push({ troncon: A, points: this.morceau(A, depart.s, 0) });
          break;
        }
        const troncon = par >> 1;
        const ligne = this.ligne(troncon);
        fins.push({ troncon, points: par & 1 ? ligne.reverse() : ligne });
        n = par & 1 ? this.vers[troncon] : this.de[troncon];
        if (--garde < 0) return null;
      }
      for (let k = fins.length - 1; k >= 0; k--) morceaux.push(fins[k]);
    }

    const points: [number, number][] = [];
    const rues: { d: number; nom: string | null }[] = [];
    let longueur = 0;
    for (const m of morceaux) {
      const nom = this.nomDe(m.troncon);
      if (rues.length === 0 || rues[rues.length - 1].nom !== nom) rues.push({ d: longueur, nom });
      for (const p of m.points) {
        const dernier = points[points.length - 1];
        if (dernier) {
          const pas = metres(dernier[0], dernier[1], p[0], p[1]);
          // Le bout d'un tronçon est le début du suivant : on ne le met pas deux fois.
          if (pas < 0.3) continue;
          longueur += pas;
        }
        points.push(p);
      }
    }
    if (points.length === 1) points.push(points[0]);
    return { points, longueur, dureeS: meilleur, rues };
  }

  /** Le chemin d'un endroit à un autre, d'un seul coup : accroche les deux bouts puis cherche. */
  chemin(de: { lat: number; lon: number }, vers: { lat: number; lon: number }, cap: number | null = null, rayon = 60): Itineraire | null {
    const a = this.accrocher(de, cap, rayon);
    const b = this.accrocher(vers, null, rayon);
    return a && b ? this.itineraire(a, b, cap) : null;
  }
}

/**
 * Contrôle d'un réseau par lui-même : on tire des couples de nœuds proches du centre de la zone et on cherche
 * un chemin de l'un à l'autre. Sert à la mise en ligne, sur les vraies données.
 */
export function controlerRoutes(reseau: Reseau, centre: { lat: number; lon: number }, rayonM = 6000, tirages = 200): { tirages: number; trouves: number; detourMoyen: number; visitesMoyennes: number } {
  const proches: number[] = [];
  for (let n = 0; n < reseau.noeuds; n++) if (metres(reseau.nx[n], reseau.ny[n], centre.lon, centre.lat) <= rayonM) proches.push(n);
  let graine = 12345;
  const hasard = () => {
    graine = (graine * 1103515245 + 12345) & 0x7fffffff;
    return graine / 0x7fffffff;
  };
  let faits = 0;
  let trouves = 0;
  let detours = 0;
  let visites = 0;
  for (let i = 0; i < tirages && proches.length >= 2; i++) {
    const a = proches[Math.floor(hasard() * proches.length)];
    const b = proches[Math.floor(hasard() * proches.length)];
    const droit = metres(reseau.nx[a], reseau.ny[a], reseau.nx[b], reseau.ny[b]);
    if (droit < 300) continue;
    faits += 1;
    const chemin = reseau.chemin({ lat: reseau.ny[a], lon: reseau.nx[a] }, { lat: reseau.ny[b], lon: reseau.nx[b] });
    if (chemin) {
      trouves += 1;
      detours += chemin.longueur / droit;
      visites += reseau.visites;
    }
  }
  return { tirages: faits, trouves, detourMoyen: trouves > 0 ? Math.round((detours / trouves) * 100) / 100 : 0, visitesMoyennes: trouves > 0 ? Math.round(visites / trouves) : 0 };
}
