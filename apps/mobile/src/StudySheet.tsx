import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  STUDY_GUIDES,
  CHAPTER_GUIDES_ZH,
  bundledCommentaryLanguage,
  guideForVerse,
  studySections,
  formatVerseNumLabel,
  weDevoteReference,
  STRONGS_ZH,
  bookNumberFromId,
  buildPartnerDeepLink,
  entriesForVerse,
  getBook,
  listStudyMaterials,
  parseRef,
  relatedReadings,
  type CommentaryChapter,
  type StrongsEntry,
} from "@logoshome/bible";
import { t } from "@logoshome/shared";
import asset from "../assets/study-v1.db";
import { bundledChapter, openBundledDatabase } from "./bundled-bible";
import { useLocale } from "./locale";

let database: ReturnType<typeof openBundledDatabase> | undefined;

async function read<T>(kind: string, id: string): Promise<T | null> {
  database ??= openBundledDatabase("study-v1.db", asset).catch((error) => {
    database = undefined;
    throw error;
  });
  const row = await (
    await database
  ).getFirstAsync<{ payload: string }>(
    "SELECT payload FROM study WHERE kind = ? AND id = ?",
    kind,
    id,
  );
  return row ? (JSON.parse(row.payload) as T) : null;
}

type Props = {
  book: string;
  chapter: number;
  verse: number;
  title: string;
  verses: { verse: number; text: string }[];
  onVerse: (verse: number) => void;
  onJump: (book: string, chapter: number, verse: number) => void;
  onClose: () => void;
};
const tabs = ["studyTabCommentary", "studyTabDict", "studyTabCrossrefs", "library"] as const;
type Item = { label: string; text: string; open?: () => void };

