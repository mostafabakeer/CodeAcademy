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

export class World {
  constructor() {
    this.w = WORLD.w;
    this.h = WORLD.h;
    this.zones = ZONES;
    this.walls = [];
    this.props = [];
    this.decor = [];
    this.interactives = [];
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
