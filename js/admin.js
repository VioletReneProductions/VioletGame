import { BUILTIN_DEFAULTS, STORAGE_PREFIX, versionId, mergeVersion } from './version-config.js';

// js/admin.js
// The version editor (admin.html): a client-side password gate, the version form, and the Save & Test flow. Save &
// Test uploads the selected GLB/FBX files and the version JSON to GitHub with a fine-grained PAT (Contents: read &
// write), commits to main, triggers the Render deploy hook, waits for this site to serve the new JSON, then opens
// ?version=<id>. The password gate is only a speed bump: static hosting cannot keep a real secret, so never put a
// GitHub token in this file.

const REPO = { owner: 'VioletReneProductions', repo: 'VioletGame', branch: 'main' };
const ADMIN_PASSWORD_SHA256 = 'b4ec63e8caeb5581b6443cc3197196649baae4950d672ca995fddeb864dfbc95'; // sha256('violet-admin')
const UNLOCK_KEY = 'violet-admin-unlocked';
const TOKEN_KEY = 'violet-admin-token';
const HOOK_KEY = 'violet-admin-render-hook';
const API = 'https://api.github.com';

const $ = (id) => document.getElementById(id);

const CLIP_FIELDS = [
  ['anim-walk', 'walk'],
  ['anim-idle', 'idle'],
  ['anim-idle-turn', 'idleTurn'],
  ['anim-jump', 'jump'],
  ['anim-title', 'title'],
  ['anim-dance', 'dance'],
  ['anim-punch', 'punch']
];

const FILE_FIELDS = [
  ['file-walk', 'anim-walk', 'walk'],
  ['file-idle', 'anim-idle', 'idle'],
  ['file-idle-turn', 'anim-idle-turn', 'idleTurn'],
  ['file-jump', 'anim-jump', 'jump'],
  ['file-title', 'anim-title', 'title'],
  ['file-dance', 'anim-dance', 'dance'],
  ['file-punch', 'anim-punch', 'punch']
];

// --- The password gate (client-side only; sha256 of the password, not the password) ---

async function sha256(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function isUnlocked() {
  try {
    return window.sessionStorage.getItem(UNLOCK_KEY) === '1';
  } catch {
    return false;
  }
}

function showApp() {
  $('admin-gate').hidden = true;
  $('admin-app').hidden = false;
}

function wireGate() {
  $('gate-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const status = $('gate-status');
    const password = $('gate-password').value;
    status.textContent = '';
    if (!window.crypto?.subtle) {
      status.textContent = 'This browser cannot hash the password off a secure origin; open the page over https.';
      return;
    }
    const hash = await sha256(password);
    if (hash !== ADMIN_PASSWORD_SHA256) {
      status.textContent = 'Wrong password.';
      $('gate-password').select();
      return;
    }
    try { window.sessionStorage.setItem(UNLOCK_KEY, '1'); } catch { /* private mode: unlocked for this page only */ }
    showApp();
  });
  $('lock').addEventListener('click', () => {
    try { window.sessionStorage.removeItem(UNLOCK_KEY); } catch { /* ignore */ }
    window.location.reload();
  });
}

// --- Status & form helpers ---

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

function currentId() {
  return versionId($('version-id').value || BUILTIN_DEFAULTS.id);
}

function safeName(name) {
  return String(name || 'file')
    .replace(/^.*[\\/]/, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'file';
}

function assetPath(id, fileName) {
  return `./assets/${id}/${safeName(fileName)}`;
}

function clearFiles() {
  $('glb-file').value = '';
  for (const [field] of FILE_FIELDS) $(field).value = '';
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
  $('title-extras').checked = merged.character.titleExtras === true;
  for (const [field, clip] of CLIP_FIELDS) $(field).value = merged.character.animations[clip];
  $('opening-speaker').value = merged.opening.speaker;
  $('opening-lines').value = (merged.opening.lines || []).join('\n');
  clearFiles();
  updatePreview();
}

// The complete config the form describes. Blank animation entries stay blank (use GLB clips / no title clip).
function readForm() {
  const base = BUILTIN_DEFAULTS;
  const animations = {};
  for (const [field, clip] of CLIP_FIELDS) animations[clip] = $(field).value.trim();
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
      titleExtras: $('title-extras').checked,
      animations
    },
    opening: {
      speaker: $('opening-speaker').value.trim() || base.opening.speaker,
      lines: lines.length ? lines : base.opening.lines
    }
  };
}

function updatePreview() {
  $('json-preview').textContent = JSON.stringify(readForm(), null, 2);
}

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

