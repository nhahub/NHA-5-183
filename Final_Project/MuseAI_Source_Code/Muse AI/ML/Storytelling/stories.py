from .language import localized_result
import re
from .language import translate_text
from .language import validate_language
from .common import file_hash, find_record, pick_value, record_sources, resolve_visit, team_result, valid_source

import unicodedata

STORY_FIELDS = {"title": "name", "period": "period", "date": "date", "dynasty": "dynasty",
                "material": "material", "description": "description", "civilization": "civilization"}

def story_text(value):
    return " ".join(unicodedata.normalize("NFKC", str(value)).split()).casefold()

def clean_description(text):
    text = re.sub(r"\bThis image cannot be enlarged, viewed at full screen, or downloaded\.?", "", text, flags=re.I)
    text = re.sub(r"\s*\bShare\s*$", "", text)
    text = re.sub(r"\s*\bReinstallation on \d{2}-\d{2}-\d{4}\.?\s*$", "", text, flags=re.I)
    text = re.sub(r"(?:^|(?<=[.!?])\s+)(?:No image available|View \d+|Image ©[^\n]+)\s*$", "", text, flags=re.I)
    return text.strip()

def check_fact_pack(team, pack):
    if pack.get("source_fingerprint") != team["fingerprint"]:
        raise ValueError("Metadata review belongs to different data. Run metadata.review_metadata again.")
    for source in pack.get("cache_provenance", []):
        path = (team["root"] / "CV" / source["cache_file"]).resolve()
        if not path.is_relative_to((team["root"] / "CV").resolve()):
            raise ValueError("Invalid source-cache path.")
        if file_hash(path) != source["cache_sha256"]:
            raise ValueError("A source cache changed. Run the metadata review again.")

def reviewed_story_facts(team, record, pack):
    check_fact_pack(team, pack)
    item = pack.get("records", {}).get(record["id"], {})
    facts = {}
    sources = []
    for field, value in item.get("reviewed_facts", {}).items():
        if field not in STORY_FIELDS or story_text(value) != story_text(record.get(STORY_FIELDS[field], "")):
            continue
        for evidence in item.get("evidence", []):
            if evidence.get("field") != field or story_text(evidence.get("value", "")) != story_text(value):
                continue
            if not valid_source(evidence.get("source_url")):
                continue
            method = evidence.get("method")
            accepted = False
            if method == "cached_museum_match":
                accepted = any(evidence.get("cache_file") == source.get("cache_file")
                               and evidence.get("cache_sha256") == source.get("cache_sha256")
                               for source in pack.get("cache_provenance", []))
            elif method == "explicit_human_review":
                accepted = bool(evidence.get("reviewer") and evidence.get("reviewed_at")
                                and re.fullmatch(r"[0-9a-f]{64}", evidence.get("review_file_sha256", ""))
                                and story_text(value) in story_text(evidence.get("source_quote", "")))
            if accepted:
                facts[field] = value
                source = {"title": record["source"] or "Museum record", "url": evidence["source_url"]}
                if source not in sources:
                    sources.append(source)
                break
    return facts, sources

def write_story_english(team, artifact_id, evidence_policy="catalog", review_pack=None):

    if evidence_policy not in {"catalog", "reviewed_only"}:
        raise ValueError("Use catalog or reviewed_only.")
    record = find_record(team, artifact_id)
    if record is None:
        return team_result(team, "storytelling", "not_found", artifact_id,
                           story="Not found in our collection. Explore Museum.", claims=[])
    facts, sources = visit_story_facts(team, record, evidence_policy, review_pack)
    grounding = "matched_source_fields" if evidence_policy == "reviewed_only" else "catalog_record_not_independently_verified"
    if not sources or not facts.get("title") or not (set(facts) - {"title"}):
        return team_result(team, "storytelling", "insufficient_evidence", record["id"], sources,
                           story="There is not enough source information for a story under this evidence policy.",
                           evidence_policy=evidence_policy, grounding=grounding, claims=[])
    sentences = ["Meet " + facts["title"].rstrip(".") + "."]
    claims = [{"field": "title", "value": facts["title"]}]
    for field in ["description", "period", "date", "dynasty", "material", "civilization"]:
        if field not in facts:
            continue
        value = facts[field]
        if field == "description":
            sentences.append(value)
        else:
            sentences.append("Recorded " + field + ": " + value.rstrip(".") + ".")
        claims.append({"field": field, "value": value})
    if "description" not in facts:
        sentences.append("A fuller account of this object's purpose or discovery is not available in the selected evidence.")
    return team_result(team, "storytelling", "ok", record["id"], sources,
                       title=facts["title"], story="\n\n".join(sentences), claims=claims,
                       evidence_policy=evidence_policy, grounding=grounding, language="en")

