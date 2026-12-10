import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { artifactDimensions, artifactProfiles, createArtifactGeometry } from '../src/museum/artifactGeometry.ts';
import { canDisplayArtifact, excludedArtifactIds } from '../src/data/exhibition.ts';
import { placeCollection } from '../src/data/gallery.ts';
import { readProgress } from '../src/services/progress.ts';
const source=JSON.parse(fs.readFileSync(new URL('../src/data/artifacts.json',import.meta.url)));
const active=source.filter(a=>canDisplayArtifact(a.id));
test('visual curation retains the requested mix and only explicitly reviewed source records',()=>{
  assert.equal(active.length,54); assert.equal(excludedArtifactIds.length,93);
  assert.equal(active.length+excludedArtifactIds.length,source.length);
  for(const a of active) {assert.equal(artifactProfiles[a.id].reviewed,true);}
  assert.equal(active.filter(a=>a.hall==='sculptures').length,0);
  assert.equal(active.filter(a=>a.hall==='sarcophagi').length,0);
  assert.ok(placeCollection(source).every(p=>canDisplayArtifact(p.artifact.id)));
});
test('every exhibited approximation is a finite, indexed 3D volume within the smaller display scale',()=>{
  for(const a of active){
    const g=createArtifactGeometry(a),d=artifactDimensions(a);
    assert.ok(d.height<=(a.hall==='sarcophagi'?2.10001:1.65001) && d.width<=1.50001,a.id);
    assert.ok(g.boundingBox.max.z-g.boundingBox.min.z>0,a.id);
    assert.ok([...g.attributes.position.array,...g.attributes.normal.array,...g.attributes.uv.array].every(Number.isFinite),a.id);
    assert.ok([...g.index.array].every(i=>i<g.attributes.position.count),a.id);
    assert.equal(g.groups.length,2,'source-photo front is separate from approximate sides/back');
    g.dispose();
  }
});
test('saved progress discards removed exhibit IDs so completion cannot exceed the active collection',()=>{
  const old=globalThis.localStorage;
  globalThis.localStorage={getItem:()=>JSON.stringify({discovered:[active[0].id,excludedArtifactIds[0]],halls:['sculptures'],questions:0})};
  try{assert.deepEqual(readProgress().discovered,[active[0].id]);}finally{globalThis.localStorage=old;}
});
