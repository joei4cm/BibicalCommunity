import { COMPARISON_LIMIT, combineCitations, moveCitationUp } from "@logoshome/bible";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Icon, IconChevronRight } from "../components/icons";
import { canonicalRef } from "../lib/study-search";
import { fallbackChapter, passage, readingLabel } from "../lib/reading";
import { copy, type ReadingLang } from "./reading-copy";

export type StudyLocation = {
  book: string;
  chapter: number;
  verse: number;
  lang: ReadingLang;
  onJump: (book: string, chapter: number, verse?: number, end?: number) => void;
};
type Tray = {
  lang: ReadingLang;
  refs: string[];
  toggle: (ref: string) => void;
  show: () => void;
  compare: (items: string[]) => void;
  move: (ref: string) => void;
};
const TrayContext = createContext<Tray | null>(null);
const useTray = () => useContext(TrayContext)!;
function saved(key: string) {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(raw))
      return Array.from(
        new Set<string>(raw.filter((x) => typeof x === "string" && canonicalRef(x) === x)),
      ).slice(0, COMPARISON_LIMIT);
  } catch {
    /* Storage may be disabled. */
  }
  return [];
}

function usePreviews(refs: string[]) {
  const [texts, setTexts] = useState<Record<string, string>>({});
  const key = refs.join(",");
  useEffect(() => {
    let live = true;
    async function load(ref: string) {
      const p = passage(ref);
      if (!p) return;
      const start = p.verseStart ?? 1;
      const chapter = await fallbackChapter(p.book, p.chapter);
      const text = chapter?.verses
        .filter(
          (v: { verse: number; verseEnd?: number }) =>
            (v.verseEnd ?? v.verse) >= start && v.verse <= (p.verseEnd ?? start),
        )
        .map((v) => v.text)
        .join(" ");
      if (live) setTexts((prev) => ({ ...prev, [ref]: text ?? "" }));
    }
    if (key)
      for (const ref of key.split(","))
        void load(ref).catch(() => {
          if (live) setTexts((prev) => ({ ...prev, [ref]: "" }));
        });
    return () => {
      live = false;
    };
  }, [key]);
  return texts;
}

export function StudyTray({
  loc,
  storageKey,
  children,
}: {
  loc: StudyLocation;
  storageKey: string;
  children: ReactNode;
}) {
  const [refs, setRefs] = useState(() => saved(storageKey));
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (!e.key || e.key === storageKey) setRefs(saved(storageKey));
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storageKey]);
  const [note, setNote] = useState("");
  const [isOpen, setOpen] = useState(false);
  const r = copy(loc.lang);
  const preview = usePreviews(isOpen ? refs : []);
  const tray = useRef<HTMLDialogElement>(null);
  const { t } = useTranslation();
  const current = [loc.book, loc.chapter, loc.verse].join(".");

  const show = () => {
    setNote("");
    setOpen(true);
  };
  useEffect(() => {
    if (isOpen && !tray.current?.open) tray.current?.showModal();
  }, [isOpen]);
  function toggle(ref: string) {
    if (!refs.includes(ref) && refs.length >= COMPARISON_LIMIT) {
      show();
      setNote(r("fullDesk"));
      return;
    }
    save(refs.includes(ref) ? refs.filter((item) => item !== ref) : [...refs, ref]);
  }
  function compare(items: string[]) {
    const next = combineCitations(refs, items);
    show();
    if (!next) setNote(r("fullDesk"));
    else save(next);
  }
  function save(next: string[]) {
    setRefs(next);
    setNote("");
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      setNote(t("reader.studyLoadError"));
    }
  }
  async function copyTexts() {
    try {
      await navigator.clipboard.writeText(
        refs.map((ref) => readingLabel(ref, loc.lang) + "\n" + preview[ref]).join("\n\n") +
          "\n\n— CUVS · 加利利",
      );
      setNote(t("reader.copied"));
    } catch {
      setNote(t("reader.copyFailed"));
    }
  }
  return (
    <TrayContext.Provider
      value={{
        lang: loc.lang,
        refs,
        toggle,
        show,
        compare,
        move: (ref) => save(moveCitationUp(refs, ref)),
      }}
    >
      {children}
      <dialog
        className="study-sheet desk-compare"
        ref={tray}
        data-testid="compare-dialog"
        aria-label={r("together")}
        onClose={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) tray.current?.close();
        }}
      >
        {isOpen && (
          <div className="study-frame">
            <div className="desk-top">
              <h2>
                {r("together")} · {refs.length}/{COMPARISON_LIMIT}
              </h2>
              <button
                type="button"
                aria-label={r("close")}
                data-testid="compare-close"
                onClick={() => tray.current?.close()}
              >
                <Icon name="close" />
              </button>
            </div>
            <div className="study-pages">
              <div className="study-meta">
                <small>{r("device")}</small>
                <button
                  type="button"
                  data-testid="compare-current"
                  onClick={() => toggle(current)}
                  aria-pressed={refs.includes(current)}
                >
                  <Icon name={refs.includes(current) ? "ready" : "add"} />
                  {readingLabel(current, loc.lang)}
                </button>
              </div>
              {!refs.length && <p className="study-muted">{r("emptyDesk")}</p>}
              {refs.map((ref) => (
                <ComparisonCard key={ref} textRef={ref} text={preview[ref]} />
              ))}
            </div>
            <div className="tray-actions">
              {note && <small role="status">{note}</small>}
              <button
                type="button"
                className="study-action"
                data-testid="compare-copy"
                onClick={copyTexts}
                disabled={!refs.length || refs.some((x) => !preview[x])}
              >
                <Icon name="copy" />
                {r("copyAll")}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </TrayContext.Provider>
  );
}

