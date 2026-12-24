import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { getRandomBytes } from "expo-crypto";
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
export function LibraryTransfer({ shelf }: { shelf: PersonalShelf }) {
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
  function reset(next?: typeof mode) {
    choose(next);
    enter("");
    confirm("");
    show(undefined);
    say("");
    select("");
    expand(false);
  }
  async function submit() {
    if (blocked) return;
    say("");
    work(true);
    try {
      if (preview) {
        const copies = await shelf.restore(preview, getRandomBytes);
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
        if (!(await Sharing.isAvailableAsync())) throw new EpubError("这台设备无法分享文件。");
        const data = await shelf.backup(password, getRandomBytes, selected);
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
      <Text style={{ color: "#125e53", fontWeight: "600", opacity: disabled ? 0.45 : 1 }}>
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
      style={{ padding: 10, color: "#203732", backgroundColor: "#edf3ef", borderRadius: 10 }}
      value={value}
      onChangeText={onChangeText}
    />
  );
  return (
    <View>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        {action("library-transfer", mode ? "收起" : "加密备份与换机", () =>
          reset(mode ? undefined : books.length ? "export" : "import"),
        )}
        {mode &&
          books.length > 0 &&
          action("library-switch", exporting ? "从备份恢复" : "创建新备份", () =>
            reset(exporting ? "import" : "export"),
          )}
      </View>
      {mode && (
        <View style={{ backgroundColor: "#fffdf8", borderRadius: 12, padding: 12, gap: 6 }}>
          {preview ? (
            <>
              <Text style={{ fontWeight: "600" }}>
                确认恢复 {preview.books.length} 本书 · {preview.marks} 处划线批注
              </Text>
              <Text>
                {preview.books
                  .slice(0, 4)
                  .map((b) => b.title)
                  .join("、")}
                {preview.books.length > 4 ? "…" : ""}
              </Text>
              <Text>同一本书将另存为副本，已有内容不变。</Text>
              {action("library-restore", "确认恢复", submit, blocked)}
            </>
          ) : (
            <>
              <Text style={{ color: "#536b64" }}>
                {exporting
                  ? "包含重排正文、进度、经文关联和划线批注。请另存原始 EPUB。忘记密码将无法恢复。"
                  : "输入旧设备的备份密码，选择 .galilee 文件。预览并确认后才保存到本机。"}
              </Text>
              {exporting &&
                action(
                  "library-range",
                  "备份范围 · " +
                    (books.find((b) => b.id === selected)?.title ?? "全部书籍") +
                    " ▾",
                  () => expand(!selecting),
                )}
              {selecting &&
                [{ id: "", title: "全部书籍" }, ...books].map((b) =>
                  action("library-book-" + b.id, b.title, () => {
                    select(b.id);
                    expand(false);
                  }),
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
      {!!message && (
        <Text accessibilityLiveRegion="polite" testID="library-feedback">
          {message}
        </Text>
      )}
    </View>
  );
}
