import { sb } from './supabase.ts';
import { tierByPoints, DEFAULT_LEVELS, type LevelTier } from './levels.ts';
import { GRADES, gradeAllowed } from './access.ts';

/* =================== عام =================== */

function now(): number {
  return Date.now();
}

/** توحيد صيغة رقم التليفون المصري حتى لا يتأثر تسجيل الدخول باختلاف الكتابة
 *  (+20 / 00 / بدون مفتاح) ويبقى الاستعلام مستقلاً عن صيغة التخزين القديمة. */
export function normalizePhone(raw: string): string {
  let p = String(raw ?? '').replace(/[\s()-]/g, '').trim();
  if (!p) return '';
  if (p.startsWith('+')) p = p.slice(1);
  if (p.startsWith('00')) p = p.slice(2);
  if (p.startsWith('20') && p.length === 12) p = p.slice(2);
  if (p.length === 10 && p.startsWith('1')) p = '0' + p;
  return p;
}

/* =================== المستخدمون =================== */

export interface DbUser {
  id: number;
  fullName: string;
  username?: string;
  phone: string;
  grade: string;
  role: 'student' | 'admin';
  subscription: boolean;
  blocked: boolean;
  passwordHash: string;
  createdAt: number;
  /** رقم نسخة الجلسات — يزداد عند "خروج من كل الأجهزة" فتبطل كل التوكنات السابقة. */
  tokenVersion?: number;
}

export type SafeUser = Omit<DbUser, 'passwordHash' | 'tokenVersion'>;

function userFromRow(r: any): DbUser {
  return {
    id: r.id,
    fullName: r.full_name ?? '',
    username: r.username ?? undefined,
    phone: r.phone ?? '',
    grade: r.grade ?? 'all',
    role: r.role === 'admin' ? 'admin' : 'student',
    subscription: !!r.subscription,
    blocked: !!r.blocked,
    passwordHash: r.password_hash ?? '',
    createdAt: r.created_at ?? 0,
    tokenVersion: Number(r.token_version ?? 0) || 0,
  };
}

function userToRow(u: Partial<DbUser>): Record<string, any> {
  const row: Record<string, any> = {};
  if (u.fullName !== undefined) row.full_name = u.fullName;
  if (u.username !== undefined) row.username = u.username;
  if (u.phone !== undefined) row.phone = u.phone;
  if (u.grade !== undefined) row.grade = u.grade;
  if (u.role !== undefined) row.role = u.role;
  if (u.subscription !== undefined) row.subscription = u.subscription;
  if (u.blocked !== undefined) row.blocked = u.blocked;
  if (u.passwordHash !== undefined) row.password_hash = u.passwordHash;
  if (u.createdAt !== undefined) row.created_at = u.createdAt;
  if (u.tokenVersion !== undefined) row.token_version = u.tokenVersion;
  return row;
}

export function safeUser(u: DbUser): SafeUser {
  const { passwordHash: _omit, ...safe } = u;
  return safe;
}

export async function countAdmins(): Promise<number> {
  const { count } = await sb.from('users').select('id', { count: 'exact', head: true }).eq('role', 'admin');
  return count ?? 0;
}

export async function findUserById(id: number): Promise<DbUser | null> {
  const { data, error } = await sb.from('users').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(`[db] findUserById: ${error.message}`);
  return data ? userFromRow(data) : null;
}

/** جلب سريع لأعمدة المصادقة فقط (يُستخدم في الـ middleware لكل طلب بدلاً من جلب كل الصف). */
const AUTH_USER_COLS = 'id, role, full_name, username, phone, grade, blocked, subscription, token_version';
const AUTH_USER_COLS_LEGACY = 'id, role, full_name, username, phone, grade, blocked, subscription';
/** هل عمود token_version موجود فعلاً؟ يبدأ true ويهبط تلقائياً لو القاعدة لم تُرحَّل بعد. */
let tokenVersionColumn = true;

export async function findAuthUserById(id: number): Promise<DbUser | null> {
  const run = (cols: string) => sb.from('users').select(cols).eq('id', id).maybeSingle();
  let res = await run(tokenVersionColumn ? AUTH_USER_COLS : AUTH_USER_COLS_LEGACY);
  if (res.error && tokenVersionColumn) {
    // القاعدة لم تطبّق الميجريشن بعد: نكمل بالوضع القديم بدل تعطيل كل تسجيل الدخول.
    // الميزة تعمل تلقائياً بمجرد تطبيق `013_session_token_version.sql`.
    tokenVersionColumn = false;
    res = await run(AUTH_USER_COLS_LEGACY);
  }
  if (res.error) throw new Error(`[db] findAuthUserById: ${res.error.message}`);
  return res.data ? userFromRow(res.data) : null;
}

/**
 * يزيد رقم نسخة جلسات المستخدم ⇒ كل التوكنات الصادرة قبله تبطل فوراً.
 * يُستخدم في "خروج من كل الأجهزة" وبعد تغيير كلمة السر.
 */
export async function bumpTokenVersion(userId: number): Promise<number> {
  const user = await findUserById(userId);
  if (!user) throw new Error('[db] bumpTokenVersion: user not found');
  const next = (user.tokenVersion ?? 0) + 1;
  const { error } = await sb.from('users').update({ token_version: next }).eq('id', userId);
  if (error) throw new Error(`[db] bumpTokenVersion: ${error.message}`);
  return next;
}

/** صيغ محتملة لنفس الرقم في القاعدة (تُستخدم مع فهرس phone الفريد بدلاً من مسح الجدول). */
function phoneCandidates(norm: string): string[] {
  const c = new Set<string>();
  c.add(norm);
  if (norm.length === 11 && norm.startsWith('0')) {
    const ten = norm.slice(1); // 1xxxxxxxxxx
    c.add(ten);
    c.add('+20' + ten);
    c.add('20' + ten);
    c.add('0020' + ten);
    c.add('00' + ten);
  } else if (norm.length === 10) {
    c.add('0' + norm);
  }
  return [...c];
}

export async function findUserByPhone(normPhone: string): Promise<DbUser | null> {
  const target = normalizePhone(normPhone);
  if (!target) return null;
  const candidates = phoneCandidates(target);
  let query = sb.from('users').select('*');
  query = candidates.length === 1 ? query.eq('phone', candidates[0]) : query.in('phone', candidates);
  const { data, error } = await query.limit(20);
  if (error) throw new Error(`[db] findUserByPhone: ${error.message}`);
  const rows = data ?? [];
  const found = rows.find((r) => normalizePhone(String(r.phone ?? '')) === target);
  return found ? userFromRow(found) : null;
}

/** بحث بالتليفون (بعد التوحيد/بالفهرس) أو باسم المستخدم (username). */
export async function findUserByIdentifier(identifier: string): Promise<DbUser | null> {
  const raw = String(identifier).trim();
  const norm = normalizePhone(raw);
  if (norm) {
    const byPhone = await findUserByPhone(norm);
    if (byPhone) return byPhone;
  }
  if (raw) {
    const { data, error } = await sb.from('users').select('*').eq('username', raw).maybeSingle();
    if (error) throw new Error(`[db] findUserByIdentifier: ${error.message}`);
    if (data) return userFromRow(data);
  }
  return null;
}

export async function createUser(input: Omit<DbUser, 'id'>): Promise<DbUser> {
  const { data } = await sb.from('users').insert(userToRow(input)).select().single();
  return userFromRow(data);
}

export async function updateUser(id: number, patch: Partial<Omit<DbUser, 'id'>>): Promise<DbUser | null> {
  const row = userToRow(patch);
  if (Object.keys(row).length === 0) return findUserById(id);
  const { data } = await sb.from('users').update(row).eq('id', id).select().maybeSingle();
  return data ? userFromRow(data) : null;
}

/* =================== طلبات تغيير كلمة السر =================== */

export type ResetStatus = 'pending' | 'approved' | 'completed' | 'rejected';

export interface PasswordReset {
  id: number;
  userId: number;
  status: ResetStatus;
  createdAt: number;
  updatedAt: number;
  /** كود التفعيل المكوّن من 6 أرقام (يولَّد عند موافقة الإدارة ويُرسل واتساب) — يُصفَّر بعد الاستخدام. */
  resetCode?: string | null;
  /** لحظة انتهاء صلاحية الكود (عدد ميلي ثانية). */
  codeExpiresAt?: number | null;
}

function resetFromRow(r: any): PasswordReset {
  return {
    id: r.id,
    userId: r.user_id,
    status: (['pending', 'approved', 'completed', 'rejected'].includes(r.status) ? r.status : 'pending') as ResetStatus,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    resetCode: r.reset_code ?? null,
    codeExpiresAt: r.code_expires_at ?? null,
  };
}

/** سجلّ طلب تغيير كلمة السر الحالي لطالب (الأنشط فقط: pending/approved قبل انتهاء صلاحية الكود). */
export async function findActivePasswordResetByUser(userId: number): Promise<PasswordReset | null> {
  const nowMs = now();
  const { data } = await sb
    .from('password_resets')
    .select('*')
    .eq('user_id', userId)
    .in('status', ['pending', 'approved'])
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  const reset = resetFromRow(data);
  // طلب موافق انتهت صلاحية كوده → لم يعد نشطاً (يجب على الطالب إرسال طلب جديد).
  if (reset.status === 'approved' && reset.codeExpiresAt && reset.codeExpiresAt < nowMs) return null;
  return reset;
}

/** إنشاء طلب جديد، أو إعادة تفعيل طلب pending سابق (لا ننشئ مكرراً). */
export async function createPasswordReset(userId: number): Promise<PasswordReset> {
  const at = now();
  const existing = await findActivePasswordResetByUser(userId);
  if (existing) {
    const { data } = await sb.from('password_resets').update({ updated_at: at }).eq('id', existing.id).select().single();
    return resetFromRow(data);
  }
  const { data } = await sb
    .from('password_resets')
    .insert({ user_id: userId, status: 'pending', created_at: at, updated_at: at })
    .select()
    .single();
  return resetFromRow(data);
}

/** جميع الطلبات مع بيانات الطلاب، الأحدث أولاً (للوحة الأدمن). */
export async function listAllPasswordResets(limit = 100): Promise<(PasswordReset & { fullName: string; phone: string })[]> {
  const { data } = await sb
    .from('password_resets')
    .select('*, users(full_name, phone)')
    .order('id', { ascending: false })
    .limit(limit);
  return (data ?? []).map((r: any) => ({
    ...resetFromRow(r),
    fullName: r.users?.full_name ?? '',
    phone: r.users?.phone ?? '',
  }));
}

/**
 * جلب طلب واحد بمعرّفه (مع بيانات الطالب).
 * ضرورية للمسارات التي تحتاج حالة طلب محدّد دون الاعتماد على القائمة —
 * القائمة محدودة بـ limit وتُرجع null لأي طلب أقدم من النافذة، بينما
 * الحذف/الرفض يجب أن يعملا على أي سجل بRegardless من عمره.
 */
export async function getPasswordResetById(
  id: number,
): Promise<(PasswordReset & { fullName: string; phone: string }) | null> {
  if (!Number.isFinite(id) || id <= 0) return null;
  const { data } = await sb
    .from('password_resets')
    .select('*, users(full_name, phone)')
    .eq('id', id)
    .maybeSingle();
  if (!data) return null;
  return {
    ...resetFromRow(data),
    fullName: data.users?.full_name ?? '',
    phone: data.users?.phone ?? '',
  };
}

/** تحديث حالة طلب (رفض/إكمال) — يضمن انتقالاً صحيحاً ومقيداً. */
export async function updatePasswordResetStatus(id: number, status: ResetStatus): Promise<PasswordReset | null> {
  if (!['pending', 'approved', 'completed', 'rejected'].includes(status)) return null;
  const at = now();
  const { data } = await sb.from('password_resets').update({ status, updated_at: at }).eq('id', id).select().maybeSingle();
  return data ? resetFromRow(data) : null;
}

/** موافقة على طلب → يغير الحالة إلى approved (بدون كود). تعود بالطلب المحدَّث. */
export async function approvePasswordReset(id: number): Promise<PasswordReset | null> {
  const at = now();
  const { data } = await sb
    .from('password_resets')
    .update({ status: 'approved', updated_at: at })
    .eq('id', id)
    .select()
    .maybeSingle();
  return data ? resetFromRow(data) : null;
}

/** إكمال طلب → يغير الحالة إلى completed. */
export async function completePasswordReset(id: number): Promise<PasswordReset | null> {
  const at = now();
  const { data } = await sb
    .from('password_resets')
    .update({ status: 'completed', updated_at: at })
    .eq('id', id)
    .select()
    .maybeSingle();
  return data ? resetFromRow(data) : null;
}

/**
 * حذف طلب تغيير كلمة السر نهائياً من السجل.
 * تُستدعى للإدارة فقط بعد حالة نهائية (completed/rejected) حتى لا تتراكم
 * الأرقام القديمة وتُفسد قراءة قائمة الطلبات.
 * المصادقة والصلاحيات مفروضة في طبقة الـ endpoint قبل الوصول هنا.
 */
export async function deletePasswordReset(id: number): Promise<boolean> {
  if (!Number.isFinite(id) || id <= 0) return false;
  const { data, error } = await sb.from('password_resets').delete().eq('id', id).select('id').maybeSingle();
  if (error) {
    console.error('[db] deletePasswordReset:', error.message);
    return false;
  }
  return !!data;
}

