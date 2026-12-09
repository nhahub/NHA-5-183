import hashlib
import json
import math
from pathlib import Path
from .common import file_hash as tracking_hash
def training_releases(root):
    root = Path(root)
    definitions = [
        ("cv_open_set_gate", "CV/model/gate_arc", "best.pt", "test_metrics.json", "CV/cv.py",
         "52 known and 52 simulated-unknown test photos, precision-guarded threshold 0.63. Test split not used for selection. Simulated unknowns are not real out-of-collection photos; not overall CV accuracy."),
        ("cv_metric_head", "CV/model/metric_arc", "best.pt", "test_metrics.json", "CV/cv.py",
         "Catalog missing-view holdout: 59/100 top-1 and 73/100 top-5 against a 44/100 frozen-backbone baseline. Trained metric head on DINOv2 features. Test split not used for selection."),
        ("cv_category", "CV/model/category_fusion", "fusion_best.pt", "test_metrics.json", "CV/cv.py",
         "Four-category classification (ArtifactResNet + CategoryFusionNet) on saved test images; not artifact identity accuracy or unknown rejection. Weaker on a 52-image external check (71.2% accuracy)."),
        ("rag_ranker", "RAG/model/retrieval_ranker", "best.keras", "test_metrics.json", "RAG/rag.py",
         "Post-review regression on the same authored questions; not a new unseen test or general answer correctness."),
        ("recommendation_encoder", "Recommendations/model/recommendation_encoder", "best.keras", "metrics.json", "Recommendations/recommendations.py",
         "Catalog reconstruction, not visitor preference accuracy. Experimental encoder remains opt-in."),
        ("arabic_intent", "Language/intent_arc", "best.pt", "test_metrics.json", "Language/language.py",
         "26 authored test questions (26/26) plus 130 colloquial 9-intent test questions (81.5%, 0 wrong direct routes); not real visitor logs.")
    ]
    releases = []
    for name, folder_name, checkpoint, metrics_name, source_file, scope in definitions:
        folder = root / folder_name
        metrics = json.loads((folder / metrics_name).read_text(encoding="utf-8"))
        if name == "cv_open_set_gate":
            measured = metrics["precision_guarded"]["test"]
            values = {"known_correct_acceptance": measured["known_acceptance"], "simulated_unknown_rejection": measured["unknown_rejection"],
                      "accepted_precision": measured["accepted_precision"], "known_images": measured["known_images"],
                      "known_correctly_accepted": measured["known_correctly_accepted"],
                      "unknown_correctly_rejected": measured["unknown_correctly_rejected"],
                      "known_wrongly_accepted": measured["known_wrongly_accepted"]}
        elif name == "cv_metric_head":
            measured = metrics["test_metrics"]["selected"]
            baseline = metrics["test_metrics"]["baseline"]
            values = {"catalog_top1_accuracy": measured["top1_accuracy"], "catalog_top1_correct": measured["top1_correct"],
                      "catalog_top5_correct": measured["top5_correct"], "catalog_test_images": measured["known_images"],
                      "baseline_top1_accuracy": baseline["top1_accuracy"], "baseline_top1_correct": baseline["top1_correct"]}
        elif name == "cv_category":
            measured = metrics["category_fusion_test"]
            values = {"test_accuracy": measured["accuracy"], "test_macro_f1": measured["macro_f1"],
                      "test_balanced_accuracy": measured["balanced_accuracy"],
                      "test_images": sum(item["support"] for item in measured["per_class"]),
                      "external_accuracy": metrics["external_37_test"]["category_fusion"]["accuracy"]}
        elif name == "rag_ranker":
            measured = metrics["methods"]["constraints_learned"]
            values = {"reviewed_regression_hit_at_1": measured["hit_at_1"], "catalog_queries": measured["queries"],
                      "false_matches_on_empty_queries": measured["false_matches_on_empty_queries"]}
        elif name == "arabic_intent":
            orig_m = metrics["orig_26_test"]
            col_m = metrics["expanded_colloquial_test"]
            values = {"test_examples": orig_m["test_examples"], "correct": orig_m["correct"],
                      "accuracy": orig_m["accuracy"], "direct_routes": orig_m["direct_routes"],
                      "wrong_direct_routes": orig_m["wrong_direct_routes"],
                      "colloquial_test_examples": col_m["test_examples"],
                      "colloquial_accuracy": col_m["accuracy"],
                      "colloquial_macro_f1": col_m["macro_f1"],
                      "best_epoch": metrics["best_epoch"]}
        else:
            values = {key: value for key, value in metrics.items() if isinstance(value, (int, float)) and not isinstance(value, bool)}
        checkpoint_path = folder / checkpoint
        model_hash = tracking_hash(checkpoint_path)
        if metrics.get("model_sha256") and metrics["model_sha256"] != model_hash:
            raise ValueError("Saved metrics do not match the checkpoint: " + name)
        files = [checkpoint_path, folder / metrics_name, folder / "history.json", root / source_file]
        files.extend(folder / filename for filename in ["settings.json", "manifest.json", "selection.json", "release.json", "protocol.json", "test_protocol.json", "verification.json"] if (folder / filename).is_file())
        if name == "cv_category":
            files.extend([folder / "artifact_resnet_best.pt"])
        files = list(dict.fromkeys(files))
        hashes = {str(path.relative_to(root)).replace("\\", "/"): tracking_hash(path) for path in files}
        data_hashes = {name: tracking_hash(root / name) for name in ["RAG/Dataset.csv", "CV/dataset/id_mapping.json"]}
        fingerprint = hashlib.sha256(json.dumps({"files": hashes, "current_data": data_hashes}, sort_keys=True).encode()).hexdigest()
        releases.append({"name": name, "folder": folder, "checkpoint": checkpoint_path, "files": files,
                         "file_hashes": hashes, "current_data_hashes": data_hashes, "metrics": values, "scope": scope,
                         "fingerprint": fingerprint, "checkpoint_sha256": model_hash})
    return releases

