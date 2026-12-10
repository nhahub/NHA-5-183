from collections import Counter
from pathlib import Path
import csv
from collections import defaultdict
import json
from urllib.parse import parse_qsl
from urllib.parse import urlencode
from urllib.parse import urlparse
from urllib.parse import urlunparse
from .common import canonical_id, check_current_data, file_hash, record_sources, team_result, valid_source

import sqlite3
import unicodedata
from datetime import date

FIELDS = {
    "title": "name", "period": "period", "dynasty": "dynasty", "date": "date",
    "material": "material", "description": "description",
    "object_number": "objectNumber", "civilization": "civilization",
}

CACHE_FIELDS = {
    "title": "name", "period": "period", "dynasty": "dynasty", "date": "date",
    "material": "material", "description": "description",
    "object_number": "accession", "civilization": "culture",
}

OFFICIAL_DOMAINS = {
    "metmuseum.org", "clevelandart.org", "britishmuseum.org", "smb.museum",
    "egyptianmuseumcairo.eg", "visit-gem.com", "gem.eg", "egymonuments.gov.eg",
    "louvre.fr", "museoegizio.it", "bonn.de", "uni-bonn.de",
}

def normalized(value):
    return " ".join(unicodedata.normalize("NFKC", str(value or "")).split()).casefold()

def has_content(value):
    return normalized(value) not in {"", "_", "n/a", "none", "null", "unknown", "nan"}

def source_quality(url):
    key = source_key(url)
    if not key:
        return "missing_or_invalid_url"
    host = urlparse(key).hostname
    if any(host == domain or host.endswith("." + domain) for domain in OFFICIAL_DOMAINS):
        return "recognized_institution_domain_not_content_verification"
    return "source_requires_review"

def museum_cache(root):
    root = Path(root)
    by_url = defaultdict(list)
    provenance = []
    db_path = root / "knowledge/met-egypt.sqlite"
    manifest_path = db_path.with_suffix(".source.json")
    if db_path.exists() and manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
        provenance.append({
            "cache_file": "knowledge/met-egypt.sqlite",
            "cache_sha256": file_hash(db_path),
            "provenance_file": "knowledge/met-egypt.source.json",
            "provenance_sha256": file_hash(manifest_path),
            "source_manifest": manifest,
        })
        with sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True) as db:
            for (raw,) in db.execute("SELECT record FROM objects"):
                record = json.loads(raw)
                key = source_key(record.get("source_url"))
                if key:
                    by_url[key].append((record, provenance[-1]))
    api_path = root / "dataset/provenance/source-records.json"
    if api_path.exists():
        provenance.append({
            "cache_file": "dataset/provenance/source-records.json",
            "cache_sha256": file_hash(api_path),
            "source_manifest": {"scope": "Cached Metropolitan Museum API responses"},
        })
        source_records = json.loads(api_path.read_text(encoding="utf-8-sig"))
        for name, raw in source_records.items():
            if not name.startswith("met-extension/") or not raw.get("objectID"):
                continue
            url = raw.get("objectURL", "")
            key = source_key(url)
            if not key.startswith("https://metmuseum.org/art/collection/search/"):
                continue
            record = {
                "name": raw.get("title"), "period": raw.get("period"),
                "dynasty": raw.get("dynasty"), "date": raw.get("objectDate"),
                "material": raw.get("medium"), "accession": raw.get("accessionNumber"),
                "culture": raw.get("culture"), "source_url": url,
            }
            evidence = dict(provenance[-1], cache_record=name)
            by_url[key].append((record, evidence))
    return by_url, provenance

def read_decisions(path, fingerprint, catalog, mapping):
    if path is None:
        return {}
    data = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    if data.get("source_fingerprint") != fingerprint:
        raise ValueError("Human review decisions belong to a different source fingerprint")
    records = {row["id"]: row for row in catalog}
    result = {}
    for entry in data.get("records", []):
        artifact_id = canonical_id(entry["artifact_id"], mapping)
        if artifact_id not in records or artifact_id in result:
            raise ValueError("Unknown or duplicate artifact ID in review decisions")
        if not str(entry.get("reviewer", "")).strip():
            raise ValueError("A human review decision must identify its actual reviewer")
        date.fromisoformat(entry.get("reviewed_at", ""))
        fields = entry.get("fields", {})
        if not isinstance(fields, dict) or not fields:
            raise ValueError("Human review decisions must contain reviewed fields")
        for field, decision in fields.items():
            if field not in FIELDS:
                raise ValueError("Unknown reviewed field: " + field)
            value = records[artifact_id].get(FIELDS[field], "")
            if not has_content(value) or normalized(value) != normalized(decision.get("value")):
                raise ValueError("Human review value differs from the current catalog: " + artifact_id)
            if not source_key(decision.get("source_url")):
                raise ValueError("Human review evidence needs a valid source URL")
            if normalized(value) not in normalized(decision.get("quote")):
                raise ValueError("Human review evidence must quote the approved value")
        result[artifact_id] = entry
    return result

