// v4.6.1 : date de l'accueil sur une seule ligne, boutons Sauvegarder / Exporter / Importer empilés et lisibles.
import { test, expect } from '@playwright/test';

const WIDTHS = [280, 360];
const THEMES = ['dark', 'light'];

for (const width of WIDTHS) for (const theme of THEMES) {
  test(`${width} px, thème ${theme} : date sur une ligne, boutons des sauvegardes empilés`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await page.clock.setFixedTime(new Date('2026-09-30T10:00:00'));   // « mercredi 30 septembre » : une des dates les plus longues
    await page.addInitScript(t => localStorage.setItem('zenith_v3_settings', JSON.stringify({ theme: t })), theme);
    await page.goto('/');
    await page.waitForFunction(() => window.ZenithCore && document.querySelector('#todayDate')?.textContent);
    await page.evaluate(() => document.fonts.ready);

    // Date : une seule ligne, rien de coupé, rien qui sort de l'en-tête
    const d = await page.locator('#todayDate').evaluate(el => {
      const cs = getComputedStyle(el), r = el.getBoundingClientRect(), head = el.closest('.today-head').getBoundingClientRect();
      return { text: el.textContent, h: r.height, lh: parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3,
        fits: el.scrollWidth <= el.clientWidth, inside: r.left >= head.left - 0.5 && r.right <= head.right + 0.5, fs: parseFloat(cs.fontSize) };
    });
    expect(d.text.toLowerCase()).toMatch(/^mer/);
    expect(d.h).toBeLessThan(d.lh * 1.5);
    expect(d.fits).toBe(true);
    expect(d.inside).toBe(true);
    expect(d.fs).toBeGreaterThanOrEqual(12);

    // Réglages : les 3 boutons sont l'un au-dessus de l'autre, pleine largeur, texte dedans
    await page.locator('#settingsBtn').click();
    await expect(page.locator('#settingsModal')).toHaveClass(/open/);
    await page.locator('#backupNowBtn').scrollIntoViewIfNeeded();
    const b = await page.locator('.backup-actions').evaluate(box => {
      const br = box.getBoundingClientRect();
      return [...box.querySelectorAll('button')].map(el => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, w: r.width, h: r.height, boxW: br.width, left: r.left - br.left,
          textFits: el.scrollWidth <= el.clientWidth + 0.5 && el.scrollHeight <= el.clientHeight + 0.5 };
      });
    });
    expect(b).toHaveLength(3);
    for (const [i, x] of b.entries()) {
      expect(Math.abs(x.w - x.boxW)).toBeLessThan(1);
      expect(Math.abs(x.left)).toBeLessThan(1);
      expect(x.h).toBeGreaterThanOrEqual(48);
      expect(x.textFits).toBe(true);
      if (i) expect(x.top).toBeGreaterThanOrEqual(b[i - 1].bottom);
    }
  });
}
