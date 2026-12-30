// Contrôle de la page dans un vrai navigateur (Chrome sans écran) :
// carte téléchargée, enregistrement d'un trajet simulé (ligne droite, arrêt, demi-tour),
// bandeau du nom de rue, vues, fermeture en plein enregistrement, puis rechargement sans réseau.
// Usage : node outils/essai-navigateur.mjs <dossier du site> <carte .pmtiles d'essai> <dossier des captures>
import { createServer } from 'node:http';
import { readFile, mkdir, cp, rm } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import puppeteer from 'puppeteer-core';

const [site, carteEssai, captures] = process.argv.slice(2);
const racine = '/tmp/site-essai';
await rm(racine, { recursive: true, force: true });
// Dans un sous-dossier, comme sur GitHub Pages.
await cp(site, join(racine, 'tournees'), { recursive: true });
await mkdir(join(racine, 'tournees', 'carte'), { recursive: true });
await cp(carteEssai, join(racine, 'tournees', 'carte', 'grenoble.pmtiles'));
await mkdir(captures, { recursive: true });

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.pbf': 'application/x-protobuf', '.webmanifest': 'application/manifest+json', '.pmtiles': 'application/octet-stream' };
const serveur = createServer(async (req, res) => {
  try {
    let chemin = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (chemin.endsWith('/')) chemin += 'index.html';
    const fichier = normalize(join(racine, chemin));
    if (!fichier.startsWith(racine)) throw new Error('hors site');
    const corps = await readFile(fichier);
    res.writeHead(200, { 'content-type': types[extname(fichier)] ?? 'application/octet-stream', 'content-length': corps.byteLength, etag: '"essai"' });
    res.end(req.method === 'HEAD' ? undefined : corps);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => serveur.listen(4179, '127.0.0.1', r));
const adresse = 'http://localhost:4179/tournees/';

const navigateur = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
const contexte = navigateur.defaultBrowserContext();
await contexte.overridePermissions('http://localhost:4179', ['geolocation', 'clipboard-read', 'clipboard-write']);
const page = await navigateur.newPage();
const cdp = await navigateur.target().createCDPSession();
await cdp.send('Browser.grantPermissions', { origin: 'http://localhost:4179', permissions: ['geolocation', 'wakeLockScreen', 'clipboardReadWrite', 'clipboardSanitizedWrite'] }).catch((e) => console.log('permissions:', e.message));
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

// Le trajet : sur le « Cours Berriat » de la carte d'essai, vers l'est puis retour.
const LAT = 45.170 + 3 * (0.035 / 11);
const PAS = 8 / (111195 * Math.cos((LAT * Math.PI) / 180));
let lon = 5.7105;
const placer = (dLat = 0) => page.setGeolocation({ latitude: LAT + dLat, longitude: lon, accuracy: 5 });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/** Roule n secondes à 8 m/s, vers l'est (+1) ou vers l'ouest (-1). */
async function rouler(n, sens) {
  for (let i = 0; i < n; i++) {
    lon += sens * PAS;
    await placer();
    await pause(1000);
  }
}
/** Reste sur place n secondes, avec un GPS qui tremble d'un demi-mètre. */
async function attendre(n) {
  for (let i = 0; i < n; i++) {
    await placer(((i % 2) * 2 - 1) * 0.000004);
    await pause(1000);
  }
}
await placer();

const erreurs = [];
page.on('console', (m) => { if (m.type() === 'error') erreurs.push(m.text()); });
page.on('pageerror', (e) => erreurs.push(`exception: ${e.message}`));
page.on('requestfailed', (r) => erreurs.push(`requête ratée: ${r.url()}`));

const texte = (sel) => page.$eval(sel, (e) => (e.hidden ? null : e.textContent.trim().replace(/\s+/g, ' ')));
const detail = (id) => page.$eval(`#${id}`, (li) => `${li.dataset.etat} | ${li.querySelector('.detail').textContent}`);
const attendreEtat = (id, etat, ms = 30000) => page.waitForFunction((i, e) => document.getElementById(i).dataset.etat === e, { timeout: ms }, id, etat);
const enRoute = () => page.evaluate(() => document.body.classList.contains('en-route'));
const capture = (nom) => page.screenshot({ path: join(captures, nom) });
const resultat = {};

// 1. Premier lancement et téléchargement de la carte.
await page.goto(adresse, { waitUntil: 'networkidle0' });
await page.click('#b-securite');
resultat.boutonCarte = await texte('#b-carte');
await page.click('#b-carte');
await attendreEtat('c-carte', 'ok');
await pause(1200);
await capture('1-accueil.png');

// 2. Enregistrement, c'est moi qui conduis.
await page.click('#b-essai');
resultat.question = await texte('#confirmation-titre');
await page.click('#b-non');
await attendreEtat('c-gps', 'ok');
resultat.ecranEnregistrement = await enRoute();
await rouler(12, +1);
resultat.rueEnRoulant = `${await texte('#rue-detail')} / ${await texte('#rue-nom')}`;
resultat.vitesseEnRoulant = await texte('#vitesse');
await page.click('#b-moins');
resultat.boutonEnRoulant = await texte('#message');
await capture('2-en-route.png');
await attendre(9);
resultat.pendantArret = await texte('#instruments');
resultat.vitesseALArret = await texte('#vitesse');
await page.click('#b-moins');
await pause(900);
await capture('3-a-l-arret-vue-plus-large.png');
await page.click('#b-tout');
await pause(900);
resultat.recentrerVisible = (await texte('#b-recentrer')) !== null;
await capture('4-tout-le-trajet.png');
// Le camion repart : la carte doit revenir sur lui toute seule.
await pause(4500);
lon += PAS * 0.4;
await rouler(4, -1);
await rouler(10, -1);
resultat.retourAuto = (await texte('#b-recentrer')) === null;
resultat.apresDemiTour = await texte('#instruments');

// 3. L'appli se ferme en plein enregistrement, puis se rouvre.
await pause(1000);
await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => document.body.classList.contains('en-route'), { timeout: 15000 });
resultat.repriseMessage = await texte('#message');
await rouler(5, -1);
resultat.apresReprise = await texte('#instruments');
await capture('5-apres-reprise.png');

// 4. Fin : à l'arrêt, on arrête et on regarde ce qui est gardé.
await attendre(6);
await page.click('#b-essai');
resultat.confirmationArret = await texte('#confirmation-titre');
await page.click('#b-oui');
await page.waitForFunction(() => !document.body.classList.contains('en-route'), { timeout: 15000 });
await pause(1500);
resultat.listeTraces = await page.$$eval('#liste-traces li', (l) => l.map((li) => li.querySelector('div').textContent.trim().replace(/\s+/g, ' ')));
await page.click('#b-copier');
await pause(400);
resultat.rapport = (await page.$eval('#rapport', (t) => t.value)).split('\n');
await capture('6-termine.png');
resultat.export = await page.evaluate(async () => {
  const lire = (cle) => new Promise((ok) => {
    const d = indexedDB.open('tournees');
    d.onsuccess = () => {
      const r = d.result.transaction('donnees').objectStore('donnees').get(cle);
      r.onsuccess = () => ok(r.result);
    };
  });
  const ids = await lire('traces');
  const f = await lire(`trace:${ids[0]}:fiche`);
  return { traces: ids.length, points: f.points, paquets: f.paquets, arrets: f.arrets.length, demiTours: f.demiTours.length, metres: f.distance, close: f.fin !== null, passager: f.passager };
});

// 5. Réseau coupé : tout doit encore s'afficher.
await page.setOfflineMode(true);
erreurs.push('--- réseau coupé ---');
await page.reload({ waitUntil: 'load' });
await attendreEtat('c-carte', 'ok');
await pause(2000);
resultat.sansReseau = await detail('c-carte');
resultat.listeSansReseau = (await page.$$('#liste-traces li')).length;
await capture('7-sans-reseau.png');

console.log(JSON.stringify(resultat, null, 2));
console.log('ERREURS:', JSON.stringify(erreurs, null, 2));
await navigateur.close();
serveur.close();
