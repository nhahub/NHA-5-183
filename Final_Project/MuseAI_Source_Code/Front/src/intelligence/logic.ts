import type { Artifact, Lang } from "../data/types.ts";
import exhibitData from "../data/exhibit-guide.json" with { type: "json" };
import type {
  Answer,
  Grade,
  LearningQuestion,
  Preferences,
  Source,
  Tour,
  VisitEvent,
} from "./contracts.ts";

export function safeSourceUrl(value: string): string | null {
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}
export const sourceFor = (a: Artifact): Source => ({
  artifactId: a.id,
  title: a.source,
  url: a.sourceUrl,
  excerpt: a.description,
});
export function topicFor(q: string) {
  if (/material|made of|مادة|الماد|مصنوع/i.test(q)) return "material";
  if (/dynasty|أسرة|اسرة/i.test(q)) return "dynasty";
  if (/date|period|when|تاريخ|متى|عصر/i.test(q)) return "period";
  if (/where|museum|أين|فين|متحف/i.test(q)) return "source";
  if (/story|about|describe|explain|قصة|قصه|حكاي|اشرح|وصف|ما هي/i.test(q))
    return "description";
  return "unsupported";
}
type ExhibitFact = {en: string; ar: string};
type ExhibitInfo = {title: string; summary: string; fields: Partial<Record<"Material" | "Dynasty" | "Period", ExhibitFact>>};
const exhibitFacts: Record<string, ExhibitInfo> = exhibitData;

