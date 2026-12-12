import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';

// js/player-character.js
// The player on foot (assets/violet/violet.glb by default), animated by the clips in the version config. An FBX
// entry loads that clip and retargets it onto the character's rig; an empty (or "none") entry uses a matching clip
// embedded in the GLB instead, so a self-animated GLB needs no FBX files at all. A missing title clip simply means the
// title screen's opening uses the character's idle. The walk clip's forward root motion is rebased in place and the
// character's world movement stays with the person entity.

const CHARACTER_HEIGHT = 1.75;

const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _qc = new THREE.Quaternion();
const _va = new THREE.Vector3();

// Rewrite a clip authored on `sourceRoot` so it drives `targetRoot`: same world-space motion, expressed in the
// target's bone frames. The source frames the clip was authored for differ from the GLB's, so each bone's rest
// rotation (and its parent frame, for positions) is used to convert the local keys.
function retargetClip(clip, sourceRoot, targetRoot, name) {
  const copy = clip.clone();
  copy.name = name;
  const tracks = [];
  for (const track of copy.tracks) {
    const dot = track.name.lastIndexOf('.');
    if (dot === -1) continue;
    const node = track.name.slice(0, dot);
    const property = track.name.slice(dot + 1);
    const sourceBone = sourceRoot.getObjectByName(node);
    const targetBone = targetRoot.getObjectByName(node)
      || targetRoot.getObjectByName(`mixamorig${node}`)
      || targetRoot.getObjectByName(node.replace(/^mixamorig/, ''));
    if (!sourceBone || !targetBone) continue;
    if (property === 'quaternion') {
      _qc.copy(targetBone.quaternion).multiply(_qa.copy(sourceBone.quaternion).invert());
      const values = track.values;
      for (let i = 0; i < values.length; i += 4) {
        _qa.fromArray(values, i).premultiply(_qc).toArray(values, i);
      }
    } else if (property === 'position' && sourceBone.parent && targetBone.parent) {
      sourceBone.parent.getWorldQuaternion(_qa);
      targetBone.parent.getWorldQuaternion(_qb);
      _qc.copy(_qb).invert().multiply(_qa);
      const rest = sourceBone.position;
      const base = targetBone.position;
      const values = track.values;
      for (let i = 0; i < values.length; i += 3) {
        _va.set(values[i] - rest.x, values[i + 1] - rest.y, values[i + 2] - rest.z).applyQuaternion(_qc);
        values[i] = base.x + _va.x;
        values[i + 1] = base.y + _va.y;
        values[i + 2] = base.z + _va.z;
      }
    } else if (property === 'scale') {
      const base = targetBone.scale;
      const values = track.values;
      for (let i = 0; i < values.length; i += 3) {
        values[i] = base.x; values[i + 1] = base.y; values[i + 2] = base.z;
      }
    }
    track.name = `${targetBone.name}.${property}`;
    tracks.push(track);
  }
  copy.tracks = tracks;
  return copy;
}

function inPlace(clip) {
  const hips = clip.tracks.find((track) => track.name.endsWith('Hips.position'));
  if (hips) {
    const z0 = hips.values[2];
    for (let i = 2; i < hips.values.length; i += 3) hips.values[i] = z0;
  }
  return clip;
}

class PlayerCharacter {
  constructor(parent, assets = {}) {
    this.parent = parent;
    this.assets = assets;
    this.model = null;
    this.mixer = null;
    this.idle = null;
    this.walk = null;
    this.idleTurn = null;
    this.jump = null;
    this.titleAction = null;
    this.danceAction = null;
    this.punchAction = null;
    this.introActions = [];
    this.introIndex = 0;
    this.introTime = 0;
    this.introActionWeights = [];
    this.danceClip = null;
    this.walkWeight = 0;
    this.jumpWeight = 0;
    this.titleWeight = 0;
    this.airborne = false;
    this.turnWeight = 0;
    this.turnRunning = false;
    this.intro = false;
    this.idleTime = 0;
    this.nextTurn = 4 + Math.random() * 4;
    this.loaded = false;
    this.seed = 4.2;
    this.phase = 0;
    this.feet = [{ px: 0, py: 0, pz: 0 }, { px: 0, py: 0, pz: 0 }];
    this._footPos = new THREE.Vector3();
    this.ready = this.load();
  }