/* =================== تشخيص طلبات كلمة السر =================== */

const PRC_UNMATCHED_PREFIX = 'prc:unmatched:';

/** قراءة عداد يومي (مبهم، بلا بيانات شخصية) لمحاولات تغيير كلمة سر رقم غير مسجل. */
async function readUnmatchedPasswordReset(key: string): Promise<number> {
  try {
    const { data } = await sb.from('app_config').select('value').eq('key', key).maybeSingle();
    return typeof (data?.value as any) === 'number' ? ((data?.value as any) as number) : 0;
  } catch {
    return 0;
  }
}

/** زيادة عداد اليوم لمحاولات الطلبات التي لم تطابق رقماً مسجلاً — لتشخيص الطلبات "الفاتة" للوحة الإدارة. */
export async function incrementUnmatchedPasswordReset(): Promise<number> {
  const key = PRC_UNMATCHED_PREFIX + new Date().toISOString().slice(0, 10);
  const next = (await readUnmatchedPasswordReset(key)) + 1;
  try {
    await sb.from('app_config').upsert({ key, value: next }, { onConflict: 'key' });
  } catch (e) {
    console.error('[db] incrementUnmatchedPasswordReset:', (e as Error).message);
  }
  return next;
}

/** إحصاءات تشخيصية كاملة لطلبات كلمة السر — عدادت وتوقيتات فقط، بلا بيانات الطلاب. */
export async function getPasswordResetDiagnostics(): Promise<{
  total: number;
  byStatus: Record<string, number>;
  lastRequestAt: number | null;
  today: string;
  todayUnmatched: number;
}> {
  const today = new Date().toISOString().slice(0, 10);
  try {
    // استعلام واحد في القاعدة بدل 3 استعلامات (count + كل الصفوف + آخر صف).
    const { data, error } = await sb.rpc('password_reset_diagnostics', {
      p_unmatched_key: PRC_UNMATCHED_PREFIX + today,
    });
    if (!error) {
      const row = ((data ?? []) as any[])[0];
      if (row) {
        return {
          total: Number(row.total) || 0,
          byStatus: (row.by_status ?? {}) as Record<string, number>,
          lastRequestAt: row.last_request_at == null ? null : Number(row.last_request_at),
          today,
          todayUnmatched: Number(row.today_unmatched) || 0,
        };
      }
    } else {
      console.error('[db] password_reset_diagnostics RPC:', error.message);
    }

    const { count } = await sb.from('password_resets').select('id', { count: 'exact', head: true });
    const { data: statusRows } = await sb.from('password_resets').select('status');
    const { data: lastRow } = await sb
      .from('password_resets')
      .select('created_at')
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();
    const byStatus: Record<string, number> = {};
    for (const r of statusRows ?? []) {
      const s = String((r as any).status ?? 'pending');
      byStatus[s] = (byStatus[s] ?? 0) + 1;
    }
    const todayUnmatched = await readUnmatchedPasswordReset(PRC_UNMATCHED_PREFIX + today);
    return {
      total: count ?? 0,
      byStatus,
      lastRequestAt: (lastRow as any)?.created_at ?? null,
      today,
      todayUnmatched,
    };
  } catch (e) {
    console.error('[db] getPasswordResetDiagnostics:', (e as Error).message);
    return { total: 0, byStatus: {}, lastRequestAt: null, today: new Date().toISOString().slice(0, 10), todayUnmatched: 0 };
  }
}

/** يطبّع نص البحث ليكون آمنًا مع ilike: يزيل كل رموز PostgREST الخطرة وحدود الطول. */
function sanitizeSearch(raw?: string): string {
  if (!raw) return '';
  // هروب/حذف أحرف البدل وكل ما قد يخلّ بتركيب المرشح، والحفاظ على العربية والأرقام.
  return raw.trim().replace(/[%_,()*.\\]/g, '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 80);
}

export async function listUsers(params: {
  page?: number;
  limit?: number;
  search?: string;
  role?: string;
  grade?: string;
  subscription?: boolean;
  blocked?: boolean;
} = {}): Promise<{ users: SafeUser[]; total: number; page: number; limit: number; counts: { all: number; subscribed: number; unsubscribed: number; blocked: number } }> {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.min(200, Math.max(1, Number(params.limit) || 50));
  const search = sanitizeSearch(params.search);
  
  // Selective projection: جلب الحقول المطلوبة فقط لتقليل حمولة الشبكة ~60%
  const fields = 'id,full_name,phone,grade,role,subscription,blocked,created_at';
  let query = sb.from('users').select(fields);
  
  if (params.role) query = query.eq('role', params.role);
  if (params.grade) query = query.eq('grade', params.grade);
  if (params.subscription !== undefined) query = query.eq('subscription', params.subscription);
  if (params.blocked !== undefined) query = query.eq('blocked', params.blocked);
  const from = (page - 1) * limit;
  const to = from + limit - 1;
  const { data, count } = await query.order('id', { ascending: true }).range(from, to);

  const [countAll, subscribedCount, unsubscribedCount, blockedCount] = await Promise.all([
    countUsersFiltered({ search, grade: params.grade }),
    countUsersFiltered({ search, grade: params.grade, role: 'student', subscription: true }),
    countUsersFiltered({ search, grade: params.grade, role: 'student', subscription: false }),
    countUsersFiltered({ search, grade: params.grade, blocked: true }),
  ]);

  return {
    users: (data ?? []).map((r) => safeUser(userFromRow(r))),
    total: count ?? 0,
    page,
    limit,
    counts: { all: countAll, subscribed: subscribedCount, unsubscribed: unsubscribedCount, blocked: blockedCount },
  };
}

async function countUsersFiltered(opts: { search?: string; grade?: string; role?: string; subscription?: boolean; blocked?: boolean }): Promise<number> {
  const search = sanitizeSearch(opts.search);
  let q = sb.from('users').select('id', { count: 'exact', head: true });
  if (search) {
    const like = `%${search}%`;
    q = q.or(`full_name.ilike.${like},phone.ilike.${like},username.ilike.${like}`) as any;
  }
  if (opts.role) q = q.eq('role', opts.role);
  if (opts.grade) q = q.eq('grade', opts.grade);
  if (opts.subscription !== undefined) q = q.eq('subscription', opts.subscription);
  if (opts.blocked !== undefined) q = q.eq('blocked', opts.blocked);
  const { count } = await q;
  return count ?? 0;
}

export async function listAllUsers(opts?: { limit?: number; offset?: number }): Promise<DbUser[]> {
  // Selective projection: جلب الحقول المطلوبة فقط لتقليل حمولة الشبكة ~60%
  const fields = 'id,full_name,phone,grade,role,subscription,blocked,created_at';
  let q = sb.from('users').select(fields).order('id', { ascending: true });
  if (opts?.limit) q = q.range(opts.offset ?? 0, (opts.offset ?? 0) + opts.limit - 1);
  const { data } = await q;
  return (data ?? []).map(userFromRow);
}

/** حذف حساب طالب نهائياً مع كل بياناته المرتبطة (التقدم، نتائج الامتحانات، ملفات الكود). */
export async function deleteUser(id: number): Promise<void> {
  const results = await Promise.all([
    sb.from('progress').delete().eq('user_id', id),
    sb.from('exam_results').delete().eq('user_id', id),
    sb.from('code_files').delete().eq('user_id', id),
  ]);
  const firstError = results.find((r) => r.error)?.error;
  if (firstError) throw new Error(`فشل حذف بيانات الطالب: ${firstError.message}`);

  const { data, error } = await sb.from('users').delete().eq('id', id).select('id');
  if (error) throw new Error(`فشل حذف حساب الطالب: ${error.message}`);
  if (!data || data.length === 0) throw new Error('الطالب غير موجود للحذف');
}

/* =================== الكورسات =================== */

export interface Course {
  id: number;
  title: string;
  titleEn: string;
  description: string;
  descriptionEn: string;
  image: string;
  grade: string;
  order: number;
  createdAt: number;
}

function courseFromRow(r: any): Course {
  return {
    id: r.id,
    title: r.title ?? '',
    titleEn: r.title_en ?? '',
    description: r.description ?? '',
    descriptionEn: r.description_en ?? '',
    image: r.image ?? '',
    grade: r.grade ?? 'all',
    order: r.order ?? 0,
    createdAt: r.created_at ?? 0,
  };
}

function courseToRow(c: Partial<Course>): Record<string, any> {
  const row: Record<string, any> = {};
  if (c.title !== undefined) row.title = c.title;
  if (c.titleEn !== undefined) row.title_en = c.titleEn;
  if (c.description !== undefined) row.description = c.description;
  if (c.descriptionEn !== undefined) row.description_en = c.descriptionEn;
  if (c.image !== undefined) row.image = c.image;
  if (c.grade !== undefined) row.grade = c.grade;
  if (c.order !== undefined) row.order = c.order;
  if (c.createdAt !== undefined) row.created_at = c.createdAt;
  return row;
}

export async function listCourses(): Promise<Course[]> {
  // Selective projection: جلب الحقول المطلوبة فقط لتقليل حمولة الشبكة ~60%
  const fields = 'id,title,title_en,description,description_en,image,grade,"order",created_at';
  const { data } = await sb.from('courses').select(fields)
    .order('order', { ascending: true })
    .order('id', { ascending: false });
  return (data ?? []).map(courseFromRow);
}

export async function listCoursesByGrade(grade: string): Promise<Course[]> {
  // Selective projection
  const fields = 'id,title,title_en,description,description_en,image,grade,"order",created_at';
  const { data } = await sb.from('courses')
    .select(fields)
    .or(`grade.is.null,grade.eq.all,grade.eq.${grade}`)
    .order('order', { ascending: true })
    .order('id', { ascending: false });
  return (data ?? []).map(courseFromRow);
}

export async function findCourseById(id: number): Promise<Course | null> {
  const { data } = await sb.from('courses').select('*').eq('id', id).maybeSingle();
  return data ? courseFromRow(data) : null;
}

export async function createCourse(input: Omit<Course, 'id'>): Promise<Course> {
  const { data } = await sb.from('courses').insert(courseToRow(input)).select().single();
  return courseFromRow(data);
}

export async function updateCourse(id: number, patch: Partial<Omit<Course, 'id'>>): Promise<Course | null> {
  const row = courseToRow(patch);
  if (Object.keys(row).length === 0) return findCourseById(id);
  const { data } = await sb.from('courses').update(row).eq('id', id).select().maybeSingle();
  return data ? courseFromRow(data) : null;
}

export async function deleteCourse(id: number): Promise<void> {
  await sb.from('courses').delete().eq('id', id);
}

/* =================== الدروس =================== */

export interface Lesson {
  id: number;
  courseId: number;
  title: string;
  titleEn: string;
  videoType: string;
  videoUrl: string;
  duration: number;
  description: string;
  descriptionEn: string;
  grade: string;
  order: number;
  createdAt: number;
}

function lessonFromRow(r: any): Lesson {
  return {
    id: r.id,
    courseId: r.course_id ?? 0,
    title: r.title ?? '',
    titleEn: r.title_en ?? '',
    videoType: r.video_type ?? 'youtube',
    videoUrl: r.video_url ?? '',
    duration: r.duration ?? 0,
    description: r.description ?? '',
    descriptionEn: r.description_en ?? '',
    grade: r.grade ?? 'all',
    order: r.order ?? 0,
    createdAt: r.created_at ?? 0,
  };
}

function lessonToRow(l: Partial<Lesson>): Record<string, any> {
  const row: Record<string, any> = {};
  if (l.courseId !== undefined) row.course_id = l.courseId;
  if (l.title !== undefined) row.title = l.title;
  if (l.titleEn !== undefined) row.title_en = l.titleEn;
  if (l.videoType !== undefined) row.video_type = l.videoType;
  if (l.videoUrl !== undefined) row.video_url = l.videoUrl;
  if (l.duration !== undefined) row.duration = l.duration;
  if (l.description !== undefined) row.description = l.description;
  if (l.descriptionEn !== undefined) row.description_en = l.descriptionEn;
  if (l.grade !== undefined) row.grade = l.grade;
  if (l.order !== undefined) row.order = l.order;
  if (l.createdAt !== undefined) row.created_at = l.createdAt;
  return row;
}

export async function listAllLessons(): Promise<Lesson[]> {
  // Selective projection
  const fields = 'id,course_id,title,title_en,video_type,video_url,duration,description,description_en,grade,"order",created_at';
  const { data } = await sb.from('lessons').select(fields)
    .order('order', { ascending: true })
    .order('id', { ascending: false });
  return (data ?? []).map(lessonFromRow);
}

export async function listLessonsByGrade(grade: string): Promise<Lesson[]> {
  // Selective projection
  const fields = 'id,course_id,title,title_en,video_type,video_url,duration,description,description_en,grade,"order",created_at';
  const { data } = await sb.from('lessons')
    .select(fields)
    .or(`grade.is.null,grade.eq.all,grade.eq.${grade}`)
    .order('order', { ascending: true })
    .order('id', { ascending: false });
  return (data ?? []).map(lessonFromRow);
}

export async function listLessonsByCourse(courseId: number): Promise<Lesson[]> {
  const { data } = await sb.from('lessons').select('*').eq('course_id', courseId).order('order', { ascending: true });
  return (data ?? []).map(lessonFromRow);
}

/**
 * أعمدة الإحصاءات فقط (بلا عناوين/روابط فيديو/وصف) — تُستخدم في حساب
 * إحصاءات كل الطلاب من لوحة الأدمن حيث تُقرأ كل الدروس مرة واحدة.
 */
export async function listLessonStatsForBatch(): Promise<Pick<Lesson, 'id' | 'grade' | 'duration'>[]> {
  const { data } = await sb.from('lessons').select('id,grade,duration');
  return (data ?? []).map((r: any) => ({
    id: Number(r.id),
    grade: r.grade ?? 'all',
    duration: Number(r.duration) || 0,
  }));
}

/** أعمدة الإحصاءات فقط من الامتحانات (المرحلة لعدّ الامتحانات المتاحة). */
export async function listExamStatsForBatch(): Promise<Pick<Exam, 'id' | 'grade'>[]> {
  const { data } = await sb.from('exams').select('id,grade');
  return (data ?? []).map((r: any) => ({
    id: Number(r.id),
    grade: r.grade ?? 'all',
  }));
}

export async function listLessonsByCourseAndGrade(courseId: number, grade: string): Promise<Lesson[]> {
  const { data } = await sb.from('lessons')
    .select('*')
    .eq('course_id', courseId)
    .or(`grade.is.null,grade.eq.all,grade.eq.${grade}`)
    .order('order', { ascending: true });
  return (data ?? []).map(lessonFromRow);
}

export async function listLessonStats(): Promise<{ courseId: number; count: number; duration: number }[]> {
  // Selective projection - only need course_id and duration
  const { data } = await sb.from('lessons').select('course_id, duration');
  const map = new Map<number, { count: number; duration: number }>();
  for (const r of data ?? []) {
    const cid = Number(r.course_id);
    const d = Number(r.duration) || 0;
    const existing = map.get(cid) ?? { count: 0, duration: 0 };
    existing.count++;
    existing.duration += d;
    map.set(cid, existing);
  }
  return [...map.entries()].map(([courseId, v]) => ({ courseId, ...v }));
}

export async function countLessonsByGrade(grade?: string): Promise<number> {
  let query = sb.from('lessons').select('id', { count: 'exact', head: true });
  if (grade && grade !== 'all') {
    query = query.or(`grade.eq.all,grade.eq.${grade}`);
  }
  const { count } = await query;
  return count ?? 0;
}

export async function listLessonIdsAndDurations(grade?: string): Promise<{ id: number; duration: number; grade: string }[]> {
  // Selective projection - already only selecting needed fields
  let query = sb.from('lessons').select('id, duration, grade');
  if (grade && grade !== 'all') {
    query = query.or(`grade.eq.all,grade.eq.${grade}`);
  }
  const { data } = await query;
  return (data ?? []).map((r) => ({ id: Number(r.id), duration: Number(r.duration) || 0, grade: String(r.grade ?? 'all') }));
}

export async function findLessonById(id: number): Promise<Lesson | null> {
  const { data } = await sb.from('lessons').select('*').eq('id', id).maybeSingle();
  return data ? lessonFromRow(data) : null;
}

export async function createLesson(input: Omit<Lesson, 'id'>): Promise<Lesson> {
  const { data } = await sb.from('lessons').insert(lessonToRow(input)).select().single();
  return lessonFromRow(data);
}

export async function updateLesson(id: number, patch: Partial<Omit<Lesson, 'id'>>): Promise<Lesson | null> {
  const row = lessonToRow(patch);
  if (Object.keys(row).length === 0) return findLessonById(id);
  const { data } = await sb.from('lessons').update(row).eq('id', id).select().maybeSingle();
  return data ? lessonFromRow(data) : null;
}

export async function deleteLesson(id: number): Promise<void> {
  await sb.from('lessons').delete().eq('id', id);
}

/* =================== الامتحانات =================== */

export interface Exam {
  id: number;
  courseId: number | null;
  title: string;
  titleEn: string;
  timeLimit: number | null;
  passingScore: number;
  grade: string;
  allowRetake: boolean;
  order: number;
  createdAt: number;
  isHidden?: boolean;
  /** وقت النشر (ISO) — يُضبط عند أول إظهار للطلاب. */
  publishedAt?: string | null;
}

function examFromRow(r: any): Exam {
  return {
    id: r.id,
    courseId: r.course_id ?? null,
    title: r.title ?? '',
    titleEn: r.title_en ?? '',
    timeLimit: r.time_limit ?? null,
    passingScore: r.passing_score ?? 50,
    grade: r.grade ?? 'all',
    allowRetake: !!r.allow_retake,
    order: r.order ?? 0,
    createdAt: r.created_at ?? 0,
    isHidden: r.is_hidden,
    publishedAt: r.published_at ?? null,
  };
}

function examToRow(e: Partial<Exam>): Record<string, any> {
  const row: Record<string, any> = {};
  if (e.courseId !== undefined) row.course_id = e.courseId;
  if (e.title !== undefined) row.title = e.title;
  if (e.titleEn !== undefined) row.title_en = e.titleEn;
  if (e.timeLimit !== undefined) row.time_limit = e.timeLimit;
  if (e.passingScore !== undefined) row.passing_score = e.passingScore;
  if (e.grade !== undefined) row.grade = e.grade;
  if (e.allowRetake !== undefined) row.allow_retake = e.allowRetake;
  if (e.order !== undefined) row.order = e.order;
  if (e.createdAt !== undefined) row.created_at = e.createdAt;
  if (e.isHidden !== undefined) row.is_hidden = e.isHidden;
  if (e.publishedAt !== undefined) row.published_at = e.publishedAt;
  return row;
}

export async function listExams(): Promise<Exam[]> {
  // Selective projection
  const fields = 'id,course_id,title,title_en,time_limit,passing_score,grade,allow_retake,"order",created_at,is_hidden,published_at';
  // الامتحانات تُعرض بالأحدث رفعاً أولاً؛ id ككسر تعادل ثابت.
  const { data } = await sb
    .from('exams')
    .select(fields)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });
  return (data ?? []).map(examFromRow);
}

