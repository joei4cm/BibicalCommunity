import { Clips, ClipButton, ClipPanel, type ClipDraft, type useStudyClips } from "./StudyClips";
import { PersonalBooks, useBooks, BookReaderModal } from "./PersonalBooks";
import { Parallel } from "./Parallel";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Linking,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  STUDY_PATHS,
  type Classic,
  type WordSelection,
  classicLabel,
  searchClassics,
  classicsForVerse,
  aquiferReader,
  aquiferKinds,
  aquiferMatches,
  type AquiferItem,
  studyCitations,
  studyNote,
  COMPARISON_LIMIT,
  pathsForVerse,
  normalizeStrongsId,
  type StudyPath,
  STUDY_ART,
  artForVerse,
  type StudyScene,
  type ParallelMode,
  STUDY_GUIDES,
  CHAPTER_GUIDES_ZH,
  bundledCommentaryLanguage,
  guideForVerse,
  strongClip,
  studySwipe,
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
import asset from "../assets/study-v4.db";
import { searchBundledText, bundledChapter, openBundledDatabase } from "./bundled-bible";
import { CompareButton, ComparisonPane, Pin, useComparison } from "./StudyComparison";
import { passageCard } from "./study-comparison";
import { VerseLens, WordReader } from "./StudyLens";
import { ClassicGrid, ClassicReader } from "./Classics";
import { OpenNotes, OpenArticle } from "./Aquifer";
import { useLocale } from "./locale";

import boat from "../../web/public/atlas/boat.jpg";
import bread from "../../web/public/atlas/bread.jpg";
import city from "../../web/public/atlas/city.jpg";
import dawn from "../../web/public/atlas/dawn.jpg";
import desert from "../../web/public/atlas/desert.jpg";
import lamp from "../../web/public/atlas/lamp.jpg";
import manger from "../../web/public/atlas/manger.jpg";
import pasture from "../../web/public/atlas/pasture.jpg";
import river from "../../web/public/atlas/river.jpg";
import seed from "../../web/public/atlas/seed.jpg";
import vine from "../../web/public/atlas/vine.jpg";
import well from "../../web/public/atlas/well.jpg";

const artAssets: Record<StudyScene["id"], number> = {
  boat,
  bread,
  city,
  dawn,
  desert,
  lamp,
  manger,
  pasture,
  river,
  seed,
  vine,
  well,
};

let database: ReturnType<typeof openBundledDatabase> | undefined;

function studyDatabase() {
  database ??= openBundledDatabase("study-v4.db", asset).catch((error) => {
    database = undefined;
    throw error;
  });
  return database;
}

async function searchWordIds(query: string) {
  const exact = normalizeStrongsId(query);
  if (exact) return [exact];
  const titles = STUDY_PATHS.filter((p) =>
    [...Object.values(p.title), ...(studyNote(p.title.en)?.aliases ?? [])].some(
      (name) => name.toLowerCase() === query.toLowerCase(),
    ),
  );
  const aliases = Object.keys(STRONGS_ZH).filter((id) => STRONGS_ZH[id]!.includes(query));
  const direct = aliases.filter((id) => STRONGS_ZH[id]!.split("，").includes(query));
  const rows = await (
    await studyDatabase()
  ).getAllAsync<{ id: string }>(
    "SELECT id FROM study WHERE kind='lexicon' AND (instr(lower(json_extract(payload,'$.lemma')),lower(?))>0 OR instr(lower(json_extract(payload,'$.translit')),lower(?))>0 OR instr(lower(json_extract(payload,'$.gloss')),lower(?))>0) ORDER BY lower(json_extract(payload,'$.lemma'))=lower(?) DESC LIMIT 8",
    query,
    query,
    query,
    query,
  );
  return [
    ...new Set([
      ...direct,
      ...titles.flatMap((p) => p.words),
      ...aliases,
      ...rows.map((row) => row.id),
    ]),
  ].slice(0, 8);
}

