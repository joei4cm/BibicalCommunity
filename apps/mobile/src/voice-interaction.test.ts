import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";

registerHooks({
  resolve(name, context, next) {
    if (name.startsWith("@logoshome/")) return next(name, { ...context, conditions: ["import"] });
    return next(name, context);
  },
});
const React = require("react");
const { act, create } = require("react-test-renderer");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, React });
function mock(id: string, exports: unknown) {
  const filename = require.resolve(id);
  require.cache[filename] = { filename, loaded: true, exports } as NodeModule;
}
const changes = new Set<(state: string) => void>();
mock("react-native", {
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  StyleSheet: { create: (s: unknown) => s },
  AppState: {
    currentState: "active",
    addEventListener(_: string, fn: (state: string) => void) {
      changes.add(fn);
      return { remove: () => changes.delete(fn) };
    },
  },
});
mock("./api", {
  getToken: () => "test-session",
  getApiBase: () => "https://local.invalid",
  api: async () => ({ key: "test-file", putUrl: "/put" }),
});
const deleted: string[] = [];
mock("expo-file-system", {
  EncodingType: { Base64: "base64" },
  readAsStringAsync: async () => btoa("test voice bytes"),
  deleteAsync: async (path: string) => deleted.push(path),
});
let stops = 0;
let permission = async () => ({ granted: true });
let sample: (value: object) => void;
class Recording {
  async prepareToRecordAsync(options: { isMeteringEnabled: boolean }) {
    assert.equal(options.isMeteringEnabled, true);
  }
  setProgressUpdateInterval() {}
  setOnRecordingStatusUpdate(cb: typeof sample) {
    sample = cb;
  }
  async startAsync() {}
  async stopAndUnloadAsync() {
    stops++;
    return { durationMillis: 1300 };
  }
  getURI() {
    return "file://clip" + stops;
  }
}
const sounds: Sound[] = [];
class Sound {
  static async createAsync() {
    const sound = new Sound();
    sounds.push(sound);
    return { sound };
  }
  position = 0;
  rate = 1;
  paused = true;
  update!: (value: object) => void;
  setOnPlaybackStatusUpdate(cb: typeof this.update) {
    this.update = cb;
  }
  async setPositionAsync(value: number) {
    this.position = value;
  }
  async setRateAsync(value: number) {
    this.rate = value;
  }
  async setStatusAsync(status: { positionMillis: number; rate: number }) {
    this.position = status.positionMillis;
    this.rate = status.rate ?? this.rate;
    this.paused = false;
    this.update({ isLoaded: true, positionMillis: this.position, isPlaying: true });
  }
  async pauseAsync() {
    this.paused = true;
  }
  async unloadAsync() {}
}
mock("expo-av", {
  Audio: {
    Recording,
    Sound,
    RecordingOptionsPresets: { HIGH_QUALITY: {} },
    requestPermissionsAsync: () => permission(),
    setAudioModeAsync: async () => {},
  },
});
const { VoiceQueue } = require("@logoshome/shared");
const { RecordVoice, PlayVoice, createVoiceDrafts } = require("./VoiceMessage");
const props = {
  membership: "a",
  store: createVoiceDrafts(),
  locale: "zh-CN",
  conversationId: "test",
  disabled: false,
};
const point = (pageX: number, pageY: number) => ({ nativeEvent: { pageX, pageY } });

test("recording cancels on left release, locks up, keeps a metered preview on background and ignores late permission", async () => {
  let view: any;
  await act(async () => {
    view = create(React.createElement(RecordVoice, { ...props, send: assert.fail }));
  });
  const button = () => view.root.findByProps({ testID: "voice-record" }).props;
  await act(async () => button().onResponderGrant(point(200, 180)));
  await act(async () => button().onResponderRelease(point(90, 170)));
  assert.deepEqual(deleted, ["file://clip1"]);
  assert.equal(view.root.findAllByType(PlayVoice).length, 0);
  await act(async () => button().onResponderGrant(point(200, 180)));
  await act(async () => button().onResponderMove(point(125, 65)));
  await act(async () => button().onResponderRelease(point(20, 180)));
  assert.equal(stops, 1);
  await act(async () => sample({ isRecording: true, durationMillis: 1100, metering: -30 }));
  await act(async () => changes.forEach((fn) => fn("background")));
  const clip = view.root.findByType(PlayVoice).props.clip;
  assert.equal(clip.uri, "file://clip2");
  assert.deepEqual(clip.waveform, Array(36).fill(50));
  await act(async () => view.unmount());
  assert.equal(changes.size, 0);
  await act(async () => {
    view = create(
      React.createElement(RecordVoice, { ...props, membership: "b", send: assert.fail }),
    );
  });
  assert.equal(view.root.findAllByType(PlayVoice).length, 0);
  await act(async () => view.unmount());
  await act(async () => {
    view = create(React.createElement(RecordVoice, { ...props, send: assert.fail }));
  });
  assert.equal(view.root.findByType(PlayVoice).props.clip.uri, "file://clip2");
  await act(async () => props.store.discard("a"));
  assert.equal(deleted.at(-1), "file://clip2");
  await act(async () => view.unmount());
  const composer = (disabled: boolean) =>
    React.createElement(RecordVoice, { ...props, disabled, send: assert.fail });
  await act(async () => {
    view = create(composer(false));
  });
  await act(async () => button().onResponderGrant(point(200, 180)));
  await act(async () => view.update(composer(true)));
  assert.equal(view.root.findByType(PlayVoice).props.disabled, true);
  await act(async () => view.update(composer(false)));
  assert.equal(view.root.findByType(PlayVoice).props.clip.uri, "file://clip3");
  await act(async () => view.unmount());
  props.store.clear();
  await act(async () => {
    view = create(composer(false));
  });
  await act(async () => button().onResponderGrant(point(200, 180)));
  await act(async () => view.unmount());
  assert.equal(props.store.snapshot().get("a")?.clip?.uri, "file://clip4");
  props.store.clear();
  const pending = Promise.withResolvers<{ granted: boolean }>();
  permission = () => pending.promise;
  await act(async () => {
    view = create(React.createElement(RecordVoice, { ...props, send: assert.fail }));
  });
  await act(async () => button().onResponderGrant(point(200, 180)));
  await act(async () => button().onResponderRelease(point(60, 180)));
  await act(async () => pending.resolve({ granted: true }));
  assert.equal(stops, 4);
  assert.equal(button().accessibilityState.disabled, false);
  await act(async () => view.unmount());
});

