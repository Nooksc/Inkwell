-- Phase 4 (Storefront): reader profiles and daily check-in coin rewards.
-- Genre shelves/search/chapter lists need no new schema -- they read
-- manuscripts/chapters through the public RLS policies from
-- 0002_phase1_core_schema.sql.

create table readers (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  coins integer not null default 0,
  checkin_streak integer not null default 0,
  last_checkin_date date,
  -- Four-question reader profile for storefront recommendations. The exact
  -- question set isn't specified in docs/product-reference.md beyond "a
  -- four-question reader profile system" -- this is the smallest reasonable
  -- choice per CLAUDE.md's guidance for undocumented specifics, not a fixed
  -- product decision; adjust freely if there's a different intended set.
  favorite_genres text[],
  pacing_preference text check (pacing_preference in ('slow_burn', 'steady', 'fast_paced')),
  preferred_length text check (preferred_length in ('short_story', 'novel', 'serial')),
  content_tolerance text check (content_tolerance in ('light', 'moderate', 'dark_ok')),
  created_at timestamptz not null default now()
);

alter table readers enable row level security;

-- Deliberately no UPDATE policy: coins/streak/profile fields are only ever
-- mutated through the SECURITY DEFINER functions below, each scoped to
-- auth.uid() internally, so a client can never grant itself coins directly.
create policy "readers read own row" on readers for select using (auth.uid() = id);
create policy "readers insert own row" on readers for insert with check (auth.uid() = id);

create or replace function update_reader_profile(
  p_display_name text,
  p_favorite_genres text[],
  p_pacing_preference text,
  p_preferred_length text,
  p_content_tolerance text
)
returns readers
language plpgsql
security definer
as $$
declare
  result readers;
begin
  update readers
  set display_name = coalesce(p_display_name, display_name),
      favorite_genres = coalesce(p_favorite_genres, favorite_genres),
      pacing_preference = coalesce(p_pacing_preference, pacing_preference),
      preferred_length = coalesce(p_preferred_length, preferred_length),
      content_tolerance = coalesce(p_content_tolerance, content_tolerance)
  where id = auth.uid()
  returning * into result;
  return result;
end;
$$;

create or replace function claim_daily_checkin()
returns table (claimed boolean, coins integer, checkin_streak integer)
language plpgsql
security definer
as $$
declare
  existing readers;
  reward constant integer := 10;
  new_coins integer;
  new_streak integer;
begin
  select * into existing from readers where id = auth.uid();
  if existing.id is null then
    raise exception 'reader profile not found';
  end if;

  if existing.last_checkin_date = current_date then
    return query select false, existing.coins, existing.checkin_streak;
    return;
  end if;

  update readers
  set coins = coins + reward,
      checkin_streak = case when existing.last_checkin_date = current_date - 1 then existing.checkin_streak + 1 else 1 end,
      last_checkin_date = current_date
  where id = auth.uid()
  returning coins, checkin_streak into new_coins, new_streak;

  return query select true, new_coins, new_streak;
end;
$$;
