import * as THREE from 'three/webgpu';
import { cloneImportedCar } from './imported-cars.js';

// js/speeder.js
// A street racer from the imported car set. Every 15 seconds one arrives behind the player, hammers past, and is
// theirs to catch and shoot; there is only ever one of them in the world, and the next arrival takes the old one
// away. The turret sees it as a vehicle (combat.js); when it is destroyed the cutscene fires.

const CYCLE = 15; // seconds between arrivals
const SPEED = 31; // m/s (~112 km/h) when it first blows past
const CHASE_SPEED = 22; // m/s (~79 km/h) once the player gives chase
const CHASE_CLOSE_SPEED = 20; // m/s when the player is right on its tail
const CHASE_RADIUS = 110; // m: how near the player has to be, and moving, to count as the chase
const HALF_W = 0.95;
const HALF_L = 2.35;
const HP = 140;
const MAX_LIFE = 32;
const CINEMATIC_TIME = 2.6; // the close-up of the wreck before the reaction cutscene

// The shortest way to push two cars apart in the plane (the same test the police and traffic use).
const _sat = { nx: 0, nz: 0, pen: 0 };
function boxesOverlap(ax, az, ah, aw, al, bx, bz, bh, bw, bl) {
  const dx = ax - bx;
  const dz = az - bz;
  if (dx * dx + dz * dz > (al + bl + 1) ** 2) return null;
  const as = Math.sin(ah), ac = Math.cos(ah), bs = Math.sin(bh), bc = Math.cos(bh);
  let best = Infinity;
  for (let i = 0; i < 4; i++) {
    const ux = i === 0 ? as : i === 1 ? ac : i === 2 ? bs : bc;
    const uz = i === 0 ? ac : i === 1 ? -as : i === 2 ? bc : -bs;
    const ra = Math.abs(ux * as + uz * ac) * al + Math.abs(ux * ac - uz * as) * aw;
    const rb = Math.abs(ux * bs + uz * bc) * bl + Math.abs(ux * bc - uz * bs) * bw;
    const sep = dx * ux + dz * uz;
    const pen = ra + rb - Math.abs(sep);
    if (pen <= 0) return null;
    if (pen < best) {
      best = pen;
      const side = sep < 0 ? -1 : 1;
      _sat.nx = ux * side;
      _sat.nz = uz * side;
    }
  }
  _sat.pen = best;
  return _sat;
}

class SpeederSystem {
  constructor({ scene, routeFinder, controllers, traffic, combat, fx, models, onCaught = () => {}, onDestroyed = () => {} }) {
    this.scene = scene;
    this.routeFinder = routeFinder;
    this.controllers = controllers;
    this.traffic = traffic;
    this.combat = combat;
    this.fx = fx;
    this.models = models;
    this.onCaught = onCaught;
    this.onDestroyed = onDestroyed;
    this.timer = CYCLE;
    this.model = null;
    this.route = null;
    this.distance = 0;
    this.segment = 0;
    this.life = 0;
    this.passSide = 1;
    this.cinematic = false;
    this.cinematicTime = 0;
    this.nudgeX = 0;
    this.nudgeZ = 0;
    this.banner = document.getElementById('auto-theft');
    this._bannerPoint = new THREE.Vector3();
    this._camForward = new THREE.Vector3();
    this.unit = {
      active: false, dead: false, edge: false, x: 0, y: 0, z: 0, heading: 0, yaw: 0, yawOffset: 0,
      half: HALF_L, halfWidth: HALF_W, hp: HP, fuse: -1, speed: 0
    };
    this.boxOut = { cx: 0, cz: 0, cs: 1, sn: 0, hx: 0, hz: 0 };
  }

  box(grow = 0) {
    this.boxOut.cx = this.unit.x;
    this.boxOut.cz = this.unit.z;
    this.boxOut.cs = Math.cos(this.unit.yaw);
    this.boxOut.sn = Math.sin(this.unit.yaw);
    this.boxOut.hx = HALF_W + grow;
    this.boxOut.hz = HALF_L + grow;
    return this.boxOut;
  }

