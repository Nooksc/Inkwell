-- Phase 1 core schema: writers, manuscripts, chapters, story bible, lore
-- library, content ratings. Column/enum shapes are pinned to what
-- docs/ai-writing-assistant-system-prompt.md's tool schemas actually read
-- and write (StoryBible tiers/entity_types, LoreIngest document_type,
-- ContentRating, PublishChapter's paywall_tier/arena_bracket), not guessed
-- independently, so Phase 2 tool implementations won't need a schema change.

-- Safe to re-run from scratch: drops anything a prior partial run created.
drop table if exists content_ratings cascade;
drop table if exists lore_library_documents cascade;
drop table if exists story_bible_entries cascade;
drop table if exists chapters cascade;
drop table if exists manuscripts cascade;
drop table if exists writers cascade;
drop function if exists set_updated_at cascade;
drop type if exists subscription_tier cascade;
drop type if exists story_bible_tier cascade;

create extension if not exists pgcrypto;

create type subscription_tier as enum ('quill', 'folio', 'imprint', 'dynasty');
create type story_bible_tier as enum ('scene', 'chapter', 'arc', 'global');

create or replace function set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Writers -----------------------------------------------------------------

create table writers (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  tier subscription_tier not null default 'quill',
  stripe_connect_account_id text,
  created_at timestamptz not null default now()
);

alter table writers enable row level security;

create policy "writers read own row"
  on writers for select
  using (auth.uid() = id);

create policy "writers update own row"
  on writers for update
  using (auth.uid() = id);

create policy "writers insert own row"
  on writers for insert
  with check (auth.uid() = id);

-- Manuscripts ---------------------------------------------------------------

create table manuscripts (
  id uuid primary key default gen_random_uuid(),
  writer_id uuid not null references writers (id) on delete cascade,
  title text not null,
  genre text,
  premise text,
  -- Set once, by PublishChapter on a manuscript's first publish. Arena's
  -- Rising Stars bracket (Phase 5) is computed from this, not a manual flag,
  -- per build-plan.md, so it can't be gamed by resetting a flag.
  first_published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index manuscripts_writer_id_idx on manuscripts (writer_id);

create trigger manuscripts_set_updated_at
  before update on manuscripts
  for each row execute function set_updated_at();

alter table manuscripts enable row level security;

create policy "writers manage own manuscripts"
  on manuscripts for all
  using (writer_id = auth.uid())
  with check (writer_id = auth.uid());

-- The "public reads manuscripts with published chapters" policy is defined
-- further down, after the chapters table exists (it references chapters).

-- Chapters --------------------------------------------------------------

create table chapters (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references manuscripts (id) on delete cascade,
  chapter_number integer not null,
  title text,
  content text not null default '',
  word_count integer not null default 0,
  is_published boolean not null default false,
  published_at timestamptz,
  -- Writer-configured unlock tier, or 'free' -- set by PublishChapter, null
  -- until first published (see the tool's required-fields check).
  paywall_tier text,
  arena_submitted boolean not null default false,
  arena_bracket text check (arena_bracket in ('rising_stars', 'champions')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (manuscript_id, chapter_number)
);

create index chapters_manuscript_id_idx on chapters (manuscript_id);

create trigger chapters_set_updated_at
  before update on chapters
  for each row execute function set_updated_at();

alter table chapters enable row level security;

create policy "writers manage own chapters"
  on chapters for all
  using (
    exists (
      select 1 from manuscripts m
      where m.id = chapters.manuscript_id and m.writer_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from manuscripts m
      where m.id = chapters.manuscript_id and m.writer_id = auth.uid()
    )
  );

create policy "public reads published chapters"
  on chapters for select
  using (is_published);

-- Now that chapters exists, add the manuscripts policy that depends on it.
create policy "public reads manuscripts with published chapters"
  on manuscripts for select
  using (
    exists (
      select 1 from chapters c
      where c.manuscript_id = manuscripts.id and c.is_published
    )
  );

-- Story bible entries -----------------------------------------------------

create table story_bible_entries (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references manuscripts (id) on delete cascade,
  tier story_bible_tier not null,
  entity_type text check (entity_type in ('character', 'location', 'faction', 'event', 'artifact', 'rule')),
  name text not null,
  content text not null,
  source_chapter_id uuid references chapters (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index story_bible_entries_lookup_idx on story_bible_entries (manuscript_id, tier, name);

create trigger story_bible_entries_set_updated_at
  before update on story_bible_entries
  for each row execute function set_updated_at();

alter table story_bible_entries enable row level security;

create policy "writers manage own story bible entries"
  on story_bible_entries for all
  using (
    exists (
      select 1 from manuscripts m
      where m.id = story_bible_entries.manuscript_id and m.writer_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from manuscripts m
      where m.id = story_bible_entries.manuscript_id and m.writer_id = auth.uid()
    )
  );

-- Lore library --------------------------------------------------------------

create table lore_library_documents (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references manuscripts (id) on delete cascade,
  document_type text check (document_type in ('worldbuilding', 'style_guide', 'prior_work_lore', 'research_notes', 'other')),
  title text,
  raw_content text not null,
  summary text,
  created_at timestamptz not null default now()
);

create index lore_library_documents_manuscript_id_idx on lore_library_documents (manuscript_id);

alter table lore_library_documents enable row level security;

create policy "writers manage own lore documents"
  on lore_library_documents for all
  using (
    exists (
      select 1 from manuscripts m
      where m.id = lore_library_documents.manuscript_id and m.writer_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from manuscripts m
      where m.id = lore_library_documents.manuscript_id and m.writer_id = auth.uid()
    )
  );

-- Content ratings -----------------------------------------------------------

create table content_ratings (
  id uuid primary key default gen_random_uuid(),
  chapter_id uuid not null unique references chapters (id) on delete cascade,
  -- Free text, not an enum: ContentRating's own spec says this is a
  -- suggestion for the writer to confirm, not an authoritative legal
  -- determination -- an enum here would overstate what the tool provides.
  age_rating text,
  warnings text[] not null default '{}',
  writer_confirmed boolean not null default false,
  created_at timestamptz not null default now()
);

alter table content_ratings enable row level security;

create policy "writers manage own content ratings"
  on content_ratings for all
  using (
    exists (
      select 1 from chapters c
      join manuscripts m on m.id = c.manuscript_id
      where c.id = content_ratings.chapter_id and m.writer_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from chapters c
      join manuscripts m on m.id = c.manuscript_id
      where c.id = content_ratings.chapter_id and m.writer_id = auth.uid()
    )
  );

-- Ratings are storefront metadata (per ContentRating's usage notes), so
-- readers need to see them for any chapter that's actually published.
create policy "public reads ratings for published chapters"
  on content_ratings for select
  using (
    exists (
      select 1 from chapters c
      where c.id = content_ratings.chapter_id and c.is_published
    )
  );
