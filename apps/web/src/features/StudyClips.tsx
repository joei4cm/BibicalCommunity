import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import {
  appendClips,
  clipIndex,
  clipLimit,
  prependClip,
  toggleClip,
  type StudyClip,
} from "@logoshome/bible";
import { Icon } from "../components/icons";
import { useJournal } from "./Notebook";
import "../styles/study-clips.css";

export function useStudyClips() {
  const [rows, update] = useState<StudyClip[]>([]);
  return { rows, update };
}
export const Clips = createContext<ReturnType<typeof useStudyClips> | null>(null);

export function ClipButton({ item, id }: { item: StudyClip; id: string }) {
  const tray = useContext(Clips);
  if (!tray || !item.text.trim()) return null;
  const active = clipIndex(tray.rows, item) >= 0;
  const full = !active && tray.rows.length >= clipLimit;
  return (
    <button
      type="button"
      className="clip-action"
      data-testid={"clip-" + id}
      aria-label={(active ? "移出摘录 " : "摘录 ") + item.source}
      aria-pressed={active}
      disabled={full}
      onClick={() => tray.update((rows) => toggleClip(rows, item))}
    >
      {active ? "✓ 已摘" : full ? "摘录已满" : "＋ 摘录"}
    </button>
  );
}

export type ClipTarget = { id: string; label: string; title: string; write: () => void };
export function ClipList({ open }: { open: () => void }) {
  const tray = useContext(Clips);
  if (!tray?.rows.length) return null;
  return (
    <button
      type="button"
      className="clip-count"
      data-testid="clips-open"
      aria-haspopup="dialog"
      onClick={open}
    >
      <span aria-live="polite">整理 {tray.rows.length}</span>
    </button>
  );
}

export function ClipPanel({ target, close }: { target?: ClipTarget; close: () => void }) {
  const { rows, update } = useContext(Clips)!;
  const ref = useRef<HTMLDialogElement>(null);
  const [status, tell] = useState("");
  const text = appendClips("", rows);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      tell("已复制摘录与出处");
    } catch {
      tell("无法访问剪贴板，请展开全文手动复制");
    }
  }
  return (
    <dialog
      className="clip-panel"
      ref={ref}
      aria-labelledby="clip-title"
      data-testid="clips-panel"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section>
        <div className="clip-bar">
          <strong id="clip-title">
            研经摘录　{rows.length} / {clipLimit}
          </strong>
          <button type="button" aria-label="继续研读" data-testid="clips-close" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        <div className="clip-scroll">
          <small>摘录暂存在阅读页，离开前请{target ? "写入笔记或" : ""}复制留存。</small>
          {rows.map((row, i) => (
            <div className="clip-row" key={row.source + "\n" + row.text}>
              <b>{row.source}</b>
              <blockquote>{row.text}</blockquote>
              <div>
                {i > 0 && (
                  <button
                    type="button"
                    data-testid={"clips-first-" + i}
                    onClick={() => {
                      update((rows) => prependClip(rows, i));
                      tell("已移至首条");
                    }}
                  >
                    置顶
                  </button>
                )}
                <button
                  type="button"
                  data-testid={"clips-remove-" + i}
                  onClick={() => {
                    if (rows.length === 1) close();
                    update((rows) => toggleClip(rows, row));
                    tell("已移出");
                  }}
                >
                  移出
                </button>
              </div>
            </div>
          ))}
          <details>
            <summary>查看全文与来源</summary>
            <p>{text}</p>
          </details>
        </div>
        <div className="clip-actions">
          <span role="status">
            {status ||
              (target ? "写入 " + target.label + " 的草稿，保留原文" : "含经文位置与资料出处")}
          </span>
          <div>
            <button type="button" data-testid="clips-copy" onClick={copy}>
              复制全文
            </button>
            {target && <Append target={target} close={close} />}
          </div>
        </div>
      </section>
    </dialog>
  );
}

function Append({ target, close }: { target: ClipTarget; close: () => void }) {
  const { rows } = useContext(Clips)!;
  const journal = useJournal(target.id, "", false, target.title);
  return (
    <button
      type="button"
      data-testid="clips-write"
      disabled={!journal.ready}
      onClick={() => {
        const next = appendClips(journal.text, rows);
        if (next !== journal.text) journal.edit(next);
        close();
        target.write();
      }}
    >
      写入笔记
    </button>
  );
}

// On wide screens the left page has room for a live preview. Keep the
// complete list behind the same action on both layouts.
export function ClipPreview({ open }: { open: () => void }) {
  const tray = useContext(Clips);
  if (!tray?.rows.length) return null;
  return (
    <button className="clip-preview" type="button" aria-haspopup="dialog" onClick={open}>
      <strong>
        研经摘录 · {tray.rows.length} <span>查看全部 ›</span>
      </strong>
      {tray.rows.slice(0, 2).map((row) => (
        <span key={row.source + "\n" + row.text}>
          <b>{row.source}</b>
          <span>{row.text}</span>
        </span>
      ))}
    </button>
  );
}
