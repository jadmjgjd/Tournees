// L'écran de guidage : refaire une tournée enregistrée, avec en haut la prochaine consigne
// (flèche, distance, rue à prendre) et celle d'après.

import type { Carte } from './carte/carte';
import type { Reseau } from './carte/routes';
import { SuiviRue } from './carte/rue';
import { Guidage, type EtatGuidage } from './guidage/guidage';
import { SuiviLiaison, type Liaison } from './guidage/liaison';
import { nettoyer } from './trace/nettoyage';
import { boucherTrous } from './guidage/trous';
import { construireParcours, distanceAnnoncee, phraseManoeuvre, positionA, type Manoeuvre, type Parcours } from './guidage/parcours';
import { PositionRejouee } from './guidage/rejeu';
import { SuiviTemps, dureeHabituelle, retardLisible, tempsLisible, type Temps } from './guidage/temps';
import type { ServiceEcran } from './services/ecran';
import type { Position, ServicePosition } from './services/position';
import type { ServiceVoix } from './services/voix';
import { dureesConnues, type FicheTrace, type JournalTraces } from './trace/journal';
import { valableLeJour } from './trace/jours';
import { ruesAjoutees } from './trace/rattachement';
import { capVers, distance, distanceLisible, precisionLisible, tropFloue } from './trace/trace';
import { majLimite, oublierLimite } from './ecran-limite';
import { demander, dire, el, fleche, heure, majInstruments, majPlaque, majVitesse } from './ui';

/** La voix annonce un virage à ces distances (m), une fois chacune. */
const ANNONCES = [200, 40];
/** Un essai sans rouler dure environ trois minutes, quelle que soit la longueur de la tournée. */
const DUREE_ESSAI_S = 180;

export interface Dependances {
  carte: () => Carte | null;
  /** Le réseau des rues, quand le téléphone l'a : il bouche les trous de l'enregistrement et ramène sur la tournée. */
  reseau: () => Reseau | null;
  voix: ServiceVoix;
  ecran: ServiceEcran;
  journal: JournalTraces;
  position: ServicePosition;
  /** Appelé quand on quitte le guidage, pour que l'accueil se remette en place. */
  surFin: () => void | Promise<void>;
}

interface GuidageActif {
  parcours: Parcours;
  ligne: [number, number][];
  guidage: Guidage;
  source: ServicePosition;
  essai: boolean;
  derniere: Position | null;
  etat: EtatGuidage | null;
  /** Pour chaque virage (repéré par sa distance), les annonces déjà dites. */
  dites: Map<number, Set<number>>;
  /** Les endroits marqués déjà annoncés à la voix. */
  marquesDites: Set<string>;
  virageMontre: string | null;
  /** Le chemin par les rues vers la tournée, quand le camion n'est pas dessus. */
  suiviLiaison: SuiviLiaison;
  /** La liaison dessinée sur la carte, et les annonces déjà dites pour ses virages. */
  liaisonMontree: Liaison | null;
  ditesLiaison: Map<number, Set<number>>;
  /** Vrai tant que le GPS donne des positions trop floues pour s'y fier. */
  flou: boolean;
  /** Le temps passé, le temps qui reste et le retard sur l'habitude. */
  temps: SuiviTemps;
  /** Les rues ajoutées à la main qu'on fait aujourd'hui : en y allant, on sort du parcours, et c'est voulu. */
  ruesAFaire: { lat: number; lon: number }[];
  fiche: FicheTrace;
  dep: Dependances;
}

/** Les chiffres du bas pendant le guidage : le temps d'abord, puis les bacs et la distance. */
function chiffresGuidage(a: Pick<GuidageActif, 'parcours'>, temps: Temps, reste: number, bacs: number, arrets: number): void {
  majInstruments([
    ['Passé', tempsLisible(temps.passeS)],
    ['Reste', tempsLisible(temps.resteS)],
    ['Fin vers', heure(Date.now() + temps.resteS * 1000)],
    retardLisible(temps.retardS),
    // Quand la tournée a des bacs marqués, ce sont eux qu'on compte : un arrêt peut n'être qu'un feu rouge.
    a.parcours.bacs.length > 0 ? ['Bacs', String(bacs)] : ['Arrêts', String(arrets)],
    ['Distance', distanceLisible(reste)],
  ]);
}

let actif: GuidageActif | null = null;
const suiviRue = new SuiviRue();

export const guidageEnCours = () => actif !== null;

