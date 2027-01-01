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

## Demandes ajoutées par le conducteur (30/12/2026, soir)

- **Tracker.** Quand il tourne avec un autre chauffeur, il lance un enregistrement du début à la fin : positions, arrêts, demi-tours. But : pouvoir refaire la même tournée seul. Fait à l'étape 1 (`src/trace/`). La trace reste sur le téléphone ; il l'envoie lui-même dans la conversation (bouton « Envoyer »). **Une trace brute ne va jamais dans ce dépôt public.**
- **Le plus simple possible.** Un seul gros bouton par écran, pas de réglage à comprendre.
- **Carte qui suit le camion**, orientée dans le sens de la marche, camion un peu sous le milieu pour voir devant. Si on déplace la carte à la main, un bouton « Recentrer » apparaît, et elle revient toute seule dès que le camion repart.
- **Bandeau en haut** : nom de la rue où se trouve le camion, type de route en petit au-dessus. Sert à ne pas confondre deux rues collées. Le nom vient de la carte elle-même (`src/carte/rue.ts`).
- **Plusieurs vues**, toujours centrées : boutons + et − (quatre niveaux), et « Tout » pour voir le trajet entier.
- **Arrêts** : affichés ou cachés d'un toucher ; toucher un arrêt donne son heure et sa durée.
- **Limitation de vitesse** dans un petit panneau en bas à droite : **pas encore fait**. La carte affichée ne contient pas cette donnée ; elle viendra avec les données de routes de l'étape 2 (champ `maxspeed` d'OpenStreetMap), là où elle est renseignée. Ne rien afficher quand elle manque.
- **À faire ensuite, dans l'esprit de ces demandes** : options sur les arrêts (collecte ou simple feu rouge, note sur un arrêt).

### Habillage de l'écran GPS (30/12/2026, soir)

Le conducteur a demandé un meilleur design et a envoyé une vidéo d'une appli de guidage connue comme référence. On en a repris les usages communs à tous les GPS, pas l'apparence :

- carte **inclinée** de près (on voit loin devant), à plat dans les vues larges ;
- **rue où l'on est** affichée sous le camion ; le haut de l'écran est gardé libre pour la **prochaine manœuvre** (flèche, distance, rue à prendre, puis la suivante), à faire avec le guidage ;
- **vitesse** dans un cadran rond en bas à gauche ; la limitation ira en bas à droite quand la donnée sera là ;
- boutons de carte **ronds**, « Recentrer » gros et central quand la carte ne suit plus le camion ;
- **bandeau de chiffres** sous la carte : durée, distance, arrêts, demi-tours.

