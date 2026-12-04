-- =====================================================================
-- DR Code Game — Supabase B schema
-- Schema: game  (isolated from public; only the game Worker touches it)
-- =====================================================================

create schema if not exists game;

grant usage on schema game to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- Players
-- ---------------------------------------------------------------------
create table if not exists game.profiles (
  id              uuid primary key default gen_random_uuid(),
  username        text not null unique,
  username_lower  text generated always as (lower(username)) stored unique,
  grade           int  not null default 11,
  avatar          jsonb not null default '{"skin":0,"hair":0,"outfit":0,"hat":0,"glasses":0,"trail":0}'::jsonb,
  level           int  not null default 1,
  xp              int  not null default 0,
  coins           int  not null default 0,          -- pocket (GC) — stealable
  total_earned    int  not null default 0,          -- lifetime GC earned
  kills           int  not null default 0,
  deaths          int  not null default 0,
  equipped_weapon text not null default 'w_saber',
  banned          boolean not null default false,
  created_at      timestamptz not null default now(),
  last_seen       timestamptz not null default now(),
  constraint username_format check (username ~ '^[A-Za-z0-9_]{3,16}$')
);

-- ---------------------------------------------------------------------
-- Catalog (items the player buys with AP/GC)
-- ---------------------------------------------------------------------
create table if not exists game.items (
  id        text primary key,
  kind      text not null check (kind in ('weapon','skin','power')),
  name_ar   text not null,
  price     int  not null default 0,
  power     numeric not null default 0,   -- damage multiplier / defence
  data      jsonb not null default '{}'::jsonb,
  active    boolean not null default true,
  sort      int not null default 0
);

create table if not exists game.inventory (
  profile_id uuid not null references game.profiles(id) on delete cascade,
  item_id    text not null references game.items(id) on delete cascade,
  acquired_at timestamptz not null default now(),
  primary key (profile_id, item_id)
);

