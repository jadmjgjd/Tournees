// Contrôle de deux choses sur l'écran de route :
//  1. le panneau de limitation collé au compteur : la bonne limite selon la rue, rien quand on ne sait pas,
//     le chiffre du compteur en rouge au-dessus de la limite ;
//  2. le bouton du son : coupé, l'appli ne parle plus ; le choix est gardé ; « Dire la phrase » parle quand même.
// Usage : node outils/essai-son-limite.mjs <dossier du site> <carte d'essai> <tournée d'essai> <dossier des captures>
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ouvrir, pause, surRueEstOuest } from './navigateur.mjs';

const [site, carte, tournee, captures] = process.argv.slice(2);
await mkdir(captures, { recursive: true });
const n = await ouvrir({ site, carte, port: 4190 });
const { page, erreurs } = n;

let rates = 0;
function verifier(nom, bon, detail = '') {
  if (!bon) rates++;
  console.log(`${bon ? '✔' : '✘'} ${nom}${detail ? `  (${detail})` : ''}`);
}

// Une voix française de remplacement : on note tout ce que l'appli lui fait dire.
await page.evaluateOnNewDocument(() => {
  window.paroles = [];
  const voix = { name: 'Essai', lang: 'fr-FR', localService: true, default: true, voiceURI: 'essai' };
  window.SpeechSynthesisUtterance = class {
    constructor(texte) {
      this.text = texte;
    }
  };
  Object.defineProperty(window, 'speechSynthesis', {
    value: {
      getVoices: () => [voix],
      addEventListener() {},
      cancel() {},
      speak(phrase) {
        window.paroles.push(phrase.text);
        setTimeout(() => phrase.onend?.(), 30);
      },
    },
  });
});
const paroles = () => page.evaluate(() => window.paroles.slice());

// Les mêmes rues que dans outils/ville-essai.py.
const CENTRE = { lon: 5.7245, lat: 45.1885 };
const M_LAT = 111195;
const M_LON = M_LAT * Math.cos((CENTRE.lat * Math.PI) / 180);
const DEMI = 650;
/** Point de la rue nord-sud numéro j (5 = Rue Thiers, limitée à 30), à y mètres au nord du centre. */
const surRueNordSud = (j, y) => ({ latitude: CENTRE.lat + y / M_LAT, longitude: CENTRE.lon + (-DEMI + j * 130 + 14 * Math.sin(y / 110 + j * 2.3)) / M_LON });

const panneau = () => page.evaluate(() => {
  const l = document.getElementById('limite');
  return { texte: l.hidden ? null : l.textContent, depasse: document.getElementById('vitesse').dataset.depasse === 'true', compteur: document.getElementById('vitesse-valeur').textContent };
});
const chevauchements = (paires) =>
  page.evaluate((paires) => {
    const boite = (sel) => {
      const e = document.querySelector(sel);
      if (!e || e.hidden || e.closest('[hidden]') || getComputedStyle(e).display === 'none') return null;
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? r : null;
    };
    const soucis = [];
    for (const [a, b] of paires) {
      const ra = boite(a);
      const rb = boite(b);
      if (!ra) soucis.push(`${a} absent`);
      else if (rb && ra.left < rb.right - 1 && rb.left < ra.right - 1 && ra.top < rb.bottom - 1 && rb.top < ra.bottom - 1) soucis.push(`${a} chevauche ${b}`);
      if (ra && (ra.left < -0.5 || ra.top < -0.5 || ra.right > innerWidth + 0.5 || ra.bottom > innerHeight + 0.5)) soucis.push(`${a} sort de l'écran`);
    }
    return soucis;
  }, paires);

// Le camion roule sur le Cours Berriat (limité à 50) vers l'est, puis tourne à gauche dans la rue Thiers (30).
let x = -150;
await n.gps(surRueEstOuest(4, x), 0);
await page.goto(n.adresse, { waitUntil: 'networkidle0' });
await page.click('#b-securite');
await page.click('#b-carte');
await n.attendreEtat('c-carte', 'ok');
await pause(1500);

// ── Son allumé : l'appli parle au départ d'un enregistrement ──
verifier('le bouton du son est sur la carte, allumé', await page.$eval('#b-son', (b) => !b.closest('[hidden]') && b.getAttribute('aria-pressed') === 'true'));
await page.click('#b-essai');
await n.attendreEtat('c-gps', 'ok');
await pause(600);
let dit = await paroles();
verifier('son allumé : la voix parle au départ de l\'enregistrement', dit.length === 1, dit.join(' | ') || 'rien dit');

