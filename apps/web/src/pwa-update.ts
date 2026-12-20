/**
 * Keep installed PWAs from sticking on stale precaches after a Pages deploy.
 * Uses native Service Worker APIs (no workbox-window) — VitePWA already
 * injects registerSW.js; we only poll updates and reload on controllerchange.
 */

let reloading = false;

function reloadOnce() {
  if (reloading) return;
  reloading = true;
  window.location.reload();
}

let checkedAt = 0;

async function pingUpdates() {
  if (!navigator.onLine || document.hidden || !("serviceWorker" in navigator)) return;
  if (Date.now() - checkedAt < 5 * 60 * 1000) return;
  checkedAt = Date.now();
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
  } catch {
    /* ignore */
  }
}

if (
  import.meta.env.VITE_PACKAGED !== "1" &&
  typeof window !== "undefined" &&
  "serviceWorker" in navigator
) {
  // First activation only adds offline support to the current build. Reloading
  // here used to dismiss install prompts and interrupt the first reading session.
  let controlled = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    const next = !!navigator.serviceWorker.controller;
    if (controlled && next) reloadOnce();
    controlled = next;
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void pingUpdates();
  });
  // If the network dropped midway through the first precache there may be
  // no active registration left to update. Resume on reconnect, even in a tab
  // that has never been controlled.
  if (import.meta.env.PROD) {
    window.addEventListener("online", () => {
      if (!navigator.serviceWorker.controller)
        void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
    });
  }
  window.addEventListener("focus", () => {
    void pingUpdates();
  });
  window.setInterval(
    () => {
      void pingUpdates();
    },
    5 * 60 * 1000,
  );

  // First paint: ask for an update check once SW is ready.
  void navigator.serviceWorker.ready.then(() => pingUpdates()).catch(() => undefined);
}
