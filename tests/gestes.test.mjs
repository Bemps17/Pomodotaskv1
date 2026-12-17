import { describe, it, expect } from 'vitest';
import { postponeToTomorrow, pickFocusTask } from '../src/core';

const now = new Date(2026, 11, 16, 10, 0);   // 16 déc. 2026
const T = (id, extra = {}) => ({ id, title: id, priority: 'med', done: false, dueDate: '2026-12-16', dueTime: null, quadrant: null, ...extra });

describe('postponeToTomorrow', () => {
  it('passe à demain sans muter la tâche et garde l\'heure', () => {
    const t = T('a', { dueTime: '09:30' });
    const r = postponeToTomorrow(t, now);
    expect(r).toMatchObject({ dueDate: '2026-12-17', dueTime: '09:30' });
    expect(t.dueDate).toBe('2026-12-16');
  });
  it('une tâche en retard ou sans date passe à demain (pas à la veille du retard)', () => {
    expect(postponeToTomorrow(T('b', { dueDate: '2026-12-01' }), now).dueDate).toBe('2026-12-17');
    expect(postponeToTomorrow(T('c', { dueDate: null }), now).dueDate).toBe('2026-12-17');
  });
  it('fin de mois et d\'année', () => {
    expect(postponeToTomorrow(T('d'), new Date(2026, 11, 31)).dueDate).toBe('2027-01-01');
  });
});

describe('pickFocusTask', () => {
  it('priorité, puis quadrant, puis échéance', () => {
    const r = pickFocusTask([
      T('moyenne-do', { quadrant: 'do' }),
      T('haute-plan', { priority: 'high', quadrant: 'plan' }),
      T('haute-do', { priority: 'high', quadrant: 'do' }),
    ], now);
    expect(r.id).toBe('haute-do');
  });
  it('à égalité, l\'échéance la plus ancienne gagne', () => {
    const r = pickFocusTask([T('récente', { quadrant: 'do' }), T('ancienne', { quadrant: 'do', dueDate: '2026-12-10' })], now);
    expect(r.id).toBe('ancienne');
  });
  it('ignore terminées, supprimées, futures et sans date', () => {
    expect(pickFocusTask([
      T('faite', { done: true }), T('supprimée', { deletedAt: '2026-12-16T08:00:00Z' }),
      T('demain', { dueDate: '2026-12-17' }), T('sans', { dueDate: null })
    ], now)).toBeNull();
  });
  it('aucune tâche : null', () => { expect(pickFocusTask([], now)).toBeNull(); });
});
