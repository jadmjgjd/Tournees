import { describe, expect, it } from 'vitest';
import {
  DUREE_ESSAI_MS,
  bilan,
  decrireAppareil,
  noterPosition,
  noterReseau,
  noterVisibilite,
  nouvelEssai,
  precisionMediane,
  rapport,
  terminer,
} from '../src/essai';

const T0 = new Date(2026, 11, 30, 5, 0, 0).getTime();
const contexte = {
  appareil: 'iPhone iOS 18.5',
  installee: true,
  carteOk: true,
  carteMo: 24,
  carteVueSansReseau: true,
  voixNom: 'Thomas (fr-FR)',
  voixHorsLigne: true,
  trace: { metres: 38214.4, points: 9120, arrets: 212, demiTours: 3, rejetees: 7 },
};

function essaiParfait() {
  const e = nouvelEssai(T0, true, true);
  e.ecranObtenu = true;
  e.annonces = 6;
  for (let s = 1; s <= 1800; s++) noterPosition(e, T0 + s * 1000, 5);
  terminer(e, T0 + DUREE_ESSAI_MS);
  return e;
}

describe('essai', () => {
  it('un essai sans accroc est bon partout', () => {
    const e = essaiParfait();
    expect(bilan(e, T0 + DUREE_ESSAI_MS)).toEqual({ dureeMin: 30, complet: true, gps: 'ok', ecran: 'ok', voix: 'ok' });
    expect(e.trouMaxMs).toBe(1000);
    expect(precisionMediane(e)).toBe(5);
  });

  it('repère un trou de GPS, y compris en fin d\'essai', () => {
    const e = nouvelEssai(T0, true, true);
    noterPosition(e, T0 + 1000, 8);
    noterPosition(e, T0 + 41000, 8);
    expect(e.trouMaxMs).toBe(40000);
    expect(bilan(e, T0 + 42000).gps).toBe('alerte');

    const f = nouvelEssai(T0, true, true);
    noterPosition(f, T0 + 1000, 8);
    expect(bilan(f, T0 + 5000).gps).toBe('ok');
    expect(bilan(f, T0 + 60000).gps).toBe('alerte');
    terminer(f, T0 + 60000);
    expect(f.trouMaxMs).toBe(59000);
  });

  it('sans aucune position, le GPS est en échec', () => {
    const e = nouvelEssai(T0, true, true);
    terminer(e, T0 + 60000);
    expect(bilan(e, T0 + 60000).gps).toBe('ko');
    expect(precisionMediane(e)).toBeNull();
  });

  it('compte les coupures de réseau et leur durée', () => {
    const e = nouvelEssai(T0, true, true);
    noterReseau(e, T0 + 10000, false);
    noterReseau(e, T0 + 12000, false);
    noterReseau(e, T0 + 70000, true);
    noterReseau(e, T0 + 100000, false);
    terminer(e, T0 + 130000);
    expect(e.coupuresReseau).toBe(2);
    expect(e.msSansReseau).toBe(90000);
  });

  it('un essai démarré sans réseau compte une coupure dès le début', () => {
    const e = nouvelEssai(T0, true, false);
    terminer(e, T0 + 5000);
    expect(e.coupuresReseau).toBe(1);
    expect(e.msSansReseau).toBe(5000);
  });

  it('compte les passages en arrière-plan', () => {
    const e = nouvelEssai(T0, true, true);
    noterVisibilite(e, T0 + 1000, false);
    noterVisibilite(e, T0 + 21000, true);
    expect(e.passagesArrierePlan).toBe(1);
    expect(e.msArrierePlan).toBe(20000);
  });

  it('écran : non supporté, refusé ou perdu', () => {
    const e = nouvelEssai(T0, false, true);
    expect(bilan(e, T0).ecran).toBe('ko');
    const f = nouvelEssai(T0, true, true);
    expect(bilan(f, T0).ecran).toBe('ko');
    f.ecranObtenu = true;
    expect(bilan(f, T0).ecran).toBe('ok');
    f.ecranPertes = 1;
    expect(bilan(f, T0).ecran).toBe('alerte');
  });

  it('la médiane de précision ignore les valeurs extrêmes', () => {
    const e = nouvelEssai(T0, true, true);
    [4, 5, 6, 7, 800, 5000].forEach((p, i) => noterPosition(e, T0 + (i + 1) * 1000, p));
    expect(precisionMediane(e)).toBe(6);
  });

  it('le rapport tient en dix lignes et ne contient aucune position', () => {
    const texte = rapport(essaiParfait(), contexte, T0 + DUREE_ESSAI_MS);
    const lignes = texte.split('\n');
    expect(lignes).toHaveLength(10);
    expect(lignes[0]).toBe('ESSAI TECHNIQUE (30/12 05:00)');
    expect(lignes[2]).toBe('DUREE 30 min | 30 min atteintes');
    expect(lignes[8]).toBe('ARRIERE-PLAN 0 fois | 0 s | reprises après fermeture: 0');
    expect(lignes[9]).toBe('TRACE 38214 m | 9120 points | 212 arrêts | 3 demi-tours | 7 imprécises ignorées');
    expect(lignes[4]).toBe('GPS ok | 1800 positions | trou max 1 s | précision médiane 5 m');
    expect(texte).not.toMatch(/\d{1,2}\.\d{4,}/);
    expect(rapport(essaiParfait(), { ...contexte, trace: null }, T0 + DUREE_ESSAI_MS).split('\n')[9]).toBe('TRACE aucune');
  });

  it('terminer deux fois ne change rien', () => {
    const e = essaiParfait();
    const avant = JSON.stringify(e);
    terminer(e, T0 + DUREE_ESSAI_MS + 99999);
    expect(JSON.stringify(e)).toBe(avant);
  });
});

describe('decrireAppareil', () => {
  it('reconnaît un iPhone', () => {
    const agent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
    expect(decrireAppareil(agent)).toBe('iPhone iOS 18.5 (Safari 18.5)');
  });
  it('reconnaît un Android', () => {
    const agent = 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
    expect(decrireAppareil(agent)).toBe('Android 14 (Chrome 130)');
  });
});
