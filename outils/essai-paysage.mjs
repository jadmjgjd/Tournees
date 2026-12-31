// Contrôle de l'écran de route quand le téléphone est couché sur son support (écran horizontal) :
// tout doit tenir dans l'écran, rien ne doit se chevaucher, et tourner le téléphone en route ne casse rien.
// Usage : node outils/essai-paysage.mjs <dossier du site> <carte d'essai> <tournée d'essai> <dossier des captures>
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ouvrir, pause, surRueEstOuest } from './navigateur.mjs';

// Taille de l'écran couché, en option : par défaut un iPhone plein écran ; dans Safari, les barres en prennent (760 340).
const [site, carte, tournee, captures, largeur = '844', hauteur = '390'] = process.argv.slice(2);
await mkdir(captures, { recursive: true });
const COUCHE = { width: Number(largeur), height: Number(hauteur), deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DEBOUT = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const n = await ouvrir({ site, carte, port: 4184, largeur: COUCHE.width, hauteur: COUCHE.height });
const { page, erreurs } = n;

let rates = 0;
function verifier(nom, bon, detail = '') {
  if (!bon) rates++;
  console.log(`${bon ? '✔' : '✘'} ${nom}${detail ? `  (${detail})` : ''}`);
}

/** Les rectangles de ce qui est affiché, et ce qui ne va pas : hors de l'écran, ou l'un sur l'autre. */
const examiner = (dedans, separes) =>
  page.evaluate(
    (dedans, separes) => {
      const boite = (sel) => {
        const e = document.querySelector(sel);
        if (!e || e.hidden || e.closest('[hidden]') || getComputedStyle(e).display === 'none') return null;
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 ? r : null;
      };
      const soucis = [];
      for (const sel of dedans) {
        const r = boite(sel);
        if (!r) soucis.push(`${sel} absent`);
        else if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) soucis.push(`${sel} sort de l'écran (${Math.round(r.left)},${Math.round(r.top)} → ${Math.round(r.right)},${Math.round(r.bottom)})`);
      }
      for (const [a, b] of separes) {
        const ra = boite(a);
        const rb = boite(b);
        if (ra && rb && ra.left < rb.right - 1 && rb.left < ra.right - 1 && ra.top < rb.bottom - 1 && rb.top < ra.bottom - 1) soucis.push(`${a} chevauche ${b}`);
      }
      const c = boite('#carte');
      const m = boite('main');
      // Le camion lui-même : le tiers central de son dessin.
      const camion = boite('.ma-position');
      const rue = boite('#rue');
      if (camion && rue && camion.top + camion.height * 0.72 > rue.top && camion.left + camion.width / 2 > rue.left && camion.left + camion.width / 2 < rue.right) soucis.push('le camion passe sous la plaque de rue');
      return { soucis, carte: c ? `${Math.round(c.width)}×${Math.round(c.height)}` : null, panneau: m ? `${Math.round(m.width)}×${Math.round(m.height)}` : null, colonnes: getComputedStyle(document.getElementById('instruments')).gridTemplateColumns.split(' ').length };
    },
    dedans,
    separes,
  );

const ROUTE = ['#collecte #b-gauche', '#collecte #b-recul', '#collecte #b-droite', '#instruments', '#b-essai', '#vitesse', '#b-marquer', '#vues', '#b-son', '#limite'];
const SEPARES = [
  ['#vitesse', '#rue'],
  ['#vitesse', '#b-marquer'],
  ['#vues', '#rue'],
  ['#vues', '#haut'],
  ['#b-marquer', '#rue'],
  ['#collecte', '#instruments'],
  ['#b-gauche', '#b-recul'],
  ['#b-recul', '#b-droite'],
  ['#b-gauche', '#b-droite'],
  ['#instruments', '#b-essai'],
  ['#b-recentrer', '#vitesse'],
  ['#limite', '#b-marquer'],
  ['#limite', '#rue'],
  ['#limite', '#vues'],
  ['#b-son', '#haut'],
];

