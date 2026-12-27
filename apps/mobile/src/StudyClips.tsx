import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  useRef,
  useState,
} from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  TextInput,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { randomUUID } from "expo-crypto";
import {
  appendClips,
  clipIndex,
  clipLimit,
  filterClips,
  clipStatus,
  type EpubRef,
  type StudyClip,
  type StudyVault,
} from "@logoshome/bible";

import { clipVault } from "./study-vault";
import { getToken, getApiBase } from "./api";

export function useStudyClips(enabled = true) {
  const token = getToken(),
    server = getApiBase();
  const vault = useMemo(() => clipVault(), [token, server]);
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
    <Pressable
      testID={"clip-" + id}
      accessibilityRole="button"
      accessibilityLabel={(active ? "移出摘录 " : "摘录 ") + item.source}
      accessibilityState={{ selected: active, disabled: full || tray.blocked }}
      disabled={full || tray.blocked}
      style={[s.action, active && s.primary]}
      onPress={() => tray.vault.change(item, active ? "remove" : "add")}
    >
      <Text style={active ? s.white : s.accent}>
        {active ? "✓ 已摘" : full ? "摘录已满" : "＋ 摘录"}
      </Text>
    </Pressable>
  );
}

export type ClipDraft = { translationId: string; text: string; edit: (text: string) => void };
export function ClipPanel({
  label,
  at,
  draft,
  vault,
  close,
  library,
}: {
  label: string;
  at: EpubRef;
  draft: ClipDraft;
  vault?: StudyVault;
  close: () => void;
  library: () => void;
}) {
  const tray = useContext(Clips)!;
  const { rows } = tray;
  const [query, search] = useState("");
  const matches = filterClips(rows, query);
  const [status, tell] = useState("");
  const [busy, work] = useState(false);
  const [expanded, expand] = useState(false);
  const writing = useRef(false);
  const text = appendClips("", matches);
  const next = appendClips(draft.text, matches);
  async function copy() {
    try {
      if (!(await Clipboard.setStringAsync(text))) throw new Error();
      tell("已复制摘录与出处");
    } catch {
      tell("请展开全文，长按复制。");
    }
  }
  async function save() {
    if (!vault || writing.current || next === draft.text) return;
    writing.current = true;
    work(true);
    try {
      const revision = randomUUID();
      const { translationId } = draft;
      await vault.remember([
        {
          id: "draft." + revision,
          revision,
          updatedAt: Date.now(),
          translationId,
          ref: at,
          journalId: [
            "verse",
            translationId,
            at.book,
            at.chapter,
            at.verse,
            at.end ?? at.verse,
          ].join("."),
          text: next,
        },
      ]);
      draft.edit(next);
      tell("已加密存入书房，回到经文笔记可继续写。");
    } catch {
      tell("未保存，请检查账号与本机空间后重试。");
    } finally {
      work(false);
      writing.current = false;
    }
  }
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={s.pane}
      accessibilityViewIsModal
      onAccessibilityEscape={close}
    >
      <View style={s.bar}>
        <Text style={s.title}>
          研经摘录　{rows.length} / {clipLimit}
        </Text>
        <Pressable testID="clips-close" style={s.action} accessibilityRole="button" onPress={close}>
          <Text style={s.accent}>继续研读</Text>
        </Pressable>
      </View>
      <TextInput
        style={s.find}
        testID="clips-search"
        accessibilityLabel="搜索摘录"
        placeholder="搜索经文、词义或出处"
        placeholderTextColor="#526b62"
        value={query}
        onChangeText={(value) => {
          search(value);
          tell("");
        }}
        clearButtonMode="while-editing"
      />
      <View style={s.bar}>
        <Text style={[s.meta, s.fill]} testID="clips-status">
          {clipStatus[tray.status]}
          {matches !== rows && " · 匹配 " + matches.length + " 条"}
        </Text>
        {!tray.retry && (
          <Pressable
            accessibilityRole="button"
            style={s.action}
            testID="clips-backup"
            disabled={busy || tray.blocked}
            onPress={() => {
              tray.request(tray.vault);
              close();
              library();
            }}
          >
            <Text style={s.accent}>备份全部摘录 ›</Text>
          </Pressable>
        )}
        {tray.retry && (
          <Pressable
            style={s.action}
            accessibilityRole="button"
            testID="clips-retry"
            onPress={() => tray.vault.refresh()}
          >
            <Text style={s.accent}>重试</Text>
          </Pressable>
        )}
      </View>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: 24 }}
      >
        {!matches.length && <Text style={s.meta}>没有匹配的摘录，请换一个词。</Text>}
        {matches.map((row, i) => (
          <View key={row.source + "\n" + row.text} style={s.card}>
            <Text style={s.accent}>{row.source}</Text>
            <Text style={s.body} selectable>
              {row.text}
            </Text>
            <View style={s.actions}>
              {row !== rows[0] && (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  style={s.action}
                  testID={"clips-first-" + i}
                  onPress={() => {
                    tray.vault.change(row, "first");
                    tell("已移至首条");
                  }}
                >
                  <Text style={s.accent}>置顶</Text>
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                style={s.action}
                testID={"clips-remove-" + i}
                onPress={() => {
                  if (rows.length === 1) close();
                  tray.vault.change(row, "remove");
                  tell("已移出");
                }}
              >
                <Text style={s.accent}>移出</Text>
              </Pressable>
            </View>
          </View>
        ))}
        <Pressable
          accessibilityRole="button"
          style={s.action}
          accessibilityState={{ expanded }}
          onPress={() => expand(!expanded)}
        >
          <Text style={s.accent}>{expanded ? "收起" : "查看全文与来源"}</Text>
        </Pressable>
        {expanded && (
          <Text style={s.body} selectable>
            {text}
          </Text>
        )}
      </ScrollView>
      <Text accessibilityLiveRegion="polite" style={s.meta}>
        {status || (vault ? "写入 " + label + " 的草稿，保留原文" : "含经文位置与资料出处")}
      </Text>
      <View style={s.bar}>
        <Pressable
          accessibilityRole="button"
          testID="clips-copy"
          disabled={!matches.length}
          style={[s.action, s.fill]}
          onPress={copy}
        >
          <Text style={s.accent}>{matches === rows ? "复制全文" : "复制结果"}</Text>
        </Pressable>
        {vault && (
          <Pressable
            accessibilityRole="button"
            testID="clips-write"
            style={[s.action, s.fill, s.primary]}
            disabled={busy || next === draft.text}
            onPress={save}
          >
            <Text style={s.white}>
              {busy ? "保存中…" : next === draft.text ? "已在草稿中" : "存为加密草稿"}
            </Text>
          </Pressable>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}
const s = StyleSheet.create({
  find: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: "#123c35",
    backgroundColor: "#e9f1ee",
    fontSize: 16,
    marginBottom: 6,
  },
  pane: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#fffdf8",
    paddingHorizontal: 18,
    paddingBottom: 30,
  },
  title: { fontSize: 18, fontWeight: "700", color: "#153d35" },
  bar: {
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 10,
  },
  actions: { flexDirection: "row", gap: 8, justifyContent: "flex-end" },
  action: {
    alignSelf: "flex-start",
    backgroundColor: "#e0eee9",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 11,
    minHeight: 38,
    paddingHorizontal: 10,
  },
  fill: { flex: 1, minHeight: 44 },
  primary: { backgroundColor: "#12685e" },
  white: { fontWeight: "600", color: "#ffffff" },
  accent: { color: "#115e53", fontWeight: "600" },
  meta: { color: "#516b62", lineHeight: 22, fontSize: 14 },
  body: { fontSize: 17, lineHeight: 28, color: "#18322c", marginVertical: 7 },
  card: { marginVertical: 10, borderLeftWidth: 3, borderLeftColor: "#12685e", paddingLeft: 12 },
});