  remove() {
    this.unit.active = false;
    this.unit.edge = false;
    this.unit.dead = false;
    this.unit.fuse = -1;
    this.cinematic = false;
    this.cinematicTime = 0;
    this.nudgeX = this.nudgeZ = 0;
    if (this.banner) this.banner.hidden = true;
    if (this.model) {
      this.scene.remove(this.model);
      this.model = null;
    }
    this.route = null;
  }

  // The road behind the player, then on past them for a few hundred metres
  planRoute(player) {
    const px = player.position.x;
    const pz = player.position.z;
    const heading = player.heading || 0;
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    const behind = this.routeFinder.nearestEdge(px - sin * 26, pz - cos * 26, 80);
    const sx = behind ? behind.x : px - sin * 26;
    const sz = behind ? behind.z : pz - cos * 26;
    let route = this.routeFinder.route(sx, sz, px + sin * 750, pz + cos * 750, heading);
    if (!route) route = this.routeFinder.route(px + sin * 40, pz + cos * 40, px + sin * 500, pz + cos * 500, heading);
    if (!route || !route.points || route.points.length < 2) return null;
    const points = route.points.slice();
    const cum = [0];
    for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
    const length = cum[cum.length - 1];
    return length > 40 ? { points, cum, length } : null;
  }

  // The next model takes the place of whatever is on the road now
  spawnNow() {
    this.remove();
    const player = this.controllers.getActiveEntity();
    if (!player?.position || !this.models.length) return false;
    const route = this.planRoute(player);
    if (!route) return false;
    const spec = this.models[Math.floor(Math.random() * this.models.length)];
    const model = cloneImportedCar(spec);
    model.visible = true;
    this.scene.add(model);
    this.model = model;
    this.route = route;
    this.distance = 0;
    this.segment = 0;
    this.life = 0;
    this.passSide = Math.random() < 0.5 ? -1 : 1;
    this.nudgeX = this.nudgeZ = 0;
    if (this.banner) this.banner.hidden = true;
    const u = this.unit;
    u.active = true;
    u.dead = false;
    u.edge = true;
    u.hp = HP;
    u.fuse = -1;
    u.speed = SPEED;
    const p = route.points[0];
    u.x = p.x;
    u.z = p.z;
    u.y = 0;
    u.heading = u.yaw = Math.atan2(route.points[1].x - p.x, route.points[1].z - p.z);
    model.position.set(u.x, 0, u.z);
    model.rotation.y = u.heading;
    return true;
  }


  // Shove traffic out of the way, and be shoved back: the racer is aggressive, not a ghost.
  collideTraffic() {
    const u = this.unit;
    const sin = Math.sin(u.yaw);
    const cos = Math.cos(u.yaw);
    for (const v of this.traffic.vehicles) {
      if (!v.edge) continue;
      const dx = v.x - u.x;
      const dz = v.z - u.z;
      if (dx * dx + dz * dz > 100) continue;
      const hit = boxesOverlap(v.x, v.z, v.yaw, v.halfWidth, v.half, u.x, u.z, u.yaw, HALF_W, HALF_L);
      if (!hit) continue;
      const { nx, nz, pen } = hit; // (from the racer towards the car)
      const closing = (sin * u.speed) * nx + (cos * u.speed) * nz;
      v.x += nx * pen * 0.6;
      v.z += nz * pen * 0.6;
      u.x -= nx * pen * 0.4;
      u.z -= nz * pen * 0.4;
      this.nudgeX -= nx * pen * 0.35;
      this.nudgeZ -= nz * pen * 0.35;
      if (closing > 0.5) {
        this.traffic.pushVehicle(v, nx * closing * 0.85, nz * closing * 0.85, (Math.random() - 0.5) * closing * 0.2);
        this.traffic.sparks(v.x - nx * 1.2, 0.55, v.z - nz * 1.2, -nx, -nz, closing);
        u.speed *= 0.72;
      }
    }
  }

