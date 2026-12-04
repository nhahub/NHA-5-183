import { useEffect, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import { useTexture } from "@react-three/drei";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import * as THREE from "three";
import { halls, hallCode, hallCount, placements } from "../data/museum";
import type { Lang } from "../data/types";
import { walls } from "./layout";
import WorldPlaque from "./WorldPlaque";
import ArchitecturalDetails from "./ArchitecturalDetails";

export function Block({
  position,
  size,
  color = "#25211b",
  metalness = 0.15,
  roughness = 0.55,
}: {
  position: [number, number, number];
  size: [number, number, number];
  color?: string;
  metalness?: number;
  roughness?: number;
}) {
  return (
    <mesh position={position} receiveShadow castShadow>
      <boxGeometry args={size} />
      <meshStandardMaterial
        color={color}
        metalness={metalness}
        roughness={roughness}
      />
    </mesh>
  );
}

function Reflections() {
  const { gl, scene, invalidate } = useThree();
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl),
      room = new RoomEnvironment();
    const env = pmrem.fromScene(room, 0.04),
      previous = scene.environment;
    scene.environment = env.texture;
    scene.environmentIntensity = 0.38;
    invalidate();
    room.dispose();
    pmrem.dispose();
    return () => {
      scene.environment = previous;
      env.dispose();
    };
  }, [gl, scene, invalidate]);
  return null;
}
function ReliefWall({
  x,
  z,
  w,
  d,
}: {
  x: number;
  z: number;
  w: number;
  d: number;
}) {
  const original = useTexture("/egyptian-sandstone-relief.webp");
  const texture = useMemo(() => {
    const t = original.clone();
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(Math.max(w, d) / 3, 1.55);
    t.needsUpdate = true;
    return t;
  }, [original, w, d]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <mesh position={[x, 3, z]} receiveShadow>
      <boxGeometry args={[w, 6, d]} />
      <meshStandardMaterial
        map={texture}
        bumpMap={texture}
        bumpScale={0.085}
        color="#c5a363"
        roughness={0.86}
      />
    </mesh>
  );
}
export default function Architecture({ lang }: { lang: Lang }) {
  const original = useTexture("/black-marble.webp");
  const marble = useMemo(() => {
    const t = original.clone();
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(16.5, 20.75);
    t.needsUpdate = true;
    return t;
  }, [original]);
  useEffect(() => () => marble.dispose(), [marble]);
  const bustTarget = useMemo(() => {
    const t = new THREE.Object3D();
    const p = placements.find(p => p.artifact.id === "NEFERTITI_REPLICA")!;
    t.position.set(p.x, 1.9, p.z);
    return t;
  }, []);
  const coffinTarget = useMemo(() => {
    const t = new THREE.Object3D();
    const p = placements.find((p) => p.artifact.id === "BONN_GV175")!;
    t.position.set(p.x, 0.8, p.z);
    return t;
  }, []);
  return (
    <>
      <color attach="background" args={["#21160c"]} />
      <fog attach="fog" args={["#2d1b0d", 24, 68]} />
      <Reflections />
      {/* A gilded threshold opens onto the unobstructed atrium. */}
      <Block position={[0, 5.1, -6]} size={[9.5, 0.55, 0.55]} color="#b7883d" metalness={0.8} />
      <Block position={[0, 4.78, -6]} size={[9.3, 0.06, 0.62]} color="#f1cc82" metalness={0.85} />
      <ambientLight intensity={0.32} color="#fff8ec" />
      <hemisphereLight args={["#fff8ed", "#373127", 0.65]} />
      <directionalLight position={[3, 8, 6]} intensity={1.05} color="#fff4e4" />
      <primitive object={bustTarget} />
      <primitive object={coffinTarget} />
      <spotLight
        position={[bustTarget.position.x + 1, 5.5, bustTarget.position.z + 3]}
        target={bustTarget}
        angle={0.55}
        penumbra={0.7}
        intensity={34}
        distance={13}
        color="#fff1d7"
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-bias={-0.0003}
      />
      <spotLight
        position={[coffinTarget.position.x + 1, 5, coffinTarget.position.z + 2]}
        target={coffinTarget}
        angle={0.6}
        penumbra={0.7}
        intensity={26}
        distance={12}
        color="#fff3df"
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-bias={-0.0003}
      />
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.02, -27.5]}
        receiveShadow
      >
        <planeGeometry args={[66, 83]} />
        <meshStandardMaterial map={marble} roughness={0.32} metalness={0.38} envMapIntensity={0.45} color="#35332e" />
      </mesh>
      <ArchitecturalDetails />
      {[-1, 1].map((s) => (
        <Block
          key={s}
          position={[s * 2.9, 0.005, -27.5]}
          size={[0.1, 0.01, 83]}
          color="#d4a853"
          metalness={0.8}
        />
      ))}
      {halls.map((h) => {
        const [x1, x2, z1, z2] = h.bounds;
        return (
          <group key={h.id}>
            <Block
              position={[(x1 + x2) / 2, 6.1, (z1 + z2) / 2]}
              size={[x2 - x1, 0.2, z2 - z1]}
              color="#161511"
              metalness={0.25}
            />
            {Array.from({ length: Math.ceil((z2 - z1) / 4) }, (_, i) => (
              <group key={i}>
                <Block
                  position={[(x1 + x2) / 2, 5.91, z1 + 2 + i * 4]}
                  size={[x2 - x1, 0.22, 0.28]}
                  color="#9d702e"
                  metalness={0.62}
                />
                <mesh
                  position={[(x1 + x2) / 2, 5.79, z1 + 2 + i * 4]}
                  rotation={[Math.PI / 2, 0, 0]}
                >
                  <planeGeometry args={[Math.min(x2 - x1 - 2, 8), 0.08]} />
                  <meshBasicMaterial color="#ffdd98" side={THREE.DoubleSide} />
                </mesh>
              </group>
            ))}
            <pointLight
              position={[(x1 + x2) / 2, 3.7, (z1 + z2) / 2]}
              intensity={12}
              distance={17}
              decay={2}
              color="#ffbf66"
            />
          </group>
        );
      })}
      {walls.map((b, i) => (
        <group key={i}>
          <ReliefWall {...b} />
          <Block
            position={[b.x, 0.3, b.z]}
            size={[b.w + 0.05, 0.6, b.d + 0.05]}
            color="#12120f"
          />
          {[0.68, 4.95, 5.35].map((y) => (
            <Block
              key={y}
              position={[b.x, y, b.z]}
              size={[b.w + 0.08, y === 5.35 ? 0.18 : 0.045, b.d + 0.08]}
              color="#d3a54f"
              metalness={0.75}
            />
          ))}
        </group>
      ))}
      {halls
        .filter((h) => h.doorZ !== undefined)
        .map((h) => {
          const side = Math.sign(h.spawn[0]);
          return (
            <group key={h.id}>
              <Block
                position={[side * 5, 4.55, h.doorZ!]}
                size={[0.7, 0.5, 4.6]}
                color="#c49b4d"
                metalness={0.7}
              />
              <WorldPlaque
                title={`${hallCode(h)} · ${lang === "ar" ? h.ar : h.en}`}
                subtitle={`${hallCount(h.id)} ${lang === "ar" ? "قطعة" : "OBJECTS"}`}
                position={[side * 4.73, 3.95, h.doorZ!]}
                rotation={(-side * Math.PI) / 2}
                width={3.4}
                height={0.7}
              />
            </group>
          );
        })}
    </>
  );
}
