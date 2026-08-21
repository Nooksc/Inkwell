-- Closes gap-analysis item 1b: the ContentRating -> PublishChapter gate was
-- enforced only in application code (publishChapter.ts), not at the database
-- level. The "writers manage own chapters" RLS policy checked manuscript
-- ownership only, so a writer's own authenticated browser session could set
-- is_published = true directly via the anon-key RLS path with zero
-- content_ratings row, bypassing the ACL content-rating obligation entirely.
--
-- This moves the same check publishChapter.ts already performs into the
-- policy's WITH CHECK clause, so the database refuses the write, not just
-- the app. Known tradeoff (approved 2026-08-11): WITH CHECK re-evaluates on
-- every UPDATE to the row, not just the unpublished->published transition,
-- so if a content_ratings row is ever deleted/unconfirmed after a chapter is
-- already live, further edits to that chapter are blocked until the rating
-- is reconfirmed. Unpublishing (setting is_published to false) is unaffected.

drop policy if exists "writers manage own chapters" on chapters;

create policy "writers manage own chapters"
  on chapters for all
  using (is_manuscript_owned_by(chapters.manuscript_id, auth.uid()))
  with check (
    is_manuscript_owned_by(chapters.manuscript_id, auth.uid())
    and (
      is_published is not true
      or exists (
        select 1 from content_ratings cr
        where cr.chapter_id = chapters.id
          and cr.writer_confirmed = true
      )
    )
  );
