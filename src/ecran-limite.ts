// Le panneau de limitation, collé au compteur de vitesse : la vitesse maximale de la rue où roule le camion.
// Il ne s'affiche que quand la limite est connue ; dans le doute, pas de panneau.

import { type IndexLimites, SuiviLimite } from './carte/limites';
import { el } from './ui';

let index: IndexLimites | null = null;
const suivi = new SuiviLimite();
let affichee: number | null = null;

/** Donne à l'écran de quoi chercher les limitations (ou null s'il n'y en a pas sur ce téléphone). */
export function brancherLimites(i: IndexLimites | null): void {
  index = i;
}

function montrer(limite: number | null, kmh: number | null): void {
  affichee = limite;
  el.limite.hidden = limite === null;
  if (limite !== null) {
    el.limite.textContent = String(limite);
    el.limite.dataset.chiffres = String(String(limite).length);
    el.limite.setAttribute('aria-label', `Vitesse maximale : ${limite} kilomètres par heure`);
  }
  // Au-dessus de la limite (avec deux km/h de tolérance), le chiffre du compteur passe au rouge.
  el.vitesse.dataset.depasse = String(limite !== null && kmh !== null && kmh > limite + 2);
}

/** Met le panneau à jour d'après l'endroit où est le camion, son sens et sa vitesse. */
export function majLimite(p: { lat: number; lon: number; cap: number | null; vitesse: number | null }): void {
  const kmh = p.vitesse === null ? null : p.vitesse * 3.6;
  if (!index) {
    montrer(null, kmh);
    return;
  }
  // À l'arrêt, le GPS flotte de quelques mètres et n'a plus de sens de marche : on garde le panneau tel qu'il est.
  if (p.vitesse !== null && p.vitesse < 1 && affichee !== null) {
    montrer(affichee, kmh);
    return;
  }
  montrer(suivi.maj(index.chercher(p, p.cap)?.limite ?? null), kmh);
}

/** En quittant la route : plus de panneau, et rien de retenu pour la prochaine fois. */
export function oublierLimite(): void {
  suivi.oublier();
  montrer(null, null);
}
