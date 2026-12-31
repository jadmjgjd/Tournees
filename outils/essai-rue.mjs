// Contrôle de « Ajouter une rue » : on ouvre une tournée déjà enregistrée, on touche une rue sur la carte,
// elle s'ajoute (certains jours seulement si on veut), elle est surlignée et rappelée en guidage, et on peut l'enlever.
// Usage : node outils/essai-rue.mjs <dossier du site> <carte d'essai> <tournée d'essai> <dossier des captures>
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ouvrir, pause, surRueEstOuest } from './navigateur.mjs';

const [site, carte, tournee, captures] = process.argv.slice(2);
await mkdir(captures, { recursive: true });
const n = await ouvrir({ site, carte, port: 4186 });
const { page, erreurs } = n;

let rates = 0;
function verifier(nom, bon, detail = '') {
  if (!bon) rates++;
  console.log(`${bon ? '✔' : '✘'} ${nom}${detail ? `  (${detail})` : ''}`);
}

// Les mêmes rues que dans outils/ville-essai.py.
const CENTRE = { lon: 5.7245, lat: 45.1885 };
const M_LAT = 111195;
const M_LON = M_LAT * Math.cos((CENTRE.lat * Math.PI) / 180);
const PAS = 130;
const DEMI = (PAS * 10) / 2;
/** Point de la rue nord-sud numéro j (6 = Rue Lakanal), à y mètres au nord du centre. */
const surRueNordSud = (j, y) => ({ latitude: CENTRE.lat + y / M_LAT, longitude: CENTRE.lon + (-DEMI + j * PAS + 14 * Math.sin(y / 110 + j * 2.3)) / M_LON });

/** Où tombe à l'écran un point de la carte, quand elle est vue de dessus, le nord en haut. */
async function versEcran({ latitude, longitude }) {
  return page.$eval(
    '#carte',
    (c, lat, lon) => {
      const [zoom, , latC, lonC] = c.dataset.camera.split(' ').map(Number);
      const mx = (l) => (l + 180) / 360;
      const my = (l) => (1 - Math.log(Math.tan(Math.PI / 4 + (l * Math.PI) / 360)) / Math.PI) / 2;
      const monde = 512 * 2 ** zoom;
      const r = c.getBoundingClientRect();
      return { x: r.left + r.width / 2 + (mx(lon) - mx(lonC)) * monde, y: r.top + r.height / 2 + (my(lat) - my(latC)) * monde };
    },
    latitude,
    longitude,
  );
}
const toucher = async (point) => {
  const { x, y } = await versEcran(point);
  await page.touchscreen.tap(x, y);
  await pause(500);
};
const question = () => page.$eval('#confirmation', (q) => (q.hidden ? null : q.querySelector('#confirmation-titre').textContent.trim()));
const dansLaTournee = (texteBouton) =>
  page.evaluate((t) => {
    const li = [...document.querySelectorAll('#liste-traces li')].find((l) => l.querySelector('strong').textContent === "Tournée d'essai");
    [...li.querySelectorAll('button')].find((b) => b.textContent === t).click();
  }, texteBouton);
const ligneTournee = () =>
  page.evaluate(() => {
    const li = [...document.querySelectorAll('#liste-traces li')].find((l) => l.querySelector('strong').textContent === "Tournée d'essai");
    return { duree: li.querySelector('.duree').textContent, detail: li.querySelector('.detail').textContent };
  });
const surlignees = () => page.$eval('#carte', (c) => Number(c.dataset.ruesSurlignees ?? '0'));

await n.gps(surRueEstOuest(4, -330), 0);
await page.goto(n.adresse, { waitUntil: 'networkidle0' });
await page.click('#b-securite');
await page.click('#b-carte');
await n.attendreEtat('c-carte', 'ok');
await pause(1000);