def history_rows(path):
    history = json.loads(Path(path).read_text(encoding="utf-8"))
    if isinstance(history, list):
        return history
    if history and all(isinstance(rows, list) and (not rows or isinstance(rows[0], dict)) for rows in history.values()):
        combined = {}
        for model_name, rows in history.items():
            for index, row in enumerate(rows):
                epoch = int(row.get("epoch", index + 1))
                output = combined.setdefault(epoch, {"epoch": epoch})
                output.update({model_name + "_" + key: value for key, value in row.items() if key != "epoch"})
        return [combined[epoch] for epoch in sorted(combined)]
    keys = [key for key, values in history.items() if isinstance(values, list)]
    length = max((len(history[key]) for key in keys), default=0)
    return [{"epoch": index + 1, **{key: history[key][index] for key in keys if index < len(history[key])}} for index in range(length)]

def record_training_releases(root, tracking_folder=None):
    import sqlalchemy.pool
    if not hasattr(sqlalchemy.pool, "FallbackAsyncAdaptedQueuePool"):
        sqlalchemy.pool.FallbackAsyncAdaptedQueuePool = sqlalchemy.pool.AsyncAdaptedQueuePool
    import mlflow
    from mlflow.tracking import MlflowClient
    root = Path(root).resolve()
    folder = Path(tracking_folder or root / "MLOps/results").resolve()
    folder.mkdir(parents=True, exist_ok=True)
    uri = "sqlite:///" + (folder / "tracking.db").as_posix()
    mlflow.set_tracking_uri(uri)
    client = MlflowClient(tracking_uri=uri)
    registered = []
    for release in training_releases(root):
        experiment_name = "MuseAI-" + release["name"]
        experiment = client.get_experiment_by_name(experiment_name)
        experiment_id = experiment.experiment_id if experiment else client.create_experiment(
            experiment_name, artifact_location=(folder / "artifacts" / release["name"]).as_uri())
        existing = client.search_runs([experiment_id], filter_string="tags.snapshot_sha256 = '" + release["fingerprint"] + "' AND attributes.status = 'FINISHED'", max_results=1)
        reused = bool(existing)
        if reused:
            run_id = existing[0].info.run_id
        else:
            with mlflow.start_run(experiment_id=experiment_id, run_name=release["name"] + "-saved-training") as run:
                run_id = run.info.run_id
                mlflow.set_tags({"snapshot_sha256": release["fingerprint"], "record_kind": "imported_existing_training",
                                 "evaluation_scope": release["scope"], "training_performed_in_this_run": "false",
                                 "code_snapshot": "current_python_source_not_verified_original_training_code",
                                 "deployment_status": "not_deployed_by_this_run"})
                mlflow.log_params({"checkpoint_sha256": release["checkpoint_sha256"], "component": release["name"],
                                   "current_catalog_sha256": release["current_data_hashes"]["RAG/Dataset.csv"]})
                mlflow.log_metrics(release["metrics"])
                for index, row in enumerate(history_rows(release["folder"] / "history.json")):
                    step = int(row.get("epoch", index + 1))
                    values = {"history_" + key: float(value) for key, value in row.items()
                              if key != "epoch" and isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)}
                    if values:
                        mlflow.log_metrics(values, step=step)
                for path in release["files"]:
                    mlflow.log_artifact(str(path), artifact_path="saved_release")
                mlflow.log_dict({"files": release["file_hashes"], "current_data": release["current_data_hashes"],
                                 "scope": release["scope"], "training_data_note": "Current data fingerprint recorded for traceability; consult saved training manifests for original split provenance."}, "provenance.json")
        registered.append({"component": release["name"], "run_id": run_id, "reused": reused,
                           "checkpoint_sha256": release["checkpoint_sha256"], "metrics": release["metrics"], "scope": release["scope"]})
    report = {"tracking_uri": uri, "runs": registered, "scope": "Imported saved experiments with metrics, histories and raw checkpoints. Not model serving, automatic retraining or Azure deployment."}
    (folder / "recorded_runs.json").write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
    return report

