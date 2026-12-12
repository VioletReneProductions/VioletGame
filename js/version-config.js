// js/version-config.js
// ?version=<id> loads versions/<id>.json. A draft saved in this browser from the admin page wins, so versions can be
// previewed before they are committed. Everything is merged over the built-in defaults, so a version file only needs
// the fields that differ. Subtitle/tagline text uses {braces} for the pink highlight (e.g. "{Vi}olet {P}roductions").

const DEFAULT_VERSION = 'default';
const STORAGE_PREFIX = 'violet-version:';

const BUILTIN_DEFAULTS = {
  id: DEFAULT_VERSION,
  title: 'VIOLET.',
  subtitle: '{Vi}olet {P}roductions Inc.',
  tagline: "Purveyors to the {VIP}'s",
  car: {
    color: '#ff5fa2',
    plate: 'VIOLET'
  },
  character: {
    glb: './assets/violet/violet.glb',
    titleExtras: false,
    animations: {
      walk: './assets/hutch/Hutch_Walking_Regular.fbx',
      idle: './assets/hutch/Hutch_Idle.fbx',
      idleTurn: './assets/hutch/Hutch_Idle_Turn.fbx',
      jump: './assets/hutch/Hutch_Jumping.fbx',
      title: './assets/violet/violet-catwalk.fbx',
      dance: './assets/violet/violet-dancing.fbx',
      punch: './assets/violet/violet-punch-combo.fbx'
    }
  },
  opening: {
    speaker: 'VIOLET',
    lines: [
      'Every night, they steal another automobile off these streets.',
      "I'm Violet. I won't rest until every last one of those thieves is caught.",
      'When a stolen car runs... I run it down.'
    ]
  }
};

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Deep merge objects; arrays and scalars from the override replace the defaults.
function mergeVersion(base, override) {
  if (!isPlainObject(override)) return base;
  const merged = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined || value === null) continue;
    merged[key] = isPlainObject(value) && isPlainObject(base[key]) ? mergeVersion(base[key], value) : value;
  }
  return merged;
}

// Version ids become file names: keep them to a safe slug.
function versionId(value) {
  const id = String(value || '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) ? id : DEFAULT_VERSION;
}

function readDraft(id) {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + id);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return isPlainObject(data) ? data : null;
  } catch {
    return null;
  }
}

async function readVersionFile(id) {
  try {
    const response = await fetch(new URL(`../versions/${id}.json`, import.meta.url), { cache: 'no-store' });
    if (!response.ok) return null;
    const data = await response.json();
    return isPlainObject(data) ? data : null;
  } catch {
    return null;
  }
}

// Older version files called the title-screen clip "catwalk"; keep them working.
function migrateVersion(config) {
  const animations = config?.character?.animations;
  if (isPlainObject(animations) && animations.title === undefined && animations.catwalk !== undefined) {
    animations.title = animations.catwalk;
  }
  return config;
}

// The merged config for the version the URL asks for; never rejects. A missing or broken file falls back to the
// default version, then to the built-in defaults above.
async function loadVersionConfig() {
  const params = new URLSearchParams(window.location.search);
  const asked = params.get('version');
  const requested = versionId(asked || DEFAULT_VERSION);
  const draft = asked === null || params.get('draft') === '0' ? null : readDraft(requested);
  const file = draft ? null : await readVersionFile(requested);
  let config = draft || file;
  if (!config && requested !== DEFAULT_VERSION) config = await readVersionFile(DEFAULT_VERSION);
  const merged = mergeVersion(BUILTIN_DEFAULTS, config ? migrateVersion(config) : {});
  merged.id = requested;
  return merged;
}

export { loadVersionConfig, mergeVersion, versionId, BUILTIN_DEFAULTS, DEFAULT_VERSION, STORAGE_PREFIX };
