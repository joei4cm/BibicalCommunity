import { useEffect, useState, useRef } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Clipboard from "expo-clipboard";
import { moveCitationUp, combineCitations, COMPARISON_LIMIT } from "@logoshome/bible";
import { t } from "@logoshome/shared";
import { useLocale } from "./locale";
import { comparisonKey } from "./study-owner";
import { bundledChapter } from "./bundled-bible";
import {
  comparisonQueue,
  restoreComparison,
  passageCard,
  type Comparison,
} from "./study-comparison";

const enqueue = comparisonQueue();
export function useComparison() {
  const { locale } = useLocale();
  const [visible, setVisible] = useState(false);
  const [refs, setRefs] = useState<string[]>([]);
  const current = useRef<string[]>([]);
  const storage = useRef("");
  const [ready, setReady] = useState(false);
  const [message, notify] = useState("");
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<"load" | "save">();
  const write = useRef(0);

  useEffect(() => {
    let live = true;
    setError(undefined);
    void enqueue(async () => {
      const key = await comparisonKey();
      const restored = restoreComparison(await AsyncStorage.getItem(key));
      if (!live) return;
      storage.current = key;
      current.current = restored;
      setRefs(restored);
      setReady(true);
    }).catch(() => {
      if (live) setError("load");
    });
    return () => {
      live = false;
    };
  }, [retry]);

  function persist(next: string[]) {
    const revision = ++write.current;
    const key = storage.current;
    current.current = next;
    setRefs(next);
    notify("");
    setError(undefined);
    void enqueue(() => AsyncStorage.setItem(key, JSON.stringify(next))).catch(() => {
      if (write.current === revision) setError("save");
    });
  }
  function show() {
    Keyboard.dismiss();
    notify("");
    setVisible(true);
  }
  function add(items: string[]) {
    if (!ready) return;
    const next = combineCitations(current.current, items);
    if (next) persist(next);
    else {
      show();
      notify(t(locale, "reader.compareFull"));
    }
  }
  function toggle(key: string) {
    if (!ready) return;
    if (current.current.includes(key)) persist(current.current.filter((ref) => ref !== key));
    else add([key]);
  }
  function move(key: string) {
    persist(moveCitationUp(current.current, key));
  }
  return {
    visible,
    show,
    close: () => setVisible(false),
    refs,
    ready,
    error,
    retry: () => (error === "save" ? persist(current.current) : setRetry((n) => n + 1)),
    message,
    notify,
    toggle,
    move,
    group: (items: string[]) => {
      show();
      add(items);
    },
  };
}
type Tray = ReturnType<typeof useComparison>;

export function CompareButton({ tray, items }: { tray: Tray; items?: string[] }) {
  const { locale } = useLocale();
  return (
    <Pressable
      style={[s.button, s.badge]}
      accessibilityRole="button"
      testID={items ? "compare-group" : "compare-open"}
      disabled={!!items && !tray.ready}
      onPress={() => (items ? tray.group(items) : tray.show())}
    >
      <Text style={s.label}>
        {t(locale, items ? "reader.compareGroup" : "reader.compareTray")}
        {!items && tray.refs.length ? " · " + tray.refs.length : ""}
        {!items && tray.error ? " !" : ""}
      </Text>
    </Pressable>
  );
}

export function Pin({ tray, item, label }: { tray: Tray; item: string; label: string }) {
  const { locale } = useLocale();
  const selected = tray.refs.includes(item);
  return (
    <Pressable
      testID={"pin-" + item}
      accessibilityRole="button"
      disabled={!tray.ready}
      accessibilityLabel={
        t(locale, selected ? "reader.compareRemove" : "reader.compareAdd") + " " + label
      }
      accessibilityState={{ selected, disabled: !tray.ready }}
      style={s.button}
      onPress={() => tray.toggle(item)}
    >
      <Text style={[s.round, selected && s.checked]}>{selected ? "✓" : "＋"}</Text>
    </Pressable>
  );
}

