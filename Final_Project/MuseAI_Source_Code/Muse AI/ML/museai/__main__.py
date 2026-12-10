import argparse
import contextlib
import json
import sys
from pathlib import Path


def main():
    for stream in [sys.stdout, sys.stderr]:
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(prog="python -m museai")
    commands = parser.add_subparsers(dest="command", required=True)
    recognize = commands.add_parser("recognize")
    recognize.add_argument("image", type=Path)
    recognize.add_argument("--language", choices=["en", "ar"], default="en")
    recognize.add_argument("--output", type=Path)
    ask = commands.add_parser("ask")
    ask.add_argument("question")
    ask.add_argument("--artifact-id")
    ask.add_argument("--language", choices=["en", "ar"], default="en")
    ask.add_argument("--level", choices=["simple", "normal", "detailed"], default="normal")
    ask.add_argument("--history", type=Path)
    ask.add_argument("--cv-result", type=Path)
    story = commands.add_parser("story")
    story.add_argument("artifact_ids", nargs="+")
    story.add_argument("--language", choices=["en", "ar"], default="en")
    commands.add_parser("check")
    commands.add_parser("track")
    recommend = commands.add_parser("recommend")
    recommend.add_argument("--interests", default="")
    recommend.add_argument("--count", type=int, default=5)
    recommend.add_argument("--representation", choices=["content", "hybrid"], default="content")
    recommend.add_argument("--language", choices=["en", "ar"], default="en")
    tour = commands.add_parser("tour")
    tour.add_argument("--interests", nargs="*")
    tour.add_argument("--minutes", type=int, default=15)
    tour.add_argument("--language", choices=["en", "ar"], default="en")
    dashboard = commands.add_parser("dashboard")
    dashboard.add_argument("--mode", choices=["local", "api", "demo", "unspecified"], default="local")
    dashboard.add_argument("--days", type=int, default=7)
    train = commands.add_parser("train")
    train.add_argument("kind", choices=["gate", "identity", "rag", "arabic", "recommendations"])
    train.add_argument("--run", required=True)
    train.add_argument("--epochs", type=int)
    args = parser.parse_args()
    try:
        with contextlib.redirect_stdout(sys.stderr):
            if args.command == "recognize":
                from .cv import load_recognizer, predict_file
                from .language import localized_result
                prediction = predict_file(load_recognizer(), args.image)
                result = localized_result(prediction, args.language)
            elif args.command == "ask":
                from .rag import generate_answer, answer_cv_result
                history = json.loads(args.history.read_text(encoding="utf-8")) if args.history else None
                if args.cv_result:
                    if args.artifact_id:
                        raise ValueError("Use either --artifact-id or --cv-result.")
                    prediction = json.loads(args.cv_result.read_text(encoding="utf-8"))
                    result = answer_cv_result(args.question, prediction, args.language, args.level, history)
                else:
                    result = generate_answer(args.question, artifact_id=args.artifact_id, language=args.language,
                                             explanation_level=args.level, history=history)
            elif args.command == "story":
                from .common import load_team_data
                from .stories import create_story
                result = create_story(load_team_data(), args.artifact_ids, args.language)
            elif args.command == "track":
                from .tracking import record_training_releases
                from .paths import PROJECT_ROOT
                result = record_training_releases(PROJECT_ROOT)
            elif args.command == "recommend":
                from .common import load_team_data
                from .recommendations import build_recommender, recommend
                team = load_team_data()
                model = build_recommender(team, representation=args.representation)
                result = recommend(team, model, interests=args.interests, top_k=args.count, language=args.language)
            elif args.command == "tour":
                from .common import load_team_data
                from .recommendations import build_recommender, load_tour_catalog, plan_tour
                team = load_team_data()
                result = plan_tour(team, build_recommender(team), load_tour_catalog(team),
                                   interests=args.interests, minutes=args.minutes, language=args.language)
            elif args.command == "dashboard":
                from .paths import PROJECT_ROOT
                from .analytics import open_analytics, dashboard_report
                connection = open_analytics(PROJECT_ROOT / "Dashboard/results/analytics.sqlite")
                try:
                    result = dashboard_report(connection, mode=args.mode, days=args.days)
                finally:
                    connection.close()
            elif args.command == "train":
                if not args.run or Path(args.run).name != args.run or args.run in {".", ".."}:
                    raise ValueError("Use a new folder name without a path for --run.")
                defaults = {"gate": 200, "identity": 100, "rag": 40, "arabic": 100, "recommendations": 40}
                epochs = defaults[args.kind] if args.epochs is None else args.epochs
                if epochs < 1:
                    raise ValueError("epochs must be positive")
                from .paths import CV_ROOT, PROJECT_ROOT
                from .training import train_rejection_gate, train_identity_projector
                from .training import train_rag_ranker, train_arabic_intent, train_recommendation_encoder
                output_folder = PROJECT_ROOT / "training_runs" / args.kind / args.run
                if args.kind == "identity":
                    result = train_identity_projector(CV_ROOT, output_folder, epochs)
                elif args.kind == "gate":
                    result = train_rejection_gate(CV_ROOT / "dataset/rejection_expanded", output_folder, max_epochs=epochs)
                else:
                    trainers = {"rag": train_rag_ranker, "arabic": train_arabic_intent, "recommendations": train_recommendation_encoder}
                    result = trainers[args.kind](output_folder, epochs=epochs)
                result = {**result, "output_folder": str(output_folder), "deployment": "not_performed"}
            else:
                from .common import load_team_data
                from .paths import PROJECT_ROOT, rag_models_folder
                from .tracking import verify_model_registry
                team = load_team_data()
                folder = rag_models_folder()
                registry = verify_model_registry(PROJECT_ROOT)
                result = {"status": "ok", "project_root": str(PROJECT_ROOT), "catalog_objects": len(team["records"]),
                          "visual_identities": len(team["visual_ids"]), "rag_models_folder": str(folder),
                          "rag_models_present": (folder / "multilingual").is_dir() and (folder / "qwen3b" / "qwen2.5-3b-instruct-q4_k_m.gguf").is_file(),
                          "registry_verified": registry["verified"], "tracked_releases": registry["tracked_releases"],
                          "quality_target_met": False}
        output = json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False)
        if getattr(args, "output", None):
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(output + "\n", encoding="utf-8")
        print(output)
        return 0
    except (ValueError, OSError, RuntimeError) as error:
        print(json.dumps({"status": "error", "message": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
