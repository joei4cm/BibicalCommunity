import { BOOK_LIST } from "./books.js";
import { resolveBookId, ZH_ABBR_KEYS } from "./book-aliases.js";
import { bookAbbr } from "./book-abbr.js";

export type BibleCounts = number[][];
export type BookReference = { book: string; start: number; end: number };
const short: Record<string, string> = {
  Jn: "John",
  Mt: "Matt",
  Mk: "Mark",
  Lk: "Luke",
  Ps: "Ps",
  Psalm: "Ps",
  Ro: "Rom",
};
const names = new Map<string, string>();
for (const b of BOOK_LIST) {
  for (const key of [b.name.en, bookAbbr(b.id, "en"), b.id, b.name.zh, bookAbbr(b.id)])
    names.set(key.replace(/\s/g, "").toLowerCase(), b.id);
}
for (const a of ZH_ABBR_KEYS) names.set(normalize(a), resolveBookId(a)!);
for (const [alias, id] of Object.entries(short)) names.set(alias.toLowerCase(), id);
const aliases = [...names.keys()]
  .sort((a, b) => b.length - a.length)
  .map((x) =>
    x
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/^([123])/, "$1\\s*")
      .replace("songofsolomon", "song\\s*of\\s*solomon"),
  )
  .join("|");
const digits = "零一二三四五六七八九";
const cn = "零〇一二三四五六七八九十百";
function number(s: string) {
  if (/^\d+$/.test(s)) return Number(s);
  let value = 0,
    pending = 0;
  for (const ch of s.replaceAll("〇", "零")) {
    if (ch === "十" || ch === "百") {
      value += (pending || 1) * (ch === "十" ? 10 : 100);
      pending = 0;
    } else pending = pending * 10 + digits.indexOf(ch);
  }
  return value + pending;
}
const n = "(\\d{1,3}|[" + cn + "]{1,5})";
const marker = "(?:" + n + "\\s*[.:章篇]\\s*第?\\s*|([" + cn + "]{1,5})(?=[0-9]))";
// Compact Chinese citations such as 罗八28 use two different numeral systems.
const expr = new RegExp(
  "(" +
    aliases +
    ")\\s*\\.?\\s*第?" +
    marker +
    n +
    "(?!\\d)\\s*[节節]?" +
    "(?:\\s*[-–—‑~至到]\\s*(?:" +
    n +
    "\\s*[:.章篇]\\s*)?" +
    n +
    "(?!\\d)\\s*[节節]?)?",
  "gi",
);
const chapterTitle = new RegExp(
  "^(" + aliases + ")\\s*第?" + n + "(?:章|篇)?(?:$|\\s|[·：:])",
  "i",
);
const index = new Map(BOOK_LIST.map((b, i) => [b.id, i]));
function lookup(token: string) {
  return names.get(token.toLowerCase().replace(/\s/g, ""))!;
}
function valid(counts: BibleCounts, book: string, c: number, v: number) {
  return v > 0 && v <= (counts[index.get(book)!]?.[c - 1] ?? 0);
}
function normalize(raw: string) {
  return raw
    .normalize("NFKC")
    .replace(
      /[羅詩創賽約書門來傳結瑪彌猶啟]/g,
      (s) => "罗诗创赛约书门来传结玛弥犹启"["羅詩創賽約書門來傳結瑪彌猶啟".indexOf(s)]!,
    );
}
export function epubChapter(title: string, counts: BibleCounts) {
  const match = chapterTitle.exec(normalize(title.trim()));
  if (!match) return;
  const book = lookup(match[1]!),
    chapter = number(match[2]!);
  if (valid(counts, book, chapter, 1))
    return { book, chapter, last: counts[index.get(book)!]![chapter - 1]! };
}
export function epubReferences(raw: string, counts: BibleCounts): BookReference[] {
  const results: BookReference[] = [];
  const text = normalize(raw);
  expr.lastIndex = 0;
  for (let m; (m = expr.exec(text)) && results.length < 32; ) {
    const [, key, c, compact, v, to, last] = m;
    if (/[a-z]/i.test(key!) && m.index && /[a-z0-9]/i.test(text[m.index - 1]!)) continue;
    const book = lookup(key!),
      a = number(c ?? compact!),
      z = to ? number(to) : a;
    const first = number(v!),
      end = last ? number(last) : first;
    if (
      !valid(counts, book, a, first) ||
      !valid(counts, book, z, end) ||
      z < a ||
      (z === a && end < first)
    )
      continue;
    results.push({ book, start: a * 1000 + first, end: z * 1000 + end });
  }
  return results;
}

export function epubVerse(
  scope: ReturnType<typeof epubChapter>,
  id: string,
  text: string,
  counts: BibleCounts,
) {
  if (!scope) return;
  const match = /^v(\d{1,3})$/i.exec(id);
  if (!match) return;
  const first = Number(match[1]);
  const last = Number(new RegExp("^" + first + "\\s*[-–—]\\s*(\\d{1,3})").exec(text)?.[1] ?? first);
  const { book, chapter } = scope;
  if (first > last || !valid(counts, book, chapter, first) || !valid(counts, book, chapter, last))
    return;
  return { book, start: chapter * 1000 + first, end: chapter * 1000 + last };
}
