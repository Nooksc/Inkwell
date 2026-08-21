-- Multi-tag discovery system, layered on top of the single `genre` column
-- (which stays as-is -- it still drives the storefront's shelf grouping).
-- AO3/Wattpad/ScribbleHub-style: a shared `tags` vocabulary plus a join
-- table linking manuscripts to as many tags as a writer wants.
--
-- RLS shape mirrors the reference pattern from CLAUDE.md hard rule 3
-- (migrations 0005/0015): manuscript_tags' owner check reuses the existing
-- `is_manuscript_owned_by` SECURITY DEFINER function from 0005 rather than a
-- raw cross-table subquery, and its public-read check reuses
-- `manuscript_has_published_chapter` (also from 0005) for the same reason --
-- both functions already bypass RLS internally, so referencing them here
-- can't reintroduce the manuscripts<->chapters recursion those migrations
-- fixed.
--
-- Note on `authenticated`: Supabase has no separate writer-vs-reader
-- Postgres role -- every signed-in account (writer or reader) gets the same
-- plain `authenticated` role. So a tags-insert policy that merely checks
-- `to authenticated` would let any reader account POST directly to
-- /rest/v1/tags and pollute the shared, publicly-readable tag dictionary.
-- The insert policy below instead checks writer status via the
-- `is_writer` SECURITY DEFINER helper (same defensive pattern as
-- `is_manuscript_owned_by`), even though `writers`' own policies (0002)
-- don't currently query `tags` back -- staying consistent protects against
-- that changing later without anyone re-auditing this policy.

create or replace function is_writer(p_user_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (select 1 from writers w where w.id = p_user_id);
$$;

create table tags (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);

alter table tags enable row level security;

-- Tags are a shared, public vocabulary -- anyone can read them (storefront
-- search/pills), and any signed-in writer can add a new one while tagging
-- their own manuscript (the join table below is still what's ownership-
-- gated; the tags dictionary itself has no per-row owner to check against).
create policy "tags are publicly readable"
  on tags for select
  using (true);

create policy "authenticated writers add tags"
  on tags for insert
  to authenticated
  with check (is_writer(auth.uid()));

create table manuscript_tags (
  manuscript_id uuid not null references manuscripts (id) on delete cascade,
  tag_id uuid not null references tags (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (manuscript_id, tag_id)
);

create index manuscript_tags_tag_id_idx on manuscript_tags (tag_id);

alter table manuscript_tags enable row level security;

create policy "writers manage own manuscript tags"
  on manuscript_tags for all
  using (is_manuscript_owned_by(manuscript_tags.manuscript_id, auth.uid()))
  with check (is_manuscript_owned_by(manuscript_tags.manuscript_id, auth.uid()));

create policy "public reads tags for published manuscripts"
  on manuscript_tags for select
  using (manuscript_has_published_chapter(manuscript_tags.manuscript_id));
