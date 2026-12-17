// Assistant du bouton + : dictées réalistes (tics de l'oral, listes, dates, priorités, questions).
// 1) repli local (sans clé) ; 2) réponses de l'IA simulées telles que Groq les renvoie ;
// 3) facultatif : vrai appel Groq si GROQ_API_KEY est défini (jamais en CI, la clé n'est jamais commitée).
import { describe, it, expect, vi } from 'vitest';
import { cleanDictation, localPlan } from '../src/core';
import { assistantPlan } from '../src/ai/groq.js';

const opts = { today: '2026-12-17', categories: ['Travail', 'Santé', 'Personnel', 'Maison', 'Autre'] };   // jeudi
const plan = d => localPlan(cleanDictation(d), opts);
const reply = obj => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(obj) } }] }) });
const T = (o = {}) => ({ title: 'X', subtasks: [], dueDate: null, dueTime: null, priority: null, category: null, tags: [], recurrence: null, urgent: null, important: null, notes: '', ...o });

describe('dictées réalistes, sans IA (repli local)', () => {
  it('ménage avec sous-tâches et jour, malgré les « euh, bon alors, du coup »', () => {
    const [t] = plan('Euh bon alors du coup faut que je fasse le ménage samedi : passer l\'aspirateur, vider le lave-vaisselle, changer les draps et nettoyer la salle de bain').tasks;
    expect(t).toMatchObject({ title: 'Faire le ménage', dueDate: '2026-12-19',
      subtasks: ['Passer l\'aspirateur', 'Vider le lave-vaisselle', 'Changer les draps', 'Nettoyer la salle de bain'] });
  });
  it('liste de courses : « et puis des pommes » donne « Pommes »', () => {
    expect(plan('Liste de courses : pain, lait, euh, des œufs, du beurre et puis des pommes').tasks[0])
      .toMatchObject({ title: 'Liste de courses', subtasks: ['Pain', 'Lait', 'Œufs', 'Beurre', 'Pommes'] });
  });
  it('liste dictée à la ligne', () => {
    expect(plan('Ménage\naspirateur\nlave-vaisselle\nlinge').tasks[0]).toMatchObject({ title: 'Ménage', subtasks: ['Aspirateur', 'Lave-vaisselle', 'Linge'] });
  });
  it('« c\'est urgent » : retiré du titre, priorité haute, quadrant « à faire »', () => {
    expect(plan('Faut que j\'appelle le garagiste demain à 9h c\'est urgent').tasks[0])
      .toMatchObject({ title: 'Appeler le garagiste', dueDate: '2026-12-18', dueTime: '09:00', priority: 'high', quadrant: 'do' });
  });
  it('« avant vendredi, c\'est important » : date lue, pas de « avant » orphelin', () => {
    expect(plan('Rappelle-moi de payer la facture d\'électricité avant vendredi, c\'est important').tasks[0])
      .toMatchObject({ title: 'Payer la facture d\'électricité', dueDate: '2026-12-18', priority: 'high' });
  });
  it('« c\'est pas urgent » ne monte pas la priorité', () => {
    expect(plan('Trier les photos de vacances, c\'est pas urgent').tasks[0]).toMatchObject({ title: 'Trier les photos de vacances', priority: null });
  });
  it('réunion avec jour, heure et étapes', () => {
    expect(plan('Préparer la réunion de lundi 14h : relire le compte rendu, faire les slides, envoyer l\'ordre du jour').tasks[0])
      .toMatchObject({ title: 'Préparer la réunion', dueDate: '2026-12-21', dueTime: '14:00', subtasks: ['Relire le compte rendu', 'Faire les slides', 'Envoyer l\'ordre du jour'] });
  });
  it('récurrence dite à l\'oral', () => {
    expect(plan('Je dois sortir les poubelles tous les mardis').tasks[0]).toMatchObject({ title: 'Sortir les poubelles', recurrence: 'weekly', dueDate: '2026-12-22' });
  });
});

