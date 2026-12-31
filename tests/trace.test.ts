import { describe, expect, it } from 'vitest';
import type { Position } from '../src/services/position';
import type { Stockage } from '../src/services/stockage';
import { JournalTraces, dureesConnues } from '../src/trace/journal';
import { Enregistreur, capVers, distance, distanceLisible, dureeLisible, ecartCap, nomFichier, texteMarque } from '../src/trace/trace';

const T0 = new Date(2026, 11, 31, 5, 0, 0).getTime();
const DEPART = { lat: 45.1885, lon: 5.7245 };
const M_PAR_DEG_LAT = 111195;
const mParDegLon = (lat: number) => M_PAR_DEG_LAT * Math.cos((lat * Math.PI) / 180);

/** Simule un camion : avance par pas d'une seconde, avec ou sans vitesse et cap fournis par le GPS. */
class Camion {
  t = T0;
  lat = DEPART.lat;
  lon = DEPART.lon;
  constructor(
    private readonly e: Enregistreur,
    private readonly gpsComplet = true,
  ) {}

  private envoyer(vitesse: number, cap: number, precision = 5): void {
    const pos: Position = {
      lat: this.lat,
      lon: this.lon,
      precision,
      cap: this.gpsComplet && vitesse > 0.5 ? cap : null,
      vitesse: this.gpsComplet ? vitesse : null,
      horodatage: this.t,
    };
    this.e.ajouter(pos);
  }

  /** Roule `secondes` secondes à `vitesse` m/s vers le cap donné. */
  rouler(secondes: number, vitesse: number, cap: number): this {
    for (let i = 0; i < secondes; i++) {
      this.t += 1000;
      this.lat += (vitesse * Math.cos((cap * Math.PI) / 180)) / M_PAR_DEG_LAT;
      this.lon += (vitesse * Math.sin((cap * Math.PI) / 180)) / mParDegLon(this.lat);
      this.envoyer(vitesse, cap);
    }
    return this;
  }

  /** Reste sur place, avec un GPS qui tremble d'un mètre. */
  attendre(secondes: number): this {
    const lat = this.lat;
    const lon = this.lon;
    for (let i = 0; i < secondes; i++) {
      this.t += 1000;
      this.lat = lat + ((i % 3) - 1) / M_PAR_DEG_LAT;
      this.lon = lon + (((i + 1) % 3) - 1) / mParDegLon(lat);
      this.envoyer(0, 0);
    }
    this.lat = lat;
    this.lon = lon;
    return this;
  }

  /** Une position aberrante, comme en sortie de tunnel. */
  sauter(): this {
    this.t += 1000;
    const pos: Position = { lat: this.lat + 0.01, lon: this.lon, precision: 400, cap: null, vitesse: null, horodatage: this.t };
    this.e.ajouter(pos);
    return this;
  }
}

describe('géométrie', () => {
  it('mesure les distances et les caps', () => {
    const nord = { lat: DEPART.lat + 100 / M_PAR_DEG_LAT, lon: DEPART.lon };
    expect(distance(DEPART, nord)).toBeCloseTo(100, 0);
    expect(capVers(DEPART, nord)).toBeCloseTo(0, 1);
    const est = { lat: DEPART.lat, lon: DEPART.lon + 100 / mParDegLon(DEPART.lat) };
    expect(distance(DEPART, est)).toBeCloseTo(100, 0);
    expect(capVers(DEPART, est)).toBeCloseTo(90, 0);
  });
  it('calcule l\'écart entre deux caps', () => {
    expect(ecartCap(350, 10)).toBe(20);
    expect(ecartCap(0, 180)).toBe(180);
    expect(ecartCap(90, 270)).toBe(180);
    expect(ecartCap(45, 45)).toBe(0);
  });
});

describe('enregistreur', () => {
  it('mesure la distance d\'une ligne droite', () => {
    const e = new Enregistreur();
    new Camion(e).rouler(60, 8, 90);
    expect(e.distance).toBeGreaterThan(470);
    expect(e.distance).toBeLessThan(485);
    expect(e.arrets).toHaveLength(0);
    expect(e.demiTours).toHaveLength(0);
    expect(e.points.length).toBe(60);
  });

  it('repère un arrêt, sa durée et sa place', () => {
    const e = new Enregistreur();
    const c = new Camion(e).rouler(20, 6, 0).attendre(15).rouler(20, 6, 0);
    e.terminer(c.t);
    expect(e.arrets).toHaveLength(1);
    const a = e.arrets[0];
    const duree = (a.fin - a.debut) / 1000;
    expect(duree).toBeGreaterThanOrEqual(12);
    expect(duree).toBeLessThanOrEqual(15);
    const lieu = { lat: DEPART.lat + 120 / M_PAR_DEG_LAT, lon: DEPART.lon };
    expect(distance(a, lieu)).toBeLessThan(3);
    // Le tremblement du GPS à l'arrêt n'ajoute pas de distance.
    expect(e.distance).toBeGreaterThan(232);
    expect(e.distance).toBeLessThan(246);
  });

  it('un arrêt de deux secondes ne compte pas', () => {
    const e = new Enregistreur();
    const c = new Camion(e).rouler(10, 6, 0).attendre(2).rouler(10, 6, 0);
    e.terminer(c.t);
    expect(e.arrets).toHaveLength(0);
  });

  it('compte chaque arrêt d\'une collecte en porte-à-porte', () => {
    const e = new Enregistreur();
    const c = new Camion(e);
    for (let i = 0; i < 12; i++) c.rouler(5, 4, 90).attendre(8);
    e.terminer(c.t);
    expect(e.arrets).toHaveLength(12);
  });

  it('un arrêt en cours à la fin est gardé', () => {
    const e = new Enregistreur();
    const c = new Camion(e).rouler(10, 6, 0).attendre(30);
    expect(e.aLArret).toBe(true);
    e.terminer(c.t);
    expect(e.arrets).toHaveLength(1);
    expect((e.arrets[0].fin - e.arrets[0].debut) / 1000).toBeGreaterThanOrEqual(27);
  });

  it('repère un demi-tour mais pas un virage', () => {
    const virage = new Enregistreur();
    new Camion(virage).rouler(20, 6, 0).rouler(20, 6, 90).rouler(20, 6, 180);
    expect(virage.demiTours).toHaveLength(0);

    const demiTour = new Enregistreur();
    new Camion(demiTour).rouler(20, 6, 0).rouler(3, 3, 90).rouler(20, 6, 180);
    expect(demiTour.demiTours).toHaveLength(1);
  });

  it('un seul demi-tour est compté, même si le camion continue', () => {
    const e = new Enregistreur();
    new Camion(e).rouler(30, 6, 0).rouler(3, 3, 90).rouler(60, 6, 180);
    expect(e.demiTours).toHaveLength(1);
  });

  it('marche aussi quand le GPS ne donne ni vitesse ni cap', () => {
    const e = new Enregistreur();
    const c = new Camion(e, false).rouler(20, 6, 0).attendre(15).rouler(3, 3, 90).rouler(20, 6, 180);
    e.terminer(c.t);
    expect(e.arrets).toHaveLength(1);
    expect(e.demiTours).toHaveLength(1);
    expect(e.points.every((p) => p.v !== null || p === e.points[0])).toBe(true);
  });

  it('ignore les positions trop imprécises', () => {
    const e = new Enregistreur();
    new Camion(e).rouler(10, 6, 0).sauter().rouler(10, 6, 0);
    expect(e.rejetees).toBe(1);
    expect(e.distance).toBeLessThan(125);
  });

  it('à l\'arrêt, garde un point toutes les cinq secondes seulement', () => {
    const e = new Enregistreur();
    new Camion(e).rouler(5, 6, 0).attendre(60);
    expect(e.points.length).toBeLessThanOrEqual(5 + 13);
    expect(e.points.length).toBeGreaterThanOrEqual(5 + 11);
  });

  it('reprend après une fermeture sans rien perdre', () => {
    const avant = new Enregistreur();
    const c = new Camion(avant).rouler(20, 6, 0).attendre(10).rouler(10, 6, 0);
    const copie = JSON.parse(JSON.stringify({ points: avant.points, arrets: avant.arrets, demiTours: avant.demiTours, distance: avant.distance, rejetees: avant.rejetees }));
    const apres = Enregistreur.reprendre(copie);
    const suite = new Camion(apres);
    suite.t = c.t + 20000;
    suite.lat = c.lat;
    suite.lon = c.lon;
    suite.rouler(10, 6, 0);
    expect(apres.arrets).toHaveLength(1);
    expect(apres.points.length).toBe(avant.points.length + 10);
    expect(apres.distance).toBeGreaterThan(avant.distance + 50);
  });
});

