export type VoiceNote = { durationMs: number; waveform: number[] };
export const MAX_RECORD_MS = 5 * 60 * 1000;
export const MIN_RECORD_MS = 500;
export function validVoice(v: VoiceNote) {
  return (
    Number.isInteger(v?.durationMs) &&
    v.durationMs >= MIN_RECORD_MS &&
    v.durationMs <= MAX_RECORD_MS &&
    Array.isArray(v.waveform) &&
    v.waveform.length <= 48 &&
    v.waveform.every((value) => Number.isInteger(value) && value >= 0 && value <= 100)
  );
}
export function voicePeaks(samples: number[], size = 36) {
  if (!samples.length) return [];
  return Array.from({ length: size }, (_, i) => {
    const first = Math.floor((i * samples.length) / size);
    const last = Math.ceil(((i + 1) * samples.length) / size);
    return Math.max(...samples.slice(first, last));
  });
}
