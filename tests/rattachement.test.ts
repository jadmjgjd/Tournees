import { describe, expect, it } from 'vitest';
import type { Stockage } from '../src/services/stockage';
import { JournalTraces } from '../src/trace/journal';
import { valableLeJour } from '../src/trace/jours';
import { carreAutour, marqueDeRue, pointLePlusProche, ruesAjoutees } from '../src/trace/rattachement';
import { distance, texteMarque, type Marque, type PointTrace } from '../src/trace/trace';
import { dureeRonde } from '../src/guidage/temps';

// Une tournée toute droite vers le nord, un point tous les 10 m environ, un par seconde.
const T0 = new Date(2026, 11, 31, 5, 0, 0).getTime();
const LAT = 45.19;
const LON = 5.72;
const M = 1 / 111195;
const trace: PointTrace[] = Array.from({ length: 101 }, (_, i) => ({ t: T0 + i * 1000, lat: LAT + i * 10 * M, lon: LON, p: 5, v: 10, c: 0 }));

// Une rue qui part vers l'est à 500 m du départ, longue de 200 m.
const auCarrefour = { lat: LAT + 500 * M, lon: LON };
const versLEst = (metres: number): [number, number] => [LON + (metres * M) / Math.cos((LAT * Math.PI) / 180), LAT + 500 * M];
const rue = { nom: 'Rue des Lilas', lat: LAT + 500 * M, lon: versLEst(120)[0], sommets: [versLEst(15), versLEst(100), versLEst(200)] };

