import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { coturnTransports, openRelayIceServers } from "./calls.js";

describe("openRelayIceServers", () => {
  it("returns TURN relay credentials for cross-NAT fallback", () => {
    const out = openRelayIceServers();
    assert.equal(out.hasRelay, true);
    assert.equal(out.provider, "openrelay-fallback");
    assert.ok(out.uris.some((u) => u.startsWith("turn:") || u.startsWith("turns:")));
    assert.ok(
      out.iceServers.some((s) => {
        const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
        return urls.some((u) => String(u).startsWith("turn") && s.username && s.credential);
      }),
    );
  });
});

describe("coturn transports", () => {
  it("adds same-host TCP once for UDP-only coturn without touching STUN", () => {
    assert.deepEqual(coturnTransports(["stun:a", " turn:relay:3478?transport=udp ", "turn:[::1]"]), [
      "stun:a",
      "turn:relay:3478?transport=udp",
      "turn:[::1]",
      "turn:relay:3478?transport=tcp",
      "turn:[::1]?transport=tcp",
    ]);
  });
  it("preserves explicit TCP or TLS choices, including separate ports", () => {
    for (const url of [
      "turn:relay:443?transport=tcp",
      "turns:other:443",
      "turns:relay:5349?transport=tcp",
    ]) {
      assert.deepEqual(coturnTransports(["turn:relay", url, url]), ["turn:relay", url]);
    }
    assert.deepEqual(coturnTransports(["stun:example"]), ["stun:example"]);
  });
});
