import type { Artifact, Lang } from "../data/types";
export interface GuideRequest {
  question: string;
  artifact: Artifact;
  language: Lang;
}
export interface GuideResponse {
  text: string;
  source: string;
  mode: "local-demo";
}
export interface GuideService {
  ask(request: GuideRequest): Promise<GuideResponse>;
}
export const guideService: GuideService = {
  async ask({ question, artifact: a, language }) {
    await new Promise((r) => setTimeout(r, 650));
    let text = a.description;
    const q = question.toLowerCase();
    if (/dynasty|أسرة|سلالة/.test(q))
      text = a.dynasty || "The source does not specify a dynasty.";
    else if (/material|made|مادة|صنع/.test(q)) text = a.material;
    else if (/when|date|متى/.test(q)) text = `${a.period}. ${a.date}.`;
    else if (/where|museum|أين/.test(q))
      text = `${a.source}. Object ${a.objectNumber}.`;
    else if (/creator|who created|من صنع/.test(q))
      text =
        "The supplied record does not identify the individual maker. " +
        a.description;
    return {
      text:
        (language === "ar"
          ? "من سجل القطعة (باللغة الأصلية):\n"
          : "From the collection record:\n") + text,
      source: a.source,
      mode: "local-demo",
    };
  },
};
