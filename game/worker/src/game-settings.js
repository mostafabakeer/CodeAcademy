// ============================================================================
// إعدادات اللعب (game.settings) — مصدر واحد للافتراضيات والتحقق والتطبيع.
// يستخدمها كل من لوحة الأدمن (admin.js) وغرفة اللعب (room.js).
// ============================================================================

// الافتراضيات مطابقة لثوابت room.js الأصلية (MAX_PLAYERS=50، REWARD_TABLE، إلخ).
export const SETTINGS_DEFAULTS = {
  daily_lp_cap: 200,
  season_target_lp: 1000,
  arena_interval_min: 30,
  arena_duration_sec: 180,
  pvp_enabled: true,
  max_players: 50,
  reward_lp_easy: 10,
  reward_lp_medium: 12,
  reward_lp_hard: 15,
  reward_kp_easy: 10,
  reward_kp_medium: 16,
  reward_kp_hard: 25,
  streak_bonus_kp: 6,
  arena_win_kp: 150,
};

// مواصفات كل مفتاح: النوع والمدى والافتراضي والوصف العربي (تظهر في اللوحة).
export const SETTINGS_SPEC = {
  daily_lp_cap: { kind: 'int', min: 0, max: 100000, def: 200, group: 'lp', label: 'سقف LP اليومي', hint: 'أقصى LP يكسبه اللاعب في اليوم (يتصفّر منتصف ليل UTC). 0 = بلا LP.' },
  season_target_lp: { kind: 'int', min: 100, max: 1000000, def: 1000, group: 'lp', label: 'هدف الموسم (LP)', hint: 'الهدف الإجمالي لترتيب الموسم.' },
  reward_lp_easy: { kind: 'int', min: 0, max: 1000, def: 10, group: 'lp', label: 'LP للسؤال السهل', hint: 'نقاط التعلم عند الإجابة الصحيحة على سؤال سهل.' },
  reward_lp_medium: { kind: 'int', min: 0, max: 1000, def: 12, group: 'lp', label: 'LP للسؤال المتوسط', hint: 'نقاط التعلم عند الإجابة الصحيحة على سؤال متوسط.' },
  reward_lp_hard: { kind: 'int', min: 0, max: 1000, def: 15, group: 'lp', label: 'LP للسؤال الصعب', hint: 'نقاط التعلم عند الإجابة الصحيحة على سؤال صعب.' },
  reward_kp_easy: { kind: 'int', min: 0, max: 1000, def: 10, group: 'kp', label: 'KP للسؤال السهل', hint: 'نقاط KP المحمولة عند الإجابة الصحيحة (قابلة للسرقة في PvP).' },
  reward_kp_medium: { kind: 'int', min: 0, max: 1000, def: 16, group: 'kp', label: 'KP للسؤال المتوسط', hint: 'نقاط KP المحمولة للسؤال المتوسط.' },
  reward_kp_hard: { kind: 'int', min: 0, max: 1000, def: 25, group: 'kp', label: 'KP للسؤال الصعب', hint: 'نقاط KP المحمولة للسؤال الصعب.' },
  streak_bonus_kp: { kind: 'int', min: 0, max: 1000, def: 6, group: 'kp', label: 'مكافأة السلسلة (KP)', hint: 'تُضاف كل 3 إجابات صحيحة متتالية.' },
  arena_win_kp: { kind: 'int', min: 0, max: 5000, def: 150, group: 'kp', label: 'مكافأة الفوز بالحلبة (KP)', hint: 'KP للفائز الأخير في حدث الحلبة.' },
  max_players: { kind: 'int', min: 1, max: 200, def: 50, group: 'room', label: 'سعة الغرفة (عدد اللاعبين)', hint: 'الحد الأقصى للمتصلين معًا في الغرفة؛ الباقي يدخل قائمة الانتظار.' },
  arena_interval_min: { kind: 'int', min: 1, max: 240, def: 30, group: 'room', label: 'فاصل الحلبة (دقائق)', hint: 'الوقت بين نهاية حلبة وبداية التي تليها.' },
  arena_duration_sec: { kind: 'int', min: 30, max: 900, def: 180, group: 'room', label: 'مدة الحلبة (ثوانٍ)', hint: 'مدة حدث الحلبة.' },
  pvp_enabled: { kind: 'bool', def: true, group: 'room', label: 'PvP مفعّل', hint: 'إيقافه يمنع الهجمات ويوقف بدء أحداث الحلبة.' },
};

