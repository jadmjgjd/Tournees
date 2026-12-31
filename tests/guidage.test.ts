import { describe, expect, it } from 'vitest';
import { Guidage } from '../src/guidage/guidage';
import { construireParcours, distanceAnnoncee, phraseManoeuvre, positionA, type Parcours } from '../src/guidage/parcours';
import { Enregistreur, capVers, distance } from '../src/trace/trace';

const T0 = new Date(2026, 11, 31, 5, 0, 0).getTime();
const DEPART = { lat: 45.1885, lon: 5.7245 };
const M = 111195;
const kx = (lat: number) => M * Math.cos((lat * Math.PI) / 180);

/** Conduit un camion simulé et enregistre sa trace, rues comprises. */
class Tournee {
  e = new Enregistreur();
  t = T0;
  lat = DEPART.lat;
  lon = DEPART.lon;

  rouler(metres: number, cap: number, vitesse = 6): this {
    for (let fait = 0; fait < metres; fait += vitesse) {
      this.t += 1000;
      this.lat += (vitesse * Math.cos((cap * Math.PI) / 180)) / M;
      this.lon += (vitesse * Math.sin((cap * Math.PI) / 180)) / kx(this.lat);
      this.e.ajouter({ lat: this.lat, lon: this.lon, precision: 5, cap, vitesse, horodatage: this.t });
    }
    return this;
  }

  /** Un virage arrondi, comme un camion le prend vraiment. */
  tourner(de: number, vers: number): this {
    const ecart = ((vers - de + 540) % 360) - 180;
    for (let i = 1; i <= 4; i++) this.rouler(3, de + (ecart * i) / 5, 3);
    return this;
  }

  attendre(secondes: number): this {
    for (let i = 0; i < secondes; i++) {
      this.t += 1000;
      this.e.ajouter({ lat: this.lat, lon: this.lon, precision: 5, cap: null, vitesse: 0, horodatage: this.t });
    }
    return this;
  }

  rue(nom: string | null): this {
    this.e.noterRue(this.t, nom);
    return this;
  }

  parcours(): Parcours {
    this.e.terminer(this.t);
    return construireParcours(this.e.points, this.e.arrets, this.e.rues);
  }
}

/** Est 200 m, à droite vers le sud 150 m, à gauche vers l'est 120 m. Deux arrêts. */
function tourneeSimple(): Parcours {
  return new Tournee()
    .rue('Cours Berriat')
    .rouler(100, 90)
    .attendre(10)
    .rouler(100, 90)
    .tourner(90, 180)
    .rouler(20, 180)
    .rue('Rue Thiers')
    .rouler(130, 180)
    .attendre(8)
    .tourner(180, 90)
    .rouler(20, 90)
    .rue('Rue Lakanal')
    .rouler(100, 90)
    .parcours();
}

describe('construireParcours', () => {
  it('trouve les deux virages, leur sens et la rue à prendre', () => {
    const p = tourneeSimple();
    expect(p.manoeuvres.map((m) => m.type)).toEqual(['droite', 'gauche']);
    expect(p.manoeuvres.map((m) => m.rue)).toEqual(['Rue Thiers', 'Rue Lakanal']);
    expect(p.manoeuvres[0].d).toBeGreaterThan(190);
    expect(p.manoeuvres[0].d).toBeLessThan(215);
    expect(Math.abs(p.manoeuvres[0].angle)).toBeGreaterThan(60);
    expect(p.longueur).toBeGreaterThan(480);
    expect(p.longueur).toBeLessThan(510);
  });

  it('replace les arrêts sur le parcours', () => {
    const p = tourneeSimple();
    expect(p.arrets).toHaveLength(2);
    expect(p.arrets[0].d).toBeGreaterThan(92);
    expect(p.arrets[0].d).toBeLessThan(108);
    expect(p.arrets[0].dureeS).toBeGreaterThanOrEqual(8);
    expect(p.arrets[1].d).toBeGreaterThan(p.manoeuvres[0].d);
    expect(p.arrets[1].d).toBeLessThan(p.manoeuvres[1].d);
  });

  it('une ligne droite ne donne aucune consigne', () => {
    expect(new Tournee().rouler(400, 37).parcours().manoeuvres).toHaveLength(0);
  });

  it('une courbe douce dans la même rue n\'est pas un virage', () => {
    const t = new Tournee().rue('Avenue de la Mogne').rouler(100, 0);
    for (let cap = 5; cap <= 50; cap += 5) t.rouler(18, cap);
    expect(t.rouler(100, 50).parcours().manoeuvres).toHaveLength(0);
  });

  it('repère un demi-tour', () => {
    const p = new Tournee().rouler(150, 90).tourner(90, 180).tourner(180, 270).rouler(150, 270).parcours();
    expect(p.manoeuvres.map((m) => m.type)).toEqual(['demi-tour']);
  });

  it('sans nom de rue, garde les vrais virages et ignore les petits écarts', () => {
    const p = new Tournee().rouler(150, 0).rouler(60, 20).rouler(100, 0).tourner(0, 270).rouler(150, 270).parcours();
    expect(p.manoeuvres.map((m) => m.type)).toEqual(['gauche']);
  });

  it('annonce un changement de rue même sous un angle faible', () => {
    const p = new Tournee().rue('Rue A').rouler(150, 0).rouler(12, 35).rue('Rue B').rouler(150, 35).parcours();
    expect(p.manoeuvres.map((m) => [m.type, m.rue])).toEqual([['leger-droite', 'Rue B']]);
  });

  it('deux virages rapprochés en sens contraire restent deux consignes', () => {
    const p = new Tournee().rouler(120, 0).tourner(0, 90).rouler(30, 90).tourner(90, 0).rouler(120, 0).parcours();
    expect(p.manoeuvres.map((m) => m.type)).toEqual(['droite', 'gauche']);
  });

  it('une trace vide ou d\'un seul point ne casse rien', () => {
    expect(construireParcours([]).manoeuvres).toEqual([]);
    expect(construireParcours([{ t: T0, lat: 45, lon: 5, p: 5, v: 0, c: null }]).longueur).toBe(0);
  });
});

