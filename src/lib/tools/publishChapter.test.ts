import { describe, it, expect, vi } from 'vitest';
import { publishChapter } from './publishChapter';
import { ToolError } from './errors';

// Mirrors the fakeSupabase chainable-builder pattern from consistencyCheck.test.ts.
// publishChapter touches three tables: `manuscripts` (twice -- once for the
// ownership check via assertOwnsManuscript, once for first_published_at),
// `chapters` (fetch + update), and `content_ratings` (fetch). The gate this
// tool enforces is CLAUDE.md's non-negotiable ACL content-rating check, so
// these tests exist to pin that behavior down with a regression net.
function fakeSupabase(opts: {
  ownsManuscript?: boolean;
  manuscript?: { first_published_at: string | null };
  chapter?: { id: string; is_published: boolean } | null;
  rating?: { age_rating: string; warnings: string[]; writer_confirmed: boolean } | null;
  updateChapterError?: string;
  updateManuscriptError?: string;
  followers?: Array<{ reader_id: string }>;
}) {
  const updateChapterCalls: Array<Record<string, unknown>> = [];
  const updateManuscriptCalls: Array<Record<string, unknown>> = [];
  const notificationInserts: Array<Record<string, unknown>> = [];

  return {
    from: vi.fn((table: string) => {
      if (table === 'manuscripts') {
        const builder: Record<string, unknown> = {};
        builder.select = vi.fn(() => builder);
        builder.eq = vi.fn(() => builder);
        builder.maybeSingle = vi.fn(async () => ({
          data: opts.ownsManuscript === false ? null : { id: 'm1' },
          error: null,
        }));
        builder.single = vi.fn(async () => ({
          data: opts.manuscript ?? { first_published_at: null },
          error: null,
        }));
        builder.update = vi.fn((patch: Record<string, unknown>) => {
          updateManuscriptCalls.push(patch);
          const updBuilder: Record<string, unknown> = {};
          updBuilder.eq = vi.fn(async () => ({
            error: opts.updateManuscriptError ? { message: opts.updateManuscriptError } : null,
          }));
          return updBuilder;
        });
        return builder;
      }
      if (table === 'chapters') {
        const builder: Record<string, unknown> = {};
        builder.select = vi.fn(() => builder);
        builder.eq = vi.fn(() => builder);
        builder.maybeSingle = vi.fn(async () => ({
          data: opts.chapter === undefined ? { id: 'ch1', is_published: false } : opts.chapter,
          error: null,
        }));
        builder.update = vi.fn((patch: Record<string, unknown>) => {
          updateChapterCalls.push(patch);
          const updBuilder: Record<string, unknown> = {};
          updBuilder.eq = vi.fn(async () => ({
            error: opts.updateChapterError ? { message: opts.updateChapterError } : null,
          }));
          return updBuilder;
        });
        return builder;
      }
      if (table === 'content_ratings') {
        const builder: Record<string, unknown> = {};
        builder.select = vi.fn(() => builder);
        builder.eq = vi.fn(() => builder);
        builder.maybeSingle = vi.fn(async () => ({
          data: opts.rating === undefined ? { age_rating: 'PG', warnings: [], writer_confirmed: true } : opts.rating,
          error: null,
        }));
        return builder;
      }
      if (table === 'follows') {
        const builder: Record<string, unknown> = {};
        builder.select = vi.fn(() => builder);
        builder.eq = vi.fn(async () => ({ data: opts.followers ?? [], error: null }));
        return builder;
      }
      if (table === 'notifications') {
        const builder: Record<string, unknown> = {};
        builder.insert = vi.fn(async (rows: Array<Record<string, unknown>>) => {
          notificationInserts.push(...rows);
          return { error: null };
        });
        return builder;
      }
      throw new Error(`fakeSupabase: unexpected table "${table}"`);
    }),
    _calls: { updateChapterCalls, updateManuscriptCalls, notificationInserts },
  };
}

const MANUSCRIPT_ID = 'm1';
const WRITER_ID = 'w1';

describe('publishChapter -- paywall_tier gate', () => {
  it('throws when paywall_tier is missing', async () => {
    const supabase = fakeSupabase({});
    await expect(
      publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, {
        chapter_ref: 'ch3',
        paywall_tier: undefined as unknown as string,
      }),
    ).rejects.toThrow(ToolError);
  });

  it('throws when paywall_tier is blank', async () => {
    const supabase = fakeSupabase({});
    await expect(
      publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, { chapter_ref: 'ch3', paywall_tier: '   ' }),
    ).rejects.toThrow(ToolError);
  });
});

describe('publishChapter -- chapter lookup', () => {
  it('throws when the chapter does not exist', async () => {
    const supabase = fakeSupabase({ chapter: null });
    await expect(
      publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, { chapter_ref: 'ch3', paywall_tier: 'free' }),
    ).rejects.toThrow(ToolError);
  });
});

describe('publishChapter -- content rating gate (CLAUDE.md ACL rail)', () => {
  it('throws when no content_ratings row exists', async () => {
    const supabase = fakeSupabase({ rating: null });
    await expect(
      publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, { chapter_ref: 'ch3', paywall_tier: 'free' }),
    ).rejects.toThrow(/no content rating/);
  });

  it('throws when the rating exists but writer_confirmed is false', async () => {
    const supabase = fakeSupabase({ rating: { age_rating: 'PG', warnings: [], writer_confirmed: false } });
    await expect(
      publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, { chapter_ref: 'ch3', paywall_tier: 'free' }),
    ).rejects.toThrow(/hasn't confirmed/);
  });
});

