export type VoiceThread = {
  id: string;
  kind: string;
  membership: { id: string };
  channelRevision?: string;
  group?: { revision: string };
  peerUserIds?: string[];
  disappearingTtlSec: number | null;
};
export function voiceAudience(thread: VoiceThread) {
  return JSON.stringify([
    thread.id,
    thread.membership.id,
    thread.kind,
    thread.disappearingTtlSec,
    thread.channelRevision ?? thread.group?.revision ?? [...(thread.peerUserIds ?? [])].sort(),
  ]);
}
export type VoiceTarget = { id: string; membership: string; audience: string; replyId?: string };
export function voiceTarget(thread: VoiceThread, replyId?: string): VoiceTarget {
  return {
    id: thread.id,
    membership: thread.membership.id,
    audience: voiceAudience(thread),
    replyId,
  };
}
export type VoiceDelivery = {
  target?: VoiceTarget;
  queuedAt?: number;
  scheduled?: boolean;
  checkpoint?: () => Promise<void>;
  pending?: {
    requestId: string;
    plaintext: string;
    media?: string;
    ciphertext: string;
    ratchetHeader: string;
    mode: string;
    expiresAt?: number;
  };
};
export type VoiceRecord<T> = {
  id: string;
  membership: string;
  clip?: T;
  text?: string;
  delivery: VoiceDelivery;
  failed: boolean;
};
export type StageDelivery<T> = (
  record: VoiceRecord<T>,
  checkpoint: () => Promise<void>,
) => Promise<void>;
export type VoiceDisk<T> = {
  uuid: () => string;
  list: (onError?: () => void) => Promise<VoiceRecord<T>[]>;
  write: (value: VoiceRecord<T>) => Promise<void>;
  remove: (id: string) => Promise<void>;
};
type Draft<T> = Omit<VoiceRecord<T>, "clip"> & { clip?: T; sending: boolean; unsaved?: boolean };
export type Outgoing<T> = { clip?: T; text?: string };
type Post<T> = (clip: T, delivery: VoiceDelivery) => Promise<boolean>;

// Order writes and subsequent reads even when navigation replaces the screen.
let writes = Promise.resolve();
function serial<R>(run: () => Promise<R>) {
  const task = writes.then(run);
  writes = task.then(
    () => {},
    () => {},
  );
  return task;
}
export class VoiceDrafts<T> {
  private rows = new Map<string, Draft<T>>();
  private listeners = new Set<() => void>();
  private generation = 0;
  get persistent() {
    return !!this.disk;
  }
  private draining = false;
  ready: boolean;
  storageError = false;
  constructor(
    private release?: (clip: T) => void,
    private disk?: VoiceDisk<T>,
  ) {
    this.ready = !disk;
  }
  snapshot = (): ReadonlyMap<string, Draft<T>> => this.rows;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  // Separate unsent recordings from concurrent tabs stay private. Offer the
  // next recording for preview only once the composer is free.
  private releaseSlot(key: string) {
    this.rows.delete(key);
    for (const [other, row] of this.rows) {
      if (row.membership === key && other.startsWith("spare:")) {
        this.rows.delete(other);
        this.rows.set(key, row);
        break;
      }
    }
  }
  private publish(key?: string, value?: Draft<T>) {
    this.rows = new Map(this.rows);
    if (key) {
      if (value) this.rows.set(key, value);
      else this.releaseSlot(key);
    }
    this.listeners.forEach((fn) => fn());
  }

  async restore() {
    if (!this.disk || this.ready) return;
    const epoch = ++this.generation;
    try {
      const records = await serial(() =>
        this.disk!.list(() => {
          if (epoch === this.generation) this.storageError = true;
        }),
      );
      if (epoch !== this.generation) return;
      for (const record of records) {
        // Concurrent tabs can save separate takes. Retain both for manual review.
        const queued = !!record.delivery.queuedAt;
        const extra = !queued && this.rows.has(record.membership);
        const key = queued ? "take:" + record.id : extra ? "spare:" + record.id : record.membership;
        this.rows.set(key, {
          ...record,
          sending: false,
          failed: record.failed || (!queued && !!record.delivery.pending),
        });
      }
    } catch {
      if (epoch === this.generation) this.storageError = true;
    }
    if (epoch === this.generation) {
      this.ready = true;
      this.publish();
    }
  }
  private async save(key: string, row: Draft<T>) {
    const { clip, id, membership, failed, delivery } = row;
    if (!this.disk || (!clip && !row.text)) return;
    const record = {
      clip,
      text: row.text,
      id,
      membership,
      failed,
      delivery: { ...delivery, checkpoint: undefined },
    };
    try {
      await serial(() => this.disk!.write(record));
    } catch (e) {
      if (this.rows.get(key) === row) {
        row.unsaved = true;
        this.publish(key, row);
      }
      throw e;
    }
  }
  private retire(id: string) {
    if (this.disk)
      void serial(() => this.disk!.remove(id)).catch(() => {
        this.storageError = true;
        this.publish();
      });
  }
  reserve(key: string) {
    if (!this.ready || this.rows.has(key)) return;
    const row: Draft<T> = {
      id: this.disk?.uuid() ?? key,
      membership: key,
      sending: false,
      failed: false,
      delivery: {},
    };
    this.publish(key, row);
    return (clip?: T) => {
      if (this.rows.get(key) !== row) {
        if (clip) this.release?.(clip);
        return;
      }
      const saved = clip ? { ...row, clip } : undefined;
      this.publish(key, saved);
      if (saved) void this.save(key, saved).catch(() => {});
    };
  }
  discard(key: string) {
    const row = this.rows.get(key);
    if (!row || row.sending) return;
    this.publish(key);
    if (row.clip) this.release?.(row.clip);
    if (row.clip || row.text) this.retire(row.id);
  }

