import type { Preferences, VisitEvent } from "./contracts";

const KEY = "museai.events.v2";
let memory: VisitEvent[] = [];
let visitorMemory = "";
export function visitorId() {
  try {
    const saved = localStorage.getItem("museai.visitor.v1");
    if (saved && /^[0-9a-f-]{36}$/i.test(saved)) return saved;
    visitorMemory ||= crypto.randomUUID();
    localStorage.setItem("museai.visitor.v1", visitorMemory);
  } catch { visitorMemory ||= crypto.randomUUID(); }
  return visitorMemory;
}
export function readEvents(): VisitEvent[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(data)
      ? data
          .filter(
            (e): e is VisitEvent =>
              !!e &&
              typeof e.id === "string" &&
              typeof e.kind === "string" &&
              typeof e.at === "string",
          )
          .slice(-1000)
      : memory;
  } catch {
    return memory;
  }
}
export function track(event: Omit<VisitEvent, "id" | "at">) {
  const data = [
    ...readEvents(),
    { mode: (import.meta.env.VITE_MUSEAI_API_BASE_URL ?? "/api") ? "api" as const : "demo" as const, ...event, id: crypto.randomUUID(), at: new Date().toISOString() },
  ].slice(-1000);
  memory = data;
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* This visit still works when storage is unavailable. */
  }
  window.dispatchEvent(new Event("museai:events"));
}
export function clearEvents() {
  memory = [];
  try {
    localStorage.removeItem(KEY);
  } catch {}
  window.dispatchEvent(new Event("museai:events"));
}
export const defaultPreferences: Preferences = {
  interests: ["daily-life"],
  minutes: 15,
  level: "normal",
};
export function readPreferences(): Preferences {
  try {
    const p = JSON.parse(
      localStorage.getItem("museai.preferences.v2") ?? "null",
    );
    if (!p) return defaultPreferences;
    return {
      interests: Array.isArray(p.interests)
        ? p.interests.filter((i: string) =>
            ["daily-life", "royalty", "beliefs", "craft"].includes(i),
          )
        : [],
      minutes: [10, 15, 30, 45].includes(p.minutes) ? p.minutes : 15,
      level: ["simple", "normal", "detailed"].includes(p.level)
        ? p.level
        : "normal",
    };
  } catch {
    return defaultPreferences;
  }
}
export function savePreferences(p: Preferences) {
  try {
    localStorage.setItem("museai.preferences.v2", JSON.stringify(p));
  } catch {}
}
