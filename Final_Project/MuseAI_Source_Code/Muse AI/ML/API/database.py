from contextlib import closing
import json
import os
from pathlib import Path
import time
from museai import analytics
from museai.paths import PROJECT_ROOT


def connect():
    path = Path(os.getenv("MUSEAI_DB", PROJECT_ROOT / "Dashboard/results/analytics.sqlite"))
    return closing(analytics.open_analytics(path))


def initialize():
    with connect() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS api_sessions (
            token_hash TEXT PRIMARY KEY, visitor TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS api_quizzes (
            id TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL, payload TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS visitor_search ON events(visitor,kind,mode,at);
        """)


def healthy():
    with connect() as db:
        db.execute("SELECT 1").fetchone()


def session_owner(digest):
    with connect() as db:
        row = db.execute("SELECT visitor FROM api_sessions WHERE token_hash=? AND expires>?", (digest,int(time.time()))).fetchone()
    return row[0] if row else None


def new_session(digest, visitor):
    now = int(time.time())
    with connect() as db, db:
        db.execute("DELETE FROM api_sessions WHERE expires<=?",(now,))
        db.execute("INSERT INTO api_sessions VALUES(?,?,?)",(digest,visitor,now+30*86400))


def save_quiz(key, owner, state):
    now = int(time.time())
    with connect() as db, db:
        db.execute("DELETE FROM api_quizzes WHERE expires<=?",(now,))
        db.execute("INSERT INTO api_quizzes VALUES(?,?,?,?)",(key,owner,now+3600,json.dumps(state)))


def load_quiz(key, owner):
    with connect() as db:
        row = db.execute("SELECT expires,payload FROM api_quizzes WHERE id=? AND owner=? AND expires>?",
                         (key,owner,int(time.time()))).fetchone()
    if row is None:
        return None
    state = json.loads(row["payload"])
    state["expires_at"] = time.monotonic()+row["expires"]-time.time()
    return state


def update_quiz(key, owner, grade):
    with connect() as db, db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT expires,payload FROM api_quizzes WHERE id=? AND owner=? AND expires>?",
                         (key,owner,int(time.time()))).fetchone()
        if row is None:
            return None
        state = json.loads(row["payload"])
        state["expires_at"] = time.monotonic()+row["expires"]-time.time()
        feedback = grade(state)
        db.execute("UPDATE api_quizzes SET payload=? WHERE id=?",(json.dumps(state),key))
        return feedback


def searches(visitor):
    with connect() as db:
        rows=db.execute("SELECT payload FROM events WHERE visitor=? AND kind='artifact_search' AND mode='api' ORDER BY at DESC LIMIT 1000",(visitor,))
        return [json.loads(row[0])["artifactId"] for row in rows]


def save_events(visitor, rows, ids):
    with connect() as db:
        return analytics.ingest_events(db,visitor,rows,ids)


def save_request(module, version, ms, status, outcome=""):
    with connect() as db:
        analytics.record_request(db,module,version,ms,status,outcome=outcome,mode="api")


def report():
    with connect() as db:
        return analytics.dashboard_report(db,mode="api")
