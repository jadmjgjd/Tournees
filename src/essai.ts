// Mesures techniques prises pendant un enregistrement : le GPS tient-il, l'écran reste-t-il allumé,
// la voix marche-t-elle. Code pur, sans navigateur : testé automatiquement.
// Le rapport ne contient aucune position, seulement des compteurs.

/** Durée à partir de laquelle l'essai technique est jugé concluant. */
export const DUREE_ESSAI_MS = 30 * 60 * 1000;
/** Au-delà, on considère que le GPS a décroché. */
export const TROU_GPS_MAX_MS = 15 * 1000;

export interface EtatEssai {
  debut: number;
  fin: number | null;
  positions: number;
  dernierePosition: number | null;
  trouMaxMs: number;
  /** Nombre de positions par précision arrondie au mètre. */
  precisions: Record<string, number>;
  ecranSupporte: boolean;
  ecranObtenu: boolean;
  ecranPertes: number;
  coupuresReseau: number;
  msSansReseau: number;
  debutCoupure: number | null;
  passagesArrierePlan: number;
  msArrierePlan: number;
  debutArrierePlan: number | null;
  annonces: number;
  annoncesRatees: number;
  /** Nombre de fois où l'enregistrement a repris après une fermeture de l'appli. */
  reprises: number;
}

export function nouvelEssai(t: number, ecranSupporte: boolean, enLigne: boolean): EtatEssai {
  return {
    debut: t,
    fin: null,
    positions: 0,
    dernierePosition: null,
    trouMaxMs: 0,
    precisions: {},
    ecranSupporte,
    ecranObtenu: false,
    ecranPertes: 0,
    coupuresReseau: enLigne ? 0 : 1,
    msSansReseau: 0,
    debutCoupure: enLigne ? null : t,
    passagesArrierePlan: 0,
    msArrierePlan: 0,
    debutArrierePlan: null,
    annonces: 0,
    annoncesRatees: 0,
    reprises: 0,
  };
}

export function noterPosition(e: EtatEssai, t: number, precision: number): void {
  const depuis = e.dernierePosition ?? e.debut;
  e.trouMaxMs = Math.max(e.trouMaxMs, t - depuis);
  e.dernierePosition = t;
  e.positions += 1;
  const cle = String(Math.min(999, Math.max(0, Math.round(precision))));
  e.precisions[cle] = (e.precisions[cle] ?? 0) + 1;
}

export function noterReseau(e: EtatEssai, t: number, enLigne: boolean): void {
  if (!enLigne && e.debutCoupure === null) {
    e.debutCoupure = t;
    e.coupuresReseau += 1;
  } else if (enLigne && e.debutCoupure !== null) {
    e.msSansReseau += t - e.debutCoupure;
    e.debutCoupure = null;
  }
}

export function noterVisibilite(e: EtatEssai, t: number, visible: boolean): void {
  if (!visible && e.debutArrierePlan === null) {
    e.debutArrierePlan = t;
    e.passagesArrierePlan += 1;
  } else if (visible && e.debutArrierePlan !== null) {
    e.msArrierePlan += t - e.debutArrierePlan;
    e.debutArrierePlan = null;
  }
}

/** Arrête l'essai et solde les compteurs en cours. */
export function terminer(e: EtatEssai, t: number): void {
  if (e.fin !== null) return;
  e.trouMaxMs = Math.max(e.trouMaxMs, t - (e.dernierePosition ?? e.debut));
  noterReseau(e, t, true);
  noterVisibilite(e, t, true);
  e.fin = t;
}

export function precisionMediane(e: EtatEssai): number | null {
  if (e.positions === 0) return null;
  const cles = Object.keys(e.precisions).map(Number).sort((a, b) => a - b);
  let vus = 0;
  for (const c of cles) {
    vus += e.precisions[String(c)];
    if (vus * 2 >= e.positions) return c;
  }
  return null;
}

export type Verdict = 'ok' | 'ko' | 'alerte';

export interface Bilan {
  dureeMin: number;
  complet: boolean;
  gps: Verdict;
  ecran: Verdict;
  voix: Verdict;
}

export function bilan(e: EtatEssai, t: number): Bilan {
  const duree = (e.fin ?? t) - e.debut;
  const trou = Math.max(e.trouMaxMs, e.fin === null ? t - (e.dernierePosition ?? e.debut) : 0);
  return {
    dureeMin: Math.floor(duree / 60000),
    complet: duree >= DUREE_ESSAI_MS,
    gps: e.positions === 0 ? 'ko' : trou > TROU_GPS_MAX_MS ? 'alerte' : 'ok',
    ecran: !e.ecranSupporte || !e.ecranObtenu ? 'ko' : e.ecranPertes > 0 ? 'alerte' : 'ok',
    voix: e.annonces === 0 ? 'ko' : e.annoncesRatees > 0 ? 'alerte' : 'ok',
  };
}

