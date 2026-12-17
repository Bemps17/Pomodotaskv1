import { describe, it, expect } from 'vitest';
import { isoWeek } from '../src/core';

describe('numéro de semaine ISO', () => {
  it('cas courants', () => {
    expect(isoWeek('2026-12-17')).toBe(51);
    expect(isoWeek('2026-12-14')).toBe(51);   // lundi
    expect(isoWeek('2026-12-20')).toBe(51);   // dimanche
    expect(isoWeek('2026-12-21')).toBe(52);
  });
  it('années à 53 semaines et bascule d\'année', () => {
    expect(isoWeek('2026-12-28')).toBe(53);   // 2026 commence un jeudi → 53 semaines
    expect(isoWeek('2027-01-03')).toBe(53);
    expect(isoWeek('2027-01-04')).toBe(1);
    expect(isoWeek('2024-12-30')).toBe(1);    // lundi 30/12/2024 = semaine 1 de 2025
    expect(isoWeek('2021-01-03')).toBe(53);
    expect(isoWeek('2021-01-04')).toBe(1);
  });
  it('passage à l\'heure d\'été sans décalage', () => {
    expect(isoWeek('2026-03-29')).toBe(13);
    expect(isoWeek('2026-03-30')).toBe(14);
    expect(isoWeek('2026-10-25')).toBe(43);
  });
});
