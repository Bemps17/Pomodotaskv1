// Build de Zenith : Vite assemble src/ dans dist/, utilisé par Netlify (PWA) et Capacitor (APK).
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// Les feuilles des polices et icônes listent plusieurs formats (woff2, woff, ttf, svg) :
// on ne garde que le woff2, lu partout où l'app tourne (Chrome Android, navigateurs récents).
// Sinon Vite copierait aussi les autres formats, dont une police SVG de 3 Mo.
const woff2Only = {
  name: 'zenith-woff2-only',
  enforce: 'pre',
  transform(code, id) {
    if (!/node_modules\/(@phosphor-icons\/web|@fontsource)[^?]*\.css$/.test(id)) return null;
    // La version variable de DM Sans s'appelle « DM Sans Variable » : l'app la nomme « DM Sans »
    code = code.replace(/font-family: 'DM Sans Variable'/g, "font-family: 'DM Sans'");
    return code.replace(/src:([^;]+);/g, (all, list) => {
      const woff2 = list.split(/,(?![^(]*\))/).map(s => s.trim()).find(s => /\.woff2["')]/.test(s));
      return woff2 ? `src: ${woff2};` : all;
    });
  },
};

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { outDir: 'dist', target: 'es2022' },
  plugins: [
    woff2Only,
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      injectRegister: false,   // enregistré par src/platform/pwa.js (pas dans l'app Android)
      manifest: false,         // public/manifest.json est servi tel quel
      injectManifest: {
        // Tout l'app shell est précaché ; les ambiances (9 Mo) le sont à la première écoute
        globPatterns: ['index.html', 'assets/*', 'manifest.json', 'favicon.ico', 'icon-{96x96,192x192,512x512}.png'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
    }),
  ],
});
