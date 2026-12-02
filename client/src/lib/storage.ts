const PREFIX = 'codeacademy_';
const CACHE_ROOT = PREFIX + 'cache:';

export function getLocal(key: string): string | null {
  try {
    return localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

/**
 * يحذف مدخلات الكاش القابلة لإعادة الجلب فقط (`codeacademy_cache:*`).
 * لا يمس تقدّم المشاهدة ولا المسودات ولا أي بيانات يملكها المستخدم.
 */
function pruneCacheEntries(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && key.startsWith(CACHE_ROOT)) localStorage.removeItem(key);
    }
  } catch {
    /* ignore */
  }
}

/**
 * كتابة آمنة: عند امتلاء مساحة التخزين (QuotaExceededError) نُفرّغ الكاش
 * القابل لإعادة الجلب ونعيد المحاولة مرة واحدة. سابقاً كان الخطأ يُبتلع
 * بصمت فتفشل الكتابات الجديدة (منها تقدم المشاهدة) بلا أي أثر ظاهر.
 */
export function setLocal(key: string, value: string): void {
  const fullKey = PREFIX + key;
  try {
    localStorage.setItem(fullKey, value);
    return;
  } catch {
    /* قد تكون المساحة ممتلئة — نجرّب بعد تفريغ الكاش */
  }

  pruneCacheEntries();
  try {
    localStorage.setItem(fullKey, value);
  } catch {
    /* ما زالت ممتلئة: لا نخاطر بحذف بيانات المستخدم */
  }
}

export function removeLocal(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    /* ignore */
  }
}
