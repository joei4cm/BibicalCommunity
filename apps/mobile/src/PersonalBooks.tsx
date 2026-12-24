import { studyVault } from "./study-vault";
import { useState, useEffect, useRef, useSyncExternalStore } from "react";
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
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
  pageMark,
  newMark,
  onVerse,
  citation,
  markKey,
  markInks,
  readMarks,
  containsTerm,
  type StudyMark,
  type StudyVerse,
  readingHit,
  matchingChapters,
  type EpubRef,
  type EpubHit,
  type EpubPage,
  type EpubReading,
} from "@logoshome/bible";
import counts from "../../web/src/lib/cuvs-counts.json";
import { comparisonKey } from "./study-owner";
import { LibraryTransfer, shareOriginal } from "./LibraryTransfer";
import { sqliteBooks, pickEpub } from "./epub-library";

export function useBooks(enabled: boolean, { book, chapter, verse, end }: EpubRef) {
  const [shelf, set] = useState<PersonalShelf>();
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    comparisonKey()
      .then((key) => {
        if (live) {
          const store = sqliteBooks(key);
          set(new PersonalShelf(store, studyVault(key, store)));
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [enabled]);
  useEffect(() => {
    if (enabled) void shelf?.locate({ book, chapter, verse, end });
  }, [enabled, shelf, book, chapter, verse, end]);
  useEffect(() => () => shelf?.clearSearch(), [shelf]);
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
type PassageProps = {
  shelf: PersonalShelf;
  label: string;
  verses: StudyVerse[];
  verse: number;
  select: (v: number) => void;
};
export function BookReaderModal(props: PassageProps) {
  const { reading } = useSyncExternalStore(props.shelf.subscribe, props.shelf.snapshot);
  return reading ? <Reader {...props} reading={reading} /> : null;
}
function BiblePane({ verses, verse, label, select }: PassageProps) {
  const ref = useRef<ScrollView>(null);
  return (
    <View style={[s.card, { flex: 0.7 }]}>
      <Text style={s.title}>{label}</Text>
      <ScrollView ref={ref}>
        {verses.map((v) => (
          <Pressable
            key={v.verse}
            accessibilityRole="button"
            accessibilityState={{ selected: v.verse === verse }}
            testID={"epub-verse-" + v.verse}
            style={[s.line, verse === v.verse && s.selected]}
            onLayout={(e) => {
              if (v.verse === verse)
                ref.current?.scrollTo({
                  y: Math.max(0, e.nativeEvent.layout.y - 20),
                  animated: false,
                });
            }}
            onPress={() => select(v.verse)}
          >
            <Text style={s.body}>
              <Text style={s.accent}>{v.verse}　</Text>
              {v.text}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
const colors = { gold: "#c28113", green: "#288667", rose: "#c85572" };
function Ink({ mark, text }: { mark?: StudyMark; text: string }) {
  if (!mark) return <>{text}</>;
  const start = mark.offset ?? text.indexOf(mark.quote);
  if (start < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, start)}
      <Text
        style={{
          textDecorationLine: "underline",
          textDecorationColor: colors[mark.ink],
          color: colors[mark.ink],
        }}
      >
        {mark.quote}
      </Text>
      {text.slice(start + mark.quote.length)}
      {mark.note ? " ✎" : ""}
    </>
  );
}
function Editor({
  shelf,
  mark,
  label,
  done,
}: {
  shelf: PersonalShelf;
  mark: StudyMark;
  label: string;
  done: () => void;
}) {
  const { ref, markError, saving } = shelf.snapshot();
  const [confirm, ask] = useState(false);
  const save = (patch: Partial<StudyMark>) => shelf.saveMark({ ...mark, ...patch });
  return (
    <View>
      <View style={s.row}>
        {Object.entries(markInks).map(([key, name]) => (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={name}
            testID={"epub-ink-" + key}
            accessibilityState={{ selected: mark.ink === key }}
            style={[s.btn, key === mark.ink && s.selected]}
            onPress={() => save({ ink: key as StudyMark["ink"] })}
          >
            <Text style={{ fontSize: 21, color: colors[key as StudyMark["ink"]] }}>━</Text>
          </Pressable>
        ))}
        <Text style={s.hint}>{markError ? "保存失败" : saving ? "保存中…" : "已存本机"}</Text>
        {markError ? (
          <Action text="重试" onPress={() => shelf.retryMarks()} />
        ) : (
          <Action id="epub-done" text="完成" onPress={done} />
        )}
      </View>
      <TextInput
        style={[s.card, { maxHeight: 100, fontSize: 16 }]}
        value={mark.note}
        multiline
        placeholder="写下研读心得…"
        accessibilityLabel="书页批注"
        testID="epub-note"
        onChangeText={(note) => save({ note })}
      />
      <View style={s.row}>
        {confirm ? (
          <>
            <Text style={s.hint}>删除划线与批注？</Text>
            <Action text="取消" onPress={() => ask(false)} />
            <Action
              text="删除"
              onPress={() => {
                done();
                return shelf.saveMark(mark, true);
              }}
            />
          </>
        ) : (
          <>
            <Action
              id="epub-anchor"
              text={mark.anchor ? "✓ " + mark.anchor.label : "关联 " + label}
              onPress={() => save({ anchor: mark.anchor || !ref ? undefined : { ref, label } })}
            />
            <Action text="移除划线" onPress={() => ask(true)} />
          </>
        )}
      </View>
    </View>
  );
}

export function NativeSources({ at, append }: { at: EpubRef; append: (text: string) => void }) {
  const [items, set] = useState<string[]>([]);
  const { book, chapter, verse } = at;
  useEffect(() => {
    let live = true;
    void comparisonKey()
      .then(async (key) => {
        const store = sqliteBooks(key);
        const books = await store.list();
        const marks = await readMarks(store, books);
        if (live)
          set(
            marks
              .filter((m) => onVerse(m, { book, chapter, verse }))
              .map((m) => citation(m, books.find((b) => b.id === m.id)!)),
          );
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [book, chapter, verse]);
  const [show, reveal] = useState(false);
  if (!items.length) return null;
  return (
    <View>
      <Action
        text={(show ? "收起" : "引用本节划线与批注") + " · " + items.length}
        onPress={() => reveal(!show)}
      />
      {show &&
        items.map((item, i) => (
          <View key={i} style={s.card}>
            <Text style={s.body}>{item}</Text>
            <Action text="附到笔记末尾" onPress={() => append(item)} />
          </View>
        ))}
    </View>
  );
}

function Desk({
  shelf,
  library,
  jump,
}: {
  shelf: PersonalShelf;
  library: boolean;
  jump: (b: string, ch: number, v: number) => void;
}) {
  const { books, ref, query, marks, markError } = shelf.snapshot();
  const [input, type] = useState(query?.term ?? "");
  const [all, show] = useState(false);
  const [limit, more] = useState(4);
  const term = library ? query?.term : "";
  const entries = marks.filter((m) =>
    term
      ? containsTerm(m.quote + " " + m.note, term)
      : (library && all) || (ref && onVerse(m, ref)),
  );
  return (
    <>
      {markError && <Action text="批注未保存 · 重试" onPress={() => shelf.retryMarks()} />}
      {library && !!books.length && (
        <>
          <View style={s.row}>
            <TextInput
              maxLength={100}
              style={[s.fill, s.preview, s.body]}
              placeholder="搜全部书籍正文、批注"
              accessibilityLabel="搜索全书库"
              testID="epub-query"
              value={input}
              returnKeyType="search"
              onChangeText={(text) => {
                type(text);
                if (query) shelf.clearSearch();
              }}
              onSubmitEditing={() => shelf.search(input)}
            />
            {query ? (
              <Action
                id="epub-clear"
                text="清除"
                onPress={() => {
                  type("");
                  shelf.clearSearch();
                }}
              />
            ) : (
              <Action
                id="epub-search"
                text="搜索"
                disabled={!input.trim()}
                onPress={() => {
                  Keyboard.dismiss();
                  return shelf.search(input);
                }}
              />
            )}
          </View>
          {!query && !!marks.length && (
            <Action
              id="epub-marks"
              text={all ? "仅看本节" : "全部划线与批注 · " + marks.length}
              onPress={() => show(!all)}
            />
          )}
        </>
      )}
      {!!entries.length && (
        <Text style={s.hint}>
          {term ? "匹配的划线与批注" : library && all ? "最近批注" : "本节划线与批注"} ·{" "}
          {entries.length}
        </Text>
      )}
      {entries.slice(0, limit).map((m) => {
        const at = m.anchor?.ref;
        return (
          <View key={m.id + markKey(m)}>
            <Pressable
              style={s.preview}
              testID="epub-mark-hit"
              accessibilityRole="button"
              onPress={() => shelf.openMark(m)}
            >
              <Text numberOfLines={1} style={s.accent}>
                <Text style={{ color: colors[m.ink] }}>━ </Text>
                {books.find((b) => b.id === m.id)?.title} · {m.page + 1}
              </Text>
              <Text style={s.body} numberOfLines={2}>
                {m.quote}
              </Text>
              {!!m.note && (
                <Text style={s.body} numberOfLines={2}>
                  ✎ {m.note}
                </Text>
              )}
            </Pressable>
            {at && (
              <Action
                text={"↗ " + m.anchor?.label}
                onPress={() => jump(at.book, at.chapter, at.verse)}
              />
            )}
          </View>
        );
      })}
      {entries.length > limit && <Action text="更多批注 ↓" onPress={() => more(limit + 6)} />}
      {library && query && (
        <>
          <Text style={s.hint}>
            {query.error ||
              (query.searching
                ? "正在搜索本机书库…"
                : query.results.length
                  ? "正文匹配 · " + query.results.length + " 本"
                  : entries.length
                    ? "正文未找到匹配"
                    : "没有找到相关正文或批注")}
          </Text>
          {query.results.map((group) => (
            <View key={group.book.id} style={{ gap: 6 }}>
              <Text style={s.title}>{group.book.title}</Text>
              {group.items.map((hit) => (
                <Pressable
                  key={hit.page + "." + hit.line}
                  testID="epub-result"
                  accessibilityRole="button"
                  style={s.preview}
                  onPress={() => shelf.open(group.book, hit.page, hit.line)}
                >
                  <Text style={s.accent}>
                    {hit.title} · 第 {hit.page + 1} 页
                  </Text>
                  <Text style={s.body}>
                    {hit.before}
                    <Text style={{ backgroundColor: "#ffdf91" }}>{hit.text}</Text>
                    {hit.after}
                  </Text>
                </Pressable>
              ))}
              {group.next && (
                <Action
                  text="更多匹配 ↓"
                  disabled={query.searching}
                  onPress={() => shelf.search(query.term, group)}
                />
              )}
            </View>
          ))}
        </>
      )}
    </>
  );
}

function Reader(props: PassageProps & { reading: EpubReading }) {
  const { shelf, label, reading } = props;
  const [split, compare] = useState(false);
  const [editing, edit] = useState(false);
  const wide = useWindowDimensions().width >= 690;
  const { marks, ref } = shelf.snapshot();
  const mark = pageMark(marks, reading);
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
    <Modal
      visible
      onRequestClose={() => (editing ? edit(false) : toc ? show(false) : shelf.close())}
      animationType="slide"
    >
      <SafeAreaView style={s.fill}>
        <KeyboardAvoidingView
          style={s.reader}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={s.row}>
            <Action id="epub-close" text="‹ 返回" onPress={() => shelf.close()} />
            <Text style={[s.fill, s.title]} numberOfLines={1}>
              {book.title}
            </Text>
            {!toc && (
              <Action
                id="epub-split"
                text={split ? "收起" : "对读"}
                onPress={() => compare(!split)}
              />
            )}
            <Action
              id="epub-toc"
              text={toc ? "正文" : "目录"}
              onPress={() => {
                edit(false);
                show(!toc);
              }}
            />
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
          <View style={{ flex: 1, flexDirection: wide ? "row" : "column", gap: 6 }}>
            {split && !toc && !editing && <BiblePane {...props} />}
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
                    onPress={() => {
                      edit(false);
                      return shelf.open(book, index, i);
                    }}
                  >
                    <Text style={{ fontSize: size, lineHeight: size * 1.75, color: "#203732" }}>
                      <Ink text={text} mark={pageMark(marks, reading, i)} />
                    </Text>
                  </Pressable>
                ))
              )}
            </ScrollView>
          </View>
          {editing && mark && (
            <Editor shelf={shelf} label={label} mark={mark} done={() => edit(false)} />
          )}
          {!!message && <Text style={s.hint}>{message}</Text>}
          {!toc && !(editing && mark) && (
            <>
              <View style={s.row}>
                <Action
                  id="epub-mark"
                  text={mark ? "✎ 查看批注" : "✎ 划线批注"}
                  onPress={() => {
                    edit(true);
                    if (!mark && ref) return shelf.saveMark(newMark(reading, ref, label));
                  }}
                />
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
        </KeyboardAvoidingView>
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
  jump,
  label,
}: {
  shelf: PersonalShelf;
  library: boolean;
  jump: (b: string, ch: number, v: number) => void;
  label: string;
}) {
  const { books, hits, reading, message, busy, marks, ref, saving, markError } =
    useSyncExternalStore(shelf.subscribe, shelf.snapshot);
  const [confirm, ask] = useState("");
  const [limit, more] = useState(2);
  if (!library && !hits.length && !busy && !reading && !marks.some((m) => ref && onVerse(m, ref)))
    return null;
  return (
    <View style={s.card}>
      {library && (
        <>
          <View style={s.row}>
            <Text style={s.title}>我的书库 · {books.length}</Text>
            <Action
              text="＋ 导入 EPUB"
              id="epub-import"
              disabled={!!busy || saving || markError}
              onPress={() => shelf.add(pickEpub, counts)}
            />
          </View>
          <Text style={s.hint}>仅存本机 · 支持未加密的文字版 EPUB</Text>
          <LibraryTransfer shelf={shelf} jump={jump} />
          <Desk shelf={shelf} library jump={jump} />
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
                    {book.contents.length} 章目 ·{" "}
                    {book.source ? (book.source.size / 1048576).toFixed(1) + " MB" : "未存原件"}
                  </Text>
                </Pressable>
                {book.source && (
                  <Action
                    id="epub-original"
                    text="原件 ↓"
                    disabled={!!busy}
                    onPress={() =>
                      shareOriginal(book, shelf).catch(() => Alert.alert("未能保存原件，请重试"))
                    }
                  />
                )}
                <Action
                  id="epub-remove"
                  text={confirm === book.id ? "取消" : "移除"}
                  disabled={!!busy || saving || markError}
                  onPress={() => ask(confirm === book.id ? "" : book.id)}
                />
              </View>
              {confirm === book.id && (
                <View style={s.row}>
                  <Text style={[s.hint, s.fill]}>同时删除划线、批注和进度？</Text>
                  <Action
                    id="epub-confirm"
                    text="确认移除"
                    disabled={!!busy || saving || markError}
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
      {!library && <Desk shelf={shelf} library={false} jump={jump} />}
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