export const SETTINGS_GROUPS = [
  { id: 'lp', title: 'نقاط التعلم LP', note: 'تُمنح عند الإجابة الصحيحة ولا تُسرق.' },
  { id: 'kp', title: 'نقاط KP والمنافسة', note: 'نقاط محمولة تُسرق عند القتل في PvP وتُودع في البنك.' },
  { id: 'room', title: 'الغرفة والحلبة و PvP', note: 'تُطبَّق فورًا على الغرف المفتوحة.' },
];

/** يفكّ قيمة مخزّنة في game.settings سواء كانت {value:x} أو x مباشرة. */
export function unwrapSetting(raw) {
  return raw && typeof raw === 'object' && !Array.isArray(raw) && 'value' in raw ? raw.value : raw;
}

/** يتحقق من قيمة واحدة حسب المواصفة؛ يرجع {value} أو {error}. */
export function parseSettingValue(key, raw) {
  const spec = SETTINGS_SPEC[key];
  if (!spec) return { error: 'unknown_key' };
  if (spec.kind === 'bool') {
    const v = raw === true || raw === 'true' || raw === 1 || raw === '1' || raw === 'on';
    const f = raw === false || raw === 'false' || raw === 0 || raw === '0' || raw === 'off';
    return v || f ? { value: v } : { error: 'bad_' + key };
  }
  const n = Number(raw);
  if (raw === '' || raw === null || raw === undefined || !Number.isFinite(n)) return { error: 'bad_' + key };
  const int = Math.round(n);
  if (int < spec.min || int > spec.max) return { error: 'range_' + key };
  return { value: int };
}

/**
 * يتحقق من تعديل إعدادات قادم من اللوحة.
 * يرجع { rows: [{key, value:{value}, updated_at}] } أو { error, key }.
 */
export function buildSettingsRows(input) {
  const rows = [];
  if (!input || typeof input !== 'object') return { error: 'no_settings' };
  for (const key of Object.keys(SETTINGS_SPEC)) {
    if (!(key in input)) continue;
    const parsed = parseSettingValue(key, input[key]);
    if (parsed.error) return { error: parsed.error, key };
    rows.push({ key, value: { value: parsed.value }, updated_at: new Date().toISOString() });
  }
  if (!rows.length) {
    // نرفض الطلب إذا لم يحتوِ أي مفتاح معروف.
    const unknown = Object.keys(input).filter((k) => !(k in SETTINGS_SPEC));
    return { error: unknown.length ? 'unknown_key' : 'no_settings', key: unknown[0] };
  }
  return { rows };
}

/** يحوّل خريطة قيم خام (key → raw) إلى قيم فعلية مضمونة النطاق. */
export function normalizeValues(rawMap) {
  const values = {};
  for (const [key, spec] of Object.entries(SETTINGS_SPEC)) {
    const raw = rawMap && typeof rawMap === 'object' ? rawMap[key] : undefined;
    const parsed = parseSettingValue(key, raw);
    values[key] = parsed.error ? spec.def : parsed.value;
  }
  return values;
}

/** يبني كائن إعدادات الغرفة (camelCase) من صفوف game.settings. */
export function roomSettingsFromRows(rows) {
  const rawMap = {};
  for (const row of rows || []) {
    if (row && row.key) rawMap[row.key] = unwrapSetting(row.value);
  }
  const v = normalizeValues(rawMap);
  return {
    dailyLpCap: v.daily_lp_cap,
    seasonTargetLp: v.season_target_lp,
    arenaIntervalSec: v.arena_interval_min * 60,
    arenaIntervalMin: v.arena_interval_min,
    arenaDurationSec: v.arena_duration_sec,
    pvpEnabled: v.pvp_enabled,
    maxPlayers: v.max_players,
    streakBonusKp: v.streak_bonus_kp,
    arenaWinKp: v.arena_win_kp,
    rewards: {
      easy: { lp: v.reward_lp_easy, kp: v.reward_kp_easy },
      medium: { lp: v.reward_lp_medium, kp: v.reward_kp_medium },
      hard: { lp: v.reward_lp_hard, kp: v.reward_kp_hard },
    },
    raw: v,
  };
}
