// La carte hors ligne : un fichier PMTiles téléchargé une fois, rangé en morceaux
// sur le téléphone, puis lu depuis la mémoire sans aucun appel réseau.

import type { RangeResponse, Source } from 'pmtiles';
import type { Stockage } from '../services/stockage';

export const TAILLE_MORCEAU = 4 * 1024 * 1024;

export interface FicheCarte {
  nom: string;
  taille: number;
  morceaux: number;
  /** Date du fichier sur le serveur, pour savoir s'il a changé. */
  version: string | null;
  enregistreeLe: number;
}

const cleFiche = (nom: string) => `carte:${nom}:fiche`;
const cleMorceau = (nom: string, i: number) => `carte:${nom}:${i}`;

/** Lit des tranches d'octets dans une liste de morceaux de taille fixe (sauf le dernier). */
export class SourceMemoire implements Source {
  constructor(
    private readonly cle: string,
    private readonly morceaux: Uint8Array[],
    private readonly tailleMorceau: number = TAILLE_MORCEAU,
  ) {}

  getKey(): string {
    return this.cle;
  }

  lire(debut: number, longueur: number): Uint8Array {
    const total = this.morceaux.reduce((s, m) => s + m.byteLength, 0);
    const fin = Math.min(debut + longueur, total);
    const sortie = new Uint8Array(Math.max(0, fin - debut));
    let ecrit = 0;
    let position = debut;
    while (position < fin) {
      const i = Math.floor(position / this.tailleMorceau);
      const dans = position - i * this.tailleMorceau;
      const morceau = this.morceaux[i];
      const n = Math.min(morceau.byteLength - dans, fin - position);
      sortie.set(morceau.subarray(dans, dans + n), ecrit);
      ecrit += n;
      position += n;
    }
    return sortie;
  }

  async getBytes(debut: number, longueur: number): Promise<RangeResponse> {
    return { data: this.lire(debut, longueur).buffer as ArrayBuffer };
  }
}

export async function lireFiche(stockage: Stockage, nom: string): Promise<FicheCarte | undefined> {
  return stockage.lire<FicheCarte>(cleFiche(nom));
}

/** Charge la carte enregistrée. Renvoie null si elle manque ou si elle est incomplète. */
export async function chargerCarte(stockage: Stockage, nom: string): Promise<{ fiche: FicheCarte; source: SourceMemoire } | null> {
  const fiche = await lireFiche(stockage, nom);
  if (!fiche) return null;
  const morceaux: Uint8Array[] = [];
  let total = 0;
  for (let i = 0; i < fiche.morceaux; i++) {
    const m = await stockage.lire<ArrayBuffer>(cleMorceau(nom, i));
    if (!m) return null;
    morceaux.push(new Uint8Array(m));
    total += m.byteLength;
  }
  if (total !== fiche.taille) return null;
  return { fiche, source: new SourceMemoire(nom, morceaux) };
}

export interface InfoServeur {
  taille: number | null;
  version: string | null;
}

/** Demande au serveur la taille et la date de la carte, sans la télécharger. */
export async function infoServeur(url: string): Promise<InfoServeur | null> {
  try {
    const r = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    if (!r.ok) return null;
    const taille = Number(r.headers.get('content-length'));
    return {
      taille: Number.isFinite(taille) && taille > 0 ? taille : null,
      version: r.headers.get('etag') ?? r.headers.get('last-modified'),
    };
  } catch {
    return null;
  }
}

const TAILLE_ENTETE = 127;

/**
 * Lit, dans l'en-tête d'une archive PMTiles (version 3), l'endroit où finit le fichier.
 * Rend null si ces octets ne sont pas le début d'une telle archive.
 */
