# Tournées

Appli de guidage pour un conducteur de camion-benne de collecte des déchets (secteur de Grenoble).
Appli web installable, sans compte ni serveur : tout reste sur le téléphone.

- Cahier des charges : gardé hors de ce dépôt public pour l'instant (le conducteur l'a en fichier)
- Journal du projet (décisions, écarts, état d'avancement) : `docs/journal.md`
- Fichiers de tournées, un par tournée : `tournees/`

## Où en est-on

L'appli enregistre une tournée (positions, arrêts, demi-tours, rues), puis la fait refaire virage par virage.
Elle vérifie au passage, sur un vrai téléphone, la carte hors ligne, le GPS, l'écran allumé et la voix française.

## Organisation du code

| Dossier | Rôle |
| --- | --- |
| `src/services/` | GPS, voix, écran, stockage : chacun derrière une interface, pour pouvoir passer en appli native sans tout réécrire |
| `src/carte/` | Carte hors ligne (fichier PMTiles rangé sur le téléphone) et affichage |
| `src/trace/` | Tracker : enregistrement d'un trajet, arrêts, demi-tours, rangement et export |
| `src/guidage/` | Refaire une tournée enregistrée : parcours, virages, suivi, rejeu sans rouler |
| `src/ecran-guidage.ts`, `src/ui.ts` | L'écran de guidage et ce que les écrans ont en commun |
| `src/essai.ts` | Mesures et résultat de l'essai technique |
| `tests/` | Tests automatiques |
| `outils/` | Carte d'essai, contrôle dans un vrai navigateur, découpe de la carte réelle |
| `carte/zone.txt` | Zone couverte par la carte (ouest, sud, est, nord) |

## Commandes

```
npm install
npm test          # tests automatiques
npm run build     # fabrique le site dans dist/
npm run verifier  # fabrique une ville d'essai et rejoue l'appli dans Chrome : enregistrement, guidage, réseau coupé
npm run video     # filme l'appli en marche (aperçu en .mp4)
```

La mise en ligne est automatique à chaque envoi sur `main` (`.github/workflows/site.yml`) :
tests, fabrication du site, découpe de la carte de l'agglomération, publication sur GitHub Pages.

## Données

Carte et routes : © les contributeurs d'OpenStreetMap, via Protomaps. Polices Noto Sans (licence OFL).
