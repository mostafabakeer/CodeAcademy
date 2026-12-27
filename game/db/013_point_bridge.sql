-- =====================================================================
-- DR Code Game — 013: points bridge ledger (GC <-> platform points)
-- ---------------------------------------------------------------------
-- 1 platform point = 10 GC. All conversions are idempotent by transfer id
-- and run inside SECURITY DEFINER functions so balances can never go
-- negative and a failed cross-service call can always be refunded.
-- =====================================================================

create table if not exists game.point_transfers (
  id           text primary key check (id ~ '^[A-Za-z0-9:_-]{8,80}$'),
  profile_id   uuid not null references game.profiles(id) on delete cascade,
  from_side    text not null check (from_side in ('game', 'platform')),
  points       integer not null check (points > 0 and points <= 1000000),
  gc           integer not null check (gc = points * 10),
  status       text not null default 'pending' check (status in ('pending', 'completed', 'refunded', 'failed')),
  created_at   timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists point_transfers_profile_idx
  on game.point_transfers (profile_id, created_at desc);

alter table game.point_transfers enable row level security;
revoke all on game.point_transfers from anon, authenticated;
grant all on game.point_transfers to service_role;

-- ---------------------------------------------------------------------
-- bridge_debit_gc: game → platform step 1. Debits GC and records a pending
-- transfer. Replaying the same transfer id never debits twice.
-- ---------------------------------------------------------------------
create or replace function game.bridge_debit_gc(
  p_profile uuid,
  p_id text,
  p_points integer
)
returns jsonb
language plpgsql
security definer
set search_path = game, public, pg_temp
as $$
declare
  v_gc integer;
  v_t game.point_transfers;
  v_coins integer;
  v_banned boolean;
begin
  if p_points is null or p_points < 1 or p_points > 1000000 then
    return jsonb_build_object('ok', false, 'error', 'invalid_points');
  end if;
  if p_id is null or p_id !~ '^[A-Za-z0-9:_-]{8,80}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_transfer');
  end if;
  v_gc := p_points * 10;

  select coalesce(coins, 0), coalesce(banned, false) into v_coins, v_banned
  from game.profiles where id = p_profile for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'profile_not_found');
  end if;
  if v_banned then
    return jsonb_build_object('ok', false, 'error', 'banned');
  end if;

  select * into v_t from game.point_transfers where id = p_id;
  if found then
    if v_t.profile_id <> p_profile or v_t.points <> p_points or v_t.from_side <> 'game' then
      return jsonb_build_object('ok', false, 'error', 'transfer_conflict', 'coins', v_coins);
    end if;
    if v_t.status in ('pending', 'completed') then
      return jsonb_build_object(
        'ok', true, 'replay', true, 'pending', v_t.status = 'pending',
        'id', p_id, 'points', p_points, 'gc', v_gc, 'coins', v_coins
      );
    end if;
    return jsonb_build_object('ok', false, 'error', 'transfer_closed', 'coins', v_coins);
  end if;

  if v_coins < v_gc then
    return jsonb_build_object('ok', false, 'error', 'insufficient_gc', 'coins', v_coins, 'gc', v_gc);
  end if;

  update game.profiles set coins = v_coins - v_gc where id = p_profile returning coins into v_coins;

  insert into game.point_transfers (id, profile_id, from_side, points, gc, status)
  values (p_id, p_profile, 'game', p_points, v_gc, 'pending');

  insert into game.audit (kind, actor, payload)
  values ('points_convert_out', p_profile::text,
          jsonb_build_object('transfer', p_id, 'points', p_points, 'gc', v_gc));

  return jsonb_build_object(
    'ok', true, 'replay', false, 'pending', true,
    'id', p_id, 'points', p_points, 'gc', v_gc, 'coins', v_coins
  );
end;
$$;

-- ---------------------------------------------------------------------
-- bridge_complete_transfer: game → platform succeeded on the platform side.
-- ---------------------------------------------------------------------
create or replace function game.bridge_complete_transfer(p_id text)
returns jsonb
language plpgsql
security definer
set search_path = game, public, pg_temp
as $$
declare
  v_t game.point_transfers;
begin
  select * into v_t from game.point_transfers where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_t.status = 'completed' then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if v_t.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'transfer_' || v_t.status);
  end if;

  update game.point_transfers set status = 'completed', completed_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'already', false);
end;
$$;

-- ---------------------------------------------------------------------
-- bridge_refund_gc: platform credit failed → give the GC back.
-- Repeating the refund is safe and never credits twice.
-- ---------------------------------------------------------------------
create or replace function game.bridge_refund_gc(p_id text)
returns jsonb
language plpgsql
security definer
set search_path = game, public, pg_temp
as $$
declare
  v_t game.point_transfers;
  v_coins integer;
