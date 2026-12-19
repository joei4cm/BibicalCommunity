import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Icon, IconChevronRight, IconCheck } from "../components/icons";
import { api } from "../lib/api";
import { encryptJson } from "../lib/note-crypto";
import { localReaderPath } from "../lib/reader-place";
import { bookSlug } from "@logoshome/bible";
import { passage, readingPath } from "../lib/reading";
import { copy, dailyReading, guidedPlans, type ReadingLang } from "./reading-copy";

export function Journal({ reference, lang }: { reference: string; lang: ReadingLang }) {
  const { t } = useTranslation();
  const r = copy(lang);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<"idle" | "saving" | "failed" | "saved">("idle");
  async function save() {
    const p = passage(reference);
    if (!p || !draft.trim() || status === "saving") return;
    setStatus("saving");
    try {
      const encrypted = await encryptJson({ text: draft.trim() }, "note");
      await api("/v1/annotations", {
        method: "POST",
        body: JSON.stringify({
          translationId: "cuvs",
          kind: "note",
          ref: {
            book: p.book,
            chapter: p.chapter,
            verseStart: p.verseStart ?? 1,
            verseEnd: p.verseEnd ?? p.verseStart ?? 1,
          },
          ...encrypted,
        }),
      });
      setDraft("");
      setStatus("saved");
    } catch {
      setStatus("failed");
    }
  }
  return (
    <details className="reading-journal">
      <summary>
        <Icon name="compose" />
        {r("journal")}
      </summary>
      <textarea
        aria-label={r("journal")}
        placeholder={r("journalHint")}
        rows={3}
        value={draft}
        disabled={status === "saving"}
        onChange={(e) => {
          setDraft(e.target.value);
          setStatus("idle");
        }}
      />
      <button
        type="button"
        className="btn ghost"
        data-testid="journal-save"
        onClick={() => void save()}
        disabled={!draft.trim() || status === "saving"}
      >
        {t("reader.saveNote")}
      </button>
      {status === "saved" && <p role="status">{r("saved")}</p>}
      {status === "failed" && <p role="alert">{r("retry")}</p>}
    </details>
  );
}

export function DailyCard({ lang, resume, localOnly = false }: { lang: ReadingLang; resume: string | null; localOnly?: boolean }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, 60000);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, []);
  const r = copy(lang);
  const daily = dailyReading(now, lang);
  const ref = passage(daily.ref)!;
  const path = localOnly
    ? localReaderPath({ tid: "cuvs", bookSlug: bookSlug(ref.book), chapter: ref.chapter }) +
      (ref.verseStart ? "?verse=" + ref.verseStart + (ref.verseEnd ? "&end=" + ref.verseEnd : "") : "")
    : readingPath(daily.ref, "cuvs", { daily: daily.key })!;
  const storage = localOnly ? "lh.localReading.daily" : "lh.dailyDone." + localStorage.getItem("lh.userId");
  const [completed, setCompleted] = useState(() => localStorage.getItem(storage));
  const [expanded, setExpanded] = useState(resume);
  const done = completed === daily.key;
  const open = expanded === daily.key;
  return (
    <section className="daily-card" data-testid="daily-card">
      <div className="daily-art">
        <div className="reading-eyebrow">
          <Icon name="sun" />
          {r("daily")}
          <span>·</span>
          {now.toLocaleDateString(lang, { month: "short", day: "numeric", weekday: "short" })}
        </div>
        <blockquote>{daily.text}</blockquote>
        <cite>{daily.label}</cite>
        <button
          type="button"
          data-testid="daily-toggle"
          aria-expanded={open}
          onClick={() => setExpanded(open ? null : daily.key)}
        >
          {done ? (
            <>
              <IconCheck />
              {r("finished")}
            </>
          ) : (
            <>
              {r("meditate")}
              <Icon name={open ? "up" : "arrow"} />
            </>
          )}
        </button>
      </div>
      {open && (
        <div className="daily-response">
          <Link to={path} data-testid="daily-read">
            <Icon name="book" />
            {r("reading")} · {daily.label}
            <IconChevronRight />
          </Link>
          <p>{daily.note}</p>
          {!localOnly && <Journal key={daily.key} reference={daily.ref} lang={lang} />}
          <p>{r("response")}</p>
          {!done && (
            <button
              type="button"
              className="btn"
              data-testid="daily-finish"
              onClick={() => {
                localStorage.setItem(storage, daily.key);
                setCompleted(daily.key);
                setExpanded(null);
              }}
            >
              {r("completeDaily")}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export type Guide = ReturnType<typeof guidedPlans>[number];
export function Scenery({ theme }: { theme: Guide["id"] }) {
  return (
    <svg viewBox="0 0 72 84" aria-hidden="true" className={"guide-art " + theme}>
      <rect width="72" height="84" fill="var(--sky)" />
      <circle cx={theme === "peace" ? 21 : 47} cy="26" r="12" fill="#fff7d8" />
      <path d="M-4 49 15 34 23 40 41 31 53 39 74 27V85H-4Z" fill="currentColor" opacity=".27" />
      <path d="M-2 34Q20 37 39 51T74 52V86H-2Z" fill="currentColor" opacity=".49" />
      <path d="M-3 77C21 48 49 60 74 42V85H-3Z" fill="currentColor" />
      <path d="M20 84Q19 72 37 68T44 57Q54 59 45 66T36 84Z" fill="var(--sky)" opacity=".8" />
      <path
        d="M11 20q4-1 6 3 1-4 6-5m-1-7q3 0 4 2 1-3 4-3"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Picks({ lang, onChoose }: { lang: ReadingLang; onChoose: (guide: Guide) => void }) {
  const { t } = useTranslation();
  return (
    <div className="guide-list">
      <h2>{copy(lang)("picks")}</h2>
      {guidedPlans(lang).map((guide) => (
        <button
          type="button"
          className="guide-item"
          key={guide.id}
          data-testid={"guide-" + guide.id}
          onClick={() => onChoose(guide)}
        >
          <Scenery theme={guide.id} />
          <span>
            <strong>{guide.title}</strong>
            <small>{guide.description}</small>
            <em>{t("plans.daysCount", { count: guide.days.length })}</em>
          </span>
          <IconChevronRight />
        </button>
      ))}
    </div>
  );
}