async function read<T>(kind: string, id: string): Promise<T | null> {
  const row = await (
    await studyDatabase()
  ).getFirstAsync<{ payload: string }>(
    "SELECT payload FROM study WHERE kind = ? AND id = ?",
    kind,
    id,
  );
  return row ? (JSON.parse(row.payload) as T) : null;
}

const shelf = aquiferReader(async <T,>(_part: string, key: string) => {
  const result = await read<T>("aquifer", key);
  if (!result) throw new Error("missing_aquifer_item");
  return result;
});

type Props = {
  clips: ReturnType<typeof useStudyClips>;
  draft: ClipDraft;
  book: string;
  chapter: number;
  verse: number;
  title: string;
  verses: { verse: number; verseEnd?: number; text: string }[];
  onVerse: (verse: number) => void;
  onJump: (book: string, chapter: number, verse: number) => void;
  onClose: () => void;
};
const tabs = [
  ["studyTabCommentary", "artComment"],
  ["studyTabDict", "lookup"],
  ["studyTabCrossrefs", "artRefs"],
  ["studyArt", "studyArt"],
  ["library", "library"],
] as const;
type Item = {
  entry?: AquiferItem;
  classic?: Classic;
  lexeme?: string;
  label: string;
  text: string;
  citation?: string;
  commentRange?: string;
  strong?: { id: string; entry: StrongsEntry };
  open?: () => void;
};

export function StudySheet(props: Props) {
  const { locale } = useLocale();
  return (
    <Clips.Provider value={locale === "zh-CN" ? props.clips : null}>
      <StudyContent {...props} />
    </Clips.Provider>
  );
}

