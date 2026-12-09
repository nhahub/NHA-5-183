import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Headphones, LoaderCircle } from "lucide-react";
import { Brand } from "./Brand";
import type { Lang } from "../data/types";

export default function Entrance({ lang, tools, opening, ready, onOpen, onEntered }: {
  lang: Lang; tools: ReactNode; opening: boolean; ready: boolean; onOpen: () => void; onEntered: () => void;
}) {
  const t = (en: string, ar: string) => lang === "ar" ? ar : en;
  const [elapsed, setElapsed] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const entered = useRef(false);
  useEffect(() => {
    if (!opening) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = setTimeout(() => setElapsed(true), reduced ? 250 : 4300);
    const wait = setTimeout(() => setWaiting(true), 4500);
    return () => { clearTimeout(timer); clearTimeout(wait); };
  }, [opening]);
  useEffect(() => {
    if (elapsed && ready && !entered.current) { entered.current = true; onEntered(); }
  }, [elapsed, ready, onEntered]);
  return <section className={`museum-entrance ${opening ? "is-opening" : ""}`} aria-label={t("Temple entrance", "مدخل المعبد")}>
    <div className="temple-photo-stage">
      <div className="photo-facade facade-top" aria-hidden="true" />
      <div className="photo-facade facade-left" aria-hidden="true" />
      <div className="photo-facade facade-right" aria-hidden="true" />
      <div className="photo-facade facade-bottom" aria-hidden="true" />
      <button className="temple-door" onClick={onOpen} disabled={opening} aria-label={t("Open the temple doors and enter the museum", "افتح أبواب المعبد وادخل المتحف")}>
        {["left", "right"].map(side => <span className={"photo-door door-"+side} key={side}><picture><source media="(max-width: 700px)" srcSet="/temple-door-mobile.webp"/><img src="/temple-door.webp" alt="" draggable={false}/></picture></span>)}
        <span className="door-invitation"><span>{t("OPEN THE DOORS", "افتح الأبواب")}</span><small>{t("Your journey begins here", "من هنا تبدأ رحلتك")}</small></span>
      </button>
    </div>
    <div className="entrance-tone" aria-hidden="true" />
    <header className="main-header"><Brand />{tools}</header>
    <div className="entrance-heading"><span className="entrance-kicker">{t("A JOURNEY BEYOND TIME", "رحلة عبر الزمن")}</span><h1>Musi <em>Ai</em></h1></div>
    <div className="entrance-note"><Headphones size={16} /><span>{t("Enter with sound · Arabic welcome story", "ادخل مع الصوت · حكاية ترحيبية بالعربية")}</span></div>
    <a className="entrance-discover" href="/explore">{t("Discover the collection", "اكتشف المجموعة")}<ArrowUpRight size={16} /></a>
    {opening && <p className="entrance-opening-status" role="status">{waiting && !ready ? <><LoaderCircle className="mi-spin" size={17} />{t("Preparing your museum…", "نجهّز المتحف لاستقبالك…")}</> : t("Step into the story", "خطوة إلى قلب الحكاية")}</p>}
  </section>;
}
