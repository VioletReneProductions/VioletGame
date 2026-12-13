import * as THREE from 'three/webgpu';
import { SPAWN } from './city-config.js';

// js/speed-bumps.js
// A few "speed bumps" on Yonge St near the spawn. They look like ordinary rubber speed bumps, but their approach
// face is long and the back drops away sharply: taken fast they are ramps that launch the car (controllers.js checks
// the crest line against this module's zones and hands the car to its airborne physics).

const WIDTH = 9.4;
const APPROACH = 2.2;
const DESCENT = 0.45;
const HEIGHT = 0.28;

function createStripeTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#e8b81c';
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = '#141414';
  for (let x = -64; x < 128; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 16, 0);
    ctx.lineTo(x + 48, 64);
    ctx.lineTo(x + 32, 64);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(3, 1);
  return tex;
}

// A triangular prism: long approach up to the crest at z=0, then a short drop.
function createBumpGeometry() {
  const w = WIDTH / 2;
  const positions = new Float32Array([
    -w, 0, -APPROACH,  w, 0, -APPROACH,
    -w, HEIGHT, 0,     w, HEIGHT, 0,
    -w, 0, DESCENT,    w, 0, DESCENT
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0,
    0, 0.64, 1, 0.64,
    0, 1, 1, 1
  ]);
  const indices = [
    0, 1, 3, 0, 3, 2, // approach face
    2, 3, 5, 2, 5, 4, // drop face
    0, 2, 4,          // left side
    1, 5, 3,          // right side
    0, 4, 5, 0, 5, 1  // underside
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildSpeedBumps(scene) {
  const group = new THREE.Group();
  group.name = 'SpeedBumps';
  scene.add(group);

  const geometry = createBumpGeometry();
  const material = new THREE.MeshStandardNodeMaterial({
    map: createStripeTexture(),
    roughness: 0.88,
    metalness: 0,
    side: THREE.DoubleSide
  });

  const zones = [];
  const add = (z, heading) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(SPAWN.x, 0.01, z);
    mesh.rotation.y = heading;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    group.add(mesh);
    const dx = Math.sin(heading);
    const dz = Math.cos(heading);
    zones.push({
      x: SPAWN.x,
      z,
      dx,
      dz,
      sx: dz,
      sz: -dx,
      halfWidth: WIDTH / 2
    });
  };

  // Southbound (the player's direction at spawn) and a couple for northbound traffic.
  for (const z of [36, 92, 155, 235]) add(SPAWN.z + z, 0);
  for (const z of [-46, -120]) add(SPAWN.z + z, Math.PI);

  return zones;
}

export { buildSpeedBumps };