describe('dictées réalistes, réponses de l\'IA simulées', () => {
  it('question avec réponses rapides, puis plan final au 2e tour', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(reply({ question: 'Pour quand, le ménage ?', choices: ['Aujourd\'hui', 'Demain', 'Ce week-end'],
        tasks: [T({ title: 'Faire le ménage', subtasks: ['Aspirateur', 'Lave-vaisselle'] })] }))
      .mockResolvedValueOnce(reply({ question: null, choices: [],
        tasks: [T({ title: 'Faire le ménage', dueDate: '2026-12-19', category: 'maison', subtasks: ['Aspirateur', 'Lave-vaisselle'] })] }));
    const h1 = [{ role: 'user', content: 'euh faut que je fasse le ménage, aspirateur et lave-vaisselle' }];
    const r1 = await assistantPlan(h1, { ...opts, apiKey: 'k', fetchImpl, online: true });
    expect(r1).toMatchObject({ source: 'ai', plan: { question: 'Pour quand, le ménage ?', choices: ['Aujourd\'hui', 'Demain', 'Ce week-end'] } });
    expect(r1.debug.sent).not.toMatch(/euh/);   // la dictée est nettoyée avant l'envoi
    const r2 = await assistantPlan([...h1, { role: 'assistant', content: r1.debug.raw }, { role: 'user', content: 'Ce week-end' }], { ...opts, apiKey: 'k', fetchImpl, online: true });
    expect(r2.plan).toMatchObject({ question: null, tasks: [{ title: 'Faire le ménage', dueDate: '2026-12-19', category: 'Maison', subtasks: ['Aspirateur', 'Lave-vaisselle'] }] });
    const body = JSON.parse(fetchImpl.mock.calls[1][1].body);
    expect(body.messages.at(-1).content).toContain('Ce week-end');
  });
  it('plusieurs tâches dans une dictée, priorité et Eisenhower', async () => {
    const fetchImpl = vi.fn(async () => reply({ question: null, choices: [], tasks: [
      T({ title: 'Appeler le garage', subtasks: ['Prendre RDV révision'] }),
      T({ title: 'Payer la facture EDF', dueDate: '2026-12-18', priority: 'high', urgent: true, important: true })] }));
    const r = await assistantPlan([{ role: 'user', content: 'appeler le garage pour la révision et payer la facture EDF avant vendredi c\'est urgent' }], { ...opts, apiKey: 'k', fetchImpl, online: true });
    expect(r.plan.tasks).toHaveLength(2);
    expect(r.plan.tasks[1]).toMatchObject({ priority: 'high', quadrant: 'do', dueDate: '2026-12-18' });
  });
  it('date inventée par le modèle (30 février) ignorée, le reste gardé', async () => {
    const fetchImpl = vi.fn(async () => reply({ question: null, choices: [], tasks: [T({ title: 'Dentiste', dueDate: '2026-02-30', dueTime: '25:00' })] }));
    const r = await assistantPlan([{ role: 'user', content: 'dentiste' }], { ...opts, apiKey: 'k', fetchImpl, online: true });
    expect(r.plan.tasks[0]).toMatchObject({ title: 'Dentiste', dueDate: null, dueTime: null });
  });
  it('réponse tronquée → repli local, sans perdre la dictée', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"tasks":[{"title":"Cour' } }] }) }));
    const r = await assistantPlan([{ role: 'user', content: 'courses : pain, lait et puis des pommes' }], { ...opts, apiKey: 'k', fetchImpl, online: true });
    expect(r).toMatchObject({ source: 'local', error: 'Réponse Groq illisible', plan: { tasks: [{ title: 'Courses', subtasks: ['Pain', 'Lait', 'Pommes'] }] } });
  });
});

// Vrai appel : GROQ_API_KEY=gsk_… npx vitest run tests/assistant-dictees.test.mjs
const KEY = process.env.GROQ_API_KEY;
describe.skipIf(!KEY)('vrai appel Groq (facultatif)', () => {
  const today = new Date().toISOString().slice(0, 10);
  const ask = text => assistantPlan([{ role: 'user', content: text }], { categories: opts.categories, today, apiKey: KEY, online: true, allowQuestion: false });
  it('ménage → une tâche avec sous-tâches', async () => {
    const r = await ask('euh bon faut que je fasse le ménage : aspirateur, lave-vaisselle et changer les draps');
    expect(r.source).toBe('ai');
    expect(r.plan.tasks.length).toBeGreaterThanOrEqual(1);
    expect(r.plan.tasks[0].subtasks.length).toBeGreaterThanOrEqual(3);
  }, 30000);
  it('courses → une liste, pas une tâche par article', async () => {
    const r = await ask('liste de courses pain, lait, œufs, beurre et pommes');
    expect(r.source).toBe('ai');
    expect(r.plan.tasks).toHaveLength(1);
    expect(r.plan.tasks[0].subtasks.length).toBeGreaterThanOrEqual(5);
  }, 30000);
  it('demain 9h urgent → date, heure, priorité', async () => {
    const r = await ask('faut que j\'appelle le garagiste demain à 9h c\'est urgent');
    const d = new Date(); d.setDate(d.getDate() + 1);
    expect(r.plan.tasks[0]).toMatchObject({ dueDate: d.toISOString().slice(0, 10), dueTime: '09:00', priority: 'high' });
  }, 30000);
});
