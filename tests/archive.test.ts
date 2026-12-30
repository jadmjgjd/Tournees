/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { PMTiles } from 'pmtiles';
import { SourceMemoire, chargerCarte, telechargerCarte } from '../src/carte/archive';
import type { Stockage } from '../src/services/stockage';

class StockageMemoire implements Stockage {
  donnees = new Map<string, unknown>();
  async lire<T>(cle: string) {
    return this.donnees.get(cle) as T | undefined;
  }
  async ecrire<T>(cle: string, valeur: T) {
    this.donnees.set(cle, valeur);
  }
  async supprimer(cle: string) {
    this.donnees.delete(cle);
  }
  async demanderPersistance() {
    return true;
  }
}

function octets(n: number): Uint8Array {
  const o = new Uint8Array(n);
  for (let i = 0; i < n; i++) o[i] = (i * 31 + 7) % 251;
  return o;
}

describe('SourceMemoire', () => {
  const entier = octets(1000);
  const morceaux = [entier.slice(0, 300), entier.slice(300, 600), entier.slice(600, 900), entier.slice(900)];
  const source = new SourceMemoire('essai', morceaux, 300);

  it('lit dans un seul morceau', () => {
    expect(Array.from(source.lire(10, 20))).toEqual(Array.from(entier.slice(10, 30)));
  });
  it('lit à cheval sur plusieurs morceaux', () => {
    expect(Array.from(source.lire(250, 500))).toEqual(Array.from(entier.slice(250, 750)));
  });
  it('lit exactement sur une frontière', () => {
    expect(Array.from(source.lire(300, 300))).toEqual(Array.from(entier.slice(300, 600)));
  });
  it('ne dépasse pas la fin du fichier', () => {
    expect(Array.from(source.lire(950, 500))).toEqual(Array.from(entier.slice(950)));
    expect(source.lire(2000, 10)).toHaveLength(0);
  });
});

describe('téléchargement et relecture', () => {
  const faux = (corps: Uint8Array, annonce: number | null, statut = 200) =>
    (async () =>
      new Response(statut === 200 ? new Blob([corps as BlobPart]).stream() : null, {
        status: statut,
        headers: annonce === null ? { etag: '"v1"' } : { 'content-length': String(annonce), etag: '"v1"' },
      })) as typeof fetch;

  it('range la carte en morceaux et la relit à l\'identique', async () => {
    const stockage = new StockageMemoire();
    const corps = octets(9 * 1024 * 1024 + 123);
    globalThis.fetch = faux(corps, corps.byteLength);
    const avancees: number[] = [];
    const fiche = await telechargerCarte(stockage, 'grenoble', 'carte.pmtiles', (recu) => avancees.push(recu));
    expect(fiche.taille).toBe(corps.byteLength);
    expect(fiche.morceaux).toBe(3);
    expect(fiche.version).toBe('"v1"');
    expect(avancees.at(-1)).toBe(corps.byteLength);

    const relue = await chargerCarte(stockage, 'grenoble');
    expect(relue).not.toBeNull();
    const debut = 4 * 1024 * 1024 - 50;
    expect(Array.from(relue!.source.lire(debut, 100))).toEqual(Array.from(corps.slice(debut, debut + 100)));
  });

  it('un téléchargement coupé ne laisse pas de carte valide', async () => {
    const stockage = new StockageMemoire();
    globalThis.fetch = faux(octets(1000), 5000);
    await expect(telechargerCarte(stockage, 'grenoble', 'carte.pmtiles', () => {})).rejects.toThrow('incomplet');
    expect(await chargerCarte(stockage, 'grenoble')).toBeNull();
  });

  it('une carte absente du serveur est signalée', async () => {
    const stockage = new StockageMemoire();
    globalThis.fetch = faux(new Uint8Array(0), null, 404);
    await expect(telechargerCarte(stockage, 'grenoble', 'carte.pmtiles', () => {})).rejects.toThrow('404');
  });

  it('un morceau manquant rend la carte invalide', async () => {
    const stockage = new StockageMemoire();
    const corps = octets(5 * 1024 * 1024);
    globalThis.fetch = faux(corps, corps.byteLength);
    await telechargerCarte(stockage, 'grenoble', 'carte.pmtiles', () => {});
    await stockage.supprimer('carte:grenoble:1');
    expect(await chargerCarte(stockage, 'grenoble')).toBeNull();
  });
});

describe('vraie carte PMTiles', () => {
  const chemin = process.env.CARTE_ESSAI ?? '';
  it.skipIf(!chemin)('lit l\'en-tête et une tuile depuis la mémoire', async () => {
    const { readFile } = await import('node:fs/promises');
    const fichier = new Uint8Array(await readFile(chemin));
    const stockage = new StockageMemoire();
    globalThis.fetch = (async () =>
      new Response(new Blob([fichier as BlobPart]).stream(), { headers: { 'content-length': String(fichier.byteLength) } })) as typeof fetch;
    await telechargerCarte(stockage, 'essai', 'x', () => {});
    const relue = await chargerCarte(stockage, 'essai');
    const archive = new PMTiles(relue!.source);
    const entete = await archive.getHeader();
    expect(entete.maxZoom).toBeGreaterThan(0);
    expect(entete.minLon).toBeLessThan(entete.maxLon);
    const tuile = await archive.getZxy(0, 0, 0);
    expect(tuile?.data.byteLength ?? 0).toBeGreaterThan(0);
  });
});
