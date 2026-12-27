import { ClipButton } from "./StudyClips";
import { noteClip, senseClip } from "@logoshome/bible";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  aquiferPassage,
  aquiferLicense,
  lensSources,
  lensCredit,
  lensCount,
  lensTabs,
  lensLabels,
  lensSummary,
  lensBody,
  orderSenses,
  type LensTab,
  type LensPage,
  type WordArticle,
  type WordSelection,
  type Sense,
  type AquiferItem,
  type aquiferReader,
} from "@logoshome/bible";
import { CompareButton, type useComparison } from "./StudyComparison";

type Reader = ReturnType<typeof aquiferReader>;
type Jump = (book: string, chapter: number, verse: number) => void;
type Tray = ReturnType<typeof useComparison>;

function Button({
  id,
  title,
  action,
  expanded,
}: {
  id?: string;
  title: string;
  action: () => void;
  expanded?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      testID={id}
      style={s.button}
      onPress={action}
    >
      <Text style={s.label}>{title}</Text>
    </Pressable>
  );
}
function Credit({ kind }: { kind: keyof typeof lensSources }) {
  const [expanded, set] = useState(false);
  const [name, credit, url] = lensSources[kind];
  return (
    <View>
      <Button
        title={name + " · 来源与授权 " + (expanded ? "⌃" : "⌄")}
        action={() => set(!expanded)}
        expanded={expanded}
      />
      {expanded && (
        <Text selectable style={s.meta}>
          {credit}
          {lensCredit}
          {"\n"}
          {url}
          {"\n"}
          {aquiferLicense}
        </Text>
      )}
    </View>
  );
}

