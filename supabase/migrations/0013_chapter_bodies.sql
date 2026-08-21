-- Replaces column-level GRANT/REVOKE (migration 0012) as the paywall
-- enforcement mechanism, after 0012 was confirmed NOT to work: anon still read
-- `content` directly after the revoke was run. Root cause wasn't pinned down
-- with certainty (a competing grant to PUBLIC or a different grantor, versus
-- the same silent whole-script rollback that has bitten this project three
-- times before), and it didn't need to be: column privileges are a mechanism
-- this project has never used successfully, while RLS has worked every single
-- time it's been applied correctly (manuscripts/chapters visibility, arena
-- votes, reader tool boundaries). Moving chapter text to its own table lets the
-- paywall use that proven mechanism instead, and it resolves the uncertainty
-- outright: if `content` doesn't exist as a column on `chapters` at all, there
-- is nothing left to leak regardless of why the grant approach failed.

create table if not exists chapter_bodies (
  chapter_id uuid primary key references chapters (id) on delete cascade,
  content text not null default ''
);

-- Backfill before chapters.content is dropped.
insert into chapter_bodies (chapter_id, content)
select id, content from chapters
on conflict (chapter_id) do nothing;

alter table chapter_bodies enable row level security;

-- Owner (writer) has full read/write on their own chapters' bodies, regardless
-- of publish state or price -- the same rule as chapters itself.
drop policy if exists "writers manage own chapter bodies" on chapter_bodies;
create policy "writers manage own chapter bodies"
  on chapter_bodies for all
  using (
    exists (
      select 1 from chapters c
      where c.id = chapter_bodies.chapter_id
        and is_manuscript_owned_by(c.manuscript_id, auth.uid())
    )
  )
  with check (
    exists (
      select 1 from chapters c
      where c.id = chapter_bodies.chapter_id
        and is_manuscript_owned_by(c.manuscript_id, auth.uid())
    )
  );

-- Readers (including anon) get exactly the paywall rule already proven in the
-- Reader agent's access-boundary function: published AND (free OR unlocked by a
-- completed purchase). auth.uid() is null for anon; the free-tier branch inside
-- reader_can_access_chapter doesn't reference the reader id at all, so free
-- chapters still resolve correctly for anonymous visitors.
drop policy if exists "readers read accessible chapter bodies" on chapter_bodies;
create policy "readers read accessible chapter bodies"
  on chapter_bodies for select
  using (reader_can_access_chapter(auth.uid(), chapter_bodies.chapter_id));

grant select, insert, update, delete on chapter_bodies to authenticated;
grant select on chapter_bodies to anon;
grant all on chapter_bodies to service_role;

-- Now safe to remove the leaky column entirely -- this is what actually closes
-- the hole, independent of whatever was wrong with the grants in 0012.
alter table chapters drop column if exists content;

-- Rewrite the two functions that read chapter text to source from the new
-- table. Both keep their exact signature and return type, so nothing calling
-- them (the Worker, the storefront, the Studio editor) needs to change.

create or replace function chapter_content_for_viewer(p_chapter_id uuid)
returns text
language plpgsql
security definer
stable
as $$
declare
  chapter_content text;
  owns boolean;
begin
  select is_manuscript_owned_by(c.manuscript_id, auth.uid())
    into owns
  from chapters c
  where c.id = p_chapter_id;

  if not found then
    return null;
  end if;

  if owns then
    select content into chapter_content from chapter_bodies where chapter_id = p_chapter_id;
    return coalesce(chapter_content, '');
  end if;

  if reader_can_access_chapter(auth.uid(), p_chapter_id) then
    select content into chapter_content from chapter_bodies where chapter_id = p_chapter_id;
    return coalesce(chapter_content, '');
  end if;

  return null;
end;
$$;

create or replace function reader_recap_chapters(
  p_reader_id uuid,
  p_manuscript_id uuid,
  p_limit integer default 3
)
returns table (
  recap_chapter_number integer,
  recap_title text,
  recap_content text
)
language sql
security definer
stable
as $$
  select c.chapter_number, c.title, cb.content
  from chapters c
  join chapter_bodies cb on cb.chapter_id = c.id
  join chapter_reads cr on cr.chapter_id = c.id and cr.reader_id = p_reader_id
  where c.manuscript_id = p_manuscript_id
    and c.is_published
    and reader_can_access_chapter(p_reader_id, c.id)
  order by c.chapter_number desc
  limit greatest(1, least(coalesce(p_limit, 3), 5));
$$;

-- Proof: content is gone from chapters, chapter_bodies exists and is RLS-armed,
-- and the row count matches (nothing lost in the backfill).
select
  (select count(*) from information_schema.columns where table_name = 'chapters' and column_name = 'content') as chapters_content_column_count,
  (select count(*) from chapter_bodies) as chapter_bodies_rows,
  (select count(*) from chapters) as chapters_rows,
  (select relrowsecurity from pg_class where relname = 'chapter_bodies') as rls_enabled;
