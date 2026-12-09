import { Component, useMemo, type ReactNode } from "react";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { EXHIBIT_MAX_HEIGHT } from "./displayScale";

export const nefertiti = {
  url: "/models/nefertiti/Nefertiti.glb",
  source: "https://github.com/mrdoob/three.js/tree/dev/examples/models/gltf/Nefertiti",
  credit: "Fraunhofer IGD · CultLab3D",
  license: "CC BY-NC",
};

export class ModelBoundary extends Component<{ children: ReactNode; fallback: ReactNode; onError?: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError?.(); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export function NefertitiModel({ height = EXHIBIT_MAX_HEIGHT }: { height?: number }) {
  const { scene } = useGLTF(nefertiti.url);
  const object = useMemo(() => {
    const copy = scene.clone(true);
    const bounds = new THREE.Box3().setFromObject(copy);
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const scale = height / size.y;
    copy.scale.multiplyScalar(scale);
    copy.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
    return copy;
  }, [scene, height]);
  return <primitive object={object} dispose={null} />;
}
