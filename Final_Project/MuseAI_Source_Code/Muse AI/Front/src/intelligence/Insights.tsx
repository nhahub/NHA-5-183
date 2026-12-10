import { useEffect, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  BarChart3,
  Clock,
  Globe2,
  LoaderCircle,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import type { Lang } from "../data/types";
import { artifacts } from "../data/museum";
import type { RemoteInsights, VisitEvent } from "./contracts";
import { museumApi, serviceMode } from "./client";
import { summarizeEvents } from "./logic";
import { clearEvents, readEvents, visitorId } from "./telemetry";

function distribution(
  events: VisitEvent[],
  key: "artifactId" | "language" | "topic",
) {
  const totals = new Map<string, number>();
  events.forEach((e) => {
    const label = e[key];
    if (label) totals.set(label, (totals.get(label) ?? 0) + 1);
  });
  return [...totals.entries()].sort((a, b) => b[1] - a[1]);
}
export default function Insights({ lang }: { lang: Lang }) {
  const t = (en: string, ar: string) => (lang === "ar" ? ar : en);
  const [events, setEvents] = useState(readEvents);
  const [remote, setRemote] = useState<RemoteInsights | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [confirmClear, setConfirmClear] = useState(false);
  const [adminToken, setAdminToken] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [sharing, setSharing] = useState(false);
  const [shareResult, setShareResult] = useState<{ count?: number; failed?: boolean } | null>(null);
  const [shareRequest, setShareRequest] = useState<AbortController | null>(null);
  useEffect(() => () => shareRequest?.abort(), [shareRequest]);
  async function shareEvents() {
    const controller = new AbortController();
    setShareRequest(controller);
    setSharing(true);
    setShareResult(null);
    try {
      const accepted = await museumApi.submitEvents(visitorId(), readEvents(), controller.signal);
      if (!controller.signal.aborted) { setShareResult({ count: accepted.length }); setRevision(v => v + 1); }
    } catch {
      if (!controller.signal.aborted) setShareResult({ failed: true });
    } finally { if (!controller.signal.aborted) setSharing(false); }
  }
  useEffect(() => {
    const refresh = () => setEvents(readEvents());
    window.addEventListener("museai:events", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("museai:events", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  useEffect(() => {
    if (serviceMode === "demo") return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const currentEvents = readEvents();
    const syncPromise = currentEvents.length
      ? museumApi.submitEvents(visitorId(), currentEvents, controller.signal).catch(() => [])
      : Promise.resolve([]);
    syncPromise
      .then(() => museumApi.insights(controller.signal, adminToken))
      .then((data) => {
        if (!controller.signal.aborted) setRemote(data);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError(
            t(
              "The monitoring service is unavailable. Retry when it is ready.",
              "خدمة المراقبة غير متاحة. حاول مجددًا عند تشغيلها.",
            ),
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [revision, lang, adminToken]);
  function exportEvents() {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            scope: "this-browser",
            visitorId: visitorId(),
            exportedAt: new Date().toISOString(),
            events,
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "MuseAI_Visitor_Events.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const summary = summarizeEvents(events);
  const models = [
    ...new Set(events.filter((e) => e.kind === "request").map((e) => e.module)),
  ]
    .filter(Boolean)
    .map((module) => {
      const records = events.filter(
        (e) => e.kind === "request" && e.module === module,
      );
      return {
        module: module!,
        count: records.length,
        errors: records.filter((e) => e.status === "error").length,
        latency: Math.round(
          records.reduce((n, e) => n + (e.value ?? 0), 0) / records.length,
        ),
        version: [...records].reverse().find((e) => e.modelVersion)
          ?.modelVersion,
      };
    });
  const bars = (
    items: [string, number][],
    label: (key: string) => string = (s) => s,
  ) =>
    items.length ? (
      <div className="mi-bars">
        {items.slice(0, 6).map(([key, value]) => (
          <div key={key}>
            <span title={label(key)}>{label(key)}</span>
            <strong>{value}</strong>
            <div className="mi-bar-track">
              <div
                style={{
                  width: `${(100 * value) / Math.max(1, ...items.map((i) => i[1]))}%`,
                }}
              />
            </div>
          </div>
        ))}
      </div>
    ) : (
      <p className="mi-empty">
        {t(
          "No activity yet. Explore an artifact or ask the guide to begin.",
          "لا يوجد نشاط بعد. استكشف قطعة أو اسأل المرشد للبدء.",
        )}
      </p>
    );
  return (
    <section className="mi-insights">
      <div className="mi-title-row">
        <div>
          <span className="mi-label">
            {t("UNDERSTAND THE EXPERIENCE", "افهم التجربة")}
          </span>
          <h1>{t("The story behind the visit.", "الحكاية وراء الزيارة.")}</h1>
          <p>
            {t(
              "Visitor activity and service performance, with a clear source for every number.",
              "نشاط الزوار وأداء الخدمات، مع مصدر واضح لكل رقم.",
            )}
          </p>
        </div>
        <button
          className="mi-button"
          onClick={() => {
            setEvents(readEvents());
            setRevision((v) => v + 1);
          }}
          disabled={loading}
        >
          {loading ? (
            <LoaderCircle size={17} className="mi-spin" />
          ) : (
            <RefreshCw size={17} />
          )}
          {t("Refresh", "تحديث")}
        </button>
      </div>
      <div className="mi-scope-note">
        <Activity size={20} />
        <p>
          {t(
            "Visitor charts below show only this browser's activity, up to the latest 1,000 events. They are not museum-wide statistics.",
            "الرسوم بالأسفل تعرض نشاط هذا المتصفح فقط، حتى آخر ١٠٠٠ حدث، وليست إحصاءات كل زوار المتحف.",
          )}
        </p>
        <span>
          {events.length} {t("events", "حدث")}
        </span>
      </div>
      <div className="mi-metrics">
        {[
          [
            t("Artifact views", "مشاهدات القطع"),
            summary.views,
            <Search size={20} />,
          ],
          [
            t("Guide questions", "أسئلة المرشد"),
            summary.questions,
            <Globe2 size={20} />,
          ],
          [
            t("Quiz accuracy", "دقة الإجابات"),
            summary.quizScore == null ? "—" : `${summary.quizScore}%`,
            <BarChart3 size={20} />,
          ],
          [
            t("Recommendation clicks", "نقرات الاقتراحات"),
            `${summary.clicks} / ${summary.impressions}`,
            <Activity size={20} />,
          ],
        ].map(([label, value, icon], i) => (
          <div key={i} className="mi-metric">
            <span>
              {icon}
              {label}
            </span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <div className="mi-insight-grid">
        <section className="mi-panel">
          <div className="mi-panel-heading">
            <BarChart3 size={22} />
            <h2>{t("What visitors explore", "القطع التي يتم استكشافها")}</h2>
          </div>
          {bars(
            distribution(
              events.filter((e) => e.kind === "artifact_view"),
              "artifactId",
            ),
            (id) => artifacts.find((a) => a.id === id)?.name ?? id,
          )}
        </section>
        <section className="mi-panel">
          <div className="mi-panel-heading">
            <Globe2 size={22} />
            <h2>{t("Question language & topics", "لغة الأسئلة ومواضيعها")}</h2>
          </div>
          {bars(
            distribution(
              events.filter((e) => e.kind === "guide_question"),
              "language",
            ),
            (id) => (id === "ar" ? "العربية" : "English"),
          )}
          {bars(
            distribution(
              events.filter((e) => e.kind === "guide_question"),
              "topic",
            ),
            (id) =>
              lang === "ar"
                ? ({
                    material: "المادة",
                    dynasty: "الأسرة",
                    period: "العصر",
                    source: "المصدر",
                    description: "الوصف",
                    unsupported: "خارج السجل",
                    "daily-life": "الحياة اليومية",
                    royalty: "الملوك والملكات",
                    beliefs: "المعتقدات والآخرة",
                    craft: "الفن والحِرف",
                  }[id] ?? id)
                : id,
          )}
        </section>
      </div>
      <section className="mi-panel mi-monitor">
        <div className="mi-section-title">
          <div>
            <span className="mi-label">
              {t("SERVICE OBSERVATIONS", "ملاحظات الخدمات")}
            </span>
            <h2>{t("Performance of this visit", "أداء خدمات هذه الزيارة")}</h2>
          </div>
          <span className="mi-status-badge">
            {serviceMode === "demo"
              ? t("Local demo timings", "توقيتات التجربة المحلية")
              : t("Browser-observed API timings", "توقيتات الخدمات من المتصفح")}
          </span>
        </div>
        <div className="mi-monitor-summary">
          <span>
            <Clock size={17} />
            {summary.latencyMs == null ? "—" : `${summary.latencyMs} ms`}{" "}
            {t("average request", "متوسط الطلب")}
          </span>
          <span>
            {summary.errors} {t("failed requests", "طلبات فاشلة")}
          </span>
          <span>
            {summary.unsupported}{" "}
            {t("unsupported questions", "أسئلة خارج المعرفة")}
          </span>
          <span>
            {summary.lowConfidence}{" "}
            {t("uncertain / unmatched images", "صور غير مؤكدة أو غير مطابقة")}
          </span>
        </div>
        <div className="mi-table-scroll">
          <table>
            <caption className="mi-sr">
              {t("Observed service requests", "طلبات الخدمات المرصودة")}
            </caption>
            <thead>
              <tr>
                {[
                  t("Module", "الوحدة"),
                  t("Requests", "الطلبات"),
                  t("Average time", "متوسط الزمن"),
                  t("Errors", "الأخطاء"),
                  t("Version", "النسخة"),
                ].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <tr key={m.module}>
                  <td>{m.module}</td>
                  <td>{m.count}</td>
                  <td>{m.latency} ms</td>
                  <td>{m.errors}</td>
                  <td>
                    {m.version ||
                      (serviceMode === "demo"
                        ? t("Local preview", "معاينة محلية")
                        : "—")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!models.length && (
            <p className="mi-empty">
              {t(
                "No service requests recorded yet.",
                "لا توجد طلبات خدمات مسجلة بعد.",
              )}
            </p>
          )}
        </div>
      </section>
      <section className="mi-panel mi-monitor">
        <div className="mi-panel-heading">
          <Activity size={22} />
          <h2>
            {t(
              "Model monitoring & visitor segments",
              "مراقبة النماذج وشرائح الزوار",
            )}
          </h2>
        </div>
        {serviceMode === "demo" ? (
          <div className="mi-empty">
            <p>
              {t(
                "Awaiting your monitoring service",
                "بانتظار خدمة المراقبة الخاصة بك",
              )}
            </p>
            <small>
              {t(
                "Model versions, evaluation results, drift signals, and visitor segments appear here when your service supplies them. No model metrics are simulated.",
                "ستظهر نسخ النماذج ونتائج التقييم وإشارات تغير البيانات وشرائح الزوار عند توفيرها من خدمتك. لا توجد مقاييس نماذج وهمية.",
              )}
            </small>
          </div>
        ) : (
          <>
            {error && (
              <div className="mi-error" role="alert">
                <p>{error}</p>
                <button onClick={() => setRevision((v) => v + 1)}>
                  {t("Retry", "إعادة المحاولة")}
                </button>
              </div>
            )}
            {loading && (
              <p className="mi-loading">
                <LoaderCircle className="mi-spin" size={17} />
                {t("Loading monitoring data…", "تحميل بيانات المراقبة…")}
              </p>
            )}
            {remote && !loading && !error && (
              <>
                <p className="mi-inline-note">
                  {remote.period} · {remote.sampleCount}{" "}
                  {t("server observations", "مشاهدة على الخادم")}
                </p>
                <div className="mi-table-scroll">
                  <table>
                    <thead>
                      <tr>
                        {[
                          t("Module / version", "الوحدة / النسخة"),
                          t("Requests", "الطلبات"),
                          t("Latency", "الزمن"),
                          t("Error rate", "نسبة الخطأ"),
                          t("Evaluation", "التقييم"),
                        ].map((x) => (
                          <th key={x}>{x}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {remote.models.map((m) => (
                        <tr key={`${m.module}-${m.version}`}>
                          <td>
                            {m.module}
                            <small>{m.version}</small>
                          </td>
                          <td>{m.requests}</td>
                          <td>
                            {m.latencyMs == null ? "—" : `${m.latencyMs} ms`}
                          </td>
                          <td>
                            {m.errorRate == null
                              ? "—"
                              : `${(100 * m.errorRate).toFixed(1)}%`}
                          </td>
                          <td>
                            {m.qualityLabel && m.qualityValue
                              ? `${m.qualityLabel}: ${m.qualityValue}`
                              : t("Not supplied", "غير متاح")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!remote.models.length && (
                  <p className="mi-empty">
                    {t(
                      "No model observations supplied yet.",
                      "لا توجد ملاحظات نماذج متاحة بعد.",
                    )}
                  </p>
                )}
                <h3>
                  {t("Drift & update signals", "إشارات تغير البيانات والتحديث")}
                </h3>
                {remote.alerts?.length ? (
                  remote.alerts.map((a, i) => (
                    <div
                      key={i}
                      className={
                        a.severity === "critical" ? "mi-error" : "mi-feedback"
                      }
                    >
                      <strong>
                        {a.module} · {a.severity}
                      </strong>
                      <p>{a.message}</p>
                    </div>
                  ))
                ) : (
                  <p className="mi-inline-note">
                    {t(
                      "No drift or update signals supplied by the service.",
                      "الخدمة لم توفر إشارات لتغير البيانات أو التحديث.",
                    )}
                  </p>
                )}
                <h3>{t("Visitor segments", "شرائح الزوار")}</h3>
                {remote.segments.length ? (
                  bars(remote.segments.map((s) => [s.label, s.count]))
                ) : (
                  <p className="mi-empty">
                    {t(
                      "Not enough data for visitor segments yet.",
                      "لا توجد بيانات كافية لشرائح الزوار بعد.",
                    )}
                  </p>
                )}
              </>
            )}
          </>
        )}
      </section>
      <div className="mi-event-actions">
        <p>
          {t(
            "Images, audio, and question text are not stored in the event log.",
            "الصور والصوت ونص الأسئلة لا تُحفظ في سجل الأحداث.",
          )}
        </p>
        <button
          className="mi-button"
          onClick={exportEvents}
          disabled={!events.length}
        >
          <ArrowDownToLine size={17} />
          {t("Export events", "تنزيل الأحداث")}
        </button>
        {serviceMode === "api" && error && <form onSubmit={e => { e.preventDefault(); setAdminToken(tokenInput); setRevision(v => v+1); }}>
          <label>{t("Dashboard access token", "رمز دخول لوحة المتابعة")} <input type="password" value={tokenInput} onChange={e => setTokenInput(e.target.value)} autoComplete="off" /></label>
          <button type="submit">{t("Connect", "اتصل")}</button>
        </form>}
        {serviceMode === "api" && <>
          <button className="mi-button" onClick={shareEvents} disabled={sharing || !events.length}>
            {sharing ? <LoaderCircle size={17} className="mi-spin" /> : <Activity size={17} />}
            {t("Share activity with analytics", "إرسال النشاط لخدمة التحليلات")}
          </button>
          <small>{t("Sends this browser's activity and an anonymous visitor ID to the connected museum service.", "يرسل نشاط هذا المتصفح ومعرّف زائر مجهول لخدمة المتحف المتصلة.")}</small>
          {shareResult && <p role="status">{shareResult.failed
            ? t("Activity could not be sent. Your local log is kept; you can retry.", "تعذر إرسال النشاط. السجل المحلي محفوظ ويمكنك إعادة المحاولة.")
            : t(`${shareResult.count} events accepted. Local activity is kept.`, `تم استلام ${shareResult.count} حدث. السجل المحلي محفوظ.`)}</p>}
        </>}
        {confirmClear ? (
          <div className="mi-clear-confirm" role="alert">
            <span>
              {t(
                "Clear this browser's event log?",
                "مسح سجل أحداث هذا المتصفح؟",
              )}
            </span>
            <button
              className="mi-button"
              onClick={() => {
                clearEvents();
                setConfirmClear(false);
              }}
            >
              {t("Clear log", "مسح السجل")}
            </button>
            <button
              className="mi-link-button"
              onClick={() => setConfirmClear(false)}
            >
              {t("Cancel", "إلغاء")}
            </button>
          </div>
        ) : (
          <button
            className="mi-link-button"
            onClick={() => setConfirmClear(true)}
            disabled={!events.length}
          >
            <Trash2 size={16} />
            {t("Clear local log", "مسح السجل المحلي")}
          </button>
        )}
      </div>
    </section>
  );
}