// La tournée d'essai, reçue en fichier.
await (await page.$('#f-trace')).uploadFile(tournee);
await page.waitForFunction(() => document.querySelectorAll('#liste-traces li').length === 1, { timeout: 10000 });
let ligne = await ligneTournee();
verifier('en face du nom de la tournée : le temps qu\'elle prend', /^Environ \d+ min$/.test(ligne.duree), ligne.duree);

// On lui donne deux jours : aujourd'hui et le lendemain. (Le jour vient de l'horloge : l'essai marche tous les jours.)
const aujourdhui = ((new Date().getDay() + 6) % 7) + 1;
const demain = (aujourdhui % 7) + 1;
await dansLaTournee('Nom et jours');
await pause(300);
await page.evaluate((jours) => {
  const boutons = [...document.querySelectorAll('#choix-jours button')];
  for (const j of jours) if (boutons[j - 1].getAttribute('aria-pressed') !== 'true') boutons[j - 1].click();
}, [aujourdhui, demain]);
await page.click('#b-oui');
await pause(500);
const duJour = await page.evaluate(() => ({ cache: document.getElementById('du-jour').hidden, nom: document.getElementById('du-jour-nom').textContent, duree: document.getElementById('du-jour-duree').textContent, detail: document.getElementById('du-jour-detail').textContent }));
verifier('la tournée du jour montre son nom, sa durée et ses détails', !duJour.cache && duJour.nom === "Tournée d'essai" && /^Environ/.test(duJour.duree) && /km|m,/.test(duJour.detail), `${duJour.nom} | ${duJour.duree} | ${duJour.detail}`);
await page.screenshot({ path: join(captures, 'rue-0-accueil.png') });

// ── On ouvre « Ajouter une rue » ──
await dansLaTournee('Ajouter une rue');
await pause(1800);
const mode = await page.evaluate(() => {
  const r = (sel) => {
    const e = document.querySelector(sel);
    if (!e || e.hidden || e.closest('[hidden]') || getComputedStyle(e).display === 'none') return null;
    const b = e.getBoundingClientRect();
    return b.width > 0 && b.height > 0 ? b : null;
  };
  const carte = r('#carte');
  const fin = r('#b-fin-rues');
  // Ce qui n'a rien à faire là : les boutons de la route.
  const intrus = ['#collecte', '#instruments', '#b-essai', '#vitesse', '#b-marquer', '#consigne', '#b-du-jour', '#liste-traces'].filter((s) => r(s));
  return { carte: carte ? `${Math.round(carte.width)}×${Math.round(carte.height)}` : null, hauteurCarte: carte?.height ?? 0, finVisible: !!fin && fin.bottom <= innerHeight + 0.5, consigne: document.getElementById('rues-consigne').textContent, intrus };
});
verifier('la carte s\'ouvre en grand, avec la consigne et le bouton « Terminé », et rien d\'autre', mode.hauteurCarte > 480 && mode.finVisible && mode.intrus.length === 0, `carte ${mode.carte} ; ${mode.intrus.join(', ') || 'rien en trop'}`);
await page.screenshot({ path: join(captures, 'rue-1-ouverture.png') });

// Vue de loin, un premier toucher ne choisit rien : il rapproche la carte de l'endroit touché.
const zoomAvant = Number((await page.$eval('#carte', (c) => c.dataset.camera)).split(' ')[0]);
await toucher({ latitude: CENTRE.lat + -300 / M_LAT, longitude: CENTRE.lon + 80 / M_LON });
await pause(1200);
const zoomApres = Number((await page.$eval('#carte', (c) => c.dataset.camera)).split(' ')[0]);
verifier('vue de loin, le premier toucher rapproche la carte au lieu de choisir une rue au hasard', zoomAvant < 15 && zoomApres > 16 && (await question()) === null && /Touche maintenant/.test((await n.message()) ?? ''), `zoom ${zoomAvant} → ${zoomApres} ; ${await n.message()}`);
await page.screenshot({ path: join(captures, 'rue-1b-de-pres.png') });

