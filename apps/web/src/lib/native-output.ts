export type Output = "speaker" | "earpiece" | "external" | "bluetooth";
type Status = { output: Output; bluetoothAvailable?: boolean; bluetoothMic?: boolean };
export type NativeAudio = {
  enqueueUpload(job: import("./background-outbox").UploadJob): Promise<void>;
  cancelUpload(options: { id?: string }): Promise<void>;
  transcribe(options: { lang: string; pcm: string; phrases?: string[] }): Promise<{ text: string }>;
  cancelTranscription(): Promise<void>;
  route(options: { speaker: boolean; automatic: boolean; target?: Output }): Promise<Status>;
  current(): Promise<Status>;
  addListener(
    name: "directRing" | "openChats",
    cb: (event: Record<string, unknown>) => void,
  ): Promise<{ remove(): Promise<void> }>;
  addListener(
    name: "routeChanged",
    cb: (event: Status) => void,
  ): Promise<{ remove(): Promise<void> }>;
  pictureInPicture(options: { portrait?: boolean; close?: boolean }): Promise<void>;
  reset(): Promise<void>;
  prepareCalls?(options: {
    base: string;
    prompt: boolean;
  }): Promise<{ callKeyHash?: string; voipToken?: string; voipPending?: boolean }>;
  renewCallToken?(options: { expired: string }): Promise<void>;
  callSettings?(options: { target: "app" | "fullScreen" | "channel" | "battery" }): Promise<void>;
  disableCalls?(options?: { keepMessages: boolean }): Promise<void>;
  prepareDirect?(options: { base: string }): Promise<{ destination: string }>;
  startDirect?(options: { destination: string; messages: boolean; calls: boolean }): Promise<void>;
  checkDirect?(): Promise<{
    state: "ok" | "busy" | "failed" | "waiting" | "offline" | "unsupported";
    millis: number;
  }>;
  dismissRing?(options: { room: string; expires: string }): Promise<void>;
  setDirectRestore?(options: { enabled: boolean }): Promise<void>;
  stopDirect?(): Promise<void>;
  directMessagesOff?(): Promise<void>;
  available(): Promise<{
    push: boolean;
    manufacturer?: string;
    batteryExempt?: boolean;
    powerSave?: boolean;
    directRestore?: boolean;
    directState?: "sleeping" | "online" | "waiting" | "offline" | "off";
    directMessages?: boolean;
    directCalls?: boolean;
    notifications?: boolean;
    restricted?: boolean;
    callsDisabled?: boolean;
    firebaseProject?: string;
    callExpires?: number;
    callStage?: number;
    microphone?: boolean;
    nativeCalls?: boolean;
    fullScreen?: boolean;
    environment?: "production" | "development";
    blocked?: boolean;
    lockScreenDisabled?: boolean;
    quietChannel?: boolean;
  }>;
};

export function nativeOutput(
  plugin: NativeAudio,
  video: boolean,
  changed: (output: Output) => void,
  available?: (value: boolean) => void,
  micChanged?: (value: boolean | undefined) => void,
) {
  let active = true;
  let listener: ReturnType<NativeAudio["addListener"]> | undefined;
  const report = (status: Status) => {
    if (active && status.bluetoothAvailable != null) available?.(status.bluetoothAvailable);
    if (active) micChanged?.(status.output === "bluetooth" ? status.bluetoothMic : undefined);
    return status.output;
  };
  return {
    async start() {
      listener = plugin.addListener("routeChanged", (status) => {
        if (active) changed(report(status));
      });
      void listener.catch(() => {});
      return report(await plugin.route({ speaker: video, automatic: true }));
    },
    async switchTo(speaker: boolean, target?: Output) {
      const requested = target ?? (speaker ? "speaker" : "earpiece");
      let status = await plugin.route({ speaker, automatic: false, target });
      let output = report(status);
      // AudioManager accepts a request before the hardware has switched.
      // iOS can also route .none back to a headset rather than the receiver.
      for (const delay of requested === "bluetooth"
        ? [80, 160, 320, 480, 700, 900]
        : [80, 160, 320, 480]) {
        if (
          !active ||
          (output === requested && !(requested === "bluetooth" && status.bluetoothMic === false))
        )
          break;
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (!active) break;
        status = await plugin.current();
        output = report(status);
      }
      if (
        active &&
        output !== requested &&
        !(!target && (output === "external" || output === "bluetooth") && !speaker)
      ) {
        changed(output);
        throw new Error("Audio route unavailable");
      }
      return output;
    },
    async reset() {
      active = false;
      void listener?.then((subscription) => subscription.remove()).catch(() => {});
      await plugin.reset();
    },
  };
}
