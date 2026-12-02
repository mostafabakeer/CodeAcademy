/* =================== Unit Tests for contentSync =================== */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock dependencies
vi.mock('../api/client', () => ({
  api: vi.fn(),
}));

vi.mock('../store/authStore', () => ({
  useAuthStore: {
    getState: () => ({ user: { id: 1 } }),
  },
}));

vi.mock('../store/toastStore', () => ({
  useToastStore: () => ({
    addToast: vi.fn(),
  }),
}));

import { api } from '../api/client';
import { detectStrategy, signalContentChange } from './contentSync';

describe('contentSync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset window mocks
    (window as any).VITE_CONTENT_SYNC = 'polling';
    (window as any).VITE_SUPABASE_ANON_KEY = undefined;
    (window as any).VITE_SUPABASE_URL = undefined;
  });

  it('should detect polling strategy by default', () => {
    expect(detectStrategy()).toBe('polling');
  });

  it('should detect realtime strategy when VITE_SUPABASE_ANON_KEY is present', () => {
    (window as any).VITE_SUPABASE_ANON_KEY = 'test-key';
    (window as any).VITE_SUPABASE_URL = 'https://test.supabase.co';

    expect(detectStrategy()).toBe('realtime');
  });

  it('should detect off strategy when VITE_CONTENT_SYNC=off', () => {
    (window as any).VITE_CONTENT_SYNC = 'off';

    expect(detectStrategy()).toBe('off');
  });

  it('should signal content change via BroadcastChannel', () => {
    const mockPostMessage = vi.fn();
    const originalBC = window.BroadcastChannel;

    // Mock BroadcastChannel
    class MockBroadcastChannel {
      name: string;
      onmessage: ((event: MessageEvent) => void) | null = null;
      onmessageerror: ((event: MessageEvent) => void) | null = null;

      constructor(name: string) {
        this.name = name;
      }

      postMessage(message: any): void {
        mockPostMessage(message);
      }

      close(): void {
        this.onmessage = null;
        this.onmessageerror = null;
      }
    }

    Object.defineProperty(window, 'BroadcastChannel', {
      value: MockBroadcastChannel,
      writable: true,
      configurable: true,
    });

    signalContentChange('exams');

    expect(mockPostMessage).toHaveBeenCalledWith({ entity: 'exams' });

    Object.defineProperty(window, 'BroadcastChannel', {
      value: originalBC,
      writable: true,
      configurable: true,
    });
  });

  it('should handle missing BroadcastChannel gracefully', () => {
    const originalBC = window.BroadcastChannel;
    Object.defineProperty(window, 'BroadcastChannel', {
      value: undefined,
      writable: true,
      configurable: true,
    });

    // Should not throw
    expect(() => signalContentChange('exams')).not.toThrow();

    Object.defineProperty(window, 'BroadcastChannel', {
      value: originalBC,
      writable: true,
      configurable: true,
    });
  });
});

/* ---------------- دورة الحياة: استطلاع/إشعار/إيقاف ---------------- */

describe('contentSync lifecycle', () => {
  let sync: typeof import('./contentSync');
  let apiMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.useFakeTimers();
    // نسخة جديدة من الوحدة لكل اختبار حتى تبدأ بـ lastVersion = null
    // (الوحدة تحتفظ بآخر نسخة عمداً بين دورات التشغيل في الإنتاج).
    vi.resetModules();
    (window as any).VITE_CONTENT_SYNC = 'polling';
    (window as any).VITE_SUPABASE_ANON_KEY = undefined;
    sync = await import('./contentSync');
    apiMock = (await import('../api/client')).api as unknown as ReturnType<typeof vi.fn>;
    apiMock.mockReset();
  });

  afterEach(() => {
    sync.stopContentSync();
    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      writable: true,
      configurable: true,
    });
    vi.useRealTimers();
  });

  it('does not notify on the first poll and notifies when the version changes', async () => {
    apiMock.mockResolvedValueOnce({ version: 1 }).mockResolvedValueOnce({ version: 2, entity: 'exams' });
    const seen: string[] = [];

    const unsubscribe = sync.subscribeContentSync((entity) => seen.push(entity));

    await vi.advanceTimersByTimeAsync(0);
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);

    // دورة الاستطلاع التالية (20 ثانية)
    await vi.advanceTimersByTimeAsync(20_000);
    expect(apiMock).toHaveBeenCalledTimes(2);
    expect(seen).toEqual(['exams']);

    unsubscribe();
  });

  it('keeps notifying other listeners when one of them throws', async () => {
    apiMock.mockResolvedValueOnce({ version: 1 }).mockResolvedValueOnce({ version: 2, entity: 'courses' });
    const good = vi.fn();

    const unsubscribeBad = sync.subscribeContentSync(() => {
      throw new Error('boom');
    });
    const unsubscribeGood = sync.subscribeContentSync(good);

    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(20_000);

    expect(good).toHaveBeenCalledWith('courses');

    unsubscribeBad();
    unsubscribeGood();
  });

  it('stops polling after the last subscriber unsubscribes', async () => {
    apiMock.mockResolvedValue({ version: 1 });
    const unsubscribe = sync.subscribeContentSync(() => {});

    await vi.advanceTimersByTimeAsync(0);
    expect(apiMock).toHaveBeenCalledTimes(1);

    unsubscribe();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(apiMock).toHaveBeenCalledTimes(1);
  });

  it('pauses polling while the tab is hidden and resumes when visible', async () => {
    Object.defineProperty(document, 'visibilityState', {
      value: 'hidden',
      writable: true,
      configurable: true,
    });
    apiMock.mockResolvedValue({ version: 1 });

    const unsubscribe = sync.subscribeContentSync(() => {});

    await vi.advanceTimersByTimeAsync(0);
    expect(apiMock).not.toHaveBeenCalled();

    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      writable: true,
      configurable: true,
    });
    document.dispatchEvent(new Event('visibilitychange'));

    await vi.advanceTimersByTimeAsync(0);
    expect(apiMock).toHaveBeenCalledTimes(1);

    unsubscribe();
  });

  it('notifies local listeners immediately on signalContentChange', async () => {
    apiMock.mockResolvedValue({ version: 1 });
    const listener = vi.fn();

    const unsubscribe = sync.subscribeContentSync(listener);
    sync.signalContentChange('notes');

    expect(listener).toHaveBeenCalledWith('notes');

    unsubscribe();
  });
});