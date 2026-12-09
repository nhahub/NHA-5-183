import type { Progress } from "../data/types";
import { canDisplayArtifact } from "../data/exhibition.ts";
export const emptyProgress: Progress = {
  discovered: [],
  halls: [],
  questions: 0,
  score: null,
};
export function readProgress(): Progress {
  try {
    const p = JSON.parse(localStorage.getItem("museai.progress.v1") || "null");
    return p && Array.isArray(p.discovered) && Array.isArray(p.halls)
      ? {
          discovered: p.discovered.filter(
            (v: unknown) => typeof v === "string" && canDisplayArtifact(v),
          ),
          halls: p.halls.filter((v: unknown) => typeof v === "string"),
          questions: Number.isFinite(p.questions) ? p.questions : 0,
          score: Number.isFinite(p.score) ? p.score : null,
        }
      : emptyProgress;
  } catch {
    return emptyProgress;
  }
}
export function saveProgress(p: Progress) {
  try {
    localStorage.setItem("museai.progress.v1", JSON.stringify(p));
  } catch {
    /* Browsing can continue without persistent storage. */
  }
}
