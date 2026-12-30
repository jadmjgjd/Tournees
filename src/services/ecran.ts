// Garde l'écran allumé pendant une tournée.

export interface ServiceEcran {
  supporte(): boolean;
  actif(): boolean;
  /** Demande à garder l'écran allumé. Renvoie false si le téléphone refuse. */
  garderAllume(): Promise<boolean>;
  relacher(): Promise<void>;
  /** Appelé chaque fois que le téléphone reprend la main sur l'écran. */
  surPerte(rappel: () => void): void;
}

export class EcranNavigateur implements ServiceEcran {
  private verrou: WakeLockSentinel | null = null;
  private voulu = false;
  private rappel: (() => void) | null = null;

  constructor() {
    // Le téléphone libère le verrou quand l'appli passe en arrière-plan :
    // on le redemande dès qu'elle revient.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.voulu && !this.verrou) {
        void this.garderAllume();
      }
    });
  }

  supporte(): boolean {
    return 'wakeLock' in navigator;
  }

  actif(): boolean {
    return this.verrou !== null && !this.verrou.released;
  }

  async garderAllume(): Promise<boolean> {
    this.voulu = true;
    if (!this.supporte()) return false;
    if (this.actif()) return true;
    try {
      const verrou = await navigator.wakeLock.request('screen');
      this.verrou = verrou;
      verrou.addEventListener('release', () => {
        if (this.verrou === verrou) this.verrou = null;
        if (this.voulu) this.rappel?.();
      });
      return true;
    } catch {
      this.verrou = null;
      return false;
    }
  }

  async relacher(): Promise<void> {
    this.voulu = false;
    const verrou = this.verrou;
    this.verrou = null;
    try {
      await verrou?.release();
    } catch {
      // déjà libéré
    }
  }

  surPerte(rappel: () => void): void {
    this.rappel = rappel;
  }
}
