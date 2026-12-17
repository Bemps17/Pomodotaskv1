// 4.4 « UX mobile » : glisser pour terminer / reporter, carte Maintenant, anneau du Focus immersif.
// Captures : ZENITH_SHOTS=/chemin npx playwright test tests/e2e/v44.spec.mjs
import { test, expect } from '@playwright/test';
import { seedStores } from './helpers.mjs';

test.use({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 2 });
const SHOTS = process.env.ZENITH_SHOTS;
const shot = (page, name) => SHOTS ? page.screenshot({ path: `${SHOTS}/${name}` }) : null;

async function open(page, theme = 'dark') {
  await page.addInitScript(t => localStorage.setItem('zenith_v3_settings', JSON.stringify({ theme: t })), theme);
  await page.goto('/');
  await page.waitForFunction(() => window.ZenithCore && document.querySelector('#todayBody'));
  return page.evaluate(() => ZenithCore.todayStr());
}
const readTasks = page => page.evaluate(() => new Promise(resolve => {
  const req = indexedDB.open('zenith_v3');
  req.onsuccess = () => { const all = req.result.transaction('tasks').objectStore('tasks').getAll(); all.onsuccess = () => { resolve(all.result); req.result.close(); }; };
}));
const T = (id, title, day, extra = {}) => ({ id, title, priority: 'med', category: 'Perso', dueDate: day, ...extra });

async function drag(page, loc, dx, { release = true } = {}) {
  const b = await loc.boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y); await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + dx * i / 8, y + (i === 1 ? 0 : 1));
  if (release) await page.mouse.up();
}

test('glisser une carte à droite termine la tâche (annulable)', async ({ page }) => {
  const day = await open(page);
  await seedStores(page, { tasks: [T('a', 'Écrire le rapport', day, { priority: 'high' }), T('b', 'Appeler le plombier', day)] });
  await page.locator('.nav-item[data-tab="tasks"]').click();
  const card = page.locator('#taskList .task-item[data-id="a"] .task-body');
  await drag(page, card, 220);
  await expect(page.locator('#toast.show')).toContainText('Écrire le rapport');
  await expect.poll(async () => (await readTasks(page)).find(t => t.id === 'a').done).toBe(true);
  await page.locator('#toast .toast-undo').click();
  await expect.poll(async () => (await readTasks(page)).find(t => t.id === 'a').done).toBe(false);
});

test('glisser à gauche reporte à demain ; trop court : rien ne change', async ({ page }) => {
  const day = await open(page);
  await seedStores(page, { tasks: [T('a', 'Écrire le rapport', day), T('b', 'Appeler le plombier', day)] });
  await page.locator('.nav-item[data-tab="tasks"]').click();
  await drag(page, page.locator('#taskList .task-item[data-id="b"] .task-body'), -40);
  expect((await readTasks(page)).find(t => t.id === 'b').dueDate).toBe(day);
  await drag(page, page.locator('#taskList .task-item[data-id="a"] .task-body'), -230);
  const tomorrow = await page.evaluate(d => ZenithCore.addDays(d, 1), day);
  await expect.poll(async () => (await readTasks(page)).find(t => t.id === 'a').dueDate).toBe(tomorrow);
  await expect(page.locator('#toast.show')).toContainText('Reportée à demain');
});

for (const theme of ['dark', 'light']) {
  test(`carte Maintenant visible avec une tâche du jour (${theme}), sans débordement`, async ({ page }) => {
    const day = await open(page, theme);
    await seedStores(page, { tasks: [
      T('a', 'Préparer la présentation du trimestre pour toute l\'équipe commerciale et relire chaque diapositive avant vendredi', day, { priority: 'high', dueTime: '23:50' }),
      T('b', 'Mot' + 'x'.repeat(60), day)
    ] });
    const card = page.locator('.today-now');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Maintenant');
    await expect(card.locator('.now-title').first()).toBeVisible();
    const bad = await page.evaluate(() => { const c = document.querySelector('.today-now').getBoundingClientRect(); return [...document.querySelectorAll('.today-now *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.right > c.right + 0.5 || r.left < c.left - 0.5); }).map(e => e.className); });
    expect(bad).toEqual([]);
    await shot(page, `aujourdhui-maintenant-${theme}.png`);
    await card.locator('.now-cta').click();
    await expect(page.locator('#panel-pomodoro')).toHaveClass(/active/);
    expect(await page.locator('#pomoTaskLink').inputValue()).toBe('a');
  });
}

test('pas de carte Maintenant quand il n\'y a rien', async ({ page }) => {
  await open(page);
  await expect(page.locator('.today-now')).toHaveCount(0);
});

test('Focus immersif : anneau de progression, tâche et ambiance visibles', async ({ page }) => {
  const day = await open(page);
  await seedStores(page, { tasks: [T('a', 'Préparer la présentation du trimestre pour toute l\'équipe commerciale et relire chaque diapositive', day, { priority: 'high' })] });
  await page.locator('.today-now .now-cta').click();
  await page.locator('.sound-btn[data-sound="rain"]').click().catch(() => {});
  await page.locator('#pomoImmersiveBtn').click();
  const ring = page.locator('#immersive-overlay.open #immersiveRing');
  await expect(ring).toBeAttached();
  const off0 = await ring.evaluate(e => parseFloat(e.style.strokeDashoffset));
  await expect.poll(() => ring.evaluate(e => parseFloat(e.style.strokeDashoffset)), { timeout: 4000 }).toBeLessThan(off0);
  await expect(page.locator('#immersiveTask')).toContainText('Préparer la présentation');
  await page.waitForTimeout(300);
  await shot(page, 'focus-immersif-dark.png');
  const bad = await page.evaluate(() => [...document.querySelectorAll('#immersive-overlay .immersive-content *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 0.5 || r.left < -0.5); }).map(e => e.className));
  expect(bad).toEqual([]);
});

test('capture du geste à mi-course', async ({ page }) => {
  test.skip(!SHOTS, 'capture seulement');
  const day = await open(page);
  await seedStores(page, { tasks: [T('a', 'Écrire le rapport mensuel', day, { priority: 'high' }), T('b', 'Appeler le plombier', day), T('c', 'Réserver le train pour Lyon', day, { priority: 'low' })] });
  await page.locator('.nav-item[data-tab="tasks"]').click();
  await page.waitForTimeout(500);
  await drag(page, page.locator('#taskList .task-item[data-id="b"] .task-body'), 140, { release: false });
  await page.waitForTimeout(200);
  await shot(page, 'swipe-taches.png');
  await page.mouse.up();
});
