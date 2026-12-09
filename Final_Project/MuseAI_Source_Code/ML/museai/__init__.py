__version__ = "0.1.0"

from pathlib import Path

_root = Path(__file__).resolve().parent.parent
for _component in ('CV', 'RAG', 'Language', 'Recommendations', 'Storytelling', 'Quiz', 'Dashboard', 'Dataset', 'MLOps'):
    __path__.append(str(_root / _component))
