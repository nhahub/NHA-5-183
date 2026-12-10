import test, { after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdirSync, rmSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const temp = new URL("../tmp/api-contract-test/", import.meta.url);
mkdirSync(temp, { recursive: true });
await build({
  entryPoints: [
    fileURLToPath(new URL("../src/intelligence/client.ts", import.meta.url)),
  ],
  outfile: fileURLToPath(new URL("client.mjs", temp)),
  bundle: true,
  platform: "node",
  format: "esm",
  define: {
    "import.meta.env.VITE_MUSEAI_API_BASE_URL": '"https://example.test"',
    "import.meta.env.VITE_MUSEAI_ELIGIBLE_IDS": '""',
  },
});
const actualFetch = globalThis.fetch;
const actualWindow = globalThis.window;
const actualStorage = globalThis.localStorage;
const memory = new Map();
globalThis.localStorage = {
  getItem: (k) => memory.get(k) ?? null,
  setItem: (k, v) => memory.set(k, v),
  removeItem: (k) => memory.delete(k),
};
globalThis.window = new EventTarget();
const { museumApi, serviceMode } = await import(new URL("client.mjs", temp));
const artifact = JSON.parse(
  readFileSync(new URL("../src/data/artifacts.json", import.meta.url)),
).find(a=>a.id==='EG_SL_001');
const stream = (data) =>
  new Response("event: result\ndata: " + JSON.stringify(data) + "\n\n", {
    headers: { "content-type": "text/event-stream" },
  });
const json = (data) =>
  new Response(JSON.stringify(data), {
    headers: { "content-type": "application/json" },
  });
after(() => {
  globalThis.fetch = actualFetch;
  globalThis.window = actualWindow;
  globalThis.localStorage = actualStorage;
  rmSync(temp, { recursive: true, force: true });
});

test("an unavailable session stops the guide request", async () => {
  assert.equal(serviceMode, "api");
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://example.test/v1/session");
    assert.equal(init.method, "POST");
    assert.equal(init.credentials, "include");
    return new Response("", { status: 503 });
  };
  await assert.rejects(
    museumApi.ask(artifact, "What is its material?", "en", "normal", []),
    /unavailable/,
  );
});
test("guide retries session setup and surfaces an unavailable backend", async () => {
  const paths = [];
  globalThis.fetch = async (url, init) => {
    paths.push(new URL(url).pathname);
    assert.equal(init.credentials, "include");
    return paths.length === 1 ? json({}) : new Response("", { status: 503 });
  };
  await assert.rejects(museumApi.ask(artifact, "What is its material?", "en", "normal", []), /unavailable/);
  assert.deepEqual(paths, ["/v1/session", "/v1/guide/ask/stream"]);
});
test("conversation history serializes only fields accepted by a strict backend", async () => {
  globalThis.fetch = async (_, init) => {
    const request = JSON.parse(init.body);
    assert.deepEqual(request.history, [
      { role: "assistant", text: "Previous answer" },
    ]);
    return stream({
      status: "answered",
      answer: "Supported answer",
      sources: [
        {
          artifactId: artifact.id,
          title: artifact.source,
          url: artifact.sourceUrl,
        },
      ],
    });
  };
  const result = await museumApi.ask(
    artifact,
    "Next question",
    "en",
    "normal",
    [{ role: "assistant", text: "Previous answer", answer: { sources: [] } }],
  );
  assert.equal(result.answer, "Supported answer");
});
test("guide validates sources and sends artifact, language, depth, and bounded history", async () => {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://example.test/v1/guide/ask/stream");
    const request = JSON.parse(init.body);
    assert.equal(request.artifactId, artifact.id);
    assert.equal(request.language, "ar");
    assert.equal(request.explanationLevel, "detailed");
    assert.equal(request.history.length, 10);
    return stream({ status: "answered", answer: "Answer", sources: [] });
  };
  await assert.rejects(
    museumApi.ask(
      artifact,
      "question",
      "ar",
      "detailed",
      Array(14).fill({ role: "user", text: "past" }),
    ),
    /invalid response/,
  );
  globalThis.fetch = async () =>
    stream({
      status: "answered",
      answer: "Answer",
      sources: [
        {
          artifactId: artifact.id,
          title: "Source",
          url: "javascript:alert(1)",
        },
      ],
    });
  await assert.rejects(
    museumApi.ask(artifact, "question", "en", "normal", []),
    /invalid response/,
  );
});
test("unknown and ambiguous vision responses remain distinct; invalid candidates fail", async () => {
  const file = new File(["test"], "sample.jpg", { type: "image/jpeg" });
  globalThis.fetch = async () =>
    json({ status: "unknown", candidates: [], similar: [] });
  assert.equal((await museumApi.recognize(file)).status, "unknown");
  globalThis.fetch = async () =>
    json({
      status: "ambiguous",
      candidates: [{ artifactId: artifact.id, confidence: 0.55 }],
      similar: [],
    });
  assert.equal((await museumApi.recognize(file)).status, "ambiguous");
  globalThis.fetch = async () =>
    json({
      status: "identified",
      candidates: [{ artifactId: "MET_2021.41.2", confidence: 0.95 }],
      similar: [],
    });
  assert.equal((await museumApi.recognize(file)).candidates[0].artifactId, "MET_2021.41.2");
  globalThis.fetch = async () =>
    json({ status: "identified", candidates: [{ artifactId: "", confidence: 0.95 }], similar: [] });
  await assert.rejects(museumApi.recognize(file), /invalid response/);
});
test("API quiz cannot introduce an unexplored artifact or inconsistent grading", async () => {
  globalThis.fetch = async () =>
    json({
      id: "quiz",
      questions: [
        {
          id: "q1",
          artifactId: "EG_SL_006",
          prompt: "Question",
          options: ["a", "b", "c", "d"],
        },
      ],
    });
  await assert.rejects(
    museumApi.quiz([artifact.id], "normal", "en"),
    /invalid response/,
  );
  globalThis.fetch = async () =>
    json({
      correct: true,
      correctOption: 2,
      explanation: "Fact",
      sources: [
        { artifactId: artifact.id, title: "Source", url: artifact.sourceUrl },
      ],
    });
  await assert.rejects(
    museumApi.grade(
      "quiz",
      {
        id: "q1",
        artifactId: artifact.id,
        prompt: "Question",
        options: ["a", "b", "c", "d"],
      },
      0,
      "en",
    ),
    /invalid response/,
  );
});
test("tour API enforces time budget and unique stops", async () => {
  globalThis.fetch = async () =>
    json({
      stops: [
        { artifactId: artifact.id, estimatedMinutes: 12, reason: "test" },
      ],
      totalMinutes: 12,
    });
  await assert.rejects(
    museumApi.tour({ interests: [], minutes: 10, level: "normal" }, [], "en"),
    /invalid response/,
  );
});
test("cancellation reaches the fetch request", async () => {
  globalThis.fetch = async (_, init) =>
    new Promise((_, reject) => {
      const abort = () => reject(new DOMException("Aborted", "AbortError"));
      if (init.signal.aborted) abort();
      else init.signal.addEventListener("abort", abort);
    });
  const controller = new AbortController();
  const pending = museumApi.ask(
    artifact,
    "test",
    "en",
    "normal",
    [],
    controller.signal,
  );
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
});


