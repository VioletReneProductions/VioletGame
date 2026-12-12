import * as THREE from 'three/webgpu';

// js/opening.js
// The title screen's opening: Hutch stands in the road, looks into the camera and explains the auto theft problem
// before the normal title menu fades back in. The live city is the backdrop (the player car, traffic and streetcars
// rest while the shot is on).

const LINES = [
  'Every night, they steal another automobile off these streets.',
  "I'm Violet. I won't rest until every last one of those thieves is caught.",
  'When a stolen car runs... I run it down.'
];
const LINE_SECONDS = 3.2;

const ARROW_KEYS = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down'
};

class OpeningScene {
  constructor({ controllers, traffic, streetcars, version = {} }) {
    const opening = version.opening || {};
    this.lines = Array.isArray(opening.lines) && opening.lines.length ? opening.lines.map(String) : LINES;
    this.speakerText = String(opening.speaker || 'VIOLET');
    this.controllers = controllers;
    this.traffic = traffic;
    this.streetcars = streetcars;
    this.welcome = document.getElementById('loading-overlay');
    this.dialogue = document.getElementById('opening-dialogue');
    this.speaker = document.getElementById('opening-speaker');
    this.line = document.getElementById('opening-line');
    this.startButton = document.getElementById('start-drive');
    this.veil = document.getElementById('welcome-veil');
    this.active = false;
    this.playing = false;
    this.elapsed = 0;
    this.stage = -1;
    this.saved = null;
    this.heading = 0;
    // Arrow keys walk the title-screen camera around the character; dragging free-looks. Either one hands the camera
    // over from the scripted push-in.
    this.keys = { left: false, right: false, up: false, down: false };
    this.freeCamera = false;
    this.orbitReady = false;
    this.orbitYaw = 0;
    this.orbitPitch = 0.05;
    this.orbitRadius = 4.5;
    this.orbitLookY = 1.38;
    this.strafeSpeed = 0;
    this.dollySpeed = 0;
    this.dragging = false;
    this.dragMoved = false;
    this.dragX = 0;
    this.dragY = 0;
    this.dragStartX = 0;
    this.dragStartY = 0;
    this.onKey = (event) => {
      if (!this.active) return;
      if (this.playing && (event.code === 'Space' || event.code === 'Enter')) {
        event.preventDefault();
        event.stopPropagation();
        this.finish();
        return;
      }
      if (!this.playing && (event.code === 'Space' || event.code === 'Enter')) return; // let the focused Start button take it
      if (event.metaKey || event.ctrlKey || event.altKey || event.code === 'Tab') return;
      const arrow = ARROW_KEYS[event.code];
      if (arrow) {
        event.preventDefault();
        event.stopPropagation();
        this.keys[arrow] = true;
        this.freeCamera = true;
        return;
      }
      // The hidden car stays parked while the opening and title menu hold the stage.
      event.preventDefault();
      event.stopPropagation();
    };
    this.onKeyUp = (event) => {
      if (!this.active) return;
      const arrow = ARROW_KEYS[event.code];
      if (!arrow) return;
      event.preventDefault();
      event.stopPropagation();
      this.keys[arrow] = false;
    };
    // Drag to free-look. A click that does not drag still skips the opening dialogue.
    this.onPointerDown = (event) => {
      if (!this.active) return;
      if (event.button !== undefined && event.button !== 0) return;
      if (event.target instanceof Element && event.target.closest('button, a')) return;
      this.dragging = true;
      this.dragMoved = false;
      this.dragX = this.dragStartX = event.clientX;
      this.dragY = this.dragStartY = event.clientY;
      this.freeCamera = true;
      event.preventDefault();
    };
    this.onPointerMove = (event) => {
      if (!this.active || !this.dragging) return;
      const dx = event.clientX - this.dragX;
      const dy = event.clientY - this.dragY;
      this.dragX = event.clientX;
      this.dragY = event.clientY;
      if (Math.hypot(event.clientX - this.dragStartX, event.clientY - this.dragStartY) > 4) this.dragMoved = true;
      event.preventDefault();
      if (!this.orbitReady) return;
      this.orbitYaw -= dx * 0.005;
      this.orbitPitch = Math.max(-0.2, Math.min(1.15, this.orbitPitch + dy * 0.004));
    };
    this.onPointerUp = () => {
      if (!this.active || !this.dragging) return;
      this.dragging = false;
      if (!this.dragMoved && this.playing) this.finish();
    };
    this.onPointerCancel = () => {
      this.dragging = false;
    };
  }

  // The title-screen character should stand on the nearest sidewalk beside the car, never in the roadway.
  isInsideBuilding(x, z) {
    const margin = 0.45;
    return this.controllers.nearColliders(x, z, 1).some((c) => c.maxY > 1.2
      && x > c.minX - margin && x < c.maxX + margin
      && z > c.minZ - margin && z < c.maxZ + margin);
  }

