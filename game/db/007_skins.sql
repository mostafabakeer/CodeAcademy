-- =====================================================================
-- DR Code Game — 007: equipped skins are visible in the world
-- A bought skin can be equipped (weapons still equip separately). The
-- Durable Object reads the skin data and broadcasts it with the player.
-- =====================================================================

alter table game.profiles add column if not exists equipped_skin text;

-- Keep the old weapon-only checks intact, but do not let a skin id sit in
-- equipped_weapon by accident.
update game.profiles
   set equipped_weapon = 'w_saber'
 where equipped_weapon is null or length(equipped_weapon) = 0;
