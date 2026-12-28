import assert from "node:assert/strict";
import { test } from "node:test";
import { VoiceDrafts } from "./voice-drafts";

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
