import test from 'node:test';
import assert from 'node:assert/strict';
import { exhibitionCollection } from '../src/data/collection.ts';
import { placeCollection, halls } from '../src/data/gallery.ts';
import { exhibitPresentation, exhibitVisible } from '../src/museum/exhibitPresentation.ts';
import { scanBounds } from './glb-bounds.mjs';
import { inspectionDistance, walkable } from '../src/museum/layout.ts';

test('statue scans are open, enlarged, supported and moved into the sculpture gallery', () => {
  const statues = exhibitionCollection.filter(a => a.category === 'Statues');
  assert.equal(statues.length, 10);
  assert.equal(exhibitionCollection.filter(a => a.hall === 'lobby').length, 0);
  for (const a of statues) {
    const display = exhibitPresentation(a), { size } = scanBounds(a);
    assert.equal(a.hall, 'sculptures');
    assert.equal(display.glass, false);
    assert.equal(display.scale, 1.28);
    assert.ok(size.x * display.scale < display.width, a.id + ' fits plinth width');
    assert.ok(size.z * display.scale < display.depth, a.id + ' fits plinth depth');
    assert.ok(size.y * display.scale + display.base < 4, a.id + ' fits room height');
  }
});

test('inspection orbit and zoom cannot place the camera inside another exhibit or a wall', () => {
  for (const p of placeCollection(exhibitionCollection)) {
    for (const requested of [3.1, 4.6, 5.6, 7.84]) {
      for (let step = 0; step < 16; step++) {
        const angle = step * Math.PI / 8;
        const distance = inspectionDistance(p.x, p.z, angle, requested);
        assert.ok(distance <= requested);
        assert.ok(walkable(p.x + Math.sin(angle) * distance, p.z + Math.cos(angle) * distance), `${p.artifact.id} orbit ${step}, distance ${requested}`);
      }
    }
  }
});

test('room loading keeps the current gallery and doorway view, but excludes collections behind walls', () => {
  const placements = placeCollection(exhibitionCollection);
  for (const hall of halls.filter(h => h.id !== 'lobby')) {
    const shown = placements.filter(p => exhibitVisible(p.artifact, p.x, p.z, hall.spawn[0], hall.spawn[2], hall.id));
    assert.ok(shown.length > 0);
    assert.ok(shown.every(p => p.artifact.hall === hall.id));
    assert.ok(placements.some(p => p.artifact.hall === hall.id && exhibitVisible(p.artifact, p.x, p.z, Math.sign(hall.spawn[0]) * 4, hall.doorZ, 'lobby')), hall.id + ' visible at doorway');
  }
  assert.equal(placements.filter(p => exhibitVisible(p.artifact, p.x, p.z, 0, 10, 'lobby')).length, 0);
});