describe('rattacher au parcours une rue ajoutée à la main', () => {
  it('trouve le moment de la tournée où l\'on passe au plus près de la rue', () => {
    const proche = pointLePlusProche(trace, rue.sommets);
    expect(proche).not.toBeNull();
    expect(distance(proche!.point, auCarrefour)).toBeLessThan(6);
    expect(proche!.metres).toBeGreaterThan(10);
    expect(proche!.metres).toBeLessThan(20);
    expect(pointLePlusProche([], rue.sommets)).toBeNull();
    expect(pointLePlusProche(trace, [])).toBeNull();
  });

  it('pose la marque à l\'endroit touché, datée du passage au carrefour, avec le nom de la rue', () => {
    const m = marqueDeRue(trace, rue);
    expect(m).not.toBeNull();
    expect(m!.type).toBe('rue-a-ajouter');
    expect(m!.note).toBe('Rue des Lilas');
    expect(m!.jours).toBeUndefined();
    expect(distance(m!, rue)).toBeLessThan(1);
    // Le passage au carrefour : 500 m après le départ, à 10 m par seconde.
    expect(Math.abs(m!.t - (T0 + 50_000))).toBeLessThanOrEqual(1000);
  });

  it('quand la tournée croise la rue deux fois, le rappel se fait au passage le plus proche de l\'endroit touché', () => {
    // La tournée monte vers le nord, tourne, et redescend 300 m plus à l'est : elle croise la rue des Lilas deux fois.
    const versLEstDe = (m: number) => LON + (m * M) / Math.cos((LAT * Math.PI) / 180);
    const retour: PointTrace[] = Array.from({ length: 101 }, (_, i) => ({ t: T0 + (200 + i) * 1000, lat: LAT + (1000 - i * 10) * M, lon: versLEstDe(300), p: 5, v: 10, c: 180 }));
    const boucle = [...trace, ...retour];
    const longue = { nom: 'Rue des Lilas', sommets: [versLEst(-50), versLEst(100), versLEst(200), versLEst(350)] };
    // Touchée près du premier passage : rappel à l'aller, 50 s après le départ.
    const aller = marqueDeRue(boucle, { ...longue, lat: LAT + 500 * M, lon: versLEstDe(40) })!;
    expect(Math.abs(aller.t - (T0 + 50_000))).toBeLessThanOrEqual(2000);
    // Touchée près du second passage : rappel au retour, 250 s après le départ.
    const auRetour = marqueDeRue(boucle, { ...longue, lat: LAT + 500 * M, lon: versLEstDe(260) })!;
    expect(Math.abs(auRetour.t - (T0 + 250_000))).toBeLessThanOrEqual(2000);
  });

  it('une voie sans nom se rattache par l\'endroit touché ; une rue trop loin de la tournée est refusée', () => {
    const sansNom = marqueDeRue(trace, { nom: null, lat: rue.lat, lon: rue.lon, sommets: [] });
    expect(sansNom?.note).toBeUndefined();
    expect(Math.abs(sansNom!.t - (T0 + 50_000))).toBeLessThanOrEqual(1000);
    const loin = { nom: 'Rue Lointaine', lat: LAT + 5000 * M, lon: LON + 0.05, sommets: [[LON + 0.05, LAT + 5000 * M] as [number, number]] };
    expect(marqueDeRue(trace, loin)).toBeNull();
  });

  it('une rue peut ne valoir que certains jours : le lundi oui, le jeudi non', () => {
    const m = marqueDeRue(trace, rue, [1])!;
    expect(m.jours).toEqual([1]);
    const jeudi = new Date(2026, 11, 31, 5, 0, 0).getTime();
    const lundi = new Date(2027, 0, 4, 5, 0, 0).getTime();
    expect(valableLeJour(m, jeudi)).toBe(false);
    expect(valableLeJour(m, lundi)).toBe(true);
    // Sans jours : elle vaut tous les jours.
    expect(valableLeJour(marqueDeRue(trace, rue)!, jeudi)).toBe(true);
    expect(valableLeJour({ jours: [] }, jeudi)).toBe(true);
  });

  it('écrit la marque en clair, avec le nom de la rue et ses jours', () => {
    expect(texteMarque({ type: 'rue-a-ajouter' })).toBe('Rue à ajouter ici');
    expect(texteMarque({ type: 'rue-a-ajouter', note: 'Rue des Lilas' })).toBe('Rue à ajouter : Rue des Lilas');
    expect(texteMarque({ type: 'rue-a-ajouter', note: 'Rue des Lilas', jours: [1] })).toBe('Rue à ajouter : Rue des Lilas (lundi)');
  });

  it('ne surligne que la rue touchée : son nom, et un carré autour de l\'endroit', () => {
    const marques: Marque[] = [marqueDeRue(trace, rue)!, { t: T0, lat: LAT, lon: LON, type: 'danger' }, marqueDeRue(trace, { ...rue, nom: null })!];
    const rues = ruesAjoutees(marques);
    expect(rues).toHaveLength(1);
    expect(rues[0].nom).toBe('Rue des Lilas');
    expect(ruesAjoutees(undefined)).toEqual([]);
    const carre = carreAutour(rues[0], 1200).coordinates[0];
    expect(carre).toHaveLength(5);
    expect(carre[0]).toEqual(carre[4]);
    // Le carré fait bien 2,4 km de côté, dans les deux sens.
    expect(distance({ lat: carre[0][1], lon: carre[0][0] }, { lat: carre[1][1], lon: carre[1][0] })).toBeCloseTo(2400, -1);
    expect(distance({ lat: carre[1][1], lon: carre[1][0] }, { lat: carre[2][1], lon: carre[2][0] })).toBeCloseTo(2400, -1);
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

describe('rues ajoutées dans le journal', () => {
  it('ajoute une rue à une tournée déjà enregistrée, la garde à l\'envoi et à la réception, puis l\'enlève', async () => {
    const stockage = new StockageMemoire();
    const journal = new JournalTraces(stockage);
    const fiche = await journal.creer(T0);
    await journal.ajouter(fiche, trace, { arrets: [], demiTours: [], distance: 1000, rues: [], marques: [{ t: T0 + 90_000, lat: LAT + 900 * M, lon: LON, type: 'danger' }] } as never, T0 + 100_000);
    await journal.clore(fiche, T0 + 100_000);

    const marque = marqueDeRue(trace, rue, [1])!;
    await journal.ajouterMarque(fiche, marque);
    // Relue depuis le stockage : la rue y est, rangée à sa place dans le temps.
    const [relue] = await journal.lister();
    expect(relue.marques?.map((m) => m.type)).toEqual(['rue-a-ajouter', 'danger']);
    expect(relue.marques?.[0]).toMatchObject({ note: 'Rue des Lilas', jours: [1] });

    // Envoyée puis reçue sur un autre téléphone : rien ne se perd.
    const { texte } = await journal.exporter(relue);
    const ailleurs = new JournalTraces(new StockageMemoire());
    const recue = await ailleurs.importer(texte);
    expect(recue.marques?.[0]).toMatchObject({ type: 'rue-a-ajouter', note: 'Rue des Lilas', jours: [1] });
    expect(recue.marques?.[1].jours).toBeUndefined();

    await journal.enleverMarque(relue, relue.marques![0]);
    const [apres] = await journal.lister();
    expect(apres.marques?.map((m) => m.type)).toEqual(['danger']);
  });
});

describe('durée annoncée d\'avance', () => {
  it('arrondit aux cinq minutes au-delà de vingt minutes', () => {
    expect(dureeRonde(2 * 3600 + 43 * 60 + 17)).toBe('2 h 45');
    expect(dureeRonde(58 * 60)).toBe('1 h 00');
    expect(dureeRonde(22 * 60)).toBe('20 min');
    expect(dureeRonde(12 * 60 + 20)).toBe('12 min');
    expect(dureeRonde(0)).toBe('0 min');
  });
});
