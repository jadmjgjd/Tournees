# Journal du projet

Ce fichier fait foi quand il contredit le cahier des charges : il note ce qui a été décidé depuis.
Le cahier des charges n'est pas dans ce dépôt public pour l'instant ; le conducteur l'a en fichier.

## Décisions (30/12/2026)

- **Gratuit, sans exception.** Hébergement sur GitHub Pages (offre gratuite, dépôt public). Aucun service payant, aucune clé.
- **Dépôt GitHub : `jadmjgjd/tournees`**, branche `main`, mise en ligne automatique sur GitHub Pages.
- **Dépôt public** : le code et les fichiers de tournées sont visibles par qui connaît l'adresse. Aucune information personnelle dans les tournées ni dans les notes.
- **Téléphone du conducteur : iPhone.** C'est l'appareil de référence pour les essais. Android reste visé, mais n'est pas testé pour l'instant.
- **La voix est un plus, pas une obligation.** L'affichage doit suffire seul. On garde la voix si le téléphone la fournit.
- **Carte** : fichier PMTiles découpé à la mise en ligne, téléchargé une fois par l'appli, rangé en morceaux de 4 Mo dans IndexedDB et lu depuis la mémoire. Zone large par défaut (`carte/zone.txt`), à resserrer quand les communes des 16 tournées seront connues.
- **Thème de nuit** : rues et noms éclaircis par rapport au thème sombre d'origine. Réglage définitif à l'étape 4, sur le téléphone, de nuit.

## Écarts par rapport au cahier des charges

- **Le vidage ne se fait pas au dépôt.** Le conducteur a précisé qu'il y a trois lieux distincts : le dépôt (départ et retour), le site de vidage, et la station de gaz. Conséquences pour l'étape 5 :
  - une boucle va du dépôt (ou du site de vidage) à la collecte, puis au site de vidage ;
  - la dernière tâche de chaque boucle doit être proche du **site de vidage**, pas du dépôt ;
  - « Camion plein » guide vers le site de vidage ;
  - le passage au gaz est une étape à placer dans la journée (moment à confirmer avec le conducteur) ;
  - les réglages demandent trois adresses au lieu d'une.
- **Création des tournées** : les fichiers vivent dans ce dépôt GitHub, pas dans la conversation. Une nouvelle conversation les retrouve en rattachant le dépôt.

## En attente du conducteur

- Adresses du dépôt, du site de vidage et de la station de gaz.
- À quel moment de la journée se fait le plein de gaz.
- Communes couvertes par les 16 tournées.
- Photos des plans des tournées (étape 3).
- Résultat de l'essai de 30 minutes sur l'iPhone (étape 1).

## Avancement

### Étape 1 : essai technique — code écrit, en attente de l'essai sur iPhone

Vérifié dans l'espace de travail (Chrome sans écran, carte d'essai fabriquée) :

- téléchargement de la carte avec avancement, rangement sur l'appareil, affichage ;
- noms de rues avec accents, polices servies par l'appli elle-même ;
- rechargement réseau coupé : la page, la carte et les polices s'affichent, aucune requête ratée ;
- site servi dans un sous-dossier, comme sur GitHub Pages ;
- GPS simulé, écran allumé, copie du résultat ;
- essai interrompu par une fermeture : le résultat mesuré avant est conservé ;
- 21 tests automatiques.

Pas encore vérifié, parce que seul un vrai iPhone peut le dire :

- GPS continu pendant 30 minutes, appli installée sur l'écran d'accueil ;
- écran qui reste allumé (annoncé fonctionnel à partir d'iOS 18.4 pour une appli installée) ;
- voix française, avec et sans réseau ;
- tenue du stockage de la carte d'un jour à l'autre.

Pas encore vérifié non plus : la découpe de la vraie carte (`outils/decouper-carte.sh`). Elle ne peut tourner que sur GitHub, l'espace de travail n'ayant pas accès à build.protomaps.com. Taille réelle de la carte inconnue tant qu'elle n'a pas tourné une fois.

### Étapes 2 à 7 : pas commencées