export async function listExamsByGrade(grade: string): Promise<Exam[]> {
  // Selective projection
  const fields = 'id,course_id,title,title_en,time_limit,passing_score,grade,allow_retake,"order",created_at,is_hidden,published_at';
  const { data } = await sb.from('exams')
    .select(fields)
    .or(`grade.is.null,grade.eq.all,grade.eq.${grade}`)
    .eq('is_hidden', false)  // فقط الامتحانات غير المخفية للطلاب
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });
  return (data ?? []).map(examFromRow);
}

export async function countExamsByCourse(courseId: number): Promise<number> {
  const { count } = await sb.from('exams').select('id', { count: 'exact', head: true }).eq('course_id', courseId);
  return count ?? 0;
}

export async function countExamsByGrade(grade?: string): Promise<number> {
  let query = sb.from('exams').select('id', { count: 'exact', head: true });
  if (grade && grade !== 'all') {
    query = query.or(`grade.eq.all,grade.eq.${grade}`);
  }
  const { count } = await query;
  return count ?? 0;
}

/** عدد الأسئلة لكل امتحان عبر RPC تجميعي (بدل جلب exam_id لكل سؤال في الجدول). */
async function questionCountsFor(examIds: number[]): Promise<Map<number, number>> {
  const qByExam = new Map<number, number>();
  if (examIds.length === 0) return qByExam;

  const { data, error } = await sb.rpc('question_counts_for_exams', { p_exam_ids: examIds });
  if (!error) {
    for (const row of (data ?? []) as any[]) {
      qByExam.set(Number(row.exam_id), Number(row.questions_count) || 0);
    }
    return qByExam;
  }

  // احتياط قبل تطبيق ميجريشن 014: نجلب الأعمدة ونعدّها محلياً.
  // نستبعد MCQ بلا إجابة صحيحة (correct_index = -1) لأنها لا تُعرض في الامتحان.
  console.error('[db] question_counts_for_exams RPC:', error.message);
  const { data: rows } = await sb
    .from('questions')
    .select('exam_id,question_type,correct_index')
    .in('exam_id', examIds);
  for (const q of rows ?? []) {
    if ((q as any).question_type !== 'essay' && Number((q as any).correct_index) < 0) continue;
    const ex = Number((q as any).exam_id);
    qByExam.set(ex, (qByExam.get(ex) ?? 0) + 1);
  }
  return qByExam;
}

export async function listExamsWithQuestionCounts(): Promise<(Exam & { questionsCount: number })[]> {
  // Selective projection on exams
  const exams = await listExams();
  const qByExam = await questionCountsFor(exams.map((e) => e.id));
  return exams.map((e) => ({ ...e, questionsCount: qByExam.get(e.id) ?? 0 }));
}

export async function listExamsByGradeWithQuestionCounts(grade: string): Promise<(Exam & { questionsCount: number })[]> {
  // Selective projection on exams
  const exams = await listExamsByGrade(grade);
  const qByExam = await questionCountsFor(exams.map((e) => e.id));
  return exams.map((e) => ({ ...e, questionsCount: qByExam.get(e.id) ?? 0 }));
}

export async function findExamById(id: number): Promise<Exam | null> {
  const { data } = await sb.from('exams').select('*').eq('id', id).maybeSingle();
  return data ? examFromRow(data) : null;
}

export async function createExam(input: Omit<Exam, 'id'>): Promise<Exam> {
  const { data } = await sb.from('exams').insert(examToRow(input)).select().single();
  return examFromRow(data);
}

export async function updateExam(id: number, patch: Partial<Omit<Exam, 'id'>>): Promise<Exam | null> {
  const row = examToRow(patch);
  if (Object.keys(row).length === 0) return findExamById(id);
  const { data } = await sb.from('exams').update(row).eq('id', id).select().maybeSingle();
  return data ? examFromRow(data) : null;
}

export async function deleteExam(id: number): Promise<void> {
  await sb.from('exams').delete().eq('id', id);
}

/* =================== الأسئلة =================== */

export interface Question {
  id: number;
  examId: number;
  type: 'mcq' | 'essay';
  points: number;
  text: string;
  textEn: string;
  options: { text: string; textEn: string }[];
  correctIndex: number;
  image: string;
  explanation: string;
  explanationEn: string;
  order: number;
}

function questionFromRow(r: any): Question {
  return {
    id: r.id,
    examId: r.exam_id ?? 0,
    type: r.question_type === 'essay' ? 'essay' : 'mcq',
    points: Number(r.points) || 1,
    text: r.text ?? '',
    textEn: r.text_en ?? '',
    options: Array.isArray(r.options) ? r.options : [],
    correctIndex: r.correct_index ?? -1,
    image: r.image ?? '',
    explanation: r.explanation ?? '',
    explanationEn: r.explanation_en ?? '',
    order: r.order ?? 0,
  };
}

function questionToRow(q: Partial<Question>): Record<string, any> {
  const row: Record<string, any> = {};
  if (q.examId !== undefined) row.exam_id = q.examId;
  if (q.type !== undefined) row.question_type = q.type;
  if (q.points !== undefined) row.points = q.points;
  if (q.text !== undefined) row.text = q.text;
  if (q.textEn !== undefined) row.text_en = q.textEn;
  if (q.options !== undefined) row.options = q.options;
  if (q.correctIndex !== undefined) row.correct_index = q.correctIndex;
  if (q.image !== undefined) row.image = q.image;
  if (q.explanation !== undefined) row.explanation = q.explanation;
  if (q.explanationEn !== undefined) row.explanation_en = q.explanationEn;
  if (q.order !== undefined) row.order = q.order;
  return row;
}

export async function listQuestionsByExam(examId: number): Promise<Question[]> {
  const { data } = await sb
    .from('questions')
    .select('*')
    .eq('exam_id', examId)
    .order('order', { ascending: true })
    .order('id', { ascending: true });
  return (data ?? []).map(questionFromRow);
}

export async function findQuestionById(id: number): Promise<Question | null> {
  const { data } = await sb.from('questions').select('*').eq('id', id).maybeSingle();
  return data ? questionFromRow(data) : null;
}

export async function createQuestion(input: Omit<Question, 'id'>): Promise<Question> {
  const { data, error } = await sb.from('questions').insert(questionToRow(input)).select().single();
  if (error) throw new Error(`createQuestion failed: ${error.message}`);
  return questionFromRow(data);
}

export async function updateQuestion(id: number, patch: Partial<Omit<Question, 'id'>>): Promise<Question | null> {
  const row = questionToRow(patch);
  if (Object.keys(row).length === 0) return findQuestionById(id);
  const { data, error } = await sb.from('questions').update(row).eq('id', id).select().maybeSingle();
  if (error) throw new Error(`updateQuestion failed: ${error.message}`);
  return data ? questionFromRow(data) : null;
}

export async function deleteQuestion(id: number): Promise<void> {
  await sb.from('questions').delete().eq('id', id);
}

/* =================== إجابات الامتحانات المقالية =================== */

export interface EssayGrade {
  score: number;
  comment: string;
}

export interface EssayQuestionSnapshot {
  id: number;
  text: string;
  textEn: string;
  points: number;
}

