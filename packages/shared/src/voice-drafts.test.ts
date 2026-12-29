import assert from "node:assert/strict";
import { test } from "node:test";
import {
  VoiceDrafts,
  voiceAudience,
  voiceTarget,
  type VoiceDisk,
  type VoiceRecord,
} from "./voice-drafts";

test("switching threads, rejoining and clearing the account isolate late recordings", () => {
  const released: string[] = [];
  const store = new VoiceDrafts<string>((file) => released.push(file));
  const stop = store.reserve("old")!;
  assert.equal(store.reserve("old"), undefined);
  store.reserve("new")!("second");
  stop("first");
  assert.equal(store.snapshot().get("new")?.clip, "second");
  assert.equal(store.snapshot().get("old")?.clip, "first");
  const callback = store.reserve("late")!;
  store.clear();
  store.reserve("late")!("current");
  callback("expired");
  assert.deepEqual(released, ["first", "second", "expired"]);
  assert.equal(store.snapshot().get("late")?.clip, "current");
  store.discard("late");
  assert.equal(released.at(-1), "current");
});

test("while a receipt is missing retry only the original delivery, never two sends at once", async () => {
  const released: string[] = [];
  const store = new VoiceDrafts<string>((file) => released.push(file));
  store.reserve("thread")!("voice");
  const pending = {
    requestId: crypto.randomUUID(),
    ciphertext: "ciphertext",
    plaintext: "payload",
    mode: "test",
    ratchetHeader: "header",
  };
  let calls = 0;
  const one = store.submit("thread", async (_, delivery) => {
    calls++;
    delivery.pending = pending;
    throw new Error("lost response");
  });
  await store.submit("thread", async () => {
    calls++;
    return true;
  });
  await one;
  assert.equal(calls, 1);
  assert.equal(store.snapshot().get("thread")?.failed, true);
  assert.deepEqual(released, []);
  let recovered;
  await store.submit("thread", async (_, delivery) => {
    recovered = delivery.pending;
    return true;
  });
  assert.equal(recovered, pending);
  assert.deepEqual(released, ["voice"]);
  assert.equal(store.snapshot().size, 0);
});

test("late acknowledgements cannot delete a new draft or release a clip twice", async () => {
  const released: string[] = [];
  const store = new VoiceDrafts<string>((file) => released.push(file));
  store.reserve("a")!("old");
  const receipt = Promise.withResolvers<boolean>();
  const post = store.submit("a", () => receipt.promise);
  store.discard("a");
  assert.ok(store.snapshot().get("a")?.sending);
  store.clear();
  store.reserve("a")!("new");
  receipt.resolve(true);
  await post;
  assert.deepEqual(released, ["old"]);
  assert.equal(store.snapshot().get("a")?.clip, "new");
});

const dm = {
  id: "chat",
  membership: { id: "member-a" },
  kind: "dm",
  peerUserIds: ["person"],
  disappearingTtlSec: null,
};
function disk() {
  const entries = new Map<string, VoiceRecord<string>>();
  const io: VoiceDisk<string> = {
    uuid: () => crypto.randomUUID(),
    list: async () => structuredClone([...entries.values()]),
    write: async (row) => {
      entries.set(row.id, structuredClone(row));
    },
    remove: async (id) => {
      entries.delete(id);
    },
  };
  return { io, entries };
}

test("only explicit sends survive as a FIFO, independent of other rooms and unsent takes", async () => {
  const { io } = disk();
  const first = new VoiceDrafts(undefined, io);
  await first.restore();
  const target = voiceTarget(dm, "msg_reply");
  first.reserve("member-a")!("one");
  await first.enqueue("member-a", target);
  await first.enqueueText("two", target);
  await first.enqueueText(
    "other",
    voiceTarget({ ...dm, id: "chat-b", membership: { id: "member-b" } }),
  );
  first.reserve("member-a")!("private");
  first.clear();
  const after = new VoiceDrafts(undefined, io);
  await after.restore();
  const seen: string[] = [];
  await after.drain(async ({ clip, text }) => {
    seen.push(clip ?? text!);
    return !clip;
  });
  assert.deepEqual(seen, ["one", "other"]);
  assert.equal(after.snapshot().get("member-a")?.clip, "private");
  const key = [...after.snapshot()].find(([, r]) => r.clip === "one")![0];
  after.discard(key);
  await after.drain(async ({ text }, delivery) => {
    seen.push(text!);
    return delivery.target?.replyId === "msg_reply";
  });
  assert.deepEqual(seen, ["one", "other", "two"]);
  assert.equal(after.snapshot().size, 1);
});

