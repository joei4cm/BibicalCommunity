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
const spellings = new Map([
  ["创世纪", "创世记"],
  ["出埃及纪", "出埃及记"],
  ["利未纪", "利未记"],
  ["民数纪", "民数记"],
  ["申命纪", "申命记"],
  ["路得纪", "路得记"],
  ["约书亚纪", "约书亚记"],
  ["马太福因", "马太福音"],
  ["马可福因", "马可福音"],
  ["约翰福因", "约翰福音"],
  ["路加福因", "路加福音"],
  ["使徒行转", "使徒行传"],
  ["以福所书", "以弗所书"],
  ["以弗所输", "以弗所书"],
  ["腓立比输", "腓立比书"],
  ["启事录", "启示录"],
  ["启示路", "启示录"],
]);
const chapters = new Map(BOOK_LIST.map((book) => [book.name.zh, book.chapters]));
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
    [...chapters.keys(), ...spellings.keys()].join("|") +
    ")" +
    "([ \\t]*第?[ \\t]*)([1-9][0-9]{0,2}|[一二三四五六七八九十百零]{1,5})([ \\t]*)(章|篇|张|[:：](?=[0-9]))",
  "gu",
);

export function refineReferences(text: string) {
  return text.replace(
    citation,
    (original, heard: string, gap: string, number: string, space: string, unit: string) => {
      const book = spellings.get(heard) ?? heard;
      const chapter = numbers.get(number) ?? Number(number);
      if (!(chapter >= 1 && chapter <= (chapters.get(book) ?? 0))) return original;
      if (unit === "篇" && book !== "诗篇") return original;
      if (unit === "张" && !gap.includes("第")) return original;
      return book + gap + number + space + (unit === "张" ? "章" : unit);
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
  if (mixed < high * 0.08) mono.set(strongest);
  let peak = 0;
  for (const v of mono) peak = Math.max(peak, Math.abs(v));
  if (peak >= 0.012 && peak < 0.4) {
    const gain = Math.min(4, 0.65 / peak);
    for (let i = 0; i < mono.length; i++) mono[i] = mono[i]! * gain;
  }
  return mono;
}
