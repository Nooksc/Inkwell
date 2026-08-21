-- Fixes infinite recursion in RLS between manuscripts and chapters: the
-- manuscripts public-read policy queries chapters, and chapters' owner
-- policy queries manuscripts -- each triggers the other's policies in turn,
-- cycling indefinitely. These SECURITY DEFINER helpers run as their owner
-- (postgres, which bypasses RLS), breaking the cycle at its root instead of
-- patching around it.

create or replace function manuscript_has_published_chapter(p_manuscript_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (select 1 from chapters c where c.manuscript_id = p_manuscript_id and c.is_published);
$$;

create or replace function is_manuscript_owned_by(p_manuscript_id uuid, p_writer_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (select 1 from manuscripts m where m.id = p_manuscript_id and m.writer_id = p_writer_id);
$$;

drop policy if exists "public reads manuscripts with published chapters" on manuscripts;
create policy "public reads manuscripts with published chapters"
  on manuscripts for select
  using (manuscript_has_published_chapter(manuscripts.id));

drop policy if exists "writers manage own chapters" on chapters;
create policy "writers manage own chapters"
  on chapters for all
  using (is_manuscript_owned_by(chapters.manuscript_id, auth.uid()))
  with check (is_manuscript_owned_by(chapters.manuscript_id, auth.uid()));
