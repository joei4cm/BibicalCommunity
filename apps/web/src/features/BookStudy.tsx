import { useEffect, useRef, useState } from "react";
import {
  containsTerm,
  markInks,
  markKey,
  newMark,
  onVerse,
  pageMark,
  type PersonalShelf,
  type StudyMark,
  type StudyVerse,
  type EpubReading,
} from "@logoshome/bible";
export type ParallelProps = {
  verses: StudyVerse[];
  index: number;
  select: (i: number) => void;
  edition: string;
};
export function Scripture({
  verses,
  index,
  select,
  edition,
  label,
}: { label: string } & ParallelProps) {
  const paper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = paper.current;
    const target = box?.children[index] as HTMLElement | undefined;
    if (!box || !target) return;
    const move = () => {
      box.scrollTop = Math.max(0, target.offsetTop - box.clientHeight * 0.25);
    };
    move();
    const observer = new ResizeObserver(move);
    observer.observe(box);
    return () => observer.disconnect();
  }, [index]);
  return (
    <aside className="epub-bible" data-testid="epub-bible">
      <div className="epub-bar">
        <strong>{label}</strong>
        <small>{edition}</small>
      </div>
      <div className="epub-paper" ref={paper}>
        {verses.map((v, i) => (
          <button
            type="button"
            key={v.verse}
            className="epub-line"
            aria-current={index === i}
            data-testid={"epub-verse-" + v.verse}
            onClick={() => select(i)}
          >
            <sup>
              {v.verse}
              {v.verseEnd && v.verseEnd !== v.verse ? "–" + v.verseEnd : ""}
            </sup>{" "}
            {v.text}
          </button>
        ))}
      </div>
    </aside>
  );
}

export function InkText({ text, mark }: { text: string; mark?: StudyMark }) {
  const at = mark ? (mark.offset ?? text.indexOf(mark.quote)) : -1;
  if (!mark || at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <span data-ink={mark.ink} className="epub-ink">
        {mark.quote}
      </span>
      {text.slice(at + mark.quote.length)}
      {mark.note && <sup aria-label="有批注"> ✎</sup>}
    </>
  );
}
export function MarkEditor({
  shelf,
  reading,
  label,
  done,
}: {
  shelf: PersonalShelf;
  reading: EpubReading;
  label: string;
  done: () => void;
}) {
  const { marks, saving, markError, ref } = shelf.snapshot();
  const mark = pageMark(marks, reading);
  const [confirm, ask] = useState(false);
  if (!mark || !ref) return null;
  const save = (patch: Partial<StudyMark>) => void shelf.saveMark({ ...mark, ...patch });
  return (
    <div className="epub-editor">
      <div className="epub-bar">
        {Object.entries(markInks).map(([key, name]) => (
          <button
            type="button"
            data-ink={key}
            key={key}
            aria-label={name}
            aria-pressed={mark.ink === key}
            onClick={() => save({ ink: key as StudyMark["ink"] })}
          >
            ━
          </button>
        ))}
        <small role="status">{markError ? "保存失败" : saving ? "保存中…" : "已存本机"}</small>
        {markError ? (
          <button type="button" onClick={() => void shelf.retryMarks()}>
            重试
          </button>
        ) : (
          <button type="button" data-testid="epub-done" onClick={done}>
            完成
          </button>
        )}
      </div>
      <textarea
        value={mark.note}
        rows={2}
        aria-label="书页批注"
        data-testid="epub-note"
        placeholder="写下研读心得，自动保存到本机…"
        onChange={(e) => save({ note: e.target.value })}
      />
      <div className="epub-bar">
        {confirm ? (
          <>
            <small>删除划线和批注？</small>
            <button type="button" onClick={() => ask(false)}>
              取消
            </button>
            <button
              type="button"
              data-testid="epub-delete-confirm"
              onClick={() => {
                void shelf.saveMark(mark, true);
                done();
              }}
            >
              删除
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              data-testid="epub-anchor"
              aria-pressed={!!mark.anchor}
              onClick={() => save({ anchor: mark.anchor ? undefined : { ref, label } })}
            >
              {mark.anchor ? "✓ " + mark.anchor.label : "关联 " + label}
            </button>
            <button type="button" data-testid="epub-delete" onClick={() => ask(true)}>
              移除划线
            </button>
          </>
        )}
      </div>
    </div>
  );
}
export function markSelection(
  shelf: PersonalShelf,
  reading: EpubReading,
  label: string,
  root: HTMLElement | null,
) {
  const { marks, ref } = shelf.snapshot();
  if (!ref) return;
  const sel = window.getSelection();
  const node = sel?.anchorNode;
  const index =
    sel && !sel.isCollapsed && node && root
      ? Array.from(root.children).findIndex((e) => e.contains(node) && e.contains(sel.focusNode))
      : -1;
  const target = index >= 0 ? { ...reading, line: index } : reading;
  const selected = index >= 0 ? sel?.toString().trim() : "";
  if (target.line !== reading.line) void shelf.open(reading.book, reading.index, target.line);
  if (!pageMark(marks, target)) {
    const value = newMark(target, ref, label, selected);
    if (index >= 0 && root && sel && selected && value.quote === selected) {
      const range = sel.getRangeAt(0).cloneRange();
      range.selectNodeContents(root.children[index]!);
      range.setEnd(sel.getRangeAt(0).startContainer, sel.getRangeAt(0).startOffset);
      const offset = range.toString().length + sel.toString().indexOf(selected);
      if (target.page.lines[index]?.slice(offset, offset + selected.length) === selected)
        value.offset = offset;
    }
    void shelf.saveMark(value);
  }
  sel?.removeAllRanges();
}

