# MuseAI Frontend Integration Guide

This frontend implements the visitor and monitoring interfaces described by the updated six-page Proposal.pdf. It does not train, host, or replace the ML models. Your team owns the backend, model inference, knowledge base, storage, experiment tracking, and production security.

## Start and configure

Use Node.js 24 (the version used for the checks), then run `npm ci` and `npm run dev`. Build with `npm run build`. Test with `npm test`.

Copy `.env.example` to `.env.local`. Leave `VITE_MUSEAI_API_BASE_URL` empty for the local preview, or set it to your service origin, for example `http://localhost:8000`. Requests append `/v1/...`; do not include `/v1` twice. Restart Vite after changing configuration and rebuild for production. These settings are public build-time configuration, so never put secrets in `VITE_*` variables.

`VITE_MUSEAI_ELIGIBLE_IDS` optionally limits local ML demos to a comma-separated subset of the 67 active exhibit IDs. This limits the visitor preview only; the team may retain a larger independent training dataset. An empty value admits the active exhibition. `src/data/model-selection.json` lists included and excluded archive IDs; `src/data/scanned-artifacts.json` supplies 13 additional model IDs; the archived source still contains 147 records.

## Frontend routes

| Route | Purpose |
| --- | --- |
| `/` | Museum entry and walkable 3D gallery |
| `/museum` | Enter the walkable museum directly |
| `/?artifact=EG_SL_001` | Open the selected artifact inside the museum |
| `/explore` | Image identification, collection, source-backed guide, tours, and quizzes |
| `/explore?artifact=EG_SL_001` | Open a record in the discovery interface |
| `/insights` | Visitor activity and model-monitoring interface |
| `/idea` | Compatibility route for the complete new experience |
| `/team` | Current proposal, integration guide, and source download |

## Ownership and current behavior

| Module | Frontend delivered | Preview behavior | Your team's service |
| --- | --- | --- | --- |
| Vision | Upload/drop, preview, pending/error, unknown/ambiguous/identified, candidate confirmation, related results | Exact SHA-256 file matching, filtered to active exhibit IDs; related records use metadata; no model confidence is invented | Recognition model and visual retrieval |
| Guide | Context selection, Arabic/English UI, simple/normal/detailed preference, citations, retry, spoken playback | Supported fields from the supplied record; unsupported questions return insufficient evidence. Historical text remains in the record's English source language, explicitly labelled | Bilingual RAG answers with trusted source references |
| Tours | Interest/time/depth preferences, itinerary, estimated duration, start/next/skip/finish, history | Deterministic metadata ranking, unseen records, and duration limits | Recommendation/personalization ranking and route generation |
| Speech | Microphone permission, recording, replay, cancellation, transcription state, editable transcript, play/stop | Recording and replay work locally; transcription requires your API. Playback uses browser voices in demo mode | Speech-to-text and audio synthesis |
| Quiz | Explored-only questions, choices, grading state, source-backed feedback, score | Source-field questions, adapted by level | Question generation and server-owned grading |
| Insights | Observed request timings/errors, uncertain images, unsupported questions, language/topics/interests, event export; remote versions, quality, alerts and segments | Real activity from this browser, up to 1,000 events; no simulated model metrics or clusters | Monitoring aggregates, evaluations, drift/update alerts, visitor segmentation |

The active exhibition contains **67 objects**: 10 sculptural exhibits (9 British Museum photogrammetric models and the clearly labelled modern Nefertiti replica), 2 complete scanned Ta-ir-kap coffins, 1 authentic GV 175 coffin lid, 28 papyrus mounts and 26 stelae. All coffin displays lie horizontally. The original 147 records and 208 photographs remain intact; 54 archive records are active and 93 are excluded from visitor selection. Photographic statue/coffin approximations have been retired. Papyrus mounts and stela thickness remain illustrative, and are labelled accordingly.

## Common API rules

