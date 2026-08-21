import type { SupabaseClient } from '@supabase/supabase-js';
import { ToolError } from '../errors';

export interface ReaderToolContext {
  supabase: SupabaseClient;
  readerId: string;
}

interface ReaderToolResult {
  content: string;
  isError: boolean;
}

// Every reader tool goes through a SECURITY DEFINER function from
// 0010_reader_agent.sql rather than building its own query. The Worker holds the
// service role key, so RLS is not in play -- the published/unlocked/already-read
// predicates in those functions ARE the security boundary, and keeping them
// there means no tool can accidentally omit one.

function requireUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new ToolError(`${field} must be a valid story id (get one from StorefrontSearch or ReaderShelf)`);
  }
  return value;
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

// The SQL functions prefix their output columns (result_/facts_/recap_) to avoid
// OUT-parameter name collisions -- see the comment in 0010_reader_agent.sql.
// Stripped here so the model sees plain field names.
function stripPrefix<T extends Record<string, unknown>>(row: T, prefix: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    out[key.startsWith(prefix) ? key.slice(prefix.length) : key] = value;
  }
  return out;
}

async function storefrontSearch(input: Record<string, unknown>, ctx: ReaderToolContext) {
  const { data, error } = await ctx.supabase.rpc('reader_storefront_search', {
    p_query: typeof input.query === 'string' && input.query.trim() ? input.query.trim() : null,
    p_genre: typeof input.genre === 'string' && input.genre.trim() ? input.genre.trim() : null,
    p_limit: clamp(input.limit, 1, 20, 8),
  });
  if (error) throw new ToolError(`Search failed: ${error.message}`);
  const rows = (data ?? []) as Record<string, unknown>[];
  return {
    results: rows.map((row) => stripPrefix(row, 'result_')),
    note: rows.length === 0 ? 'Nothing on the storefront matches that. Say so rather than inventing a title.' : undefined,
  };
}

async function readerShelf(_input: Record<string, unknown>, ctx: ReaderToolContext) {
  const { data: reader, error: readerError } = await ctx.supabase
    .from('readers')
    .select('display_name, favorite_genres, pacing_preference, preferred_length, content_tolerance')
    .eq('id', ctx.readerId)
    .maybeSingle();
  if (readerError) throw new ToolError(`Couldn't load your shelf: ${readerError.message}`);

  // Reading history, scoped to this reader only. Published filter included even
  // though a read implies it was published once -- a chapter can be unpublished
  // after the fact, and the Bookseller must not discuss it if so.
  const { data: reads, error: readsError } = await ctx.supabase
    .from('chapter_reads')
    .select('first_read_at, chapters!inner(chapter_number, is_published, manuscripts!inner(id, title, genre))')
    .eq('reader_id', ctx.readerId)
    .eq('chapters.is_published', true)
    .order('first_read_at', { ascending: false })
    .limit(200);
  if (readsError) throw new ToolError(`Couldn't load your reading history: ${readsError.message}`);

  // Collapse per-chapter rows into one entry per story with a furthest-read
  // position, which is what a recommendation actually needs.
  const byStory = new Map<string, { title: string; genre: string | null; chapters_read: number; furthest_chapter: number; last_read_at: string }>();
  for (const row of reads ?? []) {
    const chapter = row.chapters as unknown as { chapter_number: number; manuscripts: { id: string; title: string; genre: string | null } };
    const story = chapter?.manuscripts;
    if (!story) continue;
    const existing = byStory.get(story.id);
    if (existing) {
      existing.chapters_read += 1;
      existing.furthest_chapter = Math.max(existing.furthest_chapter, chapter.chapter_number);
    } else {
      byStory.set(story.id, {
        title: story.title,
        genre: story.genre,
        chapters_read: 1,
        furthest_chapter: chapter.chapter_number,
        last_read_at: row.first_read_at as string,
      });
    }
  }

  return {
    preferences: {
      favorite_genres: reader?.favorite_genres ?? null,
      pacing_preference: reader?.pacing_preference ?? null,
      preferred_length: reader?.preferred_length ?? null,
      content_tolerance: reader?.content_tolerance ?? null,
      profile_complete: Boolean(reader?.favorite_genres?.length && reader?.pacing_preference),
    },
    reading: [...byStory.entries()].map(([manuscript_id, v]) => ({ manuscript_id, ...v })),
  };
}

async function chapterRecap(input: Record<string, unknown>, ctx: ReaderToolContext) {
  const manuscriptId = requireUuid(input.manuscript_id, 'manuscript_id');
  const { data, error } = await ctx.supabase.rpc('reader_recap_chapters', {
    p_reader_id: ctx.readerId,
    p_manuscript_id: manuscriptId,
    p_limit: clamp(input.chapters, 1, 5, 3),
  });
  if (error) throw new ToolError(`Couldn't fetch the recap: ${error.message}`);

  const rows = (data ?? []) as Array<{ recap_chapter_number: number }> & Record<string, unknown>[];
  if (rows.length === 0) {
    return {
      chapters: [],
      note: "You haven't read any accessible chapters of this story yet, so there's nothing to recap. Don't summarise chapters the reader hasn't reached.",
    };
  }
  return {
    chapters: rows.map((row) => stripPrefix(row, 'recap_')),
    spoiler_ceiling: `Chapter ${Math.max(...rows.map((c) => c.recap_chapter_number))} is the furthest this reader has read. Do not discuss anything beyond it.`,
  };
}

async function catalogFacts(input: Record<string, unknown>, ctx: ReaderToolContext) {
  const manuscriptId = requireUuid(input.manuscript_id, 'manuscript_id');
  const { data, error } = await ctx.supabase.rpc('reader_catalog_facts', {
    p_reader_id: ctx.readerId,
    p_manuscript_id: manuscriptId,
  });
  if (error) throw new ToolError(`Couldn't load story details: ${error.message}`);
  const rows = (data ?? []) as Record<string, unknown>[];
  if (rows.length === 0) {
    throw new ToolError('No published story with that id is on the storefront.');
  }
  return stripPrefix(rows[0], 'facts_');
}

const READER_TOOL_HANDLERS: Record<string, (input: Record<string, unknown>, ctx: ReaderToolContext) => Promise<unknown>> = {
  StorefrontSearch: storefrontSearch,
  ReaderShelf: readerShelf,
  ChapterRecap: chapterRecap,
  CatalogFacts: catalogFacts,
};

export async function runReaderTool(name: string, input: unknown, ctx: ReaderToolContext): Promise<ReaderToolResult> {
  const handler = READER_TOOL_HANDLERS[name];
  if (!handler) {
    // Reaching here would mean the model invented a tool name, or a writer tool
    // leaked into this registry. Either way it must not fall through to anything.
    return { content: JSON.stringify({ error: `Unknown tool: ${name}` }), isError: true };
  }
  try {
    const result = await handler((input ?? {}) as Record<string, unknown>, ctx);
    return { content: JSON.stringify(result), isError: false };
  } catch (err) {
    const message = err instanceof ToolError ? err.message : `Tool failed: ${(err as Error).message}`;
    return { content: JSON.stringify({ error: message }), isError: true };
  }
}
