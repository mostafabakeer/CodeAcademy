// بناء الخريطة والتصادم — بيانات فقط، والرسم في render.js
import {
  WORLD,
  ZONES,
  BOX_SPAWNS,
  BANK_POINT,
  SHOP_POINT,
  BOARD_POINT,
  SPAWN_POINT,
} from './config.js';
import { resolveCircleRect, pointInCircle, pointInRect, rand } from './utils.js';

const wall = (x, y, w, h, kind = 'wall', extra = {}) => ({ x, y, w, h, kind, ...extra });

// ---------- إعدادات السور والبوابات ----------
// كل منطقة مسوّرة لها سور صلب (walls) وبوابتان مفتوحتان دائمًا.
// البوابة = فجوة في السور + علامة أرضية مرئية (prop نوع gate بلا تصادم).
export const PERIMETER = {
  thickness: 28, // سمك السور
  gateWidth: 110, // عرض فتحة الباب (قطر اللاعب 44)
  chunk: 84, // أقصى طول لقطعة السور المستقيمة
  block: 32, // جانب بلوك السور الدائري
};

// تعريف بوابات المناطق المسوّرة:
// - rect: side (north/south/east/west) + at (الإحداثي على الحافة)
// - circle: angle (راديان على محيط الدائرة)
// البراري (wilds) تبقى مفتوحة بلا سور.
const PERIMETER_DEFS = {
  library: {
    gates: [
      { id: 'library-east', side: 'east', at: 860 }, // الباب الشرقي (نحو الساحة)
      { id: 'library-south', side: 'south', at: 650 }, // الباب الجنوبي
    ],
  },
  factory: {
    gates: [
      { id: 'factory-west', side: 'west', at: 800 }, // الباب الغربي (نحو الساحة)
      { id: 'factory-south', side: 'south', at: 2950 }, // الباب الجنوبي
    ],
  },
  safe: {
    gates: [
      { id: 'safe-north', angle: -Math.PI / 2 }, // شمالًا نحو الحلبة
      { id: 'safe-south', angle: Math.PI / 2 }, // جنوبًا نحو البراري
    ],
  },
  arena: {
    gates: [
      { id: 'arena-south', angle: Math.PI / 2 }, // جنوبًا نحو الساحة
      { id: 'arena-west', angle: Math.PI }, // غربًا نحو المكتبة
    ],
  },
};

export class World {
  constructor() {
    this.w = WORLD.w;
    this.h = WORLD.h;
    this.zones = ZONES;
    this.walls = [];
    this.props = [];
    this.decor = [];
    this.interactives = [];
    this.gates = [];
    this.spawn = { ...SPAWN_POINT };
    this.build();
  }

