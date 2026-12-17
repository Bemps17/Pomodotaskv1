// Parcours de base dans un vrai navigateur, servi avec la CSP de production (scripts/serve.mjs).
import { test, expect } from '@playwright/test';
import { goTab } from './helpers.mjs';

// Échoue sur toute erreur JavaScript non rattrapée et toute violation de la CSP.
// (Les services Google peuvent être injoignables en CI : leurs erreurs réseau sont ignorées.)
function watchErrors(page) {
  const errors = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => {
    if (m.type() === 'error' && /Content Security Policy|Refused to/i.test(m.text())) errors.push(`CSP: ${m.text()}`);
  });
  return errors;
}

async function openApp(page) {
  await page.goto('/');
  await expect(page.locator('#fabBtn')).toBeVisible();
  await page.waitForFunction(() => window.ZenithCore && document.querySelector('#taskList'));
  // L'app s'ouvre sur « Aujourd'hui » depuis la v3.7 : ces tests partent de l'onglet Tâches
  await page.locator('.nav-item[data-tab="tasks"]').click();
}

// Lit un store IndexedDB tel quel (y compris les éléments supprimés logiquement)
const readStore = (page, store) => page.evaluate(store => new Promise((resolve, reject) => {
  const req = indexedDB.open('zenith_v3');
  req.onsuccess = () => {
    const all = req.result.transaction(store).objectStore(store).getAll();
    all.onsuccess = () => { resolve(all.result); req.result.close(); };
    all.onerror = () => reject(all.error);
  };
  req.onerror = () => reject(req.error);
}), store);

async function addTask(page, title) {
  await page.locator('#fabBtn').click();
  await page.locator('#asstManualBtn').click();   // le + ouvre l'assistant (v4.5)
  await page.locator('#taskTitleInput').fill(title);
  await page.locator('#saveTaskBtn').click();
  await expect(page.locator('#taskList')).toContainText(title);
}

test('l\'app démarre sans erreur ni violation de CSP', async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page);
  for (const tab of ['agenda', 'pomodoro', 'notes', 'dashboard', 'tasks']) {
    await goTab(page, tab);
  }
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});

test('créer une tâche, la retrouver après rechargement, la cocher', async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page);
  await addTask(page, 'Acheter du pain');

  await page.reload();
  await openApp(page);
  await expect(page.locator('#taskList')).toContainText('Acheter du pain');

  const [saved] = await readStore(page, 'tasks');
  expect(saved.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  expect(saved.deletedAt).toBeNull();

  await page.locator('#taskList [data-act="toggleTask"]').first().click();
  await expect(page.locator('#taskList [data-act="toggleTask"]').first()).toHaveClass(/checked/);
  const [done] = await readStore(page, 'tasks');
  expect(done.done).toBe(true);
  expect(done.updatedAt >= saved.updatedAt).toBe(true);
  expect(errors).toEqual([]);
});

test('une tâche supprimée disparaît mais reste marquée en base (suppression logique)', async ({ page }) => {
  await openApp(page);
  await addTask(page, 'À supprimer');
  await page.locator('#taskList [data-act="openTask"]').first().click();
  await page.locator('#deleteTaskBtn').click();
  await expect(page.locator('#taskList')).not.toContainText('À supprimer');

  await page.reload();
  await openApp(page);
  await expect(page.locator('#taskList')).not.toContainText('À supprimer');
  const rows = await readStore(page, 'tasks');
  expect(rows).toHaveLength(1);
  expect(rows[0].deletedAt).toBeTruthy();
});

test('l\'aperçu Markdown d\'une note n\'exécute pas de script', async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page);
  await goTab(page, 'notes');
  await page.locator('#fabBtn').click();
  await page.locator('#noteTitleInput').fill('Piège');
  await page.locator('#noteContentInput').fill('**gras** <img src="x" onerror="window.__xss = 1"> <script>window.__xss = 2</script>');
  await page.locator('#editorTabPreview').click();
  const preview = page.locator('#notePreview');
  await expect(preview.locator('strong')).toHaveText('gras');
  expect(await preview.innerHTML()).not.toMatch(/onerror|<script/i);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  // Pendant le nettoyage, Chrome signale le onerror piégé comme bloqué par la CSP : c'est la 2e barrière qui joue.
  expect(errors.filter(e => !e.startsWith('CSP: Executing inline event handler'))).toEqual([]);
});

test('migration : les données d\'une ancienne version reçoivent updatedAt', async ({ page }) => {
  // Base au format 3.3/3.4 (version 2, sans updatedAt sur les tâches, note datée au jour près)
  await page.goto('/core.js');
  await page.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open('zenith_v3', 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of ['tasks', 'notes', 'sessions', 'backups']) db.createObjectStore(s, { keyPath: 'id' });
      const tx = req.transaction;
      tx.objectStore('tasks').put({ id: 'old1', title: 'Ancienne tâche', priority: 'med', createdAt: '2026-01-02', done: false });
      tx.objectStore('notes').put({ id: 'n1', title: 'Ancienne note', content: 'x', createdAt: '2026-01-02', updatedAt: '2026-01-03' });
    };
    req.onsuccess = () => { req.result.close(); resolve(); };
    req.onerror = () => reject(req.error);
  }));
  await openApp(page);
  await expect(page.locator('#taskList')).toContainText('Ancienne tâche');
  const [task] = await readStore(page, 'tasks');
  const [note] = await readStore(page, 'notes');
  expect(task.updatedAt).toMatch(/^2026-01-0[12]T/);
  expect(task.deletedAt).toBeNull();
  expect(note.updatedAt).toMatch(/^2026-01-0[23]T/);
});

test('annuler une suppression ramène la tâche, même après rechargement', async ({ page }) => {
  await openApp(page);
  await addTask(page, 'Récupérable');
  await page.locator('#taskList [data-act="openTask"]').first().click();
  await page.locator('#deleteTaskBtn').click();
  await page.locator('.toast-undo').click();
  await expect(page.locator('#taskList')).toContainText('Récupérable');
  await page.reload();
  await openApp(page);
  await expect(page.locator('#taskList')).toContainText('Récupérable');
  const [row] = await readStore(page, 'tasks');
  expect(row.deletedAt).toBeNull();
});

test('les boutons générés (agenda, note → tâche) répondent sans onclick en ligne', async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page);
  // Agenda : « Planifier une tâche ce jour » ouvre la fiche avec la date du jour
  await page.locator('.nav-item[data-tab="agenda"]').click();
  await page.locator('#agendaViews .view-btn[data-view="day"]').click();
  await page.locator('[data-act="newTaskOn"]').first().click();
  await expect(page.locator('#taskModal')).toHaveClass(/open/);
  await page.locator('#taskTitleInput').fill('Depuis l\'agenda');
  await page.locator('#saveTaskBtn').click();
  await expect(page.locator('#agendaBody')).toContainText('Depuis l\'agenda');
  // Note → tâche
  await goTab(page, 'notes');
  await page.locator('#fabBtn').click();
  await page.locator('#noteTitleInput').fill('Idée');
  await page.locator('#saveNoteBtn').click();
  await page.locator('[data-act="noteToTask"]').first().click();
  await page.locator('.nav-item[data-tab="tasks"]').click();
  await expect(page.locator('#taskList')).toContainText('Idée');
  expect(errors).toEqual([]);
});
