import * as THREE from 'three';

export const PALETTE = {
  grass: 0x4e8c52,
  grassLight: 0x63a866,
  grassDark: 0x3b7045,
  sand: 0xd9c38f,
  sandDark: 0xc2aa76,
  rock: 0x6b6455,
  rockDark: 0x4c493f,
  water: 0x2a7c9b,
  neon: 0x22d3ee,
  danger: 0xe11d31,
  gold: 0xffd76e,
  wood: 0x7a5637,
  woodDark: 0x533a24,
  stone: 0x7c8494,
  asphalt: 0x3d4453,
  glass: 0x475d78,
};

// The island is intentionally much larger than the playable centre: the sea,
// beach and distant landmasses give the world depth without extra draw calls.
export const ISLAND_RADIUS = 55;
export const MAP_RADIUS = 66;

export const ZONES = {
  safe: { id: 'safe', name: 'الساحة الآمنة', color: 0x7dd3fc, x: 0, z: 0, r: 9 },
  python: { id: 'python', name: 'غابة بايثون', color: 0x4ade80, x: 0, z: -32, r: 13.5 },
  js: { id: 'js', name: 'مدينة جافاسكريبت', color: 0xfacc15, x: 32, z: 8, r: 16 },
  hardcore: { id: 'hardcore', name: 'ساحة النخبة', color: 0xf87171, x: -34, z: 14, r: 13.5 },
};

export function zoneAt(x, z) {
  if (Math.hypot(x - ZONES.safe.x, z - ZONES.safe.z) < ZONES.safe.r) return ZONES.safe;
  if (Math.hypot(x - ZONES.python.x, z - ZONES.python.z) < ZONES.python.r) return ZONES.python;
  if (Math.hypot(x - ZONES.js.x, z - ZONES.js.z) < ZONES.js.r) return ZONES.js;
  if (Math.hypot(x - ZONES.hardcore.x, z - ZONES.hardcore.z) < ZONES.hardcore.r)
    return ZONES.hardcore;
  return null;
}

function mat(color, opts = {}) {
  return new THREE.MeshLambertMaterial({ color, flatShading: true, ...opts });
}

function smoothMat(color, opts = {}) {
  return new THREE.MeshLambertMaterial({ color, ...opts });
}

function glow(color, opacity = 0.65) {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
  });
}

function box(w, h, d, color, opts) {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, opts));
}

function smoothBox(w, h, d, color, opts) {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), smoothMat(color, opts));
}

// deterministic random so the island looks the same on every device
function makeRng(seed = 7) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

// ---------------------------------------------------------------------------
// Island, beach, sea, distant land
// ---------------------------------------------------------------------------
export function buildIsland() {
  const group = new THREE.Group();

  // grassy top with per-vertex colour variation (cheap "texture")
  const topGeo = new THREE.CylinderGeometry(52, 52, 0.9, 9, 1);
  topGeo.rotateY(Math.PI / 9);
  const pos = topGeo.attributes.position;
  const colors = [];
  const c1 = new THREE.Color(PALETTE.grass);
  const c2 = new THREE.Color(PALETTE.grassDark);
  const c3 = new THREE.Color(0x6f8a4b);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const n = (Math.sin(x * 0.19 + z * 0.11) + Math.sin(x * 0.06 - z * 0.23)) * 0.5 + 0.5;
    const c = c1.clone().lerp(c2, n * 0.7);
    if (n > 0.82) c.lerp(c3, 0.35);
    colors.push(c.r, c.g, c.b);
  }
  topGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const top = new THREE.Mesh(
    topGeo,
    new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
  );
  top.position.y = -0.45;
  group.add(top);

  // sandy beach shelf around the grass
  const beach = new THREE.Mesh(new THREE.RingGeometry(51, 58.2, 72), mat(PALETTE.sand));
  beach.rotation.x = -Math.PI / 2;
  beach.position.y = 0.03;
  group.add(beach);

  const wetSand = new THREE.Mesh(
    new THREE.RingGeometry(57.2, 58.4, 72),
    mat(PALETTE.sandDark),
  );
  wetSand.rotation.x = -Math.PI / 2;
  wetSand.position.y = 0.035;
  group.add(wetSand);

  // rocky cliff down to the water
  const cliff = new THREE.Mesh(new THREE.CylinderGeometry(58.2, 50, 17, 9, 1), mat(PALETTE.rock));
  cliff.position.y = -8.5;
  group.add(cliff);

  const cliffBase = new THREE.Mesh(
    new THREE.CylinderGeometry(50.5, 46, 6, 9, 1),
    mat(PALETTE.rockDark),
  );
  cliffBase.position.y = -15.5;
  group.add(cliffBase);

  // ocean
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(1000, 1000, 1, 1), mat(PALETTE.water));
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -7.4;
  group.add(sea);

  // foam rings around the shore
  for (const [r, o] of [
    [66, 0.22],
    [72, 0.14],
    [80, 0.08],
  ]) {
    const foam = new THREE.Mesh(
      new THREE.RingGeometry(r, r + 0.55, 90),
      new THREE.MeshBasicMaterial({
        color: 0xe6f8ff,
        transparent: true,
        opacity: o,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    foam.rotation.x = -Math.PI / 2;
    foam.position.y = -7.36;
    group.add(foam);
  }

  // distant islands: fog turns them into soft silhouettes on the horizon
  const rng = makeRng(42);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + rng() * 0.5;
    const d = 190 + rng() * 150;
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(38 + rng() * 45, 52 + rng() * 45, 22 + rng() * 26, 7),
      mat(rng() > 0.4 ? 0x5d7d62 : 0x6d7a8c),
    );
    base.position.y = -8;
    g.add(base);
    const peak = new THREE.Mesh(
      new THREE.ConeGeometry(15 + rng() * 16, 24 + rng() * 34, 6),
      mat(0x546a70),
    );
    peak.position.set(rng() * 10 - 5, 16 + rng() * 8, rng() * 10 - 5);
    g.add(peak);
    g.position.set(Math.cos(a) * d, 0, Math.sin(a) * d);
    group.add(g);
  }

  return group;
}

