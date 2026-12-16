# Phaser 3 (vendor) — غير مُرفَع إلى git

نسخة الـSpike من Phaser لا تُحفظ في المستودع (حجمها ~1.2MB ولا معنى لأرشفتها).
ملف `phaser.min.js` مُستثنى في `.gitignore` الجذر.

## تحميلها لتشغيل نسخة المقارنة

```powershell
cd D:\CodeAcademy\game\spikes\phaser\vendor
Invoke-WebRequest -Uri "https://cdn.jsdelivr.net/npm/phaser@3.90.0/dist/phaser.min.js" -OutFile "phaser.min.js"
```

أو من npm:

```powershell
npm pack phaser@3.90.0
# فك الضغط ثم انسخ package/dist/phaser.min.js إلى هذا المجلد
```

## بعد التحميل

شغّل الـSpike من `game/spikes/`:

```powershell
python serve.py
# ثم افتح http://localhost:8000/phaser/
```

> بدون الملف تظهر نسخة Canvas فقط (`/canvas/`)، وهي النسخة المعتمدة في القرار.
> الترخيص: Phaser 3.90 — MIT (انظر `game/ASSETS-LICENSES.md`).
