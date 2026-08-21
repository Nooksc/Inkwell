import type Anthropic from '@anthropic-ai/sdk';

export const INKWELL_TOOLS: Anthropic.Tool[] = [
  {
    name: 'ManuscriptRead',
    description:
      "Retrieves chapter or scene text from the project's manuscript storage. Every other tool that operates on a passage gets it from here first. For long chapters, use offset/limit rather than pulling the whole chapter when only a scene is needed.",
    input_schema: {
      type: 'object',
      properties: {
        chapter_ref: { type: 'string', description: "Chapter identifier or number, e.g. 'ch12' or '12'" },
        offset: { type: 'integer', description: 'Optional word offset to start from, for long chapters' },
        limit: { type: 'integer', description: 'Optional word count limit' },
      },
      required: ['chapter_ref'],
      additionalProperties: false,
    },
  },
  {
    name: 'ManuscriptWrite',
    description:
      'Creates a new chapter or scene with generated content. Fails if chapter_ref already exists — use ManuscriptEdit for existing chapters instead. Always show the writer the drafted content before or as part of writing it.',
    input_schema: {
      type: 'object',
      properties: {
        chapter_ref: { type: 'string', description: 'New chapter identifier, must not already exist' },
        content: { type: 'string', description: 'The drafted chapter or scene content' },
      },
      required: ['chapter_ref', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'ManuscriptEdit',
    description:
      'Applies a precise, targeted revision to existing chapter text. Must be preceded by a ManuscriptRead of the same chapter in this conversation. old_text must match the existing chapter content exactly and uniquely — if it is not unique, provide more surrounding context rather than guessing.',
    input_schema: {
      type: 'object',
      properties: {
        chapter_ref: { type: 'string', description: 'Chapter identifier to edit, must already exist and have been read this session' },
        old_text: { type: 'string', description: 'Exact existing text to replace; must be unique within the chapter' },
        new_text: { type: 'string', description: 'Replacement text' },
      },
      required: ['chapter_ref', 'old_text', 'new_text'],
      additionalProperties: false,
    },
  },
  {
    name: 'StoryBible',
    description:
      "Reads and writes entries in the project's living story bible — hierarchical memory at four tiers: scene (current page context, ephemeral), chapter (running per-chapter summary), arc (summary spanning bundled chapters), and global (persistent facts: character sheets, world rules, faction relationships). Always check before introducing a new named entity that might already exist — start at tier global, then narrow to chapter/arc for recent-context nuance. Write access requires writer confirmation before persisting new canon: draft with propose_entry and show it, only call save_entry once the writer has confirmed.",
    input_schema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['get', 'search', 'propose_entry', 'save_entry'],
          description:
            'get retrieves a known entry by name; search finds entries matching a query; propose_entry drafts new canon for writer approval; save_entry persists an approved entry',
        },
        tier: {
          type: 'string',
          enum: ['scene', 'chapter', 'arc', 'global'],
          description: 'Which memory tier to query or write. Default to the shallowest tier likely to answer the question; escalate only if it does not.',
        },
        entity_type: {
          type: 'string',
          enum: ['character', 'location', 'faction', 'event', 'artifact', 'rule'],
        },
        name: { type: 'string', description: 'Name of the entity, required for get/save_entry' },
        query: { type: 'string', description: 'Free-text search query, used with action=search' },
        content: { type: 'string', description: 'Entry content, required for propose_entry/save_entry' },
      },
      required: ['action', 'tier'],
      additionalProperties: false,
    },
  },
  {
    name: 'ConsistencyCheck',
    description:
      "Checks a passage against the story bible's hierarchical memory for continuity errors: contradicted facts, timeline conflicts, out-of-character behavior, or repeated reveals. Run after drafting any scene with plot-relevant reveals. depth: \"quick\" checks chapter/arc-tier summaries only — fast, sufficient for most scenes. depth: \"deep\" also pulls global-tier facts and, if chapter_range is given, flags specific prior chapters worth a manual reread — reserve deep for reveals that plausibly touch long-buried setup. Does not auto-correct the manuscript — surfaces conflicts for the writer/assistant to resolve.",
    input_schema: {
      type: 'object',
      properties: {
        passage: { type: 'string', description: 'The text to check for continuity issues' },
        depth: {
          type: 'string',
          enum: ['quick', 'deep'],
          description: 'quick checks chapter/arc-tier summaries; deep also scans global-tier canon and flags prior chapters for reread. Default quick.',
        },
        chapter_range: {
          type: 'string',
          description: "Optional chapter range to narrow a deep check against, e.g. '1-11'. Ignored for quick checks.",
        },
      },
      required: ['passage', 'depth'],
      additionalProperties: false,
    },
  },
  {
    name: 'VoiceMatch',
    description:
      "Analyzes an existing passage's prose voice (sentence rhythm, diction, POV handling, dialogue style) so newly generated continuations match rather than drift. Use before continuing existing prose with new scenes or chapters. Do not use for revising existing prose with no new content — that's PolishPass. Do not use when drafting something wholly new from an outline with no existing prose to match.",
    input_schema: {
      type: 'object',
      properties: {
        sample_text: { type: 'string', description: "Representative passage(s) of the writer's existing prose to analyze" },
        target_length: {
          type: 'string',
          enum: ['short_story', 'chapter', 'scene'],
          description: 'Scope the voice profile is being matched for',
        },
      },
      required: ['sample_text'],
      additionalProperties: false,
    },
  },
  {
    name: 'PolishPass',
    description:
      'Revises existing prose at the line level — word choice, rhythm, redundancy, clarity, dialogue-tag variety — without introducing new plot content, dialogue substance, or scene structure. Never add new information, reveals, or beats during a polish pass. scope controls invasiveness: light touches only clear issues, line reworks sentence-level craft throughout, full also flags structural issues for review without necessarily rewriting them. Preserve the passage\'s established voice — this refines craft, it does not homogenize style.',
    input_schema: {
      type: 'object',
      properties: {
        passage: { type: 'string', description: 'The existing prose to revise' },
        scope: { type: 'string', enum: ['light', 'line', 'full'], description: 'How invasive the polish pass should be' },
        focus: {
          type: 'string',
          enum: ['prose_craft', 'dialogue', 'pacing_flags', 'all'],
          description: 'Optional area to concentrate on. Defaults to all.',
        },
      },
      required: ['passage', 'scope'],
      additionalProperties: false,
    },
  },
  {
    name: 'LoreIngest',
    description:
      "Ingests a large pasted reference document (a world guide, style bible, prior-work lore, research notes) into the project's lore library. Use when a writer pastes something reference-shaped rather than manuscript-shaped. Ingested lore is searchable but distinct from the story bible's global tier: lore is source material the writer supplied, not confirmed in-story canon — don't treat everything in it as automatically true in-story. After ingesting, offer to promote specific facts into the story bible's global tier if the writer confirms they're canon.",
    input_schema: {
      type: 'object',
      properties: {
        document_text: { type: 'string', description: 'The pasted reference document to ingest' },
        document_type: {
          type: 'string',
          enum: ['worldbuilding', 'style_guide', 'prior_work_lore', 'research_notes', 'other'],
        },
      },
      required: ['document_text', 'document_type'],
      additionalProperties: false,
    },
  },
  {
    name: 'ConceiveAssist',
    description:
      'Open-ended brainstorming for premise, worldbuilding, and structure in the Conceive view — before anything is firm enough to outline. Produces options and questions, not manuscript prose. Use when a writer is exploring rather than committing. Output should be genuinely generative (multiple distinct directions), not a single leading answer. Once ideas firm into a sequence of concrete beats, hand off to OutlineTrack rather than continuing to brainstorm indefinitely.',
    input_schema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'The open-ended creative question or seed the writer is exploring' },
        focus_area: { type: 'string', enum: ['premise', 'worldbuilding', 'character', 'structure', 'theme'] },
        breadth: {
          type: 'string',
          enum: ['few_deep', 'many_shallow'],
          description: 'few_deep returns 2-3 fully developed directions; many_shallow returns a wider spread of quick options',
        },
      },
      required: ['prompt', 'focus_area'],
      additionalProperties: false,
    },
  },
  {
    name: 'OutlineTrack',
    description:
      'Creates and updates a structured outline for multi-chapter or multi-scene work, tracking status per beat. Use for any request spanning more than one scene; skip for single-scene requests. Mark a beat complete only once the scene is drafted to the writer\'s satisfaction. Each call replaces the manuscript\'s whole outline with the given beats, in order.',
    input_schema: {
      type: 'object',
      properties: {
        beats: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              content: { type: 'string', minLength: 1 },
              status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
              chapter_target: { type: 'string' },
            },
            required: ['content', 'status'],
            additionalProperties: false,
          },
        },
      },
      required: ['beats'],
      additionalProperties: false,
    },
  },
  {
    name: 'GenreCalibrate',
    description:
      'Applies genre-specific conventions (pacing norms, trope awareness, chapter-hook expectations for serials, content-warning conventions) to drafting or feedback. Use when the writer names a genre or when genre is clearly established by the manuscript. Surface genre conventions as options, not mandates — writers can and should subvert tropes deliberately.',
    input_schema: {
      type: 'object',
      properties: {
        genre: { type: 'string', description: "e.g. 'progression fantasy', 'cozy mystery', 'litRPG', 'literary fiction'" },
        format: { type: 'string', enum: ['novel', 'short_story', 'serial_chapter'] },
        request: { type: 'string', enum: ['pacing_check', 'trope_reference', 'chapter_hook_review', 'content_warning_review'] },
      },
      required: ['genre', 'format', 'request'],
      additionalProperties: false,
    },
  },
  {
    name: 'ArenaReadiness',
    description:
      "Evaluates a chapter against the specific mechanics of Inkwell's Arena before the writer submits it — bracket eligibility, hook strength, and pacing relative to competing serials. Rising Stars (books under 90 days old) rewards strong early hooks and momentum over polish; Champions faces more established competition where consistency across many chapters counts as much as any single hook. The tool returns the book's real eligible bracket computed from its first-publish date — if that doesn't match the requested bracket, say so rather than giving feedback framed around the wrong bracket's norms. This is not a promise of leaderboard placement, and you should say so if the writer frames it that way. Use sparingly and only near actual submission — writers can over-optimize for hooks at the expense of the story's actual shape.",
    input_schema: {
      type: 'object',
      properties: {
        chapter_text: { type: 'string', description: 'The chapter text to evaluate before Arena submission' },
        bracket: {
          type: 'string',
          enum: ['rising_stars', 'champions'],
          description: 'Rising Stars = book under 90 days old; Champions = established competition. Determines which norms feedback is measured against.',
        },
        focus: { type: 'string', enum: ['ending_hook', 'pacing', 'tension_curve', 'overall'] },
      },
      required: ['chapter_text', 'bracket'],
      additionalProperties: false,
    },
  },
  {
    name: 'ContentRating',
    description:
      'Suggests content warnings and an age rating for a chapter or book, for storefront metadata and legal-compliance purposes. This produces a SUGGESTION for the writer to confirm, not a final legal determination — say so rather than implying the output is authoritative. Run proactively before a first publish if the chapter contains plausible warning-worthy content (graphic violence, sexual content, self-harm, drug use) and no rating has been set yet. Ratings should be specific ("depicts on-page torture in the final scene") rather than vague ("dark themes"), since vague tags neither help a reader decide nor satisfy a compliance requirement. This tool does not save the rating — the writer must confirm and save it in the Studio before PublishChapter will succeed.',
    input_schema: {
      type: 'object',
      properties: {
        chapter_ref: { type: 'string', description: 'Chapter to rate, if pulling from manuscript storage' },
        passage: { type: 'string', description: 'Alternative to chapter_ref: raw text to rate directly' },
        request: { type: 'string', enum: ['suggest_warnings', 'suggest_age_rating', 'both'] },
      },
      required: ['request'],
      additionalProperties: false,
    },
  },
  {
    name: 'PublishChapter',
    description:
      'Moves a chapter from private draft to the public storefront, and optionally submits it to the Arena. The consequential, external-facing action in the pipeline — treat it like a git push, not a save. NEVER call without an explicit publish/post/release/submit request from the writer; finishing a draft or a polish pass is not by itself a request to publish. Publishing requires a writer-confirmed content rating to already exist — if it does not, this call will fail, so run ContentRating and have the writer confirm the rating first. If arena_submit is true, arena_bracket must match the book\'s actual age (Rising Stars only for books under 90 days old). This tool does not un-publish; a retraction request needs the same level of explicit confirmation publishing did.',
    input_schema: {
      type: 'object',
      properties: {
        chapter_ref: { type: 'string', description: 'Chapter to publish' },
        paywall_tier: { type: 'string', description: "Writer-configured unlock tier, or 'free'" },
        arena_submit: { type: 'boolean', description: 'Whether to also submit this chapter to the Arena' },
        arena_bracket: {
          type: 'string',
          enum: ['rising_stars', 'champions'],
          description: "Required if arena_submit is true; must match the book's actual age",
        },
      },
      required: ['chapter_ref', 'paywall_tier'],
      additionalProperties: false,
    },
  },
];

