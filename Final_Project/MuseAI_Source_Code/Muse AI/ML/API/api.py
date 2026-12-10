from collections import OrderedDict, deque
from contextlib import asynccontextmanager, contextmanager, nullcontext
from functools import lru_cache
import asyncio
import hashlib
import hmac
import json
import os
import secrets
import threading
import time
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from museai import analytics, common, cv, language as language_module, quiz, rag, recommendations, stories
from . import database


ORIGINS = os.environ.get("MUSEAI_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000").split(",")
LANG = Literal["en", "ar"]
LEVEL = Literal["simple", "normal", "detailed"]
ID = Annotated[str, Field(min_length=1, max_length=160)]
IDS = Annotated[list[ID], Field(max_length=50)]
ml_slots = {
    "vision": threading.BoundedSemaphore(1),
    "guide": threading.BoundedSemaphore(1),
    "default": threading.BoundedSemaphore(4),
}
limits_lock = threading.Lock()
visits = {}
GUIDE_CACHE_TTL_SECONDS = 300
GUIDE_CACHE_MAX_ENTRIES = 128
guide_cache = OrderedDict()
guide_cache_lock = threading.Lock()


def guide_cache_key(body, artifact_id):
    if body.history:
        return None
    payload = json.dumps(
        [body.question, artifact_id, body.language, body.explanationLevel],
        ensure_ascii=False, separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def guide_question_intent(question, language):
    text = rag.normalize(question)
    tokens = set(text.split())
    intent = set()
    if language == "ar":
        if tokens & {"ماذا", "ما", "ايه", "اي"}:
            intent.add("what")
        if tokens & {"لماذا", "ولماذا", "ليه", "لما", "سبب"}:
            intent.add("why")
        if tokens & {"كيف", "ازاي", "طريقة"}:
            intent.add("how")
        if tokens & {"متى", "امتى", "وقت", "سنة"}:
            intent.add("when")
        if tokens & {"اين", "فين"}:
            intent.add("where")
        if "مين" in tokens or {"من", "هو"} <= tokens or {"من", "هي"} <= tokens:
            intent.add("who")
        if tokens & {"كم", "كام", "عدد"}:
            intent.add("count")
        if tokens & {"لا", "لم", "ليس", "مش", "ابدا"}:
            intent.add("negative")
    else:
        if tokens & {"what", "which"}:
            intent.add("what")
        if tokens & {"why", "reason"}:
            intent.add("why")
        if "how" in tokens:
            intent.add("count" if tokens & {"many", "much"} else "how")
        if tokens & {"when", "date", "year"}:
            intent.add("when")
        if tokens & {"where", "location"}:
            intent.add("where")
        if "who" in tokens:
            intent.add("who")
        if tokens & {"not", "never"}:
            intent.add("negative")
    return frozenset(intent)


def guide_cache_get(key):
    if key is None:
        return None
    now = time.monotonic()
    with guide_cache_lock:
        entry = guide_cache.get(key)
        if entry is None:
            return None
        if entry[0] <= now:
            del guide_cache[key]
            return None
        guide_cache.move_to_end(key)
        return entry[1]


def guide_cache_get_similar(body, artifact_id):
    if body.history or rag.search_model is None:
        return None
    intent = guide_question_intent(body.question, body.language)
    if not intent:
        return None
    terms = rag.keywords(body.question)
    if not terms:
        return None
    vector = rag.search_model.encode([body.question], normalize_embeddings=True)[0]
    now = time.monotonic()
    with guide_cache_lock:
        for key, entry in list(guide_cache.items()):
            if entry[0] <= now:
                del guide_cache[key]
                continue
            if len(entry) < 9:
                continue
            _, result, old_question, old_vector, old_terms, old_language, old_level, old_artifact, old_intent = entry
            if (old_vector is None or old_language != body.language or
                    old_level != body.explanationLevel or old_artifact != artifact_id or
                    old_intent != intent or result.get("status") != "answered" or not result.get("sources")):
                continue
            overlap = len(terms & old_terms) / max(1, min(len(terms), len(old_terms)))
            if overlap < 0.55:
                continue
            similarity = sum(float(left) * float(right) for left, right in zip(vector, old_vector))
            if similarity >= 0.965:
                guide_cache.move_to_end(key)
                return result
    return None


def guide_cache_set(key, result, body, artifact_id):
    if key is None:
        return
    intent = guide_question_intent(body.question, body.language)
    terms = rag.keywords(body.question)
    vector = None
    if intent and rag.search_model is not None:
        vector = rag.search_model.encode([body.question], normalize_embeddings=True)[0]
    entry = (time.monotonic() + GUIDE_CACHE_TTL_SECONDS, result, body.question, vector,
             terms, body.language, body.explanationLevel, artifact_id, intent)
    with guide_cache_lock:
        guide_cache[key] = entry
        guide_cache.move_to_end(key)
        while len(guide_cache) > GUIDE_CACHE_MAX_ENTRIES:
            guide_cache.popitem(last=False)


@asynccontextmanager
async def lifespan(app):
    database.initialize()
    yield


app = FastAPI(title="MuseAI local API", version="1.0", lifespan=lifespan)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=os.environ.get("MUSEAI_HOSTS", "localhost,127.0.0.1,testserver").split(","))
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_credentials=True, allow_methods=["GET","POST"], allow_headers=["Content-Type","Authorization"])