L'identité propre de l'appli (voir l'en-tête de `src/style.css`) :

- la rue est écrite sur une **plaque de rue** bleue à filet blanc, comme dans la rue ;
- le trajet est **bleu vif**, seule couleur vive de la carte ; le camion est un petit camion-benne vu du dessus (d'abord orange et flèche blanche, changés le 30/12 à la demande du conducteur) ;
- lettres livrées avec l'appli pour marcher sans réseau ;
- carte de nuit, rues claires, sans commerces ni pictos.

À faire dans le même esprit quand le guidage existera : noms des prochaines rues posés le long du trajet, vue d'ensemble avec le reste à faire.

### Guidage sur une tournée enregistrée (30/12/2026, soir)

Demande du conducteur : « le plus important, c'est le détail des indications en haut », avec la deuxième indication derrière.

- **« Refaire cette tournée »** sur chaque trace : l'appli construit le parcours (`src/guidage/parcours.ts`), repère les virages d'après les changements de cap, et leur donne le nom de la rue où l'on entre. Ce nom vient de l'enregistrement : le tracker note maintenant les rues traversées (champ `rues` de la trace).
- **En haut** : flèche, distance arrondie, rue à prendre ; dessous, « puis » et la consigne suivante quand elle vient moins de 200 m après. Sur la carte, une flèche blanche est posée sur le prochain virage.
- **Suivi** (`src/guidage/guidage.ts`) : le camion est cherché près de sa dernière place, dans le sens de la marche, pour ne pas confondre l'aller et le retour d'une rue faite dans les deux sens. Parcours fait en gris-bleu, reste en orange, arrêts dessinés en petits bacs.
- **Hors parcours** après 5 s à plus de 35 m : le panneau passe à l'ambre, avec une flèche-boussole et la distance pour revenir. **Pas de recalcul d'itinéraire** : il faudra les données de routes (étape suivante).
- **Passage sauté** : s'il rejoint le parcours plus loin, l'appli continue et compte les mètres non faits.
- **« Essayer »** : rejoue la trace en accéléré, sans rouler (`src/guidage/rejeu.ts`). Sert aussi aux contrôles automatiques.
- **« Ajouter une trace reçue »** : lit un fichier de trace (celle d'un collègue, ou une trace corrigée dans la conversation). Chaque valeur du fichier est vérifiée.
- **Pas fait : l'indication de voie** (« laquelle des trois flèches »). Il faut la donnée des voies d'OpenStreetMap (`turn:lanes`), présente seulement sur certains grands axes. À voir avec les données de routes.

### Habillage, deuxième passe

Le conducteur trouvait le premier habillage « trop basique ». Refait plus rond et plus vivant : fond bleu nuit, rues épaisses, lettres Nunito, boutons comme des touches avec une tranche dessous, flèche du camion en relief, arrêts en petits bacs verts. La plaque de rue bleue et le trajet orange restent l'identité de l'appli. Détails en tête de `src/style.css`.

### Fluidité et précision (30/12/2026, 22 h)

- **Le déplacement glisse.** Le GPS donne une position par seconde ; la flèche va de l'une à l'autre image par image (`src/carte/glisse.ts`), et la carte avec elle. Trente images par seconde, et plus rien n'est redessiné quand le camion est à l'arrêt, pour ménager la batterie. La flèche ne devine pas la suite : elle ne dépasse jamais la dernière position connue, donc ne recule jamais.
- **En guidage, la flèche est posée sur la ligne** du parcours tant que le camion le suit (à moins de 25 m) : l'erreur du GPS ne la fait pas flotter à côté de la rue. Hors parcours, elle montre la position brute.
- **En enregistrement**, le trait du trajet est relié au camion à chaque image.
- La phrase du conducteur était coupée (« le plus précis possible, mais sans… ») : à lui redemander.

### Dépannage pour la tournée du 31/12

L'appli n'étant pas encore en ligne, le conducteur enregistre sa tournée du 31/12 avec une appli GPS de l'App Store (Open GPX Tracker), qui exporte un fichier GPX. « Ajouter une trace reçue » lit maintenant le GPX (`src/trace/gpx.ts`) : les positions repassent dans le tracker, qui retrouve arrêts et demi-tours. Un trou de plusieurs secondes entre deux points voisins est compté comme un arrêt, car beaucoup d'applis n'écrivent rien à l'arrêt. Les noms de rues ne sont pas dans un GPX : ils viendront de la carte.

Une page faite dans Claude ne peut pas servir de dépannage : la position du téléphone n'y est pas accessible.

### Règle de sécurité retenue

Au début d'un enregistrement, l'appli demande « Qui conduit ? ». Si c'est le conducteur lui-même, aucun bouton ni geste sur la carte ne répond au-dessus de 5 km/h. Si c'est un collègue, tout reste utilisable.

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

### Étape 1 : essai technique et tracker — code écrit, en attente de l'essai sur iPhone

Vérifié dans l'espace de travail (Chrome sans écran, carte d'essai fabriquée) :

- téléchargement de la carte avec avancement, rangement sur l'appareil, affichage ;
- noms de rues avec accents, polices servies par l'appli elle-même ;
- rechargement réseau coupé : la page, la carte et les polices s'affichent, aucune requête ratée ;
- site servi dans un sous-dossier, comme sur GitHub Pages ;
- GPS simulé, écran allumé, copie du résultat ;
- essai interrompu par une fermeture : le résultat mesuré avant est conservé ;
- trajet simulé (ligne droite, arrêt, demi-tour) : distance, arrêt et demi-tour retrouvés ; bandeau du nom de rue ; vues ; verrouillage des boutons en roulant ; retour automatique sur le camion ;
- appli fermée en plein enregistrement puis rouverte : l'enregistrement reprend seul, sans perte ;
- trace reçue en fichier, puis guidage dessus en accéléré jusqu'à « Tournée terminée » : chaque consigne porte le bon nom de rue ;
- la flèche est dessinée à une trentaine d'endroits différents en deux secondes, pour deux positions du GPS ;
- un endroit marqué pendant l'enregistrement (« Marche arrière »), retrouvé dans la liste, puis rappelé sous la consigne pendant le guidage ;
- une tournée renommée, son nom gardé dans le fichier envoyé ;
- le recentrage de la carte : 26 contrôles avec de vrais gestes de doigt (`outils/essai-recentrage.mjs`) ;
- les deux boutons de collecte, le bac annoncé du bon côté en guidage ;
- les fins de tour, les temps (passé, reste, retard) pendant le guidage ;
- une position très floue qui ne déplace pas le camion ;
- l'écran couché, sur trois tailles (`outils/essai-paysage.mjs`) ;
- 163 tests automatiques.

Pas encore vérifié, parce que seul un vrai iPhone peut le dire :

- GPS continu pendant 30 minutes, appli installée sur l'écran d'accueil ;
- écran qui reste allumé (annoncé fonctionnel à partir d'iOS 18.4 pour une appli installée) ;
- voix française, avec et sans réseau ;
- tenue du stockage de la carte d'un jour à l'autre ;
- un enregistrement de plusieurs heures (batterie, chauffe, mémoire) ;
- l'envoi du fichier de trace par le menu de partage de l'iPhone ;
- la qualité des arrêts et demi-tours repérés sur une vraie tournée (réglages dans `REGLAGES`, `src/trace/trace.ts`).

Limite connue de l'iPhone : une appli web ne reçoit le GPS que si elle est à l'écran. Pendant un enregistrement, le téléphone doit donc rester sur cet écran, de préférence branché.

Pas encore vérifié non plus : la découpe de la vraie carte (`outils/decouper-carte.sh`). Elle ne peut tourner que sur GitHub, l'espace de travail n'ayant pas accès à build.protomaps.com. Taille réelle de la carte inconnue tant qu'elle n'a pas tourné une fois.

### Idées reprises d'Open GPX Tracker (30/12)

Demande : « regarde ce qu'elle a qu'on pourrait tirer d'elle » et « sa carte est beaucoup mieux faite que la nôtre ». L'appli est sous licence GPLv3 : on reprend des idées, aucune ligne de code.

- **Marquer un endroit** pendant l'enregistrement (son « épingle ») : bouton « Marquer ici », puis six gros choix (point de collecte, marche arrière, demi-tour ici, passage difficile, vidage, gaz). C'est ce que le GPS ne peut pas deviner. À l'arrêt seulement quand on conduit soi-même. En guidage, l'endroit est rappelé 120 m avant, sous la consigne et à la voix.
- **Nommer une tournée** (« Tournée 7, lundi ») au lieu d'une date.
- **Qualité du signal** toujours visible : « GPS ±5 m », en alerte au-delà de 20 m.
- **Échelle** sur la carte à plat.
- Les repères d'un fichier GPX (`<wpt>`) deviennent des marques à l'import.
- **Carte** : immeubles pleins, parcs plus verts, noms de rues en capitales, et quelques repères nommés (parc, école, stade, mairie, supermarché, gare…) à partir du zoom 15. Les commerces de détail restent cachés.

Sa carte est celle d'Apple, réservée aux applis de l'App Store : on ne peut pas l'utiliser dans une appli web gratuite. La nôtre vient d'OpenStreetMap ; ce qu'on voit sur les captures est une ville fabriquée pour les essais, la vraie carte de Grenoble n'a pas encore été découpée.

Déjà présents chez nous : reprise après fermeture, écran allumé, envoi du fichier, vitesse et distance. Pas repris : la pause (un arrêt du camion est déjà une information), les coordonnées chiffrées.

### Camion et couleur (30/12)

Demande : « un truc mieux que cette flèche », et du bleu plutôt que l'orange. La flèche est remplacée par un camion-benne vu du dessus (cabine bleue, benne blanche, trémie verte, phares allumés), dans un rond bleu. Il reste face à l'écran : couché sur la carte inclinée, il était écrasé et illisible. Le trajet et le bouton principal passent au bleu `#3ea6ff`, celui de l'icône de l'appli.

### Recentrer (30/12)

Demande : un bouton qui ramène la carte sur le camion après l'avoir déplacée ou zoomée, et qui la garde dessus. « Faut pas qu'il y ait de bug. » Le bouton existait, mais ne se voyait que quand la carte avait quitté le camion : le conducteur ne l'avait jamais vu.

- Dès qu'un doigt déplace ou zoome la carte, elle cesse de suivre et le gros bouton bleu « Recentrer » prend la place de la plaque de rue. Un appui : retour en douceur (une demi-seconde, sans saut) à la vue de conduite, et la carte suit de nouveau.
- « Recentrer » répond **même en roulant** : c'est le seul bouton qui le fait, parce qu'il ramène à l'écran de conduite. Les autres restent bloqués au-dessus de 5 km/h pour le conducteur.
- Si la carte n'est pas sur le camion quand il repart, elle revient seule au bout de 5 s sans geste.
- Deux gestes seulement sur la carte : déplacer et zoomer. L'inclinaison à deux doigts est coupée, les vues s'en chargent.
- **Bug trouvé et corrigé** : en route, un message affiché sous la carte changeait la hauteur de la carte en arrivant et en repartant. Tous les boutons posés sur la carte bougeaient alors d'une cinquantaine de pixels, et un appui pouvait tomber à côté. Les messages en route sont maintenant une bulle posée sur la carte, qui ne pousse rien.
- Les compteurs du bas gardent leur hauteur ; une longue valeur (« 11:58:40 », « 138,2 km ») est écrite plus petit.

Contrôlé par `outils/essai-recentrage.mjs`, avec de vrais gestes de doigt dans Chrome : 26 contrôles (déplacer, pincer dans les deux sens, « Tout », + et −, gestes dans le désordre, en roulant, en guidage, message qui arrive et repart), rejoués quatre fois, plus 24 recentrages à la suite. Pas encore essayé sur un vrai iPhone.

### Mise en ligne

Le 30/12 au soir, les tâches GitHub Actions restent en attente (« queued ») sans démarrer : le site n'est donc pas encore en ligne. Cause : une panne chez GitHub, annoncée sur githubstatus.com (« Run start delays for Actions runners », en cours à 22 h 45, heure de Paris). Le dépôt est bien public et le fichier de mise en ligne est correct. Rien à corriger de notre côté : la tâche partira quand GitHub aura rattrapé son retard.

Une page publiée dans Claude ne peut pas servir d'appli : elle n'a pas le droit de demander la position GPS (vérifié deux fois dans la liste de ce qu'une telle page peut faire : caméra, micro, mouvement, mais pas la position).

**31/12, 4 h 40.** La panne de GitHub s'est terminée dans la nuit : le site est en ligne à https://jadmjgjd.github.io/Tournees/ et la vraie carte de l'agglomération a été découpée du premier coup (31 Mo).

Premier essai sur le vrai site, premier bug : « Téléchargement incomplet ». Le serveur de GitHub compresse la carte à l'envoi ; la taille qu'il annonce est celle du paquet compressé, et l'appli la comparait aux octets reçus une fois décompressés. Correction : l'appli se fie à la carte elle-même (son en-tête PMTiles dit où elle finit) et refuse ce qui n'est pas une carte (page d'erreur, portail Wi-Fi). Le serveur d'essai compresse maintenant la carte comme le vrai site, pour que ce cas soit rejoué à chaque vérification, et la mise en ligne contrôle la vraie carte avec la même règle avant de publier.

Vérifié sur le vrai site avec un navigateur distant : la carte de 31 Mo se télécharge en entier. Ce navigateur ne sait pas dessiner les cartes (pas de WebGL) : l'affichage de la vraie carte de Grenoble n'a donc encore été vu par personne. Le message d'échec ne confond plus téléchargement et affichage.

La version de l'appli est écrite en bas de l'accueil (« Version du 31/12 à 04:47 ») et dans le résultat technique : on sait quelle version tourne sur le téléphone. Une page déjà ouverte garde l'ancienne version jusqu'à sa prochaine ouverture.

### Première tournée avec l'appli (31/12)

Le conducteur enregistre sa tournée du 31/12 avec l'appli, Open GPX Tracker tournant en secours. Rien n'a encore été vu sur un vrai iPhone ; voici ce qui a été renforcé avant, en pensant aux pannes les plus probables.

- **GPS muet** : sur iPhone, le suivi de position peut se taire au retour de l'appli à l'écran. Il est relancé à chaque retour à l'écran, et dès qu'il reste 15 s sans rien donner. Le nombre de relances est dans le résultat technique.
- **Un raté d'affichage n'arrête plus l'enregistrement** : le point est noté d'abord, la carte ensuite ; si la carte a un problème, l'enregistrement continue et le raté est compté.
- **Reprise après fermeture** : jusqu'à 2 heures (15 minutes avant), pour qu'une pause au dépôt ne coupe pas la tournée en deux traces.
- **Écriture** : ce qui reste à écrire est calculé d'après ce que la fiche a réellement rangé ; une écriture ratée est rejouée à la suivante, sans trou ni doublon.
- **Écran** : si l'appli n'arrive pas à garder l'écran allumé, elle dit quel réglage du téléphone le fait (Verrouillage automatique sur Jamais).

Consignes données au conducteur : Open GPX Tracker en secours, verrouillage automatique sur Jamais, téléphone branché et à la verticale, « Position exacte » activée, ne jamais supprimer l'icône (cela efface les tournées).

Règle pour la suite : pas d'envoi sur `main` pendant qu'il roule, sauf correction sûre et vérifiée. Une nouvelle version arrive sur son téléphone au prochain lancement et recharge la page une fois.



### Retours de la première demi-heure sur la route (31/12, 5 h 38)

Le conducteur enregistre sa tournée et écrit depuis le camion. Il demande que rien ne coupe ce qu'il est en train de faire : tout ce qui suit est préparé sur la branche `bacs-et-gps` et **n'est pas en ligne**. Il sera envoyé sur `main` quand il aura fini.

1. **« Appuyer deux fois à chaque fois, c'est chiant. »** Deux gros boutons sous la carte, un appui chacun : « Bac à gauche » et « Bac à droite ». On touche l'un, l'autre ou les deux. Le bouton s'allume pour l'endroit où l'on est ; un nouvel appui l'éteint (on s'est trompé de côté). « Marquer ici » reste pour le reste (marche arrière, passage difficile, vidage, gaz), sans la collecte.
2. **« Au feu rouge, ça me met comme une poubelle. »** Un arrêt repéré tout seul est maintenant un simple rond clair : l'appli ne sait pas si c'est un bac, un feu ou un bouchon. Les poubelles vertes ne sont dessinées que là où il a appuyé, du côté de la route où sont les bacs (le cap du camion est noté avec la marque). Reconnaître les feux rouges tout seul : pas fait ; ce sera possible avec les données de routes (les feux sont dans OpenStreetMap).
3. **« Le GPS peut bugger, il faut qu'il se corrige tout seul. »**
   - Une position trop loin de la précédente pour un camion est mise de côté. Si la suivante revient sur la route, le saut est oublié. Si trois de suite restent là-bas, le camion y est vraiment : elles sont prises toutes les trois.
   - À l'arrêt, le camion dessiné ne bouge plus et ne tourne plus sur lui-même, même si le GPS tremble ; la distance ne grossit plus ; un GPS qui dérive avec une vitesse nulle ne coupe plus l'arrêt en deux.
   - Les traces déjà enregistrées (dont celle de ce matin) sont nettoyées de la même façon avant de servir au guidage.
   - Réglé sur des pannes inventées. À régler sur la vraie trace du 31/12 dès qu'elle arrive.

En guidage : « Bac à droite dans 40 m », « Bacs des deux côtés, ici », à l'écran, sans voix ; le compteur montre les bacs restants quand la tournée en a.

Au passage : le scénario d'essai choisissait la tournée à rejouer par sa place dans la liste, qui dépend de l'heure ; il la choisit maintenant par son nom.


### Suite des retours pendant la tournée (31/12, 5 h 56 à 6 h 00)

Toujours sur la branche `bacs-et-gps`, toujours pas en ligne.

- **Fin de tour.** « Un bouton pour dire fin du premier tour, puis du deuxième, du troisième au cas où. » Dans « Marquer ici », le premier choix est « Fin du 1er tour » ; le numéro avance tout seul. Une marque posée par erreur s'enlève depuis la même liste. En guidage, la fin de tour est rappelée 120 m avant, à l'écran et à la voix.
- **« Mieux vaut plus de points que moins. »** Certains jours un bac est sorti, d'autres non. Règle retenue : un point de collecte vu une fois reste dans la base ; on ne retire rien parce qu'il était vide un jour. À faire : pouvoir ajouter des bacs pendant qu'on refait une tournée (aujourd'hui les boutons de bac n'existent que pendant l'enregistrement), et réunir plusieurs enregistrements d'une même tournée.
- **Les temps.** Avant de partir : la durée habituelle de la tournée. Pendant : temps passé, temps restant, heure de fin, retard ou avance. La référence est l'allure de l'enregistrement, ramenée à la durée habituelle. La durée habituelle est la moyenne de toutes les fois où la tournée a été faite en entier, sans les exceptions : une fois qui s'écarte de plus d'un quart de la durée du milieu ne compte pas (avec une ou deux fois seulement, tout compte). Chaque tournée refaite en entier avec le guidage est gardée dans sa fiche. Sous deux minutes d'écart, l'appli dit « À l'heure ». Le temps restant ne change pas avec le retard ; c'est l'heure de fin qui recule.
- **Arrière-plan.** Demandé : que l'appli continue quand on la quitte. Impossible pour une appli web sur iPhone (vérifié de nouveau le 31/12) : le GPS s'arrête dès qu'elle n'est plus à l'écran. Ce qui existe : reprise automatique dans la même tournée au retour (jusqu'à 2 h). Ce qui comblerait les trous : lire le fichier d'Open GPX Tracker, qui tourne en arrière-plan, et y prendre les positions qui manquent. À faire. Une vraie appli iPhone demanderait un Mac et un compte développeur Apple payant.


