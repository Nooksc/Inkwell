// Genre-tag picker groups for the Studio's Conceive view. Adapted from
// design_handoff_inkwell_platform/Writer-Studio.dc.html's hardcoded
// `tagGroups` (same shape/labels) -- the mockup's own taxonomy, not a new
// invention. Tags picked here are the writer's genre/tag choices for the
// manuscript: they save into the real `tags` / `manuscript_tags` tables
// (see saveManuscriptTags() in app.js), same mechanism the old free-text
// tags field used, just picked from a fixed list instead of typed.
export const TAG_GROUPS = [
  {
    group: 'Core genre',
    tags: [
      'Wuxia', 'Xianxia', 'Cultivation', 'Martial Arts', 'Fantasy', 'High Fantasy', 'Dark Fantasy',
      'Epic Fantasy', 'Progression Fantasy', 'LitRPG', 'Isekai', 'Sci-Fi', 'Cyberpunk', 'Steampunk',
      'Horror', 'Mystery', 'Thriller', 'Romance', 'Romantasy', 'Historical', 'Literary',
    ],
  },
  {
    group: 'Setting & tone',
    tags: [
      'Ancient China', 'Imperial Court', 'Sect Politics', 'Wandering Swordsman', 'Grimdark', 'Gothic',
      'Cosmic Horror', 'Cozy', 'Mythic', 'Post-Apocalyptic', 'Magic School', 'Dungeon Crawl', 'Immortals',
      'Gods & Demons', 'Beast Taming', 'Low Magic', 'Hard Magic System',
    ],
  },
  {
    group: 'Story shape',
    tags: [
      'Slow Burn', 'Weak to Strong', 'Revenge', 'Political Intrigue', 'Coming of Age', 'Tournament Arc',
      'Found Family', 'Enemies to Lovers', 'Redemption', 'Tragedy', 'War', 'Heist', 'Survival', 'Serial',
      'Completed',
    ],
  },
  {
    group: 'Cast & POV',
    tags: [
      'Female Lead', 'Male Lead', 'Ensemble Cast', 'Anti-Hero', 'Overpowered MC', 'Underdog MC',
      'Multiple POV', 'First Person', 'Morally Grey Cast',
    ],
  },
];

export const MAX_GENRE_TAGS = 5;

// Story bible "boxes" for the Conceive view's 6-panel grid. Each box is
// persisted as a single story_bible_entries row at tier "global" (see
// storyBible.ts's saveEntry -- global-tier entries are amended in place, one
// row per name), name = the box's `key` below, entity_type left null since
// none of "premise"/"genre & tone"/"length & chapters" fit the tool's fixed
// entity_type enum (character/location/faction/event/artifact/rule) --
// entity_type is optional on story_bible_entries for exactly this reason.
// Draft view's "mood backdrop" (Writer-Studio.dc.html lines 391-397,
// moodBuckets): a radial-gradient wash behind the line editor, chosen by
// whichever selected genre tag matches first. Colors/tag lists copied
// verbatim from the mockup's Component.
export const MOOD_BUCKETS = [
  {
    key: 'wuxia',
    label: 'Wuxia — ink-wash valleys',
    tags: ['Wuxia', 'Xianxia', 'Cultivation', 'Martial Arts', 'Ancient China', 'Imperial Court', 'Sect Politics', 'Wandering Swordsman', 'Immortals', 'Gods & Demons', 'Beast Taming'],
    bg: 'radial-gradient(ellipse at 15% 15%, rgba(125,145,120,0.20), transparent 55%), radial-gradient(ellipse at 85% 85%, rgba(90,115,140,0.18), transparent 60%), #16223a',
  },
  {
    key: 'fantasy',
    label: 'Fantasy — horizon and old gold',
    tags: ['Fantasy', 'High Fantasy', 'Dark Fantasy', 'Epic Fantasy', 'Progression Fantasy', 'LitRPG', 'Isekai', 'Mythic', 'Magic School', 'Dungeon Crawl', 'Low Magic', 'Hard Magic System'],
    bg: 'radial-gradient(ellipse at 20% 10%, rgba(201,162,75,0.18), transparent 55%), radial-gradient(ellipse at 80% 90%, rgba(60,90,120,0.2), transparent 60%), #16223a',
  },
  {
    key: 'horror',
    label: 'Horror — cold vignette',
    tags: ['Horror', 'Grimdark', 'Gothic', 'Cosmic Horror', 'Post-Apocalyptic', 'Tragedy'],
    bg: 'radial-gradient(ellipse at 50% 0%, rgba(30,50,50,0.35), transparent 60%), radial-gradient(ellipse at 50% 100%, rgba(0,0,0,0.45), transparent 70%), #16223a',
  },
  {
    key: 'romance',
    label: 'Romance — streetlight dusk',
    tags: ['Romance', 'Romantasy', 'Enemies to Lovers', 'Slow Burn'],
    bg: 'radial-gradient(ellipse at 25% 25%, rgba(179,49,44,0.16), transparent 55%), radial-gradient(ellipse at 75% 75%, rgba(140,90,130,0.18), transparent 60%), #16223a',
  },
  {
    key: 'scifi',
    label: 'Sci-Fi — cyan grid',
    tags: ['Sci-Fi', 'Cyberpunk', 'Steampunk'],
    bg: 'radial-gradient(ellipse at 20% 20%, rgba(90,180,190,0.18), transparent 55%), radial-gradient(ellipse at 80% 80%, rgba(150,90,190,0.16), transparent 60%), #16223a',
  },
];

export function getMood(tags) {
  for (const tag of tags) {
    const bucket = MOOD_BUCKETS.find((b) => b.tags.includes(tag));
    if (bucket) return bucket;
  }
  return { key: 'default', label: 'Ink on paper', bg: '#16223a' };
}

export const BIBLE_FIELDS = [
  { key: 'premise', label: 'Premise', placeholder: "What happens, and what's at stake for whom?" },
  { key: 'genre', label: 'Genre & Tone', placeholder: 'Genre, sub-genre, and how it should feel to read.' },
  { key: 'length', label: 'Length & Chapters', placeholder: 'How many chapters, how many words each, how it is split into parts.' },
  { key: 'cast', label: 'Cast — People', placeholder: 'Main characters: name, role, what they want, how they speak.' },
  { key: 'world', label: 'World, Places & Races', placeholder: 'Where it happens, who lives there, what each people is known for.' },
  { key: 'rules', label: 'Systems & Rules', placeholder: 'Cultivation, magic, power, technology — and the limits your agents must never break.' },
];