function pathPlate(from, to, width = 4.4, color = 0xc0a878) {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const len = Math.hypot(dx, dz);
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(width, len), mat(color));
  plate.rotation.x = -Math.PI / 2;
  plate.rotation.z = -Math.atan2(dx, dz);
  plate.position.set((from.x + to.x) / 2, 0.02, (from.z + to.z) / 2);
  return plate;
}

/** Zone floors, paths and the safe plaza. */
export function buildZones() {
  const group = new THREE.Group();

  const plaza = new THREE.Mesh(new THREE.CylinderGeometry(10.2, 10.5, 0.3, 14), mat(0x596273));
  plaza.position.set(0, 0.07, 0);
  group.add(plaza);

  const inner = new THREE.Mesh(new THREE.CylinderGeometry(8.1, 8.2, 0.32, 14), mat(0x6b7488));
  inner.position.set(0, 0.09, 0);
  group.add(inner);

  const plazaRing = new THREE.Mesh(new THREE.RingGeometry(8.7, 9.5, 60), glow(0x7dd3fc, 0.4));
  plazaRing.rotation.x = -Math.PI / 2;
  plazaRing.position.y = 0.26;
  group.add(plazaRing);

  group.add(pathPlate({ x: 0, z: -9 }, { x: 0, z: -19.5 }, 4.6, 0xc2ad82));
  group.add(pathPlate({ x: 0, z: 0 }, { x: 16.2, z: 8 }, 4.6, 0x9aa0a8));
  group.add(pathPlate({ x: -6, z: 3 }, { x: -20.7, z: 14 }, 4.6, 0xb99274));

  for (const zone of Object.values(ZONES)) {
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(zone.r, 40),
      new THREE.MeshBasicMaterial({
        color: zone.color,
        transparent: true,
        opacity: 0.07,
        depthWrite: false,
      }),
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(zone.x, 0.045, zone.z);
    group.add(disc);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(zone.r - 0.5, zone.r, 80),
      new THREE.MeshBasicMaterial({
        color: zone.color,
        transparent: true,
        opacity: 0.5,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(zone.x, 0.05, zone.z);
    group.add(ring);
  }

  return group;
}

/* ------------------------------------------------------------------ */
/* Safe plaza props                                                    */
/* ------------------------------------------------------------------ */

function lantern(x, z, color = 0xffe6a3) {
  const g = new THREE.Group();
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 2.6, 5), mat(0x3a3f4a));
  post.position.y = 1.3;
  g.add(post);
  const lamp = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.24, 0),
    new THREE.MeshBasicMaterial({ color }),
  );
  lamp.position.y = 2.7;
  g.add(lamp);
  g.position.set(x, 0, z);
  return g;
}

function fountain() {
  const g = new THREE.Group();
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.8, 0.55, 16), mat(0x8a93a5));
  basin.position.y = 0.27;
  g.add(basin);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(2.55, 0.12, 6, 24), mat(0xaab3c4));
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.56;
  g.add(rim);
  const water = new THREE.Mesh(
    new THREE.CircleGeometry(2.35, 22),
    new THREE.MeshBasicMaterial({ color: 0x49c2dd, transparent: true, opacity: 0.85 }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0.5;
  g.add(water);
  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.4, 2.2, 10), mat(0x9aa3b4));
  pillar.position.y = 1.35;
  g.add(pillar);
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 0.35, 0.35, 12), mat(0xaab3c4));
  bowl.position.y = 2.45;
  g.add(bowl);
  const orb = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.42, 1),
    new THREE.MeshBasicMaterial({ color: 0x9be9ff }),
  );
  orb.position.y = 3.1;
  g.add(orb);
  g.userData.orb = orb;
  g.userData.water = water;
  return g;
}

function stall(color) {
  const g = new THREE.Group();
  for (const sx of [-1.5, 1.5]) {
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.08, 2.4, 5),
      mat(PALETTE.woodDark),
    );
    post.position.set(sx, 1.2, 0);
    g.add(post);
  }
  const table = box(3.4, 0.18, 1.4, PALETTE.wood);
  table.position.y = 0.95;
  g.add(table);
  const cloth = box(3.3, 0.06, 1.3, 0xf1e8d8);
  cloth.position.y = 1.05;
  g.add(cloth);
  const canopy = new THREE.Mesh(new THREE.ConeGeometry(2.4, 0.8, 4), mat(color));
  canopy.position.y = 2.75;
  canopy.rotation.y = Math.PI / 4;
  g.add(canopy);
  return g;
}

/* ------------------------------------------------------------------ */
/* Python forest                                                       */
/* ------------------------------------------------------------------ */

function hut() {
  const g = new THREE.Group();
  const wall = new THREE.Mesh(
    new THREE.CylinderGeometry(1.7, 1.9, 2.2, 8),
    mat(PALETTE.wood),
  );
  wall.position.y = 1.2;
  g.add(wall);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(2.55, 1.8, 8), mat(0x3c6e4a));
  roof.position.y = 3.05;
  g.add(roof);
  const door = box(0.75, 1.25, 0.14, PALETTE.woodDark);
  door.position.set(0, 0.72, 1.72);
  g.add(door);
  const windowGlow = box(0.42, 0.36, 0.1, 0xffd76e, { emissive: 0x7a5200 });
  windowGlow.position.set(0.95, 1.45, 1.5);
  windowGlow.rotation.y = 0.7;
  g.add(windowGlow);
  return g;
}

