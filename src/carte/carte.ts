// Affichage de la carte. Rien ici n'appelle le réseau : tuiles, polices et pictos
// viennent du téléphone.

import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import urlCalcul from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { PMTiles, Protocol, type Source } from 'pmtiles';
import { layers, namedFlavor } from '@protomaps/basemaps';
import type { Position } from '../services/position';
import { creerGlisse, ecartSigne } from './glisse';
import { choisirRue, genreDeRoute, type RueTrouvee, type Troncon } from './rue';
import { carreAutour, type RueAjoutee } from '../trace/rattachement';

maplibregl.setWorkerUrl(new URL(urlCalcul, document.baseURI).href);

// Carte de nuit, douce : fond bleu nuit, rues épaisses et plus claires que le fond, parcs verts,
// eau bleue. Rien de vif sur le fond : la seule couleur vive de la carte est le trajet.
const FOND = '#1a2233';
const BORD = '#131a28';
const theme = {
  ...namedFlavor('dark'),
  background: FOND,
  earth: FOND,
  park_a: '#1f5a44',
  park_b: '#236650',
  wood_a: '#1b3f33',
  wood_b: '#1b3f33',
  scrub_a: '#1c3a32',
  scrub_b: '#1c3a32',
  hospital: '#2a2438',
  school: '#262a40',
  industrial: '#1e2739',
  pedestrian: '#283350',
  water: '#1f5791',
  buildings: '#2a3550',
  minor_service_casing: BORD,
  minor_casing: BORD,
  link_casing: BORD,
  major_casing_early: BORD,
  major_casing_late: BORD,
  highway_casing_early: BORD,
  highway_casing_late: BORD,
  other: '#2f3b55',
  minor_service: '#3a4868',
  minor_a: '#4a5a7e',
  minor_b: '#4a5a7e',
  link: '#6276a0',
  major: '#6276a0',
  highway: '#7c91bd',
  railway: '#2a3550',
  boundaries: '#3a4868',
  tunnel_other: '#283250',
  tunnel_minor: '#2f3b58',
  tunnel_link: '#3d4b6b',
  tunnel_major: '#3d4b6b',
  tunnel_highway: '#4d5f85',
  bridges_other_casing: BORD,
  bridges_minor_casing: BORD,
  bridges_link_casing: BORD,
  bridges_major_casing: BORD,
  bridges_highway_casing: BORD,
  bridges_other: '#2f3b55',
  bridges_minor: '#4a5a7e',
  bridges_link: '#6276a0',
  bridges_major: '#6276a0',
  bridges_highway: '#7c91bd',
  roads_label_minor: '#dbe4f2',
  roads_label_minor_halo: BORD,
  roads_label_major: '#ffffff',
  roads_label_major_halo: BORD,
  ocean_label: '#8fb8e6',
  subplace_label: '#a9b8d0',
  subplace_label_halo: BORD,
  city_label: '#cdd8ea',
  city_label_halo: BORD,
  address_label: '#8493ad',
  address_label_halo: BORD,
};

/** Élargit une largeur de rue donnée par niveau de zoom : les rues se lisent mieux épaisses. */
function elargir(valeur: unknown, facteur: number): unknown {
  if (!Array.isArray(valeur) || valeur[0] !== 'interpolate') return valeur;
  return valeur.map((v, i) => (i >= 4 && i % 2 === 0 && typeof v === 'number' ? v * facteur : v));
}

/** Les seuls lieux nommés sur la carte : ceux qui servent de repère à un conducteur. Pas les commerces de détail. */
const REPERES = ['park', 'garden', 'forest', 'stadium', 'school', 'university', 'library', 'townhall', 'post_office', 'supermarket', 'station', 'museum', 'theatre', 'zoo', 'aerodrome'];

function couchesDeLaCarte(): maplibregl.LayerSpecification[] {
  const couches = layers('fond', theme, { lang: 'fr' });
  for (const c of couches) {
    if (c.id === 'pois' && c.type === 'symbol') {
      // Les repères n'apparaissent que de près, en plus gros que le réglage d'origine.
      c.minzoom = 15;
      c.filter = ['all', c.filter as maplibregl.ExpressionSpecification, ['in', ['get', 'kind'], ['literal', REPERES]]] as maplibregl.FilterSpecification;
      Object.assign(c.layout ?? {}, { 'text-size': 13, 'icon-size': 1.1 });
      Object.assign(c.paint ?? {}, { 'text-halo-color': BORD, 'text-halo-width': 1.5 });
    }
    // Les immeubles sont pleins : c'est leur forme qui fait reconnaître un quartier.
    if (c.id === 'buildings' && c.type === 'fill') Object.assign(c.paint ?? {}, { 'fill-opacity': 1 });

    if (!('source-layer' in c) || c['source-layer'] !== 'roads') continue;
    if (c.type === 'line' && c.paint) {
      const peinture = c.paint as Record<string, unknown>;
      // Le remplissage est doublé ; le bord suit, pour rester autour de la rue.
      if (peinture['line-gap-width'] !== undefined) peinture['line-gap-width'] = elargir(peinture['line-gap-width'], 2);
      else peinture['line-width'] = elargir(peinture['line-width'], 2);
    }
    if (c.type === 'symbol' && c.layout && c.id.startsWith('roads_labels')) {
      // Noms de rues en capitales espacées, le long de la rue : c'est ainsi qu'ils se lisent le mieux d'un coup d'œil.
      Object.assign(c.layout as Record<string, unknown>, {
        'text-size': c.id === 'roads_labels_major' ? 15 : 13,
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.08,
      });
    }
  }
  return couches;
}

const protocole = new Protocol();
maplibregl.addProtocol('pmtiles', protocole.tile);

