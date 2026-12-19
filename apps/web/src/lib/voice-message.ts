export { MAX_RECORD_MS, MIN_RECORD_MS, voicePeaks, type VoiceNote } from "@logoshome/shared";
export function preferredAudioType() {
  return ["audio/mp4", "audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm"].find((type) =>
    MediaRecorder.isTypeSupported?.(type),
  );
}
