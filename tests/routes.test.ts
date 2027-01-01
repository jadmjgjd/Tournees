import { describe, expect, it } from 'vitest';
import { ALLER_SEUL, DEUX_SENS, Reseau, controlerRoutes } from '../src/carte/routes';
// La fabrication du fichier, telle qu'elle tourne à la mise en ligne.
// @ts-expect-error : module JavaScript sans types.
import { construireRoutes, decouper, profil, questionRoutes } from '../outils/routes-osm.mjs';

import { K, M, ZONE, carrefour, ou, reseauDe, ville } from './aide-ville';

describe('ce que l\'appli retient d\'une voie d\'OpenStreetMap', () => {
  it('garde ce qui se roule, avec une vitesse', () => {
    expect(profil({ highway: 'residential', name: 'Rue des Lilas' })).toEqual({ sens: DEUX_SENS, vitesse: 30, nom: 'Rue des Lilas' });
    expect(profil({ highway: 'primary', maxspeed: '70' })?.vitesse).toBe(70);
    expect(profil({ highway: 'service' })?.vitesse).toBe(15);
  });
  it('écarte les trottoirs, pistes, chemins de terre et allées de parking', () => {
    expect(profil({ highway: 'footway' })).toBeNull();
    expect(profil({ highway: 'cycleway' })).toBeNull();
    expect(profil({ highway: 'track' })).toBeNull();
    expect(profil({ highway: 'track', tracktype: 'grade1' })).not.toBeNull();
    expect(profil({ highway: 'service', service: 'parking_aisle' })).toBeNull();
    expect(profil({ highway: 'pedestrian', area: 'yes' })).toBeNull();
    expect(profil({})).toBeNull();
    expect(profil(undefined)).toBeNull();
  });
  it('garde les rues piétonnes et les voies privées, mais lentes', () => {
    expect(profil({ highway: 'pedestrian' })?.vitesse).toBe(8);
    expect(profil({ highway: 'residential', access: 'private' })?.vitesse).toBe(8);
    expect(profil({ highway: 'residential', motor_vehicle: 'no' })?.vitesse).toBe(8);
  });
  it('lit les sens uniques, les ronds-points et les autoroutes', () => {
    expect(profil({ highway: 'residential', oneway: 'yes' })?.sens).toBe(ALLER_SEUL);
    expect(profil({ highway: 'residential', oneway: '-1' })?.sens).toBe(2);
    expect(profil({ highway: 'tertiary', junction: 'roundabout' })?.sens).toBe(ALLER_SEUL);
    expect(profil({ highway: 'motorway' })?.sens).toBe(ALLER_SEUL);
    expect(profil({ highway: 'motorway_link' })?.sens).toBe(DEUX_SENS);
    expect(profil({ highway: 'residential', oneway: 'no' })?.sens).toBe(DEUX_SENS);
  });
  it('pose sa question morceau par morceau', () => {
    expect(questionRoutes([5.55, 45, 5.95, 45.35])).toContain('[bbox:45,5.55,45.35,5.95]');
    const morceaux = decouper([5.55, 45, 5.95, 45.35], 2);
    expect(morceaux).toHaveLength(4);
    expect(morceaux[0]).toEqual([5.55, 45, 5.75, 45.175]);
    expect(morceaux[3]).toEqual([5.75, 45.175, 5.95, 45.35]);
  });
});

describe('le fichier du réseau', () => {
  const { fichier, bilan } = construireRoutes(ville(), ZONE, '2027-01-01');
  it('coupe les voies aux carrefours', () => {
    // 25 carrefours, 40 tronçons de 100 m : 4 km de rues.
    expect(bilan).toMatchObject({ voies: 10, noeuds: 25, troncons: 40, ecartes: 0, noms: 10 });
    expect(bilan.km).toBe(4);
    // Les rues est-ouest ont un point de forme par tronçon.
    expect(bilan.points).toBe(20);
  });
  it('se relit : mêmes nœuds, mêmes tronçons, mêmes longueurs', () => {
    const r = new Reseau(JSON.parse(JSON.stringify(fichier)));
    expect(r.noeuds).toBe(25);
    expect(r.troncons).toBe(40);
    for (let i = 0; i < r.troncons; i++) expect(r.longueur[i]).toBeGreaterThan(98);
    for (let i = 0; i < r.troncons; i++) expect(r.longueur[i]).toBeLessThan(102);
    expect(new Set(Array.from({ length: r.troncons }, (_, i) => r.nomDe(i))).size).toBe(10);
  });
  it('une voie reçue deux fois ne compte qu\'une fois', () => {
    const v = ville();
    expect(construireRoutes([...v, ...v], ZONE, '2027-01-01').bilan.troncons).toBe(40);
  });
  it('ne garde que le réseau d\'un seul tenant', () => {
    const isolee = { type: 'way', id: 99, tags: { highway: 'residential', name: 'Rue Perdue' }, nodes: [9001, 9002], geometry: [ou(2000, 2000), ou(2100, 2000)] };
    const b = construireRoutes([...ville(), isolee], ZONE, '2027-01-01').bilan;
    expect(b.troncons).toBe(40);
    expect(b.ecartes).toBe(1);
  });
  it('une voie dont un point manque est coupée là, sans faire planter la fabrication', () => {
    const v = ville();
    v[0].geometry[2] = null;
    const b = construireRoutes(v, ZONE, '2027-01-01').bilan;
    expect(b.troncons).toBeGreaterThan(36);
    expect(b.troncons).toBeLessThan(41);
  });
  it('refuse un fichier qui n\'en est pas un', () => {
    expect(() => new Reseau({ format: 'autre' })).toThrow();
    expect(() => new Reseau(null)).toThrow();
    expect(() => new Reseau({ ...fichier, troncons: fichier.troncons.slice(0, 7) })).toThrow();
  });
});

