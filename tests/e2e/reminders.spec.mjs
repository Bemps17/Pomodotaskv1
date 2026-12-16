// Rappels Android, avec un faux plugin LocalNotifications injecté (le vrai n'existe que dans l'APK).
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const ln = window.__ln = { pending: [], scheduled: [], listeners: {}, perm: 'prompt', asked: 0 };
    window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          checkPermissions: async () => ({ display: ln.perm }),
          requestPermissions: async () => { ln.asked++; ln.perm = 'granted'; return { display: 'granted' }; },
          checkExactNotificationSetting: async () => ({ exact_alarm: 'granted' }),
          changeExactNotificationSetting: async () => ({ exact_alarm: 'granted' }),
          createChannel: async () => {},
          registerActionTypes: async () => {},
          getPending: async () => ({ notifications: ln.pending }),
          cancel: async ({ notifications }) => { const ids = notifications.map(n => n.id); ln.pending = ln.pending.filter(n => !ids.includes(n.id)); },
          schedule: async ({ notifications }) => { ln.scheduled.push(notifications); ln.pending.push(...notifications); return { notifications }; },
          addListener: (ev, fn) => { ln.listeners[ev] = fn; return { remove() {} }; }
        }
      }
    };
  });
});

async function openApp(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.ZenithCore && document.querySelector('#taskList'));
  // L'app s'ouvre sur « Aujourd'hui » depuis la v3.7 : ces tests partent de l'onglet Tâches
  await page.locator('.nav-item[data-tab="tasks"]').click();
}

test('une tâche avec une heure est programmée, et « Fait » la coche', async ({ page }) => {
  await openApp(page);
  // Dans deux heures (ou demain si c'est trop tard aujourd'hui)
  const when = await page.evaluate(() => {
    const d = new Date(Date.now() + 2 * 3600e3);
    return { date: ZenithCore.dateKey(d), time: `${String(d.getHours()).padStart(2, '0')}:00` };
  });
  await page.locator('#quickAddInput').fill(`Appeler Paul le ${when.date.slice(8)}/${when.date.slice(5, 7)} ${when.time}`);
  await page.locator('#quickAddInput').press('Enter');
  await expect.poll(() => page.evaluate(() => window.__ln.pending.filter(n => n.extra.zenith === 'task').length), { timeout: 5000 }).toBe(1);
  const ln = await page.evaluate(() => window.__ln);
  expect(ln.asked).toBe(1);
  const n = ln.pending.find(x => x.extra.zenith === 'task');
  expect(n).toMatchObject({ title: 'Appeler Paul', channelId: 'zenith-reminders', actionTypeId: 'zenith-task', isExactNotification: true });

  await page.evaluate(id => window.__ln.listeners.localNotificationActionPerformed({ actionId: 'done', notification: { extra: { zenith: 'task', taskId: id } } }), n.extra.taskId);
  await expect(page.locator('#taskList .task-check').first()).toHaveClass(/checked/);
  // Une tâche faite n'a plus de rappel
  await expect.poll(() => page.evaluate(() => window.__ln.pending.filter(n => n.extra.zenith === 'task').length), { timeout: 5000 }).toBe(0);
});

test('« Reporter 1 h » décale l\'échéance', async ({ page }) => {
  await openApp(page);
  await page.locator('#quickAddInput').fill('Arroser les plantes demain 9h');
  await page.locator('#quickAddInput').press('Enter');
  await expect.poll(() => page.evaluate(() => window.__ln.pending.length), { timeout: 5000 }).toBeGreaterThan(0);
  const id = await page.evaluate(() => window.__ln.pending.find(n => n.extra.zenith === 'task').extra.taskId);
  await page.evaluate(id => window.__ln.listeners.localNotificationActionPerformed({ actionId: 'snooze', notification: { extra: { zenith: 'task', taskId: id } } }), id);
  const expected = await page.evaluate(() => ZenithCore.snoozeTarget());
  await expect(page.locator('#toastMsg')).toContainText(expected.dueTime.replace(':', 'h'));
});

test('le résumé du matin et les réglages', async ({ page }) => {
  await openApp(page);
  await page.locator('#quickAddInput').fill('Courses demain');
  await page.locator('#quickAddInput').press('Enter');
  await expect.poll(() => page.evaluate(() => window.__ln.pending.filter(n => n.extra.zenith === 'morning').length), { timeout: 5000 }).toBeGreaterThan(0);
  const morning = await page.evaluate(() => window.__ln.pending.find(n => n.extra.zenith === 'morning'));
  expect(morning.body).toContain("1 tâche aujourd'hui");

  await page.locator('#settingsBtn').click();
  await expect(page.locator('#remindersNative')).toBeVisible();
  await page.locator('#morningEnabledInput').uncheck();
  await expect.poll(() => page.evaluate(() => window.__ln.pending.filter(n => n.extra.zenith === 'morning').length), { timeout: 5000 }).toBe(0);
});
