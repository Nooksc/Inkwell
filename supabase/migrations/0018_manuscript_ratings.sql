-- Reader star ratings + optional written reviews. Inkwell's catalog is
-- entirely self-published unknowns with no cover-art/name-brand signal to
-- lean on, so a trust signal here matters more than on a name-brand
-- platform -- this is that signal.
--
-- Deliberately NOT the same thing as content_ratings (0002's age-rating /
-- content-warning system gating PublishChapter) -- unrelated table, unrelated
-- concern, do not conflate the two.
--
-- RLS shape follows the reference pattern from CLAUDE.md hard rule 3
-- (migrations 0005/0015) and its most recent application in 0017: the
-- "manage own rating" policy is a same-table self-check (auth.uid() =
-- reader_id, same shape as 0006's chapter_reads/arena_votes -- no
-- cross-table subquery, so no SECURITY DEFINER wrapper needed there), while
-- the public-read policy reuses 0005's `manuscript_has_published_chapter`
-- SECURITY DEFINER function (which already bypasses RLS internally) rather
-- than a raw cross-table subquery, so referencing it here can't reintroduce
-- the manuscripts<->chapters recursion 0005/0015 fixed.

create table manuscript_ratings (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references manuscripts (id) on delete cascade,
  reader_id uuid not null references readers (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  -- Same cap as chapter_comments.body (0022) -- keeps an arbitrarily large
  -- review out of the public "public reads ratings for published
  -- manuscripts" policy below, which storefront.js renders on every viewer's
  -- page load with no truncation of its own.
  review_text text check (review_text is null or char_length(review_text) <= 5000),
  created_at timestamptz not null default now(),
  -- A reader can update their rating (re-rate, add/edit a review) but not
  -- hold two ratings on the same book -- upsert on this constraint is how
  -- web/storefront.js's one-click star widget "submit or update" behaves.
  unique (manuscript_id, reader_id)
);

alter table manuscript_ratings enable row level security;

create policy "readers manage own rating"
  on manuscript_ratings for all
  using (auth.uid() = reader_id)
  -- Without the published-chapter check, a reader who knows (or is handed,
  -- e.g. by the writer while drafting) a manuscript's id could rate/review it
  -- before publish; that row is invisible until the book goes public, but
  -- once it is, an out-of-band pre-publish rating becomes part of the
  -- visible average -- defeating the "trust signal for unknown authors"
  -- purpose this table exists for. Reuses the same SECURITY DEFINER function
  -- the public-read policy below already calls, so no new recursion risk.
  with check (auth.uid() = reader_id and manuscript_has_published_chapter(manuscript_ratings.manuscript_id));

create policy "public reads ratings for published manuscripts"
  on manuscript_ratings for select
  using (manuscript_has_published_chapter(manuscript_ratings.manuscript_id));
