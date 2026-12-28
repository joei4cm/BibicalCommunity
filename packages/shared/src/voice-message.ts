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

// Distances are CSS pixels / native points. Ignore diagonal jitter, and allow
// the user to pull back from cancel before releasing.
export function voiceDrag(dx: number, dy: number) {
  const left = Math.max(0, -dx);
  const up = Math.max(0, -dy);
  if (up >= 64 && up > left * 1.12) return "lock";
  if (left >= 72 && left > up * 1.12) return "cancel";
  return "hold";
}

export function nextVoiceRate(speed: number) {
  return speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
}

export function voiceFraction(x: number, width: number) {
  return width > 0 ? Math.min(1, Math.max(0, x / width)) : 0;
}

export type VoiceSlot = { queue: VoiceQueue; id: string; next?: string };

// Only advance to the immediate neighbour in the rendered timeline. A missing
// player, text, recall, manual pause or a different thread breaks the chain.
export class VoiceQueue {
  private players = new Map<string, () => void>();
  private owner?: string;
  register(id: string, play: () => void) {
    this.players.set(id, play);
    return () => {
      if (this.players.get(id) !== play) return;
      this.players.delete(id);
      this.pause(id);
    };
  }
  start(id: string) {
    this.owner = id;
  }
  pause(id: string) {
    if (this.owner === id) this.owner = undefined;
  }
  finish(id: string, next?: string) {
    if (this.owner !== id) return;
    this.owner = undefined;
    if (next && id !== next) this.players.get(next)?.();
  }
}