export function VerseLens({
  reader,
  book,
  chapter,
  verse,
  end,
  open,
}: {
  reader: Reader;
  book: string;
  chapter: number;
  verse: number;
  end?: number;
  open: (item: WordSelection | AquiferItem) => void;
}) {
  const [page, set] = useState<LensPage | null>();
  const [terms, load] = useState<AquiferItem[]>([]);
  const [retry, again] = useState(0);
  const [all, showAll] = useState(false);
  const [choice, pick] = useState<LensTab>();
  const [selected, select] = useState<string>();
  useEffect(() => {
    let live = true;
    reader
      .verse(book, chapter, verse, end)
      .then((data) => {
        if (live) set(data);
      })
      .catch(() => {
        if (live) set(null);
      });
    reader
      .catalog()
      .then((items) => {
        if (live) load(items);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [reader, book, chapter, verse, end, retry]);
  if (page === null)
    return <Button title="重新读取本节原文与译注" action={() => again((n) => n + 1)} />;
  if (!page) return null;
  const tabs = lensTabs.filter((k) => lensCount(page, k));
  const active = choice ?? tabs[0];
  if (!active) return null;
  return (
    <View style={s.section}>
      <View style={s.row}>
        {tabs.map((k) => (
          <Pressable
            accessibilityRole="button"
            key={k}
            accessibilityState={{ selected: k === active }}
            testID={"lens-" + k}
            style={[s.tab, k === active && s.active]}
            onPress={() => {
              pick(k);
              select(undefined);
            }}
          >
            <Text style={k === active ? s.light : s.label}>
              {lensLabels[k]} {lensCount(page, k)}
            </Text>
          </Pressable>
        ))}
      </View>
      {active === "words" ? (
        <>
          <Text style={s.meta}>UBS · 本节词义索引，按词典词头排列</Text>
          <View style={s.row}>
            {page.words.slice(0, all ? undefined : 8).map(([lexeme, lemma, gloss]) => (
              <Pressable
                accessibilityRole="button"
                key={lexeme}
                testID={"lens-open-" + lexeme}
                onPress={() => open({ lexeme, here: page.here })}
                style={s.tile}
              >
                <Text style={s.lemma}>{lemma}</Text>
                <Text style={s.meta}>{gloss}</Text>
              </Pressable>
            ))}
          </View>
          {page.words.length > 8 && (
            <Button
              expanded={all}
              action={() => showAll(!all)}
              title={all ? "收起" : "展开其余 " + (page.words.length - 8) + " 个词"}
            />
          )}
        </>
      ) : (
        <>
          <Text style={s.meta}>
            {active === "context"
              ? "Biblica · 结合上下文阅读"
              : active === "question"
                ? "unfoldingWord · 先读经文，再展开答案"
                : "unfoldingWord · 原文表达与译法说明"}
          </Text>
          {page.notes
            .filter((n) => n.kind === active)
            .map((n, i) => {
              const expanded =
                selected === undefined ? i === 0 && active !== "question" : selected === n.id;
              return (
                <View key={n.id}>
                  <Button
                    id={"lens-" + active + "-" + i}
                    title={lensSummary(n) + (expanded ? " ⌃" : " ⌄")}
                    action={() => select(expanded ? "" : n.id)}
                    expanded={expanded}
                  />
                  {expanded && (
                    <>
                      {active !== "context" && <Text style={s.meta}>{n.title}</Text>}
                      <Text selectable style={s.body}>
                        {lensBody(n)}
                      </Text>
                      <ClipButton id={"lens-" + active + "-" + i} item={noteClip(book, n)} />
                      {!!n.terms?.length && (
                        <View style={s.row}>
                          <Text style={s.meta}>相关词条</Text>
                          {n.terms.map((id) => {
                            const item = terms.find((x) => x.id === id);
                            return (
                              item && (
                                <Button
                                  key={id}
                                  id={"lens-" + id}
                                  title={item.title + " ›"}
                                  action={() => open(item)}
                                />
                              )
                            );
                          })}
                        </View>
                      )}
                    </>
                  )}
                </View>
              );
            })}
          <Credit key={active} kind={active} />
        </>
      )}
    </View>
  );
}

function UseList({ sense, jump, tray }: { sense: Sense; jump: Jump; tray: Tray }) {
  const [limit, set] = useState(6);
  const group = sense.refs.slice(0, 6).map((code) => {
    const p = aquiferPassage(code);
    return [p.book, p.chapter, p.verse].join(".");
  });
  if (!group.length) return null;
  return (
    <>
      <View style={s.row}>
        <Text style={s.meta}>
          同义项经节 · {sense.refs.length}
          {sense.refs.length > 6 ? "（前六处对读）" : ""}
        </Text>
        {group.length > 1 && <CompareButton tray={tray} items={group} />}
      </View>
      <View style={s.row}>
        {sense.refs.slice(0, limit).map((code) => {
          const p = aquiferPassage(code);
          return (
            <Button
              id={"ubs-ref-" + code}
              key={code}
              title={p.label}
              action={() => jump(p.book, p.chapter, p.verse)}
            />
          );
        })}
        {limit < sense.refs.length && <Button title="更多经节" action={() => set((n) => n + 18)} />}
      </View>
    </>
  );
}
export function WordReader({
  selection,
  reader,
  close,
  jump,
  tray,
}: {
  selection: WordSelection;
  reader: Reader;
  close: () => void;
  jump: Jump;
  tray: Tray;
}) {
  const [word, set] = useState<WordArticle | null>();
  const [retry, again] = useState(0);
  const [selected, select] = useState(0);
  useEffect(() => {
    let live = true;
    reader
      .word(selection.lexeme)
      .then((data) => {
        if (live) set(data);
      })
      .catch(() => {
        if (live) set(null);
      });
    return () => {
      live = false;
    };
  }, [reader, selection.lexeme, retry]);
  const kind = selection.lexeme.startsWith("h") ? "h" : "g";
  return (
    <View
      style={s.pane}
      testID={"ubs-" + selection.lexeme}
      accessibilityElementsHidden={tray.visible}
      importantForAccessibility={tray.visible ? "no-hide-descendants" : "auto"}
      onAccessibilityEscape={close}
    >
      <View style={s.row}>
        <Button id="ubs-back" title="‹ 返回" action={close} />
        <Text style={s.meta}>UBS · {lensSources[kind][0]}</Text>
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: 64 }}>
        {word === null ? (
          <Button title="重新读取词义" action={() => again((n) => n + 1)} />
        ) : !word ? (
          <Text>读取词义…</Text>
        ) : (
          <>
            <Text selectable style={s.title}>
              {word.lemma}
            </Text>
            <Text selectable style={s.meta}>
              {word.codes.join(" · ")}　{word.senses.length} 个义项
            </Text>
            {orderSenses(word, selection.here).map((sense, i) => (
              <View key={i} style={s.section}>
                <Button
                  title={
                    (sense.current ? "本节　" : "") +
                    (sense.gloss || sense.definition) +
                    (selected === i ? " ⌃" : " ⌄")
                  }
                  expanded={selected === i}
                  action={() => select(selected === i ? -1 : i)}
                />
                {selected === i && (
                  <>
                    {!!sense.gloss && !!sense.definition && (
                      <Text selectable style={s.body}>
                        {sense.definition}
                      </Text>
                    )}
                    <ClipButton id={"sense-" + i} item={senseClip(selection.lexeme, word, sense)} />
                    <UseList sense={sense} jump={jump} tray={tray} />
                  </>
                )}
              </View>
            ))}
            <Text style={s.meta}>{word.authors.join(" · ")}</Text>
            <Credit kind={kind} />
          </>
        )}
      </ScrollView>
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
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 9, rowGap: 6 },
  tile: {
    width: "48%",
    alignSelf: "stretch",
    backgroundColor: "#edf3ee",
    borderRadius: 12,
    padding: 10,
  },
  section: {
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: "#c9d9d3",
  },
  tab: { minHeight: 40, justifyContent: "center", paddingHorizontal: 7, borderRadius: 15 },
  active: { backgroundColor: "#16675e" },
  light: { fontSize: 15, fontWeight: "600", color: "#fff" },
  button: { minHeight: 44, justifyContent: "center" },
  label: { fontSize: 16, lineHeight: 24, color: "#12685e", fontWeight: "600" },
  title: { fontSize: 30, color: "#173b36", marginVertical: 12 },
  lemma: { fontSize: 21, color: "#154941" },
  meta: { color: "#536b64", lineHeight: 23, fontSize: 14, marginVertical: 4 },
  body: { fontSize: 18, lineHeight: 31, color: "#18322c", marginVertical: 8 },
});
