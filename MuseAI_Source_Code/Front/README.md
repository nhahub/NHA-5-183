# MuseAI Frontend

The frontend connects to the local FastAPI service in the sibling ML folder. Start that service first, then run the frontend below. During local development, Vite forwards requests from /api to port 8000. No .env file is needed for this setup.

The connected experience includes image recognition, catalog search, the guide, stories, recommendations, quizzes and insights. Sessions, shared visitor activity and quiz results use SQLite. See the [Arabic setup guide](../ML/README.md) for the commands and database location. Exhibition records are listed in [the exhibit manifest](docs/ACTIVE_EXHIBITS.csv).

## Run

Use Node.js 24, then:

```sh
npm ci
npm run dev
```

Open the Vite address. The museum entrance is `/`; `/museum` opens the walkable tour directly; the complete connected visitor journey is `/explore`, monitoring is `/insights`, and the handoff is `/team`. Existing `/idea` links open the new full experience. `/museum?artifact=BM_ROY` opens a record inside the 3D museum.

## Connect your services

Read [Frontend Integration Guide](docs/FRONTEND_INTEGRATION.md) for all request/response contracts and ownership boundaries. For a custom deployment, set `VITE_MUSEAI_API_BASE_URL` in `.env.local` and restart or rebuild. Leave it blank to use the explicitly labelled local preview. No backend credentials belong in this code.

The optional `VITE_MUSEAI_ELIGIBLE_IDS` selects an agreed ML preview subset from the 67 active exhibits. The exhibition selection is recorded in `src/data/model-selection.json`.

## What works now

- Responsive Arabic/English navigation and visitor interfaces.
- Walkable golden museum with 67 curated exhibits, in-scene information, view-angle/zoom controls and collection browser.
- Four populated galleries, 10 sculptural exhibits including the Nefertiti replica in the atrium, and 3 horizontal funerary displays.
- Image upload/drag-and-drop, preview, identified/ambiguous/unknown response states and candidate confirmation.
- Contextual guide with three explanation levels, linked sources, unsupported-answer fallback and retry.
- Interest/time preferences, ranked itineraries, next/skip/finish and explored history.
- Voice controls are available in the standalone preview. The connected guide uses text.
- Quizzes restricted to explored records, server-ready grading, feedback, citations and score.
- Real device-local visitor/request observations, export, and service-ready model versions/quality/alerts/segments.

## Preview limits

The local vision demonstration exactly matches the supplied photographs using file hashes. It is not image-model inference. Similar records and tours use deterministic metadata rules. Local answers use the source record, and English historical text is explicitly labelled when shown in the Arabic interface. Full bilingual generation, image inference, STT, trained ranking, model serving and monitoring come from your API. Local audio recording works, but automatic transcription needs that service; browser voice availability varies.

The active exhibition contains **67 objects**: 10 sculptural exhibits (9 British Museum photogrammetric models and the clearly labelled modern Nefertiti replica), 2 complete scanned Ta-ir-kap coffins, 1 authentic GV 175 coffin lid, 28 papyrus mounts and 26 stelae. All coffin displays lie horizontally. The original 147 records and 208 photographs remain intact; 54 archive records are active and 93 are excluded from visitor selection. Photographic statue/coffin approximations have been retired. Papyrus mounts and stela thickness remain illustrative, and are labelled accordingly.

The latest four-week execution plan (`docs/MuseAI_Team_Execution_Plan_4_Weeks_AR.pdf`) defines the agreed priorities: Computer Vision, RAG and Storytelling are required; Quiz is conditional on time. Voice, recommendations and monitoring interfaces are optional extensions. The original proposal and older plans remain references.

## Validation

```sh
npm test
npm run build
```

Automated checks cover source-image integrity, active/excluded records, finite 3D geometry and display bounds, saved-progress filtering, reachable museum geometry, the bundled GLB, entry/fullscreen markup, guide/tour/quiz behavior, analytics and API contracts. Frontend contract tests use a stub backend. Headless Edge checks exercise representative models in all four galleries, rotation/zoom, reset, switching to original photos, museum navigation, and desktop/mobile viewer layout. Physical touch devices, sustained frame rate and connected backend flows still need team acceptance testing.

## Source and handoff

`src/intelligence/` contains the complete new journey and service adapters. `src/museum/` holds the 3D environment. `src/components/Assistant.tsx` uses the same guide in the museum. `src/prototype/` retains the earlier prototype source for reference; `/idea` now opens the complete journey.

The source ZIP contains code, local assets, the workbook and references, the updated proposal, and this integration guide. It excludes dependencies, build output, credentials, Git history, hosting metadata, caches, and the download ZIP itself. The `/team` download uses this site's local package. After extracting a source ZIP, run `python scripts/package_frontend.py` to recreate that download if needed. All artifacts required to run the museum are bundled.

## Proposal alignment review

See [Proposal frontend coverage](docs/PROPOSAL_FRONTEND_COVERAGE.md) for the complete module mapping, updated hall numbers, integration conditions and team acceptance checklist.