### Première capture d'écran d'un vrai iPhone (31/12, 6 h 26)

Après 1 h 19 d'enregistrement (12,3 km, 50 arrêts), dans Safari, sans installation sur l'écran d'accueil.

Ce qui marche sur le vrai téléphone : la vraie carte de Grenoble s'affiche (rues, bâtiments, l'Isère), l'écran reste allumé, une voix française est trouvée, l'enregistrement reprend quand on revient dans l'appli.

**Bug vu** : le camion dessiné au milieu de l'Isère, relié à la trace par un long trait droit, avec « GPS ±2095 m ». Le conducteur : « ça arrive quand je quitte et que je rouvre une fois ailleurs ». Cause : au retour dans l'appli, l'iPhone donne d'abord une position très approximative, le temps de retrouver les satellites. La version en ligne ne l'enregistre pas (au-delà de 50 m de flou, une position est écartée) mais dessine quand même le camion dessus. Corrigé sur la branche : une position trop floue ne déplace plus le camion, ni pendant l'enregistrement ni pendant le guidage (où elle faisait croire à une sortie de parcours), et un message le dit. Rejoué dans le navigateur avec une position à ±2095 m. À vérifier sur son fichier : que la trace enregistrée n'a pas de faux point à cet endroit.

**Batterie** : 95 % à 5 h 07, 73 % à 6 h 26, soit environ 16 % par heure. Trop pour une tournée de six heures sans être branché. À regarder : dessiner la carte moins souvent par seconde.


