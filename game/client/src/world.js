import * as THREE from 'three';

export const PALETTE = {
  grass: 0x3f7d4f,
  grassLight: 0x4f9a60,
  sand: 0xd9c08a,
  rock: 0x5b5f6b,
  water: 0x1b2a4a,
  neon: 0x22d3ee,
  danger: 0xe11d31,
  gold: 0xffd76e,
};

export const ZONES = {
  safe: { id: 'safe', name: 'الساحة الآمنة', color: 0x7dd3fc, x: 0, z: 0, r: 8 },
  python: { id: 'python', name: 'غابة بايثون', color: 0x4ade80, x: 0, z: -17, r: 11 },
  js: { id: 'js', name: 'مدينة جافاسكريبت', color: 0xfacc15, x: 17, z: 6, r: 11 },
  hardcore: { id: 'hardcore', name: 'ساحة النخبة', color: 0xf87171, x: -17, z: 7, r: 11 },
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

/** Floating low-poly island: top disc + rocky underside. */
export function buildIsland() {
  const group = new THREE.Group();

  const topGeo = new THREE.CylinderGeometry(34, 31, 1.6, 7, 1);
  topGeo.rotateY(Math.PI / 7);
  const top = new THREE.Mesh(topGeo, mat(PALETTE.grass));
  top.position.y = -0.8;
  top.receiveShadow = true;
  group.add(top);

  const bottomGeo = new THREE.ConeGeometry(31, 20, 7, 1);
  bottomGeo.rotateY(Math.PI / 7);
  const bottom = new THREE.Mesh(bottomGeo, mat(PALETTE.rock));
  bottom.position.y = -11.6;
  bottom.rotation.x = Math.PI;
  group.add(bottom);

  // rim glow
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(33.2, 0.22, 6, 64),
    new THREE.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.32 }),
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.05;
  group.add(ring);

  return group;
}

/** Zone floor markers. */
export function buildZones() {
  const group = new THREE.Group();

  // stone plaza under the safe zone
  const plaza = new THREE.Mesh(
    new THREE.CylinderGeometry(8.2, 8.4, 0.24, 9),
    mat(0x3c4351),
  );
  plaza.position.set(0, 0.06, 0);
  plaza.rotation.y = Math.PI / 9;
  group.add(plaza);

  const plazaRing = new THREE.Mesh(
    new THREE.RingGeometry(6.6, 7.4, 48),
    new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  plazaRing.rotation.x = -Math.PI / 2;
  plazaRing.position.y = 0.2;
  group.add(plazaRing);

  for (const zone of Object.values(ZONES)) {
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(zone.r, 10),
      new THREE.MeshBasicMaterial({
        color: zone.color,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
      }),
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(zone.x, 0.02, zone.z);
    group.add(disc);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(zone.r - 0.35, zone.r, 48),
      new THREE.MeshBasicMaterial({
        color: zone.color,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(zone.x, 0.03, zone.z);
    group.add(ring);
  }

  return group;
}

function tree(rng) {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.22, 1.5, 5),
    mat(0x6b4f36),
  );
  trunk.position.y = 0.75;
  g.add(trunk);

  const leafColor = rng() > 0.5 ? 0x2f6b3d : 0x3d8a4c;
  for (let i = 0; i < 3; i++) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.15 - i * 0.26, 1.25, 6), mat(leafColor));
    cone.position.y = 1.65 + i * 0.62;
    g.add(cone);
  }
  return g;
}

function crystal(rng) {
  const h = 0.9 + rng() * 1.1;
  const mesh = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.45, 0),
    new THREE.MeshLambertMaterial({
      color: rng() > 0.5 ? 0x22d3ee : 0xa78bfa,
      emissive: 0x0b3a44,
      flatShading: true,
    }),
  );
  mesh.position.y = h;
  mesh.scale.y = 1.6;
  const g = new THREE.Group();
  g.add(mesh);
  return g;
}

