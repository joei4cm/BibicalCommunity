// A chat screen owns one of these per account. Membership IDs change on
// leave/rejoin. Audio and media keys never enter text draft storage or exports.
export type VoiceDelivery = {
  pending?: {
    requestId: string;
    plaintext: string;
    ciphertext: string;
    ratchetHeader: string;
    mode: string;
    expiresAt?: number;
  };
};

type Draft<T> = {
  clip?: T;
  sending: boolean;
  failed: boolean;
  delivery: VoiceDelivery;
};

export class VoiceDrafts<T> {
  private rows = new Map<string, Draft<T>>();
  private listeners = new Set<() => void>();
  constructor(private release?: (clip: T) => void) {}

  snapshot = (): ReadonlyMap<string, Draft<T>> => this.rows;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  private publish(key: string, value?: Draft<T>) {
    this.rows = new Map(this.rows);
    if (value) this.rows.set(key, value);
    else this.rows.delete(key);
    this.listeners.forEach((fn) => fn());
  }

  // Reserve before the asynchronous stop event. A late callback cannot
  // restore a discarded recording, overwrite a newer take or cross accounts.
  reserve(key: string) {
    if (this.rows.has(key)) return;
    const row: Draft<T> = { sending: false, failed: false, delivery: {} };
    this.publish(key, row);
    return (clip?: T) => {
      if (this.rows.get(key) !== row) {
        if (clip) this.release?.(clip);
        return;
      }
      this.publish(key, clip ? { ...row, clip } : undefined);
    };
  }

  discard(key: string) {
    const row = this.rows.get(key);
    if (!row || row.sending) return;
    this.publish(key);
    if (row.clip) this.release?.(row.clip);
  }

  async submit(key: string, post: (clip: T, delivery: VoiceDelivery) => Promise<boolean>) {
    const row = this.rows.get(key);
    if (!row?.clip || row.sending) return;
    const sending = { ...row, sending: true, failed: false };
    this.publish(key, sending);
    let ok = false;
    try {
      ok = await post(row.clip, row.delivery);
    } catch {
      // Keep both the recording and any unacknowledged ciphertext.
    }
    if (this.rows.get(key) !== sending) return;
    if (ok) {
      this.publish(key);
      this.release?.(row.clip);
    } else {
      this.publish(key, { ...row, failed: true });
    }
  }

  clear = () => {
    for (const entry of this.rows.values()) if (entry.clip) this.release?.(entry.clip);
    this.rows = new Map();
    this.listeners.forEach((fn) => fn());
  };
}
