import * as THREE from 'three/webgpu';
import { pass, mrt, output, normalView, positionView, metalness, roughness, vec2, smoothstep } from 'three/tsl';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { createPostProcessing } from './post-processing.js';
import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js';
import { getLocationLabel, isTypingInField, blockAt, CITY_BOUNDS, TELEPORT_LOCATIONS } from './city-config.js';
import { buildCityGrid } from './city-grid.js';
import { buildSurroundings } from './surroundings.js';
import { buildLandmarks } from './landmarks.js';
import { buildCityBlocks } from './buildings.js';
import { buildTowers } from './towers.js';
import { buildStreetDetails } from './street-details.js';
import { createTrafficSystem, createHighwayTraffic } from './traffic.js';
import { createStreetcars } from './streetcars.js';
import { buildRoadPaint } from './road-paint.js';
import { ThirdPersonControllerManager } from './controllers.js';
import { TouchControls } from './touch-controls.js';
import { GamepadControls } from './gamepad-controls.js';
import { CameraSystem, CAMERA_PRESETS } from './cameras.js';
import { LightingSystem } from './lighting.js';
import { CityMapSystem } from './city-map.js';
import { setupSceneCulling, updateSceneCulling } from './scene-culling.js';
import { CityAudioSystem } from './audio-system.js';
import { createRouteFinder } from './route-finder.js';
import { GigSystem } from './gigs.js';
import { GigWorld } from './gig-world.js';
import { GigHud } from './gig-hud.js';
import { CarEffects } from './car-effects.js';
import { WeatherSystem } from './weather.js';
import { buildCranes } from './cranes.js';
import { buildSpeedBumps } from './speed-bumps.js';
import { createWaterSplash } from './water-splash.js';
import { loadPlayerCar } from './player-car.js';
import { ActionFX } from './action-fx.js';
import { ActionAudio } from './action-audio.js';
import { CombatSystem } from './combat.js';
import { PoliceSystem } from './police.js';
import { loadImportedCars } from './imported-cars.js';
import { SpeederSystem } from './speeder.js';
import { OpeningScene } from './opening.js';
import { DanceCutscene } from './cutscene-dance.js';
import { loadVersionConfig } from './version-config.js';

// js/main.js
// Main entry point for downtown Toronto in Three.js WebGPURenderer & TSL (three.js dev, see index.html)

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
const highlightText = (text) => escapeHtml(text).replace(/\{([^}]+)\}/g, '<span class="welcome-pink">$1</span>');
const plainText = (text) => String(text).replace(/[{}]/g, '');

// Version config (js/version-config.js): the title screen's text, with {braces} drawn in the pink accent.
function applyVersionText(version) {
  const overlay = document.getElementById('loading-overlay');
  const heading = overlay?.querySelector('.welcome h1');
  const credits = overlay ? [...overlay.querySelectorAll('.welcome-credit')] : [];
  const title = String(version.title || 'VIOLET.');
  const name = plainText(title).replace(/\.$/, '');
  if (heading) heading.textContent = title;
  document.title = name || 'VIOLET';
  overlay?.setAttribute('aria-label', `Welcome to ${name}`);
  document.getElementById('loading-track')?.setAttribute('aria-label', `Loading ${name}`);
  if (credits[0] && version.subtitle) credits[0].innerHTML = highlightText(version.subtitle);
  if (credits[1] && version.tagline) credits[1].innerHTML = highlightText(version.tagline);
}

