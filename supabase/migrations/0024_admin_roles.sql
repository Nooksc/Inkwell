-- Draft admin/moderation layer (design_handoff_inkwell_platform Admin.dc.html
-- mockup, rebuilt on real auth per that task's hard rules). NOT applied to
-- the live database by this task -- review only. See src/routes/admin.ts and
-- web/admin.html for the rest of the draft.
--
-- Role shape: a standalone `admins` table keyed to auth.users(id), NOT a
-- boolean column on writers/readers. Reasoning: an admin is not necessarily
-- also a writer or a reader (Inkwell's own ops/support staff would sign in
-- with a plain Supabase Auth account and nothing else), so bolting is_admin
-- onto two tables that model unrelated identities (writer profile, reader
-- profile) would force every admin to first fake-acquire one of those
-- profiles. A separate table also gives the admin grant its own audit trail
-- (granted_by/created_at) independent of writer/reader lifecycle (e.g.
-- deleting a writer profile must never silently deletion-cascade an admin
-- grant tied to the same person).
--
-- BOOTSTRAPPING NOTE: there is no API path that can create the first admins
-- row -- by design, per the hard rule "real auth only, no self-promotion".
-- The RLS policy below only lets an existing admin read/write the admins
-- table, which is a correct chicken-and-egg dead end for row zero. The
-- human operator must insert the first row by hand, after this migration is
-- reviewed and applied to a real (non-live, per this task's scope) database:
--
--   insert into admins (id, note) values ('<the person''s auth.users UUID>', 'first admin, bootstrapped by hand');
--
-- via the Supabase dashboard's SQL editor (service-role context, bypasses
-- RLS) or `supabase db` CLI access. Every admin after that first one can be
-- added the same way, or (once this draft graduates past review) via a
-- "grant admin" action added to admin.ts that itself requires an existing
-- admin caller -- not built here, since it's not needed to review the shape.

create table admins (
  id uuid primary key references auth.users (id) on delete cascade,
  -- Free-text context for why/when this grant was made -- e.g. "founder",
  -- "support lead, approved by X 2026-08". Not structured; this is a small
  -- allowlist, not a permissions system with levels (no such distinction is
  -- specified anywhere in docs/product-reference.md, so a single flat role
  -- is the smallest reasonable shape per CLAUDE.md's guidance).
  note text,
  created_at timestamptz not null default now()
);

alter table admins enable row level security;

-- SECURITY DEFINER helper, per CLAUDE.md's RLS recursion gotcha (bitten this
-- project in 0005 and 0015): any policy that needs a fact from another
-- RLS-protected table must go through a function like this rather than a
-- raw cross-table subquery, so the check runs as the function owner
-- (bypassing RLS) instead of re-invoking the admins table's own policies
-- and cycling. This one is also self-referential in the naive form (an
-- admins-table policy that queries admins) which is exactly the recursion
-- shape those two prior incidents were about -- security definer breaks it
-- here for the same reason it did there.
create or replace function is_admin(p_user_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (select 1 from admins a where a.id = p_user_id);
$$;

-- Only an existing admin can see who else is an admin. This is the
-- bootstrapping dead-end described above, by design.
create policy "admins read admin list"
  on admins for select
  using (is_admin(auth.uid()));

-- No insert/update/delete policy at all: nobody can self-grant or
-- self-revoke admin through the anon/authenticated API paths, even another
-- admin, on purpose -- this table changes by hand (dashboard/service role)
-- until/unless a reviewed "grant admin" Worker route is added later.

-- --------------------------------------------------------------------------
-- Audit log: every mutating admin action must land a row here (hard rule 5).
-- Kept intentionally simple -- who, did what, to what, when, with a jsonb
-- bag for action-specific detail -- rather than a bespoke table per action
-- type, since the action set is still small and details vary per action.
-- --------------------------------------------------------------------------

create table audit_log (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references admins (id) on delete restrict,
  -- e.g. 'unpublish_manuscript', 'republish_manuscript', 'suspend_writer',
  -- 'reinstate_writer', 'suspend_reader', 'reinstate_reader'. Free text, not
  -- an enum -- new admin actions shouldn't require a migration to log.
  action text not null,
  target_type text not null,
  target_id uuid not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_log_target_idx on audit_log (target_type, target_id);
create index audit_log_admin_idx on audit_log (admin_id);

alter table audit_log enable row level security;

-- Read AND write both admin-only, via the same is_admin() helper (no
-- recursion risk: audit_log's own policies don't query audit_log).
create policy "admins read audit log"
  on audit_log for select
  using (is_admin(auth.uid()));

create policy "admins write audit log"
  on audit_log for insert
  with check (is_admin(auth.uid()));

-- Note: the Worker inserts audit_log rows using the service-role key (same
-- pattern as every other Worker write in this codebase -- see
-- src/lib/supabase.ts), which bypasses RLS entirely. This policy exists so
-- that if the admin UI is ever changed to write directly via the
-- authenticated user's own JWT instead of through the Worker, it still
-- can't be forged by a non-admin, and audit_log stays unreadable to
-- everyone else either way.

-- --------------------------------------------------------------------------
-- Suspension: precise definition.
--
-- A suspended writer/reader keeps their auth.users row and can still sign
-- in to Supabase Auth (Inkwell has no server-side sign-in gate to hook --
-- the frontend calls supabase.auth.signInWithPassword() directly, see
-- web/storefront.js). "Suspended" instead means, consistently, both of:
--
--   1. Every Worker route that authenticates via src/lib/auth.ts
--      (authenticateWriter / authenticateUserId -- i.e. every AI, Stripe,
--      and admin route) refuses the request with 401 once the caller's
--      writers/readers row has is_suspended = true. This is the same choke
--      point every other Worker route already goes through, so this is one
--      change in one file, not one per route.
--   2. RLS additionally blocks the account's own direct-from-browser writes
--      (the anon/authenticated-key path storefront.js and the writer studio
--      use for everything that isn't Worker-mediated -- e.g. a writer
--      editing chapters straight through Supabase, not through the AI
--      Worker). Modeled below for manuscripts/chapters (the core writer
--      content-mutation path this task's admin action targets) using
--      *additive restrictive* policies -- deliberately NOT touching the
--      existing "writers manage own chapters" / "public reads manuscripts
--      with published chapters" policies, which have already caused two
--      recursion regressions (0005, 0014/0015) from being redefined. A
--      restrictive policy is ANDed with the existing permissive ones
--      without needing to drop/recreate them, so this carries none of that
--      risk. The same is_account_suspended() helper can be reused the same
--      way for reader-side write tables (follows, reading_progress,
--      manuscript_ratings) if/when suspension needs to reach those too --
--      not done here to keep this already-large draft migration reviewable.
-- --------------------------------------------------------------------------

alter table writers add column is_suspended boolean not null default false;
alter table readers add column is_suspended boolean not null default false;

create or replace function is_account_suspended(p_user_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select coalesce(
    (select w.is_suspended from writers w where w.id = p_user_id),
    (select r.is_suspended from readers r where r.id = p_user_id),
    false
  );
$$;

create or replace function manuscript_writer_suspended(p_manuscript_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select coalesce(is_account_suspended(m.writer_id), false)
  from manuscripts m
  where m.id = p_manuscript_id;
$$;

-- Restrictive: ANDed with the existing permissive policies on manuscripts,
-- for every command ("for all" covers select/insert/update/delete). Applies
-- to reads too, deliberately -- a suspended writer's manuscripts drop out of
-- storefront/public view entirely, not just "can't be edited further",
-- which matches what a human moderator suspending a writer would expect.
create policy "suspended writers blocked on manuscripts"
  on manuscripts as restrictive for all
  using (not is_account_suspended(writer_id))
  with check (not is_account_suspended(writer_id));

create policy "suspended writers blocked on chapters"
  on chapters as restrictive for all
  using (not manuscript_writer_suspended(chapters.manuscript_id))
  with check (not manuscript_writer_suspended(chapters.manuscript_id));

-- --------------------------------------------------------------------------
-- Admin unpublish/republish: a moderator override distinct from the
-- writer's own is_published flag on chapters. Deliberately a separate
-- manuscript-level flag rather than flipping every chapter's is_published
-- (which would (a) fan out into N row writes per manuscript, and (b) lose
-- the writer's own publish intent, so a later "republish" couldn't tell
-- which chapters the writer actually wanted live). The admin flag instead
-- sits "on top of": a manuscript is publicly visible only when the writer
-- has published it (existing logic, unchanged) AND an admin hasn't pulled it.
-- --------------------------------------------------------------------------

alter table manuscripts add column is_admin_unpublished boolean not null default false;

create or replace function manuscript_admin_unpublished(p_manuscript_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select coalesce(m.is_admin_unpublished, false) from manuscripts m where m.id = p_manuscript_id;
$$;

-- Restrictive read gate: public/anon loses visibility once admin-unpublished;
-- the writer (still able to read their own manuscript) and any admin keep
-- visibility so they can see the moderation state reflected. Additive next
-- to the existing "public reads manuscripts with published chapters" policy
-- -- not a replacement -- for the same recursion-avoidance reason as above.
create policy "admin unpublish hides manuscript from public reads"
  on manuscripts as restrictive for select
  using (
    not manuscripts.is_admin_unpublished
    or manuscripts.writer_id = auth.uid()
    or is_admin(auth.uid())
  );

create policy "admin unpublish hides chapters from public reads"
  on chapters as restrictive for select
  using (
    not manuscript_admin_unpublished(chapters.manuscript_id)
    or is_manuscript_owned_by(chapters.manuscript_id, auth.uid())
    or is_admin(auth.uid())
  );
