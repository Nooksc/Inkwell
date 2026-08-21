-- Phase 5 (Arena): competitive leaderboard, Champions + Rising Stars.
--
-- LEGAL CONSTRAINT (docs/product-reference.md): Arena placement must be
-- skill/engagement-ranked ONLY. Chance-based draws require trade-promotion
-- permits in NSW/ACT. Nothing in this file may introduce a random element
-- into placement -- ordering here is fully deterministic, including the
-- tie-break. Do not add randomised tie-breaking without legal review.

create table arena_votes (
  manuscript_id uuid not null references manuscripts (id) on delete cascade,
  reader_id uuid not null references readers (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- One vote per reader per book, enforced by the primary key: ballot
  -- stuffing becomes a schema-level impossibility rather than something an
  -- application-layer check has to remember to catch.
  primary key (manuscript_id, reader_id)
);

alter table arena_votes enable row level security;

create policy "readers manage own arena votes"
  on arena_votes for all
  using (auth.uid() = reader_id)
  with check (auth.uid() = reader_id);

create table chapter_reads (
  chapter_id uuid not null references chapters (id) on delete cascade,
  reader_id uuid not null references readers (id) on delete cascade,
  first_read_at timestamptz not null default now(),
  -- Distinct reader per chapter, not raw pageviews -- refreshing a page
  -- must not inflate a book's Arena standing.
  primary key (chapter_id, reader_id)
);

alter table chapter_reads enable row level security;

create policy "readers manage own reads"
  on chapter_reads for all
  using (auth.uid() = reader_id)
  with check (auth.uid() = reader_id);

-- Bracket is DERIVED, never stored. build-plan.md requires it be computed
-- from the manuscript's actual first-publish date specifically so a writer
-- can't park a book in Rising Stars indefinitely by never flipping a column.
create or replace function manuscript_arena_bracket(p_manuscript_id uuid)
returns text
language sql
security definer
stable
as $$
  select case
    when m.first_published_at is null then null
    when m.first_published_at > now() - interval '90 days' then 'rising_stars'
    else 'champions'
  end
  from manuscripts m
  where m.id = p_manuscript_id;
$$;

-- Deterministic ranking. The exact weighting is not specified anywhere in
-- docs/; per CLAUDE.md's "smallest reasonable decision" guidance this treats
-- a vote as worth more than a read because it costs the reader a deliberate
-- action. Recorded as an assumption to revisit, not a fixed product decision.
create or replace function arena_leaderboard(p_bracket text)
returns table (
  book_id uuid,
  book_title text,
  book_genre text,
  book_bracket text,
  distinct_readers bigint,
  vote_count bigint,
  score bigint
)
language sql
security definer
stable
as $$
  select
    m.id,
    m.title,
    m.genre,
    manuscript_arena_bracket(m.id),
    coalesce(r.reader_total, 0),
    coalesce(v.vote_total, 0),
    coalesce(r.reader_total, 0) + (coalesce(v.vote_total, 0) * 5)
  from manuscripts m
  left join (
    select c.manuscript_id as mid, count(distinct cr.reader_id) as reader_total
    from chapter_reads cr
    join chapters c on c.id = cr.chapter_id
    group by c.manuscript_id
  ) r on r.mid = m.id
  left join (
    select av.manuscript_id as mid, count(*) as vote_total
    from arena_votes av
    group by av.manuscript_id
  ) v on v.mid = m.id
  where m.first_published_at is not null
    and manuscript_arena_bracket(m.id) = p_bracket
    and exists (select 1 from chapters c2 where c2.manuscript_id = m.id and c2.arena_submitted)
  -- Deterministic ordering only: score, then earliest first-publish as a
  -- stable tie-break. Never random -- see the legal constraint above.
  order by (coalesce(r.reader_total, 0) + (coalesce(v.vote_total, 0) * 5)) desc,
           m.first_published_at asc;
$$;
