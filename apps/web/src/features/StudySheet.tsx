import { ClipButton, ClipList, ClipPreview, ClipPanel, type ClipTarget } from "./StudyClips";
import { Parallel } from "./Parallel";
import { PersonalBooks } from "./PersonalBooks";
import { useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  classicsForVerse,
  artForVerse,
  pathsForVerse,
  type StudyScene,
  type ParallelMode,
  STUDY_COMMENTARIES,
  STUDY_SITES,
  STUDY_GUIDES,
  CHAPTER_GUIDES_ZH,
  bundledCommentaryLanguage,
  guideForVerse,
  studySwipe,
  studySections,
  weDevoteReference,
  bookNumberFromId,
  buildPartnerDeepLink,
  commentaryDisplayName,
  entriesForVerse,
  fetchCommentaryChapter,
  fetchCrossRefs,
  formatVerseNumLabel,
  listStudyMaterials,
  loadLocalMhccZh,
  relatedReadings,
  type CommentaryChapter,
  type CrossRefHit,
  type StudyCommentaryId,
} from "@logoshome/bible";
import { Icon, IconSearch, IconChevronLeft, IconChevronRight } from "../components/icons";
import { RefList, TrayButton } from "./StudyCompare";
import { VerseLens } from "./StudyLens";
import { VerseNotes } from "./Aquifer";
import { StudyLookup, type StudySelection } from "./StudyLookup";
import { offlineReferences, passage, readingLabel } from "../lib/reading";
import { copy, type ReadingLang } from "./reading-copy";
import { StudyArt, illustration } from "./StudyArt";
import "../styles/study.css";

type Verse = { verse: number; verseEnd?: number; text: string };
type StudyProps = {
  clipTarget?: ClipTarget;
  book: string;
  chapter: number;
  index: number;
  verses: Verse[];
  lang: ReadingLang;
  title: string;
  edition: string;
  online: boolean;
  localOnly: boolean;
  notes: { id: string; label: string; text: string }[];
  onJump: (book: string, chapter: number, verse?: number, end?: number) => void;
  onSelect: (index: number) => void;
  onWrite: () => void;
  onClose: () => void;
};
type Location = Pick<StudyProps, "book" | "chapter" | "lang" | "onJump"> & { verse: number };
const tabs = ["commentary", "dict", "crossrefs", "art", "library"] as const;

