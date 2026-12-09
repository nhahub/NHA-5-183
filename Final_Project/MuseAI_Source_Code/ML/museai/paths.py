import os
from pathlib import Path

PROJECT_ROOT = Path(os.environ.get("MUSEAI_ROOT", Path(__file__).resolve().parents[1])).resolve()
CV_ROOT = PROJECT_ROOT / "CV"
RAG_ROOT = PROJECT_ROOT / "RAG"
TEAM_ROOT = PROJECT_ROOT / "Recommendations"

def rag_models_folder():
    if "MUSEAI_RAG_MODELS" in os.environ:
        return Path(os.environ["MUSEAI_RAG_MODELS"]).expanduser().resolve()
    return RAG_ROOT / "rag_models"