export function exhibitQuestions(id: string, lang: Lang): string[] {
  const facts = exhibitFacts[id]?.fields;
  const ar = lang === "ar";
  const questions = [ar ? "ما قصة هذه القطعة؟" : "What is the story of this artifact?"];
  if (facts?.Material && !/unspecified|not specified/i.test(facts.Material.en))
    questions.push(ar ? "ما المادة المصنوعة منها؟" : "What material is it made of?");
  if (facts?.Dynasty)
    questions.push(ar ? "إلى أي أسرة تنتمي؟" : "Which dynasty does it belong to?");
  else if (facts?.Period)
    questions.push(ar ? "إلى أي عصر تنتمي؟" : "Which period is this piece from?");
  return questions;
}
export function localAnswer(
  a: Artifact,
  question: string,
  language: Lang,
  level: Preferences["level"],
): Answer {
  const topic = topicFor(question);
  const info = exhibitFacts[a.id];
  if (info && language === "ar" && topic === "description") {
    const details = [info.summary, info.fields.Period && "العصر: " + info.fields.Period.ar,
      info.fields.Material && "الخامة: " + info.fields.Material.ar].filter(Boolean);
    return {status: "answered", answer: [info.title, ...details].join("\n"), sources: [sourceFor(a)]};
  }
  if (info && (topic === "material" || topic === "period" || topic === "dynasty")) {
    const key = {material:"Material", period:"Period", dynasty:"Dynasty"} as const;
    const value = info.fields[key[topic]];
    return {status: value ? "answered" : "insufficient_evidence", sources: [sourceFor(a)],
      answer: value?.[language] ?? (language === "ar" ? "هذه المعلومة غير مذكورة في سجل القطعة." : "This field is not recorded for this artifact.")};
  }
  if (topic === "unsupported")
    return {
      status: "insufficient_evidence",
      answer:
        language === "ar"
          ? "السجل المتاح لا يحتوي على دليل كافٍ للإجابة عن هذا السؤال. جرّب السؤال عن وصف القطعة أو مادتها أو عصرها أو المتحف المصدر."
          : "The available record does not contain enough evidence to answer this question. Ask about the description, material, period, or source museum.",
      sources: [],
    };
  let answer =
    topic === "source"
      ? `${a.source}. ${a.objectNumber}`
      : a[topic as "description" | "material" | "dynasty" | "period"];
  if (topic === "description" && (!answer || answer.trim() === "_"))
    answer = [a.name, info?.fields.Period?.en, info?.fields.Material?.en].filter(Boolean).join(" · ");
  if (!answer)
    return {
      status: "insufficient_evidence",
      answer:
        language === "ar"
          ? "هذه المعلومة غير مذكورة في سجل القطعة."
          : "This field is not recorded for this artifact.",
      sources: [],
    };
  if (level === "simple" && topic === "description")
    answer = answer.match(/^.*?[.!?](?:\s|$)/)?.[0] ?? answer;
  if (level === "detailed")
    answer += `\n\n${a.period} · ${a.date}\n${a.material}\n${a.source} · ${a.objectNumber}`;
  if (language === "ar")
    answer =
      "من السجل المصدر بالإنجليزية (الترجمة الكاملة متاحة عند ربط خدمة المرشد):\n\n" +
      answer;
  return { status: "answered", answer, sources: [sourceFor(a)] };
}
const interestTerms = {
  "daily-life": /family|wife|daughter|son|scribe|official|man|woman|granary/i,
  royalty: /king|pharaoh|royal|queen|ruler|senwosret|hatshepsut/i,
  beliefs: /god|temple|osiris|funerary|tomb|offering|priest/i,
  craft: /paint|wood|bronze|limestone|quartzite|granite|carv/i,
};
export function rankCollection(
  all: Artifact[],
  prefs: Preferences,
  visited: string[],
  anchor?: Artifact,
): Artifact[] {
  return [...all]
    .filter((a) => a.id !== anchor?.id)
    .map((a, index) => {
      const text = `${a.name} ${a.description} ${a.material}`;
      const score =
        prefs.interests.reduce(
          (sum, interest) => sum + (interestTerms[interest].test(text) ? 4 : 0),
          0,
        ) +
        (anchor && a.period === anchor.period ? 3 : 0) +
        (anchor && a.material === anchor.material ? 2 : 0) -
        (visited.includes(a.id) ? 15 : 0);
      return { a, score, index };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((x) => x.a);
}
export function localTour(
  all: Artifact[],
  prefs: Preferences,
  visited: string[],
  language: Lang,
): Tour {
  const perStop =
    prefs.level === "detailed" ? 5 : prefs.level === "simple" ? 2 : 3;
  const count = Math.max(1, Math.min(8, Math.floor(prefs.minutes / perStop)));
  const unseen = rankCollection(all, prefs, visited).filter(
    (a) => !visited.includes(a.id),
  );
  const stops = unseen.slice(0, count).map((a) => ({
    artifactId: a.id,
    estimatedMinutes: perStop,
    reason:
      language === "ar"
        ? "قطعة لم تستكشفها بعد، مرتبة حسب اهتماماتك ووقت الزيارة."
        : "An unexplored record, ranked for your interests and available time.",
  }));
  return { stops, totalMinutes: stops.length * perStop };
}
export function localQuestions(
  all: Artifact[],
  visited: string[],
  level: Preferences["level"],
  language: Lang,
): LearningQuestion[] {
  const fields =
    level === "simple"
      ? (["material"] as const)
      : level === "detailed"
        ? (["dynasty", "period", "material"] as const)
        : (["material", "period"] as const);
  return visited.slice(-5).flatMap((id, i) => {
    const a = all.find((x) => x.id === id);
    if (!a) return [];
    const field = fields[i % fields.length];
    if (!a[field]) return [];
    const others = [
      ...new Set(all.map((x) => x[field]).filter((v) => v && v !== a[field])),
    ].slice(0, 3);
    if (others.length < 3) return [];
    const options = [...others];
    options.splice(i % 4, 0, a[field]);
    const prompts =
      language === "ar"
        ? {
            material: "ما المادة المسجلة للقطعة",
            period: "ما العصر المسجل للقطعة",
            dynasty: "ما الأسرة المسجلة للقطعة",
          }
        : {
            material: "What material is recorded for",
            period: "What period is recorded for",
            dynasty: "What dynasty is recorded for",
          };
    return [
      {
        id: `${a.id}:${field}`,
        artifactId: a.id,
        prompt: `${prompts[field]} “${a.name}”؟`,
        options,
      },
    ];
  });
}
export function gradeLocal(
  q: LearningQuestion,
  selected: number,
  all: Artifact[],
): Grade {
  const a = all.find((x) => x.id === q.artifactId)!;
  const field = q.id.split(":")[1] as "material" | "period" | "dynasty";
  return {
    correct: q.options[selected] === a[field],
    correctOption: q.options.indexOf(a[field]),
    explanation: `${a.name} — ${a[field]}`,
    sources: [sourceFor(a)],
  };
}
export function summarizeEvents(events: VisitEvent[]) {
  const requests = events.filter((e) => e.kind === "request");
  const quiz = events.filter((e) => e.kind === "quiz_answer");
  const impressions = events.filter(
    (e) => e.kind === "recommendation_impression",
  ).length;
  const clicks = events.filter((e) => e.kind === "recommendation_click").length;
  return {
    views: events.filter((e) => e.kind === "artifact_view").length,
    questions: events.filter((e) => e.kind === "guide_question").length,
    requests: requests.length,
    latencyMs: requests.length
      ? Math.round(
          requests.reduce((n, e) => n + (e.value ?? 0), 0) / requests.length,
        )
      : null,
    errors: requests.filter((e) => e.status === "error").length,
    quizScore: quiz.length
      ? Math.round(
          (100 * quiz.filter((e) => e.status === "correct").length) /
            quiz.length,
        )
      : null,
    impressions,
    clicks,
    ctr: impressions ? Math.round((100 * clicks) / impressions) : null,
    unsupported: events.filter(
      (e) =>
        e.kind === "guide_question" && e.status === "insufficient_evidence",
    ).length,
    lowConfidence: events.filter(
      (e) => e.kind === "recognition" && e.status !== "identified",
    ).length,
  };
}
