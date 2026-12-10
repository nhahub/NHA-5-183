import re
from collections import Counter
from .language import translate_text
from .language import validate_language
from .common import check_current_data, pick_value, record_sources, resolve_visit

import copy

import random

from threading import RLock
import secrets

import time

QUIZ_VERSION = "catalog-quiz-1"

QUIZ_SESSIONS = {}
session_lock = RLock()

QUIZ_LEVELS = ["simple", "normal", "detailed"]

QUIZ_FIELDS = {"simple": ["material", "period", "category", "museum", "dynasty"],
               "normal": ["period", "material", "dynasty", "category", "museum"],
               "detailed": ["dynasty", "period", "material", "museum", "category"]}

QUIZ_MATERIALS = {
    "gold": ("Gold", "ذهب", "metal"),
    "silver": ("Silver", "فضة", "metal"),
    "bronze": ("Bronze", "برونز", "metal"),
    "copper": ("Copper", "نحاس", "metal"),
    "copper alloy": ("Copper alloy", "سبيكة نحاسية", "metal"),
    "cupreous metal": ("Cupreous metal", "معدن نحاسي", "metal"),
    "wood": ("Wood", "خشب", "wood"),
    "painted wood": ("Painted wood", "خشب ملون", "wood"),
    "papyrus": ("Papyrus", "بردي", "papyrus"),
    "linen": ("Linen", "كتان", "textile"),
    "cartonnage": ("Cartonnage", "كارتوناج", "textile"),
    "clay": ("Clay", "طين", "ceramic"),
    "pottery": ("Pottery", "فخار", "ceramic"),
    "terracotta": ("Terracotta", "طين محروق", "ceramic"),
    "faience": ("Faience", "فيانس", "ceramic"),
    "plaster": ("Plaster", "جص", "ceramic"),
    "gesso": ("Gesso", "جيسو", "ceramic"),
    "glass": ("Glass", "زجاج", "glass"),
    "stone": ("Stone", "حجر", "stone"),
    "limestone": ("Limestone", "حجر جيري", "stone"),
    "granite": ("Granite", "جرانيت", "stone"),
    "granodiorite": ("Granodiorite", "جرانوديوريت", "stone"),
    "granitic gneiss": ("Granitic gneiss", "نايس جرانيتي", "stone"),
    "gneiss": ("Gneiss", "نايس", "stone"),
    "diorite": ("Diorite", "ديوريت", "stone"),
    "basalt": ("Basalt", "بازلت", "stone"),
    "sandstone": ("Sandstone", "حجر رملي", "stone"),
    "quartzite": ("Quartzite", "كوارتزيت", "stone"),
    "alabaster": ("Alabaster", "ألباستر", "stone"),
    "egyptian alabaster": ("Egyptian alabaster", "ألباستر مصري", "stone"),
    "travertine": ("Travertine", "ترافرتين", "stone"),
    "calcite": ("Calcite", "كالسيت", "stone"),
    "steatite": ("Steatite", "ستياتيت", "stone"),
    "glazed steatite": ("Glazed steatite", "ستياتيت مزجج", "stone"),
    "schist": ("Schist", "شيست", "stone"),
    "greywacke": ("Greywacke", "جريواكي", "stone"),
    "carnelian": ("Carnelian", "عقيق أحمر", "gem"),
    "lapis lazuli": ("Lapis lazuli", "لازورد", "gem"),
    "feldspar": ("Feldspar", "فلسبار", "gem"),
    "turquoise": ("Turquoise", "فيروز", "gem"),
    "ivory": ("Ivory", "عاج", "bone"),
    "bone": ("Bone", "عظم", "bone")
}

