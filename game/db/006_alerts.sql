-- =====================================================================
-- DR Code Game — 006: daily economy alerts (admin review)
-- 300 AP banked in one UTC day is unusual for normal play; flag it once
-- so the admin can review the player instead of silently banning.
-- =====================================================================

create table if not exists game.alerts (
  id          bigserial primary key,
  profile_id  uuid references game.profiles(id) on delete cascade,
  kind        text not null,
  detail      jsonb not null default '{}'::jsonb,
  resolved    boolean not null default false,
  created_at  timestamptz not null default now()
);

create index if not exists alerts_open_idx
  on game.alerts (resolved, created_at desc);

alter table game.alerts enable row level security;
revoke all on game.alerts from anon, authenticated;

-- Replace bank_pocket with a version that tallies today's AP and raises a
-- single alert when the player crosses 300 AP in the same UTC day.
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
  v_day_start timestamptz;
  v_prev_today int;
  v_today int;
  v_alert boolean := false;
begin
  select coalesce(coins,0), coalesce(banked_gc,0), coalesce(ap,0)
    into v_coins, v_banked, v_ap_before
  from game.profiles where id = p_profile for update;

  if coalesce(v_coins,0) <= 0 then
    return jsonb_build_object('ok', false, 'error', 'empty_pocket');
  end if;

  v_ap_after := floor((v_banked + v_coins) / 4.0);
  v_gain := v_ap_after - v_ap_before;

  v_day_start := date_trunc('day', now() at time zone 'utc') at time zone 'utc';
  select coalesce(sum(coalesce((payload->>'ap')::int, 0)), 0)
    into v_prev_today
  from game.audit
  where kind = 'bank'
    and actor = p_profile::text
    and at >= v_day_start;

  update game.profiles
     set coins = 0,
         banked_gc = v_banked + v_coins,
         ap = v_ap_before + v_gain
   where id = p_profile;

  insert into game.audit (kind, actor, payload)
  values ('bank', p_profile::text,
          jsonb_build_object('gc', v_coins, 'ap', v_gain, 'ref', p_ref));

  v_today := v_prev_today + v_gain;

  if v_gain > 0 and v_prev_today < 300 and v_today >= 300 then
    insert into game.alerts (profile_id, kind, detail)
    values (
      p_profile,
      'ap_daily',
      jsonb_build_object('ap_today', v_today, 'threshold', 300, 'ref', p_ref)
    );
    v_alert := true;
  end if;

  return jsonb_build_object(
    'ok', true,
    'gc', v_coins,
    'ap', v_gain,
    'ap_today', v_today,
    'alert', v_alert
  );
end;
$$;

revoke execute on function game.bank_pocket(uuid, text) from public, anon, authenticated;
grant execute on function game.bank_pocket(uuid, text) to service_role;
