// Le guidage : où en est le camion sur le parcours, quelle est la prochaine consigne,
// est-il sorti du parcours. Code pur, sans navigateur : testé automatiquement.

import { capVers, ecartCap, type Cote } from '../trace/trace';
import { ajouter, contient, longueurCouverte, soustraire, travail, type Intervalle } from './couverture';
import { positionA, type Manoeuvre, type Parcours, type PointParcours } from './parcours';

export const REGLAGES_GUIDAGE = {
  /** Jusqu'à cette distance de la ligne (m), le camion est considéré sur le parcours. */
  ecartMax: 35,
  /** Il faut être sorti depuis ce délai pour que l'alerte « hors parcours » s'affiche. */
  delaiHorsMs: 5000,
  /** On cherche le camion entre 30 m derrière et 250 m devant sa dernière place connue. */
  rechercheArriere: 30,
  rechercheAvant: 250,
  /** Pour reprendre le parcours plus loin (passage sauté), il faut être tout près de la ligne. */
  ecartReprise: 20,
  /** Tant que le parcours n'est pas commencé, on ne l'accroche que dans ses 300 premiers mètres. */
  zoneDepart: 300,
  /** La consigne suivante est montrée d'avance si elle vient moins de 200 m après la prochaine. */
  enchainement: 200,
  /** Un endroit marqué à la main est rappelé à partir de 120 m avant, et jusqu'à 15 m après. */
  rappelMarque: 120,
  /** Le prochain point de collecte est annoncé à l'écran à partir de cette distance (m). */
  rappelBac: 80,
  /** À moins de 20 m de la fin, la tournée est terminée. */
  arrivee: 20,
  /**
   * Retrouvé plus loin sur le parcours après l'avoir perdu un instant : si l'écart fait moins que ça (m) et moins de
   * deux minutes, c'est le GPS qui a décroché, pas un bout de rue sauté. Le bout est compté comme fait.
   */
  decrochage: 400,
  decrochageMs: 120000,
  /** …à condition de ne pas s'être éloigné de la ligne de plus que ça (m) : au-delà, il a vraiment pris une autre rue. */
  decrochageEcart: 80,
  /**
   * Tournée faite dans le désordre. Pour reprendre le parcours à un endroit qui n'est pas la suite (un morceau
   * laissé derrière, ou un départ en plein milieu), il faut rouler dessus, dans son sens, tant de positions de suite.
   */
  confirmations: 3,
  capReprise: 50,
  /** Si le parcours devant repasse sur plus de tant de mètres déjà faits avant le prochain travail, on va ailleurs. */
  dejaFaitMax: 250,
} as const;

export interface Consigne {
  manoeuvre: Manoeuvre;
  /** Mètres jusqu'à la manœuvre (pour la suivante : depuis la prochaine). */
  distance: number;
}

