# سجل الأصول والتراخيص — عالم دكتور كود

> كل أصل بصري/صوتي يدخل اللعبة يُسجَّل هنا: المصدر، الترخيص، ومن يملكه.
> أي أصل مجهول المصدر لا يُرفَع إلى git ولا يُنشَر.

آخر تحديث: 2026-12-16 (إصدار 0.9.0)

## 1) أصول المشروع (ملك المشروع)

| الأصل | المسار | المصدر | الترخيص |
| --- | --- | --- | --- |
| أطلس البطل (8 اتجاهات × idle/walk) | `spikes/assets/hero-atlas.png` + `.json` | مُصيَّر بـ Blender 4.5.10 LTS (Cycles CPU) عبر `spikes/tools/render_hero.py` ثم `assemble_atlas.py` | ملك المشروع — مُولَّد داخليًا، لا قيود طرف ثالث |
| إطارات البطل المفردة | `spikes/assets/frames/*.png` | نفس السكربت أعلاه | ملك المشروع |
| الرسم الإجرائي للشخصيات والعالم | `client/src/game/render.js` | كود المشروع (Canvas2D) | ملك المشروع |
| الأيقونات والواجهة | `client/index.html` + `style.css` | إيموجي النظام + CSS للمشروع | ملك المشروع |

> ملاحظة: أطلس البطل خاص بـ`game/spikes/` (تجربة المحرك) وليس مستخدمًا في `game/client` بعد. عند نقله للعبة يُحدَّث هذا السجل.

## 2) صور الشخصيات (Portraits) — بانتظار التسليم

| الأصل | المسار المتوقع | الحالة |
| --- | --- | --- |
| `nova.png` / `cipher.png` / `bolt.png` / `guard.png` / `hazza.png` / `lumen.png` | `client/public/portraits/` | **غير مُسلَّمة بعد** |

- المقاس والمواصفات: `client/public/portraits/README.md` (512×512 PNG، خلفية شفافة).
- حتى التسليم تعمل اللعبة ببورتريه إجرائي بديل (`drawPortrait`) بدون أي خطأ.
- **قبل الرفع:** يجب تسجيل مصدر كل صورة وترخيصها هنا (رسم يدوي / AI / مرخّصة). صور مجهولة المصدر = ممنوعة.

## 3) مكتبات وأطراف ثالثة

| المكتبة | الإصدار | الترخيص | مكانها |
| --- | --- | --- | --- |
| Vite | 6.4.6 | MIT | `client/package.json` (build فقط) |
| Phaser | 3.90.0 | MIT | `spikes/phaser/vendor/` — **غير مُرفَعة إلى git** (انظر `spikes/phaser/vendor/README.md`) |
| خط Cairo | Google Fonts | SIL Open Font License 1.1 | يُحمَّل من `fonts.googleapis.com` في `client/index.html` |
| Wrangler (Cloudflare) | — | MIT / Apache-2.0 | `worker/` (أدوات نشر) |
| Supabase JS | — | MIT | `worker/` |

## 4) قواعد

1. لا تُضِف صورة/صوتًا بدون سطر هنا (المصدر + الترخيص).
2. لا ترفع ملفًا أكبر من ~1MB إلى git؛ ضعه في CDN أو أضفه إلى `.gitignore` مع تعليمات تحميل.
3. أصول الإنتاج (Worker/Supabase A) لا تُلمَس من هذه النسخة.
