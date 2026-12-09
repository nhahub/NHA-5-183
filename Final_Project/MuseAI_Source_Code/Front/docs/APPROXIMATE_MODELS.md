# Photographic display approximations

The active exhibition contains 54 photographic displays: 28 papyri and 26 stelae. The other 13 exhibits use separately attributed mesh scans; see `THIRD_PARTY_MODELS.md`. The current total is 67 exhibits.

Papyri use original photographs on thin horizontal archival mounts beneath glass. Separate fragments remain separate in the photograph; the backing is an illustrative modern support. Stelae use photographic surfaces on outlined stone volumes with estimated thickness. These are photographic displays, not full-object scans or measured reconstructions.

All photo-derived statues and coffins have been removed from the active selection. Their old profiles remain in the source archive for traceability and are not visitor exhibits. The 10 active sculptural exhibits comprise nine original-object museum scans and one explicitly labelled modern Nefertiti replica. Three funerary displays use scans: two complete matching Ta-ir-kap coffins and the separately labelled GV 175 coffin lid.

Display dimensions are artistic museum-layout choices, not historical measurements. Complete coffins and the lid lie horizontally on low supports. Case clearance is based on normalized model bounds.

`python scripts/prepare-curated-profiles.py` regenerates reviewed profile overrides only. It preserves `src/data/model-selection.json`; it must not reactivate excluded statues or coffins. Pillow and NumPy are required. `curated-profiles.json` takes precedence over `artifact-profiles.json`. Original photographs are preserved unchanged.

Review any proposed addition from several angles before activating its ID. Preserve provenance and approximation wording, verify object identity, and inspect support/case clearance. A good frontal photograph alone does not justify claiming realistic three-dimensional anatomy.