  // Walls: keep the racer (and the shoves it takes) out of the buildings it passes.
  collideWalls() {
    const u = this.unit;
    const sin = Math.sin(u.yaw);
    const cos = Math.cos(u.yaw);
    const extX = Math.abs(cos) * HALF_W + Math.abs(sin) * HALF_L;
    const extZ = Math.abs(sin) * HALF_W + Math.abs(cos) * HALF_L;
    const near = this.controllers.nearColliders(u.x, u.z, Math.max(extX, extZ) + 6);
    for (const c of near) {
      if (0.9 > c.maxY + 1.5) continue;
      if (!(u.x + extX > c.minX && u.x - extX < c.maxX && u.z + extZ > c.minZ && u.z - extZ < c.maxZ)) continue;
      const left = u.x + extX - c.minX;
      const right = c.maxX - (u.x - extX);
      const top = u.z + extZ - c.minZ;
      const bottom = c.maxZ - (u.z - extZ);
      const least = Math.min(left, right, top, bottom);
      let nx = 0, nz = 0;
      if (least === left) { u.x = c.minX - extX; nx = -1; }
      else if (least === right) { u.x = c.maxX + extX; nx = 1; }
      else if (least === top) { u.z = c.minZ - extZ; nz = -1; }
      else { u.z = c.maxZ + extZ; nz = 1; }
      const into = -(sin * u.speed * nx + cos * u.speed * nz);
      if (into > 1) {
        u.speed *= Math.max(0.2, 1 - into * 0.04);
        if (Math.abs(sin * nx + cos * nz) > 0.7) u.speed = Math.min(u.speed, 6);
        this.traffic.sparks(u.x - nx * extX * 0.9, 0.55, u.z - nz * extZ * 0.9, nx, nz, into);
      }
    }
  }

  // The player's car, with the same push and hurt the police give it.
  collidePlayer(player, mode) {
    if (mode === 'helicopter' || player.position.y >= 2.5) return;
    const u = this.unit;
    const pw = mode === 'car' ? 0.94 : mode === 'cyclist' ? 0.35 : 0.32;
    const pl = mode === 'car' ? 2.32 : mode === 'cyclist' ? 0.85 : 0.32;
    const hit = boxesOverlap(player.position.x, player.position.z, player.heading || 0, pw, pl, u.x, u.z, u.yaw, HALF_W, HALF_L);
    if (!hit) return;
    const { nx, nz, pen } = hit; // (from the racer towards the player)
    const share = mode === 'car' ? 0.5 : 0.9;
    player.position.x += nx * pen * share;
    player.position.z += nz * pen * share;
    if (player.mesh) player.mesh.position.copy(player.position);
    u.x -= nx * pen * (1 - share);
    u.z -= nz * pen * (1 - share);
    this.nudgeX -= nx * pen * (1 - share) * 0.5;
    this.nudgeZ -= nz * pen * (1 - share) * 0.5;
    const ps = Math.sin(player.heading || 0);
    const pc = Math.cos(player.heading || 0);
    const pvx = ps * (player.speed || 0) + (player.vx || 0);
    const pvz = pc * (player.speed || 0) + (player.vz || 0);
    const uvx = Math.sin(u.yaw) * u.speed;
    const uvz = Math.cos(u.yaw) * u.speed;
    const closing = (uvx - pvx) * nx + (uvz - pvz) * nz;
    if (closing <= 0.3) return;
    u.speed *= 0.55;
    const cx = (player.position.x + u.x) * 0.5;
    const cz = (player.position.z + u.z) * 0.5;
    if (mode === 'car') {
      player.takeHit?.(closing * 0.85);
      player.vx = (player.vx || 0) + nx * closing * 0.55;
      player.vz = (player.vz || 0) + nz * closing * 0.55;
      player.speed *= 1 - 0.3 * Math.abs(ps * nx + pc * nz);
      const rx = (cx - player.position.x) * pc - (cz - player.position.z) * ps;
      const rz = (cx - player.position.x) * ps + (cz - player.position.z) * pc;
      const lnx = nx * pc - nz * ps;
      const lnz = nx * ps + nz * pc;
      player.angularVel = (player.angularVel || 0) + (rz * lnx - rx * lnz) * Math.min(3.2, closing * 0.2);
      player.pitchVel = (player.pitchVel || 0) + lnz * Math.min(14, closing) * 0.18;
      player.rollVel = (player.rollVel || 0) - lnx * Math.min(14, closing) * 0.24;
      player.heaveVel = (player.heaveVel || 0) + Math.min(1.4, closing * 0.11);
    }
    this.traffic.sparks(cx, 0.58, cz, nx, nz, closing);
    this.combat.cameraSystem.shake(0.2);
  }

