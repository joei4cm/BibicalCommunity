// The user may sign out directly from Settings after a cold launch without
// mounting the chat screen. Cancel outstanding system transfers there too.
if (typeof window !== "undefined") {
  window.addEventListener("lh:forget-drafts", () => {
    void stopDeviceCalls().catch(() => {});
    if ("Capacitor" in window)
      void import("./background-outbox").then(({ cancelUpload }) => cancelUpload()).catch(() => {});
  });
}

/** Local identity keys tied to a signed-in session (keep lh.apiBase / prefs / deviceId). */
const SESSION_KEYS = ["lh.token", "lh.uid", "lh.userId", "lh.nickname"] as const;

/**
 * Drop the client session without wiping device id / API base / reader prefs.
 * Used when the server rejects the Bearer token so the user can sign in again.
 */
export function clearAuthSession(): void {
  try {
    for (const key of SESSION_KEYS) {
      localStorage.removeItem(key);
    }
    if (typeof window !== "undefined") window.dispatchEvent(new Event("lh:forget-drafts"));
  } catch {
    /* ignore */
  }
}

export function isUnauthorizedError(status: number, error?: string | null): boolean {
  if (status === 401) return true;
  return error === "unauthorized" || error === "401";
}

/** Notify the shell that the Bearer session is gone (Comms gates / AuthGate). */
export function emitAuthLost(error = "unauthorized"): void {
  try {
    window.dispatchEvent(new CustomEvent("lh:auth-lost", { detail: { error } }));
  } catch {
    /* ignore */
  }
}

// Sign-out, account changes and local wipe must also close the OS call
// registration. Leave push registration on other devices untouched.
let stopping: Promise<void> | undefined;
let preservingMessages = false;
export function stopDeviceCalls(keepMessages = false): Promise<void> {
  if (typeof window === "undefined" || !("Capacitor" in window)) return Promise.resolve();
  if (stopping && preservingMessages && !keepMessages) {
    return stopping.catch(() => {}).then(() => stopDeviceCalls());
  }
  if (!stopping) {
    preservingMessages = keepMessages;
    stopping = import("./call-output")
      .then(({ callAudio }) => callAudio())
      .then(({ plugin }) => plugin.disableCalls?.({ keepMessages }))
      .finally(() => {
        stopping = undefined;
      });
  }
  return stopping;
}

export function deviceCallsStopped() {
  return stopping ?? Promise.resolve();
}
