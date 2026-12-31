// Voix du guidage, derrière une interface. La voix est un plus : si elle manque,
// l'appli continue avec l'affichage seul.

export interface EtatVoix {
  disponible: boolean;
  nom: string | null;
  /** true si la voix marche sans réseau, null si le téléphone ne le dit pas. */
  horsLigne: boolean | null;
}

export interface ServiceVoix {
  etat(): Promise<EtatVoix>;
  /** Dit le texte. La promesse est rejetée si le téléphone refuse. */
  dire(texte: string): Promise<void>;
  /** Arrête net la phrase en cours. */
  taire(): void;
}

/**
 * La même voix, avec un interrupteur. Coupée, elle ne dit plus rien et ne signale pas de panne :
 * le guidage continue à l'écran, en silence.
 */
export class VoixCoupable implements ServiceVoix {
  private muette = false;

  constructor(private readonly voix: ServiceVoix) {}

  get coupee(): boolean {
    return this.muette;
  }

  /** Coupe ou remet le son. En coupant, la phrase en cours s'arrête. */
  couper(coupee: boolean): void {
    this.muette = coupee;
    if (coupee) this.voix.taire();
  }

  etat(): Promise<EtatVoix> {
    return this.voix.etat();
  }

  async dire(texte: string): Promise<void> {
    if (this.muette) return;
    return this.voix.dire(texte);
  }

  taire(): void {
    this.voix.taire();
  }
}

export class VoixNavigateur implements ServiceVoix {
  private voix: SpeechSynthesisVoice | null = null;

  private supporte(): boolean {
    return 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
  }

  private async chercherVoix(): Promise<SpeechSynthesisVoice | null> {
    if (!this.supporte()) return null;
    let liste = speechSynthesis.getVoices();
    if (liste.length === 0) {
      // Sur iPhone, la liste arrive un peu après le chargement.
      liste = await new Promise<SpeechSynthesisVoice[]>((resolve) => {
        const fin = () => resolve(speechSynthesis.getVoices());
        speechSynthesis.addEventListener('voiceschanged', fin, { once: true });
        setTimeout(fin, 1500);
      });
    }
    const francaises = liste.filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith('fr'));
    const note = (v: SpeechSynthesisVoice) =>
      (v.lang.toLowerCase().replace('_', '-') === 'fr-fr' ? 2 : 0) + (v.localService ? 1 : 0);
    francaises.sort((a, b) => note(b) - note(a));
    this.voix = francaises[0] ?? null;
    return this.voix;
  }

  async etat(): Promise<EtatVoix> {
    const v = await this.chercherVoix();
    if (!v) return { disponible: false, nom: null, horsLigne: null };
    return { disponible: true, nom: `${v.name} (${v.lang})`, horsLigne: v.localService };
  }

  taire(): void {
    if (this.supporte()) speechSynthesis.cancel();
  }

  async dire(texte: string): Promise<void> {
    const v = this.voix ?? (await this.chercherVoix());
    if (!v) throw new Error('Pas de voix française');
    return new Promise<void>((resolve, reject) => {
      const phrase = new SpeechSynthesisUtterance(texte);
      phrase.voice = v;
      phrase.lang = v.lang;
      phrase.rate = 1;
      // Si le téléphone ne répond pas, on n'attend pas indéfiniment.
      const garde = setTimeout(() => reject(new Error('La voix ne répond pas')), 15000);
      phrase.onend = () => {
        clearTimeout(garde);
        resolve();
      };
      phrase.onerror = (e) => {
        clearTimeout(garde);
        reject(new Error(e.error || 'Voix refusée'));
      };
      speechSynthesis.cancel();
      speechSynthesis.speak(phrase);
    });
  }
}
