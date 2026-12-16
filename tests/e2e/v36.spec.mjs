// Saisie rapide, boîte « À planifier » et focus depuis une tâche (3.6).
import { test, expect } from '@playwright/test';

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && /Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text()); });
  return errors;
}
async function openApp(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.ZenithCore && document.querySelector('#taskList'));
  // L'app s'ouvre sur « Aujourd'hui » depuis la v3.7 : ces tests partent de l'onglet Tâches
  await page.locator('.nav-item[data-tab="tasks"]').click();
}
const readTasks = page => page.evaluate(() => new Promise(resolve => {
  const req = indexedDB.open('zenith_v3');
  req.onsuccess = () => { const all = req.result.transaction('tasks').objectStore('tasks').getAll(); all.onsuccess = () => { resolve(all.result); req.result.close(); }; };
}));

test('saisie rapide : aperçu puis tâche datée, classée, répétée', async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page);
  const input = page.locator('#quickAddInput');
  await input.fill('Dentiste demain 9h30 #santé !haute tous les mois');
  const preview = page.locator('#quickAddPreview');
  await expect(preview).toContainText('Dentiste');
  await expect(preview).toContainText('09h30');
  await expect(preview).toContainText('Santé');
  await expect(preview).toContainText('Mensuelle');
  await input.press('Enter');
  await expect(page.locator('#taskList')).toContainText('Dentiste');
  await expect(input).toHaveValue('');
  const [t] = await readTasks(page);
  const tomorrow = await page.evaluate(() => ZenithCore.addDays(ZenithCore.todayStr(), 1));
  expect(t).toMatchObject({ title: 'Dentiste', dueDate: tomorrow, dueTime: '09:30', priority: 'high', category: 'Santé', recurrence: 'monthly' });
  expect(errors).toEqual([]);
});

test('boîte « À planifier » dans l\'agenda : une tâche sans date se planifie en un appui', async ({ page }) => {
  await openApp(page);
  await page.locator('#quickAddInput').fill('Ranger le garage');
  await page.locator('#quickAddInput').press('Enter');
  await page.locator('.nav-item[data-tab="agenda"]').click();
  const inbox = page.locator('#agendaInbox');
  await expect(inbox).toContainText('1');
  await inbox.locator('summary').click();
  await expect(inbox).toContainText('Ranger le garage');
  await inbox.getByRole('button', { name: 'Demain' }).click();
  await expect(page.locator('#agendaInbox')).toHaveCount(0);
  const [t] = await readTasks(page);
  expect(t.dueDate).toBe(await page.evaluate(() => ZenithCore.addDays(ZenithCore.todayStr(), 1)));
});

test('focus depuis une tâche : ouvre le Pomodoro lié et le lance', async ({ page }) => {
  await openApp(page);
  await page.locator('#quickAddInput').fill('Écrire le rapport');
  await page.locator('#quickAddInput').press('Enter');
  await page.locator('#taskList [data-act="focusTask"]').first().click();
  await expect(page.locator('#panel-pomodoro')).toHaveClass(/active/);
  const [t] = await readTasks(page);
  await expect(page.locator('#pomoTaskLink')).toHaveValue(t.id);
  await expect(page.locator('#pomoPlayIcon')).toHaveClass(/ph-pause/);
});

test('sur le web, les réglages expliquent que les rappels sont sur Android', async ({ page }) => {
  await openApp(page);
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#remindersWebHint')).toBeVisible();
  await expect(page.locator('#remindersNative')).toBeHidden();
});
