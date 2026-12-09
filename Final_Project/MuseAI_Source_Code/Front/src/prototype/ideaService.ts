import records from "../data/artifacts.json";
import type { Artifact } from "../data/types";

export const examples = records.slice(0, 3) as Artifact[];
export const arabicRecords: Record<
  string,
  {
    name: string;
    description: string;
    material: string;
    period: string;
    dynasty: string;
  }
> = {
  EG_ST_001: {
    name: "تمثال بسماتيك سنب، حاكم سايس",
    description:
      "تمثال كتلي يصوّر بسماتيك سنب، أحد حكام سايس في غرب دلتا النيل. كان التمثال مخصصًا لمعبد للإله أوزيريس في سايس.",
    material: "حجر الجرايواكي",
    period: "العصر المتأخر، العصر الصاوي",
    dynasty: "الأسرة السادسة والعشرون",
  },
  EG_ST_002: {
    name: "تمثال رجل في وضع المشي",
    description:
      "يتميز التمثال بملامح واضحة وعضلات بارزة، مع بقايا طلاء تُظهر شاربًا وقلادة عريضة. يُحتمل أنه جاء من مقبرة في الكاب، ويعكس أسلوبًا محليًا من بدايات الأسرة الرابعة.",
    material: "حجر الكوارتزيت وطلاء",
    period: "الدولة القديمة",
    dynasty: "الأسرة الرابعة",
  },
  EG_ST_003: {
    name: "نيكاري مع زوجته وابنته",
    description:
      "يُصوّر التمثال مسؤول مخازن الغلال نيكاري مع أسرته. تركع زوجته عند يساره وتقف إحدى بناته عند يمينه. يوجد تمثال آخر لنيكاري يصوّره كاتبًا.",
    material: "حجر جيري وطلاء",
    period: "الدولة القديمة",
    dynasty: "الأسرة الخامسة",
  },
};
// Demonstrates the recognition contract by matching the exact supplied files.
// Replace this service with model inference; no visual classifier is claimed here.
export async function recognizeExample(file: File): Promise<Artifact | null> {
  const digest = async (bytes: ArrayBuffer) =>
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  const hash = await digest(await file.arrayBuffer());
  for (const artifact of examples) {
    for (const image of artifact.images) {
      const response = await fetch(image.url);
      if (!response.ok) throw new Error("Reference image unavailable");
      if ((await digest(await response.arrayBuffer())) === hash)
        return artifact;
    }
  }
  return null;
}
export async function askExample(
  artifact: Artifact,
  question: string,
  english: boolean,
): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, 550));
  const q = question.toLowerCase();
  const a = arabicRecords[artifact.id];
  if (/من صنع|مين صنع|who (made|created)|maker/.test(q))
    return english
      ? "The collection record does not identify the maker."
      : "سجل المجموعة لا يذكر اسم صانع هذه القطعة.";
  if (/ماد|مصنوع|made of|material/.test(q))
    return english
      ? `The recorded material is ${artifact.material}.`
      : `المادة المسجلة لهذه القطعة هي ${a.material}.`;
  if (/أسرة|اسرة|dynasty/.test(q))
    return english
      ? `The record dates this artifact to ${artifact.dynasty}.`
      : `تنتمي القطعة بحسب سجل المجموعة إلى ${a.dynasty}.`;
  if (/عصر|متى|تاريخ|when|period|date/.test(q))
    return english
      ? `${artifact.period}. Date: ${artifact.date}.`
      : `تعود القطعة إلى ${a.period}. التاريخ المسجل: ${artifact.date}.`;
  if (/أين|فين|where|museum/.test(q))
    return english
      ? `The source is ${artifact.source}. Object number: ${artifact.objectNumber}.`
      : `المتحف المصدر هو متحف المتروبوليتان (The Met). رقم القطعة: ${artifact.objectNumber}.`;
  if (/قصة|حكاي|استخدام|اشرح|ما هي|story|about|used|explain/.test(q))
    return english ? artifact.description : a.description;
  return english
    ? "This small demo answers questions about the description, material, dynasty, date, and source museum. The supplied record does not establish an answer to your question."
    : "النموذج الصغير يجيب عن وصف القطعة ومادتها وأسرتها وتاريخها والمتحف المصدر. لا توجد في السجل المتاح إجابة مؤكدة عن سؤالك؛ جرّب أحد الأسئلة المقترحة.";
}