QUIZ_PERIODS = {
    "predynastic period": ("Predynastic Period", "عصر ما قبل الأسرات"),
    "early dynastic period": ("Early Dynastic Period", "العصر العتيق"),
    "old kingdom": ("Old Kingdom", "الدولة القديمة"),
    "1st intermediate period": ("First Intermediate Period", "عصر الانتقال الأول"),
    "first intermediate period": ("First Intermediate Period", "عصر الانتقال الأول"),
    "middle kingdom": ("Middle Kingdom", "الدولة الوسطى"),
    "2nd intermediate period": ("Second Intermediate Period", "عصر الانتقال الثاني"),
    "second intermediate period": ("Second Intermediate Period", "عصر الانتقال الثاني"),
    "new kingdom": ("New Kingdom", "الدولة الحديثة"),
    "3rd intermediate period": ("Third Intermediate Period", "عصر الانتقال الثالث"),
    "third intermediate period": ("Third Intermediate Period", "عصر الانتقال الثالث"),
    "late period": ("Late Period", "العصر المتأخر"),
    "ptolemaic period": ("Ptolemaic Period", "العصر البطلمي"),
    "roman period": ("Roman Period", "العصر الروماني")
}

QUIZ_CATEGORIES = {
    "statues": ("Statue", "تمثال", "statue"),
    "statue": ("Statue", "تمثال", "statue"),
    "coffins": ("Coffin", "تابوت", "coffin"),
    "sarcophagi/coffins": ("Coffin", "تابوت", "coffin"),
    "stelae": ("Stela", "لوحة أثرية", "stela"),
    "stela": ("Stela", "لوحة أثرية", "stela"),
    "documents and texts": ("Papyrus / Document", "بردية / وثيقة", "document"),
    "papyrus": ("Papyrus / Document", "بردية / وثيقة", "document"),
    "amulets": ("Amulet", "تميمة", "amulet"),
    "amulet": ("Amulet", "تميمة", "amulet"),
    "jewelry": ("Jewelry", "حُلي", "jewelry"),
    "vessels": ("Vessel", "إناء", "vessel"),
    "reliefs": ("Relief", "نقش بارز", "relief"),
    "shabtis": ("Shabti", "أوشابتي", "shabti"),
    "scarabs": ("Scarab", "جعران", "scarab"),
}

QUIZ_MUSEUMS = {
    "metropolitan museum of art": ("The Metropolitan Museum of Art", "متحف المتروبوليتان للفنون", "met"),
    "the metropolitan museum of art": ("The Metropolitan Museum of Art", "متحف المتروبوليتان للفنون", "met"),
    "british museum": ("The British Museum", "المتحف البريطاني", "bm"),
    "the british museum": ("The British Museum", "المتحف البريطاني", "bm"),
    "cleveland museum of art": ("The Cleveland Museum of Art", "متحف كليفلاند للفنون", "cma"),
    "the cleveland museum of art": ("The Cleveland Museum of Art", "متحف كليفلاند للفنون", "cma"),
    "global egyptian museum": ("Global Egyptian Museum", "المتحف المصري العالمي", "gem"),
    "ägyptisches museum und papyrussammlung, berlin": ("Egyptian Museum, Berlin", "المتحف المصري ببرلين", "berlin"),
    "egyptian museum bonn · grevenbroich loan": ("Egyptian Museum Bonn", "المتحف المصري في بون", "bonn"),
    "fraunhofer igd · cultlab3d": ("CultLab3D Digital Collection", "مجموعة CultLab3D الرقمية", "cultlab3d"),
}

QUIZ_PROMPTS = {
    "en": {"material": "Which material is recorded for {title}?",
           "period": "Which period is recorded for {title}?",
           "dynasty": "Which dynasty is recorded for {title}?",
           "category": "Which object category is recorded for {title}?",
           "museum": "Which museum or collection is recorded for {title}?"},
    "ar": {"material": "ما الخامة المسجلة للقطعة: {title}؟",
           "period": "ما العصر المسجل للقطعة: {title}؟",
           "dynasty": "ما الأسرة المسجلة للقطعة: {title}؟",
           "category": "ما التصنيف المسجل للقطعة: {title}؟",
           "museum": "ما المتحف أو المجموعة المسجلة للقطعة: {title}؟"}
}

