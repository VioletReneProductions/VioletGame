import { BUILTIN_DEFAULTS, STORAGE_PREFIX, versionId, mergeVersion } from './version-config.js';

// js/admin.js
// The version editor (admin.html). Builds a complete versions/<id>.json from the form, validates it, previews it with
// ?version=<id>, and keeps drafts in this browser's localStorage. Publishing still means downloading the JSON and
// committing it to versions/; static hosting has no server for the admin to write to.

const $ = (id) => document.getElementById(id);

const CLIP_FIELDS = [
  ['anim-walk', 'walk'],
  ['anim-idle', 'idle'],
  ['anim-idle-turn', 'idleTurn'],
  ['anim-jump', 'jump'],
  ['anim-catwalk', 'catwalk'],
  ['anim-dance', 'dance']
];

function setStatus(message, kind = '') {
  const status = $('status');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('is-error', kind === 'error');
  status.classList.toggle('is-ok', kind === 'ok');
}

function normalizeColor(value) {
  return /^#[0-9a-f]{6}$/i.test(String(value || '').trim()) ? String(value).trim().toLowerCase() : '';
}

function fillForm(config) {
  const merged = mergeVersion(BUILTIN_DEFAULTS, config || {});
  $('version-id').value = merged.id || BUILTIN_DEFAULTS.id;
  $('title').value = merged.title;
  $('subtitle').value = merged.subtitle;
  $('tagline').value = merged.tagline;
  $('car-color').value = normalizeColor(merged.car.color) || BUILTIN_DEFAULTS.car.color;
  $('car-color-text').value = normalizeColor(merged.car.color) || BUILTIN_DEFAULTS.car.color;
  $('car-plate').value = merged.car.plate;
  $('character-glb').value = merged.character.glb;
  for (const [field, clip] of CLIP_FIELDS) $(field).value = merged.character.animations[clip];
  $('opening-speaker').value = merged.opening.speaker;
  $('opening-lines').value = (merged.opening.lines || []).join('\n');
  updatePreview();
}

// The complete config the form describes. Empty text falls back to the built-in default for that field.
function readForm() {
  const base = BUILTIN_DEFAULTS;
  const animations = {};
  for (const [field, clip] of CLIP_FIELDS) animations[clip] = $(field).value.trim() || base.character.animations[clip];
  const lines = $('opening-lines').value.split('\n').map((line) => line.trim()).filter(Boolean);
  return {
    id: $('version-id').value.trim().toLowerCase(),
    title: $('title').value.trim() || base.title,
    subtitle: $('subtitle').value.trim() || base.subtitle,
    tagline: $('tagline').value.trim() || base.tagline,
    car: {
      color: normalizeColor($('car-color-text').value) || base.car.color,
      plate: ($('car-plate').value.trim() || base.car.plate).toUpperCase()
    },
    character: {
      glb: $('character-glb').value.trim() || base.character.glb,
      animations
    },
    opening: {
      speaker: $('opening-speaker').value.trim() || base.opening.speaker,
      lines: lines.length ? lines : base.opening.lines
    }
  };
}

function updatePreview() {
  const config = readForm();
  $('json-preview').textContent = JSON.stringify(config, null, 2);
}

// Validated config, or null with the reason shown under the buttons.
function validatedConfig() {
  const config = readForm();
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(config.id)) {
    setStatus('Version id: use lowercase letters, numbers, dashes or underscores.', 'error');
    $('version-id').focus();
    return null;
  }
  if (!normalizeColor(config.car.color)) {
    setStatus('Car colour must be a #rrggbb hex value.', 'error');
    $('car-color-text').focus();
    return null;
  }
  if (!/^[A-Z0-9 ]{1,8}$/.test(config.car.plate)) {
    setStatus('Licence plate: up to 8 letters, numbers or spaces.', 'error');
    $('car-plate').focus();
    return null;
  }
  if (!config.character.glb) {
    setStatus('Character GLB is required.', 'error');
    $('character-glb').focus();
    return null;
  }
  setStatus('');
  return config;
}

function saveDraft(config) {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + config.id, JSON.stringify(config));
    return true;
  } catch {
    return false;
  }
}

function readDraft(id) {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + id);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function readVersionFile(id) {
  try {
    const response = await fetch(new URL(`../versions/${id}.json`, import.meta.url), { cache: 'no-store' });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

async function loadVersion(id, { quiet = false } = {}) {
  const safe = versionId(id);
  const file = await readVersionFile(safe);
  const config = file || readDraft(safe);
  if (!config) {
    if (!quiet) setStatus(`No versions/${safe}.json found (and no browser draft). Save a draft first or check the id.`, 'error');
    return false;
  }
  fillForm({ ...config, id: safe });
  if (!quiet) setStatus(`Loaded ${file ? `versions/${safe}.json` : 'the browser draft'} for "${safe}".`, 'ok');
  return true;
}

function colorInputs() {
  const picker = $('car-color');
  const text = $('car-color-text');
  picker.addEventListener('input', () => {
    text.value = picker.value;
    updatePreview();
  });
  text.addEventListener('input', () => {
    const color = normalizeColor(text.value);
    if (color) picker.value = color;
    updatePreview();
  });
}

function wire() {
  document.getElementById('version-form').addEventListener('input', updatePreview);

  $('preview').addEventListener('click', () => {
    const config = validatedConfig();
    if (!config) return;
    saveDraft(config);
    setStatus(`Draft for "${config.id}" saved in this browser; opening the game…`, 'ok');
    window.open(new URL(`./?version=${encodeURIComponent(config.id)}`, document.baseURI).href, '_blank', 'noopener');
  });

  $('download').addEventListener('click', () => {
    const config = validatedConfig();
    if (!config) return;
    const blob = new Blob([`${JSON.stringify(config, null, 2)}\n`], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${config.id}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`Downloaded ${config.id}.json — commit it to versions/ to publish.`, 'ok');
  });

  $('copy').addEventListener('click', async () => {
    const config = validatedConfig();
    if (!config) return;
    try {
      await navigator.clipboard.writeText(`${JSON.stringify(config, null, 2)}\n`);
      setStatus('JSON copied to the clipboard.', 'ok');
    } catch {
      setStatus('Clipboard was refused; use Download JSON instead.', 'error');
    }
  });

  $('save-draft').addEventListener('click', () => {
    const config = validatedConfig();
    if (!config) return;
    const saved = saveDraft(config);
    setStatus(saved
      ? `Draft for "${config.id}" saved in this browser. Preview with ?version=${config.id}; download it to publish.`
      : 'Could not write to localStorage (storage full or disabled).', saved ? 'ok' : 'error');
  });

  $('load-version').addEventListener('click', () => {
    const id = $('version-id').value.trim() || 'default';
    loadVersion(id);
  });

  $('reset').addEventListener('click', () => {
    fillForm(BUILTIN_DEFAULTS);
    setStatus('Form reset to the built-in default version.', 'ok');
  });

  colorInputs();
}

wire();
fillForm(BUILTIN_DEFAULTS);
const params = new URLSearchParams(window.location.search);
const requested = params.get('version');
if (requested) loadVersion(requested, { quiet: true }).then((loaded) => {
  if (loaded) setStatus(`Loaded version "${versionId(requested)}".`, 'ok');
});
