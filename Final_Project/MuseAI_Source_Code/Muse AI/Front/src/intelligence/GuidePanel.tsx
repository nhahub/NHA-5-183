import type { ReactNode } from "react";
import { exhibitName } from "../data/exhibitNames";
import { artifacts } from "../data/museum";
import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  LoaderCircle,
  Mic,
  Send,
  Square,
  Volume2,
  X,
} from "lucide-react";
import type { Artifact, Lang } from "../data/types";
import type { Answer, Level, Recognition, Source } from "./contracts";
import { museumApi, serviceMode } from "./client";
import { exhibitQuestions, safeSourceUrl, topicFor } from "./logic";
import { track } from "./telemetry";
import { duckMusic } from "../audio/soundscape";

export function SourceLinks({
  sources,
  lang,
}: {
  sources: Source[];
  lang: Lang;
}) {
  return (
    <div className="mi-sources">
      {sources.map((s, i) => (
        <a
          key={`${s.artifactId}-${i}`}
          href={safeSourceUrl(s.url) ?? undefined}
          target="_blank"
          rel="noreferrer"
        >
          <BookOpen size={14} />
          <span>
            {s.title} · {s.artifactId}
          </span>
          <span>{lang === "ar" ? "المصدر ↗" : "Source ↗"}</span>
        </a>
      ))}
    </div>
  );
}
interface Message {
  role: "user" | "assistant";
  text: string;
  answer?: Answer;
}
// Closing the sliding panel keeps this visit's conversation in memory only.
const conversations = new Map<string, Message[]>();
type GuideObject = Pick<Artifact, "id" | "name">;
type GuideProps = {
  artifact: GuideObject | null;
  lang: Lang;
  level: Level;
  onQuestion?: () => void;
  pickPhoto?: () => void;
};

export function PhotoReading({ reading, lang }: { reading: Recognition["reading"]; lang: GuideProps["lang"] }) {
  if (!reading) return null;
  const url = safeSourceUrl(reading.url);
  return <section aria-label={lang === "ar" ? "عن الصورة" : "About the photo"}>
    <strong>{reading.title}</strong>
    <p>{reading.text}</p>
    {url && <a href={url} target="_blank" rel="noreferrer">{lang === "ar" ? "اقرأ سجل المتحف" : "Read the museum record"}</a>}
  </section>;
}

