import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ChatUpdatesDO } from "./ChatUpdatesDO.ts";

describe("chat update room", () => {
  it("keeps tickets scoped to the issuing conversation", async () => {
    const room = new ChatUpdatesDO({} as DurableObjectState);
    const other = new ChatUpdatesDO({} as DurableObjectState);
    const reply = await room.fetch(new Request("https://updates/ticket"));
    assert.equal(reply.headers.get("cache-control"), "no-store");
    const { ticket } = (await reply.json()) as { ticket: string };
    const upgrade = new Request("https://updates/watch", {
      headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": ticket },
    });
    assert.equal((await other.fetch(upgrade)).status, 403);
  });

  it("sends only a fixed change signal to current subscriptions", async () => {
    const frames: string[] = [];
    const closed: number[] = [];
    const sockets = [Date.now() - 1, Date.now() + 60000].map((until) => ({
      deserializeAttachment: () => ({ until }),
      send: (message: string) => frames.push(message),
      close: (code: number) => closed.push(code),
    }));
    const room = new ChatUpdatesDO({ getWebSockets: () => sockets } as unknown as DurableObjectState);
    await room.fetch(new Request("https://updates/notify"));
    assert.deepEqual(frames, ["changed"]);
    assert.deepEqual(closed, [1000]);
    await room.webSocketMessage(sockets[1] as unknown as WebSocket);
    assert.deepEqual(closed, [1000, 1008]);
    assert.deepEqual(frames, ["changed"]);
  });
});
