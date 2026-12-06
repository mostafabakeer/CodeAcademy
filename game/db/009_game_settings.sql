-- =====================================================================
-- DR Code Game — 009: 2D world economy columns (LP / KP / bank / daily cap)
-- Schema: game  (isolated from public; only the game Worker touches it)
-- =====================================================================

-- LP: permanent learning points (grades), not stealable.
-- KP: carried kill/competition points, stealable on PvP death.
-- bank: safe KP balance (auto-banked on exit).
alter table game.profiles add column if not exists lp int not null default 0;
alter table game.profiles add column if not exists kp int not null default 0;
alter table game.profiles add column if not exists bank int not null default 0;

-- Daily LP cap tracking (resets at UTC midnight).
alter table game.profiles add column if not exists lp_today int not null default 0;
alter table game.profiles add column if not exists lp_day date not null default (current_date);

-- Game settings / seasons (teacher-configurable, additive only).
create table if not exists game.settings (
  key   text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into game.settings (key, value) values
  ('season_target_lp', '{"value":1000}'),
  ('daily_lp_cap', '{"value":200}'),
  ('arena_interval_min', '{"value":30}'),
  ('arena_duration_sec', '{"value":180}'),
  ('pvp_enabled', '{"value":true}')
on conflict (key) do nothing;

-- Term ranking snapshot (additive, read-only for leaderboard).
create table if not exists game.term_ranking (
  id         bigserial primary key,
  profile_id uuid not null references game.profiles(id) on delete cascade,
  term       text not null,
  lp         int not null default 0,
  kp         int not null default 0,
  xp         int not null default 0,
  level      int not null default 1,
  kills      int not null default 0,
  deaths     int not null default 0,
  updated_at timestamptz not null default now(),
  unique (profile_id, term)
);
create index if not exists term_ranking_term_lp_idx
  on game.term_ranking (term, lp desc);

alter table game.term_ranking enable row level security;
alter table game.settings enable row level security;

grant select on game.settings to service_role;
grant select, insert, update, delete on game.term_ranking to service_role;

-- Audit: LP cap hits / anomalies / freezes (already exists, ensure access).
grant insert on game.audit to service_role;
