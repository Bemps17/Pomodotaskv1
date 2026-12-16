import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const { todayPlan, greeting, hexToHsl, accentFromHex, resolveTheme } = createRequire(import.meta.url)('../core.js');
const today = '2026-12-16';
const T = (id, extra = {}) => ({ id, title: id, priority: 'med', done: false, dueDate: today, dueTime: null, quadrant: null, ...extra });

describe('écran Aujourd\'hui', () => {
  it('3 priorités : matrice, priorité, heure ; les tâches en retard comptent', () => {
    const plan = todayPlan([
      T('basse', { priority: 'low' }),
      T('haute-10h', { priority: 'high', dueTime: '10:00' }),
      T('haute-9h', { priority: 'high', dueTime: '09:00' }),
      T('retard', { priority: 'med', dueDate: '2026-12-10' }),
      T('demain', { priority: 'high', dueDate: '2026-12-17' }),
      T('faite', { priority: 'high', done: true, completedAt: today }),
      T('supprimée', { priority: 'high', deletedAt: '2026-12-16T08:00:00Z' })
    ], today);
    expect(plan.top.map(t => t.id)).toEqual(['haute-9h', 'haute-10h', 'retard']);
    expect(plan.overdue.map(t => t.id)).toEqual(['retard']);
    expect(plan).toMatchObject({ remaining: 3, done: 1, total: 4 });
  });
  it('un choix manuel dans la matrice passe avant la priorité', () => {
    const plan = todayPlan([T('haute', { priority: 'high', quadrant: 'plan' }), T('choisie', { priority: 'low', quadrant: 'do' })], today);
    expect(plan.top[0].id).toBe('choisie');
  });
  it('journée vide', () => {
    expect(todayPlan([], today)).toMatchObject({ top: [], overdue: [], remaining: 0, done: 0, total: 0 });
  });
  it('salutation selon l\'heure', () => {
    expect(greeting(8)).toBe('Bonjour');
    expect(greeting(14)).toBe('Bon après-midi');
    expect(greeting(20)).toBe('Bonsoir');
  });
});

describe('couleurs et thème', () => {
  it('hexToHsl', () => {
    expect(hexToHsl('#ff0000')).toEqual([0, 100, 50]);
    expect(hexToHsl('#808080')).toEqual([0, 0, 50]);
    expect(hexToHsl('bleu')).toBeNull();
  });
  it('accent Material You lisible selon le thème', () => {
    expect(accentFromHex('#6750A4', true)).toEqual([256, 45, 62]);
    expect(accentFromHex('#6750A4', false)[2]).toBe(40);
  });
  it('thème automatique', () => {
    expect(resolveTheme('auto', true)).toBe('dark');
    expect(resolveTheme('auto', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme(undefined, false)).toBe('dark');
  });
});
