import { reduceRumble } from "./rumble";
import { BOOK_LIST } from "@logoshome/bible";

// Fixed vocabulary only. Never derive recognition hints from contacts or chat history.
const vocabulary = [
  "加利利",
  "圣经",
  "研经",
  "查经",
  "灵修",
  "读经",
  "经文",
  "团契",
  "祷告",
  "代祷",
  "主日",
  "敬拜",
  "赞美",
  "福音",
  "耶稣基督",
  "圣灵",
  "恩典",
  "平安",
  "以马内利",
  "哈利路亚",
  "阿们",
  "耶路撒冷",
  "拿撒勒",
  "使徒",
  "门徒",
  "彼得",
  "保罗",
  "约翰",
  ...BOOK_LIST.map((book) => book.name.zh),
];

export function speechHints(language: string) {
  return /^zh(?:-|$)/i.test(language) ? vocabulary.slice() : [];
}

export function cleanTranscript(text: string, language: string) {
  if (!/^zh(?:-|$)/i.test(language)) return text.trim();
  // Join recognizer tokens without substituting ambiguous homophones or
  // damaging verse numbers, English words, paragraph breaks or URLs.
  return text
    .trim()
    .replace(/([\p{Script=Han}，。？！、；：])[ \t]+(?=[\p{Script=Han}，。？！、；：])/gu, "$1");
}

// Limit spelling suggestions to verifiable references. Ordinary conversation,
// numbers and names outside the matched phrase must remain untouched.
// Common Mandarin sound confusions in book names. Match a whole book at a
// chapter boundary only. An ambiguous title never wins by list order.
const groups = [
  "记纪际计季技剂继",
  "世事市式士视示是",
  "书输舒叔殊",
  "音因阴姻",
  "启起企",
  "路录陆露鹿",
  "太泰态",
  "福弗服伏扶符幅",
  "利力历立丽例励莉",
  "未位卫味谓魏为",
  "申身深伸",
  "命名",
  "师诗失施狮",
  "翰汉汗旱",
  "罗逻萝螺",
  "加家佳嘉迦",
  "可渴",
  "玛马码",
  "亚压雅娅",
  "以已乙椅蚁",
  "埃挨哀",
  "及急集级极吉",
  "前钱潜",
  "后候厚",
  "斯思司丝私",
  "伯博薄柏",
  "传转",
  "约曰",
  "母姆牡",
  "撒洒",
  "王亡",
  "箴真针珍",
  "篇偏",
  "林临邻",
  "哥歌割",
  "腓肥",
  "所锁索",
  "谷古股鼓",
  "巴八吧",
  "赛塞",
  "志至制智治致",
  "帖贴",
  "拉啦",
  "米弭",
];
const alternatives = new Map(
  groups.flatMap((group) => Array.from(group, (ch) => [ch, group] as const)),
);
const books = BOOK_LIST.map(({ name: { zh: name }, chapters }) => ({
  name,
  chapters,
  pattern: Array.from(name, (ch) =>
    alternatives.has(ch) ? "[" + alternatives.get(ch) + "]" : ch,
  ).join(""),
}));
const lookup = books.map((book) => ({ ...book, match: new RegExp("^" + book.pattern + "$", "u") }));
function resolveBook(heard: string) {
  const exact = lookup.find((book) => book.name === heard);
  if (exact) return exact;
  const matches = lookup.filter(
    (book) =>
      book.match.test(heard) &&
      Array.from(heard).filter((ch, i) => ch !== book.name[i]).length <= 2,
  );
  return matches.length === 1 ? matches[0] : undefined;
}
const digits = "零一二三四五六七八九";
function spokenNumber(n: number): string {
  if (n < 10) return digits[n]!;
  if (n < 100)
    return (n < 20 ? "" : digits[Math.floor(n / 10)]) + "十" + (n % 10 ? digits[n % 10] : "");
  const tail = n % 100;
  return (
    "一百" +
    (tail === 0
      ? ""
      : tail < 10
        ? "零" + digits[tail]
        : tail < 20
          ? "一" + spokenNumber(tail)
          : spokenNumber(tail))
  );
}
const numbers = new Map(
  Array.from({ length: 150 }, (_, i) => [spokenNumber(i + 1), i + 1] as const),
);
const citation = new RegExp(
  "(" +
    books.map((b) => b.pattern).join("|") +
    ")" +
    "([ \\t]*第?[ \\t]*)([1-9][0-9]{0,2}|最后一|[一二三四五六七八九十百零]{1,5})([ \\t]*)(章|篇|张|[:：](?=[0-9]))",
  "gu",
);

export function refineReferences(text: string) {
  return text.replace(
    citation,
    (original, heard: string, gap: string, number: string, space: string, unit: string) => {
      const book = resolveBook(heard);
      if (!book) return original;
      const chapter = number === "最后一" ? book.chapters : (numbers.get(number) ?? Number(number));
      if (!(chapter >= 1 && chapter <= book.chapters)) return original;
      if (unit === "篇" && book.name !== "诗篇") return original;
      if (unit === "张" && !gap.includes("第")) return original;
      return book.name + gap + number + space + (unit === "张" ? "章" : unit);
    },
  );
}

// Preserve speech when stereo channels have opposite polarities. A quiet
// recording gets bounded, peak-safe gain. Leave silence and normal audio alone.
export function speechMono(
  input: Pick<AudioBuffer, "length" | "numberOfChannels" | "getChannelData">,
) {
  const mono = new Float32Array(input.length);
  let strongest = input.getChannelData(0);
  let high = 0;
  for (let c = 0; c < input.numberOfChannels; c++) {
    const channel = input.getChannelData(c);
    let energy = 0;
    for (let i = 0; i < mono.length; i++) {
      const v = channel[i]!;
      mono[i] = mono[i]! + v / input.numberOfChannels;
      energy += v * v;
    }
    if (energy > high) {
      strongest = channel;
      high = energy;
    }
  }
  let mixed = 0;
  for (const v of mono) mixed += v * v;
  const cancelled = mixed < high * 0.08;
  if (cancelled) mono.set(strongest);
  reduceRumble(mono, cancelled ? high : mixed);
  let peak = 0;
  for (const v of mono) peak = Math.max(peak, Math.abs(v));
  if (peak > 1 || (peak >= 0.012 && peak < 0.4)) {
    const gain = peak > 1 ? 0.98 / peak : Math.min(4, 0.65 / peak);
    for (let i = 0; i < mono.length; i++) mono[i] = mono[i]! * gain;
  }
  return mono;
}