// --- Drafts, version files, preview ---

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

function fileInputs() {
  $('glb-file').addEventListener('change', () => {
    const file = $('glb-file').files[0];
    if (file) $('character-glb').value = assetPath(currentId(), file.name);
    updatePreview();
  });
  for (const [fileField, pathField] of FILE_FIELDS) {
    $(fileField).addEventListener('change', () => {
      const file = $(fileField).files[0];
      if (file) $(pathField).value = assetPath(currentId(), file.name);
      updatePreview();
    });
  }
}

// --- GitHub + Render: Save & Test ---

function base64FromBytes(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(base64FromBytes(new Uint8Array(reader.result)));
    reader.onerror = () => reject(reader.error || new Error(`Could not read ${file.name}`));
    reader.readAsArrayBuffer(file);
  });
}

async function apiRequest(token, url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = body.message || '';
    } catch { /* not JSON */ }
    throw new Error(`GitHub ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  return response.status === 204 ? null : response.json();
}

async function githubRequest(token, path, options = {}) {
  return apiRequest(token, `${API}/repos/${REPO.owner}/${REPO.repo}${path}`, options);
}

// Show which account the token belongs to and whether it can push to this repo.
async function checkToken() {
  const token = $('github-token').value.trim();
  const status = $('token-status');
  status.classList.remove('is-error', 'is-ok');
  if (!token) {
    status.textContent = 'Paste a token first.';
    status.classList.add('is-error');
    return false;
  }
  status.textContent = 'Checking token…';
  try {
    const user = await apiRequest(token, `${API}/user`);
    const repo = await apiRequest(token, `${API}/repos/${REPO.owner}/${REPO.repo}`);
    if (repo.permissions?.push !== true) {
      status.textContent = `${user.login}: can read ${repo.full_name} but cannot push. Use Contents: Read and write with "Only select repositories" (not Public read-only), or a classic token with repo scope.`;
      status.classList.add('is-error');
      return false;
    }
    status.textContent = `${user.login}: push access to ${repo.full_name} confirmed.`;
    status.classList.add('is-ok');
    return true;
  } catch (error) {
    status.textContent = `Token check failed: ${error.message}`;
    status.classList.add('is-error');
    return false;
  }
}

// Commit a set of { path, text } and { path, file } entries to main in one commit.
async function commitToGitHub(token, entries, message, onProgress = () => {}) {
  const ref = await githubRequest(token, `/git/ref/heads/${REPO.branch}`);
  const headSha = ref.object.sha;
  const head = await githubRequest(token, `/git/commits/${headSha}`);
  const tree = [];
  for (const entry of entries) {
    onProgress(`Uploading ${entry.path}…`);
    let content;
    let encoding;
    if (entry.text !== undefined) {
      content = entry.text;
      encoding = 'utf-8';
    } else {
      content = await fileToBase64(entry.file);
      encoding = 'base64';
    }
    const blob = await githubRequest(token, '/git/blobs', {
      method: 'POST',
      body: JSON.stringify({ content, encoding })
    });
    tree.push({ path: entry.path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  onProgress('Committing…');
  const newTree = await githubRequest(token, '/git/trees', {
    method: 'POST',
    body: JSON.stringify({ base_tree: head.tree.sha, tree })
  });
  const commit = await githubRequest(token, '/git/commits', {
    method: 'POST',
    body: JSON.stringify({ message, tree: newTree.sha, parents: [headSha] })
  });
  await githubRequest(token, `/git/refs/heads/${REPO.branch}`, {
    method: 'PATCH',
    body: JSON.stringify({ sha: commit.sha, force: false })
  });
  return commit.sha;
}

async function waitForVersion(id, expected, timeout = 300000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    await new Promise((resolve) => window.setTimeout(resolve, 5000));
    try {
      const response = await fetch(new URL(`./versions/${id}.json?t=${Date.now()}`, document.baseURI), { cache: 'no-store' });
      if (response.ok && (await response.text()) === expected) return true;
    } catch { /* deploy in progress */ }
  }
  return false;
}

let testTab = null;

function openTestTab() {
  try {
    testTab = window.open('about:blank', '_blank');
  } catch {
    testTab = null;
  }
  if (testTab) {
    try {
      testTab.document.title = 'Waiting for the Render deploy';
      testTab.document.body.textContent = 'Waiting for the Render deploy…';
    } catch { /* ignore */ }
  }
  return testTab;
}

function testTabMessage(text) {
  if (!testTab || testTab.closed) return;
  try {
    testTab.document.body.textContent = text;
  } catch { /* ignore */ }
}

function showTestLink(url, id) {
  const link = $('test-link');
  if (!link) return;
  link.href = url;
  link.textContent = `Open ?version=${id}`;
  link.hidden = false;
}

async function saveAndTest() {
  const config = validatedConfig();
  if (!config) return;
  const id = config.id;
  const token = $('github-token').value.trim();
  const hook = $('render-hook').value.trim();
  if (!token) {
    setStatus('Paste a GitHub token with Contents: read & write for this repo.', 'error');
    $('github-token').focus();
    return;
  }
  try { window.sessionStorage.setItem(TOKEN_KEY, token); } catch { /* ignore */ }
  try { if (hook) window.localStorage.setItem(HOOK_KEY, hook); } catch { /* ignore */ }

  // Open the test tab now, inside the click. Opening it after the awaits below would be popup-blocked.
  testTab = hook ? openTestTab() : null;

  setStatus('Checking GitHub token…');
  if (!(await checkToken())) {
    testTab?.close();
    setStatus('Fix the GitHub token (see the message under it), then try again.', 'error');
    return;
  }

  const entries = [];
  const glbFile = $('glb-file').files[0];
  if (glbFile) {
    const repoPath = assetPath(id, glbFile.name).slice(2);
    config.character.glb = `./${repoPath}`;
    entries.push({ path: repoPath, file: glbFile });
  }
  for (const [fileField, , clip] of FILE_FIELDS) {
    const file = $(fileField).files[0];
    if (!file) continue;
    const repoPath = assetPath(id, file.name).slice(2);
    config.character.animations[clip] = `./${repoPath}`;
    entries.push({ path: repoPath, file });
  }
  const configText = `${JSON.stringify(config, null, 2)}\n`;
  entries.push({ path: `versions/${id}.json`, text: configText });
  const testUrl = new URL(`./?version=${encodeURIComponent(id)}&draft=0&t=${Date.now()}`, document.baseURI).href;

  const button = $('save-test');
  const original = button.textContent;
  button.disabled = true;
  setStatus('Starting…');
  try {
    const commit = await commitToGitHub(token, entries, `Add version "${id}" from the admin`, (message) => setStatus(message));
    showTestLink(testUrl, id);
    setStatus(`Committed ${commit.slice(0, 7)}. ${hook ? 'Triggering Render…' : 'No deploy hook set; deploy manually, then use the link below.'}`);
    if (hook) {
      try {
        await fetch(hook, { method: 'POST', mode: 'no-cors' });
      } catch {
        testTabMessage('The Render hook could not be reached. Trigger the deploy manually, then use the link in the admin tab.');
        setStatus(`Committed ${commit.slice(0, 7)}, but the Render hook could not be reached from the browser. Trigger it manually, then use the link below.`, 'error');
        return;
      }
      setStatus('Waiting for the Render deploy (usually one to two minutes)…');
      testTabMessage('Waiting for the Render deploy…');
      const deployed = await waitForVersion(id, configText);
      if (deployed) {
        setStatus('Deployed. Opening the new version… (or use the link below)', 'ok');
        if (testTab && !testTab.closed) testTab.location.href = testUrl;
      } else {
        testTabMessage('Timed out waiting for the deploy. Use the link in the admin tab once Render finishes.');
        setStatus(`Committed and triggered, but versions/${id}.json did not update within 5 minutes. Check Render, then use the link below.`, 'error');
      }
    }
  } catch (error) {
    testTab?.close();
    setStatus(`Save & Test failed: ${error.message}`, 'error');
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

// --- Wiring ---

function prefillSettings() {
  try { $('github-token').value = window.sessionStorage.getItem(TOKEN_KEY) || ''; } catch { /* ignore */ }
  try { $('render-hook').value = window.localStorage.getItem(HOOK_KEY) || ''; } catch { /* ignore */ }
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

  $('save-test').addEventListener('click', saveAndTest);

  $('check-token').addEventListener('click', checkToken);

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
      ? `Draft for "${config.id}" saved in this browser. Preview with ?version=${config.id}; Save & Test publishes it.`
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
  fileInputs();
}

wireGate();
wire();
prefillSettings();
fillForm(BUILTIN_DEFAULTS);
const params = new URLSearchParams(window.location.search);
const requested = params.get('version');
if (requested) loadVersion(requested, { quiet: true }).then((loaded) => {
  if (loaded) setStatus(`Loaded version "${versionId(requested)}".`, 'ok');
});
if (isUnlocked()) showApp();
