// Synchro entre deux appareils par un fichier dans appData de Google Drive (Drive simulé en mémoire).
import { test, expect } from '@playwright/test';

/** Faux Google Drive partagé par les deux « appareils » */
function fakeDrive() {
  const drive = { content: null, writes: 0 };
  drive.attach = async context => {
    await context.route('https://accounts.google.com/**', r => r.abort());
    await context.route('https://www.googleapis.com/**', async route => {
      const req = route.request(), url = req.url(), method = req.method();
      const json = body => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
      if (method === 'GET' && url.includes('/drive/v3/files?')) return json({ files: drive.content ? [{ id: 'f1' }] : [] });
      if (method === 'GET' && url.includes('/drive/v3/files/f1')) return route.fulfill({ status: 200, contentType: 'application/json', body: drive.content });
      if (method === 'PATCH') { drive.content = req.postData(); drive.writes++; return json({ id: 'f1' }); }
      if (method === 'POST') {
        const raw = req.postDataBuffer().toString('utf8');
        drive.content = raw.slice(raw.indexOf('{"format"'), raw.lastIndexOf('}') + 1); drive.writes++;
        return json({ id: 'f1' });
      }
      return route.fulfill({ status: 404, body: '' });
    });
  };
  return drive;
}

async function openDevice(browser, drive) {
  const context = await browser.newContext({ viewport: { width: 360, height: 760 }, serviceWorkers: 'block' });
  await drive.attach(context);
  await context.addInitScript(() => {
    localStorage.setItem('zenith_gdrive_client_id', 'test.apps.googleusercontent.com');
    localStorage.setItem('zenith_gdrive_linked', '1');
    localStorage.setItem('zenith_gdrive_token', JSON.stringify({ token: 'tok', exp: Date.now() + 3600e3 }));
  });
  const page = await context.newPage();
  await page.goto('/');
  await page.waitForFunction(() => window.ZenithCore && document.querySelector('#taskList'));
  await page.locator('.nav-item[data-tab="tasks"]').click();
  return page;
}
const syncButton = async page => {
  await page.locator('#settingsBtn').click();
  await page.locator('#syncNowBtn').click();
  await expect(page.locator('#syncStatusText')).toContainText('Synchronisé');
  await page.locator('#closeSettingsBtn').click();
};

test('une tâche créée sur le téléphone arrive sur l\'ordinateur, et sa suppression aussi', async ({ browser, baseURL }) => {
  const drive = fakeDrive();
  const phone = await openDevice(browser, drive);
  await phone.locator('#quickAddInput').fill('Acheter du pain');
  await phone.locator('#quickAddInput').press('Enter');
  await expect.poll(() => drive.content || '', { timeout: 10000 }).toContain('Acheter du pain');   // envoi auto après 5 s

  const pc = await openDevice(browser, drive);
  await expect(pc.locator('#taskList')).toContainText('Acheter du pain', { timeout: 10000 });       // synchro à l'ouverture

  // Suppression sur l'ordinateur → propagée au téléphone
  const writesBefore = drive.writes;
  await pc.evaluate(async () => {
    const req = indexedDB.open('zenith_v3');
    await new Promise(res => { req.onsuccess = res; });
    const db = req.result, tx = db.transaction('tasks', 'readwrite'), store = tx.objectStore('tasks');
    const all = await new Promise(res => { const g = store.getAll(); g.onsuccess = () => res(g.result); });
    const t = all.find(x => x.title === 'Acheter du pain'); const now = new Date().toISOString();
    store.put({ ...t, updatedAt: now, deletedAt: now });
    await new Promise(res => { tx.oncomplete = res; }); db.close();
  });
  await syncButton(pc);
  expect(drive.writes).toBeGreaterThan(writesBefore);
  await syncButton(phone);
  await expect(phone.locator('#taskList')).not.toContainText('Acheter du pain');
  await phone.context().close(); await pc.context().close();
});

test('session expirée sur le web : message clair, pas de déconnexion', async ({ browser }) => {
  const drive = fakeDrive();
  const context = await browser.newContext({ viewport: { width: 360, height: 760 }, serviceWorkers: 'block' });
  await drive.attach(context);
  await context.route('https://www.googleapis.com/drive/v3/files?**', r => r.fulfill({ status: 401, body: '{}' }));
  await context.addInitScript(() => {
    localStorage.setItem('zenith_gdrive_client_id', 'test.apps.googleusercontent.com');
    localStorage.setItem('zenith_gdrive_linked', '1');
    localStorage.setItem('zenith_gdrive_token', JSON.stringify({ token: 'vieux', exp: Date.now() + 3600e3 }));
  });
  const page = await context.newPage();
  await page.goto('/');
  await page.waitForFunction(() => window.ZenithCore);
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#syncStatusText')).toContainText('Session Google expirée', { timeout: 8000 });
  await expect(page.locator('#syncNowBtn')).toBeVisible();          // toujours « connecté »
  expect(await page.evaluate(() => localStorage.getItem('zenith_gdrive_token'))).toBeNull();
  await context.close();
});
