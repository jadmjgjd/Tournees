import { describe, expect, it } from 'vitest';
import { SuiviRue, choisirRue, genreDeRoute, type RueTrouvee, type Troncon } from '../src/carte/rue';

const LAT = 45.18;
const LON = 5.72;
const M = 111195;
const KX = M * Math.cos((LAT * Math.PI) / 180);
/** Un point à x mètres à l'est et y mètres au nord du repère. */
const pt = (x: number, y: number): [number, number] => [LON + x / KX, LAT + y / M];
const rue = (nom: string | null, a: [number, number], b: [number, number], genre = 'rue'): Troncon => ({ nom, genre, sensUnique: false, coords: [a, b] });
const ici = (x: number, y: number) => ({ lon: pt(x, y)[0], lat: pt(x, y)[1] });

describe('choisirRue', () => {
  const estOuest = rue('Cours Berriat', pt(-200, 0), pt(200, 0));
  const nordSud = rue('Rue Thiers', pt(0, -200), pt(0, 200));
  const contreAllee = rue('Contre-allée', pt(-200, 12), pt(200, 12), 'voie de service');

  it('prend la rue la plus proche', () => {
    expect(choisirRue([estOuest, contreAllee], ici(50, 2), null)?.nom).toBe('Cours Berriat');
    expect(choisirRue([estOuest, contreAllee], ici(50, 10), null)?.nom).toBe('Contre-allée');
  });

  it('au carrefour, prend la rue qui va dans le sens de la marche', () => {
    // À 2 m du croisement, un peu plus près de la rue nord-sud, mais le camion roule vers l'est.
    expect(choisirRue([estOuest, nordSud], ici(1, 2), 90)?.nom).toBe('Cours Berriat');
    expect(choisirRue([estOuest, nordSud], ici(1, 2), 270)?.nom).toBe('Cours Berriat');
    expect(choisirRue([estOuest, nordSud], ici(2, 1), 0)?.nom).toBe('Rue Thiers');
    expect(choisirRue([estOuest, nordSud], ici(2, 1), 180)?.nom).toBe('Rue Thiers');
  });

  it('entre deux rues collées, le sens ne départage pas : la plus proche gagne', () => {
    expect(choisirRue([estOuest, contreAllee], ici(0, 4), 90)?.nom).toBe('Cours Berriat');
    expect(choisirRue([estOuest, contreAllee], ici(0, 9), 90)?.nom).toBe('Contre-allée');
  });

  it('ne trouve rien si aucune rue n\'est assez près', () => {
    expect(choisirRue([estOuest], ici(0, 60), null)).toBeNull();
    expect(choisirRue([], ici(0, 0), null)).toBeNull();
  });

  it('mesure la distance à la rue', () => {
    expect(choisirRue([estOuest], ici(30, 7), null)?.distance).toBeCloseTo(7, 0);
    // Au-delà du bout de la rue, c'est la distance au bout qui compte.
    expect(choisirRue([estOuest], ici(210, 0), null)?.distance).toBeCloseTo(10, 0);
  });
});

describe('genreDeRoute', () => {
  it('traduit les types de la carte', () => {
    expect(genreDeRoute('minor_road', 'residential')).toBe('rue');
    expect(genreDeRoute('minor_road', 'service')).toBe('voie de service');
    expect(genreDeRoute('major_road', 'primary')).toBe('route principale');
    expect(genreDeRoute('highway', 'motorway')).toBe('voie rapide');
    expect(genreDeRoute('path', undefined)).toBe('chemin');
    expect(genreDeRoute(undefined, undefined)).toBe('');
  });
});

describe('SuiviRue', () => {
  const r = (nom: string): RueTrouvee => ({ nom, genre: 'rue', sensUnique: false, distance: 3 });

  it('affiche tout de suite la première rue', () => {
    expect(new SuiviRue().maj(r('A'))?.nom).toBe('A');
  });

  it('ne change de rue qu\'après deux positions d\'accord', () => {
    const s = new SuiviRue();
    s.maj(r('A'));
    expect(s.maj(r('B'))?.nom).toBe('A');
    expect(s.maj(r('B'))?.nom).toBe('B');
  });

  it('un nom qui passe une seule fois est ignoré', () => {
    const s = new SuiviRue();
    s.maj(r('A'));
    s.maj(r('B'));
    expect(s.maj(r('A'))?.nom).toBe('A');
    expect(s.maj(r('B'))?.nom).toBe('A');
  });

  it('garde le nom pendant un court trou, puis l\'efface', () => {
    const s = new SuiviRue();
    s.maj(r('A'));
    expect(s.maj(null)?.nom).toBe('A');
    expect(s.maj(null)?.nom).toBe('A');
    expect(s.maj(null)?.nom).toBe('A');
    expect(s.maj(null)).toBeNull();
  });
});