export interface EtatGuidage {
  /** Avancement le long du parcours, en mètres. */
  d: number;
  /** Distance entre le camion et la ligne du parcours, en mètres. */
  ecart: number;
  /** Vrai tant que le camion n'a pas encore rejoint le début du parcours. */
  avantDepart: boolean;
  horsParcours: boolean;
  /** Quand le camion n'est pas sur le parcours : où le rejoindre (cap et distance à vol d'oiseau, et l'endroit lui-même). */
  retour: { cap: number; distance: number; point: { lat: number; lon: number; d: number } } | null;
  /**
   * Quand le camion a quitté le parcours : l'endroit où il l'a quitté. C'est là qu'il faut revenir pour ne rien
   * sauter : sur une tournée de collecte, chaque bout de rue compte.
   */
  reprise: { lat: number; lon: number; d: number } | null;
  prochaine: Consigne | null;
  suivante: Consigne | null;
  /**
   * Tournée faite dans le désordre : le parcours, là où est le camion, n'a plus rien à faire avant longtemps (ou plus
   * du tout), alors qu'il reste du travail ailleurs. `suite` dit où aller.
   */
  ailleurs: boolean;
  /** Le début du morceau de tournée à faire le plus proche, quand il faut aller ailleurs (ou qu'on est sorti du parcours). */
  suite: { lat: number; lon: number; d: number } | null;
  /** Mètres de parcours déjà faits. Dans l'ordre, c'est `d` ; dans le désordre, la somme des morceaux faits. */
  avance: number;
  /** Mètres restants. */
  reste: number;
  /** Secondes restantes, d'après la durée de l'enregistrement. */
  resteS: number;
  arretsRestants: number;
  /** L'endroit marqué à la main qui approche, s'il y en a un. */
  marque: { texte: string; distance: number; d: number } | null;
  /** Le prochain point de collecte, s'il est proche : de quel côté sont les bacs, et à quelle distance. */
  bac: { cote: Cote | 'deux' | null; distance: number } | null;
  /** Points de collecte qu'il reste à faire. */
  bacsRestants: number;
  /** Mètres de parcours sautés depuis le début (rejoint plus loin sans être passé partout). */
  saute: number;
  termine: boolean;
}

interface Accroche {
  d: number;
  ecart: number;
  score: number;
}

const M_PAR_DEG = 111195;

export class Guidage {
  private d = 0;
  /** Les morceaux du parcours déjà faits, et ceux où il y a du travail (des bacs). */
  private faits: Intervalle[] = [];
  private readonly aFaire: Intervalle[];
  /** Vrai dès que la tournée n'est plus faite dans l'ordre : un morceau laissé derrière, ou un départ au milieu. */
  private desordre = false;
  /** La dernière fois que le camion était sur le parcours : où, et quand. */
  private dernierSur: { d: number; t: number } | null = null;
  /** Depuis qu'il n'est plus sur le parcours : le plus loin qu'il se soit trouvé de la ligne (m). */
  private ecartHors = 0;
  /** Un endroit du parcours, hors de la suite normale, où le camion semble rouler : à confirmer sur plusieurs positions. */
  private candidat: { d: number; n: number } | null = null;
  /** Le morceau vers lequel on envoie le camion quand il faut aller ailleurs : on n'en change pas pour un rien. */
  private cibleSuite: number | null = null;
  /** Dernier cap connu en roulant : à l'arrêt, le camion regarde toujours dans ce sens. */
  private cap: number | null = null;
  private commence = false;
  private horsDepuis: number | null = null;
  private saute = 0;
  private termine = false;

  constructor(readonly parcours: Parcours) {
    this.aFaire = travail(parcours.bacs, parcours.longueur);
  }

