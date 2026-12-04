-- =====================================================================
-- DR Code Game — 002: fields + atomic economy functions
-- =====================================================================

alter table game.profiles add column if not exists streak int not null default 0;
alter table game.profiles add column if not exists max_hp int not null default 100;
alter table game.profiles add column if not exists pocket_locked_until timestamptz;

-- ---------------------------------------------------------------------
-- Atomic kill: move the victim's whole pocket to the killer.
-- Returns the amount transferred.
-- ---------------------------------------------------------------------
create or replace function game.claim_kill(p_killer uuid, p_victim uuid)
returns int
language plpgsql
security definer
set search_path = game, public
as $$
declare
  v_amount int;
begin
  if p_killer = p_victim then
    return 0;
  end if;

  select coalesce(coins, 0) into v_amount
  from game.profiles
  where id = p_victim
  for update;

  if coalesce(v_amount, 0) <= 0 then
    update game.profiles set deaths = deaths + 1 where id = p_victim;
    return 0;
  end if;

  update game.profiles set coins = 0, deaths = deaths + 1 where id = p_victim;
  update game.profiles
     set coins = coins + v_amount,
         total_earned = total_earned + v_amount,
         kills = kills + 1
   where id = p_killer;

  insert into game.kills (killer_id, victim_id, coins)
  values (p_killer, p_victim, v_amount);

  insert into game.audit (kind, actor, payload)
  values ('kill', p_killer::text,
          jsonb_build_object('victim', p_victim, 'coins', v_amount));

  return v_amount;
end;
$$;

-- ---------------------------------------------------------------------
-- Atomic bank: move the whole pocket into the banked balance.
-- ---------------------------------------------------------------------
create or replace function game.bank_pocket(p_profile uuid, p_ref text)
returns int
language plpgsql
security definer
set search_path = game, public
as $$
declare
  v_amount int;
begin
  select coalesce(coins, 0) into v_amount
  from game.profiles
  where id = p_profile
  for update;

  if coalesce(v_amount, 0) <= 0 then
    return 0;
  end if;

  update game.profiles set coins = 0 where id = p_profile;

  insert into game.audit (kind, actor, payload)
  values ('bank', p_profile::text,
          jsonb_build_object('coins', v_amount, 'ref', p_ref));

  return v_amount;
end;
$$;

-- ---------------------------------------------------------------------
-- Atomic purchase
-- ---------------------------------------------------------------------
create or replace function game.buy_item(p_profile uuid, p_item text)
returns jsonb
language plpgsql
security definer
set search_path = game, public
as $$
declare
  v_price int;
  v_coins int;
  v_owned boolean;
begin
  select price into v_price from game.items where id = p_item and active;
  if v_price is null then
    return jsonb_build_object('ok', false, 'error', 'item_not_found');
  end if;

  select exists(
    select 1 from game.inventory where profile_id = p_profile and item_id = p_item
  ) into v_owned;
  if v_owned then
    return jsonb_build_object('ok', false, 'error', 'already_owned');
  end if;

  select coins into v_coins from game.profiles where id = p_profile for update;
  if coalesce(v_coins, 0) < v_price then
    return jsonb_build_object('ok', false, 'error', 'not_enough_coins', 'coins', coalesce(v_coins, 0), 'price', v_price);
  end if;

  update game.profiles set coins = coins - v_price where id = p_profile;
  insert into game.inventory (profile_id, item_id) values (p_profile, p_item);

  return jsonb_build_object('ok', true, 'coins', v_coins - v_price);
end;
$$;

grant execute on function game.claim_kill(uuid, uuid) to service_role;
grant execute on function game.bank_pocket(uuid, text) to service_role;
grant execute on function game.buy_item(uuid, text) to service_role;
