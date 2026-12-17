import { describe, it, expect, vi } from 'vitest';

import { localPlan, parseAssistantResult, buildAssistantBody, ASSISTANT_SCHEMA } from '../src/core';
import { assistantPlan } from '../src/ai/groq.js';

const opts = { today: '2026-12-17', categories: ['Travail', 'Santé', 'Personnel', 'Autre'] };
const reply = obj => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(obj) } }] }) });
const T = (o = {}) => ({ title: 'X', subtasks: [], dueDate: null, dueTime: null, priority: null, category: null, tags: [], recurrence: null, urgent: null, important: null, notes: '', ...o });

describe('découpage local (sans IA)', () => {
  it('« titre : a, b et c » → une tâche et ses sous-tâches, sans les mots de remplissage', () => {
    const [t] = localPlan('Bon alors faut que je fasse le ménage : aspirateur, lave-vaisselle et ranger le linge', opts).tasks;
    expect(t).toMatchObject({ title: 'Faire le ménage', subtasks: ['Aspirateur', 'Lave-vaisselle', 'Ranger le linge'] });
  });
  it('liste à la ligne, avec date et heure dans le titre', () => {
    const [t] = localPlan('Faire les courses demain 10h\npain\nlait, œufs et beurre', opts).tasks;
    expect(t).toMatchObject({ title: 'Faire les courses', dueDate: '2026-12-18', dueTime: '10:00', subtasks: ['Pain', 'Lait', 'Œufs', 'Beurre'] });
  });
  it('« courses pain, lait, beurre » sur une ligne', () => {
    expect(localPlan('courses pain, lait, beurre', opts).tasks[0]).toMatchObject({ title: 'Courses', subtasks: ['Pain', 'Lait', 'Beurre'] });
  });
  it('une tâche simple reste simple', () => {
    expect(localPlan('Appeler le dentiste demain 9h', opts).tasks[0]).toMatchObject({ title: 'Appeler le dentiste', dueTime: '09:00', subtasks: [] });
  });
  it('texte vide → rien', () => {
    expect(localPlan('   ', opts)).toEqual({ tasks: [], question: null });
  });
});

describe('réponse de l\'IA', () => {
  it('schéma strict : tous les champs requis', () => {
    const item = ASSISTANT_SCHEMA.properties.tasks.items;
    expect(item.required.sort()).toEqual(Object.keys(item.properties).sort());
    expect(ASSISTANT_SCHEMA.required.sort()).toEqual(Object.keys(ASSISTANT_SCHEMA.properties).sort());
  });
  it('la requête contient la conversation et interdit les questions après 2 tours', () => {
    const body = buildAssistantBody([{ role: 'user', content: 'ménage' }, { role: 'assistant', content: 'Pour quand ?' }, { role: 'user', content: 'samedi' }], { ...opts, allowQuestion: false });
    expect(body.messages.map(m => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(body.messages[0].content).toContain('toujours null');
    expect(body.response_format.json_schema.strict).toBe(true);
  });
  it('valide chaque tâche : dates fausses ignorées, catégorie retrouvée, Eisenhower', () => {
    const plan = parseAssistantResult({ question: null, tasks: [
      T({ title: 'faire les courses', subtasks: ['pain', 'lait', 'pain', ''], dueDate: '2026-12-19', category: 'personnel', urgent: true, important: true }),
      T({ title: 'Rapport', dueDate: '2026-02-31', dueTime: '25:00', priority: 'urgentissime' }),
      T({ title: '' })
    ] }, opts);
    expect(plan.tasks).toHaveLength(2);
    expect(plan.tasks[0]).toMatchObject({ title: 'Faire les courses', subtasks: ['Pain', 'Lait'], dueDate: '2026-12-19', category: 'Personnel', quadrant: 'do' });
    expect(plan.tasks[1]).toMatchObject({ dueDate: null, dueTime: null, priority: null });
  });
  it('question seule acceptée, réponse vide ou illisible refusée', () => {
    expect(parseAssistantResult({ tasks: [], question: 'Pour quand ?' }, opts)).toEqual({ tasks: [], question: 'Pour quand ?' });
    expect(parseAssistantResult({ tasks: [], question: null }, opts)).toBeNull();
    expect(parseAssistantResult('oups', opts)).toBeNull();
  });
});

describe('assistantPlan', () => {
  const history = [{ role: 'user', content: 'Ménage : aspirateur, lave-vaisselle' }];
  it('sans clé : découpage local, aucun appel', async () => {
    const fetchImpl = vi.fn();
    const r = await assistantPlan(history, { ...opts, apiKey: '', fetchImpl });
    expect(r.source).toBe('local');
    expect(r.plan.tasks[0].subtasks).toEqual(['Aspirateur', 'Lave-vaisselle']);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('avec clé : plan de l\'IA, question comprise', async () => {
    const fetchImpl = vi.fn(async () => reply({ question: 'Pour quel jour ?', tasks: [T({ title: 'Ménage', subtasks: ['Aspirateur', 'Lave-vaisselle'] })] }));
    const r = await assistantPlan(history, { ...opts, apiKey: 'k', fetchImpl, online: true });
    expect(r).toMatchObject({ source: 'ai', plan: { question: 'Pour quel jour ?', tasks: [{ title: 'Ménage', subtasks: ['Aspirateur', 'Lave-vaisselle'] }] } });
  });
  it('erreur Groq : repli local avec le message', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 429, json: async () => ({}) }));
    const r = await assistantPlan(history, { ...opts, apiKey: 'k', fetchImpl, online: true });
    expect(r).toMatchObject({ source: 'local', error: 'Quota Groq atteint' });
  });
});
