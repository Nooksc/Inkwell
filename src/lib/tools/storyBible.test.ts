import { describe, it, expect, vi } from 'vitest';
import { storyBible } from './storyBible';
import { ToolError } from './errors';

// Mimics the real postgrest-js query builder closely enough to exercise
// storyBible's actual branches: chainable filter/order/limit methods that
// return the same builder, a `.maybeSingle()` terminal for single-row
// lookups, and the builder itself being thenable so `await builder` works
// when the source code awaits a chain directly (searchEntries' two ilike
// queries, saveEntry's bare update()/insert() calls) without ever calling
// .maybeSingle().
function makeEntriesBuilder(opts: {
  entries?: Array<Record<string, unknown>>;
  existingLookupError?: { message: string } | null;
  updateError?: { message: string } | null;
  insertError?: { message: string } | null;
  onUpdate?: (id: string, patch: Record<string, unknown>) => void;
  onInsert?: (row: Record<string, unknown>) => void;
}) {
  const filters: Record<string, unknown> = {};
  let mode: 'select' | 'update' | 'insert' = 'select';
  let updatePatch: Record<string, unknown> | undefined;
  let insertRow: Record<string, unknown> | undefined;
  let ilikeCol: string | undefined;
  let ilikePattern: string | undefined;
  let orderCol: string | undefined;
  let orderAsc = true;
  let limitN: number | undefined;

  function matchesFilters(row: Record<string, unknown>) {
    return Object.entries(filters).every(([k, v]) => row[k] === v);
  }

  function resolveSelect(single: boolean) {
    let rows = (opts.entries ?? []).filter(matchesFilters);
    if (ilikeCol) {
      const needle = (ilikePattern ?? '').replace(/%/g, '').toLowerCase();
      rows = rows.filter((r) => String(r[ilikeCol as string] ?? '').toLowerCase().includes(needle));
    }
    if (orderCol) {
      const col = orderCol;
      rows = [...rows].sort((a, b) => {
        const av = String(a[col]);
        const bv = String(b[col]);
        if (av === bv) return 0;
        return (av > bv ? 1 : -1) * (orderAsc ? 1 : -1);
      });
    }
    if (limitN !== undefined) rows = rows.slice(0, limitN);
    if (single) return { data: rows[0] ?? (opts.existingLookupError ? undefined : null), error: opts.existingLookupError ?? null };
    return { data: rows, error: null };
  }

  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => {
    mode = 'select';
    return builder;
  });
  builder.eq = vi.fn((col: string, val: unknown) => {
    filters[col] = val;
    return builder;
  });
  builder.ilike = vi.fn((col: string, pattern: string) => {
    ilikeCol = col;
    ilikePattern = pattern;
    return builder;
  });
  builder.order = vi.fn((col: string, options?: { ascending?: boolean }) => {
    orderCol = col;
    orderAsc = options?.ascending ?? true;
    return builder;
  });
  builder.limit = vi.fn((n: number) => {
    limitN = n;
    return builder;
  });
  builder.update = vi.fn((patch: Record<string, unknown>) => {
    mode = 'update';
    updatePatch = patch;
    return builder;
  });
  builder.insert = vi.fn((row: Record<string, unknown>) => {
    mode = 'insert';
    insertRow = row;
    return builder;
  });
  builder.maybeSingle = vi.fn(async () => resolveSelect(true));
  // Makes `await builder` work for callers that never call .maybeSingle() --
  // searchEntries awaits the chain (via Promise.all) straight off .limit(),
  // and saveEntry awaits straight off .update()/.insert().
  builder.then = (onResolve: (v: unknown) => unknown, onReject?: (e: unknown) => unknown) => {
    let result: { data: unknown; error: unknown };
    if (mode === 'update') {
      if (opts.onUpdate && typeof filters.id === 'string') opts.onUpdate(filters.id, updatePatch ?? {});
      result = { data: null, error: opts.updateError ?? null };
    } else if (mode === 'insert') {
      if (opts.onInsert) opts.onInsert(insertRow ?? {});
      result = { data: null, error: opts.insertError ?? null };
    } else {
      result = resolveSelect(false);
    }
    return Promise.resolve(result).then(onResolve, onReject);
  };
  return builder;
}

