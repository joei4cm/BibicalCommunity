import assert from "node:assert/strict";
import { test } from "node:test";
import { createDraftDisk } from "./chat-drafts";

const wire = {
  ciphertext: "sealed-msg",
  ratchetHeader: "header",
  mode: "product",
  expiresAt: 1234,
};
function fixture() {
  const records = new Map<string, string>();
  let full = false;
  const key = crypto.getRandomValues(new Uint8Array(32));
  const open = createDraftDisk({
    key: async () => key,
    random: (n) => crypto.getRandomValues(new Uint8Array(n)),
    uuid: () => crypto.randomUUID(),
    read: async (id) => records.get(id) ?? null,
    write: async (id, data) => {
      if (full) throw new Error("disk_full");
      if (data) records.set(id, data);
      else records.delete(id);
    },
  });
  const start = async (account = "a", thread = "1", base = "service") => {
    const store = open(base, account, thread);
    await store.load();
    return store;
  };
  return {
    start,
    records,
    space: (available: boolean) => {
      full = !available;
    },
  };
}

test("mobile drafts survive rapid editing and remount without leaking to another user, service or thread", async () => {
  const { records, start } = fixture();
  const store = await start();
  for (const text of ["早", "早安", "早安，平安！"]) void store.edit(text);
  const reopened = await start();
  assert.equal(reopened.read().text, "早安，平安！");
  for (const other of [await start("b"), await start("a", "2"), await start("a", "1", "other")])
    assert.equal(other.read().text, "");
  assert.equal(records.size, 1);
  assert.ok(![...records.values()][0]!.includes("早安"));
  await reopened.edit("");
  assert.equal(records.size, 0);
});

test("lost receipt reuses identical encrypted request after restart without erasing newer text", async () => {
  const { start, records } = fixture();
  const store = await start();
  await store.edit("一起读诗篇");
  const first = store.begin()!;
  assert.equal(store.begin(), undefined);
  await store.edit("七点开始");
  const id = await first.prepare(wire);
  first.finish();
  assert.ok(![...records.values()][0]!.includes(wire.ciphertext));
  const restarted = await start();
  const retry = restarted.begin(true)!;
  assert.deepEqual(retry.pending, { ...wire, requestId: id, text: "一起读诗篇" });
  assert.equal(await retry.prepare(wire), id);
  await restarted.confirm("other");
  assert.ok(restarted.read().pending);
  await restarted.confirm(id);
  retry.finish();
  const last = await start();
  assert.equal(last.read().text, "七点开始");
  assert.equal(last.read().pending, undefined);
  await last.edit("一起读诗篇");
  assert.notEqual(await last.begin()!.prepare(wire), id);
});

test("failed writes block dispatch, preserve the last durable draft and allow retry", async () => {
  const { start, space } = fixture();
  const store = await start();
  await store.edit("原文");
  space(false);
  const attempt = store.begin()!;
  await assert.rejects(attempt.prepare(wire), /draft_unavailable/);
  attempt.finish();
  assert.equal(store.read().failed, true);
  assert.equal((await start()).read().text, "原文");
  space(true);
  const id = await store.begin(true)!.prepare(wire);
  assert.equal((await start()).read().pending?.requestId, id);
  await store.confirm(id);
  assert.equal((await start()).read().text, "");
});

test("an unreadable record cannot be overwritten by an empty editor", async () => {
  const { start, records } = fixture();
  await (await start()).edit("keep");
  const [name, data] = [...records][0]!;
  records.set(name, "invalid");
  const reopened = await start();
  assert.equal(reopened.read().ready, false);
  assert.equal(reopened.read().failed, true);
  await reopened.edit("discard");
  assert.equal(records.get(name), "invalid");
  records.set(name, data);
  await reopened.load();
  assert.equal(reopened.read().text, "keep");
});

test("an old screen cannot remove new input when its receipt arrives late", async () => {
  const { start } = fixture();
  const previous = await start();
  await previous.edit("已发送");
  const id = await previous.begin()!.prepare(wire);
  const current = await start();
  await current.edit("下次见");
  await previous.confirm(id);
  assert.equal((await start()).read().text, "下次见");
  await current.confirm(id);
  const reopened = await start();
  assert.equal(reopened.read().text, "下次见");
  assert.equal(reopened.read().pending, undefined);
});

test("a refused group audience restores editable text and never overwrites a newer draft", async () => {
  const { start } = fixture();
  const store = await start();
  await store.edit("小组分享");
  const attempt = store.begin()!;
  const requestId = await attempt.prepare(wire);
  await store.edit("新的草稿");
  await store.rejectAudience(requestId);
  assert.equal(store.read().text, "新的草稿");
  assert.equal(store.read().pending?.text, "小组分享");
  await store.edit("");
  await store.rejectAudience(requestId);
  attempt.finish();
  const restored = (await start()).read();
  assert.equal(restored.text, "小组分享");
  assert.equal(restored.pending, undefined);
  assert.notEqual(restored.revision, requestId);
});
