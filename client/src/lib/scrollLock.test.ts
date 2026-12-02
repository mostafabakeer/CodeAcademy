import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forceResetScrollLock, isScrollLocked, lockScroll } from './scrollLock';

/**
 * اختبار انحدار للمشكلة الأصلية: مودال مفتوح + شاشة رفع فوقه، ثم يُغلق
 * المودال أولاً. قبل الإصلاح كان الجسم يبقى `overflow: hidden` للأبد.
 */
describe('scrollLock', () => {
  beforeEach(() => {
    forceResetScrollLock();
    document.body.removeAttribute('style');
    document.documentElement.removeAttribute('style');
    document.body.removeAttribute('data-scroll-lock');
    window.scrollTo = vi.fn();
  });

  it('يبقي التمرير مقفولاً حتى يخرج آخر مالك', () => {
    const releaseModal = lockScroll();
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.getAttribute('data-scroll-lock')).toBe('true');

    const releaseOverlay = lockScroll();
    releaseModal(); // إغلاق المودال أولاً أثناء الرفع

    expect(document.body.style.overflow).toBe('hidden');
    expect(isScrollLocked()).toBe(true);

    releaseOverlay();

    expect(document.body.style.overflow).toBe('');
    expect(document.body.hasAttribute('data-scroll-lock')).toBe(false);
    expect(isScrollLocked()).toBe(false);
  });

  it('الإفراج أكثر من مرة لا يفكّ قفل مالك آخر', () => {
    const releaseA = lockScroll();
    const releaseB = lockScroll();

    releaseA();
    releaseA();
    releaseA();

    expect(document.body.style.overflow).toBe('hidden');
    expect(isScrollLocked()).toBe(true);

    releaseB();
    expect(document.body.style.overflow).toBe('');
  });

  it('forceReset يفكّ الأقفال اليتيمة ويستعيد الأنماط', () => {
    document.body.style.overflow = 'scroll';
    lockScroll();

    expect(document.body.style.overflow).toBe('hidden');

    forceResetScrollLock();

    expect(document.body.style.overflow).toBe('scroll');
    expect(document.body.hasAttribute('data-scroll-lock')).toBe(false);
    expect(isScrollLocked()).toBe(false);
  });
});
