// ============================================================
// عالم دكتور كود — إعدادات اللعبة والبيانات الثابتة
// ============================================================

export const GAME_VERSION = '0.6.0';
export const STORAGE_KEY = 'drcode_world_profile_v2';
export const SETTINGS_KEY = 'drcode_world_settings_v2';

export const WORLD = { w: 3600, h: 2400 };

export const BALANCE = {
  walkSpeed: 250,
  sprintMul: 1.45,
  playerRadius: 22,
  maxHp: 100,
  hpRegen: 3.5, // hp/ثانية بعد 4 ثواني من آخر ضرر
  regenDelay: 4,
  interactRange: 74,
  respawnSeconds: 3,
  spawnImmunity: 3,
  newbieSeconds: 300, // أول 5 دقايق
  newbieLevel: 5,
  victimCooldown: 180, // 3 دقايق لنفس الضحية
  combatLock: 10, // ثواني قفل الخروج بعد القتال
  dailyLpCap: 200,
  seasonTargetLp: 1000,
  arenaInterval: 30 * 60,
  arenaDuration: 180,
  arenaRadiusMax: 380,
  arenaRadiusMin: 70,
  arenaMinPlayers: 2,
  boxRespawn: 11,
  wrongCooldown: 6,
  depositRange: 90,
  autoBankOnExit: true,
};

export const REWARDS = {
  correct: { lp: 10, kp: 10, coins: 4, xp: 12 },
  hardBonus: { lp: 5, kp: 12, coins: 3, xp: 10 },
  streakEvery: 3,
  streakBonusKp: 6,
  deathCoins: 2,
  arenaWinKp: 150,
  arenaWinCoins: 60,
  arenaWinXp: 120,
};

export const WEAPONS = [
  {
    id: 'plasma',
    name: 'بلازما',
    icon: '✦',
    color: '#22d3ee',
    damage: 13,
    cooldown: 0.3,
    speed: 980,
    range: 760,
    pellets: 1,
    spread: 0.03,
    radius: 5,
    knock: 40,
    desc: 'سلاح متوازن — سريع ودقيق.',
  },
  {
    id: 'scatter',
    name: 'شوتجن',
    icon: '✹',
    color: '#f59e0b',
    damage: 7,
    cooldown: 0.82,
    speed: 820,
    range: 430,
    pellets: 5,
    spread: 0.34,
    radius: 4,
    knock: 90,
    desc: 'خمس طلقات قريبة — قوي في الاشتباك.',
  },
  {
    id: 'rail',
    name: 'قناص',
    icon: '⌁',
    color: '#e11d31',
    damage: 36,
    cooldown: 1.15,
    speed: 1700,
    range: 1100,
    pellets: 1,
    spread: 0,
    radius: 4,
    knock: 140,
    desc: 'طلقة واحدة بعيدة وقوية — بطيئة.',
  },
];

export const SKIN_TONES = [
  { name: 'فاتح', color: '#f3d3b5' },
  { name: 'قمحي', color: '#e6b98f' },
  { name: 'ذهبي', color: '#d39b63' },
  { name: 'زيتوني', color: '#b97a4e' },
  { name: 'بني', color: '#8d552f' },
  { name: 'داكن', color: '#5c3a21' },
];

export const HAIRS = [
  { name: 'أسود', color: '#171a26', style: 0 },
  { name: 'بني', color: '#4a2c1a', style: 1 },
  { name: 'أشقر', color: '#d9a441', style: 2 },
  { name: 'أحمر', color: '#c0392b', style: 0 },
  { name: 'أزرق', color: '#3b82f6', style: 2 },
  { name: 'بنفسجي', color: '#8b5cf6', style: 1 },
  { name: 'أبيض', color: '#d8dee9', style: 2 },
  { name: 'وردي', color: '#ec4899', style: 0 },
];

export const OUTFITS = [
  { name: 'كود', color: '#e11d31', accent: '#0b1020' },
  { name: 'نيون', color: '#22d3ee', accent: '#082f3a' },
  { name: 'بنفسجي', color: '#8b5cf6', accent: '#1e1033' },
  { name: 'زمردي', color: '#10b981', accent: '#05261c' },
  { name: 'ذهبي', color: '#f59e0b', accent: '#2a1b03' },
  { name: 'أبيض', color: '#e2e8f0', accent: '#151a28' },
  { name: 'أسود', color: '#1f2937', accent: '#0a0e18' },
  { name: 'برتقالي', color: '#fb7185', accent: '#2a0d16' },
];