  // Pedestrians in the racer's way are flung aside, as every other car does.
  collidePeds() {
    const u = this.unit;
    if (Math.abs(u.speed) < 4) return;
    const sin = Math.sin(u.yaw);
    const cos = Math.cos(u.yaw);
    for (const p of this.traffic.peds) {
      if (!p.placed || Math.abs(p.x - u.x) > 2.8 || Math.abs(p.z - u.z) > 2.8) continue;
      const dx = p.x - u.x;
      const dz = p.z - u.z;
      if (Math.abs(dx * cos - dz * sin) < HALF_W + 0.25 && Math.abs(dx * sin + dz * cos) < HALF_L + 0.25) {
        this.traffic.flingPed(p, sin * u.speed * 0.5, 1.5 + Math.abs(u.speed) * 0.08, cos * u.speed * 0.5, false);
      }
    }
  }

  poseAt(distance) {
    const { points, cum } = this.route;
    let i = this.segment;
    while (i + 2 < points.length && cum[i + 1] < distance) i++;
    this.segment = i;
    const a = points[i];
    const b = points[i + 1];
    const span = cum[i + 1] - cum[i] || 1;
    const t = Math.max(0, Math.min(1, (distance - cum[i]) / span));
    const heading = Math.atan2(b.x - a.x, b.z - a.z);
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, heading };
  }

  hit(amount, dx = 0, dz = 0) {
    const u = this.unit;
    if (!u.active || u.dead) return;
    u.hp -= amount;
    if (u.hp <= 0 && u.fuse < 0) u.fuse = 0.16 + Math.random() * 0.2;
  }

  blast(x, z, radius, power) {
    const u = this.unit;
    if (!u.active || u.dead) return;
    const d = Math.hypot(u.x - x, u.z - z);
    const f = 1 - Math.max(0, d - 1.3) / radius;
    if (f <= 0) return;
    u.hp -= 240 * f * power;
    if (u.hp <= 0 && u.fuse < 0) u.fuse = 0.06 + Math.random() * 0.22;
  }

  destroy() {
    const u = this.unit;
    if (!u.active || u.dead) return;
    u.dead = true;
    u.active = false;
    u.edge = false;
    u.fuse = -1;
    u.vy = 5.5 + Math.random() * 4;
    u.tumble = 0;
    u.tumbleVel = (Math.random() < 0.5 ? -1 : 1) * (3 + Math.random() * 3);
    this.cinematic = true;
    this.cinematicTime = 0;
    this.burn = 0;
    if (this.banner) this.banner.hidden = true;
    this.onCaught();
    this.combat.explode(u.x, 0.9, u.z, 1.25);
  }

  // The camera cuts in for a close look at the wreck, then the reaction cutscene takes over.
  updateCinematic(dt, camera) {
    const u = this.unit;
    if (this.banner) this.banner.hidden = true;
    this.cinematicTime += dt;
    u.vy -= 20 * dt;
    u.y += u.vy * dt;
    u.tumble += u.tumbleVel * dt;
    if (u.y <= 0) {
      u.y = 0;
      if (u.vy < -4) {
        u.vy *= -0.3;
        u.tumbleVel *= 0.45;
      } else {
        u.vy = 0;
        u.tumbleVel = 0;
      }
    }
    this.burn += dt * 9;
    while (this.burn >= 1) {
      this.burn -= 1;
      this.fx?.burn(u.x, u.y, u.z, 1);
    }
    if (this.model) {
      this.model.position.set(u.x, u.y, u.z);
      this.model.rotation.set(0, u.heading, u.tumble, 'YXZ');
    }
    if (camera) {
      const t = Math.min(1, this.cinematicTime / CINEMATIC_TIME);
      const reach = 7.4 - 2.4 * t;
      const side = 2.7 - 0.9 * t;
      const sin = Math.sin(u.heading);
      const cos = Math.cos(u.heading);
      const shake = Math.max(0, 0.3 - this.cinematicTime) * 0.4;
      camera.position.set(
        u.x + sin * reach + cos * side + (Math.random() - 0.5) * shake,
        2.35 + u.y * 0.4 + (Math.random() - 0.5) * shake,
        u.z + cos * reach - sin * side + (Math.random() - 0.5) * shake
      );
      camera.lookAt(u.x, u.y + 0.85, u.z);
      camera.updateMatrixWorld(true);
    }
    if (this.cinematicTime >= CINEMATIC_TIME) {
      this.cinematic = false;
      if (this.model) {
        this.scene.remove(this.model);
        this.model = null;
      }
      this.route = null;
      this.onDestroyed();
    }
  }

  // The AUTO THEFT! banner rides above the racer, projected to the screen each frame.
  placeBanner(camera) {
    const banner = this.banner;
    if (!banner) return;
    const u = this.unit;
    if (!u.active || u.dead || this.cinematic || !camera) {
      banner.hidden = true;
      return;
    }
    const point = this._bannerPoint.set(u.x, (u.y || 0) + 3.2, u.z);
    camera.getWorldDirection(this._camForward);
    const dx = point.x - camera.position.x;
    const dy = point.y - camera.position.y;
    const dz = point.z - camera.position.z;
    if (dx * this._camForward.x + dy * this._camForward.y + dz * this._camForward.z <= 0) {
      banner.hidden = true;
      return;
    }
    point.project(camera);
    const x = (point.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-point.y * 0.5 + 0.5) * window.innerHeight;
    if (x < -140 || x > window.innerWidth + 140 || y < -100 || y > window.innerHeight + 100) {
      banner.hidden = true;
      return;
    }
    banner.hidden = false;
    banner.style.left = `${x.toFixed(1)}px`;
    banner.style.top = `${y.toFixed(1)}px`;
  }

  update(dt, started, camera) {
    if (!started) return;
    if (this.cinematic) {
      this.updateCinematic(dt, camera);
      return;
    }
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = CYCLE;
      this.spawnNow();
    }
    const u = this.unit;
    if (!u.active) return;
    if (u.fuse >= 0) {
      u.fuse -= dt;
      if (u.fuse < 0) {
        this.destroy();
        return;
      }
    }
    // Quick at first, but once the player is in the chase it eases off so it can be caught and shot.
    const player = this.controllers.getActiveEntity();
    const dx = u.x - player.position.x;
    const dz = u.z - player.position.z;
    const gap = Math.hypot(dx, dz);
    const chasing = this.controllers.activeMode === 'car' && Math.abs(player.speed || 0) > 6 && gap < CHASE_RADIUS;
    const want = chasing ? (gap < 35 ? CHASE_CLOSE_SPEED : CHASE_SPEED) : SPEED;
    u.speed += (want - u.speed) * Math.min(1, dt * 1.4);
    this.distance += u.speed * dt;
    this.life += dt;
    if (this.distance >= this.route.length || this.life > MAX_LIFE) {
      this.remove();
      return;
    }
    const pose = this.poseAt(this.distance);
    u.x = pose.x;
    u.z = pose.z;
    u.heading = u.yaw = pose.heading;
    // Ease round the player's car instead of driving through it as it goes by.
    const close = Math.max(0, 1 - gap / 20);
    if (close > 0) {
      const side = this.passSide * 2.2 * close * close;
      u.x += Math.cos(pose.heading) * side;
      u.z -= Math.sin(pose.heading) * side;
    }
    u.x += this.nudgeX;
    u.z += this.nudgeZ;
    const damp = Math.exp(-dt * 7);
    this.nudgeX *= damp;
    this.nudgeZ *= damp;
    this.collideTraffic();
    this.collidePlayer(player, this.controllers.activeMode);
    this.collidePeds();
    this.collideWalls();
    this.model.position.set(u.x, 0, u.z);
    this.model.rotation.y = u.heading;
    this.placeBanner(camera);
  }
}

export { SpeederSystem };