describe('accrocher une position à la rue', () => {
  const r = reseauDe(ville());
  it('trouve la rue la plus proche, et où l\'on est dessus', () => {
    const a = r.accrocher(ou(130, 204))!;
    expect(r.nomDe(a.troncon)).toBe('Rue E2');
    expect(a.distance).toBeCloseTo(4, 0);
    // À 30 m d'un bout du tronçon, ou à 70 m de l'autre.
    expect([30, 70]).toContain(Math.round(a.s));
  });
  it('au carrefour, le sens de marche dit dans quelle rue on est', () => {
    const coin = ou(203, 203);
    expect(r.nomDe(r.accrocher(coin, 90)!.troncon)).toBe('Rue E2');
    expect(r.nomDe(r.accrocher(coin, 0)!.troncon)).toBe('Rue N2');
    expect(r.nomDe(r.accrocher(coin, 182)!.troncon)).toBe('Rue N2');
  });
  it('loin de toute rue, rien', () => {
    expect(r.accrocher(ou(150, 150))).toBeNull();
    expect(r.accrocher(ou(5000, 5000))).toBeNull();
    // Avec un rayon plus large, on finit par trouver.
    expect(r.accrocher(ou(150, 150), null, 60)).not.toBeNull();
  });
});

describe('le chemin le plus rapide', () => {
  it('va au plus court dans le damier', () => {
    const r = reseauDe(ville());
    const c = r.chemin(ou(0, 0), ou(300, 200))!;
    expect(c.longueur).toBeCloseTo(500, -1);
    expect(c.points[0][0]).toBeCloseTo(ou(0, 0).lon, 5);
    expect(c.points.at(-1)![1]).toBeCloseTo(ou(300, 200).lat, 5);
    // La ligne est continue : pas de saut entre deux points.
    for (let i = 1; i < c.points.length; i++) {
      const dx = (c.points[i][0] - c.points[i - 1][0]) / M * K;
      const dy = (c.points[i][1] - c.points[i - 1][1]) / M;
      expect(Math.hypot(dx, dy)).toBeLessThan(101);
    }
  });
  it('préfère le boulevard, plus rapide, à longueur égale', () => {
    const r = reseauDe(ville());
    // De (0, 100) à (400, 300) : 600 m quoi qu'on fasse. Par la rue E2 (50 km/h), c'est plus rapide.
    const c = r.chemin(ou(0, 100), ou(400, 300))!;
    expect(c.longueur).toBeCloseTo(600, -1);
    expect(c.rues.map((x) => x.nom)).toContain('Rue E2');
    const dansE2 = c.rues.findIndex((x) => x.nom === 'Rue E2');
    const longueurE2 = (c.rues[dansE2 + 1]?.d ?? c.longueur) - c.rues[dansE2].d;
    expect(longueurE2).toBeCloseTo(400, -1);
  });
  it('donne les rues traversées, dans l\'ordre, avec leurs distances', () => {
    const r = reseauDe(ville());
    const c = r.chemin(ou(50, 0), ou(400, 150))!;
    expect(c.rues[0]).toEqual({ d: 0, nom: 'Rue E0' });
    expect(c.rues.at(-1)!.nom).toBe('Rue N4');
    for (let i = 1; i < c.rues.length; i++) expect(c.rues[i].d).toBeGreaterThan(c.rues[i - 1].d);
  });
  it('sur le même tronçon, va tout droit', () => {
    const r = reseauDe(ville());
    const c = r.chemin(ou(110, 300), ou(180, 300))!;
    expect(c.longueur).toBeCloseTo(70, 0);
    expect(c.rues).toEqual([{ d: 0, nom: 'Rue E3' }]);
  });
  it('respecte les sens uniques : on fait le tour plutôt que de remonter la rue', () => {
    const r = reseauDe(ville({ sensUnique: true }));
    // Dans le bon sens : 100 m.
    expect(r.chemin(ou(150, 100), ou(250, 100))!.longueur).toBeCloseTo(100, -1);
    // À contresens : il faut sortir par l'est, faire le tour et rentrer dans la rue par l'ouest. 500 m.
    const tour = r.chemin(ou(250, 100), ou(150, 100))!;
    expect(tour.longueur).toBeCloseTo(500, -1);
    expect(tour.rues.some((x) => x.nom !== 'Rue E1')).toBe(true);
  });
  it('contourne une rue coupée', () => {
    const r = reseauDe(ville({ coupee: true }));
    const c = r.chemin(ou(200, 80), ou(200, 220))!;
    // Tout droit ce serait 140 m ; la rue est coupée entre E1 et E2 : il faut passer par une rue voisine.
    expect(c.longueur).toBeGreaterThan(300);
    expect(c.longueur).toBeLessThan(400);
  });
  it('ne fait pas demi-tour sans raison : lancé dans un sens, le camion continue', () => {
    const r = reseauDe(ville());
    // Au milieu de la rue E0, roulant vers l'est ; la cible est 60 m derrière lui.
    const sansCap = r.chemin(ou(150, 0), ou(90, 0))!;
    expect(sansCap.longueur).toBeCloseTo(60, 0);
    const lance = r.chemin(ou(150, 0), ou(90, 0), 90)!;
    // Un demi-tour coûte 45 s, sur place comme au carrefour suivant : faire le tour du pâté de maisons
    // (360 m à 30 km/h, 43 s) est le mieux.
    expect(lance.longueur).toBeCloseTo(360, -1);
    expect(lance.dureeS).toBeCloseTo(43.2, 0);
    // Dans une impasse, pas le choix : le demi-tour au fond est compté, mais le chemin existe.
    const impasse = { type: 'way' as const, id: 78, tags: { highway: 'residential', name: 'Impasse' }, nodes: [carrefour(0, 4), 7002], geometry: [ou(400, 0), ou(600, 0)] };
    const avecImpasse = reseauDe([...ville(), impasse]);
    const sortie = avecImpasse.chemin(ou(500, 0), ou(350, 0), 90)!;
    expect(sortie.longueur).toBeCloseTo(150, -1);
    expect(sortie.dureeS).toBeGreaterThan(45);
    // Cible devant lui : aucune pénalité.
    expect(r.chemin(ou(150, 0), ou(190, 0), 90)!.dureeS).toBeCloseTo((40 * 3.6) / 30, 1);
  });
  it('sans chemin possible, rend null', () => {
    // Une impasse à sens unique vers le fond : on peut y entrer, pas en sortir.
    const v = ville();
    const impasse = { type: 'way' as const, id: 77, tags: { highway: 'residential', name: 'Impasse', oneway: 'yes' }, nodes: [carrefour(4, 4), 7001], geometry: [ou(400, 400), ou(500, 400)] };
    const r = reseauDe([...v, impasse]);
    expect(r.chemin(ou(0, 0), ou(480, 400))).not.toBeNull();
    expect(r.chemin(ou(480, 400), ou(0, 0))).toBeNull();
    expect(r.chemin(ou(0, 0), ou(5000, 5000))).toBeNull();
  });
  it('se contrôle lui-même', () => {
    const r = reseauDe(ville());
    const bilan = controlerRoutes(r, ou(200, 200), 1000, 60);
    expect(bilan.tirages).toBeGreaterThan(10);
    expect(bilan.trouves).toBe(bilan.tirages);
    expect(bilan.detourMoyen).toBeGreaterThanOrEqual(1);
    expect(bilan.detourMoyen).toBeLessThan(1.5);
  });
  it('tient la charge : un damier de 10 000 carrefours, un chemin d\'un coin à l\'autre en moins d\'une seconde', () => {
    const voies: unknown[] = [];
    const N = 100;
    for (let e = 0; e < N; e++) voies.push({ type: 'way', id: 1000 + e, tags: { highway: 'residential' }, nodes: Array.from({ length: N }, (_, n) => 100000 + e * N + n), geometry: Array.from({ length: N }, (_, n) => ou(n * 80, e * 80)) });
    for (let n = 0; n < N; n++) voies.push({ type: 'way', id: 2000 + n, tags: { highway: 'residential' }, nodes: Array.from({ length: N }, (_, e) => 100000 + e * N + n), geometry: Array.from({ length: N }, (_, e) => ou(n * 80, e * 80)) });
    const r = reseauDe(voies);
    expect(r.noeuds).toBe(N * N);
    const debut = performance.now();
    const c = r.chemin(ou(0, 0), ou((N - 1) * 80, (N - 1) * 80))!;
    expect(performance.now() - debut).toBeLessThan(1000);
    expect(c.longueur).toBeCloseTo(2 * (N - 1) * 80, -2);
  });
});