describe('publishChapter -- arena bracket validation', () => {
  it('throws when arena_submit is true but arena_bracket is missing', async () => {
    const supabase = fakeSupabase({});
    await expect(
      publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, { chapter_ref: 'ch3', paywall_tier: 'free', arena_submit: true }),
    ).rejects.toThrow(/arena_bracket is required/);
  });

  it("rejects an arena_bracket mismatch against the book's real age", async () => {
    const ninetyOneDaysAgo = new Date(Date.now() - 91 * 86_400_000).toISOString();
    const supabase = fakeSupabase({ manuscript: { first_published_at: ninetyOneDaysAgo } });
    await expect(
      publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, {
        chapter_ref: 'ch3',
        paywall_tier: 'free',
        arena_submit: true,
        arena_bracket: 'rising_stars',
      }),
    ).rejects.toThrow(/Arena bracket mismatch/);
  });

  it('accepts an arena_bracket that matches the computed eligible bracket', async () => {
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000).toISOString();
    const supabase = fakeSupabase({ manuscript: { first_published_at: tenDaysAgo } });
    const result = (await publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, {
      chapter_ref: 'ch3',
      paywall_tier: 'free',
      arena_submit: true,
      arena_bracket: 'rising_stars',
    })) as { arena_bracket: string; arena_submitted: boolean };

    expect(result.arena_bracket).toBe('rising_stars');
    expect(result.arena_submitted).toBe(true);
  });

  it('treats a first publish as day 0, so only rising_stars is accepted', async () => {
    const supabase = fakeSupabase({ manuscript: { first_published_at: null } });
    const result = (await publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, {
      chapter_ref: 'ch3',
      paywall_tier: 'free',
      arena_submit: true,
      arena_bracket: 'rising_stars',
    })) as { arena_bracket: string };

    expect(result.arena_bracket).toBe('rising_stars');
  });
});

describe('publishChapter -- first publish vs. republish', () => {
  it('sets manuscripts.first_published_at and reports first_publish_for_manuscript on a first publish', async () => {
    const supabase = fakeSupabase({ manuscript: { first_published_at: null } });
    const result = (await publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, {
      chapter_ref: 'ch3',
      paywall_tier: 'free',
    })) as { first_publish_for_manuscript: boolean };

    expect(result.first_publish_for_manuscript).toBe(true);
    expect(supabase._calls.updateManuscriptCalls).toHaveLength(1);
    expect(supabase._calls.updateManuscriptCalls[0]).toHaveProperty('first_published_at');
  });

  it('does not re-set first_published_at on a later publish', async () => {
    const earlier = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const supabase = fakeSupabase({ manuscript: { first_published_at: earlier } });
    const result = (await publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, {
      chapter_ref: 'ch3',
      paywall_tier: 'free',
    })) as { first_publish_for_manuscript: boolean };

    expect(result.first_publish_for_manuscript).toBe(false);
    expect(supabase._calls.updateManuscriptCalls).toHaveLength(0);
  });
});

describe('publishChapter -- follower notification fan-out', () => {
  it('notifies every follower on a genuinely new chapter publish', async () => {
    const supabase = fakeSupabase({
      chapter: { id: 'ch1', is_published: false },
      followers: [{ reader_id: 'r1' }, { reader_id: 'r2' }],
    });
    await publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, { chapter_ref: 'ch3', paywall_tier: 'free' });

    expect(supabase._calls.notificationInserts).toHaveLength(2);
    expect(supabase._calls.notificationInserts).toContainEqual(
      expect.objectContaining({ reader_id: 'r1', writer_id: WRITER_ID, manuscript_id: MANUSCRIPT_ID, chapter_id: 'ch1', type: 'new_chapter' }),
    );
  });

  it('does not notify on a republish of an already-published chapter', async () => {
    const supabase = fakeSupabase({
      chapter: { id: 'ch1', is_published: true },
      followers: [{ reader_id: 'r1' }],
    });
    await publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, { chapter_ref: 'ch3', paywall_tier: 'free' });

    expect(supabase._calls.notificationInserts).toHaveLength(0);
  });

  it('does not call notifications.insert when the writer has no followers', async () => {
    const supabase = fakeSupabase({ chapter: { id: 'ch1', is_published: false }, followers: [] });
    await publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, { chapter_ref: 'ch3', paywall_tier: 'free' });

    expect(supabase._calls.notificationInserts).toHaveLength(0);
  });

  it('still reports a successful publish even if the notification fan-out table errors', async () => {
    const supabase = fakeSupabase({ chapter: { id: 'ch1', is_published: false }, followers: [{ reader_id: 'r1' }] });
    // Override notifications.insert to fail, simulating an RLS/table hiccup --
    // publish must not throw because of it (see notifyFollowers' own comment).
    const originalFrom = supabase.from as unknown as (table: string) => unknown;
    (supabase.from as unknown as (table: string) => unknown) = vi.fn((table: string) => {
      if (table === 'notifications') {
        return { insert: vi.fn(async () => ({ error: { message: 'boom' } })) };
      }
      return originalFrom(table);
    });

    const result = (await publishChapter(supabase as never, MANUSCRIPT_ID, WRITER_ID, {
      chapter_ref: 'ch3',
      paywall_tier: 'free',
    })) as { status: string };

    expect(result.status).toBe('published');
  });
});
