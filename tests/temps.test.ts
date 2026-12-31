import { describe, expect, it } from 'vitest';
import { construireParcours, type Parcours } from '../src/guidage/parcours';
import { SuiviTemps, dureeHabituelle, retardLisible, tempsLisible } from '../src/guidage/temps';
import type { PointTrace } from '../src/trace/trace';

const T0 = new Date(2026, 11, 31, 5, 0, 0).getTime();
const H = 3600;

describe('durée habituelle d\'une tournée', () => {
  it('une seule fois : c\'est elle', () => {
    expect(dureeHabituelle([5 * H])).toEqual({ moyenneS: 5 * H, retenues: 1, ecartees: 0 });
  });
  it('deux fois : la moyenne des deux, on ne sait pas laquelle est l\'exception', () => {
    expect(dureeHabituelle([5 * H, 7 * H]).moyenneS).toBe(6 * H);
  });
  it('une fois très longue (une panne) n\'entre pas dans la moyenne', () => {
    const r = dureeHabituelle([5 * H, 5.2 * H, 4.9 * H, 9 * H, 5.1 * H]);
    expect(r.ecartees).toBe(1);
    expect(r.retenues).toBe(4);
    expect(r.moyenneS).toBeCloseTo(5.05 * H, 0);
  });
  it('une fois très courte (tournée coupée) non plus', () => {
    const r = dureeHabituelle([5 * H, 5.4 * H, 2 * H, 5.2 * H]);
    expect(r.ecartees).toBe(1);
    expect(r.moyenneS).toBeCloseTo(5.2 * H, 0);
  });
  it('des durées qui varient normalement comptent toutes', () => {
    expect(dureeHabituelle([5 * H, 5.5 * H, 4.6 * H, 5.9 * H]).ecartees).toBe(0);
  });
  it('rien, ou des valeurs absurdes : zéro, sans erreur', () => {
    expect(dureeHabituelle([]).moyenneS).toBe(0);
    expect(dureeHabituelle([0, -5, Number.NaN]).moyenneS).toBe(0);
  });
});

/** Une tournée toute droite de 1 000 s et 6 km : 6 m/s, un point par seconde. */
function tournee(): Parcours {
  const points: PointTrace[] = [];
  for (let s = 0; s <= 1000; s++) points.push({ t: T0 + s * 1000, lat: 45.1885, lon: 5.7245 + (s * 6) / 78360, p: 5, v: 6, c: 90 });
  return construireParcours(points);
}