// ── Le panneau : 50 sur le boulevard ──
for (let i = 0; i < 6; i++) {
  x += 8;
  await n.gps(surRueEstOuest(4, x), 8, 90);
  await pause(1000);
}
let p = await panneau();
verifier('sur le Cours Berriat, le panneau dit 50', p.texte === '50' && !p.depasse, `panneau ${p.texte}, compteur ${p.compteur} km/h`);
let soucis = await chevauchements([['#limite', '#b-marquer'], ['#limite', '#rue .plaque'], ['#limite', '#vues'], ['#b-son', '#haut'], ['#b-son', '#b-recentrer'], ['#b-son', '#collecte'], ['#vues', '#rue .plaque'], ['#b-marquer', '#vitesse']]);
verifier('le panneau et le bouton du son ne recouvrent rien et tiennent dans l\'écran', soucis.length === 0, soucis.join(' ; '));
await page.screenshot({ path: join(captures, 'limite-1-boulevard-50.png') });

// Au-dessus de 50 : le chiffre du compteur passe au rouge.
for (let i = 0; i < 3; i++) {
  x += 16;
  await n.gps(surRueEstOuest(4, x), 16, 90);
  await pause(1000);
}
p = await panneau();
verifier('à 58 km/h pour 50, le compteur passe au rouge', p.texte === '50' && p.depasse, `panneau ${p.texte}, compteur ${p.compteur} km/h, rouge : ${p.depasse}`);
await page.screenshot({ path: join(captures, 'limite-2-trop-vite.png') });

// On ralentit jusqu'au carrefour, puis on tourne dans la rue Thiers.
while (x < -20) {
  x += 8;
  await n.gps(surRueEstOuest(4, Math.min(x, -11)), 8, 90);
  await pause(1000);
}
let y = -128;
const vus = [];
for (let i = 0; i < 8; i++) {
  y += 8;
  await n.gps(surRueNordSud(5, y), 8, 0);
  await pause(1000);
  vus.push((await panneau()).texte);
}
p = await panneau();
verifier('après avoir tourné dans la rue Thiers, le panneau passe à 30', p.texte === '30' && !p.depasse, `panneaux vus : ${vus.join(', ')}`);
await page.screenshot({ path: join(captures, 'limite-3-petite-rue-30.png') });

// À l'arrêt, le panneau reste ; hors de toute rue connue, il s'efface.
for (let i = 0; i < 3; i++) {
  await n.gps(surRueNordSud(5, y + ((i % 2) * 2 - 1) * 0.4), 0);
  await pause(1000);
}
verifier('à l\'arrêt, le panneau reste affiché', (await panneau()).texte === '30');

// ── Son coupé en route : plus un mot ──
await page.tap('#b-son');
await pause(400);
verifier('un appui coupe le son, et c\'est dit à l\'écran', (await page.$eval('#b-son', (b) => b.getAttribute('aria-pressed'))) === 'false' && /Son coupé/.test((await n.message()) ?? ''), (await n.message()) ?? '');
await page.screenshot({ path: join(captures, 'son-1-coupe.png') });

await page.click('#b-essai');
await page.waitForFunction(() => !document.getElementById('confirmation').hidden, { timeout: 5000 });
await page.click('#b-oui');
await page.waitForSelector('#choix-jours:not([hidden])', { timeout: 15000 });
await page.click('#b-non');
await page.waitForFunction(() => !document.getElementById('confirmation').hidden && /copie/.test(document.getElementById('confirmation-titre').textContent), { timeout: 5000 });
await page.click('#b-non');
await pause(800);
verifier('enregistrement arrêté : plus de panneau', (await panneau()).texte === null);

// Un nouvel enregistrement, son coupé : la voix ne dit rien au départ.
const avant = (await paroles()).length;
await page.click('#b-essai');
await n.attendreEtat('c-gps', 'ok');
await pause(800);
dit = await paroles();
verifier('son coupé : la voix ne dit rien au départ de l\'enregistrement', dit.length === avant, dit.slice(avant).join(' | ') || 'silence');
await n.gps(surRueNordSud(5, y), 0);
await pause(4500);
await page.click('#b-essai');
await page.waitForFunction(() => !document.getElementById('confirmation').hidden, { timeout: 5000 });
await page.click('#b-oui');
await page.waitForSelector('#choix-jours:not([hidden])', { timeout: 15000 });
await page.click('#b-non');
await page.waitForFunction(() => !document.getElementById('confirmation').hidden && /copie/.test(document.getElementById('confirmation-titre').textContent), { timeout: 5000 });
await page.click('#b-non');
await pause(600);

// « Dire la phrase » est une demande expresse : elle s'entend même son coupé.
await page.click('#b-voix');
await pause(500);
dit = await paroles();
verifier('« Dire la phrase » parle même quand le son est coupé', dit.length === avant + 1, dit.slice(avant).join(' | ') || 'rien dit');

