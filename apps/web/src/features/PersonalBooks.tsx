import { useState, useEffect, useRef, useSyncExternalStore, useLayoutEffect } from "react";
import {
  PersonalShelf,
  EPUB_LIMIT,
  EpubError,
  matchNames,
  readingHit,
  matchingChapters,
  type EpubHit,
  type EpubPage,
  type EpubRef,
  type EpubReading,
} from "@logoshome/bible";
import counts from "../lib/cuvs-counts.json";
import { localBooks } from "../lib/epub-library";
import "../styles/personal-books.css";

function Volume({
  shelf,
  reading,
  label,
}: {
  shelf: PersonalShelf;
  reading: EpubReading;
  label: string;
}) {
  const { hits, busy, message } = shelf.snapshot();
  const { book, page, index, line } = reading;
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const visiblePage = useRef<number | null>(null);
  const [contents, setContents] = useState(false);
  const [query, filter] = useState("");
  const [size, resize] = useState(18);
  const match = readingHit(reading, hits);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    const el = scroll.current;
    // Only scroll on navigation. Selecting a visible paragraph must keep it under the finger.
    if (!el || (!contents && visiblePage.current === index)) return;
    visiblePage.current = contents ? null : index;
    el.scrollTop = contents ? 0 : Math.max(0, (el.children[line] as HTMLElement)?.offsetTop - 32);
  }, [index, line, contents, book.id, query]);
  const [limit, more] = useState(40);
  const list = matchingChapters(book, query);
  return (
    <dialog
      className="personal-reader"
      ref={dialog}
      aria-label={book.title}
      data-testid="epub-reader"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (contents) setContents(false);
        else shelf.close();
      }}
    >
      <div className="epub-shell">
        <div className="epub-bar">
          <button type="button" data-testid="epub-close" onClick={() => shelf.close()}>
            ‹ 返回
          </button>
          <strong>{book.title}</strong>
          <button type="button" data-testid="epub-toc" onClick={() => setContents(!contents)}>
            {contents ? "正文" : "目录"}
          </button>
        </div>
        {contents ? (
          <input
            type="search"
            placeholder="查找目录标题"
            aria-label="查找目录标题"
            value={query}
            onChange={(e) => {
              filter(e.target.value);
              more(40);
            }}
          />
        ) : (
          <div className="epub-bar">
            <small>{page.title}</small>
            <button
              type="button"
              aria-label="缩小字号"
              onClick={() => resize(Math.max(15, size - 1))}
            >
              A−
            </button>
            <button
              type="button"
              aria-label="放大字号"
              onClick={() => resize(Math.min(29, size + 1))}
            >
              A＋
            </button>
          </div>
        )}
        <div ref={scroll} className="epub-paper" tabIndex={0} style={{ fontSize: size }}>
          {contents ? (
            <>
              {list.slice(0, limit).map(([n, t]) => (
                <button
                  className="epub-title"
                  type="button"
                  key={n}
                  onClick={() => {
                    void shelf.open(book, n).then(() => setContents(false));
                  }}
                >
                  {t} <small>{n + 1}</small>
                </button>
              ))}
              {!list.length && <small>没有匹配的章节</small>}
              {list.length > limit && (
                <button type="button" onClick={() => more(limit + 40)}>
                  更多章节 · {limit} / {list.length} ↓
                </button>
              )}
            </>
          ) : (
            page.lines.map((text, i) => (
              <button
                type="button"
                key={i}
                className="epub-line"
                data-testid={"epub-line-" + i}
                aria-pressed={i === line}
                onClick={() => void shelf.open(book, index, i)}
              >
                {text}
              </button>
            ))
          )}
        </div>
        {message && <small role="status">{message}</small>}
        {!contents && (
          <>
            <div className="epub-bar epub-link">
              <small>{match >= 0 ? matchNames[hits[match]!.link[4]] : "点段落选取"}</small>
              <button
                type="button"
                disabled={!!busy}
                data-testid="epub-link"
                onClick={() => void shelf.link()}
              >
                {match >= 0 ? "解除关联" : "关联本段"} · {label}
              </button>
            </div>
            <div className="epub-bar">
              <button
                type="button"
                disabled={!index}
                onClick={() => void shelf.open(book, index - 1)}
              >
                上一页
              </button>
              <small>
                {index + 1} / {book.pages}
              </small>
              <button
                type="button"
                disabled={index >= book.pages - 1}
                data-testid="epub-next"
                onClick={() => void shelf.open(book, index + 1)}
              >
                下一页
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}

function Passage({ shelf, hit }: { shelf: PersonalShelf; hit: EpubHit }) {
  const [page, load] = useState<EpubPage>();
  const { book, link } = hit;
  useEffect(() => {
    let live = true;
    shelf
      .preview(hit)
      .then((row) => {
        if (live) load(row);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [shelf, hit]);
  return (
    <button
      type="button"
      className="epub-hit"
      data-testid="epub-hit"
      onClick={() => void shelf.follow(hit)}
    >
      <span>
        <b>{matchNames[link[4]]}</b> {book.title}
      </span>
      {page && (
        <span>
          {page.lines
            .slice(link[3], link[3] + 2)
            .join("　")
            .slice(0, 144)}
        </span>
      )}
    </button>
  );
}

export function PersonalBooks({ at, label, tab }: { at: EpubRef; label: string; tab: string }) {
  const [shelf] = useState(
    () => new PersonalShelf(localBooks(localStorage.getItem("lh.userId") || "guest")),
  );
  const { books, hits, busy, message, reading } = useSyncExternalStore(
    shelf.subscribe,
    shelf.snapshot,
  );
  const [confirm, ask] = useState("");
  const [limit, more] = useState(2);
  const input = useRef<HTMLInputElement>(null);
  const { book, chapter, verse, end } = at;
  useEffect(() => {
    more(2);
    void shelf.locate({ book, chapter, verse, end });
  }, [shelf, book, chapter, verse, end]);
  const library = tab === "library";
  if (!library && (tab !== "commentary" || (!hits.length && !busy && !reading))) return null;
  return (
    <section className="personal-books" data-testid="epub-shelf">
      {library && (
        <>
          <div className="epub-bar">
            <strong>我的书库 · {books.length}</strong>
            <input
              ref={input}
              hidden
              type="file"
              accept=".epub,application/epub+zip"
              data-testid="epub-file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file)
                  void shelf.add(async () => {
                    if (file.size > EPUB_LIMIT)
                      throw new EpubError("请选择 48 MB 以内的 EPUB 文件");
                    return new Uint8Array(await file.arrayBuffer());
                  }, counts);
              }}
            />
            <button
              type="button"
              disabled={!!busy}
              data-testid="epub-import"
              onClick={() => input.current?.click()}
            >
              ＋ 导入 EPUB
            </button>
          </div>
          <small>仅存本机 · 支持未加密的文字版 EPUB</small>
        </>
      )}
      {(busy || (library && message)) && <p role="status">{busy || message}</p>}
      {library &&
        books.map((b) => (
          <div className="epub-item" key={b.id}>
            <button type="button" data-testid="epub-open" onClick={() => void shelf.open(b)}>
              <span className="epub-spine" aria-hidden="true">
                文
              </span>
              <span>
                {b.title}
                <small>
                  {b.author && b.author + " · "}
                  {b.contents.length} 章目
                </small>
              </span>
            </button>
            {confirm !== b.id ? (
              <button
                type="button"
                aria-label={"移除 " + b.title}
                data-testid="epub-remove"
                disabled={!!busy}
                onClick={() => ask(b.id)}
              >
                移除
              </button>
            ) : (
              <div className="epub-bar">
                <small>同时移除本机进度和关联？</small>
                <button type="button" onClick={() => ask("")}>
                  取消
                </button>
                <button
                  type="button"
                  data-testid="epub-confirm"
                  disabled={!!busy}
                  onClick={() => {
                    ask("");
                    void shelf.remove(b);
                  }}
                >
                  确认移除
                </button>
              </div>
            )}
          </div>
        ))}
      {!!hits.length && (
        <>
          <small>
            书库关联 · {label} · {hits.length} 处
          </small>
          {hits.slice(0, limit).map((hit, i) => (
            <Passage key={hit.book.id + "-" + i} hit={hit} shelf={shelf} />
          ))}
          {hits.length > limit && (
            <button type="button" onClick={() => more(limit + 6)}>
              更多关联 ↓
            </button>
          )}
        </>
      )}
      {reading && <Volume shelf={shelf} reading={reading} label={label} />}
    </section>
  );
}
