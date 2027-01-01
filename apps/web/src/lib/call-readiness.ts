import type { NativeAudio } from "./native-output";

export type Platform = "ios" | "android";
export type PushSetup = {
  registered: boolean;
  renewalNeeded?: Platform | null;
  firebaseProject?: string;
  delivery?: {
    expires: number;
    at: number;
    result: "accepted" | "alert" | "rejected" | "unknown";
  };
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
  if (wrongProject(kind, device, server)) return "callWrongProject";
  if (server.notifyCalls === false) return "callSaveFirst";
  if (device.blocked || permission === "denied") return "notifyDenied";
  if (!device.callsDisabled && permission === "granted" && server.renewalNeeded === kind)
    return "callTokenExpired";
  if (device.callsDisabled || !server.registered || permission !== "granted")
    return "callSetupNeeded";
  if (device.microphone === false) return "callMicNeeded";
  if (device.lockScreenDisabled) return "lockScreenDisabled";
  if (kind === "android" && device.quietChannel) return "quietCallChannel";
  if (server.systemCalls !== kind) return "callAlertOnly";
  if (kind === "android" && device.fullScreen === false) return "fullScreenDisabled";
  return "callSystemRegistered";
}

type Device = Awaited<ReturnType<NativeAudio["available"]>>;
export function wrongProject(kind: Platform, device: Device, server: PushSetup) {
  return (
    kind === "android" &&
    !!server.firebaseProject &&
    !!device.firebaseProject &&
    server.firebaseProject !== device.firebaseProject
  );
}

export function deliveryCheck(device: Device, server: PushSetup, now = Date.now()) {
  const d = server.delivery;
  if (
    device.callsDisabled ||
    !server.registered ||
    server.notifyCalls === false ||
    !d ||
    !Number.isSafeInteger(d.at) ||
    !Number.isSafeInteger(d.expires) ||
    d.at < now - 86400000 ||
    d.at > now + 60000 ||
    d.expires <= d.at
  )
    return null;
  // An accepted request may never reach a sleeping device. Don't infer any
  // device milestones from HTTP success or from an older invitation.
  const stage = device.callExpires === d.expires ? (device.callStage ?? 0) : 0;
  const local = [
    null,
    "callArrived",
    "callPresented",
    "callAnswered",
    "callMedia",
    "callDuplex",
    "callHandsFree",
    "callSignal",
  ] as const;
  const provider = {
    accepted: "callAccepted",
    alert: "callFallback",
    rejected: "callRejected",
    unknown: "callUnconfirmed",
  } as const;
  const message = local[stage] ?? (Object.hasOwn(provider, d.result) ? provider[d.result] : null);
  return message ? { at: d.at, message, stage: local[stage] ? stage : 0 } : null;
}
