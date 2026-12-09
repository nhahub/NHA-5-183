# MuseAI Frontend Team Handoff

This frontend follows the Proposal and the latest four-week execution plan: Computer Vision, RAG and Storytelling are the core priorities; Quiz integration is optional once those work. Read `docs/FRONTEND_CLOSEOUT.md` and `docs/ACTIVE_EXHIBITS.csv` before integration. The ML models, backend and production infrastructure remain your team's responsibility.

1. Install Node.js 24.
2. Run `npm ci`, then `npm run dev`.
3. Open `/museum` for the walkable 3D museum, `/explore` for recognition and guide, and `/team` for handoff documents. `/` is the entrance. Tours, quizzes and `/insights` are optional extensions.
4. Read `docs/FRONTEND_INTEGRATION.md` before integrating services. It specifies all endpoints and JSON shapes.
5. Copy `.env.example` to `.env.local` and set the backend origin when your services are ready. Restart/rebuild after changes.

The local preview is functional and clearly labelled. It uses the supplied collection and deterministic example behavior; it does not claim that ML services are already deployed.

Included: 147 artifact records, 208 original photographs and 147 lightweight gallery images, all frontend source, source workbook and references, updated Proposal.pdf, previous plans under `docs/archive/`, integration guide, and automated checks. Images are already extracted under `public/artifacts`, so a duplicate Statues.zip is unnecessary.

The active exhibition contains **67 objects**: 10 sculptural exhibits (9 British Museum photogrammetric models and the clearly labelled modern Nefertiti replica), 2 complete scanned Ta-ir-kap coffins, 1 authentic GV 175 coffin lid, 28 papyrus mounts and 26 stelae. All coffin displays lie horizontally. The original 147 records and 208 photographs remain intact; 54 archive records are active and 93 are excluded from visitor selection. Photographic statue/coffin approximations have been retired. Papyrus mounts and stela thickness remain illustrative, and are labelled accordingly.

Run `npm test` and `npm run build` before your own release. Review the acceptance checklist in the integration guide after connecting your API.
