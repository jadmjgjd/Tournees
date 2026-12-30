import { describe, expect, it } from 'vitest';
import { creerGlisse, ecartSigne } from '../src/carte/glisse';

const M = 111195;
const LAT = 45.1885;
const LON = 5.7245;
/** Un point à y mètres au nord du repère. */
const nord = (y: number, cap: number | null = 0) => ({ lon: LON, lat: LAT + y / M, cap });
const metres = (lat: number) => (lat - LAT) * M;

describe('ecartSigne', () => {
  it('prend le plus court chemin', () => {
    expect(ecartSigne(10, 350)).toBe(20);
    expect(ecartSigne(350, 10)).toBe(-20);
    expect(ecartSigne(90, 0)).toBe(90);
    expect(ecartSigne(0, 0)).toBe(0);
    expect(Math.abs(ecartSigne(180, 0))).toBe(180);
  });
});

describe('glissement du camion', () => {
  it('ne dit rien tant qu\'aucune position n\'est connue', () => {
    expect(creerGlisse().a(0)).toBeNull();
  });

  it('se pose d\'un coup sur la première position', () => {
    const g = creerGlisse();
    g.vers(nord(0, 90), 1000, 0);
    expect(g.a(1000)).toMatchObject({ lon: LON, lat: LAT, cap: 90, u: 1 });
  });

  it('glisse d\'une position à la suivante, sans jamais la dépasser', () => {
    const g = creerGlisse();
    g.vers(nord(0), 0, 0);
    g.vers(nord(8), 1000, 1000);
    expect(metres(g.a(1000)!.lat)).toBeCloseTo(0, 5);
    expect(metres(g.a(1250)!.lat)).toBeCloseTo(2, 5);
    expect(metres(g.a(1500)!.lat)).toBeCloseTo(4, 5);
    expect(metres(g.a(2000)!.lat)).toBeCloseTo(8, 5);
    // Le GPS tarde : la flèche attend sur place, elle n'invente pas la suite.
    expect(metres(g.a(5000)!.lat)).toBeCloseTo(8, 5);
    expect(g.a(5000)!.u).toBe(1);
  });

  it('avance sans à-coup et sans reculer sur une suite de positions', () => {
    const g = creerGlisse();
    g.vers(nord(0), 0, 0);
    let dernier = -1;
    let plusGrandPas = 0;
    for (let s = 1; s <= 10; s++) {
      g.vers(nord(s * 8), s * 1000, 1000);
      for (let i = 0; i < 30; i++) {
        const y = metres(g.a(s * 1000 + i * 33)!.lat);
        expect(y).toBeGreaterThanOrEqual(dernier - 1e-6);
        if (dernier >= 0) plusGrandPas = Math.max(plusGrandPas, y - dernier);
        dernier = y;
      }
    }
    // À 8 m/s et 30 images par seconde, la flèche avance de 27 cm par image : jamais d'un mètre d'un coup.
    expect(plusGrandPas).toBeLessThan(0.5);
    expect(dernier).toBeGreaterThan(70);
  });

  it('repart de là où elle est si la position suivante arrive en avance', () => {
    const g = creerGlisse();
    g.vers(nord(0), 0, 0);
    g.vers(nord(10), 1000, 1000);
    // Nouvelle position à mi-course : la flèche est à 5 m, elle repart de là.
    g.vers(nord(20), 1500, 500);
    expect(metres(g.a(1500)!.lat)).toBeCloseTo(5, 5);
    expect(metres(g.a(2000)!.lat)).toBeCloseTo(20, 5);
  });

  it('tourne par le plus court chemin', () => {
    const g = creerGlisse();
    g.vers(nord(0, 350), 0, 0);
    g.vers(nord(5, 10), 1000, 1000);
    expect(g.a(1500)!.cap).toBeCloseTo(0, 5);
    expect(g.a(2000)!.cap).toBeCloseTo(10, 5);
  });

  it('à l\'arrêt, garde son orientation', () => {
    const g = creerGlisse();
    g.vers(nord(0, 135), 0, 0);
    g.vers(nord(0, null), 1000, 1000);
    g.vers(nord(0, null), 2000, 1000);
    expect(g.a(2500)!.cap).toBeCloseTo(135, 5);
  });

  it('saute au lieu de traverser la carte après un trou du GPS', () => {
    const g = creerGlisse();
    g.vers(nord(0), 0, 0);
    g.vers(nord(400), 60000, 60000);
    expect(metres(g.a(60000)!.lat)).toBeCloseTo(400, 3);
  });

  it('borne la durée d\'un glissement', () => {
    const g = creerGlisse();
    g.vers(nord(0), 0, 0);
    g.vers(nord(10), 10000, 10000);
    // Dix secondes sans position : la flèche rattrape en une seconde et demie, pas en dix.
    expect(metres(g.a(11500)!.lat)).toBeCloseTo(10, 5);
  });

  it('s\'oublie quand on cache le camion', () => {
    const g = creerGlisse();
    g.vers(nord(0), 0, 0);
    g.oublier();
    expect(g.a(10)).toBeNull();
  });
});