def source_key(url):
    parsed = urlparse(str(url or ""))
    if not valid_source(url):
        return ""
    host = parsed.hostname.lower().removeprefix("www.")
    query = []
    for key, value in parse_qsl(parsed.query, keep_blank_values=True):
        if not key.lower().startswith("utm_"):
            query.append((key, value))
    return urlunparse(("https", host, parsed.path.rstrip("/"), "", urlencode(sorted(query)), ""))

def review_metadata(team, review_decisions=None):
    check_current_data(team)
    cache, provenance = museum_cache(team["root"] / "CV")
    decisions = read_decisions(review_decisions, team["fingerprint"],
                               list(team["records"].values()), team["mapping"])
    reviewed = {}
    counts = Counter()
    for identifier, record in team["records"].items():
        candidates = cache.get(source_key(record["sourceUrl"]), [])
        matched_identity = []
        for raw, origin in candidates:
            if not record["objectNumber"] or normalized(record["objectNumber"]) == normalized(raw.get("accession")):
                matched_identity.append((raw, origin))
        catalog_facts = {}
        facts = {}
        evidence = []
        field_status = {}
        for field, column in FIELDS.items():
            value = record.get(column, "")
            if not has_content(value):
                field_status[field] = "missing"
                counts["missing_fields"] += 1
                continue
            catalog_facts[field] = value
            field_status[field] = "needs_source_review"
            if "\ufffd" in value:
                field_status[field] = "invalid_text"
                continue
            for raw, origin in matched_identity:
                cached_value = raw.get(CACHE_FIELDS[field], "")
                if has_content(cached_value) and normalized(cached_value) == normalized(value):
                    facts[field] = value
                    field_status[field] = "matched_cached_museum_record"
                    evidence.append({"field": field, "value": value,
                                     "source_url": raw["source_url"],
                                     "method": "cached_museum_match",
                                     "cache_file": origin["cache_file"],
                                     "cache_sha256": origin["cache_sha256"]})
                    break
                if has_content(cached_value):
                    field_status[field] = "mismatch"
        decision = decisions.get(identifier)
        if decision:
            for field, item in decision["fields"].items():
                facts[field] = record[FIELDS[field]]
                field_status[field] = "human_reviewed_with_quote"
                evidence.append({"field": field, "value": facts[field],
                                 "source_url": item["source_url"], "method": "explicit_human_review",
                                 "source_quote": item["quote"], "reviewer": decision["reviewer"],
                                 "reviewed_at": decision["reviewed_at"],
                                 "review_file_sha256": file_hash(review_decisions)})
        status = "needs_review"
        if facts:
            status = "source_matched" if set(facts) == set(catalog_facts) else "partially_source_matched"
        counts[status] += 1
        reviewed[identifier] = {"artifact_id": identifier, "review_status": status,
                                "catalog_facts": catalog_facts, "reviewed_facts": facts,
                                "field_status": field_status, "evidence": evidence,
                                "sources": record_sources(record)}
    audit = audit_team_ids(team)
    return team_result(team, "metadata", "ok" if audit["consistent"] else "needs_attention",
                       records=reviewed, summary=dict(counts), id_audit=audit,
                       cache_provenance=provenance, human_review_records=len(decisions),
                       review_method="Local cached source comparison; not live verification or automatic human approval.")

def audit_team_ids(team):
    ids = set(team["records"])
    with (team["root"] / "RAG/chunks.csv").open(encoding="utf-8-sig", newline="") as stream:
        chunks = list(csv.DictReader(stream))
    chunk_ids = [row["Chunk ID"] for row in chunks]
    rag_ids = set()
    for row in chunks:
        rag_ids.add(canonical_id(row["Artifact ID"], team["mapping"]))
    audit = {
        "catalog_objects": len(ids), "rag_csv_rows": len(team["raw_rag_ids"]),
        "alias_rows": team["aliases"], "indexed_cv_objects": len(team["visual_ids"]),
        "reference_images": len(team["references"]), "rag_chunks": len(chunks),
        "cv_ids_missing_from_rag": sorted(team["visual_ids"] - rag_ids),
        "rag_ids_missing_from_catalog": sorted(rag_ids - ids),
        "catalog_ids_without_chunks": sorted(ids - rag_ids),
        "duplicate_chunk_ids": [key for key, count in Counter(chunk_ids).items() if count > 1],
        "blank_chunks": sum(not row.get("Chunk Text", "").strip() for row in chunks),
    }
    audit["consistent"] = not any(audit[key] for key in ["cv_ids_missing_from_rag",
        "rag_ids_missing_from_catalog", "catalog_ids_without_chunks", "duplicate_chunk_ids", "blank_chunks"])
    return audit