function totem(color) {
  const g = new THREE.Group();
  const base = box(0.72, 1.7, 0.72, PALETTE.woodDark);
  base.position.y = 0.85;
  g.add(base);
  const head = box(0.9, 0.45, 0.9, PALETTE.wood);
  head.position.y = 1.85;
  g.add(head);
  const rune = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.3, 0),
    new THREE.MeshBasicMaterial({ color }),
  );
  rune.position.y = 2.3;
  g.add(rune);
  g.userData.rune = rune;
  return g;
}

function bonfire() {
  const g = new THREE.Group();
  const coals = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.45, 0.28, 10), mat(0x3a2f28));
  coals.position.y = 0.14;
  g.add(coals);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const log = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.2, 1.9, 5),
      mat(PALETTE.woodDark),
    );
    log.position.set(Math.cos(a) * 0.45, 0.5, Math.sin(a) * 0.45);
    log.rotation.z = 0.75;
    log.rotation.y = a;
    g.add(log);
  }
  const flame = new THREE.Mesh(
    new THREE.ConeGeometry(0.62, 1.9, 6),
    new THREE.MeshBasicMaterial({ color: 0xff9a3d, transparent: true, opacity: 0.9 }),
  );
  flame.position.y = 1.3;
  g.add(flame);
  const core = new THREE.Mesh(
    new THREE.ConeGeometry(0.32, 1.1, 5),
    new THREE.MeshBasicMaterial({ color: 0xffe7a0 }),
  );
  core.position.y = 1.15;
  g.add(core);
  g.userData.flames = [flame, core];
  return g;
}

/* ------------------------------------------------------------------ */
/* JavaScript city                                                     */
/* ------------------------------------------------------------------ */

function building(w, d, h, color) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshLambertMaterial({ color: PALETTE.glass, flatShading: true }),
  );
  body.position.y = h / 2;
  g.add(body);

  // glass window bands on two faces (enough at gameplay distance)
  const rows = Math.max(2, Math.floor(h / 2.1));
  for (let r = 0; r < rows; r++) {
    for (const [axis, sign] of [
      ['z', 1],
      ['x', 1],
    ]) {
      const bw = axis === 'z' ? w * 0.82 : 0.1;
      const bd = axis === 'z' ? 0.1 : d * 0.82;
      const win = new THREE.Mesh(
        new THREE.BoxGeometry(bw, 0.5, bd),
        glow(color, 0.55),
      );
      win.position.set(
        axis === 'x' ? (sign * w) / 2 : 0,
        1.5 + r * 2.1,
        axis === 'z' ? (sign * d) / 2 : 0,
      );
      g.add(win);
    }
  }

  const cap = box(w + 0.35, 0.42, d + 0.35, 0x526074);
  cap.position.y = h + 0.2;
  g.add(cap);

  const sign = new THREE.Mesh(
    new THREE.BoxGeometry(w * 0.55, 0.5, 0.12),
    glow(color, 0.95),
  );
  sign.position.set(0, h - 1.2, d / 2 + 0.09);
  g.add(sign);

  return g;
}

function streetLamp(color = 0xffe6a3) {
  const g = new THREE.Group();
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 3.6, 6), mat(0x3a3f4a));
  post.position.y = 1.8;
  g.add(post);
  const arm = box(0.95, 0.1, 0.1, 0x3a3f4a);
  arm.position.set(0.42, 3.55, 0);
  g.add(arm);
  const lamp = box(0.45, 0.14, 0.28, 0xffe6a3, { emissive: 0x8a6a00 });
  lamp.position.set(0.82, 3.45, 0);
  g.add(lamp);
  return g;
}

function car(color) {
  const g = new THREE.Group();
  const body = box(3.1, 0.72, 1.45, color);
  body.position.y = 0.72;
  g.add(body);
  const cabin = box(1.7, 0.62, 1.3, 0x22262f);
  cabin.position.set(-0.15, 1.35, 0);
  g.add(cabin);
  for (const [x, z] of [
    [-1, 0.7],
    [-1, -0.7],
    [1, 0.7],
    [1, -0.7],
  ]) {
    const wheel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.38, 0.26, 10),
      mat(0x171a20),
    );
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(x, 0.38, z);
    g.add(wheel);
  }
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.18, 0.4), glow(0xfff0c0, 0.9));
  head.position.set(1.56, 0.72, 0.42);
  g.add(head);
  const head2 = head.clone();
  head2.position.z = -0.42;
  g.add(head2);
  return g;
}

/* ------------------------------------------------------------------ */
/* Elite arena                                                         */
/* ------------------------------------------------------------------ */

function colosseum() {
  const g = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(11.4, 11.6, 0.26, 16), mat(0xa98a5f));
  floor.position.y = 0.13;
  g.add(floor);
  const sand = new THREE.Mesh(new THREE.CircleGeometry(10.2, 24), mat(0xcdae7d));
  sand.rotation.x = -Math.PI / 2;
  sand.position.y = 0.27;
  g.add(sand);

  // cracked patches
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    const crack = new THREE.Mesh(
      new THREE.CircleGeometry(0.9 + (i % 3) * 0.35, 7),
      mat(0x9c7a55),
    );
    crack.rotation.x = -Math.PI / 2;
    crack.position.set(Math.cos(a) * (3 + i), 0.29, Math.sin(a) * (3 + i * 0.6));
    g.add(crack);
  }

  // broken ring of pillars and wall segments
  for (let i = 0; i < 26; i++) {
    if (i % 8 === 3) continue;
    const a = (i / 26) * Math.PI * 2;
    const h = 3.1 + ((i * 7) % 5) * 0.6;
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.52, h, 7),
      mat(i % 2 ? 0x9a9184 : 0x8b8377),
    );
    pillar.position.set(Math.cos(a) * 11.4, h / 2 + 0.2, Math.sin(a) * 11.4);
    g.add(pillar);
    if (i % 2 === 0) {
      const seg = box(2.5, 1.2, 0.55, 0x897f72);
      seg.position.set(Math.cos(a) * 11.4, h + 0.75, Math.sin(a) * 11.4);
      seg.rotation.y = -a;
      g.add(seg);
    }
  }

  // tall torches
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const x = Math.cos(a) * 7.6;
    const z = Math.sin(a) * 7.6;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 3.4, 6), mat(0x3b2f24));
    post.position.set(x, 1.7, z);
    g.add(post);
    const bowl = box(0.55, 0.22, 0.55, 0x2e2822);
    bowl.position.set(x, 3.45, z);
    g.add(bowl);
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.34, 1.0, 5),
      new THREE.MeshBasicMaterial({ color: 0xff8a3d }),
    );
    flame.position.set(x, 4.05, z);
    g.add(flame);
    g.userData.flames = g.userData.flames || [];
    g.userData.flames.push(flame);
  }

  return g;
}

