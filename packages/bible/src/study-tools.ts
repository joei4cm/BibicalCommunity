import { BOOK_LIST } from "./books.js";
import { assertAllowedContentSource, isDisallowedContentSource } from "./content-policy.js";

/** Minimal fetch shape so this package stays free of DOM lib typings. */
export type StudyFetchInit = Record<string, unknown>;
export type StudyFetch = (
  input: string,
  init?: StudyFetchInit,
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

function runtimeFetch(input: string, init?: StudyFetchInit) {
  const f = (globalThis as { fetch?: StudyFetch }).fetch;
  if (!f) throw new Error("fetch is not available in this runtime");
  return f(input, init);
}

/** getBible Commentaries CDN — public-domain chapter/verse entries. */
export const GETBIBLE_COMMENTARIES_BASE = "https://commentaries.getbible.net/v1";

export type StudyCommentaryId =
  | "mhcc-zh"
  | "mhcc"
  | "mhc"
  | "clarke"
  | "jfb"
  | "barnes"
  | "wesley"
  | "tsk";

export interface StudyCommentaryMeta {
  id: StudyCommentaryId;
  name: string;
  /** Localized display names when available. */
  nameI18n?: Partial<Record<"zh" | "en" | "ja", string>>;
  license: string;
  language: "en" | "zh";
  /** When true, treat entries primarily as cross-reference chains (串珠). */
  crossRefStyle?: boolean;
  /** getBible module id when different from StudyCommentaryId (e.g. mhcc-zh → mhcc). */
  remoteId?: string;
}

/** Local seed / cache root for Chinese Matthew Henry Concise chapters. */
export const MHCC_ZH_LOCAL_BASE = "/study/mhcc-zh";

/** Curated PD commentaries with verse-level positioning via getBible. */
const STUDY_COMMENTARIES_ALL: StudyCommentaryMeta[] = [
  {
    id: "mhcc-zh",
    name: "马太·亨利简明（随书版）",
    nameI18n: {
      zh: "马太·亨利简明（随书版）",
      en: "Matthew Henry Concise (bundled)",
      ja: "マシュー・ヘンリー簡約（収録版）",
    },
    license: "Public Domain EN · Chinese CC0 pack / on-demand MT",
    language: "zh",
    remoteId: "mhcc",
  },
  {
    id: "mhcc",
    name: "Matthew Henry Concise",
    nameI18n: { zh: "马太·亨利简明（英文）", en: "Matthew Henry Concise", ja: "マシュー・ヘンリー簡約" },
    license: "Public Domain",
    language: "en",
  },
  {
    id: "mhc",
    name: "Matthew Henry Complete",
    nameI18n: { zh: "马太·亨利全本（英文）", en: "Matthew Henry Complete", ja: "マシュー・ヘンリー全本" },
    license: "Public Domain",
    language: "en",
  },
  {
    id: "clarke",
    name: "Adam Clarke",
    nameI18n: {
      zh: "亚当·克拉克",
      en: "Adam Clarke",
      ja: "アダム・クラーク",
    },
    license: "Public Domain",
    language: "en",
  },
  {
    id: "jfb",
    name: "Jamieson-Fausset-Brown",
    nameI18n: {
      zh: "詹明逊-福塞特-布朗",
      en: "Jamieson-Fausset-Brown",
      ja: "Jamieson-Fausset-Brown",
    },
    license: "Public Domain",
    language: "en",
  },
  {
    id: "barnes",
    name: "Barnes' Notes",
    nameI18n: {
      zh: "巴恩斯注释",
      en: "Barnes' Notes",
      ja: "Barnes Notes",
    },
    license: "Public Domain",
    language: "en",
  },
  {
    id: "wesley",
    name: "John Wesley Notes",
    nameI18n: {
      zh: "约翰·卫斯理注释",
      en: "John Wesley Notes",
      ja: "ジョン・ウェ斯レー",
    },
    license: "Public Domain",
    language: "en",
  },
];

/** Policy-filtered commentary list (JW / Mormon sources excluded). */
export const STUDY_COMMENTARIES: StudyCommentaryMeta[] = STUDY_COMMENTARIES_ALL.filter(
  (c) =>
    !isDisallowedContentSource(
      c.id,
      c.remoteId,
      c.name,
      c.nameI18n?.zh,
      c.nameI18n?.en,
      c.nameI18n?.ja,
    ),
);

export function defaultStudyCommentaryId(lang: "zh" | "en" | "ja" | string): StudyCommentaryId {
  return lang === "zh" || String(lang).startsWith("zh") ? "mhcc-zh" : "mhcc";
}

export function commentaryDisplayName(
  meta: StudyCommentaryMeta,
  lang: "zh" | "en" | "ja" | string,
): string {
  const key = lang.startsWith("zh") ? "zh" : lang.startsWith("ja") ? "ja" : "en";
  return meta.nameI18n?.[key] ?? meta.name;
}

/** TSK is the primary open 串珠 source (also hosted as a getBible commentary). */
export const STUDY_CROSSREF_SOURCE: StudyCommentaryMeta = {
  id: "tsk",
  name: "Treasury of Scripture Knowledge",
  license: "Public Domain",
  language: "en",
  crossRefStyle: true,
};

// The legacy "mhcc-zh" pack contains untranslated and partially translated
// entries even when chapter.language is "zh". Ignore isolated Latin names.
export function bundledCommentaryLanguage(text: string): "en" | "mixed" | "zh" {
  if (!/[一-龥]/.test(text)) return "en";
  return /(?:[A-Za-z]+[.,;:!?]?\s+){5}[A-Za-z]+/.test(text) ? "mixed" : "zh";
}

export interface CommentaryEntry {
  verses?: number[];
  book: number;
  chapter: number;
  verse: number;
  osis?: string;
  text: string;
  references?: CommentaryReference[];
}

export interface CommentaryReference {
  text?: string;
  ref: string;
  osis?: string;
  book?: number;
  chapter?: number;
  verse?: number;
  verses?: number[];
}

export interface CommentaryChapter {
  commentary: string;
  language?: string;
  book: number;
  name?: string;
  chapter: number;
  entries: CommentaryEntry[];
}

export interface StrongsEntry {
  lemma: string;
  translit: string;
  gloss: string;
  kjv: string;
  lang: "greek" | "hebrew" | string;
}

export type StrongsDictionary = Record<string, StrongsEntry>;

/** Protestant canon order → getBible book number (1–66). */
export function bookNumberFromId(bookId: string): number | null {
  const idx = BOOK_LIST.findIndex(
    (b) => b.id === bookId || b.id.toLowerCase() === bookId.toLowerCase(),
  );
  return idx >= 0 ? idx + 1 : null;
}

export function bookIdFromNumber(n: number): string | undefined {
  return BOOK_LIST[n - 1]?.id;
}

function commentaryChapterUrl(commentaryId: string, bookNum: number, chapter: number): string {
  return `${GETBIBLE_COMMENTARIES_BASE}/${encodeURIComponent(commentaryId)}/${bookNum}/${chapter}.json`;
}

function mhccZhLocalUrl(bookNum: number, chapter: number): string {
  return `${MHCC_ZH_LOCAL_BASE}/${bookNum}/${chapter}.json`;
}

const chapterCache = new Map<string, Promise<CommentaryChapter>>();
const translateCache = new Map<string, string>();

/** Split long commentary prose into MyMemory-sized chunks (~420 chars). */
export function chunkForTranslation(text: string, maxLen = 420): string[] {
  const parts = text.split(/(?<=[.!?。！？])\s+|\n+/);
  const out: string[] = [];
  let buf = "";
  for (const part of parts) {
    const next = buf ? `${buf} ${part}` : part;
    if (next.length <= maxLen) {
      buf = next;
      continue;
    }
    if (buf) out.push(buf);
    if (part.length <= maxLen) {
      buf = part;
    } else {
      for (let i = 0; i < part.length; i += maxLen) out.push(part.slice(i, i + maxLen));
      buf = "";
    }
  }
  if (buf) out.push(buf);
  return out.filter(Boolean);
}

async function translateEnToZh(text: string, init?: StudyFetchInit): Promise<string> {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;
  const hit = translateCache.get(trimmed);
  if (hit) return hit;

  const chunks = chunkForTranslation(trimmed);
  const translated: string[] = [];
  for (const chunk of chunks) {
    const cached = translateCache.get(chunk);
    if (cached) {
      translated.push(cached);
      continue;
    }
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=en|zh-CN`;
    try {
      const res = await runtimeFetch(url, init);
      if (!res.ok) {
        translated.push(chunk);
        continue;
      }
      const data = (await res.json()) as {
        responseData?: { translatedText?: string };
      };
      let zh = data.responseData?.translatedText?.trim() || chunk;
      if (
        zh.startsWith("MYMEMORY WARNING") ||
        zh.includes("QUERY LENGTH LIMIT") ||
        zh.includes("PLEASE SELECT TWO DISTINCT LANGUAGES")
      ) {
        zh = chunk;
      }
      translateCache.set(chunk, zh);
      translated.push(zh);
    } catch {
      translated.push(chunk);
    }
  }
  const joined = translated.join("\n");
  translateCache.set(trimmed, joined);
  return joined;
}

export async function loadLocalMhccZh(
  bookNum: number,
  chapter: number,
  init?: StudyFetchInit,
): Promise<CommentaryChapter | null> {
  try {
    const res = await runtimeFetch(mhccZhLocalUrl(bookNum, chapter), init);
    if (!res.ok) return null;
    const data = (await res.json()) as CommentaryChapter;
    if (!data || !Array.isArray(data.entries)) return null;
    return { ...data, commentary: "mhcc-zh", language: "zh" };
  } catch {
    return null;
  }
}

async function fetchMhccZhChapter(
  bookId: string,
  bookNum: number,
  chapter: number,
  init?: StudyFetchInit,
): Promise<CommentaryChapter> {
  const local = await loadLocalMhccZh(bookNum, chapter, init);
  if (local) return local;

  const en = await fetchRemoteCommentaryChapter("mhcc", bookId, bookNum, chapter, init);
  const entries: CommentaryEntry[] = [];
  for (const entry of en.entries) {
    entries.push({
      ...entry,
      text: await translateEnToZh(entry.text, init),
    });
  }
  return {
    commentary: "mhcc-zh",
    language: "zh",
    book: bookNum,
    name: en.name,
    chapter,
    entries,
  };
}

async function fetchRemoteCommentaryChapter(
  remoteId: string,
  bookId: string,
  bookNum: number,
  chapter: number,
  init?: StudyFetchInit,
): Promise<CommentaryChapter> {
  const res = await runtimeFetch(commentaryChapterUrl(remoteId, bookNum, chapter), init);
  if (!res.ok) {
    throw new Error(`Commentary ${remoteId} ${bookId} ${chapter}: HTTP ${res.status}`);
  }
  const data = (await res.json()) as CommentaryChapter;
  if (!data || !Array.isArray(data.entries)) {
    throw new Error(`Invalid commentary payload for ${remoteId}`);
  }
  return data;
}

export async function fetchCommentaryChapter(
  commentaryId: string,
  bookId: string,
  chapter: number,
  init?: StudyFetchInit,
): Promise<CommentaryChapter> {
  assertAllowedContentSource(commentaryId);
  const bookNum = bookNumberFromId(bookId);
  if (!bookNum) {
    throw new Error(`Unknown book: ${bookId}`);
  }
  const key = `${commentaryId}:${bookNum}:${chapter}`;
  const hit = chapterCache.get(key);
  if (hit) return hit;

  const promise = (async () => {
    if (commentaryId === "mhcc-zh") {
      return fetchMhccZhChapter(bookId, bookNum, chapter, init);
    }
    const meta = STUDY_COMMENTARIES.find((c) => c.id === commentaryId);
    const remoteId = meta?.remoteId ?? commentaryId;
    assertAllowedContentSource(remoteId, meta?.name);
    return fetchRemoteCommentaryChapter(remoteId, bookId, bookNum, chapter, init);
  })();

  chapterCache.set(key, promise);
  try {
    return await promise;
  } catch (err) {
    chapterCache.delete(key);
    throw err;
  }
}

/** Entries for a verse: exact match, else nearest prior verse note, else chapter-level (verse 0). */
export function entriesForVerse(chapter: CommentaryChapter, verse: number): CommentaryEntry[] {
  const exact = chapter.entries.filter((e) => e.verse === verse || e.verses?.includes(verse));
  if (exact.length) return exact;
  const prior = chapter.entries
    .filter((e) => !e.verses?.length && e.verse > 0 && e.verse <= verse)
    .sort((a, b) => b.verse - a.verse);
  if (prior[0]) return [prior[0]];
  return chapter.entries.filter((e) => e.verse === 0);
}

export interface CrossRefHit {
  label: string;
  osis?: string;
  bookId?: string;
  chapter?: number;
  verse?: number;
  theme?: string;
}

/** Flatten TSK-style commentary into clickable cross-reference hits for a verse. */
export function crossRefsForVerse(chapter: CommentaryChapter, verse: number): CrossRefHit[] {
  const entries = entriesForVerse(chapter, verse);
  const out: CrossRefHit[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    const themeLine = entry.text.split("\n")[0]?.replace(/\.$/, "").trim();
    const theme =
      themeLine && themeLine.length < 80 && !/^\d+\s/.test(themeLine) ? themeLine : undefined;
    if (entry.references?.length) {
      let themeUsed = false;
      for (const r of entry.references) {
        const bookId = r.book ? bookIdFromNumber(r.book) : undefined;
        // Skip self-reference to the current verse.
        if (r.book === chapter.book && r.chapter === chapter.chapter && r.verse === verse) {
          continue;
        }
        const key = r.osis ?? r.ref;
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push({
          label: r.ref || r.osis || key,
          osis: r.osis,
          bookId,
          chapter: r.chapter,
          verse: r.verse,
          theme: !themeUsed ? theme : undefined,
        });
        themeUsed = true;
      }
    }
  }
  return out;
}

export async function fetchCrossRefs(
  bookId: string,
  chapter: number,
  verse: number,
  init?: StudyFetchInit,
): Promise<CrossRefHit[]> {
  const data = await fetchCommentaryChapter(STUDY_CROSSREF_SOURCE.id, bookId, chapter, init);
  return crossRefsForVerse(data, verse);
}

/** Normalize user input like "g26", "26", "H3068" → "G26" / "H3068". */
export function normalizeStrongsId(raw: string, fallbackLang?: "greek" | "hebrew"): string | null {
  const t = raw.trim().toUpperCase().replace(/^STRONG'?S?\s*/i, "");
  const m = t.match(/^([GH])?\s*0*(\d{1,5})$/);
  if (!m) return null;
  const num = Number(m[2]);
  if (!Number.isFinite(num) || num < 1) return null;
  let prefix = m[1];
  if (!prefix) {
    if (fallbackLang === "hebrew") prefix = "H";
    else if (fallbackLang === "greek") prefix = "G";
    else prefix = num <= 8674 && fallbackLang !== "greek" ? "G" : "G";
  }
  return `${prefix}${num}`;
}

let strongsCache: StrongsDictionary | null = null;
let strongsLoading: Promise<StrongsDictionary> | null = null;
let verseStrongsCache: Record<string, string[]> | null = null;
let verseStrongsLoading: Promise<Record<string, string[]>> | null = null;
let eastonCache: EastonDictionary | null = null;
let eastonLoading: Promise<EastonDictionary> | null = null;

/** Default public paths served by the web app (Open Scriptures Strong's + Macula + Easton). */
export const DEFAULT_STRONGS_URL = "/study/strongs.json";
export const DEFAULT_NT_VERSE_STRONGS_URL = "/study/nt-verse-strongs.json";
export const DEFAULT_OT_VERSE_STRONGS_URL = "/study/ot-verse-strongs.json";
export const DEFAULT_EASTON_URL = "/study/easton.json";

/** Easton's Bible Dictionary: headword → definition senses (PD / MIT pack). */
export type EastonDictionary = Record<string, string[]>;

export interface EastonHit {
  headword: string;
  definitions: string[];
}

/** Offline seed — common lemmas when the full dictionary has not loaded yet. */
export const STRONGS_SEED: StrongsDictionary = {
  G25: {
    lemma: "ἀγαπάω",
    translit: "agapáō",
    gloss: "to love (in a social or moral sense)",
    kjv: "beloved, love",
    lang: "greek",
  },
  G26: {
    lemma: "ἀγάπη",
    translit: "agápē",
    gloss: "love, i.e. affection or benevolence; specially (plural) a love-feast",
    kjv: "(feast of) charity(-ably), dear, love",
    lang: "greek",
  },
  G225: {
    lemma: "ἀλήθεια",
    translit: "alḗtheia",
    gloss: "truth",
    kjv: "true, truly, truth, verity",
    lang: "greek",
  },
  G2316: {
    lemma: "θεός",
    translit: "theós",
    gloss: "a deity, especially the supreme Divinity",
    kjv: "God, god(-ly, -ward)",
    lang: "greek",
  },
  G2424: {
    lemma: "Ἰησοῦς",
    translit: "Iēsoûs",
    gloss: "Jesus (i.e. Jehoshua), the name of our Lord",
    kjv: "Jesus",
    lang: "greek",
  },
  G2962: {
    lemma: "κύριος",
    translit: "kýrios",
    gloss: "supreme in authority, i.e. controller; by implication, Master",
    kjv: "God, Lord, master, Sir",
    lang: "greek",
  },
  G3056: {
    lemma: "λόγος",
    translit: "lógos",
    gloss: "something said (including the thought); by implication, a topic, also reasoning",
    kjv: "account, cause, communication, word",
    lang: "greek",
  },
  G3598: {
    lemma: "ὁδός",
    translit: "hodós",
    gloss: "a road; by implication, a progress; figuratively, a mode or means",
    kjv: "journey, (high-)way",
    lang: "greek",
  },
  G3962: {
    lemma: "πατήρ",
    translit: "patḗr",
    gloss: "a father (literally or figuratively, near or more remote)",
    kjv: "father, parent",
    lang: "greek",
  },
  G4102: {
    lemma: "πίστις",
    translit: "pístis",
    gloss: "persuasion, i.e. credence; moral conviction",
    kjv: "assurance, belief, faith",
    lang: "greek",
  },
  G4151: {
    lemma: "πνεῦμα",
    translit: "pneûma",
    gloss: "a current of air, i.e. breath; figuratively, a spirit",
    kjv: "ghost, life, spirit(-ual, -ually), mind",
    lang: "greek",
  },
  G2222: {
    lemma: "ζωή",
    translit: "zōḗ",
    gloss: "life (literally or figuratively)",
    kjv: "life(-time)",
    lang: "greek",
  },
  G1515: {
    lemma: "εἰρήνη",
    translit: "eirḗnē",
    gloss: "peace; by implication, prosperity",
    kjv: "one, peace, quietness, rest, + set at one again",
    lang: "greek",
  },
  G3875: {
    lemma: "παράκλητος",
    translit: "paráklētos",
    gloss: "an intercessor, consoler",
    kjv: "advocate, comforter",
    lang: "greek",
  },
  H3068: {
    lemma: "יְהֹוָה",
    translit: "Yᵉhôvâh",
    gloss: "the self-Existent or Eternal; name of God",
    kjv: "Jehovah, the Lord",
    lang: "hebrew",
  },
  H430: {
    lemma: "אֱלֹהִים",
    translit: "ʼĕlôhîym",
    gloss: "gods in the ordinary sense; specifically of the supreme God",
    kjv: "angels, exceeding, God, gods, judges",
    lang: "hebrew",
  },
  H7307: {
    lemma: "רוּחַ",
    translit: "rûwach",
    gloss: "wind; by resemblance breath, i.e. a sensible (or even violent) exhalation",
    kjv: "air, anger, blast, breath, cool, courage, mind, spirit",
    lang: "hebrew",
  },
};

export async function loadStrongsDictionary(
  url: string = DEFAULT_STRONGS_URL,
): Promise<StrongsDictionary> {
  if (strongsCache) return strongsCache;
  if (strongsLoading) return strongsLoading;
  strongsLoading = (async () => {
    try {
      const res = await runtimeFetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as StrongsDictionary;
      strongsCache = { ...STRONGS_SEED, ...data };
      return strongsCache;
    } catch {
      // Do not cache a fallback as a complete dictionary after a transient read failure.
      return { ...STRONGS_SEED };
    } finally {
      strongsLoading = null;
    }
  })();
  return strongsLoading;
}

export function lookupStrongs(
  id: string,
  dict: StrongsDictionary = strongsCache ?? STRONGS_SEED,
): { id: string; entry: StrongsEntry } | null {
  const normalized = normalizeStrongsId(id);
  if (!normalized) return null;
  const entry = dict[normalized];
  if (!entry) return null;
  return { id: normalized, entry };
}

// Short Chinese lookup cues for common words. A cue does not specify which
// sense applies in a particular passage. Keep the full lexical entry visible.
export const STRONGS_ZH: Readonly<Record<string, string>> = {
  G25: "爱，爱人", G26: "爱，爱心", G3056: "道，话语", G4102: "信，信心",
  G5485: "恩典，恩惠", G2316: "神", G2889: "世界，世人", G2222: "生命",
  G5457: "光", G5456: "声音", G4151: "灵，风，气息", G746: "起初，开端",
  G1515: "平安，和平", G225: "真理，真实", G3956: "一切，所有", G1223: "借着，经过",
  G846: "他，她，它，自己", G1096: "成为，发生", G1411: "能力，力量", G5207: "儿子",
  G5204: "水", G5547: "基督，受膏者", G2424: "耶稣", G2962: "主，主人",
  G4678: "智慧", G1680: "盼望", G4982: "拯救，医治", G4991: "救恩，拯救",
  G32: "使者，天使", G1343: "义，公义",
  H430: "神，诸神", H3068: "耶和华", H7965: "平安，和平", H2617: "慈爱，恩慈",
  H7307: "灵，风，气息", H1697: "话语，事情", H7225: "起初，开端", H1254: "创造",
  H216: "光", H7462: "牧养，放牧", H157: "爱", H3820: "心，心思",
  H776: "地，大地", H8064: "天，天空", H5315: "生命，魂", H1288: "赐福，称颂",
  H3117: "日，白昼",
  H4872:"摩西", G1056:"加利利", H3389:"耶路撒冷", G2419:"耶路撒冷",
  H1732:"大卫", G4074:"彼得", G3972:"保罗", H85:"亚伯拉罕",
  G4166:"牧人，牧者", G740:"饼，食物", G4335:"祷告，祈祷", G40:"圣洁，圣徒",
  G1344:"称义，显为义", G5486:"恩赐", H1285:"约，盟约", G1242:"约，遗命",
  H7676:"安息日", G4521:"安息日，一周", G386:"复活，起来", G4716:"十字架",
  G1321:"教导", G3101:"门徒，学生", G3341:"悔改，转变心意", G4100:"相信，信靠",
  H539:"坚立，信靠", G264:"犯罪，偏离", G266:"罪", G859:"赦免，释放",
  G1656:"怜悯，慈悲", H7356:"怜恤，慈悲", H5769:"长久，永远", G166:"永恒的",
  G18:"良善，美好", G3131:"吗哪", H3899:"饼，粮食", H4325:"水",
  H7218:"头，首领", H2896:"善，美好", H6213:"做，造", H1961:"是，成为",
  G3004:"说，称为", G2532:"和，也", G3754:"因为，说明所说内容", G1722:"在…里面",
  G1510:"是，存在", G2036:"说，讲", G932:"国度，王权", G1124:"经文，圣经",
  G4396:"先知", G652:"使徒，奉差遣的人", G1785:"诫命，命令", G2098:"福音，好消息",
  G1577:"教会，会众", G2212:"寻找，寻求", G1093:"地，土地", G3772:"天，天空",
  G5281:"忍耐，坚忍", G5043:"儿女，孩子", H8085:"听，听从", H8416:"赞美",
  H3478:"以色列", H3063:"犹大", H4428:"王，君王", H1818:"血",
  G37:"使成圣，分别为圣", G3306:"住，常在，停留", G3708:"看见，察觉",
};

export function searchStrongs(
  query: string,
  dict: StrongsDictionary = strongsCache ?? STRONGS_SEED,
  limit = 24,
): Array<{ id: string; entry: StrongsEntry }> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const byId = lookupStrongs(q, dict);
  if (byId) return [byId];

  const out: Array<{ id: string; entry: StrongsEntry }> = [];
  for (const [id, entry] of Object.entries(dict)) {
    const hay = `${id} ${entry.lemma} ${entry.translit} ${entry.gloss} ${entry.kjv}`.toLowerCase();
    if (hay.includes(q) || STRONGS_ZH[id]?.includes(q)) {
      out.push({ id, entry });
      if (out.length >= limit) break;
    }
  }
  return out;
}

async function fetchVerseStrongsMap(url: string): Promise<Record<string, string[]>> {
  try {
    const res = await runtimeFetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as Record<string, string[]>;
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

/**
 * Load NT Macula Greek verse→Strong's map.
 * Prefer {@link loadVerseStrongs} when OT coverage is also needed.
 */
export async function loadNtVerseStrongs(
  url: string = DEFAULT_NT_VERSE_STRONGS_URL,
): Promise<Record<string, string[]>> {
  return fetchVerseStrongsMap(url);
}

/** Load OT Macula Hebrew verse→Strong's map (seeded key chapters). */
export async function loadOtVerseStrongs(
  url: string = DEFAULT_OT_VERSE_STRONGS_URL,
): Promise<Record<string, string[]>> {
  return fetchVerseStrongsMap(url);
}

/**
 * Merged NT + OT verse→Strong's map (OT keys win on collision).
 * Cached for the reader dictionary tab.
 */
export async function loadVerseStrongs(
  ntUrl: string = DEFAULT_NT_VERSE_STRONGS_URL,
  otUrl: string = DEFAULT_OT_VERSE_STRONGS_URL,
): Promise<Record<string, string[]>> {
  if (verseStrongsCache) return verseStrongsCache;
  if (verseStrongsLoading) return verseStrongsLoading;
  verseStrongsLoading = (async () => {
    const [nt, ot] = await Promise.all([
      loadNtVerseStrongs(ntUrl),
      loadOtVerseStrongs(otUrl),
    ]);
    const index = { ...nt, ...ot };
    if (Object.keys(nt).length && Object.keys(ot).length) verseStrongsCache = index;
    return index;
  })().finally(() => {
    verseStrongsLoading = null;
  });
  return verseStrongsLoading;
}

export function verseStrongsKey(bookId: string, chapter: number, verse: number): string {
  return `${bookId}.${chapter}.${verse}`;
}

export function strongsForVerse(
  map: Record<string, string[]>,
  bookId: string,
  chapter: number,
  verse: number,
): string[] {
  return map[verseStrongsKey(bookId, chapter, verse)] ?? [];
}

export async function loadEastonDictionary(
  url: string = DEFAULT_EASTON_URL,
): Promise<EastonDictionary> {
  if (eastonCache) return eastonCache;
  if (eastonLoading) return eastonLoading;
  eastonLoading = (async () => {
    try {
      const res = await runtimeFetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as EastonDictionary;
      eastonCache = data && typeof data === "object" ? data : {};
      return eastonCache;
    } catch {
      return {};
    } finally {
      eastonLoading = null;
    }
  })();
  return eastonLoading;
}

export function lookupEaston(
  headword: string,
  dict: EastonDictionary,
): EastonHit | null {
  const q = headword.trim();
  if (!q || !dict) return null;
  if (dict[q]) return { headword: q, definitions: dict[q]! };
  const lower = q.toLowerCase();
  for (const [key, definitions] of Object.entries(dict)) {
    if (key.toLowerCase() === lower) return { headword: key, definitions };
  }
  return null;
}

/** Search Easton's Bible Dictionary by headword or definition text. */
export function searchEaston(
  query: string,
  dict: EastonDictionary,
  limit = 16,
): EastonHit[] {
  const q = query.trim().toLowerCase();
  if (!q || !dict) return [];
  const exact = lookupEaston(q, dict);
  if (exact) return [exact];

  const headHits: EastonHit[] = [];
  const bodyHits: EastonHit[] = [];
  for (const [headword, definitions] of Object.entries(dict)) {
    const hw = headword.toLowerCase();
    if (hw.startsWith(q) || hw.includes(q)) {
      headHits.push({ headword, definitions });
      if (headHits.length >= limit) break;
      continue;
    }
    if (bodyHits.length + headHits.length >= limit) continue;
    const body = definitions.join(" ").toLowerCase();
    if (body.includes(q)) bodyHits.push({ headword, definitions });
  }
  return [...headHits, ...bodyHits].slice(0, limit);
}

/** Clear in-memory caches (tests). */
export function resetStudyToolCaches(): void {
  chapterCache.clear();
  translateCache.clear();
  strongsCache = null;
  strongsLoading = null;
  verseStrongsCache = null;
  verseStrongsLoading = null;
  eastonCache = null;
  eastonLoading = null;
}
