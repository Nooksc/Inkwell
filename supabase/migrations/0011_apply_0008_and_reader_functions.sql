-- Catch-up migration, 2026-07-30.
--
-- Why this exists: an audit found that 0008_transactions.sql had never actually
-- been applied to the database, even though the file was in the repo and the
-- project's notes recorded it as done. It surfaced only when a reader function
-- referenced `transactions` and Postgres returned
--   42P01: relation "transactions" does not exist
-- which had also been silently rolling back every attempt to apply 0010.
--
-- Consequence worth remembering: the Stripe webhook in src/routes/stripe.ts
-- writes to `transactions`, so payment recording could never have worked. That is
-- the real reason no checkout had ever reached 'completed'.
--
-- This file re-applies 0008 idempotently, then creates the reader-agent
-- functions that depend on it (the 0010 tables already exist).

-- Part 1: 0008_transactions ---------------------------------------------------

create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('unlock', 'donation')),
  reader_id uuid not null references readers (id) on delete cascade,
  writer_id uuid not null references writers (id) on delete cascade,
  manuscript_id uuid references manuscripts (id) on delete set null,
  chapter_id uuid references chapters (id) on delete set null,
  amount_usd_cents integer not null,
  platform_fee_usd_cents integer not null,
  stripe_checkout_session_id text unique,
  stripe_payment_intent_id text,
  status text not null default 'pending' check (status in ('pending', 'completed', 'failed', 'refunded')),
  created_at timestamptz not null default now()
);

create index if not exists transactions_reader_id_idx on transactions (reader_id);
create index if not exists transactions_writer_id_idx on transactions (writer_id);

alter table transactions enable row level security;

-- Deliberately no INSERT/UPDATE policy: rows are only ever written by the Worker
-- after it has verified a Stripe webhook signature. A client-side write here
-- would let a browser declare its own purchase 'completed' without Stripe ever
-- being involved.
drop policy if exists "readers view own purchases" on transactions;
create policy "readers view own purchases" on transactions for select using (auth.uid() = reader_id);

drop policy if exists "writers view own earnings" on transactions;
create policy "writers view own earnings" on transactions for select using (auth.uid() = writer_id);

-- Part 2: reader-agent functions ---------------------------------------------
-- See 0010_reader_agent.sql for the full rationale. In short: the Worker holds
-- the service role key and bypasses RLS, so the published / unlocked /
-- already-read predicates in these functions ARE the security boundary.

create or replace function increment_reader_ai_usage(
  p_reader_id uuid,
  p_day date,
  p_month date,
  p_cost_cents numeric
)
returns void
language plpgsql
security definer
as $$
begin
  insert into reader_ai_daily (reader_id, day, message_count)
  values (p_reader_id, p_day, 1)
  on conflict (reader_id, day)
  do update set message_count = reader_ai_daily.message_count + 1;

  insert into reader_ai_monthly (month, message_count, spend_usd_cents)
  values (p_month, 1, p_cost_cents)
  on conflict (month)
  do update set
    message_count = reader_ai_monthly.message_count + 1,
    spend_usd_cents = reader_ai_monthly.spend_usd_cents + excluded.spend_usd_cents;
end;
$$;

-- Published AND (free OR unlocked by a *completed* purchase). 'pending' must not
-- grant access. paywall_tier null = not free (fail closed).
create or replace function reader_can_access_chapter(p_reader_id uuid, p_chapter_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1 from chapters c
    where c.id = p_chapter_id
      and c.is_published
      and (
        c.paywall_tier = 'free'
        or exists (
          select 1 from transactions t
          where t.chapter_id = c.id
            and t.reader_id = p_reader_id
            and t.type = 'unlock'
            and t.status = 'completed'
        )
      )
  );
$$;

-- The spoiler ceiling: only chapters this reader has actually read.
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
  select c.chapter_number, c.title, c.content
  from chapters c
  join chapter_reads cr on cr.chapter_id = c.id and cr.reader_id = p_reader_id
  where c.manuscript_id = p_manuscript_id
    and c.is_published
    and reader_can_access_chapter(p_reader_id, c.id)
  order by c.chapter_number desc
  limit greatest(1, least(coalesce(p_limit, 3), 5));
$$;

create or replace function reader_storefront_search(
  p_query text default null,
  p_genre text default null,
  p_limit integer default 8
)
returns table (
  result_manuscript_id uuid,
  result_title text,
  result_genre text,
  result_premise text,
  result_published_chapters integer,
  result_free_chapters integer,
  result_total_words integer,
  result_first_published_at timestamptz
)
language sql
security definer
stable
as $$
  select
    m.id,
    m.title,
    m.genre,
    m.premise,
    (count(c.id))::integer,
    (count(c.id) filter (where c.paywall_tier = 'free'))::integer,
    (coalesce(sum(c.word_count), 0))::integer,
    m.first_published_at
  from manuscripts m
  join chapters c on c.manuscript_id = m.id and c.is_published
  where (p_genre is null or m.genre ilike p_genre)
    and (
      p_query is null
      or m.title ilike '%' || p_query || '%'
      or m.premise ilike '%' || p_query || '%'
      or m.genre ilike '%' || p_query || '%'
    )
  group by m.id, m.title, m.genre, m.premise, m.first_published_at
  order by m.first_published_at desc nulls last
  limit greatest(1, least(coalesce(p_limit, 8), 20));
$$;

create or replace function reader_catalog_facts(p_reader_id uuid, p_manuscript_id uuid)
returns table (
  facts_title text,
  facts_genre text,
  facts_premise text,
  facts_published_chapters integer,
  facts_free_chapters integer,
  facts_total_words integer,
  facts_first_published_at timestamptz,
  facts_last_published_at timestamptz,
  facts_chapters_read integer,
  facts_age_rating text,
  facts_warnings text[]
)
language sql
security definer
stable
as $$
  select
    m.title,
    m.genre,
    m.premise,
    (count(c.id))::integer,
    (count(c.id) filter (where c.paywall_tier = 'free'))::integer,
    (coalesce(sum(c.word_count), 0))::integer,
    m.first_published_at,
    max(c.published_at),
    (count(cr.chapter_id))::integer,
    (
      select r.age_rating
      from content_ratings r
      join chapters rc on rc.id = r.chapter_id
      where rc.manuscript_id = m.id
        and rc.is_published
        and r.writer_confirmed
        and r.age_rating is not null
      order by r.age_rating desc
      limit 1
    ),
    (
      select coalesce(array_agg(distinct w.warning), array[]::text[])
      from content_ratings r
      join chapters rc on rc.id = r.chapter_id
      cross join lateral unnest(r.warnings) as w(warning)
      where rc.manuscript_id = m.id
        and rc.is_published
        and r.writer_confirmed
    )
  from manuscripts m
  join chapters c on c.manuscript_id = m.id and c.is_published
  left join chapter_reads cr on cr.chapter_id = c.id and cr.reader_id = p_reader_id
  where m.id = p_manuscript_id
  group by m.id, m.title, m.genre, m.premise, m.first_published_at;
$$;

-- Visible confirmation, so a successful run can't be mistaken for a no-op.
select 'transactions table' as object, count(*)::text as present
from information_schema.tables where table_schema = 'public' and table_name = 'transactions'
union all
select 'reader functions', count(*)::text
from information_schema.routines
where routine_schema = 'public'
  and routine_name in (
    'increment_reader_ai_usage', 'reader_can_access_chapter',
    'reader_recap_chapters', 'reader_storefront_search', 'reader_catalog_facts'
  );
