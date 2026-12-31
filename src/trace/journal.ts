// Rangement des traces sur le téléphone. Les points sont écrits par petits paquets pendant
// l'enregistrement : si l'appli se ferme, on perd au plus les dernières secondes.
// Les traces restent sur le téléphone ; elles n'en sortent que si le conducteur les envoie lui-même.

import { joursPropres } from './jours';
import type { Passage } from '../guidage/temps';
import type { Stockage } from '../services/stockage';
import { estGpx, lireGpx, lireReperesGpx } from './gpx';
import { Enregistreur, TYPES_MARQUE, distance, nomFichier, type Arret, type ChangementRue, type DemiTour, type EtatEnregistreur, type Marque, type PointTrace, type TypeMarque } from './trace';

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
  /** Les rues traversées, dans l'ordre. Absent des traces enregistrées avant cette fonction. */
  rues?: ChangementRue[];
  /** Les endroits marqués à la main. */
  marques?: Marque[];
  /** Le nom donné à la tournée. Sans nom, on affiche sa date. */
  nom?: string;
  majLe: number;
  /** Vrai si un collègue conduisait pendant l'enregistrement. */
  passager?: boolean;
  /** Les fois où cette tournée a été refaite en entier avec le guidage : elles font la durée habituelle. */
  passages?: Passage[];
  /** Les jours de la semaine où cette tournée se fait : 1 pour lundi… 7 pour dimanche. */
  jours?: number[];
  /**
   * Quand une copie de la tournée a été mise hors de l'appli pour la dernière fois (fichier envoyé ou enregistré).
   * Absent : la tournée n'existe que dans le navigateur, et se perd avec lui.
   */
  copieLe?: number;
}

/** Combien de passages on garde par tournée : de quoi faire une moyenne, sans grossir sans fin. */
const PASSAGES_MAX = 40;

