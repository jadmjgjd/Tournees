// Contrôle du bouton « Recentrer » dans un vrai navigateur, avec de vrais gestes de doigt :
// la carte quitte le camion quand on la déplace ou qu'on zoome, « Recentrer » la ramène, et elle reste dessus ensuite.
// Usage : node outils/essai-recentrage.mjs <dossier du site> <carte d'essai> <tournée d'essai> <dossier des captures>
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ouvrir, pause, surRueEstOuest } from './navigateur.mjs';

const [site, carte, tournee, captures] = process.argv.slice(2);
await mkdir(captures, { recursive: true });
const n = await ouvrir({ site, carte, port: 4180 });
const { page, texte, erreurs } = n;
const doigts = await page.createCDPSession();

let rates = 0;
function verifier(nom, bon, detail = '') {
  if (!bon) rates++;
  console.log(`${bon ? '✔' : '✘'} ${nom}${detail ? `  (${detail})` : ''}`);
}

/** Où est le camion par rapport à sa place de conduite (milieu de la carte, aux 7/10 de la hauteur), en pixels. */
const mesure = () =>
  page.evaluate(() => {
    const c = document.querySelector('[data-camera]') ?? document.getElementById('carte');
    const cadre = c.getBoundingClientRect();
    const m = document.querySelector('.ma-position')?.getBoundingClientRect();
    const [zoom, pitch] = (c.dataset.camera ?? '').split(' ').map(Number);
    return {
      dx: m ? Math.round(m.left + m.width / 2 - (cadre.left + cadre.width / 2)) : null,
      dy: m ? Math.round(m.top + m.height / 2 - (cadre.top + cadre.height * 0.7)) : null,
      zoom,
      pitch,
      recentrer: !document.getElementById('b-recentrer').hidden,
      plaque: !document.getElementById('rue').hidden,
    };
  });
const centre = (m) => m.dx !== null && Math.abs(m.dx) <= 3 && Math.abs(m.dy) <= 3;
const dit = (m) => `écart ${m.dx},${m.dy} px, zoom ${m.zoom}, inclinaison ${m.pitch}, bouton ${m.recentrer ? 'visible' : 'caché'}`;

/** Un doigt qui glisse sur la carte. */
async function glisser(x0, y0, x1, y1, pas = 8) {
  await doigts.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0, id: 1 }] });
  for (let i = 1; i <= pas; i++) {
    await doigts.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / pas, y: y0 + ((y1 - y0) * i) / pas, id: 1 }] });
    await pause(16);
  }
  await doigts.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
/** Deux doigts qui se rapprochent (dézoomer) ou s'écartent (zoomer). */
async function pincer(depart, arrivee, y = 300) {
  const points = (e) => [
    { x: 170 - e / 2, y, id: 1 },
    { x: 170 + e / 2, y, id: 2 },
  ];
  await doigts.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(depart) });
  for (let i = 1; i <= 10; i++) {
    await doigts.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(depart + ((arrivee - depart) * i) / 10) });
    await pause(16);
  }
  await doigts.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const toucher = (sel) => page.tap(sel);

// Le camion simulé, sur le Cours Berriat de la carte d'essai.
let x = -330;
async function rouler(secondes, sens, chaque) {
  for (let i = 0; i < secondes; i++) {
    x += sens * 8;
    await n.gps(surRueEstOuest(4, x), 8, sens > 0 ? 90 : 270);
    await pause(900);
    if (chaque) await chaque(i);
    await pause(100);
  }
}
async function attendre(secondes) {
  for (let i = 0; i < secondes; i++) {
    await n.gps(surRueEstOuest(4, x + ((i % 2) * 2 - 1) * 0.4), 0);
    await pause(1000);
  }
}
await n.gps(surRueEstOuest(4, x), 0);

await page.goto(n.adresse, { waitUntil: 'networkidle0' });
await page.click('#b-securite');
await page.click('#b-carte');
await n.attendreEtat('c-carte', 'ok');
await pause(1200);

// ── Enregistrement ──
await page.click('#b-essai');
await n.attendreEtat('c-gps', 'ok');
await rouler(3, +1);
await attendre(3);
let m = await mesure();
verifier('au départ, la carte est sur le camion et le bouton est caché', centre(m) && !m.recentrer && m.zoom === 17, dit(m));

await glisser(150, 300, 260, 420);
await pause(700);
m = await mesure();
verifier('un doigt déplace la carte : elle quitte le camion, « Recentrer » apparaît', !centre(m) && m.recentrer && !m.plaque, dit(m));
await page.screenshot({ path: join(captures, 'recentrer-1-bouton.png') });

await toucher('#b-recentrer');
await pause(1500);
m = await mesure();
verifier('« Recentrer » ramène la carte sur le camion, et le bouton disparaît', centre(m) && !m.recentrer && m.zoom === 17 && m.pitch === 55, dit(m));

