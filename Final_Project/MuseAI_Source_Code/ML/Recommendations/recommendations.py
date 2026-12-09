from .common import keras_backend
from collections import Counter
from pathlib import Path
from collections import defaultdict
import hashlib
import json
import math
import re
from .language import localized_result, translate_text, validate_language
from .common import canonical_id, check_current_data, file_hash, read_json, record_sources, team_result

FIELD_WEIGHTS = {"name": 2.0, "category": 3.0, "period": 2.0,
                 "dynasty": 1.0, "material": 2.0, "description": 0.5}

SIGNAL_WEIGHTS = {"view": 0.3, "search": 0.5, "like": 1.0, "save": 1.5, "dislike": -1.0}

STOP_WORDS = set("a an the of and or in on to for from with by is was are were this that it its as at be".split())

def recommendation_tokens(value):
    words = []
    for word in re.findall(r"[a-z0-9]+", str(value).lower()):
        if len(word) > 1 and word not in STOP_WORDS:
            words.append(word)
    return words

def recommendation_category(record):
    value = record.get("category", "").strip().replace("_", "/").casefold()
    return {"amulets": "amulet", "scarabs": "scarab"}.get(value, value)

def normalize_vector(vector):
    length = math.sqrt(sum(value * value for value in vector.values()))
    result = {}
    if length:
        for term, value in vector.items():
            result[term] = value / length
    return result

def vector_similarity(left, right):
    if len(left) > len(right):
        left, right = right, left
    score = 0.0
    for term, value in left.items():
        score += value * right.get(term, 0.0)
    return score

import numpy as np

FEATURE_SIZE = 2048

def content_counts(records, identifiers):
    matrix = np.zeros((len(identifiers), FEATURE_SIZE), dtype=np.float32)
    for row, identifier in enumerate(identifiers):
        record = records[identifier]
        for field, weight in FIELD_WEIGHTS.items():
            value = recommendation_category(record) if field == "category" else record.get(field, "")
            for word, count in Counter(recommendation_tokens(value)).items():
                token = (field + ":" + word).encode("utf-8")
                column = int.from_bytes(hashlib.sha256(token).digest()[:4], "little") % FEATURE_SIZE
                matrix[row, column] += weight * (1 + math.log(count))
    return matrix

def normalize_rows(matrix):
    lengths = np.linalg.norm(matrix, axis=1, keepdims=True)
    return matrix / np.maximum(lengths, 1e-8)

def content_features(counts, idf):
    return normalize_rows(counts * idf).astype(np.float32)

def training_groups(records, identifiers):
    groups = []
    for identifier in identifiers:
        title = " ".join(recommendation_tokens(records[identifier]["name"]))
        groups.append(title or identifier)
    return groups

def content_splits(groups):
    splits = []
    for group in groups:
        number = int.from_bytes(hashlib.sha256(("museum-content-v1:" + group).encode()).digest()[:4], "little") % 100
        splits.append("train" if number < 70 else "validation" if number < 85 else "test")
    return np.array(splits)

def encoder_input_hash(identifiers, groups, counts):
    digest = hashlib.sha256(json.dumps([identifiers, groups], ensure_ascii=False).encode("utf-8"))
    digest.update(np.ascontiguousarray(counts, dtype="<f4"))
    return digest.hexdigest()

def load_content_encoder(team):
    import os
    os.environ["KERAS_BACKEND"] = "torch"
    import keras
    folder = team["code_folder"] / "model/recommendation_encoder"
    manifest = read_json(folder / "manifest.json")
    if manifest.get("schema") != "content_autoencoder_v1":
        raise ValueError("Unsupported recommendation model version.")
    for name, expected in manifest["model_hashes"].items():
        if file_hash(folder / name) != expected:
            raise ValueError("Recommendation model files do not match: " + name)
    identifiers = sorted(team["records"])
    if identifiers != manifest["ids"]:
        raise ValueError("The recommendation model uses different catalog IDs.")
    counts = content_counts(team["records"], identifiers)
    if "encoder_input_hash" in manifest:
        current = encoder_input_hash(identifiers, training_groups(team["records"], identifiers), counts)
        matches = current == manifest["encoder_input_hash"]
    else:
        matches = manifest["source_fingerprint"] == team["fingerprint"]
    if not matches:
        raise ValueError("The recommendation model needs retraining for the current data.")
    idf = np.load(folder / "idf.npy", allow_pickle=False)
    model = keras.models.load_model(folder / "best.keras", compile=False, safe_mode=True)
    encoder = keras.Model(model.input, model.get_layer("embedding").output)
    features = content_features(counts, idf)
    vectors = normalize_rows(encoder.predict(features, batch_size=256, verbose=0))
    return {"encoder": encoder, "idf": idf, "ids": identifiers,
            "positions": {identifier: index for index, identifier in enumerate(identifiers)},
            "vectors": vectors}

