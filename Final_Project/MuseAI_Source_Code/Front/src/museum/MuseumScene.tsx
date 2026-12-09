import { memo, Suspense, useEffect, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Edges } from "@react-three/drei";
import ArtifactModel from "./ArtifactModel";
import * as THREE from "three";
import { ModelBoundary } from "./NefertitiModel";
import { getHall, halls, placements } from "../data/museum";
import { nearestExhibit } from "../data/gallery";
import type { Artifact, HallId, Lang } from "../data/types";
import { exhibitPresentation, exhibitVisible } from "./exhibitPresentation";
import { walkable, inspectionDistance } from "./layout";
import Architecture, { Block } from "./Architecture";
import WorldPlaque from "./WorldPlaque";

function Exhibit({
  artifact,
  position,
  rotation,
  onExamine,
}: {
  artifact: Artifact;
  position: [number, number, number];
  rotation: number;
  onExamine: (a: Artifact) => void;
}) {
  const paper = artifact.hall === "papyrus";
  const { width, depth, base, caseHeight, glass, scale } = exhibitPresentation(artifact);
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <Block
        position={[0, base / 2, 0]}
        size={[width - 0.14, base, depth - 0.12]}
        color="#14130f"
        metalness={0.35}
      />
      <Block
        position={[0, 0.07, 0]}
        size={[width, 0.14, depth]}
        color="#b68d3a"
        metalness={0.7}
      />
      <Block
        position={[0, base + 0.025, 0]}
        size={[width, 0.05, depth]}
        color="#d1a55a"
        metalness={0.8}
      />
      <Block
        position={[0, base + 0.06, 0]}
        size={[width - 0.08, 0.02, depth - 0.08]}
        color="#181b19"
      />
      {artifact.model && <WorldPlaque
        title={artifact.name}
        position={[0, base * 0.53, depth / 2 + 0.006]}
        width={Math.min(width - 0.3, 1.8)} height={0.26}
        onClick={() => onExamine(artifact)}
      />}
      <ModelBoundary
        key={artifact.id}
        fallback={<mesh position={[0, 1.2, 0]} onClick={() => onExamine(artifact)}><boxGeometry args={[0.3,0.3,0.3]} /><meshStandardMaterial color="#aa842a" wireframe /></mesh>}
      >
        <Suspense fallback={null}>
          <group
            position={[0, base + 0.075, paper ? 0.62 : 0]}
            rotation={[paper ? -Math.PI / 2 : 0, 0, 0]}
            onClick={(e) => {
              e.stopPropagation();
              onExamine(artifact);
            }}
            onPointerOver={() => {
              document.body.style.cursor = "pointer";
            }}
            onPointerOut={() => {
              document.body.style.cursor = "auto";
            }}
          >
            <group scale={scale}><ArtifactModel artifact={artifact} /></group>
          </group>
        </Suspense>
      </ModelBoundary>
      {glass && (
        <mesh position={[0, base + 0.02 + caseHeight / 2, 0]}>
          <boxGeometry
            args={[
              width - 0.04,
              caseHeight,
              depth - 0.03,
            ]}
          />
          <meshPhysicalMaterial
            color="#dedcca"
            metalness={0}
            roughness={0.08}
            transparent
            opacity={0.022}
            depthWrite={false}
          />
          <Edges color="#e8ca87" transparent opacity={0.28} />
        </mesh>
      )}
    </group>
  );
}
function NearbyExhibits({
  onExamine,
}: Pick<SceneProps, "onExamine">) {
  const [visible, setVisible] = useState<typeof placements>([]);
  const { invalidate, gl } = useThree();
  const last = useRef("");
  const frustum = useRef(new THREE.Frustum());
  const viewProjection = useRef(new THREE.Matrix4());
  const exhibitSphere = useRef(new THREE.Sphere(new THREE.Vector3(), 1.8));
  useFrame(({ camera }) => {
    const hall = getHall(camera.position.x, camera.position.z);
    camera.updateMatrixWorld();
    frustum.current.setFromProjectionMatrix(viewProjection.current.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const next = placements.filter(p => {
      if (!exhibitVisible(p.artifact, p.x, p.z, camera.position.x, camera.position.z, hall)) return false;
      if (hall !== "lobby") return true;
      exhibitSphere.current.center.set(p.x, 1.5, p.z);
      return frustum.current.intersectsSphere(exhibitSphere.current);
    });
    const key = next.map((p) => p.artifact.id).join(",");
    if (key !== last.current) {
      last.current = key;
      setVisible(next);
      gl.shadowMap.needsUpdate = true;
      invalidate();
    }
  });
  return (
    <>
      {visible.map((p) => (
        <Suspense key={p.artifact.id} fallback={null}>
          <Exhibit
            artifact={p.artifact}
            position={[p.x, 0, p.z]}
            rotation={p.rotation}
            onExamine={onExamine}
          />
        </Suspense>
      ))}
    </>
  );
}
export interface SceneProps {
  cinematic?: boolean;
  onReady?: () => void;
  lang: Lang;
  paused: boolean;
  focusArtifact: Artifact | null;
  inspectionView: { angle: number; zoom: number };
  destination: { hall: HallId; serial: number };
  discovered: string[];
  onExamine: (a: Artifact) => void;
  onShowcase: () => void;
  onShowcaseNear: (near: boolean) => void;
  onPosition: (x: number, z: number, hall: HallId) => void;
  onNear: (a: Artifact | null) => void;
  onLock: (v: boolean) => void;
  touchMove: { x: number; z: number };
}
function Controller(p: SceneProps) {
  const { camera, gl, invalidate, size } = useThree();
  const keys = useRef(new Set<string>());
  const yaw = useRef(0);
  const pitch = useRef(0);
  const drag = useRef(false);
  const touchLook = useRef({ x: 0, y: 0 });
  const tick = useRef(0);
  const target = useRef<THREE.Vector3 | null>(null);
  const focus = useRef<Artifact | null>(null);
  const nearShowcase = useRef(false);
  const returnView = useRef<{
    position: THREE.Vector3;
    yaw: number;
    pitch: number;
    destinationSerial: number;
  } | null>(null);
  useEffect(() => {
    const h = halls.find((h) => h.id === p.destination.hall) ?? halls[0];
    target.current = new THREE.Vector3(...h.spawn);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      camera.position.copy(target.current); target.current = null;
    }
    yaw.current =
      h.id === "lobby"
        ? 0
        : Math.atan2(
            h.spawn[0] - (h.bounds[0] + h.bounds[1]) / 2,
            h.spawn[2] - (h.bounds[2] + h.bounds[3]) / 2,
          );
    pitch.current = 0;
    invalidate();
  }, [p.destination]);
  useEffect(() => {
    const perspective = camera as THREE.PerspectiveCamera;
    perspective.fov = 52;
    if (p.focusArtifact) {
      const a = placements.find((a) => a.artifact.id === p.focusArtifact?.id);
      if (a) {
        if (!returnView.current)
          returnView.current = {
            position: target.current?.clone() ?? camera.position.clone(),
            yaw: yaw.current,
            pitch: pitch.current,
            destinationSerial: p.destination.serial,
          };
        const mobile = size.width <= 800;
        const horizontal =
          a.artifact.hall === "sarcophagi" || a.artifact.hall === "papyrus";
        const display = exhibitPresentation(a.artifact);
        const requestedDistance =
            (horizontal ? (mobile ? 5.6 : 3.3) : mobile ? 4.6 : Math.max(3.1, display.height * 1.5)) *
            p.inspectionView.zoom,
          angle = a.rotation + p.inspectionView.angle;
        const distance = inspectionDistance(a.x, a.z, angle, requestedDistance);
        // A wider portrait view fits the enlarged statue without backing into
        // another exhibit. Adjust the lens when a wall limits orbit distance.
        const baseFov = mobile && !horizontal ? 68 : 52;
        perspective.fov = Math.min(90, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(baseFov / 2)) * requestedDistance / distance)));
        target.current = new THREE.Vector3(
          a.x + Math.sin(angle) * distance,
          horizontal ? 2.55 : display.base + display.height * 0.55,
          a.z + Math.cos(angle) * distance,
        );
        yaw.current = angle + (mobile ? 0 : p.lang === "ar" ? 0.23 : -0.23);
        pitch.current = horizontal
          ? mobile
            ? -0.53
            : -0.44
          : mobile
            ? -0.29
            : 0.02;
      }
    } else if (returnView.current) {
      if (returnView.current.destinationSerial === p.destination.serial) {
        target.current = returnView.current.position;
        yaw.current = returnView.current.yaw;
        pitch.current = returnView.current.pitch;
      }
      returnView.current = null;
    }
    perspective.updateProjectionMatrix();
    invalidate();
  }, [
    p.focusArtifact,
    camera,
    p.lang,
    p.inspectionView,
    size.width,
    size.height,
    p.destination,
  ]);
  useEffect(() => {
    if (p.paused) {
      document.exitPointerLock?.();
      keys.current.clear();
    }
  }, [p.paused]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (p.paused || /INPUT|TEXTAREA|SELECT|BUTTON/.test((e.target as HTMLElement)?.tagName))
        return;
      keys.current.add(e.code);
      invalidate();
      if (e.code === "Escape") document.exitPointerLock?.();
      if (
        [
          "KeyW",
          "KeyA",
          "KeyS",
          "KeyD",
          "ArrowUp",
          "ArrowDown",
          "ArrowLeft",
          "ArrowRight",
          "Space",
        ].includes(e.code)
      )
        e.preventDefault();
      if (e.code === "KeyE") {
        if (nearShowcase.current) p.onShowcase();
        else if (focus.current) p.onExamine(focus.current);
      }
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    const clear = () => {
      keys.current.clear();
      drag.current = false;
    };
    const move = (e: MouseEvent) => {
      if (p.paused) return;
      if (document.pointerLockElement === gl.domElement || drag.current) {
        yaw.current -= e.movementX * 0.002;
        invalidate();
        pitch.current = THREE.MathUtils.clamp(
          pitch.current - e.movementY * 0.002,
          -1.1,
          1.1,
        );
      }
    };
    const pointerDown = (e: PointerEvent) => {
      if (p.paused || e.target !== gl.domElement) return;
      gl.domElement.tabIndex = 0;
      gl.domElement.focus({ preventScroll: true });
      drag.current = true;
      touchLook.current = { x: e.clientX, y: e.clientY };
      if (e.pointerType !== "mouse")
        gl.domElement.setPointerCapture(e.pointerId);
      if (e.pointerType === "mouse")
        gl.domElement.requestPointerLock?.()?.catch(() => {});
    };
    const pointerMove = (e: PointerEvent) => {
      if (e.pointerType === "mouse" || !drag.current || p.paused) return;
      yaw.current -= (e.clientX - touchLook.current.x) * 0.004;
      pitch.current = THREE.MathUtils.clamp(
        pitch.current - (e.clientY - touchLook.current.y) * 0.004,
        -1.1,
        1.1,
      );
      touchLook.current = { x: e.clientX, y: e.clientY };
      invalidate();
    };
    const pointerUp = () => (drag.current = false);
    const lock = () => p.onLock(document.pointerLockElement === gl.domElement);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    window.addEventListener("mousemove", move);
    gl.domElement.addEventListener("pointerdown", pointerDown);
    gl.domElement.addEventListener("pointermove", pointerMove);
    window.addEventListener("pointerup", pointerUp);
    document.addEventListener("pointerlockchange", lock);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
      window.removeEventListener("mousemove", move);
      gl.domElement.removeEventListener("pointerdown", pointerDown);
      gl.domElement.removeEventListener("pointermove", pointerMove);
      window.removeEventListener("pointerup", pointerUp);
      document.removeEventListener("pointerlockchange", lock);
    };
  }, [p.paused, p.onExamine, p.onShowcase, gl, p.onLock, invalidate]);
  useEffect(() => { invalidate(); }, [p.touchMove, p.paused, invalidate]);
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    if (target.current) {
      camera.position.lerp(
        target.current,
        1 - Math.exp(-Math.min(delta, 0.25) * (p.cinematic ? 0.9 : 6)),
      );
      if (camera.position.distanceTo(target.current) < 0.05) {
        camera.position.copy(target.current);
        target.current = null;
        p.onPosition(
          camera.position.x,
          camera.position.z,
          getHall(camera.position.x, camera.position.z),
        );
      }
      if (target.current) invalidate();
    }
    if (!p.paused && !target.current) {
      const k = keys.current;
      let x =
        Number(k.has("KeyD") || k.has("ArrowRight")) -
        Number(k.has("KeyA") || k.has("ArrowLeft")) +
        p.touchMove.x;
      let z =
        Number(k.has("KeyS") || k.has("ArrowDown")) -
        Number(k.has("KeyW") || k.has("ArrowUp")) +
        p.touchMove.z;
      const len = Math.hypot(x, z);
      if (len > 0) {
        invalidate();
        x /= len;
        z /= len;
        const speed = (k.has("ShiftLeft") ? 4 : 2.4) * dt;
        const dx =
          (x * Math.cos(yaw.current) + z * Math.sin(yaw.current)) * speed;
        const dz =
          (-x * Math.sin(yaw.current) + z * Math.cos(yaw.current)) * speed;
        if (walkable(camera.position.x + dx, camera.position.z))
          camera.position.x += dx;
        if (walkable(camera.position.x, camera.position.z + dz))
          camera.position.z += dz;
      }
    }
    camera.rotation.set(pitch.current, yaw.current, 0, "YXZ");
    tick.current += dt;
    if (tick.current > 0.15) {
      tick.current = 0;
      p.onPosition(
        camera.position.x,
        camera.position.z,
        getHall(camera.position.x, camera.position.z),
      );
      const showcase = placements.find(item => item.artifact.id === "NEFERTITI_REPLICA");
      const featured = !!showcase && getHall(camera.position.x, camera.position.z) === "sculptures" && Math.hypot(camera.position.x - showcase.x, camera.position.z - showcase.z) < 3;
      if (featured !== nearShowcase.current) {
        nearShowcase.current = featured;
        p.onShowcaseNear(featured);
      }
      const near = nearestExhibit(
        placements,
        camera.position.x,
        camera.position.z,
      );
      if (near?.id !== focus.current?.id) {
        focus.current = near;
        p.onNear(near);
      }
    }
  });
  return null;
}
function MuseumScene(p: SceneProps) {
  const [compact, setCompact] = useState(() => (navigator.hardwareConcurrency ?? 8) <= 4 || window.matchMedia("(pointer: coarse)").matches);
  const [hidden, setHidden] = useState(document.hidden);
  useEffect(() => { const change = () => setHidden(document.hidden); document.addEventListener("visibilitychange", change); return () => document.removeEventListener("visibilitychange", change); }, []);
  const [failed, setFailed] = useState(false);
  useEffect(() => { if (failed) p.onReady?.(); }, [failed, p.onReady]);
  return (
    <div className="museum-canvas">
      {failed ? (
        <div className="webgl-fallback">
          {p.lang === "en"
            ? "3D graphics are unavailable. Use the gallery menu and collection browser to explore."
            : "العرض ثلاثي الأبعاد غير متاح. استخدم قائمة القاعات ومتصفح المجموعة."}
        </div>
      ) : (
        <ModelBoundary onError={() => setFailed(true)} fallback={null}>
        <Canvas
          shadows={!compact}
          frameloop={hidden ? "never" : "demand"}
          camera={{ position: [0, 1.7, p.cinematic ? 11 : 2.5], fov: 52, near: 0.1, far: 80 }}
          dpr={compact ? 1 : Math.min(window.devicePixelRatio, 1.5)}
          gl={{ antialias: true, powerPreference: "high-performance" }}
          onCreated={({ gl }) => {
            gl.shadowMap.autoUpdate = false;
            gl.shadowMap.needsUpdate = true;
          }}
          fallback={<SceneFallback lang={p.lang} />}
        >
          <Suspense fallback={null}>
            <Architecture lang={p.lang} />
            <SceneReady onReady={p.onReady} />
          </Suspense>
          <NearbyExhibits onExamine={p.onExamine} />
          <AdaptiveQuality onSlow={() => setCompact(true)} />
          <Controller {...p} />
          <ContextLifecycle onLost={() => setFailed(true)} />
        </Canvas>
        </ModelBoundary>
      )}
    </div>
  );
}
function SceneFallback({ lang }: { lang: Lang }) {
  return <div className="webgl-fallback">{lang === "ar" ? "متحف تفاعلي ثلاثي الأبعاد. استخدم قائمة القاعات ومتصفح المجموعة للتنقل بين المعروضات." : "Interactive 3D museum. Use the gallery menu and collection browser for accessible navigation."}</div>;
}
function ContextLifecycle({ onLost }: { onLost: () => void }) {
  const { gl } = useThree();
  useEffect(() => {
    gl.domElement.addEventListener("webglcontextlost", onLost);
    return () => gl.domElement.removeEventListener("webglcontextlost", onLost);
  }, [gl, onLost]);
  return null;
}

function SceneReady({ onReady }: { onReady?: () => void }) {
  const { invalidate } = useThree();
  useEffect(() => { invalidate(); onReady?.(); }, [onReady, invalidate]);
  return null;
}
function AdaptiveQuality({ onSlow }: { onSlow: () => void }) {
  const samples = useRef<number[]>([]), reduced = useRef(false);
  useFrame((_, delta) => {
    if (reduced.current || delta > 0.2 || delta < 0.001) return;
    samples.current.push(delta);
    if (samples.current.length < 90) return;
    if (samples.current.reduce((a,b) => a+b,0) / samples.current.length > 0.04) { reduced.current = true; onSlow(); }
    samples.current = [];
  });
  return null;
}
export default memo(MuseumScene);