class RequestLimits:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] != "POST":
            return await self.app(scope, receive, send)
        headers = dict(scope["headers"])
        origin = headers.get(b"origin", b"").decode("latin1")
        if origin and origin not in ORIGINS:
            return await JSONResponse({"detail":"Unknown origin"},403)(scope, receive, send)
        limit = 11 * 1024**2 if scope["path"] == "/v1/vision/recognize" else 1024**2
        try:
            length = int(headers.get(b"content-length", b"0"))
        except ValueError:
            return await JSONResponse({"detail":"Invalid content length"},400)(scope, receive, send)
        chunks = bytearray()
        if length <= limit:
            while True:
                msg = await receive()
                if msg["type"] == "http.disconnect":
                    return
                chunks.extend(msg.get("body", b""))
                if len(chunks) > limit or not msg.get("more_body"):
                    break
        if length > limit or len(chunks) > limit:
            return await JSONResponse({"detail":"Request too large"},413)(scope, receive, send)
        sent = False
        async def replay():
            nonlocal sent
            if sent:
                return await receive()
            sent = True
            return {"type":"http.request","body":bytes(chunks),"more_body":False}
        await self.app(scope, replay, send)


app.add_middleware(RequestLimits)


@app.exception_handler(ValueError)
async def invalid_input(request, error):
    return JSONResponse({"detail":"Invalid input for this museum operation."},422)


def rate(key, maximum):
    now = time.monotonic()
    with limits_lock:
        for old in list(visits):
            if visits[old][-1] <= now-60:
                del visits[old]
        times = visits.setdefault(key, deque())
        while times and times[0] <= now-60:
            times.popleft()
        if len(times) >= maximum:
            raise HTTPException(429,"Please retry in a minute.")
        times.append(now)


def session(request):
    raw = request.cookies.get("museum_session", "")
    if not raw or len(raw)>100:
        return None
    digest = hashlib.sha256(raw.encode()).hexdigest()
    return database.session_owner(digest)


@app.post("/v1/session")
def start_session(request: Request, response: Response):
    visitor = session(request)
    if visitor is None:
        rate(("new",request.client.host),40)
        visitor = str(uuid4())
        token = secrets.token_urlsafe(32)
        database.new_session(hashlib.sha256(token.encode()).hexdigest(),visitor)
        response.set_cookie("museum_session",token,max_age=30*86400,httponly=True,samesite="lax",secure=os.getenv("MUSEAI_HTTPS")=="1")
    return {"visitorId":visitor}


def owner(request: Request):
    visitor = session(request)
    if not visitor:
        raise HTTPException(401,"Start a visitor session.")
    rate(("visitor",visitor),120)
    return visitor


Visitor = Annotated[str,Depends(owner)]
_team_cache = lru_cache(maxsize=1)(common.load_team_data)


def team():
    data = _team_cache()
    try:
        common.check_current_data(data)
        return data
    except ValueError:
        _team_cache.cache_clear()
        gallery.cache_clear()
        recommender.cache_clear()
        exhibits.cache_clear()
        bank.cache_clear()
        return _team_cache()


@lru_cache(maxsize=1)
def gallery():
    return cv.load_image_search(team())


@lru_cache(maxsize=1)
def recommender():
    return recommendations.build_recommender(team())


@lru_cache(maxsize=1)
def exhibits():
    return recommendations.load_tour_catalog(team())


@lru_cache(maxsize=1)
def bank():
    return quiz.build_quiz_bank(team())


