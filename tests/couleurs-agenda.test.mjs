import { describe, it, expect } from 'vitest';
import { eventColor } from '../src/core';

describe('eventColor', () => {
  it('traduit le colorId de Google', () => {
    expect(eventColor({ colorId: '6' })).toBe('#f4511e');
  });
  it('reprend la couleur donnée par Android', () => {
    expect(eventColor({ color: '#F4511E' })).toBe('#f4511e');
  });
  it('ignore l\'absence de couleur et les valeurs inconnues', () => {
    expect(eventColor({})).toBe('');
    expect(eventColor({ color: null })).toBe('');
    expect(eventColor({ color: '#00000000' })).toBe('');
    expect(eventColor({ colorId: '99' })).toBe('');
    expect(eventColor({ colorId: 'toString' })).toBe('');
    expect(eventColor({ color: 'red;background:url(x)' })).toBe('');
  });
});
