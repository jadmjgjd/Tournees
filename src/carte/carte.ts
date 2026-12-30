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

// Thème de nuit à fort contraste : rues et noms nettement plus clairs que le thème sombre d'origine.
// À régler pour de bon à l'étape 4, sur le téléphone, de nuit.
const theme = {
  ...namedFlavor('dark'),
  background: '#0d1116',
  earth: '#141920',
  buildings: '#1b222c',
  other: '#3b4450',
  minor_service: '#4b5563',
  minor_a: '#6f7b8c',
  minor_b: '#6f7b8c',
  major: '#93a0b3',
  highway: '#b3c0d2',
  bridges_other: '#3b4450',
  bridges_minor: '#6f7b8c',
  bridges_major: '#93a0b3',
  bridges_highway: '#b3c0d2',
  roads_label_minor: '#d7dfe8',
  roads_label_minor_halo: '#0a0d12',
  roads_label_major: '#f0f4f8',
  roads_label_major_halo: '#0a0d12',
  city_label: '#cbd5e0',
  city_label_halo: '#0a0d12',
};

const protocole = new Protocol();
maplibregl.addProtocol('pmtiles', protocole.tile);

/** Les vues, de la plus proche à la plus large. La carte reste centrée sur le camion dans chacune. */
const ZOOMS = [18, 16.5, 15, 13.5] as const;
const VUE_DEPART = 1;
/** Le camion repart : au bout de ce délai sans toucher la carte, elle revient sur lui toute seule. */
const RETOUR_AUTO_MS = 5000;
const VITESSE_ROULE = 2;

export interface Carte {
  /** Déplace le camion sur la carte. Si la carte le suit, elle se recentre et s'oriente dans le sens de la marche. */
  montrerPosition(p: Position): void;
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
  const couches = layers('fond', theme, { lang: 'fr' });
  const couchesRoutes = couches.filter((c) => c.type === 'line' && 'source-layer' in c && c['source-layer'] === 'roads').map((c) => c.id);

  const carte = new maplibregl.Map({
    container: conteneur,
    attributionControl: false,
    maxZoom: 19,
    minZoom: Math.max(0, Math.min(8, entete.minZoom)),
    bounds: [entete.minLon, entete.minLat, entete.maxLon, entete.maxLat],
    dragRotate: false,
    pitchWithRotate: false,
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
  carte.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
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
    carte.addLayer({
      id: 'trace',
      type: 'line',
      source: 'trace',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#4da3ff', 'line-width': 5, 'line-opacity': 0.9 },
    });
    carte.addLayer({
      id: 'arrets',
      type: 'circle',
      source: 'arrets',
      layout: { visibility: arretsAffiches ? 'visible' : 'none' },
      paint: { 'circle-radius': 7, 'circle-color': '#ffb020', 'circle-stroke-color': '#0a0d12', 'circle-stroke-width': 2 },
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
  point.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 L19 20 L12 16 L5 20 Z" fill="#fff"/></svg>';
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
      bearing: capCarte,
      // Le camion est placé un peu sous le milieu : on voit plus loin devant.
      offset: [0, Math.round(conteneur.clientHeight * 0.16)] as [number, number],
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
      else carte.easeTo({ zoom: ZOOMS[vue], duration: 400 });
    },
    toutVoir() {
      derniereAction = Date.now();
      definirSuivi(false);
      const points = [...trace.ligne];
      if (position) points.push([position.lon, position.lat]);
      if (points.length < 2) {
        carte.fitBounds([entete.minLon, entete.minLat, entete.maxLon, entete.maxLat], { bearing: 0, duration: 600 });
        return;
      }
      const cadre = new maplibregl.LngLatBounds(points[0], points[0]);
      for (const p of points) cadre.extend(p);
      // Les marges laissent la place du bandeau en haut et des boutons à droite.
      const grande = conteneur.clientHeight > 400;
      const marges = { top: grande ? 130 : 56, right: grande ? 84 : 72, bottom: grande ? 84 : 44, left: 44 };
      carte.fitBounds(cadre, { padding: marges, bearing: 0, maxZoom: 17, duration: 600 });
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
