import { describe, expect, it } from 'vitest';
import { IndexLimites, SuiviLimite, controlerLimites, decoderLimites, type Voie } from '../src/carte/limites';
import { chargerLimites } from '../src/carte/limites-source';
import type { Stockage } from '../src/services/stockage';
// La fabrication du fichier, telle qu'elle tourne à la mise en ligne.
// @ts-expect-error : module JavaScript sans types.
import { construireLimites, limiteDe, question } from '../outils/limites-osm.mjs';

const LAT = 45.19;
const LON = 5.72;
const M = 1 / 111195;
const versLEst = (m: number) => LON + (m * M) / Math.cos((LAT * Math.PI) / 180);

// Un boulevard d'ouest en est (50), croisé par une petite rue du sud au nord (30), et une contre-allée 25 m au nord (20).
const boulevard = { type: 'way', tags: { highway: 'primary', maxspeed: '50' }, geometry: [-300, -100, 0, 100, 300].map((x) => ({ lat: LAT, lon: versLEst(x) })) };
const petiteRue = { type: 'way', tags: { highway: 'residential', maxspeed: '30' }, geometry: [-200, -50, 0, 50, 200].map((y) => ({ lat: LAT + y * M, lon: LON })) };
const contreAllee = { type: 'way', tags: { highway: 'living_street' }, geometry: [-300, 300].map((x) => ({ lat: LAT + 25 * M, lon: versLEst(x) })) };
const sansLimite = { type: 'way', tags: { highway: 'residential' }, geometry: [{ lat: LAT + 0.01, lon: LON }, { lat: LAT + 0.011, lon: LON }] };
const piste = { type: 'way', tags: { highway: 'cycleway', maxspeed: '20' }, geometry: [{ lat: LAT, lon: LON }, { lat: LAT + 0.001, lon: LON }] };
const elements = [boulevard, petiteRue, contreAllee, sansLimite, piste];
const { fichier, bilan } = construireLimites(elements, [5.55, 45, 5.95, 45.35], '2026-12-31');
const voies: Voie[] = decoderLimites(JSON.parse(JSON.stringify(fichier)));

describe('la limite d\'une voie d\'après OpenStreetMap', () => {
  it('lit les nombres, avec ou sans unité', () => {
    expect(limiteDe({ highway: 'residential', maxspeed: '30' })).toBe(30);
    expect(limiteDe({ highway: 'primary', maxspeed: '50 km/h' })).toBe(50);
    expect(limiteDe({ highway: 'motorway', maxspeed: '130' })).toBe(130);
  });
  it('connaît les limites données par un mot, en France', () => {
    expect(limiteDe({ highway: 'tertiary', maxspeed: 'FR:urban' })).toBe(50);
    expect(limiteDe({ highway: 'residential', 'zone:maxspeed': 'FR:30' })).toBe(30);
    expect(limiteDe({ highway: 'residential', 'source:maxspeed': 'FR:zone30' })).toBe(30);
    expect(limiteDe({ highway: 'living_street' })).toBe(20);
  });
  it('ne devine rien : pas d\'étiquette, pas de limite', () => {
    expect(limiteDe({ highway: 'residential' })).toBeNull();
    expect(limiteDe({ highway: 'primary', maxspeed: 'signals' })).toBeNull();
    expect(limiteDe({ highway: 'primary', maxspeed: 'none' })).toBeNull();
    expect(limiteDe({ highway: 'primary', maxspeed: '30 mph' })).toBeNull();
    expect(limiteDe({ highway: 'primary', maxspeed: '900' })).toBeNull();
    expect(limiteDe(undefined)).toBeNull();
  });
  it('laisse de côté ce qui n\'est pas une voie pour camion', () => {
    expect(limiteDe({ highway: 'cycleway', maxspeed: '20' })).toBeNull();
    expect(limiteDe({ highway: 'footway', maxspeed: '10' })).toBeNull();
    expect(limiteDe({ maxspeed: '50' })).toBeNull();
  });
  it('prend la limite des poids lourds quand elle est plus basse', () => {
    expect(limiteDe({ highway: 'trunk', maxspeed: '90', 'maxspeed:hgv': '80' })).toBe(80);
    expect(limiteDe({ highway: 'trunk', maxspeed: '70', 'maxspeed:hgv': '80' })).toBe(70);
  });
  it('pose la question sur la bonne zone, dans l\'ordre sud, ouest, nord, est', () => {
    expect(question([5.55, 45, 5.95, 45.35])).toContain('[bbox:45,5.55,45.35,5.95]');
  });
});

