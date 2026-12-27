import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  appendClips,
  clipIndex,
  clipLimit,
  filterClips,
  clipStatus,
  type StudyClip,
} from "@logoshome/bible";
import { Icon } from "../components/icons";
import { useJournal } from "./Notebook";
import "../styles/study-clips.css";

import { clipVault } from "../lib/study-vault";

export function useStudyClips(enabled = true) {
  const [scope, setScope] = useState(() => localStorage.getItem("lh.userId") || "guest");
  const vault = useMemo(() => clipVault(scope), [scope]);
  useEffect(() => {
    const update = () => setScope(localStorage.getItem("lh.userId") || "guest");
    const forget = () => setScope("guest");
    const reload = () => {
      if (enabled) void vault.refresh();
    };
    window.addEventListener("storage", update);
    window.addEventListener("focus", reload);
    window.addEventListener("lh:forget-drafts", forget);
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener("focus", reload);
      window.removeEventListener("lh:forget-drafts", forget);
    };
  }, [vault, enabled]);
  const [requested, request] = useState<typeof vault>();
  const state = useSyncExternalStore(vault.subscribe, vault.snapshot);
  useEffect(() => {
    if (enabled) void vault.refresh();
  }, [vault, enabled]);
  const retry = state.status === "locked" || state.status === "failed";
  const blocked =
    state.status === "locked" || state.status === "loading" || state.status === "restoring";
  return { ...state, vault, retry, blocked, backupRequested: requested === vault, request };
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
      disabled={full || tray.blocked}
      onClick={() => tray.vault.change(item, active ? "remove" : "add")}
    >
      {active ? "✓ 已摘" : full ? "摘录已满" : "＋ 摘录"}
    </button>
  );
}

export type ClipTarget = { id: string; label: string; title: string; write: () => void };
export function ClipList({ open }: { open: () => void }) {
  const tray = useContext(Clips);
  if (tray?.retry && !tray.rows.length)
    return (
      <button type="button" data-testid="clips-retry" onClick={() => void tray.vault.refresh()}>
        {tray.status === "locked" ? "重试读取" : "重试保存"}
      </button>
    );
  if (!tray?.rows.length) return null;
  return (
    <button
      type="button"
      className="clip-count"
      data-testid="clips-open"
      aria-haspopup="dialog"
      onClick={open}
    >
      <span aria-live="polite">
        {tray.retry ? "未保存" : tray.status === "saving" ? "保存中" : "整理"} {tray.rows.length}
      </span>
    </button>
  );
}

export function ClipPanel({
  target,
  close,
  library,
}: {
  target?: ClipTarget;
  close: () => void;
  library: () => void;
}) {
  const tray = useContext(Clips)!;
  const { rows } = tray;
  const [query, search] = useState("");
  const matches = filterClips(rows, query);
  const ref = useRef<HTMLDialogElement>(null);
  const [status, tell] = useState("");
  const text = appendClips("", matches);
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
        <div className="clip-find">
          <input
            type="search"
            aria-label="搜索摘录"
            data-testid="clips-search"
            placeholder="搜索经文、词义或出处"
            value={query}
            onChange={(e) => {
              search(e.target.value);
              tell("");
            }}
          />
          <div className="clip-storage">
            <small data-testid="clips-status" role="status">
              {clipStatus[tray.status]}
              {tray.retry && (
                <button
                  type="button"
                  data-testid="clips-retry"
                  onClick={() => void tray.vault.refresh()}
                >
                  重试
                </button>
              )}
              {matches !== rows && " · 匹配 " + matches.length + " 条"}
            </small>
            <button
              type="button"
              disabled={tray.blocked || tray.retry}
              data-testid="clips-backup"
              onClick={() => {
                tray.request(tray.vault);
                close();
                library();
              }}
            >
              备份全部摘录 ›
            </button>
          </div>
        </div>
        <div className="clip-scroll">
          {!matches.length && <p>没有匹配的摘录，请换一个词。</p>}
          {matches.map((row, i) => (
            <div className="clip-row" key={row.source + "\n" + row.text}>
              <b>{row.source}</b>
              <blockquote>{row.text}</blockquote>
              <div>
                {row !== rows[0] && (
                  <button
                    type="button"
                    data-testid={"clips-first-" + i}
                    onClick={() => {
                      tray.vault.change(row, "first");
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
                    tray.vault.change(row, "remove");
                    tell("已移出");
                  }}
                >
                  移出
                </button>
              </div>
            </div>
          ))}
          <details hidden={!matches.length}>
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
            <button
              type="button"
              data-testid="clips-copy"
              disabled={!matches.length}
              onClick={copy}
            >
              {matches === rows ? "复制全文" : "复制结果"}
            </button>
            {target && <Append rows={matches} target={target} close={close} />}
          </div>
        </div>
      </section>
    </dialog>
  );
}

function Append({
  target,
  close,
  rows,
}: {
  target: ClipTarget;
  close: () => void;
  rows: StudyClip[];
}) {
  const journal = useJournal(target.id, "", false, target.title);
  return (
    <button
      type="button"
      data-testid="clips-write"
      disabled={!journal.ready || !rows.length}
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
