import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mocked before importing the module under test so adminRoutes picks up the
// fakes -- standard vitest hoisting pattern for module-level mocks.
vi.mock('../lib/supabase', () => ({
  supabaseForEnv: vi.fn(),
}));
vi.mock('../lib/adminAuth', () => ({
  requireAdmin: vi.fn(),
}));

import { adminRoutes } from './admin';
import { supabaseForEnv } from '../lib/supabase';
import { requireAdmin } from '../lib/adminAuth';

// Records every .from(table) call (for the GET/list routes, which still
// read straight off tables) and every .rpc(fn, args) call (for the mutating
// routes, which now go through the atomic admin_* Postgres functions in
// supabase/migrations/0025_admin_actions_atomic.sql instead of a separate
// update + audit_log insert). Each test scripts the response for whichever
// table/rpc it cares about.
function fakeSupabase(opts: {
  fromResponses?: Record<string, { data: unknown; error: { message: string } | null }>;
  rpcResponses?: Record<string, { data: unknown; error: { message: string } | null }>;
}) {
  const fromResponses = opts.fromResponses ?? {};
  const rpcResponses = opts.rpcResponses ?? {};
  const fromCalls: Array<{ table: string }> = [];
  const rpcCalls: Array<{ fn: string; args: unknown }> = [];

  return {
    from: vi.fn((table: string) => {
      fromCalls.push({ table });
      const builder: Record<string, unknown> = {};
      builder.select = vi.fn(() => builder);
      builder.eq = vi.fn(() => builder);
      // GET /manuscripts, /writers, /readers all end with .order(...) as the
      // terminal (awaited) call; GET /audit-log ends with .order(...).limit(...)
      // instead, so .order() must itself return a builder that is both
      // awaitable (thenable) and has .limit() -- a plain object with a
      // .then works for `await`.
      const terminal = Promise.resolve(fromResponses[table] ?? { data: [], error: null });
      builder.order = vi.fn(() => ({
        then: terminal.then.bind(terminal),
        catch: terminal.catch.bind(terminal),
        limit: vi.fn(async () => fromResponses[table] ?? { data: [], error: null }),
      }));
      return builder;
    }),
    rpc: vi.fn(async (fn: string, args: unknown) => {
      rpcCalls.push({ fn, args });
      return rpcResponses[fn] ?? { data: null, error: null };
    }),
    _fromCalls: fromCalls,
    _rpcCalls: rpcCalls,
  };
}

const NOT_ADMIN = { headers: { Authorization: 'Bearer not-an-admin-token' } };
const AS_ADMIN = { headers: { Authorization: 'Bearer good-admin-token' } };

beforeEach(() => {
  vi.mocked(requireAdmin).mockReset();
  vi.mocked(supabaseForEnv).mockReset();
});

