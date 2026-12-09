import { useState } from "react";
import { X } from "lucide-react";
import type { Artifact, Lang } from "../data/types";
import type { Level } from "../intelligence/contracts";
import GuidePanel from "../intelligence/GuidePanel";
import "../intelligence/experience.css";

export default function Assistant({
  artifact,
  lang,
  onClose,
  onQuestion,
}: {
  artifact: Artifact | null;
  lang: Lang;
  onClose: () => void;
  onQuestion: () => void;
}) {
  const [level, setLevel] = useState<Level>("normal");
  return (
    <aside
      className="assistant-panel mi-museum-assistant"
      role="dialog"
      data-scene-panel
      aria-label={lang === "ar" ? "مرشد Musi Ai" : "Musi Ai guide"}
      dir={lang === "ar" ? "rtl" : "ltr"}
    >
      <header>
        <label>
          {lang === "ar" ? "تفصيل الشرح" : "Explanation depth"}{" "}
          <select
            aria-label={lang === "ar" ? "تفصيل الشرح" : "Explanation depth"}
            value={level}
            onChange={(e) => setLevel(e.target.value as Level)}
          >
            {["simple", "normal", "detailed"].map((v, i) => (
              <option key={v} value={v}>
                {lang === "ar"
                  ? ["مبسط", "عادي", "تفصيلي"][i]
                  : ["Simple", "Normal", "Detailed"][i]}
              </option>
            ))}
          </select>
        </label>
        <button
          className="icon-button"
          onClick={onClose}
          aria-label={lang === "ar" ? "إغلاق المرشد" : "Close guide"}
        >
          <X />
        </button>
      </header>
      <GuidePanel
        key={(artifact?.id ?? "general") + lang + level}
        artifact={artifact}
        lang={lang}
        level={level}
        onQuestion={onQuestion}
      />
    </aside>
  );
}
