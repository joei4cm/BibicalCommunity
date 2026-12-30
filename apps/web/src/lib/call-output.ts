import { nativePlatform } from "./call-alerts";
import { nativeOutput, type NativeAudio, type Output } from "./native-output";

let bridge: NativeAudio | undefined;
export async function callAudio() {
  if (!bridge) {
    const { registerPlugin } = await import("@capacitor/core");
    bridge = registerPlugin<NativeAudio>("CallAudio");
  }
  // Capacitor proxies synthesize every property, including "then". Resolving
  // the proxy directly from an async function would invoke CallAudio.then().
  return { plugin: bridge };
}

type Devices = MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };
export function browserRoutes(outputs: MediaDeviceInfo[]) {
  const devices = outputs.filter(
    (d) => d.kind === "audiooutput" && d.deviceId && d.deviceId !== "default",
  );
  const speaker = devices.find((d) => /speaker|扬声器|スピーカー/i.test(d.label));
  const earpiece = devices.find((d) => /earpiece|receiver|听筒|受話/i.test(d.label));
  return { speaker, earpiece };
}

export async function outputControl(
  audio: HTMLAudioElement,
  video: boolean,
  changed: (route: Output) => void,
  available?: (value: boolean) => void,
  micChanged?: (value: boolean | undefined) => void,
) {
  if (nativePlatform()) {
    return nativeOutput((await callAudio()).plugin, video, changed, available, micChanged);
  }
  const devices: Devices | undefined = navigator.mediaDevices;
  if (!devices || !audio.setSinkId) return null;
  let routes = browserRoutes(await devices.enumerateDevices());
  if ((!routes.speaker || !routes.earpiece) && !devices.selectAudioOutput) return null;
  const current = (): Output =>
    audio.sinkId === routes.speaker?.deviceId && routes.speaker
      ? "speaker"
      : audio.sinkId === routes.earpiece?.deviceId && routes.earpiece
        ? "earpiece"
        : "external";
  let active = true;
  const refresh = async () => {
    const list = await devices.enumerateDevices();
    if (!active) return;
    routes = browserRoutes(list);
    if (audio.sinkId && !list.some((d) => d.deviceId === audio.sinkId)) await audio.setSinkId("");
    if (active) changed(current());
  };
  const onChange = () => void refresh().catch(() => {});
  return {
    start: async () => {
      devices.addEventListener("devicechange", onChange);
      return current();
    },
    switchTo: async (speaker: boolean): Promise<Output> => {
      const output =
        routes.speaker && routes.earpiece
          ? speaker
            ? routes.speaker
            : routes.earpiece
          : await devices.selectAudioOutput?.();
      if (!output || !active) throw new Error("Audio route unavailable");
      await audio.setSinkId(output.deviceId);
      return output.deviceId === routes.speaker?.deviceId
        ? "speaker"
        : output.deviceId === routes.earpiece?.deviceId
          ? "earpiece"
          : "external";
    },
    reset: async () => {
      active = false;
      devices.removeEventListener("devicechange", onChange);
    },
  };
}
