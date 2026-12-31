// Contrôle de l'appli dans un vrai navigateur :
//  1. carte téléchargée ; 2. enregistrement d'un trajet simulé (route, arrêt, demi-tour, fermeture en route) ;
//  3. trace reçue en fichier, puis guidage dessus en accéléré jusqu'au bout ; 4. rechargement sans réseau.
// Usage : node outils/essai-navigateur.mjs <dossier du site> <carte d'essai> <tournée d'essai> <dossier des captures>
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ouvrir, pause, surRueEstOuest } from './navigateur.mjs';

const [site, carte, tournee, captures] = process.argv.slice(2);
await mkdir(captures, { recursive: true });
const n = await ouvrir({ site, carte });
const { page, texte, erreurs } = n;
const capture = (nom) => page.screenshot({ path: join(captures, nom) });
const resultat = {};

// Le camion simulé roule sur le Cours Berriat de la carte d'essai.
let x = -330;
async function rouler(secondes, sens) {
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
await n.gps(surRueEstOuest(4, x), 0);

// 1. Premier lancement et téléchargement de la carte.
await page.goto(n.adresse, { waitUntil: 'networkidle0' });
await page.click('#b-securite');
resultat.boutonCarte = await texte('#b-carte');
await page.click('#b-carte');
await n.attendreEtat('c-carte', 'ok');
await pause(1200);
resultat.accueilVide = await texte('#traces-vide');
await capture('1-accueil.png');

// 2. Enregistrement, c'est moi qui conduis.
await page.click('#b-essai');
await n.attendreEtat('c-gps', 'ok');
await rouler(12, +1);
resultat.rueEnRoulant = `${await texte('#rue-detail')} / ${await texte('#rue-nom')}`;
resultat.vitesseEnRoulant = await texte('#vitesse');
// En roulant, les boutons répondent : le téléphone est souvent tenu par un collègue.
await page.click('#b-moins');
await pause(1200);
resultat.boutonEnRoulant = await page.$eval('[data-camera]', (c) => `vue à ${c.dataset.camera.split(' ')[0]}`);
await page.click('#b-plus');
await pause(1200);
await capture('3-enregistrement.png');
await attendre(5);
// À l'arrêt, on marque l'endroit : une marche arrière.
await page.click('#b-marquer');
await pause(400);
resultat.choixMarques = await page.$$eval('#choix-marques button', (b) => b.map((x) => x.textContent));
await capture('3b-marquer.png');
await page.evaluate(() => [...document.querySelectorAll('#choix-marques button')].find((b) => b.textContent === 'Attention, passage difficile').click());
await pause(300);
resultat.apresMarque = await n.message();
// La marche arrière a son bouton à elle : un appui la note, un autre l'enlève, un troisième la remet.
const reculAllume = () => page.$eval('#b-recul', (b) => b.getAttribute('aria-pressed'));
await page.tap('#b-recul');
await pause(250);
resultat.recul = [`${await n.message()} (${await reculAllume()})`];
await page.tap('#b-recul');
await pause(250);
resultat.recul.push(`${await n.message()} (${await reculAllume()})`);
await page.tap('#b-recul');
await pause(250);
resultat.recul.push(`${await n.message()} (${await reculAllume()})`);
// Fin du premier tour : c'est le premier choix de la liste. Au deuxième passage, la liste propose le deuxième tour
// et permet d'enlever ce qu'on vient de poser.
await page.click('#b-marquer');
await pause(300);
await page.evaluate(() => [...document.querySelectorAll('#choix-marques button')].find((b) => b.textContent === 'Fin du 1er tour').click());
await pause(300);
resultat.apresFinDeTour = await n.message();
await page.click('#b-marquer');
await pause(400);
resultat.choixApresFinDeTour = await page.$$eval('#choix-marques button', (b) => b.map((x) => x.textContent));
await capture('3d-fin-de-tour.png');
await page.click('#b-marque-annuler');
await pause(200);
resultat.signalGps = await texte('#gps-court');
await attendre(2);
// Toujours à l'arrêt : un appui pour le bac à droite, un pour le bac à gauche, puis on se ravise pour la gauche.
const allumes = () => page.$$eval('#b-gauche, #b-droite', (b) => b.map((x) => `${x.textContent.trim()}: ${x.getAttribute('aria-pressed')}`).join(' | '));
await page.tap('#b-droite');
await pause(300);
resultat.apresBacDroite = `${await n.message()} || ${await allumes()}`;
await page.tap('#b-gauche');
await pause(300);
await capture('3c-bacs.png');
resultat.apresBacGauche = await allumes();
await page.tap('#b-gauche');
await pause(300);
resultat.apresAnnulation = `${await n.message()} || ${await allumes()}`;
await attendre(2);
// Vu sur le terrain : au retour dans l'appli, l'iPhone donne d'abord une position à deux kilomètres près, ailleurs.
// Le camion ne doit pas y aller ; il doit rejoindre la vraie position dès qu'elle revient.
const centreCarte = () => page.$eval('[data-camera]', (c) => c.dataset.camera.split(' ').slice(2).join(' '));
const avantFlou = { centre: await centreCarte(), rue: await texte('#rue-nom'), chiffres: (await texte('#instruments')).replace(/Durée \S+ /, '') };
await n.gps(surRueEstOuest(1, 320), 7, 45, 2095);
await pause(1500);
resultat.gpsFlou = {
  message: await n.message(),
  signal: await texte('#gps-court'),
  camionReste: (await centreCarte()) === avantFlou.centre && (await texte('#rue-nom')) === avantFlou.rue,
  rienDePlusDansLaTrace: (await texte('#instruments')).replace(/Durée \S+ /, '') === avantFlou.chiffres,
};
await capture('3e-gps-flou.png');
await attendre(2);
resultat.gpsFlou.apresRetour = await texte('#gps-court');
resultat.pendantArret = await texte('#instruments');
await page.click('#b-tout');
await pause(900);
resultat.recentrerVisible = (await texte('#b-recentrer')) !== null;
// Le camion repart alors que la carte ne le suit pas : on compte à combien d'endroits différents
// la flèche est dessinée en deux secondes. Deux positions du GPS, mais des dizaines d'images.
const [places] = await Promise.all([
  page.evaluate(async () => {
    const fleche = document.querySelector('.ma-position');
    const vues = new Set();
    const fin = performance.now() + 2200;
    while (performance.now() < fin) {
      const r = fleche.getBoundingClientRect();
      vues.add(`${Math.round(r.left * 10)},${Math.round(r.top * 10)}`);
      await new Promise((ok) => setTimeout(ok, 35));
    }
    return vues.size;
  }),
  rouler(2, -1),
]);
resultat.placesDeLaFlecheEnDeuxSecondes = places;
await pause(3500);
await rouler(12, -1);
resultat.retourAuto = (await texte('#b-recentrer')) === null;
resultat.apresDemiTour = await texte('#instruments');

// L'appli se ferme en plein enregistrement, puis se rouvre.
await pause(1000);
await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => document.body.classList.contains('en-route'), { timeout: 15000 });
resultat.repriseMessage = await n.message();
await rouler(5, -1);
await attendre(6);
await page.click('#b-essai');
await page.click('#b-oui');
await page.waitForFunction(() => !document.body.classList.contains('en-route'), { timeout: 15000 });
// À la fin, l'appli demande le nom et les jours de la tournée. Le jour de l'enregistrement est déjà allumé.
await page.waitForSelector('#choix-jours:not([hidden])', { timeout: 5000 });
await pause(400);
const joursAllumes = () => page.$$eval('#choix-jours button[aria-pressed="true"]', (b) => b.map((x) => x.getAttribute('aria-label')));
const aujourdhui = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'][new Date().getDay()];
resultat.jourPropose = { allumes: await joursAllumes(), aujourdhui };
await capture('4a-nom-et-jours.png');
await page.click('#b-non');
// Puis elle propose de mettre une copie à l'abri : plus tard.
await page.waitForFunction(() => !document.getElementById('confirmation').hidden && /copie/.test(document.getElementById('confirmation-titre').textContent), { timeout: 5000 });
resultat.copieProposee = `${await texte('#confirmation-titre')} | ${await texte('#b-oui')} | ${await texte('#b-non')}`;
await capture('4b-copie.png');
await page.click('#b-non');
await pause(1200);
resultat.apresEnregistrement = await page.$$eval('#liste-traces li', (l) => l.map((li) => li.querySelector('div').textContent.trim().replace(/\s+/g, ' ')));
resultat.duJourApresEnregistrement = `${await texte('#du-jour-titre')} | ${await texte('#du-jour-nom')} | ${await texte('#du-jour-detail')} | bouton : ${await texte('#b-du-jour')}`;
// On lui donne un nom, et un deuxième jour.
await page.evaluate(() => [...document.querySelectorAll('#liste-traces li .grille button')].find((b) => b.textContent === 'Nom et jours').click());
await pause(300);
await page.evaluate((jour) => {
  const autre = jour === 'lundi' ? 'jeudi' : 'lundi';
  [...document.querySelectorAll('#choix-jours button')].find((b) => b.getAttribute('aria-label') === autre).click();
}, aujourdhui);
await page.type('#champ', 'Tournée 7, lundi');
await page.click('#b-oui');
await pause(500);
resultat.apresRenommage = await page.$$eval('#liste-traces li', (l) => l.map((li) => li.querySelector('div').textContent.trim().replace(/\s+/g, ' ')));
await page.click('#b-copier');
await pause(300);
resultat.rapport = (await page.$eval('#rapport', (t) => t.value)).split('\n').slice(4);
await capture('4-apres-enregistrement.png');