describe('le fichier des limitations', () => {
  it('ne garde que les voies qui ont une limite, et compte ce qu\'il a fait', () => {
    expect(bilan).toMatchObject({ voies: 3, sansLimite: 2, parLimite: { 50: 1, 30: 1, 20: 1 } });
    expect(fichier.format).toBe('tournees-limites');
    // Une limite, un premier point entier, puis de petits écarts : le fichier reste léger.
    expect(fichier.voies[0][0]).toBe(50);
    expect(Math.abs(fichier.voies[0][3])).toBeLessThan(400);
  });
  it('se relit au mètre près', () => {
    expect(voies).toHaveLength(3);
    expect(voies[0].limite).toBe(50);
    expect(voies[0].points).toHaveLength(5);
    expect(voies[0].points[0][0]).toBeCloseTo(versLEst(-300), 5);
    expect(voies[0].points[4][1]).toBeCloseTo(LAT, 5);
  });
  it('refuse un fichier qui n\'en est pas un, et saute les lignes abîmées', () => {
    expect(() => decoderLimites({ format: 'autre' })).toThrow();
    expect(() => decoderLimites(null)).toThrow();
    const abime = { ...fichier, voies: [[50, 1, 2], [300, 1, 2, 3, 4], [30, 572000, 4519000, 10, 0], ['x'], [30, 572000, 4519000, 'a', 0]] };
    expect(decoderLimites(abime)).toHaveLength(1);
  });
  it('se contrôle lui-même : chaque voie tirée rend sa propre limite', () => {
    expect(controlerLimites(voies)).toEqual({ tirages: 3, retrouvees: 3 });
  });
});

describe('la limite là où roule le camion', () => {
  const index = new IndexLimites(voies);
  it('sur le boulevard, c\'est 50 ; dans la petite rue, c\'est 30', () => {
    expect(index.chercher({ lat: LAT + 3 * M, lon: versLEst(150) }, 90)?.limite).toBe(50);
    expect(index.chercher({ lat: LAT + 120 * M, lon: versLEst(4) }, 0)?.limite).toBe(30);
  });
  it('au carrefour, c\'est le sens de marche qui départage', () => {
    const carrefour = { lat: LAT + 2 * M, lon: versLEst(2) };
    expect(index.chercher(carrefour, 92)?.limite).toBe(50);
    expect(index.chercher(carrefour, 268)?.limite).toBe(50);
    expect(index.chercher(carrefour, 3)?.limite).toBe(30);
    expect(index.chercher(carrefour, 184)?.limite).toBe(30);
  });
  it('entre le boulevard et sa contre-allée, c\'est la plus proche', () => {
    expect(index.chercher({ lat: LAT + 8 * M, lon: versLEst(200) }, 90)?.limite).toBe(50);
    expect(index.chercher({ lat: LAT + 20 * M, lon: versLEst(200) }, 90)?.limite).toBe(20);
  });
  it('loin de toute voie connue, pas de limite', () => {
    expect(index.chercher({ lat: LAT + 60 * M, lon: versLEst(150) }, 90)).toBeNull();
    expect(index.chercher({ lat: 45.3, lon: 5.9 }, 90)).toBeNull();
    // La rue sans étiquette n'est pas dans le fichier : rien non plus.
    expect(index.chercher({ lat: LAT + 0.0105, lon: LON }, 0)).toBeNull();
  });
  it('sans sens de marche, la plus proche l\'emporte', () => {
    expect(index.chercher({ lat: LAT + 1 * M, lon: versLEst(10) }, null)?.limite).toBe(50);
  });
});