### Deuxième capture et suite des demandes (31/12, 6 h 46 à 7 h 02)

Toujours sur la branche `bacs-et-gps`, toujours pas en ligne.

**Deuxième bug vu sur le terrain** (capture de 6 h 47) : un zigzag en triangle dans le trait bleu, donc dans la trace enregistrée elle-même. Cette fois les positions fausses avaient une précision annoncée correcte : elles sont passées. Le conducteur : « quand je quitte et je reviens ». J'avais dit que la trace n'était pas touchée : c'était faux pour ce cas, et je le lui ai dit. Corrections sur la branche :

- une position moyenne (20 à 50 m de flou) n'est plus prise tant que le GPS en donne de meilleures, ni dans les dix secondes qui suivent un retour dans l'appli ;
- après un silence du GPS, et au tout début d'un enregistrement, la trace ne reprend que quand trois positions de suite sont d'accord entre elles (elles sont alors prises toutes les trois, rien n'est perdu) ;
- un arrêt en cours est clos par un silence : au retour, le camion peut être ailleurs.

Toujours réglé sans données réelles. Le fichier de la tournée du 31/12 contient ces zigzags : c'est sur lui qu'il faudra vérifier, et nettoyer.

**Plus de blocage en roulant.** Demande : « enlève le truc qu'on puisse pas toucher quand le camion roule », parce que le téléphone passe à un collègue et que le blocage se déclenchait à tort. Tous les boutons répondent tout le temps ; la question « Qui conduit ? » disparaît. Il reste le rappel du premier lancement, et le retour automatique de la carte sur le camion après 5 s sans geste.

**Jours de la semaine.** Les tournées changent selon le jour (grises le lundi et le jeudi, vertes le mardi et le vendredi, un autre secteur le mercredi). Chaque tournée porte ses jours ; l'accueil montre en haut la tournée du jour, prête à être refaite, ou dit qu'il n'y en a pas encore pour ce jour. À la fin d'un enregistrement, le jour où il a été fait est retenu d'office et l'appli demande le nom et les autres jours (« Plus tard » possible).

**Écran couché.** Le téléphone est parfois à l'horizontale sur son support : la carte prend la gauche sur toute la hauteur, le panneau passe à droite, les fenêtres se font larges et basses. On peut tourner le téléphone en plein enregistrement. Contrôlé par `outils/essai-paysage.mjs` sur trois tailles d'écran (844×390, 760×340, 667×375).

**Marche arrière en un appui.** Un troisième bouton entre les deux bacs. Elle sort donc de la liste « Marquer ici ». Repère pour plus tard : le conducteur a fait « une petite marche arrière puis demi-tour » vers 7 h 01 le 31/12 ; c'est dans sa trace, de quoi apprendre à la reconnaître toute seule.

**Batterie** : 66 % à 6 h 47, soit plutôt 20 % par heure quand il sort de l'appli pour écrire.


**Rue à ajouter (7 h 22).** « Il y avait une rue qu'on n'a pas faite mais qu'on fait d'habitude. Je voulais l'ajouter à la main. » Premier pas : « Rue à ajouter ici » dans « Marquer ici », rappelé quand on refait la tournée. Le vrai besoin est de toucher une rue sur la carte pour l'ajouter au parcours : cela demande le réseau des rues (étape 2 du cahier des charges). À faire. Pour la rue manquée le 31/12 : demander son nom au conducteur et l'ajouter à la trace.

**Constat du conducteur (7 h 18)** : « en général, quand je reviens dans l'appli, on dirait que ça bugue ; il faudrait vraiment qu'elle tourne en arrière-plan ». À traiter au point d'après-tournée : soit combler les trous avec Open GPX Tracker, soit une vraie appli iPhone.


**Fin de collecte et vidage (7 h 36).** « Ce serait bien de savoir où on a arrêté la tournée. Et quand on met vidé, ça met le GPS directement à l'adresse de vidage. » Le camion est plein à un endroit qui change d'un jour à l'autre : de là il faut aller vider, puis revenir où on s'était arrêté. À faire :

- retenir les lieux fixes (vidage, dépôt, gaz) d'après les marques posées sur place, sans avoir à saisir d'adresse ;
- à « Fin du tour », proposer « Aller au vidage », puis « Reprendre la tournée » pour revenir au point d'arrêt ;
- l'appli ne sait pas encore calculer un trajet sur des rues non enregistrées (étape 2 du cahier des charges) ; en attendant, ces deux boutons peuvent ouvrir Plans ou Waze sur le bon point.

Le 31/12, la collecte s'est arrêtée vers 7 h 36 (heure de son message) : couper la tournée là dans sa trace.

### Après la première tournée (31/12, 7 h 50 à 8 h 15)

La tournée est finie (2 h 43, 31,9 km, 102 arrêts, 10 demi-tours) ; tout ce qui attendait sur la branche est en ligne depuis 7 h 51.

**Ajouter une rue en la touchant (7 h 54).** « Aller dans la rue et avoir un moyen de cliquer dessus, un truc pas compliqué, qui marche bien. » Fait sans attendre le réseau des rues :

- chaque tournée de la liste a un bouton « Ajouter une rue » : la carte s'ouvre en grand sur la tournée, avec une consigne et « Terminé » ;
- vue de loin, le premier toucher rapproche la carte (sinon le doigt couvre plusieurs rues) ; de près, un toucher sur une rue demande « Ajouter « Rue X » ? » ; retoucher une rue déjà ajoutée propose de l'enlever ;
- la rue est surlignée en pointillés jaunes sur toutes les cartes, avec un fanion à l'endroit touché ; en guidage elle est rappelée (bandeau et voix) là où la tournée passe au plus près de l'endroit touché ;
- rien n'est stocké de la géométrie : une marque « rue à ajouter » avec le nom de la rue et l'endroit touché. Le surlignage prend la rue de ce nom dans un carré de 1,2 km autour de cet endroit, pour ne pas allumer la « rue Jean Jaurès » de la commune d'à côté ;
- sorti du parcours à moins de 400 m d'une rue ajoutée, le guidage dit « Rue ajoutée : fais-la, puis reviens » au lieu de « Reviens sur le parcours ».

Limite connue : l'appli ne trace pas le chemin dans la rue ajoutée (pas de réseau des rues) ; elle la montre et la rappelle.

**Une rue certains jours seulement (7 h 56).** « C'est lundi et jeudi, sauf que ce n'est pas comme le lundi : aujourd'hui il n'y avait pas la rue. » Une marque peut porter ses jours. Quand la tournée se fait plusieurs jours, la question d'ajout montre ces jours, tous allumés : on éteint ceux où la rue ne se fait pas. Le guidage, le surlignage et la carte du jour n'en tiennent compte que ces jours-là.

**Le temps en face de la tournée (7 h 57).** Dans la liste et dans la carte « Aujourd'hui » : le nom, et en face « Environ 2 h 45 » (moyenne des fois où elle a été faite, arrondie aux cinq minutes) ; dessous, les jours, la distance, les bacs, les rues ajoutées.

Contrôlé par `outils/essai-rue.mjs` (dans `npm run verifier`) et `tests/rattachement.test.ts`.

Toujours attendu : le fichier de la tournée du 31/12 (« Envoyer »), pour nettoyer les zigzags et les trous et régler le correcteur de GPS sur de vraies positions.

**« Je trouve pas la liste des tournées, la mienne y est pas » (8 h 33).** Cause la plus probable : le lien touché dans l'appli Claude s'ouvre dans le navigateur de cette appli, qui a sa propre mémoire, alors que la tournée est dans Safari. Pas encore confirmé par le conducteur. Vérifié de mon côté que ce n'est pas la mise à jour : `outils/essai-mise-a-jour.mjs` enregistre une tournée avec la version de 5 h (commit 499fb37), remplace le site par la nouvelle version, recharge, et retrouve la tournée avec tous ses boutons. Pour le lancer : construire l'ancienne version à part (`git worktree add /tmp/ancienne 499fb37`, `npm run build`), puis `node outils/essai-mise-a-jour.mjs /tmp/ancienne/dist dist /tmp/ville-essai.pmtiles /tmp/captures`.

Au passage, l'accueil est remis dans l'ordre : la liste des tournées vient juste sous « Enregistrer une tournée » (elle était sous le pli de l'écran, derrière le conseil d'installation et les deux boutons d'essai, qui descendent tout en bas). Quand la liste est vide, le texte dit que les tournées sont rangées par navigateur.

**La tournée du 31/12 est perdue (constaté à 9 h 49).** Capture de 8 h 53 : dans Safari (le même qu'au matin), la page est vide, carte comprise. La capture de 7 h 50 la montrait pourtant finie et rangée dans la liste. Le conducteur n'a pas retrouvé l'onglet du matin, et Open GPX Tracker ne tournait pas. Je n'ai jamais eu le fichier : les positions ne quittent pas le téléphone. Cause la plus probable, non confirmée : navigation privée de Safari, où chaque onglet a sa propre mémoire, effacée à sa fermeture.

Ma faute dans l'affaire : à 5 h 06 j'ai répondu « oui, c'est enregistré » sans dire que la tournée ne tenait qu'à la mémoire de Safari, et l'appli ne faisait aucune copie ailleurs. Deux protections ajoutées :

- **copie de secours** : à la fin de chaque enregistrement, après le nom, l'appli demande « Mets une copie à l'abri » (« Faire une copie » ouvre le partage, à ranger dans Fichiers). Dans la liste, chaque tournée dit « Copie mise à l'abri le… » ou, en jaune, « Pas encore de copie hors de l'appli ». Une tournée reçue en fichier a déjà sa copie ;
- **navigation privée** : reconnue au refus du dossier privé de fichiers (`navigator.storage.getDirectory()`, message « unknown transient reason » chez Safari). Alerte rouge en haut de l'accueil, question avant d'enregistrer, et mention dans le résultat technique. Reconnaissance au mieux, jamais vue sur un vrai iPhone.

Le conseil d'installation dit maintenant pourquoi : installée sur l'écran d'accueil, l'appli a sa propre mémoire, hors des onglets. À savoir aussi : Safari efface les données d'un site resté sept jours sans visite, sauf pour une appli installée. Contrôlé par `outils/essai-copie.mjs` et `tests/protection.test.ts`.

Reste à vérifier sur son iPhone avant la prochaine tournée : que « Faire une copie » ouvre bien le partage et que le fichier arrive dans Fichiers. Un essai d'une minute suffit.

**Cause confirmée (10 h 38 et 10 h 47).** Le conducteur : « j'étais en navigation privée », puis « j'avais fermé l'onglet ». La tournée du 31/12 est donc perdue pour de bon ; la tournée 13 est à réenregistrer au prochain lundi ou jeudi. Avant cela, de son côté : sortir de la navigation privée, installer l'appli sur l'écran d'accueil, et faire un essai d'une minute de « Faire une copie » (le partage n'a jamais été vu sur son iPhone).

**L'appli est installée sur l'écran d'accueil (capture de 10 h 50).** Plus de barre Safari, carte téléchargée. Trois demandes dans la foulée :

- **Bouton du son.** Cinquième bouton rond de la carte, sous celui des arrêts, là où le conducteur l'a dessiné. Coupé, la voix ne dit plus rien (guidage, rappels, annonces d'enregistrement) ; le choix est gardé ; « Dire la phrase » parle quand même, puisque c'est demandé exprès. Le bouton n'est pas à l'accueil (la carte y est trop petite, et il sert en route).
- **Panneau de limitation.** Rond blanc cerclé de rouge, accroché en haut à droite du compteur ; le chiffre du compteur passe au rouge au-dessus de la limite (deux km/h de tolérance). Les limitations viennent d'OpenStreetMap : `outils/limites.mjs` les récupère sur GitHub à la mise en ligne (une fois par mois, gardées en cache), les met dans `carte/limites.json` (une ligne par voie : limite, premier point, puis écarts au mètre) et publie un résumé dans `carte/limites-resume.json`. L'appli garde le fichier sur le téléphone et le reprend toutes les deux semaines. Règle : on ne devine rien. Pas d'étiquette dans OpenStreetMap, pas de panneau (seule la zone de rencontre vaut 20 d'office). La limite propre aux poids lourds passe devant quand elle est plus basse. `src/carte/limites.ts` est sans dépendance : le même code sert à l'appli, aux essais et au contrôle fait sur GitHub (chaque voie tirée doit rendre sa propre limite).
- **Bouton « Tout ».** Il montre déjà toute la tournée (enregistrée ou guidée) ; sans rien d'enregistré, il montre toute la carte, ce qu'a vu le conducteur à 0 m.

