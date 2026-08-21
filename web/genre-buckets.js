// Related-genre fallback map for genre.html (RECONCILED DECISION 3, see
// CLAUDE.md): manuscripts.genre is a plain text column (no fixed
// vocabulary/schema), so this is a small client-side bucket -- niche/sub
// genre name -> broader parent genre -- used only to find a related shelf
// to show when the exact genre requested has no books yet. No database
// schema involved.
//
// Adapted from design_handoff_inkwell_platform/Genre.dc.html's hardcoded
// `genreBuckets` map (same shape), reworked from the mockup's fixed 20-book
// seed catalog toward the broader set of sub-genre labels a real serial-
// fiction platform's writers are likely to type into a freeform genre field.
// Keys and values are matched case-insensitively by lookupParentGenre().
export const GENRE_BUCKETS = {
  Wuxia: 'Fantasy',
  Xianxia: 'Fantasy',
  Cultivation: 'Fantasy',
  'Martial Arts': 'Fantasy',
  'High Fantasy': 'Fantasy',
  'Epic Fantasy': 'Fantasy',
  'Progression Fantasy': 'Fantasy',
  Mythic: 'Fantasy',
  'Magic School': 'Fantasy',
  'Dungeon Crawl': 'Fantasy',
  Immortals: 'Fantasy',
  'Gods & Demons': 'Fantasy',
  'Beast Taming': 'Fantasy',
  'Cozy Fantasy': 'Fantasy',
  'Portal Fantasy': 'Fantasy',
  Isekai: 'Sci-Fi',
  LitRPG: 'Sci-Fi',
  Cyberpunk: 'Sci-Fi',
  Steampunk: 'Sci-Fi',
  'Post-Apocalyptic': 'Sci-Fi',
  'Space Opera': 'Sci-Fi',
  Dystopian: 'Sci-Fi',
  'Cosmic Horror': 'Horror',
  Gothic: 'Horror',
  Slasher: 'Horror',
  Paranormal: 'Horror',
  Grimdark: 'Dark Fantasy',
  Revenge: 'Dark Fantasy',
  War: 'Dark Fantasy',
  Romantasy: 'Romance',
  'Slow Burn': 'Romance',
  'Enemies to Lovers': 'Romance',
  'Second Chance': 'Romance',
  Historical: 'Literary',
  'Coming of Age': 'Literary',
  Tragedy: 'Literary',
  Thriller: 'Mystery',
  'Crime': 'Mystery',
  'Detective': 'Mystery',
  'Political Intrigue': 'Fantasy',
  'Tournament Arc': 'Fantasy',
  'Found Family': 'Cozy Fantasy',
};

function normalize(name) {
  return (name || '').trim().toLowerCase();
}

/** Case-insensitive lookup of a genre's bucketed parent genre, or null if it isn't in the map (e.g. it's already a top-level genre). */
export function lookupParentGenre(genreName) {
  const target = normalize(genreName);
  if (!target) return null;
  for (const [key, parent] of Object.entries(GENRE_BUCKETS)) {
    if (normalize(key) === target) return parent;
  }
  return null;
}