-- ---------------------------------------------------------------------
-- Lessons + questions (admin-managed, activated per lesson)
-- ---------------------------------------------------------------------
create table if not exists game.lessons (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,          -- '1-1'
  title_ar   text not null,
  chapter    int  not null,
  grade      int  not null default 11,
  course     text not null default 'programming-ai',
  is_active  boolean not null default false, -- questions hidden until activated
  sort       int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists game.questions (
  id             uuid primary key default gen_random_uuid(),
  lesson_id      uuid not null references game.lessons(id) on delete cascade,
  grade          int  not null default 11,
  difficulty     text not null default 'medium' check (difficulty in ('easy','medium','hard')),
  text_ar        text not null,
  options        jsonb not null,            -- ["...", "...", "...", "..."]
  correct_index  int  not null check (correct_index between 0 and 3),
  explanation_ar text,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now()
);

create index if not exists questions_pool_idx
  on game.questions (grade, difficulty) where is_active;

-- Anti-farm: per-question cooldown is enforced in the Worker using this log.
create table if not exists game.answer_log (
  id          bigserial primary key,
  profile_id  uuid not null references game.profiles(id) on delete cascade,
  question_id uuid not null references game.questions(id) on delete cascade,
  correct     boolean not null,
  coins       int not null default 0,
  at          timestamptz not null default now()
);
create index if not exists answer_log_player_idx
  on game.answer_log (profile_id, question_id, at desc);

-- ---------------------------------------------------------------------
-- Combat + economy audit
-- ---------------------------------------------------------------------
create table if not exists game.kills (
  id        bigserial primary key,
  killer_id uuid not null references game.profiles(id) on delete cascade,
  victim_id uuid not null references game.profiles(id) on delete cascade,
  coins     int not null default 0,
  at        timestamptz not null default now()
);
create index if not exists kills_pair_idx on game.kills (killer_id, victim_id, at desc);

create table if not exists game.sessions (
  id         bigserial primary key,
  profile_id uuid not null references game.profiles(id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at   timestamptz,
  coins_earned int not null default 0,
  ip_hash    text
);

create table if not exists game.audit (
  id      bigserial primary key,
  kind    text not null,
  actor   text,
  payload jsonb not null default '{}'::jsonb,
  at      timestamptz not null default now()
);

create table if not exists game.reports (
  id         bigserial primary key,
  reporter   uuid references game.profiles(id) on delete set null,
  target     uuid references game.profiles(id) on delete set null,
  reason     text not null,
  resolved   boolean not null default false,
  at         timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Lock the schema down (Worker uses the service role, which bypasses RLS)
-- ---------------------------------------------------------------------
alter table game.profiles     enable row level security;
alter table game.items        enable row level security;
alter table game.inventory    enable row level security;
alter table game.lessons      enable row level security;
alter table game.questions    enable row level security;
alter table game.answer_log   enable row level security;
alter table game.kills        enable row level security;
alter table game.sessions     enable row level security;
alter table game.audit        enable row level security;
alter table game.reports      enable row level security;

-- ---------------------------------------------------------------------
-- Catalog seed — 3 weapons, skins, power upgrades
-- ---------------------------------------------------------------------
insert into game.items (id, kind, name_ar, price, power, data, sort) values
  ('w_saber',    'weapon', 'سيف مبتدئ',        0,   1.0,  '{"range":2.6,"damage":18,"cooldown":700,"color":"#9be7ff"}', 10),
  ('w_staff',    'weapon', 'عصا الطاقة',      800,   1.5,  '{"range":7.5,"damage":14,"cooldown":900,"projectile":true,"color":"#c084fc"}', 20),
  ('w_blade',    'weapon', 'سيف النخبة',     2000,   2.0,  '{"range":3.0,"damage":30,"cooldown":600,"color":"#f87171"}', 30),
  ('s_ninja',    'skin',   'زي النينجا',      250,   0,    '{"outfit":"#1f2937","hat":"hood"}', 40),
  ('s_neon',     'skin',   'زي النيون',       300,   0,    '{"outfit":"#22d3ee","hat":"visor"}', 41),
  ('s_royal',    'skin',   'الزي الملكي',     500,   0,    '{"outfit":"#7c3aed","hat":"crown"}', 42),
  ('p_health',   'power',  'قلب إضافي',       600,   0.25, '{"maxHp":25}', 50),
  ('p_speed',    'power',  'سرعة الحركة',     700,   0.15, '{"speed":1.15}', 51),
  ('p_defense',  'power',  'درع الحماية',     900,   0.20, '{"damageReduction":0.2}', 52)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- Lesson seed — كتاب البرمجة والذكاء الاصطناعي (الصف الثاني الثانوي بكالوريا)
-- كلها غير مفعّلة (is_active=false) لحد ما تضيف أسئلتها وتفعّلها من الأدمن
-- ---------------------------------------------------------------------
insert into game.lessons (code, title_ar, chapter, grade, is_active, sort) values
  ('1-1', 'تطور تكنولوجيا المعلومات والتحول الاجتماعي', 1, 11, false, 101),
  ('1-2', 'كيف يعمل الذكاء الاصطناعي',                  1, 11, false, 102),
  ('1-3', 'الذكاء الاصطناعي في الحياة اليومية والصناعة', 1, 11, false, 103),
  ('1-4', 'القضايا الأخلاقية للذكاء الاصطناعي',         1, 11, false, 104),
  ('2-1', 'تقنيات التشفير والمصادقة',                    2, 11, false, 201),
  ('2-2', 'تصميم أمن الشبكات',                          2, 11, false, 202),
  ('2-3', 'الاستجابة للحوادث وإدارة المخاطر',            2, 11, false, 203),
  ('3-1', 'البنية العامة لتطبيقات الويب',               3, 11, false, 301),
  ('3-2', 'طرق الاتصال في تطبيقات الويب',               3, 11, false, 302),
  ('3-3', 'أساسيات تكنولوجيا الواجهة الأمامية',          3, 11, false, 303),
  ('4-1', 'أنواع الوسائط وخصائصها',                      4, 11, false, 401),
  ('4-2', 'تصميم المعلومات وتجربة المستخدم للمواقع',     4, 11, false, 402),
  ('4-3', 'أساليب تقييم المواقع الإلكترونية',            4, 11, false, 403),
  ('4-4', 'عملية التحسين التكراري للمواقع',              4, 11, false, 404)
on conflict (code) do nothing;
