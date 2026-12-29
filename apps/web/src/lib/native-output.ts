export type Output = "speaker" | "earpiece" | "external" | "bluetooth";
type Status = { output: Output; bluetoothAvailable?: boolean };
export type NativeAudio = {
  enqueueUpload(job: import("./background-outbox").UploadJob): Promise<void>;
  cancelUpload(options: { id?: string }): Promise<void>;
  transcribe(options: { lang: string; pcm: string; phrases?: string[] }): Promise<{ text: string }>;
  cancelTranscription(): Promise<void>;
  route(options: { speaker: boolean; automatic: boolean; target?: Output }): Promise<Status>;
  current(): Promise<Status>;
  addListener(
    name: "routeChanged",
    cb: (event: Status) => void,
  ): Promise<{ remove(): Promise<void> }>;
  reset(): Promise<void>;
  prepareCalls?(options: {
    base: string;
    prompt: boolean;
  }): Promise<{ callKeyHash?: string; voipToken?: string }>;
  callSettings?(options: { target: "app" | "fullScreen" }): Promise<void>;
  disableCalls?(): Promise<void>;
  available(): Promise<{
    push: boolean;
    microphone?: boolean;
    nativeCalls?: boolean;
    fullScreen?: boolean;
    environment?: "production" | "development";
    blocked?: boolean;
    lockScreenDisabled?: boolean;
  }>;
};

export function nativeOutput(
  plugin: NativeAudio,
  video: boolean,
  changed: (output: Output) => void,
  available?: (value: boolean) => void,
) {
  let active = true;
  let listener: ReturnType<NativeAudio["addListener"]> | undefined;
  const report = (status: Status) => {
    if (active && status.bluetoothAvailable != null) available?.(status.bluetoothAvailable);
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
      let output = report(await plugin.route({ speaker, automatic: false, target }));
      // AudioManager accepts a request before the hardware has switched.
      // iOS can also route .none back to a headset rather than the receiver.
      for (const delay of requested === "bluetooth"
        ? [80, 160, 320, 480, 700, 900]
        : [80, 160, 320, 480]) {
        if (!active || output === requested) break;
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (!active) break;
        output = report(await plugin.current());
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
