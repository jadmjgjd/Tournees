// Où l'appli trouve les limitations de vitesse : gardées sur le téléphone, et reprises sur le site quand il le faut.
// Les limitations sont un plus : si elles manquent, l'appli marche sans, et n'affiche simplement pas de panneau.

import type { Stockage } from '../services/stockage';
import { IndexLimites, decoderLimites } from './limites';

const cle = (nom: string) => `limites:${nom}`;
/** Les limitations gardées sur le téléphone sont reprises sur le site au bout de deux semaines. */
const AGE_MAX_MS = 14 * 86_400_000;

interface LimitesGardees {
  recuLe: number;
  fichier: unknown;
}

export interface OptionsLimites {
  maintenant?: number;
  /** Faux quand le téléphone n'a pas de réseau : on se contente alors de ce qui est gardé. */
  enLigne?: boolean;
  /** Va chercher le fichier sur le site. Remplaçable dans les essais. */
  chercher?: (adresse: string) => Promise<unknown>;
}

async function chercherSurLeSite(adresse: string): Promise<unknown> {
  const reponse = await fetch(adresse, { cache: 'no-cache' });
  if (!reponse.ok) throw new Error(`réponse ${reponse.status}`);
  return reponse.json();
}

/**
 * Prépare la recherche des limitations : d'abord celles gardées sur le téléphone ; si elles manquent ou datent,
 * et qu'il y a du réseau, celles du site, qu'on garde alors pour la prochaine fois. Rend null s'il n'y en a nulle part.
 */
export async function chargerLimites(stockage: Stockage, nom: string, adresse: string, options: OptionsLimites = {}): Promise<IndexLimites | null> {
  const maintenant = options.maintenant ?? Date.now();
  const enLigne = options.enLigne ?? true;
  const chercher = options.chercher ?? chercherSurLeSite;
  const gardees = await stockage.lire<LimitesGardees>(cle(nom)).catch(() => undefined);

  if (enLigne && (!gardees || maintenant - gardees.recuLe > AGE_MAX_MS)) {
    try {
      const fichier = await chercher(adresse);
      const voies = decoderLimites(fichier);
      if (voies.length > 0) {
        await stockage.ecrire<LimitesGardees>(cle(nom), { recuLe: maintenant, fichier }).catch(() => undefined);
        return new IndexLimites(voies);
      }
    } catch {
      // Pas de fichier sur le site, ou pas lisible : on garde ce qu'on a.
    }
  }
  if (!gardees) return null;
  try {
    const voies = decoderLimites(gardees.fichier);
    return voies.length > 0 ? new IndexLimites(voies) : null;
  } catch {
    return null;
  }
}