def title_reveals_fact(title, field, english, group):
    low = title.casefold()
    if english.casefold() in low:
        return True
    if field == "category":
        hints = {
            "statue": ("statue", "statuette", "figure", "bust", "sphinx"),
            "coffin": ("coffin", "sarcophagus", "mummy"),
            "stela": ("stela", "stele", "tablet"),
            "document": ("papyrus", "book of the dead", "ostracon", "letter", "text"),
            "amulet": ("amulet",),
            "vessel": ("jar", "bowl", "cup", "vase", "vessel", "bottle"),
            "relief": ("relief",),
            "shabti": ("shabti", "ushabti", "shawabti"),
            "scarab": ("scarab",),
            "jewelry": ("necklace", "bracelet", "ring", "earring", "pectoral", "amuletic"),
        }
        return any(word in low for word in hints.get(group, ()))
    return False

def quiz_value(field, raw):
    key = " ".join(str(raw).split()).casefold()
    if not key or re.search(r"\?|\b(possibly|probably|perhaps|uncertain|unspecified|unknown|or|later)\b", key):
        return None
    if field == "material":
        if "|" in key:
            return None
        if ":" in key:
            prefix = ":".join(part.strip() for part in key.split(":")[:-1])
            if prefix not in {"non organic:metal", "non organic:alloys", "non organic:rock",
                              "non organic:natural compound", "man made material", "organic"}:
                return None
        leaf = key.split(":")[-1].strip()
        if leaf in QUIZ_MATERIALS:
            return QUIZ_MATERIALS[leaf]
        primary = re.split(r"[,;]", leaf)[0].strip()
        return QUIZ_MATERIALS.get(primary)
    if field == "period":
        if re.search(r"[–—/]|(?:\bto\b)", key):
            return None
        if key in QUIZ_PERIODS:
            english, arabic = QUIZ_PERIODS[key]
            return english, arabic, english
        base = key.split(",")[0].strip()
        base = re.sub(r"^(early|late)\s+(?=(ptolemaic|roman)\b)", "", base)
        if base in QUIZ_PERIODS:
            english, arabic = QUIZ_PERIODS[base]
            return english, arabic, english
    if field == "dynasty":
        match = re.fullmatch(r"dynasty ([1-9]|[12][0-9]|3[01])", key)
        if match:
            number = match.group(1)
            return "Dynasty " + number, "الأسرة " + number, number
    if field == "category":
        return QUIZ_CATEGORIES.get(key)
    if field == "museum":
        return QUIZ_MUSEUMS.get(key)
    return None

def build_quiz_bank(team):
    check_current_data(team)
    items = {}
    all_fields = ["material", "period", "dynasty", "category", "museum"]
    pools = {field: {} for field in all_fields}
    for identifier, record in team["records"].items():
        if not record_sources(record):
            continue
        row = team["source_rows"][identifier]
        facts = []
        for field in all_fields:
            if field == "category":
                raw = pick_value(row, "category_group", "category")
            elif field == "museum":
                raw = pick_value(row, "museum")
            elif field == "period":
                raw = pick_value(row, "period_label", "period", "gem_search_periods")
            else:
                raw = pick_value(row, field)
            if field == "dynasty" and row.get("period_needs_review") == "1":
                continue
            if field == "period" and row.get("period_needs_review") == "1" and raw.casefold() not in QUIZ_PERIODS and not re.match(r"^(early|late)\s+(ptolemaic|roman)\s+period\b", raw.casefold()) and not re.match(r"^roman period,\s*\w+", raw.casefold()):
                continue
            value = quiz_value(field, raw)
            if value is None:
                continue
            english, arabic, group = value
            fact = {"field": field, "raw": raw, "en": english, "ar": arabic, "group": group}
            pools[field].setdefault(group, []).append(fact)
            if not title_reveals_fact(record["name"], field, english, group):
                facts.append(fact)
        if facts:
            items[identifier] = facts
    choices = {}
    for field, groups in pools.items():
        choices[field] = {}
        for group, values in groups.items():
            unique = {value["en"]: value for value in values}
            choices[field][group] = list(unique.values())
    return {"items": items, "choices": choices, "fingerprint": team["fingerprint"]}

