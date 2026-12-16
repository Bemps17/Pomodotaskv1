import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { marked } from 'marked';
import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';

const core = createRequire(import.meta.url)('../core.js');
const {
  addDays, dateKey, toStamp, normalizeTask, normalizeNote, normalizeSession,
  mergeById, isExpiredTombstone, validateImportData, autoQuadrant, nextOccurrenceDate, safeMarkdown
} = core;

describe('dates', () => {
  it('ajoute des jours en passant les fins de mois et d\'année', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('dateKey suit le jour local', () => {
    expect(dateKey(new Date(2026, 11, 16, 23, 59))).toBe('2026-12-16');
  });
  it('toStamp convertit les anciens formats en ISO', () => {
    expect(toStamp('2026-12-16')).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(toStamp(0)).toBe('1970-01-01T00:00:00.000Z');
    expect(toStamp('pas une date')).toBeNull();
    expect(toStamp(undefined, 'x')).toBe('x');
  });
});

describe('récurrence', () => {
  it('quotidienne et hebdo', () => {
    expect(nextOccurrenceDate('2026-12-16', 'daily')).toBe('2026-12-17');
    expect(nextOccurrenceDate('2026-12-16', 'weekly')).toBe('2026-12-23');
  });
  it('lun → ven saute le week-end', () => {
    expect(nextOccurrenceDate('2026-12-18', 'weekdays')).toBe('2026-12-21'); // vendredi → lundi
    expect(nextOccurrenceDate('2026-12-19', 'weekdays')).toBe('2026-12-21'); // samedi → lundi
  });
  it('mensuelle garde le jour ou prend le dernier jour du mois', () => {
    expect(nextOccurrenceDate('2026-01-15', 'monthly')).toBe('2026-02-15');
    expect(nextOccurrenceDate('2026-01-31', 'monthly')).toBe('2026-02-28');
    expect(nextOccurrenceDate('2028-01-31', 'monthly')).toBe('2028-02-29');
  });
  it('rythme inconnu → null', () => {
    expect(nextOccurrenceDate('2026-01-15', 'yearly')).toBeNull();
  });
});

describe('matrice d\'Eisenhower automatique', () => {
  const today = '2026-12-16';
  it('priorité haute + échéance proche = Faire maintenant', () => {
    expect(autoQuadrant({ priority: 'high', dueDate: '2026-12-17' }, today)).toBe('do');
  });
  it('priorité haute sans urgence = Planifier', () => {
    expect(autoQuadrant({ priority: 'high', dueDate: '2026-12-25' }, today)).toBe('plan');
    expect(autoQuadrant({ priority: 'high', dueDate: null }, today)).toBe('plan');
  });
  it('urgent mais pas important = Déléguer, sinon Plus tard', () => {
    expect(autoQuadrant({ priority: 'med', dueDate: '2026-12-10' }, today)).toBe('delegate');
    expect(autoQuadrant({ priority: 'low', dueDate: null }, today)).toBe('drop');
  });
});

describe('normalisation', () => {
  it('complète une tâche minimale et corrige les valeurs invalides', () => {
    const t = normalizeTask({ id: 1, title: 'A', priority: 'urgent', dueDate: '16/12/2026', recurrence: 'yearly', quadrant: 'x' });
    expect(t).toMatchObject({ id: '1', title: 'A', priority: 'med', dueDate: null, recurrence: null, quadrant: null, deletedAt: null });
    expect(t.updatedAt).toMatch(/T/);
  });
  it('reprend updatedAt des anciennes notes (date seule) en horodatage ISO', () => {
    const n = normalizeNote({ id: 'n', title: 'x', createdAt: '2026-01-01', updatedAt: '2026-02-03' });
    expect(n.updatedAt).toBe(toStamp('2026-02-03'));
  });
  it('sans updatedAt, une tâche prend sa date de création', () => {
    expect(normalizeTask({ id: 't', title: 'x', createdAt: '2025-05-05' }).updatedAt).toBe(toStamp('2025-05-05'));
  });
  it('garde la suppression logique', () => {
    expect(normalizeTask({ id: 't', title: 'x', deletedAt: '2026-12-01T10:00:00.000Z' }).deletedAt).toBe('2026-12-01T10:00:00.000Z');
  });
  it('les sessions prennent leur heure comme updatedAt', () => {
    expect(normalizeSession({ id: 's', ts: 1000 }).updatedAt).toBe('1970-01-01T00:00:01.000Z');
  });
  it('supprime les sous-tâches vides', () => {
    expect(normalizeTask({ id: 't', title: 'x', subtasks: [{ text: ' ' }, { text: 'ok', done: 1 }] }).subtasks)
      .toEqual([expect.objectContaining({ text: 'ok', done: true })]);
  });
});

describe('fusion pour la synchro', () => {
  const a = { id: '1', title: 'local', updatedAt: '2026-12-16T10:00:00.000Z' };
  const b = { id: '1', title: 'distant', updatedAt: '2026-12-16T11:00:00.000Z' };
  it('la version la plus récente gagne', () => {
    expect(mergeById([a], [b])[0].title).toBe('distant');
    expect(mergeById([b], [a])[0].title).toBe('distant');
  });
  it('une suppression plus récente gagne aussi', () => {
    const del = { ...a, updatedAt: '2026-12-16T12:00:00.000Z', deletedAt: '2026-12-16T12:00:00.000Z' };
    expect(mergeById([b], [del])[0].deletedAt).toBeTruthy();
  });
  it('ajoute les éléments absents', () => {
    expect(mergeById([a], [{ id: '2', updatedAt: a.updatedAt }])).toHaveLength(2);
  });
  it('efface les suppressions de plus de 30 jours seulement', () => {
    const now = Date.parse('2026-12-16T00:00:00Z');
    expect(isExpiredTombstone({ deletedAt: '2026-11-01T00:00:00Z' }, now)).toBe(true);
    expect(isExpiredTombstone({ deletedAt: '2026-12-10T00:00:00Z' }, now)).toBe(false);
    expect(isExpiredTombstone({ deletedAt: null }, now)).toBe(false);
  });
});

describe('validation d\'import', () => {
  it('accepte un export valide', () => {
    expect(validateImportData({ tasks: [{ id: '1', title: 'a' }], notes: [{ id: 'n', content: 'x' }], sessions: [] })).toEqual([]);
  });
  it('refuse les formats invalides', () => {
    expect(validateImportData(null)).not.toEqual([]);
    expect(validateImportData([])).not.toEqual([]);
    expect(validateImportData({ tasks: {} })).toContain('"tasks" doit être un tableau');
    expect(validateImportData({ tasks: [null] })).toHaveLength(1);
    expect(validateImportData({ notes: [{ id: 'n' }] })).toHaveLength(1);
  });
});

describe('Markdown sûr', () => {
  const { window } = new JSDOM('');
  const libs = { marked, DOMPurify: createDOMPurify(window) };
  it('garde la mise en forme', () => {
    expect(safeMarkdown('**gras** [lien](https://exemple.fr)', libs)).toContain('<strong>gras</strong>');
  });
  it('retire scripts et gestionnaires d\'événements', () => {
    const html = safeMarkdown('<img src=x onerror="alert(1)"><script>alert(2)</script>[x](javascript:alert(3))', libs);
    expect(html).not.toMatch(/onerror|<script|javascript:/i);
  });
  it('sans DOMPurify, affiche le texte brut échappé', () => {
    expect(safeMarkdown('<b>x</b>', { marked })).toBe('&lt;b&gt;x&lt;/b&gt;');
  });
});