function fakeSupabase(opts: {
  manuscriptOwned?: boolean;
  entries?: Array<Record<string, unknown>>;
  existingLookupError?: { message: string } | null;
  updateError?: { message: string } | null;
  insertError?: { message: string } | null;
  onUpdate?: (id: string, patch: Record<string, unknown>) => void;
  onInsert?: (row: Record<string, unknown>) => void;
}) {
  return {
    from: vi.fn((table: string) => {
      if (table === 'manuscripts') {
        const builder: Record<string, unknown> = {};
        builder.select = vi.fn(() => builder);
        builder.eq = vi.fn(() => builder);
        builder.maybeSingle = vi.fn(async () => ({ data: opts.manuscriptOwned === false ? null : { id: 'm1' }, error: null }));
        return builder;
      }
      if (table === 'story_bible_entries') return makeEntriesBuilder(opts);
      throw new Error(`fakeSupabase: unexpected table "${table}"`);
    }),
  } as never;
}

describe('storyBible ownership guard', () => {
  it('throws before touching story_bible_entries when the writer does not own the manuscript', async () => {
    const supabase = fakeSupabase({ manuscriptOwned: false });
    await expect(storyBible(supabase, 'm1', 'not-the-owner', { action: 'get', tier: 'global', name: 'Mira' })).rejects.toThrow(
      ToolError,
    );
  });

  it('rejects an unknown action', async () => {
    const supabase = fakeSupabase({ manuscriptOwned: true });
    await expect(
      storyBible(supabase, 'm1', 'w1', { action: 'wat', tier: 'global' } as never),
    ).rejects.toThrow(/Unknown StoryBible action/);
  });
});

describe('storyBible action=get', () => {
  it('requires a name', async () => {
    const supabase = fakeSupabase({});
    await expect(storyBible(supabase, 'm1', 'w1', { action: 'get', tier: 'global' })).rejects.toThrow(/name is required/);
  });

  it('reports found:false with no matching entry rather than throwing', async () => {
    const supabase = fakeSupabase({ entries: [] });
    const result = await storyBible(supabase, 'm1', 'w1', { action: 'get', tier: 'global', name: 'Mira' });
    expect(result).toEqual({ found: false, tier: 'global', name: 'Mira' });
  });

  it('returns the matching entry when one exists', async () => {
    const supabase = fakeSupabase({
      entries: [
        {
          id: 'e1',
          manuscript_id: 'm1',
          tier: 'global',
          entity_type: 'character',
          name: 'Mira',
          content: 'A locksmith from the Third Ward.',
          source_chapter_id: null,
          updated_at: '2026-01-01T00:00:00Z',
        },
      ],
    });
    const result = (await storyBible(supabase, 'm1', 'w1', { action: 'get', tier: 'global', name: 'Mira' })) as {
      found: boolean;
      content: string;
    };
    expect(result.found).toBe(true);
    expect(result.content).toBe('A locksmith from the Third Ward.');
  });

  it('scopes the lookup to the given entity_type when provided, ignoring same-name rows of a different type', async () => {
    const supabase = fakeSupabase({
      entries: [
        { id: 'e1', manuscript_id: 'm1', tier: 'global', entity_type: 'location', name: 'Mira', content: 'A district.', updated_at: '2026-01-01T00:00:00Z' },
        { id: 'e2', manuscript_id: 'm1', tier: 'global', entity_type: 'character', name: 'Mira', content: 'A person.', updated_at: '2026-01-01T00:00:00Z' },
      ],
    });
    const result = (await storyBible(supabase, 'm1', 'w1', {
      action: 'get',
      tier: 'global',
      name: 'Mira',
      entity_type: 'character',
    })) as { content: string };
    expect(result.content).toBe('A person.');
  });

  it('picks the most recently updated row when duplicates exist for the same tier/name', async () => {
    const supabase = fakeSupabase({
      entries: [
        { id: 'old', manuscript_id: 'm1', tier: 'global', entity_type: 'character', name: 'Mira', content: 'stale', updated_at: '2026-01-01T00:00:00Z' },
        { id: 'new', manuscript_id: 'm1', tier: 'global', entity_type: 'character', name: 'Mira', content: 'fresh', updated_at: '2026-02-01T00:00:00Z' },
      ],
    });
    const result = (await storyBible(supabase, 'm1', 'w1', { action: 'get', tier: 'global', name: 'Mira' })) as { content: string };
    expect(result.content).toBe('fresh');
  });
});

