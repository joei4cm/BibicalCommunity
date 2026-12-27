import { ClipButton } from "./StudyClips";
import { strongClip } from "@logoshome/bible";
import { useState, useRef, useEffect, useMemo, useLayoutEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  searchClassics,
  type Classic,
  type WordSelection,
  type WordHit,
  aquiferKinds,
  aquiferMatches,
  type AquiferItem,
  studyNote,
  studyCitations,
  COMPARISON_LIMIT,
  BOOK_LIST,
  STUDY_ART,
  STUDY_GUIDES,
  STUDY_PATHS,
  STRONGS_ZH,
  STRONGS_SEED,
  type StudyGuide,
  loadEastonDictionary,
  loadStrongsDictionary,
  loadVerseStrongs,
  strongsForVerse,
  weDevoteReference,
  type StudyPath,
} from "@logoshome/bible";
import { Icon, IconSearch, IconChevronRight, IconChevronLeft } from "../components/icons";
import { localText, passage, readingLabel } from "../lib/reading";
import {
  makeLexicon,
  matchEaston,
  searchText,
  canonicalRef,
  type Scope,
} from "../lib/study-search";
import { copy } from "./reading-copy";
import { CompareGroup, Pin, RefList, TrayButton, type StudyLocation } from "./StudyCompare";
import { WordReader, WordResult } from "./StudyLens";
import { Classics, ClassicResult, ClassicReader } from "./Classics";
import { shelf, ShelfArticle, ShelfResult } from "./Aquifer";
import { useOnline } from "../hooks/useOnline";
import "../styles/lookup.css";

const groups = ["place", "person", "theme"] as const;
const kinds = ["texts", "aquifer", "ubs", "classics", "trails", "lexicon", "entries"] as const;
type Kind = (typeof kinds)[number];
type Trail = {
  title: StudyPath["title"];
  question: StudyPath["question"];
  art: string;
  refs: string[];
  source: string;
  book?: StudyGuide;
  words: string[];
};
type Detail =
  | WordSelection
  | { classic: Classic }
  | { item: AquiferItem }
  | { path: Trail }
  | { word: string }
  | { headword: string };
const paths: Trail[] = STUDY_PATHS.map((x) => ({ ...x, source: x.title.en }));
const routes: Trail[] = [
  ...paths,
  ...STUDY_ART.map((x) => ({ ...x, art: x.id, words: [], source: "" })),
  ...STUDY_GUIDES.map((x) => ({
    book: x,
    question: x.question,
    refs: x.refs,
    title: x.topic,
    art:
      (
        {
          prayer: "lamp",
          heart: "well",
          contentment: "bread",
          temptation: "desert",
          family: "vine",
        } as Record<string, string>
      )[x.id] ?? "lamp",
    words: [],
    source: "",
  })),
];
async function dictionary() {
  const [words, map, easton] = await Promise.all([
    loadStrongsDictionary(),
    loadVerseStrongs(),
    loadEastonDictionary(),
  ]);
  return { words, map, easton, find: makeLexicon(words) };
}
let resources: ReturnType<typeof dictionary> | undefined;
export type StudySelection = (
  | { path: StudyPath }
  | { classic: Classic }
  | WordSelection
  | { item: AquiferItem }
) & { verse: number };
type Props = {
  loc: StudyLocation;
  inline?: boolean;
  initial?: StudySelection;
  query?: string;
  onQuery?: (s: string) => void;
  chapter?: { verse: number; text: string }[];
  edition?: string;
};
export function SearchSheet({ onClose, ...props }: Props & { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const r = copy(props.loc.lang);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    if (matchMedia("(pointer:fine)").matches) el.querySelector("input")?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="study-sheet search-desk"
      data-testid="reader-search-panel"
      aria-label={r("desk")}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="study-frame">
        <div className="desk-top">
          <h2>{r("desk")}</h2>
          <TrayButton />
          <button
            type="button"
            aria-label={r("close")}
            data-testid="lookup-close"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="study-pages" tabIndex={0}>
          <StudyLookup {...props} />
        </div>
      </div>
    </dialog>
  );
}

