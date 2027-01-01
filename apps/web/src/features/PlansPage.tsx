import { DraftShelf, useJournal } from "./Notebook";
import { useOnline } from "../hooks/useOnline";
import { SectionHeader } from "../components/SectionHeader";
import { Icon, IconPlus } from "../components/icons";
import { Journal, DailyCard, Picks, Scenery, type Guide } from "./ReadingCards";
import { copy, responseFor } from "./reading-copy";
import { readingPath, readingLabel, passage } from "../lib/reading";
import { useCallback, useRef, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  calendarMd,
  getCalendarDevotion,
  listDevotionMaterials,
  listStudyMaterials,
  loadOpenDevotionalsFromUrl,
  parsePlanCsv,
  type CalendarDevotion,
} from "@logoshome/bible";
import { api, getToken } from "../lib/api";
import { humanizeStatus } from "../lib/status";
import { SheetPortal } from "../components/SheetPortal";
import { DEVOTION_STEPS, devotionProgress, nextStep, type DevotionStep } from "./devotion";

type Plan = {
  id: string;
  title: string;
  description?: string | null;
  visibility: string;
  days: unknown[];
};

type PublicPlan = { id: string; title: string; description?: string | null };
type PlanDay = { day: number; ref: string; title?: string; note?: string };

type Subscription = {
  id?: string;
  subscriptionId?: string;
  planId: string;
  title?: string;
  progressDay: number;
  devotionStep?: DevotionStep;
  devotionMaterialId?: string | null;
  days?: PlanDay[];
};

type PlanVisibility = "private" | "church" | "public";
type PlansTab = "mine" | "discover" | "done";
type PlansSheet = "none" | "actions" | "create" | "add";
type CreateStep = 1 | 2;

type DraftDay = { ref: string; title: string };

function isSubscriptionComplete(sub: Subscription): boolean {
  const total = sub.days?.length ?? 0;
  if (total <= 0) return false;
  return (sub.progressDay ?? 0) >= total;
}

function todayDayForSub(sub: Subscription) {
  return sub.days?.[sub.progressDay] ?? null;
}

function defaultDraftDays(): DraftDay[] {
  return [
    { ref: "John.1", title: "" },
    { ref: "John.2", title: "" },
  ];
}

