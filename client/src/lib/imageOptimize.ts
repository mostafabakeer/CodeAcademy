/**
 * ضغط الصور على الجهاز قبل الرفع — لتقليل حجم التحميل وزمن فتح الصفحات.
 *
 * الفكرة: نرسم الصورة على canvas بأبعاد محدودة ثم نعيد ترميزها WebP بجودة
 * معقولة. هذا يقلّل الصور الكبيرة (عدة ميجابايت) إلى مئات الكيلوبايتات
 * بدون تغيير ملحوظ في الجودة، ويحدث كله في المتصفح قبل الرفع.
 *
 * - يتخطى GIF (متحرك) و SVG (نصي) لأنهما لا يُعاد ترميزهما جيداً.
 * - لو المتصفح لا يدعم canvas/WebP نرجع الملف الأصلي (بلا فشل).
 */

export interface ImageOptimizeOptions {
  /** أقصى عرض بالبكسل (افتراضي 1920). */
  maxWidth?: number;
  /** أقصى ارتفاع بالبكسل (افتراضي 1080). */
  maxHeight?: number;
  /** جودة WebP من 0 إلى 1 (افتراضي 0.82). */
  quality?: number;
  /** لا نضغط ملفات أصغر من هذا الحجم مسبقاً (بايت). افتراضي 300KB. */
  skipBelowBytes?: number;
}

const SKIP_TYPES = new Set(['image/gif', 'image/svg+xml']);
const DEFAULT_SKIP_BYTES = 300 * 1024;

async function blobFromCanvas(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** أي صورة إلى File مضغوط (WebP) بأبعاد محدودة. يرجع الملف الأصلي عند أي فشل. */
export async function optimizeImageFile(
  file: File,
  options: ImageOptimizeOptions = {},
): Promise<File> {
  const {
    maxWidth = 1920,
    maxHeight = 1080,
    quality = 0.82,
    skipBelowBytes = DEFAULT_SKIP_BYTES,
  } = options;

  if (!file.type.startsWith('image/') || SKIP_TYPES.has(file.type)) return file;
  if (typeof document === 'undefined' || typeof HTMLCanvasElement === 'undefined') return file;

  let width = 0;
  let height = 0;
  let source: CanvasImageSource | null = null;
  let release: () => void = () => {};

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        let bitmap: ImageBitmap;
        try {
          // احترام اتجاه EXIF لصور الموبايل حتى لا تظهر مقلوبة.
          bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        } catch {
          bitmap = await createImageBitmap(file);
        }
        source = bitmap;
        width = bitmap.width;
        height = bitmap.height;
        release = () => bitmap.close();
      } catch {
        // نكمل بطريقة <img> بالأسفل
      }
    }

    if (!source) {
      const url = URL.createObjectURL(file);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.decoding = 'async';
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('image decode failed'));
          el.src = url;
        });
        source = img;
        width = img.naturalWidth;
        height = img.naturalHeight;
        release = () => URL.revokeObjectURL(url);
      } catch {
        URL.revokeObjectURL(url);
        return file;
      }
    }

    if (!source || !width || !height) return file;

    const scale = Math.min(1, maxWidth / width, maxHeight / height);

    // صورة صغيرة أصلاً ولا تستحق إعادة الترميز.
    if (scale === 1 && file.size <= skipBelowBytes) return file;

    const outWidth = Math.max(1, Math.round(width * scale));
    const outHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outWidth;
    canvas.height = outHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, outWidth, outHeight);

    // WebP أولاً (أفضل حجم/جودة)، ثم JPEG كاحتياط للمتصفحات القديمة.
    let blob = await blobFromCanvas(canvas, 'image/webp', quality);
    if (!blob) blob = await blobFromCanvas(canvas, 'image/jpeg', quality);
    if (!blob) return file;

    // لا نستبدل الصورة لو الناتج أكبر (نادراً) وكانت الأبعاد لم تتغير.
    if (blob.size >= file.size && scale === 1) return file;

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
    const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
    return new File([blob], `${baseName}.${ext}`, {
      type: blob.type,
      lastModified: Date.now(),
    });
  } catch {
    return file;
  } finally {
    release();
  }
}

/** حجم مقروء للعرض في الواجهة (KB/MB). */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
