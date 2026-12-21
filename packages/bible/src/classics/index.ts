import { parseRef } from "../refs.js";
import { hc } from "./hc.js";
import { wsc } from "./wsc.js";
import { creeds, fathers } from "./witnesses.js";

export type Question = [number, string, string, string, ...string[]];
export type Witness = {
  title: string;
  source: string;
  edition: string;
  body: string;
  guide: string;
  refs: string[];
};

export const classicSeries = {
  creed: {
    description: "4 份 · 信仰告白",
    name: "历代信经",
    tradition: "早期教会与西方信经传统",
    aliases: ["信经", "信經", "信条", "creed"],
  },
  father: {
    description: "12 篇 · 节译",
    name: "教父选读",
    tradition: "早期教会文献",
    aliases: ["教父", "教父著作", "教父選讀", "fathers"],
  },
  hc: {
    description: "52 个主日 · 129 问",
    name: "海德堡要理问答",
    tradition: "欧陆改革宗 · 1563 年",
    aliases: ["海德堡", "海德堡要理", "海德堡要理問答", "海德堡教理问答", "hc", "heidelberg"],
  },
  wsc: {
    description: "107 问 · 改革宗",
    name: "威斯敏斯特小要理问答",
    tradition: "威斯敏斯特传统 · 改革宗 · 17 世纪",
    aliases: [
      "小要理",
      "小要理问答",
      "威斯敏斯特",
      "威斯敏斯特小要理",
      "威斯敏斯特小要理問答",
      "威敏小要理",
      "韦斯敏斯德",
      "wsc",
      "westminster",
    ],
  },
};
export type Series = keyof typeof classicSeries;
export const classicKeys = Object.keys(classicSeries) as Series[];

export type Classic = {
  id: string;
  series: Series;
  number: number;
  title: string;
  body: string;
  refs: string[];
  section: string;
  guide?: string;
  url: string;
};

const standards =
  "https://github.com/ReformedDevs/christian-standards/blob/30a52cd15b858aca943db433242dabc6eb51de3d/";
const patristic =
  "https://github.com/gregorycrane/nicenefathers/blob/4eb88bc1d116edee81b83eb71bfeda46ef973b47/";
const days = [
  1, 3, 6, 9, 12, 16, 20, 24, 26, 27, 29, 31, 33, 35, 37, 40, 45, 46, 50, 53, 54, 57, 59, 62, 65,
  69, 72, 75, 78, 80, 83, 86, 88, 92, 96, 99, 101, 103, 104, 105, 108, 110, 112, 113, 116, 120, 122,
  123, 124, 125, 126, 127,
];
function questionPart(series: "hc" | "wsc", n: number) {
  if (series === "hc") {
    const day = days.filter((start) => n >= start).length;
    return (
      "主日 " +
      day +
      " · " +
      (n <= 2 ? "安慰" : n <= 11 ? "人的愁苦" : n <= 85 ? "人的得救" : "感恩的生活")
    );
  }
  if (n <= 3) return "人生目的与圣经";
  if (n <= 12) return "神、创造与护理";
  if (n <= 20) return "堕落与恩典";
  if (n <= 28) return "救赎主";
  if (n <= 38) return "救赎的施行";
  if (n <= 81) return "律法与十诫";
  if (n <= 87) return "信心与悔改";
  if (n <= 97) return "圣道与圣礼";
  return "祷告与主祷文";
}

