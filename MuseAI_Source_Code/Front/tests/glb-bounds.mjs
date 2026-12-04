import fs from 'node:fs';
import * as T from 'three';
export function scanBounds(a) {
 const bytes=fs.readFileSync(new URL('../public'+a.model.url,import.meta.url));
 if(bytes.toString('utf8',0,4)!=='glTF'||bytes.readUInt32LE(8)!==bytes.length)throw new Error(a.id+' invalid GLB');
 const length=bytes.readUInt32LE(12),doc=JSON.parse(bytes.toString('utf8',20,20+length));
 const binary=bytes.subarray(28+length),bounds=new T.Box3();let vertices=0,triangles=0;
 function visit(i,parent) {
  const n=doc.nodes[i];const local=n.matrix?new T.Matrix4().fromArray(n.matrix):new T.Matrix4().compose(new T.Vector3(...(n.translation??[0,0,0])),new T.Quaternion(...(n.rotation??[0,0,0,1])),new T.Vector3(...(n.scale??[1,1,1])));
  const matrix=parent.clone().multiply(local);
  if(n.mesh!==undefined)for(const p of doc.meshes[n.mesh].primitives) {
   const a=doc.accessors[p.attributes.POSITION],v=doc.bufferViews[a.bufferView],offset=(v.byteOffset??0)+(a.byteOffset??0),stride=v.byteStride??12;
   if(a.componentType!==5126)throw new Error('Expected float mesh positions');
   for(let j=0;j<a.count;j++){
    const at=offset+j*stride,point=new T.Vector3(binary.readFloatLE(at),binary.readFloatLE(at+4),binary.readFloatLE(at+8)).applyMatrix4(matrix);
    if(!point.toArray().every(Number.isFinite))throw new Error('Non-finite model geometry');
    bounds.expandByPoint(point);
   }
   vertices+=a.count;triangles+=(p.indices===undefined?a.count:doc.accessors[p.indices].count)/3;
  }
  n.children?.forEach(c=>visit(c,matrix));
 }
 const root=new T.Matrix4().makeRotationFromEuler(new T.Euler(...a.model.rotation));
 doc.scenes[doc.scene??0].nodes.forEach(i=>visit(i,root));
 const size=bounds.getSize(new T.Vector3());size.multiplyScalar(a.model.length/Math.max(size.x,size.y,size.z));
 return {size,doc,bytes,vertices,triangles};
}
