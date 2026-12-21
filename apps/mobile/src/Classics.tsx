import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  classicBooks,
  classicDay,
  classicWeek,
  classicCredit,
  classicKeys,
  classicLabel,
  classicLicense,
  classicSeries,
  type Classic,
} from "@logoshome/bible";
import { bundledChapter } from "./bundled-bible";
import { passageCard, type Comparison } from "./study-comparison";
import { CompareButton, type useComparison } from "./StudyComparison";

type Choose = (item: Classic) => void;
type Jump = (book: string, chapter: number, verse: number) => void;

export function ClassicGrid({ open }: { open: Choose }) {
  const [expanded, toggle] = useState(false);
  return (
    <View style={s.section}>
      <Text style={s.label}>教会经典</Text>
      <Text style={s.muted}>可搜「海德堡 21」「小要理 1」</Text>
      <View style={s.grid}>
        {classicKeys.map((k) => (
          <Pressable
            accessibilityRole="button"
            key={k}
            testID={"classic-book-" + k}
            style={s.tile}
            onPress={() => open(classicBooks[k][0]!)}
          >
            <Text style={s.label}>{classicSeries[k].name}</Text>
            <Text style={s.muted}>{classicSeries[k].description} ›</Text>
          </Pressable>
        ))}
      </View>
      <Pressable
        accessibilityRole="button"
        testID="classic-week"
        accessibilityState={{ expanded }}
        style={s.button}
        onPress={() => toggle(!expanded)}
      >
        <Text style={s.label}>七日共读 · 每天三篇选读 {expanded ? "⌃" : "⌄"}</Text>
      </Pressable>
      {expanded &&
        classicWeek.map((day, i) => (
          <Pressable
            key={day.label}
            accessibilityRole="button"
            style={s.section}
            testID={"classic-day-" + (i + 1)}
            onPress={() => open(day.readings[0]!)}
          >
            <Text style={s.label}>{day.label} ›</Text>
            <Text style={s.muted}>{day.prompt}</Text>
          </Pressable>
        ))}
    </View>
  );
}

function Scripture({ citation, index, jump }: { citation: string; index: number; jump: Jump }) {
  const [card, setCard] = useState<Comparison | null>();
  useEffect(() => {
    let live = true;
    void passageCard(citation, "zh", bundledChapter)
      .then((value) => {
        if (live) setCard(value);
      })
      .catch(() => {
        if (live) setCard(null);
      });
    return () => {
      live = false;
    };
  }, [citation]);
  if (!card)
    return (
      <Text style={s.muted}>
        {citation} {card === null ? "暂时无法读取经文" : "…"}
      </Text>
    );
  return (
    <Pressable
      accessibilityRole="button"
      style={s.section}
      testID={"classic-ref-" + index}
      onPress={() => jump(card.book, card.chapter, card.start)}
    >
      <Text style={s.label}>{card.label} ›</Text>
      <Text style={s.body}>{card.text}</Text>
    </Pressable>
  );
}

