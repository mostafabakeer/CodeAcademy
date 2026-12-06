import { toast } from '../store/toastStore';

/**
 * جسر «أدمن اللعبة» — يفتح لوحة أدمن عالم دكتور كود (Worker اللعبة) مباشرة.
 *
 * الطريقة:
 *  1. نفتح نافذة فارغة **بشكل متزامن** داخل حدث النقر حتى لا يحجبها المتصفح.
 *  2. نطلب من Worker الموقع تذكرة موقّعة قصيرة العمر (90 ثانية) بعد التأكد أن
 *     المستخدم الحالي مشرف (role === 'admin').
 *  3. نحوّل النافذة إلى `/admin?t=<ticket>`؛ اللعبة تستبدل التذكرة بجلسة أدمن
 *     طويلة تحفظها في المتصفح، فلا نطلب كلمة سر بعد أول مرة.
 *
 * أي فشل (لا صلاحية / اللعبة غير مهيأة / الشبكة) يغلق النافذة ويعرض تنبيهاً
 * مفهوماً بدل صفحة بيضاء.
 */

interface TicketResponse {
  ok?: boolean;
  url?: string;
  error?: string;
}

/** رسائل جاهزة بالعربية — الصفحة تعرضها كما هي. */
const ERROR_MESSAGES: Record<string, string> = {
  unauthorized: 'جلستك انتهت. سجّل الدخول من جديد ثم أعد المحاولة.',
  forbidden: 'هذا الزر للمشرفين فقط.',
  game_not_configured: 'لوحة اللعبة غير مهيأة على الخادم بعد.',
};

function messageFor(status: number, error?: string): string {
  if (error && ERROR_MESSAGES[error]) return ERROR_MESSAGES[error];
  if (status === 401) return ERROR_MESSAGES.unauthorized;
  if (status === 403) return ERROR_MESSAGES.forbidden;
  if (status === 503) return ERROR_MESSAGES.game_not_configured;
  return 'تعذّر فتح لوحة اللعبة. حاول مرة أخرى.';
}

/**
 * يفتح لوحة أدمن اللعبة. يجب استدعاؤه **مباشرة داخل onClick** (وليس بعد await)
 * حتى يُسمح بفتح النافذة الجديدة.
 *
 * @returns `true` لو بدأ التحويل بنجاح.
 */
export async function openGameAdmin(): Promise<boolean> {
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
    const res = await fetch('/api/game/admin-ticket', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    });

    const data = (await res.json().catch(() => ({}))) as TicketResponse;

    if (!res.ok || !data.ok || !data.url) {
      toast.error(messageFor(res.status, data.error));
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
