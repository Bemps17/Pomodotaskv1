// Petit serveur statique du build (dist/) pour les tests de bout en bout (Playwright).
// Il applique la même CSP que Netlify (lue dans netlify.toml) : un test qui passe ici
// prouve que la politique de sécurité ne casse pas l'app.
//   npm run build && node scripts/serve.mjs [port]   (en développement : npm run dev)
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join, dirname, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(repo, 'dist');
const port = Number(process.argv[2] || process.env.PORT || 4173);
const csp = readFileSync(join(repo, 'netlify.toml'), 'utf8').match(/Content-Security-Policy\s*=\s*"([^"]+)"/)?.[1];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.webp': 'image/webp', '.mp3': 'audio/mpeg'
};

createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = join(root, path === '/' ? 'index.html' : path);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    const body = await readFile(file);
    const headers = { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' };
    if (csp) headers['Content-Security-Policy'] = csp;
    res.writeHead(200, headers).end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, () => console.log(`Zenith sur http://localhost:${port}${csp ? ' (CSP active)' : ''}`));
