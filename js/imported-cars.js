import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { createCarPaintMaterial } from './tsl-materials.js';

// js/imported-cars.js
// The other project's civilian cars (~/interactive-low-poly-environment-main_8_22/optimized-objects), brought in as
// regular traffic instead of the lofted taxi / sedan / SUV. Each is turned to face +z, shrunk to a road-sized car and
// stood on the ground at the origin; traffic.js hides its own body for the few cars these replace.

const MODELS = [
  { name: 'Cab', url: new URL('../assets/cab-slim.glb', import.meta.url).href, length: 4.9, yaw: -Math.PI / 2 },
  { name: 'Ferrari', url: new URL('../assets/cars/car-ferrari-red.meshopt.glb', import.meta.url).href, length: 4.6 },
  { name: 'Mustang', url: new URL('../assets/cars/car-mustang-white.meshopt.glb', import.meta.url).href, length: 4.8 },
  { name: 'Coupe', url: new URL('../assets/cars/coupe-3.meshopt.glb', import.meta.url).href, length: 4.7 },
  { name: 'Havoc', url: new URL('../assets/cars/havoc2.meshopt.glb', import.meta.url).href, length: 4.9 },
  { name: 'Muscle', url: new URL('../assets/cars/muscle-car.meshopt.glb', import.meta.url).href, length: 4.8 },
  { name: 'Pickup', url: new URL('../assets/cars/pickup.meshopt.glb', import.meta.url).href, length: 5.3 },
  { name: 'Phaser', url: new URL('../assets/cars/phaser.meshopt.glb', import.meta.url).href, length: 4.6 },
  { name: 'Sun Seeker', url: new URL('../assets/cars/van-sunseeker.meshopt.glb', import.meta.url).href, length: 5.2 },
  { name: 'Infinity', url: new URL('../assets/cars/infinity.meshopt.glb', import.meta.url).href, length: 4.7 },
  { name: 'Infinity Cabrio', url: new URL('../assets/cars/infinity-cabrio.meshopt.glb', import.meta.url).href, length: 4.7 },
  { name: 'Phoenix', url: new URL('../assets/cars/pheonix.meshopt.glb', import.meta.url).href, length: 4.7 }
];


// The slimmed Cab lost its textures, so give it the same paint and trim as the pursuit cab (police.js).
const CAB_TRIM = {
  M_Gray_Color: [0x8d9297, 0.8, 0.35],
  M_Tire: [0x0e0f10, 0.05, 0.9],
  M_TireSide: [0x161719, 0.05, 0.85],
  M_Black_Color: [0x0b0c0e, 0.2, 0.6],
  M_Mirror: [0xdfe6ec, 1, 0.05]
};

function dressCab(scene) {
  const paint = createCarPaintMaterial(0x0b0c0e);
  const dressed = new Map();
  const dress = (m) => {
    if (dressed.has(m)) return dressed.get(m);
    let out = m;
    if (m.name === 'M_CarPaint') out = paint;
    else if (m.name === 'M_Windshield') {
      m.color.set(0x0a0e14); m.metalness = 0.5; m.roughness = 0.08; m.transparent = true; m.opacity = 0.82; m.depthWrite = false;
    } else if (m.name === 'M_Left_SingLight' || m.name === 'M_Right_SingLight') {
      m.color.set(0xd98b2b); m.emissive.set(0xd98b2b); m.emissiveIntensity = 0.35; m.roughness = 0.6;
    } else if (m.name === 'M_FrontLight') {
      m.color.set(0xe8edf2); m.emissive.set(0xfff2d0); m.emissiveIntensity = 0.25; m.roughness = 0.4;
    } else if (m.name === 'M_RedLight') {
      m.color.set(0x8f0b08); m.emissive.set(0xff1a12); m.emissiveIntensity = 0.5; m.roughness = 0.5;
    } else if (CAB_TRIM[m.name]) {
      const [color, metalness, roughness] = CAB_TRIM[m.name];
      m.color.set(color); m.metalness = metalness; m.roughness = roughness;
    }
    dressed.set(m, out);
    return out;
  };
  scene.traverse((o) => {
    if (!o.isMesh) return;
    o.material = Array.isArray(o.material) ? o.material.map(dress) : dress(o.material);
  });
}

const WHEEL = /(?:^|[_\s-])(fl|fr|rl|rr|bl|br)(?:$|[_\s.-])/i;

// The nose direction, from the front wheels' average position to the back wheels' (all these models name their wheel
// nodes FL/FR/RL/RR or BL/BR); null for a model without wheel nodes.
function forwardYaw(scene) {
  scene.updateMatrixWorld(true);
  let fx = 0, fz = 0, nf = 0, bx = 0, bz = 0, nb = 0;
  const p = new THREE.Vector3();
  scene.traverse((o) => {
    const match = WHEEL.exec(o.name);
    if (!match) return;
    o.getWorldPosition(p);
    const token = match[1].toLowerCase();
    if (token === 'fl' || token === 'fr') { fx += p.x; fz += p.z; nf++; }
    else { bx += p.x; bz += p.z; nb++; }
  });
  if (!nf || !nb) return null;
  const dx = fx / nf - bx / nb;
  const dz = fz / nf - bz / nb;
  return Math.hypot(dx, dz) > 0.2 ? Math.atan2(dx, dz) : null;
}

function prepare(scene, spec) {
  if (spec.name === 'Cab') dressCab(scene);
  const yaw = spec.yaw ?? forwardYaw(scene) ?? 0;
  const inner = new THREE.Group();
  inner.add(scene);
  inner.rotation.y = -yaw;
  inner.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  const size = box.getSize(new THREE.Vector3());
  inner.scale.multiplyScalar(spec.length / Math.max(size.x, size.z));
  inner.updateMatrixWorld(true);
  box.setFromObject(inner);
  const center = box.getCenter(new THREE.Vector3());
  inner.position.x -= center.x;
  inner.position.z -= center.z;
  inner.position.y -= box.min.y;
  const template = new THREE.Group();
  template.name = `ImportedCar_${spec.name}`;
  template.add(inner);
  template.updateMatrixWorld(true);
  template.traverse((o) => {
    if (!o.isMesh) return;
    const glass = Array.isArray(o.material) ? o.material.some((m) => m.transparent) : !!o.material?.transparent;
    o.castShadow = !glass;
    o.receiveShadow = true;
  });
  return { ...spec, template, yaw };
}

export async function loadImportedCars() {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const cars = await Promise.all(MODELS.map(async (spec) => {
    try {
      const gltf = await loader.loadAsync(spec.url);
      return prepare(gltf.scene, spec);
    } catch (error) {
      console.warn(`[imported-cars] ${spec.name} did not load`, error);
      return null;
    }
  }));
  return cars.filter(Boolean);
}

export function cloneImportedCar(car) {
  return cloneSkeleton(car.template);
}