def write_story(team, artifact_id, evidence_policy="catalog", review_pack=None, language="en"):
    original = write_story_english(team, artifact_id, evidence_policy, review_pack)
    result = localized_result(original, language)
    result["story_en"] = original["story"]
    result["story"] = result["display"]["story"]
    return result

def visit_story_facts(team, record, evidence_policy, review_pack):
    if evidence_policy == "reviewed_only":
        if review_pack is None:
            raise ValueError("Pass the current metadata review for reviewed_only stories.")
        facts, sources = reviewed_story_facts(team, record, review_pack)
    else:
        row = team["source_rows"][record["id"]]
        facts = {"title": record["name"]}
        sources = record_sources(record)
        for field in ["description", "material", "period", "date", "dynasty"]:
            value = pick_value(row, field)
            if value and "\ufffd" not in value:
                facts[field] = value
    if "description" in facts:
        description = clean_description(facts.pop("description"))
        if description:
            facts["description"] = description
    return facts, sources

def story_excerpt(text, word_limit=36):
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text.strip()) if s.strip()]
    for sentence in sentences:
        if len(sentence.split()) <= word_limit:
            return sentence
    if sentences:
        first = sentences[0]
        clause = re.split(r"\s*[;—]\s*", first)[0].strip()
        if 5 <= len(clause.split()) <= word_limit:
            return clause.rstrip(".") + "."
        if len(first.split()) <= max(word_limit, 60):
            return first
    return ""

