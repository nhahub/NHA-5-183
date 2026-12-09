import * as THREE from "three";
import profiles from "../data/artifact-profiles.json" with { type: "json" };
import curated from "../data/curated-profiles.json" with { type: "json" };
import type { Artifact } from "../data/types.ts";
import { EXHIBIT_MAX_HEIGHT, EXHIBIT_MAX_WIDTH } from "./displayScale.ts";

export interface ArtifactProfile {
  aspect: number;
  rows: number[][];
  color: string;
  method: "silhouette-volume" | "photograph-relief";
  approximate: boolean;
  reviewed?: boolean;
  mount?: boolean;
  depth?: number;
  displayHeight?: number;
  displayWidth?: number;
  depthRows?: number[][];
  backCrop?: number[];
}
export const artifactProfiles = { ...profiles, ...curated } as Record<
  string,
  ArtifactProfile
>;

export function artifactDimensions(artifact: Pick<Artifact, "id" | "hall">) {
  const p = artifactProfiles[artifact.id];
  const left = Math.min(...p.rows.map((r) => r[1]));
  const right = Math.max(...p.rows.map((r) => r[2]));
  const top = p.rows[0][0],
    bottom = p.rows.at(-1)![0];
  const scale = Math.min(
    (p.displayHeight ??
      (artifact.hall === "papyrus" ? 1.25 : EXHIBIT_MAX_HEIGHT)) /
      (bottom - top),
    (p.displayWidth ?? EXHIBIT_MAX_WIDTH) / ((right - left) * p.aspect),
  );
  const depth =
    p.depth ??
    (p.method === "photograph-relief"
      ? 0.1
      : artifact.hall === "papyrus"
        ? 0.003
        : artifact.hall === "stelae"
          ? 0.16
          : 0.38);
  return {
    width: (right - left) * p.aspect * scale,
    height: (bottom - top) * scale,
    depth,
    scale,
    center: (left + right) / 2,
    top,
    bottom,
  };
}

// Closed illustrative geometry, with photographic front/back projections where
// documented views exist. Unrecorded surfaces retain a neutral material.
export function createArtifactGeometry(
  artifact: Pick<Artifact, "id" | "hall">,
) {
  const p = artifactProfiles[artifact.id],
    d = artifactDimensions(artifact);
  const segments = 32,
    stride = segments + 1;
  const positions: number[] = [],
    uvs: number[] = [],
    backUvs: number[] = [],
    front: number[] = [],
    body: number[] = [];
  const rounded =
    p.method === "silhouette-volume" &&
    ["sculptures", "sarcophagi"].includes(artifact.hall);
  p.rows.forEach(([v, left, right]) => {
    const mid = (left + right) / 2,
      half = Math.max((right - left) / 2, 0.001);
    const fraction = (v - d.top) / (d.bottom - d.top);
    const rows = p.depthRows ?? [
      [0, 1, 0],
      [1, 1, 0],
    ];
    const next = Math.max(
      1,
      rows.findIndex((r) => r[0] >= fraction),
    );
    const lo = rows[next - 1],
      hi = rows[next];
    const mix = THREE.MathUtils.clamp(
      (fraction - lo[0]) / (hi[0] - lo[0]),
      0,
      1,
    );
    const section = THREE.MathUtils.lerp(lo[1], hi[1], mix),
      shift = THREE.MathUtils.lerp(lo[2], hi[2], mix);
    for (let j = 0; j <= segments; j++) {
      const angle = (j / segments) * Math.PI * 2;
      const u = mid + Math.cos(angle) * half;
      const sine = Math.abs(Math.sin(angle)) < 1e-10 ? 0 : Math.sin(angle);
      const z =
        ((Math.sign(sine) *
          Math.pow(Math.abs(sine), rounded ? 0.65 : 0.13) *
          section) /
          2 +
          shift) *
        d.depth;
      positions.push(
        (u - d.center) * p.aspect * d.scale,
        (d.bottom - v) * d.scale,
        z,
      );
      uvs.push(u, 1 - v);
      const crop = p.backCrop ?? [0, 0, 1, 1];
      const fullLeft = d.center - d.width / (2 * p.aspect * d.scale),
        fullWidth = d.width / (p.aspect * d.scale);
      backUvs.push(
        crop[2] - ((u - fullLeft) / fullWidth) * (crop[2] - crop[0]),
        1 - (crop[1] + fraction * (crop[3] - crop[1])),
      );
    }
  });
  for (let row = 0; row < p.rows.length - 1; row++)
    for (let j = 0; j < segments; j++) {
      const a = row * stride + j,
        b = a + stride;
      (j < segments / 2 ? front : body).push(a, a + 1, b, a + 1, b + 1, b);
    }
  for (const row of [0, p.rows.length - 1]) {
    const [v, l, r] = p.rows[row],
      center = positions.length / 3;
    positions.push(
      ((l + r) / 2 - d.center) * p.aspect * d.scale,
      (d.bottom - v) * d.scale,
      (p.depthRows?.[row === 0 ? 0 : p.depthRows.length - 1]?.[2] ?? 0) * d.depth,
    );
    uvs.push((l + r) / 2, 1 - v);
    backUvs.push(0.5, row === 0 ? 1 : 0);
    for (let j = 0; j < segments; j++) {
      const a = row * stride + j;
      body.push(...(row === 0 ? [center, a + 1, a] : [center, a, a + 1]));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("uvBack", new THREE.Float32BufferAttribute(backUvs, 2));
  geometry.setIndex([...front, ...body]);
  geometry.addGroup(0, front.length, 0);
  geometry.addGroup(front.length, body.length, 1);
  geometry.computeVertexNormals();
  geometry.setAttribute("surfaceNormal", geometry.attributes.normal.clone());
  // Source coffin photos are upright. Present the derived object face-up, along X,
  // with its underside on the support. Scanned models have their own stored pose.
  if (artifact.hall === "sarcophagi")
    geometry.applyMatrix4(
      new THREE.Matrix4().set(
        0,
        1,
        0,
        -d.height / 2,
        0,
        0,
        1,
        d.depth / 2,
        1,
        0,
        0,
        0,
        0,
        0,
        0,
        1,
      ),
    );
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
