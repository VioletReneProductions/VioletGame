import * as THREE from 'three/webgpu';

// js/cutscene-dance.js
// The wreck reaction cutscene: instead of a video, a live render of Violet dancing (Violet_Dancing.fbx on her own
// rig). The dancer is a clone of the player character (player-character.js createDancer), so no extra download or
// skinning setup; this module only owns the little stage, camera and its own renderer, and renders while visible.

export class DanceCutscene {
  constructor({ canvas, dancer, forceWebGL = false }) {
    this.canvas = canvas;
    this.dancer = dancer;
    this.forceWebGL = forceWebGL;
    this.renderer = null;
    this.ready = false;
    this.initPromise = null;
    this.playing = false;
    this.width = 0;
    this.height = 0;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0a0f1c);
    scene.fog = new THREE.Fog(0x0a0f1c, 4, 8);
    this.scene = scene;

    this.camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 20);
    this.camera.position.set(0, 1.32, 3.65);
    this.camera.lookAt(0, 0.95, 0);

    // A dark disc to ground her, lit like a small stage.
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(2.6, 48),
      new THREE.MeshStandardMaterial({ color: 0x11151f, roughness: 0.92, metalness: 0 })
    );
    floor.rotation.x = -Math.PI * 0.5;
    floor.receiveShadow = true;
    scene.add(floor);

    scene.add(new THREE.HemisphereLight(0xbcd2ff, 0x191322, 1.1));
    const key = new THREE.DirectionalLight(0xfff0dd, 2.6);
    key.position.set(2.2, 3.4, 2.6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -2.5;
    key.shadow.camera.right = 2.5;
    key.shadow.camera.top = 3.5;
    key.shadow.camera.bottom = -0.5;
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 8;
    key.shadow.bias = -0.0005;
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xff5fa2, 1.6);
    rim.position.set(-2.4, 2.2, -2.2);
    scene.add(rim);
    const fill = new THREE.DirectionalLight(0x7f97ff, 0.7);
    fill.position.set(-1.6, 1.2, 2.4);
    scene.add(fill);

    dancer.object.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      const materials = Array.isArray(o.material) ? o.material : [o.material];
      const cloned = materials.map((material) => (material ? material.clone() : material));
      o.material = Array.isArray(o.material) ? cloned : cloned[0];
    });
    scene.add(dancer.object);
  }

  async ensureRenderer() {
    if (this.ready) return;
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      try {
        const renderer = new THREE.WebGPURenderer({
          canvas: this.canvas,
          antialias: true,
          forceWebGL: this.forceWebGL
        });
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.0;
        renderer.shadowMap.enabled = true;
        this.renderer = renderer;
        await renderer.init();
        this.ready = true;
        this.resize();
      } catch (error) {
        console.warn('[cutscene] dancer renderer unavailable', error);
      }
    })();
    return this.initPromise;
  }

  resize() {
    if (!this.renderer) return;
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  start() {
    if (!this.dancer) return;
    this.playing = true;
    this.dancer.action.reset();
    this.dancer.action.play();
    this.ensureRenderer();
  }

  stop() {
    this.playing = false;
  }

  update(dt) {
    if (!this.playing || !this.ready) return;
    this.dancer.mixer.update(Math.min(dt, 0.05));
    this.resize();
    this.renderer.render(this.scene, this.camera);
  }
}