export function StudySheet(props: Props) {
  const { locale } = useLocale();
  const lang = locale === "zh-CN" ? "zh" : locale;
  const { book, chapter, verse, title, verses, onVerse, onJump, onClose } = props;
  const index = verses.findIndex((v) => v.verse === verse);
  const [tab, setTab] = useState<(typeof tabs)[number]>("studyTabCommentary");
  const [rows, setRows] = useState<Item[]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const ref = [book, chapter, verse].join(".");
  const sections = studySections(book, chapter, verses);
  const section = sections.find((row) => row.start <= verse && row.end >= verse);
  const [outline, setOutline] = useState(false);
  const prompt = lang === "zh" ? CHAPTER_GUIDES_ZH[book + "." + chapter] : undefined;
  const relatedGuide = guideForVerse(ref);
  const [choice, setChoice] = useState<{ ref: string; index: number }>();
  const guide =
    (choice?.ref === ref && STUDY_GUIDES[choice.index]) || relatedGuide || STUDY_GUIDES[0]!;
  useEffect(() => {
    let live = true;
    setFailed(false);
    setRows(undefined);
    async function load(): Promise<Item[]> {
      if (tab === "library") {
        const sources = [
          { title: t(locale, "reader.external.endao") + " · " + guide.title, url: guide.url },
          ...(["weread", "endao"] as const).map((id) => ({
            title: t(locale, "reader.external." + id),
            url: buildPartnerDeepLink(id, ref),
          })),
          ...listStudyMaterials({ language: lang }),
        ];
        const books = sources.map((item, i) => ({
          label: item.title + " ↗",
          text: i === 0 ? guide.author : item.url.split("/")[2]!,
          open: () =>
            void Linking.openURL(item.url).catch(() => {
              if (live) setFailed(true);
            }),
        }));
        return [...(await preview(guide.refs)), ...books];
      }
      if (tab === "studyTabCommentary") {
        const data = await read<CommentaryChapter>(
          "comments",
          bookNumberFromId(book) + "." + chapter,
        );
        if (!data) return [];
        return entriesForVerse(data, verse).map((entry) => ({
          label:
            t(locale, "reader.mhccCredit") +
            " · " +
            t(locale, "reader.mhcc." + bundledCommentaryLanguage(entry.text)),
          text: entry.text.replace(/\*([^*\n]+)\*/g, "$1 "),
        }));
      }
      if (tab === "studyTabDict") {
        const ids = await read<string[]>("words", ref);
        const words = await Promise.all(
          Array.from(new Set(ids ?? [])).map(async (id) => {
            const entry = await read<StrongsEntry>("lexicon", id);
            return entry
              ? [
                  {
                    label: entry.lemma + " · " + id + " · " + entry.translit,
                    text:
                      lang === "zh" && STRONGS_ZH[id]
                        ? STRONGS_ZH[id] + "\n" + entry.gloss
                        : entry.gloss,
                  },
                ]
              : [];
          }),
        );
        return words.flat();
      }
      const targets = await read<string[]>("links", ref);
      const refs = Array.from(
        new Set([...relatedReadings(book, chapter, verse), ...(targets ?? [])]),
      );
      return preview(refs);
    }
    async function preview(refs: string[]) {
      const previews = await Promise.all(
        refs.map(async (key) => {
          const p = parseRef(key);
          if (!p?.verseStart) return [];
          const n = p.verseStart;
          const data = await bundledChapter(p.book, p.chapter);
          const v = data.verses.find((v) => v.verse === n);
          return [
            {
              label: getBook(p.book)!.name[lang] + " " + p.chapter + ":" + n + "    ›",
              text: v?.text ?? "",
              open: () => onJump(p.book, p.chapter, n),
            },
          ];
        }),
      );
      return previews.flat();
    }
    void load()
      .then((result) => {
        if (live) setRows(result);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [tab, book, chapter, verse, ref, lang, locale, retry, onJump, guide]);

  const nearby = verses.slice(Math.max(index - 2, 0), index + 3);
  const empty =
    tab === "studyTabDict"
      ? "studyEmptyDict"
      : tab === "studyTabCrossrefs"
        ? "studyEmptyCrossrefs"
        : "studyEmptyCommentary";
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={s.root} testID="reader-study-panel">
        <View style={s.header}>
          <Pressable
            style={s.button}
            accessibilityLabel={t(locale, "reader.prevVerse")}
            disabled={index <= 0}
            onPress={() => onVerse(verses[index - 1]!.verse)}
          >
            <Text style={[s.title, index <= 0 && s.dim]}>‹</Text>
          </Pressable>
          <Text style={[s.title, { flex: 1 }]} numberOfLines={1} adjustsFontSizeToFit>
            {title}:{verse}
          </Text>
          <Pressable
            style={s.button}
            accessibilityLabel={t(locale, "reader.nextVerse")}
            disabled={index < 0 || index >= verses.length - 1}
            onPress={() => onVerse(verses[index + 1]!.verse)}
          >
            <Text style={[s.title, index >= verses.length - 1 && s.dim]}>›</Text>
          </Pressable>
          <Pressable
            style={s.button}
            onPress={onClose}
            accessibilityLabel={t(locale, "reader.closeStudy")}
          >
            <Text style={s.title}>×</Text>
          </Pressable>
        </View>
        <ScrollView style={s.quote} key={ref}>
          <Text style={s.quoteText}>{verses[index]?.text}</Text>
        </ScrollView>
        <View style={s.tabs}>
          {tabs.map((id) => (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityState={{ selected: id === tab }}
              onPress={() => setTab(id)}
              style={[s.button, { flex: 1 }, id === tab && s.active]}
            >
              <Text style={[s.caption, id === tab && s.emphasis]}>{t(locale, "reader." + id)}</Text>
            </Pressable>
          ))}
        </View>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          key={ref + tab}
          contentContainerStyle={s.content}
        >
          {tab === "studyTabCommentary" && section && (sections.length > 1 || section.title) && (
            <>
              <Pressable
                style={s.row}
                accessibilityRole="button"
                accessibilityState={{ expanded: outline }}
                onPress={() => setOutline(!outline)}
              >
                <Text style={s.emphasis}>
                  {t(locale, "reader.study.outline")} · {lang === "zh" && section.title} {chapter}:
                  {formatVerseNumLabel(section.start, section.end)} {outline ? "⌃" : "⌄"}
                </Text>
              </Pressable>
              {outline &&
                sections.map((row) => (
                  <Pressable
                    key={row.start}
                    style={s.row}
                    onPress={() => {
                      setOutline(false);
                      onVerse(row.start);
                    }}
                  >
                    <Text numberOfLines={1} style={row === section ? s.emphasis : s.body}>
                      {chapter}:{formatVerseNumLabel(row.start, row.end)}{" "}
                      {(lang === "zh" && row.title) || verses[row.index]?.text}
                    </Text>
                  </Pressable>
                ))}
            </>
          )}
          {tab === "studyTabCommentary" && relatedGuide && (
            <Pressable
              style={s.row}
              onPress={() => {
                setChoice(undefined);
                setTab("library");
              }}
            >
              <Text style={s.emphasis}>
                {t(locale, "reader.study.topics")} · {relatedGuide.topic[lang]} ›
              </Text>
            </Pressable>
          )}
          {tab === "library" && (
            <>
              <Text style={s.emphasis}>{t(locale, "reader.study.topics")}</Text>
              <View style={s.topics}>
                {STUDY_GUIDES.map((item, i) => (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: item === guide }}
                    onPress={() => setChoice({ ref, index: i })}
                    style={[s.button, s.topic, item === guide && s.selected]}
                  >
                    <Text style={[s.emphasis, item === guide && { color: "white" }]}>
                      {item.topic[lang]}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Text style={s.body}>{guide.question[lang]}</Text>
            </>
          )}
          {tab === "library" && <Text style={s.caption}>{t(locale, "reader.outsideStudy")}</Text>}
          {tab === "studyTabCommentary" && prompt && (
            <View style={s.row}>
              <Text style={s.emphasis}>本章导读 · 加利利</Text>
              <Text selectable style={s.body}>
                {prompt}
              </Text>
            </View>
          )}
          {failed ? (
            <Pressable style={s.button} onPress={() => setRetry((n) => n + 1)}>
              <Text>
                {t(locale, "reader.studyLoadError")} · {t(locale, "reader.retry")}
              </Text>
            </Pressable>
          ) : !rows ? (
            <ActivityIndicator color="#12685e" />
          ) : rows.length === 0 ? (
            <Text style={s.caption}>{t(locale, "reader." + empty)}</Text>
          ) : (
            rows.map((row, i) => (
              <Pressable key={i} style={s.row} disabled={!row.open} onPress={row.open}>
                <Text style={s.emphasis}>{row.label}</Text>
                <Text selectable style={s.body}>
                  {row.text}
                </Text>
              </Pressable>
            ))
          )}
          {tab === "library" && <LinkImport onJump={onJump} />}
          {tab === "studyTabCrossrefs" && (
            <Text style={s.caption}>CUVS · OpenBible.info · CC BY · 2016</Text>
          )}
          {tab === "studyTabCommentary" && (
            <View style={s.context}>
              <Text style={s.emphasis}>{t(locale, "reader.context")}</Text>
              {nearby.map((v) => (
                <Pressable key={v.verse} style={s.row} onPress={() => onVerse(v.verse)}>
                  <Text style={[s.body, v.verse === verse && s.emphasis]}>
                    {v.verse} {v.text}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

function LinkImport({ onJump }: Pick<Props, "onJump">) {
  const { locale } = useLocale();
  const lang = locale === "zh-CN" ? "zh" : locale;
  const [input, setInput] = useState("");
  const ref = weDevoteReference(input);
  const [valid, setValid] = useState<string | null>();
  useEffect(() => {
    let active = true;
    setValid(undefined);
    if (!ref) return;
    const p = parseRef(ref)!;
    void bundledChapter(p.book, p.chapter)
      .then((data) => {
        if (active)
          setValid(!p.verseStart || data.verses.some((v) => v.verse === p.verseStart) ? ref : null);
      })
      .catch(() => {
        if (active) setValid(null);
      });
    return () => {
      active = false;
    };
  }, [ref]);
  const target = valid && valid === ref ? parseRef(valid) : null;
  return (
    <View style={s.context}>
      <Text style={s.caption}>{t(locale, "reader.study.pasteLink")}</Text>
      <TextInput
        value={input}
        onChangeText={setInput}
        style={[s.body, s.row]}
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel={t(locale, "reader.study.pasteLink")}
        placeholder="https://wd.bible/…"
        placeholderTextColor="#596965"
      />
      {target && (
        <Pressable
          style={s.button}
          onPress={() => onJump(target.book, target.chapter, target.verseStart ?? 1)}
        >
          <Text style={s.emphasis}>
            {getBook(target.book)?.name[lang]} {target.chapter}
            {target.verseStart ? ":" + target.verseStart : ""} ›
          </Text>
        </Pressable>
      )}
      {!!input.trim() && (!ref || valid === null) && (
        <Text style={s.caption}>{t(locale, "reader.study.badLink")}</Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  topics: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginVertical: 10 },
  topic: { borderRadius: 10, paddingHorizontal: 7, backgroundColor: "#eaf2ef", flexGrow: 1 },
  selected: { backgroundColor: "#12685e" },
  root: { flex: 1, backgroundColor: "#fffdf8" },
  header: {
    flexDirection: "row",
    paddingHorizontal: 10,
    paddingTop: 16,
    alignItems: "center",
    backgroundColor: "#eaf2ef",
  },
  button: { minHeight: 46, minWidth: 44, justifyContent: "center", alignItems: "center" },
  title: { fontSize: 21, fontWeight: "700", color: "#153d35" },
  quote: { maxHeight: "25%", flexGrow: 0, backgroundColor: "#eaf2ef" },
  quoteText: {
    fontSize: 19,
    lineHeight: 32,
    paddingHorizontal: 22,
    paddingTop: 6,
    paddingBottom: 20,
    color: "#18322c",
  },
  tabs: {
    flexDirection: "row",
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderColor: "#dde6e1",
  },
  active: { borderBottomWidth: 3, borderColor: "#12685e" },
  caption: { fontSize: 14, lineHeight: 22, color: "#596965" },
  emphasis: { color: "#12685e", fontSize: 15, fontWeight: "600", lineHeight: 24 },
  row: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: "#c6d7cf", paddingVertical: 13 },
  body: { fontSize: 17, lineHeight: 30, color: "#18322c", marginTop: 6 },
  content: { paddingHorizontal: 22, paddingTop: 12, paddingBottom: 52 },
  context: { paddingTop: 24 },
  dim: { opacity: 0.3 },
});
