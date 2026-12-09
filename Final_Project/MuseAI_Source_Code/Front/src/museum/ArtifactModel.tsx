import { useEffect, useMemo } from "react";
import { useTexture } from "@react-three/drei";
import * as THREE from "three";
import type { Artifact } from "../data/types";
import { artifactProfiles, createArtifactGeometry } from "./artifactGeometry";
import ScannedModel from "./ScannedModel";
import { useThree } from "@react-three/fiber";

export function RefreshShadows() {
  const { gl, invalidate } = useThree();
  useEffect(() => {
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [gl, invalidate]);
  return null;
}

export default function ArtifactModel({
  artifact,
  inspection = false,
}: {
  artifact: Artifact;
  inspection?: boolean;
}) {
  return (
    <>
      {artifact.model ? (
        <ScannedModel artifact={artifact} />
      ) : (
        <PhotographicRelief artifact={artifact} inspection={inspection} />
      )}
      <RefreshShadows />
    </>
  );
}
function PhotographicRelief({
  artifact,
  inspection,
}: {
  artifact: Artifact;
  inspection: boolean;
}) {
  const profile = artifactProfiles[artifact.id];
  const back = profile.backCrop
    ? artifact.images.find((im) => im.view === "Back")
    : undefined;
  const [texture, backTexture] = useTexture([
    inspection ? artifact.images[0].url : "/gallery/" + artifact.id + ".jpg",
    back?.url ?? "/gallery/" + artifact.id + ".jpg",
  ]);
  texture.colorSpace = backTexture.colorSpace = THREE.SRGBColorSpace;
  const geometry = useMemo(
    () => createArtifactGeometry(artifact),
    [artifact.id, artifact.hall],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  const material = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({
      roughness: 0.88,
      metalness: 0,
      map: texture,
    });
    m.onBeforeCompile = (shader) => {
      shader.uniforms.backPhoto = { value: backTexture };
      shader.uniforms.hasBackPhoto = { value: back ? 1 : 0 };
      shader.uniforms.sideColor = { value: new THREE.Color(profile.color) };
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
attribute vec2 uvBack;
attribute vec3 surfaceNormal;
varying vec2 vBackUV;
varying vec3 vSurfaceNormal;`,
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
vBackUV=uvBack;vSurfaceNormal=surfaceNormal;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
uniform sampler2D backPhoto;
uniform float hasBackPhoto;
uniform vec3 sideColor;
varying vec2 vBackUV;
varying vec3 vSurfaceNormal;`,
        )
        .replace(
          "#include <map_fragment>",
          `
vec3 sn=normalize(vSurfaceNormal);
float fw=smoothstep(0.02,0.5,sn.z);
float bw=smoothstep(0.02,0.5,-sn.z)*hasBackPhoto;
vec3 frontColor=texture2D(map,vMapUv).rgb;
vec3 backColor=texture2D(backPhoto,vBackUV).rgb;
diffuseColor.rgb *= frontColor*fw + backColor*bw + sideColor*(1.0-fw-bw);`,
        );
    };
    m.customProgramCacheKey = () => "reviewed-photo-volume-v1";
    return m;
  }, [texture, backTexture, back, profile.color]);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh
      geometry={geometry}
      material={[material, material]}
      castShadow
      receiveShadow
    />
  );
}
