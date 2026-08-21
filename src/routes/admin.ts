import { Hono } from 'hono';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../types';
import { supabaseForEnv } from '../lib/supabase';
import { requireAdmin } from '../lib/adminAuth';

// DRAFT -- see the design_handoff_inkwell_platform admin-dashboard task.
// Not linked from any live navigation and not deployed by that task; new
// files only, reachable by direct URL for review.
//
// Deliberately absent: any Arena score-editing/override route. Arena's
// scoring (migration 0006) is designed to be deterministic and tamper-proof
// for real NSW/ACT anti-gaming reasons -- an admin override would directly
// defeat that, so it's not stubbed here even as a TODO.
export const adminRoutes = new Hono<{ Bindings: Env }>();

// Every mutating route below calls one of the SECURITY DEFINER RPC functions
// from supabase/migrations/0025_admin_actions_atomic.sql instead of doing
// (1) `update ...` then (2) a separate `insert into audit_log` as two
// independent calls. A prior draft did exactly that two-call thing, and a
// security review flagged it: if the second call failed after the first had
// already committed, the mutation landed with no audit row -- a compliance
// gap under hard rule 5. Each RPC function performs the update and the
// audit_log insert inside one function invocation (one implicit
// transaction), so they land together or not at all. The function returns
// the target row's id, or null/no-row if nothing matched -- callers below
// use that to distinguish "done" from "404".
async function callAdminMutationRpc(supabase: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<{ id: string | null; error: string | null }> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { id: null, error: error.message };
  // Postgres functions returning a scalar (uuid) come back as the bare
  // value via the JS client, not wrapped in a row/array.
  return { id: (data as string | null) ?? null, error: null };
}

// --- Manuscripts: list, unpublish, republish ---

adminRoutes.get('/manuscripts', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const admin = await requireAdmin(supabase, c.req.header('Authorization'));
  if (!admin) return c.json({ error: 'unauthorized' }, 401);

  const { data, error } = await supabase
    .from('manuscripts')
    .select('id, title, genre, is_admin_unpublished, first_published_at, created_at, writers(id, display_name, is_suspended)')
    .order('created_at', { ascending: false });
  if (error) return c.json({ error: error.message }, 500);

  return c.json({ manuscripts: data });
});

adminRoutes.post('/manuscripts/:id/unpublish', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const admin = await requireAdmin(supabase, c.req.header('Authorization'));
  if (!admin) return c.json({ error: 'unauthorized' }, 401);

  const manuscriptId = c.req.param('id');
  const { id, error } = await callAdminMutationRpc(supabase, 'admin_set_manuscript_unpublished', {
    p_admin_id: admin.adminId,
    p_manuscript_id: manuscriptId,
    p_unpublished: true,
    p_action: 'unpublish_manuscript',
  });
  if (error) return c.json({ error }, 500);
  if (!id) return c.json({ error: 'manuscript not found' }, 404);

  return c.json({ ok: true });
});

adminRoutes.post('/manuscripts/:id/republish', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const admin = await requireAdmin(supabase, c.req.header('Authorization'));
  if (!admin) return c.json({ error: 'unauthorized' }, 401);

  const manuscriptId = c.req.param('id');
  const { id, error } = await callAdminMutationRpc(supabase, 'admin_set_manuscript_unpublished', {
    p_admin_id: admin.adminId,
    p_manuscript_id: manuscriptId,
    p_unpublished: false,
    p_action: 'republish_manuscript',
  });
  if (error) return c.json({ error }, 500);
  if (!id) return c.json({ error: 'manuscript not found' }, 404);

  return c.json({ ok: true });
});

// --- Writer accounts: list, suspend, reinstate ---

adminRoutes.get('/writers', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const admin = await requireAdmin(supabase, c.req.header('Authorization'));
  if (!admin) return c.json({ error: 'unauthorized' }, 401);

  const { data, error } = await supabase
    .from('writers')
    .select('id, display_name, tier, subscription_status, is_suspended, created_at')
    .order('created_at', { ascending: false });
  if (error) return c.json({ error: error.message }, 500);

  return c.json({ writers: data });
});