function questions(series: "hc" | "wsc", rows: Question[]): Classic[] {
  const url =
    standards + "catechisms/" + (series === "hc" ? "heidelberg-1563" : "wsc-1648") + ".json";
  return rows.map(([number, title, body, ...refs]) => ({
    id: series + "-" + number,
    series,
    number,
    title,
    body,
    refs,
    section: questionPart(series, number),
    url,
  }));
}
function readings(series: "father" | "creed", rows: Witness[]): Classic[] {
  return rows.map(({ title, body, source, edition, guide, refs }, i) => ({
    id: series + "-" + (i + 1),
    series,
    number: i + 1,
    title,
    body,
    section: source,
    guide,
    refs,
    url:
      series === "father"
        ? patristic + edition + ".xml"
        : standards + "creeds/" + edition + ".json",
  }));
}
export const classicBooks = {
  creed: readings("creed", creeds),
  father: readings("father", fathers),
  hc: questions("hc", hc),
  wsc: questions("wsc", wsc),
};
const all = classicKeys.flatMap((k) => classicBooks[k]);
export const classicLicense = "https://creativecommons.org/licenses/by-sa/4.0/";
export function classicCredit(series: Series) {
  return (
    (series === "father"
      ? "据《尼西亚前教父集》及《尼西亚与后尼西亚教父集》英译本节译。莱比锡大学 Gregory Crane、Matt Munson 与 Digital Divide Data 整理的 TEI 文本采用 CC BY-SA 4.0。"
      : series === "creed"
        ? "据历史信经编写中文研读译文、要点或节选。英文参考文本由 ReformedDevs 整理。"
        : "依据历史问答编写中文摘要，保留题号。英文对照资料由 ReformedDevs 整理。摘要不代替原典或教会审订译本。") +
    "加利利选配经文。中文编写及改编内容采用 CC BY-SA 4.0，未逐条进行神学校审。"
  );
}
export function classicLabel(item: Classic) {
  return item.series === "hc" || item.series === "wsc"
    ? classicSeries[item.series].name + " · 第 " + item.number + " 问"
    : classicSeries[item.series].name + " · " + item.number;
}
function fold(s: string) {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/尼西亞/g, "尼西亚")
    .replace(/信經/g, "信经")
    .replace(/尼西亚信经/g, "尼西亚")
    .replace(/奧古斯丁/g, "奥古斯丁")
    .replace(/禱告/g, "祷告")
    .replace(/復活/g, "复活")
    .replace(/亞他那修/g, "亚他那修")
    .replace(/三位一[体體]/g, "三一");
}
const records = all.map((item) => ({
  item,
  title: fold(item.title + " " + item.section),
  text: fold(item.body + (item.guide ?? "")),
}));
export function searchClassics(query: string) {
  const q = fold(query);
  if (!q) return [];
  for (const key of classicKeys) {
    const { name, aliases } = classicSeries[key];
    for (const alias of [name, ...aliases]) {
      if (q === fold(alias)) return classicBooks[key];
      if (q.startsWith(fold(alias))) {
        const suffix = q.slice(fold(alias).length);
        const num = suffix.match(/^(?:第|#)?(\d+)[问問]?$/);
        if (num) return classicBooks[key].filter((i) => i.number === Number(num[1]));
      }
    }
  }
  const day = q.match(/^(?:海德堡|hc)?(?:第(\d+)主日|主日(\d+))$/);
  if (day)
    return classicBooks.hc.filter((i) =>
      i.section.startsWith("主日 " + Number(day[1] ?? day[2]) + " "),
    );
  const list: Classic[] = [],
    more: Classic[] = [];
  for (const { item, title, text } of records) {
    if (title.includes(q)) list.push(item);
    else if (q.length > 1 && text.includes(q)) more.push(item);
  }
  return [...list, ...more];
}

const anchors = new Map<string, Classic[]>();
for (const row of all)
  for (const ref of row.refs) {
    const parsed = parseRef(ref);
    if (!parsed?.verseStart) continue;
    for (let v = parsed.verseStart; v <= (parsed.verseEnd ?? parsed.verseStart); v++) {
      const key = [parsed.book, parsed.chapter, v].join(".");
      const items = anchors.get(key) ?? [];
      if (!items.includes(row)) items.push(row);
      anchors.set(key, items);
    }
  }
export function classicsForVerse(reference: string) {
  return anchors.get(reference) ?? [];
}

// Each reading belongs to at most one day. This also lets a reader entering
// from a verse or search result discover the other readings for that day.
const week: [string, string, string[]][] = [
  [
    "心在哪里得着安息？",
    "把「属于谁」和「为何而活」放在一起读。今天最影响你安排时间的是哪一种盼望？",
    ["father-9", "hc-1", "wsc-1"],
  ],
  [
    "在万物被造以前",
    "从约翰所说的「道」开始。信经为什么特意把「受生」和「受造」分开？",
    ["creed-2", "hc-24", "wsc-6"],
  ],
  [
    "一幅受损的画像",
    "画家怎样修复一幅画像？试着用迦克墩信仰定义的用语说明这个比喻能表达什么，又有哪些局限。",
    ["father-8", "creed-3", "hc-35"],
  ],
  [
    "听见以后",
    "把奥古斯丁的故事与两套问答并读。读经前你想求什么，读完又准备做什么？",
    ["father-10", "hc-21", "wsc-90"],
  ],
  [
    "一张琴上的弦",
    "在同一群体里，谁在帮助别人，谁正在领受帮助？请留意这两种角色如何互换。",
    ["father-3", "father-1", "hc-55"],
  ],
  [
    "在主日相聚",
    "读一段第二世纪的聚会记录。哪些细节仍然熟悉？读到今天的经文时，你愿意把哪一句话带给不能来聚会的人？",
    ["father-6", "hc-103", "wsc-60"],
  ],
  [
    "用自己的话祷告",
    "读完《忏悔录》卷十的选段，安静片刻。用「我们」开头，写一句也为身旁的人而求的祷告。",
    ["father-11", "hc-116", "wsc-100"],
  ],
];
export const classicWeek = week.map(([title, prompt, ids], i) => ({
  label: "第 " + (i + 1) + " 天 · " + title,
  prompt,
  readings: ids.map((id) => all.find((item) => item.id === id)!),
}));
export function classicDay(item: Classic) {
  return classicWeek.find((day) => day.readings.some((row) => row.id === item.id));
}
