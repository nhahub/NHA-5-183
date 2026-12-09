import type { Artifact } from "../data/types";
export interface Question {
  artifact: Artifact;
  field: "material" | "dynasty" | "period";
  options: string[];
  answer: string;
}
export function makeQuiz(visited: Artifact[], all: Artifact[]): Question[] {
  return visited.slice(-5).flatMap((a, i) => {
    const field = (["material", "dynasty", "period"] as const)[i % 3];
    const answer = a[field];
    if (!answer) return [];
    const others = [
      ...new Set(all.map((x) => x[field]).filter((v) => v && v !== answer)),
    ].slice(0, 3);
    if (others.length < 3) return [];
    const options = [...others];
    options.splice(i % 4, 0, answer);
    return [{ artifact: a, field, answer, options }];
  });
}
