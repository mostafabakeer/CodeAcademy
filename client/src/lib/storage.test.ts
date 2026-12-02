/* =================== Unit Tests for storage.setLocal =================== */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocal, setLocal } from './storage';

function quotaError(): DOMException {
  return new DOMException('The quota has been exceeded.', 'QuotaExceededError');
}

// localStorage في بيئة الاختبار كائن عادي بمفاتيح قابلة للكتابة،
// فنستبدل setItem يدوياً بدل spyOn (spyOn على دالة mock يخلط عدّادات الاختبارات).
const originalSetItem = localStorage.setItem;

/** يستبدل setItem بنسخة تفشل أول `failures` محاولات ثم تكمل بشكل طبيعي. */
function failSetItemTimes(failures: number) {
  let calls = 0;
  const mock = vi.fn((key: string, value: string) => {
    calls++;
    if (calls <= failures) throw quotaError();
    originalSetItem(key, value);
  });
  localStorage.setItem = mock;
  return mock;
}

describe('storage.setLocal', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.setItem = originalSetItem;
    vi.restoreAllMocks();
  });

  it('writes a value under the codeacademy_ prefix', () => {
    setLocal('video:1', 'x');

    expect(localStorage.getItem('codeacademy_video:1')).toBe('x');
    expect(getLocal('video:1')).toBe('x');
  });

  it('prunes only cache entries and retries once when the quota is exceeded', () => {
    localStorage.setItem('codeacademy_cache:bootstrap', 'big-cache');
    localStorage.setItem('codeacademy_video:1', 'progress');
    localStorage.setItem('codeacademy_draft:1', 'draft');

    const mock = failSetItemTimes(1);
    setLocal('video:2', 'new-progress');

    // محاولة أولى فاشلة + محاولة ثانية بعد التفريغ
    expect(mock).toHaveBeenCalledTimes(2);
    // الكاش القابل لإعادة الجلب فقط هو ما مُسح
    expect(localStorage.getItem('codeacademy_cache:bootstrap')).toBeNull();
    expect(localStorage.getItem('codeacademy_video:1')).toBe('progress');
    expect(localStorage.getItem('codeacademy_draft:1')).toBe('draft');
    expect(getLocal('video:2')).toBe('new-progress');
  });

  it('does not throw or delete user data when the quota stays full', () => {
    localStorage.setItem('codeacademy_video:1', 'progress');
    localStorage.setItem('codeacademy_cache:exams', 'cache');

    const mock = failSetItemTimes(Number.POSITIVE_INFINITY);

    expect(() => setLocal('video:2', 'y')).not.toThrow();
    expect(mock).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem('codeacademy_video:1')).toBe('progress');
  });
});
