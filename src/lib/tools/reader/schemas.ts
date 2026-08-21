import type Anthropic from '@anthropic-ai/sdk';

// The Reader agent's tools -- docs/agents/reader.md. Deliberately a separate
// registry from INKWELL_TOOLS with nothing shared: the writer tools can read
// drafts and mutate manuscripts, and there must be no code path by which a
// reader-facing request reaches one of them.
export const READER_TOOLS: Anthropic.Tool[] = [
  {
    name: 'StorefrontSearch',
    description:
      "Searches Inkwell's storefront for published stories by title, premise, or genre. Use this to find candidates before recommending anything -- never recommend a story you have not confirmed exists here. Only published work is visible.",
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Free-text search over title, premise and genre' },
        genre: { type: 'string', description: 'Exact genre filter, e.g. "serial fantasy"' },
        limit: { type: 'integer', description: 'Maximum results, 1-20 (default 8)' },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'ReaderShelf',
    description:
      "Retrieves this reader's own shelf: their saved preferences (genres, pacing, length, content tolerance) and which stories and chapters they have read, including how far into each story they are. Call this before making personalised recommendations so they are grounded in the reader's actual history rather than guesses.",
    input_schema: {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'ChapterRecap',
    description:
      "Retrieves the text of chapters this reader has ALREADY READ in a story, most recent first, so you can remind them what happened. Returns nothing for chapters they haven't reached, haven't unlocked, or that aren't published -- this is a hard boundary, not a preference. Use it to answer 'what happened last chapter?' or 'remind me who this character is'.",
    input_schema: {
      type: 'object',
      properties: {
        manuscript_id: { type: 'string', description: 'The story to recap, from StorefrontSearch or ReaderShelf' },
        chapters: { type: 'integer', description: 'How many of the most recently read chapters to retrieve, 1-5 (default 3)' },
      },
      required: ['manuscript_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'CatalogFacts',
    description:
      "Public storefront metadata for one story: chapter count, how many chapters are free, total length, content rating and warnings, when it started and last updated, and how far this reader has got. Contains no chapter text. Use it to answer questions about a story's shape or commitment before a reader starts it.",
    input_schema: {
      type: 'object',
      properties: {
        manuscript_id: { type: 'string', description: 'The story to describe' },
      },
      required: ['manuscript_id'],
      additionalProperties: false,
    },
  },
];
