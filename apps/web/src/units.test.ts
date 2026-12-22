import { describe, expect, it } from 'vitest';
import { withUnit } from './units';

describe('units (1.27)', () => {
  it('1.27: puts a unit where people write it', () => {
    expect(withUnit('5', '£')).toBe('£5');
    expect(withUnit('-5', '€')).toBe('-€5');
    expect(withUnit('5', '%')).toBe('5%');
    expect(withUnit('5', 'days')).toBe('5 days');
    expect(withUnit('5', 'GBP')).toBe('5 GBP');
    expect(withUnit('5', null)).toBe('5');
    expect(withUnit('', '£')).toBe('');
  });
});
