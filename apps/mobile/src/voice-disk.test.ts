import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync(":memory:");
let key: string | undefined;
function mock(id: string, exports: unknown) {
  const filename = require.resolve(id);
  require.cache[filename] = { filename, loaded: true, exports } as NodeModule;
}
mock("expo-sqlite", {
  openDatabaseAsync: async () => ({
    execAsync: (sql: string) => db.exec(sql),
    getAllAsync: (sql: string, ...args: string[]) => db.prepare(sql).all(...args),
    runAsync: (sql: string, ...args: string[]) => db.prepare(sql).run(...args),
  }),
});
mock("expo-crypto", {
  getRandomValues: (a: Uint8Array) => crypto.getRandomValues(a),
  randomUUID: () => crypto.randomUUID(),
});
mock("./secure-kv", { VOICE_KEY: "voice" });
mock("expo-secure-store", {
  getItemAsync: async () => key,
  setItemAsync: async (_name: string, value: string) => {
    key = value;
  },
});
const { mobileVoiceDisk } = require("./voice-disk") as typeof import("./voice-disk");

test("SQLite voice storage encrypts audio and replies, isolates accounts and rejects stale writes", async () => {
  const disk = mobileVoiceDisk("one", "user");
  const row = {
    id: disk.uuid(),
    membership: "member-123456",
    failed: false,
    clip: { data: btoa("private audio data"), uri: "", durationMs: 5000, waveform: [0.5] },
    delivery: {
      target: {
        id: "chat",
        membership: "member-123456",
        audience: "group-123456",
        replyId: "reply-123456",
      },
    },
  };
  await disk.write(row);
  const raw = db.prepare("SELECT data FROM takes").get()!.data as Uint8Array;
  for (const value of [row.clip.data, row.membership, row.delivery.target.replyId])
    assert.equal(Buffer.from(raw).includes(value), false);
  assert.deepEqual(await mobileVoiceDisk("one", "other").list(), []);
  assert.deepEqual(await mobileVoiceDisk("two", "user").list(), []);
  const restored = mobileVoiceDisk("one", "user");
  assert.deepEqual(await restored.list(), [row]);
  await restored.write({ ...row, failed: true });
  await assert.rejects(disk.write(row), /stale_voice/);
  await disk.remove(row.id);
  assert.deepEqual(await restored.list(), [{ ...row, failed: true }]);
  await restored.remove(row.id);
  assert.deepEqual(await restored.list(), []);
});
test("one unreadable record does not hide remaining drafts", async () => {
  const disk = mobileVoiceDisk("one", "user");
  const good = {
    id: disk.uuid(),
    membership: "membership",
    failed: false,
    text: "pending message",
    delivery: { queuedAt: 42 },
  };
  await disk.write({ ...good, id: "bad" });
  await disk.write(good);
  db.exec("UPDATE takes SET data=zeroblob(32) WHERE id='bad'");
  let failures = 0;
  assert.deepEqual(await disk.list(() => failures++), [good]);
  assert.equal(failures, 1);
});
