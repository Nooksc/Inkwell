-- Phase 0 usage tracking: backs the per-user rate limit and monthly spend
-- cap checks in src/lib/usage.ts. The full writers/manuscripts schema is
-- Phase 1 (see docs/build-plan.md) — this table is scoped narrowly to what
-- Phase 0's safety rails need to actually function.

create table if not exists ai_usage_counters (
  writer_id uuid not null,
  month date not null,
  message_count integer not null default 0,
  spend_usd_cents numeric(12, 4) not null default 0,
  primary key (writer_id, month)
);

alter table ai_usage_counters enable row level security;

create policy "writers read own usage"
  on ai_usage_counters for select
  using (auth.uid() = writer_id);

-- Atomic upsert-and-increment so concurrent requests from the same writer
-- can't race past the check-then-increment gap noted in usage.ts.
create or replace function increment_ai_usage(
  p_writer_id uuid,
  p_month date,
  p_cost_cents numeric
)
returns ai_usage_counters
language plpgsql
security definer
as $$
declare
  result ai_usage_counters;
begin
  insert into ai_usage_counters (writer_id, month, message_count, spend_usd_cents)
  values (p_writer_id, p_month, 1, p_cost_cents)
  on conflict (writer_id, month)
  do update set
    message_count = ai_usage_counters.message_count + 1,
    spend_usd_cents = ai_usage_counters.spend_usd_cents + excluded.spend_usd_cents
  returning * into result;
  return result;
end;
$$;