/** Les durées connues de cette tournée, en secondes : son enregistrement, puis chaque fois où elle a été refaite. */
export function dureesConnues(fiche: FicheTrace): number[] {
  return [((fiche.fin ?? fiche.majLe) - fiche.debut) / 1000, ...(fiche.passages ?? []).map((p) => p.dureeS)];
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
    fiche.rues = etat.rues ?? [];
    fiche.marques = etat.marques ?? [];
    fiche.majLe = t;
    await this.stockage.ecrire(cleFiche(fiche.id), fiche);
  }

  async renommer(fiche: FicheTrace, nom: string): Promise<void> {
    const propre = nom.trim().replace(/\s+/g, ' ').slice(0, 60);
    if (propre) fiche.nom = propre;
    else delete fiche.nom;
    await this.stockage.ecrire(cleFiche(fiche.id), fiche);
  }

  /** Retient qu'une copie de la tournée vient d'être mise hors de l'appli. */
  async noterCopie(fiche: FicheTrace, t: number): Promise<void> {
    fiche.copieLe = t;
    await this.stockage.ecrire(cleFiche(fiche.id), fiche);
  }

  /** Ajoute une marque à une tournée déjà enregistrée (une rue touchée sur la carte, par exemple). */
  async ajouterMarque(fiche: FicheTrace, marque: Marque): Promise<void> {
    fiche.marques = [...(fiche.marques ?? []), marque].sort((a, b) => a.t - b.t);
    await this.stockage.ecrire(cleFiche(fiche.id), fiche);
  }

  /** Enlève une marque d'une tournée déjà enregistrée. */
  async enleverMarque(fiche: FicheTrace, marque: Marque): Promise<void> {
    fiche.marques = (fiche.marques ?? []).filter((m) => m !== marque);
    await this.stockage.ecrire(cleFiche(fiche.id), fiche);
  }

  /** Dit quels jours de la semaine cette tournée se fait. Une liste vide enlève les jours. */
  async planifier(fiche: FicheTrace, jours: number[]): Promise<void> {
    const propres = joursPropres(jours);
    if (propres.length > 0) fiche.jours = propres;
    else delete fiche.jours;
    await this.stockage.ecrire(cleFiche(fiche.id), fiche);
  }

  /** Note que la tournée vient d'être refaite en entier : ce passage comptera dans sa durée habituelle. */
  async ajouterPassage(fiche: FicheTrace, passage: Passage): Promise<void> {
    fiche.passages = [...(fiche.passages ?? []), passage].slice(-PASSAGES_MAX);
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
   * Ajoute une trace reçue en fichier (celle qu'un collègue a enregistrée, ou une trace corrigée).
   * Le fichier vient de l'extérieur : chaque valeur est vérifiée avant d'être gardée.
   */
  async importer(texte: string): Promise<FicheTrace> {
    if (estGpx(texte)) return this.importerGpx(texte);
    let brut: unknown;
    try {
      brut = JSON.parse(texte);
    } catch {
      throw new Error("Ce fichier n'est pas une trace.");
    }
    const f = brut as Record<string, unknown>;
    if (!f || f.format !== 'tournees-trace' || f.version !== 1 || !Array.isArray(f.points)) throw new Error("Ce fichier n'est pas une trace.");
    const debut = Date.parse(String(f.debut));
    if (!Number.isFinite(debut)) throw new Error('La trace ne dit pas quand elle commence.');
    const nombre = (v: unknown, min: number, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null);
    const ms = (s: unknown): number | null => {
      const n = nombre(s, 0, 7 * 86400);
      return n === null ? null : debut + Math.round(n * 1000);
    };

    const points: PointTrace[] = [];
    for (const ligne of f.points.slice(0, 200000)) {
      if (!Array.isArray(ligne)) continue;
      const t = ms(ligne[0]);
      const lat = nombre(ligne[1], -90, 90);
      const lon = nombre(ligne[2], -180, 180);
      if (t === null || lat === null || lon === null) continue;
      if (points.length > 0 && t < points[points.length - 1].t) continue;
      points.push({ t, lat, lon, p: nombre(ligne[3], 0, 10000) ?? 10, v: nombre(ligne[4], 0, 100), c: nombre(ligne[5], 0, 360) });
    }
    if (points.length < 2) throw new Error('La trace est vide.');

    const liste = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object').slice(0, 20000) : []);
    const arrets: Arret[] = [];
    for (const a of liste(f.arrets)) {
      const d = ms(a.debutS);
      const fin = ms(a.finS);
      const lat = nombre(a.lat, -90, 90);
      const lon = nombre(a.lon, -180, 180);
      if (d !== null && fin !== null && fin >= d && lat !== null && lon !== null) arrets.push({ debut: d, fin, lat, lon });
    }
    const demiTours: DemiTour[] = [];
    for (const d of liste(f.demiTours)) {
      const t = ms(d.s);
      const lat = nombre(d.lat, -90, 90);
      const lon = nombre(d.lon, -180, 180);
      if (t !== null && lat !== null && lon !== null) demiTours.push({ t, lat, lon });
    }
    const rues: ChangementRue[] = [];
    for (const r of liste(f.rues)) {
      const t = ms(r.s);
      if (t !== null) rues.push({ t, nom: typeof r.nom === 'string' ? r.nom.slice(0, 120) : null });
    }
    const marques: Marque[] = [];
    for (const m of liste(f.marques)) {
      const t = ms(m.s);
      const lat = nombre(m.lat, -90, 90);
      const lon = nombre(m.lon, -180, 180);
      if (t === null || lat === null || lon === null) continue;
      // Object.hasOwn, et non « in » : un fichier ne doit pas pouvoir faire passer « constructor » pour un type connu.
      const type: TypeMarque = typeof m.type === 'string' && Object.hasOwn(TYPES_MARQUE, m.type) ? (m.type as TypeMarque) : 'autre';
      const cap = nombre(m.cap, 0, 360);
      const numero = nombre(m.numero, 1, 20);
      const joursMarque = joursPropres(m.jours);
      marques.push({
        t,
        lat,
        lon,
        type,
        ...(cap !== null ? { cap: Math.round(cap) } : {}),
        ...(type === 'fin-tour' && numero !== null ? { numero: Math.round(numero) } : {}),
        ...(joursMarque.length > 0 ? { jours: joursMarque } : {}),
        ...(typeof m.note === 'string' && m.note.trim() ? { note: m.note.trim().slice(0, 60) } : {}),
      });
    }
    let metres = 0;
    for (let i = 1; i < points.length; i++) metres += distance(points[i - 1], points[i]);
    const nom = typeof f.nom === 'string' ? f.nom.trim().slice(0, 60) : '';
    const passages: Passage[] = [];
    for (const p of liste(f.passages).slice(-PASSAGES_MAX)) {
      const quand = typeof p.debut === 'string' ? Date.parse(p.debut) : Number.NaN;
      const dureeS = nombre(p.dureeS, 1, 48 * 3600);
      if (Number.isFinite(quand) && dureeS !== null) passages.push({ debut: quand, dureeS: Math.round(dureeS) });
    }
    return this.ranger(debut, points, { arrets, demiTours, rues, marques, nom, distance: metres, passager: f.conducteur === 'collegue', passages, jours: joursPropres(f.jours) });
  }

  /**
   * Une trace enregistrée avec une autre appli, au format GPX. Les arrêts et demi-tours n'y sont pas :
   * on les retrouve en repassant les positions dans le tracker, comme si le camion refaisait le trajet.
   */
  private async importerGpx(texte: string): Promise<FicheTrace> {
    const positions = lireGpx(texte);
    if (positions.length < 2) throw new Error("Ce fichier GPX ne contient pas de trajet avec des heures.");
    const e = new Enregistreur();
    let avant = positions[0];
    for (const p of positions) {
      // Beaucoup d'applis n'écrivent rien tant que le téléphone ne bouge pas : un trou de plusieurs secondes
      // entre deux points voisins est un arrêt. On le rend au tracker seconde par seconde, sur place.
      const trou = p.horodatage - avant.horodatage;
      if (trou >= 4000 && trou <= 3600000 && distance(avant, p) <= 15) {
        for (let t = avant.horodatage + 1000; t < p.horodatage; t += 1000) e.ajouter({ ...avant, vitesse: 0, cap: null, horodatage: t });
      }
      e.ajouter(p);
      avant = p;
    }
    e.terminer(positions[positions.length - 1].horodatage);
    if (e.points.length < 2) throw new Error('La trace est vide.');
    // Les repères posés dans l'autre appli deviennent des marques.
    const marques = lireReperesGpx(texte, positions[0].horodatage);
    return this.ranger(positions[0].horodatage, e.points, { arrets: e.arrets, demiTours: e.demiTours, rues: [], marques, nom: '', distance: e.distance, passager: true });
  }

  private async ranger(
    debut: number,
    points: PointTrace[],
    reste: { arrets: Arret[]; demiTours: DemiTour[]; rues: ChangementRue[]; marques: Marque[]; nom: string; distance: number; passager: boolean; passages?: Passage[]; jours?: number[] },
  ): Promise<FicheTrace> {
    const ids = (await this.stockage.lire<string[]>(CLE_LISTE)) ?? [];
    let id = String(debut);
    for (let n = 2; ids.includes(id); n++) id = `${debut}-${n}`;
    const fin = points[points.length - 1].t;
    const fiche: FicheTrace = {
      id,
      debut,
      fin,
      points: points.length,
      paquets: 0,
      distance: Math.round(reste.distance),
      rejetees: 0,
      arrets: reste.arrets,
      demiTours: reste.demiTours,
      rues: reste.rues,
      marques: reste.marques,
      ...(reste.nom ? { nom: reste.nom } : {}),
      majLe: fin,
      passager: reste.passager,
      ...(reste.passages && reste.passages.length > 0 ? { passages: reste.passages } : {}),
      ...(reste.jours && reste.jours.length > 0 ? { jours: reste.jours } : {}),
    };
    for (let i = 0; i < points.length; i += 500) {
      await this.stockage.ecrire(clePaquet(id, fiche.paquets), points.slice(i, i + 500).map(versLigne));
      fiche.paquets += 1;
    }
    await this.stockage.ecrire(cleFiche(id), fiche);
    await this.stockage.ecrire(CLE_LISTE, [...ids, id]);
    return fiche;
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
      ...(fiche.nom ? { nom: fiche.nom } : {}),
      debut: new Date(fiche.debut).toISOString(),
      dureeS: s(fiche.fin ?? fiche.majLe),
      distanceM: fiche.distance,
      conducteur: fiche.passager ? 'collegue' : 'moi',
      colonnes: ['s', 'lat', 'lon', 'precisionM', 'vitesseMs', 'cap'],
      points: points.map((p) => [s(p.t), p.lat, p.lon, p.p, p.v, p.c]),
      arrets: fiche.arrets.map((a) => ({ debutS: s(a.debut), finS: s(a.fin), lat: a.lat, lon: a.lon })),
      demiTours: fiche.demiTours.map((d) => ({ s: s(d.t), lat: d.lat, lon: d.lon })),
      rues: (fiche.rues ?? []).map((r) => ({ s: s(r.t), nom: r.nom })),
      marques: (fiche.marques ?? []).map((m) => ({
        s: s(m.t),
        lat: m.lat,
        lon: m.lon,
        type: m.type,
        ...(m.cap !== undefined ? { cap: m.cap } : {}),
        ...(m.numero !== undefined ? { numero: m.numero } : {}),
        ...(m.jours && m.jours.length > 0 ? { jours: m.jours } : {}),
        ...(m.note ? { note: m.note } : {}),
      })),
      ...(fiche.jours && fiche.jours.length > 0 ? { jours: fiche.jours } : {}),
      ...(fiche.passages && fiche.passages.length > 0
        ? { passages: fiche.passages.map((p) => ({ debut: new Date(p.debut).toISOString(), dureeS: p.dureeS })) }
        : {}),
    };
    return { nom: nomFichier(fiche.debut), texte: JSON.stringify(contenu) };
  }
}
