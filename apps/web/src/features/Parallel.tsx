import { useEffect, useState } from "react";
import {
  aquiferCredit,
  aquiferLicense,
  aquiferSource,
  findNotes,
  formatVerseNumLabel,
  noteRange,
  parallelCredit,
  parallelLinks,
  parallelPassage,
  parallelSource,
  type ParallelBook,
  type ParallelMode,
  type ParallelNote,
} from "@logoshome/bible";
import { shelf } from "./Aquifer";

export function Parallel({
  book,
  chapter,
  verse,
  end,
  mode,
  change,
  go,
}: {
  book: string;
  chapter: number;
  verse: number;
  end?: number;
  mode: ParallelMode;
  change: (mode: ParallelMode) => void;
  go: (chapter: number, verse: number) => void;
}) {
  const [data, set] = useState<ParallelBook | null>();
  const [translations, index] = useState<ParallelNote[] | null>();
  const [study, load] = useState<ParallelNote[] | null>();
  const [research, choose] = useState(false);
  const [query, update] = useState("");
  const [limit, more] = useState(6);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    shelf
      .parallel(book)
      .then((x) => {
        if (live) set(x);
      })
      .catch(() => {
        if (live) set(null);
      });
    shelf
      .book(book)
      .then((x) => {
        if (live) load(x.notes);
      })
      .catch(() => {
        if (live) load(null);
      });
    return () => {
      live = false;
    };
  }, [book, attempt]);
  useEffect(() => {
    if (!data || mode !== "find") return;
    let live = true;
    shelf
      .translations(book, data)
      .then((rows) => {
        if (live) index(rows);
      })
      .catch(() => {
        if (live) index(null);
      });
    return () => {
      live = false;
    };
  }, [book, data, mode, attempt]);
  const refresh = (
    <button type="button" onClick={() => retry((n) => n + 1)}>
      重新读取离线资料
    </button>
  );
  if (!data) return data === null ? refresh : null;
  const { rows, notes } = parallelPassage(data, chapter, verse, end);
  const source = research ? study : translations;
  const hits = mode === "find" ? findNotes(source ?? [], query, data) : [];
  const credit = mode === "find" && research;
  return (
    <section className="parallel" data-testid="parallel">
      <div className="parallel-tabs">
        <button
          type="button"
          data-testid="parallel-text"
          aria-expanded={mode === "text"}
          onClick={() => change(mode === "text" ? null : "text")}
        >
          当代译本{notes.length > 0 && <span>译注 {notes.length}</span>}{" "}
          {mode === "text" ? "⌃" : "⌄"}
        </button>
        <button
          type="button"
          data-testid="parallel-find"
          aria-expanded={mode === "find"}
          onClick={() => change(mode === "find" ? null : "find")}
        >
          本卷查注 {mode === "find" ? "⌃" : "⌄"}
        </button>
      </div>
      {mode === "text" && (
        <div data-testid="parallel-reading">
          {rows.map(([a, z, text]) => (
            <p key={a} className="parallel-line">
              <sup>{formatVerseNumLabel(a, z)}</sup> {text}
            </p>
          ))}
          {notes.map((n) => (
            <p key={n.id}>
              <small>
                {parallelSource(n)} · {noteRange(n)}
              </small>
              <br />
              {n.text}
            </p>
          ))}
        </div>
      )}
      {mode === "find" && (
        <div className="parallel-find">
          <input
            type="search"
            aria-label="在本卷注释中查找"
            placeholder="输入关键词或章节，如 1:3"
            value={query}
            data-testid="parallel-input"
            onChange={(e) => {
              update(e.target.value);
              more(6);
            }}
          />
          <div className="desk-chips">
            {["译注与脚注", "研读注释"].map((label, i) => (
              <button
                type="button"
                key={label}
                data-testid={"parallel-filter-" + i}
                aria-pressed={research === !!i}
                onClick={() => {
                  choose(!!i);
                  more(6);
                }}
              >
                {label}
              </button>
            ))}
            <small role="status">
              {source ? hits.length + " 条" : source === undefined ? "查找中…" : ""}
            </small>
          </div>
          {source === null ? (
            refresh
          ) : source && !hits.length ? (
            <small>没有匹配的注释，试试另一类资料或更短的关键词。</small>
          ) : null}
          {hits.slice(0, limit).map((n) => (
            <details key={n.id} data-testid={"parallel-hit-" + n.id}>
              <summary>
                <strong>{noteRange(n)}</strong> {n.text.slice(0, 33)}
                {n.text.length > 33 ? "…" : ""}
              </summary>
              <small>{research ? "Aquifer 研读注释" : parallelSource(n)}</small>
              <p>{n.text}</p>
              <button
                type="button"
                data-testid={"parallel-go-" + n.id}
                onClick={() => {
                  change("text");
                  go(Math.floor(n.start / 1000), n.start % 1000);
                }}
              >
                读 {noteRange(n)} 上下文 ›
              </button>
            </details>
          ))}
          {hits.length > limit && (
            <button type="button" onClick={() => more(limit + 12)}>
              再看 {Math.min(12, hits.length - limit)} 条
            </button>
          )}
        </div>
      )}
      {mode && (
        <details className="aq-credit">
          <summary>来源与授权 · CC BY-SA 4.0</summary>
          <small>{credit ? aquiferCredit : parallelCredit}</small>
          <div className="desk-chips">
            {(credit ? [["研读注释", aquiferSource("notes")]] : parallelLinks).map(
              ([name, url]) => (
                <a key={name} href={url} target="_blank" rel="noopener noreferrer">
                  {name} ↗
                </a>
              ),
            )}
            <a href={aquiferLicense} target="_blank" rel="noopener noreferrer">
              许可条款 ↗
            </a>
          </div>
        </details>
      )}
    </section>
  );
}
