// 4.3 « Design : lisibilité et aération » : navigation à 5 entrées + feuille « Plus », rien ne déborde, minuteur tabulaire.
import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 360, height: 800 } });

for (const theme of ['dark', 'light']) {
  test(`360 px, thème ${theme} : nav à 5 entrées, feuille Plus, aucun débordement`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(t => localStorage.setItem('zenith_v3_settings', JSON.stringify({ theme: t })), theme);
    await page.goto('/');
    await page.waitForFunction(() => window.ZenithCore && document.querySelector('#taskList'));
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    // 5 entrées visibles ; Notes et Stats sont rangées derrière « Plus »
    const items = page.locator('.bottom-nav .nav-item:visible');
    await expect(items).toHaveCount(5);
    await expect(items.locator('.nav-label')).toHaveText(["Aujourd'hui", 'Agenda', 'Tâches', 'Focus', 'Plus']);

    // « Plus » ouvre la feuille et mène à Notes puis Stats
    await page.locator('#navMoreBtn').click();
    const sheet = page.locator('#moreModal.open');
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(450);   // fin de l'animation de la feuille
    for (const b of await sheet.locator('button:visible').all()) {
      const box = await b.boundingBox();
      expect(box.height, await b.innerText()).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
    await sheet.locator('[data-more-tab="notes"]').click();
    await expect(page.locator('#panel-notes')).toHaveClass(/active/);
    await expect(page.locator('#navMoreBtn')).toHaveClass(/active/);
    await page.locator('#navMoreBtn').click();
    await page.locator('#moreModal.open [data-more-tab="dashboard"]').click();
    await expect(page.locator('#panel-dashboard')).toHaveClass(/active/);
    await expect(page.locator('#navMoreBtn')).toHaveClass(/active/);

    // Réglages depuis « Plus »
    await page.locator('#navMoreBtn').click();
    await page.locator('#moreSettingsBtn').click();
    await expect(page.locator('#settingsModal.open')).toBeVisible();
    await page.keyboard.press('Escape');

    // Boutons de la barre : au moins 44 px de haut ; libellés ≥ 12 px
    for (const b of await items.all()) expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(44);
    const smallest = await page.evaluate(() => Math.min(...[...document.querySelectorAll('.bottom-nav .nav-label')].map(e => parseFloat(getComputedStyle(e).fontSize))));
    expect(smallest).toBeGreaterThanOrEqual(12);

    // Aucun onglet ne fait défiler la page en largeur
    for (const tab of ['today', 'agenda', 'tasks', 'pomodoro']) {
      await page.locator(`.nav-item[data-tab="${tab}"]`).click();
      const over = await page.evaluate(() => {
        const bad = [];
        if (document.body.scrollWidth > document.body.clientWidth + 1) bad.push('body');
        const panel = document.querySelector('.tab-panel.active');
        if (panel.scrollWidth > panel.clientWidth + 1) bad.push('panel ' + panel.id);
        for (const el of panel.querySelectorAll('*')) {
          const r = el.getBoundingClientRect();
          if (r.width && (r.right > innerWidth + 1 || r.left < -1) && getComputedStyle(el).position !== 'fixed' && !el.closest('.chips-row')) bad.push(`${el.className} sort de l'écran`);
        }
        return bad;
      });
      expect(over, tab).toEqual([]);
    }
    expect(errors).toEqual([]);
  });
}

test('minuteur : chiffres tabulaires, pas de texte sous 12 px', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.ZenithCore && document.querySelector('#taskList'));
  await page.locator('.nav-item[data-tab="pomodoro"]').click();
  for (const sel of ['.pomo-time', '.immersive-time']) {
    const v = await page.locator(sel).first().evaluate(e => getComputedStyle(e).fontVariantNumeric);
    expect(v, sel).toContain('tabular-nums');
  }
  const tiny = await page.evaluate(() => [...document.querySelectorAll('body *')]
    .filter(e => e.offsetParent !== null && e.childNodes.length && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()))
    .filter(e => parseFloat(getComputedStyle(e).fontSize) < 12 && getComputedStyle(e).fontFamily.indexOf('Phosphor') < 0)
    .map(e => `${e.tagName}.${e.className}`));
  expect(tiny).toEqual([]);
});

test('état vide : une icône, une phrase, un bouton qui ouvre la saisie', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.ZenithCore && document.querySelector('#taskList'));
  await page.locator('.nav-item[data-tab="tasks"]').click();
  const empty = page.locator('#taskEmptyState .empty-state');
  await expect(empty.locator('.empty-icon i')).toBeVisible();
  await expect(empty.locator('p')).toContainText('Aucune tâche');
  await empty.locator('button').click();
  await expect(page.locator('#taskModal.open')).toBeVisible();
});
