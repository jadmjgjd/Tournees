import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

// Chemins relatifs partout : le site marche à la racine comme dans un sous-dossier (GitHub Pages).
export default defineConfig({
  base: './',
  // Le moment de la fabrication, affiché en bas de l'accueil : on sait ainsi quelle version tourne sur le téléphone.
  define: { __FABRIQUEE_LE__: JSON.stringify(new Date().toISOString()) },
  build: { target: 'es2022' },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icones/*.png', 'fonts/**/*.pbf', 'sprites/*'],
      manifest: {
        name: 'Tournées',
        short_name: 'Tournées',
        description: 'Guidage des tournées de collecte',
        lang: 'fr',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#0c1218',
        theme_color: '#0c1218',
        icons: [
          { src: 'icones/icone-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icones/icone-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icones/icone-512-masque.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Tout le code et les polices de la carte sont gardés sur le téléphone.
        // Le fichier de carte lui-même est rangé à part par l'appli (voir src/carte/archive.ts).
        globPatterns: ['**/*.{js,mjs,css,html,png,json,pbf,woff2,webmanifest}'],
        globIgnores: ['carte/**'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
