// Assistant du bouton + : texte libre ou dicté → tâche principale + sous-tâches, question de précision, aperçu modifiable.
import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 360, height: 760 } });

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && /Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text()); });
  return errors;
}
async function openApp(page, { groqKey } = {}) {
  if (groqKey) await page.addInitScript(k => localStorage.setItem('zenith_groq_key', k), groqKey);
  await page.goto('/');
  await page.waitForFunction(() => window.ZenithCore && document.querySelector('#taskList'));
  await page.locator('.nav-item[data-tab="tasks"]').click();
}
const readTasks = page => page.evaluate(() => new Promise(resolve => {
  const req = indexedDB.open('zenith_v3');
  req.onsuccess = () => { const all = req.result.transaction('tasks').objectStore('tasks').getAll(); all.onsuccess = () => { resolve(all.result.filter(t => !t.deletedAt)); req.result.close(); }; };
}));
const noOverflow = page => page.evaluate(() => {
  const sheet = document.querySelector('#assistantModal .sheet').getBoundingClientRect(); const bad = [];
  document.querySelectorAll('#assistantModal .sheet-body *').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width && (r.left < sheet.left - 0.5 || r.right > sheet.right + 0.5)) bad.push(el.className || el.tagName);
  });
  return bad;
});

test('sans clé : « ménage : aspirateur, lave-vaisselle » → une tâche et 2 sous-tâches', async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page);
  await page.locator('#fabBtn').click();
  await expect(page.locator('#assistantModal')).toHaveClass(/open/);
  await page.locator('#asstInput').fill('Bon alors faut que je fasse le ménage : aspirateur, lave-vaisselle');
  await page.locator('#asstSend').click();
  const card = page.locator('.asst-card');
  await expect(card).toHaveCount(1);
  await expect(card.locator('.asst-title')).toHaveValue('Faire le ménage');
  await expect(card.locator('.asst-sub')).toHaveCount(2);
  // Modifier l'aperçu : ajouter une sous-tâche
  await card.locator('[data-asst="addSub"]').click();
  await card.locator('.asst-sub').last().fill('Sortir les poubelles');
  await page.locator('#asstCreateBtn').click();
  await expect(page.locator('#taskList')).toContainText('Faire le ménage');
  const [t] = await readTasks(page);
  expect(t.subtasks.map(s => s.text)).toEqual(['Aspirateur', 'Lave-vaisselle', 'Sortir les poubelles']);
  expect(errors).toEqual([]);
});

test('avec Groq : question de précision, réponse, puis courses + liste (IA simulée)', async ({ page }) => {
  const errors = watchErrors(page);
  let calls = 0, lastBody = null;
  await page.route('https://api.groq.com/**', async route => {
    calls++; lastBody = route.request().postDataJSON();
    const today = await page.evaluate(() => ZenithCore.todayStr());
    const sat = await page.evaluate(() => ZenithCore.addDays(ZenithCore.todayStr(), 2));
    const base = { dueTime: null, priority: null, category: null, tags: [], recurrence: null, urgent: null, important: null, notes: '' };
    const plan = calls === 1
      ? { question: 'Pour quel jour, les courses ?', choices: ['Aujourd\'hui', 'Samedi', 'Pas de date'], tasks: [{ ...base, title: 'Faire les courses', subtasks: ['Pain', 'Lait', 'Œufs'], dueDate: null }] }
      : { question: null, choices: [], tasks: [
          { ...base, title: 'Faire les courses', subtasks: ['Pain', 'Lait', 'Œufs', 'Un très long article de courses sans fin pour vérifier que rien ne déborde jamais du cadre'], dueDate: sat, dueTime: '10:00', urgent: false, important: true },
          { ...base, title: 'Appeler maman', subtasks: [], dueDate: today, priority: 'high' }
        ] };
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }] }) });
  });
  await openApp(page, { groqKey: 'gsk_test' });
  await page.locator('#fabBtn').click();
  await page.locator('#asstInput').fill('je vais te dicter une liste de courses du pain du lait des œufs');
  await page.locator('#asstSend').click();
  await expect(page.locator('.asst-bubble.assistant')).toContainText('Pour quel jour');
  await expect(page.locator('#asstSend')).toContainText('Répondre');
  await page.locator('#asstInput').fill('samedi à 10h, et rappelle-moi d\'appeler maman aujourd\'hui c\'est important');
  await page.locator('#asstSend').click();
  await expect(page.locator('.asst-card')).toHaveCount(2);
  expect(lastBody.messages.slice(-3).map(m => m.role)).toEqual(['user', 'assistant', 'user']);
  await expect(page.locator('#asstCreateLabel')).toHaveText('Créer 2 tâches');
  expect(await noOverflow(page)).toEqual([]);
  await page.locator('.asst-card').first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/assistant-360.png' });
  await page.locator('#asstCreateBtn').click();
  await expect(page.locator('#toast.show')).toContainText('2 tâches ajoutées');
  const all = await readTasks(page);
  const courses = all.find(t => t.title === 'Faire les courses');
  expect(courses).toMatchObject({ dueTime: '10:00', quadrant: 'plan' });
  expect(courses.subtasks).toHaveLength(4);
  expect(all.find(t => t.title === 'Appeler maman')).toMatchObject({ priority: 'high' });
  expect(errors).toEqual([]);
});

