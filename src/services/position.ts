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

export class PositionNavigateur implements ServicePosition {
  private suivi: number | null = null;

  disponible(): boolean {
    return 'geolocation' in navigator;
  }

  demarrer(surPosition: (p: Position) => void, surErreur: (e: ErreurPosition) => void): void {
    this.arreter();
    if (!this.disponible()) {
      surErreur('absent');
      return;
    }
    this.suivi = navigator.geolocation.watchPosition(
      (g) => {
        const c = g.coords;
        surPosition({
          lat: c.latitude,
          lon: c.longitude,
          precision: c.accuracy,
          cap: c.heading !== null && !Number.isNaN(c.heading) ? c.heading : null,
          vitesse: c.speed !== null && !Number.isNaN(c.speed) ? c.speed : null,
          horodatage: g.timestamp,
        });
      },
      (e) => {
        surErreur(e.code === e.PERMISSION_DENIED ? 'refuse' : e.code === e.TIMEOUT ? 'delai' : 'indisponible');
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  }

  arreter(): void {
    if (this.suivi !== null) {
      navigator.geolocation.clearWatch(this.suivi);
      this.suivi = null;
    }
  }
}