adminRoutes.post('/writers/:id/suspend', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const admin = await requireAdmin(supabase, c.req.header('Authorization'));
  if (!admin) return c.json({ error: 'unauthorized' }, 401);

  const writerId = c.req.param('id');
  const { id, error } = await callAdminMutationRpc(supabase, 'admin_set_writer_suspended', {
    p_admin_id: admin.adminId,
    p_writer_id: writerId,
    p_suspended: true,
    p_action: 'suspend_writer',
  });
  if (error) return c.json({ error }, 500);
  if (!id) return c.json({ error: 'writer not found' }, 404);

  return c.json({ ok: true });
});

adminRoutes.post('/writers/:id/reinstate', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const admin = await requireAdmin(supabase, c.req.header('Authorization'));
  if (!admin) return c.json({ error: 'unauthorized' }, 401);

  const writerId = c.req.param('id');
  const { id, error } = await callAdminMutationRpc(supabase, 'admin_set_writer_suspended', {
    p_admin_id: admin.adminId,
    p_writer_id: writerId,
    p_suspended: false,
    p_action: 'reinstate_writer',
  });
  if (error) return c.json({ error }, 500);
  if (!id) return c.json({ error: 'writer not found' }, 404);

  return c.json({ ok: true });
});

// --- Reader accounts: list, suspend, reinstate ---

adminRoutes.get('/readers', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const admin = await requireAdmin(supabase, c.req.header('Authorization'));
  if (!admin) return c.json({ error: 'unauthorized' }, 401);

  const { data, error } = await supabase.from('readers').select('id, display_name, is_suspended, created_at').order('created_at', { ascending: false });
  if (error) return c.json({ error: error.message }, 500);

  return c.json({ readers: data });
});

adminRoutes.post('/readers/:id/suspend', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const admin = await requireAdmin(supabase, c.req.header('Authorization'));
  if (!admin) return c.json({ error: 'unauthorized' }, 401);

  const readerId = c.req.param('id');
  const { id, error } = await callAdminMutationRpc(supabase, 'admin_set_reader_suspended', {
    p_admin_id: admin.adminId,
    p_reader_id: readerId,
    p_suspended: true,
    p_action: 'suspend_reader',
  });
  if (error) return c.json({ error }, 500);
  if (!id) return c.json({ error: 'reader not found' }, 404);

  return c.json({ ok: true });
});

adminRoutes.post('/readers/:id/reinstate', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const admin = await requireAdmin(supabase, c.req.header('Authorization'));
  if (!admin) return c.json({ error: 'unauthorized' }, 401);

  const readerId = c.req.param('id');
  const { id, error } = await callAdminMutationRpc(supabase, 'admin_set_reader_suspended', {
    p_admin_id: admin.adminId,
    p_reader_id: readerId,
    p_suspended: false,
    p_action: 'reinstate_reader',
  });
  if (error) return c.json({ error }, 500);
  if (!id) return c.json({ error: 'reader not found' }, 404);

  return c.json({ ok: true });
});

// --- Audit log: read-only view for the admin UI itself ---

adminRoutes.get('/audit-log', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const admin = await requireAdmin(supabase, c.req.header('Authorization'));
  if (!admin) return c.json({ error: 'unauthorized' }, 401);

  const { data, error } = await supabase.from('audit_log').select('*').order('created_at', { ascending: false }).limit(100);
  if (error) return c.json({ error: error.message }, 500);

  return c.json({ entries: data });
});

// --- Who am I: lets the frontend distinguish "not signed in" from
// "signed in but not an admin" without guessing from a 401 alone ---

adminRoutes.get('/whoami', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const admin = await requireAdmin(supabase, c.req.header('Authorization'));
  if (!admin) return c.json({ isAdmin: false });
  return c.json({ isAdmin: true, adminId: admin.adminId });
});
