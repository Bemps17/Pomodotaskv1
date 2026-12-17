// v4.7.0 : période de l'agenda en entier sur sa propre ligne, numéros de semaine (pastilles) en vues Mois, Semaine et Jour.
import { test, expect } from '@playwright/test';

for (const width of [280, 360]) for (const theme of ['dark', 'light']) {
  test(`${width} px, thème ${theme} : période entière et numéros de semaine`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.clock.setFixedTime(new Date('2026-12-17T10:00:00'));
    await page.addInitScript(t => localStorage.setItem('zenith_v3_settings', JSON.stringify({ theme: t })), theme);
    await page.goto('/');
    await page.waitForFunction(() => window.ZenithCore);
    await page.locator('.nav-item[data-tab="agenda"]').click();

    const title = page.locator('#agendaTitle');
    const fits = () => title.evaluate(el => {
      const t = el.querySelector('.agenda-title-text'), r = el.getBoundingClientRect(), bar = el.parentElement.getBoundingClientRect();
      return t.scrollWidth <= t.clientWidth + 0.5 && getComputedStyle(t).textOverflow !== 'ellipsis' && r.left >= bar.left - 0.5 && r.right <= bar.right + 0.5;
    });

    await page.locator('#agendaViews [data-view="week"]').click();
    await expect(title).toContainText('14 – 20 décembre 2026');
    await expect(title.locator('.week-pill')).toHaveText('S51');
    expect(await fits()).toBe(true);

    await page.locator('#agendaViews [data-view="day"]').click();
    await expect(title).toContainText('Jeudi 17 décembre 2026');
    await expect(title.locator('.week-pill')).toHaveText('S51');
    expect(await fits()).toBe(true);

    await page.locator('#agendaViews [data-view="month"]').click();
    await expect(title).toHaveText('Décembre 2026');
    await expect(page.locator('.ag-month .ag-wk .week-pill')).toHaveText(['S49', 'S50', 'S51', 'S52', 'S53', 'S1']);
    // Chaque pastille est sur la ligne de son lundi, et rien ne sort de la grille
    const bad = await page.locator('.ag-month').evaluate(grid => {
      const g = grid.getBoundingClientRect(), out = [];
      grid.querySelectorAll('.ag-wk').forEach(wk => {
        const r = wk.getBoundingClientRect(), mon = wk.nextElementSibling.getBoundingClientRect();
        if (Math.abs(r.top - mon.top) > 1 || r.right > mon.left) out.push('pastille mal placée');
      });
      grid.querySelectorAll('*').forEach(el => { const r = el.getBoundingClientRect(); if (r.width && (r.left < g.left - 0.5 || r.right > g.right + 0.5)) out.push(el.className); });
      return out;
    });
    expect(bad).toEqual([]);
    expect(await page.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
