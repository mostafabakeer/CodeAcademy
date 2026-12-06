-- =====================================================================
-- DR Code Game — 010: RPC functions for KP (kill points) economy
-- Schema: game  (isolated from public; only the game Worker service_role calls these)
-- =====================================================================

-- Atomic bank: move the whole carried KP balance into the safe bank balance.
-- Returns { ok, kp, bank }.
create or replace function game.bank_kp(p_profile uuid, p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = game, public
as $$
declare
  v_kp int;
  v_bank int;
begin
  select coalesce(kp, 0), coalesce(bank, 0) into v_kp, v_bank
  from game.profiles where id = p_profile for update;

  if coalesce(v_kp, 0) <= 0 then
    return jsonb_build_object('ok', false, 'error', 'empty_kp', 'kp', 0, 'bank', coalesce(v_bank, 0));
  end if;

  update game.profiles
     set kp = 0,
         bank = v_bank + v_kp
   where id = p_profile;

  insert into game.audit (kind, actor, payload)
  values ('bank_kp', p_profile::text,
          jsonb_build_object('kp', v_kp, 'bank_after', v_bank + v_kp, 'ref', p_ref));

  return jsonb_build_object('ok', true, 'kp', v_kp, 'bank', v_bank + v_kp);
end;
$$;

-- Atomic kill: steal the victim's carried KP and give it to the killer.
-- Returns the amount transferred (int).
create or replace function game.claim_kp(p_killer uuid, p_victim uuid)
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

  select coalesce(kp, 0) into v_amount
  from game.profiles
  where id = p_victim
  for update;

  if coalesce(v_amount, 0) <= 0 then
    update game.profiles set deaths = deaths + 1 where id = p_victim;
    return 0;
  end if;

  update game.profiles set kp = 0, deaths = deaths + 1 where id = p_victim;

  update game.profiles
     set kp = kp + v_amount,
         kills = kills + 1
   where id = p_killer;

  insert into game.kills (killer_id, victim_id, coins)
  values (p_killer, p_victim, v_amount);

  insert into game.audit (kind, actor, payload)
  values ('kill_kp', p_killer::text,
          jsonb_build_object('victim', p_victim, 'kp', v_amount));

  return v_amount;
end;
$$;

grant execute on function game.bank_kp(uuid, text) to service_role;
grant execute on function game.claim_kp(uuid, uuid) to service_role;