/** Hand-built landmarks for the four zones. */
export function buildStructures() {
  const group = new THREE.Group();
  const beacons = [];
  const runes = [];
  const flames = [];
  const obstacles = [];

  // ---- safe plaza
  const f = fountain();
  f.position.set(0, 0, 0);
  group.add(f);
  group.userData.fountain = f;
  obstacles.push({ x: 0, z: 0, r: 2.9 });

  const stallColors = [0xe11d31, 0x22a06b, 0x2b6fd6, 0xd98a1f];
  stallColors.forEach((c, i) => {
    const a = (i / stallColors.length) * Math.PI * 2 + Math.PI / 4;
    const x = Math.cos(a) * 8.7;
    const z = Math.sin(a) * 8.7;
    const s = stall(c);
    s.position.set(x, 0, z);
    s.rotation.y = -a + Math.PI / 2;
    group.add(s);
    obstacles.push({ x, z, r: 1.7 });
  });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    group.add(lantern(Math.cos(a) * 9.6, Math.sin(a) * 9.6));
  }

  // ---- python forest village
  const village = { x: ZONES.python.x, z: ZONES.python.z };
  const bon = bonfire();
  bon.position.set(village.x, 0, village.z);
  group.add(bon);
  if (bon.userData.flames) flames.push(...bon.userData.flames);
  obstacles.push({ x: village.x, z: village.z, r: 2.0 });

  const hutAngles = [0.1, 0.85, 2.45, 3.15, 3.9, 5.5];
  for (const a of hutAngles) {
    const x = village.x + Math.cos(a) * 10.4;
    const z = village.z + Math.sin(a) * 10.4;
    const h = hut();
    h.position.set(x, 0, z);
    h.rotation.y = -a + Math.PI / 2;
    group.add(h);
    obstacles.push({ x, z, r: 2.2 });
  }
  for (const [dx, dz, c] of [
    [-11.2, -6.5, 0x4ade80],
    [11.4, -6.0, 0x22d3ee],
    [1.0, -13.4, 0xa78bfa],
  ]) {
    const t = totem(c);
    t.position.set(village.x + dx, 0, village.z + dz);
    group.add(t);
    if (t.userData.rune) runes.push(t.userData.rune);
    obstacles.push({ x: village.x + dx, z: village.z + dz, r: 0.9 });
  }
  // log fences framing the entrance
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.13, 0.16, 1.5, 5),
        mat(PALETTE.woodDark),
      );
      post.position.set(village.x + side * (5.2 + i * 1.6), 0.75, village.z + 7.6);
      group.add(post);
    }
    const rail = box(4.6, 0.14, 0.14, PALETTE.wood);
    rail.position.set(village.x + side * 6.8, 1.1, village.z + 7.6);
    group.add(rail);
  }
  // decorative bridge on the approach
  const bridge = box(4.6, 0.2, 6.4, PALETTE.wood);
  bridge.position.set(0, 0.36, -9.5);
  group.add(bridge);
  for (let i = -2; i <= 2; i++) {
    const plank = box(4.7, 0.07, 0.14, PALETTE.woodDark);
    plank.position.set(0, 0.48, -9.5 + i * 1.15);
    group.add(plank);
  }

  // ---- JavaScript city (bigger, denser)
  const city = { x: ZONES.js.x, z: ZONES.js.z };
  const cityPad = new THREE.Mesh(new THREE.CylinderGeometry(17.4, 17.8, 0.18, 26), mat(0x7b818c));
  cityPad.position.set(city.x, 0.06, city.z);
  group.add(cityPad);

  // cross roads
  const roadH = new THREE.Mesh(new THREE.PlaneGeometry(36, 5.4), mat(PALETTE.asphalt));
  roadH.rotation.x = -Math.PI / 2;
  roadH.position.set(city.x, 0.16, city.z);
  group.add(roadH);
  const roadV = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 36), mat(PALETTE.asphalt));
  roadV.rotation.x = -Math.PI / 2;
  roadV.position.set(city.x, 0.17, city.z);
  group.add(roadV);

  // sidewalk edges
  for (const s of [-1, 1]) {
    const walkH = new THREE.Mesh(new THREE.PlaneGeometry(36, 1.1), mat(0x9aa0a8));
    walkH.rotation.x = -Math.PI / 2;
    walkH.position.set(city.x, 0.165, city.z + s * 3.3);
    group.add(walkH);
    const walkV = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 36), mat(0x9aa0a8));
    walkV.rotation.x = -Math.PI / 2;
    walkV.position.set(city.x + s * 3.3, 0.168, city.z);
    group.add(walkV);
  }

  // lane markings
  for (let i = -7; i <= 7; i++) {
    if (!i) continue;
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.16), glow(0xf5e7b8, 0.75));
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(city.x + i * 2.4, 0.175, city.z);
    group.add(dash);
    const dash2 = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 1.4), glow(0xf5e7b8, 0.75));
    dash2.rotation.x = -Math.PI / 2;
    dash2.position.set(city.x, 0.176, city.z + i * 2.4);
    group.add(dash2);
  }

  // central obelisk landmark
  const obelisk = new THREE.Mesh(new THREE.BoxGeometry(1.5, 7.5, 1.5), mat(0x2c3346));
  obelisk.position.set(city.x, 4.4, city.z);
  group.add(obelisk);
  for (let i = 0; i < 3; i++) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.5 + i * 0.25, 0.09, 5, 20),
      glow(0x22d3ee, 0.85),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(city.x, 3 + i * 1.6, city.z);
    group.add(ring);
  }
  const holo = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.85, 1),
    new THREE.MeshBasicMaterial({ color: 0x7df9ff, transparent: true, opacity: 0.85 }),
  );
  holo.position.set(city.x, 8.3, city.z);
  group.add(holo);
  group.userData.holo = holo;
  obstacles.push({ x: city.x, z: city.z, r: 1.6 });

  // building blocks around the cross roads
  const blocks = [
    [-9.5, -8.5, 6.2, 5.4, 15, 0x22d3ee],
    [-6.5, -14.5, 5.0, 4.6, 11, 0xfacc15],
    [-14.5, -4.0, 5.4, 6.6, 20, 0x60a5fa],
    [9.0, -9.0, 5.8, 5.0, 17, 0xf472b6],
    [13.0, -4.5, 4.6, 5.2, 10, 0x4ade80],
    [10.0, -14.0, 5.2, 4.8, 13, 0x22d3ee],
    [-10.5, 9.5, 5.6, 5.2, 12, 0xfacc15],
    [-13.5, 14.5, 4.6, 4.6, 8, 0x60a5fa],
    [9.5, 9.5, 5.4, 5.6, 19, 0xa78bfa],
    [14.0, 14.0, 4.8, 4.8, 9, 0x22d3ee],
    [14.6, 3.0, 4.2, 4.4, 7, 0xf472b6],
    [-5.0, 15.5, 5.8, 4.6, 14, 0x4ade80],
  ];
  for (const [dx, dz, w, d, h, c] of blocks) {
    const b = building(w, d, h, c);
    b.position.set(city.x + dx, 0.18, city.z + dz);
    group.add(b);
    obstacles.push({ x: city.x + dx, z: city.z + dz, r: Math.max(w, d) * 0.62 });
    const beacon = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.22, 0),
      new THREE.MeshBasicMaterial({ color: c }),
    );
    beacon.position.set(city.x + dx, h + 0.9, city.z + dz);
    group.add(beacon);
    beacons.push(beacon);
  }

  // street lamps along the roads
  for (const [dx, dz, rot] of [
    [-11, -3.9, 0],
    [-3.9, -11, Math.PI / 2],
    [11, -3.9, Math.PI],
    [3.9, -11, Math.PI / 2],
    [-11, 3.9, 0],
    [-3.9, 11, Math.PI / 2],
    [11, 3.9, Math.PI],
    [3.9, 11, Math.PI / 2],
  ]) {
    const lamp = streetLamp();
    lamp.position.set(city.x + dx, 0.18, city.z + dz);
    lamp.rotation.y = rot;
    group.add(lamp);
  }

  // two parked cars on the main road
  for (const [dx, dz, rot, c] of [
    [-7.5, -1.9, 0, 0xd94b4b],
    [8.5, 1.9, Math.PI, 0x3d7edb],
  ]) {
    const v = car(c);
    v.position.set(city.x + dx, 0.18, city.z + dz);
    v.rotation.y = rot;
    group.add(v);
    obstacles.push({ x: city.x + dx, z: city.z + dz, r: 1.9 });
  }

  // ---- hardcore: ruined colosseum
  const c = colosseum();
  c.position.set(ZONES.hardcore.x, 0, ZONES.hardcore.z);
  group.add(c);
  group.userData.colosseum = c;
  if (c.userData.flames) flames.push(...c.userData.flames);

  group.userData.beacons = beacons;
  group.userData.runes = runes;
  group.userData.flames = flames;
  group.userData.obstacles = obstacles;

  return group;
}

