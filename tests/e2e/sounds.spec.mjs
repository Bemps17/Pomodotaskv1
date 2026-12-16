// Ambiances : de vrais enregistrements embarqués, lus sans réseau externe (3.7).
import { test, expect } from '@playwright/test';

const AMBIENCES = ['rain', 'thunderstorm', 'forest', 'fire', 'cafe', 'waves', 'space'];

test('chaque ambiance est un vrai enregistrement qui se décode', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.SoundBank);
  const durations = await page.evaluate(async names => {
    const ctx = new OfflineAudioContext(2, 44100, 44100);
    const out = {};
    for (const n of names) {
      const res = await fetch(`sounds/ambiences/${n}.mp3`);
      out[n] = res.ok ? (await ctx.decodeAudioData(await res.arrayBuffer())).duration : 0;
    }
    return out;
  }, AMBIENCES);
  for (const n of AMBIENCES) expect(durations[n], n).toBeGreaterThan(60);
});

test("choisir « Pluie » joue l'enregistrement, pas la synthèse, sans appel externe", async ({ page }) => {
  const external = [];
  page.on('request', r => { const u = new URL(r.url()); if (!['localhost', '127.0.0.1'].includes(u.hostname) && /\.(mp3|ogg|wav)$/.test(u.pathname)) external.push(r.url()); });
  await page.goto('/');
  await page.locator('.nav-item[data-tab="pomodoro"]').click();
  await page.locator('.sound-btn[data-sound="rain"]').click();
  await expect(page.locator('#soundEngineTag')).toHaveText('RÉEL', { timeout: 10000 });
  expect(external).toEqual([]);
});
