import { describe, expect, it } from 'vitest';
import { jourDe, joursLisibles, joursPropres, ordreAccueil, tourneeDuJour } from '../src/trace/jours';

const jeudi = new Date(2026, 11, 31, 5, 0, 0).getTime();
const JOUR = 86_400_000;

describe('jours de la semaine d\'une tournée', () => {
  it('le 31 décembre 2026 est un jeudi ; le lundi vaut 1 et le dimanche 7', () => {
    expect(jourDe(jeudi)).toBe(4);
    expect(jourDe(jeudi - 3 * JOUR)).toBe(1);
    expect(jourDe(jeudi + 3 * JOUR)).toBe(7);
  });

  it('écrit les jours en clair', () => {
    expect(joursLisibles([])).toBe('');
    expect(joursLisibles([4])).toBe('jeudi');
    expect(joursLisibles([4, 1])).toBe('lundi et jeudi');
    expect(joursLisibles([2, 3, 5])).toBe('mardi, mercredi et vendredi');
    expect(joursLisibles([1, 2, 3, 4, 5, 6, 7])).toBe('tous les jours');
  });

  it('nettoie une liste de jours venue d\'un fichier', () => {
    expect(joursPropres([4, 1, 4, 9, 0, 2.5, '3', null])).toEqual([1, 4]);
    expect(joursPropres('lundi')).toEqual([]);
  });

  it('trouve la tournée du jour : celle prévue ce jour-là, la plus récente s\'il y en a deux', () => {
    const grises = { debut: jeudi - 7 * JOUR, jours: [1, 4], nom: 'Grises' };
    const grisesRefaite = { debut: jeudi - 3 * JOUR, jours: [1, 4], nom: 'Grises, refaite' };
    const vertes = { debut: jeudi - 2 * JOUR, jours: [2, 5], nom: 'Vertes' };
    const sansJour = { debut: jeudi - JOUR, nom: 'Essai' };
    const toutes = [grises, vertes, sansJour, grisesRefaite];
    expect(tourneeDuJour(toutes, jeudi)?.nom).toBe('Grises, refaite');
    expect(tourneeDuJour(toutes, jeudi + JOUR)?.nom).toBe('Vertes');
    // Le mercredi, aucune tournée n'est encore enregistrée.
    expect(tourneeDuJour(toutes, jeudi - JOUR)).toBeNull();
    // À l'accueil : celles du jour en premier, puis les plus récentes.
    expect(ordreAccueil(toutes, jeudi).map((f) => f.nom)).toEqual(['Grises, refaite', 'Grises', 'Essai', 'Vertes']);
  });
});
