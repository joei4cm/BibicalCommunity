import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { encodeChatPayload, formatCallDuration, parseChatPayload } from "./chat-payload.ts";

describe("chat-payload call records", () => {
  it("round-trips call control payloads", () => {
    const raw = encodeChatPayload({
      v: 1,
      kind: "call",
      event: "ended",
      callId: "call_x",
      durationSec: 95,
      video: false,
      direction: "out",
    });
    const p = parseChatPayload(raw);
    assert.equal(p?.kind, "call");
    if (p?.kind === "call") {
      assert.equal(p.event, "ended");
      assert.equal(p.durationSec, 95);
      assert.equal(p.callId, "call_x");
    }
  });

  it("formats duration", () => {
    assert.equal(formatCallDuration(95), "1:35");
    assert.equal(formatCallDuration(0), "0:00");
  });
});

describe("reply references", () => {
  it("preserves message IDs in text and attachment envelopes", () => {
    const replyTo = "msg_123-Abc";
    for (const value of [
      { v: 1, kind: "text", text: "hello", replyTo },
      { v: 1, kind: "media", mediaKey: "asset", name: "x", mime: "text/plain", replyTo },
    ] as const)
      assert.deepEqual(parseChatPayload(encodeChatPayload(value)), value);
  });
  it("ignores malformed and temporary references and supports plain legacy messages", () => {
    for (const replyTo of ["temp_123", "msg_a b", { id: "msg_a" }]) {
      assert.deepEqual(
        parseChatPayload(JSON.stringify({ v: 1, kind: "text", text: "hello", replyTo })),
        parseChatPayload("hello"),
      );
    }
  });
});

describe("voice envelopes", () => {
  const voice = { durationMs: 1850, waveform: [0, 50, 100] };
  const audio = {
    v: 1,
    kind: "media",
    mime: "audio/mp4",
    name: "note.m4a",
    mediaKey: "media-x",
    voice,
  } as const;
  it("preserves duration, peaks and reply metadata", () => {
    const data = { ...audio, replyTo: "msg_origin" };
    assert.deepEqual(parseChatPayload(encodeChatPayload(data)), data);
  });
  it("treats malformed metadata as an ordinary attachment", () => {
    for (const value of [
      { ...voice, durationMs: 0 },
      { ...voice, durationMs: 300001 },
      { ...voice, waveform: Array(300).fill(1) },
      { ...voice, waveform: [-1, 102] },
    ]) {
      const result = parseChatPayload(JSON.stringify({ ...audio, voice: value }));
      assert.equal(result?.kind, "media");
      if (result?.kind === "media") assert.equal(result.voice, undefined);
    }
    const result = parseChatPayload(JSON.stringify({ ...audio, mime: "video/webm" }));
    if (result?.kind === "media") assert.equal(result.voice, undefined);
  });
});
