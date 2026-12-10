import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, Headphones, Pause, Play, RotateCcw, SkipForward, X } from "lucide-react";
import type { Lang } from "../data/types";
import { museumApi, serviceMode } from "../intelligence/client";
import { introduction, INTRO_SESSION_KEY } from "../audio/intro";
import { duckMusic } from "../audio/soundscape";

type Status = "idle" | "loading" | "playing" | "paused" | "done" | "unavailable";
export default function Introduction({ active, start, lang }: { active: boolean; start: number; lang: Lang }) {
  const [status, setStatus] = useState<Status>("idle");
  const [transcript, setTranscript] = useState(false);
  const [chapter, setChapter] = useState(0);
  const [narrationLang, setNarrationLang] = useState<Lang>("ar");
  const token = useRef(0), current = useRef(0), speech = useRef<SpeechSynthesisUtterance | null>(null);
  const player = useRef<HTMLAudioElement | null>(null), url = useRef("");
  const request = useRef<AbortController | null>(null), started = useRef(false);
  const t = (en: string, ar: string) => lang === "ar" ? ar : en;
  const stop = useCallback(() => {
    token.current++;
    request.current?.abort();
    player.current?.pause();
    if (speech.current) { window.speechSynthesis?.cancel(); speech.current = null; }
    duckMusic("introduction", false);
    if (url.current) { URL.revokeObjectURL(url.current); url.current = ""; }
    player.current = null;
  }, []);
  const markVisited = () => { try { sessionStorage.setItem(INTRO_SESSION_KEY, "seen"); } catch {} };
  async function play(language: Lang = narrationLang, fromChapter = 0) {
    stop();
    markVisited();
    setNarrationLang(language);
    const id = token.current;
    current.current = fromChapter; setChapter(fromChapter); setStatus("loading");
    const unavailable = () => { if (token.current === id) { setStatus("unavailable"); setTranscript(true); duckMusic("introduction", false); } };
    const recording = language === "ar"
      ? (import.meta.env.VITE_MUSEAI_INTRO_AR_URL || "/audio/introduction-ar-ali.mp3")
      : (import.meta.env.VITE_MUSEAI_INTRO_EN_URL || "/audio/introduction-en-ali.mp3");
    if (recording) {
      setChapter(-1);
      const audio = new Audio(recording); player.current = audio;
      audio.onplay = () => { if (token.current === id) { setStatus("playing"); duckMusic("introduction", true); } };
      audio.onended = () => { if (token.current === id) { setStatus("done"); duckMusic("introduction", false); } };
      audio.onerror = unavailable;
      try { await audio.play(); } catch { unavailable(); }
      return;
    }
    if (serviceMode === "api") {
      const controller = new AbortController(); request.current = controller;
      try {
        const blob = await museumApi.speak(introduction[language].join("\n\n"), language, controller.signal);
        if (token.current !== id) return;
        url.current = URL.createObjectURL(blob);
        const audio = new Audio(url.current); player.current = audio;
        audio.onplay = () => { if (token.current === id) { setStatus("playing"); duckMusic("introduction", true); } };
        audio.onended = () => { if (token.current === id) { setStatus("done"); duckMusic("introduction", false); } };
        audio.onerror = unavailable;
        await audio.play();
      } catch { unavailable(); }
      return;
    }
    const synth = window.speechSynthesis;
    if (!synth) { unavailable(); return; }
    // Voices can arrive asynchronously; never substitute English for Arabic.
    for (let attempt = 0; attempt < 12 && !synth.getVoices().some(v => v.lang.startsWith(language)); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      if (token.current !== id) return;
    }
    const voices = synth.getVoices().filter(v => v.lang.toLowerCase().startsWith(language));
    const voice = voices.find(v => /hamdan|hamed|shakir|bassel|male/i.test(v.name)) ?? voices.find(v => /natural|online|google/i.test(v.name)) ?? voices.find(v => v.lang === "ar-EG") ?? voices[0];
    if (!voice) { unavailable(); return; }
    const sayChapter = () => {
      if (token.current !== id) return;
      if (current.current >= introduction[language].length) { setStatus("done"); speech.current = null; duckMusic("introduction", false); return; }
      const utterance = new SpeechSynthesisUtterance(introduction[language][current.current]);
      speech.current = utterance; utterance.voice = voice; utterance.lang = voice.lang; utterance.rate = language === "ar" ? 0.92 : 0.97; utterance.pitch = 0.85;
      utterance.onstart = () => { if (token.current === id) { setStatus("playing"); setChapter(current.current); duckMusic("introduction", true); } };
      utterance.onend = () => { current.current++; sayChapter(); };
      utterance.onerror = unavailable;
      synth.speak(utterance);
    };
    sayChapter();
  }
  function pause() {
    if (status === "playing") {
      if (player.current) player.current.pause(); else window.speechSynthesis?.pause();
      setStatus("paused"); duckMusic("introduction", false);
    } else if (status === "paused") {
      if (player.current) {
        void player.current.play().then(() => { setStatus("playing"); duckMusic("introduction", true); }).catch(() => setStatus("unavailable"));
      } else if (speech.current && window.speechSynthesis?.speaking) {
        window.speechSynthesis.resume(); setStatus("playing"); duckMusic("introduction", true);
      } else void play(narrationLang, current.current);
    } else void play();
  }
  useEffect(() => {
    if (!active || !start || started.current) return;
    const timer = setTimeout(() => {
      started.current = true;
      try { if (sessionStorage.getItem(INTRO_SESSION_KEY)) { setStatus("done"); return; } } catch {}
      void play("ar");
    }, 50);
    return () => clearTimeout(timer);
  }, [active, start]);
  useEffect(() => { if (!active) { stop(); if (started.current) setStatus("done"); } }, [active, stop]);
  useEffect(() => {
    const pauseForGuide = () => {
      if (status !== "playing" && status !== "loading") return;
      if (status === "loading") { stop(); setStatus("done"); }
      else {
        player.current?.pause();
        if (speech.current) {
          token.current++;
          speech.current.onend = null; speech.current.onerror = null;
          window.speechSynthesis?.cancel(); speech.current = null;
        }
        setStatus("paused"); duckMusic("introduction", false);
      }
    };
    window.addEventListener("musiai:guide-open", pauseForGuide);
    const visibility = () => { if (document.hidden) pauseForGuide(); };
    document.addEventListener("visibilitychange", visibility);
    return () => { window.removeEventListener("musiai:guide-open", pauseForGuide); document.removeEventListener("visibilitychange", visibility); };
  }, [status, stop]);
  useEffect(() => stop, [stop]);
  if (!active) return null;
  return <aside className={`intro-audio ${status === "done" || status === "idle" ? "is-compact" : ""}`} aria-label={t("Welcome narration", "حكاية البداية")}>
    <div className="intro-title"><Headphones size={18} /><span>{t("A story begins", "هنا تبدأ الحكاية")}<small>{t("The Nile, a civilization, and you", "النيل، حضارة، وأنت")}</small></span></div>
    <div className="intro-actions">
      <button onClick={pause} disabled={status === "loading"} aria-label={status === "playing" ? t("Pause narration", "إيقاف السرد مؤقتًا") : t("Play narration", "تشغيل السرد")} title={t("Play / pause", "تشغيل / إيقاف مؤقت")}>{status === "playing" ? <Pause /> : <Play />}</button>
      <button onClick={() => void play()} aria-label={t("Replay introduction", "إعادة المقدمة")}><RotateCcw /></button>
      {!['idle','done'].includes(status) && <button onClick={() => { stop(); setStatus("done"); setTranscript(false); markVisited(); }} aria-label={t("Skip introduction", "تخطي المقدمة")}><SkipForward /></button>}
      <button onClick={() => setTranscript(v => !v)} aria-label={t("Read introduction", "قراءة المقدمة")} aria-expanded={transcript}><BookOpen /></button>
    </div>
    {status === "loading" && <p role="status">{t("Preparing the narration…", "جارٍ تجهيز السرد…")}</p>}
    {status === "unavailable" && <p role="status">{t("The narration could not start. Press Play to retry, or read the story here.", "تعذّر تشغيل المقدمة الصوتية. اضغط تشغيل لإعادة المحاولة، أو اقرأ الحكاية هنا.")}</p>}
    {transcript && <div className="intro-transcript" dir={narrationLang === "ar" ? "rtl" : "ltr"}>
      <header><select aria-label={t("Narration language", "لغة السرد")} value={narrationLang} onChange={e => { stop(); setStatus("idle"); setNarrationLang(e.target.value as Lang); }}><option value="ar">العربية</option><option value="en">English</option></select><button aria-label={t("Close transcript", "إغلاق النص")} onClick={() => setTranscript(false)}><X /></button></header>
      {introduction[narrationLang].map((p, i) => <p key={p} className={i === chapter && status === "playing" ? "reading" : ""}>{p}</p>)}
      {!(narrationLang === "ar" ? import.meta.env.VITE_MUSEAI_INTRO_AR_URL : import.meta.env.VITE_MUSEAI_INTRO_EN_URL) && <small className="intro-attribution">{t("Narration", "السرد الصوتي")} · <a href="https://elevenlabs.io" target="_blank" rel="noreferrer">elevenlabs.io</a></small>}
    </div>}
  </aside>;
}
