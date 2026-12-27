import { Clips } from "./StudyClips";
import { clipSummary } from "@logoshome/bible";
import { StudyNotes } from "./StudyNotes";
import { useDrafts } from "../lib/drafts";
import { collectNotes, journalEntry } from "../lib/study-vault";
import { combineStudy, type StudyEntry, type EpubBook } from "@logoshome/bible";
import { useContext, useEffect, useState } from "react";
import { BACKUP_LIMIT, EpubError, type LibraryPreview, type PersonalShelf } from "@logoshome/bible";
import { isCapacitorAndroid } from "../lib/github-release-update";

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
type Writer = {
  begin(options: { epub: boolean }): Promise<{ cancelled?: boolean }>;
  append(part: { chunk: string }): Promise<void>;
  finish(): Promise<void>;
  abort(): Promise<void>;
};

// Android WebView cannot download blob: links. Stream the chosen file through
// the bridge to the destination chosen in Android's system file picker.
async function androidSave(bytes: Uint8Array, epub = false) {
  const { registerPlugin } = await import("@capacitor/core");
  const writer = registerPlugin<Writer>("LibraryExport");
  if ((await writer.begin({ epub })).cancelled) return false;
  try {
    for (let offset = 0; offset < bytes.length; offset += 196608) {
      const end = Math.min(bytes.length, offset + 196608);
      let binary = "";
      for (let i = offset; i < end; i += 8192)
        binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 8192, end)));
      await writer.append({ chunk: btoa(binary) });
    }
    await writer.finish();
    return true;
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}

