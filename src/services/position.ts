// Position GPS, derrière une interface : le navigateur aujourd'hui,
// un module natif demain si besoin, un simulateur pour les tests.

export interface Position {
  lat: number;
  lon: number;
  /** Précision en mètres. */
  precision: number;
  /** Cap en degrés, ou null à l'arrêt. */
  cap: number | null;
  /** Vitesse en m/s, ou null si inconnue. */
  vitesse: number | null;
  horodatage: number;
}

export type ErreurPosition = 'refuse' | 'indisponible' | 'delai' | 'absent';

export interface ServicePosition {
  disponible(): boolean;
  demarrer(surPosition: (p: Position) => void, surErreur: (e: ErreurPosition) => void): void;
  arreter(): void;
}

/** Sans position depuis ce délai, le suivi est relancé : il arrive qu'il reste muet sans rien signaler. */
export const SILENCE_MAX_MS = 15000;

/** Ce que le service attend du navigateur. Les tests en donnent une copie qu'ils pilotent. */
export interface Milieu {
  geolocalisation: Pick<Geolocation, 'watchPosition' | 'clearWatch'> | null;
  visible(): boolean;
  /** Prévient quand l'appli revient à l'écran ou le quitte. */
  surVisibilite(rappel: () => void): void;
}

const milieuNavigateur = (): Milieu => ({
  geolocalisation: 'geolocation' in navigator ? navigator.geolocation : null,
  visible: () => document.visibilityState === 'visible',
  surVisibilite: (rappel) => document.addEventListener('visibilitychange', rappel),
});

export class PositionNavigateur implements ServicePosition {
  private suivi: number | null = null;
  private rappels: { surPosition: (p: Position) => void; surErreur: (e: ErreurPosition) => void } | null = null;
  private derniere = 0;
  private veille: ReturnType<typeof setInterval> | null = null;
  /** Combien de fois le suivi a dû être relancé (retour à l'écran ou silence). */
  relances = 0;

  constructor(private readonly milieu: Milieu = milieuNavigateur()) {
    // Sur iPhone, le suivi peut rester muet quand l'appli revient à l'écran : on le relance à chaque retour.
    milieu.surVisibilite(() => {
      if (this.rappels && milieu.visible()) this.relancer();
    });
  }

  disponible(): boolean {
    return this.milieu.geolocalisation !== null;
  }

  demarrer(surPosition: (p: Position) => void, surErreur: (e: ErreurPosition) => void): void {
    this.arreter();
    if (!this.disponible()) {
      surErreur('absent');
      return;
    }
    this.rappels = { surPosition, surErreur };
    this.relances = 0;
    this.brancher();
    // Tant que l'appli est à l'écran, un GPS muet trop longtemps est relancé. En arrière-plan, le silence est normal.
    this.veille = setInterval(() => {
      if (this.milieu.visible() && Date.now() - this.derniere > SILENCE_MAX_MS) this.relancer();
    }, 5000);
  }

  private relancer(): void {
    this.relances += 1;
    this.brancher();
  }

  private brancher(): void {
    const geo = this.milieu.geolocalisation;
    const rappels = this.rappels;
    if (!geo || !rappels) return;
    if (this.suivi !== null) geo.clearWatch(this.suivi);
    this.derniere = Date.now();
    this.suivi = geo.watchPosition(
      (g) => {
        const c = g.coords;
        this.derniere = Date.now();
        rappels.surPosition({
          lat: c.latitude,
          lon: c.longitude,
          precision: c.accuracy,
          cap: c.heading !== null && !Number.isNaN(c.heading) ? c.heading : null,
          vitesse: c.speed !== null && !Number.isNaN(c.speed) ? c.speed : null,
          horodatage: g.timestamp,
        });
      },
      (e) => {
        rappels.surErreur(e.code === e.PERMISSION_DENIED ? 'refuse' : e.code === e.TIMEOUT ? 'delai' : 'indisponible');
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  }

  arreter(): void {
    if (this.veille !== null) clearInterval(this.veille);
    this.veille = null;
    this.rappels = null;
    if (this.suivi !== null) {
      this.milieu.geolocalisation?.clearWatch(this.suivi);
      this.suivi = null;
    }
  }
}
