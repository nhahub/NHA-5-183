import { useDialogFocus } from "./components/useDialogFocus";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Compass,
  Cuboid,
  Expand,
  Minimize,
  PanelTopOpen,
  PanelTopClose,
  Home,
  Info,
  LibraryBig,
  MessageCircle,
  Move,
  Search,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Brand, Eye } from "./components/Brand";
const ArtifactViewer = lazy(() => import("./components/ArtifactViewer"));
const Assistant = lazy(() => import("./components/Assistant"));
const Quiz = lazy(() => import("./components/Quiz"));
const Introduction = lazy(() => import("./components/Introduction"));
import { setMusicEnabled, stopSoundscape } from "./audio/soundscape";
import Entrance from "./components/Entrance";
import { artifacts, halls, populatedHalls, hallCount, hallCode } from "./data/museum";
import type { Artifact, HallId, Lang } from "./data/types";
import { emptyProgress, readProgress, saveProgress } from "./services/progress";
import { track } from "./intelligence/telemetry";
import { serviceMode } from "./intelligence/client";
const MuseumScene = lazy(() => import("./museum/MuseumScene"));
const directMuseum = window.location.pathname === "/museum";
const entryArtifact = artifacts.find(
  (a) => a.id === new URLSearchParams(window.location.search).get("artifact"),
);

