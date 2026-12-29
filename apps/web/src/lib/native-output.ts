export type Output = "speaker" | "earpiece" | "external";
type Status = { output: Output };
export type NativeAudio = {
  enqueueUpload(job:import("./background-outbox").UploadJob):Promise<void>;
  cancelUpload(options:{id?:string}):Promise<void>;
  transcribe(options: { lang: string; pcm: string }): Promise<{text: string}>;
  cancelTranscription():Promise<void>;
  route(options: { speaker: boolean; automatic: boolean }): Promise<Status>;
  current(): Promise<Status>;
  addListener(name: "routeChanged", cb: (event: Status) => void): Promise<{ remove(): Promise<void> }>;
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

export function nativeOutput(plugin: NativeAudio, video: boolean, changed: (output: Output) => void) {
  let active = true;
  let listener: ReturnType<NativeAudio["addListener"]> | undefined;
  return {
    async start() {
      listener = plugin.addListener("routeChanged", ({ output }) => {
        if (active) changed(output);
      });
      void listener.catch(() => {});
      return (await plugin.route({ speaker: video, automatic: true })).output;
    },
    async switchTo(speaker: boolean) {
      const requested = speaker ? "speaker" : "earpiece";
      let { output } = await plugin.route({ speaker, automatic: false });
      // AudioManager accepts a request before the hardware has switched.
      // iOS can also route .none back to a headset rather than the receiver.
      for (const delay of [80, 160, 320, 480]) {
        if (!active || output === requested) break;
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (!active) break;
        output = (await plugin.current()).output;
      }
      if (active && output !== requested && !(output === "external" && !speaker)) {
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
