import assert from "node:assert/strict";
import test from "node:test";
import { backupRows, maxArchive, openDrafts, sealDrafts, type BackupRow } from "./draft-backup";

const owner = "server/account";
const password = "cloud over the lake";
const row: BackupRow = {
  kind: "chat",
  id: "convo_abc",
  draft: { text: "周六一起读经吗", revision: crypto.randomUUID() },
};

test("backup excludes retry payloads, even when they are alternatives", () => {
  const result = backupRows("chat", {
    entries: { [row.id]: row.draft },
    alternatives: {
      [row.id]: [
        { ...row.draft, envelope: { mode: "dm", ciphertext: "data", ratchetHeader: "header" } },
      ],
    },
  });
  assert.equal(result.skipped, 1);
  assert.deepEqual(result.rows, [row]);
});

test("portable draft encryption binds the account and service, ignores extra fields and detects changes", async () => {
  const draft = { ...row.draft, session: "exclude" };
  const data = await sealDrafts(owner, password, [{ ...row, draft }]);
  const file = JSON.parse(data);
  assert.ok(!data.includes(draft.text));
  assert.ok(!data.includes(row.id));
  const [original] = await openDrafts(owner, password, data);
  assert.equal(original?.draft.text, draft.text);
  assert.ok(!("session" in original!.draft));
  await assert.rejects(openDrafts("another/account", password, data));
  await assert.rejects(
    openDrafts(
      owner,
      password,
      JSON.stringify({
        ...file,
        ciphertext: (file.ciphertext.startsWith("A") ? "B" : "A") + file.ciphertext.slice(1),
      }),
    ),
  );
});

test("rejects oversized files, invalid row scopes and short passwords", async () => {
  await assert.rejects(openDrafts(owner, password, " ".repeat(maxArchive + 1)), /invalid_archive/);
  await assert.rejects(sealDrafts(owner, password, [{ ...row, id: "__proto__" }]), /invalid_draft/);
  await assert.rejects(sealDrafts(owner, "short", [row]), /missing_input/);
});
