import { describe, expect, it } from 'vitest';
import { Guidage } from '../src/guidage/guidage';
import { SuiviLiaison, parcoursDItineraire } from '../src/guidage/liaison';
import { construireParcours } from '../src/guidage/parcours';
import { distance, type PointTrace } from '../src/trace/trace';
import { ou, reseauDe, ville } from './aide-ville';

const reseau = reseauDe(ville());
const T0 = new Date(2027, 0, 4, 5, 0, 0).getTime();

function rouler(x0: number, y0: number, x1: number, y1: number, t: number): PointTrace[] {
  const n = Math.round(Math.hypot(x1 - x0, y1 - y0) / 10);
  const cap = ((Math.atan2(x1 - x0, y1 - y0) * 180) / Math.PI + 360) % 360;
  return Array.from({ length: n + 1 }, (_, i) => ({ t: t + i * 1000, ...ou(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n), p: 5, v: 10, c: cap }));
}
/** Une position du camion, en mètres dans le damier, roulant à 8 m/s dans un sens donné. */
const camion = (x: number, y: number, cap: number, vitesse = 8) => ({ ...ou(x, y), cap, vitesse });

// La tournée : la rue E2 d'ouest en est, puis la rue N4 vers le nord.
const tournee = construireParcours([...rouler(0, 200, 400, 200, T0), ...rouler(400, 210, 400, 400, T0 + 41_000)], [], [{ t: T0, nom: 'Rue E2' }, { t: T0 + 41_000, nom: 'Rue N4' }], []);

describe('un itinéraire devient un parcours guidé', () => {
  it('avec ses virages et le nom des rues où l\'on entre', () => {
    const it0 = reseau.chemin(ou(100, 0), ou(0, 200), 270)!;
    const p = parcoursDItineraire(it0);
    expect(p.longueur).toBeCloseTo(300, -1);
    expect(p.manoeuvres).toHaveLength(1);
    expect(p.manoeuvres[0].type).toBe('droite');
    expect(p.manoeuvres[0].rue).toBe('Rue N0');
    expect(distance(p.manoeuvres[0], ou(0, 0))).toBeLessThan(12);
  });
});

describe('rejoindre le départ de la tournée', () => {
  it('trace le chemin par les rues, et annonce le virage', () => {
    const g = new Guidage(tournee);
    const suivi = new SuiviLiaison();
    // Le camion est sur la rue E0, 200 m au sud du départ, et roule vers l'ouest.
    let pos = camion(100, 0, 270);
    let e = g.maj(pos, T0);
    expect(e.avantDepart).toBe(true);
    expect(distance(e.retour!.point, ou(0, 200))).toBeLessThan(5);
    let l = suivi.maj(reseau, pos, e.retour!.point, true, T0)!;
    expect(l).not.toBeNull();
    expect(l.versDepart).toBe(true);
    expect(l.parcours.longueur).toBeCloseTo(300, -1);
    expect(l.etat.prochaine?.manoeuvre.type).toBe('droite');
    expect(l.etat.prochaine?.manoeuvre.rue).toBe('Rue N0');
    expect(l.etat.prochaine?.distance).toBeCloseTo(100, -1);
    // La ligne de liaison part du camion et arrive au départ de la tournée.
    expect(distance({ lat: l.ligne[0][1], lon: l.ligne[0][0] }, pos)).toBeLessThan(5);
    expect(distance({ lat: l.ligne.at(-1)![1], lon: l.ligne.at(-1)![0] }, ou(0, 200))).toBeLessThan(5);

    // Il suit la liaison : 100 m vers l'ouest, puis la rue N0 vers le nord. Un seul calcul suffit.
    let t = T0;
    for (let x = 90; x >= 0; x -= 10) {
      t += 1250;
      pos = camion(x, 0, 270);
      e = g.maj(pos, t);
      l = suivi.maj(reseau, pos, e.retour!.point, true, t)!;
    }
    for (let y = 10; y <= 180; y += 10) {
      t += 1250;
      pos = camion(0, y, 0);
      e = g.maj(pos, t);
      if (e.retour) l = suivi.maj(reseau, pos, e.retour.point, true, t)!;
    }
    expect(suivi.calculs).toBe(1);
    expect(l.etat.prochaine).toBeNull();
    expect(l.etat.reste).toBeLessThan(60);
    // Arrivé au départ, il tourne dans la rue E2 : la tournée commence.
    t += 1250;
    e = g.maj(camion(5, 200, 90), t);
    expect(e.avantDepart).toBe(false);
    expect(e.retour).toBeNull();
  });
});

