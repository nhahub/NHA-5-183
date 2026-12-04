import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const temp = new URL('../tmp/museum-entry-test/', import.meta.url);
mkdirSync(temp, { recursive: true });
await build({
  entryPoints: [fileURLToPath(new URL('../src/App.tsx', import.meta.url))],
  outfile: fileURLToPath(new URL('app.mjs', temp)), bundle: true, platform: 'node', format: 'esm',
  packages: 'external', loader: { '.css': 'empty' },
  define: { 'import.meta.env.VITE_MUSEAI_API_BASE_URL': '""', 'import.meta.env.VITE_MUSEAI_ELIGIBLE_IDS': '""' },
  plugins: [{ name: 'scene-outside-ui-test', setup(b) {
    b.onLoad({ filter: /(?:MuseumScene|ModelViewer|ArtifactModelStage)\.tsx$/ }, () => ({ contents: 'export default function Scene() { return null; }', loader: 'js' }));
  } }],
});
const previous = { window: globalThis.window, document: globalThis.document };
after(() => { Object.assign(globalThis, previous); rmSync(temp, { recursive: true, force: true }); });
let serial = 0;
async function render(pathname, fullscreen = false) {
  globalThis.window = { location: { pathname, search: '' } };
  globalThis.document = { fullscreenElement: fullscreen ? {} : null };
  globalThis.localStorage = { getItem: () => 'en' };
  const { default: App } = await import(new URL('app.mjs?case=' + serial++, temp));
  return renderToStaticMarkup(React.createElement(App));
}
test('closed temple door is the primary entrance and discovery is preserved', async () => {
  const html = await render('/');
  assert.match(html, /class="temple-door"/);
  assert.match(html, /Open the temple doors and enter the museum/);
  assert.match(html, /class="entrance-discover" href="\/explore"/);
  assert.doesNotMatch(html, /museum-bottom|Museum map|entrance-directory/);
});

test('direct museum route opens the tour without the landing or welcome dialog', async () => {
  const html = await render('/museum');
  assert.match(html, /class="app museum"/);
  assert.doesNotMatch(html, /landing-content|welcome-panel|Masks Hall|Jewelry Hall/);
});
test('fullscreen museum starts in immersive mode with reachable restore and exit controls', async () => {
  const html = await render('/museum', true);
  assert.match(html, /class="app museum immersive"/);
  assert.match(html, /aria-label="Show controls"/);
  assert.match(html, /aria-label="Exit fullscreen"/);
});


test('gallery navigation and AI remain reachable after removing maps and bottom navigation', async () => {
  const html=await render('/museum');
  assert.match(html, /aria-label="Choose a gallery"/);
  assert.match(html, /<span>A<\/span>The Grand Atrium/);
  assert.match(html, /aria-label="Open Musi Ai guide"/);
  assert.match(html, /aria-label="Artifact collection"/);
  assert.match(html, /aria-label="Finish your visit"/);
  assert.doesNotMatch(html, /museum-bottom|hall-navigation|minimap|Museum map/);
});
