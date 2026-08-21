-- Arena visual restyle (design_handoff_inkwell_platform/Arena.dc.html): the
-- new podium/ranked-list treatment shows a cover thumbnail and author name
-- per row. Neither existed on arena_leaderboard()'s return shape before.
--
-- This ONLY adds columns to the function's output -- the scoring formula,
-- ordering, and tie-break below are byte-for-byte identical to 0006_arena.sql.
-- Do not treat this file as license to touch ranking logic; it's a read-shape
-- change for the UI restyle task only.
--
-- Postgres won't let CREATE OR REPLACE change a function's return columns
-- (error 42P13) -- only its body -- so the old 4-column version has to be
-- dropped first.
drop function if exists arena_leaderboard(text);

create function arena_leaderboard(p_bracket text)
returns table (
  book_id uuid,
  book_title text,
  book_genre text,
  book_bracket text,
  book_cover_url text,
  author_name text,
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
    m.cover_url,
    w.display_name,
    coalesce(r.reader_total, 0),
    coalesce(v.vote_total, 0),
    coalesce(r.reader_total, 0) + (coalesce(v.vote_total, 0) * 5)
  from manuscripts m
  left join writers w on w.id = m.writer_id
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
  -- stable tie-break. Never random -- see the legal constraint in 0006_arena.sql.
  order by (coalesce(r.reader_total, 0) + (coalesce(v.vote_total, 0) * 5)) desc,
           m.first_published_at asc;
$$;