- Implementation: `src/intelligence/client.ts`; TypeScript contracts: `src/intelligence/contracts.ts`.
- All paths below begin with `/v1`. JSON responses must use `Content-Type: application/json` except synthesized audio.
- IDs must be present in the combined active `src/data/collection.ts`: included archive IDs plus `src/data/scanned-artifacts.json`. Use `docs/ACTIVE_EXHIBITS.csv` as the delivery manifest. New scans have new identities and must never inherit a retired Met record's facts. Excluded IDs are rejected by frontend response validation; restrict candidates, citations, tours and quizzes to the active selection.
- Optional `modelVersion` is recorded when supplied. Source URLs must be HTTP(S); the backend remains responsible for trusted-source curation and factual grounding.
- Requests time out after 25 seconds. Navigation and context changes cancel outstanding requests. An unavailable API produces an error; it never silently falls back to a demo answer.
- The client uses `credentials: omit`. No authentication scheme was added to this frontend-only scope. If your service needs user identity, implement and review that integration before production use.
- Configure CORS for your local/deployed frontend origins. Support OPTIONS for JSON POST requests. Serve production APIs with HTTPS.
- Backend validation, authorization, rate limiting, file validation, retention, and service keys remain server responsibilities.

## 1. Artifact recognition

`POST /v1/vision/recognize` using multipart FormData:

- `image`: JPG, PNG or WebP File; frontend limit 10 MB.
- `topK`: `4`.

Response example (illustrative contract values, not evaluation results):

```json
{
  "status": "ambiguous",
  "candidates": [{ "artifactId": "EG_SL_001", "confidence": 0.58 }],
  "similar": [{ "artifactId": "BM_ROY", "confidence": 0.42 }],
  "modelVersion": "your-vision-version"
}
```

`status` is `identified`, `ambiguous`, or `unknown`. Identified/ambiguous responses require candidates. Unknown may return empty arrays. Confidence is optional and, if present, must be a number between 0 and 1. Optional `category: { "label": "Coffin", "confidence": 0.82 }` supports category-only recognition. Use `status: "unknown"` with empty `candidates` when identity is unknown; the UI still displays the returned category. Do not invent an artifact ID to represent a category. Choose ambiguity thresholds on your evaluation data. Never return a fabricated identity just to populate the UI.

## 2. Grounded guide

`POST /v1/guide/ask`

```json
{
  "artifactId": "EG_SL_001",
  "question": "What material is this artifact made from?",
  "language": "en",
  "explanationLevel": "normal",
  "history": []
}
```

Language is `en` or `ar`; depth is `simple`, `normal`, or `detailed`. History contains at most 10 `{ "role": "user" | "assistant", "text": "..." }` entries.

```json
{
  "status": "answered",
  "answer": "An answer supported by the selected record.",
  "sources": [
    { "artifactId": "EG_SL_001", "title": "The Metropolitan Museum of Art", "url": "https://www.metmuseum.org/", "excerpt": "Supporting evidence from your curated record" }
  ],
  "modelVersion": "your-rag-version"
}
```

Use the actual record-specific museum URL in production; the domain-only example above illustrates the field. `answered` requires at least one source. When evidence is insufficient, return `status: insufficient_evidence`, a helpful fallback in the requested language, and `sources: []`.

## 3. Personalized tour

`POST /v1/tours/recommend`

```json
{
  "interests": ["beliefs", "craft"],
  "minutes": 15,
  "level": "normal",
  "viewedIds": ["EG_SL_001"],
  "language": "en"
}
```

Interest values: `daily-life`, `royalty`, `beliefs`, `craft`. Time choices: 10, 15, 30, 45 minutes. Empty interests mean a general tour.

```json
{
  "stops": [{ "artifactId": "BM_ROY", "estimatedMinutes": 3, "reason": "A reason based on the visitor's interests and history." }],
  "totalMinutes": 3,
  "modelVersion": "your-ranking-version"
}
```

Stop IDs must be unique. Durations must be positive; their sum must not exceed `totalMinutes`, and the total must fit the requested budget. Return empty stops if no eligible route is available. The frontend marks discoveries only when an artifact is shown, not when its recommendation card is displayed.

## 4. Quiz generation and grading

`POST /v1/quizzes/generate`

```json
{ "viewedIds": ["EG_SL_001"], "level": "normal", "language": "en", "count": 5 }
```

```json
{
  "id": "server-quiz-id",
  "questions": [{ "id": "question-1", "artifactId": "EG_SL_001", "prompt": "Your verified question", "options": ["A", "B", "C", "D"] }]
}
```

Every question must reference an explored ID. Return four distinct options and unique question IDs. The API-mode generation response intentionally omits correct answers; keep them on the server.

`POST /v1/quizzes/grade`

```json
{ "quizId": "server-quiz-id", "questionId": "question-1", "selectedOption": 0, "language": "en" }
```

