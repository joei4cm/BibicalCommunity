import { useState, useEffect, useRef, useSyncExternalStore } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  SafeAreaView,
} from "react-native";
import {
  PersonalShelf,
  matchNames,
  readingHit,
  matchingChapters,
  type EpubRef,
  type EpubHit,
  type EpubPage,
  type EpubReading,
} from "@logoshome/bible";
import counts from "../../web/src/lib/cuvs-counts.json";
import { comparisonKey } from "./study-owner";
import { sqliteBooks, pickEpub } from "./epub-library";

export function useBooks(enabled: boolean, { book, chapter, verse, end }: EpubRef) {
  const [shelf, set] = useState<PersonalShelf>();
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    comparisonKey()
      .then((key) => {
        if (live) set(new PersonalShelf(sqliteBooks(key)));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [enabled]);
  useEffect(() => {
    if (enabled) void shelf?.locate({ book, chapter, verse, end });
  }, [enabled, shelf, book, chapter, verse, end]);
  return enabled ? shelf : undefined;
}

function Action({
  text,
  onPress,
  id,
  disabled,
}: {
  text: string;
  onPress: () => void;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      testID={id}
      disabled={disabled}
      onPress={onPress}
      style={s.btn}
    >
      <Text style={[s.accent, disabled && { opacity: 0.4 }]}>{text}</Text>
    </Pressable>
  );
}
function Reader({
  shelf,
  label,
  reading,
}: {
  shelf: PersonalShelf;
  label: string;
  reading: EpubReading;
}) {
  const { book, index, line, page } = reading;
  const { message, hits, busy } = shelf.snapshot();
  const selected = readingHit(reading, hits);
  const [toc, show] = useState(false);
  const [query, filter] = useState("");
  const [size, resize] = useState(18);
  const scroll = useRef<ScrollView>(null);
  const [limit, more] = useState(40);
  const list = matchingChapters(book, query);
  return (
    <Modal visible onRequestClose={() => (toc ? show(false) : shelf.close())} animationType="slide">
      <SafeAreaView style={s.fill}>
        <View style={s.reader}>
          <View style={s.row}>
            <Action id="epub-close" text="‹ 返回" onPress={() => shelf.close()} />
            <Text style={[s.fill, s.title]} numberOfLines={1}>
              {book.title}
            </Text>
            <Action id="epub-toc" text={toc ? "正文" : "目录"} onPress={() => show(!toc)} />
          </View>
          {toc ? (
            <TextInput
              style={s.card}
              accessibilityLabel="查找目录标题"
              placeholder="查找目录标题"
              value={query}
              onChangeText={(value) => {
                filter(value);
                more(40);
              }}
            />
          ) : (
            <View style={s.row}>
              <Text style={[s.hint, s.fill]} numberOfLines={1}>
                {page.title}
              </Text>
              <Action text="A−" onPress={() => resize(Math.max(15, size - 1))} />
              <Action text="A＋" onPress={() => resize(Math.min(29, size + 1))} />
            </View>
          )}
          <ScrollView
            key={toc ? "toc" + query : index}
            ref={scroll}
            style={s.fill}
            keyboardShouldPersistTaps="handled"
          >
            {toc ? (
              <>
                {list.slice(0, limit).map(([n, title]) => (
                  <Action
                    key={n}
                    text={title + " · " + (n + 1)}
                    onPress={() => {
                      show(false);
                      return shelf.open(book, n);
                    }}
                  />
                ))}
                {!list.length && <Text style={s.hint}>没有匹配的章节</Text>}
                {list.length > limit && (
                  <Action
                    text={"更多章节 · " + limit + " / " + list.length + " ↓"}
                    onPress={() => more(limit + 40)}
                  />
                )}
              </>
            ) : (
              page.lines.map((text, i) => (
                <Pressable
                  key={i}
                  testID={"epub-line-" + i}
                  accessibilityRole="button"
                  accessibilityState={{ selected: line === i }}
                  onLayout={(e) => {
                    if (line === i)
                      scroll.current?.scrollTo({
                        y: Math.max(0, e.nativeEvent.layout.y - 28),
                        animated: false,
                      });
                  }}
                  style={[s.line, line === i && s.selected]}
                  onPress={() => shelf.open(book, index, i)}
                >
                  <Text style={{ fontSize: size, lineHeight: size * 1.75, color: "#203732" }}>
                    {text}
                  </Text>
                </Pressable>
              ))
            )}
          </ScrollView>
          {!!message && <Text style={s.hint}>{message}</Text>}
          {!toc && (
            <>
              <View style={s.row}>
                <Text style={s.hint}>
                  {selected >= 0 ? matchNames[hits[selected]!.link[4]] : "点段落选取"}
                </Text>
                <Action
                  id="epub-link"
                  disabled={!!busy}
                  text={(selected >= 0 ? "解除关联" : "关联本段") + " · " + label}
                  onPress={() => shelf.link()}
                />
              </View>
              <View style={s.row}>
                <Action
                  text="上一页"
                  disabled={!index}
                  onPress={() => shelf.open(book, index - 1)}
                />
                <Text style={s.hint}>
                  {index + 1} / {book.pages}
                </Text>
                <Action
                  text="下一页"
                  disabled={index === book.pages - 1}
                  onPress={() => shelf.open(book, index + 1)}
                />
              </View>
            </>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

function Passage({ shelf, hit }: { shelf: PersonalShelf; hit: EpubHit }) {
  const [page, load] = useState<EpubPage>();
  useEffect(() => {
    let live = true;
    shelf
      .preview(hit)
      .then((row) => {
        if (live) load(row);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [shelf, hit]);
  return (
    <Pressable
      accessibilityRole="button"
      testID="epub-hit"
      onPress={() => shelf.follow(hit)}
      style={s.preview}
    >
      <Text style={s.accent} numberOfLines={1}>
        {matchNames[hit.link[4]]} · {hit.book.title}
      </Text>
      {page && (
        <Text style={s.body} numberOfLines={3}>
          {page.lines
            .slice(hit.link[3], hit.link[3] + 2)
            .join("　")
            .slice(0, 144)}
        </Text>
      )}
    </Pressable>
  );
}
export function PersonalBooks({
  shelf,
  library,
  label,
}: {
  shelf: PersonalShelf;
  library: boolean;
  label: string;
}) {
  const { books, hits, reading, message, busy } = useSyncExternalStore(
    shelf.subscribe,
    shelf.snapshot,
  );
  const [confirm, ask] = useState("");
  const [limit, more] = useState(2);
  if (!library && !hits.length && !busy && !reading) return null;
  return (
    <View style={s.card}>
      {library && (
        <>
          <View style={s.row}>
            <Text style={s.title}>我的书库 · {books.length}</Text>
            <Action
              text="＋ 导入 EPUB"
              id="epub-import"
              disabled={!!busy}
              onPress={() => shelf.add(pickEpub, counts)}
            />
          </View>
          <Text style={s.hint}>仅存本机 · 支持未加密的文字版 EPUB</Text>
          {books.map((book) => (
            <View key={book.id}>
              <View style={s.row}>
                <Pressable
                  style={s.fill}
                  testID="epub-open"
                  accessibilityRole="button"
                  onPress={() => shelf.open(book)}
                >
                  <Text style={s.accent}>{book.title}</Text>
                  <Text style={s.hint}>
                    {book.author && book.author + " · "}
                    {book.contents.length} 章目
                  </Text>
                </Pressable>
                <Action
                  id="epub-remove"
                  text={confirm === book.id ? "取消" : "移除"}
                  disabled={!!busy}
                  onPress={() => ask(confirm === book.id ? "" : book.id)}
                />
              </View>
              {confirm === book.id && (
                <View style={s.row}>
                  <Text style={s.hint}>同时移除本机进度和关联？</Text>
                  <Action
                    id="epub-confirm"
                    text="确认移除"
                    disabled={!!busy}
                    onPress={() => {
                      ask("");
                      return shelf.remove(book);
                    }}
                  />
                </View>
              )}
            </View>
          ))}
        </>
      )}
      {!!(busy || message) && (
        <Text accessibilityLiveRegion="polite" style={s.hint}>
          {busy || message}
        </Text>
      )}
      {!!hits.length && (
        <>
          <Text style={s.hint}>
            书库关联 · {label} · {hits.length} 处
          </Text>
          {hits.slice(0, limit).map((hit, i) => (
            <Passage key={hit.book.id + i} shelf={shelf} hit={hit} />
          ))}
          {hits.length > limit && <Action text="更多关联 ↓" onPress={() => more(limit + 6)} />}
        </>
      )}
      {reading && <Reader shelf={shelf} label={label} reading={reading} />}
    </View>
  );
}
const s = StyleSheet.create({
  fill: { flex: 1 },
  reader: { flex: 1, backgroundColor: "#fffdf8", padding: 14 },
  card: { backgroundColor: "#edf3ef", borderRadius: 16, padding: 12, gap: 8, color: "#203732" },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  preview: { backgroundColor: "#fffdf8", padding: 12, gap: 6, borderRadius: 12 },
  btn: { minHeight: 42, paddingHorizontal: 6, justifyContent: "center", flexShrink: 1 },
  accent: { color: "#125e53", fontSize: 15, fontWeight: "600" },
  title: { fontSize: 16, color: "#203732", fontWeight: "700" },
  hint: { fontSize: 13, color: "#536b64" },
  line: { padding: 9, borderRadius: 10 },
  selected: { backgroundColor: "#e5f1eb", borderLeftWidth: 3, borderColor: "#116457" },
  body: { fontSize: 16, lineHeight: 25, color: "#203732" },
});
