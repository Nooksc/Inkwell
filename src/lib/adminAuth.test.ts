import { describe, it, expect, vi } from 'vitest';
import { requireAdmin } from './adminAuth';

// Mirrors the fakeSupabase pattern used in src/lib/tools/ownership.test.ts:
// a minimal stand-in for the three Supabase calls requireAdmin makes
// (auth.getUser, a select().eq().maybeSingle() against `admins`, and an
// rpc('is_account_suspended', ...) call).
function fakeSupabase(opts: {
  user?: { id: string } | null;
  userError?: { message: string } | null;
  adminRow?: { id: string } | null;
  adminError?: { message: string } | null;
  isSuspended?: boolean;
  suspendError?: { message: string } | null;
}) {
  const fromCalls: string[] = [];
  const eqCalls: Array<[string, unknown]> = [];
  const rpcCalls: Array<[string, unknown]> = [];
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn((col: string, value: unknown) => {
    eqCalls.push([col, value]);
    return builder;
  });
  builder.maybeSingle = vi.fn(async () => ({
    data: opts.adminRow === undefined ? null : opts.adminRow,
    error: opts.adminError ?? null,
  }));

  return {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: opts.user === undefined ? { id: 'u1' } : opts.user },
        error: opts.userError ?? null,
      })),
    },
    from: vi.fn((table: string) => {
      fromCalls.push(table);
      return builder;
    }),
    rpc: vi.fn(async (fn: string, args: unknown) => {
      rpcCalls.push([fn, args]);
      return { data: opts.isSuspended ?? false, error: opts.suspendError ?? null };
    }),
    _fromCalls: fromCalls,
    _eqCalls: eqCalls,
    _rpcCalls: rpcCalls,
  } as unknown as {
    auth: { getUser: ReturnType<typeof vi.fn> };
    from: ReturnType<typeof vi.fn>;
    rpc: ReturnType<typeof vi.fn>;
    _fromCalls: string[];
    _eqCalls: Array<[string, unknown]>;
    _rpcCalls: Array<[string, unknown]>;
  };
}

describe('requireAdmin', () => {
  it('returns null when there is no Authorization header at all', async () => {
    const supabase = fakeSupabase({});
    const result = await requireAdmin(supabase as never, undefined);
    expect(result).toBeNull();
  });

  it('returns null when the Authorization header is not a Bearer token', async () => {
    const supabase = fakeSupabase({});
    const result = await requireAdmin(supabase as never, 'Basic abc123');
    expect(result).toBeNull();
  });

  it('returns null when the JWT does not resolve to a real user', async () => {
    const supabase = fakeSupabase({ user: null, userError: { message: 'invalid token' } });
    const result = await requireAdmin(supabase as never, 'Bearer bad-token');
    expect(result).toBeNull();
  });

  it('returns null when the caller is a real authenticated user but has no admins row (the common case: every writer/reader)', async () => {
    const supabase = fakeSupabase({ user: { id: 'writer-1' }, adminRow: null });
    const result = await requireAdmin(supabase as never, 'Bearer good-token');
    expect(result).toBeNull();
  });

  it('returns null when the admins lookup itself errors, rather than failing open', async () => {
    const supabase = fakeSupabase({ user: { id: 'someone' }, adminRow: null, adminError: { message: 'connection reset' } });
    const result = await requireAdmin(supabase as never, 'Bearer good-token');
    expect(result).toBeNull();
  });

  it('returns the adminId when the caller is a real authenticated admin', async () => {
    const supabase = fakeSupabase({ user: { id: 'admin-1' }, adminRow: { id: 'admin-1' } });
    const result = await requireAdmin(supabase as never, 'Bearer good-token');
    expect(result).toEqual({ adminId: 'admin-1' });
  });

  it('looks the caller up in the admins table, scoped by their own verified id', async () => {
    const supabase = fakeSupabase({ user: { id: 'admin-1' }, adminRow: { id: 'admin-1' } });
    await requireAdmin(supabase as never, 'Bearer good-token');
    expect(supabase._fromCalls).toContain('admins');
    expect(supabase._eqCalls).toContainEqual(['id', 'admin-1']);
  });

  it('returns null when the caller is an admin but also a suspended writer/reader', async () => {
    const supabase = fakeSupabase({ user: { id: 'admin-1' }, adminRow: { id: 'admin-1' }, isSuspended: true });
    const result = await requireAdmin(supabase as never, 'Bearer good-token');
    expect(result).toBeNull();
    expect(supabase._rpcCalls).toContainEqual(['is_account_suspended', { p_user_id: 'admin-1' }]);
  });

  it('returns null when the suspension RPC itself errors, rather than failing open', async () => {
    const supabase = fakeSupabase({
      user: { id: 'admin-1' },
      adminRow: { id: 'admin-1' },
      isSuspended: false,
      suspendError: { message: 'connection reset' },
    });
    const result = await requireAdmin(supabase as never, 'Bearer good-token');
    expect(result).toBeNull();
  });

  it('allows a pure-admin identity with no writer/reader row at all (is_account_suspended coalesces to false)', async () => {
    const supabase = fakeSupabase({ user: { id: 'admin-1' }, adminRow: { id: 'admin-1' }, isSuspended: false });
    const result = await requireAdmin(supabase as never, 'Bearer good-token');
    expect(result).toEqual({ adminId: 'admin-1' });
  });
});
