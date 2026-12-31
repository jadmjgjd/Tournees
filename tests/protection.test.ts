import { describe, expect, it } from 'vitest';
import { navigationPrivee, type Stockage } from '../src/services/stockage';
import { JournalTraces } from '../src/trace/journal';

describe('navigation privée', () => {
  it('reconnaît le refus de Safari en navigation privée', async () => {
    const safariPrive = { getDirectory: () => Promise.reject(new Error('The operation failed for an unknown transient reason (e.g. out of memory).')) };
    expect(await navigationPrivee(safariPrive)).toBe(true);
  });
  it('reconnaît le refus de Firefox en navigation privée', async () => {
    const erreur = Object.assign(new Error('Security error when calling GetDirectory'), { name: 'SecurityError' });
    expect(await navigationPrivee({ getDirectory: () => Promise.reject(erreur) })).toBe(true);
  });
  it('en navigation ordinaire, ou dans le doute, ne donne pas l\'alerte', async () => {
    expect(await navigationPrivee({ getDirectory: () => Promise.resolve({}) })).toBe(false);
    // Un navigateur sans dossier de fichiers, ou une panne sans rapport : on ne sait pas, donc pas d'alerte.
    expect(await navigationPrivee({})).toBe(false);
    expect(await navigationPrivee(undefined)).toBe(false);
    expect(await navigationPrivee({ getDirectory: () => Promise.reject(new Error('QuotaExceededError')) })).toBe(false);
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

describe('copie de secours d\'une tournée', () => {
  it('une tournée n\'a pas de copie tant qu\'on ne l\'a pas faite ; ensuite c\'est retenu, et ça ne part pas dans le fichier', async () => {
    const T0 = new Date(2026, 11, 31, 5, 0, 0).getTime();
    const journal = new JournalTraces(new StockageMemoire());
    const fiche = await journal.creer(T0);
    await journal.ajouter(fiche, [{ t: T0, lat: 45.19, lon: 5.72, p: 5, v: 0, c: null }, { t: T0 + 5000, lat: 45.1901, lon: 5.72, p: 5, v: 3, c: 0 }], { arrets: [], demiTours: [], distance: 11, rues: [], marques: [] } as never, T0 + 5000);
    await journal.clore(fiche, T0 + 5000);
    expect((await journal.lister())[0].copieLe).toBeUndefined();

    await journal.noterCopie(fiche, T0 + 60_000);
    const [relue] = await journal.lister();
    expect(relue.copieLe).toBe(T0 + 60_000);
    // Le fichier envoyé ne dit rien de la copie : c'est une affaire entre l'appli et ce téléphone.
    expect(JSON.parse((await journal.exporter(relue)).texte).copieLe).toBeUndefined();
  });
});