export default function GuidePanel(props: GuideProps) {
  const {lang} = props;
  const ar = lang === "ar";
  const [object, setObject] = useState(props.artifact);
  const [choices, setChoices] = useState<GuideObject[]>([]);
  const [notice, setNotice] = useState("");
  const [reading, setReading] = useState<Recognition["reading"]>();
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function identify(file: File) {
    pending.current?.abort();
    setReading(undefined);
    setChoices([]);
    setObject(null);
    setLoading(false);
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || !file.size || file.size > 10 * 1024 * 1024) {
      setNotice(ar ? "اختر صورة JPG أو PNG أو WebP بحجم أقصاه ١٠ ميجابايت." : "Choose a JPG, PNG or WebP image up to 10 MB.");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setNotice("");
    try {
      const result = await museumApi.recognize(file, controller.signal, lang);
      if (controller.signal.aborted) return;
      setReading(result.reading);
      const matches = result.candidates.map(c => ({
        id: c.artifactId, name: c.title || artifacts.find(a => a.id === c.artifactId)?.name || c.artifactId,
      }));
      track({kind: "recognition", status: result.status, language: lang, mode: serviceMode});
      if (result.status === "identified" && matches.length) {
        setObject(matches[0]);
      } else if (result.status === "ambiguous") {
        setChoices(matches);
        setNotice(ar ? "اختر القطعة الأقرب لصورتك." : "Select the object that matches your photo.");
      } else {
        if (result.similar.length || result.category) {
          setChoices(result.similar.map(c => ({id:c.artifactId, name:c.title || c.artifactId})));
          const category = result.category?.label;
          setNotice((category ? (ar ? "النوع المحتمل: " : "Possible type: ") + category + ". " : "") +
            (result.similar.length ? (ar ? "هوية القطعة غير مؤكدة. تقدر تستكشف القطع الشبيهة دي." : "The identity is uncertain. Explore these visually similar pieces.") : (ar ? "تعذّر تحديد هوية القطعة من الصورة." : "Try a closer photo with one object filling the frame.")));
        } else setNotice(ar ? "لم نجد تطابقًا. جرّب صورة أخرى أو اسأل عن المجموعة." : "Try a closer photo with one object filling the frame, or explore the collection.");
      }
    } catch {
      if (!controller.signal.aborted) setNotice(ar ? "تعذّر فحص الصورة. حاول مرة أخرى." : "Could not check the photo. Please try again.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  const controls = <div className="mi-guide-context">
    <div><strong>{object ? exhibitName(object, lang) : ar ? "سؤال عن مصر القديمة" : "Ask about the collection"}</strong>
      {object && <button type="button" onClick={() => {setObject(null); setReading(undefined); setNotice("");}}>{ar ? "سؤال عام" : "Ask generally"}</button>}
      <button type="button" onClick={props.pickPhoto ?? (() => picker.current?.click())}>{ar ? "ارفع صورة" : "Upload a photo"}</button>
      <input hidden type="file" ref={picker} accept="image/jpeg,image/png,image/webp" onChange={e => {
        const file = e.target.files?.[0]; e.target.value = ""; if (file) void identify(file);
      }}/>
    </div>
    {loading && <p role="status">{ar ? "جارٍ فحص الصورة…" : "Checking your photo…"}</p>}
    {<PhotoReading reading={reading} lang={lang} />}
    {notice && !reading && <p role="status">{notice}</p>}
    {choices.length > 0 && <button type="button" onClick={() => {setChoices([]); setReading(undefined); setNotice("");}}>{ar ? "تخطّي" : "Skip"}</button>}
    {choices.map(c => <button type="button" key={c.id} onClick={() => {setObject(c); setChoices([]); setReading(undefined); setNotice("");}}>{exhibitName(c, lang)}</button>)}
  </div>;
  return <GuideConversation key={JSON.stringify([object?.id, lang, props.level])} {...props} artifact={object} controls={controls} photoPending={loading || (choices.length > 0 && !reading)}/>;
}

function GuideConversation({artifact, lang, level, onQuestion, controls, photoPending}: GuideProps & {controls: ReactNode; photoPending: boolean}) {
  const t = (en: string, ar: string) => (lang === "ar" ? ar : en);
  const conversationKey = `${artifact?.id ?? "general"}:${lang}:${level}`;
  const [messages, setMessages] = useState<Message[]>(() => conversations.get(conversationKey) ?? []);
  useEffect(() => { conversations.set(conversationKey, messages); }, [messages, conversationKey]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState("");
  const [lastQuestion, setLastQuestion] = useState("");
  const [voiceState, setVoiceState] = useState<
    "idle" | "permission" | "recording" | "transcribing"
  >("idle");
  const [voiceNotice, setVoiceNotice] = useState("");
  const [recordingUrl, setRecordingUrl] = useState("");
  const [playing, setPlaying] = useState(false);
  const request = useRef<AbortController | null>(null);
  const speechRequest = useRef<AbortController | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const recordUrl = useRef("");
  const audioUrl = useRef("");
  const audio = useRef<HTMLAudioElement | null>(null);
  const ownSpeech = useRef(false);
  const alive = useRef(true);
  const recordingToken = useRef(0);
  const recordTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      recordingToken.current++;
      request.current?.abort();
      speechRequest.current?.abort();
      clearTimeout(recordTimer.current);
      recorder.current?.state === "recording" && recorder.current.stop();
      stream.current?.getTracks().forEach((t) => t.stop());
      audio.current?.pause();
      if (ownSpeech.current) window.speechSynthesis?.cancel();
      duckMusic("guide", false);
      if (recordUrl.current) URL.revokeObjectURL(recordUrl.current);
      if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
    };
  }, []);
  useEffect(() => { duckMusic("guide", playing); return () => duckMusic("guide", false); }, [playing]);
  useEffect(() => {
    if (messages.length || busy) end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [messages, busy]);
  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy || photoPending || q.length > 1500) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setElapsedSeconds(0);
    setError("");
    setLastQuestion(q);
    setInput("");
    setMessages((m) => [...m, { role: "user", text: q }]);
    try {
      const answer = await museumApi.ask(
        artifact,
        q,
        lang,
        level,
        messages,
        controller.signal,
        setElapsedSeconds,
      );
      if (!alive.current || controller.signal.aborted) return;
      setMessages((m) => [
        ...m,
        { role: "assistant", text: answer.answer, answer },
      ]);
      onQuestion?.();
      track({
        kind: "guide_question",
        artifactId: artifact?.id,
        language: lang,
        topic: topicFor(q),
        status: answer.status,
        mode: serviceMode,
      });
    } catch (e) {
      if (alive.current && !controller.signal.aborted) {
        setError(
          t(
            "We couldn't get an answer. Please retry; your question is kept below.",
            "تعذر الحصول على إجابة. يمكنك المحاولة مجددًا؛ سؤالك محفوظ بالأسفل.",
          ),
        );
        setInput(q);
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  function cancelRecording() {
    recordingToken.current++;
    clearTimeout(recordTimer.current);
    speechRequest.current?.abort();
    if (recorder.current?.state === "recording") recorder.current.stop();
    stream.current?.getTracks().forEach((t) => t.stop());
    setVoiceState("idle");
    setVoiceNotice("");
  }
  async function record() {
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setVoiceNotice(
        t(
          "This browser cannot record audio. Type your question below.",
          "هذا المتصفح لا يدعم تسجيل الصوت. يمكنك كتابة سؤالك.",
        ),
      );
      return;
    }
    const token = ++recordingToken.current;
    setVoiceNotice("");
    setVoiceState("permission");
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current || token !== recordingToken.current) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = media;
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(
        (m) => MediaRecorder.isTypeSupported(m),
      );
      const r = new MediaRecorder(media, mime ? { mimeType: mime } : undefined);
      recorder.current = r;
      const chunks: BlobPart[] = [];
      r.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      r.onerror = () => {
        cancelRecording();
        setVoiceNotice(
          t(
            "Recording failed. You can still type your question.",
            "تعذر التسجيل. يمكنك كتابة سؤالك.",
          ),
        );
      };
      r.onstop = async () => {
        clearTimeout(recordTimer.current);
        media.getTracks().forEach((t) => t.stop());
        if (!alive.current || token !== recordingToken.current) return;
        const blob = new Blob(chunks, { type: r.mimeType || "audio/webm" });
        if (recordUrl.current) URL.revokeObjectURL(recordUrl.current);
        recordUrl.current = URL.createObjectURL(blob);
        setRecordingUrl(recordUrl.current);
        if (serviceMode === "demo") {
          setVoiceState("idle");
          setVoiceNotice(
            t(
              "Recording is ready to replay. Connect the speech service to turn it into text; you can type meanwhile.",
              "يمكنك سماع التسجيل. تحويله إلى نص يحتاج ربط خدمة الصوت؛ يمكنك الكتابة الآن.",
            ),
          );
          return;
        }
        const controller = new AbortController();
        speechRequest.current = controller;
        setVoiceState("transcribing");
        try {
          const transcript = await museumApi.transcribe(
            blob,
            lang,
            controller.signal,
          );
          if (alive.current && !controller.signal.aborted) {
            setInput(transcript.slice(0, 1500));
            setVoiceNotice(
              t(
                "Review the transcript, then send your question.",
                "راجع النص المكتوب ثم أرسل سؤالك.",
              ),
            );
          }
        } catch {
          if (alive.current && !controller.signal.aborted)
            setVoiceNotice(
              t(
                "Transcription failed. Your recording is available below; try again or type.",
                "تعذر تحويل الصوت لنص. التسجيل متاح بالأسفل؛ حاول مجددًا أو اكتب سؤالك.",
              ),
            );
        } finally {
          if (alive.current) setVoiceState("idle");
        }
      };
      r.start();
      setVoiceState("recording");
      recordTimer.current = setTimeout(() => {
        if (r.state === "recording") r.stop();
      }, 60000);
    } catch {
      if (alive.current && token === recordingToken.current) {
        stream.current?.getTracks().forEach((t) => t.stop());
        setVoiceState("idle");
        setVoiceNotice(
          t(
            "Microphone access is unavailable. Check the permission or type your question.",
            "الميكروفون غير متاح. راجع إذن الاستخدام أو اكتب سؤالك.",
          ),
        );
      }
    }
  }
  async function speak(text: string) {
    if (playing) {
      audio.current?.pause();
      window.speechSynthesis?.cancel();
      speechRequest.current?.abort();
      setPlaying(false);
      return;
    }
    window.dispatchEvent(new Event("musiai:guide-open"));
    setVoiceNotice("");
    if (serviceMode === "demo") {
      if (!window.speechSynthesis) {
        setVoiceNotice(
          t(
            "Audio playback is unavailable in this browser.",
            "قراءة النص غير متاحة في المتصفح.",
          ),
        );
        return;
      }
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang === "ar" ? "ar-EG" : "en-US";
      const voice = window.speechSynthesis.getVoices().find(v => v.lang.startsWith(lang));
      if (!voice) { setVoiceNotice(t("A matching voice is not installed on this device.", "لا يوجد صوت مناسب لهذه اللغة على الجهاز.")); return; }
      u.voice = voice;
      window.speechSynthesis.cancel();
      ownSpeech.current = true;
      u.onend = () => { ownSpeech.current = false; if (alive.current) setPlaying(false); };
      u.onerror = () => {
        if (alive.current) {
          setPlaying(false);
          setVoiceNotice(
            t(
              "No suitable voice is available. The answer remains readable.",
              "تعذر تشغيل صوت مناسب. يمكنك قراءة الإجابة.",
            ),
          );
        }
      };
      setPlaying(true);
      window.speechSynthesis.speak(u);
      return;
    }
    const controller = new AbortController();
    speechRequest.current = controller;
    setPlaying(true);
    try {
      const blob = await museumApi.speak(text, lang, controller.signal);
      if (!alive.current || controller.signal.aborted) return;
      if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
      audioUrl.current = URL.createObjectURL(blob);
      const player = new Audio(audioUrl.current);
      audio.current = player;
      player.onended = () => alive.current && setPlaying(false);
      player.onerror = () => {
        if (alive.current) {
          setPlaying(false);
          setVoiceNotice(t("Audio playback failed.", "تعذر تشغيل الصوت."));
        }
      };
      await player.play();
    } catch {
      if (alive.current && !controller.signal.aborted) {
        setPlaying(false);
        setVoiceNotice(
          t(
            "Voice playback could not start. Please try again.",
            "تعذر تشغيل الصوت. حاول مجددًا.",
          ),
        );
      }
    }
  }
  const suggestions = artifact ? exhibitQuestions(artifact.id, lang) : [];
  const answer = [...messages].reverse().find((m) => m.role === "assistant");
  return (
    <section className="mi-guide" aria-label={t("Museum guide", "مرشد المتحف")}>
      <div className="mi-panel-heading">
        <span className={`guide-portrait ${busy || playing ? 'is-active' : ''}`}>
          <img src="/pharaoh-guide-gold.webp" alt={t('MuseAI virtual guide','مرشد MuseAI الافتراضي')} />
        </span>
        <div>
          <h2>Musi Ai {t("Guide", "المرشد")}</h2>
          <p>
            {t(
              "Your questions. The collection's stories.",
              "أسئلتك، وقصص المجموعة.",
            )}
          </p>
        </div>
      </div>
      {controls}
      <div
        className="mi-chat"
        role="log"
        aria-live="polite"
        aria-relevant="additions"
      >
        {!messages.length && (
          <div className="mi-welcome">
            <p>
              {!artifact ? t("What would you like to know about the collection?", "تحب تسأل عن إيه في المتحف؟") : t(
                "What would you like to discover about this object?",
                "ما الذي تريد اكتشافه عن هذه القطعة؟",
              )}
            </p>
            <div className="mi-suggestions">
              {suggestions.map((q) => (
                <button key={q} onClick={() => ask(q)} disabled={busy}>
                  {q}
                  <Send size={14} />
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`mi-message ${m.role}`}>
            <small>
              {m.role === "user" ? t("You", "أنت") : "MuseAI"}
              {m.answer?.status === "answered" && <Check size={13} />}
              {m.answer?.status === "general_answer" && (m.answer.sources.length
                ? t(" · Guide explanation · Related reading below", " · شرح من المرشد · قراءة مرتبطة بالموضوع تحت")
                : t(" · General knowledge, no direct source", " · معرفة عامة من النموذج، من غير مرجع مباشر"))}
            </small>
            <p>{m.text}</p>
            {m.answer && <SourceLinks sources={m.answer.sources} lang={lang} />}
          </div>
        ))}
        {busy && (
          <p className="mi-loading">
            <LoaderCircle className="mi-spin" size={16} />
            {elapsedSeconds > 0
              ? t("Preparing your answer… " + elapsedSeconds + "s", "بنحضّر الإجابة… " + elapsedSeconds + " ث")
              : t("Preparing your answer…", "بنحضّر الإجابة…")}
          </p>
        )}
        <div ref={end} />
      </div>
      {error && (
        <div className="mi-error" role="alert">
          <p>{error}</p>
          <button onClick={() => ask(lastQuestion)} disabled={busy}>
            {t("Retry", "إعادة المحاولة")}
          </button>
        </div>
      )}
      {recordingUrl && (
        <audio
          className="mi-recording"
          controls
          src={recordingUrl}
          aria-label={t("Your recording", "تسجيلك الصوتي")}
        />
      )}
      {voiceNotice && (
        <p className="mi-inline-note" role="status">
          {voiceNotice}
        </p>
      )}
      {voiceState !== "idle" && (
        <div className="mi-record-state" role="status">
          <span className="mi-dot" />
          {voiceState === "recording"
            ? t("Recording · up to 60 seconds", "جارٍ التسجيل · حتى ٦٠ ثانية")
            : voiceState === "transcribing"
              ? t("Turning your voice into text…", "نحوّل صوتك إلى نص…")
              : t(
                  "Waiting for microphone permission…",
                  "بانتظار إذن الميكروفون…",
                )}
          <button
            aria-label={t("Cancel recording", "إلغاء التسجيل")}
            onClick={cancelRecording}
          >
            <X size={16} />
          </button>
        </div>
      )}
      <form
        className="mi-composer"
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
      >
        <label className="mi-sr" htmlFor="guide-question">
          {t("Ask the museum guide", "اسأل مرشد المتحف")}
        </label>
        <textarea
          id="guide-question"
          rows={2}
          maxLength={1500}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={artifact ? t("Ask about this artifact…", "اسأل عن هذه القطعة…") : t("Ask about ancient Egypt…", "اسأل عن مصر القديمة…")}
          disabled={busy}
        />
        <div className="mi-compose-actions">
          {serviceMode === "demo" && <>
          <button
            type="button"
            className={voiceState === "recording" ? "is-recording" : ""}
            disabled={
              voiceState === "permission" ||
              voiceState === "transcribing" ||
              busy ||
              playing
            }
            onClick={() =>
              voiceState === "recording" ? recorder.current?.stop() : record()
            }
          >
            {voiceState === "recording" ? (
              <Square size={17} />
            ) : (
              <Mic size={17} />
            )}
            {voiceState === "recording"
              ? t("Stop", "إيقاف")
              : t("Voice", "صوت")}
          </button>
          <button
            type="button"
            disabled={!answer || voiceState !== "idle"}
            onClick={() => answer && speak(answer.text)}
          >
            {playing ? <Square size={17} /> : <Volume2 size={17} />}
            {playing ? t("Stop audio", "إيقاف الصوت") : t("Listen", "استمع")}
          </button>
          </>}
          <button
            type="submit"
            className="mi-send"
            disabled={!input.trim() || busy || photoPending || voiceState !== "idle"}
          >
            {busy ? (
              <LoaderCircle className="mi-spin" size={17} />
            ) : (
              <Send size={17} />
            )}
            {t("Send", "إرسال")}
          </button>
        </div>
      </form>
      <p className="mi-disclaimer">
        {serviceMode==='demo'?t('Preview guide · answers from the collection record.','مرشد تجريبي · الإجابات من سجل القطعة.'):t(
          "Explore the objects and the history of ancient Egypt.",
          "اسأل عن القطع أو عن الحياة والتاريخ في مصر القديمة.",
        )}
      </p>
    </section>
  );
}


