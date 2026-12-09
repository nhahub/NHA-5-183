import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {exhibitionCollection} from '../src/data/collection.ts';
import {photoDisplays} from '../src/museum/layout.ts';
import {placeCollection} from '../src/data/gallery.ts';
import {scanBounds} from './glb-bounds.mjs';
test('every statue and funerary exhibit has its own attributed self-contained scan',()=>{
 const scans=exhibitionCollection.filter(a=>a.model);
 assert.equal(exhibitionCollection.filter(a=>a.category==='Statues').length,10);
 assert.equal(exhibitionCollection.length,67);
 assert.ok(exhibitionCollection.filter(a=>['Statues','Sarcophagi/Coffins'].includes(a.category)).every(a=>a.model));
 const urls=new Set();
 for(const a of scans){
  assert.ok(!urls.has(a.model.url),a.id+' must not reuse another object');urls.add(a.model.url);
  const {size,doc,bytes,vertices}=scanBounds(a);
  assert.ok(vertices>1000,a.id);
  assert.ok(doc.buffers.every(b=>!b.uri)&&(doc.images??[]).every(i=>Number.isInteger(i.bufferView)),a.id+' is self-contained');
  assert.ok(bytes.length<9_000_000,a.id+' stays within the model transfer budget');
  size.toArray().forEach((d,i)=>assert.ok(Math.abs(d-a.model.dimensions[i])<.0001,a.id+' measured dimensions'));
  const license=new URL('../public'+a.model.url.replace(/[^/]+$/,'SOURCE_LICENSE.md'),import.meta.url);
  assert.ok(fs.existsSync(license)&&a.model.credit&&a.model.license,a.id+' attribution');
 }
});
test('all coffins rest horizontally and fit their cases, with lids identified accurately',()=>{
 const coffins=exhibitionCollection.filter(a=>a.hall==='sarcophagi');
 assert.equal(coffins.length,3);
 for(const a of coffins){
  const {size}=scanBounds(a);
  assert.ok(size.x>size.y*2&&size.x>size.z*2,a.id+' long axis is horizontal');
  const p=placeCollection(exhibitionCollection).find(p=>p.artifact.id===a.id);
  const support=photoDisplays.find(b=>b.x===p.x&&b.z===p.z);
  assert.ok(support.w>size.x+.5&&support.d>size.z+.4,a.id+' fits its support');
  const caseHeight=Math.max(.78,a.model.dimensions[1]+.16);
  assert.ok(size.y+.075<caseHeight+.02,a.id+' does not protrude through glass');
 }
 assert.match(coffins.find(a=>a.id==='BONN_GV175').model.note,/lid, not a complete coffin/i);
 for(const a of coffins.filter(a=>a.id.startsWith('BERLIN_TAIRKAP_')))assert.match(a.model.note,/Matching scanned lid and case/);
});
