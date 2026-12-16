import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const { planReminders, morningSummary, notifId, snoozeTarget, dueMs } = createRequire(import.meta.url)('../core.js');
const at = (d, h, m = 0) => { const x = new Date(d + 'T00:00:00'); x.setHours(h, m); return x.getTime(); };
const now = at('2026-12-16', 10);
const T = (id, dueDate, dueTime, extra = {}) => ({ id, title: 'T' + id, dueDate, dueTime, done: false, ...extra });

describe('rappels', () => {
  it('programme les tâches futures avec heure, triées, sans les faites ni les supprimées', () => {
    const plan = planReminders([
      T('a', '2026-12-16', '09:00'),              // passée
      T('b', '2026-12-17', '08:00'),
      T('c', '2026-12-16', '14:30'),
      T('d', '2026-12-16', null),                 // sans heure
      T('e', '2026-12-16', '15:00', { done: true }),
      T('f', '2026-12-16', '16:00', { deletedAt: '2026-12-16T09:00:00Z' }),
      T('g', '2027-02-01', '10:00')               // au-delà de 14 jours
    ], { now });
    expect(plan.map(r => r.taskId)).toEqual(['c', 'b']);
    expect(plan[0].at).toBe(at('2026-12-16', 14, 30));
    expect(plan[0].body).toBe('Maintenant (14:30)');
  });
  it('avance le rappel et ignore ceux dont l\'heure de rappel est passée', () => {
    const plan = planReminders([T('a', '2026-12-16', '10:10'), T('b', '2026-12-16', '11:00')], { now, offsetMin: 15 });
    expect(plan.map(r => r.taskId)).toEqual(['b']);
    expect(plan[0].at).toBe(at('2026-12-16', 10, 45));
    expect(plan[0].body).toBe('Dans 15 min (11:00)');
  });
  it('limite le nombre de rappels', () => {
    const many = Array.from({ length: 80 }, (_, i) => T(String(i), '2026-12-17', '09:00'));
    expect(planReminders(many, { now, max: 60 })).toHaveLength(60);
  });
  it('identifiants stables, hors de la plage réservée', () => {
    expect(notifId('abc')).toBe(notifId('abc'));
    expect(notifId('abc')).not.toBe(notifId('abd'));
    expect(notifId('x')).toBeGreaterThanOrEqual(100);
    expect(dueMs(T('a', '2026-12-16', null))).toBeNull();
  });
});

describe('résumé du matin', () => {
  it('compte les tâches du jour et en retard, et cite la première', () => {
    const s = morningSummary([
      T('a', '2026-12-16', '09:30', { title: 'Dentiste' }),
      T('b', '2026-12-16', null),
      T('c', '2026-12-10', null),
      T('d', '2026-12-16', '08:00', { done: true })
    ], '2026-12-16');
    expect(s.body).toBe('2 tâches aujourd\'hui · 1 en retard\nPremière à 09h30 : Dentiste');
  });
  it('rien à dire = pas de notification', () => {
    expect(morningSummary([T('a', '2026-12-20', null)], '2026-12-16')).toBeNull();
  });
});

describe('reporter', () => {
  it('ajoute une heure, arrondie aux 5 minutes', () => {
    expect(snoozeTarget(at('2026-12-16', 10, 2))).toEqual({ dueDate: '2026-12-16', dueTime: '11:05' });
  });
  it('passe au lendemain après 23 h', () => {
    expect(snoozeTarget(at('2026-12-16', 23, 30))).toEqual({ dueDate: '2026-12-17', dueTime: '00:30' });
  });
});