def neural_interest_scores(team, neural, signals, interests):
    profile = np.zeros(64, dtype=np.float32)
    positive_signal = False
    for signal in signals:
        if not isinstance(signal, dict) or not isinstance(signal.get("artifact_id"), str) or not signal["artifact_id"].strip():
            continue
        identifier = canonical_id(signal["artifact_id"], team["mapping"])
        action = signal.get("action", "like")
        if identifier in neural["positions"] and isinstance(action, str) and action in SIGNAL_WEIGHTS:
            profile += SIGNAL_WEIGHTS[action] * neural["vectors"][neural["positions"][identifier]]
            positive_signal = positive_signal or SIGNAL_WEIGHTS[action] > 0
    if recommendation_tokens(interests):
        record = {field: interests for field in FIELD_WEIGHTS}
        features = content_features(content_counts({"interest": record}, ["interest"]), neural["idf"])
        profile += normalize_rows(neural["encoder"].predict(features, verbose=0))[0]
        positive_signal = True
    if not positive_signal or np.linalg.norm(profile) < 1e-8:
        return None
    profile /= np.linalg.norm(profile)
    return dict(zip(neural["ids"], (neural["vectors"] @ profile).tolist()))

def build_recommender(team, representation="content", neural_weight=0.25):

    if representation not in {"content", "hybrid"}:
        raise ValueError("representation must be content or hybrid.")
    if isinstance(neural_weight, bool) or not isinstance(neural_weight, (int, float)) or not 0 <= neural_weight <= 1:
        raise ValueError("neural_weight must be between 0 and 1.")
    check_current_data(team)
    terms = {}
    frequency = Counter()
    for identifier, record in team["records"].items():
        counts = Counter()
        for field, weight in FIELD_WEIGHTS.items():
            value = recommendation_category(record) if field == "category" else record.get(field, "")
            for word, count in Counter(recommendation_tokens(value)).items():
                counts[field + ":" + word] += weight * (1 + math.log(count))
        terms[identifier] = counts
        frequency.update(counts.keys())
    idf = {}
    for term, count in frequency.items():
        idf[term] = math.log((1 + len(terms)) / (1 + count)) + 1
    vectors = {}
    for identifier, counts in terms.items():
        weighted = {}
        for term, count in counts.items():
            weighted[term] = count * idf[term]
        vectors[identifier] = normalize_vector(weighted)
    model = {"source_fingerprint": team["fingerprint"], "idf": idf, "vectors": vectors,
             "representation": representation, "neural_weight": neural_weight}
    if representation == "hybrid":
        model["neural"] = load_content_encoder(team)
    return model

def build_interest_profile(team, model, signals, interests):
    profile = defaultdict(float)
    seen = set()
    ignored = []
    for signal in signals:
        if not isinstance(signal, dict) or not isinstance(signal.get("artifact_id"), str) or not signal["artifact_id"].strip():
            ignored.append(signal)
            continue
        identifier = canonical_id(signal["artifact_id"], team["mapping"])
        action = signal.get("action", "like")
        if identifier not in model["vectors"] or not isinstance(action, str) or action not in SIGNAL_WEIGHTS:
            ignored.append(signal)
            continue
        if action != "search":
            seen.add(identifier)
        for term, value in model["vectors"][identifier].items():
            profile[term] += SIGNAL_WEIGHTS[action] * value
    for word in recommendation_tokens(interests):
        for field, weight in FIELD_WEIGHTS.items():
            term = field + ":" + word
            if term in model["idf"]:
                profile[term] += weight * model["idf"][term]
    return normalize_vector(profile), seen, ignored

