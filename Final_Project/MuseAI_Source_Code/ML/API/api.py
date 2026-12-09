from collections import deque
from contextlib import asynccontextmanager, contextmanager
from functools import lru_cache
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
from fastapi.responses import JSONResponse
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
team = lru_cache(maxsize=1)(common.load_team_data)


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
    if not slot.acquire(timeout=wait_seconds):
        raise HTTPException(429,"The local model is busy.")
    started = time.perf_counter()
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
    for row in rows:
        url = row.get("source_url") or row.get("url")
        if common.valid_source(url):
            key = row.get("artifact_id") or row.get("artifactId") or requested
            if not key:
                continue
            if row.get("source_kind") not in {"biography", "reading"}:
                key = requested if requested and canonical(key)==canonical(requested) else exhibits().get(key,key)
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
    with measured("guide","museum-guide") as meta:
        result=rag.generate_answer(body.question,artifact_id=canonical(body.artifactId) if body.artifactId else None,language=body.language,
                                   explanation_level=body.explanationLevel,history=[m.model_dump() for m in body.history])
        refs=sources(result["sources"],body.artifactId)
        ok=result["status"]=="answered" and bool(refs)
        message=result["answer"]
        if result["reason"] == "missing_artifact":
            message = ("تقصد أنهي قطعة؟ اكتب اسمها أو ارفع صورتها." if body.language=="ar"
                       else "Which object do you mean? Enter its name or upload a photo.")
        elif result["reason"] == "duplicate_title":
            titles = ["{} ({})".format(item["title"], item["artifact_id"]) for item in result.get("candidates", [])]
            message = ("فيه أكتر من قطعة بالاسم ده. اختارها من الكتالوج أو ابعت الكود اللي جنب اسمها" if body.language=="ar"
                       else "Several pieces share that name. Select one in the catalog or send its code")
            if titles:
                message += ": " + " / ".join(titles[:3])
        elif result["status"]=="answered" and not refs:
            message="تعذّر التحقق من مصدر الإجابة." if body.language=="ar" else "I could not verify a source for the answer."
        status = "answered" if ok else "insufficient_evidence"
        if result["status"] == "general_answer":
            status = "general_answer"
        meta["outcome"] = status
        return {"status":status,"answer":message,"sources":refs,"modelVersion":"museum-guide"}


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
        refs = sources(result["sources"], body.viewedIds[0]) if body.viewedIds else []
        meta["outcome"] = result["status"]
        return {"story":result["story"],"status":result["status"],"sources":refs}


@app.post("/v1/tours/recommend")
def tour(body: Tour, visitor: Visitor):
    with measured("recommendation","content-tour-1"):
        searched=list(dict.fromkeys(body.searchedIds+database.searches(visitor)))[:1000]
        return recommendations.plan_tour(team(),recommender(),exhibits(),body.interests,body.minutes,body.level,body.viewedIds,searched,body.language)


@app.post("/v1/quizzes/generate")
def generate(body: Quiz, visitor: Visitor):
    with measured("quiz","catalog-quiz"), quiz.session_lock:
        result=quiz.generate_quiz(team(),bank(),body.viewedIds,body.language,body.level,body.count,visitor)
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
    rows=[e.model_dump(mode="json",exclude_none=True) for e in body.events]
    for row in rows:
        if "artifactId" in row:
            row["artifactId"]=canonical(row["artifactId"])
    return database.save_events(visitor,rows,team()["records"])


@app.get("/v1/insights")
def insights(request: Request):
    token=os.getenv("MUSEAI_ADMIN_TOKEN")
    if token:
        if not hmac.compare_digest(request.headers.get("authorization","").encode(),("Bearer "+token).encode()):
            raise HTTPException(403,"Dashboard credentials required.")
    elif request.client.host not in {"127.0.0.1","::1","testclient"}:
        raise HTTPException(403,"Dashboard is local only.")
    return database.report()

