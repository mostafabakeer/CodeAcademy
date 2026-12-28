// ============================================================
// عالم دكتور كود — إعدادات اللعبة والبيانات الثابتة
// ============================================================

export const GAME_VERSION = '0.9.1';
export const STORAGE_KEY = 'drcode_world_profile_v2';
export const SETTINGS_KEY = 'drcode_world_settings_v2';
export const PLATFORM_URL = (
  (import.meta.env && import.meta.env.VITE_PLATFORM_URL) ||
  'https://codeacademy2.drcode.workers.dev'
).replace(/\/+$/, '');

// اقتصاد العملات: تصنيف الندرة وثوابت العناصر المجانية.
export const TIERS = {
  1: { name: 'عادي', color: '#94a3b8' },
  2: { name: 'مميز', color: '#22d3ee' },
  3: { name: 'نادر', color: '#a855f7' },
  4: { name: 'أسطوري', color: '#f59e0b' },
  5: { name: 'خرافي', color: '#ef4444' },
};
export const FREE_WEAPONS = [0];
export const FREE_OUTFITS = [0, 1];
export const FREE_ABILITY = 'overcharge';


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
    kind: 'bolt',
    damage: 13,
    cooldown: 0.3,
    speed: 980,
    range: 760,
    pellets: 1,
    spread: 0.03,
    radius: 5,
    knock: 40,
    price: 0,
    tier: 1,
    desc: 'سلاح متوازن — سريع ودقيق.',
  },
  {
    id: 'scatter',
    name: 'شوتجن',
    icon: '✹',
    color: '#f59e0b',
    kind: 'bolt',
    damage: 7,
    cooldown: 0.82,
    speed: 820,
    range: 430,
    pellets: 5,
    spread: 0.34,
    radius: 4,
    knock: 90,
    price: 250,
    tier: 2,
    desc: 'خمس طلقات قريبة — قوي في الاشتباك.',
  },
  {
    id: 'rail',
    name: 'قناص',
    icon: '⌁',
    color: '#e11d31',
    kind: 'bolt',
    damage: 36,
    cooldown: 1.15,
    speed: 1700,
    range: 1100,
    pellets: 1,
    spread: 0,
    radius: 4,
    knock: 140,
    pierce: 1,
    price: 600,
    tier: 3,
    desc: 'طلقة واحدة بعيدة تخترق هدفًا — بطيئة.',
  },
  {
    id: 'gauntlet',
    name: 'قفاز صاعق',
    icon: '⚡',
    color: '#8b5cf6',
    kind: 'melee',
    damage: 30,
    cooldown: 0.6,
    speed: 0,
    range: 108,
    arc: 1.15,
    radius: 16,
    knock: 130,
    price: 1200,
    tier: 4,
    desc: 'ضربة قريبة في قوس أمامك — تُبطئ الهدف.',
  },
  {
    id: 'grenade',
    name: 'قاذف لزوج',
    icon: '◉',
    color: '#10b981',
    kind: 'grenade',
    damage: 20,
    cooldown: 1.0,
    speed: 520,
    range: 620,
    pellets: 1,
    spread: 0,
    radius: 7,
    aoe: 92,
    slow: 2.2,
    knock: 60,
    price: 1800,
    tier: 4,
    desc: 'قذيفة تنفجر وتُبطئ كل من في المنطقة.',
  },
  {
    id: 'arc',
    name: 'قوس كهربي',
    icon: 'ϟ',
    color: '#f59e0b',
    kind: 'bolt',
    damage: 10,
    cooldown: 0.24,
    speed: 930,
    range: 640,
    pellets: 1,
    spread: 0.05,
    radius: 4,
    knock: 25,
    chain: 2,
    chainRange: 240,
    price: 2600,
    tier: 5,
    desc: 'طلقات سريعة تنتقل بين هدفين قريبين.',
  },
];

