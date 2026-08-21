import { describe, it, expect, vi } from 'vitest';
import { consistencyCheck, parseChapterRange } from './consistencyCheck';
import { ToolError } from './errors';

describe('parseChapterRange', () => {
  it('parses a valid range', () => {
    expect(parseChapterRange('1-11')).toEqual([1, 11]);
    expect(parseChapterRange(' 3 - 7 ')).toEqual([3, 7]);
  });

  it('throws on malformed input', () => {
    expect(() => parseChapterRange('abc')).toThrow(ToolError);
  });

  it('throws when the start is greater than the end', () => {
    expect(() => parseChapterRange('11-1')).toThrow(ToolError);
  });
});

// Chapter text moved out of `chapters` into `chapter_bodies` in migration 0013
// (closing the paywall hole where `content` was directly selectable). These
// tests exist specifically to prove the deep + chapter_range path -- which
// joins the two tables in JS -- still matches entities against the right
// chapter's actual text, since nothing previously exercised this branch at all.
function fakeSupabase(tables: {
  manuscripts?: unknown;
  story_bible_entries?: Array<Record<string, unknown>>;
  chapters?: Array<{ id: string; chapter_number: number; title: string | null }>;
  chapter_bodies?: Array<{ chapter_id: string; content: string }>;
}) {
  return {
    from: vi.fn((table: string) => {
      if (table === 'manuscripts') {
        const builder: Record<string, unknown> = {};
        builder.select = vi.fn(() => builder);
        builder.eq = vi.fn(() => builder);
        builder.maybeSingle = vi.fn(async () => ({ data: tables.manuscripts ?? { id: 'm1' }, error: null }));
        return builder;
      }
      if (table === 'story_bible_entries') {
        const builder: Record<string, unknown> = {};
        builder.select = vi.fn(() => builder);
        builder.eq = vi.fn(() => builder);
        builder.in = vi.fn(async () => ({ data: tables.story_bible_entries ?? [], error: null }));
        return builder;
      }
      if (table === 'chapters') {
        const builder: Record<string, unknown> = {};
        builder.select = vi.fn(() => builder);
        builder.eq = vi.fn(() => builder);
        builder.gte = vi.fn(() => builder);
        builder.lte = vi.fn(async () => ({ data: tables.chapters ?? [], error: null }));
        return builder;
      }
      if (table === 'chapter_bodies') {
        const builder: Record<string, unknown> = {};
        builder.select = vi.fn(() => builder);
        builder.in = vi.fn(async (_col: string, ids: string[]) => ({
          data: (tables.chapter_bodies ?? []).filter((b) => ids.includes(b.chapter_id)),
          error: null,
        }));
        return builder;
      }
      throw new Error(`fakeSupabase: unexpected table "${table}"`);
    }),
  } as never;
}

describe('consistencyCheck deep + chapter_range (chapter_bodies join)', () => {
  it('matches an entity against the chapter that actually contains it, not any chapter', async () => {
    const supabase = fakeSupabase({
      story_bible_entries: [{ id: 'e1', tier: 'global', entity_type: 'character', name: 'Mira', content: 'x', source_chapter_id: null }],
      chapters: [
        { id: 'ch1', chapter_number: 1, title: 'Opening' },
        { id: 'ch2', chapter_number: 2, title: 'The Letter' },
      ],
      chapter_bodies: [
        { chapter_id: 'ch1', content: 'A quiet morning with no one mentioned.' },
        { chapter_id: 'ch2', content: 'Mira read the letter twice.' },
      ],
    });

    const result = (await consistencyCheck(supabase, 'm1', 'w1', {
      passage: 'Mira looked up.',
      depth: 'deep',
      chapter_range: '1-2',
    })) as { chapters_worth_rereading: Array<{ chapter_number: number; matched_entities: string[] }> };

    expect(result.chapters_worth_rereading).toHaveLength(1);
    expect(result.chapters_worth_rereading[0].chapter_number).toBe(2);
    expect(result.chapters_worth_rereading[0].matched_entities).toEqual(['Mira']);
  });

  it('does not crash and returns no matches when the range has no chapters', async () => {
    const supabase = fakeSupabase({
      story_bible_entries: [{ id: 'e1', tier: 'global', entity_type: 'character', name: 'Mira', content: 'x', source_chapter_id: null }],
      chapters: [],
    });

    const result = (await consistencyCheck(supabase, 'm1', 'w1', {
      passage: 'Mira looked up.',
      depth: 'deep',
      chapter_range: '5-9',
    })) as { chapters_worth_rereading: unknown[] };

    expect(result.chapters_worth_rereading).toEqual([]);
  });

  it('skips the chapter_range branch entirely for quick checks', async () => {
    const supabase = fakeSupabase({ story_bible_entries: [] });
    const result = (await consistencyCheck(supabase, 'm1', 'w1', {
      passage: 'anything',
      depth: 'quick',
      chapter_range: '1-2',
    })) as Record<string, unknown>;

    expect(result.chapters_worth_rereading).toBeUndefined();
    expect(result.tiers_checked).toEqual(['chapter', 'arc']);
  });
});