begin
  select * into v_t from game.point_transfers where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_t.status = 'refunded' then
    select coalesce(coins, 0) into v_coins from game.profiles where id = v_t.profile_id;
    return jsonb_build_object('ok', true, 'already', true, 'refunded', false, 'coins', coalesce(v_coins, 0));
  end if;
  if v_t.status <> 'pending' then
    select coalesce(coins, 0) into v_coins from game.profiles where id = v_t.profile_id;
    return jsonb_build_object('ok', false, 'error', 'transfer_' || v_t.status, 'coins', coalesce(v_coins, 0));
  end if;

  update game.profiles set coins = coalesce(coins, 0) + v_t.gc
   where id = v_t.profile_id
   returning coins into v_coins;

  update game.point_transfers set status = 'refunded', completed_at = now() where id = p_id;

  insert into game.audit (kind, actor, payload)
  values ('points_refund', v_t.profile_id::text,
          jsonb_build_object('transfer', p_id, 'points', v_t.points, 'gc', v_t.gc));

  return jsonb_build_object('ok', true, 'already', false, 'refunded', true, 'coins', coalesce(v_coins, 0));
end;
$$;

-- ---------------------------------------------------------------------
-- bridge_credit_gc: platform → game. Called by the game worker with an
-- HMAC-signed request AFTER the platform debited the student's points.
-- Idempotent by transfer id: repeating the same request never credits twice.
-- ---------------------------------------------------------------------
create or replace function game.bridge_credit_gc(
  p_id text,
  p_profile uuid,
  p_points integer,
  p_gc integer
)
returns jsonb
language plpgsql
security definer
set search_path = game, public, pg_temp
as $$
declare
  v_t game.point_transfers;
  v_coins integer;
  v_banned boolean;
begin
  if p_points is null or p_points < 1 or p_points > 1000000 then
    return jsonb_build_object('ok', false, 'error', 'invalid_points');
  end if;
  if p_gc is null or p_gc <> p_points * 10 then
    return jsonb_build_object('ok', false, 'error', 'invalid_gc');
  end if;
  if p_id is null or p_id !~ '^[A-Za-z0-9:_-]{8,80}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_transfer');
  end if;

  select coalesce(coins, 0), coalesce(banned, false) into v_coins, v_banned
  from game.profiles where id = p_profile for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'profile_not_found');
  end if;
  if v_banned then
    return jsonb_build_object('ok', false, 'error', 'banned');
  end if;

  select * into v_t from game.point_transfers where id = p_id;
  if found then
    if v_t.profile_id <> p_profile or v_t.points <> p_points or v_t.gc <> p_gc or v_t.from_side <> 'platform' then
      return jsonb_build_object('ok', false, 'error', 'transfer_conflict', 'coins', v_coins);
    end if;
    if v_t.status = 'completed' then
      return jsonb_build_object('ok', true, 'replay', true, 'id', p_id, 'points', p_points, 'gc', p_gc, 'coins', v_coins);
    end if;
    return jsonb_build_object('ok', false, 'error', 'transfer_conflict', 'coins', v_coins);
  end if;

  update game.profiles set coins = v_coins + p_gc where id = p_profile returning coins into v_coins;

  insert into game.point_transfers (id, profile_id, from_side, points, gc, status, completed_at)
  values (p_id, p_profile, 'platform', p_points, p_gc, 'completed', now());

  insert into game.audit (kind, actor, payload)
  values ('points_convert_in', p_profile::text,
          jsonb_build_object('transfer', p_id, 'points', p_points, 'gc', p_gc));

  return jsonb_build_object(
    'ok', true, 'replay', false, 'id', p_id, 'points', p_points, 'gc', p_gc, 'coins', v_coins
  );
end;
$$;

revoke all on function game.bridge_debit_gc(uuid, text, integer) from public, anon, authenticated;
revoke all on function game.bridge_complete_transfer(text) from public, anon, authenticated;
revoke all on function game.bridge_refund_gc(text) from public, anon, authenticated;
revoke all on function game.bridge_credit_gc(text, uuid, integer, integer) from public, anon, authenticated;

grant execute on function game.bridge_debit_gc(uuid, text, integer) to service_role;
grant execute on function game.bridge_complete_transfer(text) to service_role;
grant execute on function game.bridge_refund_gc(text) to service_role;
grant execute on function game.bridge_credit_gc(text, uuid, integer, integer) to service_role;
