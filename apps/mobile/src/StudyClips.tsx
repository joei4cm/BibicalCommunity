import { createContext, useContext, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { randomUUID } from "expo-crypto";
import {
  appendClips,
  clipIndex,
  clipLimit,
  prependClip,
  toggleClip,
  type EpubRef,
  type StudyClip,
  type StudyVault,
} from "@logoshome/bible";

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
    <Pressable
      testID={"clip-" + id}
      accessibilityRole="button"
      accessibilityLabel={(active ? "移出摘录 " : "摘录 ") + item.source}
      accessibilityState={{ selected: active, disabled: full }}
      disabled={full}
      style={[s.action, active && s.primary]}
      onPress={() => tray.update((rows) => toggleClip(rows, item))}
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
}: {
  label: string;
  at: EpubRef;
  draft: ClipDraft;
  vault?: StudyVault;
  close: () => void;
}) {
  const { rows, update } = useContext(Clips)!;
  const [status, tell] = useState("");
  const [busy, work] = useState(false);
  const [expanded, expand] = useState(false);
  const writing = useRef(false);
  const text = appendClips("", rows);
  const next = appendClips(draft.text, rows);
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
    <View style={s.pane} accessibilityViewIsModal onAccessibilityEscape={close}>
      <View style={s.bar}>
        <Text style={s.title}>
          研经摘录　{rows.length} / {clipLimit}
        </Text>
        <Pressable testID="clips-close" style={s.action} accessibilityRole="button" onPress={close}>
          <Text style={s.accent}>继续研读</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <Text style={s.meta}>摘录暂存在阅读页，离开前请{vault ? "保存或" : ""}复制留存。</Text>
        {rows.map((row, i) => (
          <View key={row.source + "\n" + row.text} style={s.card}>
            <Text style={s.accent}>{row.source}</Text>
            <Text style={s.body} selectable>
              {row.text}
            </Text>
            <View style={s.actions}>
              {i > 0 && (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  style={s.action}
                  testID={"clips-first-" + i}
                  onPress={() => {
                    update((rows) => prependClip(rows, i));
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
                  update((rows) => toggleClip(rows, row));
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
          style={[s.action, s.fill]}
          onPress={copy}
        >
          <Text style={s.accent}>复制全文</Text>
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
    </View>
  );
}
const s = StyleSheet.create({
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
