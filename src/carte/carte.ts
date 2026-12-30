// Affichage de la carte. Rien ici n'appelle le réseau : tuiles, polices et pictos
// viennent du téléphone.

import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import urlCalcul from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { PMTiles, Protocol, type Source } from 'pmtiles';
import { layers, namedFlavor } from '@protomaps/basemaps';
import type { Position } from '../services/position';
import type { Arret } from '../trace/trace';
import { choisirRue, genreDeRoute, type RueTrouvee, type Troncon } from './rue';

maplibregl.setWorkerUrl(new URL(urlCalcul, document.baseURI).href);

// Carte de nuit : fond bleu-noir, rues nettement plus claires que le fond, grands axes plus clairs
// encore, voies rapides dans un ambre éteint. Les parcs et l'eau restent visibles : ce sont des repères.
// Rien de vif sur le fond : la seule couleur vive de la carte est le trajet.
const theme = {
  ...namedFlavor('dark'),
  background: '#0f151c',
  earth: '#0f151c',
  park_a: '#12231a',
  park_b: '#132a1e',
  wood_a: '#111f18',
  wood_b: '#111f18',
  scrub_a: '#121d18',
  scrub_b: '#121d18',
  hospital: '#1a1820',
  school: '#1a1a22',
  industrial: '#141b23',
  pedestrian: '#18202a',
  water: '#12304a',
  buildings: '#161d26',
  minor_service_casing: '#0a0f14',
  minor_casing: '#0a0f14',
  link_casing: '#0a0f14',
  major_casing_early: '#0a0f14',
  major_casing_late: '#0a0f14',
  highway_casing_early: '#0a0f14',
  highway_casing_late: '#0a0f14',
  other: '#34404d',
  minor_service: '#3f4b59',
  minor_a: '#56626f',
  minor_b: '#56626f',
  link: '#8794a4',
  major: '#8794a4',
  highway: '#b49c68',
  railway: '#2a3440',
  boundaries: '#3a4656',
  tunnel_other: '#283340',
  tunnel_minor: '#34404d',
  tunnel_link: '#566270',
  tunnel_major: '#566270',
  tunnel_highway: '#7a6c4c',
  bridges_other_casing: '#0a0f14',
  bridges_minor_casing: '#0a0f14',
  bridges_link_casing: '#0a0f14',
  bridges_major_casing: '#0a0f14',
  bridges_highway_casing: '#0a0f14',
  bridges_other: '#34404d',
  bridges_minor: '#56626f',
  bridges_link: '#8794a4',
  bridges_major: '#8794a4',
  bridges_highway: '#b49c68',
  roads_label_minor: '#dfe6ed',
  roads_label_minor_halo: '#0a0f14',
  roads_label_major: '#ffffff',
  roads_label_major_halo: '#0a0f14',
  ocean_label: '#6f93b5',
  subplace_label: '#9fadbb',
  subplace_label_halo: '#0a0f14',
  city_label: '#c7d1dc',
  city_label_halo: '#0a0f14',
  address_label: '#7f8c9a',
  address_label_halo: '#0a0f14',
};

const protocole = new Protocol();
maplibregl.addProtocol('pmtiles', protocole.tile);

/**
 * Les vues, de la plus proche à la plus large. La carte reste centrée sur le camion dans chacune.
 * De près, la carte est inclinée : on voit plus loin devant, comme à travers le pare-brise.
 */
const ZOOMS = [18, 16.8, 15.3, 13.5] as const;
const INCLINAISONS = [55, 50, 30, 0] as const;
const VUE_DEPART = 1;
/** Le camion repart : au bout de ce délai sans toucher la carte, elle revient sur lui toute seule. */
const RETOUR_AUTO_MS = 5000;
const VITESSE_ROULE = 2;

export interface Carte {
  /** Déplace le camion sur la carte. Si la carte le suit, elle se recentre et s'oriente dans le sens de la marche. */
  montrerPosition(p: Position): void;
  /** Retire le camion de la carte, quand on ne le suit plus. */
  cacherCamion(): void;
  /** Dessine le trajet enregistré et ses arrêts. La ligne est en [longitude, latitude]. */
  montrerTrace(ligne: [number, number][], arrets: Arret[]): void;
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
  /** Bloque ou débloque les gestes sur la carte (quand le camion roule). */
  verrouiller(verrou: boolean): void;
  /** La rue sous le camion, d'après la carte. */
  rue(): RueTrouvee | null;
  /** Résout quand la carte a fini de dessiner ce qu'elle a à l'écran. */
  prete(): Promise<void>;
}

