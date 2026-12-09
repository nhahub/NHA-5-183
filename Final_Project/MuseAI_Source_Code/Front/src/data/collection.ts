import source from "./artifacts.json" with { type: "json" };
import scans from "./scanned-artifacts.json" with { type: "json" };
import type { Artifact } from "./types.ts";
import { canDisplayArtifact } from "./exhibition.ts";
export const exhibitionCollection = (
  [...scans, ...source] as Artifact[]
).filter((a) => canDisplayArtifact(a.id));