/* ------------------------------------------------------------------ */
/* Nature props - instanced so a big map stays cheap                   */
/* ------------------------------------------------------------------ */

export function buildProps(seed = 7) {
  const rng = makeRng(seed);
  const group = new THREE.Group();
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  const nearZone = (x, z, pad) => {
    for (const zone of Object.values(ZONES)) {
      if (Math.hypot(x - zone.x, z - zone.z) < zone.r + pad) return true;
    }
    return Math.hypot(x, z) < 11.5;
  };

  const pines = [];
  const broad = [];
  const rocks = [];
  const palms = [];

  for (let i = 0; i < 420; i++) {
    const a = rng() * Math.PI * 2;
    const r = 13 + Math.sqrt(rng()) * 38;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (nearZone(x, z, 1.5)) continue;
    const roll = rng();
    const s = 0.8 + rng() * 0.85;
    if (roll > 0.9) rocks.push({ x, z, s: 0.5 + rng() * 1.2, ry: rng() * 6.28 });
    else if (roll > 0.76) broad.push({ x, z, s, ry: rng() * 6.28 });
    else pines.push({ x, z, s, ry: rng() * 6.28 });
  }

  for (let i = 0; i < 34; i++) {
    const a = rng() * Math.PI * 2;
    const r = 40 + rng() * 9;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (nearZone(x, z, 0.5)) continue;
    palms.push({ x, z, s: 0.9 + rng() * 0.45, ry: rng() * 6.28 });
  }

  const place = (mesh, arr, fn) => {
    if (!arr.length) return;
    arr.forEach((item, i) => {
      fn(item, dummy, i);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (mesh.instanceColor) {
        const c = item.tint || 0xffffff;
        mesh.setColorAt(i, color.setHex(c));
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
  };

  // --- pines: trunk + 3 foliage layers
  if (pines.length) {
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.26, 1.7, 5);
    const trunk = new THREE.InstancedMesh(trunkGeo, mat(PALETTE.wood), pines.length);
    place(trunk, pines, (p, d) => {
      d.position.set(p.x, 0.85 * p.s, p.z);
      d.rotation.set(0, p.ry, 0);
      d.scale.setScalar(p.s);
    });

    const layers = [
      { y: 1.75, r: 1.35, h: 2.5, tint: 0x2f6b45 },
      { y: 3.0, r: 1.0, h: 2.1, tint: 0x3a7d4e },
      { y: 4.0, r: 0.66, h: 1.65, tint: 0x4b9159 },
    ];
    for (const L of layers) {
      const geo = new THREE.ConeGeometry(L.r, L.h, 7);
      const mesh = new THREE.InstancedMesh(
        geo,
        new THREE.MeshLambertMaterial({ flatShading: true }),
        pines.length,
      );
      pines.forEach((p, i) => {
        d.position.set(p.x, L.y * p.s, p.z);
        d.rotation.set(0, p.ry, 0);
        d.scale.setScalar(p.s);
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
        mesh.setColorAt(i, color.setHex(L.tint));
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      group.add(mesh);
    }
  }

  // --- broadleaf trees: trunk + 2 blobs
  if (broad.length) {
    const trunk = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.18, 0.3, 2.2, 5),
      mat(PALETTE.wood),
      broad.length,
    );
    place(trunk, broad, (p, d) => {
      d.position.set(p.x, 1.1 * p.s, p.z);
      d.rotation.set(0, p.ry, 0);
      d.scale.setScalar(p.s);
    });
    const blobGeo = new THREE.IcosahedronGeometry(1.5, 0);
    for (const B of [
      { y: 3.0, s: 1.25, tint: 0x3f8349 },
      { y: 3.9, s: 0.92, tint: 0x4f9955 },
    ]) {
      const mesh = new THREE.InstancedMesh(
        blobGeo,
        new THREE.MeshLambertMaterial({ flatShading: true }),
        broad.length,
      );
      broad.forEach((p, i) => {
        d.position.set(p.x, B.y * p.s, p.z);
        d.rotation.set(0, p.ry, 0);
        d.scale.set(B.s * p.s, B.s * p.s * 0.9, B.s * p.s);
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
        mesh.setColorAt(i, color.setHex(B.tint));
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      group.add(mesh);
    }
  }

  // --- rocks
  if (rocks.length) {
    const rockMesh = new THREE.InstancedMesh(
      new THREE.DodecahedronGeometry(1, 0),
      mat(PALETTE.rock),
      rocks.length,
    );
    rocks.forEach((p, i) => {
      d.position.set(p.x, p.s * 0.45, p.z);
      d.rotation.set(p.ry, p.ry * 1.7, p.ry * 0.5);
      d.scale.set(p.s, p.s * 0.75, p.s);
      d.updateMatrix();
      rockMesh.setMatrixAt(i, d.matrix);
    });
    rockMesh.instanceMatrix.needsUpdate = true;
    group.add(rockMesh);
  }

  // --- palms near the beach
  if (palms.length) {
    const trunk = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.13, 0.24, 4.2, 5),
      mat(0x8a6a45),
      palms.length,
    );
    palms.forEach((p, i) => {
      d.position.set(p.x, 2.1 * p.s, p.z);
      d.rotation.set(0, p.ry, (p.x > 0 ? 1 : -1) * 0.12);
      d.scale.setScalar(p.s);
      d.updateMatrix();
      trunk.setMatrixAt(i, d.matrix);
    });
    trunk.instanceMatrix.needsUpdate = true;
    group.add(trunk);

    const frondGeo = new THREE.ConeGeometry(0.3, 2.0, 4);
    const fronds = new THREE.InstancedMesh(
      frondGeo,
      new THREE.MeshLambertMaterial({ flatShading: true }),
      palms.length * 6,
    );
    let k = 0;
    palms.forEach((p) => {
      for (let j = 0; j < 6; j++) {
        d.position.set(p.x, 4.1 * p.s, p.z);
        d.rotation.set(0, p.ry + (j / 6) * Math.PI * 2, Math.PI / 2.6);
        d.scale.setScalar(p.s);
        d.updateMatrix();
        fronds.setMatrixAt(k, d.matrix);
        fronds.setColorAt(k, color.setHex(0x3f8a4f));
        k++;
      }
    });
    fronds.instanceMatrix.needsUpdate = true;
    fronds.instanceColor.needsUpdate = true;
    group.add(fronds);
  }

  // --- grass tufts
  const tuftCount = 700;
  const tufts = new THREE.InstancedMesh(
    new THREE.ConeGeometry(0.09, 0.32, 4),
    new THREE.MeshLambertMaterial({ flatShading: true }),
    tuftCount,
  );
  let placed = 0;
  for (let i = 0; i < tuftCount * 3 && placed < tuftCount; i++) {
    const a = rng() * Math.PI * 2;
    const r = 12 + Math.sqrt(rng()) * 41;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (nearZone(x, z, 1)) continue;
    d.position.set(x, 0.14, z);
    d.rotation.set(0, rng() * 6.28, (rng() - 0.5) * 0.3);
    d.scale.setScalar(0.7 + rng() * 0.8);
    d.updateMatrix();
    tufts.setMatrixAt(placed, d.matrix);
    tufts.setColorAt(placed, color.setHex(rng() > 0.5 ? 0x4c8a52 : 0x3f7a48));
    placed++;
  }
  tufts.count = placed;
  tufts.instanceMatrix.needsUpdate = true;
  tufts.instanceColor.needsUpdate = true;
  group.add(tufts);

  return group;
}

/** Glowing question chest. */
export function createChest(zoneColor) {
  const group = new THREE.Group();

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(1.0, 0.72, 1.0),
    new THREE.MeshLambertMaterial({ color: 0x4a5264, emissive: 0x111823, flatShading: true }),
  );
  body.position.y = 0.52;
  group.add(body);

  const lid = new THREE.Mesh(
    new THREE.BoxGeometry(1.06, 0.22, 1.06),
    new THREE.MeshLambertMaterial({ color: 0x5d6678, flatShading: true }),
  );
  lid.position.y = 0.98;
  group.add(lid);

  const band = new THREE.Mesh(
    new THREE.BoxGeometry(1.02, 0.1, 1.02),
    new THREE.MeshBasicMaterial({ color: 0xffd76e }),
  );
  band.position.y = 0.86;
  group.add(band);

  const glowMesh = new THREE.Mesh(
    new THREE.RingGeometry(0.7, 1.15, 28),
    new THREE.MeshBasicMaterial({
      color: zoneColor,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  glowMesh.rotation.x = -Math.PI / 2;
  glowMesh.position.y = 0.06;
  group.add(glowMesh);

  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.08, 3.6, 6, 1, true),
    new THREE.MeshBasicMaterial({
      color: zoneColor,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    }),
  );
  beam.position.y = 2.2;
  group.add(beam);

  group.userData.glow = glowMesh;
  return group;
}

/* ------------------------------------------------------------------ */
/* Character                                                           */
/* ------------------------------------------------------------------ */

function weaponMesh(weapon, color) {
  const g = new THREE.Group();
  const c = new THREE.Color(color || '#9be7ff').getHex();

  if (weapon === 'w_staff') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.7, 6), mat(0x6b4a30));
    shaft.position.y = 0.4;
    g.add(shaft);
    const orb = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.19, 1),
      new THREE.MeshBasicMaterial({ color: c }),
    );
    orb.position.y = 1.32;
    g.add(orb);
    g.userData.tip = orb;
  } else if (weapon === 'w_shield') {
    const shield = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.46, 0.12, 10),
      mat(c, { emissive: new THREE.Color(c).multiplyScalar(0.25) }),
    );
    shield.rotation.x = Math.PI / 2;
    shield.position.set(0.05, 1.0, 0);
    g.add(shield);
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(0.46, 0.06, 6, 18),
      new THREE.MeshBasicMaterial({ color: c }),
    );
    rim.position.set(0.05, 1.0, 0.02);
    g.add(rim);
  } else if (weapon === 'w_bomb') {
    const bomb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.26, 1), mat(0x2b2f39));
    bomb.position.y = 0.95;
    g.add(bomb);
    const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 5), mat(0x8a6a45));
    fuse.position.set(0.07, 1.25, 0);
    fuse.rotation.z = -0.5;
    g.add(fuse);
    const spark = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.08, 0),
      new THREE.MeshBasicMaterial({ color: 0xffa53d }),
    );
    spark.position.set(0.16, 1.4, 0);
    g.add(spark);
  } else if (weapon === 'w_spear') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.9, 5), mat(0x6b4a30));
    shaft.position.y = 0.5;
    g.add(shaft);
    const tip = new THREE.Mesh(
      new THREE.ConeGeometry(0.14, 0.5, 5),
      new THREE.MeshBasicMaterial({ color: c }),
    );
    tip.position.y = 1.62;
    g.add(tip);
    g.userData.tip = tip;
  } else if (weapon === 'w_blade') {
    const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.3, 5), mat(0x3b2f24));
    hilt.position.y = 0.12;
    g.add(hilt);
    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 1.25, 0.05),
      new THREE.MeshLambertMaterial({
        color: c,
        emissive: new THREE.Color(c).multiplyScalar(0.4),
      }),
    );
    blade.position.y = 0.9;
    g.add(blade);
  } else {
    const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.28, 5), mat(0x3b2f24));
    hilt.position.y = 0.12;
    g.add(hilt);
    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 1.1, 0.08),
      new THREE.MeshLambertMaterial({
        color: c,
        emissive: new THREE.Color(c).multiplyScalar(0.45),
      }),
    );
    blade.position.y = 0.82;
    g.add(blade);
  }

  g.position.set(-0.52, 0.95, 0.16);
  g.rotation.z = -0.18;
  return g;
}

