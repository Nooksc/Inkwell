import { describe, it, expect, vi } from 'vitest';
import { fetchChapterBody, manuscriptRead, manuscriptWrite, manuscriptEdit } from './manuscript';
import { ToolError } from './errors';

// Mimics the real postgrest-js query builder closely enough to exercise
// manuscript.ts's actual branches: chainable filter methods that return the
// same builder, `.maybeSingle()`/`.single()` terminals, and the builder
// itself being thenable so a bare `await supabase.from(...).insert(...)` or
// `.update(...).eq(...)` (no .select() chained after) resolves without ever
// calling a terminal method explicitly.
function makeBuilder(opts: {
  rows?: Array<Record<string, unknown>>;
  selectError?: { message: string } | null;
  insertError?: { message: string } | null;
  insertSelectError?: { message: string } | null;
  updateError?: { message: string } | null;
  onInsert?: (row: Record<string, unknown>) => Record<string, unknown> | void;
  onUpdate?: (filters: Record<string, unknown>, patch: Record<string, unknown>) => void;
}) {
  const filters: Record<string, unknown> = {};
  let mode: 'select' | 'insert' | 'update' = 'select';
  let insertRow: Record<string, unknown> | undefined;
  let updatePatch: Record<string, unknown> | undefined;

  function matches(row: Record<string, unknown>) {
    return Object.entries(filters).every(([k, v]) => row[k] === v);
  }

  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => {
    if (mode !== 'insert') mode = 'select';
    return builder;
  });
  builder.eq = vi.fn((col: string, val: unknown) => {
    filters[col] = val;
    return builder;
  });
  builder.insert = vi.fn((row: Record<string, unknown>) => {
    mode = 'insert';
    insertRow = row;
    return builder;
  });
  builder.update = vi.fn((patch: Record<string, unknown>) => {
    mode = 'update';
    updatePatch = patch;
    return builder;
  });
  // Only ever reached via .insert({...}).select('id').single() -- the
  // chapters creation path in manuscriptWrite.
  builder.single = vi.fn(async () => {
    if (opts.insertSelectError) return { data: null, error: opts.insertSelectError };
    const created = opts.onInsert ? opts.onInsert(insertRow ?? {}) : undefined;
    return { data: created ?? { id: 'new-chapter-id' }, error: null };
  });
  builder.maybeSingle = vi.fn(async () => {
    const rows = (opts.rows ?? []).filter(matches);
    return { data: rows[0] ?? null, error: opts.selectError ?? null };
  });
  builder.then = (onResolve: (v: unknown) => unknown, onReject?: (e: unknown) => unknown) => {
    let result: { data: unknown; error: unknown };
    if (mode === 'insert') {
      if (opts.insertError) {
        result = { data: null, error: opts.insertError };
      } else {
        if (opts.onInsert) opts.onInsert(insertRow ?? {});
        result = { data: null, error: null };
      }
    } else if (mode === 'update') {
      if (opts.onUpdate) opts.onUpdate({ ...filters }, updatePatch ?? {});
      result = { data: null, error: opts.updateError ?? null };
    } else {
      const rows = (opts.rows ?? []).filter(matches);
      result = { data: rows, error: opts.selectError ?? null };
    }
    return Promise.resolve(result).then(onResolve, onReject);
  };
  return builder;
}

function fakeSupabase(opts: {
  manuscriptOwned?: boolean;
  chapters?: Array<Record<string, unknown>>;
  chapterSelectError?: { message: string } | null;
  chapterInsertError?: { message: string } | null; // error surfaced from insert().select().single()
  chapterUpdateError?: { message: string } | null;
  chapterBodies?: Array<Record<string, unknown>>;
  chapterBodySelectError?: { message: string } | null;
  chapterBodyInsertError?: { message: string } | null;
  chapterBodyUpdateError?: { message: string } | null;
  onChapterInsert?: (row: Record<string, unknown>) => Record<string, unknown> | void;
  onChapterUpdate?: (filters: Record<string, unknown>, patch: Record<string, unknown>) => void;
  onChapterBodyInsert?: (row: Record<string, unknown>) => void;
  onChapterBodyUpdate?: (filters: Record<string, unknown>, patch: Record<string, unknown>) => void;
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
      if (table === 'chapters') {
        return makeBuilder({
          rows: opts.chapters,
          selectError: opts.chapterSelectError,
          insertSelectError: opts.chapterInsertError,
          updateError: opts.chapterUpdateError,
          onInsert: opts.onChapterInsert,
          onUpdate: opts.onChapterUpdate,
        });
      }
      if (table === 'chapter_bodies') {
        return makeBuilder({
          rows: opts.chapterBodies,
          selectError: opts.chapterBodySelectError,
          insertError: opts.chapterBodyInsertError,
          updateError: opts.chapterBodyUpdateError,
          onInsert: opts.onChapterBodyInsert,
          onUpdate: opts.onChapterBodyUpdate,
        });
      }
      throw new Error(`fakeSupabase: unexpected table "${table}"`);
    }),
  } as never;
}

