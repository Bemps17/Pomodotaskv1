// Toast d'ajout qui ne déborde plus, règle anti-débordement, et analyse de la saisie rapide par Groq.
import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 360, height: 760 } });

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && /Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text()); });
  return errors;
}
async function openApp(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.ZenithCore && document.querySelector('#taskList'));
  await page.locator('.nav-item[data-tab="tasks"]').click();
}
const readTasks = page => page.evaluate(() => new Promise(resolve => {
  const req = indexedDB.open('zenith_v3');
  req.onsuccess = () => { const all = req.result.transaction('tasks').objectStore('tasks').getAll(); all.onsuccess = () => { resolve(all.result); req.result.close(); }; };
}));
/** Éléments visibles dont le contenu dépasse de leur boîte ou du cadre du toast */
const overflowing = (page, sel) => page.evaluate(sel => {
  const root = document.querySelector(sel); const box = root.getBoundingClientRect(); const bad = [];
  for (const el of [root, ...root.querySelectorAll('*')]) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    if (r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5) bad.push(`${el.className} sort du cadre`);
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'visible') bad.push(`${el.className} déborde`);
  }
  if (box.left < 0 || box.right > innerWidth) bad.push('le toast sort de l\'écran');
  return bad;
}, sel);

test('toast d\'ajout : titre très long, tout reste dans le cadre, Annuler marche', async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page);
  const long = 'Ménage, préparer passage pour aspirateur dans toutes les pièces puis ranger le linge et Supercalifragilisticexpialidocious';
  await page.locator('#quickAddInput').fill(long);
  await page.locator('#quickAddInput').press('Enter');
  const toast = page.locator('#toast.show');
  await expect(toast).toBeVisible();
  await expect(toast.locator('.toast-undo')).toBeVisible();
  await page.waitForTimeout(350);   // fin de l'animation d'entrée
  expect(await overflowing(page, '#toast')).toEqual([]);
  const { width, height } = await toast.boundingBox();
  expect(width).toBeGreaterThan(300);     // occupe la largeur (plus de bulle ronde à 50vw)
  expect(height).toBeLessThan(110);       // titre 2 lignes + détail 1 ligne max
  await page.screenshot({ path: 'test-results/toast-360.png' });
  await toast.locator('.toast-undo').click();
  await expect(page.locator('#taskList')).not.toContainText('Supercalifragilisticexpialidocious');
  expect(errors).toEqual([]);
});

test('cartes et chips : aucun débordement avec des textes longs', async ({ page }) => {
  await openApp(page);
  for (const t of ['Unmotsansespacesvraimenttrèstrèstrèslongquinedevraitjamaisdéborderdesacarte #Catégoriesuperlonguequinefinitjamais', 'Rapport important pas urgent vendredi']) {
    await page.locator('#quickAddInput').fill(t);
    await page.locator('#quickAddInput').press('Enter');
  }
  await page.waitForTimeout(300);
  const bad = await page.evaluate(() => [...document.querySelectorAll('#taskList .task-item')].flatMap(card => {
    const box = card.getBoundingClientRect();
    return [...card.querySelectorAll('*')].filter(el => { const r = el.getBoundingClientRect(); return r.width && (r.right > box.right + 0.5 || r.left < box.left - 0.5); })
      .map(el => el.className);
  }));
  expect(bad).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('saisie rapide sans clé : « important pas urgent » classe la tâche dans Planifier', async ({ page }) => {
  await openApp(page);
  await page.locator('#quickAddInput').fill('Rapport important pas urgent vendredi');
  await expect(page.locator('#quickAddPreview')).toContainText('Planifier');
  await page.locator('#quickAddInput').press('Enter');
  await expect(page.locator('#toast.show')).toContainText('Planifier');
  const [t] = await readTasks(page);
  expect(t).toMatchObject({ quadrant: 'plan' });
});

test('avec une clé Groq : la réponse de l\'IA est utilisée (réseau simulé)', async ({ page }) => {
  const errors = watchErrors(page);
  let sent = null;
  await page.route('https://api.groq.com/**', async route => {
    sent = { auth: route.request().headers().authorization, body: route.request().postDataJSON() };
    const today = await page.evaluate(() => ZenithCore.todayStr());
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      title: 'Préparer la réunion client', dueDate: today, dueTime: '14:00', priority: 'high', category: 'Travail', tags: [], recurrence: null, urgent: true, important: true
    }) } }] }) });
  });
  await openApp(page);
  await page.evaluate(() => localStorage.setItem('zenith_groq_key', 'gsk_test'));
  await page.reload();
  await page.waitForFunction(() => window.ZenithCore && document.querySelector('#taskList'));
  await page.locator('.nav-item[data-tab="tasks"]').click();
  await page.locator('#quickAddInput').fill('faut que je prépare la réunion client cet aprem vers 14h, c\'est urgent');
  await expect(page.locator('#quickAddPreview')).toContainText('IA');
  await page.locator('#quickAddInput').press('Enter');
  await expect(page.locator('#taskList')).toContainText('Préparer la réunion client');
  const [t] = await readTasks(page);
  expect(t).toMatchObject({ title: 'Préparer la réunion client', dueTime: '14:00', category: 'Travail', priority: 'high', quadrant: 'do' });
  expect(sent.auth).toBe('Bearer gsk_test');
  expect(sent.body.response_format.type).toBe('json_schema');
  expect(errors).toEqual([]);
});

test('le toast ne recouvre pas le bouton +', async ({ page }) => {
  await openApp(page);
  await page.locator('#quickAddInput').fill('Ranger le linge');
  await page.locator('#quickAddInput').press('Enter');
  await expect(page.locator('#toast.show')).toBeVisible();
  await page.waitForTimeout(350);
  const [t, f] = await Promise.all([page.locator('#toast').boundingBox(), page.locator('.fab').boundingBox()]);
  expect(t.y + t.height).toBeLessThanOrEqual(f.y + 1);
});