export interface EssaySubmission {
  id: number;
  userId: number;
  examId: number;
  attemptNumber: number;
  status: 'pending_review' | 'graded';
  mcqScore: number;
  mcqCorrect: number;
  mcqTotal: number;
  /** نقاط MCQ المكتسبة/القصوى وقت التسليم — تُستخدم لحساب النتيجة النهائية بنظام نقاط موحّد. */
  mcqEarnedPoints: number;
  mcqMaxPoints: number;
  mcqAnswers: Record<string, number>;
  essayQuestions: EssayQuestionSnapshot[];
  essayAnswers: Record<string, string>;
  essayGrades: Record<string, EssayGrade>;
  score: number | null;
  earnedPoints: number;
  maximumPoints: number;
  baselineBest: number;
  submittedAt: number;
  gradedAt: number | null;
}

function essaySubmissionFromRow(r: any): EssaySubmission {
  return {
    id: Number(r.id),
    userId: Number(r.user_id),
    examId: Number(r.exam_id),
    attemptNumber: Number(r.attempt_number),
    status: r.status === 'graded' ? 'graded' : 'pending_review',
    mcqScore: Number(r.mcq_score) || 0,
    mcqCorrect: Number(r.mcq_correct) || 0,
    mcqTotal: Number(r.mcq_total) || 0,
    mcqEarnedPoints: Number(r.mcq_earned_points) || 0,
    mcqMaxPoints: Number(r.mcq_max_points) || 0,
    mcqAnswers: r.mcq_answers && typeof r.mcq_answers === 'object' ? r.mcq_answers : {},
    essayQuestions: Array.isArray(r.essay_questions) ? r.essay_questions : [],
    essayAnswers: r.essay_answers && typeof r.essay_answers === 'object' ? r.essay_answers : {},
    essayGrades: r.essay_grades && typeof r.essay_grades === 'object' ? r.essay_grades : {},
    score: Number.isInteger(r.score) ? Number(r.score) : null,
    earnedPoints: Number(r.earned_points) || 0,
    maximumPoints: Number(r.maximum_points) || 0,
    baselineBest: Number(r.baseline_best) || 0,
    submittedAt: Number(r.submitted_at) || 0,
    gradedAt: Number.isInteger(r.graded_at) ? Number(r.graded_at) : null,
  };
}

function essaySubmissionToRow(s: Partial<EssaySubmission>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if (s.userId !== undefined) row.user_id = s.userId;
  if (s.examId !== undefined) row.exam_id = s.examId;
  if (s.attemptNumber !== undefined) row.attempt_number = s.attemptNumber;
  if (s.status !== undefined) row.status = s.status;
  if (s.mcqScore !== undefined) row.mcq_score = s.mcqScore;
  if (s.mcqCorrect !== undefined) row.mcq_correct = s.mcqCorrect;
  if (s.mcqTotal !== undefined) row.mcq_total = s.mcqTotal;
  if (s.mcqEarnedPoints !== undefined) row.mcq_earned_points = s.mcqEarnedPoints;
  if (s.mcqMaxPoints !== undefined) row.mcq_max_points = s.mcqMaxPoints;
  if (s.mcqAnswers !== undefined) row.mcq_answers = s.mcqAnswers;
  if (s.essayQuestions !== undefined) row.essay_questions = s.essayQuestions;
  if (s.essayAnswers !== undefined) row.essay_answers = s.essayAnswers;
  if (s.essayGrades !== undefined) row.essay_grades = s.essayGrades;
  if (s.score !== undefined) row.score = s.score;
  if (s.earnedPoints !== undefined) row.earned_points = s.earnedPoints;
  if (s.maximumPoints !== undefined) row.maximum_points = s.maximumPoints;
  if (s.baselineBest !== undefined) row.baseline_best = s.baselineBest;
  if (s.submittedAt !== undefined) row.submitted_at = s.submittedAt;
  if (s.gradedAt !== undefined) row.graded_at = s.gradedAt;
  return row;
}

export async function getLatestEssaySubmission(userId: number, examId: number): Promise<EssaySubmission | null> {
  const { data, error } = await sb
    .from('exam_submissions')
    .select('*')
    .eq('user_id', userId)
    .eq('exam_id', examId)
    .order('attempt_number', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`getLatestEssaySubmission: ${error.message}`);
  return data ? essaySubmissionFromRow(data) : null;
}

export async function listEssaySubmissionsByUserExam(userId: number, examId: number): Promise<EssaySubmission[]> {
  const { data, error } = await sb
    .from('exam_submissions')
    .select('*')
    .eq('user_id', userId)
    .eq('exam_id', examId)
    .order('attempt_number', { ascending: true });
  if (error) throw new Error(`listEssaySubmissionsByUserExam: ${error.message}`);
  return (data ?? []).map(essaySubmissionFromRow);
}

/**
 * معرّفات الامتحانات التي لديها محاولة مقالية قيد المراجعة.
 * تُستخدم في /auth/me لعرض حالة "قيد المراجعة" في قائمة الامتحانات.
 * لا ترمي خطأً: غياب الجدول (مهاجرة غير مطبّقة) يجب ألا يُسقط الإقلاع.
 */
export async function listPendingEssayExamIds(userId: number): Promise<number[]> {
  const { data, error } = await sb
    .from('exam_submissions')
    .select('exam_id')
    .eq('user_id', userId)
    .eq('status', 'pending_review');
  if (error) {
    console.error('[db] listPendingEssayExamIds:', error.message);
    return [];
  }
  return [...new Set((data ?? []).map((row: any) => Number(row.exam_id)))];
}

export async function createEssaySubmission(input: Omit<EssaySubmission, 'id'>): Promise<EssaySubmission> {
  const { data, error } = await sb.from('exam_submissions').insert(essaySubmissionToRow(input)).select().single();
  if (error) {
    const failure = new Error(`createEssaySubmission: ${error.message}`) as Error & { code?: string };
    failure.code = error.code;
    throw failure;
  }
  return essaySubmissionFromRow(data);
}

export async function findEssaySubmissionById(id: number): Promise<EssaySubmission | null> {
  const { data, error } = await sb.from('exam_submissions').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(`findEssaySubmissionById: ${error.message}`);
  return data ? essaySubmissionFromRow(data) : null;
}

export async function publishEssayResult(
  submissionId: number,
  grades: Record<string, EssayGrade>,
  submissionScore: number,
  result: ExamResult,
  earnedPoints: number,
  maximumPoints: number,
  gradedAt: number,
): Promise<void> {
  // Try RPC first (updates both exam_submissions and exam_results atomically)
  const { error: rpcError } = await sb.rpc('approve_essay_submission', {
    p_submission_id: submissionId,
    p_essay_grades: grades,
    p_score: submissionScore,
    p_result_score: result.score,
    p_earned_points: earnedPoints,
    p_maximum_points: maximumPoints,
    p_best: result.best,
    p_attempts: result.attempts,
    p_result_correct: result.correct,
    p_result_total: result.total,
    p_result_answers: result.answers,
    p_history: result.history,
    p_result_at: result.at,
    p_graded_at: gradedAt,
  });

  if (rpcError) {
    console.error('[publishEssayResult] RPC failed, attempting direct updates:', rpcError.message);

    // Fallback 1: Direct update exam_submissions
    const { error: subUpdateError } = await sb.from('exam_submissions')
      .update({
        status: 'graded',
        essay_grades: grades,
        score: submissionScore,
        earned_points: earnedPoints,
        maximum_points: maximumPoints,
        graded_at: gradedAt,
      })
      .eq('id', submissionId);
    if (subUpdateError) console.error('[publishEssayResult] exam_submissions update failed:', subUpdateError.message);

    // Fallback 2: UPSERT exam_results directly
    const { error: resUpsertError } = await sb.from('exam_results')
      .upsert({
        user_id: result.userId,
        exam_id: result.examId,
        best: result.best,
        score: result.score,
        correct: result.correct,
        total: result.total,
        attempts: result.attempts,
        answers: result.answers,
        history: result.history,
        at: result.at,
        earned_points: earnedPoints,
        maximum_points: maximumPoints,
      }, { onConflict: 'user_id,exam_id' });
    if (resUpsertError) console.error('[publishEssayResult] exam_results upsert failed:', resUpsertError.message);

    return; // Don't throw - we've done our best
  }

  // Even if RPC succeeded, ensure exam_results has the points (RPC may be old version)
  const { error: updateError } = await sb.from('exam_results')
    .update({
      earned_points: earnedPoints,
      maximum_points: maximumPoints,
    })
    .eq('user_id', result.userId)
    .eq('exam_id', result.examId);
  if (updateError) console.error('[publishEssayResult] exam_results points update failed:', updateError.message);
}

export async function listEssaySubmissionsForAdmin(
  status: 'pending_review' | 'graded' | 'all',
  page = 1,
  limit = 30,
) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 30));
  let query = sb
    .from('exam_submissions')
    .select('*', { count: 'exact' })
    .order('submitted_at', { ascending: false })
    .range((safePage - 1) * safeLimit, safePage * safeLimit - 1);
  if (status !== 'all') query = query.eq('status', status);
  const { data, error, count } = await query;
  if (error) throw new Error(`listEssaySubmissionsForAdmin: ${error.message}`);

  const rows = (data ?? []).map(essaySubmissionFromRow);
  const userIds = [...new Set(rows.map((row) => row.userId))];
  const examIds = [...new Set(rows.map((row) => row.examId))];
  const [usersResult, examsResult] = await Promise.all([
    userIds.length
      ? sb.from('users').select('id,full_name,phone').in('id', userIds)
      : Promise.resolve({ data: [], error: null }),
    examIds.length
      ? sb.from('exams').select('id,title,title_en').in('id', examIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (usersResult.error) throw new Error(`listEssaySubmissionsForAdmin users: ${usersResult.error.message}`);
  if (examsResult.error) throw new Error(`listEssaySubmissionsForAdmin exams: ${examsResult.error.message}`);

  const users = new Map((usersResult.data ?? []).map((user: any) => [Number(user.id), user]));
  const exams = new Map((examsResult.data ?? []).map((exam: any) => [Number(exam.id), exam]));
  return {
    submissions: rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      examId: row.examId,
      attemptNumber: row.attemptNumber,
      status: row.status,
      submittedAt: row.submittedAt,
      fullName: users.get(row.userId)?.full_name ?? '',
      phone: users.get(row.userId)?.phone ?? '',
      examTitle: exams.get(row.examId)?.title ?? '',
      examTitleEn: exams.get(row.examId)?.title_en ?? '',
    })),
    total: count ?? 0,
    page: safePage,
    limit: safeLimit,
  };
}

/* =================== المذكرات =================== */

export interface Note {
  id: number;
  courseId: number | null;
  title: string;
  titleEn: string;
  body: string;
  bodyEn: string;
  image: string;
  pdf: string;
  grade: string;
  order: number;
  createdAt: number;
}

function noteFromRow(r: any): Note {
  return {
    id: r.id,
    courseId: r.course_id ?? null,
    title: r.title ?? '',
    titleEn: r.title_en ?? '',
    body: r.body ?? '',
    bodyEn: r.body_en ?? '',
    image: r.image ?? '',
    pdf: r.pdf ?? '',
    grade: r.grade ?? 'all',
    order: r.order ?? 0,
    createdAt: r.created_at ?? 0,
  };
}

function noteToRow(n: Partial<Note>): Record<string, any> {
  const row: Record<string, any> = {};
  if (n.courseId !== undefined) row.course_id = n.courseId;
  if (n.title !== undefined) row.title = n.title;
  if (n.titleEn !== undefined) row.title_en = n.titleEn;
  if (n.body !== undefined) row.body = n.body;
  if (n.bodyEn !== undefined) row.body_en = n.bodyEn;
  if (n.image !== undefined) row.image = n.image;
  if (n.pdf !== undefined) row.pdf = n.pdf;
  if (n.grade !== undefined) row.grade = n.grade;
  if (n.order !== undefined) row.order = n.order;
  if (n.createdAt !== undefined) row.created_at = n.createdAt;
  return row;
}

export async function listNotes(): Promise<Note[]> {
  // Selective projection
  const fields = 'id,course_id,title,title_en,body,body_en,image,pdf,grade,"order",created_at';
  const { data } = await sb.from('notes').select(fields)
    .order('order', { ascending: true })
    .order('id', { ascending: false });
  return (data ?? []).map(noteFromRow);
}

export async function listNotesByGrade(grade: string): Promise<Note[]> {
  // Selective projection
  const fields = 'id,course_id,title,title_en,body,body_en,image,pdf,grade,"order",created_at';
  const { data } = await sb.from('notes')
    .select(fields)
    .or(`grade.is.null,grade.eq.all,grade.eq.${grade}`)
    .order('order', { ascending: true })
    .order('id', { ascending: false });
  return (data ?? []).map(noteFromRow);
}

export async function findNoteById(id: number): Promise<Note | null> {
  const { data } = await sb.from('notes').select('*').eq('id', id).maybeSingle();
  return data ? noteFromRow(data) : null;
}

export async function createNote(input: Omit<Note, 'id'>): Promise<Note> {
  const { data } = await sb.from('notes').insert(noteToRow(input)).select().single();
  return noteFromRow(data);
}

export async function updateNote(id: number, patch: Partial<Omit<Note, 'id'>>): Promise<Note | null> {
  const row = noteToRow(patch);
  if (Object.keys(row).length === 0) return findNoteById(id);
  const { data } = await sb.from('notes').update(row).eq('id', id).select().maybeSingle();
  return data ? noteFromRow(data) : null;
}

export async function deleteNote(id: number): Promise<void> {
  await sb.from('notes').delete().eq('id', id);
}

/* =================== أوائل الطلبة =================== */