let pire = 0;
await rouler(5, +1, async () => {
  const p = await mesure();
  pire = Math.max(pire, Math.abs(p.dx), Math.abs(p.dy));
});
verifier('ensuite elle reste sur le camion qui roule', pire <= 3 && !(await mesure()).recentrer, `écart maximal ${pire} px sur 5 positions`);

await attendre(3);
await pincer(160, 50);
await pause(700);
m = await mesure();
verifier('deux doigts dézooment : la carte ne suit plus, « Recentrer » apparaît', m.recentrer && m.zoom < 16.5, dit(m));
await toucher('#b-recentrer');
await pause(1500);
m = await mesure();
verifier('« Recentrer » après un zoom : retour sur le camion, à la vue de conduite', centre(m) && !m.recentrer && m.zoom === 17 && m.pitch === 55, dit(m));

await pincer(60, 200);
await pause(700);
m = await mesure();
verifier('deux doigts zooment de plus près : « Recentrer » apparaît', m.recentrer && m.zoom > 17.3, dit(m));
await toucher('#b-recentrer');
await pause(1500);
m = await mesure();
verifier('« Recentrer » après un zoom de près : retour à la vue de conduite', centre(m) && !m.recentrer && m.zoom === 17, dit(m));

await toucher('#b-tout');
await pause(1000);
m = await mesure();
verifier('« Tout » montre tout le trajet, à plat, et « Recentrer » apparaît', m.recentrer && m.pitch === 0, dit(m));
await toucher('#b-recentrer');
await pause(1500);
m = await mesure();
verifier('« Recentrer » après « Tout » : retour sur le camion, carte inclinée', centre(m) && !m.recentrer && m.zoom === 17 && m.pitch === 55, dit(m));

await toucher('#b-moins');
await pause(1500);
m = await mesure();
verifier('le bouton − éloigne la vue et reste sur le camion', centre(m) && !m.recentrer && m.zoom === 15.5, dit(m));
await toucher('#b-moins');
await pause(1500);
m = await mesure();
verifier('− encore : vue large, toujours sur le camion', centre(m) && !m.recentrer && m.zoom === 13.5 && m.pitch === 0, dit(m));
await toucher('#b-plus');
await toucher('#b-plus');
await toucher('#b-plus');
await pause(1800);
m = await mesure();
verifier('+ trois fois de suite : vue la plus proche, toujours sur le camion', centre(m) && !m.recentrer && m.zoom === 18, dit(m));
await toucher('#b-moins');
await pause(1500);

// Tout dans le désordre, sans attendre la fin des mouvements.
await glisser(150, 300, 60, 200, 4);
await toucher('#b-recentrer');
await pause(120);
await toucher('#b-tout');
await pause(150);
await toucher('#b-recentrer');
await pause(200);
await glisser(150, 300, 250, 380, 4);
await pause(500);
m = await mesure();
verifier('un doigt pendant le retour : la carte rend la main tout de suite', m.recentrer && !centre(m), dit(m));
await toucher('#b-recentrer');
await toucher('#b-recentrer').catch(() => undefined);
await pause(1500);
m = await mesure();
verifier('après des gestes dans le désordre, « Recentrer » ramène au même endroit', centre(m) && !m.recentrer && m.zoom === 17 && m.pitch === 55, dit(m));

// La carte n'est pas sur le camion et il repart.
await toucher('#b-tout');
await pause(6500);
m = await mesure();
verifier("à l'arrêt, la carte reste où on l'a mise : pas de retour tout seul", m.recentrer, dit(m));
await rouler(2, +1);
m = await mesure();
verifier('le camion repart : la carte revient sur lui toute seule', centre(m) && !m.recentrer, dit(m));

await rouler(2, +1);
await glisser(150, 300, 260, 420);
await pause(300);
m = await mesure();
verifier('en roulant, un doigt déplace la carte comme à l\'arrêt', !centre(m) && m.recentrer, dit(m));
await rouler(6, +1);
m = await mesure();
verifier('puis, sans y toucher, la carte revient sur le camion qui roule', centre(m) && !m.recentrer, dit(m));

await attendre(3);
await toucher('#b-tout');
await pause(800);
x += 8;
await n.gps(surRueEstOuest(4, x), 8, 90);
await pause(500);
const avant = await mesure();
if (avant.recentrer) await toucher('#b-recentrer');
await pause(1500);
m = await mesure();
verifier('en roulant, « Recentrer » répond', avant.recentrer && centre(m) && !m.recentrer, dit(m));

// Un message qui arrive ou qui s'efface ne doit rien déplacer : ni la carte, ni un bouton.
const places = () =>
  page.evaluate(() => {
    const r = (sel) => {
      const b = document.querySelector(sel).getBoundingClientRect();
      return `${Math.round(b.left)},${Math.round(b.top)},${Math.round(b.width)},${Math.round(b.height)}`;
    };
    return ['#carte', '#b-plus', '#b-tout', '#vitesse', '#b-marquer', '#b-essai'].map(r).join(' | ');
  });
