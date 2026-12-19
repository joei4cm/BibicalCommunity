import { nativePlatform } from "./call-alerts";

type Output = "speaker" | "earpiece" | "external";
type NativeAudio = {
  route(options: { speaker: boolean; automatic: boolean }): Promise<{ output: Output }>;
  reset(): Promise<void>;
  available(): Promise<{ push: boolean }>;
};
let bridge: NativeAudio | undefined;
export async function callAudio() {
  if (!bridge) {
    const { registerPlugin } = await import("@capacitor/core");
    bridge = registerPlugin<NativeAudio>("CallAudio");
  }
  return bridge;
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

export async function outputControl(audio: HTMLAudioElement, video: boolean) {
  if (nativePlatform()) {
    const plugin = await callAudio();
    return {
      start: async () => (await plugin.route({ speaker: video, automatic: true })).output,
      switchTo: async (speaker: boolean) => (await plugin.route({ speaker, automatic: false })).output,
      reset: () => plugin.reset(),
    };
  }
  const devices: Devices | undefined = navigator.mediaDevices;
  if (!devices || !audio.setSinkId) return null;
  const routes = browserRoutes(await devices.enumerateDevices());
  if ((!routes.speaker || !routes.earpiece) && !devices.selectAudioOutput) return null;
  return {
    start: async () => "external" as const,
    switchTo: async (speaker: boolean): Promise<Output> => {
      const output =
        routes.speaker && routes.earpiece
          ? speaker
            ? routes.speaker
            : routes.earpiece
          : await devices.selectAudioOutput!();
      await audio.setSinkId(output.deviceId);
      return output.deviceId === routes.speaker?.deviceId
        ? "speaker"
        : output.deviceId === routes.earpiece?.deviceId
          ? "earpiece"
          : "external";
    },
    reset: async () => {},
  };
}
