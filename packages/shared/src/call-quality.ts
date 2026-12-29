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
  fractionLost?: number;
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
    let audioJitter = 0,
      videoJitter = 0;
    // Video packets arrive in frame-sized bursts. At the recovery cap of
    // 12 fps each frame is ~83 ms apart. Using voice thresholds for that
    // stream can keep a healthy link at the lowest cap indefinitely.
    function observeJitter(s: Stat) {
      if (s.jitter == null || !Number.isFinite(s.jitter) || s.jitter < 0) return;
      const ms = Math.round(s.jitter * 1000);
      if (s.kind === "video") videoJitter = Math.max(videoJitter, ms);
      else audioJitter = Math.max(audioJitter, ms);
      jitter = Math.max(audioJitter, videoJitter);
    }
    const current = new Map<string, Stat>();
    for (const s of stats) {
      if (s.type === "remote-inbound-rtp") {
        // RTCP's fractionLost describes our uplink over the report interval.
        // Do not infer a healthy connection from an absent receiver report.
        if (s.fractionLost != null && s.fractionLost >= 0 && s.fractionLost <= 1)
          loss = Math.max(loss ?? 0, Math.round(100 * s.fractionLost));
        observeJitter(s);
      }
      if (s.type !== "inbound-rtp") continue;
      current.set(s.id, s);
      const old = previous.get(s.id);
      if (!old || old.packetsReceived == null || s.packetsReceived == null) continue;
      const received = s.packetsReceived - old.packetsReceived;
      if (received < 0) continue;
      if (received) observeJitter(s);
      if (s.packetsLost == null || old.packetsLost == null) continue;
      const dropped = Math.max(0, s.packetsLost - old.packetsLost);
      if (received + dropped >= 10)
        loss = Math.max(loss ?? 0, Math.round((100 * dropped) / (received + dropped)));
    }
    previous = current;
    if (rtt == null && loss == null && jitter == null) return;
    const poor = (loss ?? 0) >= 8 || (rtt ?? 0) >= 500 || audioJitter >= 80 || videoJitter >= 180;
    const fair = (loss ?? 0) >= 3 || (rtt ?? 0) >= 250 || audioJitter >= 40 || videoJitter >= 100;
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

// The encoder keeps adapting while minimized. UI observers reuse that same
// sampling clock, so a second getStats loop cannot double-count a report.
type Peer = { getStats(): Promise<{ values(): Iterable<Stat> }> };
type Observer = (value: CallQuality | undefined) => void;
const subscriptions = new WeakMap<
  Peer,
  { listeners: Set<Observer>; stop: () => void; last?: CallQuality }
>();
export function watchPeerQuality(peer: Peer, callback: Observer) {
  let group = subscriptions.get(peer);
  if (!group) {
    const listeners = new Set<Observer>();
    const stop = watchCallQuality(
      async () => Array.from((await peer.getStats()).values()),
      (value) => {
        if (group) group.last = value;
        listeners.forEach((fn) => fn(value));
      },
    );
    group = { listeners, stop };
    subscriptions.set(peer, group);
  }
  group.listeners.add(callback);
  if (group.last) callback(group.last);
  return () => {
    group.listeners.delete(callback);
    if (!group.listeners.size) {
      group.stop();
      subscriptions.delete(peer);
    }
  };
}
