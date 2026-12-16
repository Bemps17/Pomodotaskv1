#!/usr/bin/env node
// Monte la version de Zenith partout où elle apparaît, et date la section « Non publié » du CHANGELOG.
//
//   npm run version -- 3.2.0    → met à jour package.json, app.js, sw.js et CHANGELOG.md
//   npm run version -- --check  → vérifie que les fichiers annoncent tous la même version (utilisé par la CI)
//
// Le tag Git vX.Y.Z et la release GitHub sont créés automatiquement par
// .github/workflows/release.yml quand la nouvelle version arrive sur main.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = name => join(root, name);
const read = name => readFileSync(file(name), 'utf8');

const SOURCES = {
  'package.json': { re: /"version":\s*"([^"]+)"/, fmt: v => `"version": "${v}"` },
  'app.js': { re: /const APP_VERSION = '([^']+)';/, fmt: v => `const APP_VERSION = '${v}';` },
  'sw.js': { re: /const CACHE_NAME\s+= 'zenith-([^']+)';/, fmt: v => `const CACHE_NAME  = 'zenith-${v}';` },
};

function currentVersions() {
  return Object.fromEntries(Object.entries(SOURCES).map(([name, { re }]) => {
    const m = read(name).match(re);
    if (!m) throw new Error(`Version introuvable dans ${name}`);
    return [name, m[1]];
  }));
}

const arg = process.argv[2];

if (arg === '--check') {
  const versions = currentVersions();
  const distinct = [...new Set(Object.values(versions))];
  const changelog = read('CHANGELOG.md');
  const problems = [];
  if (distinct.length > 1) problems.push('Versions différentes : ' + JSON.stringify(versions));
  if (!changelog.includes(`## [${distinct[0]}]`)) problems.push(`CHANGELOG.md n'a pas de section ## [${distinct[0]}]`);
  if (problems.length) { console.error('✗ ' + problems.join('\n✗ ')); process.exit(1); }
  console.log(`✓ Version ${distinct[0]} cohérente (package.json, app.js, sw.js, CHANGELOG.md)`);
  process.exit(0);
}

if (!/^\d+\.\d+\.\d+$/.test(arg || '')) {
  console.error('Usage : npm run version -- X.Y.Z   (ou --check)');
  process.exit(1);
}

const prev = currentVersions()['package.json'];
for (const [name, { re, fmt }] of Object.entries(SOURCES)) {
  writeFileSync(file(name), read(name).replace(re, fmt(arg)));
}

const today = new Date().toISOString().slice(0, 10);
let changelog = read('CHANGELOG.md');
if (changelog.includes('## [Non publié]')) {
  changelog = changelog.replace('## [Non publié]', `## [Non publié]\n\n## [${arg}] - ${today}`);
  changelog = changelog.replace(
    /\[Non publié\]: (.+)\/compare\/v[^.]+\.[^.]+\.[^.]+\.\.\.HEAD/,
    `[Non publié]: $1/compare/v${arg}...HEAD\n[${arg}]: $1/compare/v${prev}...v${arg}`
  );
  writeFileSync(file('CHANGELOG.md'), changelog);
}
console.log(`Version ${prev} → ${arg}. Relis CHANGELOG.md, puis commit et PR.`);
