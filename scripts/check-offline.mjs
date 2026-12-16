// Vérifie que l'app ne charge plus rien depuis un CDN : toutes les
// bibliothèques, polices et icônes doivent venir de vendor/.
// Seuls les services Google (connexion, Drive, Agenda, Tasks), le lien vers
// GitHub et les enregistrements de la banque de sons sont autorisés.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['index.html', 'core.js', 'app.js', 'sounds.js', 'sw.js', 'style.css', 'manifest.json'];
const ALLOWED = [
  /^accounts\.google\.com$/, /^(www|tasks)\.googleapis\.com$/,  // API Google
  /^github\.com$/,                                              // lien « Nouveautés »
  /^cdn\.freesound\.org$/,                                      // enregistrements d'ambiance (repli : synthèse)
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
  console.error('Ressources externes interdites (utiliser vendor/, voir scripts/vendor-libs.mjs) :\n  ' + bad.join('\n  '));
  process.exit(1);
}
console.log('Aucun CDN : toutes les ressources sont servies par l\'app');
