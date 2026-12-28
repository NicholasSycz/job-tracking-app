import { describe, expect, it } from 'vitest';
import { recentJobDate } from '../src/shared/dates';

describe('recent jobs', () => {
  it('uses calendar days even just after local midnight', () => {
    const now = new Date(2026, 2, 9, 0, 5);
    expect(recentJobDate('2026-03-09', now)).toBe('Today');
    expect(recentJobDate('2026-03-08', now)).toBe('Yesterday');
    expect(recentJobDate('2026-03-06', now)).toBe('3 days ago');
    expect(recentJobDate('2026-03-01', now)).toBe('Mar 1');
    expect(recentJobDate('2026-03-10', now)).toBe('Mar 10');
  });
});