export interface TopStudent {
  id: number;
  name: string;
  image: string;
  rank: number;
  grade: string;
  createdAt: number;
}

function topFromRow(r: any): TopStudent {
  return {
    id: r.id,
    name: r.name ?? '',
    image: r.image ?? '',
    rank: r.rank ?? 1,
    grade: r.grade ?? 'bac1',
    createdAt: r.created_at ?? 0,
  };
}

function topToRow(t: Partial<TopStudent>): Record<string, any> {
  const row: Record<string, any> = {};
  if (t.name !== undefined) row.name = t.name;
  if (t.image !== undefined) row.image = t.image;
  if (t.rank !== undefined) row.rank = t.rank;
  if (t.grade !== undefined) row.grade = t.grade;
  if (t.createdAt !== undefined) row.created_at = t.createdAt;
  return row;
}

export async function listTopStudents(): Promise<TopStudent[]> {
  // Selective projection + ترتيب حتمي: الصف، ثم الرتبة، ثم المعرّف.
  // بدون ORDER BY كان ترتيب الصفوف غير مضمون، فتظهر «الأوائل» بترتيب عشوائي
  // يختلف بين الطلبات (وقد يبدو الطالب المضاف مفقوداً).
  const fields = 'id,name,image,rank,grade,created_at';
  const { data } = await sb.from('top_students').select(fields)
    .order('grade', { ascending: true })
    .order('rank', { ascending: true })
    .order('id', { ascending: true });
  return (data ?? []).map(topFromRow);
}

export async function findTopStudentById(id: number): Promise<TopStudent | null> {
  const { data } = await sb.from('top_students').select('*').eq('id', id).maybeSingle();
  return data ? topFromRow(data) : null;
}

export async function createTopStudent(input: Omit<TopStudent, 'id'>): Promise<TopStudent> {
  const { data } = await sb.from('top_students').insert(topToRow(input)).select().single();
  return topFromRow(data);
}

export async function updateTopStudent(id: number, patch: Partial<Omit<TopStudent, 'id'>>): Promise<TopStudent | null> {
  const row = topToRow(patch);
  if (Object.keys(row).length === 0) return findTopStudentById(id);
  const { data } = await sb.from('top_students').update(row).eq('id', id).select().maybeSingle();
  return data ? topFromRow(data) : null;
}

export async function deleteTopStudent(id: number): Promise<void> {
  await sb.from('top_students').delete().eq('id', id);
}

/* =================== التقدم =================== */

export interface Progress {
  userId: number;
  lessonId: number;
  secondsWatched: number;
  completed: boolean;
  updatedAt: number;
}

function progressFromRow(r: any): Progress {
  return {
    userId: r.user_id,
    lessonId: r.lesson_id,
    secondsWatched: r.seconds_watched ?? 0,
    completed: !!r.completed,
    updatedAt: r.updated_at ?? 0,
  };
}

function progressToRow(p: Partial<Progress>): Record<string, any> {
  const row: Record<string, any> = {};
  if (p.userId !== undefined) row.user_id = p.userId;
  if (p.lessonId !== undefined) row.lesson_id = p.lessonId;
  if (p.secondsWatched !== undefined) row.seconds_watched = p.secondsWatched;
  if (p.completed !== undefined) row.completed = p.completed;
  if (p.updatedAt !== undefined) row.updated_at = p.updatedAt;
  return row;
}

export async function getProgress(userId: number, lessonId: number): Promise<Progress | null> {
  const { data } = await sb.from('progress').select('*').eq('user_id', userId).eq('lesson_id', lessonId).maybeSingle();
  return data ? progressFromRow(data) : null;
}

export async function listProgressByUser(userId: number): Promise<Progress[]> {
  const { data } = await sb.from('progress').select('*').eq('user_id', userId);
  return (data ?? []).map(progressFromRow);
}

/** كل 5 دقائق مشاهدة فعلية = نقطة تقدّم (مطابق لـ client/src/lib/stats.ts). */
export const SECONDS_PER_PROGRESS_POINT = 300;

export function progressPointsFromSeconds(watchedSeconds: number): number {
  return Math.floor(Math.max(0, watchedSeconds) / SECONDS_PER_PROGRESS_POINT);
}

export interface ProgressSyncItem {
  lessonId: number;
  secondsWatched: number;
}

/**
 * حفظ دفعة تقدّم من العميل بأقل عدد استعلامات:
 * - استعلام واحد لمدة الدروس (للتحقق والقص).
 * - استعلام واحد للصفوف الموجودة (للاحتفاظ بالأكبر).
 * - upsert واحد.
 *
 * نتجاهل أي درس غير موجود، ونقصّ الثواني على مدة الدرس، ونحتفظ بالأكبر فقط
 * (إعادة الإرسال أو تغيير الجهاز لا تُنقص التقدّم أبداً).
 */
export async function mergeProgressBatch(userId: number, items: ProgressSyncItem[]): Promise<Progress[]> {
  if (items.length === 0) return [];

  const lessonIds = [...new Set(items.map((i) => i.lessonId))];
  const [lessonRows, existingRows] = await Promise.all([
    sb.from('lessons').select('id,duration').in('id', lessonIds),
    sb.from('progress').select('*').eq('user_id', userId).in('lesson_id', lessonIds),
  ]);

  const durations = new Map<number, number>();
  for (const row of lessonRows.data ?? []) {
    durations.set(Number(row.id), Number(row.duration) || 0);
  }

  const existing = new Map<number, Progress>();
  for (const p of (existingRows.data ?? []).map(progressFromRow)) existing.set(p.lessonId, p);

  const now = Date.now();
  const merged = new Map<number, Progress>();
  for (const item of items) {
    const duration = durations.get(item.lessonId);
    if (duration === undefined) continue; // درس غير موجود — نتجاهله بدل تخزين صف يتيم

    const cap = duration > 0 ? duration : 24 * 60 * 60;
    const seconds = Math.min(Math.max(0, Math.floor(item.secondsWatched)), cap);
    const prev = merged.get(item.lessonId) ?? existing.get(item.lessonId);
    const secondsWatched = Math.max(prev?.secondsWatched ?? 0, seconds);

    merged.set(item.lessonId, {
      userId,
      lessonId: item.lessonId,
      secondsWatched,
      completed: !!prev?.completed || (duration > 0 && secondsWatched >= duration * 0.9),
      updatedAt: now,
    });
  }

  const rows = [...merged.values()];
  if (rows.length === 0) return [];

  const { error } = await sb
    .from('progress')
    .upsert(rows.map(progressToRow), { onConflict: 'user_id,lesson_id' });
  if (error) throw new Error(error.message);

  return rows;
}

/* =================== نتائج الامتحانات =================== */

export interface ExamResult {
  userId: number;
  examId: number;
  best: number;
  score: number;
  correct: number;
  total: number;
  attempts: number;
  answers: Record<string, number>;
  history: { at: number; score: number; correct: number; total: number; submissionId?: number }[];
  at: number;
  earnedPoints?: number;
  maximumPoints?: number;
}

function resultFromRow(r: any): ExamResult {
  return {
    userId: r.user_id,
    examId: r.exam_id,
    best: r.best ?? 0,
    score: r.score ?? 0,
    correct: r.correct ?? 0,
    total: r.total ?? 0,
    attempts: r.attempts ?? 0,
    answers: r.answers ?? {},
    history: Array.isArray(r.history) ? r.history : [],
    at: r.at ?? 0,
    earnedPoints: r.earned_points ?? 0,
    maximumPoints: r.maximum_points ?? 0,
  };
}

function resultToRow(r: Partial<ExamResult>): Record<string, any> {
  const row: Record<string, any> = {};
  if (r.userId !== undefined) row.user_id = r.userId;
  if (r.examId !== undefined) row.exam_id = r.examId;
  if (r.best !== undefined) row.best = r.best;
  if (r.score !== undefined) row.score = r.score;
  if (r.correct !== undefined) row.correct = r.correct;
  if (r.total !== undefined) row.total = r.total;
  if (r.attempts !== undefined) row.attempts = r.attempts;
  if (r.answers !== undefined) row.answers = r.answers;
  if (r.history !== undefined) row.history = r.history;
  if (r.at !== undefined) row.at = r.at;
  if (r.earnedPoints !== undefined) row.earned_points = r.earnedPoints;
  if (r.maximumPoints !== undefined) row.maximum_points = r.maximumPoints;
  return row;
}

export async function getResult(userId: number, examId: number): Promise<ExamResult | null> {
  const { data } = await sb.from('exam_results').select('*').eq('user_id', userId).eq('exam_id', examId).maybeSingle();
  return data ? resultFromRow(data) : null;
}

export async function upsertResult(result: ExamResult): Promise<void> {
  // كان الخطأ يُبتلع فيُرجّع الـ endpoint 200 بينما النتيجة لم تُحفظ أصلاً.
  const { error } = await sb.from('exam_results').upsert(resultToRow(result), { onConflict: 'user_id,exam_id' });
  if (error) throw new Error(`upsertResult: ${error.message}`);
}

export async function listResultsByUser(userId: number): Promise<ExamResult[]> {
  const { data } = await sb.from('exam_results').select('*').eq('user_id', userId);
  return (data ?? []).map(resultFromRow);
}

/** خلاصة النتائج فقط (بلا الإجابات/السجل) — تكفي لصفحات المستخدم والمستوى. */
export async function listResultSummariesByUser(userId: number): Promise<{ examId: number; best: number; score: number; correct: number; total: number; attempts: number }[]> {
  const { data } = await sb
    .from('exam_results')
    .select('exam_id, best, score, correct, total, attempts')
    .eq('user_id', userId);
  return (data ?? []).map((r: any) => ({
    examId: Number(r.exam_id),
    best: Number(r.best) || 0,
    score: Number(r.score) || 0,
    correct: Number(r.correct) || 0,
    total: Number(r.total) || 0,
    attempts: Number(r.attempts) || 0,
  }));
}

/* =================== نتائج الامتحانات (لوحة الأدمن) =================== */

export interface ExamResultRow {
  userId: number;
  fullName: string;
  phone: string;
  grade: string;
  best: number;
  score: number;
  correct: number;
  total: number;
  attempts: number;
  at: number;
  rank: number;
}

/**
 * صفحة نتائج امتحان معين مترتبة تنازليًا حسب أعلى درجة (best) ثم الطالب.
 * البحث بالاسم/التليفون عبر فهرس trigram للمستخدمين ثم فلترة النتائج بالأعضاء.
 * getResult يقرأ من نفس الجدول/الفهرس فلا ضغط إضافي.
 */
export async function listExamResultsPage(
  examId: number,
  params: { page?: number; limit?: number; search?: string } = {}
): Promise<{ results: ExamResultRow[]; total: number; page: number; limit: number }> {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(params.limit) || 30));
  const search = params.search?.trim() ?? '';

  // البحث: نستخرج أولًا معرفات الطلاب المطابقين (فهرس trigram) ثم نفلتر النتائج عليهم
  let searchIds: number[] | null = null;
  if (search) {
    const safe = search.replace(/[(),*.]/g, '');
    const like = `%${safe}%`;
    const { data } = await sb
      .from('users')
      .select('id')
      .or(`full_name.ilike.${like},phone.ilike.${like},username.ilike.${like}`) as any;
    searchIds = (data ?? []).map((r: any) => Number(r.id));
    if (searchIds.length === 0) return { results: [], total: 0, page, limit };
  }

  // عدّاد إجمالي دقيق مع حدود ترقيم
  const run = (from: number, to: number) => {
    let q = sb.from('exam_results').select('*', { count: 'exact' }).eq('exam_id', examId);
    if (searchIds) q = q.in('user_id', searchIds);
    return q.order('best', { ascending: false }).order('user_id', { ascending: true }).range(from, to);
  };

  let from = (page - 1) * limit;
  const to = from + limit - 1;
  let { data, count } = await run(from, to);
  const total = count ?? 0;

  // تصحيح الصفحة إن تجاوزت نطاق النتائج (بحث/حذف أثناء التنقل)
  const maxPage = Math.max(1, Math.ceil(total / limit));
  let effectivePage = page;
  if (total > 0 && page > maxPage) {
    effectivePage = maxPage;
    from = (effectivePage - 1) * limit;
    const retry = await run(from, from + limit - 1);
    data = retry.data;
  }

  const rows = (data ?? []).map(resultFromRow);
  const userIds = [...new Set(rows.map((r) => r.userId))];
  const userById = new Map<number, { fullName: string; phone: string; grade: string }>();
  if (userIds.length > 0) {
    const { data: users } = await sb.from('users').select('id, full_name, phone, grade').in('id', userIds);
    for (const u of users ?? []) {
      userById.set(Number(u.id), {
        fullName: String(u.full_name ?? ''),
        phone: String(u.phone ?? ''),
        grade: String(u.grade ?? ''),
      });
    }
  }

  const results: ExamResultRow[] = rows.map((r, i) => {
    const u = userById.get(r.userId) ?? { fullName: '', phone: '', grade: '' };
    return {
      userId: r.userId,
      fullName: u.fullName,
      phone: u.phone,
      grade: u.grade,
      best: r.best,
      score: r.score,
      correct: r.correct,
      total: r.total,
      attempts: r.attempts,
      at: r.at,
      rank: from + i + 1,
    };
  });

  return { results, total, page: effectivePage, limit };
}

/* =================== أوائل الامتحان الأخير (فرعي) =================== */

