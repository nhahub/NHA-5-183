import type { Artifact, HallId } from "./types.ts";
import { canDisplayArtifact } from "./exhibition.ts";

export interface Hall {
  id: HallId;
  number: number;
  en: string;
  ar: string;
  subtitle: string;
  subtitleAr: string;
  color: string;
  spawn: [number, number, number];
  bounds: [number, number, number, number];
  doorZ?: number;
}

export const archiveHalls: Hall[] = [
  {
    id: "lobby",
    number: 0,
    en: "The Grand Atrium",
    ar: "البهو الكبير",
    subtitle: "A doorway to another time",
    subtitleAr: "بوابة إلى زمن آخر",
    color: "#e5aa42",
    spawn: [0, 1.7, 10],
    bounds: [-5, 5, -66, 14],
  },
  {
    id: "sarcophagi",
    number: 2,
    en: "Sarcophagi Hall",
    ar: "قاعة التوابيت",
    subtitle: "The journey beyond life",
    subtitleAr: "الرحلة إلى الحياة الأخرى",
    color: "#e4a660",
    spawn: [-7, 1.7, 0],
    bounds: [-37, -5, -23, 11],
    doorZ: 0,
  },
  {
    id: "papyrus",
    number: 3,
    en: "Papyrus Hall",
    ar: "قاعة البرديات",
    subtitle: "Stories written across millennia",
    subtitleAr: "قصص كُتبت عبر آلاف السنين",
    color: "#dfa946",
    spawn: [-7, 1.7, -40],
    bounds: [-37, -5, -63, -27],
    doorZ: -40,
  },
  {
    id: "stelae",
    number: 4,
    en: "Stelae Hall",
    ar: "قاعة اللوحات الحجرية",
    subtitle: "Memories inscribed in stone",
    subtitleAr: "ذكريات نُقشت في الحجر",
    color: "#d4af57",
    spawn: [7, 1.7, -40],
    bounds: [5, 37, -63, -27],
    doorZ: -40,
  },
  {
    id: "sculptures",
    number: 1,
    en: "Sculpture Gallery",
    ar: "معرض التماثيل",
    subtitle: "Meet the people of Ancient Egypt",
    subtitleAr: "تعرّف على أهل مصر القديمة",
    color: "#e9ad5f",
    spawn: [7, 1.7, 0],
    bounds: [5, 37, -23, 11],
    doorZ: 0,
  },
];

export const hallCode = (hall: Hall) =>
  hall.number === 0 ? "A" : String(hall.number).padStart(2, "0");

// Four populated wings keep sculpture and funerary displays near the entrance.
// Denser planar collections occupy the two larger rear galleries.
export const halls: Hall[] = [
  { ...archiveHalls[0], spawn: [0, 1.7, 2.5], bounds: [-5, 5, -69, 14] },
  { ...archiveHalls[1], bounds: [-27, -5, -21, 11], doorZ: 0 },
  {
    ...archiveHalls[2],
    spawn: [-7, 1.7, -47],
    bounds: [-33, -5, -69, -25],
    doorZ: -47,
  },
  {
    ...archiveHalls[3],
    spawn: [7, 1.7, -47],
    bounds: [5, 33, -69, -25],
    doorZ: -47,
  },
  { ...archiveHalls[4], bounds: [5, 27, -21, 11], doorZ: 0 },
];

export function placeCollection(collection: Artifact[]) {
  return halls.flatMap((h) => {
    const records = collection.filter(
      (a) => a.hall === h.id && canDisplayArtifact(a.id),
    );
    const [x1, x2, z1, z2] = h.bounds;
    if (h.id === "lobby")
      return records.map((artifact) => ({
        artifact,
        x: 0,
        z: -8,
        rotation: 0,
      }));
    const cols = h.id === "sarcophagi" ? 2 : h.id === "sculptures" ? 3 : 5;
    const rows = Math.ceil(records.length / cols);
    const gapZ = h.id === "sarcophagi" ? 8 : 6;
    return records.map((artifact, index) => ({
      artifact,
      x: x1 + 4 + ((index % cols) * (x2 - x1 - 8)) / (cols - 1),
      z:
        (z1 + z2) / 2 -
        ((rows - 1) * gapZ) / 2 +
        Math.floor(index / cols) * gapZ,
      rotation: 0,
    }));
  });
}

export const getHall = (x: number, z: number): HallId =>
  halls.find(
    (h) =>
      x >= h.bounds[0] &&
      x <= h.bounds[1] &&
      z >= h.bounds[2] &&
      z <= h.bounds[3],
  )?.id ?? "lobby";

export function nearestExhibit(
  placements: ReturnType<typeof placeCollection>,
  x: number,
  z: number,
) {
  let nearest: Artifact | null = null;
  let distance = 3.6;
  for (const p of placements) {
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < distance) {
      distance = d;
      nearest = p.artifact;
    }
  }
  return nearest;
}