describe('textes', () => {
  it('écrit les durées et les distances lisiblement', () => {
    expect(dureeLisible(12 * 60000)).toBe('12 min');
    expect(dureeLisible(161 * 60000)).toBe('2 h 41');
    expect(distanceLisible(640)).toBe('640 m');
    expect(distanceLisible(38214)).toBe('38,2 km');
    expect(nomFichier(T0)).toBe('trace-2026-12-31-0500');
  });
});

class StockageMemoire implements Stockage {
  donnees = new Map<string, unknown>();
  async lire<T>(cle: string) {
    const v = this.donnees.get(cle);
    return v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as T);
  }
  async ecrire<T>(cle: string, valeur: T) {
    this.donnees.set(cle, JSON.parse(JSON.stringify(valeur)));
  }
  async supprimer(cle: string) {
    this.donnees.delete(cle);
  }
  async demanderPersistance() {
    return true;
  }
}

describe('journal des traces', () => {
  it('écrit par paquets, relit tout, exporte et supprime', async () => {
    const stockage = new StockageMemoire();
    const journal = new JournalTraces(stockage);
    const e = new Enregistreur();
    const c = new Camion(e);
    const fiche = await journal.creer(T0);

    c.rouler(30, 6, 0);
    await journal.ajouter(fiche, e.points.slice(0), e, c.t);
    const dejaEcrits = e.points.length;
    c.attendre(10).rouler(30, 6, 90);
    e.terminer(c.t);
    await journal.ajouter(fiche, e.points.slice(dejaEcrits), e, c.t);
    await journal.clore(fiche, c.t);

    const liste = await journal.lister();
    expect(liste).toHaveLength(1);
    expect(liste[0].fin).toBe(c.t);
    expect(liste[0].points).toBe(e.points.length);
    expect(liste[0].paquets).toBe(2);
    expect(liste[0].arrets).toHaveLength(1);

    const relus = await journal.points(liste[0]);
    expect(relus).toEqual(e.points);

    const { nom, texte } = await journal.exporter(liste[0]);
    expect(nom).toBe('trace-2026-12-31-0500');
    const fichier = JSON.parse(texte);
    expect(fichier.format).toBe('tournees-trace');
    expect(fichier.points).toHaveLength(e.points.length);
    expect(fichier.points[0][0]).toBe(1);
    expect(fichier.arrets).toHaveLength(1);
    expect(fichier.dureeS).toBe(70);

    await journal.supprimer(liste[0]);
    expect(await journal.lister()).toHaveLength(0);
    expect(stockage.donnees.size).toBe(1);
  });

  it('une trace restée ouverte se retrouve avec ses derniers points écrits', async () => {
    const stockage = new StockageMemoire();
    const journal = new JournalTraces(stockage);
    const e = new Enregistreur();
    const c = new Camion(e);
    const fiche = await journal.creer(T0);
    c.rouler(20, 6, 0);
    await journal.ajouter(fiche, e.points.slice(0), e, c.t);
    // L'appli se ferme ici : dix secondes de plus ne sont jamais écrites.
    c.rouler(10, 6, 0);

    const [ouverte] = await new JournalTraces(stockage).lister();
    expect(ouverte.fin).toBeNull();
    expect(ouverte.majLe).toBe(T0 + 20000);
    expect(await journal.points(ouverte)).toHaveLength(20);
  });
});

