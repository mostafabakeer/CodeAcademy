import { PDFDocument, rgb, StandardFonts, degrees } from 'pdf-lib';

export type PdfJobPhase = 'download' | 'watermark' | 'save';

/** تقدّم العملية الحالية — يُرسَل إلى الواجهة لعرض النسبة والسرعة. */
export interface PdfProgress {
  phase: PdfJobPhase;
  /** البايتات المنزّلة حتى الآن (في مرحلة التحميل). */
  loaded: number;
  /** الحجم الكلي إن أرسله السيرفر، وإلا 0. */
  total: number;
  /** نسبة التحميل 0-100، أو null لو الحجم غير معروف. */
  percent: number | null;
  /** سرعة التحميل بالبايت/ثانية (متوسط متحرّك). */
  bytesPerSecond: number;
  /** رقم الصفحة الحالية في مرحلة العلامة المائية. */
  page: number;
  /** إجمالي الصفحات في مرحلة العلامة المائية. */
  pages: number;
}

export interface PdfJobHooks {
  signal?: AbortSignal;
  onProgress?: (progress: PdfProgress) => void;
}

interface WatermarkOptions {
  studentName: string;
  studentPhone: string;
  grade: string;
  opacity?: number; // 0-1
  fontSize?: number;
  angle?: number; // degrees
}

const DEFAULT_OPACITY = 0.08;
const DEFAULT_FONT_SIZE = 36;
const DEFAULT_ANGLE = -45;

/**
 * خط Helvetica القياسي يقبل WinAnsi (لاتيني) فقط. الاسم العربي كان يجعل
 * توليد الملف يفشل بالكامل، فنُبقي الحروف القابلة للترميز ونتجاهل الباقي.
 * (الاسم/الهاتف يظهران أيضاً داخل الموقع، والعلامة المائية تبقى رادعة.)
 */
function toWinAnsiSafe(text: string): string {
  return text
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}

export function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError') ||
    (typeof error === 'object' && error !== null && (error as { name?: string }).name === 'AbortError')
  );
}

/** يسلّم الخيط الرئيسي للمتصفح حتى لا تتجمّد الصفحة أثناء معالجة PDF كبير. */
async function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler?.yield) {
    await scheduler.yield();
    return;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/**
 * يجمع تقدّم التحميل ويُرسله بحد أقصى كل ~100ms حتى لا نغرق React بتحديثات.
 * يحسب السرعة بمتوسط متحرّك (EMA) لتكون مستقرة وواضحة للمستخدم.
 */
function createReporter(hooks: PdfJobHooks) {
  const onProgress = hooks.onProgress;
  let total = 0;
  let loaded = 0;
  let speed = 0;
  let lastLoaded = 0;
  let lastTime = Date.now();
  let lastEmit = 0;

  const emit = (phase: PdfJobPhase, force: boolean, page = 0, pages = 0): void => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastEmit < 100) return;
    lastEmit = now;

    if (phase === 'download') {
      const dt = now - lastTime;
      if (dt >= 200) {
        const instant = Math.max(0, (loaded - lastLoaded) / (dt / 1000));
        speed = speed > 0 ? speed * 0.7 + instant * 0.3 : instant;
        lastTime = now;
        lastLoaded = loaded;
      }
    }

    onProgress({
      phase,
      loaded,
      total,
      percent: total > 0 ? Math.min(100, (loaded / total) * 100) : null,
      bytesPerSecond: phase === 'download' ? speed : 0,
      page,
      pages,
    });
  };

  return {
    start(nextTotal: number): void {
      total = Math.max(0, nextTotal);
      loaded = 0;
      lastLoaded = 0;
      lastTime = Date.now();
      lastEmit = 0;
      emit('download', true);
    },
    download(nextLoaded: number, nextTotal: number, force = false): void {
      loaded = nextLoaded;
      if (nextTotal > 0) total = nextTotal;
      emit('download', force);
    },
    save(): void {
      emit('save', true);
    },
  };
}

/**
 * ينزّل ملف PDF على هيئة chunks مع الإبلاغ عن التقدّم، بدل انتظار الملف كاملاً
 * بدون أي مؤشر. يعمل مع أي رابط يدعم CORS (روابط التخزين الحالية).
 */