/**
 * Les vues, de la plus proche à la plus large. La carte reste centrée sur le camion dans chacune.
 * De près, la carte est inclinée : on voit plus loin devant, comme à travers le pare-brise.
 */
const ZOOMS = [18, 17, 15.5, 13.5] as const;
const INCLINAISONS = [58, 55, 35, 0] as const;
const VUE_DEPART = 1;
/** Le camion repart : au bout de ce délai sans toucher la carte, elle revient sur lui toute seule. */
const RETOUR_AUTO_MS = 5000;
const VITESSE_ROULE = 2;
/** Le bleu du trajet : la seule couleur vive de la carte. Le même que sur l'icône de l'appli. */
const TRAJET = '#3ea6ff';
const FAIT = '#5d6f94';

/**
 * Le camion de collecte vu du dessus, l'avant vers le haut. Le milieu du dessin est le milieu du camion :
 * c'est lui qui est posé sur la position du GPS.
 */
const DESSIN_CAMION =
  '<svg viewBox="0 0 72 148" aria-hidden="true">' +
  '<defs><linearGradient id="phares" x1="0" y1="1" x2="0" y2="0">' +
  '<stop offset="0" stop-color="#fff3b8" stop-opacity="0.8"/><stop offset="1" stop-color="#fff3b8" stop-opacity="0"/>' +
  '</linearGradient></defs>' +
  // Le rond de position.
  `<circle cx="36" cy="74" r="34" fill="${TRAJET}" fill-opacity="0.22" stroke="${TRAJET}" stroke-opacity="0.6" stroke-width="2"/>` +
  // Le faisceau des phares.
  '<path d="M24 38 L8 4 H64 L48 38 Z" fill="url(#phares)"/>' +
  // L'ombre, puis les rétroviseurs.
  '<rect x="20" y="38" width="38" height="82" rx="8" fill="#000" fill-opacity="0.35"/>' +
  '<rect x="11" y="44" width="8" height="5" rx="2" fill="#0f1a30"/><rect x="53" y="44" width="8" height="5" rx="2" fill="#0f1a30"/>' +
  // La benne, ses nervures, et la trémie verte à l'arrière.
  '<rect x="17" y="60" width="38" height="54" rx="6" fill="#f4f7fb" stroke="#0f1a30" stroke-width="3"/>' +
  '<path d="M22 71 H50 M22 81 H50 M22 91 H50" stroke="#c3cee0" stroke-width="2.5" stroke-linecap="round"/>' +
  '<rect x="21" y="101" width="30" height="9" rx="3" fill="#3ddc84"/>' +
  // La cabine, son pare-brise et son gyrophare.
  `<rect x="19" y="34" width="34" height="25" rx="7" fill="${TRAJET}" stroke="#0f1a30" stroke-width="3"/>` +
  '<path d="M24 39 H48 L46 46 H26 Z" fill="#0f1a30"/>' +
  '<circle cx="36" cy="52" r="3.2" fill="#ffc53d"/>' +
  '</svg>';

/** Dessine un picto dans une petite image, pour le poser sur la carte. */
function picto(taille: number, dessin: (c: CanvasRenderingContext2D) => void): ImageData {
  const toile = document.createElement('canvas');
  toile.width = taille * 2;
  toile.height = taille * 2;
  const c = toile.getContext('2d')!;
  c.scale(2, 2);
  c.lineJoin = 'round';
  c.lineCap = 'round';
  dessin(c);
  return c.getImageData(0, 0, taille * 2, taille * 2);
}

/** Un petit bac roulant vert : c'est là qu'on s'arrête pour collecter. */
function pictoBac(): ImageData {
  return picto(40, (c) => {
    const formes = () => {
      c.beginPath();
      c.roundRect(7, 6, 26, 7, 3);
      c.moveTo(10, 14);
      c.lineTo(30, 14);
      c.lineTo(27.5, 33);
      c.lineTo(12.5, 33);
      c.closePath();
    };
    formes();
    c.strokeStyle = '#ffffff';
    c.lineWidth = 5;
    c.stroke();
    formes();
    c.fillStyle = '#2fc07a';
    c.fill();
    c.fillStyle = '#58dd9a';
    c.beginPath();
    c.roundRect(7, 6, 26, 7, 3);
    c.fill();
    c.strokeStyle = '#1c8f58';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(16.5, 18);
    c.lineTo(17.2, 29);
    c.moveTo(23.5, 18);
    c.lineTo(22.8, 29);
    c.stroke();
    c.fillStyle = '#131a28';
    c.strokeStyle = '#ffffff';
    c.lineWidth = 2;
    c.beginPath();
    c.arc(26, 34, 3.6, 0, Math.PI * 2);
    c.fill();
    c.stroke();
  });
}

/** La pointe de la flèche blanche posée sur le prochain virage. */
function pictoPointe(): ImageData {
  return picto(32, (c) => {
    c.beginPath();
    c.moveTo(16, 3);
    c.lineTo(29, 25);
    c.lineTo(3, 25);
    c.closePath();
    c.strokeStyle = BORD;
    c.lineWidth = 4;
    c.stroke();
    c.fillStyle = '#ffffff';
    c.fill();
  });
}

/** Un fanion jaune sur son mât : un endroit marqué à la main. */
function pictoFanion(): ImageData {
  return picto(36, (c) => {
    const drapeau = () => {
      c.beginPath();
      c.moveTo(6, 4);
      c.lineTo(30, 10);
      c.lineTo(6, 18);
      c.closePath();
    };
    c.strokeStyle = BORD;
    c.lineWidth = 6;
    c.beginPath();
    c.moveTo(6, 4);
    c.lineTo(6, 33);
    c.stroke();
    drapeau();
    c.stroke();
    c.strokeStyle = '#ffffff';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(6, 4);
    c.lineTo(6, 33);
    c.stroke();
    drapeau();
    c.fillStyle = '#ffc53d';
    c.fill();
  });
}

