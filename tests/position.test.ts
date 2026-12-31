import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PositionNavigateur, SILENCE_MAX_MS, type Milieu, type Position } from '../src/services/position';

/** Un faux GPS de navigateur : on voit combien de suivis ont été ouverts, et on lui fait donner des positions. */
function fauxMilieu() {
  let prochain = 1;
  const ouverts = new Map<number, PositionCallback>();
  let visible = true;
  let surVisibilite: () => void = () => {};
  const milieu: Milieu = {
    geolocalisation: {
      watchPosition: (succes) => {
        ouverts.set(prochain, succes);
        return prochain++;
      },
      clearWatch: (id) => void ouverts.delete(id),
    },
    visible: () => visible,
    surVisibilite: (rappel) => (surVisibilite = rappel),
  };
  return {
    milieu,
    ouverts,
    /** Nombre de suivis ouverts depuis le début. */
    demandes: () => prochain - 1,
    donner: (lat: number) => {
      const coords = { latitude: lat, longitude: 5.72, accuracy: 5, heading: null, speed: null, altitude: null, altitudeAccuracy: null };
      for (const rappel of ouverts.values()) rappel({ coords, timestamp: Date.now() } as unknown as GeolocationPosition);
    },
    montrer: (v: boolean) => {
      visible = v;
      surVisibilite();
    },
  };
}

describe('GPS du navigateur', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('transmet les positions tant qu\'elles arrivent, sans relancer le suivi', () => {
    const f = fauxMilieu();
    const service = new PositionNavigateur(f.milieu);
    const recues: Position[] = [];
    service.demarrer((p) => recues.push(p), () => {});
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(1000);
      f.donner(45.18 + i * 1e-5);
    }
    expect(recues).toHaveLength(60);
    expect(f.demandes()).toBe(1);
    expect(service.relances).toBe(0);
  });

  it('relance le suivi quand il reste muet, et un seul suivi reste ouvert', () => {
    const f = fauxMilieu();
    const service = new PositionNavigateur(f.milieu);
    const recues: Position[] = [];
    service.demarrer((p) => recues.push(p), () => {});
    f.donner(45.18);
    vi.advanceTimersByTime(SILENCE_MAX_MS + 6000);
    expect(service.relances).toBe(1);
    expect(f.ouverts.size).toBe(1);
    // Le nouveau suivi livre bien ses positions.
    f.donner(45.19);
    expect(recues).toHaveLength(2);
    // Et un GPS qui reste muet est relancé de nouveau, pas plus souvent que le délai.
    vi.advanceTimersByTime(3 * SILENCE_MAX_MS + 6000);
    expect(service.relances).toBeGreaterThanOrEqual(3);
    expect(service.relances).toBeLessThanOrEqual(4);
    expect(f.ouverts.size).toBe(1);
  });

  it('ne relance pas en arrière-plan, mais relance dès le retour à l\'écran', () => {
    const f = fauxMilieu();
    const service = new PositionNavigateur(f.milieu);
    const recues: Position[] = [];
    service.demarrer((p) => recues.push(p), () => {});
    f.montrer(false);
    vi.advanceTimersByTime(10 * 60 * 1000);
    expect(service.relances).toBe(0);
    f.montrer(true);
    expect(service.relances).toBe(1);
    expect(f.ouverts.size).toBe(1);
    f.donner(45.2);
    expect(recues).toHaveLength(1);
  });

  it('une fois arrêté, plus rien ne tourne', () => {
    const f = fauxMilieu();
    const service = new PositionNavigateur(f.milieu);
    service.demarrer(() => {}, () => {});
    service.arreter();
    expect(f.ouverts.size).toBe(0);
    f.montrer(true);
    vi.advanceTimersByTime(5 * 60 * 1000);
    expect(f.demandes()).toBe(1);
  });

  it('sans GPS dans le navigateur, le dit tout de suite', () => {
    const f = fauxMilieu();
    const service = new PositionNavigateur({ ...f.milieu, geolocalisation: null });
    const erreurs: string[] = [];
    service.demarrer(() => {}, (e) => erreurs.push(e));
    expect(erreurs).toEqual(['absent']);
  });
});