// Un toucher à côté de toute rue : un mot d'aide, pas de question.
await toucher({ latitude: CENTRE.lat + (-DEMI + 2.5 * PAS) / M_LAT, longitude: CENTRE.lon + (-DEMI + 5.5 * PAS) / M_LON });
verifier('toucher à côté des rues ne pose pas de question et explique quoi faire', (await question()) === null && /Pas de rue/.test((await n.message()) ?? ''), (await n.message()) ?? 'pas de message');

// La rue d'Alembert (est-ouest n° 3), touchée entre la rue Thiers et la rue Lakanal : on ne la fait que demain.
await toucher(surRueEstOuest(3, -DEMI + 5.4 * PAS));
let titre = await question();
verifier('toucher une rue demande s\'il faut l\'ajouter, par son nom', titre === "Ajouter « Rue d'Alembert » ?", titre ?? 'pas de question');
const jours = await page.$$eval('#choix-jours button', (b) => b.map((x) => `${x.textContent}:${x.getAttribute('aria-pressed')}`));
verifier('la tournée se fait deux jours : on choisit les jours de cette rue, tous allumés au départ', jours.length === 2 && jours.every((j) => j.endsWith(':true')) && !(await page.$eval('#choix-jours', (c) => c.hidden)), jours.join(' '));
await page.screenshot({ path: join(captures, 'rue-2-question.png') });
// On éteint aujourd'hui : le premier ou le second bouton, selon l'ordre des jours dans la semaine.
await page.evaluate((i) => document.querySelectorAll('#choix-jours button')[i].click(), aujourdhui < demain ? 0 : 1);
await page.click('#b-oui');
await pause(900);
verifier('la rue est ajoutée pour le jour choisi, et c\'est dit', /Rue d'Alembert : ajoutée pour le /.test((await n.message()) ?? ''), (await n.message()) ?? '');
verifier('la rue ajoutée est surlignée sur la carte', (await surlignees()) > 0, `${await surlignees()} morceaux`);

// La rue Lakanal (nord-sud n° 6), touchée près de la rue Nicolas Chorier : tous les jours.
await toucher(surRueNordSud(6, -DEMI + 2.4 * PAS));
titre = await question();
verifier('une deuxième rue se touche de la même façon', titre === 'Ajouter « Rue Lakanal » ?', titre ?? 'pas de question');
await page.click('#b-oui');
await pause(900);
verifier('ajoutée tous les jours de la tournée : pas de jour à préciser', (await n.message()) === 'Rue Lakanal : ajoutée.', (await n.message()) ?? '');
await page.screenshot({ path: join(captures, 'rue-3-deux-rues.png') });

// Retoucher une rue déjà ajoutée propose de l'enlever ; on dit non.
await toucher(surRueNordSud(6, -DEMI + 2.6 * PAS));
titre = await question();
verifier('retoucher une rue déjà ajoutée propose de l\'enlever', titre === 'Enlever « Rue Lakanal » ?', titre ?? 'pas de question');
await page.click('#b-non');
await pause(400);

// ── « Terminé » : retour à l'accueil ──
await page.click('#b-fin-rues');
await pause(900);
ligne = await ligneTournee();
const accueil = await page.evaluate(() => ({ route: document.body.classList.contains('en-route') || document.body.classList.contains('choix-rue'), panneau: !document.getElementById('rues').hidden, detailDuJour: document.getElementById('du-jour-detail').textContent }));
verifier('« Terminé » ramène à l\'accueil, et la liste compte les deux rues', !accueil.route && !accueil.panneau && /2 rues ajoutées/.test(ligne.detail), ligne.detail);
verifier('la tournée du jour ne compte que la rue qu\'on fait aujourd\'hui', /1 rue en plus aujourd'hui/.test(accueil.detailDuJour), accueil.detailDuJour);
await page.screenshot({ path: join(captures, 'rue-4-retour-accueil.png'), fullPage: true });

// Un toucher sur la carte ne pose plus de question une fois sorti.
await page.evaluate(() => window.scrollTo(0, 0));
await pause(300);

// ── En guidage (rejoué sans rouler) : la rue du jour est rappelée, celle de demain ne l'est pas ──
await dansLaTournee('Essayer');
await page.waitForFunction(() => document.body.classList.contains('guidage'), { timeout: 10000 });
const rappels = new Set();
const fin = Date.now() + 150000;
while (Date.now() < fin) {
  const marque = await n.texte('#consigne-marque');
  if (marque) rappels.add(marque.replace(/ dans .*|, ici.*| ici$/, ''));
  if ([...rappels].some((r) => /Lakanal/.test(r))) break;
  await pause(400);
}
await page.screenshot({ path: join(captures, 'rue-5-rappel-en-guidage.png') });
// La rue d'Alembert est croisée avant la rue Lakanal : si elle devait être rappelée, ce serait déjà fait.
verifier('en guidage, la rue ajoutée pour aujourd\'hui est rappelée à son passage', [...rappels].some((r) => /Rue à ajouter : Rue Lakanal/.test(r)), [...rappels].join(' | ') || 'aucun rappel');
verifier('la rue qu\'on ne fait que demain n\'est pas rappelée aujourd\'hui', ![...rappels].some((r) => /Alembert/.test(r)), [...rappels].join(' | '));
await page.click('#b-essai');
await pause(900);

// ── On enlève une rue ──
await dansLaTournee('Ajouter une rue');
await pause(1800);
await toucher(surRueNordSud(6, -DEMI + 2.4 * PAS));
await pause(1200);
await toucher(surRueNordSud(6, -DEMI + 2.4 * PAS));
titre = await question();
await page.click('#b-oui');
await pause(900);
verifier('une rue ajoutée s\'enlève en la retouchant', titre === 'Enlever « Rue Lakanal » ?' && (await n.message()) === 'Rue Lakanal : enlevée.', `${titre} → ${await n.message()}`);
await page.click('#b-fin-rues');
await pause(900);
ligne = await ligneTournee();
verifier('la liste ne compte plus qu\'une rue', /1 rue ajoutée/.test(ligne.detail), ligne.detail);

// Après rechargement de la page, tout est encore là.
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => document.querySelectorAll('#liste-traces li').length === 1, { timeout: 10000 });
ligne = await ligneTournee();
verifier('après rechargement, la rue ajoutée est toujours dans la tournée', /1 rue ajoutée/.test(ligne.detail), ligne.detail);

// ── Téléphone couché : la carte à gauche, la consigne et « Terminé » à droite, tout dans l'écran ──
await dansLaTournee('Ajouter une rue');
await pause(1500);
await page.setViewport({ width: 760, height: 340, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await pause(1200);
const couche = await page.evaluate(() => {
  const r = (sel) => document.querySelector(sel).getBoundingClientRect();
  const c = r('#carte');
  const f = r('#b-fin-rues');
  const t = r('#rues-consigne');
  const dedans = (b) => b.width > 0 && b.left >= -0.5 && b.top >= -0.5 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5;
  return { carte: `${Math.round(c.width)}×${Math.round(c.height)}`, large: c.width >= innerWidth * 0.55 && c.height >= innerHeight - 1, bouton: dedans(f), consigne: dedans(t) };
});
verifier('téléphone couché : la carte reste grande, la consigne et « Terminé » tiennent dans l\'écran', couche.large && couche.bouton && couche.consigne, `carte ${couche.carte}`);
await page.screenshot({ path: join(captures, 'rue-6-couche.png') });
await page.tap('#b-fin-rues');
await pause(600);
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await pause(600);

const graves = erreurs.filter((e) => !/favicon/.test(e));
verifier('aucune erreur dans la page', graves.length === 0, graves.join(' ; '));
await n.fermer();
console.log(rates === 0 ? 'Ajouter une rue : tout est bon' : `Ajouter une rue : ${rates} contrôle(s) raté(s)`);
process.exit(rates === 0 ? 0 : 1);
