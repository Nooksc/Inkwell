import { describe, it, expect, vi } from 'vitest';
import { assertOwnsManuscript } from './ownership';
import { ToolError } from './errors';

// assertOwnsManuscript is the sole in-code substitute for RLS on every Worker
// tool call (the Worker connects with the service-role key, which bypasses
// RLS entirely) -- so its owned/not-owned/missing/malformed-id behavior is
// pinned down here with a regression net, mirroring the fakeSupabase pattern
// already used in publishChapter.test.ts / consistencyCheck.test.ts.
function fakeSupabase(opts: { data?: { id: string } | null; error?: { message: string } | null }) {
  const eqCalls: Array<[string, unknown]> = [];
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn((col: string, value: unknown) => {
    eqCalls.push([col, value]);
    return builder;
  });
  builder.maybeSingle = vi.fn(async () => ({
    data: opts.data === undefined ? { id: 'm1' } : opts.data,
    error: opts.error ?? null,
  }));
  return {
    from: vi.fn(() => builder),
    _eqCalls: eqCalls,
  } as unknown as { from: ReturnType<typeof vi.fn>; _eqCalls: Array<[string, unknown]> };
}

describe('assertOwnsManuscript', () => {
  it('resolves without throwing when the writer owns the manuscript', async () => {
    const supabase = fakeSupabase({ data: { id: 'm1' } });
    await expect(assertOwnsManuscript(supabase as never, 'm1', 'w1')).resolves.toBeUndefined();
  });

  it('scopes the lookup by both manuscript id and writer id', async () => {
    const supabase = fakeSupabase({ data: { id: 'm1' } });
    await assertOwnsManuscript(supabase as never, 'm1', 'w1');
    expect(supabase._eqCalls).toContainEqual(['id', 'm1']);
    expect(supabase._eqCalls).toContainEqual(['writer_id', 'w1']);
  });

  it('throws when the manuscript exists but belongs to a different writer', async () => {
    // A cross-tenant probe: the .eq('writer_id', ...) filter means no row
    // comes back even though the manuscript id is real.
    const supabase = fakeSupabase({ data: null });
    await expect(assertOwnsManuscript(supabase as never, 'm1', 'someone-elses-id')).rejects.toThrow(ToolError);
    await expect(assertOwnsManuscript(supabase as never, 'm1', 'someone-elses-id')).rejects.toThrow(/not found/i);
  });

  it('throws when the manuscript does not exist at all', async () => {
    const supabase = fakeSupabase({ data: null });
    await expect(assertOwnsManuscript(supabase as never, 'does-not-exist', 'w1')).rejects.toThrow(ToolError);
  });

  it('throws when a malformed/invalid id causes a Supabase query error rather than silently passing', async () => {
    const supabase = fakeSupabase({ data: null, error: { message: 'invalid input syntax for type uuid' } });
    await expect(assertOwnsManuscript(supabase as never, 'not-a-uuid', 'w1')).rejects.toThrow(ToolError);
    await expect(assertOwnsManuscript(supabase as never, 'not-a-uuid', 'w1')).rejects.toThrow(/verify manuscript ownership/i);
  });
});
