// Contrôle du réseau des rues dans l'appli :
//  1. un trou dans une tournée enregistrée (appli quittée un moment) est bouché le long des rues ;
//  2. avant le départ, l'appli trace le chemin jusqu'au début de la tournée et annonce les virages ;
//  3. sorti de la tournée, elle trace le chemin pour y revenir, et le refait si on ne le suit pas.
// Usage : node outils/essai-reseau.mjs <dossier du site> <carte d'essai> <tournée d'essai> <dossier des captures>
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { croisement, ouvrir, pause, surRueEstOuest, surRueNordSud } from './navigateur.mjs';

const [site, carte, tournee, captures] = process.argv.slice(2);
await mkdir(captures, { recursive: true });
const n = await ouvrir({ site, carte, port: 4193 });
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

const consigne = () =>
  page.evaluate(() => {
    const visible = (id) => {
      const e = document.getElementById(id);
      return e.hidden ? null : e.textContent.trim();
    };
    return {
      etat: document.getElementById('consigne').dataset.etat,
      distance: document.getElementById('consigne-distance').textContent,
      rue: document.getElementById('consigne-rue').textContent,
      liaison: visible('consigne-liaison'),
      trait: Number(document.getElementById('carte').dataset.liaison ?? '0'),
    };
  });
const dansLaTournee = (nom, texteBouton) =>
  page.evaluate(
    (nom, t) => {
      const li = [...document.querySelectorAll('#liste-traces li')].find((l) => l.querySelector('strong').textContent === nom);
      [...li.querySelectorAll('button')].find((b) => b.textContent === t).click();
    },
    nom,
    texteBouton,
  );
const distanceAffichee = () => page.$$eval('#instruments > div', (cases) => cases.map((c) => c.textContent.trim().replace(/\s+/g, ' ')).find((c) => /Distance/.test(c)) ?? '');

await n.gps(surRueEstOuest(3, -330), 0);
await page.goto(n.adresse, { waitUntil: 'networkidle0' });
await page.click('#b-securite');
await page.click('#b-carte');
await n.attendreEtat('c-carte', 'ok');
await page.waitForFunction(() => Number(document.body.dataset.reseau ?? '0') > 0, { timeout: 20000 }).catch(() => undefined);
const troncons = await page.evaluate(() => Number(document.body.dataset.reseau ?? '0'));
verifier('le réseau des rues est chargé et gardé sur le téléphone', troncons === 180, `${troncons} tronçons`);

// ── 1. Une tournée avec un trou : une minute d'enregistrement manque, de part et d'autre d'un virage ──
const entiere = JSON.parse(await readFile(tournee, 'utf8'));
const trouee = { ...entiere, nom: 'Tournée trouée', points: entiere.points.filter((p) => p[0] <= 70 || p[0] >= 130) };
const fichierTroue = join(captures, 'tournee-trouee.json');
await writeFile(fichierTroue, JSON.stringify(trouee));
await (await page.$('#f-trace')).uploadFile(tournee);
await page.waitForFunction(() => document.querySelectorAll('#liste-traces li').length === 1, { timeout: 10000 });
await (await page.$('#f-trace')).uploadFile(fichierTroue);
await page.waitForFunction(() => document.querySelectorAll('#liste-traces li').length === 2, { timeout: 10000 });

await dansLaTournee("Tournée d'essai", 'Essayer');
await page.waitForFunction(() => document.body.classList.contains('guidage'), { timeout: 10000 });
await pause(800);
const longueurEntiere = await distanceAffichee();
const trousEntiere = await page.evaluate(() => document.body.dataset.trous);
await page.click('#b-essai');
await pause(900);

await dansLaTournee('Tournée trouée', 'Essayer');
await page.waitForFunction(() => document.body.classList.contains('guidage'), { timeout: 10000 });
await pause(800);
const longueurTrouee = await distanceAffichee();
const trous = await page.evaluate(() => document.body.dataset.trous);
const km = (texte) => Number((/([\d,]+) km/.exec(texte)?.[1] ?? '0').replace(',', '.'));
verifier('le trou est bouché le long des rues : la tournée retrouve sa longueur', trous === '1/0' && trousEntiere === '0/0' && Math.abs(km(longueurTrouee) - km(longueurEntiere)) <= 0.1, `entière ${longueurEntiere}, trouée ${longueurTrouee}, trous ${trous}`);
// Pendant le rejeu, le camion passe le trou sans jamais être déclaré sorti du parcours.
const etats = new Set();
const finRejeu = Date.now() + 60000;
while (Date.now() < finRejeu) {
  etats.add((await consigne()).etat);
  await pause(400);
}
verifier('rejouée, la tournée trouée se suit d\'un bout à l\'autre du trou sans sortie de parcours', !etats.has('hors') && !etats.has('liaison') && etats.has('virage'), [...etats].join(', '));
await page.screenshot({ path: join(captures, 'reseau-1-trou-bouche.png') });
await page.click('#b-essai');
await pause(900);

