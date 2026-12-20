import { sectionHeadingsFor } from "./section-headings.js";

type Labels = Record<"zh" | "en" | "ja", string>;
export interface StudyGuide {
  id: string;
  topic: Labels;
  question: Labels;
  refs: string[];
  title: string;
  author: string;
  url: string;
}

// Original prompts and reading selections. The external books are optional further
// reading, not sources for the questions. Bibliographic references: docs/reading.md.
export const STUDY_GUIDES: StudyGuide[] = [
  {
    id: "prayer",
    topic: { zh: "祷告", en: "Prayer", ja: "祈り" },
    question: {
      zh: "耶稣说，父已经知道我们的需要。再读保罗的话，祈求和感谢如何放在一起？",
      en: "Jesus says the Father knows our needs. How does Paul bring requests and thanksgiving together?",
      ja: "父は私たちの必要をご存じだとイエスは言います。パウロは願いと感謝をどう結びつけますか。",
    },
    refs: ["Matt.6.8", "Phil.4.6", "Col.4.2"],
    title: "得勝的祈禱",
    author: "D. L. Moody",
    url: "https://ebook.endao.co/zh-CN/book/1813",
  },
  {
    id: "heart",
    topic: { zh: "守心", en: "The heart", ja: "心を守る" },
    question: {
      zh: "箴言把心比作生命的源头。诗人向神求什么？耶稣又说，人的言语显出什么？",
      en: "What does the psalmist ask for, and what does Jesus say our words reveal about our hearts?",
      ja: "詩人は神に何を願いますか。人の言葉は心の何を表すとイエスは言いますか。",
    },
    refs: ["Prov.4.23", "Ps.51.10", "Luke.6.45"],
    title: "保守你心",
    author: "John Flavel",
    url: "https://ebook.endao.co/zh-CN/book/500",
  },
  {
    id: "contentment",
    topic: { zh: "知足", en: "Contentment", ja: "満ち足りる" },
    question: {
      zh: "保罗在哪些处境中学习知足？对照希伯来书，作者用什么应许劝勉读者？",
      en: "In what circumstances did Paul learn contentment? Which promise does Hebrews offer its readers?",
      ja: "パウロはどんな状況で満ち足りることを学びましたか。ヘブライ人への手紙はどんな約束を示しますか。",
    },
    refs: ["Phil.4.11", "Phil.4.12", "Heb.13.5"],
    title: "稀世珍宝",
    author: "Jeremiah Burroughs",
    url: "https://ebook.endao.co/zh-CN/book/718",
  },
  {
    id: "temptation",
    topic: { zh: "试探", en: "Temptation", ja: "誘惑" },
    question: {
      zh: "雅各怎样描述试探的起点？对照另外两节，人在试探中可以怎样回应，又能倚靠谁？",
      en: "Where does James trace the start of temptation? How can we respond and whom can we rely on?",
      ja: "誘惑はどこから始まるとヤコブは言いますか。どう応じ、誰に頼ることができますか。",
    },
    refs: ["Jas.1.14", "Matt.26.41", "1Cor.10.13"],
    title: "胜过罪与试探",
    author: "John Owen",
    url: "https://ebook.endao.co/zh-CN/book/569",
  },
  {
    id: "family",
    topic: { zh: "亲子", en: "Parenting", ja: "親子" },
    question: {
      zh: "申命记列出了哪些教导孩子的时刻？保罗提醒父母留心孩子怎样的感受？",
      en: "When does Deuteronomy suggest teaching children? Which feelings in children does Paul urge parents to notice?",
      ja: "申命記はいつ子どもに教えるよう勧めますか。パウロは子どものどんな気持ちに注意を促しますか。",
    },
    refs: ["Deut.6.7", "Eph.6.4", "Col.3.21"],
    title: "父母之道",
    author: "Paul David Tripp",
    url: "https://ebook.endao.co/zh-CN/book/1063",
  },
];

export function guideForVerse(ref: string) {
  return STUDY_GUIDES.find((guide) => guide.refs.includes(ref));
}

// Segment the *displayed* chapter. A verse may continue a section from the
// preceding chapter, and a translation may merge or omit a verse.
export function studySections(
  book: string,
  chapter: number,
  verses: { verse: number; verseEnd?: number }[],
) {
  if (!verses.length) return [];
  const headings = sectionHeadingsFor(book, chapter);
  const starts = new Map(headings.map((h) => [h.verse, h.title.zh]));
  const indices = verses.flatMap((v, i) => (i === 0 || starts.has(v.verse) ? [i] : []));
  return indices.map((index, i) => {
    const start = verses[index]!.verse;
    const last = verses[(indices[i + 1] ?? verses.length) - 1]!;
    return { index, start, end: last.verseEnd ?? last.verse, title: starts.get(start) };
  });
}
