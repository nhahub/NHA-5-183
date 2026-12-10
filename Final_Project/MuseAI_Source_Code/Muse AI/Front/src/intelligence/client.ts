import { artifacts } from "../data/museum";
import type { Artifact, Lang } from "../data/types";
import type {
  Answer,
  Candidate,
  Grade,
  LearningQuestion,
  LearningQuiz,
  Preferences,
  Recognition,
  RemoteInsights,
  Source,
  Tour,
  VisitEvent,
} from "./contracts";
import {
  gradeLocal,
  localAnswer,
  localQuestions,
  localTour,
  rankCollection,
  safeSourceUrl,
} from "./logic";
import { readEvents, track } from "./telemetry";
import fingerprints from "./fingerprints.json";

export const apiBase = (import.meta.env.VITE_MUSEAI_API_BASE_URL ?? "/api")
  .trim()
  .replace(/\/$/, "");
export const serviceMode = apiBase ? "api" : "demo";
const eligible = (import.meta.env.VITE_MUSEAI_ELIGIBLE_IDS ?? "")
  .split(",")
  .map((s: string) => s.trim())
  .filter(Boolean);
export const mlCollection = artifacts.filter(
  (a) => !eligible.length || eligible.includes(a.id),
);
const validId = (id: unknown): id is string =>
  typeof id === "string" && artifacts.some((a) => a.id === id);
const invalid = () => {
  throw new Error(
    "The service returned an invalid response. Check the frontend API contract.",
  );
};
type Json = Record<string, unknown>;
const record = (v: unknown): Json =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : invalid();
const str = (v: unknown) => (typeof v === "string" ? v : invalid());
const num = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : invalid();
const nonnegative = (v: unknown) => (num(v) >= 0 ? num(v) : invalid());
const fraction = (v: unknown) =>
  num(v) >= 0 && num(v) <= 1 ? num(v) : invalid();
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : invalid());
function sources(v: unknown): Source[] {
  return list(v).map((x) => {
    const s = record(x);
    if (typeof s.artifactId !== "string" || !s.artifactId || !safeSourceUrl(str(s.url))) return invalid();
    return {
      artifactId: s.artifactId,
      title: str(s.title),
      url: str(s.url),
      excerpt: typeof s.excerpt === "string" ? s.excerpt : undefined,
    };
  });
}
function candidates(v: unknown): Candidate[] {
  return list(v).map((x) => {
    const c = record(x);
    if (typeof c.artifactId !== "string" || !c.artifactId || c.artifactId.length > 160) return invalid();
    const confidence = c.confidence == null ? undefined : num(c.confidence);
    if (confidence != null && (confidence < 0 || confidence > 1))
      return invalid();
    return { artifactId: c.artifactId, title: typeof c.title === "string" ? c.title : undefined, confidence };
  });
}
const version = (r: Json) =>
  typeof r.modelVersion === "string" ? r.modelVersion : undefined;
let sessionReady: Promise<void> | undefined;
function ensureSession() {
  sessionReady ??= fetch(apiBase + "/v1/session", {
    method: "POST", credentials: "include", signal: AbortSignal.timeout(15000),
  }).then(response => {
    if (!response.ok) throw new Error("Visitor session unavailable.");
  }).catch(error => { sessionReady = undefined; throw error; });
  return sessionReady;
}