/** Smooth low-poly avatar with pivoted limbs, backpack and weapon. */
export function createCharacter({
  skin = '#e8b98f',
  outfit = '#e11d31',
  hair = '#241a14',
  hat = null,
  weapon = 'w_saber',
  weaponColor = null,
} = {}) {
  const group = new THREE.Group();
  const skinMat = smoothMat(new THREE.Color(skin).getHex());
  const outfitMat = smoothMat(new THREE.Color(outfit).getHex());
  const outfitDark = smoothMat(new THREE.Color(outfit).multiplyScalar(0.62).getHex());
  const hairMat = smoothMat(new THREE.Color(hair).getHex());
  const pantsMat = smoothMat(0x2c3444);
  const shoeMat = smoothMat(0x1b1f27);

  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.62, 20),
    new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;
  group.add(shadow);

  const body = new THREE.Group();
  group.add(body);

  // legs
  const legL = new THREE.Group();
  legL.position.set(0.19, 0.92, 0);
  const legLMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.115, 0.52, 4, 8), pantsMat);
  legLMesh.position.y = -0.36;
  legL.add(legLMesh);
  const shoeL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.14, 0.36), shoeMat);
  shoeL.position.set(0, -0.76, 0.07);
  legL.add(shoeL);
  body.add(legL);

  const legR = legL.clone();
  legR.position.x = -0.19;
  body.add(legR);

  // hips + torso + backpack
  const hips = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.14, 4, 8), outfitDark);
  hips.position.y = 1.0;
  hips.scale.z = 0.8;
  body.add(hips);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 0.42, 4, 10), outfitMat);
  torso.position.y = 1.34;
  torso.scale.z = 0.82;
  body.add(torso);

  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.285, 0.285, 0.12, 12), smoothMat(0x2a2f38));
  belt.position.y = 1.08;
  belt.scale.z = 0.84;
  body.add(belt);

  const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.6, 0.26), smoothMat(0x394252));
  backpack.position.set(0, 1.42, -0.3);
  body.add(backpack);
  const strap = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.09, 0.3), smoothMat(0x242a34));
  strap.position.set(0, 1.62, -0.24);
  body.add(strap);

  // arms
  const armL = new THREE.Group();
  armL.position.set(0.36, 1.55, 0);
  const armLMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.42, 4, 8), outfitMat);
  armLMesh.position.y = -0.26;
  armL.add(armLMesh);
  const handL = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), skinMat);
  handL.position.y = -0.54;
  armL.add(handL);
  body.add(armL);

  const armR = armL.clone();
  armR.position.x = -0.36;
  body.add(armR);

  // head
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.16, 8), skinMat);
  neck.position.y = 1.66;
  body.add(neck);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.265, 16, 12), skinMat);
  head.position.y = 1.9;
  body.add(head);

  // eyes + brows (front is +Z)
  for (const sx of [0.1, -0.1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 6), smoothMat(0x151922));
    eye.position.set(sx, 1.93, 0.245);
    body.add(eye);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.025, 0.04), hairMat);
    brow.position.set(sx, 2.01, 0.245);
    body.add(brow);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), skinMat);
  nose.position.set(0, 1.87, 0.265);
  body.add(nose);

  // hair cap + fringe
  const hairCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.285, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2.1),
    hairMat,
  );
  hairCap.position.y = 1.96;
  body.add(hairCap);
  const fringe = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.09, 0.14), hairMat);
  fringe.position.set(0, 2.04, 0.2);
  body.add(fringe);

  if (hat === 'crown') {
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.28, 0.16, 6), mat(0xffd76e));
    crown.position.y = 2.19;
    body.add(crown);
  } else if (hat === 'hood') {
    const hood = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.5, 6), outfitMat);
    hood.position.y = 2.15;
    body.add(hood);
  } else if (hat === 'visor') {
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.12, 0.07),
      new THREE.MeshLambertMaterial({ color: 0x22d3ee, emissive: 0x0e7490 }),
    );
    visor.position.set(0, 1.97, 0.25);
    body.add(visor);
  }

  const weaponGroup = weaponMesh(weapon, weaponColor);
  body.add(weaponGroup);

  group.userData.limbs = { armL, armR, legL, legR, body, weapon: weaponGroup };
  group.userData.phase = Math.random() * Math.PI * 2;
  return group;
}

