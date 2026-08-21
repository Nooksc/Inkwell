import { describe, it, expect } from 'vitest';
import { bracketForAgeDays, RISING_STARS_MAX_AGE_DAYS } from './arenaEligibility';

// This is the single source of truth for the age threshold shared by
// ArenaReadiness (feedback) and PublishChapter (the actual enforcement gate),
// per arenaEligibility.ts's own header comment -- yet it had no direct test
// of its own, only indirect coverage via publishChapter.test.ts at ages of
// 0, 10, and 91 days. Nothing pinned down the exact boundary (90 is the
// first "champions" day, not 91) or the null/negative edge cases.
describe('bracketForAgeDays', () => {
  it('returns rising_stars for a brand-new book (age 0)', () => {
    expect(bracketForAgeDays(0)).toBe('rising_stars');
  });

  it('returns rising_stars for ages under the threshold', () => {
    expect(bracketForAgeDays(RISING_STARS_MAX_AGE_DAYS - 1)).toBe('rising_stars');
  });

  it('returns champions exactly at the threshold (boundary is exclusive)', () => {
    expect(bracketForAgeDays(RISING_STARS_MAX_AGE_DAYS)).toBe('champions');
  });

  it('returns champions for ages well past the threshold', () => {
    expect(bracketForAgeDays(RISING_STARS_MAX_AGE_DAYS + 1)).toBe('champions');
    expect(bracketForAgeDays(1000)).toBe('champions');
  });

  it('returns null when age is null (manuscript never published)', () => {
    expect(bracketForAgeDays(null)).toBeNull();
  });

  it('treats a negative age (e.g. clock skew) as rising_stars rather than throwing', () => {
    expect(bracketForAgeDays(-1)).toBe('rising_stars');
  });
});
