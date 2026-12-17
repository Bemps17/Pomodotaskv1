// Écran Aujourd'hui, thème auto / noir pur, accessibilité des fenêtres et glisser-déposer (3.7).
import { test, expect } from '@playwright/test';

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && /Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text()); });
  return errors;
}
async function openApp(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.ZenithCore && document.querySelector('#todayBody'));
}
// Écrit des tâches en base puis recharge (les dates passées sont impossibles en saisie rapide)
async function seed(page, list) {
  await page.evaluate(list => new Promise((resolve, reject) => {
    const req = indexedDB.open('zenith_v3');
    req.onsuccess = () => {
      const tx = req.result.transaction('tasks', 'readwrite');
      list.forEach(t => tx.objectStore('tasks').put(ZenithCore.normalizeTask(t)));
      tx.oncomplete = () => { req.result.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
  }), list);
  await page.reload();
  await page.waitForFunction(() => window.ZenithCore && document.querySelector('#todayBody .today-card'));
}
const readTasks = page => page.evaluate(() => new Promise(resolve => {
  const req = indexedDB.open('zenith_v3');
  req.onsuccess = () => { const all = req.result.transaction('tasks').objectStore('tasks').getAll(); all.onsuccess = () => { resolve(all.result); req.result.close(); }; };
}));
const dayKey = (page, offset) => page.evaluate(o => ZenithCore.addDays(ZenithCore.todayStr(), o), offset);

test("l'app s'ouvre sur Aujourd'hui : priorités, retard rattrapé en un appui", async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page);
  await expect(page.locator('#panel-today')).toHaveClass(/active/);
  await expect(page.locator('#todayGreet')).not.toBeEmpty();

  const today = await dayKey(page, 0), past = await dayKey(page, -3);
  await seed(page, [
    { id: 'a', title: 'Préparer la réunion', priority: 'high', dueDate: today },
    { id: 'b', title: 'Arroser les plantes', priority: 'low', dueDate: today },
    { id: 'c', title: 'Facture en retard', priority: 'med', dueDate: past },
  ]);
  const body = page.locator('#todayBody');
  await expect(body.locator('.today-task').first()).toContainText('Préparer la réunion');
  await expect(body).toContainText('En retard (1)');
  await expect(page.locator('#todayRingText')).toHaveText('0/2');

  await body.locator('[data-act="planAllToday"]').click();
  await expect(body).not.toContainText('En retard (1)');
  await expect(page.locator('#todayRingText')).toHaveText('0/3');
  expect((await readTasks(page)).find(t => t.id === 'c').dueDate).toBe(today);

  // Cocher depuis Aujourd'hui, au clavier
  const check = body.locator('[role="checkbox"][data-id="a"]');
  await check.focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#todayRingText')).toHaveText('1/3');
  expect(errors).toEqual([]);
});

test('thème auto : suit le système, et noir pur en sombre', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openApp(page);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');

  await page.locator('#settingsBtn').click();
  await page.locator('#trueBlackInput').check();
  await expect(html).toHaveAttribute('data-black', '');
  await page.locator('#themeChoice [data-theme-choice="light"]').click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(html).not.toHaveAttribute('data-black', '');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('zenith_v3_settings')).theme)).toBe('light');
});

test('fenêtre de tâche : focus dedans, Échap ferme et rend le focus', async ({ page }) => {
  await openApp(page);
  const fab = page.locator('#fabBtn');
  await fab.click();   // le + ouvre l'assistant (v4.5), prêt à écrire ou dicter
  await expect(page.locator('#assistantModal')).toHaveClass(/open/);
  await expect(page.locator('#asstInput')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#assistantModal')).not.toHaveClass(/open/);
  await expect(fab).toBeFocused();
});

test("glisser une tâche d'un jour à l'autre dans la semaine change sa date", async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page);
  const today = await dayKey(page, 0);
  await seed(page, [{ id: 'd', title: 'Courses', dueDate: today }]);
  await page.locator('.nav-item[data-tab="agenda"]').click();
  await page.locator('#agendaViews [data-view="week"]').click();

  // Jour voisin (le lendemain, ou la veille un dimanche) : les deux restent à l'écran quel que soit le jour du test
  const target = await page.evaluate(() => {
    const days = [...document.querySelectorAll('#agendaBody .ag-day-body')].map(d => d.dataset.date);
    const i = days.indexOf(ZenithCore.todayStr());
    return days[i < days.length - 1 ? i + 1 : i - 1];
  });
  const item = page.locator(`#agendaBody .ag-day-body[data-date="${today}"] [data-task-id="d"]`);
  const drop = page.locator(`#agendaBody .ag-day-body[data-date="${target}"]`);
  await item.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const a = await item.boundingBox(), b = await drop.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 5, a.y + a.height / 2 + 5, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  // L'élément suit le pointeur et décale la mise en page : on revise la cible avant de lâcher
  for (let i = 0; i < 3; i++) {
    const c = await drop.boundingBox();
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2, { steps: 4 });
  }
  await page.mouse.up();

  await expect.poll(async () => (await readTasks(page)).find(t => t.id === 'd').dueDate).toBe(target);
  await expect(page.locator(`#agendaBody .ag-day-body[data-date="${target}"]`)).toContainText('Courses');
  expect(errors).toEqual([]);
});
