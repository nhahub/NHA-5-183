import { exhibitPresentation } from "./exhibitPresentation.ts";
import { exhibitionCollection } from "../data/collection.ts";
import { halls, placeCollection } from "../data/gallery.ts";
export interface Box {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  kind?: "wall" | "column" | "display";
}
export const walls: Box[] = [];
const wall = (x: number, z: number, w: number, d: number) =>
  walls.push({ x, z, w, d, h: 6, kind: "wall" });
wall(0, 14, 10, 0.4);
// Corridor walls have openings driven by the same hall registry as navigation.
for (const side of [-1, 1]) {
  const doors = halls
    .filter((h) => h.doorZ !== undefined && Math.sign(h.spawn[0]) === side)
    .map((h) => h.doorZ!)
    .sort((a, b) => a - b);
  let start = halls[0].bounds[2];
  for (const door of [...doors, 16]) {
    const end = door - 2;
    if (end > start) wall(side * 5, (start + end) / 2, 0.35, end - start);
    start = door + 2;
  }
}
for (const h of halls.filter((h) => h.doorZ !== undefined)) {
  const [x1, x2, z1, z2] = h.bounds;
  wall(x1 < 0 ? x1 : x2, (z1 + z2) / 2, 0.4, z2 - z1);
  wall((x1 + x2) / 2, z1, x2 - x1, 0.4);
  wall((x1 + x2) / 2, z2, x2 - x1, 0.4);
}
wall(0, halls[0].bounds[2], 10, 0.4);
export const columns: Box[] = [];
for (let z = 10; z >= halls[0].bounds[2] + 3; z -= 9)
  for (const x of [-3.6, 3.6])
    if (!halls.some((h) => h.doorZ !== undefined && Math.abs(h.doorZ - z) < 3))
      columns.push({ x, z, w: 1.1, d: 1.1, h: 6, kind: "column" });
export const featureDisplays: Box[] = [];
export const photoDisplays: Box[] = placeCollection(exhibitionCollection).map(
  (p) => ({
    x: p.x,
    z: p.z,
    w: exhibitPresentation(p.artifact).width,
    d: exhibitPresentation(p.artifact).depth,
    h: 0.84,
    kind: "display",
  }),
);
export const obstacles = [
  ...walls,
  ...columns,
  ...photoDisplays,
  ...featureDisplays,
];
export function walkable(x: number, z: number, r = 0.3) {
  // Walls close the outer perimeter. Overlap at door seams keeps connected rooms walkable.
  const inside = halls.some(
    (h) =>
      x > h.bounds[0] - r &&
      x < h.bounds[1] + r &&
      z > h.bounds[2] - r &&
      z < h.bounds[3] + r,
  );
  return (
    inside &&
    !obstacles.some(
      (b) => Math.abs(x - b.x) < b.w / 2 + r && Math.abs(z - b.z) < b.d / 2 + r,
    )
  );
}

export function inspectionDistance(x: number, z: number, angle: number, requested: number) {
  for (let distance = requested; distance >= 1.6; distance -= 0.1) {
    if (walkable(x + Math.sin(angle) * distance, z + Math.cos(angle) * distance)) return distance;
  }
  return 1.6;
}
