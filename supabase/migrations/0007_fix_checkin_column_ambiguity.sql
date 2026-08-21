-- Fixes "column reference \"coins\" is ambiguous" in claim_daily_checkin().
-- RETURNS TABLE (coins integer, checkin_streak integer, ...) creates OUT
-- parameters with those exact names, which collide with readers.coins and
-- readers.checkin_streak inside the function body -- Postgres can't tell
-- whether `coins` in `set coins = coins + reward` means the OUT parameter
-- or the table column. Renaming the OUT parameters removes the ambiguity.

create or replace function claim_daily_checkin()
returns table (claimed boolean, result_coins integer, result_checkin_streak integer)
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
  set coins = readers.coins + reward,
      checkin_streak = case when existing.last_checkin_date = current_date - 1 then existing.checkin_streak + 1 else 1 end,
      last_checkin_date = current_date
  where id = auth.uid()
  returning readers.coins, readers.checkin_streak into new_coins, new_streak;

  return query select true, new_coins, new_streak;
end;
$$;
