// Aides communes aux tests e2e.
/** Va sur un onglet : bouton de la barre si visible (desktop), sinon via la feuille « Plus » (mobile). */
export async function goTab(page, tab) {
  const direct = page.locator(`.nav-item[data-tab="${tab}"]`);
  if (await direct.isVisible()) { await direct.click(); return; }
  await page.locator('#navMoreBtn').click();
  await page.locator(`#moreModal.open [data-more-tab="${tab}"]`).click();
}

/** Écrit des éléments en base (IndexedDB zenith_v3) — { tasks, notes } — puis recharge l'app. */
export async function seedStores(page, { tasks = [], notes = [] }) {
  await page.evaluate(({ tasks, notes }) => new Promise((resolve, reject) => {
    const req = indexedDB.open('zenith_v3');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction(['tasks', 'notes'], 'readwrite');
      tasks.forEach(t => tx.objectStore('tasks').put(ZenithCore.normalizeTask(t)));
      notes.forEach(n => tx.objectStore('notes').put(ZenithCore.normalizeNote(n)));
      tx.oncomplete = () => { req.result.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
  }), { tasks, notes });
  await page.reload();
  await page.waitForFunction(() => window.ZenithCore && document.querySelector('#todayBody'));
}
