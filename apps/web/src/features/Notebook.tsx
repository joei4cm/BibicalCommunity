import { studyVault, journalEntry } from "../lib/study-vault";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { localBooks } from "../lib/epub-library";
import { getBook, getTranslation, readMarks, citation, onVerse } from "@logoshome/bible";
import { Icon } from "../components/icons";
import { api } from "../lib/api";
import { encryptJson } from "../lib/note-crypto";
import { useDrafts } from "../lib/drafts";
import { fallbackChapter, passage, readingLabel } from "../lib/reading";
import { copy, dailyReading, type ReadingLang } from "./reading-copy";

function verseSource(id: string) {
  const match = /^verse\.([^.]+)\.([^.]+)\.(\d+)\.(\d+)\.(\d+)$/.exec(id);
  if (!match) return null;
  return {
    translationId: match[1]!,
    book: match[2]!,
    chapter: Number(match[3]),
    verseStart: Number(match[4]),
    verseEnd: Number(match[5]),
  };
}

// All three editors use the same revision check. Keep the passage alongside
// the encrypted draft in case the original plan is edited or no longer cached.
export function useJournal(id: string, reference: string, localOnly = false, title?: string) {
  const account = localOnly ? null : localStorage.getItem("lh.userId");
  const drafts = useDrafts("journal", account);
  const row = drafts.entries[id];
  const text = row?.text ?? "";
  const [result, setResult] = useState<{
    id: string;
    state: "saving" | "failed" | "saved" | "updated";
  }>();
  const sending = useRef(false);
  const status = result?.id === id ? result.state : "idle";
  const edit = (text: string) => {
    if (!sending.current) setResult(undefined);
    drafts.edit(id, { text, reference: row?.reference || reference, title: row?.title || title });
  };
  const source = verseSource(id);
  const p = source ?? passage(row?.reference || reference);
  async function save(onSaved?: () => void) {
    if (!account || !p || !row || !text.trim() || sending.current) return false;
    sending.current = true;
    setResult({ id, state: "saving" });
    try {
      const payload = {
        text: text.trim(),
        journalId: id,
        reference: row.reference || reference,
        title: row.title || title,
      };
      const encrypted = await encryptJson(payload, "note");
      if (localStorage.getItem("lh.userId") !== account) return false;
      const response = await api<{ id: string }>("/v1/annotations", {
        method: "POST",
        body: JSON.stringify({
          requestId: row.revision,
          translationId: source?.translationId ?? "cuvs",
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
      if (!response?.id) throw new Error("Missing annotation");
      if (localStorage.getItem("lh.userId") !== account) return false;
      const entry = journalEntry(id, { ...row, ...payload });
      await studyVault(account)
        ?.remember([{ ...entry, id: response.id, revision: undefined }])
        .catch(() => {
          /* The server receipt is authoritative. The library can fetch another copy. */
        });
      window.dispatchEvent(new Event("lh:study-notes"));
      onSaved?.();
      const cleared = drafts.clearIfUnchanged(id, row.revision);
      setResult({ id, state: cleared ? "saved" : "updated" });
      return cleared;
    } catch {
      setResult({ id, state: "failed" });
      return false;
    } finally {
      sending.current = false;
    }
  }
  return {
    text,
    edit,
    save,
    status,
    hasDraft: (otherId: string) => !!drafts.entries[otherId]?.text,
    ready: drafts.ready,
    busy: !drafts.ready || status === "saving",
    failed: drafts.failed,
    canSave: !!p,
    others: drafts.alternatives[id] ?? [],
    choose: (revision: string) => {
      setResult(undefined);
      drafts.choose(id, revision);
    },
  };
}

export function OtherVersions({ journal }: { journal: ReturnType<typeof useJournal> }) {
  const { t } = useTranslation();
  return (
    <>
      {journal.others.map((row) => (
        <button
          className="draft-alternative"
          type="button"
          key={row.revision}
          onClick={() => journal.choose(row.revision)}
        >
          <strong>{t("draft.other")}</strong>
          <span>{row.text}</span>
        </button>
      ))}
    </>
  );
}

type EditorProps = {
  id: string;
  reference: string;
  title: string;
  lang: ReadingLang;
  label: string;
  excerpt?: string;
  onClose: () => void;
  onSaved?: () => void;
};

function RelatedMarks({
  id,
  append,
  disabled,
}: {
  id: string;
  append: (text: string) => void;
  disabled: boolean;
}) {
  const [sources, set] = useState<string[]>([]);
  useEffect(() => {
    const ref = verseSource(id);
    const scope = localStorage.getItem("lh.userId");
    if (!scope || !ref) return;
    let active = true;
    const store = localBooks(scope);
    void store
      .list()
      .then(async (books) => {
        const marks = await readMarks(store, books);
        if (active && localStorage.getItem("lh.userId") === scope) {
          set(
            marks
              .filter((m) =>
                onVerse(m, {
                  book: ref.book,
                  chapter: ref.chapter,
                  verse: ref.verseStart,
                  end: ref.verseEnd,
                }),
              )
              .map((m) => citation(m, books.find((b) => m.id === b.id)!)),
          );
        }
      })
      .catch(() => {
        /* Lack of book storage must not prevent journaling. */
      });
    return () => {
      active = false;
    };
  }, [id]);
  if (!sources.length) return null;
  return (
    <details className="epub-sources">
      <summary>引用本节划线与批注 · {sources.length}</summary>
      {sources.map((source, i) => (
        <div key={i}>
          <p>{source}</p>
          <button
            type="button"
            className="btn"
            data-testid="epub-append"
            disabled={disabled}
            onClick={() => append(source)}
          >
            附到笔记末尾
          </button>
        </div>
      ))}
    </details>
  );
}

export function NoteSheet({
  id,
  reference,
  title,
  lang,
  label,
  excerpt,
  onClose,
  onSaved,
}: EditorProps) {
  const { t } = useTranslation();
  const journal = useJournal(id, reference, false, title);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const r = copy(lang);
  const verse = id.startsWith("verse.");
  const [context, setContext] = useState("");
  useEffect(() => {
    if (excerpt) return;
    const source = verseSource(id);
    if (source && source.translationId !== "cuvs") return;
    const ref = source ?? passage(reference);
    if (!ref) return;
    let active = true;
    const start = ref.verseStart ?? 1,
      end = ref.verseEnd ?? start;
    void fallbackChapter(ref.book, ref.chapter)
      .then((chapter) => {
        if (active && chapter)
          setContext(
            chapter.verses
              .filter((v) => v.verse >= start && v.verse <= end)
              .map((v) => v.text)
              .join(" "),
          );
      })
      .catch(() => {
        /* An evicted pack should not block writing. */
      });
    return () => {
      active = false;
    };
  }, [excerpt, id, reference]);
  useLayoutEffect(() => {
    const el = dialog.current!;
    const trigger = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    if (journal.ready) input.current?.focus({ preventScroll: true });
  }, [journal.ready]);
  return (
    <dialog
      className="note-sheet"
      ref={dialog}
      aria-labelledby="note-target"
      data-testid={verse ? "reader-note-compose" : "draft-editor"}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Tab") return;
        const controls = e.currentTarget.querySelectorAll<HTMLElement>(
          "button:enabled,textarea:enabled,[tabindex='0']",
        );
        const first = controls.item(0),
          last = controls.item(controls.length - 1);
        if (e.target === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }}
    >
      <section>
        <header>
          <div>
            <small>
              <Icon name="compose" />
              {title}
            </small>
            <h2 id="note-target">{label}</h2>
          </div>
          <button
            type="button"
            aria-label={t("landing.close")}
            data-testid="note-close"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>
        {(excerpt || context) && <blockquote tabIndex={0}>{excerpt || context}</blockquote>}
        <OtherVersions journal={journal} />
        <textarea
          ref={input}
          data-testid="note-body"
          rows={6}
          aria-label={label}
          placeholder={r("journalHint")}
          disabled={!journal.ready}
          value={journal.text}
          onChange={(e) => journal.edit(e.target.value)}
        />
        {verse && lang === "zh" && (
          <RelatedMarks
            key={id}
            id={id}
            disabled={!journal.ready || journal.busy}
            append={(text) => {
              journal.edit([journal.text, text].filter(Boolean).join("\n\n"));
              input.current?.focus();
            }}
          />
        )}
        {journal.failed && <p role="alert">{t("draft.warning")}</p>}
        {!journal.canSave && <p role="alert">{t("draft.noReference")}</p>}
        {journal.status === "failed" && <p role="alert">{t("draft.retryNote")}</p>}
        <footer>
          <span role="status">
            {journal.status === "saved" && !journal.text
              ? r("saved")
              : journal.status === "updated"
                ? t("draft.updated")
                : journal.text && !journal.failed
                  ? t("draft.local")
                  : ""}
          </span>
          <button
            type="button"
            className="btn is-on"
            data-testid="note-save"
            disabled={journal.busy || !journal.canSave || !journal.text.trim()}
            onClick={() => void journal.save(onSaved)}
          >
            {journal.status === "saving" ? t("me.working") : t("reader.saveNote")}
          </button>
        </footer>
      </section>
    </dialog>
  );
}

type PlanInfo = { planId: string; title?: string; days?: { ref: string }[] };
export function DraftShelf({
  plans,
  lang,
  openId,
  open,
  close,
}: {
  plans: PlanInfo[];
  lang: ReadingLang;
  openId?: string;
  open: (id: string) => void;
  close: () => void;
}) {
  const { t } = useTranslation();
  const r = copy(lang);
  const drafts = useDrafts("journal");
  const entries = Object.entries(drafts.entries).sort(
    ([, a], [, b]) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
  );
  const [last, setLast] = useState<Omit<EditorProps, "lang" | "onClose">>();
  function describe(id: string) {
    const draft = drafts.entries[id];
    const source = verseSource(id);
    let title = draft?.title || r("journal");
    let reference = draft?.reference ?? "";
    if (source) {
      const { translationId, book, chapter, verseStart, verseEnd } = source;
      title =
        t("reader.note") +
        " · " +
        (getTranslation(translationId)?.abbreviation || translationId.toUpperCase());
      const label =
        (getBook(book)?.name[lang] ?? book) +
        " " +
        chapter +
        ":" +
        verseStart +
        (verseStart === verseEnd ? "" : "–" + verseEnd);
      return { title, reference, label, id };
    }
    if (id.startsWith("daily.")) {
      const [year, month, day] = id.slice(6).split("-").map(Number);
      const date = new Date(year!, month! - 1, day!);
      title =
        r("daily") +
        " · " +
        date.toLocaleDateString(lang, { year: "numeric", month: "short", day: "numeric" });
      reference ||= dailyReading(date, lang).ref;
    } else {
      const plan = plans.find((p) => id.startsWith("plan." + p.planId + "."));
      const index = Number(id.split(".").at(-1));
      title =
        (draft?.title || plan?.title || r("title")) + " · " + t("plans.dayOf", { day: index + 1 });
      reference ||= plan?.days?.[index]?.ref ?? "";
    }
    return {
      title,
      reference,
      id,
      label: reference ? readingLabel(reference, lang) : r("journal"),
    };
  }
  const current =
    openId && (drafts.entries[openId] ? describe(openId) : last?.id === openId ? last : null);
  // A schedule link can also open this sheet. Retain its heading after the
  // saved draft disappears so the user sees the receipt before going back.
  useEffect(() => {
    if (
      current &&
      (last?.id !== current.id ||
        last.reference !== current.reference ||
        last.title !== current.title)
    ) {
      setLast(current);
    }
  }, [current, last]);
  const dateLabel = (at: number) =>
    new Date(at).toLocaleDateString(lang, { month: "short", day: "numeric" });
  return (
    <>
      {entries.length > 0 && (
        <details className="draft-shelf" data-testid="draft-shelf">
          <summary>
            <Icon name="compose" />
            {t("draft.shelf")}
            <b>{entries.length}</b>
            <Icon name="down" />
          </summary>
          <div>
            {entries.map(([id, row]) => {
              const item = describe(id);
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={"resume-" + id.split(".")[0]}
                  onClick={() => open(id)}
                >
                  <span>
                    <small>{item.title}</small>
                    <strong>{item.label}</strong>
                  </span>
                  {row.updatedAt && !id.startsWith("daily.") && (
                    <time dateTime={new Date(row.updatedAt).toISOString()}>
                      {dateLabel(row.updatedAt)}
                    </time>
                  )}
                  <Icon name="arrow" />
                </button>
              );
            })}
          </div>
        </details>
      )}
      {current && <NoteSheet key={current.id} {...current} lang={lang} onClose={close} />}
    </>
  );
}
