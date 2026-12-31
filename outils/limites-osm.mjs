// Des voies d'OpenStreetMap au fichier des limitations de l'appli. Code pur : pas de réseau ici, donc testable.

/** Les voies où roule un camion. Les chemins, pistes cyclables et trottoirs n'en sont pas. */
const VOIES_ROULABLES = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$/;

/** Ce que valent en France les limites données par un mot plutôt que par un nombre. */
const SOUS_ENTENDUES = {
  'FR:urban': 50,
  'FR:rural': 80,
  'FR:zone30': 30,
  'FR:30': 30,
  'FR:zone20': 20,
  'FR:20': 20,
  'FR:living_street': 20,
  'FR:trunk': 110,
  'FR:motorway': 130,
};

/** « 50 » ou « 50 km/h » → 50. Tout le reste (miles, « signals », « none »…) → null. */
function nombre(valeur) {
  const m = /^(\d{1,3})(\s*km\/h)?$/.exec(String(valeur).trim());
  return m ? Number(m[1]) : null;
}

/**
 * La limite d'une voie d'après ses étiquettes OpenStreetMap, en km/h, ou null si elle n'est pas connue.
 * On ne devine rien : une rue sans étiquette n'a pas de limite ici, sauf la zone de rencontre, qui vaut 20 par la loi.
 */
export function limiteDe(tags) {
  if (!tags || !VOIES_ROULABLES.test(tags.highway ?? '')) return null;
  let limite = null;
  if (tags.maxspeed !== undefined) limite = nombre(tags.maxspeed) ?? SOUS_ENTENDUES[tags.maxspeed] ?? null;
  if (limite === null) {
    for (const cle of ['maxspeed:type', 'source:maxspeed', 'zone:maxspeed']) {
      const v = SOUS_ENTENDUES[tags[cle]];
      if (v !== undefined) {
        limite = v;
        break;
      }
    }
  }
  if (limite === null && tags.highway === 'living_street') limite = 20;
  // C'est un camion qui roule : une limite propre aux poids lourds, plus basse, passe devant.
  const poidsLourds = tags['maxspeed:hgv'] !== undefined ? nombre(tags['maxspeed:hgv']) : null;
  if (poidsLourds !== null && (limite === null || poidsLourds < limite)) limite = poidsLourds;
  return limite !== null && limite >= 5 && limite <= 130 ? limite : null;
}

const PAS_PAR_DEGRE = 100000;

/**
 * Fabrique le fichier des limitations à partir de la réponse d'OpenStreetMap (voies avec leur géométrie).
 * Rend aussi de quoi juger le résultat d'un coup d'œil.
 */
export function construireLimites(elements, zone, date) {
  const voies = [];
  const parLimite = {};
  let points = 0;
  let sansLimite = 0;
  for (const e of elements) {
    if (e.type !== 'way' || !Array.isArray(e.geometry)) continue;
    const limite = limiteDe(e.tags);
    if (limite === null) {
      sansLimite += 1;
      continue;
    }
    const ligne = [limite];
    let x = 0;
    let y = 0;
    let gardes = 0;
    for (const p of e.geometry) {
      if (!p || !Number.isFinite(p.lon) || !Number.isFinite(p.lat)) continue;
      const px = Math.round(p.lon * PAS_PAR_DEGRE);
      const py = Math.round(p.lat * PAS_PAR_DEGRE);
      // Deux points au même endroit n'apportent rien.
      if (gardes > 0 && px === x && py === y) continue;
      ligne.push(px - x, py - y);
      x = px;
      y = py;
      gardes += 1;
    }
    if (gardes < 2) continue;
    voies.push(ligne);
    points += gardes;
    parLimite[limite] = (parLimite[limite] ?? 0) + 1;
  }
  return {
    fichier: { format: 'tournees-limites', version: 1, date, zone, voies },
    bilan: { voies: voies.length, points, sansLimite, parLimite },
  };
}

/** La question posée à OpenStreetMap (langage Overpass) : les voies roulables de la zone qui disent leur limite. */
export function question([ouest, sud, est, nord]) {
  const voies = '["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$"]';
  return `[out:json][timeout:240][bbox:${sud},${ouest},${nord},${est}];
(
  way${voies}["maxspeed"];
  way${voies}["maxspeed:type"];
  way${voies}["source:maxspeed"];
  way${voies}["zone:maxspeed"];
  way["highway"="living_street"];
);
out tags geom qt;`;
}