export const HATS = [
  { name: 'بدون', color: 'transparent', type: 'none' },
  { name: 'كاب', color: '#e11d31', type: 'cap' },
  { name: 'تاج', color: '#fbbf24', type: 'crown' },
  { name: 'هيدفون', color: '#22d3ee', type: 'phones' },
  { name: 'هالة', color: '#a855f7', type: 'halo' },
  { name: 'قرون', color: '#ef4444', type: 'horns' },
  { name: 'قبعة ساحر', color: '#8b5cf6', type: 'wizard' },
  { name: 'خوذة', color: '#94a3b8', type: 'helmet' },
];

export const TRAILS = [
  { name: 'سماوي', color: '#22d3ee' },
  { name: 'أحمر', color: '#e11d31' },
  { name: 'ذهبي', color: '#fbbf24' },
  { name: 'بنفسجي', color: '#a855f7' },
  { name: 'أخضر', color: '#10b981' },
  { name: 'بدون', color: 'transparent' },
];

export const ZONES = [
  {
    id: 'safe',
    name: 'الساحة الآمنة',
    short: 'الساحة',
    kind: 'safe',
    shape: 'circle',
    x: 1800,
    y: 1200,
    r: 340,
    color: '#22d3ee',
    floor: '#0b2634',
    desc: 'بنك · متجر · ليدربورد · ممنوع القتال',
  },
  {
    id: 'library',
    name: 'مكتبة المعرفة',
    short: 'المكتبة',
    kind: 'pve',
    shape: 'rect',
    x: 160,
    y: 420,
    w: 980,
    h: 760,
    color: '#a855f7',
    floor: '#1b1233',
    desc: 'أسئلة سهلة ومتوسطة · نقاط آمنة',
  },
  {
    id: 'factory',
    name: 'مصنع التحديات',
    short: 'المصنع',
    kind: 'pve',
    shape: 'rect',
    x: 2460,
    y: 420,
    w: 980,
    h: 760,
    color: '#f59e0b',
    floor: '#2a1c08',
    desc: 'أسئلة صعبة · نقاط أعلى · فخاخ',
  },
  {
    id: 'wilds',
    name: 'البراري الرقمية',
    short: 'البراري',
    kind: 'pvp',
    shape: 'rect',
    x: 1180,
    y: 1560,
    w: 1800,
    h: 840,
    color: '#ef4444',
    floor: '#2a0e13',
    desc: 'PvP مفتوح · النقاط المحمولة في خطر',
  },
  {
    id: 'arena',
    name: 'حلبة المعرفة',
    short: 'الحلبة',
    kind: 'arena',
    shape: 'circle',
    x: 1800,
    y: 480,
    r: 380,
    color: '#e11d31',
    floor: '#2c0a12',
    desc: 'حدث كل 30 دقيقة · آخر واحد يصمد',
  },
];

export const BANK_POINT = { x: 1800, y: 1058, r: 58 };
export const SHOP_POINT = { x: 1548, y: 1332, r: 54 };
export const BOARD_POINT = { x: 2052, y: 1332, r: 54 };
export const SPAWN_POINT = { x: 1800, y: 1330 };

export const BOX_SPAWNS = [
  // المكتبة
  { x: 330, y: 580, zone: 'library', difficulty: 'easy' },
  { x: 610, y: 545, zone: 'library', difficulty: 'easy' },
  { x: 930, y: 600, zone: 'library', difficulty: 'medium' },
  { x: 330, y: 910, zone: 'library', difficulty: 'medium' },
  { x: 640, y: 930, zone: 'library', difficulty: 'easy' },
  { x: 960, y: 900, zone: 'library', difficulty: 'medium' },
  // المصنع
  { x: 2640, y: 580, zone: 'factory', difficulty: 'hard' },
  { x: 2900, y: 520, zone: 'factory', difficulty: 'medium' },
  { x: 3200, y: 620, zone: 'factory', difficulty: 'hard' },
  { x: 2640, y: 930, zone: 'factory', difficulty: 'hard' },
  { x: 2960, y: 960, zone: 'factory', difficulty: 'medium' },
  { x: 3260, y: 880, zone: 'factory', difficulty: 'hard' },
  // البراري
  { x: 1330, y: 1720, zone: 'wilds', difficulty: 'medium' },
  { x: 1580, y: 1660, zone: 'wilds', difficulty: 'hard' },
  { x: 1860, y: 1700, zone: 'wilds', difficulty: 'medium' },
  { x: 2150, y: 1660, zone: 'wilds', difficulty: 'hard' },
  { x: 2270, y: 1950, zone: 'wilds', difficulty: 'hard' },
  { x: 1930, y: 2070, zone: 'wilds', difficulty: 'medium' },
  { x: 1540, y: 2120, zone: 'wilds', difficulty: 'medium' },
  { x: 1310, y: 2180, zone: 'wilds', difficulty: 'hard' },
  // الحلبة
  { x: 1660, y: 400, zone: 'arena', difficulty: 'hard' },
  { x: 1940, y: 400, zone: 'arena', difficulty: 'hard' },
  { x: 1800, y: 640, zone: 'arena', difficulty: 'medium' },
];