function StudyContent(props: Props) {
  const { locale } = useLocale();
  const lang = locale === "zh-CN" ? "zh" : locale;
  const { book, chapter, verse, title, verses, onVerse, onJump, onClose } = props;
  const index = verses.findIndex((v) => v.verse === verse);
  const [parallel, changeParallel] = useState<ParallelMode>(null);
  const [tab, setTab] = useState<(typeof tabs)[number][0]>("studyTabCommentary");
  const [rows, setRows] = useState<Item[]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const ref = [book, chapter, verse].join(".");
  const [raw, setRaw] = useState("");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(12);
  const [path, setPath] = useState<StudyPath>();
  const tray = useComparison();
  const personalShelf = useBooks(lang === "zh", {
    book,
    chapter,
    verse,
    end: verses[index]?.verseEnd,
  });
  const [article, setArticle] = useState<AquiferItem | Classic | WordSelection>();
  const [swipe] = useState(studySwipe);
  const pages = useRef<ScrollView>(null);
  const [organizing, organize] = useState(false);
  const reference = title + ":" + formatVerseNumLabel(verse, verses[index]?.verseEnd);
  const covered = tray.visible || !!article || organizing;
  const closeArticle = () => setArticle(undefined);
  function openArticle(item: AquiferItem | Classic | WordSelection) {
    Keyboard.dismiss();
    setArticle(item);
  }
  const citations = studyCitations(query);
  const background = path && lang === "zh" ? studyNote(path.title.en) : undefined;
  const suggestions = pathsForVerse(ref, verses[index]?.text ?? "", lang);
  const routes = STUDY_PATHS.filter((p) =>
    [
      ...Object.values(p.title),
      ...p.words,
      ...(studyNote(p.title.en)?.aliases ?? []),
      studyNote(p.title.en)?.summary ?? "",
    ].some((s) => s.toLowerCase().includes(query.toLowerCase())),
  );
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(raw.trim());
      setLimit(12);
    }, 180);
    return () => clearTimeout(timer);
  }, [raw]);
  useEffect(() => {
    setPath(undefined);
  }, [ref]);
  const sections = studySections(book, chapter, verses);
  const section = sections.find((row) => row.start <= verse && row.end >= verse);
  const [outline, setOutline] = useState(false);
  const prompt = lang === "zh" ? CHAPTER_GUIDES_ZH[book + "." + chapter] : undefined;
  const relatedArt = artForVerse(book, chapter, verse);
  const [artChoice, setArtChoice] = useState<{ ref: string; scene: StudyScene | null }>();
  const scene = artChoice?.ref === ref ? artChoice.scene : (relatedArt ?? null);
  function chooseArt(scene: StudyScene | null) {
    setArtChoice({ ref, scene });
    setTab("studyArt");
  }
  const relatedGuide = guideForVerse(ref);
  const [choice, setChoice] = useState<{ ref: string; index: number }>();
  const guide =
    (choice?.ref === ref && STUDY_GUIDES[choice.index]) || relatedGuide || STUDY_GUIDES[0]!;
  useEffect(() => {
    let live = true;
    setFailed(false);
    setRows(undefined);
    async function load(): Promise<Item[]> {
      if (tab === "studyArt") return scene ? preview(scene.refs) : [];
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
          commentRange: entry.verse
            ? ":" + formatVerseNumLabel(entry.verse, entry.verses?.at(-1))
            : "",
          label:
            t(locale, "reader.mhccCredit") +
            " · " +
            t(locale, "reader.mhcc." + bundledCommentaryLanguage(entry.text)),
          text: entry.text.replace(/\*([^*\n]+)\*/g, "$1 "),
        }));
      }
      if (tab === "studyTabDict") {
        if (path) return preview(path.refs);
        const requested = studyCitations(query);
        if (requested.length > COMPARISON_LIMIT)
          return [{ label: t(locale, "reader.compareFull"), text: "" }];
        if (requested.length) {
          const cards = await preview(requested);
          return cards.length === requested.length
            ? cards
            : [{ label: t(locale, "reader.compareInvalid"), text: "" }];
        }
        const articles: Item[] = [];
        if (lang === "zh" && query) {
          const found = aquiferMatches(await shelf.catalog(), query);
          const browse = Object.values(aquiferKinds).includes(query);
          const size = browse ? limit : Math.max(3, limit - 9);
          const articleLimit = Math.max(5, size);
          for (const item of found.slice(0, articleLimit))
            articles.push({
              label: item.title + "    ›",
              text: aquiferKinds[item.kind] + " · Aquifer",
              entry: item,
              open: () => openArticle(item),
            });
          if (found.length > articleLimit)
            articles.push({
              label: "更多中文资料 · " + found.length + " ›",
              text: "",
              open: () => setLimit((n) => n + 12),
            });
          if (browse) return articles;
          const hits = await shelf.search(query);
          for (const [lexeme, lemma, gloss, codes] of hits.slice(0, size))
            articles.push({
              lexeme,
              label: lemma + " · " + codes.join(" · ") + "    ›",
              text: "UBS 原文释义 · " + gloss,
              open: () => openArticle({ lexeme }),
            });
          if (hits.length > size)
            articles.push({
              label: "更多原文释义 · " + hits.length + " ›",
              text: "",
              open: () => setLimit((n) => n + 12),
            });
          const classics = searchClassics(query);
          for (const classic of classics.slice(0, size))
            articles.push({
              classic,
              label: classic.title + "    ›",
              text: classicLabel(classic) + " · " + classic.section,
              open: () => openArticle(classic),
            });
          if (classics.length > size)
            articles.push({
              label: "更多教会经典 · " + classics.length + " ›",
              text: "",
              open: () => setLimit((n) => n + 12),
            });
        }
        const ids = query ? await searchWordIds(query) : await read<string[]>("words", ref);
        const words = await Promise.all(
          Array.from(new Set(ids ?? [])).map(async (id) => {
            const entry = await read<StrongsEntry>("lexicon", id);
            return entry
              ? [
                  {
                    strong: { id, entry },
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
        if (!query) return words.flat();
        const hits = await searchBundledText(query, limit + 1);
        if (!live) return [];
        const matches: Item[] = hits.slice(0, limit).map((v) => ({
          label: getBook(v.book)!.name[lang] + " " + v.chapter + ":" + v.verse + "    ›",
          text: v.text,
          citation: [v.book, v.chapter, v.verse].join("."),
          open: () => onJump(v.book, v.chapter, v.verse),
        }));
        if (hits.length > limit)
          matches.push({
            label: t(locale, "reader.lookupMore") + " ›",
            text: "",
            open: () => setLimit((count) => count + 12),
          });
        return [...articles, ...words.flat(), ...matches];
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
          const card = await passageCard(key, lang, bundledChapter);
          return card
            ? [
                {
                  label: card.label + "    ›",
                  text: card.text,
                  citation: card.key,
                  open: () => onJump(card.book, card.chapter, card.start),
                },
              ]
            : [];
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
  }, [
    tab,
    book,
    chapter,
    verse,
    ref,
    lang,
    locale,
    retry,
    onJump,
    guide,
    scene,
    path,
    query,
    limit,
  ]);

  const batch =
    tab === "library"
      ? guide.refs
      : tab === "studyArt"
        ? scene?.refs
        : tab === "studyTabDict"
          ? (path?.refs ??
            (query === raw.trim() &&
            citations.length > 1 &&
            rows?.length === citations.length &&
            rows.every((row) => row.citation)
              ? rows.map((row) => row.citation!)
              : undefined))
          : undefined;
  const nearby = verses.slice(Math.max(index - 2, 0), index + 3);
  const empty =
    tab === "studyTabDict"
      ? "studyEmptyDict"
      : tab === "studyTabCrossrefs"
        ? "studyEmptyCrossrefs"
        : "studyEmptyCommentary";
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={
        organizing
          ? () => organize(false)
          : tray.visible
            ? tray.close
            : article
              ? closeArticle
              : onClose
      }
    >
      <View style={s.root} testID="reader-study-panel">
        <View
          style={s.root}
          accessibilityElementsHidden={covered}
          importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
          pointerEvents={covered ? "none" : "auto"}
        >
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
              {reference}
            </Text>
            <Pressable
              style={s.button}
              accessibilityLabel={t(locale, "reader.nextVerse")}
              disabled={index < 0 || index >= verses.length - 1}
              onPress={() => onVerse(verses[index + 1]!.verse)}
            >
              <Text style={[s.title, index >= verses.length - 1 && s.dim]}>›</Text>
            </Pressable>
            <CompareButton tray={tray} />
            <Pressable
              style={s.button}
              onPress={onClose}
              accessibilityLabel={t(locale, "reader.closeStudy")}
            >
              <Text style={s.title}>×</Text>
            </Pressable>
          </View>
          <View style={s.quote}>
            <ScrollView
              key={ref}
              style={{ flex: 1 }}
              testID="study-passage"
              onTouchStart={({ nativeEvent: e }) =>
                swipe.start(e.touches.length === 1 ? e : undefined)
              }
              onTouchMove={({ nativeEvent: e }) =>
                swipe.move(e.touches.length === 1 ? e : undefined)
              }
              onTouchCancel={() => swipe.start(undefined)}
              onTouchEnd={({ nativeEvent: e }) => {
                const step = swipe.end(e.touches.length === 0 ? e : undefined);
                const next = verses[index + step];
                if (step && next) onVerse(next.verse);
              }}
            >
              <Text style={s.quoteText} selectable>
                {verses[index]?.text}
              </Text>
            </ScrollView>
            {lang === "zh" && (
              <View style={{ alignItems: "center", gap: 2, marginRight: 10 }}>
                <ClipButton
                  id="verse"
                  item={{
                    source: reference + " · " + props.draft.translationId.toUpperCase(),
                    text: verses[index]?.text ?? "",
                  }}
                />
                {props.clips.retry && !props.clips.rows.length && (
                  <Pressable
                    testID="clips-retry"
                    style={s.button}
                    onPress={() => props.clips.vault.refresh()}
                  >
                    <Text style={s.emphasis}>
                      {props.clips.status === "locked" ? "重试读取" : "重试保存"}
                    </Text>
                  </Pressable>
                )}
                {!!props.clips.rows.length && (
                  <Pressable
                    testID="clips-open"
                    accessibilityRole="button"
                    style={s.button}
                    onPress={() => {
                      Keyboard.dismiss();
                      organize(true);
                    }}
                  >
                    <Text style={s.emphasis}>
                      {props.clips.retry
                        ? "未保存"
                        : props.clips.status === "saving"
                          ? "保存中"
                          : "整理"}{" "}
                      {props.clips.rows.length}
                    </Text>
                  </Pressable>
                )}
              </View>
            )}
          </View>
          <View style={s.tabs}>
            {tabs.map(([id, label]) => (
              <Pressable
                key={id}
                testID={"study-tab-" + id}
                accessibilityRole="tab"
                accessibilityLabel={t(locale, "reader." + (id === "studyTabDict" ? "lookup" : id))}
                accessibilityState={{ selected: id === tab }}
                onPress={() => setTab(id)}
                style={[s.button, { flex: 1 }, id === tab && s.active]}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  style={[s.caption, id === tab && s.emphasis]}
                >
                  {t(locale, "reader." + label)}
                </Text>
              </Pressable>
            ))}
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            ref={pages}
            key={ref + tab + (tab === "studyArt" ? (scene?.id ?? "") : (path?.title.en ?? ""))}
            contentContainerStyle={s.content}
          >
            {personalShelf && (tab === "library" || tab === "studyTabCommentary") && (
              <PersonalBooks
                shelf={personalShelf}
                jump={onJump}
                library={tab === "library"}
                label={title + ":" + formatVerseNumLabel(verse, verses[index]?.verseEnd)}
              />
            )}
            {tab === "studyTabCommentary" && suggestions.length > 0 && (
              <View style={s.topics}>
                {suggestions.map((item) => (
                  <Pressable
                    key={item.title.en}
                    style={[s.topic, s.button]}
                    onPress={() => {
                      setPath(item);
                      setTab("studyTabDict");
                    }}
                  >
                    <Text style={s.emphasis}>{item.title[lang]} ›</Text>
                  </Pressable>
                ))}
              </View>
            )}
            {tab === "studyTabDict" &&
              (path ? (
                <View>
                  <Pressable
                    style={s.button}
                    testID="study-back"
                    onPress={() => setPath(undefined)}
                  >
                    <Text style={s.emphasis}>‹ {t(locale, "reader.lookup")}</Text>
                  </Pressable>
                  <Image source={artAssets[path.art]} style={s.painting} />
                  <Text style={s.title}>{path.title[lang]}</Text>
                  <Text style={s.body}>{path.question[lang]}</Text>
                  {background && (
                    <View style={s.annotation}>
                      <Text style={s.emphasis}>经文背景 · 加利利</Text>
                      <Text selectable style={s.body}>
                        {background.summary}
                      </Text>
                    </View>
                  )}
                </View>
              ) : (
                <>
                  <TextInput
                    style={[s.body, s.row]}
                    testID="study-query"
                    value={raw}
                    onChangeText={setRaw}
                    maxLength={256}
                    autoCapitalize="none"
                    accessibilityLabel={t(locale, "reader.lookup")}
                    placeholder={t(locale, "reader.lookupHint")}
                    placeholderTextColor="#526862"
                  />
                  {!raw.trim() && (
                    <Pressable
                      accessibilityRole="button"
                      testID="study-example"
                      style={s.example}
                      onPress={() =>
                        setRaw(lang === "zh" ? "约3:16–17；罗5:8" : "John 3:16–17; Rom 5:8")
                      }
                    >
                      <Text style={s.caption}>{t(locale, "reader.compareHint")}　↗</Text>
                    </Pressable>
                  )}
                  {lang === "zh" && !raw.trim() && (
                    <View style={s.topics}>
                      {Object.values(aquiferKinds).map((label) => (
                        <Pressable
                          style={[s.button, s.topic]}
                          accessibilityRole="button"
                          key={label}
                          onPress={() => setRaw(label)}
                        >
                          <Text style={s.emphasis}>{label}</Text>
                        </Pressable>
                      ))}
                    </View>
                  )}
                  {lang === "zh" && !raw.trim() && <ClassicGrid open={openArticle} />}
                  <ScrollView
                    horizontal
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={{ gap: 8, marginVertical: 10 }}
                  >
                    {routes.map((item) => (
                      <Pressable
                        key={item.title.en}
                        testID={"study-route-" + item.title.en}
                        onPress={() => setPath(item)}
                        style={{ width: 105 }}
                      >
                        <Image source={artAssets[item.art]} style={s.painting} />
                        <Text style={s.emphasis}>{item.title[lang]}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                  {!query && <Text style={s.caption}>{t(locale, "reader.studyDictVerse")}</Text>}
                </>
              ))}
            {tab === "studyTabCommentary" && section && (sections.length > 1 || section.title) && (
              <>
                <Pressable
                  style={s.row}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: outline }}
                  onPress={() => setOutline(!outline)}
                >
                  <Text style={s.emphasis}>
                    {t(locale, "reader.study.outline")} · {lang === "zh" && section.title} {chapter}
                    :{formatVerseNumLabel(section.start, section.end)} {outline ? "⌃" : "⌄"}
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
            {tab === "studyTabCommentary" && lang === "zh" && (
              <Parallel
                key={"parallel-" + ref}
                reader={shelf}
                book={book}
                chapter={chapter}
                verse={verse}
                end={verses[index]?.verseEnd}
                mode={parallel}
                change={changeParallel}
                go={(ch, v) => {
                  const i = verses.findIndex(
                    (row) => row.verse <= v && v <= (row.verseEnd ?? row.verse),
                  );
                  if (ch === chapter && i >= 0) onVerse(verses[i]!.verse);
                  else props.onJump(book, ch, v);
                }}
              />
            )}
            {tab === "studyTabCommentary" && lang === "zh" && (
              <OpenNotes
                reader={shelf}
                key={ref}
                book={book}
                chapter={chapter}
                verse={verse}
                end={verses[index]?.verseEnd}
                jump={onJump}
                open={openArticle}
              />
            )}
            {tab === "studyTabCommentary" && lang === "zh" && (
              <VerseLens
                key={"lens-" + ref}
                reader={shelf}
                book={book}
                chapter={chapter}
                verse={verse}
                end={verses[index]?.verseEnd}
                open={openArticle}
              />
            )}
            {tab === "studyTabCommentary" &&
              lang === "zh" &&
              classicsForVerse(ref).map((classic) => (
                <Pressable
                  key={classic.id}
                  accessibilityRole="button"
                  testID={"related-" + classic.id}
                  style={s.row}
                  onPress={() => openArticle(classic)}
                >
                  <Text style={s.caption}>{classicLabel(classic)}</Text>
                  <Text style={s.emphasis}>{classic.title} ›</Text>
                </Pressable>
              ))}
            {tab === "studyArt" && <ArtPanel scene={scene} choose={chooseArt} />}
            {tab === "studyTabCommentary" && relatedArt && (
              <Pressable
                accessibilityRole="button"
                style={[s.row, s.invite]}
                onPress={() => chooseArt(relatedArt)}
              >
                <Image source={artAssets[relatedArt.id]} style={s.thumbnail} />
                <View style={{ flex: 1 }}>
                  <Text style={s.caption}>
                    {t(locale, "reader.studyArt")} · {t(locale, "reader.study.readTogether")}
                  </Text>
                  <Text style={s.emphasis}>{relatedArt.title[lang]} ›</Text>
                </View>
              </Pressable>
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
            {batch && (
              <View style={s.batch}>
                <Text style={s.caption}>CUVS · {batch.length}</Text>
                <CompareButton tray={tray} items={batch} />
              </View>
            )}
            {tab === "studyTabDict" && !path && query !== raw.trim() ? (
              <ActivityIndicator />
            ) : tab === "studyArt" && !scene ? null : failed ? (
              <Pressable style={s.button} onPress={() => setRetry((n) => n + 1)}>
                <Text>
                  {t(locale, "reader.studyLoadError")} · {t(locale, "reader.retry")}
                </Text>
              </Pressable>
            ) : !rows ? (
              <ActivityIndicator color="#12685e" />
            ) : rows.length === 0 &&
              tab === "studyTabCommentary" &&
              lang === "zh" ? null : rows.length === 0 ? (
              <Text style={s.caption}>
                {tab === "studyTabDict"
                  ? query
                    ? routes.length
                      ? ""
                      : t(locale, "reader.searchEmpty")
                    : t(locale, "reader.lookupHint")
                  : t(locale, "reader." + empty)}
              </Text>
            ) : (
              rows.map((row, i) => (
                <View
                  key={row.citation ?? i}
                  style={[
                    s.row,
                    s.pair,
                    row.commentRange != null && {
                      flexDirection: "column",
                      alignItems: "stretch",
                    },
                  ]}
                >
                  <Pressable
                    style={row.commentRange == null ? { flex: 1 } : undefined}
                    disabled={!row.open}
                    onPress={row.open}
                    testID={
                      row.lexeme
                        ? "ubs-result-" + row.lexeme
                        : row.classic
                          ? "classic-result-" + row.classic.id
                          : row.entry
                            ? "aq-result-" + row.entry.id
                            : row.citation
                              ? "jump-" + row.citation
                              : undefined
                    }
                  >
                    <Text style={s.emphasis}>{row.label}</Text>
                    {!!row.text && (
                      <Text selectable={!row.open} style={s.body}>
                        {row.text}
                      </Text>
                    )}
                  </Pressable>
                  {row.commentRange != null && (
                    <ClipButton
                      id={"comment-" + i}
                      item={{
                        source: title + row.commentRange + " · " + row.label,
                        text: row.text,
                      }}
                    />
                  )}
                  {row.strong && (
                    <ClipButton
                      id={"strong-" + row.strong.id}
                      item={strongClip(row.strong.id, row.strong.entry)}
                    />
                  )}
                  {row.citation && <Pin tray={tray} item={row.citation} label={row.label} />}
                </View>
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
        {personalShelf && (
          <BookReaderModal
            shelf={personalShelf}
            label={title + ":" + formatVerseNumLabel(verse, verses[index]?.verseEnd)}
            verses={verses}
            verse={verse}
            select={onVerse}
          />
        )}
        {article &&
          ("lexeme" in article ? (
            <WordReader
              key={article.lexeme}
              selection={article}
              reader={shelf}
              jump={onJump}
              tray={tray}
              close={closeArticle}
            />
          ) : "series" in article ? (
            <ClassicReader
              key={article.id}
              item={article}
              choose={openArticle}
              close={closeArticle}
              jump={onJump}
              tray={tray}
            />
          ) : (
            <OpenArticle reader={shelf} item={article} jump={onJump} close={closeArticle} />
          ))}
        {tray.visible && <ComparisonPane tray={tray} current={ref} onJump={onJump} />}
        {organizing && (
          <ClipPanel
            library={() => {
              setTab("library");
              pages.current?.scrollTo({ y: 0, animated: false });
            }}
            label={reference}
            at={{ book, chapter, verse, end: verses[index]?.verseEnd }}
            draft={props.draft}
            vault={personalShelf?.journal}
            close={() => organize(false)}
          />
        )}
      </View>
    </Modal>
  );
}

function ArtPanel({
  scene,
  choose,
}: {
  scene: StudyScene | null;
  choose: (item: StudyScene | null) => void;
}) {
  const { locale } = useLocale();
  const lang = locale === "zh-CN" ? "zh" : locale;
  if (!scene)
    return (
      <>
        <Text style={s.caption}>
          {t(locale, "reader.artIndex")} · {t(locale, "reader.artNote")}
        </Text>
        <View style={s.gallery}>
          {STUDY_ART.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              style={{ width: "48%" }}
              onPress={() => choose(item)}
            >
              <Image source={artAssets[item.id]} style={s.painting} />
              <Text style={s.emphasis}>{item.title[lang]}</Text>
            </Pressable>
          ))}
        </View>
      </>
    );
  const index = STUDY_ART.indexOf(scene);
  const turn = (by: number) =>
    choose(STUDY_ART[(index + by + STUDY_ART.length) % STUDY_ART.length]!);
  return (
    <>
      <View style={s.artBar}>
        <Pressable
          accessibilityRole="button"
          style={[s.button, { flex: 1, alignItems: "flex-start" }]}
          onPress={() => choose(null)}
        >
          <Text style={s.emphasis}>{t(locale, "reader.artIndex")}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          style={s.button}
          accessibilityLabel={t(locale, "reader.artPrevious")}
          onPress={() => turn(-1)}
        >
          <Text style={s.title}>‹</Text>
        </Pressable>
        <Text style={s.caption}>
          {index + 1} / {STUDY_ART.length}
        </Text>
        <Pressable
          accessibilityRole="button"
          style={s.button}
          accessibilityLabel={t(locale, "reader.artNext")}
          onPress={() => turn(1)}
        >
          <Text style={s.title}>›</Text>
        </Pressable>
      </View>
      <Image source={artAssets[scene.id]} style={s.painting} />
      <Text style={[s.title, { marginTop: 10 }]}>{scene.title[lang]}</Text>
      <Text selectable style={[s.body, { marginBottom: 12 }]}>
        {scene.question[lang]}
      </Text>
      <Text style={s.caption}>
        {t(locale, "reader.study.readTogether")} · {t(locale, "reader.artNote")}
      </Text>
    </>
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
  example: { minHeight: 44, justifyContent: "center" },
  pair: { flexDirection: "row", alignItems: "flex-start", gap: 4 },
  annotation: { backgroundColor: "#edf3ee", padding: 12, borderRadius: 14, marginVertical: 10 },
  batch: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginVertical: 8,
  },
  artBar: { flexDirection: "row", alignItems: "center", marginBottom: 4 },
  invite: { flexDirection: "row", alignItems: "center", gap: 10 },
  thumbnail: { width: 90, height: 60, borderRadius: 9 },
  gallery: {
    flexDirection: "row",
    justifyContent: "space-between",
    flexWrap: "wrap",
    rowGap: 14,
    marginTop: 10,
  },
  painting: { width: "100%", aspectRatio: 1.5, borderRadius: 10 },
  topics: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginVertical: 10 },
  topic: { borderRadius: 10, paddingHorizontal: 7, backgroundColor: "#eaf2ef", flexGrow: 1 },
  selected: { backgroundColor: "#12685e" },
  root: { flex: 1, backgroundColor: "#fffdf8" },
  header: {
    flexDirection: "row",
    paddingHorizontal: 10,
    paddingTop: 8,
    alignItems: "center",
    backgroundColor: "#eaf2ef",
  },
  button: { minHeight: 40, minWidth: 44, justifyContent: "center", alignItems: "center" },
  title: { fontSize: 19, fontWeight: "700", color: "#153d35" },
  quote: {
    maxHeight: "28%",
    flexDirection: "row",
    alignItems: "center",
    flexGrow: 0,
    backgroundColor: "#eaf2ef",
  },
  quoteText: {
    fontSize: 19,
    lineHeight: 32,
    paddingHorizontal: 22,
    paddingTop: 6,
    paddingBottom: 8,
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
  row: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: "#c6d7cf", paddingVertical: 9 },
  body: { fontSize: 17, lineHeight: 30, color: "#18322c", marginTop: 6 },
  content: { paddingHorizontal: 22, paddingTop: 12, paddingBottom: 52 },
  context: { paddingTop: 24 },
  dim: { opacity: 0.3 },
});