export function BookDesk({
  shelf,
  library,
  jump,
}: {
  shelf: PersonalShelf;
  library: boolean;
  jump: (book: string, ch: number, verse: number) => void;
}) {
  const { books, marks, ref, query, markError } = shelf.snapshot();
  const [input, type] = useState(query?.term ?? "");
  const [all, show] = useState(false);
  const [limit, more] = useState(4);
  const term = library ? query?.term : "";
  const entries = marks.filter((m) =>
    term
      ? containsTerm(m.note + " " + m.quote, term)
      : (library && all) || (ref && onVerse(m, ref)),
  );
  return (
    <>
      {markError && (
        <button type="button" role="alert" onClick={() => void shelf.retryMarks()}>
          批注未保存 · 点此重试
        </button>
      )}
      {library && !!books.length && (
        <>
          <form
            className="epub-bar epub-search"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              more(4);
              void shelf.search(input);
            }}
          >
            <input
              type="search"
              data-testid="epub-query"
              aria-label="搜索全书库"
              placeholder="搜全部书籍正文、批注"
              maxLength={100}
              value={input}
              onChange={(e) => {
                type(e.target.value);
                if (query) shelf.clearSearch();
              }}
            />
            {query ? (
              <button
                type="button"
                data-testid="epub-clear"
                onClick={() => {
                  shelf.clearSearch();
                  type("");
                }}
              >
                清除
              </button>
            ) : (
              <button type="submit" disabled={!input.trim()} data-testid="epub-search">
                搜索
              </button>
            )}
          </form>
          {!query && !!marks.length && (
            <button
              type="button"
              data-testid="epub-marks"
              aria-pressed={all}
              onClick={() => {
                show(!all);
                more(4);
              }}
            >
              {all ? "仅看本节" : "全部划线与批注 · " + marks.length}
            </button>
          )}
        </>
      )}
      {!!entries.length && (
        <>
          <small>
            {term ? "匹配的划线与批注" : library && all ? "最近批注" : "本节划线与批注"} ·{" "}
            {entries.length}
          </small>
          {entries.slice(0, limit).map((m) => {
            const book = books.find((b) => b.id === m.id);
            const at = m.anchor?.ref;
            return (
              <div key={m.id + markKey(m)}>
                <button
                  className="epub-hit"
                  type="button"
                  data-testid="epub-mark-hit"
                  onClick={() => void shelf.openMark(m)}
                >
                  <span>
                    <b data-ink={m.ink}>━</b> {book?.title} · {m.page + 1}
                  </span>
                  <span>{m.quote}</span>
                  {m.note && <span>✎ {m.note}</span>}
                </button>
                {at && (
                  <button type="button" onClick={() => jump(at.book, at.chapter, at.verse)}>
                    ↗ {m.anchor?.label}
                  </button>
                )}
              </div>
            );
          })}
          {entries.length > limit && (
            <button type="button" onClick={() => more(limit + 6)}>
              更多批注 ↓
            </button>
          )}
        </>
      )}
      {library && query && (
        <div className="epub-results">
          <small role="status">
            {query.error ||
              (query.searching
                ? "正在搜索本机书库…"
                : query.results.length
                  ? "正文匹配 · " + query.results.length + " 本"
                  : entries.length
                    ? "正文未找到匹配"
                    : "没有找到相关正文或批注")}
          </small>
          {query.results.map((group) => (
            <div key={group.book.id}>
              <strong>{group.book.title}</strong>
              {group.items.map((hit) => (
                <button
                  type="button"
                  className="epub-hit"
                  data-testid="epub-result"
                  key={hit.page + "." + hit.line}
                  onClick={() => void shelf.open(group.book, hit.page, hit.line)}
                >
                  <span>
                    {hit.title} · 第 {hit.page + 1} 页
                  </span>
                  <span>
                    {hit.before}
                    <mark>{hit.text}</mark>
                    {hit.after}
                  </span>
                </button>
              ))}
              {group.next && (
                <button
                  type="button"
                  disabled={query.searching}
                  onClick={() => void shelf.search(query.term, group)}
                >
                  更多匹配 ↓
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
