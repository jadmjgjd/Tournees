// Contrôle des deux protections contre la perte d'une tournée :
//  1. à la fin d'un enregistrement, l'appli fait mettre une copie de la tournée hors du navigateur, et la liste dit
//     pour chaque tournée si elle a sa copie ;
//  2. en navigation privée (où tout s'efface à la fermeture de l'onglet), l'appli prévient avant d'enregistrer.
// Usage : node outils/essai-copie.mjs <dossier du site> <carte d'essai> <tournée d'essai> <dossier des captures>
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ouvrir, pause, surRueEstOuest } from './navigateur.mjs';

const [site, carte, tournee, captures] = process.argv.slice(2);
await mkdir(captures, { recursive: true });
const n = await ouvrir({ site, carte, port: 4189 });
const { page, erreurs } = n;

let rates = 0;
function verifier(nom, bon, detail = '') {
  if (!bon) rates++;
  console.log(`${bon ? '✔' : '✘'} ${nom}${detail ? `  (${detail})` : ''}`);
}

// Comme sur un iPhone : le navigateur sait partager un fichier. On retient ce qui est parti.
await page.evaluateOnNewDocument(() => {
  window.partages = [];
  navigator.canShare = (d) => Array.isArray(d?.files) && d.files.length > 0;
  navigator.share = async (d) => {
    window.partages.push({ nom: d.files[0].name, octets: d.files[0].size, texte: await d.files[0].text() });
  };
});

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
const titre = () => page.$eval('#confirmation', (q) => (q.hidden ? null : q.querySelector('#confirmation-titre').textContent.trim()));
const attendreTitre = (mot) => page.waitForFunction((m) => !document.getElementById('confirmation').hidden && document.getElementById('confirmation-titre').textContent.includes(m), { timeout: 8000 }, mot);
const lignes = () => page.$$eval('#liste-traces li', (l) => l.map((li) => ({ nom: li.querySelector('strong').textContent, copie: li.querySelector(':scope > div:first-child > span:last-child').textContent, alerte: li.querySelector('.sans-copie') !== null })));
async function enregistrer() {
  await page.click('#b-essai');
  await n.attendreEtat('c-gps', 'ok');
  await rouler(7);
  await attendre(6);
  await page.click('#b-essai');
  await attendreTitre('Arrêter');
  await page.click('#b-oui');
  await page.waitForSelector('#choix-jours:not([hidden])', { timeout: 15000 });
  await pause(300);
  await page.click('#b-non');
  await attendreTitre('copie');
}

await n.gps(surRueEstOuest(4, x), 0);
await page.goto(n.adresse, { waitUntil: 'networkidle0' });
await page.click('#b-securite');
await page.click('#b-carte');
await n.attendreEtat('c-carte', 'ok');
await pause(1000);
verifier('navigation ordinaire : pas d\'alerte à l\'accueil', await page.$eval('#alerte-privee', (a) => a.hidden));

