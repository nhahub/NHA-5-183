from .common import canonical_id

import copy

import hashlib

import json

import math

import sqlite3

import time

import uuid

from collections import Counter, defaultdict

from datetime import datetime, timedelta, timezone

from pathlib import Path

EVENT_KINDS = {"artifact_view", "artifact_search", "artifact_dwell", "recognition", "recommendation_impression",
               "recommendation_click", "tour_generated", "guide_question", "quiz_answer", "request"}

EVENT_FIELDS = {"id", "at", "kind", "artifactId", "language", "topic", "value", "status", "module", "mode", "modelVersion"}

MODES = {"api", "demo", "local", "unspecified"}

TOPICS = ["material", "dynasty", "period", "source", "description", "unsupported", "daily-life", "royalty", "beliefs", "craft"]

SEGMENT_FEATURES = ["views", "unique_objects", "dwell_seconds", "questions", "quiz_answers", "recommendation_clicks", "searches", "arabic_share"]

def utc_time(value=None):
    result = datetime.now(timezone.utc) if value is None else datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if result.tzinfo is None:
        raise ValueError("Timestamps must include a timezone.")
    return result.astimezone(timezone.utc)

def valid_uuid(value):
    if not isinstance(value, str):
        raise ValueError("IDs must be UUID strings.")
    return str(uuid.UUID(value))

