-- Author-follow relationship: lets a reader follow a writer and check a
-- "Following" shelf for updates themselves. Deliberately relationship +
-- UI only -- no email/push notification is wired up here, since Inkwell has
-- no transactional email infrastructure yet (separately tracked gap). See
-- the follow-insert call site in web/storefront.js for where a future
-- notification trigger would hook in.

create table follows (
  reader_id uuid not null references readers (id) on delete cascade,
  writer_id uuid not null references writers (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (reader_id, writer_id)
);

create index follows_writer_id_idx on follows (writer_id);

alter table follows enable row level security;

-- Same flat auth.uid() shape as 0019's reading_progress policy -- no
-- cross-table subquery, so this can't trigger the RLS recursion CLAUDE.md
-- warns about (migrations 0005, 0015).
create policy "readers manage own follows"
  on follows for all
  using (auth.uid() = reader_id)
  with check (auth.uid() = reader_id);

-- Kept minimal per the brief: a writer can only read who follows *them*
-- (their own writer_id), nothing else. A second permissive SELECT policy is
-- additive with the one above, not a replacement for it.
create policy "writers read own followers"
  on follows for select
  using (auth.uid() = writer_id);
