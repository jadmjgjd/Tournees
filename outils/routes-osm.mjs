// Des voies d'OpenStreetMap au réseau des rues de l'appli : on garde ce qui se roule en camion, on coupe les voies
// aux carrefours, et on écrit le tout de façon compacte. Code pur : pas de réseau ici, donc testable.
import { limiteDe } from './limites-osm.mjs';

/** Vitesse par défaut (km/h) de chaque genre de voie, quand OpenStreetMap ne donne pas de limite. */
const VITESSES = {
  motorway: 90,
  trunk: 80,
  primary: 50,
  secondary: 50,
  tertiary: 40,
  unclassified: 40,
  residential: 30,
  living_street: 15,
  service: 15,
  pedestrian: 8,
  track: 10,
};

/** Les voies de desserte où un camion de collecte n'a rien à faire, et qui gonfleraient le fichier. */
const SERVICES_ECARTES = new Set(['parking_aisle', 'driveway', 'drive-through', 'emergency_access']);

const DEUX_SENS = 0;
const ALLER_SEUL = 1;
const RETOUR_SEUL = 2;

/**
 * Ce que l'appli retient d'une voie : son sens, sa vitesse, son nom. Rend null pour ce qui ne se roule pas.
 * Les rues piétonnes et les voies privées sont gardées, mais lentes : un camion de collecte y passe,
 * et un itinéraire ne doit les prendre que s'il n'y a pas mieux.
 */
export function profil(tags) {
  if (!tags || typeof tags.highway !== 'string') return null;
  const lien = tags.highway.endsWith('_link');
  const genre = lien ? tags.highway.slice(0, -5) : tags.highway;
  if (!(genre in VITESSES)) return null;
  if (tags.area === 'yes') return null;
  if (genre === 'track' && tags.tracktype !== 'grade1') return null;
  if (genre === 'service' && SERVICES_ECARTES.has(tags.service)) return null;

  let vitesse = limiteDe(tags) ?? VITESSES[genre];
  if (lien) vitesse = Math.min(vitesse, Math.max(30, VITESSES[genre] - 20));
  const ferme = ['no', 'private'].includes(tags.access) || tags.motor_vehicle === 'no' || tags.vehicle === 'no';
  if (ferme || genre === 'pedestrian') vitesse = Math.min(vitesse, 8);

  let sens = DEUX_SENS;
  const unique = tags.oneway;
  if (unique === 'yes' || unique === 'true' || unique === '1') sens = ALLER_SEUL;
  else if (unique === '-1' || unique === 'reverse') sens = RETOUR_SEUL;
  // Un rond-point et une autoroute sont à sens unique sans qu'on le dise ; une bretelle, non.
  else if (unique !== 'no' && (tags.junction === 'roundabout' || tags.junction === 'circular' || tags.highway === 'motorway')) sens = ALLER_SEUL;

  return { sens, vitesse: Math.max(3, Math.min(130, Math.round(vitesse))), nom: typeof tags.name === 'string' ? tags.name.trim() : '' };
}

const PAS_PAR_DEGRE = 100000;
const M_PAR_DEG = 111195;

function metres(a, b) {
  const kx = M_PAR_DEG * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot((b.lon - a.lon) * kx, (b.lat - a.lat) * M_PAR_DEG);
}

/**
 * Fabrique le fichier du réseau à partir de la réponse d'OpenStreetMap : des voies avec leurs étiquettes,
 * la liste de leurs nœuds et leur géométrie. Rend aussi de quoi juger le résultat d'un coup d'œil.
 */
