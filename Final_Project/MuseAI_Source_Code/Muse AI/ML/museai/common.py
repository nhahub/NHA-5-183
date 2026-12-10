from .paths import PROJECT_ROOT

import csv
import hashlib
import json
from pathlib import Path
from urllib.parse import urlparse



def find_project_root(start=None):
    start = Path(start or PROJECT_ROOT).resolve()
    for folder in [start, *start.parents]:
        if (folder / "RAG/Dataset.csv").is_file() and (folder / "CV/model/config.json").is_file():
            return folder
    raise FileNotFoundError("Set MUSEAI_ROOT to the project folder containing CV and RAG.")

def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))

def file_hash(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def save_result(team, filename, result):
    if Path(filename).name != filename:
        raise ValueError("Use a filename without folders.")
    folder = team["root"] / "Dashboard/results"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / filename
    path.write_text(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    return path

def pick_value(row, *columns):
    for column in columns:
        value = str(row.get(column) or "").strip()
        if value and value.casefold() not in {"_", "n/a", "none", "null", "nan", "unknown"}:
            return value
    return ""

def canonical_id(identifier, mapping):
    if not isinstance(identifier, str) or not identifier.strip():
        raise ValueError("artifact_id must be a non-empty string.")
    visited = set()
    while identifier in mapping and mapping[identifier] != identifier:
        if identifier in visited:
            raise ValueError("Cycle in the artifact ID mapping.")
        visited.add(identifier)
        identifier = mapping[identifier]
    return identifier

def valid_source(url):
    parsed = urlparse(str(url or ""))
    return parsed.scheme in {"http", "https"} and bool(parsed.hostname)

def record_sources(record):
    url = record.get("sourceUrl", "")
    if not valid_source(url):
        return []
    return [{"title": record.get("source") or "Museum record", "url": url}]

def record_from_csv(row):
    return {
        "id": pick_value(row, "id", "canonical_id"),
        "name": pick_value(row, "name", "name_ar", "canonical_id"),
        "category": pick_value(row, "category", "category_group"),
        "period": pick_value(row, "period_label", "period", "gem_search_periods"),
        "dynasty": pick_value(row, "dynasty"),
        "date": pick_value(row, "date", "gem_dating", "gem_freedating"),
        "material": pick_value(row, "material", "gem_material"),
        "description": pick_value(row, "description", "gem_textcontent"),
        "objectNumber": pick_value(row, "objectNumber", "gem_inventory_number", "gem_international_inventory_number", "gem_record_id"),
        "civilization": pick_value(row, "civilization"),
        "source": pick_value(row, "museum", "source_dataset"),
        "sourceUrl": pick_value(row, "sourceUrl", "gem_source_url", "source"),
        "license": pick_value(row, "license", "rights_url", "gem_rights_url"),
        "image_url": pick_value(row, "primary_image_url"),
    }

def load_team_data(project_root=None):
    root = find_project_root(project_root)
    mapping = read_json(root / "CV/dataset/id_mapping.json")
    if not isinstance(mapping, dict):
        raise ValueError("The CV ID mapping must be a dictionary.")
    with (root / "RAG/Dataset.csv").open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    raw_ids = []
    for row in rows:
        raw_ids.append(pick_value(row, "id", "canonical_id"))
    if not all(raw_ids) or len(set(raw_ids)) != len(raw_ids):
        raise ValueError("RAG/Dataset.csv has a blank or duplicate ID.")
    for row in rows:
        identifier = pick_value(row, "id", "canonical_id")
        target = pick_value(row, "canonical_id") or identifier
        if target != identifier:
            if identifier in mapping and canonical_id(identifier, mapping) != canonical_id(target, mapping):
                raise ValueError("CSV and CV aliases disagree: " + identifier)
            mapping[identifier] = target
    records = {}
    aliases = []
    for row in rows:
        record = record_from_csv(row)
        resolved = canonical_id(record["id"], mapping)
        if resolved != record["id"]:
            aliases.append({"alias": record["id"], "artifact_id": resolved})
            continue
        records[record["id"]] = record
    for item in aliases:
        if item["artifact_id"] not in records:
            raise ValueError("Alias points outside the active RAG catalog: " + item["alias"])
    extra_path = root / "Recommendations/resources/legacy_aliases.json"
    if extra_path.is_file():
        extra_map = read_json(extra_path)
        if isinstance(extra_map, dict):
            for alias_key, target_id in extra_map.items():
                if alias_key not in mapping and alias_key not in records:
                    resolved_target = canonical_id(target_id, mapping)
                    if resolved_target in records:
                        mapping[alias_key] = resolved_target
    references = read_json(root / "CV/model/references.json")
    visual_ids = set()
    for reference in references:
        identifier = canonical_id(reference["artifact_id"], mapping)
        if identifier not in records:
            raise ValueError("CV reference is missing from RAG: " + identifier)
        visual_ids.add(identifier)
    for identifier, record in records.items():
        record["has_visual_reference"] = identifier in visual_ids
    tracked = ["RAG/Dataset.csv", "RAG/chunks.csv", "CV/dataset/id_mapping.json",
               "CV/model/config.json", "CV/model/references.json"]
    hashes = {}
    stamps = {}
    for relative in tracked:
        path = root / relative
        hashes[relative] = file_hash(path)
        stamps[relative] = (path.stat().st_size, path.stat().st_mtime_ns)
    fingerprint = hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest()
    return {"root": root, "records": records, "mapping": mapping, "raw_rag_ids": set(raw_ids),
            "aliases": aliases, "references": references, "visual_ids": visual_ids,
            "fingerprint": fingerprint, "hashes": hashes, "stamps": stamps,
            "code_folder": root / "Recommendations", "source_rows": {row["id"]: row for row in rows if row["id"] in records}}

def check_current_data(team):
    for relative, stamp in team["stamps"].items():
        path = team["root"] / relative
        if (path.stat().st_size, path.stat().st_mtime_ns) != stamp:
            raise ValueError("Project data changed. Reload the data with load_team_data(): " + relative)

def team_result(team, component, status, artifact_id=None, sources=None, **details):
    result = {"schema_version": 1, "component": component, "status": status,
              "artifact_id": artifact_id, "source_fingerprint": team["fingerprint"],
              "sources": sources or []}
    result.update(details)
    return result

def find_record(team, identifier):
    check_current_data(team)
    resolved = canonical_id(identifier, team["mapping"])
    return team["records"].get(resolved)

def latest_cv_result(team):
    check_current_data(team)
    path = team["root"] / "CV/results/result.json"
    if not path.is_file():
        raise FileNotFoundError("Run image recognition first.")
    result = read_json(path)
    config = read_json(team["root"] / "CV/model/config.json")
    if result["visual_matches"]["model_version"] != config["model_version"]:
        raise ValueError("CV result uses an old index. Predict the photo again.")
    status = result["collection_status"]
    if status == "not_found":
        return {"status": status, "artifact_id": None, "notice": "Not found. Explore Museum."}
    if status not in {"exact_reference", "possible_match"}:
        raise ValueError("Unsupported CV status: " + str(status))
    record = find_record(team, result["story"]["artifact_id"])
    if record is None:
        raise ValueError("The CV result ID is missing from the active RAG catalog.")
    notice = "Stored reference match."
    if status == "possible_match":
        notice = "Possible match: all information below describes the candidate, not a confirmed identity."
    return {"status": status, "artifact_id": record["id"], "notice": notice}

def resolve_visit(team, visited_ids):
    check_current_data(team)
    if not isinstance(visited_ids, (list, tuple)) or len(visited_ids) > 50:
        raise ValueError("Pass a list of up to 50 visited artifact IDs.")
    visit = []
    unknown = []
    seen = set()
    for identifier in visited_ids:
        if not isinstance(identifier, str) or not identifier.strip() or identifier != identifier.strip():
            raise ValueError("Each visited ID must be a non-empty string without surrounding spaces.")
        resolved = canonical_id(identifier, team["mapping"])
        if resolved in seen:
            continue
        seen.add(resolved)
        record = team["records"].get(resolved)
        if record is None:
            unknown.append(identifier)
        else:
            visit.append({"requested_id": identifier, "record": record})
    return visit, unknown


def keras_backend():
    import os
    os.environ.setdefault("KERAS_BACKEND", "torch")
    import keras
    if keras.backend.backend() != "torch":
        raise RuntimeError("Start a fresh process with KERAS_BACKEND=torch.")
    return keras