/** Les quelques mètres de parcours autour d'un virage, pour y poser la flèche blanche. */
function ligneDuVirage(p: Parcours, m: Manoeuvre): [number, number][] {
  const points: [number, number][] = [];
  for (let d = m.d - 22; d <= m.d + 20; d += 3) {
    const q = positionA(p.points, d);
    points.push([q.lon, q.lat]);
  }
  return points;
}

function afficherConsigne(a: GuidageActif, e: EtatGuidage): void {
  const c = el.consigne;
  c.hidden = false;
  el.consigneFleche.style.transform = '';
  el.consigneSuite.hidden = true;
  el.consigneLiaison.hidden = true;

  if (e.termine) {
    c.dataset.etat = 'fini';
    el.consigneFleche.innerHTML = fleche('fini');
    el.consigneDistance.textContent = 'Tournée terminée';
    el.consigneRue.textContent = a.parcours.bacs.length > 0 ? 'Tous les bacs sont faits.' : 'Tout le parcours est fait.';
    return;
  }
  // Pas dans la suite normale de la tournée : pas encore partie, sortie du parcours, ou ce morceau-ci est déjà fait
  // et la suite du travail est ailleurs (tournée faite dans le désordre).
  const horsFil = e.avantDepart || e.horsParcours || e.ailleurs;
  const versLaSuite = !e.avantDepart && e.suite !== null;
  const liaison = horsFil ? a.suiviLiaison.liaison : null;
  // Sorti du parcours tout près d'une rue ajoutée à la main : c'est qu'on est en train de la faire.
  const ici = a.derniere;
  const dansRueAjoutee = e.horsParcours && ici !== null && a.ruesAFaire.some((r) => distance(r, ici) < 400);
  if (liaison) {
    // Le réseau des rues sait comment rejoindre la tournée : on guide vers elle, virage par virage.
    const l = liaison.etat;
    c.dataset.etat = 'liaison';
    el.consigneLiaison.hidden = false;
    el.consigneLiaison.textContent = `${liaison.versDepart ? 'Départ de la tournée' : versLaSuite ? 'Suite de la tournée' : dansRueAjoutee ? 'Rue ajoutée, puis retour sur la tournée' : 'Retour sur la tournée'} : ${distanceLisible(l.reste)}`;
    if (!l.prochaine) {
      el.consigneFleche.innerHTML = fleche('droit');
      el.consigneDistance.textContent = distanceAnnoncee(l.reste);
      el.consigneRue.textContent = liaison.versDepart ? "Tout droit jusqu'au départ" : versLaSuite ? "Tout droit jusqu'à la suite" : "Tout droit jusqu'à la tournée";
      return;
    }
    const m = l.prochaine.manoeuvre;
    el.consigneFleche.innerHTML = fleche(m.type);
    el.consigneDistance.textContent = distanceAnnoncee(l.prochaine.distance);
    el.consigneRue.textContent = m.type === 'demi-tour' ? 'Demi-tour' : (m.rue ?? (m.type.includes('gauche') ? 'À gauche' : 'À droite'));
    return;
  }
  if (horsFil) {
    // Sans chemin par les rues : une flèche qui tourne comme une boussole, vers l'endroit où aller.
    const cap = a.derniere?.cap ?? 0;
    const but = versLaSuite && e.suite && ici ? { cap: capVers(ici, e.suite), distance: distance(ici, e.suite) } : e.retour;
    c.dataset.etat = e.avantDepart ? 'depart' : 'hors';
    el.consigneFleche.innerHTML = fleche('droit');
    el.consigneFleche.style.transform = `rotate(${Math.round(but ? but.cap - cap : 0)}deg)`;
    el.consigneDistance.textContent = but ? distanceLisible(but.distance) : '';
    el.consigneRue.textContent = e.avantDepart ? 'Va au départ de la tournée' : versLaSuite ? 'Ce morceau est fait : va à la suite' : dansRueAjoutee ? 'Rue ajoutée : fais-la, puis reviens' : 'Reviens sur le parcours';
    return;
  }
  c.dataset.etat = 'virage';
  if (!e.prochaine) {
    el.consigneFleche.innerHTML = fleche('droit');
    el.consigneDistance.textContent = distanceAnnoncee(e.reste);
    el.consigneRue.textContent = "Tout droit jusqu'à la fin";
    return;
  }
  const m = e.prochaine.manoeuvre;
  el.consigneFleche.innerHTML = fleche(m.type);
  el.consigneDistance.textContent = distanceAnnoncee(e.prochaine.distance);
  el.consigneRue.textContent = m.type === 'demi-tour' ? 'Demi-tour' : (m.rue ?? (m.type.includes('gauche') ? 'À gauche' : 'À droite'));
  if (e.suivante) {
    el.consigneSuite.hidden = false;
    el.consigneSuiteFleche.innerHTML = fleche(e.suivante.manoeuvre.type);
    el.consigneSuiteRue.textContent = e.suivante.manoeuvre.type === 'demi-tour' ? 'demi-tour' : (e.suivante.manoeuvre.rue ?? '');
  }
}

