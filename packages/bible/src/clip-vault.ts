import { EpubError, type EpubStore, type LibraryRows } from "./epub.js";
import { clipIndex, clipLimit, prependClip, type StudyClip } from "./study-clips.js";
import type { DeviceCipher } from "./study-records.js";

export type ClipBundle = { owner: string | null; rows: StudyClip[] };
export type ClipWrite = { expected?: string; next: string };
type Device = {
  scope: string;
  owner: string | null;
  store: EpubStore;
  cipher: DeviceCipher<StudyClip[]>;
  current: () => Promise<boolean>;
};
type Edit = { action: "add" | "remove" | "first"; item: StudyClip };
type State = {
  rows: StudyClip[];
  status: "loading" | "ready" | "saving" | "failed" | "locked" | "restoring";
};
export function validateClips(data: unknown): StudyClip[] {
  const valid = (s: unknown, max: number) => typeof s === "string" && s.trim() && s.length <= max;
  if (!Array.isArray(data) || data.length > clipLimit) throw new EpubError("摘录数量异常。");
  return data.map((row) => {
    if (
      !row ||
      !valid(row.source, 4096) ||
      !valid(row.text, 160000) ||
      (row.credit !== undefined && !valid(row.credit, 8192))
    )
      throw new EpubError("摘录内容不完整或过长。");
    return { source: row.source, text: row.text, ...(row.credit ? { credit: row.credit } : {}) };
  });
}
export function mergeClips(local: StudyClip[], incoming: StudyClip[]) {
  const rows = local.slice();
  for (const item of incoming) {
    const index = clipIndex(rows, item);
    if (index < 0) rows.push(item);
    else if (!rows[index]!.credit && item.credit) rows[index] = item;
  }
  return rows;
}
function apply(rows: StudyClip[], edit: Edit) {
  const index = clipIndex(rows, edit.item);
  if (edit.action === "first") return prependClip(rows, index);
  if (edit.action === "remove") return rows.filter((_, i) => i !== index);
  return mergeClips(rows, [edit.item]);
}

// Every operation is idempotent. Rebase edits by content on the latest
// decrypted tray, including after another window has saved or a write failed.
export class ClipVault {
  private state: State = { rows: [], status: "loading" };
  private listeners = new Set<() => void>();
  private edits: Edit[] = [];
  private job?: Promise<void>;
  private device?: Device;
  constructor(private connect: () => Promise<Device>) {}
  snapshot = () => this.state;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };
  private publish(status: State["status"], rows = this.state.rows) {
    this.state = { rows, status };
    for (const notify of this.listeners) notify();
  }
  private async read() {
    const device = (this.device ??= await this.connect());
    if (!(await device.current())) throw new EpubError("账号已切换，请重新打开研经。");
    const value = await device.store.get<{ ciphertext: string; iv: string }>("clips", "tray");
    const aad = "galilee.clips.v1." + device.scope;
    const rows =
      value === undefined
        ? []
        : validateClips(await device.cipher.open(value.ciphertext, value.iv, aad));
    return { device, rows, aad, expected: JSON.stringify(value) };
  }
  private async save(
    base: Awaited<ReturnType<ClipVault["read"]>>,
    rows: StudyClip[],
    books: LibraryRows,
  ) {
    if (rows.length > clipLimit)
      throw new EpubError("合并后超过 " + clipLimit + " 条，请先整理本机摘录。未写入任何内容。");
    const { device, aad, expected } = base;
    const next = JSON.stringify(await device.cipher.seal(validateClips(rows), aad));
    if (!(await device.current())) throw new EpubError("账号已切换，请重新打开研经。");
    await device.store.restore(books, { expected, next });
  }
  change = (item: StudyClip, action: Edit["action"]) => {
    if (!["ready", "saving", "failed"].includes(this.state.status)) return;
    const edit = { item, action };
    const rows = apply(this.state.rows, edit);
    if (rows.length > clipLimit && action === "add") return;
    this.edits.push(edit);
    this.publish("saving", rows);
    void this.refresh();
  };
  refresh = (): Promise<void> => {
    if (this.state.status === "restoring") return Promise.resolve();
    if (this.job) return this.job;
    this.job = this.drain();
    return this.job;
  };
  private async drain() {
    try {
      for (;;) {
        const base = await this.read();
        const count = this.edits.length;
        const rows = this.edits.reduce(apply, base.rows);
        if (count) {
          await this.save(base, rows, new Map());
          this.edits.splice(0, count);
          if (this.edits.length) continue;
        }
        this.job = undefined;
        this.publish("ready", rows);
        return;
      }
    } catch {
      this.job = undefined;
      // Keep the original storage generation. A retry must never revive a wiped tray.
      this.publish(this.edits.length ? "failed" : "locked");
    }
  }
  async export(): Promise<ClipBundle | undefined> {
    await this.refresh();
    if (this.state.status !== "ready" || !this.device)
      throw new EpubError("摘录尚未安全保存，请重试或单独备份其他内容。");
    const { owner } = this.device;
    if (!this.state.rows.length) return;
    if (owner?.startsWith("session.")) throw new EpubError("请先重新登录确认账号，再迁移摘录。");
    return { owner, rows: this.state.rows };
  }
  async restore(bundle: ClipBundle, books: LibraryRows) {
    await this.refresh();
    if (this.state.status !== "ready") throw new EpubError("本机摘录尚未就绪，请先重试。");
    this.publish("restoring");
    try {
      const base = await this.read();
      if (bundle.owner !== base.device.owner)
        throw new EpubError("请在原账号或原访客身份下恢复摘录。");
      const rows = mergeClips(base.rows, validateClips(bundle.rows));
      await this.save(base, rows, books);
      this.publish("ready", rows);
    } catch (error) {
      this.publish("ready");
      throw error;
    }
  }
}

export function filterClips(rows: StudyClip[], query: string) {
  const terms = query.normalize("NFKC").trim().toLowerCase().split(/\s+/);
  if (!terms[0]) return rows;
  return rows.filter((item) => {
    const haystack = (item.source + " " + item.text).normalize("NFKC").toLowerCase();
    return terms.every((t) => haystack.includes(t));
  });
}
export const clipStatus = {
  loading: "读取本机摘录…",
  ready: "已加密保存到本机",
  saving: "正在加密保存…",
  restoring: "正在合并摘录…",
  failed: "尚未保存，请保留此页并重试",
  locked: "无法读取原摘录，已暂停写入",
};
export function clipSummary(local: StudyClip[], bundle: ClipBundle) {
  const merged = mergeClips(local, bundle.rows);
  const added = merged.length - local.length;
  return (
    "摘录 " +
    bundle.rows.length +
    " 条 · 新增 " +
    added +
    " · 重复 " +
    (bundle.rows.length - added) +
    (merged.length > clipLimit
      ? "。超出 " + (merged.length - clipLimit) + " 条，请先整理本机摘录。"
      : "。保留本机顺序，新内容排在末尾。")
  );
}
