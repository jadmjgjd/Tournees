import { describe, expect, it } from 'vitest';
import { construireParcours } from '../src/guidage/parcours';
import { boucherTrous } from '../src/guidage/trous';
import { distance, type PointTrace } from '../src/trace/trace';
import { K, LAT, LON, M, ou, reseauDe, ville } from './aide-ville';

const reseau = reseauDe(ville());
const T0 = new Date(2027, 0, 4, 5, 0, 0).getTime();

/** Le camion roule en ligne droite de (x0, y0) à (x1, y1), un point tous les 10 m, à 10 m/s, à partir de l'instant t. */
function rouler(x0: number, y0: number, x1: number, y1: number, t: number): PointTrace[] {
  const n = Math.round(Math.hypot(x1 - x0, y1 - y0) / 10);
  const cap = ((Math.atan2(x1 - x0, y1 - y0) * 180) / Math.PI + 360) % 360;
  return Array.from({ length: n + 1 }, (_, i) => ({ t: t + i * 1000, ...ou(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n), p: 5, v: 10, c: cap }));
}
/** Où est un point, en mètres dans le damier. */
const enMetres = (p: { lat: number; lon: number }) => ({ x: ((p.lon - LON) * K) / M, y: (p.lat - LAT) / M });
/** Vrai si le point est sur une rue du damier (une rue tous les 100 m), à 2 m près. */
const surUneRue = (p: { lat: number; lon: number }) => {
  const { x, y } = enMetres(p);
  const pres = (v: number) => Math.abs(v - Math.round(v / 100) * 100) < 2;
  return pres(x) || pres(y);
};

describe('boucher les trous d\'une tournée', () => {
  // Le camion roule vers l'est sur la rue E0 jusqu'à x = 200. L'appli est quittée. Elle revient 60 s plus tard :
  // le camion est sur la rue N4, 50 m après le coin. En vrai il a continué la rue E0 puis tourné à gauche dans la rue N4.
  const avant = rouler(0, 0, 200, 0, T0);
  const apres = rouler(400, 50, 400, 400, T0 + 80_000);
  const trouee = [...avant, ...apres];

  it('remplace le trait droit par le chemin le long des rues', () => {
    const b = boucherTrous(trouee, [], reseau);
    expect(b.bouches).toBe(1);
    expect(b.restes).toBe(0);
    // Le trait droit coupait le pâté de maisons en biais ; maintenant tous les points sont sur une rue.
    expect(b.trace.every(surUneRue)).toBe(true);
    // Et il n'y a plus de saut : jamais plus de 16 m entre deux points.
    for (let i = 1; i < b.trace.length; i++) expect(distance(b.trace[i - 1], b.trace[i])).toBeLessThan(16);
    // Le chemin passe par le coin (400, 0), pas à travers les immeubles.
    expect(b.trace.some((p) => distance(p, ou(400, 0)) < 8)).toBe(true);
  });

  it('ne touche pas aux positions enregistrées, et garde le temps qui avance', () => {
    const b = boucherTrous(trouee, [], reseau);
    for (const p of trouee) expect(b.trace).toContain(p);
    for (let i = 1; i < b.trace.length; i++) expect(b.trace[i].t).toBeGreaterThanOrEqual(b.trace[i - 1].t);
    // Les points rajoutés sont datés entre le départ et le retour dans l'appli.
    const rajoutes = b.trace.filter((p) => !trouee.includes(p));
    expect(rajoutes.length).toBeGreaterThan(12);
    for (const p of rajoutes) {
      expect(p.t).toBeGreaterThan(avant.at(-1)!.t);
      expect(p.t).toBeLessThan(apres[0].t);
    }
  });

  it('note les rues du chemin rajouté', () => {
    const b = boucherTrous(trouee, [{ t: T0, nom: 'Rue E0' }], reseau);
    const noms = b.rues.map((r) => r.nom);
    expect(noms[0]).toBe('Rue E0');
    expect(noms).toContain('Rue N4');
    for (let i = 1; i < b.rues.length; i++) expect(b.rues[i].t).toBeGreaterThanOrEqual(b.rues[i - 1].t);
  });

  it('le parcours qui en sort annonce le virage, avec le nom de la rue', () => {
    const sans = construireParcours(trouee, [], [{ t: T0, nom: 'Rue E0' }], []);
    const avec = construireParcours(trouee, [], [{ t: T0, nom: 'Rue E0' }], [], reseau);
    expect(avec.trousBouches).toBe(1);
    expect(sans.trousBouches).toBe(0);
    // Par les rues : 200 m + 50 m pour le trou, au lieu de 206 m en biais.
    expect(avec.longueur).toBeCloseTo(800, -1);
    expect(sans.longueur).toBeLessThan(770);
    const virage = avec.manoeuvres.find((m) => m.type === 'gauche');
    expect(virage).toBeDefined();
    expect(virage!.rue).toBe('Rue N4');
    expect(distance(virage!, ou(400, 0))).toBeLessThan(15);
  });

  it('un chemin que le camion n\'a pas eu le temps de faire n\'est pas le bon : le trait droit reste', () => {
    // 400 m de rues en 5 secondes : impossible.
    const eclair = [...avant, ...rouler(400, 50, 400, 400, avant.at(-1)!.t + 5000)];
    const b = boucherTrous(eclair, [], reseau);
    expect(b.bouches).toBe(0);
    expect(b.restes).toBe(1);
    expect(b.trace).toBe(eclair);
  });

  it('loin de toute rue, on ne devine pas', () => {
    const perdu = [...avant, ...rouler(450, 250, 450, 350, T0 + 80_000)];
    const b = boucherTrous(perdu, [], reseau);
    expect(b.bouches).toBe(0);
    expect(b.restes).toBe(1);
  });

  it('un détour énorme par rapport à la ligne droite est refusé', () => {
    // Les rues N1, N2 et N3 sont coupées entre E1 et E2 (une voie ferrée, disons) : de part et d'autre,
    // 75 m à vol d'oiseau, mais 500 m par les rues, en passant par un bout de la ville.
    const coupe = reseauDe(ville({ coupees: [1, 2, 3] }));
    const trace = [...rouler(200, 0, 200, 95, T0), ...rouler(200, 170, 200, 400, T0 + 120_000)];
    expect(boucherTrous(trace, [], coupe).bouches).toBe(0);
    expect(boucherTrous(trace, [], coupe).restes).toBe(1);
    // Dans la ville sans coupure, le même trou se bouche tout droit.
    expect(boucherTrous(trace, [], reseau).bouches).toBe(1);
  });

  it('sans réseau de rues, ou sans trou, rien ne change', () => {
    expect(boucherTrous(trouee, [], null).trace).toBe(trouee);
    const entiere = rouler(0, 0, 400, 0, T0);
    const b = boucherTrous(entiere, [], reseau);
    expect(b.trace).toBe(entiere);
    expect(b.bouches).toBe(0);
  });

  it('plusieurs trous dans la même tournée sont tous bouchés', () => {
    const trace = [...rouler(0, 0, 100, 0, T0), ...rouler(300, 0, 400, 0, T0 + 60_000), ...rouler(400, 200, 400, 300, T0 + 160_000)];
    const b = boucherTrous(trace, [], reseau);
    expect(b.bouches).toBe(2);
    expect(b.trace.every(surUneRue)).toBe(true);
  });
});