Pour loger cinq boutons : en route la colonne part du bas (au-dessus de la plaque de rue), les bandeaux « bac » et « marque » ne passent plus dessous, deux rangs sur petit téléphone debout, une colonne serrée téléphone couché. Contrôlé par `outils/essai-son-limite.mjs` et `tests/limites.test.ts`.

Jamais vu sur le terrain : la justesse des limitations d'OpenStreetMap autour de Grenoble. Au conducteur de dire si le panneau colle aux vrais panneaux.

### Le réseau des rues (nuit du 31/12 au 1/1)

« Vas-y, gère au mieux » : premier des chantiers proposés, celui qui débloque le plus. Jusqu'ici l'appli ne connaissait que le trajet enregistré ; elle connaît maintenant les rues.

**Les données.** `outils/routes.mjs` tourne sur GitHub à la mise en ligne (une fois par mois, en cache, sans bloquer si ça échoue) : il demande à OpenStreetMap toutes les voies roulables de la zone, en quatre rectangles, et `outils/routes-osm.mjs` en fait `carte/routes.json` : les voies coupées aux carrefours (nœuds, tronçons avec sens, vitesse, nom et forme), le seul réseau d'un seul tenant, le tout en écarts d'un mètre. Gardé : tout ce qu'un camion de collecte peut rouler, y compris rues piétonnes et voies privées (lentes, donc évitées s'il y a mieux). Écarté : allées de parking, entrées de garage, chemins de terre. Un résumé est publié dans `carte/routes-resume.json`.

