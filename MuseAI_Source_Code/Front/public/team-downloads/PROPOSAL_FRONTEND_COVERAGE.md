# Proposal-to-frontend coverage

Reviewed against the six-page Proposal.pdf supplied on 19 September 2026. The supplied file and the packaged proposal have identical SHA-256 hashes. This review covers frontend support and contracts, not trained model accuracy or deployed service acceptance.

## Hall identity and exhibit counts

| Code | Location | Active exhibits |
| --- | --- | --- |
| A | Grand Atrium (separate from the four galleries) | 1 Nefertiti replica |
| 01 | Sculpture Gallery | 9 |
| 02 | Sarcophagi Hall | 3 (2 complete coffins and 1 lid) |
| 03 | Papyrus Hall | 28 |
| 04 | Stelae Hall | 26 |

Total: 67. The 10 sculptural exhibits include the atrium replica. Hall numbers are stable fields in the gallery registry, not array indexes. Entrance cards, map, navigation, object information and 3D signs share these codes. Counts come from the active collection.

## ML capabilities

| Proposal requirement | Frontend support | Team delivery still required |
| --- | --- | --- |
| Artifact identity and category recognition | Image upload, loading/error, candidate confirmation, unknown/ambiguous states; optional category result works even without a known identity | Trained model, confidence thresholds, supported identity mapping; POST /v1/vision/recognize |
| Visual retrieval (CLIP or equivalent) | Separate similar-object results from the same vision response | Embedding index and evaluated Top-K retrieval, not metadata-only demo ranking |
| Arabic/English RAG | Selected artifact, language, explanation depth, bounded conversation history, citations and insufficient-evidence state | Trusted corpus, retrieval/generation pipeline, Arabic answers and grounding evaluation; POST /v1/guide/ask |
| Storytelling (agreed team priority) | In-scene story prompt using the guide contract and selected object | Source-grounded narrative response; never invent missing historical events |
| Personalized recommendations and tours | Interests, time budget, viewed history, ordered itinerary, reasons, next/skip/finish, impressions and clicks | Ranking model or pipeline and offline evaluation; POST /v1/tours/recommend |
| Speech-to-text | Microphone recording, replay, cancellation, editable transcription, errors and permission-denial handling | Speech service accepting audio/webm or audio/mp4 and requested language; POST /v1/speech/transcribe |
| Text-to-speech | Play/stop and audio response validation | Audio synthesis; POST /v1/speech/synthesize |
| Adaptive explanation and quiz | Simple/normal/detailed levels, questions restricted to explored objects, choices, sourced grading feedback | Trusted question generation and server-owned answers; POST /v1/quizzes/generate and /grade |
| Model monitoring | Latency/errors, model versions, quality labels, missing-value handling, alerts and remote segments | Aggregated GET /v1/insights; real quality, drift signals and update decisions |
| Visitor behavior analytics | Local view/dwell/language/topic/recommendation/quiz events, export, explicit API batch submission with acknowledgement | Idempotent POST /v1/events collector, storage, consent/access/retention rules, clustering and museum-wide analysis |

## Work outside frontend scope

Dataset curation, preprocessing, train/validation/test splits, EDA, model training, hyperparameter tuning, RAG benchmarks, MLflow/Azure ML experiments, Docker, model serving, retraining, and final ML evaluation reports belong to the ML/backend team. The frontend does not create those deliverables by displaying their results. Optional YOLO multi-object detection and future heritage-change monitoring are not required frontend acceptance criteria in this proposal.

## Integration conditions that matter

- Agree on 20-30 supported active IDs for the first ML release, as the proposal suggests. The museum can still display all 67. `VITE_MUSEAI_ELIGIBLE_IDS` limits the local demonstration subset; production support must also be enforced by your service.
- Use ACTIVE_EXHIBITS.csv as the identity manifest. The 13 supplementary scans have independent BM/Berlin/Bonn/replica IDs. Never label them with an unrelated retired EG_ST or EG_SC training identity.
- English source metadata is preserved. Arabic navigation is implemented; bilingual historical content and Arabic generated responses require verified bilingual data and the ML service. UI translation does not train a bilingual model.
- Source photographs and model previews are not sufficient evidence of training quality. Build and evaluate appropriate multi-view data separately.
- Set VITE_MUSEAI_API_BASE_URL to the deployed service origin. API errors are visible; they never silently switch to fabricated successful demo output.
- Storytelling remains a guide request, not a second invented API. The backend can route story questions internally.
- Event upload is explicit and keeps local data. IDs must be deduplicated on the server. Demo-mode events must not count toward ML production accuracy.

## Team acceptance session

1. Known image, category-only image, ambiguous image, unknown image, and genuine visual-neighbor results.
2. Arabic and English grounded questions and story prompts with record-specific citations; unsupported question fallback.
3. Changed interests/history/time produce a valid budgeted tour with unique active stops.
4. Voice permission denied, successful transcription with user editing, failed transcription, and spoken response.
5. Quiz contains only explored IDs; grading is performed by the service and cites the relevant object.
6. Send an event snapshot, retry it without duplication, and verify remote aggregation; check empty metrics, model versions and alerts.
7. Verify 3D threshold, fixed signs, horizontal coffins, map navigation, fullscreen and movement in desktop and physical-phone browsers with WebGL enabled.

Verification: 35 automated checks passed, including category-only results, speech payloads, event acknowledgement validation and missing monitoring metrics. The entrance was visually checked at desktop and mobile viewport sizes; direct screenshots confirmed the 3D scene renders. Physical-device performance remains a team acceptance task.

The frontend covers the listed interaction contracts. End-to-end compatibility remains conditional on receiving and testing the team's real endpoints. No claim of completed ML deployment is made.
