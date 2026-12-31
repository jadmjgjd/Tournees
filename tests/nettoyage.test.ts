import { describe, expect, it } from 'vitest';
import { nettoyer } from '../src/trace/nettoyage';
import { construireParcours } from '../src/guidage/parcours';
import { distance, type Arret, type PointTrace } from '../src/trace/trace';

const T0 = new Date(2026, 11, 31, 5, 0, 0).getTime();
const DEPART = { lat: 45.1885, lon: 5.7245 };
const M = 111195;
const kx = M * Math.cos((DEPART.lat * Math.PI) / 180);
const point = (s: number, est: number, nord: number, v: number | null = 8): PointTrace => ({
  t: T0 + s * 1000,
  lat: DEPART.lat + nord / M,
  lon: DEPART.lon + est / kx,
  p: 5,
  v,
  c: 90,
});
const nord = (p: PointTrace) => (p.lat - DEPART.lat) * M;

describe('nettoyage d\'une trace déjà enregistrée', () => {
  it('retire un saut du GPS et laisse le reste intact', () => {
    const trace = [...Array(21).keys()].map((i) => (i === 10 ? point(i, 80, 75) : point(i, i * 8, 0)));
    const propre = nettoyer(trace);
    expect(propre).toHaveLength(20);
    expect(Math.max(...propre.map(nord))).toBeLessThan(1);
  });

  it('retire un saut de trois positions', () => {
    const trace = [...Array(21).keys()].map((i) => (i >= 10 && i <= 12 ? point(i, i * 8, 80 + i) : point(i, i * 8, 0)));
    expect(nettoyer(trace)).toHaveLength(18);
  });

  it('garde une impasse faite à vitesse normale : ce n\'est pas un saut', () => {
    // 80 m vers l'est, 48 m vers le nord dans l'impasse, demi-tour, retour, puis on continue vers l'est.
    const trace: PointTrace[] = [];
    let s = 0;
    for (let x = 0; x <= 80; x += 8) trace.push(point(s++, x, 0));
    for (let y = 6; y <= 48; y += 6) trace.push(point(s++, 80, y, 6));
    for (let y = 42; y >= 0; y -= 6) trace.push(point(s++, 80, y, 6));
    for (let x = 88; x <= 160; x += 8) trace.push(point(s++, x, 0));
    const propre = nettoyer(trace);
    expect(propre).toHaveLength(trace.length);
    expect(Math.max(...propre.map(nord))).toBeGreaterThan(47);
  });

  it('garde une trace qui reprend ailleurs après un silence du GPS (un tunnel)', () => {
    const trace = [point(0, 0, 0), point(1, 8, 0), point(2, 16, 0), point(40, 320, 60), point(41, 328, 60), point(42, 336, 60)];
    expect(nettoyer(trace)).toHaveLength(6);
  });

  it('pendant un arrêt, ramène tous les points au même endroit', () => {
    const trace: PointTrace[] = [];
    for (let i = 0; i <= 10; i++) trace.push(point(i, i * 8, 0));
    // Trente secondes d'arrêt avec un GPS qui tremble de plusieurs mètres.
    for (let i = 11; i <= 40; i++) trace.push(point(i, 80 + 5 * Math.sin(i * 1.3), 5 * Math.cos(i * 0.9), 0));
    for (let i = 41; i <= 50; i++) trace.push(point(i, 80 + (i - 40) * 8, 0));
    const arret: Arret = { debut: T0 + 11000, fin: T0 + 40000, lat: DEPART.lat, lon: DEPART.lon + 80 / kx };
    const propre = nettoyer(trace, [arret]);
    expect(propre).toHaveLength(trace.length);
    for (const p of propre.filter((q) => q.t >= arret.debut && q.t <= arret.fin)) expect(distance(p, arret)).toBeLessThan(0.1);
    // Le parcours de guidage ne compte donc pas le tremblement : 160 m, pas 300.
    const parcours = construireParcours(trace, [arret]);
    expect(parcours.longueur).toBeGreaterThan(155);
    expect(parcours.longueur).toBeLessThan(166);
  });

  it('une trace vide ou d\'un seul point passe sans erreur', () => {
    expect(nettoyer([])).toEqual([]);
    expect(nettoyer([point(0, 0, 0)])).toHaveLength(1);
  });
});
