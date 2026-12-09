# Musi Ai — immersive frontend update

## Visitor experience

The existing React / Three.js museum is retained. A CSS perspective temple door reveals the actual museum canvas while its camera advances into the atrium. A reduced-motion preference skips the camera zoom and door animation. Entry waits for the architecture to load. The 3D scene and secondary panels are loaded on demand.

Maps and the bottom navigation bar have been removed. The gallery selector in the header retains direct access to the atrium and all four numbered halls. The side toolbar retains the collection, featured exhibit, quiz, navigation help, and end-of-visit summary. Only signs identifying doors remain in the 3D architecture; object information is available by selecting an exhibit or using the collection browser.

## Audio

- Clicking the door starts music, unless the visitor has explicitly muted it. Music is never requested before interaction.
- `public/audio/nile-at-dusk.mp3` is an original 48-second looping instrumental composition. Its CC0 dedication and provenance are in `public/audio/LICENSE.txt`.
- The original welcome script is in `src/audio/intro.ts`. Arabic is the automatic narration language, regardless of interface language; the transcript allows an English replay.
- Narration starts after entry, once per tab session. Pause, resume, skip, replay, and transcript controls are available. Background music ducks during narration and guide speech, and returns when speech stops. Opening the guide pauses the introduction; changing galleries never restarts it.
- Arabic and English play separate segments from the ElevenLabs recording supplied by the user: `public/audio/introduction-ar-ali.mp3` and `public/audio/introduction-en-ali.mp3`. The original file contained both languages consecutively. The split is in the silent pause at 32.5 seconds, using MP3 stream copying without re-encoding, pitch alteration, or speed changes. Neither language needs browser TTS or a runtime speech service. Failed playback offers retry and the readable transcript.
- The supplied synthetic narrator is identified by its file as ElevenLabs “Ali - calm & Deep Arabic Saudi Narrator.” A provider credit appears below the transcript. Provenance is in `public/audio/NARRATION_PROVENANCE.txt`. The instrumental music's CC0 dedication is separate from the narration. Outdated subtitles from the rejected voice have been removed.
- The user-approved short introduction has five sentences per language. Arabic runs 32.52 seconds; English runs 35.60 seconds. Both retain the supplied 44.1 kHz mono, 128 kbit/s MP3 encoding.
- To override either recording, set `VITE_MUSEAI_INTRO_AR_URL` or `VITE_MUSEAI_INTRO_EN_URL` and rebuild. Same-origin paths and HTTPS recording URLs are supported. No secret belongs in these frontend variables.

## Existing AI integration

The Pharaonic side panel reuses `GuidePanel` and `museumApi.ask`. Its request contract, source validation, cancellation, explanation levels, recording, and synthesis services are preserved. Conversations survive closing and reopening the panel for the same artifact during the current page visit. The selected artifact is shown above the conversation.

No backend URL is configured in this checkout. The frontend consequently retains its explicitly labelled collection-record preview. Set `VITE_MUSEAI_API_BASE_URL` to the team's service to activate real RAG/CV/speech; the frontend does not implement or claim a trained model.

## Performance changes

- Main decorative images converted to WebP: 9,999,931 bytes → 724,880 bytes (about 93% less transferred for those four assets).
- Guide portrait replaced by a compressed 512-pixel WebP of a realistic golden statue, as requested. The artwork and generation prompt are documented in `docs/GUIDE_ARTWORK.md`.
- Museum, exhibit viewer, guide, quiz, team page, and introduction split into lazy chunks.
- Continuous idle rendering replaced by rendering on movement, looking, camera transitions, or resource/UI changes. Hidden tabs stop the canvas render loop.
- Static column ornamentation and floor seams batched into three meshes instead of hundreds of separate draws.
- Coarse-pointer/low-core devices start at DPR 1 without reflective-floor passes or shadows. Sustained slow active frames downgrade the renderer; other devices retain reflections at a bounded 256-pixel render target.
- Exhibits still load only near the camera. Source model geometry and attribution are preserved; no unsupported simplification or replacement of scanned artifacts is introduced.

## Script references

The narration is original wording, informed by these museum sources:
- Egyptian Ministry of Tourism and Antiquities, Early Dynastic Period: https://egymonuments.gov.eg/historical-periods/early-dynastic-period/
- National Museum of Egyptian Civilization, historical timeline: https://nmec.gov.eg/historical-timeline/
- Metropolitan Museum of Art, The Art of Ancient Egypt, educator resource: https://www.metmuseum.org/-/media/files/learn/for-educators/publications-for-educators/the-art-of-ancient-egypt.pdf

The entrance's decorative motifs are artwork, not a claimed translation of a historical inscription. The soundscape is contemporary Egyptian-inspired music, not a reconstructed ancient composition.
