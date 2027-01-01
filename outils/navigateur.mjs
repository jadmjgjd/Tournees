// Ce qu'il faut pour ouvrir l'appli dans un vrai navigateur (Chrome sans écran) :
// un petit serveur qui sert le site dans un sous-dossier, comme GitHub Pages, et une page de la taille d'un téléphone.
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { readFile, mkdir, cp, rm } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import puppeteer from 'puppeteer-core';

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.pbf': 'application/x-protobuf', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.pmtiles': 'application/octet-stream' };

export const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Les mêmes rues que dans outils/ville-essai.py : de quoi faire rouler un camion dessus. */
const CENTRE = { lon: 5.7245, lat: 45.1885 };
const M_LAT = 111195;
const M_LON = M_LAT * Math.cos((CENTRE.lat * Math.PI) / 180);
const PAS = 130;
const DEMI = (PAS * 10) / 2;
/** Point de la rue est-ouest numéro i (4 = Cours Berriat), à x mètres à l'est du centre. */
export function surRueEstOuest(i, x) {
  const ampleur = i === 4 ? 5 : 14;
  const y = -DEMI + i * PAS + ampleur * Math.sin(x / 95 + i * 1.7);
  return { latitude: CENTRE.lat + y / M_LAT, longitude: CENTRE.lon + x / M_LON };
}

/** Point de la rue nord-sud numéro j (4 = Cours Jean Jaurès), à y mètres au nord du centre. */
export function surRueNordSud(j, y) {
  const ampleur = j === 4 ? 5 : 14;
  const x = -DEMI + j * PAS + ampleur * Math.sin(y / 110 + j * 2.3);
  return { latitude: CENTRE.lat + y / M_LAT, longitude: CENTRE.lon + x / M_LON };
}

/** Le carrefour de la rue est-ouest i et de la rue nord-sud j : x et y en mètres autour du centre. */
export function croisement(i, j) {
  let x = -DEMI + j * PAS;
  let y = -DEMI + i * PAS;
  for (let k = 0; k < 30; k++) {
    y = -DEMI + i * PAS + (i === 4 ? 5 : 14) * Math.sin(x / 95 + i * 1.7);
    x = -DEMI + j * PAS + (j === 4 ? 5 : 14) * Math.sin(y / 110 + j * 2.3);
  }
  return { x, y: -DEMI + i * PAS + (i === 4 ? 5 : 14) * Math.sin(x / 95 + i * 1.7) };
}

export async function ouvrir({ site, carte, port = 4179, largeur = 390, hauteur = 844, nettete = 2 }) {
  const racine = `/tmp/site-essai-${port}`;
  await rm(racine, { recursive: true, force: true });
  await cp(site, join(racine, 'tournees'), { recursive: true });
  await mkdir(join(racine, 'tournees', 'carte'), { recursive: true });
  await cp(carte, join(racine, 'tournees', 'carte', 'grenoble.pmtiles'));
  // Les limitations de vitesse d'essai, fabriquées à côté de la carte : servies au même endroit que sur le vrai site.
  await cp(carte.replace(/\.pmtiles$/, '.limites.json'), join(racine, 'tournees', 'carte', 'limites.json')).catch(() => undefined);
  // Et le réseau des rues d'essai, fabriqué par outils/routes.mjs à partir de la ville d'essai.
  await cp(carte.replace(/\.pmtiles$/, '.routes.json'), join(racine, 'tournees', 'carte', 'routes.json')).catch(() => undefined);

  const serveur = createServer(async (req, res) => {
    try {
      let chemin = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (chemin.endsWith('/')) chemin += 'index.html';
      const fichier = normalize(join(racine, chemin));
      if (!fichier.startsWith(racine)) throw new Error('hors site');
      let corps = await readFile(fichier);
      const entetes = { 'content-type': types[extname(fichier)] ?? 'application/octet-stream', etag: '"essai"' };
      // La carte part compressée, comme sur le vrai site : la taille annoncée est alors celle du paquet, pas celle du fichier.
      if (extname(fichier) === '.pmtiles' && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
        corps = gzipSync(corps);
        entetes['content-encoding'] = 'gzip';
      }
      res.writeHead(200, { ...entetes, 'content-length': corps.byteLength });
      res.end(req.method === 'HEAD' ? undefined : corps);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((r) => serveur.listen(port, '127.0.0.1', r));
  const origine = `http://localhost:${port}`;

  const navigateur = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
  await navigateur.defaultBrowserContext().overridePermissions(origine, ['geolocation', 'clipboard-read', 'clipboard-write']);
  const page = await navigateur.newPage();
  const cdp = await navigateur.target().createCDPSession();
  await cdp.send('Browser.grantPermissions', { origin: origine, permissions: ['geolocation', 'wakeLockScreen', 'clipboardReadWrite', 'clipboardSanitizedWrite'] }).catch(() => undefined);
  await page.setViewport({ width: largeur, height: hauteur, deviceScaleFactor: nettete, isMobile: true, hasTouch: true });

  const erreurs = [];
  page.on('console', (m) => { if (m.type() === 'error') erreurs.push(m.text()); });
  page.on('pageerror', (e) => erreurs.push(`exception: ${e.message}`));
  page.on('requestfailed', (r) => erreurs.push(`requête ratée: ${r.url()}`));

  // Le GPS simulé donne aussi la vitesse et le cap, comme celui d'un téléphone.
  const emulation = await page.createCDPSession();
  const gps = (point, vitesse = 0, cap = null, precision = 5) =>
    emulation.send('Emulation.setGeolocationOverride', { latitude: point.latitude, longitude: point.longitude, accuracy: precision, speed: vitesse, ...(cap === null ? {} : { heading: cap }) });

  const texte = (sel) => page.$eval(sel, (e) => (e.hidden || e.closest('[hidden]') ? null : e.textContent.trim().replace(/\s+/g, ' ')));
  return {
    page,
    gps,
    /** À appeler avant de couper le réseau : tant que le GPS simulé est branché, Chrome ne garde pas la coupure après un rechargement. */
    debrancherGps: () => emulation.detach(),
    erreurs,
    adresse: `${origine}/tournees/`,
    texte,
    /** Le message affiché : la bulle sur la carte pendant la route, la ligne sous les boutons sinon. */
    message: async () => (await texte('#annonce')) || (await texte('#message')) || null,
    detail: (id) => page.$eval(`#${id}`, (li) => `${li.dataset.etat} | ${li.querySelector('.detail').textContent}`),
    attendreEtat: (id, etat, ms = 30000) => page.waitForFunction((i, e) => document.getElementById(i).dataset.etat === e, { timeout: ms }, id, etat),
    fermer: async () => {
      await navigateur.close();
      serveur.close();
    },
  };
}
