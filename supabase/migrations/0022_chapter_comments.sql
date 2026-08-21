-- Chapter-level comments (end-of-chapter, one flat list -- not Wattpad's
-- inline-paragraph annotations, which is explicitly phased for later per
-- the build brief). A signed-in reader posts one row per comment; anyone
-- can read comments on a chapter that's actually published.

create table chapter_comments (
  id uuid primary key default gen_random_uuid(),
  chapter_id uuid not null references chapters (id) on delete cascade,
  reader_id uuid not null references readers (id) on delete cascade,
  body text not null check (char_length(trim(body)) > 0 and char_length(body) <= 5000),
  created_at timestamptz not null default now()
);

create index chapter_comments_chapter_id_idx on chapter_comments (chapter_id, created_at);

alter table chapter_comments enable row level security;

-- Same flat auth.uid() shape as 0019/0020/0018's "manage own row" policies for
-- USING (so a reader can always see/delete their own rows), but WITH CHECK also
-- has to stop a reader from *inserting* a comment on a chapter they can't
-- actually access -- unpublished, or published-but-paywalled and never
-- unlocked. reader_can_access_chapter() (0011) already encodes exactly that
-- rule ("published AND (free OR completed unlock)") and is SECURITY DEFINER,
-- so referencing the RLS-protected chapters/transactions tables through it
-- here can't trigger the recursion CLAUDE.md warns about (migrations 0005,
-- 0015) -- it's the same pattern 0012/0013 already use for chapter access.
create policy "readers manage own comments"
  on chapter_comments for all
  using (auth.uid() = reader_id)
  with check (auth.uid() = reader_id and reader_can_access_chapter(auth.uid(), chapter_id));

-- Public read is gated on the chapter actually being published. `chapters` is
-- itself RLS-protected and its own policy (0005/0015) checks manuscript
-- ownership + content_ratings -- neither of which queries chapter_comments --
-- so a raw subquery here wouldn't cycle back. Still wrapped in a SECURITY
-- DEFINER function per CLAUDE.md hard rule 3, matching the established
-- pattern (is_manuscript_owned_by in 0005, chapter_has_confirmed_rating in
-- 0015) rather than relying on that direction-of-reference analysis holding
-- forever as chapters' policies evolve.
create or replace function chapter_is_published(p_chapter_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select coalesce((select c.is_published from chapters c where c.id = p_chapter_id), false);
$$;

create policy "public reads comments on published chapters"
  on chapter_comments for select
  using (chapter_is_published(chapter_comments.chapter_id));
