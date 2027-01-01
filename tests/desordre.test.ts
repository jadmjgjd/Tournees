import { describe, expect, it } from 'vitest';
import { ajouter, contient, longueurCouverte, soustraire, travail } from '../src/guidage/couverture';
import { Guidage, type EtatGuidage } from '../src/guidage/guidage';
import { construireParcours } from '../src/guidage/parcours';
import { distance, type Marque, type PointTrace } from '../src/trace/trace';
import { ou } from './aide-ville';

const T0 = new Date(2027, 0, 4, 5, 0, 0).getTime();

function rouler(x0: number, y0: number, x1: number, y1: number, t: number): PointTrace[] {
  const n = Math.round(Math.hypot(x1 - x0, y1 - y0) / 10);
  const cap = ((Math.atan2(x1 - x0, y1 - y0) * 180) / Math.PI + 360) % 360;
  return Array.from({ length: n + 1 }, (_, i) => ({ t: t + i * 1000, ...ou(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n), p: 5, v: 10, c: cap }));
}
const bac = (x: number, y: number, t: number, cap: number): Marque => ({ t, ...ou(x, y), type: 'collecte-droite', cap });

// La tournée : la rue E2 d'ouest en est, puis la rue N4 vers le nord. 400 m puis 200 m : 600 m en tout.
// Les bacs sont marqués en roulant ; le parcours les place deux secondes plus loin, soit à 120, 270 et 370 m
// (rue E2), puis 470 et 570 m (rue N4). Le travail : de 80 à 130 m, puis de 230 à 580 m.
const trace = [...rouler(0, 200, 400, 200, T0), ...rouler(400, 210, 400, 400, T0 + 41_000)];
const marques = [bac(100, 200, T0 + 10_000, 90), bac(250, 200, T0 + 25_000, 90), bac(350, 200, T0 + 35_000, 90), bac(400, 250, T0 + 45_000, 0), bac(400, 350, T0 + 55_000, 0)];
const tournee = construireParcours(trace, [], [{ t: T0, nom: 'Rue E2' }, { t: T0 + 41_000, nom: 'Rue N4' }], marques);

/** Fait rouler le camion en ligne droite, une position tous les 10 m (8 m/s), et rend le dernier état du guidage. */
class Camion {
  t = T0;
  e!: EtatGuidage;
  constructor(readonly g: Guidage) {}
  vers(x0: number, y0: number, x1: number, y1: number): EtatGuidage {
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / 10));
    const cap = ((Math.atan2(x1 - x0, y1 - y0) * 180) / Math.PI + 360) % 360;
    for (let i = 0; i <= n; i++) {
      this.t += 1250;
      this.e = this.g.maj({ ...ou(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n), cap, vitesse: 8 }, this.t);
    }
    return this.e;
  }
}

describe('les morceaux faits et à faire', () => {
  it('ajoute en recollant ce qui se touche', () => {
    expect(ajouter([], 10, 20)).toEqual([[10, 20]]);
    expect(ajouter([[10, 20]], 30, 40)).toEqual([[10, 20], [30, 40]]);
    expect(ajouter([[10, 20], [30, 40]], 18, 32)).toEqual([[10, 40]]);
    expect(ajouter([[30, 40]], 0, 5)).toEqual([[0, 5], [30, 40]]);
    expect(ajouter([[10, 20]], 20, 20)).toEqual([[10, 20]]);
  });
  it('mesure ce qui est couvert, et dit si un endroit l\'est', () => {
    const l: [number, number][] = [[0, 100], [200, 300]];
    expect(longueurCouverte(l, 50, 250)).toBe(100);
    expect(contient(l, 250)).toBe(true);
    expect(contient(l, 150)).toBe(false);
  });
  it('ce qui reste : le travail moins ce qui est fait, sans les miettes', () => {
    expect(soustraire([[0, 600]], [[0, 200], [300, 590]])).toEqual([[200, 300]]);
    expect(soustraire([[60, 110], [210, 260]], [[0, 150]])).toEqual([[210, 260]]);
    expect(soustraire([[0, 600]], [[0, 600]])).toEqual([]);
  });
  it('le travail, ce sont les morceaux où il y a des bacs ; sans bac, tout le parcours', () => {
    // Des bacs à 100 et 250 : deux morceaux. À 350, 450 et 550 : assez proches pour n'en faire qu'un.
    expect(travail([{ d: 100 }, { d: 250 }], 600)).toEqual([[60, 110], [210, 260]]);
    expect(travail([{ d: 350 }, { d: 450 }, { d: 550 }], 600)).toEqual([[310, 560]]);
    expect(travail([], 600)).toEqual([[0, 600]]);
  });
});