// 3. Une trace reçue en fichier, puis le guidage dessus, sans rouler.
await (await page.$('#f-trace')).uploadFile(tournee);
await page.waitForFunction(() => document.querySelectorAll('#liste-traces li').length === 2, { timeout: 10000 });
resultat.apresAjout = await n.message();
// La tournée reçue est choisie par son nom, pas par sa place dans la liste : la place dépend de l'heure qu'il est.
await page.evaluate(() => {
  const li = [...document.querySelectorAll('#liste-traces li')].find((l) => l.querySelector('strong').textContent === "Tournée d'essai");
  [...li.querySelectorAll('.grille button')].find((b) => b.textContent === 'Essayer').click();
});
await page.waitForFunction(() => document.body.classList.contains('guidage'), { timeout: 10000 });
resultat.consignes = [];
resultat.rappelsDeMarques = [];
resultat.bacsAnnonces = [];
resultat.annoncesMalDites = [];
const vues = new Set();
const fin = Date.now() + 200000;
let capturesGuidage = 0;
while (Date.now() < fin) {
  const etat = await page.$eval('#consigne', (c) => c.dataset.etat);
  const ligne = `${etat} | ${await texte('#consigne-distance')} | ${await texte('#consigne-rue')} | puis: ${await texte('#consigne-suite')}`;
  const cle = ligne.replace(/\d+ m|\d+,\d km|Maintenant/, '…');
  if (!vues.has(cle)) {
    vues.add(cle);
    resultat.consignes.push(`${ligne} || rue: ${await texte('#rue-nom')} || ${await texte('#instruments')}`);
    if (capturesGuidage < 6 && etat === 'virage') {
      capturesGuidage += 1;
      await capture(`5-guidage-${capturesGuidage}.png`);
    }
  }
  const annonceBac = await texte('#consigne-bac');
  if (annonceBac && !/^Bacs? .*(, ici| dans \d+ m)$/.test(annonceBac)) resultat.annoncesMalDites.push(annonceBac);
  const bac = annonceBac?.replace(/ dans .*|, ici/, '');
  if (bac && !resultat.bacsAnnonces.includes(bac)) {
    resultat.bacsAnnonces.push(bac);
    await capture(`5-bac-${resultat.bacsAnnonces.length}.png`);
  }
  const rappel = await texte('#consigne-marque');
  const sansDistance = rappel?.replace(/ dans .*/, '');
  if (sansDistance && !resultat.rappelsDeMarques.includes(sansDistance)) {
    resultat.rappelsDeMarques.push(sansDistance);
    await capture(`5-rappel-${resultat.rappelsDeMarques.length}.png`);
  }
  if (etat === 'fini') break;
  await pause(700);
}
await capture('6-guidage-fini.png');
resultat.boutonFin = await texte('#b-essai');
await page.click('#b-essai');
await page.waitForFunction(() => !document.body.classList.contains('guidage'), { timeout: 10000 });
await pause(1200);
await capture('7-retour-accueil.png');

// 4. Réseau coupé : tout doit encore s'afficher.
await n.debrancherGps();
await page.setOfflineMode(true);
erreurs.push('--- réseau coupé ---');
await page.reload({ waitUntil: 'load' });
await n.attendreEtat('c-carte', 'ok');
await pause(2000);
resultat.sansReseau = await n.detail('c-carte');
resultat.tracesSansReseau = (await page.$$('#liste-traces li')).length;
await capture('8-sans-reseau.png');

console.log(JSON.stringify(resultat, null, 2));
console.log('ERREURS:', JSON.stringify(erreurs, null, 2));
await n.fermer();