describe('storyBible action=search', () => {
  it('requires a query', async () => {
    const supabase = fakeSupabase({});
    await expect(storyBible(supabase, 'm1', 'w1', { action: 'search', tier: 'global' })).rejects.toThrow(/query is required/);
  });

  it('matches on name or content and dedupes a row that matches both', async () => {
    const supabase = fakeSupabase({
      entries: [
        { id: 'e1', manuscript_id: 'm1', tier: 'global', name: 'Mira Vance', content: 'A locksmith.', updated_at: '2026-01-01T00:00:00Z' },
        { id: 'e2', manuscript_id: 'm1', tier: 'global', name: 'The Vault', content: 'Guarded by Mira.', updated_at: '2026-01-02T00:00:00Z' },
        { id: 'e3', manuscript_id: 'm1', tier: 'global', name: 'Unrelated', content: 'Nothing here.', updated_at: '2026-01-03T00:00:00Z' },
      ],
    });
    const result = (await storyBible(supabase, 'm1', 'w1', { action: 'search', tier: 'global', query: 'Mira' })) as {
      matches: Array<{ id: string }>;
    };
    const ids = result.matches.map((m) => m.id).sort();
    expect(ids).toEqual(['e1', 'e2']);
  });

  it('scopes results to the requested tier', async () => {
    const supabase = fakeSupabase({
      entries: [
        { id: 'e1', manuscript_id: 'm1', tier: 'global', name: 'Mira', content: 'x', updated_at: '2026-01-01T00:00:00Z' },
        { id: 'e2', manuscript_id: 'm1', tier: 'scene', name: 'Mira', content: 'x', updated_at: '2026-01-01T00:00:00Z' },
      ],
    });
    const result = (await storyBible(supabase, 'm1', 'w1', { action: 'search', tier: 'scene', query: 'Mira' })) as {
      matches: Array<{ id: string }>;
    };
    expect(result.matches.map((m) => m.id)).toEqual(['e2']);
  });

  it('caps merged results at 20', async () => {
    const entries = Array.from({ length: 30 }, (_, i) => ({
      id: `e${i}`,
      manuscript_id: 'm1',
      tier: 'global',
      name: `Mira ${i}`,
      content: 'x',
      updated_at: '2026-01-01T00:00:00Z',
    }));
    const supabase = fakeSupabase({ entries });
    const result = (await storyBible(supabase, 'm1', 'w1', { action: 'search', tier: 'global', query: 'Mira' })) as {
      matches: unknown[];
    };
    expect(result.matches).toHaveLength(20);
  });

  it('surfaces a query error as a ToolError', async () => {
    // existingLookupError only affects maybeSingle; search never calls it, so
    // wire the error through a builder whose select-path itself errors instead.
    // Ownership is checked first, so 'manuscripts' still needs to resolve normally.
    const erroringSupabase = {
      from: vi.fn((table: string) => {
        if (table === 'manuscripts') {
          const ownerBuilder: Record<string, unknown> = {};
          ownerBuilder.select = vi.fn(() => ownerBuilder);
          ownerBuilder.eq = vi.fn(() => ownerBuilder);
          ownerBuilder.maybeSingle = vi.fn(async () => ({ data: { id: 'm1' }, error: null }));
          return ownerBuilder;
        }
        const builder: Record<string, unknown> = {};
        builder.select = vi.fn(() => builder);
        builder.eq = vi.fn(() => builder);
        builder.ilike = vi.fn(() => builder);
        builder.order = vi.fn(() => builder);
        builder.limit = vi.fn(() => builder);
        builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { message: 'boom' } }).then(resolve);
        return builder;
      }),
    } as never;
    await expect(storyBible(erroringSupabase, 'm1', 'w1', { action: 'search', tier: 'global', query: 'Mira' })).rejects.toThrow(
      /StoryBible search failed/,
    );
  });
});

describe('storyBible action=propose_entry', () => {
  it('requires a name and content, and never touches story_bible_entries', async () => {
    // Ownership is checked first (assertOwnsManuscript), so 'manuscripts' still
    // needs to resolve normally -- only story_bible_entries access is forbidden.
    const explodingSupabase = {
      from: vi.fn((table: string) => {
        if (table === 'manuscripts') {
          const ownerBuilder: Record<string, unknown> = {};
          ownerBuilder.select = vi.fn(() => ownerBuilder);
          ownerBuilder.eq = vi.fn(() => ownerBuilder);
          ownerBuilder.maybeSingle = vi.fn(async () => ({ data: { id: 'm1' }, error: null }));
          return ownerBuilder;
        }
        throw new Error('propose_entry must not query story_bible_entries');
      }),
    } as never;

    await expect(storyBible(explodingSupabase, 'm1', 'w1', { action: 'propose_entry', tier: 'global', content: 'x' })).rejects.toThrow(
      /name is required/,
    );
    await expect(storyBible(explodingSupabase, 'm1', 'w1', { action: 'propose_entry', tier: 'global', name: 'Mira' })).rejects.toThrow(
      /content is required/,
    );
  });

  it('drafts without persisting', async () => {
    const supabase = fakeSupabase({ manuscriptOwned: true });
    const result = await storyBible(supabase, 'm1', 'w1', {
      action: 'propose_entry',
      tier: 'global',
      entity_type: 'character',
      name: 'Mira',
      content: 'A locksmith.',
    });
    expect(result).toEqual({
      status: 'drafted',
      persisted: false,
      tier: 'global',
      entity_type: 'character',
      name: 'Mira',
      content: 'A locksmith.',
    });
  });
});

