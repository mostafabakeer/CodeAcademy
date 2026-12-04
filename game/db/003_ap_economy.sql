-- =====================================================================
-- DR Code Game — 003: AP economy (4 GC = 1 AP), power effects, AP prices
-- =====================================================================

alter table game.profiles add column if not exists ap int not null default 0;
alter table game.profiles add column if not exists banked_gc int not null default 0;
alter table game.profiles add column if not exists damage_reduction numeric not null default 0;
alter table game.profiles add column if not exists speed_mul numeric not null default 1;

-- ---------------------------------------------------------------------
-- bank_pocket: 4 GC -> 1 AP (everything else stays in the pocket, stealable)
-- ---------------------------------------------------------------------
create or replace function game.bank_pocket(p_profile uuid, p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = game, public
as $$
declare
  v_coins int;
  v_banked int;
  v_ap_before int;
  v_ap_after int;
  v_gain int;
begin
  select coalesce(coins,0), coalesce(banked_gc,0), coalesce(ap,0)
    into v_coins, v_banked, v_ap_before
  from game.profiles where id = p_profile for update;

  if coalesce(v_coins,0) <= 0 then
    return jsonb_build_object('ok', false, 'error', 'empty_pocket');
  end if;

  v_ap_after := floor((v_banked + v_coins) / 4.0);
  v_gain := v_ap_after - v_ap_before;

  update game.profiles
     set coins = 0,
         banked_gc = v_banked + v_coins,
         ap = v_ap_before + v_gain
   where id = p_profile;

  insert into game.audit (kind, actor, payload)
  values ('bank', p_profile::text,
          jsonb_build_object('gc', v_coins, 'ap', v_gain, 'ref', p_ref));

  return jsonb_build_object('ok', true, 'gc', v_coins, 'ap', v_gain);
end;
$$;

-- ---------------------------------------------------------------------
-- buy_item: spend AP, apply power effects, never sell the starter weapon
-- ---------------------------------------------------------------------
create or replace function game.buy_item(p_profile uuid, p_item text)
returns jsonb
language plpgsql
security definer
set search_path = game, public
as $$
declare
  v_price int;
  v_ap int;
  v_owned boolean;
  v_kind text;
  v_data jsonb;
begin
  select price, kind, coalesce(data,'{}'::jsonb) into v_price, v_kind, v_data
  from game.items where id = p_item and active;

  if v_price is null then
    return jsonb_build_object('ok', false, 'error', 'item_not_found');
  end if;

  if p_item = 'w_saber' then
    return jsonb_build_object('ok', false, 'error', 'starter_item');
  end if;

  select exists(
    select 1 from game.inventory where profile_id = p_profile and item_id = p_item
  ) into v_owned;
  if v_owned then
    return jsonb_build_object('ok', false, 'error', 'already_owned');
  end if;

  select ap into v_ap from game.profiles where id = p_profile for update;
  if coalesce(v_ap,0) < v_price then
    return jsonb_build_object('ok', false, 'error', 'not_enough_ap', 'ap', coalesce(v_ap,0), 'price', v_price);
  end if;

  insert into game.inventory (profile_id, item_id) values (p_profile, p_item);

  update game.profiles
     set ap = ap - v_price,
         max_hp = max_hp + coalesce((v_data->>'maxHp')::int, 0),
         speed_mul = speed_mul * coalesce((v_data->>'speed')::numeric, 1),
         damage_reduction = least(0.75, damage_reduction + coalesce((v_data->>'damageReduction')::numeric, 0)),
         equipped_weapon = case when v_kind = 'weapon' then p_item else equipped_weapon end
   where id = p_profile;

  insert into game.audit (kind, actor, payload)
  values ('buy', p_profile::text, jsonb_build_object('item', p_item, 'ap', v_price));

  return jsonb_build_object('ok', true, 'ap', coalesce(v_ap,0) - v_price);
end;
$$;

-- ---------------------------------------------------------------------
-- AP pricing for the catalog
-- ---------------------------------------------------------------------
update game.items set price = 0   where id = 'w_saber';
update game.items set price = 40  where id = 'w_staff';
update game.items set price = 90  where id = 'w_blade';
update game.items set price = 15  where id = 's_ninja';
update game.items set price = 20  where id = 's_neon';
update game.items set price = 30  where id = 's_royal';
update game.items set price = 35  where id = 'p_health';
update game.items set price = 40  where id = 'p_speed';
update game.items set price = 55  where id = 'p_defense';

grant execute on function game.bank_pocket(uuid, text) to service_role;
grant execute on function game.buy_item(uuid, text) to service_role;