```json
{
  "correct": true,
  "correctOption": 0,
  "explanation": "Verified explanation for the answer.",
  "sources": [{ "artifactId": "EG_SL_001", "title": "Museum source", "url": "https://www.metmuseum.org/" }]
}
```

Option indexes are zero-based. Grading must be consistent with the selected/correct index and cite the question's artifact. Return an empty question list when the records cannot support a factual quiz.

## 5. Speech

`POST /v1/speech/transcribe` uses multipart fields `audio` (the browser's audio/webm or audio/mp4 recording) and `language` (`en` or `ar`). Response: `{ "text": "Recognized visitor question" }`.

The UI requests the microphone only after a click, stops automatically after 60 seconds, releases the tracks, and lets the visitor review/edit the transcript before sending it. The recording remains a page-local Blob until the page/context closes. Your API receives it only in connected mode.

`POST /v1/speech/synthesize` accepts `{ "text": "Answer to speak", "language": "en" }`. Return the audio bytes with an `audio/*` Content-Type. The UI supports play/stop and handles unavailable browser playback.

## 6. Model monitoring and visitor segments

`GET /v1/insights`

```json
{
  "period": "Your reporting period",
  "sampleCount": 0,
  "models": [],
  "segments": [],
  "alerts": []
}
```

A model row has `module`, `version`, `requests`, `latencyMs` (nullable), `errorRate` (nullable fraction 0-1), and optional `qualityLabel`/`qualityValue` strings, such as the metric label and its measured result. Counts/timings must be non-negative. A segment is `{ "label": "Segment name", "count": 0 }`. An optional alert is `{ "module": "vision", "severity": "info" | "warning" | "critical", "message": "Your drift or update signal" }`.

Do not fill empty UI states with invented evaluation metrics or clusters. Aggregate any sensitive reports on your server and restrict access there as needed. The frontend displays only data your endpoint actually supplies.

## Visitor event integration

`src/intelligence/telemetry.ts` stores up to 1,000 events locally and provides JSON export. In API mode, Insights also provides an explicit "Share activity with analytics" button. It sends a snapshot only after a click; it does not upload automatically. Each batch has a browser-local random visitor ID, not a login or personal identifier.

`POST /v1/events` accepts `{ "visitorId": "browser-generated-uuid", "events": [...] }`. Return `{ "acceptedEventIds": ["event-id", "..."] }` using only unique IDs present in the request. Return a subset for partial acceptance. The UI reports the acknowledged count and preserves the local log. Deduplicate IDs on the server so retrying a snapshot is safe. Store event `mode` and separate preview activity from real inference metrics. Validate events, enforce retention and production access policy in the backend; the frontend does not implement authentication.

```json
{
  "id": "generated-event-uuid",
  "at": "ISO timestamp",
  "kind": "artifact_view",
  "artifactId": "EG_SL_001",
  "language": "en"
}
```

Kinds: `artifact_view`, `artifact_dwell`, `recognition`, `recommendation_impression`, `recommendation_click`, `tour_generated`, `guide_question`, `quiz_answer`, `request`.

Optional fields: `language`, `artifactId`, `topic`, `value`, `status`, `module`, `mode` (`demo`/`api`), `modelVersion`. Dwell `value` uses visible-page seconds; request `value` uses milliseconds. Guide events store a topic and answer status, not raw questions. Photos, recordings, and answer text are excluded from telemetry. The current click ratio is clicks divided by displayed tour-stop impressions, with repeat clicks on a stop deduplicated within that generated tour.

## Verification and team acceptance

Automated checks cover collection integrity/navigation, fallback answers, quiz provenance, time-bounded tours, source URL validation, observed analytics, live service failures, invalid response rejection, and cancellation. The API tests use stubbed responses; they do not certify your future ML endpoints or model quality.

The latest visual browser review verified the responsive entrance and actual WebGL rendering, plus consistent hall numbering and gallery navigation. The canvas accessibility fallback text had previously been mistaken for a WebGL failure; direct screenshots confirmed rendering and the alternate text was corrected. Contract tests use stub services, not deployed ML endpoints. Physical-device performance and real ML acceptance are separate checks.

After your services are connected, run an end-to-end acceptance session with a known artifact, an unknown image, Arabic and English supported/unsupported questions, microphone denial, failed transcription, tour preference changes, an explored-only quiz, and empty/populated monitoring responses. Check phone/desktop rendering, fullscreen, touch movement and keyboard operation in your target browsers.
