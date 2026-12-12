const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');

const html = readFileSync(join(__dirname, '../index.html'), 'utf8');
const importMap = html.match(/<script type="importmap">([^]*?)<\/script>/);
const preloads = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)"\s*\/>/g)];
const entries = [...html.matchAll(/<script type="module" src="([^"]+)"><\/script>/g)];

test('city module preloads start after the import map and before stylesheets', () => {
  assert.ok(importMap);
  assert.ok(preloads.length > 0);
  const stylesheetIndex = html.indexOf('rel="stylesheet"');
  for (const preload of preloads) {
    assert.ok(importMap.index < preload.index);
    assert.ok(preload.index < stylesheetIndex);
  }
  assert.equal(entries.length, 1);
  assert.ok(importMap.index < entries[0].index);
  assert.ok(entries[0].index < stylesheetIndex, 'the module graph starts loading early too');
  const { imports } = JSON.parse(importMap[1]);
  assert.equal(imports.three, imports['three/webgpu'], 'Three.js aliases share one module instance');
  assert.match(imports.three, /^\.\/vendor\/three\/build\//, 'Three.js is served locally');
  assert.match(imports['three/addons/'], /^\.\/vendor\/three\/examples\/jsm\/$/, 'addons are served locally');
});

test('the default version config carries every admin field', () => {
  const version = JSON.parse(readFileSync(join(__dirname, '../versions/default.json'), 'utf8'));
  assert.equal(version.id, 'default');
  for (const key of ['title', 'subtitle', 'tagline']) assert.equal(typeof version[key], 'string', key);
  assert.match(version.car.color, /^#[0-9a-f]{6}$/i);
  assert.equal(typeof version.car.plate, 'string');
  assert.equal(typeof version.character.glb, 'string');
  assert.equal(version.character.titleExtras, true, 'the Violet title screen opts into the dance/punch extras');
  for (const clip of ['walk', 'idle', 'idleTurn', 'jump', 'title', 'dance', 'punch']) {
    assert.equal(typeof version.character.animations[clip], 'string', clip);
  }
  assert.ok(Array.isArray(version.opening.lines) && version.opening.lines.length > 0);
});

test('native module entry and imports share canonical preloaded URLs on GitHub Pages', () => {
  const links = preloads.map((match) => match[1]);
  assert.equal(links.length, 51);
  assert.equal(new Set(links).size, links.length, 'each module is preloaded once');
  assert.equal(entries.length, 1);
  assert.equal(entries[0][1], './js/main.js');
  assert.ok(links.includes(entries[0][1]));
  assert.equal([...html.matchAll(/<script\b/g)].length, 2, 'only the import map and native entry are needed');
  const base = 'https://example.test/slop-newyork/';
  const urls = new Set(links.map((src) => new URL(src, base).href));
  for (const src of links) {
    assert.match(src, /^\.\/js\/[\w-]+\.js$/, 'preloads use the same unversioned paths as native imports');
    const source = readFileSync(join(__dirname, '..', src), 'utf8');
    for (const [, specifier] of source.matchAll(/(?:\bfrom\s*|\bimport\s*)['"](\.[^'"]+)['"]/g)) {
      const url = new URL(specifier, new URL(src, base));
      assert.ok(urls.has(url.href), `${src} imports an unpreloaded or mismatched URL: ${specifier}`);
    }
  }
});
