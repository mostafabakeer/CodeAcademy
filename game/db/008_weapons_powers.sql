-- =====================================================================
-- DR Code Game — 008: six weapons + power metadata (abilities live in DO)
-- The client and Durable Object read `data` for combat behaviour.
-- =====================================================================

insert into game.items (id, kind, name_ar, price, power, data, sort) values
  ('w_shield', 'weapon', 'درع الطاقة', 70, 1.4,
   '{"type":"shield","range":3.0,"damage":10,"cooldown":1200,"selfShield":20,"shieldMs":4000,"color":"#60a5fa"}', 25),
  ('w_bomb',   'weapon', 'قنبلة الكود', 110, 2.2,
   '{"type":"aoe","range":5.0,"damage":22,"cooldown":3000,"radius":3.2,"color":"#fb923c"}', 26),
  ('w_spear',  'weapon', 'الرمح الكهربائي', 60, 1.6,
   '{"type":"chain","range":4.5,"damage":16,"cooldown":1100,"chainRange":5.0,"chainCount":2,"color":"#facc15"}', 27)
on conflict (id) do update set
  kind = excluded.kind,
  name_ar = excluded.name_ar,
  price = excluded.price,
  power = excluded.power,
  data = excluded.data,
  sort = excluded.sort,
  active = true;

-- Give the three original weapons an explicit behaviour type / tuning.
update game.items set data = '{"type":"melee","range":2.8,"damage":18,"cooldown":700,"color":"#9be7ff"}' where id = 'w_saber';
update game.items set data = '{"type":"ranged","range":8.0,"damage":14,"cooldown":900,"slow":0.4,"slowMs":2500,"color":"#c084fc"}' where id = 'w_staff';
update game.items set data = '{"type":"melee","range":3.2,"damage":30,"cooldown":600,"color":"#f87171"}' where id = 'w_blade';

-- Catalog prices stay in AP (earned by banking GC).
update game.items set price = 40  where id = 'w_staff';
update game.items set price = 90  where id = 'w_blade';
update game.items set price = 60  where id = 'w_spear';
update game.items set price = 70  where id = 'w_shield';
update game.items set price = 110 where id = 'w_bomb';