async function fetchPdfBytes(
  url: string,
  hooks: PdfJobHooks,
  reporter: ReturnType<typeof createReporter>,
): Promise<Uint8Array> {
  const response = await fetch(url, { signal: hooks.signal });
  if (!response.ok) throw new Error(`PDF request failed: ${response.status}`);

  const contentLength = Number(response.headers.get('content-length')) || 0;
  reporter.start(contentLength);

  if (!response.body) {
    // متصفح قديم بلا streams: ننتظر الملف كاملاً ثم نبلّغ مرة واحدة.
    const buffer = await response.arrayBuffer();
    throwIfAborted(hooks.signal);
    reporter.download(buffer.byteLength, contentLength || buffer.byteLength, true);
    return new Uint8Array(buffer);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  for (;;) {
    throwIfAborted(hooks.signal);
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.length > 0) {
      chunks.push(value);
      loaded += value.length;
      reporter.download(loaded, contentLength);
    }
  }

  throwIfAborted(hooks.signal);
  reporter.download(loaded, contentLength || loaded, true);

  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/**
 * Adds a watermark to every page of a PDF with student info
 * Runs entirely client-side - no server load.
 */
export async function addWatermarkToPDF(
  pdfBytes: Uint8Array,
  options: WatermarkOptions,
  hooks: PdfJobHooks = {},
): Promise<Uint8Array> {
  const {
    studentName,
    studentPhone,
    grade,
    opacity = DEFAULT_OPACITY,
    fontSize = DEFAULT_FONT_SIZE,
    angle = DEFAULT_ANGLE,
  } = options;

  throwIfAborted(hooks.signal);

  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  throwIfAborted(hooks.signal);

  const pages = pdfDoc.getPages();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  throwIfAborted(hooks.signal);

  const watermarkText =
    [studentName, studentPhone, grade]
      .map(toWinAnsiSafe)
      .filter(Boolean)
      .join(' | ') || 'DR Code';
  const rotation = degrees(angle);
  const color = rgb(0.5, 0.5, 0.5);

  for (let index = 0; index < pages.length; index++) {
    throwIfAborted(hooks.signal);

    const page = pages[index];
    const { width, height } = page.getSize();
    const centerX = width / 2;
    const centerY = height / 2;

    // النص طويل ومائل بالفعل، فعدد محدود من التكرار يغطي الصفحة.
    // تقليل الرسمات يقلّل زمن المعالجة بوضوح على الملفات الكبيرة.
    const diagonal = Math.hypot(width, height);
    const spacing = fontSize * 8;
    const count = Math.min(2, Math.max(1, Math.ceil(diagonal / spacing)));
    const base = { size: fontSize, font, color, opacity, rotate: rotation };

    page.drawText(watermarkText, { ...base, x: centerX, y: centerY });

    for (let i = -count; i <= count; i++) {
      for (let j = -count; j <= count; j++) {
        if (i === 0 && j === 0) continue;

        const x = centerX + i * spacing * 1.5;
        const y = centerY + j * spacing * 1.5;

        if (
          x > -fontSize * 5 &&
          x < width + fontSize * 5 &&
          y > -fontSize * 5 &&
          y < height + fontSize * 5
        ) {
          page.drawText(watermarkText, { ...base, x, y });
        }
      }
    }

    hooks.onProgress?.({
      phase: 'watermark',
      loaded: 0,
      total: 0,
      percent: pages.length > 0 ? ((index + 1) / pages.length) * 100 : null,
      bytesPerSecond: 0,
      page: index + 1,
      pages: pages.length,
    });

    // نسلّم الخيط بعد كل صفحة حتى تبقى الواجهة مستجيبة وزر الإلغاء يعمل.
    await yieldToMain();
  }

  throwIfAborted(hooks.signal);
  return pdfDoc.save();
}

/**
 * ينزّل الملف ويضيف العلامة المائية ويرجّع blob جاهزاً للحفظ أو إعادة الاستخدام
 * (إعادة المحاولة بعد فشل الحفظ لا تعيد التحميل من الشبكة).
 */
export async function buildWatermarkedPDF(
  pdfUrl: string,
  options: WatermarkOptions,
  hooks: PdfJobHooks = {},
): Promise<Blob> {
  const reporter = createReporter(hooks);
  const pdfBytes = await fetchPdfBytes(pdfUrl, hooks, reporter);
  const watermarkedBytes = await addWatermarkToPDF(pdfBytes, options, hooks);
  reporter.save();
  return new Blob([watermarkedBytes as unknown as BlobPart], { type: 'application/pdf' });
}

/** يحفظ blob كملف على جهاز المستخدم. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // تأجيل الإبطال: بعض المتصفحات (Safari) تحتاج وقتاً لبدء التنزيل.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Downloads a PDF with watermark applied
 */
export async function downloadWatermarkedPDF(
  pdfUrl: string,
  fileName: string,
  options: WatermarkOptions,
  hooks: PdfJobHooks = {},
): Promise<void> {
  try {
    const blob = await buildWatermarkedPDF(pdfUrl, options, hooks);
    saveBlob(blob, fileName);
  } catch (error) {
    if (isAbortError(error)) throw error;
    console.error('Watermark download failed:', error);
    throw new Error('فشل تحميل الملف أو إضافة العلامة المائية');
  }
}

/**
 * Opens PDF in new tab with watermark (for viewing without download)
 */
export async function openWatermarkedPDF(
  pdfUrl: string,
  options: WatermarkOptions,
  hooks: PdfJobHooks = {},
): Promise<string> {
  const blob = await buildWatermarkedPDF(pdfUrl, options, hooks);
  return URL.createObjectURL(blob);
}
