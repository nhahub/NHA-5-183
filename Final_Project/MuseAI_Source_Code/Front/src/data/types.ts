export type HallId =
  "lobby" | "sarcophagi" | "papyrus" | "stelae" | "sculptures";
export interface Artifact {
  id: string;
  name: string;
  civilization: string;
  category: string;
  period: string;
  dynasty: string;
  date: string;
  material: string;
  description: string;
  objectNumber: string;
  source: string;
  sourceUrl: string;
  hall: HallId;
  model?: { url: string; length: number; rotation: [number, number, number]; dimensions?: [number, number, number]; note: string; credit: string; license: string };
  images: { url: string; view: string }[];
}
export interface Progress {
  discovered: string[];
  halls: string[];
  questions: number;
  score: number | null;
}
export type Lang = "en" | "ar";
