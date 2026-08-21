import { describe, expect, it, vi } from 'vitest';
import { READER_TOOLS } from './schemas';
import { runReaderTool, type ReaderToolContext } from './index';
import { INKWELL_TOOLS } from '../schemas';

// A fake Supabase that records what was asked for, so these tests assert the
// tools go through the SECURITY DEFINER functions with the authenticated
// reader's own id -- the boundary, given the Worker runs as service role.
function fakeSupabase(overrides: { rpc?: unknown; readers?: unknown; reads?: unknown } = {}) {
  const calls: Array<{ kind: string; name: string; args?: unknown }> = [];
  const client = {
    calls,
    rpc: vi.fn(async (name: string, args: unknown) => {
      calls.push({ kind: 'rpc', name, args });
      return { data: overrides.rpc ?? [], error: null };
    }),
    from: vi.fn((table: string) => {
      calls.push({ kind: 'from', name: table });
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      for (const method of ['select', 'eq', 'order', 'limit']) builder[method] = vi.fn(chain);
      builder.maybeSingle = vi.fn(async () => ({ data: overrides.readers ?? null, error: null }));
      // chapter_reads resolves as a thenable at the end of the chain
      builder.then = (resolve: (v: unknown) => unknown) => resolve({ data: overrides.reads ?? [], error: null });
      return builder;
    }),
  };
  return client as unknown as ReaderToolContext['supabase'] & { calls: typeof calls };
}

const READER_ID = '11111111-2222-3333-4444-555555555555';
const STORY_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

describe('reader tool registry isolation', () => {
  it('shares no tool name with the writer registry', () => {
    const writerNames = new Set(INKWELL_TOOLS.map((t) => t.name));
    for (const tool of READER_TOOLS) {
      expect(writerNames.has(tool.name)).toBe(false);
    }
  });

  it('exposes only the four bookseller tools', () => {
    expect(READER_TOOLS.map((t) => t.name).sort()).toEqual(['CatalogFacts', 'ChapterRecap', 'ReaderShelf', 'StorefrontSearch']);
  });

  it('refuses any writer tool name outright', async () => {
    const supabase = fakeSupabase();
    for (const name of ['ManuscriptRead', 'ManuscriptWrite', 'PublishChapter', 'StoryBible']) {
      const result = await runReaderTool(name, { chapter_ref: '1' }, { supabase, readerId: READER_ID });
      expect(result.isError).toBe(true);
      expect(result.content).toContain('Unknown tool');
    }
    // Nothing should have been queried at all for an unknown tool.
    expect(supabase.calls).toHaveLength(0);
  });
});

describe('ChapterRecap access boundary', () => {
  it('always passes the authenticated reader id, never a caller-supplied one', async () => {
    const supabase = fakeSupabase({ rpc: [{ recap_chapter_number: 2, recap_title: null, recap_content: 'text' }] });
    // A model (or an injection) trying to specify someone else's reader_id.
    await runReaderTool(
      'ChapterRecap',
      { manuscript_id: STORY_ID, reader_id: '99999999-9999-9999-9999-999999999999' },
      { supabase, readerId: READER_ID },
    );
    const rpc = supabase.calls.find((c) => c.name === 'reader_recap_chapters');
    expect((rpc?.args as Record<string, unknown>).p_reader_id).toBe(READER_ID);
  });

  it('reports an empty recap as "not there yet" rather than letting the model fill it in', async () => {
    const supabase = fakeSupabase({ rpc: [] });
    const result = await runReaderTool('ChapterRecap', { manuscript_id: STORY_ID }, { supabase, readerId: READER_ID });
    expect(result.isError).toBe(false);
    const parsed = JSON.parse(result.content);
    expect(parsed.chapters).toEqual([]);
    expect(parsed.note).toMatch(/haven't reached|nothing to recap/i);
  });

  it('states the spoiler ceiling alongside returned chapters', async () => {
    const supabase = fakeSupabase({
      rpc: [
        { recap_chapter_number: 4, recap_title: 'Four', recap_content: 'd' },
        { recap_chapter_number: 3, recap_title: 'Three', recap_content: 'c' },
      ],
    });
    const result = await runReaderTool('ChapterRecap', { manuscript_id: STORY_ID }, { supabase, readerId: READER_ID });
    const parsed = JSON.parse(result.content);
    expect(parsed.spoiler_ceiling).toContain('Chapter 4');
    // The recap_ prefix is a SQL-side collision guard; the model should never see it.
    expect(parsed.chapters[0]).toHaveProperty('chapter_number', 4);
    expect(parsed.chapters[0]).not.toHaveProperty('recap_chapter_number');
  });

  it('rejects a non-uuid manuscript id instead of querying with it', async () => {
    const supabase = fakeSupabase();
    const result = await runReaderTool('ChapterRecap', { manuscript_id: "1 OR 1=1; --" }, { supabase, readerId: READER_ID });
    expect(result.isError).toBe(true);
    expect(supabase.calls).toHaveLength(0);
  });

  it('clamps the chapter count to the documented 1-5 range', async () => {
    const supabase = fakeSupabase({ rpc: [{ recap_chapter_number: 1, recap_title: null, recap_content: 'a' }] });
    await runReaderTool('ChapterRecap', { manuscript_id: STORY_ID, chapters: 500 }, { supabase, readerId: READER_ID });
    const rpc = supabase.calls.find((c) => c.name === 'reader_recap_chapters');
    expect((rpc?.args as Record<string, unknown>).p_limit).toBe(5);
  });
});

describe('StorefrontSearch', () => {
  it('clamps limit and normalises blank filters to null', async () => {
    const supabase = fakeSupabase({ rpc: [] });
    await runReaderTool('StorefrontSearch', { query: '   ', genre: '', limit: 999 }, { supabase, readerId: READER_ID });
    const args = supabase.calls.find((c) => c.name === 'reader_storefront_search')?.args as Record<string, unknown>;
    expect(args.p_query).toBeNull();
    expect(args.p_genre).toBeNull();
    expect(args.p_limit).toBe(20);
  });

  it('tells the model to admit an empty catalog rather than invent a title', async () => {
    const supabase = fakeSupabase({ rpc: [] });
    const result = await runReaderTool('StorefrontSearch', { query: 'nothing' }, { supabase, readerId: READER_ID });
    expect(JSON.parse(result.content).note).toMatch(/inventing|rather than invent/i);
  });
});

describe('CatalogFacts', () => {
  it('errors clearly when the story is not on the storefront', async () => {
    const supabase = fakeSupabase({ rpc: [] });
    const result = await runReaderTool('CatalogFacts', { manuscript_id: STORY_ID }, { supabase, readerId: READER_ID });
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/No published story/);
  });

  it('strips the facts_ prefix so the model sees plain field names', async () => {
    const supabase = fakeSupabase({ rpc: [{ facts_title: 'The Salt Road', facts_free_chapters: 3 }] });
    const result = await runReaderTool('CatalogFacts', { manuscript_id: STORY_ID }, { supabase, readerId: READER_ID });
    expect(JSON.parse(result.content)).toEqual({ title: 'The Salt Road', free_chapters: 3 });
  });
});