def quiz_session(team, quiz_id, owner_id):
    check_current_data(team)
    with session_lock:
        session = QUIZ_SESSIONS.get(quiz_id)
        if session is None or session["owner_id"] != owner_id:
            raise ValueError("Quiz session not found for this visitor.")
        if time.monotonic() > session["expires_at"]:
            del QUIZ_SESSIONS[quiz_id]
            raise ValueError("Quiz session expired. Generate another quiz.")
        if session["fingerprint"] != team["fingerprint"]:
            raise ValueError("Quiz belongs to an earlier dataset. Generate another quiz.")
        return session

def quiz_summary(team, quiz_id, owner_id="local"):
    with session_lock:
        session = quiz_session(team, quiz_id, owner_id)
        answered = len(session["answers"])
        correct = sum(item["feedback"]["correct"] for item in session["answers"].values())
        next_index = QUIZ_LEVELS.index(session["level"])
        complete = answered == len(session["questions"]) and answered > 0
        if complete and answered >= 3:
            if correct / answered >= 0.8:
                next_index = min(2, next_index + 1)
            elif correct / answered < 0.5:
                next_index = max(0, next_index - 1)
        return {"quizId": quiz_id, "answered": answered, "correct": correct,
                "total": len(session["questions"]), "complete": complete,
                "level": session["level"], "nextLevel": QUIZ_LEVELS[next_index],
                "adaptation": "rule_based_field_priority_not_calibrated_difficulty"}

def generate_quiz(team, bank, visited_ids, language="en", level="normal", count=5,
                  owner_id="local", previous_quiz_id=None, seed=None):
    validate_language(language)
    if level not in QUIZ_LEVELS:
        raise ValueError("Use simple, normal or detailed.")
    if type(count) is not int or not 1 <= count <= 10:
        raise ValueError("count must be an integer between 1 and 10.")
    if not isinstance(owner_id, str) or not owner_id.strip():
        raise ValueError("Pass a non-empty visitor identifier.")
    if bank["fingerprint"] != team["fingerprint"]:
        raise ValueError("Rebuild the quiz bank for the current dataset.")
    visit, unknown = resolve_visit(team, visited_ids)
    if previous_quiz_id is not None:
        level = quiz_summary(team, previous_quiz_id, owner_id)["nextLevel"]
    rng = random.Random(seed)
    rng.shuffle(visit)
    candidates = []
    for item in visit:
        facts = list(bank["items"].get(item["record"]["id"], []))
        facts.sort(key=lambda fact: QUIZ_FIELDS[level].index(fact["field"]))
        candidates.append((item, facts))
    questions = []
    private = {}
    titles = {}
    for round_index in range(5):
        for item, facts in candidates:
            if len(questions) >= count or round_index >= len(facts):
                continue
            fact = facts[round_index]
            groups = [group for group in bank["choices"][fact["field"]] if group != fact["group"]]
            if len(groups) < 3:
                continue
            distractors = [rng.choice(bank["choices"][fact["field"]][group]) for group in rng.sample(groups, 3)]
            options = [fact, *distractors]
            rng.shuffle(options)
            labels = [option[language] for option in options]
            if len(set(labels)) != 4:
                continue
            record = item["record"]
            if record["id"] not in titles:
                ar_title = pick_value(team["source_rows"].get(record["id"], {}), "name_ar") if language == "ar" else ""
                titles[record["id"]] = ar_title if ar_title else (record["name"] if language == "en" else translate_text(record["name"], language))
            question_id = secrets.token_hex(12)
            public = {"id": question_id, "artifactId": item["requested_id"], "options": labels}
            questions.append(public)
            private[question_id] = {"correctOption": next(i for i, option in enumerate(options) if option is fact),
                                    "fact": copy.deepcopy(fact), "canonical_id": record["id"],
                                    "artifactId": item["requested_id"],
                                    "sources": [{**source, "artifactId": item["requested_id"]} for source in record_sources(record)]}
    name_counts = Counter(item["record"]["name"].strip().casefold() for item in visit)
    translated_counts = Counter(title.strip().casefold() for title in titles.values())
    number_counts = Counter(item["record"].get("objectNumber", "").strip().casefold() for item in visit)
    for question in questions:
        key = private[question["id"]]
        record = team["records"][key["canonical_id"]]
        title = titles[record["id"]]
        if name_counts[record["name"].strip().casefold()] > 1 or translated_counts[title.strip().casefold()] > 1:
            number = record.get("objectNumber", "").strip()
            if number and number_counts[number.casefold()] == 1:
                label = "رقم التسجيل" if language == "ar" else "accession"
                title = f"{title} ({label} {number})"
            else:
                title = f"{title} (ID {record['id']})"
        question["prompt"] = QUIZ_PROMPTS[language][key["fact"]["field"]].format(title=title)
    quiz_id = secrets.token_urlsafe(24)
    with session_lock:
        for key in list(QUIZ_SESSIONS):
            if QUIZ_SESSIONS[key]["expires_at"] < time.monotonic():
                del QUIZ_SESSIONS[key]
        if len(QUIZ_SESSIONS) >= 1000:
            raise RuntimeError("Session limit reached. Finish or expire older sessions first.")
        QUIZ_SESSIONS[quiz_id] = {"owner_id": owner_id, "fingerprint": team["fingerprint"],
                                 "language": language, "level": level, "questions": private, "answers": {},
                                 "expires_at": time.monotonic() + 3600}
    status = "ok" if len(questions) == count else "partial" if questions else "insufficient_evidence"
    notices = {"en": "Questions use supported facts from visited records. Fewer questions are returned when the evidence or distinct choices are insufficient.",
               "ar": "الأسئلة مبنية على معلومات مسجلة للقطع التي زرتها. قد يقل عددها إذا لم تكفِ المعلومات أو الاختيارات المختلفة."}
    return {"id": quiz_id, "questions": questions, "status": status, "language": language,
            "level": level, "modelVersion": QUIZ_VERSION, "notice": notices[language],
            "skippedUnknownIds": unknown, "source_fingerprint": team["fingerprint"]}

