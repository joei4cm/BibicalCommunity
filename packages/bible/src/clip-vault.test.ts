import { test } from "node:test";
import assert from "node:assert/strict";
import { ClipVault, filterClips, validateClips } from "./clip-vault.js";
import { PersonalShelf, type EpubStore, type ClipWrite } from "./index.js";
import { clipLimit } from "./study-clips.js";

const rng = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const one = { source: "约翰福音 1:1", text: "太初有道", credit: "来源 A" };
const two = { source: "Strong’s · G26", text: "爱心" };
const three = { source: "约翰福音 1:3", text: "万物" };
const password = "换机密码-2026-public-test";
async function device(owner: string | null = null) {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
  let current = true,
    fail = false,
    raw: string | undefined;
  const store = {
    list: async () => [],
    async get() {
      return raw === undefined ? undefined : JSON.parse(raw);
    },
    async restore(_books: unknown, patch: ClipWrite) {
      if (fail || patch.expected !== raw) throw new Error("storage conflict");
      raw = patch.next;
    },
  } as unknown as EpubStore;
  const create = () =>
    new ClipVault(async () => ({
      owner,
      scope: owner ?? "guest",
      store,
      current: async () => current,
      cipher: {
        async seal(rows, aad) {
          const iv = rng(12);
          const data = await crypto.subtle.encrypt(
            { name: "AES-GCM", iv, additionalData: Buffer.from(aad) },
            key,
            Buffer.from(JSON.stringify(rows)),
          );
          return {
            iv: Buffer.from(iv).toString("base64"),
            ciphertext: Buffer.from(data).toString("base64"),
          };
        },
        async open(ciphertext, iv, aad) {
          const data = await crypto.subtle.decrypt(
            { name: "AES-GCM", iv: Buffer.from(iv, "base64"), additionalData: Buffer.from(aad) },
            key,
            Buffer.from(ciphertext, "base64"),
          );
          return JSON.parse(Buffer.from(data).toString());
        },
      },
    }));
  const tray = create();
  await tray.refresh();
  return {
    create,
    tray,
    shelf: new PersonalShelf(store),
    raw: () => raw,
    set: (s: string) => {
      raw = s;
    },
    switch: () => {
      current = false;
    },
    fail: (v: boolean) => {
      fail = v;
    },
  };
}
test("rapid edits, persistence, stale windows, failed removals and retry", async () => {
  const d = await device(),
    a = d.tray,
    b = d.create();
  await b.refresh();
  a.change(one, "add");
  a.change(two, "add");
  a.change(two, "first");
  await a.refresh();
  assert.equal(a.snapshot().status, "ready");
  assert.ok(!d.raw()!.includes("太初有道"));
  b.change(three, "add");
  await b.refresh();
  assert.deepEqual(b.snapshot().rows, [two, one, three]);
  d.fail(true);
  a.change(two, "remove");
  await a.refresh();
  assert.equal(a.snapshot().status, "failed");
  await assert.rejects(a.export(), /尚未安全保存/);
  d.fail(false);
  await a.refresh();
  assert.deepEqual(a.snapshot().rows, [one, three]);
  const reopened = d.create();
  await reopened.refresh();
  assert.deepEqual(reopened.snapshot().rows, [one, three]);
  const previous = d.raw();
  d.switch();
  reopened.change(one, "remove");
  await reopened.refresh();
  assert.equal(reopened.snapshot().status, "failed");
  assert.equal(d.raw(), previous);
});
test("encrypted clip-only transfer, preview, idempotent merge and owner checks", async () => {
  const a = await device(),
    b = await device();
  a.tray.change(one, "add");
  a.tray.change(two, "add");
  const bytes = await a.shelf.backup(password, rng, "clips", [], a.tray);
  assert.equal(Buffer.from(bytes.slice(0, 8)).toString(), "GLBOOK03");
  assert.ok(!Buffer.from(bytes).includes("来源 A"));
  await assert.rejects(b.shelf.inspect(bytes, "other password"), /密码/);
  b.tray.change(three, "add");
  b.tray.change(two, "add");
  const preview = await b.shelf.inspect(bytes, password);
  assert.deepEqual(preview.clips?.rows, [one, two]);
  assert.deepEqual(b.tray.snapshot().rows, [three, two]);
  for (let i = 0; i < 2; i++) await b.shelf.restore(preview, rng, b.tray);
  assert.deepEqual((await b.tray.export())?.rows, [three, two, one]);
  assert.notEqual(a.raw(), b.raw());
  assert.deepEqual(filterClips(b.tray.snapshot().rows, "Ｇ２６ 爱"), [two]);
  const account = await device("account-a");
  account.tray.change(one, "add");
  const personal = await account.shelf.backup(password, rng, "clips", [], account.tray);
  await assert.rejects(b.shelf.inspect(personal, password), /原账号/);
  await assert.rejects(b.tray.restore((await account.tray.export())!, new Map()), /原账号/);
});
test("never overwrite damaged ciphertext or partially import a tray over capacity", async () => {
  const d = await device();
  d.set("damaged");
  await d.tray.refresh();
  assert.equal(d.tray.snapshot().status, "locked");
  d.tray.change(one, "add");
  await assert.rejects(d.tray.export());
  assert.equal(d.raw(), "damaged");
  assert.throws(() => validateClips([{ ...one, credit: 4 }]));
  const b = await device();
  b.tray.change(two, "add");
  await b.tray.refresh();
  const raw = b.raw();
  await assert.rejects(
    b.tray.restore(
      {
        owner: null,
        rows: Array.from({ length: clipLimit }, (_, i) => ({ ...one, text: String(i) })),
      },
      new Map(),
    ),
    /超/,
  );
  assert.equal(b.raw(), raw);
});
