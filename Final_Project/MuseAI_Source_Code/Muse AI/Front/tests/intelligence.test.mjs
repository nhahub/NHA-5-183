import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  localAnswer,
  localQuestions,
  gradeLocal,
  localTour,
  safeSourceUrl,
  summarizeEvents,
} from "../src/intelligence/logic.ts";
const collection = JSON.parse(
  readFileSync(new URL("../src/data/artifacts.json", import.meta.url)),
);
const prefs = { interests: ["beliefs"], minutes: 10, level: "detailed" };

test("unsupported guide questions return no invented answer or supporting citation", () => {
  for (const lang of ["en", "ar"]) {
    const answer = localAnswer(
      collection[0],
      lang === "en"
        ? "How much does this statue cost today?"
        : "كم سعر هذا التمثال اليوم؟",
      lang,
      "normal",
    );
    assert.equal(answer.status, "insufficient_evidence");
    assert.deepEqual(answer.sources, []);
  }
  const supported = localAnswer(
    collection[0],
    "What material is it made of?",
    "en",
    "normal",
  );
  assert.equal(supported.answer, collection[0].material);
  assert.equal(supported.sources[0].artifactId, collection[0].id);
});
test("tour respects time, unique records, preferences and explored history", () => {
  const viewed = collection.slice(0, 4).map((a) => a.id);
  const tour = localTour(collection, prefs, viewed, "en");
  assert.ok(tour.totalMinutes <= prefs.minutes);
  assert.ok(tour.stops.length > 0);
  assert.equal(
    new Set(tour.stops.map((s) => s.artifactId)).size,
    tour.stops.length,
  );
  assert.ok(tour.stops.every((s) => !viewed.includes(s.artifactId)));
  assert.notDeepEqual(
    localTour(
      collection,
      { ...prefs, interests: ["royalty"] },
      [],
      "en",
    ).stops.map((s) => s.artifactId),
    localTour(
      collection,
      { ...prefs, interests: ["daily-life"] },
      [],
      "en",
    ).stops.map((s) => s.artifactId),
  );
  assert.deepEqual(
    localTour(
      collection,
      prefs,
      collection.map((a) => a.id),
      "ar",
    ).stops,
    [],
  );
});
test("quiz questions and feedback stay tied to explored, sourced records", () => {
  assert.deepEqual(localQuestions(collection, [], "normal", "en"), []);
  const ids = collection.slice(0, 6).map((a) => a.id);
  for (const level of ["simple", "normal", "detailed"]) {
    const questions = localQuestions(collection, ids, level, "ar");
    assert.ok(questions.length > 0);
    questions.forEach((q) => {
      assert.ok(ids.includes(q.artifactId));
      assert.equal(new Set(q.options).size, 4);
      const grades = q.options.map((_, i) => gradeLocal(q, i, collection));
      assert.equal(grades.filter((g) => g.correct).length, 1);
      assert.equal(grades[0].sources[0].artifactId, q.artifactId);
    });
  }
});
test("external citations disallow executable and malformed URLs", () => {
  for (const url of [
    "javascript:alert(1)",
    "data:text/html,test",
    "not a url",
    "file:///etc/passwd",
  ])
    assert.equal(safeSourceUrl(url), null);
  assert.equal(
    safeSourceUrl("https://www.metmuseum.org/art/collection/search/123"),
    "https://www.metmuseum.org/art/collection/search/123",
  );
});
test("empty analytics are unknown and observed summaries use actual events", () => {
  const empty = summarizeEvents([]);
  assert.equal(empty.latencyMs, null);
  assert.equal(empty.quizScore, null);
  assert.equal(empty.ctr, null);
  const stats = summarizeEvents([
    { kind: "request", value: 30, status: "ok" },
    { kind: "request", value: 70, status: "error" },
    { kind: "quiz_answer", status: "correct" },
    { kind: "quiz_answer", status: "incorrect" },
    { kind: "guide_question", status: "insufficient_evidence" },
  ]);
  assert.equal(stats.latencyMs, 50);
  assert.equal(stats.errors, 1);
  assert.equal(stats.quizScore, 50);
  assert.equal(stats.unsupported, 1);
});