export default function App() {
  const [lang, setLang] = useState<Lang>(() => {
    try {
      return localStorage.getItem("museai.lang") === "en" ? "en" : "ar";
    } catch {
      return "ar";
    }
  });
  const ar = lang === "ar";
  const [scene, setScene] = useState<"landing" | "museum" | "summary">(
    entryArtifact || directMuseum ? "museum" : "landing",
  );
  const [progress, setProgress] = useState(readProgress);
  const [selected, setSelected] = useState<Artifact | null>(
    entryArtifact ?? null,
  );
  const [assistant, setAssistant] = useState(false);
  const [guideArtifact, setGuideArtifact] = useState<Artifact | null>(null);
  const [opening, setOpening] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);
  const [introStart, setIntroStart] = useState(0);
  const [galleryMenu, setGalleryMenu] = useState(false);
  const [inspectionView, setInspectionView] = useState({ angle: 0, zoom: 1 });
  const [quiz, setQuiz] = useState(false);
  const [collection, setCollection] = useState(false);
  const [search, setSearch] = useState("");
  const [collectionHall, setCollectionHall] = useState("");
  const [help, setHelp] = useState(false);
  const [room, setRoom] = useState<HallId>("lobby");
  const [destination, setDestination] = useState<{
    hall: HallId;
    serial: number;
  }>({ hall: entryArtifact?.hall ?? "lobby", serial: 0 });
  const [near, setNear] = useState<Artifact | null>(null);
  const [nearShowcase, setNearShowcase] = useState(false);

  const openShowcase = useCallback(() =>
    examine(artifacts.find((a) => a.id === "NEFERTITI_REPLICA")!), []);
  const [locked, setLocked] = useState(false);
  const [sound, setSound] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(
    !!document.fullscreenElement,
  );
  const [showHud, setShowHud] = useState(false);
  useEffect(() => {
    const changed = () => {
      setIsFullscreen(!!document.fullscreenElement);
      setShowHud(false);
    };
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  useEffect(() => {
    const toggle = (e: KeyboardEvent) => {
      if (
        scene === "museum" &&
        isFullscreen &&
        e.code === "KeyH" &&
        !/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement)?.tagName)
      ) {
        e.preventDefault();
        document.exitPointerLock?.();
        setShowHud((v) => !v);
      }
    };
    window.addEventListener("keydown", toggle);
    return () => window.removeEventListener("keydown", toggle);
  }, [scene, isFullscreen]);
  const [notice, setNotice] = useState("");
  const [touchMove, setTouchMove] = useState({ x: 0, z: 0 });
  const soundPreference = useRef<boolean | null>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  useDialogFocus(!!selected || assistant || quiz || collection || help);
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  useEffect(() => {
    if (entryArtifact)
      setProgress((p) =>
        p.discovered.includes(entryArtifact.id)
          ? p
          : { ...p, discovered: [...p.discovered, entryArtifact.id] },
      );
  }, []);
  useEffect(() => {
    saveProgress(progress);
  }, [progress]);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = ar ? "rtl" : "ltr";
    try {
      localStorage.setItem("museai.lang", lang);
    } catch {}
  }, [lang, ar]);
  useEffect(() => {
    if (scene === "museum" && room !== "lobby")
      setProgress((p) =>
        p.halls.includes(room) ? p : { ...p, halls: [...p.halls, room] },
      );
  }, [room, scene]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5500);
    return () => clearTimeout(timer);
  }, [notice]);
  const closeViewer = useCallback(() => {
    setSelected(null);
    setAssistant(false);
    lastFocus.current?.focus();
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (assistant) setAssistant(false);
        else if (selected) closeViewer();
        else if (quiz) setQuiz(false);
        else if (galleryMenu) setGalleryMenu(false);
        else if (collection) setCollection(false);
        else setHelp(false);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [assistant, selected, quiz, galleryMenu, collection, closeViewer]);
  const examine = useCallback((a: Artifact) => {
    track({ kind: "artifact_view", artifactId: a.id });
    lastFocus.current = document.activeElement as HTMLElement;
    document.exitPointerLock?.();
    setSelected(a);
    setInspectionView({ angle: 0, zoom: 1 });
    setCollection(false);
    setProgress((p) =>
      p.discovered.includes(a.id)
        ? p
        : { ...p, discovered: [...p.discovered, a.id] },
    );
  }, []);
  const onPosition = useCallback((x: number, z: number, hall: HallId) => {
    setRoom(hall);
  }, []);
  const navigate = (hall: HallId) => {
    setSelected(null);
    setAssistant(false);
    setDestination((d) => ({ hall, serial: d.serial + 1 }));
    setGalleryMenu(false);
    setHelp(false);
    setScene("museum");
  };
  const enter = () => {
    if (opening) return;
    setOpening(true);
    setSceneReady(false);
    setDestination((d) => ({ hall: "lobby", serial: d.serial + 1 }));
    setHelp(false);
    if (soundPreference.current !== false) void setMusicEnabled(true).then(() => setSound(true)).catch(() => setSound(false));
  };
  const finishEntrance = useCallback(() => { setOpening(false); setScene("museum"); setIntroStart(n => n + 1); }, []);
  const onSceneReady = useCallback(() => setSceneReady(true), []);
  const openQuiz = () => {
    if (serviceMode === "api") window.location.assign("/explore?view=learn");
    else setQuiz(true);
  };
  const openGuide = () => {
    document.exitPointerLock?.();
    setGuideArtifact(selected ?? near);
    setAssistant(true);
  };
  useEffect(() => { if (assistant) window.dispatchEvent(new Event("musiai:guide-open")); }, [assistant]);
  useEffect(() => () => stopSoundscape(), []);
  const toggleSound = async () => {
    try {
      soundPreference.current = !sound;
      await setMusicEnabled(!sound);
      setSound(!sound);
    } catch {
      setNotice(
        t(
          "Audio is unavailable in this browser.",
          "الصوت غير متاح في هذا المتصفح.",
        ),
      );
    }
  };
  const fullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else {
        setHelp(false);
        setGalleryMenu(false);
        setCollection(false);
        setSelected(null);
        setAssistant(false);
        await document.documentElement.requestFullscreen();
      }
    } catch {
      setNotice(
        t(
          "Fullscreen is unavailable in this browser.",
          "ملء الشاشة غير متاح في هذا المتصفح.",
        ),
      );
    }
  };
  const tools = (
    <div className="global-controls">
      <a
        className="icon-button"
        href={selected ? `/explore?artifact=${selected.id}` : "/explore"}
        aria-label={t(
          "Discovery, tours and learning",
          "الاكتشاف والجولات والتعلم",
        )}
        title={t("Discovery, tours and learning", "الاكتشاف والجولات والتعلم")}
      >
        <Sparkles size={19} />
      </a>
      <button
        className="language-switch"
        onClick={() => setLang(ar ? "en" : "ar")}
        aria-label="Switch language"
      >
        {ar ? "EN" : "العربية"}
        <span>⌄</span>
      </button>
      <span className="control-divider" />
      <button
        className="icon-button"
        title={t("Ambient sound", "صوت محيطي")}
        aria-label={
          sound
            ? t("Mute sound", "كتم الصوت")
            : t("Enable sound", "تشغيل الصوت")
        }
        onClick={toggleSound}
      >
        {sound ? <Volume2 /> : <VolumeX />}
      </button>
      <button
        className="icon-button"
        title={t("Fullscreen", "ملء الشاشة")}
        aria-label="Fullscreen"
        onClick={fullscreen}
      >
        <Expand />
      </button>
    </div>
  );
  const hall = halls.find((h) => h.id === room) ?? halls[0];
  const requiredVisited = progress.halls.filter((id) =>
    populatedHalls.some((h) => h.id === id),
  ).length;
  const collectionItems = artifacts.filter(
    (a) =>
      (!collectionHall || a.hall === collectionHall) &&
      `${a.name} ${a.id} ${a.category} ${a.dynasty} ${a.material} ${a.description}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  return (
    <main
      className={`app ${scene}${scene === "museum" && isFullscreen && !showHud ? " immersive" : ""}`}
    >
      {scene === "landing" && <Entrance lang={lang} tools={tools} opening={opening} ready={sceneReady} onOpen={enter} onEntered={finishEntrance} />}
      {(scene === "museum" || opening) && (
        <>
          <Suspense
            fallback={
              <div className="loading-screen">
                <Eye />
                <h1>MuseAI</h1>
                <p>
                  {t("Opening the doors to the past…", "نفتح أبواب الماضي…")}
                </p>
                <span />
              </div>
            }
          >
            <MuseumScene
              focusArtifact={selected}
              inspectionView={inspectionView}
              lang={lang}
              paused={opening || !!selected || assistant || quiz || collection || help || galleryMenu}
              cinematic={opening}
              onReady={onSceneReady}
              destination={destination}
              discovered={progress.discovered}
              onExamine={examine}
              onPosition={onPosition}
              onNear={setNear}
              onShowcase={openShowcase}
              onShowcaseNear={setNearShowcase}
              onLock={setLocked}
              touchMove={touchMove}
            />
          </Suspense>
          <div className="museum-vignette" />
          {isFullscreen && (
            <div className="immersive-controls">
              <button
                className="icon-button"
                aria-label={t(
                  showHud ? "Hide controls" : "Show controls",
                  showHud ? "إخفاء القوائم" : "إظهار القوائم",
                )}
                title={t(
                  "Show / hide controls · H",
                  "إظهار / إخفاء القوائم · H",
                )}
                onClick={() => setShowHud((v) => !v)}
              >
                {showHud ? <PanelTopClose /> : <PanelTopOpen />}
              </button>
              <button
                className="icon-button"
                aria-label={t("Exit fullscreen", "الخروج من ملء الشاشة")}
                title={t("Exit fullscreen", "الخروج من ملء الشاشة")}
                onClick={fullscreen}
              >
                <Minimize />
              </button>
            </div>
          )}
          <header className="main-header museum-header">
            <button
              className="brand-home"
              onClick={() => { setScene("landing"); setGalleryMenu(false); }}
              aria-label={t("Home", "الرئيسية")}
            >
              <Brand />
            </button>
            <div className="gallery-picker">
              <button onClick={() => { document.exitPointerLock?.(); setGalleryMenu(v => !v); }} aria-expanded={galleryMenu} aria-label={t("Choose a gallery", "اختر قاعة")}><span>{hallCode(hall)}</span>{ar ? hall.ar : hall.en}<ChevronRight size={15} /></button>
              {galleryMenu && <nav aria-label={t("Galleries", "القاعات")}>
                {[halls[0], ...populatedHalls].map(h => <button key={h.id} aria-current={room === h.id ? "location" : undefined} onClick={() => navigate(h.id)}><span>{hallCode(h)}</span>{ar ? h.ar : h.en}</button>)}
              </nav>}
            </div>
            {tools}
          </header>
          <aside className="objectives">
            <div className="eyebrow">
              <Compass />
              {t("YOUR JOURNEY", "رحلتك")}
            </div>
            <h3>{t("A world to discover", "عالم يستحق الاكتشاف")}</h3>
            {[
              [
                t("Artifacts discovered", "القطع المكتشفة"),
                progress.discovered.length,
                artifacts.length,
              ],
              [
                t("Exhibition halls visited", "قاعات المعارض التي زرتها"),
                requiredVisited,
                populatedHalls.length,
              ],
              [
                t("Conversations with MuseAI", "أسئلة إلى MuseAI"),
                Math.min(progress.questions, 3),
                3,
              ],
            ].map(([label, count, total]) => (
              <div className="objective" key={label}>
                <div>
                  <span>{label}</span>
                  <strong>
                    {count}
                    <em> / {total}</em>
                  </strong>
                </div>
                <div className="progress-track">
                  <span
                    style={{
                      width: `${(Number(count) / Number(total)) * 100}%`,
                    }}
                  />
                </div>
              </div>
            ))}
            {progress.discovered.length >= 3 && (
              <button className="quiz-invite" onClick={openQuiz}>
                <Trophy />
                {t(
                  "Ready to test your discoveries?",
                  "هل أنت مستعد لاختبار معلوماتك؟",
                )}
                <ChevronRight />
              </button>
            )}
          </aside>
          <nav
            className="museum-toolbar"
            aria-label={t("Museum tools", "أدوات المتحف")}
          >
            {[
              {
                icon: <Cuboid />,
                label: t("Nefertiti in 3D", "نفرتيتي ثلاثية الأبعاد"),
                action: openShowcase,
              },
              {
                icon: <LibraryBig />,
                label: t("Artifact collection", "مجموعة القطع"),
                action: () => setCollection(true),
              },
              {
                icon: <Trophy />,
                label: t("Discovery quiz", "اختبار المعرفة"),
                action: openQuiz,
              },
              {
                icon: <Info />,
                label: t("Navigation help", "مساعدة التنقل"),
                action: () => setHelp(true),
              },
              { icon: <ArrowRight />, label: t("Finish your visit", "إنهاء الزيارة"), action: () => setScene("summary") },
            ].map((b) => (
              <button
                key={b.label}
                className="icon-button"
                aria-label={b.label}
                title={b.label}
                onClick={b.action}
              >
                {b.icon}
              </button>
            ))}
          </nav>
          <button className="pharaoh-guide-trigger" onClick={openGuide} aria-label={t("Open Musi Ai guide", "افتح مرشد Musi Ai")} aria-expanded={assistant}><img src="/pharaoh-guide-gold.webp" alt="" /><span>{t("Ask your guide", "اسأل مرشدك")}</span></button>
          {!selected && !assistant && !help && !galleryMenu && !collection && !quiz && (
            <>
              <span className="crosshair" />
              {nearShowcase ? (
                <button className="interaction-prompt" onClick={openShowcase}>
                  <kbd>E</kbd>
                  <span>
                    {t(
                      "Explore Nefertiti in 3D",
                      "استكشف نفرتيتي ثلاثية الأبعاد",
                    )}
                  </span>
                  <Cuboid />
                </button>
              ) : near ? (
                <button
                  className="interaction-prompt"
                  onClick={() => examine(near)}
                >
                  <kbd>E</kbd>
                  <span>
                    {t("Examine artifact", "افحص القطعة")}
                    <small>{near.name}</small>
                  </span>
                  <Search />
                </button>
              ) : (
                !locked && (
                  <button
                    className="look-hint"
                    onClick={() => {
                      const canvas = document.querySelector("canvas");
                      canvas
                        ?.requestPointerLock?.()
                        ?.catch(() =>
                          setNotice(
                            t(
                              "Drag the scene to look around.",
                              "اسحب المشهد للنظر حولك.",
                            ),
                          ),
                        );
                    }}
                  >
                    <Move />
                    {t(
                      "Click the scene to look around",
                      "انقر على المشهد للنظر حولك",
                    )}
                  </button>
                )
              )}
            </>
          )}
          <div className="room-caption">
            <div className="eyebrow">
              {hallCode(hall)} <i />{" "}
              {t("ANCIENT EGYPT", "مصر القديمة")}
            </div>
            <h1>{ar ? hall.ar : hall.en}</h1>
            <p>{ar ? hall.subtitleAr : hall.subtitle}</p>
            {room !== "lobby" && hallCount(room) === 0 && (
              <div className="awaiting">
                <span />
                {t("Collection coming soon", "المجموعة قريبًا")}
                <small>
                  {t(
                    "No matching records in the supplied dataset.",
                    "لا توجد سجلات لهذه الفئة في البيانات المقدمة.",
                  )}
                </small>
                <button onClick={() => navigate("sculptures")}>
                  {t("Visit the sculpture collection", "زر مجموعة التماثيل")} →
                </button>
              </div>
            )}
          </div>
          <div className="touch-controls">
            {[
              { label: "↑", x: 0, z: -1 },
              { label: "←", x: -1, z: 0 },
              { label: "↓", x: 0, z: 1 },
              { label: "→", x: 1, z: 0 },
            ].map((b) => (
              <button
                key={b.label}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setTouchMove({ x: b.x, z: b.z });
                }}
                onPointerUp={() => setTouchMove({ x: 0, z: 0 })}
                onPointerCancel={() => setTouchMove({ x: 0, z: 0 })}
              >
                {b.label}
              </button>
            ))}
          </div>
        </>
      )}
      {scene === "summary" && (
        <section className="summary-scene">
          <div className="cinematic-backdrop" />
          <header className="main-header">
            <Brand />
            {tools}
          </header>
          <div className="summary-content">
            <Eye className="hero-eye" />
            <div className="eyebrow">
              {t("YOUR JOURNEY THROUGH ANCIENT EGYPT", "رحلتك عبر مصر القديمة")}
            </div>
            <h1>
              {t("Explore History.", "استكشف التاريخ.")}
              <br />
              <em>{t("Interact with the Past.", "تفاعل مع الماضي.")}</em>
            </h1>
            <p>
              {t(
                "The visit ends. The stories stay with you.",
                "تنتهي الزيارة وتبقى القصص معك.",
              )}
            </p>
            <div className="summary-stats">
              {[
                [
                  progress.discovered.length,
                  t("Artifacts discovered", "قطع اكتشفتها"),
                ],
                [
                  requiredVisited + "/" + populatedHalls.length,
                  t("Halls visited", "قاعات زرتها"),
                ],
                [progress.questions, t("Questions asked", "أسئلة طرحتها")],
                [
                  progress.score === null ? "—" : progress.score + "%",
                  t("Quiz score", "نتيجة الاختبار"),
                ],
              ].map(([n, l]) => (
                <div key={l}>
                  <strong>{n}</strong>
                  <span>{l}</span>
                </div>
              ))}
            </div>
            <div className="summary-actions">
              <button
                className="gold-button"
                onClick={() => setScene("museum")}
              >
                {t("Return to Museum", "العودة إلى المتحف")}
                <ArrowRight />
              </button>
              <button
                className="outline-button"
                onClick={() => setCollection(true)}
              >
                {t("View Artifacts", "عرض القطع")}
              </button>
              <button
                className="text-button"
                onClick={() => {
                  setProgress({ ...emptyProgress });
                  navigate("lobby");
                }}
              >
                {t(
                  "Explore Again · reset progress",
                  "استكشف مجددًا · إعادة التقدم",
                )}
              </button>
            </div>
          </div>
        </section>
      )}
      {help && scene === "museum" && (
        <div className="modal-backdrop">
          <section
            className="welcome-panel"
            role="dialog"
            aria-modal="true"
            aria-label={t("Welcome to the museum", "مرحبًا بك في المتحف")}
          >
            <div className="eyebrow">
              {t("YOUR JOURNEY BEGINS", "تبدأ رحلتك")}
            </div>
            <Eye className="hero-eye" />
            <h1>{t("Welcome to MuseAI", "مرحبًا بك في MuseAI")}</h1>
            <p>
              {t(
                "Take your time. Look closer. There is a story in every object.",
                "تمهّل. انظر عن قرب. في كل قطعة قصة.",
              )}
            </p>
            <div className="control-grid">
              {[
                ["W A S D", t("Move through the museum", "تحرك داخل المتحف")],
                [
                  "↔",
                  t("Mouse / drag to look around", "الفأرة / اسحب للنظر حولك"),
                ],
                ["E", t("Examine a nearby artifact", "افحص قطعة قريبة")],
                ["ESC", t("Release mouse control", "حرر تحكم الفأرة")],
              ].map(([key, label]) => (
                <div key={key}>
                  <kbd>{key}</kbd>
                  <span>{label}</span>
                </div>
              ))}
            </div>
            <p className="help-note">
              {t(
                "Shift to walk faster. Choose a gallery from the menu at the top to travel directly.",
                "اضغط Shift للمشي أسرع. اختر قاعة من القائمة بالأعلى للانتقال مباشرة.",
              )}
            </p>
            <small className="intro-attribution">
              {t("Music: ", "الموسيقى: ")}<a href="https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1900048" target="_blank" rel="noreferrer">Ancient Rite · Kevin MacLeod</a>
              {" · "}<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>
              {t(" · volume adjusted", " · مستوى الصوت معدّل")}
            </small>
            <button className="gold-button" onClick={() => setHelp(false)}>
              {t("Enter the museum", "ادخل المتحف")}
              <ArrowRight />
            </button>
          </section>
        </div>
      )}
      {collection && (
        <div className="modal-backdrop">
          <section
            className="collection-panel"
            role="dialog"
            aria-modal="true"
            aria-label={t("Artifact collection", "مجموعة القطع")}
          >
            <header>
              <div>
                <div className="eyebrow">{t("THE COLLECTION", "المجموعة")}</div>
                <h1>{t("A civilization, in detail", "حضارة بتفاصيلها")}</h1>
                <p>
                  {t(
                    `${artifacts.length} artifacts. Original records and photographs across ${populatedHalls.length} collections.`,
                    `${artifacts.length} قطعة. سجلات وصور أصلية موزعة على ${populatedHalls.length} مجموعات.`,
                  )}
                </p>
              </div>
              <button
                className="icon-button"
                aria-label="Close collection"
                onClick={() => setCollection(false)}
              >
                <X />
              </button>
            </header>
            <label className="collection-search">
              <Search />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t(
                  "Search name, dynasty, material…",
                  "ابحث بالاسم أو الأسرة أو المادة…",
                )}
              />
            </label>
            <div
              className="collection-categories"
              aria-label={t("Filter collections", "تصفية المجموعات")}
            >
              <button
                className={!collectionHall ? "active" : ""}
                aria-pressed={!collectionHall}
                onClick={() => setCollectionHall("")}
              >
                {t("All artifacts", "كل القطع")} <span>{artifacts.length}</span>
              </button>
              {populatedHalls.map((h) => (
                <button
                  key={h.id}
                  className={collectionHall === h.id ? "active" : ""}
                  aria-pressed={collectionHall === h.id}
                  onClick={() => setCollectionHall(h.id)}
                >
                  {ar ? h.ar : h.en} <span>{hallCount(h.id)}</span>
                </button>
              ))}
            </div>
            <div className="collection-grid">
              {collectionItems.map((a) => (
                <button
                  key={a.id}
                  className="collection-item"
                  onClick={() => examine(a)}
                >
                  <div>
                    <img
                      src={
                        a.model ? a.images[0].url : "/gallery/" + a.id + ".jpg"
                      }
                      alt={a.name}
                      loading="lazy"
                    />
                    {progress.discovered.includes(a.id) && (
                      <span className="discovered-badge">
                        <Check />
                        {t("Discovered", "اكتُشفت")}
                      </span>
                    )}
                  </div>
                  <small>{a.period}</small>
                  <h3>{a.name}</h3>
                  <span>
                    {a.date}
                    <ArrowRight />
                  </span>
                </button>
              ))}
            </div>
            {!collectionItems.length && (
              <p className="empty-search">
                {t(
                  "No artifacts match your search. Try another name or material.",
                  "لا توجد نتائج. جرّب اسمًا أو مادة أخرى.",
                )}
              </p>
            )}
          </section>
        </div>
      )}
      <Suspense fallback={null}>{scene !== "landing" && <Introduction active={scene === "museum" && !opening} start={introStart} lang={lang} />}</Suspense>
      <Suspense fallback={<div className="toast" role="status">{t("Loading…", "جارٍ التحميل…")}</div>}>
      {selected && (
        <ArtifactViewer
          key={selected.id}
          artifact={selected}
          lang={lang}
          onClose={closeViewer}
          onAsk={openGuide}
          onInspect={(action) =>
            setInspectionView((v) =>
              action === "reset"
                ? { angle: 0, zoom: 1 }
                : {
                    angle:
                      v.angle +
                      (action === "left"
                        ? -0.26
                        : action === "right"
                          ? 0.26
                          : 0),
                    zoom: Math.max(
                      0.8,
                      Math.min(
                        1.15,
                        v.zoom +
                          (action === "closer"
                            ? -0.1
                            : action === "farther"
                              ? 0.1
                              : 0),
                      ),
                    ),
                  },
            )
          }
        />
      )}
      {assistant && scene === "museum" && (
        <Assistant
          key={`${guideArtifact?.id ?? "general"}-${lang}`}
          artifact={guideArtifact}
          lang={lang}
          onClose={() => setAssistant(false)}
          onQuestion={() =>
            setProgress((p) => ({ ...p, questions: p.questions + 1 }))
          }
        />
      )}
      {quiz && (
        <Quiz
          onScore={(score) => setProgress((p) => ({ ...p, score }))}
          visited={progress.discovered}
          lang={lang}
          onClose={() => setQuiz(false)}
          onComplete={(score) => {
            setProgress((p) => ({ ...p, score }));
            setQuiz(false);
            setScene("summary");
          }}
        />
      )}
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
      </Suspense>
    </main>
  );
}