export interface Contexte {
  appareil: string;
  installee: boolean;
  carteOk: boolean;
  carteMo: number | null;
  carteVueSansReseau: boolean;
  voixNom: string | null;
  voixHorsLigne: boolean | null;
  /** Résumé de la trace enregistrée, sans aucune position. */
  trace: { metres: number; points: number; arrets: number; demiTours: number; rejetees: number } | null;
}

const deux = (n: number) => String(n).padStart(2, '0');
const ouiNon = (b: boolean | null) => (b === null ? 'inconnu' : b ? 'oui' : 'non');
const secondes = (ms: number) => `${Math.round(ms / 1000)} s`;
const mot: Record<Verdict, string> = { ok: 'ok', ko: 'ÉCHEC', alerte: 'à voir' };
const nb = (n: number, nom: string) => `${n} ${nom}${n > 1 ? 's' : ''}`;

/** Texte court à coller dans la conversation. Une ligne par sujet, aucune position. */
export function rapport(e: EtatEssai, c: Contexte, t: number): string {
  const b = bilan(e, t);
  const d = new Date(e.debut);
  const mediane = precisionMediane(e);
  const trou = Math.max(e.trouMaxMs, e.fin === null ? t - (e.dernierePosition ?? e.debut) : 0);
  const sansReseau = e.msSansReseau + (e.debutCoupure !== null ? (e.fin ?? t) - e.debutCoupure : 0);
  const arriere = e.msArrierePlan + (e.debutArrierePlan !== null ? (e.fin ?? t) - e.debutArrierePlan : 0);
  return [
    `ESSAI TECHNIQUE (${deux(d.getDate())}/${deux(d.getMonth() + 1)} ${deux(d.getHours())}:${deux(d.getMinutes())})`,
    `APPAREIL ${c.appareil} | installée: ${ouiNon(c.installee)}`,
    `DUREE ${b.dureeMin} min | ${b.complet ? '30 min atteintes' : e.fin === null ? 'en cours' : 'moins de 30 min'}`,
    `CARTE ${c.carteOk ? 'ok' : 'ÉCHEC'} | ${c.carteMo === null ? '?' : c.carteMo} Mo | vue sans réseau: ${ouiNon(c.carteVueSansReseau)}`,
    `GPS ${mot[b.gps]} | ${nb(e.positions, 'position')} | trou max ${secondes(trou)} | précision médiane ${mediane === null ? '?' : mediane} m`,
    `ECRAN ${mot[b.ecran]} | supporté: ${ouiNon(e.ecranSupporte)} | obtenu: ${ouiNon(e.ecranObtenu)} | perdu ${e.ecranPertes} fois`,
    `VOIX ${mot[b.voix]} | ${c.voixNom ?? 'aucune voix française'} | hors ligne: ${ouiNon(c.voixHorsLigne)} | ${nb(e.annonces, 'annonce')}, ${nb(e.annoncesRatees, 'ratée')}`,
    `RESEAU coupé ${e.coupuresReseau} fois | ${secondes(sansReseau)} sans réseau`,
    `ARRIERE-PLAN ${e.passagesArrierePlan} fois | ${secondes(arriere)} | reprises après fermeture: ${e.reprises}`,
    c.trace
      ? `TRACE ${Math.round(c.trace.metres)} m | ${nb(c.trace.points, 'point')} | ${nb(c.trace.arrets, 'arrêt')} | ${nb(c.trace.demiTours, 'demi-tour')} | ${c.trace.rejetees} imprécises ignorées`
      : 'TRACE aucune',
  ].join('\n');
}

/** Résume le navigateur sans rien d'identifiant : modèle générique et versions. */
export function decrireAppareil(agent: string): string {
  const ios = /(iPhone|iPad|iPod).*? OS (\d+)[_.](\d+)/.exec(agent);
  const safari = /Version\/(\d+(?:\.\d+)?)/.exec(agent);
  if (ios) return `${ios[1]} iOS ${ios[2]}.${ios[3]}${safari ? ` (Safari ${safari[1]})` : ''}`;
  const android = /Android (\d+(?:\.\d+)?)/.exec(agent);
  const chrome = /Chrome\/(\d+)/.exec(agent);
  if (android) return `Android ${android[1]}${chrome ? ` (Chrome ${chrome[1]})` : ''}`;
  if (chrome) return `Ordinateur (Chrome ${chrome[1]})`;
  return 'Appareil inconnu';
}
