// Stockage sur le téléphone. Tout le reste de l'appli passe par cette interface,
// pour pouvoir changer de technique (appli native) sans toucher au reste.

export interface Stockage {
  lire<T>(cle: string): Promise<T | undefined>;
  ecrire<T>(cle: string, valeur: T): Promise<void>;
  supprimer(cle: string): Promise<void>;
  /** Demande au téléphone de ne pas effacer les données tout seul. */
  demanderPersistance(): Promise<boolean>;
}

const BASE = 'tournees';
const MAGASIN = 'donnees';

export class StockageIndexedDB implements Stockage {
  private base: Promise<IDBDatabase> | null = null;

  private ouvrir(): Promise<IDBDatabase> {
    if (!this.base) {
      this.base = new Promise((resolve, reject) => {
        const demande = indexedDB.open(BASE, 1);
        demande.onupgradeneeded = () => {
          demande.result.createObjectStore(MAGASIN);
        };
        demande.onsuccess = () => resolve(demande.result);
        demande.onerror = () => reject(demande.error ?? new Error('Stockage indisponible'));
      });
      this.base.catch(() => {
        this.base = null;
      });
    }
    return this.base;
  }

  private async operation<T>(mode: IDBTransactionMode, action: (m: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const base = await this.ouvrir();
    return new Promise<T>((resolve, reject) => {
      const transaction = base.transaction(MAGASIN, mode);
      const demande = action(transaction.objectStore(MAGASIN));
      transaction.oncomplete = () => resolve(demande.result);
      transaction.onerror = () => reject(transaction.error ?? new Error('Écriture impossible'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Écriture annulée'));
    });
  }

  lire<T>(cle: string): Promise<T | undefined> {
    return this.operation<T | undefined>('readonly', (m) => m.get(cle) as IDBRequest<T | undefined>);
  }

  async ecrire<T>(cle: string, valeur: T): Promise<void> {
    await this.operation('readwrite', (m) => m.put(valeur, cle));
  }

  async supprimer(cle: string): Promise<void> {
    await this.operation('readwrite', (m) => m.delete(cle));
  }

  async demanderPersistance(): Promise<boolean> {
    try {
      if (await navigator.storage?.persisted?.()) return true;
      return (await navigator.storage?.persist?.()) ?? false;
    } catch {
      return false;
    }
  }
}

/**
 * Vrai si le navigateur est en navigation privée : tout ce qu'on y enregistre disparaît quand l'onglet se ferme.
 * Safari et Firefox refusent alors leur dossier privé de fichiers ; c'est à ce refus qu'on le reconnaît.
 * Au mieux : dans le doute, on répond non, pour ne pas alarmer à tort.
 */
export async function navigationPrivee(memoire: { getDirectory?: () => Promise<unknown> } | undefined = globalThis.navigator?.storage): Promise<boolean> {
  if (typeof memoire?.getDirectory !== 'function') return false;
  try {
    await memoire.getDirectory();
    return false;
  } catch (e) {
    const texte = e instanceof Error ? `${e.name} ${e.message}` : String(e);
    return /unknown transient reason|SecurityError/i.test(texte);
  }
}
