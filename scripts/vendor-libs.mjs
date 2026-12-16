// Copie les bibliothèques (installées par npm) dans vendor/, servi par l'app
// elle-même : plus aucun CDN, l'app et l'APK fonctionnent hors ligne.
// Met aussi à jour la liste de précache du service worker (sw.js).
//
//   npm install        → récupère les versions figées dans package.json
//   npm run vendor     → régénère vendor/ et la liste de précache
//   npm run vendor -- --check → échoue si vendor/ n'est pas à jour (CI)
//
// Pour changer de version : npm install -D --save-exact <lib>@<version>,
// puis npm run vendor, et committer vendor/.
import { cpSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync, statSync, existsSync, mkdtempSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const check = process.argv.includes('--check');
const out = check ? mkdtempSync(join(tmpdir(), 'zenith-vendor-')) : join(root, 'vendor');

const pkgVersion = name => JSON.parse(readFileSync(join(nm, name, 'package.json'), 'utf8')).version;

// [paquet npm, fichier source dans le paquet, nom dans vendor/]
const SCRIPTS = [
  ['idb',             'build/umd.js',                'idb.umd.js'],
  ['sortablejs',      'Sortable.min.js',             'sortable.min.js'],
  ['marked',          'marked.min.js',               'marked.min.js'],
  ['dompurify',       'dist/purify.min.js',          'purify.min.js'],
  ['chart.js',        'dist/chart.umd.js',           'chart.umd.min.js'],
  ['dayjs',           'dayjs.min.js',                'dayjs.min.js'],
  ['dayjs',           'locale/fr.js',                'dayjs-locale-fr.js'],
  ['dayjs',           'plugin/relativeTime.js',      'dayjs-relativeTime.js'],
  ['fuse.js',         'dist/fuse.min.js',            'fuse.min.js'],
  ['animejs',         'lib/anime.min.js',            'anime.min.js'],
  ['canvas-confetti', 'dist/confetti.browser.js',    'confetti.browser.js'],
];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const copy = (src, dest) => { mkdirSync(dirname(join(out, dest)), { recursive: true }); cpSync(join(nm, src), join(out, dest)); };
const versions = {};

for (const [pkg, file, dest] of SCRIPTS) {
  copy(join(pkg, file), dest);
  versions[pkg] = pkgVersion(pkg);
}

// ── Icônes Phosphor (police) : woff2 seulement (lu partout où l'app tourne) ────────────────
for (const [dir, font] of [['regular', 'Phosphor'], ['fill', 'Phosphor-Fill']]) {
  const src = join('@phosphor-icons/web/src', dir);
  let css = readFileSync(join(nm, src, 'style.css'), 'utf8');
  css = css.replace(/src:[^;]+;/, `src: url("./${font}.woff2") format("woff2");`);
  mkdirSync(join(out, 'phosphor', dir), { recursive: true });
  writeFileSync(join(out, 'phosphor', dir, 'style.css'), css);
  copy(join(src, `${font}.woff2`), join('phosphor', dir, `${font}.woff2`));
}
versions['@phosphor-icons/web'] = pkgVersion('@phosphor-icons/web');

// ── Polices Syne et DM Sans (latin + latin-ext) ───────────────────────
const LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
const faces = [];
for (const [subset, range] of [['latin-ext', LATIN_EXT], ['latin', LATIN]]) {
  for (const w of [400, 600, 700, 800]) {
    const f = `syne-${subset}-${w}-normal.woff2`;
    copy(join('@fontsource/syne/files', f), join('fonts', f));
    faces.push(`@font-face{font-family:'Syne';font-style:normal;font-display:swap;font-weight:${w};src:url(./${f}) format('woff2');unicode-range:${range}}`);
  }
  const f = `dm-sans-${subset}-opsz-normal.woff2`;
  copy(join('@fontsource-variable/dm-sans/files', f), join('fonts', f));
  faces.push(`@font-face{font-family:'DM Sans';font-style:normal;font-display:swap;font-weight:100 1000;src:url(./${f}) format('woff2-variations'),url(./${f}) format('woff2');unicode-range:${range}}`);
}
writeFileSync(join(out, 'fonts', 'fonts.css'), `/* Syne ${pkgVersion('@fontsource/syne')} et DM Sans ${pkgVersion('@fontsource-variable/dm-sans')} (Fontsource, licence OFL) — généré par scripts/vendor-libs.mjs */\n${faces.join('\n')}\n`);
versions['@fontsource/syne'] = pkgVersion('@fontsource/syne');
versions['@fontsource-variable/dm-sans'] = pkgVersion('@fontsource-variable/dm-sans');

writeFileSync(join(out, 'VERSIONS.json'), JSON.stringify(versions, null, 2) + '\n');

// ── Liste des fichiers → précache du service worker ───────────────────
const walk = d => readdirSync(d).flatMap(f => statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]);
const files = walk(out).map(f => '/vendor/' + relative(out, f).split('\\').join('/')).filter(f => !f.endsWith('VERSIONS.json')).sort();

const swPath = join(root, 'sw.js');
const sw = readFileSync(swPath, 'utf8');
const block = `// <vendor> — généré par scripts/vendor-libs.mjs, ne pas modifier à la main\n${files.map(f => `  '${f}',`).join('\n')}\n  // </vendor>`;
const newSw = sw.replace(/\/\/ <vendor>[\s\S]*?\/\/ <\/vendor>/, block);
if (!/\/\/ <vendor>/.test(sw)) { console.error('sw.js : marqueurs // <vendor> introuvables'); process.exit(1); }

if (check) {
  const committed = join(root, 'vendor');
  const diff = files.filter(f => {
    const a = join(out, f.slice('/vendor/'.length)), b = join(committed, f.slice('/vendor/'.length));
    return !existsSync(b) || !readFileSync(a).equals(readFileSync(b));
  });
  const extra = existsSync(committed) ? walk(committed).map(f => '/vendor/' + relative(committed, f).split('\\').join('/')).filter(f => !f.endsWith('VERSIONS.json') && !files.includes(f)) : [];
  rmSync(out, { recursive: true, force: true });
  if (diff.length || extra.length || newSw !== sw) {
    console.error('vendor/ ou sw.js pas à jour : lancez `npm run vendor` et committez.', { diff, extra, swOutdated: newSw !== sw });
    process.exit(1);
  }
  console.log(`vendor/ à jour (${files.length} fichiers)`);
} else {
  writeFileSync(swPath, newSw);
  console.log(`vendor/ : ${files.length} fichiers, précache sw.js mis à jour`);
}
