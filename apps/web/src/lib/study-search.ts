import {
  BOOK_LIST,
  STRONGS_ZH,
  STUDY_PATHS,
  studyNote,
  normalizeStrongsId,
  type StrongsDictionary,
  type EastonDictionary,
} from "@logoshome/bible";
import { passage, type ScriptureHit } from "./reading";

export type Scope = "all" | "ot" | "nt" | "book" | "chapter";
export function searchText(
  corpus: string[][][],
  terms: string[],
  scope: Scope,
  book: string,
  chapter: number,
) {
  const hits: ScriptureHit[] = [];
  if (!terms.length) return hits;
  for (const [i, chapters] of corpus.entries()) {
    const meta = BOOK_LIST[i]!;
    if (scope === "nt" || scope === "ot") {
      if (meta.testament !== scope) continue;
    } else if (scope !== "all" && book !== meta.id) continue;
    for (const [c, verses] of chapters.entries()) {
      if (scope === "chapter" && c + 1 !== chapter) continue;
      for (const [v, text] of verses.entries()) {
        if (terms.every((t) => text.includes(t)) && !/^[a-z]{1,3}$/i.test(text))
          hits.push({ book: meta.id, chapter: c + 1, verse: v + 1, text });
      }
    }
  }
  return hits;
}

const fold = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/ς/g, "σ");
export function makeLexicon(dict: StrongsDictionary) {
  const rows = Object.entries(dict).map(([id, e]) => ({
    id,
    terms: [e.lemma, e.translit, ...(STRONGS_ZH[id] ?? "").split("，")].map(fold),
    detail: fold(e.gloss + " " + (e.kjv ?? "")),
  }));
  return (term: string) => {
    const exact = normalizeStrongsId(term);
    if (exact) return dict[exact] ? [exact] : [];
    const q = fold(term);
    if (!q) return [];
    const topics = new Set(
      STUDY_PATHS.filter((x) =>
        [...Object.values(x.title), ...(studyNote(x.title.en)?.aliases ?? [])].some(
          (t) => fold(t) === q,
        ),
      ).flatMap((x) => x.words),
    );
    const ids: string[] = [],
      partial: string[] = [],
      body: string[] = [];
    for (const { id, terms, detail } of rows) {
      if (terms.includes(q)) ids.push(id);
      else if (terms.some((t) => t.includes(q))) partial.push(id);
      else if (detail.includes(q)) body.push(id);
    }
    return [...new Set([...ids, ...topics, ...partial, ...body])].filter((id) => dict[id]);
  };
}

export function matchEaston(term: string, dict: EastonDictionary) {
  const q = term.toLowerCase();
  if (!q) return [];
  const direct = STUDY_PATHS.find((item) =>
    [...Object.values(item.title), ...(studyNote(item.title.en)?.aliases ?? [])].some(
      (t) => t.toLowerCase() === q,
    ),
  );
  const exact: string[] = [],
    prefix: string[] = [],
    part: string[] = [],
    body: string[] = [];
  if (direct && Object.hasOwn(dict, direct.title.en)) exact.push(direct.title.en);
  const english = /[a-z]/.test(q);
  if (english)
    for (const id of Object.keys(dict)) {
      const key = id.toLowerCase();
      if (key === q) exact.push(id);
      else if (key.startsWith(q)) prefix.push(id);
      else if (key.includes(q)) part.push(id);
      else if (q.length >= 3 && dict[id]!.some((d) => d.toLowerCase().includes(q))) body.push(id);
    }
  return [...new Set([...exact, ...prefix, ...part, ...body])];
}
export function canonicalRef(raw: string) {
  const p = passage(raw);
  return p
    ? [p.book, p.chapter, p.verseStart ?? 1].join(".") + (p.verseEnd ? "-" + p.verseEnd : "")
    : null;
}