let x = -330;
async function rouler(secondes) {
  for (let i = 0; i < secondes; i++) {
    x += 8;
    await n.gps(surRueEstOuest(4, x), 8, 90);
    await pause(1000);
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
await pause(1000);

// ── Enregistrement, téléphone couché ──
await page.click('#b-essai');
await n.attendreEtat('c-gps', 'ok');
await rouler(6);
await attendre(6);
await page.tap('#b-droite');
await pause(500);
let e = await examiner([...ROUTE, '#rue'], SEPARES);
verifier('couché, en enregistrement : tout tient dans l\'écran, rien ne se chevauche', e.soucis.length === 0, e.soucis.join(' ; ') || `carte ${e.carte}, panneau ${e.panneau}`);
verifier('la carte garde la plus grande part de l\'écran, sur toute la hauteur', Number(e.carte.split('×')[0]) >= COUCHE.width * 0.6 && e.carte.endsWith(`×${COUCHE.height}`), `carte ${e.carte}`);
verifier('les chiffres sont sur deux colonnes dans le panneau étroit', e.colonnes === 2, `${e.colonnes} colonnes`);
await page.screenshot({ path: join(captures, `paysage-${COUCHE.width}-1-enregistrement.png`) });

// La fenêtre « Marquer ici » ne dépasse pas de l'écran.
await page.click('#b-marquer');
await pause(400);
e = await examiner(['#marques .carton', '#b-marque-annuler'], []);
const defile = await page.$eval('#marques .carton', (c) => c.scrollHeight > c.clientHeight + 1);
verifier('la liste « Qu\'y a-t-il ici ? » tient dans l\'écran couché, sans avoir à défiler', e.soucis.length === 0 && !defile, e.soucis.join(' ; ') || (defile ? 'il faut défiler' : ''));
await page.screenshot({ path: join(captures, `paysage-${COUCHE.width}-2-marquer.png`) });
await page.click('#b-marque-annuler');

// La carte déplacée : « Recentrer » apparaît à sa place, sans rien recouvrir.
await page.tap('#b-tout');
await pause(900);
e = await examiner([...ROUTE, '#b-recentrer'], SEPARES);
verifier('couché, « Recentrer » apparaît sans rien recouvrir', e.soucis.length === 0, e.soucis.join(' ; '));
await page.tap('#b-recentrer');
await pause(1200);

// On redresse le téléphone en plein enregistrement, puis on le recouche.
await page.setViewport(DEBOUT);
await attendre(3);
e = await examiner([...ROUTE, '#rue', '#controles'], SEPARES);
verifier('redressé en route : l\'écran debout revient, complet', e.soucis.length === 0 && e.colonnes === 4, e.soucis.join(' ; ') || `${e.colonnes} colonnes, carte ${e.carte}`);
await page.setViewport(COUCHE);
await attendre(3);
e = await examiner([...ROUTE, '#rue'], SEPARES);
verifier('recouché : l\'écran couché revient, complet', e.soucis.length === 0 && e.colonnes === 2, e.soucis.join(' ; ') || `${e.colonnes} colonnes`);
const duree = await page.$eval('#instruments dd', (d) => d.textContent);
verifier('l\'enregistrement a continué pendant qu\'on tournait le téléphone', /^00:[2-9]\d$/.test(duree), `durée ${duree}`);

// ── Fin de l'enregistrement : la fenêtre du nom et des jours, couchée ──
await page.click('#b-essai');
await page.click('#b-oui');
await page.waitForSelector('#choix-jours:not([hidden])', { timeout: 15000 });
await pause(400);
e = await examiner(['#confirmation .carton', '#champ', '#choix-jours', '#b-oui', '#b-non'], []);
verifier('la fenêtre « nom et jours » tient dans l\'écran couché', e.soucis.length === 0, e.soucis.join(' ; '));
await page.screenshot({ path: join(captures, `paysage-${COUCHE.width}-3-nom-et-jours.png`) });
await page.click('#b-non');
// La fenêtre « Mets une copie à l'abri », couchée elle aussi.
await page.waitForFunction(() => !document.getElementById('confirmation').hidden && /copie/.test(document.getElementById('confirmation-titre').textContent), { timeout: 5000 });
await pause(300);
e = await examiner(['#confirmation .carton', '#b-oui', '#b-non'], []);
verifier('la fenêtre « copie à l\'abri » tient dans l\'écran couché', e.soucis.length === 0, e.soucis.join(' ; '));
await page.screenshot({ path: join(captures, `paysage-${COUCHE.width}-3b-copie.png`) });
await page.click('#b-non');

// ── Guidage, téléphone couché ──
await (await page.$('#f-trace')).uploadFile(tournee);
await page.waitForFunction(() => [...document.querySelectorAll('#liste-traces li strong')].some((s) => s.textContent === "Tournée d'essai"), { timeout: 10000 });
await page.evaluate(() => {
  const li = [...document.querySelectorAll('#liste-traces li')].find((l) => l.querySelector('strong').textContent === "Tournée d'essai");
  [...li.querySelectorAll('.grille button')].find((b) => b.textContent === 'Essayer').click();
});
await page.waitForFunction(() => document.body.classList.contains('guidage'), { timeout: 10000 });
await pause(6000);
const GUIDAGE = ['#consigne-principale', '#instruments', '#b-essai', '#vitesse', '#vues', '#rue'];
e = await examiner(GUIDAGE, [...SEPARES, ['#haut', '#rue'], ['#haut', '#vitesse'], ['#consigne-principale', '#vues']]);
verifier('couché, en guidage : consigne, chiffres et boutons tiennent sans se chevaucher', e.soucis.length === 0, e.soucis.join(' ; ') || `carte ${e.carte}, panneau ${e.panneau}`);
const cases = await page.$$eval('#instruments div:not([hidden])', (d) => d.map((c) => c.textContent.trim().replace(/\s+/g, ' ')));
const deborde = await page.$$eval('#instruments div:not([hidden]) dd', (d) => d.some((c) => c.scrollWidth > c.clientWidth + 1));
verifier('les six chiffres du guidage tiennent dans leurs cases', cases.length === 6 && !deborde, cases.join(' | '));
await page.screenshot({ path: join(captures, `paysage-${COUCHE.width}-4-guidage.png`) });

verifier('aucune erreur dans la page', erreurs.length === 0, erreurs.join(' | '));
console.log(rates === 0 ? '\nÉcran couché : tout est bon.' : `\nÉcran couché : ${rates} contrôle(s) raté(s).`);
await n.fermer();
process.exit(rates === 0 ? 0 : 1);