  build() {
    const T = 80;
    // حدود العالم
    this.walls.push(wall(-T, -T, this.w + T * 2, T, 'bound'));
    this.walls.push(wall(-T, this.h, this.w + T * 2, T, 'bound'));
    this.walls.push(wall(-T, 0, T, this.h, 'bound'));
    this.walls.push(wall(this.w, 0, T, this.h, 'bound'));

    // ---------- الساحة الآمنة ----------
    this.addBuilding(1800, 1016, 150, 62, 'bank', 'البنك', '#22d3ee');
    this.addBuilding(1548, 1272, 118, 58, 'shop', 'المتجر', '#f59e0b');
    this.addBuilding(2052, 1272, 118, 58, 'board', 'الترتيب', '#a855f7');

    // نافورة في المنتصف
    this.props.push({ type: 'fountain', x: 1800, y: 1235, r: 56, color: '#22d3ee' });
    this.walls.push({ x: 1744, y: 1179, w: 112, h: 112, kind: 'prop' });

    // مقاعد
    this.addBench(1650, 1130);
    this.addBench(1950, 1130);
    this.addBench(1650, 1350);
    this.addBench(1950, 1350);

    this.interactives.push(
      { id: 'bank', kind: 'bank', x: BANK_POINT.x, y: BANK_POINT.y + 16, r: BANK_POINT.r, label: 'إيداع النقاط' },
      { id: 'shop', kind: 'shop', x: SHOP_POINT.x, y: SHOP_POINT.y, r: SHOP_POINT.r, label: 'متجر اللبس' },
      { id: 'board', kind: 'board', x: BOARD_POINT.x, y: BOARD_POINT.y, r: BOARD_POINT.r, label: 'ليدربورد' },
    );

    // دوائر أرضية مضيئة عند نقاط التفاعل
    for (const it of this.interactives) {
      this.props.push({
        type: 'pad',
        x: it.x,
        y: it.y,
        r: it.r,
        color: it.kind === 'bank' ? '#22d3ee' : it.kind === 'shop' ? '#f59e0b' : '#a855f7',
      });
    }

    // ---------- مكتبة المعرفة ----------
    // أرفف أفقية
    for (const y of [705, 1015]) {
      this.addShelf(250, y, 340, 44, '#a855f7');
      this.addShelf(700, y, 360, 44, '#a855f7');
    }
    this.addShelf(1140 - 60, 480, 44, 300, '#a855f7');
    this.props.push({ type: 'holo', x: 640, y: 780, text: '{}', color: '#a855f7' });
    this.props.push({ type: 'holo', x: 360, y: 790, text: '</>', color: '#a855f7' });
    this.props.push({ type: 'holo', x: 930, y: 780, text: '01', color: '#a855f7' });

    // ---------- مصنع التحديات ----------
    this.addMachine(2740, 720, 150, 90, '#f59e0b');
    this.addMachine(3120, 720, 150, 90, '#f59e0b');
    this.addMachine(2940, 1010, 190, 80, '#f59e0b');
    this.props.push({ type: 'gear', x: 2640, y: 830, r: 62, color: '#f59e0b' });
    this.props.push({ type: 'gear', x: 3300, y: 1010, r: 46, color: '#f59e0b' });
    this.props.push({ type: 'holo', x: 2900, y: 830, text: '⚠', color: '#f59e0b' });

    // ---------- البراري ----------
    this.addRock(1440, 1850, 110, 74, '#ef4444');
    this.addRock(1720, 1940, 90, 64, '#ef4444');
    this.addRock(2060, 1840, 130, 82, '#ef4444');
    this.addRock(2260, 2110, 100, 66, '#ef4444');
    this.addRock(1510, 2250, 90, 58, '#ef4444');
    this.props.push({ type: 'skull', x: 1850, y: 2210, color: '#ef4444' });
    this.props.push({ type: 'holo', x: 1260, y: 1640, text: 'PVP', color: '#ef4444' });
    this.props.push({ type: 'holo', x: 2320, y: 1640, text: '!', color: '#ef4444' });

    // ---------- الحلبة ----------
    this.props.push({ type: 'arenaCore', x: 1800, y: 480, r: 60, color: '#e11d31' });
    this.addPillar(1560, 330);
    this.addPillar(2040, 330);
    this.addPillar(1540, 640);
    this.addPillar(2060, 640);

    // زخارف أرضية: شظايا كود متحركة (مولّدة بثبات)
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 150; i++) {
      this.decor.push({
        x: rnd() * this.w,
        y: rnd() * this.h,
        s: 8 + rnd() * 16,
        a: 0.04 + rnd() * 0.12,
        text: ['</>', '{ }', '01', '10', '&&', '=>', '[]', ';', '#', 'λ'][Math.floor(rnd() * 10)],
        v: 0.2 + rnd() * 0.6,
      });
    }

