// One transport per active call. Only the caller negotiates a new ICE generation.
export class CallLink {
  readonly kind = "ws";
  private socket?: WebSocket;
  private stopped = false;
  private online = false;
  private joined = false;
  private attempts = 0;
  private pending: string[] = [];
  private deadline?: ReturnType<typeof setTimeout>;
  private retry?: ReturnType<typeof setTimeout>;
  private watchdog?: ReturnType<typeof setTimeout>;
  private ping?: ReturnType<typeof setInterval>;
  private receive?: (ev: { data: unknown }) => void;
  private ended?: () => void;

  constructor(
    private url: string,
    private note?: (message: string) => void,
  ) {
    this.connect();
  }

  addEventListener(type: string, listener: (ev: { data: unknown }) => void) {
    if (type === "message") this.receive = listener;
    if (type === "close") this.ended = () => listener({ data: null });
  }

  send(message: object) {
    if (this.stopped) return;
    const data = JSON.stringify(message);
    if (this.online && this.socket?.readyState === WebSocket.OPEN) {
      try {
        this.socket.send(data);
        return;
      } catch {
        this.lost();
      }
    }
    if (this.pending.length < 96) this.pending.push(data);
  }

  get ready() {
    return this.online && this.socket?.readyState === WebSocket.OPEN;
  }

  // Probe on foreground wake as well as periodically. A half-open TCP socket
  // can remain OPEN long after a mobile network handover.
  probe = () => {
    if (this.stopped) return;
    if (!this.socket && this.retry) {
      clearTimeout(this.retry);
      this.connect();
      return;
    }
    if (!this.online || !this.socket || this.watchdog) return;
    this.watchdog = setTimeout(() => this.lost(), 5500);
    try {
      this.socket.send('{"type":"ping"}');
    } catch {
      this.lost();
    }
  };

  private connect() {
    if (this.stopped || this.socket) return;
    this.retry = undefined;
    this.watchdog = setTimeout(() => this.lost(), 6000);
    try {
      const suffix = this.joined ? (this.url.includes("?") ? "&" : "?") + "resume=1" : "";
      const ws = (this.socket = new WebSocket(this.url + suffix));
      ws.onclose = (ev) => {
        if (this.socket !== ws) return;
        if (ev.reason === "replaced" || ev.code === 1008) this.fail();
        else this.lost();
      };
      ws.onerror = () => {
        if (this.socket === ws) this.lost();
      };
      ws.onmessage = (ev) => {
        if (this.socket !== ws) return;
        let type;
        try {
          type = JSON.parse(String(ev.data)).type;
        } catch {
          return;
        }
        // A notification before the join acknowledgement is not a usable
        // connection. Keep the handshake deadline running.
        if (!this.online && type !== "joined" && type !== "hangup") return;
        clearTimeout(this.watchdog);
        this.watchdog = undefined;
        if (type === "pong") return;
        if (type === "joined" && !this.online) {
          this.online = this.joined = true;
          clearTimeout(this.deadline);
          this.deadline = undefined;
          if (this.attempts) this.note?.("signal-restored");
          this.attempts = 0;
          this.ping = setInterval(this.probe, 9000);
          try {
            while (this.pending.length) {
              ws.send(this.pending[0]!);
              this.pending.shift();
            }
          } catch {
            this.lost();
            return;
          }
        }
        this.receive?.({ data: ev.data });
      };
    } catch {
      this.lost();
    }
  }

  private detach() {
    clearInterval(this.ping);
    clearTimeout(this.watchdog);
    this.watchdog = undefined;
    this.online = false;
    const ws = this.socket;
    this.socket = undefined;
    try {
      ws?.close();
    } catch {
      /* already gone */
    }
  }

  private lost() {
    if (this.stopped) return;
    this.detach();
    if (!this.deadline) {
      this.deadline = setTimeout(() => this.fail(), 22000);
      this.note?.("signal-reconnecting");
    }
    this.retry = setTimeout(() => this.connect(), Math.min(3200, 350 * 2 ** this.attempts++));
  }

  private fail() {
    if (this.stopped) return;
    this.close();
    this.ended?.();
  }

  close() {
    this.stopped = true;
    clearTimeout(this.deadline);
    clearTimeout(this.retry);
    this.pending.length = 0;
    this.detach();
  }
}

export function iceRecovery(restart: () => Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let recovering = false;
  let generation = 0;
  function stop() {
    generation++;
    clearTimeout(timer);
    attempts = 0;
    recovering = false;
  }
  // A blocked TURN path can finish gathering with no candidates. Some engines
  // stay in "new" forever, without emitting a disconnected or failed event.
  function watchInitial() {
    if (!recovering) {
      clearTimeout(timer);
      timer = setTimeout(() => schedule("stalled"), 6000);
    }
  }
  function schedule(reason: string) {
    if (reason === "connected") return stop();
    if (recovering && reason !== "resume") return;
    stop();
    recovering = true;
    const epoch = generation;
    const run = async () => {
      try {
        await restart();
      } catch {
        /* retry an interrupted negotiation */
      }
      if (epoch !== generation) return;
      if (++attempts < 4) timer = setTimeout(run, 5000);
    };
    timer = setTimeout(run, reason === "disconnected" ? 1800 : 200);
  }
  return { schedule, watchInitial, stop };
}

// During recovery leave capacity for voice. Re-read the current transaction
// before restoring the limits, without touching mute, tracks or screen sharing.
type Encoding = { maxBitrate?: number | null; scaleResolutionDownBy?: number | null };
export function recoveryVideo<P extends { encodings: Encoding[] }>(
  find: () =>
    | {
        getParameters: () => P;
        setParameters: (p: P) => Promise<void>;
      }
    | undefined,
) {
  let apply: ReturnType<typeof setTimeout> | undefined;
  let restore: ReturnType<typeof setTimeout> | undefined;
  let saved: Encoding | undefined;
  let stopped = false;
  function reduce() {
    if (stopped || saved) return;
    try {
      const sender = find();
      const params = sender?.getParameters();
      const enc = params?.encodings?.[0];
      if (!sender || !params || !enc || params.encodings.length !== 1) return;
      saved = { maxBitrate: enc.maxBitrate, scaleResolutionDownBy: enc.scaleResolutionDownBy };
      enc.maxBitrate = Math.min(250000, enc.maxBitrate ?? Infinity);
      enc.scaleResolutionDownBy = Math.max(2, enc.scaleResolutionDownBy ?? 1);
      void sender.setParameters(params).catch(() => {
        saved = undefined;
      });
      restore = setTimeout(() => {
        const previous = saved;
        saved = undefined;
        if (stopped || !previous || find() !== sender) return;
        try {
          const fresh = sender.getParameters();
          if (fresh.encodings.length !== 1) return;
          Object.assign(fresh.encodings[0]!, previous);
          void sender.setParameters(fresh).catch(() => {});
        } catch {
          /* transport closed */
        }
      }, 8000);
    } catch {
      saved = undefined;
    }
  }
  return {
    // Wait for the new description before changing the encoder. Otherwise
    // its first frame at the new resolution may go to the old transport.
    negotiated() {
      clearTimeout(apply);
      if (!stopped) apply = setTimeout(reduce, 450);
    },
    stop() {
      clearTimeout(apply);
      stopped = true;
      clearTimeout(restore);
    },
  };
}