def grade_quiz(team, quiz_id, question_id, selected_option, owner_id="local"):
    with session_lock:
        session = quiz_session(team, quiz_id, owner_id)
        if type(selected_option) is not int or not 0 <= selected_option < 4:
            raise ValueError("Select an option index from 0 to 3.")
        question = session["questions"].get(question_id)
        if question is None:
            raise ValueError("Question does not belong to this quiz.")
        previous = session["answers"].get(question_id)
        if previous:
            if previous["selectedOption"] != selected_option:
                raise ValueError("This question has already been answered.")
            return copy.deepcopy(previous["feedback"])
        fact = question["fact"]
        if session["language"] == "ar":
            labels = {"material": "الخامة المسجلة هي: ", "period": "العصر المسجل هو: ",
                      "dynasty": "الأسرة المسجلة هي: ", "category": "التصنيف المسجل هو: ",
                      "museum": "المتحف أو المجموعة المسجلة هي: "}
            explanation = labels[fact["field"]] + fact["ar"] + "."
        else:
            en_field = {"museum": "collection"}.get(fact["field"], fact["field"])
            explanation = "The recorded " + en_field + " is " + fact["en"] + "."
        feedback = {"correct": selected_option == question["correctOption"],
                    "correctOption": question["correctOption"], "explanation": explanation,
                    "sources": copy.deepcopy(question["sources"]),
                    "evidence": {"artifact_id": question["canonical_id"], "field": fact["field"], "value": fact["raw"]},
                    "grounding": "catalog_record_not_independently_verified"}
        session["answers"][question_id] = {"selectedOption": selected_option, "feedback": copy.deepcopy(feedback)}
        return feedback
