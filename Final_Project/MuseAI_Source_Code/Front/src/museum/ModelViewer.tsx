import { Suspense, useCallback, useEffect, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { RotateCcw, X } from "lucide-react";
import { ModelBoundary, NefertitiModel, nefertiti } from "./NefertitiModel";
import type { Lang } from "../data/types";

export default function ModelViewer({ lang, onClose }: { lang: Lang; onClose: () => void }) {
  const ar = lang === "ar";
  const [view, setView] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const onReady = useCallback(() => setLoaded(true), []);
  const onError = useCallback(() => setFailed(true), []);
  useEffect(() => { document.exitPointerLock?.(); }, []);
  const fallback = <p className="model-message">{ar ? "تعذر فتح المجسم. أغلق النافذة وحاول مرة أخرى." : "The model could not load. Close this window and try again."}</p>;
  return <div className="modal-backdrop">
    <section className="model-viewer" role="dialog" aria-modal="true" aria-label={ar ? "مجسم نفرتيتي" : "Nefertiti 3D model"}>
      <header>
        <div><span className="eyebrow">{ar ? "عرض ثلاثي الأبعاد" : "3D EXHIBIT"}</span><h2>{ar ? "نفرتيتي" : "Nefertiti"}</h2></div>
        <button className="icon-button" onClick={onClose} aria-label={ar ? "إغلاق" : "Close 3D model"}><X /></button>
      </header>
      <div className="model-stage">
        {!loaded && !failed && <p className="model-message">{ar ? "جارٍ تحميل المجسم…" : "Loading the 3D model…"}</p>}
        {failed ? fallback : <ModelBoundary fallback={fallback} onError={onError}>
          <Canvas key={view} camera={{ position: [0, .825, 4.8], fov: 40 }} dpr={[1, 1.5]}
            onCreated={({ gl }) => gl.domElement.addEventListener("webglcontextlost", () => setFailed(true))} fallback={fallback}>
            <color attach="background" args={["#09202f"]} />
            <ambientLight intensity={1.8} />
            <directionalLight position={[3, 5, 5]} intensity={3} color="#ffddb3" />
            <directionalLight position={[-4, 2, 1]} intensity={1.4} color="#bbdfed" />
            <Suspense fallback={null}><ReadyModel onReady={onReady} /></Suspense>
            <OrbitControls target={[0, .825, 0]} minDistance={1.8} maxDistance={8} enablePan={false} />
          </Canvas>
        </ModelBoundary>}
      </div>
      <footer>
        <p>{ar ? "اسحب لتدوير المجسم، واستخدم عجلة الفأرة أو إصبعين للتكبير." : "Drag to rotate. Scroll or pinch to zoom."}</p>
        <button className="outline-button" onClick={() => setView(v => v + 1)}><RotateCcw />{ar ? "إعادة العرض" : "Reset view"}</button>
        <p>{ar ? "مسح ثلاثي الأبعاد لنسخة من تمثال نفرتيتي." : "A 3D scan of a replica of the Nefertiti bust."}</p>
        <a href={nefertiti.source} target="_blank" rel="noreferrer">{nefertiti.credit} · {nefertiti.license}</a>
      </footer>
    </section>
  </div>;
}

function ReadyModel({ onReady }: { onReady: () => void }) {
  useEffect(onReady, [onReady]);
  return <NefertitiModel />;
}
