import { useState } from "react";
import {
  filterStudy,
  studyKind,
  studyLabel,
  type StudyEntry,
  type EpubRef,
} from "@logoshome/bible";
export function StudyNotes({
  entries,
  at,
  jump,
  resume,
  remove,
}: {
  entries: StudyEntry[];
  at?: EpubRef;
  jump: (b: string, c: number, v: number) => void;
  resume: (entry: StudyEntry) => Promise<string>;
  remove: (entry: StudyEntry) => Promise<void>;
}) {
  const [term, search] = useState("");
  const [here, limit] = useState(false);
  const [count, more] = useState(6);
  const [receipt, say] = useState("");
  const [confirm, ask] = useState("");
  if (!entries.length) return null;
  const matches = filterStudy(entries, term, here ? at : undefined);
  return (
    <details className="study-notes" data-testid="study-notes">
      <summary>
        研经手记 · {entries.length} <small>经文笔记与灵修</small>
      </summary>
      <div className="epub-bar">
        <input
          type="search"
          aria-label="检索手记"
          placeholder="搜索经文、灵修或正文"
          data-testid="study-filter"
          value={term}
          onChange={(e) => {
            search(e.target.value);
            more(6);
          }}
        />
        {at && (
          <button
            type="button"
            aria-pressed={here}
            onClick={() => {
              limit(!here);
              more(6);
            }}
          >
            {here ? "✓ 本节" : "仅本节"}
          </button>
        )}
      </div>
      {receipt && <small role="status">{receipt}</small>}
      {!matches.length && <small>没有匹配的手记，试试其他词句。</small>}
      {matches.slice(0, count).map((n) => (
        <article key={n.id} data-testid="study-entry">
          <div className="epub-bar">
            <strong>
              {studyKind(n)}
              {n.revision ? " · 草稿" : ""}
            </strong>
            <small>
              {n.journalId?.startsWith("daily.")
                ? n.journalId.slice(6)
                : n.updatedAt
                  ? new Date(n.updatedAt).toLocaleDateString()
                  : ""}
            </small>
          </div>
          {n.title && <small>{n.title}</small>}
          <p tabIndex={0}>{n.text}</p>
          <div className="epub-bar">
            {n.ref ? (
              <button
                type="button"
                onClick={() => {
                  const r = n.ref!;
                  jump(r.book, r.chapter, r.verse);
                }}
              >
                {studyLabel(n)} ↗
              </button>
            ) : (
              <small>{studyLabel(n)}</small>
            )}
            <button
              type="button"
              data-testid="study-resume"
              onClick={() => void resume(n).then(say, () => say("未能保留草稿，请检查本机空间。"))}
            >
              放入草稿
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirm !== n.id) {
                  ask(n.id);
                  return;
                }
                void remove(n).then(
                  () => {
                    ask("");
                    say("已移除本机副本，原笔记与草稿不变。");
                  },
                  () => say("未能移除，请重试。"),
                );
              }}
            >
              {confirm === n.id ? "确认移除副本" : "移除副本"}
            </button>
            {confirm === n.id && (
              <button type="button" onClick={() => ask("")}>
                取消
              </button>
            )}
          </div>
        </article>
      ))}
      {matches.length > count && (
        <button type="button" onClick={() => more(count + 6)}>
          更多手记 · {matches.length - count}
        </button>
      )}
    </details>
  );
}
