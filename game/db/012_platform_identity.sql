-- =====================================================================
-- DR Code Game — 012: persistent platform identity + editable display name
-- Links game.profiles to the main-platform student uid and stores the
-- player-visible name separately from the derived username.
-- =====================================================================

alter table game.profiles add column if not exists platform_uid text;
alter table game.profiles add column if not exists display_name text;
alter table game.profiles add column if not exists platform_linked_at timestamptz;
alter table game.profiles add column if not exists name_changed_at timestamptz;

create unique index if not exists profiles_platform_uid_key
  on game.profiles (platform_uid)
  where platform_uid is not null;

-- Existing accounts show their username until they pick a display name.
update game.profiles
set display_name = username
where display_name is null or btrim(display_name) = '';
