/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** Le moment où cette version de l'appli a été fabriquée (date ISO). */
declare const __FABRIQUEE_LE__: string;

interface ImportMetaEnv {
  readonly VITE_CARTE_URL?: string;
}