describe('la tournée dans l\'ordre : rien ne change', () => {
  it('les bacs se décomptent, on ne va jamais ailleurs, et la tournée se termine au bout', () => {
    const c = new Camion(new Guidage(tournee));
    let e = c.vers(0, 200, 200, 200);
    expect(e.bacsRestants).toBe(4);
    expect(e.ailleurs).toBe(false);
    expect(e.suite).toBeNull();
    expect(e.avance).toBeCloseTo(e.d, 0);
    e = c.vers(210, 200, 400, 200);
    e = c.vers(400, 210, 400, 400);
    expect(e.bacsRestants).toBe(0);
    expect(e.termine).toBe(true);
  });
  it('le GPS décroche dix secondes puis revient : le bout de rue est quand même compté comme fait', () => {
    const c = new Camion(new Guidage(tournee));
    c.vers(0, 200, 200, 200);
    // Des positions 45 m à côté de la rue, alors que le camion la suit.
    c.vers(210, 245, 290, 245);
    let e = c.vers(300, 200, 400, 200);
    expect(e.bacsRestants).toBe(2);
    e = c.vers(400, 210, 400, 400);
    expect(e.ailleurs).toBe(false);
    expect(e.termine).toBe(true);
  });
});

describe('la tournée dans le désordre', () => {
  it('un morceau sauté reste à faire : au bout du parcours, on y est renvoyé', () => {
    const c = new Camion(new Guidage(tournee));
    c.vers(0, 200, 200, 200);
    // Il quitte la rue E2, fait le tour du pâté de maisons par le nord et la reprend 100 m plus loin.
    c.vers(200, 210, 200, 300);
    c.vers(210, 300, 300, 300);
    c.vers(300, 290, 300, 210);
    let e = c.vers(300, 200, 400, 200);
    // Le bac à 270 m n'a pas été fait : il reste lui, plus les deux de la rue N4.
    expect(e.bacsRestants).toBe(3);
    e = c.vers(400, 210, 400, 400);
    // Au bout du parcours, la tournée n'est pas finie : il reste le bac sauté, et l'appli dit où aller.
    expect(e.termine).toBe(false);
    expect(e.bacsRestants).toBe(1);
    expect(e.ailleurs).toBe(true);
    expect(distance(e.suite!, ou(230, 200))).toBeLessThan(15);

    // Il y retourne et refait le morceau, dans le sens de la tournée.
    e = c.vers(180, 200, 300, 200);
    expect(e.bacsRestants).toBe(0);
    expect(e.termine).toBe(true);
  });

  it('on peut commencer au milieu : il suffit de rouler sur une rue de la tournée, dans son sens', () => {
    const c = new Camion(new Guidage(tournee));
    // Il arrive sur la rue N4, qui est la fin de la tournée, et la remonte vers le nord.
    let e = c.g.maj({ ...ou(400, 220), cap: 0, vitesse: 8 }, (c.t += 1250));
    expect(e.avantDepart).toBe(true);
    e = c.vers(400, 230, 400, 260);
    // Trois positions de suite sur la rue, dans le bon sens : la tournée est prise là.
    expect(e.avantDepart).toBe(false);
    expect(e.retour).toBeNull();
    e = c.vers(400, 270, 400, 400);
    // La rue N4 est faite ; la rue E2 et ses trois bacs restent. On y est envoyé, au premier morceau à faire.
    expect(e.termine).toBe(false);
    expect(e.bacsRestants).toBe(3);
    expect(e.ailleurs).toBe(true);
    expect(e.suite).not.toBeNull();
    const premiereSuite = e.suite!;

    // Il prend la rue E2 depuis son début et la fait en entier.
    e = c.vers(0, 200, 120, 200);
    expect(e.bacsRestants).toBe(2);
    expect(e.ailleurs).toBe(false);
    e = c.vers(130, 200, 400, 200);
    expect(e.bacsRestants).toBe(0);
    // Il reste les 40 premiers mètres de la rue N4, entre deux bacs : il les fait, et c'est fini.
    expect(e.termine).toBe(false);
    e = c.vers(400, 210, 400, 250);
    // Tout est fait : inutile de refaire le reste de la rue N4.
    expect(e.termine).toBe(true);
    // La suite proposée était bien un début de morceau à faire, sur la rue E2.
    expect(Math.abs((premiereSuite.lat - ou(0, 200).lat) * 111195)).toBeLessThan(3);
  });

  it('la suite proposée est le morceau à faire le plus proche du camion, pas le premier dans l\'ordre', () => {
    const c = new Camion(new Guidage(tournee));
    // Il commence par la rue N4 (la fin de la tournée). Au bout, deux morceaux restent sur la rue E2 :
    // celui du premier bac (à partir de 80 m) et celui des deux autres (à partir de 230 m), plus proche de lui.
    const e = c.vers(400, 220, 400, 400);
    expect(distance(e.suite!, ou(230, 200))).toBeLessThan(15);
    // Il fait ce morceau-là ; arrivé au bout, c'est le premier bac, resté derrière, qui est proposé.
    c.vers(200, 200, 400, 200);
    const apres = c.vers(400, 210, 400, 260);
    expect(apres.termine).toBe(false);
    expect(apres.bacsRestants).toBe(1);
    expect(distance(apres.suite!, ou(80, 200))).toBeLessThan(15);
  });

  it('croiser une rue de la tournée, ou y rouler deux secondes, ne suffit pas à la prendre', () => {
    const c = new Camion(new Guidage(tournee));
    // Il traverse la rue E2 du sud au nord, loin de son début : en travers, ce n'est pas la tournée.
    let e = c.vers(350, 100, 350, 300);
    expect(e.avantDepart).toBe(true);
    // Deux positions seulement sur la rue N4 dans le bon sens, puis il en sort.
    c.g.maj({ ...ou(400, 300), cap: 0, vitesse: 8 }, (c.t += 1250));
    e = c.g.maj({ ...ou(400, 310), cap: 0, vitesse: 8 }, (c.t += 1250));
    expect(e.avantDepart).toBe(true);
    e = c.vers(390, 320, 300, 320);
    expect(e.avantDepart).toBe(true);
    // Et à contresens sur la rue E2, rien non plus.
    e = c.vers(390, 200, 360, 200);
    expect(e.avantDepart).toBe(true);
  });

  it('un morceau déjà fait ne se reprend pas : y repasser n\'est que du trajet', () => {
    const c = new Camion(new Guidage(tournee));
    c.vers(0, 200, 400, 200);
    c.vers(400, 210, 400, 300);
    // Il sort de la tournée, fait un grand tour et repasse sur la rue E2, déjà faite, dans le même sens.
    c.vers(390, 300, 100, 300);
    c.vers(100, 290, 100, 210);
    const e = c.vers(110, 200, 200, 200);
    // Il n'est pas « repris » au début : il reste hors du parcours, et on le ramène là où il l'a quitté.
    expect(e.horsParcours).toBe(true);
    expect(distance(e.reprise!, ou(400, 300))).toBeLessThan(15);
    expect(e.bacsRestants).toBe(1);
  });

  it('une tournée sans bac marqué : tout le parcours compte, et un bout sauté est à refaire', () => {
    const sansBac = construireParcours(trace, [], [], []);
    const c = new Camion(new Guidage(sansBac));
    c.vers(0, 200, 100, 200);
    // Il coupe par le nord et retrouve la tournée sur la rue N4 : 300 m de la rue E2 et le début de N4 sont sautés.
    c.vers(100, 210, 100, 300);
    c.vers(110, 300, 390, 300);
    let e = c.vers(400, 300, 400, 400);
    expect(e.termine).toBe(false);
    expect(e.ailleurs).toBe(true);
    expect(distance(e.suite!, ou(100, 200))).toBeLessThan(20);
    // Il refait le bout sauté ; arrivé sur ce qui est déjà fait, c'est fini.
    c.vers(90, 200, 400, 200);
    e = c.vers(400, 210, 400, 310);
    expect(e.termine).toBe(true);
  });
});