describe('fetchChapterBody', () => {
  it('returns the chapter content when a body row exists', async () => {
    const supabase = fakeSupabase({ chapterBodies: [{ chapter_id: 'ch1', content: 'Once upon a time.' }] });
    await expect(fetchChapterBody(supabase, 'ch1')).resolves.toBe('Once upon a time.');
  });

  it('returns an empty string rather than throwing when no body row exists', async () => {
    const supabase = fakeSupabase({ chapterBodies: [] });
    await expect(fetchChapterBody(supabase, 'ch1')).resolves.toBe('');
  });

  it('throws a ToolError when the query itself fails', async () => {
    const supabase = fakeSupabase({ chapterBodySelectError: { message: 'connection reset' } });
    await expect(fetchChapterBody(supabase, 'ch1')).rejects.toThrow(ToolError);
    await expect(fetchChapterBody(supabase, 'ch1')).rejects.toThrow(/Failed to load chapter text/);
  });
});

describe('manuscriptRead', () => {
  it('checks manuscript ownership before anything else', async () => {
    const supabase = fakeSupabase({ manuscriptOwned: false });
    await expect(manuscriptRead(supabase, 'm1', 'not-the-owner', { chapter_ref: 'ch1' })).rejects.toThrow(ToolError);
  });

  it('rejects a chapter_ref with no number in it', async () => {
    const supabase = fakeSupabase({});
    await expect(manuscriptRead(supabase, 'm1', 'w1', { chapter_ref: 'prologue' })).rejects.toThrow(/doesn't contain a chapter number/);
  });

  it('surfaces the chapters lookup error', async () => {
    const supabase = fakeSupabase({ chapterSelectError: { message: 'boom' } });
    await expect(manuscriptRead(supabase, 'm1', 'w1', { chapter_ref: 'ch1' })).rejects.toThrow(/Read failed/);
  });

  it('throws when the chapter does not exist', async () => {
    const supabase = fakeSupabase({ chapters: [] });
    await expect(manuscriptRead(supabase, 'm1', 'w1', { chapter_ref: 'ch1' })).rejects.toThrow(/Chapter ch1 does not exist/);
  });

  it('returns the full chapter content and metadata when no offset/limit is given', async () => {
    const supabase = fakeSupabase({
      chapters: [{ id: 'c1', manuscript_id: 'm1', chapter_number: 1, title: 'Opening', word_count: 6 }],
      chapterBodies: [{ chapter_id: 'c1', content: 'one two three four five six' }],
    });
    const result = await manuscriptRead(supabase, 'm1', 'w1', { chapter_ref: 'ch1' });
    expect(result).toEqual({
      chapter_ref: 'ch1',
      title: 'Opening',
      content: 'one two three four five six',
      total_word_count: 6,
    });
  });

  it('leaves content untouched when offset is 0 and no limit is given (falsy-zero guard)', async () => {
    const supabase = fakeSupabase({
      chapters: [{ id: 'c1', manuscript_id: 'm1', chapter_number: 1, title: 'Opening', word_count: 6 }],
      chapterBodies: [{ chapter_id: 'c1', content: 'one two three four five six' }],
    });
    const result = await manuscriptRead(supabase, 'm1', 'w1', { chapter_ref: 'ch1', offset: 0 });
    expect(result.content).toBe('one two three four five six');
  });

  it('slices from offset to the end when only offset is given', async () => {
    const supabase = fakeSupabase({
      chapters: [{ id: 'c1', manuscript_id: 'm1', chapter_number: 1, title: 'Opening', word_count: 6 }],
      chapterBodies: [{ chapter_id: 'c1', content: 'one two three four five six' }],
    });
    const result = await manuscriptRead(supabase, 'm1', 'w1', { chapter_ref: 'ch1', offset: 3 });
    expect(result.content).toBe('four five six');
  });

  it('slices from 0 to limit when only limit is given (offset defaults to 0)', async () => {
    const supabase = fakeSupabase({
      chapters: [{ id: 'c1', manuscript_id: 'm1', chapter_number: 1, title: 'Opening', word_count: 6 }],
      chapterBodies: [{ chapter_id: 'c1', content: 'one two three four five six' }],
    });
    const result = await manuscriptRead(supabase, 'm1', 'w1', { chapter_ref: 'ch1', limit: 2 });
    expect(result.content).toBe('one two');
  });

  it('applies both offset and limit together', async () => {
    const supabase = fakeSupabase({
      chapters: [{ id: 'c1', manuscript_id: 'm1', chapter_number: 1, title: 'Opening', word_count: 6 }],
      chapterBodies: [{ chapter_id: 'c1', content: 'one two three four five six' }],
    });
    const result = await manuscriptRead(supabase, 'm1', 'w1', { chapter_ref: 'ch1', offset: 2, limit: 2 });
    expect(result.content).toBe('three four');
  });

  it('always reports total_word_count from the chapters row, not the sliced window', async () => {
    const supabase = fakeSupabase({
      chapters: [{ id: 'c1', manuscript_id: 'm1', chapter_number: 1, title: 'Opening', word_count: 6 }],
      chapterBodies: [{ chapter_id: 'c1', content: 'one two three four five six' }],
    });
    const result = await manuscriptRead(supabase, 'm1', 'w1', { chapter_ref: 'ch1', offset: 0, limit: 1 });
    expect(result.content).toBe('one');
    expect(result.total_word_count).toBe(6);
  });
});

describe('manuscriptWrite', () => {
  it('checks manuscript ownership before anything else', async () => {
    const supabase = fakeSupabase({ manuscriptOwned: false });
    await expect(manuscriptWrite(supabase, 'm1', 'not-the-owner', { chapter_ref: 'ch1', content: 'x' })).rejects.toThrow(ToolError);
  });

  it('rejects a chapter_ref with no number in it', async () => {
    const supabase = fakeSupabase({});
    await expect(manuscriptWrite(supabase, 'm1', 'w1', { chapter_ref: 'prologue', content: 'x' })).rejects.toThrow(
      /doesn't contain a chapter number/,
    );
  });

  it('surfaces the existing-chapter lookup error', async () => {
    const supabase = fakeSupabase({ chapterSelectError: { message: 'boom' } });
    await expect(manuscriptWrite(supabase, 'm1', 'w1', { chapter_ref: 'ch1', content: 'x' })).rejects.toThrow(/Write failed/);
  });

  it('refuses to overwrite a chapter that already exists', async () => {
    const supabase = fakeSupabase({ chapters: [{ id: 'c1', manuscript_id: 'm1', chapter_number: 1 }] });
    await expect(manuscriptWrite(supabase, 'm1', 'w1', { chapter_ref: 'ch1', content: 'x' })).rejects.toThrow(
      /already exists — use ManuscriptEdit instead/,
    );
  });

  it('creates the chapter row and its body with the correct computed word count', async () => {
    let insertedChapter: Record<string, unknown> | undefined;
    let insertedBody: Record<string, unknown> | undefined;
    const supabase = fakeSupabase({
      chapters: [],
      onChapterInsert: (row) => {
        insertedChapter = row;
        return { id: 'new-chapter-id' };
      },
      onChapterBodyInsert: (row) => {
        insertedBody = row;
      },
    });

    const result = await manuscriptWrite(supabase, 'm1', 'w1', { chapter_ref: 'ch3', content: 'one two three four' });

    expect(result).toEqual({ chapter_ref: 'ch3', word_count: 4, status: 'created' });
    expect(insertedChapter).toEqual({ manuscript_id: 'm1', chapter_number: 3, word_count: 4 });
    expect(insertedBody).toEqual({ chapter_id: 'new-chapter-id', content: 'one two three four' });
  });

  it('throws when the chapters insert fails', async () => {
    const supabase = fakeSupabase({ chapters: [], chapterInsertError: { message: 'constraint violation' } });
    await expect(manuscriptWrite(supabase, 'm1', 'w1', { chapter_ref: 'ch1', content: 'x' })).rejects.toThrow(/Write failed/);
  });

  it('throws when the chapter row was created but the body insert fails', async () => {
    const supabase = fakeSupabase({ chapters: [], chapterBodyInsertError: { message: 'body insert failed' } });
    await expect(manuscriptWrite(supabase, 'm1', 'w1', { chapter_ref: 'ch1', content: 'x' })).rejects.toThrow(/Write failed/);
  });
});

describe('manuscriptEdit', () => {
  const baseChapter = { id: 'c1', manuscript_id: 'm1', chapter_number: 1 };

  it('checks manuscript ownership before anything else', async () => {
    const supabase = fakeSupabase({ manuscriptOwned: false });
    await expect(
      manuscriptEdit(supabase, 'm1', 'not-the-owner', { chapter_ref: 'ch1', old_text: 'a', new_text: 'b' }, new Set([1])),
    ).rejects.toThrow(ToolError);
  });

  it('refuses to edit a chapter that has not been read yet in this conversation', async () => {
    const supabase = fakeSupabase({ chapters: [baseChapter] });
    await expect(
      manuscriptEdit(supabase, 'm1', 'w1', { chapter_ref: 'ch1', old_text: 'a', new_text: 'b' }, new Set()),
    ).rejects.toThrow(/must be read with ManuscriptRead/);
  });

  it('rejects a chapter_ref with no number in it', async () => {
    const supabase = fakeSupabase({});
    await expect(
      manuscriptEdit(supabase, 'm1', 'w1', { chapter_ref: 'prologue', old_text: 'a', new_text: 'b' }, new Set([1])),
    ).rejects.toThrow(/doesn't contain a chapter number/);
  });

  it('surfaces the chapter lookup error', async () => {
    const supabase = fakeSupabase({ chapterSelectError: { message: 'boom' } });
    await expect(
      manuscriptEdit(supabase, 'm1', 'w1', { chapter_ref: 'ch1', old_text: 'a', new_text: 'b' }, new Set([1])),
    ).rejects.toThrow(/Edit failed/);
  });

  it('throws when the chapter does not exist', async () => {
    const supabase = fakeSupabase({ chapters: [] });
    await expect(
      manuscriptEdit(supabase, 'm1', 'w1', { chapter_ref: 'ch1', old_text: 'a', new_text: 'b' }, new Set([1])),
    ).rejects.toThrow(/Chapter ch1 does not exist/);
  });

  it('throws when old_text is not found in the chapter', async () => {
    const supabase = fakeSupabase({
      chapters: [baseChapter],
      chapterBodies: [{ chapter_id: 'c1', content: 'The quiet morning air.' }],
    });
    await expect(
      manuscriptEdit(supabase, 'm1', 'w1', { chapter_ref: 'ch1', old_text: 'nonexistent phrase', new_text: 'x' }, new Set([1])),
    ).rejects.toThrow(/old_text was not found/);
  });

  it('throws with a count when old_text matches more than once', async () => {
    const supabase = fakeSupabase({
      chapters: [baseChapter],
      chapterBodies: [{ chapter_id: 'c1', content: 'Mira ran. Mira jumped. Mira laughed.' }],
    });
    await expect(
      manuscriptEdit(supabase, 'm1', 'w1', { chapter_ref: 'ch1', old_text: 'Mira', new_text: 'She' }, new Set([1])),
    ).rejects.toThrow(/old_text matches 3 places/);
  });

  it('replaces the unique occurrence, recomputes word count, and updates both rows', async () => {
    let bodyUpdate: { filters: Record<string, unknown>; patch: Record<string, unknown> } | undefined;
    let chapterUpdate: { filters: Record<string, unknown>; patch: Record<string, unknown> } | undefined;
    const supabase = fakeSupabase({
      chapters: [baseChapter],
      chapterBodies: [{ chapter_id: 'c1', content: 'The door was locked tight.' }],
      onChapterBodyUpdate: (filters, patch) => {
        bodyUpdate = { filters, patch };
      },
      onChapterUpdate: (filters, patch) => {
        chapterUpdate = { filters, patch };
      },
    });

    const result = await manuscriptEdit(
      supabase,
      'm1',
      'w1',
      { chapter_ref: 'ch1', old_text: 'locked tight', new_text: 'wide open' },
      new Set([1]),
    );

    expect(result).toEqual({ chapter_ref: 'ch1', word_count: 5, status: 'edited' });
    expect(bodyUpdate).toEqual({ filters: { chapter_id: 'c1' }, patch: { content: 'The door was wide open.' } });
    expect(chapterUpdate).toEqual({ filters: { id: 'c1' }, patch: { word_count: 5 } });
  });

  it('throws when the chapter_bodies update fails, without touching the chapters row', async () => {
    const supabase = fakeSupabase({
      chapters: [baseChapter],
      chapterBodies: [{ chapter_id: 'c1', content: 'The door was locked tight.' }],
      chapterBodyUpdateError: { message: 'row locked' },
      onChapterUpdate: () => {
        throw new Error('chapters.word_count must not be updated when the body update failed');
      },
    });

    await expect(
      manuscriptEdit(supabase, 'm1', 'w1', { chapter_ref: 'ch1', old_text: 'locked tight', new_text: 'wide open' }, new Set([1])),
    ).rejects.toThrow(/Edit failed/);
  });

  it('throws when the chapters word_count update fails after the body was already updated', async () => {
    const supabase = fakeSupabase({
      chapters: [baseChapter],
      chapterBodies: [{ chapter_id: 'c1', content: 'The door was locked tight.' }],
      chapterUpdateError: { message: 'row locked' },
    });

    await expect(
      manuscriptEdit(supabase, 'm1', 'w1', { chapter_ref: 'ch1', old_text: 'locked tight', new_text: 'wide open' }, new Set([1])),
    ).rejects.toThrow(/Edit failed/);
  });
});
