import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ImagePlus,
  LoaderCircle,
  MessageCircle,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { Brand } from "../components/Brand";
import type { Artifact } from "../data/types";
import {
  examples,
  arabicRecords,
  recognizeExample,
  askExample,
} from "./ideaService";
import "./idea.css";

export default function IdeaPrototype() {
  const [english, setEnglish] = useState(false);
  const [candidate, setCandidate] = useState<Artifact | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const [messages, setMessages] = useState<
    { role: "user" | "guide"; text: string }[]
  >([]);
  const [question, setQuestion] = useState("");
  const [answering, setAnswering] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const last = useRef<HTMLDivElement>(null);
  const uploadUrl = useRef("");
  const request = useRef(0);
  const t = (ar: string, en: string) => (english ? en : ar);
  useEffect(() => {
    document.documentElement.lang = english ? "en" : "ar";
    document.documentElement.dir = english ? "ltr" : "rtl";
    document.title = "MuseAI — الصورة والمرشد";
  }, [english]);
  useEffect(() => {
    last.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, answering]);
  useEffect(
    () => () => {
      if (uploadUrl.current) URL.revokeObjectURL(uploadUrl.current);
    },
    [],
  );
  const reset = () => {
    request.current++;
    setCandidate(null);
    setConfirmed(false);
    setPreview("");
    setMessages([]);
    setQuestion("");
    setError("");
    setBusy(false);
    setAnswering(false);
    if (uploadUrl.current) {
      URL.revokeObjectURL(uploadUrl.current);
      uploadUrl.current = "";
    }
    if (fileInput.current) fileInput.current.value = "";
  };
  const choose = async (a: Artifact) => {
    reset();
    setPreview(a.images[0].url);
    setBusy(true);
    const id = request.current;
    await new Promise((r) => setTimeout(r, 700));
    if (id !== request.current) return;
    setCandidate(a);
    setBusy(false);
  };
  const upload = async (file?: File) => {
    if (!file) return;
    reset();
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size > 8 * 1024 * 1024
    ) {
      setError(
        t(
          "اختر صورة JPG أو PNG أو WebP أقل من ٨ ميجابايت.",
          "Choose a JPG, PNG, or WebP image smaller than 8 MB.",
        ),
      );
      return;
    }
    const id = request.current;
    uploadUrl.current = URL.createObjectURL(file);
    setPreview(uploadUrl.current);
    setBusy(true);
    try {
      const match = await recognizeExample(file);
      if (id !== request.current) return;
      setCandidate(match);
      if (!match)
        setError(
          t(
            "الصورة ليست من صور الأمثلة المتاحة. جرّب مثالًا من أسفل، أو اختر القطعة يدويًا.",
            "This image is not one of the supplied example files. Try an example below or select an artifact manually.",
          ),
        );
    } catch {
      if (id === request.current)
        setError(
          t(
            "تعذر فحص الصورة. جرّب أحد الأمثلة.",
            "Could not check the image. Please try an example.",
          ),
        );
    } finally {
      if (id === request.current) setBusy(false);
    }
  };
  const ask = async (value: string) => {
    if (!candidate || !confirmed || answering || !value.trim()) return;
    const id = request.current;
    setQuestion("");
    setMessages((m) => [...m, { role: "user", text: value }]);
    setAnswering(true);
    const reply = await askExample(candidate, value, english);
    if (id === request.current) {
      setMessages((m) => [...m, { role: "guide", text: reply }]);
      setAnswering(false);
    }
  };
  const a = candidate ? arabicRecords[candidate.id] : null;
  const suggested = [
    t("ما هي قصة القطعة؟", "What is the story of this artifact?"),
    t("مصنوعة من أي مادة؟", "What material is it made of?"),
    t("تنتمي لأي أسرة؟", "Which dynasty does it belong to?"),
  ];
  return (
    <main className="idea" dir={english ? "ltr" : "rtl"}>
      <header className="idea-header">
        <a href="/" aria-label="MuseAI">
          <Brand />
        </a>
        <span className="idea-demo">
          <span />
          {t("نموذج الفكرة المبسّطة", "SIMPLIFIED CONCEPT DEMO")}
        </span>
        <button
          className="idea-language"
          onClick={() => {
            setEnglish((e) => !e);
            setMessages([]);
          }}
        >
          {english ? "العربية" : "English"}
        </button>
      </header>
      <section className="idea-intro">
        <div className="idea-kicker">
          {t("ميزتان. رحلة واحدة.", "TWO FEATURES. ONE JOURNEY.")}
        </div>
        <h1>
          {t("اعرف القطعة،", "Recognize the artifact,")}{" "}
          <em>{t("واسأل عن تاريخها.", "discover its history.")}</em>
        </h1>
        <p>
          {t(
            "ده شكل المشروع لما نركز على التعرّف على الصور والمرشد الذكي فقط. جرّب الرحلة بنفسك.",
            "This is the project focused on image recognition and an intelligent guide. Try the journey yourself.",
          )}
        </p>
        <div className="idea-steps">
          {[
            t("اختر صورة", "Choose an image"),
            t("تأكد من القطعة", "Confirm the artifact"),
            t("اسأل المرشد", "Ask the guide"),
          ].map((label, i) => (
            <div
              className={
                i === 0 || (i === 1 && !!candidate) || (i === 2 && confirmed)
                  ? "reached"
                  : ""
              }
              key={label}
            >
              <span>
                {(i === 0 && candidate) || (i === 1 && confirmed) ? (
                  <Check size={14} />
                ) : (
                  i + 1
                )}
              </span>
              {label}
              {i < 2 && (english ? <ArrowRight /> : <ArrowLeft />)}
            </div>
          ))}
        </div>
      </section>
      <div className="idea-workspace">
        <section className="idea-card idea-input">
          <div className="idea-card-heading">
            <span>01</span>
            <div>
              <h2>{t("ابدأ بصورة", "Start with an image")}</h2>
              <p>
                {t("قطعة تثير فضولك", "An object that sparks your curiosity")}
              </p>
            </div>
            <ImagePlus />
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            hidden
            onChange={(e) => upload(e.target.files?.[0])}
          />
          <button
            className={`idea-upload ${preview ? "has-image" : ""}`}
            disabled={busy}
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!busy) upload(e.dataTransfer.files[0]);
            }}
            aria-label={t("رفع صورة قطعة أثرية", "Upload an artifact image")}
          >
            {preview ? (
              <>
                <img
                  src={preview}
                  alt={t("الصورة المختارة", "Selected image")}
                />
                <span className="idea-change">
                  <Upload size={13} />
                  {t("تغيير الصورة", "Change image")}
                </span>
              </>
            ) : (
              <>
                <div className="idea-upload-icon">
                  <Upload />
                </div>
                <strong>
                  {t("ارفع صورة القطعة", "Upload an artifact photo")}
                </strong>
                <span>{t("أو اسحب الصورة هنا", "or drag an image here")}</span>
                <small>JPG · PNG · WEBP / 8 MB</small>
              </>
            )}
          </button>
          <div className="idea-example-heading">
            {t("أو جرّب مثالًا جاهزًا", "Or try a ready-made example")}
          </div>
          <div className="idea-examples">
            {examples.map((ex) => (
              <button
                disabled={busy}
                className={candidate?.id === ex.id ? "selected" : ""}
                key={ex.id}
                onClick={() => choose(ex)}
              >
                <img
                  src={ex.images[0].url}
                  alt={english ? ex.name : arabicRecords[ex.id].name}
                />
                <span>
                  {english
                    ? ["Psamtikseneb", "Striding Figure", "Nikare & Family"][
                        examples.indexOf(ex)
                      ]
                    : ["بسماتيك سنب", "رجل في وضع المشي", "نيكاري وأسرته"][
                        examples.indexOf(ex)
                      ]}
                </span>
              </button>
            ))}
          </div>
          <p className="idea-disclosure">
            <InfoMark />
            {t(
              "التعرّف هنا تجريبي: الأمثلة لها نتائج محددة، والرفع يطابق ملفات صورها الأصلية فقط. لم نربط موديل رؤية حاسوبية بعد.",
              "Recognition is a demo: examples have predefined results; uploads match their original image files only. No computer vision model is connected.",
            )}
          </p>
        </section>
        <section className="idea-card idea-result">
          <div className="idea-card-heading">
            <span>02</span>
            <div>
              <h2>{t("تعرّف على القطعة", "Meet the artifact")}</h2>
              <p>
                {t(
                  "هوية واضحة، ومعلومات موثقة",
                  "A clear identity, a documented record",
                )}
              </p>
            </div>
            <ShieldCheck />
          </div>
          <div aria-live="polite" className="idea-result-content">
            {busy ? (
              <div className="idea-empty">
                <LoaderCircle className="idea-spin" />
                <h3>
                  {t("نجهّز نتيجة المثال…", "Preparing the demo result…")}
                </h3>
                <p>
                  {t(
                    "ستظهر معلومات القطعة هنا",
                    "The artifact record will appear here",
                  )}
                </p>
              </div>
            ) : candidate && a ? (
              <>
                <div className="idea-match">
                  <CheckCircle2 size={15} />
                  {t(
                    "نتيجة تجريبية من المجموعة",
                    "DEMO RESULT FROM THE COLLECTION",
                  )}
                </div>
                <h3 className="idea-artifact-name">
                  {english ? candidate.name : a.name}
                </h3>
                <p className="idea-artifact-description">
                  {english ? candidate.description : a.description}
                </p>
                <dl>
                  {[
                    [
                      t("العصر", "Period"),
                      english ? candidate.period : a.period,
                    ],
                    [
                      t("الأسرة", "Dynasty"),
                      english ? candidate.dynasty : a.dynasty,
                    ],
                    [
                      t("المادة", "Material"),
                      english ? candidate.material : a.material,
                    ],
                    [t("التاريخ", "Date"), candidate.date],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd
                        dir={label === t("التاريخ", "Date") ? "ltr" : undefined}
                      >
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
                <div className="idea-source">
                  <ShieldCheck size={15} />
                  <div>
                    <span>
                      {t(
                        "المصدر: متحف المتروبوليتان",
                        "Source: The Metropolitan Museum of Art",
                      )}
                    </span>
                    <small>
                      {candidate.objectNumber} ·{" "}
                      {t(
                        "من ملف المجموعة المقدم",
                        "From the supplied collection",
                      )}
                    </small>
                  </div>
                  {/^https?:\/\//.test(candidate.sourceUrl) && (
                    <a
                      href={candidate.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={t("افتح المصدر", "Open source")}
                    >
                      ↗
                    </a>
                  )}
                </div>
                <button
                  className="idea-primary"
                  disabled={confirmed}
                  onClick={() => setConfirmed(true)}
                >
                  {confirmed ? <Check /> : <MessageCircle />}
                  {confirmed
                    ? t(
                        "تم الاختيار — اسأل المرشد",
                        "Confirmed — ask the guide",
                      )
                    : t(
                        "دي القطعة — اسأل عنها",
                        "This is the artifact — ask about it",
                      )}
                </button>
                <button className="idea-reset" onClick={reset}>
                  <RotateCcw size={13} />
                  {t("جرّب قطعة أخرى", "Try another artifact")}
                </button>
              </>
            ) : (
              <div className="idea-empty">
                <ShieldCheck />
                <h3>
                  {error
                    ? t("لم نحدد القطعة", "Artifact not identified")
                    : t("من تكون هذه القطعة؟", "What could this artifact be?")}
                </h3>
                <p>
                  {error ||
                    t(
                      "اختر صورة من الخطوة الأولى، وسنعرض هنا الاسم والعصر والمادة والمصدر.",
                      "Choose an image in step one to see its name, period, material, and source.",
                    )}
                </p>
                {error && (
                  <button
                    className="idea-secondary"
                    onClick={() => choose(examples[0])}
                  >
                    {t(
                      "اختيار بسماتيك سنب يدويًا",
                      "Select Psamtikseneb manually",
                    )}
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
        <section
          className={`idea-card idea-guide ${confirmed ? "enabled" : ""}`}
        >
          <div className="idea-card-heading">
            <span>03</span>
            <div>
              <h2>{t("اسأل MuseAI", "Ask MuseAI")}</h2>
              <p>{t("افهم أكثر من مجرد الاسم", "Discover more than a name")}</p>
            </div>
            <Sparkles />
          </div>
          <div className="idea-chat" aria-live="polite">
            {!confirmed ? (
              <div className="idea-empty">
                <MessageCircle />
                <h3>
                  {t(
                    "لكل قطعة أسئلة تستحق الإجابة",
                    "Every artifact invites a question",
                  )}
                </h3>
                <p>
                  {t(
                    "أكد اختيار القطعة في الخطوة الثانية لبدء المحادثة.",
                    "Confirm the artifact in step two to start a conversation.",
                  )}
                </p>
                <div className="idea-ghost-question">
                  {t("مصنوعة من أي مادة؟", "What is it made of?")}
                </div>
              </div>
            ) : (
              <>
                {!messages.length && (
                  <div className="idea-welcome">
                    <div className="idea-avatar">
                      <Sparkles />
                    </div>
                    <h3>{t("أهلًا، أنا مرشدك.", "Hello, I’m your guide.")}</h3>
                    <p>
                      {t(
                        "اسألني عن القطعة التي اخترتها. إجاباتي التجريبية مبنية على سجلها.",
                        "Ask me about your artifact. My demo answers use its collection record.",
                      )}
                    </p>
                  </div>
                )}
                {messages.map((m, i) => (
                  <div key={i} className={`idea-message ${m.role}`}>
                    <small>
                      {m.role === "user" ? t("أنت", "You") : "MuseAI"}
                    </small>
                    {m.text}
                    {m.role === "guide" && (
                      <span className="idea-citation">
                        <ShieldCheck size={12} />
                        {candidate?.source} · {candidate?.objectNumber}
                      </span>
                    )}
                  </div>
                ))}
                {answering && (
                  <div className="idea-thinking">
                    <LoaderCircle className="idea-spin" size={14} />
                    {t("نراجع سجل القطعة…", "Reading the collection record…")}
                  </div>
                )}
                <div ref={last} />
              </>
            )}
          </div>
          {confirmed && (
            <div className="idea-suggestions">
              {suggested.map((q) => (
                <button key={q} disabled={answering} onClick={() => ask(q)}>
                  {q}
                </button>
              ))}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask(question);
            }}
          >
            <input
              disabled={!confirmed || answering}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={t(
                "اكتب سؤالك عن القطعة…",
                "Ask about this artifact…",
              )}
              aria-label={t("سؤالك للمرشد", "Your question to the guide")}
            />
            <button
              disabled={!confirmed || answering || !question.trim()}
              aria-label={t("إرسال السؤال", "Send question")}
            >
              <Send size={17} />
            </button>
          </form>
          <div className="idea-guide-note">
            {t(
              "مرشد تجريبي · بدون اتصال بخدمة AI",
              "DEMO GUIDE · NO LIVE AI SERVICE",
            )}
          </div>
        </section>
      </div>
      <footer className="idea-footer">
        <div>
          <span className="idea-footer-dot" />
          {t(
            "ده نطاق المشروع المقترح: التعرّف على القطعة + مرشد نصّي بالعربي والإنجليزي.",
            "Proposed scope: artifact recognition + a text guide in Arabic and English.",
          )}
        </div>
        <a href="/">
          {t("شوف تجربة المتحف الأكبر", "Open the full museum experience")}
          {english ? <ArrowRight size={14} /> : <ArrowLeft size={14} />}
        </a>
      </footer>
    </main>
  );
}
function InfoMark() {
  return <span className="idea-info-mark">i</span>;
}
