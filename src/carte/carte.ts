// Affichage de la carte. Rien ici n'appelle le réseau : tuiles, polices et pictos
// viennent du téléphone.

import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import urlCalcul from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { PMTiles, Protocol, type Source } from 'pmtiles';
import { layers, namedFlavor } from '@protomaps/basemaps';
import type { Position } from '../services/position';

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

export interface Carte {
  montrerPosition(p: Position, suivre: boolean): void;
  /** Résout quand la carte a fini de dessiner ce qu'elle a à l'écran. */
  prete(): Promise<void>;
}

export async function creerCarte(conteneur: HTMLElement, source: Source): Promise<Carte> {
  const archive = new PMTiles(source);
  protocole.add(archive);
  const entete = await archive.getHeader();
  const racine = new URL('.', document.baseURI).href;

  const carte = new maplibregl.Map({
    container: conteneur,
    attributionControl: false,
    maxZoom: 19,
    minZoom: Math.max(0, Math.min(8, entete.minZoom)),
    bounds: [entete.minLon, entete.minLat, entete.maxLon, entete.maxLat],
    dragRotate: false,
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
      layers: layers('fond', theme, { lang: 'fr' }),
    },
  });
  carte.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');

  const pret = new Promise<void>((resolve) => {
    carte.once('idle', () => resolve());
  });

  const point = document.createElement('div');
  point.className = 'ma-position';
  const marqueur = new maplibregl.Marker({ element: point });
  let pose = false;

  return {
    montrerPosition(p, suivre) {
      marqueur.setLngLat([p.lon, p.lat]);
      if (!pose) {
        marqueur.addTo(carte);
        pose = true;
        carte.jumpTo({ center: [p.lon, p.lat], zoom: 16 });
      } else if (suivre) {
        carte.easeTo({ center: [p.lon, p.lat], duration: 600 });
      }
    },
    prete: () => pret,
  };
}