@contextmanager
def measured(module,version):
    slot = ml_slots.get(module, ml_slots["default"])
    wait_seconds = 10 if module in {"vision", "guide"} else 5
    started = time.perf_counter()
    if not slot.acquire(timeout=wait_seconds):
        database.save_request(module, version, (time.perf_counter()-started)*1000,
                              "error", "busy")
        raise HTTPException(429,"The local model is busy.")
    status = "ok"
    meta = {"version": version, "outcome": "ok"}
    try:
        yield meta
    except Exception as error:
        status = "error"
        meta["outcome"] = type(error).__name__
        raise
    finally:
        slot.release()
        database.save_request(module,meta["version"],(time.perf_counter()-started)*1000,status,meta["outcome"])


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Message(Body):
    role: Literal["user","assistant"]
    text: Annotated[str,Field(min_length=1,max_length=2000)]


class Ask(Body):
    artifactId: ID | None = None
    question: Annotated[str,Field(min_length=1,max_length=2000)]
    language: LANG = "en"
    explanationLevel: LEVEL = "normal"
    history: list[Message] = Field(default_factory=list,max_length=10)


class Visit(Body):
    viewedIds: IDS
    language: LANG = "en"


class Tour(Visit):
    viewedIds: list[ID] = Field(max_length=1000)
    searchedIds: list[ID] = Field(default_factory=list,max_length=1000)
    interests: list[Literal["daily-life","royalty","beliefs","craft"]] = Field(default_factory=list,max_length=4)
    level: LEVEL = "normal"
    minutes: Literal[10,15,30,45] = 15


class Quiz(Visit):
    level: LEVEL = "normal"
    count: int = Field(default=5,ge=1,le=10)
    previousQuizId: ID | None = None


class Grade(Body):
    quizId: ID
    questionId: ID
    selectedOption: int = Field(strict=True,ge=0,le=3)
    language: LANG = "en"


class Event(Body):
    id: UUID
    at: Annotated[str,Field(min_length=1,max_length=50)]
    kind: ID
    artifactId: ID | None = None
    language: LANG | None = None
    topic: ID | None = None
    value: Annotated[float,Field(ge=0,allow_inf_nan=False)] | None = None
    status: ID | None = None
    module: ID | None = None
    mode: Literal["api","demo","unspecified"] | None = None
    modelVersion: ID | None = None


class Events(Body):
    visitorId: UUID | None = None
    events: list[Event] = Field(max_length=1000)


@app.get("/v1/health")
def health():
    database.healthy()
    return {"status":"ok"}


def canonical(identifier):
    return common.canonical_id(identifier,team()["mapping"])


def sources(rows, requested):
    result = []
    seen = set()
    req_map = requested if isinstance(requested, dict) else ({canonical(requested): requested} if requested else {})
    for row in rows:
        url = row.get("source_url") or row.get("url")
        if common.valid_source(url):
            key = row.get("artifact_id") or row.get("artifactId") or (requested if isinstance(requested, str) else None)
            if not key:
                continue
            if row.get("source_kind") not in {"biography", "reading"}:
                ckey = canonical(key)
                key = req_map.get(ckey) or exhibits().get(ckey,key)
            pair = (key, url)
            if pair not in seen:
                seen.add(pair)
                result.append({"artifactId":key,"title":row.get("title") or "Museum record","url":url})
    return result


@app.post("/v1/vision/recognize")
def recognize(visitor: Visitor, image: UploadFile = File(), topK: int = Form(4,ge=1,le=10), language: LANG = Form("en")):
    data = image.file.read(10*1024**2+1)
    if len(data)>10*1024**2:
        raise HTTPException(413,"Maximum image size is 10 MiB.")
    with measured("vision","cv-gallery") as meta:
        index = gallery()
        result = cv.predict_bytes(index["recognizer"],data,topK)
        status = {"exact_reference":"identified","possible_match":"ambiguous","not_found":"unknown"}[result["collection_status"]]
        output = {"status":status,"candidates":[],"similar":[],"modelVersion":result["visual_matches"]["model_version"]}
        meta["version"] = output["modelVersion"]
        meta["outcome"] = status
        story = result["story"]
        if story.get("paragraphs"):
            urls = story.get("sources", [])
            title = language_module.translate_text(story["title"], "ar") if language == "ar" else story["title"]
            text = language_module.translate_text(story["paragraphs"][0], "ar") if language == "ar" else story["paragraphs"][0]
            output["reading"] = {"title":title, "text":text,
                                 "url":urls[0]["url"] if urls else ""}
        if status=="unknown":
            visual = result["visual_matches"]
            for key in visual.get("related_ids", []):
                canonical_key = canonical(key)
                record = team()["records"].get(canonical_key)
                if record:
                    title_ar = team()["source_rows"].get(canonical_key, {}).get("name_ar")
                    output["similar"].append({"artifactId":exhibits().get(canonical_key,canonical_key),
                                              "title":(title_ar if language=="ar" else None) or record["name"]})
            suggested = visual.get("suggested_category", {})
            label = suggested.get("label")
            if label:
                labels_ar = {"Statue":"تمثال", "Coffin":"تابوت", "Stela":"لوحة أثرية", "Document":"وثيقة"}
                cat_out = {"label":labels_ar.get(label, label) if language=="ar" else label}
                if suggested.get("confidence") is not None:
                    cat_out["confidence"] = suggested["confidence"]
                output["category"] = cat_out
            return output
        first = result["story"]["artifact_id"]
        ids = [first]+[item["artifact"]["id"] for item in result["visual_matches"]["candidates"]]
        for key in dict.fromkeys(ids):
            record = team()["records"][canonical(key)]
            output["candidates"].append({"artifactId":exhibits().get(canonical(key),canonical(key)), "title":(team()["source_rows"].get(canonical(key), {}).get("name_ar") if language=="ar" else None) or record["name"]})
        output["similar"] = [{"artifactId":exhibits()[r["artifact_id"]]} for r in cv.similar_images(team(),index,first,top_k=3)["results"] if r["artifact_id"] in exhibits()]
        return output


