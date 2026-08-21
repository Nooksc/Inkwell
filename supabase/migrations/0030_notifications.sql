-- In-app follower notifications. Migration 0020 (author_follows) explicitly
-- left the follow relationship notification-free "since Inkwell has no
-- transactional email infrastructure yet." This closes the in-app half of
-- that gap without needing any new external service/account -- email
-- notifications are a separate, deliberately deferred follow-up (would need
-- a transactional email provider account the user hasn't set up).

create table notifications (
  id uuid primary key default gen_random_uuid(),
  reader_id uuid not null references readers (id) on delete cascade,
  writer_id uuid not null references writers (id) on delete cascade,
  manuscript_id uuid not null references manuscripts (id) on delete cascade,
  chapter_id uuid not null references chapters (id) on delete cascade,
  -- Free text, not an enum, matching audit_log's reasoning (0024): the
  -- notification type set is still small and will likely grow (e.g. "author
  -- update" posts, once those exist) -- a new type shouldn't need a migration.
  type text not null default 'new_chapter',
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index notifications_reader_unread_idx on notifications (reader_id, read_at);

alter table notifications enable row level security;

-- A reader can read and mark-read only their own notifications. No insert
-- policy at all, on purpose: notifications are only ever created by the
-- Worker's PublishChapter tool (service-role key, bypasses RLS), fanning out
-- to a writer's followers server-side -- a reader has no legitimate reason
-- to insert their own notification row, same bootstrapping shape as 0024's
-- admins table having no self-service insert path.
create policy "readers read own notifications"
  on notifications for select
  using (auth.uid() = reader_id);

create policy "readers mark own notifications read"
  on notifications for update
  using (auth.uid() = reader_id)
  with check (auth.uid() = reader_id);
