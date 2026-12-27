import { useStudyClips } from "../../src/StudyClips";
import { randomUUID as draftId } from "expo-crypto";
import { comparisonKey } from "../../src/study-owner";
import { studyVault } from "../../src/study-vault";
import { verseOffset } from "../../src/verse-offset";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Text,
  View,
  StyleSheet,
  ScrollView,
  Pressable,
  ActivityIndicator,
  Linking,
  TextInput,
} from "react-native";
import { useLocalSearchParams } from "expo-router";
import {
  adjacentChapter,
  buildPartnerDeepLink,
  formatVerseNumLabel,
  getBook,
  isPartnerId,
  listBooks,
  listDownloadableCorpusCatalog,
  listTranslations,
  type DownloadableCorpusPack,
  type InstalledTranslationSummary,
  type TranslationMeta,
} from "@logoshome/bible";
import { t, VerseTap } from "@logoshome/shared";
import { api, getApiBase, getToken, hydrateToken } from "../../src/api";
import { bibleLocalDb, installDownloadedPack, readLocalChapter } from "../../src/bible-local-db";
import { PaperLayer, PaperSettings, useReaderPattern } from "../../src/ReaderPaper";
import { NativeSources } from "../../src/PersonalBooks";
import { StudySheet } from "../../src/StudySheet";
import { useLocale } from "../../src/locale";
import { decryptJson, encryptJson } from "../../src/note-crypto";
import {
  loadReaderSkin,
  READER_SKIN_IDS,
  readerSkinPalette,
  saveReaderSkin,
  type ReaderSkinId,
} from "../../src/reader-skins";
import { humanizeStatus } from "../../src/status";

type ChapterPayload = {
  translationId: string;
  book: string;
  chapter: number;
  verses: { verse: number; verseEnd?: number; text: string }[];
  source: string;
};

type ExternalChapter = {
  external: true;
  url: string;
  meta: TranslationMeta;
  sso?: boolean;
};

type ChapterResponse = ChapterPayload | ExternalChapter;

type AnnotationRow = {
  id: string;
  kind: string;
  book: string;
  chapter: number;
  verseStart: number | null;
  color: string | null;
  ciphertext?: string;
  iv?: string;
  notePreview?: string;
};

function bookLocaleKey(lang: string): "zh" | "en" | "ja" {
  if (lang.startsWith("zh")) return "zh";
  if (lang.startsWith("ja")) return "ja";
  return "en";
}

function isExternalChapter(data: ChapterResponse): data is ExternalChapter {
  return "external" in data && data.external === true;
}