// Le choix est gardé : après rechargement, le son est toujours coupé. À l'accueil le bouton n'est pas là : il sert en route.
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForSelector('#vues:not([hidden])', { timeout: 15000 });
await page.evaluate(() => window.scrollTo(0, 0));
await pause(1500);
soucis = await chevauchements([['#b-arrets', '.maplibregl-ctrl-attrib-button'], ['#b-tout', '.maplibregl-ctrl-attrib-button']]);
const sonALAccueil = await page.$eval('#b-son', (b) => getComputedStyle(b).display);
verifier('à l\'accueil, la colonne de boutons ne passe pas sous le « i » de la carte, et le bouton du son n\'y est pas', soucis.length === 0 && sonALAccueil === 'none', `${soucis.join(' ; ') || 'rien ne se recouvre'} ; bouton du son : ${sonALAccueil}`);
await page.click('#b-essai');
await n.attendreEtat('c-gps', 'ok');
await pause(800);
dit = await paroles();
verifier('après rechargement, le son est toujours coupé : départ en silence', (await page.$eval('#b-son', (b) => b.getAttribute('aria-pressed'))) === 'false' && dit.length === 0, dit.join(' | ') || 'silence');
await page.tap('#b-son');
await pause(500);
dit = await paroles();
const remis = await page.$eval('#b-son', (b) => b.getAttribute('aria-pressed'));
verifier('un deuxième appui remet le son, et la voix le dit', remis === 'true' && dit.at(-1) === 'Le son est remis.', `bouton allumé : ${remis} ; dit : ${dit.join(' | ') || 'rien'}`);
await n.gps(surRueNordSud(5, y), 0);
await pause(4500);
await page.click('#b-essai');
await page.waitForFunction(() => !document.getElementById('confirmation').hidden, { timeout: 5000 });
await page.click('#b-oui');
await page.waitForSelector('#choix-jours:not([hidden])', { timeout: 15000 });
await page.click('#b-non');
await page.waitForFunction(() => !document.getElementById('confirmation').hidden && /copie/.test(document.getElementById('confirmation-titre').textContent), { timeout: 5000 });
await page.click('#b-non');
await pause(600);

// ── En guidage (rejoué sans rouler) : les bandeaux du haut ne passent pas sur la colonne de boutons, et le panneau suit ──
await (await page.$('#f-trace')).uploadFile(tournee);
await page.waitForFunction(() => [...document.querySelectorAll('#liste-traces li strong')].some((s) => s.textContent === "Tournée d'essai"), { timeout: 10000 });
await page.evaluate(() => {
  const li = [...document.querySelectorAll('#liste-traces li')].find((l) => l.querySelector('strong').textContent === "Tournée d'essai");
  [...li.querySelectorAll('button')].find((b) => b.textContent === 'Essayer').click();
});
await page.waitForFunction(() => document.body.classList.contains('guidage'), { timeout: 10000 });
const limitesVues = new Set();
const soucisGuidage = new Set();
let bandeaux = 0;
const finGuidage = Date.now() + 75000;
while (Date.now() < finGuidage) {
  const l = (await panneau()).texte;
  if (l) limitesVues.add(l);
  const avecBandeau = await page.evaluate(() => !document.getElementById('consigne-bac').hidden || !document.getElementById('consigne-marque').hidden);
  if (avecBandeau) bandeaux += 1;
  for (const s of await chevauchements([['#b-plus', '#consigne-principale'], ['#b-plus', '#consigne-suite'], ['#b-plus', '#consigne-bac'], ['#b-plus', '#consigne-marque'], ['#b-son', '#rue .plaque'], ['#limite', '#rue .plaque'], ['#b-son', '#b-recentrer']])) if (!/absent/.test(s)) soucisGuidage.add(s);
  if (bandeaux === 3) await page.screenshot({ path: join(captures, 'limite-4-guidage.png') });
  await pause(500);
}
verifier('en guidage, le panneau suit la rue : 50 sur le boulevard, 30 dans les petites rues', limitesVues.has('50') && limitesVues.has('30'), [...limitesVues].join(', ') || 'aucun panneau');
verifier('en guidage, la colonne de boutons et le panneau ne recouvrent ni les bandeaux ni la plaque', soucisGuidage.size === 0 && bandeaux > 0, [...soucisGuidage].join(' ; ') || `${bandeaux} relevés avec bandeau`);
await page.click('#b-essai');
await pause(800);

const graves = erreurs.filter((e) => !/favicon/.test(e));
verifier('aucune erreur dans la page', graves.length === 0, graves.join(' ; '));
await n.fermer();
console.log(rates === 0 ? 'Son et limitation : tout est bon' : `Son et limitation : ${rates} contrôle(s) raté(s)`);
process.exit(rates === 0 ? 0 : 1);
