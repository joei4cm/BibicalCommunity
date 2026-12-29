// All input is decoded at 16 kHz. Prefer a quiet 180 ms gap near a
// sentence boundary and keep every frame, including the final short pause.
export function speechSegments(samples: Float32Array, rate = 16000) {
  const segments: Float32Array[] = [];
  const half = Math.floor(rate * 0.09);
  let offset = 0;
  while (samples.length - offset > rate * 55) {
    const end = Math.min(offset + 48 * rate, samples.length - rate * 10);
    let best = end;
    let score = Infinity;
    for (let center = end; center >= end - 7 * rate; center -= Math.ceil(rate / 40)) {
      let energy = 0;
      for (let i = center - half; i < center + half; i++) energy += samples[i]! ** 2;
      if (energy < score) {
        score = energy;
        best = center;
      }
    }
    segments.push(samples.subarray(offset, best));
    offset = best;
  }
  segments.push(samples.subarray(offset));
  return segments;
}

export type SpeechProgress = { done: number; total: number; words: string[] };
export async function recognizeSegments(
  segments: Float32Array[],
  signal: AbortSignal,
  recognize: (samples: Float32Array) => Promise<string>,
  progress: (value: SpeechProgress) => void,
  previous: string[] = [],
) {
  const words = previous.slice();
  const report = () =>
    progress({ done: words.length, total: segments.length, words: words.slice() });
  signal.throwIfAborted();
  report();
  for (let i = words.length; i < segments.length; i++) {
    signal.throwIfAborted();
    let part = "";
    try {
      part = await recognize(segments[i]!);
    } catch (e) {
      if (!(e instanceof Error && e.message === "speechEmpty")) throw e;
    }
    signal.throwIfAborted();
    words.push(part.trim());
    report();
  }
  return words.filter(Boolean).join("\n");
}
