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
    expect(body.messages.at(0).role).toBe('system');
    expect(body.messages.slice(-3).map(m => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(body.model).toBe('openai/gpt-oss-120b');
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
    expect(parseAssistantResult({ tasks: [], question: 'Pour quand ?' }, opts)).toEqual({ tasks: [], question: 'Pour quand ?', choices: [] });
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

describe('pré-traitement et exemples', () => {
  it('cleanDictation enlève les tics de l\'oral et les répétitions', async () => {
    const { cleanDictation } = await import('../src/core');
    expect(cleanDictation('euh bon alors du coup je je dois faire le ménage voilà, aspirateur, , lave-vaisselle quoi'))
      .toBe('je dois faire le ménage, aspirateur, lave-vaisselle');
    expect(cleanDictation('Acheter du pain')).toBe('Acheter du pain');
  });
  it('repères de dates calculés localement', async () => {
    const { dateCalendar } = await import('../src/core');
    const c = dateCalendar('2026-12-17');   // jeudi
    expect(c).toContain('demain = 2026-12-18');
    expect(c).toContain('samedi = 2026-12-19');
    expect(c).toContain('ce week-end = 2026-12-19');
  });
  it('la requête contient les exemples (few-shot) avec des dates à jour, et le texte nettoyé', () => {
    const body = buildAssistantBody([{ role: 'user', content: 'euh bon faut que je fasse les courses' }], opts);
    const all = body.messages.map(m => m.content).join('\n');
    expect(all).toContain('Faire les courses');
    expect(all).toContain('"dueDate":"2026-12-18"');          // {J+1} remplacé
    expect(all).not.toMatch(/\{(J\+1|SAMEDI|MARDI|VENDREDI)\}/);
    expect(body.messages.at(-1).content).toBe('faut que je fasse les courses');
    expect(body.reasoning_effort).toBe('medium');
  });
  it('les exemples respectent le schéma strict', () => {
    const body = buildAssistantBody([{ role: 'user', content: 'x' }], opts);
    const examples = body.messages.filter(m => m.role === 'assistant').map(m => JSON.parse(m.content));
    const keys = Object.keys(ASSISTANT_SCHEMA.properties.tasks.items.properties).sort();
    for (const ex of examples) {
      expect(Object.keys(ex).sort()).toEqual(['choices', 'question', 'tasks']);
      ex.tasks.forEach(t => expect(Object.keys(t).sort()).toEqual(keys));
      expect(parseAssistantResult(ex, opts)).not.toBeNull();
    }
  });
  it('les réponses rapides accompagnent la question', () => {
    expect(parseAssistantResult({ question: 'Pour quand ?', choices: ['Demain', 'Demain', 'Pas de date'], tasks: [] }, opts).choices).toEqual(['Demain', 'Pas de date']);
  });
});
