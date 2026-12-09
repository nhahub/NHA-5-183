from pathlib import Path
from .common import keras_backend
from .paths import PROJECT_ROOT
from functools import lru_cache


import copy

import hashlib

import json

import re

def language_project_root():
    return PROJECT_ROOT


LANGUAGE_ROOT = language_project_root()

LANGUAGE_RESOURCES = LANGUAGE_ROOT / "Language"

TRANSLATORS = {}



MUSEUM_TERMS = {
    "New Kingdom": "الدولة الحديثة", "Old Kingdom": "الدولة القديمة", "Middle Kingdom": "الدولة الوسطى",
    "First Intermediate Period": "عصر الانتقال الأول", "Second Intermediate Period": "عصر الانتقال الثاني",
    "Third Intermediate Period": "عصر الانتقال الثالث", "Late Period": "العصر المتأخر",
    "Ptolemaic Period": "العصر البطلمي", "Tutankhamun": "توت عنخ آمون",
    "Ptah-Sokar-Osiris": "بتاح سوكر أوزير", "Ramesses": "رمسيس",
    "mummy": "المومياء", "lapis lazuli": "اللازورد", "obsidian": "السبج",
    "carnelian": "العقيق", "faience": "الفاينس", "quartzite": "الكوارتزيت"
}

ARABIC_LABELS = {
    "ok": "تم بنجاح", "answered": "تمت الإجابة", "not_found": "غير موجود",
    "possible_match": "تطابق محتمل؛ هوية القطعة غير مؤكدة", "exact_reference": "مطابقة لصورة مرجعية محفوظة",
    "ambiguous": "يلزم تحديد القطعة", "empty": "لا توجد نتائج", "insufficient_evidence": "المعلومات المتاحة غير كافية",
    "no_reference_images": "لا توجد صور مرجعية", "Date": "التاريخ", "Period": "العصر",
    "Material": "الخامة", "Museum": "المتحف", "Accession": "رقم التسجيل",
    "Artifact ID": "معرّف القطعة", "Explore Museum": "استكشف المتحف",
    "General background for this catalog type": "معلومات عامة عن هذا النوع من القطع",
    "Not found in our collection. Explore Museum.": "القطعة غير موجودة في مجموعتنا. استكشف المتحف.",
    "Not found in our museum collection": "القطعة غير موجودة في مجموعة المتحف",
    "We couldn't find a matching piece in our collection. Explore the museum to discover the artifacts available.": "لم نجد قطعة مطابقة في مجموعتنا. استكشف المتحف للتعرف على القطع المتاحة.",
    "Your photo resembles this museum object, but its identity is unconfirmed. This is the candidate's story, not a verified account of the uploaded object.": "صورتك تشبه هذه القطعة، لكن هويتها غير مؤكدة. القصة التالية تخص القطعة المرشحة، ولا تؤكد هوية القطعة في صورتك.",
    "Your image matches a stored reference file. This account describes that museum object; it does not authenticate a physical object.": "الصورة تطابق ملفًا مرجعيًا محفوظًا. المعلومات تخص القطعة المسجلة في المتحف، ولا تثبت أصالة أي قطعة مادية.",
    "There is not enough source information for a story under this evidence policy.": "لا توجد معلومات موثقة كافية لكتابة قصة وفق مستوى التحقق المختار.",
    "A fuller account of this object's purpose or discovery is not available in the selected evidence.": "المصادر المختارة لا تتضمن تفاصيل إضافية عن استخدام هذه القطعة أو اكتشافها.",
    "Catalog browsing suggestion; no popularity is assumed.": "اقتراح لاستكشاف مجموعة المتحف، وليس ترتيبًا حسب الشعبية.",
    "Stories describe collection matches only. A new photo gives a possible match, not authentication of an object.": "القصص تصف القطع المطابقة في مجموعة المتحف فقط. الصورة الجديدة تعطي تطابقًا محتملًا، ولا تُعد توثيقًا لأصالة القطعة.",
    "The exact object is unconfirmed.": "هوية القطعة المحددة غير مؤكدة.",
    "A face prepared for the afterlife": "وجه مُجهّز للعالم الآخر",
    "Golden burial mask of Tutankhamun": "قناع توت عنخ آمون الجنائزي الذهبي",
    "New Kingdom": "الدولة الحديثة", "Old Kingdom": "الدولة القديمة", "Middle Kingdom": "الدولة الوسطى",
    "Gold": "ذهب", "gold": "ذهب", "Wood": "خشب", "wood": "خشب", "Clay": "طين", "clay": "طين",
    "BC": "قبل الميلاد", "BC.": "قبل الميلاد.", "BCE": "قبل الميلاد", "BCE.": "قبل الميلاد.",
    "AD": "ميلادي", "AD.": "ميلادي.", "CE": "ميلادي", "CE.": "ميلادي."
}