describe('POST /writers/:id/suspend', () => {
  it('rejects with 401 and never touches the database when the caller is not an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue(null);
    const supabase = fakeSupabase({});
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/writers/writer-1/suspend', { method: 'POST', ...NOT_ADMIN });

    expect(res.status).toBe(401);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('suspends the writer and writes a matching audit_log row atomically when the caller is an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const supabase = fakeSupabase({ rpcResponses: { admin_set_writer_suspended: { data: 'writer-1', error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/writers/writer-1/suspend', { method: 'POST', ...AS_ADMIN });

    expect(res.status).toBe(200);
    expect(supabase._rpcCalls).toContainEqual({
      fn: 'admin_set_writer_suspended',
      args: { p_admin_id: 'admin-1', p_writer_id: 'writer-1', p_suspended: true, p_action: 'suspend_writer' },
    });
  });

  it('returns 404 without treating it as an error when the writer does not exist', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const supabase = fakeSupabase({ rpcResponses: { admin_set_writer_suspended: { data: null, error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/writers/does-not-exist/suspend', { method: 'POST', ...AS_ADMIN });

    expect(res.status).toBe(404);
  });

  it('returns 500 when the RPC itself errors (e.g. audit_log insert failed and the transaction rolled back)', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const supabase = fakeSupabase({ rpcResponses: { admin_set_writer_suspended: { data: null, error: { message: 'boom' } } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/writers/writer-1/suspend', { method: 'POST', ...AS_ADMIN });

    expect(res.status).toBe(500);
  });
});

describe('POST /writers/:id/reinstate', () => {
  it('rejects with 401 when the caller is not an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue(null);
    const supabase = fakeSupabase({});
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/writers/writer-1/reinstate', { method: 'POST', ...NOT_ADMIN });
    expect(res.status).toBe(401);
  });

  it('reinstates the writer via the same RPC with p_suspended: false when the caller is an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const supabase = fakeSupabase({ rpcResponses: { admin_set_writer_suspended: { data: 'writer-1', error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/writers/writer-1/reinstate', { method: 'POST', ...AS_ADMIN });

    expect(res.status).toBe(200);
    expect(supabase._rpcCalls).toContainEqual({
      fn: 'admin_set_writer_suspended',
      args: { p_admin_id: 'admin-1', p_writer_id: 'writer-1', p_suspended: false, p_action: 'reinstate_writer' },
    });
  });

  it('returns 404 when the writer does not exist', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const supabase = fakeSupabase({ rpcResponses: { admin_set_writer_suspended: { data: null, error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/writers/does-not-exist/reinstate', { method: 'POST', ...AS_ADMIN });
    expect(res.status).toBe(404);
  });
});

describe('POST /readers/:id/suspend', () => {
  it('rejects with 401 when the caller is not an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue(null);
    const supabase = fakeSupabase({});
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/readers/reader-1/suspend', { method: 'POST', ...NOT_ADMIN });
    expect(res.status).toBe(401);
  });

  it('suspends the reader and logs it atomically when the caller is an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const supabase = fakeSupabase({ rpcResponses: { admin_set_reader_suspended: { data: 'reader-1', error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/readers/reader-1/suspend', { method: 'POST', ...AS_ADMIN });

    expect(res.status).toBe(200);
    expect(supabase._rpcCalls).toContainEqual({
      fn: 'admin_set_reader_suspended',
      args: { p_admin_id: 'admin-1', p_reader_id: 'reader-1', p_suspended: true, p_action: 'suspend_reader' },
    });
  });

  it('returns 404 when the reader does not exist', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const supabase = fakeSupabase({ rpcResponses: { admin_set_reader_suspended: { data: null, error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/readers/does-not-exist/suspend', { method: 'POST', ...AS_ADMIN });
    expect(res.status).toBe(404);
  });
});

describe('POST /readers/:id/reinstate', () => {
  it('rejects with 401 when the caller is not an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue(null);
    const supabase = fakeSupabase({});
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/readers/reader-1/reinstate', { method: 'POST', ...NOT_ADMIN });
    expect(res.status).toBe(401);
  });

  it('reinstates the reader when the caller is an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const supabase = fakeSupabase({ rpcResponses: { admin_set_reader_suspended: { data: 'reader-1', error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/readers/reader-1/reinstate', { method: 'POST', ...AS_ADMIN });

    expect(res.status).toBe(200);
    expect(supabase._rpcCalls).toContainEqual({
      fn: 'admin_set_reader_suspended',
      args: { p_admin_id: 'admin-1', p_reader_id: 'reader-1', p_suspended: false, p_action: 'reinstate_reader' },
    });
  });
});

describe('POST /manuscripts/:id/unpublish', () => {
  it('rejects with 401 when the caller is not an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue(null);
    const supabase = fakeSupabase({});
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/manuscripts/ms-1/unpublish', { method: 'POST', ...NOT_ADMIN });
    expect(res.status).toBe(401);
  });

  it('unpublishes the manuscript and logs it atomically when the caller is an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const supabase = fakeSupabase({ rpcResponses: { admin_set_manuscript_unpublished: { data: 'ms-1', error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/manuscripts/ms-1/unpublish', { method: 'POST', ...AS_ADMIN });

    expect(res.status).toBe(200);
    expect(supabase._rpcCalls).toContainEqual({
      fn: 'admin_set_manuscript_unpublished',
      args: { p_admin_id: 'admin-1', p_manuscript_id: 'ms-1', p_unpublished: true, p_action: 'unpublish_manuscript' },
    });
  });

  it('returns 404 when the manuscript does not exist', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const supabase = fakeSupabase({ rpcResponses: { admin_set_manuscript_unpublished: { data: null, error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/manuscripts/does-not-exist/unpublish', { method: 'POST', ...AS_ADMIN });
    expect(res.status).toBe(404);
  });
});

describe('POST /manuscripts/:id/republish', () => {
  it('rejects with 401 when the caller is not an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue(null);
    const supabase = fakeSupabase({});
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/manuscripts/ms-1/republish', { method: 'POST', ...NOT_ADMIN });
    expect(res.status).toBe(401);
  });

  it('republishes the manuscript via the same RPC with p_unpublished: false when the caller is an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const supabase = fakeSupabase({ rpcResponses: { admin_set_manuscript_unpublished: { data: 'ms-1', error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/manuscripts/ms-1/republish', { method: 'POST', ...AS_ADMIN });

    expect(res.status).toBe(200);
    expect(supabase._rpcCalls).toContainEqual({
      fn: 'admin_set_manuscript_unpublished',
      args: { p_admin_id: 'admin-1', p_manuscript_id: 'ms-1', p_unpublished: false, p_action: 'republish_manuscript' },
    });
  });

  it('returns 404 when the manuscript does not exist', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const supabase = fakeSupabase({ rpcResponses: { admin_set_manuscript_unpublished: { data: null, error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/manuscripts/does-not-exist/republish', { method: 'POST', ...AS_ADMIN });
    expect(res.status).toBe(404);
  });
});

describe('GET /manuscripts', () => {
  it('rejects with 401 when the caller is not an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue(null);
    const supabase = fakeSupabase({});
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/manuscripts', NOT_ADMIN);
    expect(res.status).toBe(401);
  });

  it('lists manuscripts when the caller is an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const rows = [{ id: 'ms-1', title: 'Draft One' }];
    const supabase = fakeSupabase({ fromResponses: { manuscripts: { data: rows, error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/manuscripts', AS_ADMIN);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ manuscripts: rows });
  });
});

describe('GET /writers', () => {
  it('rejects with 401 when the caller is not an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue(null);
    const supabase = fakeSupabase({});
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/writers', NOT_ADMIN);
    expect(res.status).toBe(401);
  });

  it('lists writers when the caller is an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const rows = [{ id: 'writer-1', display_name: 'A. Writer' }];
    const supabase = fakeSupabase({ fromResponses: { writers: { data: rows, error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/writers', AS_ADMIN);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ writers: rows });
  });
});

describe('GET /readers', () => {
  it('rejects with 401 when the caller is not an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue(null);
    const supabase = fakeSupabase({});
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/readers', NOT_ADMIN);
    expect(res.status).toBe(401);
  });

  it('lists readers when the caller is an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const rows = [{ id: 'reader-1', display_name: 'A. Reader' }];
    const supabase = fakeSupabase({ fromResponses: { readers: { data: rows, error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/readers', AS_ADMIN);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ readers: rows });
  });
});

describe('GET /audit-log', () => {
  it('rejects with 401 when the caller is not an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue(null);
    const supabase = fakeSupabase({});
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/audit-log', NOT_ADMIN);
    expect(res.status).toBe(401);
  });

  it('lists audit log entries when the caller is an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const rows = [{ id: 'log-1', action: 'suspend_writer' }];
    const supabase = fakeSupabase({ fromResponses: { audit_log: { data: rows, error: null } } });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/audit-log', AS_ADMIN);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ entries: rows });
  });
});

describe('GET /whoami', () => {
  it('reports isAdmin: false without a 401 when the caller is not an admin (lets the frontend distinguish signed-out from non-admin)', async () => {
    vi.mocked(requireAdmin).mockResolvedValue(null);
    const supabase = fakeSupabase({});
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/whoami', NOT_ADMIN);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ isAdmin: false });
  });

  it('reports isAdmin: true with the adminId when the caller is an admin', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ adminId: 'admin-1' });
    const supabase = fakeSupabase({});
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);

    const res = await adminRoutes.request('/whoami', AS_ADMIN);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ isAdmin: true, adminId: 'admin-1' });
  });
});
