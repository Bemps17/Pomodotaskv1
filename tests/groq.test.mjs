import { describe, it, expect, vi } from 'vitest';

import { parseQuickAdd, detectEisenhower, quadrantFromWords, buildGroqBody, mergeGroqResult, GROQ_SCHEMA } from '../src/core';
import { smartParse, GROQ_URL } from '../src/ai/groq.js';

// Mercredi 16 décembre 2026
const today = '2026-12-16';
const categories = ['Travail', 'Santé', 'Finances', 'Personnel', 'Sport', 'Autre'];
const opts = { today, categories };
const reply = obj => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(obj) } }] }) });
const full = (o = {}) => ({ title: 'X', dueDate: null, dueTime: null, priority: null, category: null, tags: [], recurrence: null, urgent: null, important: null, ...o });

describe('urgent / important dans le texte (analyse locale)', () => {
  it('détecte les mots et leurs négations', () => {
    expect(detectEisenhower('Payer la facture urgent')).toEqual({ urgent: true, important: null });
    expect(detectEisenhower('Rapport important pas urgent')).toEqual({ urgent: false, important: true });
    expect(detectEisenhower('Ranger le garage, pas important')).toEqual({ urgent: null, important: false });
    expect(detectEisenhower('Ranger le linge')).toEqual({ urgent: null, important: null });
    expect(detectEisenhower('Appeler la banque ASAP')).toMatchObject({ urgent: true });
  });
  it('choisit la case de la matrice', () => {
    expect(quadrantFromWords({ urgent: true, important: true }, null, today)).toBe('do');
    expect(quadrantFromWords({ urgent: false, important: true }, null, today)).toBe('plan');
    expect(quadrantFromWords({ urgent: true, important: false }, null, today)).toBe('delegate');
    expect(quadrantFromWords({ urgent: null, important: false }, null, today)).toBe('drop');
    expect(quadrantFromWords({ urgent: true, important: null }, null, today)).toBe('do');           // « urgent » seul
    expect(quadrantFromWords({ urgent: null, important: true }, '2026-12-17', today)).toBe('do');  // important + demain
    expect(quadrantFromWords({ urgent: null, important: null }, null, today)).toBeNull();
  });
  it('parseQuickAdd remplit quadrant sans toucher au titre', () => {
    expect(parseQuickAdd('Rapport important pas urgent vendredi', opts)).toMatchObject({ title: 'Rapport important pas urgent', quadrant: 'plan', dueDate: '2026-12-18' });
    expect(parseQuickAdd('Ranger le linge', opts).quadrant).toBeNull();
  });
});

describe('requête Groq', () => {
  it('schéma strict et contexte du jour', () => {
    const body = buildGroqBody('Dentiste demain', opts);
    expect(body.model).toBe('openai/gpt-oss-120b');
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(body.messages[0].content).toContain('mercredi 2026-12-16');
    expect(body.messages[0].content).toContain('Santé');
    expect(GROQ_SCHEMA.required).toEqual(Object.keys(GROQ_SCHEMA.properties));   // exigé par le mode strict
  });
});

describe('fusion de la réponse de l\'IA', () => {
  const local = parseQuickAdd('Dentiste demain 9h30 #santé', opts);
  it('garde les champs valides de l\'IA', () => {
    const r = mergeGroqResult(full({ title: 'Dentiste', dueDate: '2026-12-17', dueTime: '9:30', category: 'sante', priority: 'high', urgent: false, important: true }), local, opts);
    expect(r).toMatchObject({ title: 'Dentiste', dueDate: '2026-12-17', dueTime: '09:30', category: 'Santé', priority: 'high', quadrant: 'plan' });
  });
  it('remplace les valeurs invalides par l\'analyse locale', () => {
    const r = mergeGroqResult(full({ title: '', dueDate: '2026-02-31', dueTime: '25:00', priority: 'urgentissime', category: 'Inconnue', recurrence: 'yearly' }), local, opts);
    expect(r).toMatchObject({ title: 'Dentiste', dueDate: '2026-12-17', dueTime: '09:30', priority: null, category: 'Santé', recurrence: null });
  });
  it('réponse illisible → null', () => {
    expect(mergeGroqResult('pas du json', local, opts)).toBeNull();
  });
});

describe('smartParse (repli local)', () => {
  it('sans clé : analyse locale, aucun appel réseau', async () => {
    const fetchImpl = vi.fn();
    const r = await smartParse('Dentiste demain 9h30', { ...opts, apiKey: '', fetchImpl });
    expect(r.source).toBe('local');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('hors ligne : analyse locale', async () => {
    const fetchImpl = vi.fn();
    const r = await smartParse('Dentiste demain', { ...opts, apiKey: 'k', online: false, fetchImpl });
    expect(r.source).toBe('local');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('avec clé : appelle Groq et utilise sa réponse', async () => {
    const fetchImpl = vi.fn(async () => reply(full({ title: 'Préparer la réunion client', dueDate: '2026-12-18', dueTime: '14:00', category: 'Travail', urgent: true, important: true })));
    const r = await smartParse('faut que je prépare la réunion client vendredi après-midi vers 14h c\'est urgent', { ...opts, apiKey: 'gsk_test', fetchImpl, online: true });
    expect(r.source).toBe('ai');
    expect(r.result).toMatchObject({ title: 'Préparer la réunion client', dueDate: '2026-12-18', dueTime: '14:00', category: 'Travail', quadrant: 'do' });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(GROQ_URL);
    expect(init.headers.Authorization).toBe('Bearer gsk_test');
  });
  it('erreur HTTP : repli local avec message', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) }));
    const r = await smartParse('Dentiste demain', { ...opts, apiKey: 'mauvaise', fetchImpl, online: true });
    expect(r).toMatchObject({ source: 'local', error: 'Clé Groq refusée' });
    expect(r.result.title).toBe('Dentiste');
  });
  it('trop lent : repli local après le délai', async () => {
    const fetchImpl = vi.fn((url, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(Object.assign(new Error('abort'), { name: 'AbortError' })))));
    const r = await smartParse('Dentiste demain', { ...opts, apiKey: 'k', fetchImpl, online: true, timeoutMs: 20 });
    expect(r).toMatchObject({ source: 'local', error: 'Groq trop lent' });
  });
});
