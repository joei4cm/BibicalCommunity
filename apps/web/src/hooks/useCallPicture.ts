import { useEffect, useRef, useState, type RefObject } from "react";
import { nativePlatform } from "../lib/call-alerts";
import { callAudio } from "../lib/call-output";

type SafariVideo = HTMLVideoElement & {
  webkitPresentationMode?: string;
  webkitSupportsPresentationMode?(mode: string): boolean;
  webkitSetPresentationMode?(mode: string): void;
};

function inline(video: SafariVideo) {
  if (document.pictureInPictureElement === video)
    void document.exitPictureInPicture().catch(() => {});
  if (video.webkitPresentationMode === "picture-in-picture")
    video.webkitSetPresentationMode?.("inline");
}

// Android shrinks the entire Activity. Keep other app surfaces covered even
// when the remote party hangs up before the transition has finished.
function uncover() {
  delete document.documentElement.dataset.callPip;
}

export function useCallPicture(
  ref: RefObject<HTMLVideoElement | null>,
  open: boolean,
  minimize: (value: boolean) => void,
) {
  const [external, setExternal] = useState(false);
  const [fallback, setFallback] = useState(false);
  const pending = useRef(false);
  useEffect(() => {
    const video: SafariVideo | null = ref.current;
    if (!video || !open) return;
    const change = () =>
      setExternal(
        document.pictureInPictureElement === video ||
          video.webkitPresentationMode === "picture-in-picture",
      );
    const events = [
      "enterpictureinpicture",
      "leavepictureinpicture",
      "webkitpresentationmodechanged",
    ];
    events.forEach((name) => video.addEventListener(name, change));
    const back = () => {
      uncover();
      setExternal(false);
    };
    window.addEventListener("callpipclosed", back);
    return () => {
      events.forEach((name) => video.removeEventListener(name, change));
      window.removeEventListener("callpipclosed", back);
      inline(video);
      if (document.documentElement.dataset.callPip) {
        window.addEventListener("callpipclosed", uncover, { once: true });
        void callAudio()
          .then(({ plugin }) => plugin.pictureInPicture({ close: true }))
          .catch(() => {});
      }
      setFallback(false);
      setExternal(false);
    };
  }, [open, ref]);

  async function enter() {
    const video: SafariVideo | null = ref.current;
    if (!video || pending.current) return;
    pending.current = true;
    setFallback(false);
    try {
      if (nativePlatform() === "android") {
        const { plugin } = await callAudio();
        if (!video.isConnected) return;
        document.documentElement.dataset.callPip = "true";
        await plugin.pictureInPicture({
          portrait: video.videoHeight > video.videoWidth,
        });
        return;
      }
      // Request during the initiating gesture. Only export the remote video.
      if (document.pictureInPictureEnabled && video.requestPictureInPicture)
        await video.requestPictureInPicture();
      else if (
        video.webkitSupportsPresentationMode?.("picture-in-picture") &&
        video.webkitSetPresentationMode
      )
        video.webkitSetPresentationMode("picture-in-picture");
      else throw Error("PiP unavailable");
      if (!video.isConnected) return inline(video);
      minimize(true);
    } catch {
      uncover();
      if (video.isConnected) {
        setFallback(true);
        minimize(true);
      }
    } finally {
      pending.current = false;
    }
  }
  function restore() {
    if (ref.current) inline(ref.current);
    setFallback(false);
    minimize(false);
  }
  return { external, fallback, enter, restore };
}