def validate_language(language):
    if not isinstance(language, str) or language not in {"ar", "en"}:
        raise ValueError("language must be ar or en.")

def load_translator(source, target):
    validate_language(source)
    validate_language(target)
    if source == target:
        raise ValueError("Choose two different languages for translation.")
    pair = source + "-" + target
    folder = LANGUAGE_RESOURCES / ("en-ar-quality" if pair == "en-ar" else pair)
    cache_key = str(folder)
    if cache_key not in TRANSLATORS:
        import os
        import torch
        from transformers import MarianMTModel, MarianTokenizer
        torch.set_num_threads(min(8, os.cpu_count() or 4))
        if not (folder / "config.json").is_file():
            raise FileNotFoundError("Local translation model is missing: " + str(folder))
        tokenizer = MarianTokenizer.from_pretrained(folder, local_files_only=True)
        model = MarianMTModel.from_pretrained(folder, local_files_only=True).eval()
        TRANSLATORS[cache_key] = (tokenizer, model)
    return TRANSLATORS[cache_key]

def museum_term_cleanup(translated, original):
    parts = re.split(r"(https?://\S+)", translated)
    for term, arabic in MUSEUM_TERMS.items():
        pattern = r"(?<!\w)" + re.escape(term) + r"(?!\w)"
        if not re.search(pattern, original, re.I):
            continue
        for index, part in enumerate(parts):
            if not part.startswith(("http://", "https://")):
                parts[index] = re.sub(pattern, arabic, part, flags=re.I)
    return "".join(parts)


def translate_text(text, target="ar", source="en"):
    validate_language(source)
    validate_language(target)
    if not isinstance(text, str):
        raise ValueError("Translation input must be text.")
    if not text.strip() or source == target:
        return text
    if len(text) > 30000:
        raise ValueError("Translate one passage at a time, up to 30000 characters.")
    return _translate_text(text, target, source)


