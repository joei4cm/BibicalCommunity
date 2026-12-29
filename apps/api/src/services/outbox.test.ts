import assert from "node:assert/strict";
import { test } from "node:test";
import type { Env } from "../env";
import { hmacHex } from "./crypto";
import { outboxGrant, verifyOutbox } from "./outbox";

test("system courier proof is scoped to one body, session, environment and deadline", async () => {
  const env = { ENVIRONMENT: "production", HANDLE_PEPPER: crypto.randomUUID() } as Env;
  const session = crypto.randomUUID();
  const key = (await outboxGrant(env, session))!;
  const item = {
    conversationId: "chat",
    audience: "test",
    deadline: Date.now() + 100000,
    requestId: crypto.randomUUID(),
    ratchetHeader: "head",
    ciphertext: "sealed",
  };
  const raw = JSON.stringify(item);
  const proof = await hmacHex(key, raw);
  assert.deepEqual(await verifyOutbox(env, session, proof, raw), item);
  assert.equal(await verifyOutbox(env, session, proof, raw + " "), null);
  assert.equal(await verifyOutbox(env, "other", proof, raw), null);
  assert.equal(await outboxGrant({ ENVIRONMENT: "production" } as Env, session), null);
  assert.equal(
    await verifyOutbox({ ...env, HANDLE_PEPPER: "different" }, session, proof, raw),
    null,
  );
  for (const update of [
    { deadline: Date.now() - 1000 },
    { deadline: Date.now() + 90000000 },
    { plaintext: "secret" },
    { contentType: "wipe" },
  ]) {
    const body = JSON.stringify({ ...item, ...update });
    assert.equal(await verifyOutbox(env, session, await hmacHex(key, body), body), null);
  }
});
