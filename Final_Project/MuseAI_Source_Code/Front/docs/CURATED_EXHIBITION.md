# Curated golden museum

The active exhibition contains **67 objects**: 10 sculptural exhibits (9 British Museum photogrammetric models and the clearly labelled modern Nefertiti replica), 2 complete scanned Ta-ir-kap coffins, 1 authentic GV 175 coffin lid, 28 papyrus mounts and 26 stelae. All coffin displays lie horizontally. The original 147 records and 208 photographs remain intact; 54 archive records are active and 93 are excluded from visitor selection. Photographic statue/coffin approximations have been retired. Papyrus mounts and stela thickness remain illustrative, and are labelled accordingly.

## Presentation

- Nefertiti stays in the atrium at (0, 0, -8), maximum dimension 1.65 units.
- Nine source scans replace the previous statue approximations. Uniform display dimensions range from 1.3 to 1.5 units; this is exhibition scale, not archaeological measurement. Surface damage remains visible and missing features are not reconstructed.
- Ta-ir-kap's outer and inner coffins use their matching scanned lids and bases, assembled in their shared original coordinates. The two coffins belong to one nested burial ensemble. They are two objects, not two different owners.
- GV 175 is a coffin lid, not a complete coffin. Its browser derivative has about 65,000 triangles and 2048 px textures, reducing the GLB from 24.35 MB to 4.44 MB.
- Glass cases use measured model height, so the complete outer coffin fits beneath its glass. Coffin bases stay low and models lie face-up along the horizontal X axis.
- Papyri retain thin horizontal archival mounts. Stelae retain photographed fronts with estimated depth; their backs are not archaeological scans.
- Four populated wings surround the atrium. Gold columns, warm lighting, relief walls and dark marble provide the museum setting; architecture is artistic.
- Information and MuseAI stay in the museum scene. Camera controls rotate the view, fixed plaques remain on their display bases, and fullscreen hides the HUD with restore/exit controls.

## Data and integration

`src/data/model-selection.json` controls 54 included and 93 excluded archive IDs. `src/data/scanned-artifacts.json` adds 13 independently attributed model records. `src/data/collection.ts` is the active collection used by navigation, guides, quizzes, recognition and saved progress.

See `ACTIVE_EXHIBITS.csv` and `FRONTEND_CLOSEOUT.md` for service handoff. Archive IDs have not been reassigned to unrelated sculptures. Some scan repositories do not supply full dates, materials or inventory numbers; those fields remain empty or explicitly unspecified. The ML data owner should enrich them from confirmed object records before claiming historical coverage.

Profile generators preserve the active selection. Retired statue/coffin profiles remain archival and cannot reappear merely by rebuilding profiles. New scans need a checked identity, source license, orientation, dimensions and preview.

## Remaining asset dependency

Three additional downloadable Harvard coffins are identified, but obtaining the files requires a free Sketchfab login. They are not bundled, counted or displayed. The current 3 funerary displays do not yet meet the requested target of 5–6. No account subscription or paid Meshy generation has been used.

## Validation limits

Automated checks cover active IDs, all GLB geometry, dimensions and transfer budgets, horizontal coffin orientation, case clearance, reachability, original data integrity, progress, API handling and entry/fullscreen behavior. Browser review covers the integrated museum and representative desktop/mobile flows. Real backend inference and sustained performance on a physical phone remain team acceptance tasks.