describe('ajout d\'une trace reçue', () => {
  const fichier = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      format: 'tournees-trace',
      version: 1,
      debut: '2026-12-31T04:00:00.000Z',
      points: [
        [0, 45.1885, 5.7245, 5, 6, 90],
        [1, 45.1885, 5.7246, 5, 6, 90],
        [2, 45.1885, 5.7247, 5, 6, 90],
      ],
      arrets: [{ debutS: 1, finS: 9, lat: 45.1885, lon: 5.7246 }],
      demiTours: [],
      rues: [{ s: 0, nom: 'Cours Berriat' }],
      conducteur: 'collegue',
      ...extra,
    });

  it('relit une trace exportée par l\'appli', async () => {
    const stockage = new StockageMemoire();
    const journal = new JournalTraces(stockage);
    const e = new Enregistreur();
    const c = new Camion(e).rouler(30, 6, 0).attendre(10).rouler(30, 6, 90);
    e.noterRue(T0, 'Rue Ampère');
    e.terminer(c.t);
    const origine = await journal.creer(T0, true);
    await journal.ajouter(origine, e.points.slice(0), e, c.t);
    await journal.clore(origine, c.t);
    const { texte } = await journal.exporter(origine);

    const copie = await new JournalTraces(new StockageMemoire()).importer(texte);
    expect(copie.points).toBe(e.points.length);
    expect(copie.arrets).toHaveLength(1);
    expect(copie.rues).toEqual([{ t: T0, nom: 'Rue Ampère' }]);
    expect(copie.passager).toBe(true);
    expect(copie.fin).toBe(c.t);
    expect(Math.abs(copie.distance - Math.round(e.distance))).toBeLessThan(4);
  });

  it('range la trace et la retrouve dans la liste', async () => {
    const journal = new JournalTraces(new StockageMemoire());
    const f = await journal.importer(fichier());
    expect(f.points).toBe(3);
    expect(f.arrets[0].fin - f.arrets[0].debut).toBe(8000);
    expect((await journal.lister()).map((x) => x.id)).toEqual([f.id]);
    expect(await journal.points(f)).toHaveLength(3);
  });

  it('la même trace ajoutée deux fois donne deux entrées', async () => {
    const journal = new JournalTraces(new StockageMemoire());
    const a = await journal.importer(fichier());
    const b = await journal.importer(fichier());
    expect(a.id).not.toBe(b.id);
    expect(await journal.lister()).toHaveLength(2);
  });

  it('refuse ce qui n\'est pas une trace', async () => {
    const journal = new JournalTraces(new StockageMemoire());
    await expect(journal.importer('bonjour')).rejects.toThrow("n'est pas une trace");
    await expect(journal.importer('{"format":"autre"}')).rejects.toThrow("n'est pas une trace");
    await expect(journal.importer(fichier({ points: [[0, 45, 5]] }))).rejects.toThrow('vide');
    await expect(journal.importer(fichier({ debut: 'hier' }))).rejects.toThrow('commence');
  });

  it('écarte les valeurs aberrantes sans rien casser', async () => {
    const journal = new JournalTraces(new StockageMemoire());
    const f = await journal.importer(
      fichier({
        points: [
          [0, 45.1885, 5.7245, 5, 6, 90],
          ['x', 45.1885, 5.7246],
          [1, 999, 5.7246],
          [2, 45.1885, 5.7247, -4, 5000, 720],
          [1.5, 45.1885, 5.7248],
          [3, 45.1885, 5.7249, 5, 6, 90],
        ],
        arrets: [{ debutS: 9, finS: 1, lat: 45, lon: 5 }, 'x', null],
        rues: [{ s: 1, nom: { toString: 1 } }, { s: 2, nom: 'x'.repeat(500) }],
      }),
    );
    const points = await journal.points(f);
    expect(points.map((p) => p.lon)).toEqual([5.7245, 5.7247, 5.7249]);
    expect(points[1]).toMatchObject({ p: 10, v: null, c: null });
    expect(f.arrets).toHaveLength(0);
    expect(f.rues).toEqual([
      { t: f.debut + 1000, nom: null },
      { t: f.debut + 2000, nom: 'x'.repeat(120) },
    ]);
  });
});

