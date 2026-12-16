import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const { parseQuickAdd } = createRequire(import.meta.url)('../core.js');
// Mercredi 16 décembre 2026
const opts = { today: '2026-12-16', categories: ['Travail', 'Santé', 'Finances', 'Personnel', 'Sport', 'Autre'] };
const p = text => parseQuickAdd(text, opts);

describe('saisie rapide', () => {
  it('l\'exemple complet', () => {
    expect(p('Dentiste demain 9h30 #santé !haute tous les mois')).toEqual({
      title: 'Dentiste', dueDate: '2026-12-17', dueTime: '09:30', priority: 'high',
      category: 'Santé', tags: [], recurrence: 'monthly'
    });
  });
  it('texte simple : rien n\'est deviné', () => {
    expect(p('Acheter 2 pains')).toMatchObject({ title: 'Acheter 2 pains', dueDate: null, dueTime: null, priority: null, recurrence: null });
  });
  it('heures', () => {
    expect(p('Appeler Paul à 14h')).toMatchObject({ title: 'Appeler Paul', dueDate: '2026-12-16', dueTime: '14:00' });
    expect(p('Réunion 10:00')).toMatchObject({ dueTime: '10:00' });
    expect(p('Déjeuner midi')).toMatchObject({ title: 'Déjeuner', dueTime: '12:00' });
    expect(p('Dîner ce soir')).toMatchObject({ title: 'Dîner', dueDate: '2026-12-16', dueTime: '19:00' });
    expect(p('Truc 25h')).toMatchObject({ title: 'Truc 25h', dueTime: null });
  });
  it('jours relatifs', () => {
    expect(p('Pain aujourd\'hui').dueDate).toBe('2026-12-16');
    expect(p('Pain demain').dueDate).toBe('2026-12-17');
    expect(p('Pain après-demain').dueDate).toBe('2026-12-18');
    expect(p('Rdv dans 3 jours').dueDate).toBe('2026-12-19');
    expect(p('Rdv dans 2 semaines').dueDate).toBe('2026-12-30');
    expect(p('Rdv dans 2 mois').dueDate).toBe('2027-02-16');
  });
  it('jours de la semaine : toujours le prochain', () => {
    expect(p('Courses samedi')).toMatchObject({ title: 'Courses', dueDate: '2026-12-19' });
    expect(p('Point mercredi').dueDate).toBe('2026-12-23');
    expect(p('Réunion lundi prochain #travail')).toMatchObject({ title: 'Réunion', dueDate: '2026-12-21', category: 'Travail' });
    expect(p('Vacances à la mer').dueDate).toBeNull();
  });
  it('dates', () => {
    expect(p('Rapport le 12/01').dueDate).toBe('2027-01-12');
    expect(p('Rapport 20/12').dueDate).toBe('2026-12-20');
    expect(p('Rapport 12/01/2028').dueDate).toBe('2028-01-12');
    expect(p('Anniv Marie 3 mars')).toMatchObject({ title: 'Anniv Marie', dueDate: '2027-03-03' });
    expect(p('Noël 25 déc.').dueDate).toBe('2026-12-25');
    expect(p('Point le 5').dueDate).toBe('2027-01-05');
    expect(p('Point le 20').dueDate).toBe('2026-12-20');
    expect(p('Vacances 31/02')).toMatchObject({ title: 'Vacances 31/02', dueDate: null });
  });
  it('priorités', () => {
    expect(p('A !haute').priority).toBe('high');
    expect(p('A !h').priority).toBe('high');
    expect(p('A !!!').priority).toBe('high');
    expect(p('A !!').priority).toBe('med');
    expect(p('A !basse').priority).toBe('low');
    expect(p('Bonjour!').title).toBe('Bonjour!');
  });
  it('catégories et tags', () => {
    expect(p('Footing #sport #matin')).toMatchObject({ title: 'Footing', category: 'Sport', tags: ['matin'] });
    expect(p('Facture #FINANCES')).toMatchObject({ category: 'Finances' });
  });
  it('répétitions', () => {
    expect(p('Lire chaque jour')).toMatchObject({ title: 'Lire', recurrence: 'daily', dueDate: '2026-12-16' });
    expect(p('Standup en semaine 9h15')).toMatchObject({ title: 'Standup', recurrence: 'weekdays', dueTime: '09:15' });
    expect(p('Sport tous les mardis 18h')).toMatchObject({ title: 'Sport', recurrence: 'weekly', dueDate: '2026-12-22', dueTime: '18:00' });
    expect(p('Ménage toutes les semaines')).toMatchObject({ recurrence: 'weekly' });
    expect(p('Loyer le 1er tous les mois')).toMatchObject({ title: 'Loyer', recurrence: 'monthly', dueDate: '2027-01-01' });
  });
  it('« en semaine » saisi un week-end commence lundi', () => {
    expect(parseQuickAdd('Standup en semaine', { today: '2026-12-19' }).dueDate).toBe('2026-12-21');
  });
});