def select_diverse_objects(model, scores, top_k, diversity):

    remaining = sorted(scores, key=lambda key: (-scores[key], key))[:max(200, top_k)]
    selected = []
    while remaining and len(selected) < top_k:
        best_key = None
        best_rank = None
        for identifier in remaining:
            similarity = 0.0
            for other in selected:
                similarity = max(similarity, vector_similarity(model["vectors"][identifier], model["vectors"][other]))
            rank = (scores[identifier] - diversity * similarity, scores[identifier])
            if best_rank is None or rank > best_rank or (rank == best_rank and identifier < best_key):
                best_rank, best_key = rank, identifier
        selected.append(best_key)
        remaining.remove(best_key)
    return selected

def browse_categories(team, candidates, top_k):
    groups = defaultdict(list)
    for identifier in sorted(candidates):
        groups[recommendation_category(team["records"][identifier])].append(identifier)
    selected = []
    depth = 0
    while len(selected) < min(top_k, len(candidates)):
        for label in sorted(groups):
            if depth < len(groups[label]):
                selected.append(groups[label][depth])
                if len(selected) == min(top_k, len(candidates)):
                    break
        depth += 1
    return selected

def recommend(team, model, signals=None, interests="", top_k=5, visual_only=False, diversity=0.15, candidate_ids=None, language="en"):
    validate_language(language)
    check_current_data(team)
    if isinstance(top_k, bool) or not isinstance(top_k, int) or not 1 <= top_k <= 20:
        raise ValueError("top_k must be an integer from 1 to 20.")
    if not isinstance(interests, str) or not isinstance(diversity, (int, float)) or not 0 <= diversity <= 1:
        raise ValueError("Use text interests and a diversity value between 0 and 1.")
    if signals is not None and not isinstance(signals, (list, tuple)):
        raise ValueError("signals must be a list of artifact_id/action dictionaries.")
    if model["source_fingerprint"] != team["fingerprint"]:
        raise ValueError("Rebuild the recommender after changing the dataset.")
    if re.search(r"[\u0600-\u06ff]", interests):
        interests = translate_text(interests, "en", "ar")
    profile, seen, ignored = build_interest_profile(team, model, signals or [], interests)
    candidates = None
    if candidate_ids is not None:
        if not isinstance(candidate_ids, (list, tuple, set)) or any(not isinstance(item, str) for item in candidate_ids):
            raise ValueError("candidate_ids must contain artifact IDs.")
        candidates = {canonical_id(item, team["mapping"]) for item in candidate_ids}
        if not candidates.issubset(team["records"]):
            raise ValueError("Candidate IDs must exist in the catalog.")
    scores = {}
    for identifier, record in team["records"].items():
        if identifier not in seen and (candidates is None or identifier in candidates) and (not visual_only or record["has_visual_reference"]):
            scores[identifier] = vector_similarity(profile, model["vectors"][identifier])
    positive_scores = {key: score for key, score in scores.items() if score > 0}
    neural_scores = None
    if model.get("representation") == "hybrid" and positive_scores:
        neural_scores = neural_interest_scores(team, model["neural"], signals or [], interests)
        if neural_scores is not None:
            weight = model["neural_weight"]
            for identifier in positive_scores:
                scores[identifier] = (1 - weight) * scores[identifier] + weight * neural_scores[identifier]
            positive_scores = {key: scores[key] for key in positive_scores if scores[key] > 0}
    if positive_scores:
        mode = "personalized"
        selected = select_diverse_objects(model, positive_scores, top_k, diversity)
    else:
        mode = "cold_start"
        selected = browse_categories(team, [key for key, score in scores.items() if score >= -1e-12], top_k)
    results = []
    for identifier in selected:
        record = team["records"][identifier]
        reason = "Catalog browsing suggestion; no popularity is assumed."
        if mode == "personalized":
            overlap = []
            for term, value in model["vectors"][identifier].items():
                if profile.get(term, 0) > 0:
                    overlap.append((profile[term] * value, term))
            words = []
            for _, term in sorted(overlap, reverse=True):
                word = term.split(":", 1)[1]
                if word not in words:
                    words.append(word)
            reason = "Matches profile terms: " + ", ".join(words[:3]) + "."
        results.append({"artifact_id": identifier, "title": record["name"],
                        "score": round(scores[identifier], 6), "reason": reason,
                        "sources": record_sources(record)})
    result = team_result(team, "recommendations", "ok" if results else "empty", results=results,
                         mode=mode, ignored_signals=ignored,
                         ranking_method="content_and_learned_encoder" if neural_scores is not None else "content",
                         score_meaning="Content ranking score, not probability or popularity.")
    return localized_result(result, language) if language == "ar" else result

