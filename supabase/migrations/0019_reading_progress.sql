-- "Continue reading" library: lets a signed-in reader pick up a book where
-- they left off instead of re-searching the shelves and re-picking chapter 1.
--
-- One row per reader-per-book (not per-chapter, and not an append-only log
-- like chapter_reads/arena_votes) -- the primary key on (reader_id,
-- manuscript_id) means selectChapter() upserts this row every time, and the
-- most recent chapter read for a book simply overwrites the previous one.
-- That's the "furthest/most-recent chapter" behaviour the feature wants: a
-- reader who re-reads chapter 2 after finishing chapter 5 lands back on
-- chapter 2 next time, which matches how every comparable reading-progress
-- feature (Kindle's furthest-page sync, Royal Road's last-read marker) works.
create table reading_progress (
  reader_id uuid not null references readers (id) on delete cascade,
  manuscript_id uuid not null references manuscripts (id) on delete cascade,
  chapter_id uuid not null references chapters (id) on delete cascade,
  updated_at timestamptz not null default now(),
  primary key (reader_id, manuscript_id)
);

alter table reading_progress enable row level security;

-- Same shape as 0006's arena_votes/chapter_reads policies: a flat
-- auth.uid() = reader_id check with no cross-table subquery, so this can't
-- trigger the RLS recursion CLAUDE.md warns about (migrations 0005, 0015).
create policy "readers manage own reading progress"
  on reading_progress for all
  using (auth.uid() = reader_id)
  with check (auth.uid() = reader_id);