function Card({
  item,
  row,
  tray,
  jump,
  first,
}: {
  item: string;
  row: Comparison;
  tray: Tray;
  jump: () => void;
  first: boolean;
}) {
  const { locale } = useLocale();
  const [expanded, set] = useState(false);
  return (
    <View style={s.card}>
      <View style={s.line}>
        <Text style={[s.label, s.fill]}>{row.label}</Text>
        {!first && (
          <Pressable
            style={s.button}
            accessibilityRole="button"
            accessibilityLabel={t(locale, "reader.compareMove") + " " + row.label}
            testID={"up-" + item}
            onPress={() => tray.move(item)}
          >
            <Text style={s.symbol}>↑</Text>
          </Pressable>
        )}
        <Remove tray={tray} item={item} label={row.label} />
      </View>
      {expanded && row.before && <Text style={s.muted}>{row.before}</Text>}
      <Text selectable style={s.body}>
        {row.text}
      </Text>
      {expanded && row.after && <Text style={s.muted}>{row.after}</Text>}
      <View style={s.line}>
        <Pressable
          style={s.button}
          testID={"context-" + item}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => set(!expanded)}
        >
          <Text style={s.label}>
            {t(locale, expanded ? "reader.compareCollapse" : "reader.context")}{" "}
            {expanded ? "⌃" : "⌄"}
          </Text>
        </Pressable>
        <Pressable
          style={s.button}
          testID={"read-" + item}
          accessibilityRole="button"
          onPress={jump}
        >
          <Text style={s.label}>{t(locale, "reader.compareRead")} ›</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Remove({ tray, item, label }: { tray: Tray; item: string; label: string }) {
  const { locale } = useLocale();
  return (
    <Pressable
      style={s.button}
      accessibilityRole="button"
      accessibilityLabel={t(locale, "reader.compareRemove") + " " + label}
      testID={"remove-" + item}
      onPress={() => tray.toggle(item)}
    >
      <Text style={s.symbol}>×</Text>
    </Pressable>
  );
}

export function ComparisonPane({
  tray,
  current,
  onJump,
}: {
  tray: Tray;
  current: string;
  onJump: (book: string, chapter: number, verse: number) => void;
}) {
  const { locale } = useLocale();
  const lang = locale === "zh-CN" ? "zh" : locale;
  const [cards, setCards] = useState<Record<string, Comparison | null>>({});
  const [retry, setRetry] = useState(0);
  const refs = tray.refs;
  const key = [...new Set([...refs, current])].sort().join(",");
  useEffect(() => {
    let active = true;
    void Promise.all(
      key.split(",").map(async (item) => {
        const row = await passageCard(item, lang, bundledChapter).catch(() => null);
        return [item, row] as const;
      }),
    ).then((rows) => {
      if (active) setCards(Object.fromEntries(rows));
    });
    return () => {
      active = false;
    };
  }, [key, lang, retry]);
  const origin = cards[current];
  const complete = refs.length > 0 && refs.every((item) => cards[item]);
  async function copyAll() {
    if (!complete) return;
    const text =
      refs.map((k) => cards[k]!.label + "\n" + cards[k]!.text).join("\n\n") + "\n\n— CUVS · 加利利";
    try {
      const copied = await Clipboard.setStringAsync(text);
      tray.notify(t(locale, copied ? "reader.copied" : "reader.copyFailed"));
    } catch {
      tray.notify(t(locale, "reader.copyFailed"));
    }
  }
  return (
    <View
      style={s.pane}
      testID="compare-pane"
      accessibilityViewIsModal
      onAccessibilityEscape={tray.close}
    >
      <View style={s.line}>
        <Text style={s.heading}>
          {t(locale, "reader.compareTray")} · {refs.length}/{COMPARISON_LIMIT}
        </Text>
        <Pressable
          style={s.button}
          accessibilityRole="button"
          accessibilityLabel={t(locale, "reader.compareCollapse")}
          testID="compare-close"
          onPress={tray.close}
        >
          <Text style={s.symbol}>×</Text>
        </Pressable>
      </View>
      <View style={s.line}>
        <Text style={[s.muted, s.fill]}>{t(locale, "reader.compareLocal")}</Text>
        {origin && (
          <>
            <Text style={s.label}>{origin.label}</Text>
            <Pin item={origin.key} label={origin.label} tray={tray} />
          </>
        )}
      </View>
      {tray.error && (
        <Pressable
          accessibilityRole="button"
          style={s.button}
          testID="compare-retry"
          onPress={tray.retry}
        >
          <Text style={s.problem}>
            {t(
              locale,
              tray.error === "load" ? "reader.studyLoadError" : "reader.compareStoreError",
            )}{" "}
            · {t(locale, "reader.retry")}
          </Text>
        </Pressable>
      )}
      {tray.message !== "" && (
        <Text accessibilityLiveRegion="polite" style={s.label}>
          {tray.message}
        </Text>
      )}
      {Object.values(cards).includes(null) && (
        <Pressable style={s.button} onPress={() => setRetry((n) => n + 1)}>
          <Text style={s.problem}>
            {t(locale, "reader.studyLoadError")} · {t(locale, "reader.retry")}
          </Text>
        </Pressable>
      )}
      <ScrollView style={s.fill} showsVerticalScrollIndicator={false}>
        {!tray.ready && !tray.error && <ActivityIndicator />}
        {tray.ready && !refs.length && (
          <Text style={s.body}>{t(locale, "reader.compareEmpty")}</Text>
        )}
        {refs.map((item, i) => {
          const row = cards[item];
          if (row === undefined) return <ActivityIndicator key={item} />;
          if (!row)
            return (
              <View key={item} style={s.line}>
                <Text style={s.muted}>{item}</Text>
                <Remove item={item} tray={tray} label={item} />
              </View>
            );
          return (
            <Card
              item={item}
              row={row}
              first={i === 0}
              key={item}
              tray={tray}
              jump={() => onJump(row.book, row.chapter, row.start)}
            />
          );
        })}
      </ScrollView>
      <Pressable
        testID="compare-copy"
        style={[s.button, s.copy, !complete && { opacity: 0.45 }]}
        accessibilityRole="button"
        disabled={!complete}
        onPress={copyAll}
      >
        <Text style={[s.label, { color: "#fff" }]}>{t(locale, "reader.compareCopy")}</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  pane: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#fffdf8",
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 32,
  },
  fill: { flex: 1 },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 4 },
  card: {
    backgroundColor: "#edf3ee",
    borderRadius: 16,
    paddingHorizontal: 14,
    marginVertical: 6,
    paddingVertical: 3,
  },
  button: { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center" },
  heading: { fontSize: 21, fontWeight: "700", color: "#173b36" },
  label: { fontWeight: "600", fontSize: 15, color: "#12685e", lineHeight: 23 },
  symbol: { fontSize: 22, color: "#355f5a" },
  muted: { fontSize: 14, lineHeight: 24, color: "#536b64", marginVertical: 3 },
  body: { fontSize: 18, lineHeight: 31, color: "#18322c", marginVertical: 3 },
  round: {
    width: 32,
    height: 32,
    lineHeight: 32,
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: "#e5efea",
    textAlign: "center",
    color: "#12685e",
    fontSize: 19,
  },
  checked: { backgroundColor: "#12685e", color: "#fff" },
  badge: {
    paddingHorizontal: 10,
    borderRadius: 24,
    backgroundColor: "#d6eae2",
    marginHorizontal: 2,
  },
  copy: { marginTop: 10, borderRadius: 12, backgroundColor: "#12685e" },
  problem: { color: "#9b3421", fontSize: 14, lineHeight: 22 },
});
