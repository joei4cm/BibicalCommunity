import { useEffect, useState } from "react";
import { BACKUP_LIMIT, EpubError, type LibraryPreview, type PersonalShelf } from "@logoshome/bible";
import { isCapacitorAndroid } from "../lib/github-release-update";

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
type Writer = {
  begin(): Promise<{ cancelled?: boolean }>;
  append(part: { chunk: string }): Promise<void>;
  finish(): Promise<void>;
  abort(): Promise<void>;
};

// Android WebView cannot download blob: links. Stream only ciphertext through
// the bridge to the destination chosen in Android's system file picker.
async function androidSave(bytes: Uint8Array) {
  const { registerPlugin } = await import("@capacitor/core");
  const writer = registerPlugin<Writer>("LibraryExport");
  if ((await writer.begin()).cancelled) return false;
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
      new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" }),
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
export function LibraryTransfer({ shelf }: { shelf: PersonalShelf }) {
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
  async function submit() {
    if (blocked) return;
    say("");
    work(true);
    try {
      if (preview) {
        const copies = await shelf.restore(preview, random);
        reset();
        say(
          "已恢复 " +
            preview.books.length +
            " 本书、" +
            preview.marks +
            " 处划线批注。" +
            (copies ? "其中 " + copies + " 本另存为副本。" : ""),
        );
      } else if (exporting) {
        if (password !== confirmation) throw new EpubError("两次密码不一致。");
        download(await shelf.backup(password, random, selected));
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
          onClick={() => reset(mode ? undefined : books.length ? "export" : "import")}
        >
          {mode ? "收起" : "加密备份与换机"}
        </button>
        {mode && books.length > 0 && (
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
              <strong>恢复到当前书库 · {preview.books.length} 本</strong>
              <small>
                {preview.books
                  .slice(0, 4)
                  .map((b) => b.title)
                  .join("、")}
                {preview.books.length > 4 ? "…" : ""} · {preview.marks} 处划线批注
              </small>
              <small>同一本书将另存为副本，已有内容不变。</small>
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
                  ? "包含重排正文、进度、经文关联和划线批注。请另存原始 EPUB。忘记密码将无法恢复。"
                  : "选择旧设备导出的 .galilee 文件。验证通过后可预览，确认才写入本机。"}
              </small>
              {exporting ? (
                <select
                  aria-label="备份范围"
                  value={selected}
                  onChange={(e) => select(e.target.value)}
                >
                  <option value="">全部书籍 · {books.length} 本</option>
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
      {message && (
        <small role="status" data-testid="library-feedback">
          {message}
        </small>
      )}
    </div>
  );
}