function annoncer(a: GuidageActif, e: EtatGuidage): void {
  if (a.essai) return;
  // Hors de la tournée, ce sont les virages de la liaison qu'on annonce ; dessus, ceux de la tournée.
  const horsTournee = e.horsParcours || e.avantDepart || e.ailleurs;
  const liaison = horsTournee ? a.suiviLiaison.liaison : null;
  const prochaine = liaison ? liaison.etat.prochaine : horsTournee ? null : e.prochaine;
  if (!prochaine) return;
  const registre = liaison ? a.ditesLiaison : a.dites;
  const m = prochaine.manoeuvre;
  const dites = registre.get(m.d) ?? new Set<number>();
  registre.set(m.d, dites);
  for (const seuil of ANNONCES) {
    if (dites.has(seuil) || prochaine.distance > seuil) continue;
    // Les annonces plus lointaines ne sont plus utiles une fois celle-ci dite. Et si le virage est déjà tout près
    // (il vient d'apparaître, juste après un autre), celle-ci est la seule : on ne la répète pas dix mètres plus loin.
    for (const s of ANNONCES) if (s >= seuil || prochaine.distance <= 60) dites.add(s);
    const phrase = phraseManoeuvre(m.type, m.rue);
    const texte = seuil > 60 && prochaine.distance > 60 ? `Dans ${Math.round(prochaine.distance / 50) * 50} mètres, ${phrase}.` : `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}.`;
    void a.dep.voix.dire(texte).catch(() => undefined);
    break;
  }
}

