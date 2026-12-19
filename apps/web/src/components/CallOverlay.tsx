import { outputControl } from "../lib/call-output";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatCallDuration } from "../lib/call-duration";
import { Icon, IconPhoneAccept, IconPhoneHangup, IconVideo, IconVideoOff } from "./icons";

export type CallPhase = "idle" | "outgoing" | "incoming" | "connecting" | "connected";

export function CallOverlay({
  open,
  phase,
  peerLabel,
  note,
  connectedAt,
  localStream,
  remoteStream,
  video,
  micMuted = false,
  onAccept,
  onHangup,
  onToggleMic,
  onToggleVideo,
  cameraOn,
  facing,
  switching,
  onFlipCamera,
}: {
  open: boolean;
  phase: CallPhase;
  peerLabel: string;
  note?: string | null;
  /** Epoch ms when media path became connected — drives the duration timer. */
  connectedAt?: number | null;
  localStream?: MediaStream | null;
  remoteStream?: MediaStream | null;
  video: boolean;
  micMuted?: boolean;
  onAccept: () => void;
  onHangup: () => void;
  onToggleMic?: () => void;
  cameraOn: boolean;
  facing: "user" | "environment";
  switching: boolean;
  onFlipCamera: () => void;
  onToggleVideo?: () => void;
}) {
  const { t } = useTranslation();
  const remoteRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const localRef = useRef<HTMLVideoElement | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [needsAudioUnlock, setNeedsAudioUnlock] = useState(false);

  const [route, setRoute] = useState<"speaker" | "earpiece" | "external" | null>(null);
  const [routeBusy, setRouteBusy] = useState(false);
  const [routeError, setRouteError] = useState(false);
  const output = useRef<Awaited<ReturnType<typeof outputControl>>>(null);
  const mediaReady = open && !!localStream;
  useEffect(() => {
    const audio = remoteAudioRef.current;
    if (!mediaReady || !audio) return;
    let active = true;
    setRouteBusy(false);
    setRouteError(false);
    setRoute(null);
    void outputControl(audio, video)
      .then(async (controller) => {
        if (!active || !controller) return;
        output.current = controller;
        try {
          const initial = await controller.start();
          if (active) setRoute(initial);
        } catch {
          if (active) {
            setRoute("external");
            setRouteError(true);
          }
        }
      })
      .catch(() => {
        if (active) setRouteError(true);
      });
    return () => {
      active = false;
      void output.current?.reset().catch(() => {});
      output.current = null;
    };
  }, [mediaReady, video]);
  const toggleOutput = async () => {
    const controller = output.current;
    if (!controller || routeBusy) return;
    setRouteBusy(true);
    try {
      const next = await controller.switchTo(route !== "speaker");
      if (output.current === controller) {
        setRoute(next);
        setRouteError(false);
      }
    } catch (error) {
      if (output.current === controller && (error as Error).name !== "AbortError") setRouteError(true);
    } finally {
      if (output.current === controller) setRouteBusy(false);
    }
  };

  const dialog = useRef<HTMLDialogElement>(null);
  const [hasVideo, setHasVideo] = useState(false);
  useEffect(() => {
    if (!open) return;
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, [open]);
  // Keep audio independent from the video element. Switching cameras or a
  // muted video track must never interrupt the remote voice.
  useEffect(() => {
    const audio = remoteAudioRef.current;
    const display = remoteRef.current;
    if (!audio || !display) return;
    let active = true;
    setNeedsAudioUnlock(false);
    setHasVideo(false);
    if (remoteStream) {
      audio.srcObject = remoteStream;
      display.srcObject = remoteStream;
      void audio.play().catch(() => {
        if (active) setNeedsAudioUnlock(true);
      });
      void display.play().catch(() => {});
    }
    const track = remoteStream?.getVideoTracks()[0];
    const update = () => setHasVideo(!!track && !track.muted && track.readyState === "live");
    update();
    for (const event of ["mute", "unmute", "ended"]) track?.addEventListener(event, update);
    return () => {
      active = false;
      for (const event of ["mute", "unmute", "ended"]) track?.removeEventListener(event, update);
      display.srcObject = null;
      audio.srcObject = null;
    };
  }, [remoteStream, open]);
  useEffect(() => {
    const local = localRef.current;
    if (!local) return;
    local.srcObject = cameraOn ? (localStream ?? null) : null;
    return () => {
      local.srcObject = null;
    };
  }, [localStream, cameraOn, open]);

  useEffect(() => {
    if (phase !== "connected" || !connectedAt) {
      setElapsedSec(0);
      return;
    }
    const tick = () => setElapsedSec(Math.floor((Date.now() - connectedAt) / 1000));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [phase, connectedAt]);

  if (!open) return null;

  const status =
    phase === "incoming"
      ? t("chat.callIncoming")
      : phase === "connecting"
        ? t("chat.callConnecting")
        : phase === "connected"
          ? t("chat.callConnected")
          : t("chat.callCalling");

  const incoming = phase === "incoming";
  const kind = t(video ? "chat.callVideo" : "chat.callAudio");
  const endLabel = t(incoming ? "chat.decline" : "chat.hangup");
  return (
    <dialog
      ref={dialog}
      className="call-overlay"
      data-testid="call-overlay"
      aria-label={peerLabel}
      onCancel={(e) => {
        e.preventDefault();
        if (incoming) onHangup();
      }}
    >
      <div className="call-overlay-bg" aria-hidden />
      <div className={"call-overlay-body" + (hasVideo ? " has-video" : "")}>
        <audio ref={remoteAudioRef} className="call-remote-audio" autoPlay playsInline />
        <video ref={remoteRef} className="call-remote" autoPlay playsInline muted />
        <video
          ref={localRef}
          data-testid="call-self"
          className={"call-local " + facing}
          hidden={!cameraOn}
          autoPlay
          playsInline
          muted
        />
        <div className="call-info">
          {!hasVideo && (
            <div className="call-peer-avatar" aria-hidden>
              {Array.from(peerLabel || "?")[0]}
            </div>
          )}
          <h2 className="call-peer-name">{peerLabel}</h2>
          <p className="call-status" role="status" data-testid="call-status">
            {video ? <IconVideo /> : <IconPhoneAccept />}
            {kind} · {status}
          </p>
          {phase === "connected" && (
            <time className="call-timer" data-testid="call-timer">
              {formatCallDuration(elapsedSec)}
            </time>
          )}
          {routeError && mediaReady && (
            <p role="alert" className="call-note">
              {t("chat.routeFailed")}
            </p>
          )}
          {note && <p className="call-note">{note}</p>}
          {needsAudioUnlock && (
            <button
              type="button"
              className="call-audio-unlock"
              data-testid="call-audio-unlock"
              onClick={() =>
                void remoteAudioRef.current
                  ?.play()
                  .then(() => setNeedsAudioUnlock(false))
                  .catch(() => {})
              }
            >
              {t("chat.callTapToHear")}
            </button>
          )}
        </div>
        <div className="call-actions">
          {!incoming && onToggleMic && (
            <button
              type="button"
              className={"call-btn" + (micMuted ? " active" : "")}
              onClick={onToggleMic}
              aria-pressed={micMuted}
              data-testid="call-mute"
            >
              <Icon name={micMuted ? "micOff" : "mic"} />
              <span>{t(micMuted ? "chat.callUnmute" : "chat.callMute")}</span>
            </button>
          )}
          {!incoming && mediaReady && route && (
            <button
              type="button"
              className={"call-btn" + (route === "speaker" ? " active" : "")}
              data-testid="call-output"
              aria-pressed={route === "speaker"}
              disabled={routeBusy}
              aria-label={t("chat.output")}
              onClick={() => void toggleOutput()}
            >
              <svg
                className="ui-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M11 4 5 9H2v6h3l6 5Z" />
                <path d="M15 9a4 4 0 0 1 0 6" />
                {route === "speaker" && <path d="M18 5a9 9 0 0 1 0 14" />}
              </svg>
              <span>
                {t(
                  route === "external"
                    ? "chat.output"
                    : route === "speaker"
                      ? "chat.speaker"
                      : "chat.earpiece",
                )}
              </span>
            </button>
          )}
          {!incoming && onToggleVideo && (
            <>
              <button
                type="button"
                data-testid="call-camera"
                disabled={switching}
                className={"call-btn" + (cameraOn ? "" : " active")}
                onClick={onToggleVideo}
                aria-pressed={cameraOn}
              >
                {cameraOn ? <IconVideo /> : <IconVideoOff />}
                <span>{t(cameraOn ? "chat.cameraOff" : "chat.cameraOn")}</span>
              </button>
              <button
                type="button"
                data-testid="call-flip"
                disabled={switching || !cameraOn}
                className="call-btn"
                onClick={onFlipCamera}
              >
                <Icon name="flip" />
                <span>{t("chat.flipCamera")}</span>
              </button>
            </>
          )}
          <button
            type="button"
            className="call-btn hangup"
            onClick={onHangup}
            data-testid="call-hangup"
          >
            <IconPhoneHangup />
            <span>{endLabel}</span>
          </button>
          {incoming && (
            <button
              type="button"
              className="call-btn accept"
              onClick={onAccept}
              data-testid="call-accept"
            >
              {video ? <IconVideo /> : <IconPhoneAccept />}
              <span>{t("chat.callAccept")}</span>
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