def open_analytics(path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA journal_mode=WAL")
    connection.executescript("""
        CREATE TABLE IF NOT EXISTS events (
            id TEXT PRIMARY KEY, visitor TEXT NOT NULL, at TEXT NOT NULL,
            kind TEXT NOT NULL, mode TEXT NOT NULL, payload TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS events_window ON events(mode, at);
        CREATE TABLE IF NOT EXISTS requests (
            id TEXT PRIMARY KEY, at TEXT NOT NULL, module TEXT NOT NULL,
            version TEXT NOT NULL, mode TEXT NOT NULL, latency_ms REAL NOT NULL,
            status TEXT NOT NULL, outcome TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS requests_window ON requests(mode, at);
    """)
    return connection

def validate_event(event, allowed_ids=None, now=None):
    if not isinstance(event, dict) or set(event) - EVENT_FIELDS:
        raise ValueError("Unsupported event fields. Do not include questions, images or audio.")
    if not {"id", "at", "kind"}.issubset(event):
        raise ValueError("Each event needs id, at and kind.")
    result = copy.deepcopy(event)
    result["id"] = valid_uuid(event["id"])
    if result["id"] != event["id"]:
        raise ValueError("Event IDs must use canonical UUID formatting.")
    timestamp = utc_time(event["at"])
    if timestamp > utc_time(now) + timedelta(minutes=5):
        raise ValueError("Event timestamp is in the future.")
    result["at"] = timestamp.isoformat()
    if event["kind"] not in EVENT_KINDS:
        raise ValueError("Unknown event kind.")
    result["mode"] = event.get("mode", "unspecified")
    if result["mode"] not in MODES:
        raise ValueError("Unknown event mode.")
    if "language" in event and event["language"] not in {"ar", "en"}:
        raise ValueError("Unsupported language.")
    if "topic" in event and event["topic"] not in TOPICS:
        raise ValueError("Use a supported topic label, not raw question text.")
    for name in ["artifactId", "status", "module", "modelVersion"]:
        if name in event and (not isinstance(event[name], str) or not event[name].strip() or len(event[name]) > 160):
            raise ValueError("Invalid event field: " + name)
    if "artifactId" in event and allowed_ids is not None and event["artifactId"] not in allowed_ids:
        raise ValueError("Unknown artifact ID.")
    if "value" in event:
        value = event["value"]
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
            raise ValueError("Event values must be finite non-negative numbers.")
    if event["kind"] in {"artifact_view", "artifact_search", "artifact_dwell", "recommendation_impression", "recommendation_click"} and "artifactId" not in event:
        raise ValueError("This event needs an artifact ID.")
    if event["kind"] in {"artifact_dwell", "request"} and "value" not in event:
        raise ValueError("This event needs a measured value.")
    if event["kind"] == "artifact_dwell" and event["value"] > 86400:
        raise ValueError("A single dwell event cannot exceed one day.")
    if event["kind"] == "quiz_answer" and event.get("status") not in {"correct", "incorrect"}:
        raise ValueError("Quiz events need correct or incorrect status.")
    return result

def ingest_events(connection, visitor_id, events, allowed_ids=None, now=None):
    visitor = valid_uuid(visitor_id)
    if not isinstance(events, list) or len(events) > 1000:
        raise ValueError("Pass a batch of up to 1000 events.")
    prepared = [validate_event(event, allowed_ids, now) for event in events]
    acknowledged = []
    with connection:
        for event in prepared:
            payload = json.dumps(event, ensure_ascii=False, sort_keys=True, allow_nan=False)
            inserted = connection.execute("INSERT INTO events VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
                                          (event["id"], visitor, event["at"], event["kind"], event["mode"], payload))
            if not inserted.rowcount:
                previous = connection.execute("SELECT visitor, payload FROM events WHERE id=?", (event["id"],)).fetchone()
                if previous["visitor"] != visitor or previous["payload"] != payload:
                    raise ValueError("Event ID was reused with different content or a different visitor.")
            if event["id"] not in acknowledged:
                acknowledged.append(event["id"])
    return {"acceptedEventIds": acknowledged}

def record_request(connection, module, version, latency_ms, status, outcome="", mode="local", at=None, request_id=None):
    if mode not in MODES or mode == "unspecified":
        raise ValueError("Measured requests need an explicit mode.")
    if status not in {"ok", "error"}:
        raise ValueError("Use ok or error for execution status.")
    for value in [module, version]:
        if not isinstance(value, str) or not value.strip() or len(value) > 160:
            raise ValueError("Module and model version must be non-empty strings.")
    if isinstance(latency_ms, bool) or not isinstance(latency_ms, (int, float)) or not math.isfinite(latency_ms) or latency_ms < 0:
        raise ValueError("Invalid measured latency.")
    identifier = valid_uuid(request_id) if request_id else str(uuid.uuid4())
    with connection:
        connection.execute("INSERT INTO requests VALUES (?,?,?,?,?,?,?,?)",
                           (identifier, utc_time(at).isoformat(), module, version, mode, latency_ms, status, str(outcome)[:160]))
    return identifier

def import_browser_events(connection, path, allowed_ids=None, visitor_id=None):
    payload = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    visitor = visitor_id or payload.get("visitorId")
    if not visitor:
        raise ValueError("This older export has no visitorId. Re-export from the frontend or pass a stable visitor UUID explicitly.")
    return ingest_events(connection, visitor, payload["events"], allowed_ids)

def record_artifact_search(connection, team, visitor_id, artifact_id, mode="local"):
    if not isinstance(artifact_id, str) or not artifact_id.strip():
        raise ValueError("Pass the resolved artifact ID, not raw search text.")
    identifier = canonical_id(artifact_id, team["mapping"])
    if identifier not in team["records"]:
        raise ValueError("Search result is not in the catalog.")
    event = {"id": str(uuid.uuid4()), "at": utc_time().isoformat(), "kind": "artifact_search",
             "artifactId": identifier, "mode": mode}
    acknowledgement = ingest_events(connection, visitor_id, [event], set(team["records"]))
    return {"event": event, **acknowledgement}

def transform_visitor_counts(features):
    import numpy as np
    values = np.array(features, dtype=float, copy=True)
    if values.ndim != 2 or values.shape[1] != len(SEGMENT_FEATURES) or not np.isfinite(values).all() or np.any(values < 0):
        raise ValueError("Invalid visitor feature matrix.")
    values[:, :-1] = np.log1p(values[:, :-1])
    return values

def squared_distances(values, centers):
    return ((values[:, None, :] - centers[None, :, :]) ** 2).sum(axis=2)

def predict_visitor_segments(model, features):
    import numpy as np
    if model.get("status") != "fitted" or model.get("features") != SEGMENT_FEATURES:
        raise ValueError("A compatible fitted visitor model is required.")
    values = transform_visitor_counts(features)
    values = (values - np.asarray(model["mean"])) / np.asarray(model["scale"])
    return squared_distances(values, np.asarray(model["centers"])).argmin(axis=1).tolist()

def run_measured(connection, module, version, function, *args, mode="local", **kwargs):
    start = time.perf_counter()
    try:
        result = function(*args, **kwargs)
    except Exception as error:
        record_request(connection, module, version, (time.perf_counter() - start) * 1000,
                       "error", type(error).__name__, mode)
        raise
    outcome = result.get("status", "") if isinstance(result, dict) else ""
    record_request(connection, module, version, (time.perf_counter() - start) * 1000, "ok", outcome, mode)
    return result

def analytics_window(days=7, end=None):
    if type(days) is not int or not 1 <= days <= 365:
        raise ValueError("Use a reporting window between 1 and 365 days.")
    finish = utc_time(end)
    return finish - timedelta(days=days), finish

def read_events(connection, mode="api", days=7, end=None):
    if mode not in MODES:
        raise ValueError("Unknown event mode.")
    start, finish = analytics_window(days, end)
    rows = connection.execute("SELECT visitor, payload FROM events WHERE mode=? AND at>=? AND at<? ORDER BY at, id",
                              (mode, start.isoformat(), finish.isoformat())).fetchall()
    return [{"visitor": row["visitor"], **json.loads(row["payload"])} for row in rows]

def visitor_features(events):
    groups = defaultdict(list)
    for event in events:
        groups[event["visitor"]].append(event)
    identifiers = sorted(groups)
    features = []
    for identifier in identifiers:
        rows = groups[identifier]
        kinds = Counter(row["kind"] for row in rows)
        languages = [row["language"] for row in rows if row.get("language")]
        features.append([kinds["artifact_view"], len({row["artifactId"] for row in rows if row.get("artifactId")}),
                         sum(row.get("value", 0) for row in rows if row["kind"] == "artifact_dwell"),
                         kinds["guide_question"], kinds["quiz_answer"], kinds["recommendation_click"], kinds["artifact_search"],
                         languages.count("ar") / len(languages) if languages else 0])
    return identifiers, features

def train_segment_centers(values, clusters, seed=42):
    import numpy as np
    rng = np.random.default_rng(seed)
    best = None
    for _ in range(10):
        centers = [values[rng.integers(len(values))]]
        nearest = ((values - centers[0]) ** 2).sum(axis=1)
        while len(centers) < clusters:
            chosen = rng.choice(len(values), p=nearest / nearest.sum())
            centers.append(values[chosen])
            nearest = np.minimum(nearest, ((values - values[chosen]) ** 2).sum(axis=1))
        centers = np.array(centers)
        for step in range(1, 101):
            distances = squared_distances(values, centers)
            labels = distances.argmin(axis=1)
            if len(np.unique(labels)) < clusters:
                break
            means = np.array([values[labels == k].mean(axis=0) for k in range(clusters)])
            converged = np.array_equal(centers, means)
            centers = means
            if converged:
                break
        distances = squared_distances(values, centers)
        labels = distances.argmin(axis=1)
        loss = float(distances.min(axis=1).sum())
        if len(np.unique(labels)) == clusters and (best is None or loss < best[0]):
            best = loss, centers, labels, step
    return best

def fit_visitor_segments(connection, mode="api", days=30, end=None, clusters=3, min_visitors=20, save_to=None):
    if type(clusters) is not int or not 2 <= clusters <= 8 or type(min_visitors) is not int or min_visitors < clusters * 3:
        raise ValueError("Use 2-8 clusters and at least three visitors per requested cluster.")
    period_end = utc_time(end).isoformat()
    events = read_events(connection, mode, days, period_end)
    identifiers, features = visitor_features(events)
    base = {"status": "insufficient_data", "segments": [], "visitors": len(identifiers), "mode": mode,
            "features": SEGMENT_FEATURES, "scope": "Exploratory behavior clusters, not visitor identities or preference accuracy."}
    if len(features) < min_visitors or len({tuple(row) for row in features}) < clusters:
        return base
    import numpy as np
    from sklearn.metrics import silhouette_score
    values = transform_visitor_counts(features)
    mean = values.mean(axis=0)
    scale = values.std(axis=0)
    scale[np.ptp(values, axis=0) == 0] = 1
    scaled = (values - mean) / scale
    trained = train_segment_centers(scaled, clusters)
    if trained is None:
        return base
    loss, centers, labels, iterations = trained
    counts = Counter(labels.tolist())
    sample = np.arange(len(labels))
    if len(sample) > 2000:
        rng = np.random.default_rng(42)
        representatives = [rng.choice(sample[labels == k]) for k in range(clusters)]
        rest = rng.choice(np.setdiff1d(sample, representatives), 2000 - clusters, replace=False)
        sample = np.concatenate((representatives, rest))
    result = {**base, "status": "fitted", "segments": [{"label": "Behavior group " + str(index + 1), "count": counts[index]} for index in range(clusters)],
              "training_silhouette": float(silhouette_score(scaled[sample], labels[sample])),
              "algorithm": "kmeans++", "inertia": loss,
              "centers": centers.tolist(), "mean": mean.tolist(), "scale": scale.tolist(),
              "iterations": iterations, "random_state": 42, "period_end": period_end, "days": days,
              "event_fingerprint": hashlib.sha256(json.dumps(events, sort_keys=True).encode()).hexdigest()}
    if save_to:
        target = Path(save_to)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
    return result

def topic_drift(connection, mode="api", days=7, end=None, minimum=50, threshold=0.15):
    start, finish = analytics_window(days, end)
    current = Counter(event.get("topic") for event in read_events(connection, mode, days, finish.isoformat()) if event.get("topic") in TOPICS)
    previous = Counter(event.get("topic") for event in read_events(connection, mode, days, start.isoformat()) if event.get("topic") in TOPICS)
    if min(sum(current.values()), sum(previous.values())) < minimum:
        return {"status": "insufficient_data", "distance": None, "alert": False}
    p = [current[topic] / sum(current.values()) for topic in TOPICS]
    q = [previous[topic] / sum(previous.values()) for topic in TOPICS]
    midpoint = [(a + b) / 2 for a, b in zip(p, q)]
    divergence = sum(0.5 * value * math.log2(value / middle) for distribution in [p, q] for value, middle in zip(distribution, midpoint) if value)
    distance = math.sqrt(max(0, divergence))
    return {"status": "measured", "distance": distance, "alert": distance > threshold,
            "threshold": threshold, "scope": "Topic-distribution change, not model accuracy drift."}

MODULE_QUALITY = {
    "vision": ("Offline held-out Top-1 / Gate precision", "59/100 · 90.6%"),
    "guide": ("Offline reviewed catalog Hit@1", "48/48 (regression)"),
    "recommendation": ("Offline 30-case tour alignment", "96.7%"),
    "quiz": ("Catalog fact verification", "100% source-linked"),
    "story": ("Narrative citation policy", "100% source-linked"),
    "catalog": ("Indexed canonical records", "11,157 objects"),
    "speech": ("Arabic intent benchmark", "26/26 · 81.5% colloquial"),
}

def dashboard_report(connection, mode="api", days=7, end=None):
    start, finish = analytics_window(days, end)
    if mode not in MODES:
        raise ValueError("Unknown event mode.")
    events = read_events(connection, mode, days, finish.isoformat())
    requests = connection.execute("SELECT * FROM requests WHERE mode=? AND at>=? AND at<? ORDER BY at",
                                  (mode, start.isoformat(), finish.isoformat())).fetchall()
    grouped = defaultdict(list)
    for row in requests:
        grouped[(row["module"], row["version"])].append(row)
    models = []
    alerts = []
    for (module, version), rows in sorted(grouped.items()):
        timings = sorted(float(row["latency_ms"]) for row in rows)
        latency = sum(timings) / len(timings)
        p50 = timings[len(timings) // 2]
        p95 = timings[min(len(timings) - 1, int(math.ceil(0.95 * len(timings))) - 1)]
        errors = sum(row["status"] == "error" for row in rows) / len(rows)
        outcomes = Counter(row["outcome"] for row in rows if row["outcome"])
        fallbacks = sum(outcomes[k] for k in ("unknown", "insufficient_evidence", "not_found", "empty"))
        fallback_rate = fallbacks / len(rows) if outcomes else 0.0
        entry = {
            "module": module,
            "version": version,
            "requests": len(rows),
            "latencyMs": round(latency, 3),
            "p50LatencyMs": round(p50, 3),
            "p95LatencyMs": round(p95, 3),
            "errorRate": errors,
            "fallbackRate": round(fallback_rate, 4),
            "outcomes": dict(outcomes),
        }
        if module in MODULE_QUALITY:
            entry["qualityLabel"], entry["qualityValue"] = MODULE_QUALITY[module]
        models.append(entry)
        if len(rows) >= 20 and (errors > 0.1 or latency > 5000):
            alerts.append({"module": module, "severity": "warning", "message": "Inspect measured latency or execution errors for version " + version})
        if len(rows) >= 20 and fallback_rate > 0.8:
            alerts.append({"module": module, "severity": "info", "message": "High abstention or fallback rate observed for version " + version})
    drift = topic_drift(connection, mode, days, finish.isoformat())
    if drift["alert"]:
        alerts.append({"module": "visitor_analytics", "severity": "info", "message": "Visitor topic distribution changed. This is not evidence of model accuracy loss."})
    segments = fit_visitor_segments(connection, mode, days, finish.isoformat())
    counts = Counter(event["kind"] for event in events)
    lang_counts = Counter(event["language"] for event in events if event.get("language") in {"ar", "en"})
    return {"period": start.isoformat() + " / " + finish.isoformat(), "sampleCount": len(events),
            "models": models, "segments": segments["segments"], "alerts": alerts, "mode": mode,
            "visitorCount": len({event["visitor"] for event in events}), "eventCounts": dict(counts),
            "languageCounts": dict(lang_counts),
            "measuredRequestCount": len(requests), "segmentationStatus": segments["status"], "topicDrift": drift,
            "metricSource": "Locally instrumented service calls only. Browser request events are not trusted model timings.",
            "quality": "No live accuracy is inferred from clicks, quiz scores or successful requests."}

def prune_analytics(connection, retention_days=90, now=None):
    if type(retention_days) is not int or retention_days < 1:
        raise ValueError("retention_days must be a positive integer.")
    cutoff = (utc_time(now) - timedelta(days=retention_days)).isoformat()
    with connection:
        events = connection.execute("DELETE FROM events WHERE at<?", (cutoff,)).rowcount
        requests = connection.execute("DELETE FROM requests WHERE at<?", (cutoff,)).rowcount
    return {"deleted_events": events, "deleted_requests": requests, "cutoff": cutoff}