describe('le panneau ne clignote pas', () => {
  it('affiche tout de suite la première limite, et attend une confirmation pour en changer', () => {
    const s = new SuiviLimite();
    expect(s.maj(50)).toBe(50);
    // Une rue croisée, vue une seule fois : le panneau ne bouge pas.
    expect(s.maj(30)).toBe(50);
    expect(s.maj(50)).toBe(50);
    // On a vraiment tourné : deux fois de suite, le panneau change.
    expect(s.maj(30)).toBe(50);
    expect(s.maj(30)).toBe(30);
  });
  it('ne s\'efface qu\'après quatre recherches sans rien, puis repart de zéro', () => {
    const s = new SuiviLimite();
    s.maj(50);
    expect(s.maj(null)).toBe(50);
    expect(s.maj(null)).toBe(50);
    expect(s.maj(null)).toBe(50);
    expect(s.maj(null)).toBeNull();
    expect(s.maj(70)).toBe(70);
    s.oublier();
    expect(s.maj(null)).toBeNull();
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

describe('les limitations sur le téléphone', () => {
  const T0 = new Date(2026, 11, 31).getTime();
  const JOUR = 86_400_000;
  it('la première fois, elles viennent du site et sont gardées ; ensuite elles servent sans réseau', async () => {
    const stockage = new StockageMemoire();
    let appels = 0;
    const chercher = async () => {
      appels += 1;
      return fichier;
    };
    const index = await chargerLimites(stockage, 'grenoble', 'carte/limites.json', { maintenant: T0, chercher });
    expect(index?.chercher({ lat: LAT, lon: versLEst(150) }, 90)?.limite).toBe(50);
    expect(appels).toBe(1);
    // Le lendemain, sans réseau : rien n'est demandé au site, et le panneau marche.
    const horsLigne = await chargerLimites(stockage, 'grenoble', 'carte/limites.json', { maintenant: T0 + JOUR, enLigne: false, chercher });
    expect(horsLigne?.chercher({ lat: LAT, lon: versLEst(150) }, 90)?.limite).toBe(50);
    expect(appels).toBe(1);
    // Avec du réseau mais des données récentes : pas besoin non plus.
    await chargerLimites(stockage, 'grenoble', 'carte/limites.json', { maintenant: T0 + 3 * JOUR, chercher });
    expect(appels).toBe(1);
    // Au bout de deux semaines, elles sont reprises sur le site.
    await chargerLimites(stockage, 'grenoble', 'carte/limites.json', { maintenant: T0 + 15 * JOUR, chercher });
    expect(appels).toBe(2);
  });
  it('si le site n\'a pas le fichier, l\'appli fait sans, ou avec ce qu\'elle a déjà', async () => {
    const stockage = new StockageMemoire();
    const panne = async () => {
      throw new Error('réponse 404');
    };
    expect(await chargerLimites(stockage, 'grenoble', 'x', { maintenant: T0, chercher: panne })).toBeNull();
    expect(await chargerLimites(stockage, 'grenoble', 'x', { maintenant: T0, chercher: async () => ({ format: 'autre' }) })).toBeNull();
    await chargerLimites(stockage, 'grenoble', 'x', { maintenant: T0, chercher: async () => fichier });
    // Deux semaines plus tard le site est en panne : les anciennes servent encore.
    const index = await chargerLimites(stockage, 'grenoble', 'x', { maintenant: T0 + 20 * JOUR, chercher: panne });
    expect(index?.morceaux).toBeGreaterThan(0);
  });
});
