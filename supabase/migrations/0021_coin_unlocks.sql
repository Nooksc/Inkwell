-- Closes the loop on readers.coins (earned via claim_daily_checkin in 0004):
-- lets a reader spend coins to unlock a paid chapter instead of paying with
-- Stripe. This is additive to the Stripe unlock flow (src/routes/stripe.ts),
-- not a replacement -- a reader can still always pay real money.
--
-- Schema decision: no new chapter_unlocks table. `transactions` (0008/0011)
-- already IS the unlock ledger reader_can_access_chapter() (0011) reads from
-- -- it only cares that a row exists with type='unlock' and status='completed'
-- for (reader_id, chapter_id), and doesn't care how that row got there. So a
-- coin-paid unlock is just another row in the same table, with
-- amount_usd_cents/platform_fee_usd_cents both 0 (no money moved) and a new
-- `unlock_method` column recording which path was used. That means
-- reader_can_access_chapter() and chapter_content_for_viewer() (0012) need NO
-- changes at all -- they already grant access to any completed 'unlock' row.
--
-- Economics flag (per CLAUDE.md's "flag genuinely ambiguous product
-- decisions" guidance): coin-unlocks are treated as promotional/free to the
-- writer for now. amount_usd_cents = 0 means the writer's payout view (which
-- presumably sums amount_usd_cents, minus platform_fee_usd_cents) shows $0 for
-- these -- correct in the sense that no Stripe money moved, but it does mean a
-- writer's chapter can be "sold" via coins with no payout at all. Converting
-- coins to a real payout obligation (e.g. Inkwell buying back coins from its
-- own margin) is a bigger product/finance decision than this build's scope --
-- explicitly not invented here.

-- 1. Track how an unlock happened -----------------------------------------
--
-- Nullable: only meaningful for type='unlock' rows. Donations (type=
-- 'donation') never set it, enforced by the check constraint added below
-- after backfill.
alter table transactions add column unlock_method text check (unlock_method in ('coins', 'stripe'));

-- Backfill: every existing 'unlock' row got there through Stripe checkout
-- (src/routes/stripe.ts is the only pre-existing writer of type='unlock'
-- rows) -- this migration is what introduces the 'coins' path.
update transactions set unlock_method = 'stripe' where type = 'unlock' and unlock_method is null;

alter table transactions add constraint transactions_unlock_method_matches_type
  check (
    (type = 'unlock' and unlock_method is not null)
    or (type = 'donation' and unlock_method is null)
  );

-- Composite index: spend_coins_to_unlock()'s "already unlocked?" check and
-- reader_can_access_chapter() both filter on exactly (reader_id, chapter_id).
create index transactions_reader_chapter_idx on transactions (reader_id, chapter_id);

-- 2. Worker-side insert now needs to say how -------------------------------
-- See src/routes/stripe.ts's /checkout/unlock handler, updated alongside
-- this migration to pass unlock_method: 'stripe'.

-- 3. spend_coins_to_unlock(): the coins path -------------------------------
--
-- Atomically checks balance, decrements it, and records the unlock -- all
-- inside one SECURITY DEFINER function call (one implicit transaction), with
-- an explicit row lock on the reader's own `readers` row so two concurrent
-- clicks can't both pass the balance check against the same starting
-- balance (claim_daily_checkin doesn't need this because it only ever adds
-- coins; spending needs it because it can overdraw).
--
-- Flat 50-coin price for any paid chapter, regardless of length. Chosen over
-- a word-count-proportional price for the same reason Tapas/Dreame/GoodNovel
-- use flat "token" costs: a predictable number is easier for a reader to
-- reason about ("5 daily check-ins buys a chapter") than a price that
-- fluctuates per chapter. The real per-chapter price a writer sets (via the
-- amountUsdCents prompt in web/storefront.js's Stripe flow) is unaffected --
-- coins are a separate, flat-priced, promotional unlock path, not a
-- currency pegged to it.
--
-- Naming note (learned the hard way in 0007/0009): none of this function's
-- OUT parameters or local variables are named `coins` or `checkin_streak`,
-- to avoid the column-name-vs-OUT-parameter ambiguity that broke
-- claim_daily_checkin the first time around.
create or replace function spend_coins_to_unlock(p_chapter_id uuid)
returns table (unlocked boolean, coins_remaining integer, message text)
language plpgsql
security definer
as $$
declare
  v_reader_id uuid := auth.uid();
  v_chapter_id uuid;
  v_is_published boolean;
  v_paywall_tier text;
  v_manuscript_id uuid;
  v_writer_id uuid;
  v_cost constant integer := 50;
  v_already_unlocked boolean;
  v_coins_balance integer;
  v_coins_remaining integer;
begin
  if v_reader_id is null then
    raise exception 'not authenticated';
  end if;

  select c.id, c.is_published, c.paywall_tier, c.manuscript_id, m.writer_id
    into v_chapter_id, v_is_published, v_paywall_tier, v_manuscript_id, v_writer_id
  from chapters c
  join manuscripts m on m.id = c.manuscript_id
  where c.id = p_chapter_id;

  if v_chapter_id is null or not v_is_published then
    return query select false, null::integer, 'chapter not found or not published';
    return;
  end if;

  if v_paywall_tier is null or v_paywall_tier = 'free' then
    return query select true, null::integer, 'chapter is free -- no unlock needed';
    return;
  end if;

  select exists (
    select 1 from transactions t
    where t.chapter_id = p_chapter_id
      and t.reader_id = v_reader_id
      and t.type = 'unlock'
      and t.status = 'completed'
  ) into v_already_unlocked;

  if v_already_unlocked then
    select readers.coins into v_coins_balance from readers where id = v_reader_id;
    return query select true, v_coins_balance, 'already unlocked';
    return;
  end if;

  -- Row lock: held until this function's implicit transaction ends, so a
  -- second concurrent call for the same reader blocks here rather than
  -- reading the same pre-spend balance.
  select readers.coins into v_coins_balance from readers where id = v_reader_id for update;

  if v_coins_balance is null then
    raise exception 'reader profile not found';
  end if;

  if v_coins_balance < v_cost then
    return query select false, v_coins_balance, 'not enough coins';
    return;
  end if;

  update readers
  set coins = readers.coins - v_cost
  where id = v_reader_id
  returning readers.coins into v_coins_remaining;

  insert into transactions (
    type, reader_id, writer_id, manuscript_id, chapter_id,
    amount_usd_cents, platform_fee_usd_cents, status, unlock_method
  ) values (
    'unlock', v_reader_id, v_writer_id, v_manuscript_id, p_chapter_id,
    0, 0, 'completed', 'coins'
  );

  return query select true, v_coins_remaining, 'unlocked';
end;
$$;

-- Coins require a reader row, which requires sign-in -- unlike
-- chapter_content_for_viewer, anon has no use for this.
grant execute on function spend_coins_to_unlock(uuid) to authenticated;
