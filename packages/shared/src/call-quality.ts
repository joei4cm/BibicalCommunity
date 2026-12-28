// Standard WebRTC stats are cumulative and reported in seconds. Compare each
// inbound stream to its own prior sample, including after an ICE handover.
type Stat = {
  id: string;
  type: string;
  kind?: string;
  selectedCandidatePairId?: string;
  nominated?: boolean;
  state?: string;
  currentRoundTripTime?: number;
  roundTripTime?: number;
  packetsReceived?: number;
  packetsLost?: number;
  jitter?: number;
};
export type CallQuality = {
  level: "good" | "fair" | "poor";
  rtt?: number;
  loss?: number;
  jitter?: number;
};
export function qualitySampler() {
  let previous = new Map<string, Stat>();
  let level: CallQuality["level"] | undefined;
  let improving = 0;
  return (stats: Stat[]): CallQuality | undefined => {
    const selected = stats.find(
      (s) => s.type === "transport" && s.selectedCandidatePairId,
    )?.selectedCandidatePairId;
    const pair = stats.find(
      (s) =>
        s.type === "candidate-pair" &&
        (selected ? s.id === selected : s.nominated && s.state === "succeeded"),
    );
    const delay =
      pair?.currentRoundTripTime ??
      stats.find((s) => s.type === "remote-inbound-rtp" && s.roundTripTime != null)?.roundTripTime;
    const rtt =
      delay != null && Number.isFinite(delay) && delay >= 0 ? Math.round(delay * 1000) : undefined;
    let loss: number | undefined, jitter: number | undefined;
    const current = new Map<string, Stat>();
    for (const s of stats) {
      if (s.type !== "inbound-rtp") continue;
      current.set(s.id, s);
      const old = previous.get(s.id);
      if (!old || old.packetsReceived == null || s.packetsReceived == null) continue;
      const received = s.packetsReceived - old.packetsReceived;
      if (received < 0) continue;
      if (received && s.jitter != null && Number.isFinite(s.jitter))
        jitter = Math.max(jitter ?? 0, Math.round(s.jitter * 1000));
      if (s.packetsLost == null || old.packetsLost == null) continue;
      const dropped = Math.max(0, s.packetsLost - old.packetsLost);
      if (received + dropped >= 10)
        loss = Math.max(loss ?? 0, Math.round((100 * dropped) / (received + dropped)));
    }
    previous = current;
    if (rtt == null && loss == null && jitter == null) return;
    const poor = (loss ?? 0) >= 8 || (rtt ?? 0) >= 500 || (jitter ?? 0) >= 80;
    const fair = (loss ?? 0) >= 3 || (rtt ?? 0) >= 250 || (jitter ?? 0) >= 40;
    const next = poor ? "poor" : fair ? "fair" : "good";
    const rank = { good: 0, fair: 1, poor: 2 };
    if (!level || rank[next] >= rank[level] || ++improving >= 2) {
      level = next;
      improving = 0;
    }
    return { level, rtt, loss, jitter };
  };
}

export function watchCallQuality(
  read: () => Promise<Stat[]>,
  update: (quality: CallQuality | undefined) => void,
) {
  const sample = qualitySampler();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function poll() {
    let value;
    try {
      value = sample(await read());
    } catch {
      /* Some mobile stacks omit stats. */
    }
    if (stopped) return;
    update(value);
    timer = setTimeout(poll, 2500);
  }
  void poll();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