test("native seek, speed, adjacent playback and background interruption", async () => {
  const queue = new VoiceQueue();
  let view: any;
  await act(async () => {
    view = create(
      React.createElement(
        React.Fragment,
        null,
        ...["a", "b", "c"].map((id, i) =>
          React.createElement(PlayVoice, {
            ...props,
            key: id,
            clip: { uri: id, durationMs: 2000, waveform: [] },
            slot: { queue, id, next: ["b", "c"][i] },
          }),
        ),
      ),
    );
  });
  const item = (testID: string) => view.root.findAllByProps({ testID })[0].props;
  const slider = item("voice-seek");
  await act(async () => {
    slider.onLayout({ nativeEvent: { layout: { width: 100 } } });
    slider.onResponderGrant({ nativeEvent: { locationX: 40 } });
    slider.onResponderRelease({ nativeEvent: { locationX: 75 } });
  });
  await act(async () => item("voice-play").onPress());
  assert.equal(sounds[0].position, 1500);
  await act(async () => item("voice-seek").onResponderGrant({ nativeEvent: { locationX: 40 } }));
  assert.equal(sounds[0].paused, true);
  await act(async () => item("voice-seek").onResponderRelease({ nativeEvent: { locationX: 25 } }));
  assert.equal(sounds[0].position, 500);
  assert.equal(sounds[0].paused, false);
  await act(async () => item("voice-speed").onPress());
  assert.equal(sounds[0].rate, 1.5);
  const finished = { isLoaded: true, didJustFinish: true, isPlaying: false, positionMillis: 2000 };
  await act(async () => sounds[0].update(finished));
  assert.equal(sounds[1].rate, 1.5);
  assert.equal(sounds[1].paused, false);
  await act(async () => changes.forEach((fn) => fn("background")));
  assert.equal(sounds[1].paused, true);
  await act(async () => sounds[1].update(finished));
  assert.equal(sounds.length, 2);
  await act(async () => view.unmount());
  assert.equal(changes.size, 0);
});

test("native retry reuses an uploaded recording after leaving and reopening the conversation", async (t) => {
  const store = createVoiceDrafts();
  store.reserve("a")({ uri: "file://unconfirmed", durationMs: 1500, waveform: [60] });
  let uploads = 0;
  t.mock.method(globalThis, "fetch", async () => {
    uploads++;
    return { ok: true };
  });
  const posts: string[] = [];
  const send = async (raw: string, delivery: any) => {
    posts.push(raw);
    if (posts.length === 1) {
      delivery.pending = {
        plaintext: raw,
        requestId: crypto.randomUUID(),
        mode: "test",
        ratchetHeader: "header",
        ciphertext: "ciphertext",
      };
      return false;
    }
    return true;
  };
  const composer = () => React.createElement(RecordVoice, { ...props, store, send });
  let view: any;
  const submit = async () => {
    await act(async () => {
      view = create(composer());
    });
    await act(async () => {
      view.root.findByProps({ testID: "voice-send" }).props.onPress();
      for (let i = 0; i < 100 && store.snapshot().get("a")?.sending; i++)
        await new Promise((r) => setTimeout(r, 5));
    });
    await act(async () => view.unmount());
  };
  await submit();
  assert.equal(store.snapshot().get("a")?.failed, true);
  await submit();
  assert.equal(uploads, 1);
  assert.equal(posts.length, 2);
  assert.equal(posts[0], posts[1]);
  assert.equal(store.snapshot().size, 0);
  assert.equal(deleted.at(-1), "file://unconfirmed");
});
