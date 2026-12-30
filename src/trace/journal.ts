// Rangement des traces sur le téléphone. Les points sont écrits par petits paquets pendant
// l'enregistrement : si l'appli se ferme, on perd au plus les dernières secondes.
// Les traces restent sur le téléphone ; elles n'en sortent que si le conducteur les envoie lui-même.

import type { Stockage } from '../services/stockage';
import { nomFichier, type Arret, type DemiTour, type EtatEnregistreur, type PointTrace } from './trace';

export interface FicheTrace {
  id: string;
  debut: number;
  /** null tant que l'enregistrement est en cours. */
  fin: number | null;
  points: number;
  paquets: number;
  distance: number;
  rejetees: number;
  arrets: Arret[];
  demiTours: DemiTour[];
  majLe: number;
  /** Vrai si un collègue conduisait pendant l'enregistrement. */
  passager?: boolean;
}

type Ligne = [number, number, number, number, number | null, number | null];

const CLE_LISTE = 'traces';
const cleFiche = (id: string) => `trace:${id}:fiche`;
const clePaquet = (id: string, n: number) => `trace:${id}:${n}`;

const versLigne = (p: PointTrace): Ligne => [p.t, p.lat, p.lon, p.p, p.v, p.c];
const versPoint = (l: Ligne): PointTrace => ({ t: l[0], lat: l[1], lon: l[2], p: l[3], v: l[4], c: l[5] });

export class JournalTraces {
  constructor(private readonly stockage: Stockage) {}

  async lister(): Promise<FicheTrace[]> {
    const ids = (await this.stockage.lire<string[]>(CLE_LISTE)) ?? [];
    const fiches: FicheTrace[] = [];
    for (const id of ids) {
      const f = await this.stockage.lire<FicheTrace>(cleFiche(id));
      if (f) fiches.push(f);
    }
    return fiches.sort((a, b) => b.debut - a.debut);
  }

  async creer(debut: number, passager = false): Promise<FicheTrace> {
    const fiche: FicheTrace = {
      id: String(debut),
      debut,
      fin: null,
      points: 0,
      paquets: 0,
      distance: 0,
      rejetees: 0,
      arrets: [],
      demiTours: [],
      majLe: debut,
      passager,
    };
    const ids = (await this.stockage.lire<string[]>(CLE_LISTE)) ?? [];
    await this.stockage.ecrire(cleFiche(fiche.id), fiche);
    await this.stockage.ecrire(CLE_LISTE, [...ids.filter((i) => i !== fiche.id), fiche.id]);
    return fiche;
  }

  /** Écrit les nouveaux points et met la fiche à jour. À appeler régulièrement pendant l'enregistrement. */
  async ajouter(fiche: FicheTrace, nouveaux: PointTrace[], etat: EtatEnregistreur, t: number): Promise<void> {
    if (nouveaux.length > 0) {
      await this.stockage.ecrire(clePaquet(fiche.id, fiche.paquets), nouveaux.map(versLigne));
      fiche.paquets += 1;
      fiche.points += nouveaux.length;
    }
    fiche.distance = Math.round(etat.distance);
    fiche.rejetees = etat.rejetees;
    fiche.arrets = etat.arrets;
    fiche.demiTours = etat.demiTours;
    fiche.majLe = t;
    await this.stockage.ecrire(cleFiche(fiche.id), fiche);
  }

  async clore(fiche: FicheTrace, t: number): Promise<void> {
    fiche.fin = t;
    fiche.majLe = t;
    await this.stockage.ecrire(cleFiche(fiche.id), fiche);
  }

  async points(fiche: FicheTrace): Promise<PointTrace[]> {
    const tous: PointTrace[] = [];
    for (let n = 0; n < fiche.paquets; n++) {
      const paquet = await this.stockage.lire<Ligne[]>(clePaquet(fiche.id, n));
      if (paquet) for (const l of paquet) tous.push(versPoint(l));
    }
    return tous;
  }

  async supprimer(fiche: FicheTrace): Promise<void> {
    for (let n = 0; n < fiche.paquets; n++) await this.stockage.supprimer(clePaquet(fiche.id, n));
    await this.stockage.supprimer(cleFiche(fiche.id));
    const ids = (await this.stockage.lire<string[]>(CLE_LISTE)) ?? [];
    await this.stockage.ecrire(
      CLE_LISTE,
      ids.filter((i) => i !== fiche.id),
    );
  }

  /**
   * Fichier à envoyer dans la conversation : toute la trace en un seul texte.
   * Les heures des points sont en secondes depuis le début, pour un fichier plus court.
   */
  async exporter(fiche: FicheTrace): Promise<{ nom: string; texte: string }> {
    const points = await this.points(fiche);
    const s = (t: number) => Math.round((t - fiche.debut) / 100) / 10;
    const contenu = {
      format: 'tournees-trace',
      version: 1,
      debut: new Date(fiche.debut).toISOString(),
      dureeS: s(fiche.fin ?? fiche.majLe),
      distanceM: fiche.distance,
      conducteur: fiche.passager ? 'collegue' : 'moi',
      colonnes: ['s', 'lat', 'lon', 'precisionM', 'vitesseMs', 'cap'],
      points: points.map((p) => [s(p.t), p.lat, p.lon, p.p, p.v, p.c]),
      arrets: fiche.arrets.map((a) => ({ debutS: s(a.debut), finS: s(a.fin), lat: a.lat, lon: a.lon })),
      demiTours: fiche.demiTours.map((d) => ({ s: s(d.t), lat: d.lat, lon: d.lon })),
    };
    return { nom: nomFichier(fiche.debut), texte: JSON.stringify(contenu) };
  }
}
