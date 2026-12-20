import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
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
  useEffect(() => {
    let live = true;
    setFailed(false);
    setRows(undefined);
    async function load(): Promise<Item[]> {
      if (tab === "library") {
        const sources = [
          ...(["weread", "endao"] as const).map((id) => ({
            title: t(locale, "reader.external." + id),
            url: buildPartnerDeepLink(id, ref),
          })),
          ...listStudyMaterials({ language: lang }),
        ];
        return sources.map((item) => ({
          label: item.title + " ↗",
          text: item.url.split("/")[2]!,
          open: () =>
            void Linking.openURL(item.url).catch(() => {
              if (live) setFailed(true);
            }),
        }));
      }
      if (tab === "studyTabCommentary") {
        const data = await read<CommentaryChapter>(
          "comments",
          bookNumberFromId(book) + "." + chapter,
        );
        if (!data) return [];
        return entriesForVerse(data, verse).map((entry) => ({
          label: t(locale, "reader.mhccCredit"),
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
  }, [tab, book, chapter, verse, ref, lang, locale, retry, onJump]);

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
        <ScrollView key={ref + tab} contentContainerStyle={s.content}>
          {tab === "library" && <Text style={s.caption}>{t(locale, "reader.outsideStudy")}</Text>}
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

const s = StyleSheet.create({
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