// ── 2. En vrai : le camion est dans la rue d'Alembert, à un pâté de maisons du départ, et roule vers l'ouest ──
let ou = surRueEstOuest(3, -330);
const aller = async (point, vitesse, cap) => {
  ou = point;
  await n.gps(point, vitesse, cap);
  await pause(1000);
};
await n.gps(ou, 6, 270);
await dansLaTournee("Tournée d'essai", 'Refaire cette tournée');
await page.waitForFunction(() => document.body.classList.contains('guidage'), { timeout: 10000 });
const coin32 = croisement(3, 2);
const coin42 = croisement(4, 2);
let x = -330;
for (let i = 0; i < 4; i++) {
  x -= 6;
  await aller(surRueEstOuest(3, x), 6, 270);
}
let c = await consigne();
verifier('avant le départ : un chemin par les rues est tracé jusqu\'au début de la tournée', c.etat === 'liaison' && /^Départ de la tournée : \d+ m$/.test(c.liaison ?? '') && c.trait > 5, `${c.etat} | ${c.liaison} | trait de ${c.trait} points`);
verifier('la consigne annonce le virage à prendre, avec le nom de la rue', c.rue === 'Rue de Turenne' && / m$/.test(c.distance), `${c.distance} | ${c.rue}`);
await page.screenshot({ path: join(captures, 'reseau-2-vers-le-depart.png') });
while (x > coin32.x + 4) {
  x -= 6;
  await aller(surRueEstOuest(3, Math.max(x, coin32.x)), 6, 270);
}
let dit = await page.evaluate(() => window.paroles.slice());
verifier('la voix annonce le virage de la liaison, une seule fois', dit.filter((p) => /Rue de Turenne/.test(p)).length === 1, dit.join(' | ') || 'rien dit');
// Il tourne à droite dans la rue de Turenne et monte vers le Cours Berriat.
let y = coin32.y;
const restes = [];
while (y < coin42.y - 8) {
  y += 6;
  await aller(surRueNordSud(2, Math.min(y, coin42.y)), 6, 0);
  c = await consigne();
  if (c.liaison) restes.push(Number(/(\d+) m/.exec(c.liaison)?.[1] ?? '0'));
}
verifier('en suivant la liaison, la distance jusqu\'au départ diminue', restes.length >= 3 && restes.at(-1) < restes[0], restes.join(', '));
// Arrivé au Cours Berriat, il tourne à droite : c'est le début de la tournée.
x = coin42.x;
for (let i = 0; i < 6; i++) {
  x += 6;
  await aller(surRueEstOuest(4, x), 6, 90);
}
c = await consigne();
verifier('arrivé au départ, la tournée commence : plus de liaison, la consigne est celle de la tournée', c.etat === 'virage' && c.liaison === null && c.trait === 0 && c.rue === 'Rue Thiers', `${c.etat} | ${c.distance} | ${c.rue} | trait ${c.trait}`);
await page.screenshot({ path: join(captures, 'reseau-3-sur-la-tournee.png') });