describe('trace GPX d\'une autre appli', () => {
  const point = (s: number, y: number, extra = '') =>
    `<trkpt lat="${(DEPART.lat + y / M_PAR_DEG_LAT).toFixed(7)}" lon="${DEPART.lon}"><ele>212</ele><time>2026-12-31T04:00:${String(s).padStart(2, '0')}Z</time>${extra}</trkpt>`;
  const gpx = (points: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="autre appli"><trk><trkseg>${points}</trkseg></trk></gpx>`;

  it('retrouve le trajet, la distance et un arrêt', async () => {
    // 20 s à 6 m/s vers le nord, 12 s d'arrêt, 20 s à 6 m/s.
    let lignes = '';
    for (let s = 0; s < 20; s++) lignes += point(s, s * 6);
    for (let s = 20; s < 32; s++) lignes += point(s, 114);
    for (let s = 32; s < 52; s++) lignes += point(s, 114 + (s - 31) * 6);
    const journal = new JournalTraces(new StockageMemoire());
    const f = await journal.importer(gpx(lignes));
    expect(f.debut).toBe(Date.parse('2026-12-31T04:00:00Z'));
    expect(f.fin).toBe(Date.parse('2026-12-31T04:00:51Z'));
    expect(f.distance).toBeGreaterThan(225);
    expect(f.distance).toBeLessThan(240);
    expect(f.arrets).toHaveLength(1);
    expect((f.arrets[0].fin - f.arrets[0].debut) / 1000).toBeGreaterThanOrEqual(6);
    expect(await journal.lister()).toHaveLength(1);
  });

  it('lit la vitesse et le cap quand le fichier les donne, dans un ordre d\'attributs quelconque', async () => {
    const { lireGpx } = await import('../src/trace/gpx');
    const positions = lireGpx(
      gpx(
        `<trkpt lon="5.7245" lat="45.1885"><time>2026-12-31T04:00:00Z</time><speed>7.5</speed><course>182.5</course><hdop>1.2</hdop></trkpt>` +
          `<trkpt lat='45.1886' lon='5.7245'><time>2026-12-31T04:00:01Z</time><extensions><gpxtpx:speed>8</gpxtpx:speed></extensions></trkpt>`,
      ),
    );
    expect(positions).toHaveLength(2);
    expect(positions[0]).toMatchObject({ lat: 45.1885, lon: 5.7245, vitesse: 7.5, cap: 182.5, precision: 6 });
    expect(positions[1]).toMatchObject({ vitesse: 8, cap: null, precision: 8 });
  });

  it('écarte les points sans heure, hors du globe ou qui remontent le temps', async () => {
    const { lireGpx } = await import('../src/trace/gpx');
    const positions = lireGpx(
      gpx(
        point(0, 0) +
          `<trkpt lat="45.2" lon="5.7"></trkpt>` +
          `<trkpt lat="95" lon="5.7"><time>2026-12-31T04:00:01Z</time></trkpt>` +
          `<trkpt lat="abc" lon="5.7"><time>2026-12-31T04:00:02Z</time></trkpt>` +
          point(3, 18) +
          point(2, 12) +
          `<trkpt lat="45.19" lon="5.72"/>`,
      ),
    );
    expect(positions.map((p) => new Date(p.horodatage).getUTCSeconds())).toEqual([0, 3]);
  });

  it('refuse un GPX sans trajet', async () => {
    const journal = new JournalTraces(new StockageMemoire());
    await expect(journal.importer(gpx(''))).rejects.toThrow('GPX');
    await expect(journal.importer('<gpx><wpt lat="45" lon="5"/></gpx>')).rejects.toThrow('GPX');
  });
});

describe('trace GPX qui se tait à l\'arrêt', () => {
  it('un trou de temps sur place est compté comme un arrêt, avec sa durée', async () => {
    const p = (s: number, y: number) =>
      `<trkpt lat="${(DEPART.lat + y / M_PAR_DEG_LAT).toFixed(7)}" lon="${DEPART.lon}"><time>${new Date(T0 + s * 1000).toISOString()}</time></trkpt>`;
    let lignes = '';
    for (let s = 0; s <= 20; s++) lignes += p(s, s * 6);
    // Rien pendant 25 s : l'appli n'a rien écrit pendant que le camion collectait.
    for (let s = 46; s <= 66; s++) lignes += p(s, 120 + (s - 45) * 6);
    // Puis 40 s de trou, mais 600 m plus loin : un tunnel ou une coupure, pas un arrêt.
    for (let s = 106; s <= 116; s++) lignes += p(s, 846 + (s - 106) * 6);
    const journal = new JournalTraces(new StockageMemoire());
    const f = await journal.importer(`<gpx><trk><trkseg>${lignes}</trkseg></trk></gpx>`);
    expect(f.arrets).toHaveLength(1);
    const duree = (f.arrets[0].fin - f.arrets[0].debut) / 1000;
    expect(duree).toBeGreaterThanOrEqual(20);
    expect(duree).toBeLessThanOrEqual(26);
    expect(distance(f.arrets[0], { lat: DEPART.lat + 120 / M_PAR_DEG_LAT, lon: DEPART.lon })).toBeLessThan(4);
  });
});

describe('marques et nom d\'une tournée', () => {
  it('marque l\'endroit où se trouve le camion', () => {
    const e = new Enregistreur();
    expect(e.marquer(T0, 'danger')).toBeNull();
    const c = new Camion(e).rouler(10, 6, 0);
    const m = e.marquer(c.t, 'marche-arriere');
    expect(m).toMatchObject({ t: c.t, type: 'marche-arriere' });
    expect(distance(m!, { lat: c.lat, lon: c.lon })).toBeLessThan(1);
    expect(e.marques).toHaveLength(1);
  });

  it('les marques et le nom font l\'aller-retour par un fichier', async () => {
    const journal = new JournalTraces(new StockageMemoire());
    const e = new Enregistreur();
    const c = new Camion(e).rouler(20, 6, 0);
    e.marquer(c.t, 'vidage');
    c.rouler(20, 6, 90);
    e.terminer(c.t);
    const origine = await journal.creer(T0);
    await journal.ajouter(origine, e.points.slice(0), e, c.t);
    await journal.clore(origine, c.t);
    await journal.renommer(origine, '  Tournée   7, lundi ');
    expect((await journal.lister())[0].nom).toBe('Tournée 7, lundi');

    const { texte } = await journal.exporter(origine);
    const copie = await new JournalTraces(new StockageMemoire()).importer(texte);
    expect(copie.nom).toBe('Tournée 7, lundi');
    expect(copie.marques).toHaveLength(1);
    expect(copie.marques![0]).toMatchObject({ type: 'vidage', t: e.marques[0].t });
  });

  it('un nom vide enlève le nom', async () => {
    const journal = new JournalTraces(new StockageMemoire());
    const f = await journal.creer(T0);
    await journal.renommer(f, 'Essai');
    await journal.renommer(f, '   ');
    expect((await journal.lister())[0].nom).toBeUndefined();
  });

  it('une marque de type inconnu dans un fichier devient un simple repère', async () => {
    const journal = new JournalTraces(new StockageMemoire());
    const f = await journal.importer(
      JSON.stringify({
        format: 'tournees-trace',
        version: 1,
        debut: '2026-12-31T04:00:00.000Z',
        points: [
          [0, 45.1885, 5.7245, 5, 6, 90],
          [1, 45.1885, 5.7246, 5, 6, 90],
        ],
        marques: [
          { s: 1, lat: 45.1885, lon: 5.7246, type: 'constructor', note: '  portail vert  ' },
          { s: 1, lat: 999, lon: 5, type: 'gaz' },
          { s: 0, lat: 45.1885, lon: 5.7245, type: 'gaz' },
        ],
      }),
    );
    expect(f.marques).toEqual([
      { t: f.debut + 1000, lat: 45.1885, lon: 5.7246, type: 'autre', note: 'portail vert' },
      { t: f.debut, lat: 45.1885, lon: 5.7245, type: 'gaz' },
    ]);
  });

  it('les repères d\'un GPX deviennent des marques', async () => {
    const journal = new JournalTraces(new StockageMemoire());
    const f = await journal.importer(
      `<gpx><wpt lat="45.1886" lon="5.7245"><time>2026-12-31T04:00:05Z</time><name>Bac caché</name></wpt><wpt lon="5.7245" lat="45.1887"/>` +
        `<trk><trkseg><trkpt lat="45.1885" lon="5.7245"><time>2026-12-31T04:00:00Z</time></trkpt><trkpt lat="45.1890" lon="5.7245"><time>2026-12-31T04:00:09Z</time></trkpt></trkseg></trk></gpx>`,
    );
    expect(f.marques).toEqual([
      { t: Date.parse('2026-12-31T04:00:05Z'), lat: 45.1886, lon: 5.7245, type: 'autre', note: 'Bac caché' },
      { t: f.debut, lat: 45.1887, lon: 5.7245, type: 'autre' },
    ]);
  });
});

describe('GPS qui saute ou qui tremble', () => {
  /** Une position posée à la main, à `est` et `nord` mètres du départ. */
  function position(t: number, est: number, nord: number, vitesse: number | null, cap: number | null = 90, precision = 5): Position {
    return { lat: DEPART.lat + nord / M_PAR_DEG_LAT, lon: DEPART.lon + est / mParDegLon(DEPART.lat), precision, cap, vitesse, horodatage: t };
  }
  const versEst = (e: Enregistreur, de: number, a: number, vitesse = 8) => {
    for (let i = de; i <= a; i++) e.ajouter(position(T0 + i * 1000, i * vitesse, 0, vitesse));
  };
  const plusAuNord = (e: Enregistreur) => Math.max(...e.points.map((p) => (p.lat - DEPART.lat) * M_PAR_DEG_LAT));

  it('un saut d\'une position, loin de la route, est ignoré', () => {
    const e = new Enregistreur();
    versEst(e, 0, 10);
    expect(e.ajouter(position(T0 + 11000, 88, 70, 8))).toBeNull();
    // Le camion reste dessiné là où il était vraiment.
    expect(distance(e.affichage!, position(0, 80, 0, 0))).toBeLessThan(1);
    versEst(e, 12, 20);
    expect(e.sauts).toBe(1);
    expect(e.recalages).toBe(0);
    expect(plusAuNord(e)).toBeLessThan(1);
    expect(e.distance).toBeGreaterThan(155);
    expect(e.distance).toBeLessThan(165);
  });

  it('deux positions fausses de suite sont ignorées toutes les deux', () => {
    const e = new Enregistreur();
    versEst(e, 0, 10);
    e.ajouter(position(T0 + 11000, 88, 70, 8));
    e.ajouter(position(T0 + 12000, 96, 75, 8));
    versEst(e, 13, 20);
    expect(e.sauts).toBe(2);
    expect(plusAuNord(e)).toBeLessThan(1);
  });

  it('le camion est vraiment ailleurs : en trois secondes au plus, la trace reprend là-bas', () => {
    const e = new Enregistreur();
    versEst(e, 0, 10);
    // Le GPS s'était égaré : la vraie route est 70 m plus au nord.
    for (let i = 11; i <= 20; i++) e.ajouter(position(T0 + i * 1000, i * 8, 70, 8));
    // Deux positions au plus ont servi à s'en assurer ; toutes les suivantes sont dans la trace.
    const auNord = e.points.filter((p) => (p.lat - DEPART.lat) * M_PAR_DEG_LAT > 60).length;
    expect(auNord).toBeGreaterThanOrEqual(8);
    expect(e.sauts + e.recalages).toBeGreaterThanOrEqual(1);
    expect(e.sauts).toBeLessThanOrEqual(2);
    expect(distance(e.affichage!, position(0, 160, 70, 0))).toBeLessThan(1);
  });

  it('après un silence du GPS, la trace ne reprend que quand trois positions de suite sont d\'accord', () => {
    const e = new Enregistreur();
    versEst(e, 0, 10);
    const avant = e.points.length;
    const ici = { ...e.affichage! };
    // Trente secondes sans rien, puis le GPS revient 300 m plus loin.
    expect(e.ajouter(position(T0 + 40000, 380, 40, 8))).toBeNull();
    expect(e.ajouter(position(T0 + 41000, 388, 40, 8))).toBeNull();
    expect(e.affichage).toEqual(ici);
    expect(e.ajouter(position(T0 + 42000, 396, 40, 8))).not.toBeNull();
    // Les trois sont dans la trace : rien n'est perdu.
    expect(e.points.length).toBe(avant + 3);
    expect(distance(e.affichage!, position(0, 396, 40, 0))).toBeLessThan(1);
    expect(e.sauts).toBe(0);
    expect(e.recalages).toBe(0);
  });

  it('après un silence, une première position fausse de 60 m est écartée (vu sur le terrain au retour dans l\'appli)', () => {
    const e = new Enregistreur();
    versEst(e, 0, 10);
    // Retour dans l'appli à l'arrêt : une position à côté, puis les vraies.
    e.ajouter(position(T0 + 40000, 140, -45, 0, null, 12));
    for (let i = 41; i <= 46; i++) e.ajouter(position(T0 + i * 1000, 100, 0, 0, null));
    for (let i = 47; i <= 52; i++) e.ajouter(position(T0 + i * 1000, 100 + (i - 46) * 8, 0, 8));
    expect(e.sauts).toBe(1);
    // Aucun point de la trace n'est au sud de la rue : le zigzag n'y est pas.
    expect(Math.min(...e.points.map((p) => (p.lat - DEPART.lat) * M_PAR_DEG_LAT))).toBeGreaterThan(-2);
  });

  it('au tout début, une seule position ne suffit pas ; trois d\'accord, oui', () => {
    const e = new Enregistreur();
    expect(e.ajouter(position(T0, 0, 0, 0, null))).toBeNull();
    expect(e.ajouter(position(T0 + 1000, 0, 0, 0, null))).toBeNull();
    expect(e.points).toHaveLength(0);
    expect(e.affichage).toBeNull();
    expect(e.ajouter(position(T0 + 2000, 0, 0, 0, null))).not.toBeNull();
    expect(e.affichage).not.toBeNull();
  });

  it('un enregistrement arrêté tout de suite garde quand même ses deux premières positions', () => {
    const e = new Enregistreur();
    e.ajouter(position(T0, 0, 0, 6));
    e.ajouter(position(T0 + 1000, 6, 0, 6));
    e.terminer(T0 + 2000);
    expect(e.points).toHaveLength(2);
  });

  it('une position moyenne (30 m) ne sert pas tant que le GPS en donne de bonnes', () => {
    const e = new Enregistreur();
    versEst(e, 0, 10);
    const avant = e.points.length;
    e.ajouter(position(T0 + 11000, 88, 25, 8, 90, 30));
    expect(e.points).toHaveLength(avant);
    expect(e.rejetees).toBe(1);
    versEst(e, 12, 14);
    expect(plusAuNord(e)).toBeLessThan(1);
  });

  it('quand le GPS reste moyen plus de dix secondes, on s\'en sert faute de mieux', () => {
    const e = new Enregistreur();
    versEst(e, 0, 10);
    const avant = e.points.length;
    for (let i = 11; i <= 30; i++) e.ajouter(position(T0 + i * 1000, i * 8, 0, 8, 90, 35));
    // Les dix premières secondes sont ignorées, les suivantes prises.
    const prises = e.points.length - avant;
    expect(prises).toBeGreaterThanOrEqual(8);
    expect(prises).toBeLessThanOrEqual(11);
  });

  it('juste après un retour dans l\'appli, les positions moyennes sont ignorées même sans rien de mieux', () => {
    const e = new Enregistreur();
    versEst(e, 0, 10);
    const avant = e.points.length;
    for (let i = 40; i <= 45; i++) e.ajouter(position(T0 + i * 1000, 300 + i, 30, 0, null, 40));
    expect(e.points).toHaveLength(avant);
    for (let i = 46; i <= 48; i++) e.ajouter(position(T0 + i * 1000, 320, 0, 0, null, 6));
    expect(e.points.length).toBe(avant + 1);
    expect(distance(e.affichage!, position(0, 320, 0, 0))).toBeLessThan(1);
  });

  it('un arrêt en cours est clos quand le GPS se tait : au retour, le camion peut être ailleurs', () => {
    const e = new Enregistreur();
    versEst(e, 0, 10);
    for (let i = 11; i <= 30; i++) e.ajouter(position(T0 + i * 1000, 80, 0, 0, null));
    expect(e.aLArret).toBe(true);
    // Une minute de silence ; au retour il est 40 m plus loin, encore arrêté.
    for (let i = 90; i <= 100; i++) e.ajouter(position(T0 + i * 1000, 120, 0, 0, null));
    expect(e.arrets[0].fin).toBeLessThanOrEqual(T0 + 30000);
    expect(distance(e.affichage!, position(0, 120, 0, 0))).toBeLessThan(1);
    for (let i = 101; i <= 110; i++) e.ajouter(position(T0 + i * 1000, 120 + (i - 100) * 8, 0, 8));
    expect(e.arrets).toHaveLength(2);
    expect(distance(e.arrets[1], position(0, 120, 0, 0))).toBeLessThan(2);
  });

  it('une forte accélération ou un freinage sec ne sont pas pris pour un saut', () => {
    const e = new Enregistreur();
    let x = 0;
    let v = 0;
    for (let i = 0; i < 40; i++) {
      v = i < 10 ? v + 2.5 : i < 20 ? v : Math.max(0, v - 4);
      x += v;
      e.ajouter(position(T0 + i * 1000, x, 0, v));
    }
    expect(e.sauts).toBe(0);
    expect(e.recalages).toBe(0);
  });

  it('sans vitesse donnée par le GPS, rouler vite ne bloque pas l\'enregistrement', () => {
    const e = new Enregistreur();
    for (let i = 0; i <= 60; i++) e.ajouter(position(T0 + i * 1000, i * 22, 0, null, null));
    // Au pire un recalage au début, le temps de connaître la vitesse ; ensuite tout passe.
    expect(e.recalages).toBeLessThanOrEqual(1);
    expect(e.sauts).toBe(0);
    expect(e.distance).toBeGreaterThan(1300);
  });

  for (const gpsComplet of [true, false]) {
    // Sans vitesse donnée par le GPS, l'arrêt se déduit du seul déplacement : il n'est reconnu que si le tremblement reste petit.
    const ampleur = gpsComplet ? 6 : 2;
    it(`à l'arrêt, un GPS qui tremble de ${ampleur} m ne fait ni bouger le camion ni grossir la distance (${gpsComplet ? 'avec' : 'sans'} vitesse)`, () => {
      const e = new Enregistreur();
      for (let i = 0; i <= 10; i++) e.ajouter(position(T0 + i * 1000, i * 8, 0, gpsComplet ? 8 : null, gpsComplet ? 90 : null));
      const avant = e.distance;
      const places: { lat: number; lon: number }[] = [];
      const caps = new Set<number | null>();
      for (let i = 11; i <= 70; i++) {
        const dx = ampleur * Math.sin(i * 1.3);
        const dy = ampleur * Math.cos(i * 0.9);
        e.ajouter(position(T0 + i * 1000, 80 + dx, dy, gpsComplet ? 0 : null, null));
        if (i > 20) {
          places.push({ ...e.affichage! });
          caps.add(e.affichage!.cap);
        }
      }
      expect(e.aLArret).toBe(true);
      // Le camion dessiné ne s'écarte pas de plus de 3 m de sa place, et son cap ne tourne pas.
      const centre = position(0, 80, 0, 0);
      expect(Math.max(...places.map((p) => distance(p, centre)))).toBeLessThan(3);
      expect([...caps]).toHaveLength(1);
      expect(e.distance - avant).toBeLessThan(8);
      // Un point toutes les 5 s environ, pas un par tremblement.
      expect(e.points.filter((p) => p.t > T0 + 20000).length).toBeLessThanOrEqual(11);
      // Puis il repart : un seul arrêt.
      for (let i = 71; i <= 80; i++) e.ajouter(position(T0 + i * 1000, 80 + (i - 70) * 8, 0, gpsComplet ? 8 : null, gpsComplet ? 90 : null));
      expect(e.arrets).toHaveLength(1);
    });
  }

  it('à l\'arrêt, une dérive de 20 m avec une vitesse nulle ne coupe pas l\'arrêt en deux', () => {
    const e = new Enregistreur();
    versEst(e, 0, 10);
    for (let i = 11; i <= 50; i++) e.ajouter(position(T0 + i * 1000, 80 + Math.min(20, (i - 11) * 0.7), 0, 0, null));
    versEst(e, 51, 60);
    expect(e.arrets).toHaveLength(1);
    expect(e.arrets[0].fin - e.arrets[0].debut).toBeGreaterThan(30000);
  });
});

