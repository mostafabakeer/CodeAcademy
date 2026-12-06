-- =====================================================================
-- DR Code Game — 011: per-player quiz counters
-- The 2D room persists correct/wrong counts; they were never columns before.
-- =====================================================================

alter table game.profiles add column if not exists correct int not null default 0;
alter table game.profiles add column if not exists wrong   int not null default 0;
