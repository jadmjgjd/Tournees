// Filme l'appli en train de marcher, pour en faire une courte vidéo de présentation.
// Tout ce qu'on voit est la vraie appli, sur la carte d'essai, avec un GPS simulé.
// Usage : node outils/video-demo.mjs <dossier du site> <carte d'essai> <tournée d'essai> <dossier de travail> <sortie.mp4>
import { execFileSync } from 'node:child_process';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ouvrir, pause, surRueEstOuest } from './navigateur.mjs';

const [site, carte, tournee, travail, sortie] = process.argv.slice(2);
await rm(travail, { recursive: true, force: true });
await mkdir(travail, { recursive: true });
const L = 390;
const H = 844;
const n = await ouvrir({ site, carte, port: 4181, largeur: L, hauteur: H, nettete: 2 });
const { page } = n;
const encodage = ['-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', '30'];
const scenes = [];

function ffmpeg(args, fichier) {
  const provisoire = fichier.replace(/\.mp4$/, '.en-cours.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, provisoire], { stdio: 'inherit' });
  return rename(provisoire, fichier);
}

/** Filme la page pendant que `action` se déroule. */
async function filmer(nom, action) {
  const dossier = join(travail, nom);
  await mkdir(dossier, { recursive: true });
  const images = [];
  let enCours = true;
  const prise = (async () => {
    while (enCours) {
      const t = Date.now();
      const fichier = join(dossier, `${String(images.length).padStart(5, '0')}.jpg`);
      await page.screenshot({ path: fichier, type: 'jpeg', quality: 92 });
      images.push({ fichier, t });
    }
  })();
  await action();
  enCours = false;
  await prise;
  const fin = Date.now();
  const liste = images.map((im, i) => `file '${im.fichier}'\nduration ${(((images[i + 1]?.t ?? fin) - im.t) / 1000).toFixed(3)}`).join('\n');
  await writeFile(join(dossier, 'liste.txt'), `${liste}\nfile '${images[images.length - 1].fichier}'\n`);
  const fichier = join(travail, `${nom}.mp4`);
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', join(dossier, 'liste.txt'), '-vf', `scale=${L * 2}:${H * 2},format=yuv420p`, '-fps_mode', 'cfr', ...encodage], fichier);
  scenes.push(fichier);
  console.log(`${nom} : ${images.length} images en ${((fin - images[0].t) / 1000).toFixed(1)} s`);
}

/** Un carton de titre, dans les couleurs de l'appli. */
async function carton(nom, titre, texte, duree) {
  const p = await page.browser().newPage();
  await p.setViewport({ width: L, height: H, deviceScaleFactor: 2 });
  await p.goto(n.adresse, { waitUntil: 'networkidle0' });
  await p.evaluate(
    (t, x) => {
      document.body.className = '';
      document.body.innerHTML = `<div style="margin:auto;padding:28px;display:grid;gap:18px"><h1 style="font-size:46px;line-height:1.05">${t}</h1><p style="margin:0;font-size:22px;color:#a9b6cc">${x}</p></div>`;
      document.body.style.cssText = 'display:flex;min-height:100dvh';
    },
    titre,
    texte,
  );
  await pause(400);
  const image = join(travail, `${nom}.png`);
  await p.screenshot({ path: image });
  await p.close();
  const fichier = join(travail, `${nom}.mp4`);
  await ffmpeg(['-framerate', '30', '-i', image, '-vf', `scale=${L * 2}:${H * 2},format=yuv420p,loop=-1:1,trim=duration=${duree}`, ...encodage], fichier);
  scenes.push(fichier);
}

/** Touche un élément, avec un rond blanc qui montre où le doigt se pose. */
async function toucher(selecteur) {
  await page.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    const rond = document.createElement('div');
    rond.style.cssText = `position:fixed;z-index:99;left:${r.left + r.width / 2 - 26}px;top:${r.top + r.height / 2 - 26}px;width:52px;height:52px;border-radius:50%;background:rgb(255 255 255 / .55);border:3px solid #fff;pointer-events:none`;
    document.body.append(rond);
    setTimeout(() => rond.remove(), 550);
  }, selecteur);
  await pause(450);
  await page.evaluate((s) => document.querySelector(s).click(), selecteur);
}

