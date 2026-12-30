// Contrôle de la page dans un vrai navigateur (Chrome sans écran) :
// téléchargement de la carte, affichage, GPS simulé, puis rechargement sans réseau.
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
await page.setGeolocation({ latitude: 45.1885, longitude: 5.7245, accuracy: 6 });

const erreurs = [];
page.on('console', (m) => { if (m.type() === 'error') erreurs.push(m.text()); });
page.on('pageerror', (e) => erreurs.push(`exception: ${e.message}`));
page.on('requestfailed', (r) => erreurs.push(`requête ratée: ${r.url()}`));

const detail = (id) => page.$eval(`#${id}`, (li) => `${li.dataset.etat} | ${li.querySelector('.detail').textContent}`);
const attendre = (id, etat, ms = 30000) => page.waitForFunction((i, e) => document.getElementById(i).dataset.etat === e, { timeout: ms }, id, etat);
const resultat = {};

await page.goto(adresse, { waitUntil: 'networkidle0' });
resultat.securiteAffichee = await page.$eval('#securite', (e) => !e.hidden);
await page.click('#b-securite');
resultat.avantCarte = await detail('c-carte');
resultat.boutonCarte = await page.$eval('#b-carte', (b) => (b.hidden ? null : b.textContent));
await page.screenshot({ path: join(captures, '1-premier-lancement.png') });

await page.click('#b-carte');
await attendre('c-carte', 'ok');
resultat.apresTelechargement = await detail('c-carte');
await new Promise((r) => setTimeout(r, 1500));
await page.screenshot({ path: join(captures, '2-carte-telechargee.png') });

await page.click('#b-essai');
await attendre('c-gps', 'ok');
// Le camion avance : une position par seconde le long d'une rue.
for (let i = 1; i <= 6; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  await page.setGeolocation({ latitude: 45.1885, longitude: 5.7245 + i * 0.0002, accuracy: 5 + (i % 3) });
}
await new Promise((r) => setTimeout(r, 1200));
resultat.gps = await detail('c-gps');
resultat.ecran = await detail('c-ecran');
resultat.voix = await detail('c-voix');
resultat.chrono = await page.$eval('#chrono-temps', (e) => e.textContent);
await page.screenshot({ path: join(captures, '3-essai-en-cours.png') });

// Le service de mise en cache doit être installé avant de couper le réseau.
await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
await new Promise((r) => setTimeout(r, 1500));
await page.setOfflineMode(true);
erreurs.push('--- réseau coupé ---');
await page.reload({ waitUntil: 'load' });
await attendre('c-carte', 'ok');
resultat.sansReseau = await detail('c-carte');
resultat.pastille = await page.$eval('#reseau', (e) => e.textContent);
resultat.messageReprise = await page.$eval('#message', (e) => e.textContent);
await new Promise((r) => setTimeout(r, 2000));
await page.screenshot({ path: join(captures, '4-sans-reseau.png') });
resultat.carteDessinee = await page.evaluate(() => {
  const c = document.querySelector('#carte canvas');
  return c ? `${c.width}x${c.height}` : null;
});

resultat.copierActif = await page.$eval('#b-copier', (b) => !b.disabled);
await page.click('#b-copier');
await new Promise((r) => setTimeout(r, 500));
resultat.rapport = await page.$eval('#rapport', (t) => t.value);
resultat.pressePapiers = await page.evaluate(() => navigator.clipboard.readText()).catch((e) => `illisible: ${e.message}`);

console.log(JSON.stringify(resultat, null, 2));
console.log('ERREURS:', JSON.stringify(erreurs, null, 2));
await navigateur.close();
serveur.close();
