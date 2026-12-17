import { describe, it, expect } from 'vitest';

import { mergeSync, parseSyncFile, buildSyncFile, normalizeTask, SYNC_FORMAT } from '../src/core';

const T = (id, updatedAt, extra = {}) => normalizeTask({ id, title: id, updatedAt, ...extra });
const data = (tasks = [], completionDates = []) => ({ tasks, notes: [], sessions: [], completionDates });
const NOW = Date.parse('2026-12-17T12:00:00Z');

describe('synchro : fusion entre deux appareils', () => {
  it('premier appareil : tout part vers le fichier, rien ne revient', () => {
    const r = mergeSync(data([T('a', '2026-12-17T10:00:00Z')]), null, NOW);
    expect(r.toRemote).toBe(true);
    expect(r.counts).toEqual({ received: 0, sent: 1 });
    expect(r.toLocal.tasks).toEqual([]);
  });
  it('la version la plus récente gagne, dans les deux sens', () => {
    const local = data([T('a', '2026-12-17T10:00:00Z', { title: 'local' }), T('b', '2026-12-17T11:00:00Z', { title: 'local B' })]);
    const remote = data([T('a', '2026-12-17T11:30:00Z', { title: 'distant' }), T('b', '2026-12-17T09:00:00Z', { title: 'vieux B' }), T('c', '2026-12-17T08:00:00Z')]);
    const r = mergeSync(local, remote, NOW);
    expect(r.toLocal.tasks.map(t => t.id).sort()).toEqual(['a', 'c']);
    expect(r.merged.tasks.find(t => t.id === 'a').title).toBe('distant');
    expect(r.merged.tasks.find(t => t.id === 'b').title).toBe('local B');
    expect(r.toRemote).toBe(true);           // b est plus récent ici
  });
  it('une suppression se propage au lieu de faire réapparaître la tâche', () => {
    const local = data([T('a', '2026-12-17T10:00:00Z')]);
    const remote = data([T('a', '2026-12-17T11:00:00Z', { deletedAt: '2026-12-17T11:00:00Z' })]);
    const r = mergeSync(local, remote, NOW);
    expect(r.toLocal.tasks[0]).toMatchObject({ id: 'a', deletedAt: '2026-12-17T11:00:00.000Z' });
    expect(r.toRemote).toBe(false);
  });
  it('déjà à jour des deux côtés : aucune écriture', () => {
    const same = data([T('a', '2026-12-17T10:00:00Z')], ['2026-12-16']);
    const r = mergeSync(same, JSON.parse(JSON.stringify(same)), NOW);
    expect(r).toMatchObject({ toRemote: false, completionDatesChanged: false, counts: { received: 0, sent: 0 } });
  });
  it('fusion commutative : les deux appareils convergent', () => {
    const A = data([T('a', '2026-12-17T10:00:00Z', { title: 'A1' }), T('x', '2026-12-17T07:00:00Z')], ['2026-12-15']);
    const B = data([T('a', '2026-12-17T10:30:00Z', { title: 'A2' }), T('y', '2026-12-17T07:30:00Z')], ['2026-12-16']);
    const ab = mergeSync(A, B, NOW).merged, ba = mergeSync(B, A, NOW).merged;
    const key = d => JSON.stringify({ t: [...d.tasks].sort((p, q) => p.id.localeCompare(q.id)), c: d.completionDates });
    expect(key(ab)).toBe(key(ba));
    expect(ab.completionDates).toEqual(['2026-12-15', '2026-12-16']);
  });
  it('les suppressions de plus de 30 jours disparaissent du fichier', () => {
    const old = T('z', '2026-10-01T00:00:00Z', { deletedAt: '2026-10-01T00:00:00Z' });
    const r = mergeSync(data([]), data([old]), NOW);
    expect(r.merged.tasks).toEqual([]);
    expect(r.toRemote).toBe(true);
  });
});

describe('fichier de synchro', () => {
  it('aller-retour', () => {
    const f = buildSyncFile(data([T('a', '2026-12-17T10:00:00Z')], ['2026-12-16']), 'web-1', '2026-12-17T12:00:00.000Z');
    expect(f).toMatchObject({ format: SYNC_FORMAT, version: 1, device: 'web-1' });
    expect(parseSyncFile(JSON.stringify(f))).toMatchObject({ tasks: [{ id: 'a' }], completionDates: ['2026-12-16'] });
  });
  it('refuse un fichier d\'un autre format, d\'une version future ou illisible', () => {
    expect(parseSyncFile('{oups')).toBeNull();
    expect(parseSyncFile({ tasks: [] })).toBeNull();
    expect(parseSyncFile({ format: SYNC_FORMAT, version: 99, tasks: [] })).toBeNull();
  });
  it('ignore les éléments sans id', () => {
    expect(parseSyncFile({ format: SYNC_FORMAT, version: 1, tasks: [{ title: 'x' }, null, { id: 'ok', title: 'ok' }] }).tasks.map(t => t.id)).toEqual(['ok']);
  });
});