export async function creerCarte(conteneur: HTMLElement, source: Source): Promise<Carte> {
  const archive = new PMTiles(source);
  protocole.add(archive);
  const entete = await archive.getHeader();
  const racine = new URL('.', document.baseURI).href;
  // Sans les commerces ni les pictos : sur cette carte, seules les rues comptent.
  const couches = layers('fond', theme, { lang: 'fr' }).filter((c) => c.id !== 'pois');
  const couchesRoutes = couches.filter((c) => c.type === 'line' && 'source-layer' in c && c['source-layer'] === 'roads').map((c) => c.id);

  const carte = new maplibregl.Map({
    container: conteneur,
    attributionControl: false,
    maxZoom: 19,
    minZoom: Math.max(0, Math.min(8, entete.minZoom)),
    bounds: [entete.minLon, entete.minLat, entete.maxLon, entete.maxLat],
    dragRotate: false,
    pitchWithRotate: false,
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
  carte.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-right');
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

  // ── Le trajet enregistré : un trait bleu, et un rond orange par arrêt.
  let trace: { ligne: [number, number][]; arrets: Arret[] } = { ligne: [], arrets: [] };
  let chargee = false;
  let arretsAffiches = true;
  let rappelArret: ((a: { debut: number; fin: number }) => void) | null = null;
  const dessinerTrace = () => {
    (carte.getSource('trace') as maplibregl.GeoJSONSource | undefined)?.setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: trace.ligne },
    });
    (carte.getSource('arrets') as maplibregl.GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: trace.arrets.map((a) => ({
        type: 'Feature' as const,
        properties: { debut: a.debut, fin: a.fin },
        geometry: { type: 'Point' as const, coordinates: [a.lon, a.lat] },
      })),
    });
  };
  carte.once('load', () => {
    carte.addSource('trace', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    carte.addSource('arrets', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    // Le trajet : orange vif bordé de noir, pour se détacher des rues claires comme des rues sombres.
    const epaisseur = ['interpolate', ['linear'], ['zoom'], 12, 3, 16, 6, 19, 10] as maplibregl.ExpressionSpecification;
    const bord = ['interpolate', ['linear'], ['zoom'], 12, 6, 16, 10, 19, 15] as maplibregl.ExpressionSpecification;
    const arrondi = { 'line-cap': 'round' as const, 'line-join': 'round' as const };
    carte.addLayer({ id: 'trace-bord', type: 'line', source: 'trace', layout: arrondi, paint: { 'line-color': '#0a0f14', 'line-width': bord } });
    carte.addLayer({ id: 'trace', type: 'line', source: 'trace', layout: arrondi, paint: { 'line-color': '#ff7a1a', 'line-width': epaisseur } });
    carte.addLayer({
      id: 'arrets',
      type: 'circle',
      source: 'arrets',
      layout: { visibility: arretsAffiches ? 'visible' : 'none' },
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 3, 16, 7, 19, 10],
        'circle-color': '#ffffff',
        'circle-stroke-color': '#0a0f14',
        'circle-stroke-width': 3,
        'circle-pitch-alignment': 'map',
      },
    });
    // Zone de toucher large autour de chaque arrêt : un doigt n'est pas une souris.
    carte.on('click', (e) => {
      const marge = 16;
      const touches = carte.queryRenderedFeatures(
        [
          [e.point.x - marge, e.point.y - marge],
          [e.point.x + marge, e.point.y + marge],
        ],
        { layers: ['arrets'] },
      );
      const p = touches[0]?.properties;
      if (p && rappelArret) rappelArret({ debut: Number(p.debut), fin: Number(p.fin) });
    });
    chargee = true;
    dessinerTrace();
  });

  // ── Le camion : un rond bleu avec une flèche qui montre le sens de la marche.
  const point = document.createElement('div');
  point.className = 'ma-position';
  // Un disque sombre sous la flèche : elle reste visible sur une rue claire comme sur le trajet orange.
  point.innerHTML =
    '<svg viewBox="0 0 72 72" aria-hidden="true"><circle cx="36" cy="36" r="34" fill="#0a0f14" fill-opacity="0.72" stroke="#fff" stroke-opacity="0.35" stroke-width="2"/><path d="M36 12 L54 56 L36 46 L18 56 Z" fill="#fff" stroke="#0a0f14" stroke-width="3" stroke-linejoin="round"/></svg>';
  const marqueur = new maplibregl.Marker({ element: point, rotationAlignment: 'map', pitchAlignment: 'map' });
  let pose = false;
  let position: Position | null = null;
  let capCarte = 0;

  // ── Le suivi : la carte reste sur le camion tant qu'on ne la déplace pas à la main.
  let vue = VUE_DEPART;
  let suivi = true;
  let derniereAction = 0;
  let rappelSuivi: ((suit: boolean) => void) | null = null;
  const definirSuivi = (s: boolean) => {
    if (suivi === s) return;
    suivi = s;
    rappelSuivi?.(s);
  };
  const geste = (e: { originalEvent?: unknown }) => {
    if (!e.originalEvent) return;
    derniereAction = Date.now();
    definirSuivi(false);
  };
  carte.on('dragstart', geste);
  carte.on('zoomstart', geste);

  const cadrer = (anime: boolean) => {
    if (!position) return;
    const camera = {
      center: [position.lon, position.lat] as [number, number],
      zoom: ZOOMS[vue],
      pitch: INCLINAISONS[vue],
      bearing: capCarte,
      // Le camion est placé dans le bas de la carte : on voit plus loin devant.
      offset: [0, Math.round(conteneur.clientHeight * 0.2)] as [number, number],
    };
    if (anime) carte.easeTo({ ...camera, duration: 700, essential: true });
    else carte.jumpTo(camera);
  };

  return {
    montrerPosition(p) {
      position = p;
      const roule = p.vitesse !== null && p.vitesse >= VITESSE_ROULE;
      if (roule && p.cap !== null) capCarte = p.cap;
      marqueur.setLngLat([p.lon, p.lat]).setRotation(capCarte);
      if (!pose) {
        marqueur.addTo(carte);
        pose = true;
        if (suivi) cadrer(false);
        return;
      }
      if (!suivi && roule && Date.now() - derniereAction >= RETOUR_AUTO_MS) definirSuivi(true);
      if (suivi) cadrer(true);
    },
    cacherCamion() {
      marqueur.remove();
      pose = false;
      position = null;
    },
    montrerTrace(ligne, arrets) {
      trace = { ligne, arrets };
      if (chargee) dessinerTrace();
    },
    arretsVisibles(visible) {
      arretsAffiches = visible;
      if (chargee) carte.setLayoutProperty('arrets', 'visibility', visible ? 'visible' : 'none');
    },
    surArret(rappel) {
      rappelArret = rappel;
    },
    changerVue(pas) {
      vue = Math.max(0, Math.min(ZOOMS.length - 1, vue + pas));
      definirSuivi(true);
      if (position) cadrer(true);
      else carte.easeTo({ zoom: ZOOMS[vue], pitch: INCLINAISONS[vue], duration: 400 });
    },
    toutVoir() {
      derniereAction = Date.now();
      definirSuivi(false);
      const points = [...trace.ligne];
      if (position) points.push([position.lon, position.lat]);
      if (points.length < 2) {
        carte.fitBounds([entete.minLon, entete.minLat, entete.maxLon, entete.maxLat], { bearing: 0, pitch: 0, duration: 600 });
        return;
      }
      const cadre = new maplibregl.LngLatBounds(points[0], points[0]);
      for (const p of points) cadre.extend(p);
      // Les marges laissent la place du bandeau en haut et des boutons à droite.
      const grande = conteneur.clientHeight > 400;
      const marges = { top: grande ? 90 : 40, right: grande ? 116 : 96, bottom: grande ? 120 : 40, left: 52 };
      carte.fitBounds(cadre, { padding: marges, bearing: 0, pitch: 0, maxZoom: 17, duration: 600 });
    },
    recentrer() {
      definirSuivi(true);
      cadrer(true);
    },
    suit: () => suivi,
    surSuivi(rappel) {
      rappelSuivi = rappel;
    },
    verrouiller(verrou) {
      for (const g of [carte.dragPan, carte.scrollZoom, carte.touchZoomRotate, carte.doubleClickZoom]) {
        if (verrou) g.disable();
        else g.enable();
      }
      if (!verrou) carte.touchZoomRotate.disableRotation();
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