  /**
   * Cherche si le camion roule sur le parcours ailleurs que dans la suite normale : sur la ligne, dans son sens,
   * et sur un morceau pas encore fait. Rend l'endroit, ou null.
   */
  private chercherAilleurs(pos: { lat: number; lon: number }, cap: number | null): number | null {
    const R = REGLAGES_GUIDAGE;
    if (cap === null) return null;
    const pts = this.parcours.points;
    const kx = M_PAR_DEG * Math.cos((pos.lat * Math.PI) / 180);
    let meilleur: number | null = null;
    let meilleurEcart = Infinity;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const ax = (a.lon - pos.lon) * kx;
      const ay = (a.lat - pos.lat) * M_PAR_DEG;
      // Tri grossier : un morceau à plus de 300 m n'est pas celui-là.
      if (Math.abs(ax) > 300 || Math.abs(ay) > 300) continue;
      const dx = (b.lon - a.lon) * kx;
      const dy = (b.lat - a.lat) * M_PAR_DEG;
      const longueur2 = dx * dx + dy * dy;
      if (longueur2 === 0) continue;
      const u = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / longueur2));
      const ecart = Math.hypot(ax + u * dx, ay + u * dy);
      if (ecart > R.ecartReprise || ecartCap(capVers(a, b), cap) > R.capReprise) continue;
      const d = a.d + u * (b.d - a.d);
      // Un morceau déjà fait ne se refait pas : y repasser n'est que du trajet.
      if (contient(this.faits, d)) continue;
      // Au plus près de la ligne ; à égalité (deux passages au même endroit), le premier dans l'ordre de la tournée.
      if (ecart < meilleurEcart - 0.5) {
        meilleurEcart = ecart;
        meilleur = d;
      }
    }
    return meilleur;
  }

  /** Cherche l'endroit du parcours le plus plausible pour cette position, entre deux distances. */
  private chercher(pos: { lat: number; lon: number }, cap: number | null, dMin: number, dMax: number): Accroche | null {
    const pts = this.parcours.points;
    const kx = M_PAR_DEG * Math.cos((pos.lat * Math.PI) / 180);
    let meilleure: Accroche | null = null;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a: PointParcours = pts[i];
      const b: PointParcours = pts[i + 1];
      if (b.d < dMin) continue;
      if (a.d > dMax) break;
      const ax = (a.lon - pos.lon) * kx;
      const ay = (a.lat - pos.lat) * M_PAR_DEG;
      const dx = (b.lon - a.lon) * kx;
      const dy = (b.lat - a.lat) * M_PAR_DEG;
      const longueur2 = dx * dx + dy * dy;
      if (longueur2 === 0) continue;
      const u = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / longueur2));
      const ecart = Math.hypot(ax + u * dx, ay + u * dy);
      const d = a.d + u * (b.d - a.d);
      let score = ecart;
      // Dans une rue faite dans les deux sens, les deux passages sont au même endroit :
      // c'est le sens de marche qui dit lequel est le bon.
      if (cap !== null && ecartCap(capVers(a, b), cap) > 100) score += 40;
      // À égalité, on préfère avancer que reculer, et rester près de là où l'on était que sauter loin devant.
      if (d < this.d) score += (this.d - d) * 0.5;
      else score += (d - this.d) * 0.05;
      if (!meilleure || score < meilleure.score) meilleure = { d, ecart, score };
    }
    return meilleure;
  }

  /** À appeler à chaque position. t est l'heure en millisecondes. */
  maj(pos: { lat: number; lon: number; cap: number | null; vitesse: number | null }, t: number): EtatGuidage {
    const R = REGLAGES_GUIDAGE;
    const P = this.parcours;
    if (pos.vitesse !== null && pos.vitesse >= 2 && pos.cap !== null) this.cap = pos.cap;
    const cap = this.cap;
    let ecart = Infinity;
    let retour: EtatGuidage['retour'] = null;
    let sur = false;

    if (P.points.length >= 2 && !this.termine) {
      const proche = this.commence
        ? this.chercher(pos, cap, this.d - R.rechercheArriere, this.d + R.rechercheAvant)
        : this.chercher(pos, cap, 0, R.zoneDepart);
      if (proche && proche.ecart <= R.ecartMax) {
        sur = true;
        ecart = proche.ecart;
        // Parti dans les 300 premiers mètres : le tout début compte comme fait.
        if (!this.commence) this.faits = ajouter(this.faits, 0, proche.d);
        this.d = proche.d;
        this.commence = true;
        this.candidat = null;
      } else {
        // Peut-être a-t-il coupé et rejoint le parcours plus loin.
        const loin = this.commence ? this.chercher(pos, cap, this.d + R.rechercheAvant, P.longueur) : null;
        // Il faut être sur la ligne et dans le bon sens : passer près d'une rue à faire plus tard ne compte pas.
        if (loin && loin.ecart <= R.ecartReprise && loin.score - (loin.d - this.d) * 0.05 <= R.ecartReprise) {
          sur = true;
          ecart = loin.ecart;
          this.saute += loin.d - this.d;
          // Ce qui a été sauté reste à faire, s'il y avait du travail dedans : la tournée n'est plus dans l'ordre.
          this.d = loin.d;
          this.candidat = null;
        } else {
          // Ou bien il fait la tournée dans le désordre : il roule sur un morceau qui n'est pas la suite normale
          // (laissé derrière, ou un départ en plein milieu). On attend d'en être sûr : plusieurs positions de suite.
          const ici = this.chercherAilleurs(pos, cap);
          if (ici === null) this.candidat = null;
          else if (this.candidat && ici >= this.candidat.d - 5 && ici - this.candidat.d <= 80) this.candidat = { d: ici, n: this.candidat.n + 1 };
          else this.candidat = { d: ici, n: 1 };
          if (this.candidat && this.candidat.n >= R.confirmations) {
            sur = true;
            ecart = 0;
            this.d = this.candidat.d;
            this.commence = true;
            this.desordre = true;
            // On repart de là : ce qui sépare cet endroit du précédent n'a pas été fait.
            this.dernierSur = null;
            this.candidat = null;
          }
        }
      }
      if (sur) {
        // Ce qui vient d'être roulé est fait. Retrouvé un peu plus loin après un décrochage du GPS : fait aussi.
        // Mais s'il s'est vraiment éloigné de la ligne entre-temps, il a pris une autre rue : ce bout-là reste à faire.
        const avant = this.dernierSur;
        if (avant && this.d >= avant.d && this.d - avant.d <= R.decrochage && t - avant.t <= R.decrochageMs && this.ecartHors <= R.decrochageEcart) this.faits = ajouter(this.faits, avant.d, this.d);
        this.dernierSur = { d: this.d, t };
        this.ecartHors = 0;
        // Du travail laissé derrière : la tournée n'est plus faite dans l'ordre.
        if (!this.desordre && soustraire(this.aFaire, ajouter(this.faits, this.d, P.longueur)).length > 0) this.desordre = true;
      }
      if (!sur) {
        // Où revenir : au départ si le parcours n'est pas commencé, sinon au plus près de ce qui reste.
        const cible = this.commence ? this.chercher(pos, null, this.d - R.rechercheArriere, P.longueur) : null;
        const point = cible ? positionA(P.points, cible.d) : P.points[0];
        const kx = M_PAR_DEG * Math.cos((pos.lat * Math.PI) / 180);
        const distance = Math.hypot((point.lon - pos.lon) * kx, (point.lat - pos.lat) * M_PAR_DEG);
        ecart = cible ? cible.ecart : distance;
        this.ecartHors = Math.max(this.ecartHors, ecart);
        retour = { cap: capVers(pos, point), distance, point: { lat: point.lat, lon: point.lon, d: point.d } };
      }
    }

    if (sur) this.horsDepuis = null;
    else if (this.horsDepuis === null) this.horsDepuis = t;

    // Ce qui reste à faire, et s'il faut aller le chercher ailleurs que devant soi.
    const resteAFaire = soustraire(this.aFaire, this.faits);
    let ailleurs = false;
    let suite: EtatGuidage['suite'] = null;
    let suivreLeFil = true;
    if (this.commence && !this.termine) {
      // Le prochain travail en suivant le parcours d'ici, et ce qu'il faudrait re-rouler de déjà fait pour y arriver.
      const devant = resteAFaire.find((w) => w[1] > this.d + 5);
      const dejaFait = devant ? longueurCouverte(this.faits, this.d + 5, Math.max(this.d + 5, devant[0])) : 0;
      // Plus de travail devant : on finit le parcours s'il n'a pas encore été roulé (le retour au dépôt, par exemple).
      const devantSoi = P.longueur - this.d - 5;
      const finFraiche = !devant && P.longueur - this.d > R.arrivee && longueurCouverte(this.faits, this.d + 5, P.longueur) < devantSoi / 2;
      suivreLeFil = devant ? dejaFait <= R.dejaFaitMax : finFraiche;
      if (resteAFaire.length === 0 && !suivreLeFil) this.termine = true;
      else if (!suivreLeFil) {
        // Le morceau à faire le plus proche. On garde celui déjà choisi tant qu'un autre n'est pas nettement plus près.
        const kx = M_PAR_DEG * Math.cos((pos.lat * Math.PI) / 180);
        const loinDe = (d: number) => {
          const q = positionA(P.points, d);
          return Math.hypot((q.lon - pos.lon) * kx, (q.lat - pos.lat) * M_PAR_DEG);
        };
        let choisi = resteAFaire[0][0];
        for (const w of resteAFaire) if (loinDe(w[0]) < loinDe(choisi)) choisi = w[0];
        const garde = this.cibleSuite !== null ? resteAFaire.find((w) => Math.abs(w[0] - (this.cibleSuite as number)) < 1) : undefined;
        if (garde && loinDe(garde[0]) <= loinDe(choisi) + 150) choisi = garde[0];
        this.cibleSuite = choisi;
        const q = positionA(P.points, choisi);
        suite = { lat: q.lat, lon: q.lon, d: q.d };
        ailleurs = sur;
      }
    }
    if (suivreLeFil) this.cibleSuite = null;
    if (this.commence && P.longueur - this.d <= R.arrivee && resteAFaire.length === 0) this.termine = true;
    const couvert = longueurCouverte(this.faits, 0, P.longueur);
    const avance = this.desordre ? couvert : this.d;

    const horsParcours = this.commence && !sur && !this.termine && t - (this.horsDepuis ?? t) >= R.delaiHorsMs;
    const aVenir = P.manoeuvres.filter((m) => m.d > this.d + 5);
    const prochaine = aVenir[0] ? { manoeuvre: aVenir[0], distance: aVenir[0].d - this.d } : null;
    const suivante = aVenir[1] && aVenir[1].d - aVenir[0].d <= R.enchainement ? { manoeuvre: aVenir[1], distance: aVenir[1].d - aVenir[0].d } : null;

    return {
      d: this.d,
      ecart,
      avantDepart: !this.commence,
      horsParcours,
      retour: this.termine ? null : retour,
      reprise: (() => {
        // Là où il a quitté le parcours : c'est là qu'on le ramène, sauf si la suite du travail est ailleurs.
        if (sur || this.termine || !this.commence || !suivreLeFil) return null;
        const q = positionA(P.points, this.d);
        return { lat: q.lat, lon: q.lon, d: q.d };
      })(),
      ailleurs: ailleurs && !this.termine,
      suite: this.termine ? null : suite,
      avance,
      prochaine: this.termine ? null : prochaine,
      suivante: this.termine ? null : suivante,
      reste: Math.max(0, P.longueur - avance),
      resteS: Math.max(0, this.desordre ? P.dureeS * (1 - avance / Math.max(1, P.longueur)) : P.dureeS - positionA(P.points, this.d).t),
      arretsRestants: this.desordre ? P.arrets.filter((a) => !contient(this.faits, a.d - 5)).length : P.arrets.filter((a) => a.d > this.d + 5).length,
      marque: (() => {
        if (!sur || this.termine) return null;
        const m = P.marques.find((x) => x.d > this.d - 15 && x.d - this.d <= R.rappelMarque);
        return m ? { texte: m.texte, distance: Math.max(0, m.d - this.d), d: m.d } : null;
      })(),
      bac: (() => {
        if (!sur || this.termine) return null;
        const b = P.bacs.find((x) => x.d > this.d - 8 && x.d - this.d <= R.rappelBac);
        return b ? { cote: b.cote, distance: Math.max(0, b.d - this.d) } : null;
      })(),
      bacsRestants: this.desordre ? P.bacs.filter((b) => !contient(this.faits, b.d - 5)).length : P.bacs.filter((b) => b.d > this.d + 5).length,
      saute: Math.round(this.saute),
      termine: this.termine,
    };
  }
}