describe('revenir sur la tournée quand on en est sorti', () => {
  /** Amène le camion sur la tournée jusqu'à (200, 200), puis le fait sortir vers le sud par la rue N2. */
  function sortir() {
    const g = new Guidage(tournee);
    let t = T0;
    for (let x = 0; x <= 200; x += 10) {
      t += 1250;
      g.maj(camion(x, 200, 90), t);
    }
    let e = g.maj(camion(200, 200, 90), t);
    // Il descend doucement : au bout de cinq secondes loin de la ligne, le guidage le dit sorti.
    for (let y = 190; y >= 130; y -= 10) {
      t += 2500;
      e = g.maj(camion(200, y, 180, 4), t);
    }
    return { g, t, e };
  }

  it('le guidage dit où reprendre : là où la tournée a été quittée', () => {
    const { e } = sortir();
    expect(e.horsParcours).toBe(true);
    expect(distance(e.reprise!, ou(200, 200))).toBeLessThan(15);
    expect(distance(e.retour!.point, ou(200, 200))).toBeLessThan(15);
  });

  it('même si un autre bout de la tournée est plus près, on reprend là où on l\'a quittée, pour ne rien sauter', () => {
    // Le camion quitte la tournée à (200, 200) par la rue N2 vers le nord, tourne à droite dans la rue E3
    // et roule jusqu'à (350, 300) : il est alors à 50 m de la rue N4, que la tournée prend plus tard.
    const g = new Guidage(tournee);
    let t = T0;
    for (let x = 0; x <= 200; x += 10) g.maj(camion(x, 200, 90), (t += 1250));
    for (let y = 210; y <= 300; y += 10) g.maj(camion(200, y, 0), (t += 1250));
    let e = g.maj(camion(200, 300, 0), t);
    for (let x = 210; x <= 350; x += 10) e = g.maj(camion(x, 300, 90), (t += 1250));
    expect(e.horsParcours).toBe(true);
    // Le point de la tournée le plus proche est sur la rue N4, tout près…
    expect(distance(e.retour!.point, ou(400, 300))).toBeLessThan(20);
    expect(e.retour!.distance).toBeCloseTo(50, -1);
    // …mais l'endroit où reprendre reste celui où il est sorti : entre les deux, il y a 300 m de tournée à faire.
    expect(distance(e.reprise!, ou(200, 200))).toBeLessThan(15);
  });

  it('la liaison fait le tour du pâté de maisons plutôt qu\'un demi-tour sur place', () => {
    const { e, t } = sortir();
    const suivi = new SuiviLiaison();
    const l = suivi.maj(reseau, camion(200, 130, 180), e.retour!.point, false, t)!;
    expect(l.versDepart).toBe(false);
    expect(l.parcours.longueur).toBeGreaterThan(300);
    expect(l.parcours.longueur).toBeLessThan(360);
    expect(l.etat.prochaine).not.toBeNull();
  });

  it('à l\'arrêt, pas de sens de marche : le plus court, demi-tour compris', () => {
    const { e, t } = sortir();
    const suivi = new SuiviLiaison();
    const l = suivi.maj(reseau, camion(200, 130, 180, 0), e.retour!.point, false, t)!;
    expect(l.parcours.longueur).toBeCloseTo(70, -1);
  });

  it('si le camion ne suit pas la liaison, elle est refaite depuis là où il est', () => {
    const { e, t: t0 } = sortir();
    const suivi = new SuiviLiaison();
    let t = t0;
    let l = suivi.maj(reseau, camion(200, 130, 180), e.retour!.point, false, t)!;
    const premiere = l;
    // La liaison dit de tourner au coin de la rue E1 ; il continue tout droit vers le sud, jusqu'à la rue E0.
    for (let y = 120; y >= 20; y -= 10) {
      t += 1250;
      l = suivi.maj(reseau, camion(200, y, 180), e.retour!.point, false, t)!;
    }
    expect(suivi.calculs).toBeGreaterThan(1);
    expect(l).not.toBe(premiere);
    // La nouvelle liaison part de là où il est maintenant.
    expect(distance({ lat: l.ligne[0][1], lon: l.ligne[0][0] }, ou(200, 20))).toBeLessThan(40);
  });

  it('pas plus d\'un calcul toutes les trois secondes, et dix secondes d\'attente après un échec', () => {
    const suivi = new SuiviLiaison();
    const cible = { ...ou(200, 200), d: 200 };
    // Loin de toute rue : pas de chemin.
    const perdu = { ...ou(1500, 1500), cap: 0, vitesse: 0 };
    expect(suivi.maj(reseau, perdu, cible, false, T0)).toBeNull();
    expect(suivi.maj(reseau, perdu, cible, false, T0 + 4000)).toBeNull();
    expect(suivi.calculs).toBe(1);
    expect(suivi.maj(reseau, perdu, cible, false, T0 + 11_000)).toBeNull();
    expect(suivi.calculs).toBe(2);
    // Revenu près d'une rue, après l'attente : la liaison est trouvée.
    expect(suivi.maj(reseau, camion(200, 130, 180), cible, false, T0 + 22_000)).not.toBeNull();
    // Cible déplacée de 100 m, une seconde plus tard : trop tôt pour refaire le calcul.
    const avant = suivi.calculs;
    suivi.maj(reseau, camion(200, 125, 180), { ...ou(300, 200), d: 300 }, false, T0 + 23_000);
    expect(suivi.calculs).toBe(avant);
    suivi.maj(reseau, camion(200, 100, 180), { ...ou(300, 200), d: 300 }, false, T0 + 26_000);
    expect(suivi.calculs).toBe(avant + 1);
  });

  it('tout près de la tournée, pas de liaison : inutile pour vingt mètres', () => {
    const suivi = new SuiviLiaison();
    expect(suivi.maj(reseau, camion(200, 185, 0), { ...ou(200, 200), d: 200 }, false, T0)).toBeNull();
  });

  it('de retour sur la tournée, on oublie la liaison', () => {
    const suivi = new SuiviLiaison();
    suivi.maj(reseau, camion(200, 130, 180), { ...ou(200, 200), d: 200 }, false, T0);
    expect(suivi.liaison).not.toBeNull();
    suivi.oublier();
    expect(suivi.liaison).toBeNull();
  });
});
