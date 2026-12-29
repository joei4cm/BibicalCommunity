import type { NativeAudio } from "./native-output";

export type Platform = "ios" | "android";
export type PushSetup = {
  registered: boolean;
  android: boolean;
  ios: boolean;
  notifyCalls?: boolean;
  systemCalls?: Platform | null;
};

export function callReadiness(
  kind: Platform,
  device: Awaited<ReturnType<NativeAudio["available"]>>,
  server: PushSetup,
  permission: string,
) {
  if (!device.push) return "callBuildMissing";
  if (!server[kind]) return "callServerMissing";
  if (server.notifyCalls === false) return "callSaveFirst";
  if (device.blocked || permission === "denied") return "notifyDenied";
  if (!server.registered || permission !== "granted") return "callSetupNeeded";
  if (device.microphone === false) return "callMicNeeded";
  if (device.lockScreenDisabled) return "lockScreenDisabled";
  if (kind === "android" && device.quietChannel) return "quietCallChannel";
  if (server.systemCalls !== kind) return "callAlertOnly";
  if (kind === "android" && device.fullScreen === false) return "fullScreenDisabled";
  return "callSystemRegistered";
}