test("a crash after checkpoint replays the same encrypted envelope, never a new audience", async () => {
  const { io, entries } = disk();
  const store = new VoiceDrafts(undefined, io);
  await store.restore();
  await store.enqueueText("test", voiceTarget(dm));
  const pending = {
    requestId: crypto.randomUUID(),
    plaintext: "test",
    ciphertext: "sealed",
    ratchetHeader: "head",
    mode: "test",
  };
  await store.drain(async (_, delivery) => {
    delivery.pending = pending;
    await delivery.checkpoint!();
    store.clear();
    return false;
  });
  assert.equal(entries.size, 1);
  const next = new VoiceDrafts(undefined, io);
  await next.restore();
  let restored;
  await next.drain(async (_, delivery) => {
    restored = delivery.pending;
    return true;
  });
  assert.deepEqual(restored, pending);
  assert.notEqual(voiceAudience(dm), voiceAudience({ ...dm, membership: { id: "new" } }));
  assert.notEqual(voiceAudience(dm), voiceAudience({ ...dm, peerUserIds: ["stranger"] }));
  assert.notEqual(
    voiceAudience({ ...dm, channelRevision: "before" }),
    voiceAudience({ ...dm, channelRevision: "after" }),
  );
});

test("failed persistent writes leave the take in the composer and do not queue it", async () => {
  const { io } = disk();
  io.write = async () => {
    throw Error("full");
  };
  const store = new VoiceDrafts(undefined, io);
  await store.restore();
  store.reserve("member-a")!("clip");
  await store.enqueue("member-a", voiceTarget(dm));
  assert.equal(store.snapshot().get("member-a")?.unsaved, true);
  assert.equal(store.snapshot().get("member-a")?.clip, "clip");
  assert.equal(await store.enqueueText("draft", voiceTarget(dm)), false);
  let attempts = 0;
  await store.drain(async () => {
    attempts++;
    return true;
  });
  assert.equal(attempts, 0);
});

test("concurrent tabs keep both unsent takes for preview without auto-sending", async () => {
  const { io } = disk();
  const first = new VoiceDrafts(undefined, io);
  const second = new VoiceDrafts(undefined, io);
  await Promise.all([first.restore(), second.restore()]);
  first.reserve("member-a")!("one");
  second.reserve("member-a")!("two");
  const reopened = new VoiceDrafts(undefined, io);
  await reopened.restore();
  let attempts = 0;
  await reopened.drain(async () => {
    attempts++;
    return true;
  });
  assert.equal(attempts, 0);
  assert.equal(reopened.snapshot().get("member-a")?.clip, "one");
  reopened.discard("member-a");
  assert.equal(reopened.snapshot().get("member-a")?.clip, "two");
});

test("a failed native handoff preserves its checkpoint and prevents overtaking", async () => {
  const { io } = disk();
  const drafts = new VoiceDrafts(undefined, io);
  await drafts.restore();
  const target = voiceTarget(dm);
  const requestId = crypto.randomUUID();
  const pending = {
    requestId,
    plaintext: "first",
    ciphertext: "opaque",
    ratchetHeader: "h",
    mode: "product",
  };
  let tasks = 0;
  await drafts.enqueueText("first", target, async (row, save) => {
    row.delivery.pending = pending;
    await save();
    tasks++;
    throw Error("unavailable");
  });
  await drafts.enqueueText("second", target, async () => {
    tasks++;
  });
  assert.equal(tasks, 1);
  const recovered = new VoiceDrafts(undefined, io);
  await recovered.restore();
  const ids: (string | undefined)[] = [];
  await recovered.drain(async (_, delivery) => {
    ids.push(delivery.pending?.requestId);
    return true;
  });
  assert.deepEqual(ids, [requestId, undefined]);
});
