import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import {
  aquiferCredit,
  aquiferSource,
  aquiferLicense,
  findNotes,
  formatVerseNumLabel,
  noteRange,
  parallelCredit,
  parallelLinks,
  parallelPassage,
  parallelSource,
  type aquiferReader,
  type ParallelBook,
  type ParallelMode,
  type ParallelNote,
} from "@logoshome/bible";

function Button({
  label,
  id,
  active,
  run,
}: {
  label: string;
  id?: string;
  active?: boolean;
  run: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      testID={id}
      style={s.button}
      onPress={run}
    >
      <Text style={[s.label, active && s.selected]}>{label}</Text>
    </Pressable>
  );
}

export function Parallel({
  reader,
  book,
  chapter,
  verse,
  end,
  mode,
  change,
  go,
}: {
  reader: ReturnType<typeof aquiferReader>;
  book: string;
  chapter: number;
  verse: number;
  end?: number;
  mode: ParallelMode;
  change: (next: ParallelMode) => void;
  go: (chapter: number, verse: number) => void;
}) {
  const [data, set] = useState<ParallelBook | null>();
  const [translations, index] = useState<ParallelNote[] | null>();
  const [study, load] = useState<ParallelNote[] | null>();
  const [research, choose] = useState(false);
  const [query, update] = useState("");
  const [limit, more] = useState(6);
  const [selected, select] = useState("");
  const [credit, show] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    reader
      .parallel(book)
      .then((x) => {
        if (live) set(x);
      })
      .catch(() => {
        if (live) set(null);
      });
    reader
      .book(book)
      .then((x) => {
        if (live) load(x.notes);
      })
      .catch(() => {
        if (live) load(null);
      });
    return () => {
      live = false;
    };
  }, [reader, book, attempt]);
  useEffect(() => {
    if (!data || mode !== "find") return;
    let live = true;
    reader
      .translations(book, data)
      .then((rows) => {
        if (live) index(rows);
      })
      .catch(() => {
        if (live) index(null);
      });
    return () => {
      live = false;
    };
  }, [reader, book, data, mode, attempt]);
  const refresh = <Button run={() => retry((n) => n + 1)} label="重新读取离线资料" />;
  if (!data) return data === null ? refresh : null;
  const { rows, notes } = parallelPassage(data, chapter, verse, end);
  const source = research ? study : translations;
  const hits = mode === "find" ? findNotes(source ?? [], query, data) : [];
  return (
    <View style={s.box}>
      <View style={s.bar}>
        <Button
          id="parallel-text"
          active={mode === "text"}
          run={() => change(mode === "text" ? null : "text")}
          label={
            "当代译本" +
            (notes.length ? " · 译注 " + notes.length : "") +
            (mode === "text" ? " ⌃" : " ⌄")
          }
        />
        <Button
          id="parallel-find"
          active={mode === "find"}
          run={() => change(mode === "find" ? null : "find")}
          label={"本卷查注" + (mode === "find" ? " ⌃" : " ⌄")}
        />
      </View>
      {mode === "text" && (
        <View testID="parallel-reading">
          {rows.map(([a, z, text]) => (
            <Text key={a} selectable style={s.line}>
              <Text style={s.meta}>{formatVerseNumLabel(a, z)}　</Text>
              {text}
            </Text>
          ))}
          {notes.map((n) => (
            <View key={n.id}>
              <Text style={s.meta}>
                {parallelSource(n)} · {noteRange(n)}
              </Text>
              <Text selectable style={s.body}>
                {n.text}
              </Text>
            </View>
          ))}
        </View>
      )}
      {mode === "find" && (
        <>
          <TextInput
            style={s.input}
            testID="parallel-input"
            placeholder="输入关键词或章节，如 1:3"
            accessibilityLabel="在本卷注释中查找"
            value={query}
            onChangeText={(t) => {
              update(t);
              more(6);
              select("");
            }}
          />
          <View style={s.bar}>
            {["译注与脚注", "研读注释"].map((label, i) => (
              <Button
                key={label}
                label={label}
                id={"parallel-filter-" + i}
                active={research === !!i}
                run={() => {
                  choose(!!i);
                  more(6);
                  select("");
                }}
              />
            ))}
            <Text style={s.meta}>
              {source ? hits.length + " 条" : source === undefined ? "查找中…" : ""}
            </Text>
          </View>
          {source === null ? (
            refresh
          ) : source && !hits.length ? (
            <Text style={s.meta}>没有匹配的注释，试试另一类资料或更短的关键词。</Text>
          ) : null}
          {hits.slice(0, limit).map((n) => (
            <View style={s.row} key={n.id}>
              <Button
                id={"parallel-hit-" + n.id}
                active={selected === n.id}
                run={() => select(selected === n.id ? "" : n.id)}
                label={
                  noteRange(n) +
                  "　" +
                  (selected === n.id
                    ? (research ? "Aquifer 研读注释" : parallelSource(n)) + " ⌃"
                    : n.text.slice(0, 33) + (n.text.length > 33 ? "…" : "") + " ⌄")
                }
              />
              {selected === n.id && (
                <>
                  <Text selectable style={s.body}>
                    {n.text}
                  </Text>
                  <Button
                    label={"读 " + noteRange(n) + " 上下文 ›"}
                    id={"parallel-go-" + n.id}
                    run={() => {
                      change("text");
                      go(Math.floor(n.start / 1000), n.start % 1000);
                    }}
                  />
                </>
              )}
            </View>
          ))}
          {hits.length > limit && (
            <Button
              label={"再看 " + Math.min(12, hits.length - limit) + " 条"}
              run={() => more(limit + 12)}
            />
          )}
        </>
      )}
      {mode && (
        <>
          <Button
            label={"来源与授权 · CC BY-SA 4.0 " + (credit ? "⌃" : "⌄")}
            run={() => show(!credit)}
          />
          {credit && (
            <Text selectable style={s.meta}>
              {mode === "find" && research
                ? aquiferCredit + "\n" + aquiferSource("notes")
                : parallelCredit + "\n" + parallelLinks.map((x) => x[1]).join("\n")}
              {"\n"}
              {aquiferLicense}
            </Text>
          )}
        </>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  box: {
    backgroundColor: "#edf4ef",
    borderRadius: 15,
    paddingHorizontal: 12,
    paddingVertical: 3,
    marginBottom: 8,
  },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: 5,
  },
  row: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "#b6cec4" },
  button: { paddingVertical: 7, minHeight: 40, justifyContent: "center" },
  label: { fontSize: 15, lineHeight: 23, fontWeight: "600", color: "#116457" },
  selected: { color: "#163b35", textDecorationLine: "underline" },
  meta: { color: "#506962", fontSize: 14, lineHeight: 22 },
  line: { color: "#173b36", fontSize: 18, lineHeight: 31, marginBottom: 10 },
  body: { color: "#18322c", fontSize: 16, lineHeight: 26, marginBottom: 6 },
  input: { backgroundColor: "#fff", borderRadius: 10, padding: 10, color: "#18322c", fontSize: 16 },
});