export interface ExamTopEntry {
  userId: number;
  fullName: string;
  score: number;
}

/**
 * عنصر تراكم داخلي أثناء البناء الدفعي للوحات المتصدرة: يحمل المرحلة لأن
 * الفلترة حسب المرحلة تتم بعد الجلب، ثم يُسقط قبل التصدير (GradeStripped).
 */
type ExamTopEntryWithGrade = ExamTopEntry & { grade: string };

export interface LatestExamTop {
  examId: number | null;
  examTitle: string;
  examTitleEn: string;
  top: ExamTopEntry[];
}

const EXAM_GRADES = ['bac1', 'bac2', 'cs'] as const;

/**
 * Top 3 per grade from the "latest exam" (subsidiary):
 * The latest exam = the most recently created one (created_at desc, id desc) among that
 * grade's own exams or shared exams (grade='all'). Each grade resolves its own latest exam.
 * Best attempt counts; students only; highest score first, then lowest user id on ties.
 */
export async function listLatestExamTop(): Promise<Record<string, LatestExamTop>> {
  const out: Record<string, LatestExamTop> = {};
  for (const grade of EXAM_GRADES) {
    out[grade] = await latestExamTopForGrade(grade);
  }
  return out;
}

async function latestExamTopForGrade(grade: string): Promise<LatestExamTop> {
  // The most recently created exam qualifies for this grade: shared (grade='all') or grade-specific.
  // Sort by created_at (creation time), not the manual display "order", so each grade gets its own latest exam.
  const { data: examRows } = await sb
    .from('exams')
    .select('id, title, title_en, grade')
    .or(`grade.eq.all,grade.eq.${grade}`)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(1);
  const exam = examRows?.[0];
  if (!exam) return { examId: null, examTitle: '', examTitleEn: '', top: [] };

  return {
    examId: Number(exam.id),
    examTitle: String(exam.title ?? ''),
    examTitleEn: String(exam.title_en ?? ''),
    top: await topForExam(Number(exam.id), String(exam.grade ?? 'all')),
  };
}

/**
 * أعلى ٣ طلاب في امتحان واحد — منطق واحد مشترك بين «أوائل آخر امتحان» و«أوائل كل
 * الامتحانات» حتى لا يتفرّق الترتيب بين المسارين.
 * النتيجة الأفضل (`best`) تنازليًا، ثم `user_id` تصاعديًا عند التعادل، مع استبعاد الأدمن.
 */
async function topForExam(examId: number, examGrade: string): Promise<ExamTopEntry[]> {
  const { data: resultRows } = await sb
    .from('exam_results')
    .select('user_id, best, users(full_name, role, grade)')
    .eq('exam_id', examId)
    .order('best', { ascending: false })
    .order('user_id', { ascending: true })
    .limit(50);

  const top: ExamTopEntry[] = [];
  for (const r of resultRows ?? []) {
    const u = (r as any).users as { full_name?: string; role?: string; grade?: string } | null;
    if (!u || u.role === 'admin') continue;
    // امتحان عام (all) يشمل كل الطلاب؛ وامتحان المرحلة يقتصر على طلابها
    if (examGrade !== 'all' && u.grade !== examGrade) continue;
    top.push({
      userId: Number(r.user_id),
      fullName: String(u.full_name ?? ''),
      score: Number(r.best) || 0,
    });
    if (top.length >= 3) break;
  }
  return top;
}

/* =================== أوائل كل الامتحانات =================== */

export interface ExamLeaderboard {
  examId: number;
  examTitle: string;
  examTitleEn: string;
  /** `'all'` لامتحان مشترك بين الطورين. */
  examGrade: string;
  top: ExamTopEntry[];
}

/** سقف عدد الامتحانات المقروءة في اللوحة الواحدة — حماية من جداول ضخمة. */
const LEADERBOARD_EXAM_CAP = 30;

/**
 * أوائل ٣ لكل امتحان، الأحدث أولًا — نفس ترتيب «أوائل آخر امتحان» بالضبط.
 * تُخفي الامتحانات التي لم يشارك فيها أحد بدل عرض بطاقة فارغة.
 * مُحسّنة: استعلام واحد لكل النتائج + تجميع في الذاكرة (بدل 30 استعلام متوازي).
 */
export async function listExamLeaderboards(): Promise<ExamLeaderboard[]> {
  // RPC ترجع ≤ 3 صفوف لكل امتحان (بدل كل النتائج). لو الميجريشن 016 لم
  // تُطبَّق بعد نرجع للنسخة القديمة حتى لا تتعطل الصفحة.
  const { data: rows, error } = await sb.rpc('exam_top3_leaderboards', {
    p_limit: LEADERBOARD_EXAM_CAP,
  });
  if (!error) {
    const boards: ExamLeaderboard[] = [];
    let current: ExamLeaderboard | null = null;
    for (const row of (rows ?? []) as any[]) {
      const examId = Number(row.exam_id);
      if (!current || current.examId !== examId) {
        current = {
          examId,
          examTitle: String(row.exam_title ?? ''),
          examTitleEn: String(row.exam_title_en ?? ''),
          examGrade: String(row.exam_grade ?? 'all'),
          top: [],
        };
        boards.push(current);
      }
      current.top.push({
        userId: Number(row.user_id),
        fullName: String(row.full_name ?? ''),
        score: Number(row.score) || 0,
      });
    }
    return boards;
  }

  console.error('[db] exam_top3_leaderboards RPC:', error.message);
  return listExamLeaderboardsLegacy();
}

/** النسخة القديمة (تجميع في الذاكرة) — احتياط فقط قبل تطبيق ميجريشن 016. */
async function listExamLeaderboardsLegacy(): Promise<ExamLeaderboard[]> {
  const { data: examRows } = await sb
    .from('exams')
    .select('id, title, title_en, grade')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(LEADERBOARD_EXAM_CAP);

  const exams = (examRows ?? []) as { id: number; title?: string; title_en?: string; grade?: string }[];
  if (exams.length === 0) return [];

  const examIds = exams.map((e) => Number(e.id));
  const { data: resultRows } = await sb
    .from('exam_results')
    .select('exam_id, user_id, best, users(full_name, role, grade)')
    .in('exam_id', examIds)
    .order('best', { ascending: false })
    .order('user_id', { ascending: true });

  const byExam = new Map<number, ExamTopEntryWithGrade[]>();
  for (const r of resultRows ?? []) {
    const u = (r as any).users as { full_name?: string; role?: string; grade?: string } | null;
    if (!u || u.role === 'admin') continue;
    const examId = Number(r.exam_id);
    if (!byExam.has(examId)) byExam.set(examId, []);
    byExam.get(examId)!.push({
      userId: Number(r.user_id),
      fullName: String(u.full_name ?? ''),
      score: Number(r.best) || 0,
      grade: String(u.grade ?? ''),
    });
  }

  const boards: ExamLeaderboard[] = [];
  for (const exam of exams) {
    const examGrade = String(exam.grade ?? 'all');
    const allEntries = byExam.get(Number(exam.id)) ?? [];
    const filtered = allEntries.filter((e) => examGrade === 'all' || e.grade === examGrade);
    if (filtered.length === 0) continue;
    boards.push({
      examId: Number(exam.id),
      examTitle: String(exam.title ?? ''),
      examTitleEn: String(exam.title_en ?? ''),
      examGrade,
      top: filtered.slice(0, 3).map(({ userId, fullName, score }) => ({ userId, fullName, score })),
    });
  }

  return boards;
}

export interface MyExamRank {
  examId: number | null;
  examTitle: string;
  examTitleEn: string;
  /** أعلى درجة حقّقها الطالب في هذا الامتحان، أو null إن لم يشارك فيه. */
  score: number | null;
  /** الترتيب الحقيقي داخل نفس الصف (1 = الأول)، أو null إن لم يشارك أو تعذّر حسابه بدقة. */
  rank: number | null;
  /** عدد طلبة الصف المشاركين في نفس الامتحان. */
  total: number;
  taken: boolean;
}

/** سقف قراءة النتائج: حماية من الامتحانات ذات الأعداد الضخمة. */
const RANK_SCAN_CAP = 2000;

/**
 * ترتيب الطالب الحقيقي في آخر امتحان الخاص بمرحلته.
 * يُحسب بنفس ترتيب لوحة النتائج (best تنازليًا ثم user_id تصاعليًا) — بلا أي رقم مُلفّق.
 * إن تجاوز عدد النتائج السقف ولم يُعثر على الطالب يُعاد rank=null (لا نخترع رقمًا).
 */
export async function latestExamRankForUser(userId: number, grade: string): Promise<MyExamRank> {
  const safeGrade = (EXAM_GRADES as readonly string[]).includes(String(grade)) ? String(grade) : 'bac1';
  const { data: rows, error } = await sb.rpc('latest_exam_rank', {
    p_user_id: userId,
    p_grade: safeGrade,
  });
  if (!error) {
    const row = ((rows ?? []) as any[])[0];
    if (!row) {
      return { examId: null, examTitle: '', examTitleEn: '', score: null, rank: null, total: 0, taken: false };
    }
    const taken = !!row.taken;
    return {
      examId: Number(row.exam_id),
      examTitle: String(row.exam_title ?? ''),
      examTitleEn: String(row.exam_title_en ?? ''),
      score: taken ? Number(row.score) || 0 : null,
      rank: taken ? Number(row.rank) || null : null,
      total: Number(row.total) || 0,
      taken,
    };
  }

  console.error('[db] latest_exam_rank RPC:', error.message);
  return latestExamRankForUserLegacy(userId, safeGrade);
}

async function latestExamRankForUserLegacy(userId: number, grade: string): Promise<MyExamRank> {
  const empty: MyExamRank = { examId: null, examTitle: '', examTitleEn: '', score: null, rank: null, total: 0, taken: false };

  // نحصر Phase في قيم معروفة قبل استخدامها داخل or(...) لتفادي أي مدخل عشوائي
  const safeGrade = (EXAM_GRADES as readonly string[]).includes(String(grade)) ? String(grade) : 'bac1';

  const { data: examRows } = await sb
    .from('exams')
    .select('id, title, title_en, grade')
    .or(`grade.eq.all,grade.eq.${safeGrade}`)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(1);
  const exam = examRows?.[0];
  if (!exam) return empty;

  const examId = Number(exam.id);
  const scoped = String(exam.grade) !== 'all';

  const { data: resultRows } = await sb
    .from('exam_results')
    .select('user_id, best, users(full_name, role, grade)')
    .eq('exam_id', examId)
    .order('best', { ascending: false })
    .order('user_id', { ascending: true })
    .limit(RANK_SCAN_CAP);

  const rows = resultRows ?? [];
  let rank: number | null = null;
  let score: number | null = null;
  let total = 0;

  for (const r of rows) {
    const u = (r as any).users as { role?: string; grade?: string } | null;
    if (!u || u.role === 'admin') continue;
    // امتحان عام (all) يشمل كل الطلاب؛ وامتحان المرحلة يقتصر على طلابها
    if (scoped && u.grade !== safeGrade) continue;
    total++;
    if (Number((r as any).user_id) === userId) {
      rank = total;
      score = Number((r as any).best) || 0;
    }
  }

  // تجاوز السقف ⇒ لا نعرف الترتيب بدقة، نُخفيه بدل عرض رقم خاطئ
  const capped = rows.length >= RANK_SCAN_CAP && rank === null;

  return {
    examId,
    examTitle: String(exam.title ?? ''),
    examTitleEn: String(exam.title_en ?? ''),
    score: capped ? null : score,
    rank: capped ? null : rank,
    total: capped ? 0 : total,
    taken: !capped && rank !== null,
  };
}

/* =================== ملفات الكود =================== */

export interface CodeFile {
  id: number;
  userId: number;
  name: string;
  language: string;
  code: string;
  versions: { at: number; code: string }[];
  createdAt: number;
  updatedAt: number;
}

const MAX_VERSIONS = 20;
const MAX_HISTORY = 20;

function codeFromRow(r: any): CodeFile {
  return {
    id: r.id,
    userId: r.user_id,
    name: r.name ?? 'ملف جديد',
    language: r.language ?? 'javascript',
    code: r.code ?? '',
    versions: Array.isArray(r.versions) ? r.versions : [],
    createdAt: r.created_at ?? 0,
    updatedAt: r.updated_at ?? 0,
  };
}

function codeToRow(f: Partial<CodeFile>): Record<string, any> {
  const row: Record<string, any> = {};
  if (f.userId !== undefined) row.user_id = f.userId;
  if (f.name !== undefined) row.name = f.name;
  if (f.language !== undefined) row.language = f.language;
  if (f.code !== undefined) row.code = f.code;
  if (f.versions !== undefined) row.versions = f.versions;
  if (f.createdAt !== undefined) row.created_at = f.createdAt;
  if (f.updatedAt !== undefined) row.updated_at = f.updatedAt;
  return row;
}