export function StudySheet(props: StudyProps) {
  const { book, chapter, index, lang, verses, onSelect, onClose, localOnly, online } = props;
  const { t } = useTranslation();
  const r = copy(lang);
  const [parallel, changeParallel] = useState<ParallelMode>(null);
  const [tab, setTab] = useState<(typeof tabs)[number]>("commentary");

  const [guideChoice, setGuideChoice] = useState<{ verse: number; id: string }>();
  const [expanded, setExpanded] = useState(false);
  const [source, setSource] = useState<StudyCommentaryId>("mhcc-zh");
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const lines = useRef<HTMLDivElement>(null);
  const current = verses[index];
  const verse = current?.verse ?? 1;
  const sections = useMemo(() => studySections(book, chapter, verses), [book, chapter, verses]);
  const section = sections.find((row) => verse >= row.start && verse <= row.end);
  const prompt = lang === "zh" ? CHAPTER_GUIDES_ZH[book + "." + chapter] : undefined;
  const relatedGuide = guideForVerse([book, chapter, verse].join("."));
  const location = { book, chapter, verse, lang, onJump: props.onJump };
  const reference = props.title + ":" + formatVerseNumLabel(verse, current?.verseEnd);
  const relatedArt = artForVerse(book, chapter, verse, current?.verseEnd);
  const [art, setArt] = useState<{ verse: number; scene: StudyScene | null }>();
  const scene = art?.verse === verse ? art.scene : (relatedArt ?? null);
  const suggested = pathsForVerse([book, chapter, verse].join("."), current?.text ?? "", lang);
  const classics = lang === "zh" ? classicsForVerse([book, chapter, verse].join(".")) : [];
  const [swipe] = useState(studySwipe);
  const [organizing, organize] = useState(false);
  const [query, setQuery] = useState("");
  const [lookup, setLookup] = useState<StudySelection>();
  const positions = useRef<Partial<Record<typeof tab, number>>>({});
  function changeTab(next: typeof tab) {
    if (next === tab) return;
    positions.current[tab] = body.current?.scrollTop ?? 0;
    setTab(next);
  }
  function chooseArt(item: StudyScene | null) {
    setArt({ verse, scene: item });
    positions.current.art = 0;
    if (tab === "art" && body.current) body.current.scrollTop = 0;
  }
  useLayoutEffect(() => {
    const container = lines.current;
    const active = container?.querySelector<HTMLElement>(".current");
    if (container && active) {
      container.scrollTop = expanded
        ? active.offsetTop - Math.max(0, (container.clientHeight - active.offsetHeight) / 2)
        : 0;
    }
  }, [expanded, verse]);
  const shortLabels = [t("reader.artComment"), r("lookup"), t("reader.artRefs")];
  const labels = [
    t("reader.studyTabCommentary"),
    r("lookup"),
    t("reader.studyTabCrossrefs"),
    t("reader.studyArt"),
    r("resources"),
  ];

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    positions.current = {};
    setArt(undefined);
    setLookup(undefined);
  }, [verse]);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = positions.current[tab] ?? 0;
  }, [verse, tab]);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [source]);

  return (
    <dialog
      ref={dialog}
      className="study-sheet"
      data-testid="reader-study-panel"
      aria-labelledby="study-heading"
      onCancel={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        if (
          e.defaultPrevented ||
          e.nativeEvent.isComposing ||
          e.metaKey ||
          e.ctrlKey ||
          e.altKey ||
          e.shiftKey
        )
          return;
        const target = e.target as HTMLElement;
        if (
          target.closest("dialog") !== e.currentTarget ||
          target.closest("input, textarea, select, [contenteditable], [role=slider]") ||
          !window.getSelection()?.isCollapsed
        )
          return;
        const next = index + (e.key === "ArrowLeft" ? -1 : 1);
        if (!verses[next]) return;
        e.preventDefault();
        onSelect(next);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {organizing && (
        <ClipPanel
          library={() => {
            positions.current.library = 0;
            changeTab("library");
            if (body.current) body.current.scrollTop = 0;
          }}
          target={props.clipTarget}
          close={() => organize(false)}
        />
      )}
      <div className="study-frame">
        <header
          className="study-cover"
          style={{
            backgroundImage:
              "linear-gradient(90deg, #052425f7 0%, #072b30cf 52%, #051e2591), url(/atlas/" +
              (relatedArt?.id ?? suggested[0]?.art ?? "lamp") +
              ".jpg)",
          }}
        >
          <div className="study-heading">
            <div>
              <span>
                <Icon name="book" />
                {r("study")} · {props.edition}
              </span>
              <h2 id="study-heading" aria-live="polite">
                {reference}
              </h2>
            </div>
            <TrayButton />
            {!localOnly && (
              <button
                type="button"
                data-testid="study-write"
                onClick={props.onWrite}
                title={r("journal")}
                aria-label={r("journal")}
              >
                <Icon name="compose" />
              </button>
            )}
            <button
              type="button"
              data-testid="study-close"
              onClick={onClose}
              aria-label={r("close")}
            >
              <Icon name="close" />
            </button>
          </div>
          {current && (
            <div className="study-passage">
              <div
                className="study-lines"
                ref={lines}
                onTouchStart={(e) =>
                  swipe.start(!expanded && e.touches.length === 1 ? e.touches[0] : undefined)
                }
                onTouchMove={(e) => swipe.move(e.touches.length === 1 ? e.touches[0] : undefined)}
                onTouchCancel={() => swipe.start(undefined)}
                onTouchEnd={(e) => {
                  const step = swipe.end(e.touches.length === 0 ? e.changedTouches[0] : undefined);
                  if (step && verses[index + step] && window.getSelection()?.isCollapsed)
                    onSelect(index + step);
                }}
              >
                {verses
                  .slice(
                    expanded ? Math.max(0, index - 2) : index,
                    expanded ? index + 3 : index + 1,
                  )
                  .map((v) => (
                    <p key={v.verse} className={v.verse === verse ? "current" : undefined}>
                      {v.verse === verse ? (
                        <>
                          {expanded && <sup>{formatVerseNumLabel(v.verse, v.verseEnd)} </sup>}
                          {v.text}
                        </>
                      ) : (
                        <button
                          type="button"
                          data-testid={"context-" + v.verse}
                          onClick={() => onSelect(verses.indexOf(v))}
                        >
                          <sup>{formatVerseNumLabel(v.verse, v.verseEnd)} </sup>
                          {v.text}
                        </button>
                      )}
                    </p>
                  ))}
              </div>
              {!expanded && <ClipPreview open={() => organize(true)} />}
              <div className="study-controls">
                <button
                  type="button"
                  aria-label={r("previousVerse")}
                  data-testid="study-prev"
                  aria-keyshortcuts="ArrowLeft"
                  title={r("previousVerse") + " ←"}
                  disabled={index === 0}
                  onClick={() => onSelect(index - 1)}
                >
                  <IconChevronLeft />
                </button>
                <button
                  type="button"
                  aria-expanded={expanded}
                  data-testid="study-context"
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? r("collapse") : r("verseContext")}
                  <Icon name={expanded ? "up" : "down"} />
                </button>
                <ClipButton
                  id="verse"
                  item={{ source: reference + " · " + props.edition, text: current.text }}
                />
                <ClipList open={() => organize(true)} />
                <button
                  type="button"
                  aria-label={r("nextVerse")}
                  data-testid="study-next"
                  aria-keyshortcuts="ArrowRight"
                  title={r("nextVerse") + " →"}
                  disabled={index >= verses.length - 1}
                  onClick={() => onSelect(index + 1)}
                >
                  <IconChevronRight />
                </button>
              </div>
            </div>
          )}
        </header>
        <section className="study-tools">
          <nav aria-label={r("study")}>
            {tabs.map((item, i) => (
              <button
                key={item}
                type="button"
                aria-pressed={tab === item}
                data-testid={"reader-study-tab-" + item}
                aria-label={labels[i]}
                onClick={() => changeTab(item)}
              >
                {shortLabels[i] ?? labels[i]}
              </button>
            ))}
          </nav>
          <div className="study-pages" ref={body} tabIndex={0}>
            {lang === "zh" && (
              <PersonalBooks
                at={{ book, chapter, verse, end: current?.verseEnd }}
                parallel={{ verses, index, select: onSelect, edition: props.edition }}
                jump={props.onJump}
                label={reference}
                tab={tab}
              />
            )}
            <div hidden={tab !== "commentary"}>
              {suggested.length > 0 && (
                <div className="path-clues">
                  <small>{r("quick")}</small>
                  {suggested.map((path) => (
                    <button
                      type="button"
                      key={path.title.en}
                      data-testid={"clue-" + path.title.en}
                      onClick={() => {
                        setLookup({ path, verse });
                        positions.current.dict = 0;
                        changeTab("dict");
                      }}
                    >
                      {path.title[lang]} <IconChevronRight />
                    </button>
                  ))}
                </div>
              )}
              {section && (sections.length > 1 || section.title) && (
                <details key={verse} className="study-outline" data-testid="study-outline">
                  <summary>
                    <span>{t("reader.study.outline")}</span>
                    <strong>
                      {lang === "zh" && section.title} {chapter}:
                      {formatVerseNumLabel(section.start, section.end)}
                    </strong>
                    <Icon name="down" />
                  </summary>
                  {sections.map((row) => (
                    <button
                      key={row.start}
                      type="button"
                      data-testid={"study-section-" + row.start}
                      aria-current={section === row ? "location" : undefined}
                      onClick={(event) => {
                        const details = event.currentTarget.closest("details");
                        if (details) {
                          details.open = false;
                          details.querySelector("summary")?.focus();
                        }
                        onSelect(row.index);
                      }}
                    >
                      <span>
                        {chapter}:{formatVerseNumLabel(row.start, row.end)}
                      </span>
                      <span>{(lang === "zh" && row.title) || verses[row.index]?.text}</span>
                    </button>
                  ))}
                </details>
              )}
              {lang === "zh" && (
                <Parallel
                  key={"parallel-" + reference}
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
                    if (ch === chapter && i >= 0) onSelect(i);
                    else props.onJump(book, ch, v);
                  }}
                />
              )}
              {lang === "zh" && (
                <VerseNotes key={reference} loc={location} end={verses[index]?.verseEnd} />
              )}
              {lang === "zh" && (
                <VerseLens
                  key={"lens-" + reference}
                  loc={location}
                  end={verses[index]?.verseEnd}
                  open={(selection) => {
                    setLookup({ ...selection, verse });
                    positions.current.dict = 0;
                    changeTab("dict");
                  }}
                />
              )}
              {classics.length > 0 && (
                <div className="path-clues">
                  <small>经典共读</small>
                  {classics.map((classic) => (
                    <button
                      type="button"
                      key={classic.id}
                      data-testid={"related-" + classic.id}
                      onClick={() => {
                        setLookup({ classic, verse });
                        positions.current.dict = 0;
                        changeTab("dict");
                      }}
                    >
                      {classic.title}
                      <IconChevronRight />
                    </button>
                  ))}
                </div>
              )}
              {relatedGuide && (
                <button
                  className="study-related"
                  type="button"
                  data-testid="study-related"
                  onClick={() => {
                    setGuideChoice(undefined);
                    changeTab("library");
                  }}
                >
                  <Icon name="leaf" />
                  {t("reader.study.topics")} · {relatedGuide.topic[lang]} <IconChevronRight />
                </button>
              )}
              {relatedArt && (
                <button
                  className="art-invite"
                  data-testid="study-art-invite"
                  type="button"
                  onClick={() => {
                    chooseArt(relatedArt);
                    changeTab("art");
                  }}
                >
                  <img src={illustration(relatedArt)} alt="" />
                  <span>
                    <small>
                      {t("reader.studyArt")} · {t("reader.study.readTogether")}
                    </small>
                    <strong>{relatedArt.title[lang]}</strong>
                  </span>
                  <IconChevronRight />
                </button>
              )}
              {prompt && (
                <aside className="study-question study-intro" data-testid="study-intro">
                  <strong>
                    <Icon name="leaf" />
                    本章导读 · 加利利
                  </strong>
                  <p>{prompt}</p>
                </aside>
              )}
              <Commentary
                {...location}
                key={source}
                verses={verses}
                index={index}
                source={online && !localOnly ? source : "mhcc-zh"}
                remote={online && !localOnly}
                setSource={setSource}
              />
              {(!prompt || !localOnly) && (
                <div className="study-question">
                  {!prompt && (
                    <>
                      <strong>
                        <Icon name="leaf" />
                        {r("observe")}
                      </strong>
                      <p>{r("observeBody")}</p>
                    </>
                  )}
                  {!localOnly && (
                    <button type="button" onClick={props.onWrite}>
                      <Icon name="compose" />
                      {r("journal")}
                    </button>
                  )}
                </div>
              )}
              {!localOnly && props.notes.length > 0 && (
                <details>
                  <summary>
                    {t("reader.studyNotes")} · {props.notes.length}
                  </summary>
                  {props.notes.map((n) => (
                    <article key={n.id}>
                      <strong>{n.label}</strong>
                      <p>{n.text}</p>
                    </article>
                  ))}
                </details>
              )}
            </div>
            <StudyExtras
              query={query}
              onQuery={setQuery}
              key={verse}
              initial={lookup?.verse === verse ? lookup : undefined}
              scene={scene}
              chooseArt={chooseArt}
              loc={location}
              topic={{
                guide:
                  (guideChoice?.verse === verse
                    ? STUDY_GUIDES.find((item) => item.id === guideChoice.id)
                    : undefined) ??
                  relatedGuide ??
                  STUDY_GUIDES[0]!,
                setGuide: (guide) => setGuideChoice({ verse, id: guide.id }),
              }}
              tab={tab}
              online={online}
              reference={reference}
              remote={online && !localOnly}
            />
          </div>
        </section>
      </div>
    </dialog>
  );
}

