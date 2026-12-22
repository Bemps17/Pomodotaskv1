// Un événement qui a sa propre couleur dans Google Agenda la garde dans l'agenda de Zenith.
import { test, expect } from '@playwright/test';
import { goTab } from './helpers.mjs';

test('la couleur Google d\'un événement est reprise, les autres gardent celle du thème', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.clock.setFixedTime(new Date('2026-12-23T08:00:00'));
  const at = (h, m = '00') => ({ dateTime: `2026-12-23T${h}:${m}:00` });
  await page.route('https://www.googleapis.com/calendar/**', route => route.fulfill({ json: { items: [
    { id: 'a', summary: 'Relancer Exemple', colorId: '6', start: at('09', '30'), end: at('09', '45'), htmlLink: 'https://calendar.google.com/a' },
    { id: 'b', summary: 'Travail', start: at('11'), end: at('14'), htmlLink: 'https://calendar.google.com/b' }
  ] } }));
  await page.addInitScript(() => localStorage.setItem('zenith_gcal', JSON.stringify({
    wanted: true, token: 'essai', expiresAt: new Date('2026-12-23T09:00:00').getTime(), events: []
  })));
  await page.goto('/');
  await page.waitForFunction(() => window.ZenithCore);
  await goTab(page, 'agenda');
  await page.locator('#agendaViews [data-view="day"]').click();

  const border = title => page.locator('.ag-event:visible', { hasText: title }).evaluate(el => getComputedStyle(el).borderLeftColor);
  await expect(page.locator('.ag-event:visible', { hasText: 'Relancer Exemple' })).toBeVisible();
  expect(await border('Relancer Exemple')).toBe('rgb(244, 81, 30)');
  expect(await border('Travail')).not.toBe('rgb(244, 81, 30)');

  // Vue Mois sur mobile : de simples barres colorées
  await page.locator('#agendaViews [data-view="month"]').click();
  const bar = title => page.locator('.ag-chip.event', { hasText: title }).evaluate(el => getComputedStyle(el).backgroundColor);
  expect(await bar('Relancer Exemple')).toBe('rgb(244, 81, 30)');
  expect(await bar('Travail')).not.toBe('rgb(244, 81, 30)');
});
