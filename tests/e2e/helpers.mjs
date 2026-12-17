// Aides communes aux tests e2e.
/** Va sur un onglet : bouton de la barre si visible (desktop), sinon via la feuille « Plus » (mobile). */
export async function goTab(page, tab) {
  const direct = page.locator(`.nav-item[data-tab="${tab}"]`);
  if (await direct.isVisible()) { await direct.click(); return; }
  await page.locator('#navMoreBtn').click();
  await page.locator(`#moreModal.open [data-more-tab="${tab}"]`).click();
}