function surPosition(p: Position): void {
  const a = actif;
  if (!a) return;
  // Une position trop floue (au retour dans l'appli, par exemple) ferait croire qu'on a quitté le parcours :
  // on l'ignore, le camion et la consigne restent où ils étaient.
  if (tropFloue(p)) {
    if (!a.flou) dire(`GPS imprécis (${precisionLisible(p.precision)}) : j'attends une meilleure position.`);
    a.flou = true;
    return;
  }
  a.flou = false;
  a.derniere = p;
  const e = a.guidage.maj(p, p.horodatage);
  const etaitTermine = a.etat?.termine ?? false;
  a.etat = e;
  const carte = a.dep.carte();
  majVitesse(p.vitesse);
  majLimite(p);
  // Pas sur la tournée (pas encore partie, ou quittée) : le réseau des rues trace le chemin pour la rejoindre.
  const reseau = a.dep.reseau();
  // Où aller : avant le départ, au début de la tournée ; sorti en route, là où on l'a quittée, pour ne rien sauter ;
  // et si ce morceau-ci est fini alors qu'il reste du travail ailleurs (tournée dans le désordre), au morceau à faire
  // le plus proche.
  const horsFil = e.avantDepart || e.horsParcours || e.ailleurs;
  const cible = e.termine ? null : e.avantDepart ? (e.retour?.point ?? null) : e.horsParcours || e.ailleurs ? (e.suite ?? e.reprise ?? e.retour?.point ?? null) : null;
  if (e.termine || (!e.retour && !e.ailleurs)) a.suiviLiaison.oublier();
  else if (reseau && cible) a.suiviLiaison.maj(reseau, p, cible, e.avantDepart, p.horodatage);
  const liaison = horsFil ? a.suiviLiaison.liaison : null;
  if (liaison !== a.liaisonMontree) {
    a.liaisonMontree = liaison;
    a.ditesLiaison = new Map();
    carte?.montrerLiaison(liaison ? liaison.ligne : null);
    // Lisible de l'extérieur, pour les essais automatiques : combien de chemins ont été calculés.
    document.body.dataset.liaisons = String(a.suiviLiaison.calculs);
  }
  if (carte) {
    // Tant que le camion suit le parcours, la flèche est posée sur la ligne et tournée dans son sens :
    // les quelques mètres d'erreur du GPS ne la font pas flotter à côté de la rue.
    let affichee = p;
    if (!e.avantDepart && !e.horsParcours && !e.termine && e.ecart <= 25) {
      const ici = positionA(a.parcours.points, e.d);
      const devant = positionA(a.parcours.points, e.d + 6);
      affichee = { ...p, lat: ici.lat, lon: ici.lon, cap: devant.d > ici.d ? capVers(ici, devant) : p.cap };
    }
    carte.montrerPosition(affichee, a.parcours.longueur > 0 ? e.d / a.parcours.longueur : 0);
    // La flèche blanche du prochain virage : celui de la liaison quand on rejoint la tournée, sinon celui de la tournée.
    const virageLiaison = liaison?.etat.prochaine?.manoeuvre ?? null;
    const virageTournee = e.prochaine && !horsFil ? e.prochaine.manoeuvre : null;
    const cle = liaison ? (virageLiaison ? `liaison ${a.suiviLiaison.calculs} ${virageLiaison.d}` : null) : virageTournee ? `tournee ${virageTournee.d}` : null;
    if (cle !== a.virageMontre) {
      a.virageMontre = cle;
      carte.montrerVirage(liaison && virageLiaison ? ligneDuVirage(liaison.parcours, virageLiaison) : virageTournee ? ligneDuVirage(a.parcours, virageTournee) : null);
    }
    majPlaque(carte, suiviRue);
  }
  afficherConsigne(a, e);
  annoncer(a, e);
  // Le prochain point de collecte : à l'écran seulement, du côté où sont les bacs. Pas de voix, il y en a des centaines.
  el.consigneBac.hidden = e.bac === null;
  if (e.bac) {
    const ou = e.bac.cote === 'deux' ? 'Bacs des deux côtés' : e.bac.cote === null ? 'Bac' : `Bac à ${e.bac.cote}`;
    // Sous 15 m, distanceAnnoncee répond « Maintenant » : ici on dit « ici ».
    el.consigneBac.textContent = e.bac.distance >= 15 ? `${ou} dans ${distanceAnnoncee(e.bac.distance)}` : `${ou}, ici`;
    el.consigneBac.dataset.cote = e.bac.cote ?? '';
  }
  // Un endroit marqué à la main approche : on le rappelle sous la consigne, et une fois à la voix.
  el.consigneMarque.hidden = e.marque === null;
  if (e.marque) {
    el.consigneMarque.textContent = e.marque.distance >= 15 ? `${e.marque.texte} dans ${distanceAnnoncee(e.marque.distance)}` : e.marque.texte;
    const cle = `${e.marque.texte}@${Math.round(e.marque.d)}`;
    if (!a.essai && !a.marquesDites.has(cle)) {
      a.marquesDites.add(cle);
      void a.dep.voix.dire(`Attention : ${e.marque.texte}.`).catch(() => undefined);
    }
  }
  // Le temps se compte sur ce qui est fait, pas sur l'endroit où l'on est : dans le désordre, ce n'est pas pareil.
  chiffresGuidage(a, a.temps.maj(p.horodatage, { d: e.avance, avantDepart: e.avantDepart, termine: e.termine }), e.reste, e.bacsRestants, e.arretsRestants);
  if (e.termine && !etaitTermine) {
    // La tournée a été refaite en entier : cette fois-ci comptera dans sa durée habituelle.
    const passage = a.temps.passage();
    if (passage) void a.dep.journal.ajouterPassage(a.fiche, passage).catch(() => undefined);
  }
  if (e.termine && !etaitTermine) {
    a.source.arreter();
    el.bEssai.textContent = 'Fermer';
    el.bEssai.classList.replace('arret', 'principal');
    if (!a.essai) void a.dep.voix.dire('Tournée terminée.').catch(() => undefined);
  }
}

