// Récupère les limitations de vitesse de la zone de la carte (carte/zone.txt) dans OpenStreetMap, et fabrique
// le fichier que l'appli lit. Tourne sur GitHub à la mise en ligne ; si ça échoue, le site est publié sans.
// Usage : node --experimental-strip-types outils/limites.mjs sortie.json resume.json
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { controlerLimites, decoderLimites } from '../src/carte/limites.ts';
import { construireLimites, question } from './limites-osm.mjs';

const [sortie, resume] = process.argv.slice(2);
if (!sortie || !resume) {
  console.error('Usage : node outils/limites.mjs sortie.json resume.json');
  process.exit(2);
}
const zone = (await readFile('carte/zone.txt', 'utf8')).trim().split(',').map(Number);
if (zone.length !== 4 || zone.some((n) => !Number.isFinite(n))) throw new Error('carte/zone.txt illisible');

// Plusieurs portes d'entrée publiques vers les mêmes données : on prend la première qui répond.
const SERVEURS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];

async function demander(serveur) {
  const reponse = await fetch(serveur, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'tournees (appli de guidage de collecte, github.com/jadmjgjd/Tournees)' },
    body: `data=${encodeURIComponent(question(zone))}`,
    signal: AbortSignal.timeout(300000),
  });
  if (!reponse.ok) throw new Error(`réponse ${reponse.status}`);
  const donnees = await reponse.json();
  if (!Array.isArray(donnees.elements)) throw new Error('réponse sans voies');
  // Une réponse coupée par manque de temps ou de mémoire le dit dans une remarque : elle ne vaut rien.
  if (typeof donnees.remark === 'string' && /error|timed out|out of memory/i.test(donnees.remark)) throw new Error(donnees.remark);
  return donnees.elements;
}

let elements = null;
for (let tour = 0; tour < 2 && !elements; tour++) {
  for (const serveur of SERVEURS) {
    try {
      console.log(`Question posée à ${new URL(serveur).host}…`);
      elements = await demander(serveur);
      console.log(`${elements.length} voies reçues.`);
      break;
    } catch (e) {
      console.log(`  pas de réponse utilisable : ${e instanceof Error ? e.message : e}`);
    }
  }
  if (!elements) await new Promise((r) => setTimeout(r, 20000));
}
if (!elements) {
  console.error('::warning::Aucun serveur OpenStreetMap n\'a répondu : pas de limitations cette fois.');
  process.exit(1);
}

const { fichier, bilan } = construireLimites(elements, zone, new Date().toISOString().slice(0, 10));
// Contrôle par l'appli elle-même : son code relit le fichier et doit retrouver la limite de chaque voie tirée.
const texte = JSON.stringify(fichier);
const controle = controlerLimites(decoderLimites(JSON.parse(texte)));
const rapport = { ...bilan, date: fichier.date, zone, octets: Buffer.byteLength(texte), controle };
console.log(JSON.stringify(rapport, null, 2));

// Garde-fous : une agglomération a des milliers de voies limitées, et la recherche doit s'y retrouver.
if (bilan.voies < 2000) {
  console.error(`::warning::Seulement ${bilan.voies} voies avec une limite : résultat douteux, pas publié.`);
  process.exit(1);
}
if (controle.retrouvees < controle.tirages * 0.85) {
  console.error(`::warning::La recherche ne retrouve que ${controle.retrouvees} limites sur ${controle.tirages} : pas publié.`);
  process.exit(1);
}

await mkdir(dirname(sortie), { recursive: true });
await mkdir(dirname(resume), { recursive: true });
// Écrit à côté puis renommé : jamais de fichier à moitié fait.
await writeFile(`${sortie}.partiel`, texte);
await rename(`${sortie}.partiel`, sortie);
await writeFile(resume, JSON.stringify(rapport));
console.log(`::notice::Limitations : ${bilan.voies} voies, ${Math.round(rapport.octets / 1024)} Ko, contrôle ${controle.retrouvees}/${controle.tirages}, par limite ${JSON.stringify(bilan.parLimite)}`);
