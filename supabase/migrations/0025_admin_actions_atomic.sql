-- Draft admin layer follow-up (see 0024_admin_roles.sql and
-- src/routes/admin.ts). NOT applied to the live database by this task --
-- review only.
--
-- Fixes a security-review finding on the original draft: every mutating
-- admin route did (1) `update ...` then (2) a separate `insert into
-- audit_log`, as two independent Supabase calls from the Worker. If step 2
-- failed after step 1 committed (network blip, RLS misconfig, service-role
-- hiccup), the mutation landed with no audit row -- a real compliance gap
-- under hard rule 5 ("every admin action that mutates data must be logged
-- somewhere queryable"), since nothing tied the two writes into one unit of
-- work.
--
-- Fix: move each mutation + its audit_log insert into a single SECURITY
-- DEFINER Postgres function, invoked by the Worker over one `supabase.rpc()`
-- call. A single function invocation runs inside one implicit transaction --
-- if the audit_log insert raises, the update it followed is rolled back
-- with it, so the two either both land or neither does. (SECURITY DEFINER
-- is also required here independent of the recursion concern: the Worker
-- calls these via the anon/authenticated RPC path in principle, and the
-- functions need to write audit_log, which only admins can write per its
-- RLS policy -- see 0024. In practice the Worker holds the service-role key
-- and could bypass RLS directly, but going through these functions keeps
-- the atomicity guarantee regardless of which key ends up calling them.)
--
-- Each function re-checks is_admin(p_admin_id) itself rather than trusting
-- the caller blindly, even though src/routes/admin.ts's requireAdmin() has
-- already verified the caller before invoking these -- defense in depth per
-- CLAUDE.md's RLS recursion/authorization posture, and cheap correctness
-- insurance if these functions are ever called from anywhere else.

create or replace function admin_set_manuscript_unpublished(
  p_admin_id uuid,
  p_manuscript_id uuid,
  p_unpublished boolean,
  p_action text
)
returns uuid
language plpgsql
security definer
as $$
declare
  v_id uuid;
begin
  if not is_admin(p_admin_id) then
    raise exception 'not an admin';
  end if;

  update manuscripts
  set is_admin_unpublished = p_unpublished
  where id = p_manuscript_id
  returning id into v_id;

  if v_id is null then
    return null;
  end if;

  insert into audit_log (admin_id, action, target_type, target_id)
  values (p_admin_id, p_action, 'manuscript', p_manuscript_id);

  return v_id;
end;
$$;

create or replace function admin_set_writer_suspended(
  p_admin_id uuid,
  p_writer_id uuid,
  p_suspended boolean,
  p_action text
)
returns uuid
language plpgsql
security definer
as $$
declare
  v_id uuid;
begin
  if not is_admin(p_admin_id) then
    raise exception 'not an admin';
  end if;

  update writers
  set is_suspended = p_suspended
  where id = p_writer_id
  returning id into v_id;

  if v_id is null then
    return null;
  end if;

  insert into audit_log (admin_id, action, target_type, target_id)
  values (p_admin_id, p_action, 'writer', p_writer_id);

  return v_id;
end;
$$;

create or replace function admin_set_reader_suspended(
  p_admin_id uuid,
  p_reader_id uuid,
  p_suspended boolean,
  p_action text
)
returns uuid
language plpgsql
security definer
as $$
declare
  v_id uuid;
begin
  if not is_admin(p_admin_id) then
    raise exception 'not an admin';
  end if;

  update readers
  set is_suspended = p_suspended
  where id = p_reader_id
  returning id into v_id;

  if v_id is null then
    return null;
  end if;

  insert into audit_log (admin_id, action, target_type, target_id)
  values (p_admin_id, p_action, 'reader', p_reader_id);

  return v_id;
end;
$$;

-- --------------------------------------------------------------------------
-- Second finding from the same review: requireAdmin() (src/lib/adminAuth.ts)
-- deliberately didn't reuse authenticateUserId's suspension check, reasoning
-- that an admin may have no writers/readers row at all. True, but it also
-- meant a person who is *both* a suspended writer/reader *and* an admin kept
-- full admin power -- suspending their writer account didn't touch their
-- separate admin grant. That's a real gap, not just a documented tradeoff:
-- close it by having requireAdmin additionally refuse callers whose
-- writers/readers row (if any) is suspended.
--
-- No new function needed here: 0024 already defines is_account_suspended(),
-- a SECURITY DEFINER function that coalesces across writers/readers and
-- returns false (not null/error) when neither row exists -- exactly the
-- "pure-admin identity with no writer/reader row is unaffected" behavior
-- this needs. src/lib/adminAuth.ts calls it directly via
-- `supabase.rpc('is_account_suspended', { p_user_id })`.