export async function listCodeFilesByUser(userId: number): Promise<CodeFile[]> {
  const { data } = await sb
    .from('code_files')
    .select('id, user_id, name, language, created_at, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });
  return (data ?? []).map(codeFromRow);
}

/** نفس القائمة لكن مع الكود — تستخدمها المزامنة لتنزيل كل الملفات بطلب واحد. */
export async function listCodeFilesWithCodeByUser(userId: number): Promise<CodeFile[]> {
  const { data } = await sb
    .from('code_files')
    .select('id, user_id, name, language, code, created_at, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });
  return (data ?? []).map(codeFromRow);
}

export async function getCodeFileByUser(userId: number, id: number): Promise<CodeFile | null> {
  const { data } = await sb.from('code_files').select('*').eq('id', id).eq('user_id', userId).maybeSingle();
  return data ? codeFromRow(data) : null;
}

export async function createCodeFile(userId: number, input: { name: string; language: string; code: string }): Promise<CodeFile> {
  const at = now();
  const file: Omit<CodeFile, 'id'> = {
    userId,
    name: input.name,
    language: input.language,
    code: input.code,
    versions: [{ at, code: input.code }],
    createdAt: at,
    updatedAt: at,
  };

  const { data } = await sb.from('code_files').insert(codeToRow(file)).select().single();
  return codeFromRow(data);
}

export async function updateCodeFile(userId: number, id: number, code: string): Promise<CodeFile | null> {
  const file = await getCodeFileByUser(userId, id);
  if (!file) return null;
  if (code === file.code) return file;

  const at = now();
  const versions = [...(file.versions ?? []).slice(-(MAX_VERSIONS - 1)), { at, code }];
  const { data } = await sb
    .from('code_files')
    .update(codeToRow({ code, versions, updatedAt: at }))
    .eq('id', id)
    .select()
    .maybeSingle();
  return data ? codeFromRow(data) : null;
}

export async function patchCodeFile(userId: number, id: number, patch: { name?: string; language?: string }): Promise<CodeFile | null> {
  const file = await getCodeFileByUser(userId, id);
  if (!file) return null;
  const updated: CodeFile = {
    ...file,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.language !== undefined ? { language: patch.language } : {}),
  };
  if (updated.name === file.name && updated.language === file.language) return file;
  const { data } = await sb
    .from('code_files')
    .update(codeToRow({ name: updated.name, language: updated.language }))
    .eq('id', id)
    .select()
    .maybeSingle();
  return data ? codeFromRow(data) : null;
}

export async function deleteCodeFile(userId: number, id: number): Promise<void> {
  await sb.from('code_files').delete().eq('id', id).eq('user_id', userId);
}

/* =================== الإعدادات =================== */

const LEVELS_KEY = 'levels';
const SESSION_EPOCH_KEY = 'session_epoch';

const SESSION_EPOCH_CACHE_TTL = 60_000;
let sessionEpochCache: { at: number; value: number } | null = null;

/** إبطال كاش الـ epoch فوراً بعد تغييرها من لوحة الأدمن. */
export function invalidateSessionEpoch(): void {
  sessionEpochCache = null;
}

/**
 * اللحظة التي يُعتبر أي توكن صُدِر قبلها باطلاً (مسح كل جلسات تسجيل الدخول).
 * تُخزَّن مؤقتاً 60 ثانية لتخفيف استعلام لكل طلب مصادقة.
 */
export async function getSessionEpoch(): Promise<number> {
  if (sessionEpochCache && Date.now() - sessionEpochCache.at < SESSION_EPOCH_CACHE_TTL) {
    return sessionEpochCache.value;
  }
  try {
    const { data } = await sb.from('app_config').select('value').eq('key', SESSION_EPOCH_KEY).maybeSingle();
    const v = (data?.value as any) ?? 0;
    const value = typeof v === 'number' ? v : Number(v) || 0;
    sessionEpochCache = { at: Date.now(), value };
    return value;
  } catch (e) {
    console.error('[db] getSessionEpoch:', (e as Error).message);
    return 0;
  }
}

const LEVELS_CACHE_TTL = 60_000;
let levelsCache: { at: number; tiers: LevelTier[] } | null = null;

export async function getLevels(): Promise<{ tiers: LevelTier[] }> {
  if (levelsCache && Date.now() - levelsCache.at < LEVELS_CACHE_TTL) {
    return { tiers: levelsCache.tiers };
  }
  const { data } = await sb.from('app_config').select('value').eq('key', LEVELS_KEY).maybeSingle();
  const tiers = (data?.value as any)?.tiers;
  const clean = Array.isArray(tiers) && tiers.length ? tiers : DEFAULT_LEVELS;
  levelsCache = { at: Date.now(), tiers: clean };
  return { tiers: clean };
}

export async function setLevels(tiers: LevelTier[]): Promise<{ tiers: LevelTier[] }> {
  const clean = tiers
    .map((t) => ({
      min: Number(t.min) || 0,
      key: String(t.key || 'level'),
      name: String(t.name || ''),
      nameEn: String(t.nameEn || ''),
    }))
    .sort((a, b) => a.min - b.min);
  await sb.from('app_config').upsert({ key: LEVELS_KEY, value: { tiers: clean } }, { onConflict: 'key' });
  levelsCache = null;
  return { tiers: clean };
}

/* =================== سلايدر صفحة الأوائل (app_config) =================== */

const TOP_SLIDER_KEY = 'top_slider';
const TOP_SLIDER_CACHE_TTL = 60_000;
const TOP_SLIDER_MAX = 20;
const TOP_SLIDER_MAX_TITLE = 120;
const TOP_SLIDER_MAX_SUBTITLE = 200;

export interface SliderSlide {
  id: string;
  image: string;
  titleAr: string;
  titleEn: string;
  subtitleAr: string;
  subtitleEn: string;
  link: string;
  order: number;
  active: boolean;
}

/** رابط آمن فقط: http(s) أو مسار داخلي نسبي. يمنع javascript:/data:. */
function safeUrl(value: unknown): string {
  const url = String(value ?? '').trim();
  if (!url) return '';
  if (url.startsWith('/') && !url.startsWith('//')) return url;
  if (/^https?:\/\//i.test(url)) return url;
  return '';
}

function cleanText(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max);
}

function normalizeSliderSlide(raw: any, index: number): SliderSlide | null {
  if (!raw || typeof raw !== 'object') return null;
  const image = safeUrl(raw.image);
  if (!image) return null;
  const id = cleanText(raw.id, 64) || `slide-${index + 1}`;
  return {
    id,
    image,
    titleAr: cleanText(raw.titleAr, TOP_SLIDER_MAX_TITLE),
    titleEn: cleanText(raw.titleEn, TOP_SLIDER_MAX_TITLE),
    subtitleAr: cleanText(raw.subtitleAr, TOP_SLIDER_MAX_SUBTITLE),
    subtitleEn: cleanText(raw.subtitleEn, TOP_SLIDER_MAX_SUBTITLE),
    link: safeUrl(raw.link),
    order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : index,
    active: raw.active !== false,
  };
}

let topSliderCache: { at: number; slides: SliderSlide[] } | null = null;

/** يقرأ كل شرائح السلايدر (نشطة ومعطّلة) — للأدمن. */
export async function getTopSlider(): Promise<SliderSlide[]> {
  if (topSliderCache && Date.now() - topSliderCache.at < TOP_SLIDER_CACHE_TTL) {
    return topSliderCache.slides;
  }
  const { data, error } = await sb.from('app_config').select('value').eq('key', TOP_SLIDER_KEY).maybeSingle();
  if (error) {
    // خطأ قراءة مؤقت: لا نخزّن [] في الكاش (كان يُخفي السلايدر حتى انتهاء المدة).
    console.error('[db] getTopSlider:', error.message);
    if (topSliderCache) return topSliderCache.slides;
    throw new Error(`[db] getTopSlider: ${error.message}`);
  }
  const raw = (data?.value as any)?.slides;
  const slides = Array.isArray(raw)
    ? raw
        .map((s: any, i: number) => normalizeSliderSlide(s, i))
        .filter((s: SliderSlide | null): s is SliderSlide => Boolean(s))
        .sort((a, b) => a.order - b.order)
    : [];
  topSliderCache = { at: Date.now(), slides };
  return slides;
}

/** يقرأ الشرائح النشطة فقط — للواجهة العامة. */
export async function getActiveTopSlider(): Promise<SliderSlide[]> {
  return (await getTopSlider()).filter((s) => s.active);
}

/** يحفظ شرائح السلايدر بعد تنظيفها وتقييدها. */
export async function setTopSlider(input: unknown): Promise<SliderSlide[]> {
  const raw = Array.isArray(input) ? input : [];
  const slides = raw
    .slice(0, TOP_SLIDER_MAX)
    .map((s: any, i: number) => normalizeSliderSlide(s, i))
    .filter((s: SliderSlide | null): s is SliderSlide => Boolean(s))
    .map((s, i) => ({ ...s, order: i }));
  const { error } = await sb.from('app_config').upsert({ key: TOP_SLIDER_KEY, value: { slides } }, { onConflict: 'key' });
  if (error) {
    // لا نُبطل الكاش ولا نُوهم الأدمن بالنجاح لو لم تُحفظ الشرائح فعلاً.
    console.error('[db] setTopSlider:', error.message);
    throw new Error(`[db] setTopSlider: ${error.message}`);
  }
  topSliderCache = null;
  return slides;
}

/* =================== إحصائيات الطالب =================== */
/**
 * المرجع الوحيد لحساب الإحصائيات.
 * الـ Frontend (client/src/lib/stats.ts) يطبق نفس المنطق في computeStats.
 * أي تغيير في المعادلة يجب تحديثه في المكانين لضمان تطابق النتائج.
 */

export interface StudentStats {
  examAvg: number;
  watchRatio: number;
  points: number;
  level: LevelTier;
  completedLessons: number;
  totalLessons: number;
  examsTaken: number;
  totalExams: number;
  /** إجمالي ثواني المشاهدة الفعلية (مقصوصة على مدة كل درس). */
  watchedSeconds: number;
  /** نقاط التقدّم التراكمية: كل 5 دقائق مشاهدة = نقطة (بلا سقف). */
  progressPoints: number;
  /** درجات الطالب المئوية في كل امتحاناته (سجل واحد لكل امتحان) — تُحسب من نفس تجميع النتائج في نسخة الـ batch. */
  examScores: { examId: number; at: number; score: number }[];
}

export async function computeStudentStats(userId: number): Promise<StudentStats> {
  const user = await findUserById(userId);
  const studentGrade = user?.grade;

  const [results, progresses, lessonIds, totalExams, { tiers }] = await Promise.all([
    listResultsByUser(userId),
    listProgressByUser(userId),
    listLessonIdsAndDurations(studentGrade),
    countExamsByGrade(studentGrade),
    getLevels(),
  ]);

  const scores = results.map((r) => Number(r.best ?? r.score ?? 0)).filter((s) => !Number.isNaN(s));
  const examAvg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;

  const watchByLesson = new Map(progresses.map((p) => [p.lessonId, Number(p.secondsWatched) || 0]));

  let totalDuration = 0;
  let totalWatched = 0;
  let completed = 0;
  for (const lesson of lessonIds) {
    totalDuration += lesson.duration;
    const w = Math.min(watchByLesson.get(lesson.id) ?? 0, lesson.duration);
    totalWatched += w;
    if (lesson.duration > 0 && w >= lesson.duration * 0.9) completed++;
  }

  const watchRatio = totalDuration > 0 ? totalWatched / totalDuration : 0;
  const points = Math.min(100, Math.max(0, Math.round(examAvg * 0.6 + watchRatio * 100 * 0.4)));
  const level = tierByPoints(points, tiers);

  return {
    examAvg: Math.round(examAvg),
    watchRatio,
    points,
    level,
    completedLessons: completed,
    totalLessons: lessonIds.length,
    examsTaken: scores.length,
    totalExams,
    watchedSeconds: totalWatched,
    progressPoints: progressPointsFromSeconds(totalWatched),
    examScores: results.map((r) => ({
      examId: r.examId,
      at: r.at ?? 0,
      score: Number(r.best ?? r.score ?? 0),
    })),
  };
}

/**
 * نسخة مجمّعة من computeStudentStats لعدة طلاب معاً (لوحة الأدمن):
 * تستبدل N×5 استعلامات متتابعة بـ ~5 استعلامات إجمالاً، بنفس النتائج تماماً.
 */
export async function computeStudentStatsBatch(userIds: number[]): Promise<Map<number, StudentStats>> {
  const ids = [...new Set(userIds.filter((x) => Number.isFinite(x) && x > 0))];
  const out = new Map<number, StudentStats>();
  if (ids.length === 0) return out;

  const [userRows, allExams, allLessons, progressRows, resultRows, { tiers }] = await Promise.all([
    sb.from('users').select('id,grade').in('id', ids),
    listExamStatsForBatch(),
    listLessonStatsForBatch(),
    sb.from('progress').select('user_id,lesson_id,seconds_watched').in('user_id', ids),
    // لا نجلب answers/history (JSONB كبير لكل صف) — الإحصاءات تحتاج الأرقام فقط.
    sb.from('exam_results').select('user_id,exam_id,best,score,at').in('user_id', ids),
    getLevels(),
  ]);

  // مجاميع تُحسب مرة واحدة لكل مرحلة بدلاً من التكرار على كل الدروس/الامتحانات لكل طالب
  const lessonById = new Map<number, Pick<Lesson, 'id' | 'grade' | 'duration'>>();
  let baseLessonCount = 0;
  let baseDuration = 0;
  let baseExams = 0;
  const gradeLessonCount = new Map<string, number>();
  const gradeDuration = new Map<string, number>();
  const gradeExams = new Map<string, number>();
  for (const g of Object.keys(GRADES)) {
    gradeLessonCount.set(g, 0);
    gradeDuration.set(g, 0);
    gradeExams.set(g, 0);
  }
  for (const l of allLessons) {
    lessonById.set(l.id, l);
    const d = Number(l.duration) || 0;
    if (!l.grade || l.grade === 'all') {
      baseLessonCount++;
      baseDuration += d;
    } else if (gradeLessonCount.has(l.grade)) {
      gradeLessonCount.set(l.grade, (gradeLessonCount.get(l.grade) ?? 0) + 1);
      gradeDuration.set(l.grade, (gradeDuration.get(l.grade) ?? 0) + d);
    }
  }
  for (const e of allExams) {
    if (!e.grade || e.grade === 'all') baseExams++;
    else if (gradeExams.has(e.grade)) gradeExams.set(e.grade, (gradeExams.get(e.grade) ?? 0) + 1);
  }

  const progressByUser = new Map<number, Progress[]>();
  for (const p of (progressRows.data ?? []).map(progressFromRow)) {
    const arr = progressByUser.get(p.userId) ?? [];
    arr.push(p);
    progressByUser.set(p.userId, arr);
  }

  const resultsByUser = new Map<number, ExamResult[]>();
  for (const r of (resultRows.data ?? []).map(resultFromRow)) {
    const arr = resultsByUser.get(r.userId) ?? [];
    arr.push(r);
    resultsByUser.set(r.userId, arr);
  }

  for (const u of userRows.data ?? []) {
    const id = Number(u.id);
    const studentGrade = String(u.grade ?? '');
    const scores = (resultsByUser.get(id) ?? []).map((r) => Number(r.best ?? r.score ?? 0)).filter((s) => !Number.isNaN(s));
    const examAvg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;

    const totalLessons = baseLessonCount + (gradeLessonCount.get(studentGrade) ?? 0);
    const totalDuration = baseDuration + (gradeDuration.get(studentGrade) ?? 0);
    const totalExams = baseExams + (gradeExams.get(studentGrade) ?? 0);

    let totalWatched = 0;
    let completed = 0;
    for (const p of progressByUser.get(id) ?? []) {
      const lesson = lessonById.get(p.lessonId);
      if (!lesson || !gradeAllowed(lesson.grade, studentGrade)) continue;
      const d = Number(lesson.duration) || 0;
      const w = Math.min(Number(p.secondsWatched) || 0, d);
      totalWatched += w;
      if (d > 0 && w >= d * 0.9) completed++;
    }

    const watchRatio = totalDuration > 0 ? totalWatched / totalDuration : 0;
    const points = Math.min(100, Math.max(0, Math.round(examAvg * 0.6 + watchRatio * 100 * 0.4)));

    out.set(id, {
      examAvg: Math.round(examAvg),
      watchRatio,
      points,
      level: tierByPoints(points, tiers),
      completedLessons: completed,
      totalLessons,
      examsTaken: scores.length,
      totalExams,
      watchedSeconds: totalWatched,
      progressPoints: progressPointsFromSeconds(totalWatched),
      examScores: (resultsByUser.get(id) ?? []).map((r) => ({
        examId: r.examId,
        at: r.at ?? 0,
        score: Number(r.best ?? r.score ?? 0),
      })),
    });
  }

  return out;
}

/* =================== تصحيح الامتحان =================== */

export interface SubmitOutcome {
  score: number;
  best: number;
  correct: number;
  total: number;
  passed: boolean;
  earnedPoints: number;
  maximumPoints: number;
  review: { id: number; text: string; textEn: string; options: { text: string; textEn: string }[]; given?: number; correctIndex: number; isCorrect: boolean; explanation: string; explanationEn: string }[];
}

/**
 * تصحيح أسئلة الاختيار من متعدد بنظام نقاط موحّد:
 * كل سؤال يساوي `points` (افتراضياً 1)، والنسبة = المكتسب / الأقصى.
 * بهذا يصبح وزن أسئلة MCQ متسقاً مع الأسئلة المقالية داخل الامتحان المختلط،
 * بدل أن يُحسب MCQ كنسبة 0–100 منفصلة عن نقاط المقالي.
 */
export function gradeMcqAnswers(
  questions: Question[],
  answers: Record<string, number>,
): Pick<SubmitOutcome, 'score' | 'correct' | 'total' | 'review' | 'earnedPoints' | 'maximumPoints'> {
  const mcqQuestions = questions.filter((q) => q.type === 'mcq' && q.correctIndex >= 0);
  let correct = 0;
  let earnedPoints = 0;
  let maximumPoints = 0;
  const review = mcqQuestions.map((q) => {
    const given = answers[String(q.id)];
    const isCorrect = given === q.correctIndex;
    const points = Number(q.points) > 0 ? Number(q.points) : 1;
    maximumPoints += points;
    if (isCorrect) {
      correct++;
      earnedPoints += points;
    }
    return {
      id: q.id,
      text: q.text,
      textEn: q.textEn,
      options: q.options,
      given,
      correctIndex: q.correctIndex,
      isCorrect,
      explanation: q.explanation,
      explanationEn: q.explanationEn,
    };
  });

  const score = maximumPoints > 0 ? Math.round((earnedPoints / maximumPoints) * 100) : 0;
  return {
    score,
    correct,
    total: mcqQuestions.length,
    review,
    earnedPoints,
    maximumPoints,
  };
}

export async function submitExam(
  userId: number,
  exam: Exam,
  answers: Record<string, number>,
  /** أسئلة جُلبت مسبقاً (من كاش الامتحان) — تمريرها يوفّر استعلاماً مكرراً. */
  preloadedQuestions?: Question[],
): Promise<SubmitOutcome> {
  const questions = preloadedQuestions ?? await listQuestionsByExam(exam.id);
  const graded = gradeMcqAnswers(questions, answers);
  const { score, correct, total, review, earnedPoints, maximumPoints } = graded;

  const existing = await getResult(userId, exam.id);
  const prev = existing ?? { userId, examId: exam.id, best: 0, score: 0, correct: 0, total: 0, attempts: 0, answers: {}, history: [], at: 0 };
  const best = Math.max(prev.best ?? 0, score);
  const result: ExamResult = {
    ...prev,
    userId,
    examId: exam.id,
    score,
    best,
    correct,
    total,
    answers,
    attempts: (prev.attempts ?? 0) + 1,
    history: [...(prev.history ?? []).slice(-19), { at: now(), score, correct, total }],
    at: now(),
    earnedPoints,
    maximumPoints,
  };
  await upsertResult(result);

  return {
    score,
    best,
    correct,
    total,
    // النجاح يُحسب على أفضل نتيجة (best) — نفس القاعدة المعروضة في قائمة الامتحانات،
    // حتى لا تقول القائمة "ناجح" وشاشة النتيجة "راسب" بعد إعادة محاولة أقل درجة.
    passed: best >= (exam.passingScore ?? 50),
    earnedPoints,
    maximumPoints,
    review,
  };
}

/* =================== إحصائيات الأدمن =================== */

export async function adminStats(): Promise<{
  students: number;
  admins: number;
  subscribed: number;
  courses: number;
  lessons: number;
  exams: number;
  notes: number;
  codeFiles: number;
}> {
  // RPC واحدة بدل 8 استعلامات count متوازية. لو الميجريشن 016 لم يُطبَّق
  // بعد (error) نرجع للنسخة القديمة حتى لا تتعطل لوحة الأدمن.
  const { data, error } = await sb.rpc('admin_dashboard_stats');
  if (!error) {
    const row = ((data ?? []) as any[])[0];
    if (row) {
      return {
        students: Number(row.students) || 0,
        admins: Number(row.admins) || 0,
        subscribed: Number(row.subscribed) || 0,
        courses: Number(row.courses) || 0,
        lessons: Number(row.lessons) || 0,
        exams: Number(row.exams) || 0,
        notes: Number(row.notes) || 0,
        codeFiles: Number(row.code_files) || 0,
      };
    }
  } else {
    console.error('[db] admin_dashboard_stats RPC:', error.message);
  }

  const [studentsCount, adminsCount, subscribedCount, coursesCount, lessonsCount, examsCount, notesCount, codeFilesCount] = await Promise.all([
    sb.from('users').select('id', { count: 'exact', head: true }).eq('role', 'student'),
    sb.from('users').select('id', { count: 'exact', head: true }).eq('role', 'admin'),
    sb.from('users').select('id', { count: 'exact', head: true }).eq('role', 'student').eq('subscription', true),
    sb.from('courses').select('id', { count: 'exact', head: true }),
    sb.from('lessons').select('id', { count: 'exact', head: true }),
    sb.from('exams').select('id', { count: 'exact', head: true }),
    sb.from('notes').select('id', { count: 'exact', head: true }),
    sb.from('code_files').select('id', { count: 'exact', head: true }),
  ]);
  return {
    students: studentsCount.count ?? 0,
    admins: adminsCount.count ?? 0,
    subscribed: subscribedCount.count ?? 0,
    courses: coursesCount.count ?? 0,
    lessons: lessonsCount.count ?? 0,
    exams: examsCount.count ?? 0,
    notes: notesCount.count ?? 0,
    codeFiles: codeFilesCount.count ?? 0,
  };
}

/* =================== النسخ الاحتياطي والتنظيف =================== */

export const BACKUP_TABLES = [
  'users',
  'courses',
  'lessons',
  'exams',
  'questions',
  'notes',
  'top_students',
  'progress',
  'exam_results',
  'code_files',
  'password_resets',
  'app_config',
] as const;

/** حجم صفحة القراءة — PostgREST يحدّ أي استعلام بـ 1000 صف افتراضياً. */
const BACKUP_PAGE_SIZE = 1000;

/**
 * قراءة كل صفوف جدول على صفحات.
 *
 * بدون التقسيم كان التصدير يقف عند 1000 صف بصمت (حد PostgREST)، فتخرج نسخة
 * احتياطية ناقصة تبدو سليمة — أخطر من الفشل الصريح.
 */
async function selectAllRows(table: string, columns: string): Promise<unknown[]> {
  const rows: unknown[] = [];
  for (let from = 0; ; from += BACKUP_PAGE_SIZE) {
    const { data, error } = await sb
      .from(table)
      .select(columns)
      .range(from, from + BACKUP_PAGE_SIZE - 1);
    if (error) throw new Error(`فشل تصدير جدول ${table}: ${error.message}`);
    const page = data ?? [];
    rows.push(...page);
    if (page.length < BACKUP_PAGE_SIZE) break;
  }
  return rows;
}

export async function exportAllToBackup(
  bucket: string,
): Promise<{ url: string; path: string; size: number; fileName: string }> {
  const { data: existing } = await sb.storage.getBucket(bucket);
  if (!existing) {
    const { error } = await sb.storage.createBucket(bucket, { public: false });
    if (error) throw new Error(`فشل إنشاء bucket النسخ الاحتياطي: ${error.message}`);
  }

  const snapshot: Record<string, any> = {
    exportedAt: new Date().toISOString(),
    tables: {} as Record<string, any>,
  };

  // جدول users يُصدَّر بأعمدة محددة: لا نُخرّج password_hash ولا أي سر إلى ملف.
  const USER_COLUMNS = 'id, full_name, username, phone, grade, role, subscription, blocked, created_at';

  for (const table of BACKUP_TABLES) {
    snapshot.tables[table] = await selectAllRows(table, table === 'users' ? USER_COLUMNS : '*');
  }

  const json = JSON.stringify(snapshot, null, 2);
  const bytes = new TextEncoder().encode(json);
  const fileName = `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  const { error } = await sb.storage
    .from(bucket)
    .upload(fileName, bytes, { contentType: 'application/json', upsert: false });
  if (error) throw new Error(`فشل رفع النسخة الاحتياطية: ${error.message}`);

  // الـ bucket خاص (public: false) — الرابط العام لا يعمل، فنوقّع رابطاً مؤقتاً.
  const { data: signed } = await sb.storage.from(bucket).createSignedUrl(fileName, 60 * 60 * 24 * 7);
  return {
    url: signed?.signedUrl ?? '',
    path: `${bucket}/${fileName}`,
    size: bytes.length,
    fileName,
  };
}

export async function cleanupData(): Promise<{ trimmedFiles: number; trimmedResults: number }> {
  let trimmedFiles = 0;
  let trimmedResults = 0;

  const files = await selectAllRows('code_files', 'id, versions');
  for (const f of files as { id: number; versions?: unknown }[]) {
    const versions = Array.isArray(f.versions) ? f.versions : [];
    if (versions.length <= MAX_VERSIONS) continue;
    const { error } = await sb
      .from('code_files')
      .update({ versions: versions.slice(-MAX_VERSIONS) })
      .eq('id', f.id);
    if (error) {
      console.error('[cleanup] trim code_files:', error.message);
      continue;
    }
    trimmedFiles += 1;
  }

  const results = await selectAllRows('exam_results', 'user_id, exam_id, history');
  for (const r of results as { user_id: number; exam_id: number; history?: unknown }[]) {
    const history = Array.isArray(r.history) ? r.history : [];
    if (history.length <= MAX_HISTORY) continue;
    const { error } = await sb
      .from('exam_results')
      .update({ history: history.slice(-MAX_HISTORY) })
      .eq('user_id', r.user_id)
      .eq('exam_id', r.exam_id);
    if (error) {
      console.error('[cleanup] trim exam_results:', error.message);
      continue;
    }
    trimmedResults += 1;
  }

  return { trimmedFiles, trimmedResults };
}
