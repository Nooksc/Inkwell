// Shared Arena bracket-eligibility rule. This is the single source of truth
// for the age threshold and the age-to-bracket computation -- both
// ArenaReadiness (feedback) and PublishChapter (the actual enforcement gate)
// must agree on this, so it must not be duplicated.
export const RISING_STARS_MAX_AGE_DAYS = 90;

export function bracketForAgeDays(ageDays: number | null): 'rising_stars' | 'champions' | null {
  if (ageDays === null) return null;
  return ageDays < RISING_STARS_MAX_AGE_DAYS ? 'rising_stars' : 'champions';
}
