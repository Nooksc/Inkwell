-- Fixes a regression introduced by 0014: the raw `exists (select 1 from
-- content_ratings ...)` subquery inside the "writers manage own chapters"
-- WITH CHECK triggers content_ratings' own RLS policy (which queries
-- chapters, joined to manuscripts, to check ownership) -- creating a cycle:
-- chapters policy -> content_ratings policy -> chapters policy -> ...
-- Postgres reports this as "infinite recursion detected in policy for
-- relation \"chapters\"", and it broke every INSERT/UPDATE on chapters
-- (confirmed live: a plain new-chapter insert failed with error 42P17
-- immediately after 0014 was applied), not just the publish path.
--
-- Same root cause and same fix shape as 0005 (manuscripts/chapters
-- recursion) and the ownership check in 0012/0013: move the cross-table
-- check into a SECURITY DEFINER function so it queries content_ratings
-- directly without re-invoking RLS.

create or replace function chapter_has_confirmed_rating(p_chapter_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1 from content_ratings cr
    where cr.chapter_id = p_chapter_id and cr.writer_confirmed = true
  );
$$;

drop policy if exists "writers manage own chapters" on chapters;

create policy "writers manage own chapters"
  on chapters for all
  using (is_manuscript_owned_by(chapters.manuscript_id, auth.uid()))
  with check (
    is_manuscript_owned_by(chapters.manuscript_id, auth.uid())
    and (
      is_published is not true
      or chapter_has_confirmed_rating(chapters.id)
    )
  );
