import { test } from "node:test";
import assert from "node:assert/strict";
import { CallRoomDO } from "./CallRoomDO.ts";
import type { Env } from "../env";

function setup() {
  const frames: Record<string, unknown>[] = [];
  const [caller, callee] = ["a", "b"].map((userId) => ({
    deserializeAttachment: () => ({ userId, active: true, conversationId: "room" }),
    readyState: 1,
    send(data: string) {
      if (userId === "b") frames.push(JSON.parse(data));
    },
    close() {},
  })) as unknown as [WebSocket, WebSocket];
  const room = new CallRoomDO(
    { getWebSockets: () => [caller, callee], waitUntil() {} } as unknown as DurableObjectState,
    {} as Env,
  );
  return { caller, callee, frames, room };
}

test("short drops do not hang up the peer, abandoned sessions time out", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { caller, room, frames } = setup();
  await room.webSocketClose(caller, 1006, "", false);
  t.mock.timers.tick(24000);
  assert.equal(frames.length, 0);
  t.mock.timers.tick(1000);
  assert.equal(frames[0]?.type, "hangup");
});

test("only pending calls are replayable, ICE recovery cannot reopen the invitation", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { caller, callee, frames, room } = setup();
  const info = async () =>
    (await room.fetch(new Request("https://local/info"))).json() as Promise<{
      hasBufferedInvite: boolean;
    }>;
  for (const type of ["ring", "ring", "offer", "ice"])
    await room.webSocketMessage(caller, JSON.stringify({ type }));
  assert.equal(frames.filter((f) => f.type === "ring").length, 1);
  assert.equal((await info()).hasBufferedInvite, true);
  await room.webSocketMessage(callee, '{"type":"answer"}');
  for (const type of ["ice", "offer", "ice"])
    await room.webSocketMessage(caller, JSON.stringify({ type }));
  assert.equal((await info()).hasBufferedInvite, false);
  t.mock.timers.tick(30000);
  assert.ok(!frames.some((f) => f.type === "hangup"));
  await room.webSocketMessage(caller, '{"type":"hangup"}');
  assert.equal(frames.at(-1)?.type, "hangup");
});

test("unanswered invites expire and are no longer available after wake", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { caller, frames, room } = setup();
  await room.webSocketMessage(caller, '{"type":"ring"}');
  t.mock.timers.tick(28000);
  assert.equal(frames.at(-1)?.reason, "expired");
});