export function finArchive(debut: Uint8Array): number | null {
  if (debut.byteLength < TAILLE_ENTETE) return null;
  if (String.fromCharCode(...debut.subarray(0, 7)) !== 'PMTiles' || debut[7] !== 3) return null;
  const vue = new DataView(debut.buffer, debut.byteOffset, TAILLE_ENTETE);
  let fin = TAILLE_ENTETE;
  // Quatre parties : répertoire racine, métadonnées, autres répertoires, tuiles. Pour chacune, sa place puis sa longueur.
  for (const place of [8, 24, 40, 56]) {
    fin = Math.max(fin, Number(vue.getBigUint64(place, true)) + Number(vue.getBigUint64(place + 8, true)));
  }
  return fin;
}

/**
 * Télécharge la carte et la range sur le téléphone, morceau par morceau.
 * La fiche n'est écrite qu'à la fin : un téléchargement coupé ne laisse pas de carte à moitié valide.
 *
 * Pour savoir si tout est arrivé, on se fie à la carte elle-même (son en-tête dit où elle finit), pas à la taille
 * annoncée par le serveur : quand il compresse l'envoi, cette taille est celle du paquet compressé, pas celle du fichier.
 */
export async function telechargerCarte(
  stockage: Stockage,
  nom: string,
  url: string,
  surAvancee: (recu: number, total: number | null) => void,
): Promise<FicheCarte> {
  const reponse = await fetch(url, { cache: 'no-store' });
  if (!reponse.ok || !reponse.body) throw new Error(`Carte introuvable (${reponse.status})`);
  const compresse = (reponse.headers.get('content-encoding') ?? 'identity') !== 'identity';
  const annonce = Number(reponse.headers.get('content-length'));
  const annoncee = !compresse && Number.isFinite(annonce) && annonce > 0 ? annonce : null;
  let total = annoncee;
  const entete = new Uint8Array(TAILLE_ENTETE);
  let fin: number | null = null;
  const version = reponse.headers.get('etag') ?? reponse.headers.get('last-modified');

  await stockage.supprimer(cleFiche(nom));
  const lecteur = reponse.body.getReader();
  let tampon = new Uint8Array(TAILLE_MORCEAU);
  let rempli = 0;
  let recu = 0;
  let index = 0;

  const vider = async () => {
    await stockage.ecrire(cleMorceau(nom, index), tampon.slice(0, rempli).buffer);
    index += 1;
    rempli = 0;
    tampon = new Uint8Array(TAILLE_MORCEAU);
  };

  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    let lu = 0;
    while (lu < value.byteLength) {
      const n = Math.min(TAILLE_MORCEAU - rempli, value.byteLength - lu);
      tampon.set(value.subarray(lu, lu + n), rempli);
      rempli += n;
      lu += n;
      if (rempli === TAILLE_MORCEAU) await vider();
    }
    if (recu < TAILLE_ENTETE) entete.set(value.subarray(0, TAILLE_ENTETE - recu), recu);
    recu += value.byteLength;
    if (fin === null && recu >= TAILLE_ENTETE) {
      fin = finArchive(entete);
      // Ce n'est pas une carte (une page d'erreur, un portail Wi-Fi…) : inutile d'aller plus loin.
      if (fin === null) {
        await lecteur.cancel().catch(() => undefined);
        throw new Error("Ce qui est arrivé n'est pas la carte");
      }
      total = fin;
    }
    surAvancee(recu, total);
  }
  if (rempli > 0) await vider();
  if (recu === 0) throw new Error('Carte vide');
  if (fin === null || recu < fin || (annoncee !== null && recu !== annoncee)) {
    // Les chiffres sont dans le message : s'il s'affiche sur un téléphone, ils disent ce qui a manqué.
    const attendu = fin ?? annoncee;
    throw new Error(`Téléchargement incomplet (${recu} octets reçus${attendu === null ? '' : ` sur ${attendu}`}${annoncee !== null && annoncee !== attendu ? `, ${annoncee} annoncés` : ''})`);
  }

  const fiche: FicheCarte = { nom, taille: recu, morceaux: index, version, enregistreeLe: Date.now() };
  await stockage.ecrire(cleFiche(nom), fiche);
  return fiche;
}