export function ClassicReader({
  item,
  choose,
  close,
  jump,
  tray,
}: {
  item: Classic;
  choose: Choose;
  close: () => void;
  jump: Jump;
  tray: ReturnType<typeof useComparison>;
}) {
  const { series, number, title, body, section, guide, refs } = item;
  const book = classicBooks[series];
  const day = classicDay(item);
  const [directory, show] = useState(false);
  const [credits, expand] = useState(false);
  return (
    <View
      style={s.pane}
      testID={"classic-" + item.id}
      accessibilityElementsHidden={tray.visible}
      importantForAccessibility={tray.visible ? "no-hide-descendants" : "auto"}
    >
      <View style={s.bar}>
        <Pressable
          accessibilityRole="button"
          testID="classic-back"
          style={s.button}
          onPress={close}
        >
          <Text style={s.label}>‹ 返回</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: directory }}
          testID="classic-index"
          style={s.button}
          onPress={() => show(!directory)}
        >
          <Text style={s.label}>
            {directory ? "收起" : "目录"} · {number}/{book.length}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="上一篇"
          disabled={number === 1}
          testID="classic-prev"
          style={s.button}
          onPress={() => choose(book[number - 2]!)}
        >
          <Text style={number === 1 ? s.disabled : s.label}>上一页</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="下一篇"
          disabled={number === book.length}
          testID="classic-next"
          style={s.button}
          onPress={() => choose(book[number]!)}
        >
          <Text style={number === book.length ? s.disabled : s.label}>下一页</Text>
        </Pressable>
      </View>
      {directory ? (
        <ScrollView key="directory" contentContainerStyle={s.scroll}>
          <Text style={s.title}>{classicSeries[series].name}</Text>
          {book.map((row) => (
            <Pressable
              key={row.id}
              accessibilityRole="button"
              accessibilityState={{ selected: row.id === item.id }}
              testID={"classic-pick-" + row.number}
              style={[s.section, row.id === item.id && s.callout]}
              onPress={() => {
                show(false);
                choose(row);
              }}
            >
              <Text style={s.muted}>{row.section}</Text>
              <Text style={s.label}>
                {row.number}　{row.title}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : (
        <ScrollView key="article" contentContainerStyle={s.scroll}>
          <Text style={s.label}>{classicLabel(item)}</Text>
          <Text style={s.muted}>{section}</Text>
          <Text style={s.title}>{title}</Text>
          <Text style={s.muted}>
            {classicSeries[series].tradition} ·{" "}
            {guide ? (series === "father" ? "中文节译" : "中文研读版") : "中文摘要"}
          </Text>
          <Text selectable style={s.body}>
            {body}
          </Text>
          {guide && (
            <View style={s.callout}>
              <Text style={s.label}>一起思考</Text>
              <Text selectable style={s.body}>
                {guide}
              </Text>
            </View>
          )}
          <View style={s.bar}>
            <Text style={s.label}>对照经文</Text>
            {refs.length > 1 && <CompareButton tray={tray} items={refs} />}
          </View>
          {refs.map((citation, index) => (
            <Scripture key={citation} citation={citation} index={index} jump={jump} />
          ))}
          {day && (
            <View style={s.callout}>
              <Text style={s.label}>七日共读 · {day.label}</Text>
              <Text style={s.body}>{day.prompt}</Text>
              {day.readings
                .filter((row) => row.id !== item.id)
                .map((row) => (
                  <Pressable
                    key={row.id}
                    style={s.section}
                    accessibilityRole="button"
                    testID={"classic-related-" + row.id}
                    onPress={() => choose(row)}
                  >
                    <Text style={s.muted}>{classicLabel(row)}</Text>
                    <Text style={s.label}>{row.title} ›</Text>
                  </Pressable>
                ))}
            </View>
          )}
          <Pressable
            style={s.button}
            accessibilityRole="button"
            accessibilityState={{ expanded: credits }}
            onPress={() => expand(!credits)}
          >
            <Text style={s.label}>版本与来源 · CC BY-SA 4.0 {credits ? "⌃" : "⌄"}</Text>
          </Pressable>
          {credits && (
            <Text selectable style={s.muted}>
              {[classicCredit(series), item.url, classicLicense].join("\n")}
            </Text>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  pane: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#fffdf8",
    paddingHorizontal: 18,
    paddingTop: 12,
  },
  scroll: { paddingTop: 14, paddingBottom: 60 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  tile: {
    width: "48%",
    padding: 10,
    borderRadius: 12,
    backgroundColor: "#edf3ee",
    justifyContent: "space-between",
  },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
  },
  button: { minWidth: 44, minHeight: 44, justifyContent: "center", alignItems: "center" },
  label: { fontSize: 16, lineHeight: 24, color: "#12685e", fontWeight: "600" },
  muted: { fontSize: 14, lineHeight: 23, color: "#536b64" },
  disabled: { color: "#aaa" },
  title: { fontWeight: "700", fontSize: 24, lineHeight: 33, color: "#173b36", marginVertical: 12 },
  body: { fontSize: 18, lineHeight: 31, color: "#18322c", marginVertical: 8 },
  section: {
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: "#d9dfdb",
  },
  callout: { backgroundColor: "#edf3ee", borderRadius: 12, padding: 12, marginVertical: 10 },
});