  findSidewalkSpot(car) {
    const sin = Math.sin(this.heading);
    const cos = Math.cos(this.heading);
    let best = null;
    for (const side of [1, -1]) {
      for (let lateral = 2.4; lateral <= 11; lateral += 0.4) {
        // Walk out from the car until the raised curb island starts, then step 0.9 m in from the curb.
        const edgeX = car.position.x + cos * lateral * side;
        const edgeZ = car.position.z - sin * lateral * side;
        if (!this.controllers.isPointOnSidewalk(edgeX, edgeZ)) continue;
        const x = edgeX + cos * 0.9 * side;
        const z = edgeZ - sin * 0.9 * side;
        const point = this.controllers.isPointOnSidewalk(x, z) && !this.isInsideBuilding(x, z)
          ? { x, z }
          : (!this.isInsideBuilding(edgeX, edgeZ) ? { x: edgeX, z: edgeZ } : null);
        if (point) best = { ...point, lateral };
        break;
      }
    }
    return best;
  }

  start() {
    if (this.active) return false;
    const person = this.controllers.entities.person;
    const car = this.controllers.entities.car;
    if (!person?.character?.loaded || !car) return false;
    this.active = true;
    this.playing = true;
    this.elapsed = 0;
    this.stage = -1;
    this.keys = { left: false, right: false, up: false, down: false };
    this.freeCamera = false;
    this.orbitReady = false;
    this.orbitPitch = 0.05;
    this.strafeSpeed = 0;
    this.dollySpeed = 0;
    this.dragging = false;
    this.dragMoved = false;
    this.saved = {
      position: person.position.clone(),
      heading: person.heading,
      carVisible: car.mesh.visible,
      trafficVisible: this.traffic?.group?.visible ?? true,
      streetcarsVisible: this.streetcars?.group?.visible ?? true,
      gigsVisible: this.controllers.scene.getObjectByName('Gigs')?.visible ?? true
    };
    car.mesh.visible = false;
    if (this.traffic?.group) this.traffic.group.visible = false;
    if (this.streetcars?.group) this.streetcars.group.visible = false;
    const gigs = this.controllers.scene.getObjectByName('Gigs');
    if (gigs) gigs.visible = false;

    this.heading = car.heading;
    const sin = Math.sin(this.heading);
    const cos = Math.cos(this.heading);
    const sidewalk = this.findSidewalkSpot(car);
    if (sidewalk) {
      this.hutchX = sidewalk.x;
      this.hutchZ = sidewalk.z;
    } else if (this.saved && this.controllers.isPointOnSidewalk(this.saved.position.x, this.saved.position.z)) {
      this.hutchX = this.saved.position.x;
      this.hutchZ = this.saved.position.z;
    } else {
      this.hutchX = car.position.x + sin * 2.4;
      this.hutchZ = car.position.z + cos * 2.4;
    }
    person.position.set(this.hutchX, this.controllers.getGroundHeight(this.hutchX, this.hutchZ, 'person', 0), this.hutchZ);
    person.heading = this.heading + Math.PI;
    person.speed = 0;
    person.verticalVel = 0;
    if (person.mesh) person.mesh.visible = true;
    person.character.playIntro();

    this.welcome?.classList.add('opening');
    if (this.veil) this.veil.style.opacity = '0.2';
    if (this.dialogue) this.dialogue.hidden = false;
    if (this.startButton) this.startButton.disabled = true;
    this.showLine(0);
    window.addEventListener('keydown', this.onKey, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    window.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove, { passive: false });
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerCancel);
    return true;
  }

  showLine(index) {
    this.stage = index;
    if (this.speaker) this.speaker.textContent = this.speakerText;
    if (!this.line) return;
    this.line.textContent = this.lines[index];
    this.line.classList.remove('is-in');
    void this.line.offsetWidth;
    this.line.classList.add('is-in');
  }

  finish() {
    if (!this.playing) return;
    this.playing = false;
    this.controllers.entities.person.character?.stopIntro?.();
    this.elapsed = this.lines.length * LINE_SECONDS;
    this.welcome?.classList.remove('opening');
    if (this.veil) this.veil.style.opacity = '0.4';
    if (this.dialogue) this.dialogue.hidden = true;
    if (this.startButton) {
      this.startButton.disabled = false;
      // The menu is still fading in (its content is visibility:hidden until the transition ends), so focus after it.
      window.setTimeout(() => {
        if (this.active && !this.playing) this.startButton.focus();
      }, 480);
    }
  }

  // The scripted push-in until the arrow keys take over; then they orbit the character.
  placeCamera(camera) {
    const person = this.controllers.entities.person;
    if (this.freeCamera) {
      if (!this.orbitReady) {
        const dx = camera.position.x - this.hutchX;
        const dz = camera.position.z - this.hutchZ;
        const horizontal = Math.max(0.5, Math.hypot(dx, dz));
        this.orbitRadius = Math.max(1.8, Math.hypot(horizontal, camera.position.y - this.orbitLookY));
        this.orbitYaw = Math.atan2(dx, dz);
        this.orbitPitch = Math.atan2(camera.position.y - this.orbitLookY, horizontal);
        this.strafeSpeed = 0;
        this.dollySpeed = 0;
        this.orbitReady = true;
      }
      // Keep the orbit camera above the street: clamp its height, then fold the clamp back into the pitch so the
      // drag/keys stay consistent (looking up at Violet from street level is fine, going under it is not).
      let height = this.orbitLookY + this.orbitRadius * Math.sin(this.orbitPitch);
      const floor = this.controllers.getGroundHeight(this.hutchX, this.hutchZ, 'person', 0) + 0.5;
      if (height < floor) {
        height = floor;
        this.orbitPitch = Math.asin(Math.max(-1, Math.min(1, (height - this.orbitLookY) / this.orbitRadius)));
      }
      const horizontal = this.orbitRadius * Math.cos(this.orbitPitch);
      camera.position.set(
        this.hutchX + Math.sin(this.orbitYaw) * horizontal,
        height,
        this.hutchZ + Math.cos(this.orbitYaw) * horizontal
      );
      camera.lookAt(this.hutchX, this.orbitLookY, this.hutchZ);
      camera.updateMatrixWorld(true);
      person.heading = Math.atan2(camera.position.x - this.hutchX, camera.position.z - this.hutchZ);
      return;
    }
    const t = Math.min(1, this.elapsed / (this.lines.length * LINE_SECONDS));
    const dist = 4.5 - 0.9 * t;
    const side = 0.58;
    const sin = Math.sin(this.heading);
    const cos = Math.cos(this.heading);
    const cx = this.hutchX - sin * dist + cos * side;
    const cz = this.hutchZ - cos * dist - sin * side;
    camera.position.set(cx, 1.62, cz);
    camera.lookAt(this.hutchX, 1.38, this.hutchZ);
    camera.updateMatrixWorld(true);
    // Face the lens wherever the camera ended up.
    person.heading = Math.atan2(cx - this.hutchX, cz - this.hutchZ);
  }

  update(dt, camera) {
    if (!this.active) return;
    if (this.freeCamera) {
      // Same walk dynamics as moving the character: 4.4 m/s top speed, eased in by the same factor.
      const max = 4.4;
      const strafeTarget = (this.keys.right ? 1 : 0) - (this.keys.left ? 1 : 0);
      const dollyTarget = (this.keys.up ? 1 : 0) - (this.keys.down ? 1 : 0);
      this.strafeSpeed += (strafeTarget * max - this.strafeSpeed) * Math.min(1, dt * 10);
      this.dollySpeed += (dollyTarget * max - this.dollySpeed) * Math.min(1, dt * 10);
      if (this.orbitReady) {
        const horizontal = Math.max(0.6, this.orbitRadius * Math.cos(this.orbitPitch));
        this.orbitYaw += (this.strafeSpeed / horizontal) * dt;
        this.orbitRadius = Math.max(1.8, Math.min(8, this.orbitRadius - this.dollySpeed * dt));
      }
    }
    if (this.playing) {
      this.elapsed += dt;
      const stage = Math.min(this.lines.length - 1, Math.floor(this.elapsed / LINE_SECONDS));
      if (stage !== this.stage) this.showLine(stage);
      if (this.elapsed >= this.lines.length * LINE_SECONDS) this.finish();
    }
    this.placeCamera(camera);
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    this.playing = false;
    this.welcome?.classList.remove('opening');
    if (this.dialogue) this.dialogue.hidden = true;
    if (this.veil) this.veil.style.opacity = '0.4';
    window.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('keyup', this.onKeyUp, true);
    window.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerCancel);
    this.keys = { left: false, right: false, up: false, down: false };
    this.freeCamera = false;
    this.orbitReady = false;
    this.dragging = false;
    this.welcome?.removeEventListener('click', this.onClick);
    const person = this.controllers.entities.person;
    const car = this.controllers.entities.car;
    person.character?.stopIntro?.();
    person.character?.endTitleScreen?.();
    if (this.saved) {
      person.position.copy(this.saved.position);
      person.heading = this.saved.heading;
      person.speed = 0;
      person.verticalVel = 0;
      car.mesh.visible = this.saved.carVisible;
      if (this.controllers.syncPersonVisibility) this.controllers.syncPersonVisibility();
      if (this.traffic?.group) this.traffic.group.visible = this.saved.trafficVisible;
      if (this.streetcars?.group) this.streetcars.group.visible = this.saved.streetcarsVisible;
      const gigs = this.controllers.scene.getObjectByName('Gigs');
      if (gigs) gigs.visible = this.saved.gigsVisible;
    }
    if (this.startButton) this.startButton.disabled = false;
  }
}

export { OpeningScene };