@lru_cache(maxsize=256)
def _translate_text(text, target, source):
    if source == "en" and target == "ar":
        period_prefix = "Period (museum record): "
        if text.startswith(period_prefix) and "\n" not in text:
            aliases = {key.casefold(): value for key, value in MUSEUM_TERMS.items()}
            aliases.update({"1st intermediate period": "عصر الانتقال الأول",
                            "2nd intermediate period": "عصر الانتقال الثاني",
                            "3rd intermediate period": "عصر الانتقال الثالث"})
            periods = []
            for part in text[len(period_prefix):].split("|"):
                name = part.strip().strip("<>").strip()
                if name:
                    periods.append(aliases.get(name.casefold()) or translate_text(name, target, source))
            if periods:
                return "العصر بحسب سجل المتحف: " + " / ".join(periods)
        figure = re.fullmatch(r"Figure of ([^\n]+)", text, re.I)
        if figure:
            subject = figure.group(1)
            return "تمثال " + (MUSEUM_TERMS.get(subject) or translate_text(subject, target, source))
        field_prefixes = {
            "Dynasty (museum record): ": "الأسرة بحسب سجل المتحف: ",
            "Date (museum record): ": "التاريخ بحسب سجل المتحف: ",
            "Museum (museum record): ": "المتحف بحسب سجل المتحف: ",
            "Findspot (museum record): ": "مكان الاكتشاف بحسب سجل المتحف: ",
            "Technique (museum record): ": "التقنية بحسب سجل المتحف: ",
            "Colour (museum record): ": "اللون بحسب سجل المتحف: ",
            "Associated deity (museum record): ": "المعبود المرتبط بحسب سجل المتحف: ",
            "Associated ruler (museum record): ": "الملك المرتبط بحسب سجل المتحف: ",
            "Catalog description (excerpt): ": "وصف السجل المتحفي (مقتطف): ",
        }
        for en_pref, ar_pref in field_prefixes.items():
            if text.startswith(en_pref) and "\n" not in text:
                rest = text[len(en_pref):].strip()
                return ar_pref + (MUSEUM_TERMS.get(rest) or translate_text(rest, target, source))
    if source == "en" and target == "ar" and text.startswith("Material (museum record): "):
        material = text.removeprefix("Material (museum record): ").strip()
        terms = {"clay": "طين", "pottery": "فخار", "wood": "خشب", "limestone": "حجر جيري",
                 "granite": "جرانيت", "bronze": "برونز", "faience": "فاينس", "gold": "ذهب",
                 "non organic": "غير عضوي", "organic": "عضوي", "natural compound": "مركّب طبيعي",
                 "man made material": "مادة مصنّعة", "rock": "صخر", "alloys": "سبائك",
                 "sandstone": "حجر رملي", "glaze": "طلاء زجاجي", "calcite/alabaster": "كالسيت/ألباستر",
                 "steatite/soap stone": "ستياتيت/حجر صابوني"}
        materials = []
        for part in material.split("|"):
            levels = [term.strip() for term in part.split(":") if term.strip()]
            if levels and all(term.casefold() in terms for term in levels):
                materials.append(" – ".join(terms[term.casefold()] for term in levels))
            elif part.strip():
                materials.append(translate_text(part.strip(), target, source))
        return "الخامة بحسب سجل المتحف: " + "؛ ".join(materials)
    if target == "ar" and text.strip() in ARABIC_LABELS:
        return ARABIC_LABELS[text.strip()]
    if source == "en" and target == "ar":
        reviewed_path = LANGUAGE_RESOURCES / "reviewed_arabic.json"
        if reviewed_path.is_file():
            reviewed = json.loads(reviewed_path.read_text(encoding="utf-8"))
            source_hash = hashlib.sha256(text.encode("utf-8")).hexdigest()
            if source_hash in reviewed["passages"]:
                passage = reviewed["passages"][source_hash]
                if passage["source_text"] == text:
                    return museum_term_cleanup(passage["translation"], text)
            if "\n" not in text:
                sentences = re.split(r"(?<=[.!?])\s+", text.strip())
                if len(sentences) > 1 and any(hashlib.sha256(s.encode("utf-8")).hexdigest() in reviewed["passages"] for s in sentences):
                    return " ".join(translate_text(s, target, source) for s in sentences)
    if source == "ar" and not re.search(r"[\u0600-\u06ff]", text):
        return text
    if "\n" in text:
        paragraphs = re.split(r"(\n+)", text)
        translated = "".join(part if not part.strip() else translate_text(part, target, source) for part in paragraphs)
        return translated
    if source == "en" and target == "ar":
        prefixes = {"Meet ": "تعرّف على ", "Possible match: ": "تطابق محتمل: ",
                    "Likely subject: ": "موضوع محتمل: ", "Possible object type: ": "نوع القطعة المحتمل: ",
                    "Recorded period: ": "العصر المسجل: ",
                    "Recorded date: ": "التاريخ المسجل: ", "Recorded dynasty: ": "الأسرة المسجلة: ",
                    "Recorded material: ": "الخامات المسجلة: ", "Recorded civilization: ": "الحضارة المسجلة: "}
        for prefix, label in prefixes.items():
            if text.startswith(prefix):
                value = text[len(prefix):].strip().rstrip(".")
                translated = label + translate_text(value, target, source) + "."
                return translated
    import torch
    tokenizer, model = load_translator(source, target)
    parts = re.split(r"(https?://\S+|\b(?:gem_|GEM_|BM_|MET_)[A-Za-z0-9_]+\b|\d+(?:[–-]\d+)?|\n+)", text)
    result = []
    for part in parts:
        if target == "ar" and part.strip() in ARABIC_LABELS:
            result.append(ARABIC_LABELS[part.strip()])
            continue
        if not re.search(r"[A-Za-z\u0621-\u064a]", part) or re.fullmatch(r"https?://\S+|(?:gem_|GEM_|BM_|MET_)[A-Za-z0-9_]+|\n+", part):
            result.append(part)
            continue
        sentences = re.split(r"(?<=[.!?؟])\s+", part.strip())
        for sentence in sentences:
            token_ids = tokenizer.encode(sentence, add_special_tokens=False)
            for start in range(0, len(token_ids), 180):
                chunk = tokenizer.decode(token_ids[start:start + 180], skip_special_tokens=True)
                if target == "ar":
                    chunk = ">>ara<< " + chunk
                inputs = tokenizer(chunk, return_tensors="pt")
                with torch.inference_mode():
                    output = model.generate(**inputs, max_new_tokens=300, max_length=None, num_beams=2, do_sample=False, no_repeat_ngram_size=4)
                translated = tokenizer.decode(output[0], skip_special_tokens=True).strip()
                if not translated:
                    raise RuntimeError("The local translation model returned empty text.")
                words = re.findall(r"\w+", translated)
                if len(words) > 16 and len(set(words)) < len(words) / 4:
                    raise RuntimeError("Repeated translation output detected. Review the original text before displaying it.")
                result.append(translated)
    translated = " ".join(result).replace(" \n ", "\n")
    if target == "en":
        period_aliases = [("الدولة الحديثة", "modern state|modern country|modern kingdom|new state|new kingdom", "New Kingdom"),
                          ("الدولة القديمة", "old state|old country|ancient state|old kingdom", "Old Kingdom"),
                          ("الدولة الوسطى", "middle state|middle country|middle kingdom", "Middle Kingdom")]
        for arabic, aliases, english in period_aliases:
            if arabic in text:
                translated = re.sub(aliases, english, translated, flags=re.I)
    else:
        aliases = {"New Kingdom": {"المملكة الجديدة": "الدولة الحديثة"},
                   "Old Kingdom": {"المملكة القديمة": "الدولة القديمة"},
                   "Middle Kingdom": {"المملكة الوسطى": "الدولة الوسطى"},
                   "Tutankhamun": {"توتنكهامون": "توت عنخ آمون", "توتنخامون": "توت عنخ آمون", "توتنكامون": "توت عنخ آمون", "توتانخامون": "توت عنخ آمون"}}
        for term, names in aliases.items():
            if term.casefold() in text.casefold():
                for name, corrected in names.items():
                    translated = translated.replace(name, corrected)
    if source == "en" and target == "ar":
        translated = museum_term_cleanup(translated, text)
    number_map = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")
    if re.findall(r"\d+", text.translate(number_map)) != re.findall(r"\d+", translated.translate(number_map)):
        raise ValueError("Translation changed a number. Keep the original text and review this passage.")
    return translated