export function construireRoutes(elements, zone, date) {
  // 1. Les voies qui se roulent, une seule fois chacune (une voie à cheval sur deux morceaux de la zone arrive deux fois).
  const voies = new Map();
  for (const e of elements) {
    if (e.type !== 'way' || voies.has(e.id) || !Array.isArray(e.nodes) || !Array.isArray(e.geometry) || e.nodes.length !== e.geometry.length) continue;
    const p = profil(e.tags);
    if (p) voies.set(e.id, { ...p, nodes: e.nodes, geometry: e.geometry });
  }

  // 2. Les carrefours : un nœud où passent deux voies, ou deux fois la même, ou le bout d'une voie.
  const passages = new Map();
  const compter = (id, n) => passages.set(id, (passages.get(id) ?? 0) + n);
  for (const v of voies.values()) {
    v.nodes.forEach((id, i) => compter(id, i === 0 || i === v.nodes.length - 1 ? 2 : 1));
  }
  const carrefour = (id) => (passages.get(id) ?? 0) >= 2;

  // 3. Les tronçons : chaque voie est coupée à ses carrefours.
  const troncons = [];
  const position = new Map();
  for (const v of voies.values()) {
    let depart = -1;
    let points = [];
    const finir = (i) => {
      const de = v.nodes[depart];
      const vers = v.nodes[i];
      // Un tronçon qui revient à son point de départ sans rien entre les deux ne mène nulle part.
      if (depart !== -1 && (de !== vers || points.length > 0)) troncons.push({ de, vers, sens: v.sens, vitesse: v.vitesse, nom: v.nom, points });
    };
    for (let i = 0; i < v.nodes.length; i++) {
      const g = v.geometry[i];
      // Un point sans coordonnées (hors de la zone demandée) coupe la voie.
      if (!g || !Number.isFinite(g.lat) || !Number.isFinite(g.lon)) {
        depart = -1;
        points = [];
        continue;
      }
      if (depart === -1) {
        depart = i;
        points = [];
        position.set(v.nodes[i], g);
        continue;
      }
      if (carrefour(v.nodes[i]) || i === v.nodes.length - 1 || !v.geometry[i + 1]) {
        position.set(v.nodes[i], g);
        finir(i);
        depart = i;
        points = [];
      } else {
        points.push(g);
      }
    }
  }

  // 4. On ne garde que le grand réseau d'un seul tenant : un bout de rue isolé ne mène à rien.
  const chef = new Map();
  const trouver = (x) => {
    let r = x;
    while (chef.get(r) !== r) r = chef.get(r);
    let y = x;
    while (chef.get(y) !== r) {
      const suivant = chef.get(y);
      chef.set(y, r);
      y = suivant;
    }
    return r;
  };
  for (const t of troncons) {
    if (!chef.has(t.de)) chef.set(t.de, t.de);
    if (!chef.has(t.vers)) chef.set(t.vers, t.vers);
    const a = trouver(t.de);
    const b = trouver(t.vers);
    if (a !== b) chef.set(a, b);
  }
  const tailles = new Map();
  for (const t of troncons) tailles.set(trouver(t.de), (tailles.get(trouver(t.de)) ?? 0) + 1);
  let grand = null;
  for (const [r, n] of tailles) if (grand === null || n > tailles.get(grand)) grand = r;
  const gardes = troncons.filter((t) => trouver(t.de) === grand);

  // 5. Les nœuds, rangés par voisinage pour que leurs écarts restent petits, donc le fichier léger.
  const ids = new Set();
  for (const t of gardes) {
    ids.add(t.de);
    ids.add(t.vers);
  }
  // Par carreau d'un centième de degré (environ un kilomètre), puis du sud au nord et d'ouest en est.
  const rang = new Map();
  for (const id of ids) {
    const p = position.get(id);
    rang.set(id, [Math.floor(p.lat * 100), Math.floor(p.lon * 100), p.lat, p.lon]);
  }
  const ordre = [...ids].sort((a, b) => {
    const ra = rang.get(a);
    const rb = rang.get(b);
    return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2] || ra[3] - rb[3];
  });
  const numero = new Map(ordre.map((id, i) => [id, i]));
  const noeuds = [];
  let x = 0;
  let y = 0;
  for (const id of ordre) {
    const p = position.get(id);
    const px = Math.round(p.lon * PAS_PAR_DEGRE);
    const py = Math.round(p.lat * PAS_PAR_DEGRE);
    noeuds.push(px - x, py - y);
    x = px;
    y = py;
  }

  // 6. Les tronçons, rangés par nœud de départ, avec leurs points en écarts.
  const noms = [''];
  const numeroNom = new Map([['', 0]]);
  gardes.sort((a, b) => numero.get(a.de) - numero.get(b.de) || numero.get(a.vers) - numero.get(b.vers));
  const file = [];
  let deAvant = 0;
  let metresTotal = 0;
  let pointsTotal = 0;
  for (const t of gardes) {
    const de = numero.get(t.de);
    const vers = numero.get(t.vers);
    if (!numeroNom.has(t.nom)) {
      numeroNom.set(t.nom, noms.length);
      noms.push(t.nom);
    }
    file.push(de - deAvant, vers - de, t.sens, t.vitesse, numeroNom.get(t.nom), 0);
    const ouK = file.length - 1;
    deAvant = de;
    let avant = position.get(t.de);
    let px = Math.round(avant.lon * PAS_PAR_DEGRE);
    let py = Math.round(avant.lat * PAS_PAR_DEGRE);
    let k = 0;
    for (const p of t.points) {
      const qx = Math.round(p.lon * PAS_PAR_DEGRE);
      const qy = Math.round(p.lat * PAS_PAR_DEGRE);
      metresTotal += metres(avant, p);
      avant = p;
      // Deux points au même endroit n'apportent rien.
      if (qx === px && qy === py) continue;
      file.push(qx - px, qy - py);
      px = qx;
      py = qy;
      k += 1;
    }
    metresTotal += metres(avant, position.get(t.vers));
    file[ouK] = k;
    pointsTotal += k;
  }

  return {
    fichier: { format: 'tournees-routes', version: 1, date, zone, noms, noeuds, troncons: file },
    bilan: { voies: voies.size, troncons: gardes.length, ecartes: troncons.length - gardes.length, noeuds: ordre.length, points: pointsTotal, noms: noms.length - 1, km: Math.round(metresTotal / 1000) },
  };
}

/** La question posée à OpenStreetMap (langage Overpass) : toutes les voies roulables d'un rectangle, avec leurs nœuds. */
export function questionRoutes([ouest, sud, est, nord]) {
  return `[out:json][timeout:300][bbox:${sud},${ouest},${nord},${est}];
way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|pedestrian|track)(_link)?$"];
out body geom qt;`;
}

/** Découpe une zone en `n` × `n` rectangles, pour poser des questions de taille raisonnable. */
export function decouper([ouest, sud, est, nord], n) {
  const morceaux = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const r = (v) => Math.round(v * 1e6) / 1e6;
      morceaux.push([r(ouest + ((est - ouest) * i) / n), r(sud + ((nord - sud) * j) / n), r(ouest + ((est - ouest) * (i + 1)) / n), r(sud + ((nord - sud) * (j + 1)) / n)]);
    }
  }
  return morceaux;
}
