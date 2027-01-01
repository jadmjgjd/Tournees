// Où l'appli trouve le réseau des rues : gardé sur le téléphone, et repris sur le site quand il le faut.
// Le réseau est un plus : s'il manque, l'appli guide comme avant, sur le seul trajet enregistré.

import type { Stockage } from '../services/stockage';
import { Reseau } from './routes';

const cle = (nom: string) => `routes:${nom}`;
/** Le réseau gardé sur le téléphone est repris sur le site au bout d'un mois : les rues changent peu. */
const AGE_MAX_MS = 30 * 86_400_000;

/** Le fichier est gardé tel quel, en texte : c'est bien plus rapide à ranger et à relire que des milliers de listes. */
interface RoutesGardees {
  recuLe: number;
  texte: string;
}

export interface OptionsRoutes {
  maintenant?: number;
  /** Faux quand le téléphone n'a pas de réseau : on se contente alors de ce qui est gardé. */
  enLigne?: boolean;
  /** Va chercher le texte du fichier sur le site. Remplaçable dans les essais. */
  chercher?: (adresse: string) => Promise<string>;
}

async function chercherSurLeSite(adresse: string): Promise<string> {
  const reponse = await fetch(adresse, { cache: 'no-cache' });
  if (!reponse.ok) throw new Error(`réponse ${reponse.status}`);
  return reponse.text();
}

/**
 * Prépare le réseau des rues : d'abord celui gardé sur le téléphone ; s'il manque ou date, et qu'il y a du réseau,
 * celui du site, qu'on garde alors pour la prochaine fois. Rend null s'il n'y en a nulle part.
 */
export async function chargerRoutes(stockage: Stockage, nom: string, adresse: string, options: OptionsRoutes = {}): Promise<Reseau | null> {
  const maintenant = options.maintenant ?? Date.now();
  const enLigne = options.enLigne ?? true;
  const chercher = options.chercher ?? chercherSurLeSite;
  const garde = await stockage.lire<RoutesGardees>(cle(nom)).catch(() => undefined);

  if (enLigne && (!garde || maintenant - garde.recuLe > AGE_MAX_MS)) {
    try {
      const texte = await chercher(adresse);
      const reseau = new Reseau(JSON.parse(texte));
      if (reseau.troncons > 0) {
        await stockage.ecrire<RoutesGardees>(cle(nom), { recuLe: maintenant, texte }).catch(() => undefined);
        return reseau;
      }
    } catch {
      // Pas de fichier sur le site, ou pas lisible : on garde ce qu'on a.
    }
  }
  if (!garde) return null;
  try {
    const reseau = new Reseau(JSON.parse(garde.texte));
    return reseau.troncons > 0 ? reseau : null;
  } catch {
    return null;
  }
}