  // Checkpoint the same envelope the foreground will reuse before handing
  // any work to the OS. A missing grant or platform falls back to local drain.
  private staging = Promise.resolve();
  private stage(key: string, row: Draft<T>, prepare?: StageDelivery<T>) {
    if (!prepare || !this.disk) return;
    const current = () => this.rows.get(key) === row;
    const task = this.staging
      .then(async () => {
        if (!current()) return;
        for (const other of this.rows.values()) {
          if (
            other !== row &&
            other.membership === row.membership &&
            other.delivery.queuedAt &&
            other.delivery.queuedAt <= row.delivery.queuedAt! &&
            (!other.delivery.scheduled || other.failed)
          )
            return;
        }
        await prepare(row, async () => {
          if (!current()) throw Error("send_cancelled");
          await this.save(key, row);
          if (!current()) throw Error("send_cancelled");
        });
      })
      .catch(() => {
        /* The initial durable queue entry remains eligible for foreground retry. */
      });
    this.staging = task;
    return task;
  }

  // Explicit "send" while offline moves the take out of the composer.
  // An ordinary autosaved draft is never eligible for automatic dispatch.
  async enqueue(key: string, target: VoiceTarget, prepare?: StageDelivery<T>) {
    const row = this.rows.get(key);
    if (!row?.clip || row.sending || target.membership !== row.membership) return;
    const waiting = {
      ...row,
      sending: true,
      failed: false,
      unsaved: false,
      delivery: { ...row.delivery, target, queuedAt: Date.now() },
    };
    this.publish(key, waiting);
    try {
      await this.save(key, waiting);
    } catch {
      if (this.rows.get(key) === waiting) this.publish(key, { ...row, unsaved: true });
      return;
    }
    await this.stage(key, waiting, prepare);
    if (this.rows.get(key) !== waiting) return;
    this.rows = new Map(this.rows);
    this.releaseSlot(key);
    this.publish("take:" + row.id, { ...waiting, sending: false });
    return true;
  }

  async enqueueText(text: string, target: VoiceTarget, prepare?: StageDelivery<T>) {
    if (!this.ready || !this.disk || !text.trim()) return false;
    const id = this.disk.uuid();
    const key = "take:" + id;
    const row: Draft<T> = {
      id,
      text,
      membership: target.membership,
      sending: true,
      failed: false,
      delivery: { target, queuedAt: Date.now() },
    };
    this.publish(key, row);
    try {
      await this.save(key, row);
    } catch {
      if (this.rows.get(key) === row) {
        this.storageError = true;
        this.publish(key);
      }
      return false;
    }
    await this.stage(key, row, prepare);
    if (this.rows.get(key) === row) this.publish(key, { ...row, sending: false });
    return true;
  }
  async submit(key: string, post: Post<T>) {
    return this.submitQueued(key, (item, delivery) =>
      item.clip ? post(item.clip, delivery) : Promise.resolve(false),
    );
  }

  async submitQueued(key: string, post: Post<Outgoing<T>>) {
    const row = this.rows.get(key);
    if (!row || (!row.clip && !row.text) || row.sending) return;
    const delivery = { ...row.delivery };
    const sending = { ...row, delivery, sending: true, failed: false, unsaved: false };
    this.publish(key, sending);
    delivery.checkpoint = async () => {
      if (this.rows.get(key) !== sending) throw new Error("send_cancelled");
      await this.save(key, sending);
      if (this.rows.get(key) !== sending) throw new Error("send_cancelled");
    };
    let ok = false;
    try {
      ok = await post(row, delivery);
    } catch {
      /* Retain the original receipt and encrypted audience for retry. */
    }
    delete delivery.checkpoint;
    if (this.rows.get(key) !== sending) return;
    if (ok) {
      this.publish(key);
      if (row.clip) this.release?.(row.clip);
      this.retire(row.id);
    } else {
      const failed = { ...sending, sending: false, failed: true };
      this.publish(key, failed);
      await this.save(key, failed).catch(() => {});
    }
  }
  async drain(post: Post<Outgoing<T>>) {
    if (this.draining) return;
    this.draining = true;
    const epoch = this.generation;
    try {
      const blocked = new Set<string>();
      const ordered = [...this.rows]
        .filter(([, r]) => r.delivery.queuedAt)
        .sort((a, b) => a[1].delivery.queuedAt! - b[1].delivery.queuedAt!);
      for (const [key, row] of ordered) {
        if (epoch !== this.generation) return;
        if (blocked.has(row.membership)) continue;
        if (this.rows.get(key) === row && !row.failed && !row.sending)
          await this.submitQueued(key, post);
        if (this.rows.has(key)) blocked.add(row.membership);
      }
    } finally {
      this.draining = false;
    }
  }
  clear = () => {
    this.generation++;
    for (const entry of this.rows.values()) if (entry.clip) this.release?.(entry.clip);
    this.rows = new Map();
    this.ready = !this.disk;
    this.publish();
  };
}
