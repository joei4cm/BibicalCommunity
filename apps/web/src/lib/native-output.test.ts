import { test } from "node:test";
import assert from "node:assert/strict";
import { nativeOutput, type NativeAudio, type Output } from "./native-output";

function fixture(initial: Output) {
  let current = initial;
  let reset = false;
  let removed = false;
  let notify: (status: { output: Output }) => void = () => {};
  const events: Output[] = [];
  const plugin: NativeAudio = {
    pictureInPicture: async () => {},
    enqueueUpload: async () => {},
    cancelUpload: async () => {},
    available: async () => ({ push: true }),
    route: async () => ({ output: current }),
    current: async () => ({ output: current }),
    addListener: async (_, callback) => {
      notify = callback;
      return {
        remove: async () => {
          removed = true;
        },
      };
    },
    reset: async () => {
      reset = true;
    },
  };
  return {
    controller: nativeOutput(plugin, true, (route) => events.push(route)),
    events,
    device(output: Output) {
      current = output;
      notify({ output });
    },
    released: () => removed && reset,
  };
}

test("an attached headset survives video startup and hardware events stop at hangup", async () => {
  const f = fixture("external");
  assert.equal(await f.controller.start(), "external");
  f.device("earpiece");
  const switching = f.controller.switchTo(true);
  f.device("speaker");
  assert.equal(await switching, "speaker");
  await f.controller.reset();
  f.device("earpiece");
  assert.equal(f.released(), true);
  assert.deepEqual(f.events, ["earpiece", "speaker"]);
});

test("a refused audio route reports failure and preserves the actual output", async () => {
  const f = fixture("earpiece");
  await f.controller.start();
  await assert.rejects(f.controller.switchTo(true), /unavailable/);
  assert.deepEqual(f.events, ["earpiece"]);
  await f.controller.reset();
});

test("a delayed hands-free mic is checked even after playback is already on Bluetooth", async () => {
  const updates: Array<boolean | undefined> = [];
  const plugin = {
    route: async () => ({ output: "bluetooth", bluetoothMic: false }),
    current: async () => ({ output: "bluetooth", bluetoothMic: true }),
    reset: async () => {},
  } as unknown as NativeAudio;
  const controller = nativeOutput(
    plugin,
    false,
    () => {},
    undefined,
    (mic) => updates.push(mic),
  );
  assert.equal(await controller.switchTo(false, "bluetooth"), "bluetooth");
  assert.deepEqual(updates, [false, true]);
  await controller.reset();
});
