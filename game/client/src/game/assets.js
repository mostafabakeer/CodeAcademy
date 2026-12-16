// ============================================================
// لودر صور البورتريه — يحمّل client/public/portraits/<kit>.png
// لو الملف غير موجود، اللعبة ترسم بورتريه بديلًا برمجيًا (بدون أخطاء).
// ============================================================
import { GAME_VERSION } from './config.js';

const VERSION = String(GAME_VERSION).split('-')[0];
const cache = new Map(); // kit -> { img, ok, failed }

export function portraitUrl(kit) {
  return `/portraits/${encodeURIComponent(kit)}.png?v=${VERSION}`;
}

/** يرجع <img> جاهزة للرسم، أو null لو لم تُحمَّل/غير موجودة. */
export function getPortrait(kit) {
  if (!kit) return null;
  let entry = cache.get(kit);
  if (!entry) {
    const img = new Image();
    entry = { img, ok: false, failed: false };
    img.decoding = 'async';
    img.onload = () => {
      entry.ok = img.naturalWidth > 0;
    };
    img.onerror = () => {
      entry.ok = false;
      entry.failed = true;
    };
    img.src = portraitUrl(kit);
    cache.set(kit, entry);
  }
  return entry.ok ? entry.img : null;
}

/** يحمّل بورتريهات مجموعة شخصيات مسبقًا (قبل فتح العالم). */
export function preloadPortraits(kits) {
  for (const kit of kits || []) getPortrait(kit);
}
