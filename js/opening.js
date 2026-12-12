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
    // Arrow keys orbit the title-screen camera; the first one hands it over from the scripted push-in.
    this.keys = { left: false, right: false, up: false, down: false };
    this.freeCamera = false;
    this.orbitReady = false;
    this.orbitYaw = 0;
    this.orbitHeight = 1.62;
    this.orbitRadius = 4.5;
    this.orbitLookY = 1.38;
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
    this.onClick = (event) => {
      if (!this.playing || (event.target instanceof Element && event.target.closest('button'))) return;
      this.finish();
    };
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
    this.hutchX = car.position.x + sin * 2.4;
    this.hutchZ = car.position.z + cos * 2.4;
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
    this.welcome?.addEventListener('click', this.onClick);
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
        this.orbitRadius = Math.max(1.6, Math.hypot(dx, dz));
        this.orbitYaw = Math.atan2(dx, dz);
        this.orbitHeight = Math.max(0.6, camera.position.y);
        this.orbitReady = true;
      }
      camera.position.set(
        this.hutchX + Math.sin(this.orbitYaw) * this.orbitRadius,
        this.orbitHeight,
        this.hutchZ + Math.cos(this.orbitYaw) * this.orbitRadius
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
      const turn = 1.6 * dt;
      const rise = 1.5 * dt;
      if (this.keys.left) this.orbitYaw += turn;
      if (this.keys.right) this.orbitYaw -= turn;
      if (this.keys.up) this.orbitHeight = Math.min(4.8, this.orbitHeight + rise);
      if (this.keys.down) this.orbitHeight = Math.max(0.6, this.orbitHeight - rise);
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
    this.keys = { left: false, right: false, up: false, down: false };
    this.freeCamera = false;
    this.orbitReady = false;
    this.welcome?.removeEventListener('click', this.onClick);
    const person = this.controllers.entities.person;
    const car = this.controllers.entities.car;
    person.character?.stopIntro?.();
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
