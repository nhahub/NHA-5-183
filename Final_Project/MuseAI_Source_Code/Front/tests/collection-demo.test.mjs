import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const temp = new URL('../tmp/collection-demo-test/', import.meta.url);
mkdirSync(temp, { recursive: true });
await build({
  entryPoints: [fileURLToPath(new URL('../src/intelligence/client.ts', import.meta.url))],
  outfile: fileURLToPath(new URL('client.mjs', temp)), bundle: true, platform: 'node', format: 'esm',
  define: { 'import.meta.env.VITE_MUSEAI_API_BASE_URL': '""', 'import.meta.env.VITE_MUSEAI_ELIGIBLE_IDS': '""' },
});
const originalWindow = globalThis.window;
globalThis.window = new EventTarget();
const { museumApi, mlCollection } = await import(new URL('client.mjs', temp));
const fingerprints = JSON.parse(readFileSync(new URL('../src/intelligence/fingerprints.json', import.meta.url)));
const fileFor = a => new File([readFileSync(new URL('../public' + a.images[0].url, import.meta.url))], 'upload.jpg', { type: 'image/jpeg' });
after(() => { globalThis.window = originalWindow; rmSync(temp, { recursive: true, force: true }); });

test('demo image index covers every source view without losing shared candidates', () => {
  const selection = JSON.parse(readFileSync(new URL('../src/data/model-selection.json', import.meta.url)));
  const scans=JSON.parse(readFileSync(new URL('../src/data/scanned-artifacts.json',import.meta.url)));
  assert.deepEqual(mlCollection.map(a => a.id), [...scans.map(a=>a.id),...selection.includedIds]);
  for (const a of mlCollection) for (const im of a.images) {
    const hash = createHash('sha256').update(readFileSync(new URL('../public' + im.url, import.meta.url))).digest('hex');
    assert.ok(fingerprints[hash].includes(a.id), a.id);
  }
});
test('exact-file frontend demo recognizes each newly supplied category', async () => {
  for (const hall of ['sculptures','sarcophagi', 'papyrus', 'stelae']) {
    const a = mlCollection.find(a => a.hall === hall);
    const r = await museumApi.recognize(fileFor(a));
    assert.equal(r.status, 'identified');
    assert.deepEqual(r.candidates, [{ artifactId: a.id }]);
  }
});
test('removed statue photographs cannot reintroduce excluded exhibits through recognition', async () => {
  const source=JSON.parse(readFileSync(new URL('../src/data/artifacts.json',import.meta.url)));
  const a = source.find(a => a.id === 'EG_ST_002');
  const r = await museumApi.recognize(fileFor(a));
  assert.equal(r.status, 'unknown');
  assert.deepEqual(r.candidates, []);
});