describe('bac à gauche, bac à droite', () => {
  it('un appui note le côté, avec le cap du camion', () => {
    const e = new Enregistreur();
    expect(e.basculerCollecte(T0, 'droite')).toBeNull();
    const c = new Camion(e).rouler(10, 6, 90).attendre(6);
    expect(e.basculerCollecte(c.t, 'droite')).toBe(true);
    expect(e.marques).toHaveLength(1);
    expect(e.marques[0]).toMatchObject({ type: 'collecte-droite', cap: 90 });
    expect(e.cotesIci(c.t)).toEqual({ gauche: false, droite: true });
  });

  it('les deux côtés au même arrêt, puis les boutons s\'éteignent quand le camion avance', () => {
    const e = new Enregistreur();
    const c = new Camion(e).rouler(10, 6, 90).attendre(6);
    e.basculerCollecte(c.t, 'gauche');
    e.basculerCollecte(c.t + 1000, 'droite');
    expect(e.cotesIci(c.t + 1000)).toEqual({ gauche: true, droite: true });
    c.rouler(5, 6, 90);
    expect(e.cotesIci(c.t)).toEqual({ gauche: false, droite: false });
    expect(e.marques.map((m) => m.type)).toEqual(['collecte-gauche', 'collecte-droite']);
  });

  it('un deuxième appui sur le même bouton, au même endroit, annule', () => {
    const e = new Enregistreur();
    const c = new Camion(e).rouler(10, 6, 90).attendre(6);
    expect(e.basculerCollecte(c.t, 'gauche')).toBe(true);
    expect(e.basculerCollecte(c.t + 2000, 'gauche')).toBe(false);
    expect(e.marques).toHaveLength(0);
    // Plus loin, le même bouton note un nouveau bac au lieu d'annuler l'ancien.
    expect(e.basculerCollecte(c.t + 3000, 'gauche')).toBe(true);
    c.rouler(6, 6, 90).attendre(6);
    expect(e.basculerCollecte(c.t, 'gauche')).toBe(true);
    expect(e.marques).toHaveLength(2);
  });
});