export function animateCharacter(group, t, speed, airborne = false) {
  const limbs = group.userData.limbs;
  if (!limbs) return;
  const phase = group.userData.phase || 0;
  const walk = Math.min(1, speed);
  const swing = Math.sin(t * 10 + phase) * 0.85 * walk;

  limbs.legL.rotation.x = swing;
  limbs.legR.rotation.x = -swing;
  limbs.armL.rotation.x = -swing * 0.9;
  limbs.armR.rotation.x = swing * 0.9;

  // run bounce + lean
  limbs.body.position.y = Math.abs(Math.sin(t * 10 + phase)) * 0.05 * walk;
  limbs.body.rotation.x = walk * 0.1;
  limbs.body.rotation.z = walk ? Math.sin(t * 5 + phase) * 0.035 : 0;

  if (airborne) {
    limbs.legL.rotation.x = -0.7;
    limbs.legR.rotation.x = -0.35;
    limbs.armL.rotation.x = -0.8;
    limbs.armR.rotation.x = -0.8;
  }

  const tip = limbs.weapon?.userData?.tip;
  if (tip) tip.scale.setScalar(1 + Math.sin(t * 3 + phase) * 0.08);
}

/* ------------------------------------------------------------------ */
/* Sky: daylight gradient, sun disc and cloud sprites                  */
/* ------------------------------------------------------------------ */

function cloudTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const g = canvas.getContext('2d');
  for (let i = 0; i < 22; i++) {
    const x = 40 + Math.random() * 176;
    const y = 56 + Math.random() * 30;
    const r = 18 + Math.random() * 28;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, 'rgba(255,255,255,0.85)');
    grd.addColorStop(0.6, 'rgba(255,255,255,0.35)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeSky() {
  const group = new THREE.Group();

  const geo = new THREE.SphereGeometry(700, 32, 20);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color(0x2b6cb0) },
      mid: { value: new THREE.Color(0x8fc4e8) },
      bottom: { value: new THREE.Color(0xd8e8f2) },
      sun: { value: new THREE.Color(0xfff3d0) },
    },
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `varying vec3 vP; uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; uniform vec3 sun;
      void main(){
        vec3 d = normalize(vP);
        float h = d.y * 0.5 + 0.5;
        vec3 col = mix(bottom, mid, smoothstep(0.42, 0.58, h));
        col = mix(col, top, smoothstep(0.56, 0.95, h));
        vec3 sunDir = normalize(vec3(0.5, 0.42, 0.38));
        float disc = smoothstep(0.9987, 0.9995, dot(d, sunDir));
        float halo = pow(max(0.0, dot(d, sunDir)), 16.0);
        col += sun * disc * 1.4 + sun * halo * 0.35;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  group.add(new THREE.Mesh(geo, material));

  const tex = cloudTexture();
  const rng = makeRng(19);
  for (let i = 0; i < 14; i++) {
    const a = rng() * Math.PI * 2;
    const r = 230 + rng() * 260;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        opacity: 0.45 + rng() * 0.25,
        depthWrite: false,
        fog: false,
      }),
    );
    sprite.position.set(Math.cos(a) * r, 70 + rng() * 110, Math.sin(a) * r);
    const s = 70 + rng() * 110;
    sprite.scale.set(s, s * 0.42, 1);
    group.add(sprite);
  }

  return group;
}
