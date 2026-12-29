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
  "创世记",
  "出埃及记",
  "诗篇",
  "箴言",
  "以赛亚书",
  "马太福音",
  "马可福音",
  "路加福音",
  "约翰福音",
  "使徒行传",
  "罗马书",
  "哥林多前书",
  "哥林多后书",
  "以弗所书",
  "腓立比书",
  "希伯来书",
  "雅各书",
  "启示录",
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