/** Un arrêt à poser sur la carte. Les heures servent à l'étiquette quand on le touche. */
export interface ArretCarte {
  lat: number;
  lon: number;
  debut?: number;
  fin?: number;
}

export interface Carte {
  /**
   * Donne la nouvelle position du camion. La flèche y glisse sans à-coup, et la carte avec elle si elle le suit.
   * `fait` (de 0 à 1) est l'avancement sur le parcours à suivre, quand il y en a un : il glisse du même pas.
   */
  montrerPosition(p: Position, fait?: number): void;
  /** Retire le camion de la carte, quand on ne le suit plus. */
  cacherCamion(): void;
  /** Dessine le trajet enregistré et ses arrêts. La ligne est en [longitude, latitude]. */
  montrerTrace(ligne: [number, number][], arrets: ArretCarte[]): void;
  /**
   * Dessine le parcours à suivre : ce qui reste en bleu vif, ce qui est fait en gris-bleu.
   * `fait` va de 0 (rien) à 1 (tout). Passer null pour l'effacer.
   */
  montrerParcours(ligne: [number, number][] | null, fait?: number): void;
  /** Pose une étiquette à chaque endroit marqué à la main. */
  montrerMarques(marques: { lat: number; lon: number; texte: string }[]): void;
  /** Dessine un bac à chacun de ces endroits. */
  montrerBacs(bacs: { lat: number; lon: number }[]): void;
  /** Surligne les rues qu'on a ajoutées à la tournée à la main : celle de ce nom, autour de l'endroit touché. */
  montrerRuesAjoutees(rues: RueAjoutee[]): void;
  /**
   * Pour ajouter une rue en la touchant : tant qu'un rappel est donné, chaque toucher l'appelle avec la rue touchée,
   * null s'il n'y a pas de rue sous le doigt, ou 'approche' si la carte était vue de trop loin pour viser une rue :
   * elle vient alors de se rapprocher de l'endroit touché, et c'est le toucher suivant qui choisira.
   * Passer null pour revenir à la carte ordinaire.
   */
  surRueTouchee(rappel: ((rue: RueTouchee | null | 'approche') => void) | null): void;
  /** Pose une flèche blanche sur le prochain virage. Passer null pour l'enlever. */
  montrerVirage(ligne: [number, number][] | null): void;
  /** Dessine le chemin qui ramène à la tournée (ou mène à son départ), en pointillés. null pour l'effacer. */
  montrerLiaison(ligne: [number, number][] | null): void;
  arretsVisibles(visible: boolean): void;
  /** Appelé quand on touche un arrêt sur la carte. */
  surArret(rappel: (a: { debut: number; fin: number }) => void): void;
  /** +1 pour voir de plus loin, -1 pour voir de plus près. Recentre sur le camion. */
  changerVue(pas: 1 | -1): void;
  /** Montre tout le trajet d'un coup, nord en haut. */
  toutVoir(): void;
  recentrer(): void;
  /** Vrai si la carte suit le camion. */
  suit(): boolean;
  surSuivi(rappel: (suit: boolean) => void): void;
  /** La rue sous le camion, d'après la carte. */
  rue(): RueTrouvee | null;
  /** Résout quand la carte a fini de dessiner ce qu'elle a à l'écran. */
  prete(): Promise<void>;
}

/** Le nom d'une route tel que la carte le porte, en français d'abord. */
const NOM_DE_RUE: maplibregl.ExpressionSpecification = ['coalesce', ['get', 'name:fr'], ['get', 'name'], ''];
/** Une rue ajoutée est surlignée jusqu'à cette distance (m) de l'endroit touché : pas la rue du même nom dans la commune d'à côté. */
const RAYON_RUE_AJOUTEE = 1200;

/** Sous ce zoom, on ne choisit pas une rue du doigt : un premier toucher rapproche la carte à ZOOM_APPROCHE. */
const ZOOM_POUR_VISER = 15.5;
const ZOOM_APPROCHE = 16.5;

/** Une rue touchée du doigt sur la carte. */
export interface RueTouchee {
  nom: string | null;
  /** L'endroit touché. */
  lat: number;
  lon: number;
  /** Les sommets de toute la rue (tous ses morceaux visibles qui portent ce nom), en [longitude, latitude]. */
  sommets: [number, number][];
}

