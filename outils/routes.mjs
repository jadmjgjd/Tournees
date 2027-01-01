// Récupère dans OpenStreetMap toutes les rues de la zone de la carte (carte/zone.txt) et fabrique le réseau que
// l'appli lit pour calculer ses itinéraires. Tourne sur GitHub à la mise en ligne ; si ça échoue, le site est
// publié sans, et l'appli guide comme avant, sur le seul trajet enregistré.
// Usage : node --experimental-strip-types outils/routes.mjs sortie.json resume.json
//         node --experimental-strip-types outils/routes.mjs sortie.json resume.json --depuis voies.json   (sans réseau)
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Reseau, controlerRoutes } from '../src/carte/routes.ts';
import { interroger } from './overpass.mjs';
import { construireRoutes, decouper, questionRoutes } from './routes-osm.mjs';

const [sortie, resume, option, source] = process.argv.slice(2);
if (!sortie || !resume) {
  console.error('Usage : node outils/routes.mjs sortie.json resume.json [--depuis voies.json]');
  process.exit(2);
}

let zone;
let elements = [];
if (option === '--depuis') {
  // Des voies déjà sur le disque, au format d'OpenStreetMap : pour les essais, sans réseau.
  const donnees = JSON.parse(await readFile(source, 'utf8'));
  zone = donnees.zone;
  elements = donnees.elements;
} else {
  zone = (await readFile('carte/zone.txt', 'utf8')).trim().split(',').map(Number);
  if (zone.length !== 4 || zone.some((n) => !Number.isFinite(n))) throw new Error('carte/zone.txt illisible');
  // Toute une agglomération d'un coup, c'est trop gros pour une seule question : quatre rectangles.
  for (const [i, morceau] of decouper(zone, 2).entries()) {
    const recus = await interroger(questionRoutes(morceau), `Rues, morceau ${i + 1} sur 4`);
    if (!recus) {
      // Un réseau à trous serait pire que pas de réseau.
      console.error('::warning::Un morceau de la zone n\'a pas pu être récupéré : pas de réseau de rues cette fois.');
      process.exit(1);
    }
    elements.push(...recus);
    await new Promise((r) => setTimeout(r, 3000));
  }
}

const { fichier, bilan } = construireRoutes(elements, zone, new Date().toISOString().slice(0, 10));
const texte = JSON.stringify(fichier);
// Contrôle par l'appli elle-même : son code relit le fichier et cherche des chemins autour du centre de la zone.
const debut = performance.now();
const reseau = new Reseau(JSON.parse(texte));
const lecture = Math.round(performance.now() - debut);
const centre = { lon: (zone[0] + zone[2]) / 2, lat: (zone[1] + zone[3]) / 2 };
const controle = controlerRoutes(reseau, centre, 6000, 200);
const rapport = { ...bilan, date: fichier.date, zone, octets: Buffer.byteLength(texte), lectureMs: lecture, controle };
console.log(JSON.stringify(rapport, null, 2));

// Garde-fous, pour les vraies données seulement : une agglomération a des dizaines de milliers de tronçons,
// et presque tous les chemins tirés au hasard doivent exister.
if (option !== '--depuis') {
  if (bilan.troncons < 20000) {
    console.error(`::warning::Seulement ${bilan.troncons} tronçons : réseau douteux, pas publié.`);
    process.exit(1);
  }
  if (controle.tirages < 50 || controle.trouves < controle.tirages * 0.9 || controle.detourMoyen > 2.5) {
    console.error(`::warning::Chemins trouvés : ${controle.trouves} sur ${controle.tirages}, détour moyen ${controle.detourMoyen} : pas publié.`);
    process.exit(1);
  }
}

await mkdir(dirname(sortie), { recursive: true });
await mkdir(dirname(resume), { recursive: true });
// Écrit à côté puis renommé : jamais de fichier à moitié fait.
await writeFile(`${sortie}.partiel`, texte);
await rename(`${sortie}.partiel`, sortie);
await writeFile(resume, JSON.stringify(rapport));
console.log(`::notice::Réseau des rues : ${bilan.troncons} tronçons, ${bilan.noeuds} nœuds, ${bilan.km} km, ${Math.round(rapport.octets / 1024)} Ko, lu en ${lecture} ms, chemins ${controle.trouves}/${controle.tirages}, détour moyen ${controle.detourMoyen}, ${controle.visitesMoyennes} nœuds visités par recherche`);
