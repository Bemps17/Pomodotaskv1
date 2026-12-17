// Vérifie que l'app ne charge rien depuis un CDN : les bibliothèques, polices et icônes
// sont installées par npm et assemblées par Vite, les ambiances sont dans public/sounds/.
// Seuls les services Google (connexion, Drive, Agenda, Tasks) et le lien vers GitHub sont autorisés.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const walk = d => readdirSync(join(root, d)).flatMap(f => statSync(join(root, d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]);
const FILES = ['index.html', 'public/manifest.json', ...walk('src').filter(f => /\.(js|ts|css)$/.test(f))];
const ALLOWED = [
  /^accounts\.google\.com$/, /^(www|tasks)\.googleapis\.com$/,  // API Google
  /^api\.groq\.com$/,                                          // IA Groq (appel direct, clé de l'utilisateur)
  /^github\.com$/,                                              // lien « Nouveautés »
  /^www\.w3\.org$/,                                             // espaces de noms SVG
];
const bad = [];
for (const f of FILES) {
  readFileSync(join(root, f), 'utf8').split('\n').forEach((line, i) => {
    for (const [, host] of line.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
      if (!ALLOWED.some(re => re.test(host))) bad.push(`${f}:${i + 1} → ${host}`);
    }
  });
}
if (bad.length) {
  console.error("Ressources externes interdites (installer la bibliothèque avec npm et l'importer) :\n  " + bad.join('\n  '));
  process.exit(1);
}
console.log('Aucun CDN : toutes les ressources sont servies par l\'app');