def verify_model_registry(root):
    root = Path(root).resolve()
    releases = training_releases(root)
    cv_config = json.loads((root / "CV/model/config.json").read_text(encoding="utf-8"))
    for rel_path, expected in cv_config["checksums"].items():
        actual = tracking_hash(root / "CV" / rel_path)
        if actual != expected:
            raise ValueError("CV checksum mismatch: " + rel_path)
    rag_release = json.loads((root / "RAG/model/retrieval_ranker/release.json").read_text(encoding="utf-8"))
    for rel_path, expected in rag_release.get("runtime_source_hashes", {}).items():
        actual = tracking_hash(root / "RAG" / rel_path)
        if actual != expected:
            raise ValueError("RAG source hash mismatch: " + rel_path)
    if rag_release.get("checkpoint_sha256") and tracking_hash(root / "RAG/model/retrieval_ranker/best.keras") != rag_release["checkpoint_sha256"]:
        raise ValueError("RAG ranker checkpoint mismatch.")
    lang_manifest = json.loads((root / "Language/manifest.json").read_text(encoding="utf-8"))
    for rel_path, expected in lang_manifest.get("files", {}).items():
        actual = tracking_hash(root / "Language" / rel_path)
        if actual != expected:
            raise ValueError("Language manifest hash mismatch: " + rel_path)
    return {
        "verified": True,
        "tracked_releases": len(releases),
        "cv_checksums_verified": len(cv_config["checksums"]),
        "language_files_verified": len(lang_manifest.get("files", {})),
        "components": [item["name"] for item in releases],
    }