TOUR_INTERESTS = {
    "daily-life": "family scribe official daily life farming granary household",
    "royalty": "king queen royal pharaoh ruler crown throne",
    "beliefs": "god temple osiris funerary tomb offering priest afterlife",
    "craft": "paint wood bronze limestone quartzite granite carving jewelry"
}

TOUR_MINUTES = {"simple": 3, "normal": 4, "detailed": 6}

def refresh_tour_catalog(team, frontend_folder, output_path=None):
    folder = Path(frontend_folder) / "src/data"
    names = ["artifacts.json", "scanned-artifacts.json", "model-selection.json"]
    data = {name: read_json(folder / name) for name in names}
    included = set(data["model-selection.json"]["includedIds"])
    included.update(row["id"] for row in data["scanned-artifacts.json"])
    objects = []
    seen = set()
    for row in data["scanned-artifacts.json"] + data["artifacts.json"]:
        identifier = row["id"]
        if identifier not in included or identifier in seen:
            continue
        canonical = canonical_id(identifier, team["mapping"])
        if canonical not in team["records"]:
            raise ValueError("Displayed object has no RAG mapping: " + identifier)
        objects.append({"artifactId": identifier, "canonicalId": canonical})
        seen.add(identifier)
    catalog = {"schema": "tour_exhibition_v1", "objects": objects,
               "sourceHashes": {name: file_hash(folder / name) for name in names}}
    target = Path(output_path or team["code_folder"] / "resources/exhibition.json")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8")
    return catalog

def load_tour_catalog(team, path=None):
    catalog = read_json(path or team["code_folder"] / "resources/exhibition.json")
    if catalog.get("schema") != "tour_exhibition_v1":
        raise ValueError("Unsupported exhibition snapshot.")
    active = {}
    frontend_ids = set()
    for row in catalog["objects"]:
        identifier = row["artifactId"]
        canonical = canonical_id(identifier, team["mapping"])
        if identifier in frontend_ids or canonical != row["canonicalId"] or canonical not in team["records"]:
            raise ValueError("Refresh the exhibition snapshot after changing the data or mapping.")
        active.setdefault(canonical, identifier)
        frontend_ids.add(identifier)
    return active

def search_activity_signals(team, events, visitor_id):
    if not isinstance(visitor_id, str) or not visitor_id.strip():
        raise ValueError("A visitor ID is required.")
    actions = {"artifact_view": "view", "artifact_search": "search"}
    signals = []
    seen = set()
    for event in events:
        if event.get("visitor") != visitor_id or event.get("kind") not in actions:
            continue
        identifier = event.get("artifactId")
        if not isinstance(identifier, str) or not identifier.strip():
            continue
        canonical = canonical_id(identifier, team["mapping"])
        action = actions[event["kind"]]
        key = (canonical, action)
        if canonical in team["records"] and key not in seen:
            signals.append({"artifact_id": canonical, "action": action})
            seen.add(key)
    return signals