  async load() {
    try {
      const asset = (path, fallback) => new URL(path || fallback, document.baseURI).href;
      const character = this.assets || {};
      const animations = character.animations || {};
      const declared = (key) => (typeof animations[key] === 'string' ? animations[key].trim() : '');
      const wantsFile = (key) => {
        const source = declared(key);
        return source !== '' && source.toLowerCase() !== 'none';
      };
      const clipKeys = ['walk', 'idle', 'idleTurn', 'jump', 'title', 'dance', 'punch'];
      const [gltf, ...fbx] = await Promise.all([
        new GLTFLoader().loadAsync(asset(character.glb, './assets/violet/violet.glb')),
        ...clipKeys.map((key) => (wantsFile(key)
          ? new FBXLoader().loadAsync(asset(declared(key), ''))
          : Promise.resolve(null)))
      ]);
      const sources = Object.fromEntries(clipKeys.map((key, i) => [key, fbx[i]]));
      const embedded = gltf.animations || [];
      const embeddedClip = (key) => {
        const pick = (test) => embedded.find((clip) => test(clip.name || '')) || null;
        if (key === 'idle') return pick((name) => /idle/i.test(name) && !/turn/i.test(name));
        if (key === 'walk') return pick((name) => /walk/i.test(name) && !/cat.?walk/i.test(name));
        if (key === 'idleTurn') return pick((name) => /turn/i.test(name));
        if (key === 'jump') return pick((name) => /jump/i.test(name)) || pick((name) => /fall|fly/i.test(name));
        if (key === 'title') return pick((name) => /(cat.?walk|title|intro)/i.test(name));
        if (key === 'dance') return pick((name) => /dance/i.test(name));
        if (key === 'punch') return pick((name) => /punch|combo/i.test(name));
        return null;
      };
      const clipFor = (key) => {
        const group = sources[key];
        if (group && group.animations && group.animations.length) {
          const clip = key === 'dance' ? group.animations[0] : inPlace(group.animations[0]);
          return retargetClip(clip, group, model, key);
        }
        const own = embeddedClip(key);
        return own ? own.clone() : null;
      };
      const model = gltf.scene;
      model.name = 'Violet';
      model.traverse((o) => {
        if (o.isLight || o.isCamera) o.removeFromParent();
      });

      // The GLB is authored in metres: scale it to human height and stand it on the entity origin.
      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      model.scale.multiplyScalar(CHARACTER_HEIGHT / Math.max(0.01, size.y));

      const rig = new THREE.Group();
      rig.name = 'VioletRig';
      rig.add(model);
      rig.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(rig);
      const center = bounds.getCenter(new THREE.Vector3());
      rig.position.set(-center.x, -bounds.min.y, -center.z);
      rig.updateMatrixWorld(true);

      model.traverse((o) => {
        if (!o.isMesh) return;
        const materials = Array.isArray(o.material) ? o.material : [o.material];
        o.castShadow = materials.every((m) => m && !m.transparent);
        o.receiveShadow = true;
        if (o.isSkinnedMesh) o.frustumCulled = false;
      });

      this.mixer = new THREE.AnimationMixer(model);
      const clips = Object.fromEntries(clipKeys.map((key) => [key, clipFor(key)]));
      if (!clips.walk && !clips.idle) throw new Error('no walk or idle clip in the GLB or version config');
      if (!clips.walk) {
        clips.walk = clips.idle.clone();
        clips.walk.name = 'WalkFallback';
      }
      if (!clips.idle) {
        clips.idle = clips.walk.clone();
        clips.idle.name = 'IdleFallback';
      }
      this.walk = this.mixer.clipAction(clips.walk);
      this.idle = this.mixer.clipAction(clips.idle);
      this.idleTurn = clips.idleTurn ? this.mixer.clipAction(clips.idleTurn) : null;
      this.jump = clips.jump ? this.mixer.clipAction(clips.jump) : null;
      this.titleAction = clips.title ? this.mixer.clipAction(clips.title) : null;
      this.danceAction = clips.dance ? this.mixer.clipAction(clips.dance) : null;
      this.punchAction = clips.punch ? this.mixer.clipAction(clips.punch) : null;
      this.danceClip = clips.dance || null;
      this.walk.play();
      this.idle.play();
      this.walk.setEffectiveWeight(0);
      this.idle.setEffectiveWeight(1);
      if (this.idleTurn) {
        this.idleTurn.setLoop(THREE.LoopOnce, 1);
        this.idleTurn.clampWhenFinished = true;
        this.idleTurn.setEffectiveWeight(0);
      }
      if (this.jump) {
        this.jump.setLoop(THREE.LoopOnce, 1);
        this.jump.clampWhenFinished = true;
        this.jump.setEffectiveWeight(0);
      }
      if (this.titleAction) {
        this.titleAction.setLoop(THREE.LoopRepeat, Infinity);
        this.titleAction.play();
        this.titleAction.setEffectiveWeight(0);
      }
      // The title screen plays its clips in turn: title (catwalk) → dance → punch combo, then around again.
      this.introActions = [this.titleAction, this.danceAction, this.punchAction].filter(Boolean);
      this.introActionWeights = this.introActions.map(() => 0);
      for (const action of this.introActions) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
        action.setEffectiveWeight(0);
      }
      this.mixer.addEventListener('finished', (event) => {
        if (event.action === this.idleTurn) this.turnRunning = false;
      });
      this.leftFoot = model.getObjectByName('mixamorigLeftFoot') || model.getObjectByName('LeftFoot');
      this.rightFoot = model.getObjectByName('mixamorigRightFoot') || model.getObjectByName('RightFoot');
      this.model = rig;
      this.parent.add(rig);
      this.loaded = true;
      return true;
    } catch (error) {
      console.warn('[violet] character did not load', error);
      return false;
    }
  }

  // The title screen's opening: Violet plays her title animation for the dialogue, then settles back into her idle.
  playIntro() {
    if (!this.loaded || !this.introActions.length) return;
    this.intro = true;
    this.introIndex = 0;
    this.introTime = 0;
    this.introActionWeights = this.introActions.map(() => 0);
    for (const action of this.introActions) action.stop();
    const first = this.introActions[0];
    first.reset();
    first.play();
  }

  stopIntro() {
    this.intro = false;
  }

  // A standalone copy of Violet for the wreck cutscene, dancing in its own little scene.
  createDancer() {
    if (!this.loaded || !this.danceClip) return null;
    const object = cloneSkeleton(this.model);
    const mixer = new THREE.AnimationMixer(object);
    const action = mixer.clipAction(this.danceClip);
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.play();
    return { object, mixer, action };
  }

  startIdleTurn() {
    if (!this.idleTurn) return;
    this.idleTurn.reset();
    this.idleTurn.setLoop(THREE.LoopOnce, 1);
    this.idleTurn.clampWhenFinished = true;
    this.idleTurn.play();
    this.turnRunning = true;
    this.idleTime = 0;
    this.nextTurn = 8 + Math.random() * 10;
  }

  update(dt, speed, airborne = false) {
    if (!this.loaded) return;
    if (airborne && !this.airborne && this.jump) {
      this.jump.reset();
      this.jump.time = 0.4;
      this.jump.setEffectiveTimeScale(1.1);
      this.jump.play();
      this.turnRunning = false;
      this.idleTime = 0;
    }
    this.airborne = airborne;
    this.jumpWeight += (((airborne && this.jump) ? 1 : 0) - this.jumpWeight) * Math.min(1, dt * (airborne ? 16 : 9));
    const moving = Math.abs(speed) > 0.12;
    this.walkWeight += ((moving ? 1 : 0) - this.walkWeight) * Math.min(1, dt * 8);
    if (moving) {
      this.turnRunning = false;
      this.turnWeight += (0 - this.turnWeight) * Math.min(1, dt * 10);
      this.idleTime = 0;
    } else {
      this.turnWeight += ((this.turnRunning ? 1 : 0) - this.turnWeight) * Math.min(1, dt * 5);
      if (!this.turnRunning && !airborne && !this.intro && this.idleTurn) {
        this.idleTime += dt;
        if (this.idleTime >= this.nextTurn) this.startIdleTurn();
      }
    }
    const introActive = this.intro && this.introActions.length > 0;
    if (introActive) {
      this.introTime += dt;
      const current = this.introActions[this.introIndex];
      const duration = current.getClip().duration || 1;
      if (this.introTime >= Math.max(0.4, duration - 0.25)) {
        this.introIndex = (this.introIndex + 1) % this.introActions.length;
        this.introTime = 0;
        const next = this.introActions[this.introIndex];
        next.reset();
        next.play();
      }
      this.introActionWeights = this.introActionWeights.map((weight, index) => {
        const target = index === this.introIndex ? 1 : 0;
        return weight + (target - weight) * Math.min(1, dt * 6);
      });
    }
    this.titleWeight += ((introActive ? 1 : 0) - this.titleWeight) * Math.min(1, dt * 5);
    const normal = 1 - this.titleWeight;
    const jumpWeight = this.jump ? this.jumpWeight : 0;
    const groundWeight = (1 - jumpWeight) * normal;
    const walking = this.walkWeight;
    this.walk.setEffectiveWeight(walking * groundWeight);
    this.idle.setEffectiveWeight((1 - walking) * (1 - this.turnWeight) * groundWeight);
    if (this.idleTurn) this.idleTurn.setEffectiveWeight(this.turnWeight * groundWeight);
    if (this.jump) this.jump.setEffectiveWeight(jumpWeight * normal);
    this.introActions.forEach((action, index) => {
      action.setEffectiveWeight(this.titleWeight * (this.introActionWeights[index] || 0));
    });
    const rate = 0.5 + Math.min(1.1, (Math.abs(speed) / 4.4) * 0.7);
    this.walk.timeScale = speed < 0 ? -rate : rate;
    this.mixer.update(dt);

    // Where the feet are (for the footstep audio), and the gait phase it times them by.
    this.parent.updateMatrixWorld(true);
    if (this.leftFoot) {
      this.leftFoot.getWorldPosition(this._footPos);
      this.feet[0].px = this._footPos.x; this.feet[0].py = this._footPos.y; this.feet[0].pz = this._footPos.z;
    }
    if (this.rightFoot) {
      this.rightFoot.getWorldPosition(this._footPos);
      this.feet[1].px = this._footPos.x; this.feet[1].py = this._footPos.y; this.feet[1].pz = this._footPos.z;
    }
    const duration = this.walk.getClip().duration || 1;
    this.phase = (this.walk.time / duration) * Math.PI * 4;
  }
}

export { PlayerCharacter };
