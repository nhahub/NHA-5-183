import type { Lang } from "../data/types";

export type Level = "simple" | "normal" | "detailed";
export type Interest = "daily-life" | "royalty" | "beliefs" | "craft";
export interface Preferences {
  interests: Interest[];
  minutes: number;
  level: Level;
}
export interface Source {
  artifactId: string;
  title: string;
  url: string;
  excerpt?: string;
}
export interface Candidate {
  title?: string;
  artifactId: string;
  confidence?: number;
}
export interface Recognition {
  status: "identified" | "ambiguous" | "unknown";
  candidates: Candidate[];
  similar: Candidate[];
  category?: { label: string; confidence?: number };
  reading?: { title: string; text: string; url: string };
  modelVersion?: string;
}
export interface Answer {
  status: "answered" | "general_answer" | "insufficient_evidence";
  answer: string;
  sources: Source[];
  modelVersion?: string;
}
export interface TourStop {
  artifactId: string;
  estimatedMinutes: number;
  reason: string;
}
export interface Tour {
  stops: TourStop[];
  totalMinutes: number;
  modelVersion?: string;
}
export interface LearningQuestion {
  id: string;
  artifactId: string;
  prompt: string;
  options: string[];
}
export interface LearningQuiz {
  id: string;
  questions: LearningQuestion[];
  level?: Level;
}
export interface Grade {
  correct: boolean;
  correctOption: number;
  explanation: string;
  sources: Source[];
}
export interface ModelMetric {
  module: string;
  version: string;
  requests: number;
  latencyMs: number | null;
  errorRate: number | null;
  qualityLabel?: string;
  qualityValue?: string;
}
export interface RemoteInsights {
  period: string;
  sampleCount: number;
  models: ModelMetric[];
  segments: { label: string; count: number }[];
  alerts?: {
    module: string;
    severity: "info" | "warning" | "critical";
    message: string;
  }[];
}
export type EventKind =
  | "artifact_search"
  | "artifact_view"
  | "artifact_dwell"
  | "recognition"
  | "recommendation_impression"
  | "recommendation_click"
  | "tour_generated"
  | "guide_question"
  | "quiz_answer"
  | "request";
export interface VisitEvent {
  id: string;
  at: string;
  kind: EventKind;
  artifactId?: string;
  language?: Lang;
  topic?: string;
  value?: number;
  status?: string;
  module?: string;
  mode?: "demo" | "api";
  modelVersion?: string;
}
