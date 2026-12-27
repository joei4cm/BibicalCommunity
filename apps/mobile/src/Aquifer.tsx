import { ClipButton } from "./StudyClips";
import { articleClip, clipRange } from "@logoshome/bible";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  aquiferKinds,
  articleCredit,
  aquiferLicense,
  aquiferSource,
  aquiferNotes,
  aquiferPassage,
  type AquiferItem,
  type AquiferArticle,
  type aquiferReader,
} from "@logoshome/bible";

type Shelf = ReturnType<typeof aquiferReader>;
type Jump = (book: string, chapter: number, verse: number) => void;

function Button({
  title,
  action,
  id,
  expanded,
}: {
  title: string;
  action: () => void;
  id?: string;
  expanded?: boolean;
}) {
  return (
    <Pressable
      style={s.button}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      testID={id}
      onPress={action}
    >
      <Text style={s.label}>{title}</Text>
    </Pressable>
  );
}

function Credit({ kind }: { kind: AquiferItem["kind"] | "notes" }) {
  const [show, set] = useState(false);
  return (
    <View>
      <Button
        title={"来源与授权 · CC BY-SA 4.0 " + (show ? "⌃" : "⌄")}
        expanded={show}
        action={() => set(!show)}
      />
      {show && (
        <Text style={s.muted} selectable>
          {articleCredit(kind)}
          {"\n"}
          {aquiferSource(kind)}
          {"\n"}
          {aquiferLicense}
        </Text>
      )}
    </View>
  );
}

function Body({
  item,
  jump,
  kind,
  range,
}: {
  range?: string;
  kind: AquiferItem["kind"] | "notes";
  item: AquiferArticle;
  jump: Jump;
}) {
  const [limit, more] = useState(18);
  const rows = item.text.split("\n").filter((line, i) => i !== 0 || line !== "# " + item.title);
  return (
    <View testID={"aq-body-" + item.id}>
      {rows.slice(0, limit).map((line, i) =>
        line.startsWith("# ") ? (
          <Text key={i} style={s.heading}>
            {line.slice(2)}
          </Text>
        ) : (
          <Text key={i} selectable style={s.body}>
            {line}
          </Text>
        ),
      )}
      <ClipButton
        id={"article-" + item.id}
        item={articleClip(
          kind,
          range ? range + " · " + item.title : item.title,
          rows.slice(0, limit).join("\n"),
        )}
      />
      {rows.length > limit ? (
        <Button title="继续阅读 ↓" action={() => more((n) => n + 24)} />
      ) : (
        !!item.refs.length && (
          <View style={s.line}>
            <Text style={s.muted}>文中经文</Text>
            {item.refs.map((code) => {
              const p = aquiferPassage(code);
              return (
                <Button
                  key={code}
                  title={p.label}
                  id={"aq-ref-" + item.id + "-" + code}
                  action={() => jump(p.book, p.chapter, p.verse)}
                />
              );
            })}
          </View>
        )
      )}
    </View>
  );
}

export function OpenArticle({
  item,
  reader,
  jump,
  close,
}: {
  item: AquiferItem;
  reader: Shelf;
  jump: Jump;
  close: () => void;
}) {
  const [data, setData] = useState<AquiferArticle | null>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    setData(undefined);
    reader
      .article(item)
      .then((value) => {
        if (live) setData(value);
      })
      .catch(() => {
        if (live) setData(null);
      });
    return () => {
      live = false;
    };
  }, [reader, item, retry]);
  return (
    <View style={s.pane} accessibilityViewIsModal onAccessibilityEscape={close}>
      <View style={s.bar}>
        <Button id="aq-back" title="‹ 返回" action={close} />
        <Text style={s.muted}>{aquiferKinds[item.kind]} · Aquifer</Text>
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: 48 }}>
        <Text style={s.title} accessibilityRole="header">
          {item.title}
        </Text>
        {data === null ? (
          <Button title="正文读取失败，点此重试" action={() => setRetry((n) => n + 1)} />
        ) : data ? (
          <Body kind={item.kind} item={data} jump={jump} />
        ) : (
          <ActivityIndicator />
        )}
        <Credit kind={item.kind} />
      </ScrollView>
    </View>
  );
}

export function OpenNotes({
  reader,
  book,
  chapter,
  verse,
  end,
  jump,
  open,
}: {
  reader: Shelf;
  book: string;
  chapter: number;
  verse: number;
  end?: number;
  jump: Jump;
  open: (item: AquiferItem) => void;
}) {
  const [data, setData] = useState<Awaited<ReturnType<Shelf["book"]>> | null>();
  const [selected, setSelected] = useState<string>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    setData(undefined);
    reader
      .book(book)
      .then((value) => {
        if (live) setData(value);
      })
      .catch(() => {
        if (live) setData(null);
      });
    return () => {
      live = false;
    };
  }, [book, reader, retry]);
  if (data === null)
    return <Button title="研读注释读取失败，点此重试" action={() => setRetry((n) => n + 1)} />;
  if (!data) return <ActivityIndicator />;
  const notes = aquiferNotes(data.notes, chapter, verse, end);
  const intro = data.intro;
  return (
    <View style={s.card} testID="aq-notes">
      <View style={s.bar}>
        <Text style={s.muted}>研读注释 · Aquifer</Text>
        {intro && <Button id="aq-intro" title="本卷导论 ›" action={() => open(intro)} />}
      </View>
      {!notes.length && <Text style={s.muted}>本节暂无对应注释，可查看本卷导论。</Text>}
      {notes.map((item) => {
        const expanded = (selected ?? notes[0]?.id) === item.id;
        return (
          <View key={item.id}>
            <Button
              title={item.title + (expanded ? " ⌃" : " ⌄")}
              expanded={expanded}
              action={() => setSelected(expanded ? "" : item.id)}
            />
            {expanded && (
              <Body kind="notes" range={clipRange(book, item)} item={item} jump={jump} />
            )}
          </View>
        );
      })}
      <Credit kind="notes" />
    </View>
  );
}
const s = StyleSheet.create({
  pane: {
    ...StyleSheet.absoluteFillObject,
    paddingHorizontal: 20,
    paddingTop: 12,
    backgroundColor: "#fffdf8",
  },
  card: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    backgroundColor: "#edf3ee",
    borderRadius: 16,
    marginVertical: 8,
  },
  button: { minHeight: 44, justifyContent: "center" },
  bar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
  },
  line: { flexDirection: "row", flexWrap: "wrap", columnGap: 14, alignItems: "center" },
  title: { fontSize: 25, fontWeight: "700", color: "#173b36", marginVertical: 16 },
  label: { fontWeight: "600", fontSize: 16, color: "#12685e", lineHeight: 24 },
  heading: { fontSize: 20, fontWeight: "700", marginVertical: 10, color: "#173b36" },
  body: { fontSize: 18, color: "#18322c", lineHeight: 31, marginBottom: 12 },
  muted: { fontSize: 14, color: "#536b64", lineHeight: 23 },
});