function Mark({ text, terms }: { text: string; terms: string[] }) {
  const lower = text.toLowerCase();
  const pieces: ReactNode[] = [];
  let start = 0;
  while (start < text.length) {
    let next = -1,
      length = 0;
    for (const term of terms) {
      if (!term) continue;
      const i = lower.indexOf(term, start);
      if (i !== -1 && (next === -1 || i < next)) {
        next = i;
        length = term.length;
      }
    }
    if (next === -1) break;
    pieces.push(text.slice(start, next), <mark key={next}>{text.slice(next, next + length)}</mark>);
    start = next + length;
  }
  return (
    <>
      {pieces}
      {text.slice(start)}
    </>
  );
}

export function StudyLookup({ loc, initial, inline = false, query, onQuery, chapter, edition }: Props) {
  const { lang } = loc;
  const { t } = useTranslation();
  const r = copy(lang);
  const online = useOnline();
  const root = useRef<HTMLElement>(null);
  const [raw, setRaw] = useState(query ?? "");
  const [term, setTerm] = useState("");
  const [filter, setFilter] = useState<Kind>();
  const [group, setGroup] = useState<StudyPath["group"]>("place");
  const [scope, setScope] = useState<Scope>(chapter ? "chapter" : "all");
  const [picked, pickBook] = useState("");
  const [expanded, expand] = useState(false);
  const [nWords, setNWords] = useState(8);
  const [limit, setLimit] = useState(12);
  const [data, setData] = useState<Awaited<ReturnType<typeof dictionary>>>();
  const [catalog, setCatalog] = useState<AquiferItem[]>([]);
  const [corpus, setCorpus] = useState<string[][][]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [stack, setStack] = useState<Detail[]>([]);
  const detail = stack.at(-1);
  const history = useRef<{ y: number; target: HTMLElement | null }[]>([]);
  const page = () => root.current?.closest<HTMLElement>(".study-pages");
  const restore = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const q = raw.trim().normalize("NFKC");
  function change(s: string) {
    setRaw(s);
    onQuery?.(s);
    pickBook("");
    setFilter(undefined);
    setLimit(12);
    setStack([]);
    history.current = [];
    if (!s) setTerm("");
    page()?.scrollTo(0, 0);
  }
  function open(d: Detail) {
    setNWords(8);
    history.current.push({
      y: page()?.scrollTop ?? 0,
      target: document.activeElement as HTMLElement,
    });
    setStack((prev) => [...prev, d]);
  }
  function back() {
    restore.current = true;
    setStack((prev) => prev.slice(0, -1));
  }
  useLayoutEffect(() => {
    if (restore.current) {
      restore.current = false;
      const last = history.current.pop();
      page()?.scrollTo(0, last?.y ?? 0);
      const target = last?.target;
      if (target?.isConnected && target !== document.body) target.focus({ preventScroll: true });
      else if (detail)
        root.current
          ?.querySelector<HTMLButtonElement>(".lookup-back")
          ?.focus({ preventScroll: true });
      else root.current?.closest<HTMLElement>(".study-pages")?.focus({ preventScroll: true });
    } else if (detail) {
      page()?.scrollTo(0, 0);
      root.current
        ?.querySelector<HTMLButtonElement>(".lookup-back")
        ?.focus({ preventScroll: true });
    }
  }, [detail]);
  useEffect(() => {
    if (initial) {
      setStack([
        "lexeme" in initial || "item" in initial
          ? initial
          : "classic" in initial
            ? { classic: initial.classic }
            : { path: { ...initial.path, source: initial.path.title.en } },
      ]);
      history.current = [];
    }
  }, [initial]);
  useEffect(() => {
    const timer = setTimeout(() => setTerm(q), 130);
    return () => clearTimeout(timer);
  }, [q]);
  useEffect(() => {
    let live = true;
    setFailed(false);
    if (attempt) resources = undefined;
    const fail = () => {
      if (live) setFailed(true);
    };
    if (lang === "zh")
      void shelf
        .catalog()
        .then((items) => {
          if (live) setCatalog(items);
        })
        .catch(fail);
    (resources ??= dictionary())
      .then((result) => {
        if (live) {
          setData(result);
          if (
            !Object.keys(result.easton).length ||
            !Object.keys(result.map).length ||
            Object.keys(result.words).length <= Object.keys(STRONGS_SEED).length
          )
            fail();
        }
      })
      .catch(fail);
    if (!chapter)
      void localText()
        .then((value) => {
          if (live) setCorpus(value);
        })
        .catch(fail);
    return () => {
      live = false;
    };
  }, [attempt, !!chapter, lang]);
  const citations = studyCitations(term);
  const ref = citations[0] ?? weDevoteReference(term) ?? term;
  const jump = passage(ref);
  const key = jump ? canonicalRef(ref) : null;
  const search = citations.length || jump || /^https?:/i.test(term) ? "" : term.toLowerCase();
  const terms = useMemo(() => search.split(/\s+/).filter(Boolean), [search]);
  const scoped = useMemo(() => {
    if (!terms.length) return [];
    if (chapter)
      return chapter
        .filter((v) => terms.every((s) => v.text.toLowerCase().includes(s)))
        .map((v) => ({ ...v, book: loc.book, chapter: loc.chapter }));
    return corpus ? searchText(corpus, terms, scope, loc.book, loc.chapter) : [];
  }, [terms, corpus, chapter, scope, loc.book, loc.chapter]);
  const books = useMemo(() => {
    const totals = new Map<string, number>();
    for (const hit of scoped) totals.set(hit.book, (totals.get(hit.book) ?? 0) + 1);
    return BOOK_LIST.flatMap((b) => (totals.has(b.id) ? [{ ...b, total: totals.get(b.id)! }] : []));
  }, [scoped]);
  const hits = useMemo(
    () => (picked ? scoped.filter((h) => h.book === picked) : scoped),
    [picked, scoped],
  );
  const matched = useMemo(
    () =>
      search
        ? routes.filter((item) =>
            [
              ...Object.values(item.title),
              ...Object.values(item.question),
              ...(studyNote(item.source)?.aliases ?? []),
              studyNote(item.source)?.summary ?? "",
              ...item.words,
              item.book?.title ?? "",
              item.book?.author ?? "",
            ].some((value) => value.toLowerCase().includes(search)),
          )
        : [],
    [search],
  );
  const featured = matched.find((item) =>
    [...Object.values(item.title), ...(studyNote(item.source)?.aliases ?? [])].some(
      (txt) => txt.toLowerCase() === search,
    ),
  );
  const ids = useMemo(() => {
    if (!data) return [];
    if (search) return data.find(search);
    if (term) return [];
    return [...new Set(strongsForVerse(data.map, loc.book, loc.chapter, loc.verse))].filter(
      (id) => data.words[id],
    );
  }, [data, search, term, loc.book, loc.chapter, loc.verse]);
  const entries = useMemo(() => (data ? matchEaston(search, data.easton) : []), [data, search]);
  const others = useMemo(() => {
    if (!data || !detail || !("word" in detail)) return [];
    const here = [loc.book, loc.chapter, loc.verse].join(".");
    return Object.keys(data.map).filter((id) => id !== here && data.map[id]?.includes(detail.word));
  }, [data, detail, loc.book, loc.chapter, loc.verse]);
  const matches = useMemo(
    () => (lang === "zh" ? aquiferMatches(catalog, search) : []),
    [catalog, search, lang],
  );
  const [words, setWords] = useState<{ q: string; hits: WordHit[] }>();
  useEffect(() => {
    if (lang !== "zh" || !search) return;
    let live = true;
    shelf
      .search(search)
      .then((hits) => {
        if (live) setWords({ q: search, hits });
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [lang, search, attempt]);
  const ubs = lang === "zh" && words?.q === search ? words.hits : [];
  const classicHits = useMemo(() => (lang === "zh" ? searchClassics(search) : []), [lang, search]);
  const count = {
    classics: classicHits.length,
    ubs: ubs.length,
    aquifer: matches.length,
    texts: hits.length,
    trails: matched.length,
    lexicon: ids.length,
    entries: entries.length,
  };
  const waiting = q !== term;
  function word(id: string) {
    const e = data?.words[id];
    if (!e) return null;
    return (
      <button
        type="button"
        key={id}
        className="study-result"
        data-testid={(term ? "reader-dictionary-result-" : "reader-study-strongs-") + id}
        onClick={() => open({ word: id })}
      >
        <span>
          <bdi>{e.lemma}</bdi>
          <small>
            {id} · {e.translit}
          </small>
        </span>
        <span>{lang === "zh" && STRONGS_ZH[id] ? STRONGS_ZH[id] : e.gloss}</span>
        <IconChevronRight />
      </button>
    );
  }
  function easton(headword: string) {
    const def = data?.easton[headword];
    if (!def) return null;
    return (
      <button
        type="button"
        key={headword}
        className="study-result"
        data-testid={"reader-study-easton-" + headword}
        onClick={() => open({ headword })}
      >
        <span>
          {headword} <small>Easton</small>
        </span>
        <span>{def[0]}</span>
        <IconChevronRight />
      </button>
    );
  }
  function tile(item: Trail) {
    return (
      <button
        type="button"
        className="path-tile"
        key={item.book?.id ?? item.title.en}
        data-testid={"path-" + (item.book?.id ?? item.title.en)}
        onClick={() => open({ path: item })}
      >
        <img src={"/atlas/" + item.art + ".jpg"} alt="" />
        <strong>{item.book?.title ?? item.title[lang]}</strong>
      </button>
    );
  }
  function section(kind: Kind, children: ReactNode) {
    if ((filter && filter !== kind) || (!count[kind] && filter !== kind)) return null;
    return (
      <section key={kind} data-testid={"results-" + kind}>
        <div className="study-meta">
          <strong>
            {r(kind)} · {count[kind]}
          </strong>
          {kind === "texts" && <small>{edition ?? "和合本"}</small>}
        </div>
        {kind === "texts" && !chapter && (
          <div className="desk-chips scope-bar">
            {(["all", "ot", "nt", "book", "chapter"] as const).map((s) => (
              <button
                type="button"
                key={s}
                aria-pressed={scope === s}
                data-testid={"scope-" + s}
                onClick={() => {
                  pickBook("");
                  setScope(s);
                  setLimit(12);
                  setFilter("texts");
                  page()?.scrollTo(0, 0);
                }}
              >
                {r(
                  (
                    {
                      all: "all",
                      ot: "otScope",
                      nt: "ntScope",
                      book: "inBook",
                      chapter: "here",
                    } as const
                  )[s],
                )}
              </button>
            ))}
          </div>
        )}
        {kind === "texts" && books.length > 1 && (
          <details key={term + scope} className="book-map" data-testid="book-filter">
            <summary>
              <span>
                {picked ? books.find((b) => b.id === picked)?.name[lang] : r("distribution")}
              </span>
              <span className="mini-bars" aria-hidden="true">
                {books.map((b) => (
                  <i
                    key={b.id}
                    className={b.testament}
                    style={{ height: Math.max(3, (21 * b.total) / peak) }}
                  />
                ))}
              </span>
              <span>{books.length}</span>
              <Icon name="down" />
            </summary>
            {books.map((b) => (
              <button
                type="button"
                key={b.id}
                aria-pressed={picked === b.id}
                data-testid={"in-" + b.id}
                onClick={(ev) => {
                  ev.currentTarget.closest("details")!.open = false;
                  pickBook(picked === b.id ? "" : b.id);
                  setFilter("texts");
                  setLimit(12);
                  page()?.scrollTo(0, 0);
                }}
              >
                {b.name[lang]} <strong>{b.total}</strong>
              </button>
            ))}
          </details>
        )}
        {children}
        {!count[kind] && <p className="study-muted">{r("noMatch")}</p>}
        {count[kind] > (filter ? limit : kind === "aquifer" ? 5 : 3) && (
          <button
            type="button"
            className="more-found"
            data-testid={"more-" + kind}
            onClick={() => {
              if (!filter) {
                setFilter(kind);
                page()?.scrollTo(0, 0);
              } else setLimit((x) => x + 18);
            }}
          >
            {r("showMore")} · {count[kind]}
            <Icon name="down" />
          </button>
        )}
      </section>
    );
  }
  const size = filter ? limit : 3;
  const peak = Math.max(1, ...books.map((x) => x.total));
  const e = detail && "word" in detail ? data?.words[detail.word] : null;
  return (
    <section
      ref={root}
      className="study-lookup"
      data-testid={inline ? "reader-study-dict" : "research"}
    >
      {failed && (
        <div role="alert">
          {r("resourceGap")}{" "}
          <button type="button" onClick={() => setAttempt((v) => v + 1)}>
            {t("reader.retry")}
          </button>
        </div>
      )}
      <div className="lookup-bar" hidden={!!detail}>
        <label className="study-search">
          <IconSearch />
          <input
            type="search"
            ref={input}
            maxLength={120}
            autoComplete="off"
            spellCheck={false}
            placeholder={r("deskHint")}
            aria-label={r("desk")}
            data-testid={inline ? "reader-study-dict-input" : "reader-search-input"}
            value={raw}
            onChange={(ev) => change(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === "Escape" && raw) {
                ev.preventDefault();
                change("");
              }
            }}
          />
        </label>
        {q && !waiting && !jump && (
          <div className="desk-chips filters">
            <button
              type="button"
              aria-label={r("allGroups")}
              aria-pressed={!filter}
              onClick={() => {
                setFilter(undefined);
                pickBook("");
                setLimit(12);
                setScope(chapter ? "chapter" : "all");
                page()?.scrollTo(0, 0);
              }}
            >
              <Icon name="grid" />
            </button>
            {kinds
              .filter((k) =>
                k === "ubs"
                  ? ubs.length > 0
                  : k === "classics"
                    ? classicHits.length > 0
                    : lang === "zh" || k !== "aquifer",
              )
              .map((kind) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={filter === kind}
                  data-testid={"filter-" + kind}
                  onClick={() => {
                    setFilter(kind);
                    setLimit(12);
                    page()?.scrollTo(0, 0);
                  }}
                >
                  {r(kind)}
                </button>
              ))}
          </div>
        )}
      </div>
      {detail && (
        <div className="lookup-detail">
          <button className="lookup-back" data-testid="lookup-back" type="button" onClick={back}>
            <IconChevronLeft />
            {r("backList")}
          </button>
          {"lexeme" in detail && <WordReader key={detail.lexeme} selection={detail} loc={loc} />}
          {"classic" in detail && (
            <ClassicReader
              key={detail.classic.id}
              loc={loc}
              item={detail.classic}
              choose={(classic) => setStack((prev) => [...prev.slice(0, -1), { classic }])}
            />
          )}
          {"item" in detail && <ShelfArticle key={detail.item.id} item={detail.item} loc={loc} />}
          {"path" in detail && (
            <article>
              <div
                className="path-banner"
                style={{
                  backgroundImage:
                    "linear-gradient(90deg,#062323e8,transparent),url(/atlas/" +
                    detail.path.art +
                    ".jpg)",
                }}
              >
                <span>{r("trailBy")}</span>
                <h3>{detail.path.title[lang]}</h3>
              </div>
              <p>{detail.path.question[lang]}</p>
              {lang === "zh" && studyNote(detail.path.source) && (
                <aside className="study-question" data-testid="path-background">
                  <strong>经文背景 · 加利利</strong>
                  <p>{studyNote(detail.path.source)?.summary}</p>
                </aside>
              )}
              <div className="study-meta">
                <small>{t("reader.study.readTogether")} · 和合本</small>
                <CompareGroup items={detail.path.refs} />
              </div>
              <RefList refs={detail.path.refs} loc={loc} prefix="path-ref" />
              {detail.path.book && (
                <a
                  className="study-resource study-volume"
                  data-testid="path-book"
                  href={online ? detail.path.book.url : undefined}
                  aria-disabled={!online}
                  rel="noreferrer noopener"
                  target="_blank"
                >
                  <span>
                    <Icon name="book" />
                  </span>
                  <div>
                    <small>
                      {r("ed")} · {r("onlineSource")}
                    </small>
                    <strong>{detail.path.book.title}</strong>
                    <small>{detail.path.book.author}</small>
                  </div>
                  {online && <Icon name="arrow" />}
                </a>
              )}
              {detail.path.words.map(word)}
              {detail.path.source && easton(detail.path.source)}
            </article>
          )}
          {"word" in detail && e && (
            <article data-testid="reader-study-dict-focus">
              <small>Strong’s · {detail.word}</small>
              <h3>
                <bdi>{e.lemma}</bdi> <small>{e.translit}</small>
              </h3>
              {lang === "zh" && STRONGS_ZH[detail.word] && (
                <p>
                  <b>常见义 · {STRONGS_ZH[detail.word]}</b>
                </p>
              )}
              <p>{e.gloss}</p>
              {e.kjv && <p className="study-muted">KJV · {e.kjv}</p>}
              <ClipButton id={"strong-" + detail.word} item={strongClip(detail.word, e)} />
              {!!others.length && (
                <>
                  <h4>
                    {r("seeAlso")} · {others.length}
                  </h4>
                  <RefList refs={others.slice(0, nWords)} loc={loc} prefix="study-word" />
                  {others.length > nWords && (
                    <button type="button" onClick={() => setNWords((n) => n + 8)}>
                      {r("showMore")}
                    </button>
                  )}
                </>
              )}
            </article>
          )}
          {"headword" in detail && (
            <article data-testid="reader-study-easton-focus">
              <small>{t("reader.studyEaston")} · EN</small>
              <h3>{detail.headword}</h3>
              {data?.easton[detail.headword]?.map((d, i) => (
                <p key={i}>
                  <Mark text={d} terms={terms} />
                </p>
              ))}
              <ClipButton
                id="easton"
                item={{
                  source: "Easton · " + detail.headword,
                  text: data?.easton[detail.headword]?.join("\n") ?? "",
                }}
              />
            </article>
          )}
        </div>
      )}
      <div hidden={!!detail}>
        {waiting ? (
          <p role="status">{t("reader.studyLoading")}</p>
        ) : citations.length > COMPARISON_LIMIT ? (
          <p role="status">{t("reader.compareFull")}</p>
        ) : citations.some((item) => canonicalRef(item) !== item) ? (
          <p role="status">{t("reader.compareInvalid")}</p>
        ) : citations.length > 1 ? (
          <div data-testid="paired-refs">
            <div className="study-meta">
              <small>
                {r("texts")} × {citations.length} · 和合本
              </small>
              <CompareGroup items={citations} />
            </div>
            <RefList loc={loc} refs={citations} prefix="pair-ref" />
          </div>
        ) : jump && key ? (
          <>
            <small>{r("openText")} · 和合本</small>
            <RefList loc={loc} refs={[key]} prefix="lookup-jump" />
          </>
        ) : term ? (
          <>
            {!filter && featured && (
              <button
                type="button"
                className="exact-route"
                data-testid="best-path"
                onClick={() => open({ path: featured })}
              >
                <img src={"/atlas/" + featured.art + ".jpg"} alt="" />
                <span>
                  <small>
                    {r("trails")} · {t("reader.study.readTogether")}
                  </small>
                  <strong>
                    {featured.title[lang]} {lang !== "en" && <small>{featured.title.en}</small>}
                  </strong>
                </span>
                <IconChevronRight />
              </button>
            )}
            {section(
              "aquifer",
              matches
                .slice(0, filter ? size : 5)
                .map((item) => (
                  <ShelfResult key={item.id} item={item} open={() => open({ item })} />
                )),
            )}
            {section(
              "ubs",
              ubs
                .slice(0, size)
                .map((hit) => (
                  <WordResult key={hit[0]} hit={hit} open={() => open({ lexeme: hit[0] })} />
                )),
            )}
            {section(
              "classics",
              classicHits
                .slice(0, size)
                .map((classic) => (
                  <ClassicResult key={classic.id} item={classic} open={() => open({ classic })} />
                )),
            )}
            {section(
              "texts",
              <ul>
                {hits.slice(0, size).map((v) => {
                  const ref = [v.book, v.chapter, v.verse].join(".");
                  return (
                    <li className="ref-pair" key={ref}>
                      <button
                        className="study-result study-ref"
                        type="button"
                        onClick={() => loc.onJump(v.book, v.chapter, v.verse)}
                      >
                        <span>{readingLabel(ref, lang)}</span>
                        <span>
                          <Mark text={v.text} terms={terms} />
                        </span>
                        <IconChevronRight />
                      </button>
                      {!chapter && <Pin textRef={ref} />}
                    </li>
                  );
                })}
              </ul>,
            )}
            {(!featured || filter || matched.length > 1) &&
              section(
                "trails",
                <div className="path-grid">{matched.slice(0, size).map(tile)}</div>,
              )}
            {section("lexicon", ids.slice(0, size).map(word))}
            {section("entries", entries.slice(0, size).map(easton))}
            {!filter && !Object.values(count).some(Boolean) && (
              <p role="status">
                {!failed && (!data || (!chapter && !corpus))
                  ? t("reader.studyLoading")
                  : r("noMatch")}
              </p>
            )}
          </>
        ) : (
          <>
            {!inline && (
              <div className="desk-samples">
                {(lang === "zh"
                  ? ["约3:16–17；罗5:8", "信心", "G26", "加利利"]
                  : ["John 3:16–17; Rom 5:8", "Faith", "G26", "Galilee"]
                ).map((s) => (
                  <button type="button" key={s} onClick={() => change(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
            {lang === "zh" && (
              <div className="desk-samples" data-testid="aq-shelf">
                {Object.values(aquiferKinds).map((label) => (
                  <button key={label} type="button" onClick={() => change(label)}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            {lang === "zh" && <Classics open={(classic) => open({ classic })} />}
            <div className="study-meta">
              <strong>{r("trails")}</strong>
              <div className="desk-chips">
                {groups.map((g) => (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={g === group}
                    data-testid={"group-" + g}
                    onClick={() => setGroup(g)}
                  >
                    {r(g)}
                  </button>
                ))}
              </div>
            </div>
            <div className="path-grid">
              {paths
                .filter((_, i) => STUDY_PATHS[i]!.group === group)
                .slice(0, inline && !expanded ? 3 : undefined)
                .map(tile)}
            </div>
            {inline && (
              <button
                type="button"
                className="desk-expand"
                aria-expanded={expanded}
                onClick={() => expand(!expanded)}
              >
                {expanded ? r("collapse") : r("allPaths")}
                <Icon name={expanded ? "up" : "down"} />
              </button>
            )}
            {!inline && (
              <small>
                {r("eachWord")} · {t("reader.compareHint")}
              </small>
            )}
            {inline && (
              <>
                <h4>
                  {t("reader.studyDictVerse")} · {ids.length}
                </h4>
                <small>
                  {data
                    ? ids.length
                      ? r("translations")
                      : r("noWords")
                    : t("reader.studyLoading")}
                </small>
                {ids.map(word)}
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