describe('bacs dans un fichier de trace', () => {
  it('le côté et le cap font l\'aller-retour par un fichier', async () => {
    const journal = new JournalTraces(new StockageMemoire());
    const e = new Enregistreur();
    const c = new Camion(e).rouler(20, 6, 90).attendre(6);
    e.basculerCollecte(c.t, 'droite');
    c.rouler(20, 6, 90).attendre(6);
    e.basculerCollecte(c.t, 'gauche');
    e.terminer(c.t);
    const origine = await journal.creer(T0);
    await journal.ajouter(origine, e.points.slice(0), e, c.t);
    await journal.clore(origine, c.t);
    const { texte } = await journal.exporter(origine);
    const copie = await new JournalTraces(new StockageMemoire()).importer(texte);
    expect(copie.marques).toEqual(e.marques);
    expect(copie.marques!.map((m) => [m.type, m.cap])).toEqual([
      ['collecte-droite', 90],
      ['collecte-gauche', 90],
    ]);
  });

  it('un cap impossible dans un fichier est ignoré', async () => {
    const f = await new JournalTraces(new StockageMemoire()).importer(
      JSON.stringify({
        format: 'tournees-trace',
        version: 1,
        debut: '2026-12-31T04:00:00.000Z',
        points: [
          [0, 45.1885, 5.7245, 5, 6, 90],
          [1, 45.1885, 5.7246, 5, 6, 90],
        ],
        marques: [
          { s: 1, lat: 45.1885, lon: 5.7246, type: 'collecte-gauche', cap: 725 },
          { s: 1, lat: 45.1885, lon: 5.7246, type: 'collecte-droite', cap: '90' },
        ],
      }),
    );
    expect(f.marques).toEqual([
      { t: f.debut + 1000, lat: 45.1885, lon: 5.7246, type: 'collecte-gauche' },
      { t: f.debut + 1000, lat: 45.1885, lon: 5.7246, type: 'collecte-droite' },
    ]);
  });
});

