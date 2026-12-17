// v4.0 : build Vite, service worker Workbox, bibliothèques et polices embarquées.
import { test, expect } from '@playwright/test';
import { goTab } from './helpers.mjs';

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && /Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text()); });
  return errors;
}

test('polices et icônes embarquées, graphiques chargés à la demande', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await page.waitForFunction(() => window.ZenithCore && document.querySelector('#todayBody'));
  // Chaque police se charge depuis l'app (aucune n'est absente ni bloquée par la CSP)
  const fonts = await page.evaluate(() => Promise.all(['16px Phosphor', '16px Phosphor-Fill', '800 16px Syne', '16px "DM Sans"']
    .map(async f => [f, (await document.fonts.load(f, 'a')).length])));
  for (const [f, n] of fonts) expect(n, f).toBeGreaterThan(0);

  await goTab(page, 'dashboard');
  await expect.poll(() => page.evaluate(() => {
    const c = document.getElementById('chartCategories');
    return c && c.width > 0 && !!c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(v => v !== 0);
  })).toBe(true);
  expect(errors).toEqual([]);
});

test('sans enregistrement, la synthèse prend le relais sans erreur', async ({ page }) => {
  const errors = watchErrors(page);
  await page.route('**/sounds/ambiences/**', r => r.abort());
  await page.goto('/');
  await page.locator('.nav-item[data-tab="pomodoro"]').click();
  await page.locator('.sound-btn[data-sound="forest"]').click();
  await expect(page.locator('#soundEngineTag')).toHaveText('SYNTHÈSE', { timeout: 10000 });
  await page.waitForTimeout(1500);   // laisse tourner les sons programmés de la synthèse
  expect(errors).toEqual([]);
});

test.describe('hors ligne', () => {
  test.use({ serviceWorkers: 'allow' });
  test("après une première visite, l'app démarre sans réseau", async ({ page, context }) => {
    await page.goto('/');
    await page.waitForFunction(async () => (await navigator.serviceWorker.ready).active?.state === 'activated');
    // Le précache Workbox contient l'app, ses scripts, styles et polices
    const cached = await page.evaluate(async () => {
      const urls = [];
      for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) urls.push(new URL(r.url).pathname);
      return urls;
    });
    expect(cached.some(u => u.startsWith('/index.html'))).toBe(true);
    expect(cached.filter(u => /^\/assets\/.*\.js$/.test(u)).length).toBeGreaterThan(0);
    expect(cached.some(u => /Phosphor.*\.woff2$/.test(u))).toBe(true);

    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => window.ZenithCore && document.querySelector('#todayBody .today-card'));
    await page.locator('.nav-item[data-tab="tasks"]').click();
    await page.locator('#quickAddInput').fill('Hors ligne');
    await page.locator('#quickAddInput').press('Enter');
    await expect(page.locator('#taskList')).toContainText('Hors ligne');
  });
});