// قدرات اللاعب: Q اندفاع دائم، F قدرة الشخصية (تختلف حسب الـKit).
export const ABILITIES = {
  dash: {
    id: 'dash',
    name: 'اندفاع',
    icon: '➤',
    key: 'Q',
    cooldown: 4.5,
    cost: 25,
    desc: 'قفزة سريعة في اتجاه التصويب مع مناعة قصيرة.',
  },
  shield: {
    id: 'shield',
    name: 'درع نبضي',
    icon: '🛡',
    key: 'F',
    cooldown: 14,
    cost: 40,
    duration: 3,
    reduction: 0.55,
    price: 700,
    tier: 2,
    desc: 'يمتص 55% من الضرر لمدة 3 ثوانٍ.',
  },
  heal: {
    id: 'heal',
    name: 'نبضة شفاء',
    icon: '✚',
    key: 'F',
    cooldown: 16,
    cost: 45,
    amount: 30,
    price: 1100,
    tier: 3,
    desc: 'يستعيد 30 نقطة صحة فورًا.',
  },
  overcharge: {
    id: 'overcharge',
    name: 'شحن زائد',
    icon: '⚡',
    key: 'F',
    cooldown: 18,
    cost: 50,
    duration: 5,
    damageMul: 1.4,
    price: 0,
    tier: 1,
    desc: 'يزيد ضرر أسلحتك 40% لمدة 5 ثوانٍ.',
  },
  slow: {
    id: 'slow',
    name: 'حقل تباطؤ',
    icon: '❄',
    key: 'F',
    cooldown: 15,
    cost: 40,
    duration: 3,
    radius: 190,
    factor: 0.5,
    price: 1900,
    tier: 4,
    desc: 'يُبطئ الأعداء حولك 50% لمدة 3 ثوانٍ.',
  },
};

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
  { name: 'حلاقة تقنية', color: '#2b2f3a', style: 3 },
  { name: 'كيرلي', color: '#5a3a22', style: 4 },
  { name: 'ذيل حصان', color: '#1f2937', style: 5 },
  { name: 'موهوك', color: '#06b6d4', style: 6 },
];

export const OUTFITS = [
  { name: 'كود', color: '#e11d31', accent: '#0b1020', style: 0, price: 0, tier: 1 },
  { name: 'نيون', color: '#22d3ee', accent: '#082f3a', style: 1, price: 0, tier: 1 },
  { name: 'بنفسجي', color: '#8b5cf6', accent: '#1e1033', style: 2, price: 300, tier: 2 },
  { name: 'زمردي', color: '#10b981', accent: '#05261c', style: 0, price: 450, tier: 2 },
  { name: 'ذهبي', color: '#f59e0b', accent: '#2a1b03', style: 1, price: 700, tier: 2 },
  { name: 'أبيض', color: '#e2e8f0', accent: '#151a28', style: 2, price: 900, tier: 3 },
  { name: 'أسود', color: '#1f2937', accent: '#0a0e18', style: 3, price: 1200, tier: 3 },
  { name: 'برتقالي', color: '#fb7185', accent: '#2a0d16', style: 0, price: 800, tier: 3 },
  { name: 'أكاديمية', color: '#3b82f6', accent: '#0b1020', style: 1, price: 1500, tier: 4 },
  { name: 'مختبر', color: '#14b8a6', accent: '#04211f', style: 2, price: 1800, tier: 4 },
  { name: 'درع خفيف', color: '#64748b', accent: '#111827', style: 3, price: 2400, tier: 5 },
  { name: 'عباءة', color: '#7c3aed', accent: '#170b2e', style: 1, price: 3000, tier: 5 },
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
  { name: 'نظارة VR', color: '#22d3ee', type: 'visor' },
  { name: 'خوذة ميكا', color: '#f59e0b', type: 'mecha' },
  { name: 'قبعة تخرج', color: '#0f172a', type: 'grad' },
  { name: 'قناع بيانات', color: '#a855f7', type: 'mask' },
];

export const TRAILS = [
  { name: 'سماوي', color: '#22d3ee' },
  { name: 'أحمر', color: '#e11d31' },
  { name: 'ذهبي', color: '#fbbf24' },
  { name: 'بنفسجي', color: '#a855f7' },
  { name: 'أخضر', color: '#10b981' },
  { name: 'بدون', color: 'transparent' },
  { name: 'نبضي', color: '#38bdf8' },
  { name: 'وردي', color: '#f472b6' },
];

