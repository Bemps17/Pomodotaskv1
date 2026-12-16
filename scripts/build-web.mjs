// Copie les fichiers statiques de la PWA dans www/, le dossier que Capacitor
// embarque dans l'app Android. La PWA (Netlify) continue d'utiliser la racine.
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');
const files = readdirSync(root).filter(f =>
  /\.(html|js|css|json|png|svg|ico|webp)$/.test(f) &&
  !['package.json', 'package-lock.json', 'capacitor.config.json'].includes(f)
);

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const f of files) cpSync(join(root, f), join(out, f));
// Bibliothèques, polices et icônes locales (scripts/vendor-libs.mjs)
cpSync(join(root, 'vendor'), join(out, 'vendor'), { recursive: true });
// Ambiances enregistrées : embarquées dans l'APK, donc toujours disponibles
cpSync(join(root, 'sounds'), join(out, 'sounds'), { recursive: true });
console.log(`www/ : ${files.length} fichiers + vendor/ et sounds/ copiés`);
