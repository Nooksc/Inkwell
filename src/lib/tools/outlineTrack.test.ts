import { describe, it, expect, vi } from 'vitest';
import { outlineTrack } from './outlineTrack';
import { ToolError } from './errors';

// Mimics the real postgrest-js query builder closely enough to exercise
// outlineTrack's actual calls: a bare `delete().eq(...)` awaited directly,
// and `insert(rows).select(...)` also awaited directly (no .single()) --
// both need the builder itself to be thenable.
function makeOutlineBeatsBuilder(opts: {
  deleteError?: { message: string } | null;
  insertError?: { message: string } | null;
  insertData?: Array<Record<string, unknown>> | null; // overrides the default echo-back-inserted-rows behavior
  onDelete?: (filters: Record<string, unknown>) => void;
  onInsert?: (rows: Array<Record<string, unknown>>) => void;
  callOrder?: string[];
}) {
  const filters: Record<string, unknown> = {};
  let mode: 'delete' | 'insert' = 'delete';
  let insertRows: Array<Record<string, unknown>> = [];

  const builder: Record<string, unknown> = {};
  builder.delete = vi.fn(() => {
    mode = 'delete';
    opts.callOrder?.push('delete');
    return builder;
  });
  builder.eq = vi.fn((col: string, val: unknown) => {
    filters[col] = val;
    return builder;
  });
  builder.insert = vi.fn((rows: Array<Record<string, unknown>>) => {
    mode = 'insert';
    insertRows = rows;
    opts.callOrder?.push('insert');
    return builder;
  });
  builder.select = vi.fn(() => builder);
  builder.then = (onResolve: (v: unknown) => unknown, onReject?: (e: unknown) => unknown) => {
    let result: { data: unknown; error: unknown };
    if (mode === 'delete') {
      if (opts.onDelete) opts.onDelete({ ...filters });
      result = { data: null, error: opts.deleteError ?? null };
    } else {
      if (opts.onInsert) opts.onInsert(insertRows);
      if (opts.insertError) {
        result = { data: null, error: opts.insertError };
      } else if (opts.insertData !== undefined) {
        result = { data: opts.insertData, error: null };
      } else {
        result = {
          data: insertRows.map((r) => ({ position: r.position, content: r.content, status: r.status, chapter_target: r.chapter_target })),
          error: null,
        };
      }
    }
    return Promise.resolve(result).then(onResolve, onReject);
  };
  return builder;
}

function fakeSupabase(opts: {
  manuscriptOwned?: boolean;
  deleteError?: { message: string } | null;
  insertError?: { message: string } | null;
  insertData?: Array<Record<string, unknown>> | null;
  onDelete?: (filters: Record<string, unknown>) => void;
  onInsert?: (rows: Array<Record<string, unknown>>) => void;
  callOrder?: string[];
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
      if (table === 'outline_beats') return makeOutlineBeatsBuilder(opts);
      throw new Error(`fakeSupabase: unexpected table "${table}"`);
    }),
  } as never;
}

describe('outlineTrack', () => {
  it('checks manuscript ownership before anything else', async () => {
    const supabase = fakeSupabase({ manuscriptOwned: false });
    await expect(outlineTrack(supabase, 'm1', 'not-the-owner', { beats: [{ content: 'x', status: 'pending' }] })).rejects.toThrow(
      ToolError,
    );
  });

  it('rejects an empty beats array', async () => {
    const supabase = fakeSupabase({});
    await expect(outlineTrack(supabase, 'm1', 'w1', { beats: [] })).rejects.toThrow(/beats must be a non-empty array/);
  });

  it('rejects a missing beats field', async () => {
    const supabase = fakeSupabase({});
    await expect(outlineTrack(supabase, 'm1', 'w1', {} as never)).rejects.toThrow(/beats must be a non-empty array/);
  });

  it('throws when the delete fails, and never attempts the insert', async () => {
    const onInsert = vi.fn();
    const supabase = fakeSupabase({ deleteError: { message: 'row locked' }, onInsert });
    await expect(outlineTrack(supabase, 'm1', 'w1', { beats: [{ content: 'x', status: 'pending' }] })).rejects.toThrow(
      /OutlineTrack failed/,
    );
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('throws when the insert fails', async () => {
    const supabase = fakeSupabase({ insertError: { message: 'constraint violation' } });
    await expect(outlineTrack(supabase, 'm1', 'w1', { beats: [{ content: 'x', status: 'pending' }] })).rejects.toThrow(
      /OutlineTrack failed/,
    );
  });

  it('deletes the whole existing outline scoped to this manuscript before inserting', async () => {
    let deleteFilters: Record<string, unknown> | undefined;
    const supabase = fakeSupabase({ onDelete: (filters) => (deleteFilters = filters) });
    await outlineTrack(supabase, 'm1', 'w1', { beats: [{ content: 'x', status: 'pending' }] });
    expect(deleteFilters).toEqual({ manuscript_id: 'm1' });
  });

  it('deletes before inserting, not the other way around', async () => {
    const callOrder: string[] = [];
    const supabase = fakeSupabase({ callOrder });
    await outlineTrack(supabase, 'm1', 'w1', { beats: [{ content: 'x', status: 'pending' }] });
    expect(callOrder).toEqual(['delete', 'insert']);
  });

  it('assigns position by array index, ignoring any per-beat data, and stamps every row with the manuscript id', async () => {
    let insertedRows: Array<Record<string, unknown>> | undefined;
    const supabase = fakeSupabase({ onInsert: (rows) => (insertedRows = rows) });

    await outlineTrack(supabase, 'm1', 'w1', {
      beats: [
        { content: 'Mira finds the letter', status: 'completed', chapter_target: 'ch1' },
        { content: 'The vault is opened', status: 'in_progress' },
        { content: 'The betrayal is revealed', status: 'pending', chapter_target: 'ch5' },
      ],
    });

    expect(insertedRows).toEqual([
      { manuscript_id: 'm1', position: 0, content: 'Mira finds the letter', status: 'completed', chapter_target: 'ch1' },
      { manuscript_id: 'm1', position: 1, content: 'The vault is opened', status: 'in_progress', chapter_target: undefined },
      { manuscript_id: 'm1', position: 2, content: 'The betrayal is revealed', status: 'pending', chapter_target: 'ch5' },
    ]);
  });

  it('returns the saved beats and count from the insert result', async () => {
    const supabase = fakeSupabase({});
    const result = await outlineTrack(supabase, 'm1', 'w1', {
      beats: [
        { content: 'Beat one', status: 'pending' },
        { content: 'Beat two', status: 'pending' },
      ],
    });
    expect(result).toEqual({
      status: 'saved',
      beat_count: 2,
      beats: [
        { position: 0, content: 'Beat one', status: 'pending', chapter_target: undefined },
        { position: 1, content: 'Beat two', status: 'pending', chapter_target: undefined },
      ],
    });
  });

  it('falls back to a beat_count of 0 when the insert reports no data, without crashing', async () => {
    const supabase = fakeSupabase({ insertData: null });
    const result = await outlineTrack(supabase, 'm1', 'w1', { beats: [{ content: 'x', status: 'pending' }] });
    expect(result).toEqual({ status: 'saved', beat_count: 0, beats: null });
  });
});