@app.post("/v1/guide/ask")
def ask(body: Ask, visitor: Visitor):
    artifact_id = canonical(body.artifactId) if body.artifactId else None
    key = guide_cache_key(body, artifact_id)
    cache_started = time.perf_counter()
    result = guide_cache_get(key)
    cache_type = "hit"
    if result is None:
        result = guide_cache_get_similar(body, artifact_id)
        cache_type = "hit_similar" if result is not None else "miss"
        if result is not None:
            result = {**result, "question_original": body.question}
            guide_cache_set(key, result, body, artifact_id)
    cache_miss = result is None
    print(f"[RAG_TIMING] guide_cache={cache_type}", flush=True)
    scope = measured("guide", "museum-guide") if cache_miss else nullcontext(None)
    with scope as meta:
        if cache_miss:
            result = rag.generate_answer(body.question, artifact_id=artifact_id, language=body.language,
                                         explanation_level=body.explanationLevel,
                                         history=[m.model_dump() for m in body.history])
        refs = sources(result["sources"], body.artifactId)
        ok = result["status"] == "answered" and bool(refs)
        message = result["answer"]
        if result["reason"] == "missing_artifact":
            message = ("تقصد أنهي قطعة؟ اكتب اسمها أو ارفع صورتها." if body.language == "ar"
                       else "Which object do you mean? Enter its name or upload a photo.")
        elif result["reason"] == "duplicate_title":
            titles = ["{} ({})".format(item["title"], item["artifact_id"]) for item in result.get("candidates", [])]
            message = ("فيه أكتر من قطعة بالاسم ده. اختارها من الكتالوج أو ابعت الكود اللي جنب اسمها" if body.language == "ar"
                       else "Several pieces share that name. Select one in the catalog or send its code")
            if titles:
                message += ": " + " / ".join(titles[:3])
        elif result["status"] == "answered" and not refs:
            message = "تعذّر التحقق من مصدر الإجابة." if body.language == "ar" else "I could not verify a source for the answer."
        status = "answered" if ok else "insufficient_evidence"
        if result["status"] == "general_answer":
            status = "general_answer"
        if meta is not None:
            meta["outcome"] = status
        else:
            database.save_request("guide", "museum-guide-cache",
                                  (time.perf_counter() - cache_started) * 1000, "ok", "cache_hit")
        if cache_miss and result.get("reason") not in {
            "invalid_model_output", "wrong_answer_language", "invalid_citations", "answer_review_failed"
        }:
            guide_cache_set(key, result, body, artifact_id)
        return {"status": status, "answer": message, "sources": refs, "modelVersion": "museum-guide"}


@app.post("/v1/guide/ask/stream")
async def ask_stream(body: Ask, visitor: Visitor):
    def frame(event, payload):
        return "event: " + event + "\ndata: " + json.dumps(payload, ensure_ascii=False) + "\n\n"

    async def events():
        started = time.monotonic()
        task = asyncio.create_task(asyncio.to_thread(ask, body, visitor))
        yield frame("progress", {"elapsedSeconds": 0, "phase": "working"})
        while not task.done():
            await asyncio.sleep(1)
            if not task.done():
                yield frame("progress", {
                    "elapsedSeconds": int(time.monotonic() - started),
                    "phase": "working",
                })
        try:
            result = await task
        except HTTPException as error:
            yield frame("error", {"status": error.status_code, "detail": str(error.detail)})
            return
        except Exception:
            yield frame("error", {"status": 500, "detail": "The guide service failed. Please retry."})
            return
        yield frame("result", result)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@app.get("/v1/catalog/search")