// ── 1. Fin d'enregistrement : « Faire une copie » envoie tout de suite le fichier de la tournée ──
await enregistrer();
const question = await page.evaluate(() => ({ titre: document.getElementById('confirmation-titre').textContent, texte: document.getElementById('confirmation-texte').textContent, oui: document.getElementById('b-oui').textContent, non: document.getElementById('b-non').textContent }));
verifier('à la fin d\'un enregistrement, l\'appli propose de mettre une copie à l\'abri', question.oui === 'Faire une copie' && question.non === 'Plus tard' && /Enregistrer dans Fichiers/.test(question.texte), `${question.titre} | ${question.oui} | ${question.non}`);
await page.screenshot({ path: join(captures, 'copie-1-question.png') });
await page.click('#b-oui');
await pause(1200);
let partages = await page.evaluate(() => window.partages.map((p) => ({ nom: p.nom, octets: p.octets, points: JSON.parse(p.texte).points.length, format: JSON.parse(p.texte).format })));
verifier('« Faire une copie » partage le fichier de la tournée, avec toutes ses positions', partages.length === 1 && partages[0].format === 'tournees-trace' && partages[0].points >= 5, partages.map((p) => `${p.nom}, ${p.octets} octets, ${p.points} points`).join(' ; ') || 'rien n\'est parti');
let liste = await lignes();
verifier('la liste dit que la copie est faite', liste.length === 1 && !liste[0].alerte && /^Copie mise à l'abri le \d\d\/\d\d\.$/.test(liste[0].copie), liste.map((l) => l.copie).join(' | '));
verifier('et le message explique à quoi sert le fichier', /Copie faite/.test((await n.message()) ?? ''), (await n.message()) ?? '');

// ── 2. « Plus tard » : la tournée reste signalée sans copie, jusqu'à ce qu'on touche « Envoyer » ──
await enregistrer();
await page.click('#b-non');
await pause(900);
liste = await lignes();
const sansCopie = liste.filter((l) => l.alerte);
verifier('« Plus tard » : la tournée est signalée sans copie dans la liste', liste.length === 2 && sansCopie.length === 1 && /Pas encore de copie/.test(sansCopie[0].copie), liste.map((l) => l.copie).join(' | '));
await page.screenshot({ path: join(captures, 'copie-2-liste.png'), fullPage: true });
await page.evaluate(() => {
  const li = [...document.querySelectorAll('#liste-traces li')].find((l) => l.querySelector('.sans-copie'));
  [...li.querySelectorAll('button')].find((b) => b.textContent === 'Envoyer').click();
});
await pause(1200);
partages = await page.evaluate(() => window.partages.length);
liste = await lignes();
verifier('« Envoyer » fait la copie, et l\'alerte disparaît', partages === 2 && liste.every((l) => !l.alerte), `${partages} fichiers partis ; ${liste.map((l) => l.copie).join(' | ')}`);

// Une tournée reçue en fichier a déjà sa copie : le fichier lui-même.
await (await page.$('#f-trace')).uploadFile(tournee);
await page.waitForFunction(() => document.querySelectorAll('#liste-traces li').length === 3, { timeout: 10000 });
liste = await lignes();
verifier('une tournée reçue en fichier n\'est pas signalée sans copie', liste.every((l) => !l.alerte), liste.map((l) => `${l.nom} : ${l.copie}`).join(' | '));

// Après rechargement, l'état des copies est toujours là.
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => document.querySelectorAll('#liste-traces li').length === 3, { timeout: 10000 });
liste = await lignes();
verifier('après rechargement, les copies sont toujours notées', liste.every((l) => !l.alerte && /Copie mise à l'abri/.test(l.copie)), liste.map((l) => l.copie).join(' | '));

// ── 3. Navigation privée (simulée comme Safari la signale) : alerte à l'accueil, question avant d'enregistrer ──
await page.evaluateOnNewDocument(() => {
  navigator.storage.getDirectory = () => Promise.reject(new DOMException('The operation failed for an unknown transient reason (e.g. out of memory).', 'UnknownError'));
});
await page.reload({ waitUntil: 'networkidle0' });
await pause(1200);
const alerte = await page.$eval('#alerte-privee', (a) => ({ cachee: a.hidden, texte: a.textContent.trim().replace(/\s+/g, ' '), haut: a.getBoundingClientRect().top }));
verifier('navigation privée : une alerte rouge en haut de l\'accueil', !alerte.cachee && /navigation privée/.test(alerte.texte) && alerte.haut < 500, alerte.texte.slice(0, 60));
await page.screenshot({ path: join(captures, 'copie-3-navigation-privee.png') });
await page.click('#b-essai');
await pause(500);
verifier('avant d\'enregistrer, l\'appli prévient que la tournée sera effacée', (await titre()) === 'Safari est en navigation privée', (await titre()) ?? 'pas de question');
await page.screenshot({ path: join(captures, 'copie-4-avant-enregistrement.png') });
await page.click('#b-non');
await pause(500);
verifier('« Annuler » : rien n\'est lancé', !(await page.evaluate(() => document.body.classList.contains('en-route'))));
await page.click('#b-essai');
await pause(500);
await page.click('#b-oui');
await page.waitForFunction(() => document.body.classList.contains('en-route'), { timeout: 10000 }).catch(() => undefined);
verifier('« Enregistrer quand même » lance bien l\'enregistrement', await page.evaluate(() => document.body.classList.contains('en-route')));
await attendre(3);
await page.click('#b-essai');
await attendreTitre('Arrêter');
await page.click('#b-oui');
await page.waitForSelector('#choix-jours:not([hidden])', { timeout: 15000 });
await page.click('#b-non');
await attendreTitre('copie');
await page.click('#b-non');
await pause(600);
await page.click('#b-copier');
await pause(300);
const appareil = (await page.$eval('#rapport', (t) => t.value)).split('\n').find((l) => l.startsWith('APPAREIL')) ?? '';
verifier('le résultat technique dit que la navigation est privée', /navigation privée: oui/.test(appareil), appareil.slice(-60));

const graves = erreurs.filter((e) => !/favicon/.test(e));
verifier('aucune erreur dans la page', graves.length === 0, graves.join(' ; '));
await n.fermer();
console.log(rates === 0 ? 'Copie de secours : tout est bon' : `Copie de secours : ${rates} contrôle(s) raté(s)`);
process.exit(rates === 0 ? 0 : 1);
