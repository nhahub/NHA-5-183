import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ExternalLink,
  MessageCircle,
  Image as ImageIcon,
  X,
  RotateCcw,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { halls, hallCode } from "../data/museum";
import type { Artifact, Lang } from "../data/types";

/** The object stays in the museum. This card never mounts another 3D scene. */
export default function ArtifactViewer({
  artifact: a,
  lang,
  onClose,
  onAsk,
  onInspect,
}: {
  artifact: Artifact;
  lang: Lang;
  onClose: () => void;
  onAsk: () => void;
  onInspect: (
    action: "left" | "right" | "closer" | "farther" | "reset",
  ) => void;
}) {
  const ar = lang === "ar",
    hall = halls.find((h) => h.id === a.hall);
  const [photo, setPhoto] = useState<number | null>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
  }, []);
  return (
    <aside
      className="exhibit-card"
      role="dialog"
      data-scene-panel
      aria-label={a.name}
      dir={ar ? "rtl" : "ltr"}
    >
      <header>
        <span className="eyebrow">
          {hall ? `${hallCode(hall)} · ${ar ? hall.ar : hall.en}` : ""} · {a.objectNumber}
        </span>
        <button
          ref={close}
          className="icon-button"
          onClick={onClose}
          aria-label={ar ? "إغلاق المعلومات" : "Close viewer"}
        >
          <X />
        </button>
      </header>
      <div className="exhibit-card-scroll">
        <span className="exhibit-kicker">
          {ar ? "من مجموعة مصر القديمة" : "THE EGYPTIAN COLLECTION"}
        </span>
        <h1>{a.name}</h1>
        <p className="exhibit-date">{a.date}</p>
        <div className="gold-rule" />
        <div
          className="scene-view-tools"
          role="group"
          aria-label={ar ? "زاوية رؤية القطعة" : "Object viewing angle"}
        >
          <button
            onClick={() => onInspect("left")}
            aria-label={ar ? "رؤية من اليسار" : "View from left"}
          >
            <RotateCcw size={18} />
          </button>
          <button
            onClick={() => onInspect("right")}
            aria-label={ar ? "رؤية من اليمين" : "View from right"}
          >
            <RotateCw size={18} />
          </button>
          <button
            onClick={() => onInspect("closer")}
            aria-label={ar ? "تكبير" : "Zoom in"}
          >
            <ZoomIn size={18} />
          </button>
          <button
            onClick={() => onInspect("farther")}
            aria-label={ar ? "تصغير" : "Zoom out"}
          >
            <ZoomOut size={18} />
          </button>
          <button onClick={() => onInspect("reset")}>
            {ar ? "إعادة" : "Reset"}
          </button>
        </div>
        <p className="exhibit-description">{a.description}</p>
        <dl className="exhibit-facts">
          {[
            [ar ? "العصر" : "Period", a.period],
            [ar ? "الأسرة" : "Dynasty", a.dynasty],
            [ar ? "المادة" : "Material", a.material],
            [ar ? "المصدر" : "Collection", a.source],
          ]
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
        </dl>
        <button
          className="exhibit-photo-toggle"
          onClick={() => setPhoto(photo === null ? 0 : null)}
          aria-expanded={photo !== null}
        >
          <ImageIcon size={17} />
          {a.model ? (ar ? "صور المجسم" : "3D model images") : (ar ? "صور القطعة" : "Collection photographs")}
        </button>
        {photo !== null && (
          <div className="exhibit-reference">
            <a href={a.images[photo].url} target="_blank" rel="noreferrer">
              <img
                src={a.images[photo].url}
                alt={`${a.name} — ${a.images[photo].view}`}
              />
            </a>
            {a.images.length > 1 && (
              <div className="exhibit-photo-options">
                {a.images.map((im, i) => (
                  <button
                    key={im.url}
                    aria-pressed={i === photo}
                    onClick={() => setPhoto(i)}
                  >
                    {im.view}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {/^https?:\/\//.test(a.sourceUrl) && (
          <a
            className="source-link"
            href={a.sourceUrl}
            target="_blank"
            rel="noreferrer"
          >
            {ar ? "سجل القطعة ومصدرها" : "Object record & provenance"}{" "}
            <ExternalLink size={14} />
          </a>
        )}
        <p className="exhibit-provenance">
          {a.model
            ? a.model.note
            : ar
              ? "تجسيم بصري تقريبي من صور القطعة، وليس مسحًا ثلاثي الأبعاد؛ العمق والأجزاء غير المصوّرة تقديرية."
              : "Approximate display geometry from collection photographs, not a 3D scan. Depth and unseen surfaces are illustrative."}
        </p>
      </div>
      <footer>
        <button className="exhibit-ask" onClick={onAsk}>
          <img src="/pharaoh-guide-gold.webp" alt="" />
          <span>
            MuseAI
            <small>{ar ? "اسأل عن هذه القطعة" : "Ask about this object"}</small>
          </span>
          <MessageCircle size={19} />
        </button>
        <button className="text-button" onClick={onClose}>
          <ArrowLeft size={16} />
          {ar ? "متابعة التجول" : "Continue exploring"}
        </button>
      </footer>
    </aside>
  );
}