describe('fin de tour', () => {
  it('les fins de tour se numérotent toutes seules', () => {
    const e = new Enregistreur();
    const c = new Camion(e).rouler(20, 6, 90).attendre(6);
    expect(e.prochainTour).toBe(1);
    const premiere = e.marquer(c.t, 'fin-tour')!;
    expect(premiere.numero).toBe(1);
    expect(texteMarque(premiere)).toBe('Fin du 1er tour');
    c.rouler(30, 6, 90).attendre(6);
    expect(texteMarque(e.marquer(c.t, 'fin-tour')!)).toBe('Fin du 2e tour');
    c.rouler(30, 6, 90).attendre(6);
    expect(texteMarque(e.marquer(c.t, 'fin-tour')!)).toBe('Fin du 3e tour');
    expect(e.prochainTour).toBe(4);
  });

  it('une fin de tour posée par erreur s\'enlève, et la suivante reprend le bon numéro', () => {
    const e = new Enregistreur();
    const c = new Camion(e).rouler(20, 6, 90).attendre(6);
    e.basculerCollecte(c.t, 'droite');
    const erreur = e.marquer(c.t + 1000, 'fin-tour')!;
    // La marque qu'on peut enlever est la fin de tour, pas le bac.
    expect(e.marqueIci(c.t + 2000)).toBe(erreur);
    e.enlever(erreur);
    expect(e.prochainTour).toBe(1);
    expect(e.marques.map((m) => m.type)).toEqual(['collecte-droite']);
    expect(e.marqueIci(c.t + 3000)).toBeUndefined();
    // Plus loin, il n'y a plus rien à enlever ici : la marque d'avant est derrière.
    e.marquer(c.t + 4000, 'danger');
    c.rouler(10, 6, 90);
    expect(e.marqueIci(c.t)).toBeUndefined();
  });

  it('le numéro du tour fait l\'aller-retour par un fichier', async () => {
    const journal = new JournalTraces(new StockageMemoire());
    const e = new Enregistreur();
    const c = new Camion(e).rouler(20, 6, 90).attendre(6);
    e.marquer(c.t, 'fin-tour');
    c.rouler(20, 6, 90).attendre(6);
    e.marquer(c.t, 'fin-tour');
    e.terminer(c.t);
    const origine = await journal.creer(T0);
    await journal.ajouter(origine, e.points.slice(0), e, c.t);
    await journal.clore(origine, c.t);
    const copie = await new JournalTraces(new StockageMemoire()).importer((await journal.exporter(origine)).texte);
    expect(copie.marques!.map(texteMarque)).toEqual(['Fin du 1er tour', 'Fin du 2e tour']);
  });
});

