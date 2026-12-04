import selection from "./model-selection.json" with { type: "json" };
import scans from "./scanned-artifacts.json" with { type: "json" };
const includedIds = new Set([
  ...selection.includedIds,
  ...scans.map((a) => a.id),
]);
export const canDisplayArtifact = (id: string) => includedIds.has(id);
export const excludedArtifactIds = selection.excludedIds;
