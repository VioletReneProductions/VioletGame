import * as THREE from 'three/webgpu';
import { CITY_BOUNDS, waterDistance } from './city-config.js';

// js/water-splash.js
// A compact harbour splash for the player's car: driving off the shoreline drops it under the surface with a burst of
// droplets and foam rings, and while it drives on the bottom rings keep spreading on the surface above it. The camera
// and the underwater tint are handled in main.js.

const LEVEL = CITY_BOUNDS.waterLevel;
const MAX_RINGS = 24;
const MAX_DROPS = 140;

function createWaterSplash(scene) {
  const group = new THREE.Group();
  group.name = 'WaterSplash';
  scene.add(group);

  const ringGeo = new THREE.RingGeometry(0.55, 1, 40).rotateX(-Math.PI / 2);
  const rings = [];
  for (let i = 0; i < MAX_RINGS; i++) {
    const material = new THREE.MeshBasicNodeMaterial({
      color: 0xdfeef5,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(ringGeo, material);
    mesh.visible = false;
    mesh.renderOrder = 2;
    group.add(mesh);
    rings.push({ mesh, material, age: 0, life: 0, grow: 0, base: 1 });
  }
  let ringCursor = 0;

  const addRing = (x, z, base = 0.8, grow = 3, life = 1.6) => {
    const r = rings[ringCursor];
    ringCursor = (ringCursor + 1) % MAX_RINGS;
    r.age = 0;
    r.life = life;
    r.grow = grow;
    r.base = base;
    r.mesh.position.set(x, LEVEL + 0.03, z);
    r.mesh.scale.setScalar(base);
    r.mesh.visible = true;
    r.material.opacity = 0.5;
  };

  const drops = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.5, 0.5, 1, 4),
    new THREE.MeshBasicNodeMaterial({ color: 0xd8ecf7, transparent: true, opacity: 0.8, depthWrite: false }),
    MAX_DROPS
  );
  drops.frustumCulled = false;
  group.add(drops);
  const D = Array.from({ length: MAX_DROPS }, () => ({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 0.05 }));
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const matrix = new THREE.Matrix4();
  const dropScale = new THREE.Vector3();
  const dropPos = new THREE.Vector3();
  for (let i = 0; i < MAX_DROPS; i++) drops.setMatrixAt(i, zero);
  let dropCursor = 0;

  const spawnDrops = (x, z, strength) => {
    const n = Math.round(40 + 90 * strength);
    for (let i = 0; i < n; i++) {
      const d = D[dropCursor];
      dropCursor = (dropCursor + 1) % MAX_DROPS;
      const a = Math.random() * Math.PI * 2;
      const out = (0.5 + Math.random() * 2.2) * (0.5 + strength);
      d.life = 0.9 + Math.random() * 0.9;
      d.x = x + Math.cos(a) * 0.5;
      d.y = LEVEL + 0.15;
      d.z = z + Math.sin(a) * 0.5;
      d.vx = Math.cos(a) * out;
      d.vy = 2.2 + Math.random() * 4.5 * (0.5 + strength);
      d.vz = Math.sin(a) * out;
      d.r = 0.05 + Math.random() * 0.08;
    }
  };

  let wasUnder = false;
  let lastY = 0;
  let lastX = 0;
  let lastZ = 0;
  let rippleCarry = 0;

  // ent: the active car (or null). Splashes when it drops through the surface, rings while it moves on the bed.
  function track(ent, dt) {
    if (!ent) {
      wasUnder = false;
      return;
    }
    const p = ent.position;
    const wet = waterDistance(p.x, p.z) < 0.5;
    const under = wet && p.y < LEVEL - 0.2;
    const speed = dt > 0 ? Math.hypot(p.x - lastX, p.z - lastZ) / dt : 0;
    if (under && !wasUnder) {
      const strength = Math.min(1.4, speed / 16 + 0.45);
      addRing(p.x, p.z, 1.0, 4 + strength * 3, 2.1);
      addRing(p.x, p.z, 0.7, 2 + strength * 2, 2.8);
      spawnDrops(p.x, p.z, strength);
    } else if (!under && wasUnder) {
      addRing(p.x, p.z, 0.8, 2.5, 1.8);
    }
    if (under) {
      rippleCarry += dt;
      if (rippleCarry > 0.16 && speed > 1) {
        rippleCarry = 0;
        addRing(p.x, p.z, 0.45, 0.9 + Math.min(2, speed * 0.06), 1.2);
        if (Math.random() < 0.4) spawnDrops(p.x, p.z, 0.25);
      }
    }
    wasUnder = under;
    lastY = p.y;
    lastX = p.x;
    lastZ = p.z;
  }

  function update(dt) {
    for (const r of rings) {
      if (!r.mesh.visible) continue;
      r.age += dt;
      if (r.age >= r.life) {
        r.mesh.visible = false;
        continue;
      }
      const k = r.age / r.life;
      r.mesh.scale.setScalar(r.base + k * r.grow);
      r.material.opacity = 0.5 * (1 - k);
    }
    let any = false;
    for (let i = 0; i < MAX_DROPS; i++) {
      const d = D[i];
      if (d.life <= 0) {
        if (d.r) {
          drops.setMatrixAt(i, zero);
          d.r = 0;
          any = true;
        }
        continue;
      }
      any = true;
      d.life -= dt;
      d.vy -= 9.8 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      if (d.y <= LEVEL && d.vy < 0) {
        d.life = 0;
        drops.setMatrixAt(i, zero);
        continue;
      }
      dropPos.set(d.x, d.y, d.z);
      dropScale.set(d.r, 0.35, d.r);
      matrix.compose(dropPos, new THREE.Quaternion(), dropScale);
      drops.setMatrixAt(i, matrix);
    }
    if (any) drops.instanceMatrix.needsUpdate = true;
  }

  return { track, update };
}

export { createWaterSplash };
