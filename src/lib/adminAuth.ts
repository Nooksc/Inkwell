import type { SupabaseClient } from '@supabase/supabase-js';

export interface AuthenticatedAdmin {
  adminId: string;
}

// Shared authorization check for every /api/admin route (hard rule: "write
// this authorization check once as a shared helper, not copy-pasted per
// route"). Two steps, both required:
//
//   1. A real Supabase Auth JWT identifies a real signed-in user (same
//      verification authenticateUserId does in src/lib/auth.ts).
//   2. That user id has a row in the `admins` table (supabase/migrations/
//      0024_admin_roles.sql). The admins table's own RLS would normally
//      also enforce this, but the Worker connects with the service-role key
//      (bypasses RLS, same as every other Worker->Supabase call in this
//      codebase -- see src/lib/tools/ownership.ts's header comment), so this
//      in-code check is the real gate, not a redundant belt-and-suspenders
//      one.
//
// Deliberately does NOT reuse authenticateUserId wholesale: that function's
// suspension check requires a writers/readers row to exist (an admin may
// have neither -- see 0024's header comment on why admins is a standalone
// table). But an admin identity that IS also a suspended writer/reader must
// not keep full admin power just because the two identities are modeled as
// separate tables -- suspending someone should suspend all the power they
// hold under that person, not just their writer/reader-facing capabilities.
// So this reuses the same is_account_suspended() SECURITY DEFINER helper
// 0024 defines for authenticateUserId, via RPC (bare `supabase.rpc()` call,
// not a cross-table subquery -- no RLS-recursion risk per CLAUDE.md's
// gotcha). It coalesces across writers/readers and returns false when
// neither row exists, so a pure-admin identity is unaffected.
export async function requireAdmin(supabase: SupabaseClient, authHeader: string | undefined): Promise<AuthenticatedAdmin | null> {
  const token = authHeader?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;

  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData.user) return null;

  const userId = userData.user.id;

  const { data: adminRow, error: adminError } = await supabase.from('admins').select('id').eq('id', userId).maybeSingle();
  if (adminError || !adminRow) return null;

  const { data: isBlocked, error: suspendError } = await supabase.rpc('is_account_suspended', { p_user_id: userId });
  if (suspendError || isBlocked) return null;

  return { adminId: userId };
}