export type StudioView = 'conceive' | 'draft' | 'polish' | 'publish';

// Per docs/ai-writing-assistant-system-prompt.md "Working across Conceive,
// Draft, and Polish": Conceive never generates manuscript prose, Draft is
// the only view that creates wholly new scenes, Polish only revises what's
// already on the page. Restricting the tool list per view enforces that
// structurally rather than relying on the system prompt alone.
const BASE_VIEW_TOOLS = ['ManuscriptRead', 'StoryBible', 'ConsistencyCheck', 'LoreIngest'];
const VIEW_TOOL_NAMES: Record<StudioView, string[]> = {
  conceive: [...BASE_VIEW_TOOLS, 'ConceiveAssist', 'OutlineTrack', 'GenreCalibrate'],
  draft: [...BASE_VIEW_TOOLS, 'VoiceMatch', 'ManuscriptWrite', 'GenreCalibrate'],
  // ArenaReadiness, ContentRating and PublishChapter are all near-submission
  // actions on finished prose, so they belong with Polish rather than Draft.
  polish: [...BASE_VIEW_TOOLS, 'PolishPass', 'ManuscriptEdit', 'GenreCalibrate', 'ArenaReadiness', 'ContentRating', 'PublishChapter'],
  // The Publisher agent (docs/agents/publisher.md) is the imprint editor: it
  // judges whether work is ready to ship and then ships it. Deliberately built
  // from scratch rather than BASE_VIEW_TOOLS, because LoreIngest mutates the
  // story bible -- the editor reads and assesses, it never edits the work. That
  // boundary between the Writer and Publisher agents is enforced here, in the
  // tool list, not in prompt language a model could talk itself around.
  publish: [
    'ManuscriptRead',
    'StoryBible',
    'ConsistencyCheck',
    'GenreCalibrate',
    'ContentRating',
    'ArenaReadiness',
    'PublishChapter',
  ],
};

export function toolsForView(view: StudioView): Anthropic.Tool[] {
  const names = VIEW_TOOL_NAMES[view];
  return INKWELL_TOOLS.filter((tool) => names.includes(tool.name));
}