function ComparisonCard({ textRef, text }: { textRef: string; text?: string }) {
  const { lang, refs, move } = useTray();
  const { t } = useTranslation();
  const r = copy(lang);
  const [expanded, setExpanded] = useState(false);
  const [nearby, setNearby] = useState<{ before?: string; after?: string }>({});
  const p = passage(textRef)!;
  useEffect(() => {
    if (!expanded) return;
    let live = true;
    void fallbackChapter(p.book, p.chapter)
      .then((chapter) => {
        if (!live || !chapter) return;
        const start = p.verseStart ?? 1;
        const end = p.verseEnd ?? start;
        const rows: { verse: number; verseEnd?: number; text: string }[] = chapter.verses;
        const before = rows.filter((v) => (v.verseEnd ?? v.verse) < start).at(-1);
        const after = rows.find((v) => v.verse > end);
        setNearby({
          before: before && before.verse + " " + before.text,
          after: after && after.verse + " " + after.text,
        });
      })
      .catch(() => {
        if (live) setNearby({ before: t("reader.studyLoadError") });
      });
    return () => {
      live = false;
    };
  }, [expanded, p.book, p.chapter, p.verseStart, p.verseEnd, t]);
  return (
    <article className="tray-card">
      <div className="study-meta">
        <strong>{readingLabel(textRef, lang)}</strong>
        {refs[0] !== textRef && (
          <button
            type="button"
            className="tray-pin"
            style={{ marginInlineStart: "auto" }}
            data-testid={"up-" + textRef}
            aria-label={t("reader.compareMove") + " " + readingLabel(textRef, lang)}
            onClick={() => move(textRef)}
          >
            ↑
          </button>
        )}
        <Pin textRef={textRef} remove />
      </div>
      {expanded && nearby.before && <p className="tray-neighbor">{nearby.before}</p>}
      <p>
        {text ?? t("reader.studyLoading")}
        {text === "" && t("reader.studyLoadError")}
      </p>
      {expanded && nearby.after && <p className="tray-neighbor">{nearby.after}</p>}
      <button
        type="button"
        className="tray-expand"
        data-testid={"context-" + textRef}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {r(expanded ? "collapse" : "verseContext")}
        <Icon name={expanded ? "up" : "down"} />
      </button>
    </article>
  );
}
export function CompareGroup({ items }: { items: string[] }) {
  const { lang, compare } = useTray();
  return (
    <button
      className="path-compare"
      type="button"
      data-testid="compare-group"
      onClick={() => compare(items)}
    >
      <Icon name="compare" />
      {copy(lang)("compareSet")}
    </button>
  );
}

export function TrayButton() {
  const { show, refs, lang } = useTray();
  return (
    <button type="button" className="tray-open" data-testid="compare-open" onClick={show}>
      <Icon name="compare" />
      {copy(lang)("together")}
      {refs.length > 0 && <b>{refs.length}</b>}
    </button>
  );
}
export function Pin({ textRef, remove = false }: { textRef: string; remove?: boolean }) {
  const { lang, refs, toggle } = useTray();
  const ref = canonicalRef(textRef);
  if (!ref) return null;
  const selected = refs.includes(ref);
  const label = copy(lang)(selected ? "removeText" : "addText");
  return (
    <button
      type="button"
      className="tray-pin"
      title={label}
      aria-pressed={selected}
      aria-label={label + " · " + readingLabel(ref, lang)}
      data-testid={(remove ? "remove-" : "pin-") + ref}
      onClick={() => toggle(ref)}
    >
      <Icon name={remove ? "close" : selected ? "ready" : "add"} />
    </button>
  );
}
export function RefList({
  refs,
  loc,
  prefix,
}: {
  refs: string[];
  loc: StudyLocation;
  prefix: string;
}) {
  const preview = usePreviews(refs);
  return (
    <>
      {refs.map((ref, i) => {
        const p = passage(ref);
        return p ? (
          <div key={ref} className="ref-pair">
            <button
              type="button"
              className="study-result study-ref"
              data-testid={prefix === "lookup-jump" ? "reader-jump" : prefix + "-" + i}
              onClick={() => loc.onJump(p.book, p.chapter, p.verseStart, p.verseEnd)}
            >
              <span>{readingLabel(ref, loc.lang)}</span>
              <span data-testid={prefix + "-preview-" + i}>{preview[ref]}</span>
              <IconChevronRight />
            </button>
            <Pin textRef={ref} />
          </div>
        ) : null;
      })}
    </>
  );
}
