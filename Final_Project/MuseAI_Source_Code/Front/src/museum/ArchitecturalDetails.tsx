import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { columns } from "./layout";

function tint(g: THREE.BufferGeometry, color: string) {
  const c = new THREE.Color(color), count = g.getAttribute("position").count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) c.toArray(colors, i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return g;
}
function join(parts: THREE.BufferGeometry[]) {
  const merged = mergeGeometries(parts)!;
  parts.forEach(g => g.dispose());
  return merged;
}
// Static architectural decoration is batched by material instead of hundreds of draws.
export default function ArchitecturalDetails() {
  const geometry = useMemo(() => {
    const gold: THREE.BufferGeometry[] = [], stone: THREE.BufferGeometry[] = [], glow: THREE.BufferGeometry[] = [];
    for (const { x, z } of columns) {
      stone.push(tint(new THREE.BoxGeometry(1.3, .3, 1.3).translate(x,.15,z),"#352517"));
      gold.push(tint(new THREE.CylinderGeometry(.38,.49,5.1,24).translate(x,2.85,z),"#a9762e"));
      [0.36,0.48,1.1,4.45,4.55,5.3,5.6].forEach((y,i) => gold.push(tint(new THREE.CylinderGeometry(i>4?.68:.52,i>4?.53:.52,i===5?.4:.09,24).translate(x,y,z),i%2?"#cc9a3f":"#eec571")));
      for(let i=0;i<12;i++) {
        const a=i*Math.PI/6;
        gold.push(tint(new THREE.BoxGeometry(.018,3.1,.032).rotateY(-a).translate(x+Math.cos(a)*.427,2.8,z+Math.sin(a)*.427),"#e6b65b"));
      }
      gold.push(tint(new THREE.BoxGeometry(1.5,.23,1.5).translate(x,5.87,z),"#bf934b"));
      glow.push(new THREE.BoxGeometry(.62,.025,.05).translate(x,.33,z+.6));
    }
    for(let i=0;i<42;i++) gold.push(tint(new THREE.BoxGeometry(66,.006,.014).translate(0,.002,14-i*2),"#a18453"));
    for(let i=0;i<34;i++) gold.push(tint(new THREE.BoxGeometry(.014,.006,83).translate(-33+i*2,.002,-27.5),"#a18453"));
    return { gold:join(gold), stone:join(stone), glow:join(glow) };
  },[]);
  useEffect(() => () => Object.values(geometry).forEach(g=>g.dispose()),[geometry]);
  return <group>
    <mesh geometry={geometry.gold} castShadow receiveShadow><meshStandardMaterial vertexColors metalness={.68} roughness={.34}/></mesh>
    <mesh geometry={geometry.stone} castShadow receiveShadow><meshStandardMaterial vertexColors roughness={.6}/></mesh>
    <mesh geometry={geometry.glow}><meshBasicMaterial color="#ffd48c"/></mesh>
  </group>;
}