describe('textes des consignes', () => {
  it('arrondit les distances', () => {
    expect(distanceAnnoncee(8)).toBe('Maintenant');
    expect(distanceAnnoncee(83)).toBe('80 m');
    expect(distanceAnnoncee(238)).toBe('250 m');
    expect(distanceAnnoncee(1260)).toBe('1,3 km');
  });
  it('dit la consigne en toutes lettres', () => {
    expect(phraseManoeuvre('droite', 'Rue Thiers')).toBe('tournez à droite, Rue Thiers');
    expect(phraseManoeuvre('leger-gauche', null)).toBe('serrez à gauche');
    expect(phraseManoeuvre('demi-tour', 'Rue Thiers')).toBe('faites demi-tour');
  });
});

/** Refait le parcours pas à pas, comme un camion qui le suit, et rend l'état à chaque seconde. */
function suivre(g: Guidage, p: Parcours, de: number, a: number, t0: number, decalage = { est: 0, nord: 0 }, vitesse = 6) {
  const etats = [];
  let t = t0;
  for (let d = de; d <= a; d += vitesse) {
    const ici = positionA(p.points, d);
    const devant = positionA(p.points, Math.min(p.longueur, d + 5));
    const pos = {
      lat: ici.lat + decalage.nord / M,
      lon: ici.lon + decalage.est / kx(ici.lat),
      cap: capVers(ici, devant),
      vitesse,
    };
    t += 1000;
    etats.push(g.maj(pos, t));
  }
  return { etats, t };
}