export function PlansPage() {
  const online = useOnline();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  function openDraft(id: string) {
    navigate(location.pathname + location.search, { state: { notebook: id } });
  }
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState<PlansTab>(searchParams.get("tab") === "done" ? "done" : "mine");
  const [sheet, setSheet] = useState<PlansSheet>("none");
  const [createStep, setCreateStep] = useState<CreateStep>(1);
  const [csv, setCsv] = useState("day,ref,title,note\n1,John.1,Word,Begin\n2,John.2,Wedding,");
  const [createTitle, setCreateTitle] = useState("");
  const [createDescription, setCreateDescription] = useState("");
  const [createVisibility, setCreateVisibility] = useState<PlanVisibility>("private");
  const [draftDays, setDraftDays] = useState<DraftDay[]>(defaultDraftDays);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Guide | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [loadError, setLoadError] = useState(false);
  useEffect(() => {
    document.querySelector(".app-main")?.scrollTo({ top: 0 });
  }, [tab]);
  const [classic, setClassic] = useState(false);
  const resumed = useRef<string | null>(null);
  const resumeDaily = searchParams.get("daily");
  const [dailyFocus, setDailyFocus] = useState(resumeDaily);
  useEffect(() => {
    if (preview) dialog.current?.showModal();
  }, [preview]);

  const [plans, setPlans] = useState<Plan[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [daysJson, setDaysJson] = useState("[]");
  const [subscribeId, setSubscribeId] = useState("");
  const [publicPlans, setPublicPlans] = useState<PublicPlan[] | null>(null);
  const [subscriptions, setSubscriptions] = useState<Subscription[] | null>(null);
  const [activeSubPlanId, setActiveSubPlanId] = useState<string | null>(() =>
    searchParams.get("planId"),
  );

  const [calendarDevotion, setCalendarDevotion] = useState<CalendarDevotion>(() =>
    getCalendarDevotion(calendarMd()),
  );

  const lang = i18n.language.startsWith("zh") ? "zh" : i18n.language.startsWith("ja") ? "ja" : "en";
  const studyMaterials = useMemo(() => listStudyMaterials({ language: lang }), [lang]);
  const devotionMaterials = useMemo(() => listDevotionMaterials(), []);
  const localeKey = (i18n.language || "zh-CN") as "zh-CN" | "en" | "ja";
  const activeSubs = useMemo(
    () => (subscriptions ?? []).filter((s) => !isSubscriptionComplete(s)),
    [subscriptions],
  );
  const doneSubs = useMemo(
    () => (subscriptions ?? []).filter((s) => isSubscriptionComplete(s)),
    [subscriptions],
  );
  const activeSub = activeSubs.find((s) => s.planId === activeSubPlanId) ?? activeSubs[0] ?? null;
  const materialId = activeSub?.devotionMaterialId ?? "morning-examen";
  const r = copy(lang);
  const activeMaterial =
    devotionMaterials.find((m) => m.id === materialId) ?? devotionMaterials[0] ?? null;
  const todayDay = activeSub ? todayDayForSub(activeSub) : null;
  const planDraftId = "plan." + activeSub?.planId + "." + activeSub?.progressDay;
  const journal = useJournal(planDraftId, todayDay?.ref ?? "", false, activeSub?.title);
  const response = responseFor(todayDay?.ref, lang);
  const stepGuide = activeMaterial?.steps ?? DEVOTION_STEPS;
  const step =
    activeSub?.devotionStep && stepGuide.includes(activeSub.devotionStep)
      ? activeSub.devotionStep
      : "pause";
  const progress = devotionProgress(step, stepGuide);
  const selected = plans.find((p) => p.id === selectedId) ?? null;

  const refreshPlans = useCallback(async () => {
    if (!getToken()) {
      setMessage("login_required");
      return;
    }
    const res = await api<{ plans: Plan[] }>("/v1/plans");
    setPlans(res.plans);
    setSelectedId((prev) => {
      if (prev) return prev;
      const first = res.plans[0];
      if (!first) return prev;
      setDaysJson(JSON.stringify(first.days, null, 2));
      return first.id;
    });
  }, []);

  const refreshSubscriptions = useCallback(async () => {
    if (!getToken()) return;
    setLoadError(false);
    try {
      const { subscriptions: subs } = await api<{ subscriptions: Subscription[] }>(
        "/v1/plans/subscriptions",
      );
      setSubscriptions(
        subs.map((sub) => ({ ...sub, days: sub.days?.slice().sort((a, b) => a.day - b.day) })),
      );
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    if (!online || !getToken()) return;
    void api<{ plans: PublicPlan[] }>("/v1/plans/public")
      .then((res) => setPublicPlans(res.plans))
      .catch(() => setPublicPlans([]));
    void refreshPlans().catch((e) => setMessage(e instanceof Error ? e.message : "error"));
  }, [refreshPlans, online]);

  useEffect(() => {
    if (online) void refreshSubscriptions();
  }, [refreshSubscriptions, online]);

  useEffect(() => {
    if (!classic) return;
    let cancelled = false;
    void loadOpenDevotionalsFromUrl()
      .then(() => {
        if (!cancelled) setCalendarDevotion(getCalendarDevotion(calendarMd()));
      })
      .catch(() => {
        if (!cancelled) setCalendarDevotion(getCalendarDevotion(calendarMd()));
      });
    return () => {
      cancelled = true;
    };
  }, [classic]);

  async function persistDevotion(next: DevotionStep, nextMaterial?: string, sub = activeSub) {
    if (!sub || busy) return false;
    setBusy(true);
    setMessage(null);
    const material = nextMaterial ?? sub.devotionMaterialId ?? "morning-examen";
    const guide = devotionMaterials.find((m) => m.id === material)?.steps ?? DEVOTION_STEPS;
    const target = guide.includes(next) ? next : "pause";
    try {
      await api(`/v1/plans/${encodeURIComponent(sub.planId)}/devotion`, {
        method: "POST",
        body: JSON.stringify({ step: target, materialId: material, expectedDay: sub.progressDay }),
      });
      setSubscriptions(
        (prev) =>
          prev?.map((s) =>
            s.planId === sub.planId ? { ...s, devotionStep: target, devotionMaterialId: material } : s,
          ) ?? null,
      );
      return true;
    } catch {
      setMessage("retry");
      await refreshSubscriptions();
      return false;
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (searchParams.get("resume") !== "1") {
      resumed.current = null;
      return;
    }
    if (resumeDaily) {
      setDailyFocus(resumeDaily);
      setSearchParams({}, { replace: true });
      return;
    }
    if (!subscriptions || busy || resumed.current === searchParams.toString()) return;
    const pid = searchParams.get("planId");
    const sub = activeSubs.find((s) => s.planId === pid);
    resumed.current = searchParams.toString();
    setTab(doneSubs.some((s) => s.planId === pid) ? "done" : "mine");
    setSearchParams(pid ? { planId: pid } : {}, { replace: true });
    if (!sub || Number(searchParams.get("day")) !== sub.progressDay + 1) return;
    setActiveSubPlanId(sub.planId);
    if (sub.devotionStep && !["pause", "read"].includes(sub.devotionStep)) return;
    const guide = devotionMaterials.find((m) => m.id === sub.devotionMaterialId)?.steps;
    void persistDevotion(nextStep("read", guide) ?? "reflect", undefined, sub);
  }, [subscriptions, searchParams, busy, resumeDaily]);

  async function openReadingForSub(sub: Subscription) {
    if (busy) return;
    const day = todayDayForSub(sub);
    const href = day && readingPath(day.ref, "cuvs", { planId: sub.planId, day: sub.progressDay + 1 });
    if (!href) {
      setMessage("invalid_days");
      return;
    }
    setActiveSubPlanId(sub.planId);
    if (!sub.devotionStep || sub.devotionStep === "pause") {
      if (!(await persistDevotion("read", undefined, sub))) return;
    }
    navigate(href);
  }

  const joined =
    preview &&
    subscriptions?.find(
      (sub) =>
        sub.title === preview.title &&
        sub.days?.length === preview.days.length &&
        sub.days.every((day, index) => day.ref === preview.days[index]?.ref),
    );
  async function startGuide() {
    if (!preview || busy || !subscriptions) return;
    setBusy(true);
    setMessage(null);
    try {
      const { id } = joined
        ? { id: joined.planId }
        : await api<{ id: string }>("/v1/plans", {
            method: "POST",
            body: JSON.stringify({
              title: preview.title,
              description: preview.description,
              days: preview.days,
              visibility: "private",
              subscribe: true,
            }),
          });
      setActiveSubPlanId(id);
      setTab(joined && isSubscriptionComplete(joined) ? "done" : "mine");
      setDailyFocus(null);
      setPreview(null);
      if (!joined) {
        await refreshSubscriptions();
        await refreshPlans();
      }
      document.querySelector(".app-main")?.scrollTo({ top: 0 });
    } catch {
      setMessage("retry");
    } finally {
      setBusy(false);
    }
  }

  function selectPlan(id: string) {
    setSelectedId(id);
    const plan = plans.find((p) => p.id === id);
    if (plan) setDaysJson(JSON.stringify(plan.days, null, 2));
  }

  function openActionsSheet() {
    if (!getToken()) {
      setMessage("login_required");
      return;
    }
    setMessage(null);
    setSheet("actions");
  }

  function openCreateSheet() {
    if (!getToken()) {
      setMessage("login_required");
      return;
    }
    setCreateStep(1);
    setSheet("create");
  }

  function openAddSheet() {
    if (!getToken()) {
      setMessage("login_required");
      return;
    }
    setSheet("add");
  }

  function closeSheet() {
    if (busy) return;
    setMessage(null);
    setSheet("none");
  }

  function updateDraftDay(index: number, patch: Partial<DraftDay>) {
    setDraftDays((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function addDraftDay() {
    setDraftDays((prev) => [...prev, { ref: "", title: "" }]);
  }

  function removeDraftDay(index: number) {
    setDraftDays((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
  }

  async function createPlan() {
    if (!getToken()) {
      setMessage("login_required");
      return;
    }
    const title = createTitle.trim();
    if (!title) {
      setMessage("title_required");
      setCreateStep(1);
      return;
    }
    const filled = draftDays
      .filter((row) => row.ref.trim())
      .map((row, i) => ({
        day: i + 1,
        ref: row.ref.trim(),
        title: row.title.trim() || undefined,
      }));
    if (filled.length === 0) {
      setMessage("days_required");
      setCreateStep(2);
      return;
    }
    for (const row of filled) {
      if (!passage(row.ref)) {
        setMessage("invalid_days");
        setCreateStep(2);
        return;
      }
    }
    setBusy(true);
    try {
      const res = await api<{ id: string }>("/v1/plans", {
        method: "POST",
        body: JSON.stringify({
          title,
          description: createDescription.trim() || undefined,
          subscribe: true,
          visibility: createVisibility,
          days: filled,
        }),
      });
      setMessage("created:ok");
      setCreateTitle("");
      setCreateDescription("");
      setCreateVisibility("private");
      setDraftDays(defaultDraftDays());
      setCreateStep(1);
      setSheet("none");
      await refreshPlans();
      await refreshSubscriptions();
      setSelectedId(res.id);
      setDaysJson(JSON.stringify(filled, null, 2));
      setActiveSubPlanId(res.id);
      setTab("mine");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "error");
    } finally {
      setBusy(false);
    }
  }

  async function importCsv() {
    if (!getToken()) {
      setMessage("login_required");
      return;
    }
    setBusy(true);
    try {
      const days = parsePlanCsv(csv);
      if (!days.length || days.some((day) => !passage(day.ref))) {
        setMessage("invalid_days");
        return;
      }
      const res = await api<{ id: string }>("/v1/plans", {
        method: "POST",
        body: JSON.stringify({
          title: createTitle.trim() || t("plans.untitled"),
          subscribe: true,
          visibility: createVisibility,
          days,
        }),
      });
      setMessage("created:ok");
      setSheet("none");
      await refreshPlans();
      await refreshSubscriptions();
      setSelectedId(res.id);
      setDaysJson(JSON.stringify(days, null, 2));
      setActiveSubPlanId(res.id);
      setTab("mine");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "error");
    } finally {
      setBusy(false);
    }
  }

  async function saveDays() {
    if (!getToken() || !selectedId) {
      setMessage("login_required");
      return;
    }
    let days: unknown[];
    try {
      days = JSON.parse(daysJson) as unknown[];
      if (!Array.isArray(days)) throw new Error("invalid");
    } catch {
      setMessage("invalid_json");
      return;
    }
    if (
      !days.length ||
      days.some(
        (d) =>
          !d || typeof d !== "object" || !("ref" in d) || typeof d.ref !== "string" || !passage(d.ref),
      )
    ) {
      setMessage("invalid_days");
      return;
    }
    setBusy(true);
    try {
      await api(`/v1/plans/${encodeURIComponent(selectedId)}`, {
        method: "PATCH",
        body: JSON.stringify({ days }),
      });
      await Promise.all([refreshPlans(), refreshSubscriptions()]);
      setMessage("saved");
    } catch {
      setMessage("retry");
    } finally {
      setBusy(false);
    }
  }

  async function subscribe(idOverride?: string) {
    if (!getToken()) {
      setMessage("login_required");
      return;
    }
    const id = (idOverride ?? subscribeId).trim();
    if (!id) return;
    setBusy(true);
    try {
      await api<{ id: string }>(`/v1/plans/${encodeURIComponent(id)}/subscribe`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setMessage("subscribed:ok");
      setSubscribeId("");
      setSheet("none");
      await refreshSubscriptions();
      setActiveSubPlanId(id);
      setTab("mine");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "error");
    } finally {
      setBusy(false);
    }
  }

  async function advancePlanDay(planId: string, currentDay: number) {
    if (!getToken()) {
      setMessage("login_required");
      return;
    }
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const next = currentDay + 1;
    try {
      await api(`/v1/plans/${encodeURIComponent(planId)}/progress`, {
        method: "POST",
        body: JSON.stringify({ day: next, expectedDay: currentDay }),
      });
      setSubscriptions(
        (prev) =>
          prev?.map((s) =>
            s.planId === planId ? { ...s, progressDay: next, devotionStep: "pause" } : s,
          ) ?? null,
      );
      if (next === (activeSub?.days?.length ?? 0)) setTab("done");
      document.querySelector(".app-main")?.scrollTo({ top: 0 });
    } catch {
      setMessage("retry");
      await refreshSubscriptions();
    } finally {
      setBusy(false);
    }
  }

  function advance() {
    const next = nextStep(step, stepGuide);
    if (next) void persistDevotion(next);
  }

  function resetSteps() {
    void persistDevotion("pause");
  }

  const tabs: { id: PlansTab; label: string }[] = [
    { id: "mine", label: t("plans.tabMine") },
    { id: "discover", label: t("plans.tabDiscover") },
    { id: "done", label: t("plans.tabDone") },
  ];

  const loggedIn = Boolean(getToken());
  const canCreateNext = createTitle.trim().length > 0;
  const canCreateSubmit = draftDays.some((d) => d.ref.trim().length > 0);

  const notice = message && (
    <p className="plans-notice" role="status">
      {message === "invalid_days"
        ? r("unavailable")
        : message === "retry"
          ? r("retry")
          : humanizeStatus(t, message)}
    </p>
  );
  const picks = (
    <Picks
      lang={lang}
      onChoose={(guide) => {
        setMessage(null);
        setPreview(guide);
      }}
    />
  );
  const daily = <DailyCard lang={lang} resume={dailyFocus} />;
  function schedule(sub: Subscription) {
    return (
      <details className="reading-schedule">
        <summary>
          {r("preview")} · {sub.progressDay} / {sub.days?.length}
        </summary>
        <ol>
          {sub.days?.map((day, index) => {
            const href = readingPath(day.ref, "cuvs", {
              planId: sub.planId,
              day: index + 1,
              completed: isSubscriptionComplete(sub),
            });
            const draftId = "plan." + sub.planId + "." + index;
            return (
              <li key={index} aria-current={index === sub.progressDay ? "step" : undefined}>
                <small>{t("plans.dayOf", { day: index + 1 })}</small>
                {href ? <Link to={href}>{readingLabel(day.ref, lang)}</Link> : day.ref}
                {journal.hasDraft(draftId) ? (
                  <button type="button" className="schedule-draft" data-testid="schedule-draft"
                    onClick={() => openDraft(draftId)}>
                    <Icon name="compose" />{t("chat.draftLabel")}
                  </button>
                ) : index < sub.progressDay ? "✓" : index === sub.progressDay ? r("today") : ""}
              </li>
            );
          })}
        </ol>
      </details>
    );
  }
  return (
    <section className="plans-page app-folio" data-testid="plans-page">
      <SectionHeader title={r("title")}>
        {loggedIn && (
          <button
            type="button"
            data-testid="plans-fab"
            aria-label={t("plans.fabLabel")}
            onClick={openActionsSheet}
          >
            <IconPlus />
          </button>
        )}
      </SectionHeader>
      {!preview && sheet === "none" && notice}
      {!online && <p className="muted" role="status">{r("offlinePlans")}</p>}
      {online && loadError && (
        <p role="alert">
          {r("loadError")}{" "}
          <button type="button" className="btn ghost" onClick={() => void refreshSubscriptions()}>
            {t("reader.retry")}
          </button>
        </p>
      )}
      {!loggedIn && (
        <div className="panel folio-gate" data-testid="plans-login-gate">
          <p className="muted" style={{ marginTop: 0 }}>
            {t("plans.gateHint")}
          </p>
          <Link className="btn" to="/app/me" data-testid="plans-go-login">
            {t("plans.goLogin")}
          </Link>
        </div>
      )}

      <div className="plans-tabs" role="tablist" aria-label={t("nav.plans")} data-testid="plans-tabs">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`plans-tab${tab === item.id ? " is-active" : ""}`}
            data-testid={`plans-tab-${item.id}`}
            onClick={() => {
              setTab(item.id);
              setMessage(null);
            }}
          >
            {item.label}
          </button>
        ))}
      </div>

      {loggedIn && (
        <DraftShelf plans={subscriptions ?? []} lang={lang}
          openId={location.state?.notebook} open={openDraft} close={() => navigate(-1)} />
      )}
      {tab === "mine" && (
        <div className="plans-tab-panel" data-testid="plans-panel-mine" role="tabpanel">
          {(!activeSub || dailyFocus) && daily}
          {online && loggedIn && !subscriptions && !loadError && (
            <p data-testid="plans-loading" role="status">{r("loading")}</p>
          )}
          {activeSubs.length > 0 && activeSub ? (
            <div className="panel plans-today" data-testid="plans-devotion-today">
              <div className="plans-today-head">
                <h2>
                  <Icon name="plan" />
                  {t("plans.dayOf", { day: activeSub.progressDay + 1 })} / {activeSub.days?.length}
                </h2>
                <progress
                  value={activeSub.progressDay}
                  max={activeSub.days?.length || 1}
                  aria-label={r("title")}
                />
                {activeSubs.length > 1 && (
                  <select
                    className="plans-today-plan-select"
                    disabled={busy}
                    value={activeSub.planId}
                    aria-label={t("plans.devotionPlan")}
                    onChange={(e) => setActiveSubPlanId(e.target.value)}
                    data-testid="plans-active-select"
                  >
                    {activeSubs.map((s) => (
                      <option key={s.planId} value={s.planId}>
                        {s.title ?? t("plans.untitled")}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <p className="plans-today-title" data-testid="plans-today-plan-name">
                {activeSub.title ?? t("plans.untitled")}
              </p>
              {todayDay ? (
                <p className="muted plans-today-ref-line" data-testid="plans-today-reading">
                  {t("plans.todayReading")}
                  {todayDay.title ? ` · ${todayDay.title}` : ""} ·{" "}
                  <strong>{readingLabel(todayDay.ref, lang)}</strong>
                </p>
              ) : (
                <p className="muted">{t("plans.noTodayReading")}</p>
              )}

              <ol
                className="plans-timeline"
                data-testid="plans-timeline"
                aria-label={t("plans.devotion")}
              >
                {stepGuide.map((s, i) => {
                  const state = i < progress.index ? "done" : i === progress.index ? "current" : "todo";
                  return (
                    <li key={s} className={`plans-timeline-item is-${state}`}>
                      <button
                        type="button"
                        className="plans-timeline-node"
                        disabled={busy}
                        data-testid={`plans-timeline-${s}`}
                        aria-current={state === "current" ? "step" : undefined}
                        onClick={() => void persistDevotion(s)}
                      >
                        <span className="plans-timeline-dot" aria-hidden="true" />
                        <span className="plans-timeline-label">{t(`devotion.${s}`)}</span>
                      </button>
                      {i < stepGuide.length - 1 && (
                        <span className="plans-timeline-rail" aria-hidden="true" />
                      )}
                    </li>
                  );
                })}
              </ol>

              <div className="plans-stage-card" data-testid="plans-stage-card">
                <p className="plans-stage-kicker">
                  {t("plans.stepProgress", {
                    current: progress.index + 1,
                    total: stepGuide.length,
                  })}
                  {" · "}
                  {t(`devotion.${step}`)}
                </p>
                {(step === "pause" || step === "read") && (
                  <>
                    <p className="plans-stage-body">
                      {t(step === "pause" ? "plans.stagePauseHint" : "plans.stageReadHint")}
                    </p>
                    {todayDay && (
                      <button
                        type="button"
                        className="btn plans-read-cta"
                        disabled={busy}
                        data-testid="plans-start-reading"
                        onClick={() => void openReadingForSub(activeSub)}
                      >
                        <Icon name="book" />
                        {t("plans.startReading")}
                      </button>
                    )}
                  </>
                )}
                {step === "reflect" && (
                  <>
                    <p className="plans-stage-body">{todayDay?.note || r("guide")}</p>
                    {todayDay && (
                      <Journal
                        key={activeSub.planId + "." + activeSub.progressDay}
                        journal={journal}
                        lang={lang}
                      />
                    )}
                  </>
                )}
                {step === "pray" && (
                  <>
                    <p className="plans-stage-body">{response.prayer}</p>
                    <p className="muted">{r("prayer")}</p>
                  </>
                )}
                {step === "act" && (
                  <p className="plans-stage-body">{response.action ?? t("plans.stageActHint")}</p>
                )}
                {(step === "reflect" || step === "pray") && (
                  <details
                    key={step}
                    className="classic-reading"
                    onToggle={(e) => {
                      if (e.currentTarget.open) setClassic(true);
                    }}
                  >
                    <summary>{r("classic")}</summary>
                    <h3>
                      {step === "reflect" ? calendarDevotion.reflectTitle : calendarDevotion.prayTitle}
                    </h3>
                    <p className="plans-stage-body plans-stage-body--scroll">
                      {step === "reflect" ? calendarDevotion.reflectBody : calendarDevotion.prayBody}
                    </p>
                    <p className="muted plans-stage-attr">{calendarDevotion.attribution[step]}</p>
                  </details>
                )}
              </div>
              {step !== "pause" && (
                <div className="toolbar plans-today-toolbar">
                  {!progress.done ? (
                    <button
                      type="button"
                      disabled={busy}
                      className={"btn" + (step === "read" ? " ghost" : "")}
                      onClick={advance}
                      data-testid="plans-next-step"
                    >
                      {t("plans.nextStep")} · {t("devotion." + nextStep(step, stepGuide))}
                      <Icon name="arrow" />
                    </button>
                  ) : journal.text.trim() ? (
                    <div className="plan-draft-actions">
                      {journal.status === "failed" && <p role="alert">{t("draft.retryNote")}</p>}
                      {journal.failed && <p role="alert">{t("draft.warning")}</p>}
                      <button type="button" className="btn" data-testid="plans-save-finish"
                        disabled={busy || journal.busy || !journal.canSave}
                        onClick={async () => {
                          if (await journal.save()) await advancePlanDay(activeSub.planId, activeSub.progressDay);
                        }}>
                        {t("draft.saveAndFinish")}
                      </button>
                      <button type="button" className="btn ghost" data-testid="plans-advance-day"
                        disabled={busy || journal.busy || journal.failed}
                        onClick={() => void advancePlanDay(activeSub.planId, activeSub.progressDay)}>
                        {t("draft.keepFinish")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn"
                      disabled={busy || journal.busy}
                      data-testid="plans-advance-day"
                      onClick={() => void advancePlanDay(activeSub.planId, activeSub.progressDay)}
                    >
                      {r("completed")}
                    </button>
                  )}
                </div>
              )}
              {schedule(activeSub)}
              <details className="plans-advanced plans-today-more">
                <summary>{t("plans.devotionMore")}</summary>
                <p className="muted plans-stage-attr" data-testid="plans-devotion-source">
                  {t("plans.openSourceNote")} · {calendarDevotion.attribution.dataset}
                </p>
                <div className="field">
                  <label>{t("plans.devotionMaterial")}</label>
                  <select
                    value={activeMaterial?.id ?? ""}
                    onChange={(e) => void persistDevotion(step, e.target.value)}
                  >
                    {devotionMaterials.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title[localeKey] ?? m.title.en}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="button" className="btn ghost" onClick={resetSteps}>
                  {t("plans.resetSteps")}
                </button>
              </details>
            </div>
          ) : (
            (subscriptions || !loggedIn) && <div data-testid="plans-empty-mine">{picks}</div>
          )}
          {activeSub && !dailyFocus && daily}
          {activeSubs.length > 1 && (
            <div className="panel" data-testid="plans-subscriptions">
              <h2>{t("plans.subscriptions")}</h2>
              <p className="muted" style={{ marginTop: 0 }}>
                {t("plans.subscriptionsHint")}
              </p>
              <ul className="list plans-sub-list">
                {activeSubs.map((s) => {
                  const total = s.days?.length ?? 0;
                  const day = todayDayForSub(s);
                  const isOn = s.planId === activeSub?.planId;
                  return (
                    <li key={s.subscriptionId ?? s.id ?? s.planId}>
                      <button
                        type="button"
                        className={`plans-sub-row${isOn ? " is-on" : ""}`}
                        data-testid={`plans-sub-${s.planId}`}
                        onClick={() => openReadingForSub(s)}
                      >
                        <span className="plans-sub-row-main">
                          <strong>{s.title ?? t("plans.untitled")}</strong>
                          <span className="muted">
                            {t("plans.inProgress")}
                            {total > 0
                              ? ` · ${t("plans.dayOf", { day: Math.min((s.progressDay ?? 0) + 1, total) })} / ${total}`
                              : ` · ${t("plans.dayOf", { day: s.progressDay ?? 0 })}`}
                            {day ? ` · ${readingLabel(day.ref, lang)}` : ""}
                          </span>
                        </span>
                        <span className="plans-sub-row-cta">{t("plans.openReading")}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <details className="panel plans-advanced" data-testid="plans-manage-owned">
            <summary>{t("plans.manageOwned")}</summary>
            <p className="muted">{t("plans.manageOwnedHint")}</p>
            <h3>{t("plans.owned")}</h3>
            <ul className="list">
              {plans.length === 0 && <li className="muted">{t("plans.emptyOwned")}</li>}
              {plans.map((p) => (
                <li key={p.id}>
                  <button type="button" className="linkish" onClick={() => selectPlan(p.id)}>
                    <strong>{p.title}</strong>
                  </button>
                  <div className="muted">
                    {p.visibility === "church"
                      ? t("plans.visibilityChurch")
                      : p.visibility === "public"
                        ? t("plans.visibilityPublic")
                        : t("plans.visibilityPrivate")}
                    {" · "}
                    {t("plans.daysCount", { count: p.days.length })}
                    {selectedId === p.id ? ` · ${t("plans.selected")}` : ""}
                  </div>
                </li>
              ))}
            </ul>
            {selected && (
              <>
                <div className="field" style={{ marginTop: "1rem" }}>
                  <label>{t("plans.editDays")}</label>
                  <textarea rows={8} value={daysJson} onChange={(e) => setDaysJson(e.target.value)} />
                </div>
                <button type="button" className="btn" onClick={() => void saveDays()}>
                  {t("plans.save")}
                </button>
              </>
            )}
          </details>
        </div>
      )}

      {tab === "discover" && (
        <div className="plans-tab-panel" data-testid="plans-panel-discover" role="tabpanel">
          {picks}
          <div className="panel">
            <h2>{t("plans.public")}</h2>
            <p className="muted">{t("plans.discoverHint")}</p>
            <ul className="list">
              {(publicPlans ?? []).length === 0 && (
                <li className="muted">{t("plans.emptyDiscover")}</li>
              )}
              {(publicPlans ?? []).map((p) => {
                const desc = (p.description ?? "").trim();
                const showDesc = desc.length > 0 && !/smoke|fixture|demo|test|样例|テスト/i.test(desc);
                return (
                  <li key={p.id}>
                    <strong>{p.title}</strong>
                    {showDesc ? <div className="muted">{desc}</div> : null}
                    <button
                      type="button"
                      className="btn ghost"
                      data-testid={`plans-discover-join-${p.id}`}
                      onClick={() => void subscribe(p.id)}
                    >
                      {t("plans.joinPlan")}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="panel">
            <h2>{t("plans.materials")}</h2>
            <ul className="list">
              {devotionMaterials.map((m) => (
                <li key={m.id}>
                  <strong>{m.title[localeKey] ?? m.title.en}</strong>
                  <div className="muted">{m.body[localeKey] ?? m.body.en}</div>
                </li>
              ))}
              {studyMaterials.map((m) => (
                <li key={m.id}>
                  <a href={m.url} target="_blank" rel="noreferrer">
                    {m.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {tab === "done" && (
        <div className="plans-tab-panel" data-testid="plans-panel-done" role="tabpanel">
          <div className="panel">
            <h2>
              <Icon name="plan" /> {t("plans.tabDone")} · {doneSubs.length}
            </h2>
            <ul className="list">
              {doneSubs.length === 0 && <li className="muted">{t("plans.emptyDone")}</li>}
              {doneSubs.map((s) => {
                const total = s.days?.length ?? 0;
                return (
                  <li key={s.subscriptionId ?? s.id ?? s.planId} data-testid={`plans-done-${s.planId}`}>
                    <strong>{s.title ?? t("plans.untitled")}</strong>
                    <div className="muted">
                      {t("plans.completedBadge")}
                      {total > 0 ? ` · ${t("plans.daysCount", { count: total })}` : ""}
                    </div>
                    {schedule(s)}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      {preview && (
        <dialog
          ref={dialog}
          className="guide-dialog"
          aria-labelledby="guide-title"
          onCancel={(e) => {
            if (busy) e.preventDefault();
          }}
          onClose={() => setPreview(null)}
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setPreview(null);
          }}
        >
          <div>
            <button
              type="button"
              className="guide-close"
              aria-label={r("close")}
              disabled={busy}
              onClick={() => setPreview(null)}
            >
              <Icon name="close" />
            </button>
            <Scenery theme={preview.id} />
            <h2 id="guide-title">{preview.title}</h2>
            <p className="muted">{preview.description}</p>
            <ol>
              {preview.days.map((day) => (
                <li key={day.day}>
                  <small>{t("plans.dayOf", { day: day.day })}</small>
                  {readingLabel(day.ref, lang)}
                </li>
              ))}
            </ol>
            <p>{preview.days[0]?.note}</p>
            {notice}
            {loadError && (
              <button type="button" onClick={() => void refreshSubscriptions()}>
                {r("loadError")}
              </button>
            )}
            <button
              className="btn"
              type="button"
              disabled={busy || !subscriptions}
              data-testid="guide-start"
              onClick={() => void startGuide()}
            >
              {joined
                ? isSubscriptionComplete(joined)
                  ? t("plans.tabDone")
                  : t("plans.continueReading")
                : r("ready")}
              <Icon name="arrow" />
            </button>
          </div>
        </dialog>
      )}

      {sheet === "actions" && (
        <SheetPortal>
          <div className="sheet-backdrop" role="presentation" onClick={closeSheet}>
            <div
              className="sheet-panel plans-sheet plans-actions-sheet"
              role="dialog"
              aria-modal="true"
              aria-labelledby="plans-actions-sheet-title"
              data-testid="plans-actions-sheet"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sheet-handle" aria-hidden />
              {notice}
              <div className="chat-sheet-head">
                <h3 id="plans-actions-sheet-title" style={{ margin: 0 }}>
                  {t("plans.fabLabel")}
                </h3>
                <button type="button" className="btn ghost" onClick={closeSheet} aria-label="close">
                  ✕
                </button>
              </div>
              <p className="muted plans-sheet-lead">{t("plans.actionsHint")}</p>
              <div className="plans-actions-list">
                <button
                  type="button"
                  className="btn"
                  data-testid="plans-new-open"
                  onClick={openCreateSheet}
                >
                  {t("plans.newPlan")}
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  data-testid="plans-add-open"
                  onClick={openAddSheet}
                >
                  {t("plans.addPlan")}
                </button>
              </div>
            </div>
          </div>
        </SheetPortal>
      )}

      {sheet === "create" && (
        <SheetPortal>
          <div className="sheet-backdrop" role="presentation" onClick={closeSheet}>
            <div
              className="sheet-panel plans-sheet"
              role="dialog"
              aria-modal="true"
              aria-labelledby="plans-create-sheet-title"
              data-testid="plans-create-sheet"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sheet-handle" aria-hidden />
              {notice}
              <div className="chat-sheet-head">
                <h3 id="plans-create-sheet-title" style={{ margin: 0 }}>
                  {t("plans.newPlan")}
                </h3>
                <button type="button" className="btn ghost" onClick={closeSheet} aria-label="close">
                  ✕
                </button>
              </div>
              <p className="muted plans-sheet-lead">{t("plans.createHint")}</p>
              <div className="plans-step-rail" aria-label={t("plans.create")}>
                <span className={`plans-step-mark${createStep === 1 ? " is-on" : ""}`}>1</span>
                <span className="plans-step-line" aria-hidden />
                <span className={`plans-step-mark${createStep === 2 ? " is-on" : ""}`}>2</span>
              </div>

              {createStep === 1 && (
                <div data-testid="plans-create-step-basics">
                  <h4 className="plans-sheet-section">{t("plans.createBasics")}</h4>
                  <div className="field">
                    <label htmlFor="plan-title">{t("plans.title")}</label>
                    <input
                      id="plan-title"
                      data-testid="plans-create-title"
                      value={createTitle}
                      onChange={(e) => setCreateTitle(e.target.value)}
                      placeholder={t("plans.titlePlaceholder")}
                      autoFocus
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="plan-visibility">{t("plans.visibility")}</label>
                    <select
                      id="plan-visibility"
                      data-testid="plans-create-visibility"
                      value={createVisibility}
                      onChange={(e) => setCreateVisibility(e.target.value as PlanVisibility)}
                    >
                      <option value="private">{t("plans.visibilityPrivate")}</option>
                      <option value="church">{t("plans.visibilityChurch")}</option>
                      <option value="public">{t("plans.visibilityPublic")}</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="plan-description">{t("plans.description")}</label>
                    <input
                      id="plan-description"
                      data-testid="plans-create-description"
                      value={createDescription}
                      onChange={(e) => setCreateDescription(e.target.value)}
                      placeholder={t("plans.descriptionPlaceholder")}
                    />
                  </div>
                  <div className="sheet-actions">
                    <button
                      type="button"
                      className="btn"
                      data-testid="plans-create-next"
                      disabled={!canCreateNext}
                      onClick={() => setCreateStep(2)}
                    >
                      {t("plans.next")}
                    </button>
                  </div>
                </div>
              )}

              {createStep === 2 && (
                <div data-testid="plans-create-step-days">
                  <h4 className="plans-sheet-section">{t("plans.createSchedule")}</h4>
                  <p className="muted">{t("plans.scheduleHint")}</p>
                  <ul className="plans-day-list">
                    {draftDays.map((row, index) => (
                      <li key={`day-${index}`} className="plans-day-row">
                        <div className="plans-day-index">{t("plans.dayOf", { day: index + 1 })}</div>
                        <div className="field">
                          <label htmlFor={`plan-day-ref-${index}`}>{t("plans.dayRef")}</label>
                          <input
                            id={`plan-day-ref-${index}`}
                            data-testid={`plans-day-ref-${index}`}
                            value={row.ref}
                            onChange={(e) => updateDraftDay(index, { ref: e.target.value })}
                            placeholder={t("plans.refPlaceholder")}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor={`plan-day-title-${index}`}>{t("plans.dayTitle")}</label>
                          <input
                            id={`plan-day-title-${index}`}
                            data-testid={`plans-day-title-${index}`}
                            value={row.title}
                            onChange={(e) => updateDraftDay(index, { title: e.target.value })}
                            placeholder={t("plans.dayTitlePlaceholder")}
                          />
                        </div>
                        {draftDays.length > 1 && (
                          <button
                            type="button"
                            className="btn ghost plans-day-remove"
                            data-testid={`plans-day-remove-${index}`}
                            onClick={() => removeDraftDay(index)}
                          >
                            {t("plans.removeDay")}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    className="btn ghost"
                    data-testid="plans-day-add"
                    onClick={addDraftDay}
                  >
                    {t("plans.addDay")}
                  </button>

                  <details className="plans-advanced plans-sheet-advanced">
                    <summary>{t("plans.importCsv")}</summary>
                    <p className="muted">{t("plans.daysHint")}</p>
                    <div className="field">
                      <textarea
                        rows={4}
                        value={csv}
                        onChange={(e) => setCsv(e.target.value)}
                        data-testid="plans-csv-input"
                      />
                    </div>
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={busy}
                      data-testid="plans-csv-import"
                      onClick={() => void importCsv()}
                    >
                      {t("plans.importCsv")}
                    </button>
                  </details>

                  <div className="sheet-actions">
                    <button
                      type="button"
                      className="btn ghost"
                      data-testid="plans-create-back"
                      onClick={() => setCreateStep(1)}
                    >
                      {t("plans.back")}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      data-testid="plans-create-submit"
                      disabled={busy || !canCreateSubmit}
                      onClick={() => void createPlan()}
                    >
                      {t("plans.create")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </SheetPortal>
      )}

      {sheet === "add" && (
        <SheetPortal>
          <div className="sheet-backdrop" role="presentation" onClick={closeSheet}>
            <div
              className="sheet-panel plans-sheet"
              role="dialog"
              aria-modal="true"
              aria-labelledby="plans-add-sheet-title"
              data-testid="plans-add-sheet"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sheet-handle" aria-hidden />
              {notice}
              <div className="chat-sheet-head">
                <h3 id="plans-add-sheet-title" style={{ margin: 0 }}>
                  {t("plans.addPlan")}
                </h3>
                <button type="button" className="btn ghost" onClick={closeSheet} aria-label="close">
                  ✕
                </button>
              </div>
              <p className="muted plans-sheet-lead">{t("plans.addPlanHint")}</p>
              <div className="field">
                <label htmlFor="plan-subscribe-id">{t("plans.subscribeId")}</label>
                <input
                  id="plan-subscribe-id"
                  data-testid="plans-subscribe-id"
                  value={subscribeId}
                  onChange={(e) => setSubscribeId(e.target.value)}
                  placeholder={t("plans.subscribeIdPlaceholder")}
                  autoFocus
                />
              </div>
              <div className="sheet-actions">
                <button
                  type="button"
                  className="btn"
                  data-testid="plans-subscribe-submit"
                  disabled={busy || !subscribeId.trim()}
                  onClick={() => void subscribe()}
                >
                  {t("plans.joinPlan")}
                </button>
              </div>
              <button
                type="button"
                className="btn ghost plans-sheet-secondary"
                onClick={() => {
                  closeSheet();
                  setTab("discover");
                }}
              >
                {t("plans.openDiscover")}
              </button>
            </div>
          </div>
        </SheetPortal>
      )}
    </section>
  );
}