/** Scatters decorative props, avoiding the safe plaza. */
export function buildProps(seed = 7) {
  let s = seed;
  const rng = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };

  const group = new THREE.Group();

  for (let i = 0; i < 62; i++) {
    const angle = rng() * Math.PI * 2;
    const radius = 12 + rng() * 20;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    if (Math.hypot(x, z) < 12) continue;

    const isCrystal = rng() > 0.78;
    const obj = isCrystal ? crystal(rng) : tree(rng);
    obj.position.set(x, 0, z);
    obj.rotation.y = rng() * Math.PI * 2;
    const scale = 0.7 + rng() * 0.5;
    obj.scale.setScalar(scale);
    group.add(obj);
  }

  return group;
}

/** Glowing question chest. */
export function createChest(zoneColor) {
  const group = new THREE.Group();

  const box = new THREE.Mesh(
    new THREE.BoxGeometry(0.9, 0.65, 0.9),
    new THREE.MeshLambertMaterial({ color: 0x2a2f3a, emissive: 0x111823, flatShading: true }),
  );
  box.position.y = 0.5;
  group.add(box);

  const lid = new THREE.Mesh(
    new THREE.BoxGeometry(0.96, 0.2, 0.96),
    new THREE.MeshLambertMaterial({ color: 0x3a4150, flatShading: true }),
  );
  lid.position.y = 0.92;
  group.add(lid);

  const glow = new THREE.Mesh(
    new THREE.RingGeometry(0.6, 0.95, 24),
    new THREE.MeshBasicMaterial({
      color: zoneColor,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = 0.05;
  group.add(glow);

  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.06, 3.2, 6, 1, true),
    new THREE.MeshBasicMaterial({
      color: zoneColor,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    }),
  );
  beam.position.y = 2;
  group.add(beam);

  group.userData.glow = glow;
  group.userData.baseY = 0;
  return group;
}

/** Low-poly avatar built from primitives (no external assets). */
export function createCharacter({ skin = '#e8b98f', outfit = '#e11d31', hair = '#241a14' } = {}) {
  const group = new THREE.Group();
  const skinMat = mat(new THREE.Color(skin).getHex());
  const outfitMat = mat(new THREE.Color(outfit).getHex());
  const hairMat = mat(new THREE.Color(hair).getHex());

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.72, 0.36), outfitMat);
  torso.position.y = 1.12;
  group.add(torso);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.46, 0.42), skinMat);
  head.position.y = 1.73;
  group.add(head);

  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.46), hairMat);
  cap.position.y = 1.94;
  group.add(cap);

  const limb = (color, w, h, d) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), color);

  const armL = limb(outfitMat, 0.16, 0.62, 0.16);
  armL.position.set(0.39, 1.2, 0);
  const armR = limb(outfitMat, 0.16, 0.62, 0.16);
  armR.position.set(-0.39, 1.2, 0);
  const legL = limb(hairMat, 0.19, 0.6, 0.19);
  legL.position.set(0.16, 0.45, 0);
  const legR = limb(hairMat, 0.19, 0.6, 0.19);
  legR.position.set(-0.16, 0.45, 0);

  group.add(armL, armR, legL, legR);

  // weapon (saber)
  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(0.07, 0.95, 0.07),
    new THREE.MeshLambertMaterial({ color: 0x9be7ff, emissive: 0x2b6a80 }),
  );
  blade.position.set(-0.52, 1.28, 0.1);
  blade.rotation.z = -0.25;
  group.add(blade);

  group.userData.limbs = { armL, armR, legL, legR };
  group.userData.phase = Math.random() * Math.PI * 2;
  group.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });
  return group;
}

export function animateCharacter(group, t, speed) {
  const limbs = group.userData.limbs;
  if (!limbs) return;
  const swing = Math.sin(t * 9 + group.userData.phase) * 0.7 * Math.min(1, speed);
  limbs.legL.rotation.x = swing;
  limbs.legR.rotation.x = -swing;
  limbs.armL.rotation.x = -swing * 0.8;
  limbs.armR.rotation.x = swing * 0.8;
}

export function makeSky() {
  const geo = new THREE.SphereGeometry(400, 24, 16);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color(0x0a0a14) },
      bottom: { value: new THREE.Color(0x18243c) },
    },
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `varying vec3 vP; uniform vec3 top; uniform vec3 bottom;
      void main(){ float h = normalize(vP).y * 0.5 + 0.5; gl_FragColor = vec4(mix(bottom, top, pow(h,0.9)), 1.0); }`,
  });
  return new THREE.Mesh(geo, material);
}
