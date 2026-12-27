import { Clips } from "./StudyClips";
import { clipSummary } from "@logoshome/bible";
import {
  type StudyEntry,
  type EpubBook,
  studyLabel,
  studyKind,
  filterStudy,
} from "@logoshome/bible";
import { collectNotes } from "./study-vault";
import { useContext, useState, useEffect } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { getRandomBytes, randomUUID } from "expo-crypto";
import { getDocumentAsync } from "expo-document-picker";
import * as Sharing from "expo-sharing";
import { BACKUP_LIMIT, EpubError, type LibraryPreview, type PersonalShelf } from "@logoshome/bible";
declare const require: (
  id: "expo-file-system/next",
) => typeof import("expo-file-system/build/next");

async function pickBackup() {
  const result = await getDocumentAsync({
    type: "*/*",
    multiple: false,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return;
  const { File, Paths } = require("expo-file-system/next");
  const file = new File(result.assets[0]!.uri);
  try {
    if (!file.size || file.size > BACKUP_LIMIT)
      throw new EpubError("请选择 96 MB 以内的 .galilee 备份。");
    return new Uint8Array(await file.bytes());
  } finally {
    if (file.uri.startsWith(Paths.cache.uri.replace(/\/$/, "") + "/DocumentPicker/")) {
      try {
        file.delete();
      } catch {
        /* Temporary copy will expire from cache. */
      }
    }
  }
}
export async function shareOriginal(book: EpubBook, shelf: PersonalShelf) {
  if (!book.source || !(await Sharing.isAvailableAsync())) throw new Error();
  const data = await shelf.original(book);
  const { File, Paths } = require("expo-file-system/next");
  const file = new File(Paths.cache, "Galilee-" + Date.now() + ".epub");
  file.create();
  file.write(data);
  await Sharing.shareAsync(file.uri, {
    mimeType: "application/epub+zip",
    UTI: "org.idpf.epub-container",
    dialogTitle: "保存 EPUB 原件",
  });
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
  const [stored, setStored] = useState<StudyEntry[]>([]);
  const [ready, setReady] = useState(!vault);
  const [notice, tell] = useState("");
  const [expanded, open] = useState(false);
  const [term, search] = useState("");
  const [here, limit] = useState(false);
  const [count, more] = useState(5);
  const [confirmId, ask] = useState("");
  const [editing, edit] = useState<StudyEntry>();
  const [text, write] = useState("");
  const matches = filterStudy(stored, term, here ? shelf.snapshot().ref : undefined);
  async function reload() {
    if (!vault) return;
    try {
      setStored(await vault.list());
      setReady(true);
    } catch {
      tell("本机笔记未能解密，请保留原设备。仍可单独备份书籍。");
      setReady(false);
    }
  }
  useEffect(() => {
    void reload();
  }, [vault]);
  async function collect() {
    if (!vault) return;
    work(true);
    tell("");
    try {
      const { count, unavailable } = await collectNotes(vault);
      await reload();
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
  async function saveCopy() {
    if (!editing || !vault || !text.trim()) return;
    work(true);
    try {
      const revision = randomUUID();
      const r = editing.ref;
      const journalId =
        editing.journalId ||
        (r &&
          ["verse", editing.translationId, r.book, r.chapter, r.verse, r.end ?? r.verse].join("."));
      await vault.remember([
        {
          ...editing,
          id: "draft." + revision,
          revision,
          journalId,
          text,
          updatedAt: Date.now(),
        },
      ]);
      edit(undefined);
      write("");
      await reload();
      say("已另存为本机加密草稿。");
    } catch {
      say("未保存，请检查本机空间后重试。");
    } finally {
      work(false);
    }
  }
  async function remove(entry: StudyEntry) {
    if (confirmId !== entry.id) {
      ask(entry.id);
      return;
    }
    try {
      await vault?.forget(entry.id);
      ask("");
      await reload();
      say("已移除本机副本。");
    } catch {
      say("未能移除，请重试。");
    }
  }
  const { books, busy, markError, saving } = shelf.snapshot();
  const [mode, choose] = useState<"export" | "import">();
  const [password, enter] = useState("");
  const [confirmation, confirm] = useState("");
  const [selected, select] = useState("");
  const [selecting, expand] = useState(false);
  const [preview, show] = useState<LibraryPreview>();
  const [message, say] = useState("");
  const [working, work] = useState(false);
  const blocked = !!busy || working || !!markError || saving;
  const exporting = mode === "export";
  const include = !!vault && (!selected || selected === "notes");
  const canExport = !!vault || books.length > 0 || clipCount > 0;
  const includeClips = !selected || selected === "clips";
  const clips = includeClips ? tray?.vault : undefined;
  const choices = [
    { id: "", title: vault ? "全部书籍、手记与摘录" : "全部书籍与摘录" },
    ...(clipCount ? [{ id: "clips", title: "仅摘录 · " + clipCount + " 条" }] : []),
    ...(books.length && (vault || clipCount || tray?.retry)
      ? [{ id: "books", title: "仅书籍与批注" }]
      : []),
    ...(vault ? [{ id: "notes", title: "仅手记" }] : []),
    ...books,
  ];
  function reset(next?: typeof mode) {
    choose(next);
    enter("");
    confirm("");
    show(undefined);
    say("");
    select("");
    expand(false);
  }
  useEffect(() => {
    if (!tray?.backupRequested || working) return;
    tray.request(undefined);
    if (preview) return;
    reset("export");
    select("clips");
  }, [tray?.backupRequested, working]);
  async function submit() {
    if (blocked) return;
    say("");
    work(true);
    try {
      if (preview) {
        const copies = await shelf.restore(preview, getRandomBytes, tray?.vault);
        await reload();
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
        if (!(await Sharing.isAvailableAsync())) throw new EpubError("这台设备无法分享文件。");
        if (include && !ready) throw new EpubError("手记还未就绪，稍后重试或选择仅书籍。");
        const data = await shelf.backup(
          password,
          getRandomBytes,
          selected === "books" ? "" : selected,
          include ? await vault!.list() : [],
          clips,
        );
        const { File, Paths } = require("expo-file-system/next");
        const file = new File(Paths.cache, "Galilee-" + Date.now() + ".galilee");
        file.create();
        file.write(data);
        await Sharing.shareAsync(file.uri, {
          mimeType: "application/octet-stream",
          UTI: "public.data",
          dialogTitle: "保存书库备份",
        });
        reset();
        say("请检查目标位置是否收到 .galilee 文件，并分开保管密码。");
      } else {
        const bytes = await pickBackup();
        if (!bytes) return;
        show(await shelf.inspect(bytes, password));
      }
      enter("");
      confirm("");
    } catch (e) {
      say(e instanceof EpubError ? e.message : "操作未完成，请检查文件权限和剩余空间。");
    } finally {
      work(false);
    }
  }
  const action = (id: string, text: string, onPress: () => void, disabled = !!busy || working) => (
    <Pressable
      key={id}
      accessibilityRole="button"
      testID={id}
      disabled={disabled}
      onPress={onPress}
      style={{ minHeight: 44, justifyContent: "center", flexShrink: 1 }}
    >
      <Text
        style={{
          color: "#125e53",
          fontWeight: "600",
          opacity: disabled ? 0.45 : 1,
        }}
      >
        {text}
      </Text>
    </Pressable>
  );
  const input = (
    id: string,
    label: string,
    value: string,
    onChangeText: (text: string) => void,
  ) => (
    <TextInput
      secureTextEntry
      autoCapitalize="none"
      autoCorrect={false}
      editable={!working}
      testID={id}
      accessibilityLabel={label}
      placeholder={label}
      placeholderTextColor="#536b64"
      style={{
        padding: 10,
        color: "#203732",
        backgroundColor: "#edf3ef",
        borderRadius: 10,
      }}
      value={value}
      onChangeText={onChangeText}
    />
  );
  return (
    <View>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        {action("library-transfer", mode ? "收起" : "加密备份与换机", () =>
          reset(mode ? undefined : canExport ? "export" : "import"),
        )}
        {mode &&
          canExport &&
          action("library-switch", exporting ? "从备份恢复" : "创建新备份", () =>
            reset(exporting ? "import" : "export"),
          )}
      </View>
      {mode && (
        <View
          style={{
            backgroundColor: "#fffdf8",
            borderRadius: 12,
            padding: 12,
            gap: 6,
          }}
        >
          {preview ? (
            <>
              <Text style={{ fontWeight: "600" }}>确认恢复到这台设备</Text>
              {preview.books.length > 0 && (
                <Text>
                  {preview.books.length} 本书 · {preview.marks} 处划线批注 ·{" "}
                  {preview.books
                    .slice(0, 4)
                    .map((b) => b.title)
                    .join("、")}
                  {preview.books.length > 4 ? "…" : ""}
                </Text>
              )}
              <Text testID="library-inventory">
                {preview.clips && !preview.books.length && !preview.notes
                  ? "仅恢复摘录，在这台设备上重新加密。"
                  : "含 " +
                    preview.sources +
                    " 份 EPUB 原件 · " +
                    (preview.notes?.entries.length ?? 0) +
                    " 篇手记"}
              </Text>
              {preview.clips && (
                <Text testID="library-clips" style={{ color: "#115e53", lineHeight: 22 }}>
                  {clipSummary(tray?.rows ?? [], preview.clips)}
                </Text>
              )}
              {!!preview.notes && <Text>手记将在本机重新加密，相同版本只保留一份。</Text>}
              {preview.books.length > 0 && <Text>同一本书将另存为副本，已有内容不变。</Text>}
              {action("library-restore", "确认恢复", submit, blocked)}
            </>
          ) : (
            <>
              <Text style={{ color: "#536b64" }}>
                {exporting
                  ? "文件由密码加密。遗失密码无法恢复。"
                  : "输入旧设备的备份密码，选择 .galilee 文件。预览并确认后才保存到本机。"}
              </Text>
              {exporting &&
                action(
                  "library-range",
                  "备份范围 · " +
                    (choices.find((b) => b.id === selected)?.title ?? "全部书籍") +
                    " ▾",
                  () => expand(!selecting),
                )}
              {selecting &&
                choices.map((b) =>
                  action("library-book-" + b.id, b.title, () => {
                    select(b.id);
                    expand(false);
                  }),
                )}
              {exporting &&
                selected !== "clips" &&
                selected !== "notes" &&
                books.some((b) => !b.source) && (
                  <Text>旧书可重新导入同一 EPUB 补齐原件，保留批注和进度。</Text>
                )}
              {exporting && includeClips && !!clipCount && (
                <Text style={{ color: "#115e53" }}>
                  含 {clipCount} 条摘录及出处 · {vault ? "仅原账号" : "仅访客身份"}可恢复
                </Text>
              )}
              {include && exporting && (
                <>
                  <Text>
                    本机手记 {stored.length}{" "}
                    篇，含经文笔记及灵修。仅限原账号恢复。首次换机请先读取旧笔记。
                  </Text>
                  {action("study-pull", "读取账号内已保存的笔记", collect)}
                </>
              )}
              {input(
                "library-password",
                exporting ? "新密码，至少 12 个字符" : "原备份密码",
                password,
                enter,
              )}
              {exporting && input("library-confirm", "再次输入密码", confirmation, confirm)}
              {action(
                "library-run",
                exporting ? "加密并分享备份" : "选择备份并预览",
                submit,
                blocked || !password,
              )}
            </>
          )}
        </View>
      )}
      {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
      {stored.length > 0 &&
        action("study-notes", "研经手记 · " + stored.length + (expanded ? "  ▴" : "  ▾"), () =>
          open(!expanded),
        )}
      {expanded && (
        <View style={{ gap: 6 }}>
          <TextInput
            accessibilityLabel="检索手记"
            testID="study-filter"
            value={term}
            onChangeText={(v) => {
              search(v);
              more(5);
            }}
            style={{
              padding: 10,
              color: "#203732",
              backgroundColor: "#fffdf8",
              borderRadius: 10,
            }}
            placeholderTextColor="#536b64"
            placeholder="搜索经文、灵修或正文"
          />
          {action("study-here", here ? "✓ 本节 · 显示全部" : "仅本节", () => limit(!here))}
          {editing && (
            <>
              <Text>续写手记 · {studyLabel(editing)}</Text>
              <TextInput
                multiline
                testID="study-editor"
                accessibilityLabel="续写手记"
                style={{
                  minHeight: 90,
                  color: "#203732",
                  backgroundColor: "#fffdf8",
                  borderRadius: 10,
                  padding: 10,
                }}
                value={text}
                onChangeText={write}
              />
              {action("study-copy", "另存本机草稿", saveCopy, working || !text.trim())}
              {action("study-cancel", "取消", () => edit(undefined))}
            </>
          )}
          {!matches.length && <Text>没有匹配的手记</Text>}
          {matches.slice(0, count).map((n) => (
            <View
              key={n.id}
              style={{
                backgroundColor: "#fffdf8",
                borderRadius: 12,
                padding: 10,
                gap: 6,
              }}
            >
              <Text style={{ color: "#125e53", fontWeight: "600" }}>
                {studyKind(n)}
                {n.revision ? " · 草稿" : ""} ·{" "}
                {n.journalId?.startsWith("daily.")
                  ? n.journalId.slice(6)
                  : n.updatedAt
                    ? new Date(n.updatedAt).toLocaleDateString()
                    : ""}
              </Text>
              {!!n.title && <Text>{n.title}</Text>}
              <Text selectable style={{ color: "#203732", lineHeight: 23 }}>
                {n.text}
              </Text>
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                {n.ref &&
                  action("jump-" + n.id, studyLabel(n) + " ↗", () =>
                    jump(n.ref!.book, n.ref!.chapter, n.ref!.verse),
                  )}
                {action(
                  "edit-" + n.id,
                  "续写",
                  () => {
                    edit(n);
                    write(n.text);
                  },
                  !!editing || working,
                )}
                {action("remove-" + n.id, confirmId === n.id ? "确认移除副本" : "移除副本", () =>
                  remove(n),
                )}
                {confirmId === n.id && action("cancel-" + n.id, "取消", () => ask(""))}
              </View>
            </View>
          ))}
          {count < matches.length && action("study-more", "更多手记", () => more(count + 5))}
        </View>
      )}
      {!!message && (
        <Text accessibilityLiveRegion="polite" testID="library-feedback">
          {message}
        </Text>
      )}
    </View>
  );
}
