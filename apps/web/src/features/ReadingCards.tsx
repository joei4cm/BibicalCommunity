import { OtherVersions, useJournal } from "./Notebook";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Icon, IconChevronRight, IconCheck } from "../components/icons";
import { localReaderPath } from "../lib/reader-place";
import { bookSlug } from "@logoshome/bible";
import { passage, readingPath } from "../lib/reading";
import { copy, dailyReading, guidedPlans, type ReadingLang } from "./reading-copy";

export function Journal({ journal, lang }: { journal: ReturnType<typeof useJournal>; lang: ReadingLang }) {
  const { t } = useTranslation();
  const r = copy(lang);
  const { text, edit, save, status, busy } = journal;
  const editor = useRef<HTMLDetailsElement>(null);
  const hasText = !!text;
  useEffect(() => {
    if (editor.current && (hasText || status === "failed")) editor.current.open = true;
  }, [hasText, status]);
  return (
    <>
      <details className="reading-journal" ref={editor}>
        <summary>
          <Icon name="compose" />
          {r("journal")}
        </summary>
        <OtherVersions journal={journal} />
        <textarea
          aria-label={r("journal")}
          placeholder={r("journalHint")}
          rows={3}
          value={text}
          disabled={busy}
          onChange={(e) => edit(e.target.value)}
        />
        <button type="button" className="btn ghost" data-testid="journal-save"
          onClick={() => void save()} disabled={!text.trim() || busy}>
          {t("reader.saveNote")}
        </button>
        {status === "saved" && !text && <p role="status">{r("saved")}</p>}
      </details>
      {status === "failed" && <p role="alert">{t("draft.retryNote")}</p>}
      {journal.failed && <p role="alert">{t("draft.warning")}</p>}
    </>
  );
}

export function DailyCard({ lang, resume, localOnly = false }: { lang: ReadingLang; resume: string | null; localOnly?: boolean }) {
  const [now, setNow] = useState(() => new Date());
  const [expanded, setExpanded] = useState(resume);
  const editing = useRef(false);
  useEffect(() => {
    // Keep the original passage mounted through midnight while writing.
    const tick = () => { if (!editing.current) setNow(new Date()); };
    const timer = setInterval(tick, 60000);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, []);
  const r = copy(lang);
  const { t } = useTranslation();
  const daily = dailyReading(now, lang);
  const ref = passage(daily.ref)!;
  const path = localOnly
    ? localReaderPath({ tid: "cuvs", bookSlug: bookSlug(ref.book), chapter: ref.chapter }) +
      (ref.verseStart ? "?verse=" + ref.verseStart + (ref.verseEnd ? "&end=" + ref.verseEnd : "") : "")
    : readingPath(daily.ref, "cuvs", { daily: daily.key })!;
  const storage = localOnly ? "lh.localReading.daily" : "lh.dailyDone." + localStorage.getItem("lh.userId");
  const [completed, setCompleted] = useState(() => localStorage.getItem(storage));
  const done = completed === daily.key;
  const open = expanded === daily.key;
  const journal = useJournal("daily." + daily.key, daily.ref, localOnly);
  const hasDraft = !!journal.text.trim();
  editing.current = open && (hasDraft || journal.busy);
  function collapse() {
    setExpanded(null);
    setNow(new Date());
  }
  async function finish() {
    if (hasDraft && !(await journal.save())) return;
    localStorage.setItem(storage, daily.key);
    setCompleted(daily.key);
    collapse();
  }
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
          onClick={() => open ? collapse() : setExpanded(daily.key)}
        >
          {done ? (
            <>
              <IconCheck />
              {r("finished")}
            </>
          ) : (
            <>
              {open ? r("collapse") : hasDraft ? t("draft.resume") : r("meditate")}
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
          <small>{r("weekly")}</small>
          {!localOnly && <Journal key={daily.key} journal={journal} lang={lang} />}
          <p>{r("response")}</p>
          {!done && (
            <button
              type="button"
              className="btn"
              data-testid="daily-finish"
              disabled={!localOnly && journal.busy}
              onClick={() => void finish()}
            >
              {hasDraft ? t("draft.saveAndFinish") : r("completeDaily")}
            </button>
          )}
          {!done && hasDraft && !journal.failed && (
            <button type="button" className="btn ghost" data-testid="journal-keep"
              disabled={journal.busy} onClick={collapse}>
              {t("draft.keep")}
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
