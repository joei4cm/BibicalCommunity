import assert from "node:assert/strict";
import { test } from "node:test";
import { callAlertHandler } from "./call-alert.js";

test("deduplicates the push, click and cold-start replay without blocking the next call", () => {
  const wakes: string[] = [];
  const receive = callAlertHandler((id) => wakes.push(id));
  const expires = Date.now() + 25000;
  const data = { kind: "incoming-call", conversationId: "dm_123", expires: String(expires) };
  receive(undefined);
  receive({ ...data, kind: "message" });
  receive({ ...data, conversationId: "dm?user=invalid" });
  receive({ ...data, expires: Date.now() });
  receive({ ...data, expires: "Infinity" });
  receive(data);
  receive({ ...data, expires });
  receive({ ...data, expires: expires - 1000 });
  receive({ ...data, conversationId: "dm_234" });
  receive({ ...data, expires: expires + 1000 });
  assert.deepEqual(wakes, ["dm_123", "dm_234", "dm_123"]);
});
