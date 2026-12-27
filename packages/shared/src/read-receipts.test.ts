import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chatMatches, unreadMessages, messageReceiptState } from "./read-receipts.js";

describe("messageReceiptState", () => {
  it("is sent when peer has not read", () => {
    assert.equal(messageReceiptState(100, null), "sent");
    assert.equal(messageReceiptState(100, undefined), "sent");
    assert.equal(messageReceiptState(100, 99), "sent");
  });

  it("is read when peer lastReadAt covers the message", () => {
    assert.equal(messageReceiptState(100, 100), "read");
    assert.equal(messageReceiptState(100, 150), "read");
  });
});

describe("reading an open chat", () => {
  it("only counts live incoming messages beyond the confirmed cursor", () => {
    const base = {
      id: "a",
      createdAt: 10,
      senderUserId: "peer",
      contentType: "msg",
      expiresAt: null,
    };
    const rows = [
      base,
      { ...base, id: "temp_1" },
      { ...base, contentType: "control" },
      { ...base, recalledAt: 11 },
      { ...base, expiresAt: 12 },
      { ...base, createdAt: 9 },
      { ...base, senderUserId: "me" },
    ];
    assert.deepEqual(unreadMessages(rows, "me", 9, 12), [base]);
    assert.deepEqual(unreadMessages(rows, null, 9, 12), []);
    assert.deepEqual(unreadMessages(rows, "me", 10, 12), []);
  });
  it("matches spaced chat terms across names, UID and local text", () => {
    assert.ok(chatMatches(" ＡＢＣ  清晨 ", ["清晨", null, "abc100"]));
    assert.ok(!chatMatches("清晨 周日", ["清晨", "周六"]));
    assert.ok(chatMatches("   ", []));
  });
});