export const CHAT_PHRASES = [
  'حلّها صح! 🔥',
  'مين يقدر يهزمني؟ 😎',
  'أنا في الساحة، تعالوا! 🏛️',
  'السؤال صعب أوي 😵',
  'جمعت نقاط كتير 💰',
  'بالتوفيق للجميع ❤️',
  'الحلبة بدأت! 🏟️',
  'محدش يقرب من صندوقي 😤',
];

// بنك أسئلة محلي للنسخة التجريبية (يُستبدل بداشبورد الأسئلة لاحقًا).
export const LOCAL_QUESTIONS = [
  { id: 'q1', type: 'mcq', difficulty: 'easy', topic: 'بايثون', text: 'ما ناتج 7 % 3 في بايثون؟', options: ['1', '2', '3', '0'], correct: 0 },
  { id: 'q2', type: 'mcq', difficulty: 'easy', topic: 'البرمجة', text: 'أي نوع بيانات يخزّن القيمتين True أو False؟', options: ['int', 'str', 'bool', 'float'], correct: 2 },
  { id: 'q3', type: 'mcq', difficulty: 'easy', topic: 'جافاسكربت', text: 'أي كلمة تُعرّف ثابتًا لا يمكن تغييره في JavaScript؟', options: ['var', 'let', 'const', 'static'], correct: 2 },
  { id: 'q4', type: 'mcq', difficulty: 'easy', topic: 'HTML', text: 'أي وسم في HTML ينشئ رابطًا؟', options: ['<a>', '<link>', '<href>', '<url>'], correct: 0 },
  { id: 'q5', type: 'mcq', difficulty: 'easy', topic: 'CSS', text: 'أي خاصية في CSS تغيّر لون النص؟', options: ['background', 'color', 'font', 'text-color'], correct: 1 },
  { id: 'q6', type: 'mcq', difficulty: 'easy', topic: 'بايثون', text: 'أي حلقة تُنفَّذ طالما الشرط صحيح؟', options: ['for', 'while', 'if', 'def'], correct: 1 },
  { id: 'q7', type: 'tf', difficulty: 'easy', topic: 'بايثون', text: 'الدالة len() في بايثون ترجع عدد العناصر.', options: ['صح', 'خطأ'], correct: 0 },
  { id: 'q8', type: 'tf', difficulty: 'medium', topic: 'جافاسكربت', text: 'المعامل == في JavaScript يقارن القيمة والنوع معًا.', options: ['صح', 'خطأ'], correct: 1 },
  { id: 'q9', type: 'mcq', difficulty: 'easy', topic: 'بايثون', text: 'ما ناتج 2 ** 3؟', options: ['6', '8', '9', '5'], correct: 1 },
  { id: 'q10', type: 'mcq', difficulty: 'easy', topic: 'الويب', text: 'أي لغة تُستخدم لتنسيق صفحات الويب؟', options: ['HTML', 'CSS', 'JavaScript', 'SQL'], correct: 1 },
  { id: 'q11', type: 'mcq', difficulty: 'easy', topic: 'بايثون', text: 'أي دالة تطبع نصًا في بايثون؟', options: ['print()', 'echo()', 'console.log()', 'write()'], correct: 0 },
  { id: 'q12', type: 'mcq', difficulty: 'easy', topic: 'HTML', text: 'أي وسم يُستخدم لعرض صورة؟', options: ['<img>', '<image>', '<pic>', '<src>'], correct: 0 },
  { id: 'q13', type: 'mcq', difficulty: 'medium', topic: 'جافاسكربت', text: 'ما ناتج "5" + 5 في JavaScript؟', options: ['"55"', '10', 'خطأ', 'NaN'], correct: 0 },
  { id: 'q14', type: 'tf', difficulty: 'easy', topic: 'بايثون', text: 'فهرسة القوائم في بايثون تبدأ من الرقم 1.', options: ['صح', 'خطأ'], correct: 1 },
  { id: 'q15', type: 'mcq', difficulty: 'easy', topic: 'البرمجة', text: 'أي بنية تُستخدم للتحقق من شرط وتنفيذ كود معين؟', options: ['if', 'loop', 'class', 'import'], correct: 0 },
  { id: 'q16', type: 'mcq', difficulty: 'medium', topic: 'بايثون', text: 'ما ناتج 10 // 3 في بايثون؟', options: ['3', '3.33', '1', '4'], correct: 0 },
  { id: 'q17', type: 'mcq', difficulty: 'medium', topic: 'بايثون', text: 'أي كلمة مفتاحية تُرجع قيمة من دالة في بايثون؟', options: ['return', 'give', 'back', 'export'], correct: 0 },
  { id: 'q18', type: 'tf', difficulty: 'medium', topic: 'CSS', text: 'CSS اختصار لـ Cascading Style Sheets.', options: ['صح', 'خطأ'], correct: 0 },
  { id: 'q19', type: 'mcq', difficulty: 'medium', topic: 'بايثون', text: 'أي بنية بيانات تخزّن أزواج مفتاح وقيمة؟', options: ['list', 'tuple', 'dict', 'set'], correct: 2 },
  { id: 'q20', type: 'mcq', difficulty: 'medium', topic: 'جافاسكربت', text: 'أي دالة تحوّل نصًا إلى عدد صحيح؟', options: ['parseInt', 'toString', 'isNaN', 'join'], correct: 0 },
  { id: 'q21', type: 'mcq', difficulty: 'easy', topic: 'المنطق', text: 'ما ناتج true && false؟', options: ['true', 'false', 'null', 'undefined'], correct: 1 },
  { id: 'q22', type: 'mcq', difficulty: 'easy', topic: 'HTML', text: 'أي وسم يمثّل عنوانًا رئيسيًا في الصفحة؟', options: ['<h1>', '<head>', '<title>', '<header>'], correct: 0 },
  { id: 'q23', type: 'tf', difficulty: 'medium', topic: 'جافاسكربت', text: 'المتغير المُعرَّف بـ const يمكن إعادة تعيين قيمته.', options: ['صح', 'خطأ'], correct: 1 },
  { id: 'q24', type: 'mcq', difficulty: 'hard', topic: 'الخوارزميات', text: 'أي خوارزمية بحث تعمل بكفاءة على قائمة مرتبة؟', options: ['البحث الخطي', 'البحث الثنائي', 'البحث العشوائي', 'البحث الفقاعي'], correct: 1 },
  { id: 'q25', type: 'mcq', difficulty: 'easy', topic: 'الرياضيات', text: 'ما ناتج 3 * (2 + 1)؟', options: ['9', '7', '6', '5'], correct: 0 },
  { id: 'q26', type: 'tf', difficulty: 'medium', topic: 'أدوات', text: 'Git أداة لإدارة إصدارات الكود.', options: ['صح', 'خطأ'], correct: 0 },
  { id: 'q27', type: 'mcq', difficulty: 'hard', topic: 'الخوارزميات', text: 'ما تعقيد البحث الثنائي الزمني؟', options: ['O(n)', 'O(log n)', 'O(n²)', 'O(1)'], correct: 1 },
  { id: 'q28', type: 'mcq', difficulty: 'hard', topic: 'بايثون', text: 'ما ناتج [1, 2, 3][::-1]؟', options: ['[3, 2, 1]', '[1, 2, 3]', '[1, 3]', 'خطأ'], correct: 0 },
  { id: 'q29', type: 'tf', difficulty: 'hard', topic: 'قواعد البيانات', text: 'المفتاح الأساسي Primary Key يمكن أن يتكرر في الجدول.', options: ['صح', 'خطأ'], correct: 1 },
  { id: 'q30', type: 'mcq', difficulty: 'hard', topic: 'جافاسكربت', text: 'أي طريقة تنشئ نسخة سطحية من مصفوفة؟', options: ['slice()', 'push()', 'pop()', 'splice()'], correct: 0 },
  { id: 'q31', type: 'mcq', difficulty: 'medium', topic: 'بايثون', text: 'ما ناتج len("DR Code")؟', options: ['7', '6', '8', '5'], correct: 0 },
  { id: 'q32', type: 'tf', difficulty: 'easy', topic: 'الويب', text: 'HTML هي لغة هيكلة محتوى صفحات الويب.', options: ['صح', 'خطأ'], correct: 0 },
];

export const DIFFICULTY = {
  easy: { name: 'سهل', color: '#10b981', opts: 4 },
  medium: { name: 'متوسط', color: '#f59e0b', opts: 2 },
  hard: { name: 'صعب', color: '#e11d31', opts: 0 },
};

// تم إلغاء مفهوم "مناطق PvP" — القتال متاح في كل مكان ما عدا الساحة الآمنة.
// (أبقينا التصدير فارغًا للتوافق مع أي كود قديم.)
export const PVP_ZONE_IDS = new Set();

export const BOT_NAMES = ['نور', 'آدم', 'سلمى', 'يوسف', 'مريم', 'عمر', 'جنى', 'زياد'];

export const DEFAULT_AVATAR = {
  skin: 2,
  hair: 0,
  outfit: 0,
  hat: 0,
  trail: 0,
};

export function getZone(id) {
  return ZONES.find((z) => z.id === id) || null;
}