export default function BibleScreen() {
  const { locale } = useLocale();
  const routeParams = useLocalSearchParams<{
    book?: string;
    chapter?: string;
    verse?: string;
  }>();
  const translations = listTranslations({ offlineCapableOnly: true, availableOnly: true });
  const books = useMemo(() => listBooks(), []);
  /** Boot default: 和合本 whole-Bible (complete corpus only). */
  const [translationId, setTranslationId] = useState("cuvs");
  const [bookId, setBookId] = useState("John");
  const [chapterNum, setChapterNum] = useState(1);
  const [verses, setVerses] = useState<{ verse: number; verseEnd?: number; text: string }[]>([]);
  const [panel, setPanel] = useState<"books" | "chapters" | "type" | "translations" | null>(null);
  const [pickerBook, setPickerBook] = useState(bookId);
  const [revision, setRevision] = useState(0);
  const scroll = useRef<ScrollView>(null);
  const tap = useRef(new VerseTap()).current;
  const notesY = useRef(0);
  const [loadedPlace, setLoadedPlace] = useState("");
  const [jumpId, setJumpId] = useState(0);
  const pending = useRef<{ place: string; verse: number } | null>(null);
  const proseTop = useRef(0);
  const goTo = useCallback(
    (book: string, chapter: number, verse: number | null = null) => {
      tap.cancel();
      setStudying(false);
      setBookId(book);
      setChapterNum(chapter);
      pending.current = verse ? { place: book + "." + chapter, verse } : null;
      if (verse) setJumpId((n) => n + 1);
      setSelectedVerse(verse);
      setPanel(null);
      scroll.current?.scrollTo({ y: 0, animated: false });
    },
    [tap],
  );
  const [external, setExternal] = useState<ExternalChapter | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedVerse, setSelectedVerse] = useState<number | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string,string>>({});
  const [annMsg, setAnnMsg] = useState<string | null>(null);
  const [annBusy, setAnnBusy] = useState(false);
  const [annotations, setAnnotations] = useState<AnnotationRow[]>([]);
  const [fontSize, setFontSize] = useState(18);
  const [lineHeight, setLineHeight] = useState(1.65);
  const [serif, setSerif] = useState(true);
  const [preset, setPreset] = useState<"compact" | "comfortable" | "spacious">("comfortable");
  const [readerSkin, setReaderSkin] = useState<ReaderSkinId>("default");

  const [showCatalog, setShowCatalog] = useState(false);
  const [installedByTid, setInstalledByTid] = useState<Record<string, InstalledTranslationSummary>>(
    {},
  );
  const [downloadingTid, setDownloadingTid] = useState<string | null>(null);
  const corpusCatalog = useMemo(() => listDownloadableCorpusCatalog(), []);
  const paper = useReaderPattern();
  const skinPalette = readerSkinPalette(readerSkin);

  const refreshInstalledCorpus = useCallback(async () => {
    try {
      const rows = await bibleLocalDb.listInstalled();
      const map: Record<string, InstalledTranslationSummary> = {};
      for (const row of rows) map[row.translationId] = row;
      setInstalledByTid(map);
    } catch {
      setInstalledByTid({});
    }
  }, []);

  useEffect(() => {
    const rawBook = typeof routeParams.book === "string" ? routeParams.book : null;
    const rawChapter = typeof routeParams.chapter === "string" ? routeParams.chapter : null;
    const rawVerse = typeof routeParams.verse === "string" ? routeParams.verse : null;
    if (!rawBook && !rawChapter) return;
    const book = getBook(rawBook ?? bookId);
    const chapter = Number(rawChapter ?? 1);
    if (!book || !Number.isInteger(chapter) || chapter < 1 || chapter > book.chapters) return;
    const verse = Number(rawVerse);
    goTo(book.id, chapter, Number.isInteger(verse) && verse > 0 ? verse : null);
  }, [routeParams.book, routeParams.chapter, routeParams.verse]);

  useEffect(() => {
    if (!showCatalog) return;
    void refreshInstalledCorpus();
  }, [showCatalog, refreshInstalledCorpus]);

  useEffect(() => {
    void loadReaderSkin().then(setReaderSkin);
  }, []);

  function applyPreset(id: "compact" | "comfortable" | "spacious") {
    const presets = {
      compact: { fontSize: 15, lineHeight: 1.35, serif: false },
      comfortable: { fontSize: 18, lineHeight: 1.65, serif: true },
      spacious: { fontSize: 22, lineHeight: 2.0, serif: true },
    } as const;
    const p = presets[id];
    setPreset(id);
    setFontSize(p.fontSize);
    setLineHeight(p.lineHeight);
    setSerif(p.serif);
  }
  const apiBase = getApiBase();
  const studyLang = bookLocaleKey(locale);
  const bookNameLocale = studyLang;
  const [studying, setStudying] = useState(false);
  const clips = useStudyClips(studying);
  const currentBook = getBook(bookId) ?? books.find((b) => b.id === "John") ?? books[0];
  const picked = getBook(pickerBook) ?? currentBook;
  const chapterOptions = Array.from({ length: picked?.chapters ?? 1 }, (_, i) => i + 1);
  const ref = `${bookId}.${chapterNum}`;
  // Keep unsent text with the verse it belongs to, even while comparing passages.
  const noteKey = [translationId, ref, selectedVerse].join(".");
  const noteText = noteDrafts[noteKey] ?? "";
  const setNoteText = (text: string) => setNoteDrafts(rows => ({ ...rows, [noteKey]: text }));

  const annotationRequest = useRef(0);
  const activeTranslationId = useRef(translationId);
  activeTranslationId.current = translationId;
  const refreshAnnotations = useCallback(async () => {
    if (translationId !== activeTranslationId.current) return;
    const request = ++annotationRequest.current;
    await hydrateToken();
    if (!getApiBase() || !getToken()) {
      if (annotationRequest.current === request) setAnnotations([]);
      return;
    }
    try {
      const res = await api<{ annotations: AnnotationRow[] }>(
        `/v1/annotations?translation=${encodeURIComponent(translationId)}`,
      );
      const rows = res.annotations ?? [];
      const enriched: AnnotationRow[] = [];
      for (const row of rows) {
        let notePreview: string | undefined;
        if (row.kind === "note" && row.ciphertext && row.iv) {
          try {
            const payload = await decryptJson<{ text?: string }>(row.ciphertext, row.iv, "note");
            notePreview = payload.text?.trim() || undefined;
          } catch {
            notePreview = undefined;
          }
        }
        enriched.push({ ...row, notePreview });
      }
      if (annotationRequest.current === request) setAnnotations(enriched);
    } catch {
      if (annotationRequest.current === request) setAnnotations([]);
    }
  }, [translationId]);

  useEffect(() => {
    setAnnotations([]);
    void refreshAnnotations();
  }, [refreshAnnotations]);

  useEffect(() => {
    setLoadedPlace("");
    setVerses([]);
    setExternal(null);
    setError(null);
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const local = await readLocalChapter(translationId, bookId, chapterNum);
        if (cancelled) return;
        if (local) {
          setLoadedPlace(bookId + "." + chapterNum);
          setVerses(local.verses);
          return;
        }
        if (!apiBase) throw new Error("api_base_required");
        const data = await api<ChapterResponse>(
          `/v1/bible/chapter?translation=${encodeURIComponent(translationId)}&ref=${encodeURIComponent(ref)}`,
        );
        if (cancelled) return;
        if (isExternalChapter(data)) setExternal(data);
        else {
          setLoadedPlace(bookId + "." + chapterNum);
          setVerses(data.verses);
        }
      } catch {
        if (!cancelled) setError(t(locale, "reader.studyLoadError"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [apiBase, translationId, ref, locale, bookId, chapterNum, revision]);

  function openExternalPartner() {
    if (!external) return;
    const partner = external.meta.ssoFlag;
    const href =
      partner && isPartnerId(partner)
        ? buildPartnerDeepLink(partner, ref)
        : external.url;
    void Linking.openURL(href);
  }

  async function requireAuth(): Promise<boolean> {
    await hydrateToken();
    if (!getApiBase()) {
      setAnnMsg("api_base_required");
      return false;
    }
    if (!getToken()) {
      setAnnMsg("login_required");
      return false;
    }
    return true;
  }

  async function addBookmark() {
    setAnnBusy(true);
    setAnnMsg(null);
    try {
      if (!(await requireAuth())) return;
      const verse = selectedVerse ?? 1;
      const { ciphertext, iv } = await encryptJson({ kind: "bookmark" }, "bookmark");
      await api("/v1/annotations", {
        method: "POST",
        body: JSON.stringify({
          translationId,
          ref: { book: bookId, chapter: chapterNum, verseStart: verse },
          kind: "bookmark",
          ciphertext,
          iv,
        }),
      });
      setAnnMsg("saved");
      await refreshAnnotations();
    } catch (e) {
      setAnnMsg(e instanceof Error ? e.message : "error");
    } finally {
      setAnnBusy(false);
    }
  }

  async function addHighlight(color: string) {
    setAnnBusy(true);
    setAnnMsg(null);
    try {
      if (!(await requireAuth())) return;
      const verse = selectedVerse ?? 1;
      const { ciphertext, iv } = await encryptJson({ kind: "highlight", color }, "highlight");
      await api("/v1/annotations", {
        method: "POST",
        body: JSON.stringify({
          translationId,
          ref: { book: bookId, chapter: chapterNum, verseStart: verse, verseEnd: verse },
          kind: "highlight",
          color,
          ciphertext,
          iv,
        }),
      });
      setAnnMsg("saved");
      await refreshAnnotations();
    } catch (e) {
      setAnnMsg(e instanceof Error ? e.message : "error");
    } finally {
      setAnnBusy(false);
    }
  }

  async function storeVerseDraft() {
    if (selectedVerse == null || !noteText.trim()) return;
    setAnnBusy(true);
    try {
      const vault = studyVault(await comparisonKey());
      if (!vault) {
        setAnnMsg("login_required");
        return;
      }
      const revision = draftId();
      await vault.remember([
        {
          id: "draft." + revision,
          revision,
          updatedAt: Date.now(),
          translationId,
          ref: { book: bookId, chapter: chapterNum, verse: selectedVerse, end: selectedVerse },
          text: noteText,
          journalId: [
            "verse",
            translationId,
            bookId,
            chapterNum,
            selectedVerse,
            selectedVerse,
          ].join("."),
        },
      ]);
      setAnnMsg("已加密保存到书房的研经手记");
    } catch {
      setAnnMsg("未保存，请检查设备空间。");
    } finally {
      setAnnBusy(false);
    }
  }

  async function saveNote() {
    setAnnBusy(true);
    setAnnMsg(null);
    try {
      if (!(await requireAuth())) return;
      if (selectedVerse == null || !noteText.trim()) return;
      const { ciphertext, iv } = await encryptJson({ text: noteText.trim() }, "note");
      const vault = studyVault(await comparisonKey());
      const receipt = await api<{ id: string }>("/v1/annotations", {
        method: "POST",
        body: JSON.stringify({
          translationId,
          ref: {
            book: bookId,
            chapter: chapterNum,
            verseStart: selectedVerse,
            verseEnd: selectedVerse,
          },
          kind: "note",
          ciphertext,
          iv,
        }),
      });
      if (receipt.id)
        await vault
          ?.remember([
            {
              id: receipt.id,
              text: noteText.trim(),
              updatedAt: Date.now(),
              translationId,
              ref: { book: bookId, chapter: chapterNum, verse: selectedVerse, end: selectedVerse },
            },
          ])
          .catch(() => {});
      setNoteDrafts((rows) => (rows[noteKey] === noteText ? { ...rows, [noteKey]: "" } : rows));
      setAnnMsg("saved");
      await refreshAnnotations();
    } catch (e) {
      setAnnMsg(e instanceof Error ? e.message : "error");
    } finally {
      setAnnBusy(false);
    }
  }

  async function deleteAnnotation(id: string) {
    setAnnBusy(true);
    setAnnMsg(null);
    try {
      if (!(await requireAuth())) return;
      const vault = studyVault(await comparisonKey());
      await api(`/v1/annotations/${id}`, { method: "DELETE" });
      await vault?.forget(id);
      setAnnMsg("deleted");
      await refreshAnnotations();
    } catch (e) {
      setAnnMsg(e instanceof Error ? e.message : "error");
    } finally {
      setAnnBusy(false);
    }
  }

  async function downloadCorpusPack(targetTid = translationId) {
    if (!apiBase) {
      setAnnMsg("api_base_required");
      return;
    }
    setAnnBusy(true);
    setDownloadingTid(targetTid);
    setAnnMsg(null);
    try {
      let after: string | null = null;
      let installedTotal = 0;
      let pages = 0;
      let finished = false;
      while (!finished) {
        const qs = "scope=full&limit=100" + (after ? `&after=${encodeURIComponent(after)}` : "");
        type PackPage = {
          chapters: {
            book: string;
            chapter: number;
            verses: { verse: number; verseEnd?: number; text: string }[];
          }[];
          source?: string;
          done?: boolean;
          nextAfter?: string | null;
          totalChapterKeys?: number;
        };
        const pack: PackPage = await api(
          `/v1/bible/corpus-download/${encodeURIComponent(targetTid)}?${qs}`,
        );
        if (pack.source === "demo" || (!pack.chapters?.length && pages === 0)) {
          setAnnMsg("corpus_download_empty");
          return;
        }
        if (pack.chapters?.length) {
          const { installed } = await installDownloadedPack(targetTid, pack.chapters);
          installedTotal += installed;
        }
        pages += 1;
        setAnnMsg(
          `corpus_installed:${installedTotal}${pack.totalChapterKeys ? `/${pack.totalChapterKeys}` : ""}`,
        );
        if (pack.done !== false || !pack.nextAfter) {
          finished = true;
        } else {
          after = pack.nextAfter;
        }
      }
      await refreshInstalledCorpus();
      // Let the current chapter effect own updates, even if the reader navigated mid-download.
      setRevision((value) => value + 1);
    } catch (e) {
      setAnnMsg(e instanceof Error ? e.message : "error");
    } finally {
      setAnnBusy(false);
      setDownloadingTid(null);
    }
  }

  function catalogModeLabel(mode: DownloadableCorpusPack["installMode"]): string {
    if (mode === "boot") return t(locale, "reader.corpusCatalogBoot");
    if (mode === "download") return t(locale, "reader.corpusCatalogDownload");
    return t(locale, "reader.corpusCatalogExternal");
  }

  const externalLabel =
    external?.meta.ssoFlag === "endao"
      ? t(locale, "reader.external.endao")
      : t(locale, "reader.external.weread");

  const [localNotes, showLocal] = useState<AnnotationRow[]>([]);
  useEffect(() => {
    let current = true;
    showLocal([]);
    if (studying) return;
    void comparisonKey()
      .then(async (scope) => {
        const entries = (await studyVault(scope)?.list()) ?? [];
        const sameAccount = scope === (await comparisonKey());
        if (!current || !sameAccount) return;
        showLocal(
          entries
            .filter((n) => !n.revision && n.translationId === translationId && n.ref)
            .map((n) => ({
              id: n.id,
              kind: "note",
              book: n.ref!.book,
              chapter: n.ref!.chapter,
              verseStart: n.ref!.verse,
              color: null,
              notePreview: n.text,
            })),
        );
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [studying, translationId, annotations]);
  const chapterAnnotations = annotations
    .filter((a) => a.book === bookId && a.chapter === chapterNum)
    .map((a) =>
      a.kind === "note" && !a.notePreview ? (localNotes.find((n) => n.id === a.id) ?? a) : a,
    );
  for (const note of localNotes)
    if (
      note.book === bookId &&
      note.chapter === chapterNum &&
      !chapterAnnotations.some((a) => a.id === note.id)
    )
      chapterAnnotations.push(note);
  const passageTitle = `${currentBook?.name[bookNameLocale] ?? bookId} ${chapterNum}`;
  const prevCursor = useMemo(() => adjacentChapter(bookId, chapterNum, -1), [bookId, chapterNum]);
  const nextCursor = useMemo(() => adjacentChapter(bookId, chapterNum, 1), [bookId, chapterNum]);
  const activeTranslation = translations.find((tr) => tr.id === translationId);

  const highlightByVerse: Record<number, string> = {};
  const colors: Record<string, string> = {
    amber: "#f5d76e",
    mint: "#a8e6cf",
    rose: "#f8b4c4",
    sky: "#a8d8ea",
  };
  for (const row of chapterAnnotations) {
    if (row.kind !== "highlight" || !row.verseStart) continue;
    const raw = row.color ?? "amber";
    highlightByVerse[row.verseStart] = colors[raw] ?? (raw.startsWith("#") ? raw : "#f5d76e");
  }
  function changeTranslation(id: string) {
    setTranslationId(id);
    setShowCatalog(false);
    setPanel(null);
    setSelectedVerse(null);
  }
  return (
    <View style={[styles.root, { backgroundColor: skinPalette.readerBg }]}>
      <PaperLayer pattern={paper.pattern} night={readerSkin === "ink"} />
      <View style={styles.toolbar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t(locale, "reader.prevChapter")}
          style={[styles.tool, !prevCursor && styles.btnDisabled]}
          disabled={!prevCursor}
          testID="reader-prev-chapter"
          onPress={() => prevCursor && goTo(prevCursor.bookId, prevCursor.chapter)}
        >
          <Text style={styles.arrow}>‹</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t(locale, "reader.translations")}
          style={styles.tool}
          onPress={() => setPanel(panel === "translations" ? null : "translations")}
        >
          <Text style={styles.toolText} testID="reader-translation-label">
            {activeTranslation?.abbreviation ?? translationId}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          style={[styles.tool, { flex: 1 }]}
          onPress={() => {
            setPickerBook(bookId);
            setPanel(panel === "chapters" || panel === "books" ? null : "chapters");
          }}
        >
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={styles.passageTitle}
            testID="reader-passage-title"
          >
            {passageTitle} ⌄
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t(locale, "reader.typography")}
          style={styles.tool}
          onPress={() => setPanel(panel === "type" ? null : "type")}
        >
          <Text style={styles.toolText}>Aa</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t(locale, "reader.nextChapter")}
          style={[styles.tool, !nextCursor && styles.btnDisabled]}
          disabled={!nextCursor}
          testID="reader-next-chapter"
          onPress={() => nextCursor && goTo(nextCursor.bookId, nextCursor.chapter)}
        >
          <Text style={styles.arrow}>›</Text>
        </Pressable>
      </View>
      {panel && (
        <ScrollView key={panel} style={styles.panel} contentContainerStyle={styles.content}>
          {panel === "translations" && (
            <>
              <Text style={styles.label}>{t(locale, "reader.translations")}</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.pickerRow}
              >
                {translations.map((tr) => {
                  const active = tr.id === translationId;
                  return (
                    <Pressable
                      key={tr.id}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => changeTranslation(tr.id)}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {tr.name[locale] ?? tr.abbreviation}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
              {translationId === "cuvs" && (
                <Text style={styles.muted} testID="reader-corpus-hint">
                  {t(locale, "reader.localMode")} · 1,189{" "}
                  {t(locale, "reader.corpusCatalogChapters")}
                </Text>
              )}
              {annMsg && (
                <Text style={styles.annStatus}>{humanizeStatus(locale, annMsg) ?? annMsg}</Text>
              )}
              <View style={styles.annActions}>
                <Pressable
                  style={[styles.btn, styles.btnGhost, showCatalog && styles.chipActive]}
                  testID="reader-corpus-catalog-toggle"
                  onPress={() => setShowCatalog((v) => !v)}
                >
                  <Text style={[styles.btnGhostText, showCatalog && styles.chipTextActive]}>
                    {t(locale, "reader.corpusCatalog")}
                  </Text>
                </Pressable>
              </View>
              {showCatalog ? (
                <View style={styles.catalogPanel} testID="reader-corpus-catalog">
                  <Text style={styles.section}>{t(locale, "reader.corpusCatalog")}</Text>
                  {corpusCatalog.map((pack) => {
                    const installed = installedByTid[pack.translationId];
                    const busy = downloadingTid === pack.translationId;
                    const active = pack.translationId === translationId;
                    return (
                      <View
                        key={pack.translationId}
                        style={styles.catalogRow}
                        testID={`corpus-catalog-row-${pack.translationId}`}
                      >
                        <View style={styles.catalogMeta}>
                          <Text style={styles.catalogTitle}>
                            {pack.name[locale] ?? pack.translationId}
                            {active ? " · ★" : ""}
                          </Text>
                          <Text style={styles.muted}>
                            {catalogModeLabel(pack.installMode)}
                            {pack.installMode !== "external"
                              ? ` · ${t(locale, "reader.wholeBiblePack")}`
                              : ""}
                            {installed
                              ? ` · ${t(locale, "reader.corpusCatalogInstalled")} ${installed.chapterCount}`
                              : ""}
                          </Text>
                        </View>
                        <View style={styles.catalogActions}>
                          {pack.translationId !== "cuvs" && pack.installMode !== "external" ? (
                            <Pressable
                              style={[
                                styles.btn,
                                styles.btnGhost,
                                (busy || annBusy) && styles.btnDisabled,
                              ]}
                              disabled={busy || annBusy}
                              testID={`corpus-catalog-download-${pack.translationId}`}
                              onPress={() => void downloadCorpusPack(pack.translationId)}
                            >
                              <Text style={styles.btnGhostText}>
                                {busy
                                  ? t(locale, "reader.corpusCatalogDownloading")
                                  : t(locale, "reader.corpusDownloadFull")}
                              </Text>
                            </Pressable>
                          ) : null}
                          <Pressable
                            style={[styles.btn, styles.btnGhost]}
                            testID={`corpus-catalog-open-${pack.translationId}`}
                            onPress={() => {
                              changeTranslation(pack.translationId);
                            }}
                          >
                            <Text style={styles.btnGhostText}>
                              {t(locale, "reader.corpusCatalogOpen")}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    );
                  })}
                </View>
              ) : null}
            </>
          )}
          {panel === "books" &&
            (["ot", "nt"] as const).map((testament) => (
              <View key={testament}>
                <Text style={styles.label}>
                  {t(locale, testament === "ot" ? "reader.testamentOt" : "reader.testamentNt")}
                </Text>
                <View style={styles.grid}>
                  {books
                    .filter((b) => b.testament === testament)
                    .map((b) => (
                      <Pressable
                        key={b.id}
                        style={[styles.chip, b.id === pickerBook && styles.chipActive]}
                        onPress={() => {
                          setPickerBook(b.id);
                          setPanel("chapters");
                        }}
                      >
                        <Text
                          style={[styles.chipText, b.id === pickerBook && styles.chipTextActive]}
                        >
                          {b.name[bookNameLocale]}
                        </Text>
                      </Pressable>
                    ))}
                </View>
              </View>
            ))}
          {panel === "chapters" && (
            <>
              <Pressable
                style={[styles.btn, styles.btnGhost, { marginBottom: 12 }]}
                onPress={() => setPanel("books")}
              >
                <Text style={styles.btnGhostText}>
                  {t(locale, "reader.book")} · {picked?.name[bookNameLocale]} ⌄
                </Text>
              </Pressable>
              <View style={styles.grid}>
                {chapterOptions.map((n) => {
                  const active = pickerBook === bookId && n === chapterNum;
                  return (
                    <Pressable
                      key={n}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => goTo(pickerBook, n)}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>{n}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          )}
          {panel === "type" && (
            <>
              <Text style={styles.label}>{t(locale, "reader.typography")}</Text>
              <View style={styles.annActions}>
                {(
                  [
                    ["compact", "reader.presetCompact"],
                    ["comfortable", "reader.presetComfortable"],
                    ["spacious", "reader.presetSpacious"],
                  ] as const
                ).map(([id, key]) => (
                  <Pressable
                    key={id}
                    style={[styles.btn, styles.btnGhost, preset === id && styles.chipActive]}
                    onPress={() => applyPreset(id)}
                  >
                    <Text style={[styles.btnGhostText, preset === id && styles.chipTextActive]}>
                      {t(locale, key)}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.annActions}>
                <Pressable
                  style={[styles.btn, styles.btnGhost]}
                  onPress={() => setFontSize((s) => Math.max(14, s - 2))}
                >
                  <Text style={styles.btnGhostText}>A−</Text>
                </Pressable>
                <Pressable
                  style={[styles.btn, styles.btnGhost]}
                  onPress={() => setFontSize((s) => Math.min(28, s + 2))}
                >
                  <Text style={styles.btnGhostText}>A+</Text>
                </Pressable>
                <Pressable
                  style={[styles.btn, styles.btnGhost, serif && styles.chipActive]}
                  onPress={() => setSerif(true)}
                >
                  <Text style={[styles.btnGhostText, serif && styles.chipTextActive]}>
                    {t(locale, "reader.serif")}
                  </Text>
                </Pressable>
                <Pressable
                  style={[styles.btn, styles.btnGhost, !serif && styles.chipActive]}
                  onPress={() => setSerif(false)}
                >
                  <Text style={[styles.btnGhostText, !serif && styles.chipTextActive]}>
                    {t(locale, "reader.sans")}
                  </Text>
                </Pressable>
              </View>
              <Text style={styles.label}>{t(locale, "reader.skin")}</Text>
              <View style={styles.annActions}>
                {READER_SKIN_IDS.map((id) => (
                  <Pressable
                    key={id}
                    style={[styles.btn, styles.btnGhost, readerSkin === id && styles.chipActive]}
                    onPress={() => {
                      setReaderSkin(id);
                      void saveReaderSkin(id);
                    }}
                  >
                    <Text style={[styles.btnGhostText, readerSkin === id && styles.chipTextActive]}>
                      {t(locale, `reader.skin.${id}`)}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <PaperSettings
                {...paper}
                night={readerSkin === "ink"}
                backgroundColor={skinPalette.readerBg}
              />
              <Text style={styles.label}>
                {t(locale, "reader.lineHeight")}: {lineHeight.toFixed(2)}
              </Text>
              <View style={styles.annActions}>
                <Pressable
                  style={[styles.btn, styles.btnGhost]}
                  onPress={() =>
                    setLineHeight((h) => Math.max(1.2, Math.round((h - 0.1) * 100) / 100))
                  }
                >
                  <Text style={styles.btnGhostText}>LH−</Text>
                </Pressable>
                <Pressable
                  style={[styles.btn, styles.btnGhost]}
                  onPress={() =>
                    setLineHeight((h) => Math.min(2.4, Math.round((h + 0.1) * 100) / 100))
                  }
                >
                  <Text style={styles.btnGhostText}>LH+</Text>
                </Pressable>
              </View>
            </>
          )}
        </ScrollView>
      )}
      <ScrollView
        ref={scroll}
        style={{ flex: 1 }}
        contentContainerStyle={styles.content}
        onScrollBeginDrag={() => {
          pending.current = null;
          tap.cancel();
        }}
        onMomentumScrollBegin={() => tap.cancel()}
        scrollEventThrottle={32}
        onScroll={() => tap.scroll(Date.now())}
      >
        {loading && <ActivityIndicator color="#0f6b5c" />}
        {error && (
          <Pressable onPress={() => setRevision((n) => n + 1)}>
            <Text style={styles.error}>{error} ↻</Text>
          </Pressable>
        )}

        {external ? (
          <View style={styles.externalBlock}>
            <Text style={styles.muted}>
              {external.meta.name[locale] ?? external.meta.abbreviation}
            </Text>
            <Pressable style={[styles.btn, { marginTop: 12 }]} onPress={openExternalPartner}>
              <Text style={styles.btnText}>{externalLabel}</Text>
            </Pressable>
          </View>
        ) : (
          <View
            style={styles.proseBlock}
            testID="reader-prose"
            onLayout={(e) => { proseTop.current = e.nativeEvent.layout.y; }}
            onTouchStart={({ nativeEvent: e }) => {
              if (e.touches.length === 1) tap.start(e.pageX, e.pageY, Date.now());
              else tap.cancel();
            }}
            onTouchMove={({ nativeEvent: e }) =>
              e.touches.length === 1 ? tap.move(e.pageX, e.pageY) : tap.cancel()
            }
            onTouchCancel={() => tap.cancel()}
          >
            <Text
              key={jumpId + "-" + loadedPlace}
              onTextLayout={({ nativeEvent: { lines } }) => {
                const target = pending.current;
                if (!target || loadedPlace !== target.place) return;
                const y = verseOffset(verses, target.verse, lines, formatVerseNumLabel);
                if (y === null) return;
                requestAnimationFrame(() => {
                  if (pending.current !== target) return;
                  pending.current = null;
                  scroll.current?.scrollTo({
                    y: Math.max(0, proseTop.current + y - fontSize * lineHeight),
                    animated: false,
                  });
                });
              }}
              style={[
                styles.proseBody,
                {
                  fontSize,
                  lineHeight: fontSize * lineHeight,
                  fontFamily: serif ? "Georgia" : "Helvetica Neue",
                  color: skinPalette.verseColor,
                },
              ]}
            >
              {verses.map((v) => {
                const selected = selectedVerse === v.verse;
                const hl = highlightByVerse[v.verse];
                return (
                  <Text
                    key={v.verse}
                    suppressHighlighting
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={({ nativeEvent: e }) => {
                      if (e.pageX == null || tap.finish(e.pageX, e.pageY))
                        setSelectedVerse(selected ? null : v.verse);
                    }}
                    style={[
                      hl ? { backgroundColor: hl, color: "#1c2b2a" } : null,
                      selected ? styles.proseSelected : null,
                    ]}
                  >
                    <Text style={[styles.num, { color: skinPalette.verseNum }]}>
                      {formatVerseNumLabel(v.verse, v.verseEnd)}{" "}
                    </Text>
                    {v.text}{" "}
                  </Text>
                );
              })}
            </Text>
          </View>
        )}

        <View style={styles.chapterNav}>
          <Pressable
            style={[styles.btn, styles.btnGhost, !prevCursor && styles.btnDisabled]}
            disabled={!prevCursor}
            onPress={() => {
              if (!prevCursor) return;
              goTo(prevCursor.bookId, prevCursor.chapter);
            }}
          >
            <Text style={styles.btnGhostText}>{t(locale, "reader.prevChapter")}</Text>
          </Pressable>
          <Pressable
            style={[styles.btn, styles.btnGhost, !nextCursor && styles.btnDisabled]}
            disabled={!nextCursor}
            onPress={() => {
              if (!nextCursor) return;
              goTo(nextCursor.bookId, nextCursor.chapter);
            }}
          >
            <Text style={styles.btnGhostText}>{t(locale, "reader.nextChapter")}</Text>
          </Pressable>
        </View>

        {!external && (
          <View
            style={styles.annBlock}
            onLayout={(e) => {
              notesY.current = e.nativeEvent.layout.y;
            }}
          >
            <Text style={styles.section}>{t(locale, "reader.notesPanel")}</Text>
            <Text style={styles.muted}>
              {selectedVerse != null
                ? `${bookId} ${chapterNum}:${selectedVerse}`
                : t(locale, "reader.note")}
            </Text>
            <View style={styles.annActions}>
              <Pressable
                style={[styles.btn, styles.btnGhost, annBusy && styles.btnDisabled]}
                disabled={annBusy}
                onPress={() => void addBookmark()}
              >
                <Text style={styles.btnGhostText}>{t(locale, "reader.bookmark")}</Text>
              </Pressable>
            </View>
            <Text style={styles.label}>{t(locale, "reader.highlight")}</Text>
            <View style={styles.annActions}>
              {(
                [
                  { id: "amber", value: "#f5d76e" },
                  { id: "mint", value: "#a8e6cf" },
                  { id: "rose", value: "#f8b4c4" },
                  { id: "sky", value: "#a8d8ea" },
                ] as const
              ).map((c) => (
                <Pressable
                  key={c.id}
                  style={[
                    styles.swatch,
                    { backgroundColor: c.value },
                    annBusy && styles.btnDisabled,
                  ]}
                  disabled={annBusy}
                  onPress={() => void addHighlight(c.id)}
                  accessibilityLabel={`${t(locale, "reader.highlight")} ${c.id}`}
                />
              ))}
            </View>
            {selectedVerse != null && (
              <>
                {!studying && studyLang === "zh" && (
                  <NativeSources
                    key={noteKey}
                    at={{ book: bookId, chapter: chapterNum, verse: selectedVerse }}
                    append={(text) => setNoteText([noteText, text].filter(Boolean).join("\n\n"))}
                  />
                )}
                <TextInput
                  style={styles.noteInput}
                  multiline
                  value={noteText}
                  onChangeText={setNoteText}
                  placeholder={t(locale, "reader.note")}
                  placeholderTextColor="#8a9a98"
                />
                <Pressable
                  style={[styles.btn, { marginTop: 8 }, annBusy && styles.btnDisabled]}
                  disabled={annBusy || !noteText.trim()}
                  onPress={() => void saveNote()}
                >
                  <Text style={styles.btnText}>{t(locale, "reader.saveNote")}</Text>
                </Pressable>
                {studyLang === "zh" && (
                  <Pressable
                    style={[styles.btn, styles.btnGhost]}
                    disabled={annBusy || !noteText.trim()}
                    onPress={() => void storeVerseDraft()}
                  >
                    <Text style={styles.btnGhostText}>另存本机加密草稿</Text>
                  </Pressable>
                )}
              </>
            )}
            {annMsg && (
              <Text style={styles.annStatus}>{humanizeStatus(locale, annMsg) ?? annMsg}</Text>
            )}
            {chapterAnnotations.length > 0 && (
              <View style={{ marginTop: 12 }}>
                {chapterAnnotations.map((a) => (
                  <View key={a.id} style={styles.annItemRow}>
                    <Text style={styles.annItem}>
                      {a.kind} · {a.book} {a.chapter}:{a.verseStart ?? "?"}
                      {a.notePreview ? ` — ${a.notePreview}` : ""}
                    </Text>
                    {annotations.some((row) => row.id === a.id) && (
                      <Pressable
                        style={[
                          styles.btn,
                          styles.btnGhost,
                          styles.btnDelete,
                          annBusy && styles.btnDisabled,
                        ]}
                        disabled={annBusy}
                        onPress={() => void deleteAnnotation(a.id)}
                      >
                        <Text style={styles.btnGhostText}>
                          {locale.startsWith("zh")
                            ? "删除"
                            : locale.startsWith("ja")
                              ? "削除"
                              : "Delete"}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        {verses.length > 0 && (
          <Pressable
            style={styles.btn}
            onPress={() => {
              setSelectedVerse(selectedVerse ?? verses[0]!.verse);
              setStudying(true);
            }}
          >
            <Text style={styles.btnText}>
              {t(locale, "reader.study")} · {passageTitle}
            </Text>
          </Pressable>
        )}
      </ScrollView>
      {studying && selectedVerse != null && (
        <StudySheet
          clips={clips}
          draft={{
            translationId,
            text: noteText,
            edit: (text) => setNoteDrafts((rows) =>
              (rows[noteKey] ?? "") === noteText ? { ...rows, [noteKey]: text } : rows
            ),
          }}
          book={bookId}
          chapter={chapterNum}
          title={passageTitle}
          verses={verses}
          verse={selectedVerse}
          onVerse={setSelectedVerse}
          onClose={() => setStudying(false)}
          onJump={goTo}
        />
      )}
      {selectedVerse != null && !external && (
        <View style={styles.toolbar}>
          <Pressable
            style={[styles.tool, { flex: 1 }]}
            onPress={() => scroll.current?.scrollTo({ y: notesY.current })}
          >
            <Text style={styles.toolText}>
              {passageTitle}:{selectedVerse} · {t(locale, "reader.notesPanel")}
            </Text>
          </Pressable>
          <Pressable
            style={styles.tool}
            testID="reader-dock-study"
            onPress={() => setStudying(true)}
          >
            <Text style={styles.toolText}>{t(locale, "reader.study")}</Text>
          </Pressable>
          <Pressable style={styles.tool} onPress={() => setSelectedVerse(null)}>
            <Text style={styles.btnGhostText}>{t(locale, "reader.clearSelection")}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#f7f3ea" },
  content: { padding: 20, paddingBottom: 40 },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: "#faf8f3",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#d5d2c8",
  },
  tool: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 5,
  },
  toolText: { fontSize: 15, fontWeight: "600", color: "#0f6b5c" },
  arrow: { fontSize: 30, color: "#0f6b5c" },
  passageTitle: { fontSize: 18, fontWeight: "700", color: "#1c2b2a" },
  panel: { maxHeight: "55%", flexGrow: 0, backgroundColor: "#faf8f3" },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: 8, marginBottom: 12 },
  chapterNav: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 16,
  },
  muted: { marginTop: 4, color: "#5a6a68", marginBottom: 16 },
  label: { fontSize: 13, fontWeight: "600", color: "#5a6a68", marginBottom: 8 },
  section: { fontSize: 18, fontWeight: "600", color: "#1c2b2a", marginBottom: 8 },
  pickerRow: { marginBottom: 12, maxHeight: 44 },
  chip: {
    paddingHorizontal: 12,
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    backgroundColor: "#e8e2d4",
    marginRight: 8,
  },
  chipActive: { backgroundColor: "#0f6b5c" },
  chipText: { color: "#1c2b2a", fontWeight: "600", fontSize: 13 },
  chipTextActive: { color: "#fff" },
  error: { color: "#a33", marginBottom: 8 },
  proseBlock: {
    borderRadius: 8,
    paddingVertical: 4,
    marginBottom: 12,
  },
  proseBody: { textAlign: "justify" },
  proseSelected: { backgroundColor: "#cfeae4", color: "#133b32" },
  num: { color: "#0f6b5c", fontSize: 12, fontWeight: "600" },
  externalBlock: { marginBottom: 12 },
  btn: {
    backgroundColor: "#0f6b5c",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    alignSelf: "flex-start",
  },
  btnGhost: {
    backgroundColor: "#e8e2d4",
    marginRight: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  btnGhostText: { color: "#1c2b2a", fontWeight: "600" },
  btnDisabled: { opacity: 0.5 },
  btnText: { color: "#fff", fontWeight: "600" },
  annBlock: { marginTop: 20 },
  annActions: { flexDirection: "row", flexWrap: "wrap", marginBottom: 8 },
  noteInput: {
    minHeight: 72,
    borderWidth: 1,
    borderColor: "#cfc7b6",
    borderRadius: 8,
    padding: 10,
    color: "#1c2b2a",
    backgroundColor: "#fff",
    textAlignVertical: "top",
  },
  annStatus: { marginTop: 8, color: "#0f6b5c", fontWeight: "600" },
  annItemRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 6,
  },
  annItem: { flex: 1, color: "#5a6a68", fontSize: 13 },
  btnDelete: { marginRight: 0, paddingVertical: 6, paddingHorizontal: 10 },
  swatch: {
    width: 28,
    height: 28,
    borderRadius: 6,
    marginRight: 8,
    borderWidth: 1,
    borderColor: "#cfc7b6",
  },
  catalogPanel: {
    marginBottom: 16,
    padding: 12,
    borderRadius: 8,
    backgroundColor: "#efe9db",
  },
  catalogRow: {
    marginTop: 12,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#cfc7b6",
  },
  catalogMeta: { marginBottom: 8 },
  catalogTitle: { color: "#1c2b2a", fontWeight: "700", fontSize: 15 },
  catalogActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