def localized_result(result, language="en"):
    validate_language(language)
    output = copy.deepcopy(result)
    presentation = {}
    for key in ["title", "answer", "notice"]:
        if isinstance(result.get(key), str):
            presentation[key] = translate_text(result[key], language)
    story = result.get("story")
    if isinstance(story, str):
        presentation["story"] = translate_text(story, language)
    elif isinstance(story, dict):
        shown = copy.deepcopy(story)
        for key in ["title", "notice"]:
            if shown.get(key):
                shown[key] = translate_text(shown[key], language)
        shown["paragraphs"] = [translate_text(text, language) for text in story.get("paragraphs", [])]
        for fact in shown.get("facts", []):
            if fact["label"] != "Accession":
                fact["value"] = translate_text(fact["value"], language)
            fact["label"] = translate_text(fact["label"], language)
        if shown.get("background"):
            if shown["background"].get("title"):
                shown["background"]["title"] = translate_text(shown["background"]["title"], language)
            shown["background"]["paragraphs"] = [translate_text(text, language) for text in shown["background"].get("paragraphs", [])]
        presentation["story"] = shown
    if "results" in result:
        presentation["results"] = copy.deepcopy(result["results"])
        for item in presentation["results"]:
            for key in ["title", "reason"]:
                if isinstance(item.get(key), str):
                    item[key] = translate_text(item[key], language)
    status = result.get("status", result.get("collection_status", ""))
    presentation["status"] = ARABIC_LABELS.get(status, status) if language == "ar" else status
    output["display"] = presentation
    output["language"] = language
    output["translation"] = {"method": "local_opus_mt_labels_and_reviewed_passages" if language == "ar" else "original",
                             "source_language": "en", "verified_by_human": False,
                             "original_fields_preserved": True}
    return output

import numpy as np

INTENT_LABELS = ["material", "period", "overview", "other"]

ARC_INTENT_LABELS = ["material", "period", "overview", "other", "dynasty", "date", "museum", "dimensions", "findspot"]

ARABIC_INTENT_MODEL = None

ARABIC_INTENT_WORDS = None

ARABIC_INTENT_ARC = None