describe('Guidage', () => {
  it('compte la distance jusqu\'au prochain virage, puis passe au suivant', () => {
    const p = tourneeSimple();
    const g = new Guidage(p);
    const { etats } = suivre(g, p, 0, p.longueur, T0);
    const premier = etats[0];
    expect(premier.avantDepart).toBe(false);
    expect(premier.prochaine?.manoeuvre.type).toBe('droite');
    expect(premier.prochaine?.distance).toBeGreaterThan(185);
    expect(premier.suivante?.manoeuvre.type).toBe('gauche');
    expect(premier.suivante?.distance).toBeGreaterThan(140);

    const aMiChemin = etats.find((e) => e.d > 100)!;
    expect(aMiChemin.prochaine!.distance).toBeLessThan(110);
    const apresVirage = etats.find((e) => e.d > p.manoeuvres[0].d + 10)!;
    expect(apresVirage.prochaine?.manoeuvre.type).toBe('gauche');
    expect(apresVirage.suivante).toBeNull();
    const fin = etats[etats.length - 1];
    expect(fin.termine).toBe(true);
    expect(fin.prochaine).toBeNull();
    expect(etats.every((e) => !e.horsParcours)).toBe(true);
  });

  it('compte les arrêts et le temps qui restent', () => {
    const p = tourneeSimple();
    const g = new Guidage(p);
    const { etats } = suivre(g, p, 0, p.longueur, T0);
    expect(etats[0].arretsRestants).toBe(2);
    expect(etats.find((e) => e.d > 120)!.arretsRestants).toBe(1);
    expect(etats[etats.length - 1].arretsRestants).toBe(0);
    expect(etats[0].resteS).toBeGreaterThan(etats[30].resteS);
    expect(etats[0].reste).toBeCloseTo(p.longueur, -1);
  });

  it('tolère un GPS décalé de quelques mètres', () => {
    const p = tourneeSimple();
    const g = new Guidage(p);
    const { etats } = suivre(g, p, 0, 180, T0, { est: 6, nord: -7 });
    expect(etats.every((e) => !e.horsParcours && !e.avantDepart)).toBe(true);
    expect(etats[etats.length - 1].d).toBeGreaterThan(165);
  });

  it('signale la sortie du parcours après cinq secondes, puis le retour', () => {
    const p = tourneeSimple();
    const g = new Guidage(p);
    let { t } = suivre(g, p, 0, 100, T0);
    // Le camion part vers le nord, à 80 m de la ligne.
    const hors = suivre(g, p, 100, 130, t, { est: 0, nord: 80 });
    t = hors.t;
    expect(hors.etats[2].horsParcours).toBe(false);
    const dernier = hors.etats[hors.etats.length - 1];
    expect(dernier.horsParcours).toBe(true);
    expect(dernier.retour!.distance).toBeGreaterThan(70);
    expect(dernier.retour!.distance).toBeLessThan(95);
    // Le parcours est au sud : le cap de retour pointe vers le sud.
    expect(Math.abs(dernier.retour!.cap - 180)).toBeLessThan(25);
    expect(dernier.d).toBeLessThan(110);

    const retour = suivre(g, p, 110, 150, t);
    expect(retour.etats[retour.etats.length - 1].horsParcours).toBe(false);
    expect(retour.etats[retour.etats.length - 1].saute).toBe(0);
  });

  it('avant le départ, indique où aller pour commencer', () => {
    const p = tourneeSimple();
    const g = new Guidage(p);
    const loin = { lat: DEPART.lat + 500 / M, lon: DEPART.lon, cap: 180, vitesse: 8 };
    const e = g.maj(loin, T0);
    expect(e.avantDepart).toBe(true);
    expect(e.horsParcours).toBe(false);
    expect(e.retour!.distance).toBeGreaterThan(480);
    expect(distance(DEPART, p.points[0])).toBeLessThan(10);
  });

  it('ne commence pas le parcours par le milieu', () => {
    const p = tourneeSimple();
    const g = new Guidage(p);
    const milieu = positionA(p.points, 420);
    const e = g.maj({ lat: milieu.lat, lon: milieu.lon, cap: 90, vitesse: 6 }, T0);
    expect(e.avantDepart).toBe(true);
    expect(e.d).toBe(0);
  });

  it('dans une rue faite dans les deux sens, ne confond pas l\'aller et le retour', () => {
    // Aller vers l'est sur 300 m, demi-tour, retour vers l'ouest sur la même rue.
    const p = new Tournee().rouler(300, 90).tourner(90, 180).tourner(180, 270).rouler(300, 270).parcours();
    const g = new Guidage(p);
    const aller = suivre(g, p, 0, 200, T0);
    const d200 = aller.etats[aller.etats.length - 1].d;
    expect(d200).toBeGreaterThan(185);
    expect(d200).toBeLessThan(215);
    // À l'arrêt au même endroit, le camion ne saute pas sur le trajet du retour.
    const ici = positionA(p.points, 200);
    for (let i = 1; i <= 10; i++) {
      const e = g.maj({ lat: ici.lat - 3 / M, lon: ici.lon, cap: null, vitesse: 0 }, aller.t + i * 1000);
      expect(e.d).toBeLessThan(230);
    }
    const suite = suivre(g, p, 200, p.longueur, aller.t + 10000);
    expect(suite.etats[suite.etats.length - 1].termine).toBe(true);
    expect(suite.etats.every((e) => e.saute === 0)).toBe(true);
  });

  it('s\'il coupe et rejoint plus loin, note ce qui a été sauté', () => {
    const p = new Tournee().rouler(400, 90).tourner(90, 180).rouler(400, 180).tourner(180, 270).rouler(400, 270).parcours();
    const g = new Guidage(p);
    const debut = suivre(g, p, 0, 100, T0);
    // Il réapparaît 700 m plus loin sur le parcours, dans le bon sens.
    const suite = suivre(g, p, 800, 900, debut.t);
    const fin = suite.etats[suite.etats.length - 1];
    expect(fin.d).toBeGreaterThan(880);
    expect(fin.saute).toBeGreaterThan(650);
    expect(fin.horsParcours).toBe(false);
  });
});

