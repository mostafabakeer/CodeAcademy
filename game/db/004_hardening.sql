-- =====================================================================
-- DR Code Game — 004: security hardening + login PIN + hot-path indexes
-- Idempotent. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Lock the economy functions down to the service role.
--    Postgres grants EXECUTE to PUBLIC by default, and the `game` schema
--    is exposed to PostgREST, so without this anyone holding the anon key
--    could call claim_kill()/bank_pocket()/buy_item() directly.
-- ---------------------------------------------------------------------
revoke execute on function game.claim_kill(uuid, uuid)   from public, anon, authenticated;
revoke execute on function game.bank_pocket(uuid, text)   from public, anon, authenticated;
revoke execute on function game.buy_item(uuid, text)      from public, anon, authenticated;

revoke usage on schema game from anon, authenticated;
grant usage on schema game to service_role;

alter default privileges in schema game revoke execute on functions from public;

-- ---------------------------------------------------------------------
-- 2) Login PIN (trial build: nickname + 4-6 digit PIN).
--    The Worker stores a PBKDF2-SHA256 hash, never the PIN itself.
-- ---------------------------------------------------------------------
alter table game.profiles add column if not exists pin_hash text;
alter table game.profiles add column if not exists pin_fails int not null default 0;
alter table game.profiles add column if not exists pin_locked_until timestamptz;

-- ---------------------------------------------------------------------
-- 3) Hot-path indexes
-- ---------------------------------------------------------------------
create index if not exists inventory_item_idx on game.inventory (item_id);
create index if not exists kills_victim_idx   on game.kills (victim_id, at desc);
create index if not exists sessions_open_idx  on game.sessions (profile_id) where ended_at is null;

-- ---------------------------------------------------------------------
-- 4) Sanity constraints (no negative balances)
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'game.profiles'::regclass and conname = 'profiles_balances_nonneg'
  ) then
    alter table game.profiles
      add constraint profiles_balances_nonneg
      check (coins >= 0 and ap >= 0 and banked_gc >= 0 and max_hp > 0);
  end if;
end $$;
