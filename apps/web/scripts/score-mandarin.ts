// Run locally with "pnpm --filter @logoshome/web exec tsx scripts/score-mandarin.ts reference.txt hypothesis.txt".
// One utterance per line, including empty recognizer results. Print aggregate counts only.
import { readFileSync } from "node:fs";
import { cleanTranscript, refineReferences } from "../src/lib/mandarin";

const lines = (name: string) =>
  readFileSync(name, "utf8").replace(/\r/g, "").replace(/\n$/, "").split("\n");
function characters(value: string) {
  return Array.from(
    value
      .normalize("NFC")
      .replace(/<unk>/g, "�")
      .replace(/[\p{P}\s]/gu, ""),
  );
}
function errors(reference: string[], transcript: string[]) {
  let prev = Array.from({ length: transcript.length + 1 }, (_, i) => i);
  for (const char of reference) {
    const next = [prev[0]! + 1];
    for (let i = 0; i < transcript.length; i++) {
      next.push(
        Math.min(next[i]! + 1, prev[i + 1]! + 1, prev[i]! + Number(char !== transcript[i])),
      );
    }
    prev = next;
  }
  return prev[transcript.length]!;
}
const [ref, hyp] = process.argv.slice(2);
if (!ref || !hyp) throw Error("Expected reference and hypothesis paths");
const references = lines(ref);
const hypotheses = lines(hyp);
if (references.length !== hypotheses.length) throw Error("Line counts must match");
let count = 0,
  before = 0,
  after = 0,
  improved = 0,
  regressed = 0;
for (const [i, line] of references.entries()) {
  const expected = characters(line);
  if (!expected.length) throw Error("Missing reference on line " + (i + 1));
  const raw = cleanTranscript(hypotheses[i]!, "zh-CN");
  const a = errors(expected, characters(raw));
  const b = errors(expected, characters(refineReferences(raw)));
  count += expected.length;
  before += a;
  after += b;
  if (a > b) improved++;
  if (a < b) regressed++;
}
console.log({
  samples: references.length,
  characters: count,
  before,
  after,
  improved,
  regressed,
  beforeCER: before / count,
  afterCER: after / count,
});
