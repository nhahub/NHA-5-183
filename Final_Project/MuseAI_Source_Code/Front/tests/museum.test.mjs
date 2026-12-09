import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  walkable,
  walls,
  columns,
  photoDisplays,
  featureDisplays,
} from "../src/museum/layout.ts";
import { halls, archiveHalls, placeCollection, getHall, nearestExhibit } from "../src/data/gallery.ts";
import { exhibitionCollection } from '../src/data/collection.ts';
import { makeQuiz } from "../src/services/quiz.ts";
import { canDisplayArtifact } from '../src/data/exhibition.ts';
const artifacts = JSON.parse(
  fs.readFileSync(
    new URL("../src/data/artifacts.json", import.meta.url),
    "utf8",
  ),
);
test("expanded collection retains all 147 supplied IDs and 208 photographs", () => {
  assert.equal(artifacts.length, 147);
  assert.equal(new Set(artifacts.map((a) => a.id)).size, 147);
  assert.equal(artifacts.reduce((n, a) => n + a.images.length, 0), 208);
  assert.deepEqual(Object.fromEntries(["Statues", "Sarcophagi/Coffins", "Papyrus", "Stelae"].map(c =>
    [c, artifacts.filter(a => a.category === c).length])), { Statues: 37, "Sarcophagi/Coffins": 50, Papyrus: 30, Stelae: 30 });
  for (const a of artifacts) {
    assert.ok(archiveHalls.some(h => h.id === a.hall));
    assert.ok(fs.existsSync(new URL("../public/gallery/" + a.id + ".jpg", import.meta.url)));
    assert.ok(a.description);
    assert.ok(a.images.length);
    for (const im of a.images) {
      assert.ok(fs.existsSync(new URL("../public" + im.url, import.meta.url)));
      assert.ok(
        im.url.split("/").at(-1).startsWith(a.id),
        "Image must belong to the selected artifact",
      );
    }
  }
});
test("walls, columns, and exhibits block movement, while doorways remain open", () => {
  for (const b of [...walls, ...columns, ...photoDisplays, ...featureDisplays])
    assert.equal(walkable(b.x, b.z), false);
  for (const h of halls) {
    assert.ok(walkable(h.spawn[0], h.spawn[2]), h.id + " spawn");
    if (h.doorZ !== undefined) assert.ok(walkable(Math.sign(h.spawn[0]) * 5, h.doorZ), h.id + " doorway");
  }
  assert.equal(walkable(0, 14), false);
  assert.equal(walkable(0, -70), false);
  assert.equal(walkable(38, 0), false);
  assert.equal(halls.length, 5);
  assert.ok(halls.filter(h => h.id !== "lobby").every(h => exhibitionCollection.some(a => a.hall === h.id)));
});
test("all halls and all displayed objects are reachable from the atrium", () => {
  const seen = new Set(["0,20"]);
  const queue = [[0, 20]];
  for (let i = 0; i < queue.length; i++) {
    const [x, z] = queue[i];
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const xx = x + dx,
        zz = z + dz,
        key = `${xx},${zz}`;
      if (!seen.has(key) && walkable(xx / 2, zz / 2)) {
        seen.add(key);
        queue.push([xx, zz]);
      }
    }
  }
  for (const h of halls) assert.ok(seen.has(`${h.spawn[0] * 2},${h.spawn[2] * 2}`), h.id);
  for (const b of photoDisplays)
    assert.ok(
      queue.some(([x, z]) => Math.hypot(x / 2 - b.x, z / 2 - b.z) < 3.5),
      `Artifact at ${b.x},${b.z} is inaccessible`,
    );
});
test("quizzes use visited source records and four distinct answers", () => {
  assert.deepEqual(makeQuiz([], artifacts), []);
  const visited = artifacts.slice(0, 5),
    quiz = makeQuiz(visited, artifacts);
  assert.equal(quiz.length, 5);
  for (const q of quiz) {
    assert.ok(visited.includes(q.artifact));
    assert.equal(q.options.length, 4);
    assert.equal(new Set(q.options).size, 4);
    assert.ok(q.options.includes(q.answer));
    assert.equal(q.answer, q.artifact[q.field]);
  }
});
test("every record is displayed in its own hall and its inspection viewpoint is walkable", () => {
  const placements = placeCollection(exhibitionCollection);
  const displayed = exhibitionCollection.filter(a => canDisplayArtifact(a.id));
  assert.equal(placements.length, displayed.length);
  assert.equal(new Set(placements.map(p => p.artifact.id)).size, displayed.length);
  for (const p of placements) {
    assert.equal(getHall(p.x, p.z), p.artifact.hall, p.artifact.id);
    const x = p.x + Math.sin(p.rotation) * 2.8;
    const z = p.z + Math.cos(p.rotation) * 2.8;
    assert.ok(walkable(x, z), p.artifact.id + " inspection viewpoint");
    assert.equal(nearestExhibit(placements, x, z)?.id, p.artifact.id, "Examine selects " + p.artifact.id);
  }
});
test("the floor plan has matched left and right wings without empty galleries", () => {
  const left = halls.filter(h => h.bounds[1] === -5);
  const right = halls.filter(h => h.bounds[0] === 5);
  assert.equal(left.length, 2);
  assert.equal(right.length, 2);
  for (const h of left) assert.ok(right.some(r =>
    r.bounds[0] === -h.bounds[1] && r.bounds[1] === -h.bounds[0] &&
    r.bounds[2] === h.bounds[2] && r.bounds[3] === h.bounds[3]));
});
test("the supplied 3D exhibit is a self-contained mesh with visible source licensing", () => {
  const bytes = fs.readFileSync(new URL("../public/models/nefertiti/Nefertiti.glb", import.meta.url));
  assert.equal(bytes.subarray(0,4).toString(), "glTF");
  assert.equal(bytes.readUInt32LE(4), 2);
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString());
  assert.ok(doc.meshes.length > 0);
  assert.ok(doc.accessors.some(a => a.type === "VEC3" && a.count > 1000));
  assert.ok(doc.images.every(i => Number.isInteger(i.bufferView)));
  assert.ok(doc.buffers.every(b => !b.uri));
  assert.match(fs.readFileSync(new URL("../public/models/nefertiti/SOURCE_LICENSE.md", import.meta.url), "utf8"), /CC BY-NC/);
});
