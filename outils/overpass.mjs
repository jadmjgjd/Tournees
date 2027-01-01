// Poser une question à OpenStreetMap (service Overpass) : plusieurs portes d'entrée publiques vers les mêmes
// données, on prend la première qui répond. Sert à la mise en ligne, sur GitHub.

const SERVEURS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];

async function demander(serveur, question) {
  const reponse = await fetch(serveur, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'tournees (appli de guidage de collecte, github.com/jadmjgjd/Tournees)' },
    body: `data=${encodeURIComponent(question)}`,
    signal: AbortSignal.timeout(360000),
  });
  if (!reponse.ok) throw new Error(`réponse ${reponse.status}`);
  const donnees = await reponse.json();
  if (!Array.isArray(donnees.elements)) throw new Error('réponse sans voies');
  // Une réponse coupée par manque de temps ou de mémoire le dit dans une remarque : elle ne vaut rien.
  if (typeof donnees.remark === 'string' && /error|timed out|out of memory/i.test(donnees.remark)) throw new Error(donnees.remark);
  return donnees.elements;
}

/**
 * Pose la question et rend les éléments reçus, ou null si aucun serveur n'a répondu après deux tours.
 * `quoi` : ce qu'on demande, pour le journal.
 */
export async function interroger(question, quoi) {
  for (let tour = 0; tour < 2; tour++) {
    for (const serveur of SERVEURS) {
      try {
        console.log(`${quoi} : question posée à ${new URL(serveur).host}…`);
        const elements = await demander(serveur, question);
        console.log(`  ${elements.length} voies reçues.`);
        return elements;
      } catch (e) {
        console.log(`  pas de réponse utilisable : ${e instanceof Error ? e.message : e}`);
      }
    }
    await new Promise((r) => setTimeout(r, 20000));
  }
  return null;
}
