import { describe, it, expect } from 'vitest';
import { onAccentColor, ON_ACCENT_DARK } from '../src/core';

describe('onAccentColor', () => {
  it('encre sombre sur un orange vif', () => {
    expect(onAccentColor(24, 100, 50)).toBe(ON_ACCENT_DARK);
  });
  it('blanc sur un violet foncé', () => {
    expect(onAccentColor(270, 60, 35)).toBe('#fff');
  });
});