test('Formulaire complet reste accessible depuis le +', async ({ page }) => {
  await openApp(page);
  await page.locator('#fabBtn').click();
  await page.locator('#asstManualBtn').click();
  await expect(page.locator('#taskModal')).toHaveClass(/open/);
});

test('réponse rapide en un geste + « Ce que l\'IA a compris » (IA simulée)', async ({ page }) => {
  const errors = watchErrors(page);
  const bodies = [];
  await page.route('https://api.groq.com/**', async route => {
    bodies.push(route.request().postDataJSON());
    const base = { subtasks: [], dueTime: null, priority: null, category: null, tags: [], recurrence: null, urgent: null, important: null, notes: '' };
    const plan = bodies.length === 1
      ? { question: 'Quand veux-tu appeler le dentiste ?', choices: ['Aujourd\'hui', 'Demain', 'Pas de date'], tasks: [] }
      : { question: null, choices: [], tasks: [{ ...base, title: 'Appeler le dentiste', dueDate: null }] };
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }] }) });
  });
  await openApp(page, { groqKey: 'gsk_test' });
  await page.locator('#fabBtn').click();
  await page.locator('#asstInput').fill('euh bon faut que j\'appelle appelle le dentiste');
  await page.locator('#asstSend').click();
  const chips = page.locator('.asst-choice');
  await expect(chips).toHaveCount(3);
  expect(await noOverflow(page)).toEqual([]);
  await chips.nth(1).click();
  await expect(page.locator('.asst-card')).toHaveCount(1);
  await expect(page.locator('.asst-choice')).toHaveCount(0);
  expect(bodies[1].messages.at(-1)).toMatchObject({ role: 'user', content: 'Demain' });
  expect(bodies[0].model).toBe('openai/gpt-oss-120b');
  // Panneau de transparence : texte nettoyé réellement envoyé
  await page.locator('#asstDebug summary').click();
  await expect(page.locator('#asstDebugBody')).toContainText('openai/gpt-oss-120b');
  await expect(page.locator('#asstDebugBody .asst-debug-v').first()).not.toContainText('euh');
  expect(await noOverflow(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('dictée : le texte arrive dans le champ, sans envoi automatique', async ({ page }) => {
  // Reconnaissance vocale simulée (mode navigateur, sans clé Groq)
  await page.addInitScript(() => {
    window.SpeechRecognition = window.webkitSpeechRecognition = class {
      start() { setTimeout(() => this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'ménage demain aspirateur et vaisselle' }], { isFinal: true })] }), 50); }
      stop() { setTimeout(() => this.onend?.(), 10); }
    };
  });
  await openApp(page);
  await page.locator('#fabBtn').click();
  await expect(page.locator('#asstMic')).toBeVisible();
  await page.locator('#asstMic').click();
  await page.waitForTimeout(150);
  await page.locator('#asstMic').click();
  await expect(page.locator('#asstInput')).toHaveValue('ménage demain aspirateur et vaisselle');
  await expect(page.locator('.asst-bubble')).toHaveCount(0);
  await expect(page.locator('.asst-card')).toHaveCount(0);
  await expect(page.locator('#asstSend')).toBeEnabled();
});