**Le calcul** (`src/carte/routes.ts`, sans dépendance : le même code sert à l'appli, aux essais et au contrôle fait sur GitHub) : accrocher une position à la rue la plus proche (le sens de marche départage au carrefour), puis le chemin le plus rapide (A*), sens uniques respectés. Un demi-tour, sur place ou au carrefour suivant, coûte 45 secondes : un camion ne repart pas en arrière pour rien.

**Ce que l'appli en fait :**

- **les trous d'un enregistrement** (appli quittée un moment) sont bouchés le long des rues au lieu d'un trait droit, pour le guidage comme pour le dessin (`src/guidage/trous.ts`). L'enregistrement lui-même n'est pas touché. Un chemin trop long par rapport à la ligne droite, ou que le camion n'a pas eu le temps de faire, est refusé : le trait droit reste ;
- **avant le départ et hors de la tournée**, un chemin par les rues est tracé (pointillés bleu clair), guidé virage par virage à l'écran et à la voix, et refait si on ne le suit pas (`src/guidage/liaison.ts`). Sorti en route, on est ramené **là où la tournée a été quittée**, pas au point le plus proche : sur une tournée de collecte, rien ne doit être sauté. Sans réseau, ou sans chemin, la flèche-boussole d'avant reste.

Au passage : une annonce vocale de virage tout proche n'est plus dite deux fois.

Contrôlé par `tests/routes.test.ts`, `tests/trous.test.ts`, `tests/liaison.test.ts` (une ville en damier passée par la vraie fabrication) et `outils/essai-reseau.mjs` (la ville d'essai exportée façon OpenStreetMap, puis la vraie fabrication, puis le navigateur).

**Le vrai réseau, fabriqué sur GitHub le 1/1 :** 51 923 tronçons, 43 892 nœuds, 4 506 km de rues, fichier de 2,3 Mo lu en 0,1 s ; sur 198 chemins tirés au hasard autour du centre, 196 trouvés, détour moyen 1,58 fois la ligne droite, environ 6 000 nœuds visités par recherche. En ligne depuis la version du 1/1 à 01:44.

Pas encore fait avec le réseau : « Aller au vidage » (il faut d'abord savoir où il est : adresse jamais reçue, ou un lieu à poser sur la carte), le dépôt et le gaz, le chemin dans une rue ajoutée. Le retour « là où on s'est arrêté » après un vidage est déjà couvert : c'est le retour sur la tournée. Jamais vu sur le terrain : tout ce chantier.

### La tournée dans le désordre (1/1, 3 h 26)

« Si je fais la tournée en désordre, ça doit aussi s'adapter. » Jusqu'ici le guidage suivait un seul fil, du début à la fin de l'enregistrement. Il retient maintenant **ce qui est fait** (`src/guidage/couverture.ts`, et le moteur dans `src/guidage/guidage.ts`) :

- **le travail**, ce sont les morceaux du parcours où il y a des bacs (de 40 m avant à 10 m après chacun, recollés quand ils sont à moins de 60 m). Le reste n'est que du trajet : on le suit dans l'ordre, personne n'y retourne exprès. Sans bac marqué, tout le parcours compte ;
- **ce qui est roulé est fait.** Un décrochage du GPS (retrouvé moins de 400 m plus loin, en moins de deux minutes, sans s'être éloigné de plus de 80 m de la ligne) compte comme fait ; un vrai détour par une autre rue, non ;
- **on peut prendre la tournée n'importe où** : il suffit de rouler sur une de ses rues, dans son sens, sur un morceau pas encore fait, trois positions de suite. Vaut aussi pour commencer au milieu. Un morceau déjà fait ne se reprend pas ;
- **quand le parcours devant n'a plus rien à faire** (plus de travail, ou plus de 250 m déjà faits avant le prochain), l'appli envoie au morceau à faire le plus proche : pilule « Suite de la tournée », chemin par les rues ;
- **la tournée est terminée quand tout le travail est fait**, où que soit le camion. Dans l'ordre, rien ne change : on suit le parcours jusqu'au bout, retour au dépôt compris.

Les compteurs (bacs restants, distance, temps) se comptent alors sur ce qui est fait, plus sur l'endroit où l'on est. Contrôlé par `tests/desordre.test.ts` et la fin de `outils/essai-reseau.mjs` (tournée commencée par la dernière rue). Limite : le chemin vers la suite est calculé sans connaître les interdictions aux camions.

### Étapes 2 à 7 : pas commencées
