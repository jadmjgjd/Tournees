// Contrôle d'une mise à jour : une tournée enregistrée avec une ancienne version de l'appli doit se retrouver,
// entière, dans la liste de la nouvelle version, dans le même navigateur.
// Usage : node outils/essai-mise-a-jour.mjs <ancien site> <nouveau site> <carte d'essai> <dossier des captures>
import { cp, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ouvrir, pause, surRueEstOuest } from './navigateur.mjs';

const [ancien, nouveau, carte, captures] = process.argv.slice(2);
await mkdir(captures, { recursive: true });
const PORT = 4188;
const n = await ouvrir({ site: ancien, carte, port: PORT });
const { page, erreurs } = n;

let rates = 0;
function verifier(nom, bon, detail = '') {
  if (!bon) rates++;
  console.log(`${bon ? '✔' : '✘'} ${nom}${detail ? `  (${detail})` : ''}`);
}

let x = -330;
async function rouler(secondes, sens = 1) {
  for (let i = 0; i < secondes; i++) {
    x += sens * 8;
    await n.gps(surRueEstOuest(4, x), 8, sens > 0 ? 90 : 270);
    await pause(1000);
  }
}
async function attendre(secondes) {
  for (let i = 0; i < secondes; i++) {
    await n.gps(surRueEstOuest(4, x + ((i % 2) * 2 - 1) * 0.4), 0);
    await pause(1000);
  }
}
const cliquerSiLa = async (sel) => {
  const la = await page.$eval(sel, (e) => !e.hidden && !e.closest('[hidden]')).catch(() => false);
  if (la) await page.click(sel);
  return la;
};
/** Marque l'endroit avec l'ancienne liste « Marquer ici » : le premier bouton dont le texte contient ce mot. */
const marquer = async (mot) => {
  await page.click('#b-marquer');
  await pause(400);
  const fait = await page.evaluate((m) => {
    const b = [...document.querySelectorAll('#choix-marques button')].find((x) => x.textContent.toLowerCase().includes(m));
    b?.click();
    return b?.textContent ?? null;
  }, mot);
  await pause(400);
  return fait;
};

// ── Avec l'ancienne version : une tournée enregistrée, avec des marques, arrêtée normalement ──
await n.gps(surRueEstOuest(4, x), 0);
await page.goto(n.adresse, { waitUntil: 'networkidle0' });
await page.click('#b-securite');
await page.click('#b-carte');
await n.attendreEtat('c-carte', 'ok');
await pause(1000);
const versionAvant = await n.texte('#version');
await page.click('#b-essai');
await pause(400);
// L'ancienne version demandait « Qui conduit ? ».
await cliquerSiLa('#b-non');
await n.attendreEtat('c-gps', 'ok');
await rouler(10);
await attendre(6);
const marques = [await marquer('collecte'), await marquer('marche')];
await attendre(3);
await rouler(8);
await attendre(7);
await page.click('#b-essai');
await pause(400);
await cliquerSiLa('#b-oui');
await page.waitForFunction(() => !document.body.classList.contains('en-route'), { timeout: 15000 });
await pause(1500);
// Si l'ancienne version propose un nom à l'arrêt, on remet à plus tard, comme quelqu'un de pressé.
await cliquerSiLa('#b-non');
await pause(500);
const avant = await page.$$eval('#liste-traces li', (l) => l.map((li) => li.querySelector('div').textContent.trim().replace(/\s+/g, ' ')));
verifier('ancienne version : la tournée enregistrée est dans la liste', avant.length === 1, `${versionAvant} ; ${avant.join(' | ')} ; marques : ${marques.join(', ')}`);
await page.screenshot({ path: join(captures, 'maj-1-ancienne-version.png'), fullPage: true });

// ── La nouvelle version arrive sur le site ; on recharge la page, comme sur le téléphone ──
await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
await cp(nouveau, `/tmp/site-essai-${PORT}/tournees`, { recursive: true, force: true });
let versionApres = versionAvant;
for (let essai = 0; essai < 8; essai++) {
  await page.reload({ waitUntil: 'networkidle0' }).catch(() => undefined);
  await pause(2500);
  // La nouvelle version se reconnaît à ses boutons « Bac à gauche / à droite ».
  if (await page.$('#b-gauche')) {
    versionApres = await n.texte('#version');
    break;
  }
}
verifier('la nouvelle version remplace l\'ancienne après rechargement', (await page.$('#b-gauche')) !== null, `${versionAvant} → ${versionApres}`);
await page.waitForFunction(() => document.querySelectorAll('#liste-traces li').length > 0 || !document.getElementById('traces-vide').hidden, { timeout: 15000 }).catch(() => undefined);
await pause(1500);
const apres = await page.evaluate(() => ({
  lignes: [...document.querySelectorAll('#liste-traces li')].map((li) => li.querySelector('div').textContent.trim().replace(/\s+/g, ' ')),
  boutons: [...document.querySelectorAll('#liste-traces li button')].map((b) => b.textContent),
  vide: !document.getElementById('traces-vide').hidden,
  enRoute: document.body.classList.contains('en-route'),
  listeVisible: getComputedStyle(document.getElementById('traces')).display !== 'none',
}));
verifier('nouvelle version : la tournée de l\'ancienne version est toujours dans la liste', apres.lignes.length === 1 && !apres.vide && apres.listeVisible && !apres.enRoute, apres.lignes.join(' | ') || (apres.vide ? 'liste vide' : apres.enRoute ? 'écran de route' : 'rien'));
verifier('elle a tous ses boutons', ['Refaire cette tournée', 'Essayer', 'Envoyer', 'Nom et jours', 'Ajouter une rue', 'Supprimer'].every((b) => apres.boutons.includes(b)), apres.boutons.join(', '));
await page.screenshot({ path: join(captures, 'maj-2-nouvelle-version.png'), fullPage: true });

// On peut la rejouer et lui ajouter une rue.
await page.evaluate(() => [...document.querySelectorAll('#liste-traces li button')].find((b) => b.textContent === 'Essayer')?.click());
const guidage = await page.waitForFunction(() => document.body.classList.contains('guidage'), { timeout: 10000 }).then(() => true, () => false);
verifier('elle se rejoue en guidage', guidage);
if (guidage) {
  await pause(2500);
  await page.click('#b-essai');
  await pause(900);
}
await page.evaluate(() => [...document.querySelectorAll('#liste-traces li button')].find((b) => b.textContent === 'Ajouter une rue')?.click());
await pause(1500);
verifier('« Ajouter une rue » s\'ouvre dessus', await page.evaluate(() => document.body.classList.contains('choix-rue') && !document.getElementById('rues').hidden));
await cliquerSiLa('#b-fin-rues');
await pause(600);

const graves = erreurs.filter((e) => !/favicon/.test(e));
verifier('aucune erreur dans la page', graves.length === 0, graves.join(' ; '));
await n.fermer();
console.log(rates === 0 ? 'Mise à jour : tout est bon' : `Mise à jour : ${rates} contrôle(s) raté(s)`);
process.exit(rates === 0 ? 0 : 1);