// Keep a lookup and the selected topic while comparing tabs. A verse change
// remounts this subtree. Unvisited tools never load their data.
type TopicChoice = {
  guide: (typeof STUDY_GUIDES)[number];
  setGuide: (guide: (typeof STUDY_GUIDES)[number]) => void;
};
function StudyExtras({
  query,
  onQuery,
  initial,
  scene,
  chooseArt,
  topic,
  loc,
  tab,
  online,
  reference,
  remote,
}: {
  loc: Location;
  query: string;
  onQuery: (query: string) => void;
  initial?: StudySelection;
  scene: StudyScene | null;
  chooseArt: (scene: StudyScene | null) => void;
  topic: TopicChoice;
  tab: (typeof tabs)[number];
  online: boolean;
  reference: string;
  remote: boolean;
}) {
  const [visited, setVisited] = useState(() => new Set([tab]));
  useEffect(() => {
    if (!visited.has(tab)) setVisited(new Set([...visited, tab]));
  }, [tab, visited]);
  return (
    <>
      {(tab === "dict" || visited.has("dict")) && (
        <div hidden={tab !== "dict"}>
          <StudyLookup inline loc={loc} initial={initial} query={query} onQuery={onQuery} />
        </div>
      )}
      {(tab === "crossrefs" || visited.has("crossrefs")) && (
        <div hidden={tab !== "crossrefs"}>
          <References {...loc} remote={remote} />
        </div>
      )}
      {(tab === "art" || visited.has("art")) && (
        <div hidden={tab !== "art"}>
          <StudyArt lang={loc.lang} scene={scene} choose={chooseArt}>
            {scene && <RefList loc={loc} refs={scene.refs} prefix="art-ref" />}
          </StudyArt>
        </div>
      )}
      {(tab === "library" || visited.has("library")) && (
        <div hidden={tab !== "library"}>
          <Library {...loc} topic={topic} online={online} reference={reference} />
        </div>
      )}
    </>
  );
}