/** Lance le guidage sur une trace enregistrée. `essai` : sans rouler, la trace est rejouée en accéléré. */
export async function lancerGuidage(fiche: FicheTrace, essai: boolean, dep: Dependances): Promise<boolean> {
  if (actif) return false;
  const points = await dep.journal.points(fiche);
  // Une rue qu'on ne fait que le lundi n'est rappelée que le lundi.
  const marquesDuJour = (fiche.marques ?? []).filter((m) => valableLeJour(m, Date.now()));
  const parcours = construireParcours(points, fiche.arrets, fiche.rues ?? [], marquesDuJour, dep.reseau());
  if (parcours.points.length < 2 || parcours.longueur < 50) {
    dire('Cette trace est trop courte pour être refaite.');
    return false;
  }
  const duree = Math.max(1, parcours.dureeS);
  const acceleration = essai ? Math.max(4, duree / DUREE_ESSAI_S) : 1;
  // L'essai sans rouler rejoue l'enregistrement ; quand des trous ont été bouchés, il rejoue aussi les bouts rajoutés,
  // sinon le camion sauterait par-dessus.
  const rejouee = essai && parcours.trousBouches > 0 ? boucherTrous(nettoyer(points, fiche.arrets), [], dep.reseau()).trace : points;
  const source = essai ? new PositionRejouee(rejouee, acceleration) : dep.position;
  // L'allure de référence : celle de l'enregistrement, ramenée à la durée habituelle de la tournée.
  const temps = new SuiviTemps(parcours, dureeHabituelle(dureesConnues(fiche)).moyenneS, acceleration);
  actif = {
    parcours,
    ligne: parcours.points.map((p) => [p.lon, p.lat] as [number, number]),
    guidage: new Guidage(parcours),
    source,
    essai,
    derniere: null,
    etat: null,
    dites: new Map(),
    marquesDites: new Set(),
    virageMontre: null,
    suiviLiaison: new SuiviLiaison(),
    liaisonMontree: null,
    ditesLiaison: new Map(),
    flou: false,
    temps,
    ruesAFaire: marquesDuJour.filter((m) => m.type === 'rue-a-ajouter').map((m) => ({ lat: m.lat, lon: m.lon })),
    fiche,
    dep,
  };

  document.body.classList.add('en-route', 'guidage');
  dire(essai ? 'Essai sans rouler : la tournée est rejouée en accéléré.' : '');
  el.rapport.hidden = true;
  el.ficheArret.hidden = true;
  el.rue.hidden = true;
  el.vitesse.hidden = false;
  majVitesse(null);
  oublierLimite();
  el.bEssai.textContent = essai ? "Arrêter l'essai" : 'Quitter le guidage';
  el.bEssai.classList.replace('principal', 'arret');
  el.consigne.hidden = false;
  el.consigne.dataset.etat = 'depart';
  el.consigneFleche.innerHTML = fleche('droit');
  el.consigneFleche.style.transform = '';
  el.consigneDistance.textContent = '';
  el.consigneRue.textContent = 'Recherche de la position…';
  el.consigneSuite.hidden = true;
  el.consigneLiaison.hidden = true;
  // Lisible de l'extérieur, pour les essais automatiques : trous de l'enregistrement bouchés et restés.
  document.body.dataset.trous = `${parcours.trousBouches}/${parcours.trousRestes}`;
  chiffresGuidage(actif, temps.maj(Date.now(), { d: 0, avantDepart: true, termine: false }), parcours.longueur, parcours.bacs.length, parcours.arrets.length);

  const carte = dep.carte();
  if (carte) {
    carte.montrerParcours(actif.ligne, 0);
    carte.montrerTrace([], parcours.arrets);
    carte.montrerMarques(parcours.marques);
    carte.montrerBacs(parcours.bacs.flatMap((b) => b.places));
    carte.montrerRuesAjoutees(ruesAjoutees(marquesDuJour));
    carte.recentrer();
  }
  if (!essai) void dep.ecran.garderAllume();
  source.demarrer(surPosition, () => {
    el.consigneRue.textContent = 'Position introuvable pour le moment.';
  });
  return true;
}

/** Quitte le guidage. Demande confirmation tant que la tournée n'est pas finie. */
export async function quitterGuidage(): Promise<void> {
  const a = actif;
  if (!a) return;
  if (!a.etat?.termine && !a.essai && !(await demander('Quitter le guidage ?', 'La tournée ne sera pas marquée comme faite.', 'Oui, quitter'))) return;
  a.source.arreter();
  actif = null;
  if (!a.essai) await a.dep.ecran.relacher();
  const carte = a.dep.carte();
  carte?.montrerParcours(null);
  carte?.montrerVirage(null);
  carte?.montrerLiaison(null);
  carte?.cacherCamion();
  document.body.classList.remove('en-route', 'guidage');
  el.consigne.hidden = true;
  el.consigneLiaison.hidden = true;
  el.consigneMarque.hidden = true;
  el.consigneBac.hidden = true;
  el.rue.hidden = true;
  el.vitesse.hidden = true;
  oublierLimite();
  el.bRecentrer.hidden = true;
  el.instruments.hidden = true;
  el.bEssai.textContent = 'Enregistrer une tournée';
  el.bEssai.classList.remove('arret');
  el.bEssai.classList.add('principal');
  dire('');
  await a.dep.surFin();
}