export async function creerCarte(conteneur: HTMLElement, source: Source): Promise<Carte> {
  const archive = new PMTiles(source);
  protocole.add(archive);
  const entete = await archive.getHeader();
  const racine = new URL('.', document.baseURI).href;
  const couches = couchesDeLaCarte();
  const couchesRoutes = couches.filter((c) => c.type === 'line' && 'source-layer' in c && c['source-layer'] === 'roads').map((c) => c.id);

  const carte = new maplibregl.Map({
    container: conteneur,
    attributionControl: false,
    maxZoom: 19,
    minZoom: Math.max(0, Math.min(8, entete.minZoom)),
    bounds: [entete.minLon, entete.minLat, entete.maxLon, entete.maxLat],
    // Deux gestes seulement, déplacer et zoomer : l'orientation et l'inclinaison sont réglées par les vues.
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    maxPitch: 60,
    style: {
      version: 8,
      glyphs: `${racine}fonts/{fontstack}/{range}.pbf`,
      sprite: `${racine}sprites/dark`,
      sources: {
        fond: {
          type: 'vector',
          url: `pmtiles://${source.getKey()}`,
          attribution: '© OpenStreetMap',
        },
      },
      layers: couches,
    },
  });
  carte.touchZoomRotate.disableRotation();
  carte.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
  // Une échelle, utile quand on regarde la carte à plat. Elle est cachée pendant la conduite.
  carte.addControl(new maplibregl.ScaleControl({ unit: 'metric', maxWidth: 110 }), 'bottom-left');
  // La mention reste repliée : un petit « i » qu'on peut toucher, sans manger la carte.
  const replierMention = () => {
    const mention = conteneur.querySelector('.maplibregl-ctrl-attrib');
    mention?.classList.remove('maplibregl-compact-show');
    mention?.removeAttribute('open');
  };
  carte.once('load', replierMention);
  carte.on('resize', replierMention);

  const pret = new Promise<void>((resolve) => {
    carte.once('idle', () => resolve());
  });

  // ── Ce qu'on dessine par-dessus la carte : parcours à suivre, trajet enregistré, arrêts, prochain virage.
  let trace: { ligne: [number, number][]; arrets: ArretCarte[] } = { ligne: [], arrets: [] };
  let parcours: { ligne: [number, number][]; fait: number } | null = null;
  let virage: [number, number][] | null = null;
  let liaison: [number, number][] | null = null;
  let marques: { lat: number; lon: number; texte: string }[] = [];
  let bacs: { lat: number; lon: number }[] = [];
  let ruesAjoutees: RueAjoutee[] = [];
  let rappelRue: ((rue: RueTouchee | null | 'approche') => void) | null = null;
  let chargee = false;
  let arretsAffiches = true;
  let rappelArret: ((a: { debut: number; fin: number }) => void) | null = null;
  const rien = { type: 'FeatureCollection' as const, features: [] };
  const sourceDe = (nom: string) => carte.getSource(nom) as maplibregl.GeoJSONSource | undefined;
  const enLigne = (coords: [number, number][]) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: coords } });

  const dessinerTrace = () => {
    sourceDe('trace')?.setData(parcours || trace.ligne.length < 2 ? rien : enLigne(trace.ligne));
    sourceDe('arrets')?.setData({
      type: 'FeatureCollection',
      features: trace.arrets.map((a) => ({
        type: 'Feature' as const,
        properties: { debut: a.debut ?? 0, fin: a.fin ?? 0 },
        geometry: { type: 'Point' as const, coordinates: [a.lon, a.lat] },
      })),
    });
  };
  const nomDe = (f: { properties: Record<string, unknown> }): string | null => {
    const nom = f.properties['name:fr'] ?? f.properties.name ?? null;
    return typeof nom === 'string' && nom.trim() !== '' ? nom : null;
  };
  const lignesDe = (f: maplibregl.MapGeoJSONFeature): [number, number][][] => {
    const g = f.geometry;
    return (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []) as [number, number][][];
  };
  /** Le filtre qui ne garde, parmi les routes de la carte, que les rues ajoutées à la main. */
  const filtreRuesAjoutees = (): maplibregl.FilterSpecification => {
    if (ruesAjoutees.length === 0) return ['in', NOM_DE_RUE, ['literal', []]];
    // Le nom ne suffit pas : on ne garde que la rue de ce nom autour de l'endroit touché.
    return ['any', ...ruesAjoutees.map((r) => ['all', ['==', NOM_DE_RUE, r.nom], ['within', carreAutour(r, RAYON_RUE_AJOUTEE)]])] as unknown as maplibregl.FilterSpecification;
  };
  const dessinerRuesAjoutees = () => {
    carte.setFilter('rues-ajoutees', filtreRuesAjoutees());
    // Combien de morceaux de rue sont surlignés à l'écran, lisible de l'extérieur : sert aux essais automatiques.
    void carte.once('idle').then(() => {
      conteneur.dataset.ruesSurlignees = String(carte.queryRenderedFeatures({ layers: ['rues-ajoutees'] }).length);
    });
  };
  /** La rue sous le doigt : la plus proche du toucher, à une vingtaine de pixels près. */
  const rueTouchee = (e: maplibregl.MapMouseEvent): RueTouchee | null => {
    const marge = 22;
    const proches = carte.queryRenderedFeatures(
      [
        [e.point.x - marge, e.point.y - marge],
        [e.point.x + marge, e.point.y + marge],
      ],
      { layers: couchesRoutes },
    );
    const ici = { lat: e.lngLat.lat, lon: e.lngLat.lng };
    // La marge en mètres : ce que valent ces pixels au zoom où l'on est.
    const metresParPixel = (78271.5 * Math.cos((ici.lat * Math.PI) / 180)) / 2 ** carte.getZoom();
    const troncons: Troncon[] = proches.flatMap((f) => lignesDe(f).map((coords) => ({ nom: nomDe(f), genre: '', sensUnique: false, coords })));
    // À distance égale, une rue qui a un nom passe avant un bout de voie sans nom.
    const trouvee = choisirRue(troncons.filter((t) => t.nom !== null), ici, null, marge * metresParPixel) ?? choisirRue(troncons, ici, null, marge * metresParPixel);
    if (!trouvee) return null;
    // Toute la rue : tous ses morceaux connus de la carte autour d'ici, même hors de l'écran, qui portent ce nom.
    // Sans nom, seulement ce qui est sous le doigt.
    const morceaux = trouvee.nom === null ? proches.filter((f) => nomDe(f) === null) : carte.querySourceFeatures('fond', { sourceLayer: 'roads', filter: ['==', NOM_DE_RUE, trouvee.nom] });
    // Pas plus loin que le surlignage : la rue du même nom dans la commune d'à côté n'est pas celle-ci.
    const dLat = RAYON_RUE_AJOUTEE / 111195;
    const dLon = dLat / Math.cos((ici.lat * Math.PI) / 180);
    const sommets = morceaux.flatMap((f) => lignesDe(f as maplibregl.MapGeoJSONFeature).flat()).filter(([lon, lat]) => Math.abs(lat - ici.lat) < dLat && Math.abs(lon - ici.lon) < dLon);
    return { nom: trouvee.nom, lat: ici.lat, lon: ici.lon, sommets };
  };
  const dessinerBacs = () => {
    sourceDe('bacs')?.setData({
      type: 'FeatureCollection',
      features: bacs.map((b) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: [b.lon, b.lat] } })),
    });
  };
  const dessinerMarques = () => {
    sourceDe('marques')?.setData({
      type: 'FeatureCollection',
      features: marques.map((m) => ({ type: 'Feature' as const, properties: { texte: m.texte }, geometry: { type: 'Point' as const, coordinates: [m.lon, m.lat] } })),
    });
  };
  const degrade = (fait: number): maplibregl.ExpressionSpecification => {
    const f = Math.max(0.0001, Math.min(0.9999, fait));
    return ['step', ['line-progress'], FAIT, f, TRAJET];
  };
  const dessinerParcours = () => {
    sourceDe('parcours')?.setData(parcours && parcours.ligne.length >= 2 ? enLigne(parcours.ligne) : rien);
    if (parcours) carte.setPaintProperty('parcours', 'line-gradient', degrade(parcours.fait));
  };
  const dessinerLiaison = () => {
    sourceDe('liaison')?.setData(liaison !== null && liaison.length >= 2 ? enLigne(liaison) : rien);
  };
  const dessinerVirage = () => {
    const ok = virage !== null && virage.length >= 2;
    sourceDe('virage')?.setData(ok ? enLigne(virage!) : rien);
    if (!ok) {
      sourceDe('virage-pointe')?.setData(rien);
      return;
    }
    const bout = virage![virage!.length - 1];
    const avant = virage![virage!.length - 2];
    const cap = (Math.atan2((bout[0] - avant[0]) * Math.cos((bout[1] * Math.PI) / 180), bout[1] - avant[1]) * 180) / Math.PI;
    sourceDe('virage-pointe')?.setData({ type: 'Feature', properties: { cap }, geometry: { type: 'Point', coordinates: bout } });
  };

  carte.once('load', () => {
    carte.addImage('bac', pictoBac(), { pixelRatio: 2 });
    carte.addImage('pointe', pictoPointe(), { pixelRatio: 2 });
    carte.addImage('fanion', pictoFanion(), { pixelRatio: 2 });
    for (const nom of ['trace', 'queue', 'arrets', 'bacs', 'marques', 'virage', 'virage-pointe', 'liaison']) carte.addSource(nom, { type: 'geojson', data: rien });
    carte.addSource('parcours', { type: 'geojson', data: rien, lineMetrics: true });

    // Trait épais et rond, bordé de sombre : il se détache des rues claires comme des rues sombres.
    const epaisseur = ['interpolate', ['linear'], ['zoom'], 12, 4, 16, 8, 19, 16] as maplibregl.ExpressionSpecification;
    const bord = ['interpolate', ['linear'], ['zoom'], 12, 7, 16, 13, 19, 23] as maplibregl.ExpressionSpecification;
    const arrondi = { 'line-cap': 'round' as const, 'line-join': 'round' as const };
    carte.addLayer({ id: 'parcours-bord', type: 'line', source: 'parcours', layout: arrondi, paint: { 'line-color': BORD, 'line-width': bord } });
    carte.addLayer({ id: 'parcours', type: 'line', source: 'parcours', layout: arrondi, paint: { 'line-width': epaisseur, 'line-gradient': degrade(0) } });
    carte.addLayer({ id: 'trace-bord', type: 'line', source: 'trace', layout: arrondi, paint: { 'line-color': BORD, 'line-width': bord } });
    carte.addLayer({ id: 'trace', type: 'line', source: 'trace', layout: arrondi, paint: { 'line-color': TRAJET, 'line-width': epaisseur } });
    // Le bout de trait qui relie le dernier point enregistré au camion : le trait suit la flèche sans à-coup.
    carte.addLayer({ id: 'queue', type: 'line', source: 'queue', layout: arrondi, paint: { 'line-color': TRAJET, 'line-width': epaisseur } });
    // La liaison : le chemin pour rejoindre la tournée. En pointillés clairs, pour ne pas la confondre avec elle.
    carte.addLayer({ id: 'liaison-bord', type: 'line', source: 'liaison', layout: arrondi, paint: { 'line-color': BORD, 'line-width': bord } });
    carte.addLayer({
      id: 'liaison',
      type: 'line',
      source: 'liaison',
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': '#bfeaff', 'line-width': epaisseur, 'line-dasharray': [1.1, 0.9] },
    });
    // La flèche du prochain virage : blanche, par-dessus le trait bleu.
    carte.addLayer({
      id: 'virage-bord',
      type: 'line',
      source: 'virage',
      layout: arrondi,
      paint: { 'line-color': BORD, 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 8, 19, 20] },
    });
    carte.addLayer({
      id: 'virage',
      type: 'line',
      source: 'virage',
      layout: arrondi,
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 4, 19, 12] },
    });
    carte.addLayer({
      id: 'virage-pointe',
      type: 'symbol',
      source: 'virage-pointe',
      layout: {
        'icon-image': 'pointe',
        'icon-rotate': ['get', 'cap'],
        'icon-rotation-alignment': 'map',
        'icon-pitch-alignment': 'map',
        'icon-size': ['interpolate', ['linear'], ['zoom'], 14, 0.6, 19, 1.5],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    });
    // Les rues ajoutées à la main : un liseré jaune en pointillés sur toute la rue, sous le trajet.
    carte.addLayer({
      id: 'rues-ajoutees',
      type: 'line',
      source: 'fond',
      'source-layer': 'roads',
      filter: filtreRuesAjoutees(),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#ffc53d',
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 12, 3, 16, 7, 19, 16],
        'line-dasharray': [1.2, 1.2],
        'line-opacity': 0.95,
      },
    }, 'parcours-bord');
    // Les arrêts repérés tout seuls : un simple rond clair. Un arrêt peut être un bac, un feu rouge ou un bouchon :
    // l'appli ne le sait pas, elle ne prétend donc rien.
    const visibilite = arretsAffiches ? ('visible' as const) : ('none' as const);
    carte.addLayer({
      id: 'arrets-points',
      type: 'circle',
      source: 'arrets',
      maxzoom: 15,
      layout: { visibility: visibilite },
      paint: { 'circle-radius': 3, 'circle-color': '#c9d4e8', 'circle-stroke-color': BORD, 'circle-stroke-width': 1.5 },
    });
    carte.addLayer({
      id: 'arrets',
      type: 'circle',
      source: 'arrets',
      minzoom: 15,
      layout: { visibility: visibilite },
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 15, 4, 18, 7],
        'circle-color': '#eef3fb',
        'circle-stroke-color': '#5d6f94',
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 15, 2, 18, 3.5],
      },
    });
    // Les bacs : seulement là où le conducteur a appuyé, dessinés du côté de la route où ils se trouvent.
    carte.addLayer({
      id: 'bacs-points',
      type: 'circle',
      source: 'bacs',
      maxzoom: 15,
      paint: { 'circle-radius': 3.5, 'circle-color': '#58dd9a', 'circle-stroke-color': BORD, 'circle-stroke-width': 1.5 },
    });
    carte.addLayer({
      id: 'bacs',
      type: 'symbol',
      source: 'bacs',
      minzoom: 15,
      layout: {
        'icon-image': 'bac',
        'icon-size': ['interpolate', ['linear'], ['zoom'], 15, 0.55, 18, 1],
        'icon-anchor': 'center',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    });
    // Les endroits marqués à la main : un fanion et son étiquette, visibles de près comme de loin.
    carte.addLayer({
      id: 'marques',
      type: 'symbol',
      source: 'marques',
      layout: {
        'icon-image': 'fanion',
        'icon-anchor': 'bottom-left',
        'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.6, 17, 1],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'text-field': ['step', ['zoom'], '', 14.5, ['get', 'texte']],
        'text-font': ['Noto Sans Medium'],
        'text-size': 13,
        'text-anchor': 'top',
        'text-offset': [0, 0.3],
        'text-max-width': 9,
        'text-optional': true,
      },
      paint: { 'text-color': '#ffd866', 'text-halo-color': BORD, 'text-halo-width': 2 },
    });
    // Zone de toucher large autour de chaque arrêt : un doigt n'est pas une souris.
    carte.on('click', (e) => {
      // En mode « ajouter une rue », un toucher désigne une rue et rien d'autre.
      if (rappelRue) {
        // Vue de trop loin, les rues se touchent presque : le doigt en couvrirait plusieurs. On se rapproche d'abord.
        if (carte.getZoom() < ZOOM_POUR_VISER) {
          derniereAction = Date.now();
          carte.easeTo({ center: e.lngLat, zoom: ZOOM_APPROCHE, bearing: 0, pitch: 0, duration: 500 });
          rappelRue('approche');
          return;
        }
        rappelRue(rueTouchee(e));
        return;
      }
      const marge = 20;
      const touches = carte.queryRenderedFeatures(
        [
          [e.point.x - marge, e.point.y - marge],
          [e.point.x + marge, e.point.y + marge],
        ],
        { layers: ['arrets', 'arrets-points'] },
      );
      const p = touches[0]?.properties;
      if (p && rappelArret && Number(p.fin) > 0) rappelArret({ debut: Number(p.debut), fin: Number(p.fin) });
    });
    chargee = true;
    dessinerParcours();
    dessinerTrace();
    dessinerMarques();
    dessinerBacs();
    dessinerVirage();
    dessinerLiaison();
  });

  // ── Le camion, vu du dessus : cabine bleue, benne blanche, phares allumés vers l'avant.
  // Il tourne avec la route mais reste face à celui qui regarde : couché sur la carte inclinée, il serait écrasé et illisible.
  // Le rond bleu autour de lui le fait repérer de loin.
  const point = document.createElement('div');
  point.className = 'ma-position';
  point.innerHTML = DESSIN_CAMION;
  const marqueur = new maplibregl.Marker({ element: point, rotationAlignment: 'map', pitchAlignment: 'viewport' });
  let pose = false;
  /** La dernière position reçue du GPS. */
  let position: Position | null = null;

  // ── Le mouvement. Le GPS ne donne qu'une position par seconde : entre deux, la flèche glisse de l'une
  // à l'autre, image par image, et la carte avec elle. Rien ne saute, et la flèche ne recule jamais d'elle-même.
  const glisse = creerGlisse();
  let dernierePosition = 0;
  let capCamera = 0;
  let zoomCamera: number = ZOOMS[VUE_DEPART];
  let pitchCamera: number = INCLINAISONS[VUE_DEPART];
  /** Au recentrage : ce qui sépare encore le centre de la carte du camion. Fond à zéro en une demi-seconde. */
  let decalage = { lon: 0, lat: 0 };
  /** La marge du haut, qui place le camion dans le bas de la carte. Elle aussi revient en douceur. */
  let margeCamera = 0;
  let faitDepart = 0;
  let faitArrivee = 0;
  let faitAffiche = -1;
  let boucle: number | null = null;
  let derniereImage = 0;

  // ── Le suivi : la carte reste sur le camion tant qu'on ne la déplace pas à la main.
  let vue = VUE_DEPART;
  let suivi = true;
  let derniereAction = 0;
  let rappelSuivi: ((suit: boolean) => void) | null = null;
  const definirSuivi = (s: boolean) => {
    if (suivi === s) return;
    suivi = s;
    if (s) {
      // La carte reprend exactement là où elle est, puis rejoint le camion en douceur : rien ne saute.
      carte.stop();
      capCamera = carte.getBearing();
      zoomCamera = carte.getZoom();
      pitchCamera = carte.getPitch();
      margeCamera = carte.getPadding().top ?? 0;
      const centre = carte.getCenter();
      const ici = pose ? glisse.a(performance.now()) : null;
      decalage = ici ? { lon: centre.lng - ici.lon, lat: centre.lat - ici.lat } : { lon: 0, lat: 0 };
    }
    rappelSuivi?.(s);
  };
  // Dès qu'un doigt déplace ou zoome la carte, elle cesse de suivre le camion : on regarde où on veut.
  const geste = (e: { originalEvent?: unknown }) => {
    if (!e.originalEvent) return;
    derniereAction = Date.now();
    definirSuivi(false);
  };
  carte.on('dragstart', geste);
  carte.on('zoomstart', geste);
  // Tant que le doigt bouge, on ne reprend pas la main : le retour automatique attend la fin du geste.
  carte.on('move', (e) => {
    if (e.originalEvent) derniereAction = Date.now();
  });
  // L'état de la caméra, lisible de l'extérieur : il sert aux essais automatiques.
  carte.on('moveend', () => {
    const centre = carte.getCenter();
    conteneur.dataset.camera = `${carte.getZoom().toFixed(2)} ${carte.getPitch().toFixed(0)} ${centre.lat.toFixed(5)} ${centre.lng.toFixed(5)}`;
  });

  const SANS_MARGE = { top: 0, bottom: 0, left: 0, right: 0 };
  /** Le camion est placé dans le bas de la carte : on voit plus loin devant. */
  // Écran debout : le camion aux 7/10 de la hauteur. Écran couché, la carte est basse : aux 6/10, au-dessus de la plaque de rue.
  const hautSuivi = () => Math.round(conteneur.clientHeight * (conteneur.clientWidth > conteneur.clientHeight ? 0.2 : 0.4));
  /** Pose la caméra sur le camion, avec ce qu'il reste du retour en douceur. */
  const viser = (ici: { lon: number; lat: number }) => {
    carte.jumpTo({
      center: [ici.lon + decalage.lon, ici.lat + decalage.lat],
      zoom: zoomCamera,
      pitch: pitchCamera,
      bearing: capCamera,
      padding: { ...SANS_MARGE, top: Math.round(margeCamera) },
    });
  };

  const image = (t: number) => {
    boucle = requestAnimationFrame(image);
    // Trente images par seconde suffisent à l'œil, et ménagent la batterie.
    const dt = t - derniereImage;
    if (dt < 30) return;
    derniereImage = t;
    const ici = glisse.a(t);
    if (!ici) return;
    const k = 1 - Math.exp(-Math.min(dt, 200) / 200);
    marqueur.setLngLat([ici.lon, ici.lat]).setRotation(ici.cap);
    if (suivi) {
      capCamera += ecartSigne(ici.cap, capCamera) * k;
      zoomCamera += (ZOOMS[vue] - zoomCamera) * k;
      pitchCamera += (INCLINAISONS[vue] - pitchCamera) * k;
      margeCamera += (hautSuivi() - margeCamera) * k;
      decalage.lon *= 1 - k;
      decalage.lat *= 1 - k;
      // Moins de dix centimètres : le retour est fini, la carte colle au camion.
      if (Math.abs(decalage.lon) + Math.abs(decalage.lat) < 1e-6) decalage = { lon: 0, lat: 0 };
      if (Math.abs(hautSuivi() - margeCamera) < 0.5) margeCamera = hautSuivi();
      // Arrivée à un cheveu de la vue choisie, la caméra s'y pose exactement.
      if (Math.abs(ZOOMS[vue] - zoomCamera) < 0.01) zoomCamera = ZOOMS[vue];
      if (Math.abs(INCLINAISONS[vue] - pitchCamera) < 0.1) pitchCamera = INCLINAISONS[vue];
      viser(ici);
    }
    if (chargee) {
      const dernier = trace.ligne[trace.ligne.length - 1];
      sourceDe('queue')?.setData(!parcours && dernier ? enLigne([dernier, [ici.lon, ici.lat]]) : rien);
      if (parcours) {
        const fait = faitDepart + (faitArrivee - faitDepart) * ici.u;
        if (Math.abs(fait - faitAffiche) > 0.0002) {
          faitAffiche = fait;
          carte.setPaintProperty('parcours', 'line-gradient', degrade(fait));
        }
      }
    }
    // Tout est en place : on arrête de redessiner jusqu'à la prochaine position.
    const cameraPosee =
      !suivi ||
      (Math.abs(ecartSigne(ici.cap, capCamera)) < 0.3 &&
        zoomCamera === ZOOMS[vue] &&
        pitchCamera === INCLINAISONS[vue] &&
        decalage.lon === 0 &&
        decalage.lat === 0 &&
        margeCamera === hautSuivi());
    const pose_ = ici.u >= 1 && cameraPosee;
    if (pose_ || !pose) {
      cancelAnimationFrame(boucle);
      boucle = null;
    }
  };
  const animer = () => {
    if (boucle === null && pose) {
      derniereImage = performance.now() - 33;
      boucle = requestAnimationFrame(image);
    }
  };

  return {
    montrerPosition(p, fait) {
      const maintenant = performance.now();
      const roule = p.vitesse !== null && p.vitesse >= VITESSE_ROULE;
      const cap = roule && p.cap !== null ? p.cap : null;
      const premiere = !pose;
      // Le temps entre deux positions donne la durée du glissement.
      glisse.vers({ lon: p.lon, lat: p.lat, cap }, maintenant, premiere ? 0 : maintenant - dernierePosition);
      dernierePosition = maintenant;
      position = p;
      if (fait !== undefined) {
        faitDepart = faitAffiche < 0 ? fait : faitAffiche;
        faitArrivee = fait;
      }
      if (premiere) {
        const ici = glisse.a(maintenant)!;
        marqueur.setLngLat([ici.lon, ici.lat]).setRotation(ici.cap).addTo(carte);
        pose = true;
        if (suivi) {
          capCamera = ici.cap;
          zoomCamera = ZOOMS[vue];
          pitchCamera = INCLINAISONS[vue];
          margeCamera = hautSuivi();
          decalage = { lon: 0, lat: 0 };
          viser(ici);
        }
      }
      if (!suivi && roule && Date.now() - derniereAction >= RETOUR_AUTO_MS) definirSuivi(true);
      animer();
    },
    cacherCamion() {
      marqueur.remove();
      pose = false;
      position = null;
      glisse.oublier();
      faitAffiche = -1;
      if (chargee) sourceDe('queue')?.setData(rien);
    },
    montrerTrace(ligne, arrets) {
      trace = { ligne, arrets };
      if (chargee) dessinerTrace();
    },
    montrerParcours(ligne, fait = 0) {
      parcours = ligne ? { ligne, fait } : null;
      faitDepart = faitArrivee = fait;
      faitAffiche = -1;
      if (!chargee) return;
      dessinerParcours();
      dessinerTrace();
    },
    montrerMarques(liste) {
      marques = liste;
      if (chargee) dessinerMarques();
    },
    montrerBacs(liste) {
      bacs = liste;
      if (chargee) dessinerBacs();
    },
    montrerRuesAjoutees(rues) {
      ruesAjoutees = rues;
      if (chargee) dessinerRuesAjoutees();
    },
    surRueTouchee(rappel) {
      rappelRue = rappel;
      conteneur.classList.toggle('choix-rue', rappel !== null);
    },
    montrerVirage(ligne) {
      virage = ligne;
      if (chargee) dessinerVirage();
    },
    montrerLiaison(ligne) {
      liaison = ligne;
      // Lisible de l'extérieur, pour les essais automatiques : la longueur de la liaison dessinée, en points.
      conteneur.dataset.liaison = String(ligne?.length ?? 0);
      if (chargee) dessinerLiaison();
    },
    arretsVisibles(visible) {
      arretsAffiches = visible;
      if (!chargee) return;
      for (const id of ['arrets', 'arrets-points']) carte.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
    },
    surArret(rappel) {
      rappelArret = rappel;
    },
    changerVue(pas) {
      vue = Math.max(0, Math.min(ZOOMS.length - 1, vue + pas));
      definirSuivi(true);
      if (pose) animer();
      else carte.easeTo({ zoom: ZOOMS[vue], pitch: INCLINAISONS[vue], duration: 400 });
    },
    toutVoir() {
      derniereAction = Date.now();
      definirSuivi(false);
      const points = [...(parcours ? parcours.ligne : trace.ligne)];
      if (position) points.push([position.lon, position.lat]);
      // La marge du suivi ne doit pas décaler la vue d'ensemble.
      carte.setPadding(SANS_MARGE);
      if (points.length < 2) {
        carte.fitBounds([entete.minLon, entete.minLat, entete.maxLon, entete.maxLat], { bearing: 0, pitch: 0, duration: 600 });
        return;
      }
      const cadre = new maplibregl.LngLatBounds(points[0], points[0]);
      for (const p of points) cadre.extend(p);
      // Les marges laissent la place des panneaux en haut et en bas, et des boutons à droite.
      const grande = conteneur.clientHeight > 400;
      const marges = { top: grande ? 150 : 40, right: grande ? 100 : 80, bottom: grande ? 120 : 40, left: 52 };
      carte.fitBounds(cadre, { padding: marges, bearing: 0, pitch: 0, maxZoom: 17, duration: 600 });
    },
    recentrer() {
      definirSuivi(true);
      animer();
    },
    suit: () => suivi,
    surSuivi(rappel) {
      rappelSuivi = rappel;
    },
    rue() {
      if (!position || !chargee) return null;
      const ecran = carte.project([position.lon, position.lat]);
      const marge = 40;
      const trouves = carte.queryRenderedFeatures(
        [
          [ecran.x - marge, ecran.y - marge],
          [ecran.x + marge, ecran.y + marge],
        ],
        { layers: couchesRoutes },
      );
      const troncons: Troncon[] = [];
      for (const f of trouves) {
        const g = f.geometry;
        const lignes = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
        const nom = f.properties['name:fr'] ?? f.properties.name ?? null;
        for (const coords of lignes) {
          troncons.push({
            nom: typeof nom === 'string' && nom.trim() !== '' ? nom : null,
            genre: genreDeRoute(f.properties.kind, f.properties.kind_detail),
            sensUnique: f.properties.oneway === true || f.properties.oneway === 'yes',
            coords: coords as [number, number][],
          });
        }
      }
      return choisirRue(troncons, position, position.vitesse !== null && position.vitesse >= VITESSE_ROULE ? position.cap : null);
    },
    prete: () => pret,
  };
}