def create_story(team, visited_ids, language="en", evidence_policy="catalog", review_pack=None):
    validate_language(language)
    if evidence_policy not in {"catalog", "reviewed_only"}:
        raise ValueError("Use catalog or reviewed_only.")
    visit, unknown = resolve_visit(team, visited_ids)
    skipped = [{"artifact_id": item, "reason": "not_found"} for item in unknown]
    sections = []
    sources = []
    claims = []
    arabic_titles = {}
    for item in visit:
        record = item["record"]
        if len(sections) == 6:
            skipped.append({"artifact_id": record["id"], "reason": "story_limit_six"})
            continue
        facts, references = visit_story_facts(team, record, evidence_policy, review_pack)
        if not references or not facts.get("title") or not any(facts.get(k) for k in ["description", "material", "period", "date"]):
            skipped.append({"artifact_id": record["id"], "reason": "insufficient_evidence"})
            continue
        chosen = {"title": facts["title"]}
        excerpt = story_excerpt(facts.get("description", ""), 34 if len(visit) >= 3 else 48)
        if excerpt:
            chosen["description"] = excerpt
        for field in ["material", "period"]:
            if facts.get(field) and len(facts[field].split()) <= 36:
                chosen[field] = facts[field]
        if len(chosen) == 1 and facts.get("date") and len(facts["date"].split()) <= 24:
            chosen["date"] = facts["date"]
        if len(chosen) == 1:
            skipped.append({"artifact_id": record["id"], "reason": "no_short_supported_passage"})
            continue
        if evidence_policy == "catalog":
            ar_name = pick_value(team["source_rows"].get(record["id"], {}), "name_ar")
            if ar_name and "\ufffd" not in ar_name:
                arabic_titles[record["id"]] = ar_name
        section_sources = [{**source, "artifact_id": record["id"]} for source in references]
        sections.append({"artifact_id": record["id"], "requested_id": item["requested_id"], "facts": chosen, "sources": section_sources})
        sources.extend(section_sources)
        claims.extend({"artifact_id": record["id"], "field": field, "value": value,
                       "source_urls": [source["url"] for source in references]} for field, value in chosen.items())
    if not sections:
        status = "empty_visit" if not visited_ids else "insufficient_evidence"
        message = "There are no supported visited objects for a story. Explore Museum."
        arabic = "لا توجد قطع تمت زيارتها وبها معلومات كافية للقصة. استكشف المتحف."
        result = team_result(team, "visit_story", status, story=arabic if language == "ar" else message,
                             story_en=message, language=language, sections=[], claims=[], skipped=skipped, visited_ids=[])
        result["display"] = {"story": result["story"], "status": status}
        return result
    intro = {"en": "Follow the materials and periods recorded for these objects. This comparison is not evidence of a shared historical event.",
             "ar": "نتتبع خامات القطع وعصورها المسجلة. وهذه المقارنة ليست دليلًا على مشاركة القطع في حدث تاريخي واحد."}
    ending = {"en": "Explore each source to learn more about these visited objects and the limits of their records.",
              "ar": "ارجع إلى المصادر لتعرف المزيد عن القطع التي زرتها وحدود المعلومات المسجلة عنها."}
    texts = {}
    tr_cache = {}
    def tr(value, target_lang):
        if target_lang == "en":
            return value
        key = (value, target_lang)
        if key not in tr_cache:
            tr_cache[key] = translate_text(value, target_lang)
        return tr_cache[key]

    for output_language in dict.fromkeys(["en", language]):
        paragraphs = [intro[output_language]]
        previous = None
        for index, section in enumerate(sections):
            facts = section["facts"]
            if output_language == "ar" and section["artifact_id"] in arabic_titles:
                title = arabic_titles[section["artifact_id"]]
            else:
                title = tr(facts["title"], output_language)
            if index == 0:
                opening = "Our first stop is " + title + "." if output_language == "en" else "تبدأ رحلتنا مع " + title + "."
            else:
                opening = "Next, turn to " + title + "." if output_language == "en" else "بعد ذلك ننتقل إلى " + title + "."
            lines = [opening]
            if facts.get("description"):
                lines.append(tr(facts["description"], output_language))
            if facts.get("material"):
                label = "Its recorded material is " if output_language == "en" else "الخامات المسجلة لهذه القطعة هي: "
                lines.append(label + tr(facts["material"], output_language).rstrip(".") + ".")
            if facts.get("period"):
                label = "The record places it in " if output_language == "en" else "يسجل المصدر عصرها على أنه: "
                lines.append(label + tr(facts["period"], output_language).rstrip(".") + ".")
                if previous and previous.get("period") and story_text(previous["period"]) == story_text(facts["period"]):
                    lines.append("The previous stop uses the same period label." if output_language == "en" else "ويستخدم سجل القطعة السابقة اسم العصر نفسه.")
            elif facts.get("date"):
                label = "Its recorded date is " if output_language == "en" else "يسجل المصدر تاريخها على أنه: "
                lines.append(label + tr(facts["date"], output_language).rstrip(".") + ".")
            section["text_" + output_language] = " ".join(lines)
            paragraphs.append(section["text_" + output_language])
            previous = facts
        paragraphs.append(ending[output_language])
        texts[output_language] = "\n\n".join(paragraphs)
    result = team_result(team, "visit_story", "partial" if skipped else "ok", sources=sources,
                         story=texts[language], story_en=texts["en"], language=language,
                         sections=sections, claims=claims, skipped=skipped,
                         visited_ids=[section["artifact_id"] for section in sections],
                         evidence_policy=evidence_policy, narrative_method="source_excerpts_and_thematic_templates",
                         grounding="matched_source_fields" if evidence_policy == "reviewed_only" else "catalog_record_not_independently_verified")
    result["display"] = {"story": result["story"], "status": result["status"]}
    result["translation"] = {"method": "local_translation_and_fixed_arabic_transitions" if language == "ar" else "original", "verified_by_human": False}
    return result
