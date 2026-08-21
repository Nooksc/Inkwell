-- Closes the paywall. See docs/gap-analysis.md item 1.
--
-- The hole: `create policy "public reads published chapters" on chapters for
-- select using (is_published)` granted every reader the whole row, including
-- `content`, for every published chapter regardless of paywall_tier or whether
-- they had paid. No policy anywhere referenced paywall_tier or transactions. The
-- storefront then fetched content for all chapters and rendered it
-- unconditionally, so the "Unlock chapter" button sat beside text the reader was
-- already reading. Since the publishable key ships to every browser by design,
-- all paid content was effectively free.
--
-- Why this isn't just a tighter row policy: RLS is row-level. Hiding a paid
-- chapter's row entirely would also hide its title and number, so readers could
-- neither see that later chapters exist nor be sold them. Metadata must stay
-- public while `content` must not. That requires column privileges, which are
-- role-wide, plus a SECURITY DEFINER accessor for the legitimate cases.

-- 1. Metadata stays readable; `content` does not ------------------------------
--
-- Postgres has no way to revoke one column while a table-wide SELECT grant
-- stands, so the grant is replaced with an explicit column list omitting
-- `content`. Writers lose direct content reads too -- deliberately; they come
-- back through the accessor below, which is the only place the rule lives.
revoke select on chapters from anon, authenticated;

grant select (
  id, manuscript_id, chapter_number, title, word_count,
  is_published, published_at, paywall_tier,
  arena_submitted, arena_bracket, created_at, updated_at
) on chapters to anon, authenticated;

-- The Worker connects as service_role and must keep full access (its tools read
-- and write manuscript text); stated explicitly rather than left to inheritance.
grant all on chapters to service_role;

-- Writers still need to write. Column-level SELECT and UPDATE are separate
-- privileges, so revoking the former above does not touch the latter -- but make
-- it explicit so a future reader doesn't assume the editor is broken.
grant insert, update, delete on chapters to authenticated;

-- 2. The single accessor for chapter text ------------------------------------
--
-- Returns content in exactly two cases:
--   a) the caller owns the manuscript (any state -- drafts included), or
--   b) the chapter is published AND (free OR unlocked by a completed purchase).
-- Anything else returns null, which the UI renders as a locked state. Null is
-- distinguishable from a genuinely empty chapter, which returns ''.
--
-- reader_can_access_chapter() (0011) already encodes the paywall rule and is
-- reused rather than restated, so there is one definition of "paid for".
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
  select is_manuscript_owned_by(c.manuscript_id, auth.uid()), c.content
    into owns, chapter_content
  from chapters c
  where c.id = p_chapter_id;

  if not found then
    return null;
  end if;

  if owns then
    return chapter_content;
  end if;

  if reader_can_access_chapter(auth.uid(), p_chapter_id) then
    return chapter_content;
  end if;

  return null;
end;
$$;

-- Anonymous visitors may read free published chapters, so anon needs this too.
grant execute on function chapter_content_for_viewer(uuid) to anon, authenticated;

-- 3. Row policy: metadata for published chapters ------------------------------
--
-- Unchanged in effect and deliberately still `is_published`: locked chapters
-- must remain visible as rows so readers can see they exist and buy them. The
-- paywall is enforced by the column grant in (1), not here.
drop policy if exists "public reads published chapters" on chapters;
create policy "public reads published chapters"
  on chapters for select
  using (is_published);

-- 4. Proof ---------------------------------------------------------------------
-- `content` must be absent for anon/authenticated and present for service_role.
select grantee, string_agg(column_name, ', ' order by column_name) as selectable_columns
from information_schema.column_privileges
where table_name = 'chapters'
  and privilege_type = 'SELECT'
  and grantee in ('anon', 'authenticated', 'service_role')
group by grantee
order by grantee;