function Download({ bytes }: { bytes: Uint8Array }) {
  const [url, set] = useState("");
  const [message, say] = useState("");
  const [working, busy] = useState(false);
  const name = "Galilee-" + new Date().toISOString().slice(0, 10) + ".galilee";
  useEffect(() => {
    if (isCapacitorAndroid()) return;
    const link = URL.createObjectURL(
      new Blob([bytes as Uint8Array<ArrayBuffer>], {
        type: "application/octet-stream",
      }),
    );
    set(link);
    return () => URL.revokeObjectURL(link);
  }, [bytes]);
  async function save() {
    busy(true);
    say("");
    try {
      if (isCapacitorAndroid())
        say((await androidSave(bytes)) ? "已保存到所选位置。" : "已取消，可再次保存。");
      else
        await navigator.share({
          files: [
            new File([bytes as Uint8Array<ArrayBuffer>], name, {
              type: "application/octet-stream",
            }),
          ],
        });
    } catch {
      say("未完成保存，请重试或选择其他位置。");
    } finally {
      busy(false);
    }
  }
  return (
    <>
      <small>
        加密文件已生成 · {(bytes.length / 1024 / 1024).toFixed(2)}{" "}
        MB。请保存到其他设备也能访问的位置，密码请分开保管。
      </small>
      <div className="epub-bar">
        {url && (
          <a className="btn" data-testid="library-download" href={url} download={name}>
            下载备份
          </a>
        )}
        {(isCapacitorAndroid() || !!navigator.canShare?.({ files: [new File([], name)] })) && (
          <button type="button" disabled={working} onClick={() => void save()}>
            存到文件
          </button>
        )}
      </div>
      {message && <small role="status">{message}</small>}
    </>
  );
}
export function Original({ book, shelf }: { book: EpubBook; shelf: PersonalShelf }) {
  const [working, work] = useState(false);
  const [message, say] = useState("");
  if (!book.source) return null;
  async function save() {
    work(true);
    say("");
    try {
      const data = await shelf.original(book);
      if (isCapacitorAndroid()) {
        say((await androidSave(data, true)) ? "已保存" : "已取消");
        return;
      }
      const link = document.createElement("a");
      link.download =
        book.title.replace(/[^a-zA-Z0-9\u3400-\u9fff_-]/g, "_").slice(0, 70) + ".epub";
      link.href = URL.createObjectURL(new Blob([data], { type: "application/epub+zip" }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    } catch {
      say("保存失败，请重试");
    } finally {
      work(false);
    }
  }
  return (
    <button
      type="button"
      data-testid="epub-original"
      title="保存未加密的原始 EPUB"
      aria-label={"保存原始 EPUB · " + book.title}
      disabled={working || !!shelf.snapshot().busy}
      onClick={() => void save()}
    >
      {message || "原件 ↓"}
    </button>
  );
}
export function LibraryTransfer({
  shelf,
  jump,
}: {
  shelf: PersonalShelf;
  jump: (book: string, ch: number, v: number) => void;
}) {
  const vault = shelf.journal;
  const tray = useContext(Clips);
  const clipCount = tray?.rows.length ?? 0;
  const drafts = useDrafts("journal", vault?.owner ?? null);
  const [stored, setStored] = useState<StudyEntry[]>([]);
  const [ready, setReady] = useState(!vault);
  const [warning, warn] = useState("");
  const [notice, tell] = useState("");
  async function reload() {
    if (!vault) return;
    try {
      setStored(await vault.list());
      setReady(true);
      warn("");
    } catch {
      warn("本机笔记未能解密，请保留原设备。仍可单独备份书籍。");
      setReady(false);
    }
  }
  useEffect(() => {
    void reload();
  }, [vault]);
  const active = Object.entries(drafts.entries).flatMap(([id, d]) =>
    [d, ...(drafts.alternatives[id] ?? [])]
      .filter((x) => x.text && !x.envelope)
      .map((x) => journalEntry(id, x)),
  );
  async function resume(n: StudyEntry) {
    const r = n.ref;
    const id =
      n.journalId ||
      (r && ["verse", n.translationId, r.book, r.chapter, r.verse, r.end ?? r.verse].join("."));
    if (!id) throw Error();
    const ok = await drafts.restore(id, {
      revision: n.revision ?? crypto.randomUUID(),
      text: n.text,
      title: n.title,
      reference: n.reference,
      updatedAt: n.updatedAt,
    });
    return ok ? "已放入草稿，可在「计划」中继续写。已有内容会保留。" : "此版本已在草稿中。";
  }
  async function collect() {
    if (!vault) return;
    work(true);
    tell("");
    try {
      const { count, unavailable } = await collectNotes(vault);
      await reload();
      window.dispatchEvent(new Event("lh:study-notes"));
      tell(
        "新增 " +
          count +
          " 篇本机副本。" +
          (unavailable ? unavailable + " 篇无法解密，请在原设备备份。" : ""),
      );
    } catch {
      tell("未能读取账号笔记，离线时仅可备份已存本机的内容。");
    } finally {
      work(false);
    }
  }
  const { books, busy, markError, saving } = shelf.snapshot();
  const [mode, choose] = useState<"export" | "import">();
  const [password, enter] = useState("");
  const [confirmation, confirm] = useState("");
  const [selected, select] = useState("");
  const [source, pick] = useState<File>();
  const [preview, show] = useState<LibraryPreview>();
  const [bytes, download] = useState<Uint8Array>();
  const [message, say] = useState("");
  const [working, work] = useState(false);
  const blocked = !!busy || working || !!markError || saving;
  const exporting = mode === "export";
  const include = !!vault && (!selected || selected === "notes");
  const canExport = !!vault || books.length > 0 || clipCount > 0;
  const includeClips = !selected || selected === "clips";
  const clips = includeClips ? tray?.vault : undefined;
  const sourceCount = books.filter((b) => b.source).length;
  const count = new Set([...stored, ...active].map((n) => n.id)).size;
  function reset(next?: typeof mode) {
    choose(next);
    enter("");
    confirm("");
    pick(undefined);
    show(undefined);
    download(undefined);
    say("");
    select("");
  }
  useEffect(() => {
    const forget = () => reset();
    window.addEventListener("lh:forget-drafts", forget);
    return () => window.removeEventListener("lh:forget-drafts", forget);
  }, []);
  useEffect(() => {
    if (!tray?.backupRequested || working) return;
    tray.request(undefined);
    if (bytes || preview) return;
    reset("export");
    select("clips");
  }, [tray?.backupRequested, working]);
  async function submit() {
    if (blocked) return;
    say("");
    work(true);
    try {
      if (preview) {
        const copies = await shelf.restore(preview, random, tray?.vault);
        await reload();
        window.dispatchEvent(new Event("lh:study-notes"));
        reset();
        say(
          (preview.books.length
            ? "已恢复 " + preview.books.length + " 本书、" + preview.marks + " 处划线批注。"
            : "") +
            (preview.clips ? "已合并摘录并跳过重复项。" : "") +
            (preview.notes
              ? "已处理 " + preview.notes.entries.length + " 篇手记，重复项已跳过。"
              : "") +
            (copies ? "其中 " + copies + " 本另存为副本。" : ""),
        );
      } else if (exporting) {
        if (password !== confirmation) throw new EpubError("两次密码不一致。");
        if (include && (!ready || !drafts.ready || drafts.failed))
          throw new EpubError("手记还未就绪，请重试或选择仅书籍。");
        const entries = include ? combineStudy(await vault!.list(), active) : [];
        download(
          await shelf.backup(
            password,
            random,
            selected === "books" ? "" : selected,
            entries,
            clips,
          ),
        );
      } else {
        if (!source || source.size > BACKUP_LIMIT)
          throw new EpubError("请选择 96 MB 以内的 .galilee 备份。");
        show(await shelf.inspect(new Uint8Array(await source.arrayBuffer()), password));
      }
      enter("");
      confirm("");
    } catch (e) {
      say(e instanceof EpubError ? e.message : "操作未完成，请检查文件权限和剩余空间。");
    } finally {
      work(false);
    }
  }
  return (
    <div className="epub-transfer">
      <div className="epub-bar">
        <button
          type="button"
          data-testid="library-transfer"
          disabled={!!busy || working}
          aria-expanded={!!mode}
          onClick={() => reset(mode ? undefined : canExport ? "export" : "import")}
        >
          {mode ? "收起" : "加密备份与换机"}
        </button>
        {mode && canExport && (
          <button
            type="button"
            disabled={!!busy || working}
            data-testid="library-switch"
            onClick={() => reset(exporting ? "import" : "export")}
          >
            {exporting ? "从备份恢复" : "创建新备份"}
          </button>
        )}
      </div>
      {mode && (
        <div className="epub-transfer-body">
          {bytes ? (
            <Download bytes={bytes} />
          ) : preview ? (
            <>
              <strong>确认恢复到这台设备</strong>
              {preview.clips && (
                <small className="clip-inventory" data-testid="library-clips">
                  {clipSummary(tray?.rows ?? [], preview.clips)}
                </small>
              )}
              {preview.books.length > 0 && (
                <small>
                  {preview.books.length} 本书 · {preview.marks} 处划线批注 ·{" "}
                  {preview.books
                    .slice(0, 4)
                    .map((b) => b.title)
                    .join("、")}
                  {preview.books.length > 4 ? "…" : ""}
                </small>
              )}
              <small data-testid="library-inventory">
                {preview.clips && !preview.books.length && !preview.notes
                  ? "仅恢复摘录，在这台设备上重新加密。"
                  : "含 " +
                    preview.sources +
                    " 份 EPUB 原件 · " +
                    (preview.notes?.entries.length ?? 0) +
                    " 篇手记"}
              </small>
              {!!preview.notes && (
                <small>手记在本机重新加密，可在书房查看。相同版本只保留一份。</small>
              )}
              {preview.books.length > 0 && <small>同一本书将另存为副本，已有内容不变。</small>}
              <button
                disabled={blocked}
                type="button"
                data-testid="library-restore"
                onClick={() => void submit()}
              >
                确认恢复
              </button>
            </>
          ) : (
            <>
              <strong>{exporting ? "创建加密备份" : "在这台设备上恢复"}</strong>
              <small>
                {exporting
                  ? "文件由密码加密。请分开保管密码，遗失后无法找回。"
                  : "选择旧设备导出的 .galilee 文件。验证通过后可预览，确认才写入本机。"}
              </small>
              {exporting ? (
                <select
                  aria-label="备份范围"
                  value={selected}
                  onChange={(e) => select(e.target.value)}
                >
                  <option value="">
                    全部 · {books.length} 本书
                    {vault ? " · " + count + " 篇手记" : ""} · {clipCount} 条摘录
                  </option>
                  {!!clipCount && <option value="clips">仅摘录 · {clipCount} 条</option>}
                  {vault && <option value="notes">仅手记 · {count} 篇</option>}
                  {(vault || !!clipCount || tray?.retry) && books.length > 0 && (
                    <option value="books">仅书籍与批注</option>
                  )}
                  {books.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="file"
                  aria-label="选择备份"
                  data-testid="library-file"
                  onChange={(e) => pick(e.target.files?.[0])}
                />
              )}
              {exporting &&
                selected !== "clips" &&
                selected !== "notes" &&
                sourceCount < books.length && (
                  <small>旧书缺原件时，重新导入同一 EPUB 即可补齐，批注与进度保留。</small>
                )}
              {exporting && includeClips && !!clipCount && (
                <small className="clip-inventory">
                  含 {clipCount} 条摘录及出处 · {vault ? "仅原账号" : "仅访客身份"}可恢复
                </small>
              )}
              {include && exporting && (
                <>
                  <small>
                    本机手记 {count}{" "}
                    篇，含经文、灵修及草稿。仅限原账号恢复。首次换机请先读取旧笔记。
                  </small>
                  <button
                    type="button"
                    data-testid="study-pull"
                    disabled={working}
                    onClick={() => void collect()}
                  >
                    读取账号内已保存的笔记
                  </button>
                  {notice && <small role="status">{notice}</small>}
                </>
              )}
              <input
                type="password"
                autoComplete={exporting ? "new-password" : "off"}
                data-testid="library-password"
                aria-label="备份密码"
                placeholder={exporting ? "新密码，至少 12 个字符" : "原备份密码"}
                value={password}
                onChange={(e) => enter(e.target.value)}
              />
              {exporting && (
                <input
                  type="password"
                  autoComplete="new-password"
                  data-testid="library-confirm"
                  aria-label="确认备份密码"
                  placeholder="再次输入密码"
                  value={confirmation}
                  onChange={(e) => confirm(e.target.value)}
                />
              )}
              <button
                type="button"
                disabled={blocked || !password || (!exporting && !source)}
                data-testid="library-run"
                onClick={() => void submit()}
              >
                {exporting ? "生成加密备份" : "解密并预览"}
              </button>
            </>
          )}
        </div>
      )}
      {warning && <small role="alert">{warning}</small>}
      {vault && (
        <StudyNotes
          entries={stored}
          at={shelf.snapshot().ref}
          jump={jump}
          resume={resume}
          remove={async (n) => {
            await vault.forget(n.id);
            await reload();
            window.dispatchEvent(new Event("lh:study-notes"));
          }}
        />
      )}
      {message && (
        <small role="status" data-testid="library-feedback">
          {message}
        </small>
      )}
    </div>
  );
}
