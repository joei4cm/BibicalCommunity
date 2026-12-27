import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";

const React = require("react");
const { create, act } = require("react-test-renderer");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
function mock(id: string, exports: unknown) {
  const filename = require.resolve(id);
  require.cache[filename] = { filename, loaded: true, exports } as NodeModule;
}
let change: (() => void) | undefined;
const app = {
  currentState: "active",
  addEventListener(_name: string, listener: () => void) {
    change = listener;
    return {
      remove() {
        change = undefined;
      },
    };
  },
};
const requests: number[] = [];
mock("react-native", { AppState: app });
mock("expo-router", { useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]) });
mock("./api", {
  api: async (url: string, options: { body: string }) => {
    assert.equal(url, "/v1/chat/conversations/thread/read");
    const { at } = JSON.parse(options.body);
    requests.push(at);
    return { lastReadAt: at };
  },
});
const { useVisibleReceipt } = require("./use-visible-receipt");
test("native read waits for the latest bubble, foreground and a settled viewport", async () => {
  let y = 850;
  const seen: number[] = [];
  const confirm = (_id: string, at: number) => seen.push(at);
  let scroll: () => void = () => {};
  function Thread() {
    const receipt = useVisibleReceipt("thread", 42, confirm);
    receipt.viewport.current = { measureInWindow: (cb: Function) => cb(0, 30, 375, 740) };
    receipt.bubble.current = { measureInWindow: (cb: Function) => cb(5, y, 280, 60) };
    scroll = receipt.check;
    return null;
  }
  let root: { unmount: () => void };
  await act(async () => {
    root = create(React.createElement(Thread));
  });
  await wait(410);
  assert.deepEqual(requests, []);
  y = 500;
  scroll();
  app.currentState = "background";
  change?.();
  await wait(410);
  assert.deepEqual(requests, []);
  app.currentState = "active";
  change?.();
  scroll();
  await wait(410);
  assert.deepEqual(requests, [42]);
  assert.deepEqual(seen, [42]);
  await act(async () => root.unmount());
  assert.equal(change, undefined);
});
