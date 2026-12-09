# Frontend delivery and service handoff

The frontend is ready for review and API integration. The source package contains the working museum, local assets, the original dataset, attribution, API contracts and the latest four-week team plan. No trained ML model or backend has been implemented in this delivery.

## Agreed priorities

1. Computer Vision: photo upload, pending/error/unknown/ambiguous states, candidate confirmation and selected-object navigation.
2. RAG: artifact context, Arabic/English request language, grounded answers, source links and insufficient-evidence handling.
3. Storytelling: the guide's “What is the story of this artifact?” prompt uses the same context/language/level contract. The ML service supplies grounded narrative wording; the local preview only restates source records.
4. Quiz: existing frontend remains available; complete the ML integration only if the core three features are working.

Voice, personalization and monitoring interfaces are optional extensions, not extra required ML delivery commitments.

## What each team receives

| Owner | Input | Required next delivery |
| --- | --- | --- |
| Full Stack | Source ZIP, `.env.example`, `FRONTEND_INTEGRATION.md` | Serve the agreed `/v1` endpoints, validate inputs/IDs, configure CORS and errors, and return contract-compatible responses. Keep secrets on the server. |
| ML data owner | `ACTIVE_EXHIBITS.csv`, source records, scanned records and provenance | Approve active ID coverage and enrich missing scan metadata using confirmed museum records. New BM/Berlin IDs are independent of retired `EG_ST`/`EG_SC` IDs. |
| CV owner | Agreed active IDs and curated labelled image set | Return only supported active candidates; unknown inputs must remain unknown. A preview render is not an adequate training or evaluation dataset. |
| RAG and Storytelling owners | Artifact IDs, source URLs and verified text | Return Arabic for Arabic requests and English for English requests, cite evidence, and distinguish grounded story wording from invented events. |
| Integration owner | Contract and automated checks | Run a real API round trip for upload, candidate selection, Arabic question, cited answer, story request and service failure. |

## Review checklist

- Start Exploring and Museum navigation enter `/museum`.
- Nefertiti stays at the entrance; statue scale is compact and plaques do not face the camera automatically.
- New statues have real source geometry; complete coffins lie horizontally and fit inside cases.
- Selecting an exhibit keeps it inside the scene while information and the guide appear alongside it.
- Fullscreen hides HUD; restore and exit stay reachable. Keyboard and narrow-screen controls remain usable.
- Verify desktop and physical-phone loading, movement, information scroll and zoom. Automated or desktop browser checks do not replace physical-device performance testing.
- Replace the empty API base only when services are ready. Failure must show an error, never a fabricated successful demo response.

## Open asset item

The current exhibition has 67 objects, including 10 sculptural exhibits and 3 funerary displays (2 complete coffins and 1 coffin lid). Three Harvard coffin models await receipt of a completed Sketchfab download and geometry review. They are not included or counted. Adding accepted files would bring the total to 70 objects and 6 funerary displays. Download page: https://sketchfab.com/3d-models/coffins-of-pa-di-mut-mut-iy-y-and-ankh-khonsu-012ae83b8d9045468b30584883149035

## Local review versus public release

The local source package and preview are the current version. The older public URL has not been updated by this delivery. Publishing requires the previously blocked source upload to be explicitly authorized before another attempt.
