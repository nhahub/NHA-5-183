import type { Artifact } from "../data/types.ts";
import { halls } from "../data/gallery.ts";

// Display dimensions are separate from the documented dimensions of the scan.
export function exhibitPresentation(artifact: Artifact) {
  const statue = artifact.hall === "sculptures";
  const paper = artifact.hall === "papyrus";
  const coffin = artifact.hall === "sarcophagi";
  const scale = statue && artifact.model ? 1.28 : 1;
  const dimensions = artifact.model?.dimensions?.map(value => value * scale);
  const width = Math.max(coffin ? 3 : paper ? 2.2 : 1.9, (dimensions?.[0] ?? 0) + 0.28);
  const depth = Math.max(statue ? 1.9 : paper ? 1.5 : 1.3, (dimensions?.[2] ?? 0) + 0.28);
  return {
    scale, width, depth,
    base: coffin ? 0.55 : paper ? 0.75 : 0.88,
    height: dimensions?.[1] ?? 1.65,
    glass: coffin || paper,
    caseHeight: paper ? 0.34 : Math.max(coffin ? 0.78 : 1.25, (dimensions?.[1] ?? (coffin ? 0.69 : 1.65)) + 0.16),
  };
}

// Walls occlude other galleries. Keep the doorway view visible from the atrium
// without downloading collections behind walls on the other side of the museum.
export function exhibitVisible(artifact: Artifact, x: number, z: number, cameraX: number, cameraZ: number, currentHall: string) {
  const distance = Math.hypot(x - cameraX, z - cameraZ);
  if (artifact.hall === currentHall) return distance < 28;
  if (currentHall !== "lobby") return false;
  const hall = halls.find(h => h.id === artifact.hall);
  if (hall?.doorZ === undefined || Math.abs(cameraZ - hall.doorZ) >= 3.5 || distance >= 18) return false;
  const wallX = Math.sign(hall.spawn[0]) * 5;
  const crossing = (wallX - cameraX) / (x - cameraX);
  const crossingZ = cameraZ + crossing * (z - cameraZ);
  return crossing > 0 && crossing < 1 && Math.abs(crossingZ - hall.doorZ) < 2;
}