def normalize_arabic(text):
    text = re.sub(r"[\u064b-\u065f\u0670ـ]", "", str(text))
    text = text.translate(str.maketrans("أإآىة٠١٢٣٤٥٦٧٨٩", "ااايه0123456789"))
    return " ".join(re.findall(r"[\u0621-\u064a0-9]+", text))

def stem_arabic_word(word):
    for pref in ("وال", "بال", "كال", "فال", "لل", "ال"):
        if word.startswith(pref) and len(word) - len(pref) >= 3:
            word = word[len(pref):]
            break
    for suf in ("هما", "كم", "هم", "ها", "ات", "ين", "ون", "يه", "ه", "ي"):
        if word.endswith(suf) and len(word) - len(suf) >= 3:
            word = word[:-len(suf)]
            break
    return word

import torch
from torch import nn

class ArabicAttentionPool(nn.Module):
    def __init__(self, channels):
        super().__init__()
        self.attn = nn.Sequential(
            nn.Linear(channels, channels // 2),
            nn.Tanh(),
            nn.Linear(channels // 2, 1),
        )

    def forward(self, x, mask):
        scores = self.attn(x).squeeze(-1).masked_fill(~mask, -1e9)
        weights = torch.softmax(scores, dim=-1)
        weights = torch.where(mask, weights, torch.zeros_like(weights))
        weights = weights / weights.sum(dim=-1, keepdim=True).clamp_min(1e-6)
        return torch.bmm(weights.unsqueeze(1), x).squeeze(1)

class ArabicIntentNet(nn.Module):
    def __init__(self, word_vocab_size, char_vocab_size, num_classes=9):
        super().__init__()
        self.word_emb = nn.Embedding(word_vocab_size, 32, padding_idx=0)
        self.conv1 = nn.Conv1d(32, 24, kernel_size=1)
        self.conv2 = nn.Conv1d(32, 24, kernel_size=2, padding=1)
        self.conv3 = nn.Conv1d(32, 24, kernel_size=3, padding=1)
        self.seq_norm = nn.LayerNorm(72)
        self.attn_pool = ArabicAttentionPool(72)
        self.char_bag = nn.EmbeddingBag(char_vocab_size, 40, mode="mean", padding_idx=0)
        self.char_norm = nn.LayerNorm(40)
        self.drop = nn.Dropout(0.30)
        self.stem = nn.Sequential(
            nn.Linear(72 * 2 + 40, 64),
            nn.LayerNorm(64),
            nn.GELU(),
        )
        self.gate = nn.Linear(64, 64)
        self.res = nn.Sequential(
            nn.LayerNorm(64),
            nn.Linear(64, 64),
            nn.GELU(),
            nn.Dropout(0.25),
            nn.Linear(64, 64),
        )
        self.head = nn.Linear(64, num_classes)
        self.register_buffer("temperature", torch.ones(1))

    def forward(self, word_ids, char_ids, char_offsets):
        seq_len = word_ids.shape[1]
        mask = word_ids != 0
        emb = self.drop(self.word_emb(word_ids)).transpose(1, 2)
        c1 = self.conv1(emb)[:, :, :seq_len]
        c2 = self.conv2(emb)[:, :, :seq_len]
        c3 = self.conv3(emb)[:, :, :seq_len]
        conv = nn.functional.gelu(self.seq_norm(torch.cat([c1, c2, c3], dim=1).transpose(1, 2)))
        attn_f = self.attn_pool(conv, mask)
        max_f = conv.masked_fill(~mask.unsqueeze(-1), -1e4).max(dim=1).values
        max_f = torch.where(mask.any(dim=1, keepdim=True), max_f, torch.zeros_like(max_f))
        char_f = nn.functional.gelu(self.char_norm(self.char_bag(char_ids, char_offsets)))
        h = self.stem(self.drop(torch.cat([attn_f, max_f, char_f], dim=-1)))
        h = h + self.res(h * torch.sigmoid(self.gate(h)))
        return self.head(h) / self.temperature.clamp_min(0.1)

def load_arabic_intent_arc():
    global ARABIC_INTENT_ARC
    if ARABIC_INTENT_ARC is not None:
        return ARABIC_INTENT_ARC
    arc_path = LANGUAGE_RESOURCES / "intent_arc" / "best.pt"
    if not arc_path.is_file():
        return None
    saved = torch.load(arc_path, map_location="cpu", weights_only=True)
    net = ArabicIntentNet(len(saved["word_vocab"]), len(saved["char_vocab"]), len(saved["labels"]))
    net.load_state_dict(saved["state_dict"])
    net.eval()
    ARABIC_INTENT_ARC = {
        "model": net,
        "word_vocab": saved["word_vocab"],
        "char_vocab": saved["char_vocab"],
        "labels": saved["labels"],
        "max_words": int(saved.get("max_words", 18)),
        "threshold": float(saved.get("routing_threshold", 0.75)),
    }
    return ARABIC_INTENT_ARC

def intent_features(questions, vocabulary):
    features = np.zeros((len(questions), len(vocabulary)), dtype=np.float32)
    for row, question in enumerate(questions):
        for word in normalize_arabic(question).split():
            if word in vocabulary:
                features[row, vocabulary[word]] = 1
    return features

def arabic_intent(question):
    global ARABIC_INTENT_MODEL, ARABIC_INTENT_WORDS
    english_map = {
        "material": "What material is this artifact made of?",
        "period": "Which period is this artifact from?",
        "overview": "Tell me about this artifact using the museum record.",
        "dynasty": "Which dynasty is this artifact from?",
        "date": "What is the date of this artifact?",
        "museum": "Which museum holds this artifact?",
        "dimensions": "What are the dimensions of this artifact?",
        "findspot": "Where was this artifact discovered?",
    }
    arc = load_arabic_intent_arc()
    if arc is not None:
        norm = normalize_arabic(question)
        words = norm.split()
        max_w = arc["max_words"]
        w_ids = np.zeros((1, max_w), dtype=np.int64)
        for j, w in enumerate(words[:max_w]):
            w_ids[0, j] = arc["word_vocab"].get(stem_arabic_word(w), 1)
        pad = "<" + norm + ">"
        c_ids = [arc["char_vocab"].get(pad[k:k + n_len], 1) for n_len in (2, 3, 4) for k in range(max(0, len(pad) - n_len + 1))]
        if not c_ids:
            c_ids = [1]
        with torch.inference_mode():
            logits = arc["model"](
                torch.tensor(w_ids, dtype=torch.long),
                torch.tensor(c_ids, dtype=torch.long),
                torch.tensor([0], dtype=torch.long),
            )
            probs = torch.softmax(logits, dim=-1)[0].numpy()
        best = int(np.argmax(probs))
        label = arc["labels"][best]
        conf = float(probs[best])
        blocked = {"لماذا", "ليه", "كيف", "ازاي", "قارن", "هل", "ليس", "لا", "لكن", "و", "ثم", "مش", "بدون", "الفرق", "وريني", "اعرض", "ابحث"}
        direct = bool(words) and label != "other" and not blocked.intersection(words) and conf >= arc["threshold"]
        return {"intent": label, "confidence": conf, "direct_question": english_map.get(label) if direct else None}
    import os
    os.environ["KERAS_BACKEND"] = "torch"
    import keras
    folder = LANGUAGE_RESOURCES / "intent"
    if ARABIC_INTENT_MODEL is None:
        settings = json.loads((folder / "settings.json").read_text(encoding="utf-8"))
        ARABIC_INTENT_WORDS = settings["vocabulary"]
        ARABIC_INTENT_MODEL = keras.models.load_model(folder / "best.keras", compile=False, safe_mode=True)
    values = ARABIC_INTENT_MODEL.predict(intent_features([question], ARABIC_INTENT_WORDS), verbose=0)[0]
    best = int(np.argmax(values))
    words = normalize_arabic(question).split()
    blocked = {"لماذا", "ليه", "كيف", "ازاي", "قارن", "هل", "ليس", "لا", "لكن", "اين", "فين", "و", "ثم"}
    known = all(word in ARABIC_INTENT_WORDS for word in words)
    direct = bool(words) and known and not blocked.intersection(words) and float(values[best]) >= 0.85
    label = INTENT_LABELS[best]
    return {"intent": label, "confidence": float(values[best]),
            "direct_question": english_map.get(label) if direct else None}

def standard_arabic_question(question):
    question = re.sub(r"^([^؟،?!]+?)\s+ماسك\s+[إا]يه\b", r"ماذا يحمل \1", question)
    question = re.sub(r"^([^؟،?!]+?)\s+بتطلب\s+[إا]يه\b", r"ماذا تطلب \1", question)
    question = re.sub(r"^كان\s+(.+?)\s+شغال\s+[إا]يه\b", r"ما مهنة \1", question)
    question = re.sub(r"ومكتوب عليه\s+[إا]يه\b", "وما المكتوب عليه", question)
    words = {"الراجل": "الرجل", "ماسك": "يحمل", "إيده": "يده", "ايده": "يده",
             "مين": "من", "إيه": "ماذا", "ايه": "ماذا", "فين": "أين",
             "إمتى": "متى", "امتى": "متى", "إزاي": "كيف", "ازاي": "كيف",
             "ليه": "لماذا", "بتاعة": "الخاصة بـ", "بتاع": "الخاص بـ",
             "معمول من": "مصنوع من", "معمولة من": "مصنوعة من",
             "اتلاقت": "عُثر عليها", "اتلقت": "عُثر عليها",
             "بتطلب": "تطلب", "مكتوب عليه": "منقوش عليه", "شغال إيه": "يعمل في أي مهنة",
             "شغال ايه": "يعمل في أي مهنة", "ما لونا": "ما اللونان اللذان يميزان"}
    pattern = r"(?<!\w)(" + "|".join(sorted(words, key=len, reverse=True)) + r")(?!\w)"
    return re.sub(pattern, lambda match: words[match.group()], question)

def english_question(question, artifact_id=None):
    if not re.search(r"[\u0600-\u06ff]", question):
        return question, "original"
    if artifact_id:
        intent = arabic_intent(question)
        if intent["direct_question"]:
            return intent["direct_question"], "trained_arabic_intent"
    return translate_text(standard_arabic_question(question), "en", "ar"), "local_translation"


def train_arabic_intent(output_folder, epochs=100):
    import torch
    keras = keras_backend()
    folder = Path(output_folder)
    if folder.exists():
        raise FileExistsError("Choose a new output folder.")
    if type(epochs) is not int or epochs < 1:
        raise ValueError("epochs must be a positive integer")
    examples = json.loads((LANGUAGE_RESOURCES / "intent/examples.json").read_text(encoding="utf-8"))
    keras.utils.set_random_seed(56)
    torch.set_num_threads(2)
    def split_examples(groups):
        texts, labels = [], []
        for name in INTENT_LABELS:
            for text in groups[name]:
                texts.append(text)
                labels.append(INTENT_LABELS.index(name))
        return texts, np.array(labels)

    train_text, train_y = split_examples(examples["train"])
    val_text, val_y = split_examples(examples["validation"])
    test_text, test_y = split_examples(examples["test"])
    for left, right in [(train_text, val_text), (train_text, test_text), (val_text, test_text)]:
        assert not set(map(normalize_arabic, left)) & set(map(normalize_arabic, right))
    words = sorted({word for text in train_text for word in normalize_arabic(text).split()})
    vocabulary = {word: index for index, word in enumerate(words)}
    x_train = intent_features(train_text, vocabulary)
    x_val = intent_features(val_text, vocabulary)
    model = keras.Sequential([keras.Input(shape=(len(words),)), keras.layers.Dense(24, activation="relu"),
                              keras.layers.Dropout(0.1), keras.layers.Dense(4, activation="softmax")])
    model.compile(optimizer=keras.optimizers.Adam(0.01), loss="sparse_categorical_crossentropy", metrics=["accuracy"])
    folder.mkdir(parents=True)
    history = model.fit(x_train, train_y, validation_data=(x_val, val_y), epochs=epochs, batch_size=16, verbose=0,
        callbacks=[keras.callbacks.ModelCheckpoint(str(folder / "best.keras"), save_best_only=True),
                   keras.callbacks.EarlyStopping(patience=12, restore_best_weights=True)])
    settings = {"vocabulary": vocabulary, "labels": INTENT_LABELS, "seed": 56,
                "architecture": [len(words), 24, 4], "routing_threshold": 0.85,
                "dataset_origin": "Small authored examples, not an independent Arabic benchmark.", "deployment": "not_performed"}
    (folder / "settings.json").write_text(json.dumps(settings, ensure_ascii=False, indent=2), encoding="utf-8")
    (folder / "examples.json").write_text(json.dumps(examples, ensure_ascii=False, indent=2), encoding="utf-8")
    (folder / "history.json").write_text(json.dumps(history.history, indent=2), encoding="utf-8")
    return settings
