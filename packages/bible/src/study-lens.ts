import { bookNumberFromId } from "./study-tools.js";

export type WordHit = [key: string, lemma: string, gloss: string, codes: string[]];
export type Sense = { gloss: string; definition: string; refs: number[] };
export type WordArticle = { lemma: string; codes: string[]; authors: string[]; senses: Sense[] };
export type WordSelection = { lexeme: string; here?: number[] };
export type LensNote = {
  id: string;
  title: string;
  start: number;
  end: number;
  text: string;
  kind: "context" | "note" | "question";
  terms?: string[];
};
type Chapter = { notes: LensNote[]; words: Record<number, [string, string, string][]> };
export type LensPage = { notes: LensNote[]; words: [string, string, string][]; here: number[] };

const site = "https://github.com/BibleAquifer/";
export const lensSources = {
  note: [
    "翻译注释",
    "unfoldingWord® Translation Notes © 2022 unfoldingWord，Mission Mutual 中文改编，繁转简。",
    site + "UWTranslationNotes",
  ],
  question: [
    "经文问答",
    "unfoldingWord® Translation Questions © 2022 unfoldingWord，Mission Mutual 中文改编，繁转简。",
    site + "UWTranslationQuestions",
  ],
  context: [
    "段落背景",
    "Biblica Study Notes © 2023 Biblica Inc.，Mission Mutual 中文改编，繁转简。",
    site + "BiblicaStudyNotes",
  ],
  key: [
    "圣经关键词",
    "Biblica Study Notes (Key Terms) © 2023 Biblica Inc.，Mission Mutual 中文改编，繁转简。",
    site + "BiblicaStudyNotesKeyTerms",
  ],
  translation: [
    "翻译词典",
    "unfoldingWord® Translation Words © 2022 unfoldingWord，Mission Mutual 中文改编。",
    site + "UWTranslationWords",
  ],
  h: [
    "希伯来语词典",
    "UBS Dictionary of Biblical Hebrew © 2023 United Bible Societies，改编自 Semantic Dictionary of Biblical Hebrew。",
    site + "UBSHebrewDictionary",
  ],
  g: [
    "希腊语词典",
    "UBS Dictionary of the Greek New Testament © 2023 United Bible Societies，源自 Semantic Dictionary of Biblical Greek 与 Louw–Nida。",
    site + "UBSGreekNTDictionary",
  ],
} as const;
export const lensCredit =
  "加利利选编中文释义和经文索引，采用 CC BY-SA 4.0。上游未标明中文审校等级，请结合上下文阅读。";
export const lensTabs = ["words", "note", "context", "question"] as const;
export type LensTab = (typeof lensTabs)[number];
export const lensLabels = { words: "原文", note: "译注", context: "背景", question: "问答" };
export function lensCount(page: LensPage, tab: LensTab) {
  return tab === "words" ? page.words.length : page.notes.filter((n) => n.kind === tab).length;
}
export function lensSummary(note: LensNote) {
  return note.kind === "context" || !note.text.includes("\n")
    ? note.title
    : note.text.split("\n")[0]!.replace(/^# /, "");
}
export function lensBody(note: LensNote) {
  return note.kind === "context" || !note.text.includes("\n")
    ? note.text
    : note.text.split("\n").slice(1).join("\n");
}
export function orderSenses(article: WordArticle, here: number[] = []) {
  const rows = article.senses.map((s) => ({ ...s, current: here.some((v) => s.refs.includes(v)) }));
  return rows.sort((a, b) => Number(b.current) - Number(a.current));
}
const fold = (word: string) =>
  word.trim().normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/ς/g, "σ");
export function lensSearch(index: WordHit[]) {
  const entries = index.map((hit) => ({
    hit,
    lemma: fold(hit[1]),
    glosses: hit[2].split(/[;；,，、]/).map(fold),
  }));
  return (raw: string) => {
    const key = fold(raw);
    if (!key) return [];
    const code = /^([gha])\s*0*(\d+)([a-z]?)$/.exec(key);
    if (code)
      return index.filter((hit) => hit[3].includes(code[1]!.toUpperCase() + code[2] + code[3]));
    const exact: WordHit[] = [],
      other: WordHit[] = [];
    for (const { hit, lemma, glosses } of entries) {
      if (lemma === key || glosses.includes(key)) exact.push(hit);
      else if (key.length > 1 && (lemma.includes(key) || glosses.some((x) => x.includes(key))))
        other.push(hit);
    }
    return [...exact, ...other];
  };
}

export function studyLens(read: <T>(part: string, key: string) => Promise<T>) {
  let search: Promise<ReturnType<typeof lensSearch>> | undefined;
  return {
    async verse(book: string, chapter: number, verse: number, end = verse): Promise<LensPage> {
      const b = bookNumberFromId(book);
      if (!b) throw new Error("unknown_book");
      const data = await read<Chapter>("lens-book-" + b, "lens-" + b + "-" + chapter);
      const start = chapter * 1000;
      const notes = data.notes.filter((x) => x.start <= start + end && x.end >= start + verse);
      const here: number[] = [];
      const words = new Map<string, [string, string, string]>();
      for (let i = verse; i <= end; i++) {
        here.push(b * 1000000 + start + i);
        for (const [key, lemma, gloss] of data.words[i] ?? []) {
          const match = words.get(key);
          if (!match) words.set(key, [key, lemma, gloss]);
          else if (!match[2].split(" / ").includes(gloss)) match[2] += " / " + gloss;
        }
      }
      return { notes, here, words: [...words.values()] };
    },
    async search(raw: string) {
      if (!raw.trim()) return [];
      search ??= read<WordHit[]>("lens-index", "lens-index")
        .then(lensSearch)
        .catch((e) => {
          search = undefined;
          throw e;
        });
      return (await search)(raw);
    },
    word(key: string) {
      return read<WordArticle>(
        "lens-" + key[0] + "-" + Math.floor(Number(key.slice(1)) / 500),
        key,
      );
    },
  };
}