    // أسوار المناطق المسوّرة وبواباتها
    this.buildPerimeters();
  }

  // ------------------------------------------------------------
  // السور والبوابات
  // ------------------------------------------------------------
  buildPerimeters() {
    for (const z of this.zones) {
      const def = PERIMETER_DEFS[z.id];
      if (!def) continue;
      if (z.shape === 'circle') this.addCirclePerimeter(z, def.gates);
      else this.addRectPerimeter(z, def.gates);
    }
  }

  addWallRect(x, y, w, h, zoneId, color) {
    this.walls.push(wall(x, y, w, h, 'perimeter', { zone: zoneId }));
    this.props.push({ type: 'wall', x, y, w, h, color, zone: zoneId });
  }

  /** جدار مستقيم (أفقي/عمودي) مقسّم لقطع صغيرة مع فتحات أبواب. */
  addWallRun(axis, line, start, end, gaps, zoneId, color) {
    const T = PERIMETER.thickness;
    const sorted = [...gaps].sort((a, b) => a.from - b.from);
    const spans = [];
    let cursor = start;
    for (const g of sorted) {
      const a = Math.min(Math.max(g.from, start), end);
      const b = Math.min(Math.max(g.to, start), end);
      if (b <= cursor) continue;
      if (a > cursor) spans.push([cursor, a]);
      cursor = Math.max(cursor, b);
    }
    if (cursor < end) spans.push([cursor, end]);
    for (const [s, e] of spans) {
      const len = e - s;
      if (len < 0.5) continue;
      const n = Math.max(1, Math.ceil(len / PERIMETER.chunk));
      const step = len / n;
      for (let i = 0; i < n; i++) {
        const a = s + i * step;
        const b = i === n - 1 ? e : s + (i + 1) * step;
        if (axis === 'h') this.addWallRect(a, line - T / 2, b - a, T, zoneId, color);
        else this.addWallRect(line - T / 2, a, T, b - a, zoneId, color);
      }
    }
  }

  addRectPerimeter(z, gateDefs) {
    const T = PERIMETER.thickness;
    const G = PERIMETER.gateWidth;
    const x0 = z.x;
    const y0 = z.y;
    const x1 = z.x + z.w;
    const y1 = z.y + z.h;
    const half = G / 2;
    const hGaps = [];
    const vGaps = [];
    const gates = [];
    for (const gd of gateDefs) {
      if (gd.side === 'north' || gd.side === 'south') {
        const line = gd.side === 'north' ? y0 : y1;
        hGaps.push({ side: gd.side, from: gd.at - half, to: gd.at + half });
        gates.push({
          id: gd.id,
          zoneId: z.id,
          color: z.color,
          x: gd.at,
          y: line,
          angle: 0,
          width: G,
          thickness: T,
          inward: { x: 0, y: gd.side === 'north' ? 1 : -1 },
        });
      } else {
        const line = gd.side === 'west' ? x0 : x1;
        vGaps.push({ side: gd.side, from: gd.at - half, to: gd.at + half });
        gates.push({
          id: gd.id,
          zoneId: z.id,
          color: z.color,
          x: line,
          y: gd.at,
          angle: Math.PI / 2,
          width: G,
          thickness: T,
          inward: { x: gd.side === 'west' ? 1 : -1, y: 0 },
        });
      }
    }
    // الجداران الأفقيان يمتدان فوق الزاويتين، والعموديان بينهما — تقاطع تام بلا فراغات.
    this.addWallRun('h', y0, x0 - T / 2, x1 + T / 2, hGaps.filter((g) => g.side === 'north'), z.id, z.color);
    this.addWallRun('h', y1, x0 - T / 2, x1 + T / 2, hGaps.filter((g) => g.side === 'south'), z.id, z.color);
    this.addWallRun('v', x0, y0 + T / 2, y1 - T / 2, vGaps.filter((g) => g.side === 'west'), z.id, z.color);
    this.addWallRun('v', x1, y0 + T / 2, y1 - T / 2, vGaps.filter((g) => g.side === 'east'), z.id, z.color);
    for (const g of gates) this.addGate(g);
  }

  addCirclePerimeter(z, gateDefs) {
    const T = PERIMETER.thickness;
    const G = PERIMETER.gateWidth;
    const S = PERIMETER.block;
    const r = z.r;
    const gates = gateDefs.map((gd) => {
      const theta = gd.angle;
      const nx = Math.cos(theta);
      const ny = Math.sin(theta);
      return {
        id: gd.id,
        zoneId: z.id,
        color: z.color,
        theta,
        x: z.x + nx * r,
        y: z.y + ny * r,
        angle: theta + Math.PI / 2, // اتجاه فتحة الباب (مماس الدائرة)
        width: G,
        thickness: T,
        inward: { x: -nx, y: -ny },
        // نصف زاوية الاستبعاد: يضمن ألا يضيّق البلوك المجاور فتحة الباب
        halfSkip: (G / 2 + S * 0.5) / r,
      };
    });

    // بلوكات مربعة متداخلة ومتساوية الزوايا حول المحيط (محوريّة لتوافق resolveCircleRect)
    const N = Math.max(24, Math.round((Math.PI * 2 * r) / (S * 0.75)));
    const step = (Math.PI * 2) / N;
    const kept = [];
    for (let i = 0; i < N; i++) {
      const th = -Math.PI / 2 + i * step;
      let inGate = false;
      for (const g of gates) {
        const d = Math.atan2(Math.sin(th - g.theta), Math.cos(th - g.theta));
        if (Math.abs(d) < g.halfSkip) {
          inGate = true;
          break;
        }
      }
      if (!inGate) kept.push(th);
    }
    for (const th of kept) {
      const bx = z.x + Math.cos(th) * r;
      const by = z.y + Math.sin(th) * r;
      this.addWallRect(bx - S / 2, by - S / 2, S, S, z.id, z.color);
    }

    // عرض بصري للبوابة يغطي الفتحة الفعلية بين أقرب بلوكين
    for (const g of gates) {
      let minD = Math.PI;
      for (const th of kept) {
        const d = Math.abs(Math.atan2(Math.sin(th - g.theta), Math.cos(th - g.theta)));
        if (d < minD) minD = d;
      }
      const chord = 2 * r * Math.sin(minD / 2);
      g.width = Math.min(G + 44, Math.max(G, 2 * chord - S));
      this.addGate(g);
    }
  }

  addGate(g) {
    const lySign =
      -Math.sin(g.angle) * g.inward.x + Math.cos(g.angle) * g.inward.y >= 0 ? 1 : -1;
    this.gates.push(g);
    this.props.push({
      type: 'gate',
      id: g.id,
      zoneId: g.zoneId,
      x: g.x,
      y: g.y,
      angle: g.angle,
      span: g.width,
      thickness: g.thickness,
      color: g.color,
      lySign,
    });
  }

  addBuilding(cx, cy, w, h, id, label, color) {
    this.walls.push({ x: cx - w / 2, y: cy - h / 2, w, h, kind: 'building' });
    this.props.push({ type: 'building', id, x: cx, y: cy, w, h, label, color });
  }

  addBench(cx, cy) {
    this.props.push({ type: 'bench', x: cx, y: cy, w: 70, h: 26 });
    this.walls.push({ x: cx - 35, y: cy - 13, w: 70, h: 26, kind: 'prop' });
  }

  addShelf(x, y, w, h, color) {
    this.walls.push({ x, y, w, h, kind: 'shelf' });
    this.props.push({ type: 'shelf', x, y, w, h, color });
  }

  addMachine(cx, cy, w, h, color) {
    this.walls.push({ x: cx - w / 2, y: cy - h / 2, w, h, kind: 'machine' });
    this.props.push({ type: 'machine', x: cx, y: cy, w, h, color });
  }

  addRock(cx, cy, w, h, color) {
    this.walls.push({ x: cx - w / 2, y: cy - h / 2, w, h, kind: 'rock' });
    this.props.push({ type: 'rock', x: cx, y: cy, w, h, color });
  }

  addPillar(cx, cy) {
    this.walls.push({ x: cx - 26, y: cy - 26, w: 52, h: 52, kind: 'pillar' });
    this.props.push({ type: 'pillar', x: cx, y: cy });
  }

  zoneAt(x, y) {
    for (const z of this.zones) {
      if (z.shape === 'circle') {
        if (pointInCircle(x, y, z.x, z.y, z.r)) return z;
      } else if (pointInRect(x, y, z.x, z.y, z.w, z.h)) {
        return z;
      }
    }
    return null;
  }

  isPvP(x, y) {
    // القتال مفتوح في كل مكان ما عدا الساحة الآمنة (safe zone).
    return !this.isSafe(x, y);
  }

  isSafe(x, y) {
    const z = this.zoneAt(x, y);
    return !!z && z.kind === 'safe';
  }

  nearestInteractive(x, y) {
    let best = null;
    let bestD = Infinity;
    for (const it of this.interactives) {
      const d = Math.hypot(it.x - x, it.y - y);
      if (d < it.r + 26 && d < bestD) {
        bestD = d;
        best = it;
      }
    }
    return best;
  }

  /** حركة مع تصادم على محورين منفصلين (انزلاق على الجدران). */
  move(x, y, r, dx, dy) {
    let nx = x + dx;
    let ny = y + dy;
    for (let pass = 0; pass < 2; pass++) {
      for (const w of this.walls) {
        const hit = resolveCircleRect(nx, ny, r, w);
        if (hit) {
          nx = hit.x;
          ny = hit.y;
        }
      }
    }
    nx = Math.max(r, Math.min(this.w - r, nx));
    ny = Math.max(r, Math.min(this.h - r, ny));
    return { x: nx, y: ny };
  }
}

export function createBoxes() {
  return BOX_SPAWNS.map((b, i) => ({
    id: `box_${i}`,
    x: b.x,
    y: b.y,
    zone: b.zone,
    difficulty: b.difficulty,
    active: true,
    respawnAt: 0,
    bob: rand(0, Math.PI * 2),
    openedBy: null,
  }));
}

export const ARENA_CENTER = { x: 1800, y: 480 };
