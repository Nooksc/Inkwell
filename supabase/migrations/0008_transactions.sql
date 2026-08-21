-- Phase 6 (payments, non-Stripe-account-creation half): records paywall
-- unlocks and donations. Rows are only ever written by the Worker after it
-- has verified a Stripe webhook signature -- there is deliberately no
-- INSERT/UPDATE policy for readers or writers, the same pattern as
-- readers.coins in 0004: a client-side write here would mean a browser
-- could just declare its own purchase "completed" without Stripe ever
-- having been involved.

create table transactions (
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

create index transactions_reader_id_idx on transactions (reader_id);
create index transactions_writer_id_idx on transactions (writer_id);

alter table transactions enable row level security;

create policy "readers view own purchases" on transactions for select using (auth.uid() = reader_id);
create policy "writers view own earnings" on transactions for select using (auth.uid() = writer_id);
