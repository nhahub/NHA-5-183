# Museum collection and curation

The active exhibition contains **67 objects**: 10 sculptural exhibits (9 British Museum photogrammetric models and the clearly labelled modern Nefertiti replica), 2 complete scanned Ta-ir-kap coffins, 1 authentic GV 175 coffin lid, 28 papyrus mounts and 26 stelae. All coffin displays lie horizontally. The original 147 records and 208 photographs remain intact; 54 archive records are active and 93 are excluded from visitor selection. Photographic statue/coffin approximations have been retired. Papyrus mounts and stela thickness remain illustrative, and are labelled accordingly.

| Visitor display | Count | Type |
| --- | ---: | --- |
| Sculpture | 10 | 9 original-object scans and one clearly labelled replica scan |
| Coffins / coffin lid | 3 | 2 complete matching lid-and-case scans and 1 lid-only scan; all horizontal |
| Stone stelae | 26 | Photographic surfaces, illustrative depth |
| Papyrus | 28 | Thin archival mounts, flat under glass |

## Source handling

- The current workbook is preserved at `docs/data/Ancient_Egypt_Expanded.xlsx`. The original root workbook is the older statues-only reference.
- The supplied expanded folder is authoritative. ZIP archives and the separate legacy Statues folder contain duplicate images and are not imported again.
- Classification follows the record's category column. The worksheet named Amulets actually contains Stelae; its repeated header is skipped. No amulet or tools records were supplied.
- One image typo is corrected in the imported catalog: `EG_ST_28_side.jpg` becomes `EG_ST_028_side.jpg`. See `src/data/source-corrections.json`.
- `EG_ST_001` and `EG_ST_010` share object number 1982.318 and identical photographs. Both supplied IDs are preserved in the archive; both are now excluded from the visitor exhibition; neither has an accepted matching scan.
- Five original Source URL cells contain page titles rather than URLs. Their original values are preserved; the interfaces only link valid HTTP(S) addresses.
- Original civilization wording is preserved, including Ancient Egypt and Ancient Egyptian. These labels do not split the collection into separate civilizations.
- Empty Masks and Jewelry halls have been removed from the building, map and navigation. The sculpture gallery contains 9 British Museum models; the tenth sculptural exhibit, the Nefertiti replica, remains in the atrium.

The machine-readable inventory and workbook checksum are in `src/data/collection-manifest.json`.

## Rebuild and integration

The checked-in assets run with Node.js. The importer preserves source IDs and original files. `scripts/prepare-artifact-profiles.py` writes suggested selection under `tmp/` and preserves the manual selection. `scripts/fingerprint-images.mjs` covers source photographs and supplemental model renders; recognition still filters to active IDs. `scripts/package_frontend.py` validates the handoff contents, models, image references and licenses.

API candidates, source IDs, tour stops and quiz objects must come from `src/data/collection.ts`. The separate 147-record archive remains the ML team's source dataset; display selection does not delete training data.