describe('endroits marqués à la main', () => {
  /** Est 300 m, avec une marche arrière marquée vers 200 m. */
  function tourneeMarquee(): Parcours {
    const t = new Tournee().rouler(200, 90);
    t.e.marquer(t.t, 'marche-arriere');
    t.rouler(100, 90);
    t.e.terminer(t.t);
    return construireParcours(t.e.points, t.e.arrets, t.e.rues, t.e.marques);
  }

  it('sont replacés sur le parcours, avec leur texte', () => {
    const p = tourneeMarquee();
    expect(p.marques).toHaveLength(1);
    expect(p.marques[0].texte).toBe('Marche arrière');
    expect(p.marques[0].d).toBeGreaterThan(190);
    expect(p.marques[0].d).toBeLessThan(212);
  });

  it('sont rappelés à l\'approche, puis oubliés une fois passés', () => {
    const p = tourneeMarquee();
    const g = new Guidage(p);
    const { etats } = suivre(g, p, 0, p.longueur, T0);
    expect(etats[0].marque).toBeNull();
    const avant = etats.find((e) => e.d > 110)!;
    expect(avant.marque?.texte).toBe('Marche arrière');
    expect(avant.marque!.distance).toBeGreaterThan(60);
    expect(avant.marque!.distance).toBeLessThan(110);
    const dessus = etats.find((e) => e.d > p.marques[0].d + 4)!;
    expect(dessus.marque?.distance).toBe(0);
    const apres = etats.find((e) => e.d > p.marques[0].d + 30)!;
    expect(apres.marque).toBeNull();
  });

  it('ne sont pas rappelés quand le camion est hors du parcours', () => {
    const p = tourneeMarquee();
    const g = new Guidage(p);
    const debut = suivre(g, p, 0, 120, T0);
    const hors = suivre(g, p, 120, 160, debut.t, { est: 0, nord: 90 });
    expect(hors.etats[hors.etats.length - 1].marque).toBeNull();
  });
});

describe('bacs à gauche et à droite sur le parcours', () => {
  /** Est 300 m : un bac à droite vers 60 m, des bacs des deux côtés vers 150 m, un bac à gauche vers 240 m. */
  function tourneeDeCollecte() {
    const t = new Tournee().rouler(60, 90).attendre(6);
    t.e.basculerCollecte(t.t, 'droite');
    t.rouler(90, 90).attendre(6);
    t.e.basculerCollecte(t.t, 'gauche');
    t.e.basculerCollecte(t.t + 500, 'droite');
    t.rouler(90, 90).attendre(6);
    t.e.basculerCollecte(t.t, 'gauche');
    t.rouler(60, 90);
    t.e.terminer(t.t);
    return { p: construireParcours(t.e.points, t.e.arrets, t.e.rues, t.e.marques), marques: t.e.marques };
  }

  it('deux marques au même arrêt, une de chaque côté, font un seul point de collecte', () => {
    const { p } = tourneeDeCollecte();
    expect(p.bacs.map((b) => b.cote)).toEqual(['droite', 'deux', 'gauche']);
    expect(p.bacs.map((b) => b.places.length)).toEqual([1, 2, 1]);
    expect(p.bacs[0].d).toBeGreaterThan(50);
    expect(p.bacs[0].d).toBeLessThan(70);
    // Les bacs ne sont pas des marques à annoncer.
    expect(p.marques).toHaveLength(0);
  });

  it('un bac est dessiné sur le côté de la route : au sud quand on roule vers l\'est et qu\'il est à droite', () => {
    const { p, marques } = tourneeDeCollecte();
    const droite = p.bacs[0].places[0];
    expect((marques[0].lat - droite.lat) * M).toBeGreaterThan(5);
    expect((marques[0].lat - droite.lat) * M).toBeLessThan(9);
    const gauche = p.bacs[2].places[0];
    expect((gauche.lat - marques[3].lat) * M).toBeGreaterThan(5);
    // Le long de la route, il ne bouge pas.
    expect(Math.abs(droite.lon - marques[0].lon) * kx(droite.lat)).toBeLessThan(0.5);
  });

  it('le prochain bac est annoncé à l\'écran avec son côté, puis le compte des bacs restants descend', () => {
    const { p } = tourneeDeCollecte();
    const g = new Guidage(p);
    const { etats } = suivre(g, p, 0, p.longueur, T0);
    expect(etats[0].bacsRestants).toBe(3);
    expect(etats[0].bac?.cote).toBe('droite');
    expect(etats[0].bac!.distance).toBeGreaterThan(40);
    const entreDeux = etats.find((e) => e.d > p.bacs[0].d + 20)!;
    expect(entreDeux.bac?.cote).toBe('deux');
    expect(entreDeux.bacsRestants).toBe(2);
    const fin = etats[etats.length - 1];
    expect(fin.bac).toBeNull();
    expect(fin.bacsRestants).toBe(0);
  });
});
