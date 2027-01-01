import type { ButtonHTMLAttributes } from "react";
import { useCallPicture } from "../hooks/useCallPicture";
import { useCallTile } from "../hooks/useCallTile";
import type { Output } from "../lib/native-output";
import { watchPeerQuality, type CallQuality } from "@logoshome/shared";
import { useCallPreview } from "../hooks/useCallPreview";
import { outputControl } from "../lib/call-output";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatCallDuration } from "../lib/call-duration";
import { Icon, IconPhoneAccept, IconPhoneHangup, IconVideo, IconVideoOff } from "./icons";

export type CallPhase = "idle" | "outgoing" | "incoming" | "connecting" | "connected";

// A native click may be suppressed immediately after dragging video on touch
// screens. Activate on a clean release and ignore its compatibility click.
function callButton(action: () => void): ButtonHTMLAttributes<HTMLButtonElement> {
  return {
    onPointerDown(e) {
      e.currentTarget.dataset.touch = String(e.pointerType === "touch");
    },
    onPointerUp(e) {
      if (
        e.pointerType === "touch" &&
        e.isPrimary &&
        !e.currentTarget.disabled &&
        e.currentTarget.contains(document.elementFromPoint(e.clientX, e.clientY))
      )
        action();
    },
    onClick(e) {
      if (!e.detail || e.currentTarget.dataset.touch !== "true") action();
    },
  };
}