test("vision can return category-only recognition without inventing an artifact identity", async () => {
  globalThis.fetch = async () => json({status: "unknown", candidates: [], similar: [], category: {label: "Coffin", confidence: 0.82}});
  const result = await museumApi.recognize(new File(["image"], "object.jpg", {type:"image/jpeg"}));
  assert.equal(result.status, "unknown");
  assert.equal(result.category.label, "Coffin");
  assert.deepEqual(result.candidates, []);
  globalThis.fetch = async () => json({status: "unknown", candidates: [], similar: [], category: {label: "Coffin", confidence: 1.5}});
  await assert.rejects(museumApi.recognize(new File(["image"], "object.jpg")), /invalid response/);
});

test("speech sends language and media correctly and rejects non-audio synthesis", async () => {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://example.test/v1/speech/transcribe");
    assert.equal(init.body.get("language"), "ar");
    assert.equal(init.body.get("audio").type, "audio/webm");
    return json({text: "ما قصة هذه القطعة؟"});
  };
  assert.equal(await museumApi.transcribe(new Blob(["voice"], {type:"audio/webm"}), "ar"), "ما قصة هذه القطعة؟");
  globalThis.fetch = async () => json({text:"not audio"});
  await assert.rejects(museumApi.speak("Story", "en"), /invalid response/);
  globalThis.fetch = async () => new Response("audio", {headers:{"content-type":"audio/mpeg"}});
  assert.equal((await museumApi.speak("Story", "en")).type, "audio/mpeg");
});

test("activity submission sends only the event contract and validates acknowledgements", async () => {
  const events = [{id:"event-1", at:"2026-09-19T12:00:00Z",kind:"artifact_view",artifactId:artifact.id,language:"ar",rawQuestion:"private text",image:"private image"}];
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://example.test/v1/events");
    const data=JSON.parse(init.body);
    assert.equal(data.visitorId,"test-visitor");
    assert.equal(data.events[0].id,"event-1");
    assert.equal(data.events[0].rawQuestion, undefined);
    assert.equal(data.events[0].image, undefined);
    return json({acceptedEventIds:["event-1"]});
  };
  assert.deepEqual(await museumApi.submitEvents("test-visitor",events), ["event-1"]);
  globalThis.fetch = async () => json({acceptedEventIds:["not-sent"]});
  await assert.rejects(museumApi.submitEvents("test-visitor",events), /invalid response/);
});

test("monitoring distinguishes unavailable metrics from zero and validates rates", async () => {
  globalThis.fetch=async()=>json({period:"test",sampleCount:0,models:[{module:"vision",version:"v1",requests:0,latencyMs:null,errorRate:null}],segments:[],alerts:[]});
  const result=await museumApi.insights();
  assert.equal(result.models[0].latencyMs,null);
  assert.equal(result.models[0].errorRate,null);
  globalThis.fetch=async()=>json({period:"test",sampleCount:1,models:[{module:"vision",version:"v1",requests:1,latencyMs:10,errorRate:1.2}],segments:[]});
  await assert.rejects(museumApi.insights(), /invalid response/);
});