async function request(
  path: string,
  body: unknown,
  signal?: AbortSignal,
  binary = false,
  adminToken?: string,
): Promise<unknown> {
  if (!apiBase)
    throw new Error(
      "Connect the speech service to transcribe recordings. You can type your question meanwhile.",
    );
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(abort, ["guide/ask", "guide/ask/stream", "stories", "vision/recognize", "quizzes/generate"].includes(path) ? 360000 : 60000);
  try {
    await ensureSession();
    const send = () => fetch(`${apiBase}/v1/${path}`, {
      method: body == null ? "GET" : "POST",
      headers: {
        ...(body instanceof FormData || body == null ? {} : { "Content-Type": "application/json" }),
        ...(adminToken ? { Authorization: "Bearer " + adminToken } : {}),
      },
      body:
        body == null
          ? undefined
          : body instanceof FormData
            ? body
            : JSON.stringify(body),
      signal: controller.signal,
      credentials: "include",
    });
    let response = await send();
    if (response.status === 401 && !controller.signal.aborted) {
      sessionReady = undefined;
      await ensureSession();
      response = await send();
    }
    if (!response.ok)
      throw new Error(
        response.status === 429
          ? "The service is busy. Please try again shortly."
          : `The service is unavailable (${response.status}). Please retry.`,
      );
    if (binary) {
      if (!response.headers.get("content-type")?.startsWith("audio/"))
        return invalid();
      return await response.blob();
    }
    return await response.json();
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted)
      throw new Error("The request timed out. Please retry.");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
async function requestStream(
  path: string,
  body: unknown,
  signal?: AbortSignal,
  onProgress?: (elapsedSeconds: number) => void,
): Promise<unknown> {
  if (!apiBase)
    throw new Error("Connect the speech service to transcribe recordings. You can type your question meanwhile.");
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(abort, 360000);
  try {
    await ensureSession();
    const send = () => fetch(apiBase + "/v1/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
      credentials: "include",
    });
    let response = await send();
    if (response.status === 401 && !controller.signal.aborted) {
      sessionReady = undefined;
      await ensureSession();
      response = await send();
    }
    if (!response.ok)
      throw new Error(
        response.status === 429
          ? "The service is busy. Please try again shortly."
          : "The service is unavailable (" + response.status + "). Please retry.",
      );
    if (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream"))
      throw new Error("The guide did not start a streaming response.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const separator = /\r?\n\r?\n/;
    let buffer = "";
    let result: unknown;
    let hasResult = false;
    const accept = (frame: string) => {
      let event = "message";
      const data: string[] = [];
      for (const line of frame.split(/\r?\n/)) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (!data.length) return;
      const payload = record(JSON.parse(data.join("\n")));
      if (event === "progress") {
        onProgress?.(Math.max(0, Number(payload.elapsedSeconds) || 0));
      } else if (event === "error") {
        throw new Error(str(payload.detail) || "The guide service failed. Please retry.");
      } else if (event === "result") {
        result = payload;
        hasResult = true;
      }
    };
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let match: RegExpExecArray | null;
      while ((match = separator.exec(buffer))) {
        accept(buffer.slice(0, match.index));
        buffer = buffer.slice(match.index + match[0].length);
        if (hasResult) {
          void reader.cancel();
          return result;
        }
      }
      if (done) break;
    }
    if (buffer.trim()) accept(buffer);
    if (hasResult) return result;
    throw new Error("The guide stream ended before an answer arrived.");
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted)
      throw new Error("The request timed out. Please retry.");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

async function measured<T>(module: string, work: () => Promise<T>): Promise<T> {
  const started = performance.now();
  try {
    const result = await work();
    track({
      kind: "request",
      module,
      mode: serviceMode,
      status: "ok",
      value: Math.round(performance.now() - started),
      modelVersion:
        result && typeof result === "object" && "modelVersion" in result
          ? String(result.modelVersion ?? "")
          : undefined,
    });
    return result;
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError"))
      track({
        kind: "request",
        module,
        mode: serviceMode,
        status: "error",
        value: Math.round(performance.now() - started),
      });
    throw error;
  }
}
async function pause(signal?: AbortSignal) {
  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted)
      return reject(new DOMException("Aborted", "AbortError"));
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, 350);
    signal?.addEventListener("abort", abort, { once: true });
  });
}
export const museumApi = {
  async searchCatalog(query: string, signal?: AbortSignal) {
    const data = record(await request("catalog/search?q=" + encodeURIComponent(query), null, signal));
    return list(data.results).map(value => {
      const item = record(value);
      return { artifactId: str(item.artifactId), title: str(item.title), titleAr: str(item.titleAr), exhibited: item.exhibited === true };
    });
  },
  story(artifactId: string | string[], language: Lang, signal?: AbortSignal) {
    return measured("story", async () => {
      const viewedIds = (Array.isArray(artifactId) ? artifactId : [artifactId]).slice(-6);
      if (serviceMode === "demo") {
        await pause(signal);
        const items = viewedIds.map(id => mlCollection.find(a => a.id === id)).filter((a): a is Artifact => !!a);
        if (!items.length) {
          return {
            story: language === "ar" ? "لا توجد قطع تمت زيارتها وبها معلومات كافية للقصة." : "There are no supported visited objects for a story.",
            sources: [],
          };
        }
        const text = items.map((a, idx) =>
          language === "ar"
            ? `${idx === 0 ? "تبدأ رحلتنا مع" : "بعد ذلك ننتقل إلى"} ${a.name}. العصر المسجل: ${a.period}. الخامة: ${a.material}.`
            : `${idx === 0 ? "Our first stop is" : "Next, turn to"} ${a.name}. Recorded period: ${a.period}. Material: ${a.material}.`
        ).join("\n\n");
        return {
          story: text,
          sources: items.filter(a => safeSourceUrl(a.sourceUrl)).map(a => ({ artifactId: a.id, title: a.source, url: a.sourceUrl })),
        };
      }
      const data = record(await request("stories", { viewedIds, language }, signal));
      return { story: str(data.story), sources: sources(data.sources), modelVersion: version(data) };
    });
  },
  async catalogAnswer(artifactId: string, question: string, language: Lang, signal?: AbortSignal) {
    const data = record(await request("guide/ask", { artifactId, question, language }, signal));
    return { answer: str(data.answer), sources: sources(data.sources) };
  },
  recognize(file: File, signal?: AbortSignal, language: Lang = "en"): Promise<Recognition> {
    return measured("vision", async () => {
      if (serviceMode === "demo") {
        await pause(signal);
        const hash = Array.from(
          new Uint8Array(
            await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
          ),
        )
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const ids = (fingerprints as Record<string, string[]>)[hash] ?? [];
        const matches = mlCollection.filter((x) => ids.includes(x.id));
        const a = matches[0];
        return {
          status: matches.length > 1 ? "ambiguous" : a ? "identified" : "unknown",
          candidates: matches.map(x => ({ artifactId: x.id })),
          similar: a
            ? rankCollection(
                mlCollection,
                { interests: [], minutes: 15, level: "normal" },
                [],
                a,
              )
                .slice(0, 3)
                .map((x) => ({ artifactId: x.id }))
            : [],
        };
      }
      const form = new FormData();
      form.append("image", file);
      form.append("topK", "4");
      form.append("language", language);
      const r = record(await request("vision/recognize", form, signal));
      if (!["identified", "ambiguous", "unknown"].includes(str(r.status)))
        return invalid();
      const result = {
        status: r.status as Recognition["status"],
        candidates: candidates(r.candidates),
        similar: candidates(r.similar),
        reading: r.reading == null ? undefined : (() => {
          const note = record(r.reading);
          return { title: str(note.title), text: str(note.text), url: str(note.url) };
        })(),
        category: r.category == null ? undefined : (() => {
          const category = record(r.category);
          const label = str(category.label).trim();
          if (!label) return invalid();
          return { label, confidence: category.confidence == null ? undefined : fraction(category.confidence) };
        })(),
        modelVersion: version(r),
      };
      if (result.status !== "unknown" && !result.candidates.length)
        return invalid();
      return result;
    });
  },
  ask(
    a: Pick<Artifact, "id" | "name"> | null,
    question: string,
    language: Lang,
    level: Preferences["level"],
    history: { role: string; text: string }[],
    signal?: AbortSignal,
    onProgress?: (elapsedSeconds: number) => void,
  ): Promise<Answer> {
    return measured("guide", async () => {
      if (serviceMode === "demo") {
        await pause(signal);
        const object = a && artifacts.find(item => item.id === a.id);
        if (object) return localAnswer(object, question, language, level);
        return { status: "insufficient_evidence", sources: [], answer: language === "ar" ? "اختر قطعة من المعرض أو شغّل خدمة المتحف للبحث في الكتالوج الكامل." : "Select an exhibit or connect the museum service to search the full catalog." };
      }
      const r = record(
        await requestStream(
          "guide/ask/stream",
          {
            artifactId: a?.id,
            question,
            language,
            explanationLevel: level,
            history: history
              .slice(-10)
              .map(({ role, text }) => ({ role, text: text.slice(0, 2000) })),
          },
          signal,
          onProgress,
        ),
      );
      if (!["answered", "general_answer", "insufficient_evidence"].includes(str(r.status)))
        return invalid();
      const refs = sources(r.sources);
      if (r.status === "answered" && !refs.length) return invalid();
      return {
        status: r.status as Answer["status"],
        answer: str(r.answer),
        sources: refs,
        modelVersion: version(r),
      };
    });
  },
  tour(
    prefs: Preferences,
    viewedIds: string[],
    language: Lang,
    signal?: AbortSignal,
  ): Promise<Tour> {
    return measured("recommendation", async () => {
      if (serviceMode === "demo") {
        await pause(signal);
        return localTour(mlCollection, prefs, viewedIds, language);
      }
      const r = record(
        await request(
          "tours/recommend",
          { ...prefs, viewedIds: viewedIds.slice(-1000), searchedIds: readEvents().filter(e => e.kind === "artifact_search" && e.mode === "api" && e.artifactId).map(e => e.artifactId).slice(-1000), language },
          signal,
        ),
      );
      const stops = list(r.stops).map((x) => {
        const s = record(x);
        if (typeof s.artifactId !== "string" || !s.artifactId || num(s.estimatedMinutes) <= 0)
          return invalid();
        return {
          artifactId: s.artifactId,
          estimatedMinutes: num(s.estimatedMinutes),
          reason: str(s.reason),
        };
      });
      const totalMinutes = num(r.totalMinutes);
      if (
        totalMinutes > prefs.minutes ||
        totalMinutes < 0 ||
        new Set(stops.map((s) => s.artifactId)).size !== stops.length ||
        stops.reduce((n, s) => n + s.estimatedMinutes, 0) > totalMinutes
      )
        return invalid();
      return { stops, totalMinutes, modelVersion: version(r) };
    });
  },
  quiz(
    viewedIds: string[],
    level: Preferences["level"],
    language: Lang,
    signal?: AbortSignal,
    previousQuizId?: string,
  ): Promise<LearningQuiz> {
    return measured("quiz", async () => {
      if (serviceMode === "demo") {
        await pause(signal);
        return {
          id: crypto.randomUUID(),
          questions: localQuestions(mlCollection, viewedIds, level, language),
          level,
        };
      }
      const r = record(
        await request(
          "quizzes/generate",
          {
            viewedIds: viewedIds.slice(-50),
            level,
            language,
            count: 5,
            ...(previousQuizId ? { previousQuizId } : {}),
          },
          signal,
        ),
      );
      const questions = list(r.questions).map((x) => {
        const q = record(x);
        if (!validId(q.artifactId) || !viewedIds.includes(q.artifactId))
          return invalid();
        const options = list(q.options).map(str);
        if (options.length !== 4 || new Set(options).size !== 4)
          return invalid();
        return {
          id: str(q.id),
          artifactId: q.artifactId,
          prompt: str(q.prompt),
          options,
        };
      });
      if (new Set(questions.map((q) => q.id)).size !== questions.length)
        return invalid();
      const adaptedLevel =
        typeof r.level === "string" && ["simple", "normal", "detailed"].includes(r.level)
          ? (r.level as Preferences["level"])
          : undefined;
      return { id: str(r.id), questions, level: adaptedLevel, modelVersion: version(r) } as LearningQuiz;
    });
  },
  grade(
    quizId: string,
    question: LearningQuestion,
    selectedOption: number,
    language: Lang,
    signal?: AbortSignal,
  ): Promise<Grade> {
    return measured("quiz", async () => {
      if (serviceMode === "demo") {
        await pause(signal);
        return gradeLocal(question, selectedOption, mlCollection);
      }
      const r = record(
        await request(
          "quizzes/grade",
          { quizId, questionId: question.id, selectedOption, language },
          signal,
        ),
      );
      if (
        typeof r.correct !== "boolean" ||
        !Number.isInteger(r.correctOption) ||
        num(r.correctOption) < 0 ||
        num(r.correctOption) >= question.options.length
      )
        return invalid();
      const refs = sources(r.sources);
      if (
        !refs.some((s) => s.artifactId === question.artifactId) ||
        r.correct !== (selectedOption === r.correctOption)
      )
        return invalid();
      return {
        correct: r.correct,
        correctOption: num(r.correctOption),
        explanation: str(r.explanation),
        sources: refs,
      };
    });
  },
  transcribe(
    audio: Blob,
    language: Lang,
    signal?: AbortSignal,
  ): Promise<string> {
    return measured("speech", async () => {
      const form = new FormData();
      form.append(
        "audio",
        audio,
        audio.type.includes("mp4") ? "question.mp4" : "question.webm",
      );
      form.append("language", language);
      const r = record(await request("speech/transcribe", form, signal));
      return str(r.text);
    });
  },
  speak(text: string, language: Lang, signal?: AbortSignal): Promise<Blob> {
    return measured(
      "speech",
      () =>
        request(
          "speech/synthesize",
          { text, language },
          signal,
          true,
        ) as Promise<Blob>,
    );
  },
  insights(signal?: AbortSignal, adminToken?: string): Promise<RemoteInsights> {
    return measured("monitoring", async () => {
      const r = record(await request("insights", null, signal, false, adminToken));
      return {
        period: str(r.period),
        sampleCount: nonnegative(r.sampleCount),
        alerts:
          r.alerts == null
            ? undefined
            : list(r.alerts).map((x) => {
                const a = record(x);
                if (!["info", "warning", "critical"].includes(str(a.severity)))
                  return invalid();
                return {
                  module: str(a.module),
                  severity: a.severity as "info" | "warning" | "critical",
                  message: str(a.message),
                };
              }),
        segments: list(r.segments).map((x) => {
          const s = record(x);
          return { label: str(s.label), count: nonnegative(s.count) };
        }),
        models: list(r.models).map((x) => {
          const m = record(x);
          return {
            module: str(m.module),
            version: str(m.version),
            requests: nonnegative(m.requests),
            latencyMs: m.latencyMs == null ? null : nonnegative(m.latencyMs),
            errorRate: m.errorRate == null ? null : fraction(m.errorRate),
            qualityLabel:
              typeof m.qualityLabel === "string" ? m.qualityLabel : undefined,
            qualityValue:
              typeof m.qualityValue === "string" ? m.qualityValue : undefined,
          };
        }),
      };
    });
  },
  async submitEvents(visitorId: string, events: VisitEvent[], signal?: AbortSignal): Promise<string[]> {
    // A visitor explicitly shares a snapshot. Never erase unsent local events.
    const batch = events.slice(-1000).map(({ id, at, kind, artifactId, language, topic, value, status, module, mode, modelVersion }) =>
      ({ id, at, kind, artifactId, language, topic, value, status, module, mode, modelVersion }));
    const result = record(await request("events", { visitorId, events: batch }, signal));
    const accepted = list(result.acceptedEventIds).map(str);
    const sent = new Set(batch.map(e => e.id));
    if (new Set(accepted).size !== accepted.length || accepted.some(id => !sent.has(id))) return invalid();
    return accepted;
  },
};
