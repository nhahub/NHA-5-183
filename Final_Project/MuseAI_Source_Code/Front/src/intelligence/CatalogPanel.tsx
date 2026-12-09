import { useEffect, useRef, useState } from "react";
import type { Lang } from "../data/types";
import { museumApi } from "./client";
import type { Source } from "./contracts";
import { SourceLinks } from "./GuidePanel";
import { track } from "./telemetry";

type Item = { artifactId: string; title: string };
type Hit = Awaited<ReturnType<typeof museumApi.searchCatalog>>[number];

export default function CatalogPanel({lang, selected, select}: {
  lang: Lang; selected: Item | null; select: (item: Item) => void;
}) {
  const ar = lang === "ar";
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [passage, setPassage] = useState("");
  const [refs, setRefs] = useState<Source[]>([]);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [answerRefs, setAnswerRefs] = useState<Source[]>([]);
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const searchRequest = useRef<AbortController | null>(null);
  const answerRequest = useRef<AbortController | null>(null);
  useEffect(() => () => { searchRequest.current?.abort(); answerRequest.current?.abort(); }, []);
  useEffect(() => {
    answerRequest.current?.abort();
    setAsking(false); setAnswer(""); setAnswerRefs([]); setQuestion(""); setPassage(""); setRefs([]); setError("");
    if (!selected) { setBusy(false); return; }
    const controller = new AbortController();
    setBusy(true);
    museumApi.story(selected.artifactId, lang, controller.signal)
      .then(data => { if (!controller.signal.aborted) { setPassage(data.story); setRefs(data.sources); } })
      .catch(() => { if (!controller.signal.aborted) setError(ar ? "تعذّر تحميل القصة." : "Could not load the story."); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [selected, lang, ar]);

  function openHit(hit: Hit) {
    track({kind:"artifact_search", artifactId:hit.artifactId, language:lang, mode:"api"});
    select({artifactId:hit.artifactId, title:(ar && hit.titleAr) || hit.title});
  }
  async function search() {
    searchRequest.current?.abort();
    const controller = new AbortController();
    searchRequest.current = controller;
    setError(""); setHits(null); setSearching(true);
    try {
      const result = await museumApi.searchCatalog(query.trim(), controller.signal);
      if (controller.signal.aborted) return;
      setHits(result);
      const exact = result.filter(item => [item.artifactId,item.title,item.titleAr].some(s => s.toLowerCase() === query.trim().toLowerCase()));
      if (exact.length === 1) openHit(exact[0]);
    } catch { if (!controller.signal.aborted) setError(ar ? "تعذّر البحث." : "Search unavailable."); }
    finally { if (!controller.signal.aborted) setSearching(false); }
  }
  async function ask() {
    if (!selected) return;
    answerRequest.current?.abort();
    const controller = new AbortController();
    answerRequest.current = controller;
    setAsking(true); setAnswer(""); setAnswerRefs([]); setError("");
    try {
      const result = await museumApi.catalogAnswer(selected.artifactId, question, lang, controller.signal);
      if (!controller.signal.aborted) { setAnswer(result.answer); setAnswerRefs(result.sources); }
    } catch { if (!controller.signal.aborted) setError(ar ? "تعذّر جلب الإجابة." : "Could not load the answer."); }
    finally { if (!controller.signal.aborted) setAsking(false); }
  }
  return <section className="mi-upload" style={{display:"block"}} aria-label={ar ? "كتالوج القطع" : "Artifact catalog"}>
    <form onSubmit={e => {e.preventDefault(); void search();}}>
      <label>{ar ? "ابحث في الكتالوج الكامل" : "Search the full catalog"} <input value={query} maxLength={160} onChange={e=>setQuery(e.target.value)} /></label>
      <button className="mi-button" disabled={!query.trim() || searching}>{ar ? "بحث" : "Search"}</button>
    </form>
    {hits && <ul>{hits.map(hit => <li key={hit.artifactId}><button className="mi-link-button" onClick={()=>openHit(hit)}>{(ar && hit.titleAr) || hit.title} · {hit.artifactId} {hit.exhibited ? "" : ar ? "· خارج المعرض" : "· Outside the exhibition"}</button></li>)}</ul>}
    {hits?.length === 0 && <p>{ar ? "مفيش نتيجة مطابقة في الكتالوج." : "No matching catalog record."}</p>}
    {selected && <article aria-live="polite"><h3>{selected.title}</h3>
      {busy ? <p>{ar ? "جارٍ تحميل القصة…" : "Loading story…"}</p> : <p style={{whiteSpace:"pre-line"}}>{passage}</p>}
      <SourceLinks sources={refs} lang={lang} />
      <form onSubmit={e=>{e.preventDefault(); void ask();}}>
        <label>{ar ? "سؤال عن القطعة" : "Ask about this object"} <input value={question} maxLength={1500} onChange={e=>setQuestion(e.target.value)} /></label>
        <button className="mi-button" disabled={busy || asking || !question.trim()}>{asking ? (ar ? "جارٍ البحث…" : "Looking up…") : (ar ? "اسأل" : "Ask")}</button>
      </form>
      {answer && <><p>{answer}</p><SourceLinks sources={answerRefs} lang={lang} /></>}
    </article>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
