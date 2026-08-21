import type { SupabaseClient } from '@supabase/supabase-js';
import { ToolError } from './errors';
import { assertOwnsManuscript } from './ownership';

export interface ConsistencyCheckInput {
  passage: string;
  depth: 'quick' | 'deep';
  chapter_range?: string;
}

interface StoryBibleRow {
  id: string;
  tier: string;
  entity_type: string | null;
  name: string;
  content: string;
  source_chapter_id: string | null;
}

// Whole-word (or whole-phrase), case-insensitive containment — the "simple
// keyword/entity cross-reference" build-plan.md scopes v1 to. The actual
// contradiction judgment is left to the assistant, which already has the
// passage in conversation; this tool's job is just to surface the right
// story-bible grounding for it to reason over.
function mentionsEntity(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i').test(text);
}

export function parseChapterRange(range: string): [number, number] {
  const match = range.match(/^\s*(\d+)\s*-\s*(\d+)\s*$/);
  if (!match) throw new ToolError(`chapter_range "${range}" must look like "1-11"`);
  const start = parseInt(match[1], 10);
  const end = parseInt(match[2], 10);
  if (start > end) throw new ToolError(`chapter_range "${range}" has a start greater than its end`);
  return [start, end];
}

export async function consistencyCheck(supabase: SupabaseClient, manuscriptId: string, writerId: string, input: ConsistencyCheckInput) {
  await assertOwnsManuscript(supabase, manuscriptId, writerId);
  if (!input.passage) throw new ToolError('passage is required');

  // quick checks chapter/arc-tier summaries only; deep also pulls global-tier canon.
  const tiers = input.depth === 'deep' ? ['chapter', 'arc', 'global'] : ['chapter', 'arc'];

  const { data: entries, error } = await supabase
    .from('story_bible_entries')
    .select('id, tier, entity_type, name, content, source_chapter_id')
    .eq('manuscript_id', manuscriptId)
    .in('tier', tiers);
  if (error) throw new ToolError(`ConsistencyCheck failed to load story bible: ${error.message}`);

  const relatedCanon = (entries ?? []).filter((entry: StoryBibleRow) => mentionsEntity(input.passage, entry.name));

  const result: Record<string, unknown> = {
    depth: input.depth,
    tiers_checked: tiers,
    related_canon: relatedCanon,
  };

  // chapter_range is ignored for quick checks per the spec, and optional even for deep.
  if (input.depth === 'deep' && input.chapter_range) {
    const [start, end] = parseChapterRange(input.chapter_range);
    const matchedNames = relatedCanon.map((entry: StoryBibleRow) => entry.name);

    const { data: chapters, error: chaptersError } = await supabase
      .from('chapters')
      .select('id, chapter_number, title')
      .eq('manuscript_id', manuscriptId)
      .gte('chapter_number', start)
      .lte('chapter_number', end);
    if (chaptersError) throw new ToolError(`ConsistencyCheck failed to load chapters: ${chaptersError.message}`);

    // Chapter text lives in chapter_bodies as of migration 0013 -- fetched here
    // as a second query keyed by the chapter ids just loaded, then joined in JS.
    const chapterIds = (chapters ?? []).map((c: { id: string }) => c.id);
    const { data: bodies, error: bodiesError } =
      chapterIds.length > 0
        ? await supabase.from('chapter_bodies').select('chapter_id, content').in('chapter_id', chapterIds)
        : { data: [] as Array<{ chapter_id: string; content: string }>, error: null };
    if (bodiesError) throw new ToolError(`ConsistencyCheck failed to load chapter text: ${bodiesError.message}`);
    const contentByChapterId = new Map((bodies ?? []).map((b: { chapter_id: string; content: string }) => [b.chapter_id, b.content]));

    result.chapters_worth_rereading = (chapters ?? [])
      .map((chapter: { id: string; chapter_number: number; title: string | null }) => ({
        chapter_number: chapter.chapter_number,
        title: chapter.title,
        matched_entities: matchedNames.filter((name) => mentionsEntity(contentByChapterId.get(chapter.id) ?? '', name)),
      }))
      .filter((chapter) => chapter.matched_entities.length > 0);
  }

  return result;
}