describe('storyBible action=save_entry', () => {
  it('requires a name and content', async () => {
    const supabase = fakeSupabase({});
    await expect(storyBible(supabase, 'm1', 'w1', { action: 'save_entry', tier: 'global', content: 'x' })).rejects.toThrow(
      /name is required/,
    );
    await expect(storyBible(supabase, 'm1', 'w1', { action: 'save_entry', tier: 'global', name: 'Mira' })).rejects.toThrow(
      /content is required/,
    );
  });

  it('inserts a new row for global tier when no existing entry matches', async () => {
    let inserted: Record<string, unknown> | undefined;
    const supabase = fakeSupabase({ entries: [], onInsert: (row) => (inserted = row) });

    const result = await storyBible(supabase, 'm1', 'w1', {
      action: 'save_entry',
      tier: 'global',
      entity_type: 'character',
      name: 'Mira',
      content: 'A locksmith.',
    });

    expect(result).toEqual({ status: 'created', tier: 'global', name: 'Mira' });
    expect(inserted).toEqual({
      manuscript_id: 'm1',
      tier: 'global',
      entity_type: 'character',
      name: 'Mira',
      content: 'A locksmith.',
    });
  });

  it('amends the existing row in place for global tier instead of inserting a duplicate', async () => {
    let updatedId: string | undefined;
    let updatedPatch: Record<string, unknown> | undefined;
    const supabase = fakeSupabase({
      entries: [{ id: 'e1', manuscript_id: 'm1', tier: 'global', entity_type: 'character', name: 'Mira', content: 'stale' }],
      onUpdate: (id, patch) => {
        updatedId = id;
        updatedPatch = patch;
      },
      onInsert: () => {
        throw new Error('should not insert when an existing global entry was found');
      },
    });

    const result = await storyBible(supabase, 'm1', 'w1', {
      action: 'save_entry',
      tier: 'global',
      entity_type: 'character',
      name: 'Mira',
      content: 'fresh',
    });

    expect(result).toEqual({ status: 'updated', tier: 'global', name: 'Mira' });
    expect(updatedId).toBe('e1');
    expect(updatedPatch).toEqual({ content: 'fresh', entity_type: 'character' });
  });

  it('always appends a new row for non-global tiers, even when a same-name entry already exists', async () => {
    let inserted: Record<string, unknown> | undefined;
    const supabase = fakeSupabase({
      entries: [{ id: 'e1', manuscript_id: 'm1', tier: 'scene', entity_type: 'character', name: 'Mira', content: 'earlier scene note' }],
      onInsert: (row) => (inserted = row),
      onUpdate: () => {
        throw new Error('scene-tier saves must never update -- they are append-only summarization output');
      },
    });

    const result = await storyBible(supabase, 'm1', 'w1', {
      action: 'save_entry',
      tier: 'scene',
      entity_type: 'character',
      name: 'Mira',
      content: 'another scene note',
    });

    expect(result).toEqual({ status: 'created', tier: 'scene', name: 'Mira' });
    expect(inserted?.content).toBe('another scene note');
  });

  it('surfaces the existing-row lookup error as a ToolError', async () => {
    const supabase = fakeSupabase({ existingLookupError: { message: 'connection reset' } });
    await expect(
      storyBible(supabase, 'm1', 'w1', { action: 'save_entry', tier: 'global', name: 'Mira', content: 'x' }),
    ).rejects.toThrow(/StoryBible save failed/);
  });

  it('surfaces an update failure as a ToolError', async () => {
    const supabase = fakeSupabase({
      entries: [{ id: 'e1', manuscript_id: 'm1', tier: 'global', name: 'Mira', content: 'stale' }],
      updateError: { message: 'row locked' },
    });
    await expect(
      storyBible(supabase, 'm1', 'w1', { action: 'save_entry', tier: 'global', name: 'Mira', content: 'fresh' }),
    ).rejects.toThrow(/StoryBible save failed/);
  });

  it('surfaces an insert failure as a ToolError', async () => {
    const supabase = fakeSupabase({ entries: [], insertError: { message: 'constraint violation' } });
    await expect(
      storyBible(supabase, 'm1', 'w1', { action: 'save_entry', tier: 'global', name: 'Mira', content: 'x' }),
    ).rejects.toThrow(/StoryBible save failed/);
  });
});
