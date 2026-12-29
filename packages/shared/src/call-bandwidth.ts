import { type CallQuality, watchPeerQuality } from "./call-quality.js";

type Limits = {
  maxBitrate?: number | null;
  maxFramerate?: number | null;
  scaleResolutionDownBy?: number | null;
};
type Sender<P> = { getParameters(): P; setParameters(p: P): Promise<void> };
type Level = CallQuality["level"];

// Let WebRTC handle congestion within these ceilings. Never enable a track,
// raise an application limit or modify the negotiated simulcast layers.
function encoder<P extends { encodings: Limits[] }>(
  find: () => Sender<P> | undefined,
  video: boolean,
) {
  let current: Sender<P> | undefined;
  let original: Limits | undefined;
  let applied: Level = "good";
  let wanted: Level = "good";
  let busy = false;
  let stopped = false;
  function set(level: Level) {
    wanted = level;
    if (stopped || busy) return;
    try {
      const sender = find();
      if (!sender) return;
      if (current !== sender) {
        current = sender;
        original = undefined;
        applied = "good";
      }
      if (applied === level) return;
      const params = sender.getParameters();
      const enc = params?.encodings?.[0];
      if (!enc || params.encodings.length !== 1) return;
      original ??= {
        maxBitrate: enc.maxBitrate,
        ...(video
          ? { scaleResolutionDownBy: enc.scaleResolutionDownBy, maxFramerate: enc.maxFramerate }
          : {}),
      };
      if (level === "good") Object.assign(enc, original);
      else {
        const poor = level === "poor";
        const cap = video ? (poor ? 220000 : 540000) : poor ? 20000 : 32000;
        enc.maxBitrate = Math.min(cap, original.maxBitrate ?? Infinity);
        if (video) {
          enc.maxFramerate = Math.min(poor ? 12 : 20, original.maxFramerate ?? Infinity);
          enc.scaleResolutionDownBy = Math.max(poor ? 2 : 1.5, original.scaleResolutionDownBy ?? 1);
        }
      }
      busy = true;
      void sender
        .setParameters(params)
        .then(() => {
          applied = level;
          if (level === "good") original = undefined;
        })
        .catch(() => {
          /* A concurrent negotiation can invalidate the transaction. */
        })
        .finally(() => {
          busy = false;
          if (wanted !== level) set(wanted);
        });
    } catch {
      busy = false;
    }
  }
  return {
    set,
    stop() {
      stopped = true;
    },
  };
}

export function adaptiveMedia<P extends { encodings: Limits[] }>(
  find: (kind: "audio" | "video") => Sender<P> | undefined,
) {
  const audio = encoder(() => find("audio"), false);
  const video = encoder(() => find("video"), true);
  let level: Level = "good";
  let nextGood = 0;
  let stopped = false,
    recovering = false;
  let stopReading: (() => void) | undefined;
  let delay: ReturnType<typeof setTimeout> | undefined;
  let restore: ReturnType<typeof setTimeout> | undefined;
  function apply() {
    if (stopped) return;
    audio.set(level);
    video.set(recovering ? "poor" : level);
  }
  function sample(report: CallQuality | undefined) {
    if (!report || stopped) return;
    // The sampler has already required two better measurements. Ramp
    // video up one step at a time after a bad link, even on a new route.
    if (report.level === "good" && level === "poor") {
      level = "fair";
      nextGood = 1;
    } else if (report.level === "good" && nextGood > 0) nextGood--;
    else {
      level = report.level;
      nextGood = 0;
    }
    apply();
  }
  return {
    sample,
    connected(peer: Parameters<typeof watchPeerQuality>[0]) {
      if (!stopped && !stopReading) stopReading = watchPeerQuality(peer, sample);
    },
    disconnected() {
      stopReading?.();
      stopReading = undefined;
    },
    negotiated() {
      if (stopped) return;
      clearTimeout(delay);
      clearTimeout(restore);
      delay = setTimeout(() => {
        recovering = true;
        apply();
        restore = setTimeout(() => {
          recovering = false;
          apply();
        }, 8000);
      }, 450);
    },
    stop() {
      stopped = true;
      stopReading?.();
      clearTimeout(delay);
      clearTimeout(restore);
      audio.stop();
      video.stop();
    },
  };
}