function Commentary({
  book,
  chapter,
  verse,
  lang,
  remote,
  source,
  setSource,
  verses,
  index,
}: Location &
  Pick<StudyProps, "verses" | "index"> & {
    source: StudyCommentaryId;
    setSource: (id: StudyCommentaryId) => void;
    remote: boolean;
  }) {
  const { t } = useTranslation();
  const r = copy(lang);
  const [data, setData] = useState<CommentaryChapter | null>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const local = source === "mhcc-zh";
  useEffect(() => {
    let cancelled = false;
    setData(undefined);
    setError(false);
    // Never auto-send a chapter to a translation service when the local edition has a gap.
    const request = local
      ? loadLocalMhccZh(bookNumberFromId(book)!, chapter)
      : fetchCommentaryChapter(source, book, chapter);
    request
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [book, chapter, local, source, retry]);
  const entries = data ? entriesForVerse(data, verse) : [];
  return (
    <section data-testid="reader-study-commentary">
      <div className="study-source">
        <span>{local ? r("offlineSource") : r("onlineSource")}</span>
        {remote ? (
          <select
            aria-label={r("sourceLabel")}
            data-testid="reader-study-commentary-select"
            value={source}
            onChange={(e) => setSource(e.target.value as StudyCommentaryId)}
          >
            {STUDY_COMMENTARIES.map((c) => (
              <option key={c.id} value={c.id}>
                {commentaryDisplayName(c, lang)}
              </option>
            ))}
          </select>
        ) : (
          <strong>
            {commentaryDisplayName(STUDY_COMMENTARIES.find((c) => c.id === source)!, lang)}
          </strong>
        )}
      </div>
      {error ? (
        <p role="alert">
          {t("reader.studyLoadError")}{" "}
          <button type="button" onClick={() => setRetry((n) => n + 1)}>
            {t("reader.retry")}
          </button>
        </p>
      ) : data === undefined ? (
        <p role="status">{t("reader.studyLoading")}</p>
      ) : entries.length === 0 ? (
        <article data-testid="study-no-commentary">
          <p className="study-muted">{local ? r("noComment") : t("reader.studyEmptyCommentary")}</p>
          {verses.slice(Math.max(0, index - 2), index + 3).map((v) => (
            <p key={v.verse} className="bible-study-body">
              <sup>{v.verse} </sup>
              {v.verse === verse ? <strong>{v.text}</strong> : v.text}
            </p>
          ))}
        </article>
      ) : (
        entries.map((entry, i) => {
          const end = entry.verses?.at(-1);
          const ref =
            book +
            "." +
            chapter +
            (entry.verse ? "." + entry.verse + (end && end > entry.verse ? "-" + end : "") : "");
          const paragraphs = entry.text
            .replace(/^\s*\*\s*Verses?\s+[\d–—-]+\s*\*\s*/i, "")
            .replace(/^\s*\*第\s*[\d–—-]+节\*\s*/, "")
            .trim()
            .split(/\n+/);
          return (
            <article key={i} className="study-entry">
              <div className="study-meta">
                <b>{readingLabel(ref, lang)}</b>
                {local && (
                  <small>{t("reader.mhcc." + bundledCommentaryLanguage(entry.text))}</small>
                )}
              </div>
              {paragraphs.map((p, j) => (
                <p className="bible-study-body" key={j}>
                  {p
                    .split(/(\*[^*\n]+\*)/g)
                    .map((s, k) =>
                      s.startsWith("*") && s.endsWith("*") ? <b key={k}>{s.slice(1, -1)}</b> : s,
                    )}
                </p>
              ))}
              {local && (
                <ClipButton
                  id={"comment-" + i}
                  item={{
                    source:
                      readingLabel(ref, lang) +
                      " · " +
                      t("reader.mhccCredit") +
                      " · " +
                      t("reader.mhcc." + bundledCommentaryLanguage(entry.text)),
                    text: paragraphs.join("\n").replace(/\*([^*\n]+)\*/g, "$1"),
                  }}
                />
              )}
            </article>
          );
        })
      )}
    </section>
  );
}

function References({ remote, ...loc }: Location & { remote: boolean }) {
  const { t } = useTranslation();
  const r = copy(loc.lang);
  const [index, setIndex] = useState<string[]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    offlineReferences([loc.book, loc.chapter, loc.verse].join("."))
      .then((refs) => {
        if (active) setIndex(refs);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [loc.book, loc.chapter, loc.verse, retry]);
  const refs = Array.from(
    new Set([...relatedReadings(loc.book, loc.chapter, loc.verse), ...(index ?? [])]),
  );
  const [more, setMore] = useState<CrossRefHit[]>();
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  async function load() {
    setState("loading");
    try {
      setMore(await fetchCrossRefs(loc.book, loc.chapter, loc.verse));
      setState("idle");
    } catch {
      setState("error");
    }
  }
  return (
    <section data-testid="reader-study-crossrefs">
      {failed && (
        <p role="alert">
          {t("reader.studyLoadError")}{" "}
          <button type="button" onClick={() => setRetry((n) => n + 1)}>
            {t("reader.retry")}
          </button>
        </p>
      )}
      {refs.length ? (
        <>
          <h4>{r("sourceRefs")}</h4>
          <RefList loc={loc} refs={refs} prefix="reader-study-xref" />
        </>
      ) : (
        index && <p className="study-muted">{t("reader.studyEmptyCrossrefs")}</p>
      )}
      {index && index.length > 0 && (
        <small data-testid="study-credit">OpenBible.info · CC BY · 2016</small>
      )}
      {remote && !more && (
        <button
          className="study-action"
          type="button"
          disabled={state === "loading"}
          onClick={load}
        >
          {state === "loading" ? t("reader.studyLoading") : r("moreRefs")}
          <Icon name="globe" />
        </button>
      )}
      {state === "error" && <p role="alert">{t("reader.studyLoadError")}</p>}
      {more && (
        <>
          <h4>Treasury of Scripture Knowledge</h4>
          {!more.length && <p>{t("reader.studyEmptyCrossrefs")}</p>}
          {more.map((item, i) =>
            item.bookId && item.chapter ? (
              <button
                className="study-result"
                key={i}
                type="button"
                onClick={() => loc.onJump(item.bookId!, item.chapter!, item.verse)}
              >
                <span>{item.label}</span>
                <span>{item.theme}</span>
                <IconChevronRight />
              </button>
            ) : (
              <p key={i}>{item.label}</p>
            ),
          )}
        </>
      )}
    </section>
  );
}

function TopicShelf({
  loc,
  online,
  guide,
  setGuide,
}: { loc: Location; online: boolean } & TopicChoice) {
  const { t } = useTranslation();
  const r = copy(loc.lang);
  return (
    <section className="study-shelf" aria-label={t("reader.study.topics")}>
      <div className="study-meta">
        <strong>
          <Icon name="leaf" />
          {t("reader.study.topics")}
        </strong>
        <small>{r("offlineSource")}</small>
      </div>
      <div className="study-topics">
        {STUDY_GUIDES.map((item) => (
          <button
            type="button"
            key={item.id}
            aria-pressed={guide === item}
            data-testid={"study-topic-" + item.id}
            onClick={() => setGuide(item)}
          >
            {item.topic[loc.lang]}
          </button>
        ))}
      </div>
      <div aria-live="polite" className="study-topic-body">
        <p>{guide.question[loc.lang]}</p>
        <details key={guide.id} data-testid="study-compare">
          <summary>
            {t("reader.study.readTogether")} <Icon name="down" />
          </summary>
          <RefList loc={loc} refs={guide.refs} prefix="study-guide" />
        </details>
      </div>
      <a
        className="study-resource study-volume"
        data-testid="study-volume"
        href={online ? guide.url : undefined}
        aria-disabled={!online}
        target="_blank"
        rel="noopener noreferrer"
      >
        <span>
          <Icon name="book" />
        </span>
        <div>
          <small>
            {t("reader.study.moreReading")} · {r("ed")}
          </small>
          <strong>{guide.title}</strong>
          <small>{guide.author}</small>
        </div>
        {online && <Icon name="arrow" />}
      </a>
    </section>
  );
}

function Library({
  topic,
  book,
  chapter,
  verse,
  lang,
  reference,
  onJump,
  online,
}: Location & { reference: string; online: boolean; topic: TopicChoice }) {
  const { t } = useTranslation();
  const r = copy(lang);
  const [status, setStatus] = useState("");
  const [input, setInput] = useState("");
  const ref = weDevoteReference(input);
  const jump = ref && passage(ref);
  async function copyReference() {
    try {
      await navigator.clipboard.writeText(reference);
      setStatus(t("reader.copied"));
    } catch {
      setStatus(t("reader.copyFailed"));
    }
  }
  return (
    <section data-testid="study-library">
      <TopicShelf {...topic} loc={{ book, chapter, verse, lang, onJump }} online={online} />
      <div className="study-meta">
        <strong>{r("externalStudy")}</strong>
        <button type="button" onClick={copyReference} data-testid="study-copy-ref">
          <Icon name="copy" />
          {r("copyRef")}
        </button>
      </div>
      {status && <p role="status">{status}</p>}
      <p className="study-muted">{online ? r("externalHint") : r("offlineHint")}</p>
      {(["weread", "endao"] as const).map((id) => {
        const bible = id === "weread";
        const url = buildPartnerDeepLink(id, book + "." + chapter + "." + verse);
        return (
          <a
            className="study-resource"
            key={id}
            data-testid={"study-" + id}
            href={online ? url : undefined}
            aria-disabled={!online}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span>
              <Icon name={bible ? "book" : "archive"} />
            </span>
            <div>
              <strong>{bible ? r("wd") : r("ed")}</strong>
              <p>{bible ? r("wdHint") + " · " + reference : r("bookstore")}</p>
              <small>{new URL(url).hostname}</small>
            </div>
            <Icon name="arrow" />
          </a>
        );
      })}
      <label className="study-search study-import">
        <IconSearch />
        <input
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          aria-label={t("reader.study.pasteLink")}
          placeholder={t("reader.study.pasteLink")}
          value={input}
          data-testid="study-import"
          onChange={(event) => setInput(event.target.value)}
        />
      </label>
      {input.trim() &&
        (jump && ref ? (
          <button
            className="study-action"
            type="button"
            data-testid="study-import-go"
            onClick={() => onJump(jump.book, jump.chapter, jump.verseStart ?? 1)}
          >
            {readingLabel(ref, lang)}
            <IconChevronRight />
          </button>
        ) : (
          <p role="status" className="study-muted">
            {t("reader.study.badLink")}
          </p>
        ))}
      {online && (
        <>
          <a
            className="study-home"
            href={STUDY_SITES.weread}
            target="_blank"
            rel="noopener noreferrer"
          >
            {r("wd")} · wd.bible ↗
          </a>
          <details>
            <summary>{r("moreSites")}</summary>
            {listStudyMaterials({ language: lang }).map((m) => (
              <a
                className="study-home"
                key={m.id}
                href={m.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {m.title} ↗
              </a>
            ))}
          </details>
        </>
      )}
    </section>
  );
}
