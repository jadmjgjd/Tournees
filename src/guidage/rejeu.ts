// Rejoue une trace enregistrée comme si le camion la refaisait, en accéléré.
// Sert à essayer le guidage sans rouler, et aux vérifications automatiques.

import type { ErreurPosition, Position, ServicePosition } from '../services/position';
import { capVers, type PointTrace } from '../trace/trace';

export class PositionRejouee implements ServicePosition {
  private minuterie: number | null = null;

  /**
   * @param facteur combien de fois plus vite que la réalité
   * @param pasMs   intervalle entre deux positions émises, en temps réel
   */
  constructor(
    private readonly points: PointTrace[],
    private readonly facteur: number,
    private readonly pasMs = 500,
  ) {}

  disponible(): boolean {
    return this.points.length >= 2;
  }

  demarrer(surPosition: (p: Position) => void, surErreur: (e: ErreurPosition) => void): void {
    this.arreter();
    if (!this.disponible()) {
      surErreur('indisponible');
      return;
    }
    const pts = this.points;
    const debut = pts[0].t;
    const fin = pts[pts.length - 1].t;
    let t = debut;
    let i = 0;
    let cap: number | null = null;
    const emettre = () => {
      while (i + 2 < pts.length && pts[i + 1].t <= t) i += 1;
      const a = pts[i];
      const b = pts[i + 1];
      const u = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 1;
      const vitesse = b.v ?? a.v ?? 0;
      if (vitesse >= 1 && (a.lat !== b.lat || a.lon !== b.lon)) cap = capVers(a, b);
      surPosition({
        lat: a.lat + (b.lat - a.lat) * u,
        lon: a.lon + (b.lon - a.lon) * u,
        precision: 5,
        cap,
        vitesse,
        horodatage: Date.now(),
      });
      if (t >= fin) {
        this.arreter();
        return;
      }
      t = Math.min(fin, t + this.pasMs * this.facteur);
    };
    emettre();
    this.minuterie = window.setInterval(emettre, this.pasMs);
  }

  arreter(): void {
    if (this.minuterie !== null) window.clearInterval(this.minuterie);
    this.minuterie = null;
  }
}
