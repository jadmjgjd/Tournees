// La liaison : le chemin, par les vraies rues, qui mène au départ de la tournée ou qui y ramène quand on en est
// sorti. Elle est guidée comme la tournée elle-même (virages, noms de rue), et recalculée si on s'en écarte.
// Code pur, sans navigateur : testé automatiquement.

import type { Itineraire, Reseau } from '../carte/routes';
import { distance, type ChangementRue, type PointTrace } from '../trace/trace';
import { Guidage, type EtatGuidage } from './guidage';
import { construireParcours, type Parcours } from './parcours';

export const REGLAGES_LIAISON = {
  /** Pas plus d'un calcul de chemin toutes les 3 secondes… */
  attente: 3000,
  /** …et après un échec (pas de rue près du camion, pas de chemin), on attend 10 secondes avant de réessayer. */
  attenteEchec: 10000,
  /** Si l'endroit où rejoindre la tournée a bougé de plus que ça (m), le chemin est refait. */
  cibleDeplacee: 60,
  /** Un chemin plus court que ça (m) ne vaut pas une consigne : la tournée est juste là. */
  longueurMin: 30,
  /** On cherche la rue du camion jusqu'à cette distance (m) : il peut être sur un parking. */
  rayon: 80,
  /** Sur la ligne de liaison, un point au moins tous les tant de mètres. */
  pas: 12,
} as const;

/** Fait d'un itinéraire un parcours que le guidage sait suivre : ligne, virages, noms des rues. */
export function parcoursDItineraire(it: Itineraire): Parcours {
  const R = REGLAGES_LIAISON;
  const trace: PointTrace[] = [];
  const rues: ChangementRue[] = [];
  // Le temps avance avec la distance, à l'allure moyenne de l'itinéraire : il ne sert qu'à dater les noms de rue.
  const allure = it.longueur > 0 && it.dureeS > 0 ? it.dureeS / it.longueur : 0.12;
  const instant = (d: number) => Math.round(d * allure * 1000);
  let d = 0;
  for (let k = 0; k < it.points.length; k++) {
    const p = { lon: it.points[k][0], lat: it.points[k][1] };
    if (k > 0) {
      const q = { lon: it.points[k - 1][0], lat: it.points[k - 1][1] };
      const pas = distance(q, p);
      const n = Math.ceil(pas / R.pas);
      for (let j = 1; j < n; j++) trace.push({ t: instant(d + (pas * j) / n), lat: q.lat + ((p.lat - q.lat) * j) / n, lon: q.lon + ((p.lon - q.lon) * j) / n, p: 5, v: null, c: null });
      d += pas;
    }
    trace.push({ t: instant(d), lat: p.lat, lon: p.lon, p: 5, v: null, c: null });
  }
  for (const r of it.rues) rues.push({ t: instant(r.d), nom: r.nom });
  return construireParcours(trace, [], rues, []);
}

export interface Liaison {
  parcours: Parcours;
  ligne: [number, number][];
  guidage: Guidage;
  /** L'endroit de la tournée où la liaison arrive : sa position, et sa distance depuis le début de la tournée. */
  cible: { lat: number; lon: number; d: number };
  /** Vrai si la tournée n'est pas encore commencée : la liaison mène à son départ. */
  versDepart: boolean;
  /** Où en est le camion sur la liaison. */
  etat: EtatGuidage;
}

/** Tient la liaison à jour au fil des positions : la calcule, la suit, la refait quand il le faut. */
export class SuiviLiaison {
  liaison: Liaison | null = null;
  private dernierCalcul = -Infinity;
  private echec = false;
  /** Nombre de chemins calculés depuis le début : sert aux essais et au résultat technique. */
  calculs = 0;

  /**
   * À appeler à chaque position tant que le camion n'est pas sur la tournée.
   * `cible` : l'endroit de la tournée à rejoindre. Rend la liaison à suivre, ou null s'il n'y en a pas.
   */
  maj(reseau: Reseau, pos: { lat: number; lon: number; cap: number | null; vitesse: number | null }, cible: { lat: number; lon: number; d: number }, versDepart: boolean, t: number): Liaison | null {
    const R = REGLAGES_LIAISON;
    const L = this.liaison;
    let refaire = L === null;
    if (L) {
      if (L.versDepart !== versDepart || distance(L.cible, cible) > R.cibleDeplacee) refaire = true;
      else {
        L.etat = L.guidage.maj(pos, t);
        // Sorti de la liaison, ou arrivé au bout sans être sur la tournée : il en faut une autre.
        if (L.etat.horsParcours || L.etat.termine) refaire = true;
      }
    }
    if (refaire && t - this.dernierCalcul >= (this.echec ? R.attenteEchec : R.attente)) {
      this.dernierCalcul = t;
      this.calculs += 1;
      // Le sens de marche ne compte que si le camion roule : à l'arrêt, le GPS dit n'importe quoi.
      const cap = pos.vitesse !== null && pos.vitesse >= 2 ? pos.cap : null;
      const chemin = reseau.chemin(pos, cible, cap, R.rayon);
      if (chemin && chemin.longueur >= R.longueurMin) {
        const parcours = parcoursDItineraire(chemin);
        const guidage = new Guidage(parcours);
        this.liaison = { parcours, ligne: parcours.points.map((p) => [p.lon, p.lat] as [number, number]), guidage, cible, versDepart, etat: guidage.maj(pos, t) };
        this.echec = false;
      } else {
        this.liaison = null;
        this.echec = true;
      }
    }
    return this.liaison;
  }

  /** De retour sur la tournée : plus besoin de liaison. */
  oublier(): void {
    this.liaison = null;
    this.echec = false;
    this.dernierCalcul = -Infinity;
  }
}