describe('passages : les fois où la tournée a été refaite', () => {
  it('chaque passage est gardé dans la fiche, et fait la durée habituelle avec l\'enregistrement', async () => {
    const stockage = new StockageMemoire();
    const journal = new JournalTraces(stockage);
    const e = new Enregistreur();
    const c = new Camion(e).rouler(600, 6, 90);
    e.terminer(c.t);
    const fiche = await journal.creer(T0);
    await journal.ajouter(fiche, e.points.slice(0), e, c.t);
    await journal.clore(fiche, c.t);
    expect(dureesConnues(fiche)).toEqual([600]);

    await journal.ajouterPassage(fiche, { debut: T0 + 86_400_000, dureeS: 660 });
    await journal.ajouterPassage(fiche, { debut: T0 + 2 * 86_400_000, dureeS: 630 });
    // Relue depuis le téléphone, la fiche a toujours ses passages.
    const relue = (await new JournalTraces(stockage).lister())[0];
    expect(dureesConnues(relue)).toEqual([600, 660, 630]);

    // Et ils voyagent avec le fichier.
    const copie = await new JournalTraces(new StockageMemoire()).importer((await journal.exporter(fiche)).texte);
    expect(copie.passages).toEqual([
      { debut: T0 + 86_400_000, dureeS: 660 },
      { debut: T0 + 2 * 86_400_000, dureeS: 630 },
    ]);
  });

  it('des passages absurdes dans un fichier sont ignorés', async () => {
    const f = await new JournalTraces(new StockageMemoire()).importer(
      JSON.stringify({
        format: 'tournees-trace',
        version: 1,
        debut: '2026-12-31T04:00:00.000Z',
        points: [
          [0, 45.1885, 5.7245, 5, 6, 90],
          [1, 45.1885, 5.7246, 5, 6, 90],
        ],
        passages: [{ debut: 'hier', dureeS: 600 }, { debut: '2027-01-02T04:00:00.000Z', dureeS: -5 }, { debut: '2027-01-03T04:00:00.000Z', dureeS: 18000 }, 'x'],
      }),
    );
    expect(f.passages).toEqual([{ debut: Date.parse('2027-01-03T04:00:00.000Z'), dureeS: 18000 }]);
  });
});

describe('position très floue au retour dans l\'appli', () => {
  it('n\'est pas enregistrée et ne déplace pas le camion ; la vraie position reprend ensuite, même loin', () => {
    const e = new Enregistreur();
    const c = new Camion(e).rouler(10, 6, 90);
    const avant = { ...e.affichage! };
    const points = e.points.length;
    // À 2 km de là, à 2 km près : l'iPhone n'a pas encore retrouvé les satellites.
    e.ajouter({ lat: c.lat + 0.018, lon: c.lon + 0.01, precision: 2095, cap: null, vitesse: null, horodatage: c.t + 1000 });
    e.ajouter({ lat: c.lat + 0.017, lon: c.lon + 0.011, precision: 1400, cap: null, vitesse: null, horodatage: c.t + 2000 });
    expect(e.affichage).toEqual(avant);
    expect(e.points).toHaveLength(points);
    expect(e.rejetees).toBe(2);
    // Vingt secondes plus tard, le GPS est revenu : le camion a fait 150 m entre-temps. Trois positions d'accord, et il y est.
    const vraie = (i: number) => ({ lat: c.lat, lon: c.lon + (150 + i * 6) / mParDegLon(c.lat), precision: 6, cap: 90, vitesse: 6, horodatage: c.t + 20000 + i * 1000 });
    e.ajouter(vraie(0));
    e.ajouter(vraie(1));
    expect(e.affichage).toEqual(avant);
    expect(e.ajouter(vraie(2))).not.toBeNull();
    expect(distance(e.affichage!, vraie(2))).toBeLessThan(1);
    expect(e.sauts).toBe(0);
  });
});

describe('jours d\'une tournée dans la fiche', () => {
  it('les jours sont rangés, gardés sur le téléphone et voyagent avec le fichier', async () => {
    const stockage = new StockageMemoire();
    const journal = new JournalTraces(stockage);
    const e = new Enregistreur();
    const c = new Camion(e).rouler(30, 6, 90);
    e.terminer(c.t);
    const fiche = await journal.creer(T0);
    await journal.ajouter(fiche, e.points.slice(0), e, c.t);
    await journal.clore(fiche, c.t);
    await journal.planifier(fiche, [4, 1, 4]);
    expect((await new JournalTraces(stockage).lister())[0].jours).toEqual([1, 4]);
    const copie = await new JournalTraces(new StockageMemoire()).importer((await journal.exporter(fiche)).texte);
    expect(copie.jours).toEqual([1, 4]);
    // Sans jour, la fiche n'en porte pas.
    await journal.planifier(fiche, []);
    expect((await new JournalTraces(stockage).lister())[0].jours).toBeUndefined();
  });
});

describe('marche arrière en un appui', () => {
  it('un appui la note ici, un deuxième l\'enlève, et plus loin c\'en est une autre', () => {
    const e = new Enregistreur();
    expect(e.basculerRecul(T0)).toBeNull();
    const c = new Camion(e).rouler(10, 6, 90).attendre(6);
    expect(e.reculNote(c.t)).toBe(false);
    expect(e.basculerRecul(c.t)).toBe(true);
    expect(e.reculNote(c.t + 1000)).toBe(true);
    expect(e.marques.map(texteMarque)).toEqual(['Marche arrière']);
    expect(e.basculerRecul(c.t + 2000)).toBe(false);
    expect(e.marques).toHaveLength(0);
    e.basculerRecul(c.t + 3000);
    c.rouler(8, 6, 90).attendre(6);
    expect(e.reculNote(c.t)).toBe(false);
    expect(e.basculerRecul(c.t)).toBe(true);
    expect(e.marques).toHaveLength(2);
    // Elle ne se mélange pas avec les bacs, ni avec ce qu'on enlève depuis « Marquer ici ».
    e.basculerCollecte(c.t, 'droite');
    expect(e.marqueIci(c.t)).toBeUndefined();
    expect(e.cotesIci(c.t)).toEqual({ gauche: false, droite: true });
  });
});