def search(visitor: Visitor, q: str=Query(min_length=1,max_length=160)):
    with measured("catalog","catalog-search") as meta:
        term=q.strip().casefold()
        if not term:
            meta["outcome"] = "empty"
            return {"results":[]}
        hits=[]
        for key,row in team()["records"].items():
            ar=team()["source_rows"].get(key,{}).get("name_ar") or ""
            name=row["name"]
            if any(term in s.casefold() for s in (key,name,ar)):
                hits.append((key.casefold()!=term and name.casefold()!=term and ar.casefold()!=term,len(name),key,name,ar))
        meta["outcome"] = "ok" if hits else "empty"
        return {"results":[{"artifactId":exhibits().get(key,key),"title":name,"titleAr":ar,"exhibited":key in exhibits()} for _,__,key,name,ar in sorted(hits)[:12]]}


@app.post("/v1/stories")
def story(body: Visit, visitor: Visitor):
    with measured("story","catalog-story") as meta:
        result=stories.create_story(team(),body.viewedIds,body.language)
        req_map = {canonical(x): x for x in body.viewedIds}
        refs = sources(result["sources"], req_map) if body.viewedIds else []
        meta["outcome"] = result["status"]
        return {"story":result["story"],"status":result["status"],"sources":refs,"modelVersion":"catalog-story"}


@app.post("/v1/tours/recommend")
def tour(body: Tour, visitor: Visitor):
    with measured("recommendation","content-tour-1") as meta:
        searched=list(dict.fromkeys(body.searchedIds+database.searches(visitor)))[:1000]
        result = recommendations.plan_tour(team(),recommender(),exhibits(),body.interests,body.minutes,body.level,body.viewedIds,searched,body.language)
        meta["outcome"] = result.get("status", "ok")
        return result


@app.post("/v1/quizzes/generate")
def generate(body: Quiz, visitor: Visitor):
    with measured("quiz","catalog-quiz") as meta, quiz.session_lock:
        prev_id = None
        if body.previousQuizId:
            prev_state = database.load_quiz(body.previousQuizId, visitor)
            if prev_state is not None and prev_state.get("fingerprint") == team()["fingerprint"]:
                quiz.QUIZ_SESSIONS[body.previousQuizId] = prev_state
                prev_id = body.previousQuizId
        try:
            result=quiz.generate_quiz(team(),bank(),body.viewedIds,body.language,body.level,body.count,visitor,previous_quiz_id=prev_id)
        finally:
            if prev_id:
                quiz.QUIZ_SESSIONS.pop(prev_id, None)
        meta["outcome"] = result["status"]
        state=quiz.QUIZ_SESSIONS.pop(result["id"])
        database.save_quiz(result["id"],visitor,state)
        return result


@app.post("/v1/quizzes/grade")
def grade(body: Grade, visitor: Visitor):
    def apply_grade(state):
        quiz.QUIZ_SESSIONS[body.quizId]=state
        try:
            return quiz.grade_quiz(team(),body.quizId,body.questionId,body.selectedOption,visitor)
        finally:
            quiz.QUIZ_SESSIONS.pop(body.quizId,None)

    with measured("quiz","catalog-quiz"), quiz.session_lock:
        feedback=database.update_quiz(body.quizId,visitor,apply_grade)
        if feedback is None:
            raise HTTPException(404,"Quiz expired or unavailable.")
        return feedback


@app.post("/v1/events")
def events(body: Events, visitor: Visitor):
    valid_records = team()["records"]
    rows = []
    for e in body.events:
        row = e.model_dump(mode="json",exclude_none=True)
        if "artifactId" in row:
            resolved = canonical(row["artifactId"])
            if resolved not in valid_records:
                continue
            row["artifactId"] = resolved
        rows.append(row)
    return database.save_events(visitor,rows,valid_records)


@app.get("/v1/insights")
def insights(request: Request):
    token=os.getenv("MUSEAI_ADMIN_TOKEN")
    if token:
        if not hmac.compare_digest(request.headers.get("authorization","").encode(),("Bearer "+token).encode()):
            raise HTTPException(403,"Dashboard credentials required.")
    elif request.client.host not in {"127.0.0.1","::1","testclient"}:
        raise HTTPException(403,"Dashboard is local only.")
    return database.report()

