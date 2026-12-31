// Vérifie que la carte découpée sera acceptée par l'appli au téléchargement : son en-tête dit où finit le fichier
// (même règle que finArchive dans src/carte/archive.ts), et le fichier doit aller au moins jusque-là.
// Usage : node outils/verifier-carte.mjs <carte.pmtiles>
import { open, stat } from 'node:fs/promises';

const chemin = process.argv[2];
const entete = Buffer.alloc(127);
const fichier = await open(chemin);
await fichier.read(entete, 0, 127, 0);
await fichier.close();

if (entete.subarray(0, 7).toString('latin1') !== 'PMTiles' || entete[7] !== 3) {
  console.error("Ce fichier n'est pas une carte PMTiles version 3.");
  process.exit(1);
}
let fin = 127;
for (const place of [8, 24, 40, 56]) fin = Math.max(fin, Number(entete.readBigUInt64LE(place)) + Number(entete.readBigUInt64LE(place + 8)));
const taille = (await stat(chemin)).size;
console.log(`Carte : ${taille} octets sur le disque, fin annoncée par son en-tête : ${fin}.`);
if (taille < fin) {
  console.error("La carte est plus courte que ce que dit son en-tête : l'appli la refuserait.");
  process.exit(1);
}