def plan_tour(team, model, exhibition, interests=None, minutes=15, level="normal", viewed_ids=None, searched_ids=None, language="en"):
    if type(minutes) is not int or minutes not in {10, 15, 30, 45}:
        raise ValueError("Choose 10, 15, 30 or 45 minutes.")
    if level not in TOUR_MINUTES or language not in {"ar", "en"}:
        raise ValueError("Choose a supported level and language.")
    interests = [] if interests is None else interests
    if not isinstance(interests, list) or any(not isinstance(item, str) or item not in TOUR_INTERESTS for item in interests):
        raise ValueError("Use daily-life, royalty, beliefs or craft interests.")
    signals = []
    ignored = []
    for action, identifiers in [("view", viewed_ids), ("search", searched_ids)]:
        identifiers = [] if identifiers is None else identifiers
        if not isinstance(identifiers, list) or len(identifiers) > 1000 or any(not isinstance(item, str) or not item.strip() for item in identifiers):
            raise ValueError("History must be a list of up to 1000 artifact IDs.")
        seen = set()
        for identifier in identifiers:
            canonical = canonical_id(identifier, team["mapping"])
            if canonical not in team["records"]:
                ignored.append({"artifactId": identifier, "action": action, "reason": "not_in_catalog"})
            elif canonical not in seen:
                signals.append({"artifact_id": canonical, "action": action})
                seen.add(canonical)
    for canonical, identifier in exhibition.items():
        if canonical not in team["records"] or canonical_id(identifier, team["mapping"]) != canonical:
            raise ValueError("Exhibition mapping is stale.")
    per_stop = TOUR_MINUTES[level]
    count = min(20, minutes // per_stop)
    query = " ".join(TOUR_INTERESTS[item] for item in dict.fromkeys(interests))
    ranked = recommend(team, model, signals=signals, interests=query, top_k=count, candidate_ids=list(exhibition))
    explanations = {
        "en": {"personalized": "An unexplored exhibit ranked using your interests and activity.",
               "cold_start": "An unexplored exhibit selected for a varied catalog visit."},
        "ar": {"personalized": "قطعة معروضة لم تستكشفها بعد، مرتبة حسب اهتماماتك ونشاطك.",
               "cold_start": "قطعة معروضة لم تستكشفها بعد، مختارة لتنويع جولتك."}
    }
    stops = [{"artifactId": exhibition[item["artifact_id"]], "estimatedMinutes": per_stop,
              "reason": explanations[language][ranked["mode"]]} for item in ranked["results"]]
    total = sum(stop["estimatedMinutes"] for stop in stops)
    return {"status": "ok" if len(stops) == count else "partial" if stops else "empty", "stops": stops,
            "totalMinutes": total, "remainingMinutes": minutes - total, "requestedMinutes": minutes,
            "language": language, "modelVersion": "content-tour-1", "rankingMethod": ranked["ranking_method"],
            "ignoredHistory": ignored, "activitySignals": signals,
            "timeEstimate": "Each stop includes an estimated one-minute transition. These are planning estimates, not measured walking or reading times.",
            "scope": "Catalog searches influence preferences even for unexhibited objects. Tour stops must be in the supplied active exhibition snapshot. Search alone is not a visit."}

def plan_tour_from_activity(team, model, exhibition, events, visitor_id, interests=None, minutes=15, level="normal", language="en"):
    signals = search_activity_signals(team, events, visitor_id)
    viewed_ids = [signal["artifact_id"] for signal in signals if signal["action"] == "view"]
    searched_ids = [signal["artifact_id"] for signal in signals if signal["action"] == "search"]
    return plan_tour(team, model, exhibition, interests, minutes, level, viewed_ids, searched_ids, language)


def build_content_model():
    keras = keras_backend()
    inputs = keras.Input(shape=(FEATURE_SIZE,), name="content")
    hidden = keras.layers.Dropout(0.2, name="mask_features")(inputs)
    hidden = keras.layers.Dense(128, activation="relu", name="compress")(hidden)
    embedding = keras.layers.Dense(64, activation="relu", name="embedding")(hidden)
    hidden = keras.layers.Dense(128, activation="relu", name="expand")(embedding)
    outputs = keras.layers.Dense(FEATURE_SIZE, name="reconstruct")(hidden)
    model = keras.Model(inputs, outputs, name="content_autoencoder")
    model.compile(optimizer=keras.optimizers.Adam(learning_rate=0.001),
                  loss=keras.losses.CosineSimilarity())
    return model


def train_content_model(features, splits, folder, epochs=40):
    keras = keras_backend()
    folder = Path(folder)
    if folder.exists():
        raise FileExistsError("Choose a new output folder.")
    if type(epochs) is not int or epochs < 1:
        raise ValueError("epochs must be a positive integer")
    folder.mkdir(parents=True)
    model = build_content_model()
    model.summary()
    history = model.fit(features[splits == "train"], features[splits == "train"],
                        validation_data=(features[splits == "validation"], features[splits == "validation"]),
                        epochs=epochs, batch_size=256, verbose=2,
                        callbacks=[keras.callbacks.ModelCheckpoint(str(folder / "best.keras"), save_best_only=True),
                                   keras.callbacks.EarlyStopping(patience=6, restore_best_weights=True)])
    history = {key: [float(value) for value in values] for key, values in history.history.items()}
    (folder / "history.json").write_text(json.dumps(history, indent=2), encoding="utf-8")
    return keras.models.load_model(folder / "best.keras", compile=False, safe_mode=True), history


def evaluate_content_model(model, features, splits):
    keras = keras_backend()
    test = features[splits == "test"]
    train = features[splits == "train"]
    prediction = normalize_rows(model.predict(test, batch_size=256, verbose=0))
    mean = normalize_rows(train.mean(axis=0, keepdims=True))
    rng = np.random.default_rng(812)
    masked = test * (rng.random(test.shape) >= 0.2)
    restored = normalize_rows(model.predict(masked, batch_size=256, verbose=0))
    encoder = keras.Model(model.input, model.get_layer("embedding").output)
    train_vectors = normalize_rows(encoder.predict(train, batch_size=256, verbose=0))
    test_vectors = normalize_rows(encoder.predict(test, batch_size=256, verbose=0))
    overlaps = []
    for start in range(0, len(test), 128):
        original = test[start:start + 128] @ train.T
        learned = test_vectors[start:start + 128] @ train_vectors.T
        original_top = np.argsort(-original, axis=1, kind="stable")[:, :5]
        learned_top = np.argsort(-learned, axis=1, kind="stable")[:, :5]
        for left, right in zip(original_top, learned_top):
            overlaps.append(len(set(left) & set(right)) / 5)
    return {
        "test_items": len(test),
        "reconstruction_cosine": float(np.sum(test * prediction, axis=1).mean()),
        "mean_vector_cosine": float((test @ mean.T).mean()),
        "masked_input_cosine": float(np.sum(test * normalize_rows(masked), axis=1).mean()),
        "masked_reconstruction_cosine": float(np.sum(test * restored, axis=1).mean()),
        "top5_content_neighbor_overlap": float(np.mean(overlaps)),
        "evaluation_scope": "Held-out catalog reconstruction and content neighbor preservation, not user preference accuracy.",
        "promotion": "Opt-in only until real recommendation judgments or visitor interactions are evaluated."
    }


def train_recommendation_encoder(output_folder, epochs=40):
    import torch
    from time import monotonic
    from .common import load_team_data, file_hash
    started = monotonic()
    team = load_team_data()
    identifiers = sorted(team["records"])
    groups = training_groups(team["records"], identifiers)
    splits = content_splits(groups)
    counts = content_counts(team["records"], identifiers)
    train_counts = counts[splits == "train"]
    idf = (np.log((1 + len(train_counts)) / (1 + (train_counts > 0).sum(axis=0))) + 1).astype(np.float32)
    features = content_features(counts, idf)
    keras = keras_backend()
    keras.utils.set_random_seed(42)
    torch.set_num_threads(2)
    folder = Path(output_folder)
    model, history = train_content_model(features, splits, folder, epochs)
    metrics = evaluate_content_model(model, features, splits)
    metrics.update(epochs=len(history["loss"]), best_epoch=int(np.argmin(history["val_loss"])) + 1,
                   seconds=round(monotonic() - started, 2), model_sha256=file_hash(folder / "best.keras"))
    (folder / "metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    np.save(folder / "idf.npy", idf)
    manifest = {"source_fingerprint": team["fingerprint"], "schema": "content_autoencoder_v1", "seed": 42,
                "encoder_input_hash": encoder_input_hash(identifiers, groups, counts),
                "feature_size": FEATURE_SIZE, "trained_from_scratch": True, "architecture": [2048, 128, 64, 128, 2048],
                "split_by": "normalized title groups", "ids": identifiers, "splits": splits.tolist(), "groups": groups,
                "default_mode": "content", "neural_mode": "opt_in", "deployment": "not_performed",
                "model_hashes": {name: file_hash(folder / name) for name in ["best.keras", "idf.npy"]}}
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest
