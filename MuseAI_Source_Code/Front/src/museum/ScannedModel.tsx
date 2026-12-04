import { useMemo } from "react";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import type { Artifact } from "../data/types";

export default function ScannedModel({ artifact }: { artifact: Artifact }) {
  const model = artifact.model!;
  const { scene } = useGLTF(model.url);
  const object = useMemo(() => {
    const copy = scene.clone(true),
      root = new THREE.Group();
    copy.rotation.set(...model.rotation);
    root.add(copy);
    root.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(root),
      size = bounds.getSize(new THREE.Vector3()),
      center = bounds.getCenter(new THREE.Vector3());
    const scale = model.length / Math.max(size.x, size.y, size.z);
    root.scale.setScalar(scale);
    root.position.set(
      -center.x * scale,
      -bounds.min.y * scale,
      -center.z * scale,
    );
    root.traverse((n) => {
      if (n instanceof THREE.Mesh) {
        n.castShadow = true;
        n.receiveShadow = true;
      }
    });
    return root;
  }, [scene, model]);
  return <primitive object={object} dispose={null} />;
}