// شخصيات جاهزة (Kits): كل واحدة = شكل + سلاح بداية + قدرة مميزة.
export const KITS = [
  {
    id: 'nova',
    name: 'نوفا',
    role: 'متوازن',
    color: '#22d3ee',
    price: 0,
    tier: 1,
    desc: 'شخصية البداية — سلاح سريع وقدرة شحن زائد.',
    avatar: { skin: 2, hair: 2, outfit: 1, hat: 3, trail: 0 },
    weapon: 0,
    ability: 'overcharge',
  },
  {
    id: 'cipher',
    name: 'سايفر',
    role: 'قناص',
    color: '#e11d31',
    price: 1600,
    tier: 3,
    desc: 'ضرر بعيد عالي مع شحن زائد للطلقات.',
    avatar: { skin: 1, hair: 0, outfit: 6, hat: 2, trail: 1 },
    weapon: 2,
    ability: 'overcharge',
  },
  {
    id: 'bolt',
    name: 'بولت',
    role: 'هجوم',
    color: '#8b5cf6',
    price: 1800,
    tier: 3,
    desc: 'قريب وسريع — قفاز صاعق ودرع نبضي.',
    avatar: { skin: 4, hair: 4, outfit: 2, hat: 0, trail: 3 },
    weapon: 3,
    ability: 'shield',
  },
  {
    id: 'guard',
    name: 'جارد',
    role: 'دفاع',
    color: '#64748b',
    price: 3000,
    tier: 5,
    desc: 'يصمد في الاشتباك بدرع نبضي وبنية صلبة.',
    avatar: { skin: 0, hair: 1, outfit: 10, hat: 7, trail: 4 },
    weapon: 1,
    ability: 'shield',
  },
  {
    id: 'hazza',
    name: 'هزّة',
    role: 'تحكم',
    color: '#38bdf8',
    price: 2600,
    tier: 4,
    desc: 'يُبطئ الخصوم ويسيطر على منطقة القتال.',
    avatar: { skin: 3, hair: 5, outfit: 4, hat: 8, trail: 2 },
    weapon: 4,
    ability: 'slow',
  },
  {
    id: 'lumen',
    name: 'لومن',
    role: 'دعم',
    color: '#10b981',
    price: 3400,
    tier: 5,
    desc: 'يستعيد صحته ويصمد أطول في المعارك.',
    avatar: { skin: 5, hair: 6, outfit: 5, hat: 5, trail: 5 },
    weapon: 5,
    ability: 'heal',
  },
];

export function getKit(id) {
  return KITS.find((k) => k.id === id) || KITS[0];
}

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

// نصف قطر التفاعل واسع شوية عشان الطالب ميحتاجش يقف بمليمترات عند البنك/المتجر/الليدربورد.
export const BANK_POINT = { x: 1800, y: 1058, r: 100 };
export const SHOP_POINT = { x: 1548, y: 1332, r: 78 };
export const BOARD_POINT = { x: 2052, y: 1332, r: 78 };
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
  // الممرات المفتوحة بين المدن (خارج الأسوار وبعيدة عن البوابات)
  // غربًا: بين المكتبة والحلبة/الساحة
  { x: 1280, y: 600, zone: 'roads', difficulty: 'easy' },
  { x: 1370, y: 880, zone: 'roads', difficulty: 'medium' },
  { x: 1280, y: 1060, zone: 'roads', difficulty: 'hard' },
  // شرقًا: بين المصنع والحلبة/الساحة
  { x: 2310, y: 600, zone: 'roads', difficulty: 'easy' },
  { x: 2250, y: 880, zone: 'roads', difficulty: 'medium' },
  { x: 2320, y: 1040, zone: 'roads', difficulty: 'hard' },
  // الساحة الجنوبية الغربية: بين المكتبة والساحة والبراري
  { x: 1300, y: 1330, zone: 'roads', difficulty: 'easy' },
  { x: 1390, y: 1480, zone: 'roads', difficulty: 'medium' },
  // الساحة الجنوبية الشرقية: بين المصنع والساحة والبراري
  { x: 2300, y: 1330, zone: 'roads', difficulty: 'medium' },
  { x: 2210, y: 1480, zone: 'roads', difficulty: 'hard' },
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