export function CallOverlay({
  open,
  pc,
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
  pc?: RTCPeerConnection;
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

  const [route, setRoute] = useState<Output | null>(null);
  const [carMic, setCarMic] = useState<boolean>();
  const [bluetooth, setBluetooth] = useState(false);
  const [picker, setPicker] = useState(false);
  const [routeBusy, setRouteBusy] = useState(false);
  const [routeError, setRouteError] = useState(false);
  const output = useRef<Awaited<ReturnType<typeof outputControl>>>(null);
  const [quality, setQuality] = useState<CallQuality>();
  useEffect(() => {
    setQuality(undefined);
    if (!open || !pc || phase !== "connected") return;
    return watchPeerQuality(pc, setQuality);
  }, [open, pc, phase]);
  const mediaReady = open && !!localStream;
  useEffect(() => {
    const audio = remoteAudioRef.current;
    if (!mediaReady || !audio) return;
    let active = true;
    setRouteBusy(false);
    setRouteError(false);
    setRoute(null);
    setBluetooth(false);
    setPicker(false);
    void outputControl(
      audio,
      video,
      (actual) => {
        if (active) setRoute(actual);
      },
      (available) => {
        if (active) {
          setBluetooth(available);
          if (!available) setPicker(false);
        }
      },
      setCarMic,
    )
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
  const toggleOutput = async (target?: Output) => {
    const controller = output.current;
    if (!controller || routeBusy) return;
    setPicker(false);
    setRouteBusy(true);
    try {
      const next = await controller.switchTo(
        target ? target === "speaker" : route !== "speaker",
        target,
      );
      if (output.current === controller) {
        setRoute(next);
        setRouteError(false);
      }
    } catch (error) {
      if (output.current === controller && (error as Error).name !== "AbortError")
        setRouteError(true);
    } finally {
      if (output.current === controller) setRouteBusy(false);
    }
  };

  const dialog = useRef<HTMLDialogElement>(null);
  const [hasVideo, setHasVideo] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const preview = useCallPreview();
  const canMinimize = phase === "connecting" || phase === "connected";
  const compact = minimized && canMinimize && !needsAudioUnlock;
  const picture = useCallPicture(remoteRef, open, setMinimized);
  const floating = compact && hasVideo && !picture.external;
  const toggleSize = () => {
    if (compact) picture.restore();
    else {
      setPicker(false);
      setMinimized(true);
    }
  };
  useLayoutEffect(() => {
    if (!open) {
      setMinimized(false);
      return;
    }
    // Keep the same audio/video elements and streams when leaving modal mode.
    const el = dialog.current!;
    if (compact) el.show();
    else {
      el.showModal();
      el.focus({ preventScroll: true });
    }
    return () => el.close();
  }, [open, compact]);
  // Measure only after the dialog has reopened in non-modal mode.
  const tile = useCallTile(remoteRef, floating, picture.restore);
  // Track identity survives a replacement MediaStream on renegotiation.
  // Keep camera changes from restarting remote audio on mobile browsers.
  const audioTrack = remoteStream?.getAudioTracks()[0];
  const videoTrack = remoteStream?.getVideoTracks()[0];
  useEffect(() => {
    const audio = remoteAudioRef.current;
    setNeedsAudioUnlock(false);
    if (!audio || !audioTrack) return;
    let active = true;
    audio.srcObject = new MediaStream([audioTrack]);
    void audio.play().catch(() => {
      if (active) setNeedsAudioUnlock(true);
    });
    return () => {
      active = false;
      audio.srcObject = null;
    };
  }, [audioTrack, open]);
  useEffect(() => {
    const display = remoteRef.current;
    setHasVideo(false);
    if (!display || !videoTrack) return;
    const update = () =>
      setHasVideo(display.readyState >= 2 && !videoTrack.muted && videoTrack.readyState === "live");
    display.addEventListener("playing", update);
    for (const event of ["mute", "unmute", "ended"]) videoTrack.addEventListener(event, update);
    display.srcObject = new MediaStream([videoTrack]);
    void display.play().catch(() => {});
    return () => {
      display.removeEventListener("playing", update);
      for (const event of ["mute", "unmute", "ended"])
        videoTrack.removeEventListener(event, update);
      display.srcObject = null;
    };
  }, [videoTrack, open]);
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
      className={"call-overlay" + (compact ? " call-compact" : "")}
      data-testid="call-overlay"
      data-floating={floating}
      aria-label={peerLabel}
      onCancel={(e) => {
        e.preventDefault();
        if (canMinimize) setMinimized(true);
      }}
    >
      <div className="call-overlay-bg" aria-hidden />
      <div className={"call-overlay-body" + (hasVideo ? " has-video" : "")}>
        {!compact && hasVideo && phase === "connected" && !needsAudioUnlock && (
          <button
            type="button"
            className="call-size call-pip"
            data-testid="call-pip"
            aria-label={t("chat.callPip")}
            title={t("chat.callPip")}
            onClick={picture.enter}
          >
            <svg
              viewBox="0 0 24 24"
              width="24"
              height="24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden
            >
              <rect x="2" y="4" width="20" height="16" rx="3" />
              <rect x="11" y="11" width="8" height="6" rx="1" stroke="none" fill="currentColor" />
            </svg>
          </button>
        )}
        {canMinimize && (
          <button
            type="button"
            className="call-size"
            data-testid="call-size"
            aria-label={t(compact ? "chat.returnCall" : "chat.collapseCall")}
            {...callButton(toggleSize)}
          >
            <Icon name={compact ? "up" : "down"} />
            {compact && (
              <span>
                <strong>{peerLabel}</strong>
                <small>
                  {micMuted ? t("chat.mutedMic") : picture.external ? t("chat.callPip") : kind} ·{" "}
                  {note || (connectedAt ? formatCallDuration(elapsedSec) : status)}
                </small>
              </span>
            )}
          </button>
        )}
        <audio ref={remoteAudioRef} className="call-remote-audio" autoPlay playsInline />
        {compact && picture.fallback && (
          <div className="call-pip-hint" role="status">
            {t("chat.callPipFallback")}
          </div>
        )}
        <video
          ref={remoteRef}
          className="call-remote"
          autoPlay
          playsInline
          muted
          {...tile}
          data-testid="call-remote"
          role={floating ? "button" : undefined}
          tabIndex={floating ? 0 : -1}
          aria-label={floating ? t("chat.returnCall") : undefined}
        />
        <video
          ref={localRef}
          {...preview.handlers}
          tabIndex={cameraOn && !compact ? 0 : -1}
          role="button"
          aria-label={t("chat.movePreview")}
          data-left={preview.corner.left}
          data-top={preview.corner.top}
          data-testid="call-self"
          className={"call-local " + facing}
          hidden={!cameraOn || compact}
          autoPlay
          playsInline
          muted
        />
        <div className="call-info" hidden={compact}>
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
          {quality && phase === "connected" && !note && (
            <div className="call-quality" data-level={quality.level} data-testid="call-quality">
              <span aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              {t("chat.quality." + quality.level)}
              {quality.rtt != null && <span>{quality.rtt} ms</span>}
              {!!quality.loss && (
                <span>
                  {t("chat.loss")} {quality.loss}%
                </span>
              )}
            </div>
          )}
          {micMuted && (
            <span className="call-muted">
              <Icon name="micOff" />
              {t("chat.mutedMic")}
            </span>
          )}
          {!routeError && !routeBusy && mediaReady && route === "bluetooth" && carMic === false && (
            <p role="alert" className="call-note">
              {t("chat.carMicMismatch")}
            </p>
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
        {!compact && mediaReady && picker && bluetooth && (
          <div className="call-route-list" role="group" aria-label={t("chat.output")}>
            {(["earpiece", "speaker", "bluetooth"] as const).map((device) => (
              <button
                type="button"
                key={device}
                aria-pressed={device === route}
                data-testid={"call-route-" + device}
                onClick={() => void toggleOutput(device)}
              >
                {t("chat." + device)}
              </button>
            ))}
          </div>
        )}
        <div className="call-actions">
          {!incoming && onToggleMic && (
            <button
              type="button"
              className={"call-btn" + (micMuted ? " active" : "")}
              {...callButton(onToggleMic)}
              aria-pressed={micMuted}
              aria-label={t(micMuted ? "chat.callUnmute" : "chat.callMute")}
              data-testid="call-mute"
            >
              <Icon name={micMuted ? "micOff" : "mic"} />
              <span>{t(micMuted ? "chat.callUnmute" : "chat.callMute")}</span>
            </button>
          )}
          {!compact && !incoming && mediaReady && route && (
            <button
              type="button"
              className={"call-btn" + (route === "speaker" ? " active" : "")}
              data-testid="call-output"
              aria-pressed={route === "speaker"}
              disabled={routeBusy}
              aria-label={t("chat.output")}
              aria-expanded={bluetooth ? picker : undefined}
              onClick={() => (bluetooth ? setPicker(!picker) : void toggleOutput())}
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
                  route === "bluetooth"
                    ? "chat.bluetooth"
                    : route === "external"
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
                aria-label={t(cameraOn ? "chat.cameraOff" : "chat.cameraOn")}
                disabled={switching}
                className={"call-btn" + (cameraOn ? "" : " active")}
                onClick={onToggleVideo}
                aria-pressed={cameraOn}
              >
                {cameraOn ? <IconVideo /> : <IconVideoOff />}
                <span>{t(cameraOn ? "chat.cameraOff" : "chat.cameraOn")}</span>
              </button>
              {!compact && (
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
              )}
            </>
          )}
          <button
            type="button"
            className="call-btn hangup"
            aria-label={endLabel}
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