// Le camion simulé roule sur le Cours Berriat de la carte d'essai.
let x = -330;
async function rouler(secondes, vitesse = 8) {
  for (let i = 0; i < secondes; i++) {
    x += vitesse;
    await n.gps(surRueEstOuest(4, x), vitesse, 90);
    await pause(1000);
  }
}
async function attendre(secondes) {
  for (let i = 0; i < secondes; i++) {
    await n.gps(surRueEstOuest(4, x + ((i % 2) * 2 - 1) * 0.3), 0);
    await pause(1000);
  }
}

// Préparation, hors caméra : premier lancement, carte téléchargée, trace d'essai ajoutée.
await n.gps(surRueEstOuest(4, x), 0);
await page.goto(n.adresse, { waitUntil: 'networkidle0' });
await page.click('#b-securite');
await page.click('#b-carte');
await n.attendreEtat('c-carte', 'ok');
await page.evaluate(() => {
  document.getElementById('installer').hidden = true;
});
await pause(1500);

await carton('0-titre', 'Tournées', "Un aperçu de l'appli. La carte est une carte d'essai : le plan est inventé.", 2.4);

await filmer('1-enregistrer', async () => {
  await pause(1200);
  await toucher('#b-essai');
  await pause(1300);
  await n.attendreEtat('c-gps', 'ok');
  await rouler(7);
  await rouler(2, 4);
  await attendre(6);
  await rouler(2, 4);
  await rouler(6);
  await rouler(1, 3);
  await attendre(4);
  await toucher('#b-essai');
  await pause(1100);
  await toucher('#b-oui');
  await page.waitForFunction(() => !document.body.classList.contains('en-route'), { timeout: 15000 });
  // Le nom et les jours de la tournée : on garde le jour proposé.
  await page.waitForSelector('#choix-jours:not([hidden])', { timeout: 5000 });
  await pause(1500);
  await toucher('#b-oui');
  // La copie à l'abri : plus tard.
  await page.waitForFunction(() => !document.getElementById('confirmation').hidden && /copie/.test(document.getElementById('confirmation-titre').textContent), { timeout: 5000 });
  await pause(1500);
  await toucher('#b-non');
  await pause(2500);
});

await (await page.$('#f-trace')).uploadFile(tournee);
await page.waitForFunction(() => document.querySelectorAll('#liste-traces li').length === 2, { timeout: 10000 });
await page.evaluate(() => document.querySelector('#liste-traces li').scrollIntoView({ block: 'center' }));
await pause(500);

await carton('2-titre', 'Refaire la tournée', 'Virage par virage, avec la rue à prendre et les arrêts.', 2.2);

await filmer('3-guidage', async () => {
  await pause(900);
  // La tournée reçue est choisie par son nom, pas par sa place dans la liste : la place dépend de l'heure qu'il est.
  await page.evaluate(() => {
    const li = [...document.querySelectorAll('#liste-traces li')].find((l) => l.querySelector('strong').textContent === "Tournée d'essai");
    [...li.querySelectorAll('.grille button')].find((b) => b.textContent === 'Essayer').dataset.choisi = 'oui';
  });
  await toucher('#liste-traces button[data-choisi]');
  await page.waitForFunction(() => document.body.classList.contains('guidage'), { timeout: 10000 });
  // Jusqu'après le premier virage, puis quelques secondes dans la rue suivante.
  await page.waitForFunction(() => document.getElementById('consigne-rue').textContent === 'Rue Nicolas Chorier', { timeout: 120000 });
  await pause(9000);
  await toucher('#b-tout');
  await pause(3200);
  await toucher('#b-recentrer');
  await pause(3000);
});

await carton('4-fin', 'À suivre', 'La vraie carte de Grenoble, tes tournées, les limitations de vitesse.', 2.4);

await writeFile(join(travail, 'scenes.txt'), scenes.map((s) => `file '${s}'`).join('\n'));
await ffmpeg(['-f', 'concat', '-safe', '0', '-i', join(travail, 'scenes.txt'), '-c', 'copy', '-movflags', '+faststart'], sortie);
console.log('Vidéo écrite :', sortie);
await n.fermer();