describe('suivi du temps pendant une tournée', () => {
  it('avant de partir : le temps habituel en entier, pas de retard', () => {
    const p = tournee();
    const s = new SuiviTemps(p, 1000);
    expect(s.maj(T0, { d: 0, avantDepart: true, termine: false })).toEqual({ passeS: 0, resteS: 1000, retardS: null });
  });

  it('à l\'allure habituelle : pas de retard, le reste descend', () => {
    const p = tournee();
    const s = new SuiviTemps(p, 1000);
    s.maj(T0, { d: 0, avantDepart: false, termine: false });
    const t = s.maj(T0 + 400_000, { d: p.longueur * 0.4, avantDepart: false, termine: false });
    expect(t.passeS).toBe(400);
    expect(t.resteS).toBeCloseTo(600, 0);
    expect(t.retardS).toBeCloseTo(0, 0);
  });

  it('plus lent que d\'habitude : le retard s\'affiche, le reste ne change pas', () => {
    const p = tournee();
    const s = new SuiviTemps(p, 1000);
    s.maj(T0, { d: 0, avantDepart: false, termine: false });
    const t = s.maj(T0 + 700_000, { d: p.longueur * 0.4, avantDepart: false, termine: false });
    expect(t.retardS).toBeCloseTo(300, 0);
    expect(t.resteS).toBeCloseTo(600, 0);
    expect(retardLisible(t.retardS)).toEqual(['Retard', '5 min']);
  });

  it('plus rapide : de l\'avance', () => {
    const p = tournee();
    const s = new SuiviTemps(p, 1000);
    s.maj(T0, { d: 0, avantDepart: false, termine: false });
    const t = s.maj(T0 + 200_000, { d: p.longueur * 0.5, avantDepart: false, termine: false });
    expect(retardLisible(t.retardS)).toEqual(['Avance', '5 min']);
  });

  it('la durée habituelle étire l\'allure de la trace : enregistrée en 1 000 s, faite d\'habitude en 1 200 s', () => {
    const p = tournee();
    const s = new SuiviTemps(p, 1200);
    expect(s.maj(T0, { d: 0, avantDepart: true, termine: false }).resteS).toBeCloseTo(1200, 0);
    s.maj(T0, { d: 0, avantDepart: false, termine: false });
    const t = s.maj(T0 + 600_000, { d: p.longueur * 0.5, avantDepart: false, termine: false });
    expect(t.retardS).toBeCloseTo(0, 0);
    expect(t.resteS).toBeCloseTo(600, 0);
  });

  it('tournée prise en route : le retard se compte depuis l\'endroit où on l\'a prise', () => {
    const p = tournee();
    const s = new SuiviTemps(p, 1000);
    s.maj(T0, { d: p.longueur * 0.5, avantDepart: false, termine: false });
    const t = s.maj(T0 + 250_000, { d: p.longueur * 0.75, avantDepart: false, termine: false });
    expect(t.retardS).toBeCloseTo(0, 0);
    expect(t.resteS).toBeCloseTo(250, 0);
    // Elle n'a pas été faite en entier : elle ne comptera pas dans la moyenne.
    s.maj(T0 + 500_000, { d: p.longueur, avantDepart: false, termine: true });
    expect(s.passage()).toBeNull();
  });

  it('tournée faite en entier : le passage est gardé avec sa durée, et le temps s\'arrête à l\'arrivée', () => {
    const p = tournee();
    const s = new SuiviTemps(p, 1000);
    expect(s.passage()).toBeNull();
    s.maj(T0, { d: 5, avantDepart: false, termine: false });
    expect(s.passage()).toBeNull();
    s.maj(T0 + 1_100_000, { d: p.longueur, avantDepart: false, termine: true });
    const apres = s.maj(T0 + 1_500_000, { d: p.longueur, avantDepart: false, termine: true });
    expect(apres.passeS).toBe(1100);
    expect(apres.resteS).toBe(0);
    // Parti 5 m après le début : une seconde d'écart tout au plus.
    expect(apres.retardS).toBeGreaterThan(99);
    expect(apres.retardS).toBeLessThan(102);
    expect(s.passage()).toEqual({ debut: T0, dureeS: 1100 });
  });

  it('un essai rejoué en accéléré affiche les temps de la vraie tournée, et ne compte pas dans la moyenne', () => {
    const p = tournee();
    const s = new SuiviTemps(p, 1000, 10);
    s.maj(T0, { d: 0, avantDepart: false, termine: false });
    const t = s.maj(T0 + 40_000, { d: p.longueur * 0.4, avantDepart: false, termine: false });
    expect(t.passeS).toBe(400);
    expect(t.retardS).toBeCloseTo(0, 0);
    s.maj(T0 + 100_000, { d: p.longueur, avantDepart: false, termine: true });
    expect(s.passage()).toBeNull();
  });
});

describe('affichage des temps', () => {
  it('écrit les durées simplement', () => {
    expect(tempsLisible(0)).toBe('0 min');
    expect(tempsLisible(8 * 60 + 20)).toBe('8 min');
    expect(tempsLisible(65 * 60)).toBe('1 h 05');
    expect(tempsLisible(5 * H + 40 * 60)).toBe('5 h 40');
    expect(tempsLisible(-30)).toBe('0 min');
  });
  it('un petit écart, c\'est être à l\'heure', () => {
    expect(retardLisible(null)).toEqual(['Horaire', 'Pas parti']);
    expect(retardLisible(90)).toEqual(['Horaire', "À l'heure"]);
    expect(retardLisible(-100)).toEqual(['Horaire', "À l'heure"]);
    expect(retardLisible(12 * 60)).toEqual(['Retard', '12 min']);
    expect(retardLisible(-75 * 60)).toEqual(['Avance', '1 h 15']);
  });
});