await attendre(4);
const sansMessage = await places();
await toucher('#b-arrets');
await pause(400);
const avecMessage = await places();
const bulle = await n.message();
await page.screenshot({ path: join(captures, 'recentrer-3-message.png') });
await toucher('#b-arrets');
await attendre(8);
const messageEfface = (await n.message()) === null;
verifier("un message s'affiche dans une bulle sur la carte, puis s'efface seul", bulle === 'Arrêts cachés.' && messageEfface, `bulle : ${bulle}`);
verifier('un message qui arrive ou qui part ne déplace ni la carte ni un bouton', sansMessage === avecMessage && sansMessage === (await places()), sansMessage);

// De très grandes valeurs dans les compteurs ne doivent rien pousser non plus.
const hauteurAvant = await page.$eval('#instruments', (e) => e.getBoundingClientRect().height);
const debordement = await page.evaluate(() => {
  const cases = [...document.querySelectorAll('#instruments div:not([hidden]) dd')];
  const anciens = cases.map((c) => c.textContent);
  const grands = ['11:58:40', '138,2 km', '1 248', '112'];
  cases.forEach((c, i) => {
    c.textContent = grands[i];
    c.dataset.longueur = String(Math.min(8, Math.max(5, grands[i].length)));
  });
  const deborde = cases.some((c) => c.scrollWidth > c.clientWidth + 1 || c.getBoundingClientRect().right > c.parentElement.getBoundingClientRect().right + 1);
  const hauteur = document.getElementById('instruments').getBoundingClientRect().height;
  return { deborde, hauteur, anciens };
});
await page.screenshot({ path: join(captures, 'recentrer-4-grandes-valeurs.png') });
await page.evaluate((anciens) => [...document.querySelectorAll('#instruments div:not([hidden]) dd')].forEach((c, i) => (c.textContent = anciens[i])), debordement.anciens);
await attendre(2);
verifier('une tournée de 12 heures et 138 km tient dans les compteurs', !debordement.deborde && debordement.hauteur === hauteurAvant, `hauteur ${hauteurAvant} puis ${debordement.hauteur}, débordement : ${debordement.deborde}`);

// ── Guidage sur une tournée reçue, en accéléré ──
await attendre(5);
await page.click('#b-essai');
await page.click('#b-oui');
await page.waitForFunction(() => !document.body.classList.contains('en-route'), { timeout: 15000 });
// Le nom et les jours de la tournée : plus tard.
await page.waitForSelector('#choix-jours:not([hidden])', { timeout: 5000 });
await page.click('#b-non');
// La copie à l'abri : plus tard aussi.
await page.waitForFunction(() => !document.getElementById('confirmation').hidden && /copie/.test(document.getElementById('confirmation-titre').textContent), { timeout: 5000 });
await page.click('#b-non');
await (await page.$('#f-trace')).uploadFile(tournee);
await page.waitForFunction(() => [...document.querySelectorAll('#liste-traces li strong')].some((s) => s.textContent === "Tournée d'essai"), { timeout: 10000 });
await page.evaluate(() => {
  const li = [...document.querySelectorAll('#liste-traces li')].find((l) => l.querySelector('strong').textContent === "Tournée d'essai");
  [...li.querySelectorAll('.grille button')].find((b) => b.textContent === 'Essayer').click();
});
await page.waitForFunction(() => document.body.classList.contains('guidage'), { timeout: 10000 });
await pause(4000);
m = await mesure();
verifier('en guidage, la carte suit le camion', centre(m) && !m.recentrer, dit(m));
await glisser(150, 420, 250, 520);
await pause(1500);
m = await mesure();
verifier('en guidage, un doigt déplace la carte et « Recentrer » apparaît', m.recentrer && !centre(m), dit(m));
await page.screenshot({ path: join(captures, 'recentrer-2-guidage.png') });
await toucher('#b-recentrer');
await pause(1500);
pire = 0;
for (let i = 0; i < 6; i++) {
  const p = await mesure();
  pire = Math.max(pire, Math.abs(p.dx), Math.abs(p.dy));
  await pause(700);
}
m = await mesure();
verifier('en guidage, « Recentrer » ramène sur le camion et la carte le suit virage après virage', pire <= 3 && !m.recentrer, `écart maximal ${pire} px sur 6 mesures`);

verifier('aucune erreur dans la page', erreurs.length === 0, erreurs.join(' | '));
console.log(rates === 0 ? '\nRecentrage : tout est bon.' : `\nRecentrage : ${rates} contrôle(s) raté(s).`);
await n.fermer();
process.exit(rates === 0 ? 0 : 1);