// ── 3. Il suit la tournée jusqu'à la rue Lesdiguières, puis la quitte vers le sud ──
const coin43 = croisement(4, 3);
while (x < coin43.x - 3) {
  x += 6;
  await aller(surRueEstOuest(4, Math.min(x, coin43.x)), 6, 90);
}
y = coin43.y;
for (let i = 0; i < 13; i++) {
  y -= 6;
  await aller(surRueNordSud(3, y), 6, 180);
}
c = await consigne();
verifier('sorti de la tournée : un chemin est tracé pour y revenir, là où elle a été quittée', c.etat === 'liaison' && /^Retour sur la tournée : \d+ m$/.test(c.liaison ?? '') && c.trait > 5, `${c.etat} | ${c.liaison} | ${c.distance} | ${c.rue}`);
await page.screenshot({ path: join(captures, 'reseau-4-retour-sur-la-tournee.png') });
const premierRetour = Number(/(\d+) m/.exec(c.liaison ?? '')?.[1] ?? '0');
const calculsAvant = await page.evaluate(() => Number(document.body.dataset.liaisons ?? '0'));
// La consigne dit de tourner dans la rue d'Alembert. Il ne la suit pas : il continue tout droit vers le sud,
// bien après le carrefour. Le chemin est refait depuis là où il est, et il est plus long.
const coin33 = croisement(3, 3);
while (y > coin33.y - 75) {
  y -= 6;
  await aller(surRueNordSud(3, y), 6, 180);
}
for (let i = 0; i < 4; i++) await aller(surRueNordSud(3, y), 0, 180);
c = await consigne();
const calculsApres = await page.evaluate(() => Number(document.body.dataset.liaisons ?? '0'));
const secondRetour = Number(/(\d+) m/.exec(c.liaison ?? '')?.[1] ?? '0');
verifier('il ne suit pas la consigne : le chemin est refait depuis là où il est', c.etat === 'liaison' && calculsApres > calculsAvant && secondRetour > 0 && secondRetour !== premierRetour && c.rue !== "Rue d'Alembert", `chemins calculés : ${calculsAvant} puis ${calculsApres} | d'abord ${premierRetour} m, puis ${secondRetour} m | ${c.distance} | ${c.rue}`);
await page.screenshot({ path: join(captures, 'reseau-5-chemin-refait.png') });
// Il fait demi-tour et remonte toute la rue jusqu'au Cours Berriat.
while (y < coin43.y - 6) {
  y += 6;
  await aller(surRueNordSud(3, Math.min(y, coin43.y - 4)), 6, 0);
}
// Il rejoint le Cours Berriat et reprend la tournée vers l'est.
x = coin43.x;
for (let i = 0; i < 7; i++) {
  x += 6;
  await aller(surRueEstOuest(4, x), 6, 90);
}
c = await consigne();
verifier('revenu sur la tournée, le guidage reprend comme si de rien n\'était', c.etat === 'virage' && c.liaison === null && c.trait === 0 && c.rue === 'Rue Thiers', `${c.etat} | ${c.distance} | ${c.rue}`);
await page.click('#b-essai');
await page.waitForFunction(() => !document.getElementById('confirmation').hidden, { timeout: 5000 });
await page.click('#b-oui');
await pause(800);

// ── 4. La tournée dans le désordre : il commence par la fin (la dernière rue), en roulant simplement dessus ──
const bacsAffiches = async () => Number((/(\d+)/.exec((await page.$$eval('#instruments > div', (cases) => cases.map((c) => c.textContent.trim().replace(/\s+/g, ' ')).find((c) => /Bacs/.test(c)) ?? '')) ?? '') ?? [])[1] ?? -1);
const fin = entiere.points.filter((p) => p[0] >= 452);
await n.gps({ latitude: fin[0][1], longitude: fin[0][2] }, 0, 0);
await dansLaTournee("Tournée d'essai", 'Refaire cette tournée');
await page.waitForFunction(() => document.body.classList.contains('guidage'), { timeout: 10000 });
await pause(1200);
const bacsAuDepart = await bacsAffiches();
let capConnu = 0;
const etatsFin = [];
for (const [, lat, lon, , v, cap] of fin) {
  if (cap !== null) capConnu = cap;
  await n.gps({ latitude: lat, longitude: lon }, v ?? 0, capConnu);
  await pause(700);
  etatsFin.push((await consigne()).etat);
}
// Encore quelques secondes à l'arrêt au bout du parcours.
for (let i = 0; i < 4; i++) {
  await n.gps({ latitude: fin.at(-1)[1], longitude: fin.at(-1)[2] }, 0, capConnu);
  await pause(1000);
}
c = await consigne();
const bacsAuBout = await bacsAffiches();
verifier('commencée par la dernière rue : la tournée est prise là, sans passer par le départ', etatsFin.includes('virage') && etatsFin.indexOf('virage') < 12, `états : ${[...new Set(etatsFin)].join(', ')} ; prise à la position ${etatsFin.indexOf('virage') + 1}`);
verifier('seuls les bacs de cette rue sont décomptés', bacsAuDepart === 19 && bacsAuBout > 0 && bacsAuBout < bacsAuDepart, `${bacsAuDepart} bacs au départ, ${bacsAuBout} au bout`);
verifier('au bout du parcours, la tournée n\'est pas finie : l\'appli emmène vers ce qui reste', c.etat === 'liaison' && /^Suite de la tournée : /.test(c.liaison ?? '') && c.trait > 5, `${c.etat} | ${c.liaison} | ${c.distance} | ${c.rue}`);
await page.screenshot({ path: join(captures, 'reseau-6-suite-de-la-tournee.png') });
await page.click('#b-essai');
await page.waitForFunction(() => !document.getElementById('confirmation').hidden, { timeout: 5000 });
await page.click('#b-oui');
await pause(800);

const graves = erreurs.filter((e) => !/favicon/.test(e));
verifier('aucune erreur dans la page', graves.length === 0, graves.join(' ; '));
await n.fermer();
console.log(rates === 0 ? 'Réseau des rues : tout est bon' : `Réseau des rues : ${rates} contrôle(s) raté(s)`);
process.exit(rates === 0 ? 0 : 1);
