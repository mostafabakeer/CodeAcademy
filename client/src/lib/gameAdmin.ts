import { toast } from '../store/toastStore';

/**
 * جسور عالم دكتور كود (Worker اللعبة): «العب» للطالب + «أدمن اللعبة» للمشرف.
 *
 * الطريقة:
 *  1. نفتح نافذة فارغة **بشكل متزامن** داخل حدث النقر حتى لا يحجبها المتصفح.
 *  2. نطلب من Worker الموقع تذكرة موقّعة قصيرة العمر (90 ثانية):
 *     - `/api/game/play-ticket` لأي طالب مسجّل ⇒ تفتح اللعبة على `/?pt=<ticket>`
 *       واللعبة تستبدلها بجلسة لعب تلقائياً (بدون PIN).
 *     - `/api/game/admin-ticket` للمشرف فقط ⇒ تفتح `/admin?t=<ticket>`؛ اللعبة
 *       تستبدل التذكرة بجلسة أدمن طويلة تحفظها في المتصفح.
 *
 * أي فشل (لا صلاحية / اللعبة غير مهيأة / الشبكة) يغلق النافذة ويعرض تنبيهاً
 * مفهوماً بدل صفحة بيضاء.
 */

interface TicketResponse {
  ok?: boolean;
  url?: string;
  error?: string;
}

interface OpenGameOptions {
  /** مسار التذكرة على Worker الموقع. */
  endpoint: '/api/game/admin-ticket' | '/api/game/play-ticket';
  /** الرسالة الافتراضية لأي خطأ غير معروف. */
  fallback: string;
  /** رسائل مخصصة لهذا المسار (تسبق الرسائل العامة). */
  messages?: Record<string, string>;
}

/** رسائل عامة مشتركة بين المسارين. */
const BASE_MESSAGES: Record<string, string> = {
  unauthorized: 'جلستك انتهت. سجّل الدخول من جديد ثم أعد المحاولة.',
  game_not_configured: 'اللعبة غير مهيأة على الخادم بعد.',
  game_unreachable: 'تعذّر الوصول لسيرفر اللعبة. حاول مرة أخرى بعد قليل.',
  blocked: 'حسابك موقوف — راجع إدارة الموقع.',
};

function messageFor(status: number, error: string | undefined, opts: OpenGameOptions): string {
  if (error && opts.messages?.[error]) return opts.messages[error];
  if (error && BASE_MESSAGES[error]) return BASE_MESSAGES[error];
  if (status === 401) return BASE_MESSAGES.unauthorized;
  if (status === 403) return BASE_MESSAGES.blocked;
  if (status === 503) return BASE_MESSAGES.game_not_configured;
  if (status === 502) return BASE_MESSAGES.game_unreachable;
  return opts.fallback;
}

/**
 * يفتح اللعبة بتذكرة. يجب استدعاؤه **مباشرة داخل onClick** (وليس بعد await)
 * حتى يُسمح بفتح النافذة الجديدة.
 *
 * @returns `true` لو بدأ التحويل بنجاح.
 */
async function openGameWithTicket(opts: OpenGameOptions): Promise<boolean> {
  // نافذة مؤقتة تُفتح الآن؛ نملؤها أو نغلقها بعد وصول التذكرة.
  // لا نستخدم noopener هنا لأنه يجعل المتصفح يعيد null فلا نتحكم بالنافذة،
  // بل نلغي المرجع يدوياً بعد الفتح (نفس الحماية الأمنية).
  let popup: Window | null = null;
  try {
    popup = window.open('', '_blank');
    if (popup) popup.opener = null;
  } catch {
    popup = null;
  }

  const closePopup = () => {
    try {
      popup?.close();
    } catch {
      /* ignore */
    }
  };

  try {
    const res = await fetch(opts.endpoint, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    });

    const data = (await res.json().catch(() => ({}))) as TicketResponse;

    if (!res.ok || !data.ok || !data.url) {
      toast.error(messageFor(res.status, data.error, opts));
      closePopup();
      return false;
    }

    const target = data.url;
    if (popup && !popup.closed) {
      // لا نمرّر noopener هنا حتى نستطيع التحكم بالنافذة المفتوحة مسبقاً.
      popup.location.replace(target);
      try {
        popup.focus();
      } catch {
        /* ignore */
      }
      return true;
    }

    // فشل فتح النافذة (حاجب منبثقات) ⇒ ننتقل في نفس التبويب.
    window.location.assign(target);
    return true;
  } catch {
    toast.error('تعذّر الاتصال بالخادم. تحقق من الشبكة وحاول مجدداً.');
    closePopup();
    return false;
  }
}

/**
 * يفتح لوحة أدمن اللعبة (للمشرف). يجب استدعاؤه **مباشرة داخل onClick**.
 *
 * @returns `true` لو بدأ التحويل بنجاح.
 */
export async function openGameAdmin(): Promise<boolean> {
  return openGameWithTicket({
    endpoint: '/api/game/admin-ticket',
    fallback: 'تعذّر فتح لوحة اللعبة. حاول مرة أخرى.',
    messages: {
      forbidden: 'هذا الزر للمشرفين فقط.',
      game_not_configured: 'لوحة اللعبة غير مهيأة على الخادم بعد.',
    },
  });
}

/**
 * يفتح «عالم دكتور كود» للطالب المسجّل مباشرة (بدون PIN) عبر تذكرة قصيرة العمر.
 * يجب استدعاؤه **مباشرة داخل onClick** (وليس بعد await) حتى يُسمح بفتح النافذة.
 *
 * @returns `true` لو بدأ التحويل بنجاح.
 */
export async function openGamePlay(): Promise<boolean> {
  return openGameWithTicket({
    endpoint: '/api/game/play-ticket',
    fallback: 'تعذّر فتح اللعبة. حاول مرة أخرى.',
  });
}