async function initApp() {
  window.__violetStarted = true;
  const bootError = document.getElementById('boot-error');
  const bootDetail = document.getElementById('boot-error-detail');
  if (bootDetail) bootDetail.textContent = '';
  if (bootError) bootError.hidden = true;

  const params = new URLSearchParams(window.location.search);
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  // Lite mode: lower internal resolution, no shadows, no SSR/GTAO/bloom chain and lighter city detail.
  // iPhones default to it (?lite=0 opts out, ?lite=1 forces it anywhere).
  const liteParam = params.get('lite');
  const lite = liteParam === '1' || (isIOS && liteParam !== '0');

  const version = await loadVersionConfig();
  applyVersionText(version);
  const container = document.getElementById('canvas-container');
  const loadingOverlay = document.getElementById('loading-overlay');
  const loadingTrack = loadingOverlay ? loadingOverlay.querySelector('.loading-track') : null;
  const loadingFill = document.getElementById('loading-progress');
  const welcomeVeil = document.getElementById('welcome-veil');
  const startDriving = document.getElementById('start-drive');
  const titleSong = document.getElementById('title-song');

  // The title screen's progress: the bar eases toward each boot stage, then creeps toward the next.
  let loadTarget = 0, loadShown = 0, loadSince = performance.now(), loadFrame = 0, loadReady = false;
  let gameplayStarted = false;
  let opening = null;

  const setLoadingProgress = (p) => {
    loadTarget = Math.max(loadTarget, Math.min(1, Math.max(0, p)));
    loadSince = performance.now();
  };

  function drawLoading() {
    const pct = Math.floor(loadShown * 100);
    if (loadingFill) loadingFill.style.width = `${(loadShown * 100).toFixed(1)}%`;
    if (loadingTrack) loadingTrack.setAttribute('aria-valuenow', String(pct));
    if (welcomeVeil) welcomeVeil.style.opacity = (0.94 - 0.54 * loadShown).toFixed(3);
  }

  function animateLoading(now) {
    if (loadReady) return;
    const ceiling = loadTarget + (0.97 - loadTarget) * 0.75 * (1 - Math.exp(-(now - loadSince) / 7000));
    loadShown += (Math.max(loadShown, ceiling) - loadShown) * 0.06;
    drawLoading();
    loadFrame = requestAnimationFrame(animateLoading);
  }

  // The title theme. Browsers refuse audio before a gesture, so if the first attempt is blocked it starts on the
  // next click or key press; leaving the title screen stops it.
  function playTitleSong() {
    if (!titleSong) return;
    titleSong.volume = 0.5;
    const resume = () => {
      titleSong.play().catch(() => {});
      window.removeEventListener('pointerdown', resume);
      window.removeEventListener('keydown', resume);
    };
    const played = titleSong.play();
    if (played) played.catch(() => {
      window.addEventListener('pointerdown', resume, { once: true });
      window.addEventListener('keydown', resume, { once: true });
    });
  }

  function titleReady() {
    if (loadReady) return;
    loadReady = true;
    cancelAnimationFrame(loadFrame);
    loadShown = 1;
    drawLoading();
    loadingOverlay?.classList.add('ready');
    playTitleSong();
    if (startDriving) {
      startDriving.disabled = false;
      if (!opening || !opening.start()) startDriving.focus();
    }
  }

  function startDrive() {
    if (!startDriving || startDriving.disabled || !loadReady) return;
    titleSong?.pause();
    opening?.stop();
    controllerManager.syncPersonVisibility();
    gameplayStarted = true;
    loadingOverlay?.classList.add('leaving');
    window.setTimeout(() => loadingOverlay?.classList.add('hidden'), 700);
    startDriving.blur();
    audioSystem.ready = true;
    // Hand the atmosphere back to the normal timed auto cycle, continuing from the title's current phase.
    setAutoTime(true, Math.max(0, autoTimes.indexOf(lightingSystem.activePresetId)));
  }
  startDriving?.addEventListener('click', startDrive);
  loadFrame = requestAnimationFrame(animateLoading);

  // The reaction cutscene: one of the player's shots blew a car up. Instead of a video it shows a live view of
  // Violet dancing (cutscene-dance.js); any key dismisses it so the drive can carry on.
  const cutscene = document.getElementById('cutscene');
  const cutsceneCanvas = document.getElementById('cutscene-canvas');
  let danceCutscene = null;
  let cutscenePlaying = false;
  let cutsceneTimer = 0;
  function hideCutscene() {
    cutscenePlaying = false;
    window.clearTimeout(cutsceneTimer);
    cutscene?.classList.remove('is-visible');
    cutscene?.setAttribute('aria-hidden', 'true');
    danceCutscene?.stop();
  }
  function playCutscene() {
    if (!cutscene || !danceCutscene || cutscenePlaying) return;
    cutscenePlaying = true;
    cutscene.classList.add('is-visible');
    cutscene.setAttribute('aria-hidden', 'false');
    danceCutscene.start();
    window.clearTimeout(cutsceneTimer);
    cutsceneTimer = window.setTimeout(hideCutscene, 12000);
  }
  // Submissions for viewer-made clips. Point these at the real inbox (or a form URL) when it exists.
  const WTF_SUBMIT_EMAIL = 'wtf@violet.example';
  const WTF_SUBMIT_URL = '';
  const wtfDialog = document.getElementById('wtf-dialog');
  const wtfForm = document.getElementById('wtf-form');
  const wtfUrl = document.getElementById('wtf-url');
  const wtfContact = document.getElementById('wtf-contact');
  const wtfStatus = document.getElementById('wtf-status');
  const wtfOpen = document.getElementById('wtf-open');
  const wtfClose = document.getElementById('wtf-close');
  const wtfMailto = (body) => `mailto:${WTF_SUBMIT_EMAIL}?subject=${encodeURIComponent('WTF Video submission')}&body=${encodeURIComponent(body)}`;
  const wtfEmail = document.getElementById('wtf-email');
  const wtfEmailClip = document.getElementById('wtf-email-clip');
  if (wtfEmail) {
    wtfEmail.textContent = WTF_SUBMIT_EMAIL;
    wtfEmail.href = wtfMailto('Please attach your 3-second WTF video to this email.');
  }
  if (wtfEmailClip) wtfEmailClip.href = wtfMailto('Please attach your 3-second WTF video to this email.');
  wtfOpen?.addEventListener('click', () => {
    if (!wtfDialog || wtfDialog.open) return;
    danceCutscene?.stop();
    window.clearTimeout(cutsceneTimer);
    if (wtfStatus) wtfStatus.textContent = '';
    wtfDialog.showModal();
    wtfUrl?.focus();
  });
  wtfClose?.addEventListener('click', () => wtfDialog?.close());
  wtfDialog?.addEventListener('click', (event) => {
    if (event.target === wtfDialog) wtfDialog.close();
  });
  wtfDialog?.addEventListener('close', () => {
    if (cutscenePlaying) hideCutscene();
  });
  wtfForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const videoUrl = wtfUrl?.value.trim() || '';
    let parsed;
    try {
      parsed = new URL(videoUrl);
    } catch { /* reported below */ }
    if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
      if (wtfStatus) wtfStatus.textContent = 'Enter a full http(s) link to your video.';
      wtfUrl?.focus();
      return;
    }
    const contact = wtfContact?.value.trim() || '';
    const body = [`Video link: ${parsed.href}`, contact ? `Contact: ${contact}` : '', 'WTF Video submission (3 seconds).'].filter(Boolean).join('\n');
    if (WTF_SUBMIT_URL) {
      const target = new URL(WTF_SUBMIT_URL, window.location.href);
      target.searchParams.set('video', parsed.href);
      if (contact) target.searchParams.set('email', contact);
      window.open(target.href, '_blank', 'noopener');
      if (wtfStatus) wtfStatus.textContent = 'Opening the submission form…';
    } else {
      window.location.href = wtfMailto(body);
      if (wtfStatus) wtfStatus.textContent = 'Opening your email app with the video link…';
    }
  });

  // Space gets the player straight back to the game.
  window.addEventListener('keydown', (event) => {
    if (event.code === 'Space' && cutscenePlaying && !wtfDialog?.open && !isTypingInField(event)) hideCutscene();
  });

  // 1. Initialize Three.js WebGPURenderer with 32-bit float reversedDepthBuffer
  // iOS Safari's WebGPU path is still crash-prone for this scene: default phones to the WebGL2 backend.
  // ?webgpu=1 opts back in, ?webgl=1 forces WebGL everywhere.
  const forceWebGL = params.get('webgl') === '1' || (isIOS && params.get('webgpu') !== '1');
  const renderer = new THREE.WebGPURenderer({
    antialias: true,
    powerPreference: 'high-performance',
    reversedDepthBuffer: true,
    forceWebGL
  });
  renderer.setPixelRatio(lite ? 0.7 : 1.0);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = !lite;
  renderer.lighting = new ClusteredLighting(256, 32, 28, 48);
  if (lite) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
  }
  container.appendChild(renderer.domElement);

  // Start-up phase timings (logged once as "[init] ...") to keep load-time regressions traceable
  let initTimings = [];
  let initMark = performance.now();
  const markInit = (label) => {
    const now = performance.now();
    initTimings.push(`${label} ${Math.round(now - initMark)}ms`);
    initMark = now;
  };

  await renderer.init();
  console.info(`[renderer] ${renderer.backend.constructor.name}${forceWebGL ? ' (forced via ?webgl=1)' : ''}`);
  markInit('renderer');

  // 2. Build Scene & Physical Atmospheric Sky / PMREM IBL / 4096x4096 Shadow Lighting
  const scene = new THREE.Scene();
  const lightingSystem = new LightingSystem(scene, renderer);
  markInit('lighting');

  // (the other project's civilian cars, fetched while the city is built)
  const importedCarsPromise = loadImportedCars();

  // 3. Build Toronto's Geography, Iconic Landmarks, Blocks, Towers, Street Details & Traffic
  const cityGrid = buildCityGrid(scene);
  markInit('cityGrid');
  const surroundings = lite ? { colliders: [] } : buildSurroundings(scene);
  markInit('surroundings');
  const { colliders: landmarkColliders } = buildLandmarks(scene);
  markInit('landmarks');
  const cityBlocks = buildCityBlocks(scene);
  markInit('blocks');
  const towers = buildTowers(scene);
  if (!lite) buildCranes(scene); // (the skyline's tower cranes)
  markInit('towers');
  const allColliders = [...landmarkColliders, ...cityBlocks.colliders, ...towers.colliders, ...surroundings.colliders, ...(cityGrid.colliders || [])];

  const streetDetails = buildStreetDetails(scene);
  markInit('streetDetails');
  // Buildings turned along non-grid streets have oriented colliders whose world bounds reach past their lots: they stay
  // inside the property line anyway, so the road network (lanes & sidewalks) doesn't need them
  const importedCars = await importedCarsPromise;
  const trafficSystem = createTrafficSystem(scene, cityGrid.sidewalks, [
    ...cityGrid.footprints,
    ...streetDetails.footprints,
    ...allColliders.filter((c) => !c.obb)
  ]);
  markInit('traffic');
  const highwayTraffic = lite ? { update() {} } : createHighwayTraffic(scene, cityGrid.highwayLanes);
  const streetcars = lite ? { group: new THREE.Group(), update() {} } : createStreetcars(scene, trafficSystem);
  buildRoadPaint(scene, trafficSystem.network);
  markInit('roadPaint');

  // 4. Initialize Third-Person Controllers (Person, Car, Cyclist, Helicopter) & Multi-Camera System
  const controllerManager = new ThirdPersonControllerManager(scene, allColliders, version);
  // Angled speed-bump ramps on Yonge St; taken fast they launch the car into its airborne physics.
  controllerManager.speedBumps = buildSpeedBumps(scene);
  const waterSplash = createWaterSplash(scene);
  const SELECTABLE_MODES = ['person', 'car', 'helicopter'];
  const playerCharacterReady = controllerManager.playerCharacterReady;
  // The player's car as a detailed model (player-car.js); the lofted one stays if it can't be fetched
  await loadPlayerCar(controllerManager.entities.car, version.car);
  await playerCharacterReady;
  opening = new OpeningScene({ controllers: controllerManager, traffic: trafficSystem, streetcars, version });
  // The wreck reaction: a live dance of a clone of the player character in the cutscene panel
  const dancer = controllerManager.entities.person.character.createDancer();
  danceCutscene = cutsceneCanvas && dancer ? new DanceCutscene({ canvas: cutsceneCanvas, dancer, forceWebGL }) : null;
  // Reuse teleport placement so saved players return at rest, close to their last positions.
  try {
    const saved = JSON.parse(localStorage.getItem('toronto-player-state'));
    if (saved?.version === 1) {
      for (const mode of Object.keys(controllerManager.entities)) {
        const p = saved.entities?.[mode];
        if (!p || ![p.x, p.y, p.z, p.heading].every(Number.isFinite)) continue;
        controllerManager.setMode(mode);
        controllerManager.teleportActiveTo(p.x, p.z, p.heading, p.y);
      }
      controllerManager.setMode(SELECTABLE_MODES.includes(saved.activeMode) ? saved.activeMode : 'car');
    }
  } catch { /* Missing or unavailable storage does not prevent playing. */ }

  function savePlayerState() {
    try {
      const entities = Object.fromEntries(Object.entries(controllerManager.entities).map(([mode, entity]) => [mode, {
        x: entity.position.x, y: entity.position.y, z: entity.position.z, heading: entity.heading
      }]));
      localStorage.setItem('toronto-player-state', JSON.stringify({ version: 1, activeMode: controllerManager.activeMode, entities }));
    } catch { /* Storage may be disabled or full. */ }
  }

  // Toronto Hustle: the game played on the city (gigs.js), what it looks like in the streets (gig-world.js) and on
  // screen (gig-hud.js). Its events also ring the audio system's chimes
  let storage = null;
  try { storage = window.localStorage; } catch { /* Progress isn't kept where storage is unavailable. */ }
  const gigSounds = { accept: 'accept', boarded: 'boarded', arrived: 'tick', complete: 'cash', late: 'late', style: 'style', ring: 'ring', raccoon: 'raccoon', rank: 'rank' };
  let gigWorld = null;
  let gigHud = null;
  let audioSystem = null;
  let police = null;
  const routeFinder = createRouteFinder(trafficSystem.network);
  const gigs = new GigSystem({
    routeFinder,
    controllers: controllerManager,
    traffic: trafficSystem,
    storage,
    // (the tours' rings hang clear of every roof around them)
    roofAt: (x, z, r) => {
      let top = 0;
      for (const c of controllerManager.nearColliders(x, z, r)) {
        if (c.maxY > top && x + r > c.minX && x - r < c.maxX && z + r > c.minZ && z - r < c.maxZ) top = c.maxY;
      }
      return top;
    },
    onEvent: (type, data) => {
      gigWorld?.onEvent(type, data);
      gigHud?.onEvent(type, data);
      const sound = type === 'fail' ? (data.reason === 'left' ? 'late' : 'fail') : type === 'hit' ? null : gigSounds[type];
      if (sound) audioSystem?.chime(sound);
    }
  });
  // (raccoons sit in the open: clear of every building & landmark around them)
  gigs.placeRaccoons((x, z, r) => {
    for (const c of controllerManager.nearColliders(x, z, r)) {
      if (x + r > c.minX && x - r < c.maxX && z + r > c.minZ && z - r < c.maxZ) return false;
    }
    return true;
  });
  gigWorld = new GigWorld(scene, gigs);
  // Skid marks, tyre smoke & engine smoke from the player's car (car-effects.js)
  const carEffects = new CarEffects(scene);
  // Clear skies, rain or snow (weather.js)
  const weather = new WeatherSystem(scene, lightingSystem);

  const cameraSystem = new CameraSystem(renderer.domElement, controllerManager);
  const touchControls = new TouchControls(controllerManager);
  const soundButton = document.getElementById('btn-sound');
  audioSystem = new CityAudioSystem({ controllerManager, trafficSystem, highwayTraffic, streetDetails }, {
    onStateChange: updateSoundButton
  });
  // Crashes are heard (audio-system.js) and felt by whoever is riding along (gigs.js)
  for (const system of audioSystem.collisionSystems) {
    system.setCollisionListener?.((impact) => {
      audioSystem.onCollision(impact);
      gigs.onCollision(impact);
      // (and jolt the camera when it is the player's)
      const me = controllerManager.getActiveEntity();
      if (impact.a !== me && impact.b !== me) return;
      cameraSystem.shake((impact.speed - 2) / 16);
      // (and what the police make of it, police.js: running somebody down, or driving into one of theirs)
      const other = impact.a === me ? impact.b : impact.a;
      if (!police || !other || controllerManager.activeMode !== 'car') return;
      if (other.rig && impact.speed > 4) police.crime('pedestrian', 12, impact.x, impact.z);
      else if (other.isNYPD && impact.speed > 3.5) police.crime('ram', 10, impact.x, impact.z);
    });
  }

  // The armed car & the police it brings down on itself: the turret's guns & rockets and what they do to the city
  // (combat.js), how that looks & sounds (action-fx.js, action-audio.js), the wanted level and the pursuit (police.js)
  const groundAt = (x, z) => (blockAt(x, z) ? 0.22 : 0);
  const actionFx = new ActionFX(scene, groundAt);
  const actionAudio = new ActionAudio(audioSystem);
  const combat = new CombatSystem({
    scene, controllers: controllerManager, traffic: trafficSystem, cameraSystem, fx: actionFx, audio: actionAudio, groundAt,
    onCrime: (kind, heat, x, z) => police.crime(kind, heat, x, z),
    onPlayerWrecked: () => police.clear()
  });
  police = new PoliceSystem({
    scene, controllers: controllerManager, traffic: trafficSystem, routeFinder, cameraSystem, combat, fx: actionFx, audio: actionAudio,
    onEvent: (type, data) => {
      if (type === 'collision') {
        audioSystem.onCollision(data);
        if (data.a === controllerManager.getActiveEntity()) {
          cameraSystem.shake((data.speed - 2) / 14);
          gigs.onCollision(data);
        }
      } else if (type === 'stars') {
        const notes = ['Lose them: get out of their sight', 'More cruisers are on their way', 'They are shooting now', 'Every cruiser downtown is after you', 'Good luck'];
        gigHud?.toast(`Wanted ${'★'.repeat(data.stars)}`, 'bad', notes[data.stars - 1]);
        actionAudio.jingle(Array.from({ length: data.stars }, (_, i) => [i * 0.09, 660 + i * 110, 0.16, 0.1, 'square']));
      } else if (type === 'evaded') {
        const reward = data.stars * 150;
        gigs.earn(reward, 'evaded');
        gigHud?.showPayout('Evaded', `+$${reward}`, `${data.stars}-star pursuit shaken off`, data.stars, 'good');
        actionAudio.jingle([[0, 523, 0.14], [0.12, 659, 0.14], [0.24, 784, 0.3]]);
      } else if (type === 'busted') {
        const fine = Math.min(gigs.cash, data.stars * 150);
        if (gigs.job) gigs.fail('abandoned');
        if (fine) gigs.spend(fine);
        controllerManager.restartCar();
        cameraSystem.resetForTeleport();
        gigHud?.showPayout('Busted', fine ? `−$${fine}` : '$0', 'The car is back where the shift began', data.stars, 'bad', 4.2);
        actionAudio.jingle([[0, 392, 0.2], [0.2, 311, 0.2], [0.4, 233, 0.5]]);
      } else if (type === 'cruiser') {
        gigHud?.toast('Cruiser destroyed', 'bad', `${data.count} so far`);
      }
    }
  });
  combat.police = police;
  const STOLEN_AUTO_REWARD = 250;
  const speeder = new SpeederSystem({
    scene, routeFinder, controllers: controllerManager, traffic: trafficSystem, combat, fx: actionFx, models: importedCars,
    onCaught: () => {
      gigs.earn(STOLEN_AUTO_REWARD, 'stolen auto');
      gigHud?.showPayout('Stolen auto caught', `+$${STOLEN_AUTO_REWARD}`, 'Auto theft interrupted', 0, 'good', 2.4);
      actionAudio.jingle([[0, 523, 0.14], [0.12, 659, 0.14], [0.24, 784, 0.3]]);
    },
    onDestroyed: () => playCutscene()
  });
  combat.speeder = speeder;
  function updateSoundButton() {
    if (!soundButton) return;
    soundButton.disabled = !audioSystem.supported;
    soundButton.setAttribute('aria-pressed', String(audioSystem.enabled));
    soundButton.setAttribute('aria-label', audioSystem.enabled ? 'Mute sound' : 'Enable sound');
    soundButton.title = audioSystem.supported ? `${audioSystem.enabled ? 'Mute' : 'Enable'} sound [N]` : 'Web Audio is unavailable';
    soundButton.querySelector('use').setAttribute('href', audioSystem.enabled ? '#i-sound' : '#i-sound-off');
  }
  soundButton?.addEventListener('click', () => audioSystem.setEnabled(!audioSystem.enabled));
  updateSoundButton();
  // pagehide also covers navigation away on mobile; preserve the context across back-forward cache restores.
  window.addEventListener('pagehide', (event) => {
    savePlayerState();
    if (!event.persisted) audioSystem.dispose();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) savePlayerState(); });
  markInit('controllers');

  // Island-wide static geometry: chunk & distance-cull the small props, shadow stand-ins for the big casters
  // (scene-culling.js)
  const cullingRoots = ['CityGrid', 'CityBlocks', 'Towers', 'StreetDetails', 'Landmarks', 'Surroundings']
    .map((name) => scene.getObjectByName(name))
    .filter(Boolean);
  setupSceneCulling(scene, cullingRoots, lightingSystem.sunLight.shadow);
  markInit('culling');

  // Small InstancedMeshes (<= 1000 instances) keep their matrices in uniform buffers that three.js
  // re-uploads on every draw of every pass (~2.5 MB/frame with the shadow cascades, stalling the GPU queue).
  // Storage attributes are only uploaded when instanceMatrix.needsUpdate is set.
  scene.traverse((object) => {
    if (object.isInstancedMesh) {
      object.instanceMatrix = new THREE.StorageInstancedBufferAttribute(object.instanceMatrix.array, 16);
    }
  });

  // 5. TSL RenderPipeline with Half-Res Screen Space Reflections (SSRNode), Bloom & Filmic Toning
  //    Lite mode skips the entire chain (and its large float render targets) and draws straight to the canvas.
  let renderPipeline;
  let colorGrade;
  let aoPass = null;
  let scenePass = null;
  let sceneMRT = null;
  if (!lite) {
    // Fade out distant and matte surfaces so SSR spends its rays on visible glossy reflections.
    scenePass = pass(scene, cameraSystem.camera);
    // The multisampled colour attachments (output, normal, metalRough) only need resolving, never storing: discarding
    // them spares the GPU writing 3 x 4 samples per pixel to memory every frame (transient, memoryless attachments where
    // the browser supports them). The multisampled depth stays stored: SSR reads it.
    scenePass.renderTarget.storeMultisampledColorBuffer = false;
    const ssrFade = smoothstep(360.0, 180.0, positionView.z.negate());
    const maxSSRRoughness = 0.75;
    sceneMRT = mrt({
      output: output,
      normal: normalView,
      metalRough: vec2(roughness.lessThan(maxSSRRoughness).select(metalness.mul(ssrFade), 0), roughness)
    });
    sceneMRT.setBlendMode('normal', new THREE.BlendMode(THREE.MaterialBlending));
    sceneMRT.setBlendMode('metalRough', new THREE.BlendMode(THREE.MaterialBlending));
    scenePass.setMRT(sceneMRT);

    const scenePassColor = scenePass.getTextureNode('output');
    const scenePassDepth = scenePass.getTextureNode('depth');
    const scenePassNormal = scenePass.getTextureNode('normal');
    const scenePassMetalRough = scenePass.getTextureNode('metalRough');

    const ssrPass = ssr(scenePassColor, scenePassDepth, scenePassNormal, {
      metalnessNode: scenePassMetalRough.r,
      roughnessNode: scenePassMetalRough.g,
      camera: cameraSystem.camera
    });
    ssrPass.resolutionScale = 0.5;
    ssrPass.blurQuality = 1;
    ssrPass.maxDistance.value = 42;
    ssrPass.thickness.value = 0.85;
    // Fewer coarse steps, then refine detected hits to keep reflection edges precise.
    ssrPass.quality.value = 0.25;
    ssrPass.binaryRefine = true;
    ssrPass.intensity.value = 0.50;
    ssrPass.screenEdgeFadeBlack = true;

    // Roughness mip blur must not spread reflections back onto matte or nonreflective surfaces.
    const reflectionMask = scenePassMetalRough.r.greaterThan(0).select(smoothstep(maxSSRRoughness, 0.55, scenePassMetalRough.g), 0);
    const reflections = ssrPass.mul(reflectionMask);
    // Ground-truth ambient occlusion from the scene pass's own depth & normals, at half resolution
    aoPass = ao(scenePassDepth, scenePassNormal, cameraSystem.camera);
    aoPass.resolutionScale = 0.5;
    aoPass.radius.value = 1.6; // metres: the foot of a wall, the underside of a car, a doorway
    aoPass.distanceFallOff.value = 0.8;
    aoPass.thickness.value = 1.2;
    aoPass.samples.value = 8;
    colorGrade = createPostProcessing(renderer, scenePassColor, reflections, scenePassNormal, scenePassDepth, aoPass.getTextureNode());
    renderPipeline = new THREE.RenderPipeline(renderer, colorGrade.outputNode);
  } else {
    colorGrade = {
      applyPreset() {},
      snowCover: { value: 0 },
      snowUp: { value: new THREE.Vector3(0, 1, 0) },
      snowAmbient: { value: 0 },
      speed: { value: 0 }
    };
    renderPipeline = {
      render: () => renderer.render(scene, cameraSystem.camera)
    };
  }

  // 6. Wire UI Controls (Strictly using safe DOM APIs: textContent, classList, addEventListener)
  const modeButtons = document.querySelectorAll('[data-mode]');
  const cameraButtons = document.querySelectorAll('[data-camera]');
  const timeButtons = document.querySelectorAll('[data-time]');
  const autoButton = document.getElementById('time-auto');
  const autoTimes = ['midday', 'golden', 'twilight', 'midnight'];
  const AUTO_PHASE_SECONDS = 30;
  // The title screen runs its own prescribed atmosphere loop, on every version, starting with clear midday.
  const TITLE_PHASES = [
    { id: 'midday', seconds: 10 },
    { id: 'golden', seconds: 10 },
    { id: 'twilight', seconds: 10 },
    { id: 'midnight', seconds: 5 }
  ];
  let autoTime = false;
  let autoPhase = 0;
  let autoElapsed = 0;
  let titlePhase = 0;
  let titleElapsed = 0;
  const teleportButtons = document.querySelectorAll('[data-teleport]');
  const hudToggleBtn = document.getElementById('btn-toggle-hud');
  const modeSwitch = document.getElementById('mode-switch');
  touchControls.onAvailabilityChange = placeModeIndicator;

  const elFps = document.getElementById('hud-fps');
  const elMode = document.getElementById('hud-active-mode');
  const elCamera = document.getElementById('hud-active-camera');
  const elSpeed = document.getElementById('hud-speed');
  const elSpeedMeter = document.getElementById('hud-speed-meter');
  const elHealth = document.getElementById('hud-health');
  const elHealthMeter = document.getElementById('hud-health-meter');
  const elWrecked = document.getElementById('hud-wrecked');
  const elWreckedTime = document.getElementById('hud-wrecked-time');
  let shownHealth = -1;
  let shownWreck = -1;
  const elAltitude = document.getElementById('hud-altitude');
  const elControlsHint = document.getElementById('hud-controls-hint');
  const gamepadControls = new GamepadControls(controllerManager, cameraSystem, {
    onCycleMode: (step) => {
      selectMode(SELECTABLE_MODES[(SELECTABLE_MODES.indexOf(controllerManager.activeMode) + step + SELECTABLE_MODES.length) % SELECTABLE_MODES.length]);
    },
    onCycleCamera: cycleCamera,
    onToggleMap: () => mapSystem.toggleFullMap(!mapSystem.isFullMapOpen),
    onCloseMap: () => mapSystem.toggleFullMap(false)
  });

  // Keyboard guide for each mode: [keys, action]
  const controlHints = {
    person: [[['W', 'S'], 'Walk'], [['A', 'D'], 'Turn'], [['Shift'], 'Sprint'], [['Space'], 'Jump'], [['Drag'], 'Orbit']],
    car: [[['W', 'A', 'S', 'D'], 'Drive'], [['Shift'], 'Floor it'], [['Space'], 'Handbrake'], [['F'], 'Guns'], [['X'], 'Rocket'], [['R'], 'Repair']],
    cyclist: [[['W', 'S'], 'Pedal / Brake'], [['A', 'D'], 'Lean & Turn'], [['Shift'], 'Sprint'], [['G'], 'Gigs'], [['Drag'], 'Orbit']],
    helicopter: [[['W', 'S'], 'Pitch'], [['A', 'D'], 'Yaw'], [['Space', 'E'], 'Ascend'], [['Q', 'C'], 'Descend'], [['Shift'], 'Boost'], [['F'], 'Guns'], [['G'], 'Gigs']]
  };
  // Top speeds in km/h (controllers.js: 8.2, 19 & 52 m/s; the car runs out of power against the air near 330): full scale of the speed meter
  const topSpeedKmh = { person: 30, car: 330, cyclist: 68, helicopter: 187 };

  function renderControlHints(mode) {
    if (!elControlsHint) return;
    const items = (controlHints[mode] || []).map(([keys, action]) => {
      const item = document.createElement('span');
      item.className = 'hint';
      for (const key of keys) {
        const kbd = document.createElement('kbd');
        kbd.textContent = key;
        item.appendChild(kbd);
      }
      const label = document.createElement('span');
      label.className = 'hint-label';
      label.textContent = action;
      item.appendChild(label);
      return item;
    });
    elControlsHint.replaceChildren(...items);
  }

  // The taxi-yellow pill under the selected mode glides from button to button
  function placeModeIndicator() {
    const active = modeSwitch ? modeSwitch.querySelector('.mode-btn.active') : null;
    if (!active) return;
    modeSwitch.style.setProperty('--ind-x', `${active.offsetLeft}px`);
    modeSwitch.style.setProperty('--ind-w', `${active.offsetWidth}px`);
  }

  function selectMode(mode) {
    if (mode === 'person' && controllerManager.activeMode === 'car') controllerManager.exitCarToFoot();
    controllerManager.setMode(mode);
    touchControls.setMode(controllerManager.activeMode);
    gamepadControls.reset();
    modeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
    });
    document.body.dataset.mode = mode;
    placeModeIndicator();
    const ent = controllerManager.getActiveEntity();
    if (elMode) elMode.textContent = ent.label;
    renderControlHints(mode);

    // If currently on a static scenic camera, switch to 3rd-Person Chase so user sees their selected character/vehicle
    const currentCam = cameraSystem.getActivePreset();
    if (currentCam.category !== 'follow') {
      selectCamera('chase', false);
    }
  }

  function selectCamera(camId, snap = false) {
    cameraSystem.setCameraPreset(camId, snap);
    cameraButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-camera') === camId);
    });
    const preset = cameraSystem.getActivePreset();
    if (elCamera) elCamera.textContent = preset.name;
  }

  // Steps through CAMERA_PRESETS (V / Shift+V, and the arrows either side of the camera name)
  function cycleCamera(step) {
    const n = CAMERA_PRESETS.length;
    const idx = CAMERA_PRESETS.findIndex((p) => p.id === cameraSystem.activePresetId);
    selectCamera(CAMERA_PRESETS[(idx + step + n) % n].id, true);
  }

  function selectTime(timeId) {
    lightingSystem.applyPreset(timeId);
    colorGrade.applyPreset(lightingSystem.activePresetId);
    timeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-time') === timeId);
    });
  }

  // Popovers (native [popover]: light dismiss & Esc for free) open against the control that toggles them: data-anchor
  // names the element they sit above / below, data-align the one whose right edge they line up with
  const popovers = document.querySelectorAll('.popover[popover]');
  const supportsPopover = typeof HTMLElement.prototype.togglePopover === 'function';
  function closePopovers() {
    if (!supportsPopover) return;
    popovers.forEach((pop) => {
      if (pop.matches(':popover-open')) pop.hidePopover();
    });
  }
  popovers.forEach((pop) => {
    const invoker = document.querySelector(`[popovertarget="${pop.id}"]`);
    pop.addEventListener('beforetoggle', (e) => {
      const open = e.newState === 'open';
      if (invoker) invoker.classList.toggle('is-open', open);
      if (!open) return;
      const anchor = document.getElementById(pop.dataset.anchor) || invoker;
      const align = document.getElementById(pop.dataset.align) || invoker;
      if (!anchor || !align) return;
      const r = anchor.getBoundingClientRect();
      const spaceAbove = Math.max(0, r.top - 20);
      const spaceBelow = Math.max(0, window.innerHeight - r.bottom - 20);
      let above = pop.dataset.side === 'above';
      // The camera control moves to the top on touch screens; open toward the available space.
      if ((above ? spaceAbove : spaceBelow) < 160) above = spaceAbove > spaceBelow;
      pop.style.right = `${Math.max(8, window.innerWidth - align.getBoundingClientRect().right)}px`;
      if (above) {
        pop.style.top = 'auto';
        pop.style.bottom = `${window.innerHeight - r.top + 8}px`;
        pop.style.maxHeight = `${spaceAbove}px`;
      } else {
        pop.style.bottom = 'auto';
        pop.style.top = `${r.bottom + 8}px`;
        pop.style.maxHeight = `${spaceBelow}px`;
      }
    });
  });

  modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectMode(btn.getAttribute('data-mode'));
    });
  });

  cameraButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectCamera(btn.getAttribute('data-camera'), true);
      closePopovers();
    });
  });

  const camPrevBtn = document.getElementById('cam-prev');
  const camNextBtn = document.getElementById('cam-next');
  if (camPrevBtn) camPrevBtn.addEventListener('click', () => cycleCamera(-1));
  if (camNextBtn) camNextBtn.addEventListener('click', () => cycleCamera(1));

  timeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectTime(btn.getAttribute('data-time'));
    });
  });

  // Weather: one button steps through clear, rain & snow (T)
  const weatherButton = document.getElementById('btn-weather');
  const weatherIcons = { clear: '#i-sun', rain: '#i-rain', snow: '#i-snow' };
  function updateWeatherButton() {
    if (!weatherButton) return;
    const w = weather.current;
    weatherButton.querySelector('use').setAttribute('href', weatherIcons[w.id]);
    weatherButton.setAttribute('aria-label', `Weather: ${w.name.toLowerCase()}`);
    weatherButton.classList.toggle('is-open', w.id !== 'clear');
    const label = document.getElementById('weather-label');
    if (label) label.textContent = w.name;
  }
  function setWeather(id) {
    weather.set(id);
    updateWeatherButton();
  }
  function cycleWeather() {
    weather.cycle();
    updateWeatherButton();
  }
  weatherButton?.addEventListener('click', cycleWeather);

  // Auto: the time of day turns through the presets and every phase rolls fresh weather (clear 70%, rain 15%,
  // snow 15%). The manual atmosphere controls rest while it runs.
  function randomWeatherId() {
    const roll = Math.random();
    return roll < 0.7 ? 'clear' : roll < 0.85 ? 'rain' : 'snow';
  }
  function applyAutoPhase() {
    selectTime(autoTimes[autoPhase]);
    setWeather(randomWeatherId());
  }
  function setAutoTime(on, phase = 0) {
    autoTime = on;
    autoPhase = phase;
    autoElapsed = 0;
    autoButton?.setAttribute('aria-pressed', String(on));
    timeButtons.forEach((btn) => { btn.disabled = on; });
    if (weatherButton) weatherButton.disabled = on;
    if (on) applyAutoPhase();
  }
  autoButton?.addEventListener('click', () => {
    setAutoTime(autoButton.getAttribute('aria-pressed') !== 'true');
  });
  // The title screen starts on clear midday and then follows TITLE_PHASES; the normal timed auto cycle begins with
  // the drive in startDrive().
  setAutoTime(false, 0);
  selectTime('midday');
  setWeather('clear');

  // A mouse click mustn't leave the focus on a HUD button, or Space (jump / ascend) and Enter would press it again
  document.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('button') : null;
    if (btn && e.detail > 0) btn.blur();
  });

  function teleportTo(x, z, heading = Math.PI) {
    if (gigs.job) gigs.fail('abandoned'); // (no teleporting a fare to their door)
    const destination = controllerManager.teleportActiveTo(x, z, heading);
    touchControls.reset();
    gamepadControls.reset();
    cameraSystem.resetForTeleport();
    selectCamera('chase', true);
    mapSystem.waypoint = {
      x: destination.x,
      z: destination.z,
      name: getLocationLabel(destination.x, destination.z)
    };
    return destination;
  }

  const mapSystem = new CityMapSystem({
    controllerManager,
    cameraSystem,
    trafficSystem,
    allBlocks: cityBlocks.allBlocks,
    onToggle: (open) => {
      controllerManager.resetInput();
      touchControls.setEnabled(!open);
      gamepadControls.setEnabled(!open);
      const mapHint = document.getElementById('fullmap-hover-info');
      if (open && touchControls.available && mapHint) {
        mapHint.textContent = 'Tap to teleport · Drag to pan · Use + / − to zoom';
      }
    },
    onTeleport: teleportTo
  });

  teleportButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-teleport');
      const loc = TELEPORT_LOCATIONS[key];
      if (loc) {
        teleportTo(loc.x, loc.z, loc.heading);
      }
      closePopovers();
    });
  });

  const openMapBtn = document.getElementById('btn-open-map');
  if (openMapBtn) openMapBtn.addEventListener('click', () => mapSystem.toggleFullMap(true));

  // The maps draw the job in hand; the HUD shows it. (window.slop: a handle on the running game for the console)
  mapSystem.gigs = gigs;
  mapSystem.police = police;
  gigHud = new GigHud(gigs);
  window.slop = { gigs, gigWorld, gigHud, controllerManager, cameraSystem, trafficSystem, mapSystem, audioSystem, scene, teleportTo, combat, police, speeder, actionFx };

  if (hudToggleBtn) {
    hudToggleBtn.addEventListener('click', () => {
      document.body.classList.toggle('hud-minimized');
      const isMin = document.body.classList.contains('hud-minimized');
      hudToggleBtn.setAttribute('aria-pressed', String(isMin));
      hudToggleBtn.setAttribute('aria-label', isMin ? 'Show HUD' : 'Hide HUD');
      hudToggleBtn.title = isMin ? 'Show the HUD [H]' : 'Clean view: hide the HUD [H]';
      if (isMin) closePopovers();
    });
  }

  // Global keyboard shortcuts for modes (1-4), cameras (V / 5-0), and HUD (H)
  window.addEventListener('keydown', (e) => {
    if (isTypingInField(e)) return;
    switch (e.code) {
      case 'Digit1':
        selectMode('person');
        break;
      case 'Digit2':
        selectMode('car');
        break;
      case 'Digit4':
        selectMode('helicopter');
        break;
      case 'Digit5':
        selectCamera('chase', true);
        break;
      case 'Digit6':
        selectCamera('action', true);
        break;
      case 'Digit7':
        selectCamera('pov', true);
        break;
      case 'Digit8':
        selectCamera('bayStreet', true);
        break;
      case 'Digit9':
        selectCamera('cityHall', true);
        break;
      case 'Digit0':
        selectCamera('lookout', true);
        break;
      case 'KeyV':
        cycleCamera(e.shiftKey ? -1 : 1);
        break;
      case 'KeyH':
        if (hudToggleBtn) hudToggleBtn.click();
        break;
      case 'KeyN':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) audioSystem.setEnabled(!audioSystem.enabled);
        break;
      case 'KeyT':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !autoTime) cycleWeather();
        break;
      case 'KeyG':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) gigs.setEnabled(!gigs.enabled);
        break;
      case 'KeyR':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && controllerManager.activeMode === 'car') gigs.repair();
        break;
      case 'KeyB':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !mapSystem.isFullMapOpen) audioSystem.honk(controllerManager.getActiveEntity());
        break;
    }
  });

  window.addEventListener('resize', () => {
    cameraSystem.onResize(window.innerWidth, window.innerHeight);
    renderer.setSize(window.innerWidth, window.innerHeight);
    placeModeIndicator();
    if (mapSystem.isFullMapOpen) {
      mapSystem.resizeFullCanvas();
      mapSystem.renderFullMap();
    }
  });

  // Initialize the UI and chase camera around the restored player, or the default taxi on a first visit.
  selectMode(controllerManager.activeMode);
  selectCamera('chase', true);
  selectTime('golden');
  // the web fonts change the buttons' widths once they arrive
  if (document.fonts) document.fonts.ready.then(placeModeIndicator);
  markInit('ui');

  // The title screen stays up while the shaders compile (precompileShaders() & the warm-up frame, see the loop) and
  // until the first frame is on screen
  // 6b. Shader pre-compilation behind the title screen. compileAsync() builds the node graphs in slices and has the GPU
  //     process compile the pipelines in parallel, but after every 8 ms slice it waits for a rendered frame, which
  //     leaves the main thread idle about half the time while nothing else animates; several calls side by side keep
  //     it busy (warm cache: 2.1 s instead of 4.0 s). (Rendering straight away compiled ~500 pipelines one after
  //     another: ~25 s with a cold shader cache.)
  const COMPILE_POOL = 16;
  const nextTask = () => (globalThis.scheduler?.yield ? globalThis.scheduler.yield() : new Promise((resolve) => setTimeout(resolve, 0)));
  async function precompileShaders() {
    // An empty frame first: it sets up the post-processing chain, which configures the scene pass's render target
    // (MSAA samples, depth format), so the pipelines compiled below are the very ones the scene pass asks for
    scene.visible = false;
    renderPipeline.render();
    scene.visible = true;
    markInit('postFX');

    // Every visible object with frustum culling off (like the warm-up frame, see the loop). Plain meshes that share
    // a material share its shader, so one job compiles them in turn (the first build serves the rest); every
    // instanced mesh gets a build of its own
    const culled = [];
    const jobs = [];
    const jobByMaterial = new Map();
    scene.traverseVisible((o) => {
      if (o.frustumCulled) {
        culled.push(o);
        o.frustumCulled = false;
      }
      if (!o.isMesh && !o.isLine && !o.isPoints && !o.isSprite) return;
      // chunks of one mesh share its pipeline (the first one compiles it) and the shadow stand-ins only ever draw in
      // the shadow maps (the warm-up frame compiles those)
      if (o.userData.sharesPipelineWith || o.userData.shadowProxy) return;
      if (o.isInstancedMesh || Array.isArray(o.material)) {
        jobs.push([o]);
        return;
      }
      let job = jobByMaterial.get(o.material);
      if (!job) {
        job = [];
        jobByMaterial.set(o.material, job);
        jobs.push(job);
      }
      job.push(o);
    });

    renderer.setRenderTarget(scenePass.renderTarget);
    renderer.setMRT(sceneMRT);
    const compile = async (object) => {
      // Each compile starts in a task of its own: compileAsync() keeps one precompilation state on the renderer,
      // which must not be mid-step for two of them in the same microtask checkpoint
      await nextTask();
      try {
        await renderer.compileAsync(object, cameraSystem.camera, scene);
      } catch (e) {
        console.warn('[compile]', e); // the warm-up frame compiles it instead
      }
    };
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const job = jobs[next++];
        for (const object of job) await compile(object);
        done++;
        setLoadingProgress(done / jobs.length);
      }
    };
    await Promise.all(Array.from({ length: COMPILE_POOL }, worker));
    renderer.setMRT(null);
    renderer.setRenderTarget(null);
    for (const o of culled) o.frustumCulled = true;
  }

  if (!lite) await precompileShaders();
  markInit('compile');

  // 6. Animation Loop
  let lastTime = performance.now();
  let elapsed = 0;
  let frameCount = 0;
  let fpsTimer = 0;
  let nextPlayerSave = 0;
  let nextRustle = 0;

  // Resolution follows what the GPU can hold at a steady frame rate: up towards the display's own pixels (at most 2x)
  // while there is headroom, down a step when frames start to drop. A step that proved too much isn't tried again for
  // two minutes; the window after every change is ignored (the render targets are rebuilt)
  const quality = {
    ratio: lite ? 0.7 : 1,
    max: lite ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    step: 0.25,
    time: 0, frames: 0, settle: 3, steady: 0, blocked: new Map()
  };
  Object.assign(window.slop, { quality, weather, lightingSystem, carEffects, renderer, colorGrade, aoPass });
  function updateQuality(rawDt, now) {
    const q = quality;
    if (document.hidden || rawDt > 0.25) return;
    if (q.settle > 0) {
      q.settle -= rawDt;
      q.time = q.frames = 0;
      return;
    }
    q.time += rawDt;
    q.frames++;
    if (q.time < 1.5) return;
    const fps = q.frames / q.time;
    q.time = q.frames = 0;
    let next = q.ratio;
    if (fps < 52 && q.ratio > 1) {
      q.blocked.set(q.ratio, now + 120000);
      next = Math.max(1, q.ratio - q.step);
      q.steady = 0;
    } else if (fps > 57.5 && q.ratio < q.max) {
      const up = Math.min(q.max, q.ratio + q.step);
      // (two steady windows in a row before stepping up)
      if (++q.steady >= 2 && !(q.blocked.get(up) > now)) next = up;
    } else {
      q.steady = 0;
    }
    if (next !== q.ratio) {
      q.ratio = next;
      q.steady = 0;
      q.settle = 1.2;
      renderer.setPixelRatio(next);
      renderer.setSize(window.innerWidth, window.innerHeight);
    }
  }
  let warmedUp = false; // see the first frame below

  if (elFps) elFps.textContent = '60';

  renderer.setAnimationLoop((now) => {
    const rawDt = (now - lastTime) * 0.001;
    lastTime = now;
    // (a blast close by is seen in slow motion for a moment, combat.js)
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05) * combat.timeScale;
    elapsed += dt;

    // The title screen's prescribed atmosphere: clear midday → golden → twilight → a shorter midnight, repeating.
    if (loadReady && !gameplayStarted) {
      titleElapsed += dt;
      const titleCurrent = TITLE_PHASES[titlePhase];
      if (titleElapsed >= titleCurrent.seconds) {
        titleElapsed -= titleCurrent.seconds;
        titlePhase = (titlePhase + 1) % TITLE_PHASES.length;
        selectTime(TITLE_PHASES[titlePhase].id);
      }
    }
    // Auto atmosphere: a new time of day (and with it fresh weather) every phase
    if (autoTime) {
      autoElapsed += dt;
      if (autoElapsed >= AUTO_PHASE_SECONDS) {
        autoElapsed -= AUTO_PHASE_SECONDS;
        autoPhase = (autoPhase + 1) % autoTimes.length;
        applyAutoPhase();
      }
    }

    // Update 3rd-person controllers, camera, signals, traffic & vehicle collisions, building LODs, and dynamic shadow focus
    gamepadControls.update(dt);
    controllerManager.update(dt, elapsed);
    cameraSystem.update(dt, elapsed);
    // The harbour: splash/ripple effects and the underwater camera tint.
    waterSplash.track(controllerManager.activeMode === 'car' ? controllerManager.entities.car : null, dt);
    waterSplash.update(dt);
    const splashCar = controllerManager.entities.car;
    const underwater = controllerManager.activeMode === 'car' && splashCar.inWater && splashCar.position.y < CITY_BOUNDS.waterLevel - 0.4;
    document.body.classList.toggle('is-underwater', underwater);
    if (underwater) {
      const cam = cameraSystem.camera;
      if (cam.position.y > CITY_BOUNDS.waterLevel - 0.35) {
        cam.position.y = CITY_BOUNDS.waterLevel - 0.35;
        cam.lookAt(splashCar.position.x, splashCar.position.y + 0.8, splashCar.position.z);
        cam.updateMatrixWorld(true);
      }
    }
    streetDetails.signalClock.value = elapsed;
    trafficSystem.update(
      dt,
      elapsed,
      cameraSystem.currentPos,
      controllerManager.getActiveEntity(),
      controllerManager.activeMode,
      cameraSystem.camera
    );
    highwayTraffic.update(dt, cameraSystem.camera, controllerManager.getActiveEntity(), controllerManager.activeMode);
    streetcars.update(dt, elapsed, cameraSystem.camera, controllerManager.getActiveEntity(), controllerManager.activeMode);
    // Toronto Hustle: the job in hand, its lights in the streets and its HUD
    const player = controllerManager.getActiveEntity();
    gigs.update(dt, controllerManager.activeMode);
    gigWorld.update(dt, elapsed, cameraSystem.camera, player, controllerManager.activeMode);
    gigHud.update(dt, player, controllerManager.activeMode, cameraSystem.camera);
    // The turret, what it hits, and the police that brings
    combat.update(dt, controllerManager.activeMode, cameraSystem.camera);
    police.update(dt, controllerManager.activeMode, cameraSystem.camera);
    speeder.update(dt, gameplayStarted, cameraSystem.camera);
    opening?.update(dt, cameraSystem.camera);
    // Weather: what falls, how it sounds, what it does to the road under the tyres
    const daylight = Math.max(0.45, Math.min(1, 1.2 - lightingSystem.uNightFactor.value)); // (street lights catch the rain at night)
    weather.update(dt, daylight);
    carEffects.rain = weather.current.rain * weather.amount;
    // (snow lies on whatever faces the sky: world up as the camera sees it, and the daylight left to light it)
    colorGrade.snowCover.value = weather.cover;
    const view = cameraSystem.camera.matrixWorldInverse.elements;
    colorGrade.snowUp.value.set(view[4], view[5], view[6]);
    colorGrade.snowAmbient.value = 0.05 + 0.4 * (1 - lightingSystem.uNightFactor.value) ** 2;
    controllerManager.entities.car.gripScale = weather.grip;
    audioSystem.setRain(weather.current.rain * weather.amount);
    carEffects.update(dt, controllerManager.entities.car, controllerManager.activeMode === 'car', cameraSystem.camera);
    // (a rustle now and then when a raccoon is close by)
    if (gigs.raccoonNear < 32 && elapsed >= nextRustle) {
      nextRustle = elapsed + 1.2 + gigs.raccoonNear * 0.08;
      audioSystem.chime('rustle');
    }
    if (!document.hidden && now >= nextPlayerSave) {
      savePlayerState();
      nextPlayerSave = now + 5000;
    }
    cityBlocks.update(cameraSystem.currentPos.x, cameraSystem.currentPos.z);
    if (cityBlocks.updateLights) cityBlocks.updateLights(cameraSystem.camera);
    if (streetDetails.update) streetDetails.update(cameraSystem.camera);
    lightingSystem.update(cameraSystem.currentPos);
    mapSystem.update();
    audioSystem.update(dt, elapsed, cameraSystem.camera, lightingSystem.activePresetId === 'midnight');

    // The car's condition bar, and the wreck notice counting down to its restart (DOM touched only on change)
    const car = controllerManager.entities.car;
    const health = Math.ceil(car.health);
    if (health !== shownHealth && elHealthMeter) {
      shownHealth = health;
      elHealthMeter.style.transform = `scaleX(${health / 100})`;
      elHealthMeter.classList.toggle('is-warn', health <= 60 && health > 25);
      elHealthMeter.classList.toggle('is-bad', health <= 25);
      elHealth?.setAttribute('aria-valuenow', String(health));
    }
    const wreck = controllerManager.activeMode === 'car' && car.wrecked > 0 ? Math.ceil(car.wrecked) : 0;
    if (wreck !== shownWreck && elWrecked) {
      shownWreck = wreck;
      elWrecked.hidden = !wreck;
      if (elWreckedTime) elWreckedTime.textContent = String(wreck);
    }
    if (warmedUp) updateSceneCulling(cameraSystem.camera.position); // the warm-up frame draws every chunk

    // Render frame via TSL RenderPipeline (SSR + Bloom), or straight to the canvas in lite mode
    if (!warmedUp) {
      // First frame = pipeline warm-up behind the loading screen, for what precompileShaders() can't reach (the shadow
      // map passes): with frustum culling off, every visible material's pipelines compile now instead of stalling the
      // first time the camera turns towards it (one chunk / shadow stand-in per shared pipeline is enough)
      if (!lite) {
        const culled = [];
        scene.traverse((o) => {
          if (o.frustumCulled && !o.userData.sharesPipelineWith) {
            culled.push(o);
            o.frustumCulled = false;
          }
        });
        renderPipeline.render();
        for (const o of culled) o.frustumCulled = true;
      }
      markInit('warmup');
    }
    renderPipeline.render();
    if (!warmedUp) {
      warmedUp = true;
      markInit('firstFrame');
      // The title screen keeps loading until the GPU has got through the first frame (and the pipelines its warm-up
      // compiled), i.e. until the city is actually on screen
      const device = renderer.backend.device;
      Promise.resolve(device && device.queue.onSubmittedWorkDone()).catch(() => {}).then(() => {
        markInit('gpu');
        console.log(`[init] ${initTimings.join(', ')}`);
        initTimings = null;
        titleReady();
      });
    }

    if (warmedUp) updateQuality(rawDt, now);
    danceCutscene?.update(rawDt);
    // The frame's edges streak at speed in the car (post-processing.js)
    const fast = controllerManager.activeMode === 'car' && cameraSystem.getActivePreset().category === 'follow'
      ? Math.min(1, Math.max(0, (Math.abs(player.speed) - 22) / 34)) : 0;
    colorGrade.speed.value += (fast - colorGrade.speed.value) * Math.min(1, dt * 3);

    // Telemetry uses wall time, not the clamped simulation step, so slow frames and high-refresh displays report
    // their actual frame rate (updates DOM every 250ms).
    frameCount++;
    fpsTimer += Math.max(0, rawDt);
    if (fpsTimer >= 0.25) {
      const currentFps = Math.round(frameCount / fpsTimer);
      frameCount = 0;
      fpsTimer = 0;

      const activeEnt = controllerManager.getActiveEntity();
      const mode = controllerManager.activeMode;
      const kmh = Math.round(Math.abs(activeEnt.speed) * 3.6);
      const altFt = Math.max(0, Math.round(activeEnt.position.y * 3.281));

      if (elFps) {
        elFps.textContent = String(currentFps);
        elFps.className = currentFps >= 50 ? 'fps-ok' : currentFps >= 30 ? 'fps-warn' : 'fps-bad';
      }
      if (elSpeed) elSpeed.textContent = String(kmh);
      if (elSpeedMeter) elSpeedMeter.style.transform = `scaleX(${Math.min(1, kmh / (topSpeedKmh[mode] || 130))})`;
      document.body.classList.toggle('is-boosting', controllerManager.keys.boost && kmh > 0);
      if (elAltitude) elAltitude.textContent = altFt.toLocaleString('en-US');
    }
  });
}

initApp().catch((error) => {
  console.error('[startup]', error);
  const bootError = document.getElementById('boot-error');
  const detail = document.getElementById('boot-error-detail');
  if (detail) detail.textContent = ` (${error?.message || error})`;
  if (bootError) bootError.hidden = false;
});
