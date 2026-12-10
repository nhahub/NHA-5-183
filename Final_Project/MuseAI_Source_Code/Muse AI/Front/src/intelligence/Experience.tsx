import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  Clock,
  Compass,
  Cuboid,
  Download,
  ImagePlus,
  LoaderCircle,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Brand } from "../components/Brand";
import { artifacts, populatedHalls, hallCount } from "../data/museum";
import type { Artifact, Lang } from "../data/types";
import { readProgress, saveProgress } from "../services/progress";
import type {
  Grade,
  Interest,
  LearningQuiz,
  Preferences,
  Recognition,
  Source,
  Tour,
} from "./contracts";
import { mlCollection, museumApi, serviceMode } from "./client";
import { rankCollection, safeSourceUrl } from "./logic";
import { readPreferences, savePreferences, track } from "./telemetry";
import GuidePanel, { PhotoReading, SourceLinks } from "./GuidePanel";
import { exhibitName } from "../data/exhibitNames";
import Insights from "./Insights";
import CatalogPanel from "./CatalogPanel";
import "./experience.css";

type View = "discover" | "tour" | "learn" | "insights";
export default function Experience() {
  const [lang, setLang] = useState<Lang>(() => {
    try {
      return localStorage.getItem("museai.lang") === "en" ? "en" : "ar";
    } catch {
      return "en";
    }
  });
  const t = (en: string, ar: string) => (lang === "ar" ? ar : en);
  const [view, setView] = useState<View>(
    window.location.pathname.startsWith("/insights") ? "insights" : new URLSearchParams(location.search).get("view") === "learn" ? "learn" : "discover",
  );
  const [selected, setSelected] = useState<Artifact>(
    () =>
      artifacts.find(
        (a) => a.id === new URLSearchParams(location.search).get("artifact"),
      ) ?? artifacts[0],
  );
  const [hasSelection, setHasSelection] = useState(
    () => artifacts.some(a => a.id === new URLSearchParams(location.search).get("artifact")),
  );
  const [viewed, setViewed] = useState<string[]>(
    () => readProgress().discovered,
  );
  const [prefs, setPrefs] = useState<Preferences>(readPreferences);
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState("");
  const [collectionHall, setCollectionHall] = useState("");
  const [photo, setPhoto] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [uploadUrl, setUploadUrl] = useState("");
  const [uploadName, setUploadName] = useState("");
  const [catalogItem, setCatalogItem] = useState<{ artifactId: string; title: string } | null>(null);
  const [recognition, setRecognition] = useState<Recognition | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [tour, setTour] = useState<Tour | null>(null);
  const [tourIndex, setTourIndex] = useState<number | null>(null);
  const [tourFinished, setTourFinished] = useState(false);
  const [quiz, setQuiz] = useState<LearningQuiz | null>(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [choice, setChoice] = useState<number | null>(null);
  const [grade, setGrade] = useState<Grade | null>(null);
  const [score, setScore] = useState(0);
  const [finished, setFinished] = useState(false);
  const [visitStory, setVisitStory] = useState<{ story: string; sources: Source[] } | null>(null);
  const request = useRef<AbortController | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const uploadBlob = useRef("");
  const clickedStops = useRef(new Set<string>());
  const lastView = useRef("");
  const latestLang = useRef(lang);
  latestLang.current = lang;
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    try {
      localStorage.setItem("museai.lang", lang);
    } catch {}
    document.title = "MuseAI | Discover Ancient Egypt";
  }, [lang]);
  useEffect(() => {
    savePreferences(prefs);
  }, [prefs]);
  useEffect(
    () => () => {
      request.current?.abort();
      if (uploadBlob.current) URL.revokeObjectURL(uploadBlob.current);
    },
    [],
  );
  useEffect(() => {
    if (!(view === "discover" && hasSelection) && !(view === "tour" && tourIndex !== null)) return;
    if (lastView.current !== selected.id) {
      lastView.current = selected.id;
      track({
        kind: "artifact_view",
        artifactId: selected.id,
        language: latestLang.current,
      });
      const p = readProgress();
      if (!p.discovered.includes(selected.id)) {
        p.discovered.push(selected.id);
        saveProgress(p);
      }
      setViewed([...p.discovered]);
    }
    let started = Date.now();
    let visibleMs = 0;
    const visibility = () => {
      if (document.visibilityState === "hidden") {
        visibleMs += Date.now() - started;
      } else started = Date.now();
    };
    document.addEventListener("visibilitychange", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      if (document.visibilityState !== "hidden")
        visibleMs += Date.now() - started;
      const seconds = Math.round(visibleMs / 1000);
      if (seconds > 1)
        track({
          kind: "artifact_dwell",
          artifactId: selected.id,
          value: seconds,
        });
    };
  }, [selected.id, view, tourIndex, hasSelection]);
  function switchView(next: View) {
    request.current?.abort();
    setBusy("");
    setError("");
    if (next === "tour" && tour && tourIndex !== null) {
      const a = artifacts.find(
        (a) => a.id === tour.stops[tourIndex]?.artifactId,
      );
      if (a) chooseArtifact(a);
    }
    setView(next);
  }
  function changeLanguage() {
    request.current?.abort();
    setBusy("");
    setError("");
    setTour(null);
    setTourIndex(null);
    setQuiz(null);
    setFinished(false);
    setVisitStory(null);
    setLang(lang === "ar" ? "en" : "ar");
  }
  function chooseArtifact(a: Artifact, recommendation = false) {
    if (recommendation)
      track({
        kind: "recommendation_click",
        artifactId: a.id,
        mode: serviceMode,
      });
    setCatalogItem(null);
    setHasSelection(true);
    setSelected(a);
    setPhoto(0);
    setZoom(1);
  }
  function selectCatalog(item: {artifactId: string; title: string} | null) {
    const object = artifacts.find(a => a.id === item?.artifactId);
    if (object) chooseArtifact(object);
    else setHasSelection(false);
    setCatalogItem(item);
  }
  function controller(task: string) {
    request.current?.abort();
    const c = new AbortController();
    request.current = c;
    setBusy(task);
    setError("");
    return c;
  }
  function finishRequest(c: AbortController) {
    if (request.current === c) setBusy("");
  }
  function fail(c: AbortController, en: string, ar: string) {
    if (!c.signal.aborted) setError(t(en, ar));
  }
  function updatePreferences(p: Preferences) {
    request.current?.abort();
    setBusy("");
    setPrefs(p);
    setTour(null);
    setTourIndex(null);
    setTourFinished(false);
    setQuiz(null);
    setFinished(false);
  }
  async function identify(file?: File) {
    if (!file) return;
    request.current?.abort();
    setBusy("");
    setRecognition(null);
    setHasSelection(false);
    setCatalogItem(null);
    setError("");
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      !file.size ||
      file.size > 10 * 1024 * 1024
    ) {
      if (uploadBlob.current) URL.revokeObjectURL(uploadBlob.current);
      uploadBlob.current = "";
      setUploadUrl("");
      setError(
        t(
          "Choose a JPG, PNG, or WebP image under 10 MB.",
          "اختر صورة JPG أو PNG أو WebP بحجم أقل من ١٠ ميجابايت.",
        ),
      );
      return;
    }
    if (uploadBlob.current) URL.revokeObjectURL(uploadBlob.current);
    uploadBlob.current = URL.createObjectURL(file);
    setUploadUrl(uploadBlob.current);
    setUploadName(file.name);
    const c = controller("vision");
    try {
      const result = await museumApi.recognize(file, c.signal, lang);
      if (c.signal.aborted) return;
      setRecognition(result);
      const first = result.candidates[0];
      if (result.status === "identified" && first) selectCatalog({artifactId:first.artifactId, title:first.title ?? first.artifactId});
      track({
        kind: "recognition",
        status: result.status,
        mode: serviceMode,
        language: lang,
      });
    } catch {
      fail(
        c,
        "We couldn't identify this image. Try another image or select a record below.",
        "تعذر تحديد هذه الصورة. جرّب صورة أخرى أو اختر قطعة من المجموعة.",
      );
    } finally {
      finishRequest(c);
    }
  }
  async function generateTour() {
    const c = controller("tour");
    setTour(null);
    setTourIndex(null);
    setTourFinished(false);
    clickedStops.current.clear();
    try {
      const r = await museumApi.tour(prefs, viewed, lang, c.signal);
      if (c.signal.aborted) return;
      setTour(r);
      track({
        kind: "tour_generated",
        value: r.stops.length,
        mode: serviceMode,
      });
      r.stops.forEach((s) =>
        track({
          kind: "recommendation_impression",
          artifactId: s.artifactId,
          mode: serviceMode,
        }),
      );
    } catch {
      fail(
        c,
        "The tour couldn't be prepared. Check the service and try again.",
        "تعذر تجهيز الجولة. راجع الخدمة وحاول مجددًا.",
      );
    } finally {
      finishRequest(c);
    }
  }
  function startStop(index: number) {
    if (!tour) return;
    if (index >= tour.stops.length) {
      setTourFinished(true);
      setTourIndex(null);
      return;
    }
    const a = artifacts.find((a) => a.id === tour.stops[index].artifactId);
    if (!a) return;
    setTourIndex(index);
    setTourFinished(false);
    if (!clickedStops.current.has(a.id)) {
      track({
        kind: "recommendation_click",
        artifactId: a.id,
        mode: serviceMode,
      });
      clickedStops.current.add(a.id);
    }
    chooseArtifact(a);
  }
  async function generateQuiz(adaptive = false) {
    const prevId = adaptive && quiz ? quiz.id : undefined;
    const c = controller("quiz");
    setQuiz(null);
    setFinished(false);
    setChoice(null);
    setGrade(null);
    setScore(0);
    setQuestionIndex(0);
    try {
      const eligibleViewed = viewed.filter((id) => artifacts.some((a) => a.id === id));
      const ids = eligibleViewed.length ? eligibleViewed : viewed;
      const q = await museumApi.quiz(ids, prefs.level, lang, c.signal, prevId);
      if (!c.signal.aborted) {
        setQuiz(q);
        if (q.level && q.level !== prefs.level) {
          setPrefs((p) => ({ ...p, level: q.level! }));
        }
      }
    } catch {
      fail(
        c,
        "The quiz couldn't be prepared. Your discoveries are saved; try again.",
        "تعذر تجهيز الاختبار. اكتشافاتك محفوظة؛ حاول مجددًا.",
      );
    } finally {
      finishRequest(c);
    }
  }
  async function generateVisitStory() {
    if (!viewed.length) return;
    const c = controller("story");
    setVisitStory(null);
    try {
      const s = await museumApi.story(viewed, lang, c.signal);
      if (!c.signal.aborted) setVisitStory(s);
    } catch {
      fail(
        c,
        "The visit story couldn't be prepared right now. Please try again.",
        "تعذر تجهيز قصة الزيارة الآن. حاول مجددًا.",
      );
    } finally {
      finishRequest(c);
    }
  }
  async function checkAnswer() {
    if (!quiz || choice === null || grade || busy) return;
    const c = controller("grade");
    const q = quiz.questions[questionIndex];
    try {
      const result = await museumApi.grade(quiz.id, q, choice, lang, c.signal);
      if (c.signal.aborted) return;
      setGrade(result);
      if (result.correct) setScore((s) => s + 1);
      track({
        kind: "quiz_answer",
        artifactId: q.artifactId,
        language: lang,
        status: result.correct ? "correct" : "incorrect",
        mode: serviceMode,
      });
    } catch {
      fail(
        c,
        "The answer couldn't be checked. Retry without changing your selection.",
        "تعذر مراجعة الإجابة. حاول مجددًا مع الاحتفاظ باختيارك.",
      );
    } finally {
      finishRequest(c);
    }
  }
  function nextQuestion() {
    if (!quiz) return;
    if (questionIndex === quiz.questions.length - 1) {
      setFinished(true);
      const p = readProgress();
      p.score = Math.round((score * 100) / quiz.questions.length);
      saveProgress(p);
    } else {
      setQuestionIndex((i) => i + 1);
      setChoice(null);
      setGrade(null);
    }
  }
  const guideObject = catalogItem ? {id: catalogItem.artifactId, name: catalogItem.title} : hasSelection ? selected : null;
  const filtered = artifacts.filter(
    (a) =>
      (!period || a.period === period) &&
      (!collectionHall || a.hall === collectionHall) &&
      `${exhibitName(a, lang)} ${exhibitName(a, lang)} ${a.id} ${a.category} ${a.dynasty} ${a.material} ${a.description}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const related =
    recognition?.similar ??
    rankCollection(mlCollection, prefs, viewed, selected)
      .slice(0, 3)
      .map((a) => ({ artifactId: a.id }));
  const interests: { id: Interest; en: string; ar: string }[] = [
    {
      id: "daily-life",
      en: "People & daily life",
      ar: "الناس والحياة اليومية",
    },
    { id: "royalty", en: "Kings & queens", ar: "الملوك والملكات" },
    {
      id: "beliefs",
      en: "Beliefs & afterlife",
      ar: "المعتقدات والحياة الأخرى",
    },
    { id: "craft", en: "Art & craftsmanship", ar: "الفن والحِرف" },
  ];
  const tabs: { id: View; en: string; ar: string }[] = [
    { id: "discover", en: "Discover", ar: "اكتشف" },
    { id: "tour", en: "Your tour", ar: "جولتك" },
    { id: "learn", en: "Test your knowledge", ar: "اختبر معلوماتك" },
    { id: "insights", en: "Insights", ar: "التحليلات" },
  ];
  const levelSelect = (
    <label className="mi-field">
      <span>{t("Explanation depth", "تفصيل الشرح")}</span>
      <select
        value={prefs.level}
        onChange={(e) =>
          updatePreferences({
            ...prefs,
            level: e.target.value as Preferences["level"],
          })
        }
      >
        {["simple", "normal", "detailed"].map((l, i) => (
          <option key={l} value={l}>
            {lang === "ar"
              ? ["مبسط", "عادي", "تفصيلي"][i]
              : ["Simple", "Normal", "Detailed"][i]}
          </option>
        ))}
      </select>
    </label>
  );
  const artifactSurface = (
    <div className="mi-artifact-surface">
      <div className="mi-object-heading">
        <span>{selected.id}</span>
        <a href={`/?artifact=${selected.id}`}>
          <Cuboid size={16} />
          {t("Open in 3D museum", "افتح في المتحف ثلاثي الأبعاد")} ↗
        </a>
      </div>
      <div className="mi-object-image">
        <img
          src={selected.images[photo]?.url ?? selected.images[0].url}
          alt={exhibitName(selected, lang)}
          style={{ transform: `scale(${zoom})` }}
        />
        <span className="mi-photo-label">
          {t("Original artifact photograph", "صورة القطعة الأصلية")}
        </span>
        <div className="mi-zoom">
          <button
            aria-label={t("Zoom out", "تصغير")}
            onClick={() => setZoom((z) => Math.max(1, z - 0.25))}
            disabled={zoom === 1}
          >
            <ZoomOut size={18} />
          </button>
          <span>{Math.round(zoom * 100)}%</span>
          <button
            aria-label={t("Zoom in", "تكبير")}
            onClick={() => setZoom((z) => Math.min(2, z + 0.25))}
            disabled={zoom === 2}
          >
            <ZoomIn size={18} />
          </button>
        </div>
      </div>
      <div className="mi-object-thumbs">
        {selected.images.map((image, i) => (
          <button
            key={image.url}
            aria-label={`${t("View", "منظور")} ${image.view}`}
            aria-pressed={photo === i}
            onClick={() => {
              setPhoto(i);
              setZoom(1);
            }}
          >
            <img src={image.url} alt={image.view} />
          </button>
        ))}
      </div>
      <div className="mi-object-copy">
        <span className="mi-label">{selected.period}</span>
        <h2>{exhibitName(selected, lang)}</h2>
        <p>{selected.date}</p>
        <dl>
          <div>
            <dt>{t("Material", "المادة")}</dt>
            <dd>{selected.material}</dd>
          </div>
          <div>
            <dt>{t("Dynasty", "الأسرة")}</dt>
            <dd>{selected.dynasty || "—"}</dd>
          </div>
        </dl>
        <details>
          <summary>
            {t("Read the collection record", "اقرأ سجل القطعة")}
          </summary>
          <p>{selected.description}</p>
          <a
            href={safeSourceUrl(selected.sourceUrl) ?? undefined}
            target="_blank"
            rel="noreferrer"
          >
            {selected.source} ↗
          </a>
        </details>
      </div>
    </div>
  );
  return (
    <main className="mi" dir={lang === "ar" ? "rtl" : "ltr"}>
      <header className="mi-header">
        <a href="/" aria-label="MuseAI home">
          <Brand />
        </a>
        <nav aria-label={t("Experience navigation", "التنقل")}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              className={view === tab.id ? "active" : ""}
              aria-current={view === tab.id ? "page" : undefined}
              onClick={() => switchView(tab.id)}
            >
              {t(tab.en, tab.ar)}
            </button>
          ))}
        </nav>
        <button className="mi-language" onClick={changeLanguage}>
          {lang === "ar" ? "English" : "العربية"}
        </button>
        <a href="/museum" className="mi-museum-link">
          <Cuboid size={18} />
          {t("Museum", "المتحف")}
        </a>
      </header>
      <div className="mi-mode">
        <span className="mi-dot" />
        {serviceMode === "demo"
          ? t(
              "Preview mode · local collection examples, ready for your AI services",
              "وضع المعاينة · أمثلة من المجموعة، جاهزة لربط خدمات الذكاء الاصطناعي",
            )
          : t("Connected to your museum services", "متصل بخدمات المتحف")}
        <span className="mi-discovered">
          <Check size={14} />
          {viewed.length} {t("discovered", "قطعة مكتشفة")}
        </span>
      </div>
      <div className="mi-body">
        {view === "discover" && (
          <>
            <div className="mi-title-row">
              <div>
                <span className="mi-label">
                  {t(
                    "ANCIENT EGYPT / THE LIVING COLLECTION",
                    "مصر القديمة / المجموعة",
                  )}
                </span>
                <h1>{t("Every object has a story.", "لكل قطعة حكاية.")}</h1>
              </div>
              <div className="mi-title-actions">
                {levelSelect}
                <button
                  className="mi-button primary"
                  onClick={() => upload.current?.click()}
                >
                  <ImagePlus size={18} />
                  {t("Identify an artifact", "تعرّف على قطعة")}
                </button>
              </div>
            </div>
            <input
              className="mi-sr"
              type="file"
              ref={upload}
              accept="image/jpeg,image/png,image/webp"
              aria-label={t("Upload artifact image", "رفع صورة قطعة")}
              onChange={(e) => {
                identify(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <section
              className="mi-upload"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                identify(e.dataTransfer.files[0]);
              }}
            >
              <ImagePlus size={21} />
              <p>
                {t(
                  "Drop an artifact image here, or choose one from your device.",
                  "اسحب صورة قطعة هنا أو اخترها من جهازك.",
                )}
                <small>
                  {t(
                    "JPG, PNG or WebP · up to 10 MB",
                    "JPG أو PNG أو WebP · حتى ١٠ ميجابايت",
                  )}
                  {serviceMode === "demo" && (
                    <>
                      {" "}
                      ·{" "}
                      {t(
                        "Preview matches original collection files only.",
                        "المعاينة تطابق ملفات المجموعة الأصلية فقط.",
                      )}
                    </>
                  )}
                </small>
              </p>
              <button
                className="mi-link-button"
                onClick={() => upload.current?.click()}
              >
                {t("Choose image", "اختر صورة")}
                <ArrowRight size={16} />
              </button>
            </section>
            {(uploadUrl || busy === "vision") && (
              <section className="mi-recognition" aria-live="polite">
                <img
                  src={uploadUrl}
                  alt={t("Uploaded artifact", "القطعة المرفوعة")}
                />
                <div>
                  <small>{uploadName}</small>
                  <h3>
                    {busy === "vision"
                      ? t("Looking for a match…", "نبحث عن تطابق…")
                      : recognition?.status === "identified"
                        ? t("A match to explore", "قطعة مطابقة للاستكشاف")
                        : recognition?.status === "ambiguous"
                          ? t("A few possible matches", "عدة تطابقات محتملة")
                          : t(
                              recognition?.reading ? "What your photo shows" : "No confident match yet",
                              recognition?.reading ? "ما تظهره صورتك" : "لم نجد تطابقًا مؤكّدًا",
                            )}
                  </h3>
                  {busy === "vision" ? (
                    <LoaderCircle className="mi-spin" />
                  ) : (
                    <>
                      {recognition?.reading ? <PhotoReading reading={recognition.reading} lang={lang} /> : <p>
                        {!recognition || recognition.status === "unknown"
                          ? t(
                              "Try a closer photo with one object filling the frame, or browse the collection below.",
                              "اختر صورة أخرى أو استعرض المجموعة بالأسفل.",
                            )
                          : serviceMode === "demo"
                            ? t(
                                "Exact original-file match. Related objects use collection metadata in this preview.",
                                "مطابقة للملف الأصلي. القطع المرتبطة تعتمد على بيانات المجموعة في المعاينة.",
                              )
                            : t(
                                "Confirm the object before asking the guide.",
                                "أكد القطعة قبل سؤال المرشد.",
                              )}
                      </p>}
                      <div className="mi-candidates">
                        {recognition?.category && <p className="mi-category-result">
                          {t("Possible object type", "النوع المحتمل للقطعة")}: <strong>{recognition.category.label}</strong>
                          {recognition.category.confidence != null && <small> · {Math.round(recognition.category.confidence * 100)}% {t("confidence", "ثقة")}</small>}
                        </p>}
                        {recognition?.status === "unknown" && !!recognition.similar.length && <>
                          <p>{t("Visually similar pieces to explore", "قطع شبه الصورة تقدر تستكشفها")}</p>
                          {recognition.similar.map(c => {
                            const item = artifacts.find(a => a.id === c.artifactId);
                            const title = item ? exhibitName(item, lang) : c.title || c.artifactId;
                            return <button key={c.artifactId} onClick={() => selectCatalog({artifactId:c.artifactId,title})}>{title}</button>;
                          })}
                        </>}
                        {recognition?.candidates.map((c) => {
                          const a = artifacts.find(
                            (x) => x.id === c.artifactId,
                          );
                          if (!a) return <button key={c.artifactId} onClick={() => selectCatalog({ artifactId: c.artifactId, title: c.title ?? c.artifactId })}>{c.title ?? c.artifactId}</button>;
                          return (
                            <button
                              key={a.id}
                              onClick={() => {
                                selectCatalog({artifactId:a.id,title:exhibitName(a, lang)});
                              }}
                            >
                              <img src={a.model ? a.images[0].url : "/gallery/" + a.id + ".jpg"} alt="" />
                              <span>
                                {exhibitName(a, lang)}
                                {c.confidence != null && (
                                  <small>
                                    {Math.round(c.confidence * 100)}%{" "}
                                    {t("confidence", "ثقة")}
                                  </small>
                                )}
                              </span>
                              {selected.id === a.id ? (
                                <Check size={17} />
                              ) : (
                                <ArrowRight size={17} />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
                <button
                  aria-label={t("Close image result", "إغلاق نتيجة الصورة")}
                  onClick={() => {
                    request.current?.abort();
                    setBusy("");
                    setRecognition(null);
                    setUploadUrl("");
                    if (uploadBlob.current)
                      URL.revokeObjectURL(uploadBlob.current);
                    uploadBlob.current = "";
                  }}
                >
                  <X size={18} />
                </button>
              </section>
            )}
            {error && (
              <p className="mi-error" role="alert">
                {error}
              </p>
            )}
            {serviceMode === "api" && <CatalogPanel lang={lang} selected={catalogItem} select={selectCatalog} />}
            <div className="mi-discovery-layout" style={hasSelection ? undefined : {gridTemplateColumns: "1fr"}}>
              {hasSelection && artifactSurface}
              <GuidePanel
                key={`${guideObject?.id ?? "general"}-${lang}-${prefs.level}`}
                artifact={guideObject}
                pickPhoto={() => {window.scrollTo({top: 0, behavior: "smooth"}); upload.current?.click();}}
                lang={lang}
                level={prefs.level}
              />
            </div>
            <div className="mi-section-title">
              <div>
                <span className="mi-label">
                  {t("KEEP EXPLORING", "واصل الاستكشاف")}
                </span>
                <h2>
                  {recognition?.similar.length
                    ? t("Related discoveries", "اكتشافات مرتبطة")
                    : t(
                        "You might also be curious about…",
                        "قد تود أيضًا اكتشاف…",
                      )}
                </h2>
              </div>
              <span className="mi-caption">
                {serviceMode === "demo" || !recognition?.similar.length
                  ? t(
                      "Based on collection metadata",
                      "اعتمادًا على بيانات المجموعة",
                    )
                  : t("Related artifacts", "قطع مرتبطة")}
              </span>
            </div>
            <div className="mi-related">
              {related.slice(0, 3).map((c) => {
                const a = artifacts.find((x) => x.id === c.artifactId);
                if (!a) return null;
                return (
                  <button
                    className="mi-related-card"
                    key={a.id}
                    onClick={() => {
                      chooseArtifact(a);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  >
                    <img src={a.model ? a.images[0].url : "/gallery/" + a.id + ".jpg"} alt="" />
                    <span>
                      <small>{a.period}</small>
                      <strong>{exhibitName(a, lang)}</strong>
                      <em>{t("Explore record", "استكشف السجل")} ↗</em>
                    </span>
                  </button>
                );
              })}
            </div>
            <section className="mi-catalog">
              <div className="mi-section-title">
                <div>
                  <span className="mi-label">
                    {t("THE FULL COLLECTION", "المجموعة الكاملة")}
                  </span>
                  <h2>
                    {t("Find your next discovery.", "ابحث عن اكتشافك التالي.")}
                  </h2>
                </div>
                <span>
                  {filtered.length} / {artifacts.length}
                </span>
              </div>
              <div className="mi-filter-row">
                <label className="mi-search">
                  <Search size={18} />
                  <input
                    aria-label={t("Search collection", "ابحث في المجموعة")}
                    placeholder={t(
                      "Search by name, material or ID…",
                      "ابحث بالاسم أو المادة أو الرقم…",
                    )}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
                <label className="mi-field">
                  <span>{t("Historical period", "العصر التاريخي")}</span>
                  <select
                    value={period}
                    onChange={(e) => setPeriod(e.target.value)}
                  >
                    <option value="">{t("All periods", "كل العصور")}</option>
                    {[...new Set(artifacts.map((a) => a.period))].map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </label>
                <label className="mi-field">
                  <span>{t("Collection", "المجموعة")}</span>
                  <select value={collectionHall} onChange={e => setCollectionHall(e.target.value)}>
                    <option value="">{t("All collections", "كل المجموعات")}</option>
                    {populatedHalls.map(h => <option key={h.id} value={h.id}>
                      {t(h.en, h.ar)} ({hallCount(h.id)})
                    </option>)}
                  </select>
                </label>
                {(search || period || collectionHall) && (
                  <button
                    className="mi-link-button"
                    onClick={() => {
                      setSearch("");
                      setPeriod("");
                      setCollectionHall("");
                    }}
                  >
                    {t("Clear filters", "إلغاء التصفية")}
                  </button>
                )}
              </div>
              <div className="mi-catalog-grid">
                {filtered.map((a) => (
                  <button
                    key={a.id}
                    aria-pressed={hasSelection && selected.id === a.id}
                    onClick={() => {
                      chooseArtifact(a);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  >
                    <div>
                      <img loading="lazy" src={a.model ? a.images[0].url : "/gallery/" + a.id + ".jpg"} alt="" />
                    </div>
                    <strong>{exhibitName(a, lang)}</strong>
                  </button>
                ))}
              </div>
              {!filtered.length && (
                <p className="mi-empty">
                  {t(
                    "No records match these filters. Try a different name or clear the filters.",
                    "لا توجد قطع تطابق التصفية. جرّب اسمًا آخر أو ألغِ التصفية.",
                  )}
                </p>
              )}
            </section>
          </>
        )}
        {view === "tour" && (
          <>
            <div className="mi-title-row">
              <div>
                <span className="mi-label">
                  {t("A JOURNEY SHAPED AROUND YOU", "رحلة تناسبك")}
                </span>
                <h1>{t("Follow your curiosity.", "اتبع فضولك.")}</h1>
                <p>
                  {t(
                    "Choose your interests and time. Your discoveries shape what comes next.",
                    "حدد اهتماماتك ووقتك. اكتشافاتك تؤثر في الخطوة التالية.",
                  )}
                </p>
              </div>
              <Compass className="mi-title-icon" />
            </div>
            <div className="mi-tour-builder">
              <section className="mi-panel">
                <div className="mi-panel-heading">
                  <SlidersHorizontal size={22} />
                  <h2>{t("Make it your visit", "صمّم زيارتك")}</h2>
                </div>
                <fieldset className="mi-interests">
                  <legend>{t("What interests you?", "ما اهتماماتك؟")}</legend>
                  {interests.map((i) => (
                    <label
                      key={i.id}
                      className={prefs.interests.includes(i.id) ? "active" : ""}
                    >
                      <input
                        type="checkbox"
                        checked={prefs.interests.includes(i.id)}
                        onChange={(e) =>
                          updatePreferences({
                            ...prefs,
                            interests: e.target.checked
                              ? [...prefs.interests, i.id]
                              : prefs.interests.filter((x) => x !== i.id),
                          })
                        }
                      />
                      {t(i.en, i.ar)}
                    </label>
                  ))}
                </fieldset>
                <label className="mi-field">
                  <span>{t("Available time", "الوقت المتاح")}</span>
                  <select
                    value={prefs.minutes}
                    onChange={(e) =>
                      updatePreferences({
                        ...prefs,
                        minutes: Number(e.target.value),
                      })
                    }
                  >
                    {[10, 15, 30, 45].map((n) => (
                      <option key={n} value={n}>
                        {n} {t("minutes", "دقيقة")}
                      </option>
                    ))}
                  </select>
                </label>
                {levelSelect}
                <p className="mi-inline-note">
                  {t(
                    "Already explored objects are skipped in the local tour. Clear interests for a general collection route.",
                    "الجولة المحلية تتجاوز القطع المكتشفة. ألغِ الاهتمامات للحصول على جولة عامة.",
                  )}
                </p>
                <button
                  className="mi-button primary"
                  onClick={generateTour}
                  disabled={!!busy}
                >
                  {busy === "tour" ? (
                    <LoaderCircle className="mi-spin" size={18} />
                  ) : (
                    <Sparkles size={18} />
                  )}
                  {t("Create my tour", "جهّز جولتي")}
                </button>
              </section>
              <section className="mi-route">
                <div className="mi-panel-heading">
                  <Compass size={22} />
                  <h2>
                    {t("Your route through history", "طريقك عبر التاريخ")}
                  </h2>
                </div>
                {error && (
                  <p className="mi-error" role="alert">
                    {error}
                  </p>
                )}
                {!tour && (
                  <div className="mi-tour-empty">
                    <img
                      src="/museum-entrance.webp"
                      alt={t(
                        "Illustrated museum entrance",
                        "تصوير فني لمدخل المتحف",
                      )}
                    />
                    <div>
                      <h3>
                        {t(
                          "A few choices. A personal journey.",
                          "اختيارات بسيطة، ورحلة خاصة بك.",
                        )}
                      </h3>
                      <p>
                        {t(
                          "Your itinerary will appear here, with a reason and time estimate for every stop.",
                          "ستظهر جولتك هنا مع سبب الاختيار والوقت المتوقع لكل محطة.",
                        )}
                      </p>
                    </div>
                  </div>
                )}
                {tour && (
                  <>
                    <div className="mi-route-meta">
                      <span>
                        <Clock size={16} />
                        {tour.totalMinutes} {t("min", "دقيقة")}
                      </span>
                      <span>
                        {tour.stops.length} {t("stops", "محطات")}
                      </span>
                      {serviceMode === "demo" && (
                        <span>
                          {t("Local ranking preview", "معاينة ترتيب محلي")}
                        </span>
                      )}
                    </div>
                    {tour.stops.map((s, i) => {
                      const a = artifacts.find((a) => a.id === s.artifactId)!;
                      return (
                        <div
                          className={`mi-stop ${tourIndex === i ? "active" : ""}`}
                          key={s.artifactId}
                        >
                          <span className="mi-stop-number">
                            {viewed.includes(a.id) ? (
                              <Check size={18} />
                            ) : (
                              String(i + 1).padStart(2, "0")
                            )}
                          </span>
                          <img src={a.model ? a.images[0].url : "/gallery/" + a.id + ".jpg"} alt="" />
                          <div>
                            <h3>{exhibitName(a, lang)}</h3>
                            <p>{s.reason}</p>
                            <small>
                              {s.estimatedMinutes} {t("minutes", "دقائق")} ·{" "}
                              {a.period}
                            </small>
                          </div>
                          <button
                            aria-label={`${t("Visit", "زيارة")} ${exhibitName(a, lang)}`}
                            onClick={() => startStop(i)}
                          >
                            <ChevronRight size={22} />
                          </button>
                        </div>
                      );
                    })}
                    {!tour.stops.length ? (
                      <p className="mi-empty">
                        {t(
                          "You've explored all eligible records. Browse the full collection or return when more records are available.",
                          "استكشفت كل القطع المتاحة للجولة. استعرض المجموعة أو عد عند إضافة قطع جديدة.",
                        )}
                      </p>
                    ) : (
                      !tourFinished &&
                      tourIndex === null && (
                        <button
                          className="mi-button primary"
                          onClick={() => startStop(0)}
                        >
                          {t("Start this tour", "ابدأ الجولة")}
                          <ArrowRight size={18} />
                        </button>
                      )
                    )}
                    {tourFinished && (
                      <div className="mi-success">
                        <Check size={23} />
                        <h3>{t("Your tour is complete.", "اكتملت جولتك.")}</h3>
                        <button
                          className="mi-button"
                          onClick={() => switchView("learn")}
                        >
                          {t("Test what you've discovered", "اختبر ما اكتشفته")}
                          <Trophy size={18} />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </section>
            </div>
            {tour && tourIndex !== null && (
              <section className="mi-active-tour">
                <div className="mi-tour-controls">
                  <span>
                    {t("Stop", "محطة")} {tourIndex + 1} / {tour.stops.length}
                  </span>
                  <button
                    className="mi-link-button"
                    onClick={() => startStop(tourIndex + 1)}
                  >
                    {t("Skip to next", "تخطَّ للتالية")}
                  </button>
                  <button
                    className="mi-button primary"
                    onClick={() => startStop(tourIndex + 1)}
                  >
                    {tourIndex + 1 === tour.stops.length
                      ? t("Finish tour", "إنهاء الجولة")
                      : t("Next discovery", "الاكتشاف التالي")}
                    <ArrowRight size={17} />
                  </button>
                </div>
                <div className="mi-discovery-layout">
                  {artifactSurface}
                  <GuidePanel
                    key={`${selected.id}-${lang}-${prefs.level}`}
                    artifact={selected}
                    lang={lang}
                    level={prefs.level}
                  />
                </div>
              </section>
            )}
          </>
        )}
        {view === "learn" && (
          <section className="mi-learning">
            <div className="mi-title-row">
              <div>
                <span className="mi-label">
                  {t(
                    "TURN DISCOVERY INTO KNOWLEDGE",
                    "حوّل الاكتشاف إلى معرفة",
                  )}
                </span>
                <h1>{t("How much do you remember?", "كم تتذكر من رحلتك؟")}</h1>
                <p>
                  {t(
                    "Questions come only from artifacts you have explored.",
                    "الأسئلة تأتي فقط من القطع التي استكشفتها.",
                  )}
                </p>
              </div>
              <Trophy className="mi-title-icon" />
            </div>
            <div className="mi-learning-layout">
              <aside className="mi-panel">
                <Trophy size={36} />
                <h2>{t("Your learning journey", "رحلتك التعليمية")}</h2>
                <p>
                  {viewed.length}{" "}
                  {t(
                    "explored artifacts available to learn from",
                    "قطعة مكتشفة متاحة للتعلم",
                  )}
                </p>
                {levelSelect}
                <button
                  className="mi-button primary"
                  onClick={() => generateQuiz(false)}
                  disabled={!!busy || !viewed.length}
                >
                  {busy === "quiz" ? (
                    <LoaderCircle className="mi-spin" size={17} />
                  ) : (
                    <Sparkles size={17} />
                  )}
                  {quiz
                    ? t("New quiz", "اختبار جديد")
                    : t("Generate my quiz", "جهّز اختباري")}
                </button>
                <button
                  className="mi-button"
                  onClick={generateVisitStory}
                  disabled={!!busy || !viewed.length}
                >
                  {busy === "story" ? (
                    <LoaderCircle className="mi-spin" size={17} />
                  ) : (
                    <BookOpen size={17} />
                  )}
                  {t("Read my visit story", "اقرأ قصة زيارتي")}
                </button>
                <button
                  className="mi-link-button"
                  onClick={() => switchView("discover")}
                >
                  <ArrowLeft size={16} />
                  {t("Discover more artifacts", "اكتشف المزيد من القطع")}
                </button>
                <p className="mi-inline-note">
                  {t(
                    "The live service creates and grades questions. This preview uses facts from the supplied records.",
                    "الخدمة المتصلة تنشئ الأسئلة وتصّححها. المعاينة تستخدم حقائق السجلات المتاحة.",
                  )}
                </p>
              </aside>
              <section className="mi-quiz-card" aria-live="polite">
                {error && (
                  <p className="mi-error" role="alert">
                    {error}
                  </p>
                )}
                {!quiz && (
                  <div className="mi-quiz-empty">
                    <BookOpen size={44} />
                    <h2>
                      {t("Ready when you are.", "جاهزون عندما تكون مستعدًا.")}
                    </h2>
                    <p>
                      {viewed.length
                        ? t(
                            "Generate a short quiz based on your discoveries and explanation preference.",
                            "جهّز اختبارًا قصيرًا حسب اكتشافاتك ومستوى الشرح الذي اخترته.",
                          )
                        : t(
                            "Explore an artifact first to unlock your quiz.",
                            "استكشف قطعة أولًا لفتح الاختبار.",
                          )}
                    </p>
                  </div>
                )}
                {quiz && !quiz.questions.length && (
                  <p className="mi-empty">
                    {t(
                      "There aren't enough supported facts for this quiz yet. Explore more artifacts and retry.",
                      "لا توجد حقائق كافية لهذا الاختبار. استكشف قطعًا إضافية وحاول مجددًا.",
                    )}
                  </p>
                )}
                {quiz &&
                  quiz.questions.length > 0 &&
                  (finished ? (
                    <div className="mi-quiz-empty">
                      <Trophy size={56} />
                      <span className="mi-score">
                        {Math.round((score / quiz.questions.length) * 100)}%
                      </span>
                      <h2>
                        {t("Another chapter learned.", "فصل جديد تعلّمته.")}
                      </h2>
                      <p>
                        {score} / {quiz.questions.length}{" "}
                        {t("correct answers", "إجابات صحيحة")}
                      </p>
                      <button
                        className="mi-button primary"
                        onClick={() => generateQuiz(true)}
                      >
                        {t("Try another quiz", "جرّب اختبارًا آخر")}
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="mi-quiz-progress">
                        <span>
                          {t("Question", "السؤال")} {questionIndex + 1} /{" "}
                          {quiz.questions.length}
                        </span>
                        <span>
                          {t("Score", "النتيجة")}: {score}
                        </span>
                      </div>
                      <progress
                        value={questionIndex + (grade ? 1 : 0)}
                        max={quiz.questions.length}
                        aria-label={t("Quiz progress", "تقدم الاختبار")}
                      />
                      <h2>{quiz.questions[questionIndex].prompt}</h2>
                      <fieldset className="mi-options">
                        <legend className="mi-sr">
                          {t("Select your answer", "اختر إجابتك")}
                        </legend>
                        {quiz.questions[questionIndex].options.map(
                          (option, i) => (
                            <label
                              key={option}
                              className={`${choice === i ? "selected" : ""} ${grade && grade.correctOption === i ? "correct" : grade && choice === i ? "incorrect" : ""}`}
                            >
                              <input
                                type="radio"
                                name="quiz-answer"
                                checked={choice === i}
                                disabled={!!grade || !!busy}
                                onChange={() => setChoice(i)}
                              />
                              <span className="mi-option-letter">
                                {"ABCD"[i]}
                              </span>
                              <span>{option}</span>
                              {grade?.correctOption === i && (
                                <Check size={18} />
                              )}
                            </label>
                          ),
                        )}
                      </fieldset>
                      {grade ? (
                        <>
                          <div
                            className={
                              grade.correct ? "mi-success" : "mi-feedback"
                            }
                          >
                            <strong>
                              {grade.correct
                                ? t("That's right.", "إجابة صحيحة.")
                                : t(
                                    "A fact to remember.",
                                    "معلومة تستحق التذكر.",
                                  )}
                            </strong>
                            <p>{grade.explanation}</p>
                            <SourceLinks sources={grade.sources} lang={lang} />
                          </div>
                          <button
                            className="mi-button primary"
                            onClick={nextQuestion}
                          >
                            {questionIndex + 1 === quiz.questions.length
                              ? t("See my result", "اعرض نتيجتي")
                              : t("Next question", "السؤال التالي")}
                            <ArrowRight size={17} />
                          </button>
                        </>
                      ) : (
                        <button
                          className="mi-button primary"
                          disabled={choice === null || !!busy}
                          onClick={checkAnswer}
                        >
                          {busy === "grade" ? (
                            <LoaderCircle className="mi-spin" size={17} />
                          ) : (
                            <Check size={17} />
                          )}
                          {t("Check answer", "راجع الإجابة")}
                        </button>
                      )}
                    </>
                  ))}
              </section>
            </div>
            {visitStory && (
              <section className="mi-panel" aria-live="polite" style={{ marginTop: "1.25rem" }}>
                <div className="mi-panel-heading">
                  <BookOpen size={22} />
                  <h2>{t("Your grounded visit story", "قصة زيارتك الموثقة بالمصادر")}</h2>
                </div>
                <p style={{ whiteSpace: "pre-line" }}>{visitStory.story}</p>
                <SourceLinks sources={visitStory.sources} lang={lang} />
              </section>
            )}
          </section>
        )}
        {view === "insights" && <Insights lang={lang} />}
      </div>
      <footer className="mi-footer">
        <span>
          MuseAI ·{" "}
          {t("A journey through Ancient Egypt", "رحلة عبر مصر القديمة")}
        </span>
        <a href="/team">
          <Download size={15} />
          {t("Team files", "ملفات الفريق")}
        </a>
      </footer>
    </main>
  );
}


